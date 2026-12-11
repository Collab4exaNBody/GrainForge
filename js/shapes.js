// Particle shapes (sphero-polyhedra in the Rockable sense) and shape library.
import { buildAggregateShapes } from './aggregates.js?v=1796976003';
import { faceNormal, sub, add, scale, dot, cross, norm, normalize, eigenSym3, convexHull, edgesOf, polyMass, meanCurvature,
  spheroQuadrature, boxPoly, clipPoly, indexPoly } from './geom.js?v=1796976003';

const PHI = (1 + Math.sqrt(5)) / 2;

// Build a fully characterised shape from a core (verts, faces, optional edges) and a Minkowski radius.
// opts: { convex: bool, fast: bool (approximate inertia, used for many Voronoi cells), edges }
export function makeShape(name, verts, faces, r, opts = {}) {
  faces = faces || [];
  const edges = opts.edges || (faces.length ? edgesOf(faces) : []);
  let V, c, I;
  const size = Math.max(1e-30, ...verts.map(v => norm(sub(v, verts[0])))) || r;
  if (opts.mass) { V = opts.mass.V; c = opts.mass.c.slice(); I = opts.mass.I; } // given mass properties (unions)
  else if (verts.length === 1) {
    V = 4 / 3 * Math.PI * r ** 3; c = verts[0].slice(); const im = 0.4 * r * r;
    I = [[im * V, 0, 0], [0, im * V, 0], [0, 0, im * V]];
  } else if (faces.length === 0 && verts.length === 2) {
    const a = verts[0], b = verts[1], L = norm(sub(b, a));
    const mc = Math.PI * r * r * L, ms = 4 / 3 * Math.PI * r ** 3;
    V = mc + ms; c = scale(add(a, b), 0.5);
    const Iax = mc * r * r / 2 + ms * 0.4 * r * r;
    const Ipe = mc * (r * r / 4 + L * L / 12) + ms * (0.4 * r * r + L * L / 4 + 3 * L * r / 8);
    const u = normalize(sub(b, a));
    I = [0, 1, 2].map(i => [0, 1, 2].map(j => Ipe * (i === j ? 1 : 0) + (Iax - Ipe) * u[i] * u[j]));
  } else if (faces.length >= 4) {
    const mf = opts.massFaces || faces; // watertight faces for the mass properties, when the face list is not
    const mv = opts.massVerts || verts;
    const core = polyMass(mv, mf);
    const convex = opts.convex !== false;
    const M = convex ? meanCurvature(mv, mf) : 0;
    V = convex ? core.volume + core.area * r + M * r * r + 4 / 3 * Math.PI * r ** 3 : core.volume + core.area * r;
    if (r <= 1e-4 * size) { c = core.centroid; I = core.inertia; }
    else if (opts.fast && convex) {
      // inertia ratio of the polyhedron whose faces are pushed out by r (close to the sphero-polyhedron)
      const lo = [0, 1, 2].map(i => Math.min(...verts.map(v => v[i])) - 2 * r);
      const hi = [0, 1, 2].map(i => Math.max(...verts.map(v => v[i])) + 2 * r);
      let poly = boxPoly(lo, hi);
      for (const f of mf) {
        const n = faceNormal(mv, f);
        poly = clipPoly(poly, n, f.reduce((m, i) => Math.max(m, dot(n, mv[i])), -Infinity) + r);
      }
      const ip = indexPoly(poly); const mp = polyMass(ip.verts, ip.faces);
      c = core.centroid; I = mp.inertia.map(row => row.map(x => x * V / mp.volume));
    } else if (faces.reduce((s, f) => s + f.length - 2, 0) <= 600) {
      const q = spheroQuadrature(verts, edges, faces, r, convex ? 48 : 32, convex);
      c = q.centroid; I = q.inertia.map(row => row.map(x => x * V / q.volume));
      if (!convex) V = q.volume;
    } else { c = core.centroid; I = core.inertia.map(row => row.map(x => x * V / core.volume)); }
  } else {
    // open polygon(s) or polyline: quadrature
    const q = spheroQuadrature(verts, edges, faces, r, 40);
    V = q.volume; c = q.centroid; I = q.inertia;
  }
  const eig = opts.keepFrame ? { values: [I[0][0], I[1][1], I[2][2]], vectors: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] } : eigenSym3(I);
  let R = eig.vectors; // columns: principal axes in input frame
  { const d = dot(R[0], cross(R[1], R[2])); if (d < 0) R = [R[0], R[1], scale(R[2], -1)]; } // right-handed frame
  const pv = verts.map(v => { const d = sub(v, c); return [dot(d, R[0]), dot(d, R[1]), dot(d, R[2])]; });
  const lo = [0, 1, 2].map(i => Math.min(...pv.map(v => v[i])));
  const hi = [0, 1, 2].map(i => Math.max(...pv.map(v => v[i])));
  const boundR = Math.max(...pv.map(v => norm(v))) + r;
  return {
    name, radius: r, verts: pv, edges, faces, volume: V,
    Im: eig.values.map(x => Math.max(x, 0) / V),
    obb: { extent: [0, 1, 2].map(i => (hi[i] - lo[i]) / 2 + r), center: [0, 1, 2].map(i => (hi[i] + lo[i]) / 2) },
    axes: R, centroid: c, boundR,
  };
}

