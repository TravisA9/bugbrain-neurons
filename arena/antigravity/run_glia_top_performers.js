'use strict';
// Standalone Top-Performer Runner for GrokBot (U-1 Universal 6-Task + T-6 Bilateral Callosal BugBot)
// Usage:
//   node run_glia_top_performers.js --repo=<path-to-repo> --mode=u1 [--seeds=2001,2002]
//   node run_glia_top_performers.js --repo=<path-to-repo> --mode=t6 [--seeds=2101,2102]
//
// Notes:
//   - --mode=u1 works on ANY repo with glia_only.patch applied.
//   - --mode=t6 requires bugexp_full_diff.patch (uses uniformTile=2, oppSurround=1, oppAct=1, oppD2=0.50, outHomeo=0.005, rpeVFloor=1).

const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const getArg = (pfx, def) => { const a = args.find(x => x.startsWith(pfx)); return a ? a.slice(pfx.length) : def; };
const repoDir = path.resolve(getArg('--repo=', process.cwd()));
const mode = getArg('--mode=', 'u1');
const seedsArg = getArg('--seeds=', mode === 't6' ? '2101,2102' : '2001,2002');
const SEEDS = seedsArg.split(',').map(s => +s.trim()).filter(Number.isFinite);

const presets = JSON.parse(fs.readFileSync(path.join(__dirname, 'glia_presets.json'), 'utf8')).presets;
const SA = require(path.join(repoDir, 'js', 'node_load.js'))();

function applyPl(genome, ov) {
  if (!genome || !ov) return genome;
  if (genome.kind === 'regions' && Array.isArray(genome.regions)) {
    for (const r of genome.regions) if (r.g && r.g.pl) Object.assign(r.g.pl, ov);
  } else if (genome.pl) {
    Object.assign(genome.pl, ov);
  }
  return genome;
}

