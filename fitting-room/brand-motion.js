/* =============================================================================
   PEAR - the logo in motion: the move from the size form into the fitting room.
   -----------------------------------------------------------------------------
   The mark is a pear drawn in one pen line, a P, a leaf and a hanger. Here it is
   drawn in front of the shopper and then BECOMES a T-shirt, on the spot. Every
   part keeps its job in the shirt:
     · the hanger rises out of the pear and takes the shirt by its shoulders
     · the pear's body becomes the body: collar, a sleeve, the sides and the hem
     · the P's bowl slides out to be the other sleeve, its stem the shoulder above it
     · the leaf falls, lands as the emblem on the chest, and its colour soaks into the cloth
   The lines keep the pen's own weight, so the thick strokes are still felt in the shirt.

   THE BUG THIS CLOSES (reported: "the logo is just taken apart and falls down"):
   each point used to travel straight from the logo to the shirt, so a line that has
   to turn shrank into a ball half way, and the drawing slid down a screen to reach a
   shirt that hung under the hanger. Now a line is a WIRE - the angles and lengths of
   its links are what move - so it bends open at its full length, and the shirt stands
   exactly where the logo stood.

   A few paths redrawn per frame, no images, no masks, no filters.
   ============================================================================= */
"use strict";

const CX = 555;                     // the shirt's middle, the logo's middle
const LEAF = [706, 676];            // where the leaf's stem comes to rest on the chest

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const span = (ms, from, length) => clamp01((ms - from) / length);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const mix = (a, b, t) => a + (b - a) * t;
const glide = (t) => 0.5 - Math.cos(Math.PI * t) / 2;

/* The shirt, drawn the way the two pen lines run. Each piece is [path, where on the logo's line it
   ends (0-1), how many points]: the piece the shopper sees turn into it. */
const PEAR_TO_SHIRT = [
  ["M680 292C672 372 622 412 555 412C488 412 438 372 430 292", 0.16, 26],                 // the top curl: the collar
  ["M430 292C372 318 300 344 246 372C196 398 164 432 138 478L14 690Q2 712 22 726", 0.36, 34],  // the pear's shoulder: the sleeve
  ["M22 726L166 802Q186 812 196 792L232 716", 0.46, 24],                                   // its waist: the cuff
  ["M232 716C240 900 238 1130 226 1352Q225 1376 250 1380", 0.70, 40],                      // the belly: one side
  ["M250 1380C450 1402 660 1402 860 1380", 0.87, 34],                                      // the base: the hem
  ["M860 1380Q885 1376 884 1352C872 1130 870 900 878 716", 1, 34],                         // the tail: the other side
];
const LETTER_TO_SHIRT = [
  ["M878 716L914 792Q924 812 944 802", 0.18, 20],                                          // the bowl's foot: under the arm
  ["M944 802L1088 726Q1108 712 1096 690", 0.42, 28],                                       // its round: the cuff
  ["M1096 690L972 478C946 432 914 398 864 372", 0.70, 34],                                 // its top: the sleeve
  ["M864 372C810 344 738 318 680 292", 1, 30],                                             // the stem: the shoulder
];

/* A path (M L Q C Z, absolute) as a measured line: `at(length)` is the point that far along it. The browser's own
   getPointAtLength walks the path from its start on every call - the few thousand calls this needs froze the page
   for 0.4s on a laptop (1.7s on a slow phone) right after the press, before the first frame. */
