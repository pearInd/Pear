# PEAR — Working Rules for Claude Code

Virtual fitting room. A store page injects `pear-widget.js`, which scrapes the
garment gallery and opens `fitting-room/` in an iframe. The room resolves a
front/back reference pair and conditions a live Decart (Lucy) VTON session.

The correctness of this repo lives in comment blocks that record *specific past
regressions*. Most of them look like dead prose and are not. Read this file
before editing, and read the comment block above any function you touch.

---

## 0. THE ONE THING TO READ FIRST

**The repo is in strict image-only conditioning mode.**

**The engine lives in `lib/prompts.js`, server-side, since 2026-09-26 (§2.13)** —
every function and constant named in this section is there, not in `app.js`, and
`npm run trace:prompt` traces that file. The browser asks `POST /api/prompt` for the
one string a dispatch needs.

Every prompt builder — `buildPrompt()`, `buildCustomPrompt()`,
`buildCompositePrompt()` — returns `imageOnlyPrompt()`. The only text that
reaches Decart is:

```
imageOnlyPrompt()  →  fitPrompt([
                        [P.CORE, PLAIN_TEE_ANCHOR | CATEGORY_ANCHOR.top
                                 | CATEGORY_ANCHOR.bottom
                                 | BACK_CATEGORY_ANCHOR.*],
                        [P.HIGH, FRONT_CLOSURE_LOCK]   // tops, front, only if hasFrontClosure()
                        [P.MED,  fitSentence(garmentType)]   // RESTORED 2026-09-03, see below
                      ])
lookAnchorPrompt() →  full-look path only (both slots filled)
```

`COMPOSITE_DEFAULT = false`.

**Since 2026-12-23 every session asks with `test: true` and `hemEdge: true` (§7.39)**, so the wire also carries the garment's colour and
lettering, the fit read from the photo, the hem line, the back named as the front and a V-neck called one. Wherever this file says "a TEST
request only", read "every shopper's". `npm run trace:prompt` prints those words at its end, under THE SHOPPER'S WIRE.

### These are currently DEAD CODE relative to the wire

`getFabricModifier()` · `getAnatomicalAnchor()` · `QUALITY_SUFFIX` ·
`HEM_DETAIL` · `KEEP_TOP` · `KEEP_BOTTOMS` · `STRICT_INPAINT` · most of the
`DENSE` table.

They are retained deliberately as a restore seam — **not** by oversight.

### RESTORED, not dead: `fitSentence()` / `getFitModifier()`