// Self-contained Unified AC BugBot plan builder (same genome used in Runs 8-21, with gliaCorr & gliaCallosal wired cleanly)
function createBugACGenome(SA, cfg, spec) {
  spec = spec || SA.currentEnv().spec;
  const C = Object.assign({
    uniformTile: 2, oppAct: 1, oppD2: 0.50, oppSurround: 1, oppSurroundW: 1.6,
    outHomeo: 0.005, outHomeoRate: 0.35, actNoise: 0.2, actNoiseTau: 10,
    pThr: 5, normE: 60, normI: 90, wIn: 28, wHid: 6,
    rpeMode: 0, rpeGamma: 0.95, rpeLambda: 0, rpeLr: 0.3, rpeGain: 1.0, rpeEps: 1.0, rpeVFloor: 1,
    lr: 0.04, tauElig: 60, aMinus: 0.3, preNorm: 56, wAnchor: 0.006,
    glia: 3, gliaDiff: 0.60, gliaConsol: 8, gliaArouse: 50, gliaFlow: 0.15,
    gliaCorr: 0.10, gliaCallosal: 0.75, gliaShuffle: 0,
    tauMod: 2, gFood: 1.0, gPoison: 1.0, gWall: 0.0,
  }, cfg || {});

  const { CH_H, CH_NIN, CH_NO, CO, cellDefaults, defaultPlasticity, defaultChannel, spread, DEMAND_SC } = SA;
  const H = CH_H, Wg = new Array(H * CH_NIN).fill(0), R = new Array(CH_NO * (H + 1)).fill(0);
  const wg = (gene, col, v) => { Wg[gene * CH_NIN + col] = v; };
  const r = (out, gene, v) => { R[out * (H + 1) + gene] = v; };
  const rb = (out, v) => { R[out * (H + 1) + H] = v; };
  const addb = (out, v) => { R[out * (H + 1) + H] += v; };
  const GS = 48, h = 2 / GS, lam = [0.5, 0.6, 0.3, 0.6, 0.15, 0.25, 0.3];
  const ant = y => Math.exp(-(1 - y) / lam[1]), TIME = SA.CH_NCHEM + H, BIAS = TIME + 1;
  const bands = [0.65, 0.35, -0.22, -0.40, -0.58], SG = [0, 1, 2, 4, 5];
  bands.forEach((y, k) => { const gain = 3 / (ant(y) * (h / 2) / lam[1]); wg(SG[k], 1, gain); wg(SG[k], BIAS, -gain * ant(y)); });
  wg(6, TIME, -40); wg(6, BIAS, 40 * 0.04);
  const band = (out, f) => { let b = f[5]; for (let k = 0; k < 5; k++) { const d = (f[k] - f[k + 1]) / 2; r(out, SG[k], d); b += d; } rb(out, b); };
  for (let o = 0; o < CH_NO; o++) rb(o, -5);
  for (let k = 0; k < 7; k++) rb(k < 6 ? CO.G + k : CO.G6, 0);
  const liveNoGo = C.oppAct > 0;
  r(CO.DIV, 6, 5); rb(CO.DIV, 0);
  band(CO.DIE, [10, -10, 10, -10, liveNoGo ? -10 : 10, 10]);
  band(CO.AXON, [-10, 0, -10, 0, liveNoGo ? 0 : -10, -10]);
  r(CO.AXON, 6, -5); addb(CO.AXON, 5);
  band(CO.INH, [-5, -5, -5, -5, 5, -5]); band(CO.THR, [0, 0, 0, C.pThr, C.pThr, 0]);
  band(CO.TOPO, [-5, 5, -5, 5, 5, -5]); band(CO.PLAST, [-5, 5, -5, -5, -5, -5]);
  band(CO.RECV, [-5, -5, -5, 5, 5, -5]); band(CO.BIF, [-5, 5, -5, -5, -5, -5]);
  band(CO.XSYN, [-5, 5, -5, -5, -5, -5]); band(CO.PROJ, [-5, -5, -5, 5, 5, -5]);
  band(CO.BRANCH, [-5, 5, -5, -5, -5, -5]); band(CO.EM5, [-5, -5, -5, 3, 3, -5]);
  const outTags = Array.from(new Set(spec.outputs.map(o => o.tag).filter(t => t >= 0 && t < 8))), intTag = 7;
  band(CO.T + 1, [-5, 5, -5, -5, -5, -5]); band(CO.T + intTag, [-5, -5, -5, 5, 5, -5]);
  band(CO.S + intTag, [-5, 5, -5, -5, -5, -5]);
  for (const ot of outTags) band(CO.S + ot, [-5, -5, -5, 5, 5, -5]);
  band(CO.G + 5, [0, 5, 0, 0, 0, 0]); band(CO.G + 1, [0, -5, 0, -2, -2, 0]); band(CO.G + 3, [0, 0, 0, 5, 5, 0]);
  const nGrp = Math.max(1, new Set(spec.inputs.map(c => c.group)).size), nRows = Math.min(6, nGrp);
  const xs = Array.from(new Set(spec.inputs.map(c => c.at[0]))).sort((a, b) => a - b);
  const xCols = xs.length >= 3 ? xs : spread(15, -0.92, 0.92), mSeeds = [];
  for (let rIdx = 0; rIdx < nRows; rIdx++) { const y = -1 + (33 + rIdx + 0.5) * h; for (const x of xCols) mSeeds.push([x, y]); }
  const seeds = mSeeds.concat(spread(9, -0.70, 0.70).map(x => [x, -0.31])).concat(liveNoGo ? spread(9, -0.70, 0.70).map(x => [x, -0.49]) : []);
  const sc = Object.assign(cellDefaults(), DEMAND_SC, {
    grid: GS, pDiv: 0.0, maxCells: Math.max(140, seeds.length + 30),
    eyeReach: 1.0, rIn: 0.08, rSyn: 0.24, axonStart: 0.20, axonLen: 96, coneSpeed: 2,
    trophMin: 0.002, trophHid: 0.3, wIn: C.wIn, wHid: C.wHid, normE: C.normE, normI: C.normI,
    satisfy: 2, topoW: 0.032, topoSnap: 1, branchMax: 80,
    hunger: 0, hungerRelax: 0, demand: 1, demandRelax: 0, plastRecv: 1, bifAt: 0.12,
    afferent: 0, homeoRate: 0, hebb: 0, pruneFrac: 0,
    uniformTile: C.uniformTile, oppSurround: C.oppSurround, oppSurroundW: C.oppSurroundW,
  });
  const pl = Object.assign(defaultPlasticity(), {
    uni: 0, teach: 0, lr: C.lr, tauPre: 10, tauPost: 10, aMinus: C.aMinus, tauElig: C.tauElig,
    preNorm: C.preNorm, actNoise: C.actNoise, actNoiseTau: C.actNoiseTau,
    outHomeo: C.outHomeo, outHomeoRate: C.outHomeoRate,
    rpe: 1, rpeMode: C.rpeMode, rpeGamma: C.rpeGamma, rpeLambda: C.rpeLambda, rpeLr: C.rpeLr,
    rpeGain: C.rpeGain, rpeSrc: 0, rpeEps: C.rpeEps, rpeVFloor: C.rpeVFloor,
    oppAct: C.oppAct, oppD2: C.oppD2, wAnchor: C.wAnchor,
    glia: C.glia, gliaDiff: C.gliaDiff, gliaConsol: C.gliaConsol, gliaArouse: C.gliaArouse,
    gliaFlow: C.gliaFlow, gliaCorr: C.gliaCorr, gliaCallosal: C.gliaCallosal, gliaShuffle: C.gliaShuffle,
  });
  const ch = [Object.assign(defaultChannel(), { gFood: C.gFood, gPoison: C.gPoison, gWall: C.gWall, tauMod: C.tauMod })];
  return { kind: 'cell', Wg, R, lam, seeds, s0: new Array(H).fill(0), sc, pl, nCh: 1, ch, seed: 42, locked: false };
}

