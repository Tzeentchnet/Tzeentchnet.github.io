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

/* Hero models: generic shapes, x right, y up, z forward -------------------- */

const mean = (pts) => [0, 1, 2].map((a) => pts.reduce((sum, p) => sum + p[a], 0) / pts.length);

function part(m, pts, faces, opt = {}) {
  const base = m.v.length;
  const centre = mean(pts);
  for (const p of pts) m.v.push({ p, spin: Boolean(opt.spin) });
  for (const f of faces) {
    const [a, b, c] = [pts[f[0]], pts[f[1]], pts[f[2]]];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const mid = mean(f.map((i) => pts[i]));
    const out = opt.out || [mid[0] - centre[0], mid[1] - centre[1], mid[2] - centre[2]];
    const facing = n[0] * out[0] + n[1] * out[1] + n[2] * out[2];
    const order = facing < 0 ? [...f].reverse() : f;
    m.f.push({ i: order.map((i) => i + base), two: Boolean(opt.two), bias: opt.bias || 0, depth: 0, shade: 0, alpha: 1 });
  }
}

function loft(m, rings, opt) {
  const n = rings[0].length;
  const faces = [];
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      faces.push([r * n + i, r * n + j, (r + 1) * n + j, (r + 1) * n + i]);
    }
  }
  const last = (rings.length - 1) * n;
  faces.push(Array.from({ length: n }, (_, i) => i));
  faces.push(Array.from({ length: n }, (_, i) => last + i));
  part(m, rings.flat(), faces, opt);
}

const ring = (n, z, r, y = 0, x = 0) =>
  Array.from({ length: n }, (_, i) => {
    const a = ((i + 0.5) / n) * TAU;
    return [x + Math.cos(a) * r, y + Math.sin(a) * r, z];
  });

const rect = (z, x, y, hw, hh) => [[x - hw, y - hh, z], [x + hw, y - hh, z], [x + hw, y + hh, z], [x - hw, y + hh, z]];

const box = (m, x, y, z, hx, hy, hz) => loft(m, [rect(z - hz, x, y, hx, hy), rect(z + hz, x, y, hx, hy)]);

/* A tapered bar between two [y, z] points at a fixed x. */
function limb(m, a, b, x, hw, d1, d2) {
  const dy = b[0] - a[0];
  const dz = b[1] - a[1];
  const len = Math.hypot(dy, dz);
  const py = -dz / len;
  const pz = dy / len;
  const end = ([y, z], d) => [
    [x - hw, y - py * d, z - pz * d], [x + hw, y - py * d, z - pz * d],
    [x + hw, y + py * d, z + pz * d], [x - hw, y + py * d, z + pz * d],
  ];
  loft(m, [end(a, d1), end(b, d2)]);
}

function fighter() {
  const m = { v: [], f: [] };
  const wing = (x, y, front, back, th) => {
    const mid = front + (back - front) * 0.35;
    return [[x, y, front], [x, y + th, mid], [x, y, back], [x, y - th, mid]];
  };
  const fin = (y, front, back, th) => {
    const mid = (front + back) / 2;
    return [[0, y, front], [th, y, mid], [0, y, back], [-th, y, mid]];
  };
  loft(m, [ring(8, 1.2, 0.03), ring(8, 1.08, 0.1), ring(8, 0.98, 0.2), ring(8, 0.4, 0.24), ring(8, -0.3, 0.19, 0.01), ring(8, -1.1, 0.05, 0.05)]);
  for (const s of [-1, 1]) {
    loft(m, [wing(s * 0.16, -0.1, 0.52, -0.14, 0.05), wing(s * 0.8, -0.04, 0.42, -0.08, 0.035), wing(s * 1.3, 0.02, 0.22, -0.02, 0.012)]);
    loft(m, [wing(s * 0.05, 0.05, -0.78, -1.1, 0.025), wing(s * 0.5, 0.06, -0.9, -1.08, 0.01)]);
  }
  loft(m, [fin(0.05, -0.72, -1.12, 0.03), fin(0.3, -0.85, -1.14, 0.02), fin(0.45, -0.98, -1.12, 0.01)]);
  loft(m, [rect(0.24, 0, 0.2, 0.1, 0.02), rect(0.08, 0, 0.26, 0.09, 0.1), rect(-0.15, 0, 0.25, 0.08, 0.09), rect(-0.4, 0, 0.17, 0.04, 0.03)]);
  for (let b = 0; b < 3; b++) {
    const a = (b / 3) * TAU + 0.4;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const at = (r, o) => [c * r - s * o, s * r + c * o, 1.09];
    part(m, [at(0.08, -0.03), at(0.5, -0.045), at(0.5, 0.045), at(0.08, 0.03)], [[0, 1, 2, 3]], { two: true, spin: true });
  }
  return m;
}

