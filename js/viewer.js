// 3D viewer (three.js): instanced spheres / polyhedra, domain outline, cut plane.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ConvexHull } from 'three/addons/math/ConvexHull.js';

const PALETTE = [[0.13, 0.25, 0.45], [0.16, 0.5, 0.62], [0.42, 0.7, 0.55], [0.93, 0.78, 0.35], [0.91, 0.15, 0.1]];
function ramp(t) {
  t = Math.min(1, Math.max(0, t)) * (PALETTE.length - 1); const i = Math.min(PALETTE.length - 2, Math.floor(t)), f = t - i;
  const a = PALETTE[i], b = PALETTE[i + 1]; return [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2])];
}

export class Viewer {
  constructor(el) {
    this.el = el;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.localClippingEnabled = true;
    el.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1000);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.addEventListener('change', () => this.render());
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x404858, 1.6));
    const dl = new THREE.DirectionalLight(0xffffff, 1.8); dl.position.set(3, -2, 5); this.scene.add(dl);
    this.camLight = dl;
    this.group = new THREE.Group(); this.scene.add(this.group);
    this.clip = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 1e9);
    this.colorMode = 'size';
    const ro = new ResizeObserver(() => this.resize()); ro.observe(el); this.ro = ro;
    this.resize();
  }
  render() {
    if (this.pending) return; this.pending = true;
    requestAnimationFrame(() => { this.pending = false; this.renderer.render(this.scene, this.camera); });
  }
  setTheme(dark) { this.scene.background = new THREE.Color(dark ? 0x101316 : 0xeef1f3); if (this.outline) this.outline.material.color.set(dark ? 0x8a949c : 0x30363b); this.render(); }
  resize() {
    const w = this.el.clientWidth || 300, h = this.el.clientHeight || 300;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.render();
  }
  clear() {
    for (const c of [...this.group.children]) { this.group.remove(c); c.geometry && c.geometry.dispose(); c.material && c.material.dispose(); }
    this.outline = null; this.wallGroup = null;
  }
  setWalls(W, domain) { // translucent planes for the walls that will be exported
    if (this.wallGroup) { this.group.remove(this.wallGroup); this.wallGroup.traverse(o => { o.geometry && o.geometry.dispose(); o.material && o.material.dispose(); }); this.wallGroup = null; }
    if (!W || !W.size || !domain || !this.box || !(domain.type === 'box' || domain.type === 'cylinder')) { this.render(); return; }
    const g = new THREE.Group(), b = this.box, e = 0.04 * Math.max(...b);
    const mat = () => new THREE.MeshBasicMaterial({ color: 0x8a5a2b, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
    const edge = () => new THREE.LineBasicMaterial({ color: 0x8a5a2b, transparent: true, opacity: 0.8 });
    const add = (geo) => { g.add(new THREE.Mesh(geo, mat())); g.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), edge())); };
    if (domain.type === 'box') for (const w of W) {
      const k = 'xyz'.indexOf(w[0]), o = [0, 1, 2].filter(j => j !== k), pg = new THREE.PlaneGeometry(b[o[0]] + 2 * e, b[o[1]] + 2 * e);
      if (k === 0) pg.rotateY(Math.PI / 2); else if (k === 1) pg.rotateX(Math.PI / 2);
      const c = b.map(x => x / 2); c[k] = w[1] === '-' ? 0 : b[k]; pg.translate(...c); add(pg);
    } else {
      for (const w of ['z-', 'z+']) if (W.has(w)) { const cg = new THREE.CircleGeometry(domain.R + e, 64); cg.translate(domain.R, domain.R, w === 'z-' ? 0 : domain.H); add(cg); }
    }
    g.visible = this.outlineOn !== false; this.wallGroup = g; this.group.add(g); this.render();
  }
  // Cut plane along axis k (0,1,2) at fraction frac of the box; keeps the side below (or above when flip).
  setCut(frac, axis = 0, flip = false) {
    this.cutState = { frac, axis, flip };
    if (!this.box) return;
    const n = new THREE.Vector3(); n.setComponent(axis, flip ? 1 : -1);
    const none = flip ? frac <= 0.001 : frac >= 0.999, c = this.box[axis] * frac;
    this.clip.normal.copy(n); this.clip.constant = none ? 1e9 : (flip ? -c : c); this.render();
  }
  // Camera presets: iso, x, y, z (looking along -axis towards the sample), keeping the current distance scale.
  view(name) {
    if (!this.box) return;
    const b = this.box, c = new THREE.Vector3(b[0] / 2, b[1] / 2, b[2] / 2), r = Math.hypot(...b) / 2, d = 3.6 * r;
    const dir = { iso: [2.2, -2.8, 1.6], x: [1, 0, 0], y: [0, -1, 0], z: [0, 0, 1], '-x': [-1, 0, 0], '-y': [0, 1, 0], '-z': [0, 0, -1] }[name] || [2.2, -2.8, 1.6];
    const v = new THREE.Vector3(...dir).normalize().multiplyScalar(name === 'iso' ? Math.hypot(2.2, 2.8, 1.6) * r : d);
    this.camera.up.set(0, 0, 1); if (name === 'z' || name === '-z') this.camera.up.set(0, 1, 0);
    this.controls.target.copy(c); this.camera.position.copy(c).add(v); this.controls.update(); this.render();
  }
  setAxes(on) { this.axesOn = on; if (this.axes) this.axes.visible = on; this.render(); }
  setOutline(on) { this.outlineOn = on; if (this.outline) this.outline.visible = on; if (this.wallGroup) this.wallGroup.visible = on; this.render(); }
  // Grain under the pointer (respects the cut plane): {i, pos, req, shape} or null.
  pick(clientX, clientY) {
    if (!this.sample) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const rc = new THREE.Raycaster(); rc.setFromCamera(ndc, this.camera);
    const meshes = this.group.children.filter(o => o.userData.grains);
    for (const hit of rc.intersectObjects(meshes, false)) {
      if (this.clip.distanceToPoint(hit.point) < 0) continue;
      const u = hit.object.userData; let i;
      if (u.ids) i = u.ids[hit.instanceId];
      else { const t = hit.faceIndex, T = u.triStart; let lo = 0, hi = T.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (T[m] <= t) lo = m; else hi = m - 1; } i = lo; }
      if (i === undefined) continue;
      const S = this.sample, V = S.shapes[S.s[i]].volume * S.h[i] ** 3;
      return { i, pos: [S.pos[3 * i], S.pos[3 * i + 1], S.pos[3 * i + 2]], req: Math.cbrt(V * 3 / (4 * Math.PI)), shape: S.shapes[S.s[i]].name || S.s[i], point: hit.point };
    }
    return null;
  }
  // Highlight one grain with a red marker sphere (null clears).
  mark(g) {
    if (this.marker) { this.scene.remove(this.marker); this.marker.geometry.dispose(); this.marker.material.dispose(); this.marker = null; }
    if (g) { this.marker = new THREE.Mesh(new THREE.SphereGeometry(g.req * 1.15, 24, 16), new THREE.MeshBasicMaterial({ color: 0xe8251a, wireframe: true, transparent: true, opacity: 0.8 })); this.marker.position.set(...g.pos); this.scene.add(this.marker); }
    this.render();
  }
  show(sample, opts = {}) {
    this.clear(); this.mark(null); this.sample = sample;
    const { n, pos, h, s, q, shapes, domain } = sample;
    const box = (domain.type === 'box' || domain.type === 'mesh') ? domain.L : domain.type === 'cylinder' ? [2 * domain.R, 2 * domain.R, domain.H] : [2 * domain.R, 2 * domain.R, 2 * domain.R];
    this.box = box;
    const mat = () => new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05, clippingPlanes: [this.clip], vertexColors: false });
    // colour per particle
    let vmin = Infinity, vmax = -Infinity; const val = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      val[i] = this.colorMode === 'height' ? pos[3 * i + 2] : this.colorMode === 'shape' ? s[i] : h[i] * Math.cbrt(shapes[s[i]].volume);
      vmin = Math.min(vmin, val[i]); vmax = Math.max(vmax, val[i]);
    }
    const kR = this.colorMode === 'size' ? Math.cbrt(3 / (4 * Math.PI)) : 1; // size → equivalent radius for the legend
    this.range = { mode: this.colorMode, vmin: vmin * kR, vmax: vmax * kR, nShapes: new Set(s).size };
    const catArr = this.colorMode === 'layer' ? sample.layer : this.colorMode === 'cluster' ? sample.cluster : this.colorMode === 'shape' ? s : null;
    if (this.colorMode === 'layer' || this.colorMode === 'cluster') this.range.nCat = catArr ? new Set(catArr).size : 1;
    const col = i => { if (catArr || this.colorMode === 'layer' || this.colorMode === 'cluster') { const k = catArr ? catArr[i] : 0, c = new THREE.Color().setHSL((k * 0.618) % 1, 0.55, this.colorMode === 'layer' ? (k % 2 ? 0.42 : 0.62) : 0.55); return [c.r, c.g, c.b]; } return ramp(vmax > vmin ? (val[i] - vmin) / (vmax - vmin) : 0.5); };
    const m4 = new THREE.Matrix4(), quat = new THREE.Quaternion(), v3 = new THREE.Vector3(), sc = new THREE.Vector3(), c3 = new THREE.Color();
    const byShape = new Map();
    for (let i = 0; i < n; i++) { const k = s[i]; if (!byShape.has(k)) byShape.set(k, []); byShape.get(k).push(i); }
    const sphereGeo = new THREE.IcosahedronGeometry(1, n > 60000 ? 1 : n > 15000 ? 2 : 3);
    if (byShape.size <= 64) {
      for (const [k, ids] of byShape) {
        const shp = shapes[k];
        const geo = shp.verts.length === 1 ? sphereGeo : shapeGeometry(shp);
        const mesh = new THREE.InstancedMesh(geo, mat(), ids.length); mesh.userData = { grains: true, ids };
        ids.forEach((i, j) => {
          const sz = shp.verts.length === 1 ? shp.radius * h[i] : h[i];
          quat.set(q[4 * i + 1], q[4 * i + 2], q[4 * i + 3], q[4 * i]);
          m4.compose(v3.set(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]), quat, sc.set(sz, sz, sz));
          mesh.setMatrixAt(j, m4); const c = col(i); mesh.setColorAt(j, c3.setRGB(c[0], c[1], c[2]));
        });
        this.group.add(mesh);
      }
    } else {
      // many unique shapes (Voronoi): one merged geometry
      const P = [], C = [], triCache = new Map(), triStart = new Int32Array(n);
      for (let i = 0; i < n; i++) {
        triStart[i] = P.length / 9;
        const shp = shapes[s[i]]; const c = col(i);
        quat.set(q[4 * i + 1], q[4 * i + 2], q[4 * i + 3], q[4 * i]);
        const base = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
        const T = triCache.get(shp) || spheroTriangles(shp, 1); triCache.set(shp, T);
        for (let k = 0; k < T.length; k += 3) { v3.set(T[k] * h[i], T[k + 1] * h[i], T[k + 2] * h[i]).applyQuaternion(quat); P.push(v3.x + base[0], v3.y + base[1], v3.z + base[2]); C.push(...c); }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
      geo.computeVertexNormals();
      const m = mat(); m.vertexColors = true; m.flatShading = true;
      const mm = new THREE.Mesh(geo, m); mm.userData = { grains: true, triStart }; this.group.add(mm);
    }
    // domain outline
    let og;
    if (domain.type === 'box') og = new THREE.EdgesGeometry(new THREE.BoxGeometry(...box)).translate(box[0] / 2, box[1] / 2, box[2] / 2);
    else if (domain.type === 'cylinder') { const g = new THREE.CylinderGeometry(domain.R, domain.R, domain.H, 64, 1, true); g.rotateX(Math.PI / 2); og = new THREE.EdgesGeometry(g, 1).translate(domain.R, domain.R, domain.H / 2); const ring = (z) => { const pts = []; for (let k = 0; k <= 64; k++) { const a = 2 * Math.PI * k / 64; pts.push(domain.R + domain.R * Math.cos(a), domain.R + domain.R * Math.sin(a), z); } return pts; }; const pp = [...ring(0), ...ring(domain.H)]; const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3)); og = lg; }
    else if (domain.type === 'mesh') { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(Array.from(domain.P), 3)); og = new THREE.EdgesGeometry(g, 25); }
    else { // three great circles
      const pts = []; const R = domain.R, n = 96;
      for (const ax of [0, 1, 2]) for (let k = 0; k < n; k++) for (const kk of [k, k + 1]) {
        const a = 2 * Math.PI * kk / n, u = R * Math.cos(a), v = R * Math.sin(a);
        const p = ax === 0 ? [0, u, v] : ax === 1 ? [u, 0, v] : [u, v, 0]; pts.push(p[0] + R, p[1] + R, p[2] + R);
      }
      og = new THREE.BufferGeometry(); og.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    }
    const outline = (og.type === 'BufferGeometry' && domain.type === 'cylinder') ? new THREE.Line(og, new THREE.LineBasicMaterial({ color: 0x30363b, transparent: true, opacity: 0.6 }))
      : new THREE.LineSegments(og, new THREE.LineBasicMaterial({ color: 0x30363b, transparent: true, opacity: 0.6 }));
    this.outline = outline; this.group.add(outline); outline.visible = this.outlineOn !== false;
    const ax = new THREE.AxesHelper(0.18 * Math.max(...box)); ax.material.depthTest = false; ax.renderOrder = 2; ax.visible = this.axesOn !== false;
    this.axes = ax; this.group.add(ax);
    if (opts.dark !== undefined) this.setTheme(opts.dark);
    if (this.cutState) this.setCut(this.cutState.frac, this.cutState.axis, this.cutState.flip);
    if (opts.resetCamera !== false) this.frame(box); else this.render();
  }
  frame(box) {
    const c = new THREE.Vector3(box[0] / 2, box[1] / 2, box[2] / 2), r = Math.hypot(...box) / 2;
    this.controls.target.copy(c);
    this.camera.position.set(c.x + 2.2 * r, c.y - 2.8 * r, c.z + 1.6 * r);
    this.camera.near = r / 100; this.camera.far = r * 50; this.camera.updateProjectionMatrix();
    this.controls.update(); this.render();
  }
  snapshot() { this.renderer.render(this.scene, this.camera); return this.renderer.domElement.toDataURL('image/png'); }
}

