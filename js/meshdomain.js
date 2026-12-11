// Arbitrary closed triangle mesh (STL/OBJ) used as a generation domain.
// Provides fast inside test (ray parity on an xy column grid) and distance to the surface (3D triangle grid).
import { polyMass, distPointTriangle2, convexHull } from './geom.js?v=1796976003';

function closestOnTriangle(p, a, b, c) { // Ericson, Real-Time Collision Detection
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const dt = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const d1 = dt(ab, ap), d2 = dt(ac, ap); if (d1 <= 0 && d2 <= 0) return a;
  const bp = [p[0] - b[0], p[1] - b[1], p[2] - b[2]], d3 = dt(ab, bp), d4 = dt(ac, bp); if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return [a[0] + v * ab[0], a[1] + v * ab[1], a[2] + v * ab[2]]; }
  const cp = [p[0] - c[0], p[1] - c[1], p[2] - c[2]], d5 = dt(ab, cp), d6 = dt(ac, cp); if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return [a[0] + w * ac[0], a[1] + w * ac[1], a[2] + w * ac[2]]; }
  const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); return [b[0] + w * (c[0] - b[0]), b[1] + w * (c[1] - b[1]), b[2] + w * (c[2] - b[2])]; }
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
  return [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w];
}

// Make neighbouring triangles agree on orientation (files such as Rockable .shp do not orient faces):
// two triangles sharing an edge must traverse it in opposite directions. Breadth-first over each connected part.
function orientConsistently(tris) {
  const edges = new Map(), key = (a, b) => a < b ? a + ',' + b : b + ',' + a;
  tris.forEach((t, i) => { for (let k = 0; k < 3; k++) { const e = key(t[k], t[(k + 1) % 3]); if (!edges.has(e)) edges.set(e, []); edges.get(e).push(i); } });
  const done = new Uint8Array(tris.length);
  const dirOf = (t, a, b) => { for (let k = 0; k < 3; k++) { if (t[k] === a && t[(k + 1) % 3] === b) return 1; if (t[k] === b && t[(k + 1) % 3] === a) return -1; } return 0; };
  for (let s = 0; s < tris.length; s++) {
    if (done[s]) continue; done[s] = 1; const queue = [s];
    while (queue.length) {
      const i = queue.pop(), t = tris[i];
      for (let k = 0; k < 3; k++) {
        const a = t[k], b = t[(k + 1) % 3], list = edges.get(key(a, b));
        if (list.length !== 2) continue; // boundary or non-manifold edge
        const j = list[0] === i ? list[1] : list[0]; if (done[j]) continue;
        if (dirOf(tris[j], a, b) === 1) { const u = tris[j], x = u[1]; u[1] = u[2]; u[2] = x; }
        done[j] = 1; queue.push(j);
      }
    }
  }
}

