/* =====================================================================
 * ui/glia_viewer.js: Glia Sub-Network presets, 0-wire WS-9 developmental
 * stigmergy controller, alien-body perturbations, and live telemetry
 * helpers for viewer.html ("Watch a brain Grow").
 * Browser-only UI helper; touches zero core defaults or worker files.
 * ===================================================================== */
(function () {
'use strict';
const SA = window.SpikingArena;
const spread = (n, a, b) => Array.from({ length: n }, (_, i) => n === 1 ? (a + b) / 2 : a + (b - a) * i / (n - 1));

const WS9_CFG = {
  eMat: 24, mStart: 0.15, wCD47: 4.5,
  gliaCallosal: 0.75, gliaFlow: 0.0, gliaSharp: 0.0, gliaCorr: 0.0,
  callosalStig: 0.60, myelinGain: 0.20,
  devGWall: 0.0, keepFrac: 0.25, adultPreNorm: 36, pnnAnchor: 0.004,
};

const GLIA_PRESETS = {
  'glia:stretch': {
    id: 'glia:stretch',
    name: '★ Bug · 4-Stage Stretched Cortex (Attn + ACh + 2-Eye L2s)',
    short: '4-Stage Stretched Cortex',
    desc: 'Stage 1 coarse embryo -> Stage 2 spatial mitosis -> Stage 3 Object-Selective L2a + L2b -> Stage 4 strict AND-gate 2-Eye L2s + Run 49 Threat-Safe Attention (attnWta=1.0) + Run 52 Phasic ACh Switch (achSwitch=1.0).',
    isWs9: false,
    isStretch: true,
    defaultFlip: false,
    planCfg: {
      oppSurround: 1, oppSurroundW: 1.6,
      wAnchor: 0.006, preNorm: 56, lr: 0.04, oppD2: 0.50,
      actNoise: 0.20, outHomeoRate: 0.35,
      glia: 3, gliaDiff: 0.60, gliaConsol: 8, gliaArouse: 50,
      gliaFlow: 0.15, gliaCorr: 0.10, gliaCallosal: 0.75, gliaReset: 0, gliaShuffle: 0,
      attnWta: 1.0, achSwitch: 1.0,
      gWall: 0.0,
    },
  },
  'glia:genome4s': {
    id: 'glia:genome4s',
    name: '★ Bug · 100% Genome-Grown 4S Cortex (Run 44b DNA)',
    short: '100% Genome-Grown 4S DNA',
    desc: 'All 11 cortical laminae (L1, 2-cell reverberatory L2a + L2k brake, strict AND-gate L2s, T7-balanced L3 Go/NoGo) grown natively from ONE cellular DNA (zero intercalation!) and staged by core pl.devStretch=1500.',
    isWs9: false,
    isGenome4S: true,
    defaultFlip: false,
    planCfg: {
      devStretch: 1500, attnWta: 1.0, achSwitch: 1.0,
    },
  },
  'glia:ws9mmp9': {
    id: 'glia:ws9mmp9',
    name: '★ Bug · 0-Wire + MMP-9 Reopening (Run 39)',
    short: '0-Wire + MMP-9 Reopening',
    desc: 'Starts with 0 plastic visual wires, carves a ~23% sparse connectome live via WS-9 stigmergy, and reopens its critical period on mid-life color flips via multi-bite LC-NE MMP-9 (gliaReset=4.0, gliaResetGate=0.85).',
    isWs9: true,
    ws9Cfg: WS9_CFG,
    defaultFlip: true,
    planCfg: {
      oppSurround: 0, oppSurroundW: 0,
      wAnchor: 0.004, preNorm: 36, lr: 0.04, oppD2: 0.50,
      actNoise: 0.35, outHomeoRate: 0.35,
      glia: 3, gliaDiff: 0.60, gliaConsol: 8, gliaArouse: 50,
      gliaFlow: 0.0, gliaCorr: 0.0, gliaCallosal: 0.75, gliaReset: 4.0, gliaResetGate: 0.85, gliaShuffle: 0,
      gWall: 0.0,
    },
  },
  'glia:t6': {
    id: 'glia:t6',
    name: '★ Bug · Glia T-6 (Bilateral Callosal Syncytium)',
    short: 'Glia T-6 (Bilateral Syncytium)',
    desc: '2D laminar astrocyte syncytium with Fick-law valence diffusion, Connexin-43 correlation gating, bilateral callosal mirroring, and Physarum motor energy.',
    isWs9: false,
    defaultFlip: false,
    planCfg: {
      oppSurround: 1, oppSurroundW: 1.6,
      wAnchor: 0.006, preNorm: 56, lr: 0.04, oppD2: 0.50,
      actNoise: 0.20, outHomeoRate: 0.35,
      glia: 3, gliaDiff: 0.60, gliaConsol: 8, gliaArouse: 50,
      gliaFlow: 0.15, gliaCorr: 0.10, gliaCallosal: 0.75, gliaReset: 0, gliaShuffle: 0,
      gWall: 0.0,
    },
  },
  'glia:ws9': {
    id: 'glia:ws9',
    name: '★ Bug · Glia WS-9 (0-Wire Self-Wiring Embryo)',
    short: 'Glia WS-9 (0-Wire Embryo)',
    desc: 'Starts with 0 plastic wires and zero innate prior; carves a ~23% sparse connectome live via 2-trail bilateral callosal stigmergy, CD47 pruning, and adult myelination.',
    isWs9: true,
    ws9Cfg: WS9_CFG,
    defaultFlip: false,
    planCfg: {
      oppSurround: 0, oppSurroundW: 0,
      wAnchor: 0.004, preNorm: 36, lr: 0.04, oppD2: 0.50,
      actNoise: 0.35, outHomeoRate: 0.35,
      glia: 3, gliaDiff: 0.60, gliaConsol: 8, gliaArouse: 50,
      gliaFlow: 0.0, gliaCorr: 0.0, gliaCallosal: 0.75, gliaReset: 0, gliaShuffle: 0,
      gWall: 0.0,
    },
  },
  'glia:mmp9': {
    id: 'glia:mmp9',
    name: '★ Bug · Glia MMP-9 (Multi-Bite LC-NE Reversal)',
    short: 'Glia MMP-9 (Multi-Bite LC-NE)',
    desc: 'T-6 syncytium + Run 41 multi-bite laminar MMP-9 & LC-NE broadcast (gliaReset=4.0, gliaResetGate=0.85): 0% stable loss (+66.0) + clean mid-life flip reversal (+38.3 / R78 +16.1).',
    isWs9: false,
    defaultFlip: true,
    planCfg: {
      oppSurround: 1, oppSurroundW: 1.6,
      wAnchor: 0.006, preNorm: 56, lr: 0.04, oppD2: 0.50,
      actNoise: 0.20, outHomeoRate: 0.35,
      glia: 3, gliaDiff: 0.60, gliaConsol: 8, gliaArouse: 50,
      gliaFlow: 0.15, gliaCorr: 0.10, gliaCallosal: 0.75, gliaReset: 4.0, gliaResetGate: 0.85, gliaShuffle: 0,
      gWall: 0.0,
    },
  },
};

function createGliaBugGenome(cfg, spec) {
  spec = spec || SA.currentEnv().spec;
  const C = Object.assign({
    oppAct: 1, oppD2: 0.50, oppSurround: 0, oppSurroundW: 0,
    outHomeo: 0.005, outHomeoRate: 0.35,
    actNoise: 0.20, actNoiseTau: 10,
    pThr: 5, normE: 60, normI: 90, wIn: 28, wHid: 6,
    rpeMode: 0, rpeGamma: 0.95, rpeLambda: 0, rpeLr: 0.3, rpeGain: 1.0, rpeEps: 1.0, rpeVFloor: 1,
    lr: 0.04, tauElig: 60, aMinus: 0.3, preNorm: 56, wAnchor: 0.006,
    glia: 3, gliaDiff: 0.60, gliaConsol: 8, gliaArouse: 50, gliaFlow: 0.15,
    gliaCorr: 0.10, gliaCallosal: 0.75, gliaReset: 0, gliaResetGate: 0, gliaShuffle: 0,
    tauMod: 2, gFood: 1.0, gPoison: 1.0, gWall: 0.0,
  }, cfg || {});

  const { CH_H, CH_NIN, CH_NO, CO, cellDefaults, defaultPlasticity, defaultChannel, DEMAND_SC } = SA;
  const H = CH_H, Wg = new Array(H * CH_NIN).fill(0), R = new Array(CH_NO * (H + 1)).fill(0);
  const wg = (g, c, v) => { Wg[g * CH_NIN + c] = v; };
  const r = (o, g, v) => { R[o * (H + 1) + g] = v; };
  const rb = (o, v) => { R[o * (H + 1) + H] = v; };
  const addb = (o, v) => { R[o * (H + 1) + H] += v; };

  const GS = 48, h = 2 / GS, lam = [0.5, 0.6, 0.3, 0.6, 0.15, 0.25, 0.3];
  const ant = y => Math.exp(-(1 - y) / lam[1]);
  const TIME = SA.CH_NCHEM + H, BIAS = TIME + 1;
  const bands = [0.65, 0.35, -0.22, -0.40, -0.58], SG = [0, 1, 2, 4, 5];
  bands.forEach((y, k) => { const gain = 3 / (ant(y) * (h / 2) / lam[1]); wg(SG[k], 1, gain); wg(SG[k], BIAS, -gain * ant(y)); });
  wg(6, TIME, -40); wg(6, BIAS, 40 * 0.04);
  const band = (o, f) => { let b = f[5]; for (let k = 0; k < 5; k++) { const d = (f[k] - f[k + 1]) / 2; r(o, SG[k], d); b += d; } rb(o, b); };
  for (let o = 0; o < CH_NO; o++) rb(o, -5);
  for (let k = 0; k < 7; k++) rb(k < 6 ? CO.G + k : CO.G6, 0);

  r(CO.DIV, 6, 5); rb(CO.DIV, 0);
  band(CO.DIE, [10, -10, 10, -10, -10, 10]);
  band(CO.AXON, [-10, 0, -10, 0, 0, -10]); r(CO.AXON, 6, -5); addb(CO.AXON, 5);
  band(CO.INH, [-5, -5, -5, -5, 5, -5]);
  band(CO.THR, [0, 0, 0, C.pThr, C.pThr, 0]);
  band(CO.TOPO, [-5, 5, -5, 5, 5, -5]);
  band(CO.PLAST, [-5, 5, -5, -5, -5, -5]);
  band(CO.RECV, [-5, -5, -5, 5, 5, -5]);
  band(CO.BIF, [-5, 5, -5, -5, -5, -5]);
  band(CO.XSYN, [-5, 5, -5, -5, -5, -5]);
  band(CO.PROJ, [-5, -5, -5, 5, 5, -5]);
  band(CO.BRANCH, [-5, 5, -5, -5, -5, -5]);
  band(CO.EM5, [-5, -5, -5, 3, 3, -5]);

  const outTags = Array.from(new Set(spec.outputs.map(o => o.tag).filter(t => t >= 0 && t < 8)));
  const intTag = 7;
  band(CO.T + 1, [-5, 5, -5, -5, -5, -5]);
  band(CO.T + intTag, [-5, -5, -5, 5, 5, -5]);
  band(CO.S + intTag, [-5, 5, -5, -5, -5, -5]);
  for (const ot of outTags) band(CO.S + ot, [-5, -5, -5, 5, 5, -5]);
  band(CO.G + 5, [0, 5, 0, 0, 0, 0]); band(CO.G + 1, [0, -5, 0, -2, -2, 0]); band(CO.G + 3, [0, 0, 0, 5, 5, 0]);

  const nGrp = Math.max(1, new Set(spec.inputs.map(c => c.group)).size), nRows = Math.min(6, nGrp);
  const xs = Array.from(new Set(spec.inputs.map(c => c.at[0]))).sort((a, b) => a - b);
  const xCols = xs.length >= 3 ? xs : spread(15, -0.92, 0.92);
  const mSeeds = [];
  for (let rIdx = 0; rIdx < nRows; rIdx++) { const y = -1 + (33 + rIdx + 0.5) * h; for (const x of xCols) mSeeds.push([x, y]); }
  const seeds = mSeeds.concat(spread(9, -0.70, 0.70).map(x => [x, -0.31])).concat(spread(9, -0.70, 0.70).map(x => [x, -0.49]));

  const sc = Object.assign(cellDefaults(), DEMAND_SC, {
    grid: GS, pDiv: 0.0, maxCells: Math.max(140, seeds.length + 30),
    eyeReach: 1.0, rIn: 0.08, rSyn: 0.24, axonStart: 0.20, axonLen: 96, coneSpeed: 2,
    trophMin: 0.002, trophHid: 0.3, wIn: C.wIn, wHid: C.wHid, normE: C.normE, normI: C.normI,
    satisfy: 2, topoW: 0.032, topoSnap: 1, branchMax: 80,
    hunger: 0, hungerRelax: 0, demand: 1, demandRelax: 0, plastRecv: 1, bifAt: 0.12,
    afferent: 0, homeoRate: 0, hebb: 0, pruneFrac: 0,
    uniformTile: 2, topoProj: 0, oppSurround: C.oppSurround, oppSurroundW: C.oppSurroundW,
  });

  const pl = Object.assign(defaultPlasticity(), {
    uni: 0, teach: 0, lr: C.lr, tauPre: 10, tauPost: 10, aMinus: C.aMinus, tauElig: C.tauElig,
    preNorm: C.preNorm, wAnchor: C.wAnchor, actNoise: C.actNoise, actNoiseTau: C.actNoiseTau,
    outHomeo: C.outHomeo, outHomeoRate: C.outHomeoRate,
    rpe: 1, rpeMode: C.rpeMode, rpeGamma: C.rpeGamma, rpeLambda: C.rpeLambda, rpeLr: C.rpeLr,
    rpeGain: C.rpeGain, rpeSrc: 0, rpeEps: C.rpeEps, rpeVFloor: C.rpeVFloor,
    oppAct: 1, oppD2: C.oppD2,
    glia: C.glia, gliaDiff: C.gliaDiff, gliaConsol: C.gliaConsol, gliaArouse: C.gliaArouse,
    gliaFlow: C.gliaFlow, gliaCorr: C.gliaCorr, gliaCallosal: C.gliaCallosal,
    gliaReset: C.gliaReset, gliaResetGate: C.gliaResetGate, gliaShuffle: C.gliaShuffle,
    devStretch: C.devStretch || 0, attnWta: C.attnWta || 0, achSwitch: C.achSwitch || 0,
  });

  const ch = [Object.assign(defaultChannel(), { gFood: C.gFood, gPoison: C.gPoison, gWall: C.gWall, tauMod: C.tauMod })];
  return { kind: 'cell', Wg, R, lam, seeds, s0: new Array(H).fill(0), sc, pl, nCh: 1, ch, seed: 42, locked: false };
}

function createGenomeGrown4SBugGenome(cfg, spec) {
  spec = spec || SA.currentEnv().spec;
  const C = Object.assign({
    oppAct: 1, oppD2: 0.50, oppSurround: 1, oppSurroundW: 1.6,
    outHomeo: 0.005, outHomeoRate: 0.35, actNoise: 0.20, actNoiseTau: 10,
    wIn: 28, wHid: 20, rpeMode: 0, rpeGamma: 0.95, rpeLambda: 0, rpeLr: 0.3, rpeGain: 1.0, rpeEps: 1.0, rpeVFloor: 1,
    lr: 0.04, tauElig: 60, aMinus: 0.3, preNorm: 56, wAnchor: 0.006,
    glia: 3, gliaDiff: 0.60, gliaConsol: 8, gliaArouse: 50, gliaFlow: 0.15, gliaCorr: 0.10, gliaCallosal: 0.75, gliaShuffle: 0,
    devStretch: 1500, attnWta: 1.0, achSwitch: 1.0, tauMod: 2, gFood: 1.0, gPoison: 1.0, gWall: 0.0,
  }, cfg || {});
  const { CH_H, CH_NIN, CH_NO, CO, cellDefaults, defaultPlasticity, defaultChannel, DEMAND_SC } = SA;
  const H = CH_H, Wg = new Array(H * CH_NIN).fill(0), R = new Array(CH_NO * (H + 1)).fill(0);
  const wg = (g, c, v) => { Wg[g * CH_NIN + c] = v; };
  const r = (o, g, v) => { R[o * (H + 1) + g] = v; };
  const rb = (o, v) => { R[o * (H + 1) + H] = v; };
  const GS = 48, h = 2 / GS, sy = j => -1 + (j + 0.5) * h;
  const lam = [0.5, 0.75, 0.3, 0.6, 0.15, 0.22, 0.3];
  const ant = y => Math.exp(-(1 - y) / lam[1]);
  const BIAS = SA.CH_NCHEM + H + 1;
  const bounds = [
    0.5 * (sy(41) + sy(38)), 0.5 * (sy(38) + sy(35)), 0.5 * (sy(35) + sy(31)),
    0.5 * (sy(30) + sy(29)), 0.5 * (sy(29) + sy(26)), 0.5 * (sy(25) + sy(24)),
    0.5 * (sy(24) + sy(21)), 0.5 * (sy(21) + sy(18)), 0.5 * (sy(18) + sy(11)), 0.5 * (sy(11) + sy(7)),
  ];
  bounds.forEach((y, k) => { const gain = 6 / (ant(y) * (h / 2) / lam[1]); wg(k, 1, gain); wg(k, BIAS, -gain * ant(y)); });
  const band = (o, f) => { let b = f[10]; for (let k = 0; k < 10; k++) { const d = (f[k] - f[k + 1]) / 2; r(o, k, d); b += d; } rb(o, b); };
  const logit = p => Math.log(p / (1 - p));
  for (let o = 0; o < CH_NO; o++) rb(o, -8);
  for (let k = 0; k < 7; k++) rb(k < 6 ? CO.G + k : CO.G6, 0);
  band(CO.DIV, [-8,-8,-8,-8,-8,-8,-8,-8,-8,-8,-8]); band(CO.DIE, [-8,-8,-8,-8,-8,-8,-8,-8,-8,-8,-8]);
  band(CO.AXON, [8,8,8,8,8,8,8,8,8,8,8]); band(CO.INH, [-8,-8,-8,-8,8,-8,8,-8,-8,-8,8]);
  const thrL2s = logit(0.20), lkL2a = logit(0.945), lkL2k = logit(0.991);
  band(CO.THR, [0,0,0,-8,8,-8,8,thrL2s,thrL2s,5,5]);
  band(CO.LEAK, [-8,-8,-8,lkL2a,lkL2k,lkL2a,lkL2k,-8,-8,-8,-8]);
  band(CO.TOPO, [8,8,8,8,8,8,8,-8,-8,-8,-8]); band(CO.MIX, [-8,-8,-8,-8,-8,-8,-8,8,8,-8,-8]);
  band(CO.PLAST, [8,8,8,8,-8,8,-8,8,8,-8,-8]); band(CO.RECV, [-8,-8,-8,-8,-8,-8,-8,-8,-8,8,8]);
  band(CO.BIF, [8,8,8,8,-8,8,-8,8,8,-8,-8]); band(CO.XSYN, [8,-8,-8,-8,-8,-8,-8,8,8,-8,-8]);
  band(CO.PROJ, [-8,-8,-8,-8,-8,-8,-8,-8,-8,8,8]); band(CO.BRANCH, [8,8,8,8,-3.5,8,-3.5,8,8,-3.5,-3.5]);
  band(CO.COLL, [-8,-8,-8,1,-8,1,-8,-8,-8,-8,-8]); band(CO.CLEN, [-8,-8,-8,-8,-8,-8,-8,-8,-8,-8,-8]);
  band(CO.EM5, [-8,-8,-8,-8,-8,-8,-8,-8,-8,4,4]);
  band(CO.T + 0, [8,-8,-8,-8,-8,-8,-8,-8,-8,-8,-8]); band(CO.T + 3, [8,-8,-8,-8,-8,-8,8,-8,-8,-8,-8]);
  band(CO.T + 1, [-8,8,-8,8,-8,-8,-8,8,-8,-8,-8]); band(CO.T + 2, [-8,-8,8,-8,-8,8,-8,-8,8,-8,-8]);
  band(CO.T + 4, [-8,-8,-8,8,-8,-8,-8,-8,-8,-8,-8]); band(CO.T + 5, [-8,-8,-8,-8,-8,8,-8,-8,-8,-8,-8]);
  band(CO.T + 6, [-8,-8,-8,-8,8,-8,-8,-8,-8,-8,-8]); band(CO.T8, [-8,-8,-8,-8,-8,-8,-8,-8,-8,-8,-8]);
  band(CO.T + 7, [-8,-8,-8,-8,-8,-8,-8,-8,-8,logit(0.25),8]);
  const sL1 = logit(0.30), sRec = logit(0.54), sBrk = logit(0.0085), sPlast = logit(0.28), sNoGoOut = logit(0.90);
  band(CO.S + 1, [-8,sL1,-8,-8,-8,-8,-8,-8,-8,-8,-8]); band(CO.S + 2, [-8,-8,sL1,-8,-8,-8,-8,-8,-8,-8,-8]);
  band(CO.S + 4, [-8,-8,-8,sRec,8,-8,-8,-8,-8,8,sNoGoOut]); band(CO.S + 5, [-8,-8,-8,-8,-8,sRec,8,-8,-8,8,sNoGoOut]);
  band(CO.S + 6, [-8,-8,-8,sBrk,-8,-8,-8,-8,-8,-8,-8]); band(CO.S + 3, [-8,-8,-8,-8,-8,sBrk,-8,-8,-8,-8,-8]);
  band(CO.S + 7, [sPlast,sPlast,sPlast,sPlast,-8,sPlast,-8,sPlast,sPlast,-8,-8]);
  band(CO.G + 5, [2,2,2,2,0,2,0,2,2,0,0]); band(CO.G + 1, [-8,-8,-8,-8,5,-8,5,-8,-8,-2,-2]); band(CO.G + 3, [0,0,0,0,0,0,0,0,0,5,5]);
  const xs = Array.from(new Set(spec.inputs.filter(c => c.group && c.group.startsWith('eye-')).map(c => c.at[0]))).sort((a, b) => a - b);
  const eyeX = xs.length >= 3 ? xs : spread(9, -0.9, 0.9);
  const midX = []; for (let i = 0; i + 1 < eyeX.length; i++) midX.push(0.5 * (eyeX[i] + eyeX[i + 1]));
  const seeds = [];
  for (const x of eyeX) seeds.push([x, sy(41)]);
  for (const x of eyeX) seeds.push([x, sy(38)]);
  for (const x of eyeX) seeds.push([x, sy(35)]);
  for (const x of eyeX) { seeds.push([x, sy(31)]); seeds.push([x, sy(30)]); seeds.push([x, sy(29)]); }
  for (const x of eyeX) { seeds.push([x, sy(26)]); seeds.push([x, sy(25)]); seeds.push([x, sy(24)]); }
  for (const x of midX) seeds.push([x, sy(21)]);
  for (const x of midX) seeds.push([x, sy(18)]);
  for (const x of spread(9, -0.70, 0.70)) seeds.push([x, sy(11)]);
  for (const x of spread(9, -0.70, 0.70)) seeds.push([x, sy(7)]);
  for (const x of [-0.62, -0.38, -0.08, 0.08, 0.38, 0.62]) seeds.push([x, sy(6)]);
  const sc = Object.assign(cellDefaults(), DEMAND_SC, {
    grid: GS, pDiv: 0.0, maxCells: seeds.length + 32,
    eyeReach: 0.56, rIn: 0.08, rSyn: 0.26, axonStart: 0.15, axonLen: 120, coneSpeed: 2,
    trophMin: 0.001, trophHid: 0.3, wIn: C.wIn, wHid: C.wHid, normE: 0, normI: 0, theta: 0.006,
    satisfy: 2, topoW: 0.032, topoSnap: 1, branchMax: 80,
    hunger: 0, hungerRelax: 0, demand: 0, demandRelax: 0, plastRecv: 1, bifAt: 0.16,
    afferent: 0, homeoRate: 0, hebb: 0, pruneFrac: 0, mixK: 2, mixNorm: 31.0, mixLeak: 0.40,
    uniformTile: 0, topoProj: 0, oppSurround: C.oppSurround, oppSurroundW: C.oppSurroundW,
  });
  const pl = Object.assign(defaultPlasticity(), {
    uni: 0, teach: 0, lr: C.lr, tauPre: 10, tauPost: 10, aMinus: C.aMinus, tauElig: C.tauElig,
    preNorm: C.preNorm, wAnchor: C.wAnchor, actNoise: C.actNoise, actNoiseTau: C.actNoiseTau,
    outHomeo: C.outHomeo, outHomeoRate: C.outHomeoRate,
    rpe: 1, rpeMode: C.rpeMode, rpeGamma: C.rpeGamma, rpeLambda: C.rpeLambda, rpeLr: C.rpeLr,
    rpeGain: C.rpeGain, rpeSrc: 0, rpeEps: C.rpeEps, rpeVFloor: C.rpeVFloor, oppAct: 1, oppD2: C.oppD2,
    glia: C.glia, gliaDiff: C.gliaDiff, gliaConsol: C.gliaConsol, gliaArouse: C.gliaArouse,
    gliaFlow: C.gliaFlow, gliaCorr: C.gliaCorr, gliaCallosal: C.gliaCallosal, gliaShuffle: C.gliaShuffle,
    devStretch: C.devStretch, attnWta: C.attnWta, achSwitch: C.achSwitch,
  });
  const ch = [Object.assign(defaultChannel(), { gFood: C.gFood, gPoison: C.gPoison, gWall: C.gWall, tauMod: C.tauMod })];
  return { kind: 'cell', Wg, R, lam, seeds, s0: new Array(H).fill(0), sc, pl, nCh: 1, ch, seed: 42, locked: false };
}

function buildPresetGenome(id, spec) {
  const pr = GLIA_PRESETS[id];
  if (!pr) return null;
  if (pr.isGenome4S) return createGenomeGrown4SBugGenome(pr.planCfg, spec);
  return createGliaBugGenome(pr.planCfg, spec);
}

/* ---------------- WS-9 0-Wire Bilateral Callosal Stigmergy (exact Run 25/27) ---------------- */
function makeWs9State(net, cfg, seed) {
  cfg = cfg || WS9_CFG;
  const g = net.g, N = net.N, o0 = g.nIn + g.nHid, pl = net.plastic, pos = g.pos;
  const keepFrac = cfg.keepFrac != null ? cfg.keepFrac : 0.25;
  const kBudget = Math.max(1, Math.round(pl.length * keepFrac));

  const isPre = new Uint8Array(N), isPost = new Uint8Array(N);
  for (let q = 0; q < pl.length; q++) { const k = pl[q]; isPre[net.pres[k]] = 1; isPost[net.posts[k]] = 1; }

  const tileMap = new Map(), cellTile = new Int32Array(N).fill(-1), tLam = [], tX = [], tY = [], tCells = [];
  const lamMap = new Map(), cellLam = new Int32Array(N).fill(-1), lamCells = [], lamSyns = [];
  for (let i = 0; i < N; i++) {
    if (!isPre[i]) continue;
    const px = pos[i][0], py = pos[i][1];
    const iy = Math.floor((py + 1) * 24 + 1e-4), ix = Math.round(px * 5), key = iy * 1024 + ix;
    let tid = tileMap.get(key);
    if (tid == null) { tid = tCells.length; tileMap.set(key, tid); tLam.push(iy); tX.push(0); tY.push(0); tCells.push([]); }
    tCells[tid].push(i); tX[tid] += px; tY[tid] += py; cellTile[i] = tid;
    let lid = lamMap.get(iy);
    if (lid == null) { lid = lamCells.length; lamMap.set(iy, lid); lamCells.push([]); lamSyns.push([]); }
    lamCells[lid].push(i); cellLam[i] = lid;
  }
  const nS = tCells.length, nL = lamCells.length;
  for (let a = 0; a < nS; a++) { tX[a] /= tCells[a].length; tY[a] /= tCells[a].length; }

  const mirrorTile = new Int32Array(nS).fill(-1);
  for (let a = 0; a < nS; a++) {
    const xL = tX[a];
    if (Math.abs(xL) <= 0.08) continue;
    let best = -1, bestD = 0.25;
    for (let b = 0; b < nS; b++) {
      if (tLam[b] !== tLam[a]) continue;
      const d = Math.abs(tX[b] + xL);
      if (d < bestD) { bestD = d; best = b; }
    }
    mirrorTile[a] = best;
  }

  const zMap = new Map(), postZone = new Int32Array(N).fill(-1), zCells = [], zLam = [], zRing = [], zX = [], zY = [];
  for (let j = 0; j < N; j++) {
    if (!isPost[j]) continue;
    const px = pos[j][0], py = pos[j][1];
    const iy = Math.floor((py + 1) * 24 + 1e-4), tx = Math.round(px / 0.54), key = iy * 1024 + tx;
    let zid = zMap.get(key);
    if (zid == null) { zid = zCells.length; zMap.set(key, zid); zCells.push([]); zLam.push(iy); zRing.push(Math.abs(px) > 0.27 ? 1 : 0); zX.push(0); zY.push(0); }
    zCells[zid].push(j); zX[zid] += px; zY[zid] += py; postZone[j] = zid;
  }
  const nZ = zCells.length;
  for (let z = 0; z < nZ; z++) { zX[z] /= zCells[z].length; zY[z] /= zCells[z].length; }
  const mirrorZone = new Int32Array(nZ).fill(-1);
  for (let z = 0; z < nZ; z++) {
    let best = z, bestD = 1e9;
    for (let z2 = 0; z2 < nZ; z2++) {
      if (zLam[z2] !== zLam[z] || zRing[z2] !== zRing[z]) continue;
      const d = Math.abs(zX[z2] + zX[z]);
      if (d < bestD) { bestD = d; best = z2; }
    }
    mirrorZone[z] = best;
  }

  const zOut = new Int32Array(nZ).fill(-1), zSign = new Float32Array(nZ).fill(1);
  for (let z = 0; z < nZ; z++) {
    let bestOut = -1, bestW = 0, bestS = 1;
    for (const j of zCells[z]) {
      for (let k = net.start[j], e = net.start[j + 1]; k < e; k++) {
        const b = net.posts[k];
        if (b >= o0) { const aw = Math.abs(net.w0[k]); if (aw > bestW) { bestW = aw; bestOut = b; bestS = net.w0[k] < 0 ? -1 : 1; } }
      }
    }
    zOut[z] = bestOut; zSign[z] = bestS;
  }
  const zgMap = new Map();
  for (let z = 0; z < nZ; z++) { const gk = zLam[z] * 4 + zRing[z]; if (!zgMap.has(gk)) zgMap.set(gk, []); zgMap.get(gk).push(z); }
  const zGroups = [...zgMap.values()].map(a => Int32Array.from(a));

  const hMap = new Map();
  for (let a = 0; a < nS; a++) {
    const xL = tX[a], hemi = xL < -0.08 ? 0 : xL > 0.08 ? 2 : 1;
    if (hemi === 1) continue;
    const hk = (tLam[a] + 512) * 4 + hemi;
    if (!hMap.has(hk)) hMap.set(hk, []);
    hMap.get(hk).push(a);
  }
  const diffB = [], diffK = [], diffG = cfg.diff != null ? cfg.diff : 0.70, invSig2 = 1 / (0.55 * 0.55);
  for (const arr of hMap.values()) if (arr.length > 1) {
    const b = Int32Array.from(arr), nb = b.length, K = new Float32Array(nb * nb);
    for (let i = 0; i < nb; i++) for (let j = 0; j < nb; j++) {
      K[i * nb + j] = i === j ? 1 : diffG * Math.exp(-((tX[b[j]] - tX[b[i]]) ** 2) * invSig2);
    }
    diffB.push(b); diffK.push(K);
  }

  const mask = new Uint8Array(pl.length);
  const synA = new Int32Array(pl.length), synZ = new Int32Array(pl.length), synL = new Int32Array(pl.length);
  for (let q = 0; q < pl.length; q++) {
    const pre = net.pres[pl[q]];
    synA[q] = cellTile[pre]; synZ[q] = postZone[net.posts[pl[q]]];
    const lid = cellLam[pre]; synL[q] = lid;
    if (lid >= 0) lamSyns[lid].push(q);
  }
  if (!net.prunedMask) net.prunedMask = new Uint8Array(net.ws.length);
  for (let q = 0; q < pl.length; q++) { const k = pl[q]; net.ws[k] = 0; net.prunedMask[k] = 1; }

  const nAZ = nS * nZ;
  return {
    cfg, kBudget, nS, nZ, nAZ, nL, tCells, tX: Float32Array.from(tX), tY: Float32Array.from(tY),
    zCells, zX: Float32Array.from(zX), zY: Float32Array.from(zY),
    zOut, zSign, zGroups, diffB, diffK, mirrorTile, mirrorZone,
    synA, synZ, synL, lamCells, lamSyns, cellLam, mask,
    lamEvid: new Float32Array(nL), lamMat: new Float32Array(nL),
    savedW: new Float32Array(pl.length),
    my: new Float32Array(pl.length), scApp: new Float32Array(pl.length).fill(1),
    fwd: new Float32Array(nS), actO: new Float32Array(nZ), ctrO: new Float32Array(nZ),
    trail: new Float32Array(nAZ), corr: new Float32Array(nAZ), dCorr: new Float32Array(nAZ), effC: new Float32Array(nAZ), tmpC: new Float32Array(nAZ),
    activeWires: 0, totalPlastic: pl.length, tick: 0, seed: seed || 1,
  };
}

function updateLaminaWs9(net, st, lid) {
  const pl = net.plastic, synA = st.synA, synZ = st.synZ, nZ = st.nZ, corr = st.corr;
  const keepFrac = st.cfg.keepFrac != null ? st.cfg.keepFrac : 0.25;
  const wScale = st.cfg.wScale || 36, adultPN = st.cfg.adultPreNorm != null ? st.cfg.adultPreNorm : 36;
  const mStart = st.cfg.mStart != null ? st.cfg.mStart : 0.15;
  const wCD47 = st.cfg.wCD47 != null ? st.cfg.wCD47 : 4.5;
  const mat = st.lamMat[lid];
  if (mat >= 1.0) return;

  const qs = st.lamSyns[lid];
  const byPre = new Map();
  for (let i = 0; i < qs.length; i++) {
    const q = qs[i], pre = net.pres[pl[q]];
    let arr = byPre.get(pre); if (!arr) { arr = []; byPre.set(pre, arr); }
    const a = synA[q], z = synZ[q];
    arr.push([q, (a >= 0 && z >= 0) ? corr[a * nZ + z] : 0]);
  }
  for (const [, arr] of byPre.entries()) {
    const kPre = Math.max(1, Math.round(arr.length * keepFrac));
    arr.sort((u, v) => v[1] - u[1]);
    if (mat < mStart) {
      let sumC = 0; const kept = [];
      for (let i = 0; i < arr.length; i++) {
        const [q, cVal] = arr[i], k = pl[q];
        if (i < kPre && cVal > 1e-4) {
          st.mask[q] = 1; net.prunedMask[k] = 0; kept.push([k, cVal]); sumC += cVal;
        } else {
          st.mask[q] = 0; net.ws[k] = 0; net.prunedMask[k] = 1; st.my[q] = 0; st.scApp[q] = 1;
        }
      }
      for (const [k, cv] of kept) {
        net.ws[k] = sumC > 1e-9 ? Math.min(30, wScale * (cv / sumC)) : 2.0;
        net.w0[k] = net.ws[k];
      }
    } else {
      const act = [], dorm = [];
      for (const item of arr) (st.mask[item[0]] ? act : dorm).push(item);
      while (act.length < kPre && dorm.length > 0 && dorm[0][1] > 1e-4) {
        const [qNew, cNew] = dorm.shift(), kNew = pl[qNew];
        st.mask[qNew] = 1; net.prunedMask[kNew] = 0; st.my[qNew] = 0; st.scApp[qNew] = 1;
        net.ws[kNew] = Math.min(12, Math.max(2.0, adultPN / kPre));
        net.w0[kNew] = net.ws[kNew];
        act.push([qNew, cNew]);
      }
      const maxSwaps = Math.max(0, Math.round((1 - mat) * 2));
      if (maxSwaps > 0 && dorm.length > 0 && dorm[0][1] > 0.05) {
        const weak = act.filter(([q]) => net.ws[pl[q]] < wCD47).sort((u, v) => (net.ws[pl[u[0]]] + u[1]) - (net.ws[pl[v[0]]] + v[1]));
        let swaps = 0;
        for (let i = 0; i < weak.length && swaps < maxSwaps && dorm.length > 0; i++) {
          const [qOld, cOld] = weak[i], [qNew, cNew] = dorm[0];
          if (cNew > cOld + 0.15) {
            dorm.shift();
            const kOld = pl[qOld], kNew = pl[qNew];
            st.mask[qOld] = 0; net.ws[kOld] = 0; net.prunedMask[kOld] = 1; net.elig[kOld] = 0; st.my[qOld] = 0; st.scApp[qOld] = 1;
            st.mask[qNew] = 1; net.prunedMask[kNew] = 0; st.my[qNew] = 0; st.scApp[qNew] = 1;
            net.ws[kNew] = Math.min(10, Math.max(2.0, adultPN / kPre));
            net.w0[kNew] = net.ws[kNew];
            swaps++;
          }
        }
      }
    }
  }
  let cnt = 0; for (let q = 0; q < pl.length; q++) if (st.mask[q]) cnt++;
  st.activeWires = cnt;
}

function preTickWs9(net, st) {
  const mStart = st.cfg.mStart != null ? st.cfg.mStart : 0.15;
  const pl = net.plastic, synL = st.synL, mat = st.lamMat, sv = st.savedW, ws = net.ws;
  for (let q = 0; q < pl.length; q++) {
    const lid = synL[q];
    if (lid >= 0 && mat[lid] < mStart) sv[q] = ws[pl[q]];
  }
}

function postTickWs9(net, st) {
  const pl = net.plastic, synL = st.synL, mat = st.lamMat;
  const mStart = st.cfg.mStart != null ? st.cfg.mStart : 0.15;
  const tr = net.fastE ? net.trS : net.trace, kTr = (1 - (net.dtF ? net.td : 0.9)) * (net.fastE ? net.trG : 1);
  st.tick++;
  const sv = st.savedW, ws = net.ws;
  for (let q = 0; q < pl.length; q++) {
    const lid = synL[q];
    if (lid >= 0 && mat[lid] < mStart) { ws[pl[q]] = sv[q]; net.elig[pl[q]] = 0; }
  }
  let anyUnmat = false;
  for (let L = 0; L < st.nL; L++) if (mat[L] < 1.0) { anyUnmat = true; break; }
  if (anyUnmat) {
    const nS = st.nS, nZ = st.nZ, fwd = st.fwd, actO = st.actO, ctrO = st.ctrO, trail = st.trail, corr = st.corr;
    for (let a = 0; a < nS; a++) {
      const cs = st.tCells[a]; let s = 0;
      for (let i = 0; i < cs.length; i++) s += tr[cs[i]] * kTr;
      fwd[a] = s / cs.length;
    }
    for (let z = 0; z < nZ; z++) actO[z] = st.zOut[z] >= 0 ? tr[st.zOut[z]] * kTr : 0;
    if (!st.zMean) st.zMean = new Float32Array(nZ);
    for (let gi = 0; gi < st.zGroups.length; gi++) {
      const grp = st.zGroups[gi];
      if (grp.length < 2) {
        const z = grp[0];
        st.zMean[z] = 0.98 * st.zMean[z] + 0.02 * actO[z];
        ctrO[z] = st.zSign[z] * (actO[z] - st.zMean[z]);
        continue;
      }
      let m = 0; for (let i = 0; i < grp.length; i++) m += actO[grp[i]]; m /= grp.length;
      for (let i = 0; i < grp.length; i++) { const z = grp[i]; ctrO[z] = st.zSign[z] * (actO[z] - m); }
    }
    const dTr = Math.exp(-1 / 12), evap = 0.0005, eta = 1.5;
    const dCorr = st.dCorr, effC = st.effC;
    dCorr.fill(0);
    for (let a = 0; a < nS; a++) {
      const fa = fwd[a], base = a * nZ;
      for (let z = 0; z < nZ; z++) trail[base + z] = trail[base + z] * dTr + fa * ctrO[z];
    }
    const mod = net.mod;
    if (mod !== 0) {
      const absM = Math.abs(mod), eMat = st.cfg.eMat != null ? st.cfg.eMat : 24.0;
      for (let L = 0; L < st.nL; L++) {
        if (mat[L] >= 1.0) continue;
        const cs = st.lamCells[L]; let act = 0;
        for (let i = 0; i < cs.length; i++) act += tr[cs[i]] * kTr;
        st.lamEvid[L] += absM * (act / Math.max(1, cs.length));
        mat[L] = Math.min(1.0, st.lamEvid[L] / eMat);
      }
      for (let i = 0; i < st.nAZ; i++) dCorr[i] = eta * mod * trail[i];
      effC.set(dCorr);
      for (let bi = 0; bi < st.diffB.length; bi++) {
        const b = st.diffB[bi], nb = b.length, K = st.diffK[bi];
        for (let z = 0; z < nZ; z++) {
          let any = false;
          for (let j = 0; j < nb; j++) if (dCorr[b[j] * nZ + z] !== 0) { any = true; break; }
          if (!any) continue;
          for (let i = 0; i < nb; i++) {
            const row = i * nb; let num = 0, den = 0;
            for (let j = 0; j < nb; j++) {
              const dv = dCorr[b[j] * nZ + z]; if (dv === 0) continue;
              const wK = K[row + j]; num += wK * dv; den += wK;
            }
            effC[b[i] * nZ + z] = den > 1 ? num / den : num;
          }
        }
      }
      const cStig = st.cfg.callosalStig || 0;
      if (cStig > 0) {
        const tmp = st.tmpC, mT = st.mirrorTile, mZ = st.mirrorZone;
        tmp.set(effC);
        for (let a = 0; a < nS; a++) {
          const ma = mT[a]; if (ma < 0) continue;
          const bA = a * nZ, bM = ma * nZ;
          for (let z = 0; z < nZ; z++) {
            const mv = effC[bM + mZ[z]];
            if (mv === 0) continue;
            const own = effC[bA + z];
            tmp[bA + z] = own !== 0 ? (own + cStig * mv) / (1 + cStig) : cStig * mv;
          }
        }
        effC.set(tmp);
      }
      for (let i = 0; i < st.nAZ; i++) corr[i] = Math.max(-8, Math.min(8, corr[i] * (1 - evap) + effC[i]));
    } else if (evap > 0) {
      for (let i = 0; i < st.nAZ; i++) corr[i] *= (1 - evap);
    }
    const tWire = st.cfg.tWire || 150;
    if (st.tick % tWire === 0) {
      for (let L = 0; L < st.nL; L++) updateLaminaWs9(net, st, L);
    }
  }
  const myGain = st.cfg.myelinGain || 0;
  if (myGain > 0 && SA.params.plasticity) {
    const w0 = net.w0, pres = net.pres, posts = net.posts, my = st.my, scApp = st.scApp, wMax = SA.params.wMax;
    for (let q = 0; q < pl.length; q++) {
      const lid = synL[q];
      if (!st.mask[q] || (lid >= 0 && mat[lid] < mStart)) continue;
      const k = pl[q];
      if (!(w0[k] > 0) || ws[k] <= 0) continue;
      const co = (tr[pres[k]] * kTr) * (tr[posts[k]] * kTr);
      const mNew = Math.max(0, Math.min(1, my[q] * 0.9995 + 0.06 * co));
      my[q] = mNew;
      const sT = 1 + myGain * mNew, sO = scApp[q];
      if (Math.abs(sT - sO) > 1e-4) { ws[k] = Math.min(wMax, ws[k] * (sT / sO)); scApp[q] = sT; }
    }
  }
}

/* ---------------- Alien-Body Perturbations (exact Run 27) ---------------- */
function applyMorphology(ag, morph) {
  if (!morph || morph === 'normal' || morph === 'garden') return;
  if (morph === 'inverted_eyes') {
    const origSense = ag.task.sense.bind(ag.task);
    const tmp = new Float32Array(33);
    ag.task.sense = (ext, aRef) => {
      origSense(ext, aRef);
      for (let i = 0; i < 33; i++) tmp[i] = ext[i];
      for (let k = 0; k < 9; k++) {
        const mk = 8 - k;
        ext[k * 3 + 0] = tmp[mk * 3 + 0];
        ext[k * 3 + 1] = tmp[mk * 3 + 1];
        ext[k * 3 + 2] = tmp[mk * 3 + 2];
      }
      ext[28] = tmp[30]; ext[30] = tmp[28];
      ext[31] = tmp[32]; ext[32] = tmp[31];
    };
  } else if (morph === 'swapped_wheels') {
    const origAct = ag.task.act.bind(ag.task);
    ag.task.act = (out, aRef) => {
      const r0 = out.rates[0], r1 = out.rates[1], s0 = out.spikes[0], s1 = out.spikes[1], i0 = out.input[0], i1 = out.input[1];
      out.rates[0] = r1; out.rates[1] = r0; out.spikes[0] = s1; out.spikes[1] = s0; out.input[0] = i1; out.input[1] = i0;
      const ev = origAct(out, aRef);
      out.rates[0] = r0; out.rates[1] = r1; out.spikes[0] = s0; out.spikes[1] = s1; out.input[0] = i0; out.input[1] = i1;
      return ev;
    };
  } else if (morph === 'birth_blind_3eye') {
    const origSense = ag.task.sense.bind(ag.task);
    ag.task.sense = (ext, aRef) => {
      origSense(ext, aRef);
      for (let i = 0; i <= 8; i++) ext[i] = 0;
    };
  }
}

/* ---------------- Multi-round Lifetime Continuity ---------------- */
function snapshotLife(net, ws9) {
  const gl = net.glia;
  return {
    ws: Float32Array.from(net.ws),
    w0: Float32Array.from(net.w0),
    pruned: net.prunedMask ? Uint8Array.from(net.prunedMask) : null,
    thr: net.thr ? Float32Array.from(net.thr) : null,
    outBias: net.outBias ? Float32Array.from(net.outBias) : null,
    glia: gl ? {
      Val: Float32Array.from(gl.Val), z: Float32Array.from(gl.z), xPrev: Float32Array.from(gl.xPrev),
      Vprev: gl.Vprev, Ca: Float32Array.from(gl.Ca), CaPrev: Float32Array.from(gl.CaPrev),
      mmp: gl.mmp ? Float32Array.from(gl.mmp) : null,
      novel: gl.novel, uT: Float32Array.from(gl.uT), E: Float32Array.from(gl.E), meanGate: gl.meanGate,
      corr: gl.corr ? {
        mu: Float32Array.from(gl.corr.mu), va: Float32Array.from(gl.corr.va),
        pCov: Float32Array.from(gl.corr.pCov), pGate: Float32Array.from(gl.corr.pGate), ticks: gl.corr.ticks,
      } : null,
    } : null,
    ws9: ws9 ? {
      corr: Float32Array.from(ws9.corr), trail: Float32Array.from(ws9.trail), mask: Uint8Array.from(ws9.mask),
      lamEvid: Float32Array.from(ws9.lamEvid), lamMat: Float32Array.from(ws9.lamMat),
      my: Float32Array.from(ws9.my), scApp: Float32Array.from(ws9.scApp),
      activeWires: ws9.activeWires, tick: ws9.tick,
    } : null,
  };
}

function restoreLife(net, ws9, snap) {
  if (!snap) return;
  net.ws.set(snap.ws); net.w0.set(snap.w0);
  if (snap.pruned && net.prunedMask) net.prunedMask.set(snap.pruned);
  if (snap.thr && net.thr) net.thr.set(snap.thr);
  if (snap.outBias && net.outBias) net.outBias.set(snap.outBias);
  if (snap.glia && net.glia) {
    const g = net.glia, s = snap.glia;
    g.Val.set(s.Val); g.z.set(s.z); g.xPrev.set(s.xPrev); g.Vprev = s.Vprev;
    g.Ca.set(s.Ca); g.CaPrev.set(s.CaPrev); if (s.mmp && g.mmp) g.mmp.set(s.mmp);
    g.novel = s.novel; g.uT.set(s.uT); g.E.set(s.E); g.meanGate = s.meanGate;
    if (s.corr && g.corr) {
      g.corr.mu.set(s.corr.mu); g.corr.va.set(s.corr.va);
      g.corr.pCov.set(s.corr.pCov); g.corr.pGate.set(s.corr.pGate); g.corr.ticks = s.corr.ticks;
    }
  }
  if (snap.ws9 && ws9) {
    const s = snap.ws9;
    ws9.corr.set(s.corr); ws9.trail.set(s.trail); ws9.mask.set(s.mask);
    ws9.lamEvid.set(s.lamEvid); ws9.lamMat.set(s.lamMat);
    ws9.my.set(s.my); ws9.scApp.set(s.scApp);
    ws9.activeWires = s.activeWires; ws9.tick = s.tick;
  }
}

/* ---------------- #shoot & #shoot-predator World (faithful port of explore-arena.js) ---------------- */
const SHOOT_CFG = {
  cooldown: 12, cost: 0.05, speed: 9, life: 42, hitPad: 3,
  redReward: 1, greenPenalty: 1, fireRate: 0.12, stunTicks: 160, stunReward: 0.5, knock: 30,
};
function makeShootEnv(predator) {
  const B = SA.bug, HARD = B.HARD, ITEM_R = B.ITEM_R, PRED_R = B.PRED_R, AGENT_R = B.AGENT_R;
  class ShootWorld extends B.World {
    constructor(seed, P, layout, opts) {
      super(seed, P, layout);
      this.withPredator = !!(opts && opts.predator);
      this.shots = 0; this.redShot = 0; this.greenShot = 0; this.stuns = 0;
      this.cool = 0; this.bullets = []; this.muzzle = 0; this.blocked = 0;
      if (this.withPredator) { const p = this.spawnPredator(); p.stun = 0; this.predators.push(p); }
    }
    act(out) {
      const r = super.act(out);
      let pos = r.pos, neg = r.neg;
      if (this.cool > 0) this.cool--;
      if (this.muzzle > 0) this.muzzle--;
      if (out.rates[3] > SHOOT_CFG.fireRate) {
        if (this.cool === 0) {
          const a = this.agent, dx = Math.cos(a.angle), dy = Math.sin(a.angle);
          this.bullets.push({ x: a.x + dx * (AGENT_R + 2), y: a.y + dy * (AGENT_R + 2), dx, dy, n: 0 });
          this.cool = SHOOT_CFG.cooldown; this.shots++; this.muzzle = 4; neg += SHOOT_CFG.cost;
        } else this.blocked++;
      }
      const ev = this.stepBullets(); pos += ev[0]; neg += ev[1];
      if (this.withPredator) neg += this.stepPredator();
      return { pos, neg, pain: r.pain, reward: r.reward + ev[0] - ev[1] };
    }
    stepBullets() {
      let pos = 0, neg = 0;
      const keep = [];
      for (const b of this.bullets) {
        let gone = false;
        for (let h = 0; h < 2 && !gone; h++) {
          b.x += b.dx * SHOOT_CFG.speed / 2; b.y += b.dy * SHOOT_CFG.speed / 2;
          if (this.nearWall(b.x, b.y, 2)) { gone = true; break; }
          for (let i = 0; i < this.items.length; i++) {
            const it = this.items[i], R = ITEM_R + SHOOT_CFG.hitPad;
            if ((it.x - b.x) ** 2 + (it.y - b.y) ** 2 >= R * R) continue;
            if ((it.type === 1) === this.greenIsFood) { this.greenShot++; neg += SHOOT_CFG.greenPenalty; }
            else { this.redShot++; pos += SHOOT_CFG.redReward; }
            this.items[i] = this.spawnItem(); gone = true; break;
          }
          if (gone) break;
          for (const p of this.predators) {
            if (p.stun > 0) continue;
            const R = PRED_R + SHOOT_CFG.hitPad;
            if ((p.x - b.x) ** 2 + (p.y - b.y) ** 2 >= R * R) continue;
            p.stun = SHOOT_CFG.stunTicks; this.stuns++; pos += SHOOT_CFG.stunReward;
            const kx = p.x + b.dx * SHOOT_CFG.knock, ky = p.y + b.dy * SHOOT_CFG.knock;
            if (!this.nearWall(kx, ky, PRED_R)) { p.x = kx; p.y = ky; }
            gone = true; break;
          }
        }
        if (!gone && ++b.n < SHOOT_CFG.life) keep.push(b);
      }
      this.bullets = keep;
      return [pos, neg];
    }
    stepPredator() {
      const a = this.agent; let neg = 0;
      for (let i = 0; i < this.predators.length; i++) {
        const p = this.predators[i];
        if (p.stun > 0) { p.stun--; continue; }
        const dx = a.x - p.x, dy = a.y - p.y, d2 = dx * dx + dy * dy, near = d2 < HARD.predRange * HARD.predRange;
        if (near) { let rel = Math.atan2(dy, dx) - p.angle; rel = Math.atan2(Math.sin(rel), Math.cos(rel)); p.angle += Math.max(-0.08, Math.min(0.08, rel)); }
        else p.angle += (this.rng() - 0.5) * 0.3;
        const sp = near ? HARD.predSpeed : HARD.predSpeed * 0.5, nx = p.x + Math.cos(p.angle) * sp, ny = p.y + Math.sin(p.angle) * sp;
        if (this.nearWall(nx, ny, PRED_R)) p.angle += Math.PI * (0.5 + this.rng()); else { p.x = nx; p.y = ny; }
        if ((p.x - a.x) ** 2 + (p.y - a.y) ** 2 < (AGENT_R + PRED_R) ** 2) {
          this.caught++; neg += HARD.caughtCost; this.poisonLog.push(this.t); this.rewardLog.push([this.t, -HARD.caughtCost]);
          const q = this.spawnPredator(); q.stun = 0; this.predators[i] = q;
        }
      }
      return neg;
    }
    score() { return this.food + this.redShot - SHOOT_CFG.greenPenalty * this.greenShot - HARD.caughtCost * this.caught; }
    statusLine() { return `score ${this.score()} · shots ${this.shots} (R:${this.redShot} G:${this.greenShot})` + (this.withPredator ? ` · stun ${this.stuns} · cgt ${this.caught}` : '') + ` · t ${this.t}/${this.P.episodeTicks}`; }
    render(c, W, H, opts) {
      const all = this.predators, stunned = all.filter(p => p.stun > 0);
      this.predators = all.filter(p => !(p.stun > 0));
      super.render(c, W, H, opts);
      this.predators = all;
      for (const p of stunned) {
        c.globalAlpha = 0.35; c.fillStyle = '#e04848'; c.strokeStyle = '#000'; c.lineWidth = 3;
        c.beginPath(); c.arc(p.x, p.y, PRED_R, 0, 7); c.fill(); c.stroke(); c.globalAlpha = 1;
        c.strokeStyle = '#6b7c8c'; c.lineWidth = 2; c.beginPath(); c.arc(p.x, p.y, PRED_R + 6, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * p.stun / SHOOT_CFG.stunTicks); c.stroke();
      }
      c.lineCap = 'round';
      for (const b of this.bullets) {
        c.strokeStyle = 'rgba(214,138,0,0.45)'; c.lineWidth = 3; c.beginPath(); c.moveTo(b.x - b.dx * 14, b.y - b.dy * 14); c.lineTo(b.x, b.y); c.stroke();
        c.fillStyle = '#d68a00'; c.beginPath(); c.arc(b.x, b.y, 3.5, 0, 7); c.fill();
      }
      c.lineCap = 'butt';
      if (this.muzzle > 0) {
        const a = this.agent; c.fillStyle = 'rgba(255,190,60,' + (0.25 * this.muzzle) + ')';
        c.beginPath(); c.arc(a.x + Math.cos(a.angle) * (AGENT_R + 4), a.y + Math.sin(a.angle) * (AGENT_R + 4), 6, 0, 7); c.fill();
      }
    }
  }
  const baseP = SA.recommendedEnvParams('bug', { task: 'flash' }, ['task']);
  SA.setEnv('bug', Object.assign({}, baseP, { task: 'flash', sotaPhysics: false, episodeTicks: 1500 }));
  const cur = SA.currentEnv(), P = Object.assign({}, cur.P), io = B.bugIO(P);
  io.outputs = io.outputs.concat([{ name: 'fire', group: 'fire', tag: 4, cls: 9, pos: [0, -0.8], bias: 0 }]);
  io.classes = io.classes.concat(['motor-fire']);
  const spec = SA.makeSpec(io);
  return Object.assign({}, cur, { P, spec, def: Object.assign({}, cur.def, { create: (s, p) => new ShootWorld(s, p, B.GARDEN, { predator }) }) });
}

/* ---------------- 4-Stage Hierarchical Resolution Stretching (ObjMem L2a/L2b + Stage-4 2-Eye Spatial L2s) ---------------- */
function intercalateSpikingL2(brain) {
  const nIn = brain.nIn, nHid0 = brain.nHid, nOut = brain.nOut, N0 = brain.N, o0_old = nIn + nHid0;
  const l1Src = [], l3Post = [], isPost = new Uint8Array(N0);
  for (let a = nIn; a < o0_old; a++) for (let b = nIn; b < o0_old; b++) if (brain.P[a * N0 + b] && brain.W[a * N0 + b] > 0) isPost[b] = 1;
  for (let b = nIn; b < o0_old; b++) if (isPost[b]) l3Post.push(b);
  for (let h = nIn; h < o0_old; h++) {
    if (isPost[h]) continue;
    let bestIn = -1, bestW = 0;
    for (let i = 0; i < Math.min(27, nIn); i++) { const w = brain.W[i * N0 + h]; if (w > bestW) { bestW = w; bestIn = i; } }
    if (bestIn >= 0) l1Src.push({ node: h, ch: bestIn % 3, ray: (bestIn / 3) | 0, x: brain.pos[h][0], y: brain.pos[h][1] });
  }
  const byChRay = new Map();
  for (const s of l1Src) if (s.ch === 1 || s.ch === 2) byChRay.set(s.ch * 16 + s.ray, s);
  const pairs = [];
  for (const ch of [1, 2]) {
    for (let ray = 0; ray < 8; ray++) {
      const sL = byChRay.get(ch * 16 + ray), sR = byChRay.get(ch * 16 + ray + 1);
      if (sL && sR) pairs.push({ ch, ray, sL, sR });
    }
  }
  const nL1 = l1Src.length, nAddS3 = nL1 * 3, nAddS4 = pairs.length, nAdd = nAddS3 + nAddS4;
  const nHid = nHid0 + nAdd, N = nIn + nHid + nOut;
  const mapOld = i => i < o0_old ? i : i + nAdd;
  const W = new Float32Array(N * N), P = new Uint8Array(N * N), C = new Uint8Array(N * N);
  for (let a = 0; a < N0; a++) {
    const na = mapOld(a), rOld = a * N0, rNew = na * N;
    for (let b = 0; b < N0; b++) {
      const w = brain.W[rOld + b];
      if (w !== 0) { const nb = mapOld(b); W[rNew + nb] = w; P[rNew + nb] = brain.P[rOld + b]; C[rNew + nb] = brain.C[rOld + b]; }
    }
  }
  const pos = new Array(N), thresh = new Float32Array(N), slow = new Uint8Array(N), leak = new Float32Array(N).fill(SA.params.leak);
  const born = brain.born ? new Int32Array(N) : null;
  for (let i = 0; i < N0; i++) {
    const ni = mapOld(i);
    pos[ni] = brain.pos[i]; thresh[ni] = brain.thresh[i];
    if (brain.slow) slow[ni] = brain.slow[i];
    if (brain.leak && brain.leak[i]) leak[ni] = brain.leak[i];
    if (born) born[ni] = brain.born[i];
  }
  const l2aNodes = [], l2bNodes = [], l2BrkNodes = [], s3AllNodes = [], s3PrePlastic = [], wallL2aSet = new Set();
  const l2sNodes = [], s4ToParents = new Map(), l2ToL1 = new Map(), l3Mapped = l3Post.map(mapOld);
  const L = brain.devLog;
  let newNodeCell = null, newCells = null;
  if (L && L.v === 2) {
    newCells = L.cells.slice();
    newNodeCell = new Int32Array(N).fill(-1);
    for (let i = 0; i < N0; i++) newNodeCell[mapOld(i)] = L.nodeCell[i];
    for (let i = 0; i < newCells.length; i++) if (newCells[i].node >= o0_old) newCells[i] = Object.assign({}, newCells[i], { node: mapOld(newCells[i].node) });
  }
  const addDevCell = (nodeId, x, y, ch, kind, isSlow, isInh) => {
    if (!newCells) return;
    const cid = newCells.length, o = new Float32Array(SA.CH_NO);
    if (isSlow) o[SA.CO.LEAK] = 0.9;
    if (isInh) o[SA.CO.INH] = 0.9;
    o[SA.CO.PLAST] = isInh ? 0 : 0.9;
    newCells.push({
      id: cid, node: nodeId, born: L.T - 1, neuronAt: L.T - 1, died: -1, parent: -1, cause: '',
      moves: [0, x, y], ev: [0, ch, 1, isInh ? 1 : 0], o, s: new Float32Array(L.H), sH: new Int8Array(L.T * L.H), isL2: kind,
    });
    newNodeCell[nodeId] = cid;
  };
  for (let idx = 0; idx < nL1; idx++) {
    const src = l1Src[idx], idA = o0_old + idx * 3, idK = idA + 1, idB = idA + 2;
    const isWall = src.ch === 0;
    l2aNodes.push(idA); l2BrkNodes.push(idK); l2bNodes.push(idB); s3AllNodes.push(idA, idK, idB);
    if (isWall) wallL2aSet.add(idA); else s3PrePlastic.push(idA);
    s3PrePlastic.push(idB);
    l2ToL1.set(idA, src.node); l2ToL1.set(idB, src.node);
    const yA = 0.09 + src.ch * 0.048, yK = 0.03 + src.ch * 0.015, yB = -0.10 + src.ch * 0.044;
    pos[idA] = [src.x, yA]; thresh[idA] = -60.0; slow[idA] = 1; leak[idA] = 0.992;
    pos[idK] = [src.x, yK]; thresh[idK] = -55.0; slow[idK] = 1; leak[idK] = 0.997;
    pos[idB] = [src.x, yB]; thresh[idB] = -55.0; slow[idB] = 0; leak[idB] = SA.params.leak;
    if (born) { born[idA] = 40; born[idK] = 40; born[idB] = 40; }
    addDevCell(idA, src.x, yA, src.ch, isWall ? 'L2k' : 'L2a', true, false);
    addDevCell(idK, src.x, yK, src.ch, 'L2k', true, true);
    addDevCell(idB, src.x, yB, src.ch, 'L2b', false, false);
    // Object-Selective Working Memory (Run 36b): green/red carry reverberatory L2a memory; static walls skip reverberation & L2a->L3 echo!
    W[src.node * N + idA] = 5.5;
    if (!isWall) W[idA * N + idA] = 10.2;
    W[idA * N + idK] = 0.25; W[idK * N + idA] = -24.0;
    W[src.node * N + idB] = 18.0; W[idA * N + idB] = -16.0;
    if (nIn > 32) { W[31 * N + idA] = -12.0; W[32 * N + idA] = -12.0; }
    for (let j = 0; j < l3Mapped.length; j++) {
      const po = l3Mapped[j];
      if (!isWall) { W[idA * N + po] = 0.5; P[idA * N + po] = 1; }
      W[idB * N + po] = 0.5; P[idB * N + po] = 1;
    }
  }
  // Stage 4: Strict AND-gate 2-Eye Spatial Coincidence Layer (L2s, Run 36b champion: 1-ray=0 spk, 2-ray=20 spk!)
  const s4Base = o0_old + nAddS3;
  for (let idx = 0; idx < pairs.length; idx++) {
    const pr = pairs[idx], idS = s4Base + idx;
    const xm = 0.5 * (pr.sL.x + pr.sR.x), yS = -0.17 + (pr.ch - 1) * 0.042;
    l2sNodes.push(idS);
    pos[idS] = [xm, yS]; thresh[idS] = -58.0; slow[idS] = 1; leak[idS] = 0.40;
    if (born) born[idS] = 40;
    addDevCell(idS, xm, yS, pr.ch, 'L2s', true, false);
    W[pr.sL.node * N + idS] = 15.5; W[pr.sR.node * N + idS] = 15.5;
    s4ToParents.set(idS, [pr.sL.node, pr.sR.node]);
    for (let j = 0; j < l3Mapped.length; j++) { const po = l3Mapped[j]; W[idS * N + po] = 0.5; P[idS * N + po] = 1; }
  }
  const outBrain = Object.assign({}, brain, {
    N, nHid, W, P, C, pos, thresh, slow, leak,
    l2Meta: {
      nL1, l1Src, l2aNodes, l2bNodes, l2BrkNodes, wallL2aSet,
      l2AllNodes: s3AllNodes, s3AllNodes, s3PrePlastic,
      l2sNodes, s4All: l2sNodes, s4ToParents, l2ToL1, l3Mapped,
    },
  });
  if (born) outBrain.born = born;
  if (L && L.v === 2) {
    outBrain.devLog = Object.assign({}, L, { cells: newCells, nodeCell: newNodeCell });
  }
  return outBrain;
}

function makeStretchCtrl(ag, brain) {
  const net = ag.net, m = brain.l2Meta, gl = net.glia;
  const l2Set = new Uint8Array(net.N), s4Set = new Uint8Array(net.N);
  for (const id of m.s3AllNodes) l2Set[id] = 1;
  for (const id of m.s4All) s4Set[id] = 1;
  const l2SynK = [], l2ParentK = [], s4SynK = [], s4ParentKL = [], s4ParentKR = [], l1EdgeMap = new Map();
  for (let q = 0; q < net.plastic.length; q++) {
    const k = net.plastic[q], pr = net.pres[k], po = net.posts[k];
    if (!l2Set[pr] && !s4Set[pr]) l1EdgeMap.set(pr * net.N + po, k);
  }
  for (let q = 0; q < net.plastic.length; q++) {
    const k = net.plastic[q], pr = net.pres[k], po = net.posts[k];
    if (l2Set[pr]) {
      l2SynK.push(k);
      const pn = m.l2ToL1.get(pr);
      const pk = pn != null ? l1EdgeMap.get(pn * net.N + po) : undefined;
      l2ParentK.push(pk != null ? pk : -1);
    } else if (s4Set[pr]) {
      s4SynK.push(k);
      const pars = m.s4ToParents.get(pr);
      const pL = pars ? l1EdgeMap.get(pars[0] * net.N + po) : undefined;
      const pR = pars ? l1EdgeMap.get(pars[1] * net.N + po) : undefined;
      s4ParentKL.push(pL != null ? pL : -1);
      s4ParentKR.push(pR != null ? pR : -1);
    }
  }
  const coarseGroups = [];
  if (gl) {
    const gm = new Map();
    for (let a = 0; a < gl.nS; a++) {
      const cs = gl.sCells[a]; if (!cs.length || l2Set[cs[0]] || s4Set[cs[0]]) continue;
      const z = gl.sX[a] < -0.30 ? 0 : gl.sX[a] > 0.30 ? 2 : 1, key = gl.sLam[a] * 4 + z;
      if (!gm.has(key)) gm.set(key, []); gm.get(key).push(a);
    }
    for (const arr of gm.values()) if (arr.length > 1) coarseGroups.push(Int32Array.from(arr));
  }
  if (!net.thr) net.thr = Float32Array.from(brain.thresh);
  if (!net.prunedMask) net.prunedMask = new Uint8Array(net.ws.length);
  const s3PreNodes = m.s3PrePlastic, s4Nodes = m.s4All, s3Cap = 8.0, s4Cap = 5.0;
  const capNodes = (nodes, cap) => {
    const ws = net.ws, s0 = net.start, isP = net.isPlastic;
    for (let idx = 0; idx < nodes.length; idx++) {
      const i = nodes[idx], a = s0[i], b = s0[i + 1];
      let sum = 0; for (let k = a; k < b; k++) if (isP[k] && ws[k] > 0) sum += ws[k];
      if (sum > cap) { const sc = cap / sum; for (let k = a; k < b; k++) if (isP[k] && ws[k] > 0) ws[k] *= sc; }
    }
  };
  const ctrl = {
    m, l2Set, s4Set,
    l2SynK: Int32Array.from(l2SynK), l2ParentK: Int32Array.from(l2ParentK),
    s4SynK: Int32Array.from(s4SynK), s4ParentKL: Int32Array.from(s4ParentKL), s4ParentKR: Int32Array.from(s4ParentKR),
    coarseGroups,
    stage: 1, globalTick: 0, l2Awake: true, s4Awake: true, muffle: 0.75, coarsePool: 0.85,
    silenceL2() {
      this.l2Awake = false;
      for (const id of m.s3AllNodes) { net.thr[id] = 1e9; net.v[id] = -70; }
      for (let i = 0; i < this.l2SynK.length; i++) { const k = this.l2SynK[i]; net.ws[k] = 0; net.prunedMask[k] = 1; net.elig[k] = 0; }
    },
    silenceS4() {
      this.s4Awake = false;
      for (const id of m.s4All) { net.thr[id] = 1e9; net.v[id] = -70; }
      for (let i = 0; i < this.s4SynK.length; i++) { const k = this.s4SynK[i]; net.ws[k] = 0; net.prunedMask[k] = 1; net.elig[k] = 0; }
    },
    awakenL2() {
      if (this.l2Awake) return;
      this.l2Awake = true;
      for (const id of m.s3AllNodes) { net.thr[id] = brain.thresh[id]; net.v[id] = -70; }
      for (let i = 0; i < this.l2SynK.length; i++) {
        const k = this.l2SynK[i], pk = this.l2ParentK[i];
        net.prunedMask[k] = 0;
        net.ws[k] = pk >= 0 ? Math.max(0.05, 0.22 * net.ws[pk]) : 0.4;
        net.w0[k] = net.ws[k]; net.elig[k] = 0;
      }
      capNodes(s3PreNodes, s3Cap);
      if (gl) {
        for (const [l2Id, l1Id] of m.l2ToL1.entries()) {
          const t2 = gl.cellStateTile[l2Id], t1 = gl.cellStateTile[l1Id];
          if (t2 >= 0 && t1 >= 0) gl.Val[t2] = 0.5 * gl.Val[t1];
        }
      }
    },
    awakenS4() {
      if (this.s4Awake || !s4Nodes.length) return;
      this.s4Awake = true;
      for (const id of m.s4All) { net.thr[id] = brain.thresh[id]; net.v[id] = -70; }
      for (let i = 0; i < this.s4SynK.length; i++) {
        const k = this.s4SynK[i], pL = this.s4ParentKL[i], pR = this.s4ParentKR[i];
        net.prunedMask[k] = 0;
        const pw = (pL >= 0 ? 0.5 * net.ws[pL] : 0) + (pR >= 0 ? 0.5 * net.ws[pR] : 0);
        net.ws[k] = (pL >= 0 || pR >= 0) ? Math.max(0.04, 0.18 * pw) : 0.3;
        net.w0[k] = net.ws[k]; net.elig[k] = 0;
      }
      capNodes(s4Nodes, s4Cap);
      if (gl) {
        for (const [s4Id, [pL, pR]] of m.s4ToParents.entries()) {
          const t2 = gl.cellStateTile[s4Id], tL = gl.cellStateTile[pL], tR = gl.cellStateTile[pR];
          if (t2 >= 0 && tL >= 0 && tR >= 0) gl.Val[t2] = 0.25 * (gl.Val[tL] + gl.Val[tR]);
        }
      }
    },
    jumpStage(s) {
      if (s === 2 && this.globalTick < 1500) this.globalTick = 1500;
      if (s === 3 && this.globalTick < 3000) this.globalTick = 3000;
      if (s === 4 && this.globalTick < 5000) this.globalTick = 5000;
      this.syncStage();
    },
    syncStage() {
      const t = this.globalTick;
      if (t < 1500) {
        this.stage = 1; this.muffle = 0.75; this.coarsePool = 0.85;
        if (this.l2Awake) this.silenceL2();
        if (this.s4Awake) this.silenceS4();
      } else if (t < 3000) {
        this.stage = 2; this.muffle = t < 2000 ? 0.75 * (1 - (t - 1500) / 500) : 0; this.coarsePool = t < 2000 ? 0.85 * (1 - (t - 1500) / 500) : 0;
        if (this.l2Awake) this.silenceL2();
        if (this.s4Awake) this.silenceS4();
      } else if (t < 5000) {
        this.stage = 3; this.muffle = 0; this.coarsePool = 0;
        if (!this.l2Awake) this.awakenL2();
        if (this.s4Awake) this.silenceS4();
      } else {
        this.stage = 4; this.muffle = 0; this.coarsePool = 0;
        if (!this.l2Awake) this.awakenL2();
        if (!this.s4Awake) this.awakenS4();
      }
    },
    postTick() {
      this.globalTick++;
      this.syncStage();
      if (this.l2Awake) capNodes(s3PreNodes, s3Cap);
      if (this.s4Awake) capNodes(s4Nodes, s4Cap);
      if (this.coarsePool > 0 && gl) {
        const Val = gl.Val, cP = this.coarsePool;
        for (let gi = 0; gi < coarseGroups.length; gi++) {
          const g = coarseGroups[gi], n = g.length;
          let s = 0; for (let i = 0; i < n; i++) s += Val[g[i]];
          const mean = s / n;
          for (let i = 0; i < n; i++) Val[g[i]] = (1 - cP) * Val[g[i]] + cP * mean;
        }
      }
    },
  };
  // Wrap sense for Stage 1 muffled coarse 3-zone embryonic vision
  const origSense = ag.task.sense.bind(ag.task), tmp = new Float32Array(27);
  ag.task.sense = (ext, aRef) => {
    origSense(ext, aRef);
    const mf = ctrl.muffle; if (mf <= 0.001) return;
    for (let i = 0; i < 27; i++) tmp[i] = ext[i];
    for (let z = 0; z < 3; z++) {
      const k0 = z * 3;
      for (let ch = 0; ch < 3; ch++) {
        const mean = (tmp[k0 * 3 + ch] + tmp[(k0 + 1) * 3 + ch] + tmp[(k0 + 2) * 3 + ch]) / 3;
        for (let d = 0; d < 3; d++) { const idx = (k0 + d) * 3 + ch; ext[idx] = (1 - mf) * tmp[idx] + mf * mean; }
      }
    }
  };
  ctrl.silenceL2();
  ctrl.silenceS4();
  return ctrl;
}

/* ---------------- Resting Glia Preview (before clicking Run brain) ---------------- */
function buildStaticGliaPreview(brain) {
  if (!brain || !brain.pl || !(brain.pl.glia > 0)) return null;
  try {
    const net = new SA.SpikingNet(brain);
    return net.glia || null;
  } catch (e) { return null; }
}

SA.GliaViewer = {
  PRESETS: GLIA_PRESETS,
  isGliaPreset: id => !!GLIA_PRESETS[id],
  buildPresetGenome,
  makeWs9State,
  preTickWs9,
  postTickWs9,
  intercalateSpikingL2,
  makeStretchCtrl,
  applyMorphology,
  snapshotLife,
  restoreLife,
  makeShootEnv,
  buildStaticGliaPreview,
};
})();
