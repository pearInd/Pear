/* THE BODY OUTVOTES THE LOCK, on the reported session (2026-12-23, CLAUDE.md §7.39).
   "The shirt suddenly became a button-up in the middle of the measurement, and its length jumps when I turn" - a plain white V-neck. The BACK
   photo went out on a look to the side and stayed on a chest facing the lens; the full turn's own BACK was then refused by the room's
   1.5s swap cooldown. body-lock-poses.json holds the pose readings (shoulder/hip separation, torso height, |yaw| - no picture) of that
   clip, of the same failure a month earlier, of a look held at three-quarters and of a full 360, each at four tick phases.
     §1  the reported clip and its three companions through the REAL torso measurement (app.js) and the REAL engine, with a model of
         the room's maybeSwap() cooldown: the rules a shopper had on 12-23, then the rules now
     §2  each clause on literals, and what must never fire it
     §3  where it sits: outside step(), on both knob lists, ?body_lock=0 is the engine without it */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as E from "../lib/orient-engine.js";
const read = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), "utf8");
const APP = read("../fitting-room/app.js"), SRC = read("../lib/orient-engine.js"), POSES = JSON.parse(read("./body-lock-poses.json"));
let fails = 0;
const check = (name, ok, detail = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n        ${detail}`}`); };
const span = (a, b) => { const i = APP.indexOf(a), j = APP.indexOf(b, i); if (i < 0 || j < 0) throw new Error("marker gone: " + a); return APP.slice(i, j); };
const R = new Function("location", "ORIENT_POSE_FACING_MARGIN", span("const TWIST_SHOULDER_MAX", "let _poseTwist = makeTwistState();") +
  "\nreturn { makeTwistState, torsoTwistStep, torsoYawGuard, torsoOrder, poseSnapStep };")({ search: "" }, 0.25);
const COOLDOWN = Number((APP.match(/const ORIENT_COOLDOWN_MS\s*=\s*(\d+)/) || [])[1]);
const FLOOR = Number((APP.match(/const REF_LAT_FLOOR_MS\s*=\s*(\d+)/) || [])[1]);
const ROOM = { early_turn: "50", early_turn_slow: "50" };                    // ORIENT_KNOB_DEFAULTS
const WAS = { ...ROOM, body_lock: "0", out_land: "0" };                      // what a shopper's session ran on 2026-12-23 (floor 900)

function session(rows, { knobs = ROOM, lat = FLOOR } = {}) {
  const engine = E.createOrientEngine(E.sanitizeOrientKnobs(knobs)), st = R.makeTwistState();
  const good = rows.find((r) => r[1] !== null), g = { sh: good[1], hip: good[2], th: good[3] };
  for (let k = 0; k < 5; k++) R.torsoTwistStep(st, g, good[4], -1500 + k * 250);        // the presence gate has seen the shopper stand
  let lock = null, yawAbs = null, yawAt = 0, sep = null, sepAt = 0, ord = null, ordAt = 0, lostAt = 0, swapAt = -1e9, pred = false, timer = null;
  const sent = [], dropped = [];
  const go = (t, next, p) => {
    if (lock === null && next === "front") { lock = "front"; return; }
    if (next === lock) return;
    if (t - swapAt < COOLDOWN && !(next === "front" && pred)) { dropped.push({ t, next }); return; }
    lock = next; swapAt = t; pred = p === true; sent.push({ t, next, o: ord });
  };
  for (const r of rows) {
    const rt = r[0], t = rt + 45;
    if (timer && t >= timer.at) { go(timer.at, timer.next, timer.p); timer = null; }
    if (r[1] === null) lostAt = rt;
    else {
      const w = { sh: r[1], hip: r[2], th: r[3] };
      if (!R.poseSnapStep(st, R.torsoOrder(st, w), rt)) {
        const on = R.torsoTwistStep(st, w, r[4], rt), o = R.torsoOrder(st, w);
        if (o !== null) { ord = o; ordAt = rt; }
        yawAbs = on ? Math.max(r[4], st.yawDeg) : R.torsoYawGuard(st, w, r[4]); yawAt = rt; sep = w.sh; sepAt = rt;
      }
    }
    const vote = sep !== null && t - sepAt <= 600 ? (sep >= 0.25 ? "front" : sep <= -0.25 ? "back" : null) : null, T = 1e6;
    const acts = engine.step(E.sanitizeOrientSample({ t: t + T, vote, faceSeen: false, poseVoted: !!vote, profileScore: 0, yawAbs, yawAt: yawAt + T,
      lostAt: lostAt ? lostAt + T : 0, ord, ordAt: ordAt + T, lat, lock, profile: false, dualView: true }));
    for (const a of acts) {
      if (a.do === "resetSwapCooldown") swapAt = -1e9;
      if (a.do !== "swap") continue;
      if (a.delay > 0) timer = { at: t + a.delay, next: a.next, p: a.predictive }; else { timer = null; go(t, a.next, a.predictive); }
    }
  }
  return { sent, dropped };
}
const clip = (word) => Object.entries(POSES).find(([k]) => k.includes(word))[1];
const say = (l) => JSON.stringify(l.map((x) => ({ sent: x.sent.map((s) => `${s.next}@${s.t}`), dropped: x.dropped.map((s) => `${s.next}@${s.t}`) })));

