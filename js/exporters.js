// Exporters: Rockable (conf + shp + drivingSystem) and exaDEM (msp + xyz, or msp + rockable conf + shp).
// Solver parameters (dt, Verlet distances, rcut_inc, cell size...) are derived from the sample.
import { domainBox, domainVolume, analyticMesh } from './generators.js?v=1796976003';
import { meshToSTL } from './meshdomain.js?v=1796976003';

const fmt = x => { if (!isFinite(x)) return '0'; if (x === 0) return '0'; const a = Math.abs(x); return (a >= 1e-3 && a < 1e6) ? (+x.toPrecision(10)).toString() : x.toExponential(9); };
const fx = x => Number.isFinite(x) ? String(x) : '0'; // full precision (glued faces must match to 1e-10)
const f6 = x => (+x.toPrecision(6)).toString();
const pow10 = x => { const e = Math.floor(Math.log10(x)); const m = x / 10 ** e; const mm = m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10; return parseFloat((mm * 10 ** e).toPrecision(6)); };
const roundDown = x => { const e = Math.floor(Math.log10(x)); const m = x / 10 ** e; const mm = m >= 5 ? 5 : m >= 2 ? 2 : 1; return parseFloat((mm * 10 ** e).toPrecision(6)); };

// ---------- sample statistics ----------
export function sampleStats(sample) {
  const { n, h, s, shapes } = sample;
  let vs = 0, rbMin = Infinity, rbMax = 0, rbSum = 0, reqMin = Infinity, reqMax = 0, reqSum = 0, vMin = Infinity, top = 0;
  for (let i = 0; i < n; i++) {
    const sh = shapes[s[i]], v = sh.volume * h[i] ** 3, rb = sh.boundR * h[i], req = Math.cbrt(v / (4 / 3 * Math.PI));
    vs += v; rbMin = Math.min(rbMin, rb); rbMax = Math.max(rbMax, rb); rbSum += rb;
    reqMin = Math.min(reqMin, req); reqMax = Math.max(reqMax, req); reqSum += req; vMin = Math.min(vMin, v);
    top = Math.max(top, sample.pos[3 * i + 2] + rb);
  }
  const Vd = domainVolume(sample.domain);
  return { n, solidVolume: vs, phi: vs / Vd, rbMin, rbMax, rbMean: rbSum / n, reqMin, reqMax, reqMean: reqSum / n, vMin, top, domainVolume: Vd };
}

// ---------- automatic solver parameters ----------
// mat: { density, kn ('auto' or number), overlap (target relative overlap for auto kn), ktRatio, en, mu, muWall,
//        gravity (bool), g, pressure, stepsPerContact, tmax (0 = auto) }
// mat.ov: user overrides of the numerical parameters (key -> value); P.auto holds the optimised targets,
// computed with the overrides of the upstream parameters (e.g. the dt target follows an overridden kn)
export function solverParams(sample, mat) {
  const ov = mat.ov || {}, auto = {};
  const o = (k, a) => { auto[k] = a; const v = +ov[k]; return ov[k] !== undefined && ov[k] !== '' && Number.isFinite(v) && v >= 0 ? v : a; };
  const st = sampleStats(sample);
  const g = mat.gravity ? mat.g : 0;
  const box = domainBox(sample.domain);
  const H = Math.max(st.top, 1e-30);
  const dMean = 2 * st.reqMean;
  // Characteristic stress: weight of the column, or applied pressure
  const sigma = Math.max(mat.density * st.phi * g * H, mat.pressure || 0);
  let kn = +mat.kn, knAuto = false;
  if (mat.knMode === 'auto' || !(kn > 0)) {
    knAuto = true;
    // contact force ~ sigma * d^2, overlap ~ F/kn  ->  kn = sigma*d/overlap
    kn = sigma > 0 ? sigma * dMean / mat.overlap : 1e5 * mat.density * dMean ** 2 * 9.81 * dMean;
    // dilute sample under gravity: the impacts of falling grains dominate (m v^2 = kn delta^2, delta = 5 % of d at the impact, enough to avoid tunnelling)
    if (g > 0) kn = Math.max(kn, mat.density * (st.solidVolume / st.n) * 2 * g * H / (0.05 * dMean) ** 2);
    kn = pow10(kn);
  }
  kn = o('kn', kn); if (ov.kn !== undefined && ov.kn !== '') knAuto = false;
  const kt = o('kt', kn * mat.ktRatio);
  const mMin = mat.density * st.vMin;
  const Tc = Math.PI * Math.sqrt(mMin / (2 * kn)); // binary collision duration (reduced mass m/2)
  const dt = o('dt', roundDown(Tc / mat.stepsPerContact));
  const en2 = o('en2', mat.en ** 2), en = Math.sqrt(en2);
  const lnE = Math.log(Math.max(1e-6, Math.min(0.999999, en)));
  const zeta = o('zeta', -lnE / Math.sqrt(Math.PI ** 2 + lnE ** 2)); // ratio to critical damping (exaDEM damp_rate)
  // characteristic velocity
  const vc = g > 0 ? Math.sqrt(2 * g * H) : Math.max(1e-30, (mat.vc > 0 ? mat.vc : 0.01 * st.reqMean / Tc));
  const tmax = o('tmax', mat.tmax > 0 ? mat.tmax : (g > 0 ? 5 * Math.sqrt(2 * H / g) : 20000 * dt));
  const DVerlet = o('DVerlet', 0.2 * st.reqMean), dVerlet = o('dVerlet', 0.5 * DVerlet);
  const interVerlet = o('interVerlet', Math.min(Math.max(10 * dt, 0.25 * DVerlet / vc), Math.max(10 * dt, tmax / 20)));
  const interConf = o('interConf', tmax / 50);
  const rcutInc = o('rcutInc', 0.5 * st.rbMin);
  // exaDEM cells
  let cell = 2 * st.rbMax + rcutInc;
  const per = sample.domain.type === 'box' ? sample.periodic : [false, false, false];
  const warnings = [];
  const perAxes = [0, 1, 2].filter(k => per[k]);
  if (perAxes.length) {
    const k0 = perAxes.reduce((a, b) => box[a] <= box[b] ? a : b);
    const nc = Math.max(1, Math.floor(box[k0] / cell)); cell = box[k0] / nc;
    for (const k of perAxes) { const r = box[k] / cell; if (Math.abs(r - Math.round(r)) > 1e-6 || Math.round(r) < 1) warnings.push(`exaDEM : la longueur périodique ${'xyz'[k]} (${f6(box[k])}) n'est pas un multiple de la taille de cellule ${f6(cell)}. Choisissez des longueurs commensurables.`); }
  }
  cell = o('cell', cell);
  const grid = box.map((L, k) => Math.max(1, per[k] ? Math.round(L / cell) : Math.ceil(L / cell)));
  const rel = (k, v) => auto[k] > 0 && v > auto[k] * (1 + 1e-9);
  if (rel('dt', dt)) warnings.push(`dt = ${f6(dt)} dépasse la cible ${f6(auto.dt)} (${mat.stepsPerContact} pas par contact) : risque d'instabilité.`);
  if (dVerlet > DVerlet) warnings.push('dVerlet doit rester inférieur à DVerlet.');
  if (cell < 2 * st.rbMax + rcutInc - 1e-12) warnings.push(`exaDEM : cell_size (${f6(cell)}) est inférieur à 2 × rayon englobant max + rcut_inc (${f6(2 * st.rbMax + rcutInc)}) : des contacts peuvent être manqués.`);
  const nIter = Math.ceil(tmax / dt);
  return { auto, ov, st, kn, knAuto, kt, Tc, dt, zeta, en2, vc, tmax, DVerlet, dVerlet, interVerlet, interConf, rcutInc, cell, grid, per, nIter, sigma, warnings };
}

