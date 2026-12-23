'use strict';
// T-6 genome factory with optional ablations of the hand-authored pieces.
// flags off (all ablation keys false/absent) must be bit-identical to createBugACGenome(SA, T6_CFG, spec).
const fs = require('fs'), path = require('path');
const BR = fs.existsSync(path.join(__dirname, 'antigravity')) ? path.join(__dirname, 'antigravity') : path.join(__dirname, 'tree', 'tools', 'hybrid3', 'antigravity');
function loadCreate(BR) {
  const rsrc = fs.readFileSync(path.join(BR, 'run_glia_top_performers.js'), 'utf8');
  return new Function(rsrc.slice(rsrc.indexOf('function createBugACGenome'), rsrc.indexOf('function runBugLifetime')) + '\nreturn createBugACGenome;')();
}
const createBugACGenome = loadCreate(BR);
const T6_CFG = {
  uniformTile: 2, oppAct: 1, oppD2: 0.50, oppSurround: 1, oppSurroundW: 1.6,
  outHomeo: 0.005, outHomeoRate: 0.35, actNoise: 0.2, actNoiseTau: 10,
  pThr: 5, normE: 60, normI: 90, wIn: 28, wHid: 6,
  rpeMode: 0, rpeGamma: 0.95, rpeLambda: 0, rpeLr: 0.3, rpeGain: 1.0, rpeEps: 1.0, rpeVFloor: 1,
  lr: 0.04, tauElig: 60, aMinus: 0.3, preNorm: 56, wAnchor: 0.006,
  glia: 3, gliaDiff: 0.60, gliaConsol: 8, gliaArouse: 50, gliaFlow: 0.15,
  gliaCorr: 0.10, gliaCallosal: 0.75, gliaShuffle: 0,
  tauMod: 2, gFood: 1.0, gPoison: 1.0, gWall: 0.0,
};
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// Rebuild the morphogen gene table (Wg) and fate readout (R) with random band positions and random fate profiles.
// Same skeleton as createBugACGenome: 5 anterior-stripe genes + a timer gene, then band()/r()/rb() into the 46 fate outputs.
// Designed numeric values are replaced; the table shape is kept so this is "random zones of the same complexity".
function applyRandomZones(SA, genome, rng, spec) {
  const H = SA.CH_H, NIN = SA.CH_NIN, NO = SA.CH_NO, CO = SA.CO;
  const TIME = SA.CH_NCHEM + H, BIAS = TIME + 1;
  const lam = genome.lam, GS = 48, h = 2 / GS, ant = y => Math.exp(-(1 - y) / lam[1]);
  const Wg = new Array(H * NIN).fill(0), R = new Array(NO * (H + 1)).fill(0);
  const wg = (gene, col, v) => { Wg[gene * NIN + col] = v; };
  const r = (out, gene, v) => { R[out * (H + 1) + gene] = v; };
  const rb = (out, v) => { R[out * (H + 1) + H] = v; };
  const addb = (out, v) => { R[out * (H + 1) + H] += v; };
  const SG = [0, 1, 2, 4, 5];
  const bands = [0, 1, 2, 3, 4].map(() => -0.85 + 1.55 * rng()).sort((a, b) => b - a);
  bands.forEach((y, k) => { const gain = 3 / (ant(y) * (h / 2) / lam[1]); wg(SG[k], 1, gain); wg(SG[k], BIAS, -gain * ant(y)); });
  const tOn = 0.02 + 0.40 * rng();
  wg(6, TIME, -40); wg(6, BIAS, 40 * tOn);
  const LEVELS = [-10, -5, 0, 5, 10];
  const pick = () => LEVELS[(rng() * LEVELS.length) | 0];
  const band = (out) => {
    const f = [pick(), pick(), pick(), pick(), pick(), pick()];
    let b = f[5];
    for (let k = 0; k < 5; k++) { const d = (f[k] - f[k + 1]) / 2; r(out, SG[k], d); b += d; }
    rb(out, b);
  };
  for (let o = 0; o < NO; o++) rb(o, -5);
  for (let k = 0; k < 7; k++) rb(k < 6 ? CO.G + k : CO.G6, 0);
  r(CO.DIV, 6, pick()); rb(CO.DIV, 0);
  band(CO.DIE); band(CO.AXON); r(CO.AXON, 6, pick()); addb(CO.AXON, pick());
  band(CO.INH); band(CO.THR); band(CO.TOPO); band(CO.PLAST); band(CO.RECV);
  band(CO.BIF); band(CO.XSYN); band(CO.PROJ); band(CO.BRANCH); band(CO.EM5);
  const outTags = Array.from(new Set((spec && spec.outputs || []).map(o => o.tag).filter(t => t >= 0 && t < 8))), intTag = 7;
  band(CO.T + 1); band(CO.T + intTag); band(CO.S + intTag);
  for (const ot of outTags) band(CO.S + ot);
  band(CO.G + 5); band(CO.G + 1); band(CO.G + 3);
  genome.Wg = Wg; genome.R = R; genome._randBands = bands; genome._randTOn = tOn;
  return genome;
}