// Triangles of a sphero-polyhedron (core + Minkowski radius): convex hull of small spheres placed at the vertices.
// Only for convex cores whose radius is visible; otherwise the core faces.
const DIRS = {};
function dirs(detail) {
  if (!DIRS[detail]) { const g = new THREE.IcosahedronGeometry(1, detail); const p = g.attributes.position; const seen = new Map();
    for (let i = 0; i < p.count; i++) { const k = [p.getX(i), p.getY(i), p.getZ(i)].map(x => x.toFixed(5)).join(','); if (!seen.has(k)) seen.set(k, [p.getX(i), p.getY(i), p.getZ(i)]); }
    DIRS[detail] = [...seen.values()]; g.dispose(); }
  return DIRS[detail];
}
function isConvex(shp) {
  for (const f of shp.faces) {
    const a = shp.verts[f[0]], b = shp.verts[f[1]], c = shp.verts[f[2]];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; const l = Math.hypot(...n); if (l < 1e-14) continue;
    let pos = 0, neg = 0;
    for (const p of shp.verts) { const d = ((p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1] + (p[2] - a[2]) * n[2]) / l; if (d > 1e-6 * shp.boundR) pos++; else if (d < -1e-6 * shp.boundR) neg++; }
    if (pos && neg) return false;
  }
  return true;
}
export function spheroTriangles(shp, detail = 1) {
  const r = shp.radius || 0;
  if (shp.parts && r > 0) { // union of convex parts (rigid aggregates): each part drawn with its own rounding
    const T = [];
    for (const p of shp.parts) {
      const verts = shp.verts.slice(p.v0, p.v0 + p.nv), faces = shp.faces.slice(p.f0, p.f0 + p.nf).map(f => f.map(i => i - p.v0));
      const sub = { verts, faces, radius: r, boundR: shp.boundR };
      if (faces.length) for (const x of spheroTriangles(sub, detail)) T.push(x);
      else { const u = new THREE.IcosahedronGeometry(r, 1).getAttribute('position').array; for (const v of verts) for (let k = 0; k < u.length; k += 3) T.push(u[k] + v[0], u[k + 1] + v[1], u[k + 2] + v[2]); }
    }
    return T;
  }
  if (shp.faces.length >= 1 && r > 2e-3 * shp.boundR && isConvex(shp)) {
    try {
      const pts = [];
      for (const v of shp.verts) for (const d of dirs(detail)) pts.push(new THREE.Vector3(v[0] + r * d[0], v[1] + r * d[1], v[2] + r * d[2]));
      const hull = new ConvexHull().setFromPoints(pts);
      const T = [];
      for (const f of hull.faces) { const e = f.edge, a = e.head().point, b = e.next.head().point, c = e.next.next.head().point; T.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z); }
      if (T.length) return T;
    } catch (e) { /* fall back to the core */ }
  }
  const T = [];
  for (const f of shp.faces) for (let t = 1; t + 1 < f.length; t++) for (const id of [f[0], f[t], f[t + 1]]) T.push(...shp.verts[id]);
  return T;
}

function shapeGeometry(shp) {
  const P = [];
  if (shp.faces.length) {
    for (const x of spheroTriangles(shp, shp.parts ? 1 : 2)) P.push(x);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.computeVertexNormals();
    return g;
  }
  if (shp.verts.length === 2) { // spherocylinder
    const a = shp.verts[0], b = shp.verts[1];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const g = new THREE.CapsuleGeometry(shp.radius, L, 6, 16);
    const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
    g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    return g;
  }
  if (shp.verts.length > 2 && shp.radius > 0) { // clump: union of spheres of the same radius
    const P = [];
    const unit = new THREE.IcosahedronGeometry(shp.radius, shp.verts.length > 24 ? 1 : 2).getAttribute('position').array;
    for (const v of shp.verts) for (let k = 0; k < unit.length; k += 3) P.push(unit[k] + v[0], unit[k + 1] + v[1], unit[k + 2] + v[2]);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.computeVertexNormals();
    return g;
  }
  return new THREE.IcosahedronGeometry(shp.boundR, 2);
}