// ---------- Rockable shape writer ----------
function shapeBlock(sh, name) {
  const L = ['<', `name ${name || sh.name}`, `radius ${fmt(sh.radius)}`, 'preCompDone y', `nv ${sh.verts.length}`];
  for (const v of sh.verts) L.push(v.map(fx).join(' '));
  L.push(`ne ${sh.edges.length}`);
  for (const e of sh.edges) L.push(e.join(' '));
  L.push(`nf ${sh.faces.length}`);
  for (const f of sh.faces) L.push(f.length + ' ' + f.join(' '));
  L.push(`obb.extent ${sh.obb.extent.map(fmt).join(' ')}`, 'obb.e1 1 0 0', 'obb.e2 0 1 0', 'obb.e3 0 0 1',
    `obb.center ${sh.obb.center.map(fmt).join(' ')}`, `volume ${fmt(sh.volume)}`, `I/m ${sh.Im.map(fmt).join(' ')}`, '>');
  return L.join('\n');
}
function plateShape(name, ax, half, t) { // square plate normal to axis ax, half sizes on other axes
  const [u, v] = [0, 1, 2].filter(k => k !== ax);
  const P = [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => { const p = [0, 0, 0]; p[u] = a * half[u]; p[v] = b * half[v]; return p; });
  const ext = [t, t, t]; ext[u] = half[u] + t; ext[v] = half[v] + t;
  return { name, radius: t, verts: P, edges: [[0, 1], [1, 2], [2, 3], [3, 0]], faces: [[0, 1, 2, 3]], obb: { extent: ext, center: [0, 0, 0] }, volume: 1, Im: [1, 1, 1] };
}
function tubeShape(name, R, H, t, nseg = 48) {
  const Rv = (R + t) / Math.cos(Math.PI / nseg); const verts = [], edges = [], faces = [];
  for (let i = 0; i < nseg; i++) { const a = 2 * Math.PI * (i + 0.5) / nseg; verts.push([Rv * Math.cos(a), Rv * Math.sin(a), -H / 2], [Rv * Math.cos(a), Rv * Math.sin(a), H / 2]); }
  for (let i = 0; i < nseg; i++) {
    const j = (i + 1) % nseg; edges.push([2 * i, 2 * i + 1], [2 * i, 2 * j], [2 * i + 1, 2 * j + 1]);
    faces.push([2 * i, 2 * j, 2 * j + 1, 2 * i + 1]);
  }
  return { name, radius: t, verts, edges, faces, obb: { extent: [Rv + t, Rv + t, H / 2 + t], center: [0, 0, 0] }, volume: 1, Im: [1, 1, 1] };
}
// Which walls are wanted: subset of x- x+ y- y+ z- z+ (presets or the user's own choice), periodic axes removed
export function wallSet(bc, per = [false, false, false]) {
  const all = ['x-', 'x+', 'y-', 'y+', 'z-', 'z+'];
  const set = bc.walls === 'box' ? all : bc.walls === 'open' ? all.filter(w => w !== 'z+') : bc.walls === 'bottom' ? ['z-']
    : bc.walls === 'corner' ? ['x-', 'y-', 'z-'] : bc.walls === 'custom' ? all.filter(w => (bc.list || []).includes(w)) : [];
  return new Set(set.filter(w => !per['xyz'.indexOf(w[0])]));
}
// Driven bodies (walls) for Rockable: [{shape, pos}]
function rockableWalls(sample, bc, t, per) {
  let d = sample.domain; const box = domainBox(d), m = 2 * t;
  if (d.type === 'sphere') d = analyticMesh(d, 48); // faceted container
  const out = [], W = wallSet(bc, per);
  if (!W.size) return out;
  if (d.type === 'box') {
    const half = box.map(L => L / 2 + m);
    const names = ['x-wall', 'y-wall', 'z-wall'];
    for (const ax of [0, 1, 2]) {
      const a = 'xyz'[ax]; if (!W.has(a + '-') && !W.has(a + '+')) continue;
      const shp = plateShape(names[ax], ax, half, t);
      const lo = box.map(L => L / 2), hi = box.map(L => L / 2);
      lo[ax] = -t; hi[ax] = box[ax] + t;
      if (W.has(a + '-')) out.push({ shape: shp, pos: lo, w: a + '-' });
      if (W.has(a + '+')) out.push({ shape: shp, pos: hi, w: a + '+' });
    }
  } else if (d.type === 'mesh') {
    const c = d.L.map(x => x / 2);
    const faces = d.tris.map(t => t.slice());
    const es = new Map(); for (const f of faces) for (let k = 0; k < 3; k++) { const a = f[k], b = f[(k + 1) % 3]; const key = a < b ? a + ',' + b : b + ',' + a; if (!es.has(key)) es.set(key, [Math.min(a, b), Math.max(a, b)]); }
    const shifted = offsetMeshVerts(d, t);
    out.push({ shape: { name: 'container', radius: t, verts: shifted.map(v => [v[0] - c[0], v[1] - c[1], v[2] - c[2]]), edges: [...es.values()], faces,
      obb: { extent: d.L.map(x => x / 2 + t), center: [0, 0, 0] }, volume: 1, Im: [1, 1, 1] }, pos: c });
  } else if (d.type === 'cylinder') {
    const plate = plateShape('z-wall', 2, [d.R + m, d.R + m, 0], t);
    if (W.has('z-')) out.push({ shape: plate, pos: [d.R, d.R, -t] });
    if (W.has('z+')) out.push({ shape: plate, pos: [d.R, d.R, d.H + t] });
    if (['x-', 'x+', 'y-', 'y+'].some(w => W.has(w))) out.push({ shape: tubeShape('tube', d.R, d.H + 2 * m, t), pos: [d.R, d.R, d.H / 2] });
  }
  return out;
}

