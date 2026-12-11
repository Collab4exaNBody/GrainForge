// Sample generators. Every generator returns a "sample":
// { domain, periodic, shapes, n, pos(3n), h(n), s(n), q(4n), group(n), info:{...} }
// Particle i has shape shapes[s[i]] scaled by homothety h[i]; its bounding radius is shapes[s].boundR*h.
import { boxPoly, clipPoly, indexPoly, quatFromAxes, polyMass, convexHullTris, mergeCoplanar, convexHull } from './geom.js?v=1796976003';
import { makeShape } from './shapes.js?v=1796976003';
import { buildMeshDomain } from './meshdomain.js?v=1796976003';
import { genFront } from './packing.js?v=1796976003';
import { orientQuat, pickShape } from './orient.js?v=1796976003';

// Faceted (inscribed) mesh of a cylinder or a sphere, in the domain's own frame, to reuse the mesh clipping.
export function analyticMesh(d, nseg = 128) {
  const verts = [], faces = [];
  if (d.type === 'cylinder') {
    for (let i = 0; i < nseg; i++) { const a = 2 * Math.PI * i / nseg; verts.push([d.R + d.R * Math.cos(a), d.R + d.R * Math.sin(a), 0], [d.R + d.R * Math.cos(a), d.R + d.R * Math.sin(a), d.H]); }
    const cb = verts.length; verts.push([d.R, d.R, 0], [d.R, d.R, d.H]);
    for (let i = 0; i < nseg; i++) {
      const j = (i + 1) % nseg;
      faces.push([2 * i, 2 * j, 2 * j + 1], [2 * i, 2 * j + 1, 2 * i + 1], [cb, 2 * j, 2 * i], [cb + 1, 2 * i + 1, 2 * j + 1]);
    }
  } else {
    const nl = Math.max(8, nseg >> 1), nm = nseg; // latitude / longitude
    verts.push([d.R, d.R, 0]);
    for (let a = 1; a < nl; a++) { const th = Math.PI * a / nl; for (let b = 0; b < nm; b++) { const ph = 2 * Math.PI * b / nm; verts.push([d.R + d.R * Math.sin(th) * Math.cos(ph), d.R + d.R * Math.sin(th) * Math.sin(ph), d.R - d.R * Math.cos(th)]); } }
    const top = verts.length; verts.push([d.R, d.R, 2 * d.R]);
    const id = (a, b) => 1 + (a - 1) * nm + ((b % nm) + nm) % nm;
    for (let b = 0; b < nm; b++) faces.push([0, id(1, b + 1), id(1, b)]);
    for (let a = 1; a < nl - 1; a++) for (let b = 0; b < nm; b++) faces.push([id(a, b), id(a, b + 1), id(a + 1, b + 1)], [id(a, b), id(a + 1, b + 1), id(a + 1, b)]);
    for (let b = 0; b < nm; b++) faces.push([top, id(nl - 1, b), id(nl - 1, b + 1)]);
  }
  const m = buildMeshDomain({ verts, faces }, 1, d.type); m.convex = true; return m;
}

// ---------- async helpers ----------
const chan = typeof MessageChannel !== 'undefined' ? new MessageChannel() : null;
const waiting = [];
if (chan) chan.port1.onmessage = () => { const f = waiting.shift(); f && f(); };
export const tick = () => new Promise(res => { if (chan) { waiting.push(res); chan.port2.postMessage(0); } else setTimeout(res, 0); });
export const control = { cancel: false };
function makeTicker(onProgress) {
  let last = performance.now();
  return async (frac, msg) => {
    if (control.cancel) throw new Error('Génération annulée');
    const now = performance.now();
    if (now - last > 60) { onProgress && onProgress(frac, msg); await new Promise(r => setTimeout(r, 0)); last = performance.now(); }
  };
}

// ---------- domain ----------
export function domainVolume(d) {
  if (d.type === 'box') return d.L[0] * d.L[1] * d.L[2];
  if (d.type === 'cylinder') return Math.PI * d.R * d.R * d.H;
  if (d.type === 'mesh') return d.volume;
  return 4 / 3 * Math.PI * d.R ** 3;
}
export function domainBox(d) {
  if (d.type === 'box') return [d.L[0], d.L[1], d.L[2]];
  if (d.type === 'cylinder') return [2 * d.R, 2 * d.R, d.H];
  if (d.type === 'mesh') return d.L.slice();
  return [2 * d.R, 2 * d.R, 2 * d.R];
}
// Does a sphere (center p, radius rho) fit inside the domain? per: periodic flags (box only)
function fits(d, per, x, y, z, rho) {
  if (d.type === 'box') {
    const L = d.L;
    return (per[0] || (x >= rho && x <= L[0] - rho)) && (per[1] || (y >= rho && y <= L[1] - rho)) && (per[2] || (z >= rho && z <= L[2] - rho));
  }
  if (d.type === 'cylinder') return Math.hypot(x - d.R, y - d.R) <= d.R - rho && z >= rho && z <= d.H - rho;
  if (d.type === 'mesh') return d.inside(x, y, z) && d.dist(x, y, z, rho) >= rho;
  return Math.hypot(x - d.R, y - d.R, z - d.R) <= d.R - rho;
}
function randomInside(d, per, rho, rng, out) {
  if (d.type === 'box') {
    for (let k = 0; k < 3; k++) out[k] = per[k] ? rng.next() * d.L[k] : rho + rng.next() * (d.L[k] - 2 * rho);
    return d.L.every((L, k) => per[k] || L >= 2 * rho);
  }
  if (d.type === 'cylinder') {
    const Rr = d.R - rho; if (Rr < 0 || d.H < 2 * rho) return false;
    const a = rng.next() * 2 * Math.PI, rr = Rr * Math.sqrt(rng.next());
    out[0] = d.R + rr * Math.cos(a); out[1] = d.R + rr * Math.sin(a); out[2] = rho + rng.next() * (d.H - 2 * rho);
    return true;
  }
  if (d.type === 'mesh') {
    if (d.L.some(L => L < 2 * rho)) return false;
    for (let t = 0; t < 4000; t++) {
      const x = rho + rng.next() * (d.L[0] - 2 * rho), y = rho + rng.next() * (d.L[1] - 2 * rho), z = rho + rng.next() * (d.L[2] - 2 * rho);
      if (fits(d, per, x, y, z, rho)) { out[0] = x; out[1] = y; out[2] = z; return true; }
    }
    return false;
  }
  const Rr = d.R - rho; if (Rr < 0) return false;
  for (;;) {
    const x = rng.next() * 2 - 1, y = rng.next() * 2 - 1, z = rng.next() * 2 - 1;
    if (x * x + y * y + z * z <= 1) { out[0] = d.R + Rr * x; out[1] = d.R + Rr * y; out[2] = d.R + Rr * z; return true; }
  }
}
// project a center back inside the domain
function clampInside(d, per, p, i, rho) {
  if (d.type === 'box') {
    for (let k = 0; k < 3; k++) {
      const L = d.L[k];
      if (per[k]) { let v = p[3 * i + k] % L; if (v < 0) v += L; p[3 * i + k] = v; }
      else p[3 * i + k] = Math.min(L - rho, Math.max(rho, p[3 * i + k]));
    }
  } else if (d.type === 'cylinder') {
    const dx = p[3 * i] - d.R, dy = p[3 * i + 1] - d.R, r = Math.hypot(dx, dy), Rm = d.R - rho;
    if (r > Rm) { p[3 * i] = d.R + dx * Rm / r; p[3 * i + 1] = d.R + dy * Rm / r; }
    p[3 * i + 2] = Math.min(d.H - rho, Math.max(rho, p[3 * i + 2]));
  } else if (d.type === 'mesh') {
    const x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2];
    const ins = d.inside(x, y, z);
    if (ins && d.dist(x, y, z, rho) >= rho) return;
    const c = d.closest(x, y, z); if (!c) return;
    let ux = x - c[0], uy = y - c[1], uz = z - c[2]; let l = Math.hypot(ux, uy, uz);
    if (l < 1e-14) { ux = d.L[0] / 2 - x; uy = d.L[1] / 2 - y; uz = d.L[2] / 2 - z; l = Math.hypot(ux, uy, uz) || 1; }
    if (!ins) { ux = -ux; uy = -uy; uz = -uz; }
    p[3 * i] = c[0] + ux / l * rho * 1.0001; p[3 * i + 1] = c[1] + uy / l * rho * 1.0001; p[3 * i + 2] = c[2] + uz / l * rho * 1.0001;
  } else {
    const dx = p[3 * i] - d.R, dy = p[3 * i + 1] - d.R, dz = p[3 * i + 2] - d.R, r = Math.hypot(dx, dy, dz), Rm = d.R - rho;
    if (r > Rm) { p[3 * i] = d.R + dx * Rm / r; p[3 * i + 1] = d.R + dy * Rm / r; p[3 * i + 2] = d.R + dz * Rm / r; }
  }
}

// ---------- uniform hash grid (supports periodic boxes) ----------
class Grid {
  constructor(box, cs, per, cap) {
    this.per = per; this.box = box;
    this.n = box.map((L, k) => Math.max(1, per[k] ? Math.floor(L / cs) : Math.ceil(L / cs)));
    this.cs = box.map((L, k) => L / this.n[k]);
    this.head = new Int32Array(this.n[0] * this.n[1] * this.n[2]).fill(-1);
    this.next = new Int32Array(cap).fill(-1);
  }
  cellOf(x, k) { let c = Math.floor(x / this.cs[k]); if (this.per[k]) { c %= this.n[k]; if (c < 0) c += this.n[k]; } else c = Math.min(this.n[k] - 1, Math.max(0, c)); return c; }
  insert(i, x, y, z) { const c = (this.cellOf(z, 2) * this.n[1] + this.cellOf(y, 1)) * this.n[0] + this.cellOf(x, 0); this.next[i] = this.head[c]; this.head[c] = i; }
  clear() { this.head.fill(-1); }
  // calls fn(j, dx, dy, dz) with minimum-image vector (x - pj) for neighbours within reach
  query(pos, x, y, z, reach, fn) {
    const n = this.n, per = this.per, box = this.box;
    const r = [Math.ceil(reach / this.cs[0]), Math.ceil(reach / this.cs[1]), Math.ceil(reach / this.cs[2])];
    const c0 = [this.cellOf(x, 0), this.cellOf(y, 1), this.cellOf(z, 2)];
    const rng = k => {
      if (per[k]) { if (2 * r[k] + 1 >= n[k]) return [0, n[k] - 1, true]; return [c0[k] - r[k], c0[k] + r[k], false]; }
      return [Math.max(0, c0[k] - r[k]), Math.min(n[k] - 1, c0[k] + r[k]), true];
    };
    const [x0, x1] = rng(0), [y0, y1] = rng(1), [z0, z1] = rng(2);
    for (let cz = z0; cz <= z1; cz++) {
      const wz = ((cz % n[2]) + n[2]) % n[2];
      for (let cy = y0; cy <= y1; cy++) {
        const wy = ((cy % n[1]) + n[1]) % n[1];
        for (let cx = x0; cx <= x1; cx++) {
          const wx = ((cx % n[0]) + n[0]) % n[0];
          for (let j = this.head[(wz * n[1] + wy) * n[0] + wx]; j >= 0; j = this.next[j]) {
            let dx = x - pos[3 * j], dy = y - pos[3 * j + 1], dz = z - pos[3 * j + 2];
            if (per[0]) dx -= box[0] * Math.round(dx / box[0]);
            if (per[1]) dy -= box[1] * Math.round(dy / box[1]);
            if (per[2]) dz -= box[2] * Math.round(dz / box[2]);
            if (fn(j, dx, dy, dz) === false) return false;
          }
        }
      }
    }
    return true;
  }
}

// ---------- population ----------
// Build particles list from radii (equivalent radii = homothety) and a shape set.
function makeParticles(radii, shapes, rng, randomOrient) {
  const n = radii.length;
  const s = new Uint32Array(n), h = new Float64Array(n), rho = new Float64Array(n), q = new Float64Array(4 * n);
  for (let i = 0; i < n; i++) {
    s[i] = pickShape(shapes, rng);
    h[i] = radii[i]; rho[i] = shapes[s[i]].boundR * h[i];
    const Q = orientQuat(randomOrient, shapes[s[i]], rng);
    q.set(Q, 4 * i);
  }
  return { n, s, h, rho, q };
}
function finalize(base, keep, pos, extra = {}) {
  const n = keep.length;
  const out = { n, pos: new Float64Array(3 * n), h: new Float64Array(n), s: new Uint32Array(n), q: new Float64Array(4 * n), group: new Uint32Array(n).fill(1) };
  keep.forEach((i, k) => {
    out.pos.set(pos.subarray(3 * i, 3 * i + 3), 3 * k); out.h[k] = base.h[i]; out.s[k] = base.s[i];
    out.q.set(base.q.subarray(4 * i, 4 * i + 4), 4 * k);
  });
  return Object.assign(out, extra);
}

