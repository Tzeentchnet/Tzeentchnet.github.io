const root = document.documentElement;
const $ = (id) => document.getElementById(id);
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const TAU = Math.PI * 2;

/* Small helpers ----------------------------------------------------------- */

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...kids.filter((kid) => kid != null && kid !== false));
  return node;
}

function svg(tag, attrs = {}, ...kids) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...kids);
  return node;
}

function safeUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch { /* fall through */ }
  return 'https://github.com/Tzeentchnet?tab=repositories';
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const monthFormat = new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric', timeZone: 'UTC' });
function month(iso) {
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? String(iso) : monthFormat.format(date);
}

function seeded(text) {
  let s = 2166136261;
  for (const ch of String(text)) s = Math.imul(s ^ ch.codePointAt(0), 16777619);
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* Mesh building -------------------------------------------------------------
   x right, y up, z forward. Every part is a closed loft, so its winding can be
   checked by signed volume and always ends up facing outward.
   Options: tag marks vertices for animation, lift settles the drawing order of
   parts that rest on top of others. */

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

const newMesh = () => ({ pos: [], tag: [], faces: [] });
const mirror = (build) => { build(1); build(-1); };

/* Skin a list of rings with the same number of points, and cap both ends. */
function loft(m, rings, { tag = 0, lift = 0 } = {}) {
  const n = rings[0].length;
  const points = rings.flat();
  const faces = [];
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      faces.push([r * n + i, r * n + j, (r + 1) * n + j, (r + 1) * n + i]);
    }
  }
  const end = points.length - n;
  faces.push(Array.from({ length: n }, (_, i) => n - 1 - i), Array.from({ length: n }, (_, i) => end + i));

  let volume = 0;
  for (const f of faces) {
    for (let k = 1; k < f.length - 1; k++) {
      volume += dot(sub(points[f[0]], points[0]), cross(sub(points[f[k]], points[0]), sub(points[f[k + 1]], points[0])));
    }
  }
  const base = m.pos.length / 3;
  for (const p of points) { m.pos.push(p[0], p[1], p[2]); m.tag.push(tag); }
  for (const f of faces) m.faces.push({ i: (volume < 0 ? f.reverse() : f).map((i) => i + base), lift });
}

/* Axes for a part that runs from a to b: u is sideways, v completes the set. */
function axes(a, b) {
  const w = unit(sub(b, a));
  const ref = Math.abs(w[0]) > 0.9 ? [0, 0, 1] : [1, 0, 0];
  const k = dot(ref, w);
  const u = unit([ref[0] - w[0] * k, ref[1] - w[1] * k, ref[2] - w[2] * k]);
  const v = cross(w, u);
  const d = sub(b, a);
  return (t, p, q) => [0, 1, 2].map((i) => a[i] + d[i] * t + u[i] * p + v[i] * q);
}

/* Tapered box from a to b. Sections are [t, half width, half height, offset].
   c bevels the corners, top narrows the upper side. */
function beam(m, a, b, sections, { c = 0, top = 1, ...opt } = {}) {
  const at = axes(a, b);
  loft(m, sections.map(([t, hw, hh, offset = 0]) => {
    const k = c * Math.min(hw, hh);
    const outline = c
      ? [[hw, hh - k], [hw - k, hh], [k - hw, hh], [-hw, hh - k], [-hw, k - hh], [k - hw, -hh], [hw - k, -hh], [hw, k - hh]]
      : [[hw, hh], [-hw, hh], [-hw, -hh], [hw, -hh]];
    return outline.map(([p, q]) => at(t, q > 0 ? p * top : p, q + offset));
  }), opt);
}

/* Turned part from a to b. The profile is a list of [t, radius]. */
function lathe(m, a, b, profile, n, opt) {
  const at = axes(a, b);
  loft(m, profile.map(([t, r]) => Array.from({ length: n }, (_, i) => {
    const angle = ((i + 0.5) / n) * TAU;
    return at(t, Math.cos(angle) * r, Math.sin(angle) * r);
  })), opt);
}

/* Wing or fin. Stations are [x, y, leading edge z, chord, half thickness]. */
function foil(m, stations, { fine = false, upright = false, ...opt } = {}) {
  const shape = fine
    ? [[0, 0], [0.25, 1], [0.7, 0.6], [1, 0], [0.7, -0.6], [0.25, -1]]
    : [[0, 0], [0.3, 1], [1, 0], [0.3, -1]];
  loft(m, stations.map(([x, y, z, chord, th]) =>
    shape.map(([p, q]) => (upright ? [x + q * th, y, z - p * chord] : [x, y + q * th, z - p * chord]))), opt);
}

/* Built-in models: original designs --------------------------------------- */

const PROP_Y = 0.03;

/* Twin-boom pusher aircraft, 560 triangles. */
function fighter() {
  const m = newMesh();
  beam(m, [0, 0, 1.02], [0, 0, -0.5],
    [[0, 0.035, 0.035, -0.03], [0.1, 0.115, 0.11, -0.02], [0.32, 0.18, 0.18], [0.68, 0.2, 0.2, 0.02], [1, 0.13, 0.14, 0.03]], { c: 0.55 });
  beam(m, [0, 0.17, 0.72], [0, 0.17, 0.06],
    [[0, 0.05, 0.015], [0.22, 0.11, 0.085, 0.04], [0.55, 0.115, 0.11, 0.05], [1, 0.05, 0.03]], { top: 0.6, lift: 0.2 });
  lathe(m, [0, PROP_Y, -0.46], [0, PROP_Y, -0.7], [[0, 0.17], [0.6, 0.185], [1, 0.11]], 8);
  lathe(m, [0, PROP_Y, -0.7], [0, PROP_Y, -0.9], [[0, 0.075], [1, 0.015]], 6, { tag: 1 });
  for (let b = 0; b < 3; b++) {
    const ca = Math.cos((b / 3) * TAU);
    const sa = Math.sin((b / 3) * TAU);
    const blade = (r, half, twist) => [[half, 0.008], [-half, 0.008], [-half, -0.008], [half, -0.008]].map(([p, q]) => {
      const g = p * Math.cos(twist) - q * Math.sin(twist);
      const z = p * Math.sin(twist) + q * Math.cos(twist);
      return [ca * r - sa * g, PROP_Y + sa * r + ca * g, -0.79 + z];
    });
    loft(m, [blade(0.05, 0.03, 0.9), blade(0.26, 0.05, 0.6), blade(0.44, 0.022, 0.35)], { tag: 1 });
  }
  mirror((s) => {
    foil(m, [[s * 0.12, -0.04, 0.36, 0.62, 0.055], [s * 0.54, 0.06, 0.34, 0.56, 0.05], [s * 1.05, 0.11, 0.24, 0.42, 0.034], [s * 1.4, 0.15, 0.08, 0.2, 0.015]], { fine: true });
    lathe(m, [s * 0.54, 0.07, 0.5], [s * 0.54, 0.12, -1.22], [[0, 0.025], [0.08, 0.075], [0.35, 0.085], [1, 0.035]], 6, { lift: 0.08 });
    foil(m, [[s * 0.54, 0.02, -0.92, 0.32, 0.018], [s * 0.54, 0.22, -0.98, 0.28, 0.016], [s * 0.54, 0.42, -1.12, 0.15, 0.008]], { upright: true });
    beam(m, [s * 0.54, 0, 0.16], [s * 0.56, -0.34, 0.2], [[0, 0.028, 0.06], [1, 0.018, 0.035]]);
    lathe(m, [s * 0.56 - 0.04, -0.36, 0.2], [s * 0.56 + 0.04, -0.36, 0.2], [[0, 0.085], [1, 0.085]], 6);
    lathe(m, [s * 0.9, 0.03, -0.12], [s * 0.9, 0.03, 0.56], [[0, 0.04], [0.55, 0.045], [1, 0.012]], 4);
  });
  foil(m, [[-0.66, 0.12, -0.98, 0.24, 0.012], [0.66, 0.12, -0.98, 0.24, 0.012]]);
  return m;
}

function spinPropeller(rest, out, tag, t) {
  const c = Math.cos(t * 11);
  const s = Math.sin(t * 11);
  for (let i = 0; i < tag.length; i++) {
    const x = rest[i * 3];
    const y = rest[i * 3 + 1];
    out[i * 3 + 2] = rest[i * 3 + 2];
    if (tag[i]) {
      out[i * 3] = x * c - (y - PROP_Y) * s;
      out[i * 3 + 1] = PROP_Y + x * s + (y - PROP_Y) * c;
    } else {
      out[i * 3] = x;
      out[i * 3 + 1] = y;
    }
  }
}

/* Reverse-jointed walker, 580 triangles.
   Tags: 0 legs, 1 torso, 2 right arm, 3 left arm, 4 head. */
function walker() {
  const m = newMesh();
  mirror((s) => {
    const x = s * 0.36;
    beam(m, [s * 0.3, -0.04, 0.02], [x, -0.42, -0.32], [[-0.15, 0.1, 0.15], [1, 0.07, 0.09]], { c: 0.4 });
    lathe(m, [x - 0.12, -0.42, -0.32], [x + 0.12, -0.42, -0.32], [[0, 0.1], [1, 0.1]], 5);
    beam(m, [x, -0.42, -0.32], [x, -0.84, 0.04], [[0, 0.06, 0.07], [0.45, 0.085, 0.1, 0.02], [1, 0.055, 0.06]]);
    beam(m, [x, -0.9, -0.24], [x, -0.92, 0.2], [[0, 0.07, 0.04], [0.5, 0.11, 0.09, 0.02], [1, 0.13, 0.05]], { top: 0.7 });
    for (const d of [-1, 1]) beam(m, [x + d * 0.075, -0.93, 0.16], [x + d * 0.11, -0.955, 0.44], [[0, 0.055, 0.045], [1, 0.03, 0.018]]);
  });
  beam(m, [0, -0.03, -0.2], [0, -0.03, 0.2], [[0, 0.17, 0.08], [0.5, 0.24, 0.12], [1, 0.15, 0.07]]);
  lathe(m, [-0.36, -0.04, 0.02], [0.36, -0.04, 0.02], [[0, 0.08], [1, 0.08]], 6);
  lathe(m, [0, 0.04, 0], [0, 0.24, 0.02], [[0, 0.13], [1, 0.17]], 6, { tag: 1 });
  beam(m, [0, 0.47, -0.46], [0, 0.28, 0.58],
    [[0, 0.2, 0.14], [0.22, 0.34, 0.27], [0.62, 0.38, 0.25], [1, 0.15, 0.09, -0.03]], { c: 0.35, top: 0.82, tag: 1 });
  beam(m, [0, 0.6, 0.06], [0, 0.4, 0.5], [[0, 0.16, 0.07], [1, 0.09, 0.05]], { top: 0.6, tag: 1, lift: 0.2 });
  beam(m, [0, 0.75, -0.2], [0, 0.72, 0.16], [[0, 0.08, 0.05], [0.55, 0.13, 0.085], [1, 0.09, 0.05]], { top: 0.7, tag: 4, lift: 0.3 });
  lathe(m, [0.04, 0.72, 0.14], [0.04, 0.72, 0.22], [[0, 0.045], [1, 0.035]], 5, { tag: 4, lift: 0.32 });
  beam(m, [-0.09, 0.75, -0.16], [-0.13, 0.98, -0.26], [[0, 0.013, 0.013], [1, 0.006, 0.006]], { tag: 4, lift: 0.3 });

  /* Right side: light pod and a long cannon. */
  beam(m, [0.36, 0.5, -0.04], [0.66, 0.46, -0.02], [[0, 0.17, 0.15], [1, 0.13, 0.11]], { c: 0.4, tag: 2 });
  beam(m, [0.56, 0.42, 0], [0.59, 0.14, 0.04], [[0, 0.07, 0.08], [1, 0.055, 0.065]], { tag: 2 });
  beam(m, [0.59, 0.12, -0.26], [0.59, 0.06, 0.3], [[0, 0.07, 0.07], [0.35, 0.11, 0.12], [1, 0.08, 0.085]], { top: 0.8, tag: 2 });
  lathe(m, [0.59, 0.07, 0.28], [0.59, 0.01, 0.86], [[0, 0.055], [0.72, 0.04], [1, 0.065]], 6, { tag: 2 });

  /* Left side: heavy pod and a short twin gun. */
  beam(m, [-0.34, 0.52, -0.04], [-0.76, 0.48, -0.02], [[0, 0.15, 0.13], [0.55, 0.22, 0.2], [1, 0.13, 0.11]], { c: 0.4, tag: 3 });
  beam(m, [-0.6, 0.4, 0], [-0.62, 0.14, 0.04], [[0, 0.08, 0.08], [1, 0.06, 0.065]], { tag: 3 });
  beam(m, [-0.62, 0.13, -0.14], [-0.62, 0.03, 0.34], [[0, 0.08, 0.09], [1, 0.12, 0.075]], { top: 0.75, tag: 3 });
  for (const d of [-1, 1]) beam(m, [-0.62 + d * 0.06, 0.03, 0.32], [-0.62 + d * 0.06, -0.02, 0.58], [[0, 0.034, 0.034], [1, 0.026, 0.026]], { tag: 3 });
  return m;
}