const header = (title, P, sample) => {
  const st = P.st;
  return [
    `# ${title}`,
    `# Généré par DEM Sample Generator le ${new Date().toLocaleString('fr-FR')}`,
    `# ${st.n} grains, compacité ${(100 * st.phi).toFixed(2)} %, rayon équivalent [${f6(st.reqMin)} ; ${f6(st.reqMax)}], moyenne ${f6(st.reqMean)}`,
    `# Paramètres déduits de l'échantillon : durée de contact Tc = ${f6(P.Tc)}, dt = Tc/${(P.Tc / P.dt).toFixed(0)} = ${f6(P.dt)}` +
    (P.knAuto ? `, kn auto = ${f6(P.kn)} (contrainte caractéristique ${f6(P.sigma)})` : ''),
  ];
};

// ---------- glued cells: bond parameters (approximate, to be calibrated) ----------
function bondParams(sample, P, mat) {
  const dm = 2 * P.st.reqMean || 2 * P.st.reqMin;
  const dc = (mat.bondStrain || 0.01) * dm; // critical opening
  // mean shared face area ~ cell surface / number of faces
  let area = 0, nf = 0;
  for (const sh of sample.shapes) { if (sh.faces.length) { area += polyArea(sh); nf += sh.faces.length; } }
  const A = nf ? area / nf : dm * dm;
  const ov = mat.ov || {}, auto = {};
  const o = (k, a) => { auto[k] = a; const v = +ov[k]; return ov[k] !== undefined && ov[k] !== '' && Number.isFinite(v) && v >= 0 ? v : a; };
  const kn = o('bkn', P.kn), kt = o('bkt', P.kt), fn0 = o('bfn0', kn * dc), ft0 = o('bft0', 2 * fn0), gB = o('bg', kn * dc * dc / (4 * A));
  return { dc, kn, kt, fn0, ft0, g: gB, A, eps: o('eps', Math.max(1e-6 * dm, 1.01 * (sample.glueGap || 0))), auto };
}
// interface statistics of glued cells, in the spirit of tess2rockable (_stats.txt): kn_bond = E <A_ij> / <L_ij>
function interfaceStats(sample, B) {
  const S = sample.iStats; if (!sample.glued || !S) return null;
  const r = S.A[0] / S.L[0];
  return ['# Statistiques des interfaces entre cellules collées (cf. tess2rockable)',
    '# A_ij : aire de la face commune de la tessellation ; A_G : aire de la face collée (cellules érodées) ; L_ij : distance entre centres',
    `nombre_interfaces ${S.n}`,
    `A_ij_moyenne ${fmt(S.A[0])}`, `A_ij_ecart_type ${fmt(S.A[1])}`,
    `A_G_moyenne ${fmt(S.Ag[0])}`, `A_G_ecart_type ${fmt(S.Ag[1])}`,
    `L_ij_moyenne ${fmt(S.L[0])}`, `L_ij_ecart_type ${fmt(S.L[1])}`,
    `rapport_A_sur_L ${fmt(r)}`,
    '# calibration de la raideur normale des liens à partir d\'un module d\'Young E : kn = E * <A_ij> / <L_ij>',
    `# exemple : E = 1e9 Pa -> kn = ${fmt(1e9 * r)} ; E = 1e10 Pa -> kn = ${fmt(1e10 * r)}`,
    `# raideur actuellement écrite dans le jeu de données : kn = ${fmt(B.kn)} (soit E équivalent = ${fmt(B.kn / r)})`,
    '# la valeur se modifie dans le tableau des paramètres numériques (ligne « Liaison kn »)'].join('\n') + '\n';
}
function polyArea(sh) {
  let a = 0;
  for (const f of sh.faces) { const n = [0, 0, 0]; for (let k = 1; k + 1 < f.length; k++) { const p = sh.verts[f[0]], q = sh.verts[f[k]], r = sh.verts[f[k + 1]];
    const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    n[0] += u[1] * v[2] - u[2] * v[1]; n[1] += u[2] * v[0] - u[0] * v[2]; n[2] += u[0] * v[1] - u[1] * v[0]; } a += Math.hypot(...n) / 2; }
  return a;
}