// ---------- 1. Lattice ----------
export async function genLattice(cfg, ctx) {
  const { domain: d, periodic: per, rng } = ctx;
  const base = makeParticles(ctx.radii, ctx.shapes, rng, cfg.randomOrient);
  const rhoMax = Math.max(...base.rho);
  const D = 2 * rhoMax * (1 + cfg.gap);
  const box = domainBox(d);
  let a, basis, layerHex = false;
  switch (cfg.structure) {
    case 'SC': a = [D, D, D]; basis = [[0, 0, 0]]; break;
    case 'BCC': { const c = 2 * D / Math.sqrt(3); a = [c, c, c]; basis = [[0, 0, 0], [0.5, 0.5, 0.5]]; break; }
    case 'FCC': { const c = D * Math.SQRT2; a = [c, c, c]; basis = [[0, 0, 0], [0.5, 0.5, 0], [0.5, 0, 0.5], [0, 0.5, 0.5]]; break; }
    case 'HCP': a = [D, D * Math.sqrt(3), D * Math.sqrt(8 / 3)]; layerHex = true;
      basis = [[0, 0, 0], [0.5, 0.5, 0], [0.5, 1 / 6, 0.5], [0, 2 / 3, 0.5]]; break;
    default: throw new Error('Réseau inconnu');
  }
  // periodic axes: stretch spacing so that an integer number of cells fits
  const off = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    if (d.type === 'box' && per[k]) { const nc = Math.max(1, Math.floor(box[k] / a[k])); a[k] = box[k] / nc; }
  }
  const sites = [];
  const nmax = box.map((L, k) => Math.ceil(L / a[k]) + 1);
  for (let iz = 0; iz < nmax[2]; iz++) for (let iy = 0; iy < nmax[1]; iy++) for (let ix = 0; ix < nmax[0]; ix++)
    for (const b of basis) {
      const x = (ix + b[0]) * a[0] + (per[0] ? 0 : rhoMax * (1 + cfg.gap));
      const y = (iy + b[1]) * a[1] + (per[1] ? 0 : rhoMax * (1 + cfg.gap));
      const z = (iz + b[2]) * a[2] + (per[2] ? 0 : rhoMax * (1 + cfg.gap));
      if (d.type === 'box' && ((per[0] && x >= box[0] - 1e-9) || (per[1] && y >= box[1] - 1e-9) || (per[2] && z >= box[2] - 1e-9))) continue;
      if (fits(d, per, x, y, z, rhoMax)) sites.push([x, y, z]);
    }
  sites.sort((p, q) => p[2] - q[2] || p[1] - q[1] || p[0] - q[0]);
  const n = Math.min(sites.length, base.n, cfg.maxN > 0 ? cfg.maxN : Infinity);
  // shuffle radii so that sizes are mixed in space
  const order = [...Array(base.n).keys()];
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rng.next() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const keep = order.slice(0, n);
  const pos = new Float64Array(3 * base.n);
  keep.forEach((i, k) => {
    const room = Math.max(0, rhoMax - base.rho[i]);
    const amp = Math.min(cfg.jitter * rhoMax, room);
    let dx = 0, dy = 0, dz = 0;
    if (amp > 0) { do { dx = rng.next() * 2 - 1; dy = rng.next() * 2 - 1; dz = rng.next() * 2 - 1; } while (dx * dx + dy * dy + dz * dz > 1); }
    pos[3 * i] = sites[k][0] + amp * dx; pos[3 * i + 1] = sites[k][1] + amp * dy; pos[3 * i + 2] = sites[k][2] + amp * dz;
    clampInside(d, per, pos, i, base.rho[i]);
  });
  return finalize(base, keep, pos, { info: { sites: sites.length, requested: base.n, lattice: cfg.structure } });
}

// ---------- 2. RSA (random sequential addition, largest first) ----------
export async function genRSA(cfg, ctx, onProgress) {
  const { domain: d, periodic: per, rng } = ctx;
  const base = makeParticles(ctx.radii, ctx.shapes, rng, cfg.randomOrient);
  const order = [...Array(base.n).keys()].sort((a, b) => base.rho[b] - base.rho[a]);
  const rhoMax = base.rho[order[0]];
  const gap = cfg.gap;
  const box = domainBox(d);
  const grid = new Grid(box, 2 * rhoMax * (1 + gap), d.type === 'box' ? per : [false, false, false], base.n);
  const pos = new Float64Array(3 * base.n);
  const keep = []; const t = [0, 0, 0];
  const tk = makeTicker(onProgress);
  let fails = 0;
  for (let k = 0; k < order.length; k++) {
    const i = order[k], ri = base.rho[i];
    let ok = false;
    for (let a = 0; a < cfg.tries && !ok; a++) {
      if (!randomInside(d, per, ri, rng, t)) break;
      ok = grid.query(pos, t[0], t[1], t[2], ri + rhoMax + gap * 2 * rhoMax, (j, dx, dy, dz) => {
        const m = ri + base.rho[j] + gap * (ri + base.rho[j]);
        return dx * dx + dy * dy + dz * dz >= m * m;
      });
    }
    if (ok) { pos[3 * i] = t[0]; pos[3 * i + 1] = t[1]; pos[3 * i + 2] = t[2]; grid.insert(i, t[0], t[1], t[2]); keep.push(i); }
    else fails++;
    await tk(k / order.length, `RSA : ${keep.length} grains placés`);
  }
  return finalize(base, keep, pos, { info: { placed: keep.length, rejected: fails } });
}

// ---------- 3. Geometric densification: growth + overlap removal ----------
export async function genRelax(cfg, ctx, onProgress) {
  const { domain: d, periodic: per, rng } = ctx;
  const base = makeParticles(ctx.radii, ctx.shapes, rng, cfg.randomOrient);
  const n = base.n;
  const pos = new Float64Array(3 * n); const t = [0, 0, 0];
  const box = domainBox(d), perG = d.type === 'box' ? per : [false, false, false];
  const rhoMax = Math.max(...base.rho), rhoMin = Math.min(...base.rho);
  for (let i = 0; i < n; i++) {
    if (!randomInside(d, per, base.rho[i], rng, t)) throw new Error('Impossible de placer un grain dans le domaine (grain trop gros ou domaine trop fin)');
    pos.set(t, 3 * i);
  }
  const grid = new Grid(box, 2 * rhoMax, perG, n);
  const disp = new Float64Array(3 * n);
  const rho = new Float64Array(n);
  const tk = makeTicker(onProgress);
  const stages = Math.max(1, cfg.stages);
  let maxOv = 0, it = 0;
  for (let st = 1; st <= stages; st++) {
    const f = cfg.startScale + (1 - cfg.startScale) * st / stages;
    for (let i = 0; i < n; i++) rho[i] = base.rho[i] * f;
    const iters = st === stages ? cfg.iters * 3 : cfg.iters;
    for (let k = 0; k < iters; k++, it++) {
      grid.clear(); for (let i = 0; i < n; i++) grid.insert(i, pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]);
      maxOv = 0;
      // Gauss-Seidel projection: overlaps are corrected immediately (converges far better than Jacobi)
      for (let i = 0; i < n; i++) {
        const ri = rho[i];
        const xi = pos[3 * i], yi = pos[3 * i + 1], zi = pos[3 * i + 2];
        grid.query(pos, xi, yi, zi, ri + rhoMax * f * 1.2, (j, dx, dy, dz) => {
          if (j === i) return;
          // current vector (positions may have moved since the query started)
          dx += pos[3 * i] - xi; dy += pos[3 * i + 1] - yi; dz += pos[3 * i + 2] - zi;
          const m = (ri + rho[j]) * (1 + cfg.gap), d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= m * m) return;
          let dist = Math.sqrt(d2), nx, ny, nz;
          if (dist < 1e-12) { nx = rng.next() - 0.5; ny = rng.next() - 0.5; nz = rng.next() - 0.5; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l; dist = 0; }
          else { nx = dx / dist; ny = dy / dist; nz = dz / dist; }
          const ov = m - dist, rel = ov / Math.min(ri, rho[j]); if (rel > maxOv) maxOv = rel;
          const wi = rho[j] ** 3 / (ri ** 3 + rho[j] ** 3), wj = 1 - wi, c = 1.02 * ov;
          pos[3 * i] += nx * c * wi; pos[3 * i + 1] += ny * c * wi; pos[3 * i + 2] += nz * c * wi;
          pos[3 * j] -= nx * c * wj; pos[3 * j + 1] -= ny * c * wj; pos[3 * j + 2] -= nz * c * wj;
          clampInside(d, per, pos, j, rho[j]);
        });
        clampInside(d, per, pos, i, rho[i]);
      }
      await tk(((st - 1) * cfg.iters + k) / ((stages - 1) * cfg.iters + 3 * cfg.iters), `Densification : étape ${st}/${stages}, recouvrement max ${(100 * maxOv).toFixed(2)} % du rayon`);
      if (st < stages && maxOv < Math.max(cfg.tol, 0.02)) break;
      if (maxOv < cfg.tol) break;
    }
  }
  // Remove residual overlaps locally: only the grains still overlapping are slightly reduced.
  const fac = new Float64Array(n).fill(1);
  grid.clear(); for (let i = 0; i < n; i++) grid.insert(i, pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]);
  for (let i = 0; i < n; i++) grid.query(pos, pos[3 * i], pos[3 * i + 1], pos[3 * i + 2], base.rho[i] + rhoMax, (j, dx, dy, dz) => {
    if (j <= i) return; const m = base.rho[i] + base.rho[j], dd = Math.hypot(dx, dy, dz);
    if (dd < m) { const f = dd / m; if (f < fac[i]) fac[i] = f; if (f < fac[j]) fac[j] = f; }
  });
  let nShrunk = 0, minFac = 1;
  for (let i = 0; i < n; i++) if (fac[i] < 1) { nShrunk++; minFac = Math.min(minFac, fac[i]); base.h[i] *= fac[i]; base.rho[i] *= fac[i]; }
  const shrink = minFac;
  return finalize(base, [...Array(n).keys()], pos, { info: { iterations: it, residualOverlap: maxOv, shrunkGrains: nShrunk, minShrink: minFac } });
}

// ---------- 4. Sequential gravity deposition (drop & roll by projection) ----------
export async function genDeposit(cfg, ctx, onProgress) {
  const { domain: d, periodic: per0, rng } = ctx;
  if (d.type === 'sphere' || d.type === 'mesh') throw new Error('Le dépôt gravitaire demande une boîte ou un cylindre');
  const per = d.type === 'box' ? [per0[0], per0[1], false] : [false, false, false];
  const base = makeParticles(ctx.radii, ctx.shapes, rng, cfg.randomOrient);
  const n = base.n;
  let order = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rng.next() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const rhoMax = Math.max(...base.rho);
  const box = domainBox(d);
  const plan = cfg.layered ? layerPlan(base, order, ctx.shapes, cfg, d, box) : null;
  if (plan) order = plan.order;
  const H = d.type === 'box' ? d.L[2] : d.H;
  const grid = new Grid([box[0], box[1], H], 2 * rhoMax, per, n);
  const pos = new Float64Array(3 * n); const keep = []; const t = [0, 0, 0];
  const tk = makeTicker(onProgress);
  let top = 0;
  const p = new Float64Array(3);
  const lateral = (q, r) => { // lateral walls projection (periodic axes are wrapped only at the end)
    if (d.type === 'box') {
      for (let k = 0; k < 2; k++) if (!per[k]) q[k] = Math.min(box[k] - r, Math.max(r, q[k]));
    } else {
      const dx = q[0] - d.R, dy = q[1] - d.R, rr = Math.hypot(dx, dy), Rm = d.R - r;
      if (rr > Rm) { q[0] = d.R + dx * Rm / rr; q[1] = d.R + dy * Rm / rr; }
    }
    if (q[2] < r) q[2] = r;
  };
  // neighbour cache: image positions of the static grains around the falling one
  let nb = new Float64Array(0), nbR = new Float64Array(0), nbN = 0; const cc = new Float64Array(3);
  const refresh = (q, r) => {
    const reach = 3 * r + rhoMax; const xs = [], rs = [];
    grid.query(pos, q[0], q[1], q[2], reach, (j, dx, dy, dz) => {
      const m = reach + base.rho[j]; if (dx * dx + dy * dy + dz * dz > m * m) return;
      xs.push(q[0] - dx, q[1] - dy, q[2] - dz); rs.push(base.rho[j]);
    });
    nb = Float64Array.from(xs); nbR = Float64Array.from(rs); nbN = rs.length; cc.set(q);
  };
  const resolve = (q, r) => {
    for (let sweep = 0; sweep < 12; sweep++) {
      let moved = false;
      for (let k = 0; k < nbN; k++) {
        const dx = q[0] - nb[3 * k], dy = q[1] - nb[3 * k + 1], dz = q[2] - nb[3 * k + 2];
        const m = r + nbR[k], d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < m * m * (1 - 1e-9)) { const dist = Math.sqrt(d2) || 1e-12, f = (m - dist) / dist; q[0] += dx * f; q[1] += dy * f; q[2] += dz * f; moved = true; }
      }
      lateral(q, r);
      if (!moved) return true;
    }
    return false;
  };
  const overlapFree = (q, r) => {
    for (let k = 0; k < nbN; k++) {
      const dx = q[0] - nb[3 * k], dy = q[1] - nb[3 * k + 1], dz = q[2] - nb[3 * k + 2], m = r + nbR[k];
      if (dx * dx + dy * dy + dz * dz < m * m * (1 - 1e-6)) return false;
    }
    return true;
  };
  const trial = new Float64Array(3);
  for (let k = 0; k < n; k++) {
    const i = order[k], r = base.rho[i];
    randomInside(d.type === 'box' ? { type: 'box', L: [box[0], box[1], 2 * r + 1e-9] } : { type: 'cylinder', R: d.R, H: 2 * r + 1e-9 }, per, r, rng, t);
    p[0] = t[0]; p[1] = t[1]; p[2] = top + r + 1e-6 * r;
    // free fall down to the highest grain below (fast skip of empty space)
    refresh(p, r);
    let step = r;
    let guard = 0;
    while (step > cfg.precision * r && guard++ < 20000) {
      if (Math.hypot(p[0] - cc[0], p[1] - cc[1], p[2] - cc[2]) > r) refresh(p, r);
      trial[0] = p[0]; trial[1] = p[1]; trial[2] = p[2] - step;
      lateral(trial, r);
      const ok = resolve(trial, r) && overlapFree(trial, r);
      if (ok && trial[2] < p[2] - 1e-9 * r) { p.set(trial); step = Math.min(step * 1.5, r); }
      else step *= 0.5;
    }
    for (let a = 0; a < 2; a++) if (per[a]) p[a] = ((p[a] % box[a]) + box[a]) % box[a];
    if (p[2] + r > H + 1e-9) { if (cfg.stopWhenFull) break; else continue; }
    pos[3 * i] = p[0]; pos[3 * i + 1] = p[1]; pos[3 * i + 2] = p[2];
    grid.insert(i, p[0], p[1], p[2]); keep.push(i);
    top = Math.max(top, p[2] + r);
    await tk(k / n, `Dépôt : ${keep.length} grains, hauteur ${top.toPrecision(4)}`);
  }
  if (plan) {
    const out = finalize(base, keep, pos, { info: { placed: keep.length, height: top, layers: new Set(keep.map(i => plan.layer[i])).size, layerThickness: plan.hL, populations: plan.P } });
    out.layer = Uint16Array.from(keep, i => plan.layer[i]);
    out.layerPlan = { hL: plan.hL, P: plan.P, mode: plan.mode, popOf: Uint16Array.from(keep, i => plan.pop[i]), exaGen: cfg.exaGen !== false };
    return out;
  }
  return finalize(base, keep, pos, { info: { placed: keep.length, height: top } });
}