// mesh: {verts, faces}; scale: factor applied before translating the bounding box to the origin
export function buildMeshDomain(mesh, scale = 1, name = 'mesh') {
  const tris = [];
  for (const f of mesh.faces) for (let k = 1; k + 1 < f.length; k++) tris.push([f[0], f[k], f[k + 1]]);
  if (tris.length < 4) throw new Error('Le maillage doit être un volume fermé');
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const v of mesh.verts) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k] * scale); hi[k] = Math.max(hi[k], v[k] * scale); }
  const verts = mesh.verts.map(v => [v[0] * scale - lo[0], v[1] * scale - lo[1], v[2] * scale - lo[2]]);
  const L = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  orientConsistently(tris);
  let mp = polyMass(verts, tris);
  // orient outward (positive signed volume)
  let sv = 0; for (const [a, b, c] of tris) { const A = verts[a], B = verts[b], C = verts[c]; sv += A[0] * (B[1] * C[2] - B[2] * C[1]) - A[1] * (B[0] * C[2] - B[2] * C[0]) + A[2] * (B[0] * C[1] - B[1] * C[0]); }
  if (sv < 0) for (const t of tris) { const x = t[1]; t[1] = t[2]; t[2] = x; }
  const T = tris.length;
  const P = new Float64Array(9 * T), N = new Float64Array(3 * T), D = new Float64Array(T);
  tris.forEach((t, i) => {
    for (let k = 0; k < 3; k++) P.set(verts[t[k]], 9 * i + 3 * k);
    const a = verts[t[0]], b = verts[t[1]], c = verts[t[2]];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l; N[3 * i] = nx; N[3 * i + 1] = ny; N[3 * i + 2] = nz; D[i] = nx * a[0] + ny * a[1] + nz * a[2];
  });
  // 3D grid of triangles
  const nc = Math.max(4, Math.min(64, Math.ceil(2 * Math.cbrt(T))));
  const h = Math.max(...L) / nc;
  const n = L.map(x => Math.max(1, Math.ceil(x / h)));
  const cells = new Map();
  const ci = (x, k) => Math.max(0, Math.min(n[k] - 1, Math.floor(x / h)));
  for (let i = 0; i < T; i++) {
    const xs = [P[9 * i], P[9 * i + 3], P[9 * i + 6]], ys = [P[9 * i + 1], P[9 * i + 4], P[9 * i + 7]], zs = [P[9 * i + 2], P[9 * i + 5], P[9 * i + 8]];
    for (let z = ci(Math.min(...zs), 2); z <= ci(Math.max(...zs), 2); z++) for (let y = ci(Math.min(...ys), 1); y <= ci(Math.max(...ys), 1); y++) for (let x = ci(Math.min(...xs), 0); x <= ci(Math.max(...xs), 0); x++) {
      const key = (z * n[1] + y) * n[0] + x; if (!cells.has(key)) cells.set(key, []); cells.get(key).push(i);
    }
  }
  // xy columns for ray casting along +z
  const cols = new Map();
  for (let i = 0; i < T; i++) {
    const xs = [P[9 * i], P[9 * i + 3], P[9 * i + 6]], ys = [P[9 * i + 1], P[9 * i + 4], P[9 * i + 7]];
    for (let y = ci(Math.min(...ys), 1); y <= ci(Math.max(...ys), 1); y++) for (let x = ci(Math.min(...xs), 0); x <= ci(Math.max(...xs), 0); x++) {
      const key = y * n[0] + x; if (!cols.has(key)) cols.set(key, []); cols.get(key).push(i);
    }
  }
  const stamp = new Int32Array(T); let tag = 0;
  const inside = (x, y, z) => {
    if (x < 0 || y < 0 || z < 0 || x > L[0] || y > L[1] || z > L[2]) return false;
    const list = cols.get(ci(y, 1) * n[0] + ci(x, 0)); if (!list) return false;
    // slightly skewed ray origin avoids hitting edges exactly
    const px = x + 1.37e-9 * h, py = y + 2.11e-9 * h;
    let up = 0, down = 0, onEdge = false;
    for (const i of list) {
      const o = 9 * i;
      const ax = P[o] - px, ay = P[o + 1] - py, bx = P[o + 3] - px, by = P[o + 4] - py, cx = P[o + 6] - px, cy = P[o + 7] - py;
      const w0 = bx * cy - by * cx, w1 = cx * ay - cy * ax, w2 = ax * by - ay * bx;
      const s = w0 + w1 + w2; if (s === 0) continue; // vertical triangle
      const tol = 1e-12 * Math.abs(s);
      const pos = w0 > tol && w1 > tol && w2 > tol, neg = w0 < -tol && w1 < -tol && w2 < -tol;
      if (!(pos || neg)) { if ((w0 >= -tol && w1 >= -tol && w2 >= -tol) || (w0 <= tol && w1 <= tol && w2 <= tol)) onEdge = true; continue; }
      const zh = (w0 * P[o + 2] + w1 * P[o + 5] + w2 * P[o + 8]) / s;
      if (zh > z) up++; else down++;
    }
    const a1 = (up & 1) === 1, a2 = (down & 1) === 1;
    if (!onEdge && a1 === a2) return a1;
    // ambiguous ray (through an edge or a vertex): use the side of the closest boundary triangle
    const c = closest(x, y, z); if (!c) return a1;
    const k = c.tri; return N[3 * k] * (x - c[0]) + N[3 * k + 1] * (y - c[1]) + N[3 * k + 2] * (z - c[2]) < 0;
  };
  // triangles whose cells are within reach of p
  const near = (x, y, z, reach, fn) => {
    tag++;
    const x0 = ci(x - reach, 0), x1 = ci(x + reach, 0), y0 = ci(y - reach, 1), y1 = ci(y + reach, 1), z0 = ci(z - reach, 2), z1 = ci(z + reach, 2);
    for (let cz = z0; cz <= z1; cz++) for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const list = cells.get((cz * n[1] + cy) * n[0] + cx); if (!list) continue;
      for (const i of list) { if (stamp[i] === tag) continue; stamp[i] = tag; fn(i); }
    }
  };
  const tri = i => [[P[9 * i], P[9 * i + 1], P[9 * i + 2]], [P[9 * i + 3], P[9 * i + 4], P[9 * i + 5]], [P[9 * i + 6], P[9 * i + 7], P[9 * i + 8]]];
  // distance to the surface, searched up to maxD (returns >= maxD when nothing closer)
  const dist = (x, y, z, maxD) => {
    let best = maxD * maxD; const p = [x, y, z];
    near(x, y, z, maxD, i => { const [a, b, c] = tri(i); const d2 = distPointTriangle2(p, a, b, c); if (d2 < best) best = d2; });
    return Math.sqrt(best);
  };
  const closest = (x, y, z) => {
    const p = [x, y, z]; let best = Infinity, bp = null, bi = -1;
    for (let reach = h; reach < 4 * Math.max(...L) + h; reach *= 2) {
      near(x, y, z, reach, i => { const [a, b, c] = tri(i); const q = closestOnTriangle(p, a, b, c); const d2 = (q[0] - x) ** 2 + (q[1] - y) ** 2 + (q[2] - z) ** 2; if (d2 < best) { best = d2; bp = q; bi = i; } });
      if (bp && Math.sqrt(best) <= reach) break;
    }
    if (bp) bp.tri = bi;
    return bp;
  };
  // convex volume? (enables exact clipping of glued cells)
  let convex = false;
  if (T <= 20000) { try { const hv = Math.abs(polyMass(...(hh => [hh.verts, hh.faces])(convexHull(verts))).volume); convex = hv <= Math.abs(mp.volume) * (1 + 1e-6); } catch (e) { } }
  return { type: 'mesh', name, L, verts, tris, volume: Math.abs(mp.volume), P, N, D, T, inside, dist, closest, near, cellSize: h, convex };
}