// ---------- Rockable ----------
export function exportRockable(sample, mat, bc) {
  const P = solverParams(sample, mat);
  const files = {};
  const allPer = sample.domain.type === 'box' && sample.periodic.every(Boolean);
  // thick walls (half the smallest radius) when they move under a force: thin ones let fast grains through
  const servo0 = mat.pressure > 0 && !allPer && sample.domain.type === 'box';
  const t = Math.max((servo0 ? 0.5 : 0.05) * P.st.reqMin, 1e-12);
  const walls = rockableWalls(sample, bc, t, allPer ? [true, true, true] : undefined);
  const warnings = [...P.warnings.filter(w => !w.startsWith('exaDEM'))];
  if (sample.domain.type === 'box' && sample.periodic.some(Boolean) && !allPer) warnings.push('Rockable : seule la périodicité triple est gérée ; l’échantillon est exporté sans cellule périodique.');
  if (sample.domain.type === 'mesh' && walls.length && sample.domain.T > 5000) warnings.push(`Rockable : le contenant importé compte ${sample.domain.T} facettes, ce qui ralentit la détection des contacts ; simplifiez le maillage si possible.`);
  // two-step preparation: step 1 with the preparation friction, step 2 restarts from the last conf with the real one
  const prep = mat.prep && mat.prep.mode !== 'none' ? mat.prep : null;
  if (prep && prep.mode === 'rain' && !mat.gravity) warnings.push('Rockable : la pluviation a besoin de la gravité ; elle est activée dans input.txt (g = 9,81 si non renseignée).');
  if (prep && prep.mode === 'iso' && !(mat.pressure > 0)) warnings.push('Rockable : la compression isotrope a besoin d’une pression de confinement non nulle.');
  if (prep && prep.mode === 'iso' && !(allPer || (sample.domain.type === 'box' && walls.length === 6))) warnings.push('Rockable : la compression isotrope par servo demande une boîte fermée (6 parois) ou entièrement périodique.');
  const g = mat.gravity ? mat.g : prep && prep.mode === 'rain' ? (mat.g || 9.81) : 0;
  // walls driven by a force (servo): their mass (density of group 0 x shape volume 1) is the mass of the
  // grains, so that they follow the sample (a wall with the grain density would weigh tons)
  const servo = mat.pressure > 0 && !allPer && sample.domain.type === 'box' && walls.length === 6;
  const Vd = domainVolume(sample.domain), Mg = mat.density * P.st.phi * Vd, mWall = Mg;
  let tmax1 = P.tmax;
  // force-driven walls accelerate without limit until they hit the grains, then ram them (grains thrown out):
  // a velocity barrier caps every speed at half a Verlet distance per Verlet update, and the run lasts long
  // enough for the walls to travel ~30 % of the box three times at that speed
  const vBar = servo ? 0.5 * P.DVerlet / P.interVerlet : 0;
  if (servo) tmax1 = Math.max(tmax1, 3 * 0.3 * Math.min(...domainBox(sample.domain)) / vBar);
  if (prep && prep.mode === 'rain' && !mat.gravity) tmax1 = Math.max(tmax1, 5 * Math.sqrt(2 * domainBox(sample.domain)[2] / g));
  const damp1 = prep ? Math.max(mat.numDamp || 0, 0.2) : (mat.numDamp || 0);
  const L = ['Rockable 21-08-2022', ...header('Fichier de configuration Rockable', P, sample), '',
    't 0', `tmax ${fmt(tmax1)}`, `dt ${fmt(P.dt)}`, `interVerlet ${fmt(P.interVerlet)}`, `interConf ${fmt(tmax1 > P.tmax ? tmax1 / 50 : P.interConf)}`, '',
    `DVerlet ${fmt(P.DVerlet)}`, `dVerlet ${fmt(P.dVerlet)}`, '',
    '# groupe 0 : parois, groupe 1 : grains', `density 0 ${fmt(servo ? mWall : mat.density)}`, `density 1 ${fmt(mat.density)}`, '',
    `forceLaw ${sample.glued ? 'StickedLinks' : 'Default'}`, `gravity 0 0 ${fmt(-g)}`, `numericalDampingCoeff ${fmt(damp1)}`, ...(servo ? [`VelocityBarrier ${fmt(vBar)}`, '# (vitesse limite pendant la compression par les parois ; mettre 0 pour la supprimer)'] : []), ''];
  const B = sample.glued ? bondParams(sample, P, mat) : null;
  if (B) {
    L.push('# collage des cellules (StickedLinks) : liens entre sommets confondus de grains du même cluster',
      `# rupture : allongement critique ${f6(B.dc)} (${f6(mat.bondStrain)} x taille moyenne) ; à ajuster`,
      `knInnerBond 1 1 ${fmt(B.kn)}`, `ktInnerBond 1 1 ${fmt(B.kt)}`, `en2InnerBond 1 1 ${fmt(P.en2)}`,
      `fn0InnerBond 1 1 ${fmt(B.fn0)}`, `ft0InnerBond 1 1 ${fmt(B.ft0)}`, 'powInnerBond 1 1 2', '');
    if (sample.glued === 'cluster') { // aggregates: one link per contact, it must also carry moments (no hinge)
      const a = P.st.reqMin;
      L.splice(L.length - 1, 0, `krInnerBond 1 1 ${fmt(B.kn * a * a)}`, `mom0InnerBond 1 1 ${fmt(B.fn0 * a)}`);
    }
    if (allPer) warnings.push('Rockable : stickVerticesInClusters ne recolle pas les faces qui traversent les bords périodiques.');
  }
  if (prep) L.push(`# étape 1 (préparation) : frottement ${fmt(prep.mu)} ; preparer.sh relance l’étape 2 avec μ grain-grain ${fmt(mat.mu)}, μ grain-paroi ${fmt(mat.muWall)}`, '');
  for (const [a, b, mu] of [[0, 1, prep ? Math.min(prep.mu, mat.muWall) : mat.muWall], [1, 1, prep ? prep.mu : mat.mu]]) {
    L.push(`knContact ${a} ${b} ${fmt(P.kn)}`, `en2Contact ${a} ${b} ${fmt(P.en2)}`, `ktContact ${a} ${b} ${fmt(P.kt)}`,
      `muContact ${a} ${b} ${fmt(mu)}`, `krContact ${a} ${b} 0`, `murContact ${a} ${b} 0`, '');
  }
  if (allPer) {
    const b = domainBox(sample.domain);
    L.push('usePeriodicCell 1', `h ${fmt(b[0])} 0 0  0 ${fmt(b[1])} 0  0 0 ${fmt(b[2])}`, 'vh 0 0 0 0 0 0 0 0 0', 'ah 0 0 0 0 0 0 0 0 0', '');
  }
  L.push('iconf 0', `nDriven ${walls.length}`, 'shapeFile shapes.shp', `Particles ${walls.length + sample.n}`);
  const zero3 = '0 0 0';
  walls.forEach(w => L.push(`${w.shape.name} 0 0 1 ${w.pos.map(fmt).join(' ')}  ${zero3}  ${zero3}  1 0 0 0  ${zero3}  ${zero3}`));
  const names = uniqueNames(sample.shapes);
  for (let i = 0; i < sample.n; i++) {
    const p = sample.pos.subarray(3 * i, 3 * i + 3), q = sample.q.subarray(4 * i, 4 * i + 4);
    L.push(`${names[sample.s[i]]} 1 ${sample.cluster ? sample.cluster[i] + 1 : sample.glued ? 1 : i} ${fmt(sample.h[i])} ${fx(p[0])} ${fx(p[1])} ${fx(p[2])}  ${zero3}  ${zero3}  ${fx(q[0])} ${fx(q[1])} ${fx(q[2])} ${fx(q[3])}  ${zero3}  ${zero3}`);
  }
  if (B) L.push('', `stickVerticesInClusters ${fmt(B.eps)}`);
  files['input.txt'] = L.join('\n') + '\n';
  const used = [...new Set(walls.map(w => w.shape.name))].map(nm => walls.find(w => w.shape.name === nm).shape);
  files['shapes.shp'] = [...used.map(s => shapeBlock(s)), ...sample.shapes.map((s, k) => shapeBlock(s, names[k]))].join('\n') + '\n';
  if (walls.length || allPer) {
    const D = ['# drivingSystem.txt généré par DEM Sample Generator'];
    if (allPer && mat.pressure > 0) D.push(`PeriodicLoading IsotropicCompression ${fmt(mat.pressure)}`);
    else if (sample.domain.type === 'box' && walls.length === 6 && mat.pressure > 0) D.push('Servo tritriIsostaticCompression 0 1 2 3 4 5', fmt(mat.pressure));
    else D.push('# parois fixes (les nDriven premiers corps sont bloqués par défaut)');
    files['drivingSystem.txt'] = D.join('\n') + '\n';
  }
  if (B) { const st = interfaceStats(sample, B); if (st) files['interfaces_stats.txt'] = st; }
  if (prep) files['preparer.sh'] = String.raw`#!/bin/sh
# Préparation en deux étapes (@MODE@) générée par GrainForge
# Étape 1 : input.txt avec le frottement de préparation mu = @MUP@ (0 donne l'assemblage le plus dense).
# Étape 2 : reprise de la dernière configuration avec le frottement réel, dans le dossier etape2/.
# Variables : ROCKABLE (exécutable, par défaut rockable), T2 (durée de l'étape 2, par défaut @T2@).
set -e
cd "$(dirname "$0")"
ROCKABLE=$(printenv ROCKABLE || echo rockable)
T2=$(printenv T2 || echo @T2@)
if [ "$1" != "--etape2" ]; then "$ROCKABLE" input.txt; fi
last=$(ls | grep -E '^conf[0-9]+$' | sed 's/conf//' | sort -n | tail -1)
[ -n "$last" ] || { echo "aucune configuration confN trouvée"; exit 1; }
mkdir -p etape2
cp shapes.shp etape2/
if [ -f drivingSystem.txt ]; then cp drivingSystem.txt etape2/; fi
t=$(awk '/^t /{print $2; exit}' "conf$last")
t2=$(awk -v a="$t" -v b="$T2" 'BEGIN{print a+b}')
sed -e 's/^muContact 1 1 .*/muContact 1 1 @MU@/' -e 's/^muContact 0 1 .*/muContact 0 1 @MUW@/' -e 's/^numericalDampingCoeff .*/numericalDampingCoeff @DAMP@/' -e 's/^VelocityBarrier .*/VelocityBarrier 0/' -e "s/^tmax .*/tmax $t2/" "conf$last" > etape2/input.txt
echo "Étape 2 : reprise de conf$last (t = $t) avec le frottement réel, jusqu'à t = $t2"
cd etape2 && "$ROCKABLE" input.txt
`.replace('@MODE@', prep.mode === 'rain' ? 'pluviation sous gravité' : 'compression isotrope').replace('@MUP@', fmt(prep.mu)).replaceAll('@T2@', fmt(tmax1))
    .replace('@MU@', fmt(mat.mu)).replace('@MUW@', fmt(mat.muWall)).replace('@DAMP@', fmt(mat.numDamp || 0));
  files['LISEZMOI.txt'] = readme('Rockable', P, warnings, prep ? ['sh preparer.sh   # étape 1 (préparation) puis étape 2 (frottement réel) dans etape2/', '# étape 2 seule, si l’étape 1 est déjà faite : sh preparer.sh --etape2'] : ['rockable input.txt', '# visualisation : see conf0']);
  return { files, params: P, warnings, bond: B };
}

