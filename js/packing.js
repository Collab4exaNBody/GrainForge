// Additional packing generators (advancing front, ...).
// Same sample format as generators.js: { n, pos, h, s, q, group, info }.
import { Grid, fits, randomInside, makeTicker, domainBox, domainVolume } from './generators.js?v=1796976003';
import { orientQuat, pickShape } from './orient.js?v=1796976003';

// ---------- small vector helpers ----------
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// Centres x (local frame, origin = centre of sphere i) with |x| = R0 and a1.x = b1, a2.x = b2.
function lineSphere(R0, a1, b1, a2, b2, out) {
  const u = cross(a1, a2), uu = dot(u, u);
  if (uu < 1e-20 * dot(a1, a1) * dot(a2, a2)) return 0;
  const a11 = dot(a1, a1), a22 = dot(a2, a2), a12 = dot(a1, a2);
  const c1 = (b1 * a22 - b2 * a12) / uu, c2 = (b2 * a11 - b1 * a12) / uu;
  const p = [c1 * a1[0] + c2 * a2[0], c1 * a1[1] + c2 * a2[1], c1 * a1[2] + c2 * a2[2]];
  const B = dot(p, u), C = dot(p, p) - R0 * R0, disc = B * B - uu * C;
  if (disc < 0) return 0;
  const s = Math.sqrt(disc);
  for (const t of [(-B - s) / uu, (-B + s) / uu]) out.push([p[0] + t * u[0], p[1] + t * u[1], p[2] + t * u[2]]);
  return 2;
}
// a constraint, written in the local frame of i, as a linear equation a.x = b (spheres: difference with sphere i)
function linear(c, R0) {
  if (c.t === 's') return [c.c, (R0 * R0 - c.R * c.R + dot(c.c, c.c)) / 2];
  return [c.n, c.e];
}

// Walls near a point, as tangent planes "n.x = e" of the wall (global frame); the centre of a sphere of
// radius r touching the wall satisfies n.x = e + r. Curved walls are functions of the point (re-linearised).
function wallsNear(d, per, p, reach) {
  const W = [];
  const plane = (n, e) => () => ({ n, e });
  if (d.type === 'box' || d.type === 'cylinder') {
    const L = d.type === 'box' ? d.L : [2 * d.R, 2 * d.R, d.H];
    for (let k = d.type === 'box' ? 0 : 2; k < 3; k++) {
      if (d.type === 'box' && per[k]) continue;
      const e = [0, 0, 0]; e[k] = 1; const m = [0, 0, 0]; m[k] = -1;
      if (p[k] < reach) W.push({ f: plane(e, 0) });
      if (L[k] - p[k] < reach) W.push({ f: plane(m, -L[k]) });
    }
  }
  if (d.type === 'cylinder') {
    if (d.R - Math.hypot(p[0] - d.R, p[1] - d.R) < reach) W.push({ curved: true, f: q => {
      let ux = q[0] - d.R, uy = q[1] - d.R; const l = Math.hypot(ux, uy) || 1; ux /= l; uy /= l;
      return { n: [-ux, -uy, 0], e: -(ux * d.R + uy * d.R) - d.R };
    } });
  } else if (d.type === 'sphere') {
    if (d.R - Math.hypot(p[0] - d.R, p[1] - d.R, p[2] - d.R) < reach) W.push({ curved: true, f: q => {
      const u = [q[0] - d.R, q[1] - d.R, q[2] - d.R]; const l = Math.hypot(...u) || 1; u[0] /= l; u[1] /= l; u[2] /= l;
      return { n: [-u[0], -u[1], -u[2]], e: -(u[0] + u[1] + u[2]) * d.R - d.R };
    } });
  } else if (d.type === 'mesh') {
    const c = d.closest(p[0], p[1], p[2]);
    if (c && Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) < reach) W.push({ curved: true, f: q => {
      const cc = d.closest(q[0], q[1], q[2]) || c;
      let n = [q[0] - cc[0], q[1] - cc[1], q[2] - cc[2]]; let l = Math.hypot(...n);
      if (l < 1e-14) { n = [p[0] - cc[0], p[1] - cc[1], p[2] - cc[2]]; l = Math.hypot(...n) || 1; }
      if (!d.inside(q[0], q[1], q[2])) l = -l;
      n = [n[0] / l, n[1] / l, n[2] / l];
      return { n, e: dot(n, cc) };
    } });
  }
  return W;
}