console.log("\n── §1 the reported session, and three more ──");
{
  const V = clip("reported"), was = V.map((p) => session(p, { knobs: WAS, lat: 900 })), now = V.map((p) => session(p));
  check("§1.1 the report, reproduced: the BACK went out on the look to the side (3-4s) in every phase, and a BACK of the full turn was refused by the cooldown",
    was.every((x) => x.sent[0] && x.sent[0].next === "back" && x.sent[0].t < 4000) && was.filter((x) => x.dropped.some((d) => d.next === "back")).length >= 3, say(was));
  check("§1.2 now the look sends nothing; the full turn sends one BACK and one FRONT, in every phase",
    now.every((x) => x.sent.length === 2 && x.sent[0].next === "back" && x.sent[0].t > 5000 && x.sent[1].next === "front"), say(now));
  const P = clip("same failure").map((p) => session(p));
  check("§1.3 the same failure of 2026-11-25: one BACK, at or past the side, and one FRONT",
    P.every((x) => x.sent.length === 2 && x.sent[0].next === "back" && x.sent[0].o <= 0.45 && x.sent[1].next === "front" && !x.dropped.length), say(P));
  const held = clip("held"), hWas = held.map((p) => session(p, { knobs: WAS, lat: 900 })), hNow = held.map((p) => session(p));
  check("§1.4 a look held at three-quarters put the BACK on a visible chest; now it never leaves the front",
    hWas.every((x) => x.sent.some((s) => s.next === "back")) && hNow.every((x) => x.sent.length === 0), say(hWas) + say(hNow));
  const full = clip("full 360").map((p) => session(p));
  check("§1.5 a full 360 still gets its back, once, and its front again", full.every((x) => x.sent.length === 2 && x.sent[0].next === "back" && x.sent[1].next === "front"), say(full));
}