function measured(d) {
  const pts = [], len = [0], token = /([MLQCZ])|(-?[\d.]+)/g, args = [];
  let cmd = "", t;
  const go = (x, y) => { const p = pts[pts.length - 1]; if (p) len.push(len[len.length - 1] + Math.hypot(x - p[0], y - p[1])); pts.push([x, y]); };
  while ((t = token.exec(d))) {
    if (t[1]) { cmd = t[1]; if (cmd === "Z") go(pts[0][0], pts[0][1]); continue; }
    args.push(+t[2]);
    if (args.length < { M: 2, L: 2, Q: 4, C: 6 }[cmd]) continue;
    const a = args.splice(0), p = pts[pts.length - 1];
    if (cmd === "M" || cmd === "L") { go(a[0], a[1]); continue; }
    for (let k = 1; k <= 24; k++) {
      const u = k / 24, v = 1 - u;
      if (cmd === "Q") go(v * v * p[0] + 2 * v * u * a[0] + u * u * a[2], v * v * p[1] + 2 * v * u * a[1] + u * u * a[3]);
      else go(v ** 3 * p[0] + 3 * v * v * u * a[0] + 3 * v * u * u * a[2] + u ** 3 * a[4], v ** 3 * p[1] + 3 * v * v * u * a[1] + 3 * v * u * u * a[3] + u ** 3 * a[5]);
    }
  }
  const at = (want) => {
    let lo = 0, hi = len.length - 1;
    while (hi - lo > 1) { const k = (lo + hi) >> 1; if (len[k] <= want) lo = k; else hi = k; }
    const u = clamp01((want - len[lo]) / (len[hi] - len[lo] || 1));
    return [mix(pts[lo][0], pts[hi][0], u), mix(pts[lo][1], pts[hi][1], u)];
  };
  return { length: len[len.length - 1], at };
}
const pointsAlong = (p, n, withLast) => Array.from({ length: n }, (_, i) => p.at((p.length * i) / (withLast ? n - 1 : n)));

/* The two sides of one of the logo's outlines, between its pen tips, sampled at `at` (0-1 along it). */
function outlineSides(d, tipA, tipB, at) {
  const p = measured(d), L = p.length;
  const nearest = (tip) => {
    let best = 0, dist = Infinity;
    for (let i = 0; i < 400; i++) {
      const q = p.at((L * i) / 400), e = (q[0] - tip[0]) ** 2 + (q[1] - tip[1]) ** 2;
      if (e < dist) { dist = e; best = (L * i) / 400; }
    }
    return best;
  };
  const a = nearest(tipA), b = nearest(tipB), there = (b - a + L) % L, back = L - there;
  const side = (f) => at.map((u) => p.at((f(u) + L) % L));
  return { right: side((u) => a + there * u), left: side((u) => a - back * u) };
}

/* The direction of a line at each of its points, read a little wider than one link so a corner stays round. */
function headings(c) {
  const n = c.length;
  return c.map((_, i) => { const a = c[Math.max(0, i - 1)], b = c[Math.min(n - 1, i + 1)]; return Math.atan2(b[1] - a[1], b[0] - a[0]); });
}
/* A line as links: how long each is, and which way it points - counted on, never jumping by a full turn. */
function links(c) {
  const len = [], ang = [];
  for (let i = 0; i < c.length - 1; i++) {
    const dx = c[i + 1][0] - c[i][0], dy = c[i + 1][1] - c[i][1];
    let a = Math.atan2(dy, dx);
    if (i) { while (a - ang[i - 1] > Math.PI) a -= 2 * Math.PI; while (a - ang[i - 1] < -Math.PI) a += 2 * Math.PI; }
    len.push(Math.hypot(dx, dy)); ang.push(a);
  }
  return { len, ang };
}

/* One pen line of the logo together with the part of the shirt it becomes. */
function buildWire(d, tipA, tipB, pieces, hold) {
  const at = [], target = [];
  let from = 0;
  pieces.forEach(([seg, to, n], k) => {
    const last = k === pieces.length - 1;
    for (let i = 0; i < n; i++) at.push(from + ((to - from) * i) / (last ? n - 1 : n));
    target.push(...pointsAlong(measured(seg), n, last));
    from = to;
  });
  const { right, left } = outlineSides(d, tipA, tipB, at);
  const centre = right.map((r, i) => [(r[0] + left[i][0]) / 2, (r[1] + left[i][1]) / 2]);
  const A = links(centre), B = links(target);
  /* both lines may have wound a different number of turns: agree at the part that hardly turns */
  const h = Math.round(hold * (A.ang.length - 1));
  const turns = Math.round((A.ang[h] - B.ang[h]) / (2 * Math.PI)) * 2 * Math.PI;
  B.ang = B.ang.map((a) => a + turns);
  /* the pen's weight, seen from the line: along it and across it */
  const head = headings(centre);
  const local = (side) => side.map((q, i) => {
    const x = q[0] - centre[i][0], y = q[1] - centre[i][1], c = Math.cos(head[i]), s = Math.sin(head[i]);
    return [x * c + y * s, y * c - x * s];
  });
  const r = local(right), l = local(left);
  const w = r.map((q, i) => 7 + 0.34 * Math.min(40, Math.hypot(q[0] - l[i][0], q[1] - l[i][1]) / 2));
  const soft = w.map((_, i) => { let s = 0, k = 0; for (let j = i - 5; j <= i + 5; j++) if (w[j] !== undefined) { s += w[j]; k++; } return s / k; });
  return { centre, target, A, B, r, l, soft, sr: Math.sign(r[h][1]) || 1, n: centre.length };
}

