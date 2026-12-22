/* THE SAME PLACE AFTER A REFRESH (2026-12-23) - "if you refresh in the middle it must not go back to the beginning".
   Runs app.js's own block (PLACE_KEY … init) on a fake page and a fake sessionStorage, and the widget's half of it
   (the room is opened again only by a RELOAD of the same page with the room open) in jsdom. */
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const APP = readFileSync(new URL("../fitting-room/app.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const PW = readFileSync(new URL("../widget/pear-widget.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
let fails = 0;
const check = (name, ok, detail = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n      ${detail}`}`); };

const from = APP.indexOf('const PLACE_KEY = "pear_place"');
const block = APP.slice(from, APP.indexOf("\nfunction init() {", from));
check("extracted the block", from > 0 && block.length > 1000);

function room({ store, nav = "reload", search = "?garment_name=Tee", at = 1_000_000, consent = true, ladder = ["S", "M", "L"] } = {}) {
  const els = {};
  const el = (id, active) => (els[id] ??= { id, value: "", hidden: true, classList: { on: !!active, contains() { return this.on; } } });
  for (const id of ["userName", "userEmail", "height", "weight", "chest", "waist", "legs", "sizeForm", "identityForm", "screen-otp", "screen-fitting"]) el(id);
  el("screen-calculator", true);
  const log = [], listeners = {};
  const api = new Function("$", "location", "performance", "sessionStorage", "document", "addEventListener", "Date", "log", `
    let PEAR_OTP_PENDING = null, currentUserGender = null, activeTryOnSize = null, currentUserSize = "M", fitMode = "live", otpEndsAt = 0;
    const setGender = (g) => { currentUserGender = g; };
    const setFitMode = (m) => { fitMode = m; };
    const activeSizeLadder = () => ${JSON.stringify(ladder)};
    const setupOtpScreen = () => log.push("setupOtp");
    const showOtpScreen = (email, s) => log.push("otp " + email + " " + s);
    const hasTermsConsent = () => ${consent};
    const calculateSize = () => ({ then: (f) => f() });
    const goToFitting = (o) => log.push("room " + JSON.stringify(o));
    ${block}
    return { savePlace, forget() { placeForgotten = true; }, resumeIdentity, resumeSizeForm, resumeRoom, resumedSize,
      get place() { return resumedPlace; }, get gender() { return currentUserGender; }, get mode() { return fitMode; }, get pending() { return PEAR_OTP_PENDING; },
      set(o) { if ("otp" in o) PEAR_OTP_PENDING = o.otp; if ("ends" in o) otpEndsAt = o.ends; if ("gender" in o) currentUserGender = o.gender; if ("size" in o) activeTryOnSize = o.size; if ("mode" in o) fitMode = o.mode; } };`)(
    (id) => els[id] || null, { search }, { getEntriesByType: () => [{ type: nav }] },
    { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
    { hidden: false, addEventListener() {} }, (t, f) => { listeners[t] = f; }, { now: () => at }, log);
  return { api, els, log, leave: () => listeners.pagehide() };
}

console.log("\n── the emailed code ──");
{
  const store = {};
  const a = room({ store, nav: "navigate" });
  a.els["screen-otp"].hidden = false; a.els.userName.value = "Noa"; a.els.userEmail.value = "n@x.co";
  a.api.set({ otp: { deviceId: "d1", name: "Noa", email: "n@x.co" }, ends: 1_040_000 });
  a.leave();
  const b = room({ store, at: 1_010_000 });
  b.api.resumeIdentity();
  check("the code screen comes back with the time that is left, and nothing is sent again",
    b.log.join("|") === "setupOtp|otp n@x.co 30" && b.api.pending.deviceId === "d1", b.log.join("|"));
  const late = room({ store, at: 1_200_000 }); late.api.resumeIdentity();
  check("a code that lapsed meanwhile comes back as lapsed, not as a fresh minute", late.log.at(-1) === "otp n@x.co 0", late.log.join("|"));
  check("the code itself is never written", !/otpInput|"code"/.test(block));
}

console.log("\n── logging out ──");
{
  const store = {};
  const a = room({ store, nav: "navigate" });
  a.els.identityForm.hidden = false; a.els.userName.value = "Noa"; a.els.userEmail.value = "n@x.co";
  a.leave();
  check("(control) leaving the form keeps it for a refresh", !!store.pear_place);
  delete store.pear_place; a.api.forget(); a.leave();
  check("the reload that logs out leaves nothing behind for the next person", store.pear_place === undefined);
  const out = APP.slice(APP.indexOf("function logoutUser() {"), APP.indexOf("function setupProfileButton() {"));
  check("...because logging out forgets the place before it reloads, with the consent and the garments tried",
    out.indexOf("placeForgotten = true") > 0 && out.indexOf("placeForgotten = true") < out.indexOf("location.reload()") &&
    ["sessionStorage.removeItem(PLACE_KEY)", "localStorage.removeItem(PEAR_CONSENT_KEY)", "localStorage.removeItem(TRIED_KEY)", "localStorage.removeItem(PEAR_DEVICE_KEY)"].every((x) => out.includes(x)));
}

console.log("\n── typed measurements ──");
{
  const store = {};
  const a = room({ store, nav: "navigate" });
  a.els.sizeForm.hidden = false; Object.assign(a.els.height, { value: "178" }); a.els.chest.value = "100"; a.api.set({ gender: "women" });
  a.leave();
  const b = room({ store }); b.api.resumeSizeForm(); b.api.resumeRoom();
  check("height, chest and gender are back", b.els.height.value === "178" && b.els.chest.value === "100" && b.api.gender === "women");
  check("...and the room is not entered for a shopper who had not entered it", b.log.length === 0, b.log.join("|"));
  const c = room({ store, nav: "navigate" }); c.api.resumeSizeForm();
  check("opening the room anew is not a refresh - nothing is put back", c.api.place === null && c.els.height.value === "");
  const d = room({ store, search: "?garment_name=Jeans" });
  check("another item starts clean", d.api.place === null);
  const e = room({ store, at: 1_000_000 + 31 * 60 * 1000 });
  check("after half an hour it starts clean", e.api.place === null);
  const f = room({ store, nav: "navigate", search: "?garment_name=Tee&pear_resume=1" });
  check("the widget's re-open after a store refresh counts as one", !!f.api.place);
}

console.log("\n── the room and the size on the shopper ──");
{
  const store = {};
  const a = room({ store, nav: "navigate" });
  a.els["screen-calculator"].classList.on = false; a.els["screen-fitting"].classList.on = true;
  a.api.set({ size: "L", mode: "photo" }); a.leave();
  const b = room({ store }); b.api.resumeSizeForm();
  b.leave();
  check("refreshed again before it was put back - the place is still there", JSON.parse(store.pear_place).screen === "room");
  b.api.resumeRoom();
  check("straight back into the room, no transition", b.log.join() === 'room {"instant":true}', b.log.join("|"));
  check("...in the size that was on, once", b.api.resumedSize() === "L" && b.api.resumedSize() === null);
  check("...in the mode that was on", b.api.mode === "photo");
  const c = room({ store, ladder: ["36", "38"] });
  check("a size this item no longer offers is not forced on it", c.api.resumedSize() === null);
  const d = room({ store, consent: false }); d.api.resumeRoom();
  check("no consent on record: the form, never the room", d.log.length === 0);
}

console.log("\n── wiring ──");
{
  check("a resumed entry is not logged as another visit",
    /if \(!isResume\) fetch\("\/api\/track-tryon"/.test(APP) && /if \(!isResume\) logSessionMeasurements\(/.test(APP));
  check("the demo's one-measurement locks are still read before any of this",
    APP.indexOf("DEMO_GATE && isDemoGateLocked()) {\n    showDemoGateLockedMessage();") > 0 && !/isDemo\w*Locked|localStorage/.test(block));
}

console.log("\n── the store page: the room comes back only when it was open ──");
{
  const run = async (nav, saved) => {
    const dom = new JSDOM(`<!doctype html><html lang="he"><body><h1>Tee</h1><img src="https://cdn.shop.com/tee-front.jpg" width="800" height="1000">
      <form action="/cart/add"><button type="submit" name="add">Add to cart</button></form></body></html>`,
      { url: "https://www.shop.com/products/tee", runScripts: "outside-only", pretendToBeVisual: true });
    const w = dom.window;
    Object.defineProperty(w.HTMLImageElement.prototype, "naturalWidth", { get: () => 800 });
    Object.defineProperty(w.HTMLImageElement.prototype, "naturalHeight", { get: () => 1000 });
    w.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 300, height: 400, top: 0, left: 0, right: 300, bottom: 400, x: 0, y: 0 });
    w.fetch = () => Promise.reject(new Error("offline"));
    w.performance.getEntriesByType = () => [{ type: nav }];
    if (saved) w.sessionStorage.setItem("pear_room_open", JSON.stringify(saved));
    w.console = { ...console, log() {}, warn() {}, info() {} };
    w.eval(PW);
    await new Promise((r) => setTimeout(r, 900));
    const src = w.document.querySelector("iframe")?.src || "";
    const button = w.document.querySelectorAll(".pear-widget-btn").length;
    w.dispatchEvent(new w.Event("pagehide"));
    const kept = w.sessionStorage.getItem("pear_room_open");
    dom.window.close();
    return { src, button, kept };
  };
  const here = { path: "/products/tee", i: 0, at: Date.now() };
  const [back, fresh, other, old, none] = await Promise.all([
    run("reload", here), run("navigate", here), run("reload", { ...here, path: "/products/jeans" }),
    run("reload", { ...here, at: Date.now() - 40 * 60 * 1000 }), run("reload", null)]);
  check("the page has the PEAR button", none.button === 1, JSON.stringify(none));
  check("a refresh with the room open opens it again, and says so to the room", /[?&]pear_resume=1/.test(back.src), back.src.slice(0, 120));
  check("...and leaving with it open is remembered for the next refresh", !!back.kept && JSON.parse(back.kept).path === "/products/tee");
  check("coming to the page any other way does not", fresh.src === "");
  check("another product's room does not open here", other.src === "");
  check("nor one from more than half an hour ago", old.src === "");
  check("nor when the room was closed", none.src === "" && none.kept === null);
}

console.log(fails ? `\n${fails} FAILING` : "\nall green");
process.exit(fails ? 1 : 0);