function walker() {
  const m = { v: [], f: [] };
  loft(m, [rect(-0.42, 0, 0.47, 0.26, 0.17), rect(-0.2, 0, 0.47, 0.4, 0.28), rect(0.18, 0, 0.45, 0.4, 0.28), rect(0.56, 0, 0.38, 0.2, 0.12)]);
  loft(m, [rect(0.1, 0, 0.76, 0.16, 0.03), rect(-0.05, 0, 0.8, 0.15, 0.08), rect(-0.3, 0, 0.78, 0.13, 0.06)]);
  box(m, 0, 0.1, 0, 0.24, 0.1, 0.17);
  for (const s of [-1, 1]) {
    const x = s * 0.33;
    limb(m, [0.12, -0.02], [-0.3, 0.27], x, 0.09, 0.13, 0.1);
    limb(m, [-0.26, 0.29], [-0.76, -0.12], x, 0.07, 0.1, 0.07);
    loft(m, [rect(-0.32, x, -0.85, 0.1, 0.05), rect(-0.08, x, -0.8, 0.13, 0.1), rect(0.26, x, -0.86, 0.15, 0.04)]);
    box(m, s * 0.46, 0.5, 0, 0.06, 0.07, 0.09);
    loft(m, [rect(-0.32, s * 0.62, 0.46, 0.09, 0.12), rect(0.24, s * 0.62, 0.46, 0.11, 0.14)]);
    for (const y of [0.4, 0.53]) loft(m, [ring(6, 0.24, 0.045, y, s * 0.62), ring(6, 0.78, 0.035, y, s * 0.62)]);
  }
  return m;
}

function tank() {
  const m = { v: [], f: [] };
  loft(m, [rect(-1.02, 0, 0.02, 0.43, 0.1), rect(-0.86, 0, 0.04, 0.43, 0.19), rect(0.5, 0, 0.04, 0.43, 0.19), rect(1.04, 0, -0.06, 0.43, 0.08)]);
  const side = [[-0.36, -0.78], [-0.36, 0.72], [-0.12, 1.06], [0.05, 1], [0.05, -1.05], [-0.12, -1.1]];
  for (const s of [-1, 1]) {
    loft(m, [side.map(([y, z]) => [s * 0.45, y, z]), side.map(([y, z]) => [s * 0.72, y, z])]);
    for (const z of [-0.6, -0.2, 0.2, 0.6]) {
      const wheel = ring(8, 0, 0.14).map(([a, b]) => [s * 0.725, b - 0.18, a + z]);
      part(m, wheel, [[0, 1, 2, 3, 4, 5, 6, 7]], { out: [s, 0, 0], bias: 0.35 });
    }
  }
  const plan = [[0.2, 0.52], [0.42, 0.2], [0.36, -0.46], [-0.36, -0.46], [-0.42, 0.2], [-0.2, 0.52]];
  const deck = (y, k) => plan.map(([x, z]) => [x * k, y, z * k]);
  loft(m, [deck(0.24, 0.94), deck(0.36, 1), deck(0.54, 0.74)]);
  const hatch = (y, r) => ring(6, 0, r).map(([a, b]) => [a - 0.12, y, b - 0.12]);
  loft(m, [hatch(0.54, 0.13), hatch(0.63, 0.1)], { bias: 0.1 });
  loft(m, [ring(6, 0.44, 0.065, 0.39), ring(6, 1.3, 0.045, 0.39)]);
  loft(m, [ring(6, 1.3, 0.075, 0.39), ring(6, 1.48, 0.075, 0.39)]);
  return m;
}

