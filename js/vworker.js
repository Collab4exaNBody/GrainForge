// Web Worker: Voronoi / Laguerre cells and Lloyd steps for a range of seeds (see voronoiCore in generators.js)
import { voronoiCore, makeSizeField } from './generators.js?v=1796976003';
import { buildMeshDomain } from './meshdomain.js?v=1796976003';
let core = null, seeds = null;
self.onmessage = e => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      let d = m.dom, isMesh = false;
      if (m.mesh) { d = buildMeshDomain({ verts: m.mesh.verts, faces: m.mesh.tris }, 1, m.mesh.name); d.convex = m.mesh.convex; isMesh = true; }
      const field = m.sizePoints ? makeSizeField(m.sizePoints, m.box, { scale: m.fieldScale || 1 }) : null;
      seeds = new Float64Array(3 * m.o.N);
      core = voronoiCore({ ...m.o, d, isMesh, field, seeds, w: Float64Array.from(m.o.w) });
      self.postMessage({ type: 'ready' });
    } else if (m.type === 'lloyd') {
      seeds.set(m.seeds); core.rebuild();
      const out = new Float64Array(3 * (m.i1 - m.i0));
      const maxMove = core.lloydRange(m.i0, m.i1, m.omega, out);
      self.postMessage({ out, maxMove }, [out.buffer]);
    } else if (m.type === 'vol') {
      seeds.set(m.seeds); if (m.w) core.setWeights(m.w); core.rebuild();
      const out = new Float64Array(4 * (m.i1 - m.i0));
      core.volRange(m.i0, m.i1, out);
      self.postMessage({ out }, [out.buffer]);
    } else if (m.type === 'cells') {
      if (m.w) core.setWeights(m.w);
      seeds.set(m.seeds); core.rebuild();
      const polys = [];
      for (let i = m.i0; i < m.i1; i++) polys.push(core.cellOf(i, m.offs[i - m.i0], m.offs[i - m.i0]));
      self.postMessage({ polys });
    }
  } catch (err) { self.postMessage({ error: String(err && err.message || err) }); }
};
