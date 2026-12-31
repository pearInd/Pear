/* =============================================================================
   PEAR · The height, MEASURED from the photo's background
   -----------------------------------------------------------------------------
   lib/body-estimate.js asks a vision model how tall the person looks; with nothing to
   hold on to it answers near the average (a 200 cm man read as 184, 2026-12-27). Here
   the model only LOCATES things - the crown, the soles, and objects of a known size - and this file does the arithmetic. Pure: no I/O, no globals.

   THE GEOMETRY. For a roughly level camera, anything standing on the floor has
     real height = camera height x (its pixel height) / (its floor line - the horizon)
   so the unknown camera height cancels between the person and an object, ALSO when the
   object stands further back. An object held at the body (a phone in a mirror selfie)
   shares the body's depth and is a plain ratio.

   THE HORIZON IS CALCULATED TOO. Asked for it, the model answered the line where the floor
   meets the wall (668 of 1000 where the scene's was 434); asked for receding floor edges to
   calculate it from, it drew edges that were not there. It places objects well, so the horizon
   comes from them: two at different distances fix it, and with one, a phone is usually held or
   stood 95-155 cm up. What that is worth is carried into the result: it hardly matters for an
   object beside the person, and it does for a door far behind.

   THE SIZES ARE OURS, NOT THE MODEL'S, each with its real-world spread: a door is a
   door, a sofa can be anything. The spread decides whether a photo can be measured.

   THE NEAR EDGE OF THE TOP. Asked for a table's top, the model gave the highest line of the table in the
   picture - its REAR edge, further away and so higher up - and a 162 cm man measured 143 (2026-12-31, scenes with
   known sizes; its positions were otherwise within 3 units of 1000). Asked for both edges, it tells them apart.

   IT ABSTAINS. Too little to measure from, objects that contradict each other, or a
   measurement far from anything the person could be → no height, and the shopper is
   asked to type it. A wrong height moves the size; an empty field does not.
   ============================================================================= */

/* kind → [real size in cm, spread (1 sd) in cm, stands on the floor, the span the model is asked for].
   What is here is made to a standard, or nearly (a washing machine is 85 cm everywhere, a crossbar 244). What is
   NOT here varies too much to measure from: ceilings, windows, lamps, plants, sockets, shelves, other people.
   The prompt and the schema are written from this table, so a kind is added in one place. */
export const REFERENCE_SIZES = {
  /* any building */
  door:             [205, 5, true, "a door leaf, floor to its top edge; not a window or a glass wall"],
  door_handle:      [102, 5, true, "floor below it to its middle"],
  light_switch:     [115, 10, true, "floor below it to its middle"],
  elevator_door:    [210, 5, true, "floor to the top of the opening"],
  garage_door:      [215, 12, true, "ground to the top of the opening"],
  window_sill:      [92, 8, true, "floor to the sill of an ordinary window (not a floor-length one)"],
  railing:          [106, 4, true, "a balcony or landing railing, floor to its top rail"],
  /* kitchen, laundry, bathroom */
  kitchen_counter:  [90, 3, true, "floor to the worktop"],
  washing_machine:  [85, 2, true, "a front-loading washing machine, dryer or dishwasher, floor to its top"],
  fridge:           [180, 9, true, "a full-height refrigerator, floor to its top"],
  bathroom_sink:    [85, 4, true, "floor to the rim"],
  toilet_seat:      [42, 3, true, "floor to the top of the seat"],
  bathtub:          [57, 4, true, "floor to the rim"],
  /* furniture */
  dining_table:     [75, 2.5, true, "a dining table, floor to the top surface"],
  desk:             [74, 2, true, "a desk, floor to the top surface"],
  bar_counter:      [110, 5, true, "a bar or a high reception counter, floor to its top"],
  chair_seat:       [46, 2, true, "a dining chair, floor to the top of the seat, at its front edge"],
  bar_stool:        [75, 5, true, "floor to the top of the seat"],
  sofa_seat:        [43, 5, true, "floor to the top of the seat, at its front edge"],
  coffee_table:     [42, 6, true, "floor to the top surface"],
  bench_seat:       [45, 3, true, "a park or street bench, ground to the seat"],
  /* street */
  car:              [147, 4, true, "an ordinary sedan or hatchback, ground to its roof"],
  suv:              [169, 7, true, "an SUV or crossover, ground to its roof (no roof rack)"],
  car_wheel:        [65, 4, true, "a passenger car's wheel with its tyre, ground to the top of the tyre"],
  bicycle_wheel:    [69, 3, true, "an adult bicycle's wheel with its tyre, ground to the top of the tyre"],
  wheelie_bin:      [106, 6, true, "a large two-wheeled rubbish bin, ground to its lid"],
  shopping_cart:    [101, 5, true, "a supermarket trolley, floor to its handle"],
  stroller:         [103, 5, true, "a baby stroller, floor to its handle"],
  cabin_suitcase:   [55, 3, true, "a cabin-size wheeled suitcase standing up, floor to the top of its body, handle excluded"],
  /* sport */
  football_goal:    [244, 3, true, "a full-size goal, ground to the crossbar, along a post"],
  basketball_rim:   [305, 4, true, "floor below it to the rim"],
  tennis_net:       [98, 5, true, "court to the top of the net"],
  barbell_plate:    [45, 1, true, "the largest plate of a loaded bar lying on the floor, floor to the top of the plate"],
  football:         [22, 0.5, true, "a football lying on the ground, bottom to top"],
  basketball:       [24, 0.5, true, "a basketball lying on the floor, bottom to top"],
  /* in the person's hand, or against the body: upright and facing the viewer */
  phone:            [15.3, 0.9, false, "a phone in the person's hand, bottom edge to top edge"],
  a4_paper:         [29.7, 0.6, false, "an A4 sheet held upright by the person, bottom edge to top edge"],
  tennis_racket:    [68.5, 1, false, "a tennis racket held vertically by the person, end to end"],
};
const LOCATE_ERROR = 0.02;     // the model's own error in placing an edge, as a share of the size
const HELD_ERROR = 0.05;       // a held object is not exactly at the body's depth
const MAX_SPREAD = 0.06;       // a measurement less certain than this is not a measurement
const MAX_DISAGREE = 25;       // cm between the measured height and the one read from proportions
const CAMERA_HEIGHT = [30, 230];
const USUAL_CAMERA = [125, 30];   // cm and 1 sd: a phone in the hand, on a shelf, on a table
const HEIGHT_BOUNDS = [130, 215];
const MAX_REFERENCES = 8;