// Layer plan of a layered deposit: grains grouped in layers of thickness hL (bounding-sphere volume budget,
// packing fraction ~0.58), every layer holding all the populations (mixed) or one population after the other
// (alternated). Populations: size classes (distinct sizes, or nPop quantiles of a continuous distribution) or
// shapes (one line of a shape mix, or one shape of a multi-shape import).
function layerPlan(base, order, shapes, cfg, d, box) {
  const n = base.n;
  const area = d.type === 'cylinder' ? Math.PI * d.R * d.R : box[0] * box[1];
  const dMean = 2 * base.rho.reduce((a, b) => a + b, 0) / Math.max(1, n);
  const hL = cfg.hLayer > 0 ? cfg.hLayer : 5 * dMean;
  const Vlayer = 0.58 * area * hL;
  if (hL < 2 * Math.max(...base.rho)) throw new Error(`Couches trop fines : épaisseur ${hL.toPrecision(3)} inférieure au plus gros grain`);
  const pop = new Uint16Array(n);
  let P = 1;
  if (/forme/.test(cfg.popKey || '')) {
    const ids = shapes.map((sh, k) => sh.pop !== undefined ? sh.pop : 0), dist = [...new Set(ids)].sort((a, b) => a - b);
    for (let i = 0; i < n; i++) pop[i] = dist.indexOf(ids[base.s[i]]);
    P = dist.length;
  } else {
    const size = i => base.h[i] * Math.cbrt(shapes[base.s[i]].volume);
    const vals = [...new Set(Array.from({ length: n }, (_, i) => +size(i).toPrecision(9)))].sort((a, b) => a - b);
    if (vals.length <= 12) { for (let i = 0; i < n; i++) pop[i] = vals.indexOf(+size(i).toPrecision(9)); P = vals.length; }
    else {
      P = Math.max(2, Math.min(12, Math.round(cfg.nPop || 2)));
      const sorted = Array.from({ length: n }, (_, i) => size(i)).sort((a, b) => a - b), cut = [];
      for (let k = 1; k < P; k++) cut.push(sorted[Math.floor(k * n / P)]);
      for (let i = 0; i < n; i++) { let k = 0; while (k < cut.length && size(i) >= cut[k]) k++; pop[i] = k; }
    }
  }
  const vb = i => 4 / 3 * Math.PI * base.rho[i] ** 3;
  const layer = new Uint16Array(n), out = [];
  const alt = /altern/.test(cfg.layerMode || '') && P > 1;
  if (!alt) {
    let acc = 0;
    for (const i of order) { layer[i] = Math.min(65535, Math.floor(acc / Vlayer)); acc += vb(i); out.push(i); }
  } else {
    const pools = [...Array(P)].map(() => []);
    for (const i of order) pools[pop[i]].push(i); // order is already shuffled
    const ptr = new Array(P).fill(0); let k = 0, left = n;
    while (left > 0) {
      let p = k % P; if (ptr[p] >= pools[p].length) p = pools.findIndex((q, j) => ptr[j] < q.length);
      let acc = 0;
      while (acc < Vlayer && ptr[p] < pools[p].length) { const i = pools[p][ptr[p]++]; layer[i] = Math.min(65535, k); acc += vb(i); out.push(i); left--; }
      k++;
    }
  }
  return { order: out, layer, pop, P, hL, mode: alt ? 'alternée' : 'mélangée' };
}

// ---------- size field (s = equivalent cell diameter) ----------
// items (parsed from the text box):
//   {kind:'point', p, s}              control points: 1 -> uniform, 2 -> linear along the segment, 3+ -> inverse distance weighting
//   {kind:'fond', s}                  background size
//   {kind:'radial', s0, s1, axis, prof}  distance r to the axis (x, y or z) through the centre of the box; prof = [[r, s], ...]
//                                     piecewise linear in r (constant beyond the ends); without prof: s0 on the axis, s1 at the side
//   {kind:'spherique', s0, s1, prof}  same with the distance to the centre of the box
//   {kind:'zone', shape, a, s}        refined zone (sphere cx cy cz R | boite x0 y0 z0 x1 y1 z1 | cylindre cx cy R z0 z1)
//   {kind:'progression', g}           growth of the size away from a zone, per unit length (default 0.3)
// size = min(base fields, zone_s + g * distance to the zone)
// size as a function of a distance: profile points [[d, s], ...] sorted by d, linear in between, constant outside
function profile(q, R) {
  const P = q.prof && q.prof.length ? [...q.prof].sort((a, b) => a[0] - b[0]) : [[0, q.s0], [R, q.s1]];
  if (!P.length || P.some(e => !(e[0] >= 0))) throw new Error('Champ de taille : les distances doivent être positives');
  return d => {
    if (d <= P[0][0]) return P[0][1];
    for (let i = 1; i < P.length; i++) if (d <= P[i][0]) { const [a, sa] = P[i - 1], [b, sb] = P[i]; return b > a ? sa + (sb - sa) * (d - a) / (b - a) : sb; }
    return P[P.length - 1][1];
  };
}
export function makeSizeField(items, box, opt = {}) {
  if (!items || !items.length) return null;
  const pts = items.filter(q => q.kind === 'point');
  for (const q of items) for (const v of [q.s, q.s0, q.s1, ...(q.prof || []).map(e => e[1])]) if (v !== undefined && !(v > 0)) throw new Error('Champ de taille : les tailles doivent être positives');
  const base = [];
  if (pts.length === 1) { const s0 = pts[0].s; base.push(() => s0); }
  else if (pts.length === 2) {
    const [A, B] = pts, u = [B.p[0] - A.p[0], B.p[1] - A.p[1], B.p[2] - A.p[2]], l2 = u[0] ** 2 + u[1] ** 2 + u[2] ** 2;
    if (!(l2 > 0)) throw new Error('Points de taille confondus');
    base.push((x, y, z) => { const t = Math.max(0, Math.min(1, ((x - A.p[0]) * u[0] + (y - A.p[1]) * u[1] + (z - A.p[2]) * u[2]) / l2)); return A.s + t * (B.s - A.s); });
  } else if (pts.length > 2) base.push((x, y, z) => {
    let ws = 0, acc = 0;
    for (const q of pts) { const d2 = (x - q.p[0]) ** 2 + (y - q.p[1]) ** 2 + (z - q.p[2]) ** 2; if (d2 < 1e-24) return q.s; const w = 1 / d2; ws += w; acc += w * q.s; }
    return acc / ws;
  });
  const c = box.map(x => x / 2);
  for (const q of items) {
    if (q.kind === 'fond') { const s0 = q.s; base.push(() => s0); }
    if (q.kind === 'radial') {
      const k = 'xyz'.indexOf(q.axis || 'z'), o = [0, 1, 2].filter(j => j !== k), R = Math.min(c[o[0]], c[o[1]]);
      const f = profile(q, R);
      base.push((...p) => f(Math.hypot(p[o[0]] - c[o[0]], p[o[1]] - c[o[1]])));
    }
    if (q.kind === 'spherique') { const f = profile(q, Math.min(...c)); base.push((x, y, z) => f(Math.hypot(x - c[0], y - c[1], z - c[2]))); }
  }
  const g = (items.find(q => q.kind === 'progression') || { g: 0.3 }).g;
  const zones = items.filter(q => q.kind === 'zone').map(q => {
    const a = q.a;
    if (q.shape === 'sphere') return { s: q.s, d: (x, y, z) => Math.max(0, Math.hypot(x - a[0], y - a[1], z - a[2]) - a[3]) };
    if (q.shape === 'boite') return { s: q.s, d: (x, y, z) => Math.hypot(Math.max(0, a[0] - x, x - a[3]), Math.max(0, a[1] - y, y - a[4]), Math.max(0, a[2] - z, z - a[5])) };
    if (q.shape === 'cylindre') return { s: q.s, d: (x, y, z) => Math.hypot(Math.max(0, Math.hypot(x - a[0], y - a[1]) - a[2]), Math.max(0, a[3] - z, z - a[4])) };
    throw new Error('Zone inconnue : ' + q.shape);
  });
  if (!base.length && !zones.length) return null;
  if (!base.length) throw new Error('Champ de taille : ajoutez une ligne « fond taille » (taille hors des zones)');
  const raw = (x, y, z) => {
    let s = Infinity;
    for (const f of base) s = Math.min(s, f(x, y, z));
    for (const zz of zones) s = Math.min(s, zz.s + g * zz.d(x, y, z));
    return s;
  };
  // gradation: the real size (scale * raw) may not grow faster than g per unit length, so that neighbouring cells
  // have close sizes. Sampled on a grid, limited by two chamfer sweeps (s_i <= s_j + slope * |ij|), trilinear interpolation.
  const scale = opt.scale || 1, slope = g / scale;
  const Lm = Math.max(...box), h0 = Lm / 48;
  const n = box.map(L => Math.max(2, Math.min(64, Math.ceil(L / h0) + 1))), hs = box.map((L, k) => L / (n[k] - 1));
  const V = new Float64Array(n[0] * n[1] * n[2]), id = (i, j, k) => (k * n[1] + j) * n[0] + i;
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) V[id(i, j, k)] = raw(i * hs[0], j * hs[1], k * hs[2]);
  const nb = []; for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (a || b || c) nb.push([a, b, c, slope * Math.hypot(a * hs[0], b * hs[1], c * hs[2])]);
  const fwd = nb.filter(([a, b, c]) => c < 0 || (c === 0 && (b < 0 || (b === 0 && a < 0)))), bwd = nb.filter(q => !fwd.includes(q));
  const sweep = (dir, list) => {
    let ch = false;
    const K = dir > 0 ? [0, n[2], 1] : [n[2] - 1, -1, -1], J = dir > 0 ? [0, n[1], 1] : [n[1] - 1, -1, -1], I = dir > 0 ? [0, n[0], 1] : [n[0] - 1, -1, -1];
    for (let k = K[0]; k !== K[1]; k += K[2]) for (let j = J[0]; j !== J[1]; j += J[2]) for (let i = I[0]; i !== I[1]; i += I[2]) {
      let v = V[id(i, j, k)];
      for (const [a, b, c, d] of list) { const ii = i + a, jj = j + b, kk = k + c; if (ii < 0 || jj < 0 || kk < 0 || ii >= n[0] || jj >= n[1] || kk >= n[2]) continue; const w = V[id(ii, jj, kk)] + d; if (w < v) { v = w; ch = true; } }
      V[id(i, j, k)] = v;
    }
    return ch;
  };
  for (let it = 0; it < 6; it++) { const a = sweep(1, fwd), b = sweep(-1, bwd); if (!a && !b) break; }
  return (x, y, z) => {
    const p = [x, y, z], i0 = [0, 0, 0], t = [0, 0, 0];
    for (let k = 0; k < 3; k++) { let u = p[k] / hs[k]; u = Math.max(0, Math.min(n[k] - 1 - 1e-9, u)); i0[k] = Math.floor(u); t[k] = u - i0[k]; }
    let s = 0;
    for (let c = 0; c < 2; c++) for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) {
      const wgt = (a ? t[0] : 1 - t[0]) * (b ? t[1] : 1 - t[1]) * (c ? t[2] : 1 - t[2]); if (!wgt) continue;
      s += wgt * V[id(Math.min(n[0] - 1, i0[0] + a), Math.min(n[1] - 1, i0[1] + b), Math.min(n[2] - 1, i0[2] + c))];
    }
    return scale * s;
  };
}