Bought back 2026-09-03 (report: size picker worked in the UI but never
changed the render — "fabric too tight/loose, doesn't match the selected
size"). One clause, `[P.MED, fitSentence(bottoms ? "lower_body" :
"upper_body")]`, added at the tail of `imageOnlyPrompt()`'s `fitPrompt()`
call, both branches, all angles. `getFitModifier()`'s wording already
attributes tightness to the garment/fabric, never the body outline (§2.4),
so this restore does not reopen that bug. Do not re-run the restore
procedure for this clause — it is already wired. See imageOnlyPrompt()'s
`SIZE-OVERRIDE RESTORE` comment in `lib/prompts.js` for the full rationale. `npm run trace:prompt`'s
reachability audit lists both as live (checked 2026-11-02).

**SUPERSEDED IN PART (2026-11-01, §7.17):** the shedding below is no longer limited to closure
tops - since the front anchors grew, sizing DOWN on ANY top's front sheds the fit sentence on
the shopper path. A TEST request now carries a compact form instead (THE SIZE ALWAYS REACHES THE
WIRE, `lib/prompts.js`); a shopper's request still sheds until that is measured.

**Known, deliberate limitation:** on a top that also carries
`FRONT_CLOSURE_LOCK` (P.HIGH), the fit sentence (P.MED) is the first thing
`fitPrompt()` sheds under budget pressure — by design, since a shirt
rendered hanging open is a worse failure than a wrong tension. It can still
drop, but never silently (rule below). The old figures here (163 free chars,
true-to-size and sizing up always fit) are stale. Measured 2026-11-02 on a shopper's
front request: a closure top loses it at -2, -1 and +2 without colour/print facts and on
every rung with them; a plain tee at -2 and -1 (and +2 with facts); backs and bottoms never.
This is not a bug — see the comment above the `[P.MED, fitSentence(...)]`
line in `imageOnlyPrompt()` before "fixing" it by raising its priority,
which would risk the closure lock shedding instead and reopening the
"rendered wide open" report.

**RULE (Yair's decision, 2026-11-06): the fit clause is never dropped silently in the closure-lock
path - it is dropped last and logged.** `fitPrompt()` sheds the least critical part first (highest
P number), so the fit sentence (P.MED) goes only after every P.LOW/P.TRIM part is gone; the
closure lock (P.HIGH) still outranks it. When it goes, `fitPrompt()` prints one
`[PEAR] fitPrompt() - the fit clause was shed: budget <N>, final <M> chars (shed in order: …)` line
(numbers only, §7.21) and adds `{clause: "fit", budget, length}` to
`promptWithShedForRequest().shedLog`; `trace:prompt` marks those rows `[logged: …]`. The wire is
unchanged. Pinned by `fit-shed` and 7 mutations (`mutation:capture -- --only "fit clause"`).

**DECIDED, DO NOT REOPEN (Yair, 2026-11-07): `FRONT_CLOSURE_LOCK` outranks the fit clause** - under
budget pressure the fit sentence is shed first (logged), then the closure lock, because a shirt
rendered hanging open is worse than an imprecise fit. `fit-shed` §5 drives the real engine at a
squeezed budget and fails if the order flips.

> **RULE 0 — NEVER edit a dead clause and report the behaviour as changed.**
> If a request is about how the garment renders (fit, drape, print placement,
> body fidelity, back view), first run `npm run trace:prompt` (below) and
> confirm the string you are about to edit actually reaches the wire.
> If it does not, say so and offer the restore path instead of silently editing it.

### The restore path (the ONLY way to change rendering via text)

Restoring a clause is a two-line edit in `imageOnlyPrompt()`:

```js
return fitPrompt([
  [P.CORE, plainTee ? PLAIN_TEE_ANCHOR : bottoms ? anchors.bottom : anchors.top],
  ...(closure ? [[P.HIGH, FRONT_CLOSURE_LOCK]] : []),
  [P.HIGH, DENSE.inpaintLock],        // ← the restored clause
]);
```

Rules for a restore:
- **One clause at a time.** The entire premise of this mode is that clause count
  was drowning the reference image. A batch restore destroys the signal.
- Priority is not decoration. `P.CORE` is undroppable; `fitPrompt()` sheds the
  highest priority number first under budget pressure. A clause that must never
  outrank the category anchor is `P.HIGH` or lower.
- Budget is `PROMPT_MAX_CHARS` (Decart hard-rejects >226 tokens). The category
  anchor alone is 338 chars on tops, 320 on bottoms; with the restored
  `fitSentence()` clause (§0), a real dispatch ships 338-644 chars on tops and
  320-550 on bottoms depending on size delta and closure. Adding a clause can
  silently evict another one — state the new total in the PR description.
- Restore order recorded in `IMAGE_ONLY_PROMPT`'s comment: `inpaintLock` first
  (largest loss), then `modelAgnostic`.

---

## 1. Fit & measurement requests — required protocol

Typical requests: *"make the shirt sit better on the body"*, *"the back print is
wrong"*, *"it slimmed me down"*, *"front and back aren't right"*.

**Before writing code:**

1. Classify the request into one of the four layers below. Say which one.
2. If it is Layer A, apply RULE 0.
3. Run the matching test file *first* so you have a red/green baseline.

| Layer | What it controls | Where it lives | Live? |
|---|---|---|---|
| **A. Prompt text** | what the model is told | `lib/prompts.js` (server): `imageOnlyPrompt`, `*_ANCHOR`, `DENSE` — §2.13 | mostly dead |
| **B. Reference image** | what the model is shown | `referenceImageFor`, `galleryOf`, `distinctBackOf`, `createGarmentComposite` | **live** |
| **C. Orientation** | which asset is on the wire when | the DECISION in `lib/orient-engine.js` (server, §2.14): streaks, `makeTurnYawWindow`, `orientFlipDecision`, early turn, `orientPredictBack`, the hold; the browser's `OrientationWatcher` measures (`classify`, the pose loop) and executes (`maybeSwap`, `effectiveAngle`, `autoOrientation`) | **live** |
| **D. Size ladder** | the recommended size in the UI | `calculateSize` (client shell, `app.js`) → `lib/sizing.js` (`productVerdict`, `*_SIZE_CHART`, `computeSizeVerdict`, `applyStoreChartOverlay`, `storeChartRecommendation` (§2.5b), §2.12) | live in UI, **and live on the wire** (restored 2026-09-03, see §0) |

**Layer B is where most real fit/back-view problems actually live.** "The back
came out plain" is almost never a prompt problem — it is `distinctBackOf()`
returning `undefined`. Run `window.__pearDebugBackView()` in a live session; it
returns one of five `BACK_VIEW_REASON` values and tells you which. On the deployed site
that hook only exists in the support view (`/fitting-room/?pear_debug=<PEAR_DEBUG_TOKEN>`,
§2.11) — the production bundle strips it.

**Layers B and C have a visual gate now.** `npm run qa:visual` (§8) drives a full 360 with
a mocked Decart session and scores the frames, so "the back came out plain" and "the back
carried the front print" are decidable without a live session or a real garment. Run it
after any Layer-B or Layer-C edit — §7.

**Layer D update:** the size selector's choice now DOES reach Decart, via
`fitSentence()`/`getFitModifier()` at `P.MED` (§0) — sizing up or down changes
the drape tension in the render. The one exception: on a top that also carries
`FRONT_CLOSURE_LOCK`, sizing down 1-2 steps can get shed under budget pressure
(see §0's measured list; a closure top with colour facts loses every rung). Don't assume this is still dead; check `trace:prompt`'s
reachability audit if in doubt.

---

## 2. Hard invariants — breaking these reintroduces a known bug

### 2.1 Never derive a back view from position
`urls[1]`, "the second gallery photo", `images[i+1]` — all banned as back-image
evidence. On a gallery of front-view crops this labels a FRONT photo as the
back, and the model then receives "this is the BACK, do NOT render the front"
and suppresses the only graphic it can see. That is the print-less back bug.

A back is claimed only on **positive evidence**: `data-pear-back` → filename /
alt / label (`looksLikeBackImage`) → server classifier verdict → generated rear.

### 2.2 Never compare image URLs with `===` / `!==`
Always `sameImage(a, b)` / `distinctBackOf(item)` / `canonicalImageUrl(u)`.
`shirt.jpg`, `shirt_800x.jpg` and `shirt_100x100_crop_center.jpg` are one photo
with three spellings. A raw compare lets the front bind as the back reference.

### 2.3 Never force COMPOSITE to fix a back view
A stitched `FRONT|BACK` reference asks a model with no notion of panels to pick
a half every frame; it renders fragments of both (double-logo — commit
`23f5953`). **AI Auto** — two clean single-view assets swapped by the
`OrientationWatcher` — is the architecture that renders a rear view.
`COMPOSITE_DEFAULT = false` is a decision, not a default to flip.

### 2.4 Fit language attributes tightness to the GARMENT, never the body
`getFitModifier()`'s strings once described a *silhouette* ("slim athletic
compression fit"). A silhouette is the outline of the **body**, so it read as
"make this person thinner" and won against the body-fidelity clause ~1,200 chars
later, because leading tokens dominate a realtime diffusion prompt. That is the
"it compressed me into a thinner frame" report.

Any new fit wording must describe what the **fabric** does over a body whose
dimensions are fixed. Never the body's outline.

### 2.5 Never block on ambiguity
(One rule blocks on EVIDENCE, by the owner's decision: go-live needs the whole body in frame when the pose model can see it -
§7.11. No evidence still never blocks.)

`isKidsProduct` / `isAdultProduct` (`lib/sizing.js`) / `isCompatibleSizeCategory` /
`liveBlockReason` all pass when uncertain. A wrong block stops a paying shopper.
That includes a product verdict still in flight or lost to the network:
`productVerdictNow()` answers `null`, which reads as "no mismatch, letter ladder" (§2.12).
`DEFAULT_CATEGORY = "unknown"`, never `"tops"` — a guess indistinguishable from
a verdict outranks the room's own stronger classifier.

### 2.5b A confident STORED store chart decides the adult size; the kernel still gates
*Changed 2026-10-03 by owner decision — before that, a store chart could only break ties.*

`calculateSize()` has two stages. The **kernel** is height + weight, scored by
`coreHwPenalty()`, and it decides which rows are candidates at all,
`currentBodyCategory`/`currentSizeCategory` (and so the kids/adult go-live guard),
and the overflow ceiling behind "no size available". The **fine-tune** is the
`×0.5` chest/waist/legs pass that breaks a tie *between* rows the kernel admitted.

Store charts now act in two places, and **neither reaches the kernel**:

1. **The overlay (unchanged).** `applyStoreChartOverlay()` writes fine-tune columns
   and nothing else — it does not name `min/maxHeight` or `min/maxWeight`, and it may
   only *change* a band the base row already carries. Fed by the widget's PDP chart,
   else the stored chart.
2. **The decision (new).** `storeChartRecommendation()` lets the store's **stored**
   chart (`store_size_charts`, via `pickStoredSizeChart()`) *decide* the adult size
   when it is confident: matched by store, the garment's gender (else unisex, else
   unlabelled only if the store has no gendered chart), adult, garment type, and
   **≥ 2 sizes shared with the product's own list** (the list must be known). The
   shopper's typed chest/waist/outseam are used when present (±1.5 cm); otherwise
   chest/waist/hips are **estimated** from height + weight (+ the shopper's gender) by
   `estimateBodyMeasurements()` — `C = k·sqrt(weight/height)`, documented
   coefficients and ±4–6 cm error ranges in its comment. Each size is scored by the
   share of that range inside the store's band. It **abstains → today's logic** when
   the best size holds < 35 % or beats the runner-up by < 10 points, when nothing
   comparable exists (chest for tops; waist/hips for bottoms), when the garment's
   gender is unknown and the store has men's *and* women's charts, or when the answer
   is a letter on a numeric-pants route. The widget's PDP chart never decides: it
   carries no gender/age/type labels to match.

What must NOT move: the decision runs **after** `currentBodyCategory` /
`currentSizeCategory` are fixed and **after** the "fits neither chart" early return,
only when `currentSizeCategory === "adult"`, and it only ever returns a size the
product sells. So `isKidsProduct`/`isAdultProduct`, genuine-fit-or-no-match, the
blocked Continue and the overflow copy are exactly as before — a store chart picks
*which adult size*, it cannot admit a body the kernel refused or flip adult↔child.

Do not widen either path to the kernel "so the store's chart really counts". The
store's chart is evidence about **cloth**; ours is vetted evidence about **bodies**.
`test/size-chart-overlay.test.mjs` §1 and §6 assert this as absences (no
height/weight name in either function, decision placed after the guard);
`test/store-chart-recommendation.test.mjs` drives the real `calculateSize()` through
every decide/abstain case.

**Where it runs (2026-10-04, §2.27):** with the rest of the fit, server-side - `pickStoredSizeChart()`,
`storeChartRecommendation()` and `estimateBodyMeasurements()` are in `lib/sizing.js`, called from
`computeSizeVerdict()` at the same point main's `calculateSize()` called them; the shopper's gender is
`ev.gender`, the charts `ev.storedCharts` (now with `size_system`). Main's console lines come back to the
support view as `verdict.storeChartLog`. The tests above run the real room shell + the real module.

### 2.6 Extract markers are an interface
Several tests slice a block out of `app.js` by matching its **opening line as a
literal string**, taking the **first occurrence in the file**, and executing it
in a sandbox. Affected blocks: `setActiveItem`'s slot write
(`outfit-slot-isolation`), the presence gate (`body-presence-gate`),
`applyGarment` (`prompt-only-flip`, `side-profile`). `canonicalImageUrl` is one too
(`back-view-readiness`, `back-view-diagnostic` slice from that literal; `url-identity`
and `cdn-url-integrity` slice `server.js`/`scan-store.js` the same way). The OTP/identity
block is one as well: `otp-single-verification` slices `app.js` from
`const OTP_IN_FLIGHT = { send: false, verify: false };` to the `logSessionMeasurements`
JSDoc, and `server.js` from `const otpStore = new Map();`.
The fit's fine-tune tie-break is one too: `size-chart-overlay` slices **`lib/sizing.js`**
(server-side since 2026-09-26, §2.12) from
`const candidates = currentSizeCategory === "child" ? childFits : adultFits;` to
`// SNAP TO THE PRODUCT'S OWN LIST.` and runs that loop standalone, so it scores the real
penalty formula rather than a copy of it - the local names inside `computeSizeVerdict()`
are therefore an interface. The browser's Screen 1 sizing region is sliced by
`numeric-pants-sizing`, `adult-pants-sizing` and `kids-product-sizes` from
`const CHILD_SIZE_SCALE = [` (it was `const ZARA_SIZE_CHART` until the charts moved out) to
`function calculateSize()` or `\nfunction onMeasurementKeydown` (as are `kids-adult-size-guard`
and `size-mismatch-view` from `function resolvedGarmentAgeGroup(`, and `size-fit-pin`, whose §2
drives `sizeProductEvidence()` out of the same slice); `requestSizeVerdict()` sits deliberately
just AFTER that end marker, so each harness injects its own and runs the real `lib/sizing.js`
through it. `size-chart-overlay` also slices `lib/sizing.js` from
`const useNumericPantsChart = product.chart` to `const childFits =` to pin where the overlay
sits. `stored-size-chart` runs that same tie-break loop against `fineTunePickForDiagnostics()`
(main's Phase 0 mirror of it, in `lib/sizing.js` too) on a grid of bodies — change one, the
test tells you to change the other. The widget's `@pear-shared:size-token` BEGIN/END comments
and `scanner/size-chart-reader.src.js`'s `@pear-shared:size-chart-parser` ones are markers
(`sync-size-chart-parser.mjs` slices between them), as are `var SIZE_TOKEN_ALPHA_RE`,
`var LD_OUT_OF_STOCK_RE` and `function canonicalStoreHost(raw) {` in the widget
(`jsonld-sizes`, `store-size-chart-api`).
The shared prompt slice (from the `P` priority table to the full-look composite clause) is
sliced out of **`lib/prompts.js`** now (§2.13) by `image-first`, `plain-tee-fidelity`,
`model-agnostic`, `garment-category-prompt`, `summoning-tokens`, `body-presence-gate` and
`composite` — which read the engine first and `app.js` after it. `applyGarment` is sliced from
`app.js` up to the pointer comment `/* getAnatomicalAnchor() (restore seam`, `applyLook` up to
`/* buildLookPrompt() (returns lookAnchorPrompt()`, and `side-profile`/`angle-race` assemble
`REAR_POSE … angleClause()` from the engine plus `activeBackIsReal … compositeActiveFor` from
`app.js` (up to `/* angleClause() (dead relative to the wire`). Those pointer comments are
markers now — and `lib/prompts.js`'s header must never quote the slice's opening line.
`server.js`'s public-roots + static-hosting block is one too: `static-allowlist` slices it
from `/* ── Public roots` to `/* ── Start (local only` and mounts it on a bare express app
with only `app`/`express`/`path`/`fs`/`crypto`/`__dirname`/`process` in scope (§2.10).
`orient-link` slices `app.js` from `const ORIENT_KNOB_KEYS = [` to `/* ── end flight recorder ── */`
(the whole orientation link and the recorder, run on a fake clock and socket) plus
`function edgeApiUrl(route) {` to its closing brace - keep the recorder inside that span.
`live-timer` slices `app.js` from `const LIVE_TIMER_CHOICES` to `/* ── CODE VERIFIED (2026-09-29)`
(the self-timer, §2.18) and runs it on a fake clock - keep the block self-contained.
`pose-focus` slices `app.js` from `let _lastPoseTimestamp = 0;` to
`/* The loaded PoseLandmarker, as a memoized PROMISE` (the pose call and its focus window, §2.19).
`torso-twist` slices `app.js` from `const TWIST_SHOULDER_MAX` to `let _poseTwist = makeTwistState();`
(the torso-only turn rule, the yaw guard and the head-out-of-frame measurement, §2.20/§2.22/§2.39) and runs it
standalone - keep the block self-contained (`head-frame` takes `const HEAD_ROOM_OUT` to the same end). `back-prime` slices `let _primedBackGen = -1;` to `function armFirstFrameBilling(video, gen) {`
(the back sent before the reveal, §2.22). `return-side` takes the same torso-twist slice (for `torsoOrder()`,
§2.23) and pins the tick's `ord: typeof _poseOrd === …` line by text.
`reveal-settle` §8 slices the mock client from `async function mockRealtimeConnect(` to the
guarded `window.__pearMockDecart = …` line that follows it — that line's exact text (with its
`PEAR_DEBUG_BUILD` guard, §2.11) is its end marker.
The orientation decision (§2.14) is sliced out of **`lib/orient-engine.js`** now: `turn-yaw-window`
and `orientation-yaw-mirror` take `function makeTurnYawWindow(` to `/* Edge-on detection thresholds.`
(and `function orientPredictBackReason(` to the same end); `turn-hold` and `turn-yaw-window` append
the engine's `/* ── ONE WATCHER'S DECISION STATE` to `function armLine()` to the browser's
`function createOrientationWatcher()` … `\n/* Decode a garment URL into an ImageBitmap`;
`side-profile` and `prompt-reanchor` take `function step(s) {` to `function armLine()`, and
`side-profile` `function profileNext(score, autoProfile)` to `/** One tick`. On the browser side,
`prompt-reanchor` slices `async function maybeReanchorPrompt()` to
`\n\n  /* What only the browser measured`, `orient-engine` §4 the tick from
`  const timer = setInterval(async () => {` to `}, ORIENT_SAMPLE_MS);`, and `test/orient-replay.mjs`
(the harness `orient-engine` §1 replays) runs `const ORIENT_SAMPLE_MS` through the end of
`function createOrientationWatcher() {`. `pose-follow` slices `app.js` from `/* ── THE TICK WAITS FOR THE READING (2026-10-09)` to
`/* ── end THE TICK WAITS FOR THE READING ── */` (§2.40, run on a fake clock - keep the block self-contained). `full-look` slices `app.js` from `function lookHalfFor(item, angle) {`
to the `Camera + engine bootstrap` banner, from `const LOOK_BAND_TIMEOUT_MS = 3500;` to the `stitchLookBlob` JSDoc, and from
`/* ── THE GARMENTS YOU TRIED` to `/* ── end THE GARMENTS YOU TRIED ── */` (§2.42); `side-profile` slices `applyLook` from
`const canStitchLook = !!(topImg && bottomImg);`. `garment-box` slices `app.js` from `const REF_BAND_TIMEOUT_MS` to
`/** The rows to paint on an image` (the rear band request, run on a fake fetch). `garment-cache-age-group` slices
`server.js` from `async function garmentCacheQuery(imageUrl, columns) {` to
`/* Per-product view lookup` and `scanner/scan-store.js` from
`async function saveClassification(` to `/* ── Gemini classification` — keep the
garment_cache read/write helpers inside those spans.

- Do not introduce an identically-shaped statement **or a comment quoting the
  marker** above a marked block. Both steal the match.
- If you must move a marked block, update the matching `.test.mjs` in the same commit.
- A marked block must be **self-contained**. Adding a module-scope helper *above* the
  marker and calling it from inside is the same failure as moving the block: the
  sandbox never sees the helper and the extracted copy dies on a `ReferenceError`
  while the real file is fine. That is why `stripCdnTransformPath` is defined *inside*
  each canonicaliser rather than next to it.

### 2.7 Sandbox-safe globals
`applyGarment` and friends run standalone with no `window`. Every browser global
reference inside an extracted block must be `typeof`-guarded:

```js
const x = typeof window !== "undefined" && !!window.__pearDebugForceFullReupload;
if (typeof verifyGarmentAsset === "function") verifyGarmentAsset(payload, "applyGarment");
```

Also: never build a prompt with `const X = fitPrompt(...)` at module scope — a
load-time call makes `PROMPT_MAX_CHARS` a load-order dependency and turns
`angle-race` into a `ReferenceError` before the first assertion. Use a function.

### 2.8 TOCTOU: angle and reference must come from the same reading
`applyGarment()` freezes `angleAtStart` / `profileAtStart` before its awaits and
threads them into `imageOnlyPrompt(item, angle)` and `referenceImageFor()`.
Never re-read `effectiveAngle()` downstream — the watcher can flip mid-await and
the prompt and image will describe different orientations.

### 2.9 Never put a still frame over a live session
The shopper watches `#aiVideo` as a mirror. Three freezes shipped as "fixes" and were reported
as the bug ("the whole view freezes for 1-2s on every swap", v136 clips): the swap's input hold
(Decart gets no frames → its output repeats one frame), and the snapshot covers pinned over the
feed on turns and re-drapes. All are **off by default**, restorable only by URL
(`?swap_hold=1`, `?still_covers=1`). A Decart output stall is bridged by LIVE CONTINUITY - the
live camera cross-faded in over the silent output and back out - and the recorder blends the
same layer so the clip matches the screen. The recorder's timestamps were never the problem;
a frozen clip means frozen *content*. Never pause, gate or hold `#webcam`/`localStream`.

**The camera bridge is OFF by default since 2026-10-04 (the owner's call, §2.28):** "make Decart live the whole
measurement". A stall now holds the render's last frame (the `<video>`'s own behaviour - nothing is laid over it, so the
rule above stands); the layer still measures every stall (`out-stall`, `out-stats.stallMs`). `?live_camera=1` restores
the bridge for an A/B.

**This one is now checked automatically.** `npm run qa:visual` (§8) captures a burst of
consecutive frames through a turn and fails on `frozen-feed` (two identical frames) or
`white-flash` (a near-uniform bright frame — i.e. an overlay pinned over the feed). If you
are restoring `?swap_hold=1` / `?still_covers=1` for an A/B, expect those findings: they
are the gate correctly reporting what those flags do.

### 2.10 The server serves an allowlist, never the repo
`server.js` used to run `express.static(__dirname)`, which handed the repository to anyone
who asked: `/server.js`, `/CLAUDE.md`, `/package.json`, `/scanner/…`, `/test/…` and even
`/node_modules/…` answered 200. Public files now come only from `PUBLIC_DIRS`
(`fitting-room`, `widget`) and `PUBLIC_FILES` (`pear-logo.png`,
`favicon.ico`); everything else is a 404 by construction. If an
asset 404s, add its directory or file to those lists — never widen back to the root.
`test/static-allowlist.test.mjs` asserts the absence, the presence, and that `../` cannot
climb out of a public directory.

**There is no admin in this project.** The admin dashboard (`admin/`), `requireAdminAuth`,
`ADMIN_EMAILS`/`ADMIN_PASSWORDS`, every `/api/admin*` route, `/api/test-sheets` and the
GET/DELETE on `/api/sessions` were removed on 2026-09-26. The session log is ingest-only
(POST); the rows live in Supabase and are read there. `static-allowlist` §4.5/§4.6 assert
the absence, so re-adding an admin surface here is a deliberate act, not a drive-by.

### 2.11 Shoppers download the BUILD, not the source
Production serves `dist/` (`scripts/build.mjs`, run on Vercel by the `vercel-build` script):
minified, every comment and log line stripped, the mock harness and debug hooks folded
away, and the vendor SDK bundled same-origin as `rt.<hash>.js` instead of imported from a
CDN URL that names it. The source stays the source — tests, `trace:prompt` and `qa:visual`
run on the unbuilt files. Rules that keep the build honest:

- **Any new debug hook or mock seam is guarded** with the inline expression
  `(typeof PEAR_DEBUG_BUILD === "undefined" || PEAR_DEBUG_BUILD) && …` (never a module-scope
  const — §2.6/§2.7). The build defines it `false`, the branch folds away, and the mock
  block tree-shakes out. An unguarded `window.__pearDebugX = …` fails the build.
- **Shipped strings are vendor-neutral.** `console.error` messages, thrown errors and
  anything a shopper can see survive minification; write "render engine", not the vendor's
  name. Developer-only hints go behind the same guard. The build's `FORBIDDEN` list fails on
  comment blocks, vendor CDN URLs, `createDecartClient`, `DECART_API_KEY`, the mock and
  debug-hook registrations.
- **The `[PEAR]` console contract (§6) lives in the support view.** With
  `PEAR_DEBUG_TOKEN` set (≥16 chars), `/fitting-room/?pear_debug=<token>` serves the source
  room — every log line and `window.__pearDebug*` hook — through `/__src/<token>/<dir>/`.
  Each support mount is rooted at its own public directory: a repo-rooted one served
  `server.js` through `fitting-room/../` (static-allowlist §5.18).
- **A missing `dist/` degrades to source, loudly** (`[PEAR] ✖ dist/ is missing`) rather
  than taking the room down. If that line shows up in Vercel logs, the build did not run.
- After a change to anything the build touches, `npm run qa:visual:dist` drives the same
  360 against the minified room (build `--qa` keeps the mock so the agent can run it).
- **Every shipped file is cloaked and the engine is reached through our edge (§2.24)** - the render
  SDK and the pose library included; the build fails on any vendor, engine or model word in any file.
- **The bundled SDK must carry the dependency versions the CDN would.** rt.js is built from
  node_modules; the source room's CDN import resolves the SDK's own ranges to their newest
  release. The first bundle shipped livekit-client 2.19.1 where production (3a9b55d, CDN) ran
  2.22.3 - the one runtime difference found when the room was reported to work better on
  3a9b55d (2026-09-27). `package.json` pins them (`overrides["@decartai/sdk"]`) and the build
  refuses a node_modules that disagrees. Neither `qa:visual` nor the unit suite can see this:
  the mock replaces the SDK. The build also silences the SDK's and livekit's console loggers
  (they print the vendor's hosts) - see `SDK_ENTRY` and `connectRealtime()`.

### 2.12 The size fit is server-side
Since 2026-09-26 every size chart (FOX's bands and their derivations), `coreHwPenalty()`, the
store-chart decode/overlay and the fit itself live in `lib/sizing.js`, served by
`POST /api/size` - and so do the **product** rules that pick a chart (`isKidsProduct()`,
`isAdultProduct()`, `isPantsProduct()` and its tiers, `isAlphaSizeRun()`'s veto,
`pantsChartKindForSizes()`, the Hebrew/English pants vocabulary), moved the same day into
`productVerdict()`, and so does the storefront's own size-chart READER (which header is
chest or waist, word sizes, range/inch cells, clamps, monotonicity, which table wins —
`readStoreSizeChart()`): the widget only collects the page's tables and sends them raw
(`encodeRawSizeChart()`, 1,506 pages proven identical to the old in-widget reader, both
transports). An old widget's v1 string still decodes. `calculateSize()` in `app.js` is a shell: it sends the measurements and
the product's RAW evidence (`sizeProductEvidence()`: size list, title, age group, cached
category and size-run type, the item's type fields, and its own `isBottomsGarment()` verdict
as `item.bottoms` - true/false, or null for "no verdict"), and `applySizeVerdict()` paints the
answer in the old order. Garment-title classification (`classifyGarmentTitle`,
`categoryFromSizeRun`) and image selection stay in the browser.

- **The browser reads back only what it acts on:** `verdict.product` = `{chart, kidsOnly,
  adultOnly, adultNumericPants}` on EVERY status, including `"empty"` - a product-only request
  (`loadProductVerdict()`) is how the in-room ladder (`activeSizeLadder()`) and the kids/adult
  card (`hasSizeCategoryMismatch()`) learn about a garment swapped in after the last size. They
  read it synchronously through `productVerdictNow()`, which is `null` until it lands (§2.5);
  the late answer repaints the card by itself. `lowerBody` stays server-side.
- **The product move was proven the same way:** the old in-browser rules vs the new
  evidence → JSON → sanitiser → `productVerdict()` path over 1,092,000 product situations, zero
  differences, with four mutations each caught (kids ladder, the `bottoms` tri-state, EU-before-
  waist, the geresh fold); the 1,458,028-case fit grid re-ran identical. `size-fit-pin` §2 pins
  92,695 of those situations against a hash computed from the pre-move code.

- **Behaviour was proven identical**, not assumed: the old in-browser `calculateSize()` and
  the new shell + server were run over the same 1,458,028 cases (26 garment situations × the
  height/weight grid × the optional-measurement grid) and matched byte for byte; a 1cm edit to
  one band showed up in 18,182 of them. Re-run that comparison for any change to the fit.
- **Synchronous when it can be.** Missing/out-of-range input is answered locally; every verdict
  is memoised by its evidence, so re-runs on known inputs paint in the same tick. Only new
  evidence waits on the network - Continue is locked until it lands, and the newest call wins.
- **It never rejects, and a failure keeps the last answer.** A failed request paints
  `resultLabelServiceError`/`sizeResultServiceError` but leaves the size STATE alone, so
  `goLive()`'s re-check can never turn a network blip into a false block (§2.5).
- **`goLive()` awaits the re-check BEFORE claiming `busy`** (adult-pants-sizing §7: a recompute
  never holds billing state) and guards that one await with `goLiveResolvingSize`;
  `stream-continuity` asserts it is the only await ahead of the claim.
- **No chart may come back to the browser.** `scripts/build.mjs` fails if the room bundle
  carries a body-measurement band key (`minChest`, `maxHeight`, …). The visual harness runs the
  real `lib/sizing.js` for `/api/size` - it is shipped logic, not a stub target (§8.6).


### 2.13 The prompt engine is server-side
Since 2026-09-26 every prompt word — the category/back/plain-tee anchors, the closure lock, the
identity/colour/print sentence, the fit ladder, `fitPrompt()`'s priorities and budget, and the
whole restore seam (`DENSE`, the composite contract, side-profile/lateral-seam clauses) — lives
in `lib/prompts.js`, moved verbatim, behind `POST /api/prompt`. RULE 0 applies there now.

- **What the browser sends:** `promptFactsOf(item)` — plain fields only (`name`, `title`,
  `type`, `category`, `subType`, `garmentType`, `colorHex`, `textOcr`, `fabric`,
  `backIsPlain`, `_backLooksPrinted`, `custom`) plus its own `isBottomsGarment()` verdict as
  `__bottoms` — and the angle, the frozen pose (`inProfile`) and `getSizeDelta()`. A field a
  builder starts reading must be added to BOTH lists (`prompt-engine` §3 asserts they match).
- **`isBottomsGarment()` has two copies** — the browser's (sizing, go-live and the presence gate
  read it synchronously) and the server's, which honours the browser's verdict first and only
  runs its own body for callers that send none. `prompt-engine` §2 asserts identical bodies.
- **Behaviour was proven identical:** 351,779 prompts from the old in-browser engine vs the new
  browser→server path matched byte for byte (a dropped field changed 87,885 of them), and
  `trace:prompt --json` is identical. `prompt-engine` §1 pins ~162k of them to a hash computed
  from the pre-move engine.
- **Dispatch discipline is unchanged:** `applyGarment()` requests its prompt right after freezing
  `angleAtStart`/`profileAtStart` and before the first await (§2.8), in parallel with the
  reference resolve; the session start prefetches the other angle/pose variants so a turn never
  waits on the network. Prompts are memoised per request for the session.
- **Since 2026-11-02 it does not even receive it:** `/prompt` answers a token the edge expands (§7.21).
- **The browser carries no wording:** `scripts/build.mjs` fails on engine phrases in the room
  bundle; `prompt-engine` §5 asserts the absence over `app.js`. The pre-commit hook traces
  `lib/prompts.js` (falling back to HEAD's `app.js` only for the commit that moved it).

### 2.14 The orientation decision is server-side
Since 2026-09-26 the half of Layer C that DECIDES — the vote streaks, `makeTurnYawWindow`,
`orientFlipDecision`, the early-turn handshake, `orientPredictBack`, when the turn hold rises and
falls, `orientTurnMark`, the profile ladder (`profileNext`), which swap goes out and when, and every
`ORIENT_*` threshold and `?early_turn=`/`?pose_pass=`… knob — lives in `lib/orient-engine.js`, moved
verbatim. In production it runs in a Cloudflare Worker (`cloudflare/orient/`) over one WebSocket per
page (`lib/orient-protocol.js`); locally `server.js` and the visual harness serve the same protocol
at `/orient` (`lib/orient-server.js`). The browser MEASURES (`classify()`, the pose loop, MediaPipe,
skin/face) and EXECUTES (`maybeSwap`, the hold, `turnMark`, the profile/re-anchor dispatch).

- **The contract:** `createOrientEngine(knobs, {debug}) → step(sample) → actions`. The sample is
  plain measurements (`t, vote, faceSeen, poseVoted, profileScore, yawAbs, yawAt, lostAt, lock,
  profile, dualView`, and since 2026-10-01 `ord, ordAt` - §2.23); the actions run IN ORDER in the tick exactly where the old code ran them,
  `swap` last and awaited. **Time comes from the browser's sample**, never the server's clock, so a
  decision is independent of network latency — that is what made it provable.
- **Behaviour was proven identical:** 4,116 scripted sessions (turn trajectories × speeds × dropouts
  × noise × every knob combination) replayed through the old in-browser watcher and the new
  browser→engine path produced the same action sequence byte for byte (239,223 events); four
  mutated thresholds were each caught (a 1° early-turn change moved 185 sessions). `orient-engine` §1 pins 504 of them to a hash computed from
  the pre-move code.
- **Latency, measured (6,174 sessions, the harness's random busy-wire off so only the link moves):**
  at 10 and 50 ms every decision lands on the same sample, shifted by the latency alone — 6
  sessions differ, each a reply still in flight when the session ended. At 200 ms the round trip
  plus the measurement overruns the 250 ms tick, `sampling` skips every other sample, and later
  swaps change in 122 sessions (34 more, 88 fewer; the first back view never moves). Tel Aviv
  measured ~7 ms. With the busy-wire noise ON, even 50 ms reshuffles ~100 sessions each way (back lost 47 / gained 52) —
  that is the harness keying its randomness on execution time, not the link; compare outcomes,
  not byte logs, when you re-measure.
- **The fallback is the front view, never a local copy.** If the link is down, dead (§2.16) or
  unset, a tick decides nothing: no swap, the lock stays PENDING, the front renders —
  the same safe path as a product with no back photo. Only `maybeReanchorPrompt()` keeps its
  cadence. One `[PEAR] AI Auto - the orientation link is unavailable …` warning says so. Do not
  "fix" an outage by putting a copy of the decision back in the browser: that is the thing this
  section exists to keep out.
- **Where the room connects:** `PEAR_ORIENT_URL` (a `wss://` URL, injected by `scripts/build.mjs`,
  set in Vercel) or, when empty, the page's own origin at `/orient` — which Vercel cannot serve, so
  a production build without it warns. The link opens at `enterRoom()` (`orientLinkKeepAlive()`),
  not at go-live, and is proven alive before every go-live (§2.16).
- **Knobs travel as data.** The browser forwards only `ORIENT_KNOB_KEYS` from its URL at channel
  open; the engine sanitises them (`sanitizeOrientKnobs`) and every sample (`sanitizeOrientSample`).
  The protocol is bounded (16 channels, 16 KB per message) because the body is shopper-controlled.
- **Debug is gated.** The engine's per-tick trace prints every threshold, so a channel gets it only
  when `allowDebug(dk)` passes — in the Worker, `dk` must equal `PEAR_DEBUG_TOKEN` (the support
  view's `?pear_debug=` token, §2.11); the local server always allows it.
- **The Worker fails closed** (`cloudflare/orient/`, deploy steps in its README): `/orient` only,
  an Origin allowlist (`ALLOWED_ORIGINS`; empty refuses everyone, `*` is one `[a-z0-9-]` run), a
  per-connection message rate cap, no `workers.dev` hostname and no logs. The Origin gate is a
  fence, not a lock — a scripted client can forge it and use the engine as an oracle; what it
  never gets is the thresholds. It was checked against `wrangler dev` byte for byte (33,122 steps)
  and drove the minified room through the visual gate. **A change to `lib/orient-engine.js` needs
  a `wrangler deploy` too**, or production keeps deciding with the old engine. Since 2026-09-27 it
  also answers POST `/size` and `/prompt` (§2.15) - so a change to `lib/sizing.js` or
  `lib/prompts.js` needs the same redeploy, or the edge and the origin answer differently.
- **The browser carries no decision:** `scripts/build.mjs` fails on the engine's reason codes in
  the room bundle (it fired on the pre-move room); `orient-engine` §4 asserts the thresholds and
  decision functions are absent from `app.js`. The action names and knob keys ARE in the room —
  they are the protocol.
- **A decision is never lost between the engine and the wire (§2.16).**

### 2.15 The room must not wait where main did not
Reported 2026-09-27: "the whole interface is laggy… main is excellent - it should be the same
version, only with the code hidden." Measured against origin/main on the same machine
(scratch perf harness: the real room, the render engine mocked, real CDNs), and fixed at the cause:

- **A second pose model on the GPU** (the reference crop, 479cdfd - reverted): go-live 12.8s vs
  4.0s, GPU work 34.6s vs 12.6s. It fixed a real bug (a model-worn store photo's jeans/back bled into
  the render) but main has that bug too; if it comes back, the garment box must come from the server
  (e.g. the classifier that already sees every photo), never from a second MediaPipe in the browser.
  **It came back on 2026-10-08 that way, as a MASK on the rear photo only (§2.38).**
- **Server round trips on the critical path**: every /api/size and /api/prompt went to Vercel iad1
  (~350ms from Israel, 620ms cold) where the in-browser original took 0ms - Continue locked for two
  (+~720ms), go-live waited on two (+~750ms). The Worker behind the orientation link answers POST
  `/size` and `/prompt` from the SAME modules (`handleApi`, `orient-engine` §6) at ~10-20ms;
  `postPearApi()` asks it first and falls back to `/api/<route>` on anything but a 200, backing off
  for `EDGE_API_RETRY_MS`. `prewarmOrientationAssets()` prefetches the four wire prompts, so go-live
  reads the memo. Measured after: room entry 1.11s, live 4.18s - main's 1.05s / 4.0s.
- ~~The recorder drew only on a presented frame~~ - **reverted 2026-09-28** (§2.17): `startRecording()`
  is main's again, byte for byte.
- The Worker change needs a `wrangler deploy`; until then the room falls back to the origin and is
  exactly as slow as before, never broken. `room-latency` pins both.

### 2.16 A decision the engine made reaches the room - and a TEST session records why
Reported 2026-09-27, a first measurement read frame by frame: no back print through the whole back
view, then the rear reference landing as the shopper faced front again; a second one showed the
print arriving late. The engine's early turn fires ONCE per turn (~40°) and resets the vote
streaks, so any path that loses that one "send BACK" leaves the FRONT on a turned-away body until a
back-of-head vote at ~150°+. On main the decision was a function call and could not go missing;
over a socket it could. The link is what closes that:

- **The link watchdog proves the link, it does not race the reply.** A step that missed its timer
  (800 ms, on a busy main thread) was DROPPED while the engine had already acted on it. Now a slow
  reply (`ORIENT_LINK_STEP_TIMEOUT_MS`, 1200) triggers a ping; only a link that cannot answer is
  dropped (`orientLinkDrop()`: pending steps resolve null, every channel re-opens on the next socket
  with a fresh engine that starts from the room's real lock, no retry back-off);
  `ORIENT_LINK_STEP_HARD_MS` (4000) caps it. The room also pings every `ORIENT_LINK_PING_MS` while it
  is open (`orientLinkKeepAlive()`) and checks the link at go-live (`orientLinkEnsureFresh()`), so a
  socket that died quietly is replaced before a turn needs it. The ping is `{k:"ping",q}` →
  `{k:"pong",q}` in `lib/orient-protocol.js` - **the Worker must be deployed with it BEFORE a room
  that pings ships**, or the room reads a healthy link as dead. `orient-link` §1-§3.
- ~~`maybeSwap()` waits out a busy `applying`~~ - **reverted 2026-09-28** (§2.17). It changed WHEN
  swaps land (2,737 of 4,116 replayed sessions) and was reported as worse than main on a real body.
  `maybeSwap()` drops on `applying` exactly as main does; `orient-engine` §1 is back on main's pin.
- **The FLIGHT RECORDER** (`fitting-room/app.js`, after the orientation link). A TEST session -
  store key `TEST` (the preview script's `data-pear-key="TEST"`) or `?pear_trace=1` - keeps every
  orientation tick (the sample, the engine's reply, its round trip), every swap from `swap-req` to
  `swap-render` or the reason it was dropped, pose/re-anchor applies with their duration, output
  stalls (`out-stall`/`out-resume`/`out-stats`) and link events, and posts it once when the session
  ends to the Worker's `POST /trace` (KV binding `TRACES`, 7 days). Read it back with
  `cd cloudflare/orient && npx wrangler kv key list --binding TRACES --remote` and
  `... kv key get <key> --binding TRACES --remote`. A shopper's session records nothing and sends
  nothing; the record holds numbers, decisions and timings only. In the source room
  `window.__pearDebugTrace()` returns it, and `PEAR_VISUAL_TRACE=1 npm run test:visual` saves the
  harness's as `test-results/visual/flight.json`. `orient-link` §4, `orient-engine` §6.

### 2.17 The branch behaves as main, one to one - only the code is hidden (2026-09-28)
Reported after the rule changes of 2026-09-27: "I measured again - the same result, it works
very badly… copy exactly how main works, one to one, and only keep the code hiding." Every
BEHAVIOURAL change made after the verbatim moves was reverted:

| Reverted | What it had changed |
|---|---|
| `5835270`, `99387d2`, `43ef549` | engine rules: side-view send scheduling, return default 50 → 0, FRONT-only return |
| `8d27676`, `5835270` (prompts) | the back anchors' lower-body lock; the plain-tee anchor wording |
| `126650a` | the render-lag probe (per-frame grids over the input and output) |
| `eafe242` (part) | `maybeSwap()`'s wait on a busy `applying` |
| `744de6d` (part) | the recorder's frame gating |
| `05d1e99` | LIVE CONTINUITY drawn from the throttle's clone instead of `#webcam` |

What stays is hiding and its plumbing: the server-side engines (§2.12-§2.14), the minified build
(§2.11), the edge API and prompt prefetch (§2.15), the link watchdog (§2.16) and the TEST-session
recorder (passive: it records, it decides nothing).

**Proven, not assumed:** `lib/orient-engine.js` is the 854d629 verbatim move again and
`orient-engine` §1 replays 504 sessions to main's pre-move hash (`4b2ead79…`); `lib/prompts.js` is the
897ab44 move and `prompt-engine` pins main's hash (`221a5b58…`); `trace:prompt --json` is byte
identical to a run on `3a9b55d`; `startRecording()` and the continuity layer are main's text.

**Before changing behaviour here again**: the fix goes to main's code FIRST, measured on a real body
against main, and only then through the move. A rule tuned on this branch alone is what this
section undoes.

**Changes tried on top of main on 2026-09-28 - ALL REVERTED 2026-09-29** ("take main and copy it
one to one, keep only the hiding"). Recorded so they are not re-tried blind:
- **`LIVE_INFERENCE_FPS` 10 -> 20.** The output did double (TEST records: 12-19 fps out against ~10),
  but the uplink could not carry it. A record with the media connection's stats read the camera at
  1.1-1.4 Mbps against a 1.2-1.45 Mbps send estimate, the browser's send queue growing from 2.5s to
  57s of cumulative packet delay across the turn, and the output falling to 8-12 fps. The reference
  images ride the same uplink on the engine's signalling socket: at 20 fps two of five back
  references were acknowledged 1.35s and 2.9s late (130-500ms in twelve sessions at 10), so the back
  landed as the shopper was already facing front again - "the back on the front", "lots of delay".
  Raising it again needs a way to keep the uplink clear for a reference upload - measured first.
- **The back tops anchors' "shirt" -> "top" and "back contour/volume" -> "body contour/volume".**
  Each answered one real frame-by-frame failure (an open button-up at the side view; a chest left
  bare), but the sessions they were judged in ran at 20 fps as well, so neither was ever measured on
  main's transport. `lib/prompts.js` is main's move again and `prompt-engine` main's pin.
- **A TEST record sampling the media connection every 500ms** (`rtc`). It found the above; it is
  recurring work main does not do, so it went too. The record's other events are passive and stay.
Not changed on this branch, and why: the reveal wait (~5s from connect - recorded fixes in
`config.js`); uploading references in advance (`client.files`, swap by id) - it would land every
swap earlier on the body.

---

### 2.18 The camera guide and the self-timer - ZERO IS THE FITTING
Added 2026-09-29 ("if the camera doesn't see the whole body the result isn't the best"), reworked the
same day after two 10s sessions ("it started before the timer ended", "a second or two of loading
after zero"). `#camGuide` sits between `#startCamBtn` and the camera once per room load (three steps,
the full-body one first; no "turn slowly"). The self-timer (`#timerBtn`, beside the flip-camera button,
preview only; off / 3 / 5 / 10s on a glass slider you tap or drag - `setupGenderSwitch`'s physics)
opens the measurement EXACTLY at zero, never before it and with no loading screen after it:
- **One hold per session.** `onRemoteStream()` can fire more than once and each call arms its own
  `armFirstFrameBilling()`; main never minded (the second fire finds `billingStarted`), but a held
  reveal leaves it false. That is how the first cut revealed at 7.6s of 10. `revealAfterCountdown()`
  ignores a second fire for a gen already held (`plan.heldGen`) and the plan lives until the reveal.
- **Main's presence gate still runs under a timer** - the engine must first see the whole body. It
  was skipped for one day so the session could connect at the press, and a session opened while the
  shopper was still walking back had no legs in frame: the render invented long trousers and shoes
  and kept them until the next reference write. `liveTimerConnected()` (right after `waitConnected`)
  times zero to the render expected `LIVE_TIMER_READY_AFTER_CONNECT_MS` later (5.1-5.4s measured,
  5.7 used); a connect that comes late spreads the countdown's last numbers instead.
- **10s ("during")**: numbers from the press; a render verified before zero waits for it; a slow
  connect spreads the remaining numbers to the expected render (never back up, never skipped).
  **3s / 5s ("prep")**: "get ready" until the connect, then a full N..1 placed so zero lands on the
  expected render. A render not yet verified at zero (never measured) keeps the stage in a short
  "starting" state - never the loading overlay.
Nothing else moves: preload, connect, every reveal gate, what is sent and the orientation run as with
the timer off; the billed 5s window, recorder and kill-clock start at the reveal. The engine generates
during a hold (~0.3-2.5s). `live-timer` pins it on a fake clock - including the reported double fire
(the old consume-on-first-fire code fails it in three places). The visual agent clicks through the
guide as a shopper would. **The pose model's first inference is paid in preview**
(`warmPoseInference()`, after the camera opens, and at a timer's go-live as a backstop; never once
the fitting shows): while the timer skipped the presence gate, the first inference landed on the
fitting's first second - a ~1.9s main-thread block, the render starved, LIVE CONTINUITY on the raw
camera for the rest of the window (reported 2026-09-29). With the gate back it would stall the
countdown's numbers instead, so it stays in preview - **and since 2026-09-30 only when a timer is set**
(camera open with a timer, or a timer set while the preview is open): with the timer off the go-live is
main's to the millisecond (§2.21). `live-timer` §9. **The "verified" moment** (`#otpSuccess`, `celebrateOtpVerified()`): a
pear-green check across the screen when the emailed code is accepted - fire-and-forget,
pointer-transparent, typeof-guarded inside the OTP block (`otp-single-verification` runs it
standalone), never awaited, so the flow is not held for it.

### 2.19 The pose model sees a far-back shopper in any light (2026-09-29)
Reported with a clip in a living room with a bright window behind the shopper: "it has to work
whatever the lighting - it keeps changing the shape of the shirt". The flight record: the pose model
found NO body in 24s (no yaw, no shoulder order), so the presence gate held the fitting 9s past the
timer's zero, and the 96px skin heuristic - which cannot read a small backlit head - claimed a
PROFILE for 4s (the side-view prompt on a shopper facing the lens) and then a BACK while they faced
front. Replayed through the model on the clip (tasks-vision 0.10.14, VIDEO, 512×288): it was never
the light - a full-length figure in a wide 16:9 frame is ~55px tall once the detector shrinks it to
224px; a square window around the shopper finds them (41 of 47 frames vs 15, none of the first 32).
- **`detectPoseFrame()`'s POSE FOCUS WINDOW:** after `POSE_FOCUS_AFTER_MISSES` (2) empty whole-frame
  inferences, a square the frame's height (centre, then either side), following the hips; landmarks
  mapped back to whole-frame coordinates (y untouched, x and image z scaled, worldLandmarks untouched);
  `POSE_FOCUS_LOSE_MISSES` (3) empty windows hand back. Still one inference per call. While the whole
  frame finds the body nothing changes (replayed on four good-light sessions: the window never opens).
- **`POSE_MODEL_URL` is main's LITE model (2026-09-30).** The full model was tried for the backlit
  session (with the window, lite read that shopper's shoulders mirrored for the first second; full
  read FRONT, the turn, BACK) on a claim that good light was identical. Measured through the whole
  room against main (§2.21's A/B, 24 sessions on the user's own 360s) it was not: on one clip the back
  went out ~300ms earlier every run, on another the front came back ~250ms later, and on a third it
  flashed the back for ~0.5s before the shopper had turned; main never did. The full turn is main's,
  so the model is too; the window is the lighting fix.
- `pose-focus` pins it (a window whose x is not mapped back fails 4 checks). The engine, the prompts,
  the reference and the render input are untouched. The skin heuristic is still what votes when the
  pose abstains (edge-on) - main's.

---

### 2.20 The torso-only turn - "the back, with my legs where they are" (2026-09-30)
Asked for with the rebuild: "it recognises the turn well when I turn my whole body - I want it to
recognise it when only my back turns and my legs stay in place". Main reads a turn from the shoulder
ORDER (it votes only past ±0.25 of torso height) and the shoulder-line |yaw| from the pose model's WORLD
landmarks (the early turn at 40). On a torso turned over planted legs both go quiet: the shoulders
overlap in the image, so the order abstains, and the world depth - compressed by BlazePose and kept
coherent with legs that face the lens - stays under 40, so nothing fires and the lock stays FRONT.
- **What tells them apart, measured:** thirteen recorded full 360s, every frame through the room's lite
  model - a whole-body turn narrows the shoulders and the hips TOGETHER in the image (wherever the
  shoulders were down to 20% of their square-on width, the hips were at 31% or less), while a torso
  turned over planted legs narrows the shoulders and leaves the hips wide.
- **The rule (`app.js`, THE TORSO-ONLY TURN, measurement only):** the shopper's square-on widths and
  torso height are learned from readings the shoulder order already calls a side; shoulders at or under
  `TWIST_SHOULDER_MAX` (0.2) of theirs while the hips keep `TWIST_HIP_MIN` (0.7), on a torso of its usual
  height, `TWIST_READINGS` (2) in a row. While it holds the pose vote says BACK where the order abstains
  (on the FaceDetector path only where no face was found) and the published |yaw| is acos(shoulder
  ratio) when larger than the world one. **`lib/orient-engine.js` was not touched** - main's rules decide
  on those readings, so no Worker deploy is needed for it. `?twist=0` is main's measurement; a TEST
  record logs every on/off (`twist`) with the two ratios.
- **Pinned by `torso-twist`:** the rule on literals; the twelve cleanly tracked recordings
  (`test/torso-twist-poses.json`, 698 readings) fire it 0 times and a loosened rule does fire on them;
  through the real engine a scripted torso-only turn sends BACK during the hold and FRONT after the
  release, and `?twist=0` sends nothing (the report). The live room on four of the 360s logged no
  activation, and §2.21's A/B keeps main's swap timing.
- **Not yet measured on a real torso-only turn** - no recording of one existed. The first TEST sessions
  of one are the check: their `twist` events and `shR`/`hipR` say whether a real twist reaches the bars.

### 2.21 This branch is main (bd766b2) + the hiding, rebuilt 2026-09-30 - and how that was proven
"Take the version on main now, give it all the code hiding, and make sure it works exactly the same;
then add the display improvements, make sure the interface isn't laggy, improve the detection."
`hide/main-v2` was cut from origin/main (bd766b2, the store size guides - which the old hiding branch
never had) and 1cb8c2d (the hiding at "main one to one again", §2.17) merged in; the display
improvements came from the approved f275ab4 WITHOUT its prompt edits; nothing of the solo experiment.
- **bd766b2's stored-chart pick, aliases, overlay token map and Phase 0 comparison moved into
  `lib/sizing.js`** with the rest of the fit; the browser fetches `/api/store-size-chart` as main does and
  forwards the adult charts raw. The Phase 0 summary describes our bands, so it goes to the support view
  only. The scanner's DOM reader left the widget with the rest of the reader:
  `scanner/size-chart-reader.src.js` (SHARED_BLOCK_HASH unchanged). Proven: main's in-browser
  calculateSize() vs the new path over 113,491 cases incl. 20 stored-guide situations - 0 differences in
  outcome and in main's 2,662 Phase 0 log lines; three mutations caught.
- **Found in a line-by-line read of every browser line the hiding added:** the render client was created
  with `telemetry:false`, which in SDK 0.1.5 also switched off its stats loop. Created as main does now
  (only the console logger silenced); the build refuses `telemetry:!1`.
- **The whole-room A/B** (scratch harness, re-runnable): main's worktree vs this branch's MINIFIED build,
  the user's own recorded 360s as the camera (a getUserMedia swap - a sensor), the real pose model, a
  fake render SDK served to both at the network layer that records every connect option, dispatch
  (prompt + image hashes, time in the clip), input frame and long task. Base: identical wire (model,
  options, prompts, images, 10fps), swap timings within main's own run-to-run spread (the pose loop and
  the orientation tick are two timers whose phase is random per run - proven by shifting it), connect
  and reveal the same. With the pose warm-up paid in preview for everyone, connect was 793ms vs 1186
  and the reveal ~0.5s sooner - but that moved the pose readings' phase against a turn, and on one clip
  a 30-degree look (a documented cost of main's 40-degree early turn) swapped and withdrew at some
  phases where main never did (4 of ~26 runs vs 0 of 11; 0 of 6 with the warm-up off). So the warm-up
  runs ONLY under a self-timer (the countdown must not stall on it): with the timer off, go-live is
  main's to the millisecond, its ~430ms first inference under the loading overlay as on main.
- **The full pose model was measured the same way and taken out** (§2.19): it changed full-turn timing.
- **prompts:** `trace:prompt --json` byte-identical to main's; `prompt-engine` on main's pin.

### 2.22 The back is sent before the reveal; a depth spike is not a turn (2026-10-01)
The first measurement of `hide/main-v2` (a clip + its TEST record): the back view came out plain and
the print arrived as the shopper faced front again. The record: the early turn fired at 1.29s on a
|yaw| of 41 while the shopper still faced the lens (14 -> 41 in two readings, the shoulder order still
voting FRONT, a dim room), and the BACK reference was acknowledged **2,058ms** after it was sent - the
tick awaits that acknowledgement (main's `await maybeSwap`), so nothing was decided for 2.5s.
- **The render engine is slow on an image the session has not sent, not on the upload.** Every TEST
  record (64 swaps): a FRONT swap - the image already sent at connect - 130-250ms almost always; the
  BACK's first send 400-900ms typically and 1.3-2.9s about one session in seven; the one session that
  sent the back twice, 912ms then 141ms. A pre-uploaded file reference (`client.files`, measured in one
  real session within the 15 credits the user allowed) took 1,242ms on first use - uploading ahead buys
  nothing. **`primeBackReference()`**: the cold-start re-assert (a hidden re-send inside the reveal hold,
  main's) sends the BACK first, once per session, byte for byte what the turn will send, then the
  front as before; the settle hold waits on the front, so the shopper first sees the front, settled. The
  cost is the back's first acknowledgement on the loading screen instead of on the turn. AI Auto with a
  real back only; `?prime_back=0` is main's hold; TEST records carry `prime-sent`/`prime-acked`.
  `back-prime`; `composite` counts it as the 7th send site (prompt from `wirePrompt`, clamped). **Moved to the
  connect on 2026-10-04 (§2.25)** - the reveal hold's re-assert is main's again.
- **THE YAW GUARD** (`torsoYawGuard()`, in the torso-only block): the published |yaw| is capped at the
  IMAGE angle of the shoulders (acos of their width over the learned square-on width) + 20. On the
  twelve recorded 360s it changes no turn's first 40-degree crossing and, through main's real engine,
  no clip's swap sequence (`torso-twist` §5.1b); the reported spike reads < 40 and fires nothing
  (§5.10; without the guard it fires - §5.9). The square-on width is learned in the PRESENCE GATE too
  (`awaitBodyPresence`), since the live pose loop only starts at the reveal - that session's spike came
  four readings in. `?yaw_guard=0` is main's measurement; TEST records carry `yaw-guard`, and every tick
  now records `sep` and `shR`.
- **The render token names the page's own origin** (`ownPageOrigin()`, server.js; `token-origin`): a new
  preview failed with "Origin not allowed" - the token was scoped to `DECART_ALLOWED_ORIGINS` alone.
- **The edge answers with the room's own engines or not at all** (`lib/api-version.js`, `api-version`):
  the deployed Worker had still been answering "top" where main's engine says "shirt".
- Found in the same record and left as main's: the first seconds rendered the garment's text without
  its graphic until a re-send completed it - the render engine's convergence, not a dispatch.

### 2.23 The return goes out when the chest comes round (2026-10-01)
"Everything works well except the back disappears too fast - it keeps happening, fix it once and for all."
The clip, frame by frame: the back print from ~2.47s to 3.304s, plain at 3.338s with the back still three-quarters
to the lens (~210 degrees). The TEST record: FRONT went out on main's EARLY RETURN - |yaw| 59 rising on the back
leg (shoulders at 51% of square-on, ~240 degrees: a real reading). A swap lands on about the body angle it was sent
at (here ~28 degrees before it; the outbound BACK sent ~88 landed ~72), so a 50-degree return lands the front
40-60 degrees before the side view on a body still showing its back: a FRONT reference there renders a plain back.
Main does exactly this; how early depends on how much the pose model compresses that shopper's depth.
- **THE CHEST COMES ROUND (`lib/orient-engine.js`, `makeEarlyTurnTrigger`'s `sideOrder`):** on the BACK leg, FRONT
  goes out on the first new reading of the shoulder ORDER at or past `ORIENT_RETURN_SIDE` (0.2) on the FRONT side,
  after the torso was seen turning toward the side since the trigger armed (an order in the side band, |yaw| 40+,
  or a torso loss) - the last condition is what keeps a mirrored skeleton on a back-facing body from firing it. The
  |yaw| fast/slow/loss paths stand down on that leg. The outbound leg is main's, untouched.
- **The same order gates PREDICTIVE BACK:** a fresh order on the FRONT side (the chest round to the lens) never
  predicts BACK - the |yaw| descent toward the lens after a return is what that path reads as a pass to the back.
  Seen in the engine replay at the per-frame reading rate (BACK onto the chest after most returns, main's rules);
  not seen in the whole room at its ~240ms reading rate (0 of 20 main runs) - stated, not claimed as a fix.
- **The measurement (`app.js`, `torsoOrder()` in the torso-twist block):** the signed image shoulder width over
  the shopper's learned square-on width (+1 facing the lens, -1 away, 0 the side); null until the baseline is
  learned and on a degenerate torso; published from the twist state's inference as `_poseOrd`/`_poseOrdAt`, sent
  as `ord`/`ordAt`, bounded by `sanitizeOrientSample`. The TEST record logs `o`/`oa` per tick.
- **Compatible both ways:** a room that sends no order (older build, no baseline yet) and `?return_side=0` are
  main's return exactly (`return-side` §1.3/§1.4/§4.1); an old Worker ignores the field. `orient-engine` §1 (main's
  replay hash) is unchanged. **It needs a `wrangler deploy`** (the engine runs in the Worker), deployed before the
  room that sends `ord`.
- **Measured:** `return-side` §4 - 13 recorded 360s x 4 tick phases through the real measurement and engine: the
  front lands median 238 degrees under main's rule, 287 with the chest (the outbound BACK on the same tick, no 360
  swapping more). The whole-room A/B (the minified room, 10 of the user's 360s x 2 phases, landing read as the
  clip's body angle 380ms before the dispatch - the room reads the pose every ~240ms, ~150-200ms old at the tick,
  calibrated on the reported session): main median 229 [148..271], the chest 280 [227..309]; outbound 56 vs 58;
  swaps per run 3.1 -> 2.5. The few under 255 are the pose model's own snaps (the order jumping 40-60 degrees between
  two readings). Higher bars (0.3/0.4) moved the landing toward a chest facing the lens; 0.1 barely differs.
- **Not measured live yet:** the first TEST sessions with it are the check - `o` per tick and where the FRONT went out.

### 2.24 Nothing the page loads names an AI we use - the engine behind our edge (2026-10-03)
"Nobody should be able to see anything in the code related to Decart or any AI we use - put it on Cloudflare."
Audited first: the room bundle carried the model id and the pose library's CDN/model URLs; the SDK bundle (shipped
as-is) carried the engine's hosts, telemetry URL, user agent and every media-library name; the page opened the
engine's signalling socket and media server by name and posted telemetry to the engine's host; the token route
returned the engine's raw key format and model id; `/api/health` named the engine; two classifier answers named
the classifier.
- **The cloak (`scripts/cloak.mjs`, `cloak` test):** every syntax position a vendor word can occupy in a
  third-party bundle (string, template, regex, member name, object/pattern/class key) becomes a runtime-decoded
  expression with the same value - deterministic per build input, so hashed names stay cached. Words that
  travel on the wire are RENAMED to the room's dialect instead (`RT_WORDS`), and the edge translates them back.
  A free identifier it cannot rewrite fails the build. `VENDOR_WORDS` is the list; the build refuses any match
  in ANY shipped file (GSAP/three on a CDN in the merchant guide are fine - an AI package is caught by name).
- **The engine behind our edge (`lib/rt-proxy.js` pure, `cloudflare/orient/src/rt.js` the Worker, `rt-proxy`
  test):** `wss://<edge>/v/s?api_key=<sealed ticket>&model=v` is relayed to the engine with the real key, model
  (`RT_MODEL`), query words and user agent; the engine's room info comes back with the media URL and token
  SEALED behind `/k/<sealed>`, which relays the media signalling (WebSocket + its HTTP checks) to the real host;
  `/m` forwards the SDK's telemetry. A refused upstream is closed with its reason (the SDK stops retrying a
  permanent failure). The media itself (WebRTC) is not relayed - only signalling - so the video path and its
  latency are as before. Engine hosts and the model id are Worker vars (`wrangler.jsonc`), never shipped.
- **The ticket (`sealTicket`/`openTicket`):** the token route (`server.js` mintToken) answers `{t, exp}` - the
  engine's key sealed (XOR + check byte, base64url); only the edge opens it. Obfuscation of a name, not a new
  credential: a ticket is exactly as usable through our edge as the key was directly.
- **The pose library:** bundled same-origin and cloaked (`pv.<hash>.js`, loaders `pl/pn.<hash>.js`); its
  runtime (.wasm, ~9 MB) and model (~6 MB) - binaries that carry the library's name hundreds of times and
  exceed the Vercel function's ~4.5 MB response - are served from the edge's static assets XOR-scrambled under
  content-hash names (`scripts/build-edge-assets.mjs`, manifest `lib/edge-assets.json`) and unscrambled in memory
  by `loadPoseLandmarker()`. The build refuses a node_modules whose runtime the manifest does not describe.
- **Server answers:** `/api/health` says only `ok` (details for the support token); the token route's errors
  are neutral; the classifier's answers say `source: "ai"` / `classifier_unconfigured`. Logs keep the detail.
- **Proven without the engine (scratch E2E, re-runnable):** the minified room (a QA build pointed at a local
  `wrangler dev` of the edge with `RT_EDGE_WS`) went live through the edge to a stand-in signalling server and a
  REAL LiveKit server (a participant playing the inference server): revealed at 4.3s, the output video played,
  every WebSocket URL was the edge's, no frame carried a vendor word, the stand-in saw the real model/key/user
  agent/origin, and the pose model loaded from the edge. Telemetry: real key/model/user agent at the engine, a
  bad key not forwarded, a foreign Origin 403.
- **Deploy order:** `npm run build:edge-assets` (when the pose runtime changes) -> `wrangler deploy` (routes +
  assets; old rooms never call them) -> the room. A real engine session through the edge is the final check.
- **Residual, stated:** a determined reverse-engineer can still run the cloaked code, read WebRTC internals (the
  media server's IPs and TURN hosts) or decode the media library's binary join request; and **the GitHub
  repository is public** - every source file, this one included, names everything. Hiding needs it private.

### 2.25 The front goes out AT THE SIDE; the back is primed at connect (2026-10-04)
"At the start it didn't put the shirt at all, then the back worked, then the back jumped onto the front."
The clip: 0-2.4s a sleeveless panel with the print instead of the T-shirt; the back right from 3.2s; 4.6-5.0s
the back print on a chest facing the lens to the end. Its TEST record (acks slow all session: prime 1120ms, back
723ms, FRONT 505ms): the chest rule (§2.23) waited for the order to pass 0.2 - the tick at the side read 0.12 -
and fired on the next one, 0.74 (~318 degrees, 3.96s); 505ms + the render switch put the front past the 5s window.
- **AT THE SIDE (`makeEarlyTurnTrigger`, `SIDE_FIRE`/`BACK_SEEN`):** on the BACK leg, FRONT also goes out on the
  first new order reading within `SIDE_FIRE` (-0.25) of overlapping, rising from a reading at or past `BACK_SEEN`
  (-0.5) since the arm - the side view itself. A mirrored skeleton jumps past that band, never into it; the
  chest condition (0.2, side seen) stays as the fallback for a side that fell between two readings. On the
  reported record it fires on the order -0.19 at 3.48s - a tick (~480ms) sooner (`return-side` §3b). Replayed
  on 13 recorded 360s x 4 phases (per-frame readings): median landing 263 (main 238, the chest rule 287).
- **The back is primed at connect (`primeAtConnect`):** right after the garment is applied at connect - the back
  once, the front again - while the first frames are still on their way. The reveal hold's re-assert is main's
  exactly again (a re-send of the image on the wire); the prime no longer adds its first acknowledgement to the
  reveal (twin: reveal 6.9s vs ~8.0s). The sleeveless start is NOT proven to be the prime: every pre-prime
  session (7, OASIS) revealed on the full shirt, one post-prime one (s3) did too; this product (PEAK) had a
  "tank" start on record before the prime existed (§2.9's reveal note). Its front photo is the next suspect.
- **The engine twin (scratch harness, re-runnable):** a stand-in engine with the measured behaviour - output
  ~0.95s behind the camera, a reference visible ~0.48s after its ack, first/repeat ack distributions from the
  TEST records - painting the very image the room sent; the camera carries the clip's clock (a barcode on the
  left edge - the top strip covered the head and blinded the pose model), so every output frame says which
  moment of the clip it shows and which reference was on it: where each swap lands, as the shopper sees it.
- **The order confirms the early side (`ORDER_CONFIRMS`, 0.2):** |yaw| folds at 90, so on the way INTO the back it
  falls under the threshold again, and a skin vote for FRONT there withdrew a real turn (the twin: FRONT on a body at
  ~140 degrees for 1.4s). An order reading on the early side's own half blocks the withdrawal; a look that came back
  reads the other half and withdraws as main does; a room that sends no order is main's exactly (`return-side` §1.14-§1.16).

### 2.26 "It takes forever to load" - a credit refusal is final; the go-live stages are recorded (2026-10-04)
Two TEST sessions of `hide/edge` sat 34s and 22s after the press: no `watch`, no prime - nothing before the connect
was recorded. The third showed the cause on screen: the engine answered **"Insufficient credits"** (the account was
empty), and the SDK retries every refusal not on its permanent list (`permanentErrorSubstrings`: "not allowed",
"401", "invalid api key"…) five times, 1+2+4+8+10s apart - ~30s of loading screen, then the engine's raw text.
- **The edge makes it final (`lib/rt-proxy.js` `roomErrorText`/`NO_CREDITS`):** an engine ERROR frame about credits
  (insufficient/out of credits, quota exceeded, payment required) reaches the room as `NO_CREDITS`, which says "not
  allowed" - the SDK stops at once; an upstream 402 closes the same way (`rt.js`). Any other error is only scrubbed
  and retried as before (main's). `rt-proxy` §3.9-§3.12 check it against the bundled SDK's own list.
- **The room's words (`goLive()`'s catch):** the shopper reads "the live try-on is unavailable right now"; a TEST
  session reads that the render account is out of credits. Twin, an engine refusing as the real one did: the message
  at 1.35s, one connect (was ~27s, six connects; "Server overloaded" still takes the retries).
- **Credits are topped up by the account owner** on the engine's platform; the key is `DECART_API_KEY` in Vercel
  (Production + Preview), and a changed key needs a new deployment.
- **A TEST record now carries every go-live stage:** `gate` {v, ms}, `preload` {ok, back, ms}, `rt-sdk`/`rt-floor`/
  `rt-token`/`rt-open` (ms since the connect began), `rt-queue` (the engine's queue position - `connect()` waits
  there with no timeout of its own), `rt-warn`/`rt-err` (the SDK's logger, silent in the shopper's console),
  `rt-error`, `live-connected`, `live-fail`. Passive: a shopper's session records nothing.
- **The presence gate's whole wait is bounded:** it awaited the pose detector with no limit and only then started
  its `POSE_GATE_TIMEOUT_MS` clock. The hidden build loads the detector from our edge (§2.24) and compiles it per
  room load, where main's came from a long-cached CDN; the clock now starts first and covers the load - a detector
  not ready in time is one that failed (§2.5). Preloaded at room entry, as in every measured session, nothing changes.
- **Measured in the twin (idle machine):** gate 0.8s, garment 0.03s, connect 0.85s, reveal 6.8s after the press.
- **Run nothing heavy on the shopper's machine while they test** - the twin runs Chrome, the pose model and a media
  server (one ran during the first two reported sessions; it was not the cause, the credits were).

### 2.27 Main (93e2c01) merged into the hidden build - main's size work carried through the hiding (2026-10-04)
"What's in the screenshot (main's production deploy) I want in main, together with the new key and what we're doing
now - not in a preview." Main had moved 12 commits past the hiding branch's base (bd766b2): the store's chart DECIDES
the adult size (§2.5b), one stored chart per size system (v16), adidas/castro size-guide capture (ARIA div-grids, the
glued "86cm", the inches/cm twin, JSON envelopes, CSS-Modules class tokens), the widget's product signals on every
PEAR_UPDATE_GARMENT, garment_cache age_group. Merged into `hide/edge` and carried to where the hiding keeps each part:
- **The fit (§2.12):** main's new `pickStoredSizeChart()` tier pick, `storeChartRecommendation()`,
  `estimateBodyMeasurements()` and `normalCdf()` moved verbatim into `lib/sizing.js`; the room's `calculateSize()` stays
  the shell. **Proven:** main's in-browser `calculateSize()` (93e2c01) vs the room shell + JSON + sanitiser + server over
  146,440 cases (37 product situations incl. 18 with stored charts, the height/weight grid, the optional measurements):
  0 differences in outcome, in main's Phase 0 lines and in its 31,733 decision lines; 15,576 cases where a stored
  chart moved main's answer. Three mutations caught (a 1cm band: 18; the decision margin 0.1->0.12: 266; one body
  coefficient: 28 outcomes / 25,208 log lines).
- **The scanner:** `scanner/size-chart-reader.src.js`'s parser block was byte-identical to main's old widget block, so
  it is main's new block now; the generated `scanner/size-chart-parser.js` equals main's in every line of code.
- **The widget:** main's DOM half (ARIA grids, the twin collapse, the declared-inches fix) is in the collector; the
  cell half (the glued unit) in `lib/sizing.js`; the correction message uses main's `productSignals()` with the raw chart.
- **Tests:** main's new suites run against this architecture with main's assertions unchanged (`store-chart-
  recommendation` through the real shell + module; `size-chart-shared-fixes` through the widget's raw wire and the
  server's reader, plus §0 pinning the copies); `lib/api-version.js` re-synced - **so the Worker must be deployed
  before the room that carries it**, or the room falls back to the origin for `/size` (correct, slower).

### 2.28 A slow engine on a heavy product - the turn timed by the engine's pace; the camera never shown (2026-10-04)
"Too many times it went back to the original camera and then to the video; the back's drawing showed on the front at the
end; and it grabbed the shirt at the start though I didn't." The record (PEAK tee, the new key, production): output 7 fps
with 3 stalls (0.5-0.7s, two at a reference switch) bridged by the camera; the return FRONT sent on time at the side but
acknowledged in 743ms on a full turn of ~2.5s, so it landed on a chest facing the lens; the "grab" was the render's own
hands-on-the-hem in its first second (the product photo has the hands down - an engine artifact, not a dispatch).
- **NOT the edge (measured, so nobody re-treads it):** every TEST record tabulated - the OASIS tee acked a repeat image
  in 127-325ms (33 sessions, direct), the PEAK tee in 323-743ms on the SAME direct path (09-30) and through the edge
  alike; a relay identical to `rt.js` on a temporary Worker added nothing to 58-84 KB WebSocket round trips to Frankfurt
  (259/279 vs 264/263ms) or Virginia (326/319 vs 310/354ms). The engine's host is GeoDNS (Route 53): from Israel a
  CoreWeave address, from US/Cloudflare subnets AWS us-west-2 - the two answer `x-decart-rgn: coreweave` / `usw2`.
- **THE ENGINE'S PACE (`lib/orient-engine.js` LEAD_BASE_MS/LEAD_MAX_MS/LEAD_FLOOR, `app.js` ENGINE_PACE_LABELS,
  `engineAckEstimate()`):** the room times every IMAGE write (never prompt-only) and sends the median of the last three as
  `lat`; above 250ms the return FRONT fires as soon as the order's own speed reaches the side within the extra ack time
  (at most 700ms earlier, never from deeper than -0.7, never on a falling or snapping order). A fast engine, no `lat` or
  `?lat_lead=0` is the side rule exactly (`return-side` §4b.1). Replayed on the 13 recorded 360s x 4 phases with a 750ms
  engine: the return landed at median 333 degrees without it, 307 with it (a fast engine 276) - not all the way, because
  the earliest fire is the first order reading after the turn's deepest back point and a fast turn crosses from the back
  to the side in one ~250ms reading. `return-side` §1.17-§1.21, §4b, §5.8-§5.12. **Needs a `wrangler deploy`.**
- **Reworked the same day after the next session** ("the back works, then at the front the back appears on the front too"):
  FRONT went out on the side reading (0.16), acked in 556ms, showed ~0.52s later on a chest coming round - the back print
  on the chest for ~0.27s (3.63-3.85s of the clip). The first cut projected the last two readings' speed and fired
  nothing: that turn ran ~90 deg/s from the back to 238 and ~220 deg/s after it. Now the speed is the TURN'S AVERAGE since
  its last square-on front reading (ord >= 0.9 on the FRONT lock) - the recorded returns run a steady 100-180 deg/s - the
  base is 200ms (a fast engine's repeat ack), the floor -0.85, and the decision is taken BEFORE the re-arm (a reading the
  shoulders still vote back on, |yaw| under 50, re-armed and ended the tick: the 04:55 session's -0.74). Both sessions,
  replayed from their own records (`test/return-side-pace.json`, `return-side` §3c): the return goes out a reading earlier
  (-0.74 / -0.53, 237 / 206ms sooner), every swap before it the record's own. Replay median 333 -> 299 degrees.
- **THE BACK WAITS FOR AN ENGINE THAT CAN KEEP UP (`gateBack()`, after `armLine()` - the suites slice `step()` by text):**
  the third session ("in one frame the back's drawing is on the front and the back at once, and after the turn it's on the
  front") fired its return as early as the readings allowed (~245 degrees) and the engine took **1,582ms** to accept it -
  the back print on both sides in profile, then on the chest. On a ~2.5s 360 a BACK and a FRONT cannot both land. Asked,
  the owner chose a guarantee now AND a faster engine next. A BACK is HELD (`backHeld`, the lock stays FRONT, a plain back)
  when its return - firing at the earliest at ~240 degrees - would land past ~295 at the turn's average speed and a SLOW
  ack (twice the median of the last three repeat acks, or their slowest: `lat`/`latHi`); a turn once held stays held until
  the shopper is square to the lens again (without that latch a vote-confirmed BACK passed on the return leg and landed at
  360 - the twin, m5). The back's first send (the prime) is not a pace sample - counted, it read a fast engine as slow.
  Twin: a slow engine holds the back on every fast clip (back-on-front 0), a fast engine shows it (52-62 -> 269-276);
  `return-side` §3d (the three sessions held, a fast engine and a 3x slower turn not, the latch, no engine = the rule).
  **The cost, stated:** with this engine's pace on this tee, a 5-second measurement shows a plain back on almost any turn.
  **TURNED OFF BY DEFAULT the same night (`?back_gate=1` turns it on):** the first real-body sessions with it (PEAK, two
  2.4s 360s, the back held both times - lands 389/350) did NOT show a plain back: the FRONT reference held through the
  turn drew the FRONT print on the shopper's back (clip 23:19, 3.0-3.6s) - "it put the front's drawing on the back too".
  Worse than the late return it was built to stop, so the default is the open path again (`return-side` §3d asserts it).
  The second session (23:20) rendered a tank top from the first frame to the last - the engine's reading of this
  product's photo, seen before the prime and the gate existed (§2.25); not a dispatch.
- **THE ENGINE-SPEED EXPERIMENT (TEST sessions only, `?pear_exp=small|ref|small-ref`, `engine-exp`):** "small" sends each
  reference downscaled to 640px; "ref" uploads both references once at connect through the edge (`/f/v1/files` ->
  `RT_FILES_URL`, the sealed key opened) and sends the file id after that. The record carries `ctx.exp`, `exp-small` and
  `exp-upload`. The owner approved 3-4 short real sessions to measure which (if any) brings the acks down.
  **Ran 2026-10-04 (production, PEAK tee, clip m1 as the camera, one session each) - NEITHER IS FASTER:** base - the back's
  first send acked 557ms, repeats <= 557, no stall; ref - the uploads took 2.4s at connect and the back BY ID acked in
  733ms, repeats 521; small (84 -> 61 KB) - 1,481ms, repeats 746-1,103 (that session's connect took 6.0s - the engine was
  slow all round). A first ref session posted to `/v/f/...` (fixed, 923b788) and fell back to data URLs: 603ms, then
  repeats 482 -> 1,125 -> **3,468ms** with 3.4s of output stall in the 5s window - nothing of ours on the wire changed.
  Removing the upload (ref) or a quarter of the bytes (small) does not move the ack: the time is the engine's, and it
  varies more between sessions than any lever of ours. In all four the gate held the back for the whole turn (110-158
  deg/s; planned landing 333-565 degrees) - the stated cost above, now measured: the back print does not appear.
  **Not separated yet:** every fast-ack record (OASIS, 127-325ms) predates 09-30 18:16 and every slow one (PEAK) follows
  it - the product, the date and `fbe85c1` (the render client created with telemetry ON, as main does: a stats loop and an
  HTTP report, no signalling traffic) change together. One OASIS session today separates the product from the rest.
  The experiment code stays TEST-only (a shopper's session never reads `pear_exp`); nothing became a default.
  **Separated the same evening (two more approved sessions):** OASIS today acked its repeats in 592-769ms (its first back
  1,258ms) where it acked 128-250ms on 09-27..29 - **not the product**; a PEAK session with the SDK's telemetry off
  (`?pear_exp=notel`, 5d4ebfb) acked in 1,026-2,324ms with an 11s connect - **not the telemetry**. The driver timed every
  signalling frame at the network: each `set_image` (104-116 KB) -> `set_image_ack` gap equals the room's own ack to the
  millisecond - **nothing is lost on the page's thread**. The engine host (`RT_SIGNAL_URL`'s, GeoDNS, TTL 42s) resolves
  from Israel - and for a German subnet - to one CoreWeave address in Michigan, US, answering `x-decart-rgn: usw2` (now and
  then `coreweave`): a 220ms TCP round trip from here, against which a ~105 KB reference costs several round trips before
  the engine even starts. The fast OASIS weeks were served from closer. That is the engine's routing, not a line of ours -
  the owner's to raise with the vendor (an EU region, or why Israel moved ~09-30). Until it changes the gate stays (asked
  2026-10-04: "keep the guarantee"): never the back print on the chest, a plain back on a normal turn with this engine.
- **The camera bridge is off** (§2.9) - `stream-continuity` pins the default.

### 2.29 THE SWAP FLOW - the turn is read while a swap is on the wire (2026-10-05)
"The back's drawing stays on my chest at the end of the turn - make it work by what the real camera sees, learn the delay
and fix it." Read from the 23:57 TEST record and clip (the back gate already off, §2.28): the BACK went out at |yaw| 74,
and **nothing was measured or decided for 1.67s** - main awaited every swap inside the tick (`await maybeSwap`) - the whole
back view; the next reading was |yaw| 26 on the way back, FRONT went out then, and its print reached the chest after the
window closed (4.1-4.8s of the clip). Two more of ours in the same record: 411-546ms between the decision and the send
(3-30ms in every earlier record), and no shoulder order the whole turn (4 of the 5 baseline readings in).
- **THE SWAP FLOW (`app.js`, `SWAP_FLOW` / `pendingSwap` / `runPendingSwap()` in the watcher):** the tick no longer awaits the
  swap, so the engine keeps receiving the turn's readings while a reference is on the wire (its return rules read the back
  half - §2.23/§2.25), and a swap it decides meanwhile is KEPT (the latest wins) and goes out the moment the wire is free
  (after a swap's ack, a profile or a re-anchor) instead of being dropped on `applying`. The cooldown and every other
  pre-flight are unchanged. `?swap_flow=0` is main's (await, drop). Measured through the real engine on the replay corpus
  (`orient-engine` §1b, 4,116 sessions): a full 360 ending with the BACK still on (the back print on a chest facing the
  lens) 44 -> 12 of 1,008; every trajectory 98 -> 38; never two applies on the wire. `orient-engine` §1 still pins MAIN's
  watcher - `test/orient-replay.mjs` puts `swap_flow=0` on the location only, so its keys, seeds and hash are unchanged.
- **The whole room, measured (the engine twin, §2.25, with that day's engine: repeat acks 500-700ms, one in ten 1.0-1.6s;
  the minified room, the real pose model, 11 of the user's recorded 360s x 2 seeds, production vs this):** the back print on
  a chest facing the lens 7.3s in 15 of 22 runs -> 2.5s in 8; the front print on the back unchanged (5.9s in 13 -> 5.7s in
  12). What is left is a BACK the engine acknowledged in 1.3-1.6s - it lands late whatever we do.
- **THE ORDER FROM THE SECOND READING (`torsoOrder()`, `ORDER_BASELINE_MIN`):** until the baseline settles (5 readings) the
  order is scaled by the widest square-on reading so far, from the 2nd; after, by the learned width as before.
- **A swap never waits on the network for its words (`wirePromptSettled()`):** the exact memoised prompt, else the closest
  settled one for the same garment and angle (same pose, then any size delta); the next re-anchor sends the exact words.
- **The record names the waits:** `apply-wait` {ref, prompt, settled} when a payload took >30ms to build, `wire-wait`
  {label, ms} when a write queued >30ms, `swap-pend` when a decision waited for the wire.

### 2.30 THE LANDING, PROJECTED - a fast return goes out on time (2026-10-05)
"It only fails when I turn fast; turning slowly works. Make it react much faster, without the shirt jumping." Two fast 360s
read frame by frame against their records (06:09 - a ~2.1s 360 - and 05:55): the front reached the body 0.25-0.35s after
it passed the side - the back print on the chest - and in both the reading the return should have gone out on had already
arrived. The 2026-10-04 lead rule (`angle + avg x (lat - 200) >= 270`) missed it at 06:09 by under one degree (269.x on
the Worker; the next reading was 250ms - ~50 degrees - later). What it left out:
- **the reading's age** - taken 120-160ms before the tick (`oa`), so the body was already 25-30 degrees further round;
- **the speed now** - the return runs faster than the turn's average (179 vs 152 deg/s there): the last plausible step's
  own speed (measured across the deepest point on each reading's own leg), the average only without one;
- **the tick's grain** - a reading every ~250ms is 45-60 degrees of a fast turn.
`makeEarlyTurnTrigger` (`LEAD_SCHEDULE_MS`, `?lead_project=0` is the 2026-10-04 rule) now fires when
`angle + speed x (age + lat - 200) >= 270`, and when that landing is due before the next reading the fire carries a
`delay` the room honours (`delayedSwap()`, THE SWAP FLOW only; a newer swap supersedes it; `stop()` clears it). An old room
ignores the delay and sends at once - up to a tick early, never later than before. **Deploy the room first, then the Worker.**
Replayed from the records (`return-side` §3e): 06:09 fires on its -0.72 reading at once (250ms sooner, with ~30 degrees of
margin); 05:55 on its -0.82 (290ms before the 2026-10-04 rule, 500ms before the record); 06:11 (slow) within 64ms of before;
every outbound BACK unchanged. The twin calibrated to the clips (the render switch 550-750ms after the ack, not 480).
- **A back-to-side jump is a step (`SIDE_JUMP_YAW`):** the first real session with it live (the user's 360 at 1.3x, a ~300
  deg/s return) read -0.98 -> -0.04 between two readings; the 0.8 snap filter threw that away and the FRONT waited for the
  chest (0.53) - the back print on it ~0.4s. On the BACK leg a jump from the back that lands short of the chest counts when
  the same reading's world |yaw| says side-on (>= 60; 85 there) - `return-side` §3e.2b (267ms sooner); the synthetic snap of
  §1.19 (|yaw| 40) is still a snap. Even so, a return that fast lands ~0.25s late: the side comes one reading after the
  deepest back, and the deepest reading cannot yet say the shopper is coming round.
- **THE LANDING MODEL (`return-side` §4c) - the consistency bar, slow to fast:** the thirteen recorded 360s x 4 tick phases
  at 0.8x / 1x / 1.3x (1.3x is the user's own fast turn, a ~2.1s 360), today's engine (lat 520ms), a swap landing on the
  body at send + (lat - 250ms). Pinned: the back print on a chest past 300 degrees 0ms (0.8x) and 20ms (1x) over 48 turns,
  at 1.3x p90 42ms / 606ms total (the 2026-10-04 rule 1,960ms); a front landing before 235 at most once in 48; never a
  third swap in a turn. Near the back the order saturates (-0.98..-1.0 on bodies at 150-230 degrees), so the projection
  fires from -0.9 (`LEAD_FLOOR_PROJECTED`; the 2026-10-04 rule keeps -0.85) - a shopper standing at the back wobbles
  -0.93..-1.07 and never fires it (`return-side` §1.20b). At 1.6x (a ~1.3s 360) the model shows no gain over before: the
  side comes one reading after the saturated back, and only a faster reading rate could see it sooner.

### 2.31 THE POSE, READ FOR THE DECISION - every decision on a fresh reading (2026-10-05)
"Make it react as fast as you can." The live pose loop (240ms, `startPresenceWatcher`) and the orientation tick (250ms)
ran on two timers, so the reading a decision was taken on was 4-215ms old (`oa`/`ya` in every TEST record), wandering with
their phase - and the outbound BACK, which fires on a reading (the early turn), went out that much later on the body; the
return's projection (§2.30) corrects for the age, the BACK's rules do not. With `POSE_SYNC` the tick runs the session's
inference itself before it samples (`_poseInferNow`, at most `POSE_SYNC_WAIT_MS` 120), and the loop's own timer only
covers what the tick does not (no watcher, a single-view garment): the same ~4 inferences a second, one in flight at a
time, always fresh. The replay harnesses run the tick without the pose loop (typeof-guarded), so `orient-engine` §1 is
unchanged; §4 pins the step. **OFF BY DEFAULT the same evening (`?pose_sync=1` turns it on):** "it's laggy" - the room's
camera presented 24-26 fps in all three of that day's sessions against 28-30 before it (one longer main-thread block per tick,
a dropped frame each, four times a second). The return's projection corrects the reading's age without it.

### 2.32 THE SESSION CAP - no engine session outlives 90s through the edge (2026-10-05)
A TEST run on a machine that froze mid-session (load 19, the WiFi daemon at 65% CPU) left its engine session open ~5
minutes: the room's 5s kill clock is a timer in that page, and a frozen page - or a phone tab put away - runs none. The
edge's relay (`cloudflare/orient/src/rt.js` `relay()`, `rtMaxSessionMs()`) now closes every `/v/s` session after
`RT_MAX_SESSION_MS` (default 90s, bounded 30s-10min; a real one takes 15-25s, ~45s with a slow connect and a 10s timer),
the room's side with a reason on the SDK's permanent list ("not allowed") so it does not reconnect into a second one.
`rt-proxy` §7. Worker deploy.

### 2.33 "The back disappears too fast, in the middle" - the shoulder scale re-learns; a projection needs a deep back (2026-10-05)
After §2.30 the user reported the front perfect and the back vanishing mid-back. The 17:25 record: the shoulders read 0.46-0.56
square to the lens and -0.71 at the deepest back - the square-on width the presence gate had learned was 2x the live one (the
raw separation was symmetric, +0.35 / -0.35); the next back reading (-0.60) read as a crossing of the deepest point (135 ->
233 degrees at ~380 deg/s) and the projection sent the FRONT on a body still at ~200. 17:23 carried a 3-4x scale and, worse,
a mirrored skeleton for the whole back view (the shoulders read FRONT while the shopper faced away), which withdrew the BACK.
- **THE BASELINE RE-LEARNS (`app.js`, the torso-twist block, `BASELINE_OFF`):** two live square-on readings in a row outside
  0.6-1.6x the learned width start the baseline afresh (a TEST record logs `baseline-relearn`). The twelve recorded 360s never
  re-learn (`torso-twist` §6).
- **...and the torso's height (17:41):** the gate learned it ~2x (the shopper still walking back), every live reading fell
  outside `TWIST_TORSO_BAND`, and the order went stale for 12s through the whole turn - the FRONT went out on a vote, late,
  the back print on the chest. Two square-on readings out of the height band re-learn it too (`torso-twist` §6.3b).
- **Pixel proportions:** `poseTorsoWidths(result, aspect)` multiplies by the frame's width over its height (`_poseAspect`,
  set at every inference; a change is logged as `pose-aspect`) - if the camera changes shape between the gate and the live
  loop, the width no longer changes with it. Ratios are unchanged at a constant aspect, so nothing else moves.
- **The projection needs the back seen DEEP (`lib/orient-engine.js` `DEEP_SEEN` -0.85):** a turn that never reads past it is
  left to the side rule; a re-arm on the same leg keeps it. `return-side` §3e.2c (17:25: now on the side reading, 0.14);
  the landing model (§4c) is unchanged. **Worker deploy.**
- **Not fixed:** a mirrored skeleton for a whole back view (17:23) - the pose model's own front/back confusion.

### 2.34 The landing recalibrated - the back stays to the side (2026-10-05 evening)
"Now the back disappears too fast." The 18:10 clip, read against its record: the front reached the body 0-100ms after it was
sent (acks 408-413ms that evening - 17:25 the same) and the panel went from a back at ~200 degrees to plain at ~230-240. The
projection had assumed the front lands (ack - 200ms) after the send and aimed it at 270 - so it went out early.
- `LEAD_BASE_MS` 200 -> 350: a reference reaches the body about (ack - 350ms) after the send; the lead still follows the
  session's own pace (`lat`), so a slower engine gets more.
- `RETURN_TARGET` 270 -> 280 (the order's own angle): in the landing model with the measured delay (`return-side` §4c, now
  lat 430 / L 80ms) the front lands median 270 / 270 / 275 degrees at 0.8x / 1x / 1.3x, p10 251 / 256 / 263 - the 270 aim
  landed it 262 / 265 / 273, p10 243 / 251 / 261 - and the back on a chest 0 / 0 / 244ms over 48 turns. §4c.5 pins the
  median at 265-290 and p10 at 250+ at every speed. **Worker deploy.**
- The 06:09 and 05:55 fast returns still fire on the same readings (now 5ms / 49ms later, `return-side` §3e).

### 2.35 Making "the second measurement" the rule - 18:21 vs 18:22 (2026-10-05 evening)
"The first time it vanished too fast, the second time it worked perfectly - make the second consistent." Read against
their records, the first had three causes the second did not:
- **A rotation re-drape held the wire (`reconditionForTopology`):** the turn's first 15 degrees fired a body-contour
  re-drape - a full FRONT re-upload - and the BACK waited 418ms behind it. In AI Auto dual view a ROTATION-only shift
  now stands aside (the front/back swap re-conditions the rotation); a lean or a volume change still re-drapes. TEST
  records log `redrape` / `redrape-skip`.
- **The phantom step at the bottom of the back (`lib/orient-engine.js`, THE DEEPEST IS THE BACK):** the back read -0.87 at
  its deepest; on the order's own scale -0.87 (150 on the way in) -> -0.84 (213 on the way out) was a 63-degree step at
  285 deg/s and the FRONT was scheduled at the back. The projection now measures both readings against the deepest the
  leg has read (`deepest`, at least `DEEP_SEEN`). Replayed (`return-side` §3e.2d/e): 18:21 now goes out at the side
  (-0.18); 18:22, the perfect one, keeps its reading (within 32ms); 18:10 within 5ms. **Worker deploy.**
- **The camera changes shape at go-live:** in a portrait room the stream opens 9:16 and turns 512x288 when the input
  throttle's constraints reach the shared source (`pose-aspect` 0.56 -> 1.78); the shoulder baseline now starts afresh on
  the first reading of a new shape (`torsoTwistObserve`), and an "off" reading no longer averages into the baseline
  before its pair forms (`torsoTwistStep`). `return-side` §4d.
- Landing model (§4c, measured delay): the front lands median 268 / 270 / 276 degrees at 0.8x / 1x / 1.3x, p10
  249 / 259 / 263; the back on a chest 0 / 0 / 239ms over 48 turns.
- **The next night - "almost perfect, it goes a little before; add a tiny bit, and no stutters at all":** three sessions sent
  the front at -0.16 / -0.28 / -0.52 (+236ms) - 10-20 degrees before the side. `RETURN_TARGET` 280 -> 290: the model lands it
  median 276 / 275 / 278, p10 259 / 261 / 267, the back on a chest 0 / 110 / 240ms over 48 turns. And no body-contour
  re-drape at all in AI Auto dual view (two of the three, at 5 and 4 output fps, carried a volume re-drape - a full
  reference upload - inside the window); a single-view garment re-drapes as before. The output stalls themselves (one
  2.1s) were the engine's, with nothing of ours on the wire.
  Two of the three fired AT ONCE (the first reading past the deepest back already projected past the aim), so the aim did
  not move them: every projected return now waits at least `RETURN_MIN_DELAY_MS` (50ms, ~8 degrees) - the model moves 1-2
  degrees at p10 (261 / 262 / 268), nothing else. A smaller lead (`LEAD_BASE_MS` 400) was tried and rejected: the back on a
  chest 116 / 290 / 342ms in the model, and the 05:55 / 18:22 returns a reading later.

### 2.36 The landing, measured on the clips - every aim had been tuned on a delay ~0.2s too late (2026-10-07)
"Now the angles are not accurate, it disappears too fast." The 13:53 clip: the back print gone at ~250 degrees, the front
aimed at 290 by the projection. Until now a landing was read off a clip by eye and the clip's body angle guessed; this time
the room's own lite pose model ran over every presented frame of eight of the user's clips (10-04 to 10-07; scratch
`pose-clip.mjs`), each clip's shoulder-order curve lined up with its record's readings (least squares), and the frame the
back print left the body found frame by frame:
- **The engine's swap reaches frames taken BEFORE the send:** -0.31 to +0.02s across the eight, median -0.10s, where
  `LEAD_BASE_MS` assumed (ack - 350ms) - ~80ms after it. The send-to-screen time stayed ~1.0s in every clean session; what
  moved was how old the body on screen was (1.02s in some sessions, 1.14s in others) - the engine renders frames it already
  holds with a reference it has just received. Across acks it follows the old rule's slope (a ~200ms ack lands ~0.33s
  before the send - the 2026-09-27 sessions; ~550ms at the send), so it is still keyed on `lat`.
- **The projection now leads by (lat - `LAND_BASE_MS` 530), negative on a usual engine** (bounded by `LAND_LEAD_MIN_MS`), and
  runs whenever the room sends a pace, a fast engine included (§4b.1: never sooner than the side rule). Past the side it
  HOLDS the side/chest rules while the front would still land on the back, up to order 0.5 (`PAST_SIDE_HOLD`). Its speed is
  the faster of the last step and the turn's average (05:55 read one 86 deg/s step on a 154 deg/s turn and waited a
  reading too long). `RETURN_TARGET` 290 -> 280. `?lead_project=0` (the 2026-10-04 rule) keeps `LEAD_BASE_MS`.
- **Measured, not modelled (`return-side` §3f, `test/return-side-clips.json`):** each session replayed, its observed vanish
  moved by the change in send time, read off its own clip: median 266 -> 277.5, none before 250 (was 211 and 249), the two
  fast turns that put the back on the chest 294 -> 282 and 305 -> 292. The 13:53 report itself only 251 -> 253: its engine
  held the most frames of the eight AND its output stood still ~0.15s at ~255 degrees. 18:22 (the perfect one) 270 -> 287:
  it held the fewest. That spread (+-0.1s, +-15 degrees) is what a fixed rule cannot take out.
- **The landing model (§4c) now counts every turn once per measured (ack, delay) pair** instead of the assumed delay: median
  271 / 270 / 273 at 0.8x / 1x / 1.3x, before 255 in 18-24% of turns, past 295 in 4-9%. On it the previous engine landed
  median ~255-258 with nearly half before 255 - the reports since 18:10 ("too fast", "a little before") were that bias.
- **THE RENDER'S LAG, MEASURED IN THE SESSION (`app.js`, recorder span, TEST sessions only):** the 2026-09-27 grid probe is
  back, passive - each sent and each rendered frame as a 24x14 luma grid, matched; `lag` events and a `lag-sum` per record.
  If it agrees with the clips, the session's own lag can time its return (the spread above). Nothing decides on it.
  `orient-link` §5. **Worker deploy** for the engine; the probe ships with the room.

### 2.37 One mirrored reading no longer pulls the back off (2026-10-08)
"Almost perfect - the back disappears too early, many frames with nothing on the back." The 07:31 record: the early BACK
went out at the side (|yaw| 84), then the pose model read the shopper's BACK as a full-width FRONT (+1.0, |yaw| 7 - a
mirrored skeleton) and the early BACK was WITHDRAWN on that one reading (the order said "front half", so ORDER_CONFIRMS
let it through); the clip, through the pose model, shows the back print gone at ~210 and a plain back to ~270. The next
reading was -0.52. Three rules, each only where the room measures the order (a room that sends none is main's exactly):
- **The two-reading withdrawal (`makeEarlyTurnTrigger`):** an early BACK is withdrawn by the order only on two such
  readings IN A ROW. A look that really came back reads the front again on the next one (`return-side` §1.15: it costs
  that look one reading, ~250ms).
- **ONE READING, ONE VOTE (`step()`, `poseStreak`):** the pose loop reads every ~240ms and the tick runs every 250ms, so one
  reading was voted twice and made a two-vote "pose flip" by itself; a vote on the reading the last one came from (the same
  `yawAt`) adds nothing.
- **THE BACK HALF CONFIRMS THE TURN:** the shoulders' vote abstained through that whole back (the separation never reached
  its margin), so the early BACK stayed "pending" and the return leg never armed; a new order reading at or past
  -ORDER_CONFIRMS ends it as a back vote would and arms the return there.
Replayed on its own clip (`return-side` §3f.6, `k-0731`): the front lands 209 -> ~308 - the back stays through the back
view; the return goes out on the first order reading past the side, which was 144ms old in a session whose engine put the
swap ~0.07s after the send. The other eight sessions and the landing model (§4c) are unchanged. **Worker deploy.**

### 2.38 The store's model painted out of the rear photo; FRONT_CLEAR for TEST sessions (2026-10-08, reworded 2026-10-09)
"Front and back work perfectly - don't touch it. Two small things: in the first measurement it just added the guy who
models the shirt, with his back to the camera, in the middle of the measurement (the second was fine); and it put a
necklace on me." Layer B and Layer A, each scoped so the turn timing and the front reference are untouched.
- **The model (Layer B).** Two PEAK sessions 40s apart; the first one's TEST record (`muzadbir`) shows the render-lag probe
  (§2.16) losing the camera for ~1.4s of the back view (1.76s / 1.43s / 2.0s on matches of 0.05-0.06; clean sessions read
  ~1.0-1.1s on 0.1-0.4), then a 0.37s stall until the FRONT landed - the output was the store's rear photo, a man with his
  back to the camera, not the shopper. The mechanism of 479cdfd and 30a7710 (§2.15), both reverted. Now: `GET
  /api/garment-box` (`lib/garment-box.js`, the classifier's model, one call per photo, cached in memory + CDN) answers the
  band to keep, collar to hem; the room (`referenceBackBand()` / `maskReferenceBand()`, inside `garmentBlobCached()`)
  PAINTS the photo above and below it with the photo's own backdrop - a MASK, not a crop: same size, the garment at the
  same place and scale - on the garment's DISTINCT REAR photo only. The front goes exactly as before. It abstains (the photo
  goes whole) on no person, an unsure/tiny box, a band that fills the photo, no answer in 3.5s, a heavy re-encode, or any
  failure; `?ref_mask=0` is off; a TEST record's `ctx.ref` says what was done. On the PEAK rear photo (by-eye box): 34%
  above the collar and 10% below the hem painted, 84 -> 67 KB. `garment-box` (a padding that keeps the head fails 3; a
  hint that matches the front fails 4). It ships in two steps - the endpoint first, so the band can be read on the
  real photo before the room relies on it. Intermittent, so one clean session does not prove it; a record whose lag
  stays ~1s through the back view does.
- **The necklace (Layer A) - TRIED AND REVERTED.** A gold chain with a pendant over the printed chest - 07:31 after the
  return, 11:41 from the first second, also 10-04 23:57 and faintly 10-05 18:10. Neither store photo has one, no prompt
  word names one, `enhance` is false, and the shopper's own shirt in a shorts session five minutes later has none: the
  engine adds it. `FRONT_CLEAR` ("Nothing is worn over the garment's collar or front." - no noun, the tuxedo rule) went
  out at P.LOW on the front of a top, from TEST sessions only (`clearFront`). The FIRST measured session (15:29, record
  `muzijj7m`, the preview) rendered the PEAK print on the shopper's OWN dark shirt from the first second - "it changed the
  shirt to the colour of the shirt I am wearing": "the garment" read as what the shopper wears and "nothing over it" as
  keep it. The front reference was the same 76 KB photo as before, so the sentence was the only change on the front.
  Reverted whole: `lib/prompts.js` and `lib/api-version.js` are byte-identical to before it again, the room asks for
  nothing, and `prompt-engine` §7 pins the absence. A sentence naming what the shopper WEARS is the same trap as naming
  a garment (the tuxedo): the engine draws toward it. The necklace stays open - any next attempt is measured first.
- **The necklace, second wording (2026-10-09) - TRIED AND REVERTED 2026-10-10.** The 10-10 19:15 session (record `mv2lhqwq`):
  the shirt from the first second, then after the turn back to the front a BARE CHEST with "PEAK" on the skin (4.4-4.9s of the
  clip) - "unadorned" read as unclothed. Two wordings about the neckline, two failures (the shopper's own shirt; no shirt):
  no third one without a way to measure it first. Reverted whole (`lib/prompts.js`, `lib/api-version.js` back to
  d022d8b34a6d7583, the room asks for nothing; `prompt-engine` §7 pins the absence). What was tried: The next session without the sentence
  (15:43, record `muzj03pc`) had the chain again, a thin chain with a ring pendant, from the first second until the turn,
  then gone; the shirt was darker than the product until the turn as well (the shopper's own dark shirt showing through a
  start that has not converged - the turn regenerates the torso). Across the owner's PEAK clips the chain shows in 6 of 17
  sessions without the sentence (5 from the first second), in 0 of 2 with it: the sentence is the lever, its subject was
  the fault. `FRONT_CLEAR` is now **"Clean, unadorned neckline."** - the neckline itself, no garment, nothing worn, no
  object named; it holds for any top's neckline. Same P.LOW, same gate (`clearFront`, TEST sessions only - every shopper
  request byte-identical, `trace:prompt --json` identical to HEAD); the PEAK front is 533 chars with it (sheds at -2).
  `prompt-engine` §7 pins it and the first wording's trap (no garment / worn / nothing). If the colour moves again it
  comes off. `lib/api-version.js` regenerated - until a Worker deploy the room takes /size and /prompt from the origin.

### 2.39 The head out of frame - the side is counted, not read (2026-10-08)
"I measured the shorts and the front and back of the shorts got mixed up." The 11:45 session (TEST record `muzajx17`) was
framed from the neck down - the presence gate showed its step-back guide and timed out at 12s. The pose model tells front
from back by the face; without one it read the shopper's BACK as a full-width FRONT three readings in a row (order 0.87,
1.05, 1.19 - camera 1.97-2.49s), the early BACK was withdrawn on the two-reading rule (§2.37) and the FRONT sent at 2.23s
with the back to the camera; on the way round it read the front as a back (-0.56). Through the room's lite model the clip
itself reads -0.6 on a body square to the lens at its end; neither the nose (guessed on the frame's edge) nor the feet
(heel vs toe) tell the two apart there. What a headless reading still says truly is HOW FAR from the side it is.
- **The measurement (`headRoomStep()`, app.js, inside the torso-twist slice):** headroom = the shoulder line's height in the
  frame over the torso height. Ten recorded clips through the room's lite model: the nine with the head in view never go
  under 0.35 (10-04 05:55, the head touching the top edge); the shorts clip sits at 0.10-0.23 and climbs to 0.4-0.55 at the
  side views and its end with the head still out. So it is sticky: out after 2 readings under 0.30, in again after 3 over
  0.60. Learned in the presence gate too, so it is set before the reveal. The sample carries `headOut: true` (only when
  true); a TEST record carries `ho` per tick and a `head-frame` event on each change.
- **The decision (`headlessReading()`, lib/orient-engine.js, before `step()` and typeof-guarded in it):** for a headOut
  reading the side the body faces is COUNTED: it starts facing the lens, a pass through the side view (|order| <= 0.25 on a
  |yaw| of 45+, then out past 0.45) turns it over, and the reading goes on to every rule with that sign - the pose vote too;
  nothing that reads a head votes. A head-in reading keeps its sign and sets the count (a shopper who steps back). A look
  that comes back reads, headless, like a turn: a back that lasts HEADLESS_BACK_MAX_MS (2.5s - longer than the back of any
  recorded 360) with no side view is read as the front again, and that reading goes on as the side view (order 0), so the
  return rules send the FRONT on it (scripted: 2.75s after leaving the side, not ~5s).
- **Measured:** the record replayed (`head-frame` §3): as sent, BACK 1.72s then FRONT 2.23s (the report); headOut, the same
  BACK, no FRONT through the back, FRONT at the return's side view (2.69s, |order| 0.17, |yaw| 83), two swaps in all.
  Without the flag nothing changes (§5; `orient-engine` §1 on its pin). Mutations: the engine ignoring the flag fails 4;
  a 0.40 threshold marks a head-in clip and fails 2. **Worker deploy** (the engine).
- **Not covered:** a session whose head leaves the frame only mid-turn (no record of one), and the look rule on a real body.

### 2.40 The tick waits for the reading - the back on the reading that calls it, not a tick later (2026-10-09)
"The back wasn't right at the back, it took time to load." The 15:43 clip, frame by frame: a fast turn (the side to the back
in ~250ms); the side plain at 2.30-2.58s, an unformed patch at 2.61, the print complete only at 2.84 on a body already
square away. Its TEST record (`muzj03pc`): BACK went out on the reading at the side (order -0.17, ~100 degrees), where 19
of the owner's 33 recorded turns send it on one at ~52-69 (order 0.36-0.61). The reading between (shoulders at 39% of
square-on, ~67 degrees) landed just after its tick had sampled: every tick carried a reading ~200ms old (`oa` 190-215) -
the pose loop's 240ms timer and the tick's 250ms one at their worst phase, as in about a third of the 33 records - so BACK went out a
tick (~275ms) later. Not the engine's ack (480ms, as every session: the prime no longer makes the back's ack faster - 33
records, back 395-1259ms after a prime, front 398-743ms) and not the image size (the shorts' 313 KB acked in 588ms).
- **`awaitFreshPose()` / `notePoseStep()`** (app.js, beside POSE_SYNC): a tick whose latest reading is over
  `POSE_FOLLOW_STALE_MS` (100) old waits for the live loop's NEXT one (at most `POSE_FOLLOW_WAIT_MS`, 180) and resumes on a
  task of its own. No inference in the tick - POSE_SYNC (§2.21's laggy 2026-10-05 attempt) ran one there and cost 2-5 camera
  fps; this adds none. The same readings reach the engine in the same order, sooner; the engine, its rules and the Worker
  are untouched (no deploy). No live loop (before the reveal, the replay harnesses): no wait. `?pose_follow=0` is the
  free-running pair; `?pose_sync=1` keeps its own path.
- **Measured (`pose-follow` §3, the room's cadence on the 11 full recorded 360s x 4 loop phases x 5 tick phases):** the
  decision's reading age median 125ms / max 235 -> 1ms; BACK decided on the very same reading in every run, on the wire
  ~1ms after it instead of up to 235ms - on the body a median 10 degrees sooner (p90 23), never later; the return FRONT
  unmoved (291 vs 292 degrees, the projection already corrects age); no run swaps more. The landing itself (the engine's
  ~0.25s to form a new print) is the engine's. **Not measured live yet** - the next TEST session's `oa` should read under ~100.
  **Measured live 2026-10-09** (records `mv0o1l3b` shirt, `mv0o42ul` shorts): `oa` 2-52ms on every tick (was 190-215).

### 2.41 Each image its own pace; the picture's pace (2026-10-09) - REVERTED 2026-10-10
**Reverted with the necklace sentence** after the owner's 10-10 measurement ("what you did broke it - put it back"): the shirt
rendered a bare chest after the turn (the sentence, §2.38) and the shorts session opened on the shopper's own shorts for
2.4s - a session whose orientation link and wire stalled before the reveal (`link-ping` 1397ms, a write waiting 2147ms),
not shown to come from these changes, but reverted with them on the owner's call. `PLAYOUT_DELAY_HINT` is 0.08 again and the
pace is the session's median again. What was measured, kept for the next attempt: the shorts session's own `out-stats.pace`
(150ms buffer) read the engine's RTP spacing even (p90 124) and the ARRIVAL bursty (p90 182) - the network, which a buffer
is for; the shirt session read our INPUT bursty (p90 154, camera at 22 fps) - our main thread. What it said:
"The shirt works well but it doesn't feel smooth - make it smoother; and the shorts went crazy at the end and went away at
the wrong time." Two TEST sessions on the preview (records `mv0o1l3b` PEAK, `mv0o42ul` basketball shorts, clip 10:53).
- **The shorts' return (`engineAckEstimate(key)`, app.js THE ENGINE'S PACE):** the FRONT went out on the projection at a pace
  of 592ms - the session's median, pulled down by the BACK's ack (597ms, 222 KB) - and took 721ms (316 KB), as its own sends
  at connect had (684-709). It landed ~130ms late: the rear photo's shorts on a body coming round (~314 degrees for a 280
  aim) - the distorted frames at 3.96-4.03s of the clip, CHICAGO only at 4.06. Acks are now kept per reference side
  (`applyGarment` passes `paceKey`, its frozen angle) and the tick sends the pace of the image the NEXT swap sends (the front
  on the back leg); an image with none yet falls back to the session's. Replayed on the record: the FRONT goes out at 2.87-2.91s
  instead of 3.00. On the PEAK tee (76 vs 70 KB, the same acks) nothing moves. Browser only - the engine reads `lat` as before.
  `return-side` §5.8-§5.9d.
- **The picture (`PLAYOUT_DELAY_HINT` 0.08 -> 0.15, config.js):** every presented frame of the owner's clips: the ~10 fps
  render arrives in bursts - two frames 25-45ms apart, then 170-230ms (p90 140-170) - 10 fps on average, 5 in the gaps; and
  one 0.5s output stall in the shirt session. 80ms held back less than one gap; 150ms holds the p90 one, at ~70ms more between
  the camera and the screen (where a swap lands on the BODY is the engine's camera time and does not move). The top of the
  range `image-first` pins.
- **THE PACE OF THE PICTURE (app.js, TEST sessions only):** which of four places makes the bursts decides whether the buffer
  can absorb them - our camera frames (the throttle's setInterval shares the main thread with the pose model), the engine's
  spacing (RTP timestamps), the network (arrival), or the screen. `out-stats.pace` = { in, rtp, recv, show } as [p10, p50,
  p90, max] ms, plus `jb` (the buffer). Bursty `in` -> fix our input pacing; bursty `rtp` with even `in` -> the engine's;
  even `rtp`, bursty `recv` -> the network, which the buffer is for. `picture-pace` (14).
- **Not measured live yet:** both. The next TEST session's `out-stats.pace` and its return landing are the check.

### 2.42 The full look in AI Auto - the shirt and the shorts together (2026-10-10/11)
"Make sure both work well at the same time" (the owner chose a full look; one real session for this second attempt).
- **What was broken:** `applyLook()` skipped the stitch for AI Auto, so a look of two garments with back photos sent the TOP's
  photo alone; and on FOX there was no way to assemble one ("Complete the Look" typed the store catalog by words in the image
  URL, which FOX's numeric file names never carry).
- **THE GARMENTS YOU TRIED (localStorage `pear_tried_garments`):** a garment is remembered with a VERIFIED gallery (the
  classifier's verdict, or a room opened already classified), per store; "Complete the Look" lists the other region's first.
- **AI AUTO STITCHES TOO (`lookHalfFor`, `prewarmLookComposites`):** one composite per side (both fronts / both distinct backs),
  frozen before any await, built when the look forms.
- **FIRST ATTEMPT, MEASURED AND REPLACED (session `mv3frez7`):** 1024x2048 black-barred "TOP"/"BOTTOM" panels - the PEAK front
  rendered, the shorts never did, and the ~0.6 MB back composite took 1,269ms to acknowledge (single photos 300-500ms): no back
  print through the back view, the print on the chest at the end. The session before (`mv3f87ox`) painted a striped strip of
  the reference into the scene.
- **THE OUTFIT SHAPE (`outfitLayout`, 2026-10-11):** what a product photo of an outfit looks like - the top cut to its band with
  its hem on the seam, the bottom cut to its band under it (layered under the hem, ~3/4 of the top's width), one backdrop (the
  top photo's own corner), no bar, no labels, 768x1152 JPEG 0.88: 82/68 KB for PEAK + CHICAGO front/back (rendered locally from
  the real bands before any session).
- **THE BOTTOM'S BAND (`lib/garment-box.js` v2):** the v1 bottom bands were the white tee above the waistband on both CHICAGO
  photos ([0, 0.15]) - the model was handed the 2048x3072 original; at 600 wide the front came back 0.07-0.50. A Shopify photo
  is now analysed 768 wide (`analysisUrl`), a bottom keeps a quarter of its box below the hem and 3% above, and the version is in
  the memo key (v1 answers are never served again). This also fixes the rear-photo MASK for bottoms (§2.38), which used the same
  wrong band. **v3 (the same day):** v2 still boxed the tee ([0, 0.14] / [0, 0.17] at 768 wide, temperature 0) - the model's
  LABEL fails, not its boxes - so it is asked for both garments' boxes at once and the region is taken by POSITION
  (`pickRegionBox`: the lower-body garment is the lower box).
  **It still failed on CHICAGO** (v3: one photo no lower box at all, the other [0, 0.17] again) - so a lower-body band ending in the
  top 30% of the photo is IMPLAUSIBLE and no band (`BOTTOM_MIN_HEM`): the rear mask sends the photo whole (v1-v3 would have painted
  the shorts out), and the look shows the bottom's photo top 65%, 18% of it tucked under the shirt's hem (the tee under it, the
  lettering not). The API now returns the model's raw box(es) (`raw`, `both`).
  **v4 - the actual cause, read off those raw boxes:** the model DID box the shorts in `lower_box_2d` on both photos ([112, 238, 494,
  792] and [163, 184, 375, 825]) but also answered a `box_2d` of its own ([] / the tee), and `pickRegionBox` read the stray field
  first. The two garments' boxes win now; v4 keeps the wrong v3 answers out of the cache. The plausibility guard and the tuck stay
  as the fallback.
- **The card (`lookViewThumbs`):** a full look shows four views - each half's front and back, as the swaps send them (a half
  with no back says "אין גב"); and "Custom upload" only for an uploaded crop - a store product reads "Store item".
- **THE VERDICT IS FOR THE ROOM'S OWN GARMENT (2726ee2)** and **THE EARLY VERDICT (24d9abf)** - two listener bugs found on the
  way (the shorts' verdict written onto the shirt just added: "it measured the shorts twice"; a verdict on the size screen
  dropped, the gallery's second photo going live as the back).
- **THE LOOK'S NO-OP (the one real session of the outfit shape, record `mv3hkkb2`: connected, never revealed):** `applyLook()` had no
  "unchanged" skip, so the re-anchor (every REANCHOR_MS) re-uploaded the whole composite - 8 and 5 uploads before the 19.4s / 12.7s
  reveals of the first attempt, the back swap queued behind them; with the outfit's ~350ms acks the wire was never quiet long
  enough for the reveal gate (17 uploads, torn down). Same side + same prompt now sends nothing. Verified through the source
  room's mock engine with the visual fixture's person as the camera: revealed 3.2s after connect, no upload while square to the
  lens, the back composite at 50 degrees, the front at 297.
- `full-look` (47), `garment-box` §7. The look prompt is unchanged (`trace:prompt` identical).
- **s6/s7 never revealed - THE MEASUREMENT RIG, not the room (2026-10-11).** Both look sessions had no camera vote for 60 ticks
  and no output frame. Replayed for free before go-live: a `<video>` attached to the camera track the way the orientation
  watcher attaches got 0 frames in 3s - on a single garment too. The rig's camera (a recorded clip drawn on a canvas,
  `captureStream(30)`) emits only on the page's rendering updates, so a consumer attached later could starve; a device camera
  does not. The rig now writes one VideoFrame per tick to a track generator (92 frames in 3s). The room's own engine input
  (`captureStream(0)` + `requestFrame()`) was never affected. Two billed sessions were lost to this.
- **THE LOOK'S BACK IS PRIMED; ITS FLOOR IS ITS FRONT OUTFIT (2026-10-11, session `mv3j8ba0` - the look rendered: the PEAK tee with
  its print over the CHICAGO shorts with their lettering, the stripes at the side; the back view plain).** Two look-only gaps:
  `primeBackReference()` was "not for a look", so the back composite went out cold on the turn (acked 2,399ms / 1,269ms / not
  at all in the 3.1s left) where the primed single garments took 305-355ms; and the floor was the TOP's packshot, so go-live's
  first `applyLook()` was a new image and the looks revealed 7.0-14.2s after connect against 5.5-5.7s. Now a look primes its back
  composite (the cached Blob the turn sends, the look prompt; nothing when no half has a back of its own), and
  `resolveLookFloor()` seeds the session with the front outfit composite (60-85 KB) and the look prompt - recorded on the wire,
  so go-live's first look apply is the no-op - falling back to the top's packshot when the composite is not ready in
  `LOOK_FLOOR_WAIT_MS`. Mock engine: initialState = the front composite, the back primed, the turn's back the same Blob, revealed
  3.2s. `back-prime` §5b-§5d, `full-look` §8 (two mutations caught). Single garments are untouched.
  **Measured through the real engine (e25e250, record `mv3kfd8t`, the rig's recorded 360 as the camera):** the back composite
  primed at connect (acked 398ms), revealed 5.58s after connect (s8: 7.04), the turn's back acked in 458ms and rendered 470ms
  later (s8: not acknowledged in 3.1s), the front back in 483ms, no output stall. Frames: the PEAK tee with its print over the
  CHICAGO shorts with their lettering; the shirt's back print on the back view; plain sides; the front print back at the front.

---

### 2.43 The UI at every device size - an audit, layout only (2026-10-11)
"Change nothing in how it works - go over the whole UI and make sure it works well, the same UI, on every device." A
read-only pass over every room state (identity, size form + cookie banner + terms, fitting, the look, the camera guide,
preview + timer, loading, live, after the session, OTP, locked) at 14 viewports (280-1920px, phones, the store's
480x820/480x680 frame, tablets, laptops) in Hebrew and English through the mock engine, measuring horizontal scroll,
unclipped overflow, covered controls, cut text and tap targets, plus the widget on the real FOX page. Fixed, CSS/markup only:
- **The language switch covered Screen 1's step row** up to ~550px (every phone and the store's 480px frame: "...1 of 2 ·
  Size" in English, the percent hidden in Hebrew) and in the Hebrew two-column layout up to ~1090px. The row reserves
  `--hdr-gutter-l` less its own left offset (style.css, THE LANGUAGE SWITCH'S CORNER - two formulas that follow the
  column geometry; measured at 48 width/language points, 0 overlaps, 0 padding where none was needed).
- **The replay panel scrolled the page sideways** on 280/320px phones (its two buttons cannot shrink below their words):
  they stack there (app.js injected CSS, `flex-wrap`).
- **"Retake" was cut** ("tetake" at 390px) and "מדוד שוב" broke in two: the pill keeps its width, the head wraps.
- **The camera guide's pinned button was see-through** over the scrolling steps on 280/320px (in both states - a phone
  keeps `:hover` after the tap that opens the camera, on that same spot).
- **Names were cut at the wrong end** in Hebrew ("... tee", "...O shorts"): the focus bar's label and name are two runs (the
  label gives way first), and every name/email ellipsis uses `unicode-bidi: plaintext`.
- **Add to Cart broke mid-phrase** up to 375px: it wraps between the Hebrew and the English only.
- **"· מדדת" showed in Hebrew in the English UI** (the tried-garment marker): `data-i18n="clTried"` (מדדת / Tried).
- **The widget's close button** was a white x on 15% white - invisible on the room's light header, the phone's only way out
  - and sat on the Hebrew step label: a dark glass disc with a light rim, 36px 8px into the corner on phones, and the room
  keeps that corner on Screen 1 when embedded (`html.pear-embedded`, < 480px).
**Not changed (stated):** the store's own chat (Glassix, z-index 2147482998+) and accessibility buttons draw OVER our
modal (999999) - raising ours would also hide the store's accessibility button while the room is open: the owner's call.
The 280px header (the pear glyph touches the pencil) and the 280px Add to Cart (three lines) are left as they are. Full-page
screenshots show `.reveal-up` sections blank until scrolled - an artifact, not a bug. In demo mode the session ends on the
locked screen on wide viewports - the demo gate, not layout.

### 2.44 Liquid Glass - one material, one press, one thumb (2026-10-11)
**The look below was replaced on 2026-12-23 (§7.37);** kept for its findings (sticky touch hover, press timing, untranslated labels).
"Every button in one premium Apple style; whatever you press and drag works the same; no emojis; pressing should sink in
like a bubble, not this light; Apple's fonts" - with four Liquid Glass references. The look lives in ONE layer at the end of
`style.css` ("LIQUID GLASS - ONE MATERIAL, ONE PRESS, ONE THUMB") and the motion in `lux-interactions.js`; no control's
behaviour changed.
- **The face:** `--font-ui` is the system stack (SF Pro / SF Hebrew on Apple; Inter + Heebo elsewhere - SF may not be
  served to other platforms). Every button too; Urbanist is no longer loaded.
- **The material:** clear glass for every button (frost, a bright top lip, a hairline rim, inner depth, a soft drop
  shadow, a specular gradient rim on `::before`), tinted pear glass for the primary actions, dark glass over the camera
  and the replay/lightbox, a near-opaque pear for a primary on a dark card, a muted disabled state.
- **No light:** the hover sheen sweeps, the tap ripple (`mobile-ux.js`, now haptic only), the breathing glows (live card,
  guide step, chosen size) and the hover lifts/spins are gone; the presence lock ring and the garment-detect scan stay
  (they are status).
- **The bubble press (`initLiquidPress`):** held, the glass squashes in (0.955 x 0.925) and darkens inward (`.lg-press`);
  released, one soft overshoot back. On the `scale` property via the Web Animations API, so no button's own transform,
  transition or entrance animation is touched or replayed, and it never intercepts the click. Touch waits 70 ms (a scroll
  is not a press); a quicker tap still plays the whole bubble; a cancelled press settles back with no pop.
- **One thumb (`initLiquidThumbs`):** language, fullscreen, gender and timer share one glass track and one lens thumb: touched
  or dragged it swells past the track and clears (`.lg-touch` / `.is-dragging`); moving, it stretches along its motion and
  narrows across it (measured speed -> `--lg-sx/--lg-sy`). Drawn on the thumb's `::before` - each control's own drag/snap
  code still positions the thumb (a `scale` on the thumb itself would scale its translation). The watcher writes only while
  the thumb moves, so its MutationObserver cannot keep itself alive.
- **Icons:** every emoji in the room became an SF-Symbols-weight line icon (`.lg-icon`): camera, video, stop, plus, check,
  circular arrow, download, close, magnifier, lock, shirt; the emojis in the toasts are gone.
- **Found on the way:** four Hebrew-only labels in the English UI (the look's view labels, its type line, the focus bar's
  size word, "recommended") are `data-i18n` now; Add to Cart stacks its English under the Hebrew like Go Live.
- Measured: the device audit (168 states, 6 sizes, both languages) - no horizontal scroll, no overflow, no covered control;
  the press sampled frame by frame (mouse hold and finger tap; the click still lands); unit suite, `qa:visual` 40/40,
  build, `trace:prompt` identical.
- **Then, reported with a screenshot: "the download button is hard to see; resting on a button with the mouse or on a phone
  doesn't feel good".** (1) The Download rule never applied: the shared tint rule's `:is()` carries the weight of
  `.pear-sz-btn.is-active` (0,2,1) and outranked it - it is scoped to `#pearReplayZone` now (solid pear glass, dark label);
  Add to Cart's success state got the same treatment. (2) Many buttons had their own `:hover` outside any hover query (a
  lift, another tint, a ring) and a phone keeps `:hover` after a tap: style.css 3b answers once for a mouse (brighter glass,
  deeper shadow) and once for touch (no hover at all), at an id's weight (`:not(#_)`). (3) Hover, press and release are one
  state machine on the `scale` property, always started from where the glass is: a mouse lifts it (1.025), a press sinks it
  from there, a release springs back to the lift or to rest; a finger sinks it at once, a scroll settles it quietly, and a
  tap quicker than the sink plays the whole bubble. Keyframe easing per segment - one easing over the whole run had raced
  through the sink in ~40ms. Sampled: hover 1 -> 1.025 in ~320ms; quick tap 0.955 x 0.925 at ~200ms, out to 1.02 x 1.04, rest
  by ~740ms; a tapped button reads identical before and after (no sticky hover).

### 2.45 The suggested size - a body in a gap of the chart (2026-10-13)
"183cm/73kg says there is no size - absurd. When there is no exact size, suggest the closest one and say it is a
suggestion." The genuine-fit rule (height AND weight inside one row) left gaps between rows: the letters chart answered
"no match" for 65% of realistic adults (150-200cm, BMI 18-32) - short and tall-slim shoppers above all.
- **THE SUGGESTED SIZE (`computeSizeVerdict()`, `lib/sizing.js`):** a body that fits no row of either chart is offered its
  NEAREST row by `coreHwPenalty()` when it is within `APPROX_MAX_PENALTY` (40 = 20 cm/kg out in total), the verdict says
  `approx: true`, and the room labels it `resultLabelApprox` ("No exact size for you. Suggested size:"); Continue opens.
  The nearest chart says adult or child first; an adult-only product then asks the adult chart alone (a petite adult);
  a kids-only product never gets a size for a body nearest the adult chart (no match, as before). A body that fits ONLY
  a kids row on an adult-only product (169/53 - 2kg under S) gets its adult row within `APPROX_CROSS_MAX_PENALTY` (20).
- **What did not move:** a body above the chart's ceiling is still "overflow" (no bigger size), a body far from every row
  (135/75) still "no match"; `bodyCategory` is never set from a suggestion (it stays or becomes null), so the kids/adult
  guard never blocks on a guess (§2.5). Proven against the previous module over 1,675,359 verdicts: 155,364 changed,
  every one "nomatch" -> "ok" + approx; no "ok", "overflow" or "invalid" moved. `size-fit-pin` re-pinned.
- Letters chart after it: 2.5% of those adults without a size (was 65%), all of them overflow or far from every row.
  **Worker deploy** (`lib/api-version.js` changed) - until then the room takes /size from the origin.
- **The same day, "152cm/77kg is suggested XXL":** the store chart's decision (§2.5b) read an ESTIMATED 110cm chest and
  said XXL. Now (1) the store chart never decides a suggestion (`approx ? null : storeChartRecommendation(...)`), and
  (2) the nearest row is measured by `approxPenalty()` - 1 per cm of height, 2 per kg of weight (width is what has to
  close; height mostly moves the length) - never past `APPROX_MAX_HEIGHT_MISS` (20cm), a tie to the nearer height.
  152/77 -> M, 183/73 -> M, 135/75 still no match. Against the first cut: 59,409 verdicts changed, every one a
  suggestion (which size, or 84 now "no match"); no exact fit moved. Letters chart: 2.1% of adults without a size.
- **Then the owner's rule: "every person gets a size, unless bigger than XXL or smaller than S".** The 20 cm/kg limit
  left the short-and-heavy (160cm/100kg) without a size. Now `nearestRow()` offers every body inside the chart its
  nearest row; only a body above the ceiling ("overflow") or SMALLER than the smallest size - below it on height AND
  weight, or more than `APPROX_SHORT_MAX` (15cm) shorter - gets none (on a non-adult-only product the kids chart is
  then asked). A kids-only product asks the kids chart alone. Checked on every chart over 100-230cm x 15-160kg: every
  "no match" is smaller-than-the-smallest, every size is one the product sells.
- **Then (2026-10-14): "smaller than the smallest size, he or she - say no exact size and suggest S".** A body smaller
  than the smallest size is no longer "no match": `nearestRow()` returns the chart's SMALLEST row (S, EU 36, waist 28;
  a kids product's smallest kids size), labelled as a suggestion. On a product that is not adult-only the kids chart is
  still asked first (a small body may be a child's). An adult-only product suggests S even to a body that fits only a
  kids row (158/46 - it used to get the kids/adult card); `bodyCategory` becomes null (§2.5). Only a body above the
  chart's ceiling gets no size. Proven against the previous module: every change is "nomatch" -> suggested size.

### 2.46 The verdict in 0.7s, and it reaches the room - three bugs that ship together (2026-10-14)
Found measuring the FOX shorts 1154009415 on production: the go-live button stayed busy 11-25s after the camera opened,
on a product whose every photo was already classified. POST /api/classify-images took 18-22s, GET /api/garment-category
answered a cache HIT in 3.4s (/api/health 0.33s).
- **THE CACHE READ THAT TOOK 3s (`server.js`, garment_cache):** production's table lacks the v8 columns, and every read
  and write rediscovered that one failed query at a time (§2's schema-adaptive fallback), each failed read asked twice
  (canonical_url, then image_url), nothing remembered. Now a column a NAMED missing-column error reports is remembered
  for `GARMENT_CACHE_ABSENT_TTL_MS` (10 min) and never selected or written again in that time (an unnamed error's guess
  never is); the image_url retry runs only for a missing canonical_url; classify-images reads all photos' cache rows at
  once (misses are still classified one at a time). Measured on the preview: 0.65-0.70s, identical verdicts.
  `garment-cache-age-group` §6 counts the queries.
- **That exposed two latent bugs - the server fix MUST NOT ship without them:**
  1. *The widget's verdict was posted once* (`postVerdictToRoom()`, `pear-widget.js`): faster than the room document, it
     went to an iframe still on about:blank and was dropped; the gate (?classify_pending=1) sat out 30s and the session
     went live on the DOM-order guess - here the close-up FRONT photo as the back (record mv7xcssg: the front's crest on
     the back view). Now the newest verdict is posted again on every "load" of the room. `ready-signal-signals` §6.
  2. *The room lost a verdict that landed on the size screen* (`resolveClassifyGate()`): its unconditional repaint read
     `null.type` with no garment yet - a throw inside the listener before THE EARLY VERDICT was held ("Cannot read
     properties of null (reading 'type')" in production's console). And the verdict replayed at `enterRoom()` lands its
     composite while the opening guess's composite builds; that build ended on an early return that skipped the only
     repaint, so the button kept `is-pending-back` (pointer-events:none) for good. Now the release repaints only with a
     garment (a failing repaint never escapes), and the build's end re-syncs the button and the prep overlay.
     `pending-gate`, `eager-composite`. Reproduced and verified with the SOURCE room on the real FOX page, the room's
     load delayed 0/3/6s (scratch harness: the visual server + /api forwarded to a preview).
- **Measured (real sessions, the beige shorts):** production p1/p3 waited 11-15s on the button; the fixed preview p5 0s,
  back = photo 4 (masked, primed, ack 419ms), front back at +3.6s, 9fps, no stall, lag 0.8s - front, sides (the stripe
  and lettering), plain back, front again all correct. No Worker deploy: nothing in `lib/` changed.
- **Seen in the same round, not fixed:** an output freeze of 3.6s through a whole turn (p3, production - the engine or the
  downlink; the rig now records inbound frames/loss/freezes); a 300KB reference re-send acknowledged 5.7s late that held
  the wire past the window (p2, the CHICAGO shorts - the ack watchdog of preview-oct8 covers swap writes only); the
  front render lighter than the back on this product (cream vs tan - the colour jump at a swap, the sides plan). The
  engine refused every session 2026-10-13 17:16Z to ~09:00Z 10-14 (1011 through the edge, every product) and has worked
  since; the edge maps the engine's policy close (1008) to 1011, which hides the reason - a Worker change.

## 3. Cross-file lockstep

These have **no shared module system**. Copies must be edited together, in the
same commit. Whichever is wrong is the one that wins.

| Logic | Copies |
|---|---|
| URL canonicalisation | `pear-widget.js: canonicalPhoto` ↔ `app.js: canonicalImageUrl` |
| CDN size-suffix strip | `pear-widget.js: upgradeImageUrl` ↔ `app.js: canonicalImageUrl` |
| Composite layout (front left, back right, labels below panels) | `pear-widget.js: createGarmentComposite` ↔ `app.js: createGarmentComposite` |
| Backdrop sampling | `pear-widget.js: sampleBackdrop` ↔ `app.js: sampleBackdrop` |
| Garment title → category, incl. `FABRIC_AMBIGUOUS` | `pear-widget.js: detectCategory` ↔ `app.js: classifyGarmentTitle` |
| Resizer detection | `RESIZER_RE` in both |
| CDN transform in the **path** (`/images/w_1880,f_auto,q_auto/…`) | `pear-widget.js: upgradeImageUrl` ↔ `app.js` ↔ `server.js` ↔ `scan-store.js: canonicalImageUrl` — **four** copies |
| `srcset` parsing (split on whitespace, never on `,`) | `pear-widget.js: largestFromSrcset` ↔ `scan-store.js: largestFromSrcset` |
| Decorative-image keyword list | `pear-widget.js: EXCLUDE_SRC` ↔ `scan-store.js: EXCLUDE_IMG_SRC` |
| Trust-tiered exclusion + name corroboration | `isExcludedSrc` / `nameEchoesProduct` in `pear-widget.js` ↔ `scan-store.js` |
| Raw size-chart wire (`raw;` + candidate tables, U+001C–U+001F separators) | `pear-widget.js: encodeRawSizeChart` ↔ `lib/sizing.js: decodeRawSizeChart` (`size-chart-overlay` §4 round-trips it) |
| Size-chart sanity clamps (cm) | `lib/sizing.js: SIZE_CHART_CLAMPS` (the reader, per column) ↔ `lib/sizing.js: STORE_CHART_CLAMPS` (the overlay) ↔ `lib/store-size-charts.js: STORE_CHART_CLAMPS` (stored charts, re-applied per read) ↔ `scanner/size-chart-reader.src.js: SIZE_CHART_CLAMPS` (the scanner's reader) |
| Size-token plausibility (`isPlausibleSizeToken`, `SIZE_TOKEN_ALPHA_RE`) | `pear-widget.js` (the size-list scrape; copied into the generated scanner parser) ↔ `lib/sizing.js` (the chart reader) |
| Store host key (`store_size_charts.store_domain`) | `canonicalStoreHost` in `pear-widget.js` ↔ `app.js` ↔ `lib/store-size-charts.js` ↔ `scanner/size-charts.js` — **four** copies |
| Brand domains and the limit's kinds (`normalizeDomain`, `LIMIT_KINDS`) | `lib/brands.js` here ↔ `lib/brands.js` in **pear-admin** |
| Size-guide reader, two runtimes | `lib/sizing.js`'s grid reader (the live widget chart) ↔ `scanner/size-chart-reader.src.js` → **generated** `scanner/size-chart-parser.js` (stored charts; `npm run sync:size-chart-parser`) - `size-chart-parser-sync` §3 runs one fixture set through both |
| Centimetre/inch unit regexes (`SIZE_CHART_CM_RE`, `SIZE_CHART_IN_RE`, `SIZE_CHART_DECLARED_IN_RE`) | `pear-widget.js` (caption tier + the inches/cm twin) ↔ `scanner/size-chart-reader.src.js` ↔ `lib/sizing.js` (cell/header tier) - `size-chart-shared-fixes` §0 |
| The page's grid finder (`sizeChartGrid` incl. ARIA div-grids, `sizeChartTables` twin collapse, `sizeChartIsGridEl`) | `pear-widget.js` (the live collector) ↔ `scanner/size-chart-reader.src.js` (the scanner) - `size-chart-shared-fixes` §0 asserts the same text |
| Garment region classifier (`isBottomsGarment`, `BOTTOMS_TOKENS`, `TOPS_TOKENS`) | `app.js` ↔ `lib/prompts.js` (server copy honours the browser's verdict; asserted identical by `prompt-engine` §2) |
| Orientation knobs the browser forwards vs the knobs the engine reads | `app.js: ORIENT_KNOB_KEYS` ↔ `lib/orient-engine.js: ORIENT_KNOB_KEYS` (`orient-engine` §2) |
| Orientation values both halves need | `ORIENT_YAW_FRESH_MS`, `PRESENCE_PROMPT_YAW_SUPPRESS_DEG`, `ORIENT_EARLY_TURN_DEFAULT_SPEED` and the `?early_turn_speed` parse (`ORIENT_EARLY_TURN_MIN_SPEED`) in `app.js` (the pose loop, the presence prompt) ↔ `lib/orient-engine.js` (`orient-engine` §2) |
| Prompt facts the browser sends vs the fields the engine accepts | `app.js: PROMPT_FACT_STRINGS / PROMPT_FACT_BOOLS` ↔ `lib/prompts.js: PROMPT_ITEM_STRINGS / PROMPT_ITEM_BOOLS` (`prompt-engine` §3) |
| Apostrophe/geresh fold | `pear-widget.js: normApos` ↔ `app.js: _normApos` ↔ `lib/sizing.js: _normApos` — **three** copies (`numeric-pants-sizing` §7 runs all three) |
| Size tokens (`parseSizeList`, `ADULT_ALPHA_SIZES`) | `app.js` (ladders, `categoryFromSizeRun`) ↔ `lib/sizing.js` (the product rules) |
| Lower-body vocabulary | `lib/sizing.js: PANTS_TITLE_STEMS_HE / PANTS_TITLE_WORDS_EN / PANTS_EXPLICIT_TYPES` ↔ `app.js: GARMENT_CATEGORY_KEYWORDS.bottom / BOTTOMS_TOKENS / EXPLICIT_BOTTOM_TYPES` — a word added to one side only is a miss on the other path |
| Size product evidence the browser sends vs the fields the rules accept | `app.js: sizeProductEvidence` ↔ `lib/sizing.js: sanitizeProductEvidence` (`size-fit-pin` §3) |
| Size ladders (labels only) vs the charts they index | `app.js: CHILD_SIZE_SCALE / ADULT_PANTS_NUMERIC_SIZES / ADULT_JEANS_WAIST_SIZES` ↔ `lib/sizing.js: CHILD_SIZE_CHART / ADULT_PANTS_SIZE_CHART / ADULT_JEANS_WAIST_CHART` (asserted by `numeric-pants-sizing` §5) |

The widget's category verdict is **explicit** and therefore outranks the room's
own classifier. A widget-side category bug cannot be fixed room-side.

**The size-guide parser is the one lockstep pair that is generated, not hand-kept.**
Edit the widget's `@pear-shared:size-token` block or `scanner/size-chart-reader.src.js`
(the reader left the widget with the code hiding, §2.12 - the widget only collects tables
now), then run `npm run sync:size-chart-parser`; never edit `scanner/size-chart-parser.js`
by hand. `test/size-chart-parser-sync.test.mjs` fails on a single-byte difference and runs
one fixture set through the live path (the real widget + `lib/sizing.js`) and the scanner's.
The blocks must stay self-contained (only `d` and `console` are free) — the §2.6 rule, since
the scanner copy runs with nothing around it. The three clamp copies and
the four `canonicalStoreHost` copies are compared by value in
`test/store-size-chart-api.test.mjs`.

**`isExcludedSrc` is trust-tiered — a keyword is the weakest signal, not a veto.**
SVG is refused at every tier (Gemini cannot classify a vector). An image the store
*declared* as the product — JSON-LD `Product.image`, its own product API, the theme's
gallery selectors, `itemprop="image"` — skips the keyword list entirely; pass
`{ declared: true }`. Everything else passes `{ name: productNameHint() }`, where a
token the product's own name explains **and** whose filename echoes that name is
forgiven. A bare one-argument call is the old blanket behaviour and is correct only for
genuinely untrusted URLs. Never widen `EXCLUDE_SRC` to "fix" a false positive — that is
what refused adidas's "Icon" line and every `logo-tee.jpg` in the industry.
It also stays IN THE WIDGET: moving it server-side was measured on 2026-09-26 and opened
the room on a badge / logo / banner with the real photo never sent — several widget paths
choose a single image, and the server cannot repair a choice it never sees (see the note
above `isExcludedSrc` in `pear-widget.js`).

**`canonicalImageUrl` has FOUR copies, not two** — `app.js`, `server.js`,
`scanner/scan-store.js` and (as `canonicalPhoto`) `pear-widget.js`. They are the
cache key for `garment_cache` as well as the front/back identity test, so a copy
that drifts writes duplicate rows that then disagree about front vs back.
`archive/supabase_setup_v9.sql: pear_canonical_url()` is a **fifth, historical**
copy: it is a one-time backfill script, it already predates the SFCC
`sw/sh/sm/sfrm/bgcolor` params and the path-transform strip, and it is not on any
runtime path (the key is computed in JS and passed to Supabase). Do not treat it as
live — but if you ever re-run that backfill, port the current rules first.

---

## 4. Commands

```bash
npm run test:unit        # .test.mjs suite  — the regression guardrail (alias: npm test)
npm run trace:prompt     # prints every string that actually reaches Decart (traces lib/prompts.js)
npm start                # the server (node server.js); npm run dev for --watch
npm run scan             # scanner/scan-store.js over a storefront

npm run qa:visual        # the visual gate: drive a 360 + swap, then score the frames
npm run test:visual      #   …just the agent  (npx playwright test test/e2e/visual-agent.spec.mjs)
npm run inspect:visuals  #   …just the scoring (node scripts/inspect-visuals.mjs)
npm run fixtures         # regenerate test/fixtures/ (generated, gitignored, --force to rebuild)

npm run build            # dist/ — the minified client production serves (§2.11)
npm run qa:visual:dist   # the visual gate against the MINIFIED room (build --qa → dist-qa/)
PEAR_SERVE_DIST=1 npm start   # run the server the way production does, after npm run build
(cd cloudflare/orient && npx wrangler dev)   # the orientation Worker locally (README there; §2.14)
npm run sync:size-chart-parser            # regenerate scanner/size-chart-parser.js (widget token block + scanner/size-chart-reader.src.js)
npm run build:edge-assets                 # the pose model's scrambled binaries for the edge + lib/edge-assets.json (§2.24); then wrangler deploy
npm run scan:size-charts -- <store-url>   # size-guide DRY RUN: coverage report, no keys, writes nothing
npm run capture -- <store-url> [--dry-run] # Phase 2 one-command capture: static -> browser -> image OCR, y/n, save, live check
npm run import:chart -- --host <h> (--url|--html|--image) <src>   # manual import (blocked stores, saved pages, screenshots)
npm run mutation:capture                  # breaks each capture rule in a scratch copy; every mutation must go red
#   how-to for a new store: docs/ADDING-A-STORE.md. Every capture path feeds extractAllSizeCharts()
#   (the shared parser, scanner/size-chart-parser.js) -> buildRecords() -> saveSizeChartRecords(); none has its own parser.
node scanner/scan-store.js --size-charts --save <store-url>   # capture into store_size_charts (needs v15 + Supabase env)
```

`test:api` still **does not exist** in `package.json` — there is no API-health
script. Don't re-add that dead line; if you want a real API target, add the script
first.

**`test:e2e` is also deliberately still absent, and that is not an oversight.** The
browser suite is `test:visual`, under a different name on purpose: `.husky/pre-commit`
stage 4 turns blocking the moment a script called `test:e2e` exists, and a 30-second
Chromium run on *every commit* is how a mandatory check gets commented out. The visual
suite runs once per **push** instead — see §8. If you ever do want it on every commit,
rename it knowingly rather than by accident.

The widget is exercised from inside `test:unit`: `widget-dom`, `widget-combined`,
`stock-dom-scrape` and `size-chart-scrape` load `pear-widget.js` into jsdom and
drive a real injection + modal open.

`npm run trace:prompt` before and after any Layer-A edit. If the output is
byte-identical, the edit changed nothing on the wire — say so.

---

## 5. Definition of done for a fit/back-view change

- [ ] Layer (A/B/C/D) stated
- [ ] If Layer A: `trace:prompt` output differs, and the char total is quoted
- [ ] `npm run test:unit` green
- [ ] Cross-file copies from §3 updated together, if touched
- [ ] Any restored clause is **one** clause
- [ ] The comment block above the edited function is updated to record *why* —
      that block is the only record of what already failed

---

## 6. Style

- Never delete a "THE BUG THIS CLOSES" / "THE ROOT CAUSE" comment. Update it.
- Prefer abstaining over guessing. An unconfident verdict must not outrank a
  downstream classifier.
- `console.log("[PEAR] ...")` is the debugging contract with live merchants; keep
  the prefix and keep messages findable. The production build strips log/warn/group
  lines, so on a live store that contract is served by the support view (§2.11).
- Never log a raw `data:` URL — use `abbrevImg()` / `abbrevUrl()`.

---

## 7. Self-check before reporting anything done

Do this yourself, unprompted, every time — not only at commit time:

- touched app.js in a way that could affect rendering (Layer A/B/C per §1)?
  run `npm run trace:prompt` yourself and read the reachability audit before
  telling me the change is done. If the branch you edited is still marked
  DEAD, say so instead of reporting success.
- touched anything covered by test/run.mjs? run `npm run test:unit` yourself
  before reporting done. Don't wait for the git hook to catch it.
- touched pear-widget.js or app.js copies listed in §3? check the other
  file's copy yourself and flag it if it's now out of sync, even if I didn't
  ask you to look.
- touched anything that changes what the shopper SEES — the reference that
  reaches the wire (Layer B), the orientation that selects it (Layer C), the
  reveal gate, any overlay over `#aiVideo`, the recorder? run
  `npm run qa:visual` yourself and read the findings. §8 is the full protocol.

If any of these come back red, say so plainly and stop — don't fix it by
silently loosening the check.


### 7.1 THE OWNER'S RULE - every change to the room is measured on the real engine, frame by frame (2026-10-15)
"Every time something in the interface changes, Claude has to measure, go frame by frame and make sure everything
works." `qa:visual` (mock engine) and the unit suite are necessary and NOT enough - they never see the real render.
For any change that can alter what the shopper sees (the room, the reference, the orientation engine, the prompt,
the view/crop, the reveal), before reporting it done:

1. **Measure it on the real engine** - the real-session rig (a recorded clip as the camera, the deployed preview, a
   TEST flight record), or the owner's own clip. At least: a shirt alone, pants alone and a full look when the change
   can touch them; a normal and a fast turn when the change touches orientation.
2. **Go frame by frame** over the whole 5s window (a contact sheet at ~0.1s; a zoomed sheet across each transition)
   and check, with the TEST record beside it:
   - **the garment is there from the first frame** (shirt AND pants in a full look);
   - **the garment does not jump** - same size, same length, same sides from frame to frame (no giant shirt, no
     shirt dropping, no width change on a turn);
   - **front/back on every frame** - the front print only while the chest faces the lens, the back print only while
     the back does, the switch at the side view; no front print on the back, no back print on the chest;
   - **re-fitting** - every swap and re-drape lands the right reference and the garment settles (no plain garment,
     no shopper's own clothes, no stuck back - check `swap-acked` for every `swap-sent`);
   - **nothing added** - no jewellery, logos or accessories the reference does not carry.
3. **Report what the frames show, with timestamps**, worse or better than the version before. A change that measures
   worse is reverted first (the owner's standing rule), analysed after.

Credits: a real session spends the owner's render credits. Measure within what the owner approved; if nothing is
approved, say the change is NOT yet verified and ask for the credits - never report it done without the measurement.

### 7.2 polish/view-color, 2026-10-12..15 - tried on this line and taken out (the owner: "go back to the version that worked")
This tree is def1a2b again (main a38357f + the three classify/verdict fixes measured clean in p5). What the week on this branch
tried, so it is not re-tried blind: a portrait view (no giant shirt - measured 0 of 4 vs 3 of 3 wide), a full look's prompt
naming the bottom (l2: the shorts from frame 0), a cold-start nudge as a re-encoded copy, the reveal waiting out a slow nudge,
a fresh session for a slow engine, references downscaled to 640px (g7: faster acks on a weak uplink), a 60-degree early turn,
a head-room presence gate, lag compensation. Measured worse and reverted: a back->front cycle in the reveal hold (l1), no
cold-start re-assert (g1, the print never drew), a prompt-only nudge (g3). The failure behind most lost backs: some engine
sessions accept references slowly once generating (1.9s+ for the first) and then lose the turn's back - see that branch's
history (commits through 82bcadf) and its CLAUDE.md §2.47-§2.55 before changing any of it again.


### 7.3 The references go up before the session - every session's (2026-10-16, measured)
On this tree (def1a2b) three owner sessions in two minutes ran the same code and differed only in the engine's
acknowledgement of the turn's BACK: 0.47s - correct throughout (B); 1.57s and 1.7s - the back landed on the chest or never
(A, C). The TEST-only "ref" mode (`expUploadReferences`: front and back uploaded once at connect through the edge's /f, the
turn sending the engine's file id) in two real sessions: BACK acked 283ms / 289ms, FRONT 286ms / 290ms, the back print on the
back in both. `EXP_REF` is now every session's; `?ref_upload=0` sends the bytes; a failed or slow upload (bounded at 6s before
the prime) sends the bytes. `engine-exp` §1.5. Left open from r1/r2: the return's FRONT goes out on the first reading at or
past the side (SIDE_FIRE 0, lib/orient-engine.js) - one reading late at a normal turn, so a thin strip of the back panel shows
on the side for ~0.15-0.3s (r1 4.21-4.53s, r2 4.42-4.56s); -0.25 landed the front too early on fast acks (7187b26).

### 7.4 The back goes out near the side - the room asks the engine for a 50-degree early turn (60 first; 2026-10-17)
r1/r2 (references uploaded, the back acked in ~0.29s, the output 1.2-1.4s behind the camera): the early turn fired on the first
reading past 40 (49, 41) and the front print left a chest still three-quarters to the lens (r1 2.51s, r2 2.62s). Replaying the
recorded readings through lib/orient-engine.js: with `early_turn=60&early_turn_slow=60` the back goes out at 87 / 89 (r1, r2),
77 (g8, the back print on a chest at 40), and h2 - the clean session - is unchanged at 77. `ORIENT_KNOB_DEFAULTS` in the room
(no Worker deploy; a URL value still wins). `orient-link` pins it. **Measured live, and moved to 50 the same day:** at 60, u1's
early BACK was withdrawn mid-turn (the |yaw| fell back under 60 on the way into the back) and the back print rode the chest;
replayed, 50 avoids both that and r1/r2's early fire. `ORIENT_KNOB_DEFAULTS = { early_turn: "50", early_turn_slow: "50" }`.

### 7.5 The return's pace in a pre-upload session (2026-10-17, s1)
s1 (60-degree early turn, references uploaded): the outbound right (PEAK through the 3/4 view, the back print from the side),
the return late - the back panel on a chest already facing the lens at 4.05-4.28s. Its record, and r1/r2/g9: the order read
-0.03..-0.05 at the side, and the engine's landing projection HELD the front there (an id's ~0.29s ack read as "lands ~240ms
before its send" - LAND_BASE_MS was calibrated when the turn uploaded the image), FRONT went out a reading later on 0.75-0.77.
In those sessions the front landed about where it was sent (s1 +0.01s, r1 0.00s, r2 -0.17s). The room now floors `lat` at
`REF_LAT_FLOOR_MS` (530 - the model's neutral point) only when the session's references went up as ids. Replayed through the
DEPLOYED engine: FRONT at 3.08 / 3.17 / 2.98s (s1 / r1 / r2) instead of 3.42 / 3.52 / 3.48 - scheduled from the reading before
the side, landing just before it rather than on the chest. Tried and taken out the same day: SIDE_FIRE -0.1 with the projection
off (the side reading itself) - return-side's clip landings put two fast turns later (294->299, 305->309); a 450ms schedule
window - one session later (r2). **Measured live, and raised to 700 the same day:** at 530, u2's FRONT went out on the side
reading and landed ~0.1s after its send - a white panel on a chest already turning to the lens (4.30-4.44s); 700 sends it from
the reading before. u3 (normal turn) and u4 (fast turn) at 700: the front clean on every frame.
**Raised to 900 on 2026-10-18 (cc37cb9, the owner: "stronger angles, at once") and lowered to 430 on 2026-11-07 - §7.24.**

### 7.6 The back waits for the body it lands on (2026-10-17, u4)
u4 (a 1.6x-speed turn, the output 1.18s behind the camera): BACK went out on the side reading (order -0.01),
acked in 281ms, and reached a body at ~40-60 degrees - one frame (2.40s) of the back print on a chest still facing the lens. The
engine paints a new reference onto frames it already holds; read frame by frame against each session's lag, a pre-upload
session's back landed 0-0.1s after its send at 0.95-1.03s lag (u2, u3: clean), 0.26-0.31s BEFORE it at 1.18-1.39s (u4, r2 - r2
took PEAK off a three-quarter chest). The lag cannot be read before the turn (the probe needs motion, TEST sessions only), so
`refBackDelay()` (beside `REF_LAT_FLOOR_MS`) sends a pre-upload session's predictive BACK `REF_BACK_DELAY_MS` (200) late - under
the 250ms tick, so the lock moves before the next sample; any newer decision supersedes it. u4's would land at the side (~75-80),
a low-lag session's ~0.2s later (~120, the print from the 3/4 back). The return is untouched. `?ref_back_delay=0` is the old send.
`return-side` §5.8b-d. **Measured live (6c656e2), both on the high-lag side u4 failed on:** v1 (1.6x, lag 1.14s) - decided on the
side reading at 1.52, sent 1.73; v2 (1.0x, lag 1.13s) - decided at 1.78 (~77), sent 1.99. Frame by frame, both: PEAK from the
first frame and through the 3/4 front, the side plain, the back print on the back on every frame, the side plain, PEAK as the
chest comes round - no back print on a chest, no front print on a back. v1's next tick came 200ms after the decision and still
read the front lock: harmless (the trigger is unarmed after its fire - it can neither fire nor withdraw on that tick). The
media send estimate (`avail`, ~470 in u4/v1) is the congestion controller's ramp, not the line: a speed test read 31 Mbps up
beside v1's 479. The "chain" the render draws after a turn is the camera clip's white headset cable.

### 7.7 Pants, the full look, and the chain clause - measured 2026-10-17 (w1-w3, on 6c656e2)
- **w1, pants** (1154009415, the shorts clip): the shorts from the first frame, the drawstrings on the 3/4 front, the side
  plain, the back's MIAMI side stripe from 3.00s, the back plain (no crest), the crest on the front of the leg from 3.99s.
  One faint crest at the side view itself (2.89s), on the swap. Back decided 1.74, sent 1.96 (the delay), lag 0.99s.
- **w2, full look** (PEAK + Chicago shorts 3108650200): PEAK and CHICAGO on the 3/4 front, the side plain, the back print and
  the text-less black back of the shorts on the back, PEAK back as the chest comes round. CHICAGO returns only in part after the
  turn ("CH..") - the engine redrawing the text, not the back (the back has none); l2 (an older look session) ends the same.
- **w3, the chain clause** (`?pear_exp=pass`, TEST-only: DENSE.inpaintLock restored on request, the engine's prompt_ack carried
  it): **the chain still came, 4.43s to the end. Reverted (c46bc82).** The render draws the headset cable as a chain whatever
  the clause; a prompt cannot name it (summoning-tokens). The fix is in the input (the cable behind the back when testing).
- **w3 also found:** BACK went out on a pose SNAP - the order read 0.9 -> -0.31 -> 0.46 across three readings (the shoulders
  "past the side" for one reading at a body of ~55 degrees), |yaw| 4 -> 64 on the same reading, the early turn fired on it, and
  PEAK left a three-quarter chest for a frame (2.40s; no back print on it). The 200ms delay ran (1.33 -> 1.54); it cannot repair
  a decision taken on a wrong reading. Across 48 recorded outbound backs, two fired on a one-reading jump of ~340 deg/s (u1,
  w3); a real turn's steepest was ~230 (w2), but the engine records a real ~305 deg/s RETURN step (sideJump) - so a rate bar
  alone would also drop real readings. Fixed in §7.8.

### 7.8 The snap guard - one mirrored reading is not a turn (2026-10-17, w3)
`poseSnapStep()` (the torso-twist block, measurement only - no Worker deploy): a pose reading whose shoulder order swings from
a chest to the lens (`SNAP_FROM_ORDER` 0.5+) toward the back faster than `SNAP_DEG_PER_S` (260, over at least 200ms, from the
last kept reading) is DROPPED - no order, no |yaw|, no shoulder vote from that inference (`torsoTwistObserve()` answers null;
the pose loop publishes nothing). Never two in a row. The bar sits in the measured gap: of 635 readings in every TEST record
that left a chest to the lens, the real swings topped at 226 deg/s (m1; w2 218, a 1.6x turn 215), the snaps were 299 (u1) and
374 (w3). Only from the front half: the back leg's real 250-300 deg/s steps (the n* fast turns) and the return are never
dropped - a first cut without that bar delayed four fast sessions' FRONT by 0.5-0.6s in the replay. Replayed through the
deployed engine: w3's BACK 1.33 -> 1.98s and u1's 1.34 -> 1.86s, on real readings; the other 46 records and the 13 recorded
360s (4 tick phases) decide exactly as before. `?snap_guard=0` is the old measurement; a TEST record logs `pose-snap`.
`torso-twist` §7. A snap is rare (2 of 48 sessions): a live measurement shows the guard harmless on a clean turn and, when one
occurs, the `pose-snap` event and where the back went out. **Measured (3f37551):** x1 (the w3 setup, normal turn) - no snap, no
reading dropped, clean frame by frame (PEAK through the 3/4 front where w3 lost it). x2 (1.6x) - no snap either, but see §7.9.

### 7.9 Never reveal on the primed back; an engine that stops acknowledging (2026-10-17, x2)
x2 (1.6x turn, no snap): the back print on a chest facing the lens for the first 0.9s, and the back view drawn with the FRONT's
lettering. Its socket log: the prime's back acknowledged in 0.35s, the front sent right after it was in flight as the engine
started generating and was acknowledged **5.3s** later (+0.17s, after the reveal); REVEAL_SETTLE_MAX_MS (6s) had expired, so the
room revealed on the back. Then the turn's BACK (+1.64s) was never acknowledged at all ("Control channel closed" at the end),
every FRONT queued behind it, and the engine rendered the front reference throughout. x1, minutes earlier: every ack 0.26-0.28s.
- **Fixed - the reveal:** `_wireHoldsPrimedBack` (true from the prime's acknowledged back to the next acknowledged image) holds
  the reveal (armFirstFrameBilling's gate (6)) past the settle ceiling, then REFERENCE_RENDER_SETTLE_MS for the front's render,
  up to `PRIME_BACK_HOLD_MAX_MS` (11s from arming, under FIRST_FRAME_TIMEOUT_MS's 15s teardown). `reveal-settle` §1c replays x2
  (the negative control reveals on the back at 6s; the fix after the front's ack + settle); a front in time reveals as before.
- **Not fixed - the stuck acknowledgement:** an engine that stops answering set_image (1 of 16 pre-upload sessions) leaves the
  wire busy; re-sending into a control channel that answers nothing was not tried blind.
- **Measured (9a69687), x3 (1.6x):** the prime and the front acknowledged in time - no hold, the reveal as before, PEAK from the
  first frame; no snap. The back print on the back 2.77-2.89s, then the back PLAIN 3.01-3.23s - the return's FRONT (decided at
  order -0.44, ~244 degrees, +50ms; lag 1.14s) landed ~0.3s early. At 1.6x the back's visible span (~0.4s) is no wider than the
  engine's session-to-session landing spread: of the three 1.6x sessions on the 700 floor, u4 and v1 were clean and x3 lost
  three frames. Every 1.0x session since the floor (u3, v2, w3, x1) is clean frame by frame. A faster-turn tuning trades this
  against the back print riding a chest coming round - measured, not guessed, before any change.

### 7.10 The hem length - "the shirt went into the pants and got smaller in the middle" (2026-10-18, Layer A) - REVERTED
**Reverted the same evening** (the owner's next session, u23, whole body in frame: "it's a crop top" - the tee ending above
the navel). lib/prompts.js and its tests are cc37cb9's again; `trace:prompt --json` is cc37cb9's. The record below is what was
tried and measured on the rig, kept so it is not re-tried blind: on the rig the clause lengthened the front; on the owner's
real body, framed head to feet, it rendered a crop top.
The owner's clip + TEST record (mvdw3304, PEAK, the owner in a regular-length tee over blue track pants - the pants right
throughout): the BACK view rendered the oversized tee at its length, over the hips; every FRONT-reference frame ended it at the
pants' waistband, and on the return (the FRONT sent at order -0.65, landing on a body still showing its back, clip 3.9-4.4s) it
read as tucked in. The front anchors carry the lower-body lock ("Keep the subject's lower body ... unmodified"), the back anchor
does not; a camera hem at the waistband leaves the render the waistband as lower body to keep.
- **The change:** `HEM_LENGTH_LOCK` ("Render the reference's full garment length, its hem hanging freely over the hips.") on
  FRONT TOPS at **P.LOW** - it sheds before every other part, so the size sentence sheds exactly where it did before and nowhere
  new (trace:prompt's ladder). It rides on a structured top at true-to-size and one size up (PEAK: 573/650); not on a plain tee
  (638 before it), a closure top, or the longer size phrasings - a known gap, for a report against a plain tee to decide.
- **Measured** (the rig, the owner's clip as the camera; `?pear_exp=long` experiment, 1944d35, then reverted into the default):
  without it the tee stopped at the waistband (t2); with it, to the top of the thigh as in the store photo, back print and swaps
  unchanged, the pants untouched (t3 - an engine slow to acknowledge, 1.5s; t4 - clean); on the clip that once lost the owner's
  yellow pants, the yellow kept, as without it (yC vs yA). The rig did NOT reproduce the tuck itself (the clip is a render, not
  the owner's own tee) - the owner's next session is the check of that half.
- **Proven:** 157,248 prompt requests old vs new - 151,648 byte-identical, 5,600 differing by exactly that clause (front tops),
  0 other differences, the full look unchanged; `prompt-engine` re-pinned on that. A `wrangler deploy` makes the edge answer
  /prompt again (until then the API version differs and the room asks the origin - prefetched, off the critical path, §2.15).
- **Seen in the same clip, not changed:** 2.4-2.8s the back reference landing on a body still 30-80 degrees from the lens drew
  the tee open on a bare chest - the early BACK the owner asked for ("stronger angles, without waiting"), §7.6's trade.
- **The return's tuck is the camera's, not the clause's** (12 rig sessions on the owner's clip, whose own frames are tucked at
  that moment): tucked in ~half the sessions with or without the clause (t2/N1/N3/N4 vs t4/t6/t7/D2). `?pear_exp=legs` (the
  lock names the legs) kept it out in L1 and L2 - two sessions, and it loosens the lower-body lock: not shipped.
- **The engine drew the rear photo into the scene** (a large back-turned figure at the frame's edge through the back view - the
  10-08 report's failure, which predates the clause) in t5 and L2: 2 of 8 sessions with the clause, 0 of 4 without (`?pear_exp=
  nohem`). The back prompt and image are unchanged by it; not distinguishable at this count. If it shows up in the owner's
  sessions, the clause is the first thing to take out.

### 7.13 Every session starts as the page's first did (2026-10-18)
"The first measurement was perfect - make the rest like it." Three sessions in one page (mve7qrij / mve7rdka / mve7rxzh): the
first learned the shoulder baseline in its own gate and read the shoulder order through the turn (front at the 3/4 view); the
second and third started from the previous session's baseline (1.52 in the third against ~0.6), every live reading fell outside
it, the baseline re-learned mid-turn with no square-on reading left to finish, and the order went stale for the whole turn (age
0.26s -> 2.6s, 7.9s -> 10.7s) - the return fell back to |yaw| and the back stayed on a chest facing the lens. resetTryOnSession()
now starts the twist state (baseline, snap guard, head room) and the pose focus window fresh at every go-live, before the gate -
the state the page's first session starts from. `stream-continuity` §6.

### 7.12 The hem is found in the photo (2026-10-18, u23 "it's a crop top", Layer B)
The real cause of u22's "it got smaller" and u23's crop top was the FRONT-photo mask (d8be678): it painted from the garment
box's bottom edge, 0.874 on PEAK's front, where the tee's hem is at 0.905 - the bottom 3% of the shirt went to the engine
painted over, cut straight across. Asked again the box said 0.941 (jeans left under the hem); the rear photo's 0.920 left ~1%
of them (u23's back view drew light-blue denim on the owner's shorts). `refMaskHemRow()` now finds a TOP's hem in the photo's
pixels - the row where the garment's colour (the median of a strip above the box's edge) stops filling the band's width,
searched 12% above to 8% below the edge - and paints from there; it abstains (the box's edge, as before) on a strip that is not
one colour or a colour that never stops. On the real PEAK photos: 0.905 front / 0.911 back from every box answer (0.874, 0.941,
0.920, 0.895). TEST records' `ctx.ref` carry `hem: "photo" | "box"`. `garment-box` §6h.

### 7.11 The whole body before the measurement (2026-10-18, the owner's rule) - OFF BY DEFAULT the same evening
**On for everyone again since 2026-12-30, with the baseline taught only by the confirming hold: §7.42.** What follows is the first cut.
**Turned off by default** after the sessions that followed it (u23 and two at 21:00): "the back/front got ruined - put it back
as it was, keep the shirt as now". The orientation code was the "amazing" session's (cc37cb9) throughout; the full-body gate was
the one change in the path that feeds it - the owner stood twice as far (a smaller body for the lite model) and the gate taught
the shoulder baseline during the walk back (4 relearns in u23, a baseline of 0.27-0.42 in mve6yryi against ~0.6). `?full_body=1`
turns it on; the default is the torso gate the "amazing" session ran. Before it comes back: learn the baseline only from the
confirming full-body streak, and measure a turn at that distance against the close framing.
"Make it impossible to measure unless the whole body is seen." The owner's last sessions were framed head to thighs; the
go-live gate asked a top for shoulders and hips only. Now `awaitBodyPresence()` asks every garment for the nose, shoulders,
hips, knees and ankles of the primary skeleton INSIDE the image (`FULL_BODY_EDGE` 0.01) - the torso at POSE_MIN_CONFIDENCE, the
head/knees/ankles at `FULL_BODY_MIN_VISIBILITY` 0.5 - and a wait that ends without it returns `"not-full"`: goLive() shows "step
back, head to feet" and opens nothing (nothing minted, nothing billed). The wait is POSE_GATE_TIMEOUT_MS plus a self-timer's
seconds. With no pose model at all the gate degrades as before (§2.5; a face cannot show legs); a model that never answers is
waited out and proceeds. The mid-session watcher keeps the torso rule. `?full_body=0` is the old gate. TEST records carry
`gate.miss`. **Calibrated on the room's lite model** over the clips' first two seconds: shirt1915 and shorts1913 (whole body)
pass every frame (ankles y 0.87, visibility 0.99); the owner's u20/u21/u22 fail every frame (ankles at y 1.05-1.34, u22's knees
at 1.03-1.07); vneck fails on ankles at y 1.10-1.15 with visibility up to 0.81 - the case the in-frame test exists for. The rig's
clips u20/u21/u22/vneck/yellow are cut too: rig runs on them pass `ROOM_PARAMS=full_body=0`. `body-presence-gate` §9 runs it.
---

### 7.14 The garment's facts reach the prompt; a dark brown is not charcoal (2026-10-31, TEST sessions only - NOT YET MEASURED)
The fabric colour, the printed text and the plain-rear verdict come only on the classifier's PEAR_UPDATE_GARMENT, and on the
common path none reached a prompt: the widget's ready signal (the classifier agreed with the photos the room opened on - most
products since §2.46's 0.7s verdict) carried no facts, and a correction whose photos matched returned at `unchanged` before
reading them. So `Fabric:` / `Print:` / PLAIN_BACK_ANCHOR abstained (PEAK #4e3b38, CHICAGO #000000). It was fixed once inside
d6cd8c3 (§2.47, with the whole camera and an add-nothing clause) and went out with that week (§7.2) - never measured alone.
- **The room** (`THE GARMENT'S FACTS, KEPT...`, above the listener's `!front` guard): a TEST session keeps the three facts from
  any verdict; one that lands before the room has its garment is held (`_earlyGarmentFacts`) and applied at room entry
  (`replayEarlyGarmentUpdate()`). A TEST record's `ctx.facts` says what the prompt could name. **The widget's** ready signal
  now carries the facts (the room ignores them in a shopper's session).
- **The engine** (`lib/prompts.js`, `_requestTest`): the room sends `test: true` in a TEST session only; with it
  `colorNameFromHex()` reads a dark colour's chroma relative to its brightness (64 <= max < 128) and knows "dark brown" -
  PEAK was "charcoal", a word that greys a brown tee. Over a 140,608-colour grid the flag changes 1,415: "dark brown" where there was
  charcoal, brown or nothing (351), "olive" where there was nothing (9), and otherwise it abstains where the shopper's namer
  named (1,055: dark tinted greys, browns/burgundies now inside the margin) - never a different confident name;
  near-black stays black (the floor - the first cut stripped "black" from 1,973 colours).
- **A shopper's wire is unchanged:** `trace:prompt --json` byte-identical, `prompt-engine` §1 on its pin; the fingerprint moved
  (the engine file changed), so the Worker is deployed with it. `garment-facts` pins all of it.
- **What a TEST PEAK prompt gains:** front 584 -> 619 chars (`Fabric: dark brown. Print: "PEAK".`), back 506 -> 526.
- **BLOCKED ON THE CACHE (checked 2026-10-31 on production):** a repeat `/api/classify-images` for CHICAGO 3108650200 answers
  `primary_color_hex: null, front_text_ocr: "", back_is_plain: null` - production's `garment_cache` still lacks the v12 columns,
  so a cached product brings no facts and the TEST prompt is the shopper's (an empty text adds nothing). The owner runs
  `archive/supabase_setup_v12.sql` (additive: five columns + a check); rows re-classify on their next visit. Until then the
  measurement shows nothing - `ctx.facts` reads null.
- **v12 RAN 2026-10-31 (the owner, SQL Editor) - and found the next cause, THE WHOLE REPLY (`server.js`):** every pre-v12 row
  was re-classified on its next visit (un-versioned = stale), but CHICAGO's front came back "unparseable" - the reader took
  `parts[0]` of Gemini's reply alone and the answer was cut at `"cue":"drawstring waistband and front-fa` - and that non-answer
  was saved as an uncertain FRONT, no colour, no lettering, AT v3: never asked again. Now `geminiReplyText()` joins every
  non-thought part, `parseGeminiJson()` cuts to the outermost object, a non-answer is saved un-versioned (asked again on the
  next visit) and logs its finishReason/part count, and `CLASSIFIER_PROMPT_VERSION` is 4 so the rows cut since the migration
  are re-asked once. **The logs then showed the real shape (finish=MAX_TOKENS, 1 part, 65,656 chars):** the model LOOPS inside
  `cue` ("...front-fa" then "23 23 23 ..." for ~2 minutes), and re-asking it made every visit to that product wait on the loop.
  A BOUNDED ANSWER: `maxOutputTokens` 4096, `cue` last (`propertyOrdering` + the prompt's template), and
  `salvageGeminiFields()` keeps every field completed before a cut - the verdict, colour and lettering come out before the
  loop. `classify-reply` §1b.
- **ONE READER FOR EVERY MODEL CALL (2026-11-01, `lib/model-reply.js`):** the garment box (`lib/garment-box.js`), the garment
  category (`lib/garment-category.js`), the photo estimate (`lib/body-estimate.js`) and the title category
  (`/api/classify-garment`) read the reply the same way now - every part, the cap, free text last (`propertyOrdering`), the
  completed fields of a cut reply only when the caller's `required` ones completed. The box asks for NO salvage: a cut array is
  not a box. Found on the way: an EMPTY reply was parsed as `null`/`{}` and cached as a real answer - "no box" for a month at
  the CDN, "unknown" category in garment_cache; it is an error now (never cached). `classify-reply` §4 drives each caller through
  a fake fetch (a split reply, a looping cut, an empty one); putting `parts[0]` back in the box fails §4.1/§4.4. Still on
  `parts[0]` - offline tools, not changed: `scanner/scan-store.js`, `scanner/backfill-age-group.js`,
  `scripts/batch-scan-clothes.js`. Seen while checking, not changed: `/api/garment-box` answers in 1.9-5.2s and the room
  waits 3.5s for it (REF_BAND_TIMEOUT_MS), so a cold answer sends the rear photo whole ("no-answer" in four of the 11-01 runs).
- **Verified on production 2026-11-01 (023aab6):** CHICAGO 3108650200 -> `#000000`, "CHICAGO", plain back (5s); PEAK 1824346900
  -> `#4b3a36` (TEST names it "dark brown", the shopper's namer "charcoal"), its long print (too long for `Print:`, so not sent),
  printed back. No Gemini error in the logs. **With facts on the wire the size sentence sheds at +-2 sizes** (front, both
  paths - the engine's existing budget order); a TEST back at -2 sheds it too, where the shopper's (charcoal, 2 chars shorter)
  keeps it. So measure at the RECOMMENDED size; the size steps are a separate question before this goes to shoppers.
- **The check:** a TEST session on PEAK and on the CHICAGO shorts, frame by frame (§7.1) - the colour as the photo, the print
  unchanged, the plain back still plain; `ctx.facts` non-null. Worse on any frame: revert first.
- **MEASURED 2026-11-01 on the real engine (the rig, §7.15; production 0b0f9bf, recommended size):**
  - **m5, CHICAGO 3108650200** (input: the owner in blue/yellow pants; record mvxkmd7q): the wire carried `Fabric: black.
    Print: "CHICAGO".` / `Fabric: black.` + the plain-back anchor; `ctx.facts` {#000000, 7, plain}. Black shorts from the first
    frame (fabric ~#180c0c vs the photo's #131212), CHICAGO on the front 0.4-3.6s, the red/white side stripe 4.0-4.4s, the back
    plain black with its white trim 4.7-5.0s - no lettering on the back. Swaps acked 299/314ms, 6 output fps, no stall.
  - **m4, PEAK 1824346900** (input: the owner in a WHITE tee, a dim evening room; record mvxkivim): `Fabric: dark brown.` on
    both sides, `ctx.facts` {#4b3a36, 136, printed}. PEAK on the chest from the first frame, no size/length jump, the side plain,
    the back print on the back from 4.3s (the BACK sent at +3.0s, acked 334ms); the FRONT went out at +4.5s and landed after
    the window. The fabric reads a WARM very dark brown (~#200e02, red over green over blue), not a neutral charcoal - but much
    darker than the studio photo (#58302b); how much of that is the room's light is not separable without an A/B on the same
    clip without the sentence (not run).
  - Not clean, kept for the ledger: m1 (the input clip already wore a brown PEAK - proves nothing on colour; it also showed the
    red shorts turned light grey through the back view), m2 (the engine's signalling socket closed 1006 0.8s after the reveal),
    m3 (the rig's camera starved - fixed, §7.15). 5 credits in all.
  - **THE PEAK A/B (m6, the owner's call before any shopper change; record mvxmqhoj):** the same clip, product, rig and TEST
    record, every prompt answer with its `Fabric:` sentence taken out by the rig (`--no-fabric`, §7.15). The front fabric:
    #210d01 / #220f01 without the sentence against #200e02 / #200d02 with it - the same colour within 2 of 255, and the same by
    eye. **The sentence does not move PEAK's colour;** the render is darker than the studio photo with or without it (the
    engine on a dim scene, not the wording). m6 itself was a degraded session - the rear-mask service did not answer (photos
    sent whole), the engine acknowledged the back reference after 4.1s and the output froze from ~0.5s (3.8s stalled) - so
    only its front frames compare; its turn shows nothing. 6 credits in all.
  - **So:** no harm seen and no gain shown on PEAK's colour. CHICAGO's lettering/plain back was right WITH the facts, but it
    was not run without them, so their gain there is not shown either. Kept TEST-only until a measurement shows a gain.

### 7.15 The real-session rig lives in scripts/rig/ (2026-11-01)
It was rebuilt twice from a session scratchpad that was wiped. Now in the repo: `scripts/rig/rig.mjs <product> <clip.mp4> <out>
[--dry]` opens the real FOX product page, injects the production widget with `data-pear-key="TEST"` and `data-pear-demo="true"`
(no registration; a fresh browser per run, so demo mode's one measurement is always free), feeds the clip as the camera and grabs
the output every 100ms through the window; `sheet.mjs` (input above output), `zoom.mjs` (a cropped region + its median fabric
colour beside the product photo), `peek.mjs` (what a clip WEARS, before spending a credit). The TEST record is read with wrangler
(§2.16). **Every run without `--dry` is a billed session.** What it took, so it is not re-learned:
- **A visible window, not headless:** headless Chromium here renders and runs the pose model in software; one session's camera
  fell to 1 fps (the page frozen 8s) and the engine got nothing. Headed with the GPU: 30 fps, at most 32ms of main-thread lag.
- **The camera paced without awaits:** one VideoFrame per 33ms tick from the clip's current picture, a write still in flight
  drops the next frame instead of stacking timers; the clip holds its first frame until the reveal, then plays the turn.
- **The store's popups** (`popup-message`, `flashy-popup`) cover the page in a visible window - removed by the rig; the consent
  box is ticked through the element itself.
- **Check what the clip wears first (`peek.mjs`):** every clip in ~/Downloads is an earlier try-on OUTPUT. A brown-PEAK clip
  fed to a PEAK test proves nothing about colour (m1). Pick a clip whose garment differs from the one under test.
- **The network gate** (`check-network-before-measuring`): upload is what a session spends; the rig checks up/down/loss before
  each billed run and does not run on a collapsed link.
- **An A/B of one sentence without a code change (`--no-fabric`):** the rig fetches each prompt answer itself and hands the room
  the same answer minus `Fabric: ...` - every header kept but length/encoding (a kept `content-encoding` failed the room's
  fetch and sent it to the origin). The rig's extra hop can exceed the room's 1.5s edge timeout for an odd request, which then
  comes from the origin: same code, same text, prefetched before go-live. A dry run proves the rewrite (prompts with the colour
  in the request and no `Fabric:` in the answer) before the credit is spent.

### 7.16 The mask's band is waited for until go-live (2026-11-01, Layer B)
Four of the day's six rig sessions sent the rear (and the top's front) photo WHOLE (`ctx.ref` "whole: no-answer"): the room
asks `/api/garment-box` the moment the garment is chosen, but the reference build gave the answer REF_BAND_TIMEOUT_MS (3.5s)
from the ask and then cached the whole photo for the session - and a cold answer takes 1.9-5.2s (a new instance, every
deploy: the memo and the CDN cache start empty). The shopper spends 10-15s on the size screen and the camera guide first.
- **THE BAND IS WAITED FOR UNTIL GO-LIVE (`app.js`, in the band span):** the ask may take `REF_BAND_FETCH_MS` (12s) and
  `refBandWait()` waits for it while the shopper is in the preview; `hurryReferenceBands()` at go-live (before the preload
  awaits the references) and at a photo fit gives any band still out the OLD bound - 3.5s from its ask, so in practice it is
  let go at once - and the photo goes whole as before: **go-live never waits longer than it did**. `relaxReferenceBands()`
  when the session ends, when a go-live opened no session, and after a photo fit. A session that ends another way keeps the
  old bound (today's behaviour). A TEST record's `ctx.ref` says `late` for a band let go at go-live.
- **Pinned:** `garment-box` §9 on real timers (waited for in the preview; the old bound from go-live; let go at once when the
  ask is old; waiting again after the session; a failed ask is null) and where the calls sit; starting in the hurried state
  (the old behaviour) fails §9.1. `trace:prompt` unchanged (no prompt file touched); unit, build, `qa:visual` 40/40.
- **The rig records it:** `scripts/rig/rig.mjs` logs every `/api/garment-box` ask and answer against the go-live press.

### 7.17 The size always reaches the wire (2026-11-01, Layer A, TEST requests only until measured)
Asked: "check that the fit modifier really affects the result - if it drops silently under budget pressure, refitting looks good
in a test and fails at a customer." It did drop. The fit sentence (P.MED) is the first part `fitPrompt()` sheds, and the front
anchors grew after §0's "219-330 free chars, it always survives" figures: on the common shopper path (no colour facts) SIZING
DOWN on any top's front ships no size at all; a closure top or a coat also loses +2; with facts a closure top loses every rung.
Backs and bottoms keep it. True-to-size - the one rung every test uses - always fit.
- **The compact form (`getCompactFitModifier`/`compactFitSentence`):** 29-41 chars, the same five steps, tightness on the
  garment (§2.4). `fitPrompt()` tries a part's third element once before shedding it; only the fit part has one, and only on a
  TEST request (`_requestTest`). A prompt that carries its size today is byte-identical; a shopper's request is untouched
  (`trace:prompt --json` identical, `prompt-engine` on its pin). Not raised instead: `PROMPT_MAX_CHARS` - it is the margin
  under the engine's 226-token hard reject, which drops the garment altogether.
- **Pinned by `fit-ladder`:** all 160 rungs (8 garment kinds x facts x front/back x 5 sizes) end with a size on a TEST request;
  without colour a TEST prompt is the shopper's or the shopper's plus the compact size alone; the wording names the garment and
  never the body. `image-first` and `garment-category-prompt` accept the optional third element.
- **The check:** a TEST session sized down and one sized up on a top's front, against the same session at true size (§7.15's
  rig, `--size=`): the render must move with the size. Then it goes to shoppers.
- **MEASURED 2026-11-01 (PEAK, the white-tee clip, 185cm/86kg -> XL recommended; m4 the true-size reference):** the size reached
  the wire on every dispatch (f1/f4 at M: the full -2 sentence on the front, the compact one on the back; f2 at 3XL: the full +2
  sentence both sides). **On the render it is not visible:** the front of the tee at M, at the true size and at 3XL looks the same
  frame by frame - the engine follows the reference photo, not the fit words. (A pixel width count first said +65% at 3XL; it
  was an artifact - the clip's copied "AI Generated" badge crosses m4's chest - and is withdrawn.) So the compact form stays
  TEST-only: it fixes a silent drop on the wire, but it does not make refitting work. A real size change would have to come
  through the REFERENCE (the image the engine follows), not the prompt - not attempted.
- **Seen in the same sessions, the engine's own failures (not the size):** f1's front was a frozen GIANT SHIRT torso filling the
  frame for 3.5s (m2 at the true size did the same); f4's back view drew the rear photo into the scene as a giant panel beside
  the shopper (§7.10's failure); f3 and one 3XL attempt never produced a first frame (torn down at 15s). With m2 (signalling
  1006) and m6 (a 4.1s acknowledgement, the output frozen), 6 of the day's 12 billed sessions failed on the engine's side.

### 7.18 What a shopper's browser can read (2026-11-01, audited)
Asked: "nothing in DevTools may show the engine's key or any other key; no source maps; are the prompts readable?"
- **`scripts/audit-shipped.mjs`** fetches the deployed widget and room as a browser does (16 files: the page, every script and
  stylesheet, the lazily loaded pose modules, the edge's scrambled binaries) and scans for key-shaped strings (by pattern - it
  never reads a real key), `sourceMappingURL`/served `.map` files, engine words and prompt wording. 2026-11-01: none of any.
- **The engine key never leaves the server.** The browser gets a short-lived engine token minted server-side
  (`tokens.create` with a lifetime, one model and the allowed origins), sealed (§2.24 - obfuscation only, the seal's code is
  public). Fixed the same day: a failed scoped create fell back to `tokens.create()` with NO argument (the engine's default
  lifetime, every model) - now it keeps the lifetime and the model (`token-origin`); and the lifetime is capped at 300s (was
  600 by default, up to 3600 from the environment) - a session lasts at most 90s and the room re-mints 30s before expiry.
- **Prompts (closed by §7.21 once deployed):** no wording in any shipped file (§2.13). The ASSEMBLED prompt still reaches the page at run time - the `/prompt`
  answer and the frames to the edge - because the page hands it to the engine. Hiding that would need the edge to inject it on
  the signalling relay (§2.24); not done.
- **The rig audits the Network tab:** every response body and WebSocket frame of a session, scanned the same way
  (`network-audit.json`, names and counts only). Its first run FOUND A LEAK: `/api/garment-category` answered
  `source: "gemini"` (the verdict's provenance, sent to the page as-is) - it answers `"ai"` now (`classify-reply` §5). Live checks
  after the token fix: the page receives only `{t, exp}`, sealed, expiring in 298s; no key, no vendor word in 40-46 responses and
  129-157 frames per session.

### 7.19 The back in flight holds the reveal (2026-11-01, rig session f2)
f2's engine acknowledged the primed BACK 3.3s after its send - 1.6s AFTER the reveal: the settle ceiling (REVEAL_SETTLE_MAX_MS,
7s) had let the reveal open while the back was still in flight, and `_wireHoldsPrimedBack` (§7.9) only counts from the back's
acknowledgement. The engine then drew the back print on a chest facing the lens (2.0s of the clip). `_primeBackInFlight` /
`primeBackInFlight()` (the back-prime slice) is true from the prime's send to its acknowledgement or failure, and the reveal gate
holds on it exactly as on an acknowledged back - same ceiling (PRIME_BACK_HOLD_MAX_MS, 11s from arming, under the 15s teardown);
a new session starts clear (connectRealtime). `reveal-settle` §1d replays it (the back acknowledged at 9s: without the clause the
reveal opens at the ceiling with the back on its way; with it, after the back, the front and the front's render switch; a back
that never comes is let go at 11s; a 0.3s back reveals as before). Not yet measured live: a slow-ack session is the check.

### 7.20 The garment matrix - a skirt, a button-down, a zip jacket (2026-11-01, rig x1-x3, re-run y1-y2)
Asked: "run a short matrix - shirt, pants, dress, coat, front and back". FOX sells no dress and no coat; the rig (§7.15, synthetic
product pages, the white-tee clip, 178cm/74kg) ran the three garment kinds not yet measured, one billed session each, then the
two fixes were measured once each (y1, y2 - 5 credits in all).
- **x1, the maxi skirt (2501940200):** rendered as WIDE BLACK TROUSERS through the whole window, front and back. Its photos are a
  plain ankle-length straight skirt, front (a side slit) and back. **Tried and REVERTED the same evening - the skirt named a
  skirt (743242d):** `SKIRT_*_ANCHOR`s selected on positive evidence (a skirt word and no leg word) changed "pants/shorts" ->
  "skirt" and "leg profile" -> "hips", TEST requests only. **y1, measured** (record mvy9fdvj, the masks applied, every ack
  243-293ms, 9 fps, no stall): the front still WIDE BLACK TROUSERS (0.3-2.9s, now cut above the ankle), the side and back
  KNEE-LENGTH BLACK SHORTS (3.5-4.7s) where x1 at least kept the length. The noun was not the cause; lib/prompts.js and the
  fingerprint (9d1a4aa564eaae66) are 0999e6f's again, `skirt-anchor` removed. **Not tried, the next suspects:** the lower-body
  size sentence ("clean break at the ankle" - every rung of that ladder is trouser-shaped), and the engine itself - its
  lower-body path may only draw legged garments (the reference was a clear skirt in both photos). Measure one at a time.
- **x3, the zip jacket (4327481085):** three front photos, no back, so the server generated one (`synthesizeBackView`) - a
  **1,594 KB PNG** (store photos are 50-110 KB). The prime held the uplink 4s and failed; the render froze on ONE frame for the
  whole window (2 fps out, a 3.1s stall) - the jacket itself was never seen. **Fixed for TEST sessions (743242d):**
  `lightenHeavyReference()` (app.js, in `garmentBlobCached()` after the rear-photo mask): an OPAQUE PNG over 400 KB goes as a
  JPEG of the same pixels (0.92); a cut-out keeps its PNG. On the real generated rear: 1,594 -> 116 KB, 832x1248 kept, mean pixel
  difference 1/255, 22 ms. `heavy-reference` pins it; a TEST record logs `ref-light` when the photo is fetched inside a session
  (a photo built before go-live shows in the session's `exp-upload`/`prime-sent` kb instead).
  **y2, measured (record mvy9jthb):** `ref-light` 1,368 -> 92 KB; both references uploaded (92/83 KB); the prime acknowledged in
  1,046ms (x3: failed at 4s); the turn's BACK acked 234ms, the FRONT 250ms; 9 fps out, no stall. **The jacket renders from the
  front** - a zip jacket with long sleeves and a collar (x3: a frozen short-sleeve shirt) - its navy nearly black in the dim
  scene (#100901 against the photo's #272935; no `Fabric:` - #2b3a55 has no name). **The back view failed another way, WITH the mask on:** the
  engine pasted the back of the jacket from the reference into the scene as a giant panel filling the left third of the frame
  (3.5-4.7s) - no head, no legs: the masked photo, enlarged - and left the shopper beside it in a black hood over a red body (the
  shorts' colour). The failure f4 showed on PEAK's real rear photo (§7.17), t5/L2 on the rig (§7.10). **First reported here as
  "the photo went unmasked" - WRONG:** y2's `ctx.ref` is empty only because ctx is read at the go-live press and the band landed
  0.9s after it; the deadline (`hurryReferenceBands()`) starts after the presence gate, 9.9s in that session, so the mask applied.
  Proven without the engine: the room's own mask and lightener on the real PNG with the deployed box answer give 1,594 -> 1,368 ->
  92 KB, `ref-light`'s numbers exactly. Read `ref-light.from` or a note after t0, never a missing `ctx.ref`. One session cannot say
  whether a generated rear makes the panel likelier; a normal store JPEG gets it too, so as far as shown it is not the lightening. **Every session since (the owner, after y2):** the TEST gate is gone; the room's fingerprint and the edge are unchanged (app.js only - no Worker deploy).
- **x2, the button-down (2352920100):** no reveal - the engine closed the signalling socket (1011) at 18.8s, after the prime was
  acknowledged. The engine's failure (`engine-failure-modes`), not the garment.
- **First visits are slow:** x1 revealed 78s after the page opened (the room's preload 35.8s), x3 94s (preload 47.8s: the
  classifier, then a fresh rear generation ~27s, then the 1.6 MB download) - every garment-box request timed out at 12s
  (`whole:no-answer`, nothing masked). A second visit reads the caches (y1 16s, y2 20s from the press). Pre-generating rears in
  the scanner would remove it; not done.
- **Also seen:** the zip jacket's title ("ג'קט רוכסן") does not match `STRUCTURED_TOP_TOKENS` (it knows ז'קט, not ג'קט, and no
  "רוכסן"), so its front ships without FRONT_CLOSURE_LOCK - not changed (y2's front rendered closed without it). The sizes the
  room offered (3XL-4XL, 4XL-5XL) are those products' own - FOX's big-sizes line - not a fit bug.
- **Open, the giant panel:** no lever known. A generated rear without a person would not obviously help - what got pasted is the
  garment, not the model. How often it happens on this photo against others is the next thing to measure; a possible signal, not
  tested: y2's `lag-sum` matched 1 of 46 output frames to the camera, the owner's clean session 12 of 48.
- **The owner's own session (record mvyb0x4k, 2026-11-01 22:50 Israel, PEAK, a real camera):** "works well". The record: masks on,
  the back acked 228ms, the front 232ms, 10 fps, no stall. Its frames were not seen (no clip).

### 7.21 The page never holds the assembled prompt (2026-11-02, Layer A plumbing; the words unchanged) - NOT YET MEASURED ON THE ENGINE
Asked: "the page never holds the prompt text". The wording was already server-side (§2.13), but the assembled text came back in the
`/prompt` answer, crossed the signalling socket and returned in the engine's `prompt_ack` (§7.18). `pear-widget.js` has no prompt
code and did not change; `app.js` holds no wording, so there was nothing to delete there - only one function changes.
- **The token (`lib/prompt-token.js`):** `/prompt` answers `pt1.<hash of the words>.<base64url of the sanitised request>`, facts the
  page sent itself. `app.js` treats it as the opaque string it passes around; `samePromptToken()` keeps the first token per hash, so
  every `===` "prompt unchanged" check answers as on the words (two requests can share one wording). Requests, prefetch, memo, and
  `wirePromptSettled()` are untouched, so what goes out and when is the same.
- **The relay (`lib/rt-proxy.js` `makePromptRelay`, `cloudflare/orient/src/rt.js`):** one per signalling socket. Out: token -> words, by
  `lastIndexOf` on the raw text (an image frame is hundreds of KB; the SDK writes `prompt` after the image). In: words -> token,
  because the SDK resolves a prompt write only on a `prompt_ack` whose `prompt` equals what it sent (a FIFO per wording, two writes
  in flight); an engine message quoting the words has them scrubbed. A token it cannot read drops the frame. A plain prompt passes.
- **DEPLOY ORDER IS LOAD-BEARING:** Worker FIRST. A room or origin handing out tokens through an old Worker sends the engine a token as
  its prompt. The reverse is safe: rooms already open keep sending words through the new Worker (their old fingerprint sends them to
  the origin, slower, until main follows), and a cached room with a token works, since it is opaque to it. Previews share the
  production Worker, so a branch preview needs this deploy too.
- **The owner's decision on a shed clause (decision B): allowed, with a record.** `fitPrompt()` names what it sheds
  (`promptWithShedForRequest`, the wire unchanged); at the relay, the moment it really goes out, `shedRecorder()` writes
  `shed:<iso>:<id>` to KV `TRACES` for 7 days - parts, delta, angle, kind, test; no words, no garment; at most 4 per socket. Read with
  `npx wrangler kv key list --binding TRACES --remote --prefix shed:`. `clampPromptForWire()` no longer logs a prefix of the prompt.
- **Proven:** `prompt-token` (33 checks): 2,801 requests x 3 frame shapes reach the engine equal to `promptForRequest()`; no wording in
  a token or its decoded body, an ack, or an error; ack order; forged tokens; the metric. `trace:prompt --json` unchanged, `prompt-engine`
  on its pin. Built files: 0 of 6 key phrases. `audit-shipped` now fails on wording, and checks the live `/prompt` answers;
  `visual-agent` asserts no wording in `/api/` traffic and a `pt1.` token on the mock wire. `rig.mjs --no-fabric` refuses to run: there are
  no words to rewrite.
- **Not proven:** the real SDK against the real engine through the relay - the check is one rig session after a Worker deploy
  (`network audit`'s `promptIn` must be empty). Residual, stated: the token shows the page's own facts; anyone may still send a
  plain prompt through the relay with a valid ticket, as before (§2.24). Hiding the words is not access control.

### 7.22 Back photos prepared before the first visitor (2026-11-02, scanner only) - NOT YET RUN ON A STORE
A product with no rear photo waits on its first visit for a generation (~27s of x3's 94s, §7.20). `node scan-store.js --pregen-backs
<store>` plans, after the scan, which products would get one; with `--pregen-run` it asks the server, through the widget's own route
(`POST /api/classify-images` + `synthesize_back`), so the rear lands in the same durable store and a first visitor reads it like a
second one. `scanner/pregen-backs.js`; no bundle changed.
- **The cost is the image model's, not the render engine's:** one `GEMINI_IMAGE_MODEL` call per generation, at that model's price (not
  measured here, so no figure is stated). Bounds: a plan unless `--pregen-run`; `--pregen-cap` (default 25 products per run per store,
  concurrency 2 - both proposals for the owner); best sellers first (`/collections/all/products.json?sort_by=best-selling`, catalog
  order when a store has no such list); a state file per store (`scanner/.pregen/`, gitignored), and `synthesizeBackView()` reads the
  durable store before it generates, so a lost state file costs requests, not generations.
- **Who is asked:** every photo classified and none a back. Shopify catalogs only (the HTML path has no product grouping); a product
  with a skipped photo waits for a clean scan.
- **A failure costs only the head start:** logged, not remembered, asked again next run; the visitor keeps the on-demand path, which
  is unchanged. The stage runs after the scan's summary, in its own try/catch.
- **Measured:** `pregen-backs` (mutations: skipped counted as front, done ignored, "none" remembered, no priority - each caught). A
  prepared rear (the jacket's, already stored) through production: 0.73s warm, 8.1s on the first call after idle (no generation in
  either). **Not done:** a paid run on a store; and the garment band (`/api/garment-box`) is still memory + CDN only, so it is cold after
  a deploy (y2: 7.7s) - not part of this stage.

### 7.23 The chest comes back - a turn to the side that returns the way it went (2026-11-11, Layer C) - NOT YET MEASURED ON THE ENGINE, NOT DEPLOYED
"A 360 works perfectly, but a half turn confuses it - 90 degrees and back shows the back on the front." The early BACK goes
out at ~50 degrees on the way out (§7.4), for a 360's sake. A look at the side that comes BACK never reads the back half, so
that BACK stayed "pending" and only the vote's two-reading withdrawal (§2.37) could take it off: a shoulder vote for the FRONT
(~50 degrees from square) on a |yaw| under the threshold, twice. Replayed on the 12 recorded 360s played to the side and
backwards again (4 tick phases): the FRONT went out a median ~0.5s (up to 0.8s) AFTER the chest was back at 60 degrees - the back
reference on a chest facing the lens. A turn past ~110 degrees and a full 360 never took this path (the back half confirms the
turn; the return leg's rules send the FRONT 0.1-0.3s before the chest shows), which is why only the partial turn failed.
- **The rule (`makeEarlyTurnTrigger`, THE CHEST COMES BACK):** while an early BACK is unconfirmed, an order reading that has
  climbed `BACK_OUT_RISE` (0.3) above the deepest one since the BACK went out, reads `BACK_OUT_ORDER` (0.3, ~70 degrees) or
  more and under `BACK_OUT_MAX` (0.85), on a fresh |yaw| of `BACK_OUT_YAW` (15) or more and a step no larger than the snap bar
  (0.8), withdraws the BACK on that reading - the existing withdrawal action, asked for on every tick it holds.
- **Why a 360 cannot reach it:** from the early BACK to the back half a 360's order only falls - over every frame of the 21
  recorded 360s (the 12 clips and the 9 sessions of `return-side-clips.json`) the largest climb inside that window is 0.09 - and
  `-ORDER_CONFIRMS` ends the pending there. A mirrored skeleton (+1.0, |yaw| 7 - §2.37) lands past the band, on a square |yaw|,
  with a step past the snap bar: three guards, each pinned. A return too fast to land a reading in the band, a reading with no
  fresh |yaw|, a room that sends no order and `?return_side=0` keep the old withdrawal exactly.
- **Measured on the model only:** the FRONT now goes out a median 51-91ms after the chest is back at 60 degrees on a 90-degree
  look (was 500-517), 105-202 at 75 degrees (was 513); never later than before; one BACK and one FRONT per look; the BACK on the
  same tick. Every orientation suite prints byte for byte what it printed before (return-side's landing models, the pinned
  scripted sessions' hash, turn-yaw-window, turn-hold, torso-twist, head-frame, side-profile). `return-side` §1.22-§1.26 and §4e;
  eight mutations of the rule each fail a check. What is left over: a return fast enough to jump from the side past 0.85 in one
  reading still waits for the second reading (~0.45s worst) - one reading there is what a mirrored skeleton looks like.
- **Only `lib/orient-engine.js` changed** - neither bundle. **Needs a Worker deploy to reach production (§2.14)**, and by §7.1 a
  real-engine measurement first: a 90-degree look and back, a normal and a fast 360, frame by frame. Not done - no credits approved.

### 7.24 The back at the front's size - "the shirt's length goes up and down during the turns" (2026-11-11, Layer B) - TEST SESSIONS ONLY, NOT YET MEASURED ON THE ENGINE
**Every shopper's since 2026-12-23 (§7.39), no longer TEST only.**
The owner's clip (a pink football jersey on terminalx, the turns themselves right): the hem at ~480px with the FRONT reference on
the body, ~439 within one frame of the BACK landing (2.37 -> 2.40s), back down when the FRONT returned (3.27 -> 3.30s) - 13-15% of
the shirt's length, at the two swaps and nowhere else. The store photos: the front a packshot whose garment box is 69% of the
photo's height (0.153-0.847), the rear on a model, 58% (0.243-0.826) - 0.84 of it. Not the mask (the band ends at 0.832, the hem in
the pixels at 0.826 - §7.12 holds). The engine draws the garment at the size it has in the reference. One product, one clip: the
numbers agree, the mechanism is not proven on the engine.
- **The change (`app.js` only - `scaleRearToFront()`, `refScalePlan()`, inside `garmentBlobCached()` after the mask):** a single
  TOP's distinct REAR photo is redrawn with ONE factor (never a stretch) so its garment box has the front box's height, its collar
  on the front's collar row, its middle on the front's middle; the uncovered margin is the photo's own backdrop. The boxes are
  the ones `/api/garment-box` already answers (`raw`, kept for a packshot too - `refBoxRecord()`); no new request for a top.
- **It abstains** (the rear as before): no box for either photo (no answer by go-live), a full look, a bottom, a difference under
  6% (`REF_SCALE_MIN`), a re-encode over 1.6x. Bounded 0.75-1.4x and to what keeps the garment whole in the photo.
- **Gate:** TEST sessions only (`traceEnabled()`); `?ref_scale=1` forces on, `?ref_scale=0` off. A TEST record's `ctx.ref` carries
  `{ did: "scaled", z, dx, dy }`. The orientation engine, the swap timing, the prompt and the front reference are untouched.
- **Pinned:** `garment-box` §10 (the reported boxes -> 1.19x, the abstains, the bounds, the gate, where it sits).
  `turn-yaw-window`'s pre-encode check allows the longer gap between the mask and the heavy-reference step. Unit suite green
  except `cloak` (esbuild's macOS binary in the Linux sandbox this ran from). `qa:visual` NOT run.
- **Next (the owner's idea, not built):** choose the size from a photo of the garment WORN, so the length is the real one and not
  merely the same on both sides - needs the engine's size-to-length response measured first (one garment at three sizes).

### 7.25 The fit read from the model's photo - "the belly looks too big at the start, as if I had a paunch" (2026-11-12, Layers A+B) - TEST SESSIONS ONLY, NOT YET MEASURED ON THE ENGINE
**Every shopper's since 2026-12-23 (§7.39), no longer TEST only.**
The owner, three TEST clips of the pink JUVENTUS jersey on terminalx (2026-11-11 15:20-15:21): the front of the first seconds
drawn ballooned at the stomach; after the 360 the same front sat normally. His direction: "it has to be done by the model's
photo" (asked, and chosen: READ the fit from the photo - not send the worn photo as the reference, which is §2.38's risk).
The fit sentence came from `getFitModifier()`'s table: the size step alone, "perfectly tailored" for every true-to-size top,
"easy relaxed volume through the torso" two sizes up, no word on where the hem ends. **The cause of the balloon is NOT proven**
(the records of those sessions do not carry the size step - they do from this change, `ctx.delta`).
- **The read (`lib/garment-fit.js`, `GET /api/garment-fit`):** one question to the classifier's model per gallery photo - worn or
  not, the view, whole or cropped, `cut` (fitted / regular / relaxed / oversized), `hem` (waist / hip / below-hip / thigh). Nothing
  for a packshot, a close-up, a side view, an unsure answer. Cached like `/api/garment-box` (memo + CDN, never an error).
- **The room (`app.js`, `readGarmentFit()`, from `prewarmOrientationAssets()`):** a single TOP, the gallery the widget forwarded
  (`item.pearImages`), at most 4 asks in order, the first photo that answers wins -> `item.fitCut` / `item.fitHem`, sent with the
  prompt request (`PROMPT_FACT_STRINGS` = `PROMPT_ITEM_STRINGS`, §3). Nothing waits for it; the four prompts are re-asked when it lands.
- **The sentence (`lib/prompts.js`, `getPhotoFitModifier()`, `_requestFitRead`):** starts from the photo's cut, one step per size
  (undersized < close-cut < regular straight-cut < relaxed straight-cut < oversized < very oversized), the hem named at
  true-to-size only. Fabric words only - lies close, hangs straight, hangs loose - never the body (§2.4), never "volume".
- **Gate:** `test: true` requests only (a TEST session); the room's `?fit_read=0` off, `=1` on. A shopper's wire is byte-identical
  (`trace:prompt` identical to HEAD, `prompt-engine` on its pin). A TEST record's `ctx.fit` = `{ cut, hem, view, n }` or `{ why }`.
- **THE WORDS ARE EXPANDED AT THE EDGE (§7.21):** a preview that relays through the production Worker sends the OLD sentence.
  Measuring this needs the test Worker (`cloudflare/orient/wrangler.preview.jsonc`, now with the TRACES binding) deployed from
  this tree and the branch's Preview `PEAR_ORIENT_URL` pointing at it.
- **Pinned:** `garment-fit` (the read, the model call, every rung, the gates, the lockstep). Unit suite green except `cloak`
  (esbuild's macOS binary in the Linux sandbox). `qa:visual` NOT run. The model's read of real photos NOT checked (no key here).


### 7.26 An early FRONT the back votes overturn is a correction - "the back/front should be more consistent, smoother" (2026-11-12, Layer C) - NOT YET MEASURED ON THE ENGINE, NOT DEPLOYED

- **Reported** with two clips (terminalx, TEST). The records: three 360s; two landed on time (BACK acked 201-218ms, FRONT at the
  side). In the third (23:44) the shopper shifted on the spot at the back after one rising reading (-0.96, -0.79, then -0.57,
  -0.77, -0.93): THE LANDING, PROJECTED had sent the FRONT on that reading - at that tick the same picture as the clean 23:42
  turn (-1.03, -0.83) - and the front's logos sat on a back facing the lens. The engine asked for the BACK twice (14356, 14599);
  the room dropped both on the swap cooldown the wrong FRONT had started.
- **The rule** (`lib/orient-engine.js`, `fixEarlyFront()`, outside `step()`): a BACK decided while an early FRONT is still
  unconfirmed by a front vote (the trigger's `pending.to === "front"`) goes out with `resetSwapCooldown` and as a predictive
  BACK, so the FRONT that follows is not held by the cooldown either. Once per 4s. `?front_fix=0` is the rule before it
  (knob lists in the engine and `fitting-room/app.js`, in lockstep).
- **What it cannot change:** only a BACK the engine already decides, and only when it goes out. A 360 whose early FRONT is right
  gets a front vote within a reading or two and no BACK is decided. Proven on the records: `test/return-side.test.mjs` §6
  (fixture `test/return-side-fix.json`), the 9 TEST records of 2026-11-11 replay identically except 23:44, the engine replay
  corpus is byte-identical, `scripts/measure-partial-turn.mjs`: 44/44 full 360s decide tick by tick as before.
- **Not decided here, on purpose:** the early FRONT itself. At its tick the wobble and the clean turn are indistinguishable;
  waiting a reading would land every clean 360's FRONT ~0.2s later.
- **To measure (§7.1):** deploy the test Worker (`cloudflare/orient`, `wrangler deploy -c wrangler.preview.jsonc`), record 360s
  incl. one with a pause at the back; then production Worker BEFORE the merge.

### 7.27 The measurement is 8 seconds (2026-11-24, the owner's decision) - NOT YET MEASURED ON THE ENGINE
"Make the measurement time 8 seconds instead of 5." `LIVE_DURATION_MS` and `VIDEO_LENGTH_MS` (`fitting-room/app.js`) are 8000; the
countdown, the billing stop (`liveDurationTimer`), the recorded clip and `CREDITS_PER_SESSION` (16, was 10) derive from them, and
`#liveCountdownNum`'s placeholder reads 8. Every "5s window" in this file and the code's comments is now an 8s one. Kept on
purpose: `REANCHOR_MS` stays 625ms (`Math.min(LIVE_DURATION_MS, 5000) / 8`), so the first five seconds put on the wire exactly
what the 5s build did. Unchanged: the edge's 90s session cap (§2.32), the token lifetime, the reveal gates, the orientation
engine (no Worker deploy). Unit, build, `qa:visual` 40/40 green, `trace:prompt` byte-identical. The real-engine check (§7.1)
is one session: does the render hold through 5-8s (the engine has never been watched past 5s here), and does the countdown
end with the clip.

### 7.28 The half turn - the return arms when the vote and the order confirm the back together (2026-11-24, Layer C) - REVERTED THE SAME EVENING
**Reverted** at the owner's request ("find when I said everything works perfectly, including the garment's length and the turn, and
do it that way"): the last such approval is 5a0cf16 on 2026-11-12 (the preview, test Worker d2ec3ba1 - after the 11-11 length
report and its fix §7.24); 97089a8's "works perfectly" (11-08) predates the length report. `lib/orient-engine.js` and `return-side`
are 5a0cf16's again; the Worker is rolled back to 1ce110ae (deployed from that tree). Kept: the 8s window (§7.27). What follows is
what was tried, kept so it is not re-tried blind.
"Fix the angles so it works smoothly" - the owner's 17:21:32 clip + TEST record (mwuue58l): a turn to ~130 degrees that came back
the way it went. Frame by frame: the print left a three-quarter chest at 2.75s (an "open shirt" to ~3.0s) and came back only at
4.25s, the chest plain at ~45-60 degrees 4.10-4.20s. The record: the early BACK on the order 0.35 (|yaw| 71); the back vote and
the order's first back-half reading (-0.06 -> -0.53) on the SAME reading, so the vote cleared the pending BACK and the back-half
rule (§2.37) never armed the return; the re-arm needs |yaw| under the return threshold, and the look stayed at 60-89 - the FRONT
went out only on the shoulder votes at 0.71 (12232). `makeEarlyTurnTrigger` (THE HALF TURN): a back vote on a NEW order reading
at or past -ORDER_CONFIRMS arms the return there, unless the re-arm arms on that same tick (|yaw| under the threshold) - so a 360
that reaches the back square arms exactly as before. Replayed: the FRONT on the chest rule at 0.28 (11916), 310ms sooner; the full
360 of 17:21:14 unchanged; `?return_side=0` is the old return. `measure-partial-turn`: 44/44 full 360s tick-identical at peaks
100/120/130/150; the modelled partial turns (228 runs) return exactly as before (their order crosses -0.2 a reading before the
vote does, so the back-half rule already armed them). `return-side` §7 (fixture `test/return-side-halfturn.json`).
NOT changed, the owner's call: the outbound BACK still goes out on the first reading past 50 (§7.4) and lands on frames ~0.2s
older (§2.36) - in this clip on a body at ~52 degrees (the open shirt at 2.75s). `?ref_back_delay=200` (§7.6, off since 10-18)
is the lever; replayed it would land ~70. Deployed: main dae5cc7, Worker 5364c65d (rollback 1ce110ae), verified by replaying
the two records over wss://rt.pear-ai.io/orient.

### 7.29 The garment's size in the reference - "the shirt starts huge and then settles" (2026-11-24, Layer B) - TEST SESSIONS ONLY, AN EXPERIMENT, NOT YET MEASURED ON THE ENGINE
**Every shopper's since 2026-12-23 (§7.39), no longer TEST only.**
The owner (three PEAK/Wings sessions 18:11-18:16 on the 11-12 turn, "the angles are good"): "the length keeps changing - at the start it's
huge, then it settles; I want the garment's size and length not to change at all". Frame by frame (clips + records mwuw6uik..mwuwbmse):
every session opens on a boxy tent-wide tee (hem out to the hands) for ~2.5s, then it narrows to the shirt the shopper keeps from the
turn on - the FRONT sent at ~3s is the very image the session opened on, and the swaps (acked 200-400ms, rendered 210-470ms) landed
right. The start also varies by session: the 17:21 session of the same product opened normal, with the arms down; these three had
the arms away from the body - so the engine's cold state is a likely part of it, which a reference cannot fix.
- **The lever tried (`fitReferenceBox()`, `refFitPlan()`, app.js after `scaleRearToFront`):** a single TOP's front AND rear photos are
  redrawn so the garment's box (the server's) has the SAME height in both - the front's own times `REF_FIT_SCALE_DEFAULT` (0.82) - and
  the same centre; one factor per photo, the backdrop painted. It abstains without a box, in a full look, on a bottom, under 3%.
  TEST sessions (key TEST or `?pear_trace=1`); `?ref_fit=1/0` forces, `?ref_fit_s=0.5-1.2` sets the factor; `scaleRearToFront` stands aside
  while it is on. A TEST record's `ctx.ref` says `{ did: "fit", z, s }`. The orientation engine, the swap timing, the prompt and the
  Worker are untouched (no deploy). `garment-box` §11.
- **Why a guess, stated:** the front is the same image at the start and after the turn, so the reference's bytes are not what differs;
  the factor is the only reference lever left, and 0.82 is a first value, not a measured one. If the start is still huge with it, the
  cause is the engine's cold state and the next levers are the reveal (hold until it settles) and the prompt - neither tried.
- **Measured 2026-11-24 18:38-18:39 (two TEST sessions, 0.82, `ctx.ref` {did: "fit", z 0.82 / 0.814}):** "the length improved". The swaps
  are clean and the angles right: the back print leaves at 2.70s (~75 degrees) and returns at 4.95s (~60), acked 320-394ms, no stall; the
  length holds at the hip. What is left is the TENT - the hem pulled out to the hands whenever the arms leave the body (second clip
  0.8-2.0s, 4.4-6.0s) - plus the shopper walking up to the lens at the end (input, not render). So the default is **0.74** (the same night,
  not yet measured). The wire prompt's "adapt the garment drape to the subject's exact silhouette" (the anchor, P.CORE) is the other suspect
  for the tent and was not touched: prompt clauses failed twice (§7.10, §2.38).
- **The check (§7.1):** one TEST session per value - `ctx.ref` must say `fit`; the start must match the settled shirt, no swap may
  change its size, the back print on the back only. Worse on any frame: off (`?ref_fit=0` is the old behaviour).

### 7.30 Triangle notches at the hem, the hem in the hand, consistency (2026-11-25, two 10:35 sessions, "angles and length good") 
**Every shopper's since 2026-12-23 (§7.39), no longer TEST only.**
- **The notches are invented.** All six store photos of the Wings tee (fox 1824132400) have a straight hem, front and back: no slit,
  notch or hole. The clips draw a triangle at the side of the hem while the BACK reference is on (second clip 3.6-6.0s). A TEST-only
  clause, `HEM_EDGE_LOCK` ("The hem is one straight continuous edge all around.", P.LOW, tops front and back; positive wording, no
  artifact named) goes out behind its OWN request flag `hemEdge` (the room sends it in TEST sessions), so a shopper's wire is
  byte-identical (`trace:prompt`) and `test` alone is unchanged; 588->640 front, 554->606 back. NOT YET MEASURED; hem wording drew a
  crop top once (§7.10) - revert on any harm. `garment-fit` (last section), `color-lock`.
- **The hem pulled to the hand** shows in both clips at 0.8-2.0s, before any swap, with the arms a little away from the body - the
  engine's first seconds. No reference or prompt lever is proven for it (naming hands in a prompt risks drawing them). NOT changed.
- **The inconsistency, found (record mwvvc378, NOT changed):** the second session's FRONT went out at 5.38s, not ~3.4s - the chest was
  plain (the back reference) from ~4.0 to ~6.4s of the output. The pose model produced a degenerate skeleton for ~1.2s (separation
  -3.9..-5.4 torso heights, physically impossible, voting "back"), and at 3.39 a baseline re-learn took a 0.26-wide side reading as
  square-on, so the shoulder order went stale until 5.38 while the |yaw| paths stand down on the back leg. The fix lives in the
  turn's code (a stale order must stop blocking; the re-learn must not take a turned reading) and the turn is the part the owner
  approved - it needs his yes and its own measurement.

### 7.31 Every repeat measurement starts like the first (2026-11-25, two sessions 09:19-09:21, one page) - NOT YET MEASURED ON THE ENGINE
"The first measurement always works perfectly; measuring again does strange things - make it consistent, change nothing in the first
or in the interface's logic." The records: run 1 clean (BACK 1.73s, FRONT 2.74s, order fresh). Run 2: the order read -0.93 at the gate
while the shopper faced the lens, a degenerate skeleton (separation -9.3 torso heights, voting back) through the turn, the baseline
re-learned at 0.75/2.91/4.59s, the order stale - FRONT only at 4.88s, and the render drew the rear photo on a chest facing the lens (a
button-up shirt, 4.0-5.6s). The same failure as 10:35's second session (mwvvc378). The room already restarts the twist state and
the focus window (§7.13); what survives a session is the memoized PoseLandmarker in VIDEO mode, which carries its tracking region and
smoothing from the last frame. **A likely cause, not proven** (the same symptoms could come from the shopper's own movement - run 2's
came closer to the lens). `renewPoseDetectorAfterSession()` (app.js, from `teardown()`): after a session that ran the live pose loop,
the model is closed (1.5s later) and a new one preloaded; the first measurement of a page is untouched; the orientation engine, the
reference, the prompt and the UI are unchanged (no Worker deploy). `stream-continuity` (its last section). **The check:** two or three
measurements in one page - each record's order should be fresh through the turn, no `baseline-relearn` after the reveal beyond the first,
FRONT ~2.7s; `?` no switch: revert if the first run changes.

### 7.32 The picture's jumps during a turn - the receive buffer 80 -> 150ms (2026-11-25, the owner's call) - NOT YET MEASURED ON THE ENGINE
"Everything works perfectly except there are jumps during the measurement when turning." Measured on three of the owner's recordings:
~10 distinct frames a second, gaps 67-83ms at the median, 133-166ms at p90, single ones 200-267ms; swaps on time, no stall. Which of
the four places makes the unevenness (our input, the engine's spacing, the network, the screen) is NOT known - §2.41's pace probe was
reverted. `PLAYOUT_DELAY_HINT` 0.08 -> 0.15 (`config.js`; tried once on 10-09, reverted with the necklace sentence, never alone). A
local loopback in Chromium (no engine) confirms the browser applies it: average time a frame is held 60ms at 80, 129ms at 150, no
freeze in either. It adds no frames; only unevenness that arises in transit is absorbed. Nothing else changed (no Worker deploy).
**The check:** a TEST session with a turn - smoother or not, and nothing else different. Not smoother, or the lag is felt: 0.08.

### 7.33 Other colours when the recommended size is sold out (2026-11-25, Layer D presentation only) - NOT YET MEASURED ON THE ENGINE
The owner: when the shopper's size is gone, offer the same garment in other colours that have it, and let them try one -
instead of "one size up/down". FOX only. The widget (OTHER COLOURS OF THIS GARMENT) reads siblings ONLY from FOX's swatch
markup (`.custom-color-swatch button[data-product-handle]`) and each sibling's stock ONLY from its own `/products/<h>.js`;
posts them as PEAR_COLOR_OPTIONS. The room (same name, after `onMeasurementKeydown`) shows them inside `renderStockNotice()`
when the recommended size is sold out and a colour sells it; none -> the old sentence. A card asks PEAR_TRY_COLOR; the widget
re-opens the room on that product through `startTryOn()` (the PEAR button's click body, lifted out unchanged), with
`_activeSibling` making the size/stock lists and the cart that product's, and `?pear_hw=` pre-filling an empty form.
`calculateSize()`/`lib/sizing.js` untouched; `trace:prompt` identical. `color-alternatives` 
**Second ask, the same day (Itai: "no size" means the suggested-size case too, and "similar items in the same style"):**
- **NO EXACT SIZE:** a verdict with `approx` (the body between two rows) gets the same offer. The room writes
  `resultLabelNoSize` and hides the suggested size (`#sizeResult.is-alt-hidden`), and lists the similar items that sell
  that nearest size. `currentUserSize` stays the nearest size, so Continue still measures this garment in it. With
  nothing similar, the suggested size is shown as before.
- **SIMILAR MODELS:** taken only from the store's own Shopify recommendations for the page's product
  (`/recommendations/products.json?intent=related`), kept only with the same product type (or the same title category
  when either has no type), never a colour of this model. They are sent as `kind: "model"`, after the colours.
- `color-alternatives` §4. NOT yet verified on fox.co.il itself: no access from here.

### 7.34 The shirt's colour through the turn - the rear photo a shade lower (2026-11-26, TEST sessions only) - NOT YET MEASURED ON THE ENGINE
**Every shopper's since 2026-12-23 (§7.39), no longer TEST only.**
"In the turn the colour changes and the light does not; make it smooth, touch nothing else."
- **Measured (the owner's clip 20261126-175244, white NEW YORK tee, fox 1824110100, a lite-pose torso patch every 0.1s):** front
  199,182,166 (L184) before the turn, back 211,196,186 (L198), front after 194-199,175-184,168-170; it steps at the swaps. The
  wall moved the other way at the back (L 203 -> 197) and did not return with the front, so part may be the camera's own balance;
  the body's angle also shades the sides. V-neck clip: the same step ~3%, the wall steady.
- **Not the references:** the store's front and rear read 239,228,233 / 240,229,236, the backdrop alike. The engine draws the
  back lighter itself. The back prompt also lacks the front's "background unmodified" - not changed (a Worker deploy; the owner
  shelved the last prompt change). §7.14: a colour word did not move the render.
- **Change (`toneRearReference()`, app.js, after the box fit):** a light single top's distinct REAR photo multiplied by
  REF_REAR_TONE [0.97, 0.955, 0.94]. TEST sessions; `?rear_tone=0/1`. Abstains on a PNG, mid-back luma under 180, bottoms,
  looks. Front, turn, buffer, prompt untouched; no Worker deploy. `garment-box` §12.
- **That the engine follows the reference's tone this closely is not proven.** The check: a TEST turn on a white tee,
  `ctx.ref` {did: "toned"}, the same patch measured. No better, or worse on any frame: remove.

### 7.35 The side triangles - the back names the front's garment (2026-11-25, TEST sessions only) - NOT YET MEASURED ON THE ENGINE
**Every shopper's since 2026-12-23 (§7.39), no longer TEST only.**
The owner: length consistent, and no triangle cuts at the sides ("like in the V-neck clip"); turns and the buffer untouched.
- **Measured on that clip (record mwwd2vnf):** the slit stands at the side of the hem 2.8-3.7s, only while the BACK reference is
  on (sent 1.82, rendered 2.22; front 2.92 / 3.31; output ~0.9s behind). The product (fox 1919140100) has a straight hem in all
  four photos. HEM_EDGE_LOCK (§7.30) was on the wire and did not stop it.
- **Change:** the front anchors say "t-shirt" / "top", the back anchors said "shirt" (cut with side vents). `backNamedAsFront()`
  swaps that noun after the resolver, behind `hemEdge` (TEST sessions); a shopper's wire is byte-identical (`trace:prompt`).
  §2.17 records the same word being tried 2026-09-28 and reverted only with a batch. The cause is not proven.
- **Length, not changed:** the same clip, (hem - shoulder)/(hip - shoulder) by the lite pose model: front 1.13-1.16 before the
  turn, back 1.02-1.08, front after it 1.08-1.10 (the shopper also walked closer: torso 197 -> 258px, so part is perspective).
  The garment boxes make the two references agree within about 1% (read off the store photos), so no reference change was made.
  The rear mask used the box's edge there (`hem: "box"`, white on light), ~1% of the model's striped shorts left under the hem.
- **The check:** a TEST session on the V-neck with a turn - the side slit, and the length front/back. Worse: revert.

### 7.36 Brand keys, allowed domains and usage counting (2026-12-22, server + plumbing; nothing the shopper sees)
The costly routes answered anyone: the CORS lock always passes (the room calls its own host) and `data-pear-key` was never checked.
- **The flow (`lib/brands.js`, its header has the whole of it):** the widget asks `POST /api/brand-session` from the STORE's page
  (the browser's Origin is what is checked) -> a signed pass, ~30 minutes -> `?brand_token=` on the room's URL -> `X-Pear-Brand` on
  every costly call. **In the room a costly call goes through `brandFetch()`, never `fetch()`** (`(typeof brandFetch === "function" ?
  brandFetch : fetch)` inside blocks the suites slice, §2.7); a new costly route takes `brands.guard("<kind>")` after its limiter, and a
  kind gets a label in pear-admin's `USAGE_KINDS`. `brands` §5.4 and §7.6 hold both lists.
- **`BRAND_ENFORCE` = off | log | on, default log:** log counts and logs beside the call and can never block or delay it. "on" refuses a
  missing/expired pass (401), an inactive brand (403), a used-up month (429) and a server with no secret (503). Tables:
  `archive/supabase_setup_v17.sql`.
- **"on" IS CLOSED (the owner, 2026-12-22: "no way in except with a key"):** (1) only a `pk_` key on one of its brand's domains gets a pass -
  "", "STORE_KEY" and "TEST" get nothing, even on the store's own page; (2) `/fitting-room` in every spelling answers the closed page
  without a valid `?brand_token=` (the static hosting served the page at `//index.html` and `/index` - the gate sits on the directory);
  (3) `/api/send-otp` needs the pass too, uncounted; (4) the widget takes its button away when the server refuses with
  `enforced: true`, and a press before the pass landed waits for it (at most 4s). **An outage of ours:** a pass already signed works,
  the last brand list is used for an hour, new passes need the database - so a paused Supabase closes the room on every store
  within about half an hour.
- **The flight recorder with a real key:** `data-pear-trace="1"` on the embed (key "TEST" is refused in "on"); the rig takes `PEAR_BRAND_KEY`.
- **The monthly limit counts try-ons only** (live_session + photo_tryon, UTC month); classifier calls are counted and shown.
- No store page (a direct /fitting-room/ link, `scanner/pregen-backs.js`) has no pass: fine in log, refused in "on".
- **frame-ancestors:** a room opened with a valid pass may be framed by that brand's domains only; otherwise `*`.
- **Old deployments keep their old code and the production secrets**, at their own `*.vercel.app` address: closed by Vercel Authentication on
  the project (custom domains stay open), not by this code.
- **What it is not:** a script outside a browser can write any Origin. The limits bound that, not this.
- Managed from pear-admin (its `lib/brands.js`; `normalizeDomain` and `LIMIT_KINDS` are in lockstep). No Worker deploy.
- **A session is filed under its brand's store (2026-12-23):** the room posts `/api/sessions` with the brand pass; the server sets `sessions.store_name`
  from `brands.storeOf()` (the brand's `store_name`, else its name; never the request body). pear-admin filters and counts by the same rule. No pass or a
  failed read saves the row untagged. `brand-store`.

### 7.37 The room's interface, rebuilt - one system, no glass (2026-12-23, UI only)
The owner: "go over everything, it looks partly like AI slop", with seven annotated screenshots. **Superseded:** the look of
§2.43 and §2.44 (glass material, bubble press, lens thumbs) and the LIVE badge of §2.18; the reasons recorded there still hold.
Nothing in Layers A-C changed: `trace:prompt --json` is byte-identical, `lib/` untouched, no Worker deploy.
- **`style.css` is one file of tokens and controls** (7,100 lines of layers overriding each other -> 1,100). Its header holds its rules:
  a control exists once (Start and Add to cart are the same `.btn`), things that line up share a row (never a measured offset - that is
  how the timer and the flip button drifted apart), no ellipsis, no `backdrop-filter` over the page, no endless animation.
  `html.pear-store-theme` only overrides tokens. The FOX decisions the owner had approved are kept (white page with one wash, red
  primary, black chosen size, Rubik, no hover effects, no arrows, no step bar, no "verified" screen).
- **Where the brand's colour goes** (`--accent-rgb`; the store's under a theme). The same evening: "colour is missing, make it felt", then,
  with the stage, switches, links and outlines tinted, "a bit too much, find the balance". The balance is a list in `style.css` (WHERE
  THE BRAND'S COLOUR GOES): a faint wash in one corner, the main action, the recommended size, "Edit measurements", the shopper's icon,
  the mark's leaf, what is moving. Everything else is neutral. As text it is `--accent-ink`; `store-theme.js` `readable()` darkens a store's
  accent only as far as 4.5:1.
- **"Edit measurements" is a button** (`.btn-edit`: tinted, outlined, a pencil) - as an underlined line it was reported as not seen.
- **One axis** (reported: "put the video and the camera in the middle"): the live/photo switch, the stage and its hint are centred on the same
  line at every width; a physical margin had the switch 36px off in Hebrew. A product name sits on the page's reading side (`--start`), next to
  its picture, whatever its own language.
- **The account button** (`#profileBtn`): the shopper's initials at the end of the header on every screen once they are known, the size
  form included; its panel shows height, weight and size, with "Edit measurements" (the room's own button, pressed for them) and "Log out". `logoutUser()` also clears the consent, the tried garments and the place kept for
  a refresh, and stops `savePlace()` for the reload it causes - otherwise the form came back filled with whoever had just left.
  Demo mode has no user, so it has no account button.
- **Words:** one language at a time (no "שם · Name" pairs), plural address, no dashes, no "algorithm" / "Fit Engine". The consent text is
  the lawyer's and is verbatim. Every string is in `i18n.js`.
- **The first screen's film** (`fitting-room/media/intro.mp4`, poster `intro.jpg`) is made in code - cloth, the PEAR mark, leaf shadow;
  864x1408, 12s, seamless - and loads only when its panel is on screen (wide windows). `watchEditorialVideo()` is what starts it on the
  first screen: no transition runs before that one, so `syncEditorialVideo()` alone left it on its poster. The old 15.8 MB clip is
  out of the tree.
- **The transition** (`brand-motion.js`): the logo is drawn and BECOMES the shirt where it stands: the pear's line is the body, the P the sleeve, the
  hanger rises to the shoulders, the leaf lands on the chest and its colour soaks through the cloth. Each line bends as a wire (the angles and lengths
  of its links move, not its points): moving points straight had crumpled the logo into a ball and slid it down the screen ("it just falls apart").
  3.26s, paced by the owner (2026-12-23): brisk drawing, the change longest, ~0.7s of the finished shirt - which stands still, no swing on the hook (the owner's call). The screens swap behind the page colour.
  `getPointAtLength` froze the page 0.44s after the press (1.75s on a slow phone); the module measures paths itself (6 / 20 ms). `brand-motion`.
- **The film's leaf is the store's accent** (`film-leaf.js`): one film for every store, only the leaf's pixels re-dyed on a small WebGL canvas over
  it, by a matrix that keeps cloth, greys and ink as they are. PEAR's own look and a browser without WebGL keep the green.
- **THE SAME PLACE AFTER A REFRESH:** the room keeps its place in sessionStorage (`pear_place`, 30 min, this tab) and restores it on a
  reload or with `?pear_resume=1`: name/email, the code step with its remaining time, measurements, the room and its size. The code
  itself is never stored; consent and the demo lock are decided as before; a resumed room is not logged or counted again. The
  widget (`pear_room_open`) re-opens the room after a page reload by clicking the same PEAR button. `resume-place` (28).
- **Silent swap toasts:** the calls stay (the orientation replay hash counts them); a front/back swap no longer pops a message.
- **Icon:** `/favicon.ico` + `fitting-room/icons/` - a pear on a hanger, the app's own, not the platform's. `PUBLIC_FILES` and `vercel.json` carry it.
- **Markers that moved:** `cart-size-variant` slices to `// Feedback Sync`; `asset-prep-gate` to `end of the item row`; `eager-composite`
  still ends at the `anglesOf` JSDoc (unused, kept for that). `mobile-ux.js` is gone: it hid
  blocks until they scrolled into view, shrank the header and tracked its corners - the page now lays out without any of the three.
- **Measured, old vs new (local, same machine, source files):** the first screen downloads 18 MB -> 3.9 MB on a desktop (2 MB of it the film) and
  1.9 MB on a phone, which never loads it; the page's memory ~565 -> ~476 MB on a desktop, ~550 -> ~454 on a phone size; elements
  2,250 -> 1,861; endless animations 2-4 -> 0.
- **Not measured on the real engine** (§7.1): the camera card's CSS size changed, nothing that is sent did. One TEST session is the check.

### 7.38 The key sets the store's look (2026-12-23) - nothing sent to the engine changes
"The key should arrange everything: the button by add-to-cart, in the store's style, and the colour inside."
- `brands.color` (`archive/supabase_setup_v19.sql`, additive; the code works without it). `/api/brand-session` answers it; the admin
  shows and edits it, and reads it off the store's site on creation (pear-admin `lib/detect-color.js`, best effort, public https only).
- **Widget:** with a brand token and no `data-pear-theme`/colour attributes, the ROOM gets `theme_primary`/`theme_accent`/
  `theme_font` (`store-theme.js`, unchanged; no colour stored = the cart button's). **The button on the store's page is NOT
  recoloured** - the owner's call the same day ("on FOX it stays black"); it was outlined red before the merge. Tag attributes
  still win; no token = as before.
  Submit buttons named checkout/update are not "add to cart". `store-look`.

### 7.39 "The shirt suddenly became a button-up in the middle, and it jumps when I turn" - one room for everybody (2026-12-23, Layers A+B+C)
The owner's 18:10 clip on FOX (the plain white V-neck 1919140100, no TEST record: a shopper's session). Frame by frame: a look to the side and
back at 2.6-4.0s; from 3.9s an open, collared, buttoned shirt; it stayed so through the full turn to the end. Three causes, one of them ours twice:
- **The fix that prevents it had been live, approved and then deleted.** §7.40/§7.41 (11-07: the BACK waits for the side of the body it lands
  on, the return's floor 430) were measured, called "works perfectly" (97089a8), and went out with the blanket revert of 11-12 (0a04764, "main
  back to the tree of 5a0cf16" - a tree older than both). Since then every BACK landed on a chest still facing the lens. Replayed on 179
  recorded clips x 4 tick phases (the real measurement and engine): on the 123 cleanly tracked ones, turns with the back on a visible chest for
  0.25s+ **211 of 492 -> 10**, the front on a back **159 -> 15**; the same share at 0.7x, 1.3x and 1.6x. **Read that as the best case:** it
  assumes a photo reaches the body 0.25s before its send (measured: 0.10-0.27s). At 0.10s: 69 -> 18 and 65 -> 24. With the 47 recordings the pose
  model mis-tracks counted too (680 turns, 0.10s): 140 -> 81 and 170 -> 124 - less of a gain, and those turns are where it still fails.
- **Every improvement since 10-31 ran under the TEST key only.** The owner measured with TEST, approved what he saw, and a shopper never had it:
  the garment's colour/lettering, the photo-read fit (§7.25), one garment size in both photos (§7.29 - "angles and length good"), the hem line
  (§7.30), the rear's tone (§7.34), the back named as the front (§7.35). On 12-22 the store got a real key and his next session was a shopper's: the
  back prompt still called a t-shirt a "shirt", and a rear photo with no neckline on a visible chest was drawn as one. **`fullRoom()` replaces
  `traceEnabled()` in every rendering gate: one room for everybody; TEST only records.** `?pear_base=1` is the room without them. **RULE: never
  gate a rendering change on the TEST key again** (`garment-facts` §6.2 fails) - a new idea gets its own URL switch, off for everyone.
- **A swap lost to the cooldown.** The look's BACK and FRONT left the full turn's own BACK refused (1.5s). **THE BODY OUTVOTES THE LOCK**
  (`bodyHoldsLock()`, lib/orient-engine.js, `?body_lock=0`): a decided swap the shoulder order agrees with passes the cooldown; a lock the body
  contradicts on one coherent reading well past the side, or two past a lean, is corrected. The half turn arms the return too (§7.28's case).
Also: the hem sentence is not spent on a top that opens in front (a button-down's hem is curved); **a V-neck is called one** (`neckAsTitled()`):
"plain knit neckline" had the V-neck drawn round for its first 3.5s and turn into a V mid-measurement.
- **Measured on the real engine** (the rig, FOX's key, a camera clip with a look to the side and then a full turn, the room built from this tree
  against the test Worker): **r1**, the V-neck (my0dgh4b): a t-shirt on all 79 frames, no swap on the look, one BACK (-0.37, acked 350ms) and one
  FRONT (287ms), a plain back, no side slit, the hem at the wrist throughout, 10 fps, no stall - and the round neckline above. **r2**, PEAK
  (my0didrw): PEAK through the look and to the side (4.6s), the back print 4.8-5.7s only on the back, PEAK again from the three-quarter front
  (5.9s), no size jump, no stall. **r3**, the V-neck with the neckline named (my0dmjn7): a V from the first frame; at 2.8s the engine closed the
  session - **the render account ran out of credits** (`not allowed: the render account is out of credits`).
- **NOT measured on the engine:** shorts, long pants, a long sleeve and a full look with this build, and the fast turn (r3 was cut before it). In
  the room twin (real pose model and engine, a stand-in render) shorts, the hoodie, a 1.5x turn and a held look each send one BACK and one FRONT,
  and the held look none.
- **Known limit - a mirrored pose reading at the back.** One reading that calls the back a chest sends the FRONT early, and the snap guard (§7.8) then
  drops the TRUE reading after it. Replayed over the live engine, the reported clip does it in 2 of its 4 tick phases: the FRONT 0.1-0.4s after the
  BACK, and the corrective BACK refused by the cooldown - the front on the back for the rest of the turn (`body-lock` §1.2 counts the swaps, not
  this). That clip's readings come off the rendered output, not the camera; neither full rig session did it. Tried on the corpus, no net gain, not
  shipped: dropping incoherent readings; the snap guard standing down after a reading at the side; the correction not waiting BODY_GAP_MS.
- **Tests:** `body-lock` (the reported clip's own readings: the old rules reproduce the failure, the new send one BACK and one FRONT), `garment-facts`
  §6-§7; `return-side` measures the landing rules with `body_lock=0`. `trace:prompt` ends with THE SHOPPER'S WIRE. **Deployed 2026-12-23: Worker 387d30b1** (rollback cfb9e170),
  16 replays of `body-lock-poses.json` over wss://rt.pear-ai.io/orient identical to this tree.
- The rig: `VideoFrame` on a clip in mid-seek threw and left the camera dead - skipped now; frames at 480 wide through the 8s window.

### 7.40 The back holds to the side - the return's floor 900 -> 430 (2026-11-07, Layer C)
"The back disappears too early." The owner's clip (record mw5o1vyb, PEAK, the feat/garment-kinds preview) read with the room's own
lite pose model over every frame, lined up with the record's order readings: the back print from ~115 degrees (3.13s), gone at
**~200** (4.03s) with the back still square to the lens, the FRONT's "PEAK" lettering drawn on the back to ~232, the side plain,
PEAK on the chest from ~288. The FRONT went out on the first reading out of the deep back (o -0.80, ~220) at +50ms and reached
camera frames from ~250ms BEFORE its send; mw5nc1gp the same (~205, -200ms).
- **Cause: `REF_LAT_FLOOR_MS` 900** (app.js, cc37cb9). The projection plans the landing (lat - LAND_BASE_MS) after the send:
  +370ms at 900, where a pre-uploaded reference lands ~0.2s before it on the owner's camera - ~0.6s of turn early.
- **Which version held the back - the owner's clips, the same method:** 10-08 11:41 ("front and back work perfectly"; bytes per
  swap, acks ~430 -> a lead of -100ms): ~235, the print sliding off the edge, plain side, PEAK ~303. 10-18 at 700: ~250 / ~218.
  10-18 at 900: ~262 / ~213 / ~205. 11-07 at 900: ~205 / ~200. The front print appears at ~290-315 in every version - 900 gained
  ~15-25 degrees of it and cost ~50-60 of back plus the front lettering on the back.
- **430 = the 10-08 sessions' lead.** Replayed through lib/orient-engine.js (reproduces every recorded send within a few degrees)
  on the 16 usable KV records of 11-01..11-07, landing = the body angle at send + each measured landing offset: the owner's camera
  (-0.27..-0.10s) median 216 -> 264 degrees, before 230 49/64 -> 0/64, past 300 0 -> 1/64; every measured offset (incl. the rig's
  0..+0.1) median 237 -> 273, before 230 41/112 -> 0/108, past 300 0 -> 19/108 - a late engine can land the front on a chest
  coming round. `return-side` §3g replays the two 11-07 records (`test/return-side-floor.json`): at 900 each is its own record, at
  the room's floor the FRONT goes out on a later reading (o >= -0.4); 900 fails it. Room only - no Worker deploy.
- **The rig** (`scripts/rig/rig.mjs`): `--clip-from=<s>` and `--rate=<x>`; the clip is a Blob now - the routed response carried no
  byte ranges, so a seek past 0 was silently ignored (n1's turn started late and its return fell after the 5s window).
- **MEASURED on the real engine (3 rig sessions, PEAK, the white V-neck clip as the camera, the room built from this branch with
  430 served by `--room-dir`):** n3 (record mw6x1bsi, a clean engine: 9 fps out, no stall, lag 1.2s) - FRONT on the projection at
  o -0.36 (~249 degrees) +211ms; frame by frame: the back print from ~110 (2.50s) through the back view, sliding off the edge at the
  return's side (3.30s), the side plain (3.40-3.50), PEAK back on the chest from the three-quarter front (3.80 on); no front lettering
  on the back, no back print on the chest. n2 (mw5pgzqq, a degraded engine: 6 fps, lag 0.9 -> 2.0s, an 800ms tick gap, so FRONT went
  out on the side reading): the same picture (the print off the edge at 3.71-3.81, PEAK from 4.10). n1 (mw5p6a5x): FRONT on o -0.34
  (~250) +190ms, the back print on to at least ~245; its landing fell after the window (the rig's seek bug above). Seen, not
  changed: the outbound early BACK (50 degrees, §7.4) leaves the chest plain from ~50 degrees to the side. Not yet measured: a fast
  turn, and the owner's own camera.

### 7.41 The chest keeps its print to the side - the outbound landing (2026-11-07, Layer C, lib/orient-engine.js)
"Fix this part" - the owner, on rig n3's frames 1.80-2.20 (§7.40's verifying session): PEAK gone from a three-quarter chest,
plain to the side. The same mechanism as the return: the early BACK fires on the first |yaw| reading past 50 (a body at 70-85
degrees), and a pre-uploaded reference reaches camera frames 0.13-0.42s BEFORE its send - read off each clip with the pose
model: mw5o1vyb -0.13, mw5nc1gp -0.32, n3 -0.42 (the render's lag 1.04 / 0.89 / 1.2s; roughly the lag minus ~0.9s). So PEAK left
the chest at 41-65 degrees in every clip read (11-07 x3, 10-18 c06-c08; c07 drew an open shirt on the chest after it); the old
200ms room delay (`?ref_back_delay=200`) moved one session to ~70-85 and not the other (10-18 c03 / c05).
- **THE OUTBOUND LANDING (`makeEarlyTurnTrigger`, OUT_TARGET 105, OUT_LEAD_MS -100, OUT_PAST 0, OUT_STALE_MS 600):** mirrored
  from THE LANDING, PROJECTED - on the FRONT leg, when the room sends the order and a pace, the early BACK goes out once the
  order's own angle + the turn's speed x (the reading's age - 100ms) reaches 105, scheduled between readings (LEAD_SCHEDULE_MS),
  and is HELD until then; held, it goes out at once on the first reading at or past the side (order <= 0; head out of frame, a
  side view the world |yaw| confirms, OUT_SIDE_YAW 85 - a headless order keeps its counted sign) or when the order is 600ms stale,
  and the pass-based PREDICTIVE BACK (after the side) is untouched. A re-arm square to the lens drops a hold. No order, no pace or
  `?out_land=0`: the |yaw| fire exactly as before. Knob `out_land` in both ORIENT_KNOB_KEYS lists.
- **A fixed lead, not the pace (rig n4, mw6y86ck):** the first cut led by (lat - LAND_BASE_MS) as the return does, and on a live
  session it never engaged - the outbound BACK is the session's FIRST swap, and the pace the room sends then is its cold start's
  (899ms; 430-475 after the first acks), so it read a slow engine and fired at once. A pre-uploaded reference's landing does not
  follow its ack; -100ms is the return floor's lead (430 - 530). Replays with the pace as each room really sent it.
- **Replayed** on every usable KV record with the offsets read off the clips (the owner's camera, -0.32/-0.25/-0.20/-0.13s):
  landing median 50 -> 82 degrees, before 75 90/96 -> 20/96, past 130 0 -> 1/96. Released only past -0.15/-0.3: ~7 degrees more and
  n4's back left to ~130-160 (a back that late puts the FRONT's print on a back facing the lens, the worse failure); released at
  +0.1 or on any |yaw|-confirmed side view: 4-5 degrees earlier. `return-side` §3h: the four records of the report, each at its
  own clip's offset, 60 / 46 / 50 / 48 -> 91 / 83 / 66 / 81 degrees (n3, the highest lag, gains least); `?out_land=0` is each
  record; a room that sends no pace keeps today's outbound; the rule off fails 3. §3c/§3e.4/§4b and `pose-follow` §3 (the
  return's rules and the pose wait leave the outbound alone) run with `out_land=0`, which is what they always measured;
  `head-frame` §4.1 (a headless 360) is what added the |yaw|-confirmed release.
- **Production with main's room:** the rule reads only that a pace is sent, so main's rooms get it as soon as the Worker is
  deployed. **A Worker deploy** (the engine); the room's only change is the knob key.
- **NOT YET SEEN ON THE REAL ENGINE.** The Worker was not deployed from this session (its permission check refused `wrangler
  deploy`); two rig sessions ran the engine from a local `wrangler dev`, the page's /orient socket proxied to it by the rig
  (`--orient-local`, scratch): n4 (mw6y86ck) ran the first, pace-led cut - its outbound was the old one (the cold-start pace,
  fixed above), PEAK held to ~70 degrees at a low lag (0.91s); n5 (mw6yo1ab) was degraded (camera 9 fps, readings 450ms apart
  jumping from 49 degrees to the side, the engine's control channel closed before the FRONT) and its BACK went out on the side
  reading, where the old rule fires too. A clean PEAK session after the Worker deploy is the check.

### 7.42 The measurement starts only on a whole body, held (2026-12-30) - NOT YET MEASURED ON THE ENGINE
The owner: "it starts too early - it should start only when the whole body is inside the frame."
- **What started it before:** a top asked for shoulders + hips, a bottom for hips + knees, at visibility 0.78, in 4 readings ~120ms apart
  (~0.5s) - with no check that the points were INSIDE the frame, none on head or feet; after 12s it started anyway; a self-timer counted from
  the press; nothing looked again at the reveal, 6-15s later.
- **Now (`awaitBodyPresence()` -> `holdFullBody()`, app.js; `?full_body=0` is the old gate):** nose, shoulders, hips, knees, ankles at
  visibility 0.5+ (shoulders/hips still pass the 0.78 torso rule), heels and toes by position, and an estimated top of the head
  (`HEAD_CROWN_RATIO`), all at least 2% inside the frame (the crown: inside it), for `FULL_BODY_HOLD_MS` (800) and 4+ readings; any miss restarts
  the hold. Position decides, not visibility: on one photo cropped step by step, cut-off toes read y 1.00 at visibility 0.97.
- **The words** (`fullBodyGuidance()`, i18n he/en): nobody / feet / head / side / step back / "stand still". 45s without a whole body: no
  session, nothing billed, the button comes back. No pose model: the gate degrades as before (§2.5).
- **A self-timer's numbers start after the gate**, and **the reveal looks once more** (`holdRevealForBody()`): whole -> opens in the same
  task; otherwise the guidance again for up to 8s, then the session closes unsaved. A camera whose picture changed shape at the connect
  (§2.35) is not refused for it. The 8s window, the prompt, the reference, the engine and the Worker are untouched.
- **Why §7.11 was turned off, and what is different:** the shoulder baseline was taught while the shopper walked back. Now only the hold
  teaches it, from a fresh state (`teachSquareOnBaseline()`). **The other half of that advice is open:** a turn at full-body distance has not
  been measured on the real engine - do it (§7.1) before this goes to main; ruined turns: `?full_body=0`, then revert the default.
- **Nothing in front of the body either (2026-12-31, the owner, on a frame with a wall over a woman's side: "only when you really, really
  see the whole body").** The model places a covered shoulder at the wall's edge at visibility 0.99, so `bodyIsClear()` reads the shape, in
  torso heights: shoulders 0.57+ apart facing the lens (clear 0.60-0.71, covered 0.57 and falling), no elbow more than 0.03 inside its shoulder,
  elbows at 0.8+; elbows, wrists and fingers inside the frame; knees and ankles at 0.65 (was 0.5). Three clips of two people stepping back, the real
  room and pose model: behind the wall it never opens (45s), in the clear it does; the owner's 11-25 recording still opens, one back and one
  front swap. **Limits:** a chair before one leg or something over the middle of the body can pass; a shopper with shoulders under 0.57 of
  their torso would be refused (three people measured, none did) - lower `CLEAR_SHOULDERS_MIN` on the first such report. `§9.17`.
- **Both hands, in the middle, standing still (2026-12-31, the owner: "in one of the pictures the hand is cut").** The clips had opened on a
  person mid-step with a hand at the wall. Half a covered hand moves nothing the model reports (a wall slid over four frames: it shows only from ~0.15
  of a torso), so `handsAreClear()` asks for arms a little away from the body (elbow 0.06+ outside its shoulder, wrist 0.2+ outside its hip, wrists
  at 0.8+), the body within 12% of the picture's middle, room for the hand past the model's last point (`HAND_REACH`), and a hold on ONE spot
  (`sameSpot()`: 0.15 of a torso, 8% of its size). The reveal's second look does not ask for the middle or the arms again. Finding the wall's edge in the
  pixels was tried and dropped: frames and doors behind the owner read the same. **Cost:** arms tight to the sides or hands in pockets are
  asked to move away and nothing starts until they do. `§9.18`, `§9.19`.
- **White on white (2026-12-31, the owner: "it should work well even with a white background and white clothes").** No free clip of one
  was found, so four levels were painted over the recorded clips (walls and clothes repainted, head and hands kept). With 10 levels of 255
  between cloth and wall the points drift and the turn's shoulder order flips in 8 of 99 readings; with 5 the knees land 0.4 of a torso away or nobody is
  found, and the gate never opens. WHITE ON WHITE (`settlePoseContrast()`, app.js): when 6 of 12 spots down the body are within 24 levels of the
  background beside them (recorded clips: 0-5; white: 6-12), or nobody is found in 8 readings, the model reads a copy with its local contrast raised
  (CLAHE, 360 rows, 6 tiles, clip 8), through the turn as well. Decided in the go-live gate only; everyone else's picture is the camera's own. Flips 8 -> 2
  and 10 -> 1. **5 tiles with clip 16 looked as good standing still and ruined the turn** (13 flips) - measure a new setting on the turn too.
  `?pose_contrast=0` is off; a TEST record logs `pose-contrast`; `pose-contrast` test. **Limits:** at 5 levels a man with his arms near
  his body was still refused for 45s; in the room run two white turns of eight sent the back again as the shopper came to rest (one corrected itself at once). Not seen on a real white room.
- `body-presence-gate` §9, `live-timer`, `torso-twist` §4.3c. A clip cut at the feet (the rig's u20/u21/u22/vneck/yellow) needs `full_body=0`.

---

### 7.43 Passkeys for shoppers - face or fingerprint instead of the next code (2026-12-31, identity only)
The owner: "identify by e-mail once, get the code, and after that just use a passkey; whoever does not want one, the code as usual."
Nothing in Layers A-D changed (`trace:prompt` identical, no Worker deploy).
- **The flow:** right after a code is accepted the room offers to add a passkey (`offerPasskey()`, held between verification and
  `routeUser()` by `routeVerified()`); "not now" goes on as before. The first screen has a second button, "Sign in with face or
  fingerprint", above the fields. Every failure leaves the form as it was.
- **Shown only when it can work:** a device with its own check, and a server that answers `/api/passkey/login-options`. No table
  (`archive/supabase_setup_v24.sql`), no `BRAND_TOKEN_SECRET` or no database -> 503 and the room is exactly the old one.
- **`lib/passkeys.js`:** `/api/verify-otp` answers a signed ten-minute `passkeyTicket` - the only thing that lets a passkey onto an
  account (never the page's word). Challenges are signed and carried by the page, since instances share no memory;
  `last_challenge_ms` makes an answer single-use. Only public keys are stored. The store's page signed into the answer must be one of
  the brand pass's domains (`brands.mayEmbed()`).
- **Safari, and every browser on an iPhone, cannot ADD a passkey inside another site's page** (it can use one there): the room opens
  `passkey.html`, a small window of our own that only asks the device. `window.open` must stay ahead of any await.
- The widget's iframe `allow` carries `publickey-credentials-get/-create`; a cached old widget -> the small window on Chrome.
- **One host, one set of passkeys:** a preview's and production's are separate; moving the room off its host loses them (the code remains).
- **After the owner tried it (2026-12-31):** the first screen shows the passkey button only where one was already added or used
  (`pear_passkey`; the offer after a code is how a first one is made). An accepted passkey plays `#passkeyDone` (`celebratePasskey()`, 1.35s).
  A shopper who has just signed in and skips the measurements gets the logo-to-shirt transition; a known device still opens with none.
- **"A month passed, fill in the measurements" - when it had not:** that date and the consent lived in the browser alone, so another
  store, browser or a log-out found neither. The user answers carry `last_fitting_at` (the newest `sessions` row, `userWithLastFitting()`);
  `adoptAccountHistory()` starts an EMPTY browser from it. A date or a consent record already here always wins, a withdrawal included.
- `passkeys` test: a software authenticator against the real verifier. Driven in Chromium with a virtual authenticator, the
  built room inside another site's page. **Not measured on a real iPhone or Android phone.**
- **Older than this and not changed:** `/api/users/relink` and `POST /api/users` believe the page that the code was checked.

---

## 8. MANDATORY PRE-PUSH VISUAL QA PROTOCOL

Before executing any `git push`, run this loop to completion:

1. **CODE MODIFICATION.** Apply the requested changes to `fitting-room/app.js` or
   related modules.
2. **SYNTAX & UNIT CHECKS.** `node --check fitting-room/app.js` and
   `npm run test:unit`.
3. **VISUAL QA EXECUTION.** `npx playwright test test/e2e/visual-agent.spec.mjs`
   (alias `npm run test:visual`), then `node scripts/inspect-visuals.mjs`
   (alias `npm run inspect:visuals`). `npm run qa:visual` runs both.
4. **SELF-HEALING LOOP.** If the visual check fails:
   a. Open the frames in `test-results/visual/` — *look at them* before anything else.
   b. Diagnose the root cause and fix the code.
   c. Re-run steps 2–3.
   d. Repeat until every visual check passes.
5. **DEPLOYMENT GATE.** Commit and push only once unit tests **and** visual
   inspection are green.

`.husky/pre-push` enforces steps 2–3 mechanically. `PEAR_SKIP_VISUAL=1 git push`
is the documented escape hatch; it announces itself loudly, and a push that used
it has **not** been visually verified — say so.

### 8.1 What the loop actually runs, and why it is free

| Piece | File | Job |
|---|---|---|
| Mock Decart | `fitting-room/app.js` (`?mock_decart=1`) | replaces `loadSDK()` and `mintEphemeralToken()` — no ek_ token, no WebRTC, no billing |
| Mock pose sensor | same block, same flag | replaces the PoseLandmarker with a scripted skeleton, so a 360 is drivable |
| Fake camera | `test/e2e/fixtures.mjs` → `user-turn-360.y4m` | Chromium's `--use-file-for-fake-video-capture` |
| Agent | `test/e2e/visual-agent.spec.mjs` | drives the funnel, turns the shopper, captures 14 frames + `meta.json` |
| Harness server | `test/e2e/static-server.mjs` | static repo + 3 stub routes; **counts** hits on `/api/realtime-token` |
| Inspector | `scripts/inspect-visuals.mjs` | scores the PNG bytes; the only thing that passes or fails |

Cost is enforced, not assumed: `?mock_decart=1` short-circuits **above** the token
mint, and the last assertion in the spec is that `/api/realtime-token` was hit
zero times. If that count is ever non-zero, the run was not free and the mock seam
is broken — fix that before anything else.

Fixtures are **generated** (`npm run fixtures`) and gitignored. A fresh clone needs
`npm install && npx playwright install chromium`; nothing else.

**The run is hermetic — every off-origin request is aborted, and that is load-bearing.**
The suite ran green in ~24 s a dozen times, then began taking 8+ minutes and timing out,
at 2 % CPU: blocked on I/O start to finish. The room reaches four public hosts on the way
into a session — `fonts.googleapis.com` and three chained geo-IP lookups
(`get.geojs.io`, `ipapi.co`, `ipwho.is`) — and once those start answering 429 or hanging,
the fallback chain multiplies the stall. None of it is the code under test, and a
mandatory gate that fails for reasons the committer did not cause is a gate that gets
skipped. The spec now routes everything except its own origin to `abort()` and records
the blocked hosts in `meta.json`. **Never "fix" a slow run by raising the timeout —
check `blockedHosts` first.** If a change ever makes an external asset genuinely
required, that list is where it will show up.

### 8.2 The four checks, and the report each one closes

| Finding | Means | Rule |
|---|---|---|
| `plain-shirt-gap` | the torso patch is a flat fill — no print reached the garment | §2.1 |
| `missing-back-print` | the 180° frame carries the **front** photo | §2.1 / §2.2 |
| `white-flash` | a near-uniform bright frame — an overlay pinned over the live feed | §2.9 |
| `frozen-feed` | consecutive frames are identical — the output stopped presenting | §2.9 |
| `front-not-restored` | after a full 360 the back asset is still on the shopper's chest | §2.3 |
| `cost` | the run reached `/api/realtime-token` | §8.1 |

**The inspector is calibrated against its own fixtures and must be able to fail.**
`npm run inspect:visuals -- --self-test` proves the thresholds separate a printed
garment from a plain one and a front photo from a back one. Two end-to-end negative
controls exist and both were verified to fire:

```bash
PEAR_VISUAL_FRONT=plain.png npm run test:visual && npm run inspect:visuals
#   → plain-shirt-gap on 00-front and 03-return-front, nothing else

PEAR_VISUAL_BACK=front-mislabelled-as-back.png npm run test:visual && npm run inspect:visuals
#   → missing-back-print on 02-back
```

The second one is worth understanding before trusting a green run: the two wire
keys **differ** (they are genuinely different files), so a byte comparison passes —
and the frame still shows the front print on the shopper's back. That gap is the
entire reason this gate looks at pixels.

### 8.3 Reading a red run — do this before touching a threshold

`npm run inspect:visuals -- --verbose` prints every measurement, passes included.
Move a threshold only with the distribution in front of you, and only after looking
at the frames. **A threshold loosened to go green is the same sin as deleting a
regression assertion (§4, `.husky/pre-commit`).** Record why in the comment block
above `T` in `scripts/inspect-visuals.mjs`.

If the *agent* fails rather than the inspector, it is usually the room refusing to
go live, not a rendering fault. The timeout message prints the wire state at the
moment it gave up: connection state, dispatch count, the current prompt (trimmed),
the image key, the pose angle, and the camera-card classes.

### 8.4 What this harness does NOT prove — state these limits, don't overclaim

- **It does not evaluate Decart's output.** The mock paints the reference that is
  *on the wire* into the torso rect; it does not render a garment. So the gate
  answers "which asset and which prompt are live, and what did the page composite
  over them" — never "does the try-on look good". A green run says nothing about
  drape, fit or realism.
- **Orientation is scripted.** The pose sensor is replaced, so MediaPipe's real
  reading of a real body is untested here. What *is* tested is everything
  downstream of the sensor: the yaw window, the anti-flap lock, `maybeSwap()`,
  `applyActive()` and the dispatch. `?mock_pose_gap=<deg>` reproduces the real
  detector's edge-on dropout when you want that path exercised.
- **The billed window is widened.** `?mock_live_ms=` (mock only — see
  `liveWindowMs()`) lifts the 5 s `LIVE_DURATION_MS` cap so the agent can
  photograph a turn instead of racing it. The turn still runs at a realistic
  72–90 °/s. The countdown UI is deliberately left un-rescaled, so it reads 0 while
  a mocked session continues — a visible artifact, kept visible on purpose.
- **Layer A is still out of scope.** Prompt text reaching the wire is
  `trace:prompt`'s job (§0, RULE 0), not this gate's.

### 8.5 KNOWN LIMITATION — the agent is not yet reliable enough to be a hard gate

**State as of 2026-09-18: the gate is not yet reliable enough to be trusted as a hard
blocker.** Measured over repeated back-to-back batches it passes roughly half to
five-sixths of runs; the last clean batch of six was 3 pass / 2 agent stall / 1 inspector
red on a session that looked healthy. Read that honestly before trusting
`.husky/pre-push`:

- **It fails CLOSED, always.** Every observed failure is the agent giving up on a wait or
  a capture, or the inspector rejecting frames — never a bad render scored as good. A
  flaky run blocks a push; it does not wave one through. The direction is the safe one.
- **The inspector is deterministic on a GIVEN set of frames** — its self-test and both
  negative controls reproduce exactly — but it has been seen to report `frozen-feed` on a
  completed run, which on inspection was a capture artifact rather than a real freeze. So
  a red inspector is strong evidence, not yet proof. Look at the frames.
- **A red gate is therefore not automatically a code problem.** Read the `[PEAR]`
  transcript the failure prints. If it ends inside the room's go-live sequence rather than
  on a finding, it is the harness.

Until this is fixed, `PEAR_SKIP_VISUAL=1 git push` is a legitimate move — **and it must be
stated in the PR**, because the visual checks genuinely did not run.

**What has already been ruled out**, so nobody re-treads it:

| Tried | Result |
|---|---|
| Blocking off-origin requests | Real fix — the room chains 3 geo-IP lookups + fonts, which hung for minutes once rate-limited |
| `--disable-renderer-backgrounding` etc. | Real fix — headless counts as occluded and every loop on the page throttles together |
| `--disable-gpu` / software compositing | Real fix — GPU compositing returned *stale* video frames, so healthy sessions read as `frozen-feed` |
| Not awaiting `src.play()` in the mock | Real fix — `play()` on an off-screen element can never settle, parking `connectRealtime()` forever |
| `animations: "disabled"` on the screenshot | **Reverted** — it freezes the video too, and blinded `frozen-feed` entirely (§8.6) |
| `channel: "chromium"` | Kept, but it is *not* sufficient on its own |
| Raising the reveal wait to 90s | Helped, did not eliminate |

**The most likely remaining cause** is the reveal gate: `armFirstFrameBilling()` verifies a
frame as genuinely AI-rendered before revealing, by watching real frames over real time,
and under headless that verification is slow and variable. The next thing to try is
instrumenting *that* function rather than widening another timeout — every timeout
widening so far has moved the failure rather than removed it.

### 8.6 Do not "improve" these

- **The mock must never paint a near-white or near-uniform frame.** That is what
  makes `white-flash` decidable: any such frame in a capture came from the app's
  own overlay layer, never from the mock.
- **The beacon must alternate every rendered frame.** It is the only evidence that
  can distinguish a frozen feed from a still scene.
- **Never add a test-only shortcut past `applyGarment` / the OrientationWatcher.**
  The mock replaces *sensors and transports* — the camera, the SDK, the pose model.
  Everything that decides what the shopper sees is the shipped code, deliberately.
  A harness that forced `autoOrientation` would pass while the turn was broken.
- **The reveal wait is load-bearing.** The spec waits for `.show-live` + the scan
  overlay coming down before it captures. The first cut of it did not, photographed
  the loading scrim, and every pixel check passed on an animation. Never remove it.

---

## 9. Status tracking — at the end of EVERY task

`docs/STATUS.md` is the living project status: one entry per workstream with its
stage (not started / in progress / done / blocked), what is done (with commit hashes),
what remains, open decisions, and the manual steps waiting on the owner (migrations,
env vars, scanner runs).

At the end of every task, without being asked:

1. **Update `docs/STATUS.md`** — the stage and hashes of every workstream the task
   touched, the "Waiting on you" checklist, and the branch table if branches moved.
   Commit it with the task (or as the task's last commit).
2. **End the final report with a short `Status` section:** where this workstream stands
   (start / middle / end), what was done this time, what remains, and what is waiting on
   the owner.

A task that changed nothing still gets the `Status` section; a status file that lags the
code is how a finished migration gets run twice or a pending one gets forgotten.