export const SCALE_PROMPT = [
  "You locate things in one photograph so that a person's height can be calculated from pixels.",
  "Do NOT estimate any height or size yourself. Only report positions, as accurately as you can.",
  "Every y is on a 0-1000 scale: 0 is the top edge of the image, 1000 the bottom edge.",
  "",
  "person_visible: exactly one main, real person is in the photo.",
  "full_body: both the top of the head and the feet are inside the image.",
  "upright: the person stands straight (not sitting, bending, or leaning).",
  "crown_y: the top of the skull (not raised hair or a hat).",
  "sole_y: where the feet meet the floor, midway between the two feet.",
  "",
  `references: up to ${MAX_REFERENCES} objects from this list, only when the whole measured span is clearly visible.`,
  "Look through the whole background - walls, floor, street, furniture - before you answer, and prefer",
  "objects near the person, and objects at different distances. One object of each kind.",
  ...Object.entries(REFERENCE_SIZES).map(([kind, [, , , span]]) => `- ${kind}: ${span}.`),
  "For each one give three positions:",
  "- bottom_y: where it meets the FLOOR (or ground), at the side NEAREST the camera. For a thing in the hand, its bottom edge.",
  "- rear_top_y: the FARTHEST edge of its top surface, the highest line of the object in the image.",
  "- top_y: the NEAREST edge of its top surface, directly above bottom_y. Seen from above, the top surface of a table,",
  "  a seat or a machine is a band: top_y is the LOWER line of that band. For a flat thing (a door, a wheel) both tops are equal.",
  "Leave out anything whose floor point is hidden or outside the image, and anything uncertain.",
  "An empty list is a good answer.",
].join("\n");

export const SCALE_SCHEMA = {
  type: "OBJECT",
  properties: {
    person_visible: { type: "BOOLEAN" },
    full_body: { type: "BOOLEAN" },
    upright: { type: "BOOLEAN" },
    crown_y: { type: "NUMBER" },
    sole_y: { type: "NUMBER" },
    references: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          kind: { type: "STRING", enum: Object.keys(REFERENCE_SIZES) },
          bottom_y: { type: "NUMBER" },
          rear_top_y: { type: "NUMBER" },
          top_y: { type: "NUMBER" },
        },
        propertyOrdering: ["kind", "bottom_y", "rear_top_y", "top_y"],
        required: ["kind", "bottom_y", "rear_top_y", "top_y"],
      },
    },
  },
  propertyOrdering: ["person_visible", "full_body", "upright", "crown_y", "sole_y", "references"],
  required: ["person_visible", "full_body", "upright", "crown_y", "sole_y", "references"],
};

/* The camera height and the horizon that fit the floor objects best, with their doubt. Every object says
     its floor line = horizon + camera height x (its pixel height / its real height)
   so two objects at different distances settle both; with one, USUAL_CAMERA settles the first. */
