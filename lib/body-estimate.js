/* =============================================================================
   PEAR · Height / weight estimate from one photo (Gemini Vision)
   -----------------------------------------------------------------------------
   Screen 1's "estimate from a photo" button: the shopper takes or uploads one photo
   of themselves and the measurement fields - height and weight, and the optional
   chest / waist / leg length - fill with an ESTIMATE they can edit.

   WHAT THIS IS NOT. It does not pick a size. The size stays lib/sizing.js's job,
   run on the numbers exactly as if the shopper had typed them - so the vetted
   kernel (CLAUDE.md §2.5b) is untouched and a bad estimate is visible, as numbers
   in fields, before anything is computed from it. The optional three feed only the
   fine-tune tie-break, as typed ones do.

   THE OPTIONAL THREE ARE ALWAYS FILLED (2026-12-30, Yair's request). A chest the model could
   not see (a coat), a leg length on a body cropped at the knee, or a reading the height and
   weight cannot carry is DERIVED from height, weight and gender instead (fillOptional()), by the
   very estimate lib/sizing.js already makes for an empty field. Those fields are named in
   `derived`, and the browser does not send them to the fit: they say nothing it does not know.

   A SUGGESTION, NEVER A VERDICT. The browser only fills a field the shopper left
   empty, marks it as an estimate, and the shopper confirms it by pressing Continue.
   A height they typed is sent along as KNOWN: the model then estimates the weight
   only, and that weight is better for it (a photo has no scale of its own - a known
   height is the scale).

   NEVER THROWS, NEVER 5xx. Every failure - no key, a throttle, an unreadable reply,
   a photo with no person in it, a low-confidence reading - answers `ok: false` and
   the form stays exactly as the shopper left it (CLAUDE.md §2.5: never block).

   PRIVACY. The photo is forwarded to the model and dropped. It is never written to
   disk, the database or a log line - logs carry the outcome only.
   ============================================================================= */

import { geminiReplyText, parseGeminiJson, MODEL_REPLY_MAX_TOKENS } from "./model-reply.js";
import { estimateBodyMeasurements } from "./sizing.js";
import { SCALE_PROMPT, SCALE_SCHEMA, readScale, measureHeight, settleHeight } from "./photo-scale.js";

/* HOW IT WORKS, AND WHAT IT COSTS (2026-12-31).
   · ONE CHEAP READING of the build. Three readings on a model twice the price were tried and measured on 28 people
     with published numbers (height typed): 4.8 kg off on average with one cheap reading, 4.9 with the expensive one,
     4.7-4.8 with any combination of several. So one reading, on the cheap model.
   · WEIGHT THROUGH BMI. Build is what a photo shows without a scale; kilograms need one. The build is turned
     into a weight AT THE FINAL HEIGHT, typed or measured.
   · THE HEIGHT IS MEASURED (lib/photo-scale.js). With no typed height, a first call locates the body and any of
     the known objects in the background, and the height is calculated from the pixels. When that gives nothing -
     nothing of a known size, a cropped body - the answer is need_height at once and the second call is never made. */
const MODEL = process.env.BODY_ESTIMATE_MODEL || "gemini-3.1-flash-lite";
const BMI_BOUNDS = [14, 50];

/* The form's own bounds (index.html #height min/max, #weight min/max) narrowed to
   adult-plausible: an estimate outside them is a misreading, not a body. */
export const ESTIMATE_BOUNDS = {
  height: [120, 220], weight: [30, 200],
  chest: [50, 150], waist: [40, 150], legs: [50, 120],   // index.html #chest/#waist/#legs
};
/* Leg length (the OUTSEAM, waist to floor - lib/sizing.js maps "inseam" elsewhere) over
   height. The size chart's own ratio is ~0.575; a reading outside this band is a
   misread body or a misread scale, and is dropped rather than shown. */
const LEGS_TO_HEIGHT = [0.48, 0.68];
const OPTIONAL_FIELDS = [["chest", "chest_cm"], ["waist", "waist_cm"], ["legs", "leg_length_cm"]];

