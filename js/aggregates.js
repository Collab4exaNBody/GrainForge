// Fractal aggregates of solid primary particles (spheres, petals, polyhedra or an imported shape), all of the same
// absolute size. Two outputs:
//  - rigid : the whole aggregate is ONE sphero-polyhedron (union of the primary particles, common Minkowski radius);
//            read by Rockable and exaDEM, unbreakable;
//  - glued : every primary particle is a grain; the grains of an aggregate share a cluster id and touch at vertex
//            pairs, which Rockable bonds with `stickVerticesInClusters` (breakable links). exaDEM only glues
//            coincident faces (stick_polyhedra), so it gets the same grains without bonds.
import { makeShape } from './shapes.js?v=1796976003';
import { convexHull } from './geom.js?v=1796976003';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const nrm = a => Math.hypot(a[0], a[1], a[2]);
const qmul = (a, b) => [
  a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3], a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
  a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1], a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]];
export const qrot = (q, v) => { const [w, x, y, z] = q; const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])]; return [v[0] + w * t[0] + (y * t[2] - z * t[1]), v[1] + w * t[1] + (z * t[0] - x * t[2]), v[2] + w * t[2] + (x * t[1] - y * t[0])]; };
const qconj = q => [q[0], -q[1], -q[2], -q[3]];
export { qmul };

export const MONOMERS = ['sphère', 'pétale', 'cube', 'octaèdre', 'icosaèdre', 'forme importée'];
const PHI = (1 + Math.sqrt(5)) / 2;
// Core (vertices, faces, edges) and Minkowski radius r of a primary particle of bounding radius a, local frame.
export function monomerCore(kind, a, p = {}, imported = null) {
  const hull = (pts, r) => { // scale the points to circumradius a - r, convex hull
    const R = Math.max(...pts.map(nrm)) || 1, k = Math.max(a - r, 1e-9 * a) / R;
    const h = convexHull(pts.map(v => scl(v, k)));
    return { verts: h.verts, faces: h.faces, r };
  };
  const rr = Math.min(0.9, Math.max(0.01, p.rRel ?? 0.1)) * a;
  switch (kind) {
    case 'sphère': return { verts: [[0, 0, 0]], faces: [], r: a };
    case 'pétale': { // flat ellipse (length 2a, width 2a*pw, thickness 2r), long axis x
      const r = Math.min(0.9, Math.max(0.02, p.pt ?? 0.15)) * a, n = 12, A = a - r, B = Math.max(1e-9, (p.pw ?? 0.5) * a - r);
      const verts = []; for (let i = 0; i < n; i++) { const t = 2 * Math.PI * i / n; verts.push([A * Math.cos(t), B * Math.sin(t), 0]); }
      return { verts, faces: [[...Array(n).keys()]], r, flat: true };
    }
    case 'cube': { const P = []; for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) P.push([x, y, z]); return hull(P, rr); }
    case 'octaèdre': return hull([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], rr);
    case 'icosaèdre': { const P = []; for (const s of [-1, 1]) for (const t of [-1, 1]) { P.push([0, s, t * PHI]); P.push([s, t * PHI, 0]); P.push([s * PHI, 0, t]); } return hull(P, rr); }
    case 'forme importée': {
      if (!imported) throw new Error('Agrégats : importez d’abord une forme (Forme des grains → Importer un fichier), puis revenez aux agrégats');
      const c = imported.verts.reduce((s, v) => add(s, v), [0, 0, 0]).map(x => x / imported.verts.length);
      const V = imported.verts.map(v => sub(v, c)), R = Math.max(...V.map(nrm)) || 1;
      const r0 = imported.radius > 0 ? imported.radius : rr * R / a;
      const k = a / (R + r0);
      return { verts: V.map(v => scl(v, k)), faces: imported.faces || [], edges: imported.edges, r: r0 * k };
    }
  }
  throw new Error('Particule primaire inconnue : ' + kind);
}

