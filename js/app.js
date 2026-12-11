import { makeRng } from './rng.js?v=1796976003';
import { DISTRIBUTIONS, makeSizeSampler, buildPopulation } from './distributions.js?v=1796976003';
import { SHAPE_LIBRARY, buildLibraryShapes, parseOBJ, parseSTL, parseSHP, shapeFromMesh } from './shapes.js?v=1796976003';
import { genLattice, genRSA, genRelax, genDeposit, genVoronoi, domainVolume, domainBox, control, tick, estimateCells } from './generators.js?v=1796976003';
import { exportRockable, exportExaDEM, solverParams, makeZip, wallSet } from './exporters.js?v=1796976003';
import { buildMeshDomain, meshFromShp } from './meshdomain.js?v=1796976003';
import { genFront } from './packing.js?v=1796976003';
import { explodeAggregates } from './aggregates.js?v=1796976003';

const $ = id => document.getElementById(id);
const num = id => parseFloat($(id).value);
const f4 = x => (+x.toPrecision(4)).toString();
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const METHODS = {
  front: { cat: 'Construction géométrique', kw: 'dense rapide tangent contact feng bagi lohner onate advancing front empilement', label: 'Front d’avancement (empilement dense rapide)', fn: genFront,
    hint: 'Chaque grain est posé tangent à un grain du front et à deux voisins (ou parois), en commençant par le plus bas (ou le plus central). Empilement dense sans recouvrement en une passe : φ ≈ 0,55 à 0,62, très rapide (Feng 2003, Bagi 2005, Löhner et Oñate 2004). Utilise la sphère englobante des grains.',
    params: [['growth', 'Croissance', 'depuis le bas', ['depuis le bas', 'depuis le centre']], ['fill', 'Remplir tout le domaine (sinon s’arrêter au nombre de grains demandé)', true, 'bool'], ['gap', 'Écart minimal (relatif au rayon)', 0], ['maxN', 'Nombre max de grains (0 = 400 000)', 0]] },
  rsa: { cat: 'Construction géométrique', kw: 'aleatoire sequentiel lache random sequential addition', label: 'Placement aléatoire séquentiel (RSA)', fn: genRSA, hint: 'Les grains sont placés du plus gros au plus petit à des positions aléatoires sans recouvrement. Rapide ; compacité limitée (≈ 0,38 en monodisperse).',
    params: [['tries', 'Essais par grain', 300], ['gap', 'Écart minimal (relatif au rayon)', 0]] },
  relax: { cat: 'Réarrangement collectif', kw: 'densification croissance relaxation jodrey tory dense projection', label: 'Densification géométrique (croissance + relaxation)', fn: genRelax, hint: 'Positions aléatoires, puis croissance progressive des grains et suppression itérative des recouvrements (projection de Gauss-Seidel). Atteint 0,55 à 0,58 ; les recouvrements résiduels sont supprimés en réduisant légèrement les grains concernés.',
    params: [['stages', 'Étapes de croissance', 10], ['startScale', 'Échelle initiale', 0.5], ['iters', 'Itérations par étape', 80], ['tol', 'Tolérance de recouvrement', 0.001], ['gap', 'Écart minimal (relatif)', 0]] },
  deposit: { cat: 'Construction géométrique', kw: 'gravite pluviation chute roulement visscher bolsterli jullien meakin lit', label: 'Dépôt séquentiel sous gravité', fn: genDeposit, hint: 'Chaque grain tombe puis roule sur les grains déjà posés jusqu’à un équilibre géométrique (3 appuis). Donne un lit stable, compacité ≈ 0,58.',
    params: [['precision', 'Précision relative', 0.001], ['stopWhenFull', 'Arrêter quand le domaine est plein', true, 'bool']] },
  layers: { cat: 'Construction géométrique', kw: 'couches couche lit stratifie stratification melange generateur injection exadem pluviation alternance', label: 'Dépôt par couches (populations mélangées ou alternées)', fn: genDeposit, preset: { layered: true, stopWhenFull: true },
    hint: 'Dépôt géométrique couche après couche : chaque grain tombe puis roule jusqu’à 3 appuis. Une couche contient toutes les populations dans leurs proportions (mélangée) ou une seule population à la fois (alternée). Les populations sont les tailles (classes de la granulométrie, ou quantiles) ou les formes (lignes du mélange de formes, formes d’un fichier importé). L’export exaDEM peut aussi contenir un cas qui injecte les couches avec le générateur natif.',
    params: [['hLayer', 'Épaisseur d’une couche (0 = 5 diamètres moyens)', 0], ['layerMode', 'Composition des couches', 'mélangée', ['mélangée', 'alternée']], ['popKey', 'Populations définies par', 'taille', ['taille', 'forme']], ['nPop', 'Nombre de populations si la granulométrie est continue', 2], ['precision', 'Précision relative', 0.001], ['exaGen', 'Export exaDEM : ajouter le cas « générateur » (couches injectées par exaDEM)', true, 'bool']] },
  lattice: { cat: 'Construction géométrique', kw: 'reseau cristal cfc fcc cc bcc hc hcp cubique ordonne', label: 'Grains sur réseau', fn: genLattice, hint: 'Sites d’un réseau cristallin (espacement fixé par le plus gros grain). Perturbation optionnelle des positions.',
    params: [['structure', 'Réseau', 'FCC', ['SC', 'BCC', 'FCC', 'HCP']], ['gap', 'Jeu entre grains (relatif)', 0.01], ['jitter', 'Perturbation (relative au rayon)', 0], ['maxN', 'Nombre max (0 = tous)', 0]] },
  voronoi: { cat: 'Tessellations', kw: 'voronoi lloyd polyedres cellules laguerre gradient colle neper', label: 'Tessellation de Voronoï / Laguerre (Lloyd)', fn: genVoronoi, hint: 'Cellules polyédriques convexes qui pavent le domaine (boîte, cylindre, sphère ou volume STL/OBJ importé), régularisées par Lloyd puis arrondies (sphéro-polyèdres). En mode Laguerre, les germes viennent de la granulométrie.',
    params: [['n', 'Nombre de cellules', 400], ['lloyd', 'Itérations de Lloyd', 5], ['rRel', 'Rayon de Minkowski (relatif à la taille de cellule)', 0.02], ['rAbs', 'Rayon de Minkowski absolu (0 = utiliser le relatif)', 0], ['gapRel', 'Jeu entre cellules (relatif)', 0], ['weighted', 'Laguerre : pondérer par la granulométrie', false, 'bool'], ['gradient', 'Gradient de taille / zones de raffinement', false, 'bool'], ['sizeRel', 'Tailles du gradient relatives (ajustées au nombre de cellules demandé)', true, 'bool'], ['conformal', 'Cellules collées : faces en vis-à-vis conformes aux règles de collage Rockable / exaDEM', false, 'bool']] },
  laguerre: { cat: 'Tessellations', kw: 'laguerre puissance power diagram volumes imposes transport optimal granulometrie polycristal neper bourne', label: 'Tessellation de Laguerre à volumes imposés', fn: genVoronoi,
    preset: { weighted: true, volMatch: true, seedPack: 'rsa', lloyd: 0, gradient: false },
    hint: 'Cellules de Laguerre dont les poids sont ajustés pour que chaque cellule ait le volume que lui donne la granulométrie (transport optimal semi-discret, Bourne et al. 2020). Respecte la courbe granulométrique à quelques % près.',
    params: [['n', 'Nombre de cellules', 400], ['rRel', 'Rayon de Minkowski (relatif à la taille de cellule)', 0.02], ['rAbs', 'Rayon de Minkowski absolu (0 = utiliser le relatif)', 0], ['gapRel', 'Jeu entre cellules (relatif)', 0], ['conformal', 'Cellules collées : faces en vis-à-vis conformes aux règles de collage Rockable / exaDEM', false, 'bool']] },
  packtess: { cat: 'Tessellations', kw: 'tessellation radicale empilement dense laguerre front polyedres serres granulometrie', label: 'Tessellation d’un empilement dense (radicale)', fn: genVoronoi,
    preset: { weighted: true, seedPack: 'front', lloyd: 0, gradient: false },
    hint: 'Un empilement dense de sphères (front d’avancement) suivant la granulométrie, puis sa tessellation de Laguerre pondérée par les rayons : chaque cellule contient sa sphère. Polyèdres serrés et réguliers, sans Lloyd.',
    params: [['n', 'Nombre de cellules (environ)', 400], ['volMatch', 'Ajuster les volumes à la granulométrie', true, 'bool'], ['rRel', 'Rayon de Minkowski (relatif à la taille de cellule)', 0.02], ['rAbs', 'Rayon de Minkowski absolu (0 = utiliser le relatif)', 0], ['gapRel', 'Jeu entre cellules (relatif)', 0], ['conformal', 'Cellules collées : faces en vis-à-vis conformes aux règles de collage Rockable / exaDEM', false, 'bool']] },
};
const isVor = m => METHODS[m] && METHODS[m].fn === genVoronoi;
let importedMesh = null, importedMeshes = []; // shapes read from the grain shape file (several in a .shp)
const CATS = ['Construction géométrique', 'Réarrangement collectif', 'Tessellations'];
const norm_ = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// method menu grouped by type, filtered by the search box (label, keywords and description)
function fillMethods(filter = '') {
  const sel = $('method'), cur = sel.value, words = norm_(filter).split(/\s+/).filter(Boolean);
  const ok = ([k, m]) => { const t = norm_(`${m.label} ${m.kw || ''} ${m.hint} ${m.cat}`); return words.every(w => t.includes(w)); };
  const list = Object.entries(METHODS).filter(ok);
  const groups = [...CATS, ...new Set(list.map(([, m]) => m.cat).filter(c => !CATS.includes(c)))];
  sel.innerHTML = groups.map(c => { const it = list.filter(([, m]) => m.cat === c); return it.length ? `<optgroup label="${esc(c)}">${it.map(([k, m]) => `<option value="${k}">${esc(m.label)}</option>`).join('')}</optgroup>` : ''; }).join('')
    || '<option value="" disabled>Aucune méthode ne correspond</option>';
  if (list.some(([k]) => k === cur)) sel.value = cur;
  else if (list.length && cur !== list[0][0] && METHODS[cur]) { sel.value = list[0][0]; sel.dispatchEvent(new Event('change')); }
}

