/* WHITE ON WHITE (2026-12-31; see that block above settlePoseContrast() in fitting-room/app.js): a shopper whose clothes are the
   colour of the wall is read from a contrast-raised copy of the picture - and nobody else is. */
import { readFileSync } from "node:fs";
const APP = readFileSync(new URL("../fitting-room/app.js", import.meta.url), "utf8");
const a = APP.indexOf("const POSE_CONTRAST_ROWS = 360"), b = APP.indexOf("/* The loaded PoseLandmarker, as a memoized PROMISE");
let failed = 0;
const check = (name, ok, got) => { if (!ok) failed++; console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (got ${got})`}`); };
const make = (search = "") => new Function("location", "traceOrient",
  APP.slice(a, b) + "\nreturn { raiseLocalContrast, countBlendSpots, settlePoseContrast, resetPoseContrast, poseContrastPicture, on: () => _poseContrast, POSE_CONTRAST_MISSES, POSE_BLEND_SPOTS };")({ search }, () => {});

/* One figure, square to the lens, on a wall; W x H like the small picture. */
const W = 640, H = 360, L = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5 }));
const put = (i, x, y) => { L[i] = { x: x / W, y: y / H }; };
put(11, 350, 100); put(12, 290, 100); put(23, 338, 190); put(24, 302, 190); put(25, 338, 260); put(26, 302, 260); put(27, 338, 325); put(28, 302, 325);
const picture = (wall, top, legs = top) => {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const body = x > 285 && x < 355 && y > 95 && y < 335, v = body ? (y < 190 ? top : legs) : wall, j = (y * W + x) * 4;
    d[j] = d[j + 1] = d[j + 2] = v; d[j + 3] = 255;
  }
  return d;
};

console.log("1. Who is read from the raised copy");
{
  const m = make();
  const n = (...c) => m.countBlendSpots(picture(...c), W, H, L);
  check("§1.1 dark clothes on a white wall: no spot blends", n(240, 60) === 0, n(240, 60));
  check("§1.2 white on white: all twelve do", n(240, 230) === 12, n(240, 230));
  check("§1.3 black on black too", n(20, 28) === 12, n(20, 28));
  check("§1.4 a white shirt over dark trousers is enough", n(240, 230, 50) >= m.POSE_BLEND_SPOTS, n(240, 230, 50));
}

console.log("2. When it turns on and off");
{
  const m = make();
  for (let i = 0; i < 50; i++) m.settlePoseContrast({}, L, () => 5);
  check("§2.1 a shopper who stands out is never switched", m.on() === false, m.on());
  m.settlePoseContrast({}, L, () => 6);
  check("§2.2 one who blends in is, at once", m.on() === true, m.on());
  m.settlePoseContrast({}, L, () => 4);
  check("§2.3 ...and stays so", m.on() === true, m.on());
  m.resetPoseContrast();
  check("§2.4 the next session starts from the camera's own picture", m.on() === false, m.on());
  for (let i = 1; i < m.POSE_CONTRAST_MISSES; i++) m.settlePoseContrast({}, null);
  check("§2.5 an empty room for a moment changes nothing", m.on() === false, m.on());
  m.settlePoseContrast({}, null);
  check("§2.6 nobody found for longer: try the raised copy", m.on() === true, m.on());
  m.settlePoseContrast({}, L, () => 0);
  check("§2.7 the body found stands out by itself: back to the camera's picture", m.on() === false, m.on());
  for (let i = 0; i < m.POSE_CONTRAST_MISSES; i++) m.settlePoseContrast({}, null);
  m.settlePoseContrast({}, L, () => 0);
  check("§2.8 ...but lost again without it, it stays", m.on() === true, m.on());
  const off = make("?pose_contrast=0");
  off.settlePoseContrast({}, L, () => 12);
  check("§2.9 ?pose_contrast=0 is off", off.on() === false, off.on());
}

console.log("3. The raised copy");
{
  const m = make(), edge = (d) => Math.abs(d[(150 * W + 300) * 4] - d[(150 * W + 270) * 4]);
  /* a camera's picture has grain and a wall is never one value: +-3 levels here, the same every run */
  const d = picture(242, 237);
  for (let i = 0, r = 7; i < d.length; i += 4) { r = (r * 16807) % 2147483647; const g = r % 7 - 3; d[i] += g; d[i + 1] += g; d[i + 2] += g; }
  const mean = (x0) => { let n = 0; for (let y = 120; y < 180; y++) for (let x = x0; x < x0 + 15; x++) n += d[(y * W + x) * 4]; return n / 900; };
  const gap = () => mean(262) - mean(290), before = gap();
  m.raiseLocalContrast(d, W, H);
  check("§3.1 a 5-level outline becomes at least three times as strong", before > 4 && before < 6 && gap() > 3 * before, `${before} -> ${gap()}`);
  const flat = picture(240, 240); m.raiseLocalContrast(flat, W, H);
  check("§3.2 a flat wall stays flat - nothing is invented", edge(flat) <= 1, edge(flat));
  const src = {};
  check("§3.3 while off, the model gets the very same picture", m.poseContrastPicture(src) === src);
}

console.log("4. Where it sits");
{
  const read = APP.slice(APP.indexOf("function readFullBody("), APP.indexOf("async function holdFullBody("));
  check("§4.1 only the go-live gate decides, and not after it confirmed", /!_fullBodyConfirmed\) settlePoseContrast\(video, landmarks\)/.test(read) && APP.split("settlePoseContrast(").length === 3, APP.split("settlePoseContrast(").length);
  const body = (name) => { const i = APP.indexOf("\nfunction " + name + "()"); return APP.slice(i, APP.indexOf("\n}\n", i)); };
  check("§4.2 a session's end and the next one's start both clear it", ["teardown", "resetTryOnSession"].every((n) => body(n).includes("resetPoseContrast()")));
}
console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
