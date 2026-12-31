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
   comes from them: every camera height a phone is held or stood at is tried, and counts by how well
   the objects agree at it. What doubt is left is carried into the result: it hardly matters for
   an object beside the person, and it does for a door far behind.

   THE SIZES ARE OURS, NOT THE MODEL'S, each with its real-world spread: a door is a
   door, a sofa can be anything. The spread decides whether a photo can be measured.

   THE NEAR EDGE OF THE TOP. Seen from above, the highest line of a table in the picture is its REAR edge, and
   the span down to the front leg is not the table's height: a 162 cm man measured 143 (2026-12-31, scenes with
   known sizes). Asked for the near edge, the cheap model kept answering the rear one; it places THAT one, and the
   floor, within a few units of 1000. So the model is asked for what it sees, and heightAt() does the rest.

   IT ABSTAINS. Too little to measure from, objects that contradict each other, or a
   measurement far from anything the person could be → no height, and the shopper is
   asked to type it. A wrong height moves the size; an empty field does not.
   ============================================================================= */

/* kind → [real size in cm, spread (1 sd) in cm, stands on the floor, the span the model is asked for,
           how deep its top surface is in cm (nothing: flat)].
   What is here is made to a standard, or nearly (a washing machine is 85 cm everywhere, a crossbar 244). What is
   NOT here varies too much to measure from: ceilings, windows, lamps, plants, sockets, wall shelves, other people.
   The prompt and the schema are written from this table, so a kind is added in one place. */
export const REFERENCE_SIZES = {
  /* any building */
  door:             [205, 7, true, "an ordinary single door of a home, office or shop, floor to the top edge of its leaf; not a tall, double, arched or glass entrance door, a window or a glass wall"],
  door_handle:      [102, 5, true, "floor below it to its middle"],
  light_switch:     [115, 10, true, "floor below it to its middle"],
  elevator_door:    [210, 5, true, "floor to the top of the opening"],
  garage_door:      [215, 12, true, "ground to the top of the opening"],
  window_sill:      [92, 8, true, "floor to the sill of an ordinary window (not a floor-length one)"],
  railing:          [106, 4, true, "a balcony or landing railing, floor to its top rail"],
  /* kitchen, laundry, bathroom */
  kitchen_counter:  [90, 3, true, "floor to the worktop", 60],
  washing_machine:  [85, 2, true, "a front-loading washing machine, dryer or dishwasher, floor to its top", 58],
  fridge:           [180, 9, true, "a full-height refrigerator, floor to its top", 62],
  bathroom_sink:    [85, 4, true, "floor to the rim", 45],
  toilet_seat:      [42, 3, true, "floor to the top of the seat", 45],
  bathtub:          [57, 4, true, "floor to the rim", 75],
  /* furniture */
  dining_table:     [75, 2.5, true, "a dining table, floor to the top surface", 80],
  desk:             [74, 2, true, "a desk, floor to the top surface", 65],
  bar_counter:      [110, 5, true, "a bar or a high reception counter, floor to its top", 45],
  chair_seat:       [46, 2, true, "a dining chair, floor to the top of the seat, at its front edge", 42],
  bar_stool:        [75, 5, true, "floor to the top of the seat", 35],
  sofa_seat:        [43, 5, true, "floor to the top of the seat, at its front edge", 60],
  coffee_table:     [42, 6, true, "floor to the top surface", 55],
  bench_seat:       [45, 3, true, "a park or street bench, ground to the seat", 42],
  bed:              [55, 7, true, "a made bed, floor to the top of the mattress; not the headboard or the pillows", 150],
  wardrobe:         [205, 14, true, "a tall clothes wardrobe or closet, floor to its top", 60],
  kitchen_wall:     [215, 9, true, "tall kitchen units or the TOP of the wall cupboards above a counter, floor to that top edge", 35],
  chest_of_drawers: [85, 11, true, "a chest of drawers or low cabinet, floor to its top", 48],
  sideboard:        [78, 8, true, "a long low sideboard or buffet, floor to its top", 45],
  bookcase:         [200, 13, true, "a tall bookcase, floor to its top; not a low shelf", 32],
  nightstand:       [55, 7, true, "a bedside table, floor to its top", 40],
  filing_cabinet:   [132, 4, true, "a FOUR-drawer metal office filing cabinet, floor to its top", 60],
  chair_back:       [90, 6, true, "an ordinary dining or side chair with four legs, floor below it to the top of its backrest; never a swivel office chair"],
  office_chair_seat: [49, 4, true, "a swivel office chair, floor to the top of the seat", 45],
  armchair_back:    [92, 9, true, "an upholstered armchair, floor to the top of its back"],
  round_side_table: [60, 6, true, "a small side table beside a chair or sofa, floor to its top", 45],
  /* street */
  car:              [147, 4, true, "an ordinary sedan or hatchback, ground to its roof", 60],
  suv:              [169, 7, true, "an SUV or crossover, ground to its roof (no roof rack)", 60],
  car_wheel:        [65, 4, true, "a passenger car's wheel with its tyre, ground to the top of the tyre"],
  bicycle_wheel:    [69, 3, true, "an adult bicycle's wheel with its tyre, ground to the top of the tyre"],
  wheelie_bin:      [106, 6, true, "a large two-wheeled rubbish bin, ground to its lid", 60],
  shopping_cart:    [101, 5, true, "a supermarket trolley, floor to its handle"],
  stroller:         [103, 5, true, "a baby stroller, floor to its handle"],
  cabin_suitcase:   [55, 3, true, "a cabin-size wheeled suitcase standing up, floor to the top of its body, handle excluded", 25],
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
const MAX_SPREAD = 0.08;       // a measurement less certain than this is not a measurement (scenes of known heights: 5 cm off on average below it)
const MAX_DISAGREE = 20;       // cm between the measured height and the one read from proportions
/* A bed or a chest of drawers alone: too different from home to home to measure from, enough to CHECK the look. */
const ROUGH_SPREAD = 0.15;
const ROUGH_AGREE = 12;        // cm
/* Cut off by the edge of the photo: its real top or floor line is somewhere outside. */
const EDGE = 6;
/* Two objects vouch for each other only when they say nearly the same: a table that said 223 and a chair that said 185
   made a 185 cm man 209 (2026-12-31, a real photo). */
const WITNESS_AGREE = 0.1;
const LOOK_ERROR = 7;          // cm, 1 sd, of the height read from proportions (28 athletes, 2026-12-30)
const CAMERA_HEIGHT = [30, 230];
const USUAL_CAMERA = [125, 25];   // cm and 1 sd: a phone in the hand, on a shelf, on a table
/* The lens, in the same 0-1000 units: a phone held upright has ~720, a cropped photo more. */
const FOCAL = 830;
/* How far off a top's depth can be, as a share of what it changes. */
const DEPTH_ERROR = 0.25;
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
  "For each one give two positions:",
  "- bottom_y: where it meets the FLOOR (or ground), at the side NEAREST the camera. For a thing in the hand, its bottom edge.",
  "- top_y: the highest line of that top in the image. Seen from above, the top surface of a table, a seat or a",
  "  machine is a band: top_y is the UPPER line of that band, its far edge.",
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
          top_y: { type: "NUMBER" },
        },
        propertyOrdering: ["kind", "bottom_y", "top_y"],
        required: ["kind", "bottom_y", "top_y"],
      },
    },
  },
  propertyOrdering: ["person_visible", "full_body", "upright", "crown_y", "sole_y", "references"],
  required: ["person_visible", "full_body", "upright", "crown_y", "sole_y", "references"],
};