// Start of a face's vertex list. exaDEM takes the normal from vertices (0, 1, 2), Rockable from (0, 1, n-1): both triplets
// must be well conditioned (sine of their angle). partner: the face is also used reversed from v2 (v2, v1, v0, ..., v3) by
// the glued neighbour, whose Rockable triplet is then (v2, v1, v3).
function bestStart(P, partner = false) {
  const n = P.length; if (n < 4) return 0;
  const sn = (o, a, b) => { const u = [P[a][0] - P[o][0], P[a][1] - P[o][1], P[a][2] - P[o][2]], w = [P[b][0] - P[o][0], P[b][1] - P[o][1], P[b][2] - P[o][2]];
    const c = Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]), l = Math.hypot(...u) * Math.hypot(...w); return l > 0 ? c / l : 0; };
  let bk = 0, bs = -1;
  for (let k = 0; k < n; k++) {
    const k1 = (k + 1) % n, k2 = (k + 2) % n, k3 = (k + 3) % n, km = (k + n - 1) % n;
    let sc = Math.min(sn(k, k1, k2), sn(k, k1, km));
    if (partner) sc = Math.min(sc, sn(k2, k1, k3));
    if (sc > bs) { bs = sc; bk = k; }
  }
  return bk;
}
const rotateTo = (f, k) => f.slice(k).concat(f.slice(0, k));

// ---------- conformal cells (glued Voronoi cells) ----------
// cells[i]: list of faces (each a list of points) or null. Replaced in place by {verts, faces} such that:
// - a vertex shared by several cells has bitwise identical coordinates in all of them (periodic images: shifted by L);
// - two cells sharing a face list exactly the same vertices, in reverse order, starting with the same
//   well-conditioned triplet (exaDEM compares the normals of the first three vertices, tolerance 1e-10).
export function conformalCells(cells, L, per) {
  const Lm = Math.max(...L), tol = 1e-9 * Lm, h = 4 * tol;
  const CX = [], buckets = new Map();
  const wrap = (x, k) => per[k] ? ((x % L[k]) + L[k]) % L[k] : x;
  const bkey = (a, b, c) => ((a * 73856093) ^ (b * 19349663) ^ (c * 83492791)) | 0; // hash (collisions only merge buckets)
  const idOf = p => {
    const w = [wrap(p[0], 0), wrap(p[1], 1), wrap(p[2], 2)];
    const g0 = Math.floor(w[0] / h), g1 = Math.floor(w[1] / h), g2 = Math.floor(w[2] / h);
    // only the neighbouring buckets that the tolerance box can reach
    const r0 = w[0] / h - g0, r1 = w[1] / h - g1, r2 = w[2] / h - g2, e = tol / h;
    const A = r0 < e ? -1 : 0, A1 = r0 > 1 - e ? 1 : 0, B = r1 < e ? -1 : 0, B1 = r1 > 1 - e ? 1 : 0, Cc = r2 < e ? -1 : 0, C1 = r2 > 1 - e ? 1 : 0;
    const anyPer = per[0] || per[1] || per[2];
    for (let a = anyPer ? -1 : A; a <= (anyPer ? 1 : A1); a++) for (let b = anyPer ? -1 : B; b <= (anyPer ? 1 : B1); b++) for (let c = anyPer ? -1 : Cc; c <= (anyPer ? 1 : C1); c++) {
      const list = buckets.get(bkey(g0 + a, g1 + b, g2 + c)); if (!list) continue;
      for (const id of list) {
        const q = CX[id]; let dd = 0;
        for (let k = 0; k < 3; k++) { let dx = Math.abs(q[k] - w[k]); if (per[k]) dx = Math.min(dx, L[k] - dx); if (dx > dd) dd = dx; }
        if (dd < tol) return id;
      }
    }
    const g = [g0, g1, g2];
    const id = CX.length; CX.push(w); const k = bkey(g[0], g[1], g[2]);
    if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(id); return id;
  };
  // position of canonical vertex id seen from a cell: canonical + periodic shift toward the reference point
  const at = (id, ref) => CX[id].map((x, k) => per[k] ? x + Math.round((ref[k] - x) / L[k]) * L[k] : x);
  const C = cells.map(poly => {
    if (!poly) return null;
    const ref = [0, 1, 2].map(k => poly.reduce((s, f) => s + f.reduce((t, p) => t + p[k], 0) / f.length, 0) / poly.length);
    const faces = [];
    for (const f of poly) {
      const ids = [];
      for (const p of f) { const id = idOf(p); if (ids[ids.length - 1] !== id && ids[0] !== id) ids.push(id); }
      if (ids.length >= 3) faces.push(ids);
    }
    return faces.length >= 4 ? { ref, faces } : null;
  });
  // face lookup: vertex id -> [cell, face]
  const byV = new Map();
  const nCache = new Map();
  const index = () => { nCache.clear(); byV.clear(); C.forEach((c, ci) => c && c.faces.forEach((f, fi) => f.forEach(id => { if (!byV.has(id)) byV.set(id, []); byV.get(id).push([ci, fi]); }))); };
  const normalOf = (ci, fi) => { const key = ci * 4096 + fi; let n = nCache.get(key); if (!n) { n = normalOf0(ci, fi); nCache.set(key, n); } return n; };
  const normalOf0 = (ci, fi) => { // Newell
    const f = C[ci].faces[fi], P = f.map(id => at(id, C[ci].ref)); const n = [0, 0, 0];
    for (let k = 0; k < P.length; k++) { const a = P[k], b = P[(k + 1) % P.length]; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); }
    const l = Math.hypot(...n) || 1; return [n[0] / l, n[1] / l, n[2] / l];
  };
  const partnerOf = (ci, fi) => {
    const cnt = new Map();
    for (const id of C[ci].faces[fi]) for (const [cj, fj] of byV.get(id)) if (cj !== ci) { const k = cj * 4096 + fj; cnt.set(k, (cnt.get(k) || 0) + 1); }
    let best = null, bc = 2;
    for (const [k, v] of cnt) {
      if (v <= bc) continue;
      const cj = Math.floor(k / 4096), fj = k - 4096 * cj;
      // a shared face is seen from the two cells with opposite normals (coplanar boundary faces of neighbours are not)
      const a = normalOf(ci, fi), b = normalOf(cj, fj);
      if (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] > -0.999) continue;
      bc = v; best = [cj, fj];
    }
    return best;
  };
  // T-junctions: a vertex of the partner face missing in this face is inserted on the edge where it lies,
  // in this face and in the other face of the same cell that shares that edge
  let inserted = 0;
  for (let pass = 0; pass < 4; pass++) {
    index(); let changed = false;
    C.forEach((c, ci) => {
      if (!c) return;
      c.faces.forEach((f, fi) => {
        const pr = partnerOf(ci, fi); if (!pr) return;
        const g = C[pr[0]].faces[pr[1]], set = new Set(f);
        for (const id of g) {
          if (set.has(id)) continue;
          const p = at(id, c.ref);
          let bestK = -1, bd = Infinity;
          for (let k = 0; k < f.length; k++) {
            const a = at(f[k], c.ref), b = at(f[(k + 1) % f.length], c.ref);
            const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
            const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / l2));
            const dd = (a[0] + t * ab[0] - p[0]) ** 2 + (a[1] + t * ab[1] - p[1]) ** 2 + (a[2] + t * ab[2] - p[2]) ** 2;
            if (dd < bd) { bd = dd; bestK = k; }
          }
          if (bd > (1e-6 * Lm) ** 2) continue; // not on an edge: leave it
          const A = f[bestK], B = f[(bestK + 1) % f.length];
          f.splice(bestK + 1, 0, id); set.add(id);
          c.faces.forEach((o, oi) => { // the other face of this cell along edge A-B (traversed B -> A)
            if (oi === fi) return;
            for (let k = 0; k < o.length; k++) if (o[k] === B && o[(k + 1) % o.length] === A) { o.splice(k + 1, 0, id); break; }
          });
          inserted++; changed = true;
        }
      });
    });
    if (!changed) break;
  }
  // identical vertex lists, reversed, starting with the best-conditioned triplet
  index();
  const done = new Set(); let pairs = 0;
  C.forEach((c, ci) => {
    if (!c) return;
    c.faces.forEach((f, fi) => {
      if (done.has(ci + ':' + fi)) return;
      const pr = partnerOf(ci, fi); if (!pr) return;
      const g = C[pr[0]].faces[pr[1]];
      if (g.length !== f.length || !g.every(id => f.includes(id))) return; // could not be made identical
      const P = f.map(id => at(id, c.ref)); const bk = bestStart(P, true);
      const rot = f.slice(bk).concat(f.slice(0, bk));
      c.faces[fi] = rot;
      const rev = rot.slice().reverse(); // [.., v2, v1, v0] -> start at v2
      const s2 = rev.indexOf(rot[2]);
      C[pr[0]].faces[pr[1]] = rev.slice(s2).concat(rev.slice(0, s2));
      done.add(ci + ':' + fi); done.add(pr[0] + ':' + pr[1]); pairs++;
    });
  });
  // back to {verts, faces} per cell; ids: canonical vertex ids of each face; link: partner [cell, face] or null
  const links = C.map((c, ci) => c ? c.faces.map((f, fi) => partnerOf(ci, fi)) : null);
  C.forEach((c, ci) => {
    if (!c) { cells[ci] = null; return; }
    const loc = new Map(), verts = [];
    const ids = c.faces.map(f => f.slice());
    const faces = c.faces.map(f => f.map(id => { if (!loc.has(id)) { loc.set(id, verts.length); verts.push(at(id, c.ref)); } return loc.get(id); }));
    cells[ci] = { verts, faces, ids, link: links[ci] };
  });
  return { pairs, inserted };
}

