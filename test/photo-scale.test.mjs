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
  /* As the model sees it: the highest line of a top seen from above is its FAR edge. */
  references: refs.map(([kind, at, cm = REFERENCE_SIZES[kind][0]]) => ({ kind, bottom_y: y(0, at, cam),
    top_y: Math.min(y(cm, at, cam), y(cm, at + (REFERENCE_SIZES[kind][4] ?? 0), cam)) })),
});

console.log("\n── §1 the measurement ──");
for (const h of [155, 175, 200]) {
  const m = measureHeight(scene(h, { refs: [["door", 330]] }));
  check(`§1.1 ${h} cm is measured as ${h}, standing by the door`, m && Math.abs(m.height - h) < 4, m);
}
for (const cam of [90, 160]) {
  const door = measureHeight(scene(183, { cam, refs: [["door", 330]] }));
  check(`§1.2 the camera's height hardly matters beside a door (${cam} cm)`, door && Math.abs(door.height - 183) < 6, door);
  /* Low furniture is seen from above, and how much of it is top depends on the camera: less certain, and it says so. */
  const low = readScale(scene(183, { cam, refs: [["dining_table", 310], ["chair_seat", 320]] }));
  check(`§1.2b ...with a table and a chair it does, and the doubt covers it (${cam} cm)`,
    low && Math.abs(low.height - 183) < 1.5 * low.spread && low.spread > door.spread, low);
}
{
  const s = scene(172); const body = s.sole_y - s.crown_y;
  s.references = [{ kind: "phone", top_y: 300, bottom_y: 300 + (body * 15.3) / 172 }];
  const m = measureHeight(s);
  check("§1.3 a phone alone is too short a ruler to measure by: at most rough", m === null || m.rough === true, m);
}

{
  const far = measureHeight(scene(200, { cam: 125, z: 250, refs: [["door", 560]] }));
  check("§1.4 a door alone, far behind, is not a measurement: the camera's height is not known", far === null || far.rough === true, far);
  const near = measureHeight(scene(200, { cam: 95, refs: [["door", 320]] }));
  check("§1.5 ...beside the person it is, at any camera height", near && Math.abs(near.height - 200) < 5, near);
}

/* The points the model really located (2026-12-27, the preview) in ten scenes composed with a known
   height, plus Yair's own photo (200 cm) - which no object in it can measure. */
{
  const located = (crown_y, sole_y, ...refs) => ({ person_visible: true, full_body: true, upright: true, crown_y, sole_y,
    references: refs.map(([kind, top_y, bottom_y]) => ({ kind, top_y, bottom_y })) });
  for (const [truth, raw, within = 8] of [
    [172, located(284, 815, ["door", 268, 678], ["door_handle", 478, 678])],
    [184, located(240, 812, ["door", 262, 678], ["door_handle", 470, 678])],
    [200, located(199, 808, ["door", 268, 693], ["door_handle", 481, 693])],
    /* Beside the door, the camera 90-160 cm up. */
    [165, located(210, 698, ["door", 122, 678], ["door_handle", 401, 678])],
    [184, located(363, 905, ["door", 313, 869], ["door_handle", 591, 869])],
    [200, located(128, 693, ["door", 143, 668], ["door_handle", 415, 668])],
    [175, located(359, 875, ["door", 285, 841], ["door_handle", 564, 841])],
    [192, located(254, 801, ["door", 236, 776], ["door_handle", 506, 776])],
    /* Rendered scenes, 2026-12-31: furniture seen from above, its far edge located. */
    [168, located(332, 815, ["washing_machine", 548, 795])],
    [162, located(352, 798, ["dining_table", 561, 798], ["chair_seat", 641, 798])],
    [178, located(303, 818, ["desk", 573, 797])],
    [171, located(308, 848, ["washing_machine", 558, 838], ["toilet_seat", 678, 832])],
    [200, located(253, 837, ["door", 285, 737], ["washing_machine", 555, 792])],
    [166, located(316, 766, ["kitchen_counter", 513, 748], ["chair_seat", 632, 762]), 11],   // the camera 80 cm up: the hardest
  ]) {
    const m = readScale(raw);
    check(`§1.6 a ${truth} cm body reads within ${within} cm`, m && Math.abs(m.height - truth) <= within, m);
  }
  const y = readScale(located(63, 938, ["coffee_table", 715, 898], ["sofa_seat", 665, 865]));
  const sofa = measureHeight(located(63, 938, ["coffee_table", 715, 898], ["sofa_seat", 665, 865]));
  check("§1.7 a sofa and a coffee table are no ruler, and he looks 184: still no height", (sofa === null || sofa.rough === true) && settleHeight(sofa, 184) === null, sofa);
}

