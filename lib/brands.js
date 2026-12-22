/* =============================================================================
   PEAR - per-brand keys: who may use the costly routes, and how much they used
   -----------------------------------------------------------------------------
   1. The widget, on the store page, asks POST /api/brand-session with its
      data-pear-key. The browser itself writes the Origin header, so a page on another
      site cannot claim to be the store. An active brand whose allowed_domains cover that
      Origin gets a BRAND TOKEN: signed (HMAC), about 30 minutes, no database needed to
      check it.
   2. The widget puts the token in the room's URL; the room sends it as X-Pear-Brand on
      the costly calls (fitting-room/brand-token.js).
   3. guard(kind) sits in front of each costly route: checks the token, counts the call,
      and - only in "on" - refuses.

   BRAND_ENFORCE   off  nothing is checked or counted
                   log  (default) checked, counted, and what "on" WOULD refuse is logged;
                        no request is ever blocked or delayed
                   on   no valid token, an unknown or inactive brand, or a brand over its
                        monthly_limit is refused
   BRAND_TOKEN_SECRET   at least 32 characters. Missing: no token can be issued, so "log"
                        counts nothing and "on" refuses everyone, loudly.

   WHAT IT DOES NOT DO: a script outside a browser can write any Origin it likes, and the
   key is public by nature (it is in the store's page). Such a caller gets that brand's
   token and spends that brand's quota: monthly_limit is what bounds it.

   A database that does not answer never blocks a shopper who holds a valid token.

   Tables: pear-admin/supabase_setup_v11.sql. Tests: test/brands.test.mjs.
   ============================================================================= */
import crypto from "node:crypto";
import { cleanDomains, hostAllowed, originHost } from "./brand-domains.js";

export const BRAND_HEADER = "x-pear-brand";
export const BRAND_TOKEN_TTL_S = 30 * 60;
const BRANDS_TTL_MS = 30_000;      // a brand switched off in the admin stops within this
const DB_TIMEOUT_MS = 1500;
const MIN_SECRET = 32;

export function brandMode(raw) {
  const m = String(raw || "").trim().toLowerCase();
  return m === "off" || m === "on" ? m : "log";
}

/* ── the token: v1.<payload>.<signature> ─────────────────────────────────────── */
const sign = (body, secret) => crypto.createHmac("sha256", secret).update(body).digest("base64url");

export function signBrandToken(payload, secret) {
  const body = "v1." + Buffer.from(JSON.stringify(payload)).toString("base64url");
  return body + "." + sign(body, secret);
}