function shiftWeight(rest, out, tag, t) {
  const sway = Math.sin(t * 0.9);
  const dip = (1 - Math.cos(t * 1.8)) * 0.012;
  const swing = Math.sin(t * 0.9 + 0.7) * 0.06;
  const cl = Math.cos(Math.sin(t * 0.45) * 0.5);
  const sl = Math.sin(Math.sin(t * 0.45) * 0.5);
  for (let i = 0; i < tag.length; i++) {
    let x = rest[i * 3];
    let y = rest[i * 3 + 1];
    let z = rest[i * 3 + 2];
    const g = tag[i];
    /* Feet stay planted, and the shift grows up the legs. */
    const k = clamp((y + 0.84) / 0.7);
    const ease = k * k * (3 - 2 * k);
    if (g === 4) {
      const nx = x * cl + z * sl;
      z = z * cl - x * sl;
      x = nx;
    } else if (g === 2 || g === 3) {
      const a = g === 2 ? swing : -swing;
      const dy = y - 0.46;
      const dz = z + 0.03;
      y -= dz * a;
      z += dy * a;
    }
    const roll = g ? sway * -0.035 : 0;
    out[i * 3] = x + sway * 0.045 * ease - roll * (y - 0.1);
    out[i * 3 + 1] = y - dip * ease + roll * x;
    out[i * 3 + 2] = z;
  }
}

const TURRET_X = 0.1;
const TURRET_Z = -0.22;

/* Hover tank, 508 triangles. Tag 1 is the turret. */
function tank() {
  const m = newMesh();
  const x = TURRET_X;
  beam(m, [0, 0, -1], [0, 0, 1.1],
    [[0, 0.34, 0.1, 0.02], [0.1, 0.45, 0.18, 0.02], [0.62, 0.42, 0.16], [1, 0.16, 0.035, -0.08]], { c: 0.35, top: 0.78 });
  mirror((s) => {
    beam(m, [s * 0.6, -0.15, -0.98], [s * 0.56, -0.15, 0.98],
      [[0, 0.08, 0.07], [0.12, 0.17, 0.14], [0.72, 0.16, 0.13], [1, 0.06, 0.035, -0.06]], { c: 0.45 });
    lathe(m, [s * 0.2, 0.04, -0.96], [s * 0.2, 0.04, -1.16], [[0, 0.08], [1, 0.11]], 6);
    foil(m, [[s * 0.42, 0.12, -0.55, 0.4, 0.02], [s * 0.56, 0.4, -0.85, 0.2, 0.008]], { upright: true, lift: 0.15 });
    beam(m, [s * 0.26, 0.06, 0.62], [s * 0.2, 0, 0.86], [[0, 0.05, 0.035], [1, 0.035, 0.02]], { lift: 0.15 });
  });
  const on = { tag: 1, lift: 0.8 };
  lathe(m, [x, 0.14, TURRET_Z], [x, 0.24, TURRET_Z], [[0, 0.3], [1, 0.26]], 8, { tag: 1, lift: 0.55 });
  beam(m, [x, 0.34, -0.72], [x, 0.32, 0.3], [[0, 0.16, 0.08], [0.25, 0.28, 0.14], [0.65, 0.27, 0.13], [1, 0.13, 0.07]], { c: 0.3, top: 0.7, ...on });
  beam(m, [x, 0.33, 0.24], [x, 0.33, 0.42], [[0, 0.11, 0.085], [1, 0.07, 0.06]], on);
  lathe(m, [x, 0.33, 0.38], [x, 0.33, 1.42], [[0, 0.06], [0.35, 0.055], [0.37, 0.036], [0.84, 0.033], [0.86, 0.06], [1, 0.055]], 6, on);
  lathe(m, [0, 0.44, -0.3], [0, 0.54, -0.3], [[0, 0.1], [1, 0.075]], 6, { tag: 1, lift: 1.1 });
  beam(m, [0.25, 0.49, -0.34], [0.25, 0.47, -0.12], [[0, 0.04, 0.04], [1, 0.05, 0.05]], { tag: 1, lift: 1.1 });
  beam(m, [-0.26, 0.36, -0.42], [-0.26, 0.36, 0.06], [[0, 0.06, 0.07], [1, 0.075, 0.085]], { c: 0.3, ...on });
  beam(m, [0.28, 0.42, -0.6], [0.34, 0.66, -0.7], [[0, 0.012, 0.012], [1, 0.005, 0.005]], on);
  return m;
}

function hover(rest, out, tag, t) {
  const bob = Math.sin(t * 1.3) * 0.025;
  const roll = Math.sin(t * 0.9) * 0.02;
  const nod = Math.sin(t * 0.7) * 0.015;
  const c = Math.cos(Math.sin(t * 0.35) * 0.5);
  const s = Math.sin(Math.sin(t * 0.35) * 0.5);
  for (let i = 0; i < tag.length; i++) {
    let x = rest[i * 3];
    let z = rest[i * 3 + 2];
    if (tag[i]) {
      const dx = x - TURRET_X;
      const dz = z - TURRET_Z;
      x = TURRET_X + dx * c + dz * s;
      z = TURRET_Z + dz * c - dx * s;
    }
    out[i * 3] = x;
    out[i * 3 + 1] = rest[i * 3 + 1] + bob + x * roll + z * nod;
    out[i * 3 + 2] = z;
  }
}

/* Preparing any mesh for the canvas ---------------------------------------- */

/* Unique edges, the faces on each side, and whether the surface is closed. */
function topology(faces, n) {
  const index = new Map();
  const edges = [];
  const sides = [];
  const uses = [];
  const turn = [];
  faces.forEach((face, f) => {
    const list = face.i;
    for (let k = 0; k < list.length; k++) {
      const a = list[k];
      const b = list[(k + 1) % list.length];
      const key = Math.min(a, b) * n + Math.max(a, b);
      let e = index.get(key);
      if (e === undefined) {
        e = uses.length;
        index.set(key, e);
        edges.push(a, b);
        sides.push(f, -1);
        uses.push(0);
        turn.push(0);
      } else if (sides[e * 2 + 1] < 0) {
        sides[e * 2 + 1] = f;
      }
      uses[e]++;
      turn[e] += a < b ? 1 : -1;
    }
  });
  const closed = uses.every((count, e) => count === 2 && turn[e] === 0);
  return { edges: Uint32Array.from(edges), sides: Int32Array.from(sides), closed };
}

function finish(m, { animate = null, bytes = null, cull = true } = {}) {
  const n = m.pos.length / 3;
  const rest = Float32Array.from(m.pos);
  const live = animate ? new Float32Array(rest) : rest;
  const tag = Uint8Array.from(m.tag);
  const range = (axis) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = axis; i < rest.length; i += 3) { lo = Math.min(lo, rest[i]); hi = Math.max(hi, rest[i]); }
    return [lo, hi];
  };
  const [y0, y1] = range(1);
  const [z0, z1] = range(2);
  const oy = (y0 + y1) / 2;
  const oz = (z0 + z1) / 2;

  /* Outline of everything the model sweeps while it turns and moves:
     the largest radius at each height. It is used to frame the model. */
  const BINS = 48;
  const low = y0 - oy - 0.2;
  const step = (y1 - y0 + 0.4) / BINS;
  const bins = Array.from({ length: BINS }, () => ({ r: -1, lo: Infinity, hi: -Infinity }));
  for (let s = 0; s < (animate ? 48 : 1); s++) {
    if (animate) animate(rest, live, tag, s * 0.61);
    for (let i = 0; i < n; i++) {
      const y = live[i * 3 + 1] - oy;
      const bin = bins[clamp(Math.floor((y - low) / step), 0, BINS - 1)];
      bin.r = Math.max(bin.r, Math.hypot(live[i * 3], live[i * 3 + 2] - oz));
      bin.lo = Math.min(bin.lo, y);
      bin.hi = Math.max(bin.hi, y);
    }
  }

  const rand = seeded('delay');
  const delay = new Float32Array(n);
  for (let i = 0; i < n; i++) delay[i] = 0.1 + 1.25 * ((z1 - rest[i * 3 + 2]) / (z1 - z0 || 1)) + rand() * 0.3;

  const { edges, sides } = topology(m.faces, n);
  /* Built-in models stream their own vertices as 16-bit integers.
     Opened files stream the vertex bytes found in the file. */
  const stream = bytes && bytes.length ? bytes : new Uint8Array(Int16Array.from(rest, (v) => Math.round(v * 4096)).buffer);
  return {
    n, rest, live, tag, animate, oy, oz, delay, edges, sides, cull,
    faces: m.faces.map((f) => ({ i: f.i, lift: f.lift || 0, front: true, shade: 0, depth: 0, alpha: 1 })),
    outline: bins.filter((bin) => bin.r >= 0),
    bytes: stream,
    rowStep: stream.length > 4000 ? Math.floor(stream.length / 13) : 97,
    dot: n > 900 ? 1.5 : n > 200 ? 2 : 2.5,
  };
}

/* Opening a visitor's file ---------------------------------------------------
   Everything here works on bytes already in memory. References to other files
   are never followed. A Problem carries a sentence that is safe to show. */

class Problem extends Error {}

const MAX_BYTES = 50 * 1024 * 1024;
const MAX_JSON = 16 * 1024 * 1024;
const MAX_ITEMS = 3000000;
const MAX_DEPTH = 256;
const BUDGET = 1500;
const SAMPLE = 48 * 1024;
const NONE = 0xffffffff;

