/* ESTIMATE FROM A PHOTO - height and weight, never the size, never a block.

   lib/body-estimate.js turns one photo into editable numbers for Screen 1 - height and
   weight, and the optional chest / waist / leg length. The
   contract this suite holds it to:
     §1 the request: only a usable data: URL image goes anywhere; typed numbers are KNOWN.
     §2 the answer: no person / low confidence / out of range fills nothing; a known
        height comes back unchanged; whole numbers.
     §3 the call: never rejects - no key, a throttle, a network error, an unreadable body
        all answer ok:false; a known height reaches the model as the scale.
     §4 the room: fills only empty fields, never picks the size itself, never names the
        model in shipped text, and the file inputs are not wired as measurements; the
        menu offers camera / photo / file and the camera stream is stopped on close. */

import { readFileSync } from "node:fs";
import {
  sanitizeBodyEstimateRequest, normalizeBodyEstimate, ESTIMATE_BOUNDS, estimateBodyFromPhoto, combineReadings, MIN_CONFIDENCE,
} from "../lib/body-estimate.js";

let fails = 0;
function check(label, cond, detail) {
  if (cond) console.log("  ✓ " + label);
  else { fails++; console.log("  ✗ " + label + (detail !== undefined ? "  → " + JSON.stringify(detail) : "")); }
}

const IMG = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";

console.log("\n── §1 the request ──");
{
  const r = sanitizeBodyEstimateRequest({ image: IMG, height: "178", weight: 74, gender: "men" });
  check("§1.1 a jpeg data URL is accepted", r.image && r.image.mimeType === "image/jpeg" && r.image.base64 === "/9j/4AAQSkZJRg==", r.image);
  check("§1.2 typed numbers are kept as known", r.height === 178 && r.weight === 74, r);
  check("§1.3 gender passes through", r.gender === "men");
  check("§1.4 a URL is not an image", sanitizeBodyEstimateRequest({ image: "https://x/y.jpg" }).image === null);
  check("§1.5 a non-image type is refused", sanitizeBodyEstimateRequest({ image: "data:text/html;base64,PGI+" }).image === null);
  check("§1.6 an oversize image is refused",
    sanitizeBodyEstimateRequest({ image: "data:image/jpeg;base64," + "A".repeat(3_000_001) }).image === null);
  const bad = sanitizeBodyEstimateRequest({ image: IMG, height: 999, weight: "x", gender: "other" });
  check("§1.7 out-of-range / junk fields become null", bad.height === null && bad.weight === null && bad.gender === null, bad);
  check("§1.8 no body at all is safe", sanitizeBodyEstimateRequest(undefined).image === null);
}

console.log("\n── §2 the answer ──");
{
  const good = { person_visible: true, height_cm: 177.6, weight_kg: 73.4, confidence: 0.8 };
  const r = normalizeBodyEstimate(good);
  check("§2.1 a confident reading rounds to whole cm / kg", r.ok && r.height === 178 && r.weight === 73, r);
  check("§2.2 no person fills nothing", normalizeBodyEstimate({ ...good, person_visible: false }).reason === "no_person");
  check("§2.3 a missing person flag fills nothing", normalizeBodyEstimate({ height_cm: 170, weight_kg: 70, confidence: 1 }).ok === false);
  check("§2.4 low confidence fills nothing",
    normalizeBodyEstimate({ ...good, confidence: MIN_CONFIDENCE - 0.01 }).reason === "low_confidence");
  check("§2.5 an implausible height fills nothing", normalizeBodyEstimate({ ...good, height_cm: 300 }).reason === "out_of_range");
  check("§2.6 an implausible weight fills nothing", normalizeBodyEstimate({ ...good, weight_kg: 5 }).reason === "out_of_range");
  const k = normalizeBodyEstimate({ ...good, height_cm: 160 }, { height: 182 });
  check("§2.7 a known height comes back unchanged", k.ok && k.height === 182, k);
  check("§2.8 junk is no person", normalizeBodyEstimate(null).ok === false);
  const full = { ...good, full_body_visible: true, chest_cm: 98.4, waist_cm: 84, leg_length_cm: 103 };
  const o = normalizeBodyEstimate(full);
  check("§2.9 the optional three come back rounded", o.chest === 98 && o.waist === 84 && o.legs === 103, o);
  const none = normalizeBodyEstimate({ ...good, chest_cm: 0, waist_cm: 300 }, { gender: "men" });
  check("§2.10 an unseen / implausible optional is derived from height and weight, and says so",
    none.ok && none.derived.join() === "chest,waist,legs"
    && Math.abs(none.chest - 155 * Math.sqrt(none.weight / none.height)) <= 1
    && Math.abs(none.waist - 134 * Math.sqrt(none.weight / none.height)) <= 1 && none.legs === Math.round(0.575 * none.height), none);
  check("§2.10b a plausible reading is kept, and is not derived", o.derived.length === 0, o);
  check("§2.11 leg length needs the whole body in frame, else it is derived",
    (() => { const n = normalizeBodyEstimate({ ...full, leg_length_cm: 90, full_body_visible: false }, { height: 178 }); return n.legs === 102 && n.derived.join() === "legs"; })());
  check("§2.12 a leg length out of proportion to the height is derived instead",
    (() => { const n = normalizeBodyEstimate({ ...full, leg_length_cm: 70 }); return n.legs === Math.round(0.575 * n.height) && n.derived.includes("legs"); })());
  check("§2.12b a chest the weight cannot carry is derived instead",
    normalizeBodyEstimate({ ...full, chest_cm: 140 }).derived.join() === "chest");
  check("§2.12c every body gets all three, inside the form's bounds", [[120, 30], [150, 45], [178, 74], [200, 85], [220, 200]].every(([h, w]) =>
    ["men", "women", null].every((gender) => {
      const n = normalizeBodyEstimate({ person_visible: true, height_cm: h, weight_kg: w, confidence: 0.8 }, { gender });
      return n.ok && ["chest", "waist", "legs"].every((k) => n[k] >= ESTIMATE_BOUNDS[k][0] && n[k] <= ESTIMATE_BOUNDS[k][1]);
    })));
  const kept = normalizeBodyEstimate(full, { chest: 110, legs: 95 });
  check("§2.13 known optional values come back unchanged", kept.chest === 110 && kept.legs === 95, kept);
  check("§2.14 no typed height and a body cropped above the knees: need_height, not a guess",
    normalizeBodyEstimate({ ...good, full_body_visible: false }).reason === "need_height");
  check("§2.15 ...with a typed height the cropped photo still gives the weight",
    normalizeBodyEstimate({ ...good, full_body_visible: false }, { height: 170 }).ok === true);
}