// Rescale the core and the radius so that the equivalent-volume sphere radius is 1.
export function normalizeShape(name, verts, faces, r, opts = {}) {
  const s0 = makeShape(name, verts, faces, r, opts);
  const k = Math.cbrt((4 / 3 * Math.PI) / s0.volume);
  return makeShape(name, s0.verts.map(v => scale(v, k)), faces, r * k, { ...opts, edges: s0.edges });
}

// --------------------------- shape library ---------------------------
function hullShape(name, pts, rRel, extra = {}) {
  const h = convexHull(pts);
  const size = Math.max(...pts.map(p => norm(p)));
  return normalizeShape(name, h.verts, h.faces, rRel * size, { convex: true, ...extra });
}
export const SHAPE_LIBRARY = {
  sphere: { label: 'Sphère', params: [] },
  rice: { label: 'Sphérocylindre (riz)', params: [['aspect', 'Élancement L/D', 2]] },
  box: { label: 'Parallélépipède arrondi', params: [['a', 'Côté a', 1], ['b', 'Côté b', 1], ['c', 'Côté c', 1], ['rRel', 'Rayon d’arrondi (relatif)', 0.05]] },
  tetra: { label: 'Tétraèdre', params: [['rRel', 'Rayon d’arrondi (relatif)', 0.05]] },
  octa: { label: 'Octaèdre', params: [['rRel', 'Rayon d’arrondi (relatif)', 0.05]] },
  dodeca: { label: 'Dodécaèdre', params: [['rRel', 'Rayon d’arrondi (relatif)', 0.05]] },
  icosa: { label: 'Icosaèdre', params: [['rRel', 'Rayon d’arrondi (relatif)', 0.05]] },
  prism: { label: 'Prisme / cylindre polygonal', params: [['n', 'Nombre de côtés', 6], ['aspect', 'Hauteur / diamètre', 1], ['rRel', 'Rayon d’arrondi (relatif)', 0.05]] },
  rock: { label: 'Cailloux convexes aléatoires', params: [['nv', 'Sommets par caillou', 14], ['ea', 'Allongement b/a', 0.8], ['eb', 'Aplatissement c/a', 0.6], ['variants', 'Nombre de formes différentes', 8], ['rRel', 'Rayon d’arrondi (relatif)', 0.03]] },
  clump: { label: 'Clumps (sphères soudées)', params: [['ns', 'Sphères par clump', 6], ['ov', 'Recouvrement entre sphères (0 à 0,9)', 0.4], ['ea', 'Allongement b/a', 0.7], ['eb', 'Aplatissement c/a', 0.5], ['variants', 'Nombre de formes différentes', 8]] },
  aggregate: { label: 'Agrégats fractals de formes pleines', params: [['monomer', 'Particule primaire', 'sphère', ['sphère', 'pétale', 'cube', 'octaèdre', 'icosaèdre', 'forme importée']], ['a', 'Rayon des particules primaires (absolu, unités du domaine)', 0.1], ['np', 'Particules primaires par agrégat (min)', 10], ['npMax', 'Particules primaires par agrégat (max)', 60], ['df', 'Dimension fractale Df', 1.8], ['kf', 'Préfacteur kf', 1.3], ['ov', 'Interpénétration des particules primaires (fraction du rayon, 0 à 0,5, mode rigide)', 0.1], ['mode', 'Assemblage', 'rigide (une forme, Rockable et exaDEM)', ['rigide (une forme, Rockable et exaDEM)', 'collé par cluster (cassable, Rockable)']], ['pw', 'Pétale : largeur / longueur', 0.5], ['pt', 'Pétale : épaisseur / longueur', 0.15], ['rRel', 'Polyèdres : rayon d’arrondi relatif', 0.1], ['variants', 'Nombre d’agrégats différents', 12]] },
  fractal: { label: 'Agrégats fractals (monomères)', params: [['np', 'Monomères par agrégat (min)', 30], ['npMax', 'Monomères par agrégat (max, 0 = même nombre)', 0], ['df', 'Dimension fractale Df', 1.8], ['kf', 'Préfacteur kf', 1.3], ['ov', 'Recouvrement des monomères (frittage, 0 à 0,5)', 0], ['variants', 'Nombre de formes différentes', 6]] },
};