/* Outseam over height, for a leg length the photo does not show (the size chart's own ratio). */
const LEGS_PER_HEIGHT = 0.575;
/* A chest or waist reading further than this from what the height and weight carry is a misreading. */
const MAX_FROM_DERIVED = 0.15;

/* Below this the reading is not shown. The shopper still has the empty form, which
   costs them nothing; a confident-looking wrong number costs them a size. */
export const MIN_CONFIDENCE = 0.4;

/* ~3 MB of base64 (≈2.2 MB of JPEG). The browser sends a ≤1024px JPEG of a few
   hundred KB; the cap keeps a raw upload under the hosting platform's body limit. */
const MAX_IMAGE_CHARS = 3_000_000;
const IMAGE_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);

export const BODY_ESTIMATE_PROMPT = [
  "You estimate a person's HEIGHT in centimetres and BODY WEIGHT in kilograms from one photograph,",
  "so an online clothing store can suggest a size. The shopper will see your numbers and can correct them.",
  "",
  "A photo has no scale of its own, so find one before estimating:",
  "- A phone held in a mirror selfie is about 15 cm tall.",
  "- A standard interior door is about 200 cm tall; a ceiling is about 250-270 cm.",
  "- Furniture, door handles (~100 cm), light switches (~120 cm), countertops (~90 cm).",
  "- Body proportions (head-to-body ratio, limb lengths) when nothing else is visible.",
  "If KNOWN_HEIGHT_CM is given, it is the person's real height: use it as the scale,",
  "return it unchanged as height_cm, and estimate the weight from the body's build against it.",
  "",
  "OPTIONAL measurements, each in centimetres - give one only if the body part is visible",
  "and not hidden by loose clothing, otherwise 0:",
  "- chest_cm: chest circumference around the fullest part of the chest, under the arms.",
  "- waist_cm: waist circumference at the natural waist (narrowest part of the torso).",
  "- leg_length_cm: OUTSIDE leg length, from the waist to the floor (not the inseam).",
  "  Only when the whole leg down to the feet is visible.",
  "If KNOWN_ values are given for any of these, return them unchanged.",
  "",
  "BUILD FIRST, THEN WEIGHT. Decide bmi (body mass index, kg/m2) from the visible build -",
  "shoulder and hip width, waist, limb thickness, face and neck - relative to the height.",
  "Build is what a photo shows; kilograms need the scale. Then weight_kg = bmi x height_m x height_m.",
  "Typical adult bmi: 18-20 slim, 21-24 average, 25-29 solid or stocky, 30+ heavy.",
  "Clothing hides shape: loose clothing adds apparent bulk; do not read a loose garment as body",
  "mass. Tight clothing, a fitted top or a visible waistline shows shape best: trust it most.",
  "Posture matters: a body turned sideways looks narrower, a body close to the camera looks",
  "larger and wider-headed (lens distortion), a photo taken from below looks taller.",
  "Use the shopper's clothing section (men's / women's) when it is given: average proportions differ.",
  "",
  "Set person_visible false if there is no person, more than one person of similar prominence,",
  "or the photo is not of a real person (a drawing, a mannequin, a screen).",
  "Set full_body_visible false if the person is cropped above the knees.",
  "confidence (0..1) is how sure you are of BOTH numbers together. A cropped body, a sitting",
  "pose, heavy layers, a body far from the camera or no scale cue all lower it.",
  "Be honest: a low confidence is useful.",
  "",
  "scale_cue: the one thing you used as the scale, under 10 words.",
].join("\n");

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    person_visible:    { type: "BOOLEAN" },
    full_body_visible: { type: "BOOLEAN" },
    height_cm:         { type: "NUMBER" },
    bmi:               { type: "NUMBER" },
    weight_kg:         { type: "NUMBER" },
    chest_cm:          { type: "NUMBER" },
    waist_cm:          { type: "NUMBER" },
    leg_length_cm:     { type: "NUMBER" },
    confidence:        { type: "NUMBER" },
    scale_cue:         { type: "STRING" },
  },
  /* A BOUNDED ANSWER (lib/model-reply.js): the free-text scale_cue LAST - a loop in it costs the cue alone. */
  propertyOrdering: ["person_visible", "full_body_visible", "height_cm", "bmi", "weight_kg", "chest_cm", "waist_cm",
    "leg_length_cm", "confidence", "scale_cue"],
  required: ["person_visible", "height_cm", "weight_kg", "confidence"],
};