/* The wire at one moment: m[i] is how far each point has come. */
function bend(wire, m) {
  const { A, B, centre, target, n } = wire;
  const pts = [[0, 0]];
  let x = 0, y = 0, ox = 0, oy = 0;
  for (let i = 0; i < n - 1; i++) {
    const a = mix(A.ang[i], B.ang[i], m[i]), len = mix(A.len[i], B.len[i], m[i]);
    x += Math.cos(a) * len; y += Math.sin(a) * len;
    pts.push([x, y]);
  }
  /* it bends around its own middle, which moves only as far as the two shapes ask */
  for (let i = 0; i < n; i++) { ox += mix(centre[i][0], target[i][0], m[i]) - pts[i][0]; oy += mix(centre[i][1], target[i][1], m[i]) - pts[i][1]; }
  ox /= n; oy /= n;
  for (const p of pts) { p[0] += ox; p[1] += oy; }
  return pts;
}

const num = (v) => v.toFixed(1);
function smooth(pts) {
  let d = "";
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length], mx = num((p[0] + q[0]) / 2), my = num((p[1] + q[1]) / 2);
    d += i ? `Q${num(p[0])} ${num(p[1])} ${mx} ${my}` : `M${mx} ${my}`;
  }
  return d + "Z";
}
/* The ink of a bent wire, drawn up to `grow` of its length from its first point, or from its last. */
function inkPath(wire, pts, m, grow, fromEnd) {
  const end = wire.n - 1, drawn = Math.max(1, Math.round(grow * end)), head = headings(pts), out = [], back = [];
  for (let i = fromEnd ? end - drawn : 0; i <= (fromEnd ? end : drawn); i++) {
    const c = Math.cos(head[i]), s = Math.sin(head[i]), w = wire.soft[i] * wire.sr;
    const at = (o, side) => { const u = mix(o[0], 0, m[i]), v = mix(o[1], side * w, m[i]); return [pts[i][0] + u * c - v * s, pts[i][1] + u * s + v * c]; };
    out.push(at(wire.r[i], 1)); back.push(at(wire.l[i], -1));
  }
  return smooth(out.concat(back.reverse()));
}
const bodyPath = (pts) => "M" + pts.map((p) => `${num(p[0])} ${num(p[1])}`).join("L") + "Z";

const outlineOf = (id) => document.getElementById(id).getAttribute("d");
let shapes = null;
function buildShapes() {
  if (shapes) return shapes;
  shapes = {
    pear: buildWire(outlineOf("pmPear"), [726, 413], [674, 1252], PEAR_TO_SHIRT, 0.62),
    letter: buildWire(outlineOf("pmLetter"), [756, 1104], [686, 1124], LETTER_TO_SHIRT, 0.3),
  };
  return shapes;
}

/* The timeline, in milliseconds. The swap sits inside the rest. The change is what this is about, so it has the most
   time; the drawing before it is brisk, the colour takes as long as the eye needs to follow it across the cloth, and
   the finished shirt stands still before the room opens (reported: the start was slow, the shirt and its colour rushed). */
export const TIMELINE = { cover: 160, draw: 450, swap: 540, turn: 640, morph: 1060, land: 1610, dye: 1000, leave: 2960, end: 3260 };