// ---------- closest points between two cores (convex polyhedra, polygons or points) ----------
function closestOnTri(p, a, b, c) { // Ericson
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap); if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp); if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, scl(ab, d1 / (d1 - d3)));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp); if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, scl(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); return add(b, scl(sub(c, b), w)); }
  const den = 1 / (va + vb + vc); return add(a, add(scl(ab, vb * den), scl(ac, vc * den)));
}
function closestSegSeg(p1, q1, p2, q2) {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2), a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  let s, t;
  if (a < 1e-30 && e < 1e-30) return [p1, p2];
  if (a < 1e-30) { s = 0; t = Math.min(1, Math.max(0, f / e)); }
  else { const c = dot(d1, r); if (e < 1e-30) { t = 0; s = Math.min(1, Math.max(0, -c / a)); } else { const b = dot(d1, d2), den = a * e - b * b; s = den > 1e-30 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0; t = (b * s + f) / e; if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); } else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); } } }
  return [add(p1, scl(d1, s)), add(p2, scl(d2, t))];
}
const tris = C => { const T = []; for (const f of C.faces) for (let k = 1; k + 1 < f.length; k++) T.push([C.V[f[0]], C.V[f[k]], C.V[f[k + 1]]]); return T; };
const edgesOf = C => { const E = []; const seen = new Set(); for (const f of C.faces) for (let k = 0; k < f.length; k++) { const i = f[k], j = f[(k + 1) % f.length], key = i < j ? i + ',' + j : j + ',' + i; if (!seen.has(key)) { seen.add(key); E.push([C.V[i], C.V[j]]); } } for (const [i, j] of C.edges || []) E.push([C.V[i], C.V[j]]); return E; };
// closest points between placed cores A, B ({V: global vertices, faces, edges}); returns [pa, pb, dist]
export function closestCores(A, B) {
  let best = [A.V[0], B.V[0], Infinity];
  const test = (pa, pb) => { const d = nrm(sub(pa, pb)); if (d < best[2]) best = [pa, pb, d]; };
  const TA = tris(A), TB = tris(B), EA = edgesOf(A), EB = edgesOf(B);
  for (const v of A.V) { for (const w of B.V) test(v, w); for (const t of TB) test(v, closestOnTri(v, ...t)); for (const [p, q] of EB) test(v, closestSegSeg(v, v, p, q)[1]); }
  for (const w of B.V) { for (const t of TA) test(closestOnTri(w, ...t), w); for (const [p, q] of EA) test(closestSegSeg(p, q, w, w)[0], w); }
  for (const [p1, q1] of EA) for (const [p2, q2] of EB) { const [x, y] = closestSegSeg(p1, q1, p2, q2); test(x, y); }
  return best;
}
// is a point inside a placed closed convex core?
function insideCore(C, p) {
  if (C.faces.length < 4) return false;
  for (const f of C.faces) { const a = C.V[f[0]], n = crs(sub(C.V[f[1]], a), sub(C.V[f[2]], a)); if (dot(n, sub(p, a)) > 1e-12 * nrm(n)) return false; }
  return true;
}
const distCore = (C, p) => { if (insideCore(C, p)) return 0; let d = Infinity; for (const v of C.V) d = Math.min(d, nrm(sub(v, p))); for (const t of tris(C)) d = Math.min(d, nrm(sub(closestOnTri(p, ...t), p))); for (const [a, b] of edgesOf(C)) d = Math.min(d, nrm(sub(closestSegSeg(a, b, p, p)[0], p))); return d; };

const randDir = rng => { const u = [rng.normal(), rng.normal(), rng.normal()]; const l = nrm(u) || 1; return scl(u, 1 / l); };
export const place = (core, c, q) => ({ V: core.verts.map(v => add(c, qrot(q, v))), faces: core.faces, edges: core.edges, r: core.r });

