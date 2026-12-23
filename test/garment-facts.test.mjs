/* THE GARMENT'S FACTS ARE KEPT WHEN ITS PHOTOS DID NOT CHANGE (2026-10-31, TEST sessions only).
   The classifier's PEAR_UPDATE_GARMENT is the only delivery of the fabric colour, the printed text and the plain-rear verdict.
   The widget's ready signal carried none, and the room's `unchanged` return dropped them from a correction whose photos matched
   - so on the common path no prompt named the colour (FOX PEAK #4e3b38, CHICAGO #000000). §1 runs the room's block on its own,
   §2 the hold for a verdict that lands before the room has its garment, §3 the widget's ready signal, §4 where the block sits. */
import { readFileSync } from "node:fs";
const APP = readFileSync(new URL("../fitting-room/app.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const WIDGET = readFileSync(new URL("../widget/pear-widget.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
let fails = 0;
function check(label, cond, detail) {
  if (!cond) fails++;
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond && detail !== undefined) console.log(`        ${detail}`);
}
function between(src, a, b) {
  const i = src.indexOf(a); if (i === -1) throw new Error(`no "${a}"`);
  const j = src.indexOf(b, i); if (j === -1) throw new Error(`no "${b}"`);
  return src.slice(i, j);
}

const BLOCK = between(APP, "  /* ── THE GARMENT'S FACTS, KEPT WHEN ITS PHOTOS DID NOT CHANGE", "  const front = e.data.garment_url;");
const run = (test, data, target, held = null) => new Function("e", "target", "fullRoom", "_earlyGarmentFacts",
  BLOCK + "\nreturn _earlyGarmentFacts;")({ data }, target, () => test, held);

console.log("\n── §1 the room's block ──");
{
  const ready = { type: "PEAR_UPDATE_GARMENT", garment_classify_done: true, garment_color_hex: "#4e3b38", garment_text_ocr: "PEAK", garment_back_is_plain: false };
  const t = {};
  run(true, ready, t);
  check("§1.1 every shopper's session keeps the ready signal's colour, text and plain-rear verdict (no photos on it)",
    t.colorHex === "#4e3b38" && t.textOcr === "PEAK" && t.backIsPlain === false, JSON.stringify(t));
  const s = {};
  run(false, ready, s);
  check("§1.2 ?pear_base=1 (the A/B arm): nothing", Object.keys(s).length === 0, JSON.stringify(s));
  const k = { colorHex: "#ffffff", textOcr: "OLD" };
  run(true, { garment_text_ocr: "" }, k);
  check("§1.3 an absent colour never clears a known one; an empty text is a real verdict (plain)",
    k.colorHex === "#ffffff" && k.textOcr === "", JSON.stringify(k));
  const n = { colorHex: "#111111" };
  run(true, { garment_color_hex: "", garment_back_is_plain: "yes" }, n);
  check("§1.4 an empty colour and a non-boolean plain-rear are no verdicts", n.colorHex === "#111111" && !("backIsPlain" in n), JSON.stringify(n));
}

console.log("\n── §2 a verdict before the room has its garment ──");
{
  const held = run(true, { garment_color_hex: "#000000", garment_back_is_plain: true }, null);
  check("§2.1 held while the room has no garment", held && held.colorHex === "#000000" && held.backIsPlain === true, JSON.stringify(held));
  const merged = run(true, { garment_text_ocr: "CHICAGO" }, null, held);
  check("§2.2 a later verdict adds to the hold", merged.colorHex === "#000000" && merged.textOcr === "CHICAGO", JSON.stringify(merged));
  check("§2.3 ...which holds nothing either", run(false, { garment_color_hex: "#000000" }, null) === null);
  const REPLAY = between(APP, "function replayEarlyGarmentUpdate() {", "\nwindow.addEventListener(\"message\"");
  const item = { name: "PEAK" };
  const out = new Function("_earlyGarmentFacts", "_handoffItem", "activeItem", "_earlyGarmentUpdate",
    REPLAY + "\nconst r = replayEarlyGarmentUpdate(); return { r, left: _earlyGarmentFacts };")(merged, item, item, null);
  check("§2.4 the room's entry applies the hold to its own garment and clears it",
    item.colorHex === "#000000" && item.textOcr === "CHICAGO" && item.backIsPlain === true && out.left === null, JSON.stringify({ item, out }));
}

console.log("\n── §3 the widget's ready signal ──");
{
  const sig = between(WIDGET, "{ type: \"PEAR_UPDATE_GARMENT\", garment_classify_done: true,", "productSignals(res)));");
  check("§3.1 the ready signal carries the colour, the text and the plain-rear verdict, omitted when unknown",
    /garment_color_hex: res\.colorHex \|\| undefined/.test(sig) &&
    /garment_text_ocr: typeof res\.textOcr === "string" \? res\.textOcr : undefined/.test(sig) &&
    /garment_back_is_plain: typeof res\.backIsPlain === "boolean" \? res\.backIsPlain : undefined/.test(sig), sig);
}

console.log("\n── §4 where it sits ──");
{
  const handler = between(APP, "if (typeof _galleryValidated !== \"undefined\") _galleryValidated = true;", "if (unchanged) {");
  const at = handler.indexOf("THE GARMENT'S FACTS, KEPT");
  check("§4.1 above the `!front` guard (the ready signal has no photos) and so above the unchanged return",
    at > 0 && at < handler.indexOf("if (!front) return;") && at < handler.indexOf("const unchanged ="));
  check("§4.2 the changed-photos path still stores the facts below, as before",
    /if \(typeof e\.data\.garment_color_hex === "string" && e\.data\.garment_color_hex\) \{\n\s*target\.colorHex = e\.data\.garment_color_hex;/.test(APP));
  check("§4.3 a TEST record says which facts the prompt could name (ctx.facts)", /facts: activeItem \? \{ color: activeItem\.colorHex/.test(APP));
}

console.log("\n── §5 the engine: a TEST request names a dark brown, a shopper's is unchanged ──");
{
  const P = await import("../lib/prompts.js");
  const item = { name: "PEAK tee", title: "PEAK oversized tee", category: "top", garmentType: "upper_body", __bottoms: false, textOcr: "PEAK", backIsPlain: false };
  const fabric = (hex, test, angle = "front") => (P.promptForRequest(P.sanitizePromptRequest({ kind: "single", item: { ...item, colorHex: hex }, angle, delta: 0,
    ...(test ? { test: true } : {}) })).match(/Fabric: ([^.]+)\./) || [, null])[1];
  check("§5.1 PEAK's #4e3b38: a shopper's request still says charcoal (the approved wire)", fabric("#4e3b38", false) === "charcoal");
  check("§5.2 ...a TEST request says dark brown, front and back", fabric("#4e3b38", true) === "dark brown" && fabric("#4e3b38", true, "back") === "dark brown");
  check("§5.3 near-black stays black under the floor (#0f0a05, #140f23); black and white unchanged",
    ["#0f0a05", "#140f23", "#000000"].every((h) => fabric(h, true) === "black") && fabric("#ffffff", true) === "white");
  check("§5.4 the flag only travels as a real boolean", !("test" in P.sanitizePromptRequest({ test: "1" })) && P.sanitizePromptRequest({ test: true }).test === true);
  const after = P.promptForRequest(P.sanitizePromptRequest({ kind: "single", item: { ...item, colorHex: "#4e3b38" }, angle: "front", delta: 0 }));
  check("§5.5 the request state resets - the next shopper request after a TEST one is the shopper's", /Fabric: charcoal\./.test(after));
  check("§5.6 the room asks with the flags for EVERY shopper (2026-12-23, §7.39), never by the TEST key",
    /\.\.\.\(typeof fullRoom === "function" && fullRoom\(\) \? \{ test: true \} : \{\}\),/.test(APP) && /\.\.\.\(typeof fullRoom === "function" && fullRoom\(\) \? \{ hemEdge: true \} : \{\}\),/.test(APP));
}

console.log("\n── §6 WHAT THE OWNER MEASURES IS WHAT A SHOPPER GETS (2026-12-23) ──");
{
  const src = between(APP, "function fullRoom() {", "\nfunction traceEnabled() {");
  const on = (search) => new Function("location", src + "\nreturn fullRoom();")({ search });
  check("§6.1 a shopper with a real store key gets the whole room; only ?pear_base=1 takes it away",
    on("") === true && on("?pear_key=pk_x&brand_token=y") === true && on("?pear_key=TEST") === true && on("?pear_base=1") === false);
  /* The key TEST may only RECORD. Every use of traceEnabled() is the recorder's own, or an error text for the store owner. */
  const uses = APP.split("\n").filter((l) => /traceEnabled\(\)/.test(l) && !/^\s*(\/?\*|function traceEnabled)/.test(l) && !/^\s{3}\S.*\(traceEnabled\(\)\)/.test(l));
  const allowed = [/err\?\.message/, /return "";/, /if \(!traceEnabled\(\)\) return;/, /const testing = /];
  check("§6.2 no rendering decision hangs on the TEST key", uses.every((l) => allowed.some((re) => re.test(l))), uses.filter((l) => !allowed.some((re) => re.test(l))).join("\n        "));
}

console.log("\n── §7 a V-neck is called one, on the front, by its own title (2026-12-23) ──");
{
  const P = await import("../lib/prompts.js");
  const p = (name, angle = "front", test = true) => P.promptForRequest(P.sanitizePromptRequest({ kind: "single", item: { name, type: "tops", fitCut: "regular", fitHem: "hip" }, angle, delta: 0, ...(test ? { test: true, hemEdge: true } : {}) }));
  check("§7.1 the reported tee's front says V-shaped, not plain", ["טישרט בייסיק צווארון V", "חולצת טי צוארון וי", "Basic V-Neck T-Shirt", "טישרט וי-נק"]
    .every((n) => /the reference's V-shaped knit neckline and smooth unbroken front/.test(p(n)) && !/plain knit neckline/.test(p(n)) && p(n).length <= 650));
  const swap = (t) => t.replace("V-shaped knit neckline", "plain knit neckline");
  check("§7.2 one adjective and nothing else; a round-neck tee, a V that only begins a word, and a button-down are untouched",
    swap(p("טישרט בייסיק צווארון V")) === p("טישרט בייסיק") && ["טישרט PEAK", "טישרט צווארון Vintage", "חולצת טי צווארון ויסקוזה", "חולצה מכופתרת צווארון V"].every((n) => !/V-shaped/.test(p(n))));
  check("§7.3 never on the back, never in the A/B arm", !/V-shaped/.test(p("טישרט בייסיק צווארון V", "back")) && !/V-shaped/.test(p("טישרט בייסיק צווארון V", "front", false)));
  /* The reported picture itself: the back photo of a tee is never called a shirt again, and only a top that does not open in front has the straight hem. */
  check("§7.4 the back of a tee is a t-shirt on every shopper's wire, never a \"shirt\"", /static t-shirt's REAR\/BACK/.test(p("טישרט בייסיק צווארון V", "back")) && !/(?<!t-)\bshirt\b/i.test(p("טישרט בייסיק צווארון V", "back")));
  check("§7.5 the straight-hem sentence is not spent on a button-down (its hem is cut in a curve)", !/hem is one straight/.test(p("חולצה מכופתרת", "back")) && /hem is one straight/.test(p("טישרט PEAK", "back")));
}

console.log(fails === 0 ? "\ngarment-facts: OK" : `\ngarment-facts: ${fails} FAILED`);
process.exit(fails === 0 ? 0 : 1);
