/* =============================================================================
   PEAR - the logo in motion: the move from the size form into the fitting room.
   -----------------------------------------------------------------------------
   The mark is a pear drawn in one pen line, a P, a leaf and a hanger. Here it is
   drawn in front of the shopper, the hanger settles on its hook, and then the
   mark's own two lines run down and become a T-shirt hanging on that hanger; the
   leaf lands on its chest. The screens swap behind the page colour while the
   finished mark rests, so the room mounting never costs the drawing a frame.

   Every line is a RIBBON: two rows of points, one per side of the pen stroke.
   Drawing is letting the ribbon grow along its own length; the change of shape is
   moving each point of the logo's ribbon to the same point of the shirt's. Two
   paths redrawn per frame, no images, no masks, no filters.
   ============================================================================= */
"use strict";


/* Half a T-shirt, as the pen would draw it over the hanger: collar, shoulder, sleeve,
   side, hem. The other half is this one mirrored about the hook. */
const HALF = "M537 1222C474 1220 436 1180 424 1104C352 1134 240 1176 158 1210C92 1238 58 1286 24 1360L-44 1506C4 1546 54 1574 110 1592C132 1554 150 1514 168 1466C160 1660 156 1860 152 2086C280 2106 410 2110 537 2110";
const HOOK_X = 537;

const N = 96;                       // points per side of a ribbon
const SVGNS = "http://www.w3.org/2000/svg";

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);

/* The two sides of a closed outline between its two pen tips, N points each. */
function outlineRibbon(d, tipA, tipB) {
  const p = document.createElementNS(SVGNS, "path");
  p.setAttribute("d", d);
  const L = p.getTotalLength();
  const nearest = (tip) => {
    let best = 0, dist = Infinity;
    for (let i = 0; i < 400; i++) {
      const q = p.getPointAtLength((L * i) / 400), e = (q.x - tip[0]) ** 2 + (q.y - tip[1]) ** 2;
      if (e < dist) { dist = e; best = (L * i) / 400; }
    }
    return best;
  };
  const a = nearest(tipA), b = nearest(tipB);
  const run = (from, to) => {
    const span = (to - from + L) % L, out = [];
    for (let i = 0; i < N; i++) { const q = p.getPointAtLength((from + (span * i) / (N - 1)) % L); out.push([q.x, q.y]); }
    return out;
  };
  return { right: run(a, b), left: run(b, a).reverse() };
}

/* A line given a pen's weight: fuller through the middle, tapered at both tips. */
function penRibbon(d, mirrored) {
  const p = document.createElementNS(SVGNS, "path");
  p.setAttribute("d", d);
  const total = p.getTotalLength(), centre = [];
  for (let i = 0; i < N; i++) {
    const c = p.getPointAtLength((total * i) / (N - 1));
    centre.push([mirrored ? 2 * HOOK_X - c.x : c.x, c.y]);
  }
  const right = [], left = [];
  centre.forEach((c, i) => {
    const q = centre[Math.min(N - 1, i + 2)], o = centre[Math.max(0, i - 2)];
    const dx = q[0] - o[0], dy = q[1] - o[1], len = Math.hypot(dx, dy) || 1;
    const t = i / (N - 1), w = 6 + 12 * Math.sin(Math.PI * t) ** 0.6;
    right.push([c[0] - (dy / len) * w, c[1] + (dx / len) * w]);
    left.push([c[0] + (dy / len) * w, c[1] - (dx / len) * w]);
  });
  return { right, left };
}

/* The ribbon as a path: drawn up to `grow` of its length, `morph` of the way to `to`.
   Points set off one after another, so the line runs into its new shape tip first. */
