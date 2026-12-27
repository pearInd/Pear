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

   IT ABSTAINS. Too little to measure from, objects that contradict each other, or a
   measurement far from anything the person could be → no height, and the shopper is
   asked to type it. A wrong height moves the size; an empty field does not.
   ============================================================================= */

/* kind → [real size in cm, spread (1 sd) in cm, stands on the floor] */
export const REFERENCE_SIZES = {
  door:            [205, 5, true],
  door_handle:     [102, 5, true],
  light_switch:    [115, 10, true],
  kitchen_counter: [90, 3, true],
  dining_table:    [75, 2.5, true],
  chair_seat:      [45, 3, true],
  sofa_seat:       [43, 5, true],
  coffee_table:    [42, 6, true],
  phone:           [15.3, 0.9, false],
};
const LOCATE_ERROR = 0.02;     // the model's own error in placing an edge, as a share of the size
const HELD_ERROR = 0.05;       // a held object is not exactly at the body's depth
const MAX_SPREAD = 0.06;       // a measurement less certain than this is not a measurement
const MAX_DISAGREE = 25;       // cm between the measured height and the one read from proportions
const CAMERA_HEIGHT = [30, 230];
const USUAL_CAMERA = [125, 30];   // cm and 1 sd: a phone in the hand, on a shelf, on a table
const HEIGHT_BOUNDS = [130, 215];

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
  "references: up to 6 objects from this list, only when the whole measured span is clearly visible:",
  "- door: a door leaf, floor to its top edge. Not a window or a glass wall.",
  "- door_handle, light_switch: from the floor straight below it, on that wall, up to its middle.",
  "- kitchen_counter, dining_table, coffee_table: floor to the top surface, at its nearest leg or edge.",
  "- chair_seat, sofa_seat: floor to the top of the seat, at its front edge.",
  "- phone: a phone in the person's hand, upright and facing the viewer, bottom edge to top edge.",
  "top_y and bottom_y are the two ends of that span, on the same vertical line; bottom_y is the",
  "point on the FLOOR for everything but the phone. Leave out anything hidden, cut off or uncertain.",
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
          top_y: { type: "NUMBER" },
          bottom_y: { type: "NUMBER" },
        },
        propertyOrdering: ["kind", "top_y", "bottom_y"],
        required: ["kind", "top_y", "bottom_y"],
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
  for (const ref of Array.isArray(r.references) ? r.references.slice(0, 6) : []) {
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
    /* A few units of doubt in each edge matter more on a short span. */
    const share = Math.hypot(sd / cm, LOCATE_ERROR, 4 / span, onFloor ? 0 : HELD_ERROR);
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
