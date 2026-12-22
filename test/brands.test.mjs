/* PER-BRAND KEYS, ALLOWED DOMAINS AND USAGE (2026-12-22, CLAUDE.md §2.47)
   ─────────────────────────────────────────────────────────────────────────────
   Runs the real lib/brands.js behind a real express app, the real widget in jsdom and the
   real fitting-room/brand-token.js. Only the database is faked. */
import { readFileSync, existsSync } from "node:fs";
import express from "express";
import { JSDOM, VirtualConsole } from "jsdom";
import { normalizeDomain, originHost, hostAllowed, cleanDomains } from "../lib/brand-domains.js";
import { brandMode, signBrandToken, verifyBrandToken, matchBrand, frameAncestors, createBrands } from "../lib/brands.js";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8").replace(/\r\n/g, "\n");
let fails = 0;
function check(label, cond, detail) {
  if (!cond) fails++;
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond && detail !== undefined) console.log(`        ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
}
const eq = (label, got, want) => check(label, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── §1 domains ─────────────────────────────────────────────────────────────── */
for (const [raw, want] of [
  ["fox.co.il", "fox.co.il"], ["https://www.Fox.co.il/men?x=1", "fox.co.il"], ["*.fox.co.il", "fox.co.il"],
  ["shop.brand.com:8443", "shop.brand.com"], ["demo.myshopify.com", "demo.myshopify.com"], ["fox.co.il.", "fox.co.il"],
  ["com", null], ["co.il", null], ["myshopify.com", null], ["*.vercel.app", null], ["localhost", null],
  ["127.0.0.1", null], ["", null], [null, null], ["a b.com", null], ["fox.co.il; frame-src *", null],
]) eq(`§1.1 normalizeDomain(${JSON.stringify(raw)})`, normalizeDomain(raw), want);
check("§1.2 a Hebrew domain is stored the way the browser sends it", /^xn--.*\.co\.il$/.test(normalizeDomain("חנות.co.il") || ""));
const allowed = (origin, domains) => hostAllowed(originHost(origin), domains);
check("§1.3 the domain itself", allowed("https://fox.co.il", ["fox.co.il"]));
check("§1.3 www and any subdomain", allowed("https://www.fox.co.il", ["fox.co.il"]) && allowed("https://a.b.fox.co.il", ["fox.co.il"]));
check("§1.4 a look-alike ending is refused", !allowed("https://notfox.co.il", ["fox.co.il"]));
check("§1.4 the domain as someone else's subdomain is refused", !allowed("https://fox.co.il.evil.com", ["fox.co.il"]));
check("§1.5 a subdomain entry does not cover its parent", !allowed("https://fox.co.il", ["shop.fox.co.il"]));
check("§1.6 an over-wide row typed into the database opens nothing", !allowed("https://evil.co.il", ["co.il", "com", "*"]));
check("§1.7 no Origin, \"null\" or a file page never match", [undefined, "", "null", "file://x"].every((o) => !allowed(o, ["fox.co.il"])));
eq("§1.8 duplicates collapse", cleanDomains(["fox.co.il", "www.fox.co.il", "x"]), ["fox.co.il"]);
if (existsSync(new URL("../../pear-admin/lib/brand-domains.js", import.meta.url))) {
  check("§1.9 lockstep: pear-admin's copy is byte-identical", read("lib/brand-domains.js") === read("../pear-admin/lib/brand-domains.js"));
}

/* ── §2 the token ───────────────────────────────────────────────────────────── */
const SECRET = "s".repeat(40), NOW = Date.UTC(2026, 11, 22, 12) / 1000;
const good = signBrandToken({ b: "A", d: ["fox.co.il"], iat: NOW, exp: NOW + 1800 }, SECRET);
check("§2.1 a signed token verifies", verifyBrandToken(good, SECRET, NOW).ok);
eq("§2.2 expired", verifyBrandToken(good, SECRET, NOW + 1800).reason, "expired");
eq("§2.3 missing", verifyBrandToken(undefined, SECRET, NOW).reason, "no_token");
const forged = "v1." + Buffer.from(JSON.stringify({ b: "B", d: [], exp: NOW + 9e6 })).toString("base64url") + "." + good.split(".")[2];
check("§2.4 a changed payload, another secret, no secret and junk are all refused",
  [[forged, SECRET], [good, "t".repeat(40)], [good, ""], ["junk", SECRET], ["v1..", SECRET], [["a"], SECRET]]
    .every(([t, s]) => !verifyBrandToken(t, s, NOW).ok));

/* ── §3 which brand ─────────────────────────────────────────────────────────── */
const KA = "pk_" + "a".repeat(32), KB = "pk_" + "b".repeat(32), KC = "pk_" + "c".repeat(32);
const BRANDS = [
  { id: "A", name: "Fox", public_key: KA, allowed_domains: ["fox.co.il"], active: true, monthly_limit: null },
  { id: "B", name: "Limited", public_key: KB, allowed_domains: ["lim.com"], active: true, monthly_limit: 2 },
  { id: "C", name: "Off", public_key: KC, allowed_domains: ["off.com"], active: false, monthly_limit: null },
];
const m = (key, origin, brands = BRANDS) => { const r = matchBrand({ key, origin, brands }); return [r.brand?.id ?? null, r.reason]; };
eq("§3.1 key + its domain", m(KA, "https://www.fox.co.il"), ["A", "key"]);
eq("§3.2 key on another site", m(KA, "https://lim.com"), [null, "domain_not_allowed"]);
eq("§3.3 an unknown key is refused even on a registered domain", m("pk_nope", "https://fox.co.il"), [null, "unknown_key"]);
eq("§3.4 an inactive brand, by key and by domain", [m(KC, "https://off.com"), m("", "https://off.com")], [[null, "inactive"], [null, "inactive"]]);
eq("§3.5 today's embeds (no key, STORE_KEY, TEST) pass by their one domain",
  ["", undefined, "STORE_KEY", "TEST"].map((k) => m(k, "https://www.fox.co.il")[0]), ["A", "A", "A", "A"]);
eq("§3.6 no key and two brands on the domain: no guess", m("", "https://fox.co.il", [...BRANDS, { ...BRANDS[1], allowed_domains: ["fox.co.il"] }]), [null, "ambiguous_domain"]);
eq("§3.7 no Origin", m(KA, undefined), [null, "no_origin"]);

/* ── §4 the server, over HTTP ───────────────────────────────────────────────── */
function fakeDb({ brands = BRANDS, broken = false } = {}) {
  const db = { used: {}, reads: 0, broken,
    from: () => ({ select: () => ({ order: () => ({ range: async () => {
      db.reads++;
      return db.broken ? { data: null, error: { message: "relation brands does not exist" } } : { data: brands, error: null };
    } }) }) }),
    rpc: async (_fn, { p_brand_id: b, p_kind: k, p_limit: lim }) => {
      if (db.broken) return { data: null, error: { message: "no function" } };
      const total = Object.entries(db.used).filter(([x]) => x.startsWith(b + "|")).reduce((n, [, c]) => n + c, 0);
      if (lim != null && total >= lim) return { data: [{ allowed: false, month_total: total }], error: null };
      db.used[`${b}|${k}`] = (db.used[`${b}|${k}`] || 0) + 1;
      return { data: [{ allowed: true, month_total: total + 1 }], error: null };
    } };
  return db;
}
async function serve(opts) {
  const logs = [], log = { warn: (...a) => logs.push(a.join(" ")), error: (...a) => logs.push(a.join(" ")) };
  const t = { ms: NOW * 1000 };
  const b = createBrands({ secret: SECRET, now: () => t.ms, log, ...opts });
  const app = express().use(express.json());
  app.post("/s", b.session);
  app.get("/c", b.guard("realtime"), (_q, r) => r.json({ ok: true }));
  app.get("/room", (_q, r, n) => { r.set("Content-Security-Policy", "frame-ancestors *"); n(); }, b.frame, (_q, r) => r.send("room"));
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  return { logs, t, close: () => srv.close(),
    session: (key, origin) => fetch(base + "/s", { method: "POST", headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify({ key }) }).then((r) => r.json()),
    call: (token) => fetch(base + "/c", { headers: token ? { "X-Pear-Brand": token } : {} }).then(async (r) => [r.status, (await r.json()).reason ?? null]),
    csp: (token) => fetch(base + "/room" + (token ? "?pear_brand=" + encodeURIComponent(token) : "")).then((r) => r.headers.get("content-security-policy")) };
}
const tok = (b, d = [], exp = NOW + 1800) => signBrandToken({ b, d, iat: NOW, exp }, SECRET);

eq("§4.0 the mode: log unless told off or on", ["", undefined, "ON ", "off", "yes"].map(brandMode), ["log", "log", "on", "off", "log"]);
{
  const db = fakeDb(), s = await serve({ supabase: db, mode: "on" });
  const a = await s.session(KA, "https://www.fox.co.il");
  eq("§4.1 a session's token opens the route", await s.call(a.token), [200, null]);
  eq("§4.1 ...for about 30 minutes", a.exp - NOW, 1800);
  await sleep(10);
  eq("§4.2 ...and is counted per brand and kind", db.used, { "A|realtime": 1 });
  eq("§4.3 on: no token, a forged one, an expired one",
    [await s.call(), await s.call(forged), await s.call(tok("A", [], NOW - 1))], [[403, "no_token"], [403, "bad_token"], [403, "expired"]]);
  eq("§4.4 on: a brand switched off after its token went out, and a deleted one", [await s.call(tok("C")), await s.call(tok("Z"))], [[403, "inactive"], [403, "unknown_brand"]]);
  eq("§4.5 on: monthly_limit 2 lets two through", [await s.call(tok("B")), await s.call(tok("B")), await s.call(tok("B"))], [[200, null], [200, null], [429, "over_limit"]]);
  eq("§4.6 a refused call is not counted", db.used["B|realtime"], 2);
  db.broken = true; s.t.ms += 60_000;
  eq("§4.7 a database that stops answering blocks no valid token", [await s.call(tok("A")), await s.call(tok("B"))], [[200, null], [200, null]]);
  const csp = await s.csp(a.token);
  eq("§4.8 the room may be framed by that brand's sites only", csp, "frame-ancestors 'self' https://fox.co.il https://*.fox.co.il");
  eq("§4.9 no token, or a bad one: the page's own header stays", [await s.csp(), await s.csp("junk")], ["frame-ancestors *", "frame-ancestors *"]);
  s.close();
}
{
  const db = fakeDb(), s = await serve({ supabase: db, mode: "log" });
  const all = [undefined, forged, tok("C"), tok("Z"), tok("B"), tok("B"), tok("B"), tok("A")];
  const out = []; for (const t of all) out.push((await s.call(t))[0]);
  eq("§4.10 log blocks nothing", out, all.map(() => 200));
  await sleep(10);
  eq("§4.11 ...counts what carries a valid token, past the limit too", db.used, { "C|realtime": 1, "B|realtime": 3, "A|realtime": 1 });
  check("§4.12 ...and says what \"on\" would refuse", ["no_token", "bad_token", "inactive", "unknown_brand", "over its monthly limit"].every((w) => s.logs.some((l) => l.includes(w))), s.logs);
  s.close();
}
{
  const db = fakeDb({ broken: true }), s = await serve({ supabase: db, mode: "log" });
  eq("§4.13 no tables yet: every call passes, a session says so", [await s.call(), await s.call(tok("A")), (await s.session(KA, "https://fox.co.il")).reason], [[200, null], [200, null], "unavailable"]);
  await s.session(KA, "https://fox.co.il");
  eq("§4.14 ...and the missing table is asked once, not per request", db.reads, 1);
  s.close();
  const n = await serve({ supabase: null, mode: "log" });
  eq("§4.15 no database at all", [await n.call(tok("A")), (await n.session(KA, "https://fox.co.il")).token], [[200, null], null]); n.close();
}
{
  const db = fakeDb(), s = await serve({ supabase: db, mode: "off" });
  eq("§4.16 off: passes, counts nothing, signs nothing", [await s.call(tok("A")), (await s.session(KA, "https://fox.co.il")).token, db.used, db.reads], [[200, null], null, {}, 0]); s.close();
  const w = await serve({ supabase: fakeDb(), mode: "on", secret: "short" });
  eq("§4.17 on without a real secret: refuses, and says why in the log", [(await w.call(tok("A")))[0], w.logs.some((l) => l.includes("BRAND_TOKEN_SECRET"))], [403, true]); w.close();
}

/* ── §5 wired in ────────────────────────────────────────────────────────────── */
const SERVER = read("server.js"), ROOMJS = read("fitting-room/brand-token.js"), WIDGET = read("widget/pear-widget.js");
const guarded = [...SERVER.matchAll(/app\.(?:get|post)\("(\/api\/[a-z-]+)", \w+, brands\.guard\("\w+"\)/g)].map((x) => x[1])
  .concat([...SERVER.matchAll(/^mountTokenRoute\("([^"]+)"\)/gm)].map((x) => x[1])).sort();
eq("§5.1 every costly route is guarded, and the room signs exactly those", [...ROOMJS.match(/var GUARDED = \[([^\]]+)\]/)[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]).sort(), guarded);
eq("§5.2 ...nine of them", guarded.length, 9);
eq("§5.3 the token route is guarded on GET and POST", (SERVER.match(/brands\.guard\("realtime"\), mintToken/g) || []).length, 2);
check("§5.4 the room page's guard runs before the static files", SERVER.indexOf("brands.frame") < SERVER.indexOf("/* ── Public roots") && SERVER.indexOf("brands.frame") > 0);
const INDEX = read("fitting-room/index.html");
check("§5.5 brand-token.js loads before app.js", INDEX.indexOf("brand-token.js") > 0 && INDEX.indexOf("brand-token.js") < INDEX.search(/src="(\.\/)?app\.js/));
eq("§5.6 frame-ancestors with nothing usable is no header", frameAncestors(["co.il"]), null);

/* ── §6 the widget ──────────────────────────────────────────────────────────── */
const PDP = `<html><head><meta property="og:image" content="https://cdn.shopify.com/s/files/1/a-front.jpg"></head><body><h1>Tee</h1>
  <ul class="product__media-list"><li class="product__media-item"><img src="https://cdn.shopify.com/s/files/1/a-front.jpg"></li>
  <li class="product__media-item"><img src="https://cdn.shopify.com/s/files/1/a-back.jpg"></li></ul>
  <form action="/cart/add"><button type="submit">Add to cart</button></form></body></html>`;
async function widget(answer, { beforeClick = 60, key = KA } = {}) {
  const dom = new JSDOM(PDP, { runScripts: "dangerously", url: "https://www.fox.co.il/products/tee", virtualConsole: new VirtualConsole() });
  const w = dom.window, calls = [];
  w.fetch = (url, o) => {
    calls.push({ url: String(url), o });
    if (String(url).endsWith("/api/brand-session")) return answer();
    return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
  };
  const s = w.document.createElement("script");
  s.setAttribute("data-pear-key", key); s.textContent = WIDGET;
  w.document.head.appendChild(s);
  if (w.document.readyState === "loading") await new Promise((r) => w.document.addEventListener("DOMContentLoaded", r, { once: true }));
  w.dispatchEvent(new w.Event("load"));
  await sleep(beforeClick);
  w.document.querySelector(".pear-widget-btn")?.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  const opened = !!w.document.querySelector(".pear-widget-frame");
  await sleep(60);
  const frame = w.document.querySelector(".pear-widget-frame");
  return { w, calls, opened, params: new URLSearchParams(frame?.src.split("?")[1] || ""),
    sessions: calls.filter((c) => c.url.endsWith("/api/brand-session")), classify: calls.find((c) => c.url.includes("/api/classify-images")) };
}
const ok = (body) => () => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
{
  const exp = Math.floor(Date.now() / 1000) + 1800;
  const r = await widget(ok({ token: "v1.x.y", exp }));
  eq("§6.1 one session request, carrying the key", r.sessions.map((c) => JSON.parse(c.o.body)), [{ key: KA }]);
  eq("§6.2 the token is on the room's URL", r.params.get("pear_brand"), "v1.x.y");
  eq("§6.3 ...and on the widget's own classify call", r.classify?.o.headers["X-Pear-Brand"], "v1.x.y");
  check("§6.4 ...and kept for the tab's next product page", Object.keys(r.w.sessionStorage).some((k) => k.startsWith("pear_brand_session:")));
  r.w.close();
  const f = await widget(() => Promise.reject(new Error("offline")));
  check("§6.5 no answer: the room opens as before, unsigned", f.opened && !f.params.has("pear_brand") && !!f.classify && !f.classify.o.headers["X-Pear-Brand"]);
  f.w.close();
  const p = await widget(() => new Promise(() => {}));
  check("§6.6 a slow answer never delays the room; it is told one is pending", p.opened && p.params.get("pear_brand_pending") === "1");
  p.w.close();
}

/* ── §7 the room ────────────────────────────────────────────────────────────── */
function room(query, { framed = true } = {}) {
  const dom = new JSDOM("<html><body></body></html>", { runScripts: "outside-only", url: "https://app.pear-ai.io/fitting-room/" + query });
  const w = dom.window, sent = [], asked = [];
  const parent = { postMessage: (d) => asked.push(d) };
  if (framed) w.__parent = parent;
  w.Headers = Headers; w.URL = URL;
  w.fetch = (url, o) => { sent.push({ url: String(url), brand: o?.headers instanceof Headers ? o.headers.get("X-Pear-Brand") : null, type: o?.headers instanceof Headers ? o.headers.get("Content-Type") : null }); return Promise.resolve({}); };
  /* jsdom's window.parent cannot be replaced: the script gets a window whose parent can. */
  const view = new Proxy(w, { get: (t, k) => (k === "parent" ? (framed ? parent : view) : typeof t[k] === "function" && k !== "fetch" ? t[k].bind(t) : t[k]), set: (t, k, v) => { t[k] = v; return true; } });
  new Function("window", "location", "atob", "URLSearchParams", "Headers", "URL", ROOMJS)(view, w.location, atob, URLSearchParams, Headers, URL);
  const answer = (token, source = parent) => { const e = new w.Event("message"); Object.assign(e, { source, data: { type: "PEAR_BRAND_TOKEN", token } }); w.dispatchEvent(e); };
  return { w, sent, asked, answer };
}
const live = (min) => signBrandToken({ b: "A", d: [], exp: Math.floor(Date.now() / 1000) + min * 60 }, SECRET);
{
  const t = live(20), r = room("?pear_brand=" + t);
  r.w.fetch("/api/garment-box?image_url=x");
  r.w.fetch("/api/photo-tryon", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  r.w.fetch("/api/size", { method: "POST" }); r.w.fetch("https://elsewhere.example/api/tryon");
  eq("§7.1 the guarded calls carry the token at once, nothing else does", r.sent.map((s) => s.brand), [t, t, null, null]);
  eq("§7.2 the call's own headers survive", r.sent[1].type, "application/json");
  eq("§7.3 a fresh token asks nobody", r.asked.length, 0);
}
{
  const old = live(-1), next = live(30), r = room("?pear_brand=" + old);
  const a = r.w.fetch("/api/realtime-token"), b = r.w.fetch("/api/garment-fit");
  eq("§7.4 an expired token is asked for again, once", r.asked, [{ type: "PEAR_BRAND_TOKEN_REQUEST" }]);
  r.answer("evil", {});
  await sleep(5);
  eq("§7.5 a page that is not the parent is not heard", r.sent.length, 0);
  r.answer(next); await a; await b;
  eq("§7.6 ...and both calls go out with the new one", r.sent.map((s) => s.brand), [next, next]);
}
{
  const r = room("?pear_brand_pending=1"), t0 = Date.now();
  await r.w.fetch("/api/realtime-token");
  const first = Date.now() - t0;
  await r.w.fetch("/api/realtime-token");
  check("§7.7 no answer: the call goes out unsigned after ~2s, and only the first one waits", r.sent.length === 2 && first >= 1900 && first < 3500 && Date.now() - t0 - first < 200, `first ${first}ms`);
  const plain = room("");
  plain.w.fetch("/api/realtime-token");
  eq("§7.8 a room opened with neither parameter is untouched", [plain.sent.length, plain.asked.length], [1, 0]);
}

if (fails) { console.log(`\n${fails} check(s) FAILED`); process.exit(1); }
process.exit(0);
