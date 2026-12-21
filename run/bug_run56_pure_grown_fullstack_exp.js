'use strict';
// Run 56: Pure Grown Full-Stack Benchmark (100% Grown Lines Only — Zero Hand-Wiring, Zero Intercalation!)
// Follows Travis & GrokBot's Grown-Only Progress Rule (Nov 30, 2026):
//   - Evaluates our verified task-agnostic core engine physiology rules (pl.glia, pl.devStretch, pl.attnWta,
//     pl.achSwitch, pl.gliaResetGate / MMP-9 reopening) strictly on 100% GROWN lines (pure growCell() only!):
//       1. WallScaff_0W_Base   : 7% wall + 0% visual birth wires (~17% sparse carved live)
//       2. WallScaff_0W_Full   : WallScaff_0W + pl.attnWta=1.0 + Run 39 MMP-9 structural CP reopening
//       3. WS9_0W_Base         : 100% pure 0-wire birth embryo (0% birth wires everywhere -> ~23% carved live)
//       4. WS9_0W_Full         : Pure 0-wire WS-9 + pl.attnWta=1.0 + Run 39 MMP-9 structural CP reopening
//       5. GenomeGrown_4S_Base : 100% native growCell() 11-band 4-stage DNA (Run 44b, pl.devStretch=1500 only)
//       6. GenomeGrown_4S_Full : 100% native growCell() 11-band 4-stage DNA + devStretch=1500 + attnWta=1.0 + achSwitch=1.0 + gliaResetGate=0.85
//   - Hand-built baselines included STRICTLY as reference yardsticks to beat (NOT progress):
//       7. Yardstick_v3h       : Frozen hand-designed v3h reference
//       8. Yardstick_T6        : Hand-built 1-Hop Glia T-6 reference
//
// Regimes (12 rounds = 18,000 ticks):
//   - normal_c0     : Stable foraging (verifies 0% stable loss & peak score)
//   - flip_c0_c1    : Mid-life 180-deg color flip at Round 5 (tests reversal / wrong-color resilience)
//   - hard_predator : Drifting items + chasing predator
//   - flash_garden  : 12-room dark/flash memory maze
//
// Fresh Antigravity Seed Block (100% outside GrokBot's [5501..5999]):
//   --diag   : smoke seed 101 (4 rounds)
//   --screen : Gate 2 — 4 fresh seeds [6101..6104], 4 workers
//   default  : Gate 3 — 16 fresh seeds [6105..6120], 4 workers

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const load = require('../js/node_load.js');

const r24Src = fs.readFileSync(path.join(__dirname, 'bug_run24_grand_synthesis_exp.js'), 'utf8');
const { createSynthPlan, makeGrandState, preTickGrand, postTickGrand } = new Function('fs', 'path', '__dirname',
  r24Src.slice(r24Src.indexOf('const r14Src'), r24Src.indexOf('function runLifetimeR24')) +
  '\nreturn { createSynthPlan, makeGrandState, preTickGrand, postTickGrand };'
)(fs, path, __dirname);

const r44Src = fs.readFileSync(path.join(__dirname, 'bug_run44_genome_grown_cortex_exp.js'), 'utf8');
const { createGenomeGrown4StagePlan } = new Function(
  r44Src.slice(r44Src.indexOf('function createGenomeGrown4StagePlan'), r44Src.indexOf('function runGenomeDiag')) +
  '\nreturn { createGenomeGrown4StagePlan };'
)();

const WS9_CFG = {
  eMat: 24, mStart: 0.15, wCD47: 4.5,
  gliaCallosal: 0.75, gliaFlow: 0.0, gliaSharp: 0.0, gliaCorr: 0.0,
  callosalStig: 0.60, myelinGain: 0.20,
  devGWall: 0.0, keepFrac: 0.25, adultPreNorm: 36, pnnAnchor: 0.004,
};

