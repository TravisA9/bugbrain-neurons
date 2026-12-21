'use strict';
// Run 24: Grand Synthesis — 0-Wire Bilateral Callosal Critical-Period Embryo (SA-6 + Callosal Stigmergy + T-6 Glia + Myelin_Act)
// Pre-registration: bugexp/run/bug_generalization_prereg.md (Section 29)
// Usage (from bugexp/):
//   node run/bug_run24_grand_synthesis_exp.js --s1                  (Stage 1 on tune seeds [101, 102])
//   node run/bug_run24_grand_synthesis_exp.js --confirm --win=GS-X  (16 untouched seeds [2501..2516])

const fs = require('fs');
const path = require('path');
const load = require('../js/node_load.js');

const r14Src = fs.readFileSync(path.join(__dirname, 'bug_run14_synthesis_exp.js'), 'utf8');
const createSynthPlan = new Function(r14Src.slice(r14Src.indexOf('function createSynthPlan'), r14Src.indexOf('// Grand Synthesis Controller')) + '\nreturn createSynthPlan;')();

function makeGrandState(SA, net, mode, cfg, seed) {
  const g = net.g, N = net.N, o0 = g.nIn + g.nHid, pl = net.plastic, pos = g.pos;
  const rng = SA.mulberry32((0x5724a0 ^ Math.imul(seed, 2654435761)) >>> 0);
  const keepFrac = cfg.keepFrac != null ? cfg.keepFrac : 0.25;
  const kBudget = Math.max(1, Math.round(pl.length * keepFrac));

  const isPre = new Uint8Array(N), isPost = new Uint8Array(N);
  for (let q = 0; q < pl.length; q++) { const k = pl[q]; isPre[net.pres[k]] = 1; isPost[net.posts[k]] = 1; }

  const tileMap = new Map(), cellTile = new Int32Array(N).fill(-1), tLam = [], tX = [], tCells = [];
  const lamMap = new Map(), cellLam = new Int32Array(N).fill(-1), lamCells = [], lamSyns = [];
  for (let i = 0; i < N; i++) {
    if (!isPre[i]) continue;
    const px = pos[i][0], py = pos[i][1];
    const iy = Math.floor((py + 1) * 24 + 1e-4), ix = Math.round(px * 5), key = iy * 1024 + ix;
    let tid = tileMap.get(key);
    if (tid == null) { tid = tCells.length; tileMap.set(key, tid); tLam.push(iy); tX.push(0); tCells.push([]); }
    tCells[tid].push(i); tX[tid] += px; cellTile[i] = tid;
    let lid = lamMap.get(iy);
    if (lid == null) { lid = lamCells.length; lamMap.set(iy, lid); lamCells.push([]); lamSyns.push([]); }
    lamCells[lid].push(i); cellLam[i] = lid;
  }
  const nS = tCells.length, nL = lamCells.length;
  for (let a = 0; a < nS; a++) tX[a] /= tCells[a].length;

  const perm = Int32Array.from({ length: nS }, (_, i) => i);
  if (mode === 'grand_shuf' && nS > 1) {
    for (let i = nS - 1; i > 0; i--) { const j = (rng() * (i + 1)) | 0; const t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
  }
  const invPerm = new Int32Array(nS); for (let i = 0; i < nS; i++) invPerm[perm[i]] = i;

  // Mirror state tile purely from 2D g.pos (same lamina, x_mirror ~ -x) via logical coords (invPerm/perm for shuf parity)
  const mirrorTile = new Int32Array(nS).fill(-1);
  for (let a = 0; a < nS; a++) {
    const la = invPerm[a], xL = tX[la];
    if (Math.abs(xL) <= 0.08) continue;
    let best = -1, bestD = 0.25;
    for (let lb = 0; lb < nS; lb++) {
      if (tLam[lb] !== tLam[la]) continue;
      const d = Math.abs(tX[lb] + xL);
      if (d < bestD) { bestD = d; best = perm[lb]; }
    }
    mirrorTile[a] = best;
  }

  const zMap = new Map(), postZone = new Int32Array(N).fill(-1), zCells = [], zLam = [], zRing = [], zX = [];
  for (let j = 0; j < N; j++) {
    if (!isPost[j]) continue;
    const px = pos[j][0], py = pos[j][1];
    const iy = Math.floor((py + 1) * 24 + 1e-4), tx = Math.round(px / 0.54), key = iy * 1024 + tx;
    let zid = zMap.get(key);
    if (zid == null) { zid = zCells.length; zMap.set(key, zid); zCells.push([]); zLam.push(iy); zRing.push(Math.abs(px) > 0.27 ? 1 : 0); zX.push(0); }
    zCells[zid].push(j); zX[zid] += px; postZone[j] = zid;
  }
  const nZ = zCells.length;
  for (let z = 0; z < nZ; z++) zX[z] /= zCells[z].length;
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
  const synA = new Int32Array(pl.length), synZ = new Int32Array(pl.length), synL = new Int32Array(pl.length);
  for (let q = 0; q < pl.length; q++) {
    const pre = net.pres[pl[q]];
    synA[q] = cellTile[pre]; synZ[q] = postZone[net.posts[pl[q]]];
    const lid = cellLam[pre]; synL[q] = lid;
    if (lid >= 0) lamSyns[lid].push(q);
  }
  if (!net.prunedMask) net.prunedMask = new Uint8Array(net.ws.length);

  if (mode === 'prewired_g8') {
    mask.fill(1);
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
    for (let q = 0; q < pl.length; q++) { const k = pl[q]; net.ws[k] = 0; net.prunedMask[k] = 1; }
  }

  if (net.p.progMature > 0 && net.prog && (mode === 'grand' || mode === 'grand_shuf' || mode === 'sa6')) {
    net.initProgressMaturation();
  }
  const nAZ = nS * nZ;
  return {
    mode, cfg, kBudget, nS, nZ, nAZ, nL, tCells, zCells, zOut, zSign, zGroups, diffB, diffK, mirrorTile, mirrorZone,
    synA, synZ, synL, lamCells, lamSyns, mask,
    lamEvid: new Float32Array(nL), lamMat: new Float32Array(nL),
    savedW: new Float32Array(pl.length),
    my: new Float32Array(pl.length), scApp: new Float32Array(pl.length).fill(1),
    fwd: new Float32Array(nS), actO: new Float32Array(nZ), ctrO: new Float32Array(nZ),
    trail: new Float32Array(nAZ), corr: new Float32Array(nAZ), dCorr: new Float32Array(nAZ), effC: new Float32Array(nAZ), tmpC: new Float32Array(nAZ),
    activeWires: mode === 'prewired_g8' || mode === 'dense_rand' ? pl.length : mode === 'sparse_rand' ? kBudget : 0,
    tick: 0,
  };
}

function updateLaminaGrand(net, st, lid) {
  const pl = net.plastic, synA = st.synA, synZ = st.synZ, nZ = st.nZ, corr = st.corr;
  const keepFrac = st.cfg.keepFrac != null ? st.cfg.keepFrac : 0.25;
  const wScale = st.cfg.wScale || 36, adultPN = st.cfg.adultPreNorm != null ? st.cfg.adultPreNorm : 40;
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

  for (const [pre, arr] of byPre.entries()) {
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
        const target = sumC > 1e-9 ? Math.min(30, wScale * (cv / sumC)) : 2.0;
        if (net.progressMaturation?.maturity[k] > 0) {
          const offset = net.ws[k] - net.w0[k];
          net.w0[k] = target;
          net.ws[k] = net.boundYoungProgress(k, target + offset);
        } else {
          net.ws[k] = target;
          net.w0[k] = net.ws[k];
        }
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

function preTickGrand(net, st) {
  if (st.mode !== 'grand' && st.mode !== 'grand_shuf' && st.mode !== 'sa6') return;
  const mStart = st.cfg.mStart != null ? st.cfg.mStart : 0.15;
  const pl = net.plastic, synL = st.synL, mat = st.lamMat, sv = st.savedW, ws = net.ws;
  for (let q = 0; q < pl.length; q++) {
    const lid = synL[q];
    if (lid >= 0 && mat[lid] < mStart) sv[q] = ws[pl[q]];
  }
}

function postTickGrand(SA, net, st) {
  const isDev = st.mode === 'grand' || st.mode === 'grand_shuf' || st.mode === 'sa6';
  const pl = net.plastic, synL = st.synL, mat = st.lamMat;
  const mStart = st.cfg.mStart != null ? st.cfg.mStart : 0.15;
  const tr = net.fastE ? net.trS : net.trace, kTr = (1 - (net.dtF ? net.td : 0.9)) * (net.fastE ? net.trG : 1);

  if (isDev) {
    st.tick++;
    const sv = st.savedW, ws = net.ws;
    for (let q = 0; q < pl.length; q++) {
      const lid = synL[q];
      if (lid >= 0 && mat[lid] < mStart) {
        const k = pl[q];
        if (net.progressMaturation && !net.prunedMask[k]) ws[k] = net.retainYoungProgress(k, sv[q], st.tick);
        else ws[k] = sv[q];
        net.elig[k] = 0;
      }
      if (net.progressMaturation && net.prunedMask[pl[q]]) net.resetProgressMaturation(pl[q]);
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
        // Same-hemisphere laminar diffusion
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
        // Bilateral callosal mirror stigmergy: (a, z) <-> (mirrorTile[a], mirrorZone[z]) purely from 2D g.pos!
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
      if (st.tick >= 1500 && net.chs && net.chs[0] && net.chs[0].gWall > 0) net.chs[0].gWall = 0.0;
      const tWire = st.cfg.tWire || 150;
      if (st.tick % tWire === 0) {
        for (let L = 0; L < st.nL; L++) updateLaminaGrand(net, st, L);
      }
    }
  }

  // Activity-only adult oligodendrocyte myelination (Myelin_Act) on active mature wires
  const myGain = st.cfg.myelinGain || 0;
  if (myGain > 0 && SA.params.plasticity) {
    const ws = net.ws, w0 = net.w0, pres = net.pres, posts = net.posts, my = st.my, scApp = st.scApp, wMax = SA.params.wMax;
    for (let q = 0; q < pl.length; q++) {
      if (isDev) { const lid = synL[q]; if (!st.mask[q] || (lid >= 0 && mat[lid] < mStart)) continue; }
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

function runLifetimeR24(SA, mode, cfg, seed, opts) {
  opts = opts || {};
  const task = opts.task || 'normal', colorMode = opts.colorMode, randomValence = colorMode != null;
  const nRounds = opts.rounds || 8, ticks = opts.ticks || 1500;
  const isPrewired = mode === 'prewired_g8';
  const isDev = mode === 'grand' || mode === 'grand_shuf' || mode === 'sa6';
  const planCfg = Object.assign({}, cfg, {
    oppSurround: isPrewired ? 1 : 0, oppSurroundW: isPrewired ? 1.6 : 0,
    wAnchor: isPrewired ? 0.006 : (isDev ? (cfg.pnnAnchor != null ? cfg.pnnAnchor : 0.004) : 0.006),
    preNorm: isDev ? (cfg.adultPreNorm != null ? cfg.adultPreNorm : 40) : 56,
    lr: cfg.stdpLr != null ? cfg.stdpLr : 0.04,
    oppD2: 0.50,
    actNoise: isPrewired ? 0.2 : (cfg.actNoise != null ? cfg.actNoise : 0.35),
    outHomeoRate: cfg.outHomeoRate != null ? cfg.outHomeoRate : 0.35,
    glia: 3, gliaCorr: cfg.gliaCorr != null ? cfg.gliaCorr : 0.10,
    gliaCallosal: cfg.gliaCallosal != null ? cfg.gliaCallosal : 0.75,
    gliaFlow: cfg.gliaFlow != null ? cfg.gliaFlow : 0.15,
    gliaSharp: cfg.gliaSharp != null ? cfg.gliaSharp : 0,
    gliaShuffle: mode === 'grand_shuf' ? 1 : 0,
    gWall: isDev ? (cfg.devGWall != null ? cfg.devGWall : 0.0) : 0.0,
  });

  const E = SA.setEnv('bug', { task, randomValence, sotaPhysics: false, episodeTicks: ticks });
  const genome = createSynthPlan(SA, planCfg, E.spec);
  genome.pl.gliaCorr = planCfg.gliaCorr;
  genome.pl.gliaCallosal = planCfg.gliaCallosal;
  genome.pl.gliaSharp = planCfg.gliaSharp;
  const brain = SA.growCell(genome, { seed: seed * 31 + 7, spec: E.spec });

  let savedWs = null, savedW0 = null, savedPruned = null, savedGlia = null, savedThr = null, savedOutBias = null, savedSt = null, savedGWall = null;
  const rounds = [];
  let sumTicks = 0, lastActiveWires = 0, lastTotalPl = 0;

  for (let r = 0; r < nRounds; r++) {
    const arenaSeed = colorMode != null ? ((seed * 100 + r) * 2 + colorMode) : (seed * 100 + r);
    const ag = new SA.Agent(genome, arenaSeed, brain, E);
    const st = makeGrandState(SA, ag.net, mode, cfg, seed);
    if (savedWs) {
      ag.net.ws.set(savedWs);
      if (savedW0) ag.net.w0.set(savedW0);
      if (savedPruned && ag.net.prunedMask) ag.net.prunedMask.set(savedPruned);
      if (savedGWall != null && ag.net.chs && ag.net.chs[0]) ag.net.chs[0].gWall = savedGWall;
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
      if (savedSt) {
        st.corr.set(savedSt.corr); st.trail.set(savedSt.trail); st.mask.set(savedSt.mask);
        st.lamEvid.set(savedSt.lamEvid); st.lamMat.set(savedSt.lamMat);
        st.my.set(savedSt.my); st.scApp.set(savedSt.scApp);
        st.activeWires = savedSt.activeWires; st.tick = savedSt.tick;
      }
    }

    for (let t = 0; t < ticks; t++) {
      preTickGrand(ag.net, st);
      ag.tick();
      postTickGrand(SA, ag.net, st);
    }

    savedWs = Float32Array.from(ag.net.ws); savedW0 = Float32Array.from(ag.net.w0);
    if (ag.net.prunedMask) savedPruned = Uint8Array.from(ag.net.prunedMask);
    savedGWall = ag.net.chs && ag.net.chs[0] ? ag.net.chs[0].gWall : 0;
    if (ag.net.glia) {
      savedGlia = {
        Val: Float32Array.from(ag.net.glia.Val), z: Float32Array.from(ag.net.glia.z), xPrev: Float32Array.from(ag.net.glia.xPrev),
        Vprev: ag.net.glia.Vprev, Ca: Float32Array.from(ag.net.glia.Ca), CaPrev: Float32Array.from(ag.net.glia.CaPrev),
        novel: ag.net.glia.novel, uT: Float32Array.from(ag.net.glia.uT), E: Float32Array.from(ag.net.glia.E),
        meanGate: ag.net.glia.meanGate,
        corr: ag.net.glia.corr ? { mu: Float32Array.from(ag.net.glia.corr.mu), va: Float32Array.from(ag.net.glia.corr.va), pCov: Float32Array.from(ag.net.glia.corr.pCov), pGate: Float32Array.from(ag.net.glia.corr.pGate), ticks: ag.net.glia.corr.ticks } : null,
      };
    }
    if (ag.net.thr) savedThr = Float32Array.from(ag.net.thr);
    if (ag.net.outBias) savedOutBias = Float32Array.from(ag.net.outBias);
    savedSt = {
      corr: Float32Array.from(st.corr), trail: Float32Array.from(st.trail), mask: Uint8Array.from(st.mask),
      lamEvid: Float32Array.from(st.lamEvid), lamMat: Float32Array.from(st.lamMat),
      my: Float32Array.from(st.my), scApp: Float32Array.from(st.scApp),
      activeWires: st.activeWires, tick: st.tick,
    };
    lastActiveWires = st.activeWires; lastTotalPl = ag.net.plastic.length;

    const w = ag.task, bites = w.food + w.poison;
    sumTicks += ticks;
    rounds.push({ round: r + 1, food: w.food, poison: w.poison, poisonShare: bites > 0 ? w.poison / bites : null, stuckTicks: w.stuckTicks, stuckPct: 100 * w.stuckTicks / ticks, caught: w.caught || 0, score: w.food - w.poison - (w.caught || 0) * 2 });
  }

  const sumR = (a, b, fn) => rounds.slice(a, b).reduce((s, r) => s + fn(r), 0);
  const psSpan = (a, b) => { const f = sumR(a, b, r => r.food), p = sumR(a, b, r => r.poison); return (f + p) > 0 ? p / (f + p) : null; };
  const psEarly = psSpan(0, 4), psLate = psSpan(4, 8);
  return {
    seed, food: sumR(0, 8, r => r.food), poison: sumR(0, 8, r => r.poison), score: sumR(0, 8, r => r.score),
    r58Score: sumR(4, 8, r => r.score), caught: sumR(0, 8, r => r.caught),
    psEarly, psLate, fell: psEarly != null && psLate != null && psLate < psEarly,
    stuckPct: 100 * sumR(0, 8, r => r.stuckTicks) / sumTicks,
    activeWires: lastActiveWires, totalPl: lastTotalPl, wirePct: 100 * lastActiveWires / Math.max(1, lastTotalPl),
    rounds,
  };
}

const SA6_REF = { eMat: 24, mStart: 0.15, wCD47: 4.5, gliaCallosal: 0.45, gliaFlow: 0.0, callosalStig: 0.0, myelinGain: 0.0, devGWall: 0.0, keepFrac: 0.25, adultPreNorm: 32, pnnAnchor: 0.004 };
const CANDIDATES = {
  'GS-1': Object.assign({}, SA6_REF, { callosalStig: 0.60, gliaCallosal: 0.75 }),
  'GS-2': Object.assign({}, SA6_REF, { callosalStig: 0.60, gliaCallosal: 0.75, gliaFlow: 0.15, adultPreNorm: 40 }),
  'GS-3': Object.assign({}, SA6_REF, { callosalStig: 0.60, gliaCallosal: 0.75, gliaFlow: 0.15, adultPreNorm: 40, myelinGain: 0.25 }),
  'GS-4': Object.assign({}, SA6_REF, { callosalStig: 0.75, gliaCallosal: 0.75, gliaFlow: 0.15, adultPreNorm: 44, myelinGain: 0.25, eMat: 18, outHomeoRate: 0.42 }),
  'GS-5': Object.assign({}, SA6_REF, { callosalStig: 0.75, gliaCallosal: 0.75, gliaFlow: 0.15, adultPreNorm: 48, myelinGain: 0.20, keepFrac: 0.30 }),
  'GS-6': Object.assign({}, SA6_REF, { callosalStig: 0.75, gliaCallosal: 0.75, gliaFlow: 0.15, adultPreNorm: 44, myelinGain: 0.00, gliaSharp: 2.0, outHomeoRate: 0.42 }),
};

const args = process.argv.slice(2);
const SA = load();
SA.setEnv('bug', { task: 'normal', sotaPhysics: false });
const avg = (arr, fn) => arr.reduce((a, x) => a + fn(x), 0) / arr.length;

if (args.includes('--s1')) {
  const TUNE = [101, 102];
  console.log('=== RUN 24 STAGE 1: 0-WIRE GRAND SYNTHESIS (SA-6 + Callosal Stig + T-6 + Myelin_Act, tune 101, 102) ===');
  const cases = [
    ['REF: Prewired_T6 (100%)', 'prewired_g8', { gliaCallosal: 0.75, gliaFlow: 0.15 }],
    ['REF: Dense_Rand (100%)',  'dense_rand',  { gliaCallosal: 0.75, gliaFlow: 0.15 }],
    ['REF: SA-6 (Run 21, 0w)',  'sa6',         SA6_REF],
    ...Object.entries(CANDIDATES).map(([k, cfg]) => [k, 'grand', cfg]),
    ['CTRL: GS-3 SHUF',         'grand_shuf',  CANDIDATES['GS-3']],
  ];
  for (const [name, mode, cfg] of cases) {
    const r0 = TUNE.map(s => runLifetimeR24(SA, mode, cfg, s, { colorMode: 0 }));
    const r1 = TUNE.map(s => runLifetimeR24(SA, mode, cfg, s, { colorMode: 1 }));
    const rh = TUNE.map(s => runLifetimeR24(SA, mode, cfg, s, { task: 'hard' }));
    console.log(
      `${name.padEnd(24)} | w=${avg(r0,x=>x.wirePct).toFixed(0).padStart(3)}%` +
      ` | c0: f=${avg(r0,x=>x.food).toFixed(0).padStart(3)} scr=${avg(r0,x=>x.score).toFixed(0).padStart(4)}(R58:${avg(r0,x=>x.r58Score).toFixed(0).padStart(3)}) PS${(100*avg(r0,x=>x.psLate??.5)).toFixed(0).padStart(2)}% stk${avg(r0,x=>x.stuckPct).toFixed(0).padStart(2)}%` +
      ` | c1: f=${avg(r1,x=>x.food).toFixed(0).padStart(3)} scr=${avg(r1,x=>x.score).toFixed(0).padStart(4)}(R58:${avg(r1,x=>x.r58Score).toFixed(0).padStart(3)})` +
      ` | h: scr=${avg(rh,x=>x.score).toFixed(0).padStart(4)}(R58:${avg(rh,x=>x.r58Score).toFixed(0).padStart(3)})`
    );
  }
} else if (args.includes('--confirm')) {
  const winArg = args.find(a => a.startsWith('--win='))?.slice(6) || 'GS-3';
  const W = CANDIDATES[winArg] || CANDIDATES['GS-3'];
  const SEEDS = Array.from({ length: 16 }, (_, i) => 2501 + i);

  console.log(`=== RUN 24 HELD-OUT 16-SEED CONFIRMATION: 0-WIRE GRAND SYNTHESIS (winner=${winArg}, untouched seeds 2501..2516) ===`);
  console.log('FROZEN_GS:', JSON.stringify(W));

  const out = { timestamp: new Date().toISOString(), winner: winArg, seeds: SEEDS, config: W, sets: {} };
  const sumRows = rows => ({
    n: rows.length, food: avg(rows, x => x.food), poison: avg(rows, x => x.poison), score: avg(rows, x => x.score),
    r58Score: avg(rows, x => x.r58Score), psEarly: avg(rows, x => x.psEarly ?? 0.5), psLate: avg(rows, x => x.psLate ?? 0.5),
    fellCount: rows.filter(x => x.fell).length, stuckPct: avg(rows, x => x.stuckPct),
    activeWires: avg(rows, x => x.activeWires), wirePct: avg(rows, x => x.wirePct),
  });

  const ARMS = [
    ['Grand_0Wire', 'grand',       W],
    ['Grand_Shuf',  'grand_shuf',  W],
    ['SA6_Ref',     'sa6',         SA6_REF],
    ['Sparse_Rand', 'sparse_rand', W],
    ['Dense_Rand',  'dense_rand',  { gliaCallosal: 0.75, gliaFlow: 0.15 }],
    ['Prewired_G8', 'prewired_g8', { gliaCallosal: 0.0,  gliaFlow: 0.25 }],
    ['Prewired_T6', 'prewired_g8', { gliaCallosal: 0.75, gliaFlow: 0.15 }],
  ];

  for (const [setName, envOpts] of [['normal_c0', { task: 'normal', colorMode: 0 }], ['swapped_c1', { task: 'normal', colorMode: 1 }], ['hard', { task: 'hard', colorMode: null }]]) {
    out.sets[setName] = {};
    console.log(`\n--- SET: ${setName} ---`);
    for (const [arm, mode, cfg] of ARMS) {
      const rows = SEEDS.map(s => runLifetimeR24(SA, mode, cfg, s, envOpts));
      const sum = sumRows(rows);
      out.sets[setName][arm] = { summary: sum, rows };
      console.log(
        `${arm.padEnd(13)} | w=${sum.wirePct.toFixed(1).padStart(5)}% | f=${sum.food.toFixed(1).padStart(5)} p=${sum.poison.toFixed(1).padStart(5)} scr=${sum.score.toFixed(1).padStart(6)}(R58:${sum.r58Score.toFixed(1).padStart(5)}) ` +
        `PS ${(100*sum.psEarly).toFixed(1)}->${(100*sum.psLate).toFixed(1)}% fell=${String(sum.fellCount).padStart(2)}/16 stk=${sum.stuckPct.toFixed(1).padStart(4)}%`
      );
    }
  }

  const pairGt = (set, a, b) => SEEDS.filter((_, i) => out.sets[set][a].rows[i].score > out.sets[set][b].rows[i].score).length;
  const gS = set => out.sets[set].Grand_0Wire.summary.score;
  const sS = set => out.sets[set].SA6_Ref.summary.score;
  const dS = set => out.sets[set].Dense_Rand.summary.score;
  const pG8 = set => out.sets[set].Prewired_G8.summary.score;
  const gates = {
    gate24A_vs_SA6: { c0: [+gS('normal_c0').toFixed(1), +sS('normal_c0').toFixed(1)], c1: [+gS('swapped_c1').toFixed(1), +sS('swapped_c1').toFixed(1)], hard: [+gS('hard').toFixed(1), +sS('hard').toFixed(1)] },
    gate24A_vs_Shuf: { c0: pairGt('normal_c0', 'Grand_0Wire', 'Grand_Shuf'), c1: pairGt('swapped_c1', 'Grand_0Wire', 'Grand_Shuf'), hard: pairGt('hard', 'Grand_0Wire', 'Grand_Shuf') },
    gate24A_vs_SparseRand: { c0: pairGt('normal_c0', 'Grand_0Wire', 'Sparse_Rand'), c1: pairGt('swapped_c1', 'Grand_0Wire', 'Sparse_Rand') },
    gate24B_vs_DenseRand: { c0: [+gS('normal_c0').toFixed(1), +dS('normal_c0').toFixed(1)], c1: [+gS('swapped_c1').toFixed(1), +dS('swapped_c1').toFixed(1)], hard: [+gS('hard').toFixed(1), +dS('hard').toFixed(1)] },
    gate24B_pct_PrewiredG8: { c0: +(100 * gS('normal_c0') / pG8('normal_c0')).toFixed(1), c1: +(100 * gS('swapped_c1') / pG8('swapped_c1')).toFixed(1) },
  };
  gates.gate24A_pass = gS('normal_c0') > sS('normal_c0') && gS('swapped_c1') > sS('swapped_c1') && gS('hard') > sS('hard') && gates.gate24A_vs_Shuf.c0 >= 12 && gates.gate24A_vs_Shuf.c1 >= 12;
  gates.gate24B_pass = gS('normal_c0') > dS('normal_c0') && gS('swapped_c1') > dS('swapped_c1') && gS('hard') > dS('hard') && gates.gate24B_pct_PrewiredG8.c0 >= 85 && gates.gate24B_pct_PrewiredG8.c1 >= 85;
  out.gates = gates;
  console.log('\n=== RUN 24 PRE-REGISTERED GATE VERDICT (seeds 2501..2516) ===');
  console.log(JSON.stringify(gates, null, 2));
  const outPath = path.join(__dirname, 'bug_run24_grand_synthesis_results.json');
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
  console.log('Saved Run 24 results to', outPath);
} else {
  console.log('Specify --s1 or --confirm --win=GS-X');
}