console.log("\n── §2b several readings → one ──");
{
  const R = (h, bmi, conf = 0.8, extra = {}) => ({ person_visible: true, full_body_visible: true, height_cm: h, bmi, confidence: conf, ...extra });
  const c = combineReadings([R(170, 22), R(178, 24), R(174, 30)]);
  check("§2b.1 each number is the median of the readings", c.height_cm === 174 && c.bmi === 24, c);
  check("§2b.2 the weight comes from the median build at the final height", Math.round(c.weight_kg) === Math.round(24 * 1.74 * 1.74), c.weight_kg);
  check("§2b.3 readings that disagree on build lower the confidence", Math.abs(c.confidence - 0.64) < 1e-9, c.confidence);
  const k = combineReadings([R(160, 22), R(165, 22), R(190, 22)], { height: 180 });
  check("§2b.4 a known height is the height every build is weighed at", k.height_cm === 180 && Math.round(k.weight_kg) === Math.round(22 * 1.8 * 1.8), k);
  check("§2b.5 ...and spread heights cost nothing when the height is typed", k.confidence === 0.8, k.confidence);
  const nb = combineReadings([{ person_visible: true, height_cm: 180, weight_kg: 81, confidence: 0.7 }, { person_visible: true, height_cm: 180, weight_kg: 81, confidence: 0.7 }]);
  check("§2b.6 a reading with no bmi is weighed by the bmi its own weight implies", Math.round(nb.weight_kg) === 81, nb);
  check("§2b.7 the person flag is a majority", combineReadings([R(170, 22), { person_visible: false }, { person_visible: false }]).person_visible === false);
  check("§2b.8 one reading passes through unchanged", combineReadings([R(170, 22)]).bmi === 22);
}