// One aggregate of np primary particles of bounding radius a (tunable algorithm, Filippov et al. 2000): the n-th
// particle is put at distance G_n from the centre of mass, in contact with one particle. Non-spherical particles are
// first placed by their bounding spheres (centre distance 2a(1-ov)), then, for the glued output, moved along the
// line of centres until their cores are exactly r_i + r_j apart, and the closest points become bonded vertices.
export function buildAggregate(core, a, np, df, kf, ov, rng, glued) {
  const dc = 2 * a * (1 - ov);
  const C = [[0, 0, 0]], Q = [rng.quaternion()], parent = [-1];
  const freeOf = (x, skip) => C.every((p, k) => k === skip || nrm(sub(p, x)) >= dc * (1 - 1e-9));
  if (np > 1) { C.push(scl(randDir(rng), dc)); Q.push(rng.quaternion()); parent.push(0); }
  for (let n = 3; n <= np; n++) {
    const m = n - 1, cm = scl(C.reduce((s, p) => add(s, p), [0, 0, 0]), 1 / m);
    const G2 = n * n * a * a / (n - 1) * (n / kf) ** (2 / df) - n * a * a / (n - 1) - n * a * a * ((n - 1) / kf) ** (2 / df);
    let G = Math.sqrt(Math.max(G2, 0)) * (1 - ov / 2), done = false;
    for (let tries = 0; tries < 4000 && !done; tries++) {
      if (tries && tries % 800 === 0) G *= 1.05;
      const j = Math.floor(rng.next() * m), v = sub(C[j], cm), dj = nrm(v);
      if (dj > G + dc || dj < Math.abs(G - dc)) continue;
      const u = dj > 1e-12 ? scl(v, 1 / dj) : randDir(rng), t = (G * G - dc * dc + dj * dj) / (2 * Math.max(dj, 1e-12));
      const rc = Math.sqrt(Math.max(0, G * G - t * t));
      let w = randDir(rng); w = sub(w, scl(u, dot(w, u))); const lw = nrm(w); if (lw < 1e-9) continue;
      const x = add(cm, add(scl(u, t), scl(w, rc / lw)));
      if (freeOf(x, j)) { C.push(x); Q.push(rng.quaternion()); parent.push(j); done = true; }
    }
    for (let tries = 0; tries < 4000 && !done; tries++) {
      const j = Math.floor(rng.next() * C.length), x = add(C[j], scl(randDir(rng), dc));
      if (freeOf(x, j)) { C.push(x); Q.push(rng.quaternion()); parent.push(j); done = true; }
    }
  }
  // contacts (bonds) between each particle and its parent: closest points of the cores at distance r_i + r_j
  const bonds = [];
  const isPoint = core.verts.length === 1;
  if (!isPoint) {
    // every particle must touch (rigid) or be bonded to (glued) an earlier one: cores at distance 2r(1-ov) (rigid,
    // ov = overlap of the roundings) or exactly 2r (glued); if no partner works, retry with another orientation
    const target = 2 * core.r, depth = glued ? 0 : ov * a; // rigid: interpenetration of the primaries (ov x a)
    for (let i = 1; i < C.length; i++) {
      const C0 = C[i];
      let done = false;
      for (let att = 0; att < 40 && !done; att++) {
        if (att) Q[i] = rng.quaternion();
        if (att >= 20) { const j = Math.floor(rng.next() * i); parent[i] = j; } // last resort: another partner
        // partner: the parent first, then the other particles by distance
        const cand = [parent[i], ...C.map((p, k) => [nrm(sub(p, C0)), k]).filter(([dd, k]) => k < i && k !== parent[i] && dd < 2.4 * a).sort((x, y) => x[0] - y[0]).map(x => x[1])];
        for (const j of cand) {
          if (j < 0) continue;
          const B = place(core, C[j], Q[j]);
          let ci = att >= 20 ? add(C[j], scl(randDir(rng), 2 * a)) : C0, pa, pb, d, ok = false;
          // slide i along the separation direction of the closest points until the cores are at the target distance
          // (for convex cores a translation along that direction changes the distance by the same amount)
          for (let it = 0; it < 16; it++) {
            [pa, pb, d] = closestCores(place(core, ci, Q[i]), B);
            if (Math.abs(d - target) < 1e-10 * a) { ok = true; break; }
            if (d > 1e-12 * a) ci = add(ci, scl(sub(pb, pa), (d - target) / d));
            else { const u = sub(ci, C[j]); ci = add(ci, scl(u, 0.05 * a / (nrm(u) || 1))); } // cores interpenetrate
          }
          if (!ok) continue;
          if (depth > 0) { const u = sub(pb, pa), l = nrm(u); if (l > 1e-12 * a) ci = add(ci, scl(u, depth / l)); }
          // keep the move only if particle i does not overlap an earlier particle (bounding spheres, then cores)
          const Ai = place(core, ci, Q[i]);
          if (!C.every((p, k) => k === j || k >= i || nrm(sub(p, ci)) >= 2 * a || closestCores(Ai, place(core, p, Q[k]))[2] >= target * (1 - 1e-9))) continue;
          C[i] = ci; parent[i] = j;
          if (glued) bonds.push({ i, j, pi: pa, pj: pb });
          done = true; break;
        }
      }
    }
  } else if (glued) for (let i = 1; i < C.length; i++) bonds.push({ i, j: parent[i] });
  return { C, Q, bonds };
}