// Move the mesh vertices outward so that every face plane moves by t (least squares per vertex):
// the inner surface of the sphero-polyhedral container (radius t) then lies on the imported surface.
export function offsetMeshVerts(d, t) {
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
    const l = Math.hypot(...dlt); const cap = 3 * t; const k = l > cap ? cap / l : 1;
    return [v[0] + dlt[0] * k, v[1] + dlt[1] * k, v[2] + dlt[2] * k];
  });
}
function scaleShape(sh, k, name) {
  return { ...sh, name, radius: sh.radius * k, verts: sh.verts.map(v => v.map(x => x * k)), volume: sh.volume * k ** 3, Im: sh.Im.map(x => x * k * k),
    obb: { extent: sh.obb.extent.map(x => x * k), center: sh.obb.center.map(x => x * k) }, boundR: sh.boundR * k };
}
function uniqueNames(shapes) {
  const seen = new Map();
  return shapes.map(s => { let nm = s.name.replace(/\s+/g, '_'); const k = seen.get(nm) || 0; seen.set(nm, k + 1); return k ? nm + '_' + k : nm; });
}

// ---------- exaDEM ----------
export function exportExaDEM(sample, mat, bc, opt = {}) {
  const P = solverParams(sample, mat);
  const files = {}; const warnings = P.warnings.filter(w => w.startsWith('exaDEM'));
  const d = sample.domain, box = domainBox(d), g = mat.gravity ? mat.g : 0;
  const allSpheres = sample.shapes.every(s => s.verts.length === 1);
  const mode = opt.forcePolyhedra || !allSpheres ? 'polyhedra' : 'spheres';
  const cfg = { kn: P.kn, kt: P.kt, kr: 0, mu: mat.mu, damp_rate: +P.zeta.toFixed(4) };
  const cfgDrv = { ...cfg, mu: mat.muWall };
  const yamlObj = o => '{ ' + Object.entries(o).map(([k, v]) => `${k}: ${typeof v === 'number' ? fmt(v) : v}`).join(', ') + ' }';
  const drivers = [];
  let id = 0;
  const W = wallSet(bc, d.type === 'box' ? P.per : undefined);
  if (W.size) {
    if (d.type === 'box') {
      const add = (n, off) => drivers.push(`  - register_surface:\n     id: ${id++}\n     state: { normal: [${n.join(',')}], offset: ${fmt(off)} }\n     params: { motion_type: STATIONARY }`);
      for (const k of [2, 0, 1]) {
        const a = 'xyz'[k], n = [0, 0, 0];
        if (W.has(a + '-')) { n[k] = 1; add([...n], 0); }
        if (W.has(a + '+')) { n[k] = -1; add([...n], -box[k]); }
      }
    } else if (d.type === 'cylinder') {
      if (W.has('z-')) drivers.push(`  - register_surface:\n     id: ${id++}\n     state: { normal: [0,0,1], offset: 0 }\n     params: { motion_type: STATIONARY }`);
      if (W.has('z+')) drivers.push(`  - register_surface:\n     id: ${id++}\n     state: { normal: [0,0,-1], offset: ${fmt(-d.H)} }\n     params: { motion_type: STATIONARY }`);
      if (['x-', 'x+', 'y-', 'y+'].some(w => W.has(w))) drivers.push(`  - register_cylinder:\n     id: ${id++}\n     state: { center: [${fmt(d.R)},${fmt(d.R)},${fmt(d.H / 2)}], axis: [1,1,0], radius: ${fmt(d.R)} }\n     params: { motion_type: STATIONARY }`);
    } else if (d.type === 'mesh') {
      const shiftedExa = offsetMeshVerts(d, Math.max(0.05 * P.st.reqMin, 1e-12));
      const tm = Math.max(0.05 * P.st.reqMin, 1e-12);
      files['container.stl'] = meshToSTL({ ...d, P: Float64Array.from(d.tris.flatMap(tr => tr.flatMap(v => shiftedExa[v]))) });
      drivers.push(`  - register_stl_mesh:\n     id: ${id++}\n     filename: container.stl\n     minkowski: ${fmt(Math.max(0.05 * P.st.reqMin, 1e-12))}`);
    } else {
      warnings.push('exaDEM : la paroi sphérique est modélisée par un driver « ball » ; vérifiez le sens du contact (grains à l’intérieur).');
      drivers.push(`  - register_ball:\n     id: ${id++}\n     state: { center: [${fmt(d.R)},${fmt(d.R)},${fmt(d.R)}], radius: ${fmt(d.R)} }\n     params: { motion_type: STATIONARY }`);
    }
  }
  const margin = P.per.map(p => p ? 0 : 0);
  const bounds = `[[0,0,0],[${P.grid.map((n, k) => fmt(P.per[k] ? box[k] : Math.max(box[k], n * P.cell) + margin[k])).join(',')}]]`;
  const head = header(`Entrée exaDEM (${mode === 'spheres' ? 'sphères' : 'polyèdres'})`, P, sample);
  let inputData, typeOf = null, rbOf = null, setFieldsGen = null; // (layered deposit) type and bounding radius of grain i
  if (mode === 'spheres') {
    // size classes (types)
    const radii = Array.from(sample.h).map((h, i) => h * sample.shapes[sample.s[i]].boundR);
    const distinct = [...new Set(radii.map(r => +r.toPrecision(12)))].sort((a, b) => a - b);
    let classes, assign;
    const K = Math.max(1, Math.min(250, opt.classes || 16));
    if (distinct.length <= K) { classes = distinct; assign = r => classes.indexOf(+r.toPrecision(12)); }
    else {
      // log-spaced classes; each grain takes the largest class radius <= its radius (no overlap is created)
      const r0 = distinct[0], r1 = distinct[distinct.length - 1];
      classes = [...Array(K).keys()].map(k => r0 * Math.pow(r1 / r0, k / (K - 1)));
      assign = r => { let k = Math.floor(Math.log(r / r0) / Math.log(r1 / r0) * (K - 1) + 1e-9); return Math.max(0, Math.min(K - 1, k)); };
      warnings.push(`exaDEM (sphères) : ${distinct.length} rayons distincts regroupés en ${K} classes (rayon arrondi par défaut, aucune interpénétration créée).`);
    }
    const tnames = classes.map((r, k) => 'S' + k);
    const X = [String(sample.n), box.map(fmt).join(' ')];
    for (let i = 0; i < sample.n; i++) X.push(`${tnames[assign(radii[i])]} ${fmt(sample.pos[3 * i])} ${fmt(sample.pos[3 * i + 1])} ${fmt(sample.pos[3 * i + 2])}`);
    files['sample.xyz'] = X.join('\n') + '\n';
    const list = a => '[ ' + a.join(' , ') + ' ]';
    inputData = [
      'input_data:',
      '  - particle_type:', `     type: ${list(tnames)}`, `     group: ${list(tnames.map(() => 0))}`,
      '  - read_xyz:', '     file: sample.xyz', '     bounds_mode: DOMAIN',
      '  - set_fields:', '     polyhedra: false', `     type: ${list(tnames)}`, `     group: ${list(tnames.map(() => 0))}`,
      `     radius: ${list(classes.map(fmt))}`, `     density: ${list(tnames.map(() => fmt(mat.density)))}`,
      `     velocity: ${list(tnames.map(() => '[0,0,0]'))}`, `     sigma_velocity: ${list(tnames.map(() => 0))}`,
    ];
    typeOf = i => tnames[assign(radii[i])]; rbOf = i => classes[assign(radii[i])];
    setFieldsGen = types => ['  - set_fields:', '     polyhedra: false', `     type: ${list(types)}`, `     group: ${list(types.map(() => 0))}`,
      `     radius: ${list(types.map(t => fmt(classes[tnames.indexOf(t)])))}`, `     density: ${list(types.map(() => fmt(mat.density)))}`,
      `     velocity: ${list(types.map(() => '[0,0,0]'))}`, `     sigma_velocity: ${list(types.map(() => 0))}`];
  } else {
    // exaDEM's read_conf_rockable ignores the homothety when it sets the interaction radius:
    // sizes are baked into the shapes (homothety 1), grouped into size classes per shape.
    const hs = Array.from(sample.h);
    let expShapes = sample.shapes, expS = sample.s, expH = sample.h;
    if (hs.some(h => Math.abs(h - 1) > 1e-12)) {
      const nVar = sample.shapes.length;
      const distinct = [...new Set(hs.map(h => +h.toPrecision(12)))].sort((a, b) => a - b);
      const K = Math.max(1, Math.min(opt.classes || 16, Math.floor(256 / nVar)));
      let classOf, classH;
      if (distinct.length <= K) { classH = distinct; classOf = h => distinct.indexOf(+h.toPrecision(12)); }
      else {
        const h0 = distinct[0], h1 = distinct[distinct.length - 1];
        classH = [...Array(K).keys()].map(k => h0 * Math.pow(h1 / h0, k / (K - 1)));
        classOf = h => Math.max(0, Math.min(K - 1, Math.floor(Math.log(h / h0) / Math.log(h1 / h0) * (K - 1) + 1e-9)));
        warnings.push(`exaDEM (polyèdres) : tailles regroupées en ${K} classes par forme, intégrées aux formes (homothétie 1), car read_conf_rockable n’applique pas l’homothétie au rayon d’interaction.`);
      }
      const map = new Map(); expShapes = []; expS = new Uint32Array(sample.n); expH = new Float64Array(sample.n).fill(1);
      for (let i = 0; i < sample.n; i++) {
        const c = classOf(hs[i]), key = sample.s[i] + ':' + c;
        if (!map.has(key)) { map.set(key, expShapes.length); expShapes.push(scaleShape(sample.shapes[sample.s[i]], classH[c], sample.shapes[sample.s[i]].name + 'c' + c)); }
        expS[i] = map.get(key);
      }
    }
    sample = { ...sample, shapes: expShapes, s: expS, h: expH };
    const nShapes = sample.shapes.length;
    if (nShapes > 256) warnings.push(`exaDEM : ${nShapes} formes différentes. Le type de particule exaDEM est limité à 256 par défaut : recompilez exaNBody avec -DXNB_PARTICLE_TYPE_INT=uint16_t.`);
    const names = uniqueNames(sample.shapes);
    files['shapes.shp'] = sample.shapes.map((s, k) => shapeBlock(s, names[k])).join('\n') + '\n';
    const C = ['Rockable 21-08-2022', ...head, '# Lu par exaDEM via read_conf_rockable (seuls t, dt, density, shapeFile, Particles sont utilisés).',
      '# exaDEM indexe la densité par numéro de forme : une ligne density par forme.', 't 0', `dt ${fmt(P.dt)}`];
    if (P.per.some(Boolean)) C.push(`periodicity ${P.per.map(p => p ? 1 : 0).join(' ')}`);
    for (let k = 0; k < Math.max(nShapes, 2); k++) C.push(`density ${k} ${fmt(mat.density)}`);
    C.push('nDriven 0', 'shapeFile shapes.shp', `Particles ${sample.n}`);
    for (let i = 0; i < sample.n; i++) {
      const p = sample.pos.subarray(3 * i, 3 * i + 3), q = sample.q.subarray(4 * i, 4 * i + 4);
      C.push(`${names[sample.s[i]]} 0 ${sample.cluster ? sample.cluster[i] + 1 : sample.glued ? 1 : i} ${fmt(sample.h[i])} ${fx(p[0])} ${fx(p[1])} ${fx(p[2])}  0 0 0  0 0 0  ${fx(q[0])} ${fx(q[1])} ${fx(q[2])} ${fx(q[3])}  0 0 0  0 0 0`);
    }
    files['sample.conf'] = C.join('\n') + '\n';
    typeOf = i => names[sample.s[i]]; rbOf = i => sample.h[i] * sample.shapes[sample.s[i]].boundR;
    { const list = a => '[ ' + a.join(' , ') + ' ]';
      setFieldsGen = types => ['  - set_fields:', '     polyhedra: true', `     type: ${list(types)}`, `     group: ${list(types.map(() => 0))}`,
        `     density: ${list(types.map(() => fmt(mat.density)))}`, `     random_quaternion: ${list(types.map(() => 'true'))}`,
        `     velocity: ${list(types.map(() => '[0,0,0]'))}`, `     sigma_velocity: ${list(types.map(() => 0))}`]; }
    inputData = ['input_data:', '  - read_conf_rockable:', '     filename: sample.conf', '     bounds_mode: DOMAIN'];
  }
  const M = [...head, `# Taille de cellule = 2 x rayon englobant max + rcut_inc = ${f6(P.cell)}`, '',
    `grid_flavor: ${sample.glued === true && mode === 'polyhedra' ? 'grid_flavor_dem_fragmentation' : 'grid_flavor_dem'}`, '', 'includes:', `  - config_${sample.glued === true && mode === 'polyhedra' ? 'fragmentation' : mode}.msp`, '',
    'io_tree:', '  - io_config:', '     dir_name: "ExaDEMOutput"', '',
    ...inputData, ''];
  if (drivers.length) M.push('setup_drivers:', ...drivers, '');
  M.push('compute_force:');
  if (g > 0) M.push(`  - gravity_force:\n     gravity: [0,0,${fmt(-g)}]`);
  M.push(`  - contact_${mode === 'spheres' ? 'sphere' : 'polyhedron'}:`, `     config: ${yamlObj(cfg)}`, `     config_driver: ${yamlObj(cfgDrv)}`);
  const glueExa = sample.glued === true && mode === 'polyhedra'; // exaDEM glues coincident faces only (not aggregates)
  if (sample.glued === 'cluster') warnings.push('exaDEM : les agrégats collés par cluster sont exportés sans soudure (exaDEM ne colle que des faces coïncidentes, stick_polyhedra) ; choisissez le mode rigide pour exaDEM.');
  if (glueExa) M.push('  - inner_bond_polyhedron');
  M.push('');
  if (glueExa) {
    const B = bondParams(sample, P, mat);
    // cohesive interfaces between glued cells (same cluster): stick_polyhedra pairs faces with the same number of
    // vertices, the same area (1 %), parallel normals (1e-10) and coincident vertices (dn <= sticking_threshold)
    // appended to input_data (as in exaDEM's fragmentation examples)
    const ii = M.indexOf('input_data:'); let jj = ii + 1; while (jj < M.length && M[jj].startsWith(' ')) jj++;
    M.splice(jj, 0, '  # collage : énergie de rupture g approchée (allongement critique ' + f6(B.dc) + ', aire moyenne de face ' + f6(B.A) + ') ; à calibrer',
      '  - inner_bond_params:', `     default_config: { kn: ${fmt(B.kn)}, kt: ${fmt(B.kt)}, damp_rate: ${fmt(+P.zeta.toFixed(4))}, g: ${fmt(B.g)} }`);
  }
  M.push('domain:', `  cell_size: ${fmt(P.cell)}`, `  periodic: [${P.per.join(',')}]`,
    `  grid_dims: [${P.grid.map((n, k) => P.per[k] ? n : Math.max(n, Math.ceil(box[k] / P.cell))).join(', ')}]`,
    `  bounds: ${bounds}`, '  expandable: true', '');
  const it = P.nIter;
  M.push('global:', '  simulation_dump_frequency: -1', `  simulation_end_iteration: ${it}`,
    `  simulation_log_frequency: ${Math.max(1, Math.round(it / 100))}`, `  simulation_paraview_frequency: ${Math.max(1, Math.round(it / 50))}`,
    `  dt: ${fmt(P.dt)}`, `  rcut_inc: ${fmt(P.rcutInc)}`, '  enable_contact_network: false');
  if (glueExa) M.push('  apply_particle_sticking: true', `  sticking_threshold: ${fmt(bondParams(sample, P, mat).eps)}`);
  files['exaDEM_input.msp'] = M.join('\n') + '\n';
  if (sample.glued) { const st = interfaceStats(sample, bondParams(sample, P, mat)); if (st) files['interfaces_stats.txt'] = st; }
  const cmds = ['exaDEM exaDEM_input.msp', '# ou : mpirun -n 4 exaDEM exaDEM_input.msp'];
  if (sample.layerPlan && sample.layerPlan.exaGen && sample.layer && typeOf && d.type !== 'mesh' && d.type !== 'sphere') {
    // native generator case: the first cycle of layers (one layer, or one layer of each population when they
    // alternate) is written once (couche.xyz) and injected at the top of the domain every simulation_generator_frequency
    // iterations by add_xyz (positions from the geometric deposit: bounding spheres never overlap, whatever the orientation)
    const LP = sample.layerPlan, cyc = LP.mode === 'alternée' ? Math.max(1, LP.P) : 1;
    const nLayers = Math.max(...sample.layer) + 1, nCycles = Math.ceil(nLayers / cyc);
    const ids = []; for (let i = 0; i < sample.n; i++) if (sample.layer[i] < cyc) ids.push(i);
    let zlo = Infinity, zhi = -Infinity;
    for (const i of ids) { zlo = Math.min(zlo, sample.pos[3 * i + 2] - rbOf(i)); zhi = Math.max(zhi, sample.pos[3 * i + 2] + rbOf(i)); }
    const hc = zhi - zlo, Hd = box[2], rbm = Math.max(...ids.map(rbOf)), z0 = Hd - hc - 0.5 * rbm - zlo;
    const types = [...new Set(ids.map(typeOf))];
    const X = [String(ids.length), box.map(fmt).join(' ')];
    for (const i of ids) X.push(`${typeOf(i)} ${fmt(sample.pos[3 * i])} ${fmt(sample.pos[3 * i + 1])} ${fmt(sample.pos[3 * i + 2] - zlo)}`);
    files['generateur/couche.xyz'] = X.join('\n') + '\n';
    if (mode !== 'spheres') files['generateur/shapes.shp'] = files['shapes.shp'];
    const gg = g > 0 ? g : 9.81;
    const tClear = 1.3 * Math.sqrt(2 * (hc + rbm) / gg), freq = Math.max(1, Math.ceil(tClear / P.dt));
    const settle = Math.ceil(3 * Math.sqrt(2 * Hd / gg) / P.dt), itEnd = (nCycles - 1) * freq + settle;
    const finalH = P.st.top;
    if (finalH + hc > Hd) warnings.push(`exaDEM (générateur) : le domaine (hauteur ${f6(Hd)}) est à peine plus haut que le dépôt final (${f6(finalH)}) plus la zone d’injection (${f6(hc)}) ; agrandissez Lz pour que les couches injectées ne tombent pas sur le tas.`);
    if (g <= 0) warnings.push('exaDEM (générateur) : gravité désactivée dans le matériau, le cas générateur l’active (g = 9,81).');
    if (mode !== 'spheres' && types.some(t => t.length > 15)) warnings.push('exaDEM (générateur) : noms de formes de plus de 15 caractères, add_xyz risque de les refuser.');
    const list = a => '[ ' + a.join(' , ') + ' ]';
    const Gm = [...head, `# Cas « générateur » : ${nCycles} injection(s) de ${ids.length} grains (${cyc} couche${cyc > 1 ? 's' : ''} d’épaisseur ${f6(LP.hL)}, composition ${LP.mode})`,
      `# toutes les ${freq} itérations (temps de dégagement de la zone d’injection ${f6(tClear)}), puis repos.`, '',
      'grid_flavor: grid_flavor_dem', '', 'includes:', `  - config_${mode}.msp`, '',
      'io_tree:', '  - io_config:', '     dir_name: "ExaDEMGenerateur"', '',
      'particle_regions:', '  - INJ:', `     bounds: [ [0,0,${fmt(z0 + zlo - 0.25 * rbm)}] , [${fmt(box[0])},${fmt(box[1])},${fmt(Hd)}] ]`, '',
      'init_couche:', ...setFieldsGen(types).map(l => l), '     region: INJ', '',
      'add_generated_particles:', '  - add_xyz:', '     file: couche.xyz', `     shift: [0,0,${fmt(z0)}]`, '  - init_couche', '',
      'input_data:'];
    if (mode === 'spheres') Gm.push('  - particle_type:', `     type: ${list(types)}`, `     group: ${list(types.map(() => 0))}`);
    else Gm.push('  - read_shape_file:', '     filename: shapes.shp');
    Gm.push('  - init_rcb_grid', '  - add_xyz:', '     file: couche.xyz', ...setFieldsGen(types), '');
    if (drivers.length) Gm.push('setup_drivers:', ...drivers, '');
    Gm.push('compute_force:', `  - gravity_force:\n     gravity: [0,0,${fmt(-gg)}]`,
      `  - contact_${mode === 'spheres' ? 'sphere' : 'polyhedron'}:`, `     config: ${yamlObj(cfg)}`, `     config_driver: ${yamlObj(cfgDrv)}`, '',
      'domain:', `  cell_size: ${fmt(P.cell)}`, `  periodic: [${P.per.join(',')}]`,
      `  grid_dims: [${P.grid.map((n, k) => P.per[k] ? n : Math.max(n, Math.ceil(box[k] / P.cell))).join(', ')}]`,
      `  bounds: ${bounds}`, '  expandable: true', '',
      'global:', '  simulation_dump_frequency: -1', `  simulation_end_iteration: ${itEnd}`,
      `  simulation_log_frequency: ${Math.max(1, Math.round(itEnd / 100))}`, `  simulation_paraview_frequency: ${Math.max(1, Math.round(itEnd / 50))}`,
      `  simulation_generator_frequency: ${freq}`, `  dt: ${fmt(P.dt)}`, `  rcut_inc: ${fmt(P.rcutInc)}`, '  enable_contact_network: false');
    files['generateur/exaDEM_generateur.msp'] = Gm.join('\n') + '\n';
    cmds.push('', '# cas « générateur » (couches injectées par exaDEM, pour un très gros échantillon) :', 'cd generateur && exaDEM exaDEM_generateur.msp');
  }
  files['LISEZMOI.txt'] = readme('exaDEM', P, warnings, cmds);
  return { files, params: P, warnings, mode };
}