// ---------- dynamic forms ----------
// Parameters listed in ADV go into a folded « Réglages avancés » block.
const ADV = new Set(['m_tries', 'm_stages', 'm_startScale', 'm_iters', 'm_tol', 'm_precision', 'm_maxN', 'm_rAbs', 'm_gapRel', 'm_gap']);
function paramInputs(container, prefix, params) {
  const html = params.map(([k, label, def, kind]) => {
    const id = `${prefix}_${k}`;
    if (kind === 'bool') return `<label class="check"><input type="checkbox" id="${id}" ${def ? 'checked' : ''}>${esc(label)}</label>`;
    if (Array.isArray(kind)) return `<label>${esc(label)}<select id="${id}">${kind.map(o => `<option ${o === def ? 'selected' : ''}>${o}</option>`).join('')}</select></label>`;
    return `<label>${esc(label)}<input type="number" step="any" id="${id}" value="${def}"></label>`;
  });
  const basic = html.filter((h, i) => !ADV.has(`${prefix}_${params[i][0]}`)).join(''), adv = html.filter((h, i) => ADV.has(`${prefix}_${params[i][0]}`)).join('');
  container.innerHTML = basic + (adv ? `<details class="adv"><summary>Réglages avancés</summary><div class="advb">${adv}</div></details>` : '');
}
function readParams(prefix, params) {
  const o = {};
  for (const [k, , def, kind] of params) {
    const el = $(`${prefix}_${k}`);
    o[k] = kind === 'bool' ? el.checked : Array.isArray(kind) ? el.value : parseFloat(el.value);
  }
  return o;
}
function fillSelect(sel, obj) { sel.innerHTML = Object.entries(obj).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join(''); }

fillMethods();
$('methodSearch').addEventListener('input', e => fillMethods(e.target.value));
fillSelect($('dist'), DISTRIBUTIONS);
fillSelect($('shape'), { ...SHAPE_LIBRARY, import: { label: 'Importer un fichier…' }, mix: { label: 'Mélange de formes…' } });
$('mixHelp').innerHTML = Object.entries(SHAPE_LIBRARY).map(([k, v]) => `<code>${k}</code> ${esc(v.label)}${v.params.length ? ' : ' + v.params.map(p => `<code>${p[0]}</code>`).join(', ') : ''}`).join('<br>') + '<br><code>import</code> formes du fichier importé ci-dessus';
$('method').value = 'deposit'; $('dist').value = 'uniform';