/* -> { ok: true, payload } or { ok: false, reason: "no_token" | "bad_token" | "expired" } */
export function verifyBrandToken(token, secret, nowS = Math.floor(Date.now() / 1000)) {
  if (typeof token !== "string" || !token) return { ok: false, reason: "no_token" };
  const m = token.length <= 4096 && /^(v1\.[A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(token);
  if (!m || !secret) return { ok: false, reason: "bad_token" };
  const want = Buffer.from(sign(m[1], secret)), got = Buffer.from(m[2]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return { ok: false, reason: "bad_token" };
  let payload;
  try { payload = JSON.parse(Buffer.from(m[1].slice(3), "base64url").toString("utf8")); } catch { return { ok: false, reason: "bad_token" }; }
  if (!payload || typeof payload.b !== "string" || !Number.isFinite(payload.exp)) return { ok: false, reason: "bad_token" };
  if (payload.exp <= nowS) return { ok: false, reason: "expired" };
  return { ok: true, payload };
}

/* ── which brand is asking ───────────────────────────────────────────────────────
   Only "pk_..." is a key. Embeds from before brands existed carry other text in
   data-pear-key ("STORE_KEY", "TEST") or nothing: those are matched by Origin alone, and
   only when exactly one brand covers it - two would be a guess about who pays. */
export function matchBrand({ key, origin, brands }) {
  const host = originHost(origin);
  if (!host) return { brand: null, reason: "no_origin" };
  const k = typeof key === "string" ? key.trim() : "";
  if (k.startsWith("pk_")) {
    const brand = brands.find((b) => b.public_key === k);
    if (!brand) return { brand: null, reason: "unknown_key" };
    if (!brand.active) return { brand: null, reason: "inactive" };
    return hostAllowed(host, brand.allowed_domains) ? { brand, reason: "key" } : { brand: null, reason: "domain_not_allowed" };
  }
  const hits = brands.filter((b) => hostAllowed(host, b.allowed_domains));
  if (hits.length !== 1) return { brand: null, reason: hits.length ? "ambiguous_domain" : "domain_not_allowed" };
  return hits[0].active ? { brand: hits[0], reason: "origin" } : { brand: null, reason: "inactive" };
}

/* https only: the room needs the camera, and a browser gives none under an http page. */
export function frameAncestors(domains) {
  const list = cleanDomains(domains);
  return list.length ? "frame-ancestors 'self' " + list.map((d) => `https://${d} https://*.${d}`).join(" ") : null;
}

const timeout = (promise, ms) => {
  let t;
  return Promise.race([promise, new Promise((_, no) => { t = setTimeout(() => no(new Error("timeout")), ms); })])
    .finally(() => clearTimeout(t));
};

/* What a refused caller reads. Neutral: it says nothing about which check failed. */
const REFUSED = { error: "brand_refused", message: "The fitting room is not available for this store right now." };

export function createBrands({ supabase, mode, secret, waitUntil = () => {}, now = Date.now, log = console }) {
  const key = typeof secret === "string" && secret.length >= MIN_SECRET ? secret : "";
  if (mode === "on" && !key) {
    log.error(`[brand] BRAND_ENFORCE=on but BRAND_TOKEN_SECRET is missing or shorter than ${MIN_SECRET} characters - every costly call is refused.`);
  }

  /* All brands, in memory for BRANDS_TTL_MS. A failed read is remembered as long, so a
     database without the table is asked once per window and not once per request. */
  let cache = { at: -Infinity, brands: null }, loading = null;
  async function readBrands() {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from("brands")
        .select("id,name,public_key,allowed_domains,active,monthly_limit").order("id").range(from, from + 999);
      if (error) throw new Error(error.message || "read failed");
      out.push(...(data || []));
      if (!data || data.length < 1000) return out;
    }
  }
  /* -> the brands, or null when the database gave no answer and none is remembered. */
  function loadBrands() {
    if (!supabase) return Promise.resolve(null);
    if (now() - cache.at < BRANDS_TTL_MS) return Promise.resolve(cache.brands);
    loading ||= timeout(readBrands(), DB_TIMEOUT_MS)
      .then((brands) => { cache = { at: now(), brands }; })
      .catch((e) => {
        log.warn("[brand] brands not readable (pear-admin supabase_setup_v11.sql not run?):", e?.message || e);
        cache = { at: now(), brands: cache.brands };
      })
      .then(() => { loading = null; return cache.brands; });
    return loading;
  }

  async function consume(brand, kind, limit) {
    const { data, error } = await timeout(
      supabase.rpc("increment_brand_usage", { p_brand_id: brand.id, p_kind: kind, p_limit: limit }), DB_TIMEOUT_MS);
    if (error) throw new Error(error.message || "count failed");
    const row = Array.isArray(data) ? data[0] : data;
    return { allowed: row?.allowed !== false, total: Number(row?.month_total) || 0 };
  }

  const uncounted = (kind, e) => log.warn(`[brand] ${kind} call not counted:`, e?.message || e);
  function countInBackground(brand, kind) {
    waitUntil(consume(brand, kind, null).then(({ total }) => {
      if (brand.monthly_limit != null && total > brand.monthly_limit) {
        log.warn(`[brand] "${brand.name}" is over its monthly limit (${total}/${brand.monthly_limit})`);
      }
    }).catch((e) => uncounted(kind, e)));
  }

  /* POST /api/brand-session { key } -> { token, exp } | { token: null, reason } */
  async function session(req, res) {
    res.set("Cache-Control", "no-store");
    if (mode === "off") return res.json({ token: null, reason: "off" });
    if (!key) return res.json({ token: null, reason: "unconfigured" });
    const brands = await loadBrands();
    const { brand, reason } = brands
      ? matchBrand({ key: req.body?.key, origin: req.headers.origin, brands })
      : { brand: null, reason: "unavailable" };
    if (!brand) {
      if (brands) log.warn(`[brand] no session: ${reason} origin=${originHost(req.headers.origin) || "-"}`);
      return res.json({ token: null, reason });
    }
    const iat = Math.floor(now() / 1000), exp = iat + BRAND_TOKEN_TTL_S;
    return res.json({ token: signBrandToken({ b: brand.id, d: cleanDomains(brand.allowed_domains), iat, exp }, key), exp });
  }

  /* The guard for one costly route. */
  function guard(kind) {
    return async function brandGuard(req, res, next) {
      if (mode === "off") return next();
      const v = verifyBrandToken(req.headers[BRAND_HEADER], key, Math.floor(now() / 1000));

      if (mode === "log") {
        if (!v.ok) log.warn(`[brand] log: ${kind} would be refused (${v.reason})`);
        else {
          waitUntil(loadBrands().then((brands) => {
            if (!brands) return;
            const brand = brands.find((b) => b.id === v.payload.b);
            if (!brand || !brand.active) log.warn(`[brand] log: ${kind} would be refused (${brand ? "inactive" : "unknown_brand"})`);
            if (brand) countInBackground(brand, kind);
          }));
        }
        return next();
      }

      const refuse = (status, reason, who = "") => {
        log.warn(`[brand] refused ${kind} (${reason})${who}`);
        res.set("Cache-Control", "no-store");
        return res.status(status).json({ ...REFUSED, reason });
      };
      if (!v.ok) return refuse(403, v.reason);
      const brands = await loadBrands();
      if (!brands) return next();                      // no answer from the database: the token itself is valid
      const brand = brands.find((b) => b.id === v.payload.b);
      if (!brand) return refuse(403, "unknown_brand");
      if (!brand.active) return refuse(403, "inactive", ` "${brand.name}"`);
      if (brand.monthly_limit == null) countInBackground(brand, kind);
      else {
        let out = { allowed: true };
        try { out = await consume(brand, kind, brand.monthly_limit); } catch (e) { uncounted(kind, e); }
        if (!out.allowed) return refuse(429, "over_limit", ` "${brand.name}" ${out.total}/${brand.monthly_limit}`);
      }
      return next();
    };
  }

  /* The room page: only the brand's own sites may frame it. The domains travel inside the
     signed token, so the page never waits on the database. No valid token - as before. */
  function frame(req, res, next) {
    if (mode !== "off") {
      const v = verifyBrandToken(req.query.pear_brand, key, Math.floor(now() / 1000));
      const csp = v.ok && frameAncestors(v.payload.d);
      if (csp) res.set("Content-Security-Policy", csp);
    }
    next();
  }

  return { mode, session, guard, frame };
}