// Pure growCell() WallScaff/WS-9 0-wire controller (ZERO post-growth intercalation!)
function makePure0WireCtrl(SA, net, brain, useWallScaff, seed) {
  const N = brain.N, W = brain.W, pl = net.plastic;
  // Discover dorsal wall-driven L1 cells strictly from grown W (inputs 0,3,6,...,24 & bump 28,29,30)
  const wallNodes = new Set();
  const wallIns = [0, 3, 6, 9, 12, 15, 18, 21, 24, 28, 29, 30];
  for (let i = brain.nIn; i < brain.nIn + brain.nHid; i++) {
    let wIn = 0, visIn = 0;
    for (const u of wallIns) if (u < brain.nIn && W[u * N + i] > 0) wIn += W[u * N + i];
    for (let k = 0; k < 9; k++) {
      if (W[(k * 3 + 1) * N + i] > 0) visIn += W[(k * 3 + 1) * N + i];
      if (W[(k * 3 + 2) * N + i] > 0) visIn += W[(k * 3 + 2) * N + i];
    }
    if (wIn > 0 && visIn === 0) wallNodes.add(i);
  }

  const savedWallWs = new Float32Array(pl.length);
  const savedWallW0 = new Float32Array(pl.length);
  if (useWallScaff) {
    for (let q = 0; q < pl.length; q++) {
      const k = pl[q];
      if (wallNodes.has(net.pres[k])) { savedWallWs[q] = net.ws[k]; savedWallW0[q] = net.w0[k]; }
    }
  }
  const ws9 = makeGrandState(SA, net, 'grand', WS9_CFG, seed);

  // Restore wall-only scaffold synapses if WallScaff_0W (visual green/red stay 100% 0-wire at birth!)
  const wallLamSet = new Uint8Array(ws9.nL);
  if (useWallScaff) {
    for (let L = 0; L < ws9.nL; L++) {
      let wCnt = 0;
      for (const cid of ws9.lamCells[L]) if (wallNodes.has(cid)) wCnt++;
      if (wCnt > 0 && wCnt * 2 >= ws9.lamCells[L].length) {
        wallLamSet[L] = 1;
        ws9.lamMat[L] = 1.0;
        ws9.lamEvid[L] = WS9_CFG.eMat;
      }
    }
    let act = 0;
    for (let q = 0; q < pl.length; q++) {
      const k = pl[q];
      if (wallNodes.has(net.pres[k])) {
        ws9.mask[q] = 1;
        net.prunedMask[k] = 0;
        net.ws[k] = savedWallWs[q];
        net.w0[k] = savedWallW0[q];
      }
      if (ws9.mask[q]) act++;
    }
    ws9.activeWires = act;
  }

  // Local MMP-9 structural critical-period reopening (Run 39, purely from net.glia.mmp!)
  const gl = net.glia;
  const lamGliaTiles = Array.from({ length: ws9.nL }, () => []);
  const lamWs9Tiles = Array.from({ length: ws9.nL }, () => []);
  const cellToLam = new Int32Array(net.N).fill(-1);
  for (let L = 0; L < ws9.nL; L++) for (const cid of ws9.lamCells[L]) cellToLam[cid] = L;
  if (gl) {
    for (let L = 0; L < ws9.nL; L++) {
      const seenG = new Set(), seenW = new Set();
      for (const cid of ws9.lamCells[L]) {
        const tg = gl.cellStateTile[cid];
        if (tg >= 0 && !seenG.has(tg)) { seenG.add(tg); lamGliaTiles[L].push(tg); }
      }
      for (let a = 0; a < ws9.nS; a++) {
        const cs = ws9.tCells[a];
        if (cs.length && cellToLam[cs[0]] === L && !seenW.has(a)) { seenW.add(a); lamWs9Tiles[L].push(a); }
      }
    }
  }
  const mmpInt = new Float32Array(ws9.nL);
  const cooldown = new Int32Array(ws9.nL);
  const decay = Math.exp(-1 / 220);
  let reopenCount = 0;

  return {
    ws9, wallLamSet, mmpInt, cooldown,
    getReopens: () => reopenCount,
    setReopens: v => { reopenCount = v; },
    stepReopen(enabled) {
      if (!enabled || !gl || !gl.mmp) return;
      const mmp = gl.mmp, Val = gl.Val, nZ = ws9.nZ;
      for (let L = 0; L < ws9.nL; L++) {
        if (cooldown[L] > 0) cooldown[L]--;
        if (wallLamSet[L]) continue;
        const gTiles = lamGliaTiles[L];
        let over = 0;
        for (let i = 0; i < gTiles.length; i++) { const mv = mmp[gTiles[i]]; if (mv > 0.35) over += (mv - 0.35); }
        mmpInt[L] = mmpInt[L] * decay + (gTiles.length ? over / gTiles.length : 0) * 0.055;
        if (cooldown[L] === 0 && ws9.lamMat[L] >= 0.70 && mmpInt[L] >= 1.0) {
          mmpInt[L] = 0; cooldown[L] = 450; reopenCount++;
          ws9.lamMat[L] = 0.12; ws9.lamEvid[L] = WS9_CFG.eMat * 0.12;
          for (const aG of gTiles) { Val[aG] *= 0.25; mmp[aG] = 0; }
          for (const aW of lamWs9Tiles[L]) {
            for (let z = 0; z < nZ; z++) { ws9.corr[aW * nZ + z] *= 0.15; ws9.trail[aW * nZ + z] *= 0.15; }
          }
          for (const q of ws9.lamSyns[L]) {
            const k = pl[q];
            ws9.my[q] = 0; ws9.mask[q] = 0; net.prunedMask[k] = 1; net.ws[k] = 0; net.elig[k] = 0;
          }
          let cnt = 0; for (let q = 0; q < pl.length; q++) if (ws9.mask[q]) cnt++;
          ws9.activeWires = cnt;
        }
      }
    },
  };
}

