'use strict';
// Run 44: True Genome-Grown 4-Stage Cortical Layers (`growCell()` + `pl.devStretch`, ZERO post-growth intercalation!)
// Encodes ALL 4 cortical layers directly inside a single cellular DNA (`kind: 'cell'`):
//   - L1_wall  (band 0): direct 1-hop wall/bump reflex to L3 (zero slow working-memory echo!)
//   - L1_green (band 1) & L1_red (band 2): retinotopic visual columns (Stage 1, depth 1)
//   - L2a_green/L2k_green (bands 3-4) & L2a_red/L2k_red (bands 5-6):
//       2-cell slow-leak reverberatory working-memory columns + slow inhibitory fatigue brake (Stage 3, depth 2 unimodal)
//   - L2s_green (band 7) & L2s_red (band 8):
//       strict AND-gate 2-eye spatial coincidence detectors via 2D axon reach rSyn + CO.MIX (mixK=2, mixLeak=0.40, mixNorm=31) (Stage 4, depth 2 conjunctive)
//   - L3_Go (band 9) & L3_NoGo (band 10): excitatory/inhibitory opponent motor columns emitting chem[5]
//
// Automatically staged across development by core engine `pl.devStretch = 1500` (pure BFS discovery on g.W)
// and 100% natively recordable & watchable in "Watch a brain Grow" (`viewer.html`)!
//
// Fresh Untouched Seeds: [4501..4516] (16 seeds, 4 parallel workers)
// Arms:
//   1. GenomeGrown_4S_Stretch : True genome-grown 4-stage cortex + pl.devStretch=1500
//   2. GenomeGrown_4S_Birth   : Same genome-grown 4-stage cortex + pl.devStretch=0 (deep-from-birth control!)
//   3. Intercalated_4S_Stretch: Run 40/41 post-growth intercalated 4-stage cortex + pl.devStretch=1500 (reference!)
//   4. GenomeGrown_1Hop_T6    : Standard 1-hop T-6 baseline
// Regimes: hard_predator, flash_garden, shoot_predator_flash
//
// Usage:
//   node bugexp/run/bug_run44_genome_grown_cortex_exp.js --diag
//   node bugexp/run/bug_run44_genome_grown_cortex_exp.js

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const load = require('../js/node_load.js');

const r28Src = fs.readFileSync(path.join(__dirname, 'bug_run28_shoot_predator_exp.js'), 'utf8');
const { createSynthPlan, makeShootKit } = new Function('fs', 'path', '__dirname', 'load',
  r28Src.slice(r28Src.indexOf('const r24Src'), r28Src.indexOf('function postTickWs9Shoot')) +
  '\nreturn { createSynthPlan, makeShootKit };'
)(fs, path, __dirname, load);

const r31Src = fs.readFileSync(path.join(__dirname, 'bug_run31_lifetime_stretch_exp.js'), 'utf8');
const { intercalateSpikingL2, wrapEmbryonicMuffle } = new Function(
  r31Src.slice(r31Src.indexOf('function intercalateSpikingL2'), r31Src.indexOf('function makeStretchController')) +
  '\n' +
  r31Src.slice(r31Src.indexOf('function wrapEmbryonicMuffle'), r31Src.indexOf('function runBiophysicalDiag')) +
  '\nreturn { intercalateSpikingL2, wrapEmbryonicMuffle };'
)();

const r36Src = fs.readFileSync(path.join(__dirname, 'bug_run36_4stage_hierarchical_cortex_exp.js'), 'utf8');
const { intercalate4StageCortex } = new Function('intercalateSpikingL2',
  r36Src.slice(r36Src.indexOf('function intercalate4StageCortex'), r36Src.indexOf('function make4StageCtrl')) +
  '\nreturn { intercalate4StageCortex };'
)(intercalateSpikingL2);