// Core of a glued cell from its eroded cell E (list of convex polygons, points) and its polygons G (each inside one face
// of E, same plane). Returns {verts, faces} (closed surface, G faces kept with their exact vertex order) or null.
function ringCore(E, Gs, cen, size) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const tol = 1e-9 * size, verts = [];
  const vid = p => { for (let k = 0; k < verts.length; k++) { const q = verts[k]; if (Math.abs(q[0] - p[0]) < tol && Math.abs(q[1] - p[1]) < tol && Math.abs(q[2] - p[2]) < tol) return k; } verts.push(p); return verts.length - 1; };
  const newell = P => { let n = [0, 0, 0]; for (let k = 0; k < P.length; k++) { const a = P[k], b = P[(k + 1) % P.length]; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); } const l = Math.hypot(...n); return l > 0 ? n.map(x => x / l) : null; };
  const gInfo = Gs.map(P => ({ P, n: newell(P), used: false }));
  const faces = [], isG = [];
  for (const F0 of E) {
    if (F0.length < 3) continue;
    let F = F0, n = newell(F); if (!n) continue;
    const fc = F.reduce((a, p) => [a[0] + p[0] / F.length, a[1] + p[1] / F.length, a[2] + p[2] / F.length], [0, 0, 0]);
    if (dot(n, sub(fc, cen)) < 0) { F = F.slice().reverse(); n = n.map(x => -x); } // outward
    const d = dot(n, F[0]);
    let g = null, gd = Infinity; // the G lying in this face's plane (closest match: faces can be nearly coplanar)
    for (const q of gInfo) { if (q.used || !q.n || Math.abs(dot(q.n, n)) < 1 - 1e-6) continue; const dm = Math.max(...q.P.map(p => Math.abs(dot(n, p) - d)), Math.abs(1 - Math.abs(dot(q.n, n))) * size); if (dm < 1e-7 * size && dm < gd) { gd = dm; g = q; } }
    const outer = F.map(vid);
    if (!g) { faces.push(outer); isG.push(false); continue; }
    g.used = true;
    // G outward like the face; if reversed, keep its well-conditioned triplet first: (v2, v1, v0, ...)
    let gp = g.P; if (dot(g.n, n) < 0) { const r = g.P.slice().reverse(), s2 = r.indexOf(g.P[2]); gp = r.slice(s2).concat(r.slice(0, s2)); }
    const inner = gp.map(vid);
    faces.push(inner); isG.push(true);
    // ring = outline minus G, as convex pieces: piece k = outline ∩ (outside edge k of G) ∩ (inside edges 0..k-1)
    const c = gp.reduce((acc, p) => [acc[0] + p[0] / gp.length, acc[1] + p[1] / gp.length, acc[2] + p[2] / gp.length], [0, 0, 0]);
    const ax = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], e1 = crs(n, ax), l1 = Math.hypot(...e1); e1[0] /= l1; e1[1] /= l1; e1[2] /= l1; const e2 = crs(n, e1);
    const to2 = p => { const q = sub(p, c); return [dot(q, e1), dot(q, e2)]; };
    const O2 = dedupe(outer).map(k => ({ p: to2(verts[k]), k })), I2 = inner.map(k => to2(verts[k]));
    const clip = (poly, a, b, keepLeft) => { // keep the side of line a->b (left = inside of the counter-clockwise G)
      const side = q => ((b[0] - a[0]) * (q.p[1] - a[1]) - (b[1] - a[1]) * (q.p[0] - a[0])) * (keepLeft ? 1 : -1);
      const res = [];
      for (let k = 0; k < poly.length; k++) {
        const P = poly[k], Q = poly[(k + 1) % poly.length], sp = side(P), sq = side(Q), eps = 1e-12 * size * size;
        if (sp >= -eps) res.push(P);
        if ((sp > eps && sq < -eps) || (sp < -eps && sq > eps)) { const t = sp / (sp - sq); res.push({ p: [P.p[0] + t * (Q.p[0] - P.p[0]), P.p[1] + t * (Q.p[1] - P.p[1])], k: -1 }); }
      }
      return res;
    };
    for (let k = 0; k < I2.length; k++) {
      let piece = clip(O2, I2[k], I2[(k + 1) % I2.length], false);
      for (let j = 0; j < k && piece.length >= 3; j++) piece = clip(piece, I2[j], I2[(j + 1) % I2.length], true);
      if (piece.length < 3) continue;
      let ar2 = 0; for (let j = 0; j < piece.length; j++) { const P = piece[j].p, Q = piece[(j + 1) % piece.length].p; ar2 += P[0] * Q[1] - P[1] * Q[0]; }
      if (ar2 < 1e-12 * size * size) continue;
      const ids = dedupe(piece.map(q => {
        if (q.k >= 0) return q.k;
        for (const kk of inner) { const w = to2(verts[kk]); if (Math.abs(w[0] - q.p[0]) < tol && Math.abs(w[1] - q.p[1]) < tol) return kk; }
        return vid([c[0] + q.p[0] * e1[0] + q.p[1] * e2[0], c[1] + q.p[0] * e1[1] + q.p[1] * e2[1], c[2] + q.p[0] * e1[2] + q.p[1] * e2[2]]);
      }));
      if (ids.length >= 3) { faces.push(ids); isG.push(false); }
    }
  }
  if (gInfo.some(q => !q.used)) { (globalThis.__rf = globalThis.__rf || {}).unused = (globalThis.__rf.unused || 0) + 1; if (false) { globalThis.__rd1 = 1; const q = gInfo.find(q => !q.used); console.log('unused G', E.length, 'faces; G n', q.n, 'E normals/dists', JSON.stringify(E.map(F => { const n = newell(F); return n && [n.map(x => +x.toFixed(4)), +(dot(n, q.P[0]) - dot(n, F[0])).toExponential(2)]; }))); } return null; }
  // T-junctions in the non-G faces, best-conditioned triplet first
  const nonG = faces.filter((f, k) => !isG[k]);
  const fixed = fixTJunctions(verts, nonG, 1e-7 * size).map(f => rotateTo(f, bestStart(f.map(k => verts[k]))));
  let j = 0; const all = faces.map((f, k) => isG[k] ? f : fixed[j++]);
  // watertight: closed once every vertex lying on an edge is counted in it (T-junctions between two G faces remain:
  // their vertices are collinear on the common edge, the surface has no gap)
  if (!geomClosed(verts, all, 1e-7 * size)) { (globalThis.__rf = globalThis.__rf || {}).open = (globalThis.__rf.open || 0) + 1; if (globalThis.__hook && !globalThis.__rd5) { globalThis.__rd5 = 1; const F = fixTJunctions(verts, all, 1e-7 * size); const de = new Map(); F.forEach((f, fi) => f.forEach((a, k) => { const key = a + '>' + f[(k + 1) % f.length]; de.set(key, (de.get(key) || []).concat(fi)); })); console.log('dup', JSON.stringify([...de].filter(([k, v]) => v.length > 1).slice(0, 5)), 'open', JSON.stringify([...de.keys()].filter(k => { const [a, b] = k.split('>'); return !de.has(b + '>' + a); }).slice(0, 10)), 'nv', verts.length, 'nf', F.length, 'E', E.length, 'G', Gs.length, 'f0', JSON.stringify(all[0]), 'f1', JSON.stringify(all[1]), 'isG', isG.slice(0, 3), 'f18', JSON.stringify(all[18])); } return null; }
  return { verts, faces: all };
}
function geomClosed(verts, faces, tol) { return closedSurface(verts.length, fixTJunctions(verts, faces, tol)); }
function dedupe(L) { const o = []; for (const k of L) if (o[o.length - 1] !== k) o.push(k); while (o.length > 1 && o[0] === o[o.length - 1]) o.pop(); return o; }

// ---------- glued sphero-polyhedral cells ----------
// cells: output of conformalCells (exact tessellation). Each cell becomes a sphero-polyhedron of radius r inside its
// Voronoi cell. A face shared by cells A and B becomes the same polygon G (the common face shrunk in its plane so that
// the cores stay convex) placed at -r on A's side and +r on B's side: the two core faces are exact translates
// (same vertices, same area, parallel), their vertices are 2r apart (dn = 0). The core is the convex hull of all
// these polygons (bevel faces fill the edges and corners).
export function gluedCells(cells, r) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], unit = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const ek = (u, v) => u < v ? u + ',' + v : v + ',' + u;
  // outward normals and the eroded core of each cell (every face plane moved inward by r)
  const info = cells.map(c => {
    if (!c) return null;
    const cen = c.verts.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0]).map(x => x / c.verts.length);
    const nrm = [], dd = [];
    c.faces.forEach(f => {
      const P = f.map(i => c.verts[i]); const n = [0, 0, 0];
      for (let k = 0; k < P.length; k++) { const a = P[k], b = P[(k + 1) % P.length]; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); }
      const fc = P.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0]).map(x => x / P.length);
      let u = unit(n); if (dt(u, sub(fc, cen)) < 0) u = u.map(x => -x);
      nrm.push(u); dd.push(P.reduce((m, p) => Math.max(m, dt(u, p)), -Infinity));
    });
    let poly = c.faces.map(f => f.map(i => c.verts[i].slice()));
    for (let k = 0; k < nrm.length && poly.length >= 4; k++) poly = clipPoly(poly, nrm[k], dd[k] - r);
    const ecore = poly;
    // face of the core lying on each (moved) plane
    const core = nrm.map((u, k) => {
      if (poly.length < 4) return null;
      let best = null, bd = Infinity;
      for (const f of poly) { if (f.length < 3) continue; const err = Math.max(...f.map(p => Math.abs(dt(u, p) - (dd[k] - r)))); if (err < bd) { bd = err; best = f; } }
      return best && bd < 1e-9 * (1 + Math.abs(dd[k])) ? best : null;
    });
    return { nrm, dd, core, ecore, cen };
  });
  // intersection of two convex polygons lying in the same plane (normal n)
  const inter = (P, Q, n) => {
    let poly = P.map(p => p.slice());
    const qc = Q.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0]).map(x => x / Q.length);
    for (let k = 0; k < Q.length && poly.length >= 3; k++) {
      const a = Q[k], b = Q[(k + 1) % Q.length];
      let m = unit(crs(n, sub(b, a))); if (dt(m, sub(qc, a)) < 0) m = m.map(x => -x); // toward the inside of Q
      const val = p => dt(m, sub(p, a));
      const out = [];
      for (let j = 0; j < poly.length; j++) {
        const p = poly[j], q = poly[(j + 1) % poly.length], vp = val(p), vq = val(q);
        if (vp >= 0) out.push(p);
        if ((vp >= 0) !== (vq >= 0)) { const t = vp / (vp - vq); out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]), p[2] + t * (q[2] - p[2])]); }
      }
      // drop near-duplicate points
      poly = out.filter((p, j) => { const q = out[(j + 1) % out.length]; return Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) > 1e-12 * (1 + Math.abs(p[0]) + Math.abs(p[1]) + Math.abs(p[2])); });
    }
    return poly.length >= 3 ? poly : null;
  };
  // polygons G per cell face (computed once per shared face)
  const G = cells.map(c => c ? c.faces.map(() => null) : null);
  let lost = 0; const ist = [];
  const polyAreaPts = P => { const n = [0, 0, 0]; for (let k = 1; k + 1 < P.length; k++) { const w = crs(sub(P[k], P[0]), sub(P[k + 1], P[0])); n[0] += w[0]; n[1] += w[1]; n[2] += w[2]; } return Math.hypot(...n) / 2; };
  const orient = (P, n) => { // outward (counter-clockwise around n), best-conditioned first triplet
    const nn = [0, 0, 0]; for (let k = 0; k < P.length; k++) { const a = P[k], b = P[(k + 1) % P.length]; nn[0] += (a[1] - b[1]) * (a[2] + b[2]); nn[1] += (a[2] - b[2]) * (a[0] + b[0]); nn[2] += (a[0] - b[0]) * (a[1] + b[1]); }
    if (dt(nn, n) < 0) P = P.slice().reverse();
    return rotateTo(P, bestStart(P, true));
  };
  cells.forEach((c, ci) => {
    if (!c) return;
    c.faces.forEach((f, fi) => {
      if (G[ci][fi]) return;
      const I = info[ci], n = I.nrm[fi], lk = c.link[fi], gA0 = I.core[fi];
      if (!gA0) { lost++; G[ci][fi] = 'none'; return; }
      if (!lk || !cells[lk[0]]) { G[ci][fi] = { pts: orient(gA0, n), partner: null }; return; }
      const cb = cells[lk[0]], gB0 = info[lk[0]].core[lk[1]];
      // periodic shift between the two cells' frames (same canonical vertex)
      const id0 = c.ids[fi][0], jb = cb.ids[lk[1]].indexOf(id0);
      const sh = jb >= 0 ? sub(cb.verts[cb.faces[lk[1]][jb]], c.verts[f[0]]) : [0, 0, 0];
      // common polygon: A's core face intersected with B's core face brought to A's side
      const g = gB0 ? inter(gA0, gB0.map(p => [p[0] - sh[0] - 2 * r * n[0], p[1] - sh[1] - 2 * r * n[1], p[2] - sh[2] - 2 * r * n[2]]), n) : null;
      if (!g) { lost++; G[ci][fi] = { pts: orient(gA0, n), partner: null }; if (gB0) G[lk[0]][lk[1]] = { pts: orient(gB0, info[lk[0]].nrm[lk[1]]), partner: null }; else G[lk[0]][lk[1]] = 'none'; return; }
      const gA = orient(g, n);
      G[ci][fi] = { pts: gA, partner: lk };
      { // interface statistics (as tess2rockable: kn = E <A_ij> / <L_ij>)
        const A0 = polyAreaPts(f.map(i => c.verts[i])), Ag = polyAreaPts(gA), cj = info[lk[0]].cen;
        const Lc = Math.hypot(cj[0] - sh[0] - I.cen[0], cj[1] - sh[1] - I.cen[1], cj[2] - sh[2] - I.cen[2]);
        ist.push([A0, Ag, Lc]);
      }
      // B side: +2r n, reversed (outward for B), starting with the same triplet (v2, v1, v0, ...)
      const rev = gA.map(p => [p[0] + 2 * r * n[0] + sh[0], p[1] + 2 * r * n[1] + sh[1], p[2] + 2 * r * n[2] + sh[2]]).reverse();
      const s2 = rev.length - 3;
      G[lk[0]][lk[1]] = { pts: rev.slice(s2).concat(rev.slice(0, s2)), partner: [ci, fi] };
    });
  });
  // cores: convex hull of the polygons G of the cell (bevel faces fill the edges and corners). The hull is computed on
  // slightly perturbed points (general position, robust), its triangles are then used with the exact points.
  let missing = 0, skipped = 0, openCells = 0, ringFail = 0;
  const out = cells.map((c, ci) => {
    if (!c) return null;
    const pts = [], owners = [], polys = [];
    let size = 0; G[ci].forEach(g => { if (g && g !== 'none') for (const p of g.pts) size = Math.max(size, Math.hypot(...sub(p, info[ci].cen))); });
    const tol = 1e-10 * (size || 1);
    G[ci].forEach(g => {
      if (!g || g === 'none') return;
      const q = polys.length;
      polys.push(g.pts.map(p => {
        for (let k = 0; k < pts.length; k++) { const o = pts[k]; if (Math.abs(o[0] - p[0]) + Math.abs(o[1] - p[1]) + Math.abs(o[2] - p[2]) < tol) { owners[k].add(q); return k; } }
        pts.push(p); owners.push(new Set([q])); return pts.length - 1;
      }));
    });
    if (pts.length < 4 || polys.length < 3) return null;
    const cen = info[ci].cen;
    // preferred core: the eroded cell itself (closed and convex); each of its faces that carries a polygon G is split
    // into G (kept exactly, it must match its partner) and a ring of triangles between G and the face outline
    {
      const r = ringCore(info[ci].ecore, polys.map(ids => ids.map(k => pts[k])), cen, size);
      if (r) { const ipE = indexPoly(info[ci].ecore, 1e-12); return { verts: r.verts, faces: r.faces, massFaces: ipE.faces, massVerts: ipE.verts }; }
      ringFail++;
    }
    let seed = 12345 + ci; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
    const amp = 1e-8 * size;
    let h; try { h = convexHullTris(pts.map(p => [p[0] - cen[0] + amp * rnd(), p[1] - cen[1] + amp * rnd(), p[2] - cen[2] + amp * rnd()]), 1e-12); } catch (e) { if (globalThis.__hook) console.log("hull err", e.message, pts.length); return null; }
    const verts = h.orig.map(o => pts[o]);
    const hullIdx = new Map(); h.orig.forEach((o, k) => hullIdx.set(o, k));
    const vid = o => { if (!hullIdx.has(o)) { missing++; hullIdx.set(o, verts.length); verts.push(pts[o]); } return hullIdx.get(o); };
    const faces = polys.map(ids => ids.map(vid));
    // hull triangles covered by a polygon G: their three vertices belong to the same polygon
    const others = h.tris.filter(t => { const [A, B, C] = t.map(k => owners[h.orig[k]]); return ![...A].some(q => B.has(q) && C.has(q)); });
    for (const t of others) if (Math.hypot(...crs(sub(verts[t[1]], verts[t[0]]), sub(verts[t[2]], verts[t[0]]))) > 1e-12 * size * size) faces.push(t.slice());
    if (!geomClosed(verts, faces, 1e-7 * size)) openCells++;
    // mass properties from the eroded cell (watertight and robust; it differs from the core only by thin slivers)
    const ipE = indexPoly(info[ci].ecore, 1e-12);
    return { verts, faces, massFaces: ipE.faces, massVerts: ipE.verts };
  });
  if (globalThis.__hook) console.log('glued cores: ring failures', ringFail, JSON.stringify(globalThis.__rf), 'open', openCells);
  const ms = k => { const m = ist.reduce((a, x) => a + x[k], 0) / (ist.length || 1); return [m, Math.sqrt(ist.reduce((a, x) => a + (x[k] - m) ** 2, 0) / (ist.length || 1))]; };
  const iStats = ist.length ? { n: ist.length, A: ms(0), Ag: ms(1), L: ms(2) } : null;
  return { cells: out, lost, missing, skipped, openCells, ringFail, iStats };
}