function runPureGrownLife(SA, arm, seed, regime, nRounds = 12, experiment) {
  const ticks = 1500;
  let E;
  if (regime === 'flash_garden') {
    const baseP = SA.recommendedEnvParams('bug', { task: 'flash' }, ['task']);
    const base = SA.setEnv('bug', Object.assign({}, baseP, { task: 'flash', sotaPhysics: false, episodeTicks: ticks }));
    E = Object.assign({}, base, { def: Object.assign({}, base.def, { create: (sd, p) => new SA.bug.World(sd, p, SA.bug.GARDEN) }) });
  } else if (regime === 'hard_predator' || regime === 'lab_hard' || regime === 'arena_predator') {
    E = SA.setEnv('bug', { task: 'hard', sotaPhysics: false, episodeTicks: ticks });
    if (regime === 'arena_predator') E = { ...E, def: { ...E.def, create: (sd, p) => new SA.bug.World(sd, p, SA.bug.GARDEN) } };
  } else {
    E = SA.setEnv('bug', { task: 'normal', randomValence: true, sotaPhysics: false, episodeTicks: ticks });
  }

  const is0W = arm.startsWith('WallScaff_0W_') || arm.startsWith('WS9_0W_');
  const useWallScaff = arm.startsWith('WallScaff_0W_');
  const isFull = arm.endsWith('_Full');
  const isG4S = arm.startsWith('GenomeGrown_4S_');
  const isV3h = arm === 'Yardstick_v3h';

  let genome;
  if (isV3h) {
    genome = SA.PLANS.v3h.make();
  } else if (isG4S) {
    genome = createGenomeGrown4StagePlan(SA, { devStretch: 1500 }, E.spec);
    if (isFull) {
      genome.pl.attnWta = 1.0;
      genome.pl.achSwitch = 1.0;
      genome.pl.gliaReset = 4.0;
      genome.pl.gliaResetGate = 0.85;
    }
  } else if (is0W) {
    const planCfg = Object.assign({}, WS9_CFG, {
      oppSurround: useWallScaff ? 1 : 0, oppSurroundW: useWallScaff ? 1.6 : 0,
      wAnchor: 0.004, preNorm: 36, lr: 0.04, oppD2: 0.50,
      actNoise: 0.35, outHomeoRate: 0.35,
      glia: 3, gliaCorr: 0.0, gliaCallosal: 0.75, gliaFlow: 0.0,
      gliaReset: isFull ? 2.2 : 0.0, gliaShuffle: 0, gWall: 0.0,
    });
    genome = createSynthPlan(SA, planCfg, E.spec);
    genome.pl.gliaCorr = 0.0; genome.pl.gliaCallosal = 0.75;
    genome.pl.gliaReset = isFull ? 2.2 : 0.0;
    genome.pl.attnWta = isFull ? 1.0 : 0.0;
  } else {
    // Yardstick_T6 (reference only!)
    const planCfg = {
      oppSurround: 1, oppSurroundW: 1.6,
      wAnchor: 0.006, preNorm: 56, lr: 0.04, oppD2: 0.50,
      actNoise: 0.20, outHomeoRate: 0.35,
      glia: 3, gliaDiff: 0.60, gliaConsol: 8, gliaArouse: 50,
      gliaFlow: 0.15, gliaCorr: 0.10, gliaCallosal: 0.75, gliaShuffle: 0, gWall: 0.0,
    };
    genome = createSynthPlan(SA, planCfg, E.spec);
    genome.pl.gliaCorr = 0.10; genome.pl.gliaCallosal = 0.75;
  }

  if (experiment && arm === 'Yardstick_T6') {
    Object.assign(genome.pl, { progLearn: experiment.gain, progShuffle: Number(experiment.shuffle) });
  }
  if (experiment && is0W) {
    Object.assign(genome.pl, { gliaArouse: 0, actNoiseS: 0,
      progLearn: experiment.gain, progShuffle: Number(experiment.shuffle) });
    if (experiment.fixedNoise !== undefined) genome.pl.actNoise = experiment.fixedNoise;
    if (experiment.maturation !== undefined) genome.pl.progMature = experiment.maturation;
  }
  // 100% pure growCell() — ZERO post-growth intercalation!
  const brain = SA.growCell(genome, { seed: seed * 31 + 7, spec: E.spec });
  SA.params.plasticity = !isV3h;

  let savedWs = null, savedW0 = null, savedPruned = null, savedGlia = null, savedThr = null, savedOutBias = null, savedDStr = null, savedWs9 = null, savedReop = null;
  let score = 0, r14 = 0, r58 = 0, r912 = 0, food = 0, poison = 0, caught = 0, stuck = 0, wirePct = 100, opens = 0;
  let wallPin = 0, spin = 0, signal = 0, effective = 0, progressDw = 0;
  let progressMaturation;
  let tracedDw = 0, immatureDw = 0, matureDw = 0, unchangedAtEndDw = 0;

  for (let r = 0; r < nRounds; r++) {
    let arenaSeed;
    if (regime === 'flip_c0_c1') arenaSeed = ((seed * 100 + r) * 2) + (r >= 4 ? 1 : 0);
    else if (regime === 'normal_c0') arenaSeed = (seed * 100 + r) * 2;
    else if (regime === 'lab_swapped') arenaSeed = (seed * 100 + r) * 2 + 1;
    else arenaSeed = seed * 100 + r;

    const ag = new SA.Agent(genome, arenaSeed, brain, E);
    if (regime === 'flip_c0_c1') ag.task.greenIsFood = r < 4;
    else if (regime === 'normal_c0') ag.task.greenIsFood = true;
    else if (regime === 'lab_swapped') ag.task.greenIsFood = false;

    const c0w = is0W ? makePure0WireCtrl(SA, ag.net, brain, useWallScaff, seed) : null;
    const trace = experiment?.traceWeights && c0w && ag.net.prog;
    const changed = trace ? new Float32Array(ag.net.ws.length) : null;
    const prior = trace ? ag.net.ws.slice() : null;
    const beforeProgress = trace ? ag.net.ws.slice() : null;
    if (trace) {
      const update = ag.net.progLearnStep;
      ag.net.progLearnStep = function (position, synapses) {
        beforeProgress.set(this.ws);
        const total = update.call(this, position, synapses);
        for (const k of synapses) changed[k] = Math.abs(this.ws[k] - beforeProgress[k]);
        return total;
      };
    }

    if (savedWs && !isV3h) {
      ag.net.ws.set(savedWs); ag.net.w0.set(savedW0);
      if (savedPruned && ag.net.prunedMask) ag.net.prunedMask.set(savedPruned);
      if (savedGlia && ag.net.glia) {
        const g = ag.net.glia, s = savedGlia;
        g.Val.set(s.Val); g.z.set(s.z); g.xPrev.set(s.xPrev); g.Vprev = s.Vprev;
        g.Ca.set(s.Ca); g.CaPrev.set(s.CaPrev); g.novel = s.novel; g.uT.set(s.uT); g.E.set(s.E); g.meanGate = s.meanGate;
        if (s.mmp && g.mmp) g.mmp.set(s.mmp);
        if (s.mmpEff && g.mmpEff) g.mmpEff.set(s.mmpEff);
        if (s.mmpLam && g.mmpLam) { g.mmpLam.int.set(s.mmpLam.int); g.mmpLam.cool.set(s.mmpLam.cool); g.mmpLam.opens = s.mmpLam.opens; }
        if (s.corr && g.corr) { g.corr.mu.set(s.corr.mu); g.corr.va.set(s.corr.va); g.corr.pCov.set(s.corr.pCov); g.corr.pGate.set(s.corr.pGate); g.corr.ticks = s.corr.ticks; }
      }
      if (savedThr && ag.net.thr) ag.net.thr.set(savedThr);
      if (savedOutBias && ag.net.outBias) ag.net.outBias.set(savedOutBias);
      if (savedDStr && ag.net.dStr) { ag.net.dStr.tick = savedDStr.tick; ag.net.dStr.s3Awake = savedDStr.s3Awake; ag.net.dStr.s4Awake = savedDStr.s4Awake; }
      if (c0w && savedWs9) {
        const st = c0w.ws9, s = savedWs9;
        st.corr.set(s.corr); st.trail.set(s.trail); st.mask.set(s.mask);
        st.lamEvid.set(s.lamEvid); st.lamMat.set(s.lamMat); st.my.set(s.my); st.scApp.set(s.scApp);
        if (s.zMean) st.zMean = Float32Array.from(s.zMean);
        st.activeWires = s.activeWires; st.tick = s.tick;
        if (s.progressMaturation) ag.net.progressMaturation = s.progressMaturation;
      }
      if (c0w && savedReop) { c0w.mmpInt.set(savedReop.mmpInt); c0w.cooldown.set(savedReop.cooldown); c0w.setReopens(savedReop.reopens); }
    }

    for (let t = 0; t < ticks; t++) {
      if (c0w) preTickGrand(ag.net, c0w.ws9);
      if (trace) prior.set(ag.net.ws);
      const angle = experiment ? ag.task.agent.angle : 0;
      ag.tick();
      if (trace) {
        const { synL, lamMat, cfg } = c0w.ws9;
        for (let q = 0; q < ag.net.plastic.length; q++) {
          const delta = changed[ag.net.plastic[q]];
          tracedDw += delta;
          if (synL[q] >= 0 && lamMat[synL[q]] < cfg.mStart) immatureDw += delta;
          else matureDw += delta;
        }
      }
      if (c0w) {
        postTickGrand(SA, ag.net, c0w.ws9);
        if (isFull) c0w.stepReopen(true);
      }
      if (trace) {
        for (const k of ag.net.plastic) if (ag.net.ws[k] === prior[k]) unchangedAtEndDw += changed[k];
      }
      if (experiment) {
        const body = ag.task.agent;
        if (body.stuck) {
          if (ag.task.bumped || body.contact.some(Boolean)) wallPin++;
          else if (Math.abs(body.angle - angle) > 0.03) spin++;
        }
        if (ag.net.prog) {
          signal += ag.net.prog.lastM;
          effective += ag.net.prog.lastEffM;
          progressDw += ag.net.prog.lastDw;
        }
      }
    }

    progressMaturation = ag.net.progressMaturation;
    const st = ag.task.stats();
    const sc = st.score != null ? st.score : ag.task.score();
    score += sc; if (r < 4) r14 += sc; else if (r < 8) r58 += sc; else r912 += sc;
    food += st.food || 0; poison += st.poison || 0; caught += st.caught || 0; stuck += st.stuck || 0;
    if (c0w) { wirePct = (100 * c0w.ws9.activeWires) / Math.max(1, ag.net.plastic.length); opens = c0w.getReopens(); }
    else if (ag.net.glia && ag.net.glia.mmpLam) opens = ag.net.glia.mmpLam.opens;

    if (!isV3h) {
      savedWs = Float32Array.from(ag.net.ws); savedW0 = Float32Array.from(ag.net.w0);
      if (ag.net.prunedMask) savedPruned = Uint8Array.from(ag.net.prunedMask);
      if (ag.net.thr) savedThr = Float32Array.from(ag.net.thr);
      if (ag.net.outBias) savedOutBias = Float32Array.from(ag.net.outBias);
      if (ag.net.dStr) savedDStr = { tick: ag.net.dStr.tick, s3Awake: ag.net.dStr.s3Awake, s4Awake: ag.net.dStr.s4Awake };
      if (c0w) {
        const stw = c0w.ws9;
        savedWs9 = {
          corr: Float32Array.from(stw.corr), trail: Float32Array.from(stw.trail), mask: Uint8Array.from(stw.mask),
          lamEvid: Float32Array.from(stw.lamEvid), lamMat: Float32Array.from(stw.lamMat),
          my: Float32Array.from(stw.my), scApp: Uint8Array.from(stw.scApp),
          zMean: stw.zMean ? Float32Array.from(stw.zMean) : null, activeWires: stw.activeWires, tick: stw.tick, progressMaturation: ag.net.progressMaturation,
        };
        savedReop = { mmpInt: Float32Array.from(c0w.mmpInt), cooldown: Int32Array.from(c0w.cooldown), reopens: c0w.getReopens() };
      }
      if (ag.net.glia) {
        const g = ag.net.glia;
        savedGlia = {
          Val: Float32Array.from(g.Val), z: Float32Array.from(g.z), xPrev: Float32Array.from(g.xPrev), Vprev: g.Vprev,
          Ca: Float32Array.from(g.Ca), CaPrev: Float32Array.from(g.CaPrev), novel: g.novel, uT: Float32Array.from(g.uT), E: Float32Array.from(g.E), meanGate: g.meanGate,
          mmp: g.mmp ? Float32Array.from(g.mmp) : null,
          mmpEff: g.mmpEff ? Float32Array.from(g.mmpEff) : null,
          mmpLam: g.mmpLam ? { int: Float32Array.from(g.mmpLam.int), cool: Int32Array.from(g.mmpLam.cool), opens: g.mmpLam.opens } : null,
          corr: g.corr ? { mu: Float32Array.from(g.corr.mu), va: Float32Array.from(g.corr.va), pCov: Float32Array.from(g.corr.pCov), pGate: Float32Array.from(g.corr.pGate), ticks: g.corr.ticks } : null,
        };
      }
    }
  }
  const lifeTicks = nRounds * ticks;
  return { seed, score, r14, r58, r912, food, poison, caught, stuckPct: 100 * stuck / lifeTicks, wirePct, opens,
    ...(experiment && { wallPinPct: 100 * wallPin / lifeTicks, spinPct: 100 * spin / lifeTicks,
      signal: signal / lifeTicks, effective: effective / lifeTicks, progressDw: progressDw / lifeTicks }),
    ...(experiment?.maturation !== undefined && { admitted: progressMaturation?.admitted || 0,
      promotions: progressMaturation?.promotions || 0 }),
    ...(experiment?.traceWeights && { tracedDw, immatureDw, matureDw, unchangedAtEndDw }) };
}

