'use strict';
// Credit diagnosis harness (BRA credit). Lifecycles copied from ../life.js (lab: new Agent/round carrying weights+glia+thr+bias;
// arena: continuous Agent, garden), plus: (1) instrumented credit landing (o.obs), (2) idle trim after growth (o.trim),
// (3) new-cue learning test (cueLife). All options absent = the plain life.
const path = require('path');
const G = require('../genome.js');
module.exports = function (repo) {
  const SA = require(path.join(repo, 'js', 'node_load.js'))();
  const LAB = { lab_normal: { task: 'normal', cm: r => 0 }, lab_swapped: { task: 'normal', cm: r => 1 },
    lab_hard: { task: 'hard', cm: null }, lab_flip: { task: 'normal', cm: r => (r >= 4 ? 1 : 0) } };
  const ARENA = { arena_flash: 'flash', arena_predator: 'hard' };
  const STUCK_N = 30, STUCK_D2 = 100;
  const wallTouch = w => { const a = w.agent; return !!(a.contact[0] || a.contact[1] || a.contact[2] || w.bumped); };
  function snapGlia(g) {
    if (!g) return null;
    return { Val: Float32Array.from(g.Val), z: Float32Array.from(g.z), xPrev: Float32Array.from(g.xPrev), Vprev: g.Vprev,
      Ca: Float32Array.from(g.Ca), CaPrev: Float32Array.from(g.CaPrev), novel: g.novel, uT: Float32Array.from(g.uT), E: Float32Array.from(g.E), meanGate: g.meanGate,
      corr: g.corr ? { mu: Float32Array.from(g.corr.mu), va: Float32Array.from(g.corr.va), pCov: Float32Array.from(g.corr.pCov), pGate: Float32Array.from(g.corr.pGate), ticks: g.corr.ticks } : null };
  }
  function restoreGlia(g, s) {
    if (!g || !s) return;
    g.Val.set(s.Val); g.z.set(s.z); g.xPrev.set(s.xPrev); g.Vprev = s.Vprev; g.Ca.set(s.Ca); g.CaPrev.set(s.CaPrev);
    g.novel = s.novel; g.uT.set(s.uT); g.E.set(s.E); g.meanGate = s.meanGate;
    if (s.corr && g.corr) { g.corr.mu.set(s.corr.mu); g.corr.va.set(s.corr.va); g.corr.pCov.set(s.corr.pCov); g.corr.pGate.set(s.corr.pGate); g.corr.ticks = s.corr.ticks; }
  }
  function scoreRounds(rounds, ticksTotal) {
    const S = (a, b, f) => rounds.slice(a, b).reduce((s, r) => s + f(r), 0);
    return { food: S(0, 99, r => r.food), poison: S(0, 99, r => r.poison), caught: S(0, 99, r => r.caught), score: S(0, 99, r => r.score),
      r1: rounds[0].score, r14: S(0, 4, r => r.score), late4: S(rounds.length - 4, rounds.length, r => r.score), nR: rounds.length,
      stuckPct: 100 * S(0, 99, r => r.stuckTicks) / ticksTotal, wallStuckPct: 100 * S(0, 99, r => r.wallStuck || 0) / ticksTotal,
      rounds: rounds.map(r => [r.food, r.poison, r.caught, r.wallStuck || 0]) };
  }
  function gardenEnv(task, TICKS) {
    const params = SA.recommendedEnvParams('bug', { task }, ['task']);
    SA.setEnv('bug', Object.assign({}, params, { task, episodeTicks: TICKS }));
    const cur = SA.currentEnv(), garden = SA.bug.GARDEN;
    const P = Object.assign({}, cur.P, { task, episodeTicks: TICKS, sotaPhysics: false });
    return Object.assign({}, cur, { P, def: Object.assign({}, cur.def, { create: (s, p) => new SA.bug.World(s, p, garden) }) });
  }
  function mkGenome(spec, o) { const g = G.makeGenome(SA, spec, o.ablate || {}); if (o.noAnchor) g.pl.wAnchor = 0; if (o.pl) Object.assign(g.pl, o.pl); return g; }   // o.pl: extra plasticity genes (actElig ...)
  function mul32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  /* ---------- trim (idle cells removed after growth + juvenile phase) ---------- */
  // Sellers = hidden cells with a plastic excitatory output (the engine's econ definition); idle = silent (0 spikes) during a 1500-tick probe
  // life on a probe arena seed that is never scored (econStats silentFrac uses the same test: cumS === 0).
  function sellersOf(b) { const N = b.N, h0 = b.nIn, h1 = b.nIn + b.nHid, W = b.W, P = b.P, S = [];
    for (let i = h0; i < h1; i++) { const r = i * N; for (let j = 0; j < N; j++) if (W[r + j] > 0 && (!P || P[r + j])) { S.push(i); break; } } return S; }
  function c0Of(b) { const N = b.N, W = b.W, P = b.P, c = new Float64Array(N);
    for (let i = 0; i < N; i++) { const r = i * N; for (let j = 0; j < N; j++) { const w = W[r + j]; if (w > 0 && (!P || P[r + j])) c[j] += w; } } return c; }
  function probeSpikes(genome, grown, world, seed, mk) {
    const cnt = new Float64Array(grown.N); const prev = SA.params.plasticity; SA.params.plasticity = true;
    const ag = mk(); const hook = net => { const s = net.spk, n = net.nSpk; for (let q = 0; q < n; q++) cnt[s[q]]++; };
    for (let t = 0; t < 1500; t++) ag.tick(hook);
    SA.params.plasticity = prev; return { cnt, net: ag.net };
  }
  function applyTrim(o, genome, grown, mkProbe, seed) {
    if (!grown.W || grown.sp) throw new Error('trim needs a dense grown brain');
    const N = grown.N, S = sellersOf(grown), pb = probeSpikes(genome, grown, null, seed, mkProbe), cnt = pb.cnt;
    const idle = S.filter(i => cnt[i] === 0);
    let set = idle;
    if (o.trim === 'random') { const rng = mul32((seed * 7919 + 17) >>> 0), a = S.slice();
      for (let i = a.length - 1; i > 0; i--) { const j = (rng() * (i + 1)) | 0; const t = a[i]; a[i] = a[j]; a[j] = t; } set = a.slice(0, idle.length); }
    const c0a = c0Of(grown), W = grown.W, P = grown.P, C = grown.C;
    for (const i of set) { for (let j = 0; j < N; j++) { const a = i * N + j, b = j * N + i; W[a] = 0; W[b] = 0; if (P) { P[a] = 0; P[b] = 0; } if (C) { C[a] = 0; C[b] = 0; } } }
    const c0b = c0Of(grown), budRel = +(genome.pl.synBudgetRel || 0), mul = new Float32Array(N).fill(1);
    // in-life mass of the removed inputs at each receiver (end of the probe, after preNorm / caps): what they actually held of the cap
    const inSet = new Uint8Array(N); for (const i of set) inSet[i] = 1; const pn = pb.net, effD = new Float64Array(N);
    for (const k of pn.plastic) if (pn.w0[k] > 0 && inSet[pn.pres[k]]) effD[pn.posts[k]] += pn.ws[k];
    let removed = 0, removedEff = 0, nRecv = 0;
    for (let j = 0; j < N; j++) { if (!(c0b[j] > 0) || !(c0a[j] > c0b[j])) continue; const dead = c0a[j] - c0b[j]; removed += dead; removedEff += effD[j]; nRecv++;
      if (o.trimCaps === 'kept') mul[j] = c0a[j] / c0b[j];                                              // absolute cap unchanged: live inputs may absorb the freed budget
      else if (budRel > 0) mul[j] = Math.max(0.05, (budRel * c0a[j] - effD[j]) / (budRel * c0b[j]));    // cap lowered by the in-life mass the removed inputs held: live headroom preserved
    }
    return { mul: o.trimCaps === 'none' ? null : mul, info: { sellers: S.length, idle: idle.length, trimmed: set.length, idleFrac: +(idle.length / Math.max(1, S.length)).toFixed(4),
      probeSpikes: cnt.reduce((a, b) => a + b, 0), removedW0: +removed.toFixed(2), removedInLife: +removedEff.toFixed(2), recvAffected: nRecv, mode: o.trim, caps: o.trimCaps || 'rescaled' } };
  }

  /* ---------- live drive (plastic excitatory current actually delivered) ---------- */
  function driveMeter(net) {
    const ks = []; for (const k of net.plastic) if (net.w0[k] > 0) ks.push(k);
    return { ks: Int32Array.from(ks), cnt: new Float64Array(net.N), sum: 0, ticks: 0, spk: 0, n: 0,
      hook(nt) { const s = nt.spk, n = nt.nSpk; for (let q = 0; q < n; q++) this.cnt[s[q]]++; this.spk += n; },
      flush(nt) { const ws = nt.ws, pr = nt.pres, c = this.cnt; let d = 0; for (let q = 0; q < this.ks.length; q++) { const k = this.ks[q]; d += ws[k] * c[pr[k]]; } this.sum += d; c.fill(0); } };
  }

  /* ---------- credit landing observer ---------- */
  function makeObs(brain, W) {
    const N = brain.N, o0 = brain.nIn + brain.nHid;
    const outM = new Int8Array(N).fill(-1), sgn = new Int8Array(N), best = new Float32Array(N);
    for (let j = 0; j < o0; j++) for (let m = 0; m < brain.nOut; m++) { const w = brain.W[j * N + o0 + m]; if (Math.abs(w) > best[j]) { best[j] = Math.abs(w); outM[j] = m; sgn[j] = w > 0 ? 1 : -1; } }
    return { N, o0, W: W || 10, outM, sgn, act: new Float64Array(N), spk: new Float64Array(N), spkF: new Float64Array(N), spkP: new Float64Array(N), cntT: new Float64Array(N), touched: [],
      ticks: 0, ticksF: 0, ticksP: 0, win: null, wins: [], bg: { L: new Float64Array(N), A: new Float64Array(N), O: new Float64Array(N), sL: new Float64Array(N), ticks: 0, M: 0 },
      seg: null, net: null, delays: [], seen: new Map(), nW: 0, nClip: 0, nWwin: 0, nClipWin: 0, Mabs: 0, Mwin: 0, evR: [], evP: [], tAll: 0, birthW: null };
  }
  function obsAttach(ob, net) {
    const E = net.ws.length; net.crObs = { dp: new Float64Array(E), dl: new Float64Array(E), da: new Float64Array(E), nW: 0, nClip: 0 };
    ob.net = net; ob.seg = Float32Array.from(net.ws);
    if (!ob.birthW) { ob.birthW = Float32Array.from(net.w0); ob.pl = Int32Array.from(net.plastic); }
  }
  function obsFlush(ob, dst) {    // move the accumulated per-synapse changes into dst (per presynaptic cell) and reset
    const net = ob.net, c = net.crObs, ws = net.ws, pr = net.pres, ps = net.posts, pl = net.plastic, seg = ob.seg;
    const go = dst.go, ngo = dst.ngo;
    for (let q = 0; q < pl.length; q++) { const k = pl[q], dl = c.dl[k], da = c.da[k], tot = ws[k] - seg[k], ot = tot - dl - da, i = pr[k];
      if (dl !== 0) { dst.L[i] += Math.abs(dl); dst.sL[i] += dl; } if (da !== 0) dst.A[i] += Math.abs(da); if (ot > 1e-12 || ot < -1e-12) dst.O[i] += Math.abs(ot);
      if (go) { const j = ps[k], m = ob.outM[j]; if (m >= 0 && j >= net.g.nIn) { if (ob.sgn[j] > 0) { go[m] += dl; go[3 + m] += tot; } else { ngo[m] += dl; ngo[3 + m] += tot; } } }
      c.dl[k] = 0; c.da[k] = 0; c.dp[k] = 0; seg[k] = ws[k]; }
  }
  function obsEvent(ob, w, ev, itemsBefore) {
    const lab = ev.neg > 0 ? (ev.pos > 0 ? 'mixed' : 'punish') : 'reward';
    if (lab === 'reward') ob.evR.push(w.t); else ob.evP.push(w.t);
    for (const it of itemsBefore) if (!w.items.includes(it)) { const s = ob.seen.get(it); ob.delays.push([lab === 'reward' ? 1 : -1, s != null ? w.t - s : -1]); }
    if (!ob.win) { obsFlush(ob, ob.bg); const N = ob.N;
      ob.win = { lab, t0: w.t, end: w.t + ob.W, L: new Float32Array(N), A: new Float32Array(N), O: new Float32Array(N), sL: new Float32Array(N), go: new Float64Array(6), ngo: new Float64Array(6), n: 1, M: 0, nW0: ob.net.crObs.nW, nC0: ob.net.crObs.nClip }; }
    else { ob.win.end = w.t + ob.W; ob.win.n++; if (ob.win.lab !== lab) ob.win.lab = 'mixed'; }
  }
  function obsClose(ob) { const wn = ob.win; if (!wn) return; obsFlush(ob, wn); const c = ob.net.crObs; ob.nWwin += c.nW - wn.nW0; ob.nClipWin += c.nClip - wn.nC0;
    ob.wins.push({ lab: wn.lab, t0: wn.t0, n: wn.n, M: wn.M, L: wn.L, A: wn.A, O: wn.O, sL: wn.sL, go: Array.from(wn.go), ngo: Array.from(wn.ngo) }); ob.win = null; }
  function obsWrapWorld(ob, w) {
    const act0 = w.act.bind(w), look0 = w.look.bind(w);
    w.look = function () { look0(); const a = this.agent; for (let k = 0; k < a.eyes.length; k++) { const tg = a.eyes[k].target; if (tg && !ob.seen.has(tg)) ob.seen.set(tg, this.t); } };
    w.act = function (out) { const before = this.items.slice(), ev = act0(out); if ((ev.pos || 0) > 0 || (ev.neg || 0) > 0) obsEvent(ob, this, ev, before); return ev; };
  }
  function obsTickStart(ob, w) {   // visibility of the rewarded / punished colour this tick (before sense: last tick's eyes; refreshed after)
  }
  function obsTickEnd(ob, w, net) {
    const a = w.agent, fc = w.greenIsFood ? 1 : 2, pc = 3 - fc; let fv = 0, pv = 0;
    for (let k = 0; k < a.eyes.length; k++) { const t = a.eyes[k].type; if (t === fc) fv = 1; else if (t === pc) pv = 1; }
    ob.ticks++; if (fv) ob.ticksF++; if (pv) ob.ticksP++;
    const T = ob.touched, c = ob.cntT; for (let q = 0; q < T.length; q++) { const i = T[q], x = c[i]; ob.act[i]++; ob.spk[i] += x; if (fv) ob.spkF[i] += x; if (pv) ob.spkP[i] += x; c[i] = 0; } T.length = 0;
    const M = Math.abs(net.mods[0] || 0); ob.Mabs += M; if (ob.win) { ob.win.M += M; ob.Mwin += M; } else ob.bg.ticks++;
    if (ob.win && w.t >= ob.win.end) obsClose(ob);
  }
  function obsHook(ob) { return net => { const s = net.spk, n = net.nSpk, c = ob.cntT, T = ob.touched; for (let q = 0; q < n; q++) { const i = s[q]; if (c[i] === 0) T.push(i); c[i]++; } }; }
  function obsEndRound(ob) { obsClose(ob); obsFlush(ob, ob.bg); const c = ob.net.crObs; ob.nW += c.nW; ob.nClip += c.nClip; }
  function obsSummary(ob, brain, netEnd) {
    const N = ob.N, nIn = brain.nIn, cls = new Int8Array(N), selF = new Uint8Array(N), selP = new Uint8Array(N);
    const T = ob.ticks, TF = Math.max(1, ob.ticksF), TP = Math.max(1, ob.ticksP);
    for (let i = 0; i < N; i++) { const s = ob.spk[i];
      const rF = ob.spkF[i] / TF, rnF = (s - ob.spkF[i]) / Math.max(1, T - ob.ticksF), rP = ob.spkP[i] / TP, rnP = (s - ob.spkP[i]) / Math.max(1, T - ob.ticksP);
      selF[i] = ob.spkF[i] >= 5 && rF >= 2 * rnF ? 1 : 0; selP[i] = ob.spkP[i] >= 5 && rP >= 2 * rnP ? 1 : 0;
      cls[i] = s === 0 ? 3 : (ob.act[i] / Math.max(1, T) >= 0.3 ? 1 : 0); }   // 3 dead, 1 always-active, 0 other (stim class decided per event)
    const pl = ob.pl, pr = netEnd.pres, ps = netEnd.posts;
    const isPre = new Uint8Array(N); for (const k of pl) isPre[pr[k]] = 1;
    const catOf = (i, lab) => cls[i] === 3 ? 'dead' : ((lab === 'reward' ? selF[i] : lab === 'punish' ? selP[i] : (selF[i] || selP[i])) ? 'stim' : (cls[i] === 1 ? 'always' : 'other'));
    const agg = (rec, lab) => { const o = { always: 0, stim: 0, dead: 0, other: 0 }, A = { always: 0, stim: 0, dead: 0, other: 0 }, O = { always: 0, stim: 0, dead: 0, other: 0 };
      for (let i = 0; i < N; i++) { if (!isPre[i]) continue; const c = catOf(i, lab); o[c] += rec.L[i]; A[c] += rec.A[i]; O[c] += rec.O[i]; } return { L: o, A, O }; };
    const wins = ob.wins.map(wn => { const g = agg(wn, wn.lab); return { lab: wn.lab, t0: wn.t0, n: wn.n, M: +wn.M.toFixed(4), L: g.L, A: g.A, O: g.O, go: wn.go, ngo: wn.ngo }; });
    const bg = agg(ob.bg, 'any');
    // population shares (synapse count and birth weight) by presynaptic class, using the reward labelling
    const share = { reward: {}, punish: {} };
    for (const lab of ['reward', 'punish']) { const n = { always: 0, stim: 0, dead: 0, other: 0 }, w = { always: 0, stim: 0, dead: 0, other: 0 }, we = { always: 0, stim: 0, dead: 0, other: 0 };
      for (const k of pl) { const c = catOf(pr[k], lab); n[c]++; w[c] += Math.abs(ob.birthW[k]); we[c] += Math.abs(netEnd.ws[k]); } share[lab] = { n, w0: w, wEnd: we }; }
    const preCls = { pre: 0, dead: 0, always: 0, selF: 0, selP: 0, inputs: 0 }; for (let i = 0; i < N; i++) if (isPre[i]) { preCls.pre++; if (cls[i] === 3) preCls.dead++; if (cls[i] === 1) preCls.always++; if (selF[i]) preCls.selF++; if (selP[i]) preCls.selP++; if (i < nIn) preCls.inputs++; }
    // which input groups the always-active presynaptic cells are (inputs only)
    return { ticks: T, ticksF: ob.ticksF, ticksP: ob.ticksP, nEvR: ob.evR.length, nEvP: ob.evP.length, delays: ob.delays, wins, bg, bgTicks: ob.bg.ticks, share, preCls,
      clip: { nW: ob.nW, nClip: ob.nClip, nWwin: ob.nWwin, nClipWin: ob.nClipWin }, Mabs: +ob.Mabs.toFixed(3), Mwin: +ob.Mwin.toFixed(3) };
  }

  /* ---------- lives ---------- */
  function labLife(seed, world, o) {
    o = o || {}; const ROUNDS = o.rounds || 8, TICKS = o.ticks || 1500, L = LAB[world];
    const randomValence = L.cm != null;
    const E = SA.setEnv('bug', { task: L.task, randomValence, sotaPhysics: false, episodeTicks: TICKS });
    const genome = mkGenome(E.spec, o);
    const grown = SA.growCell(genome, { seed: (o.growSeed != null ? o.growSeed : seed) * 31 + 7, spec: E.spec });
    let trim = null;
    if (o.trim) trim = applyTrim(o, genome, grown, () => new SA.Agent(genome, ((seed * 100 + 77) * 2 + (L.cm ? L.cm(0) : 0)) >>> 0, grown, E), seed);
    const prev = SA.params.plasticity; SA.params.plasticity = true;
    const ob = o.obs ? makeObs(grown, o.obsW) : null;
    let sWs = null, sG = null, sThr = null, sOb = null, sEc = null, sCu = null, sRw = null, sLd = null, ag = null; const rounds = []; let dm = null, drive = 0, spk = 0, nT = 0;
    for (let r = 0; r < ROUNDS; r++) {
      const arenaSeed = L.cm != null ? ((seed * 100 + r) * 2 + L.cm(r)) : (seed * 100 + r);
      ag = new SA.Agent(genome, arenaSeed, grown, E);
      if (trim && trim.mul) ag.net.crCapMul = trim.mul; if (o.netHook) o.netHook(ag.net, grown);
      if (sWs) {
        ag.net.ws.set(sWs);
        if (sG && ag.net.glia) restoreGlia(ag.net.glia, sG);
        if (sThr && ag.net.thr) ag.net.thr.set(sThr);
        if (sOb && ag.net.outBias) ag.net.outBias.set(sOb);
        if (sEc && ag.net.ec) ag.net.ecImport(sEc);
        if (sCu && ag.net.cu) ag.net.cuImport(sCu);
        if (sRw && ag.net.rw) ag.net.rwImport(sRw);
        if (sLd && ag.net.ld) ag.net.ldImport(sLd);
      }
      dm = driveMeter(ag.net); if (o.roundStart) o.roundStart(ag.net, r, grown);
      const w = ag.task, hx = new Float64Array(STUCK_N), hy = new Float64Array(STUCK_N); let n = 0, wallStuck = 0;
      if (ob) { obsAttach(ob, ag.net); obsWrapWorld(ob, w); }
      const oh = ob ? obsHook(ob) : null, hook = oh ? (nt => { dm.hook(nt); oh(nt); }) : (nt => dm.hook(nt));
      for (let t = 0; t < TICKS; t++) {
        ag.tick(hook);
        if (ob) obsTickEnd(ob, w, ag.net);
        if ((t + 1) % 50 === 0) dm.flush(ag.net);
        const a = w.agent, h = n % STUCK_N;
        if (n >= STUCK_N && wallTouch(w)) { const dx = a.x - hx[h], dy = a.y - hy[h]; if (dx * dx + dy * dy < STUCK_D2) wallStuck++; }
        hx[h] = a.x; hy[h] = a.y; n++;
      }
      dm.flush(ag.net); drive += dm.sum; spk += dm.spk; nT += TICKS;
      if (ob) obsEndRound(ob);
      sWs = Float32Array.from(ag.net.ws);
      if (ag.net.glia) sG = snapGlia(ag.net.glia);
      if (ag.net.thr) sThr = Float32Array.from(ag.net.thr);
      if (ag.net.outBias) sOb = Float32Array.from(ag.net.outBias);
      if (ag.net.ec) sEc = ag.net.ecExport();
      if (ag.net.cu) sCu = ag.net.cuExport();
      if (ag.net.rw) sRw = ag.net.rwExport();
      if (ag.net.ld) sLd = ag.net.ldExport();
      if (o.roundEnd) o.roundEnd(ag.net, r, w);
      rounds.push({ food: w.food, poison: w.poison, caught: w.caught || 0, score: w.food - w.poison - 2 * (w.caught || 0), stuckTicks: w.stuckTicks, wallStuck });
    }
    SA.params.plasticity = prev;
    const res = scoreRounds(rounds, TICKS * ROUNDS);
    res.drive = +(drive / nT).toFixed(3); res.spikesPerTick = +(spk / nT).toFixed(3); if (trim) res.trim = trim.info;
    if (ob) res.obs = obsSummary(ob, grown, ag.net);
    return { res, brain: grown, genome, net: ag && ag.net };
  }
  function arenaLife(seed, world, o) {
    o = o || {}; const ROUNDS = o.rounds || 8, TICKS = o.ticks || 1500, task = ARENA[world];
    const env = gardenEnv(task, TICKS);
    const genome = mkGenome(env.spec, o);
    const prevPl = SA.params.plasticity; SA.params.plasticity = true;
    const grown = SA.growCell(genome, { seed: o.growSeed != null ? o.growSeed : seed, spec: env.spec });
    let trim = null;
    if (o.trim) trim = applyTrim(o, genome, grown, () => { const a = new SA.Agent(genome, (seed + 555) >>> 0, grown, env); a.task = env.def.create((seed + 1000003 * 99) >>> 0, env.P, env.spec); return a; }, seed);
    SA.params.plasticity = true;
    const agent = new SA.Agent(genome, seed, grown, env);
    if (trim && trim.mul) agent.net.crCapMul = trim.mul;
    const ob = o.obs ? makeObs(grown, o.obsW) : null; if (ob) obsAttach(ob, agent.net);
    const dm = driveMeter(agent.net), oh = ob ? obsHook(ob) : null, hook = oh ? (nt => { dm.hook(nt); oh(nt); }) : (nt => dm.hook(nt)); let nT = 0;
    const rounds = [];
    for (let r = 0; r < ROUNDS; r++) {
      agent.task = env.def.create((seed + 1000003 * (r + 1)) >>> 0, env.P, env.spec);
      const w = agent.task; let n = 0, wallStuck = 0; if (ob) obsWrapWorld(ob, w); if (o.roundStart) o.roundStart(agent.net, r, grown);
      const hx = new Float64Array(STUCK_N), hy = new Float64Array(STUCK_N);
      while (!w.done && n < TICKS * 2) {
        agent.tick(hook); if (ob) obsTickEnd(ob, w, agent.net);
        if ((n + 1) % 50 === 0) dm.flush(agent.net);
        const a = w.agent, h = n % STUCK_N;
        if (n >= STUCK_N && wallTouch(w)) { const dx = a.x - hx[h], dy = a.y - hy[h]; if (dx * dx + dy * dy < STUCK_D2) wallStuck++; }
        hx[h] = a.x; hy[h] = a.y; n++;
      }
      dm.flush(agent.net); nT += n; if (ob) obsEndRound(ob);
      if (o.roundEnd) o.roundEnd(agent.net, r, w);
      rounds.push({ food: w.food, poison: w.poison, caught: w.caught || 0, score: w.food - w.poison - 2 * (w.caught || 0), stuckTicks: w.stuckTicks, wallStuck, ticks: n });
    }
    SA.params.plasticity = prevPl;
    const res = scoreRounds(rounds, TICKS * ROUNDS);
    res.arenaTicks = rounds.map(r => r.ticks); res.drive = +(dm.sum / Math.max(1, nT)).toFixed(3); res.spikesPerTick = +(dm.spk / Math.max(1, nT)).toFixed(3); if (trim) res.trim = trim.info;
    if (ob) res.obs = obsSummary(ob, grown, agent.net);
    return { res, brain: grown, genome, net: agent && agent.net };
  }
  function life(seed, world, o) {
    const run = LAB[world] ? labLife : arenaLife;
    const body = G.bodyParams(o?.ablate);
    if (!body) return run(seed, world, o);
    const params = SA.envParams.bug;
    const prior = params.t18Body;
    params.t18Body = body;
    try {
      return run(seed, world, o);
    } finally {
      if (prior === undefined) delete params.t18Body;
      else params.t18Body = prior;
    }
  }

  /* ---------- new-cue learning test ----------
   * A general option: a cue current on any existing input channel named in the body spec (default 'tonic', a midline channel with no
   * left/right position and no learned meaning). Trials in an empty walled box: the bug is held still for CUE ticks with the cue on or off,
   * then two identical items appear at +-0.75 rad, 30 px away (a straight path just misses both; any drift picks one). The item on the side the cue predicts is food (+1), the other
   * poison (-1); colour is the same on both sides, so only the cue says which is which. mode 'info': cue on -> side A, off -> side B
   * (A = left for even seeds, right for odd: counterbalanced). mode 'shuffle': cue on/off independent of the food side.
   * Acquisition trials, then an interference block of normal foraging (lab_normal world, 1500 ticks), then retention trials. */
  function cueLife(seed, o) {
    o = o || {}; const cue = Object.assign({ chan: 'tonic', gain: 3, mode: 'info', divider: 0, divA: 12, divB: 45, trials: 240, retTrials: 60, retDelay: 1500, CUE: 6, MAXT: 80, ITI: 3, dist: 30, ang: 0.75 }, o.cue || {});
    const E = SA.setEnv('bug', { task: 'normal', randomValence: false, sotaPhysics: false, episodeTicks: 1500 });
    const genome = mkGenome(E.spec, o);
    const grown = SA.growCell(genome, { seed: (o.growSeed != null ? o.growSeed : seed) * 31 + 7, spec: E.spec });
    let trim = null;
    if (o.trim) trim = applyTrim(o, genome, grown, () => new SA.Agent(genome, ((seed * 100 + 77) * 2) >>> 0, grown, E), seed);
    const ci = E.spec.inputs.findIndex(x => x.name === cue.chan); if (ci < 0) throw new Error('no input ' + cue.chan);
    const prev = SA.params.plasticity; SA.params.plasticity = true;
    const ag = new SA.Agent(genome, (seed * 100 + 50) >>> 0, grown, E);
    if (trim && trim.mul) ag.net.crCapMul = trim.mul; if (o.netHook) o.netHook(ag.net, grown);
    const box = { width: 700, height: 500, itemCount: 0, walls: [[10, 10, 690, 10], [690, 10, 690, 490], [690, 490, 10, 490], [10, 490, 10, 10]] };
    const cw = new SA.bug.World((seed * 100 + 51) >>> 0, E.P, box); let cueOn = 0;
    const sense0 = cw.sense.bind(cw); cw.sense = function (ext) { sense0(ext); if (cueOn) ext[ci] += cue.gain; };
    const rng = mul32((seed * 2654435761 + 99) >>> 0), sideA = (seed & 1) ? 1 : -1;   // -1 left, +1 right
    const trialsOut = [];
    // credit-sign observer (o.csObs): learning-rule dw per trial on synapses onto wheel receivers, by presynaptic cell x {Go0, Go1, NoGo0, NoGo1}
    const net = ag.net, N = grown.N, o0 = grown.nIn + grown.nHid, cs = o.csObs ? { tOut: new Int8Array(N).fill(-1), tSg: new Int8Array(N), on: new Float64Array(N), off: new Float64Array(N), nOn: 0, nOff: 0, tr: [], onA: new Float64Array(N), offA: new Float64Array(N), tkOn: 0, tkOff: 0 } : null;
    if (cs) { const best = new Float32Array(N); for (let k = 0; k < net.posts.length; k++) { const a = net.pres[k], b = net.posts[k]; if (b < o0 || a >= o0) continue; const w = net.w0[k], aw = Math.abs(w); if (aw > best[a]) { best[a] = aw; cs.tOut[a] = b - o0; cs.tSg[a] = w > 0 ? 1 : -1; } }
      for (let a = 0; a < N; a++) if (cs.tOut[a] > 1) cs.tOut[a] = -1;
      net.crObs = { dp: new Float64Array(net.ws.length), dl: new Float64Array(net.ws.length), da: new Float64Array(net.ws.length), nW: 0, nClip: 0 }; cs.wStart = Float32Array.from(net.ws); cs.seg = Float32Array.from(net.ws); }
    let cueHook = null, trSpk = [0, 0];
    const csFlush = () => { const c = net.crObs, dl = c.dl, da = c.da, pl = net.plastic, pr = net.pres, ps = net.posts, ws = net.ws, seg = cs.seg, A = new Float32Array(N * 4), Aa = new Float32Array(N * 4), Ao = new Float32Array(N * 4);
      for (let q = 0; q < pl.length; q++) { const k = pl[q], j = ps[k], m = cs.tOut[j], tot = ws[k] - seg[k], v = dl[k], a = da[k]; seg[k] = ws[k]; dl[k] = 0; da[k] = 0;
        if (m < 0) continue; const ix = pr[k] * 4 + m + (cs.tSg[j] > 0 ? 0 : 2); A[ix] += v; Aa[ix] += a; Ao[ix] += tot - v - a; }
      c.dp.fill(0); cs.lastA = Aa; cs.lastO = Ao; return A; };
    const runTrials = (nTr, phase) => {
      ag.task = cw;
      for (let tr = 0; tr < nTr; tr++) {
        let on, side;
        if (cue.mode === 'shuffle') { on = rng() < 0.5 ? 1 : 0; side = rng() < 0.5 ? -1 : 1; }
        else { on = rng() < 0.5 ? 1 : 0; side = on ? sideA : -sideA; }
        const a = cw.agent, x0 = 350, y0 = 250, h0 = rng() * Math.PI * 2;
        cw.items = []; cueOn = on;
        if (cs) csFlush();
        const cntH = cs ? (nt => { const sp = nt.spk, n = nt.nSpk; const dst = on ? cs.on : cs.off; for (let q = 0; q < n; q++) dst[sp[q]]++; }) : null;
        for (let t = 0; t < cue.CUE; t++) { a.x = x0; a.y = y0; a.angle = h0; ag.tick(cntH); }
        if (cs) { if (on) cs.nOn++; else cs.nOff++; }
        trSpk = [0, 0]; const spH = cs ? (nt => { const sp = nt.spk, n = nt.nSpk; for (let q = 0; q < n; q++) { const i = sp[q] - o0; if (i === 0 || i === 1) trSpk[i]++; } }) : null; let tk = 0;
        a.x = x0; a.y = y0; a.angle = h0;
        const mk = s => ({ x: x0 + Math.cos(h0 + s * cue.ang) * cue.dist, y: y0 + Math.sin(h0 + s * cue.ang) * cue.dist, type: cue.mode === 'color' ? (s === side ? 1 : 2) : 1, val: s === side ? 1 : -1, s });   // mode 'color' (positive control): food side is also green, the other red
        cw.items = [mk(-1), mk(1)];
        if (cue.divider) { const d0 = cue.divA, d1 = cue.divB; cw.walls = box.walls.concat([[x0 + Math.cos(h0) * d0, y0 + Math.sin(h0) * d0, x0 + Math.cos(h0) * d1, y0 + Math.sin(h0) * d1]]); }
        const f0 = cw.food, p0 = cw.poison; let choice = 0, turn = 0, rt = -1;
        for (let t = 0; t < cue.MAXT; t++) {
          const before = cw.items.slice(); ag.tick(cs ? (nt => { if (tk < 8) spH(nt); const sp = nt.spk, n = nt.nSpk, dst = on ? cs.onA : cs.offA; for (let q = 0; q < n; q++) dst[sp[q]]++; }) : undefined); if (cs) { if (on) cs.tkOn++; else cs.tkOff++; } tk++;
          if (t === 7) { let d = a.angle - h0; d = Math.atan2(Math.sin(d), Math.cos(d)); turn = d > 0.02 ? 1 : d < -0.02 ? -1 : 0; }
          if (cw.food !== f0 || cw.poison !== p0) { const gone = before.find(it => !cw.items.includes(it)); choice = gone ? gone.s : (cw.food !== f0 ? side : -side); rt = t; break; }
        }
        if (turn === 0 && rt >= 0 && rt < 7) { let d = a.angle - h0; d = Math.atan2(Math.sin(d), Math.cos(d)); turn = d > 0.02 ? 1 : d < -0.02 ? -1 : 0; }
        cw.items = []; cueOn = 0; cw.walls = box.walls;
        for (let t = 0; t < cue.ITI; t++) ag.tick();
        trialsOut.push([phase, on, side, choice, turn, rt]);
        if (cs && phase === 0) { const Af = csFlush(); cs.tr.push({ on, out: choice === 0 ? 0 : (choice === side ? 1 : -1), X: trSpk[0] - trSpk[1], turn, A: Af, Aa: cs.lastA, Ao: cs.lastO }); }
      }
    };
    runTrials(cue.trials, 0); if (cs) cs.wEnd = Float32Array.from(net.ws);
    if (cue.retDelay > 0) { const fw = new SA.bug.World((seed * 100 + 52) >>> 0, E.P); ag.task = fw; for (let t = 0; t < cue.retDelay; t++) ag.tick(); trialsOut.push([1, -1, 0, 0, 0, fw.food - fw.poison]); }
    runTrials(cue.retTrials, 2);
    SA.params.plasticity = prev;
    // summary
    const acq = trialsOut.filter(r => r[0] === 0), ret = trialsOut.filter(r => r[0] === 2);
    const corr = r => r[3] === r[2] ? 1 : 0, tcorr = r => r[4] === r[2] ? 1 : 0, chose = r => r[3] !== 0 ? 1 : 0;
    const blk = (arr, f, B) => { const o = []; for (let i = 0; i < arr.length; i += B) { const s = arr.slice(i, i + B); o.push(+(s.reduce((u, r) => u + f(r), 0) / s.length).toFixed(3)); } return o; };
    let crit = -1; for (let i = 19; i < acq.length; i++) { let s = 0; for (let j = i - 19; j <= i; j++) s += corr(acq[j]); if (s >= 15) { crit = i + 1; break; } }
    const mean = (arr, f) => arr.length ? +(arr.reduce((u, r) => u + f(r), 0) / arr.length).toFixed(4) : null;
    const res = { mode: cue.mode, chan: cue.chan, sideA, acqChoice: blk(acq, corr, 20), acqTurn: blk(acq, tcorr, 20), acqChose: blk(acq, chose, 20),
      first40: mean(acq.slice(0, 40), corr), last40: mean(acq.slice(-40), corr), last40turn: mean(acq.slice(-40), tcorr), first40turn: mean(acq.slice(0, 40), tcorr),
      ret30: mean(ret.slice(0, 30), corr), ret30turn: mean(ret.slice(0, 30), tcorr), crit, choseFrac: mean(acq, chose),
      biasRight: mean(acq.filter(r => r[3] !== 0), r => r[3] > 0 ? 1 : 0), foragingScore: (trialsOut.find(r => r[0] === 1) || [])[5],
      trials: trialsOut };
    if (trim) res.trim = trim.info;
    if (cs) res.cs = csSummary(cs, N, sideA, net);
    return { res, net: ag.net };
  }
  function csSummary(cs, N, sideA, net) {
    const rOn = new Float64Array(N), rOff = new Float64Array(N), cue = [];
    for (let i = 0; i < N; i++) { rOn[i] = cs.on[i] / Math.max(1, cs.nOn); rOff[i] = cs.off[i] / Math.max(1, cs.nOff); if (rOn[i] >= 0.5 && rOn[i] > 2 * rOff[i] + 0.1) cue.push(i); }
    const T = cs.tr; const Lc = [], tgt = [], G = [], Nn = [];
    // wheel -> turn sign: corr of early wheel-spike contrast with measured turn
    let sxy = 0; for (const t of T) sxy += t.X * t.turn; const k = sxy > 0 ? 1 : sxy < 0 ? -1 : 0;
    let cum = 0, agree = 0, nAg = 0;
    for (const t of T) { const A = t.A; let L = 0; for (const i of cue) L += (A[i * 4] - A[i * 4 + 2]) - (A[i * 4 + 1] - A[i * 4 + 3]);
      if (t.on) { cum += L; if (t.out !== 0 && t.X !== 0 && L !== 0) { Lc.push(L); tgt.push(t.out * Math.sign(t.X)); nAg++; if (Math.sign(L) === t.out * Math.sign(t.X)) agree++; } }
      for (const m of [0, 1]) { let g = 0, n = 0; for (let i = 0; i < N; i++) { g += A[i * 4 + m]; n += A[i * 4 + 2 + m]; } if (g !== 0 || n !== 0) { G.push(g); Nn.push(n); } } }
    const alg = key => { let c2 = 0; for (const t of T) { if (!t.on) continue; const A = t[key]; let L = 0; for (const i of cue) L += (A[i * 4] - A[i * 4 + 2]) - (A[i * 4 + 1] - A[i * 4 + 3]); c2 += L; } return +(c2 * k * sideA).toFixed(6); };
    const wr = { rule: alg('A'), anchor: alg('Aa'), other: alg('Ao') };
    const rateOn = cue.length ? +(cue.reduce((u, i) => u + rOn[i], 0) / cue.length).toFixed(3) : 0, rateOff = cue.length ? +(cue.reduce((u, i) => u + rOff[i], 0) / cue.length).toFixed(3) : 0;
    const algAll = key => { let c2 = 0; for (const t of T) { const A = t[key]; let L = 0; for (const i of cue) L += (A[i * 4] - A[i * 4 + 2]) - (A[i * 4 + 1] - A[i * 4 + 3]); c2 += L; } return +(c2 * k * sideA).toFixed(6); };
    const absAll = key => { let c2 = 0; for (const t of T) { const A = t[key]; for (const i of cue) for (let q = 0; q < 4; q++) c2 += Math.abs(A[i * 4 + q]); } return +c2.toFixed(6); };
    const wrAll = { rule: algAll('A'), anchor: algAll('Aa'), other: algAll('Ao'), absRule: absAll('A'), absAnchor: absAll('Aa'), absOther: absAll('Ao') };
    let same = 0, num = 0, den = 0; for (let i = 0; i < G.length; i++) { const sg = Math.sign(G[i]) === Math.sign(Nn[i]); if (sg) { same++; num += Math.min(Math.abs(G[i]), Math.abs(Nn[i])); } den += Math.abs(G[i]); }
    const cor = (x, y) => { const n = x.length; if (n < 3) return null; const mx = x.reduce((a, b) => a + b) / n, my = y.reduce((a, b) => a + b) / n; let a = 0, b = 0, c = 0; for (let i = 0; i < n; i++) { a += (x[i] - mx) * (y[i] - my); b += (x[i] - mx) ** 2; c += (y[i] - my) ** 2; } return b > 0 && c > 0 ? +(a / Math.sqrt(b * c)).toFixed(4) : null; };
    // net weight change of cue cells' drive toward wheel 0 over acquisition (all writers: rule + anchor + preNorm + caps)
    const isCue = new Uint8Array(N); for (const i of cue) isCue[i] = 1; let netB = 0, netAbs = 0;
    for (const kk of net.plastic) { const a = net.pres[kk]; if (!isCue[a]) continue; const j = net.posts[kk], m = cs.tOut[j]; if (m < 0) continue; const dv = cs.wEnd[kk] - cs.wStart[kk]; netB += dv * (m === 0 ? 1 : -1) * (cs.tSg[j] > 0 ? 1 : -1); netAbs += Math.abs(dv); }
    // aligned cumulative bias: drive toward wheel 0 x (wheel0 turn sign) x sideA  (> 0 = cue now steers toward the cued side)
    return { nCue: cue.length, wheelTurnSign: k, signAgree: nAg ? +(agree / nAg).toFixed(4) : null, nAgree: nAg, signCorr: cor(Lc, tgt), cumAligned: +(cum * k * sideA).toFixed(6), cumAbs: +Math.abs(cum).toFixed(6), netAligned: +(netB * k * sideA).toFixed(6), netAbs: +netAbs.toFixed(6), writers: wr, writersAll: wrAll, rateOn, rateOff, trialRateOn: cue.length ? +(cue.reduce((u, i) => u + cs.onA[i] / Math.max(1, cs.tkOn), 0) / cue.length).toFixed(4) : 0, trialRateOff: cue.length ? +(cue.reduce((u, i) => u + cs.offA[i] / Math.max(1, cs.tkOff), 0) / cue.length).toFixed(4) : 0,
      goNoGoSame: G.length ? +(same / G.length).toFixed(4) : null, goNoGoCorr: cor(G, Nn), cancel: den > 0 ? +(num / den).toFixed(4) : null, nGN: G.length };
  }
  return { SA, life, cueLife, LAB, ARENA };
};