function applyRandomBandY(SA, genome, rng) {
  const H = SA.CH_H, NIN = SA.CH_NIN, TIME = SA.CH_NCHEM + H, BIAS = TIME + 1;
  const lam = genome.lam, GS = 48, h = 2 / GS, ant = y => Math.exp(-(1 - y) / lam[1]);
  const SG = [0, 1, 2, 4, 5];
  const Wg = genome.Wg.slice();
  for (const gene of SG) { Wg[gene * NIN + 1] = 0; Wg[gene * NIN + BIAS] = 0; }
  const bands = [0, 1, 2, 3, 4].map(() => -0.85 + 1.55 * rng()).sort((a, b) => b - a);
  bands.forEach((y, k) => { const gain = 3 / (ant(y) * (h / 2) / lam[1]); Wg[SG[k] * NIN + 1] = gain; Wg[SG[k] * NIN + BIAS] = -gain * ant(y); });
  genome.Wg = Wg; genome._randBands = bands;
  return genome;
}

const ECON_KEYS = ['econObs', 'econPay', 'econBankrupt', 'econRebirth', 'econEnergy', 'econCredit', 'econTypes', 'econTypeH', 'econTypeBS', 'econTypeBH', 'econTypeF', 'econTime', 'econTimeD', 'econTimeP', 'econElig', 'curioAvoid', 'goDecay', 'rewireObs', 'rewireSilent', 'rewireGrow', 'rewireRad', 'rewireFrac', 'rewireSame', 'rewireSheet', 'rewireGhost', 'rewireNoLife', 'rewireKeep', 'liveDrive', 'liveRate', 'liveGain', 'liveUp', 'liveThr', 'rewirePrune', 'driveScale', 'rewireCorr', 'liveRateCap', 'rewireCorrMod', 'rewireModLen', 'rewireModShuf', 'preNormOff', 'ldNoSide', 'inCap', 'aMinus'];
function bodyParams(opt = {}) {
  const mode = opt.bodyPlan || 0;
  if (mode === 0) return null;
  if (mode === 1) return 'omni_tripod';
  if (mode === 2) return 'inertial_jet';
  throw new RangeError('bodyPlan must be 0, 1 or 2');
}
function makeGenome(SA, spec, opt) {
  opt = opt || {};
  const g = createBugACGenome(SA, T6_CFG, spec);
  // designed seeds captured before any ablation
  const designedSeeds = g.seeds.map(p => p.slice());
  if (opt.randZones || opt.randFates) {
    const rng = mulberry32((opt.zoneSeed != null ? opt.zoneSeed : 0xA11C0DE) >>> 0);
    applyRandomZones(SA, g, rng, spec);
    if (opt.randFates && !opt.randZones) {
      // designed stripe Y, random fate table: restore designed Wg after random R
      const d = createBugACGenome(SA, T6_CFG, spec);
      g.Wg = d.Wg; g._randBands = [0.65, 0.35, -0.22, -0.40, -0.58];
    }
  }
  if (opt.randBandY) {
    const rng = mulberry32((opt.zoneSeed != null ? opt.zoneSeed : 0xA11C0DE) >>> 0);
    applyRandomBandY(SA, g, rng);
  }
  if (opt.randSeeds) {
    const rng = mulberry32((opt.seedSeed != null ? opt.seedSeed : 0x5EEDCE11) >>> 0);
    const n = designedSeeds.length;
    g.seeds = Array.from({ length: n }, () => [-0.92 + 1.84 * rng(), -0.70 + 1.40 * rng()]);
  }
  if (opt.noGng) { g.pl.oppAct = 0; g.pl.oppD2 = 0; }
  if (opt.noSurr) { g.sc.oppSurround = 0; g.sc.oppSurroundW = 0; }
  if (opt.noTile) { g.sc.uniformTile = 0; }
  if (opt.latInh) { g.sc.oppSurround = 0; g.sc.oppSurroundW = 0; g.pl.latInh = opt.latInh; if (opt.latInhW) g.pl.latInhW = opt.latInhW; }
  if (opt.trophComp) { g.sc.oppSurround = 0; g.sc.oppSurroundW = 0; g.pl.trophComp = opt.trophComp; }
  if (opt.antiCorr) { g.pl.oppAct = 0; g.pl.oppD2 = 0; g.pl.antiCorr = opt.antiCorr; }
  if (opt.csGrow) { g.sc.oppSurround = 0; g.sc.oppSurroundW = 0; g.sc.csGrow = opt.csGrow; g.sc.csGrowW = opt.csGrowW || 1.6; }
  if (opt.alignMap) { g.sc.alignMap = opt.alignMap; if (opt.alignMapW) g.sc.alignMapW = opt.alignMapW; }
  if (opt.fluxGrow) {
    // Replaces stripes, fate table, and start rows at growth time. uniformTile and
    // designed Go/NoGo/surround (oppAct, oppD2, oppSurround) stay as they are.
    g.sc.fluxGrow = opt.fluxGrow;
    if (opt.fluxMu) g.sc.fluxMu = opt.fluxMu;
    if (opt.fluxFloor != null) g.sc.fluxFloor = opt.fluxFloor;
    if (opt.fluxTicks) g.sc.fluxTicks = opt.fluxTicks;
    if (opt.fluxLamina) g.sc.fluxLamina = opt.fluxLamina;
    if (opt.fluxCross) g.sc.fluxCross = opt.fluxCross;
    if (opt.fluxTonic != null) g.sc.fluxTonic = opt.fluxTonic;
    if (opt.fluxScaffold) g.sc.fluxScaffold = opt.fluxScaffold;
    if (opt.fluxFrag) g.sc.fluxFrag = opt.fluxFrag;
    if (opt.fluxMid) g.sc.fluxMid = opt.fluxMid;
    if (opt.fluxSettle) g.sc.fluxSettle = opt.fluxSettle;
    if (opt.fluxSwitch) g.sc.fluxSwitch = opt.fluxSwitch;
    if (opt.fluxTroph5) g.sc.fluxTroph5 = opt.fluxTroph5;
    if (opt.fluxMig6) g.sc.fluxMig6 = opt.fluxMig6;
    if (opt.fluxValence) g.sc.fluxValence = opt.fluxValence;
    if (opt.fluxAnti) g.sc.fluxAnti = opt.fluxAnti;
    if (opt.fluxMesh) g.sc.fluxMesh = opt.fluxMesh;
    if (opt.fluxMeshK) g.sc.fluxMeshK = opt.fluxMeshK;
    if (opt.fluxMeshInh) g.sc.fluxMeshInh = opt.fluxMeshInh;
    if (opt.fluxReach) g.sc.fluxReach = opt.fluxReach;
    if (opt.fluxEcon) g.sc.fluxEcon = opt.fluxEcon;
    if (opt.sideReach) g.sc.sideReach = opt.sideReach;
    if (opt.fluxComp) g.sc.fluxComp = opt.fluxComp;
    if (opt.fluxDiv) g.sc.fluxDiv = opt.fluxDiv;
    if (opt.fluxDivSplit) g.sc.fluxDivSplit = opt.fluxDivSplit;
    if (opt.fluxDend) g.sc.fluxDend = opt.fluxDend;
    if (opt.fluxExcl) g.sc.fluxExcl = opt.fluxExcl;
  }
  if (opt.lr != null) g.pl.lr = opt.lr;
  if (opt.oppD2 != null) g.pl.oppD2 = opt.oppD2;
  if (opt.fluxMeshStrength) { /* alias handled via fluxMesh */ }
  if (opt.synBudget) g.pl.synBudget = opt.synBudget;
  if (opt.synBudgetRel) g.pl.synBudgetRel = opt.synBudgetRel;
  if (opt.synHet) g.pl.synHet = opt.synHet;
  if (opt.lrFan) g.pl.lrFan = opt.lrFan;
  if (opt.eligNorm) g.pl.eligNorm = opt.eligNorm;
  if (opt.rateHomeo) { g.pl.rateHomeo = opt.rateHomeo; if (opt.rateHomeoT) g.pl.rateHomeoT = opt.rateHomeoT; }
  if (opt.sideReach && !opt.fluxGrow) g.sc.sideReach = opt.sideReach;
  if (opt.growInhRelay > 0) g.sc.devInhRelay = 1;
  if (opt.devTension > 0) g.sc.devTension = 1;
  if (opt.devDendCapture > 0) g.sc.devDendCapture = 1;
  // Phase O brain economy (runtime rules in net.js; absent/0 = off, bit-identical)
  for (const k of ECON_KEYS) if (opt[k]) g.pl[k] = opt[k];
  // econElig (Phase O, absent = off): eligibility / credit trace length in TICKS (tauElig is per substep). Also used by the oppD2 NoGo trace.
  if (opt.econElig) g.pl.tauElig = opt.econElig * ((SA.params && SA.params.substeps) || 4);
  g._designedSeeds = designedSeeds;
  g._ablate = { randZones: !!opt.randZones, randFates: !!opt.randFates, randBandY: !!opt.randBandY, randSeeds: !!opt.randSeeds, noGng: !!opt.noGng, noSurr: !!opt.noSurr, noTile: !!opt.noTile, latInh: opt.latInh || 0, trophComp: opt.trophComp || 0, antiCorr: opt.antiCorr || 0, fluxGrow: opt.fluxGrow || 0, fluxMu: opt.fluxMu || 0, fluxFloor: opt.fluxFloor || 0, fluxLamina: opt.fluxLamina || 0, fluxCross: opt.fluxCross || 0, fluxScaffold: opt.fluxScaffold || 0, fluxFrag: opt.fluxFrag || 0, fluxMid: opt.fluxMid || 0, fluxSettle: opt.fluxSettle || 0, fluxSwitch: opt.fluxSwitch || 0, fluxTroph5: opt.fluxTroph5 || 0, fluxMig6: opt.fluxMig6 || 0, fluxValence: opt.fluxValence || 0, fluxAnti: opt.fluxAnti || 0, fluxMesh: opt.fluxMesh || 0, fluxMeshK: opt.fluxMeshK || 0, fluxMeshInh: opt.fluxMeshInh || 0, fluxReach: opt.fluxReach || 0, fluxEcon: opt.fluxEcon || 0, sideReach: opt.sideReach || 0, synBudget: opt.synBudget || 0, synBudgetRel: opt.synBudgetRel || 0, synHet: opt.synHet || 0, rateHomeo: opt.rateHomeo || 0, rateHomeoT: opt.rateHomeoT || 0, fluxComp: opt.fluxComp || 0, fluxDiv: opt.fluxDiv || 0, lrFan: opt.lrFan || 0, eligNorm: opt.eligNorm || 0 };
  for (const k of ECON_KEYS) if (opt[k]) g._ablate[k] = opt[k];
  return g;
}