function findCamera(floorRefs) {
  const pts = floorRefs.map((f) => {
    const k = f.span / f.cm;
    return { k, y: f.bottom, w: 1 / (USUAL_CAMERA[0] * k * Math.hypot(f.sd / f.cm, LOCATE_ERROR)) ** 2 };
  });
  const sum = (fn) => pts.reduce((n, p) => n + p.w * fn(p), 0);
  const W = sum(() => 1), k0 = sum((p) => p.k) / W, y0 = sum((p) => p.y) / W;
  const prior = 1 / USUAL_CAMERA[1] ** 2;
  const info = sum((p) => (p.k - k0) ** 2) + prior;
  const camera = (sum((p) => (p.k - k0) * (p.y - y0)) + prior * USUAL_CAMERA[0]) / info;
  return { camera, cameraError: Math.sqrt(1 / info), k0, horizon: y0 - camera * k0 };
}

/**
 * The located points → what they add up to, however uncertain (the log line shows this), or null.
 * @param {object|null} raw  the model's reply to SCALE_PROMPT
 * @returns {{height: number, spread: number, refs: {kind: string, height: number}[]}|null}
 *          spread: one standard deviation, in cm.
 */
export function readScale(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  if (r.person_visible !== true || r.full_body !== true || r.upright !== true) return null;
  const { crown_y: crown, sole_y: sole } = r;
  if (![crown, sole].every(Number.isFinite)) return null;
  const body = sole - crown;
  if (body < 250) return null;     // too small in the frame

  /* One reading per kind: two doors share the same doubt about how tall a door is. */
  const seen = new Set(), refs = [], found = [];
  for (const ref of Array.isArray(r.references) ? r.references.slice(0, MAX_REFERENCES) : []) {
    const size = ref && Object.hasOwn(REFERENCE_SIZES, ref.kind) ? REFERENCE_SIZES[ref.kind] : null;
    if (!size || seen.has(ref.kind)) continue;
    const [cm, sd, onFloor] = size;
    const span = ref.bottom_y - ref.top_y;
    if (!Number.isFinite(span) || span < 15) continue;
    seen.add(ref.kind);
    refs.push({ kind: ref.kind, cm, sd, onFloor, span, bottom: ref.bottom_y });
  }
  const onFloorRefs = refs.filter((f) => f.onFloor);
  const view = onFloorRefs.length ? findCamera(onFloorRefs) : null;
  let drift = 0;     // how much the camera height's doubt moves the height, as a share
  for (const { kind, cm, sd, onFloor, span, bottom } of refs) {
    let height;
    if (onFloor) {
      const below = bottom - view.horizon, under = sole - view.horizon;
      if (below < 40 || under < 100) continue;
      const camera = (cm * below) / span;
      if (camera < CAMERA_HEIGHT[0] || camera > CAMERA_HEIGHT[1]) continue;
      height = (camera * body) / under;
      drift = Math.max(drift, view.cameraError * view.k0 * Math.abs(1 / under - 1 / below));
    } else {
      height = (cm * body) / span;
    }
    /* Not a person's height: the object was mislabelled, and must not pull the others. */
    if (height < HEIGHT_BOUNDS[0] - 15 || height > HEIGHT_BOUNDS[1] + 15) continue;
    /* A few units (of 1000) of doubt in each edge matter more on a short span. */
    const share = Math.hypot(sd / cm, LOCATE_ERROR, 3 / span, onFloor ? 0 : HELD_ERROR);
    found.push({ kind, height, share });
  }
  if (!found.length) return null;

  const weights = found.map((f) => 1 / f.share ** 2);
  const total = weights.reduce((a, b) => a + b, 0);
  const height = found.reduce((sum, f, i) => sum + f.height * weights[i], 0) / total;
  /* Objects that contradict each other are less certain than their own spreads say. */
  const chi = found.reduce((sum, f) => sum + ((f.height / height - 1) / f.share) ** 2, 0);
  /* The camera height is one doubt shared by every object, so it does not average out. */
  const share = Math.hypot(Math.sqrt(1 / total) * Math.max(1, Math.sqrt(chi / Math.max(1, found.length - 1))), drift);
  return {
    height, spread: share * height,
    refs: found.map((f) => ({ kind: f.kind, height: Math.round(f.height) })),
  };
}

/** readScale(), or null when the photo cannot be measured well enough to show a height. */
export function measureHeight(raw) {
  const m = readScale(raw);
  return m && m.spread / m.height <= MAX_SPREAD && m.height >= HEIGHT_BOUNDS[0] && m.height <= HEIGHT_BOUNDS[1] ? m : null;
}

/**
 * The height to show: the measured one, or null when nothing was measured or the reading of the
 * person contradicts it outright (then something was located wrong), and the shopper types it.
 * The two are NOT averaged: on five scenes of 165-200 cm the reading said 182 every time while the
 * measurement was within 6 cm (2026-12-27), so an average only pulls tall and short people to the middle.
 */
export function settleHeight(measured, looked) {
  if (!measured || !Number.isFinite(looked)) return null;
  return Math.abs(measured.height - looked) > MAX_DISAGREE ? null : measured.height;
}