function createGenomeGrown4StagePlan(SA, cfg, spec) {
  spec = spec || SA.currentEnv().spec;
  const C = Object.assign({
    oppAct: 1, oppD2: 0.50, oppSurround: 1, oppSurroundW: 1.6,
    outHomeo: 0.005, outHomeoRate: 0.35,
    actNoise: 0.20, actNoiseTau: 10,
    wIn: 28, wHid: 20,
    rpeMode: 0, rpeGamma: 0.95, rpeLambda: 0, rpeLr: 0.3, rpeGain: 1.0, rpeEps: 1.0, rpeVFloor: 1,
    lr: 0.04, tauElig: 60, aMinus: 0.3, preNorm: 56, wAnchor: 0.006,
    glia: 3, gliaDiff: 0.60, gliaConsol: 8, gliaArouse: 50, gliaFlow: 0.15, gliaCorr: 0.10, gliaCallosal: 0.75, gliaShuffle: 0,
    devStretch: 1500,
    tauMod: 2, gFood: 1.0, gPoison: 1.0, gWall: 0.0,
  }, cfg || {});

  const { CH_H, CH_NIN, CH_NO, CO, cellDefaults, defaultPlasticity, defaultChannel, spread, DEMAND_SC } = SA;
  const H = CH_H; // 10 GRN genes -> 10 anterior-morphogen thresholds -> 11 disjoint laminar bands!
  const Wg = new Array(H * CH_NIN).fill(0), R = new Array(CH_NO * (H + 1)).fill(0);
  const wg = (g, c, v) => { Wg[g * CH_NIN + c] = v; };
  const r = (o, g, v) => { R[o * (H + 1) + g] = v; };
  const rb = (o, v) => { R[o * (H + 1) + H] = v; };

  const GS = 48, h = 2 / GS, sy = j => -1 + (j + 0.5) * h;
  const lam = [0.5, 0.75, 0.3, 0.6, 0.15, 0.22, 0.3];
  const ant = y => Math.exp(-(1 - y) / lam[1]);
  const BIAS = SA.CH_NCHEM + H + 1;

  // 11 laminar bands ordered anterior (+y) to posterior (-y):
  //   0: L1_wall   (j=41, y=+0.729)
  //   1: L1_green  (j=38, y=+0.604)
  //   2: L1_red    (j=35, y=+0.479)
  //   3: L2a_green (j=31,30, y=+0.313,+0.271) — 2-cell reverberatory working memory
  //   4: L2k_green (j=29, y=+0.229)           — slow inhibitory fatigue brake
  //   5: L2a_red   (j=26,25, y=+0.104,+0.063) — 2-cell reverberatory working memory
  //   6: L2k_red   (j=24, y=+0.021)           — slow inhibitory fatigue brake
  //   7: L2s_green (j=21, y=-0.104)           — 2-eye spatial coincidence AND-gate (CO.MIX)
  //   8: L2s_red   (j=18, y=-0.229)           — 2-eye spatial coincidence AND-gate (CO.MIX)
  //   9: L3_Go     (j=11, y=-0.521)           — excitatory motor columns (RECV + PROJ + EM5)
  //  10: L3_NoGo   (j=7,  y=-0.688)           — inhibitory motor columns (RECV + PROJ + INH + EM5)
  const bounds = [
    0.5 * (sy(41) + sy(38)), // b0: +0.667
    0.5 * (sy(38) + sy(35)), // b1: +0.542
    0.5 * (sy(35) + sy(31)), // b2: +0.396
    0.5 * (sy(30) + sy(29)), // b3: +0.250
    0.5 * (sy(29) + sy(26)), // b4: +0.167
    0.5 * (sy(25) + sy(24)), // b5: +0.042
    0.5 * (sy(24) + sy(21)), // b6: -0.042
    0.5 * (sy(21) + sy(18)), // b7: -0.167
    0.5 * (sy(18) + sy(11)), // b8: -0.375
    0.5 * (sy(11) + sy(7)),  // b9: -0.604
  ];
  bounds.forEach((y, k) => {
    const gain = 6 / (ant(y) * (h / 2) / lam[1]);
    wg(k, 1, gain);
    wg(k, BIAS, -gain * ant(y));
  });

  // band(outputIdx, [v0, v1, ..., v10]): exact piecewise-constant logit per band!
  const band = (o, f) => {
    let b = f[10];
    for (let k = 0; k < 10; k++) {
      const d = (f[k] - f[k + 1]) / 2;
      r(o, k, d);
      b += d;
    }
    rb(o, b);
  };
  const logit = p => Math.log(p / (1 - p));

  for (let o = 0; o < CH_NO; o++) rb(o, -8);
  for (let k = 0; k < 7; k++) rb(k < 6 ? CO.G + k : CO.G6, 0);

  // Band order:      [ L1w, L1g, L1r, L2ag, L2kg, L2ar, L2kr, L2sg, L2sr, L3go, L3no ]
  band(CO.DIV,        [ -8,  -8,  -8,   -8,   -8,   -8,   -8,   -8,   -8,   -8,   -8 ]);
  band(CO.DIE,        [ -8,  -8,  -8,   -8,   -8,   -8,   -8,   -8,   -8,   -8,   -8 ]);
  band(CO.AXON,       [  8,   8,   8,    8,    8,    8,    8,    8,    8,    8,    8 ]);
  band(CO.INH,        [ -8,  -8,  -8,   -8,    8,   -8,    8,   -8,   -8,   -8,    8 ]);

  // Thresholds: g.thresh = -60 + 10 * sigm(THR)
  //   L1 / L3: -50 (logit +5 -> ~-50.1) or -55 (0)
  //   L2a:     -60 (logit -8 -> -60.0 mV, 10 mV gap)
  //   L2k:     -50 (logit +8 -> -50.0 mV, 20 mV gap -> ~13-tick memory packet!)
  //   L2s:     -58 (logit(0.20) = -1.386 -> -58.0 mV, exact strict AND-gate!)
  const thrL2s = logit(0.20);
  band(CO.THR,        [  0,   0,   0,   -8,    8,   -8,    8, thrL2s, thrL2s, 5,   5 ]);

  // Slow membrane leak: cellLeak(o) = 0.9 + 0.098*(o-0.1)/0.9
  //   L2a: leak = 0.992 -> o = 0.945 -> logit = +2.84
  //   L2k: leak = 0.997 -> o = 0.991 -> logit = +4.70
  const lkL2a = logit(0.945), lkL2k = logit(0.991);
  band(CO.LEAK,       [ -8,  -8,  -8, lkL2a, lkL2k, lkL2a, lkL2k, -8, -8,   -8,   -8 ]);

  // Topology, mixing, plasticity, bifurcation, projection
  band(CO.TOPO,       [  8,   8,   8,    8,    8,    8,    8,   -8,   -8,   -8,   -8 ]);
  band(CO.MIX,        [ -8,  -8,  -8,   -8,   -8,   -8,   -8,    8,    8,   -8,   -8 ]);
  band(CO.PLAST,      [  8,   8,   8,    8,   -8,    8,   -8,    8,    8,   -8,   -8 ]);
  band(CO.RECV,       [ -8,  -8,  -8,   -8,   -8,   -8,   -8,   -8,   -8,    8,    8 ]);
  band(CO.BIF,        [  8,   8,   8,    8,   -8,    8,   -8,    8,    8,   -8,   -8 ]);
  // XSYN=1 skips pre-split synapses (L1w, L2s skip intermediate bands; L1g/L1r & L2ag/L2ar have XSYN=0 to synapse down-column!)
  band(CO.XSYN,       [  8,  -8,  -8,   -8,   -8,   -8,   -8,    8,    8,   -8,   -8 ]);
  band(CO.PROJ,       [ -8,  -8,  -8,   -8,   -8,   -8,   -8,   -8,   -8,    8,    8 ]);
  band(CO.BRANCH,     [  8,   8,   8,    8, -3.5,    8, -3.5,    8,    8, -3.5, -3.5 ]);
  // Local collaterals on L2a so sibling L2a_2 connects back up to L2a_1 and down to L2k!
  band(CO.COLL,       [ -8,  -8,  -8,    1,   -8,    1,   -8,   -8,   -8,   -8,   -8 ]);
  band(CO.CLEN,       [ -8,  -8,  -8,   -8,   -8,   -8,   -8,   -8,   -8,   -8,   -8 ]);
  // L3 emits morphogen 5 (target layer for T-split parallel fibres!)
  band(CO.EM5,        [ -8,  -8,  -8,   -8,   -8,   -8,   -8,   -8,   -8,    4,    4 ]);

  // Address tags T (who I am):
  //   T0/T3: L1_wall (+bump)
  //   T1:    L1_green, L2a_green, L2s_green
  //   T2:    L1_red,   L2a_red,   L2s_red
  //   T4:    L2a_green local loop / brake target (disjoint from red!)
  //   T5:    L2a_red   local loop / brake target (disjoint from green!)
  //   T6:    L2k_green slow fatigue receiver
  //   T8:    L2k_red   slow fatigue receiver
  //   T7:    L3_Go & L3_NoGo motor receivers
  band(CO.T + 0,      [  8,  -8,  -8,   -8,   -8,   -8,   -8,   -8,   -8,   -8,   -8 ]);
  band(CO.T + 3,      [  8,  -8,  -8,   -8,   -8,   -8,   -8,   -8,   -8,   -8,   -8 ]);
  band(CO.T + 1,      [ -8,   8,  -8,    8,   -8,   -8,   -8,    8,   -8,   -8,   -8 ]);
  band(CO.T + 2,      [ -8,  -8,   8,   -8,   -8,    8,   -8,   -8,    8,   -8,   -8 ]);
  band(CO.T + 4,      [ -8,  -8,  -8,    8,   -8,   -8,   -8,   -8,   -8,   -8,   -8 ]);
  band(CO.T + 5,      [ -8,  -8,  -8,   -8,   -8,    8,   -8,   -8,   -8,   -8,   -8 ]);
  band(CO.T + 6,      [ -8,  -8,  -8,   -8,    8,   -8,   -8,   -8,   -8,   -8,   -8 ]);
  band(CO.T8,         [ -8,  -8,  -8,   -8,   -8,   -8,    8,   -8,   -8,   -8,   -8 ]);
  // L3_NoGo carries 4x higher T7 receptor density than L3_Go (matching normE=60 renormalization of 1-g0 surround!)
  const t7Go = logit(0.25);
  band(CO.T + 7,      [ -8,  -8,  -8,   -8,   -8,   -8,   -8,   -8,   -8, t7Go,    8 ]);

  // Seek tags S (whom my axon connects to, strength = wHid * dot(S, T)):
  //   wHid = 15:
  //   L1g -> L2ag (S1 = 0.40 -> +6.0 mV); L1g -> L2sg (auto-normalized by mixNorm=31 -> 15.5 each!)
  //   L1r -> L2ar (S2 = 0.40 -> +6.0 mV); L1r -> L2sr (auto-normalized by mixNorm=31 -> 15.5 each!)
  //   L2ag <-> L2ag (S4 = 0.72 -> +10.8 mV reverberatory loop); L2kg -| L2ag (S4 = 1.0, INH -> -15.0 mV reset!)
  //   L2ar <-> L2ar (S5 = 0.72 -> +10.8 mV reverberatory loop); L2kr -| L2ar (S5 = 1.0, INH -> -15.0 mV reset!)
  //   L2ag -> L2kg  (S6 = 0.015 -> +0.225 mV slow charge; 2 cells -> ~0.45 mV/substep -> ~45-65 substeps = ~12-tick packet!)
  //   L2ar -> L2kr  (S8 = 0.055 -> +0.825 mV? Wait: develop.js line 369 requires S8 > 0.05! So use S6/T6 for BOTH? Wait:
  //                  L2kg is at j=29 (+0.229) and L2kr is at j=24 (+0.021), dy = 0.208 > rSyn = 0.16!
  //                  Wait: L2ag's descending main axon passes j=24! So L2kr MUST NOT share T6 with L2kg!
  //                  And for S8 = 0.055 with wHid = 15 -> 0.825 mV -> ~25 substeps = ~5 ticks; OR use T3/S3 (free below L1_wall!) for L2kr!
  //                  YES!! T3 is ONLY on L1_wall (y=+0.729, ABOVE L2a_red), and L2a_red grows DOWNWARD (never hits L1_wall)!
  //                  So T3/S3 for L2k_red gives EXACT symmetric S3 = 0.015 -> +0.225 mV!!)
  const sL1 = logit(0.30), sRec = logit(0.54), sBrk = logit(0.0085), sPlast = logit(0.28), sNoGoOut = logit(0.90);
  band(CO.S + 1,      [ -8, sL1, -8,   -8,   -8,   -8,   -8,   -8,   -8,   -8,   -8 ]);
  band(CO.S + 2,      [ -8,  -8, sL1,  -8,   -8,   -8,   -8,   -8,   -8,   -8,   -8 ]);
  band(CO.S + 4,      [ -8,  -8,  -8, sRec,   8,   -8,   -8,   -8,   -8,    8, sNoGoOut ]); // L3_Go: 3x20=+60; L3_NoGo: 5x-18=-90!
  band(CO.S + 5,      [ -8,  -8,  -8,  -8,   -8, sRec,    8,   -8,   -8,    8, sNoGoOut ]);
  band(CO.S + 6,      [ -8,  -8,  -8, sBrk,  -8,   -8,   -8,   -8,   -8,   -8,   -8 ]);
  band(CO.S + 3,      [ -8,  -8,  -8,  -8,   -8, sBrk,   -8,   -8,   -8,   -8,   -8 ]);
  // Fix T3 on L2k_red (row 6) instead of T8!
  band(CO.T + 3,      [  8,  -8,  -8,  -8,   -8,   -8,    8,   -8,   -8,   -8,   -8 ]);
  band(CO.T8,         [ -8,  -8,  -8,  -8,   -8,   -8,   -8,   -8,   -8,   -8,   -8 ]);
  // Everyone in L1, L2a, L2s seeks L3 (tag 7) at calibrated ~1.5 mV initial plastic weight (matches normE=60 birth scale!)
  band(CO.S + 7,      [ sPlast, sPlast, sPlast, sPlast, -8, sPlast, -8, sPlast, sPlast, -8, -8 ]);

  // Axon guidance:
  //   L1, L2a, L2s: descend straight posterior (G1 = -8) with gentle chem[5] target cue (G5 = +2) so outer columns don't bow inward!
  //   L2k_green / L2k_red: ascend anterior (G1 = +5) straight up into their own L2a pair right above!
  //   L3_Go / L3_NoGo: descend to motor outputs (G3 = +5, G1 = -2)
  band(CO.G + 5,      [  2,   2,   2,   2,    0,    2,    0,    2,    2,    0,    0 ]);
  band(CO.G + 1,      [ -8,  -8,  -8,  -8,    5,   -8,    5,   -8,   -8,   -2,   -2 ]);
  band(CO.G + 3,      [  0,   0,   0,   0,    0,    0,    0,    0,    0,    5,    5 ]);

  // Initial stem-cell seeds positioned cleanly in each laminar band:
  const xs = Array.from(new Set(spec.inputs.filter(c => c.group && c.group.startsWith('eye-')).map(c => c.at[0]))).sort((a, b) => a - b);
  const eyeX = xs.length >= 3 ? xs : spread(9, -0.9, 0.9);
  const midX = []; for (let i = 0; i + 1 < eyeX.length; i++) midX.push(0.5 * (eyeX[i] + eyeX[i + 1]));

  const seeds = [];
  // L1: wall (j=41), green (j=38), red (j=35)
  for (const x of eyeX) seeds.push([x, sy(41)]);
  for (const x of eyeX) seeds.push([x, sy(38)]);
  for (const x of eyeX) seeds.push([x, sy(35)]);
  // L2a_green pair (j=31,30) + L2k_green (j=29)
  for (const x of eyeX) { seeds.push([x, sy(31)]); seeds.push([x, sy(30)]); seeds.push([x, sy(29)]); }
  // L2a_red pair (j=26,25) + L2k_red (j=24)
  for (const x of eyeX) { seeds.push([x, sy(26)]); seeds.push([x, sy(25)]); seeds.push([x, sy(24)]); }
  // L2s_green (j=21) & L2s_red (j=18) at exact midpoints between adjacent rays!
  for (const x of midX) seeds.push([x, sy(21)]);
  for (const x of midX) seeds.push([x, sy(18)]);
  // L3_Go (j=11: 9 cells = 3 per motor -> +60 mV) & L3_NoGo (j=7,6: 15 cells = 5 per motor -> -90 mV), centered around [-0.5, 0, +0.5]!
  for (const x of spread(9, -0.70, 0.70)) seeds.push([x, sy(11)]);
  for (const x of spread(9, -0.70, 0.70)) seeds.push([x, sy(7)]);
  for (const x of [-0.62, -0.38, -0.08, 0.08, 0.38, 0.62]) seeds.push([x, sy(6)]);

  const sc = Object.assign(cellDefaults(), DEMAND_SC, {
    grid: GS, pDiv: 0.0, maxCells: seeds.length + 32,
    eyeReach: 0.56, rIn: 0.08, rSyn: 0.26, axonStart: 0.15, axonLen: 120, coneSpeed: 2,
    trophMin: 0.001, trophHid: 0.3, wIn: C.wIn, wHid: C.wHid,
    normE: 0, normI: 0, // preserve exact intra-cortical L2a/L2k biophysics; L2s uses mixNorm=31, plastic uses preNorm=56!
    theta: 0.006,       // allows slow 0.17 mV L2a->L2k fatigue synapse while keeping off-tags (-8 logit -> 0.0003) strictly 0!
    satisfy: 2, topoW: 0.032, topoSnap: 1, branchMax: 80,
    hunger: 0, hungerRelax: 0, demand: 0, demandRelax: 0, plastRecv: 1, bifAt: 0.16,
    afferent: 0, homeoRate: 0, hebb: 0, pruneFrac: 0,
    mixK: 2, mixNorm: 31.0, mixLeak: 0.40,
    uniformTile: 0, topoProj: 0, oppSurround: C.oppSurround, oppSurroundW: C.oppSurroundW,
  });

  const pl = Object.assign(defaultPlasticity(), {
    uni: 0, teach: 0, lr: C.lr, tauPre: 10, tauPost: 10, aMinus: C.aMinus, tauElig: C.tauElig,
    preNorm: C.preNorm, wAnchor: C.wAnchor, actNoise: C.actNoise, actNoiseTau: C.actNoiseTau,
    outHomeo: C.outHomeo, outHomeoRate: C.outHomeoRate,
    rpe: 1, rpeMode: C.rpeMode, rpeGamma: C.rpeGamma, rpeLambda: C.rpeLambda, rpeLr: C.rpeLr,
    rpeGain: C.rpeGain, rpeSrc: 0, rpeEps: C.rpeEps, rpeVFloor: C.rpeVFloor,
    oppAct: 1, oppD2: C.oppD2,
    glia: C.glia, gliaDiff: C.gliaDiff, gliaConsol: C.gliaConsol, gliaArouse: C.gliaArouse,
    gliaFlow: C.gliaFlow, gliaCorr: C.gliaCorr, gliaCallosal: C.gliaCallosal, gliaShuffle: C.gliaShuffle,
    devStretch: C.devStretch,
  });

  const ch = [Object.assign(defaultChannel(), { gFood: C.gFood, gPoison: C.gPoison, gWall: C.gWall, tauMod: C.tauMod })];
  return { kind: 'cell', Wg, R, lam, seeds, s0: new Array(H).fill(0), sc, pl, nCh: 1, ch, seed: 42, locked: false, label: 'GenomeGrown_4S' };
}

