# PEAR — project status

Living file. **Every task ends by updating it** (CLAUDE.md §9). Newest facts win.
Hashes are on `main` unless a branch is named. Stages: *not started · in progress ·
done · blocked*.

_2026-12-31 · **Passkeys for shoppers** (CLAUDE.md §7.43), PR 23: tried by the owner on the preview ("it works"), merged on his word. After the e-mailed code the room offers face/fingerprint for next time. Added after his test: the button only where a passkey exists, an animation when one is accepted, the logo-to-shirt move for a shopper who signs in and skips the measurements, and the "a month passed" form no longer opens early in a browser that has not seen the shopper. `supabase_setup_v24.sql` ran. No Worker deploy. **Not tried yet:** adding a passkey from an iPhone inside a store's page (the small window)._
_2026-12-31 · **the measurement starts only when the whole body is in frame** (CLAUDE.md §7.42), PR 21, merged on the owner's word ("merge it to main without me measuring again"): head to feet and both hands in the middle of the picture, still for 0.8s, nothing covering the body, guidance in Hebrew and English; asked again at the reveal. White clothes on a white wall (or dark on dark) are read from a contrast-raised copy of the picture, for those shoppers only. No Worker deploy. **Not measured on the real engine:** a turn at that distance - the same rule was turned off on 2026-10-18 after turns went wrong; if they do again, `?full_body=0` shows the old gate and the merge is reverted. A real white room has not been tried either._
_2026-12-31 · **"Estimate from a photo", more accurate** - merged to main 2026-12-31 on Yair's approval (they tried the preview and found it closer to their own numbers); rollback `dpl_BPwRh8Lht3MRPJgMX5ky5rc8kAhP`. **The height is measured from the background** (`lib/photo-scale.js`): the model only locates the body and any of 50 kinds of objects of known size (doors, fridges, washing machines, tables, chairs, beds, wardrobes, cabinets, bookcases, cars, bicycles, railings, a football goal...), the code calculates the height over every plausible camera height. A bed or a chest of drawers alone differs too much between homes to measure from: it only confirms the height the body looks (within 12 cm), otherwise the shopper is asked. Nothing usable → the shopper reads "not enough detail in this photo", types the height, and the same photo gives the rest. **One cheap reading** (`gemini-3.1-flash-lite`) replaced three on the dearer model: on 28 athletes with published numbers and the height typed, the weight is off by 4.8 kg on average (old version 5.3, three dear readings 4.9; max 14). Cost by the logged tokens: ~$0.0012 an estimate, ~$0.0006 with the height typed or when nothing can be measured (the live version ~$0.0006, the previous preview ~$0.004). **Height, on rendered 3D scenes only** (one figure, known heights 155-196 cm): 14 scenes made after the tuning - 13 measured, 4.0 cm off on average, 8 at most, the empty one refused; the 27 it was tuned on - 19 measured, 4.8 on average, 13 at most. **The new furniture, 20 more rendered rooms:** 12 answered, 7.5 cm off on average, 16 at most, 8 asked for the height (one of them "no person"); wardrobes, beds and drawers are weaker rulers than doors and fridges. The 14 earlier scenes again on the same build: 12 measured, 4.5 on average, 9 at most. **On 29 real photos (2026-12-31, White House, Moncloa and Washington Mystics on Flickr, four men and one woman with published heights, faces blurred so the model cannot know who it is): height from the background is NOT reliable.** The first build was up to 24 cm off, because those doors are taller than a home's. Now one object alone, or two that contradict each other, only confirms the height the body looks; an object cut by the photo's edge is ignored. Then 23 of 29 asked for the height and 6 answered: five within 6 cm, one 24 off (209 for a 185 cm man: a coffee table and a chair were both read too tall, so they agreed). A measurement more than 20 cm from the look is now asked instead (it was 25; set after this one photo). The look itself reads ~185 for nearly every man, so those five prove little. The scene numbers above are from before this rule: it answers less often now. Not tested: a real photo in an ordinary home. The athletes' photos hold no such object, and none got a height. Chest, waist and leg length are always filled; a reading that is missing or implausible is derived with `estimateBodyMeasurements()` and never sent to the fit as a measurement; their accuracy was not measured. No Worker deploy. The live site keeps its brand-key lock. **Waiting on you:** nothing. Photos taken in ordinary homes, with the real height, would show how often it answers there._

_2026-12-23 (evening) · **"the shirt became a button-up in the middle, and it jumps when I turn"** (CLAUDE.md §7.39): fixed (259f547) and live: Worker 387d30b1 first, then main. The fix you approved on 11-08 had been deleted by the 11-12 revert, and every improvement since 10-31 ran under the TEST key only - your 18:10 session was the first with the store's real key. Restored, and every shopper gets the room you measure. Recorded turns with the back on a visible chest: 211 of 492 -> 10 at best, 69 -> 18 on a slower landing; it can still go wrong when the pose model mistakes the back for a chest. Three real sessions: the V-neck and PEAK clean on every frame of 8s; the third was cut at 2.8s because **the render account ran out of credits**. Shorts, long pants and a full look are not yet measured on the engine._
_2026-12-23 (merged, Pear PR 18 and pear-admin PR 4). pear-admin's Brands screen redesign merged and live (pear-admin PR 5). A session is filed under its brand's store (`brands.storeOf`), so the admin's store filter follows the key. Older rows stay "unassigned"._
_Last updated: 2026-12-23 · **FOX room opened black** (a pass saved by the previous widget had no colour, so the cart button's was used): fixed on `claude/project-thread-itawfw` (24dcd37), unit + visual green, waiting for the owner's merge. **the key sets the store's look** (CLAUDE.md §7.38), merged: a colour per brand (admin, read off the store's site on creation) themes the fitting room from the key alone; the button on the store's page keeps its own look (black on FOX, the owner's call). `supabase_setup_v19.sql` ran on 2026-12-23 (FOX = `#e21836`). Not measured on the real engine; the admin screen not viewed with real data (needs a login). **Waiting on you:** add the embed code on FOX's product pages._
_Earlier: 2026-12-23 · **the room's interface rebuilt** (CLAUDE.md §7.37): one control system, new words, the logo-to-shirt transition, a film made in code on the first screen, an app icon, a refresh keeps the shopper's place (room and widget), an account button with "Log out", the brand's colour in a few chosen places. ~90 MB less memory, 18 MB -> 3.9 MB on the first screen (1.9 on a phone). Unit 110/110, visual 40/40 on source and build, prompts byte-identical, no Worker deploy. **Not measured on the real engine** - your next session is the check._

_Earlier: 2026-12-22 · **Only a store with a key** (CLAUDE.md §7.36): `BRAND_ENFORCE=on` closes the room, the costly calls and the code e-mail to everyone without a brand key; only FOX has one._

_Earlier: 2026-11-25 (evening) · the picture's receive buffer is **150ms instead of 80** on main, for the jumps during a turn (CLAUDE.md §7.32); a local browser check confirms it applies (frames held 60 -> 129ms), unit + visual 40/40 green. **Not measured on the engine** - your next session is the check; 0.08 is the way back. §7.31 (fresh pose model per measurement) is on main (6954b3e)._

_Update 2026-11-26 (night) · side triangle cuts (V-neck): the back-view wording names the garment as the front does (CLAUDE.md §7.35), TEST sessions only. The owner asked to ship it after shelving it earlier. Needs the Worker deployed BEFORE the push. Not yet measured on the engine. Length: no change made._

_Update 2026-11-26 (evening) · the shirt colour jumping through the turn: the rear photo of a light top goes a shade lower, TEST sessions only (CLAUDE.md §7.34). On main; unit, build, qa:visual 40/40 green, prompt unchanged; no Worker deploy. **Not yet measured on the engine.**_

_Earlier: 2026-11-25 (noon) · **committed, not pushed:** a repeat measurement gets a fresh pose model, as the first one has (CLAUDE.md §7.31) - the likely cause of the strange 2nd run (stale shoulder order, FRONT 2s late, rear photo on the chest); first run, turn engine and prompts unchanged, no Worker deploy. Unit + visual 40/40 green; not measured on the engine._

_Earlier: 2026-11-25 · **Store image scanner audit (read-only, no code changed).** `scanner/scan-store.js` is a manual command line tool, not wired to the server or any UI. (1) It writes no `classifier_version`, so with v12 in place the server treats its rows as stale and classifies again. (2) On FOX one tested photo is `cdn.shopify.com/s/files/…` in `/products.json` and `fox.co.il/cdn/shop/files/…` on the product page; `canonicalImageUrl` gives two different keys, so rows (and prepared backs, keyed the same way) can miss; the widget's `.js` merge returns the cdn.shopify.com spelling, and which one wins live was not measured. (3) A failed `/products.json` page ends the scan silently; non-Shopify stores get only products linked from the home page; no schedule or per-store progress. The size-chart capture is a separate mode and is unaffected. Five related tests pass. Not fixed._

