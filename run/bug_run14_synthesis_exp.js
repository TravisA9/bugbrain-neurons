'use strict';
// Run 14 / Test #7 (Grand Synthesis): "Stigmergic Pre-Network + Spiking Astrocyte Syncytium" (Test #3 + Test #1 Combined from 0 Wires)
// Pre-registration: bugexp/run/bug_generalization_prereg.md (Section 19)
// Usage (from bugexp/):
//   node run/bug_run14_synthesis_exp.js --s1                 (Stage 1 on tune seeds [101, 102])
//   node run/bug_run14_synthesis_exp.js --confirm --win=S7-X (16 untouched seeds [1501..1516])

const fs = require('fs');
const path = require('path');
const load = require('../js/node_load.js');

// Cortical plan: supports BOTH 0-prior Blank Cortex (oppSurround=0) AND Prewired G8 ceiling (oppSurround=1)
function createSynthPlan(SA, cfg, spec) {
  spec = spec || SA.currentEnv().spec;
  const C = Object.assign({
    oppAct: 1, oppD2: 0.50, oppSurround: 0, oppSurroundW: 0,
    outHomeo: 0.005, outHomeoRate: 0.35,
    actNoise: 0.35, actNoiseTau: 10,
    pThr: 5, normE: 60, normI: 90, wIn: 28, wHid: 6,
    rpeMode: 0, rpeGamma: 0.95, rpeLambda: 0, rpeLr: 0.3, rpeGain: 1.0, rpeEps: 1.0, rpeVFloor: 1,
    lr: 0.04, tauElig: 60, aMinus: 0.3, preNorm: 48, wAnchor: 0.0,
    glia: 2, gliaDiff: 0.60, gliaConsol: 8, gliaArouse: 50, gliaFlow: 0.15, gliaShuffle: 0,
    tauMod: 2, gFood: 1.0, gPoison: 1.0, gWall: 0.0,
  }, cfg || {});

  const { CH_H, CH_NIN, CH_NO, CO, cellDefaults, defaultPlasticity, defaultChannel, spread, DEMAND_SC } = SA;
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
    glia: C.glia, gliaDiff: C.gliaDiff, gliaConsol: C.gliaConsol, gliaArouse: C.gliaArouse, gliaFlow: C.gliaFlow, gliaShuffle: C.gliaShuffle,
  });

  const ch = [Object.assign(defaultChannel(), { gFood: C.gFood, gPoison: C.gPoison, gWall: C.gWall, tauMod: C.tauMod })];
  return { kind: 'cell', Wg, R, lam, seeds, s0: new Array(H).fill(0), sc, pl, nCh: 1, ch, seed: 42, locked: false };
}