function numIn(v, [lo, hi]) {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
}

/**
 * The request body, field by field. Anything malformed becomes null rather than an error:
 * only a missing or unusable image is refused (`image: null`).
 * @returns {{image: {mimeType: string, base64: string}|null, height: number|null,
 *            weight: number|null, chest: number|null, waist: number|null, legs: number|null,
 *            gender: "men"|"women"|null}}
 */
export function sanitizeBodyEstimateRequest(body) {
  const b = body && typeof body === "object" ? body : {};
  let image = null;
  const m = typeof b.image === "string" ? /^data:([a-z/+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(b.image) : null;
  if (m && IMAGE_MIME.has(m[1]) && m[2].length > 0 && m[2].length <= MAX_IMAGE_CHARS) {
    image = { mimeType: m[1], base64: m[2] };
  }
  return {
    image,
    height: numIn(b.height, ESTIMATE_BOUNDS.height),
    weight: numIn(b.weight, ESTIMATE_BOUNDS.weight),
    chest: numIn(b.chest, ESTIMATE_BOUNDS.chest),
    waist: numIn(b.waist, ESTIMATE_BOUNDS.waist),
    legs: numIn(b.legs, ESTIMATE_BOUNDS.legs),
    gender: b.gender === "men" || b.gender === "women" ? b.gender : null,
  };
}

/* Chest, waist and leg length for a body whose height and weight are settled - see the header. */
function fillOptional(r, height, weight, known) {
  const body = estimateBodyMeasurements(height, weight, known.gender ?? null);
  const expected = { chest: body.chest.mean, waist: body.waist.mean, legs: LEGS_PER_HEIGHT * height };
  const out = { derived: [] };
  for (const [key, field] of OPTIONAL_FIELDS) {
    if (known[key] != null) { out[key] = Math.round(known[key]); continue; }
    let v = numIn(r[field], ESTIMATE_BOUNDS[key]);
    if (v != null) {
      const plausible = key === "legs"
        ? r.full_body_visible === true && v / height >= LEGS_TO_HEIGHT[0] && v / height <= LEGS_TO_HEIGHT[1]
        : Math.abs(v / expected[key] - 1) <= MAX_FROM_DERIVED;
      if (!plausible) v = null;
    }
    if (v == null) {
      const [lo, hi] = ESTIMATE_BOUNDS[key];
      v = Math.max(lo, Math.min(hi, expected[key]));
      out.derived.push(key);
    }
    out[key] = Math.round(v);
  }
  return out;
}

/**
 * The model's reply → what the browser may show. A known height comes back as the known
 * height (the model is told to keep it; this makes sure). Numbers are rounded to whole
 * centimetres and kilograms - the precision the form takes and the most the photo supports.
 * The optional three always come back as a number: a known value unchanged, else the reading if it
 * is plausible (and, for legs, on a body seen down to the feet), else derived - fillOptional().
 * With no known height, a body the model saw cropped above the knees has no scale at all:
 * that answers need_height (type the height, or a full-body photo), not a guess.
 * @param {object} raw
 * @param {object} known  the typed values, and the shopper's gender
 * @returns {{ok: true, height: number, weight: number, chest: number, waist: number, legs: number,
 *            derived: string[], confidence: number}
 *          |{ok: false, reason: "no_person"|"low_confidence"|"out_of_range"|"need_height"}}
 */
export function normalizeBodyEstimate(raw, known = {}) {
  const r = raw && typeof raw === "object" ? raw : {};
  if (r.person_visible !== true) return { ok: false, reason: "no_person" };
  if (known.height == null && r.full_body_visible === false) return { ok: false, reason: "need_height" };
  const confidence = Number.isFinite(r.confidence) ? Math.max(0, Math.min(1, r.confidence)) : 0;
  if (confidence < MIN_CONFIDENCE) return { ok: false, reason: "low_confidence" };
  const height = known.height ?? numIn(r.height_cm, ESTIMATE_BOUNDS.height);
  const weight = known.weight ?? numIn(r.weight_kg, ESTIMATE_BOUNDS.weight);
  if (height == null || weight == null) return { ok: false, reason: "out_of_range" };
  const out = { ok: true, height: Math.round(height), weight: Math.round(weight) };
  Object.assign(out, fillOptional(r, height, weight, known));
  out.confidence = Math.round(confidence * 100) / 100;
  return out;
}

/* One reading's build: its own bmi when it gave a plausible one, else the bmi its weight implies at the
   height it worked from (the known one, when there is one - it was told to use it). */
function readingBmi(r, knownHeight) {
  const own = numIn(r.bmi, BMI_BOUNDS);
  const h = knownHeight ?? numIn(r.height_cm, ESTIMATE_BOUNDS.height);
  const w = numIn(r.weight_kg, ESTIMATE_BOUNDS.weight);
  const implied = h != null && w != null ? numIn(w / ((h / 100) ** 2), BMI_BOUNDS) : null;
  if (own != null && implied != null) return (own + implied) / 2;
  return own ?? implied;
}

const ESTIMATE_ASK = { prompt: BODY_ESTIMATE_PROMPT, schema: RESPONSE_SCHEMA };
/* A cut list of objects is not a list: nothing is salvaged from it. */
const SCALE_ASK = { prompt: SCALE_PROMPT, schema: SCALE_SCHEMA, salvage: false };

const callModel = async (req, facts, apiKey, fetchImpl, ask = ESTIMATE_ASK) => {
  const generationConfig = {
    /* The same photo must give the same numbers if the shopper presses twice. */
    temperature: 0,
    maxOutputTokens: MODEL_REPLY_MAX_TOKENS,   // a loop ends in seconds, not after two minutes of a waiting shopper
    responseMimeType: "application/json",
    responseSchema: ask.schema,
  };
  let resp;
  try {
    resp = await fetchImpl(
      "https://generativelanguage.googleapis.com/v1beta/models/" + MODEL + ":generateContent?key=" + apiKey,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: ask.prompt }] },
          contents: [{
            parts: [
              { text: facts.join("\n") },
              { inline_data: { mime_type: req.image.mimeType, data: req.image.base64 } },
            ],
          }],
          generationConfig,
        }),
      },
    );
  } catch {
    return { fail: "error" };
  }
  if (!resp.ok) return { fail: resp.status === 429 ? "rate_limited" : "error" };
  /* THE WHOLE REPLY (lib/model-reply.js): every part, not parts[0]; a reply cut in its scale_cue keeps the completed
     numbers when every required field came through. */
  let data;
  try { data = await resp.json(); } catch { return { fail: "error" }; }
  const parsed = parseGeminiJson(geminiReplyText(data), { required: ask.schema.required, salvage: ask.salvage !== false });
  const usage = data && data.usageMetadata;
  return parsed ? { parsed, usage } : { fail: "error", usage };
};