if (require.main !== module) {
  module.exports = { runPureGrownLife, createSynthPlan, makeGrandState, preTickGrand, postTickGrand };
  return;
}

const isScreen = process.argv.includes('--screen');
const ARMS = [
  'WallScaff_0W_Base', 'WallScaff_0W_Full',
  'WS9_0W_Base', 'WS9_0W_Full',
  'GenomeGrown_4S_Base', 'GenomeGrown_4S_Full',
  'Yardstick_v3h', 'Yardstick_T6',
];
const REGIMES = ['normal_c0', 'flip_c0_c1', 'hard_predator', 'flash_garden'];

const args = process.argv.slice(2);
if (args.includes('--diag')) {
  const SA = load();
  console.log('=== RUN 56 DIAGNOSTIC (smoke seed 101, 8 rounds, flip_c0_c1 & hard_predator) ===');
  for (const reg of ['flip_c0_c1', 'hard_predator']) {
    for (const arm of ARMS) {
      const r = runPureGrownLife(SA, arm, 101, reg, 8);
      console.log(`${reg.padEnd(14)} | ${arm.padEnd(20)} | scr=${r.score.toFixed(1).padStart(6)} (${r.r14.toFixed(1).padStart(5)}|${r.r58.toFixed(1).padStart(5)}) | stk=${r.stuckPct.toFixed(1)}% | w=${r.wirePct.toFixed(0)}% | op=${r.opens}`);
    }
  }
  process.exit(0);
}