// Grand Synthesis Controller:
// Modes:
//   'stig_pure'     : Test #3 baseline (0 birth wires -> 25% slime-mold corridors, lr=0)
//   'stig_spkglia'  : GRAND SYNTHESIS (0 birth wires -> 25% slime-mold corridors + live TD-STDP + 2D Astrocyte Syncytium)
//   'stig_shuf'     : exact same Grand Synthesis with spatially shuffled 2D diffusion (glia + stigmergy both shuffled!)
//   'sparse_rand'   : fixed random 25% sparse wires + live TD-STDP + 2D Astrocyte Syncytium
//   'dense_rand'    : 100% dense unstructured random wires (0 oppSurround) + live TD-STDP + 2D Astrocyte Syncytium
//   'prewired_g8'   : Test #1 ceiling (100% dense wires WITH innate oppSurround + live TD-STDP + 2D Astrocyte Syncytium)
function makeSynthState(SA, net, mode, cfg, seed) {
  const g = net.g, N = net.N, o0 = g.nIn + g.nHid, pl = net.plastic, pos = g.pos;
  const rng = SA.mulberry32((0x5717e0 ^ (seed * 2654435761)) >>> 0);
  const keepFrac = cfg.keepFrac != null ? cfg.keepFrac : 0.25;
  const kBudget = Math.max(1, Math.round(pl.length * keepFrac));

  const isPre = new Uint8Array(N), isPost = new Uint8Array(N);
  for (let q = 0; q < pl.length; q++) { const k = pl[q]; isPre[net.pres[k]] = 1; isPost[net.posts[k]] = 1; }

  const tileMap = new Map(), cellTile = new Int32Array(N).fill(-1), tLam = [], tX = [], tCells = [];
  for (let i = 0; i < N; i++) {
    if (!isPre[i]) continue;
    const px = pos[i][0], py = pos[i][1];
    const iy = Math.floor((py + 1) * 24 + 1e-4), ix = Math.round(px * 5), key = iy * 1024 + ix;
    let tid = tileMap.get(key);
    if (tid == null) { tid = tCells.length; tileMap.set(key, tid); tLam.push(iy); tX.push(0); tCells.push([]); }
    tCells[tid].push(i); tX[tid] += px; cellTile[i] = tid;
  }
  const nS = tCells.length;
  for (let a = 0; a < nS; a++) tX[a] /= tCells[a].length;

  const perm = Int32Array.from({ length: nS }, (_, i) => i);
  if (mode === 'stig_shuf' && nS > 1) {
    for (let i = nS - 1; i > 0; i--) { const j = (rng() * (i + 1)) | 0; const t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
  }
  const invPerm = new Int32Array(nS); for (let i = 0; i < nS; i++) invPerm[perm[i]] = i;

  const zMap = new Map(), postZone = new Int32Array(N).fill(-1), zCells = [], zLam = [], zRing = [];
  for (let j = 0; j < N; j++) {
    if (!isPost[j]) continue;
    const px = pos[j][0], py = pos[j][1];
    const iy = Math.floor((py + 1) * 24 + 1e-4), tx = Math.round(px / 0.54), key = iy * 1024 + tx;
    let zid = zMap.get(key);
    if (zid == null) { zid = zCells.length; zMap.set(key, zid); zCells.push([]); zLam.push(iy); zRing.push(Math.abs(px) > 0.27 ? 1 : 0); }
    zCells[zid].push(j); postZone[j] = zid;
  }
  const nZ = zCells.length;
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
    const la = invPerm[a], xL = tX[la], hemi = xL < -0.08 ? 0 : xL > 0.08 ? 2 : 1;
    if (hemi === 1) continue;
    const hk = (tLam[la] + 512) * 4 + hemi;
    if (!hMap.has(hk)) hMap.set(hk, []);
    hMap.get(hk).push(a);
  }
  const diffB = [], diffK = [], diffG = cfg.diff != null ? cfg.diff : 0.70, invSig2 = 1 / (0.55 * 0.55);
  for (const arr of hMap.values()) if (arr.length > 1) {
    const b = Int32Array.from(arr), nb = b.length, K = new Float32Array(nb * nb), xs = new Float32Array(nb);
    for (let i = 0; i < nb; i++) xs[i] = tX[invPerm[b[i]]];
    for (let i = 0; i < nb; i++) for (let j = 0; j < nb; j++) {
      K[i * nb + j] = i === j ? 1 : diffG * Math.exp(-((xs[j] - xs[i]) ** 2) * invSig2);
    }
    diffB.push(b); diffK.push(K);
  }

  const mask = new Uint8Array(pl.length);
  const synA = new Int32Array(pl.length), synZ = new Int32Array(pl.length);
  for (let q = 0; q < pl.length; q++) { synA[q] = cellTile[net.pres[pl[q]]]; synZ[q] = postZone[net.posts[pl[q]]]; }
  if (!net.prunedMask) net.prunedMask = new Uint8Array(net.ws.length);

  if (mode === 'prewired_g8') {
    mask.fill(1);
    // Keep innate oppSurround wiring untouched!
  } else if (mode === 'dense_rand') {
    mask.fill(1);
    for (let q = 0; q < pl.length; q++) net.ws[pl[q]] = 0.5 + 2.0 * rng();
    if (net.p.preNorm > 0) { if (!net.npStart) net.buildNp(); for (let i = 0; i < N; i++) if (net.npStart[i + 1] > net.npStart[i]) net.normPre(i); }
  } else if (mode === 'sparse_rand') {
    const idx = Int32Array.from({ length: pl.length }, (_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) { const j = (rng() * (i + 1)) | 0; const t = idx[i]; idx[i] = idx[j]; idx[j] = t; }
    for (let i = 0; i < kBudget; i++) mask[idx[i]] = 1;
    for (let q = 0; q < pl.length; q++) {
      const k = pl[q];
      if (mask[q]) { net.ws[k] = 1.0 + 3.0 * rng(); net.prunedMask[k] = 0; }
      else { net.ws[k] = 0; net.prunedMask[k] = 1; }
    }
    if (net.p.preNorm > 0) { if (!net.npStart) net.buildNp(); for (let i = 0; i < N; i++) if (net.npStart[i + 1] > net.npStart[i]) net.normPre(i); }
  } else {
    // stig_pure / stig_spkglia / stig_shuf: START FROM 0 ACTIVE SENSORY->MOTOR WIRES!
    for (let q = 0; q < pl.length; q++) { const k = pl[q]; net.ws[k] = 0; net.prunedMask[k] = 1; }
  }

  const nAZ = nS * nZ;
  return {
    mode, cfg, kBudget, nS, nZ, nAZ, tCells, zCells, zOut, zSign, zGroups, diffB, diffK, synA, synZ, mask,
    fwd: new Float32Array(nS), actO: new Float32Array(nZ), ctrO: new Float32Array(nZ),
    trail: new Float32Array(nAZ), corr: new Float32Array(nAZ), dCorr: new Float32Array(nAZ), effC: new Float32Array(nAZ),
    activeWires: mode === 'prewired_g8' || mode === 'dense_rand' ? pl.length : mode === 'sparse_rand' ? kBudget : 0,
    tick: 0,
  };
}

function stepSynth(net, st) {
  if (st.mode === 'prewired_g8' || st.mode === 'dense_rand' || st.mode === 'sparse_rand') return;
  st.tick++;
  const nS = st.nS, nZ = st.nZ, fwd = st.fwd, actO = st.actO, ctrO = st.ctrO, trail = st.trail, corr = st.corr;
  const tr = net.fastE ? net.trS : net.trace, kTr = (1 - (net.dtF ? net.td : 0.9)) * (net.fastE ? net.trG : 1);

  for (let a = 0; a < nS; a++) {
    const cs = st.tCells[a]; let s = 0;
    for (let i = 0; i < cs.length; i++) s += tr[cs[i]] * kTr;
    fwd[a] = s / cs.length;
  }
  for (let z = 0; z < nZ; z++) actO[z] = st.zOut[z] >= 0 ? tr[st.zOut[z]] * kTr : 0;
  for (let gi = 0; gi < st.zGroups.length; gi++) {
    const grp = st.zGroups[gi];
    if (grp.length < 2) { ctrO[grp[0]] = 0; continue; }
    let m = 0; for (let i = 0; i < grp.length; i++) m += actO[grp[i]]; m /= grp.length;
    for (let i = 0; i < grp.length; i++) { const z = grp[i]; ctrO[z] = st.zSign[z] * (actO[z] - m); }
  }

  const dTr = st.cfg.dTrail != null ? st.cfg.dTrail : Math.exp(-1 / 12);
  const evap = st.cfg.evap != null ? st.cfg.evap : 0.0005;
  const eta = st.cfg.eta != null ? st.cfg.eta : 1.5;
  const dCorr = st.dCorr, effC = st.effC;
  dCorr.fill(0);

  for (let a = 0; a < nS; a++) {
    const fa = fwd[a], base = a * nZ;
    for (let z = 0; z < nZ; z++) trail[base + z] = trail[base + z] * dTr + fa * ctrO[z];
  }
  const mod = net.mod;
  if (mod !== 0) {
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
    for (let i = 0; i < st.nAZ; i++) corr[i] = Math.max(-8, Math.min(8, corr[i] * (1 - evap) + effC[i]));
  } else if (evap > 0) {
    for (let i = 0; i < st.nAZ; i++) corr[i] *= (1 - evap);
  }

  // Structural crystallization & pruning every tWire ticks (respecting optional critical period critTicks!)
  const tWire = st.cfg.tWire || 150;
  const critTicks = st.cfg.critTicks || 0; // 0 = continuous, >0 = freeze topology after critical period
  if (st.tick % tWire === 0 && (critTicks === 0 || st.tick <= critTicks)) {
    const pl = net.plastic, synA = st.synA, synZ = st.synZ, kBud = st.kBudget, wScale = st.cfg.wScale || 36;
    const scored = [];
    for (let q = 0; q < pl.length; q++) {
      const a = synA[q], z = synZ[q];
      const cVal = (a >= 0 && z >= 0) ? corr[a * nZ + z] : 0;
      if (cVal > 1e-4) scored.push([q, cVal]);
    }
    scored.sort((u, v) => v[1] - u[1]);
    const take = Math.min(kBud, scored.length);

    if (st.mode === 'stig_pure') {
      // Test #3 pure stigmergy: overwrite weights from corr[a, z]
      st.mask.fill(0);
      for (let q = 0; q < pl.length; q++) { net.ws[pl[q]] = 0; net.prunedMask[pl[q]] = 1; }
      const preSum = new Float32Array(net.N);
      for (let i = 0; i < take; i++) { const [q, cVal] = scored[i]; st.mask[q] = 1; net.ws[pl[q]] = cVal; net.prunedMask[pl[q]] = 0; preSum[net.pres[pl[q]]] += cVal; }
      for (let i = 0; i < take; i++) { const q = scored[i][0], k = pl[q], ps = preSum[net.pres[k]]; if (ps > 1e-9) net.ws[k] = Math.min(30, wScale * (net.ws[k] / ps)); }
    } else {
      // GRAND SYNTHESIS (stig_spkglia / stig_shuf):
      // Preserve STDP-refined weights on surviving corridors; seed newly sprouted corridors from corr[a, z];
      // blend gently with corridor prior (blend alpha) so slime mold scaffolds & spiking STDP sharpens!
      const newMask = new Uint8Array(pl.length);
      const newC = new Float32Array(pl.length);
      const preSumC = new Float32Array(net.N);
      for (let i = 0; i < take; i++) {
        const [q, cVal] = scored[i];
        newMask[q] = 1; newC[q] = cVal; preSumC[net.pres[pl[q]]] += cVal;
      }
      const blend = st.cfg.blend != null ? st.cfg.blend : 0.15; // gentle glial structural pull on surviving wires
      const dirty = new Uint8Array(net.N);
      for (let q = 0; q < pl.length; q++) {
        const k = pl[q], pre = net.pres[k];
        if (newMask[q]) {
          const ps = preSumC[pre];
          const wCorridor = ps > 1e-9 ? Math.min(30, wScale * (newC[q] / ps)) : 2.0;
          if (!st.mask[q]) {
            // Newly sprouted corridor! Hand warm corridor weight to spiking neuron
            net.ws[k] = wCorridor;
            net.prunedMask[k] = 0;
            dirty[pre] = 1;
          } else if (blend > 0) {
            // Surviving corridor: preserve STDP weight with optional gentle glial guidance
            net.ws[k] = (1 - blend) * net.ws[k] + blend * wCorridor;
            dirty[pre] = 1;
          }
        } else if (st.mask[q] || net.ws[k] !== 0) {
          // Pruned corridor
          net.ws[k] = 0;
          net.prunedMask[k] = 1;
          dirty[pre] = 1;
        }
      }
      st.mask.set(newMask);
      if (net.p.preNorm > 0) {
        if (!net.npStart) net.buildNp();
        for (let i = 0; i < net.N; i++) if (dirty[i] && net.npStart[i + 1] > net.npStart[i]) net.normPre(i);
      }
    }
    st.activeWires = take;
  }
}

function runLifetimeR14(SA, mode, cfg, seed, opts) {
  opts = opts || {};
  const task = opts.task || 'normal', colorMode = opts.colorMode, randomValence = colorMode != null;
  const nRounds = opts.rounds || 8, ticks = opts.ticks || 1500;
  const isPureStig = mode === 'stig_pure';
  const isPrewired = mode === 'prewired_g8';
  const planCfg = Object.assign({}, cfg, {
    oppSurround: isPrewired ? 1 : 0,
    oppSurroundW: isPrewired ? 1.6 : 0,
    wAnchor: isPrewired ? 0.006 : 0.0,
    lr: isPureStig ? 0 : (cfg.stdpLr != null ? cfg.stdpLr : 0.04),
    oppD2: isPureStig ? 0 : 0.50,
    actNoise: isPrewired ? 0.2 : (cfg.actNoise != null ? cfg.actNoise : 0.35),
    gliaFlow: isPureStig ? 0.0 : (cfg.gliaFlow != null ? cfg.gliaFlow : 0.15),
    gliaShuffle: mode === 'stig_shuf' ? 1 : 0,
  });

  const E = SA.setEnv('bug', { task, randomValence, sotaPhysics: false, episodeTicks: ticks });
  const genome = createSynthPlan(SA, planCfg, E.spec);
  const brain = SA.growCell(genome, { seed: seed * 31 + 7, spec: E.spec });

  let savedWs = null, savedPruned = null, savedGlia = null, savedThr = null, savedOutBias = null, savedStig = null;
  const rounds = [];
  let sumTicks = 0, sumMet = 0, lastActiveWires = 0, lastTotalPl = 0;
  let r8wXY = 0, r8wXX = 0, r8fXY = 0, r8fXX = 0, r8pXY = 0, r8pXX = 0;

  for (let r = 0; r < nRounds; r++) {
    const arenaSeed = colorMode != null ? ((seed * 100 + r) * 2 + colorMode) : (seed * 100 + r);
    const ag = new SA.Agent(genome, arenaSeed, brain, E);
    const st = makeSynthState(SA, ag.net, mode, cfg, seed);
    if (savedWs) {
      ag.net.ws.set(savedWs);
      if (savedPruned && ag.net.prunedMask) ag.net.prunedMask.set(savedPruned);
      if (savedGlia && ag.net.glia) {
        ag.net.glia.Val.set(savedGlia.Val); ag.net.glia.z.set(savedGlia.z); ag.net.glia.xPrev.set(savedGlia.xPrev);
        ag.net.glia.Vprev = savedGlia.Vprev; ag.net.glia.Ca.set(savedGlia.Ca); ag.net.glia.CaPrev.set(savedGlia.CaPrev);
        ag.net.glia.novel = savedGlia.novel; ag.net.glia.uT.set(savedGlia.uT); ag.net.glia.E.set(savedGlia.E);
      }
      if (savedThr && ag.net.thr) ag.net.thr.set(savedThr);
      if (savedOutBias && ag.net.outBias) ag.net.outBias.set(savedOutBias);
      if (savedStig) { st.corr.set(savedStig.corr); st.trail.set(savedStig.trail); st.mask.set(savedStig.mask); st.activeWires = savedStig.activeWires; st.tick = savedStig.tick; }
    }

    const metSet = new Set(), isLast = r === nRounds - 1;
    const foodType = ag.task.greenIsFoodAtBirth ? 1 : 2, poisType = foodType === 1 ? 2 : 1;

    for (let t = 0; t < ticks; t++) {
      ag.tick();
      stepSynth(ag.net, st);
      const a = ag.task.agent, items = ag.task.items;
      for (let i = 0; i < items.length; i++) {
        const it = items[i], ix = it.x - a.x, iy = it.y - a.y;
        if (ix * ix + iy * iy <= 1600) metSet.add(it);
      }
      if (isLast) {
        const trn = a.wl - a.wr, eyeR = E.P.eyeRange;
        let wl = 0, wr = 0, fl = 0, fr = 0, pl = 0, pr = 0;
        for (let k = 0; k < 4; k++) { const e = a.eyes[k], q = 1 - e.dist / eyeR; if (e.type === 0) wl += q; else if (e.type === foodType) fl += q; else if (e.type === poisType) pl += q; }
        for (let k = 5; k < 9; k++) { const e = a.eyes[k], q = 1 - e.dist / eyeR; if (e.type === 0) wr += q; else if (e.type === foodType) fr += q; else if (e.type === poisType) pr += q; }
        r8wXY += (wl - wr) * trn; r8wXX += (wl - wr) ** 2;
        r8fXY += (fl - fr) * trn; r8fXX += (fl - fr) ** 2;
        r8pXY += (pl - pr) * trn; r8pXX += (pl - pr) ** 2;
      }
    }

    savedWs = Float32Array.from(ag.net.ws);
    if (ag.net.prunedMask) savedPruned = Uint8Array.from(ag.net.prunedMask);
    if (ag.net.glia) savedGlia = { Val: Float32Array.from(ag.net.glia.Val), z: Float32Array.from(ag.net.glia.z), xPrev: Float32Array.from(ag.net.glia.xPrev), Vprev: ag.net.glia.Vprev, Ca: Float32Array.from(ag.net.glia.Ca), CaPrev: Float32Array.from(ag.net.glia.CaPrev), novel: ag.net.glia.novel, uT: Float32Array.from(ag.net.glia.uT), E: Float32Array.from(ag.net.glia.E) };
    if (ag.net.thr) savedThr = Float32Array.from(ag.net.thr);
    if (ag.net.outBias) savedOutBias = Float32Array.from(ag.net.outBias);
    savedStig = { corr: Float32Array.from(st.corr), trail: Float32Array.from(st.trail), mask: Uint8Array.from(st.mask), activeWires: st.activeWires, tick: st.tick };
    lastActiveWires = st.activeWires; lastTotalPl = ag.net.plastic.length;

    const w = ag.task, bites = w.food + w.poison;
    sumTicks += ticks; sumMet += metSet.size;
    rounds.push({
      round: r + 1, food: w.food, poison: w.poison, bites, met: metSet.size,
      poisonShare: bites > 0 ? w.poison / bites : null,
      stuckTicks: w.stuckTicks, stuckPct: 100 * w.stuckTicks / ticks,
      caught: w.caught || 0, score: w.food - w.poison - (w.caught || 0) * 2,
      activeWires: st.activeWires,
    });
  }

  const sumR = (a, b, fn) => rounds.slice(a, b).reduce((s, r) => s + fn(r), 0);
  const psSpan = (a, b) => { const f = sumR(a, b, r => r.food), p = sumR(a, b, r => r.poison); return (f + p) > 0 ? p / (f + p) : null; };
  const psEarly = psSpan(0, 4), psLate = psSpan(4, 8);
  return {
    seed, mode, food: sumR(0, 8, r => r.food), poison: sumR(0, 8, r => r.poison), score: sumR(0, 8, r => r.score),
    r58Score: sumR(4, 8, r => r.score), caught: sumR(0, 8, r => r.caught),
    psEarly, psLate, fell: psEarly != null && psLate != null && psLate < psEarly,
    stuckPct: 100 * sumR(0, 8, r => r.stuckTicks) / sumTicks,
    r58StuckPct: 100 * sumR(4, 8, r => r.stuckTicks) / (sumTicks / 2),
    metPerRound: sumMet / nRounds, activeWires: lastActiveWires, totalCand: lastTotalPl,
    r8WallSteer: r8wXX > 1e-9 ? r8wXY / r8wXX : 0,
    r8FoodSteer: r8fXX > 1e-9 ? r8fXY / r8fXX : 0,
    r8PoisSteer: r8pXX > 1e-9 ? r8pXY / r8pXX : 0,
    rounds,
  };
}

const args = process.argv.slice(2);
const SA = load();
SA.setEnv('bug', { task: 'normal', sotaPhysics: false });
const TUNE = [101, 102];

const fmtRow = (lbl, r0, r1) => {
  const s = arr => {
    const m = fn => arr.reduce((a, x) => a + fn(x), 0) / arr.length;
    const fell = arr.filter(x => x.fell).length;
    return `f=${m(x=>x.food).toFixed(0).padStart(3)} p=${m(x=>x.poison).toFixed(0).padStart(3)} scr=${m(x=>x.score).toFixed(0).padStart(4)}(R58:${m(x=>x.r58Score).toFixed(0).padStart(3)}) PS ${(100*m(x=>x.psEarly??.5)).toFixed(0)}->${(100*m(x=>x.psLate??.5)).toFixed(0)}%(${fell}/2) stk=${m(x=>x.stuckPct).toFixed(0).padStart(2)}%`;
  };
  const st = `w/f/p=${r0[0].r8WallSteer.toFixed(2)}/${r0[0].r8FoodSteer.toFixed(2)}/${r0[0].r8PoisSteer.toFixed(2)} wires=${r0[0].activeWires}/${r0[0].totalCand}`;
  return `${lbl.padEnd(28)} | c0: ${s(r0)} | c1: ${s(r1)} | ${st}`;
};

if (args.includes('--s1')) {
  console.log('=== RUN 14 / TEST #7 STAGE 1: GRAND SYNTHESIS (0-Wire Stigmergic Pre-Network + Spiking Astrocyte Syncytium, tune 101, 102) ===');
  const base = { keepFrac: 0.25, eta: 1.5, wScale: 36, evap: 0.0005, gWall: 0.0, stdpLr: 0.04 };
  const cases = [
    ['Stig_Pure (Test #3, lr=0)',   'stig_pure',    base],
    ['Sparse_Rand 25% + Glia',      'sparse_rand',  base],
    ['Dense_Rand 100% + Glia',      'dense_rand',   Object.assign({}, base, { keepFrac: 1.0 })],
    ['Prewired_G8 (Test #1 ceil)',  'prewired_g8',  base],
    ['S7-1 cont blend=0.00 lr=.04', 'stig_spkglia', Object.assign({}, base, { blend: 0.00, critTicks: 0 })],
    ['S7-2 cont blend=0.15 lr=.04', 'stig_spkglia', Object.assign({}, base, { blend: 0.15, critTicks: 0 })],
    ['S7-3 cont blend=0.35 lr=.04', 'stig_spkglia', Object.assign({}, base, { blend: 0.35, critTicks: 0 })],
    ['S7-4 crit=4500 bl=0.00',      'stig_spkglia', Object.assign({}, base, { blend: 0.00, critTicks: 4500 })],
    ['S7-5 crit=4500 bl=0.15',      'stig_spkglia', Object.assign({}, base, { blend: 0.15, critTicks: 4500 })],
    ['S7-6 crit=3000 bl=0.15',      'stig_spkglia', Object.assign({}, base, { blend: 0.15, critTicks: 3000 })],
    ['S7-7 cont bl=0.15 lr=.02',    'stig_spkglia', Object.assign({}, base, { blend: 0.15, critTicks: 0, stdpLr: 0.02 })],
    ['CTRL: S7-2 SHUFFLED',         'stig_shuf',    Object.assign({}, base, { blend: 0.15, critTicks: 0 })],
  ];
  for (const [name, mode, cfg] of cases) {
    const r0 = TUNE.map(s => runLifetimeR14(SA, mode, cfg, s, { colorMode: 0 }));
    const r1 = TUNE.map(s => runLifetimeR14(SA, mode, cfg, s, { colorMode: 1 }));
    console.log(fmtRow(name, r0, r1));
  }
} else if (args.includes('--confirm')) {
  const winArg = args.find(a => a.startsWith('--win='))?.slice(6) || 'S7-2';
  const base = { keepFrac: 0.25, eta: 1.5, wScale: 36, evap: 0.0005, gWall: 0.0, stdpLr: 0.04 };
  const WINNERS = {
    'S7-1': Object.assign({}, base, { blend: 0.00, critTicks: 0 }),
    'S7-2': Object.assign({}, base, { blend: 0.15, critTicks: 0 }),
    'S7-3': Object.assign({}, base, { blend: 0.35, critTicks: 0 }),
    'S7-4': Object.assign({}, base, { blend: 0.00, critTicks: 4500 }),
    'S7-5': Object.assign({}, base, { blend: 0.15, critTicks: 4500 }),
    'S7-6': Object.assign({}, base, { blend: 0.15, critTicks: 3000 }),
    'S7-7': Object.assign({}, base, { blend: 0.15, critTicks: 0, stdpLr: 0.02 }),
  };
  const W = WINNERS[winArg] || WINNERS['S7-2'];
  const SEEDS = Array.from({ length: 16 }, (_, i) => 1501 + i);

  const summarize = rows => {
    const n = rows.length, mean = fn => rows.reduce((s, x) => s + fn(x), 0) / n;
    const perRound = Array.from({ length: 8 }, (_, r) => {
      const f = rows.reduce((s, x) => s + x.rounds[r].food, 0), p = rows.reduce((s, x) => s + x.rounds[r].poison, 0);
      return { round: r + 1, food: f / n, poison: p / n, poisonSharePooled: (f + p) > 0 ? p / (f + p) : null, stuckPct: rows.reduce((s, x) => s + x.rounds[r].stuckPct, 0) / n, score: (f - p) / n };
    });
    return {
      n, food: mean(x => x.food), poison: mean(x => x.poison), score: mean(x => x.score), r58Score: mean(x => x.r58Score),
      psEarly: mean(x => x.psEarly ?? 0.5), psLate: mean(x => x.psLate ?? 0.5), fellCount: rows.filter(x => x.fell).length,
      stuckPct: mean(x => x.stuckPct), r58StuckPct: mean(x => x.r58StuckPct), metPerRound: mean(x => x.metPerRound),
      activeWires: mean(x => x.activeWires), totalCand: rows[0].totalCand,
      r8WallSteer: mean(x => x.r8WallSteer), r8FoodSteer: mean(x => x.r8FoodSteer), r8PoisSteer: mean(x => x.r8PoisSteer),
      perRound,
    };
  };

  console.log(`=== RUN 14 / TEST #7 HELD-OUT 16-SEED CONFIRMATION (winner=${winArg}, untouched seeds 1501..1516) ===`);
  console.log('FROZEN_S7:', JSON.stringify(W));

  const out = { timestamp: new Date().toISOString(), winner: winArg, seeds: SEEDS, config: W, sets: {} };
  const arms = [
    ['Stig_SpkGlia',      'stig_spkglia', W],
    ['Stig_SpkGlia_Shuf', 'stig_shuf',    W],
    ['Stig_Pure',         'stig_pure',    W],
    ['Sparse_Rand_Glia',  'sparse_rand',  W],
    ['Dense_Rand_Glia',   'dense_rand',   Object.assign({}, W, { keepFrac: 1.0 })],
    ['Prewired_G8',       'prewired_g8',  W],
  ];
  const sets = [
    ['normal_c0',  { task: 'normal', colorMode: 0 }],
    ['swapped_c1', { task: 'normal', colorMode: 1 }],
    ['hard',       { task: 'hard',   colorMode: null }],
  ];
  for (const [setName, envOpts] of sets) {
    out.sets[setName] = {};
    console.log(`\n--- SET: ${setName} ---`);
    for (const [arm, mode, cfg] of arms) {
      const rows = SEEDS.map(s => runLifetimeR14(SA, mode, cfg, s, envOpts));
      const sum = summarize(rows);
      out.sets[setName][arm] = { summary: sum, rows };
      const rPS = sum.perRound.map(r => r.poisonSharePooled != null ? (100 * r.poisonSharePooled).toFixed(0) + '%' : 'na').join(' ');
      console.log(`${arm.padEnd(18)} | f=${sum.food.toFixed(1).padStart(5)} p=${sum.poison.toFixed(1).padStart(5)} scr=${sum.score.toFixed(1).padStart(6)}(R58:${sum.r58Score.toFixed(1).padStart(5)}) PS ${(100*sum.psEarly).toFixed(1)}->${(100*sum.psLate).toFixed(1)}% fell=${String(sum.fellCount).padStart(2)}/16 stk=${sum.stuckPct.toFixed(1).padStart(4)}% wires=${sum.activeWires.toFixed(0)}/${sum.totalCand} | w/f/p=${sum.r8WallSteer.toFixed(2)}/${sum.r8FoodSteer.toFixed(2)}/${sum.r8PoisSteer.toFixed(2)} | R1..8: ${rPS}`);
    }
  }

  const pairGt = (set, a, b, fn) => SEEDS.filter((_, i) => fn(out.sets[set][a].rows[i]) > fn(out.sets[set][b].rows[i])).length;
  const gates = {
    gate7A_vs_StigPure:   { c0: pairGt('normal_c0', 'Stig_SpkGlia', 'Stig_Pure', r => r.score), c1: pairGt('swapped_c1', 'Stig_SpkGlia', 'Stig_Pure', r => r.score), hard: pairGt('hard', 'Stig_SpkGlia', 'Stig_Pure', r => r.score), stk_c0: [+out.sets.normal_c0.Stig_SpkGlia.summary.stuckPct.toFixed(1), +out.sets.normal_c0.Stig_Pure.summary.stuckPct.toFixed(1)], target: '>= 12/16 each + lower stk' },
    gate7B_vs_SparseRand: { c0: pairGt('normal_c0', 'Stig_SpkGlia', 'Sparse_Rand_Glia', r => r.score), c1: pairGt('swapped_c1', 'Stig_SpkGlia', 'Sparse_Rand_Glia', r => r.score), target: '>= 12/16 each' },
    gate7B_vs_Shuf:       { c0: pairGt('normal_c0', 'Stig_SpkGlia', 'Stig_SpkGlia_Shuf', r => r.score), c1: pairGt('swapped_c1', 'Stig_SpkGlia', 'Stig_SpkGlia_Shuf', r => r.score), target: '>= 12/16 each' },
    gate7C_vs_DenseRand:  {
      c0_paired: pairGt('normal_c0', 'Stig_SpkGlia', 'Dense_Rand_Glia', r => r.score),
      c1_paired: pairGt('swapped_c1', 'Stig_SpkGlia', 'Dense_Rand_Glia', r => r.score),
      hard_paired: pairGt('hard', 'Stig_SpkGlia', 'Dense_Rand_Glia', r => r.score),
      mean_scores: {
        c0: [+out.sets.normal_c0.Stig_SpkGlia.summary.score.toFixed(1), +out.sets.normal_c0.Dense_Rand_Glia.summary.score.toFixed(1)],
        c1: [+out.sets.swapped_c1.Stig_SpkGlia.summary.score.toFixed(1), +out.sets.swapped_c1.Dense_Rand_Glia.summary.score.toFixed(1)],
        hard: [+out.sets.hard.Stig_SpkGlia.summary.score.toFixed(1), +out.sets.hard.Dense_Rand_Glia.summary.score.toFixed(1)],
      },
      pctOfPrewiredG8: {
        c0: +(100 * out.sets.normal_c0.Stig_SpkGlia.summary.score / Math.max(1e-6, out.sets.normal_c0.Prewired_G8.summary.score)).toFixed(1),
        c1: +(100 * out.sets.swapped_c1.Stig_SpkGlia.summary.score / Math.max(1e-6, out.sets.swapped_c1.Prewired_G8.summary.score)).toFixed(1),
      },
    },
  };
  gates.gate7A_pass = gates.gate7A_vs_StigPure.c0 >= 12 && gates.gate7A_vs_StigPure.c1 >= 12 && out.sets.normal_c0.Stig_SpkGlia.summary.stuckPct < out.sets.normal_c0.Stig_Pure.summary.stuckPct;
  gates.gate7B_pass = gates.gate7B_vs_SparseRand.c0 >= 12 && gates.gate7B_vs_SparseRand.c1 >= 12 && gates.gate7B_vs_Shuf.c0 >= 12 && gates.gate7B_vs_Shuf.c1 >= 12;
  gates.gate7C_pass = out.sets.normal_c0.Stig_SpkGlia.summary.score > out.sets.normal_c0.Dense_Rand_Glia.summary.score && out.sets.swapped_c1.Stig_SpkGlia.summary.score > out.sets.swapped_c1.Dense_Rand_Glia.summary.score && out.sets.hard.Stig_SpkGlia.summary.score > out.sets.hard.Dense_Rand_Glia.summary.score;
  out.gates = gates;

  console.log('\n=== RUN 14 / TEST #7 PRE-REGISTERED GATE VERDICT (seeds 1501..1516) ===');
  console.log(JSON.stringify(gates, null, 2));
  const outPath = path.join(__dirname, 'bug_run14_synthesis_results.json');
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
  console.log('Saved full per-seed & per-round results to', outPath);
} else {
  console.log('Specify --s1 or --confirm --win=S7-X');
}