function runBugLifetime(SA, cfg, seed, opts) {
  const task = opts.task || 'normal', colorMode = opts.colorMode, randomValence = colorMode != null;
  const nRounds = opts.rounds || 8, ticks = opts.ticks || 1500;
  const E = SA.setEnv('bug', { task, randomValence, sotaPhysics: false, episodeTicks: ticks });
  const genome = createBugACGenome(SA, cfg, E.spec);
  const brain = SA.growCell(genome, { seed: seed * 31 + 7, spec: E.spec });
  const prevPlast = SA.params.plasticity;
  SA.params.plasticity = true;
  let savedWs = null, savedGlia = null, savedThr = null, savedOutBias = null;
  const rounds = [];
  for (let r = 0; r < nRounds; r++) {
    const arenaSeed = colorMode != null ? ((seed * 100 + r) * 2 + colorMode) : (seed * 100 + r);
    const ag = new SA.Agent(genome, arenaSeed, brain, E);
    if (savedWs) {
      ag.net.ws.set(savedWs);
      if (savedGlia && ag.net.glia) {
        ag.net.glia.Val.set(savedGlia.Val); ag.net.glia.z.set(savedGlia.z); ag.net.glia.xPrev.set(savedGlia.xPrev);
        ag.net.glia.Vprev = savedGlia.Vprev; ag.net.glia.Ca.set(savedGlia.Ca); ag.net.glia.CaPrev.set(savedGlia.CaPrev);
        ag.net.glia.novel = savedGlia.novel; ag.net.glia.uT.set(savedGlia.uT); ag.net.glia.E.set(savedGlia.E);
        ag.net.glia.meanGate = savedGlia.meanGate;
        if (savedGlia.corr && ag.net.glia.corr) {
          ag.net.glia.corr.mu.set(savedGlia.corr.mu); ag.net.glia.corr.va.set(savedGlia.corr.va);
          ag.net.glia.corr.pCov.set(savedGlia.corr.pCov); ag.net.glia.corr.pGate.set(savedGlia.corr.pGate);
          ag.net.glia.corr.ticks = savedGlia.corr.ticks;
        }
      }
      if (savedThr && ag.net.thr) ag.net.thr.set(savedThr);
      if (savedOutBias && ag.net.outBias) ag.net.outBias.set(savedOutBias);
    }
    for (let t = 0; t < ticks; t++) ag.tick();
    savedWs = Float32Array.from(ag.net.ws);
    if (ag.net.glia) savedGlia = {
      Val: Float32Array.from(ag.net.glia.Val), z: Float32Array.from(ag.net.glia.z), xPrev: Float32Array.from(ag.net.glia.xPrev),
      Vprev: ag.net.glia.Vprev, Ca: Float32Array.from(ag.net.glia.Ca), CaPrev: Float32Array.from(ag.net.glia.CaPrev),
      novel: ag.net.glia.novel, uT: Float32Array.from(ag.net.glia.uT), E: Float32Array.from(ag.net.glia.E), meanGate: ag.net.glia.meanGate,
      corr: ag.net.glia.corr ? { mu: Float32Array.from(ag.net.glia.corr.mu), va: Float32Array.from(ag.net.glia.corr.va), pCov: Float32Array.from(ag.net.glia.corr.pCov), pGate: Float32Array.from(ag.net.glia.corr.pGate), ticks: ag.net.glia.corr.ticks } : null,
    };
    if (ag.net.thr) savedThr = Float32Array.from(ag.net.thr);
    if (ag.net.outBias) savedOutBias = Float32Array.from(ag.net.outBias);
    const w = ag.task;
    rounds.push({ food: w.food, poison: w.poison, stuckPct: 100 * w.stuckTicks / ticks, caught: w.caught || 0, score: w.food - w.poison - (w.caught || 0) * 2 });
  }
  SA.params.plasticity = prevPlast;
  const sumR = (a, b, fn) => rounds.slice(a, b).reduce((s, r) => s + fn(r), 0);
  const psSpan = (a, b) => { const f = sumR(a, b, r => r.food), p = sumR(a, b, r => r.poison); return (f + p) > 0 ? p / (f + p) : 0.5; };
  return { seed, score: sumR(0, 8, r => r.score), r58: sumR(4, 8, r => r.score), psEarly: psSpan(0, 4), psLate: psSpan(4, 8), stuckPct: sumR(0, 8, r => r.stuckPct) / 8 };
}

