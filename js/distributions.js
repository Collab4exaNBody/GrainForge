// Particle size distributions. All samplers return a RADIUS.
// Mass-based curves (PSD, Talbot/Fuller, volume classes) are converted to
// number probabilities so that the generated population matches the mass curve.

function powerLaw(rng, a, b, alpha) {
  const u = rng.next();
  if (Math.abs(alpha - 1) < 1e-9) return a * Math.pow(b / a, u);
  const e = 1 - alpha;
  return Math.pow(Math.pow(a, e) + u * (Math.pow(b, e) - Math.pow(a, e)), 1 / e);
}
function powerIntegral(a, b, p) { // integral of x^p over [a,b]
  if (Math.abs(p + 1) < 1e-9) return Math.log(b / a);
  return (Math.pow(b, p + 1) - Math.pow(a, p + 1)) / (p + 1);
}
function truncated(gen, lo, hi) {
  for (let i = 0; i < 2000; i++) { const x = gen(); if (x >= lo && x <= hi) return x; }
  return Math.min(hi, Math.max(lo, gen()));
}
function pickIndex(rng, cum) {
  const u = rng.next() * cum[cum.length - 1];
  let lo = 0, hi = cum.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < u) lo = m + 1; else hi = m; }
  return lo;
}

export const DISTRIBUTIONS = {
  mono: { label: 'Monodisperse', params: [['r', 'Rayon', 0.5]] },
  uniform: { label: 'Uniforme en rayon', params: [['rmin', 'Rayon min', 0.3], ['rmax', 'Rayon max', 0.6]] },
  power: { label: 'Loi puissance n(r) ∝ r^-α', params: [['rmin', 'Rayon min', 0.2], ['rmax', 'Rayon max', 0.6], ['alpha', 'α (0 : uniforme en nombre, 3 : uniforme en masse)', 3]] },
  talbot: { label: 'Courbe de Talbot / Fuller (masse)', params: [['rmin', 'Rayon min', 0.1], ['rmax', 'Rayon max', 0.6], ['n', 'Exposant n (Fuller : 0.5)', 0.5]] },
  lognormal: { label: 'Log-normale', params: [['median', 'Rayon médian', 0.4], ['sigma', 'σ (log)', 0.25], ['rmin', 'Rayon min', 0.2], ['rmax', 'Rayon max', 0.8]] },
  normal: { label: 'Normale tronquée', params: [['mean', 'Rayon moyen', 0.4], ['std', 'Écart-type', 0.05], ['rmin', 'Rayon min', 0.25], ['rmax', 'Rayon max', 0.55]] },
  classes: { label: 'Classes discrètes (bi/multimodal)', params: [] },
  psd: { label: 'Courbe granulométrique (tamisat)', params: [] },
};

// spec: { type, ...params, classes:[{r,frac}], basis:'number'|'volume', psd:[{d,passing}] }
export function makeSizeSampler(spec, rng) {
  switch (spec.type) {
    case 'mono': return () => spec.r;
    case 'uniform': return () => rng.uniform(spec.rmin, spec.rmax);
    case 'power': return () => powerLaw(rng, spec.rmin, spec.rmax, spec.alpha);
    case 'talbot': return () => powerLaw(rng, spec.rmin, spec.rmax, 4 - spec.n);
    case 'lognormal': {
      const mu = Math.log(spec.median);
      return () => truncated(() => Math.exp(mu + spec.sigma * rng.normal()), spec.rmin, spec.rmax);
    }
    case 'normal':
      return () => truncated(() => spec.mean + spec.std * rng.normal(), spec.rmin, spec.rmax);
    case 'classes': {
      const cl = (spec.classes || []).filter(c => c.r > 0 && c.frac > 0);
      if (!cl.length) throw new Error('Aucune classe valide');
      const w = cl.map(c => spec.basis === 'volume' ? c.frac / (c.r ** 3) : c.frac);
      const cum = []; let s = 0; for (const x of w) cum.push(s += x);
      return () => cl[pickIndex(rng, cum)].r;
    }
    case 'psd': {
      const pts = (spec.psd || []).filter(p => p.d > 0).sort((a, b) => a.d - b.d);
      if (pts.length < 2) throw new Error('La courbe granulométrique demande au moins 2 points');
      const bins = [];
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i].d, b = pts[i + 1].d, wm = pts[i + 1].passing - pts[i].passing;
        if (wm <= 0 || b <= a) continue;
        // mass uniform in d within the bin -> number pdf ∝ d^-3
        bins.push({ a, b, wn: wm * powerIntegral(a, b, -3) / (b - a) });
      }
      if (!bins.length) throw new Error('Courbe granulométrique non croissante');
      const cum = []; let s = 0; for (const x of bins) cum.push(s += x.wn);
      return () => { const bn = bins[pickIndex(rng, cum)]; return 0.5 * powerLaw(rng, bn.a, bn.b, 3); };
    }
  }
  throw new Error('Distribution inconnue : ' + spec.type);
}

export function sizeBounds(spec) {
  switch (spec.type) {
    case 'mono': return [spec.r, spec.r];
    case 'classes': { const r = spec.classes.filter(c => c.frac > 0).map(c => c.r); return [Math.min(...r), Math.max(...r)]; }
    case 'psd': { const d = spec.psd.map(p => p.d); return [Math.min(...d) / 2, Math.max(...d) / 2]; }
    default: return [spec.rmin, spec.rmax];
  }
}

// Build a population of radii, sorted from largest to smallest.
// target: { mode:'count', n } or { mode:'fraction', volume, maxN }  (volume = solid volume wanted,
// expressed for spheres of the given radius times volFactor)
export function buildPopulation(sampler, target, volFactor = 4 / 3 * Math.PI) {
  const radii = [];
  if (target.mode === 'count') {
    for (let i = 0; i < target.n; i++) radii.push(sampler());
  } else {
    let v = 0;
    const maxN = target.maxN || 2e6;
    while (v < target.volume && radii.length < maxN) {
      const r = sampler(); radii.push(r); v += volFactor * r * r * r;
    }
  }
  radii.sort((a, b) => b - a);
  return Float64Array.from(radii);
}
