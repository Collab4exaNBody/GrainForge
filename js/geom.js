// Geometry kernel: vectors, eigen decomposition, quaternions, convex hull,
// convex polyhedron clipping (Voronoi/Laguerre cells), mass properties.

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = a => Math.hypot(a[0], a[1], a[2]);
// robust polygon normal (Newell's method)
export function faceNormal(verts, f) {
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < f.length; i++) { const a = verts[f[i]], b = verts[f[(i + 1) % f.length]]; nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]); }
  const l = Math.hypot(nx, ny, nz) || 1; return [nx / l, ny / l, nz / l];
}
export const normalize = a => { const n = norm(a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };

// ---------- symmetric 3x3 eigen decomposition (Jacobi) ----------
// M as [[a,b,c],[b,d,e],[c,e,f]] ; returns {values:[3], vectors:[[col0],[col1],[col2]]}
export function eigenSym3(M) {
  const a = M.map(r => r.slice());
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]);
    if (off < 1e-15 * (Math.abs(a[0][0]) + Math.abs(a[1][1]) + Math.abs(a[2][2]) + 1e-300)) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-300) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { // rotate columns p,q
        const akp = a[k][p], akq = a[k][q];
        a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) { // rotate rows p,q
        const apk = a[p][k], aqk = a[q][k];
        a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p], vkq = v[k][q];
        v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq;
      }
    }
  }
  const vals = [a[0][0], a[1][1], a[2][2]];
  let cols = [0, 1, 2].map(j => [v[0][j], v[1][j], v[2][j]]);
  // right-handed frame
  if (dot(cross(cols[0], cols[1]), cols[2]) < 0) cols[2] = scale(cols[2], -1);
  return { values: vals, vectors: cols };
}