_Earlier: 2026-11-25 · Your 10:35 sessions: angles and length good. The hem notches are not in the product photos (all six checked) - a TEST-only hem clause is live to try (CLAUDE.md §7.30; Worker a836cff6, main 037017b, owner-approved deploy, rollback 1ce110ae - the turn verified unchanged on the edge; shoppers unchanged). Found why the second session showed a plain front 4.0-6.4s (a pose failure that left the turn's order stale) - not changed, it is turn code; needs your yes. The hand-grab at the start has no proven fix._

_Earlier: 2026-11-24 (night) · **working tree, uncommitted:** an EXPERIMENT for "the shirt starts huge, then settles" - a top's front and rear redrawn to one garment-box size (x0.82 of the front's), TEST sessions only (CLAUDE.md §7.29; `fitReferenceBox`, `garment-box` §11). The turn is untouched (5a0cf16's, Worker 1ce110ae). Not measured on the engine; one TEST session per value is the check._

_Earlier: 2026-11-24 (evening) · **the turn is 5a0cf16's again** - your last "works perfectly" that covered the garment's length and the turn (2026-11-12, preview + test Worker d2ec3ba1). The half-turn rule of 17:30 (§7.28) is reverted; the production Worker is rolled back to 1ce110ae (deployed from the 5a0cf16 tree). The tree differs from 5a0cf16 only by the 8s window (§7.27). Seen in your 17:47 shorts session: the rear-to-front size redraw (§7.24) is for shirts only - the shorts' front photo goes whole and its rear photo masked, so their size can jump at a swap; no approved version covered shorts._

_Earlier: 2026-11-24 (17:30) · **main = 9c4769a, live on app.pear-ai.io (dpl_4dysdi8M…, the countdown reads 8)** - the 8s window; Vercel's `DECART_API_KEY` updated by you at 17:12 and in that deployment. **The half turn (CLAUDE.md §7.28) on main dae5cc7, Worker pear-orient 5364c65d-7879-4ac3-a8b5-4019f1acb409 deployed first** (rollback target 1ce110ae): the return now arms on a turn to the side that comes back. Verified over wss://rt.pear-ai.io/orient on your 17:21 records: the half turn's FRONT at 0.28 (11916, was 0.71), the full 360 unchanged, `return_side=0` the old return; X-Pear-Api a867dcc5e62d4ea5 unchanged. Not yet measured on the engine._

_Earlier: 2026-11-24 · **working tree on main (0a04764 + uncommitted):** the measurement window is **8s instead of 5s** (`LIVE_DURATION_MS`/`VIDEO_LENGTH_MS` in `fitting-room/app.js`; the countdown, billing stop and clip follow; the re-anchor cadence stays 625ms; CLAUDE.md §7.27) - **16 credits a session instead of 10**. Unit suite, build and `qa:visual` (40/40) green, `trace:prompt` byte-identical; **not measured on the real engine yet** (§7.1). The new render-engine key is in the local `.env` and mints a token; **Vercel (Production + Preview) still has the old one** - yours to set, then redeploy. No Worker deploy needed._

_Earlier: 2026-11-12 (evening) · **main = 0a04764, tree = 5a0cf16, reverted from ff2a5ea at the owner's request** (5a0cf16 is the last build the owner measured and approved, "works perfectly", on the branch preview with test Worker d2ec3ba1; b00cf88, 7a240ab and ff2a5ea made the room worse for him). **Production Worker pear-orient 1ce110ae-4011-44ee-b6ee-4a4dd49273a7**, deployed BEFORE main; `rt.pear-ai.io/size` answers X-Pear-Api a867dcc5e62d4ea5, and the served room carries the same. Vercel production READY on 0a04764 (dpl_9DTfbqdssrkh97tghhW7PXq78y1z), aliased to app.pear-ai.io. **Rollback target:** ff2a5ea (kept on `feat/prompt-off-browser-pregen-backs`) + Worker b96af6a1-8673-424b-bbfc-626c57e7646e. What leaves production with the revert: main's §7.23 garment kinds (TEST only), §7.24 return floor 430, §7.25 outbound landing, the terminalx whole-gallery widget fix (bb2e099) and 7a240ab's rear-redraw switch-off. At 5a0cf16 the redraw is on in TEST sessions; a shopper's session never had it._

_Earlier: 2026-11-12 · **working tree, uncommitted:** the fit sentence read from the store's photo of the garment worn (CLAUDE.md §7.25; `lib/garment-fit.js`, `/api/garment-fit`, `readGarmentFit()`, `getPhotoFitModifier()`; TEST sessions only, a shopper's wire byte-identical). Not measured: needs the test Worker deployed and the branch's Preview `PEAR_ORIENT_URL`. Measured 2026-11-11 from five TEST records: the three 360s at 15:20-15:21 decided and were acknowledged on time (209-298ms); the 15:10 "back left on the front" was one 1,473ms BACK acknowledgement, not ours; §7.24's scaling did not act in any of them (the rear sent had no model)._

_Earlier: 2026-11-11 · **working tree of `feat/prompt-off-browser-pregen-backs`, uncommitted:** "90 degrees and back shows the back on the front" - the early BACK is now withdrawn when the chest comes back round (CLAUDE.md §7.23; `lib/orient-engine.js` + `return-side` §1.22-§1.26, §4e). A 360 decides exactly as before (every orientation suite prints the same output). **Not committed, not deployed, not measured on the real engine** - production (main 189a9ce, Worker 65c50a36) is untouched._