function runGenomeDiag(SA) {
  console.log('=== RUN 44 BIOPHYSICAL & ANATOMICAL DIAGNOSTIC (100% Native growCell) ===');
  const E = SA.setEnv('bug', { task: 'hard', sotaPhysics: false, episodeTicks: 200 });
  const genome = createGenomeGrown4StagePlan(SA, {}, E.spec);
  const br = SA.growCell(genome, { seed: 4501, spec: E.spec, record: true });
  const net = new SA.SpikingNet(br);
  const N = br.N, nIn = br.nIn, o0 = nIn + br.nHid;

  // Categorize grown neurons by y-coordinate band
  const bands = { L1w: [], L1g: [], L1r: [], L2ag: [], L2kg: [], L2ar: [], L2kr: [], L2sg: [], L2sr: [], L3go: [], L3no: [] };
  for (let i = nIn; i < o0; i++) {
    const y = br.pos[i][1];
    if (y > 0.667) bands.L1w.push(i);
    else if (y > 0.542) bands.L1g.push(i);
    else if (y > 0.396) bands.L1r.push(i);
    else if (y > 0.250) bands.L2ag.push(i);
    else if (y > 0.167) bands.L2kg.push(i);
    else if (y > 0.042) bands.L2ar.push(i);
    else if (y > -0.042) bands.L2kr.push(i);
    else if (y > -0.167) bands.L2sg.push(i);
    else if (y > -0.375) bands.L2sr.push(i);
    else if (y > -0.604) bands.L3go.push(i);
    else bands.L3no.push(i);
  }
  console.log('Grown survival counts:', Object.fromEntries(Object.entries(bands).map(([k, v]) => [k, v.length])), 'total nHid=', br.nHid);
  console.log('pl.devStretch BFS auto-discovery:', net.dStr ? { s3All: net.dStr.s3All.length, s3Pre: net.dStr.s3Pre.length, s4All: net.dStr.s4All.length, s4Pre: net.dStr.s4Pre.length } : 'NONE');

  // Check L2s strict 2-input wiring & weights
  const sDeg = bands.L2sg.concat(bands.L2sr).map(i => {
    let n = 0, sw = 0;
    for (let a = nIn; a < o0; a++) { const w = br.W[a * N + i]; if (w > 0) { n++; sw += w; } }
    return { n, sw: +sw.toFixed(1), lk: +br.leak[i].toFixed(2), th: +br.thresh[i].toFixed(1) };
  });
  console.log('L2s sample (first 4):', sDeg.slice(0, 4), 'all deg===2:', sDeg.every(x => x.n === 2));

  // Check L3 -> Output total weights
  const outW = [];
  for (let m = 0; m < br.nOut; m++) {
    let e = 0, inh = 0;
    for (let a = nIn; a < o0; a++) { const w = br.W[a * N + o0 + m]; if (w > 0) e += w; else if (w < 0) inh += w; }
    outW.push({ m, pos: +e.toFixed(1), neg: +inh.toFixed(1) });
  }
  console.log('L3 -> Output weights:', outW);

  // Biophysical test 1 (adult awake: devStretch=0): L2a flash working-memory packet (8-tick flash on green ray 4 -> measure post-flash spikes & decay!)
  const brAwake = SA.growCell(createGenomeGrown4StagePlan(SA, { devStretch: 0 }, E.spec), { seed: 4501, spec: E.spec });
  const netTest = new SA.SpikingNet(brAwake);
  SA.params.plasticity = false;
  let flashSpk = 0, post1_15 = 0, post16_35 = 0, post36_60 = 0;
  const gRay4 = 4 * 3 + 1; // eye4_food
  const l2aSet = new Set(bands.L2ag);
  for (let tick = 0; tick < 70; tick++) {
    netTest.ext.fill(0);
    if (tick < 8) netTest.ext[gRay4] = 28;
    for (let s = 0; s < 5; s++) {
      netTest.step();
      for (const i of l2aSet) if (netTest.spiked[i]) {
        if (tick < 8) flashSpk++;
        else if (tick < 23) post1_15++;
        else if (tick < 43) post16_35++;
        else post36_60++;
      }
    }
  }
  console.log('L2a working-memory packet (8-tick flash on green ray 4):', { flashSpk, post1_15, post16_35, post36_60 });

  // Biophysical test 2 (adult awake): L2s strict AND-gate (1 ray vs 2 adjacent rays on green rays 4 & 5)
  const netS1 = new SA.SpikingNet(brAwake), netS2 = new SA.SpikingNet(brAwake);
  let spk1Ray = 0, spk2Ray = 0;
  const l2sSet = new Set(bands.L2sg);
  for (let tick = 0; tick < 10; tick++) {
    netS1.ext.fill(0); netS1.ext[4 * 3 + 1] = 28;
    netS2.ext.fill(0); netS2.ext[4 * 3 + 1] = 28; netS2.ext[5 * 3 + 1] = 28;
    for (let s = 0; s < 5; s++) {
      netS1.step(); netS2.step();
      for (const i of l2sSet) { if (netS1.spiked[i]) spk1Ray++; if (netS2.spiked[i]) spk2Ray++; }
    }
  }
  console.log('L2s strict 2-eye AND-gate:', { spk1Ray, spk2Ray });
  console.log('DevModel viewer check:', (() => { const m = br.devLog ? { cells: br.devLog.cells.length, syn: br.devLog.syn.n, T: br.devLog.T } : null; return m; })());
}