// Quaternion [w,x,y,z] of the rotation whose matrix has the given COLUMNS (body axes in world frame)
export function quatFromAxes(c0, c1, c2) {
  const m00 = c0[0], m10 = c0[1], m20 = c0[2], m01 = c1[0], m11 = c1[1], m21 = c1[2], m02 = c2[0], m12 = c2[1], m22 = c2[2];
  const tr = m00 + m11 + m22;
  let w, x, y, z;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; w = 0.25 * s; x = (m21 - m12) / s; y = (m02 - m20) / s; z = (m10 - m01) / s; }
  else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s; }
  else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s; }
  else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s; }
  const n = Math.hypot(w, x, y, z); return [w / n, x / n, y / n, z / n];
}
export function quatRotate(q, v) {
  const [w, x, y, z] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

// ---------- convex hull (incremental, O(n^2), fine up to a few thousand points) ----------
export function convexHull(pts) {
  const h = convexHullTris(pts);
  return { verts: h.verts, faces: mergeCoplanar(h.verts, h.tris) };
}
// Convex hull as triangles; orig[k] = index in pts of hull vertex k
export function convexHullTris(pts, epsRel = 1e-10) {
  const n = pts.length;
  if (n < 4) throw new Error('Enveloppe convexe : au moins 4 points');
  const eps = epsRel * Math.max(...pts.map(p => norm(p)), 1);
  // initial tetrahedron
  let i0 = 0, i1 = -1, i2 = -1, i3 = -1, best = 0;
  for (let i = 1; i < n; i++) { const d = norm(sub(pts[i], pts[i0])); if (d > best) { best = d; i1 = i; } }
  best = 0;
  for (let i = 0; i < n; i++) { const d = norm(cross(sub(pts[i1], pts[i0]), sub(pts[i], pts[i0]))); if (d > best) { best = d; i2 = i; } }
  best = 0;
  const nrm0 = cross(sub(pts[i1], pts[i0]), sub(pts[i2], pts[i0]));
  for (let i = 0; i < n; i++) { const d = Math.abs(dot(nrm0, sub(pts[i], pts[i0]))); if (d > best) { best = d; i3 = i; } }
  if (i1 < 0 || i2 < 0 || i3 < 0 || best < eps) throw new Error('Points coplanaires : pas de volume');
  let faces = [];
  const mk = (a, b, c) => {
    const nn = normalize(cross(sub(pts[b], pts[a]), sub(pts[c], pts[a])));
    return { v: [a, b, c], n: nn, d: dot(nn, pts[a]) };
  };
  const inner = scale(add(add(pts[i0], pts[i1]), add(pts[i2], pts[i3])), 0.25);
  for (const [a, b, c] of [[i0, i1, i2], [i0, i1, i3], [i0, i2, i3], [i1, i2, i3]]) {
    let f = mk(a, b, c);
    if (dot(f.n, inner) - f.d > 0) f = mk(a, c, b);
    faces.push(f);
  }
  const used = new Set([i0, i1, i2, i3]);
  for (let p = 0; p < n; p++) {
    if (used.has(p)) continue;
    const P = pts[p];
    const visible = faces.map(f => dot(f.n, P) - f.d > eps);
    if (!visible.some(Boolean)) continue;
    const edgeCount = new Map();
    faces.forEach((f, k) => {
      if (!visible[k]) return;
      for (let e = 0; e < 3; e++) {
        const a = f.v[e], b = f.v[(e + 1) % 3];
        edgeCount.set(a + ',' + b, [a, b]);
      }
    });
    const horizon = [];
    for (const [key, [a, b]] of edgeCount) if (!edgeCount.has(b + ',' + a)) horizon.push([a, b]);
    faces = faces.filter((f, k) => !visible[k]);
    for (const [a, b] of horizon) faces.push(mk(a, b, p));
  }
  // compact vertex indices
  const map = new Map(), verts = [];
  const orig = [];
  const tris = faces.map(f => f.v.map(i => { if (!map.has(i)) { map.set(i, verts.length); verts.push(pts[i].slice()); orig.push(i); } return map.get(i); }));
  return { verts, tris, orig };
}

// Merge coplanar triangles of a CONVEX polyhedron into polygonal faces (CCW, outward).
export function mergeCoplanar(verts, tris, angTol = 1e-6) {
  const groups = [];
  for (const t of tris) {
    const nn = normalize(cross(sub(verts[t[1]], verts[t[0]]), sub(verts[t[2]], verts[t[0]])));
    const d = dot(nn, verts[t[0]]);
    let g = groups.find(g => dot(g.n, nn) > 1 - angTol && Math.abs(g.d - d) < 1e-7 * (1 + Math.abs(d)));
    if (!g) { g = { n: nn, d, ids: new Set() }; groups.push(g); }
    t.forEach(i => g.ids.add(i));
  }
  return groups.map(g => orderPolygon(verts, [...g.ids], g.n));
}
function orderPolygon(verts, ids, n) {
  const c = ids.reduce((s, i) => add(s, verts[i]), [0, 0, 0]).map(x => x / ids.length);
  const u = normalize(Math.abs(n[0]) < 0.9 ? cross(n, [1, 0, 0]) : cross(n, [0, 1, 0]));
  const w = cross(n, u);
  return ids.map(i => { const r = sub(verts[i], c); return [i, Math.atan2(dot(r, w), dot(r, u))]; })
    .sort((a, b) => a[1] - b[1]).map(x => x[0]);
}

// ---------- convex polyhedron as list of polygon faces (arrays of points) ----------
export function boxPoly(lo, hi) {
  const [x0, y0, z0] = lo, [x1, y1, z1] = hi;
  const P = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const F = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [0, 4, 7, 3]];
  return F.map(f => f.map(i => P[i].slice()));
}
// Keep half-space n.x <= d. Faces are CCW seen from outside.
export function clipPoly(faces, n, d, eps = 1e-12) {
  const out = [], cut = [];
  let anyOut = false;
  for (const f of faces) {
    const s = f.map(p => n[0] * p[0] + n[1] * p[1] + n[2] * p[2] - d);
    if (s.every(x => x <= eps)) { out.push(f); continue; }
    anyOut = true;
    if (s.every(x => x > -eps)) {
      for (let i = 0; i < f.length; i++) if (Math.abs(s[i]) <= eps) cut.push(f[i]);
      continue;
    }
    const nf = [];
    for (let i = 0; i < f.length; i++) {
      const j = (i + 1) % f.length, a = f[i], b = f[j], sa = s[i], sb = s[j];
      if (sa <= eps) nf.push(a);
      if ((sa < -eps && sb > eps) || (sa > eps && sb < -eps)) {
        const t = sa / (sa - sb);
        const p = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])];
        nf.push(p); cut.push(p);
      } else if (Math.abs(sa) <= eps) cut.push(a);
    }
    if (nf.length >= 3) out.push(nf);
  }
  if (!anyOut) return faces;
  if (cut.length >= 3) {
    // dedup cap points
    const tol = 1e-9 * (1 + Math.abs(d));
    const cap = [];
    for (const p of cut) if (!cap.some(q => Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]) + Math.abs(q[2] - p[2]) < tol)) cap.push(p);
    if (cap.length >= 3) {
      const c = cap.reduce((s, p) => add(s, p), [0, 0, 0]).map(x => x / cap.length);
      const u = normalize(Math.abs(n[0]) < 0.9 ? cross(n, [1, 0, 0]) : cross(n, [0, 1, 0]));
      const w = cross(n, u);
      cap.sort((a, b) => Math.atan2(dot(sub(a, c), w), dot(sub(a, c), u)) - Math.atan2(dot(sub(b, c), w), dot(sub(b, c), u)));
      out.push(cap);
    }
  }
  return out;
}
// Convert face-list polyhedron to indexed {verts, faces}
export function indexPoly(faceList, tol = 1e-9) {
  const verts = [], faces = [];
  const scaleRef = Math.max(1e-30, ...faceList.flat().map(p => Math.abs(p[0]) + Math.abs(p[1]) + Math.abs(p[2])));
  const t = tol * scaleRef;
  const keyMap = new Map();
  const q = x => Math.round(x / t);
  const find = p => {
    const k = q(p[0]) + ',' + q(p[1]) + ',' + q(p[2]);
    if (keyMap.has(k)) return keyMap.get(k);
    for (let i = 0; i < verts.length; i++) { const v = verts[i]; if (Math.abs(v[0] - p[0]) + Math.abs(v[1] - p[1]) + Math.abs(v[2] - p[2]) < 3 * t) { keyMap.set(k, i); return i; } }
    keyMap.set(k, verts.length); verts.push(p.slice()); return verts.length - 1;
  };
  for (const f of faceList) {
    const ids = [];
    for (const p of f) { const i = find(p); if (ids[ids.length - 1] !== i && ids[0] !== i) ids.push(i); }
    if (ids.length >= 3) faces.push(ids);
  }
  return { verts, faces };
}
export function edgesOf(faces) {
  const set = new Map();
  for (const f of faces) for (let i = 0; i < f.length; i++) {
    const a = f[i], b = f[(i + 1) % f.length];
    const k = a < b ? a + ',' + b : b + ',' + a;
    if (!set.has(k)) set.set(k, [Math.min(a, b), Math.max(a, b)]);
  }
  return [...set.values()];
}

