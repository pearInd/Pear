/* The height measured from the photo's background (lib/photo-scale.js), on scenes projected here:
   a camera of a known height and tilt-free view, bodies and objects at known depths. */
import { readFileSync } from "node:fs";
import { readScale, measureHeight, settleHeight, REFERENCE_SIZES } from "../lib/photo-scale.js";
import { estimateBodyFromPhoto, sanitizeBodyEstimateRequest } from "../lib/body-estimate.js";

let fails = 0;
const check = (label, cond, detail) => {
  if (!cond) fails++;
  console.log(`  ${cond ? "✓" : "✗"} ${label}`);
  if (!cond && detail !== undefined) console.log("      ", JSON.stringify(detail));
};

/* y on the 0-1000 scale of a point `h` cm above the floor, `z` cm from a camera `cam` cm high. */
const F = 900, HORIZON = 420;
const y = (h, z, cam) => HORIZON + (F * (cam - h)) / z;
const scene = (height, { cam = 130, z = 300, refs = [] } = {}) => ({
  person_visible: true, full_body: true, upright: true,
  crown_y: y(height, z, cam), sole_y: y(0, z, cam),
  references: refs.map(([kind, at, cm]) => ({ kind, top_y: y(cm ?? REFERENCE_SIZES[kind][0], at, cam), bottom_y: y(0, at, cam) })),
});

console.log("\n── §1 the measurement ──");
for (const h of [155, 175, 200]) {
  const m = measureHeight(scene(h, { refs: [["door", 330]] }));
  check(`§1.1 ${h} cm is measured as ${h}, standing by the door`, m && Math.abs(m.height - h) < 1, m);
}
for (const cam of [90, 160]) {
  const m = measureHeight(scene(183, { cam, refs: [["dining_table", 310], ["chair_seat", 320]] }));
  check(`§1.2 the camera's height hardly matters beside the person (${cam} cm)`, m && Math.abs(m.height - 183) < 4, m);
}
{
  const s = scene(172); const body = s.sole_y - s.crown_y;
  s.references = [{ kind: "phone", top_y: 300, bottom_y: 300 + (body * 15.3) / 172 }];
  const m = measureHeight(s);
  check("§1.3 a phone alone is too short a ruler", m === null, m);
}

{
  const far = measureHeight(scene(200, { cam: 125, z: 250, refs: [["door", 560]] }));
  check("§1.4 a door alone, far behind, is not a measurement: the camera's height is not known", far === null, far);
  const near = measureHeight(scene(200, { cam: 95, refs: [["door", 320]] }));
  check("§1.5 ...beside the person it is, at any camera height", near && Math.abs(near.height - 200) < 5, near);
}

/* The points the model really located (2026-12-27, the preview) in ten scenes composed with a known
   height, plus Yair's own photo (200 cm) - which no object in it can measure. */
{
  const located = (crown_y, sole_y, ...refs) => ({ person_visible: true, full_body: true, upright: true, crown_y, sole_y,
    references: refs.map(([kind, top_y, bottom_y]) => ({ kind, top_y, bottom_y })) });
  for (const [truth, raw] of [
    [172, located(284, 815, ["door", 268, 678], ["door_handle", 478, 678])],
    [184, located(240, 812, ["door", 262, 678], ["door_handle", 470, 678])],
    [200, located(199, 808, ["door", 268, 693], ["door_handle", 481, 693])],
    [190, located(184, 745, ["door", 232, 648], ["door_handle", 441, 648], ["dining_table", 513, 725])],
    [178, located(211, 768, ["dining_table", 511, 709])],
    /* Beside the door, the camera 90-160 cm up. */
    [165, located(210, 698, ["door", 122, 678], ["door_handle", 401, 678])],
    [184, located(363, 905, ["door", 313, 869], ["door_handle", 591, 869])],
    [200, located(128, 693, ["door", 143, 668], ["door_handle", 415, 668])],
    [175, located(359, 875, ["door", 285, 841], ["door_handle", 564, 841])],
    [192, located(254, 801, ["door", 236, 776], ["door_handle", 506, 776])],
  ]) {
    const m = readScale(raw);
    check(`§1.6 a ${truth} cm body reads within 8 cm`, m && Math.abs(m.height - truth) <= 8, m);
  }
  const y = readScale(located(63, 938, ["coffee_table", 715, 898], ["sofa_seat", 665, 865]));
  check("§1.7 a sofa and a coffee table are no ruler", measureHeight(located(63, 938, ["coffee_table", 715, 898], ["sofa_seat", 665, 865])) === null, y);
}

