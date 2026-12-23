/* The logo becoming a shirt (fitting-room/brand-motion.js) and the film's leaf in the store's colour (film-leaf.js).
   Reported: "the logo is just taken apart and falls down - it should stay in place and become the shirt". So, on the
   real module and the real mark: the drawing never leaves its place, never crumples on the way, starts as the logo and
   ends as a shirt that is symmetric about the hanger. And the dye changes the leaf alone. */
import fs from "node:fs";
let bad = 0;
const ok = (c, name, more = "") => { console.log(`${c ? "PASS" : "FAIL"}  ${name}${c ? "" : "  " + more}`); if (!c) bad++; };
const root = new URL("../fitting-room/", import.meta.url), html = fs.readFileSync(new URL("index.html", root), "utf8");
const shape = (id) => html.match(new RegExp(`id="${id}" d="([^"]+)"`))[1];
globalThis.document = { getElementById: (id) => ({ getAttribute: () => shape(id) }) };
const load = async (f) => import("data:text/javascript," + encodeURIComponent(fs.readFileSync(new URL(f, root), "utf8")));
const { paintTransition, TIMELINE: T } = await load("brand-motion.js");

const parts = {}, part = (sel) => (parts[sel] ||= { style: {}, a: {}, setAttribute(k, v) { this.a[k] = v; } });
const overlay = { style: {}, querySelector: part };
const points = (d) => [...d.matchAll(/Q(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [+m[1], +m[2]]);
const box = (p) => { const x = p.map((q) => q[0]), y = p.map((q) => q[1]); return { l: Math.min(...x), r: Math.max(...x), t: Math.min(...y), b: Math.max(...y) }; };
const at = (ms) => { paintTransition(overlay, ms); return ["pear", "letter"].map((n) => points(parts[`[data-line='${n}']`].a.d)); };

console.log("1. it stays in place, and never crumples");
const logo = box(at(T.swap).flat()), shirt = box(at(T.leave).flat());
const frames = []; for (let ms = T.turn; ms <= T.leave; ms += 16) frames.push([ms, box(at(ms).flat())]);
const mid = (b) => [(b.l + b.r) / 2, (b.t + b.b) / 2];
const far = Math.max(...frames.map(([, b]) => Math.hypot(mid(b)[0] - mid(logo)[0], mid(b)[1] - mid(logo)[1])));
ok(far < 160, "1.1 the drawing's middle moves less than a tenth of the mark", far.toFixed(0));
const small = Math.min(...frames.map(([, b]) => Math.min((b.r - b.l) / (logo.r - logo.l), (b.b - b.t) / (logo.b - logo.t))));
ok(small > 0.8, "1.2 it is never smaller than 80% of the logo on the way", small.toFixed(2));
const wide = Math.max(...frames.map(([, b]) => (b.r - b.l) / (logo.r - logo.l)));
ok(wide < 1.15, "1.3 and nothing is flung out of it", wide.toFixed(2));
let jump = 0, before = null;
for (let ms = T.turn; ms <= T.leave; ms += 16) { const p = at(ms).flat(); if (before) p.forEach((q, i) => { jump = Math.max(jump, Math.hypot(q[0] - before[i][0], q[1] - before[i][1])); }); before = p; }
ok(jump < 60, "1.4 no point jumps between two frames", jump.toFixed(0));

const still = JSON.stringify([at(T.turn + T.morph), parts["[data-part='hanger']"].a.transform]);
let moved = 0; for (let ms = T.turn + T.morph; ms <= T.end; ms += 16) if (JSON.stringify([at(ms), parts["[data-part='hanger']"].a.transform]) !== still) moved++;
ok(!moved && !parts["[data-part='stage']"], "1.5 once it is a shirt it does not move at all, only its colour", moved);

console.log("2. it starts as the logo and ends as a shirt");
/* the mark's paths are one M and then C curves: walk the curves themselves, their control points lie outside them */
const outline = (id) => {
  const n = shape(id).match(/-?[\d.]+/g).map(Number), p = [[n[0], n[1]]];
  for (let i = 2; i + 5 < n.length; i += 6) { const [x, y] = p[p.length - 1]; for (let k = 1; k <= 20; k++) { const u = k / 20, v = 1 - u, f = (a, b, c, d) => v ** 3 * a + 3 * v * v * u * b + 3 * v * u * u * c + u ** 3 * d; p.push([f(x, n[i], n[i + 2], n[i + 4]), f(y, n[i + 1], n[i + 3], n[i + 5])]); } }
  return box(p);
};
const drawn = at(T.swap).map(box);
[["pmPear", drawn[0]], ["pmLetter", drawn[1]]].forEach(([id, b]) => { const o = outline(id), off = Math.max(...["l", "r", "t", "b"].map((k) => Math.abs(o[k] - b[k]))); ok(off < 14, `2.1 at rest ${id} is the mark's own outline`, off.toFixed(1)); });
ok(Math.abs(555 - shirt.l - (shirt.r - 555)) < 26, "2.2 the shirt is symmetric about its hanger", JSON.stringify(shirt));
const [pear, letter] = at(T.leave).map(box);
ok(pear.b - pear.t > 1000 && letter.l > 640 && letter.r > 1080, "2.3 the pear's line is the body, the P is the sleeve");
at(T.leave); ok(+parts["[data-part='dye']"].a.r * 0.74 > 930, "2.4 the whole shirt is dyed before it leaves");
at(T.swap); ok(+parts["[data-part='dye']"].a.r === 0, "2.5 the logo is not");

console.log("3. it is ready at once");
const src = fs.readFileSync(new URL("brand-motion.js", root), "utf8");
ok(!/\.getPointAtLength\(|\.getTotalLength\(/.test(src), "3.1 no per-point path walking in the browser (it froze the page 0.4s after the press)");
ok(T.swap < T.turn && T.end <= 3300, "3.2 the room mounts while the logo rests, and the whole move takes about 3s");
ok(T.morph > 2 * T.draw && T.dye > T.draw && T.leave - (T.land - 50 + T.dye) >= 400, "3.3 the change has the most time, the colour is followed, and the finished shirt is seen standing (0.4s+)");

console.log("4. the film's leaf");
const { dyeMatrix } = await load("film-leaf.js"), dye = (m, c) => m.rows.map((r) => r[0] * c[0] + r[1] * c[1] + r[2] * c[2]);
const near = (a, b, e) => a.every((v, i) => Math.abs(v - b[i]) <= e);
for (const accent of [[226, 24, 54], [31, 95, 214], [17, 17, 17]]) {
  const m = dyeMatrix(accent), name = accent.join(",");
  ok(near(dye(m, [151, 177, 6]), accent, 0.5), `4.1 the leaf becomes ${name}`);
  ok(near(dye(m, [75.5, 88.5, 3]), accent.map((v) => v / 2), 0.5), `4.2 in half the light, half of ${name}`);
  ok([[229, 223, 209], [143, 137, 128], [40, 36, 32], [255, 255, 255]].every((c) => near(dye(m, c), c, 6)), `4.3 cloth, shadow, ink and white keep their colour (${name})`);
}
const room = fs.readFileSync(new URL("app.js", root), "utf8");
ok(/if \(visible\) \{\s*\n\s*dyeFilmLeaf\(vid\);/.test(room), "4.4 the room dyes it whenever the film is shown");
console.log(bad ? `\n${bad} failed` : "\nall green");
process.exit(bad ? 1 : 0);