// ---------- mass properties of a closed polyhedron (unit density) ----------
// returns {volume, centroid, inertia (3x3 about centroid), area, meanCurv}
export function polyMass(verts, faces) {
  let V = 0, cx = 0, cy = 0, cz = 0;
  let xx = 0, yy = 0, zz = 0, xy = 0, yz = 0, zx = 0, area = 0;
  const o = verts[0];
  for (const f of faces) {
    for (let k = 1; k + 1 < f.length; k++) {
      const a = sub(verts[f[0]], o), b = sub(verts[f[k]], o), c = sub(verts[f[k + 1]], o);
      const det = dot(a, cross(b, c));
      area += 0.5 * norm(cross(sub(b, a), sub(c, a)));
      V += det / 6;
      cx += det * (a[0] + b[0] + c[0]) / 24; cy += det * (a[1] + b[1] + c[1]) / 24; cz += det * (a[2] + b[2] + c[2]) / 24;
      const sq = i => a[i] * a[i] + b[i] * b[i] + c[i] * c[i] + a[i] * b[i] + a[i] * c[i] + b[i] * c[i];
      const pr = (i, j) => 2 * (a[i] * a[j] + b[i] * b[j] + c[i] * c[j]) + a[i] * b[j] + a[j] * b[i] + a[i] * c[j] + a[j] * c[i] + b[i] * c[j] + b[j] * c[i];
      xx += det * sq(0) / 60; yy += det * sq(1) / 60; zz += det * sq(2) / 60;
      xy += det * pr(0, 1) / 120; yz += det * pr(1, 2) / 120; zx += det * pr(2, 0) / 120;
    }
  }
  if (V < 0) { V = -V; cx = -cx; cy = -cy; cz = -cz; xx = -xx; yy = -yy; zz = -zz; xy = -xy; yz = -yz; zx = -zx; }
  const g = V > 0 ? [cx / V, cy / V, cz / V] : [0, 0, 0];
  // second moments about centroid
  const Sxx = xx - V * g[0] * g[0], Syy = yy - V * g[1] * g[1], Szz = zz - V * g[2] * g[2];
  const Sxy = xy - V * g[0] * g[1], Syz = yz - V * g[1] * g[2], Szx = zx - V * g[2] * g[0];
  const I = [[Syy + Szz, -Sxy, -Szx], [-Sxy, Sxx + Szz, -Syz], [-Szx, -Syz, Sxx + Syy]];
  return { volume: V, centroid: add(g, o), inertia: I, area };
}
// Integrated mean curvature M = 1/2 sum_e L_e * theta_e (convex polyhedron, theta = exterior dihedral angle)
export function meanCurvature(verts, faces) {
  const normals = faces.map(f => faceNormal(verts, f));
  const edgeFaces = new Map();
  faces.forEach((f, k) => { for (let i = 0; i < f.length; i++) { const a = f[i], b = f[(i + 1) % f.length]; const key = a < b ? a + ',' + b : b + ',' + a; if (!edgeFaces.has(key)) edgeFaces.set(key, []); edgeFaces.get(key).push(k); } });
  let M = 0;
  for (const [key, fs] of edgeFaces) {
    if (fs.length !== 2) continue;
    const [a, b] = key.split(',').map(Number);
    const L = norm(sub(verts[a], verts[b]));
    const th = Math.acos(Math.max(-1, Math.min(1, dot(normals[fs[0]], normals[fs[1]]))));
    M += 0.5 * L * th;
  }
  return M;
}