// Mass properties of a union of placed sphero-polyhedra by voxels (h = a/6). Returns {V, c, I} (I about c).
function unionMass(parts, a) {
  const h = a / 6, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const P of parts) for (const v of P.V) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k] - P.r); hi[k] = Math.max(hi[k], v[k] + P.r); }
  const n = [0, 1, 2].map(k => Math.max(1, Math.ceil((hi[k] - lo[k]) / h)));
  const mark = new Uint8Array(n[0] * n[1] * n[2]);
  for (const P of parts) {
    const plo = [0, 1, 2].map(k => Math.min(...P.V.map(v => v[k])) - P.r), phi = [0, 1, 2].map(k => Math.max(...P.V.map(v => v[k])) + P.r);
    const i0 = [0, 1, 2].map(k => Math.max(0, Math.floor((plo[k] - lo[k]) / h))), i1 = [0, 1, 2].map(k => Math.min(n[k] - 1, Math.floor((phi[k] - lo[k]) / h)));
    for (let z = i0[2]; z <= i1[2]; z++) for (let y = i0[1]; y <= i1[1]; y++) for (let x = i0[0]; x <= i1[0]; x++) {
      const id = (z * n[1] + y) * n[0] + x; if (mark[id]) continue;
      const p = [lo[0] + (x + 0.5) * h, lo[1] + (y + 0.5) * h, lo[2] + (z + 0.5) * h];
      if (distCore(P, p) <= P.r) mark[id] = 1;
    }
  }
  let V = 0; const c = [0, 0, 0], S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; const dv = h * h * h;
  for (let z = 0; z < n[2]; z++) for (let y = 0; y < n[1]; y++) for (let x = 0; x < n[0]; x++) if (mark[(z * n[1] + y) * n[0] + x]) {
    const p = [lo[0] + (x + 0.5) * h, lo[1] + (y + 0.5) * h, lo[2] + (z + 0.5) * h]; V += dv;
    for (let k = 0; k < 3; k++) { c[k] += dv * p[k]; for (let l = 0; l < 3; l++) S[k][l] += dv * p[k] * p[l]; }
  }
  for (let k = 0; k < 3; k++) c[k] /= V;
  // inertia about the centroid (unit density), plus the voxel's own inertia (h^2/6 per unit mass on the trace)
  const C2 = [0, 1, 2].map(k => [0, 1, 2].map(l => S[k][l] / V - c[k] * c[l]));
  const tr = C2[0][0] + C2[1][1] + C2[2][2] + h * h / 4;
  const I = [0, 1, 2].map(k => [0, 1, 2].map(l => V * ((k === l ? tr : 0) - C2[k][l] - (k === l ? h * h / 12 : 0))));
  return { V, c, I };
}