function refreshForms() {
  const m = METHODS[$('method').value]; paramInputs($('methodParams'), 'm', m.params); $('methodHint').textContent = m.hint; refreshGrad();
  refreshDist(); refreshShape(); refreshDomain(); summaries();
}
function refreshGrad() {
  const g = $('m_gradient'); $('gradBox').hidden = !(g && g.checked);
  const sr = $('m_sizeRel'); if (sr) sr.closest('label').hidden = !(g && g.checked);
  if (g && g.checked && !$('sizePts').value.trim()) defaultGradPoints();
  estimateGrad();
}
// live estimate of the number of cells given by the size field
let estTimer = null;
function estimateGrad() {
  clearTimeout(estTimer);
  estTimer = setTimeout(() => {
    const el = $('gradEst'), g = $('m_gradient'); if (!el) return;
    if (!g || !g.checked || !isVor($('method').value)) { el.textContent = ''; return; }
    try {
      const { domain } = readDomain(), items = readSizePoints(); if (!items.length) { el.textContent = ''; return; }
      const Nf = estimateCells(items, domain, makeRng(7)), n = Math.round(num('m_n')) || 0;
      if ($('m_sizeRel') && $('m_sizeRel').checked) { el.className = 'hint'; el.textContent = `Tailles relatives : ${n} cellules, tailles réelles × ${Math.cbrt(Nf / Math.max(1, n)).toPrecision(3)} par rapport aux consignes (qui donneraient ≈ ${Nf.toLocaleString('fr-FR')} cellules).`; return; }
      el.className = Nf > 20000 ? 'hint warn' : 'hint';
      el.textContent = `Ces tailles donnent ≈ ${Nf.toLocaleString('fr-FR')} cellules (le nombre de cellules saisi est ignoré).` + (Nf > 20000 ? ' C’est beaucoup pour le navigateur : comptez plusieurs secondes par itération de Lloyd.' : '');
    } catch (e) { el.className = 'hint warn'; el.textContent = e.message; }
  }, 250);
}
$('sizePts').addEventListener('input', estimateGrad);
function defaultGradPoints() {
  let d; try { d = readDomain().domain; } catch (e) { return; }
  const B = domainBox(d), n = Math.max(4, num('m_n') || 400);
  const s0 = Math.cbrt(6 / Math.PI * domainVolume(d) / n); // uniform size for n cells
  const r = v => +v.toPrecision(3), cx = r(B[0] / 2), cy = r(B[1] / 2), cz = r(B[2] / 2), Rr = Math.min(B[0], B[1]) / 2;
  const ex = $('gradEx').value;
  $('sizePts').value =
    ex === 'radial' ? `# profil radial autour de l'axe z : une ligne « distance_à_l'axe taille » par point\nradial z\n0 ${r(1.4 * s0)}\n${r(0.5 * Rr)} ${r(0.6 * s0)}\n${r(Rr)} ${r(1.4 * s0)}`
    : ex === 'axial' ? `# fin en bas, gros en haut (2 points)\n${cx} ${cy} 0 ${r(0.6 * s0)}\n${cx} ${cy} ${r(B[2])} ${r(1.6 * s0)}`
    : ex === 'zone' ? `# zone fine au centre, grossissement progressif autour\nfond ${r(1.5 * s0)}\nzone sphere ${cx} ${cy} ${cz} ${r(0.2 * Math.min(...B))} ${r(0.5 * s0)}\nprogression 0.3`
    : `# profil sphérique : une ligne « distance_au_centre taille » par point\nspherique\n0 ${r(0.6 * s0)}\n${r(Math.min(...B) / 2)} ${r(1.6 * s0)}`;
}
$('methodParams').addEventListener('change', e => { if (e.target.id === 'm_gradient' || e.target.id === 'm_weighted') refreshGrad(); else if (e.target.id === 'm_sizeRel' || e.target.id === 'm_n') estimateGrad(); });
$('methodParams').addEventListener('input', e => { if (e.target.id === 'm_n') estimateGrad(); });
$('gradDefault').onclick = defaultGradPoints;
function readSizePoints() {
  const nums = (a, n, l) => { const v = a.slice(0, n).map(Number); if (a.length < n || v.some(x => !isFinite(x))) throw new Error(`Champ de taille : ligne « ${l} » incomplète`); return v; };
  const out = []; let prof = null; // last radial / spherique block receiving "distance taille" lines
  for (const l of $('sizePts').value.split(/\n+/).map(l => l.replace(/#.*/, '').trim()).filter(Boolean)) {
    const a = l.split(/[\s;,]+/), k = a[0].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (k === 'radial' || k === 'spherique') {
      const rest = a.slice(1); let axis = 'z';
      const ai = rest.findIndex(t => /^[a-z]$/i.test(t));
      if (ai >= 0) { axis = rest[ai].toLowerCase(); rest.splice(ai, 1); if (k === 'radial' && !'xyz'.includes(axis)) throw new Error(`Champ de taille : axe « ${axis} » inconnu (x, y ou z)`); }
      const v = rest.map(Number); if (v.some(x => !isFinite(x))) throw new Error(`Champ de taille : ligne « ${l} » illisible`);
      const q = { kind: k, axis, prof: [] };
      if (v.length === 2 && ai !== 0) { q.s0 = v[0]; q.s1 = v[1]; q.prof = null; } // ancienne forme : radial s_axe s_paroi [axe]
      else { if (v.length % 2) throw new Error(`Champ de taille : ligne « ${l} » : il faut des paires « distance taille »`); for (let i = 0; i < v.length; i += 2) q.prof.push([v[i], v[i + 1]]); }
      out.push(q); prof = q.prof; continue;
    }
    if (a.length === 2 && prof && isFinite(+a[0])) { prof.push(nums(a, 2, l)); continue; }
    prof = null;
    if (k === 'fond') { out.push({ kind: 'fond', s: nums(a.slice(1), 1, l)[0] }); continue; }
    if (k === 'progression') { out.push({ kind: 'progression', g: nums(a.slice(1), 1, l)[0] }); continue; }
    if (k === 'zone') {
      const sh = (a[1] || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^box$/, 'boite').replace(/^cylinder$/, 'cylindre');
      const n = { sphere: 4, boite: 6, cylindre: 5 }[sh]; if (!n) throw new Error(`Champ de taille : zone « ${a[1]} » inconnue (sphere, boite, cylindre)`);
      const v = nums(a.slice(2), n + 1, l); out.push({ kind: 'zone', shape: sh, a: v.slice(0, n), s: v[n] }); continue;
    }
    const v = nums(a, 4, l); out.push({ kind: 'point', p: v.slice(0, 3), s: v[3] });
  }
  for (const q of out) if (q.prof && !q.prof.length) throw new Error(`Champ de taille : « ${q.kind} » sans points « distance taille »`);
  return out;
}
function refreshDist() {
  const d = $('dist').value; paramInputs($('distParams'), 'd', DISTRIBUTIONS[d].params);
  $('classesBox').hidden = d !== 'classes'; $('psdBox').hidden = d !== 'psd';
}
function refreshShape() {
  const s = $('shape').value; $('importBox').hidden = s !== 'import' && !(s === 'mix' && /^\s*import\b/m.test($('mixText').value)); $('mixBox').hidden = s !== 'mix';
  paramInputs($('shapeParams'), 's', SHAPE_LIBRARY[s] ? SHAPE_LIBRARY[s].params : []);
}
function refreshDomain() {
  const t = $('domType').value;
  $('boxDims').hidden = t !== 'box'; $('cylDims').hidden = t !== 'cylinder'; $('sphDims').hidden = t !== 'sphere'; $('perBox').hidden = t !== 'box';
  $('meshDims').hidden = t !== 'mesh';
}
// Show only the settings that matter for the current choices.
function visibility() {
  const m = $('method').value, t = $('domType').value, vor = isVor(m);
  const chk = id => !!($(id) && $(id).checked), lab = id => $(id) && $(id).closest('label');
  const weighted = vor && (chk('m_weighted') || !!(METHODS[m].preset && METHODS[m].preset.weighted)), grad = vor && chk('m_gradient');
  const om = $('orientMode').value; $('orientAxisLab').hidden = om !== 'axial' && om !== 'planar'; $('orientDispLab').hidden = om === 'iso' || om === 'fixed';
  $('impPropLab').hidden = !(importedMeshes && importedMeshes.length > 1);
  { // aggregates have an absolute size: no size distribution
    const abs = !vor && ($('shape').value === 'aggregate' || ($('shape').value === 'mix' && /^\s*aggregate\b/m.test($('mixText').value)));
    $('dist').closest('label').hidden = abs; $('distParams').hidden = abs;
    $('classesBox').hidden = abs || $('dist').value !== 'classes'; $('psdBox').hidden = abs || $('dist').value !== 'psd';
    if ($('shape').value === 'aggregate' && $('s_monomer')) { const mo = $('s_monomer').value, glu = $('s_mode').value.startsWith('coll');
      for (const k of ['pw', 'pt']) if (lab('s_' + k)) lab('s_' + k).hidden = mo !== 'pétale';
      if (lab('s_rRel')) lab('s_rRel').hidden = mo === 'sphère' || mo === 'pétale';
      if (lab('s_ov')) lab('s_ov').hidden = glu; }
    const n = $('shapeNote'); if (n) n.textContent = abs ? 'Agrégats : taille absolue fixée par le rayon des particules primaires et leur nombre ; la granulométrie n’est pas utilisée, la quantité fixe le nombre d’agrégats.' : 'Les formes sont mises à l’échelle pour que leur rayon équivalent en volume suive la granulométrie. Le placement utilise la sphère englobante.';
  }
  if (lab('m_weighted')) lab('m_weighted').hidden = grad;
  if (lab('m_gradient')) lab('m_gradient').hidden = weighted;
  $('secSize').hidden = vor && !weighted;      // Voronoi: sizes come from the cell count, unless Laguerre
  $('qtyRow').hidden = vor;                      // number of cells is set in the method
  $('secShape').hidden = vor;                    // cells are the shapes
  $('bondLab').hidden = !(vor && chk('m_conformal'));
  $('gLab').style.visibility = $('gravity').checked ? '' : 'hidden';
  $('wallsLab').hidden = t === 'mesh'; $('wallBox').hidden = t === 'mesh' || $('walls').value !== 'custom';
  const dep = m === 'deposit' || m === 'layers';
  const mo = $('domType').querySelector('option[value=mesh]'); mo.disabled = dep;
  mo.textContent = dep ? 'Volume importé (pas avec le dépôt gravitaire)' : 'Volume importé (STL / OBJ / SHP)';
  if (dep && t === 'mesh') { $('domType').value = 'box'; refreshDomain(); }
  if (m === 'layers' && lab('m_nPop')) { lab('m_nPop').hidden = $('m_popKey').value !== 'taille'; }
  const spheres = !!sample && sample.shapes.every(sh => sh.verts.length === 1);
  $('exaPolyLab').hidden = !spheres; $('exaClassLab').hidden = !spheres || $('exaPoly').checked;
}
function summaries() {
  visibility();
  const t = $('domType').value;
  $('sumDomain').textContent = t === 'mesh' ? (domMesh ? domMesh.name : 'à importer') : t === 'box' ? `${$('Lx').value} × ${$('Ly').value} × ${$('Lz').value}` : t === 'cylinder' ? `R ${$('cR').value}, H ${$('cH').value}` : `R ${$('sR').value}`;
  $('sumMethod').textContent = METHODS[$('method').value].label.split(' (')[0];
  $('sumSize').textContent = DISTRIBUTIONS[$('dist').value].label;
  $('sumShape').textContent = $('shape').value === 'import' ? (importedMesh ? importedMesh.name + (importedMeshes.length > 1 ? ` + ${importedMeshes.length - 1}` : '') : 'import') : $('shape').value === 'mix' ? 'mélange' : SHAPE_LIBRARY[$('shape').value].label;
  $('sumMat').textContent = `ρ ${$('density').value}, e ${$('en').value}, μ ${$('mu').value}`;
  $('qLabel').firstChild.textContent = $('qMode').value === 'fraction' ? 'Compacité φ' : 'Nombre N';
  { const pm = $('prepMode').value; $('muPrepLab').hidden = pm === 'none'; $('prepHint').hidden = pm === 'none'; }
  $('knLab').hidden = $('knMode').value !== 'auto'; $('knValLab').hidden = $('knMode').value === 'auto';
}
$('method').onchange = () => { paramInputs($('methodParams'), 'm', METHODS[$('method').value].params); $('methodHint').textContent = METHODS[$('method').value].hint; refreshGrad(); summaries(); };
$('dist').onchange = () => { refreshDist(); summaries(); };
$('shape').onchange = () => { refreshShape(); summaries(); };
$('mixText').addEventListener('change', refreshShape);
$('domType').onchange = () => { refreshDomain(); summaries(); };
$('methodParams').addEventListener('change', summaries); $('exaPoly').addEventListener('change', visibility);
$('qMode').onchange = () => { $('qVal').value = $('qMode').value === 'fraction' ? 0.5 : 1000; summaries(); };
document.querySelector('aside').addEventListener('input', summaries);

// ---------- import ----------
const describeImport = () => { $('importInfo').textContent = importedMeshes.length > 1
  ? `${importedMeshes.length} formes : ${importedMeshes.map(m => `${m.name} (${m.verts.length} sommets${m.faces.length ? ', ' + m.faces.length + ' faces' : ''})`).join(', ')}.`
  : `${importedMesh.name} : ${importedMesh.verts.length} sommets, ${importedMesh.faces.length} faces${!importedMesh.faces.length && importedMesh.verts.length > 2 ? ' (clump de sphères)' : ''}.`; };
$('file').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const name = f.name.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 14) || 'Imported';
    if (/\.stl$/i.test(f.name)) importedMesh = { name, ...parseSTL(await f.arrayBuffer()) };
    else if (/\.obj$/i.test(f.name)) importedMesh = { name, ...parseOBJ(await f.text()) };
    else { const shp = parseSHP(await f.text()); if (!shp.length) throw new Error('aucune forme trouvée'); importedMeshes = shp.map(s => ({ ...s, name: s.name.slice(0, 14) })); importedMesh = importedMeshes[0]; }
    if (!/\.shp$|\.txt$/i.test(f.name)) importedMeshes = [importedMesh];
    describeImport();
  } catch (err) { importedMesh = null; importedMeshes = []; $('importInfo').textContent = 'Lecture impossible : ' + err.message; }
  summaries();
};

