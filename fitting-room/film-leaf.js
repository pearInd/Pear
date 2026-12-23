/* =============================================================================
   PEAR - the leaf in the first screen's film, in the store's own colour.
   -----------------------------------------------------------------------------
   The film (media/intro.mp4) is one file for every store, and its leaf is dyed PEAR
   green. In a store's theme the mark's leaf is the store's accent everywhere else, so
   here only the leaf's pixels are dyed again, frame by frame, on a small canvas that
   lies over them - 184 x 236 of the film's 864 x 1408, never the whole picture.

   One matrix does it: it keeps the cloth and every grey exactly as they are and turns
   the leaf's green into the accent, so the folds, the weave and the shadows that cross
   the leaf stay on it. Only pixels that hold some of that green are drawn at all.
   Without WebGL the leaf stays green; nothing else depends on this file.
   ============================================================================= */
"use strict";

/* Measured over the whole film (864 x 1408, 2026-12-23): where the leaf travels, and its colours. */
const FILM = { w: 864, h: 1408 };
const AREA = { x: 368, y: 242, w: 184, h: 236 };
const LEAF = [151, 177, 6], CLOTH = [229, 223, 209], GREY = [128, 128, 128];

const VERTEX = "attribute vec2 p;varying vec2 u;uniform vec4 a;void main(){vec2 q=p*.5+.5;u=vec2(a.x+q.x*a.z,a.y+(1.-q.y)*a.w);gl_Position=vec4(p,0.,1.);}";
/* `g` is how much of the leaf's green a pixel holds; its neighbours count, so no green rim is left. */
const FRAGMENT = `precision mediump float;varying vec2 u;uniform sampler2D t;uniform mat3 m;uniform vec3 k;uniform vec2 s;
float g(vec2 o){return dot(k,texture2D(t,u+o*s).rgb);}
void main(){float n=max(g(vec2(0.)),max(max(g(vec2(2.5,0.)),g(vec2(-2.5,0.))),max(g(vec2(0.,2.5)),g(vec2(0.,-2.5)))));
float a=smoothstep(.10,.22,n);gl_FragColor=vec4(clamp(m*texture2D(t,u).rgb,0.,1.)*a,a);}`;

/* The matrix that maps CLOTH -> CLOTH, GREY -> GREY and LEAF -> `accent`, and the row that reads the leaf's share. */
export function dyeMatrix(accent) {
  const [a, b, c] = [CLOTH, GREY, LEAF];
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const n = cross(a, b), det = n[0] * c[0] + n[1] * c[1] + n[2] * c[2];
  const share = n.map((v) => v / det);                                  // 1 on the leaf, 0 on cloth and grey
  const rows = [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) + (accent[i] - c[i]) * share[j]));
  return { rows, share };
}

function painter(canvas, accent) {
  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: "low-power" });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const p = gl.getAttribLocation(program, "p");
  gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const { rows, share } = dyeMatrix(accent), at = (name) => gl.getUniformLocation(program, name);
  gl.uniformMatrix3fv(at("m"), false, [0, 1, 2].flatMap((col) => rows.map((r) => r[col])));
  gl.uniform3fv(at("k"), share.map((v) => v * 255));
  gl.uniform4f(at("a"), AREA.x / FILM.w, AREA.y / FILM.h, AREA.w / FILM.w, AREA.h / FILM.h);
  gl.uniform2f(at("s"), 1 / FILM.w, 1 / FILM.h);
  return (picture) => {
    if (gl.isContextLost()) return false;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, picture);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  };
}

/**
 * Keep the film's leaf in the store's accent. Call it whenever the film is shown: it sets
 * itself up once. `video` fills its panel with object-fit: cover, and so does the canvas.
 * The panel fades in once the leaf is dyed (`is-ready`), film and leaf as one, so green never shows first.
 * @param {HTMLVideoElement} video
 */
export function dyeFilmLeaf(video) {
  if (!video || video.dataset.leaf) return;
  video.dataset.leaf = "on";
  const ready = () => video.parentElement.classList.add("is-ready");
  const root = document.documentElement;
  if (!root.classList.contains("pear-store-theme")) { ready(); return; }
  try {
    const accent = getComputedStyle(root).getPropertyValue("--accent-rgb").split(",").map(Number);
    const canvas = document.createElement("canvas");
    canvas.width = AREA.w; canvas.height = AREA.h;
    canvas.className = "calc-editorial__leaf";
    /* a dye on this cloth in this light, not a lamp: a shade under the accent */
    const paint = accent.length === 3 && accent.every(Number.isFinite) ? painter(canvas, accent.map((v) => v * 0.93)) : null;
    if (!paint) { ready(); return; }
    const place = () => {
      const w = video.clientWidth, h = video.clientHeight, z = Math.max(w / FILM.w, h / FILM.h);
      canvas.style.cssText = `left:${(w - FILM.w * z) / 2 + AREA.x * z}px;top:${(h - FILM.h * z) / 2 + AREA.y * z}px;width:${AREA.w * z}px;height:${AREA.h * z}px`;
    };
    place();
    video.after(canvas);
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(place).observe(video);
    const draw = (picture) => { try { if (!paint(picture)) canvas.remove(); } catch (_) { canvas.remove(); } };
    canvas.addEventListener("webglcontextlost", () => canvas.remove());

    const poster = new Image();
    poster.onload = () => { if (!video.currentTime) draw(poster); ready(); };
    poster.onerror = ready;
    poster.src = video.poster;
    /* one frame of the leaf for each frame of the film; a paused film asks for none */
    if (video.requestVideoFrameCallback) {
      const next = () => { draw(video); if (canvas.isConnected) video.requestVideoFrameCallback(next); };
      video.requestVideoFrameCallback(next);
    } else {
      const next = () => { if (!canvas.isConnected || video.paused) return; draw(video); requestAnimationFrame(next); };
      video.addEventListener("playing", next);
    }
  } catch (_) { ready(); }
}
