// Seeded pseudo-random generator (mulberry32) and helpers.
export function makeRng(seed = 1) {
  let a = (seed >>> 0) || 0x9e3779b9;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare = null;
  const normal = () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    let u, v, s;
    do { u = 2 * next() - 1; v = 2 * next() - 1; s = u * u + v * v; } while (s >= 1 || s === 0);
    const m = Math.sqrt(-2 * Math.log(s) / s);
    spare = v * m;
    return u * m;
  };
  return {
    next,
    uniform: (lo, hi) => lo + (hi - lo) * next(),
    normal,
    // Uniformly distributed unit quaternion [w, x, y, z] (Shoemake)
    quaternion: () => {
      const u1 = next(), u2 = next() * 2 * Math.PI, u3 = next() * 2 * Math.PI;
      const a1 = Math.sqrt(1 - u1), a2 = Math.sqrt(u1);
      return [a2 * Math.cos(u3), a1 * Math.sin(u2), a1 * Math.cos(u2), a2 * Math.sin(u3)];
    },
  };
}
