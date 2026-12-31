#!/usr/bin/env node
/* =============================================================================
   PEAR - back-view regression suite.   Run with:  npm test
   -----------------------------------------------------------------------------
   These cover the failure modes that made the back of a garment render blank, or
   render the FRONT print, and that were previously only verifiable by loading a
   real storefront in a browser:

     url-identity     One photo served under many URLs (?width=, ?v=, _800x
                      suffixes, image resizers) must compare EQUAL, and genuinely
                      different photos must not. A false "distinct" pair is what
                      bound the front image as the back reference - and the model
                      was then told "reproduce the BACK", so it reproduced the
                      chest print on the back.
     view-resolution  Which photo becomes the front, which becomes the back, and
                      where the back came from - including the guards that refuse
                      a "back" that is really the front.
     composite        The Stitched Garment Composite layout contract: FRONT panel
                      left, BACK panel right, spec geometry, size cap, and null
                      (never a half-drawn reference) on failure. Also the ARTIFACT
                      contract - a seamless sampled gutter with NO divider drawn, and
                      markers in a band below the garments - because a hard edge or
                      text inside the reference comes back painted on the shopper.
     prompt-only-flip A turn re-sends the prompt, never the reference image. Re-
                      uploading the composite mid-rotation is what made the back print
                      flicker and vanish inside the 5s billed window.
     side-profile     The 90-degree turn: at a side-on pose the orientation lock rightly
                      HOLDS, but the pose sentence used to hold with it - so the prompt
                      asserted "FACING FORWARD" over pixels showing the shopper edge-on,
                      and reconciling that flattened their real torso depth (the pillow-
                      under-a-shirt case). Asserts the pose/panel split, the depth clause
                      on every builder, and - most importantly - that the edge-on signal
                      stays on its own channel and can never move the asset lock.
                      Also the LATERAL band: at 90 degrees the flank/side seam/underarm is
                      photographed by NEITHER panel, and an unreferenced region gets filled
                      with the cheapest completion available - the shopper's own shirt. The
                      synthesis clause is asserted to be geometric (wrap + extrapolate the
                      cloth) and NOT a cross-panel blend, which would contradict the
                      impassable-wall contract and re-open the 23f5953 double-print bug.
     image-first      "I picked a Spider-Man tee and it rendered a tuxedo." The reference
                      image was resolved, composited and delivered correctly; the model
                      simply was not using it. Decart's set() takes { prompt, image,
                      enhance } and nothing else - no negative_prompt, no image-strength -
                      so the only lever over how hard the image is weighed against the
                      text is HOW MUCH TEXT there is, and every builder was opening with a
                      garment DESCRIPTION assembled from catalog fields ("white t-shirt:
                      exact colour, texture and print") that the model could satisfy from
                      its own prior instead. The enumerated ban meant to stop it ("never
                      invent a ... suit, TUXEDO, tie, BOWTIE") shipped inside the POSITIVE
                      prompt, where a named garment is a token the sampler can steer
                      toward. Asserts the spec'd anchor's exact wording and its per-region
                      variants (an "upper garment" anchor on a trouser reference is the
                      same contradiction, reintroduced by the fix), that it leads every
                      builder and never sheds, that NO builder describes a garment any
                      more - stated as an absence, the only form that catches a new
                      well-meant clause being added - and that the payload actually
                      carries an image, since an image-first prompt with nothing on the
                      wire is the same failure through the other half of the call.
     garment-category-prompt
                      "I tried on JEANS and it put the catalog model's SHIRT on me."
                      The image-first fix froze the prompt into ONE string for the whole
                      catalog - and that string opened "Fit a standard t-shirt from the
                      reference image". On a trouser product it is a flat contradiction:
                      the prompt names a t-shirt, the reference photographs a model wearing
                      a shirt AND trousers, and nothing said which half was the product, so
                      the source model's shirt replaced the shopper's real one. The prompt
                      now branches on garment category - the anchor names the layer being
                      replaced AND pins the opposite layer to the live camera, which is what
                      the retired KEEP_TOP/KEEP_BOTTOMS used to do, folded into the one
                      sentence that cannot be shed. Asserts the classification (garmentType
                      outranks the Hebrew/English keyword fallback, and "short_sleeve" never
                      reads as "shorts"), both anchors' exact wording, that neither branch
                      preserves the layer it is itself replacing, that both fit the token
                      budget, and that EVERY builder branches - with the full-look builder
                      asserted as the deliberate exception, since it substitutes both layers
                      on purpose.
     model-agnostic   "It gave me the e-commerce model's shoulders." Every body-shape
                      defence in app.js aims at the model's TRAINING prior; none accounted
                      for the second human in the conditioning - a catalog reference is
                      almost always model-worn. IGNORE_SOURCE_ARTIFACTS is scoped to
                      non-human noise, so that figure was never named as off-limits.
                      Asserts the provenance split (cloth from the reference, body from the
                      live feed), that re-proportioning the garment is NOT licence to move
                      its print (which would fight BACK_TAIL.real's placement pin), that
                      ALL SIX builders carry it - parity with STRICT_INPAINT, since this
                      file already records a clause being missed at one site - and that it
                      is NOT pose-gated, unlike the two genuinely edge-on clauses.
     body-topology    "I turned 90 degrees and my shirt stretched with me." The body was
                      established ONCE, by the go-live presence gate, and never re-asked -
                      so the render stayed conditioned on the frame it was born in, and a
                      model handed a body that no longer matches its conditioning does the
                      cheapest thing available and DEFORMS the drape it already has. The
                      fix splits the two halves that were being fused: the GARMENT is
                      static and invariant, the BODY is dynamic and lives only in the
                      current frame. A continuous monitor re-measures the torso every tick
                      (yaw, pitch, depth, profile box - all scale-invariant, so walking
                      toward the lens is not a change of shape) and forces a REAL
                      re-conditioning dispatch when the live body has moved away from the
                      shape the current render was drawn against. Asserts the geometry,
                      the thresholds, the baseline semantics that make a slow turn fire at
                      all (it compares against the CONDITIONED shape, never the previous
                      frame), the hold-and-resume fallback for a body that goes unreadable
                      mid-rotation, that the dispatch actually reaches the wire past
                      applyGarment's no-op skip - and, most importantly, that the monitor
                      can never touch the garment half: no asset selection, no prompt edit,
                      no reference read.
     first-frame-integrity
                      "It renders a grey sweater for a second, then my shirt." Raw camera
                      frames start flowing the instant the WebRTC session opens, and
                      rtClient.set() - the call that delivers the reference - lands strictly
                      after that. In the window between the two, Decart is asked to render a
                      dressed person with nothing but its own prior, and its prior is a plain
                      grey top. The three existing reveal gates cannot catch it: a generic
                      sweater is not black, does not flicker, and arrives after the apply
                      resolved - armFirstFrameBilling's own comment names the hole. The fix is
                      upstream: withhold FRAMES (never the track - captureStream(0) emits only
                      on requestFrame, so the handshake is unaffected) until the garment is
                      acknowledged, so there is no window in which a default can be generated.
                      Asserts the gate on the REAL throttle driven against a fake camera, that
                      it opens from the single call site that means "a garment is on the wire",
                      that it self-releases loudly rather than stranding a session, the
                      prefetch that keeps the gated window short (every item now, not only
                      dual-view ones - and warm bytes ONLY, never a fetch moved onto the
                      go-live path), and the frame budget on the wire.
     input-gate-lifecycle
                      The same gate, timed against the rest of the cold start rather than
                      against its own API. "Frame 00:01 flashes a white shirt" was diagnosed
                      as the 6000ms ceiling auto-releasing before the reference landed; it is
                      not, and this pins why, so the next person to propose that fix reads the
                      reason instead of re-deriving it. The cold-start leash (2.5s) is strictly
                      inside the ceiling (6s), so a first apply is always decided before the
                      ceiling can fire, and a timed-out apply DISPOSES its gate rather than
                      racing it - connectRealtime() disposes before it mints, so the recovery
                      starts behind a fresh gate with a full ceiling. Also pins the one console
                      signature that separates the two real causes of a white first frame (the
                      ceiling's "auto-released after" warning vs the reference simply losing the
                      race to the first frame), and that every path out of "shut" ends at a
                      timer - the anti-strand guarantee, restated now that the settle, not the
                      ceiling, owns the opening on the acknowledged path.
     cold-start-passthrough
                      "It rendered me shirtless for three seconds, then put a shirt I never
                      picked on me." The ack proves the server RECEIVED the reference, never
                      that the render switched to it - so all three reveal gates can pass on a
                      frame that is still the camera forwarded untouched, which is what two
                      recordings show (a black t-shirt in 2026-08, a bare torso in 2026-09).
                      The fourth gate measures the one thing that differs - Decart's OUTPUT
                      against the INPUT the throttle is sending it, two 64x36 luma grids - and
                      holds the reveal while they are the same picture, re-dispatching the
                      garment while they are. Executes the probe against stub surfaces with
                      known pixels (identical, differing, noisy, and all four fail-open paths)
                      and drives the REAL armFirstFrameBilling with scripted verdicts: the
                      reported frame is held, a rendered frame reveals, the re-dispatch clears
                      all three wire fields, stops at its cap, never stacks on an in-flight
                      write, never fires into a dead session, and a fake clock past the ceiling
                      proves the gate can never hang a session.
     turn-hold        The last dressed frame is held from the FIRST sign of a turn, not
                      from the confirmed flip 2.5s later - the uncovered window is where
                      the shopper's real shirt came back. Plus every release path,
                      because a stuck hold hides the live feed entirely.
     prompt-reanchor  The garment renders, then quietly reverts part-way through the
                      session. Transitions re-issue the prompt (maybeUpdateProfile on an
                      autoProfile flip, maybeSwap on a front/back flip) but a shopper who
                      simply HOLDS a pose triggers neither, so the steering prompt is
                      asserted once at go-live and never again - against a diffusion
                      prior pulling toward "the person as photographed" the whole time.
                      Asserts the periodic re-anchor fires on cadence at EVERY pose (not
                      just edge-on), that the cadence is DERIVED from LIVE_DURATION_MS
                      rather than hardcoded (a hardcoded 4000ms inside a 5000ms billed
                      window could fire at most once, far too late for a reversion seen
                      ~2s in), that it respects the applying mutex / disposed / isLive /
                      isGarmentApplied guards, swallows a failed attempt instead of
                      throwing, shares timestamp bookkeeping with maybeUpdateProfile so a
                      transition and a scheduled re-anchor never double-fire, and that
                      its telemetry is session-relative so console output can actually be
                      lined up against a screen recording.
     signaling-retry  "WebSocket is not open" thrown from the SDK's signaling channel
                      during go-live (openAndJoin's join-frame race, see the SDK's
                      signaling-channel.js) used to fail the whole session with zero
                      retry. One bounded, narrowly-matched retry now covers it -
                      asserted here, including that a REAL auth/permission failure
                      still fails on the first attempt.
     reconnect        The SDK already retries a dropped mid-session connection
                      internally ("reconnecting", 5 attempts, 1-10s backoff) - but its
                      own recovery resends only the garment/pose that was live at the
                      ORIGINAL go-live moment, silently discarding every later swap or
                      rotation. Asserts the re-apply that fixes it fires only on a
                      genuine recovery (never the first connect), that a permanently
                      exhausted reconnect retires the session instead of leaving
                      billing/watcher timers running against nothing, and that a
                      normal user-initiated Stop can never re-enter that same path.
     apply-timeout    The initial rtClient.set() at go-live had no timeout of its own,
                      unlike the connect and first-frame stages either side of it. An
                      SDK-internal reconnect tearing down that call's transport in the
                      first second (and never rejecting the orphaned promise) could hang
                      it forever - "connected" already showing, the shopper's real
                      camera already live under it, the garment never arriving, no
                      error. Then the bound started firing for real, and ENDING the
                      session on it turned out to be the wrong response: shoppers got
                      "המדידה החיה נכשלה: timeout ממתין ליישום הבגד" in a modal for a
                      stage whose likeliest cause is a transport still settling - or, before
                      the wire mutex landed, a SECOND set() colliding with this one (goLive
                      arms the orientation watcher before its own first apply, so a shopper
                      already standing edge-on trips a pose transition inside ~500ms). The
                      timeout now buys ONE recovery: reset the client, re-send a lightweight
                      payload carrying the pristine garment image, and say so in a toast.
                      Asserts the race against APPLY_TIMEOUT_MS, that the recovery fires
                      exactly once and in order, that it is scoped to TIMEOUTS (a definite
                      failure still propagates unmodified rather than spending a second
                      token to fail again), that a session superseded on either leg bails
                      instead of continuing go-live's success path, that a SECOND failure
                      still ends the session visibly, and that a late settlement after the
                      timeout already won never surfaces as an unhandled rejection.
     variant-sync     A colour swatch moved the reference PHOTO and nothing else: the
                      prompt still named the item's BASE colour and the cart still sent
                      the base SKU, so Decart got a red packshot told it was black and a
                      shopper could buy a colour they never picked. Also the host bridge -
                      pearGetActiveGarment() correctly returns null with nothing selected,
                      but lux-interactions.js did `|| {}` and posted sku:"" to the store,
                      under an optimistic toast claiming success. Plus the detection
                      aspect-ratio gate, which rejects the plausible-SIZE/implausible-SHAPE
                      crops (shadow bands, wall columns) that every existing area gate
                      passes straight through to the VTON backend.
     mp4-export       The recorded try-on clip is asked for as H.264 MP4 FIRST on every
                      platform, not just on phones. WebM survives only as the fallback
                      for hosts that cannot record MP4 (Firefox, older Chromium), because
                      a .webm still beats no clip. Runs the real selection code and the
                      real constructor loop against simulated engines - including the case
                      that made the list ordered rather than a single pick: the leading
                      MP4 type names an audio codec while the recorded canvas stream is
                      video-only, so an engine can approve it via isTypeSupported and
                      still throw on construction. Also pins that the Blob carries the
                      negotiated container, that the filename suffix follows it, and that
                      a SAVED gallery clip remembers its own container instead of reading
                      the live session's recorderMime, which clearRecording() nulls.
     stream-continuity
                      "The whole app and camera freeze for 1-2s on every swap." The v136
                      clips show the page never stalled (recorder samples ~33ms apart) while
                      Decart's output repeated one frame for up to 2.1s at each turn. The
                      swap's input hold and the snapshot covers are now opt-in; this pins what
                      replaced them - the live camera cross-faded in over a silent output and
                      back out on resumed frames, never flapping on normal 10fps cadence,
                      never over a result or clip, geometry in lockstep with #aiVideo, and
                      blended into the recording at the same opacity.
     conditioning-trace
                      Two reports that meet in applyGarment()'s dispatch. THE TRACE, for
                      "I picked a specific garment and got a generic one": the prompt names
                      no product at all, so a generic render means the reference image is
                      not reaching the model - and every existing log describes the WIRE,
                      proving only that set() RESOLVED. A resolved set() is receipt, not
                      adoption. The trace samples the OUTPUT before the write and after the
                      model has had time to switch, and says which happened. Asserts it is
                      off without ?cond_trace=1, can never throw into a live apply, reports
                      an unreadable feed as INCONCLUSIVE rather than as "unchanged" - and,
                      most of all, that it is genuinely CALLED, in the right order: this
                      codebase has already shipped a correct guard that nothing reached.
                      THE ANGLE: buildPrompt() and buildCompositePrompt() both took the
                      frozen orientation and discarded it, so every render shipped the
                      FRONT anchor and turning around reproduced the chest print on the
                      back. The angle now SELECTS between frozen anchors instead of
                      appending a clause - which is the whole design, since the tuxedo
                      regression was beaten by cutting total text volume competing with the
                      reference image, and appending angleClause() here would re-open it.
     asset-prep-gate  The Liquid Glass preparation overlay, and the widened go-live
                      preload gate behind it. The active-garment chip used to paint the
                      UNVALIDATED handover photo (?garment_url=imgs[0] - first in DOM
                      order, validated by nobody) at full opacity for the whole 2.5s-27s
                      the front/back verdict took, then visibly mutate when the
                      correction landed, which reads as a glitch rather than as a
                      resolution. Asserts the counter can never reach 100 while work is
                      outstanding, that progress is monotonic (a late correction holds,
                      never rewinds), that the final card is repainted BEFORE the overlay
                      lifts - reverse those and the intermediate photo is uncovered for a
                      frame, which is the exact flash this removes - and that a warm prep
                      never paints the panel at all. Also pins the gate itself:
                      preloadGarmentAssets() is awaited on EVERY path now, not only the
                      AUTO_ANGLE one. Front-only runs - most of the catalog - previously
                      reached connectRealtime() with their reference never fetched,
                      decoded or content-validated at all.
     gender-switch    The Liquid Glass Men/Women switch (setupGenderSwitch), run for real in
                      jsdom. A gesture layer added on top of a control that already had a
                      click handler fails through its STATE: a tap handled twice clears the
                      choice it just made, and the click a browser may send after a drag
                      does the same. Asserts one setGender() per tap, tap-to-clear kept
                      (optional field), drag past half commits / short of half springs back
                      / never clears, the trailing click swallowed but a real tap after it
                      not, rubber band, pointercancel, RTL by measurement, and the markup /
                      CSS contract (centred, glass, --spring snap, pan-y, reduced motion).
     widget-dom       The REAL widget file, executed in jsdom against realistic
                      Shopify / WooCommerce / noscript / image-resizer markup.
                      Asserts the gallery is actually discovered on a lazy-loaded
                      gallery, which is the bug that started all of this. Also
                      stores the selectors do not know: adidas.co.il (Salesforce
                      Commerce Cloud), where the walk-up shipped the wishlist heart
                      as the garment, and schema.org JSON-LD-only pages.
     size-chart-scrape / size-chart-overlay
                      The storefront publishes its own size guide - real chest/waist
                      centimetres per size, and the chart the merchant gets judged
                      against when the parcel arrives - and calculateSize() was fitting
                      every shopper against our own global matrix instead. The widget now
                      reads that table (passively, at click time, never on page load) and
                      the room lays it over the vetted chart. The scrape suite runs the
                      widget for real in jsdom across the four shapes charts ship in, and
                      - the half that matters - across the tables that must produce
                      NOTHING: a colour table, a price column, a one-row table, garment
                      "Length". The overlay suite pins the line the whole feature rests
                      on: a merchant's chart may refine the fine-tune tie-break and may
                      NOT touch the height/weight kernel, so a bad scrape can at worst
                      move between two sizes that already fit, and can never invent a
                      candidate, flip adult/child, or turn a match into a no-match.
     otp-single-verification
                      "It asked me for the code twice." One correct code, entered once,
                      must equal access. Runs app.js's real OTP/identity block headless
                      and pins the three paths that each produced that one symptom: the
                      re-entry guard was a DOM property (btn.disabled) that the Enter
                      handlers never consulted, so two fast Enters dispatched twice - and
                      the server's store is destructive at both ends, so a second dispatch
                      either mints a second code (send overwrites) or reports `expired` on
                      a code that just verified (verify consumed); nothing was persisted
                      at the moment the code was ACCEPTED, so losing the following
                      /api/users round trip threw away proof that no longer existed
                      anywhere; and finishRegistration()'s degrade paths set the device id
                      but never stamped the auth clock, re-gating a verified shopper on
                      their next visit. §5 pins the server half - verification is now
                      idempotent inside the code's own TTL, which consumption does not
                      extend, so a retry the client never chose cannot cost a code.
     prompt-engine
                      Every prompt word moved server-side (lib/prompts.js, POST /api/prompt).
                      Proven exact over 351,779 prompts at the move; this keeps it: the real
                      browser path (promptFactsOf -> JSON -> sanitiser -> engine) over ~162k
                      prompts, hashed and compared with a value computed from the PRE-MOVE
                      engine. Also pins the two isBottomsGarment() copies as identical, the
                      browser's verdict winning, the facts list agreeing on both sides, and
                      no prompt wording left in app.js.
     orient-engine
                      Layer C's DECISION - front or back, and when the reference swaps - moved
                      to lib/orient-engine.js (a Cloudflare Worker in production). Proven exact
                      by replaying 4,116 scripted sessions through the old watcher and the new
                      shell + engine; this keeps it: 504 of them replayed through the REAL
                      watcher with the REAL engine behind a JSON round trip, hashed against the
                      PRE-MOVE watcher. Also pins the values both sides copy, the knob list the
                      browser forwards, the protocol's bounds, debug gating, and the decision's
                      absence from app.js. §6: the Worker's /size and /prompt answer exactly
                      what the server's modules answer, only to the room's origins.
     room-latency
                      "The whole interface is laggy" (2026-09-27): the fit and the prompt are
                      asked at the edge first with the origin as the fallback, the wire
                      prompts are prefetched before go-live, and the recorder draws only a
                      new picture. Pins the edge URL derivation, the fallback and its back-off,
                      the prefetch keys, and the recorder's gate.
     head-frame
                      "The front and back of the shorts got mixed up" (2026-10-08): framed from the
                      neck down, the pose model read the back as the front. The room marks a reading
                      whose head is out of the frame (headRoomStep - sticky; never on the nine head-in
                      clips, from the second reading on the shorts clip) and the engine counts the side
                      instead of reading it. The reported record replayed both ways, scripted 360 /
                      look / noise / step-in, and untouched without the flag.
     pose-follow
                      "The back wasn't right at the back, it took time to load" (2026-10-09): the
                      orientation tick waits for the pose loop's next reading when its latest is
                      stale - no inference of its own (POSE_SYNC cost camera fps). On a fake clock
                      (bounded, a task of its own, ?pose_follow=0), wired in POSE_SYNC's place, and
                      at the room's cadence on the recorded 360s: the same readings, the outbound
                      BACK on the same reading but sooner, the return unmoved.
     full-look
                      "Make both work well at the same time" (2026-10-10): the shirt and the shorts
                      together. AI Auto stitches the look per side (both fronts / both backs, built
                      ahead), the top is cut to its garment band (the bottom shown whole - its band
                      measured wrong), and the room remembers the garments a shopper tried (verified
                      galleries, per store) so "Complete the Look" can offer the other one.
     garment-box
                      "It just added the guy who models the shirt, with his back to the camera"
                      (FOX PEAK, 2026-10-08): the store's model is painted out of the REAR
                      reference. The band to keep (collar to hem) comes from the server
                      (GET /api/garment-box, lib/garment-box.js) - never a second pose model in
                      the browser. The margins (collar and hem in; head and jeans out), every
                      abstain (no person, unsure, tiny, fills the height), the model call (429
                      throws, only a verdict is cached) and the endpoint's host guard.
     live-timer
                      "If the camera doesn't see the whole body it isn't the best result"
                      (2026-09-29): the camera guide and the 3/5/10s self-timer. The timer
                      may only decide WHEN an already-verified reveal is shown - off is the
                      old path, an early render waits for zero, 3s counts after the render,
                      a torn-down session is never revealed, and nothing in it touches the
                      session. Run on a fake clock, with two mutations proven to fail it.
     pose-focus
                      "It has to work whatever the lighting" (2026-09-29): a far-back shopper in
                      a wide, backlit frame was never found by the pose model. When the whole
                      frame finds no body twice, a square window around the shopper is used -
                      its landmarks mapped back to whole-frame coordinates, following the hips,
                      handing back after three empty windows; nothing changes while the whole
                      frame finds the body; one inference per call; the full model is loaded.
     pose-contrast
                      White clothes on a white wall (2026-12-31): read from a contrast-raised copy,
                      only for a shopper who blends into the background, decided in the gate.
     cloak, rt-proxy
                      "Nobody should see anything related to the render engine or any AI we use"
                      (2026-10-03): every shipped file is cloaked (no vendor word survives, same
                      behaviour), and the engine, its media signalling, its telemetry and the pose
                      model's binaries are reached only through our edge, which translates.
     body-lock
                      "The shirt suddenly became a button-up in the middle, and it jumps when I turn"
                      (2026-12-23): the back photo went out on a look to the side and stayed on the chest,
                      and the full turn's own swap was lost to the cooldown. The reported clip's readings
                      through the real measurement and engine: one swap out, one back, none on a look.
     return-side
                      "The back disappears too fast" (2026-10-01): a swap lands on about the body angle it
                      was sent at, so main's 50-degree early return put the front on a back-facing body, and
                      its predictive BACK then put the back on the chest. The return waits for the chest
                      (the shoulder order past the side); predictive BACK stands aside when the order faces front.
     back-prime
                      "The back doesn't show / shows late" (2026-10-01): the render engine is slow on
                      an image the session has not sent (the back, first time) and fast on a repeat.
                      The hidden cold-start re-assert now sends the back once, then the front.
     token-origin
                      "The live measurement failed: Origin not allowed" on a new preview: the
                      render token was scoped to DECART_ALLOWED_ORIGINS only. A page on this
                      server's own host now also names its origin in the token.
     api-version
                      The edge answers /size and /prompt from the last deployed copy of the
                      engines; a stale deploy answered "top" where the room says "shirt"
                      (2026-09-30). The Worker stamps its answers with the engines' fingerprint
                      and a built room takes only a matching one - else its own origin.
     torso-twist
                      "Recognise it when only my back turns and my legs stay in place"
                      (2026-09-30): a torso turned away over planted legs - shoulders narrow in
                      the image, hips stay wide - votes BACK where the shoulder order abstains.
                      Never on a whole-body turn: twelve recorded 360s replayed, zero activations
                      (a loosened rule does fire on them); through the real engine the scripted
                      torso-only turn shows the back and main's measurement does not.
     size-fit-pin
                      The size charts and the fit moved server-side (lib/sizing.js,
                      POST /api/size). The move was proven exact over 1,458,028 cases;
                      this keeps that conclusion: the real client shell + the real module
                      over ~258k cases, hashed and compared with a value computed from
                      the PRE-MOVE browser code. Any change to any recommendation, even
                      1cm on one band, turns it red until re-pinned on purpose.
     static-allowlist
                      "The server was handing out its own source." express.static(__dirname)
                      served the repo: /server.js, /CLAUDE.md, /package.json, the scanner and
                      this test directory all answered 200. Slices server.js's real static
                      block onto a bare express app and asserts both halves - private paths
                      404 (an absence, so a new "just serve the root" line fails), public
                      ones still load, and ../ cannot climb out of a public directory.
     ready-signal-signals
                      "The kids verdict never reached the room." Once the classify call
                      settles the widget sends one of three PEAR_UPDATE_GARMENT messages,
                      and only the full re-anchor one carried the product signals. The
                      ready signal (classifier AGREED - the common path) and the failure
                      signal carried nothing, so garment_age_group and any size list that
                      resolved after the click were silently dropped. Runs the widget for
                      real in jsdom and asserts the CONTENTS of all three messages.
     scanner-extraction
                      The store scanner's HTML-scrape path (non-Shopify stores): no
                      SVG, no header/nav/footer image, one entry per photo, JSON-LD
                      Product photos first - every <img> on the page used to be
                      classified and cached into garment_cache.

   No network, no API keys, no camera - everything here is deterministic and runs
   in about a second. What it CANNOT cover is called out in the summary.
   ============================================================================= */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SUITES = [
  /* The logo becomes the shirt in its place, without crumpling or a freeze after the press, and the
     first screen's film carries the leaf in the store's own colour. */
  ["brand-motion", "brand-motion.test.mjs"],
  ["url-identity", "url-identity.test.mjs"],
  ["url-identity-widget", "url-identity-widget.test.mjs"],
  ["view-resolution", "view-resolution.test.mjs"],
  ["composite", "composite.test.mjs"],
  ["widget-dom", "widget-dom.test.mjs"],
  ["color-alternatives", "color-alternatives.test.mjs"],
  ["resume-place", "resume-place.test.mjs"],
  ["widget-combined", "widget-combined.test.mjs"],
  ["store-look", "store-look.test.mjs"],
  ["scanner-extraction", "scanner-extraction.test.mjs"],
  ["thumbnail", "thumbnail.test.mjs"],
  ["composite-handoff", "composite-handoff.test.mjs"],
  ["eager-composite", "eager-composite.test.mjs"],
  ["pending-flag", "pending-flag.test.mjs"],
  ["pending-gate", "pending-gate.test.mjs"],
  ["asset-prep-gate", "asset-prep-gate.test.mjs"],
  ["image-bytes-cache", "image-bytes-cache.test.mjs"],
  ["angle-race", "angle-race.test.mjs"],
  ["preload-composite", "preload-composite.test.mjs"],
  ["reference-resolution", "reference-resolution.test.mjs"],
  ["summoning-tokens", "summoning-tokens.test.mjs"],
  ["prompt-only-flip", "prompt-only-flip.test.mjs"],
  ["side-profile", "side-profile.test.mjs"],
  ["image-first", "image-first.test.mjs"],
  ["color-lock", "color-lock.test.mjs"],
  ["plain-back-anchor", "plain-back-anchor.test.mjs"],
  ["orientation-yaw-mirror", "orientation-yaw-mirror.test.mjs"],
  ["turn-yaw-window", "turn-yaw-window.test.mjs"],
  ["garment-category-prompt", "garment-category-prompt.test.mjs"],
  ["garment-category-detection", "garment-category-detection.test.mjs"],
  ["plain-tee-fidelity", "plain-tee-fidelity.test.mjs"],
  ["back-view-readiness", "back-view-readiness.test.mjs"],
  ["back-view-diagnostic", "back-view-diagnostic.test.mjs"],
  ["front-reference-guard", "front-reference-guard.test.mjs"],
  ["body-presence-gate", "body-presence-gate.test.mjs"],
  ["model-agnostic", "model-agnostic.test.mjs"],
  ["body-topology", "body-topology.test.mjs"],
  ["first-frame-integrity", "first-frame-integrity.test.mjs"],
  ["input-gate-lifecycle", "input-gate-lifecycle.test.mjs"],
  ["cold-start-passthrough", "cold-start-passthrough.test.mjs"],
  ["reveal-settle", "reveal-settle.test.mjs"],
  ["turn-hold", "turn-hold.test.mjs"],
  ["prompt-reanchor", "prompt-reanchor.test.mjs"],
  ["signaling-retry", "signaling-retry.test.mjs"],
  ["reconnect", "reconnect.test.mjs"],
  ["apply-timeout", "apply-timeout.test.mjs"],
  ["outfit-slot-isolation", "outfit-slot-isolation.test.mjs"],
  ["variant-sync", "variant-sync.test.mjs"],
  ["decart-debug-log", "decart-debug-log.test.mjs"],
  ["lower-body-guard", "lower-body-guard.test.mjs"],
  ["kids-adult-size-guard", "kids-adult-size-guard.test.mjs"],
  ["size-mismatch-view", "size-mismatch-view.test.mjs"],
  ["cart-size-variant", "cart-size-variant.test.mjs"],
  ["kids-product-sizes", "kids-product-sizes.test.mjs"],
  ["adult-pants-sizing", "adult-pants-sizing.test.mjs"],
  ["stock-fallback", "stock-fallback.test.mjs"],
  ["stock-dom-scrape", "stock-dom-scrape.test.mjs"],
  ["numeric-pants-sizing", "numeric-pants-sizing.test.mjs"],
  ["mp4-export", "mp4-export.test.mjs"],
  ["conditioning-trace", "conditioning-trace.test.mjs"],
  ["stream-continuity", "stream-continuity.test.mjs"],
  ["gender-switch", "gender-switch.test.mjs"],
  ["cdn-url-integrity", "cdn-url-integrity.test.mjs"],
  ["product-image-trust", "product-image-trust.test.mjs"],
  ["otp-single-verification", "otp-single-verification.test.mjs"],
  /* Face or fingerprint instead of the next code: only after a code, once per answer, and never in the way. */
  ["passkeys", "passkeys.test.mjs"],
  ["size-chart-scrape", "size-chart-scrape.test.mjs"],
  ["size-chart-overlay", "size-chart-overlay.test.mjs"],
  ["jsonld-sizes", "jsonld-sizes.test.mjs"],
  ["size-chart-parser-sync", "size-chart-parser-sync.test.mjs"],
  ["size-chart-shared-fixes", "size-chart-shared-fixes.test.mjs"],
  ["scanner-size-charts", "scanner-size-charts.test.mjs"],
  ["store-size-chart-api", "store-size-chart-api.test.mjs"],
  ["stored-size-chart", "stored-size-chart.test.mjs"],
  ["static-allowlist", "static-allowlist.test.mjs"],
  ["size-fit-pin", "size-fit-pin.test.mjs"],
  ["prompt-engine", "prompt-engine.test.mjs"],
  ["orient-engine", "orient-engine.test.mjs"],
  ["orient-link", "orient-link.test.mjs"],
  ["room-latency", "room-latency.test.mjs"],
  ["live-timer", "live-timer.test.mjs"],
  ["pose-focus", "pose-focus.test.mjs"],
  ["pose-contrast", "pose-contrast.test.mjs"],
  ["torso-twist", "torso-twist.test.mjs"],
  ["api-version", "api-version.test.mjs"],
  ["token-origin", "token-origin.test.mjs"],
  ["back-prime", "back-prime.test.mjs"],
  ["return-side", "return-side.test.mjs"],
  ["body-lock", "body-lock.test.mjs"],
  ["cloak", "cloak.test.mjs"],
  ["rt-proxy", "rt-proxy.test.mjs"],
  ["store-chart-recommendation", "store-chart-recommendation.test.mjs"],
  ["browser-capture", "browser-capture.test.mjs"],
  ["image-chart-ocr", "image-chart-ocr.test.mjs"],
  ["manual-import", "manual-import.test.mjs"],
  ["capture-flow", "capture-flow.test.mjs"],
  ["ready-signal-signals", "ready-signal-signals.test.mjs"],
  ["garment-cache-age-group", "garment-cache-age-group.test.mjs"],
  ["engine-exp", "engine-exp.test.mjs"],
  ["garment-box", "garment-box.test.mjs"],
  ["garment-fit", "garment-fit.test.mjs"],
  ["head-frame", "head-frame.test.mjs"],
  ["pose-follow", "pose-follow.test.mjs"],
  ["full-look", "full-look.test.mjs"],
  ["body-estimate", "body-estimate.test.mjs"],
  ["photo-scale", "photo-scale.test.mjs"],
  ["photo-tryon", "photo-tryon.test.mjs"],
  ["garment-facts", "garment-facts.test.mjs"],
  ["classify-reply", "classify-reply.test.mjs"],
  ["fit-ladder", "fit-ladder.test.mjs"],
  ["fit-shed", "fit-shed.test.mjs"],
  ["heavy-reference", "heavy-reference.test.mjs"],
  ["prompt-token", "prompt-token.test.mjs"],
  ["pregen-backs", "pregen-backs.test.mjs"],
  ["brands", "brands.test.mjs"],
];