function runLife(SA, kit, arm, seed, regime) {
  const nRounds = 8, ticks = 1500;
  let E;
  if (regime === 'shoot_predator_flash') {
    E = kit.makeShootEnv(true, 'flash');
  } else if (regime === 'flash_garden') {
    const baseP = SA.recommendedEnvParams('bug', { task: 'flash' }, ['task']);
    const base = SA.setEnv('bug', Object.assign({}, baseP, { task: 'flash', sotaPhysics: false, episodeTicks: ticks }));
    E = Object.assign({}, base, { def: Object.assign({}, base.def, { create: (sd, p) => new SA.bug.World(sd, p, SA.bug.GARDEN) }) });
  } else {
    E = SA.setEnv('bug', { task: 'hard', sotaPhysics: false, episodeTicks: ticks });
  }

  let genome, brain, useStretch = false;
  if (arm === 'GenomeGrown_4S_Stretch' || arm === 'GenomeGrown_4S_Birth') {
    useStretch = arm === 'GenomeGrown_4S_Stretch';
    genome = createGenomeGrown4StagePlan(SA, { devStretch: useStretch ? 1500 : 0 }, E.spec);
    brain = SA.growCell(genome, { seed: seed * 31 + 7, spec: E.spec });
  } else {
    useStretch = arm === 'Intercalated_4S_Stretch';
    const planCfg = {
      oppSurround: 1, oppSurroundW: 1.6,
      wAnchor: 0.006, preNorm: 56, lr: 0.04, oppD2: 0.50,
      actNoise: 0.20, outHomeoRate: 0.35,
      glia: 3, gliaDiff: 0.60, gliaConsol: 8, gliaArouse: 50,
      gliaFlow: 0.15, gliaCorr: 0.10, gliaCallosal: 0.75, gliaShuffle: 0, gWall: 0.0,
    };
    genome = createSynthPlan(SA, planCfg, E.spec);
    genome.pl.gliaCorr = 0.10; genome.pl.gliaCallosal = 0.75;
    genome.pl.devStretch = useStretch ? 1500 : 0;
    const baseBrain = SA.growCell(genome, { seed: seed * 31 + 7, spec: E.spec });
    brain = useStretch ? intercalate4StageCortex(SA, baseBrain, E.spec, { objMemOnly: true, addSpatial: true, addSlowVel: false }) : baseBrain;
  }

  SA.params.plasticity = true;
  let savedWs = null, savedW0 = null, savedGlia = null, savedThr = null, savedOutBias = null, savedDStr = null;
  let score = 0, r14 = 0, r58 = 0, food = 0, poison = 0, caught = 0, stuns = 0, stuck = 0;

  for (let r = 0; r < nRounds; r++) {
    const ag = new SA.Agent(genome, seed * 100 + r, brain, E);
    if (savedWs) {
      ag.net.ws.set(savedWs); ag.net.w0.set(savedW0);
      if (savedGlia && ag.net.glia) {
        const g = ag.net.glia, s = savedGlia;
        g.Val.set(s.Val); g.z.set(s.z); g.xPrev.set(s.xPrev); g.Vprev = s.Vprev;
        g.Ca.set(s.Ca); g.CaPrev.set(s.CaPrev); g.novel = s.novel; g.uT.set(s.uT); g.E.set(s.E); g.meanGate = s.meanGate;
        if (s.corr && g.corr) { g.corr.mu.set(s.corr.mu); g.corr.va.set(s.corr.va); g.corr.pCov.set(s.corr.pCov); g.corr.pGate.set(s.corr.pGate); g.corr.ticks = s.corr.ticks; }
      }
      if (savedThr && ag.net.thr) ag.net.thr.set(savedThr);
      if (savedOutBias && ag.net.outBias) ag.net.outBias.set(savedOutBias);
      if (savedDStr && ag.net.dStr) { ag.net.dStr.tick = savedDStr.tick; ag.net.dStr.s3Awake = savedDStr.s3Awake; ag.net.dStr.s4Awake = savedDStr.s4Awake; }
    }
    if (useStretch) {
      wrapEmbryonicMuffle(ag, () => {
        const gt = r * ticks + ag.t;
        if (gt < 1500) return 0.75;
        if (gt < 2000) return 0.75 * (1 - (gt - 1500) / 500);
        return 0;
      });
    }
    for (let t = 0; t < ticks; t++) {
      if (ag.net.outBias && ag.net.outBias.length > 3) ag.net.outBias[3] = 0;
      ag.tick();
    }
    const st = ag.task.stats();
    const sc = st.score != null ? st.score : ag.task.score();
    score += sc; if (r < 4) r14 += sc; else r58 += sc;
    food += st.food || 0; poison += st.poison || 0; caught += st.caught || 0; stuns += st.stuns || 0; stuck += st.stuck || 0;

    savedWs = Float32Array.from(ag.net.ws); savedW0 = Float32Array.from(ag.net.w0);
    if (ag.net.thr) savedThr = Float32Array.from(ag.net.thr);
    if (ag.net.outBias) savedOutBias = Float32Array.from(ag.net.outBias);
    if (ag.net.dStr) savedDStr = { tick: ag.net.dStr.tick, s3Awake: ag.net.dStr.s3Awake, s4Awake: ag.net.dStr.s4Awake };
    if (ag.net.glia) {
      const g = ag.net.glia;
      savedGlia = {
        Val: Float32Array.from(g.Val), z: Float32Array.from(g.z), xPrev: Float32Array.from(g.xPrev), Vprev: g.Vprev,
        Ca: Float32Array.from(g.Ca), CaPrev: Float32Array.from(g.CaPrev), novel: g.novel, uT: Float32Array.from(g.uT), E: Float32Array.from(g.E), meanGate: g.meanGate,
        corr: g.corr ? { mu: Float32Array.from(g.corr.mu), va: Float32Array.from(g.corr.va), pCov: Float32Array.from(g.corr.pCov), pGate: Float32Array.from(g.corr.pGate), ticks: g.corr.ticks } : null,
      };
    }
  }
  return { seed, score, r14, r58, food, poison, caught, stuns, stuckPct: (100 * stuck) / (nRounds * ticks) };
}

