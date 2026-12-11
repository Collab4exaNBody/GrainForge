// Orientation of the grains (fabric) and choice of the shape of each grain (shape mixtures).
// Quaternions are [w, x, y, z] and rotate the shape frame (principal axes) into the global frame.
const qmul = (a, b) => [
  a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
  a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
  a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
  a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]];
const qAxis = (u, ang) => { const s = Math.sin(ang / 2), l = Math.hypot(...u) || 1; return [Math.cos(ang / 2), s * u[0] / l, s * u[1] / l, s * u[2] / l]; };
// rotation taking unit vector a onto unit vector b
function qFromTo(a, b) {
  const c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (c < -1 + 1e-12) { const p = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]; const u = [a[1] * p[2] - a[2] * p[1], a[2] * p[0] - a[0] * p[2], a[0] * p[1] - a[1] * p[0]]; return qAxis(u, Math.PI); }
  const u = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const q = [1 + c, u[0], u[1], u[2]], l = Math.hypot(...q); return q.map(x => x / l);
}
const AX = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

// spec: true (isotropic), false (no rotation) or { mode: 'iso'|'axial'|'planar'|'fixed', axis: 'x'|'y'|'z', disp: degrees }
//  axial : the long axis of the grain follows the direction (fibres, rods), random spin around it
//  planar: the short axis of the grain follows the direction (flat grains lying in the plane), random azimuth
export function orientQuat(spec, shape, rng) {
  if (!shape || shape.verts.length <= 1) return [1, 0, 0, 0];
  const mode = spec === true ? 'iso' : !spec ? 'fixed' : spec.mode || 'iso';
  if (mode === 'iso') return rng.quaternion();
  let q = [1, 0, 0, 0];
  if (mode === 'axial' || mode === 'planar') {
    const e = shape.obb ? shape.obb.extent : [1, 1, 1];
    let k = 0; for (let j = 1; j < 3; j++) if (mode === 'axial' ? e[j] > e[k] : e[j] < e[k]) k = j;
    const a = [0, 0, 0]; a[k] = 1;
    const dir = AX[spec.axis] || AX.z;
    q = qmul(qFromTo(a, dir), qAxis(a, 2 * Math.PI * rng.next())); // spin about the aligned axis
    if (mode === 'axial' && rng.next() < 0.5) q = qmul(qAxis(dir.map((x, i) => i === (spec.axis === 'x' ? 1 : 0) ? 1 : 0), Math.PI), q); // both senses
  }
  const disp = (spec && spec.disp || 0) * Math.PI / 180;
  if (disp > 0 && mode !== 'iso') { // random tilt about a random axis, angle ~ |N(0, disp)|
    const u = [rng.normal(), rng.normal(), rng.normal()];
    q = qmul(qAxis(u, Math.abs(rng.normal()) * disp), q);
  }
  return q;
}

// Shape index of a new grain: uniform, or following shapes.weights (proportions in number)
export function pickShape(shapes, rng) {
  if (shapes.length <= 1) return 0;
  const w = shapes.weights;
  if (!w || w.length !== shapes.length) return Math.floor(rng.next() * shapes.length);
  let tot = 0; for (const x of w) tot += Math.max(0, x);
  let u = rng.next() * tot;
  for (let k = 0; k < w.length; k++) { u -= Math.max(0, w[k]); if (u < 0) return k; }
  return w.length - 1;
}
