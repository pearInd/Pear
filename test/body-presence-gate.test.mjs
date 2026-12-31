/* "THE FIRST TRY IS ALWAYS GLITCHY."

   Decart conditions on the frame it is handed. Press go-live while still reaching for the
   mouse, half out of shot, or mid-turn, and the garment is fitted to THAT frame - and the
   session is hard-capped at LIVE_DURATION_MS = 5000ms, so the shopper watches a broken
   render for the whole billed window and has to press again. The retry looks like it
   "fixed itself"; nothing was fixed, they simply happened to be standing still.

   THE GATE. Presence is now confirmed BEFORE the token is minted, following the exact
   precedent cameraLooksBlack() set in the same function: a local, pixel-only check that
   refuses to open a billed session it can already tell will be wasted. Nothing is sent
   anywhere to make this decision.

   ── WHY THE DETECTOR IS PLUGGABLE, AND WHY THAT IS NOT OVER-ENGINEERING ─────────
   MediaPipe Pose is the only thing here that can actually see HIPS AND KNEES, which is
   what a trousers try-on has to gate on - a face detector cannot. But it is also a
   multi-MB WASM runtime from a CDN, in a page that has zero external scripts today, and
   app.js:10474 records this file declining exactly that dependency once already.

   Loading it lazily at go-live would put a 3-6MB third-party download on the critical
   path of the feature whose entire purpose is making the first try work. So it is
   PRELOADED during Screen 2 and the gate degrades to the native FaceDetector engine the
   orientation watcher already runs. The rule this suite enforces is that no failure of
   that third party can ever block a shopper: not a dead CDN, not a slow one, not a
   browser without WebAssembly.

   WHAT THIS SUITE PINS:
     §1  the landmark requirements are CATEGORY-AWARE - shoulders for a top, hips and
         knees for trousers - because that is the whole reason for a pose model;
     §2  confidence AND consecutive frames, so one lucky frame cannot open the gate;
     §3  the gate degrades on every detector failure path, and never blocks go-live on NO evidence;
     §4  it sits before the token mint, after the camera - the credit-saving position;
     §5  late entry re-conditions WITHOUT re-billing, and cannot re-arm the 5s clock;
     §6  the prompt carries the temporal-persistence directive, per category, in budget;
     §7  the overlay is bilingual and is torn down on every exit path - its exit fade
         starts in the same tick as the verdict, and a re-show during that fade wins;
     §9  (2026-10-18, the owner's rule) go-live needs the WHOLE body, head to feet, held 0.8s, and again at the reveal: a pose model
         that sees less refuses the session ("not-full"), no pose model degrades as §3 says. */
import { readFileSync } from "node:fs";
import { CONFIG } from "../fitting-room/config.js";

/* The prompt engine moved server-side on 2026-09-26 (lib/prompts.js, CLAUDE.md §2.13). This
   reads it FIRST and app.js after it: the engine slices/checks find it where it lives now,
   and every app.js marker used here exists only in the app.js half. */
