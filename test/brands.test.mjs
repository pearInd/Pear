/* Per-brand keys, allowed domains and usage counting (lib/brands.js, 2026-12-22).
   §1-§4 run the module; §5 runs the REAL server.js against a small stand-in for the database's
   REST API; §6 runs the real widget in jsdom; §7 runs the room's brandFetch(). */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import { JSDOM } from "jsdom";
import {
  createBrandService, enforceMode, frameAncestors, hostAllowed, normalizeDomain, originHost,
  resolveBrand, signBrandToken, verifyBrandToken,
} from "../lib/brands.js";

let failures = 0;
const check = (label, cond, detail) => {
  if (!cond) failures++;
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${cond || detail === undefined ? "" : `\n        ${JSON.stringify(detail)}`}`);
};
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const SECRET = "s".repeat(40);
const T0 = Date.parse("2026-12-22T21:00:00Z");
const FOX = { id: "b-fox", name: "FOX", public_key: "pk_fox0000000000000", allowed_domains: ["fox.co.il"], active: true, monthly_limit: null };
const OFF = { id: "b-off", name: "OFF", public_key: "pk_off0000000000000", allowed_domains: ["off.example"], active: false, monthly_limit: null };

console.log("\n── §1 domains ──");
check("§1.1 the domain, its www and its subdomains are allowed",
  ["fox.co.il", "www.fox.co.il", "shop.m.fox.co.il"].every((h) => hostAllowed(h, ["fox.co.il"])));
check("§1.2 look-alikes are not",
  !["evilfox.co.il", "fox.co.il.evil.com", "fox.co", "co.il", ""].some((h) => hostAllowed(h, ["fox.co.il"])));
check("§1.3 an empty or broken list allows nobody", !hostAllowed("fox.co.il", []) && !hostAllowed("fox.co.il", null) && !hostAllowed("fox.co.il", ["", "  "]));
check("§1.4 a stored address is read as its host",
  normalizeDomain("https://WWW.Fox.co.il:443/a?b") === "fox.co.il" && normalizeDomain("*.fox.co.il") === "fox.co.il");
check("§1.5 what is not a host is nothing", ["", "fox", "a b.com", "fox.co.il; script-src *", null].every((x) => normalizeDomain(x) === ""));
check("§1.6 Origin: port and case do not matter, 'null' and non-web origins are nothing",
  originHost("https://FOX.co.il:8443") === "fox.co.il" && ["null", "", undefined, "file://x", "fox.co.il"].every((o) => originHost(o) === ""));

console.log("\n── §2 which brand an embed belongs to ──");
const pick = (key, host, list = [FOX, OFF]) => { const r = resolveBrand(list, { key, host }); return r.ok ? r.brand.id : r.reason; };
check("§2.1 key + its own domain", pick(FOX.public_key, "www.fox.co.il") === "b-fox");
check("§2.2 key on another site is refused", pick(FOX.public_key, "thief.com") === "domain_not_allowed");
check("§2.3 an embed with no brand key gets nothing, even on the brand's own domain", ["", undefined, null, 7, "STORE_KEY", "TEST"].every((k) => pick(k, "fox.co.il") === "missing_key"));
check("§2.5 a wrong (rotated) pk_ key is refused", pick("pk_old", "fox.co.il") === "unknown_key");
check("§2.6 an inactive brand gets no session", pick(OFF.public_key, "off.example") === "brand_inactive");
check("§2.7 no Origin, no session", pick(FOX.public_key, "") === "no_origin");

console.log("\n── §3 the token ──");
const tok = signBrandToken(FOX, SECRET, T0);
check("§3.1 round trip", verifyBrandToken(tok, SECRET, T0).brandId === "b-fox");
check("§3.2 about 30 minutes, then expired", verifyBrandToken(tok, SECRET, T0 + 29 * 60e3).ok && verifyBrandToken(tok, SECRET, T0 + 30 * 60e3).reason === "expired_token");
const [v, p, m] = tok.split(".");
const forged = Buffer.from(JSON.stringify({ b: "b-off", d: ["evil.com"], e: 9e9 })).toString("base64url");
check("§3.3 another payload, signature or secret does not verify",
  [`${v}.${forged}.${m}`, `${v}.${p}.${m.slice(0, -2)}`, `bt2.${p}.${m}`, "x", "a.b.c", "x".repeat(9000)].every((t) => verifyBrandToken(t, SECRET, T0).reason === "bad_token")
  && verifyBrandToken(tok, "z".repeat(40), T0).reason === "bad_token" && verifyBrandToken(tok, "", T0).reason === "bad_token");
check("§3.4 no token is 'missing'", verifyBrandToken(undefined, SECRET, T0).reason === "missing_token");
check("§3.5 frame-ancestors names the brand's domains and nothing injected",
  frameAncestors(["fox.co.il", "x.com; script-src *"]) === "frame-ancestors https://fox.co.il https://*.fox.co.il" && frameAncestors([]) === null);

console.log("\n── §4 the guard ──");
/* A stand-in for the REST client: tables in memory, or a failure. */
function world({ enforce, secret = SECRET, brands = [FOX, OFF], usage = 0, fail, hang } = {}) {
  const w = { t: T0, counted: [], logs: [], jobs: [], reads: 0 };
  const answer = (data) => hang ? new Promise(() => {}) : Promise.resolve(fail || w.down ? { data: null, error: fail || { message: "down" } } : { data, error: null });
  const client = {
    from: (table) => {
      const q = { select: () => q, limit: () => q, eq: () => q, gte: () => q, in: () => q,
        then: (a, b) => { w.reads++; return answer(table === "brands" ? brands : [{ count: usage }]).then(a, b); } };
      return q;
    },
    rpc: (fn, a) => { if (!fail) w.counted.push([fn, a.p_brand_id, a.p_day, a.p_kind].join(" ")); return answer(null); },
  };
  const line = (...a) => w.logs.push(a.join(" "));
  w.svc = createBrandService({ getClient: () => client, env: { BRAND_ENFORCE: enforce, BRAND_TOKEN_SECRET: secret },
    now: () => w.t, log: { log: line, warn: line }, background: (j) => w.jobs.push(j), dbTimeoutMs: 40 });
  w.call = async (token, kind = "live_session") => {
    let out = "waiting";
    const res = { set() {}, status(c) { this.c = c; return this; }, json(b) { out = { code: this.c, ...b }; } };
    const run = w.svc.guard(kind)({ headers: token ? { "x-pear-brand": token } : {} }, res, () => { out = "passed"; });
    const atOnce = out;
    await run; await Promise.all(w.jobs);
    return Object.assign(typeof out === "string" ? { out } : { out: "refused", ...out }, { atOnce });
  };
  return w;
}
check("§4.1 the mode defaults to log", enforceMode() === "log" && enforceMode("yes") === "log" && enforceMode(" ON ") === "on" && enforceMode("off") === "off");
{
  const w = world({ enforce: "off" }); const r = await w.call(tok);
  check("§4.2 off: passes, nothing read or counted", r.out === "passed" && !w.reads && !w.counted.length);
}
{
  const w = world({}); const bad = await w.call(undefined), good = await w.call(tok);
  check("§4.3 log: a call with no token passes, at once, and is logged", bad.out === "passed" && bad.atOnce === "passed" && w.logs.some((l) => /missing_token/.test(l)), w.logs);
  check("§4.4 log: a valid one is counted once, by brand, day and kind", good.out === "passed" && w.counted.join() === "brand_usage_increment b-fox 2026-12-22 live_session", w.counted);
}
{
  const w = world({ hang: true }); const r = await w.call(tok);
  check("§4.5 log: a hanging database does not delay the call", r.atOnce === "passed");
}
{
  const w = world({ enforce: "on" });
  const none = await w.call(undefined), good = await w.call(tok), exp = (w.t = T0 + 31 * 60e3, await w.call(tok));
  check("§4.6 on: no token is 401, a valid one passes and is counted, an expired one is 401",
    none.code === 401 && none.reason === "missing_token" && good.out === "passed" && w.counted.length === 1 && exp.reason === "expired_token", { none, good, exp });
}
{
  const w = world({ enforce: "on" }); const r = await w.call(signBrandToken(OFF, SECRET, T0)), g = await w.call(signBrandToken({ id: "gone" }, SECRET, T0));
  check("§4.7 on: an inactive or deleted brand is 403 and not counted", r.code === 403 && r.reason === "brand_inactive" && g.reason === "unknown_brand" && !w.counted.length);
}
{
  const list = [{ ...FOX, monthly_limit: 10 }];
  const under = await world({ enforce: "on", brands: list, usage: 9 }).call(tok), over = await world({ enforce: "on", brands: list, usage: 10 }).call(tok);
  const log = await world({ brands: list, usage: 10 }).call(tok);
  check("§4.8 on: the monthly limit refuses at the limit, not before; log never does", under.out === "passed" && over.code === 429 && over.reason === "monthly_limit" && log.out === "passed");
  const w = world({ enforce: "on", brands: list, usage: 9 });
  const a = await w.call(tok), b = await w.call(tok);
  check("§4.9 ...and this server's own calls count before the next read", a.out === "passed" && b.reason === "monthly_limit");
}
for (const [what, opts] of [
  ["tables missing", { fail: { code: "PGRST205", message: "x" } }], ["database down", { fail: { message: "boom" } }], ["database hanging", { hang: true }],
]) {
  const w = world({ enforce: "on", ...opts });
  const none = await w.call(undefined), forgedTok = await w.call("bt1.a.b"), good = await w.call(tok);
  check(`§4.10 on, ${what}: a signed token still passes, no token and a forged one do not`,
    good.out === "passed" && none.code === 401 && forgedTok.reason === "bad_token" && w.logs.length > 0, { none, forgedTok, good });
}
for (const secret of ["", "abc"]) {
  const a = await world({ enforce: "on", secret }).call(tok), b = await world({ secret }).call(tok);
  check(`§4.11 on with ${secret ? "a short" : "no"} secret refuses everyone; log still passes`, a.code === 503 && a.reason === "not_configured" && b.out === "passed", { a, b });
}
{
  const opts = { enforce: "on" }, w = world(opts), off = signBrandToken(OFF, SECRET, T0);
  await w.call(tok); w.down = true;
  w.t = T0 + 5 * 60e3; const known = await w.call(off);
  w.t = T0 + 61 * 60e3; const later = await w.call(signBrandToken(OFF, SECRET, w.t));
  check("§4.12 the database fails later: the last list still refuses an inactive brand, for an hour", known.reason === "brand_inactive" && later.out === "passed", { known, later });
}
{
  const w = world({ enforce: "on" }); let out;
  const res = { set() {}, status(c) { this.c = c; return this; }, json() { out = this.c; } }, run = w.svc.guard("otp", { count: false });
  await run({ headers: {} }, res, () => { out = "passed"; }); const none = out;
  await run({ headers: { "x-pear-brand": tok } }, res, () => { out = "passed"; });
  check("§4.13 a route guarded without counting refuses the same way and counts nothing", none === 401 && out === "passed" && !w.counted.length);
}

console.log("\n── §5 the real server ──");
{
  const counted = [];
  let down = false;
  const db = http.createServer((req, res) => {
    let body = ""; req.on("data", (d) => body += d).on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (down) { res.statusCode = 404; return res.end(JSON.stringify({ code: "PGRST205", message: "missing" })); }
      if (req.url.startsWith("/rest/v1/brands")) return res.end(JSON.stringify([FOX, OFF]));
      if (req.url.startsWith("/rest/v1/rpc/brand_usage_increment")) { counted.push(JSON.parse(body).p_kind); res.statusCode = 204; return res.end(); }
      res.end("[]");
    });
  });
  await new Promise((r) => db.listen(0, "127.0.0.1", r));
  const servers = [];
  const start = async (enforce) => {
    const port = 20000 + Math.floor(Math.random() * 30000);
    const env = { PATH: process.env.PATH, PORT: String(port), BRAND_ENFORCE: enforce, BRAND_TOKEN_SECRET: SECRET, DECART_ALLOWED_ORIGINS: "https://app.pear-ai.io",
      SUPABASE_URL: `http://127.0.0.1:${db.address().port}`, SUPABASE_SERVICE_ROLE_KEY: "k", DECART_API_KEY: "", GEMINI_API_KEY: "", RESEND_API_KEY: "" };
    const child = spawn(process.execPath, ["server.js"], { cwd: new URL("..", import.meta.url), env, stdio: ["ignore", "pipe", "pipe"] });
    servers.push(child);
    let out = "";
    await new Promise((ok, bad) => {
      child.stdout.on("data", (d) => { out += d; if (out.includes(`localhost:${port}`)) ok(); });
      child.stderr.on("data", (d) => { out += d; });
      child.on("exit", () => bad(new Error("server.js did not start: " + out.slice(-800))));
    });
    const base = `http://127.0.0.1:${port}`;
    return (path, { method = "GET", body, headers = {} } = {}) => fetch(base + path, { method, body: body && JSON.stringify(body), headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers } });
  };
  try {
    const [on, log] = await Promise.all([start("on"), start("")]);
    const ask = (key, origin) => on("/api/brand-session", { method: "POST", body: { key }, headers: origin ? { Origin: origin } : {} });
    const s = await ask(FOX.public_key, "https://www.fox.co.il"), sj = await s.json();
    check("§5.1 /api/brand-session answers the store's own page, readable cross-origin", s.status === 200 && sj.ok && sj.expires_in === 1800 && s.headers.get("access-control-allow-origin") === "*", sj);
    const no = await Promise.all([["", "https://fox.co.il"], ["TEST", "https://fox.co.il"], [FOX.public_key, "https://thief.com"], [FOX.public_key, ""], [FOX.public_key, "https://platform.pear-ai.io"]]
      .map(async ([k, o]) => { const r = await ask(k, o); return r.status === 403 && (await r.json()).enforced === true; }));
    check("§5.2 ...nobody else: no key, another key, another site, no site; and says the room is closed", no.every(Boolean), no);
    const pre = await on("/api/classify-images", { method: "OPTIONS", headers: { Origin: "https://fox.co.il", "Access-Control-Request-Headers": "x-pear-brand" } });
    check("§5.3 the browser may send X-Pear-Brand from the store's page", pre.status === 204 && /x-pear-brand/i.test(pre.headers.get("access-control-allow-headers")));

    const ROUTES = [
      ["GET", "/api/realtime-token", "live_session"], ["POST", "/api/realtime-token", "live_session"], ["POST", "/api/tryon", "live_session"],
      ["POST", "/api/photo-tryon", "photo_tryon"], ["POST", "/api/body-estimate", "body_estimate"], ["POST", "/api/classify-images", "classify_images"],
      ["GET", "/api/garment-category", "garment_category"], ["GET", "/api/garment-box", "garment_box"], ["GET", "/api/garment-fit", "garment_fit"],
      ["POST", "/api/classify-garment", "classify_garment"],
    ];
    const refused = [], passed = [], logged = [];
    for (const [method, path] of ROUTES) {
      const body = method === "POST" ? { images: [] } : undefined;
      const is = async (r) => (await r.json().catch(() => ({}))).error === "brand_refused";
      refused.push(await is(await on(path, { method, body })));
      passed.push(!(await is(await on(path, { method, body, headers: { "X-Pear-Brand": sj.token } }))));
      logged.push(!(await is(await log(path, { method, body }))));
    }
    await new Promise((r) => setTimeout(r, 200));
    check("§5.4 on: every costly route refuses a call with no token", refused.every(Boolean), refused);
    check("§5.5 ...and lets a call with one through", passed.every(Boolean), passed);
    check("§5.6 log: none refuses anything", logged.every(Boolean), logged);
    check("§5.7 each route is counted as its own kind", counted.slice().sort().join() === ROUTES.map((r) => r[2]).sort().join(), counted);
    const room = async (srv, q, path = "/fitting-room/") => { const r = await srv(path + q), t = await r.text(); return { code: r.status, room: /app\.js/.test(t), csp: r.headers.get("content-security-policy") }; };
    const mine = await room(on, "?brand_token=" + sj.token);
    check("§5.8 the room page opens with a valid token, for that brand's domains only", mine.code === 200 && mine.room && mine.csp === "frame-ancestors https://fox.co.il https://*.fox.co.il", mine);
    const shut = await Promise.all(["", "?brand_token=junk", "?brand_token=a&brand_token=b", "?pear_debug=x", "?brand_token=" + signBrandToken(OFF, SECRET), "?brand_token=" + signBrandToken(FOX, SECRET, Date.now() - 31 * 60e3)]
      .flatMap((q) => ["/fitting-room", "/fitting-room/", "/fitting-room/index.html", "/Fitting-Room/index.html"].map((p) => room(on, q, p))));
    check("§5.8b ...and is closed to everything else, however it is spelled", shut.every((r) => r.code >= 401 && !r.room), shut);
    const html = await Promise.all(["/fitting-room//index.html", "/fitting-room/./index.html", "/fitting-room/%69ndex.html", "/fitting-room/index", "/fitting-room/index/", "/fitting-room//", "/FITTING-ROOM//index.html", "/widget/../fitting-room/index.html", "/widget/%2e%2e/fitting-room/index.html", "/widget/..%2ffitting-room/index.html", "//fitting-room/index.html", "/fitting-room/INDEX.html", "/"].map((p) => room(on, "", p)));
    check("§5.8c ...by any other path to the page", html.every((r) => !r.room), html);
    check("§5.8c2 ...while its files still load", (await on("/fitting-room/app.js")).status === 200 && (await on("/fitting-room/style.css")).status === 200);
    check("§5.8d log: the room opens as before", (await room(log, "")).room);
    const otp = await on("/api/send-otp", { method: "POST", body: {} });
    check("§5.8e the code email is behind it too", otp.status === 401 && (await otp.json()).error === "brand_refused");
    down = true;
    const cold = await start("on");
    const r = await cold("/api/garment-box", {}), t = await cold("/api/garment-box", { headers: { "X-Pear-Brand": sj.token } });
    const nb = await (await cold("/api/brand-session", { method: "POST", body: { key: FOX.public_key }, headers: { Origin: "https://fox.co.il" } })).json();
    check("§5.9 no database: no new sessions and no way in without one; a token already signed still works",
      r.status === 401 && (await t.json()).error !== "brand_refused" && nb.reason === "unavailable" && nb.enforced === true, nb);
  } catch (e) { check("§5 the server runs", false, String(e?.stack || e)); }
  finally { servers.forEach((c) => c.kill()); db.close(); db.closeAllConnections?.(); }
}