function readme(code, P, warnings, cmds) {
  const st = P.st;
  return [
    `Échantillon pour ${code} — DEM Sample Generator`, '',
    `Grains : ${st.n}`, `Compacité : ${(100 * st.phi).toFixed(3)} %`,
    `Rayon équivalent : min ${f6(st.reqMin)}, moyen ${f6(st.reqMean)}, max ${f6(st.reqMax)}`,
    `Rayon englobant max : ${f6(st.rbMax)}`, '',
    'Paramètres numériques déduits de l’échantillon :',
    `  kn = ${f6(P.kn)}${P.knAuto ? ' (automatique : contrainte caractéristique ' + f6(P.sigma) + ')' : ''}, kt = ${f6(P.kt)}`,
    `  durée de contact Tc = pi*sqrt(m_min/(2 kn)) = ${f6(P.Tc)}`, `  dt = ${f6(P.dt)}`,
    `  amortissement : en² = ${f6(P.en2)} (Rockable), damp_rate = ${f6(P.zeta)} (exaDEM)`,
    `  vitesse caractéristique = ${f6(P.vc)}, tmax = ${f6(P.tmax)} (${P.nIter} pas)`,
    `  Rockable : DVerlet = ${f6(P.DVerlet)}, dVerlet = ${f6(P.dVerlet)}, interVerlet = ${f6(P.interVerlet)}, interConf = ${f6(P.interConf)}`,
    `  exaDEM : rcut_inc = ${f6(P.rcutInc)}, cell_size = ${f6(P.cell)}, grid_dims = ${P.grid.join(' x ')}`, '',
    ...(warnings.length ? ['Avertissements :', ...warnings.map(w => '  - ' + w), ''] : []),
    'Lancement :', ...cmds.map(c => '  ' + c), '',
  ].join('\n');
}

// ---------- minimal ZIP writer (store, no compression) ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
export function makeZip(files) {
  const enc = new TextEncoder(); const parts = [], central = []; let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? enc.encode(content) : content; const nm = enc.encode(name); const crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, nm.length, true);
    parts.push(new Uint8Array(lh.buffer), nm, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, nm.length, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), nm);
    offset += 30 + nm.length + data.length;
  }
  const csize = central.reduce((s, a) => s + a.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, Object.keys(files).length, true); end.setUint16(10, Object.keys(files).length, true);
  end.setUint32(12, csize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}