// Shape library entries: params p = {monomer, a, np, npMax, df, kf, ov, pw, pt, rRel, mode, variants}
export function buildAggregateShapes(p, rng, imported) {
  const kind = MONOMERS.includes(p.monomer) ? p.monomer : 'sphère';
  const a = p.a > 0 ? p.a : 0.1, core = monomerCore(kind, a, p, imported);
  const glued = /coll/.test(p.mode || '');
  const nvar = Math.max(1, Math.round(p.variants || 1));
  const n0 = Math.max(1, Math.round(p.np || 1)), n1 = Math.max(n0, Math.round(p.npMax > p.np ? p.npMax : n0));
  const out = [];
  const coreShape = glued ? makeShape('Mono', core.verts, core.faces, core.r, { convex: !core.flat, edges: core.edges }) : null;
  for (let k = 0; k < nvar; k++) {
    const np = n0 + Math.floor(rng.next() * (n1 - n0 + 1));
    const ag = buildAggregate(core, a, np, Math.min(3, Math.max(1, p.df)), Math.max(0.1, p.kf), Math.min(0.5, Math.max(0, p.ov || 0)), rng, glued);
    // rigid shape = union of the cores (sphero-polyhedron with the common radius core.r)
    const verts = [], faces = [], edges = [];
    ag.C.forEach((c, i) => { const o = verts.length; for (const v of core.verts) verts.push(add(c, qrot(ag.Q[i], v))); for (const f of core.faces) faces.push(f.map(x => x + o)); for (const e of core.edges || []) edges.push(e.map(x => x + o)); });
    const parts = ag.C.map((c, i) => place(core, c, ag.Q[i]));
    const mass = core.verts.length === 1 && ag.C.length === 1 ? null : unionMass(parts, a);
    const E = faces.length ? undefined : edges;
    const shp = makeShape(`Agg${k}_${np}`, verts, faces, core.r, { convex: false, edges: E || (faces.length ? undefined : []), mass, union: true });
    shp.absolute = true; shp.np = np;
    // primary particles of the union (vertex and face ranges in shp.verts / shp.faces), drawn one by one by the viewer
    shp.parts = ag.C.map((c, i) => ({ v0: i * core.verts.length, nv: core.verts.length, f0: i * core.faces.length, nf: core.faces.length }));
    if (glued) {
      // members in the frame of the rigid shape (principal axes, centroid at the origin); vertex pairs of the bonds
      // are added to the member cores so that Rockable finds them (stickVerticesInClusters)
      const R = shp.axes, toLocal = x => { const d = sub(x, shp.centroid); return [dot(d, R[0]), dot(d, R[1]), dot(d, R[2])]; };
      const qR = quatFromRows(R);
      const extra = ag.C.map(() => []);
      for (const b of ag.bonds) if (b.pi) { extra[b.i].push(b.pi); extra[b.j].push(b.pj); }
      shp.members = ag.C.map((c, i) => {
        let shape = coreShape;
        if (extra[i].length) { // own shape with the bond points as extra vertices (core frame of the member)
          const qi = qconj(ag.Q[i]), ev = extra[i].map(x => qrot(qi, sub(x, c)));
          shape = makeShape(`M${k}_${i}`, [...core.verts, ...ev], core.faces, core.r, { convex: !core.flat, edges: core.edges, mass: { V: coreShape.volume, c: [0, 0, 0], I: coreShape.Im.map((x, d) => [0, 1, 2].map(e => e === d ? x * coreShape.volume : 0)) }, keepFrame: true });
        }
        return { pos: toLocal(c), q: qmul(qR, ag.Q[i]), shape };
      });
      shp.bonds = ag.bonds.length;
    }
    out.push(shp);
  }
  out.absolute = true;
  return out;
}
// quaternion of the rotation whose matrix has rows R[0], R[1], R[2] (global -> principal frame)
function quatFromRows(R) {
  const m = R; const t = m[0][0] + m[1][1] + m[2][2]; let w, x, y, z;
  if (t > 0) { const s = Math.sqrt(t + 1) * 2; w = s / 4; x = (m[2][1] - m[1][2]) / s; y = (m[0][2] - m[2][0]) / s; z = (m[1][0] - m[0][1]) / s; }
  else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) { const s = Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]) * 2; w = (m[2][1] - m[1][2]) / s; x = s / 4; y = (m[0][1] + m[1][0]) / s; z = (m[0][2] + m[2][0]) / s; }
  else if (m[1][1] > m[2][2]) { const s = Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]) * 2; w = (m[0][2] - m[2][0]) / s; x = (m[0][1] + m[1][0]) / s; y = s / 4; z = (m[1][2] + m[2][1]) / s; }
  else { const s = Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]) * 2; w = (m[1][0] - m[0][1]) / s; x = (m[0][2] + m[2][0]) / s; y = (m[1][2] + m[2][1]) / s; z = s / 4; }
  const l = Math.hypot(w, x, y, z); return [w / l, x / l, y / l, z / l];
}

// Glued output: every aggregate grain of the sample becomes its primary particles (same cluster id).
export function explodeAggregates(sample) {
  if (!sample.shapes.some(s => s.members)) return sample;
  const shapes = [], idx = new Map(), pos = [], h = [], s = [], q = [], cl = [];
  const sid = sh => { if (!idx.has(sh)) { idx.set(sh, shapes.length); shapes.push(sh); } return idx.get(sh); };
  for (let i = 0; i < sample.n; i++) {
    const sh = sample.shapes[sample.s[i]], P = sample.pos.subarray(3 * i, 3 * i + 3), Qa = Array.from(sample.q.subarray(4 * i, 4 * i + 4)), hi = sample.h[i];
    if (!sh.members) { pos.push(...P); h.push(hi); s.push(sid(sh)); q.push(...Qa); cl.push(i); continue; }
    for (const m of sh.members) {
      const d = qrot(Qa, scl(m.pos, hi));
      pos.push(P[0] + d[0], P[1] + d[1], P[2] + d[2]); h.push(hi); s.push(sid(m.shape)); q.push(...qmul(Qa, m.q)); cl.push(i);
    }
  }
  const n = h.length;
  const layer = sample.layer ? Uint16Array.from(cl, i => sample.layer[i]) : undefined;
  return { ...sample, n, layer, pos: Float64Array.from(pos), h: Float64Array.from(h), s: Uint32Array.from(s), q: Float64Array.from(q), group: new Uint32Array(n).fill(1),
    cluster: Uint32Array.from(cl), shapes, glued: 'cluster', info: { ...(sample.info || {}), aggregates: sample.n, primaries: n } };
}