console.log("\n── §6 the widget ──");
{
  const WIDGET = read("widget/pear-widget.js");
  const IMG = "https://cdn.example.com/tee-front.jpg";
  const PAGE = `<!doctype html><html><head><title>Tee</title><meta property="og:type" content="product"><meta property="og:image" content="${IMG}">
    <script type="application/ld+json">{"@type":"Product","name":"Tee","image":["${IMG}"]}</script></head>
    <body><h1>Cotton Tee</h1><img src="${IMG}" width="600" height="800"><form action="/cart/add"><button type="submit" name="add">Add to cart</button></form></body></html>`;
  const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
  async function page({ session, classify = () => 200, key = "pk_x" }) {
    const dom = new JSDOM(PAGE, { runScripts: "dangerously", url: "https://shop.example.com/products/tee" });
    const w = dom.window, log = { sessions: [], classify: [] };
    w.fetch = (url, o = {}) => {
      if (String(url).includes("/api/brand-session")) { log.sessions.push(JSON.parse(o.body)); return session(log.sessions.length); }
      if (String(url).includes("/api/classify-images")) {
        log.classify.push(o.headers["X-Pear-Brand"] || "-");
        const status = classify(log.classify.length);
        return Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve({ results: ["front"], front_image_url: IMG, back_image_url: "" }) });
      }
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) });
    };
    const s = w.document.createElement("script");
    s.setAttribute("data-pear-key", key); s.textContent = WIDGET;
    w.document.head.appendChild(s);
    await tick(120);
    const open = async () => {
      (w.document.querySelector(".pear-widget-btn") || [...w.document.querySelectorAll("button")].find((b) => /pear/i.test(b.className + b.id))).click();
      await tick(80);
      return w.document.querySelector("iframe");
    };
    return { w, log, open };
  }
  const ok = (t) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, token: t, expires_in: 1800 }) });
  {
    const { w, log, open } = await page({ session: () => ok("TOK1") });
    const src = (await open())?.src || "";
    check("§6.1 the page asks once, with its key, before any press", log.sessions.length === 1 && log.sessions[0].key === "pk_x", log);
    check("§6.2 the token is on the room's URL and on the classifier's call", /[?&]brand_token=TOK1(&|$)/.test(src) && log.classify.length > 0 && log.classify.every((t) => t === "TOK1"), { src: src.slice(0, 120), c: log.classify });
    w.close();
  }
  {
    const { w, log, open } = await page({ session: () => Promise.reject(new Error("offline")) });
    const src = (await open())?.src || "";
    check("§6.3 no answer: the room is still asked for and the classifier runs, exactly as today", src.includes("/fitting-room/") && !src.includes("brand_token") && log.classify[0] === "-", log);
    w.close();
  }
  {
    const { w, log, open } = await page({ session: (n) => ok("T" + n), classify: (n) => (n === 1 ? 401 : 200) });
    await open();
    check("§6.4 a refused classifier call gets a fresh token and is tried once more", log.classify.slice(0, 2).join() === "T1,T2" && log.sessions.length === 2, log);
    w.close();
  }
  {
    let land; const late = new Promise((r) => { land = r; });
    const { w, open } = await page({ session: (n) => (n === 1 ? late.then(() => ok("LATE")) : ok("NEW")) });
    const frame = await open(), sent = [], before = frame.getAttribute("src");
    land(); await tick();
    check("§6.5 pressed before the token: the room waits for it and opens with it", !before && /[?&]brand_token=LATE$/.test(frame.src), { before, src: frame.src.slice(-40) });
    const base = new URL(frame.src).origin;
    frame.contentWindow.postMessage = (d, target) => sent.push([d.type, d.token, target].join(" "));
    const ask = (origin, source) => w.dispatchEvent(new w.MessageEvent("message", { data: { type: "PEAR_BRAND_TOKEN_REQUEST" }, origin, source }));
    const n = sent.length;
    ask("https://evil.com", frame.contentWindow); ask(base, w); await tick();
    check("§6.6 ...a request from anyone but the open room is ignored", sent.length === n);
    ask(base, frame.contentWindow); await tick();
    check("§6.7 ...the room's own request is answered with a fresh one", sent.at(-1) === `PEAR_BRAND_TOKEN NEW ${base}`, sent);
    w.close();
  }

  const refuse = (enforced) => () => Promise.resolve({ ok: false, status: 403, json: () => Promise.resolve({ ok: false, reason: "missing_key", enforced }) });
  const shut = await page({ session: refuse(true), key: "" });
  const gone = () => !shut.w.document.querySelector(".pear-widget-btn, iframe");
  const first = gone();
  shut.w.document.body.appendChild(shut.w.document.createElement("p")); shut.w.__pearReinject(); await tick(80);
  check("§6.8 a page the enforcing server refuses has no button, and none comes back", first && gone());
  shut.w.close();
  const open = await page({ session: refuse(false), key: "" });
  check("§6.9 ...while in log mode it opens at once, as before", /fitting-room/.test((await open.open())?.src || ""));
  open.w.close();
  let land; const late = new Promise((r) => { land = r; });
  const mid = await page({ session: () => late.then(refuse(true)) });
  await mid.open(); land(); await tick(30);
  check("§6.10 refused after the press: no room is ever asked for", !(mid.w.document.querySelector("iframe")?.getAttribute("src")) || !mid.w.document.querySelector(".pear-widget-btn"));
  mid.w.close();
}