const SAY = {
  unknown: 'This file could not be opened. Check that it opens in Blender, export it again and retry.',
  type: 'Only .obj and .glb files can be opened. Export your model in one of these formats.',
  gltf: 'Text .gltf files are not supported. Export the model as glTF Binary (.glb).',
  empty: 'This file is empty. Choose an .obj or .glb file that contains a mesh.',
  heavy: 'This file is over 50 MB. Reduce the mesh or leave out the textures, then export it again.',
  read: 'The browser could not read this file. Check that it still exists and try again.',
  big: 'This model has more than 3 million triangles or points. Reduce it in Blender with a Decimate modifier and export it again.',
  objText: 'This .obj file does not contain readable text. Export it again as Wavefront OBJ.',
  objPoints: 'This .obj file has no vertices. Export a mesh object and try again.',
  objFaces: 'This .obj file has points but no faces. Export it as a mesh with faces.',
  magic: 'This is not a binary glTF file. Export the model as glTF Binary (.glb).',
  version: 'Only glTF version 2 is supported. Export the model again as glTF 2.0 Binary (.glb).',
  cut: 'This .glb file is cut short. Download or export it again.',
  broken: 'This .glb file is damaged or not valid. Export it again and retry.',
  json: 'The scene description in this .glb file is too large. Export fewer objects and try again.',
  compressed: 'Draco and meshopt compression are not supported. Export the .glb again without compression.',
  external: 'This .glb file keeps its geometry in a separate file. Export one .glb with everything included.',
  loop: 'The scene in this .glb file uses the same node twice or in a loop. Export it again from your 3D program.',
  deep: 'The objects in this .glb file are nested too deeply. Join or unparent them and export again.',
  noMesh: 'There is no triangle mesh in this .glb file. Export at least one mesh object and try again.',
  noFaces: 'None of the faces in this file can be used. Check the mesh in Blender and export it again.',
  flat: 'All points in this file are in the same place. Check the scale of the model and export it again.',
};

/* Gives the page a turn whenever work has run for about 10 ms. */
function createPace(alive) {
  let last = performance.now();
  return async () => {
    if (performance.now() - last < 10) return;
    await new Promise((resolve) => { setTimeout(resolve); });
    if (!alive()) throw new Problem('Replaced by another file.');
    last = performance.now();
  };
}

