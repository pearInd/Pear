/* =============================================================================
   PEAR - per-brand keys, allowed domains and usage counting (2026-12-22)
   -----------------------------------------------------------------------------
   THE GAP THIS CLOSES: every route that spends money (the live-session token, the
   photo try-on, the photo estimate, the Gemini classifiers) answered anyone. The
   CORS lock always passes, because the fitting room calls its own host, and the
   embed's data-pear-key was forwarded as ?pear_key and never checked.

   HOW A SHOPPER'S CALL IS TIED TO A BRAND
     1. pear-widget.js, on the store's page, asks POST /api/brand-session with its
        data-pear-key. The BROWSER writes the Origin header, so the store's domain is
        not something the page's script can claim.
     2. The key picks one brand row; the Origin's host must be one of its allowed_domains, or
        a subdomain. An embed with no brand key gets nothing (the owner, 2026-12-22: "no way in
        except with a key") - until then its domain alone was enough.
     3. The answer is a brand token: signed with BRAND_TOKEN_SECRET, ~30 minutes. The
        widget puts it on the iframe URL, the room sends it as X-Pear-Brand.
     4. The guard on each costly route verifies it, counts the call and - only when
        BRAND_ENFORCE=on - refuses. The room page itself is behind the same check (page()).

   WHAT IT IS NOT: a script outside a browser can write any Origin it likes, so this
   stops other WEBSITES from using a brand's key and gives every call an owner, a
   counter and an off switch. It is not proof of who is calling; the rate limits and
   the monthly limit are what bound a forger.

   BRAND_ENFORCE = off | log | on   (anything else, or unset, is "log")
     off  nothing is checked or counted
     log  counted and logged in the background; a call is never blocked or delayed
     on   a missing/invalid token, an inactive brand and a used-up limit are refused
   "on" IS CLOSED BY DEFAULT: no secret, or no token that verifies, is refused whatever state the
   database is in. What an outage of ours does not do is stop a shopper already holding a signed
   token (CLAUDE.md §2.5): the brand list read last is used for STALE_MAX_MS, and with none at all
   the signature is enough. New tokens need the list.

   Tables: archive/supabase_setup_v17.sql (brands, brand_usage). Managed from pear-admin.
   ============================================================================= */
import crypto from "node:crypto";

export const BRAND_HEADER = "x-pear-brand";
export const BRAND_QUERY = "brand_token";
export const BRAND_TOKEN_TTL_S = 30 * 60;
export const BRAND_SECRET_MIN = 32;

/* What the monthly limit counts: try-ons, the unit a brand is sold. The classifier calls are
   counted and shown too, but one product page makes several of them - counted against the
   limit, "1,000 a month" would run out after a couple of hundred shoppers. */
export const LIMIT_KINDS = ["live_session", "photo_tryon"];

const BRANDS_TTL_MS = 30_000;       // how long an edit in the admin takes to reach a warm instance
const USAGE_TTL_MS = 30_000;
const DB_TIMEOUT_MS = 2_000;
const RETRY_AFTER_FAILURE_MS = 10_000;
const STALE_MAX_MS = 60 * 60_000;   // how long the last good brand list outlives a failing database
const MAX_DOMAINS = 30;

/* ── pure rules ──────────────────────────────────────────────────────────────── */

export function enforceMode(raw) {
  const v = String(raw || "").trim().toLowerCase();
  return v === "off" || v === "on" ? v : "log";
}

/** "https://WWW.Fox.co.il/x", "*.fox.co.il", "fox.co.il:443" -> "fox.co.il"; "" when it is not a host.
    www. is dropped so one entry covers both spellings. Lockstep: pear-admin lib/brands.js. */
export function normalizeDomain(raw) {
  let s = String(raw == null ? "" : raw).trim().toLowerCase();
  if (!s) return "";
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/^\*\./, "");
  let host;
  try { host = new URL("http://" + s).hostname; } catch { return ""; }
  host = host.replace(/\.$/, "").replace(/^www\./, "");
  if (host === "localhost") return host;
  return /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/.test(host) ? host : "";
}