// ---------- imported domain ----------
let domMesh = null, domShps = null;
function describeDom() {
  const dm = buildMeshDomain(domMesh, num('domScale') || 1);
  $('domInfo').textContent = `${domMesh.name} : ${dm.T} facettes, boîte ${dm.L.map(f4).join(' × ')}, volume ${f4(dm.volume)}.`;
  summaries();
}
function pickShp(k) {
  try { const sh = domShps[k]; domMesh = { name: sh.name, ...meshFromShp(sh) }; describeDom(); }
  catch (err) { domMesh = null; $('domInfo').textContent = 'Forme inutilisable : ' + err.message; }
}
$('domShp').onchange = () => pickShp(+$('domShp').value);
$('domScale').addEventListener('change', () => { if (domMesh) try { describeDom(); } catch (e) { } });
$('domFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const name = f.name.replace(/\.[^.]+$/, '');
    domShps = null; $('domShpLab').hidden = true;
    if (/\.stl$/i.test(f.name)) domMesh = { name, ...parseSTL(await f.arrayBuffer()) };
    else if (/\.obj$/i.test(f.name)) domMesh = { name, ...parseOBJ(await f.text()) };
    else {
      domShps = parseSHP(await f.text()); if (!domShps.length) throw new Error('aucune forme trouvée dans le fichier');
      $('domShp').innerHTML = domShps.map((sh, k) => `<option value="${k}">${esc(sh.name)} (${sh.verts.length} sommets, ${sh.faces.length} faces, r = ${f4(sh.radius)})</option>`).join('');
      $('domShpLab').hidden = domShps.length < 2;
      pickShp(0); return;
    }
    describeDom();
  } catch (err) { domMesh = null; $('domInfo').textContent = 'Lecture impossible : ' + err.message; }
  summaries();
};

// ---------- collect configuration ----------
function readDomain() {
  const t = $('domType').value;
  if (t === 'box') return { domain: { type: 'box', L: [num('Lx'), num('Ly'), num('Lz')] }, periodic: [$('px').checked, $('py').checked, $('pz').checked] };
  if (t === 'cylinder') return { domain: { type: 'cylinder', R: num('cR'), H: num('cH') }, periodic: [false, false, false] };
  if (t === 'mesh') {
    if (!domMesh) throw new Error('Importez d’abord le fichier du volume (STL, OBJ ou SHP)');
    return { domain: buildMeshDomain(domMesh, num('domScale') || 1, domMesh.name), periodic: [false, false, false] };
  }
    return { domain: { type: 'sphere', R: num('sR') }, periodic: [false, false, false] };
}
function readDist() {
  const type = $('dist').value; const spec = { type, ...readParams('d', DISTRIBUTIONS[type].params) };
  if (type === 'classes') { spec.classes = $('classes').value.trim().split(/\n+/).map(l => l.trim().split(/[\s;,]+/).map(Number)).filter(a => a.length >= 2).map(([r, frac]) => ({ r, frac })); spec.basis = $('basis').value; }
  if (type === 'psd') spec.psd = $('psd').value.trim().split(/\n+/).map(l => l.trim().split(/[\s;,]+/).map(Number)).filter(a => a.length >= 2).map(([d, passing]) => ({ d, passing }));
  return spec;
}
function readMat() {
  return { density: num('density'), knMode: $('knMode').value, kn: num('kn'), overlap: num('overlap'), ktRatio: num('ktRatio'), en: num('en'), mu: num('mu'), muWall: num('muWall'),
    gravity: $('gravity').checked, g: num('g'), pressure: num('pressure') || 0, prep: { mode: $('prepMode').value, mu: Math.max(0, num('muPrep') || 0) }, bondStrain: num('bondStrain') || 0.01, stepsPerContact: Math.max(5, num('steps') || 50), tmax: num('tmax') || 0, ov: paramOv };
}
function buildShapes(rng) {
  const s = $('shape').value;
  const imported = () => {
    if (!importedMesh) throw new Error('Choisissez un fichier de forme à importer');
    const L = (importedMeshes.length ? importedMeshes : [importedMesh]).map(m => shapeFromMesh(m.name, m, num('impR'), $('hull').checked));
    const w = $('impProp').value.trim().split(/[\s;]+/).filter(Boolean).map(Number);
    if (L.length > 1 && w.length) { if (w.length !== L.length || w.some(x => !(x >= 0))) throw new Error(`Proportions : ${L.length} valeurs positives attendues`); L.weights = w; }
    L.forEach((sh, k) => { sh.pop = k; });
    return L;
  };
  if (s === 'import') return imported();
  if (s === 'mix') { // "forme proportion [param=valeur …]" per line; the proportion is shared among the variants of a line
    const out = [], w = [];
    for (const line of $('mixText').value.split(/\n/)) {
      const t = line.replace(/#.*/, '').trim().split(/\s+/).filter(Boolean); if (!t.length) continue;
      const kind = t[0], p = parseFloat(t[1] ?? '1');
      if (!(p >= 0)) throw new Error(`Mélange : proportion invalide sur « ${line.trim()} »`);
      let L;
      if (kind === 'import') { L = imported(); }
      else {
        const lib = SHAPE_LIBRARY[kind]; if (!lib) throw new Error(`Mélange : forme inconnue « ${kind} » (voir la liste des formes)`);
        const prm = Object.fromEntries(lib.params.map(([k, , d]) => [k, d]));
        for (const kv of t.slice(2)) { const [k, v] = kv.split('='); if (!(k in prm) || !Number.isFinite(+v)) throw new Error(`Mélange : réglage « ${kv} » inconnu pour ${kind}`); prm[k] = +v; }
        L = buildLibraryShapes(kind, { ...prm, imported: importedMesh }, rng);
      }
      const lw = L.weights || L.map(() => 1), sw = lw.reduce((a, b) => a + b, 0) || 1;
      const popId = w.length ? Math.max(...out.map(sh => sh.pop)) + 1 : 0;
      L.forEach((sh, k) => { sh.pop = popId; out.push(sh); w.push(p * lw[k] / sw); });
    }
    if (!out.length) throw new Error('Mélange vide');
    if (out.some(sh => sh.absolute) && !out.every(sh => sh.absolute)) throw new Error('Mélange : les agrégats (taille absolue) ne se mélangent pas avec des formes qui suivent la granulométrie');
    if (out.every(sh => sh.absolute)) out.absolute = true;
    out.weights = w; return out;
  }
  return buildLibraryShapes(s, { ...readParams('s', SHAPE_LIBRARY[s].params), imported: importedMesh }, rng);
}

// ---------- generation ----------
const paramOv = {}; // user overrides of the numerical parameters (table « Paramètres numériques »)
let sample = null, viewer = null, current = { rock: null, exa: null }, previewFile = null;
const dark = () => document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);

