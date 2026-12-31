/* Shopper passkeys (lib/passkeys.js, CLAUDE.md §7.43), with a software authenticator in place of the phone: real keys,
   real signatures, the real verifier. What must hold: nobody adds a passkey without the e-mailed code, an answer
   signs in once, and a server without the table leaves the room as it was. */
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { createPasskeyService } from "../lib/passkeys.js";
import { createBrandService, signBrandToken } from "../lib/brands.js";
import { fakePostgrest } from "./helpers/fake-postgrest.mjs";

let fails = 0;
const check = (label, ok, detail) => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); if (!ok && detail !== undefined) console.log("        " + JSON.stringify(detail)); };

const ORIGIN = "https://app.pear-ai.io", STORE = "https://www.fox.co.il";
const env = { BRAND_TOKEN_SECRET: "s".repeat(48), BRAND_ENFORCE: "on" };
const quiet = { log() {}, warn() {}, error() {} };
const sha = (b) => crypto.createHash("sha256").update(b).digest();
const b64u = (b) => Buffer.from(b).toString("base64url");

function phone({ rpId = "app.pear-ai.io", origin = ORIGIN, top = STORE, verified = true } = {}) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }), id = crypto.randomBytes(16);
  const client = (type, challenge) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: !!top, ...(top ? { topOrigin: top } : {}) }));
  const head = (flags) => Buffer.concat([sha(rpId), Buffer.from([flags | (verified ? 4 : 0)]), Buffer.alloc(4)]);
  const base = { id: b64u(id), rawId: b64u(id), type: "public-key", clientExtensionResults: {} };
  return {
    id: b64u(id),
    create(o) {
      const cose = isoCBOR.encode(new Map([[1, 2], [3, -7], [-1, 1], [-2, new Uint8Array(Buffer.from(jwk.x, "base64url"))], [-3, new Uint8Array(Buffer.from(jwk.y, "base64url"))]]));
      const auth = Buffer.concat([head(0x41), Buffer.alloc(16), Buffer.from([0, id.length]), id, Buffer.from(cose)]);
      return { ...base, response: { clientDataJSON: b64u(client("webauthn.create", o.challenge)), transports: ["internal"],
        attestationObject: b64u(isoCBOR.encode(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", new Uint8Array(auth)]]))) } };
    },
    get(o) {
      const c = client("webauthn.get", o.challenge), a = head(1);
      return { ...base, response: { clientDataJSON: b64u(c), authenticatorData: b64u(a), signature: b64u(crypto.sign("sha256", Buffer.concat([a, sha(c)]), privateKey)) } };
    },
  };
}

function world({ table = true, vars = env } = {}) {
  let clock = 1_800_000_000_000;
  const tables = { users: [
    { id: crypto.randomUUID(), email: "noa@x.co", name: "Noa", height: 170, weight: 60, device_id: "old" },
    { id: crypto.randomUUID(), email: "dan@x.co", name: "Dan", device_id: "dan" }], ...(table ? { user_passkeys: [] } : {}) };
  const db = createClient("http://db.test", "k", { auth: { persistSession: false }, global: { fetch: fakePostgrest(tables, { user_passkeys: "credential_id" }) } });
  const brands = createBrandService({ getClient: () => null, env: vars, now: () => clock, log: quiet });
  const svc = createPasskeyService({ getClient: () => db, env: vars, now: () => clock, log: quiet, mayEmbed: brands.mayEmbed,
    findUserByEmail: async (m) => tables.users.find((u) => u.email === m) || null, publicUser: ({ id, name, email }) => ({ id, name, email }) });
  const handler = svc.handler((req) => req.origin);
  const call = async (step, body, o = {}) => {
    const out = { code: 200 }, pass = signBrandToken({ id: "b", allowed_domains: ["fox.co.il"] }, vars.BRAND_TOKEN_SECRET || "x", clock);
    await handler({ params: { step }, body, origin: "origin" in o ? o.origin : ORIGIN, headers: { "x-pear-brand": o.pass ?? pass } },
      { set() {}, status(c) { out.code = c; return this; }, json(b) { out.body = b; return this; } });
    return { code: out.code, ...out.body };
  };
  const add = async (p, email = "noa@x.co") => {
    const ticket = svc.ticketFor(email), o = await call("register-options", { ticket });
    return { o, ticket, r: await call("register", { ticket, state: o.state, credential: p.create(o.options) }) };
  };
  const signIn = async (p, deviceId = "new-device", opts) => {
    const o = await call("login-options", {}, opts), body = { state: o.state, credential: p.get(o.options), deviceId };
    return { body, r: await call("login", body, opts) };
  };
  return { svc, tables, call, add, signIn, tick: (ms) => (clock += ms) };
}

console.log("\n── §1 add one after the code, then sign in without it ──");
{
  const w = world(), p = phone(), a = await w.add(p);
  check("§1.1 a proved address adds a passkey", a.r.code === 200 && w.tables.user_passkeys.length === 1, a.r);
  check("§1.2 it asks for the device's own check, and to be findable without an address",
    a.o.options.authenticatorSelection.userVerification === "required" && a.o.options.authenticatorSelection.residentKey === "required" && a.o.options.rp.id === "app.pear-ai.io", a.o.options);
  w.tick(1000);
  const s = await w.signIn(p);
  check("§1.3 the passkey alone signs in as that shopper", s.r.code === 200 && s.r.user.email === "noa@x.co", s.r);
  check("§1.4 ...and this browser is remembered as theirs", w.tables.users[0].device_id === "new-device");
  const again = await w.call("login", s.body);
  check("§1.5 the same answer sent again is refused", again.code === 401, again);
  w.tick(1000);
  check("§1.6 a new one works", (await w.signIn(p)).r.code === 200);
  const o2 = await w.call("register-options", { ticket: w.svc.ticketFor("noa@x.co") });
  check("§1.7 a device that has one is not given a second", o2.options.excludeCredentials[0].id === p.id, o2);
}

console.log("\n── §2 what must be refused ──");
{
  const w = world(), p = phone(), t = w.svc.ticketFor("noa@x.co");
  check("§2.1 no ticket, no passkey", (await w.call("register-options", {})).code === 401);
  check("§2.2 a ticket with another address written in it", (await w.call("register-options", { ticket: b64u(JSON.stringify({ m: "dan@x.co", k: "ticket", e: 9e15 })) + "." + t.split(".")[1] })).code === 401);
  const login = await w.call("login-options", {});
  check("§2.3 a sign-in challenge is not a ticket", (await w.call("register-options", { ticket: login.state })).code === 401);
  const o = await w.call("register-options", { ticket: t });
  check("§2.4 one shopper's challenge with another's ticket", (await w.call("register", { ticket: w.svc.ticketFor("dan@x.co"), state: o.state, credential: p.create(o.options) })).code === 404);
  check("§2.5 a passkey made for another site", (await w.add(phone({ rpId: "evil.co", origin: "https://evil.co" }))).r.code === 400);
  check("§2.6 without the face, finger or screen lock", (await w.add(phone({ verified: false }))).r.code === 400);
  check("§2.7 inside a page that is not a store of the pass", (await w.add(phone({ top: "https://evil.co" }))).r.code === 400);
  check("§2.8 nothing was stored by any of them", w.tables.user_passkeys.length === 0);
  await w.add(p); w.tick(1000);
  const fake = phone(), lo = await w.call("login-options", {});
  const forged = { ...fake.get(lo.options), id: p.id, rawId: p.id };
  check("§2.9 another key's signature under this passkey's id", (await w.call("login", { state: lo.state, credential: forged, deviceId: "d" })).code === 400);
  check("§2.10 a passkey nobody added", (await w.signIn(fake)).r.error === "unknown_passkey");
  check("§2.11 a request that is not from our own page", (await w.call("login-options", {}, { origin: null })).code === 403);
  const row = { ...w.tables.user_passkeys[0] }, dan = w.svc.ticketFor("dan@x.co"), od = await w.call("register-options", { ticket: dan });
  check("§2.12 a passkey cannot move to another account", (await w.call("register", { ticket: dan, state: od.state, credential: p.create(od.options) })).code === 409 && w.tables.user_passkeys[0].user_id === row.user_id);
  w.tick(11 * 60_000);
  check("§2.13 an old ticket", (await w.call("register-options", { ticket: t })).code === 401);
}

console.log("\n── §3 not set up: the room is as it was ──");
{
  check("§3.1 no table", (await world({ table: false }).call("login-options", {})).code === 503);
  const bare = world({ vars: {} });
  check("§3.2 no secret: no ticket and no options", bare.svc.ticketFor("noa@x.co") === null && (await bare.call("login-options", {})).code === 503);
  check("§3.3 Safari signs no store address, and works", await (async () => { const w = world(), p = phone({ top: "" }); return (await w.add(p)).r.code === 200; })());
}

console.log("\n── §4 the room and the widget ──");
{
  const read = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
  const APP = read("fitting-room/app.js"), HTML = read("fitting-room/index.html");
  check("§4.1 the widget lets the room use passkeys", /setAttribute\("allow", "camera; microphone; fullscreen; publickey-credentials-get; publickey-credentials-create"\)/.test(read("widget/pear-widget.js")));
  check("§4.2 both blocks are hidden in the page itself", /id="passkeySignIn"[^>]* hidden>/.test(HTML) && /id="passkeyOffer"[^>]* hidden>/.test(HTML));

  /* The real room code with the device and the server stood in for. */
  const block = APP.slice(APP.indexOf('const PASSKEY_KEY = "pear_passkey";'), APP.indexOf("   EMAIL OTP VERIFICATION - inserted")).replace(/\/\* =+\s*$/, "");
  const run = async ({ supported = true, options = 200, has = true, device = async () => ({ id: "c" }) } = {}) => {
    const els = {}, log = [], store = has ? { pear_passkey: "1" } : {};
    const el = (id) => (els[id] ||= { id, hidden: true, dataset: {}, classList: { toggle() {} }, addEventListener(_, f) { this.onclick = f; } });
    const api = new Function("$", "brandFetch", "window", "localStorage", "t", "toast", "routeUser", "setDeviceId", "stampAuthDate", "newUuid", "getActiveLang", "console", "setTimeout",
      `const OTP_IN_FLIGHT = {}; let PEAR_REAUTH_USER = null; ${block}; return { setupPasskeySignIn, signInWithPasskey, offerPasskey, ticket(v) { passkeyTicket = v; } };`)(
      el, async (url) => { log.push(url.split("/").pop()); return new Response(JSON.stringify({ ok: options === 200, options: {}, state: "s", user: { id: "u" } }), { status: options }); },
      { PearPasskey: { supported: async () => supported, ask: async (m, ready) => { await ready; return device(m); } } },
      { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } }, (k) => k, () => {}, (_, o) => log.push(o?.signedIn ? "ROUTED" : "routed silently"),
      () => log.push("device"), () => log.push("stamp"), () => "uuid", () => "he", { log() {}, warn() {} }, (f) => { log.push(els.passkeyDone.hidden ? "?" : "animation"); setImmediate(f); });
    await api.setupPasskeySignIn();
    return { api, els, log, store };
  };
  const cancel = async () => { throw Object.assign(new Error("x"), { name: "NotAllowedError" }); };
  const wait = () => new Promise((r) => setTimeout(r, 5));

  check("§4.3 no button on a device that cannot", (await run({ supported: false })).els.passkeySignIn.hidden);
  const off = await run({ options: 503 });
  off.api.ticket("t");
  const none = await run({ has: false });
  none.api.ticket("t");
  check("§4.3b no button where no passkey was ever added, and the offer after a code is still there", none.els.passkeySignIn.hidden && none.api.offerPasskey(() => {}) === true);
  check("§4.4 no button and no offer while the server has it off", off.els.passkeySignIn.hidden && off.api.offerPasskey(() => {}) === false);
  const ok = await run();
  await ok.api.signInWithPasskey();
  check("§4.5 a passkey sign-in goes straight in", !ok.els.passkeySignIn.hidden && ok.log.join() === "login-options,login,device,stamp,animation,ROUTED", ok.log);
  const no = await run({ device: cancel });
  await no.api.signInWithPasskey();
  check("§4.6 a cancelled one leaves the form, with a word", !no.log.includes("ROUTED") && no.els.identityError.hidden === false && no.els["btn-passkey-signin"].disabled === false, no.log);
  const skip = await run({ has: false }); let went = 0;
  skip.api.ticket("t");
  check("§4.7 the offer holds the next screen...", skip.api.offerPasskey(() => went++) === true && went === 0 && skip.els.passkeyOffer.hidden === false);
  skip.els["btn-passkey-skip"].onclick(); skip.els["btn-passkey-skip"].onclick();
  check("§4.8 ...and not now goes on, once", went === 1 && skip.els.passkeyOffer.hidden && !skip.store.pear_passkey);
  const add = await run({ has: false }); let on = 0;
  add.api.ticket("t"); add.api.offerPasskey(() => on++);
  await add.els["btn-passkey-add"].onclick(); await wait();
  check("§4.9 adding one goes on too, and is remembered", on === 1 && add.store.pear_passkey === "1" && add.log.includes("register") && add.log.includes("animation") && add.els.passkeyDone.hidden, add.log);
  const bad = await run({ device: cancel }); let after = 0;
  bad.api.ticket("t"); bad.api.offerPasskey(() => after++);
  await bad.els["btn-passkey-add"].onclick(); await wait();
  check("§4.10 a cancelled add stays on the offer with both ways open", after === 0 && !bad.els.passkeyOfferError.hidden && !bad.els["btn-passkey-add"].disabled);
}

console.log("\n── §5 the measurements are asked for once a month, not once a browser ──");
{
  const APP = readFileSync(new URL("../fitting-room/app.js", import.meta.url), "utf8");
  const cut = (a, b) => APP.slice(APP.indexOf(a), APP.indexOf(b, APP.indexOf(a)));
  const DAY = 86400000, ago = (d) => new Date(Date.now() - d * DAY).toISOString();
  const route = async (user, store = {}, opts, size = "M") => {
    const seen = [];
    const go = new Function("localStorage", "$", "calculateSize", "goToFitting", "showSizeForm", "currentUserSize",
      `let PEAR_USER, PEAR_USER_ID; const updateProfileButton = () => {}, hideAllScreen1Forms = () => {}; ${cut("const PEAR_LAST_MEASUREMENTS_KEY", "/* ====")}
       ${cut("const PEAR_CONSENT_KEY ", "/* Paint the consent lock.")} ${cut("function routeUser(user", "/* Send the current form's height")}; return { routeUser, clearTermsConsent };`)(
      { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } }, () => null, async () => {},
      (o) => seen.push(o.instant ? "room" : "logo to shirt, room"), (o) => seen.push(o?.refreshNotice ? "a month passed" : "measurements"), size);
    if (opts?.withdrew) go.clearTermsConsent();
    go.routeUser(user, opts);
    await new Promise((r) => setTimeout(r, 2));
    return seen.join();
  };
  const noa = (d) => ({ id: "u", height: 170, weight: 60, last_fitting_at: d == null ? null : ago(d) }), inNow = { signedIn: true };
  check("§5.1 a new browser, measured 3 days ago: straight in, with the logo", (await route(noa(3), {}, inNow)) === "logo to shirt, room");
  check("§5.2 a known device opens with no animation", (await route(noa(3))) === "room");
  check("§5.3 measured 31 days ago: asked, and told why", (await route(noa(31), {}, inNow)) === "a month passed");
  check("§5.4 this browser's own date wins", (await route(noa(0), { pear_last_measurements_date: ago(40) }, inNow)) === "a month passed");
  check("§5.5 the account's date is where the month starts here", await (async () => { const s = {}; await route(noa(20), s); return Date.now() - Date.parse(s.pear_last_measurements_date) > 19 * DAY; })());
  check("§5.6 no size for this item: the form, with no word of a month", (await route(noa(3), {}, inNow, null)) === "measurements");
  check("§5.7 a consent taken back here stays taken back", (await route(noa(3), {}, { signedIn: true, withdrew: true })) === "measurements");
  check("§5.8 never measured: the plain form", (await route({ id: "u" }, {}, inNow)) === "measurements");
}

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