/** The host of an Origin header, or "" (no header, "null", a non-web scheme). */
export function originHost(origin) {
  if (typeof origin !== "string" || !/^https?:\/\//i.test(origin)) return "";
  try { return new URL(origin).hostname.toLowerCase().replace(/\.$/, ""); } catch { return ""; }
}

/** The host itself or a subdomain of an allowed domain - never a look-alike suffix (evilfox.co.il). */
export function hostAllowed(host, domains) {
  if (!host || !Array.isArray(domains)) return false;
  return domains.some((d) => {
    const dom = normalizeDomain(d);
    return !!dom && (host === dom || host.endsWith("." + dom));
  });
}

/** Which brand an embed belongs to. `key` is the raw data-pear-key.
    Only a "pk_" value is a brand key. "", "STORE_KEY" and "TEST" (the flight recorder's switch,
    CLAUDE.md §2.16) are none, whatever page they are on; a rotated key stops working. */
export function resolveBrand(brands, { key, host }) {
  if (!host) return { ok: false, reason: "no_origin" };
  if (typeof key !== "string" || !key.startsWith("pk_")) return { ok: false, reason: "missing_key" };
  const brand = brands.find((b) => b.public_key === key);
  if (!brand) return { ok: false, reason: "unknown_key" };
  if (!hostAllowed(host, brand.allowed_domains)) return { ok: false, reason: "domain_not_allowed", brand };
  if (!brand.active) return { ok: false, reason: "brand_inactive", brand };
  return { ok: true, brand };
}

const b64u = (s) => Buffer.from(s, "utf8").toString("base64url");
const sign = (body, secret) => crypto.createHmac("sha256", secret).update("pear-brand-v1." + body).digest("base64url");

/** bt1.<payload>.<hmac>. The payload is readable by anyone holding it (the brand's id, its
    domains, the expiry) - it is signed, not secret. The domains travel in it so the room page
    can set frame-ancestors without a database read. */
export function signBrandToken(brand, secret, nowMs = Date.now(), ttlS = BRAND_TOKEN_TTL_S) {
  const domains = [...new Set((brand.allowed_domains || []).map(normalizeDomain).filter(Boolean))].slice(0, MAX_DOMAINS);
  const body = b64u(JSON.stringify({ b: brand.id, d: domains, e: Math.floor(nowMs / 1000) + ttlS }));
  return `bt1.${body}.${sign(body, secret)}`;
}

export function verifyBrandToken(token, secret, nowMs = Date.now()) {
  if (typeof token !== "string" || !token) return { ok: false, reason: "missing_token" };
  const parts = token.length <= 4096 ? token.split(".") : [];
  if (parts.length !== 3 || parts[0] !== "bt1" || !secret) return { ok: false, reason: "bad_token" };
  const want = Buffer.from(sign(parts[1], secret)), got = Buffer.from(parts[2]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return { ok: false, reason: "bad_token" };
  let p;
  try { p = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")); } catch { return { ok: false, reason: "bad_token" }; }
  if (!p || typeof p.b !== "string" || !Array.isArray(p.d) || !Number.isFinite(p.e)) return { ok: false, reason: "bad_token" };
  if (p.e * 1000 <= nowMs) return { ok: false, reason: "expired_token" };
  return { ok: true, brandId: p.b, domains: p.d };
}

/** The room page's CSP for a verified token. Re-normalised here, so nothing that is not a plain
    host can ever reach the header; no usable domain -> null (the caller keeps its default). */
export function frameAncestors(domains) {
  const src = [];
  for (const d of domains || []) {
    const h = normalizeDomain(d);
    if (h === "localhost") src.push("http://localhost:*");
    else if (h) src.push(`https://${h}`, `https://*.${h}`);
  }
  return src.length ? `frame-ancestors ${src.join(" ")}` : null;
}

export const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/* What a visitor sees in place of the room. Also shown inside a store's modal, so it says nothing
   about keys. */
const CLOSED_PAGE = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>PEAR</title>
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;text-align:center;gap:8px;padding:24px;font:17px/1.5 -apple-system,system-ui,sans-serif;background:#f3f3ee;color:#111}p{margin:0}p+p{color:#666;font-size:15px}</style></head>
<body><p>חדר המדידה זמין רק מתוך חנות שמחוברת ל-PEAR.</p><p lang="en" dir="ltr">The fitting room opens only from a store connected to PEAR.</p></body></html>`;

/* ── the service: database, caches, the two express handlers ─────────────────── */

/* Work that must outlive the response. A Vercel function can be frozen the moment it answers;
   its request context carries waitUntil() for exactly this (what @vercel/functions wraps).
   Anywhere else the process simply keeps running. */
function runInBackground(promise) {
  try {
    const ctx = globalThis[Symbol.for("@vercel/request-context")]?.get?.();
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(promise);
  } catch { /* not on Vercel */ }
}

export function createBrandService({
  getClient, env = process.env, now = Date.now, log = console,
  background = runInBackground, dbTimeoutMs = DB_TIMEOUT_MS,
}) {
  const mode = () => enforceMode(env.BRAND_ENFORCE);
  const secret = () => {
    const s = String(env.BRAND_TOKEN_SECRET || "").trim();
    return s.length >= BRAND_SECRET_MIN ? s : "";
  };

  const warnedAt = new Map();
  function warn(key, msg) {                       // one line a minute per cause, not one per call
    if (now() - (warnedAt.get(key) ?? -Infinity) < 60_000) return;
    warnedAt.set(key, now());
    log.warn(`[brand] ${msg}`);
  }

  /** Resolves the query's data; throws on an error answer, a throw or a timeout. */
  async function query(run) {
    const client = getClient();
    if (!client) throw new Error("the database is not configured");
    let timer;
    try {
      const { data, error } = await Promise.race([
        run(client),
        new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("timed out")), dbTimeoutMs); }),
      ]);
      if (error) {
        const missing = /^(42P01|PGRST205|PGRST202|42883)$/.test(error.code || "");
        throw new Error(missing ? "the brand tables are missing - run archive/supabase_setup_v17.sql" : error.message);
      }
      return data;
    } finally { clearTimeout(timer); }
  }

  /* Every brand row, cached. There are few brands, and one list answers all three questions
     (by key, by domain, by id). null = "cannot tell" - no database, no tables, a failed read, and
     no list read in the last STALE_MAX_MS. */
  let brands = null, brandsAt = -Infinity, failedAt = -Infinity, loading = null;
  async function loadBrands() {
    if (brands && now() - brandsAt < BRANDS_TTL_MS) return brands;
    const stale = () => (brands && now() - brandsAt < STALE_MAX_MS ? brands : null);
    if (now() - failedAt < RETRY_AFTER_FAILURE_MS) return stale();
    loading ||= (async () => {
      try {
        const rows = await query((c) => c.from("brands")
          .select("*").limit(1000));   // "*": brands.color (v19) may not exist yet
        brands = rows || []; brandsAt = now(); failedAt = -Infinity;
        return brands;
      } catch (e) {
        failedAt = now();
        warn("db", `the brands could not be read${stale() ? ", using the last list" : ""}: ${e?.message || e}`);
        return stale();
      } finally { loading = null; }
    })();
    return loading;
  }

  /* This month's try-ons (LIMIT_KINDS), cached, and moved on by this instance's own calls. Several
     warm instances can overshoot a limit by what they serve within USAGE_TTL_MS. */
  const usage = new Map();   // brandId -> { at, month, total }
  async function monthUsage(brandId) {
    const month = utcDay(now()).slice(0, 7);
    const hit = usage.get(brandId);
    if (hit && hit.month === month && now() - hit.at < USAGE_TTL_MS) return hit.total;
    try {
      const rows = await query((c) => c.from("brand_usage").select("count")
        .eq("brand_id", brandId).gte("day", `${month}-01`).in("kind", LIMIT_KINDS));
      const total = (rows || []).reduce((n, r) => n + Number(r.count || 0), 0);
      usage.set(brandId, { at: now(), month, total });
      return total;
    } catch (e) {
      warn("usage", `the monthly limit was not checked: ${e?.message || e}`);
      return null;
    }
  }

  async function countCall(brandId, kind) {
    const hit = usage.get(brandId);
    if (hit && LIMIT_KINDS.includes(kind)) hit.total++;
    try {
      await query((c) => c.rpc("brand_usage_increment", { p_brand_id: brandId, p_day: utcDay(now()), p_kind: kind }));
    } catch (e) { warn("count", `a call was not counted: ${e?.message || e}`); }
  }

  /* The store a session is filed under on the admin dashboard: the brand's store_name, else its
     name. null when the pass is missing or bad - the session is then saved untagged, never lost.
     select("*"), so a database without the store_name column still answers with the name. */
  const stores = new Map();   // brandId -> { at, name }
  async function storeOf(token) {
    const v = verifyBrandToken(token, secret(), now());
    if (!v.ok) return null;
    const hit = stores.get(v.brandId);
    if (hit && now() - hit.at < BRANDS_TTL_MS) return hit.name;
    try {
      const rows = await query((c) => c.from("brands").select("*").eq("id", v.brandId));
      const row = rows?.[0];
      const name = String(row?.store_name || row?.name || "").trim().slice(0, 80) || null;
      stores.set(v.brandId, { at: now(), name });
      return name;
    } catch (e) {
      warn("db", `the brand's store could not be read: ${e?.message || e}`);
      return hit?.name || null;
    }
  }

  /** { refuse: reason|null, brandId, soft } - `soft` when the brand itself could not be looked up. */
  async function evaluate(token) {
    const key = secret();
    if (!key) {
      warn("secret", `BRAND_TOKEN_SECRET is not set (at least ${BRAND_SECRET_MIN} characters) - no brand tokens, and "on" refuses everyone`);
      return { refuse: "not_configured", brandId: null, soft: true };
    }
    const v = verifyBrandToken(token, key, now());
    const list = await loadBrands();
    if (!list) return { refuse: v.ok ? null : v.reason, brandId: v.ok ? v.brandId : null, soft: true };
    if (!v.ok) return { refuse: v.reason, brandId: null, soft: false };
    const brand = list.find((b) => b.id === v.brandId);
    if (!brand) return { refuse: "unknown_brand", brandId: null, soft: false };
    if (!brand.active) return { refuse: "brand_inactive", brandId: brand.id, soft: false };
    if (Number.isInteger(brand.monthly_limit)) {
      const used = await monthUsage(brand.id);
      if (used !== null && used >= brand.monthly_limit) return { refuse: "monthly_limit", brandId: brand.id, soft: false };
    }
    return { refuse: null, brandId: brand.id, soft: false };
  }

  const STATUS = { monthly_limit: 429, brand_inactive: 403, unknown_brand: 403, not_configured: 503 };

  /** Express middleware for one costly route. `count: false` = refused the same way, not counted. */
  function guard(kind, { count = true } = {}) {
    return async (req, res, next) => {
      const m = mode();
      if (m === "off") return next();
      const token = req.headers[BRAND_HEADER];

      if (m === "log") {
        /* Nothing here can stop or slow the call: it goes on now, the bookkeeping runs beside it. */
        background((async () => {
          const r = await evaluate(token);
          if (r.refuse && !r.soft) log.log(`[brand] log: ${kind} would be refused (${r.refuse}) brand=${r.brandId || "-"}`);
          if (r.brandId && count) await countCall(r.brandId, kind);
        })().catch((e) => warn("guard", `check failed: ${e?.message || e}`)));
        return next();
      }

      const r = await evaluate(token);
      if (r.refuse) {
        log.warn(`[brand] refused ${kind} (${r.refuse}) brand=${r.brandId || "-"}`);
        res.set("Cache-Control", "no-store");
        return res.status(STATUS[r.refuse] || 401).json({
          ok: false, error: "brand_refused", reason: r.refuse,
          message: "This store is not authorised to use the fitting room right now.",
        });
      }
      if (r.brandId && count) background(countCall(r.brandId, kind));
      next();
    };
  }

  /** The room page. "on" with no valid token on the URL -> the closed page, never the room. */
  async function page(req, res, next) {
    if (mode() !== "on") return next();
    const r = await evaluate(req.query[BRAND_QUERY]);
    if (!r.refuse) return next();
    log.warn(`[brand] refused the room page (${r.refuse}) brand=${r.brandId || "-"}`);
    res.status(STATUS[r.refuse] || 401).type("html").send(CLOSED_PAGE);
  }

  /** POST /api/brand-session { key } -> { ok: true, token, expires_in } | { ok: false, reason }.
      `enforced` tells the widget that a refusal closes the room, so it takes its button away. */
  async function session(req, res) {
    res.set("Cache-Control", "no-store");
    const key = secret();
    if (!key) warn("secret", `BRAND_TOKEN_SECRET is not set (at least ${BRAND_SECRET_MIN} characters) - no brand tokens are issued`);
    const list = key ? await loadBrands() : null;
    /* Not set up yet is a 200: the widget runs on merchants' pages, and a failed request there is a
       red line in their console over something that changes nothing for the shopper. */
    const enforced = mode() === "on";
    if (!list || !list.length) return res.json({ ok: false, reason: "unavailable", enforced });
    const host = originHost(req.headers.origin);
    const r = resolveBrand(list, { key: req.body?.key, host });
    if (!r.ok) {
      log.warn(`[brand] no session: ${r.reason} host=${host || "-"} brand=${r.brand?.id || "-"}`);
      return res.status(403).json({ ok: false, reason: r.reason, enforced });
    }
    if (enforced && Number.isInteger(r.brand.monthly_limit)) {
      const used = await monthUsage(r.brand.id);
      if (used !== null && used >= r.brand.monthly_limit) return res.status(429).json({ ok: false, reason: "monthly_limit", enforced });
    }
    /* The brand's colour (pear-admin, v19): the widget themes its button and the room with it. */
    const color = /^#[0-9a-f]{6}$/i.test(r.brand.color || "") ? r.brand.color.toLowerCase() : undefined;
    return res.json({ ok: true, token: signBrandToken(r.brand, key, now()), expires_in: BRAND_TOKEN_TTL_S, color });
  }

  /** The room page's CSP when its URL carries a valid token, else null. */
  function framePolicy(token) {
    if (mode() === "off" || typeof token !== "string") return null;
    const v = verifyBrandToken(token, secret(), now());
    return v.ok ? frameAncestors(v.domains) : null;
  }

  /** Is this page (a passkey answer's signed top origin) one of the pass's stores? With no valid pass: only while
      the lock is not on, when a room may be framed by anyone. */
  function mayEmbed(token, origin) {
    const v = verifyBrandToken(token, secret(), now());
    return v.ok ? hostAllowed(originHost(origin), v.domains) : mode() !== "on";
  }

  return { guard, page, session, framePolicy, evaluate, mode, storeOf, mayEmbed };
}