async function ensureViewer() {
  if (viewer) return viewer;
  const { Viewer } = await import('./viewer.js?v=1796976003');
  viewer = new Viewer($('view')); viewer.setTheme(dark());
  return viewer;
}
let progT0 = 0;
const paint = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
const fmtS = s => s < 60 ? s.toFixed(s < 10 ? 1 : 0) + ' s' : Math.floor(s / 60) + ' min ' + Math.round(s % 60) + ' s';
function progress(f, msg) {
  f = Math.max(0, Math.min(1, f));
  const el = $('progress'); el.classList.add('on'); $('progStatus').hidden = false; el.setAttribute('aria-valuenow', Math.round(100 * f));
  $('progBar').style.width = (100 * f).toFixed(1) + '%'; $('progPct').textContent = Math.floor(100 * f) + ' %';
  if (msg) $('progText').textContent = msg;
  const el2 = (performance.now() - progT0) / 1000;
  $('progTime').textContent = f > 0.05 && f < 1 && el2 > 1 ? `${fmtS(el2)} écoulées, ~${fmtS(el2 * (1 - f) / f)} restantes` : el2 > 1 ? fmtS(el2) : '';
}
// generation phase spans 8 % → 92 % of the bar
const genProgress = (f, msg) => progress(0.08 + 0.84 * f, msg);
// ---------- journal (log tab): runs, warnings and errors with their cause ----------
const journal = [];
let logErrors = 0;
function log(level, msg, detail) { // level: 'i' info, 'w' warning, 'e' error
  const t = new Date().toLocaleTimeString('fr-FR');
  journal.push({ t, level, msg, detail });
  const el = document.createElement('div');
  el.innerHTML = `<span class="t">${t}</span><span class="${level}">${level === 'e' ? 'Erreur : ' : level === 'w' ? 'Attention : ' : ''}${esc(msg)}</span>` + (detail ? `<details><summary>détails</summary>${esc(detail)}</details>` : '');
  $('log').appendChild(el); $('log').scrollTop = $('log').scrollHeight;
  if (level === 'e') { logErrors++; $('logBadge').hidden = false; $('logBadge').textContent = logErrors; }
}
function errDetail(err) { return err && err.stack ? String(err.stack).split('\n').slice(0, 6).join('\n') : ''; }
// advice for frequent causes
function errHint(msg) {
  if (/out of memory|Array buffer allocation|Invalid array length|allocation failed/i.test(msg)) return ' Mémoire insuffisante : réduisez le nombre de grains (compacité, taille du domaine) ou utilisez un ordinateur.';
  if (/Maximum call stack/i.test(msg)) return ' Calcul trop profond : réduisez le nombre de grains.';
  return '';
}
window.addEventListener('error', e => log('e', (e.message || 'erreur JavaScript') + errHint(e.message || ''), e.error ? errDetail(e.error) : `${e.filename || ''}:${e.lineno || ''}`));
window.addEventListener('unhandledrejection', e => log('e', String(e.reason && e.reason.message || e.reason) + errHint(String(e.reason && e.reason.message || e.reason)), errDetail(e.reason)));
$('logClear').onclick = () => { journal.length = 0; $('log').innerHTML = ''; logErrors = 0; $('logBadge').hidden = true; };
$('logCopy').onclick = async () => { const txt = journal.map(j => `${j.t} ${j.level === 'e' ? 'ERREUR ' : j.level === 'w' ? 'ATTENTION ' : ''}${j.msg}${j.detail ? '\n    ' + j.detail.replace(/\n/g, '\n    ') : ''}`).join('\n'); try { await navigator.clipboard.writeText(txt); $('logCopy').textContent = 'Copié'; setTimeout(() => $('logCopy').textContent = 'Copier le journal', 1500); } catch (e) { log('w', 'Copie impossible : sélectionnez le texte du journal à la main.'); } };
function showLog() { document.querySelector('.ptabs [data-pane=pLog]').click(); const b = document.querySelector('.bottom'); if (b && b.classList.contains('folded') && $('botToggle')) $('botToggle').click(); }

$('cancel').onclick = () => { control.cancel = true; $('progText').textContent = 'Annulation…'; };