console.log("\n── §2 the clauses, on literals ──");
{
  /* [t, order, |yaw|] readings on a lock that never moves by itself: what the guard asks for. Angles from the order: 1 = square, 0 = the side. */
  const drive = (lock, rows, { knobs = {}, extra = {} } = {}) => {
    const eng = E.createOrientEngine(E.sanitizeOrientKnobs({ early_turn: "0", predict_back: "0", ...knobs })); const out = [];
    for (const [t, o, y] of rows) {
      const acts = eng.step(E.sanitizeOrientSample({ t, vote: null, faceSeen: false, poseVoted: false, profileScore: 0, yawAbs: y, yawAt: t - 20, lostAt: 0,
        ord: o, ordAt: t - 20, lat: 430, lock, profile: false, dualView: true, ...extra }));
      out.push(acts.filter((a) => a.do === "swap" || a.do === "resetSwapCooldown").map((a) => a.next || "reset").join("+"));
    }
    return out;
  };
  const ang = (d) => Math.cos((d * Math.PI) / 180), at = (list) => list.map(([t, d, y]) => [t, ang(d), y === undefined ? Math.min(d, 180 - d) : y]);
  const steady = (d, n = 6) => at(Array.from({ length: n }, (_, i) => [1000 + i * 250, d]));
  const frontOnBack = drive("front", steady(150)), backOnFront = drive("back", steady(50));
  check("§2.1 the FRONT on a back that stays there is corrected, past the cooldown", frontOnBack.some((x) => x === "reset+back"), JSON.stringify(frontOnBack));
  check("§2.2 the BACK on a chest that stays there is corrected, past the cooldown", backOnFront.some((x) => x === "reset+front"), JSON.stringify(backOnFront));
  check("§2.3 ...once, not on every tick: at least 400ms between two asks", backOnFront.filter((x) => x).length <= 3 && !backOnFront.some((x, i) => x && backOnFront[i + 1]), JSON.stringify(backOnFront));
  check("§2.4 the right photo on the body asks for nothing", [...drive("front", steady(30)), ...drive("back", steady(160)), ...drive("front", steady(88)), ...drive("back", steady(92))].every((x) => !x));
  check("§2.5 one mirrored reading of the back (full width, square |yaw|) does not take the back off",
    drive("back", at([[1000, 170], [1250, 175], [1500, 175], [1750, 5, 7], [2000, 175], [2250, 170]])).every((x) => !x));
  check("§2.6 ...nor two in a row when the first tells two different angles (the 07:31 back: 58 degrees wide beside a |yaw| of 4)",
    drive("back", [[1000, -0.9, 20], [1500, -0.95, 15], [1750, 0.53, 4], [2000, 1, 7], [2250, -0.52, 57]]).every((x) => !x));
  check("§2.7 a body coming round by itself is left to the landing rules (it crosses the side within 450ms)",
    drive("front", at([[1000, 170], [1250, 140], [1500, 105], [1750, 70], [2000, 35]])).slice(1).every((x) => !x));
  check("§2.8 never with the head out of frame (the sign is not read there), never without an order, never on a single photo",
    [...drive("back", steady(50), { extra: { headOut: true } }), ...drive("back", steady(50).map(([t, , y]) => [t, null, y])), ...drive("back", steady(50), { extra: { dualView: false } })].every((x) => !x));
  check("§2.9 ?body_lock=0 asks for nothing", drive("back", steady(50), { knobs: { body_lock: "0" } }).every((x) => !x) && drive("front", steady(150), { knobs: { body_lock: "0" } }).every((x) => !x));
}

console.log("\n── §3 where it sits ──");
{
  check("§3.1 it wraps the finished decision, outside step() (the suites slice step() by text)",
    /return bodyHoldsLock\(s, fixEarlyFront\(/.test(SRC) && SRC.indexOf("function bodyHoldsLock(") > SRC.indexOf("function armLine()"));
  const lists = [APP, SRC].map((s) => (s.match(/ORIENT_KNOB_KEYS = \[([\s\S]*?)\]/) || [])[1] || "");
  check("§3.2 ?body_lock= travels: on both knob lists", lists.every((l) => /"body_lock"/.test(l)));
  check("§3.3 the harness reads the room's own cooldown and pace floor", COOLDOWN === 1500 && FLOOR === 430, `${COOLDOWN} ${FLOOR}`);
}

console.log(fails === 0 ? "\nbody-lock: OK" : `\nbody-lock: ${fails} FAILED`);
process.exit(fails === 0 ? 0 : 1);