// ---------- binary heap on a key ----------
export class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.v.length; }
  push(key, val) {
    const k = this.k, v = this.v; let i = v.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v, top = v[0], lk = k.pop(), lv = v.pop(), n = v.length;
    if (n) {
      let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1] < k[c]) c++; if (k[c] >= lk) break; k[i] = k[c]; v[i] = v[c]; i = c; }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
}

// ---------- Advancing front (constructive packing, Feng 2003 / Bagi 2005 / Löhner-Oñate 2004) ----------
// Each new grain is placed tangent to a front grain i and to two other neighbours (grains or walls).
// The front grain with the lowest key (height, or distance to the centre) is processed first, and among its
// candidate positions the lowest key wins: the sample grows as a compact layer and needs no relaxation.
// Uses the bounding sphere of each grain (like RSA and the deposit).
export async function genFront(cfg, ctx, onProgress) {
  const { domain: d, periodic: perIn, rng, shapes, radii } = ctx;
  const per = d.type === 'box' ? perIn : [false, false, false];
  const box = domainBox(d), V = domainVolume(d);
  const infl = 1 + (cfg.gap || 0);
  const fill = !!cfg.fill;
  // population: radius list in random order; in fill mode radii are then redrawn from the same list
  const nb = radii.length, order = [...Array(nb).keys()];
  for (let i = nb - 1; i > 0; i--) { const j = Math.floor(rng.next() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const sOf = new Uint32Array(nb); let rhoMax = 0, rhoMin = Infinity;
  for (let b = 0; b < nb; b++) {
    sOf[b] = pickShape(shapes, rng);
    const r = shapes[sOf[b]].boundR * radii[b] * infl; rhoMax = Math.max(rhoMax, r); rhoMin = Math.min(rhoMin, r);
  }
  const maxN = fill ? Math.min(cfg.maxN > 0 ? cfg.maxN : 2e6, Math.ceil(0.75 * V / (4 / 3 * Math.PI * rhoMin ** 3)) + 16) : nb;
  let cap = Math.min(maxN, Math.max(1024, fill ? Math.ceil(0.62 * V / (4 / 3 * Math.PI * (rhoMax * 0.6) ** 3)) : nb));
  let pos = new Float64Array(3 * cap), rho = new Float64Array(cap), src = new Int32Array(cap);
  let grid = new Grid(box, 2 * rhoMax, per, cap);
  let n = 0;
  const centre = box.map(L => L / 2);
  const key = cfg.growth === 'centre'
    ? (x, y, z) => Math.hypot(x - centre[0], y - centre[1], z - centre[2])
    : (x, y, z) => z + 1e-6 * (x + y) / (box[0] + box[1]); // tiny tilt to break ties on flat layers
  let k = 0; // index in the population
  const nextSrc = () => k >= nb ? Math.floor(rng.next() * nb) : order[k];
  const add = (b, x, y, z) => {
    if (n === cap) {
      cap = Math.min(maxN, 2 * cap);
      const p2 = new Float64Array(3 * cap); p2.set(pos); pos = p2;
      const r2 = new Float64Array(cap); r2.set(rho); rho = r2; const s2 = new Int32Array(cap); s2.set(src); src = s2;
      grid = new Grid(box, 2 * rhoMax, per, cap); for (let i = 0; i < n; i++) grid.insert(i, pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]);
    }
    pos[3 * n] = x; pos[3 * n + 1] = y; pos[3 * n + 2] = z; rho[n] = shapes[sOf[b]].boundR * radii[b] * infl; src[n] = b;
    grid.insert(n, x, y, z); return n++;
  };
  const wrap = g => { for (let a = 0; a < 3; a++) if (per[a]) { g[a] %= box[a]; if (g[a] < 0) g[a] += box[a]; } return g; };
  const TOL = 1 - 1e-9, FTOL = 1 - 1e-7;

  // seed: the lowest (or most central) admissible position among random trials
  const t = [0, 0, 0];
  {
    const b = nextSrc(), r = shapes[sOf[b]].boundR * radii[b] * infl;
    let best = null, bk = Infinity;
    for (let a = 0; a < 3000; a++) {
      if (!randomInside(d, per, r, rng, t)) break;
      const kk = key(t[0], t[1], t[2]); if (kk < bk) { bk = kk; best = t.slice(); }
    }
    if (!best) throw new Error('Impossible de placer un grain dans le domaine (grain trop gros ou domaine trop fin)');
    if (cfg.growth !== 'centre' && !per[2]) { // lower the seed onto the bottom of the domain
      let lo = 0, hi = best[2];
      for (let it = 0; it < 60; it++) { const m = (lo + hi) / 2; if (fits(d, per, best[0], best[1], m, r)) hi = m; else lo = m; }
      best[2] = hi;
    }
    add(b, ...best); k++;
  }
  const heap = new Heap(); heap.push(key(pos[0], pos[1], pos[2]), 0);
  const tk = makeTicker(onProgress);
  const sols = [], nb3 = []; let SC = new Float64Array(4 * 4096);
  let tried = 0;
  while (heap.size && (fill ? n < maxN : k < nb)) {
    const i = heap.pop();
    const b = nextSrc(), r = shapes[sOf[b]].boundR * radii[b] * infl;
    const pi = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]], R0 = rho[i] + r;
    // neighbours (local frame of i) that a grain tangent to i can touch, and walls
    nb3.length = 0;
    grid.query(pos, pi[0], pi[1], pi[2], rho[i] + 2 * r + rhoMax, (j, dx, dy, dz) => {
      if (j === i) return; const R = rho[j] + r;
      if (dx * dx + dy * dy + dz * dz < (R0 + R) ** 2) nb3.push({ t: 's', c: [-dx, -dy, -dz], R });
    });
    if (4 * nb3.length > SC.length) SC = new Float64Array(8 * nb3.length);
    for (const w of wallsNear(d, per, pi, rho[i] + 2 * r)) {
      const pl = w.f(pi); nb3.push({ t: 'p', n: pl.n, e: pl.e + r - dot(pl.n, pi), f: w.f, curved: !!w.curved });
    }
    let best = null;
    const cand = [];
    // every grain that can overlap a position tangent to i is in nb3: the overlap test is local
    let ns = 0; for (const c of nb3) if (c.t === 's') { SC[4 * ns] = c.c[0]; SC[4 * ns + 1] = c.c[1]; SC[4 * ns + 2] = c.c[2]; SC[4 * ns + 3] = (c.R * TOL) ** 2; ns++; }
    const overlapsLoose = x => {
      for (let a = 0; a < ns; a++) { const dx = x[0] - SC[4 * a], dy = x[1] - SC[4 * a + 1], dz = x[2] - SC[4 * a + 2]; if (dx * dx + dy * dy + dz * dz < 0.9 * SC[4 * a + 3]) return true; }
      return false;
    };
    const consider = loc => {
      const x = loc[0], y = loc[1], z = loc[2];
      for (let a = 0; a < ns; a++) { const dx = x - SC[4 * a], dy = y - SC[4 * a + 1], dz = z - SC[4 * a + 2]; if (dx * dx + dy * dy + dz * dz < SC[4 * a + 3]) return; }
      const g = wrap([pi[0] + x, pi[1] + y, pi[2] + z]);
      g.k = key(g[0], g[1], g[2]); cand.push(g);
    };
    const pick = () => { cand.sort((a, c) => a.k - c.k); for (const g of cand) if (fits(d, per, g[0], g[1], g[2], r * FTOL)) return g; return null; };
    const L = nb3.length;
    for (let a = 0; a < L; a++) for (let c = a + 1; c < L; c++) {
      const A = nb3[a], C = nb3[c];
      if (A.t === 's' && C.t === 's') { const dd = Math.hypot(A.c[0] - C.c[0], A.c[1] - C.c[1], A.c[2] - C.c[2]); if (dd > A.R + C.R) continue; }
      const [a1, b1] = linear(A, R0), [a2, b2] = linear(C, R0);
      sols.length = 0; lineSphere(R0, a1, b1, a2, b2, sols);
      for (let x of sols) {
        if (A.curved || C.curved) {
          if (overlapsLoose(x)) continue; // cheap rejection before re-linearising the wall
          // curved wall: re-linearise it at the candidate until it no longer moves
          for (let it = 0; it < 12 && x; it++) {
            const g = [pi[0] + x[0], pi[1] + x[1], pi[2] + x[2]];
            const lin = Q => { if (Q.t === 's') return linear(Q, R0); const pl = Q.f(g); return [pl.n, pl.e + r - dot(pl.n, pi)]; };
            const [u1, v1] = lin(A), [u2, v2] = lin(C); const s2 = [];
            if (!lineSphere(R0, u1, v1, u2, v2, s2)) { x = null; break; }
            const d0 = Math.hypot(s2[0][0] - x[0], s2[0][1] - x[1], s2[0][2] - x[2]), d1 = Math.hypot(s2[1][0] - x[0], s2[1][1] - x[1], s2[1][2] - x[2]);
            x = d0 < d1 ? s2[0] : s2[1];
            if (Math.min(d0, d1) < 1e-12 * R0) break;
          }
          if (!x) continue;
        }
        consider(x);
      }
    }
    best = pick();
    // start-up (fewer than two neighbours): random positions tangent to i, and to its single neighbour if any
    if (L < 2) {
      for (let a = 0; a < 128; a++) {
        let u = [rng.normal(), rng.normal(), rng.normal()];
        if (L === 1 && a < 64) { // on the circle |x| = R0, a.x = b
          const [a1, b1] = linear(nb3[0], R0), aa = dot(a1, a1), c0 = b1 / aa, rc2 = R0 * R0 - c0 * c0 * aa;
          if (rc2 < 0) continue;
          const ud = dot(u, a1) / aa; u = [u[0] - ud * a1[0], u[1] - ud * a1[1], u[2] - ud * a1[2]];
          const l = Math.hypot(...u) || 1, rc = Math.sqrt(rc2);
          consider([c0 * a1[0] + rc * u[0] / l, c0 * a1[1] + rc * u[1] / l, c0 * a1[2] + rc * u[2] / l]);
        } else { const l = Math.hypot(...u) || 1; consider([R0 * u[0] / l, R0 * u[1] / l, R0 * u[2] / l]); }
      }
      best = pick();
    }
    if (best) {
      const m = add(b, best[0], best[1], best[2]); k++;
      heap.push(key(best[0], best[1], best[2]), m);
      heap.push(key(pi[0], pi[1], pi[2]), i); // i may still host other grains
    }
    if ((++tried & 63) === 0) await tk(fill ? Math.min(0.99, n * 4 / 3 * Math.PI * (rhoMax * 0.7) ** 3 / (0.6 * V)) : k / nb, `Front d’avancement : ${n} grains placés, front ${heap.size}`);
  }
  // sample (homothety h = equivalent radius, one orientation per grain)
  const out = { n, pos: pos.slice(0, 3 * n), h: new Float64Array(n), s: new Uint32Array(n), q: new Float64Array(4 * n), group: new Uint32Array(n).fill(1) };
  for (let i = 0; i < n; i++) {
    const b = src[i]; out.h[i] = radii[b]; out.s[i] = sOf[b];
    out.q.set(orientQuat(cfg.randomOrient, shapes[sOf[b]], rng), 4 * i);
  }
  out.info = { placed: n, requested: fill ? 'remplissage' : nb, front: heap.size ? `${heap.size} restants` : 'épuisé' };
  return out;
}