console.log("\n── §2 it abstains ──");
check("§2.1 nothing of a known size", measureHeight(scene(180)) === null);
{ const m = measureHeight(scene(180, { refs: [["sofa_seat", 400]] }));
  check("§2.2 a sofa alone never measures: sofas differ too much", m === null || m.rough === true, m); }
check("§2.3 objects that contradict each other", measureHeight(scene(180, { refs: [["door", 320, 165], ["dining_table", 310, 95]] })) === null);
check("§2.4 a cropped body", measureHeight({ ...scene(180, { refs: [["door", 330]] }), full_body: false }) === null);
check("§2.5 a sitting body", measureHeight({ ...scene(180, { refs: [["door", 330]] }), upright: false }) === null);
check("§2.6 an unknown kind is not a ruler", measureHeight({ ...scene(180), references: [{ kind: "constructor", top_y: 100, bottom_y: 800 }] }) === null);
check("§2.7 junk", measureHeight(null) === null && measureHeight({}) === null && measureHeight({ ...scene(180), references: "x" }) === null);

console.log("\n── §3 the measurement against the proportions ──");
check("§3.1 the measured height is the answer, not an average with the reading", settleHeight({ height: 200, spread: 6 }, 184) === 200);
check("§3.2 they contradict outright: no height", settleHeight({ height: 212, spread: 6 }, 170) === null);
check("§3.4 a rough measurement answers where the look agrees, between the two", (() => {
  const h = settleHeight({ height: 175, spread: 21, rough: true }, 182); return h > 175 && h < 182; })());
check("§3.5 ...and never where they part: the 200 cm man who looks 184", settleHeight({ height: 201, spread: 21, rough: true }, 184) === null);
{ const m = measureHeight(scene(170, { refs: [["chest_of_drawers", 340]] }));
  const one = measureHeight(scene(170, { refs: [["wardrobe", 340]] })), two = measureHeight(scene(170, { refs: [["wardrobe", 340], ["door", 360]] }));
  check("§3.6 one object never measures alone, whatever it is; a second one is its witness", m?.rough === true && one?.rough === true && two && !two.rough, { one, two }); }
{ /* Points the model gave on real photos, 2026-12-31: people of 190 and 185 cm beside doors taller than a home's, look 185. */
  const at = (crown_y, sole_y, bottom_y, top_y) => measureHeight({ person_visible: true, full_body: true, upright: true, crown_y, sole_y, references: [{ kind: "door", bottom_y, top_y }] });
  check("§3.7 a grand door does not make a tall man short: asked, not guessed", [at(185, 955, 955, 15), at(215, 972, 972, 38), at(131, 883, 750, 55)].every((m) => settleHeight(m, 185) === null));
  check("§3.8 an object cut off by the edge of the photo is no ruler", at(168, 963, 832, 0) === null && at(200, 900, 1000, 40) === null);
  const tall = measureHeight({ person_visible: true, full_body: true, upright: true, crown_y: 314, sole_y: 724, references: [{ kind: "coffee_table", bottom_y: 894, top_y: 714 }, { kind: "sofa_seat", bottom_y: 724, top_y: 654 }, { kind: "chair_seat", bottom_y: 594, top_y: 544 }] });
  check("§3.10 a 185 cm man read as 209 by a table and a chair (a real photo) is asked, not answered", settleHeight(tall, 185) === null, tall);
  const apart = measureHeight({ person_visible: true, full_body: true, upright: true, crown_y: 312, sole_y: 725, references: [{ kind: "coffee_table", bottom_y: 895, top_y: 715 }, { kind: "chair_back", bottom_y: 600, top_y: 482 }] });
  check("§3.9 two objects that contradict each other vouch for nothing", apart === null || apart.rough === true, apart); }