/* What the call cost, in tokens: numbers only, never the photo or the reading. */
function logUsage(what, { usage }) {
  if (usage) console.log(`[body-estimate] usage ${what} ${MODEL}: in ${usage.promptTokenCount || 0}, out ${usage.candidatesTokenCount || 0}, thinking ${usage.thoughtsTokenCount || 0}`);
}

/**
 * Estimate height and weight from one photo.
 * @param {ReturnType<typeof sanitizeBodyEstimateRequest>} req
 * @param {string} apiKey - GEMINI_API_KEY; empty answers `unconfigured`.
 * @param {typeof fetch} [fetchImpl] - injected by the tests.
 * @returns {Promise<{ok: boolean, height?: number, weight?: number, confidence?: number,
 *                    reason?: string}>} never rejects.
 */
export async function estimateBodyFromPhoto(req, apiKey, fetchImpl = fetch) {
  if (!req || !req.image) return { ok: false, reason: "bad_image" };
  if (!apiKey) return { ok: false, reason: "unconfigured" };

  const facts = [];
  if (req.height != null) facts.push("KNOWN_HEIGHT_CM: " + req.height);
  if (req.weight != null) facts.push("KNOWN_WEIGHT_KG: " + req.weight);
  if (req.chest != null) facts.push("KNOWN_CHEST_CM: " + req.chest);
  if (req.waist != null) facts.push("KNOWN_WAIST_CM: " + req.waist);
  if (req.legs != null) facts.push("KNOWN_LEG_LENGTH_CM: " + req.legs);
  if (req.gender) facts.push("The shopper selected: " + (req.gender === "men" ? "men's" : "women's") + " clothing.");
  facts.push("Estimate this person's measurements.");

  const known = { height: req.height, weight: req.weight, chest: req.chest, waist: req.waist, legs: req.legs, gender: req.gender };

  /* The height first: a photo it cannot be measured from costs this one call. */
  let measured = null;
  if (known.height == null) {
    const located = await callModel(req, ["Locate the person and the reference objects."], apiKey, fetchImpl, SCALE_ASK);
    logUsage("scale", located);
    if (!located.parsed) return { ok: false, reason: located.fail };
    if (located.parsed.person_visible !== true) return { ok: false, reason: "no_person" };
    const scaled = readScale(located.parsed);
    measured = measureHeight(located.parsed);
    /* Kinds and rounded centimetres only: what a "why did it ask for my height" report needs. */
    console.log(`[body-estimate] scale: ${scaled ? `${scaled.refs.map((x) => `${x.kind} ${x.height}`).join(", ")} = ${Math.round(scaled.height)} +-${Math.round(scaled.spread)}` : "none"}${measured ? "" : " -> need_height"}`);
    /* Positions only (no photo, no identity), and never in production: what a preview test needs to see. */
    if (process.env.VERCEL_ENV === "preview") console.log(`[body-estimate] scale points: ${JSON.stringify(located.parsed)}`);
    if (!measured) return { ok: false, reason: "need_height" };
  }

  const got = await callModel(req, facts, apiKey, fetchImpl);
  logUsage("reading", got);
  if (!got.parsed) return { ok: false, reason: got.fail };
  const reading = got.parsed;

  let height = known.height, lengths = {};
  if (height == null) {
    const looked = normalizeBodyEstimate(reading, known);
    if (!looked.ok) return looked;
    height = settleHeight(measured, reading.height_cm);
    if (height == null) {
      console.log(`[body-estimate] measured ${Math.round(measured.height)} vs look ${looked.height} -> need_height`);
      return { ok: false, reason: "need_height" };
    }
    /* The lengths were read at the reading's own height: the same body, at the measured scale. */
    const ratio = height / reading.height_cm;
    for (const [, field] of OPTIONAL_FIELDS) lengths[field] = Number.isFinite(reading[field]) ? reading[field] * ratio : null;
  }
  const bmi = readingBmi(reading, known.height);
  const weight = bmi != null ? bmi * (height / 100) ** 2 : reading.weight_kg;
  /* Every known value is kept: the browser never overwrites a typed field, but the answer
     should not contradict what the shopper told us either. */
  return normalizeBodyEstimate({ ...reading, ...lengths, height_cm: height, weight_kg: weight }, known);
}

/* TEMPORARY, preview only: the raw points. Removed after the measurement. */
export async function evalModels(req, apiKey) {
  const x = await callModel(req, ["Locate the person and the reference objects."], apiKey, fetch, SCALE_ASK);
  return { sL: { p: x.parsed || null, fail: x.fail, in: x.usage?.promptTokenCount, out: x.usage?.candidatesTokenCount } };
}