// Fractal aggregate of np monomers of radius 1, tunable dimension (Filippov, Zurita & Rosner 2000):
// the n-th monomer is placed at distance G_n from the centre of mass of the n-1 first ones, in contact with
// one of them, so that n = kf (Rg / a)^Df holds at every step.
function fractalAggregate(np, df, kf, ov, rng) {
  const a = 1, dc = 2 * a * (1 - ov); // contact distance between monomer centres
  const P = [[0, 0, 0]];
  const rand = () => { const u = [rng.normal(), rng.normal(), rng.normal()]; const l = Math.hypot(...u) || 1; return u.map(x => x / l); };
  if (np > 1) P.push(scale(rand(), dc));
  for (let n = 3; n <= np; n++) {
    const m = n - 1;
    const cm = [0, 1, 2].map(k => P.reduce((s, p) => s + p[k], 0) / m);
    const G2 = n * n * a * a / (n - 1) * (n / kf) ** (2 / df) - n * a * a / (n - 1) - n * a * a * ((n - 1) / kf) ** (2 / df);
    let G = Math.sqrt(Math.max(G2, 0)) * (1 - ov / 2);
    let placed = false;
    for (let tries = 0; tries < 4000 && !placed; tries++) {
      if (tries && tries % 800 === 0) G *= 1.05; // relax the constraint when stuck
      // monomer j whose contact sphere (radius dc) intersects the sphere of radius G around the centre of mass
      const j = Math.floor(rng.next() * m), pj = P[j];
      const v = sub(pj, cm), dj = norm(v);
      if (dj > G + dc || dj < Math.abs(G - dc)) continue;
      // circle: points x with |x - cm| = G and |x - pj| = dc
      const u = dj > 1e-12 ? scale(v, 1 / dj) : rand();
      const t = (G * G - dc * dc + dj * dj) / (2 * Math.max(dj, 1e-12)); // distance from cm along u
      const rc = Math.sqrt(Math.max(0, G * G - t * t));
      let w = rand(); w = sub(w, scale(u, dot(w, u))); const lw = norm(w); if (lw < 1e-9) continue; w = scale(w, 1 / lw);
      const x = add(cm, add(scale(u, t), scale(w, rc)));
      if (P.every((p, k) => k === j || norm(sub(p, x)) >= dc * (1 - 1e-9))) { P.push(x); placed = true; }
    }
    if (!placed) { // fallback: stick to a random monomer, away from the others
      for (let tries = 0; tries < 4000 && !placed; tries++) {
        const j = Math.floor(rng.next() * P.length), x = add(P[j], scale(rand(), dc));
        if (P.every((p, k) => k === j || norm(sub(p, x)) >= dc * (1 - 1e-9))) { P.push(x); placed = true; }
      }
    }
  }
  return P;
}
// Compact clump: spheres attached one by one to a random sphere of the clump (centre distance 2a(1-ov)),
// then the centres are stretched to the requested aspect ratios.
function randomClump(ns, ov, ea, eb, rng) {
  const dc = 2 * (1 - ov), P = [[0, 0, 0]];
  const rand = () => { const u = [rng.normal(), rng.normal(), rng.normal()]; const l = Math.hypot(...u) || 1; return u.map(x => x / l); };
  for (let n = 1; n < ns; n++) {
    let best = null, bd = Infinity;
    for (let tries = 0; tries < 40; tries++) { // most compact admissible attachment among a few trials
      const j = Math.floor(rng.next() * P.length), x = add(P[j], scale(rand(), dc));
      if (!P.every((p, k) => k === j || norm(sub(p, x)) >= dc * 0.999)) continue;
      const d = norm(x); if (d < bd) { bd = d; best = x; }
    }
    P.push(best || add(P[P.length - 1], scale(rand(), dc)));
  }
  return P.map(p => [p[0], p[1] * ea, p[2] * eb]);
}