const workerArg = args.find(a => a.startsWith('--worker='));
if (workerArg) {
  const payload = JSON.parse(workerArg.slice(9));
  const SA = load();
  const res = {};
  for (const reg of REGIMES) {
    res[reg] = {};
    for (const arm of ARMS) res[reg][arm] = payload.seeds.map(sd => runPureGrownLife(SA, arm, sd, reg));
  }
  fs.writeFileSync(payload.outFile, JSON.stringify(res));
  process.exit(0);
}

const SEEDS = isScreen ? [6101, 6102, 6103, 6104] : Array.from({ length: 16 }, (_, i) => 6105 + i);
const nWorkers = 4;
const chunks = Array.from({ length: nWorkers }, () => []);
SEEDS.forEach((s, i) => chunks[i % nWorkers].push(s));
const avg = (a, fn) => a.reduce((s, x) => s + fn(x), 0) / a.length;

console.log(`=== RUN 56 ${isScreen ? 'GATE-2 SCREEN (4 seeds 6101..6104)' : 'GATE-3 CONFIRM (16 seeds 6105..6120)'}: 100% PURE GROWN FULL-STACK BENCHMARK (12 rd, 4 workers) ===`);

const tmpFiles = [];
const procs = chunks.map((seeds, wi) => new Promise((resolve, reject) => {
  const outFile = path.join(__dirname, `_r56_tmp_${process.pid}_${wi}.json`);
  tmpFiles.push(outFile);
  const child = spawn(process.execPath, [__filename, '--worker=' + JSON.stringify({ seeds, outFile })], { stdio: ['ignore', 'pipe', 'inherit'] });
  child.on('exit', code => code === 0 ? resolve(JSON.parse(fs.readFileSync(outFile, 'utf8'))) : reject(new Error('worker ' + wi + ' exit ' + code)));
}));