console.log("\n── §3 the call ──");
{
  const req = sanitizeBodyEstimateRequest({ image: IMG, height: 182, waist: 80, gender: "women" });
  const reply = (obj, status = 200) => async () => ({
    ok: status === 200, status,
    json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }),
  });

  check("§3.1 no key → unconfigured, no call", (await estimateBodyFromPhoto(req, "", () => { throw new Error("called"); })).reason === "unconfigured");
  check("§3.2 no image → bad_image", (await estimateBodyFromPhoto({ image: null }, "k")).reason === "bad_image");
  check("§3.3 a throttle → rate_limited", (await estimateBodyFromPhoto(req, "k", reply({}, 429))).reason === "rate_limited");
  check("§3.4 an HTTP error → error", (await estimateBodyFromPhoto(req, "k", reply({}, 500))).reason === "error");
  check("§3.5 a network failure → error, not a rejection",
    (await estimateBodyFromPhoto(req, "k", async () => { throw new Error("offline"); })).reason === "error");
  check("§3.6 an unreadable body → error",
    (await estimateBodyFromPhoto(req, "k", async () => ({ ok: true, status: 200, json: async () => { throw new Error("x"); } }))).reason === "error");

  let sent = null;
  const ok = await estimateBodyFromPhoto(req, "k", async (url, init) => {
    sent = JSON.parse(init.body);
    return reply({ person_visible: true, height_cm: 170, weight_kg: 66, confidence: 0.7 })();
  });
  check("§3.7 a good reply fills, with the known height kept", ok.ok && ok.height === 182 && ok.weight === 66, ok);
  const text = sent?.contents?.[0]?.parts?.[0]?.text || "";
  check("§3.8 the known height reaches the model as the scale", /KNOWN_HEIGHT_CM: 182/.test(text), text);
  check("§3.8b a known optional value reaches it too, and comes back", /KNOWN_WAIST_CM: 80/.test(text) && ok.waist === 80, ok);
  check("§3.9 the photo is sent inline, as its own type", sent?.contents?.[0]?.parts?.[1]?.inline_data?.mime_type === "image/jpeg");
  check("§3.10 deterministic", sent?.generationConfig?.temperature === 0);

  const bodies = [], urls = [];
  const multi = await estimateBodyFromPhoto(req, "k", async (url, init) => {
    urls.push(url); bodies.push(JSON.parse(init.body));
    return reply({ person_visible: true, full_body_visible: true, height_cm: 182, bmi: 23, weight_kg: 76, confidence: 0.7 })();
  }, { samples: 3 });
  const methods = new Set(bodies.map((b) => (b.contents[0].parts[0].text.match(/METHOD: [^\n]*/) || [""])[0]));
  check("§3.11 three readings, each told a different way to work", bodies.length === 3 && methods.size === 3 && !methods.has(""), [...methods]);
  check("§3.12 every reading is deterministic and thinks a little first",
    bodies.every((b) => b.generationConfig.temperature === 0 && b.generationConfig.thinkingConfig?.thinkingLevel === "low"));
  check("§3.13 the weight is the build at the typed height", multi.ok && multi.weight === Math.round((23 + 76 / (1.82 * 1.82)) / 2 * 1.82 * 1.82), multi);

  const tried = [];
  const fb = await estimateBodyFromPhoto(req, "k", async (url) => {
    tried.push(url);
    if (!/3\.1-flash-lite/.test(url)) return { ok: false, status: 404, json: async () => ({}) };
    return reply({ person_visible: true, height_cm: 182, weight_kg: 70, confidence: 0.7 })();
  }, { samples: 3 });
  check("§3.14 the stronger model unavailable → the old model answers, once", fb.ok && fb.weight === 70 && tried.filter((u) => /3\.1-flash-lite/.test(u)).length === 1, { fb, n: tried.length });
  const both = await estimateBodyFromPhoto(req, "k", async () => ({ ok: false, status: 429, json: async () => ({}) }), { samples: 3 });
  check("§3.15 both throttled → rate_limited", both.reason === "rate_limited", both);
}

console.log("\n── §4 the room ──");
{
  const APP = readFileSync(new URL("../fitting-room/app.js", import.meta.url), "utf8");
  const I18N = readFileSync(new URL("../fitting-room/i18n.js", import.meta.url), "utf8");
  const HTML = readFileSync(new URL("../fitting-room/index.html", import.meta.url), "utf8");
  const start = APP.indexOf("function setupPhotoEstimate() {");
  const block = APP.slice(start, APP.indexOf("\n}\n", start));
  check("§4.1 setupPhotoEstimate() exists and is wired", start > 0 && /\n  setupPhotoEstimate\(\);/.test(APP));
  check("§4.2 it fills only a field that is still empty", /String\(el\.value \|\| ""\)\.trim\(\)/.test(block));
  check("§4.3 the size comes from calculateSize(), not from the estimate", /calculateSize\(\)/.test(block) && !/sizeResult/.test(block));
  check("§4.3b a derived field is filled but never sent to the fit as a measurement",
    /el\.dataset\.derived = "1"/.test(APP) && /dataset\?\.derived \? null : num\(id\)/.test(APP));
  check("§4.4 the file input is not wired as a measurement",
    APP.includes(`querySelectorAll('#sizeForm input:not([type="checkbox"]):not([type="file"])')`));
  const shipped = (I18N.match(/photoEstimate\w*:[^\n]*|estimateTag:[^\n]*/g) || []).join("\n") + block + HTML.slice(HTML.indexOf('id="photoEstimate"'), HTML.indexOf('id="photoEstimate"') + 1200);
  check("§4.5 no shipped word names the model (CLAUDE.md §2.24)", !/gemini|google/i.test(shipped));
  check("§4.6 the photo is never logged", !/console\.\w+\([^)]*\bimage\b/.test(block));
  check("§4.7 all five fields are estimated",
    /const PHOTO_ESTIMATE_FIELDS = \["height", "weight", "chest", "waist", "legs"\];/.test(APP) &&
    ["height", "weight", "chest", "waist", "legs"].every((id) => HTML.includes(`id="${id}EstimateTag"`)));
  check("§4.8 the menu offers camera, photo and file",
    ["camera", "photo", "file"].every((src) => HTML.includes(`data-source="${src}"`)));
  const cam = APP.slice(APP.indexOf("function openPhotoCamera() {"), APP.indexOf("function setupPhotoEstimate() {"));
  check("§4.9 the camera sheet stops its own stream and never touches the live camera",
    /stream\.getTracks\(\)\.forEach\(\(tr\) => tr\.stop\(\)\)/.test(cam) && !/localStream|#webcam|\$\("webcam"\)/.test(cam));
}

console.log("");
if (fails) { console.log(`${fails} check(s) FAILED`); process.exit(1); }
console.log("body-estimate: all checks passed.");