// ---------- Voronoi / Laguerre cell core (shared by the main thread and the Web Workers) ----------
// o: {d, isMesh, per, L, field, fieldMin, spacing, w, wMax, conformal, N, seeds}
export function voronoiCore(o) {
  const { d, isMesh, per, L, field, fieldMin, spacing, w, conformal, N, seeds } = o;
  let { wMax } = o;
  // Laguerre with imposed volumes: the weights change between iterations
  const setWeights = wn => { w.set(wn); wMax = 0; for (let i = 0; i < N; i++) if (w[i] > wMax) wMax = w[i]; };
  const cellOf = (i, offset, wallOffset) => {
    const x = seeds[3 * i], y = seeds[3 * i + 1], z = seeds[3 * i + 2];
    const lo = [0, 1, 2].map(k => per[k] ? seeds[3 * i + k] - L[k] / 2 : wallOffset);
    const hi = [0, 1, 2].map(k => per[k] ? seeds[3 * i + k] + L[k] / 2 : L[k] - wallOffset);
    let poly = boxPoly(lo, hi);
    let maxR2 = 0;
    const upd = () => { maxR2 = 0; for (const f of poly) for (const p of f) { const dx = p[0] - x, dy = p[1] - y, dz = p[2] - z; const r2 = dx * dx + dy * dy + dz * dz; if (r2 > maxR2) maxR2 = r2; } };
    upd();
    // neighbours by growing shells, sorted by distance
    const Lmax = Math.max(...L);
    let r0 = 0, reach = 2.5 * (field ? Math.cbrt(Math.PI / 6) * field(x, y, z) : spacing) + Math.sqrt(wMax);
    for (;;) {
      const cand = [];
      const r02 = r0 * r0, re2 = reach * reach;
      grid.query(seeds, x, y, z, reach, (j, dx, dy, dz) => {
        const d2 = dx * dx + dy * dy + dz * dz;
        if (j !== i && d2 <= re2 && d2 > r02) cand.push([d2, j, -dx, -dy, -dz]);
        else if (j !== i && r0 === 0 && d2 === 0) cand.push([1e-30, j, 1e-15, 0, 0]);
      });
      cand.sort((a, b) => a[0] - b[0]);
      let done = false;
      for (const [d2, j, dx, dy, dz] of cand) {
        const dist = Math.sqrt(d2);
        const planeDist = (d2 + w[i] - wMax) / (2 * dist); // closest possible plane for this and further neighbours
        const pdo = planeDist - offset; // the plane is shifted toward the seed by the offset
        if (pdo > 0 && pdo * pdo > maxR2) { done = true; break; }
        const nx = dx / dist, ny = dy / dist, nz = dz / dist;
        const pd = (d2 + w[i] - w[j]) / (2 * dist) - offset; // distance from seed i to the (shifted) radical plane
        poly = clipPoly(poly, [nx, ny, nz], nx * x + ny * y + nz * z + pd);
        if (poly.length < 4) return null;
        upd();
      }
      if (done) break;
      const bound = (reach * reach + w[i] - wMax) / (2 * reach) - offset;
      if ((bound > 0 && bound * bound > maxR2) || reach > Lmax) break;
      r0 = reach; reach *= 1.6;
    }
    const Rc = Math.sqrt(maxR2);
    if (isMesh && d.convex && conformal) {
      // convex volume: exact intersection with the half-spaces of the nearby facets, so that two neighbouring
      // cells clip their common face in exactly the same way (needed for glued cells)
      const planes = [];
      d.near(x, y, z, Rc + wallOffset, k => planes.push(k));
      for (const k of planes) {
        const nx = d.N[3 * k], ny = d.N[3 * k + 1], nz = d.N[3 * k + 2], lim = d.D[k] - wallOffset;
        let out = false; for (const f of poly) { for (const p of f) if (nx * p[0] + ny * p[1] + nz * p[2] > lim + 1e-12 * spacing) { out = true; break; } if (out) break; }
        if (!out) continue;
        poly = clipPoly(poly, [nx, ny, nz], lim);
        if (poly.length < 4) return null;
      }
      upd();
    } else if (isMesh && !(d.inside(x, y, z) && d.dist(x, y, z, Rc + wallOffset * 1.5 + 1e-12) >= Rc + wallOffset * 1.5)) {
      // Clip only where the cell leaves the volume: take the farthest outside point of the cell (vertices and
      // points along edges), find where the segment from the seed leaves the volume, cut by the local face; repeat.
      for (let iter = 0; iter < 200; iter++) {
        let worst = -1, wp = null;
        for (const f of poly) for (let m = 0; m < f.length; m++) {
          // vertices, and points along the edges (an edge can cross a notch of a concave volume)
          const a = f[m], b = f[(m + 1) % f.length];
          for (let s = 0; s < 4; s++) {
            const t = s / 4, p = s ? [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])] : a;
            const r2 = (p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2;
            if (r2 <= worst || d.inside(p[0], p[1], p[2])) continue;
            worst = r2; wp = p;
          }
        }
        if (!wp) break;
        if (iter === 199) return null; // could not bring the cell inside
        {
          let lo = 0, hi = 1;
          for (let b = 0; b < 30; b++) { const t = 0.5 * (lo + hi); if (d.inside(x + t * (wp[0] - x), y + t * (wp[1] - y), z + t * (wp[2] - z))) lo = t; else hi = t; }
          const q = [x + lo * (wp[0] - x), y + lo * (wp[1] - y), z + lo * (wp[2] - z)];
          const cq = d.closest(q[0], q[1], q[2]); const kq = cq ? cq.tri : -1;
          let ux, uy, uz;
          if (kq >= 0 && d.N[3 * kq] * (wp[0] - q[0]) + d.N[3 * kq + 1] * (wp[1] - q[1]) + d.N[3 * kq + 2] * (wp[2] - q[2]) > 0 &&
            d.N[3 * kq] * (x - q[0]) + d.N[3 * kq + 1] * (y - q[1]) + d.N[3 * kq + 2] * (z - q[2]) < 0) { ux = d.N[3 * kq]; uy = d.N[3 * kq + 1]; uz = d.N[3 * kq + 2]; }
          else { const l = Math.hypot(wp[0] - x, wp[1] - y, wp[2] - z) || 1; ux = (wp[0] - x) / l; uy = (wp[1] - y) / l; uz = (wp[2] - z) / l; }
          poly = clipPoly(poly, [ux, uy, uz], ux * q[0] + uy * q[1] + uz * q[2] - wallOffset);
        }
        if (poly.length < 4) return null;
        upd();
      }
      if (wallOffset > 0) { // keep every vertex at least `wallOffset` away from the surface
        const done = new Set();
        for (let pass = 0; pass < 8; pass++) {
          let changed = false;
          for (const f of poly) for (const p of f) {
            if (d.dist(p[0], p[1], p[2], wallOffset) >= wallOffset * (1 - 1e-6)) continue;
            const c = d.closest(p[0], p[1], p[2]); if (!c) continue;
            const k = c.tri;
            if (!done.has(k) && d.N[3 * k] * x + d.N[3 * k + 1] * y + d.N[3 * k + 2] * z < d.D[k] - wallOffset) { done.add(k); poly = clipPoly(poly, [d.N[3 * k], d.N[3 * k + 1], d.N[3 * k + 2]], d.D[k] - wallOffset); }
            else { // curved region: cut perpendicular to the closest direction
              const ux = p[0] - c[0], uy = p[1] - c[1], uz = p[2] - c[2], l = Math.hypot(ux, uy, uz);
              if (l < 1e-14) continue;
              let nx = ux / l, ny = uy / l, nz = uz / l;
              if (nx * (x - c[0]) + ny * (y - c[1]) + nz * (z - c[2]) > 0) { nx = -nx; ny = -ny; nz = -nz; } // keep the seed's side
              poly = clipPoly(poly, [nx, ny, nz], nx * c[0] + ny * c[1] + nz * c[2] - wallOffset);
            }
            if (poly.length < 4) return null;
            changed = true; break;
          }
          if (!changed) break;
        }
        upd();
      }
    }
    return poly;
  };
  const grid = new Grid(L, field ? Math.max(Math.cbrt(Math.PI / 6) * fieldMin, spacing / 3) : spacing, per, N);
  const centroid = poly => {
    const ip = indexPoly(poly); let V = 0, c = [0, 0, 0]; const o = ip.verts[0];
    for (const f of ip.faces) for (let k = 1; k + 1 < f.length; k++) {
      const a = ip.verts[f[0]], b = ip.verts[f[k]], cc = ip.verts[f[k + 1]];
      const ax = a[0] - o[0], ay = a[1] - o[1], az = a[2] - o[2], bx = b[0] - o[0], by = b[1] - o[1], bz = b[2] - o[2], cx = cc[0] - o[0], cy = cc[1] - o[1], cz = cc[2] - o[2];
      const det = ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
      // with a size field, weight by the density 1/size^5 (centroidal Voronoi cells then have a diameter ~ size)
      const wgt = field ? det * field(o[0] + (ax + bx + cx) / 4, o[1] + (ay + by + cy) / 4, o[2] + (az + bz + cz) / 4) ** -5 : det;
      V += wgt; c[0] += wgt * (ax + bx + cx); c[1] += wgt * (ay + by + cy); c[2] += wgt * (az + bz + cz);
    }
    return [o[0] + c[0] / (4 * V), o[1] + c[1] / (4 * V), o[2] + c[2] / (4 * V)];
  };
  const rebuild = () => { grid.clear(); for (let i = 0; i < N; i++) grid.insert(i, seeds[3 * i], seeds[3 * i + 1], seeds[3 * i + 2]); };
  const locSize = (x, y, z) => field ? Math.cbrt(Math.PI / 6) * field(x, y, z) : spacing;
  // one Lloyd step for seeds i0..i1-1 (over-relaxed by omega), new positions in out; returns the largest move / local size
  const lloydRange = (i0, i1, omega, out) => {
    let maxMove = 0;
    for (let i = i0; i < i1; i++) {
      const s = [seeds[3 * i], seeds[3 * i + 1], seeds[3 * i + 2]];
      out.set(s, 3 * (i - i0));
      const poly = cellOf(i, 0, 0); if (!poly) continue;
      const c = centroid(poly);
      if (!c.every(Number.isFinite)) continue;
      if (isMesh && !d.inside(c[0], c[1], c[2])) continue;
      let p = c;
      if (omega !== 1) {
        p = [0, 1, 2].map(k => s[k] + omega * (c[k] - s[k]));
        const out_ = isMesh ? !d.inside(p[0], p[1], p[2]) : p.some((v, k) => !per[k] && (v < 0 || v > L[k]));
        if (out_) p = c;
      }
      for (let k = 0; k < 3; k++) { let v = p[k]; if (per[k]) { v %= L[k]; if (v < 0) v += L[k]; } out[3 * (i - i0) + k] = v; }
      const mv = Math.hypot(c[0] - s[0], c[1] - s[1], c[2] - s[2]) / locSize(s[0], s[1], s[2]);
      maxMove += mv * mv; // sum of squared relative moves
    }
    return maxMove;
  };
  // volume and centroid of the cells i0..i1-1 (Laguerre with imposed volumes): out = [V, cx, cy, cz] per cell
  const volRange = (i0, i1, out) => {
    for (let i = i0; i < i1; i++) {
      const k = 4 * (i - i0); out[k] = 0; out[k + 1] = seeds[3 * i]; out[k + 2] = seeds[3 * i + 1]; out[k + 3] = seeds[3 * i + 2];
      const poly = cellOf(i, 0, 0); if (!poly) continue;
      // fan of tetrahedra from one vertex (faces are convex and consistently oriented)
      const o = poly[0][0]; let V = 0, cx = 0, cy = 0, cz = 0;
      for (const f of poly) for (let m = 1; m + 1 < f.length; m++) {
        const a = f[0], b = f[m], c = f[m + 1];
        const ax = a[0] - o[0], ay = a[1] - o[1], az = a[2] - o[2], bx = b[0] - o[0], by = b[1] - o[1], bz = b[2] - o[2], qx = c[0] - o[0], qy = c[1] - o[1], qz = c[2] - o[2];
        const det = ax * (by * qz - bz * qy) - ay * (bx * qz - bz * qx) + az * (bx * qy - by * qx);
        V += det; cx += det * (ax + bx + qx); cy += det * (ay + by + qy); cz += det * (az + bz + qz);
      }
      if (!(Math.abs(V) > 0)) continue;
      out[k] = Math.abs(V) / 6; out[k + 1] = o[0] + cx / (4 * V); out[k + 2] = o[1] + cy / (4 * V); out[k + 3] = o[2] + cz / (4 * V);
    }
  };
  return { seeds, rebuild, cellOf, centroid, lloydRange, locSize, setWeights, volRange };
}