console.log("\n── §7 the room ──");
{
  const APP = read("fitting-room/app.js");
  const block = APP.slice(APP.indexOf("const BRAND_RENEW_WAIT_MS"), APP.indexOf("const DEMO_FLAG ="));
  function room({ search = "", statuses, answer }) {
    const calls = [], listeners = [];
    const parent = { postMessage: (d) => { if (answer && d.type === "PEAR_BRAND_TOKEN_REQUEST") queueMicrotask(() => listeners.forEach((l) => l({ source: answer.from || parent, data: { type: "PEAR_BRAND_TOKEN", token: answer.token } }))); } };
    const window = { parent, addEventListener: (_t, l) => listeners.push(l) };
    const fetch = (_u, init = {}) => { calls.push(init.headers?.["X-Pear-Brand"] || "-"); return Promise.resolve({ status: statuses[calls.length - 1] ?? 200 }); };
    const brandFetch = new Function("window", "location", "fetch", "setTimeout", block + "\nreturn brandFetch;")(window, { search }, fetch, (f) => setTimeout(f, 20));
    return { brandFetch, calls };
  }
  let r = room({ search: "?brand_token=A", statuses: [200] });
  await r.brandFetch("/x", { headers: { Accept: "j" } });
  check("§7.1 the token from the URL goes on the call", r.calls.join() === "A");
  r = room({ statuses: [200] }); await r.brandFetch("/x");
  check("§7.2 no token: the call is made as before, once", r.calls.join() === "-");
  r = room({ search: "?brand_token=OLD", statuses: [401, 200], answer: { token: "NEW" } });
  check("§7.3 refused: a fresh token from the store page, one more try", (await r.brandFetch("/x")).status === 200 && r.calls.join() === "OLD,NEW");
  r = room({ statuses: [401, 401, 401], answer: { token: "NEW" } });
  check("§7.4 ...never more than one", (await r.brandFetch("/x")).status === 401 && r.calls.length === 2);
  r = room({ statuses: [401], answer: { token: "EVIL", from: {} } });
  check("§7.5 a token from anyone but the store page is ignored; the refusal comes back", (await r.brandFetch("/x")).status === 401 && r.calls.length === 1);
  const costly = [...APP.matchAll(/([\w$ ="?:()]*?)\(\s*(?:TOKEN_ENDPOINT, \{|`\$\{location\.origin\}\/api\/(?:body-estimate|photo-tryon|classify-garment|garment-category|garment-box|garment-fit)|"\/api\/send-otp")/g)].map((x) => x[1]);
  check("§7.6 every costly call in the room goes through it", costly.length === 10 && costly.every((c) => /brandFetch/.test(c)), costly);
}

console.log(failures ? `\n${failures} failure(s)` : "\nall passing");
process.exit(failures ? 1 : 0);