if (mode === 'u1') {
  const U1 = presets.U_1_universal_6task ? presets.U_1_universal_6task.pl : presets['U-1_universal_6task'].pl;
  const U1_SHUF = Object.assign({}, U1, { gliaShuffle: 1 });
  const TASKS = [
    { name: 'bandit_rev', env: 'bandit',    plan: 'unifiedR',  envParams: { switchEvery: 40, nTrials: 160 }, granN: null, metric: st => st.optimal ?? st.rewardRate ?? 0 },
    { name: 'bandit_std', env: 'bandit',    plan: 'rewardE',   envParams: { switchEvery: 0, nTrials: 120 },  granN: null, metric: st => st.lastQuarter ?? st.optimal ?? 0 },
    { name: 'cue_rand',   env: 'cue',       plan: 'rewardE',   envParams: { mapping: 'random', wrongCost: 1, nTrials: 80 }, granN: null, metric: st => st.lastQuarter ?? 0 },
    { name: 'seqchoice',  env: 'seqchoice', plan: 'deepURSx3', envParams: { source: 'cycle', K: 4, nSyms: 100 }, granN: 0, metric: st => st.lastQuarter ?? st.accuracy ?? 0 },
    { name: 'seq_text',   env: 'seq',       plan: 'deepURSx3', envParams: { source: 'text', nSyms: 350, clock2: true, clock3: true }, granN: 2000, metric: st => st.lastQuarter ?? st.accuracy ?? 0 },
  ];
  console.log(`=== U-1 UNIVERSAL TOP PERFORMER (${repoDir}, seeds=${SEEDS.join(',')}) ===`);
  for (const tc of TASKS) {
    const prevG = SA.params.granN;
    if (tc.granN != null) SA.params.granN = tc.granN;
    const E = SA.setEnv(tc.env, tc.envParams);
    const runArm = ov => {
      const vals = SEEDS.map(s => {
        const d = SA.PLANS[tc.plan].make(); if (ov) applyPl(d, ov);
        const b = SA.growCell(d, { seed: s, spec: E.spec });
        const ag = SA.runEpisode(d, 1000 + s, b, E, 30000);
        return { p: tc.metric(ag.task.stats ? ag.task.stats() : {}), g: ag.net.glia ? ag.net.glia.meanGate : 0 };
      });
      const m = fn => vals.reduce((a, x) => a + fn(x), 0) / vals.length;
      return { p: m(x => x.p), g: m(x => x.g) };
    };
    const rB = runArm(null), rU = runArm(U1), rS = runArm(U1_SHUF);
    SA.params.granN = prevG;
    console.log(`${tc.name.padEnd(11)} (${tc.plan.padEnd(9)}) | Base=${rB.p.toFixed(4)} | U-1=${rU.p.toFixed(4)} (${rU.p >= rB.p ? '+' : ''}${(rU.p - rB.p).toFixed(4)}, gate=${rU.g.toFixed(3)}) | Shuf=${rS.p.toFixed(4)} (gate=${rS.g.toFixed(3)})`);
  }
} else if (mode === 't6') {
  if (!('oppD2' in SA.PL_DEFAULTS)) {
    console.error('ERROR: --mode=t6 requires bugexp_full_diff.patch (oppD2/oppAct/uniformTile/oppSurround). Use --mode=u1 for glia_only.patch.');
    process.exit(1);
  }
  const T6 = presets['T-6_bug_bilateral_callosal'].pl;
  const T6_SHUF = Object.assign({}, T6, { gliaShuffle: 1 });
  console.log(`=== T-6 BILATERAL CALLOSAL BUGBOT TOP PERFORMER (${repoDir}, seeds=${SEEDS.join(',')}) ===`);
  for (const [setName, envOpts] of [['normal_c0', { task: 'normal', colorMode: 0 }], ['swapped_c1', { task: 'normal', colorMode: 1 }], ['hard', { task: 'hard', colorMode: null }]]) {
    const rT = SEEDS.map(s => runBugLifetime(SA, T6, s, envOpts));
    const rS = SEEDS.map(s => runBugLifetime(SA, T6_SHUF, s, envOpts));
    const avg = (arr, fn) => arr.reduce((a, x) => a + fn(x), 0) / arr.length;
    console.log(
      `${setName.padEnd(10)} | T-6: scr=${avg(rT, x => x.score).toFixed(1)} (R58 ${avg(rT, x => x.r58).toFixed(1)}) PS ${(100 * avg(rT, x => x.psEarly)).toFixed(1)}->${(100 * avg(rT, x => x.psLate)).toFixed(1)}% stk=${avg(rT, x => x.stuckPct).toFixed(1)}%` +
      ` | Shuf: scr=${avg(rS, x => x.score).toFixed(1)} (R58 ${avg(rS, x => x.r58).toFixed(1)})`
    );
  }
} else {
  console.error('Unknown --mode. Use --mode=u1 or --mode=t6.');
  process.exit(1);
}