const ARMS = ['GenomeGrown_4S_Stretch', 'GenomeGrown_4S_Birth', 'Intercalated_4S_Stretch', 'GenomeGrown_1Hop_T6'];
const REGIMES = ['hard_predator', 'flash_garden', 'shoot_predator_flash'];

const args = process.argv.slice(2);
if (args.includes('--diag')) {
  const SA = load();
  runGenomeDiag(SA);
  process.exit(0);
}

const workerArg = args.find(a => a.startsWith('--worker='));
if (workerArg) {
  const payload = JSON.parse(workerArg.slice(9));
  const SA = load(), kit = makeShootKit(SA);
  const res = {};
  for (const reg of REGIMES) {
    res[reg] = {};
    for (const arm of ARMS) res[reg][arm] = payload.seeds.map(sd => runLife(SA, kit, arm, sd, reg));
  }
  fs.writeFileSync(payload.outFile, JSON.stringify(res));
  process.exit(0);
}

const SEEDS = Array.from({ length: 16 }, (_, i) => 4551 + i);
const nWorkers = 4;
const chunks = Array.from({ length: nWorkers }, () => []);
SEEDS.forEach((s, i) => chunks[i % nWorkers].push(s));
const avg = (a, fn) => a.reduce((s, x) => s + fn(x), 0) / a.length;