export function buildLibraryShapes(kind, p, rng) {
  switch (kind) {
    case 'sphere': return [makeShape('Sphere', [[0, 0, 0]], [], 1)];
    case 'rice': {
      // core segment length L, radius 1 -> aspect = (L+2)/2
      const L = Math.max(0, 2 * p.aspect - 2);
      return [normalizeShape('Rice', [[0, 0, -L / 2], [0, 0, L / 2]], [], 1, { edges: L > 0 ? [[0, 1]] : [] })];
    }
    case 'box': {
      const a = p.a / 2, b = p.b / 2, c = p.c / 2;
      const pts = [];
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) pts.push([sx * a, sy * b, sz * c]);
      return [hullShape('Box', pts, p.rRel)];
    }
    case 'tetra': return [hullShape('Tetra', [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]], p.rRel)];
    case 'octa': return [hullShape('Octa', [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], p.rRel)];
    case 'dodeca': {
      const pts = [];
      for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [-1, 1]) pts.push([a, b, c]);
      for (const a of [-1, 1]) for (const b of [-1, 1]) { pts.push([0, a / PHI, b * PHI]); pts.push([a / PHI, b * PHI, 0]); pts.push([a * PHI, 0, b / PHI]); }
      return [hullShape('Dodeca', pts, p.rRel)];
    }
    case 'icosa': {
      const pts = [];
      for (const a of [-1, 1]) for (const b of [-1, 1]) { pts.push([0, a, b * PHI]); pts.push([a, b * PHI, 0]); pts.push([a * PHI, 0, b]); }
      return [hullShape('Icosa', pts, p.rRel)];
    }
    case 'prism': {
      const n = Math.max(3, Math.round(p.n)), h = p.aspect; const pts = [];
      for (let i = 0; i < n; i++) { const t = 2 * Math.PI * i / n; pts.push([Math.cos(t), Math.sin(t), -h]); pts.push([Math.cos(t), Math.sin(t), h]); }
      return [hullShape('Prism' + n, pts, p.rRel)];
    }
    case 'aggregate': return buildAggregateShapes(p, rng, p.imported);
    case 'clump': case 'fractal': {
      const out = [], nvar = Math.max(1, Math.round(p.variants));
      for (let k = 0; k < nvar; k++) {
        const P = kind === 'clump' ? randomClump(Math.max(1, Math.round(p.ns)), Math.min(0.9, Math.max(0, p.ov)), p.ea, p.eb, rng)
          : fractalAggregate(Math.max(2, Math.round(p.npMax > p.np ? p.np + rng.next() * (p.npMax - p.np) : p.np)), Math.min(3, Math.max(1, p.df)), Math.max(0.1, p.kf), Math.min(0.5, Math.max(0, p.ov)), rng);
        // vertex-only shape: a cluster of spheres of radius 1 (Rockable and exaDEM read it as a clump)
        out.push(normalizeShape((kind === 'clump' ? 'Clump' : 'Fractal') + k, P, [], 1, { edges: [] }));
      }
      // distributed number of monomers: one common scale, so that every aggregate has the same monomer radius
      // (bigger aggregates are bigger; the size distribution then scales them all alike)
      if (kind === 'fractal' && p.npMax > p.np && out.length > 1) {
        const rel = out.map(sh => 1 / sh.radius); // monomer radius is 1 before normalisation: volume scale = sh.radius^-3
        const Vm = out.reduce((a, sh) => a + sh.volume / sh.radius ** 3, 0) / out.length, kc = Math.cbrt((4 / 3 * Math.PI) / Vm);
        return out.map((sh, k) => makeShape(sh.name, sh.verts.map(v => scale(v, kc * rel[k])), [], kc, { edges: [] }));
      }
      return out;
    }
    case 'rock': {
      const out = [];
      const nv = Math.max(5, Math.round(p.nv)), nvar = Math.max(1, Math.round(p.variants));
      for (let k = 0; k < nvar; k++) {
        const pts = [];
        for (let i = 0; i < nv; i++) {
          const u = rng.normal(), v = rng.normal(), w = rng.normal(); const n = Math.hypot(u, v, w) || 1;
          const rad = 0.85 + 0.3 * rng.next();
          pts.push([rad * u / n, rad * p.ea * v / n, rad * p.eb * w / n]);
        }
        try { out.push(hullShape('Rock' + k, pts, p.rRel)); } catch (e) { k--; }
      }
      return out;
    }
  }
  throw new Error('Forme inconnue ' + kind);
}