_Earlier: 2026-11-07 · **main = 189a9ce** (fast-forward of `feat/prompt-off-browser-pregen-backs`): the page never holds the prompt (§7.21), back photos prepared by the scanner (§7.22, a plan by default - no paid run yet), the fit clause never dropped silently and the closure lock outranking it (Yair's decision, CLAUDE.md §0, `fit-shed` §5, 7 mutations killed). **Worker deployed first: pear-orient 65c50a36-02ff-446b-b890-267293a50fe6** (rollback target dda491e4), fingerprint a96159d14315b11b on the edge and in production's room; /size and /prompt verified against the local modules. One TEST try-on on production (CHICAGO shorts 3108650200, a synthetic page - FOX answered 429): the shorts from the first frame, lettering and stripe on the front, plain back, every prompt from the edge, no words or secrets on the page. Seen, not investigated: the room offered a kids' ladder (4-18) for that product to a 178/74 body._

_Earlier: 2026-11-02 · branch `feat/prompt-off-browser-pregen-backs`: decision B taken (a shed clause is allowed, with a record); §7.21 and §7.22, neither live yet · main: the edge Worker was running a reverted engine (ba53a7f, 10-15) and has been redeployed from main and verified (fingerprint + replayed turns). The garment's colour/print/plain-back facts now reach the prompt in TEST sessions, with "dark brown" for PEAK instead of "charcoal" (CLAUDE.md §7.14) - **live on production (eed37f3, Worker 0f81922d)**; v12 ran 2026-10-31; the classifier's looping reply it exposed is fixed (023aab6) and verified on production (CHICAGO #000000 \"CHICAGO\" plain back, PEAK #4b3a36); **measured on the real engine 2026-11-01** (§7.14): CHICAGO black with its lettering, side stripe and plain back, every frame right; PEAK warm dark brown (not grey) but darker than the photo in a dim room - no A/B yet. The PEAK A/B (same session without the sentence) rendered the same colour - the sentence does not move it; kept TEST-only until a measurement shows a gain (6 credits in all). The rig is in scripts/rig/ (§7.15). Every runtime model call now reads the whole reply with a length cap (lib/model-reply.js); an empty reply is no longer cached as an answer. The rear/front mask's band is now waited for until go-live (CLAUDE.md §7.16) - measuring it. Audited what the browser can read (§7.18: no key, no source map, no prompt wording in code; the token route no longer mints an unscoped token, lifetime capped at 5 min). The size sentence no longer drops on TEST requests (§7.17); measured: it reaches the engine but the render does not visibly change with the size - kept TEST-only. The reveal now also holds while the primed back is in flight (§7.19). The engine failed in 6 of 12 sessions on 2026-11-01 (giant shirt, rear photo in the scene, no first frame, a disconnect). **The garment matrix (§7.20, 5 credits):** the maxi skirt renders as trousers - naming it a skirt in the prompt was measured (y1: trousers in front, knee shorts at the back) and REVERTED; the zip jacket's generated rear went as a 1.6 MB PNG and froze the render - now a 92 KB JPEG, measured (y2: no stall, 9 fps, the zip jacket on the front) and live for every shopper since, its back view lost to the engine pasting the masked rear into the scene as a giant panel (first reported as "unmasked" - wrong, corrected in §7.20); the button-down session was lost to an engine disconnect (1011). Shoppers' wire unchanged._

_Earlier (2026-10-14): 2026-10-14 · branch `fix/classify-latency` (3 commits on main a38357f, **waiting on your approval to merge**): the go-live button waited 11-25s after the camera opened on production (classification 18-22s - a garment_cache schema probe on every read); now 0.7s, and the two room/widget bugs the faster verdict exposed are fixed with it (the verdict lost before the room loaded, and lost on the size screen - the close-up front photo as the back) - CLAUDE.md §2.46. Measured on the FOX shorts 1154009415: front, sides, back and front again correct, no wait, no stall. The engine refused every session 2026-10-13 17:16Z to ~09:00Z 10-14 and has worked since._

_Earlier (2026-10-11) · REVERTED IN PRODUCTION at the owner's request ("it doesn't work the way it did before it was on main"): main is bf7a9e2, whose tree IS a79b500 (this morning's build), and the orientation Worker is rolled back to e55ef6c6 (the version a79b500 ran with). Everything below is on preview-oct8 only, not live. Replaying the owner's three sessions through both engines gave the same back/front decisions, so the Worker was not the cause; in both clips the shopper faces the lens while the records show a back sent ~1.5s in (yaw 67-85 read on a front-facing body). Was briefly shipped as ff3ae2d with Worker 2204800d: Liquid Glass design pass (one material, bubble press, liquid thumbs, SF font, no emojis); a UI pass at every device size; the full look in AI Auto - its back composite primed at connect and its front outfit as the session's floor - verified through the engine (s9: both garments, the back print on the back view, reveal 5.6s); s6/s7 lost to the measurement rig's camera, fixed; not on main · branch `claude/project-thread-cr4uyn`: size-guide capture Phase 2, [PR #1](https://github.com/pearInd/Pear/pull/1) ready for your review (scanner only)_

## At a glance

| Workstream | Stage | Where |
|---|---|---|
| Brand keys, domains, usage | live; enforcement ("on") shipped 2026-12-22 at your request, only FOX has a key | main |
| Children's sizing (kids/adult guard) | done (core); follow-ups open | main |
| Other colours when the size is sold out (FOX) | merged to main 2026-11-26 on your "מזג", inside [PR #10](https://github.com/pearInd/Pear/pull/10) (the combined branch you tested carried this branch up to `5551984`); no Worker deploy needed (no `lib/` change). CLAUDE.md §7.33 | main |
| Suggested size when no exact size fits (183/73 "no size" report) | merged ([PR #2](https://github.com/pearInd/Pear/pull/2), `d69562d`); follow-up [PR #3](https://github.com/pearInd/Pear/pull/3) (152/77 -> M; everyone between S and XXL gets a size); PR #4 (smaller than S -> suggested S); then a `wrangler deploy` | main + branch |
| Store size guides (Phase 0 + 1 + store-chart decides) | in progress — shared-parser fixes, all-charts key (v16, run) and the store-chart decision shipped `0fccee8`, and run server-side since the merge (`lib/sizing.js`, proven identical over 146,440 cases - CLAUDE.md §2.27); **adidas re-save waiting on you** | main |
| Store size guides — Phase 2: capture any store (browser, image OCR, manual import, one command) | done — merged to main 2026-10-13 ([PR #1](https://github.com/pearInd/Pear/pull/1), `306173f`); 2026-10-14: fox men's pants + castro men's jeans saved and live; no new stores unless you ask | main |
| Go-live wait (classification 18-22s) + the verdict reaching the room | done on the branch, **merge waiting on you** (CLAUDE.md §2.46) | `fix/classify-latency` |
| Ready-signal product signals fix | done | main `137188d` (merge of `3fb3c37`) |
| JSON-LD size list (proposal B) | done | main `bd766b2` |
| Size-chart "inches" backspace-byte bug | done | main `3345467` |
| garment_cache rows missing `age_group` | code done — full backfill **deferred by choice** (demo products only for now) | main `ef1d28d` |
| `DECART_ALLOWED_ORIGINS` / token origin | done (Vercel env set + redeployed 2026-10-02); the preview-origin fix is on main with the merge | main |
| Back-image orientation (front/back on a turn) | live since 2026-12-23 (CLAUDE.md §7.39-§7.41): the back waits for the side, a wrong photo is corrected, one room for every shopper; V-neck and PEAK measured clean; **pants and a full look still to measure, waiting on the engine's credits** | main |
| Hebrew/English i18n | done (core); 2026-10-15: Screen 1's "item selected" banner follows the EN/עב toggle (was Hebrew-only) - branch `claude/item-banner-language-e3ft7f`, waiting on your approval | main + branch |
| Security hardening + client-code hiding | done on main with the merge (engines server-side, minified/cloaked build, the render engine behind our edge - CLAUDE.md §2.11-§2.24); **the GitHub repo is still public** and **key rotation pending on you** | main |
| Render engine account | **out of credits since 2026-12-23 18:58 (yours to top up)**. 2026-11-24: a new key given - in the local `.env` and verified (a token minted); **Vercel Production + Preview not yet changed (yours)**. Before that: the Decart key was replaced by you 2026-10-04 (Vercel Production + Preview); the old account had run out of credits ("Insufficient credits", now shown to a shopper as "unavailable right now" within ~1.5s) | Vercel env |
| Landing / brand video | done | main `e8d2c7f` |
| Black-screen on reopen | done | main `3a533d6`, `af5f4d4` |
| Visual QA gate | done, known flaky (§8.5) | main |
| The room's interface, rebuilt (2026-12-23) | done, on main; a real session is the check (CLAUDE.md §7.37) | main |
| Liquid Glass UI + consent gate | look replaced 2026-12-23 (row above); the consent gate stands | main `0827e51`, `89a5848` |
| Store colour themes (FOX: red/white/black, flat, text by reading direction) | merged to main 2026-11-26 on your "מזג" ([PR #10](https://github.com/pearInd/Pear/pull/10)); Vercel only, no Worker deploy. **FOX's embed must add `data-pear-theme="fox"`** - without it the room is PEAR's default. 2026-11-25/26, theme only: the "verified" check, the green step line, every arrow and all hover effects removed, gender switch centred; the page is the clean white cut you chose (one 10% accent wash at the top corner). The branch also carries the similar-items work (`claude/project-thread-17ltt0`, 5551984) so one preview script shows both | main |

## Waiting on you (manual steps)

- [x] **§7.39 is live (2026-12-23):** Worker 387d30b1 (rollback cfb9e170), then main.
- [ ] **Top up the render engine's credits (2026-12-23, 18:58)** — it answers "out of credits"; until then no store can measure.
- [ ] **After the top-up: 2 more real sessions** (shorts and shirt + shorts, a fast turn) — not measured with §7.39's build; needs your OK for the credits.
- [ ] **The test script needs a real key** — production enforces keys now (`BRAND_ENFORCE=on`, checked 2026-12-23): `data-pear-key="TEST"` is
  refused and the button does not appear. Use FOX's `pk_` key from the admin, on fox.co.il; `data-pear-trace="1"` keeps the flight recorder.
- [ ] **One real session on the new interface (CLAUDE.md §7.37)** — nothing that reaches the engine changed, but the room was not
  measured live (it spends credits). Worth a look on a real iPhone and iPad too: scrolling, the transition, the refresh.

**Brand keys (2026-12-22), in this order:**
- [x] `archive/supabase_setup_v17.sql` ran on 2026-12-22 (project `jyhilack…`, which had been paused and was resumed first).
- [x] `BRAND_TOKEN_SECRET` set on the Vercel project `pear` (production + preview). `BRAND_ENFORCE` is unset (= log).
- [x] Merge approved 2026-12-22: Pear PR 16, pear-admin PR 3 (which also closes pear-admin's own unguarded copies of the costly routes with 410).
- [x] FOX has a brand (fox.co.il), created by you 2026-12-22. fox.co.il's live pages do not load the widget yet: its embed must carry the key.
- [ ] A brand for `platform.pear-ai.io` if its live demo should work again - its embed uses the key "TEST", which "on" refuses; the platform site must then carry the new key.
- [ ] `pear-web-demo.vercel.app` and `pear-web-demo-sigma.vercel.app`: old copies on another Vercel account, each with a render-engine key of its own configured, open to anyone. Delete them there, or rotate the render-engine key.
- [ ] Supabase on the free plan pauses when idle, and a paused database now closes the room on every store: Pro plan.

- [x] **The new render-engine key in Vercel (2026-11-24)** — updated by you at 17:12 (Production + Preview); live with 9c4769a.
- [x] **The 8-second measurement (CLAUDE.md §7.27)** — on main 9c4769a and live. Still to see on a real session: the render holding 5-8s.
- [x] **The half turn (CLAUDE.md §7.28)** — reverted 2026-11-24 evening (back to 5a0cf16's turn, Worker 1ce110ae).
- [ ] **The shorts' size at a swap** — not covered by any approved version (§7.24 is shirts only); your decision whether to try it.
- [ ] **An overturned early FRONT passes the cooldown (CLAUDE.md §7.26)** — uncommitted, `lib/orient-engine.js` (+ knob list in
  `fitting-room/app.js`). Unit + replay green; needs the test Worker deployed and 360s recorded (one with a pause at the back).
  Open, found in the same records: on terminalx the widget hands the room 1 of 6 photos, so §7.24/§7.25 never act there.
- [x] **The fit read from the model's photo (CLAUDE.md §7.25)** — every shopper's with §7.39. Before it: TEST sessions only. Deploy the test Worker
  (`cd cloudflare/orient && npx wrangler deploy -c wrangler.preview.jsonc`), push, then one TEST clip at the recommended size and
  one a size up; the record's `ctx.fit` / `ctx.delta` say what was read and sent. Decide after: open to shoppers or reword.
- [x] **The shirt's length across a turn (CLAUDE.md §7.24, then §7.29)** — every shopper's with §7.39. Before it: TEST sessions only. Measure a
      TEST session on the pink jersey (a full turn): the hem should stay put at both swaps. `?ref_scale=0` in the room URL is the
      old behaviour. If it holds, decide whether shoppers get it too.
- [ ] **The partial turn (CLAUDE.md §7.23)** — uncommitted in the working tree. Try it locally (a 90-degree look and back, a normal
      and a fast 360); then approve a real-engine measurement (§7.1), commit, and `cd cloudflare/orient && npx wrangler deploy`
      (the engine runs in the Worker - without the deploy production keeps the old rule). To drop it: `git checkout -- lib/orient-engine.js test/return-side.test.mjs CLAUDE.md docs/STATUS.md`.

- [x] **Branch `feat/prompt-off-browser-pregen-backs`** — on main 2026-11-07 (189a9ce), Worker 65c50a36 deployed first and verified.
- [ ] **Back photos before the first visitor (§7.22)** — decide the cap (proposed 25 per run per store) and approve a first paid `--pregen-run`.
- [x] **The heavy-reference fix for shoppers (CLAUDE.md §7.20)** — approved 2026-11-01 after y2 and live for every session.
      Still open, each needing a measured attempt: the skirt (renders as trousers) and the engine pasting a rear photo into the scene.
- [x] **`archive/supabase_setup_v16.sql` is in place** — castro's third chart (the women's EU 32–46
      table the old key dropped) is live: `GET /api/store-size-chart?host=castro.com` answered 3 charts
      on 2026-10-05. fox answers its 5 store-wide charts, as before.
- [ ] **Re-save adidas** when it answers you: `node scan-store.js --size-charts --save https://www.adidas.co.il`
      (from `scanner/`). It refused your machine in the 2026-10-03 sweep (HTTP 403 on the static and the
      browser stage); its 2 charts from the 2026-10-03 capture are still live.
- [x] **Review the Phase 2 PR** — merged 2026-10-13 ([PR #1](https://github.com/pearInd/Pear/pull/1), `306173f`).
- [x] **Which sweep charts to save** — decided 2026-10-14: no new stores ("Don't add more stores to the tables
      unless I ask - only what is there now"), then the two new charts of the existing stores ("add them"): fox
      men's pants and castro men's jeans, saved and live the same evening. delta and renuar were not saved.

- [x] Size-guide dry runs for all 4 stores — done 2026-10-02 (results under *Store size guides*).
- [x] fox.co.il captured with `--save` — 11 rows in `store_size_charts`, 5 store-level served by the API.
- [x] adidas.co.il captured from your machine 2026-10-03 (it was NOT blocked for you - the
      bot protection seen from here was IP/fingerprint-specific). 2 charts saved, API verified
      (results under *Store size guides*). One chart excluded as suspect, not saved - see below.
- [ ] **Decide the fate of the excluded adidas "unknown/adult/tops" chart.** It came off the
      `size-w_bottoms` guide (waist/hips only, no chest, yet typed "tops" from page context I
      could not independently confirm - a follow-up fetch to inspect the raw page got
      bot-challenged, so I stopped per your instruction rather than keep probing). It is
      currently just not saved. If you want it investigated: `cd scanner && node -e` a fetch of
      `https://www.adidas.co.il/on/demandware.store/Sites-adidas-IL-Site/en_IL/Product-SizeChart?cid=size-w_bottoms`
      from your machine, saved to a file, and I'll read it.
- [x] Next phase decided: castro fix (done, `8ce3de6`), adidas fix (done, this commit), then
      Phase 2 — separately, not started.
- [ ] **SECURITY — rotate two keys** (both were exposed in plain text outside the repo).
      Issue the new key, update every place listed, redeploy, THEN revoke the old one.
      **Gemini API key** (`GEMINI_API_KEY`) — create a new key in Google AI Studio
      (aistudio.google.com/apikey) and delete the old one there. Update:
        1. Vercel → project env vars → `GEMINI_API_KEY` (Production, Preview, Development), then
           redeploy (server-side garment classification, `lib/garment-category.js`);
        2. `scanner/.env` (scanner + `scanner/backfill-age-group.js`);
        3. a root `.env` on any machine that runs `scripts/batch-scan-clothes.js` or
           `scripts/backfill-garment-categories.js` (none in this checkout);
        4. the Railway scanner service's variables, if it is deployed (`scanner/README.md`, Deploy).
      **Supabase service_role key** (`SUPABASE_SERVICE_ROLE_KEY`, project `jyhilack…`) — a legacy
      JWT key; it cannot be rotated on its own. Either (a, preferred) Supabase → Project Settings →
      API Keys: create a new **secret** key (`sb_secret_…`), switch every consumer below to it,
      then **disable the legacy JWT-based keys**; or (b) rotate the JWT secret — which also
      invalidates the anon key and every signed-in session. Update:
        1. Vercel → `SUPABASE_SERVICE_ROLE_KEY` (all environments), then redeploy (`lib/supabase.js`:
           sessions, users/OTP, garment_cache, `/api/store-size-chart`);
        2. `scanner/.env` (scanner `--save`, `backfill-age-group.js`);
        3. a root `.env` on any machine that runs the `scripts/` backfills (none in this checkout);
        4. the Railway scanner service, if deployed.
      Not affected: `admin/admin.js` ships a public **anon** key for a *different* project (`nhkaiucb…`).
      Check afterwards: `GET /api/store-size-chart?host=fox.co.il` returns 5 charts with no `note`,
      and a scanner `--size-charts --save` run still saves.
- [ ] **Live test of the kids/adult guard** in a real session: a kids garment + adult measurements
      must block going live, and an adult garment + child measurements must block too (the reverse).
      Code-level coverage exists (`kids-adult-size-guard`); this is the end-to-end check.
- [x] Migration **v15** (`store_size_charts`) — run (confirmed 2026-10-01).
- [x] **`archive/supabase_setup_v12.sql` run** (2026-10-31, the owner). It exposed a cut Gemini reply saved as a final verdict - fixed the same day (CLAUDE.md §7.14, THE WHOLE REPLY). Still to confirm: v8 (the logs say its columns are absent), v13, v14.
- [ ] **Confirm which `garment_cache` migrations production has** (v8, v12, v13, v14).
      Code comments record production as *v9 + v11 without v8*; the `age_group` fix
      below no longer depends on the answer, but the diagnostics in v8 do.
- [x] **`DECART_ALLOWED_ORIGINS` in Vercel** — done 2026-10-02: `https://app.pear-ai.io`,
      `https://platform.pear-ai.io` and all 4 stores with and without `www`; redeployed.
- [ ] **Full age_group backfill — DEFERRED by choice, not blocked.** Stopped partway on purpose;
      only demo products need it for now. When wanted: `cd scanner && node backfill-age-group.js`
      (`ef1d28d` must be deployed first, or try-ons re-wipe the rows it fills).
- [x] **The fate of the hiding branches** — decided 2026-10-04: `hide/edge` (its successor) merged into main with
      main's 12 newer commits carried through (CLAUDE.md §2.27). `hide/main-v2` is superseded.
- [ ] **Make the GitHub repository private** (pearInd/Pear) - every source file names the engine and the
      models; the shipped code no longer does, the repository still does (CLAUDE.md §2.24).
- [ ] **Credit on the render engine account** behind the new key - a session needs it; without it the room says
      "unavailable right now" (a TEST session says it is the credit).

---

## Other colours when the size is sold out (2026-11-25)
- **Stage:** merged to main 2026-11-26 on your "מזג", inside PR #10 (the combined branch you tested).
- When the recommended size is sold out in the colour on the page, the size result shows the same garment in the
  other colours that have that size (photo, colour dot, "try on"), instead of "try one size up/down". Tapping one
  re-opens the room on that colour through the widget's normal launch (classify, back view, cart = that colour).
  No colour with the size -> the old size-up/down sentence. The size calculation is untouched.
- Data: FOX's own colour swatches on the product page + each colour's own product JSON (stock). FOX only.
- Not done: similar items from other models (phase 2); a measurement on the real engine after switching colour.
- Vercel only, no Worker deploy.

## Cart adds in the admin (2026-11-25) - in progress (PR open, not merged)
- Room: `fitting-room/lux-interactions.js` logs `cart_add` (each add the room sends, with the chosen size) and `cart_open` (cart icon click) through `window.pearLogRoomEvent` (shared room_events plumbing of the size-hesitation work).
- Admin (pear-admin `admin.js`): section "הוספות לסל מתוך הממשק" - adds, shoppers who added, cart-icon clicks, top products with sizes, recent adds; refreshes itself every 15s.
- Waiting on you: run pear-admin `supabase_setup_v9.sql` on the app project, merge both PRs, deploy (Vercel only, no Worker deploy).

## Suggested size (2026-10-13)
- **Stage:** merged to main (`d69562d`). Follow-up the same day: 152/77 was suggested XXL (the store chart decided
  from an estimated chest) - the suggestion now weighs width over height and the store chart no longer decides it
  (152/77 -> M); and, by the owner's rule, every body inside the chart gets a size - only bigger than the largest
  or smaller than the smallest gets none (160/100 -> XL). PR #3, merged with the owner's approval. CLAUDE.md §2.45.
- A body in a gap between chart rows (183/73, short or slim adults) got "no match" - 65% of realistic adults on the
  letters chart. Now it gets the nearest size, labelled "No exact size for you. Suggested size:", and can continue.
  Bodies above the largest size still get "no size". Since 2026-10-14 (PR #4, owner's call) a body smaller than the
  smallest size gets the smallest size as a suggestion (150/50 -> S, 135/75 -> S) instead of "no size".
- **Waiting on you:** `cd cloudflare/orient && npx wrangler deploy` (the Worker answers /size).

## Children's sizing
- **Stage:** done (core).
- **Done:** age-based + classified kids sizing `0d3d756`; code-level kids/adult go-live
  guard `d619212`; returning-user bypass closed `71ddcd4`; reverse gap closed `ec59d78`;
  `garment_cache.age_group` (v11) + backfill script `0a0627e`; the product's own size
  list outranks the classifier (kids-tee report).
- **Remaining:** `CHILD_SIZE_CHART` has no chest/waist columns, so a store's kids chart
  cannot refine it (captured by the scanner, unused). Kids sizes written `4Y`/`110` are
  not parsed. The `age_group` NULL bug (below) weakens the classifier fallback.
- **Open decisions:** whether kids charts get a fine-tune pass at all.

## Store size guides
- **Stage:** in progress. Phase 0 (measure) + Phase 1 (stored fallback) shipped in `bd766b2`;
  **§2.5b changed 2026-10-03 (`0fccee8`): a confident stored chart now DECIDES the adult size**.
  Phase 2 (capture any store) merged to main 2026-10-13 (`306173f`, below).
  Phases 3–6 not started.
- **Done:** widget reads the PDP chart (`2026-09-17` spec); scanner `--size-charts`
  dry run + `--save` capture; `store_size_charts` (v15, run); `GET /api/store-size-chart`;
  room fallback with gender/type/overlap guards; EU/US aliases; `[PEAR] store chart vs
  default` log; generated scanner parser with a byte-identity test.
- **Coverage, 2026-10-02** (12-product dry runs):

  | Store | Outcome | Path that worked / what blocks it |
  |---|---|---|
  | fox.co.il (Shopify) | captured, 11 charts | linked_page 5/6 + inline_table 6/12. **Saved** (5 store-level + 6 product-scoped; only store-level is served in Phase 1). Spot-checked against the live tables |
  | castro.com | first run js_app_detected (misdiagnosed); **after `8ce3de6`: captured, 2 charts — saved, API verified** | Charts are plain server HTML at `/idus/staticblock/view?id=N`, linked by a `data_url` (underscore) attr and wrapped in `{"success":true,"html":…}`. The existing parser reads 4/6 blocks (adult); 2 kids blocks are age-only, correctly abstained. Also: `/size-guide` & `/size-chart` are soft-404s (return the home page). Endpoint 302s to an abuse page for a bare curl UA; the scanner UA is fine. Stored: women/adult/tops XS–XL (chest/waist/hips; gender from the `/נשים/` PDPs that link it) and men/adult/tops XS–XXXL (chest). Not stored: the blazers & suits table (untyped), the EU 32–46 women's table (same key; castro sells tops in alpha), 2 kids blocks (age-only). Castro's own "XSS" row (typo for XXS) is skipped by the parser. The home-echo paths now count as missing |
  | terminalx.com (Magento SPA) | js_app_detected | PDP state carries only the CMS block id (`blocks.size_chart: "sizechart_terminal_x_1"`, 6 distinct ids incl. brand charts); content is behind `/graphql`, which answers 401 anonymously. Genuinely JS-only → Phase 2. Sampler fixed in `8ce3de6`: no category pages now (2/12 are dead sitemap 404s) |
  | adidas.co.il (Salesforce Commerce Cloud) | blocked from here; **not blocked from your machine 2026-10-03 → captured, saved, API verified** | Platform was misreported "shopify" - a Global-e checkout config key literally named `UseShopifyCheckoutForPickUpDeliveryMethod` is the ONLY "shopify" mention on the whole homepage; real markers (`/on/demandware.static/`, `Sites-adidas-IL-Site`) now drive detection. Charts are ARIA div-grids (`role="table"/"row"/"cell"`, no `<table>` anywhere) behind `{action,content,success}` JSON (same shape as castro's, different field name) - inline on the PDP there is NOTHING, only a click-triggered AJAX endpoint (the 50+ "size-guide triggers with no link" per run are this). Stored: men/adult/tops XS–3XL (chest/waist/hips) and women/adult/bottoms 2XS–XXL (waist/hips). Excluded, not saved: an "unknown/adult/tops" chart off the bottoms guide with no chest column - couldn't confirm why before a follow-up fetch got bot-challenged, so investigation stopped (§"Waiting on you"). `Union.png`, a 16px icon riding the already-followed size-guide `<a>` (hidden via a `d-none` class, its OWN class text literally containing the word "sizeguide"), was being reported as a found IMAGE chart - fixed with a hidden-markup + small-dimension + "icon rides an already-followed trigger" exclusion. A reused `"kids-table___1-YOY"` CSS-Modules skin class sits on BOTH the men's and women's ADULT chart containers - a styling hook, not an audience claim; stripped from context text generally (any `___<hash>`-suffixed class/id token). Every cm cell is written with no space before the unit (`"83 - 86cm"`), which defeats the shared parser's own `\bcm\b` test and was silently doubling already-correct values by 2.54 via the ancestor-text unit fallback; fixed by normalizing the one missing space before handing text to the (otherwise untouched) shared parser |

  Image charts detected: **0 across all reachable stores** (Union.png was a false positive, not a real chart - see above).
- **Done 2026-10-02/03 (`8ce3de6`, this commit):** castro capture (`data_url`, JSON envelope,
  home-echo guide paths, referrer-derived gender, suits/blazers untyped, alpha-for-tops
  tie-break); adidas capture (platform detection, ARIA div-grid→synthetic-table, JSON
  `{content}` envelope, decorative-image exclusion, CSS-Modules-hash context stripping,
  no-space-unit normalization, inches/cm toggle-pair dedup); product sampler by URL shape;
  product keys percent-encoded (fox's one raw-Hebrew row fixed in place).
  `store_size_charts`: 15 rows — fox 11 (5 served), castro 2 (2 served), adidas 2 (2 served).
- **Done 2026-10-03 (`0fccee8`):**
  1. *Shared parser* — the adidas fixes moved from the scanner into the widget's
     `@pear-shared:size-chart-parser` block (scanner copy regenerated, sync test green): glued
     units (`86cm`, `38in`), ARIA div-grids, Inches|cm twin collapse (only when one grid is cm and
     the other inches — two same-shaped cm charts stay two), `___hash` class stripping, `{html}`/
     `{content}` envelopes. The glued-unit bug was live in the widget: a women's 62/68/74cm waist
     ladder beside an "Inches" label shipped as 155.5–190cm (reproduced on the old code in
     `size-chart-shared-fixes` §2).
  2. *All charts kept* — `archive/supabase_setup_v16.sql` (size_system in the key, **not run yet**);
     scanner keys on it and refuses to save until it runs; the room picks between same-audience
     charts by size overlap with the product, own labels breaking ties.
  3. *Store chart decides* — `storeChartRecommendation()`: typed measurements, else a
     `k·sqrt(weight/height)` estimate (±4–6cm); abstains below 35% / within a 10-point margin, on
     unknown garment gender with gendered charts, or with nothing comparable. Runs after the
     kernel's adult/child + no-match decisions (guard untouched). `trace:prompt` byte-identical.
- **Remaining:** the adidas re-save above. Widget sightings (the earlier
  Phase 2 idea) not started - the browser path now reaches terminalx without it. Phase 3 (vision)
  has zero measured demand. Known limits: (a) a product sold in NUMERIC tops sizes (EU 34–46) is routed
  to bottoms by `isPantsProduct()`'s size-run tier (pre-existing), so a numeric women's TOPS
  chart (castro's EU table) is stored but today only usable through its letter aliases;
  (b) with only height+weight, the estimate decides only when the body sits well inside a band
  — near a band edge, or with the shopper's gender unset, it abstains (by design); (c) the
  men's waist coefficient is calibrated on a derived column (weakest of the three); (d) the
  widget's PDP chart never decides (no audience labels) — it stays a tie-break; (e) the adidas
  "unknown/adult/tops" exclusion above is open.
- **Open decisions:** none on the code shape - server-side (`lib/sizing.js`) since the `hide/edge`
  merge (CLAUDE.md §2.27).

### Phase 2 — capture any store ([PR #1](https://github.com/pearInd/Pear/pull/1), merged)
- **Stage:** done — merged to main 2026-10-13 as `306173f`. On 2026-10-14 you decided no new stores go into the
  tables unless you ask; the two new charts of fox and castro were saved on your word (below).
- **Commands:** `npm run capture -- <store-url> [--dry-run]` (static → browser → image OCR,
  summary, y/n, save, then reads `GET /api/store-size-chart` back); `npm run import:chart --
  --host <h> (--url|--html|--image) <src> [--gender/--age/--type] [--only n]` (manual, store-wide);
  `npm run mutation:capture`. How-to: `docs/ADDING-A-STORE.md`.
- **Sources:** `browser_page` / `browser_modal` / `browser_network` (headless Chromium, clicks the
  guide and its tabs), `image_ocr` (Gemini reads a chart image, confidence −0.2), `manual_url` /
  `manual_html` / `manual_image` (−0.1 for an image). Every path goes through the same shared
  parser, `buildRecords()` and `saveSizeChartRecords()` as Phase 1.
- **Never worked around:** a store that refuses us (403/429/challenge) is reported BLOCKED with the
  manual way in; the static stage stops after 3 refusals in a row (or when every sampled product
  page refused) and the browser is then never started, nor the store's own images fetched; the
  browser stops after 2. A guessed guide path's 403 is not the store refusing. No stealth, no
  fingerprint tricks, no CAPTCHA, no proxies.
- **Done:** WIP from the 2026-10-03 session `eee19e7`; main merged `0bb6c3d` and `71df521`
  (main `528888a`); a 36-finding review fixed, then a verify pass found 5 more, all fixed with
  tests in `ffce4a7`: a store that began refusing was re-asked by the browser; a theme's page
  wrapper (Debut/Brooklyn) read as a guide dialog in a manual import; a chart's `--only` number
  differed with flags and untyped tables (suits) had none; a guide hidden by CSS (Dawn) never
  counted as opened; the mutation script restored same-file edits in the wrong order. An
  independent check of those 5 found 3 more, fixed with tests that failed first in `0630a23`: a
  store that refused every sampled product page (under the 3 of a polite stop) was re-asked by the
  browser; three guessed guide paths answering 403 marked a store that served every product page
  BLOCKED; `--only=1` (the equals form) was ignored and imported every chart. Also: after a
  refusal, images on the store's own host are no longer fetched. Main `0818688` merged in `d86bdc5`
  (no conflicts); branch pushed and PR #1 opened 2026-10-06.
  **Review round 4 (2026-10-07..11, `d44b5c2`):** a full review of the PR (4 lenses, every finding
  checked by 3 skeptics) confirmed 40 findings - all fixed with tests: the browser's page cap,
  deadlines on a stuck page, guide clicks and refusals, new reasons (UNREACHABLE, IMAGE NOT READ,
  IMAGE READER RATE-LIMITED, BROWSER UNAVAILABLE), yes/no flags that take no value, a skipped save
  exits 1, the live check tells live/stale/not served apart, MHTML saves, image files judged by
  their bytes, lazy-loaded chart images; docs and the mutation script (baseline first; a crash or
  timeout is INVALID, never a kill) follow. **Round 5 (`9a12cd1`):** a re-review of those fixes
  confirmed 14 more, all fixed with tests: a page-wide theme wrapper (Debut/Timber) no longer
  counts as a guide container; one product seen by two stages is no longer saved store-wide; a
  refused guide request is BLOCKED unless a chart is kept, and stops store-host images; an image
  URL whose query names the product keeps it; a guide modal's own title no longer types it as the
  product; MHTML charset as Chrome writes it; `import:chart` exits 2 on a source it cannot use.
  Main `ff46ba5` merged in `d2136b6` and main `be93232` in `c9e13c2` (only STATUS.md's header
  line conflicted).
- **Verified 2026-10-11 (after merging main `be93232`):** unit suite green (4,280 checks, real
  Chromium for the browser tests); `npm run mutation:capture` 38/38 killed with Chromium;
  `trace:prompt --json` byte-identical to main; the branch's diff against main touches only the
  scanner, its tests, the mutation script, docs, three `package.json` scripts and `test/run.mjs`.
- **Coverage — sweep from your machine, 2026-10-03, 11 stores, dry runs (all exit 0):**

  | Store | Result |
  |---|---|
  | fox.co.il | 11 charts (6 inline product-scoped + 5 linked_page store-wide) - unchanged, no regression |
  | castro.com | 3 linked_page (incl. the women's EU table) - unchanged, no regression |
  | terminalx.com | browser_modal: women tops/bottoms XXS–XL (product-scoped) + image_ocr women/kids tops 92/98 (product-scoped, looks wrong) |
  | delta | 4 linked_page, store-wide |
  | renuar.co.il | 2 image_ocr bottoms, numeric 32–44 / 36–50 (Kiwi Sizing, product-scoped) |
  | twentyfourseven | 1 image_ocr bottoms, numeric 0–4 (product-scoped, looks wrong) |
  | hoodies | 1 men/adult/tops with only L/XXL (looks wrong) |
  | factory54 | no body measurements (6 guides opened, all size-conversion tables) |
  | yanga | no size-guide control found |
  | adidas.co.il | BLOCKED (403, static and browser) |
  | golfco | BLOCKED (403) |

  The sweep predates the last 8 fixes; re-run a dry run before saving any of them.
- **Dry runs again, 2026-10-14 (main `21b5205`, your second machine):**
  fox 8 charts (the sample missed men's tops and kids' pants; those read as live); castro 3; both
  regression-free, each with one new correct store-wide chart (fox men's pants XS-5XL, castro men's
  jeans 26-40). delta 4 store-wide, correct. renuar 3 store-wide image charts with the right numbers
  but no gender (they are the men's chart); its women's chart was left untyped. hoodies, twentyfourseven
  wrong (below); terminalx product-scoped only; golfco has no size guide. Nothing blocked us.
- **Saved 2026-10-14 (your word: "add them"), from your second machine, after a matching dry run:**
  fox.co.il - men / adult / bottoms, alpha XS-5XL, waist 73-116 cm, store-wide; castro.com - men / adult /
  bottoms, numeric 26-40, waist 70.5-107 cm, store-wide. Live check against app.pear-ai.io: fox now serves 6
  charts, castro 4, each "all 1 store-wide chart(s) just saved are live". No errors; no other store or chart
  was written (delta, renuar not saved).
- **Known capture limits (found 2026-10-14, not fixed):**
  1. A table with merged group cells inside it ("נערים"/"גברים") shifts the columns - hoodies kept only L/XXL.
  2. An image chart read right to left with blank leading cells shifts columns - twentyfourseven read 0-4
     where the image says 32/XXS-44/XXL.
  3. An image chart with no gender is saved store-wide as unlabelled; the room serves an unlabelled chart only
     to a store with no gendered chart, but renuar's men's chart would reach women's products there.
  4. jsdom prints ~19,600 lines of CSS on hoodies' stylesheet ("Could not parse CSS stylesheet") - noise only.
- **Remaining:** nothing, unless you ask for a store. Product-scoped charts are stored but not served
  (Phase 1 serves store-wide only).

## Ready-signal product signals fix
- **Stage:** done — merged as `137188d`.
- **Done:** `3fb3c37`: `productSignals()` builder used by all three
  `PEAR_UPDATE_GARMENT` messages, so the kids/adult verdict and a late size list reach
  the room on the ready and failure signals too. The merge keeps `bd766b2`'s JSON-LD-aware
  re-reads and the `store_host` / `garment_gender` URL params; `ready-signal-signals` §5
  proves both on one page. §2's timing race (failed 1 run in 3 on the branch alone) was
  fixed by anchoring the delay to the click.
- **Remaining:** none.

## JSON-LD size list (proposal B)
- **Stage:** done — `bd766b2`. Shopify variants → JSON-LD → DOM; 2XS/3XS tokens.

## Size-chart "inches" caption bug
- **Stage:** done — `3345467`. `SIZE_CHART_DECLARED_IN_RE` carried a literal backspace
  byte where `\b` was meant, so a caption saying "inches" never declared the unit and a
  plus-size chart (62/64/66 in) read as centimetres. Fixed in the widget, scanner copy
  regenerated; `size-chart-parser-sync` §5 pins it and scans both copies for control bytes.
- **Remaining:** none.

## garment_cache rows missing `age_group`
- **Stage:** code done (`ef1d28d`); full data repair deferred by choice.
- **Cause** (on production's v9 + v11 table without v8):
  1. writes fell back through a version-ordered ladder that dropped `age_group` (both
     writers until `b730ef8`, 2026-09-15; the server's "no v8" retry since then);
  2. the cached read selected v8 columns in every tier, so it returned `age_group: null`
     even when the column held a value;
  3. `GET /api/garment-category` (since 2026-09-14) re-saved that null over the real
     value on every try-on, because the write sent `age_group` unconditionally.
- **Done:** schema-adaptive read/write (drop exactly the missing column); `age_group`
  written only with a verdict; same in the scanner; `garment-cache-age-group` test
  (fails 8 checks on the pre-fix code).
- **Remaining:** the full backfill is **deferred by choice** (2026-10-02) — stopped partway
  because only demo products need it now. Not blocked: re-run `scanner/backfill-age-group.js`
  when wanted; it targets every `age_group IS NULL` row, and the cache-first live path never
  re-classifies them itself.

## `DECART_ALLOWED_ORIGINS` / token origin
- **Stage:** done for production — Vercel `DECART_ALLOWED_ORIGINS` set 2026-10-02 (app, platform,
  and the 4 stores with and without www) and redeployed.
- **Done:** CORS allowlist + own-host auto-allow (main, `server.js`); tokens scoped to
  the allowlist (main). `f93ef87` (`hide/main-v2` only): the token also names the
  requesting page's own origin — fixes "Origin not allowed" on a fresh preview.
- **Remaining:** preview deployments only — a fresh preview URL is not in the list; it is
  covered once `f93ef87` (on `hide/main-v2`) reaches main.

## Back-image orientation (front/back on a turn)

- **2026-11-11 - the hem jumping at the swaps (CLAUDE.md §7.24), in progress, uncommitted:** the rear photo showed the garment at
  0.84 of its size in the front photo and the render's length followed it (13-15%). The rear is now redrawn at the front's
  garment size - TEST sessions only, not measured on the engine. `garment-box` §10.
- **2026-11-11 - the partial turn (CLAUDE.md §7.23), in progress, uncommitted:** a look to the side that came back the way it went
  kept the back reference on the chest ~0.5s after it faced the lens (the early BACK was only withdrawn on two FRONT votes). The
  engine now withdraws it on the first order reading of the chest coming round. Model: 500-517ms -> 51-91ms at 90 degrees; a 360
  unchanged (byte-identical suite output). Unit suite green except `cloak`, which could not start esbuild in the Linux sandbox this
  was run from (the repo's node_modules are macOS builds) - run `npm run test:unit` and `npm run qa:visual` on the Mac.
  **Remains:** the real-engine measurement, the commit, the Worker deploy.
- **Stage:** in progress — the most active stream.
- **On main (production):** the orientation engine on Cloudflare (§2.14), the front at the side
  (§2.23-§2.25), the return timed by the engine's pace (`0d0c087`), the back gate (`e43952d`:
  a BACK whose return would land on the chest is held), the camera never shown during a
  measurement (`af5b705`). Worker `49c3ca31`.
- **Measured 2026-10-04 (4 approved real sessions, PEAK tee, CLAUDE.md §2.28):** the engine
  acknowledged references in 482-3,468ms; a smaller image (`small`) and pre-uploaded files
  (`ref`) were no faster. In all four the gate held the back for the whole turn — **no back
  print appears** on a normal-speed turn with this tee. The experiment's upload path had a
  bug (`/v/f`), fixed `923b788` (TEST sessions only).
- **Separated (2 more approved sessions, same evening):** OASIS is slow today too (repeats
  592-769ms vs 128-250ms in late September) and the SDK's telemetry off is no faster
  (1.0-2.3s) — not the product, not us. The network-level ack equals the room's. The engine
  for Israel now answers from **Michigan, US** (CoreWeave, region `usw2`, ~220ms round trip).
- **Decided (you, 2026-10-04):** keep the guarantee — never the back print on the chest; a plain
  back on a normal turn while the engine is this far. **Reversed the same night after your two
  sessions (23:19/23:20):** the held FRONT reference drew the front print on your back, not a plain
  back - the gate is off by default again (`?back_gate=1` for an A/B), Worker `bd0f14a0`. The tank
  top (23:20) is the engine's reading of this product's photo - open.
- **Open (yours):** ask the vendor for a closer region / why Israel moved ~09-30. When acks are
  back near 150-250ms the back print returns by itself (the gate measures every session).
- **2026-10-05 - THE SWAP FLOW (CLAUDE.md §2.29):** the 23:57 record showed the cause of "the back
  print stays on the chest": while a swap was on the wire nothing was measured for 1.67s (the whole
  back view), so the FRONT went out on the way back. The turn is now read during a swap and the
  decision waits for the wire instead of being dropped; the shoulder order is available from the
  2nd reading; a swap never waits for its prompt. Replay corpus: a full 360 ending with the back
  on the chest 44 -> 12 of 1,008. Whole-room twin A/B (that day's engine, 11 recorded 360s x 2):
  back print on the chest 7.3s in 15/22 runs -> 2.5s in 8/22. Shipped `30d35e9` (room only, no
  Worker change). One real production session (driver, clip m1, PEAK): readings every ~250ms
  through both swaps, BACK sent 4ms after the decision (ack 597ms), FRONT at the side (order -0.22)
  6ms after it (ack 542ms); the render showed the back print on the back.
- **2026-10-05 - THE LANDING, PROJECTED (CLAUDE.md §2.30):** "only fast turns fail". The 06:09
  (fast) and 05:55 records: the return's right reading had arrived and the rule missed it (by
  under 1 degree at 06:09) - it ignored the reading's age and used the turn's average speed. Now
  it projects with both and schedules between readings: the two fast sessions replay 250-290ms
  earlier, the slow one (06:11) within 64ms. Live: room `d7d63d7`, Worker `dddfa41e`; then a
  back-to-side jump in one reading counts as a step (`c781818`, Worker `32f73241`) - a real
  ~300 deg/s session had its return held for the chest by the snap filter. Real sessions this
  round: 3 (budget 50). One hit a congested uplink (image acks ~1.25s, the orientation link
  1.1s) - nothing to read from it.
- **2026-10-05 - every decision on a fresh pose reading (`528888a`, §2.31)** and **the session
  cap at the edge (`2839d9c`, Worker `83081607`, §2.32)**. Verified live: a fast real session
  (1.2x) read every tick 2-4ms fresh (was 4-215ms), BACK at ~60 degrees, FRONT by the
  projection at ~220 with a scheduled send - the render showed the back print on the back and
  the front print back on the chest, no back on the chest; a normal session after the cap ran
  15.6s end to end. One TEST session on a frozen machine stayed open ~5 minutes before the cap
  existed.
- **2026-10-05 - consistency (`300257f`, Worker `136acf18`, CLAUDE.md §2.30):** the landing model
  (13 recorded 360s x 4 phases, slow/normal/fast, the real measurement and engine) is now a
  test: the back print on a chest past 300 degrees 0ms / 20ms / 606ms (p90 42ms) over 48 turns at
  0.8x / 1x / 1.3x (was 730 / 1,330 / 1,960ms), never a third swap. The projection fires from -0.9
  (the order saturates near the back). A browser sweep in the twin could not run: the machine was
  on battery at load 52.
- **2026-10-05 17:25 report - "front perfect, the back disappears too fast" (§2.33):** a wrong
  shoulder scale (2x / 3-4x) made a reading at the back look like one coming round. The scale
  now re-learns from live readings and is aspect-proof; the projection needs a deep back.
  17:23 also had a mirrored skeleton through the whole back view - not fixed.
- **17:41 report - "the back on the front a little, and laggy":** the torso height learned in the
  gate (~2x) kept the order stale through the turn - it re-learns now too; and the tick-driven
  pose inference (§2.31) cost the camera 4-6 fps - off by default again.
- **18:10 report - "the back disappears too fast" (§2.34):** the front landed 0-100ms after the
  send (fast acks that evening), so the projection's lead and aim were recalibrated: the model
  lands the front median 270 at every speed, p10 251+.
- **18:21 / 18:22 report - "make the perfect one consistent" (§2.35):** the bad one had a rotation
  re-drape delaying the BACK 418ms, a phantom 63-degree step at the bottom of the back, and a
  camera that changed shape at go-live - all three fixed; replayed, the bad one now sends the
  front at the side and the good one keeps its timing.
- **Three sessions the next night - "almost perfect, a tiny bit later; no stutters":** the return's
  aim 280 -> 290 (model median 275-278, p10 259+), and no re-drape inside the window in AI Auto.
- **2026-10-07 13:53 report - "the angles are not accurate, it disappears too fast" (CLAUDE.md §2.36):** eight of your
  clips through the pose model, each lined up with its record: the engine puts a swap on frames taken ~0.1s BEFORE the
  send (0.31s before to 0.02s after, by session) - every aim since 10-05 was tuned on ~80ms after. Recalibrated (the
  projection's lead from the measured delay, aim 280, it may wait past the side): on your own clips the landing median
  266 -> 277.5, the two fast turns that put the back on the chest 294 -> 282 and 305 -> 292. Today's session moves only
  251 -> 253 (its engine held the most frames, and its output stood still at ~255). That session-to-session spread needs
  the lag measured live: TEST records now carry it (`lag`, passive). No Decart credit used.
- **2026-10-08 07:31 report - "almost perfect; the back disappears too early, frames with nothing on the back"
  (CLAUDE.md §2.37):** the pose model read your back as facing the camera for one reading and the back was withdrawn on
  it. Now one reading can't do that (two in a row are needed, a reading is voted once), and a back confirmed by the
  shoulder order arms the return at the side: replayed on its own clip, the front lands ~308 instead of ~210. Its record
  also carries the first live lag reading (median 1,081ms). No Decart credit used.
  **Next: your measurement - 2-3 sessions calibrate the live lag.**
- **2026-10-08 11:40-11:41 report - "front and back work perfectly; the model from the store photo appeared in the first
  measurement, and it put a necklace on me" (CLAUDE.md §2.38):** the 11:40 record shows the output leaving the camera for
  ~1.4s of the back view - the store's rear photo (a man with his back to the camera) drawn instead of you. The rear photo
  is now sent with the model painted out above the collar and below the hem (same size, the print in the same place); the
  front is untouched. The necklace is the engine's own (not in any photo, prompt or your shirt): one sentence, sent only
  in TEST sessions until you have measured it. Swap timing untouched. No Decart credit used. Committed on
  `merge/edge-main` (endpoint `b19d697` + the room); **the push to main and the Worker deploy wait on your OK.**
- **2026-10-08 15:29 preview measurement - "it changed the shirt to the colour of the shirt I'm wearing; the angles are fine"
  (CLAUDE.md §2.38):** the necklace sentence (TEST sessions only) made the engine keep your own shirt. Removed entirely;
  the prompts are byte-identical to production again. The back-photo mask and the angle logic are unchanged. The
  necklace is open again.
- **2026-10-08 11:45 report - "the front and back of the shorts got mixed up" (CLAUDE.md §2.39):** the shorts session was
  framed from the neck down; without the head the pose model read your back as the front and the FRONT went out with your
  back to the camera. The room now notices a head out of frame (never on the nine head-in sessions on record) and the
  engine counts which side you face instead of reading it: on that session's own record the back now holds through the
  back view and the front returns at the side. No Decart credit used. Needs the same push + Worker deploy.
- **2026-10-08 15:43 preview measurement - "the back wasn't right at the back, it took time to load; it put a necklace on
  me that disappeared after the turn" (CLAUDE.md §2.38, §2.40):** the back went out one pose reading late - every decision
  of that session ran on a reading ~200ms old (the pose timer and the decision timer at their worst phase; about a third
  of the 33 records), so it went out at the side instead of at ~60 degrees. The decision now waits for the pose loop's next
  reading when its own is stale (no extra pose inference - the 10-05 attempt that ran one cost camera fps); modelled on 11
  recorded 360s: the back on the same reading, a median 10 degrees sooner (up to 23), the return unchanged. Browser only -
  no Worker deploy for it. The necklace: the first sentence removed it but kept your shirt's colour; the second wording,
  "Clean, unadorned neckline." (no garment, nothing "worn"), goes out in TEST sessions only. No Decart credit used.
  On `preview-oct8` only; **nothing on main.**
- **2026-10-09 10:51-10:53 preview measurement - "the shirt works well but doesn't feel smooth; the shorts went crazy at the end
  and went away at the wrong time" (CLAUDE.md §2.41):** the fresh-reading fix works live (every decision on a reading 2-52ms
  old, was ~200). The shorts' front came back ~130ms late: its image is bigger (316 KB) and slower than the back's, and the
  timing used the average of both - now each image its own pace (replayed: the front out ~110ms sooner). Smoothness: the
  render's frames arrive in bursts (two close, then a ~200ms gap); the receiver now buffers 150ms instead of 80 (about 70ms more
  delay on screen, no change in where the swaps land), and a TEST session records where the bursts come from. No Decart
  credit used. On `preview-oct8` only; **nothing on main.**
- **2026-10-10 19:13-19:15 preview measurement - "what you did broke it, put it back" (CLAUDE.md §2.38, §2.41):** the shirt
  came back from the turn as a bare chest with the print on the skin (the neckline sentence), and the shorts opened on your
  own shorts for 2.4s. Both 10-09 commits reverted (`44c114a`, `5f50349`); the fresh-reading tick (`77acef0`) stays - it
  changes no picture.
- **2026-10-10 verified through the engine (3 real sessions, owner's cap 80 credits):** a driver opens the FOX product page,
  injects the preview widget (TEST key; the widget's demo flag only skips the e-mail sign-up), and feeds the room the owner's
  own recorded 360 as the camera. PEAK shirt (record `mv2m9wyl`): the PEAK front from the first second over a white jersey,
  the back print from the three-quarter back on, the front back at the end, no bare chest. CHICAGO shorts (`mv2mgezp`): the
  product from the first second over green shorts, the stripe at the sides, the plain back, the front back at the end. The
  first session (`mv2m2wmf`) was spent on a driver mistake - the room opened without the widget, so no classifier verdict
  arrived and after its 30s gate it went live with the gallery's SECOND photo (a three-quarter front) as the back: a real
  fallback that breaks §2.1 when the classifier never answers - **open, not fixed**.
- **2026-10-10/11 the full look - shirt + shorts together (CLAUDE.md §2.42):** first attempt measured and replaced (the shorts
  never rendered from the black-barred panels, and the big image made the back late). Second attempt: an outfit-shaped reference
  (shirt above shorts, each cut to its garment, 70-80 KB), the shorts' band fixed on the server (it was the white tee), the card
  shows front and back of both garments, "Store item" instead of "Custom upload". Plus two bugs fixed on the way (the shorts'
  answer written onto the shirt; an answer on the size screen dropped). The one real session (record mv3hkkb2) connected and
  never showed the image: the full look re-uploaded its whole reference on every re-anchor (~every 0.75s), so the reveal gate
  never saw a quiet wire - a bug the look path always had (it slowed the earlier look sessions' reveal to 13-19s and queued the
  back swap). Fixed (an unchanged look sends nothing) and verified through the room's mock engine: reveal 3.2s, the back at 50
  degrees, the front back at 297. 6 real sessions today in all. **Not yet seen through the real engine.**
- **2026-10-11, later:** s6/s7 (no reveal) were the MEASUREMENT RIG's camera starving (a canvas stream that emits only on
  page renders - reproduced for free on a single garment too; the rig now pushes its frames). s8 through the real engine,
  record mv3j8ba0: the look rendered - the PEAK tee with its print over the CHICAGO shorts with their lettering, the stripes at
  the side - but the back view was plain (the back composite was sent cold on the turn and never acknowledged in the window)
  and the reveal came 7s after connect (single garments: 5.5s). Fixed: the look's back composite is primed at connect, and
  the session is seeded with the look's front outfit instead of the shirt alone. Mock: revealed 3.2s, the turn's back a
  repeat. Unit suite, visual gate (40/40), build, trace:prompt identical.
- **Verified through the real engine (s9, record mv3kfd8t, e25e250):** the back primed at connect (398ms), revealed 5.6s
  after connect (s8: 7.0s), the turn's back acknowledged in 458ms (s8: never), the front back in 483ms, no stall. On screen:
  shirt and shorts together at the front, the shirt's back print on the back view, the front print back at the front.
  9 real sessions in all (2 of them, s6/s7, lost to the rig). Not yet measured on a live person or with other products.
- **Stage:** done (core).
- **Done:** language toggle + English strings `a7de91c`, `310b174`; geo-IP language
  lock fix + `fitting-room/i18n.js` module `4ecda99`; cart popover i18n `82de850`.
- **Remaining:** none recorded. New strings must go through `i18n.js`.

## The room's interface, rebuilt (2026-12-23)
- **Stage:** done, on main. CLAUDE.md §7.37.
- **Done:** `index.html` / `style.css` written again (7,100 -> 1,100 lines of CSS); one button, field and switch for the whole room; Hebrew and
  English copy rewritten; the item row, size row and account panel; "Edit measurements" as a real button; the LIVE badge, the "Personal Fit
  Engine" pill and every ellipsis gone; timer and flip-camera on one row at every size; the logo becomes a shirt between the screens; the
  first screen's film (made in code, no AI clip); `/favicon.ico` and the app icon; a refresh returns to the same step, in the room and on
  the store page; "Log out" clears everything that identifies the shopper.
- **Since then (same day):** the logo now becomes the shirt in its place, each part with a job in it, at a pace the owner set (3.26s); the page no
  longer freezes 0.44s after the press; the film's leaf takes the store's accent (`film-leaf.js`). New suite `brand-motion` (Unit 111).
- **Remaining:** a real-engine session (credits); a returning shopper's saved gender is still not used for the size (as before).

## The UI across devices (2026-10-11)
- **Stage:** done (layout fixes only - nothing in how the room works changed). CLAUDE.md §2.43.
- Audited every room state at 14 sizes (280-1920px, the store's 480px frame) in Hebrew and English, plus the widget on the
  FOX page. Fixed: the language switch covering the step row (phones, the store frame, Hebrew 921-1090px); the page
  scrolling sideways after a session on 280/320px; "Retake" cut; the camera guide's button see-through on small phones;
  garment names cut at the wrong end in Hebrew; Add to Cart breaking mid-phrase; the "tried" marker in Hebrew in the
  English UI; the widget's close button invisible on phones and sitting on the step label.
- **Your call:** the store's chat and accessibility buttons draw over our modal; raising the modal above them would also
  hide the store's accessibility button while the room is open.

## Liquid Glass design pass (2026-10-11)
- **Stage:** done on preview (CLAUDE.md §2.44). One glass material for every button (primary actions tinted pear), a press
  that sinks in like a bubble and springs back (no more ripple of light), one liquid lens thumb for the four switches
  (swells when touched, stretches as it moves), Apple's system font everywhere, every emoji replaced by a line icon, the
  breathing glows removed, four untranslated labels fixed. Behaviour unchanged.
- **Follow-up the same day:** the Download button made readable (its rule had lost to the shared tint), hover and touch
  rebuilt as one motion (a mouse lifts the glass, a press sinks it from there; touch has no hover state left behind after
  a tap; a quick tap plays the whole bubble).
- **To check by hand:** the feel on a real iPhone and a mid-range Android (the press timing, the thumb stretch, scrolling
  smoothness with the glass blur).

## Store colour themes (2026-11-25)
- **Stage:** done on the branch, PR open, not merged. A store's embed sets its colours by configuration:
  `data-pear-theme="<preset>"` (presets in `fitting-room/store-theme.js`) and/or `data-pear-color-primary / -on-primary /
  -accent / -bg / -text`, `data-pear-font`. Under a theme the room keeps PEAR's glass shapes and fades in the store's colours
  and font, with headings/labels/notes aligned to the reading direction. No theme = PEAR's look
  exactly (qa:visual 40/40, screenshots identical to noise). Measurement, orientation and prompts untouched
  (`trace:prompt` byte-identical). No Worker deploy.
- **FOX preset (third cut, the same day, after two the owner turned down - flat black/square, flat solid red):** PEAR's glass look recoloured - white page, fades between shades of FOX red (#e21836) on the primary buttons and washes, black ink and black for the chosen size, Rubik; titles one colour.
- **Waiting on you:** review, merge; then add `data-pear-theme="fox"` to FOX's script tag.

## Security hardening + client-code hiding
- **Stage:** in progress.
- **Done on main:** admin auth bypass / SSRF / secret leaks `e523cc3`; audit in
  `archive/SECURITY_AUDIT.md`.
- **On `hide/main-v2`:** public allowlist instead of serving the repo root `f7da87e`,
  minified client `4ce8fde`, admin dashboard removed `937bb4e`, prompt engine and size
  rules server-side (`897ab44`, `0eb6e8f`, `5ae486a`), vendor names refused by the build.
- **On `harden/hide-client-logic`:** the "solo" front|back experiment (v2–v6), pose
  in any light — experimental, not for main as-is.
- **Remaining:** review + merge plan for `hide/main-v2`.

## Landing / brand video
- **Stage:** done. Since 2026-12-23 the first screen plays `fitting-room/media/intro.mp4` (made in code); the old clip
  (`e8d2c7f`, `/Commercial_video_for_a_tech_fa.mp4`, 15.8 MB) left the tree and is in git history. Widget guide
  videos `widget/pear-ad.mp4`, `widget/pear-anmtion.mp4`. No open work in git.

## Black-screen on reopen
- **Stage:** done. Camera released on modal close `3a533d6`; live-camera bridge and
  orientation watcher retired when a window runs out `af5f4d4`.

## Other branches (not merged)
| Branch | Ahead / behind main | Note |
|---|---|---|
| `claude/project-thread-cr4uyn` | merged as `306173f` (PR #1) | restarted from main for this status note |
| `size-capture-phase2-local` | fully in main | the 2026-10-03 WIP as pushed from your machine; safe to delete |
| `hide/edge` | merged into main 2026-10-04 | the hidden build - main now |
| `hide/main-v2` | superseded by `hide/edge` | not to be merged |
| `harden/hide-client-logic` | 46 / 10 | experiments |
| `fix/v142-angle-rollback` | 5 / 15 | camera AE/AWB pin — unmerged, decide |
| `feat/back-view-pipeline` | 1 / 63 | stale |
| `feat/vto-quality-gates-and-modularization` | 2 / 171 | stale |
| `vton-model-from-token-response` | 1 / 146 | stale |
| `rescue/*`, `rollback/*`, `restore-*` | — | safety snapshots; keep or prune |