const SRC = (readFileSync(new URL("../lib/prompts.js", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../fitting-room/app.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const HTML = readFileSync(new URL("../fitting-room/index.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const I18N = readFileSync(new URL("../fitting-room/i18n.js", import.meta.url), "utf8");
const CSS = readFileSync(new URL("../fitting-room/style.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");

let fails = 0;
function check(label, cond, detail) {
  if (!cond) fails++;
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond && detail !== undefined) console.log(`        ${detail}`);
}
function extract(startMarker, endMarker) {
  const start = SRC.indexOf(startMarker);
  if (start === -1) throw new Error(`could not find "${startMarker}"`);
  const end = SRC.indexOf(endMarker, start);
  if (end === -1) throw new Error(`could not find end marker "${endMarker}"`);
  return SRC.slice(start, end);
}

/* The real gate logic, executed. */
const code = extract("/* ── Body-presence gate", "/* ── end body-presence gate ── */");
const mk = ({ detector = null, faceDetector = null } = {}) => {
  const sandbox = {
    POSE_MIN_CONFIDENCE: CONFIG.POSE_MIN_CONFIDENCE,
    POSE_CONSECUTIVE_FRAMES: CONFIG.POSE_CONSECUTIVE_FRAMES,
    POSE_GATE_TIMEOUT_MS: CONFIG.POSE_GATE_TIMEOUT_MS,
    POSE_SAMPLE_MS: CONFIG.POSE_SAMPLE_MS,
    POSE_MODEL_URL: "https://cdn.test/pose.task",
    POSE_WASM_BASE: "https://cdn.test/wasm",
    console: { warn() {}, log() {}, error() {} },
    _testDetector: detector,
    FaceDetector: faceDetector,
  };
  return new Function(...Object.keys(sandbox),
    code + "\nreturn { POSE_LANDMARK, requiredPoseLandmarks, poseFrameQualifies," +
    " makePresenceGate, presenceFromPoseResult };")(...Object.values(sandbox));
};
const api = mk();

/* A full 33-point BlazePose skeleton, all landmarks confidently visible. Individual
   tests knock out the specific joints they are about. */
const fullBody = (visibility = 0.95) =>
  Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility }));
function hide(landmarks, indices) {
  const out = landmarks.map((l) => ({ ...l }));
  for (const i of indices) out[i].visibility = 0.1;
  return out;
}

console.log("── §1 CATEGORY-AWARE LANDMARKS - the reason a pose model is here at all ──");
{
  const L = api.POSE_LANDMARK;
  check("the BlazePose indices are the documented ones, not guessed",
    L.LEFT_SHOULDER === 11 && L.RIGHT_SHOULDER === 12 &&
    L.LEFT_HIP === 23 && L.RIGHT_HIP === 24 &&
    L.LEFT_KNEE === 25 && L.RIGHT_KNEE === 26,
    JSON.stringify(L));

  const top = api.requiredPoseLandmarks("top");
  const bottom = api.requiredPoseLandmarks("bottom");
  check("a TOP gates on both shoulders", top.includes(11) && top.includes(12));
  check("...and on the torso anchor (hips), so a floating head cannot pass",
    top.includes(23) && top.includes(24),
    "shoulders alone are satisfied by a head-and-neck crop with no torso in frame");
  check("...but NOT on knees - a shopper seated at a desk must still be able to fit a shirt",
    !top.includes(25) && !top.includes(26),
    "requiring legs for a top would block the most common webcam framing there is");

  check("BOTTOMS gate on both hips", bottom.includes(23) && bottom.includes(24));
  check("...and on the upper legs (knees), per the spec",
    bottom.includes(25) && bottom.includes(26),
    "hips alone do not prove the trousers will actually be in frame");
  check("the two requirement sets are genuinely different",
    JSON.stringify(top) !== JSON.stringify(bottom));
}

console.log("\n── §2 CONFIDENCE AND STREAK - one lucky frame is not presence ──");
{
  const MIN = CONFIG.POSE_MIN_CONFIDENCE;
  check(`the configured confidence bar is the spec'd ${MIN} (> 0.75)`,
    MIN >= 0.75, String(MIN));
  check("a fully-visible body qualifies for both categories",
    api.poseFrameQualifies(fullBody(), "top", MIN) === true &&
    api.poseFrameQualifies(fullBody(), "bottom", MIN) === true);

  /* THE CASE THE WHOLE FEATURE EXISTS FOR: someone framed head-and-shoulders only. A
     shirt can be fitted; trousers cannot, and gating both the same way is what produced
     "the first try is glitchy" for bottoms. */
  const noLegs = hide(fullBody(), [25, 26, 27, 28]);
  check("head-and-torso framing PASSES for a top but FAILS for trousers",
    api.poseFrameQualifies(noLegs, "top", MIN) === true &&
    api.poseFrameQualifies(noLegs, "bottom", MIN) === false);

  const noHips = hide(fullBody(), [23, 24]);
  check("hips out of frame fails BOTH - a top needs its torso anchor too",
    api.poseFrameQualifies(noHips, "top", MIN) === false &&
    api.poseFrameQualifies(noHips, "bottom", MIN) === false);

  check("a low-confidence skeleton fails even when every joint is present",
    api.poseFrameQualifies(fullBody(0.4), "top", MIN) === false,
    "a blurry/ambiguous detection is exactly the frame that produced a bad first render");
  check("empty / missing landmarks fail without throwing",
    api.poseFrameQualifies([], "top", MIN) === false &&
    api.poseFrameQualifies(null, "top", MIN) === false &&
    api.poseFrameQualifies(undefined, "bottom", MIN) === false);

  console.log("   -- the consecutive-frame streak --");
  const N = CONFIG.POSE_CONSECUTIVE_FRAMES;
  check(`the streak requirement is in the spec'd 3-5 range (${N})`, N >= 3 && N <= 5, String(N));
  {
    const gate = api.makePresenceGate();
    let present = false;
    for (let i = 0; i < N - 1; i++) present = gate.feed(true);
    check(`${N - 1} good frames is NOT yet presence`, present === false);
    present = gate.feed(true);
    check(`...the ${N}th consecutive good frame opens the gate`, present === true);
  }
  {
    /* A single dropped frame RESETS the streak. Without this, a shopper walking THROUGH
       the frame accumulates enough scattered hits to open the gate. */
    const gate = api.makePresenceGate();
    gate.feed(true); gate.feed(true);
    gate.feed(false);
    let present = false;
    for (let i = 0; i < N - 1; i++) present = gate.feed(true);
    check("one bad frame resets the streak - a person walking past cannot accumulate a pass",
      present === false);
  }
  {
    // Once open it STAYS open for as long as frames keep qualifying (no re-arming cost).
    const gate = api.makePresenceGate();
    for (let i = 0; i < N; i++) gate.feed(true);
    check("the gate stays open on continued good frames", gate.feed(true) === true);
    check("...and closes on a bad frame, so late-entry recovery can re-trigger",
      gate.feed(false) === false);
  }
}

console.log("\n── §3 DEGRADATION - no third party may ever block a shopper ──");
{
  /* Each of these is a real way a CDN-hosted WASM runtime fails, and NONE of them may
     end with a shopper unable to try a garment on. The gate is an optimisation; the
     try-on is the product. */
  check("presenceFromPoseResult() treats a null result (no detector) as 'unknown', not 'absent'",
    api.presenceFromPoseResult(null, "top") === null,
    "null must mean 'cannot judge' - only a real detection may report absence");
  check("...and an empty landmark list as a genuine ABSENCE",
    api.presenceFromPoseResult({ landmarks: [] }, "top") === false);
  check("...and a qualifying skeleton as PRESENT",
    api.presenceFromPoseResult({ landmarks: [fullBody()] }, "top") === true);

  check("the loader is wrapped so an import/CDN failure returns null instead of throwing",
    /catch[\s\S]{0,200}?POSE[\s\S]{0,200}?return null|loadPoseLandmarker[\s\S]{0,900}?catch/.test(SRC),
    "an unreachable CDN must not reject into the go-live path");
  check("the gate is bounded by a timeout, so a detector that never resolves cannot hang",
    /POSE_GATE_TIMEOUT_MS/.test(SRC) && CONFIG.POSE_GATE_TIMEOUT_MS > 0,
    "waiting forever for presence is indistinguishable from a broken button");
  check("...and the timeout PROCEEDS to go-live rather than refusing",
    /timed out[\s\S]{0,220}?proceed|proceed[\s\S]{0,220}?timed out/i.test(SRC),
    "a detector that cannot see the shopper must not veto a session they asked for");
  /* Asserted as ORDERING against warmupSDKAndToken(), already the established
     "pre-warm everything the go-live path needs" site. If the preload ever moves into
     goLive(), the adjacency breaks and this fires. */
  check("MediaPipe is PRELOADED at room entry, not fetched on the go-live path",
    /warmupSDKAndToken\(\);[\s\S]{0,900}?preloadPoseDetector\(\);/.test(SRC),
    "a 3-6MB download on the critical path is the opposite of this feature's purpose");
  check("a native FaceDetector fallback exists for browsers/CDNs where pose is unavailable",
    /nativePresenceFallback|FaceDetector/.test(extract("/* ── Body-presence gate", "/* ── end body-presence gate ── */")),
    "the orientation watcher already runs this engine - reuse, not a new dependency");
  check("the whole gate is behind a config kill switch",
    typeof CONFIG.POSE_GATE_ENABLED === "boolean",
    "a gate that can refuse sessions needs one switch that turns it off");
}

console.log("\n── §4 PLACEMENT - the credit-saving position, following cameraLooksBlack() ──");
{
  /* Comments stripped FIRST. cameraLooksBlack()'s own doc block explains itself by
     naming "/api/realtime-token, no connectRealtime(), no credits" - so a raw search
     finds the token mint inside the prose that describes not reaching it, and reports
     the gate as being in the wrong place while the code is entirely correct. */
  const live = extract("async function goLive()", "function stopLive()")
    .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const blackIdx = live.indexOf("cameraLooksBlack()");
  const gateIdx  = live.indexOf("awaitBodyPresence(");
  const tokenIdx = live.search(/await connectRealtime\(\)/);
  check("the presence gate runs INSIDE goLive()", gateIdx !== -1, live.slice(0, 200));
  check("...after the camera is live (it needs pixels to judge)",
    blackIdx !== -1 && gateIdx > blackIdx,
    "gating before the camera exists would always fail");
  check("...and BEFORE the token mint / connect, so a wasted session is never billed",
    tokenIdx !== -1 && gateIdx < tokenIdx,
    `gate@${gateIdx} token@${tokenIdx} - this is the whole credit-saving property`);
  /* The gate must know WHICH garment is being fitted, or it applies the wrong
     landmark set - the §1 distinction would be decorative. */
  check("the gate is passed the active garment's category",
    /awaitBodyPresence\(\s*(isBottomsGarment\(activeItem\)|activeItem)/.test(SRC),
    "a category-blind gate cannot require hips for trousers");
}

console.log("\n── §5 LATE ENTRY - re-condition, never re-bill ──");
{
  /* THE HARD CONSTRAINT, and the reason this section is mostly about what must NOT
     happen: the billed window is LIVE_DURATION_MS and is armed by Decart's first frame.
     Re-arming it on a presence event would silently bill a second full session every
     time a shopper stepped out of shot and back. */
  const watcher = extract("function startPresenceWatcher", "/* ── end body-presence gate ── */");
  check("a presence watcher runs DURING the live session, not only at go-live",
    watcher.length > 0 && /setInterval|requestAnimationFrame/.test(watcher));
  check("an absent → present transition re-sends the conditioning",
    /applyActive\(\)|reconditionForPresence/.test(watcher),
    "the garment must re-fit the moment the shopper is actually visible");
  check("...and does NOT re-arm the billing clock",
    !/liveDurationTimer\s*=/.test(watcher) && !/startBillingWindow\(/.test(watcher),
    "re-arming the 5s cap on every re-entry double-bills the shopper");
  check("...nor restarts the countdown UI",
    !/liveCountdown/.test(watcher));
  /* Re-entry must not stack sends, and must not fire before anything has been dressed -
     the same three conditions maybeReanchorPrompt() checks. */
  check("the re-condition is guarded: in-flight, still live, and already dressed",
    /presenceReconditionInFlight/.test(watcher) && /isLive\(\)/.test(watcher) &&
    /isGarmentApplied/.test(watcher),
    "an unguarded send stacks on the swap/transition paths that own the wire");
  /* The shared-mutex limitation is real and is recorded in the source rather than
     discovered later: the watcher's own `applying` flag is a closure local. */
  check("...and the un-shared-mutex limitation is documented, not glossed",
    /ON THE MUTEX, honestly/.test(SRC),
    "a known benign race should be written down where the next reader will find it");
  check("the watcher is torn down on teardown, like every other session timer",
    /stopPresenceWatcher\(\)/.test(extract("function teardown()", "\n  sessionGen++;")),
    "a live sampling loop outliving its session is a battery and CPU leak");
}

console.log("\n── §6 THE PROMPT: temporal persistence, per category, inside budget ──");
{
  const pcode = SRC.slice(SRC.indexOf("const P = Object.freeze({ CORE"),
                          SRC.indexOf("/* Full-Look composite clause"));
  const sb = {
    PROMPT_MAX_CHARS: CONFIG.PROMPT_MAX_CHARS, console: { warn() {}, log() {} },
    SUBTYPE_PROMPT: {}, SHIRT_NOUN: {}, colorName: () => "", activeColorOf: () => "",
    getSizeDelta: () => 0, getFitModifier: () => "", getAnatomicalAnchor: () => "",
    getFabricModifier: () => "",
  };
  const p = new Function(...Object.keys(sb),
    pcode + "\nreturn { imageOnlyPrompt };")(...Object.values(sb));
  const top = p.imageOnlyPrompt({ garmentType: "upper_body" });
  const bot = p.imageOnlyPrompt({ garmentType: "lower_body" });

  /* ── THE DIRECTIVE IS NOW TOPS-ONLY, and this is a REGRESSION IN THIS FEATURE ──
     A later change collapsed the bottoms branch to a bare reference lock, after a
     screenshot of a white/cream basketball short rendering as generic BLACK shorts (see
     CATEGORY_ANCHOR.bottom). Everything went with it, this directive included.

     THE TRADE WAS MADE KNOWINGLY and is recorded here rather than quietly absorbed,
     because it is exactly the kind of cross-feature loss that otherwise gets rediscovered
     as a fresh bug report: on TROUSERS, the prompt no longer tells the model the subject
     may not be in frame yet. The GATE still covers the start of the session for both
     categories, and the presence WATCHER still re-conditions on late entry for both - so
     the mechanism survives; only the prompt's half of it is gone on bottoms.

     If late-entry trousers renders come back wrong, TEMPORAL_PERSISTENCE.bottom is
     already written and re-adding it is one line in imageOnlyPrompt(). */
  /* NOW GONE FROM BOTH BRANCHES. The tops branch followed bottoms in a later revision
     that collapsed everything to a strict 1:1 reference lock, after a third report -
     invented detail on the correct garment. So the prompt's half of the late-entry fix
     is fully retired, on both categories. */
  check("NEITHER branch carries the continuous-tracking directive any more",
    !/Continuously track/.test(top) && !/Continuously track/.test(bot),
    `tops=${top.length} bottoms=${bot.length} - both collapsed to a 1:1 reference lock`);
  /* Both stay minimal, which is what replaced the directive. They grew by ~80 characters
     in the dynamic-drape revision and that is NOT this clause creeping back: it is the
     per-frame adaptation sentence, which says nothing about the subject being absent (the
     bound below is per branch so that spend cannot be mistaken for room, and the "as soon
     as visible" absence is asserted separately, twice, right here and below). */
  /* The tops branch carries a second part now (FRONT_CLOSURE_LOCK, bought back against the
     button-down-rendered-open report), so the anchor is measured with that clause removed:
     "minimal" is a property of the ANCHOR, and stripping the one known clause keeps the
     bound honest instead of just raising the number until it passes. */
  /* RAISED FOR THE LOWER-BODY ISOLATION LOCK (64 chars, tops anchors only - keepTop
     restored after the green-trousers report), which moves the tops anchor 338 -> 403 and
     the full tops branch 487 -> 552. Bottoms keeps the tighter 360 bound because nothing
     was added to it; an asymmetric pair of bounds is the point, since a bottoms anchor
     arriving at 403 would be an unreviewed change rather than this one.
     "Minimal" here has only ever meant "nowhere near the 634-character assembly this
     replaced", and 403 still leaves 231 characters of clearance against that. The
     directive this suite is actually about is asserted by ABSENCE, twice, above and
     below - the bounds are the secondary guard against creep, not the primary check. */
  const topAnchor = top.replace(/Reproduce the reference's front closure[\s\S]*?as shown\./, "").trim();
  check("...and both are still minimal, which is what replaced it",
    topAnchor.length <= 420 && bot.length <= 360 && top.length <= 570 &&
    !/as soon as visible/.test(bot),
    `tops anchor=${topAnchor.length} (full ${top.length}) bottoms=${bot.length}`);
  /* The clause itself must stay on file, or "one line to re-add" stops being true. */
  check("...but the clause is still ON FILE, so the restore really is one line",
    /TEMPORAL_PERSISTENCE = Object\.freeze\(\{[\s\S]{0,600}?bottom:/.test(SRC),
    "a restore path that requires rewriting the clause is not a restore path");
  /* "as soon as visible" is the half that does the late-entry work: it tells the model
     the subject may not be there yet, which is exactly the frame the old prompt had no
     language for. Asserted so a reword cannot quietly drop it from the branch that has it. */
  check("'as soon as visible' is gone from both - the prompt half is fully retired",
    !/as soon as visible/.test(top) && !/as soon as visible/.test(bot),
    "recorded as a loss; the runtime half below is what still covers late entry");
  /* THE NON-PROMPT HALF OF THE FEATURE COVERS BOTH CATEGORIES REGARDLESS, which is what
     keeps the bottoms loss survivable - asserted here so the two halves cannot both be
     removed on the assumption that the other one is holding. */
  check("...and the gate + watcher remain category-agnostic, covering bottoms either way",
    /awaitBodyPresence\(isBottomsGarment\(activeItem\)\)/.test(SRC) &&
    /startPresenceWatcher\(\);/.test(SRC),
    "the prompt lost its half on bottoms; the runtime half must still run for both");
  check(`both still fit the ${CONFIG.PROMPT_MAX_CHARS}-char budget`,
    top.length <= CONFIG.PROMPT_MAX_CHARS && bot.length <= CONFIG.PROMPT_MAX_CHARS,
    `tops=${top.length} bottoms=${bot.length}`);
  check("the category anchor still leads - persistence language must not displace it",
    /^Drape and fit the EXACT static top from the reference image/.test(top) &&
    /^Drape and fit the EXACT static pants\/shorts from the reference image/.test(bot),
    "each branch must open on its own anchor, whatever else it carries");
}

console.log("\n── §7 THE OVERLAY: bilingual, and never left on screen ──");
{
  check("the overlay element exists in the markup",
    /id="presenceOverlay"/.test(HTML), "the gate needs something to say why it is waiting");
  /* Copy changed 2026-09-15 from "step into the frame" to "step back": the gate's
     commonest miss is a shopper too close for the required landmarks, and the overlay's
     step-back guide animation acts out the same instruction. */
  check("...carrying the spec'd Hebrew and English copy",
    /data-i18n="presencePrompt"/.test(HTML) && HTML.includes("נא להתרחק כדי להציג גוף מלא") &&
    /presencePrompt:\s*\{ he: "נא להתרחק כדי להציג גוף מלא", en: "Please step back to fit full body" \}/.test(I18N),
    "every user-facing string in this app is bilingual");
  check("...and is hidden by default, so it cannot flash on load",
    /id="presenceOverlay"[^>]*hidden/.test(HTML));
  check("it is styled and does not intercept clicks over the video",
    /#presenceOverlay/.test(CSS) && /#presenceOverlay[\s\S]{0,400}?pointer-events:\s*none/.test(CSS));
  check("it is hidden again on every go-live exit path, not just the happy one",
    (SRC.match(/hidePresenceOverlay\(\)/g) || []).length >= 2,
    "an overlay stuck over a working session is worse than the bug it explains");

  /* The exit is a fade driven by a timer, which opens a race the old hard `hidden` flip
     did not have: the session watcher can re-show within milliseconds of a hide, and a
     stale timer firing afterwards would blank the overlay the shopper was just told to
     read. Executed against the real show/hide from the extracted block. */
  const pending = [];
  const el = {
    hidden: true,
    _c: new Set(),
    classList: { add(c) { el._c.add(c); }, remove(c) { el._c.delete(c); }, contains(c) { return el._c.has(c); },
      toggle(c, on) { if (on) el._c.add(c); else el._c.delete(c); } },
  };
  const ui = new Function("POSE_MIN_CONFIDENCE", "POSE_CONSECUTIVE_FRAMES", "POSE_GATE_TIMEOUT_MS",
    "POSE_SAMPLE_MS", "console", "$", "setTimeout", "clearTimeout",
    code + "\nreturn { showPresenceOverlay, hidePresenceOverlay };")(
    CONFIG.POSE_MIN_CONFIDENCE, CONFIG.POSE_CONSECUTIVE_FRAMES, CONFIG.POSE_GATE_TIMEOUT_MS,
    CONFIG.POSE_SAMPLE_MS, { warn() {}, log() {}, error() {} },
    (id) => (id === "presenceOverlay" ? el : null),
    (fn) => { pending.push(fn); return pending.length; },
    (id) => { if (id) pending[id - 1] = null; });
  const flush = () => { pending.splice(0).forEach((fn) => fn && fn()); };

  ui.showPresenceOverlay();
  ui.hidePresenceOverlay();
  check("hide starts the fade in the SAME tick as the verdict",
    el.classList.contains("is-leaving") && el.hidden === false,
    "the fade must begin the instant the gate confirms, not after a delay");
  flush();
  check("...and the overlay is display:none once the fade has run",
    el.hidden === true && !el.classList.contains("is-leaving"),
    "left un-hidden, the guide's keyframes keep running over a confirmed shopper");

  ui.showPresenceOverlay();
  ui.hidePresenceOverlay();
  ui.showPresenceOverlay();
  flush();
  check("a re-show DURING the fade wins - the stale hide timer cannot blank it",
    el.hidden === false && !el.classList.contains("is-leaving"),
    `hidden=${el.hidden} leaving=${el.classList.contains("is-leaving")}`);
}

console.log("\n── §8 MID-SESSION ABSENCE NEEDS A RUN OF MISSES - a pose dip is not a cutout ──");
{
  /* THE REPORT (2026-09-22): a brief pose-confidence dip during a 360 "cuts out" the try-on. No
     passthrough path reads pose (§8's wiring checks below pin that); what did was the watcher
     declaring the shopper ABSENT on ONE missed frame, which dims and blurs the render under the
     "step into the frame" guide until four qualifying frames bring it back. */
  const sandbox = {
    POSE_MIN_CONFIDENCE: CONFIG.POSE_MIN_CONFIDENCE, POSE_CONSECUTIVE_FRAMES: CONFIG.POSE_CONSECUTIVE_FRAMES,
    POSE_GATE_TIMEOUT_MS: CONFIG.POSE_GATE_TIMEOUT_MS, POSE_SAMPLE_MS: CONFIG.POSE_SAMPLE_MS,
    POSE_MODEL_URL: "https://cdn.test/pose.task", POSE_WASM_BASE: "https://cdn.test/wasm",
    console: { warn() {}, log() {}, error() {} }, _testDetector: null, FaceDetector: null,
  };
  const { makePresenceGate, makePresenceLoss, PRESENCE_LOSS_FRAMES: N } = new Function(...Object.keys(sandbox),
    code + "\nreturn { makePresenceGate, makePresenceLoss, PRESENCE_LOSS_FRAMES };")(...Object.values(sandbox));

  check("PRESENCE_LOSS_FRAMES is at least 2 and no more than the entry bar",
    Number.isInteger(N) && N >= 2 && N <= CONFIG.POSE_CONSECUTIVE_FRAMES,
    `N=${N} - one frame is a hair trigger; more than POSE_CONSECUTIVE_FRAMES reports a real walk-out slower than presence confirms`);
  {
    const l = makePresenceLoss();
    const run = [false, false, false].map((v) => l.feed(v).absent);
    check("misses short of the run are not absence; the run is", run.slice(0, N - 1).every((a) => !a) && run[N - 1] === true, JSON.stringify(run));
    const c = makePresenceLoss();
    c.feed(false); c.feed(false); c.feed(true);
    check("...a qualifying frame clears the run", c.feed(false).absent === false);
    const n = makePresenceLoss();
    n.feed(false); n.feed(null);
    const afterNull = [];
    for (let i = 2; i <= N; i++) afterNull.push(n.feed(false).absent);
    check("...and a verdict-less frame leaves it, as it leaves the entry streak", afterNull[afterNull.length - 1] === true, JSON.stringify(afterNull));
    const t = makePresenceLoss();
    t.feed(false, true);
    let last; for (let i = 1; i < N; i++) last = t.feed(false, false);
    check("a turn seen on ANY miss of the run is latched - the yaw that explains it has usually gone stale by the last",
      last.absent && last.turning === true, JSON.stringify(last));
  }

  /* The watcher's two branches, driven by the real gate and loss, 240ms ticks. `old` is the shipped
     behaviour this replaces: absence on the first miss, judged on that tick's yaw alone - which is
     exactly makePresenceLoss(1). Returns how long the guide was over the render. */
  const TICK = CONFIG.POSE_SAMPLE_MS * 2;
  const watch = (frames, needed) => {
    const gate = makePresenceGate(), loss = makePresenceLoss(needed);
    let wasPresent = true, shownAt = null, shownMs = 0;
    frames.forEach(([ok, turning], i) => {
      const present = gate.feed(ok === true);
      const lost = loss.feed(ok, turning);
      if (present && !wasPresent) { wasPresent = true; if (shownAt !== null) { shownMs += (i - shownAt) * TICK; shownAt = null; } }
      else if (!present && wasPresent && ok === false && lost.absent) { wasPresent = false; if (!lost.turning) shownAt = i; }
    });
    if (shownAt !== null) shownMs += (frames.length - shownAt) * TICK;
    return shownMs;
  };
  const ok = (n) => Array(n).fill([true, false]);
  const scenarios = {
    "one-frame dip, square to the camera": [...ok(6), [false, false], ...ok(8)],
    "two-frame dip at the start of a fast turn (last yaw under 25)": [...ok(6), [false, false], [false, false], ...ok(8)],
    "turn: torso lost past 25, stays unreadable 5 frames": [...ok(6), [false, true], ...Array(5).fill([false, false]), ...ok(8)],
  };
  const rows = Object.entries(scenarios).map(([name, f]) => ({ name, old: watch(f, 1), now: watch(f, N) }));
  for (const r of rows) console.log(`        ${r.name}: guide over the render ${r.old}ms -> ${r.now}ms`);
  check("THE BUG, modelled: a one- or two-frame dip used to put the guide over the render for ~1s",
    rows[0].old >= 3 * TICK && rows[1].old >= 3 * TICK, JSON.stringify(rows));
  check("THE FIX: neither dip touches the render now, and a turn still never shows the guide",
    rows.every((r) => r.now === 0), JSON.stringify(rows));
  const away = [...ok(6), ...Array(12).fill([false, false])];
  const firstShownTick = (needed) => { for (let k = 7; k <= away.length; k++) if (watch(away.slice(0, k), needed) > 0) return k - 7; return null; };
  check(`THE COST, bounded: a shopper who really walks out still gets the guide, ${N - 1} tick(s) later`,
    firstShownTick(1) === 0 && firstShownTick(N) === N - 1, `old ${firstShownTick(1)} now ${firstShownTick(N)}`);

  /* THE WIRING - and the claims the report rested on that turned out to be false, pinned so they stay false. */
  const watcher = extract("function startPresenceWatcher", "/* ── end body-presence gate ── */");
  check("the watcher feeds every verdict to the loss run, and declares absence only on it",
    /const loss = makePresenceLoss\(\);/.test(watcher) &&
    /const lost = loss\.feed\(verdict === true, yawFresh && _torsoYawAbs > PRESENCE_PROMPT_YAW_SUPPRESS_DEG\);/.test(watcher) &&
    /\} else if \(!present && wasPresent && verdict === false && lost\.absent\) \{/.test(watcher));
  check("...and holds the guide back on the LATCHED turn, not on the last tick's yaw",
    /if \(lost\.turning\) \{/.test(watcher));
  const gateFn = extract("function armFirstFrameBilling(", "\nfunction ");
  check("no passthrough fallback reads pose: the cold-start gate never consults pose, presence or yaw",
    !/\bpose|\bpresence|landmark|_torsoYaw/i.test(gateFn.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "")));
  check("...and is one-shot per session - it will not arm once the billed window has started",
    /if \(!video \|\| billingStarted \|\| gen !== sessionGen\) return;/.test(gateFn));
  const cont = extract("function makeStreamContinuity(", "\nlet _continuityCanvas");
  check("the only mid-session camera layer (LIVE CONTINUITY) is timed on Decart's output frames, never on pose",
    !/\bpose|\bpresence|landmark|_torsoYaw/i.test(cont.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "")));
}

console.log("\n── §9 THE WHOLE BODY BEFORE THE MEASUREMENT - head to ankles, or no session (2026-10-18) ──");
{
  /* The owner: "make it impossible to measure unless the whole body is seen". Their last two sessions were framed head to
     thighs and the torso gate (§1) opened on both. The REAL gate runs here - awaitBodyPresence() from the extracted block,
     a scripted detector, a 400ms wait - so what is asserted is what goLive() would be told. */
  const lm = (x, y, visibility = 0.95) => ({ x, y, z: 0, visibility });
  /* A standing shopper square-on: nose 0.2, shoulders 0.34, hips 0.62, knees 0.8, ankles 0.92, toes 0.96 - the whole body in frame. */
  const standing = () => {
    const p = Array.from({ length: 33 }, () => lm(0.5, 0.5));
    p[0] = lm(0.5, 0.2); p[11] = lm(0.62, 0.34); p[12] = lm(0.38, 0.34); p[23] = lm(0.58, 0.62); p[24] = lm(0.42, 0.62);
    p[25] = lm(0.58, 0.8); p[26] = lm(0.42, 0.8); p[27] = lm(0.58, 0.92); p[28] = lm(0.42, 0.92);
    p[29] = lm(0.58, 0.94, 0.55); p[30] = lm(0.42, 0.94, 0.55); p[31] = lm(0.6, 0.96); p[32] = lm(0.4, 0.96);
    p[13] = lm(0.64, 0.48); p[14] = lm(0.36, 0.48); p[15] = lm(0.65, 0.6); p[16] = lm(0.35, 0.6); p[19] = lm(0.65, 0.64); p[20] = lm(0.35, 0.64);
    return p;
  };
  /* The reported framing: the frame ends at the thighs - knees and ankles are predicted BELOW the image (y > 1), as
     BlazePose places joints it infers off-frame, and with lower visibility. */
  const cutAtThighs = () => {
    const p = standing();
    p[25] = lm(0.58, 1.12, 0.6); p[26] = lm(0.42, 1.12, 0.6); p[27] = lm(0.58, 1.4, 0.3); p[28] = lm(0.42, 1.4, 0.3);
    return p;
  };
  const headCut = () => { const p = standing(); p[0] = lm(0.5, -0.03, 0.9); return p; };

  /* The waits, shortened: 45s of guidance -> 700ms, the 0.8s hold kept (its own check below), the reveal's 8s -> 500ms. */
  const quick = (src) => src.replace("FULL_BODY_WAIT_MS = 45_000", "FULL_BODY_WAIT_MS = 1500")
    .replace("REVEAL_BODY_WAIT_MS = 8_000", "REVEAL_BODY_WAIT_MS = 1200");
  const run = async ({ frames, search = "", face = null, timer = null, rects = 1 }) => {
    const shows = [];
    const node = { hidden: true, dataset: {}, classList: { add() {}, remove() {}, toggle() {} } };
    const text = { dataset: {}, set textContent(v) { shows.push(v); } };
    const video = { videoWidth: 640, videoHeight: 360, getClientRects: () => ({ length: typeof rects === "function" ? rects() : rects }) };
    const detector = frames === null ? null : { detectForVideo: () => ({ landmarks: [frames()], worldLandmarks: [frames()] }), close() {} };
    const sandbox = {
      POSE_MIN_CONFIDENCE: CONFIG.POSE_MIN_CONFIDENCE, POSE_CONSECUTIVE_FRAMES: CONFIG.POSE_CONSECUTIVE_FRAMES,
      POSE_GATE_TIMEOUT_MS: 400, POSE_SAMPLE_MS: 10, POSE_GATE_ENABLED: true,
      POSE_MODEL_URL: "https://cdn.test/pose.task", POSE_WASM_BASE: "https://cdn.test/wasm",
      console: { warn() {}, log() {}, error() {} }, _testDetector: detector,
      FaceDetector: face === null ? undefined : class { async detect() { return face ? [{}] : []; } },
      location: { search, href: "https://x.test/" + search }, $: (id) => ({ webcam: video, presenceOverlay: node, presenceText: text }[id] || { hidden: true }),
      _liveTimerPlan: timer, t: (k) => k, sessionGen: 1, firstFrameGuardTimer: null, stopScanTimer() {}, localStream: {},
      calls: [], teardown() { sandbox.calls.push("teardown"); }, setLiveControls(v) { sandbox.calls.push("controls:" + v); },
      showCamError(m) { sandbox.calls.push("error:" + m); },
    };
    const g = new Function(...Object.keys(sandbox),
      quick(code) + "\nreturn { awaitBodyPresence, fullBodyMiss, fullBodyGuidance, makeFullBodyHold, holdRevealForBody, miss: () => _presenceGateMiss };")(...Object.values(sandbox));
    const t0 = Date.now();
    const v = await g.awaitBodyPresence(false);
    return { v, miss: g.miss(), ms: Date.now() - t0, g, shows, calls: sandbox.calls };
  };

  const ON = "";
  const ok = await run({ frames: standing, search: ON });
  check("§9.1 the whole body in frame opens the gate", ok.v === "present", JSON.stringify(ok));
  const cut = await run({ frames: cutAtThighs, search: ON });
  check("§9.2 the reported framing (head to thighs) is REFUSED - not-full, naming what was missing",
    cut.v === "not-full" && cut.miss === "knees,ankles", JSON.stringify(cut));
  const head = await run({ frames: headCut, search: ON });
  check("§9.3 a head cut off at the top is refused as well", head.v === "not-full" && head.miss === "head", JSON.stringify(head));
  check("§9.4 for a BOTTOM too - the rule is the whole body, whatever the garment",
    (await (async () => { const r = await run({ frames: cutAtThighs, search: ON }); return r.v; })()) === "not-full");
  const old = await run({ frames: cutAtThighs, search: "?full_body=0" });
  check("§9.5 ON BY DEFAULT since 2026-12-30; ?full_body=0 is the torso gate, which opens on the same framing",
    old.v === "present", JSON.stringify(old.v));
  const noModelFace = await run({ frames: null, face: true, search: ON });
  check("§9.6 no pose model at all: a face cannot show the legs, so the gate cannot judge and proceeds (§2.5)",
    noModelFace.v === "skipped", JSON.stringify(noModelFace));
  const broken = await run({ frames: () => { throw new Error("gpu lost"); }, search: ON });
  check("§9.7 a pose model that never answers is waited out, then proceeds - never a refusal on no evidence",
    broken.v === "timeout", JSON.stringify(broken));
  /* The hold: 0.8s without a break, and a break starts it over. */
  check("§9.8 it opens only after the whole body HELD for 0.8s", ok.ms >= 800 && ok.ms < 1200, String(ok.ms));
  const h = ok.g.makeFullBodyHold();
  const seq = [[true, 0], [true, 300], [true, 600], [false, 700], [true, 800], [true, 1100], [true, 1400], [true, 1599], [true, 1600]].map(([o, at]) => h.feed(o, at));
  check("§9.8b ...and leaving the frame resets it - the 600ms before the break do not count", seq.slice(0, 8).every((v) => v === false) && seq[8] === true, seq.join());
  let k = 0;
  const steps = await run({ frames: () => (++k <= 20 ? cutAtThighs() : standing()) });
  check("§9.8c the shopper who steps back is told to, then that they can stay, then it opens",
    steps.v === "present" && steps.shows.join() === "presencePrompt,presenceHold", JSON.stringify({ v: steps.v, s: steps.shows }));
  check("§9.8d already in frame at the press: no guidance at all", ok.shows.length === 0, ok.shows.join());
  const left = await run({ frames: cutAtThighs, rects: 0 });
  check("§9.8e a room left while it waits opens nothing behind the shopper", left.v === "aborted", left.v);
  const fm = (p) => ok.g.fullBodyMiss(p, 640 / 360);
  check("§9.9 fullBodyMiss: in-frame AND visible - a joint inside the image at low visibility, or visible at the edge, is missing",
    fm(standing()).length === 0 &&
    fm((() => { const p = standing(); p[27] = lm(0.58, 0.92, 0.2); return p; })()).join() === "ankles" &&
    fm((() => { const p = standing(); p[28] = lm(0.42, 0.999); return p; })()).join() === "ankles" &&
    fm([]).length === 5 && fm(null).length === 5);

  const edit = (fn) => { const p = standing(); fn(p); return p; };
  check("§9.9b the toes at the frame's edge are cut feet, even with both ankles in view (measured: y 0.98-1.00 at visibility 0.97)",
    fm(edit((p) => { p[31] = lm(0.6, 0.995); })).join() === "feet");
  check("§9.9c a heel the model reads at 0.55 or less in plain sight does not hold the shopper back - its position decides",
    fm(edit((p) => { p[29] = lm(0.58, 0.94, 0.2); })).length === 0);
  check("§9.9d the top of the head: a nose in frame with the crown above it is a cut-off head",
    fm(edit((p) => { p[0] = lm(0.5, 0.05); p[11] = lm(0.62, 0.17); p[12] = lm(0.38, 0.17); })).join() === "head" &&
    fm(edit((p) => { p[0] = lm(0.5, 0.10); p[11] = lm(0.62, 0.22); p[12] = lm(0.38, 0.22); })).length === 0);
  const say = (p) => ok.g.fullBodyGuidance(p, fm(p));
  check("§9.9e the words name what is missing: feet, head, side, too close, nobody",
    say(edit((p) => { p[31] = lm(0.6, 0.995); })) === "presenceFeet" && say(headCut()) === "presenceHead" &&
    say(edit((p) => { p[11] = lm(1.02, 0.34); })) === "presenceSide" && say(cutAtThighs()) === "presencePrompt" &&
    ok.g.fullBodyGuidance(null, []) === "presenceNoBody");
  check("§9.9f every sentence exists in Hebrew and English",
    ["presenceNoBody", "presenceFeet", "presenceHead", "presenceSide", "presenceHidden", "presenceCenter", "presenceHands", "presenceHold", "presenceNotFull"].every((key) =>
      new RegExp(key + ':\\s*\\{ he: "[^"]*[\u0590-\u05FF][^"]*", en: "[A-Z][^"]+" \\}').test(I18N)) && /id="presenceText"/.test(HTML));

  /* BEHIND A WALL (2026-12-31): each row is a real frame through the room's lite model - the shoulder line, how far each elbow
     sits outside its shoulder (torso heights), the elbows' visibility. Every joint is inside the frame and "visible". */
  const shaped = ([w, elL, elR, vL, vR]) => edit((p) => {
    const k = 0.28 * 360 / 640, L = 0.5 + w * k / 2, R = 0.5 - w * k / 2;
    p[11] = lm(L, 0.34, 0.99); p[12] = lm(R, 0.34, 0.99); p[13] = lm(L + elL * k, 0.48, vL); p[14] = lm(R - elR * k, 0.48, vR);
  });
  const covered = [[.54, -.04, .09, .98, .92], [.26, -.23, .12, .98, .80], [.57, -.10, .11, .97, .88], [.50, -.09, .14, .91, .84],
    [.51, -.08, .08, .87, .81], [.44, -.08, .07, .86, .78], [.58, .05, .01, .96, .62], [.61, .03, .07, .87, .71], [.55, -.05, .14, .85, .77]];
  const clear = [[.71, .11, .14, .97, .94], [.60, .03, .10, .98, .91], [.61, .01, .10, .98, .90], [.65, .01, .14, .94, .86], [.64, .10, .13, .96, .97],
    [.62, .02, .08, .98, .93]];
  check("§9.17 a body partly behind a wall is not a whole body, though every joint is in frame and 'visible'",
    covered.every((c) => fm(shaped(c)).includes("hidden") && say(shaped(c)) === "presenceHidden"), covered.map((c) => fm(shaped(c)).join() || "PASSED").join(" "));
  check("§9.17b ...and the same people in the clear are not called hidden", clear.every((c) => !fm(shaped(c)).includes("hidden")), clear.map((c) => fm(shaped(c)).join()).join(" "));
  const behind = await run({ frames: () => shaped(covered[2]) });
  check("§9.17c the gate never opens on it", behind.v === "not-full" && behind.miss === "hidden" && behind.shows.join() === "presenceHidden", JSON.stringify([behind.v, behind.miss, behind.shows]));
  check("§9.17d a hand cut by the side of the frame is not a whole body either",
    fm(edit((p) => { p[15] = lm(0.97, 0.4); p[19] = lm(1.01, 0.4); })).join() === "arms");
  /* THE HANDS, THE MIDDLE, ONE SPOT (2026-12-31, "in one of the pictures the hand is cut"). Rows are real frames the rule above
     opened on: shoulders, elbows outside, wrists outside the hips, the wrists' visibility. */
  const armed = ([w, elL, elR, whL, whR, vL, vR]) => { const p = shaped([w, elL, elR, 0.93, 0.9]), k = 0.28 * 360 / 640;
    p[15] = lm(p[23].x + whL * k, 0.6, vL); p[16] = lm(p[24].x - whR * k, 0.6, vR); return p; };
  const atWall = [[.64, .01, .16, .32, .37, .86, .80], [.65, .01, .13, .28, .30, .87, .81], [.61, .02, .08, .20, .23, .94, .91],
    [.60, .03, .10, .19, .24, .96, .90], [.61, .01, .10, .22, .23, .96, .90], [.61, -.03, .11, .20, .24, .95, .89]];
  const free = [[.71, .10, .14, .30, .37, .93, .91], [.71, .10, .13, .29, .35, .93, .91],
    [.65, .10, .13, .33, .34, .88, .94], [.64, .09, .13, .32, .32, .90, .94]];
  check("§9.18 a hand already at the wall is not a whole body (the reported picture is the first row)",
    atWall.every((c) => fm(armed(c)).join() === "hands" && say(armed(c)) === "presenceHands"), atWall.map((c) => fm(armed(c)).join() || "PASSED").join(" "));
  check("§9.18b ...and both arms in the clear pass", free.every((c) => fm(armed(c)).length === 0), free.map((c) => fm(armed(c)).join()).join(" "));
  check("§9.18c a wrist the model doubts is a hand not seen", fm(armed([.65, .10, .13, .33, .34, .9, .7])).join() === "hands");
  const moved = (dx, z = 1) => standing().map((q) => ({ ...q, x: 0.5 + (q.x - 0.5) * z + dx, y: 0.6 + (q.y - 0.6) * z }));
  check("§9.18d away from the middle is told to come back to it",
    fm(moved(0.14)).join() === "center" && say(moved(0.14)) === "presenceCenter" && fm(moved(0.10)).length === 0);
  check("§9.18e the hand needs room past the model's last point on it",
    ok.g.fullBodyMiss(edit((p) => { p[19] = lm(0.95, 0.6); }), 9 / 16).includes("arms") &&   // a phone held upright: 6% a side
    !ok.g.fullBodyMiss(edit((p) => { p[19] = lm(0.9, 0.6); }), 9 / 16).includes("arms"));
  const w0 = Date.now(); const walking = await run({ frames: () => moved(0.1 * Math.sin((Date.now() - w0) / 150)) });
  check("§9.19 the gate never opens on a shopper still moving, though every frame shows the whole body", walking.v === "not-full", walking.v);
  const s0 = Date.now(); const closer = await run({ frames: () => (Date.now() - s0 < 500 ? moved(0) : moved(0, 0.85)) });
  check("§9.19b ...a step back during the hold starts it over", closer.v === "present" && closer.ms >= 1300, JSON.stringify([closer.v, closer.ms]));
  const s1 = Date.now(); const sway = await run({ frames: () => moved(0.008 * Math.sin((Date.now() - s1) / 60)) });
  check("§9.19c ...and breathing or swaying does not", sway.v === "present" && sway.ms < 1200, JSON.stringify([sway.v, sway.ms]));

  check("§9.17e knees and ankles the model doubts (behind a box: 0.42-0.6) are not seen",
    fm(edit((p) => { p[27] = lm(0.58, 0.92, 0.56); p[28] = lm(0.42, 0.92, 0.54); })).join() === "ankles");

  /* The reveal asks once more. */
  const reveal = async (after) => {
    let phase = standing;
    const r = await run({ frames: () => phase() });
    const opened = []; const t0 = Date.now();
    phase = after;
    r.g.holdRevealForBody(1, () => opened.push(Date.now() - t0));
    const sync = opened.length;
    r.g.holdRevealForBody(1, () => opened.push("second"));
    return { r, opened, sync, set: (f) => { phase = f; } };
  };
  const still = await reveal(standing);
  check("§9.13 the reveal on a whole body opens in the same task - nothing is delayed", still.sync === 1);
  const back = await reveal(cutAtThighs);
  await new Promise((r) => setTimeout(r, 200)); const early = back.opened.length; back.set(standing);
  await new Promise((r) => setTimeout(r, 1100));
  const drift = await reveal(() => moved(0.14));
  const relaxed = await reveal(() => armed(atWall[0])), gone = await reveal(() => shaped(covered[2]));
  check("§9.13b a drift off the middle or relaxed arms since the gate do not hold the reveal; a covered body does",
    drift.sync === 1 && relaxed.sync === 1 && gone.sync === 0);
  check("§9.14 a shopper who walked up to the phone during the loading: held, guided, opened once after a new hold",
    back.sync === 0 && early === 0 && back.opened.length === 1 && back.opened[0] >= 900 && back.r.shows.includes("presencePrompt"),
    JSON.stringify(back.opened));
  const never = await reveal(cutAtThighs);
  await new Promise((r) => setTimeout(r, 1500));
  check("§9.15 ...and one who never comes back: the session closes, unsaved, with the reason",
    never.opened.length === 0 && never.r.calls.join() === "teardown,controls:false,error:presenceNotFull", never.r.calls.join());
  const torso = await run({ frames: standing, search: "?full_body=0" }); let direct = 0;
  torso.g.holdRevealForBody(1, () => direct++);
  check("§9.16 a session the gate did not judge is never held at the reveal", direct === 1);

  /* goLive(): a refusal opens nothing and bills nothing - it returns before the garment pre-load, the token, the connect. */
  const live = extract("async function goLive()", "\nfunction stopLive()");
  const refuse = live.indexOf('if (presence === "not-full")');
  check("§9.10 goLive() refuses on not-full, tells the shopper how to stand, and returns before anything is minted",
    refuse > live.indexOf("awaitBodyPresence(") && refuse < live.indexOf("await connectRealtime();") &&
    /if \(presence === "not-full"\) \{[\s\S]{0,500}?showCamError\(t\("presenceNotFull"\)\)[\s\S]{0,700}?return;/.test(live),
    live.slice(refuse, refuse + 300));
  check("§9.11 ...and the TEST record carries what was missing, posted with the refusal (no session will end to post it)",
    /traceOrient\("gate", \{ v: presence[\s\S]{0,160}?miss: _presenceGateMiss/.test(live) &&
    /if \(presence === "not-full"\) \{[\s\S]{0,800}?traceSessionEnd\("not-full"\);\s*\n\s*return;/.test(live));
  check("§9.12 the mid-session watcher keeps the torso rule - a session already running is never dimmed for its feet",
    !/fullBodyMiss/.test(extract("function startPresenceWatcher", "\n}\n")));
}

console.log(fails ? `\n${fails} FAILING` : "\nall green");
process.exit(fails ? 1 : 0);