console.log("\n── §2 it abstains ──");
check("§2.1 nothing of a known size", measureHeight(scene(180)) === null);
check("§2.2 a sofa alone: sofas differ too much", measureHeight(scene(180, { refs: [["sofa_seat", 400]] })) === null);
check("§2.3 objects that contradict each other", measureHeight(scene(180, { refs: [["door", 320, 165], ["dining_table", 310, 95]] })) === null);
check("§2.4 a cropped body", measureHeight({ ...scene(180, { refs: [["door", 330]] }), full_body: false }) === null);
check("§2.5 a sitting body", measureHeight({ ...scene(180, { refs: [["door", 330]] }), upright: false }) === null);
check("§2.6 an unknown kind is not a ruler", measureHeight({ ...scene(180), references: [{ kind: "constructor", top_y: 100, bottom_y: 800 }] }) === null);
check("§2.7 junk", measureHeight(null) === null && measureHeight({}) === null && measureHeight({ ...scene(180), references: "x" }) === null);

console.log("\n── §3 the measurement against the proportions ──");
check("§3.1 the measured height is the answer, not an average with the reading", settleHeight({ height: 200, spread: 6 }, 184) === 200);
check("§3.2 they contradict outright: no height", settleHeight({ height: 212, spread: 6 }, 170) === null);
check("§3.3 nothing measured: no height", settleHeight(null, 178) === null);

console.log("\n── §4 the call ──");
{
  const IMG = "data:image/jpeg;base64," + Buffer.from("x".repeat(64)).toString("base64");
  const look = { person_visible: true, full_body_visible: true, height_cm: 180, bmi: 24, weight_kg: 77.76, confidence: 0.8 };
  const run = async (located, body = {}) => {
    let scaleCalls = 0;
    const a = await estimateBodyFromPhoto(sanitizeBodyEstimateRequest({ image: IMG, ...body }), "k", async (_url, init) => {
      const isScale = /You locate things/.test(JSON.parse(init.body).systemInstruction.parts[0].text);
      if (isScale) scaleCalls++;
      if (isScale && !located) return { ok: false, status: 500, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(isScale ? located : look) }] } }] }) };
    }, { samples: 3 });
    return { a, scaleCalls };
  };
  const ok = await run(scene(184, { refs: [["door", 330]] }));
  check("§4.1 a measured height fills, the weight at that height", ok.a.ok && ok.a.height >= 183 && ok.a.height <= 185
    && Math.abs(ok.a.weight - 24 * (ok.a.height / 100) ** 2) <= 1, ok);
  check("§4.2 one extra call", ok.scaleCalls === 1);
  check("§4.3 nothing to measure from → need_height, never a guess", (await run(scene(180))).a.reason === "need_height");
  check("§4.4 the measurement failed → need_height", (await run(null)).a.reason === "need_height");
  const typed = await run(null, { height: 200 });
  check("§4.5 a typed height needs no measuring", typed.a.ok && typed.a.height === 200 && typed.scaleCalls === 0, typed);
}

console.log("\n── §5 the room ──");
{
  const APP = readFileSync(new URL("../fitting-room/app.js", import.meta.url), "utf8");
  check("§5.1 the photo waits for the height and is finished with it",
    /waitingPhoto = source;/.test(APP) && /estimate\(waitingPhoto\);/.test(APP));
}
console.log(fails ? `\nphoto-scale: ${fails} FAILED` : "\nphoto-scale: all checks passed.");
process.exit(fails ? 1 : 0);