/* What one object says the person's height is, IF the camera stood `camera` cm high.
   With b = the object's floor line - the horizon, its near top edge is b x (camera - cm) / camera below the
   horizon, and the far edge, `depth` cm further, b x (camera - cm) / (camera + depth x b / FOCAL): the located span
   gives b, b the horizon, and the horizon the person. A top above the camera shows only its near edge. */
function heightAt(camera, { cm, sd, onFloor, depth, span, bottom }, { body, sole }) {
  if (!onFloor) return { height: (cm * body) / span, share: Math.hypot(sd / cm, LOCATE_ERROR, HELD_ERROR, 3 / span) };
  const flat = (span * camera) / cm;
  let b = flat;
  if (depth && camera > cm) for (let i = 0; i < 12; i++) b = span / (1 - (camera - cm) / (camera + (depth * b) / FOCAL));
  const under = sole - bottom + b;
  if (b < 40 || under < 100) return null;
  /* A few units (of 1000) of doubt in each edge matter more on a short span. */
  const share = Math.hypot(sd / cm, LOCATE_ERROR, 3 / span, (DEPTH_ERROR * (flat - b)) / b) * (b / under);
  return { height: (camera * body) / under, share: Math.max(LOCATE_ERROR, share) };
}

/* All the objects together at one camera height: their weighted height, and how badly they disagree (chi). */
function agreeAt(camera, refs, person) {
  const found = [];
  let dropped = 0;
  for (const ref of refs) {
    const at = heightAt(camera, ref, person);
    /* Not a person's height: mislabelled, or not this camera. It must not pull the others, and it counts against both. */
    if (!at || at.height < HEIGHT_BOUNDS[0] - 15 || at.height > HEIGHT_BOUNDS[1] + 15) { dropped++; continue; }
    found.push({ kind: ref.kind, ...at });
  }
  if (!found.length) return null;
  const weights = found.map((f) => 1 / f.share ** 2);
  const total = weights.reduce((a, b) => a + b, 0);
  const height = found.reduce((sum, f, i) => sum + f.height * weights[i], 0) / total;
  const chi = found.reduce((sum, f) => sum + ((f.height / height - 1) / f.share) ** 2, 0);
  /* Objects that contradict each other are less certain than their own spreads say. */
  const share = Math.sqrt(1 / total) * Math.max(1, Math.sqrt(chi / Math.max(1, found.length - 1)));
  const odds = Math.exp(-(chi + 9 * dropped + ((camera - USUAL_CAMERA[0]) / USUAL_CAMERA[1]) ** 2) / 2);
  return { height, share, odds, found };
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
  const seen = new Set(), refs = [];
  const listed = Array.isArray(r.references) ? r.references.slice(0, MAX_REFERENCES) : [];
  /* An office chair's back came again as "chair_back", 20 cm taller than that is: a 183 cm man read 160 (2026-12-31). */
  if (listed.some((ref) => ref?.kind === "office_chair_seat")) seen.add("chair_back");
  for (const ref of listed) {
    const size = ref && Object.hasOwn(REFERENCE_SIZES, ref.kind) ? REFERENCE_SIZES[ref.kind] : null;
    if (!size || seen.has(ref.kind)) continue;
    const [cm, sd, onFloor, , depth = 0] = size;
    const span = ref.bottom_y - ref.top_y;
    if (!Number.isFinite(span) || span < 15) continue;
    /* A door running out of the picture came back with top_y 0, and a 190 cm man measured 155 (2026-12-31, real photos). */
    if (ref.top_y <= EDGE || ref.bottom_y >= 1000 - EDGE) continue;
    seen.add(ref.kind);
    refs.push({ kind: ref.kind, cm, sd, onFloor, depth, span, bottom: ref.bottom_y });
  }

  /* The camera height is not known, so every one is tried and counts by how usual it is and how well the
     objects agree at it. Two objects at different distances settle it; with one, what is left of the doubt
     is the scatter of the heights, small beside the person and large for a door far behind. */
  const tries = [];
  for (let camera = CAMERA_HEIGHT[0]; camera <= CAMERA_HEIGHT[1]; camera += 5) {
    const at = agreeAt(camera, refs, { body, sole });
    if (at) tries.push(at);
  }
  const odds = tries.reduce((n, t) => n + t.odds, 0);
  if (!(odds > 0)) return null;
  const mean = (fn) => tries.reduce((n, t) => n + t.odds * fn(t), 0) / odds;
  const height = mean((t) => t.height);
  const spread = Math.sqrt(mean((t) => (t.height - height) ** 2 + (t.share * t.height) ** 2));
  const best = tries.reduce((a, t) => (t.odds > a.odds ? t : a));
  return { height, spread, refs: best.found.map((f) => ({ kind: f.kind, height: Math.round(f.height) })) };
}