Promise.all(procs).then(parts => {
  for (const f of tmpFiles) try { fs.unlinkSync(f); } catch (e) {}
  const out = { timestamp: new Date().toISOString(), mode: isScreen ? 'screen' : 'confirm', seeds: SEEDS, nRounds: 12, arms: ARMS, results: {} };
  const wins = (a, b) => a.filter((x, i) => x.score > b[i].score).length;
  const N = SEEDS.length;

  for (const reg of REGIMES) {
    console.log(`\n--- REGIME: ${reg} (12 rounds: R1-4 | R5-8 | R9-12) ---`);
    out.results[reg] = {};
    for (const arm of ARMS) {
      const rows = [].concat(...parts.map(p => p[reg][arm])).sort((a, b) => a.seed - b.seed);
      out.results[reg][arm] = {
        score: avg(rows, x => x.score), r14: avg(rows, x => x.r14), r58: avg(rows, x => x.r58), r912: avg(rows, x => x.r912),
        food: avg(rows, x => x.food), poison: avg(rows, x => x.poison), caught: avg(rows, x => x.caught),
        stuckPct: avg(rows, x => x.stuckPct), wirePct: avg(rows, x => x.wirePct), opens: avg(rows, x => x.opens), rows,
      };
      const s = out.results[reg][arm];
      console.log(`${arm.padEnd(20)} | scr=${s.score.toFixed(1).padStart(6)} (${s.r14.toFixed(1).padStart(5)} | ${s.r58.toFixed(1).padStart(5)} | ${s.r912.toFixed(1).padStart(5)}) | f=${s.food.toFixed(1).padStart(5)} p=${s.poison.toFixed(1).padStart(4)} cgt=${s.caught.toFixed(1).padStart(3)} | stk=${s.stuckPct.toFixed(1)}% | w=${s.wirePct.toFixed(0)}% | op=${s.opens.toFixed(2)}`);
    }
    const r = out.results[reg];
    console.log(`  Grown Full>Base: WallScaff=${wins(r.WallScaff_0W_Full.rows, r.WallScaff_0W_Base.rows)}/${N} | WS9=${wins(r.WS9_0W_Full.rows, r.WS9_0W_Base.rows)}/${N} | Genome4S=${wins(r.GenomeGrown_4S_Full.rows, r.GenomeGrown_4S_Base.rows)}/${N}`);
    console.log(`  vs Yardstick_v3h: WallScaffFull=${wins(r.WallScaff_0W_Full.rows, r.Yardstick_v3h.rows)}/${N} | WS9Full=${wins(r.WS9_0W_Full.rows, r.Yardstick_v3h.rows)}/${N} | Genome4SFull=${wins(r.GenomeGrown_4S_Full.rows, r.Yardstick_v3h.rows)}/${N}`);
  }

  const outPath = path.join(__dirname, isScreen ? 'bug_run56_pure_grown_screen_results.json' : 'bug_run56_pure_grown_confirm_results.json');
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
  console.log('\nSaved Run 56 results to', outPath);
}).catch(err => { console.error(err); process.exit(1); });