console.log('=== RUN 44b: CALIBRATED T7-BALANCED TRUE GENOME-GROWN 4-STAGE CORTEX (`growCell` + `pl.devStretch`, 16 untouched seeds 4551..4566, 4 workers) ===');

const tmpFiles = [];
const procs = chunks.map((seeds, wi) => new Promise((resolve, reject) => {
  const outFile = path.join(__dirname, `_r44_tmp_${process.pid}_${wi}.json`);
  tmpFiles.push(outFile);
  const child = spawn(process.execPath, [__filename, '--worker=' + JSON.stringify({ seeds, outFile })], { stdio: ['ignore', 'pipe', 'inherit'] });
  child.on('exit', code => code === 0 ? resolve(JSON.parse(fs.readFileSync(outFile, 'utf8'))) : reject(new Error('worker ' + wi + ' exit ' + code)));
}));

Promise.all(procs).then(parts => {
  for (const f of tmpFiles) try { fs.unlinkSync(f); } catch (e) {}
  const out = { timestamp: new Date().toISOString(), seeds: SEEDS, results: {} };
  const wins = (a, b) => a.filter((x, i) => x.score > b[i].score).length;

  for (const reg of REGIMES) {
    console.log(`\n--- REGIME: ${reg} ---`);
    out.results[reg] = {};
    for (const arm of ARMS) {
      const rows = [].concat(...parts.map(p => p[reg][arm])).sort((a, b) => a.seed - b.seed);
      out.results[reg][arm] = {
        score: avg(rows, x => x.score), r14: avg(rows, x => x.r14), r58: avg(rows, x => x.r58),
        food: avg(rows, x => x.food), poison: avg(rows, x => x.poison), caught: avg(rows, x => x.caught),
        stuns: avg(rows, x => x.stuns), stuckPct: avg(rows, x => x.stuckPct), rows,
      };
      const s = out.results[reg][arm];
      console.log(`${arm.padEnd(24)} | scr=${s.score.toFixed(1).padStart(6)} (R14:${s.r14.toFixed(1).padStart(5)} R58:${s.r58.toFixed(1).padStart(5)}) | f=${s.food.toFixed(1).padStart(4)} p=${s.poison.toFixed(1).padStart(4)} cgt=${s.caught.toFixed(1).padStart(3)} stun=${s.stuns.toFixed(1).padStart(3)} | stk=${s.stuckPct.toFixed(1)}%`);
    }
    const ggS = out.results[reg].GenomeGrown_4S_Stretch.rows;
    const ggB = out.results[reg].GenomeGrown_4S_Birth.rows;
    const icS = out.results[reg].Intercalated_4S_Stretch.rows;
    const t6  = out.results[reg].GenomeGrown_1Hop_T6.rows;
    console.log(`  Wins: GenomeGrown_4S vs Birth=${wins(ggS, ggB)}/16 | vs Intercalated=${wins(ggS, icS)}/16 | vs 1Hop_T6=${wins(ggS, t6)}/16`);
  }

  const outPath = path.join(__dirname, 'bug_run44b_genome_grown_calibrated_results.json');
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
  console.log('\nSaved Run 44b results to', outPath);
}).catch(err => { console.error(err); process.exit(1); });