function finish(m, seed) {
  const n = m.v.length;
  const range = (axis) => {
    const values = m.v.map((v) => v.p[axis]);
    return [Math.min(...values), Math.max(...values)];
  };
  const [y0, y1] = range(1);
  const [z0, z1] = range(2);
  const oy = (y0 + y1) / 2;
  const oz = (z0 + z1) / 2;
  const pos = new Float32Array(n * 3);
  const raw = new Int16Array(n * 3);
  const spin = new Uint8Array(n);
  const delay = new Float32Array(n);
  const rand = seeded(seed);
  let radius = 0;
  let half = 0;
  m.v.forEach((v, i) => {
    const p = [v.p[0], v.p[1] - oy, v.p[2] - oz];
    pos.set(p, i * 3);
    raw.set(p.map((c) => Math.round(c * 4096)), i * 3);
    spin[i] = v.spin ? 1 : 0;
    delay[i] = 0.1 + 1.25 * ((z1 - v.p[2]) / (z1 - z0)) + rand() * 0.3;
    radius = Math.max(radius, Math.hypot(p[0], p[2]));
    half = Math.max(half, Math.abs(p[1]));
  });
  const seen = new Set();
  const edges = [];
  for (const f of m.f) {
    f.i.forEach((a, k) => {
      const b = f.i[(k + 1) % f.i.length];
      const key = Math.min(a, b) * 4096 + Math.max(a, b);
      if (!seen.has(key)) { seen.add(key); edges.push(a, b); }
    });
  }
  /* The hex on screen is this model's own vertex data as 16-bit integers. */
  return { n, pos, spin, spinY: -oy, delay, radius, half, faces: m.f, edges, bytes: new Uint8Array(raw.buffer) };
}

/* Hero canvas -------------------------------------------------------------- */