class Grow {
  constructor(Type) { this.data = new Type(3072); this.n = 0; }
  add(a, b, c) {
    if (this.n + 3 > this.data.length) {
      const next = new this.data.constructor(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.n] = a;
    this.data[this.n + 1] = b;
    this.data[this.n + 2] = c;
    this.n += 3;
    if (this.n > MAX_ITEMS * 3) throw new Problem(SAY.big);
  }
}

async function parseObj(bytes, pace) {
  if (bytes.subarray(0, 4096).includes(0)) throw new Problem(SAY.objText);
  const CHUNK = 128 * 1024;
  const decoder = new TextDecoder();
  const pos = new Grow(Float64Array);
  const tri = new Grow(Uint32Array);
  const sample = [];
  let sampled = 0;
  let carry = '';
  let joined = '';

  const readLine = (raw) => {
    const hash = raw.indexOf('#');
    const line = (hash < 0 ? raw : raw.slice(0, hash)).trim();
    const gap = line.charCodeAt(1);
    if (gap !== 32 && gap !== 9) return;
    if (line[0] === 'v') {
      const p = line.split(/\s+/);
      /* A bad number stays as NaN so that later indices still line up. */
      pos.add(Number(p[1]), Number(p[2]), Number(p[3]));
      if (sampled < SAMPLE) { sample.push(raw); sampled += raw.length + 1; }
    } else if (line[0] === 'f') {
      const p = line.split(/\s+/);
      const count = pos.n / 3;
      let first = NONE;
      let before = NONE;
      for (let k = 1; k < p.length; k++) {
        /* parseInt stops at the slash in v/vt/vn. */
        const ref = parseInt(p[k], 10);
        let i = NONE;
        if (ref > 0 && ref < NONE) i = ref - 1;
        else if (ref < 0 && count + ref >= 0) i = count + ref;
        if (k === 1) first = i;
        else if (k > 2) tri.add(first, before, i);
        before = i;
      }
    }
  };

  for (let at = 0; at < bytes.length; at += CHUNK) {
    const last = at + CHUNK >= bytes.length;
    const lines = (carry + decoder.decode(bytes.subarray(at, at + CHUNK), { stream: !last })).split(/\r?\n|\r/);
    carry = last ? '' : lines.pop();
    if (carry.length > 1e6 || joined.length > 1e6) throw new Problem(SAY.objText);
    for (const line of lines) {
      if (line.endsWith('\\')) { joined += `${line.slice(0, -1)} `; continue; }
      readLine(joined ? joined + line : line);
      joined = '';
    }
    await pace();
  }
  if (!pos.n) throw new Problem(SAY.objPoints);
  if (!tri.n) throw new Problem(SAY.objFaces);
  return { pos, tri, bytes: new TextEncoder().encode(`${sample.join('\n')}\n`).slice(0, SAMPLE) };
}

/* Component type: size, DataView method, largest value for normalising. */
const COMPONENT = new Map([
  [5120, [1, 'getInt8', 127]],
  [5121, [1, 'getUint8', 255]],
  [5122, [2, 'getInt16', 32767]],
  [5123, [2, 'getUint16', 65535]],
  [5125, [4, 'getUint32', 4294967295]],
  [5126, [4, 'getFloat32', 1]],
]);
const INDEX_TYPES = [5121, 5123, 5125];
const POSITION_TYPES = [5120, 5121, 5122, 5123, 5126];

function pick(list, index) {
  const item = Array.isArray(list) && Number.isInteger(index) && index >= 0 ? list[index] : null;
  if (!item || typeof item !== 'object') throw new Problem(SAY.broken);
  return item;
}

function whole(value, fallback) {
  const n = value === undefined ? fallback : value;
  if (!Number.isSafeInteger(n) || n < 0) throw new Problem(SAY.broken);
  return n;
}

function numbers(value, length, fallback) {
  if (value === undefined) return fallback;
  if (!Array.isArray(value) || value.length !== length || !value.every(Number.isFinite)) throw new Problem(SAY.broken);
  return value;
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/* Column-major, as glTF stores them. */
function multiply(a, b) {
  const out = new Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function nodeMatrix(node) {
  if (node.matrix !== undefined) return numbers(node.matrix, 16);
  const [tx, ty, tz] = numbers(node.translation, 3, [0, 0, 0]);
  const [sx, sy, sz] = numbers(node.scale, 3, [1, 1, 1]);
  const q = numbers(node.rotation, 4, [0, 0, 0, 1]);
  const l = Math.hypot(...q);
  const [x, y, z, w] = l > 0 ? q.map((v) => v / l) : [0, 0, 0, 1];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + w * z) * sx, 2 * (x * z - w * y) * sx, 0,
    2 * (x * y - w * z) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + w * x) * sy, 0,
    2 * (x * z + w * y) * sz, 2 * (y * z - w * x) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

/* Header and chunks. Returns the scene JSON and the embedded buffer. */
function openGlb(bytes) {
  const head = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || head.getUint32(0, true) !== 0x46546c67) throw new Problem(SAY.magic);
  if (head.getUint32(4, true) !== 2) throw new Problem(SAY.version);
  const total = head.getUint32(8, true);
  if (total > bytes.length) throw new Problem(SAY.cut);
  if (total < 20) throw new Problem(SAY.broken);

  let text = null;
  let bin = null;
  let at = 12;
  while (at + 8 <= total) {
    const size = head.getUint32(at, true);
    const type = head.getUint32(at + 4, true);
    const start = at + 8;
    if (start + size > total) throw new Problem(SAY.cut);
    const chunk = bytes.subarray(start, start + size);
    if (!text) {
      if (type !== 0x4e4f534a) throw new Problem(SAY.broken);
      text = chunk;
    } else if (!bin && type === 0x004e4942) {
      bin = chunk;
    }
    at = start + size;
  }
  if (!text) throw new Problem(SAY.broken);
  if (text.length > MAX_JSON) throw new Problem(SAY.json);
  let json;
  try { json = JSON.parse(new TextDecoder().decode(text)); } catch { throw new Problem(SAY.broken); }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Problem(SAY.broken);
  if (!json.asset || !String(json.asset.version).startsWith('2')) throw new Problem(SAY.version);
  const required = Array.isArray(json.extensionsRequired) ? json.extensionsRequired : [];
  if (required.some((name) => /draco|meshopt/i.test(String(name)))) throw new Problem(SAY.compressed);
  return { json, bin: bin || new Uint8Array(0) };
}

async function parseGlb(bytes, pace) {
  const { json, bin } = openGlb(bytes);
  const data = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const pos = new Grow(Float64Array);
  const tri = new Grow(Uint32Array);
  const sample = new Uint8Array(SAMPLE);
  const cache = new Map();
  let sampled = 0;
  let readItems = 0;

  /* Every read goes through here, so nothing outside the buffer is touched. */
  function locate(viewIndex, byteOffset, size, count, strided) {
    const view = pick(json.bufferViews, viewIndex);
    if (view.extensions && Object.keys(view.extensions).some((name) => /meshopt/i.test(name))) throw new Problem(SAY.compressed);
    const index = whole(view.buffer);
    const buffer = pick(json.buffers, index);
    if (index !== 0 || buffer.uri !== undefined) throw new Problem(SAY.external);
    const from = whole(view.byteOffset, 0);
    const length = whole(view.byteLength);
    const start = whole(byteOffset, 0);
    const stride = strided && view.byteStride !== undefined ? whole(view.byteStride) : size;
    if (whole(buffer.byteLength) > bin.length || from + length > bin.length) throw new Problem(SAY.broken);
    if (stride < size || start + stride * (count - 1) + size > length) throw new Problem(SAY.broken);
    return { at: from + start, stride };
  }

  async function read(viewIndex, byteOffset, type, width, count, normalized, strided, out) {
    const [size, method, max] = COMPONENT.get(type);
    const { at, stride } = locate(viewIndex, byteOffset, size * width, count, strided);
    const scale = normalized && type !== 5126;
    for (let i = 0; i < count; i++) {
      if (!(i & 8191)) await pace();
      for (let k = 0; k < width; k++) {
        const v = data[method](at + i * stride + k * size, true);
        out[i * width + k] = scale ? Math.max(-1, v / max) : v;
      }
    }
  }

  async function accessor(index, width, types) {
    const a = pick(json.accessors, index);
    if (a.type !== (width === 3 ? 'VEC3' : 'SCALAR') || !types.includes(a.componentType)) throw new Problem(SAY.broken);
    const count = whole(a.count);
    if (!count) throw new Problem(SAY.broken);
    readItems += count;
    if (count > MAX_ITEMS * 3 || readItems > MAX_ITEMS * 5) throw new Problem(SAY.big);
    /* Check the bounds before reserving memory for the result. */
    const size = COMPONENT.get(a.componentType)[0] * width;
    const place = a.bufferView === undefined ? null : locate(a.bufferView, a.byteOffset, size, count, true);
    const out = width === 3 ? new Float32Array(count * 3) : new Uint32Array(count);
    if (place) {
      await read(a.bufferView, a.byteOffset, a.componentType, width, count, a.normalized === true, true, out);
      if (width === 3) {
        for (let i = 0; i < count && sampled + size <= SAMPLE; i++) {
          const from = place.at + i * place.stride;
          sample.set(bin.subarray(from, from + size), sampled);
          sampled += size;
        }
      }
    }
    if (a.sparse !== undefined) {
      const { count: changes, indices, values } = a.sparse || {};
      const some = whole(changes);
      if (!some || some > count || !indices || !values || !INDEX_TYPES.includes(indices.componentType)) throw new Problem(SAY.broken);
      const where = new Uint32Array(some);
      const what = new Float64Array(some * width);
      await read(indices.bufferView, indices.byteOffset, indices.componentType, 1, some, false, false, where);
      await read(values.bufferView, values.byteOffset, a.componentType, width, some, a.normalized === true, false, what);
      for (let i = 0; i < some; i++) {
        if (where[i] >= count) throw new Problem(SAY.broken);
        for (let k = 0; k < width; k++) out[where[i] * width + k] = what[i * width + k];
      }
    }
    return out;
  }

  async function addPrimitive(prim, w) {
    if (!prim || typeof prim !== 'object') throw new Problem(SAY.broken);
    const mode = prim.mode === undefined ? 4 : prim.mode;
    if (mode !== 4 && mode !== 5 && mode !== 6) return; /* points and lines */
    if (prim.extensions && prim.extensions.KHR_draco_mesh_compression) throw new Problem(SAY.compressed);
    const source = prim.attributes && prim.attributes.POSITION;
    if (source === undefined) return;
    if (!cache.has(source)) cache.set(source, await accessor(source, 3, POSITION_TYPES));
    const local = cache.get(source);
    const count = local.length / 3;
    const base = pos.n / 3;
    for (let i = 0; i < count; i++) {
      if (!(i & 8191)) await pace();
      const x = local[i * 3];
      const y = local[i * 3 + 1];
      const z = local[i * 3 + 2];
      pos.add(w[0] * x + w[4] * y + w[8] * z + w[12], w[1] * x + w[5] * y + w[9] * z + w[13], w[2] * x + w[6] * y + w[10] * z + w[14]);
    }
    const list = prim.indices === undefined ? null : await accessor(prim.indices, 1, INDEX_TYPES);
    const length = list ? list.length : count;
    const at = (i) => {
      const v = list ? list[i] : i;
      return v < count ? base + v : NONE;
    };
    /* A mirrored transform turns faces inside out, so swap them back. */
    const flip = w[0] * (w[5] * w[10] - w[6] * w[9]) - w[4] * (w[1] * w[10] - w[2] * w[9]) + w[8] * (w[1] * w[6] - w[2] * w[5]) < 0;
    const add = (a, b, c) => (flip ? tri.add(a, c, b) : tri.add(a, b, c));
    const stepBy = mode === 4 ? 3 : 1;
    for (let i = 0; i + 2 < length; i += stepBy) {
      if (!(i & 8191)) await pace();
      if (mode === 4) add(at(i), at(i + 1), at(i + 2));
      else if (mode === 6) add(at(0), at(i + 1), at(i + 2));
      else if (i & 1) add(at(i + 1), at(i), at(i + 2));
      else add(at(i), at(i + 1), at(i + 2));
    }
  }

  const listOf = (value) => (Array.isArray(value) ? value : []);
  let roots;
  if (listOf(json.scenes).length) {
    roots = listOf(pick(json.scenes, json.scene === undefined ? 0 : json.scene).nodes);
  } else {
    const children = new Set(listOf(json.nodes).flatMap((node) => listOf(node && node.children)));
    roots = listOf(json.nodes).map((_, i) => i).filter((i) => !children.has(i));
  }
  const stack = roots.map((index) => ({ index, parent: IDENTITY, depth: 0 }));
  const seen = new Set();
  while (stack.length) {
    await pace();
    const { index, parent, depth } = stack.pop();
    if (seen.has(index)) throw new Problem(SAY.loop);
    if (depth > MAX_DEPTH) throw new Problem(SAY.deep);
    seen.add(index);
    const node = pick(json.nodes, index);
    const world = multiply(parent, nodeMatrix(node));
    if (node.mesh !== undefined) {
      for (const prim of listOf(pick(json.meshes, node.mesh).primitives)) await addPrimitive(prim, world);
    }
    for (const child of listOf(node.children)) stack.push({ index: child, parent: world, depth: depth + 1 });
  }
  if (!tri.n) throw new Problem(SAY.noMesh);
  const fallback = () => new Uint8Array(Float32Array.from(pos.data.subarray(0, Math.min(pos.n, 6000))).buffer);
  return { pos, tri, bytes: sampled ? sample.slice(0, sampled) : fallback() };
}

/* Drop unusable faces and unused points, then centre and scale to one unit. */
async function tidy(pos, tri, pace) {
  const P = pos.data;
  const T = tri.data;
  const count = pos.n / 3;
  const LIMIT = 1e15;
  /* NaN fails every comparison, so it is refused here too. */
  const usable = (i) => i < count && Math.abs(P[i * 3]) < LIMIT && Math.abs(P[i * 3 + 1]) < LIMIT && Math.abs(P[i * 3 + 2]) < LIMIT;
  const map = new Int32Array(count).fill(-1);
  const origin = new Uint32Array(count);
  const kept = new Uint32Array(tri.n);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  let k = 0;
  let used = 0;
  let broken = 0;
  for (let t = 0; t < tri.n; t += 3) {
    if (t % 12288 === 0) await pace();
    const a = T[t];
    const b = T[t + 1];
    const c = T[t + 2];
    if (!usable(a) || !usable(b) || !usable(c)) { broken++; continue; }
    if (a === b || b === c || a === c) continue;
    for (let j = 0; j < 3; j++) {
      const i = T[t + j];
      if (map[i] < 0) {
        map[i] = used;
        origin[used++] = i;
        for (let x = 0; x < 3; x++) {
          const v = P[i * 3 + x];
          if (v < lo[x]) lo[x] = v;
          if (v > hi[x]) hi[x] = v;
        }
      }
      kept[k++] = map[i];
    }
  }
  if (!k) throw new Problem(SAY.noFaces);
  const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  if (!(size > 0)) throw new Problem(SAY.flat);
  const mid = lo.map((v, x) => (v + hi[x]) / 2);
  const out = new Float32Array(used * 3);
  for (let i = 0; i < used; i++) {
    if (!(i & 8191)) await pace();
    for (let x = 0; x < 3; x++) out[i * 3 + x] = (P[origin[i] * 3 + x] - mid[x]) / size;
  }
  return { mesh: { pos: out, tri: kept.slice(0, k) }, broken };
}

/* Merge all points that share a grid cell. With fit on, each merged point moves
   to where the surrounding faces meet, which keeps corners and edges sharp. */
async function cluster(mesh, res, fit, pace) {
  const { pos, tri } = mesh;
  const count = pos.length / 3;
  const dim = res + 1;
  const dense = dim ** 3 <= 5e6;
  const table = dense ? new Int32Array(dim ** 3) : new Map();
  const owner = new Int32Array(count);
  const cell = (v) => clamp(Math.floor((v + 0.5) * res), 0, res);
  let n = 0;
  for (let i = 0; i < count; i++) {
    if (!(i & 8191)) await pace();
    const key = (cell(pos[i * 3 + 2]) * dim + cell(pos[i * 3 + 1])) * dim + cell(pos[i * 3]);
    let id = dense ? table[key] : table.get(key);
    if (!id) {
      id = ++n;
      if (dense) table[key] = id; else table.set(key, id);
    }
    owner[i] = id - 1;
  }

  const mean = new Float64Array(n * 3);
  const weight = new Uint32Array(n);
  for (let i = 0; i < count; i++) {
    if (!(i & 8191)) await pace();
    const o = owner[i];
    weight[o]++;
    for (let x = 0; x < 3; x++) mean[o * 3 + x] += pos[i * 3 + x];
  }
  for (let o = 0; o < n; o++) for (let x = 0; x < 3; x++) mean[o * 3 + x] /= weight[o];

  const quad = fit ? new Float64Array(n * 9) : null;
  const gather = (o, x, y, z, d) => {
    const q = o * 9;
    quad[q] += x * x; quad[q + 1] += x * y; quad[q + 2] += x * z;
    quad[q + 3] += y * y; quad[q + 4] += y * z; quad[q + 5] += z * z;
    quad[q + 6] += x * d; quad[q + 7] += y * d; quad[q + 8] += z * d;
  };
  const seen = new Set();
  const out = new Uint32Array(tri.length);
  let k = 0;
  for (let t = 0; t < tri.length; t += 3) {
    if (t % 12288 === 0) await pace();
    const i = tri[t] * 3;
    const j = tri[t + 1] * 3;
    const l = tri[t + 2] * 3;
    const a = owner[tri[t]];
    const b = owner[tri[t + 1]];
    const c = owner[tri[t + 2]];
    if (fit) {
      const ux = pos[j] - pos[i], uy = pos[j + 1] - pos[i + 1], uz = pos[j + 2] - pos[i + 2];
      const wx = pos[l] - pos[i], wy = pos[l + 1] - pos[i + 1], wz = pos[l + 2] - pos[i + 2];
      const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx;
      const d = x * pos[i] + y * pos[i + 1] + z * pos[i + 2];
      gather(a, x, y, z, d);
      if (b !== a) gather(b, x, y, z, d);
      if (c !== a && c !== b) gather(c, x, y, z, d);
    }
    if (a === b || b === c || a === c) continue;
    if (fit) {
      const least = Math.min(a, b, c);
      const most = Math.max(a, b, c);
      const key = (least * n + (a + b + c - least - most)) * n + most;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    out[k++] = a; out[k++] = b; out[k++] = c;
  }

  const points = new Float32Array(n * 3);
  for (let o = 0; o < n; o++) {
    if (!(o & 8191)) await pace();
    const mx = mean[o * 3], my = mean[o * 3 + 1], mz = mean[o * 3 + 2];
    let dx = 0, dy = 0, dz = 0;
    if (fit) {
      const q = o * 9;
      let xx = quad[q], yy = quad[q + 3], zz = quad[q + 5];
      const xy = quad[q + 1], xz = quad[q + 2], yz = quad[q + 4];
      const bx = quad[q + 6] - (xx * mx + xy * my + xz * mz);
      const by = quad[q + 7] - (xy * mx + yy * my + yz * mz);
      const bz = quad[q + 8] - (xz * mx + yz * my + zz * mz);
      const pull = (xx + yy + zz) * 0.01;
      xx += pull; yy += pull; zz += pull;
      const c00 = yy * zz - yz * yz, c01 = xz * yz - xy * zz, c02 = xy * yz - xz * yy;
      const c11 = xx * zz - xz * xz, c12 = xy * xz - xx * yz, c22 = xx * yy - xy * xy;
      const det = xx * c00 + xy * c01 + xz * c02;
      const ex = (c00 * bx + c01 * by + c02 * bz) / det;
      const ey = (c01 * bx + c11 * by + c12 * bz) / det;
      const ez = (c02 * bx + c12 * by + c22 * bz) / det;
      const reach = 1 / res;
      if (Math.abs(ex) <= reach && Math.abs(ey) <= reach && Math.abs(ez) <= reach) { dx = ex; dy = ey; dz = ez; }
    }
    points[o * 3] = mx + dx;
    points[o * 3 + 1] = my + dy;
    points[o * 3 + 2] = mz + dz;
  }
  return { pos: points, tri: out.slice(0, k) };
}

/* Find the finest grid that stays inside the triangle budget. */
async function simplify(mesh, pace) {
  let best = null;
  let lo = 3;
  let hi = 128;
  while (lo <= hi) {
    const res = (lo + hi) >> 1;
    const next = await cluster(mesh, res, true, pace);
    if (next.tri.length / 3 <= BUDGET) {
      if (!best || next.tri.length > best.tri.length) best = next;
      lo = res + 1;
    } else {
      hi = res - 1;
    }
  }
  if (best && best.tri.length / 3 >= 100) return best;
  /* Loose scraps such as leaves collapse to nothing, so keep an even sample. */
  const total = mesh.tri.length / 3;
  const wanted = Math.min(BUDGET, total);
  const tri = new Uint32Array(wanted * 3);
  for (let i = 0; i < wanted; i++) {
    const from = Math.floor((i * total) / wanted) * 3;
    tri.set(mesh.tri.subarray(from, from + 3), i * 3);
  }
  return { pos: mesh.pos, tri };
}

/* Turn a small triangle mesh into something the canvas can draw. */
function toModel(mesh, bytes) {
  const map = new Map();
  const pos = [];
  const faces = [];
  for (let t = 0; t < mesh.tri.length; t += 3) {
    const i = [0, 1, 2].map((k) => {
      const v = mesh.tri[t + k];
      if (!map.has(v)) {
        map.set(v, map.size);
        pos.push(mesh.pos[v * 3], mesh.pos[v * 3 + 1], mesh.pos[v * 3 + 2]);
      }
      return map.get(v);
    });
    faces.push({ i });
  }
  if (!faces.length) throw new Problem(SAY.noFaces);

  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  pos.forEach((v, i) => { lo[i % 3] = Math.min(lo[i % 3], v); hi[i % 3] = Math.max(hi[i % 3], v); });
  let radius = 0;
  for (let i = 0; i < pos.length; i += 3) {
    for (let x = 0; x < 3; x++) pos[i + x] -= (lo[x] + hi[x]) / 2;
    radius = Math.max(radius, Math.hypot(pos[i], pos[i + 1], pos[i + 2]));
  }
  if (!(radius > 0)) throw new Problem(SAY.flat);
  for (let i = 0; i < pos.length; i++) pos[i] *= 1.3 / radius;

  /* Back faces can be skipped only if the surface is closed and consistent. */
  const { closed } = topology(faces, map.size);
  if (closed) {
    const at = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
    const volume = faces.reduce((sum, { i }) => sum + dot(at(i[0]), cross(at(i[1]), at(i[2]))), 0);
    if (volume < 0) faces.forEach((f) => f.i.reverse());
  }
  return finish({ pos, tag: new Array(pos.length / 3).fill(0), faces }, { bytes, cull: closed });
}

async function importModel(file, alive) {
  const name = String(file.name).toLowerCase();
  if (name.endsWith('.gltf')) throw new Problem(SAY.gltf);
  if (!name.endsWith('.obj') && !name.endsWith('.glb')) throw new Problem(SAY.type);
  if (!file.size) throw new Problem(SAY.empty);
  if (file.size > MAX_BYTES) throw new Problem(SAY.heavy);
  let bytes;
  try { bytes = new Uint8Array(await file.arrayBuffer()); } catch { throw new Problem(SAY.read); }

  const pace = createPace(alive);
  const binary = name.endsWith('.glb') || (bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46);
  const parsed = binary ? await parseGlb(bytes, pace) : await parseObj(bytes, pace);
  const { mesh: whole3d, broken } = await tidy(parsed.pos, parsed.tri, pace);

  /* Very large meshes get a quick first pass. Others only have duplicate points joined. */
  const source = whole3d.tri.length / 3;
  const large = source > 200000;
  const first = await cluster(whole3d, large ? 160 : 8192, large, pace);
  let mesh = first.tri.length >= (large ? 900 : 3) ? first : whole3d;
  let simplified = large;
  if (mesh.tri.length / 3 > BUDGET) {
    mesh = await simplify(mesh, pace);
    simplified = true;
  }
  return { model: toModel(mesh, parsed.bytes), source, shown: mesh.tri.length / 3, simplified, broken };
}

/* Hero canvas -------------------------------------------------------------- */

function createHero(strip) {
  const canvas = strip.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) { strip.hidden = true; return { recolor() {} }; }

  const models = {
    fighter: finish(fighter(), { animate: spinPropeller }),
    walker: finish(walker(), { animate: shiftWeight }),
    tank: finish(tank(), { animate: hover }),
  };
  const CELL = 27;
  const ROW = 20;
  const FLIGHT = 0.85;
  const SWEEP = 1.7;
  const FINISHED = 60;
  const CAMERA = 4.6;
  const PAD = 12;
  const STEPS = 28;
  const LIGHT = [-0.42, 0.7, 0.58];

  let w = 0, h = 0, dpr = 1;
  let atlas = null, aw = 0, ah = 0;
  let colour = {}, ramp = [];
  let model, px, py, vx, vy, vz, lock, fromX, fromY, hit, level;
  let fit = { tilt: NaN, up: 1, down: 1, side: 1 };
  let above = true;
  let display = 'wire', jitter = false, paused = false;
  let time = 2, buildT = 0, firstBuild = true;
  let yaw = -0.7, pitch = 0.3, velocity = 0, drag = null;
  let onScreen = false, raf = 0, prev = 0;
  let rows = 0, rowTop = 0;
  const particles = [];
  const faceList = [];
  const lead = [];
  const rand = seeded('rows');
  const rowSpeed = Array.from({ length: 40 }, () => 14 + rand() * 20);
  const rowPhase = Array.from({ length: 40 }, () => rand() * CELL * 8);

  const parse = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const blend = (a, b, t) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',')})`;

  function readColours() {
    const css = getComputedStyle(root);
    const get = (name) => css.getPropertyValue(name).trim();
    colour = { hex: get('--cv-hex'), line: get('--cv-line'), ink: get('--cv-ink'), accent: get('--accent') };
    const [lo, mid, hi] = [get('--cv-shade'), colour.accent, get('--cv-light')].map(parse);
    ramp = Array.from({ length: STEPS }, (_, i) => {
      const t = i / (STEPS - 1);
      return t < 0.6 ? blend(lo, mid, t / 0.6) : blend(mid, hi, (t - 0.6) / 0.4);
    });
  }

  function buildAtlas() {
    aw = Math.ceil(20 * dpr);
    ah = Math.ceil(16 * dpr);
    atlas = document.createElement('canvas');
    atlas.width = aw * 16;
    atlas.height = ah * 32;
    const a = atlas.getContext('2d');
    a.font = `400 ${12.5 * dpr}px "JetBrains Mono", ui-monospace, Consolas, monospace`;
    a.textAlign = 'right';
    a.textBaseline = 'middle';
    for (let tone = 0; tone < 2; tone++) {
      a.fillStyle = tone ? colour.accent : colour.hex;
      for (let b = 0; b < 256; b++) {
        const text = b.toString(16).toUpperCase().padStart(2, '0');
        a.fillText(text, ((b & 15) + 1) * aw - dpr, ((b >> 4) + tone * 16 + 0.5) * ah);
      }
    }
  }

  function drawByte(b, tone, right, y, alpha) {
    if (alpha <= 0.01) return;
    ctx.globalAlpha = alpha;
    ctx.drawImage(atlas, (b & 15) * aw, ((b >> 4) + tone * 16) * ah, aw, ah, right - aw / dpr, y - ah / dpr / 2, aw / dpr, ah / dpr);
  }

  const byteAt = (row, i) => {
    const data = model.bytes;
    const k = (row * model.rowStep + i) % data.length;
    return data[k < 0 ? k + data.length : k];
  };
  const rowY = (row) => rowTop + (row + 0.5) * ROW;
  const restAt = () => (w < 640 ? 0.36 : 0.5);

  function threshold(row) {
    const t = clamp(buildT / SWEEP);
    const dip = firstBuild ? 0.85 * (1 - t) ** 3 : 0.5 * Math.sin(Math.PI * t);
    return w * restAt() * (1 - dip) + Math.sin(time * 0.35) * w * 0.025 + Math.sin(row * 1.7 + time * 0.6) * 8;
  }

  function setModel(name) {
    model = models[name];
    const floats = () => new Float32Array(model.n);
    px = floats(); py = floats(); vx = floats(); vy = floats(); vz = floats();
    lock = floats(); fromX = floats().fill(NaN); fromY = floats(); hit = floats();
    level = new Uint8Array(model.edges.length / 2);
    fit.tilt = NaN;
    particles.length = 0;
    buildT = paused ? FINISHED : 0;
  }

  function step(dt) {
    time += dt;
    buildT += dt;
    if (firstBuild && buildT > SWEEP) firstBuild = false;
    if (!drag) {
      yaw += (0.35 + velocity) * dt;
      velocity *= Math.exp(-3 * dt);
    }
    for (let i = 0; i < hit.length; i++) if (hit[i] > 0) hit[i] = Math.max(0, hit[i] - dt * 2.2);
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += dt / 1.1;
      if (p.age >= 1) {
        hit[p.v] = 1;
        particles.splice(i, 1);
      }
    }
  }

  function drawBytes(moving) {
    ctx.beginPath();
    for (let r = 0; r < rows; r++) {
      const x = Math.round(threshold(r)) + 6.5;
      const top = r === 0 ? 0 : rowTop + r * ROW;
      const bottom = r === rows - 1 ? h : rowTop + (r + 1) * ROW;
      if (r === 0) ctx.moveTo(x, top); else ctx.lineTo(x, top);
      ctx.lineTo(x, bottom);
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
    ctx.strokeStyle = colour.line;
    ctx.stroke();

    for (let r = 0; r < rows; r++) {
      const edge = threshold(r);
      const offset = time * rowSpeed[r] + rowPhase[r];
      const first = Math.floor((edge - offset) / CELL);
      const y = rowY(r);
      if (moving && lead[r] !== undefined && first < lead[r] && particles.length < 60) {
        particles.push({ v: Math.floor(Math.random() * model.n), x: edge, y, age: 0, byte: byteAt(r, lead[r]) });
      }
      lead[r] = first;
      for (let i = first; ; i--) {
        const x = i * CELL + offset;
        if (x < 0) break;
        const heat = clamp(1 - (edge - x) / 110);
        const b = byteAt(r, i);
        drawByte(b, 0, x, y, (1 - heat) * 0.85);
        drawByte(b, 1, x, y, heat);
      }
    }
  }

  /* Exact reach of the swept outline at this tilt, perspective included.
     It does not depend on the turn angle, so the size never pulses. */
  function measureFit(tilt) {
    if (fit.tilt === tilt) return;
    const cp = Math.cos(tilt);
    const sp = Math.sin(tilt);
    let up = 0.01, down = 0.01, side = 0.01;
    for (const { r, lo, hi } of model.outline) {
      for (const y of [lo, hi]) {
        for (const z of [r, -r]) {
          const v = ((y * cp - z * sp) * CAMERA) / (CAMERA - y * sp - z * cp);
          up = Math.max(up, v);
          down = Math.max(down, -v);
        }
        side = Math.max(side, (r * CAMERA) / Math.sqrt((CAMERA - y * sp) ** 2 - (r * cp) ** 2));
      }
    }
    fit = { tilt, up, down, side };
  }

  function project() {
    let turn = yaw;
    let tilt = pitch;
    if (jitter) {
      turn = (Math.round((turn / TAU) * 256) / 256) * TAU;
      tilt = (Math.round((tilt / TAU) * 256) / 256) * TAU;
    }
    const cy = Math.cos(turn), sy = Math.sin(turn), cp = Math.cos(tilt), sp = Math.sin(tilt);
    above = CAMERA * sp > 0.2;
    if (model.animate) model.animate(model.rest, model.live, model.tag, time);
    measureFit(tilt);
    const centreX = w * (w < 640 ? 0.69 : 0.755);
    const room = Math.max(20, Math.min(w - centreX - PAD, centreX - w * (restAt() + 0.025) - 22));
    const scale = Math.min((h - PAD * 2) / (fit.up + fit.down), room / fit.side);
    const centreY = h / 2 + ((fit.up - fit.down) / 2) * scale;
    const grid = 5;
    const live = model.live;
    for (let i = 0; i < model.n; i++) {
      const x = live[i * 3];
      const y = live[i * 3 + 1] - model.oy;
      const z = live[i * 3 + 2] - model.oz;
      const Z = z * cy - x * sy;
      vx[i] = x * cy + z * sy;
      vy[i] = y * cp - Z * sp;
      vz[i] = y * sp + Z * cp;
      const k = (CAMERA / (CAMERA - vz[i])) * scale;
      let sx = centreX + vx[i] * k;
      let sY = centreY - vy[i] * k;
      if (jitter) {
        sx = Math.round((sx + Math.sin(time * 3.1 + vz[i] * 9) * 1.3) / grid) * grid;
        sY = Math.round((sY + Math.cos(time * 2.7 + vz[i] * 7) * 1.3) / grid) * grid;
      }
      const age = buildT - model.delay[i];
      if (age >= FLIGHT) {
        lock[i] = clamp((age - FLIGHT) / 0.35, 0.01, 1);
      } else if (age <= 0) {
        lock[i] = -1;
      } else {
        lock[i] = 0;
        const row = i % rows;
        if (Number.isNaN(fromX[i])) { fromX[i] = threshold(row); fromY[i] = rowY(row); }
        const t = age / FLIGHT;
        const e = 1 - (1 - t) ** 3;
        sx = fromX[i] + (sx - fromX[i]) * e;
        sY = fromY[i] + (sY - fromY[i]) * e;
      }
      px[i] = sx;
      py[i] = sY;
    }
  }

  /* Which way each face points, and how much light it gets. */
  function lightFaces() {
    for (const f of model.faces) {
      const list = f.i;
      const a = list[0], b = list[1], c = list[2];
      const d = list.length > 3 ? list[3] : a;
      const ux = vx[c] - vx[a], uy = vy[c] - vy[a], uz = vz[c] - vz[a];
      const wx = vx[d] - vx[b], wy = vy[d] - vy[b], wz = vz[d] - vz[b];
      let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      const len = Math.hypot(nx, ny, nz) || 1;
      f.front = nz * (CAMERA - vz[a]) - nx * vx[a] - ny * vy[a] > 0;
      const side = f.front ? 1 / len : -1 / len;
      nx *= side; ny *= side; nz *= side;
      const lit = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
      f.shade = Math.round(clamp(0.14 + lit * 0.86) * (STEPS - 1));
    }
  }

  function drawSolid() {
    faceList.length = 0;
    for (const f of model.faces) {
      if (model.cull && !f.front) continue;
      let alpha = 1;
      let depth = 0;
      for (let k = 0; k < f.i.length; k++) {
        alpha = Math.min(alpha, lock[f.i[k]]);
        depth += vz[f.i[k]];
      }
      if (alpha <= 0) continue;
      f.depth = depth / f.i.length + (above ? f.lift : -f.lift);
      f.alpha = alpha;
      faceList.push(f);
    }
    faceList.sort((a, b) => a.depth - b.depth);
    const edge = model.faces.length > 700 ? 1 : 3;
    ctx.lineWidth = 1;
    ctx.lineJoin = 'round';
    for (const f of faceList) {
      const list = f.i;
      ctx.globalAlpha = f.alpha;
      ctx.beginPath();
      ctx.moveTo(px[list[0]], py[list[0]]);
      for (let k = 1; k < list.length; k++) ctx.lineTo(px[list[k]], py[list[k]]);
      ctx.closePath();
      ctx.fillStyle = ramp[f.shade];
      ctx.fill();
      ctx.strokeStyle = ramp[Math.min(STEPS - 1, f.shade + edge)];
      ctx.stroke();
      if (jitter && list.length === 4) drawAffineSeams(f);
    }
  }

  /* A quad split into two triangles bends its texture at the diagonal when
     mapping is affine. These panel lines show that bend. */
  function drawAffineSeams(f) {
    const [a, b, c, d] = f.i;
    const mx = (i, j) => (px[i] + px[j]) / 2;
    const my = (i, j) => (py[i] + py[j]) / 2;
    ctx.strokeStyle = ramp[Math.max(0, f.shade - 5)];
    ctx.beginPath();
    ctx.moveTo(mx(a, b), my(a, b));
    ctx.lineTo(mx(a, c), my(a, c));
    ctx.lineTo(mx(d, c), my(d, c));
    ctx.stroke();
  }

  function drawWire() {
    const { edges: e, sides, faces, cull } = model;
    for (let i = 0; i < level.length; i++) {
      const a = e[i * 2], b = e[i * 2 + 1];
      let near = clamp(0.66 + (vz[a] + vz[b]) * 0.2, 0.3, 1);
      /* Edges on the far side are drawn faintly, so the shape stays readable. */
      if (cull && !faces[sides[i * 2]].front && !faces[sides[i * 2 + 1]].front) near *= 0.3;
      level[i] = Math.ceil(clamp(Math.min(lock[a], lock[b])) * near * 6);
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = colour.ink;
    for (let l = 1; l <= 6; l++) {
      ctx.globalAlpha = l / 6;
      ctx.beginPath();
      for (let i = 0; i < level.length; i++) {
        if (level[i] !== l) continue;
        const a = e[i * 2], b = e[i * 2 + 1];
        ctx.moveTo(px[a], py[a]);
        ctx.lineTo(px[b], py[b]);
      }
      ctx.stroke();
    }
  }

  function drawEdgeDots() {
    const e = model.edges;
    const dots = e.length > 2400 ? 1 : 3;
    ctx.fillStyle = colour.ink;
    for (let i = 0; i < e.length; i += 2) {
      const a = e[i], b = e[i + 1];
      const alpha = Math.min(lock[a], lock[b]);
      if (alpha <= 0) continue;
      ctx.globalAlpha = alpha * clamp(0.55 + (vz[a] + vz[b]) * 0.24, 0.15, 0.9);
      for (let d = 1; d <= dots; d++) {
        const t = d / (dots + 1);
        ctx.fillRect(px[a] + (px[b] - px[a]) * t - 0.75, py[a] + (py[b] - py[a]) * t - 0.75, 1.5, 1.5);
      }
    }
  }

  function drawVertices() {
    const base = model.dot + (display === 'points' ? 0.5 : 0);
    const bytes = model.bytes;
    ctx.fillStyle = colour.accent;
    for (let i = 0; i < model.n; i++) {
      if (lock[i] < 0) continue;
      const flying = lock[i] === 0;
      if (flying) {
        const t = (buildT - model.delay[i]) / FLIGHT;
        drawByte(bytes[(i * 6) % bytes.length], 1, px[i] + 10, py[i], 1 - t / 0.4);
      } else if (display === 'solid' && hit[i] <= 0) {
        continue;
      }
      const size = (flying ? 3 : base) + hit[i] * 3;
      ctx.globalAlpha = flying || hit[i] > 0 ? 1 : clamp(0.6 + vz[i] * 0.4, 0.2, 1);
      ctx.fillRect(px[i] - size / 2, py[i] - size / 2, size, size);
    }
  }

  function drawParticles() {
    for (const p of particles) {
      const e = p.age * p.age * (3 - 2 * p.age);
      const x = p.x + (px[p.v] - p.x) * e;
      const y = p.y + (py[p.v] - p.y) * e;
      drawByte(p.byte, 1, x + 4, y, 1 - p.age / 0.35);
      ctx.globalAlpha = clamp(p.age / 0.25);
      ctx.fillStyle = colour.accent;
      ctx.fillRect(x - 1.25, y - 1.25, 2.5, 2.5);
    }
  }

  function draw(moving) {
    if (!w || !atlas) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    drawBytes(moving);
    project();
    if (display !== 'points') lightFaces();
    if (display === 'solid') drawSolid();
    else if (display === 'wire') drawWire();
    else drawEdgeDots();
    drawVertices();
    drawParticles();
    ctx.globalAlpha = 1;
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = prev ? Math.min(0.05, (now - prev) / 1000) : 1 / 60;
    prev = now;
    step(dt);
    draw(true);
  }

  function sync() {
    const run = onScreen && !document.hidden && !paused;
    if (run && !raf) {
      prev = 0;
      raf = requestAnimationFrame(frame);
    } else if (!run && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }

  const refresh = () => { if (!raf) draw(false); };

  function resize() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (!width || (width === w && height === h && ratio === dpr && atlas)) return;
    const newRatio = ratio !== dpr || !atlas;
    w = width; h = height; dpr = ratio;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    rows = Math.max(1, Math.min(40, Math.floor(h / ROW)));
    rowTop = (h - rows * ROW) / 2;
    lead.length = 0;
    if (newRatio) buildAtlas();
    draw(false);
  }

  /* Controls */
  const buttons = (attr) => [...strip.querySelectorAll(`[data-${attr}]`)];
  const press = (list, active) => list.forEach((b) => b.setAttribute('aria-pressed', String(b === active)));
  const pauseButton = buttons('pause')[0];

  function setPaused(value, finished = false) {
    paused = value;
    pauseButton.setAttribute('aria-pressed', String(paused));
    if (finished) {
      buildT = FINISHED;
      firstBuild = false;
      particles.length = 0;
      hit.fill(0);
    }
    sync();
    refresh();
  }

  function choose(button) {
    press(buttons('model'), button);
    setModel(button.dataset.model);
    refresh();
  }

  $('model-group').addEventListener('click', (event) => {
    const button = event.target.closest('[data-model]');
    if (button) choose(button);
  });
  buttons('display').forEach((b) => b.addEventListener('click', () => {
    press(buttons('display'), b);
    display = b.dataset.display;
    refresh();
  }));
  buttons('jitter')[0].addEventListener('click', (event) => {
    jitter = !jitter;
    event.currentTarget.setAttribute('aria-pressed', String(jitter));
    refresh();
  });
  pauseButton.addEventListener('click', () => setPaused(!paused));

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp };
    velocity = 0;
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    const dt = Math.max(1, event.timeStamp - drag.at) / 1000;
    yaw += dx * 0.01;
    if (event.pointerType === 'mouse') pitch = clamp(pitch + dy * 0.006, -0.5, 0.95);
    velocity = clamp((dx * 0.01) / dt, -5, 5);
    drag.x = event.clientX;
    drag.y = event.clientY;
    drag.at = event.timeStamp;
    refresh();
  });
  const release = (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    if (event.timeStamp - drag.at > 80) velocity = 0;
    drag = null;
    canvas.classList.remove('dragging');
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    yaw += event.key === 'ArrowRight' ? 0.15 : -0.15;
    refresh();
  });

  /* The visitor's own model */
  const picker = $('model-file');
  const status = $('model-status');
  let fileButton = null;
  let jobs = 0;

  const say = (text, isError = false) => {
    status.classList.toggle('is-error', isError);
    status.textContent = text;
  };
  const shorten = (name) => {
    const letters = [...String(name).replace(/\p{C}/gu, '')];
    if (!letters.length) return 'Your model';
    return letters.length > 20 ? `${letters.slice(0, 11).join('')}…${letters.slice(-8).join('')}` : letters.join('');
  };

  async function openFile(file) {
    const job = ++jobs;
    const label = shorten(file.name);
    say(`Reading ${label}.`);
    try {
      const { model: opened, source, shown, simplified, broken } = await importModel(file, () => job === jobs);
      if (job !== jobs) return;
      models.custom = opened;
      if (!fileButton) {
        fileButton = el('button', { type: 'button', class: 'file-model', 'data-model': 'custom', 'aria-pressed': 'false' });
        $('model-group').append(fileButton);
      }
      fileButton.textContent = label;
      fileButton.title = file.name;
      choose(fileButton);
      const count = (n) => n.toLocaleString('en');
      const size = simplified
        ? `Simplified from ${count(source)} triangles to ${count(shown)}.`
        : `${count(shown)} ${shown === 1 ? 'triangle' : 'triangles'}.`;
      const skipped = broken ? ` Skipped ${count(broken)} broken ${broken === 1 ? 'triangle' : 'triangles'}.` : '';
      say(`Loaded ${label}. ${size}${skipped}`);
    } catch (error) {
      if (job === jobs) say(error instanceof Problem ? error.message : SAY.unknown, true);
    }
  }

  $('open-model').addEventListener('click', () => picker.click());
  picker.addEventListener('change', () => {
    const file = picker.files[0];
    if (file) openFile(file);
    picker.value = '';
  });

  /* Dropped files never navigate away, and only the strip accepts them. */
  const hasFiles = (event) => Boolean(event.dataTransfer) && Array.from(event.dataTransfer.types).includes('Files');
  let dropTimer = 0;
  const showDrop = (on) => {
    clearTimeout(dropTimer);
    strip.classList.toggle('dropping', on);
    /* dragover repeats while files are held here, so silence means they left. */
    if (on) dropTimer = setTimeout(() => showDrop(false), 500);
  };
  const overPage = (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    const inside = strip.contains(event.target);
    event.dataTransfer.dropEffect = inside ? 'copy' : 'none';
    showDrop(inside);
  };
  window.addEventListener('dragenter', overPage);
  window.addEventListener('dragover', overPage);
  window.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    showDrop(false);
    if (!strip.contains(event.target)) return;
    const files = Array.from(event.dataTransfer.files);
    const file = files.find((item) => /\.(obj|glb)$/i.test(item.name)) || files[0];
    if (file) openFile(file);
    else say(SAY.read, true);
  });

  /* Start */
  readColours();
  setModel('fighter');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (reduced.matches) setPaused(true, true);
  reduced.addEventListener('change', () => setPaused(reduced.matches, reduced.matches));

  resize();
  new ResizeObserver(resize).observe(canvas);
  window.addEventListener('resize', resize);
  new IntersectionObserver((entries) => {
    onScreen = entries[entries.length - 1].isIntersecting;
    sync();
  }).observe(canvas);
  document.addEventListener('visibilitychange', sync);

  document.fonts?.load('400 12px "JetBrains Mono"').then(() => {
    if (atlas) buildAtlas();
    refresh();
  }).catch(() => {});

  return {
    recolor() {
      readColours();
      if (atlas) buildAtlas();
      refresh();
    },
  };
}

/* Theme -------------------------------------------------------------------- */

function initTheme(onChange) {
  const button = $('theme-toggle');
  const show = () => button.setAttribute('aria-pressed', String(root.dataset.theme === 'light'));
  show();
  button.addEventListener('click', () => {
    const next = root.dataset.theme === 'light' ? 'dark' : 'light';
    root.dataset.theme = next;
    try { localStorage.setItem('theme', next); } catch { /* storage may be blocked */ }
    document.querySelector('meta[name="theme-color"]').content = next === 'light' ? '#f6f2ec' : '#14110f';
    show();
    onChange();
  });
}

/* Project pieces ------------------------------------------------------------ */

const NAV_LABEL = { recomp: 'Recomps', blender: 'Blender', unreal: 'Unreal', tool: 'Tools' };
const TYPE_TEXT = {
  recomp: 'Console and other older games rebuilt as native programs, plus the toolkits that do the translating.',
  blender: 'Importers that bring models, maps and animation from game files into Blender, plus general add-ons.',
  unreal: 'Plugins that add effects, importers and editor tools to Unreal Engine.',
  tool: 'Editors, scripts and small programs for modding that work on their own.',
};
const CARD_RATIO = 16 / 9;

function starIcon() {
  return svg('svg', { viewBox: '0 0 16 16', width: 13, height: 13, 'aria-hidden': 'true' },
    svg('path', { fill: 'currentColor', d: 'M8 1.2l2.1 4.4 4.8.6-3.5 3.3.9 4.8L8 11.9l-4.3 2.4.9-4.8L1.1 6.2l4.8-.6z' }));
}

const tagList = (project) =>
  el('ul', { class: 'tags', role: 'list', 'aria-label': 'Tags' }, ...(project.tags || []).map((tag) => el('li', {}, tag)));

function forkLine(project) {
  if (!project.forkOf) return null;
  return el('p', { class: 'fork' }, 'Fork of ', el('a', { href: safeUrl(project.forkOf.url), rel: 'noopener' }, project.forkOf.name));
}

function actions(project, unitName, button) {
  const about = () => el('span', { class: 'vh' }, `: ${project.title}, ${unitName}`);
  const cls = button ? 'btn ' : '';
  return el('div', { class: 'actions' },
    el('a', { class: `${cls}view`, href: safeUrl(project.url), rel: 'noopener' }, el('span', {}, 'View on GitHub', about())),
    project.release && el('a', { class: `${cls}download`, href: safeUrl(project.release.url), rel: 'noopener' },
      'Download', el('span', { class: 'tag-value' }, project.release.tag), about()));
}

/* Fill the frame only when that crops little. Otherwise show the whole image. */
function setImage(img, data, ratio) {
  const own = data.w / data.h;
  const loss = 1 - Math.min(own / ratio, ratio / own);
  img.classList.toggle('fill', loss <= 0.18);
  img.width = data.w;
  img.height = data.h;
  img.alt = data.alt || '';
  img.src = data.src;
}

function picture(data, ratio, fallback) {
  const img = el('img', { loading: 'lazy', decoding: 'async' });
  setImage(img, data, ratio);
  img.addEventListener('error', () => img.replaceWith(fallback()), { once: true });
  return img;
}

/* An uncropped banner leaves space above and below. A second copy of the same
   file fills it, so there is no extra download. */
function setBackdrop(back, main, data) {
  const wide = !main.classList.contains('fill') && data.w / data.h > CARD_RATIO;
  back.hidden = !wide;
  if (!wide) return;
  back.width = data.w;
  back.height = data.h;
  back.src = data.src;
}

function initials(title) {
  const skip = new Set(['of', 'the', 'and', 'for', 'a']);
  const parts = title.split(/[^\p{L}\p{N}]+/u).filter((word) => word && !skip.has(word.toLowerCase()));
  if (parts.length > 1) return parts.map((word) => word[0].toUpperCase()).join('').slice(0, 4);
  const word = parts[0] || '?';
  const capitals = word.replace(/[^\p{Lu}\p{N}]/gu, '');
  return capitals.length > 1 ? capitals.slice(0, 4) : word[0].toUpperCase() + word.slice(1, 2);
}

const tile = (project) => el('div', { class: 'tile', 'aria-hidden': 'true' }, initials(project.title));

/* Typographic covers: the title set as large as the frame allows, over facets.
   Sizes are a share of the frame width, so one fit holds at every card width. */
const TRACKING = 0.04; /* letter-spacing of .cover-title span, in em */
const COVER_PAD = 5.5; /* side padding of .cover-title, in cqw */
const COVER_SPARE = 2; /* extra room kept on the right, in cqw */
const measure = document.createElement('canvas').getContext('2d');

/* Width of a line in em. The gap before the first letter counts twice, so the
   space seen on the right is never smaller than the space seen on the left. */
function lineEm(text) {
  if (!measure) return text.length * 0.65;
  measure.font = '800 100px "Hanken Grotesk", system-ui, sans-serif';
  const box = measure.measureText(text);
  const bearing = Math.max(0, -box.actualBoundingBoxLeft || 0);
  const right = Math.max(box.width, box.actualBoundingBoxRight || 0);
  return Math.max(0.5, (right + bearing) / 100 - (text.length - 1) * TRACKING);
}

function lockup(title) {
  let list = title.split(/\s+/).filter(Boolean);
  if (list.length > 9) list = [...list.slice(0, 8), list.slice(8).join(' ')];
  let best = null;
  for (let mask = 0; mask < 1 << (list.length - 1); mask++) {
    const lines = [list[0]];
    for (let i = 1; i < list.length; i++) {
      if (mask & (1 << (i - 1))) lines.push(list[i]);
      else lines[lines.length - 1] += ` ${list[i]}`;
    }
    const widths = lines.map(lineEm);
    let sizes = widths.map((width) => (100 - 2 * COVER_PAD - COVER_SPARE) / width);
    const tall = sizes.reduce((sum, size) => sum + size * 0.86, 0);
    if (tall > 45) sizes = sizes.map((size) => (size * 45) / tall);
    const area = sizes.reduce((sum, size, i) => sum + size * size * widths[i], 0);
    if (!best || area > best.area) best = { area, lines, sizes };
  }
  return best;
}

const covers = [];

function fillCover({ node, title }) {
  const { lines, sizes } = lockup(title);
  node.replaceChildren(...lines.map((line, i) => {
    const span = el('span', {}, line);
    span.style.fontSize = `${sizes[i].toFixed(2)}cqw`;
    return span;
  }));
}

function cover(project) {
  const random = seeded(project.title);
  const cols = 6;
  const rowsN = 4;
  const point = [];
  for (let y = 0; y <= rowsN; y++) {
    for (let x = 0; x <= cols; x++) {
      const inX = x > 0 && x < cols ? (random() - 0.5) * 20 : 0;
      const inY = y > 0 && y < rowsN ? (random() - 0.5) * 17 : 0;
      point.push([(x * 160) / cols + inX, (y * 100) / rowsN + inY]);
    }
  }
  const art = svg('svg', { viewBox: '0 0 160 100', preserveAspectRatio: 'xMidYMid slice' });
  const triangle = (...ids) => art.append(svg('polygon', {
    points: ids.map((i) => point[i].map((n) => n.toFixed(1)).join(',')).join(' '),
    fill: 'currentColor',
    'fill-opacity': (random() ** 2 * 0.17).toFixed(3),
    stroke: 'currentColor',
    'stroke-opacity': 0.13,
    'stroke-width': 0.3,
  }));
  for (let y = 0; y < rowsN; y++) {
    for (let x = 0; x < cols; x++) {
      const a = y * (cols + 1) + x;
      const [b, c, d] = [a + 1, a + cols + 2, a + cols + 1];
      if (random() > 0.5) { triangle(a, b, c); triangle(a, c, d); } else { triangle(a, b, d); triangle(b, c, d); }
    }
  }
  const entry = { node: el('div', { class: 'cover-title' }), title: project.title };
  fillCover(entry);
  covers.push(entry);
  return el('div', { class: 'cover', 'aria-hidden': 'true' }, art, entry.node);
}

function card(project, unitName) {
  const images = project.images || [];
  const several = images.length > 1;
  const frame = el('div', { class: 'frame' });
  let main = null;
  let back = null;
  if (images.length) {
    main = picture(images[0], CARD_RATIO, () => cover(project));
    back = el('img', { class: 'backdrop', alt: '', 'aria-hidden': 'true', loading: 'lazy', decoding: 'async' });
    setBackdrop(back, main, images[0]);
    frame.append(back, main);
  } else {
    frame.append(cover(project));
  }

  let thumbs = null;
  if (several) {
    thumbs = el('div', { class: 'thumbs', role: 'group', 'aria-label': `Images of ${project.title}` });
    images.forEach((image, i) => {
      const button = el('button', {
        type: 'button',
        'aria-pressed': String(i === 0),
        'aria-label': `Show image ${i + 1} of ${images.length}: ${image.alt}`,
      }, el('img', { src: image.src, alt: '', width: image.w, height: image.h, loading: 'lazy', decoding: 'async' }));
      button.addEventListener('click', () => {
        setImage(main, image, CARD_RATIO);
        setBackdrop(back, main, image);
        for (const other of thumbs.children) other.setAttribute('aria-pressed', String(other === button));
      });
      thumbs.append(button);
    });
  }

  return el('article', { class: several ? 'card' : 'card solo', 'data-type': project.type },
    frame,
    thumbs,
    el('div', { class: 'card-body' },
      el('p', { class: 'kind' }, el('span', { class: 'dot', 'aria-hidden': 'true' }), unitName),
      el('h3', {}, project.title),
      el('p', { class: 'subtitle' }, project.subtitle),
      el('p', { class: 'blurb' }, project.blurb),
      tagList(project),
      forkLine(project),
      actions(project, unitName, true)));
}

function row(project, unitName) {
  const image = (project.images || [])[0];
  const note = el('p', { class: 'note', hidden: true });
  const node = el('li', { class: 'row', 'data-type': project.type },
    el('div', { class: 'frame' }, image ? picture(image, 1.6, () => tile(project)) : tile(project)),
    el('div', {},
      el('h4', {}, project.title),
      el('p', { class: 'subtitle' }, project.subtitle),
      forkLine(project),
      note),
    tagList(project),
    el('div', { class: 'foot' },
      el('div', { class: 'meta' },
        el('span', {}, el('span', { class: 'vh' }, 'Last updated '), el('time', { datetime: project.updated }, month(project.updated))),
        project.stars > 0 && el('span', { class: 'stars' }, starIcon(), String(project.stars), el('span', { class: 'vh' }, project.stars === 1 ? ' star' : ' stars'))),
      actions(project, unitName, false)));
  return { node, note };
}

/* Search -------------------------------------------------------------------- */

const wordsOf = (text) =>
  text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/* Index names as written, split at capitals, and with separators removed. */
function searchable(...texts) {
  const out = [];
  for (const text of texts) {
    out.push(...wordsOf(text), ...wordsOf(text.replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2')));
  }
  return ` ${out.join(' ')} ${wordsOf(texts[0]).join('')}`;
}

const ALIAS = { ps1: 'playstation', psx: 'playstation', psone: 'playstation', megadrive: 'genesis', x360: '360', mac: 'macos', m1: 'silicon' };

/* Short terms match the start of a word, so "mag" does not find "images". */
const contains = (hay, term) => hay.includes(term.length < 4 ? ` ${term}` : term);
const matches = (hay, term) => contains(hay, term) || Boolean(ALIAS[term] && contains(hay, ALIAS[term]));

const byName = (a, b) => a.title.localeCompare(b.title, 'en', { numeric: true, sensitivity: 'base' });
const SORT = {
  updated: (a, b) => String(b.updated).localeCompare(String(a.updated)) || b.stars - a.stars || byName(a, b),
  stars: (a, b) => b.stars - a.stars || String(b.updated).localeCompare(String(a.updated)) || byName(a, b),
  name: byName,
};

/* Page ---------------------------------------------------------------------- */

function render(data) {
  const projects = data.projects;
  const types = [...data.types];
  const known = new Set(types.map((type) => type.id));
  if (projects.some((project) => !known.has(project.type))) {
    types.push({ id: 'other', label: 'Other projects', unit: 'Project' });
  }
  const typeOf = (project) => (known.has(project.type) ? project.type : 'other');
  const unitOf = Object.fromEntries(types.map((type) => [type.id, type.unit]));

  /* Hero counts */
  const released = projects.filter((project) => project.release).length;
  const latest = projects.reduce((max, project) => (project.updated > max ? project.updated : max), '');
  $('hero-counts').textContent =
    `${plural(projects.length, 'public project')}, ${released} with a release to download, last updated ${month(latest)}.`;

  /* Header links */
  $('type-nav').append(...types.map((type) => el('a', { href: `#type-${type.id}` }, NAV_LABEL[type.id] || type.label)));

  /* Selected work */
  const featured = projects.filter((project) => project.featured != null).sort((a, b) => a.featured - b.featured);
  $('work-list').append(...featured.map((project) => card(project, unitOf[typeOf(project)])));
  if (!featured.length) $('work').hidden = true;

  /* Groups */
  const groups = types.map((type) => {
    const items = projects.filter((project) => typeOf(project) === type.id).map((project) => ({
      ...project,
      ...row(project, type.unit),
      hay: searchable(project.title, project.id, project.subtitle, project.blurb, ...(project.tags || [])) + ` ${wordsOf(project.id).join('')}`,
      seen: searchable(project.title, project.subtitle, ...(project.tags || [])),
      blurbHay: searchable(project.blurb),
    }));
    const count = el('p', { class: 'count' });
    const list = el('ul', { role: 'list' });
    const section = el('section', { class: 'group', id: `type-${type.id}`, 'data-type': type.id, 'aria-labelledby': `head-${type.id}` },
      el('div', { class: 'group-head' },
        el('h3', { id: `head-${type.id}` }, el('span', { class: 'dot', 'aria-hidden': 'true' }), type.label),
        count,
        TYPE_TEXT[type.id] && el('p', { class: 'desc' }, TYPE_TEXT[type.id])),
      list);
    return { type, items, count, list, section };
  });
  $('groups').append(...groups.map((group) => group.section));

  /* Filter chips */
  const chips = [{ id: '', label: 'All' }, ...types].map((type) => {
    const number = el('span', { class: 'n' });
    const button = el('button', { type: 'button', class: 'chip', 'data-type': type.id || null },
      type.id && el('span', { class: 'dot', 'aria-hidden': 'true' }), type.label, number);
    button.addEventListener('click', () => {
      state.type = type.id;
      writeUrl(true);
      update();
    });
    return { id: type.id, button, number };
  });
  $('chips').append(...chips.map((chip) => chip.button));

  /* State, kept in the query string */
  const input = $('q');
  const select = $('sort');
  let state = readUrl();

  function readUrl() {
    const query = new URLSearchParams(location.search);
    const type = query.get('type') || '';
    const sort = query.get('sort') || '';
    return {
      q: query.get('q') || '',
      type: types.some((item) => item.id === type) ? type : '',
      sort: Object.hasOwn(SORT, sort) ? sort : 'updated',
    };
  }

  function writeUrl(push) {
    const url = new URL(location.href);
    const put = (key, value) => (value ? url.searchParams.set(key, value) : url.searchParams.delete(key));
    put('q', state.q.trim());
    put('type', state.type);
    put('sort', state.sort === 'updated' ? '' : state.sort);
    if (url.href !== location.href) history[push ? 'pushState' : 'replaceState'](null, '', url);
  }

  function explain(item, terms) {
    const unseen = terms.filter((term) => !matches(item.seen, term));
    item.note.hidden = !unseen.length;
    if (unseen.length) {
      item.note.textContent = unseen.some((term) => matches(item.blurbHay, term)) ? item.blurb : `Repository: ${item.id}`;
    }
  }

  function update() {
    if (input.value !== state.q) input.value = state.q;
    select.value = state.sort;
    const terms = wordsOf(state.q);
    const found = { '': 0 };
    let shown = 0;

    for (const group of groups) {
      const visible = !state.type || state.type === group.type.id;
      group.items.sort(SORT[state.sort]);
      let hits = 0;
      for (const item of group.items) {
        const hit = terms.every((term) => matches(item.hay, term));
        item.node.hidden = !hit;
        if (hit) { hits++; explain(item, terms); }
      }
      group.list.append(...group.items.map((item) => item.node));
      group.section.hidden = !visible || hits === 0;
      group.count.textContent = hits === group.items.length
        ? plural(hits, 'project')
        : `${hits} of ${plural(group.items.length, 'project')}`;
      found[group.type.id] = hits;
      found[''] += hits;
      if (visible) shown += hits;
    }

    for (const chip of chips) {
      chip.button.setAttribute('aria-pressed', String(chip.id === state.type));
      chip.number.textContent = found[chip.id];
    }

    const text = state.q.trim();
    const about = text ? ` for "${text}"` : '';
    $('result-status').textContent = shown === projects.length
      ? plural(shown, 'project')
      : `${shown} of ${plural(projects.length, 'project')}${about}`;
    $('empty').hidden = shown > 0;
    $('empty').querySelector('.empty-title').textContent = `No projects match${text ? ` "${text}"` : ''}.`;
    $('reset').hidden = shown === 0 || (!text && !state.type);
  }

  function reset() {
    state = { ...state, q: '', type: '' };
    writeUrl(true);
    update();
  }

  input.addEventListener('input', () => {
    state.q = input.value;
    writeUrl(false);
    update();
  });
  select.addEventListener('change', () => {
    state.sort = select.value;
    writeUrl(true);
    update();
  });
  $('controls').addEventListener('submit', (event) => event.preventDefault());
  for (const id of ['reset', 'empty-reset']) {
    $(id).addEventListener('click', () => {
      reset();
      input.focus();
    });
  }
  window.addEventListener('popstate', () => {
    state = readUrl();
    update();
  });
  /* A header link to a filtered-out group clears the filter first. */
  $('type-nav').addEventListener('click', (event) => {
    const link = event.target.closest('a');
    const target = link && document.getElementById(link.hash.slice(1));
    if (target?.hidden) reset();
  });

  update();
  root.classList.add('loaded');

  /* Covers are fitted again whenever a web font arrives. */
  const refit = () => covers.forEach(fillCover);
  document.fonts?.load('800 100px "Hanken Grotesk"').then(refit).catch(() => {});
  document.fonts?.addEventListener?.('loadingdone', refit);

  /* The sections did not exist when the browser looked for the hash. */
  let target = null;
  if (location.hash.length > 1) target = document.getElementById(location.hash.slice(1));
  else if (state.q || state.type) target = $('projects');
  target?.scrollIntoView({ behavior: 'instant', block: 'start' });
}

async function load() {
  try {
    const response = await fetch('data/projects.json');
    if (!response.ok) throw new Error(`projects.json returned ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data.projects) || !Array.isArray(data.types)) throw new Error('projects.json has an unexpected shape');
    render(data);
  } catch (error) {
    console.error(error);
    root.classList.remove('loaded');
    root.classList.add('failed');
  }
}

let hero = { recolor() {} };
initTheme(() => hero.recolor());
load();
try {
  hero = createHero($('strip'));
} catch (error) {
  console.error(error);
  $('strip').hidden = true;
}