$('run').onclick = async () => {
  $('run').disabled = true; $('run').textContent = 'Calcul en cours…';
  control.cancel = false; progT0 = performance.now(); const cfgAtRun = collectConfig();
  const t0 = performance.now();
  try {
    progress(0, 'Préparation…');
    await new Promise(r => setTimeout(r, 0));
    const { domain, periodic } = readDomain();
    if (domainVolume(domain) <= 0) throw new Error('Domaine de volume nul');
    const rng = makeRng(Math.round(num('seed')) || 1);
    const method = $('method').value; if (!METHODS[method]) throw new Error('Choisissez une méthode');
    const cfg = { ...(METHODS[method].preset || {}), ...readParams('m', METHODS[method].params) };
    log('i', `Génération : ${METHODS[method].label} · domaine ${$('sumDomain').textContent} · granulométrie ${$('sumSize').textContent} · forme ${$('sumShape').textContent} · ${$('qMode').value === 'fraction' ? 'compacité ' : 'nombre '}${$('qVal').value} · graine ${$('seed').value}`,
      'réglages de la méthode : ' + JSON.stringify(cfg));
    if (method === 'front') { cfg.growth = cfg.growth === 'depuis le centre' ? 'centre' : 'bas'; if (!(cfg.maxN > 0)) cfg.maxN = 400000; }
    const om = $('orientMode').value;
    cfg.randomOrient = om === 'iso' ? true : om === 'fixed' ? false : { mode: om, axis: $('orientAxis').value, disp: num('orientDisp') || 0 };
    if (isVor(method) && cfg.gradient) {
      if (cfg.weighted) throw new Error('Choisissez soit Laguerre (granulométrie), soit le gradient de taille');
      cfg.sizePoints = readSizePoints(); if (!cfg.sizePoints.length) throw new Error('Champ de taille vide : insérez un exemple ou écrivez des consignes');
    }
    progress(0.02, 'Construction des formes…'); await paint();
    let shapes = isVor(method) ? [] : buildShapes(rng);
    progress(0.05, 'Tirage de la granulométrie…'); await paint();
    let radii = null;
    const absolute = !isVor(method) && shapes.length && shapes.every(sh => sh.absolute);
    if (absolute) { // shapes of absolute size (aggregates): homothety 1, the quantity sets the number of grains
      const q = num('qVal'), Vm = shapes.reduce((a, sh) => a + sh.volume, 0) / shapes.length;
      const N = $('qMode').value === 'count' ? Math.round(q) : Math.round(q * domainVolume(domain) / Vm);
      if (!(N > 0)) throw new Error('Population vide');
      if (N > 400000) throw new Error(`${N} agrégats demandés : limitez-vous à 400 000 dans le navigateur`);
      radii = new Float64Array(N).fill(1);
    } else if (!isVor(method) || cfg.weighted) {
      const sampler = makeSizeSampler(readDist(), rng);
      const q = num('qVal');
      const target = isVor(method) ? { mode: 'count', n: Math.round(cfg.n) }
        : $('qMode').value === 'count' ? { mode: 'count', n: Math.round(q) } : { mode: 'fraction', volume: q * domainVolume(domain), maxN: 2e6 };
      radii = buildPopulation(sampler, target);
      if (radii.length > 400000) throw new Error(`${radii.length} grains demandés : limitez-vous à 400 000 dans le navigateur`);
      if (!radii.length) throw new Error('Population vide');
    }
    log('i', `${shapes.length ? shapes.length + ' forme(s) construite(s)' : 'cellules (formes calculées par la méthode)'}${radii ? ` · ${radii.length.toLocaleString('fr-FR')} grains tirés` : ''}`);
    if (radii && radii.length > 100000) log('w', `${radii.length.toLocaleString('fr-FR')} grains : le calcul peut être long (et la mémoire limitée sur téléphone).`);
    progress(0.08, METHODS[method].label + '…'); await paint();
    const res = await METHODS[method].fn(cfg, { domain, periodic, rng, shapes, radii }, genProgress);
    if (control.cancel) throw new Error('Génération annulée');
    sample = explodeAggregates({ ...res, domain, periodic, shapes: res.shapes || shapes }); sampleCfg = cfgAtRun;
    if (!sample.n) throw new Error('Aucun grain placé : vérifiez la taille des grains par rapport au domaine');
    const dtGen = performance.now() - t0;
    progress(0.93, 'Affichage 3D…'); await new Promise(r => setTimeout(r, 0));
    try {
      const v = await ensureViewer(); v.colorMode = $('colorMode').value; v.show(sample, { dark: dark() }); refreshWalls(); applyCut(); legend();
      $('empty').hidden = true; $('vtools').hidden = false; $('ginfo').hidden = true;
    } catch (e) { // the 3D view is optional: files and figures are still produced
      console.warn(e); $('empty').hidden = false; log('w', 'Vue 3D indisponible : ' + (e && e.message || e), errDetail(e));
      $('empty').innerHTML = '<span>Vue 3D indisponible (WebGL ou three.js non chargé). L’échantillon est généré et exportable.</span>';
    }
    $('kT').textContent = dtGen < 1000 ? dtGen.toFixed(0) + ' ms' : (dtGen / 1000).toFixed(2) + ' s';
    $('info').textContent = infoText(sample.info);
    log('i', `Terminé en ${$('kT').textContent} : ${sample.n.toLocaleString('fr-FR')} grains. ${infoText(sample.info)}`);
    if (radii && sample.n < 0.98 * radii.length && !sample.cluster) log('w', `${(radii.length - sample.n).toLocaleString('fr-FR')} grains sur ${radii.length.toLocaleString('fr-FR')} n’ont pas pu être placés (domaine plein ou compacité demandée trop forte pour la méthode).`);
    progress(0.97, 'Écriture des fichiers Rockable et exaDEM…'); await new Promise(r => setTimeout(r, 0));
    updateOutputs();
    progress(1, 'Terminé');
  } catch (err) {
    if (control.cancel) { progress(0, 'Génération annulée'); $('info').textContent = 'Génération annulée : l’échantillon précédent est conservé.'; log('w', 'Génération annulée'); }
    else {
      console.error(err); const m = (err && err.message || String(err)) + errHint(err && err.message || '');
      log('e', m, errDetail(err)); progress(0, 'Échec : voir le Journal');
      $('empty').hidden = false; $('empty').innerHTML = `<span class="err">${esc(m)}</span> <button type="button" class="linkbtn" id="seeLog">Voir le journal</button>`; $('seeLog').onclick = showLog; showLog();
    }
  } finally {
    setTimeout(() => { if (!$('run').disabled) { $('progress').classList.remove('on'); $('progStatus').hidden = true; } }, Math.max(1500, 2500 - (performance.now() - progT0))); $('run').disabled = false; $('run').textContent = 'Générer l’échantillon';
  }
};
function infoText(info) {
  if (!info) return '';
  const L = { placed: 'placés', rejected: 'rejetés', sites: 'sites du réseau', requested: 'demandés', iterations: 'itérations', residualOverlap: 'recouvrement résiduel', shrunkGrains: 'grains réduits pour supprimer le recouvrement', minShrink: 'réduction max', height: 'hauteur du lit', cells: 'cellules', gradient: 'gradient de taille', gluedFaces: 'faces collées', lostFaces: 'faces trop petites pour le rayon (non collées)', lloyd: 'itérations de Lloyd', laguerre: 'Laguerre', lattice: 'réseau', front: 'front', volumeError: 'écart moyen des volumes à la cible', layers: 'couches', layerThickness: 'épaisseur de couche', populations: 'populations', seeds: 'germes', aggregates: 'agrégats', primaries: 'particules primaires (grains collés)' };
  return Object.entries(info).map(([k, v]) => `${L[k] || k} : ${typeof v === 'number' ? f4(v) : v === true ? 'oui' : v === false ? 'non' : v}`).join(' · ');
}