// ---------- pool of Web Workers for the Voronoi cells (falls back to the main thread) ----------
const WORKER_URL = './vworker.js?v=1796976003';
async function makePool(init) {
  if (typeof Worker === 'undefined' || typeof navigator === 'undefined') return null;
  const nw = Math.min(8, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
  if (nw < 2) return null;
  const workers = [];
  try {
    for (let k = 0; k < nw; k++) workers.push(new Worker(new URL(WORKER_URL, import.meta.url), { type: 'module' }));
    await Promise.all(workers.map(wk => new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('timeout')), 15000);
      wk.onmessage = e => { clearTimeout(t); e.data && e.data.type === 'ready' ? res() : rej(new Error(e.data && e.data.error || 'init')); };
      wk.onerror = e => { clearTimeout(t); rej(new Error(e.message || 'worker error')); };
      wk.postMessage({ type: 'init', ...init });
    })));
  } catch (e) { workers.forEach(wk => wk.terminate()); console.warn('Web Workers indisponibles, calcul sur un seul cœur :', e.message); return null; }
  // run(jobs, onDone): jobs = array of messages, dispatched to idle workers; onDone(result, job) for each
  const run = (jobs, onDone) => new Promise((res, rej) => {
    let next = 0, busy = 0, failed = false;
    const feed = wk => {
      if (failed) return;
      if (control.cancel) { failed = true; rej(new Error('Génération annulée')); return; }
      if (next >= jobs.length) { if (busy === 0) res(); return; }
      const job = jobs[next++]; busy++;
      wk.onmessage = e => { busy--; if (e.data.error) { failed = true; rej(new Error(e.data.error)); return; } onDone(e.data, job); feed(wk); if (next >= jobs.length && busy === 0) res(); };
      wk.onerror = e => { failed = true; rej(new Error(e.message || 'worker error')); };
      wk.postMessage(job);
    };
    workers.forEach(feed);
  });
  return { n: nw, run, close: () => workers.forEach(wk => wk.terminate()) };
}

// estimated number of cells of a size field (Monte Carlo), for the live hint
export function estimateCells(items, domain, rng) {
  const field = makeSizeField(items, domainBox(domain)); if (!field) return 0;
  const d = domain.type === 'mesh' ? domain : domain, t3 = [0, 0, 0]; let acc = 0, m = 0;
  for (let k = 0; k < 4000; k++) { if (!randomInside(d, [false, false, false], 0, rng, t3)) break; const sz = field(t3[0], t3[1], t3[2]); acc += 1 / (Math.PI / 6 * sz ** 3); m++; }
  return Math.round(domainVolume(domain) * acc / Math.max(1, m));
}

// Clipping can leave vertices a hair apart (a plane passing almost through a vertex), hence tiny or open faces.
// A convex cell is rebuilt as the convex hull of its welded vertices: closed, consistently oriented, coplanar
// faces merged, and each face starting with its best-conditioned triplet (solvers take the normal from the first 3 vertices).
// insert in each face edge the vertices that lie on it (T-junctions left by coplanar merging), so that every
// directed edge has exactly one opposite edge (closed surface)
function fixTJunctions(V, faces, tol) {
  const out = [];
  for (const f of faces) {
    const g = [];
    for (let k = 0; k < f.length; k++) {
      const a = f[k], b = f[(k + 1) % f.length], A = V[a], B = V[b];
      const ab = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
      g.push(a);
      if (!(l2 > 0)) continue;
      const on = [];
      for (let q = 0; q < V.length; q++) {
        if (q === a || q === b || f.includes(q)) continue;
        const P = V[q], t = ((P[0] - A[0]) * ab[0] + (P[1] - A[1]) * ab[1] + (P[2] - A[2]) * ab[2]) / l2;
        if (t <= 1e-9 || t >= 1 - 1e-9) continue;
        const d2 = (A[0] + t * ab[0] - P[0]) ** 2 + (A[1] + t * ab[1] - P[1]) ** 2 + (A[2] + t * ab[2] - P[2]) ** 2;
        if (d2 < tol * tol) on.push([t, q]);
      }
      on.sort((x, y) => x[0] - y[0]); for (const [, q] of on) g.push(q);
    }
    out.push(g);
  }
  return out;
}
function closedSurface(nv, faces) {
  const de = new Set(); let ne = 0;
  for (const f of faces) for (let k = 0; k < f.length; k++) { const key = f[k] * 1e6 + f[(k + 1) % f.length]; if (de.has(key)) return false; de.add(key); ne++; }
  for (const key of de) { const a = Math.floor(key / 1e6), b = key - a * 1e6; if (!de.has(b * 1e6 + a)) return false; }
  return nv - ne / 2 + faces.length === 2;
}
function cleanConvexCell(verts, tol) {
  const pts = [];
  for (const v of verts) if (!pts.some(p => Math.abs(p[0] - v[0]) < tol && Math.abs(p[1] - v[1]) < tol && Math.abs(p[2] - v[2]) < tol)) pts.push(v);
  if (pts.length < 4) return { verts, faces: [] };
  // hull of slightly perturbed points (robust against near-coplanar points), then the exact points
  const c0 = [0, 1, 2].map(k => pts.reduce((a, p) => a + p[k], 0) / pts.length), size = Math.max(...pts.map(p => Math.hypot(p[0] - c0[0], p[1] - c0[1], p[2] - c0[2])));
  let seed = 98765 + pts.length; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  let h; try { h = convexHullTris(pts.map(p => [p[0] - c0[0] + 1e-8 * size * rnd(), p[1] - c0[1] + 1e-8 * size * rnd(), p[2] - c0[2] + 1e-8 * size * rnd()]), 1e-12); } catch (e) { return { verts: [], faces: [] }; }
  const V = h.orig.map(o => pts[o]), h0 = h;
  // group the hull triangles by plane; each face = the group's vertices ordered around their centre
  const groups = [];
  const tris = h.tris.map(t => {
    const [a, b, c] = t.map(k => V[k]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n);
    return { t, n: l > 0 ? n.map(x => x / l) : null, l };
  }).filter(q => q.n).sort((x, y) => y.l - x.l); // largest first: they give the best plane
  for (const { t, n } of tris) {
    let g = groups.find(q => q.n[0] * n[0] + q.n[1] * n[1] + q.n[2] * n[2] > 0.9 && t.every(k => Math.abs(q.n[0] * V[k][0] + q.n[1] * V[k][1] + q.n[2] * V[k][2] - q.d) < 1e-2 * tol));
    if (!g) { const a = V[t[0]]; groups.push(g = { n, d: n[0] * a[0] + n[1] * a[1] + n[2] * a[2], ids: new Set() }); }
    for (const k of t) g.ids.add(k);
  }
  // every hull vertex lying on a group's plane belongs to that face (collinear points on its edges)
  for (const g of groups) V.forEach((p, k) => { if (Math.abs(g.n[0] * p[0] + g.n[1] * p[1] + g.n[2] * p[2] - g.d) < 1e-2 * tol) g.ids.add(k); });
  const polys = groups.map(g => {
    const ids = [...g.ids], c = [0, 0, 0]; for (const k of ids) for (let j = 0; j < 3; j++) c[j] += V[k][j] / ids.length;
    const ax = Math.abs(g.n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e1 = [g.n[1] * ax[2] - g.n[2] * ax[1], g.n[2] * ax[0] - g.n[0] * ax[2], g.n[0] * ax[1] - g.n[1] * ax[0]], l1 = Math.hypot(...e1); e1[0] /= l1; e1[1] /= l1; e1[2] /= l1;
    const e2 = [g.n[1] * e1[2] - g.n[2] * e1[1], g.n[2] * e1[0] - g.n[0] * e1[2], g.n[0] * e1[1] - g.n[1] * e1[0]];
    const ang = k => { const p = V[k], q = [p[0] - c[0], p[1] - c[1], p[2] - c[2]]; return Math.atan2(q[0] * e2[0] + q[1] * e2[1] + q[2] * e2[2], q[0] * e1[0] + q[1] * e1[1] + q[2] * e1[2]); };
    return ids.map(k => [ang(k), k]).sort((x, y) => x[0] - y[0]).map(x => x[1]); // counter-clockwise around the outward normal
  }).filter(f => f.length >= 3);
  h = { verts: V };
  let F = fixTJunctions(V, polys, tol);
  if (!closedSurface(V.length, F)) { // fallback: the hull triangles, without the zero-area slivers (their middle vertex goes into the neighbour)
    const ar = t => { const [a, b, c] = t.map(k => V[k]); const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; return Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]); };
    F = fixTJunctions(V, h0.tris.filter(t => ar(t) > 1e-9 * size * size), tol);
    if (!closedSurface(V.length, F)) F = h0.tris.map(t => t.slice());
  }
  const faces = F.map(f => rotateTo(f, bestStart(f.map(k => h.verts[k]))));
  return { verts: h.verts, faces };
}