/* ── PREFLIGHT: DOES THE SOURCE EVEN PARSE? ────────────────────────────────────────
   THE BUG THIS CLOSES, and it is a hole in this whole directory rather than in any one
   suite. Every suite here extracts a FRAGMENT of app.js - a function body, a const block,
   a marked statement - and evaluates it in a sandbox. That is deliberate (app.js is a
   15k-line browser script with DOM-coupled module scope and no module system), but it
   means NOTHING here ever parses the file as a whole. So a top-level SyntaxError - the
   classic being a duplicate `const` introduced by adding a constant whose name is already
   taken 6,000 lines away - leaves every suite GREEN while the fitting room fails to load
   at all for every shopper. That happened: a new FABRIC_COLOR_NAMES table was first added
   as COLOR_NAMES, colliding with the existing label palette, and the full suite passed.

   `node --check` parses without executing, which is exactly the check wanted here: syntax
   only, no DOM, no side effects, no stubs to maintain. NOT `new Function(src)`, which was
   the first attempt and cannot work - app.js is ESM (it imports CONFIG from config.js) and
   `new Function` parses script syntax, so every run would have failed on the import line
   and the check would have been reverted as broken. Runs FIRST and bails, since a file
   that cannot parse makes every downstream result meaningless. */
/* server.js and scanner/scan-store.js are sandboxed in fragments by the suites below
   exactly like app.js is - url-identity, scanner-extraction and cdn-url-integrity all
   slice them - so they had the identical hole and were simply never listed here. A
   syntax error in either leaves every suite green while the API 500s on boot and the
   crawler dies on start. They parse as ESM ("type": "module"), same as the other two. */