check("§3.3 nothing measured: no height", settleHeight(null, 178) === null);

console.log("\n── §4 the call ──");
{
  const IMG = "data:image/jpeg;base64," + Buffer.from("x".repeat(64)).toString("base64");
  const look = { person_visible: true, full_body_visible: true, height_cm: 180, bmi: 24, weight_kg: 77.76, confidence: 0.8 };
  const run = async (located, body = {}) => {
    let scaleCalls = 0, calls = 0;
    const a = await estimateBodyFromPhoto(sanitizeBodyEstimateRequest({ image: IMG, ...body }), "k", async (_url, init) => {
      const isScale = /You locate things/.test(JSON.parse(init.body).systemInstruction.parts[0].text);
      calls++; if (isScale) scaleCalls++;
      if (isScale && !located) return { ok: false, status: 500, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(isScale ? located : look) }] } }] }) };
    });
    return { a, scaleCalls, calls };
  };
  const ok = await run(scene(184, { refs: [["door", 330]] }));
  check("§4.1 a height measured by one object and confirmed by the look fills, the weight at that height", ok.a.ok && ok.a.height >= 180 && ok.a.height <= 185
    && Math.abs(ok.a.weight - 24 * (ok.a.height / 100) ** 2) <= 1, ok);
  check("§4.2 two calls in all", ok.scaleCalls === 1 && ok.calls === 2, ok);
  const none = await run(scene(180));
  check("§4.3 nothing to measure from → need_height, never a guess, for one call", none.a.reason === "need_height" && none.calls === 1, none);
  check("§4.4 the service failed → error, not a word about the photo", (await run(null)).a.reason === "error");
  check("§4.4b nobody in the photo → no_person", (await run({ ...scene(180), person_visible: false })).a.reason === "no_person");
  const typed = await run(null, { height: 200 });
  check("§4.5 a typed height needs no measuring", typed.a.ok && typed.a.height === 200 && typed.scaleCalls === 0, typed);
}

console.log("\n── §4c the objects ──");
{
  const kinds = Object.entries(REFERENCE_SIZES);
  check("§4c.1 many kinds, each with a size, a spread and words for the model", kinds.length >= 35
    && kinds.every(([, [cm, sd, floor, span, depth = 0]]) => cm > 0 && sd > 0 && sd < cm / 2 && typeof floor === "boolean" && span.length > 10 && depth >= 0), kinds.length);
  const fridgeCar = measureHeight(scene(188, { refs: [["fridge", 340], ["car", 520]] }));
  check("§4c.2 any two of them measure", fridgeCar && Math.abs(fridgeCar.height - 188) < 5, fridgeCar);
  const wrong = readScale(scene(180, { refs: [["door", 330], ["football_goal", 330, 60]] }));
  check("§4c.3 a mislabelled object does not pull the others", wrong && wrong.refs.length === 1 && Math.abs(wrong.height - 180) < 12, wrong);
}

{ /* the points located in a rendered room, 183 cm (2026-12-31) */
  const m = measureHeight({ person_visible: true, full_body: true, upright: true, crown_y: 295, sole_y: 813, references: [
    { kind: "wardrobe", bottom_y: 738, top_y: 260 }, { kind: "office_chair_seat", bottom_y: 813, top_y: 652 }, { kind: "chair_back", bottom_y: 813, top_y: 483 }] });
  check("§4c.4 an office chair's back is not an ordinary chair's", m && !m.refs.some((x) => x.kind === "chair_back") && m.height > 165, m); }

console.log("\n── §5 the room ──");
{
  const APP = readFileSync(new URL("../fitting-room/app.js", import.meta.url), "utf8");
  check("§5.1 the photo waits for the height and is finished with it",
    /waitingPhoto = source;/.test(APP) && /estimate\(waitingPhoto\);/.test(APP));
}
console.log(fails ? `\nphoto-scale: ${fails} FAILED` : "\nphoto-scale: all checks passed.");
process.exit(fails ? 1 : 0);