function ribbonPath(from, to, grow, morph) {
  const last = Math.max(1, Math.round(grow * (N - 1)));
  const at = (side, i) => {
    const a = from[side][i];
    if (morph <= 0) return a;
    const m = easeInOut(clamp01((morph - (i / N) * 0.32) / 0.68)), b = to[side][i];
    return [a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m];
  };
  const pts = [];
  for (let i = 0; i <= last; i++) pts.push(at("right", i));
  for (let i = last; i >= 0; i--) pts.push(at("left", i));
  let d = "";
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    const mx = ((p[0] + q[0]) / 2).toFixed(1), my = ((p[1] + q[1]) / 2).toFixed(1);
    d += i ? `Q${p[0].toFixed(1)} ${p[1].toFixed(1)} ${mx} ${my}` : `M${mx} ${my}`;
  }
  return d + "Z";
}

/* The mark's own outlines, from index.html's #pmPear / #pmLetter. */
const outlineOf = (id) => document.getElementById(id).getAttribute("d");

let shapes = null;
function buildShapes() {
  if (shapes) return shapes;
  shapes = {
    pear: outlineRibbon(outlineOf("pmPear"), [726, 413], [674, 1252]),
    letter: outlineRibbon(outlineOf("pmLetter"), [686, 1124], [756, 1104]),
    shirtLeft: penRibbon(HALF, false),
    shirtRight: penRibbon(HALF, true),
  };
  return shapes;
}

/* The timeline, in milliseconds. The swap sits inside the rest. */
export const TIMELINE = { cover: 180, draw: 640, swap: 760, morphFrom: 900, morph: 620, leave: 1640, end: 2000 };

/** Paint the overlay's drawing at one moment. Exported so a test can photograph it. */
export function paintTransition(overlay, ms) {
  const T = TIMELINE, s = buildShapes();
  const q = (sel) => overlay.querySelector(sel);
  const grow = easeOut(clamp01((ms - 40) / T.draw));
  const morph = clamp01((ms - T.morphFrom) / T.morph);
  q("[data-line='pear']").setAttribute("d", ribbonPath(s.pear, s.shirtLeft, grow, morph));
  q("[data-line='letter']").setAttribute("d", ribbonPath(s.letter, s.shirtRight, easeOut(clamp01((ms - 200) / (T.draw - 80))), morph));

  /* the hanger drops onto its rail and swings to rest around the hook */
  const h = clamp01((ms - 120) / 380), swing = ms < 120 ? 0 : 13 * Math.exp(-(ms - 120) / 330) * Math.cos((ms - 120) / 105);
  q("[data-part='hanger']").setAttribute("transform", `translate(0 ${(-90 * (1 - easeOut(h))).toFixed(1)}) rotate(${swing.toFixed(2)} 535 972)`);
  q("[data-part='hanger']").setAttribute("opacity", h.toFixed(3));

  /* the leaf opens from its stem, then lands on the shirt's chest */
  const l = easeOut(clamp01((ms - 260) / 360)), m = easeInOut(clamp01((ms - T.morphFrom - 120) / (T.morph - 60)));
  const lx = 176 * m, ly = 1306 * m - 170 * Math.sin(Math.PI * m), k = l * (1 - 0.56 * m);
  q("[data-part='leaf']").setAttribute("transform", `translate(${(532 + lx).toFixed(1)} ${(306 + ly).toFixed(1)}) rotate(${(-38 * (1 - l) + 8 * m).toFixed(2)}) scale(${k.toFixed(3)}) translate(-532 -306)`);

  /* the camera follows the garment down, then everything lifts away */
  const out = easeInOut(clamp01((ms - T.leave) / (T.end - T.leave)));
  q("[data-part='stage']").setAttribute("transform", `translate(0 ${(-738 * easeInOut(morph) - 90 * out).toFixed(1)})`);
  q("svg").style.opacity = String(1 - clamp01(out * 1.5));
  overlay.style.opacity = String(easeOut(clamp01(ms / T.cover)) * (1 - easeInOut(clamp01((ms - T.leave - 60) / (T.end - T.leave - 60)))));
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