const ARMS = {
  t6_full:     {},
  all_off:     { randFates: 1, randBandY: 1, randSeeds: 1, noGng: 1, noSurr: 1, noTile: 1 },
  rand_fates:  { randFates: 1 },          // designed Y + seeds; random fate meanings
  rand_band_y: { randBandY: 1 },          // designed fates + seeds; random stripe Y
  rand_seeds:  { randSeeds: 1 },
  no_gng:      { noGng: 1 },
  no_surr:     { noSurr: 1 },
  no_tile:     { noTile: 1 },
  // Phase 2: each general rule is tested in isolation on the rest of the designed T-6 body.
  // Designed surround / Go-NoGo is off when its replacement is on.
  latinh_weak:    { noSurr: 1, latInh: 0.5 },
  latinh_strong:  { noSurr: 1, latInh: 8 },
  troph_weak:     { noSurr: 1, trophComp: 0.02 },
  troph_strong:   { noSurr: 1, trophComp: 0.25 },
  anticorr_weak:  { noGng: 1, antiCorr: 0.5 },
  anticorr_strong:{ noGng: 1, antiCorr: 8 },
  // Diagnosis-driven fixes (missing ingredient, not a strength bisect):
  // csGrow: growth-time centre-surround kernel on hidden→action weights (width 1.6, same as designed).
  // antiCorr fix uses the same flag; 0.15 vs 2.0 are strength extremes of the repaired rule.
  cs_weak:            { noSurr: 1, csGrow: 0.5, csGrowW: 1.6 },
  cs_strong:          { noSurr: 1, csGrow: 2.0, csGrowW: 1.6 },
  anticorr_fix_weak:  { noGng: 1, antiCorr: 0.15 },
  anticorr_fix_strong:{ noGng: 1, antiCorr: 2.0 },
  align_weak:         { alignMap: 0.5 },
  align_strong:       { alignMap: 1.5 },
  align_weak_notile:  { noTile: 1, alignMap: 0.5 },
  align_strong_notile:{ noTile: 1, alignMap: 1.5 },
  // Phase B: flux-growth replaces stripes / fate table / start rows. Two presets from Phase A.
  // uniformTile and designed Go/NoGo/surround stay on (tagged designed).
  flux_paths: { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01 },
  flux_adapt: { fluxGrow: 1, fluxMu: 1.2, fluxFloor: 0.03 },
  // Diagnosis-driven general fixes (flags off by default). Tested at a strong on-setting, not a μ bisect.
  // fluxLamina: one anterior sheet cell per designed tiling residue under each source, inside sensor reach.
  // fluxCross: sheet axons attracted to the midline so 3-hop routes can reach the other wheel.
  flux_lamina: { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxLamina: 1 },
  flux_cross:  { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxCross: 1 },
  flux_both:   { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxLamina: 1, fluxCross: 1 },
  // Neurons take part in growth (Travis, 10:30 PM). Short task-agnostic rules.
  // (A) tubes are a glial guidance field; neuroblasts are born on high-D and crawl toward sinks.
  // (B) tubes fragment into neurons that immediately act as current sources/sinks; flow is re-solved.
  flux_scaffold: { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxScaffold: 1 },
  flux_frag:     { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxFrag: 1 },
  // Midline cue + near-sensor lamina, on stamp (the body that actually carries
  // sheet→Go/NoGo synapses). fluxMid=0.57 chosen on grow-seed 7283: 35.9% contra
  // (T-6 40.4%), after the 0.9 extreme overshot to ~91%.
  flux_lamina: { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxLamina: 1 },
  flux_mid:    { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxMid: 0.57 },
  flux_midlam: { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxLamina: 1, fluxMid: 0.57 },
  // General settle-in-reach (no tiling table) + the bisect mid 0.57. Compared
  // against flux_midlam, which still uses designed tiling residues.
  flux_midsettle: { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57 },
  // Phase E: developmental wiring rules on top of settle + mid 0.57. All default-off.
  // Stage 1: Rule 1 delayed post-crossing switch (fluxSwitch=tau), Rule 5 seeking
  // field + dead-end apoptosis (fluxTroph5), Rule 6 field-derived settle belt (fluxMig6).
  flux_switch4:  { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxSwitch: 4 },
  flux_troph5:   { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxTroph5: 1 },
  flux_mig6:     { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1 },
  // Stage 2: Rule 7 valence streams + Rule 3 anti-matching laterality.
  flux_valence:  { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxValence: 1, fluxAnti: 0.5 },
  flux_mesh:     { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, fluxMesh: 0.3 },
  // Phase F: source→sink reach completeness, and sparse/signed mesh.
  flux_reach:    { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxReach: 2 },
  flux_reachmig: { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, fluxReach: 2.5 },
  // Sparse partly-inhibitory mesh (k=2, Rule 2: crossed inh / ipsi exc) on complete-reach body.
  flux_sparse:   { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, fluxReach: 2.5, fluxMesh: 0.3, fluxMeshK: 2, fluxMeshInh: 2 },
  flux_econ_lo:  { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, fluxEcon: 0.3 },
  flux_econ_hi:  { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, fluxEcon: 3 },
  flux_econ_mid: { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxEcon: 1 },
  flux_econ:     { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, fluxReach: 2.5, fluxEcon: 0.3 },
  // Phase H homeostatic flags (applied in bisect / scored arms as needed)
  flux_bud80:    { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, synBudget: 80 },
  flux_bud200:   { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, synBudget: 200 },
  flux_rate:     { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, rateHomeo: 0.5 },
  flux_both:     { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, synBudget: 200, rateHomeo: 0.5 },
  flux_bud:      { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, synBudget: 120 },
  t6_bud:        { synBudget: 120 },
  t6_bud200:     { synBudget: 200 },
  flux_rel3:     { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, synBudgetRel: 3 },
  flux_rel3h:    { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, synBudgetRel: 3, synHet: 1 },
  t6_rel3:       { synBudgetRel: 3 },
  flux_rel4:     { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, synBudgetRel: 4 },
  t6_rel4:       { synBudgetRel: 4 },
  flux_comp1:    { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, synBudgetRel: 4, fluxComp: 1 },
  flux_lr66:     { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, synBudgetRel: 4, lrFan: 66 },
  flux_en1:      { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, synBudgetRel: 4, eligNorm: 1 },
  flux_div66:    { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, synBudgetRel: 4, fluxDiv: 66 },
  flux_div40:    { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, synBudgetRel: 4, fluxDiv: 40 },
  flux_div80:    { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, synBudgetRel: 4, fluxDiv: 80 },
  flux_div100:   { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, synBudgetRel: 4, fluxDiv: 100 },
  flux_div66c:   { fluxGrow: 1, fluxMu: 1.8, fluxFloor: 0.01, fluxSettle: 1, fluxMid: 0.57, fluxMig6: 1, synBudgetRel: 4, fluxDiv: 66, fluxComp: 0.5 },





};
const ZONE_SEED = 91001, SEED_SEED = 91002; // frozen random draws, used for every tune seed