const PARSE_TARGETS = [
  ["fitting-room/app.js", "../fitting-room/app.js"],
  ["widget/pear-widget.js", "../widget/pear-widget.js"],
  ["server.js", "../server.js"],
  ["scanner/scan-store.js", "../scanner/scan-store.js"],
];
process.stdout.write(`\n─── parse preflight ${"─".repeat(45)}\n`);
let parseFailed = false;
for (const [label, rel] of PARSE_TARGETS) {
  const target = fileURLToPath(new URL(rel, import.meta.url));
  const r = spawnSync(process.execPath, ["--check", target], { encoding: "utf8" });
  if (r.status === 0) {
    console.log(`PASS  ${label} parses as a whole file`);
  } else {
    parseFailed = true;
    const msg = ((r.stderr || "").match(/^\w*Error:.*$/m) || ["(no message)"])[0];
    console.log(`FAIL  ${label} does NOT parse: ${msg}`);
    console.log(`        no suite below can see this - they all sandbox fragments`);
  }
}
if (parseFailed) {
  console.log("\n" + "═".repeat(64));
  console.log("PARSE FAILURE - the page would not load. Fix this before reading anything else.");
  process.exit(1);
}

let failed = 0;
for (const [name, file] of SUITES) {
  const path = fileURLToPath(new URL(file, import.meta.url));
  process.stdout.write(`\n─── ${name} ${"─".repeat(Math.max(0, 60 - name.length))}\n`);
  const r = spawnSync(process.execPath, [path], { encoding: "utf8" });
  const out = (r.stdout || "") + (r.stderr || "");

  if (/ERR_MODULE_NOT_FOUND/.test(out) && /jsdom/.test(out)) {
    console.log("SKIPPED - jsdom not installed. Run: npm install");
    continue;
  }
  // Only the verdict lines, so the suite output stays readable; the widget file
  // logs heavily by design and that noise belongs in a browser console, not here.
  const lines = out.split("\n").filter((l) => /^(PASS|FAIL|SKIP)/.test(l) || /^\s{8}\S/.test(l));
  console.log(lines.join("\n") || out.trim());
  if (r.status !== 0) failed++;
}

console.log("\n" + "═".repeat(64));
if (failed) {
  console.log(`${failed} suite(s) FAILING`);
  process.exit(1);
}
console.log("All suites passing.");
console.log(
  "\nNot covered here (needs a live environment):\n" +
  "  · Gemini classification accuracy and the generated rear view (needs GEMINI_API_KEY)\n" +
  "  · The Decart realtime session and the actual garment warp\n" +
  "  · Camera orientation detection - see archive/BACK-VIEW-DIAGNOSTICS.md §4 for the\n" +
  "    console trace that verifies it against a real webcam."
);