// ---------- outputs (re-run when material/export options change, no regeneration) ----------
function updateOutputs() {
  if (!sample) return;
  visibility(); $('expHint').textContent = 'fichiers prêts à lancer';
  const mat = readMat(), bc = readWalls();
  try {
    current.rock = exportRockable(sample, mat, bc);
    current.exa = exportExaDEM(sample, mat, bc, { forcePolyhedra: $('exaPoly').checked, classes: Math.round(num('exaClasses')) });
  } catch (err) { $('warns').innerHTML = `<p class="warn">${esc(err.message)}</p>`; log('e', 'Export : ' + err.message, errDetail(err)); showLog(); return; }
  for (const w of [...new Set([...(current.rock.warnings || []), ...(current.exa.warnings || [])])]) if (!journal.some(j => j.msg === w)) log('w', w);
  const P = current.rock.params, st = P.st, E = current.exa.params;
  $('kN').textContent = st.n.toLocaleString('fr-FR');
  $('kPhi').textContent = (100 * st.phi).toFixed(1) + ' %';
  $('kR').textContent = `${f4(st.reqMin)} – ${f4(st.reqMax)}`;
  $('kDt').textContent = f4(P.dt);
  // editable rows: [label, key, value, target]; read-only rows: [label, null, text]
  const A = P.auto, EA = E.auto;
  const rows = [
    ['Masse volumique', '@density', num('density')], ['Gravité g (0 = sans gravité)', '@g', $('gravity').checked ? num('g') : 0], ['μ grain-grain', '@mu', num('mu')], ['μ grain-paroi', '@muWall', num('muWall')], ['en (restitution)', '@en', num('en')],
    ['kn', 'kn', P.kn, A.kn], ['kt', 'kt', P.kt, A.kt], ['Durée de contact Tc', null, f4(P.Tc)], ['dt', 'dt', P.dt, A.dt],
    ['en² (Rockable)', 'en2', P.en2, A.en2], ['damp_rate (exaDEM)', 'zeta', P.zeta, A.zeta], ['Vitesse caractéristique', null, f4(P.vc)], ['tmax', 'tmax', P.tmax, A.tmax], ['Nombre de pas', null, P.nIter.toLocaleString('fr-FR')],
    ['DVerlet', 'DVerlet', P.DVerlet, A.DVerlet], ['dVerlet', 'dVerlet', P.dVerlet, A.dVerlet], ['interVerlet', 'interVerlet', P.interVerlet, A.interVerlet], ['interConf', 'interConf', P.interConf, A.interConf],
    ['rcut_inc (exaDEM)', 'rcutInc', E.rcutInc, EA.rcutInc], ['cell_size (exaDEM)', 'cell', E.cell, EA.cell], ['grid_dims', null, E.grid.join(' × ')], ['Mode exaDEM', null, current.exa.mode === 'spheres' ? 'sphères' : 'polyèdres'],
  ];
  if (sample.glued && current.rock.bond) { const B = current.rock.bond, BA = B.auto;
    rows.push(['Liaison kn', 'bkn', B.kn, BA.bkn], ['Liaison kt', 'bkt', B.kt, BA.bkt], ['Liaison fn0 (Rockable)', 'bfn0', B.fn0, BA.bfn0], ['Liaison ft0 (Rockable)', 'bft0', B.ft0, BA.bft0],
      ['Liaison g (exaDEM)', 'bg', B.g, BA.bg], ['Seuil de collage', 'eps', B.eps, BA.eps]); }
  const fv = v => { v = +v; const a = Math.abs(v); return a && (a >= 1e5 || a < 1e-3) ? v.toExponential(4).replace(/\.?0+e/, 'e') : (+v.toPrecision(6)).toString(); };
  $('params').innerHTML = '<tbody>' + rows.map(([a, k, v, t]) => k
    ? `<tr><td>${esc(a)}</td><td class="pcell"><input class="pin${k in paramOv ? ' over' : ''}" data-k="${k}" type="number" step="any" value="${fv(v)}">${k[0] === '@' ? '<span class="auto"></span>' : `<span class="auto" data-k="${k}" title="Cible optimisée : cliquer pour l’utiliser">${fv(t)}</span>`}</td></tr>`
    : `<tr><td>${esc(a)}</td><td>${esc(v)}</td></tr>`).join('') + '</tbody>';
  $('params').querySelectorAll('input.pin').forEach(inp => inp.onchange = () => {
    const k = inp.dataset.k, v = inp.value.trim();
    if (k[0] === '@') { // material value: same field as in « Matériau et simulation »
      const id = k.slice(1); if (!(+v >= 0)) { updateOutputs(); return; }
      if (id === 'g') { $('gravity').checked = +v > 0; if (+v > 0) $('g').value = v; } else $(id).value = v;
      updateOutputs(); return;
    }
    if (v === '' || !(+v >= 0)) delete paramOv[k]; else paramOv[k] = +v;
    updateOutputs();
  });
  $('params').querySelectorAll('span.auto').forEach(sp => sp.onclick = () => { delete paramOv[sp.dataset.k]; updateOutputs(); });
  $('paramReset').hidden = !Object.keys(paramOv).length;
  const warns = [...new Set([...current.rock.warnings, ...current.exa.warnings])];
  $('warns').innerHTML = warns.map(w => `<p class="warn">${esc(w)}</p>`).join('');
  $('dlRock').disabled = $('dlExa').disabled = false;
  const tabs = [...Object.keys(current.rock.files).map(f => ['rock', f]), ...Object.keys(current.exa.files).map(f => ['exa', f])];
  $('tabs').innerHTML = tabs.map(([w, f]) => `<button data-w="${w}" data-f="${esc(f)}" aria-pressed="false">${w === 'rock' ? 'Rockable' : 'exaDEM'} · ${esc(f)}</button>`).join('');
  $('tabs').querySelectorAll('button').forEach(b => b.onclick = () => showFile(b.dataset.w, b.dataset.f));
  showFile(previewFile && current[previewFile[0]].files[previewFile[1]] ? previewFile[0] : 'rock', previewFile && current[previewFile[0]].files[previewFile[1]] ? previewFile[1] : 'input.txt');
  drawPSD();
}
function showFile(w, f) {
  previewFile = [w, f];
  const txt = current[w].files[f];
  const lines = txt.split('\n'); const cut = lines.length > 400;
  $('preview').textContent = cut ? lines.slice(0, 400).join('\n') + `\n… (${lines.length - 400} lignes de plus)` : txt;
  $('preview').hidden = false; $('copy').hidden = false; $('dlOne').hidden = false;
  $('tabs').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.w === w && b.dataset.f === f)));
}
['density', 'gravity', 'g', 'knMode', 'kn', 'overlap', 'ktRatio', 'en', 'steps', 'mu', 'muWall', 'pressure', 'tmax', 'bondStrain', 'walls', 'exaPoly', 'exaClasses']
  .forEach(id => $(id).addEventListener('change', updateOutputs));
$('colorMode').onchange = () => { if (viewer && sample) { viewer.colorMode = $('colorMode').value; viewer.show(sample, { resetCamera: false, dark: dark() }); refreshWalls(); applyCut(); legend(); $('ginfo').hidden = true; } };
// ---------- bottom panel: tabs and fold ----------
document.querySelectorAll('.ptabs [data-pane]').forEach(b => b.onclick = () => {
  document.querySelectorAll('.ptabs [data-pane]').forEach(o => { o.setAttribute('aria-selected', o === b); $(o.dataset.pane).hidden = o !== b; });
  if ($('bottom').classList.contains('folded')) $('botToggle').click();
});
$('botToggle').onclick = () => { const f = $('bottom').classList.toggle('folded'); $('botToggle').setAttribute('aria-expanded', !f); $('botToggle').title = f ? 'Déplier le panneau' : 'Replier le panneau pour agrandir la vue 3D'; };
// ---------- 3D view tools ----------
function applyCut() {
  const f = num('cut'), ax = +$('cutAxis').value, flip = $('cutFlip').getAttribute('aria-pressed') === 'true';
  const none = flip ? f <= 0.001 : f >= 0.999;
  $('cutVal').textContent = none ? 'aucune' : `${'xyz'[ax]} ${flip ? '>' : '<'} ${f4(sample && viewer && viewer.box ? viewer.box[ax] * f : f)}`;
  if (viewer) viewer.setCut(f, ax, flip);
}
$('cut').oninput = applyCut; $('cutAxis').onchange = applyCut;
$('cutFlip').onclick = () => { const b = $('cutFlip'), on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', on); $('cut').value = on ? 0 : 1; applyCut(); };
function legend() {
  const r = viewer && viewer.range; if (!r) { $('legend').hidden = true; return; }
  $('legend').hidden = false;
  if (r.mode === 'layer' || r.mode === 'cluster') { $('legTitle').textContent = r.mode === 'layer' ? `Couleur : couche (${r.nCat} couche${r.nCat > 1 ? 's' : ''})` : `Couleur : agrégat (${r.nCat})`; $('legBar').hidden = true; $('legMin').textContent = $('legMax').textContent = ''; return; }
  if (r.mode === 'shape') { $('legTitle').textContent = `Couleur : forme (${r.nShapes} forme${r.nShapes > 1 ? 's' : ''} distincte${r.nShapes > 1 ? 's' : ''})`; $('legBar').hidden = true; $('legMin').textContent = $('legMax').textContent = ''; return; }
  $('legBar').hidden = false;
  $('legTitle').textContent = r.mode === 'height' ? 'Hauteur z du centre' : 'Rayon équivalent';
  $('legMin').textContent = f4(r.vmin); $('legMax').textContent = f4(r.vmax);
}
document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => viewer && viewer.view(b.dataset.view));
const toggle = (id, fn) => { $(id).onclick = () => { const b = $(id), on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', on); fn(on); }; };
toggle('tAxes', on => viewer && viewer.setAxes(on));
toggle('tOutline', on => viewer && viewer.setOutline(on));
$('tPng').onclick = () => { if (!viewer) return; const bin = atob(viewer.snapshot().split(',')[1]), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); save('echantillon.png', new Blob([u], { type: 'image/png' })); };
$('tFull').onclick = () => { const v = $('view'); if (document.fullscreenElement) document.exitFullscreen(); else if (v.requestFullscreen) v.requestFullscreen(); };
document.addEventListener('fullscreenchange', () => { $('tFull').textContent = document.fullscreenElement ? 'Quitter le plein écran' : 'Plein écran'; });
// click (without drag) on a grain: show its data
let down = null;
$('view').addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
$('view').addEventListener('pointerup', e => {
  if (!down || !viewer || !sample || e.target.tagName !== 'CANVAS') return;
  if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
  const g = viewer.pick(e.clientX, e.clientY); viewer.mark(g);
  const el = $('ginfo'); el.hidden = !g; if (!g) return;
  el.innerHTML = `<b>Grain n° ${g.i + 1}</b><br>Centre : ${g.pos.map(f4).join(', ')}<br>Rayon équivalent : ${f4(g.req)}<br>Forme : ${esc(g.shape)}`;
});
// keyboard: 0-3 views, F fullscreen, Ctrl+Entrée generate
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); if (!$('run').disabled) $('run').click(); return; }
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey || !viewer) return;
  const v = { 0: 'iso', 1: 'x', 2: 'y', 3: 'z' }[e.key]; if (v) viewer.view(v);
  else if (e.key === 'f' || e.key === 'F') $('tFull').click();
  else if (e.key === 'Escape') { viewer.mark(null); $('ginfo').hidden = true; }
});
function readWalls() { return { walls: $('walls').value, list: [...document.querySelectorAll('.wallChk')].filter(c => c.checked).map(c => c.value) }; }
function refreshWalls() {
  $('wallBox').hidden = $('walls').value !== 'custom';
  if (viewer) viewer.setWalls(wallSet(readWalls(), $('domType') && $('domType').value === 'box' ? ['px', 'py', 'pz'].map(id => $(id).checked) : undefined), sample ? sample.domain : null);
}
$('walls').addEventListener('change', refreshWalls);
document.querySelectorAll('.wallChk').forEach(c => c.addEventListener('change', () => { refreshWalls(); updateOutputs(); }));
['px', 'py', 'pz'].forEach(id => $(id).addEventListener('change', refreshWalls));