function countDesigned(SA, genome) {
  const H = SA.CH_H, NIN = SA.CH_NIN, NO = SA.CH_NO;
  const nz = (a, eps) => a.reduce((n, v) => n + (Math.abs(v) > (eps || 0) ? 1 : 0), 0);
  const Wg = genome.Wg, R = genome.R;
  return {
    Wg_slots: Wg.length, Wg_nonzero: nz(Wg),
    R_slots: R.length, R_nonzero: nz(R, 1e-12),
    lam: genome.lam.length,
    nSeeds: genome.seeds.length, seed_coords: genome.seeds.length * 2,
    flags: { uniformTile: genome.sc.uniformTile, oppAct: genome.pl.oppAct, oppD2: genome.pl.oppD2, oppSurround: genome.sc.oppSurround, oppSurroundW: genome.sc.oppSurroundW, latInh: genome.pl.latInh || 0, trophComp: genome.pl.trophComp || 0, antiCorr: genome.pl.antiCorr || 0, fluxGrow: genome.sc.fluxGrow || 0, fluxMu: genome.sc.fluxMu || 0, fluxFloor: genome.sc.fluxFloor || 0, fluxLamina: genome.sc.fluxLamina || 0, fluxCross: genome.sc.fluxCross || 0, fluxScaffold: genome.sc.fluxScaffold || 0, fluxFrag: genome.sc.fluxFrag || 0, fluxMid: genome.sc.fluxMid || 0, fluxSettle: genome.sc.fluxSettle || 0, fluxSwitch: genome.sc.fluxSwitch || 0, fluxTroph5: genome.sc.fluxTroph5 || 0, fluxMig6: genome.sc.fluxMig6 || 0, fluxValence: genome.sc.fluxValence || 0, fluxAnti: genome.sc.fluxAnti || 0, fluxMesh: genome.sc.fluxMesh || 0, fluxMeshK: genome.sc.fluxMeshK || 0, fluxMeshInh: genome.sc.fluxMeshInh || 0, fluxReach: genome.sc.fluxReach || 0, fluxEcon: genome.sc.fluxEcon || 0, sideReach: genome.sc.sideReach || 0, synBudget: genome.pl.synBudget || 0, synBudgetRel: genome.pl.synBudgetRel || 0, synHet: genome.pl.synHet || 0, rateHomeo: genome.pl.rateHomeo || 0, rateHomeoT: genome.pl.rateHomeoT || 0, fluxComp: genome.sc.fluxComp || 0, fluxDiv: genome.sc.fluxDiv || 0, lrFan: genome.pl.lrFan || 0, eligNorm: genome.pl.eligNorm || 0 },
    // crude bit budget: float64 for each designed numeric, 1 bit per on/off flag (documented, not a true MDL)
    float64_params: nz(Wg) + nz(R, 1e-12) + genome.lam.length + genome.seeds.length * 2 + 3, // +3 = oppD2, oppSurroundW, and timer/gains already in Wg
    flag_bits: 3, // uniformTile mode, oppAct, oppSurround on/off
  };
}

module.exports = { bodyParams, createBugACGenome, T6_CFG, makeGenome, ARMS, countDesigned, mulberry32, BR, ZONE_SEED, SEED_SEED };