function createHero(strip) {
  const canvas = strip.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) { strip.hidden = true; return { recolor() {} }; }

  const models = { fighter: finish(fighter(), 'fighter'), walker: finish(walker(), 'walker'), tank: finish(tank(), 'tank') };
  const CELL = 27;
  const ROW = 20;
  const FLIGHT = 0.85;
  const SWEEP = 1.7;
  const FINISHED = 60;
  const CAMERA = 4.6;
  const STEPS = 28;
  const LIGHT = [-0.42, 0.7, 0.58];

  let w = 0, h = 0, dpr = 1;
  let atlas = null, aw = 0, ah = 0;
  let colour = {}, ramp = [];
  let model, px, py, vx, vy, vz, lock, fromX, fromY, hit, level;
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
    const k = (row * 97 + i) % data.length;
    return data[k < 0 ? k + data.length : k];
  };
  const rowY = (row) => rowTop + (row + 0.5) * ROW;

  function threshold(row) {
    const rest = w < 640 ? 0.36 : 0.5;
    const t = clamp(buildT / SWEEP);
    const dip = firstBuild ? 0.85 * (1 - t) ** 3 : 0.5 * Math.sin(Math.PI * t);
    return w * rest * (1 - dip) + Math.sin(time * 0.35) * w * 0.025 + Math.sin(row * 1.7 + time * 0.6) * 8;
  }

  function setModel(name) {
    model = models[name];
    const floats = () => new Float32Array(model.n);
    px = floats(); py = floats(); vx = floats(); vy = floats(); vz = floats();
    lock = floats(); fromX = floats().fill(NaN); fromY = floats(); hit = floats();
    level = new Uint8Array(model.edges.length / 2);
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

  function project() {
    let turn = yaw;
    let tilt = pitch;
    if (jitter) {
      turn = (Math.round((turn / TAU) * 256) / 256) * TAU;
      tilt = (Math.round((tilt / TAU) * 256) / 256) * TAU;
    }
    const cy = Math.cos(turn), sy = Math.sin(turn), cp = Math.cos(tilt), sp = Math.sin(tilt);
    const ca = Math.cos(time * 9), sa = Math.sin(time * 9);
    const centreX = w * (w < 640 ? 0.69 : 0.755);
    const centreY = h * 0.5;
    const scale = Math.min((h * 0.4) / (model.half * cp + model.radius * Math.abs(sp)), (w * (w < 640 ? 0.27 : 0.22)) / model.radius);
    const grid = 5;
    for (let i = 0; i < model.n; i++) {
      let x = model.pos[i * 3];
      let y = model.pos[i * 3 + 1];
      const z = model.pos[i * 3 + 2];
      if (model.spin[i]) {
        const oy = y - model.spinY;
        const ox = x;
        x = ox * ca - oy * sa;
        y = ox * sa + oy * ca + model.spinY;
      }
      const X = x * cy + z * sy;
      const Z = z * cy - x * sy;
      vx[i] = X;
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

  function drawSolid() {
    faceList.length = 0;
    for (const f of model.faces) {
      let alpha = 1;
      let depth = 0;
      for (const i of f.i) { alpha = Math.min(alpha, lock[i]); depth += vz[i]; }
      if (alpha <= 0) continue;
      const [a, b, c] = f.i;
      const ux = vx[b] - vx[a], uy = vy[b] - vy[a], uz = vz[b] - vz[a];
      const wx = vx[c] - vx[a], wy = vy[c] - vy[a], wz = vz[c] - vz[a];
      let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      if (nz * (CAMERA - vz[a]) - nx * vx[a] - ny * vy[a] <= 0) {
        if (!f.two) continue;
        nx = -nx; ny = -ny; nz = -nz;
      }
      const lit = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
      f.shade = Math.round(clamp(0.14 + lit * 0.86) * (STEPS - 1));
      f.depth = depth / f.i.length + f.bias;
      f.alpha = alpha;
      faceList.push(f);
    }
    faceList.sort((a, b) => a.depth - b.depth);
    ctx.lineWidth = 1;
    ctx.lineJoin = 'round';
    for (const f of faceList) {
      ctx.globalAlpha = f.alpha;
      ctx.beginPath();
      f.i.forEach((i, k) => (k ? ctx.lineTo(px[i], py[i]) : ctx.moveTo(px[i], py[i])));
      ctx.closePath();
      ctx.fillStyle = ramp[f.shade];
      ctx.fill();
      ctx.strokeStyle = ramp[Math.min(STEPS - 1, f.shade + 4)];
      ctx.stroke();
      if (jitter && f.i.length === 4) drawAffineSeams(f);
    }
  }

  /* A quad split into two triangles bends its texture at the diagonal when
     mapping is affine. These panel lines show that bend. */
  function drawAffineSeams(f) {
    const [a, b, c, d] = f.i;
    const mx = (i, j) => (px[i] + px[j]) / 2;
    const my = (i, j) => (py[i] + py[j]) / 2;
    ctx.strokeStyle = ramp[Math.max(0, f.shade - 6)];
    ctx.beginPath();
    ctx.moveTo(mx(a, b), my(a, b));
    ctx.lineTo(mx(a, c), my(a, c));
    ctx.lineTo(mx(d, c), my(d, c));
    ctx.moveTo(mx(a, d), my(a, d));
    ctx.lineTo(mx(a, c), my(a, c));
    ctx.lineTo(mx(b, c), my(b, c));
    ctx.stroke();
  }

  function drawWire() {
    const e = model.edges;
    for (let i = 0; i < level.length; i++) {
      const a = e[i * 2], b = e[i * 2 + 1];
      const near = clamp(0.62 + (vz[a] + vz[b]) * 0.22, 0.22, 1);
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
    ctx.fillStyle = colour.ink;
    for (let i = 0; i < e.length; i += 2) {
      const a = e[i], b = e[i + 1];
      const alpha = Math.min(lock[a], lock[b]);
      if (alpha <= 0) continue;
      ctx.globalAlpha = alpha * clamp(0.6 + (vz[a] + vz[b]) * 0.22, 0.2, 0.9);
      for (const t of [0.25, 0.5, 0.75]) {
        ctx.fillRect(px[a] + (px[b] - px[a]) * t - 0.75, py[a] + (py[b] - py[a]) * t - 0.75, 1.5, 1.5);
      }
    }
  }

  function drawVertices() {
    const base = display === 'points' ? 3 : 2.5;
    for (let i = 0; i < model.n; i++) {
      if (lock[i] < 0) continue;
      const flying = lock[i] === 0;
      if (flying) {
        const t = (buildT - model.delay[i]) / FLIGHT;
        drawByte(model.bytes[i * 6], 1, px[i] + 10, py[i], 1 - t / 0.4);
      } else if (display === 'solid' && hit[i] <= 0) {
        continue;
      }
      const size = (flying ? 3 : base) + hit[i] * 3;
      ctx.globalAlpha = flying || hit[i] > 0 ? 1 : clamp(0.65 + vz[i] * 0.35, 0.3, 1);
      ctx.fillStyle = colour.accent;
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

  buttons('model').forEach((b) => b.addEventListener('click', () => {
    press(buttons('model'), b);
    setModel(b.dataset.model);
    refresh();
  }));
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

function actions(project, unit, button) {
  const about = () => el('span', { class: 'vh' }, `: ${project.title}, ${unit}`);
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

function card(project, unit) {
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
      el('p', { class: 'kind' }, el('span', { class: 'dot', 'aria-hidden': 'true' }), unit),
      el('h3', {}, project.title),
      el('p', { class: 'subtitle' }, project.subtitle),
      el('p', { class: 'blurb' }, project.blurb),
      tagList(project),
      forkLine(project),
      actions(project, unit, true)));
}

function row(project, unit) {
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
      actions(project, unit, false)));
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