/** Paint the overlay's drawing at one moment. Exported so a test can photograph it. */
export function paintTransition(overlay, ms) {
  const T = TIMELINE, s = buildShapes();
  const set = (sel, name, v) => overlay.querySelector(sel).setAttribute(name, v);

  /* the change starts at the collar, where the hanger takes hold, and runs down to the hem */
  const spread = 0.26, at = (i, n) => glide(span(ms, T.turn + T.morph * spread * (i / (n - 1)), T.morph * (1 - spread)));
  const line = (wire, name, grow, fromEnd) => {
    const m = wire.centre.map((_, i) => at(fromEnd ? wire.n - 1 - i : i, wire.n));
    const pts = bend(wire, m);
    set(`[data-line='${name}']`, "d", inkPath(wire, pts, m, grow, fromEnd));
    set(`[data-body='${name}']`, "d", bodyPath(pts));
  };
  line(s.pear, "pear", easeOut(span(ms, 30, T.draw)), false);
  line(s.letter, "letter", easeOut(span(ms, 120, T.draw - 70)), true);
  /* the leaf's colour soaks into the cloth from the spot it lands on; at 1300 its soft edge has passed the far corner */
  set("[data-part='dye']", "r", num(1300 * glide(span(ms, T.land - 50, T.dye))));

  /* the hanger: drops in and swings to rest, dips, then rises to the shoulders and takes the shirt */
  const h = span(ms, 90, 320), swing = ms < 90 ? 0 : 13 * Math.exp(-(ms - 90) / 270) * Math.cos((ms - 90) / 95);
  const dip = Math.sin(Math.PI * span(ms, T.turn - 130, 210)) * 34, up = glide(span(ms, T.turn - 20, T.morph * 0.78));
  const hx = mix(0, CX - 535, up), hy = -90 * (1 - easeOut(h)) + dip + mix(0, 334 - 1098, up), hs = mix(1, 0.79, up);
  set("[data-part='hanger']", "transform", `translate(${num(hx)} ${num(hy)}) rotate(${(swing * (1 - up)).toFixed(2)} 535 972) translate(535 1098) scale(${hs.toFixed(4)}) translate(-535 -1098)`);
  set("[data-part='hanger']", "opacity", h.toFixed(3));

  /* the leaf: opens from its stem, rides up on the rising hook, then falls to the chest, tilting as a leaf does */
  const l = easeOut(span(ms, 180, 290)), ride = easeOut(span(ms, T.turn + T.morph * 0.07, T.morph * 0.52)), lift = T.turn + T.morph * 0.4, f = span(ms, lift, T.land - lift);
  const fall = f * f * (3 - 2 * f), drift = Math.sin(f * Math.PI * 1.5) * (1 - f);
  const lx = 532 + 118 * ride + (LEAF[0] - 650) * fall + 120 * drift, ly = 306 - 190 * ride + (LEAF[1] - 116) * fall;
  const lr = -38 * (1 - l) + 26 * ride * (1 - fall) - 46 * drift + 4 * fall, ls = l * mix(1, 0.52, fall);
  set("[data-part='leaf']", "transform", `translate(${num(lx)} ${num(ly)}) rotate(${lr.toFixed(2)}) scale(${ls.toFixed(4)}) translate(-532 -306)`);

  /* the finished shirt stands perfectly still (the owner's call: no swing on the hook), then the room opens */
  const out = easeInOut(span(ms, T.leave, T.end - T.leave));
  overlay.querySelector("svg").style.opacity = String(1 - clamp01(out * 1.5));
  overlay.style.opacity = String(easeOut(clamp01(ms / T.cover)) * (1 - easeInOut(span(ms, T.leave + 60, T.end - T.leave - 60))));
}

/**
 * Play it once. `commitSwap` runs exactly once, fully covered; the promise resolves when
 * the overlay is gone. Reduced motion or no overlay: the swap alone.
 * @param {HTMLElement|null} overlay
 * @param {() => void} commitSwap
 */
export function playBrandTransition(overlay, commitSwap) {
  if (!overlay || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { commitSwap(); return Promise.resolve(); }
  buildShapes();
  overlay.style.opacity = "0";
  overlay.hidden = false;
  return new Promise((resolve) => {
    let swapped = false, start = 0;
    /* A page that stops painting (a background tab) must still reach the room. */
    const safety = setTimeout(() => finish(), TIMELINE.end + 1500);
    function finish() {
      clearTimeout(safety);
      if (!swapped) { swapped = true; commitSwap(); }
      overlay.hidden = true;
      overlay.style.opacity = "";
      resolve();
    }
    function frame(now) {
      if (overlay.hidden) return;
      if (!start) start = now;
      let ms = now - start;
      if (!swapped && ms >= TIMELINE.swap) {
        swapped = true;
        paintTransition(overlay, TIMELINE.swap);
        const before = performance.now();
        commitSwap();
        start += performance.now() - before;   // the room mounting is not part of the drawing
        ms = TIMELINE.swap;
      }
      if (ms >= TIMELINE.end) { finish(); return; }
      paintTransition(overlay, ms);
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
}