/**
 * readScale(), or null when the photo holds too little to answer a height from. `rough` marks a measurement that
 * cannot stand alone (one object only, or an uncertain one): settleHeight() uses it only where the look of the body says the same.
 */
export function measureHeight(raw) {
  const m = readScale(raw);
  if (!m || m.height < HEIGHT_BOUNDS[0] || m.height > HEIGHT_BOUNDS[1]) return null;
  const share = m.spread / m.height;
  /* ONE OBJECT HAS NO WITNESS. On real photos (2026-12-31) a single door read a 190 cm man as 166 and 168 and a 185 cm
     one as 168: the doors were taller than a home's. Only a second object, or the look of the body, can tell. */
  const said = m.refs.map((r) => r.height);
  if (said.length < 2 || Math.max(...said) - Math.min(...said) > WITNESS_AGREE * m.height) return share <= ROUGH_SPREAD ? { ...m, rough: true } : null;
  return share <= MAX_SPREAD ? m : share <= ROUGH_SPREAD ? { ...m, rough: true } : null;
}

/**
 * The height to show, or null - the shopper types it.
 * MEASURED: the measurement itself, unless the reading of the person contradicts it outright (then something was
 * located wrong). The two are NOT averaged: on five scenes of 165-200 cm the reading said 182 every time while the
 * measurement was within 6 cm (2026-12-27), so an average only pulls tall and short people to the middle.
 * ROUGH: only when both say nearly the same, and then each by its own certainty. A tall or a short person, whom the
 * look alone gets wrong, is where they part - and that is asked, not guessed.
 */
export function settleHeight(measured, looked) {
  if (!measured || !Number.isFinite(looked)) return null;
  const gap = Math.abs(measured.height - looked);
  if (!measured.rough) return gap > MAX_DISAGREE ? null : measured.height;
  if (gap > ROUGH_AGREE) return null;
  const [m, l] = [1 / measured.spread ** 2, 1 / LOOK_ERROR ** 2];
  return (measured.height * m + looked * l) / (m + l);
}