// ---------- point / triangle utilities for quadrature of sphero-polyhedra ----------
function distPointSegment2(p, a, b) {
  const ab = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1)));
  const q = add(a, scale(ab, t)); const d = sub(p, q); return dot(d, d);
}
export function distPointTriangle2(p, a, b, c) {
  const n = cross(sub(b, a), sub(c, a)); const nn = dot(n, n);
  if (nn > 0) {
    const ap = sub(p, a);
    const u = dot(cross(sub(b, a), ap), n), v = dot(cross(sub(c, b), sub(p, b)), n), w = dot(cross(sub(a, c), sub(p, c)), n);
    if (u >= 0 && v >= 0 && w >= 0) { const h = dot(ap, n); return h * h / nn; }
  }
  return Math.min(distPointSegment2(p, a, b), distPointSegment2(p, b, c), distPointSegment2(p, c, a));
}
function solidAngle(p, a, b, c) {
  const A = sub(a, p), B = sub(b, p), C = sub(c, p);
  const la = norm(A), lb = norm(B), lc = norm(C);
  const num = dot(A, cross(B, C));
  const den = la * lb * lc + dot(A, B) * lc + dot(A, C) * lb + dot(B, C) * la;
  return 2 * Math.atan2(num, den);
}
// Monte-Carlo-free regular-grid quadrature of a sphero-polyhedron (core + Minkowski radius r).
// Handles points, segments, polygons and closed (possibly non-convex) meshes.
export function spheroQuadrature(verts, edges, faces, r, nGrid = 36, convex = false) {
  const planes = convex && faces.length >= 4 ? faces.map(f => { const n = faceNormal(verts, f); return [n, Math.max(...f.map(i => dot(n, verts[i])))]; }) : null;
  const tris = [];
  for (const f of faces) for (let k = 1; k + 1 < f.length; k++) tris.push([verts[f[0]], verts[f[k]], verts[f[k + 1]]]);
  const closed = faces.length >= 4;
  const lo = [0, 1, 2].map(i => Math.min(...verts.map(v => v[i])) - r);
  const hi = [0, 1, 2].map(i => Math.max(...verts.map(v => v[i])) + r);
  const h = [0, 1, 2].map(i => (hi[i] - lo[i]) / nGrid);
  const r2 = r * r;
  let V = 0, sx = 0, sy = 0, sz = 0, xx = 0, yy = 0, zz = 0, xy = 0, yz = 0, zx = 0;
  const dv = h[0] * h[1] * h[2];
  const segs = edges.map(([a, b]) => [verts[a], verts[b]]);
  for (let i = 0; i < nGrid; i++) for (let j = 0; j < nGrid; j++) for (let k = 0; k < nGrid; k++) {
    const p = [lo[0] + (i + 0.5) * h[0], lo[1] + (j + 0.5) * h[1], lo[2] + (k + 0.5) * h[2]];
    let inside = false;
    if (planes) {
      let smax = -Infinity; for (const [n, d] of planes) { const v = n[0] * p[0] + n[1] * p[1] + n[2] * p[2] - d; if (v > smax) smax = v; }
      if (smax > r) continue;
      if (smax <= 0) inside = true;
    } else if (closed) { let w = 0; for (const t of tris) w += solidAngle(p, t[0], t[1], t[2]); inside = Math.abs(w) > 2 * Math.PI; }
    if (!inside && r > 0) {
      let dmin = Infinity;
      if (tris.length) for (const t of tris) { dmin = Math.min(dmin, distPointTriangle2(p, t[0], t[1], t[2])); if (dmin <= r2) break; }
      if (dmin > r2) for (const s of segs) { dmin = Math.min(dmin, distPointSegment2(p, s[0], s[1])); if (dmin <= r2) break; }
      if (dmin > r2) for (const v of verts) { const d = sub(p, v); dmin = Math.min(dmin, dot(d, d)); if (dmin <= r2) break; }
      inside = dmin <= r2;
    }
    if (!inside) continue;
    V += dv; sx += dv * p[0]; sy += dv * p[1]; sz += dv * p[2];
    xx += dv * p[0] * p[0]; yy += dv * p[1] * p[1]; zz += dv * p[2] * p[2];
    xy += dv * p[0] * p[1]; yz += dv * p[1] * p[2]; zx += dv * p[2] * p[0];
  }
  const g = [sx / V, sy / V, sz / V];
  const Sxx = xx - V * g[0] * g[0], Syy = yy - V * g[1] * g[1], Szz = zz - V * g[2] * g[2];
  const Sxy = xy - V * g[0] * g[1], Syz = yz - V * g[1] * g[2], Szx = zx - V * g[2] * g[0];
  return { volume: V, centroid: g, inertia: [[Syy + Szz, -Sxy, -Szx], [-Sxy, Sxx + Szz, -Syz], [-Szx, -Syz, Sxx + Syy]] };
}