export function meshToSTL(d, name = 'container') {
  const out = [`solid ${name}`];
  for (let i = 0; i < d.T; i++) {
    out.push(`facet normal ${d.N[3 * i]} ${d.N[3 * i + 1]} ${d.N[3 * i + 2]}`, ' outer loop');
    for (let k = 0; k < 3; k++) out.push(`  vertex ${d.P[9 * i + 3 * k]} ${d.P[9 * i + 3 * k + 1]} ${d.P[9 * i + 3 * k + 2]}`);
    out.push(' endloop', 'endfacet');
  }
  out.push(`endsolid ${name}`);
  return out.join('\n') + '\n';
}

// Closed surface of a Rockable shape (sphero-polyhedron) for use as a domain:
// - with faces: the faces pushed outward by the Minkowski radius (rounded edges become sharp);
// - without faces (sphere, rice, polyline, polygon): convex hull of spheres of radius r around the vertices.
export function meshFromShp(shp) {
  const r = shp.radius || 0;
  const closed = shp.faces.length >= 4;
  if (closed) {
    let mesh = { verts: shp.verts.map(v => v.slice()), faces: shp.faces.map(f => f.slice()) };
    // convex shape (every vertex on its hull): use the hull, whose faces are consistently oriented
    try { const h = convexHull(shp.verts); if (h.verts.length === shp.verts.length) mesh = h; } catch (e) { }
    if (r <= 0) return mesh;
    const d0 = buildMeshDomain(mesh, 1);
    const shift = mesh.verts.map((v, i) => [v[0] - d0.verts[i][0], v[1] - d0.verts[i][1], v[2] - d0.verts[i][2]]); // undo the bbox translation
    const off = offsetVerts(d0, r);
    return { verts: off.map((v, i) => [v[0] + shift[i][0], v[1] + shift[i][1], v[2] + shift[i][2]]), faces: d0.tris };
  }
  if (r <= 0) throw new Error('Forme sans faces ni rayon : pas de volume');
  const pts = [];
  const n = shp.verts.length === 1 ? 400 : 160; // Fibonacci directions
  for (const v of shp.verts) for (let k = 0; k < n; k++) {
    const z = 1 - 2 * (k + 0.5) / n, rr = Math.sqrt(1 - z * z), a = k * Math.PI * (3 - Math.sqrt(5));
    pts.push([v[0] + r * rr * Math.cos(a), v[1] + r * rr * Math.sin(a), v[2] + r * z]);
  }
  return convexHull(pts);
}
// Move the vertices of a mesh domain outward so that each face plane moves by t (least squares per vertex).
export function offsetVerts(d, t) {
  const adj = d.verts.map(() => new Map());
  d.tris.forEach((tr, i) => { const n = [d.N[3 * i], d.N[3 * i + 1], d.N[3 * i + 2]]; const key = n.map(x => Math.round(x * 1e4)).join(','); for (const v of tr) adj[v].set(key, n); });
  return d.verts.map((v, i) => {
    const M = [[1e-6, 0, 0], [0, 1e-6, 0], [0, 0, 1e-6]], b = [0, 0, 0];
    for (const n of adj[i].values()) for (let r = 0; r < 3; r++) { b[r] += n[r] * t; for (let q = 0; q < 3; q++) M[r][q] += n[r] * n[q]; }
    const det = M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
    const inv = [[M[1][1] * M[2][2] - M[1][2] * M[2][1], M[0][2] * M[2][1] - M[0][1] * M[2][2], M[0][1] * M[1][2] - M[0][2] * M[1][1]],
      [M[1][2] * M[2][0] - M[1][0] * M[2][2], M[0][0] * M[2][2] - M[0][2] * M[2][0], M[0][2] * M[1][0] - M[0][0] * M[1][2]],
      [M[1][0] * M[2][1] - M[1][1] * M[2][0], M[0][1] * M[2][0] - M[0][0] * M[2][1], M[0][0] * M[1][1] - M[0][1] * M[1][0]]];
    const dlt = [0, 1, 2].map(r => (inv[r][0] * b[0] + inv[r][1] * b[1] + inv[r][2] * b[2]) / det);
    const l = Math.hypot(...dlt), k = l > 3 * t ? 3 * t / l : 1;
    return [v[0] + dlt[0] * k, v[1] + dlt[1] * k, v[2] + dlt[2] * k];
  });
}