// --------------------------- import ---------------------------
export function parseOBJ(text) {
  const verts = [], faces = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim().split(/\s+/);
    if (t[0] === 'v') verts.push([+t[1], +t[2], +t[3]]);
    else if (t[0] === 'f') faces.push(t.slice(1).map(s => { const i = parseInt(s.split('/')[0], 10); return i < 0 ? verts.length + i : i - 1; }));
  }
  return { verts, faces };
}
export function parseSTL(buf) {
  const bytes = new Uint8Array(buf);
  const head = new TextDecoder().decode(bytes.slice(0, Math.min(bytes.length, 512)));
  const dv = new DataView(buf);
  const nTri = bytes.length >= 84 ? dv.getUint32(80, true) : 0;
  const tris = [];
  if (bytes.length === 84 + nTri * 50 || !/^\s*solid[\s\S]*facet/.test(head)) {
    for (let i = 0; i < nTri; i++) {
      const o = 84 + i * 50 + 12; const t = [];
      for (let k = 0; k < 3; k++) t.push([dv.getFloat32(o + k * 12, true), dv.getFloat32(o + k * 12 + 4, true), dv.getFloat32(o + k * 12 + 8, true)]);
      tris.push(t);
    }
  } else {
    const txt = new TextDecoder().decode(bytes); const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g; let m, cur = [];
    while ((m = re.exec(txt))) { cur.push([+m[1], +m[2], +m[3]]); if (cur.length === 3) { tris.push(cur); cur = []; } }
  }
  // weld vertices
  const verts = [], faces = [], map = new Map();
  for (const t of tris) faces.push(t.map(p => { const k = p.map(x => x.toPrecision(7)).join(','); if (!map.has(k)) { map.set(k, verts.length); verts.push(p); } return map.get(k); }));
  return { verts, faces: faces.filter(f => f[0] !== f[1] && f[1] !== f[2] && f[0] !== f[2]) };
}
// Parse a Rockable shape file; returns [{name, radius, verts, edges, faces}]
export function parseSHP(text) {
  const out = []; const tok = text.split(/\s+/).filter(Boolean); let i = 0; let cur = null;
  while (i < tok.length) {
    const t = tok[i++];
    if (t === '<') cur = { name: 'Imported', radius: 0, verts: [], edges: [], faces: [] };
    else if (t === '>') { if (cur) out.push(cur); cur = null; }
    else if (!cur) continue;
    else if (t === 'name') cur.name = tok[i++];
    else if (t === 'radius') cur.radius = +tok[i++];
    else if (t === 'nv') { const n = +tok[i++]; for (let k = 0; k < n; k++) cur.verts.push([+tok[i++], +tok[i++], +tok[i++]]); }
    else if (t === 'ne') { const n = +tok[i++]; for (let k = 0; k < n; k++) cur.edges.push([+tok[i++], +tok[i++]]); }
    else if (t === 'nf') { const n = +tok[i++]; for (let k = 0; k < n; k++) { const m = +tok[i++]; const f = []; for (let j = 0; j < m; j++) f.push(+tok[i++]); cur.faces.push(f); } }
  }
  return out;
}
// Build a normalised shape from imported mesh data.
export function shapeFromMesh(name, mesh, rRel, useHull) {
  const size = Math.max(...mesh.verts.map(v => norm(sub(v, mesh.verts[0]))));
  if (!mesh.faces.length && !(mesh.edges && mesh.edges.length) && mesh.verts.length >= 1 && mesh.radius > 0) // clump of spheres
    return normalizeShape(name, mesh.verts, [], mesh.radius, { edges: [] });
  if (useHull || !mesh.faces.length) {
    if (mesh.verts.length < 4) return normalizeShape(name, mesh.verts, [], (mesh.radius ?? rRel * size) || 0.05 * size, { edges: mesh.edges });
    const h = convexHull(mesh.verts);
    return normalizeShape(name, h.verts, h.faces, mesh.radius ?? rRel * size, { convex: true });
  }
  return normalizeShape(name, mesh.verts, mesh.faces, mesh.radius ?? rRel * size, { convex: false });
}