// ---------- 5. Voronoi / Laguerre tessellation with Lloyd relaxation ----------
export async function genVoronoi(cfg, ctx, onProgress) {
  let { domain: d, periodic: per, rng } = ctx;
  if (d.type === 'cylinder' || d.type === 'sphere') d = analyticMesh(d, cfg.facets || (d.type === 'sphere' ? 64 : 128));
  const isMesh = d.type === 'mesh';
  const L = d.L; let N = cfg.n;
  const tk = makeTicker(onProgress);
  let fieldScale = 1;
  let field = !(cfg.weighted && ctx.radii) && cfg.sizePoints && cfg.sizePoints.length ? makeSizeField(cfg.sizePoints, domainBox(ctx.domain)) : null;
  let fieldMin = 0;
  if (field) { // number of cells = integral of 1 / (cell volume) over the domain (Monte Carlo)
    const t3 = [0, 0, 0], S = [];
    for (let k = 0; k < 20000; k++) {
      if (isMesh) { if (!randomInside(d, per, 0, rng, t3)) break; }
      else if (!randomInside(ctx.domain, per, 0, rng, t3)) break;
      S.push(t3[0], t3[1], t3[2]);
    }
    var countCells = f => { let acc = 0, mn = Infinity; const m = S.length / 3; for (let k = 0; k < S.length; k += 3) { const sz = f(S[k], S[k + 1], S[k + 2]); acc += 1 / (Math.PI / 6 * sz ** 3); if (sz < mn) mn = sz; } return { N: Math.round(domainVolume(ctx.domain) * acc / Math.max(1, m)), min: mn }; };
    ({ N, min: fieldMin } = countCells(field));
    if (cfg.sizeRel && cfg.n >= 4) { // relative sizes: scale the field so that it gives the requested number of cells
      // (the gradation depends on the scale: a few fixed-point passes)
      for (let pass = 0; pass < 3; pass++) {
        fieldScale *= Math.cbrt(N / cfg.n);
        field = makeSizeField(cfg.sizePoints, domainBox(ctx.domain), { scale: fieldScale });
        const r = countCells(field); N = r.N; fieldMin = r.min;
      }
      N = Math.round(cfg.n);
    }
    if (N < 4) throw new Error('Les tailles demandées donnent moins de 4 cellules : réduisez-les');
    if (N > (cfg.maxCells || 60000)) throw new Error(`Les tailles demandées donnent ${N} cellules : augmentez-les (60 000 cellules au plus dans le navigateur)`);
  }
  let seeds = new Float64Array(3 * N), w = new Float64Array(N);
  const laguerre = cfg.weighted && ctx.radii;
  if (laguerre) {
    // seeds from an RSA packing of the size distribution -> polydisperse cells
    let r = Array.from(ctx.radii).slice(0, N);
    // only the relative sizes matter: rescale so that the seed spheres fill 30 % of the volume (RSA can place them)
    const vs = r.reduce((a, x) => a + 4 / 3 * Math.PI * x ** 3, 0), kr = Math.cbrt(0.3 * domainVolume(ctx.domain) / vs);
    r = r.map(x => x * kr);
    let sub;
    if (cfg.seedPack === 'front') {
      // tessellation of a dense packing: the cells (radical tessellation) contain the spheres of a front packing
      // the packing fills the domain: the radii are rescaled (one correction pass) to give about N grains
      let kf = Math.cbrt(0.6 / 0.3);
      for (let pass = 0; pass < 3; pass++) {
        const rr = Float64Array.from(r, x => x * kf);
        sub = await genFront({ fill: true, growth: 'bas', randomOrient: false, maxN: Math.round(1.6 * N) }, { ...ctx, radii: rr, shapes: [{ boundR: 1, verts: [[0, 0, 0]] }] }, (f, m) => onProgress && onProgress(0.2 * (pass + f) / 3, 'Germes : ' + m));
        if (Math.abs(sub.n - N) < 0.08 * N) break;
        kf *= Math.cbrt(sub.n / N);
      }
      if (sub.n > seeds.length / 3) { seeds = new Float64Array(3 * sub.n); w = new Float64Array(sub.n); }
    } else sub = await genRSA({ tries: 200, gap: 0, randomOrient: false }, { ...ctx, radii: Float64Array.from(r), shapes: [{ boundR: 1, verts: [[0, 0, 0]] }] }, (f, m) => onProgress && onProgress(0.2 * f, 'Germes : ' + m));
    for (let i = 0; i < sub.n; i++) { seeds.set(sub.pos.subarray(3 * i, 3 * i + 3), 3 * i); w[i] = sub.h[i] ** 2; }
    if (sub.n < 4) throw new Error('Trop peu de germes pondérés ont pu être placés');
    N = sub.n; seeds = seeds.slice(0, 3 * N); w = w.slice(0, N);
  } else {
    const t3 = [0, 0, 0];
    for (let i = 0; i < N; i++) {
      for (let tries = 0; ; tries++) {
        if (isMesh || field) { if (!randomInside(isMesh ? d : ctx.domain, per, 0, rng, t3)) throw new Error('Impossible de placer les germes dans le domaine'); }
        else for (let k = 0; k < 3; k++) t3[k] = rng.next() * L[k];
        // density of seeds proportional to 1 / size^3
        if (!field || tries > 1000 || rng.next() < (fieldMin / field(t3[0], t3[1], t3[2])) ** 3) break;
      }
      seeds.set(t3, 3 * i);
    }
  }
  const spacing = Math.cbrt(L[0] * L[1] * L[2] / N);
  const wMax = laguerre ? Math.max(...w) : 0;
  const core = voronoiCore({ d, isMesh, per, L, field, fieldMin, spacing, w, wMax, conformal: !!cfg.conformal, N, seeds });
  const { cellOf } = core;
  const p0 = laguerre ? 0.2 : 0;
  // workers: only worth it for enough cells
  const pool = N >= 400 ? await makePool({ mesh: isMesh ? { verts: d.verts, tris: d.tris, name: d.name, convex: d.convex } : null, dom: isMesh ? null : d,
    sizePoints: field ? cfg.sizePoints : null, fieldScale, box: domainBox(ctx.domain), o: { per, L, fieldMin, spacing, w, wMax, conformal: !!cfg.conformal, N } }) : null;
  const chunks = () => { const m = Math.max(1, Math.min(N, (pool ? pool.n : 1) * 6)), out = []; for (let k = 0; k < m; k++) { const a = Math.floor(k * N / m), b = Math.floor((k + 1) * N / m); if (b > a) out.push([a, b]); } return out; };
  const shapes = [], pos = new Float64Array(3 * N), q = new Float64Array(4 * N), sIdx = new Uint32Array(N);
  let n = 0;
  const conformal = !!cfg.conformal;
  const cells = new Array(N).fill(null), rMs = new Float64Array(N), locs = new Float64Array(N), offs = new Float64Array(N);
  let lloydDone = 0, volInfo = null;
  const volMatch = !!(laguerre && cfg.volMatch);
  try {
    if (volMatch) {
      // Laguerre with imposed volumes (cell volume proportional to r^3 of its seed): damped fixed point on the
      // weights, w_i += eta (Vt_i^(2/3) - V_i^(2/3)) (semi-discrete optimal transport, Bourne et al. 2020),
      // adaptive step with backtracking. The seeds stay fixed (Lloyd moves fight the weights).
      const Vd = isMesh ? d.volume : domainVolume(ctx.domain);
      let s3 = 0; for (let i = 0; i < N; i++) s3 += w[i] ** 1.5;
      const Vt = new Float64Array(N); for (let i = 0; i < N; i++) Vt[i] = Vd * w[i] ** 1.5 / s3;
      const res = new Float64Array(4 * N);
      const maxIt = Math.max(10, cfg.volIters || 60), tolV = cfg.volTol || 0.02;
      let err = Infinity, eta = 0.7, bestErr = Infinity; const bestW = new Float64Array(w), wPrev = new Float64Array(w), wOld = new Float64Array(N), boost = new Float64Array(N);
      for (let it = 0; it < maxIt; it++) {
        if (pool) await pool.run(chunks().map(([a, b]) => ({ type: 'vol', seeds, w, i0: a, i1: b })), (r, job) => { res.set(r.out, 4 * job.i0); });
        else { core.setWeights(w); core.rebuild(); core.volRange(0, N, res); }
        let e2 = 0, Vs = 0; for (let i = 0; i < N; i++) { Vs += res[4 * i]; e2 += (res[4 * i] / Vt[i] - 1) ** 2; }
        err = Math.sqrt(e2 / N);
        await tk(p0 + (1 - p0) * 0.6 * it / maxIt, `Laguerre à volumes imposés : itération ${it + 1}, écart ${(100 * err).toFixed(1)} %`);
        if (err < tolV) break;
        // backtracking: restore the best weights and shorten the step when the error grows
        if (err > 1.02 * bestErr) { w.set(bestW); wPrev.set(bestW); boost.fill(0); eta *= 0.6; if (eta < 0.02) break; continue; }
        if (err < bestErr) { bestErr = err; bestW.set(w); }
        // volumes are compared after normalisation by the clipped total (domain walls, mesh)
        const kV = Vs > 0 ? Vs / Vd : 1;
        let wMin = Infinity;
        for (let i = 0; i < N; i++) {
          // heavy-ball momentum (0.6) accelerates the slow, diffusive convergence of this Jacobi-like iteration
          wOld[i] = w[i];
          w[i] += eta * (Math.cbrt(kV * Vt[i]) ** 2 - Math.cbrt(res[4 * i]) ** 2) + 0.6 * (w[i] - wPrev[i]);
          // empty cell (seed dominated by its neighbours): weight boost doubled while it stays empty
          if (res[4 * i] === 0) { boost[i] = boost[i] ? 2 * boost[i] : Math.cbrt(Vt[i]) ** 2; w[i] += boost[i]; wOld[i] += boost[i]; } else boost[i] = 0;
          if (w[i] < wMin) wMin = w[i];
        }
        for (let i = 0; i < N; i++) { w[i] -= wMin; wPrev[i] = wOld[i] - wMin; }
        lloydDone = it + 1;
      }
      if (err > bestErr) w.set(bestW);
      err = Math.min(err, bestErr);
      core.setWeights(w);
      volInfo = (100 * err).toFixed(1) + ' %';
    }
    // Lloyd relaxation, over-relaxed (omega 1.6 after two plain steps), stopped when the seeds no longer move
    const tol = cfg.lloydTol !== undefined ? cfg.lloydTol : 3e-3;
    let bestMove = Infinity, lastBest = 0;
    for (let it = 0; it < (volMatch ? 0 : cfg.lloyd); it++) {
      const omega = it < 2 || it >= cfg.lloyd - 2 ? 1 : (cfg.lloydOmega || (field ? 1 : (globalThis.__om || 1.7)));
      const next = new Float64Array(seeds);
      let maxMove = 0, done = 0;
      const msg = `Lloyd : itération ${it + 1}/${cfg.lloyd}`;
      if (pool) {
        await pool.run(chunks().map(([a, b]) => ({ type: 'lloyd', seeds, i0: a, i1: b, omega })), (r, job) => {
          next.set(r.out, 3 * job.i0); maxMove += r.maxMove; done += job.i1 - job.i0;
          onProgress && onProgress(p0 + (1 - p0) * 0.6 * (it + done / N) / Math.max(1, cfg.lloyd), msg);
        });
      } else {
        core.rebuild();
        for (const [a, b] of chunks().length > 1 ? chunks() : [[0, N]]) {
          for (let i = a; i < b; i += 50) { const e = Math.min(b, i + 50), out = new Float64Array(3 * (e - i)); maxMove += core.lloydRange(i, e, omega, out); next.set(out, 3 * i); await tk(p0 + (1 - p0) * 0.6 * (it + e / N) / Math.max(1, cfg.lloyd), msg); }
        }
      }
      maxMove = Math.sqrt(maxMove / N); // RMS relative move
      seeds.set(next); lloydDone = it + 1; if (globalThis.__lm) globalThis.__lm.push(+maxMove.toFixed(4));
      // stop when converged, or when the moves no longer decrease (stagnation over 6 iterations)
      if (maxMove < 0.98 * bestMove) { bestMove = maxMove; lastBest = it; }
      const stalled = it - lastBest >= 6;
      if ((maxMove < tol || stalled) && omega === 1 && it >= 2) break;
      if (maxMove < tol || stalled) it = Math.max(it, cfg.lloyd - 3); // finish with plain steps
    }
  // 1) cells; in conformal mode (glued cells) the faces between cells are not shrunk, so that neighbours share
  //    exactly the same face (same vertices, coplanar, same area): rules of Rockable stickVerticesInClusters and exaDEM stick_polyhedra
  for (let i = 0; i < N; i++) {
    // rounding radius and gap relative to the local cell size
    const loc = field ? Math.cbrt(Math.PI / 6) * field(seeds[3 * i], seeds[3 * i + 1], seeds[3 * i + 2]) : spacing;
    // glued cells: one rounding radius for all (the cells clip the domain walls at the same offset)
    const rM = cfg.rAbs > 0 ? cfg.rAbs : cfg.rRel * (conformal ? (field ? Math.cbrt(Math.PI / 6) * fieldMin : spacing) : loc), off = rM + (conformal ? 0 : 0.5 * cfg.gapRel * loc);
    rMs[i] = rM; locs[i] = loc; offs[i] = conformal ? 0 : off;
  }
  const polys = new Array(N).fill(null);
  if (pool) {
    let done = 0;
    await pool.run(chunks().map(([a, b]) => ({ type: 'cells', seeds, w, i0: a, i1: b, offs: offs.slice(a, b) })), (r, job) => {
      r.polys.forEach((pl, k) => { polys[job.i0 + k] = pl; }); done += job.i1 - job.i0;
      onProgress && onProgress(p0 + (1 - p0) * (0.6 + 0.3 * done / N), 'Construction des polyèdres');
    });
  } else {
    core.rebuild();
    for (let i = 0; i < N; i++) { polys[i] = cellOf(i, offs[i], offs[i]); await tk(p0 + (1 - p0) * (0.6 + 0.3 * i / N), 'Construction des polyèdres'); }
  }
  for (let i = 0; i < N; i++) {
    const poly = polys[i], loc = locs[i];
    if (!poly) { if (globalThis.__dbg) globalThis.__dbg.null++; continue; }
    const ip = indexPoly(poly, 1e-12);
    if (ip.verts.length < 4 || ip.faces.length < 4) continue;
    if (isMesh && Math.abs(polyMass(ip.verts, ip.faces).volume) < 0.02 * loc ** 3) { if (globalThis.__dbg) globalThis.__dbg.small++; continue; }
    cells[i] = conformal ? poly : cleanConvexCell(ip.verts, 1e-7 * loc);
  }
  } finally { if (pool) pool.close(); }
  let glue = null, glueGap = 0;
  if (conformal) {
    await tk(p0 + (1 - p0) * 0.92, 'Faces communes des cellules collées');
    const cf = conformalCells(cells, L, per);
    await tk(p0 + (1 - p0) * 0.95, 'Sphéro-polyèdres collés');
    // cores eroded by r + gap/2: neighbouring sphero-polyhedra are 2r + gap apart between cores (gap 0: they touch)
    const r0 = rMs.find(x => x > 0) || 0;
    glueGap = Math.max(0, cfg.gapRel || 0) * (field ? Math.cbrt(Math.PI / 6) * fieldMin : spacing);
    const gl = gluedCells(cells, r0 + glueGap / 2);
    gl.cells.forEach((c, i) => { cells[i] = c; });
    if (globalThis.__hook) globalThis.__hook.push(...gl.cells);
    glue = { pairs: cf.pairs, lostFaces: gl.lost, missing: gl.missing, skipped: gl.skipped, iStats: gl.iStats };
  }
  for (let i = 0; i < N; i++) {
    const ip = cells[i]; if (!ip) continue;
    let shp;
    try { shp = makeShape('V' + n, ip.verts, ip.faces, rMs[i], { convex: true, fast: true, massFaces: ip.massFaces, massVerts: ip.massVerts }); } catch (e) { if (globalThis.__hook && !globalThis.__se) { globalThis.__se = 1; console.log('shape err', e.stack); } continue; }
    if (!(shp.volume > 0)) { if (globalThis.__dbg) globalThis.__dbg.small++; continue; }
    const c = shp.centroid.slice();
    for (let k = 0; k < 3; k++) if (per[k]) { c[k] %= L[k]; if (c[k] < 0) c[k] += L[k]; }
    pos.set(c, 3 * n); q.set(quatFromAxes(shp.axes[0], shp.axes[1], shp.axes[2]), 4 * n);
    sIdx[n] = shapes.length; shapes.push(shp); n++;
  }
  return {
    n, pos: pos.slice(0, 3 * n), h: new Float64Array(n).fill(1), s: sIdx.slice(0, n), q: q.slice(0, 4 * n),
    group: new Uint32Array(n).fill(1), shapes, info: { cells: n, lloyd: lloydDone < cfg.lloyd ? `${lloydDone} (convergé)` : cfg.lloyd, laguerre: !!laguerre, ...(volInfo ? { volumeError: volInfo } : {}), ...(field ? { gradient: 'oui' } : {}), ...(glue ? { gluedFaces: glue.pairs, lostFaces: glue.lostFaces, ...(globalThis.__hook ? { skipped: glue.skipped, missing: glue.missing } : {}) } : {}) },
    glued: conformal, glueGap, iStats: glue ? glue.iStats : null,
  };
}
export { Grid, fits, randomInside, clampInside, makeTicker };