// ---------- downloads ----------
let dlApi;
async function save(filename, blob) {
  if (dlApi === undefined) { try { dlApi = window.claude && window.claude.use ? await Promise.race([window.claude.use('downloads'), new Promise(r => setTimeout(() => r(null), 1500))]) : null; } catch { dlApi = null; } }
  if (dlApi) { try { await dlApi.save({ filename, data: blob }); return; } catch (e) { console.warn(e); } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
// each export carries the configuration that produced it, to replay it later
const withCfg = files => ({ ...files, 'grainforge_config.json': JSON.stringify(sampleCfg || collectConfig(), null, 1) });
$('dlRock').onclick = () => save('rockable_sample.zip', makeZip(withCfg(current.rock.files)));
$('dlExa').onclick = () => save('exadem_sample.zip', makeZip(withCfg(current.exa.files)));

// ---------- save / load a configuration ----------
let sampleCfg = null; // configuration used for the current sample
function collectConfig() {
  const values = {};
  document.querySelectorAll('aside input[id], aside select[id], aside textarea[id], #exaPoly, #exaClasses').forEach(el => {
    if (el.type === 'file' || el.id === 'methodSearch') return; values[el.id] = el.type === 'checkbox' ? el.checked : el.value;
  });
  return { app: 'GrainForge', version: 1, saved: new Date().toISOString(), values,
    walls: [...document.querySelectorAll('.wallChk')].filter(c => c.checked).map(c => c.value),
    paramOv: { ...paramOv }, domMesh: $('domType').value === 'mesh' ? domMesh : null, importedMesh: /import|mix/.test($('shape').value) ? importedMesh : null, importedMeshes: /import|mix/.test($('shape').value) ? importedMeshes : null };
}
function applyConfig(c) {
  if (!c || !c.values) throw new Error('ce fichier n’est pas une configuration GrainForge');
  const v = c.values, set = id => { const el = $(id); if (!el || !(id in v)) return; if (el.type === 'checkbox') el.checked = !!v[id]; else el.value = v[id]; };
  if (v.method && !METHODS[v.method]) throw new Error(`méthode « ${v.method} » inconnue`);
  $('methodSearch').value = ''; fillMethods();
  if ('randOrient' in v && !('orientMode' in v)) v.orientMode = v.randOrient ? 'iso' : 'fixed'; // older configurations
  ['domType', 'method', 'dist', 'shape'].forEach(set);
  refreshForms();            // rebuilds the method / distribution / shape parameter fields
  Object.keys(v).forEach(set);
  if (c.walls) document.querySelectorAll('.wallChk').forEach(ch => ch.checked = c.walls.includes(ch.value));
  for (const k of Object.keys(paramOv)) delete paramOv[k]; Object.assign(paramOv, c.paramOv || {});
  if (c.domMesh) { domMesh = c.domMesh; domShps = null; $('domShpLab').hidden = true; try { describeDom(); } catch (e) { } }
  if (c.importedMesh) { importedMesh = c.importedMesh; importedMeshes = c.importedMeshes || [importedMesh]; describeImport(); refreshShape(); }
  refreshGrad(); refreshWalls(); summaries(); estimateGrad(); updateOutputs();
}
$('cfgSave').onclick = () => {
  const c = collectConfig(), name = `grainforge_${$('method').value}_${new Date().toISOString().slice(0, 10)}.json`;
  save(name, new Blob([JSON.stringify(c, null, 1)], { type: 'application/json' }));
};
$('cfgLoad').onclick = () => $('cfgFile').click();
$('cfgFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return; const el = $('cfgInfo'); el.hidden = false;
  try { applyConfig(JSON.parse(await f.text())); el.className = 'hint'; el.textContent = `Configuration « ${f.name} » chargée. Lancez « Générer » pour rejouer l’échantillon (même graine, même résultat).`; }
  catch (err) { el.className = 'hint warn'; el.textContent = 'Chargement impossible : ' + err.message; }
  e.target.value = '';
};
$('dlOne').onclick = () => { const [w, f] = previewFile; save(f, new Blob([current[w].files[f]], { type: 'text/plain' })); };
$('copy').onclick = async () => { const [w, f] = previewFile; try { await navigator.clipboard.writeText(current[w].files[f]); $('copy').textContent = 'Copié'; } catch { $('copy').textContent = 'Copie refusée'; } setTimeout(() => $('copy').textContent = 'Copier ce fichier', 1500); };

// ---------- PSD chart ----------
const psdSvg = $('psdChart');
function drawPSD() {
  if (!sample) return;
  const W = psdSvg.clientWidth, H = psdSvg.clientHeight; if (!W || !H) return;
  const n = sample.n, items = new Array(n);
  for (let i = 0; i < n; i++) { const v = sample.shapes[sample.s[i]].volume * sample.h[i] ** 3; items[i] = [2 * Math.cbrt(v / (4 / 3 * Math.PI)), v]; }
  items.sort((a, b) => a[0] - b[0]);
  const tot = items.reduce((s, a) => s + a[1], 0);
  const dmin = items[0][0], dmax = items[n - 1][0];
  const logx = dmax / dmin > 3;
  const lo = logx ? Math.log10(dmin) : dmin * 0.95, hi = logx ? Math.log10(dmax) : dmax * 1.05;
  const pad = { l: 40, r: 10, t: 10, b: 26 };
  const X = d => pad.l + ((logx ? Math.log10(d) : d) - lo) / ((hi - lo) || 1) * (W - pad.l - pad.r);
  const Y = p => H - pad.b - p / 100 * (H - pad.t - pad.b);
  let acc = 0, path = `M${X(dmin).toFixed(1)},${Y(0).toFixed(1)}`;
  const step = Math.max(1, Math.floor(n / 600));
  for (let i = 0; i < n; i++) { acc += items[i][1]; if (i % step === 0 || i === n - 1) path += `L${X(items[i][0]).toFixed(1)},${Y(100 * acc / tot).toFixed(1)}`; }
  const ink = getComputedStyle(document.body).color;
  const grid = [0, 50, 100].map(p => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${Y(p)}" y2="${Y(p)}" stroke="currentColor" stroke-opacity=".15"/><text x="${pad.l - 6}" y="${Y(p) + 4}" text-anchor="end" font-size="11" fill="currentColor" fill-opacity=".7">${p} %</text>`).join('');
  const ticks = [dmin, Math.sqrt(dmin * dmax), dmax].map(d => `<text x="${X(d)}" y="${H - 8}" text-anchor="middle" font-size="11" fill="currentColor" fill-opacity=".7">${f4(d)}</text>`).join('');
  psdSvg.innerHTML = `${grid}${W > 260 ? ticks : ''}<path d="${path}" fill="none" stroke="#e8251a" stroke-width="2"/><text x="${W - pad.r}" y="${H - 8}" text-anchor="end" font-size="11" fill="currentColor" fill-opacity=".5">${W > 260 ? '' : 'd'}</text>`;
  psdSvg.style.color = ink;
}
const psdRO = new ResizeObserver(drawPSD); psdRO.observe(psdSvg);

refreshForms();
// open mid-use: generate a first sample right away
$('run').click();
$('secDomain').addEventListener('input', () => estimateGrad()); $('secDomain').addEventListener('change', () => estimateGrad());

$('paramReset').onclick = () => { for (const k of Object.keys(paramOv)) delete paramOv[k]; updateOutputs(); };
window.GrainForge = { get viewer() { return viewer; }, get sample() { return sample; } }; // console access for debugging
