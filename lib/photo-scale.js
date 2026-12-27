/* =============================================================================
   PEAR · The height, MEASURED from the photo's background
   -----------------------------------------------------------------------------
   lib/body-estimate.js asks a vision model how tall the person looks; with nothing to
   hold on to it answers near the average (a 200 cm man read as 184, 2026-12-27). Here
   the model only LOCATES things - the crown, the soles, the horizon, and objects of a
   known size - and this file does the arithmetic. Pure: no I/O, no globals.

   THE GEOMETRY. For a roughly level camera, anything standing on the floor has
     real height = camera height x (its pixel height) / (its floor line - the horizon)
   so the unknown camera height cancels between the person and an object, ALSO when the
   object stands further back. An object held at the body (a phone in a mirror selfie)
   shares the body's depth and is a plain ratio.

   THE SIZES ARE OURS, NOT THE MODEL'S, each with its real-world spread: a door is a
   door, a sofa can be anything. The spread decides whether a photo can be measured.

   IT ABSTAINS. Too little to measure from, objects that contradict each other, or a
   measurement that contradicts the person's proportions → no height, and the shopper is
   asked to type it. A wrong height moves the size; an empty field does not.
   ============================================================================= */

/* kind → [real size in cm, spread (1 sd) in cm, stands on the floor] */
export const REFERENCE_SIZES = {
  door:            [205, 6, true],
  door_handle:     [102, 5, true],
  light_switch:    [115, 10, true],
  kitchen_counter: [90, 3, true],
  dining_table:    [75, 2.5, true],
  chair_seat:      [45, 3, true],
  sofa_seat:       [43, 5, true],
  coffee_table:    [42, 6, true],
  phone:           [15.3, 0.9, false],
};
const LOCATE_ERROR = 0.03;     // the model's own error in placing an edge, as a share of the size
const HELD_ERROR = 0.05;       // a held object is not exactly at the body's depth
const MAX_SPREAD = 0.05;       // a measurement less certain than this is not a measurement
const MAX_DISAGREE = 8;        // cm between the measured height and the one read from proportions
const CAMERA_HEIGHT = [30, 230];
const HEIGHT_BOUNDS = [130, 215];
const LOOK_SPREAD = 7;         // cm, the spread of adult heights: what the proportions reading is worth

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
  "horizon_y: the horizon, the camera's eye level: where the receding parallel lines of the room",
  "(floor boards, wall and ceiling edges, furniture edges) would meet. It may be outside 0-1000.",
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
    horizon_y: { type: "NUMBER" },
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
  propertyOrdering: ["person_visible", "full_body", "upright", "crown_y", "sole_y", "horizon_y", "references"],
  required: ["person_visible", "full_body", "upright", "crown_y", "sole_y", "horizon_y", "references"],
};

/**
 * The located points → what they add up to, however uncertain (the log line shows this), or null.
 * @param {object|null} raw  the model's reply to SCALE_PROMPT
 * @returns {{height: number, spread: number, refs: {kind: string, height: number}[]}|null}
 *          spread: one standard deviation, in cm.
 */
export function readScale(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  if (r.person_visible !== true || r.full_body !== true || r.upright !== true) return null;
  const { crown_y: crown, sole_y: sole, horizon_y: horizon } = r;
  if (![crown, sole, horizon].every(Number.isFinite)) return null;
  const body = sole - crown;
  if (body < 250 || sole - horizon < 100) return null;     // too small in the frame, or no usable eye level

  /* One reading per kind: two doors share the same doubt about how tall a door is. */
  const seen = new Set(), found = [];
  for (const ref of Array.isArray(r.references) ? r.references.slice(0, 6) : []) {
    const size = ref && Object.hasOwn(REFERENCE_SIZES, ref.kind) ? REFERENCE_SIZES[ref.kind] : null;
    if (!size || seen.has(ref.kind)) continue;
    const [cm, sd, onFloor] = size;
    const span = ref.bottom_y - ref.top_y;
    if (!Number.isFinite(span) || span < 15) continue;
    let height;
    if (onFloor) {
      const below = ref.bottom_y - horizon;
      if (below < 40) continue;
      const camera = (cm * below) / span;
      if (camera < CAMERA_HEIGHT[0] || camera > CAMERA_HEIGHT[1]) continue;
      height = (camera * body) / (sole - horizon);
    } else {
      height = (cm * body) / span;
    }
    /* A few units of doubt in each edge matter more on a short span. */
    const share = Math.hypot(sd / cm, LOCATE_ERROR, 4 / span, onFloor ? 0 : HELD_ERROR);
    seen.add(ref.kind);
    found.push({ kind: ref.kind, height, share });
  }
  if (!found.length) return null;

  const weights = found.map((f) => 1 / f.share ** 2);
  const total = weights.reduce((a, b) => a + b, 0);
  const height = found.reduce((sum, f, i) => sum + f.height * weights[i], 0) / total;
  /* Objects that contradict each other are less certain than their own spreads say. */
  const chi = found.reduce((sum, f) => sum + ((f.height / height - 1) / f.share) ** 2, 0);
  const share = Math.sqrt(1 / total) * Math.max(1, Math.sqrt(chi / Math.max(1, found.length - 1)));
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
 * The measured height and the one read from the person's proportions → the height to show,
 * or null: nothing measured, or the two disagree, and the shopper types it.
 */
export function settleHeight(measured, looked) {
  if (!measured || !Number.isFinite(looked)) return null;
  if (Math.abs(measured.height - looked) > MAX_DISAGREE) return null;
  const a = 1 / measured.spread ** 2, b = 1 / LOOK_SPREAD ** 2;
  return (measured.height * a + looked * b) / (a + b);
}
