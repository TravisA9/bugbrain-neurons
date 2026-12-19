'use strict';
/* ---------------- SpikingNet (net.js) ----------------
 * Leaky integrate-and-fire, exactly like the FlyNeuron sketch:
 *   v += input;  v = v_rest + (v - v_rest) * leak;
 *   if v >= v_thresh: spike, v = v_rest
 * Spikes are delivered through weighted synapses on the NEXT substep.
 * Synapses are stored sparse (CSR: outgoing list per neuron).
 *
 * 3b. LIFETIME LEARNING: reward-modulated STDP (three-factor rule)
 *   Every neuron keeps two decaying spike traces: xPre (tauPre) and xPost (tauPost).
 *   Every plastic synapse pre->post keeps an ELIGIBILITY trace e (tauElig):
 *     post spikes  -> e += xPre[pre]          (pre fired shortly BEFORE post: "causal", +)
 *     pre spikes   -> e -= aMinus*xPost[post] (post fired shortly before pre: "acausal", -)
 *   Nothing changes yet: e only marks "this synapse recently took part".
 *   One global DOPAMINE signal M is kicked by food (+gFood), poison and the
 *   predator (-gPoison), wall contact (-gWall), and decays (tauMod).
 *   (The code still supports several channels M[c] for imported networks;
 *   grown brains use one.) Every tick:  w += lr * M * e
 *   Weights keep their sign and |w| <= wMax. The genome weights are the
 *   starting point of every lifetime; learning never writes back.
 * 3c. Each synapse can count pre->post coincidences (net.use); the juvenile
 *   phase of cellular development uses them for activity refinement.        */
class SpikingNet {
  constructor(g, opts) {
    g = phenotype(g);
    this.g = g; this.nSpk = 0; this.spikeCount = 0;   // (v, syn = input arriving next step, ext = sensory current, spiked/spk, trace = smoothed spike train: sized below)
    // Build CSR adjacency from dense W
    const nCh = Math.max(1, g.nCh || 1), p0 = Object.assign({}, PL_DEFAULTS, g.pl);
    const NG = p0.ng > 0 && g.nHid > 0 && !(opts && opts.noNeed) ? this.planNeed(g, p0) : null;   // v28 need-growth: reserve cells appended after the grown cells (dormant)
    const N = this.N = g.N + (NG ? NG.R : 0);
    this.v = new Float32Array(N).fill(V_REST); this.syn = new Float32Array(N); this.ext = new Float32Array(N);
    this.spiked = new Uint8Array(N); this.spk = new Int32Array(N); this.trace = new Float32Array(N);
    const start = new Int32Array(N + 1), N0 = g.N;   // R66: typed CSR built in two passes (count, fill): same synapse order as the old push loop, no large temporary JS arrays
    const S = g.sp && !NG ? g.sp : null;   // R66: sparse synapse list (merged multi-region brains), same order as the dense scan
    const GW = S ? null : g.W, GP = S ? null : g.P, GC = S ? null : g.C;
    const okD = (pre, post) => !(NG && (NG.dead[pre] || NG.dead[post]));
    let E = 0;
    if (S) { E = S.pre.length; for (let k = 0; k < E; k++) start[S.pre[k] + 1]++; for (let i = 0; i < N; i++) start[i + 1] += start[i]; }
    else { for (let pre = 0; pre < N; pre++) { start[pre] = E;
      if (pre < N0) { const b = pre * N0; for (let post = 0; post < N0; post++) if (GW[b + post] !== 0 && okD(pre, post)) E++; }
      if (NG) { const ex = NG.extra[pre]; if (ex) E += ex.length; } } start[N] = E; }
    const posts = new Int32Array(E), pres = new Int32Array(E), ws = new Float32Array(E), plast = new Uint8Array(E), chs = new Uint8Array(E);
    if (S) { for (let k = 0; k < E; k++) { posts[k] = S.post[k]; pres[k] = S.pre[k]; ws[k] = S.w[k]; plast[k] = S.p[k]; chs[k] = S.c[k] % nCh; } }
    else { let k = 0; for (let pre = 0; pre < N; pre++) {
      if (pre < N0) for (let post = 0; post < N0; post++) {
        const i = pre * N0 + post, w = GW[i];
        if (w !== 0 && okD(pre, post)) { posts[k] = post; pres[k] = pre; ws[k] = w; plast[k] = GP ? GP[i] : 1; chs[k] = GC ? GC[i] % nCh : 0; k++; }
      }
      if (NG) { const ex = NG.extra[pre]; if (ex) for (const [post, pl] of ex) { posts[k] = post; pres[k] = pre; ws[k] = pl ? 1e-6 : 0; plast[k] = pl; chs[k] = 0; k++; } }
    } }
    this.start = start; this.posts = posts; this.pres = pres;
    this.ws = ws; this.w0 = Float32Array.from(ws); this.synCh = chs;
    // R76 recvBudget (global param bitmask, 0/undefined = off, bit-identical; every factor is 1 in a brain without sized regions):
    //   bit 1: per-receiver INHIBITORY budget. preNorm budgets the plastic excitation per sender, inhibition is not budgeted, so a cell of an
    //   f x region gets ~f x the inhibitory inputs (R76: cortex E/I ~ f^-0.55). Each cell's fixed inhibitory inputs x n1x / n, n1x = their
    //   1x-equivalent count (an input from an f x region counts 1/f): the receiver's inhibitory total stays at its 1x value.
    if (((params.recvBudget & 1) || params.scaleInvariant > 0) && g.regions && g.regions.some(r => r.sizeF > 1)) { this.N = N; const t = this.trophicS(), n = new Float32Array(N), e1 = new Float32Array(N);
      for (let k = 0; k < E; k++) if (ws[k] < 0 && !plast[k]) { n[posts[k]]++; e1[posts[k]] += t[pres[k]]; }
      for (let k = 0; k < E; k++) if (ws[k] < 0 && !plast[k]) { const j = posts[k]; if (e1[j] < n[j]) { ws[k] *= e1[j] / n[j]; this.w0[k] = ws[k]; } } }
    this.pruning = g.prune && g.prune.tick > 0 ? g.prune : null; this.pruned = 0; this.tickNo = 0;
    // plastic synapse list + incoming index (by post) for STDP (all synapses if pruning)
    let nPl = 0; for (let k = 0; k < E; k++) if (plast[k]) nPl++;
    this.plastic = new Int32Array(nPl); for (let k = 0, q = 0; k < E; k++) if (plast[k]) this.plastic[q++] = k;
    this.isPlastic = plast;
    const inS = this.inStart = new Int32Array(N + 1), pr = this.pruning;
    for (let k = 0; k < E; k++) if (plast[k] || pr) inS[posts[k] + 1]++;
    for (let j = 0; j < N; j++) inS[j + 1] += inS[j];
    const fill = inS.slice(0, N), inE = this.inEdges = new Int32Array(inS[N]);
    for (let k = 0; k < E; k++) if (plast[k] || pr) inE[fill[posts[k]]++] = k;
    this.elig = new Float32Array(E);
    this.use = this.pruning ? new Float32Array(E) : null; this.prunedMask = this.pruning ? new Uint8Array(E) : null;
    this.xPre = new Float32Array(N); this.xPost = new Float32Array(N);
    // modulator channels
    this.nCh = nCh;
    this.chs = (g.ch || channelsFromLegacy(g.pl)).slice(0, nCh).map(c => Object.assign({}, CH_DEFAULTS, c));
    while (this.chs.length < nCh) this.chs.push(defaultChannel());
    this.chSrc = this.chs.map(c => Int32Array.from(c.srcList || (c.src >= 0 && c.src < g.nHid ? [g.nIn + c.src] : [])));
    this.chSpikes = new Float32Array(nCh);   // source-neuron spikes this tick
    this.mods = new Float32Array(nCh);       // modulator level per channel
    this.mod = 0;                            // channel 0 (kept for older code / display)
    this.dwSum = 0;                          // |dw| summed this tick
    const dtF = opts && opts.dt > 0 && opts.dt !== 1 ? opts.dt : 0;   // R68 coarser time step: every per-substep constant rescaled by dt (see initDt)
    if (dtF) this.initDt(dtF);
    this.setPlasticityConsts();
    if (NG) { this.thr = Float32Array.from({ length: N }, (_, i) => i < N0 ? (NG.dead[i] ? 1e9 : g.thresh[i]) : 1e9); this.ngPlan = NG; for (let k = 0; k < E; k++) if (pres[k] >= N0 && plast[k]) this.ws[k] = 0; }
    if (this.p.teach > 0 || this.p.uni > 0) this.initTeach();   // v22: the unified rule detects instructive events too
    if (this.p.rcvDiv > 0 || this.p.rcvInh > 0 || this.p.rcvNoise > 0) this.initRcv();
    if (this.p.mixInh > 0 && g.mix) {   // v14 feedforward inhibition of mixing cells: their presynaptic cells and the mixing cells
      const mp = new Uint8Array(N), ml = []; for (let i = 0; i < N; i++) if (g.mix[i]) ml.push(i);
      for (let k = 0; k < this.posts.length; k++) if (g.mix[this.posts[k]] && this.ws[k] > 0) mp[this.pres[k]] = 1;
      this.mixPre = mp; this.mixList = Int32Array.from(ml);
      // R78 mixInhRef (global param, 0/undefined = off, bit-identical): the feedforward (APL / Golgi-like) inhibition of mixing cells
      // reads the MEAN activity of its presynaptic pool, not the raw spike count: with a pool of n > mixInhRef cells each spike
      // inhibits by mixInh x mixInhRef / n. Without it the pool (and so the inhibition) grows with region size while every mixing
      // cell's excitation is normalised (mixNorm, claw w / column), so bigger brains silence the mixing layer (R78: order3 at 4x).
      let np = 0, np1x = 0; const si = params.scaleInvariant > 0 && g.regions && g.regions.some(r => r.sizeF > 1) ? this.trophicS() : null;
      for (let i = 0; i < N; i++) if (mp[i]) { np++; if (si) np1x += si[i]; }
      const iR = params.mixInhRef > 0 ? params.mixInhRef : (si && np1x > 0 ? np1x : 0);
      this.mixInhD = iR && np > iR ? this.p.mixInh * Math.pow(iR / np, params.mixInhPow > 0 ? params.mixInhPow : 1) : this.p.mixInh; }   // mixInhPow (default 1 = mean field; 0.5 = inhibition grows with the square root of the pool)
      // R78b mixInhLocal = R (global param, 0/undefined = off, bit-identical off): PER-CELL feedforward inhibition. Each spike of an
      // afferent inhibits only the mixing cells it contacts, each by mixInh x R / (that cell's excitatory fan-in), so a cell's
      // inhibition tracks the mean activity of ITS OWN inputs (R = the 1x pool, ~820, gives the 1x mean of the shared pool)
      // and does not grow with region size.
      if (params.mixInhLocal > 0 && this.mixPre) { const fi = new Float64Array(N), cnt = new Int32Array(N + 1);
        for (let k = 0; k < this.posts.length; k++) { const j = this.posts[k]; if (g.mix[j] && this.ws[k] > 0) { fi[j]++; cnt[this.pres[k] + 1]++; } }
        for (let i = 0; i < N; i++) cnt[i + 1] += cnt[i]; const P = new Int32Array(cnt[N]), D = new Float32Array(cnt[N]), f = cnt.slice();
        for (let k = 0; k < this.posts.length; k++) { const j = this.posts[k]; if (g.mix[j] && this.ws[k] > 0) { const q = f[this.pres[k]]++; P[q] = j; D[q] = this.p.mixInh * params.mixInhLocal / fi[j]; } }
        this.mlS = cnt; this.mlP = P; this.mlD = D; }
    if (g.mix && (this.p.mixLr > 0 || this.p.mixHomeo > 0)) this.initMixLearn();
    if (this.p.d2Smooth > 0) {
      // A hidden cell is inhibitory if it has a negative outgoing birth synapse.
      const inhibitory = new Uint8Array(N);
      const out = g.nIn + g.nHid;
      for (let k = 0; k < E; k++) {
        const pre = pres[k];
        if (pre >= g.nIn && pre < out && this.w0[k] < 0) inhibitory[pre] = 1;
      }
      this.smoothD2Inputs = new Uint8Array(E);
      for (const k of this.plastic) {
        if (inhibitory[posts[k]] && this.w0[k] > 0) this.smoothD2Inputs[k] = 1;
      }
    }
    if (this.p.glia > 0 && !(opts && opts.noNeed)) this.initGlia();
    if (this.p.attnWta > 0 && this.glia && !(opts && opts.noNeed)) this.initAttnWta();   // Run 43: opt-in sensory salience WTA attention gate (0=off, bit-identical)
    if (this.p.rpe > 0 && !this.glia) this.initCritic();
    if (this.p.actNoise > 0 || this.p.actFb > 0 || this.p.outInh > 0) this.initActNoise();
    if (this.p.rcvHomeo > 0) { if (!this.thr) this.thr = Float32Array.from(g.thresh); const r = new Uint8Array(N); for (const k of this.plastic) if (this.w0[k] > 0) r[this.posts[k]] = 1;
      const L = []; for (let i = 0; i < N; i++) if (r[i]) L.push(i); this.rhList = Int32Array.from(L); }
    if (this.p.outHomeo > 0 && !(opts && opts.noNeed)) this.outBias = new Float32Array(g.nOut);
    if ((this.p.topoShare > 0 || this.p.topoConv > 0) && !(opts && opts.noNeed)) this.initTopoShare();
    if ((this.p.oppD2 > 0 || this.p.oppGo > 0 || this.p.antiCorr > 0) && !(opts && opts.noNeed)) this.initOppD2();   // antiCorr: general aversive NoGo path (0=off, bit-identical)
    if (this.p.actElig > 0 && !(opts && opts.noNeed)) this.initActElig();   // efference-tagged eligibility (0=off, bit-identical)
    if (this.p.latInh > 0 && !(opts && opts.noNeed)) this.initLatInh();   // Phase 2: activity-dependent lateral inhibition (0=off, bit-identical)
    if ((this.p.thrAdd !== 0 || this.p.hidHomeo > 0 || this.p.regInh > 0 || (this.p.rateHomeo || 0) > 0) && !(opts && opts.noNeed)) this.initSparse();   // R67 sparser-activity genes (off by default); rateHomeo is an alias with target 0.2
    if ((this.p.myelinDelay > 0 || g.delay) && !(opts && opts.noNeed)) this.initMyelinDelay();
    if (NG) this.initNeed();
    this.initFast();
    if (params.fastEngine && !globalThis.__bbSlow && !(opts && opts.noNeed)) this.initFastE();   // R66 event-driven engine (selectable; see initFastE)
    if (this.p.stageF0 > 0 && this.p.stageF0 < 1 && g.nHid > 0 && !(opts && opts.noNeed)) this.initStage();   // (not in the juvenile phase of development)
    if (this.p.devStretch > 0 && g.nHid > 0 && !(opts && opts.noNeed)) this.initDevStretch();   // Run 40: opt-in task-agnostic developmental resolution stretching (0=off, bit-identical)
    if (params.granDemand > 0 && g.granDemand) this.initGranDemand();   // R102: off unless the brain was grown with P.granDemand (no random claws)
    if ((params.granUtility > 0 || (g.grownFrom && g.grownFrom.gran && g.grownFrom.gran.utility > 0)) && g.granSrc && !this.gd) this.initGranUtility();
    if (g.chunkGates && g.chunkGates.length) this.initChunkGates();
    if ((this.p.curioAvoid > 0 || this.p.goDecay > 0) && g.nHid > 0 && !(opts && opts.noNeed)) this.initCurio();   // Phase P curiosity (0 = off, bit-identical)
    if ((this.p.rewireObs > 0 || this.p.rewireSilent > 0 || this.p.rewireGrow > 0 || this.p.rewirePrune > 0) && g.nHid > 0 && !(opts && opts.noNeed)) this.initRewire();   // Phase P activity rewire (0 = off, bit-identical)
    if (this.p.driveScale > 0 && this.p.driveScale !== 1 && g.nHid > 0 && !(opts && opts.noNeed)) this.initDrive();   // Bob's live-drive scale probe (0/1 = off, bit-identical)
    if ((this.p.liveDrive > 0 || this.p.liveRate > 0) && g.nHid > 0 && !(opts && opts.noNeed)) this.initLive(); if (((this.p.rateHomeoSlow || 0) > 0 || (this.p.avTau || 0) > 0) && !(opts && opts.noNeed)) this.initFx();   // canary flags: rateHomeoSlow / avTau (0 = off, absent)   // Phase P live-drive homeostasis (0 = off, bit-identical)
    if ((this.p.econObs > 0 || this.p.econPay > 0 || this.p.econBankrupt > 0 || this.p.econEnergy > 0 || this.p.econCredit > 0 || this.p.econTypes > 0 || this.p.econTime > 0) && g.nHid > 0 && !(opts && opts.noNeed)) this.initEcon();   // Phase O brain economy (0 = off, bit-identical)
  }
  // Opt-in pl.myelinDelay > 0 (or g.delay): true multi-substep axonal conduction delays + oligodendrocyte coincidence-delay plasticity (0 = off, bit-identical)
  initMyelinDelay() {
    const g = this.g, N = this.N, E = this.ws.length, pos = g.pos, maxD = 15;
    const dF = new Float32Array(E).fill(1), dInt = new Uint8Array(E).fill(1);
    const gD = g.delay;
    for (let k = 0; k < E; k++) {
      let d = 1;
      if (gD) {
        const v = gD[this.pres[k] * g.N + this.posts[k]];
        if (v > 0) d = clamp(v, 1, maxD);
      } else if (this.isPlastic[k] && pos && pos[this.pres[k]] && pos[this.posts[k]]) {
        const p1 = pos[this.pres[k]], p2 = pos[this.posts[k]];
        d = clamp(Math.round(1 + 3.0 * Math.hypot(p2[0] - p1[0], p2[1] - p1[1])), 1, maxD);
      }
      dF[k] = d; dInt[k] = Math.round(d);
    }
    this.mDel = { dF, dInt, buf: new Float32Array(16 * N), slot: 0, sub: 0, maxD, lastSpk: new Int32Array(N).fill(-999) };
  }
  // R65 (I82) staged maturation (see PL_DEFAULTS stageF0): immature hidden cells are silenced (threshold 1e9, synapses at weight 0, grown
  // weights kept in w0) and mature in birth order, one wave every stageTicks ticks
  initStage() {
    const g = this.g, N = this.N, h0 = g.nIn, h1 = g.nIn + g.nHid, p = this.p, born = g.born, r = mulberry32((0x57a6e ^ g.N * 2654435761) >>> 0);
    const ids = [], key = new Float64Array(N); for (let i = h0; i < h1; i++) { ids.push(i); key[i] = (born ? born[i] : 0) + 0.5 * r(); }
    ids.sort((a, b) => key[a] - key[b] || a - b);
    if (!this.thr) this.thr = Float32Array.from(g.thresh);
    const n0 = Math.max(1, Math.round(p.stageF0 * ids.length)), W = Math.max(1, Math.round(p.stageWaves));
    const st = this.stg = { order: Int32Array.from(ids), done: n0, per: Math.ceil((ids.length - n0) / W), at: Math.max(1, Math.round(p.stageTicks)), thr0: Float32Array.from(this.thr), mat: new Uint8Array(N).fill(1), log: [[0, n0]] };
    for (let q = n0; q < ids.length; q++) { const i = ids[q]; st.mat[i] = 0; this.thr[i] = 1e9; }
    const ws = this.ws, pres = this.pres, posts = this.posts; for (let k = 0; k < ws.length; k++) if (!st.mat[pres[k]] || !st.mat[posts[k]]) ws[k] = 0;
    if (this.teachTr && p.preNorm > 0) for (let i = 0; i < N; i++) if (st.mat[i]) this.normPre(i);
  }
  stageStep() {                              // called once per tick (modulate): the next maturation wave when it is due
    const st = this.stg, ord = st.order; if (st.done >= ord.length || this.tickNo % st.at !== 0) return;
    const e = Math.min(ord.length, st.done + st.per), mat = st.mat, ws = this.ws, w0 = this.w0, thr = this.thr, dirty = new Uint8Array(this.N);
    for (let q = st.done; q < e; q++) { const i = ord[q]; mat[i] = 1; thr[i] = st.thr0[i]; this.v[i] = V_REST; }
    if (!st.inS) { const N = this.N, P = this.posts, c = new Int32Array(N + 1); for (let k = 0; k < P.length; k++) c[P[k] + 1]++; for (let j = 0; j < N; j++) c[j + 1] += c[j];   // all incoming synapses by cell
      const f = c.slice(0, N), K = new Int32Array(P.length); for (let k = 0; k < P.length; k++) K[f[P[k]]++] = k; st.inS = c; st.inK = K; }
    for (let q = st.done; q < e; q++) { const i = ord[q];   // synapses between mature cells that touch a newly mature one take their grown weight (they were 0, never learned)
      for (let k = this.start[i], E = this.start[i + 1]; k < E; k++) if (mat[this.posts[k]]) { ws[k] = w0[k]; dirty[i] = 1; }
      for (let a = st.inS[i], b = st.inS[i + 1]; a < b; a++) { const k = st.inK[a], j = this.pres[k]; if (mat[j]) { ws[k] = w0[k]; dirty[j] = 1; } } }
    st.done = e; st.log.push([this.tickNo, e]);
    if (this.teachTr && this.p.preNorm > 0) for (let i = 0; i < this.N; i++) if (dirty[i]) this.normPre(i);
  }
  // Run 40: Opt-in task-agnostic developmental Resolution Stretching (pl.devStretch = Stage-1 duration T1 in ticks; 0 = off, bit-identical)
  // Automatically discovers cortical depth & unimodal vs conjunctive hierarchy via pure BFS on g.W:
  //   - Shallowest plastic layer (minPlastDepth) stays awake from tick 0 (with Stage-1 coarse astrocyte Val pooling over [0, 1.33*T1])
  //   - Stage 3 (tick 2*T1): unimodal depth+1 cells (1 parent in shallower layer + local interneurons) wake via radial-glia scaffolding (0.5*Val, 0.22*ws, cap=0.14*preNorm)
  //   - Stage 4 (tick 3.33*T1): conjunctive depth+1 cells (>=2 parents) & depth+2+ cells wake via radial-glia scaffolding (0.25*Val, 0.18*ws, cap=0.09*preNorm)
  initDevStretch() {
    const g = this.g, N = this.N, h0 = g.nIn, h1 = g.nIn + g.nHid, p = this.p;
    const T1 = Math.max(10, Math.round(p.devStretch));
    const depth = new Int16Array(N).fill(99);
    const q = [];
    for (let i = 0; i < h0; i++) { depth[i] = 0; q.push(i); }
    const start = this.start, posts = this.posts, isP = this.isPlastic, w0 = this.w0;
    for (let head = 0; head < q.length; head++) {
      const u = q[head], du = depth[u];
      for (let k = start[u], e = start[u + 1]; k < e; k++) {
        if (isP[k] || w0[k] <= 0) continue;
        const v = posts[k];
        if (v >= h0 && v < h1 && depth[v] > du + 1) { depth[v] = du + 1; q.push(v); }
      }
    }
    const isPlastPre = new Uint8Array(N), isPlastPost = new Uint8Array(N);
    for (let k = 0; k < this.ws.length; k++) if (isP[k]) { isPlastPre[this.pres[k]] = 1; isPlastPost[posts[k]] = 1; }
    let minPD = 99;
    for (let i = h0; i < h1; i++) if (isPlastPre[i] && depth[i] < minPD) minPD = depth[i];
    if (minPD >= 99) return; // no reachable plastic pathway to stretch

    // Collect non-plastic excitatory parents from shallower depth for every deeper hidden cell (single pass over all edges!)
    const parsOf = Array.from({ length: N }, () => []);
    for (let k = 0; k < this.ws.length; k++) {
      if (isP[k] || w0[k] <= 0) continue;
      const pr = this.pres[k], po = posts[k];
      if (pr !== po && depth[pr] === minPD) parsOf[po].push(pr);
    }
    const parents = new Map(), s3All = [], s3Pre = [], s4All = [], s4Pre = [];
    const s3Set = new Uint8Array(N), s4Set = new Uint8Array(N);
    for (let i = h0; i < h1; i++) {
      if (isPlastPost[i] && !isPlastPre[i]) continue; // never silence L3 motor/readout receivers!
      if (depth[i] <= minPD || depth[i] >= 99) continue;
      const pars = parsOf[i];
      if (pars.length > 0) parents.set(i, pars);
      if (depth[i] === minPD + 1 && pars.length <= 1) {
        s3All.push(i); s3Set[i] = 1; if (isPlastPre[i]) s3Pre.push(i);
      } else {
        s4All.push(i); s4Set[i] = 1; if (isPlastPre[i]) s4Pre.push(i);
      }
    }
    // Pull any non-plastic local interneurons driven strictly by Stage-3 cells (e.g. L2a fatigue brake) into Stage 3
    const s3In = new Uint8Array(N), othIn = new Uint8Array(N);
    for (let k = 0; k < this.ws.length; k++) {
      if (w0[k] <= 0) continue;
      const pr = this.pres[k], po = posts[k];
      if (pr === po) continue;
      if (s3Set[pr]) s3In[po] = 1; else othIn[po] = 1;
    }
    for (let i = h0; i < h1; i++) {
      if (!s4Set[i] || isPlastPre[i]) continue;
      if (s3In[i] && !othIn[i]) {
        s4Set[i] = 0; s3Set[i] = 1; s3All.push(i);
        const pos4 = s4All.indexOf(i); if (pos4 >= 0) s4All.splice(pos4, 1);
      }
    }

    // Coarse 3-zone astrocyte tile groups in Stage-1 laminae (L1 only)
    const coarseGlia = [];
    const gl = this.glia;
    if (gl) {
      const gm = new Map();
      for (let a = 0; a < gl.nS; a++) {
        const cs = gl.sCells[a]; if (!cs.length || s3Set[cs[0]] || s4Set[cs[0]]) continue;
        const z = gl.sX[a] < -0.30 ? 0 : gl.sX[a] > 0.30 ? 2 : 1, key = gl.sLam[a] * 4 + z;
        if (!gm.has(key)) gm.set(key, []); gm.get(key).push(a);
      }
      for (const arr of gm.values()) if (arr.length > 1) coarseGlia.push(Int32Array.from(arr));
    }

    if (!this.thr) this.thr = Float32Array.from(g.thresh);
    const thr0 = Float32Array.from(this.thr);
    const pn = p.preNorm > 0 ? p.preNorm : 56;
    const ds = this.dStr = {
      T1, wake3: Math.round(2.0 * T1), wake4: Math.round(3.333 * T1),
      tick: 0, s3Awake: false, s4Awake: false,
      s3All: Int32Array.from(s3All), s3Pre: Int32Array.from(s3Pre),
      s4All: Int32Array.from(s4All), s4Pre: Int32Array.from(s4Pre),
      s3Cap: Math.max(4.0, 0.1428 * pn), s4Cap: Math.max(3.0, 0.0893 * pn),
      parents, coarseGlia, thr0,
    };
    // Silence dormant Stage-3 & Stage-4 cells at tick 0
    for (let i = 0; i < ds.s3All.length; i++) { const id = ds.s3All[i]; this.thr[id] = 1e9; this.v[id] = V_REST; }
    for (let i = 0; i < ds.s4All.length; i++) { const id = ds.s4All[i]; this.thr[id] = 1e9; this.v[id] = V_REST; }
    for (let i = 0; i < ds.s3Pre.length; i++) { const id = ds.s3Pre[i]; for (let k = start[id], e = start[id + 1]; k < e; k++) if (isP[k]) this.ws[k] = 0; }
    for (let i = 0; i < ds.s4Pre.length; i++) { const id = ds.s4Pre[i]; for (let k = start[id], e = start[id + 1]; k < e; k++) if (isP[k]) this.ws[k] = 0; }
  }
  devStretchCap(nodes, cap) {
    const ws = this.ws, st = this.start, isP = this.isPlastic;
    for (let i = 0; i < nodes.length; i++) {
      const id = nodes[i]; let sum = 0;
      for (let k = st[id], e = st[id + 1]; k < e; k++) if (isP[k] && ws[k] > 0) sum += ws[k];
      if (sum > cap) { const sc = cap / sum; for (let k = st[id], e = st[id + 1]; k < e; k++) if (isP[k] && ws[k] > 0) ws[k] *= sc; }
    }
  }
  devStretchWake(allNodes, preNodes, cap, valScale, wScale) {
    const ds = this.dStr, gl = this.glia, st = this.start, posts = this.posts, isP = this.isPlastic, ws = this.ws;
    for (let i = 0; i < allNodes.length; i++) { const id = allNodes[i]; this.thr[id] = ds.thr0[id]; this.v[id] = V_REST; }
    if (gl) {
      const c2t = gl.cellStateTile;
      for (let i = 0; i < preNodes.length; i++) {
        const id = preNodes[i], pars = ds.parents.get(id), t2 = c2t[id];
        if (!pars || !pars.length || t2 < 0) continue;
        let sV = 0, nV = 0;
        for (let j = 0; j < pars.length; j++) { const t1 = c2t[pars[j]]; if (t1 >= 0) { sV += gl.Val[t1]; nV++; } }
        if (nV > 0) gl.Val[t2] = valScale * (sV / nV);
      }
    }
    for (let i = 0; i < preNodes.length; i++) {
      const id = preNodes[i], pars = ds.parents.get(id);
      let pMap = null;
      if (pars && pars.length) {
        pMap = new Map(); const inv = 1 / pars.length;
        for (let j = 0; j < pars.length; j++) {
          const pId = pars[j];
          for (let k = st[pId], e = st[pId + 1]; k < e; k++) if (isP[k]) pMap.set(posts[k], (pMap.get(posts[k]) || 0) + inv * ws[k]);
        }
      }
      for (let k = st[id], e = st[id + 1]; k < e; k++) {
        if (!isP[k]) continue;
        const pw = pMap ? pMap.get(posts[k]) : undefined;
        ws[k] = pw !== undefined ? Math.max(0.04, wScale * pw) : 0.35;
        this.w0[k] = ws[k];
      }
    }
    this.devStretchCap(preNodes, cap);
  }
  devStretchStep() {
    const ds = this.dStr, t = ds.tick++;
    if (!ds.s3Awake && t >= ds.wake3 && ds.s3All.length) { ds.s3Awake = true; this.devStretchWake(ds.s3All, ds.s3Pre, ds.s3Cap, 0.50, 0.22); }
    if (!ds.s4Awake && t >= ds.wake4 && ds.s4All.length) { ds.s4Awake = true; this.devStretchWake(ds.s4All, ds.s4Pre, ds.s4Cap, 0.25, 0.18); }
    if (ds.s3Awake && ds.s3Pre.length) this.devStretchCap(ds.s3Pre, ds.s3Cap);
    if (ds.s4Awake && ds.s4Pre.length) this.devStretchCap(ds.s4Pre, ds.s4Cap);
    const gl = this.glia, T1 = ds.T1, taper = Math.max(1, Math.round(T1 / 3));
    if (gl && t < T1 + taper && ds.coarseGlia.length) {
      // Only pool across spatial zones when astrocyte tiles are topographic (or gliaCorr is off)
      if (!gl.corr || gl.meanGate > 0.15) {
        const cP = t < T1 ? 0.85 : 0.85 * (1 - (t - T1) / taper), Val = gl.Val;
        for (let gi = 0; gi < ds.coarseGlia.length; gi++) {
          const g = ds.coarseGlia[gi], n = g.length;
          let s = 0; for (let i = 0; i < n; i++) s += Val[g[i]];
          const mean = s / n;
          for (let i = 0; i < n; i++) Val[g[i]] = (1 - cP) * Val[g[i]] + cP * mean;
        }
      }
    }
  }
  // Run 43 / Run 49: Opt-in Threat-Preserving Attention & Divisive Sensory Normalization (`pl.attnWta > 0`; 0 = off, bit-identical)
  // Leaves low-valence dorsal obstacle/wall laminae (lamMaxAbsVal <= 0.05) strictly at 1.0x.
  // Aversive threat tiles (Val < -0.04) receive pre-attentive amygdala/superior-colliculus pop-out (1.10x, NEVER suppressed!),
  // while competing appetitive tiles (Val >= -0.04) undergo divisive contrast normalization (and mild damping under active threat)
  // to unclog L3 motor saturation without blinding poison/predator avoidance.
  initAttnWta() {
    const gl = this.glia, nS = gl.nS, sLam = gl.sLam;
    const lm = new Map();
    for (let a = 0; a < nS; a++) { const L = sLam[a]; if (!lm.has(L)) lm.set(L, []); lm.get(L).push(a); }
    const groups = [...lm.values()].map(arr => Int32Array.from(arr));
    const tileGrp = new Int32Array(nS);
    groups.forEach((g, gi) => { for (let i = 0; i < g.length; i++) tileGrp[g[i]] = gi; });
    this.attnCell = new Float32Array(this.N).fill(1);
    this.attnSt = { groups, tileGrp, lamMaxV: new Float32Array(groups.length), sal: new Float32Array(nS), tileG: new Float32Array(nS).fill(1) };
  }
  attnWtaStep() {
    const gl = this.glia, st = this.attnSt, aC = this.attnCell; if (!gl || !st) return;
    const nS = gl.nS, Val = gl.Val, x = gl.x, xp = gl.xPrev, grps = st.groups, lamMaxV = st.lamMaxV, tG = st.tileG, tGrp = st.tileGrp;
    const k = Math.min(2, Math.max(0, this.p.attnWta));
    for (let gi = 0; gi < grps.length; gi++) {
      const g = grps[gi]; let mv = 0;
      for (let i = 0; i < g.length; i++) { const av = Math.abs(Val[g[i]]); if (av > mv) mv = av; }
      lamMaxV[gi] = mv;
    }
    let sumPos = 0, anyThreat = false;
    for (let a = 0; a < nS; a++) {
      if (lamMaxV[tGrp[a]] <= 0.05) continue;
      const act = x[a] > xp[a] ? x[a] : xp[a];
      if (act <= 0.01) continue;
      if (Val[a] < -0.04) anyThreat = true;
      else sumPos += act;
    }
    const s0 = 0.70 / Math.max(0.5, k);
    const posScale = sumPos > s0 ? Math.max(0.30, s0 / sumPos) : 1.0;
    const threatBoost = 1.0 + 0.10 * k;
    for (let a = 0; a < nS; a++) {
      let g = 1.0;
      if (lamMaxV[tGrp[a]] > 0.05) {
        if (Val[a] < -0.04) g = threatBoost;
        else g = anyThreat ? Math.min(posScale, 0.65) : posScale;
      }
      tG[a] = g;
      const cs = gl.sCells[a];
      for (let i = 0; i < cs.length; i++) aC[cs[i]] = g;
    }
  }
  /* R65 ENGINE SPEED (bit-identical; globalThis.__bbSlow = true before building a net restores the old loops, for A/B checks):
   *  - teacher pass only over the cells an input neuron contacts (the only cells whose teacher drive can be non-zero: every other cell's
   *    teacher trace stays 0, it never plateaus, never disarms, never gets an AHP), when teachThr > 0;
   *  - plateau potentiation / prediction-miss depression read a per-cell list of the incoming plastic excitatory synapses with their
   *    presynaptic cells (the same synapses in the same order as the isPlastic && w0 > 0 filter; w0 only changes under need-growth -> old loop);
   *  - spike traces that no rule reads are not updated (teacher rule with a lagged pre-trace: xPre / xPost are never read). */
  initFast() {
    this.fast = !globalThis.__bbSlow; if (!this.fast) return;
    const N = this.N, nIn = this.g.nIn, teach = !!this.teachTr && !(this.uni && this.eOn);
    this.trNeedPre = !this.xLag || !teach || !!this.use || !!(this.mxStart && this.p.mixLr > 0);
    this.trNeedPost = !teach || !!this.use;
    if (this.teachTr && this.p.teachThr > 0) { const z = new Uint8Array(N);
      for (let i = 0; i < nIn; i++) for (let k = this.start[i], e = this.start[i + 1]; k < e; k++) z[this.posts[k]] = 1;
      const T = [], Z = []; for (let i = 0; i < N; i++) if (z[i]) { Z.push(i); if (i >= nIn) T.push(i); }
      this.tgtList = Int32Array.from(T); this.tgtZero = Int32Array.from(Z); }
    if (this.teachTr && !this.ng) { const inS = this.inStart, inE = this.inEdges, isP = this.isPlastic, w0 = this.w0, pres = this.pres, st = new Int32Array(N + 1), K = [];
      for (let j = 0; j < N; j++) { st[j] = K.length; for (let q = inS[j], e = inS[j + 1]; q < e; q++) { const k = inE[q]; if (isP[k] && w0[k] > 0) K.push(k); } }
      st[N] = K.length; this.ipStart = st; this.ipK = Int32Array.from(K); this.ipPre = Int32Array.from(K, k => pres[k]); }
  }
  /* R66 FAST ENGINE (params.fastEngine = 1; default 0 = the exact engine above). The same model, computed lazily / event-driven
   * (not bit-identical: float rounding differs, every rule and constant is unchanged):
   *  - membrane: a cell is updated only in substeps where it receives input (synaptic, external, AHP, pool), or when its
   *    threshold adapts below its potential; in between, its leak toward rest is applied in closed form,
   *    v = rest + (v - rest) * leak^n, when it is next touched (exact in real numbers: without input a cell only decays
   *    toward rest and cannot reach a threshold above rest);
   *  - spike traces (output rate trace, pre / post traces, the lagged pre-trace) are stored divided by one shared decay
   *    factor per trace: decaying every cell is one multiplication, a spike adds 1 / factor (renormalised when the factor gets tiny);
   *  - teacher traces: only cells with teacher drive, a plateau, a disarmed teacher or an AHP are stepped ("hot" cells);
   *    a quiet cell's trace decays in closed form (x 0.7^n) when its next drive arrives.
   * Juvenile development nets, need-growth, pruning and learned mixing (mixLr) keep the exact engine. */
  initFastE() {
    if (this.ng || this.use || this.mDel || this.attnCell || (this.mxStart && this.p.mixLr > 0) || (this.teachTr && !(this.p.teachThr > 0))) return;
    const N = this.N, g = this.g, L = this.dtF ? this.L : params.leak, GL = this.dtF ? this.gl : g.leak, TP = 256;
    this.fastE = true; this.subNo = 0; this.tv = new Int32Array(N);
    const cls = new Uint16Array(N), vals = [], idx = new Map();
    for (let i = 0; i < N; i++) { const l = g.slow && g.slow[i] ? GL[i] : L; let c = idx.get(l); if (c === undefined) { c = vals.length; idx.set(l, c); vals.push(l); } cls[i] = c; }
    this.lkCls = cls; this.lkVal = Float64Array.from(vals); this.lkTP = TP; this.lkLeak = L;
    this.fDense = params.fastEngine !== 2; this.lkC = Float64Array.from(cls, c => vals[c]);   // (1: every membrane updated each substep (faster at the measured ~20% touched cells per substep); 2: only touched cells, lazy leak)
    const pw = this.lkPow = new Float64Array(vals.length * TP); vals.forEach((l, c) => { let x = 1; for (let n = 0; n < TP; n++) { pw[c * TP + n] = x; x *= l; } });
    this.mk = new Uint8Array(2 * N + 4); this.mk32 = new Uint32Array(this.mk.buffer, 0, N >> 2);
    this.trS = Float64Array.from(this.trace); this.trG = 1;
    if (this.xLag) { this.xLag = Float64Array.from(this.xLag); this.xG = 1; }
    this.xPre = Float64Array.from(this.xPre); this.xPost = Float64Array.from(this.xPost); this.pG = 1; this.qG = 1;
    this.extL = new Int32Array(N); this.nExt = 0; this.extAt = -1;
    if (this.teachTr) { this.hotL = new Int32Array(N); this.inHot = new Uint8Array(N); this.nHot = 0; this.tTs = new Int32Array(N);
      const P7 = this.p7 = new Float64Array(2048); let x = 1; const q7 = this.dtF ? this.t7 : 0.7; for (let n = 0; n < 2048; n++) { P7[n] = x; x *= q7; } }
    if (params.granFast !== 0 && g.gran && this.fDense && !this.gd && !(params.sfa > 0) && !(params.stdU > 0) && !(params.granInh > 0) && !this.hhList && !this.riId) {
      let g0 = -1, g1 = -1, ok = true;
      for (let i = 0; i < N; i++) if (g.gran[i]) { if (g0 < 0) g0 = i; else if (i !== g1) ok = false; g1 = i + 1; if (cls[i] !== cls[g0] || (this.isRcv && this.isRcv[i])) ok = false; }
       if (ok && g0 >= 0 && (g1 - g0 <= 2048 || params.granFast === 2)) {
        const h = params.granHomeo > 0 ? params.granHomeo : 0.5, r0 = params.granRate > 0 ? params.granRate : 0, d = -h * r0;
        this.gFast0 = g0; this.gFast1 = g1; this.gFastLk = vals[cls[g0]];
        this.gBits = new Uint32Array(((g1 - g0) + 31) >>> 5);
        this.gTv = new Int32Array(N); this.gThTs = new Int32Array(N); this.gThStep = 0;
        this.gD = d; this.gD0 = Math.fround(-50 + d) + 50; this.gD1 = Math.fround(-65 + d) + 65;
        this.gNextCross = r0 > 0 ? Math.max(1, Math.floor((g.thresh[g0] - V_REST) / (-this.gD0)) - 2) : 0x7fffffff;
        if (r0 > 0 && !this.thr) this.thr = Float32Array.from(g.thresh);
      }
    }
  }
  buildExt() {                               // the cells with external current this tick (ext is set once per tick by the Agent)
    const ext = this.ext, E = this.extL; let n = 0; for (let i = 0; i < this.N; i++) if (ext[i] !== 0) E[n++] = i;
    this.nExt = n; this.extAt = this.tickNo;
  }
  catchUpGranTh(T, i, target) {
    const gThTs = this.gThTs; let n = target - gThTs[i]; if (n <= 0) return;
    let x = T[i]; const d = this.gD, d0 = this.gD0, d1 = this.gD1;
    while (n > 0 && x > -32) { x = Math.fround(x + d); n--; }
    if (n > 0 && x > -64) {
      const k = Math.min(n, Math.floor((x + 64) / (-d0)));
      if (k > 0) { x = Math.fround(x + k * d0); n -= k; }
      while (n > 0 && x > -64) { x = Math.fround(x + d); n--; }
    }
    if (n > 0) x = Math.fround(x + n * d1);
    T[i] = x; gThTs[i] = target;
  }
  syncState() {                              // bring every lazily kept value up to date (display / inspection; the engine does not need it)
    if (!this.fastE) return; const N = this.N, v = this.v, t = this.subNo, cls = this.lkCls, lv = this.lkVal;
    for (let i = 0; i < N; i++) { const n = this.fDense ? 0 : t - this.tv[i]; if (n > 0) { v[i] = V_REST + (v[i] - V_REST) * Math.pow(lv[cls[i]], n); this.tv[i] = t; } this.trace[i] = this.trS[i] * this.trG; }
    if (this.gFast0 != null) {
      const g0 = this.gFast0, g1 = this.gFast1, gTv = this.gTv, glk = this.gFastLk, R = V_REST, T = this.thr || this.g.thresh, thStep = this.gThStep;
      for (let i = g0; i < g1; i++) {
        const n = t - gTv[i]; if (n > 0 && v[i] !== R) { if (n >= 96) v[i] = R; else { let vx = v[i]; for (let s = 0; s < n; s++) vx = Math.fround(R + (vx - R) * glk); v[i] = vx; } }
        gTv[i] = t; if (thStep > 0) this.catchUpGranTh(T, i, thStep);
      }
    }
  }
  neuDense(t) {                              // R66 (fastEngine 1): every cell, as the exact loop, without the per-cell trace / flag writes; I106: bit-identical sparse granule block
    const N = this.N, v = this.v, syn = this.syn, sp = this.spiked, th = this.thr || this.g.thresh, spk = this.spk, R = V_REST, FL = V_FLOOR, lk = this.lkC, trS = this.trS, trI = 1 / this.trG;
    let nSpk = 0;
    if (this.gFast0 != null) {
      const g0 = this.gFast0, g1 = this.gFast1, gB = this.gBits, gTv = this.gTv, gThTs = this.gThTs, thStep = this.gThStep, glk = this.gFastLk, d0 = this.gD0;
      if (thStep >= this.gNextCross) {
        let minTh = 1e9;
        for (let i = g0; i < g1; i++) { this.catchUpGranTh(th, i, thStep); if (th[i] < minTh) minTh = th[i]; if (th[i] <= R + 0.001) gB[(i - g0) >>> 5] |= 1 << ((i - g0) & 31); }
        this.gNextCross = thStep + Math.max(1, Math.floor((minTh - R) / (-this.gD1)) - 2);
      }
      for (let i = 0; i < g0; i++) { const x = R + (v[i] + syn[i] - R) * lk[i]; syn[i] = 0;
        if (x >= th[i]) { v[i] = R; sp[i] = 1; spk[nSpk++] = i; trS[i] += trI; } else v[i] = x < FL ? FL : x; }
      for (let w = 0, nW = gB.length; w < nW; w++) {
        let m = gB[w]; if (m === 0) continue; gB[w] = 0; const base = g0 + (w << 5);
        while (m !== 0) {
          const b = 31 - Math.clz32(m & -m); m &= m - 1; const i = base + b;
          const n = t - 1 - gTv[i]; let vx = v[i];
          if (n > 0 && vx !== R) { if (n >= 96 && glk <= 0.86) vx = R; else for (let s = 0; s < n; s++) vx = Math.fround(R + (vx - R) * glk); }
          const mTh = thStep - gThTs[i];
          if (mTh > 0) { const tx = th[i]; if (tx <= -32 && tx + mTh * d0 > -64) { th[i] = Math.fround(tx + mTh * d0); gThTs[i] = thStep; } else this.catchUpGranTh(th, i, thStep); }
          const x = R + (vx + syn[i] - R) * glk; syn[i] = 0; gTv[i] = t;
          if (x >= th[i]) { v[i] = R; sp[i] = 1; spk[nSpk++] = i; trS[i] += trI; } else v[i] = x < FL ? FL : x;
        }
      }
      for (let i = g1; i < N; i++) { const x = R + (v[i] + syn[i] - R) * lk[i]; syn[i] = 0;
        if (x >= th[i]) { v[i] = R; sp[i] = 1; spk[nSpk++] = i; trS[i] += trI; } else v[i] = x < FL ? FL : x; }
      return nSpk;
    }
    for (let i = 0; i < N; i++) { const x = R + (v[i] + syn[i] - R) * lk[i]; syn[i] = 0;
      if (x >= th[i]) { v[i] = R; sp[i] = 1; spk[nSpk++] = i; trS[i] += trI; } else v[i] = x < FL ? FL : x; }
    return nSpk;
  }
  neuFast(t) {                               // R66 (fastEngine 2): membrane update of the touched cells (ascending), returns the spike count
    const N = this.N, v = this.v, syn = this.syn, sp = this.spiked, th = this.thr || this.g.thresh, mk = this.mk, m32 = this.mk32, tv = this.tv, spk = this.spk, R = V_REST, FL = V_FLOOR;
    const cls = this.lkCls, PW = this.lkPow, TP = this.lkTP, lv = this.lkVal, trS = this.trS, trI = 1 / this.trG, nW = N >> 2;
    let nSpk = 0;
    for (let w = 0; w <= nW; w++) {
      if (w < nW && m32[w] === 0) continue;
      const b = w << 2, e = w < nW ? b + 4 : N;
      for (let i = b; i < e; i++) { if (mk[i] === 0) continue; mk[i] = 0;
        const c = cls[i], n = t - 1 - tv[i]; let x = v[i];
        if (n > 0) x = R + (x - R) * (n < TP ? PW[c * TP + n] : Math.pow(lv[c], n));   // leak of the substeps without input (closed form)
        x = R + (x + syn[i] - R) * lv[c]; syn[i] = 0; tv[i] = t;
        if (x >= th[i]) { v[i] = R; sp[i] = 1; spk[nSpk++] = i; trS[i] += trI; }
        else v[i] = x < FL ? FL : x; }
    }
    return nSpk;
  }
  renormF(a, f) { for (let i = 0; i < a.length; i++) a[i] *= f; }
  initSparse() {                             // R67: see PL_DEFAULTS thrAdd / hidHomeo / regInh
    const g = this.g, p = this.p, N = this.N, h0 = g.nIn, h1 = g.nIn + g.nHid;
    const msk = p.regMask | 0, inM = i => !msk || ((msk >> (g.region && g.region[i] !== 255 ? g.region[i] : 0)) & 1) === 1;
    if (p.thrAdd !== 0 || p.hidHomeo > 0 || (p.rateHomeo || 0) > 0) { if (!this.thr) this.thr = Float32Array.from(g.thresh); }
    if (p.thrAdd !== 0) for (let i = h0; i < h1; i++) if (inM(i)) this.thr[i] += p.thrAdd;
    if (p.hidHomeo > 0 || (p.rateHomeo || 0) > 0) { const inR = new Uint8Array(N); if (this.rhList) for (const i of this.rhList) inR[i] = 1;
      const L = []; for (let i = h0; i < h1; i++) if (!inR[i] && inM(i)) L.push(i); this.hhList = Int32Array.from(L); this.hhFloor = Float32Array.from(L, i => this.thr[i]); }
    if (p.regInh > 0) { const reg = g.region, id = new Int32Array(N).fill(-1); let R = 1;
      for (let i = h0; i < h1; i++) { const r = reg && reg[i] !== 255 ? reg[i] : 0; if (r + 1 > R) R = r + 1; id[i] = inM(i) ? r : -1; }
      const sz = new Float64Array(R); for (let i = h0; i < h1; i++) if (id[i] >= 0) sz[id[i]]++;
      this.riId = id; this.riN = R; this.riInv = Float64Array.from(sz, n => n ? 100 / n : 0); this.riCnt = new Float64Array(R); this.riP = new Float64Array(R);
      this.riD = p.regInhTau > 0 ? Math.exp(-1 / p.regInhTau) : 0; this.riH0 = h0; this.riH1 = h1; }
  }
  sparseStep(sp, spk, nSpk, mk) {            // R67: hidden-cell homeostasis + pooled region inhibition (mk: event-engine marks or null)
    const p = this.p, v = this.v, R0 = V_REST;
    if (this.hhList && params.plasticity) { const L = this.hhList, F = this.hhFloor, h = p.hidHomeo > 0 ? p.hidHomeo : (p.rateHomeo || 0), r0 = p.hidHomeo > 0 ? p.hidRate : ((p.rateHomeoT || 0) > 0 ? p.rateHomeoT : 0.2), thr = this.thr;
      for (let q = 0; q < L.length; q++) { const i = L[q]; let x = thr[i] + h * (sp[i] - r0); if (x < F[q]) x = F[q]; thr[i] = x; if (mk && x <= (v[i] > R0 ? v[i] : R0)) mk[i] = 1; } }
    if (this.riId) { const id = this.riId, C = this.riCnt, P = this.riP, inv = this.riInv, n = this.riN, a = p.regInh, k = 100 * p.regK, d = this.riD, syn = this.syn;
      C.fill(0); for (let s = 0; s < nSpk; s++) { const r = id[spk[s]]; if (r >= 0) C[r]++; }
      let any = false; for (let r = 0; r < n; r++) { const f = C[r] * inv[r] - k; P[r] = P[r] * d + (f > 0 ? a * f : 0); if (P[r] > 1e-9) any = true; }
      if (any) for (let i = this.riH0; i < this.riH1; i++) { if (id[i] < 0) continue; const x = P[id[i]]; if (x > 1e-9) { syn[i] -= x; if (mk) mk[i] = 1; } } }
  }
  // R81 FIRING FATIGUE (global params, 0/undefined = off, bit-identical off; Travis: avoid generation loops):
  //  sfa > 0: spike-frequency adaptation. Each spike of a hidden / output cell adds sfa (mV) to its adaptation current a, which
  //   decays with sfaTau substeps (default 20) and is subtracted from the cell's input every substep. sfaOut 1 = output cells only.
  //  fatGen 1: fatigue only while plasticity is off (free-running generation / frozen eval).
  //  stdU > 0: short-term synaptic depression (Tsodyks-Markram, per presynaptic cell): a spike transmits ws x r (r = available
  //   resource, starts 1), then r -= stdU r; r recovers toward 1 with stdTau substeps (default 50). Excitatory hidden cells only.
  fatigue(spk, nSpk, syn, mk) { const N = this.N, o0 = this.g.nIn + this.g.nHid;
    if (params.sfa > 0) { if (!this.sfA) { this.sfA = new Float32Array(N); this.sfL = []; } const a = this.sfA, d = Math.exp(-1 / (params.sfaTau > 0 ? params.sfaTau : 20)), lo = params.sfaOut > 0 ? o0 : this.g.nIn;
      const L = this.sfL; let n = 0; for (let q = 0; q < L.length; q++) { const i = L[q]; a[i] *= d; if (a[i] > 1e-3) L[n++] = i; else a[i] = 0; } L.length = n;
      for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (i < lo) continue; if (a[i] === 0) L.push(i); a[i] += params.sfa; }
      for (let q = 0; q < L.length; q++) { const i = L[q]; syn[i] -= a[i]; if (mk) mk[i] = 1; } }
    if (params.stdU > 0) { if (!this.stR) { this.stR = new Float32Array(N).fill(1); this.stL = []; } const r = this.stR, U = params.stdU, dR = 1 - Math.exp(-1 / (params.stdTau > 0 ? params.stdTau : 50));
      const L = this.stL; let n = 0; for (let q = 0; q < L.length; q++) { const i = L[q]; r[i] += (1 - r[i]) * dR; if (r[i] < 0.999) L[n++] = i; else r[i] = 1; } L.length = n;
      const st = this.start, ps = this.posts, ws = this.ws, nI = this.g.nIn;
      for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (i < nI || i >= o0) continue; const lost = 1 - r[i];
        if (lost > 0) for (let k = st[i], e = st[i + 1]; k < e; k++) { const w = ws[k]; if (w > 0) { const j = ps[k]; syn[j] -= w * lost; if (mk) mk[j] = 1; } }
        if (r[i] === 1) L.push(i); r[i] -= U * r[i]; } } }
  stepFast() {
    const N = this.N, v = this.v, syn = this.syn, ext = this.ext, sp = this.spiked, th = this.thr || this.g.thresh, mk = this.mk, m32 = this.mk32, tv = this.tv;
    const spk = this.spk, t = ++this.subNo, R = V_REST, FL = V_FLOOR;
    for (let s = 0; s < this.nSpk; s++) sp[spk[s]] = 0;       // spike flags of the previous substep
    this.trG *= this.dtF ? this.td : params.traceDecay; if (this.trG < 1e-100) { this.renormF(this.trS, this.trG); this.trG = 1; }
    if (this.extAt !== this.tickNo) this.buildExt();
    if (this.cg) this.chunkGateStep(syn, this.fDense ? null : mk);
    { const E = this.extL; if (this.fDense) for (let q = 0; q < this.nExt; q++) { const i = E[q]; syn[i] += ext[i]; } else for (let q = 0; q < this.nExt; q++) { const i = E[q]; syn[i] += ext[i]; mk[i] = 1; } }
    const nSpk = this.fDense ? this.neuDense(t) : this.neuFast(t);

    this.spikeCount += nSpk; this.nSpk = nSpk;
    if ((params.sfa > 0 || params.stdU > 0) && !(params.fatGen > 0 && params.plasticity)) this.fatigue(spk, nSpk, syn, this.fDense ? null : this.mk);   // R81 firing fatigue (off by default)
    const start = this.start, posts = this.posts, ws = this.ws;
    if (this.rcv) {                          // receiver pool (as propagateRcv), touched cells marked
      const buf = this.synBuf, tg = this.synTgt, isR = this.isRcv, sP = this.synP, RL = this.rcv, p = this.p; let nR = 0;
      if (this.fDense) {
        if (this.gFast0 != null) { const g0 = this.gFast0, g1 = this.gFast1, gB = this.gBits;
          for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (isR[i]) nR++; for (let k = start[i], e = start[i + 1]; k < e; k++) { const j = tg[k], wv = ws[k]; if (wv !== 0) { buf[j] += wv; if (j >= g0 && j < g1) gB[(j - g0) >>> 5] |= 1 << ((j - g0) & 31); } } }
        } else for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (isR[i]) nR++; for (let k = start[i], e = start[i + 1]; k < e; k++) buf[tg[k]] += ws[k]; }
      }
      else for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (isR[i]) nR++; for (let k = start[i], e = start[i + 1]; k < e; k++) { const j = tg[k]; buf[j] += ws[k]; mk[j] = 1; } }
      let f = 1; if (p.rcvDiv > 0) { let S = 0; for (let q = 0; q < RL.length; q++) S += sP[RL[q]]; f = p.rcvDiv * RL.length / (p.rcvSig + S); }
      this.poolTr = this.poolTr * this.dPool + nR; const inh = p.rcvInh * this.poolTr, sd = p.rcvNoise, rng = this.rcvRng, all = inh !== 0 || sd > 0 || this.fDense;
      if (this.fDense && sd === 0) for (let q = 0; q < RL.length; q++) { const j = RL[q]; syn[j] += sP[j] * f - inh; sP[j] = 0; }   // (dense: no marks)
      else for (let q = 0; q < RL.length; q++) { const j = RL[q]; if (!mk[N + j] && !all) continue; mk[N + j] = 0;
        let x = sP[j] * f - inh; if (sd > 0) { const u = rng() || 1e-12, z = rng(); x += sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283185307 * z); }
        syn[j] += x; sP[j] = 0; mk[j] = 1; }
    } else if (this.fDense) {
      if (this.gFast0 != null) { const g0 = this.gFast0, g1 = this.gFast1, gB = this.gBits;
        for (let s = 0; s < nSpk; s++) { const i = spk[s]; for (let k = start[i], e = start[i + 1]; k < e; k++) { const j = posts[k], wv = ws[k]; if (wv !== 0) { syn[j] += wv; if (j >= g0 && j < g1) gB[(j - g0) >>> 5] |= 1 << ((j - g0) & 31); } } }
      } else for (let s = 0; s < nSpk; s++) { const i = spk[s]; for (let k = start[i], e = start[i + 1]; k < e; k++) syn[posts[k]] += ws[k]; }
    }
    else for (let s = 0; s < nSpk; s++) { const i = spk[s]; for (let k = start[i], e = start[i + 1]; k < e; k++) { const j = posts[k]; syn[j] += ws[k]; mk[j] = 1; } }
    if (this.rhList && params.plasticity) { const L = this.rhList, h = this.p.rcvHomeo, r0 = this.p.rcvRate, thr = this.thr; for (let q = 0; q < L.length; q++) { const i = L[q]; thr[i] += h * (sp[i] - r0); if (thr[i] <= (v[i] > R ? v[i] : R)) mk[i] = 1; } }
    if (this.outBias) { const ob = this.outBias, o0 = this.g.nIn + this.g.nHid, h = this.p.outHomeo, r0 = this.p.outHomeoRate;
      for (let m = 0; m < ob.length; m++) { ob[m] = clamp(ob[m] + h * (r0 - sp[o0 + m]), -10, 10); syn[o0 + m] += ob[m]; if (!this.fDense) mk[o0 + m] = 1; } }
    if (this.hhList || this.riId) this.sparseStep(sp, spk, nSpk, this.fDense ? null : mk);
    if (this.anList) { if (this.p.actNoise > 0) this.actNoiseStep(); if (this.p.actFb > 0 || this.p.outInh > 0) this.actLoop(sp);   // v20 action noise / feedback (as the exact engine)
      if (!this.fDense) { const A = this.anList, C = this.acList, o0 = this.g.nIn + this.g.nHid; for (let q = 0; q < A.length; q++) mk[A[q]] = 1; for (let q = 0; q < C.length; q++) mk[C[q]] = 1; for (let m = 0; m < this.g.nOut; m++) mk[o0 + m] = 1; } }
    if (this.liList && this.p.latInh > 0) this.latInhStep(sp, this.fDense ? null : mk);
    if (this.mixPre) { let n = 0; for (let s = 0; s < nSpk; s++) n += this.mixPre[spk[s]];
      if (n && this.mlS) { const S = this.mlS, P = this.mlP, D = this.mlD; for (let s = 0; s < nSpk; s++) { const i = spk[s]; for (let k = S[i], e = S[i + 1]; k < e; k++) { syn[P[k]] -= D[k]; if (!this.fDense) mk[P[k]] = 1; } } }
      else if (n) { const d = this.mixInhD * n, ml = this.mixList; if (this.fDense) for (let q = 0; q < ml.length; q++) syn[ml[q]] -= d; else for (let q = 0; q < ml.length; q++) { syn[ml[q]] -= d; mk[ml[q]] = 1; } } }
    if (this.gd) this.granDemandDrive(spk, nSpk, syn, this.fDense ? null : mk);   // R102: demand-grown claws
    if (this.gu) this.guDrive(spk, nSpk, syn, this.fDense ? null : mk);
    if (this.g.gran) this.granInh(spk, nSpk, syn, this.fDense ? null : mk);   // R83 granule feedforward inhibition
    if (this.mxStart && params.plasticity && this.thr && !this.mixFrozen()) { const ml = this.mxList, hr = this.p.mixHomeo, r0 = this.p.mixRate, thr = this.thr;
      if (ml) { if (this.fDense) for (let q = 0; q < ml.length; q++) { const i = ml[q]; thr[i] += hr * (sp[i] - r0); }
        else for (let q = 0; q < ml.length; q++) { const i = ml[q]; thr[i] += hr * (sp[i] - r0); if (thr[i] <= (v[i] > R ? v[i] : R)) mk[i] = 1; } } }   // (a threshold that adapted down to the potential: the cell must be looked at)
    if (this.teachTr) {                      // teacher events: only hot cells are stepped
      const drv = this.drv, nIn = this.g.nIn, tT = this.teachTr, thr = this.p.teachThr, plat = this.plat, armed = this.armed, H = this.hotL, inH = this.inHot, tS = this.tTs, P7 = this.p7, iI = this.instrIn;
      let nH = this.nHot;
      for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (i >= nIn) break; if (iI && !iI[i]) continue;
        for (let k = start[i], e = start[i + 1]; k < e; k++) { if (!(ws[k] > 0)) continue; const j = posts[k]; if (j < nIn) continue;
          if (!inH[j]) { inH[j] = 1; H[nH++] = j; const n = t - 1 - tS[j]; tT[j] *= n < 2048 ? P7[n] : 0; }
          drv[j] += ws[k]; } }
      const ahp = this.ahp, dA = this.p.teachAHP, plN = this.p.plateau; let w = 0; const q7 = this.dtF ? this.t7 : 0.7;
      for (let q = 0; q < nH; q++) { const i = H[q]; tT[i] = tT[i] * q7 + drv[i]; drv[i] = 0; if (plat[i] > 0) plat[i]--;
        if (tT[i] >= thr && armed[i]) { plat[i] = plN; armed[i] = 0; if (this.trust && this.trustT < 0 && this.trustRecv[i]) this.trustT = this.p.trustDelay; }
        else if (tT[i] < thr / 2) { if (ahp && !armed[i] && this.ahpRecv[i]) ahp[i] = this.p.teachAHPDur; armed[i] = 1; }
        if (ahp && ahp[i] > 0) { syn[i] -= dA; ahp[i]--; mk[i] = 1; }
        if (armed[i] && plat[i] === 0 && !(ahp && ahp[i] > 0)) { inH[i] = 0; tS[i] = t; } else H[w++] = i; }
      this.nHot = w;
      if (this.trust && this.trustT >= 0 && this.trustT-- === 0) this.updateTrust();
    }
    for (let c = 0; c < this.nCh; c++) { const s = this.chSrc[c]; for (let q = 0; q < s.length; q++) this.chSpikes[c] += sp[s[q]]; }
    if (this.ec) this.ecSub(spk, nSpk);   // Phase O brain economy (off = absent)
    if (this.cu) this.cuSub(spk, nSpk);   // Phase P curiosity (off = absent)
    if (this.rw) this.rwSub(spk, nSpk);   // Phase P activity rewire (off = absent)
    if (this.rw) this.rwStdp();
    if (this.ld) this.ldSub(spk, nSpk); if (this.fx) this.fxSub(spk, nSpk);
    if (this.learning || (this.glia && this.glia.gate && params.plasticity)) this.stdp();       // (as the exact engine: traces only advance while learning or tripartite glial gating)
  }
  tracesFast() {                             // (end of stdp) scaled traces: one factor update + one addition per spike
    const spk = this.spk, nSpk = this.nSpk;
    if (this.xLag) { const xL = this.xLag, P = this.p.preLag, slot = this.lagPos;
      if (!this.lagL) { this.lagL = Array.from({ length: P }, () => new Int32Array(this.N)); this.lagN = new Int32Array(P); }
      this.xG *= this.dPre; if (this.xG < 1e-100) { this.renormF(xL, this.xG); this.xG = 1; }
      const Ls = this.lagL[slot], nL = this.lagN[slot], inc = 1 / this.xG;
      for (let q = 0; q < nL; q++) xL[Ls[q]] += inc;             // spikes of preLag substeps ago enter the lagged trace
      for (let q = 0; q < nSpk; q++) Ls[q] = spk[q]; this.lagN[slot] = nSpk; this.lagPos = (slot + 1) % P; }
    if (!this.xLag || this.trNeedPre) { this.pG *= this.dPre; if (this.pG < 1e-100) { this.renormF(this.xPre, this.pG); this.pG = 1; } const a = this.xPre, inc = 1 / this.pG; for (let q = 0; q < nSpk; q++) a[spk[q]] += inc; }
    if (!this.xLag || this.trNeedPost) { this.qG *= this.dPost; if (this.qG < 1e-100) { this.renormF(this.xPost, this.qG); this.qG = 1; } const a = this.xPost, inc = 1 / this.qG; for (let q = 0; q < nSpk; q++) a[spk[q]] += inc; }
  }
  /* v28 (R29) NEED-GROWTH: learning-driven recruitment of new cells during the lifetime (adult-neurogenesis analogue).
   * Its own signal, separate from connection demand (growth), dopamine (outcome) and homeostasis (activity):
   * the LEARNING LAYER L = cells with plastic excitatory outputs (mixing / conjunctive cells; the actor columns of reward plans),
   * its RECEIVERS = the targets of those plastic synapses, its SOURCES = the excitatory inputs of L.
   * Error per event: prediction receivers (instructive input) -> mismatch at each teacher onset = 1 - share of the recent
   * receiver activity that was on the taught cell; reward receivers -> negative outcome RPE (clipped to [0, 1]).
   * The area keeps a slow average E of its error (ngTau events). E above ngThr + ngCost x (new cells alive) for ngHold events
   * (and ngRef events after the last recruit) -> one quiescent reserve cell matures: its dendrites take a claw of sources
   * chosen by their error tags (sources active just before errors), its axon forms weak plastic synapses on the receivers
   * (the existing learning rules do the rest). Trophic test after ngTrial events: a new cell whose outgoing synapses gained
   * less than ngKeep x the layer's mean gain in that window returns to quiescence (pruned). Cap: the reserve size ngRes. */
  planNeed(g, p) {
    const N0 = g.N, nIn = g.nIn, h1 = g.nIn + g.nHid, W = g.W, P = g.P, isL = new Uint8Array(N0), isRc = new Uint8Array(N0);
    for (let a = nIn; a < h1; a++) for (let b = 0; b < N0; b++) { const q = a * N0 + b; if (W[q] > 0 && (!P || P[q])) { isL[a] = 1; isRc[b] = 1; } }
    let L = []; for (let i = 0; i < N0; i++) if (isL[i]) L.push(i);
    if (!L.length) return null;
    const dead = new Uint8Array(N0), red = p.ngReduce || 0;
    if (red > 0) { const r = mulberry32((0x6e6721 ^ N0 * 2654435761 ^ L.length) >>> 0), sh = L.slice();
      for (let k = sh.length - 1; k > 0; k--) { const j = (r() * (k + 1)) | 0; [sh[k], sh[j]] = [sh[j], sh[k]]; }
      for (let k = 0; k < Math.floor(red * sh.length); k++) dead[sh[k]] = 1; }
    const isS = new Uint8Array(N0), cnt = [], tot = [], th = [];
    for (const l of L) { if (dead[l]) continue; let c = 0, t = 0; for (let a = 0; a < N0; a++) { const w = W[a * N0 + l]; if (w > 0 && !isL[a] && !dead[a]) { isS[a] = 1; c++; t += w; } } if (c) { cnt.push(c); tot.push(t); } th.push(g.thresh[l]); }
    const med = x => { const y = x.slice().sort((a, b) => a - b); return y.length ? y[y.length >> 1] : 0; };
    const S = []; for (let i = 0; i < N0; i++) if (isS[i]) S.push(i);
    const Rc = []; for (let i = 0; i < N0; i++) if (isRc[i] && !dead[i]) Rc.push(i);
    const wOut = Rc.map(b => { let s = 0, n = 0; for (const l of L) { if (dead[l]) continue; const w = W[l * N0 + b]; if (w > 0) { s += w; n++; } } return n ? s / n : 0; });
    const R = Math.max(0, Math.round(p.ngRes)), extra = new Array(N0 + R), k = Math.max(1, p.ngClaw > 0 ? Math.round(p.ngClaw) : med(cnt));
    if (!S.length || !Rc.length) return null;
    for (const s of S) extra[s] = Array.from({ length: R }, (_, j) => [N0 + j, 0]);
    for (let j = 0; j < R; j++) extra[N0 + j] = Rc.map(b => [b, 1]);
    const sPos = new Int32Array(N0).fill(-1); S.forEach((s, q) => { sPos[s] = q; });
    const Lsrc = L.filter(l => !dead[l]).map(l => { const o = []; for (let a = 0; a < N0; a++) if (W[a * N0 + l] > 0 && sPos[a] >= 0) o.push(sPos[a]); return o; });   // R40 ngStruct: the claw of each grown layer cell
    return { R, N0, dead, L: L.filter(l => !dead[l]), Lsrc, S, Rc, wOut, k, wIn: med(tot) / k, thr0: med(th), extra, nDead: dead.reduce((a, b) => a + b, 0) };
  }
  initNeed() {
    const P = this.ngPlan, N = this.N, p = this.p, ng = this.ng = { on: [], act: [], E: 0, above: 0, since: 1e9, ev: 0, added: 0, pruned: 0, alive: 0, log: [], birth: new Float64Array(P.R).fill(-1), base: new Float64Array(P.R), baseL: new Float64Array(P.R), mature: new Uint8Array(P.R) };
    const sIdx = new Int32Array(N).fill(-1); P.S.forEach((s, q) => { sIdx[s] = q; }); ng.sIdx = sIdx; ng.sTr = new Float32Array(P.S.length); ng.tag = new Float32Array(P.S.length);
    const rcv = new Uint8Array(N); for (const b of P.Rc) rcv[b] = 1; ng.rcv = rcv; ng.tro = new Float64Array(N);
    let nInstr = 0; if (this.instrCell) for (const b of P.Rc) nInstr += this.instrCell[b];
    ng.pred = !!this.teachTr && nInstr * 2 > P.Rc.length; ng.dTr = ng.pred ? this.dPre : this.dElig;
    ng.instr = ng.pred ? P.Rc.filter(b => this.instrCell[b]) : [];
    ng.rng = mulberry32((0xbeef17 ^ N * 7919) >>> 0);
    // edge indices of each reserve cell: incoming (source -> r) and outgoing (r -> receivers)
    ng.inK = Array.from({ length: P.R }, () => []); ng.outK = Array.from({ length: P.R }, () => []);
    for (let k = 0; k < this.posts.length; k++) { const a = this.pres[k], b = this.posts[k]; if (b >= P.N0) ng.inK[b - P.N0].push(k); else if (a >= P.N0) ng.outK[a - P.N0].push(k); }
  }
  needTrace(spk, nSpk) {                       // source activity traces (the context active before an error)
    const ng = this.ng, t = ng.sTr, d = ng.dTr; for (let q = 0; q < t.length; q++) t[q] *= d;
    for (let s = 0; s < nSpk; s++) { const q = ng.sIdx[spk[s]]; if (q >= 0) t[q] += 1; }
  }
  needMiss() {                                // teacher onset (a column of receivers): mismatch = 1 - share of the recent receiver activity on the taught cells
    const tr = this.trace, I = this.ng.instr, on = this.ng.on; let sum = 0.05, hit = 0;
    for (let q = 0; q < I.length; q++) sum += tr[I[q]]; for (const i of on) hit += tr[i]; on.length = 0;
    this.needEvent(Math.max(0, 1 - hit / sum));
  }
  needEvent(err) {
    const ng = this.ng, p = this.p, P = this.ngPlan, tag = ng.tag, t = ng.sTr, a = 1 / Math.max(1, p.ngTau);
    ng.ev++; ng.since++; ng.E += a * (err - ng.E);
    for (let q = 0; q < tag.length; q++) tag[q] = tag[q] * (1 - a) + err * t[q];
    if (!params.plasticity) return;
    // trophic test of new cells at the end of their trial
    let Lm = 0; for (const l of P.L) Lm += ng.tro[l]; Lm /= Math.max(1, P.L.length);
    for (let j = 0; j < P.R; j++) if (ng.birth[j] >= 0 && !ng.mature[j] && ng.ev - ng.birth[j] >= p.ngTrial) {
      const gain = ng.tro[P.N0 + j] - ng.base[j], ref = Lm - ng.baseL[j];
      if (gain < p.ngKeep * ref) this.needPrune(j); else ng.mature[j] = 1; }
    ng.above = ng.E > p.ngThr + p.ngCost * ng.alive / Math.max(1, P.L.length) ? ng.above + 1 : 0;   // metabolic cost: the threshold rises with the new cells alive (relative to the layer)
    if (ng.above >= p.ngHold && ng.since >= p.ngRef) for (let n = 0; n < Math.max(1, p.ngBatch); n++) { const j = ng.birth.findIndex(b => b < 0); if (j < 0) break; this.needRecruit(j, Lm); }
  }
  needRecruit(j, Lm) {
    const ng = this.ng, P = this.ngPlan, r = P.N0 + j, tag = ng.tag, ws = this.ws, k = Math.min(P.k, P.S.length);
    const inK = ng.inK[j], w = Array.from(tag, x => x + 1e-6), chosen = [];
    if (this.p.ngStruct > 0 && P.Lsrc && P.Lsrc.length) {   // R40 structured recruit: bud from the grown layer cell whose claw carries the most error tag (same structured inputs)
      let best = -1, bv = -1; for (let l = 0; l < P.Lsrc.length; l++) { const c = P.Lsrc[l]; if (!c.length) continue; let v = 0; for (const q of c) v += tag[q]; v /= c.length; if (v > bv) { bv = v; best = l; } }
      if (best >= 0) for (const q of P.Lsrc[best]) if (chosen.length < k && !chosen.includes(q)) { chosen.push(q); w[q] = 0; } }
    for (let n = chosen.length; n < k; n++) { let s = 0; for (const x of w) s += x; let u = ng.rng() * s, q = 0; for (; q < w.length - 1; q++) { u -= w[q]; if (u <= 0) break; } chosen.push(q); w[q] = 0; }
    for (const q of chosen) { ws[inK[q]] = P.wIn; this.w0[inK[q]] = P.wIn; tag[q] *= 0.5; }   // (source q's edge to r: extra lists were built in source order)
    const outK = ng.outK[j]; for (let q = 0; q < outK.length; q++) { ws[outK[q]] = P.wOut[q] * this.p.ngW; }
    if (this.p.preNorm > 0 && this.npStart) this.normPre(r);
    this.thr[r] = P.thr0; ng.birth[j] = ng.ev; ng.mature[j] = 0; ng.base[j] = ng.tro[r]; ng.baseL[j] = Lm; ng.since = 0; ng.above = 0;
    ng.added++; ng.alive++; ng.act.push(r); ng.log.push([ng.ev, 1, j, chosen.length]);
  }
  needPrune(j) {
    const ng = this.ng, P = this.ngPlan, r = P.N0 + j, ws = this.ws;
    for (const k of ng.inK[j]) { ws[k] = 0; this.w0[k] = 0; } for (const k of ng.outK[j]) { ws[k] = 0; this.elig[k] = 0; }
    this.thr[r] = 1e9; this.v[r] = V_REST; ng.birth[j] = -1; ng.act.splice(ng.act.indexOf(r), 1); ng.alive--; ng.pruned++; ng.log.push([ng.ev, -1, j]);
  }
  needStats() { const ng = this.ng; if (!ng) return null; return { mode: ng.pred ? 'mismatch' : 'negRPE', E: +ng.E.toFixed(3), events: ng.ev, added: ng.added, pruned: ng.pruned, alive: ng.alive, reserve: this.ngPlan.R, layer: this.ngPlan.L.length, dead: this.ngPlan.nDead, log: ng.log }; }
  // v20 action-channel noise: channel of a cell = the output it projects to most strongly (an output without such cells: itself)
  // opt-in pl.oppAct (0 = off, bit-identical): inhibitory action columns projecting -w to output m get opponent channel nO + m
  // (push-pull exploration noise -v[m] and opponent efference copy).
  initActNoise() {
    const N = this.N, g = this.g, o0 = g.nIn + g.nHid, nO = g.nOut, ch = new Int16Array(N).fill(-1), best = new Float32Array(N), recv = new Uint8Array(N), opp = this.p.oppAct > 0 || this.p.antiCorr > 0;
    for (const k of this.plastic) if (this.w0[k] > 0) recv[this.posts[k]] = 1;
    for (let k = 0; k < this.posts.length; k++) { const i = this.pres[k], j = this.posts[k]; if (j >= o0 && recv[i]) {
      const w = this.ws[k], a = opp ? Math.abs(w) : w; if (a > best[i]) { best[i] = a; ch[i] = (opp && w < 0) ? (nO + j - o0) : (j - o0); } } }
    for (let m = 0; m < nO; m++) if (!ch.some(c => c === m)) ch[o0 + m] = m;   // an output without an action column gets the noise itself
    const L = [], C = []; for (let i = 0; i < N; i++) if (ch[i] >= 0) { L.push(i); C.push(ch[i]); }
    this.anList = Int32Array.from(L); this.anCh = Int16Array.from(C); this.anVal = new Float32Array(nO);
    this.anA = Math.exp(-1 / Math.max(1, this.p.actNoiseTau)); this.anRng = mulberry32(0x9e3779b1 ^ g.N);
    const Lr = [], Cr = []; for (let i = 0; i < o0; i++) if (ch[i] >= 0) { Lr.push(i); Cr.push(ch[i]); } this.acList = Int32Array.from(Lr); this.acCh = Int16Array.from(Cr);   // the columns (without outputs)
    if (this.p.actNoiseS > 0) { this.sensPrev = new Float32Array(g.nIn); this.sensNovel = 1; }
  }
  actLoop(sp) {                               // output spikes -> own column +actFb, other columns -actFb, other outputs -outInh
    const g = this.g, o0 = g.nIn + g.nHid, nO = g.nOut, fb = this.p.actFb, oi = this.p.outInh, syn = this.syn, L = this.acList, C = this.acCh, opp = this.p.oppAct > 0 || this.p.antiCorr > 0;
    for (let m = 0; m < nO; m++) { if (!sp[o0 + m]) continue;
      if (fb > 0) {
        if (opp) { for (let q = 0; q < L.length; q++) { const c = C[q]; if (c === m) syn[L[q]] += fb; else if (c === nO + m) syn[L[q]] -= fb; } }
        else for (let q = 0; q < L.length; q++) syn[L[q]] += C[q] === m ? fb : -fb;
      }
      if (oi > 0) for (let j = 0; j < nO; j++) if (j !== m) syn[o0 + j] -= oi; }
  }
  actNoiseStep() {
    const v = this.anVal, a = this.anA, kv = (this.crit || this.glia) && this.p.actNoiseV > 0 ? 1 / (1 + this.p.actNoiseV * Math.max(0, this.value)) : 1,   // v20: less exploration where more reward is expected
          ks = this.p.actNoiseS > 0 ? 1 + this.p.actNoiseS * Math.exp(-(this.sensNovel != null ? this.sensNovel : 1) / 0.02)
             : (this.glia && this.p.gliaArouse > 0 ? 1 + this.p.gliaArouse * (this.p.gliaCorr > 0 ? this.glia.meanGate : 1) * Math.exp(-this.glia.novel / 0.014) : 1),
          sd = ks * kv * this.p.actNoise * Math.sqrt(1 - a * a), r = this.anRng, L = this.anList, C = this.anCh, syn = this.syn, nO = v.length, opp = this.p.oppAct > 0 || this.p.antiCorr > 0;
    for (let m = 0; m < nO; m++) { const u = r() || 1e-12, w = r(); v[m] = a * v[m] + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283185307 * w); }
    if (opp) for (let q = 0; q < L.length; q++) { const c = C[q]; syn[L[q]] += c < nO ? v[c] : -v[c - nO]; }
    else for (let q = 0; q < L.length; q++) syn[L[q]] += v[C[q]];
  }
  // opt-in pl.glia > 0 (0 = off, bit-identical): 2D Laminar Astrocyte Syncytium tiled purely from g.pos[i] = [x, y].
  // Unifies 5 mechanisms in one physical spatial medium without reading spec.inputs.group or spec.outputs.group:
  //   1. Calcium stagnation / futility sensor (gliaArouse -> replaces actNoiseS)
  //   2. Diffusing astrocyte valence pheromone Val[a] via Fick's-law gap junctions (replaces critShare + neuron critic)
  //   3. Valence-gated ECM/astrocyte consolidation & aversive switching (gliaConsol -> replaces wConsol)
  //   4. Lateral same-hemisphere plasticity wave (gliaDiff -> replaces topoConv)
  //   5. Conserved Physarum metabolic territory budget E[T] (replaces grpPreNorm + dynamic gliaFlow)
  //   gliaShuffle = 1: exact same tile counts, edge degrees, and equations with randomly permuted spatial graph (control).
  smoothD2Factor(pre) {
    if (!this.glia) return 1;
    const tile = this.glia.cellStateTile[pre];
    const value = tile >= 0 ? this.glia.Val[tile] : 0;
    if (value > 0) return this.p.d2AlphaApp;
    if (value === 0) return 1;
    const gain = this.p.d2Consol || this.p.gliaConsol || 8;
    return 1 - 2 * (1 - 1 / (1 + (gain * value) ** 2));
  }
  initGlia() {
    const g = this.g, N = this.N, nIn = g.nIn, h1 = nIn + g.nHid, pos = g.pos, pl = this.uni ? this.eList : this.plastic;
    const isState = new Uint8Array(N), isPost = new Uint8Array(N);
    for (let q = 0; q < pl.length; q++) { const k = pl[q]; if (this.w0[k] > 0) { isState[this.pres[k]] = 1; isPost[this.posts[k]] = 1; } }
    if (!isState.some(x => x)) for (let i = nIn; i < h1; i++) isState[i] = 1;
    // 1. Tile state cells into 2D laminar astrocyte territories purely by physical coordinates g.pos[i] = [x, y]
    //    glia >= 2.5 (glia=3): per-neuron astrocyte resolution (zero coarse tile aliasing on discrete symbol maps!)
    const tileMap = new Map(), cellStateTile = new Int32Array(N).fill(-1);
    const sCells = [], sLam = [], sX = [], sY = [], perCell = this.p.glia >= 2.5;
    for (let i = 0; i < N; i++) {
      if (!isState[i]) continue;
      const px = pos && pos[i] ? pos[i][0] : 0, py = pos && pos[i] ? pos[i][1] : 0;
      const iy = Math.floor((py + 1) * 24 + 1e-4);
      if (perCell) {
        const tid = sCells.length;
        sCells.push([i]); sLam.push(iy); sX.push(px); sY.push(py); cellStateTile[i] = tid;
      } else {
        const ix = Math.round(px * 5), key = iy * 1024 + ix;
        let tid = tileMap.get(key);
        if (tid == null) { tid = sCells.length; tileMap.set(key, tid); sCells.push([]); sLam.push(iy); sX.push(0); sY.push(0); }
        sCells[tid].push(i); sX[tid] += px; sY[tid] += py; cellStateTile[i] = tid;
      }
    }
    const nS = sCells.length;
    if (!perCell) for (let a = 0; a < nS; a++) { sX[a] /= sCells[a].length; sY[a] /= sCells[a].length; }
    // Deterministic permutation for spatial-geometry killer control (gliaShuffle = 1)
    const perm = Int32Array.from({ length: nS }, (_, i) => i);
    if (this.p.gliaShuffle > 0 && nS > 1) {
      const rS = mulberry32((0x61a5f ^ Math.imul(N, 2654435761)) >>> 0);
      for (let i = nS - 1; i > 0; i--) { const j = (rS() * (i + 1)) | 0; const t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
    }
    // 2. Build laminar lateral gap-junction edges (nearest left/right neighbors in each lamina along x)
    const byLam = new Map();
    for (let a = 0; a < nS; a++) { const L = sLam[a]; if (!byLam.has(L)) byLam.set(L, []); byLam.get(L).push(a); }
    const edgeA = [], edgeB = [];
    for (const arr of byLam.values()) {
      arr.sort((a, b) => sX[a] - sX[b]);
      for (let i = 0; i + 1 < arr.length; i++) { edgeA.push(perm[arr[i]]); edgeB.push(perm[arr[i + 1]]); }
    }
    // 3. Build lateral plasticity-wave diffusion buckets (same lamina, same hemisphere x<0 vs x>0, same post target)
    //    With opt-in pl.gliaCallosal > 0: bilateral mirror-symmetric callosal coupling (x_pre, x_post) <-> (-x_pre, -x_post)
    //    purely from 2D g.pos coordinates (zero spec group metadata). For gliaShuffle=1, permute logical (lam, x) via invPerm!
    const invPerm = new Int32Array(nS); for (let i = 0; i < nS; i++) invPerm[perm[i]] = i;
    const dwMap = new Map(), gCallosal = Math.min(1, Math.max(0, this.p.gliaCallosal || 0));
    if (this.p.gliaDiff > 0 || gCallosal > 0) {
      for (let q = 0; q < pl.length; q++) {
        const k = pl[q]; if (!(this.w0[k] > 0)) continue;
        const a = cellStateTile[this.pres[k]]; if (a < 0) continue;
        const la = invPerm[a], xL = sX[la], hemi = xL < -0.08 ? 0 : xL > 0.08 ? 2 : 1;
        if (hemi === 1) continue; // midline stays neutral between left and right hemispheres
        let key;
        if (gCallosal > 0) {
          const post = this.posts[k], pxP = pos && pos[post] ? pos[post][0] : 0, pyP = pos && pos[post] ? pos[post][1] : 0;
          const iyP = Math.floor((pyP + 1) * 24 + 1e-4);
          const sH = hemi === 0 ? -1 : 1;
          const cPost = Math.round(sH * pxP / 0.17); // canonical ipsi/contra post slot purely from g.pos
          key = ((sLam[la] + 512) * 1024 + (iyP + 512)) * 256 + (cPost + 128);
        } else {
          key = (sLam[la] + 512) * 1048576 + hemi * 262144 + this.posts[k];
        }
        let arr = dwMap.get(key); if (!arr) { arr = []; dwMap.set(key, arr); }
        arr.push(q);
      }
    }
    const dwBuckets = [], dwK = [], gDiff = Math.min(1, Math.max(0, this.p.gliaDiff));
    const invSig2 = 1 / (0.50 * 0.50);
    for (const arr of dwMap.values()) if (arr.length > 1) {
      const b = Int32Array.from(arr), nb = b.length, K = new Float32Array(nb * nb), xs = new Float32Array(nb), hs = new Int8Array(nb);
      for (let i = 0; i < nb; i++) {
        const xL = sX[invPerm[cellStateTile[this.pres[pl[b[i]]]]]];
        hs[i] = xL < 0 ? -1 : 1;
        xs[i] = gCallosal > 0 ? Math.abs(xL) : xL;
      }
      for (let i = 0; i < nb; i++) for (let j = 0; j < nb; j++) {
        if (i === j) K[i * nb + j] = 1;
        else {
          const dx = xs[j] - xs[i];
          const gW = hs[i] === hs[j] ? gDiff : gCallosal;
          K[i * nb + j] = gW * Math.exp(-dx * dx * invSig2);
        }
      }
      dwBuckets.push(b); dwK.push(K);
    }
    let maxB = 0; for (let i = 0; i < dwBuckets.length; i++) if (dwBuckets[i].length > maxB) maxB = dwBuckets[i].length;
    // 4. Build postsynaptic astrocyte motor territories purely from g.pos[post][0]
    //    glia=1: spatial x-columns (width ~0.54 -> left/center/right); glia=2: mediolateral (|x|>0.27 bilateral vs |x|<=0.27 medial)
    const postList = [], postTerr = new Int32Array(N).fill(-1), tMap = new Map(), mlMode = this.p.glia >= 1.5;
    for (let j = 0; j < N; j++) if (isPost[j]) postList.push(j);
    const rawT = new Int32Array(postList.length);
    for (let idx = 0; idx < postList.length; idx++) {
      const j = postList[idx], px = pos && pos[j] ? pos[j][0] : 0;
      const tx = mlMode ? (Math.abs(px) > 0.27 ? 1 : 0) : Math.round(px / 0.54);
      let tid = tMap.get(tx); if (tid == null) { tid = tMap.size; tMap.set(tx, tid); }
      rawT[idx] = tid;
    }
    if (this.p.gliaShuffle > 0 && rawT.length > 1) {
      const rT = mulberry32((0x71b3c ^ Math.imul(N, 2654435761)) >>> 0);
      for (let i = rawT.length - 1; i > 0; i--) { const j = (rT() * (i + 1)) | 0; const t = rawT[i]; rawT[i] = rawT[j]; rawT[j] = t; }
    }
    const nT = tMap.size, tCellsArr = Array.from({ length: nT }, () => []);
    for (let idx = 0; idx < postList.length; idx++) { const j = postList[idx], tid = rawT[idx]; postTerr[j] = tid; tCellsArr[tid].push(j); }
    // 4b. Optional activity-correlation-gated connexin-43 gap junctions (pl.gliaCorr > 0)
    //     Tracks online Pearson correlation r_ab on spatial neighbor pairs so continuous topographic sheets
    //     open lateral diffusion automatically while discrete mutually-exclusive symbol maps keep gap junctions closed!
    let corrObj = null;
    if (this.p.gliaCorr > 0) {
      const pMap = new Map(), pA = [], pB = [];
      const addPair = (a, b) => {
        if (a === b || a < 0 || b < 0) return -1;
        const lo = a < b ? a : b, hi = a < b ? b : a;
        const key = lo * 65536 + hi;
        let id = pMap.get(key);
        if (id == null) { id = pA.length; pMap.set(key, id); pA.push(lo); pB.push(hi); }
        return id;
      };
      const edgePair = new Int32Array(edgeA.length);
      for (let i = 0; i < edgeA.length; i++) edgePair[i] = addPair(edgeA[i], edgeB[i]);
      const dwPairIdx = dwBuckets.map(b => {
        const nb = b.length, out = new Int32Array(nb * nb).fill(-1);
        for (let i = 0; i < nb; i++) {
          const ti = cellStateTile[this.pres[pl[b[i]]]], xi = sX[invPerm[ti]];
          for (let j = 0; j < nb; j++) if (i !== j) {
            const tj = cellStateTile[this.pres[pl[b[j]]]], xj = sX[invPerm[tj]];
            // Same-hemisphere pair: gate by exact pairwise correlation; cross-hemisphere callosal mirror pair: -2 (gated by meanGate!)
            out[i * nb + j] = (xi * xj > 0) ? addPair(ti, tj) : -2;
          }
        }
        return out;
      });
      const nP = pA.length;
      corrObj = {
        nP, pA: Int32Array.from(pA), pB: Int32Array.from(pB),
        edgePair, dwPairIdx,
        mu: new Float32Array(nS), va: new Float32Array(nS),
        pCov: new Float32Array(nP), pGate: new Float32Array(nP),
        ticks: 0,
      };
    }
    this.glia = {
      nS, cellStateTile, sCells: sCells.map(a => Int32Array.from(a)), sX: Float32Array.from(sX), sY: Float32Array.from(sY), sLam: Int32Array.from(sLam),
      edgeA: Int32Array.from(edgeA), edgeB: Int32Array.from(edgeB),
      Val: new Float32Array(nS), ValTmp: new Float32Array(nS), z: new Float32Array(nS), x: new Float32Array(nS), xPrev: new Float32Array(nS),
      mmp: new Float32Array(nS), mmpTmp: new Float32Array(nS),
      mmpEff: this.p.gliaResetGate > 0 ? new Float32Array(nS) : null,
      mmpLam: this.p.gliaResetGate > 0 ? (() => {
        const lm = new Map();
        for (let a = 0; a < nS; a++) { const L = sLam[a]; if (!lm.has(L)) lm.set(L, []); lm.get(L).push(a); }
        const groups = [...lm.values()].map(arr => Int32Array.from(arr));
        return { groups, int: new Float32Array(groups.length), cool: new Int32Array(groups.length), opens: 0 };
      })() : null,
      Ca: new Float32Array(nS), CaPrev: new Float32Array(nS), novel: 1, Vprev: 0, rBar: 0, dVar: 1,
      dwBuckets, dwK, dwRaw: new Float32Array(pl.length), dwEff: new Float32Array(pl.length), dwAct: new Int32Array(maxB), dwActV: new Float32Array(maxB),
      nT, postTerr, tCells: tCellsArr.map(a => Int32Array.from(a)), uT: new Float32Array(nT), E: new Float32Array(nT).fill(1), actT: new Float32Array(nT),
      corr: corrObj, meanGate: corrObj ? 0 : 1,
    };
    // 5. Optional Tripartite Astrocyte Domain Gating (pl.gliaGate > 0) & Glia->Neuron Compilation (pl.gliaCompile > 0)
    //    Partitions postsynaptic cells purely from g.pos[post] = [x, y] into coarse spatial motor zones (iy_post, tx_post)
    //    and groups opposing zones in the same (iy_post, mediolateral_ring) for zero-sum glial motor contrast.
    if (this.p.gliaGate > 0 && nS > 0 && postList.length > 0) {
      const zMap = new Map(), rawZ = new Int32Array(postList.length), zLam = [], zRing = [];
      for (let idx = 0; idx < postList.length; idx++) {
        const j = postList[idx], px = pos && pos[j] ? pos[j][0] : 0, py = pos && pos[j] ? pos[j][1] : 0;
        const iy = Math.floor((py + 1) * 24 + 1e-4), tx = Math.round(px / 0.54), key = iy * 1024 + tx;
        let zid = zMap.get(key);
        if (zid == null) { zid = zMap.size; zMap.set(key, zid); zLam.push(iy); zRing.push(Math.abs(px) > 0.27 ? 1 : 0); }
        rawZ[idx] = zid;
      }
      if (this.p.gliaShuffle > 0 && rawZ.length > 1) {
        const rZ = mulberry32((0x82c4d ^ Math.imul(N, 2654435761)) >>> 0);
        for (let i = rawZ.length - 1; i > 0; i--) { const j = (rZ() * (i + 1)) | 0; const t = rawZ[i]; rawZ[i] = rawZ[j]; rawZ[j] = t; }
      }
      const nZ = zMap.size, postZone = new Int32Array(N).fill(-1), zCellsArr = Array.from({ length: nZ }, () => []);
      for (let idx = 0; idx < postList.length; idx++) { const j = postList[idx], zid = rawZ[idx]; postZone[j] = zid; zCellsArr[zid].push(j); }
      // Identify each motor zone's downstream output neuron & sign (+1 excitatory Go, -1 inhibitory NoGo) purely from outgoing weights
      const o0 = nIn + g.nHid, zOut = new Int32Array(nZ).fill(-1), zSign = new Float32Array(nZ).fill(1);
      for (let z = 0; z < nZ; z++) {
        let bestOut = -1, bestW = 0, bestS = 1;
        for (const j of zCellsArr[z]) {
          for (let k = this.start[j], e = this.start[j + 1]; k < e; k++) {
            const b = this.posts[k];
            if (b >= o0) { const aw = Math.abs(this.w0[k]); if (aw > bestW) { bestW = aw; bestOut = b; bestS = this.w0[k] < 0 ? -1 : 1; } }
          }
        }
        zOut[z] = bestOut; zSign[z] = bestS;
      }
      const zgMap = new Map();
      for (let z = 0; z < nZ; z++) { const gk = zLam[z] * 4 + zRing[z]; if (!zgMap.has(gk)) zgMap.set(gk, []); zgMap.get(gk).push(z); }
      const zGroups = [...zgMap.values()].map(a => Int32Array.from(a));
      // Lateral same-hemisphere astrocyte neighbors per state tile for diffusing gate updates (uses invPerm for gliaShuffle parity)
      const hMap = new Map();
      for (let a = 0; a < nS; a++) {
        const la = invPerm[a], xL = sX[la], hemi = xL < -0.08 ? 0 : xL > 0.08 ? 2 : 1;
        if (hemi === 1) continue;
        const hk = (sLam[la] + 512) * 4 + hemi;
        if (!hMap.has(hk)) hMap.set(hk, []);
        hMap.get(hk).push(a);
      }
      const gBuckets = [], gK = [], gD = Math.min(1, Math.max(0, this.p.gliaDiff));
      for (const arr of hMap.values()) if (arr.length > 1) {
        const b = Int32Array.from(arr), nb = b.length, K = new Float32Array(nb * nb), xs = new Float32Array(nb);
        for (let i = 0; i < nb; i++) xs[i] = sX[invPerm[b[i]]];
        for (let i = 0; i < nb; i++) for (let j = 0; j < nb; j++) {
          if (i === j) K[i * nb + j] = 1;
          else { const dx = xs[j] - xs[i]; K[i * nb + j] = gD * Math.exp(-dx * dx * invSig2); }
        }
        gBuckets.push(b); gK.push(K);
      }
      // Map each plastic excitatory synapse k (and its index q in plastic) to its astrocyte (a, z) bridge
      const synK = [], synQ = [], synA = [], synZ = [];
      for (let q = 0; q < pl.length; q++) {
        const k = pl[q]; if (!(this.w0[k] > 0)) continue;
        const a = cellStateTile[this.pres[k]], z = postZone[this.posts[k]];
        if (a >= 0 && z >= 0) { synK.push(k); synQ.push(q); synA.push(a); synZ.push(z); }
      }
      const nAZ = nS * nZ;
      const domCnt = new Int32Array(nAZ);
      for (let i = 0; i < synK.length; i++) domCnt[synA[i] * nZ + synZ[i]]++;
      this.wStruct = Float32Array.from(this.ws);
      this.glia.gate = {
        nZ, postZone, zCells: zCellsArr.map(a => Int32Array.from(a)), zGroups, zOut, zSign,
        logG: new Float32Array(nAZ), dLogG: new Float32Array(nAZ), effD: new Float32Array(nAZ),
        domEl: new Float32Array(nAZ), domCnt,
        gBuckets, gK, synK: Int32Array.from(synK), synQ: Int32Array.from(synQ), synA: Int32Array.from(synA), synZ: Int32Array.from(synZ),
      };
    }
    this.value = 0; this.delta = 0; this.lastDelta = 0; this.reward = 0;
  }
  gliaTick() {
    const gl = this.glia, nS = gl.nS, sC = gl.sCells, x = gl.x, Ca = gl.Ca, CaP = gl.CaPrev;
    const tr = this.fastE ? this.trS : this.trace, k = (1 - (this.dtF ? this.td : params.traceDecay)) * (this.fastE ? this.trG : 1);
    let diff = 0, mag = 0;
    for (let a = 0; a < nS; a++) {
      const cs = sC[a]; let s = 0;
      for (let i = 0; i < cs.length; i++) s += tr[cs[i]] * k;
      const r = s / cs.length;
      x[a] = r;
      const cPrev = Ca[a], cNew = 0.85 * cPrev + 0.15 * r;
      CaP[a] = cPrev; Ca[a] = cNew;
      diff += Math.abs(cNew - cPrev); mag += cNew + cPrev;
    }
    gl.novel = 0.95 * gl.novel + 0.05 * (diff / (1e-6 + mag));
    if (gl.nT > 1) {
      const tC = gl.tCells, actT = gl.actT;
      for (let t = 0; t < gl.nT; t++) {
        const cs = tC[t]; let s = 0;
        for (let i = 0; i < cs.length; i++) s += tr[cs[i]] * k;
        actT[t] = cs.length ? s / cs.length : 0;
      }
    }
    if (gl.corr) {
      const c = gl.corr, mu = c.mu, va = c.va, pA = c.pA, pB = c.pB, pCov = c.pCov, pGate = c.pGate;
      const alpha = c.ticks < 50 ? 1 / (c.ticks + 1) : 0.01;
      const thr = Math.min(0.95, Math.max(0, this.p.gliaCorr)), invSpan = 1 / Math.max(1e-4, 1 - thr);
      c.ticks++;
      for (let a = 0; a < nS; a++) {
        const dx = x[a] - mu[a];
        mu[a] += alpha * dx;
        va[a] = (1 - alpha) * va[a] + alpha * dx * (x[a] - mu[a]);
      }
      for (let p = 0; p < c.nP; p++) {
        const a = pA[p], b = pB[p];
        pCov[p] = (1 - alpha) * pCov[p] + alpha * (x[a] - mu[a]) * (x[b] - mu[b]);
        const den = Math.sqrt(Math.max(1e-10, va[a] * va[b]));
        const r = den > 1e-5 ? pCov[p] / den : 0;
        pGate[p] = r > thr ? Math.min(1, (r - thr) * invSpan) : 0;
      }
      const ep = c.edgePair; let sG = 0, nAct = 0;
      for (let i = 0; i < ep.length; i++) {
        const p = ep[i]; if (p < 0) continue;
        if (va[pA[p]] > 1e-7 && va[pB[p]] > 1e-7) { sG += pGate[p]; nAct++; }
      }
      gl.meanGate = nAct > 0 ? sG / nAct : 0;
    }
  }
  gliaGateStep(m) {
    const gl = this.glia, gt = gl.gate, nS = gl.nS, nZ = gt.nZ, p = this.p;
    const logG = gt.logG, dLogG = gt.dLogG, effD = gt.effD, domEl = gt.domEl, domCnt = gt.domCnt, x = gl.x, Val = gl.Val;
    const synK = gt.synK, synQ = gt.synQ, synA = gt.synA, synZ = gt.synZ;
    let changed = false;
    if (m !== 0) {
      const el = this.elig, d2Map = this.d2 ? this.d2.qToI : null, d2El = this.d2 ? this.d2.elig : null, d2G = this.d2 ? this.d2.gain : null;
      const gc = p.gliaConsol > 0 ? p.gliaConsol : 0, eta = p.gliaGate;
      domEl.fill(0);
      for (let i = 0; i < synK.length; i++) {
        const k = synK[i], a = synA[i], z = synZ[i];
        let e = el[k];
        if (d2Map) {
          const di = d2Map[synQ[i]];
          if (di >= 0) {
            const va = Val[a];
            if (va < 0) { const ku = (gc || 8) * va, av = 1 - 1 / (1 + ku * ku); e = (1 - av) * e + av * (d2G[di] * d2El[di]); }
          }
        }
        domEl[a * nZ + z] += e;
      }
      for (let a = 0; a < nS; a++) {
        const step = eta * m, base = a * nZ;
        for (let z = 0; z < nZ; z++) { const c = domCnt[base + z]; dLogG[base + z] = c > 0 ? step * (domEl[base + z] / c) : 0; }
      }
      effD.set(dLogG);
      const B = gt.gBuckets, Ks = gt.gK;
      for (let bi = 0; bi < B.length; bi++) {
        const b = B[bi], nb = b.length, K = Ks[bi];
        for (let z = 0; z < nZ; z++) {
          let any = false;
          for (let j = 0; j < nb; j++) if (dLogG[b[j] * nZ + z] !== 0) { any = true; break; }
          if (!any) continue;
          for (let i = 0; i < nb; i++) {
            const row = i * nb; let num = 0, den = 0;
            for (let j = 0; j < nb; j++) {
              const dv = dLogG[b[j] * nZ + z]; if (dv === 0) continue;
              const wK = K[row + j]; num += wK * dv; den += wK;
            }
            effD[b[i] * nZ + z] = den > 1 ? num / den : num;
          }
        }
      }
      for (let i = 0; i < logG.length; i++) {
        const dv = effD[i]; if (dv === 0) continue;
        logG[i] = clamp(logG[i] + dv, -3.2, 2.6); changed = true;
      }
    }
    // Valence-gated astrocyte relaxation toward neutral gate (logG -> 0): protects walls (Val≈0) and accelerates world-flip reset when Val crosses 0
    if (p.wAnchor > 0) {
      const anc = p.wAnchor, gc = p.gliaConsol > 0 ? p.gliaConsol : 0;
      for (let a = 0; a < nS; a++) {
        const xa = x[a]; if (xa <= 1e-4) continue;
        const ku = gc * Val[a], ea = Math.min(1, (gc > 0 ? anc / (1 + ku * ku) : anc) * xa);
        const base = a * nZ;
        for (let z = 0; z < nZ; z++) { const v = logG[base + z]; if (v !== 0) { logG[base + z] = v * (1 - ea); changed = true; } }
      }
    }
    // Optional slow Glia->Neuron structural compilation (pl.gliaCompile > 0): preserves w_eff = wStruct * exp(logG) while migrating proven gates into wStruct
    if (p.gliaCompile > 0) {
      const cmp = p.gliaCompile, gc = p.gliaConsol > 0 ? p.gliaConsol : 8, wS = this.wStruct, wMax = params.wMax;
      const synK = gt.synK, synA = gt.synA, synZ = gt.synZ;
      for (let i = 0; i < synK.length; i++) {
        const a = synA[i], z = synZ[i], lg = logG[a * nZ + z];
        if (Math.abs(lg) < 1e-5) continue;
        const ku = gc * Val[a], con = 1 - 1 / (1 + ku * ku);
        if (con < 0.05) continue;
        const k = synK[i], step = Math.min(0.1, cmp * con);
        wS[k] = clamp(wS[k] * Math.exp(step * lg), 0.05, wMax);
      }
      for (let a = 0; a < nS; a++) {
        const ku = gc * Val[a], con = 1 - 1 / (1 + ku * ku);
        if (con < 0.05) continue;
        const step = Math.min(0.1, cmp * con), base = a * nZ;
        for (let z = 0; z < nZ; z++) logG[base + z] *= (1 - step);
      }
      changed = true;
    }
    if (changed) {
      const ws = this.ws, wS = this.wStruct, wMax = params.wMax, synK = gt.synK, synA = gt.synA, synZ = gt.synZ;
      for (let i = 0; i < synK.length; i++) {
        const k = synK[i];
        ws[k] = Math.min(wMax, wS[k] * Math.exp(logG[synA[i] * nZ + synZ[i]]));
      }
      if (p.preNorm > 0) {
        if (!this.npStart) this.buildNp();
        for (let i = 0; i < this.N; i++) if (this.npStart[i + 1] > this.npStart[i]) this.normPre(i);
      }
    }
  }
  gliaCriticStep(r, outcome) {
    const gl = this.glia, nS = gl.nS, Val = gl.Val, z = gl.z, x = gl.x, xp = gl.xPrev, p = this.p;
    let V = 0; for (let a = 0; a < nS; a++) V += Val[a] * x[a];
    const vfOn = p.rpeVFloor !== 0, vf = p.rpeVFloor > 0 ? 0 : p.rpeVFloor;
    if (vfOn && V < vf) V = vf;
    let delta = 0;
    if (p.rpeMode === 1) {
      if (r !== 0 || outcome) {
        delta = r - V; this.lastDelta = delta;
        if (params.plasticity && p.rpeLr > 0) {
          let xx = 0; for (let a = 0; a < nS; a++) xx += x[a] * x[a];
          const step = p.rpeLr * delta / (p.rpeEps + xx);
          for (let a = 0; a < nS; a++) Val[a] += step * x[a];
        }
      }
    } else {
      let rEff = r;
      if (p.rpeBase > 0) { rEff = r - gl.rBar; gl.rBar += p.rpeBase * (r - gl.rBar); }
      delta = rEff + p.rpeGamma * V - gl.Vprev;
      const gLam = p.rpeGamma * p.rpeLambda;
      let zz = 0; for (let a = 0; a < nS; a++) { z[a] = gLam * z[a] + xp[a]; zz += z[a] * z[a]; }
      if (params.plasticity && p.rpeLr > 0) {
        const step = p.rpeLr * delta / (p.rpeEps + zz);
        for (let a = 0; a < nS; a++) Val[a] += step * z[a];
      }
    }
    // Opt-in pl.gliaReset > 0: Surprise-triggered astrocyte ECM remodeling (MMP-9 / Noradrenaline analogue)
    // Accumulates sustained signed valence contradictions (Val[a] * delta < 0); activates only above biological threshold (0.35)
    // so normal stable worlds stay locked while real mid-life world flips locally dissolve contradicted color laminae!
    if (params.plasticity && p.gliaReset > 0 && gl.mmp) {
      const mmp = gl.mmp, mTmp = gl.mmpTmp, gR = p.gliaReset, mEff = gl.mmpEff, mLam = gl.mmpLam;
      for (let a = 0; a < nS; a++) mmp[a] *= 0.992;
      if (r !== 0 && delta !== 0) {
        for (let a = 0; a < nS; a++) {
          const xa = x[a] > xp[a] ? x[a] : xp[a];
          if (xa > 0.02 && Val[a] * delta < 0) {
            const contra = -Val[a] * delta * xa;
            mmp[a] = Math.min(1, mmp[a] + gR * contra * 2.5);
            if (!mEff && mmp[a] > 0.35) Val[a] *= Math.max(0, 1 - 0.30 * ((mmp[a] - 0.35) / 0.65) * xa);
          }
        }
      }
      if (p.gliaDiff > 0 && gl.edgeA.length > 0) {
        const eA = gl.edgeA, eB = gl.edgeB, dM = Math.min(0.45, p.gliaDiff) * 0.5;
        const cEp = gl.corr ? gl.corr.edgePair : null, cPg = gl.corr ? gl.corr.pGate : null;
        mTmp.set(mmp);
        for (let i = 0; i < eA.length; i++) {
          const g = cEp ? (cEp[i] >= 0 ? cPg[cEp[i]] : 0) : 1;
          if (g === 0) continue;
          const a = eA[i], b = eB[i], flux = dM * g * (mmp[b] - mmp[a]);
          mTmp[a] += flux; mTmp[b] -= flux;
        }
        for (let a = 0; a < nS; a++) mmp[a] = Math.min(1, Math.max(0, mTmp[a]));
      }
      // Run 41 opt-in pl.gliaResetGate > 0: Multi-bite laminar PNN digestion integrator (0% stable-world loss!)
      if (mEff && mLam) {
        const gateThr = p.gliaResetGate, grps = mLam.groups, lInt = mLam.int, lCool = mLam.cool;
        for (let a = 0; a < nS; a++) if (mEff[a] > 0) { mEff[a] *= 0.9965; if (mEff[a] < 0.01) mEff[a] = 0; }
        for (let gi = 0; gi < grps.length; gi++) {
          if (lCool[gi] > 0) lCool[gi]--;
          const grp = grps[gi], nG = grp.length;
          let over = 0;
          for (let i = 0; i < nG; i++) { const mv = mmp[grp[i]]; if (mv > 0.35) over += (mv - 0.35); }
          lInt[gi] = lInt[gi] * 0.9955 + (nG ? over / nG : 0) * 0.055;
          if (lCool[gi] === 0 && lInt[gi] >= gateThr) {
            lInt[gi] = 0; lCool[gi] = 450; mLam.opens++;
            const st = this.start, isP = this.isPlastic, ws = this.ws, w0 = this.w0;
            const dissolveGroup = (gTiles, keepW, keepV, effV) => {
              for (let i = 0; i < gTiles.length; i++) {
                const a = gTiles[i]; mEff[a] = Math.max(mEff[a], effV); Val[a] *= keepV; mmp[a] = 0;
                const cs = gl.sCells[a];
                for (let ci = 0; ci < cs.length; ci++) {
                  const pre = cs[ci];
                  for (let k = st[pre], e = st[pre + 1]; k < e; k++) if (isP[k]) { ws[k] = keepW * ws[k] + (1 - keepW) * w0[k]; this.elig[k] = 0; }
                }
              }
            };
            // 1) Local MMP-9 PNN dissolution in the directly contradicted lamina
            dissolveGroup(grp, 0.25, 0.0, 1.0);
            // 2) Locus Coeruleus Noradrenaline broadcast: also loosen any high-valence avoided lamina (|Val|>0.08, e.g. former poison!) while leaving Val≈0 wall laminae 100% locked!
            for (let gj = 0; gj < grps.length; gj++) {
              if (gj === gi) continue;
              const oGrp = grps[gj]; let sAbs = 0;
              for (let i = 0; i < oGrp.length; i++) sAbs += Math.abs(Val[oGrp[i]]);
              if (oGrp.length && (sAbs / oGrp.length) > 0.08) { lCool[gj] = 450; lInt[gj] = 0; dissolveGroup(oGrp, 0.40, 0.15, 0.85); }
            }
          }
        }
      }
    }
    // Fick's-law lateral gap-junction diffusion of astrocyte valence pheromone Val[a] (exact conservation!)
    if (params.plasticity && p.gliaDiff > 0 && gl.edgeA.length > 0) {
      const eA = gl.edgeA, eB = gl.edgeB, dV = Math.min(0.45, p.gliaDiff) * 0.5, tmp = gl.ValTmp;
      const cEp = gl.corr ? gl.corr.edgePair : null, cPg = gl.corr ? gl.corr.pGate : null;
      const gs = p.gliaSharp > 0 ? p.gliaSharp : 0;
      tmp.set(Val);
      for (let i = 0; i < eA.length; i++) {
        let g = cEp ? (cEp[i] >= 0 ? cPg[cEp[i]] : 0) : 1;
        if (g === 0) continue;
        const a = eA[i], b = eB[i];
        if (gs > 0) { const vm = Math.max(Math.abs(Val[a]), Math.abs(Val[b])), kv = gs * vm; g /= (1 + kv * kv); }
        const flux = dV * g * (Val[b] - Val[a]);
        tmp[a] += flux; tmp[b] -= flux;
      }
      Val.set(tmp);
    }
    // Physarum conserved metabolic flow E[T] across postsynaptic motor territories
    if (params.plasticity && p.gliaFlow > 0 && gl.nT > 1) {
      const nT = gl.nT, uT = gl.uT, E = gl.E, actT = gl.actT, fGate = p.gliaCorr > 0 ? gl.meanGate : 1;
      let meanA = 0; for (let t = 0; t < nT; t++) meanA += actT[t]; meanA /= nT;
      for (let t = 0; t < nT; t++) uT[t] = 0.9995 * uT[t] + 20 * p.gliaFlow * fGate * delta * (actT[t] - meanA);
      let sumE = 0;
      for (let t = 0; t < nT; t++) { E[t] = clamp(1 + 0.45 * Math.tanh(uT[t]), 0.55, 1.45); sumE += E[t]; }
      const invMean = nT / sumE;
      for (let t = 0; t < nT; t++) E[t] *= invMean;
    }
    for (let a = 0; a < nS; a++) xp[a] = x[a];
    let V2 = 0; for (let a = 0; a < nS; a++) V2 += Val[a] * x[a];
    if (vfOn && V2 < vf) V2 = vf;
    if (p.rpeMode !== 1 && p.rpeNorm > 0) { gl.dVar += p.rpeNorm * (delta * delta - gl.dVar); delta = delta / Math.sqrt(Math.max(1e-4, gl.dVar)); }
    gl.Vprev = V2; this.value = V2; this.delta = delta; if (p.rpeMode !== 1) this.lastDelta = delta; this.reward = r;
    return delta;
  }
  // v20 (round 21) critic: value V = sum u_i x_i over the state cells (see PL_DEFAULTS rpe*), TD error -> dopamine
  initCritic() {
    const N = this.N, g = this.g, h0 = g.nIn, h1 = g.nIn + g.nHid, src = this.p.rpeSrc, S = [];
    if (src === 1 && g.mix) { for (let i = h0; i < h1; i++) if (g.mix[i]) S.push(i); }
    if (!S.length && src !== 2) { const pre = new Uint8Array(N); for (const k of this.plastic) if (this.w0[k] > 0) pre[this.pres[k]] = 1; for (let i = 0; i < N; i++) if (pre[i]) S.push(i); }
    if (!S.length) for (let i = h0; i < h1; i++) S.push(i);
    this.crit = { S: Int32Array.from(S), u: new Float32Array(S.length), z: new Float32Array(S.length), xPrev: new Float32Array(S.length), Vprev: 0, rBar: 0, dVar: 1 };
    if (this.p.wConsol > 0 || this.p.oppD2 > 0 || this.p.oppGo > 0) {
      const uMap = new Int32Array(N).fill(-1);
      for (let q = 0; q < S.length; q++) uMap[S[q]] = q;
      this.crit.uMap = uMap;
    }
    if (this.p.critShare > 0) {
      const nIn = g.nIn, spec = currentEnv().spec, IN = spec && spec.inputs ? spec.inputs : null;
      const cellGrp = new Int32Array(N).fill(-1), bestW = new Float32Array(N), gMap = new Map();
      if (IN && IN.length === nIn) {
        for (let k = 0; k < this.posts.length; k++) {
          const a = this.pres[k], b = this.posts[k];
          if (a < nIn && b >= nIn && this.w0[k] > bestW[b]) {
            bestW[b] = this.w0[k];
            const gn = IN[a].group || 'in';
            let id = gMap.get(gn); if (id == null) { id = gMap.size; gMap.set(gn, id); }
            cellGrp[b] = id;
          }
        }
      }
      const grps = Array.from({ length: gMap.size }, () => []);
      for (let q = 0; q < S.length; q++) { const id = cellGrp[S[q]]; if (id >= 0) grps[id].push(q); }
      this.crit.grp = grps.filter(a => a.length > 1).map(a => Int32Array.from(a));
      this.crit.uOld = new Float32Array(S.length);
    }
    this.value = 0; this.delta = 0; this.lastDelta = 0; this.reward = 0;
  }
  // opt-in pl.topoShare / pl.topoConv (0 = off, bit-identical):
  //   topoShare > 0: groups plastic reward synapses by (generic spec input group of pre, post column), kernel on topo[pre1] - topo[pre2].
  //   topoConv  > 0: convolution-style relative-offset transfer; groups by (spec input group, spec output group, Go/NoGo sign),
  //                  kernel on |topo[pre1] - topo[post1]| - |topo[pre2] - topo[post2]| (translation- & mirror-equivariant).
  initTopoShare() {
    const g = this.g, N = this.N, nIn = g.nIn, o0 = nIn + g.nHid, spec = currentEnv().spec, IN = spec && spec.inputs ? spec.inputs : null, OUT = spec && spec.outputs ? spec.outputs : null;
    const grpId = new Int32Array(N).fill(-1), gMap = new Map();
    if (IN && IN.length === nIn) {
      const bestW = new Float32Array(N);
      for (let k = 0; k < this.posts.length; k++) {
        const a = this.pres[k], b = this.posts[k];
        if (a < nIn && b >= nIn && this.w0[k] > bestW[b]) {
          bestW[b] = this.w0[k];
          const gn = IN[a].group || 'in';
          let id = gMap.get(gn); if (id == null) { id = gMap.size; gMap.set(gn, id); }
          grpId[b] = id;
        }
      }
    }
    const topo = new Float32Array(N);
    for (let i = 0; i < N; i++) topo[i] = g.topo && !Number.isNaN(g.topo[i]) ? g.topo[i] : (g.pos && g.pos[i] ? g.pos[i][0] : 0);
    const pl = this.uni ? this.eList : this.plastic;
    const useConv = this.p.topoConv > 0, sigma = useConv ? this.p.topoConv : this.p.topoShare;
    const outGrpId = useConv ? new Int32Array(N).fill(-1) : null, pSign = useConv ? new Uint8Array(N) : null;
    if (useConv && OUT && OUT.length === g.nOut) {
      const ogMap = new Map(), bestO = new Float32Array(N);
      for (let k = 0; k < this.posts.length; k++) {
        const a = this.pres[k], b = this.posts[k];
        if (b >= o0 && a >= nIn && a < o0) {
          const aw = Math.abs(this.w0[k]);
          if (aw > bestO[a]) {
            bestO[a] = aw;
            const ogn = OUT[b - o0].group || 'out';
            let oid = ogMap.get(ogn); if (oid == null) { oid = ogMap.size; ogMap.set(ogn, oid); }
            outGrpId[a] = oid; pSign[a] = this.w0[k] < 0 ? 1 : 0;
          }
        }
      }
    }
    const buckets = new Map();
    for (let q = 0; q < pl.length; q++) {
      const k = pl[q], a = this.pres[k], b = this.posts[k], gid = grpId[a];
      if (gid < 0 || !(this.w0[k] > 0)) continue;
      let key;
      if (useConv) { const oid = outGrpId[b]; if (oid < 0) continue; key = (gid * 1024 + oid * 2 + pSign[b]); }
      else key = gid * 65536 + b;
      let arr = buckets.get(key); if (!arr) { arr = []; buckets.set(key, arr); }
      arr.push(q);
    }
    const list = [], kernels = [], invS2 = 1 / (sigma * sigma);
    for (const arr of buckets.values()) if (arr.length > 1) {
      const b = Int32Array.from(arr), nb = b.length, K = new Float32Array(nb * nb), feat = new Float32Array(nb);
      for (let i = 0; i < nb; i++) {
        const e = pl[b[i]];
        feat[i] = useConv ? Math.abs(topo[this.pres[e]] - topo[this.posts[e]]) : topo[this.pres[e]];
      }
      for (let i = 0; i < nb; i++) {
        const f2 = feat[i];
        for (let j = 0; j < nb; j++) { const dt = feat[j] - f2; K[i * nb + j] = Math.exp(-dt * dt * invS2); }
      }
      list.push(b); kernels.push(K);
    }
    this.tsBuckets = list; this.tsK = kernels; this.tsDw = new Float32Array(pl.length); this.tsEff = new Float32Array(pl.length);
    let maxB = 0; for (let i = 0; i < list.length; i++) if (list[i].length > maxB) maxB = list[i].length;
    this.tsAct = new Int32Array(maxB); this.tsActV = new Float32Array(maxB);
  }
  // opt-in pl.oppD2 / pl.oppGo (0 = off, bit-identical): output-group-centered zero-sum motor-efference aversive opponent plasticity.
  // For plastic receivers projecting to output m in a multi-output spec.outputs[m].group:
  //   - inhibitory NoGo (w0 < 0, oppD2 > 0): gain = -oppD2 (punishment strengthens NoGo brake on executed excess action)
  //   - excitatory Go   (w0 > 0, oppGo > 0): gain = +oppGo (punishment weakens executed Go and strengthens escape Go in the same group!)
  initOppD2() {
    const g = this.g, N = this.N, o0 = g.nIn + g.nHid, nO = g.nOut, pl = this.plastic;
    const spec = currentEnv().spec, OUT = spec && spec.outputs ? spec.outputs : null;
    const useGeo = !(this.p.oppD2 > 0 || this.p.oppGo > 0) && this.p.antiCorr > 0;
    const oGrp = new Int32Array(nO);
    let nGrp;
    if (useGeo) {
      // General motor groups: bilateral mirrors (x, -x, same y) form a pair; a midline output is a singleton.
      // Does not read spec.outputs.group (that path stays bit-identical for designed oppD2).
      const used = new Uint8Array(nO); let id = 0;
      for (let m = 0; m < nO; m++) {
        if (used[m]) continue;
        const pos = OUT && OUT[m] && OUT[m].pos ? OUT[m].pos : null;
        let partner = -1;
        if (pos && Math.abs(pos[0]) > 0.05) {
          for (let j = m + 1; j < nO; j++) if (!used[j] && OUT[j] && OUT[j].pos) {
            const q = OUT[j].pos;
            if (Math.abs(q[1] - pos[1]) < 0.2 && Math.abs(q[0] + pos[0]) < 0.2) { partner = j; break; }
          }
        }
        oGrp[m] = id; used[m] = 1;
        if (partner >= 0) { oGrp[partner] = id; used[partner] = 1; }
        id++;
      }
      nGrp = id;
    } else {
      const gMap = new Map();
      for (let m = 0; m < nO; m++) {
        const gn = OUT && OUT[m] && OUT[m].group ? OUT[m].group : 'out';
        let id = gMap.get(gn); if (id == null) { id = gMap.size; gMap.set(gn, id); }
        oGrp[m] = id;
      }
      nGrp = gMap.size;
    }
    const gMem = Array.from({ length: nGrp }, () => []);
    for (let m = 0; m < nO; m++) gMem[oGrp[m]].push(m);
    const d2Out = new Int32Array(N).fill(-1), d2Gain = new Float32Array(N), bestW = new Float32Array(N);
    const gNeg = this.p.oppD2 > 0 ? -this.p.oppD2 : (this.p.antiCorr > 0 ? -this.p.antiCorr : 0), gPos = this.p.oppGo > 0 ? this.p.oppGo : 0;
    for (let k = 0; k < this.posts.length; k++) {
      const a = this.pres[k], b = this.posts[k];
      if (b < o0) continue;
      const w = this.w0[k], aw = Math.abs(w);
      if (aw <= bestW[a]) continue;
      if (w < 0 && gNeg !== 0) { bestW[a] = aw; d2Out[a] = b - o0; d2Gain[a] = gNeg; }
      else if (w > 0 && gPos !== 0) { bestW[a] = aw; d2Out[a] = b - o0; d2Gain[a] = gPos; }
    }
    const qToI = new Int32Array(pl.length).fill(-1), preA = [], mA = [], gainA = [];
    for (let q = 0; q < pl.length; q++) {
      const k = pl[q], po = this.posts[k], mOut = d2Out[po];
      if (mOut >= 0 && gMem[oGrp[mOut]].length >= 2) { qToI[q] = preA.length; preA.push(this.pres[k]); mA.push(mOut); gainA.push(d2Gain[po]); }
    }
    if (!preA.length) return;
    this.d2 = {
      qToI, pre: Int32Array.from(preA), mOut: Int16Array.from(mA), gain: Float32Array.from(gainA), oGrp,
      gMem: gMem.map(a => Int16Array.from(a)), gMean: new Float32Array(gMem.length),
      elig: new Float32Array(preA.length), dEl: Math.exp(-1 / Math.max(1, this.p.tauElig)),
    };
  }
  d2Step() {
    const d2 = this.d2, o0 = this.g.nIn + this.g.nHid, sp = this.spiked;
    const gMem = d2.gMem, gMean = d2.gMean, oGrp = d2.oGrp;
    for (let gi = 0; gi < gMem.length; gi++) {
      const mem = gMem[gi]; if (mem.length < 2) continue;
      let s = 0; for (let j = 0; j < mem.length; j++) s += sp[o0 + mem[j]];
      gMean[gi] = s / mem.length;
    }
    const el = d2.elig, dEl = d2.dEl, pre = d2.pre, mOut = d2.mOut, xP = this.xPre, gP = this.fastE ? this.pG : 1;
    for (let i = 0; i < el.length; i++) {
      const m = mOut[i], cm = sp[o0 + m] - gMean[oGrp[m]];
      el[i] = el[i] * dEl + cm * xP[pre[i]] * gP;
    }
  }

  // opt-in pl.actElig (0 = off, bit-identical): EFFERENCE-TAGGED ELIGIBILITY. Short general rule:
  //   motor groups = outputs whose body positions are bilateral mirrors (x, -x, same y); singleton outputs are left alone.
  //   A plastic synapse pre->j whose receiver j projects (strongest birth weight) onto output m of such a group gets a tag trace
  //     tag <- tag * exp(-1/tau) + s_j * (spike_m - mean spike of m's group) * xPre[pre]
  //   with s_j = +1 if j excites m (Go), -1 if it inhibits m (NoGo). The executed action's contrast is the efference copy, so a
  //   pre that was active before a turn earns opposite-signed credit on the two sides (and on Go vs NoGo of the same wheel).
  //   Credit used by the global RPE: e <- (1 - a) e + a * actGain * tag, a = min(1, actElig).
  //   actTau (reference substeps, 0 = tauElig) sets the tag trace length; actShuf > 0 = control: the efference contrast is multiplied
  //   by a random sign redrawn every actShufBlk substeps (default 160 = 40 ticks), decoupling the tag from the executed action;
  //   actNoDiff > 0: tagged synapses skip glia dw diffusion.
  initActElig() {
    const g = this.g, N = this.N, o0 = g.nIn + g.nHid, nO = g.nOut, pl = this.plastic;
    const spec = currentEnv().spec, OUT = spec && spec.outputs ? spec.outputs : null;
    const oGrp = new Int32Array(nO), used = new Uint8Array(nO); let id = 0;
    for (let m = 0; m < nO; m++) {
      if (used[m]) continue;
      const pos = OUT && OUT[m] && OUT[m].pos ? OUT[m].pos : null; let partner = -1;
      if (pos && Math.abs(pos[0]) > 0.05) for (let j = m + 1; j < nO; j++) if (!used[j] && OUT[j] && OUT[j].pos) { const q = OUT[j].pos; if (Math.abs(q[1] - pos[1]) < 0.2 && Math.abs(q[0] + pos[0]) < 0.2) { partner = j; break; } }
      oGrp[m] = id; used[m] = 1; if (partner >= 0) { oGrp[partner] = id; used[partner] = 1; } id++;
    }
    const gMem = Array.from({ length: id }, () => []); for (let m = 0; m < nO; m++) gMem[oGrp[m]].push(m);
    const tOut = new Int32Array(N).fill(-1), tSg = new Int8Array(N), best = new Float32Array(N);
    for (let k = 0; k < this.posts.length; k++) { const a = this.pres[k], b = this.posts[k]; if (b < o0 || a >= o0) continue;
      const w = this.w0[k], aw = Math.abs(w); if (aw > best[a]) { best[a] = aw; tOut[a] = b - o0; tSg[a] = w > 0 ? 1 : -1; } }
    const qToI = new Int32Array(pl.length).fill(-1), preA = [], mA = [], sA = [], postA = [];
    for (let q = 0; q < pl.length; q++) { const k = pl[q], j = this.posts[k], m = tOut[j];
      if (m >= 0 && (gMem[oGrp[m]].length >= 2 || this.p.actSelfMean > 0)) { qToI[q] = preA.length; preA.push(this.pres[k]); mA.push(m); sA.push(tSg[j]); postA.push(j); } }
    if (!preA.length) return;
    const p = this.p, tau = p.actTau > 0 ? p.actTau / (this.dtF || 1) : (p.tagView === 1 ? 2 * p.tauElig : p.tauElig), sd = (p.actShuf > 0 ? (p.actShuf * 2654435761) >>> 0 : 1) || 1;
    let st = sd;
    let lat = null;
    if (p.tagView > 0) {
      // Pure body-axis lateral alignment (no game concepts): lat[i] = -sign(x_pre)*sign(x_motor)*sg[i]
      const IN = spec && spec.inputs ? spec.inputs : null, nIn = g.nIn, W = g.W;
      const xCell = new Float32Array(N);
      for (let c = 0; c < N; c++) {
        if (c < nIn && IN && IN[c] && IN[c].pos) xCell[c] = IN[c].pos[0];
        else if (W && IN) {
          let sw = 0, sx = 0;
          for (let a = 0; a < nIn; a++) { const w = Math.abs(W[a * N + c]); if (w > 0 && IN[a] && IN[a].pos) { sw += w; sx += w * IN[a].pos[0]; } }
          xCell[c] = sw > 0 ? sx / sw : (g.pos && g.pos[c] ? g.pos[c][0] : 0);
        } else if (g.pos && g.pos[c]) xCell[c] = g.pos[c][0];
      }
      lat = new Int8Array(preA.length);
      for (let i = 0; i < preA.length; i++) {
        const xp = xCell[preA[i]], xm = (OUT && OUT[mA[i]] && OUT[mA[i]].pos) ? OUT[mA[i]].pos[0] : 0;
        if (Math.abs(xp) > 0.05 && Math.abs(xm) > 0.05) lat[i] = -(xp > 0 ? 1 : -1) * (xm > 0 ? 1 : -1) * sA[i];
      }
    }
    this.ae = { qToI, post: Int32Array.from(postA), pre: Int32Array.from(preA), mOut: Int16Array.from(mA), sg: Int8Array.from(sA), lat, oGrp, gMem: gMem.map(a => Int16Array.from(a)), gMean: new Float32Array(id),
      cen: p.actCenter > 0 ? { xb: new Float32Array(N), d: Math.exp(-1 / Math.max(1, p.actCenter * ((params && params.substeps) || 4) / (this.dtF || 1))) } : null,
      tr: new Float32Array(preA.length), d: Math.exp(-1 / Math.max(1, tau)), a: Math.min(1, p.actElig), k: p.actGain > 0 ? p.actGain : 1,
      shuf: p.actShuf > 0, blk: p.actShufBlk > 0 ? p.actShufBlk : 160, t: 0, flip: 1, noDiff: p.actNoDiff > 0,
      rng: () => { st = (st + 0x6D2B79F5) | 0; let t = Math.imul(st ^ (st >>> 15), 1 | st); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } };
    if (p.tagInnateNeg > 0) {   // Part 15: birth steering contrast per sender (birth weights only)
      const nA = preA.length, nO2 = g.nOut, w0 = this.w0, ow = new Float64Array(N * nO2), kOf = new Int32Array(nA);
      for (let q = 0; q < pl.length; q++) if (qToI[q] >= 0) kOf[qToI[q]] = pl[q];
      for (let k = 0; k < this.posts.length; k++) { const b2 = this.posts[k]; if (b2 >= o0 && b2 < o0 + nO2) ow[this.pres[k] * nO2 + (b2 - o0)] += w0[k]; }
      const cs = new Map();
      for (let i = 0; i < nA; i++) { const mem = gMem[oGrp[mA[i]]], j = postA[i]; let rc = 0; for (let x = 0; x < mem.length; x++) rc += (x - (mem.length - 1) / 2) * ow[j * nO2 + mem[x]]; cs.set(preA[i], (cs.get(preA[i]) || 0) + w0[kOf[i]] * rc); }
      const av = Array.from(cs.values(), Math.abs).sort((x, y) => x - y), med = av.length ? av[av.length >> 1] : 0, thr = p.tagInnateNeg * med, inn = new Uint8Array(nA); let nIn2 = 0;
      for (let i = 0; i < nA; i++) if (Math.abs(cs.get(preA[i])) >= thr) { inn[i] = 1; nIn2++; }
      this.ae.innate = inn; this.ae.nInnate = nIn2; this.ae.bc = cs;
    }
  }
  aeStep() {
    const ae = this.ae, o0 = this.g.nIn + this.g.nHid, sp = this.spiked, gMem = ae.gMem, gMean = ae.gMean, oGrp = ae.oGrp;
    for (let gi = 0; gi < gMem.length; gi++) { const mem = gMem[gi]; if (mem.length < 2) continue; let s = 0; for (let j = 0; j < mem.length; j++) s += sp[o0 + mem[j]]; gMean[gi] = s / mem.length; }
    if (ae.shuf && ++ae.t >= ae.blk) { ae.t = 0; ae.flip = ae.rng() < 0.5 ? -1 : 1; }
    const tr = ae.tr, d = ae.d, pre = ae.pre, mOut = ae.mOut, sg = ae.sg, xP = this.xPre, gP = this.fastE ? this.pG : 1, fl = ae.flip, cen = ae.cen;
    let rg = null; if (this.p.actRpeGate > 0) { const N = this.N; if (!ae.rg) { ae.rg = new Float32Array(N).fill(1); ae.mx = new Float64Array(N); ae.mxd = new Float64Array(N); ae.md = 0;
        ae.rd = Math.exp(-1 / ((this.p.actRpeTau > 0 ? this.p.actRpeTau : 1000) * ((params && params.substeps) || 4))); ae.rk = +this.p.actRpeGate; }
      rg = ae.rg; const dd = ae.rd, a = 1 - dd, dl = Math.abs(this.delta || 0), mx = ae.mx, mxd = ae.mxd, k = ae.rk; ae.md = ae.md * dd + a * dl; const md = ae.md;
      for (let i = 0; i < N; i++) { const x = xP[i] * gP; mx[i] = mx[i] * dd + a * x; mxd[i] = mxd[i] * dd + a * x * dl; const den = mx[i] * md; const lift = den > 1e-12 ? mxd[i] / den : 1; rg[i] = 1 / (1 + k * (lift > 1 ? lift - 1 : 0)); } }
    let dvC = null; if (this.p.actSelfMean > 0) { if (!ae.sm) { const nO = this.g.nOut; ae.sm = new Float32Array(nO); ae.smC = new Float32Array(nO); ae.smD = Math.exp(-1 / this.p.actSelfMean); }
      dvC = ae.smC; const sm = ae.sm, dd = ae.smD; for (let m = 0; m < sm.length; m++) { const x = sp[o0 + m]; dvC[m] = x - sm[m]; sm[m] = sm[m] * dd + (1 - dd) * x; } }
    else if (this.p.actDev > 0) { if (!ae.dv) { const nO = this.g.nOut; ae.dv = new Float32Array(nO); ae.dvC = new Float32Array(nO); ae.dvOn = new Uint8Array(nO); for (let i = 0; i < mOut.length; i++) ae.dvOn[mOut[i]] = 1; ae.dd = Math.exp(-1 / this.p.actDev); }
      dvC = ae.dvC; const dv = ae.dv, dd = ae.dd; for (let m = 0; m < dv.length; m++) { if (!ae.dvOn[m]) continue; const raw = sp[o0 + m] - gMean[oGrp[m]]; dvC[m] = raw - dv[m]; dv[m] = dv[m] * dd + (1 - dd) * raw; } }
    if (this.p.actRecvCenter > 0) { const N = this.N, post = ae.post;
      if (!ae.rc) { ae.rv = new Float64Array(N); ae.rs = new Float64Array(N); ae.rc = new Int32Array(N); for (let i = 0; i < post.length; i++) ae.rc[post[i]]++; }
      const v = ae.rv, rs = ae.rs, rc = ae.rc;
      if (cen) { const xb = cen.xb, dc = cen.d; for (let i = 0; i < N; i++) { xb[i] = xb[i] * dc + xP[i] * gP * (1 - dc); v[i] = xP[i] * gP - xb[i]; } } else for (let i = 0; i < N; i++) v[i] = xP[i] * gP;
      rs.fill(0); for (let i = 0; i < pre.length; i++) rs[post[i]] += v[pre[i]];
      for (let i = 0; i < tr.length; i++) { const m = mOut[i], c = dvC ? dvC[m] : sp[o0 + m] - gMean[oGrp[m]], j = post[i];
        tr[i] = c === 0 ? tr[i] * d : tr[i] * d + fl * sg[i] * c * (v[pre[i]] - rs[j] / rc[j]); }
      return; }
    if (cen) { const xb = cen.xb, dc = cen.d, N = xb.length, tv = this.p.tagView || 0;
      if (tv === 1) {
        for (let i = 0; i < N; i++) { const raw = xP[i] * gP, u = raw > 0 ? raw / (raw + 0.25) : 0; xb[i] = xb[i] * dc + u * (1 - dc); }
        for (let i = 0; i < tr.length; i++) { const m = mOut[i], c = dvC ? dvC[m] : sp[o0 + m] - gMean[oGrp[m]], raw = xP[pre[i]] * gP, u = raw > 0 ? raw / (raw + 0.25) : 0; tr[i] = c === 0 ? tr[i] * d : tr[i] * d + fl * sg[i] * c * (rg ? rg[pre[i]] : 1) * (u - xb[pre[i]]); }
        return;
      }
      if (tv === 2 || tv === 3) {
        // v2/v3: midline cells (lat===0) keep full centered (x - xb); lateralized cells (lat!==0) integrate turn only while active above baseline max(0, x - xb) ("while in view"). v3 is symmetric (no m0<0 failed-dodge filter).
        const lat = ae.lat;
        for (let i = 0; i < N; i++) xb[i] = xb[i] * dc + xP[i] * gP * (1 - dc);
        for (let i = 0; i < tr.length; i++) {
          const m = mOut[i], c = dvC ? dvC[m] : sp[o0 + m] - gMean[oGrp[m]];
          let dx = xP[pre[i]] * gP - xb[pre[i]];
          if (lat && lat[i] !== 0 && dx <= 0) dx = 0;
          tr[i] = (c === 0 || dx === 0) ? tr[i] * d : tr[i] * d + fl * sg[i] * c * (rg ? rg[pre[i]] : 1) * dx;
        }
        return;
      }
      if (this.p.actNoiseTag > 0 && this.anVal) {
        // Fix B (LMAN -> Area X): tag pure motor exploration noise perturbation (anVal - groupMean(anVal)) instead of raw executed spikes.
        const v = this.anVal, nG = gMem.length, sc = (+this.p.actNoiseTag) * 0.35 / Math.max(0.05, this.p.actNoise || 0.2);
        if (!ae.vMean) ae.vMean = new Float32Array(nG);
        const vM = ae.vMean;
        for (let gi = 0; gi < nG; gi++) { const mem = gMem[gi]; if (mem.length < 2) continue; let s = 0; for (let j = 0; j < mem.length; j++) s += v[mem[j]]; vM[gi] = s / mem.length; }
        for (let i = 0; i < N; i++) xb[i] = xb[i] * dc + xP[i] * gP * (1 - dc);
        for (let i = 0; i < tr.length; i++) {
          const m = mOut[i], c = (v[m] - vM[oGrp[m]]) * sc;
          tr[i] = c === 0 ? tr[i] * d : tr[i] * d + fl * sg[i] * c * (rg ? rg[pre[i]] : 1) * (xP[pre[i]] * gP - xb[pre[i]]);
        }
        return;
      }
      if (this.p.actBaseTau > 0) {
        // Fix A (scale-invariant REINFORCE policy-residual): per-sender weighted conditional motor mean E[c_m | pre] = S / W
        // with per-active-substep decay dB (invariant to cell firing rate & sparsity) and Laplace warmup shrinkage n/(n+n0).
        // When actBaseNeg === 1: ae.tr keeps raw c_m (m>=0), ae.trN keeps (c_m - cb) with Laplace-shrunk cb (m<0).
        // When actBaseNeg === 2: same as 1 with fast warmup cbN0=40.
        // When actBaseNeg === 3: unbiased confidence-gated residual on m<0: ct = (n/(n+200)) * (cRaw - sp/w) (decaying n).
        // When actBaseNeg === 4: unbiased confidence-gated residual on m<0 with non-decaying sample count (n0=40) + slow tau=150 mean sp/w.
        // When actBaseNeg === 5: same non-decaying sample count with n0=200 + slow tau=150 mean sp/w (pre-registered single config).
        const nO = this.g.nOut, negOnly = this.p.actBaseNeg > 0, confGate = this.p.actBaseNeg >= 3, noDecayN = this.p.actBaseNeg >= 4;
        if (!ae.cbSP) {
          const tauSub = Math.max(4, this.p.actBaseTau * ((params && params.substeps) || 4) / (this.dtF || 1));
          ae.cbSP = new Float32Array(N * nO); ae.cbSM = new Float32Array(N * nO);
          ae.cbWP = new Float32Array(N);      ae.cbWM = new Float32Array(N);
          ae.cbNP = new Float32Array(N);      ae.cbNM = new Float32Array(N);
          ae.cbD  = Math.exp(-1 / tauSub);
          ae.cbN0 = (this.p.actBaseNeg === 2 || this.p.actBaseNeg === 4) ? Math.min(40, 0.1 * tauSub) : Math.min(200, 0.5 * tauSub);
          ae.cCur = new Float32Array(nO);     ae.cbUp = new Uint8Array(N);
          if (negOnly) ae.trN = new Float32Array(tr.length);
        }
        const spP = ae.cbSP, spM = ae.cbSM, wP = ae.cbWP, wM = ae.cbWM, nP = ae.cbNP, nM = ae.cbNM;
        const dB = ae.cbD, n0 = ae.cbN0, cCur = ae.cCur, cbUp = ae.cbUp, trN = ae.trN;
        for (let m = 0; m < nO; m++) cCur[m] = dvC ? dvC[m] : sp[o0 + m] - gMean[oGrp[m]];
        for (let i = 0; i < N; i++) xb[i] = xb[i] * dc + xP[i] * gP * (1 - dc);
        // 1) Accumulate eligibility BEFORE updating baseline
        for (let i = 0; i < tr.length; i++) {
          const pr = pre[i], m = mOut[i], dx = xP[pr] * gP - xb[pr];
          if (dx === 0) { tr[i] *= d; if (trN) trN[i] *= d; continue; }
          const idx = pr * nO + m, cRaw = cCur[m], rf = rg ? rg[pr] : 1;
          let ct;
          if (confGate) {
            if (dx > 0) { const w = wP[pr]; ct = w > 1e-9 ? (nP[pr] / (nP[pr] + n0)) * (cRaw - spP[idx] / w) : 0; }
            else        { const w = wM[pr]; ct = w > 1e-9 ? (nM[pr] / (nM[pr] + n0)) * (cRaw - spM[idx] / w) : 0; }
          } else {
            let cb = 0;
            if (dx > 0) { const w = wP[pr]; if (w > 1e-9) cb = (spP[idx] / w) * (nP[pr] / (nP[pr] + n0)); }
            else        { const w = wM[pr]; if (w > 1e-9) cb = (spM[idx] / w) * (nM[pr] / (nM[pr] + n0)); }
            ct = cRaw - cb;
          }
          if (trN) {
            tr[i]  = cRaw === 0 ? tr[i] * d : tr[i] * d + fl * sg[i] * cRaw * rf * dx;
            trN[i] = ct === 0   ? trN[i] * d : trN[i] * d + fl * sg[i] * ct * rf * dx;
          } else {
            tr[i] = ct === 0 ? tr[i] * d : tr[i] * d + fl * sg[i] * ct * rf * dx;
          }
        }
        // 2) Update per-sender exact weighted conditional baseline once per unique active sender on this substep
        cbUp.fill(0);
        for (let i = 0; i < tr.length; i++) {
          const pr = pre[i]; if (cbUp[pr]) continue; cbUp[pr] = 1;
          const dx = xP[pr] * gP - xb[pr]; if (dx === 0) continue;
          const adx = dx > 0 ? dx : -dx, o = pr * nO;
          if (dx > 0) {
            wP[pr] = wP[pr] * dB + adx; nP[pr] = noDecayN ? (nP[pr] + 1) : (nP[pr] * dB + 1);
            for (let m = 0; m < nO; m++) spP[o + m] = spP[o + m] * dB + adx * cCur[m];
          } else {
            wM[pr] = wM[pr] * dB + adx; nM[pr] = noDecayN ? (nM[pr] + 1) : (nM[pr] * dB + 1);
            for (let m = 0; m < nO; m++) spM[o + m] = spM[o + m] * dB + adx * cCur[m];
          }
        }
        return;
      }
      for (let i = 0; i < N; i++) xb[i] = xb[i] * dc + xP[i] * gP * (1 - dc);   // slow running mean of each cell's own pre trace (actCenter, ticks)
      if (this.p.tagExec > 0) { if (!ae.trX) ae.trX = new Float32Array(tr.length); const trX = ae.trX;
        for (let i = 0; i < tr.length; i++) { const m = mOut[i], c = dvC ? dvC[m] : sp[o0 + m] - gMean[oGrp[m]]; if (c === 0) { trX[i] *= d; continue; } const q = fl * sg[i] * c; trX[i] = trX[i] * d + (q > 0 ? q * (rg ? rg[pre[i]] : 1) * (xP[pre[i]] * gP - xb[pre[i]]) : 0); } }
      for (let i = 0; i < tr.length; i++) { const m = mOut[i], c = dvC ? dvC[m] : sp[o0 + m] - gMean[oGrp[m]]; tr[i] = c === 0 ? tr[i] * d : tr[i] * d + fl * sg[i] * c * (rg ? rg[pre[i]] : 1) * (xP[pre[i]] * gP - xb[pre[i]]); }
      return; }
    for (let i = 0; i < tr.length; i++) { const m = mOut[i], c = dvC ? dvC[m] : sp[o0 + m] - gMean[oGrp[m]];
      tr[i] = c === 0 ? tr[i] * d : tr[i] * d + fl * sg[i] * c * (rg ? rg[pre[i]] : 1) * xP[pre[i]] * gP; }
  }

  // Phase 2 (opt-in, 0 = off, bit-identical): activity-dependent lateral inhibition among hidden cells.
  // Each hidden cell i receives -latInh * sum_j K(i,j) r_j, with K a Gaussian of g.pos (width latInhW, or 0.5 if unset)
  // or all-to-all if positions are missing. Replaces growth-time oppSurround as a general runtime WTA / surround motif.
  initLatInh() {
    const g = this.g, nIn = g.nIn, nHid = g.nHid, pos = g.pos, L = [];
    for (let i = nIn; i < nIn + nHid; i++) L.push(i);
    if (!L.length) return;
    this.liList = Int32Array.from(L);
    const n = L.length, W = this.p.latInhW > 0 ? this.p.latInhW : 0.5, inv2 = 1 / (2 * W * W);
    const starts = new Int32Array(n + 1), js = [], ks = [];
    for (let a = 0; a < n; a++) {
      starts[a] = js.length;
      const ia = L[a], pa = pos && pos[ia];
      for (let b = 0; b < n; b++) if (a !== b) {
        let K = 1;
        if (pa && pos[L[b]]) {
          const dx = pa[0] - pos[L[b]][0], dy = (pa[1] || 0) - (pos[L[b]][1] || 0);
          K = Math.exp(-(dx * dx + dy * dy) * inv2);
        }
        if (K >= 0.02) { js.push(L[b]); ks.push(K); }
      }
    }
    starts[n] = js.length;
    this.liStart = starts; this.liJ = Int32Array.from(js); this.liK = Float32Array.from(ks);
  }
  latInhStep(sp, mk) {
    const a = this.p.latInh; if (!(a > 0) || !this.liList) return;
    const L = this.liList, S = this.liStart, J = this.liJ, K = this.liK, syn = this.syn;
    for (let q = 0; q < L.length; q++) {
      let s = 0; for (let k = S[q], e = S[q + 1]; k < e; k++) s += K[k] * sp[J[k]];
      if (s) { syn[L[q]] -= a * s; if (mk) mk[L[q]] = 1; }
    }
  }
  // Phase 2 (opt-in, 0 = off, bit-identical): trophic competition. Plastic excitatory afferents of each postsynaptic
  // cell share a weight budget: more-used inputs (xPre) take a larger share, unused inputs shrink, total preserved.
  trophCompStep() {
    const eta = this.p.trophComp; if (!(eta > 0)) return;
    const inS = this.inStart, inE = this.inEdges, ws = this.ws, isP = this.isPlastic, w0 = this.w0, pres = this.pres;
    const xP = this.xPre, gP = this.fastE ? this.pG : 1, wMax = params.wMax, nIn = this.g.nIn, N = this.N;
    for (let j = nIn; j < N; j++) {
      let su = 0, n = 0, sw0 = 0;
      for (let q = inS[j], e = inS[j + 1]; q < e; q++) {
        const k = inE[q]; if (!isP[k] || !(w0[k] > 0)) continue;
        su += xP[pres[k]] * gP; n++; sw0 += ws[k];
      }
      if (n < 2 || sw0 <= 0) continue;
      const mu = su / n;
      let sw = 0;
      for (let q = inS[j], e = inS[j + 1]; q < e; q++) {
        const k = inE[q]; if (!isP[k] || !(w0[k] > 0)) continue;
        let w = ws[k] * (1 + eta * (xP[pres[k]] * gP - mu));
        if (w < 0) w = 0; if (w > wMax) w = wMax;
        ws[k] = w; sw += w;
      }
      if (sw > 0) { const s = sw0 / sw; for (let q = inS[j], e = inS[j + 1]; q < e; q++) { const k = inE[q]; if (isP[k] && w0[k] > 0) ws[k] *= s; } }
    }
  }
  // Phase 2 (opt-in, 0 = off, bit-identical): anticorrelation pairing. Hidden cells are grouped by the output they
  // project to most strongly; opposite-sign projectors are a discovered Go/NoGo pair. Same-sign cells of a muscle
  // laterally inhibit each other (WTA). On punishment, incoming weights to a Go (NoGo) cell that projects to an
  // over-used motor are depressed (potentiated). No use of designed channels or spec.outputs.group.
  initAntiCorr() {
    const g = this.g, o0 = g.nIn + g.nHid, nO = g.nOut, nIn = g.nIn, nHid = g.nHid;
    const start = this.start, posts = this.posts, ws = this.ws, cells = [], tgt = [], sgn = [];
    for (let i = nIn; i < nIn + nHid; i++) {
      let best = 0, mBest = -1, sBest = 0;
      for (let k = start[i], e = start[i + 1]; k < e; k++) {
        const j = posts[k]; if (j < o0 || j >= o0 + nO) continue;
        const a = Math.abs(ws[k]); if (a > best) { best = a; mBest = j - o0; sBest = ws[k] >= 0 ? 1 : -1; }
      }
      if (mBest >= 0 && best > 0) { cells.push(i); tgt.push(mBest); sgn.push(sBest); }
    }
    if (!cells.length) return;
    this.acCells = Int32Array.from(cells); this.acTgt = Int16Array.from(tgt); this.acSgn = Int8Array.from(sgn);
    this.acEl = new Float32Array(cells.length); this.acDEl = Math.exp(-1 / Math.max(1, this.p.tauElig || 60));
  }
  antiCorrStep(sp, mk) {
    const a = this.p.antiCorr; if (!(a > 0) || !this.acCells) return;
    const C = this.acCells, T = this.acTgt, S = this.acSgn, syn = this.syn, n = C.length, nO = this.g.nOut;
    const pos = new Float32Array(nO), neg = new Float32Array(nO);
    for (let q = 0; q < n; q++) if (sp[C[q]]) { if (S[q] > 0) pos[T[q]]++; else neg[T[q]]++; }
    for (let q = 0; q < n; q++) {
      const same = (S[q] > 0 ? pos[T[q]] : neg[T[q]]) - (sp[C[q]] ? 1 : 0);
      if (same) { syn[C[q]] -= a * same; if (mk) mk[C[q]] = 1; }
    }
  }
  antiCorrElig() {
    if (!this.acCells) return;
    const C = this.acCells, T = this.acTgt, el = this.acEl, dEl = this.acDEl, o0 = this.g.nIn + this.g.nHid, nO = this.g.nOut, sp = this.spiked;
    let mean = 0; for (let m = 0; m < nO; m++) mean += sp[o0 + m]; mean /= nO || 1;
    const xP = this.xPre, gP = this.fastE ? this.pG : 1;
    // eligibility of each action cell: motor excess of its target x mean incoming pre-trace (cell-level, applied to all in-synapses later)
    const inS = this.inStart, inE = this.inEdges, isP = this.isPlastic, pres = this.pres;
    for (let q = 0; q < C.length; q++) {
      const eM = sp[o0 + T[q]] - mean;
      const i = C[q];
      let x = 0, n = 0;
      for (let r = inS[i], e = inS[i + 1]; r < e; r++) { const k = inE[r]; if (!isP[k]) continue; x += xP[pres[k]] * gP; n++; }
      el[q] = el[q] * dEl + eM * (n ? x / n : 0);
    }
  }
  antiCorrApply(mod) {
    const a = this.p.antiCorr; if (!(a > 0) || !this.acCells || !mod) return;
    const C = this.acCells, Sg = this.acSgn, el = this.acEl, inS = this.inStart, inE = this.inEdges;
    const ws = this.ws, isP = this.isPlastic, w0 = this.w0, pres = this.pres, wMax = params.wMax, lr = this.p.lr || 0.05;
    const xP = this.xPre, gP = this.fastE ? this.pG : 1;
    for (let q = 0; q < C.length; q++) {
      const e = el[q]; if (!e) continue;
      const s = lr * a * mod * Sg[q] * e; // punish + Go + over-used motor => negative; punish + NoGo => positive
      const i = C[q];
      for (let r = inS[i], eS = inS[i + 1]; r < eS; r++) {
        const k = inE[r]; if (!isP[k]) continue;
        const x = xP[pres[k]] * gP; if (x < 0.01) continue;
        let w = ws[k] + s * x;
        if (w0[k] >= 0) { if (w < 0) w = 0; if (w > wMax) w = wMax; }
        else { if (w > 0) w = 0; if (w < -wMax) w = -wMax; }
        ws[k] = w;
      }
    }
  }
  // one critic step per tick: returns the TD error for reward r (and learns u)
  criticStep(r, outcome) {
    const c = this.crit, S = c.S, u = c.u, z = c.z, xp = c.xPrev, p = this.p, tr = this.fastE ? this.trS : this.trace, k = (1 - (this.dtF ? this.td : params.traceDecay)) * (this.fastE ? this.trG : 1);   // (R66 fast engine: scaled trace)
    let V = 0; for (let q = 0; q < S.length; q++) V += u[q] * tr[S[q]] * k;
    const vfOn = p.rpeVFloor !== 0, vf = p.rpeVFloor > 0 ? 0 : p.rpeVFloor;
    if (vfOn && V < vf) V = vf;
    if (p.rpeMode === 1) {                     // outcome-only (Rescorla-Wagner) critic: dopamine = r - V at outcome events (a reward, or a trial end the task marks with ev.outcome, so an omitted reward counts), 0 otherwise
      let delta = 0;
      if (r !== 0 || outcome) { delta = r - V; this.lastDelta = delta; if (params.plasticity && p.rpeLr > 0) {
        const doCS = c.grp && c.grp.length > 0 && p.critShare > 0; if (doCS) c.uOld.set(u);
        let xx = 0; for (let q = 0; q < S.length; q++) { const x = tr[S[q]] * k; xx += x * x; }
        const a = p.rpeLr * delta / (p.rpeEps + xx); for (let q = 0; q < S.length; q++) u[q] += a * tr[S[q]] * k;
        if (doCS) { const cs = Math.min(1, p.critShare), grps = c.grp, uOld = c.uOld;
          for (let gIdx = 0; gIdx < grps.length; gIdx++) { const idx = grps[gIdx], nb = idx.length; let sumDu = 0;
            for (let i = 0; i < nb; i++) sumDu += u[idx[i]] - uOld[idx[i]];
            if (sumDu === 0) continue; const meanDu = sumDu / nb;
            for (let i = 0; i < nb; i++) { const q = idx[i]; u[q] = uOld[q] + (1 - cs) * (u[q] - uOld[q]) + cs * meanDu; } } }
      } }
      this.value = V; this.delta = delta; this.reward = r; return delta;
    }
    let rEff = r;
    if (p.rpeBase > 0) { rEff = r - c.rBar; c.rBar += p.rpeBase * (r - c.rBar); }
    let delta = rEff + p.rpeGamma * V - c.Vprev;
    const gl = p.rpeGamma * p.rpeLambda;
    let zz = 0; for (let q = 0; q < S.length; q++) { z[q] = gl * z[q] + xp[q]; zz += z[q] * z[q]; }
    if (params.plasticity && p.rpeLr > 0) {
      const doCS = c.grp && c.grp.length > 0 && p.critShare > 0; if (doCS) c.uOld.set(u);
      const a = p.rpeLr * delta / (p.rpeEps + zz); for (let q = 0; q < S.length; q++) u[q] += a * z[q];
      if (doCS) { const cs = Math.min(1, p.critShare), grps = c.grp, uOld = c.uOld;
        for (let gIdx = 0; gIdx < grps.length; gIdx++) { const idx = grps[gIdx], nb = idx.length; let sumDu = 0;
          for (let i = 0; i < nb; i++) sumDu += u[idx[i]] - uOld[idx[i]];
          if (sumDu === 0) continue; const meanDu = sumDu / nb;
          for (let i = 0; i < nb; i++) { const q = idx[i]; u[q] = uOld[q] + (1 - cs) * (u[q] - uOld[q]) + cs * meanDu; } } }
    }
    for (let q = 0; q < S.length; q++) xp[q] = tr[S[q]] * k;
    let V2 = 0; for (let q = 0; q < S.length; q++) V2 += u[q] * xp[q];   // value of the current state after learning
    if (vfOn && V2 < vf) V2 = vf;
    if (p.rpeNorm > 0) { c.dVar += p.rpeNorm * (delta * delta - c.dVar); delta = delta / Math.sqrt(Math.max(1e-4, c.dVar)); }
    c.Vprev = V2; this.value = V2; this.delta = delta; this.lastDelta = delta; this.reward = r;
    return delta;
  }
  // v15 learned mixing: incoming excitatory hidden synapses of each mixing cell (competitive rule), adaptive thresholds
  initMixLearn() {
    const N = this.N, g = this.g, nIn = g.nIn, h1 = g.nIn + g.nHid, inL = Array.from({ length: N }, () => []);
    for (let k = 0; k < this.posts.length; k++) { const j = this.posts[k], i = this.pres[k]; if (g.mix[j] && i >= nIn && i < h1 && this.ws[k] > 0) inL[j].push(k); }
    const st = new Int32Array(N + 1), idx = []; for (let j = 0; j < N; j++) { st[j] = idx.length; for (const k of inL[j]) idx.push(k); } st[N] = idx.length;
    this.mxStart = st; this.mxIdx = Int32Array.from(idx); this.mxTot = new Float32Array(N); this.mxCnt = new Float32Array(N);
    for (let j = 0; j < N; j++) for (let q = st[j]; q < st[j + 1]; q++) this.mxTot[j] += this.ws[idx[q]];
    if (this.p.mixHomeo > 0) { if (!this.thr) this.thr = Float32Array.from(g.thresh); const ml = []; for (let i = 0; i < N; i++) if (g.mix[i]) ml.push(i); this.mxList = Int32Array.from(ml); }
  }
  mixLearn(i) {                               // mixing cell i spiked: instar step toward its input traces
    const p = this.p, st = this.mxStart, idx = this.mxIdx, ws = this.ws, pres = this.pres, x = this.xPre, a = st[i], e = st[i + 1]; if (e === a) return;
    let sx = 0, n = 0; for (let q = a; q < e; q++) { const k = idx[q]; if (ws[k] > 0) { sx += x[pres[k]]; n++; } }
    if (sx < 0.05) return;
    let eta = p.mixLr; if (p.mixN > 0) eta *= p.mixN / (p.mixN + this.mxCnt[i]); this.mxCnt[i]++;
    if (p.mixGate > 0) { if (!this.npStart) this.buildNp(); const s0 = this.npStart[i], s1 = this.npStart[i + 1]; let sw = 0, h = 0;
      let nT = 0; for (let q = s0; q < s1; q++) { const k = this.npIdx[q]; sw += ws[k]; if (this.plat && this.plat[this.posts[k]] > 0) { h += ws[k]; nT++; } }
      const r = sw > 0 && nT > 0 ? Math.min(2, h / sw * (s1 - s0) / nT) : 0;   // output weight on taught cells relative to their number
      eta *= 1 - p.mixGate + p.mixGate * r / 2; }
    if (eta <= 0) return;
    const W = this.mxTot[i]; let s = 0;
    for (let q = a; q < e; q++) { const k = idx[q]; if (ws[k] > 0) { ws[k] += eta * (W * x[pres[k]] / sx - ws[k]); s += ws[k]; } }
    if (p.mixPrune > 0) { const lim = p.mixPrune * s / n; let s2 = 0;
      for (let q = a; q < e; q++) { const k = idx[q]; if (ws[k] > 0 && ws[k] < lim && n > 1) { ws[k] = 0; n--; } else s2 += ws[k]; }
      if (s2 > 0) for (let q = a; q < e; q++) { const k = idx[q]; if (ws[k] > 0) ws[k] *= W / s2; } }
  }
  /* R82 DELTA RULE for the taught (prediction) cells, once per teaching event (pl.deltaLr > 0; off = bit-identical).
   * Receivers R = cells with plastic excitatory inputs that an (instructive) input neuron contacts. Each receiver counts its own
   * PREDICTIVE spikes: spikes while it is armed and outside a teacher plateau (teacher-driven spikes excluded). At a teaching
   * event (substep with >= 1 receiver onset, plat = plateau) every receiver i gets prediction y = min(1, count / deltaRef) and
   * target t = 1 (onset now) or 0, and each plastic excitatory input k (pre j) changes once:
   *   dw = deltaLr x lrScale_i x x_j x (t - y), x_j = the (lagged) pre-trace = eligibility of the recent input,
   * bounded to [0, wMax] (excitatory weights stay excitatory); inputs touched are re-normalised by preNorm (budget kept);
   * all counts reset. deltaKeep 1: the old per-spike plateau potentiation runs as well. */
  // R82 mixFreeze (pl.mixFreeze substeps, 0 = off, bit-identical off): the mixing cells' adaptive (homeostatic) thresholds stop
  // adapting after mixFreeze learning substeps (warm-up); every other rule, including the prediction synapses, keeps learning.
  mixFrozen() { const F = this.p.mixFreeze; if (!(F > 0)) return false; this.mfT = (this.mfT || 0) + 1; return this.mfT > F; }
  granInh(spk, nSpk, syn, mk) {              // R83: every granule spike inhibits every granule cell by granInh (shared Golgi-like pool)
    if (this.gFast0 != null) {
      if (params.granRate > 0 && params.plasticity) {
        const step = ++this.gThStep, gr = this.g.gran, h = params.granHomeo > 0 ? params.granHomeo : 0.5, r0 = params.granRate, T = this.thr || this.g.thresh, gThTs = this.gThTs;
        for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (gr[i]) { T[i] += h * (1 - r0); gThTs[i] = step; } }
      }
      return;
    }
    if (!this.granL) { const L = []; for (let i = 0; i < this.N; i++) if (this.g.gran[i]) L.push(i); this.granL = Int32Array.from(L); }
    const gr = this.g.gran; let n = 0; for (let s = 0; s < nSpk; s++) n += gr[spk[s]];
    const L = this.granL, nL = this.granLn != null ? this.granLn : L.length;   // R102: demand mode keeps granLn = assigned granules only (unset = every granule, bit-identical)
    if (params.granRate > 0 && params.plasticity) { const sp = this.spiked, h = params.granHomeo > 0 ? params.granHomeo : 0.5, r0 = params.granRate, T = this.thr || this.g.thresh;   // R83 granule homeostatic threshold
      for (let q = 0; q < nL; q++) { const i = L[q]; T[i] += h * (sp[i] - r0); if (mk) mk[i] = 1; } }
    if (!(params.granInh > 0) || !n) return;
    const d = params.granInh * n; for (let q = 0; q < nL; q++) { syn[L[q]] -= d; if (mk) mk[L[q]] = 1; } }
  /* R83b CEREBELLAR READOUT (global granLr > 0; needs granN): only the granule -> prediction synapses, once per teaching event
   * (a substep with >= 1 prediction-cell onset): each prediction cell i has graded granule drive y_i = min(1, sum_k w_k x_j / granRef)
   * over its granule inputs (x_j = the granule's lagged trace); target t_i = 1 if i's teacher arrives now, else 0 (climbing fibre);
   * dw_k = granLr x x_j x (t_i - y_i), w bounded to [0, wMax]: LTP onto the correct cells until they predict, LTD onto the wrongly driven
   * ones. Granules with x < 0.01 (silent) are untouched, so on the sparse granule code each event changes only a few hundred synapses. */
  granStep(xT, xg, plat) {
    if (!this.dList) this.deltaInit();
    const oT = params.granTgt === 1, nO = this.g.nOut, o0 = this.g.nIn + this.g.nHid;
    if (oT) { const spk = this.spk; for (let s = 0; s < this.nSpk; s++) { const i = spk[s]; if (i < nO) this.gSym = i; else break; } }   // R83c: the symbol input that just arrived = the output that was right (seq tasks: output m <-> symbol m)
    const gw = oT && params.granWin > 0, gA = gw ? (this.gAcc || (this.gAcc = new Float32Array(this.N))) : null;   // R83c granWin: the presynaptic activity is each granule's spike count since the last teaching event (the window the outputs were read in), not its decayed trace at the event
    const gG = gw && params.granGain > 0, o1 = o0 + nO;   // R83d granGain: learned output gain psi of the granule pathway (ws = psi x learned weight u), see below
    const sp = gA && params.granSparse !== 0 && !(params.granAnneal > 0) && !this.gd;   // R107 granSparse (default on, bit-identical): only the granules that spiked in the read window are visited (see granSparseStep)
    if (gA) { const spk = this.spk, gr = this.g.gran; if (sp) { const aL = this.gActL || (this.gActL = new Int32Array(this.N)); let nA = this.gActN || 0; for (let s = 0; s < this.nSpk; s++) { const i = spk[s]; if (gr[i]) { if (gA[i]++ === 0) aL[nA++] = i; } else if (gG && i >= o0 && i < o1) gA[i]++; } this.gActN = nA; }
      else for (let s = 0; s < this.nSpk; s++) { const i = spk[s]; if (gr[i]) gA[i]++; else if (gG && i >= o0 && i < o1) gA[i]++; } }
    const L0 = this.dList, plN = this.p.plateau; let ev = false; for (let q = 0; q < L0.length; q++) if (plat[L0[q]] === plN) { ev = true; break; } if (!ev) return;
    const gS = this.g.granSch, lT = params.granLrT != null ? (params.granLrT > 0 ? params.granLrT : 0) : gS && gS.T > 0 ? gS.T : 0, nEv = lT ? (this.gEv = (this.gEv || 0) + 1) : 0;   // R100 granLrT (global, 0 = off, bit-identical off; v47 R114: P.granLrT unset -> the plan gene d.gran.lrT / lrLate via G.granSch, deepURSx3 = 100000 / 0.05; pin P.granLrT=0 for the fixed step): granule step schedule tied to the teaching events seen (~ symbols): granLr until granLrT events, then granLrLate (default granLr / 2); granLrShape 1 = smooth: late + (granLr - late) x T / (T + events)
    const L = oT ? (this.gOutL || (this.gOutL = Int32Array.from({ length: nO }, (_, m) => o0 + m))) : L0;
    if (!this.gIn) { const S = [0], K = []; for (let q = 0; q < L.length; q++) { const i = L[q]; for (let r = this.inStart[i], e = this.inStart[i + 1]; r < e; r++) { const k = this.inEdges[r]; if (this.g.gran[this.pres[k]] && this.isPlastic[k]) K.push(k); } S.push(K.length); } this.gIn = { S: Int32Array.from(S), K: Int32Array.from(K) }; }
    const S = this.gIn.S, K = this.gIn.K, ws = this.ws, pr = this.pres, wMax = params.wMax, lr = lT ? (() => { const a = params.granLr, b = params.granLrLate > 0 ? params.granLrLate : params.granLrT == null && gS && gS.late > 0 ? gS.late : a / 2; return params.granLrShape === 1 ? b + (a - b) * lT / (lT + nEv) : nEv > lT ? b : a; })() : params.granLr, ref = params.granRef > 0 ? params.granRef : 10, D = globalThis.__granDbg;
    let U = null; if (gG) { if (!this.gU) { this.gU = new Float32Array(K.length); for (let r = 0; r < K.length; r++) this.gU[r] = ws[K[r]]; this.gPsi = params.granGain0 > 0 ? params.granGain0 : 0; } U = this.gU; }
    const aT = params.granAnneal > 0 ? params.granAnneal : 0, aMn = params.granAnnealMin > 0 ? params.granAnnealMin : 0, gC = aT ? (this.gCnt || (this.gCnt = new Float32Array(this.N))) : null;   // R91 granAnneal: per-granule step decays with the granule's use count (a count-based / consolidating estimate: rare combinations learn fast, common ones average finely); floor granAnnealMin x granLr
    let oS = 0, dPs = 0, yTgt = 0; if (gG) for (let q = 0; q < nO; q++) oS += gA[o0 + q];
    if (sp && oT) { this.granSparseStep(L, S, K, ws, pr, wMax, lr, ref, D, U, gA, gG, oS, o0, nO); return; }
    for (let q = 0; q < L.length; q++) { const i = L[q], t = oT ? (q === this.gSym ? 1 : 0) : plat[i] === plN ? 1 : 0; let d = 0;
      let xx = 0; for (let r = S[q]; r < S[q + 1]; r++) { const k = K[r], x = gA ? gA[pr[k]] / params.granWin : xT[pr[k]] * xg; if (x >= 0.01) { d += (U ? U[r] : ws[k]) * x; xx += x * x; } }
      const y = Math.min(1, d / ref), er = t - y, g = oT ? (xx > 0 ? lr * ref / xx : 0) : lr;   // R83c output mode: normalised LMS (step / input power: stable for granLr < 1 at any granule count)
      if (t) yTgt = y;
      if (gG) { const n = oS > 0 ? gA[i] / oS : 1 / nO, c = n + this.gPsi * (y - n); dPs += (t - c) * (y - n); }   // mixture gain: d/dpsi of the squared error of (1-psi) x the outputs' own prediction (window spike share) + psi x the granule prediction
      if (D) { if (t) { D.n++; D.y += y; } else D.fa += y; } if (er === 0) continue;
      for (let r = S[q]; r < S[q + 1]; r++) { const k = K[r], x = gA ? gA[pr[k]] / params.granWin : xT[pr[k]] * xg; if (x < 0.01) continue; const ga = gC ? g * Math.max(aMn, aT / (aT + gC[pr[k]])) : g; if (U) { const u = U[r] + ga * x * er; U[r] = u < 0 ? 0 : u > wMax ? wMax : u; continue; } const w = ws[k] + ga * x * er; ws[k] = w < 0 ? 0 : w > wMax ? wMax : w; } }
    if (gG) { const ps = this.gPsi = Math.min(1, Math.max(0, this.gPsi + params.granGain * dPs)); for (let r = 0; r < K.length; r++) ws[K[r]] = ps * U[r]; if (D) { D.psi = ps; D.pn = (D.pn || 0) + 1; D.ps = (D.ps || 0) + ps; } }
    // (granGain: psi rises while the granule prediction points where the outputs under-predict the arriving symbol and falls where it adds
    //  false alarms, so the pathway self-silences when it does not reduce the outputs' error; local: one gain per granule->output projection)
    if (gC) { if (!this.granL) { const L = []; for (let i = 0; i < this.N; i++) if (this.g.gran[i]) L.push(i); this.granL = Int32Array.from(L); } const Lg = this.granL, nLg = this.granLn != null ? this.granLn : Lg.length; for (let q = 0; q < nLg; q++) { const j = Lg[q], x = gA ? gA[j] / params.granWin : xT[j] * xg; if (x >= 0.01) gC[j]++; } }   // R91: count this teaching event for every granule active in the read window
    if (gA) { gA.fill(0); this.gActN = 0; }
    this.lastSurprise = 1 - yTgt;
    if (this.gd) this.granDemandEvent();   // R102: once per teaching event, after this window's spikes have been counted
    if (this.gu) this.granUtilityEvent(yTgt);
  }
  /* R107 granSparse: the same NLMS event as granStep (output mode, read window), visiting only the granules that spiked since the last
   * teaching event instead of every granule -> output synapse. The active synapse indices are sorted, so every sum runs in the original
   * order (bit-identical). The granGain rescale (ws = psi x u) stays dense. */
  granSparseStep(L, S, K, ws, pr, wMax, lr, ref, D, U, gA, gG, oS, o0, nO) {
    if (!this.gRS) { const N = this.N, nL = L.length, c = new Int32Array(N + 1); for (let r = 0; r < K.length; r++) c[pr[K[r]] + 1]++; for (let i = 0; i < N; i++) c[i + 1] += c[i];
      const R = new Int32Array(K.length), f = c.slice(0, N); for (let r = 0; r < K.length; r++) R[f[pr[K[r]]]++] = r;
      const Q = new Int32Array(K.length); let mono = true; for (let q = 0; q < nL; q++) for (let r = S[q]; r < S[q + 1]; r++) { Q[r] = q; if (r > S[q] && pr[K[r]] < pr[K[r - 1]]) mono = false; }
      const P = Array.from({ length: K.length }, (_, r) => r).sort((x, y) => K[x] - K[y]), KS = new Int32Array(K.length), pos = new Int32Array(K.length); for (let p = 0; p < P.length; p++) { KS[p] = K[P[p]]; pos[P[p]] = p; }
      this.gRS = c; this.gRR = R; this.gRQ = Q; this.gRmono = mono; this.gRB = new Int32Array(K.length); this.gRo = new Int32Array(nL + 1); this.gRf = new Int32Array(nL);
      this.gRKS = KS; this.gRpos = pos; if (U) { const Uw = this.gRUw = new Float32Array(K.length); for (let r = 0; r < K.length; r++) Uw[pos[r]] = U[r]; } }
    const c = this.gRS, RR = this.gRR, Q = this.gRQ, aL = this.gActL, nA = this.gActN || 0, W = params.granWin, nL = L.length, B = this.gRB, off = this.gRo, pos = this.gRpos, Uw = this.gRUw;
    let Bs;
    if (this.gRmono) {   // granules ascending -> within each output the synapse indices come out ascending (= the dense loop order); counting sort by output
      const A = aL.subarray(0, nA); A.sort(); off.fill(0);
      for (let a = 0; a < nA; a++) { const j = A[a]; if (gA[j] / W < 0.01) continue; for (let p = c[j], e = c[j + 1]; p < e; p++) off[Q[RR[p]] + 1]++; }
      for (let q = 0; q < nL; q++) off[q + 1] += off[q]; const fp = this.gRf; for (let q = 0; q < nL; q++) fp[q] = off[q];
      for (let a = 0; a < nA; a++) { const j = A[a]; if (gA[j] / W < 0.01) continue; for (let p = c[j], e = c[j + 1]; p < e; p++) { const r = RR[p]; B[fp[Q[r]]++] = r; } }
      Bs = B;
    } else {             // fallback: sort the active synapse indices
      let nB = 0; for (let a = 0; a < nA; a++) { const j = aL[a]; if (gA[j] / W < 0.01) continue; for (let p = c[j], e = c[j + 1]; p < e; p++) B[nB++] = RR[p]; }
      Bs = B.subarray(0, nB); Bs.sort(); off.fill(0); for (let b = 0; b < nB; b++) off[Q[Bs[b]] + 1]++; for (let q = 0; q < nL; q++) off[q + 1] += off[q];
    }
    let dPs = 0, yTgt = 0;
    for (let q = 0; q < nL; q++) { const t = q === this.gSym ? 1 : 0; let d = 0, xx = 0;
      for (let b = off[q], e = off[q + 1]; b < e; b++) { const r = Bs[b], x = gA[pr[K[r]]] / W; d += (U ? U[r] : ws[K[r]]) * x; xx += x * x; }
      const i = L[q], y = Math.min(1, d / ref), er = t - y, g = xx > 0 ? lr * ref / xx : 0;
      if (t) yTgt = y;
      if (gG) { const n = oS > 0 ? gA[i] / oS : 1 / nO, cc = n + this.gPsi * (y - n); dPs += (t - cc) * (y - n); }
      if (D) { if (t) { D.n++; D.y += y; } else D.fa += y; } if (er === 0) continue;
      for (let b = off[q], e = off[q + 1]; b < e; b++) { const r = Bs[b], k = K[r], x = gA[pr[k]] / W; if (U) { const u = U[r] + g * x * er; U[r] = u < 0 ? 0 : u > wMax ? wMax : u; Uw[pos[r]] = U[r]; continue; } const w = ws[k] + g * x * er; ws[k] = w < 0 ? 0 : w > wMax ? wMax : w; } }
    if (gG) { const ps = this.gPsi = Math.min(1, Math.max(0, this.gPsi + params.granGain * dPs)), KS = this.gRKS; for (let p = 0; p < KS.length; p++) ws[KS[p]] = ps * Uw[p]; if (D) { D.psi = ps; D.pn = (D.pn || 0) + 1; D.ps = (D.ps || 0) + ps; } }   // (rescale in synapse order: same values, sequential writes)
    for (let a = 0; a < nA; a++) gA[aL[a]] = 0; this.gActN = 0; if (gG) for (let q = 0; q < nO; q++) gA[o0 + q] = 0;
    this.lastSurprise = 1 - yTgt;
    if (this.gu) this.granUtilityEvent(yTgt);
  }
  // R85 granIso (global param, 0/undefined = off): with granTgt 1, the granule -> output synapses do not make the output cells
  // 'receivers' of the prediction-cell machinery (teacher AHP, trust, receiver pool): the output cells keep their v40 dynamics
  granIsoK(k) { return params.granIso > 0 && params.granTgt === 1 && this.g.gran ? this.g.gran[this.pres[k]] === 1 : false; }
  /* R102 DEMAND-GROWN CLAWS (P.granDemand > 0, brain grown with it; otherwise this.gd is unset and nothing here runs).
   * Hypothesis: claws chosen from letter windows that have co-occurred at least granCo times (default 2), versus v44's random
   * sparse claws, at the same pool size granN. Play Code births a motif cell the second time a pair appears; here the motif
   * is the current lag window (t .. t-k+1, k from granKmin to granK) and the cell is one reserved granule.
   * Counts live in a capped LRU map (granMap), not a dense n-gram tensor. The granule count cannot exceed granN; when the
   * pool is full and granRecycle > 0, the least-used granule older than granHold teaching events is rewritten (weights reset).
   * Claw current is added beside the CSR (same weight split as a grown claw, W/k per column) so the synapse list never grows
   * and no N x N matrix is built. */
  initGranDemand() {
    const d = this.g.granDemand, N = this.N, nG = d.nG, src = d.src, nS = src.length;
    const colOf = new Int32Array(N).fill(-1), loc = new Int32Array(N).fill(-1), hOff = new Int32Array(nS + 1);
    let h = 0, maxC = 1;
    for (let s = 0; s < nS; s++) { hOff[s] = h; const nC = src[s].keys.length; if (nC > maxC) maxC = nC; h += nC; }
    let bits = 1; while ((1 << bits) <= maxC && bits < 20) bits++;
    const wide = bits * Math.max(1, d.K) > 50 || maxC > 65535, base = wide ? 0 : (1 << bits);
    hOff[nS] = h;
    for (let s = 0; s < nS; s++) { const off = src[s].off, cells = src[s].cells, nC = src[s].keys.length;
      for (let c = 0; c < nC; c++) for (let p = off[c]; p < off[c + 1]; p++) { const id = cells[p]; if (id >= 0 && id < N) colOf[id] = (s << 16) | c; } }
    for (let j = 0; j < nG; j++) loc[d.gOff + j] = j;
    const outS = new Int32Array(nG + 1), tmp = [], stt = this.start, isP = this.isPlastic;
    for (let j = 0; j < nG; j++) { outS[j] = tmp.length; const b = d.gOff + j; for (let k = stt[b], e = stt[b + 1]; k < e; k++) if (isP[k]) tmp.push(k); }
    outS[nG] = tmp.length;
    const free = []; for (let j = nG - 1; j >= 0; j--) free.push(j);
    if (!this.thr) this.thr = Float32Array.from(this.g.thresh);
    this.granL = new Int32Array(nG); this.granLn = 0;
    this.gd = { K: d.K, Km: d.Km, W: d.W, wo: d.wo, nG, gOff: d.gOff, src, colOf, loc, hOff, hits: new Int32Array(h), wide,
      lists: src.map(s => Array.from({ length: s.keys.length }, () => [])), gen: new Int32Array(nG), alive: new Uint8Array(nG),
      use: new Float32Array(nG), born: new Int32Array(nG), clawK: new Int32Array(nG), keyBy: new Array(nG).fill(null), inL: new Uint8Array(nG),
      owned: new Map(), pending: new Map(), free, outS, outK: Int32Array.from(tmp), win: new Int32Array(Math.max(1, d.K)), waste: 0, uAt: null,
      base, co: params.granCo > 0 ? Math.round(params.granCo) : 2, hold: params.granHold > 0 ? Math.round(params.granHold) : 32,
      cap: params.granMap > 0 ? Math.round(params.granMap) : Math.max(4096, nG * 4), thr0: this.g.thresh[d.gOff],
      st: { assigned: 0, recycled: 0, cap: nG, events: 0 } };
  }
  granDemandStats() { const gd = this.gd; if (!gd) return null; const s = gd.st; return { assigned: s.assigned, recycled: s.recycled, cap: s.cap, pending: gd.pending.size, events: s.events }; }
  granDemandDrive(spk, nSpk, syn, mk) {
    const gd = this.gd, colOf = gd.colOf, hits = gd.hits, hOff = gd.hOff, lists = gd.lists, gen = gd.gen, loc = gd.loc, alive = gd.alive, use = gd.use, gOff = gd.gOff, gB = this.gBits;
    for (let s = 0; s < nSpk; s++) { const i = spk[s], p = colOf[i];
      if (p >= 0) { const src = p >>> 16, col = p & 65535, Ls = lists[src][col]; hits[hOff[src] + col]++;
        for (let q = 0; q < Ls.length; q++) { const e = Ls[q]; if (e.gen !== gen[e.j]) continue; const b = gOff + e.j; syn[b] += e.w; if (mk) mk[b] = 1; if (gB) gB[e.j >>> 5] |= 1 << (e.j & 31); } }
      const j = loc[i]; if (j >= 0 && alive[j]) use[j]++; }
  }
  granDemandEvent() {
    const gd = this.gd, hits = gd.hits, hOff = gd.hOff, win = gd.win, K = gd.K; gd.st.events++;
    let n = 0;
    for (let s = 0; s < K; s++) { const a = hOff[s], b = hOff[s + 1]; let best = -1, bv = 0;
      for (let c = a; c < b; c++) if (hits[c] > bv) { bv = hits[c]; best = c - a; }
      if (best < 0) break; win[n++] = best; }
    hits.fill(0);
    for (let k = gd.Km; k <= n; k++) this.gdObserve(k);
  }
  gdKey(k) { const gd = this.gd, win = gd.win; if (gd.wide) { let s = String(k); for (let i = 0; i < k; i++) s += ',' + win[i]; return s; }
    let x = k; for (let i = 0; i < k; i++) x = x * gd.base + win[i]; return x; }
  gdObserve(k) {
    const gd = this.gd, key = this.gdKey(k), pend = gd.pending;
    if (gd.owned.has(key)) return;
    let n = pend.get(key) || 0; if (n) pend.delete(key); n++;
    if (n >= gd.co) { if (!this.gdAssign(key, k)) pend.set(key, n - 1); }
    else { pend.set(key, n); while (pend.size > gd.cap) pend.delete(pend.keys().next().value); }
  }
  gdClear(j) {
    const gd = this.gd, b = gd.gOff + j;
    if (gd.keyBy[j] != null) gd.owned.delete(gd.keyBy[j]);
    gd.keyBy[j] = null; gd.alive[j] = 0; gd.gen[j]++; gd.st.assigned--; gd.waste += gd.clawK[j] || 0;
    const ws = this.ws, U = this.gU, wo = gd.wo, psi = this.gPsi || 0;
    if (U && !gd.uAt && this.gIn) { const K = this.gIn.K, m = new Int32Array(ws.length).fill(-1); for (let r = 0; r < K.length; r++) m[K[r]] = r; gd.uAt = m; }
    const map = gd.uAt, Uw = this.gRUw, pos = this.gRpos;
    for (let q = gd.outS[j]; q < gd.outS[j + 1]; q++) { const e = gd.outK[q]; if (U && map && map[e] >= 0) { const r = map[e]; U[r] = wo; if (Uw && pos) Uw[pos[r]] = wo; } ws[e] = U ? psi * wo : wo; }
    if (this.thr) { this.thr[b] = gd.thr0; if (this.gLastT) this.gLastT[j] = this.gThStep; }
    this.v[b] = V_REST; if (this.gCnt) this.gCnt[b] = 0; if (this.gAcc) this.gAcc[b] = 0;
  }
  gdAssign(key, k) {
    const gd = this.gd, st = gd.st; let j;
    if (gd.free.length) j = gd.free.pop();
    else if (!(params.granRecycle > 0)) return false;
    else { const ev = st.events, hold = gd.hold; let best = -1, br = Infinity, bb = Infinity;
      for (let i = 0; i < gd.nG; i++) if (gd.alive[i] && ev - gd.born[i] >= hold) { const rate = gd.use[i] / (ev - gd.born[i]); if (rate < br || (rate === br && gd.born[i] < bb)) { best = i; br = rate; bb = gd.born[i]; } }
      if (best < 0) return false; this.gdClear(best); st.recycled++; j = best; }
    const gv = gd.gen[j], win = gd.win, W = gd.W, src = gd.src, lists = gd.lists;
    gd.alive[j] = 1; gd.use[j] = 0; gd.born[j] = st.events; gd.clawK[j] = k; gd.keyBy[j] = key; gd.owned.set(key, j); st.assigned++;
    for (let c = 0; c < k; c++) { const col = win[c], sl = src[c].off[col + 1] - src[c].off[col]; if (sl > 0) lists[c][col].push({ j, w: W / k / sl, gen: gv }); }
    if (!gd.inL[j]) { this.granL[this.granLn++] = gd.gOff + j; gd.inL[j] = 1; }
    if (gd.waste > 2048 && gd.waste > st.assigned * 4) this.gdCompact();
    return true;
  }
  gdCompact() {
    const gd = this.gd, gen = gd.gen, lists = gd.lists;
    for (let s = 0; s < lists.length; s++) for (let c = 0; c < lists[s].length; c++) { const L = lists[s][c]; let w = 0; for (let q = 0; q < L.length; q++) if (L[q].gen === gen[L[q].j]) L[w++] = L[q]; L.length = w; }
    gd.waste = 0;
  }
  // Utility-pruned structural plasticity for granule claws (params.granUtility > 0):
  // Granule cells begin with random grown claws (avoiding empty-pool starvation) and rewire low-utility
  // claws onto unowned active presynaptic lag tuples when prediction errors occur.
  initGranUtility() {
    const d = this.g && this.g.granSrc; if (!d || !(params.granUtility > 0) || this.gd) return;
    const { K, Km, W, nG, gOff, src } = d, N = this.N;
    const colOf = new Int32Array(N).fill(-1); let nCols = 0;
    const hOff = new Int32Array(K + 1);
    for (let s = 0; s < K; s++) { const { keys, off, cells } = src[s], m = keys.length; hOff[s] = nCols;
      for (let c = 0; c < m; c++) for (let q = off[c]; q < off[c + 1]; q++) colOf[cells[q]] = nCols + c;
      nCols += m; }
    hOff[K] = nCols;
    const inS = new Int32Array(nG + 1), inK = [], outS = new Int32Array(nG + 1), outK = [];
    const byGIn = Array.from({ length: nG }, () => []), byGOut = Array.from({ length: nG }, () => []);
    for (let k = 0; k < this.posts.length; k++) {
      const p = this.posts[k] - gOff; if (p >= 0 && p < nG && !this.isPlastic[k] && this.w0[k] > 0) byGIn[p].push(k);
      const j = this.pres[k] - gOff; if (j >= 0 && j < nG && this.isPlastic[k]) byGOut[j].push(k);
    }
    for (let j = 0; j < nG; j++) { inS[j] = inK.length; for (const k of byGIn[j]) inK.push(k); outS[j] = outK.length; for (const k of byGOut[j]) outK.push(k); }
    inS[nG] = inK.length; outS[nG] = outK.length;
    const wo = byGOut[0] && byGOut[0].length ? this.w0[byGOut[0][0]] : 0;
    const owned = new Map(), keyBy = new Array(nG).fill(null);
    if (d.initKeys) for (let j = 0; j < nG; j++) { const ik = d.initKeys[j]; if (ik) { keyBy[j] = ik; if (!owned.has(ik)) owned.set(ik, j); } }
    this.gu = { K, Km, W, nG, gOff, src, colOf, hOff, hits: new Int32Array(nCols), win: new Int32Array(K),
      lists: src.map(s => Array.from({ length: s.keys.length }, () => [])),
      inS, inK: Int32Array.from(inK), outS, outK: Int32Array.from(outK), wo, thr0: this.g.thresh[gOff],
      use: new Float32Array(nG), born: new Int32Array(nG), gen: new Int32Array(nG), keyBy,
      owned, pending: new Map(), rng: mulberry32((0x6775746c ^ N) >>> 0),
      co: params.granCo > 0 ? params.granCo | 0 : 2, hold: params.granHold > 0 ? params.granHold | 0 : 40,
      st: { rewired: 0, cap: nG, events: 0 } };
  }
  granUtilityStats() { return this.gu ? this.gu.st : null; }
  guDrive(spk, nSpk, syn, mk) {
    const gu = this.gu, colOf = gu.colOf, hits = gu.hits, lists = gu.lists, gOff = gu.gOff, gEnd = gOff + gu.nG, use = gu.use, gen = gu.gen, K = gu.K, hOff = gu.hOff, gB = this.gBits;
    for (let q = 0; q < nSpk; q++) {
      const i = spk[q]; if (i >= gOff && i < gEnd) use[i - gOff]++;
      const gc = colOf[i]; if (gc < 0) continue; hits[gc]++;
      let s = 0; while (s + 1 < K && gc >= hOff[s + 1]) s++;
      const L = lists[s][gc - hOff[s]];
      for (let r = 0, m = L.length; r < m; r++) { const e = L[r]; if (e.gen !== gen[e.j]) continue; const b = gOff + e.j; syn[b] += e.w; if (mk) mk[b] = 1; if (gB) gB[e.j >>> 5] |= 1 << (e.j & 31); }
    }
  }
  granUtilityEvent(yTgt) {
    const gu = this.gu; if (!gu) return;
    const { K, Km, W, nG, gOff, src, hOff, hits, win, lists, inS, inK, outS, outK, use, born, gen, keyBy, owned, pending, rng, co, hold, st } = gu;
    st.events++;
    let n = 0;
    for (let s = 0; s < K; s++) { const a = hOff[s], m = src[s].keys.length; let bc = -1, bh = 0;
      for (let c = 0; c < m; c++) { const h = hits[a + c]; if (h > bh) { bh = h; bc = c; } }
      if (bc >= 0) win[n++] = bc; else break; }
    hits.fill(0);
    for (let j = 0; j < nG; j++) use[j] *= 0.998;
    if (!(params.plasticity && this.learning) || yTgt >= 0.85 || n < Km) return;
    let key = String(n); for (let c = 0; c < n; c++) key += ',' + win[c];
    if (owned.has(key)) return;
    const cnt = (pending.get(key) || 0) + 1;
    if (cnt < co) { pending.set(key, cnt); return; }
    pending.delete(key);
    const ev = st.events, ws = this.ws, posts = this.posts;
    let best = -1, bu = Infinity;
    for (let t = 0; t < 48; t++) {
      const j = (rng() * nG) | 0; if (ev - born[j] < hold) continue;
      let wSum = 0; for (let q = outS[j]; q < outS[j + 1]; q++) wSum += ws[outK[q]];
      const u = use[j] * (0.01 + wSum);
      if (u < bu) { bu = u; best = j; if (u === 0) break; }
    }
    if (best < 0 || bu > 0.05) return;
    if (keyBy[best] != null && owned.get(keyBy[best]) === best) owned.delete(keyBy[best]);
    for (let q = inS[best]; q < inS[best + 1]; q++) ws[inK[q]] = 0;
    const gv = ++gen[best], b = gOff + best;
    keyBy[best] = key; owned.set(key, best); born[best] = ev; use[best] = 1;
    for (let c = 0; c < n; c++) { const col = win[c], sl = src[c].off[col + 1] - src[c].off[col]; if (sl > 0) lists[c][col].push({ j: best, w: W / n / sl, gen: gv }); }
    const U = this.gU, Uw = this.gRUw, pos = this.gRpos, wo = gu.wo, psi = this.gPsi || 0;
    const o0 = this.g.nIn + this.g.nHid, tgtNode = params.granTgt === 1 && this.gSym >= 0 ? o0 + this.gSym : -1;
    const wTgt = Math.min(params.wMax || 15, wo + (params.granLr || 0.1) * Math.max(0, 1 - yTgt));
    if (U && !gu.uAt && this.gIn) { const Ki = this.gIn.K, m = new Int32Array(ws.length).fill(-1); for (let r = 0; r < Ki.length; r++) m[Ki[r]] = r; gu.uAt = m; }
    const map = gu.uAt;
    for (let q = outS[best]; q < outS[best + 1]; q++) { const e = outK[q], uVal = posts[e] === tgtNode ? wTgt : wo;
      if (U && map && map[e] >= 0) { const r = map[e]; U[r] = uVal; if (Uw && pos) Uw[pos[r]] = uVal; }
      ws[e] = U ? psi * uVal : uVal; }
    if (this.thr) { this.thr[b] = gu.thr0; if (this.gLastT) this.gLastT[best] = this.gThStep; }
    this.v[b] = V_REST; if (this.gCnt) this.gCnt[b] = 0; if (this.gAcc) this.gAcc[b] = 0;
    st.rewired++;
  }
  // Two-timescale event-gated chunk boundary shift (T.map === 'chunkGate'):
  // Gates higher-order context regions only on explicit chunk delimiters (e.g. space = sym 0) or high cortical surprise.
  initChunkGates() {
    const gates = this.g && this.g.chunkGates; if (!gates || !gates.length) return;
    const spec = currentEnv().spec; let go2Id = -1;
    if (spec && spec.inputs) for (let i = 0; i < spec.inputs.length; i++) if (spec.inputs[i].group === 'go2') { go2Id = i; break; }
    this.cg = { gates, go2Id, lastTick: -1, age: 0, shifts: 0 };
  }
  chunkGateStep(syn, mk) {
    const cg = this.cg; if (!cg || cg.lastTick === this.tickNo) return;
    if (cg.go2Id >= 0 && !(this.ext[cg.go2Id] > 0)) return;
    cg.lastTick = this.tickNo;
    const surprise = this.lastSurprise != null ? this.lastSurprise : 1, sym = this.gSym;
    for (let i = 0; i < cg.gates.length; i++) {
      const g = cg.gates[i], maxLag = g.maxLag || 6;
      const fire = (g.delimSym >= 0 && sym === g.delimSym) || surprise >= g.thr || cg.age >= maxLag;
      if (fire) { cg.age = 0; cg.shifts++; const nd = g.nodes, wt = g.weights; for (let q = 0; q < nd.length; q++) { const u = nd[q]; syn[u] += wt[q]; if (mk) mk[u] = 1; } }
      else cg.age++;
    }
  }
  deltaInit() {
    const N = this.N, nIn = this.g.nIn, rc = new Uint8Array(N), inS = this.inStart, inE = this.inEdges, isP = this.isPlastic, w0 = this.w0, iI = this.instrIn;
    const pl = new Uint8Array(N); for (let i = nIn; i < N; i++) for (let q = inS[i], e = inS[i + 1]; q < e; q++) { const k = inE[q]; if (isP[k] && w0[k] > 0) { pl[i] = 1; break; } }
    for (let i = 0; i < nIn; i++) { if (iI && !iI[i]) continue; for (let k = this.start[i], e = this.start[i + 1]; k < e; k++) if (this.ws[k] > 0 && pl[this.posts[k]]) rc[this.posts[k]] = 1; }
    const L = []; for (let i = 0; i < N; i++) if (rc[i]) L.push(i);
    this.dRc = rc; this.dList = Int32Array.from(L); this.dCnt = new Float32Array(N);
    if (globalThis.__deltaDbg) globalThis.__deltaDbg.nR = L.length;
    if (typeof process !== "undefined" && process.env.BB_DDBG && !globalThis.__deltaDbg) { const D = globalThis.__deltaDbg = { ev: 0, y: 0, fa: 0, nR: L.length, nev: 0 }; process.on("exit", () => console.error("deltaDbg", JSON.stringify(D), "mean y at target", (D.y / D.ev).toFixed(3), "false-alarm y per event", (D.fa / Math.max(1, D.nev)).toFixed(3))); }
  }
  deltaStep(dL, xT, xg, lF, plat, spk, nSpk) {
    if (!this.dList) this.deltaInit();
    const dM = this.p.deltaMode | 0, rc = this.dRc, cnt = this.dCnt, armed = this.armed, L = this.dList, plN = this.p.plateau, ref = this.p.deltaRef > 0 ? this.p.deltaRef : 1;
    let ev = false; if (this.p.deltaTau > 0) { const dq = this.dDec || (this.dDec = Math.exp(-1 / this.p.deltaTau)); for (let q = 0; q < L.length; q++) cnt[L[q]] *= dq; }   // deltaTau: the prediction is a decaying trace of the predictive spikes (recent = just before the input)
    if (dM & 4) { const sy = this.syn, sP = this.rcv ? this.synP : null; for (let q = 0; q < L.length; q++) { const i = L[q]; if (plat[i] <= 0 && armed[i]) { const v = sy[i] + (sP ? sP[i] : 0); if (v > 0) cnt[i] += v; } }   // deltaMode 4: graded prediction = the cell's (positive) synaptic drive, not its spikes
      for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (rc[i] && plat[i] === plN) ev = true; } }
    else for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (!rc[i]) continue; if (plat[i] === plN) ev = true; else if (plat[i] <= 0 && armed[i]) cnt[i]++; }
    if (!ev) for (let q = 0; q < L.length; q++) if (plat[L[q]] === plN) { ev = true; break; }
    if (!ev) return; if (globalThis.__deltaDbg) globalThis.__deltaDbg.nev++;
    const ws = this.ws, wMax = params.wMax, inS = this.inStart, inE = this.inEdges, isP = this.isPlastic, w0 = this.w0, pres = this.pres, nd = this.normDirty, dirty = this.dirtyList, D = globalThis.__deltaDbg;
    for (let q = 0; q < L.length; q++) { const i = L[q], t = plat[i] === plN ? 1 : 0, y = Math.min(1, cnt[i] / ref), er = t - y; cnt[i] = 0;
      if (D) { D.ev += t; D.y += t ? y : 0; D.fa += t ? 0 : y; }
      if (er === 0 || ((dM & 1) && er < 0) || ((dM & 2) && er > 0)) continue; const g = dL * er * (lF ? lF[i] : 1);   // deltaMode 1: targets only (no depression of non-targets), 2: depression only
      for (let r = inS[i], e = inS[i + 1]; r < e; r++) { const k = inE[r]; if (!isP[k] || !(w0[k] > 0)) continue; const j = pres[k], x = xT[j] * xg; if (x < 0.01) continue;
        let w = ws[k] + g * x; ws[k] = w < 0 ? 0 : w > wMax ? wMax : w;
        if (!nd[j]) { nd[j] = 1; dirty.push(j); } } }
  }
  // v9 teacher-gated plasticity: per-cell teacher trace / plateau, presynaptic weight normalisation.
  initTeach() {
    const N = this.N; this.teachTr = new Float32Array(N); this.plat = new Int16Array(N); this.armed = new Uint8Array(N).fill(1); this.drv = new Float32Array(N);
    if (this.p.uni > 0) { const sp = currentEnv().spec, nIn = this.g.nIn; this.uni = true;   // v22: only non-diffuse (topographic / cue) sensors carry instructive signals
      this.instrIn = new Uint8Array(nIn); for (let i = 0; i < nIn; i++) this.instrIn[i] = sp.inputs.length === nIn && sp.inputs[i] && !sp.inputs[i].diffuse && !sp.inputs[i].tonic ? 1 : 0;
      // a cell contacted by an instructive sensor (climbing fibre) learns from its instructive signal; every other plastic receiver
      // learns from the global dopamine through its eligibility traces (only those synapses keep traces: isE / eList)
      const ic = this.instrCell = new Uint8Array(N); for (let i = 0; i < nIn; i++) if (this.instrIn[i]) for (let k = this.start[i], e = this.start[i + 1]; k < e; k++) if (this.ws[k] > 0) ic[this.posts[k]] = 1;
      this.isE = new Uint8Array(this.posts.length); const L = []; const gE = this.g.gran && params.granLr > 0 ? this.g.gran : null; for (const k of this.plastic) if (!ic[this.posts[k]] && !(gE && gE[this.pres[k]])) { this.isE[k] = 1; L.push(k); } this.eList = Int32Array.from(L); this.eOn = L.length > 0; }
    this.normDirty = new Uint8Array(N); this.dirtyList = [];
    if (this.p.teachAHP > 0) {   // v16: receivers (cells with plastic inputs) get an afterhyperpolarisation when their teacher input ends
      this.ahp = new Int16Array(N); this.ahpRecv = new Uint8Array(N); for (let k = 0; k < this.posts.length; k++) if (this.isPlastic[k] && this.w0[k] > 0 && !this.granIsoK(k)) this.ahpRecv[this.posts[k]] = 1; }
    if (this.p.trustPow > 0) { this.trust = new Float32Array(N).fill(this.p.trust0 >= 0 ? this.p.trust0 : this.p.trustRef); this.trustW = new Float32Array(N); this.trustT = -1;
      this.trustRecv = new Uint8Array(N); for (let k = 0; k < this.posts.length; k++) if (this.isPlastic[k] && this.w0[k] > 0 && !this.granIsoK(k)) this.trustRecv[this.posts[k]] = 1; }   // cells with plastic inputs
    if (this.p.preNorm > 0 && !(this.uni && !this.instrReach())) for (let i = 0; i < N; i++) this.normPre(i);   // (v22: a brain without instructive inputs starts from its grown weights, as under the reward rule)
    if (this.p.metaN > 0) this.metaE = new Float32Array(N);   // v12 metaplasticity: potentiation received per presynaptic cell
    if (this.p.preLag > 0) { this.lagBuf = new Uint8Array(N * this.p.preLag); this.lagPos = 0; this.xLag = new Float32Array(N); }
  }
  instrReach() {                             // v22: does any instructive sensor contact a cell with plastic inputs?
    const rc = new Uint8Array(this.N); for (const k of this.plastic) rc[this.posts[k]] = 1;
    for (let i = 0; i < this.g.nIn; i++) if (this.instrIn[i]) for (let k = this.start[i], e = this.start[i + 1]; k < e; k++) if (this.ws[k] > 0 && rc[this.posts[k]]) return true;
    return false;
  }
  buildNp() {                                // v11: per-cell list of its plastic excitatory synapses (same order as before)
    const N = this.N, isP = this.isPlastic, w0 = this.w0, st = new Int32Array(N + 1), idx = [];
    for (let c = 0; c < N; c++) { st[c] = idx.length; for (let k = this.start[c], e = this.start[c + 1]; k < e; k++) if (isP[k] && w0[k] > 0) idx.push(k); }
    st[N] = idx.length; this.npStart = st; this.npIdx = Int32Array.from(idx);
    if (this.glia && this.glia.nT > 1) {
      const nT = this.glia.nT, pT = this.glia.postTerr, share = new Float32Array(N * nT), cnt = new Int32Array(nT);
      for (let i = 0; i < N; i++) {
        const a = st[i], e = st[i + 1]; if (e <= a) continue;
        cnt.fill(0); let tot = 0;
        for (let q = a; q < e; q++) { const tid = pT[this.posts[idx[q]]]; if (tid >= 0) { cnt[tid]++; tot++; } }
        if (tot > 0) for (let t = 0; t < nT; t++) share[i * nT + t] = cnt[t] / tot;
      }
      this.npGliaShare = share;
    } else if (this.p.grpPreNorm > 0) {
      const g = this.g, o0 = g.nIn + g.nHid, nO = g.nOut, spec = currentEnv().spec, OUT = spec && spec.outputs ? spec.outputs : null;
      const gMap = new Map(), oGrp = new Int32Array(nO);
      for (let m = 0; m < nO; m++) {
        const gn = OUT && OUT[m] && OUT[m].group ? OUT[m].group : 'out';
        let id = gMap.get(gn); if (id == null) { id = gMap.size; gMap.set(gn, id); }
        oGrp[m] = id;
      }
      if (gMap.size > 1) {
        const cellOG = new Int32Array(N).fill(0), bestW = new Float32Array(N);
        for (let k = 0; k < this.posts.length; k++) {
          const a = this.pres[k], b = this.posts[k];
          if (b >= o0) { const aw = Math.abs(w0[k]); if (aw > bestW[a]) { bestW[a] = aw; cellOG[a] = oGrp[b - o0]; } }
        }
        const nG = gMap.size, share = new Float32Array(N * nG), cnt = new Int32Array(nG);
        for (let i = 0; i < N; i++) {
          const a = st[i], e = st[i + 1]; if (e <= a) continue;
          cnt.fill(0);
          for (let q = a; q < e; q++) cnt[cellOG[this.posts[idx[q]]]]++;
          const tot = e - a;
          for (let gi = 0; gi < nG; gi++) share[i * nG + gi] = cnt[gi] / tot;
        }
        this.npOG = cellOG; this.npNG = nG; this.npShare = share;
      }
    }
  }
  trophicS() {                               // R73 trophic: per-cell 1 / (size factor of the cell's region), 1 for unscaled regions
    const N = this.N, f = new Float32Array(N).fill(1), R = this.g.regions, rg = this.g.region; if (R && rg) for (let i = 0; i < N; i++) { const r = R[rg[i]]; if (r && r.sizeF > 1) f[i] = 1 / r.sizeF; }
    return this.trF = f; }
  trophicStr() {                             // R74 trophic bit 4: the 1/f budget only for cells with a plastic output onto the striatum (reward-rule path)
    const t = this.trF || this.trophicS(), N = this.N, f = new Float32Array(N).fill(1), R = this.g.regions, rg = this.g.region, ps = this.posts, pr = this.pres, isP = this.isPlastic;
    if (R && rg) for (let k = 0; k < ps.length; k++) if (isP[k] && this.w0[k] > 0) { const r = R[rg[ps[k]]]; if (r && r.name === 'striatum') f[pr[k]] = t[pr[k]]; }
    return this.trStr = f; }
  fanEqF() {                                 // R74 trophic bit 8: step x min(1, n1x / n), n1x = the cell's 1x-equivalent plastic fan-in (an input from an f x region counts 1/f)
    const t = this.trF || this.trophicS(), N = this.N, f = new Float32Array(N).fill(1), inS = this.inStart, inE = this.inEdges, isP = this.isPlastic, w0 = this.w0, pr = this.pres;
    for (let i = this.g.nIn; i < N; i++) { let n = 0, e1 = 0; for (let q = inS[i], e = inS[i + 1]; q < e; q++) { const k = inE[q]; if (isP[k] && w0[k] > 0) { n++; e1 += t[pr[k]]; } } if (n > 0 && e1 < n) f[i] = e1 / n; }
    return this.lrF8 = f; }
  scaledRecv(st, ix) { const t = this.trophicS(), pr = this.pres, f = new Uint8Array(st.length - 1); for (let r = 0; r < f.length; r++) for (let q = st[r]; q < st[r + 1]; q++) if (t[pr[ix[q]]] < 1) { f[r] = 1; break; } return f; }
  buildPc(pl) {                              // R72 postCap: excitatory plastic inputs of this rule grouped by receiver
    const m = new Map(); for (let q = 0; q < pl.length; q++) { const k = pl[q]; if (!(this.w0[k] > 0)) continue; const i = this.posts[k]; if (!m.has(i)) m.set(i, []); m.get(i).push(k); }
    const st = [0], ix = [], c0 = []; for (const ks of m.values()) { let t = 0; for (const k of ks) { ix.push(k); t += this.w0[k]; } st.push(ix.length); c0.push(t); } this.pcStart = Int32Array.from(st); this.pcIdx = Int32Array.from(ix); this.pcW0 = Float64Array.from(c0); }
  normPre(i) {                               // plastic outgoing weights of cell i sum to preNorm
    if (this.g.gran && this.g.gran[i] && params.granLr > 0) return;   // R83b: granule outputs are outside the presynaptic budget (cerebellar rule bounds them)
    if (!this.npStart) this.buildNp();
    const ws = this.ws, wMax = params.wMax, st = this.npStart, idx = this.npIdx, a = st[i], e = st[i + 1];
    if (this.npGliaShare && this.glia && this.glia.nT > 1 && !(this.p.gliaCorr > 0 && (!(this.p.gliaFlow > 0 || this.p.oppAct > 0) || this.glia.meanGate < 0.15))) {
      const pst = this.posts, pT = this.glia.postTerr, nT = this.glia.nT, sh = this.npGliaShare, E = this.glia.E;
      const basePN = this.p.preNorm * ((params.trophic & 1) ? (this.trF || this.trophicS())[i] : (params.trophic & 4) ? (this.trStr || this.trophicStr())[i] : 1);
      for (let t = 0; t < nT; t++) {
        const target = basePN * sh[i * nT + t] * E[t]; if (target <= 0) continue;
        let s = 0; for (let q = a; q < e; q++) { const k = idx[q]; if (pT[pst[k]] === t) s += ws[k]; }
        if (s > 1e-9) { if (this.p.addNorm & 1) { const sub = []; for (let q = a; q < e; q++) { const k = idx[q]; if (pT[pst[k]] === t) sub.push(k); } this.anProj(sub, 0, sub.length, target, wMax); continue; } const f = this._nrmTick ? this.nrmF(-1e8 - (i * nT + t), target, s) : target / s; for (let q = a; q < e; q++) { const k = idx[q]; if (pT[pst[k]] === t) ws[k] = Math.min(wMax, ws[k] * f); } }
      }
      return;
    }
    if (this.npOG && this.npNG > 1) {
      const pst = this.posts, og = this.npOG, nG = this.npNG, sh = this.npShare;
      const basePN = this.p.preNorm * ((params.trophic & 1) ? (this.trF || this.trophicS())[i] : (params.trophic & 4) ? (this.trStr || this.trophicStr())[i] : 1);
      for (let gi = 0; gi < nG; gi++) {
        const target = basePN * sh[i * nG + gi]; if (target <= 0) continue;
        let s = 0; for (let q = a; q < e; q++) { const k = idx[q]; if (og[pst[k]] === gi) s += ws[k]; }
        if (s > 1e-9) { if (this.p.addNorm & 1) { const sub = []; for (let q = a; q < e; q++) { const k = idx[q]; if (og[pst[k]] === gi) sub.push(k); } this.anProj(sub, 0, sub.length, target, wMax); continue; } const f = this._nrmTick ? this.nrmF(-1 - (i * nG + gi), target, s) : target / s; for (let q = a; q < e; q++) { const k = idx[q]; if (og[pst[k]] === gi) ws[k] = Math.min(wMax, ws[k] * f); } }
      }
      return;
    }
    let s = 0;
    for (let q = a; q < e; q++) s += ws[idx[q]];
    if (s <= 0) return; let f = this.p.preNorm * ((params.trophic & 1) ? (this.trF || this.trophicS())[i] : (params.trophic & 4) ? (this.trStr || this.trophicStr())[i] : 1) / s;   // R73 trophic bit 1: a cell of a region grown f x larger has a 1/f outgoing budget (receivers share a fixed trophic supply)
    if (this.g.gran && this.g.gran[i] && params.granBud > 0) f *= params.granBud;   // R83 granBud: granule cells' plastic output budget x granBud (gentle addition to the prediction cells' input)
    if (this.p.confPow > 0) { let s2 = 0; for (let q = a; q < e; q++) { const w = ws[idx[q]]; s2 += w * w; }   // v12 confidence gain
      f *= Math.min(this.p.confMax, Math.pow((e - a) * s2 / (s * s) / this.p.confRef, this.p.confPow)); }
    if (this.trust) f *= Math.min(this.p.trustMax, Math.pow(this.trust[i] / this.p.trustRef, this.p.trustPow));   // v12 learned trust
    if (this.p.addNorm & 1) { this.anProj(idx, a, e, s * f, wMax); return; }
    if (this.cpAct && this.cpScale(idx, a, e, s * f, wMax)) return;
    if (this._nrmTick) f = this.nrmF(i, s * f, s);   // canary normStr/normTau (off: never reached)
    for (let q = a; q < e; q++) { const k = idx[q]; ws[k] = Math.min(wMax, ws[k] * f); }
  }
  cpSnap(pl) { if (!this.cp) { const n = this.ws.length; this.cp = { tr: new Float32Array(n), pi: new Float32Array(n), snap: new Float32Array(n), dc: this.p.credProt > 0 ? Math.exp(-1 / this.p.credProt) : 0, K: this.p.credProtK > 0 ? +this.p.credProtK : 2 }; }
    const ws = this.ws, sn = this.cp.snap; for (let q = 0; q < pl.length; q++) { const k = pl[q]; sn[k] = ws[k]; } return sn; }
  anProj(ix, a, e, T, wMax) { const ws = this.ws;
    for (let it = 0; it < 12; it++) { let t = 0; for (let q = a; q < e; q++) t += ws[ix[q]]; const ex = t - T; if (Math.abs(ex) <= 1e-7 * Math.max(1, T)) return;
      let n = 0; for (let q = a; q < e; q++) { const w = ws[ix[q]]; if (ex > 0 ? w > 0 : w < wMax) n++; } if (!n) return; const dl = ex / n;
      for (let q = a; q < e; q++) { const k = ix[q], w = ws[k]; if (ex > 0 ? w > 0 : w < wMax) { const v = w - dl; ws[k] = v < 0 ? 0 : v > wMax ? wMax : v; } } } }
  sfInit() {
    const g = this.g, N = this.N, o0 = g.nIn + g.nHid, nO = g.nOut, spec = currentEnv().spec, OUT = spec && spec.outputs ? spec.outputs : null;
    const side = new Int8Array(nO);
    for (let m = 0; m < nO; m++) { const p = OUT && OUT[m] && OUT[m].pos; if (!p || Math.abs(p[0]) <= 0.05) continue;
      for (let j = 0; j < nO; j++) if (j !== m && OUT[j] && OUT[j].pos) { const q = OUT[j].pos; if (Math.abs(q[1] - p[1]) < 0.2 && Math.abs(q[0] + p[0]) < 0.2) { side[m] = p[0] > 0 ? 1 : -1; break; } } }
    const tOut = new Int32Array(N).fill(-1), tSg = new Int8Array(N), best = new Float32Array(N);
    for (let k = 0; k < this.posts.length; k++) { const a = this.pres[k], b = this.posts[k]; if (b < o0 || a >= o0) continue;
      const w = this.w0[k], aw = Math.abs(w); if (aw > best[a]) { best[a] = aw; tOut[a] = b - o0; tSg[a] = w > 0 ? 1 : -1; } }
    const pl = this.plastic, cnt = new Int32Array(N + 1);
    for (let q = 0; q < pl.length; q++) { const k = pl[q]; if (this.w0[k] > 0) cnt[this.pres[k] + 1]++; }
    for (let i = 0; i < N; i++) cnt[i + 1] += cnt[i];
    const K = new Int32Array(cnt[N]), S = new Int8Array(cnt[N]), f = Int32Array.from(cnt);
    for (let q = 0; q < pl.length; q++) { const k = pl[q]; if (!(this.w0[k] > 0)) continue; const i = this.pres[k], j = this.posts[k], m = tOut[j];
      const at = f[i]++; K[at] = k; S[at] = m >= 0 ? tSg[j] * side[m] : 0; }
    const live = []; for (let i = 0; i < N; i++) { let hp = 0, hn = 0; for (let a = cnt[i]; a < cnt[i + 1]; a++) { if (S[a] > 0) hp = 1; else if (S[a] < 0) hn = 1; } if (hp || hn) if (cnt[i + 1] - cnt[i] >= 2) live.push(i); }
    this.sf = { st: cnt, K, S, live: Int32Array.from(live), tgt: new Float64Array(N), f: Math.min(1, +this.p.steerFree) };
  }
  sfMark() { if (!this.sf) this.sfInit(); const sf = this.sf, ws = this.ws, st = sf.st, K = sf.K, S = sf.S, L = sf.live;
    if (this.p.steerFreeRpe > 0) { if (!sf.fr) { const N = this.N; sf.fr = new Float32Array(N).fill(sf.f); sf.mx = new Float64Array(N); sf.mxd = new Float64Array(N); sf.md = 0;
        sf.rd = Math.exp(-1 / (this.p.steerFreeTau > 0 ? this.p.steerFreeTau : 1000)); sf.rk = +this.p.steerFreeRpe; }
      const d = sf.rd, a = 1 - d, dl = Math.abs(this.delta || 0), xP = this.xPre, gP = this.fastE ? this.pG : 1; sf.md = sf.md * d + a * dl;
      for (let n = 0; n < L.length; n++) { const i = L[n], x = xP[i] * gP; sf.mx[i] = sf.mx[i] * d + a * x; sf.mxd[i] = sf.mxd[i] * d + a * x * dl;
        const den = sf.mx[i] * sf.md, lift = den > 1e-12 ? sf.mxd[i] / den : 1; sf.fr[i] = sf.f / (1 + sf.rk * (lift > 1 ? lift - 1 : 0)); } }
    for (let n = 0; n < L.length; n++) { const i = L[n]; let s = 0; for (let a = st[i]; a < st[i + 1]; a++) s += S[a] * ws[K[a]]; sf.tgt[i] = s; } }
  sfRestore() { const sf = this.sf; if (!sf) return; const ws = this.ws, st = sf.st, K = sf.K, S = sf.S, L = sf.live, wMax = params.wMax, fr = sf.f;
    for (let n = 0; n < L.length; n++) { const i = L[n], a0 = st[i], a1 = st[i + 1]; let sw = 0, ss = 0, s2 = 0;
      for (let a = a0; a < a1; a++) { const w = ws[K[a]], sg = S[a]; sw += w; ss += sg * w; s2 += sg * sg * w; }
      if (!(sw > 1e-9)) continue; const m = ss / sw, V = s2 - ss * ss / sw; if (!(V > 1e-9)) continue;
      let lam = (sf.fr ? sf.fr[i] : fr) * (sf.tgt[i] - ss) / V; if (lam === 0) continue;
      let lo = -Infinity, hi = Infinity; for (let a = a0; a < a1; a++) { const d = S[a] - m; if (d > 1e-9) { lo = Math.max(lo, -0.98 / d); } else if (d < -1e-9) { hi = Math.min(hi, 0.98 / -d); } }
      if (lam < lo) lam = lo; if (lam > hi) lam = hi;
      for (let a = a0; a < a1; a++) { const k = K[a]; ws[k] = Math.min(wMax, ws[k] * (1 + lam * (S[a] - m))); } } }
  tpInit(pl) {
    const ae = this.ae, n = ae.pre.length, N = this.N, K = new Int32Array(n);
    for (let q = 0; q < pl.length; q++) { const ai = ae.qToI[q]; if (ai >= 0) K[ai] = pl[q]; }
    const cnt = new Int32Array(N + 1); for (let i = 0; i < n; i++) cnt[ae.post[i] + 1]++; for (let i = 0; i < N; i++) cnt[i + 1] += cnt[i];
    const R = new Int32Array(n), f = Int32Array.from(cnt); for (let i = 0; i < n; i++) R[f[ae.post[i]]++] = i;
    const seen = new Uint8Array(N), P = []; for (let i = 0; i < n; i++) if (!seen[ae.pre[i]]) { seen[ae.pre[i]] = 1; P.push(ae.pre[i]); }
    this.tp = { k: K, wt: new Float64Array(n), d: new Float64Array(n), w: new Float64Array(n), pw: new Float64Array(n), g: new Float64Array(n).fill(1),
      rs: cnt, R, P: Int32Array.from(P), vb: new Float64Array(N), ss: null, S: null, D: new Float64Array(N * this.g.nOut), nI: new Int32Array(N), gP: new Float64Array(N) };
    return this.tp;
  }
  tpGate(slow, out) {
    const tp = this.tp, ae = this.ae, p = this.p, n = tp.k.length, S0 = +p.tagReach, rp = p.tagReachP > 0 ? +p.tagReachP : 2, nO = this.g.nOut, D = tp.D, nI = tp.nI, gP = tp.gP, P = tp.P, gm = ae.gMem; let wb = 0;
    for (let j = 0; j < P.length; j++) { const pr = P[j]; nI[pr] = 0; for (let m = 0; m < nO; m++) D[pr * nO + m] = 0; }
    for (let i = 0; i < n; i++) { const w = Math.abs(slow ? tp.w[i] - tp.wt[i] : tp.w[i]), pr = ae.pre[i]; wb += w; D[pr * nO + ae.mOut[i]] += ae.sg[i] * w; nI[pr]++; }
    wb = wb / n;
    for (let j = 0; j < P.length; j++) { const pr = P[j]; let S = 0;
      for (let gi = 0; gi < gm.length; gi++) { const mem = gm[gi]; if (mem.length < 2) continue; let mx = -1e30, mn = 1e30; for (let a = 0; a < mem.length; a++) { const v = D[pr * nO + mem[a]]; if (v > mx) mx = v; if (v < mn) mn = v; } S += mx - mn; }
      S = wb > 1e-12 ? S / (nI[pr] * wb) : 0; const x = S / S0; gP[pr] = 1 / (1 + (rp === 2 ? x * x : Math.pow(x, rp))); }
    for (let i = 0; i < n; i++) out[i] = gP[ae.pre[i]];
  }
  tpCommit(g, mul) {
    const tp = this.tp, ae = this.ae, n = tp.k.length, v0 = +this.p.tagCommit, P = tp.P, N = this.N, per = this.p.tagCommitM > 0, nO = this.g.nOut;
    if (!tp.wb) { tp.wb = Float64Array.from(tp.w); let sm = 0; for (let i = 0; i < n; i++) sm += Math.abs(tp.w[i]); tp.wbm = n ? sm / n : 0; tp.cv = new Float64Array(per ? N * nO : N); tp.cn = new Int32Array(N); tp.cg = new Float64Array(N); }
    const cv = tp.cv, cn = tp.cn, cg = tp.cg, wb = tp.wb, sg = ae.sg, pre = ae.pre, mo = ae.mOut;
    cv.fill(0); cn.fill(0);
    for (let i = 0; i < n; i++) { const pr = pre[i], d = sg[i] * (tp.w[i] - tp.wt[i] - wb[i]); if (per) cv[pr * nO + mo[i]] += d; else cv[pr] += d; cn[pr]++; }
    const den = tp.wbm > 1e-12 ? tp.wbm : 1;
    for (let j = 0; j < P.length; j++) { const pr = P[j]; let v = 0; if (per) { for (let m = 0; m < nO; m++) v += Math.abs(cv[pr * nO + m]); } else v = Math.abs(cv[pr]); const x = cn[pr] ? v / (cn[pr] * den) / v0 : 0; cg[pr] = 1 / (1 + x * x); }
    if (mul) { for (let i = 0; i < n; i++) g[i] *= cg[pre[i]]; } else { for (let i = 0; i < n; i++) g[i] = cg[pre[i]]; }
  }
  tpAgreeS() {
    const tp = this.tp, ae = this.ae, n = tp.k.length, N = this.N, nO = this.g.nOut, ws = this.ws, K = tp.k;
    if (!tp.asT) { tp.asT = new Float64Array(N * nO); tp.asP = new Float64Array(N * nO); tp.asG = new Float64Array(N); tp.asA = Math.exp(-1 / Math.max(1, +this.p.tagAgreeS)); }
    const T = tp.asT, Pn = tp.asP, G = tp.asG, a = tp.asA, P = tp.P, pre = ae.pre, sg = ae.sg, mo = ae.mOut;
    for (let j = 0; j < P.length; j++) { const o = P[j] * nO; for (let m = 0; m < nO; m++) { T[o + m] *= a; Pn[o + m] *= a; } }
    for (let i = 0; i < n; i++) { const x = pre[i] * nO + mo[i]; T[x] += sg[i] * tp.d[i]; Pn[x] += sg[i] * (ws[K[i]] - tp.w[i]); }
    for (let j = 0; j < P.length; j++) { const pr = P[j], o = pr * nO; let dt = 0; for (let m = 0; m < nO; m++) dt += T[o + m] * Pn[o + m]; G[pr] = dt > 0 ? 1 : 0; }
    return G;
  }
  tpMid() {
    const tp = this.tp, coh = this.p.tpCoh > 0 ? (tp.coh || (tp.coh = { m1: new Float64Array(tp.k.length), m2: new Float64Array(tp.k.length), a: 1 / Math.max(1, +this.p.tpCoh), p: this.p.tpCohAll > 0, p1: new Float64Array(tp.k.length), p2: new Float64Array(tp.k.length) })) : null, vz = this.p.tpVZ > 0 ? (tp.pt || (tp.pt = new Float64Array(tp.k.length))) : null, ws = this.ws, w0 = this.w0, K = tp.k, n = K.length, p = this.p, sc = p.lr * +p.tagPool, all = p.tpAll > 0, fa = Math.min(1, +p.tpAll || 0), g = tp.g;
    if (!tp.g2) tp.g2 = p.tpSlow === 2 ? new Float64Array(n).fill(1) : g;
    const g2 = tp.g2;
    if (p.tagReach > 0) { this.tpGate(p.tpSlow === 1, g); if (p.tpSlow === 2) this.tpGate(true, g2); }
    if (p.tagCommit > 0) this.tpCommit(g, p.tagReach > 0);
    const agS = p.tagAgreeS > 0 ? this.tpAgreeS() : null, aPre = agS ? this.ae.pre : null;
    const m0 = this.mods ? this.mods[0] : 0; if (p.tagBase > 0 && m0 !== 0) { const eta = +p.tagBase, xP = this.xPre, gPr = this.fastE ? this.pG : 1, P = tp.P, vb = tp.vb; for (let j = 0; j < P.length; j++) { const pr = P[j]; let x = xP[pr] * gPr; if (x > 1) x = 1; if (x > 0) vb[pr] += eta * x * (m0 - vb[pr]); } }
    for (let i = 0; i < n; i++) { const k = K[i], gi = g[i], dPl = ws[k] - tp.w[i]; let hi = fa * g2[i]; if (coh && coh.p && dPl !== 0) { coh.p1[i] += coh.a * (dPl - coh.p1[i]); coh.p2[i] += coh.a * (Math.abs(dPl) - coh.p2[i]); const cp = coh.p2[i] > 1e-12 ? Math.abs(coh.p1[i]) / coh.p2[i] : 0; hi *= cp * cp; } let pw = sc * gi * tp.d[i], sl = dPl; if (p.tagAgree > 0 && !(tp.d[i] * dPl > 0)) pw = 0; if (agS && agS[aPre[i]] === 0) pw = 0; if ((p.tagView === 1 || p.tagView === 2) && m0 < 0 && this.ae.lat && this.ae.lat[i] !== 0 && tp.d[i] * this.ae.lat[i] > 0) pw = 0; if (coh && tp.d[i] !== 0) { const dv = tp.d[i]; coh.m1[i] += coh.a * (dv - coh.m1[i]); coh.m2[i] += coh.a * (Math.abs(dv) - coh.m2[i]); const c = coh.m2[i] > 1e-12 ? Math.abs(coh.m1[i]) / coh.m2[i] : 0; pw *= c * c; } if (vz) vz[i] = pw; if (all) { pw += hi * dPl; sl = (1 - hi) * dPl; }
      tp.pw[i] = pw; tp.d[i] = all ? hi * dPl : 0; let v = tp.w[i] - tp.wt[i] + sl; if (w0[k] > 0 && v < 0) v = 0; else if (w0[k] < 0 && v > 0) v = 0; ws[k] = v; }
  }
  tpPost(cO) {
    const tp = this.tp, ws = this.ws, w0 = this.w0, K = tp.k, n = K.length, pw = tp.pw, wMax = params.wMax, f = Math.min(1, +this.p.tpRZ || 0), fs = Math.min(1, +this.p.tpSZ || 0);
    if ((this.p.tpVZ > 0 || fs > 0 || this.p.tpCons > 0) && !tp.ss) { const N = this.N, pre = this.ae.pre, c = new Int32Array(N + 1); for (let i = 0; i < n; i++) c[pre[i] + 1]++; for (let i = 0; i < N; i++) c[i + 1] += c[i]; const S = new Int32Array(n), o = Int32Array.from(c); for (let i = 0; i < n; i++) S[o[pre[i]]++] = i; tp.ss = c; tp.S = S; }
    const zs = A => {
    if (fs > 0) { if (!tp.ss) { const N = this.N, pre = this.ae.pre, c = new Int32Array(N + 1); for (let i = 0; i < n; i++) c[pre[i] + 1]++; for (let i = 0; i < N; i++) c[i + 1] += c[i]; const S = new Int32Array(n), o = Int32Array.from(c); for (let i = 0; i < n; i++) S[o[pre[i]]++] = i; tp.ss = c; tp.S = S; }
      const c = tp.ss, S = tp.S; for (let j = 0; j < this.N; j++) { const a = c[j], e = c[j + 1]; if (e - a < 2) continue; let m = 0; for (let x = a; x < e; x++) m += A[S[x]]; m = fs * m / (e - a); if (m !== 0) for (let x = a; x < e; x++) A[S[x]] -= m; } }
    if (f > 0) { const rs = tp.rs, R = tp.R, wg = this.p.tpAll > 0 ? (tp.g2 || tp.g) : tp.g; for (let j = 0; j < this.N; j++) { const a = rs[j], e = rs[j + 1]; if (e - a < 2) continue; let m = 0, gs = 0; for (let x = a; x < e; x++) { m += A[R[x]]; gs += wg[R[x]]; } if (gs < 1e-9) continue; m = f * m / gs; if (m !== 0) for (let x = a; x < e; x++) A[R[x]] -= m * wg[R[x]]; } }
    };
    zs(pw); if (this.p.tpVZ > 0 && tp.pt) zs(tp.pt);
    if (this.p.tpVZ > 0 && tp.pt) { const fv = Math.min(1, +this.p.tpVZ), c = tp.ss, S = tp.S, sg = this.ae.sg, pt = tp.pt;
      for (let j = 0; j < this.N; j++) { const a = c[j], e = c[j + 1]; if (e - a < 2) continue; let m = 0; for (let x = a; x < e; x++) { const i = S[x]; m += sg[i] * pt[i]; } m = fv * m / (e - a); if (m !== 0) for (let x = a; x < e; x++) { const i = S[x]; pw[i] -= sg[i] * m; } } }
    if (this.p.tpDecay > 0) { const dk = Math.min(1, +this.p.tpDecay), wt = tp.wt; for (let i = 0; i < n; i++) pw[i] -= dk * wt[i]; }
    if (this.p.tpCons > 0) { if (!tp.ss) { const N = this.N, pre = this.ae.pre, c = new Int32Array(N + 1); for (let i = 0; i < n; i++) c[pre[i] + 1]++; for (let i = 0; i < N; i++) c[i + 1] += c[i]; const S = new Int32Array(n), o = Int32Array.from(c); for (let i = 0; i < n; i++) S[o[pre[i]]++] = i; tp.ss = c; tp.S = S; }
      if (!tp.tn) { tp.tn = new Float64Array(n); tp.to = new Float64Array(n); } const tn = tp.tn, to = tp.to;
      for (let i = 0; i < n; i++) { const k = K[i], o = ws[k] + tp.wt[i]; let t = o + pw[i]; if (w0[k] > 0) t = t < 0 ? 0 : t > wMax ? wMax : t; else t = t > 0 ? 0 : t < -wMax ? -wMax : t; to[i] = o; tn[i] = t; }
      const c = tp.ss, S = tp.S; for (let j = 0; j < this.N; j++) { const a = c[j], e = c[j + 1]; if (e - a < 1) continue; let so = 0, sn = 0; for (let x = a; x < e; x++) { const i = S[x]; if (w0[K[i]] > 0) { so += to[i]; sn += tn[i]; } } if (sn <= 1e-12 || so === sn) continue; if (this.p.tpCons >= 3) { const E = sn - so; if (E <= 0) continue; let P = 0; for (let x = a; x < e; x++) { const i = S[x]; if (w0[K[i]] > 0 && tn[i] > to[i]) P += tn[i] - to[i]; } if (P <= 1e-12) continue; const rr = Math.min(1, E / P); for (let x = a; x < e; x++) { const i = S[x]; if (w0[K[i]] > 0 && tn[i] > to[i]) tn[i] = to[i] + (tn[i] - to[i]) * (1 - rr); } continue; }
        if (this.p.tpCons >= 2) { const f2 = so / sn; for (let x = a; x < e; x++) { const i = S[x]; if (w0[K[i]] > 0) { let t = tn[i] * f2; if (t > wMax) t = wMax; tn[i] = t; } } continue; }
        for (let it = 0; it < 4; it++) { let ex = 0, na = 0; for (let x = a; x < e; x++) { const i = S[x]; if (w0[K[i]] > 0) { ex += tn[i]; if (tn[i] > 0 && tn[i] < wMax) na++; } } ex -= so; if (Math.abs(ex) < 1e-9 || na === 0) break; const dd = ex / na; for (let x = a; x < e; x++) { const i = S[x]; if (w0[K[i]] > 0 && tn[i] > 0 && tn[i] < wMax) { let t = tn[i] - dd; t = t < 0 ? 0 : t > wMax ? wMax : t; tn[i] = t; } } } }
      for (let i = 0; i < n; i++) { const k = K[i], sl = ws[k], t = tn[i]; tp.wt[i] = t - sl; ws[k] = t; if (cO) cO.dl[k] += t - to[i] - tp.d[i]; tp.d[i] = 0; }
      return; }
    for (let i = 0; i < n; i++) { const k = K[i], sl = ws[k], old = sl + tp.wt[i]; let t = old + pw[i];
      if (w0[k] > 0) t = t < 0 ? 0 : t > wMax ? wMax : t; else t = t > 0 ? 0 : t < -wMax ? -wMax : t;
      tp.wt[i] = t - sl; ws[k] = t; if (cO) cO.dl[k] += t - old - tp.d[i]; tp.d[i] = 0; }
  }
  rzApply(pl, sn, cO) {
    if (!this.rz) { const N = this.N, cnt = new Int32Array(N + 1); for (let q = 0; q < pl.length; q++) { const k = pl[q]; if (this.w0[k] > 0) cnt[this.posts[k] + 1]++; }
      for (let i = 0; i < N; i++) cnt[i + 1] += cnt[i]; const K = new Int32Array(cnt[N]), f = Int32Array.from(cnt);
      for (let q = 0; q < pl.length; q++) { const k = pl[q]; if (this.w0[k] > 0) K[f[this.posts[k]]++] = k; }
      const L = []; for (let i = 0; i < N; i++) if (cnt[i + 1] - cnt[i] >= 2) L.push(i); this.rz = { st: cnt, K, L: Int32Array.from(L), f: Math.min(1, +this.p.recvZeroSum) }; }
    const rz = this.rz, ws = this.ws, st = rz.st, K = rz.K, fr = rz.f;
    for (let n = 0; n < rz.L.length; n++) { const j = rz.L[n], a = st[j], e = st[j + 1]; let m = 0; for (let x = a; x < e; x++) { const k = K[x]; m += ws[k] - sn[k]; } m = fr * m / (e - a); if (m === 0) continue;
      for (let x = a; x < e; x++) { const k = K[x], old = ws[k]; let w = old - m; if (w < 0) w = 0; ws[k] = w; if (cO) cO.dl[k] += w - old; } } }
  ccGate(pl, sn, cO) { const c = this.cp; if (!c.m1) { const n = this.ws.length; c.m1 = new Float32Array(n); c.m2 = new Float32Array(n); c.dcc = Math.exp(-1 / this.p.credCons); c.pw = this.p.credConsP > 0 ? +this.p.credConsP : 1; }
    const ws = this.ws, m1 = c.m1, m2 = c.m2, d = c.dcc, pw = c.pw;
    for (let q = 0; q < pl.length; q++) { const k = pl[q], dw = ws[k] - sn[k]; if (dw === 0) { m1[k] *= d; m2[k] *= d; continue; }
      const r0 = m2[k] > 1e-12 ? Math.abs(m1[k]) / m2[k] : 0, rho = pw === 1 ? r0 : Math.pow(r0, pw);
      ws[k] = sn[k] + rho * dw; if (cO) cO.dl[k] -= (1 - rho) * dw;
      m1[k] = m1[k] * d + (1 - d) * dw; m2[k] = m2[k] * d + (1 - d) * Math.abs(dw); } }
  cpTrack(pl, sn) { const c = this.cp, tr = c.tr, pi = c.pi, ws = this.ws, dc = c.dc, K2 = c.K * c.K; let m = 0;
    for (let q = 0; q < pl.length; q++) { const k = pl[q]; tr[k] = tr[k] * dc + (ws[k] - sn[k]); m += Math.abs(tr[k]); }
    m /= Math.max(1, pl.length); if (!(m > 1e-12)) { for (let q = 0; q < pl.length; q++) pi[pl[q]] = 0; return; }
    for (let q = 0; q < pl.length; q++) { const k = pl[q], z = Math.abs(tr[k]) / m, z2 = z * z; pi[k] = z2 / (z2 + K2); } }
  cpScale(ix, a, e, T, wMax) {   // move the set's total to T, taking the change from unprotected synapses first; false = impossible (caller scales plainly)
    const ws = this.ws, pi = this.cp.pi; let P = 0, U = 0;
    for (let q = a; q < e; q++) { const k = ix[q], w = ws[k]; P += pi[k] * w; U += (1 - pi[k]) * w; }
    if (!(U > 1e-9)) return false; const g = (T - P) / U; if (!(g >= 0)) return false;
    for (let q = a; q < e; q++) { const k = ix[q]; ws[k] = Math.min(wMax, ws[k] * (pi[k] + (1 - pi[k]) * g)); }
    return true; }
  // v12: each cell with plastic outputs and a recent (lagged) pre-trace scores the share of its output weight on
  // cells now in a teacher plateau, and keeps a pre-trace weighted running mean of it (window up to trustN events).
  updateTrust() {
    if (!this.npStart) this.buildNp();
    const N = this.N, st = this.npStart, idx = this.npIdx, ws = this.ws, posts = this.posts, plat = this.plat, xT = this.xLag || this.xPre, tr = this.trust, tw = this.trustW, tN = this.p.trustN, xg = this.fastE ? (this.xLag ? this.xG : this.pG) : 1;
    for (let c = 0; c < N; c++) { const a = st[c], e = st[c + 1]; if (e === a) continue; const x = xT[c] * xg; if (x < 0.01) continue;
      let s = 0, h = 0; for (let q = a; q < e; q++) { const k = idx[q], w = ws[k]; s += w; if (plat[posts[k]] > 0) h += w; }
      if (s <= 0) continue; tw[c] += x; const r = Math.min(1, x / Math.min(tw[c], tN)); tr[c] += r * (h / s - tr[c]);
      if (this.p.preNorm > 0) this.normPre(c); }
  }
  // v13: propagation with the receiver pool: plastic input to receivers gets divisive normalisation, receiver spikes feed
  // a shared inhibitory pool, receivers get membrane noise. Non-receiver input is propagated exactly as usual.
  initRcv() {
    const N = this.N, isR = new Uint8Array(N); for (let k = 0; k < this.posts.length; k++) if (this.isPlastic[k] && this.w0[k] > 0 && !this.granIsoK(k)) isR[this.posts[k]] = 1;
    const list = []; for (let i = 0; i < N; i++) if (isR[i]) list.push(i);
    this.rcv = Int32Array.from(list); this.isRcv = isR; this.synP = new Float32Array(N); this.poolTr = 0;
    const P = this.posts, isP = this.isPlastic, toR = new Uint8Array(P.length); for (let k = 0; k < P.length; k++) toR[k] = isP[k] && isR[P[k]] ? 1 : 0;
    this.toRcv = toR;   // perf: per-synapse "plastic synapse onto a receiver" flag (isPlastic/isRcv are fixed after construction)
    if (!globalThis.__bbSlow) {   // R65: syn and synP are two halves of one buffer; each synapse's target slot precomputed (branch-free, same additions in the same order)
      const buf = new Float32Array(2 * N); buf.set(this.syn); this.syn = buf.subarray(0, N); this.synP = buf.subarray(N, 2 * N); this.synBuf = buf;
      const tg = new Int32Array(P.length); for (let k = 0; k < P.length; k++) tg[k] = toR[k] ? N + P[k] : P[k]; this.synTgt = tg; }
    this.rcvRng = mulberry32(0x5eed1 ^ this.g.N); this.dPool = this.p.rcvInhTau > 0 ? Math.exp(-1 / this.p.rcvInhTau) : 0;
  }
  propagateRcv(spk, nSpk) {
    const start = this.start, posts = this.posts, ws = this.ws, syn = this.syn, toR = this.toRcv, isR = this.isRcv, sP = this.synP, R = this.rcv, p = this.p;
    let nR = 0;
    if (this.attnCell) {
      const aC = this.attnCell, isP = this.isPlastic;
      if (this.synTgt) { const buf = this.synBuf, tg = this.synTgt; for (let s = 0; s < nSpk; s++) { const i = spk[s], g = aC[i]; if (isR[i]) nR++;
        for (let k = start[i], e = start[i + 1]; k < e; k++) buf[tg[k]] += isP[k] ? ws[k] * g : ws[k]; } }
      else for (let s = 0; s < nSpk; s++) { const i = spk[s], g = aC[i]; if (isR[i]) nR++;
        for (let k = start[i], e = start[i + 1]; k < e; k++) { const j = posts[k], w = isP[k] ? ws[k] * g : ws[k]; if (toR[k]) sP[j] += w; else syn[j] += w; } }
    } else if (this.synTgt) { const buf = this.synBuf, tg = this.synTgt; for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (isR[i]) nR++;
      for (let k = start[i], e = start[i + 1]; k < e; k++) buf[tg[k]] += ws[k]; } }
    else for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (isR[i]) nR++;
      for (let k = start[i], e = start[i + 1]; k < e; k++) { const j = posts[k]; if (toR[k]) sP[j] += ws[k]; else syn[j] += ws[k]; } }
    let f = 1;
    if (p.rcvDiv > 0) { let S = 0; for (let q = 0; q < R.length; q++) S += sP[R[q]]; f = p.rcvDiv * R.length / (p.rcvSig + S); }
    this.poolTr = this.poolTr * this.dPool + nR; const inh = p.rcvInh * this.poolTr;
    const sd = p.rcvNoise, rng = this.rcvRng;
    for (let q = 0; q < R.length; q++) { const j = R[q]; let x = sP[j] * f - inh;
      if (sd > 0) { const u = rng() || 1e-12, v = rng(); x += sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283185307 * v); }
      syn[j] += x; sP[j] = 0; }
  }
  initDt(f) {                                // R68: a substep lasts f reference substeps: leaks / decays ^ f, time constants and durations / f
    const g = this.g; this.dtF = f; this.L = Math.pow(params.leak, f); this.td = Math.pow(params.traceDecay, f); this.t7 = Math.pow(0.7, f);
    this.gl = g.leak ? Float32Array.from(g.leak, l => Math.pow(l, f)) : null;
  }
  dtScalePl(p) {                             // (rates per substep x f, mV per substep x f, noise sd per substep x sqrt f, durations in substeps / f)
    const f = this.dtF, D = x => Math.max(1, Math.round(x / f));
    for (const k of ['tauPre', 'tauPost', 'tauElig', 'tauElig2', 'actNoiseTau']) p[k] = p[k] / f;
    for (const k of ['rcvInhTau', 'regInhTau']) if (p[k] > 0) p[k] = p[k] / f;
    for (const k of ['plateau', 'trustDelay', 'teachAHPDur']) p[k] = D(p[k]);
    if (p.preLag > 0) p.preLag = D(p.preLag);
    for (const k of ['rcvRate', 'mixRate', 'hidRate']) p[k] = p[k] * f;
    p.teachAHP *= f; p.actNoise *= Math.sqrt(f);
  }
  setPlasticityConsts() {
    const p = Object.assign({}, PL_DEFAULTS, this.g.pl); if (this.dtF) this.dtScalePl(p);
    this.p = p; this.dPre = Math.exp(-1 / p.tauPre); this.dPost = Math.exp(-1 / p.tauPost);
    this.dElig = Math.exp(-1 / p.tauElig); this.dElig2 = (p.eligMix > 0 || p.eligGate > 0) ? Math.exp(-1 / p.tauElig2) : 0;   this.dMods = this.chs.map(c => Math.exp(-1 / c.tauMod));
  }
  actClsF() { const g = this.g, N = this.N, m = new Map(), c = new Uint16Array(N);   // R78c: presynaptic class id (region x cell type; mixing cells their own class)
    for (let i = 0; i < N; i++) { const key = (g.region ? g.region[i] : 0) * 4096 + (g.mix && g.mix[i] ? 4095 : (g.cellType ? g.cellType[i] : 0)); if (!m.has(key)) m.set(key, m.size); c[i] = m.get(key); }
    this.actNC = m.size; this.actCls = c; return c; }
  fanLrF(fR) { const N = this.N, f = new Float32Array(N).fill(1), ipS = this.ipStart, inS = this.inStart, inE = this.inEdges, isP = this.isPlastic, w0 = this.w0;   // R71 fanRef
    for (let i = this.g.nIn; i < N; i++) { let n = 0; if (ipS) n = ipS[i + 1] - ipS[i]; else for (let q = inS[i], e = inS[i + 1]; q < e; q++) { const k = inE[q]; if (isP[k] && w0[k] > 0) n++; } if (n > fR) f[i] = fR / n; }
    this.lrFR = fR; return f; }
  get learning() { return params.plasticity && this.plastic.length > 0 && this.p.lr > 0; }
  // One neural sub-step. Uses this.ext as external current.
  step() {
    if (this.ds && !this.ds.in) return this.dsStep();
    if (this.fastE) return this.stepFast();
    const N = this.N, v = this.v, syn = this.syn, ext = this.ext, sp = this.spiked,
          th = this.thr || this.g.thresh, tr = this.trace, td = this.dtF ? this.td : params.traceDecay;   // (v15: own thresholds if adaptive)
    if (this.cg) this.chunkGateStep(syn, null);
    if (this.mDel) {
      const md = this.mDel, off = md.slot * N, buf = md.buf;
      for (let i = 0; i < N; i++) { const d = buf[off + i]; if (d !== 0) { syn[i] += d; buf[off + i] = 0; } }
    }
    const L = this.dtF ? this.L : params.leak, slow = this.g.slow, gl = this.dtF ? this.gl : this.g.leak;
    const spk = this.spk; let nSpk = 0;   // v11: list of this substep's spikes (ascending), for event-driven propagation
    for (let i = 0; i < N; i++) {
      let x = v[i] + syn[i] + ext[i];                        // receive_input
      const leak = slow && slow[i] ? gl[i] : L;              // slow-leak (memory) cells keep their own leak
      x = V_REST + (x - V_REST) * leak;                      // update_and_leak
      if (x >= th[i]) { v[i] = V_REST; sp[i] = 1; spk[nSpk++] = i; tr[i] = tr[i] * td + 1; }
      else { sp[i] = 0; v[i] = x < V_FLOOR ? V_FLOOR : x; tr[i] = tr[i] * td; }
      syn[i] = 0;
    }
    this.spikeCount += nSpk; this.nSpk = nSpk;
    if ((params.sfa > 0 || params.stdU > 0) && !(params.fatGen > 0 && params.plasticity)) this.fatigue(spk, nSpk, syn, this.fDense ? null : this.mk);   // R81 firing fatigue (off by default)
    const start = this.start, posts = this.posts, ws = this.ws;
    if (this.rcv) this.propagateRcv(spk, nSpk);   // v13 receiver-pool mechanisms (off by default)
    else if (this.mDel) {
      const md = this.mDel, dInt = md.dInt, buf = md.buf, sl = md.slot, eta = this.p.myelinDelay > 0 ? this.p.myelinDelay : 0;
      const aC = this.attnCell, isP = this.isPlastic;
      if (aC) {
        for (let s = 0; s < nSpk; s++) {
          const i = spk[s], g = aC[i];
          for (let k = start[i], e = start[i + 1]; k < e; k++) {
            const d = dInt[k], w = isP[k] ? ws[k] * g : ws[k];
            if (d <= 1) syn[posts[k]] += w;
            else buf[((sl + d) & 15) * N + posts[k]] += w;
          }
        }
      } else {
        for (let s = 0; s < nSpk; s++) {
          const i = spk[s];
          for (let k = start[i], e = start[i + 1]; k < e; k++) {
            const d = dInt[k];
            if (d <= 1) syn[posts[k]] += ws[k];
            else buf[((sl + d) & 15) * N + posts[k]] += ws[k];
          }
        }
      }
      if (eta > 0 && params.plasticity) {
        const inS = this.inStart, inE = this.inEdges, pres = this.pres, isP = this.isPlastic, dF = md.dF, last = md.lastSpk, now = md.sub, maxD = md.maxD;
        for (let s = 0; s < nSpk; s++) {
          const j = spk[s];
          for (let q = inS[j], e = inS[j + 1]; q < e; q++) {
            const k = inE[q]; if (!isP[k]) continue;
            const tPre = last[pres[k]]; if (tPre < 0) continue;
            const err = now - (tPre + dF[k]);
            if (err !== 0 && err >= -8 && err <= 8) {
              const nd = clamp(dF[k] + eta * (err > 0 ? 1 : -1), 1, maxD);
              dF[k] = nd; dInt[k] = Math.round(nd);
            }
          }
        }
      }
      for (let s = 0; s < nSpk; s++) md.lastSpk[spk[s]] = md.sub;
      md.slot = (sl + 1) & 15; md.sub++;
    }
    else if (this.attnCell) { const aC = this.attnCell, isP = this.isPlastic; for (let s = 0; s < nSpk; s++) { const i = spk[s], g = aC[i];
      for (let k = start[i], e = start[i + 1]; k < e; k++) syn[posts[k]] += isP[k] ? ws[k] * g : ws[k];
    } }
    else for (let s = 0; s < nSpk; s++) { const i = spk[s];
      for (let k = start[i], e = start[i + 1]; k < e; k++) syn[posts[k]] += ws[k];
    }
    if (this.rhList && params.plasticity) { const L = this.rhList, h = this.p.rcvHomeo, r0 = this.p.rcvRate, thr = this.thr; for (let q = 0; q < L.length; q++) { const i = L[q]; thr[i] += h * (sp[i] - r0); } }
    if (this.outBias) { const ob = this.outBias, o0 = this.g.nIn + this.g.nHid, h = this.p.outHomeo, r0 = this.p.outHomeoRate;
      for (let m = 0; m < ob.length; m++) { ob[m] = clamp(ob[m] + h * (r0 - sp[o0 + m]), -10, 10); syn[o0 + m] += ob[m]; } }
    if (this.hhList || this.riId) this.sparseStep(sp, spk, nSpk, null);   // R67
    if (this.anList) { if (this.p.actNoise > 0) this.actNoiseStep(); if (this.p.actFb > 0 || this.p.outInh > 0) this.actLoop(sp); }   // v20 exploration noise of the action channels
    if (this.liList && this.p.latInh > 0) this.latInhStep(sp, null);
    if (this.mixPre) { let n = 0; for (let s = 0; s < nSpk; s++) n += this.mixPre[spk[s]];   // v14: feedforward inhibition of mixing cells
      if (n) { const d = this.mixInhD * n, ml = this.mixList; if (this.mlS) { const S = this.mlS, P = this.mlP, D = this.mlD; for (let s = 0; s < nSpk; s++) { const i = spk[s]; for (let k = S[i], e = S[i + 1]; k < e; k++) syn[P[k]] -= D[k]; } } else for (let q = 0; q < ml.length; q++) syn[ml[q]] -= d;
        if (this.ng) { const A = this.ng.act; for (let q = 0; q < A.length; q++) syn[A[q]] -= d; } } }   // v28: new cells join the layer's feedforward inhibition
    if (this.ng && this.ng.act.length && params.plasticity) { const A = this.ng.act, h = this.p.mixHomeo > 0 ? this.p.mixHomeo : 0.5, r0 = this.p.mixRate || 0.008, thr = this.thr;   // v28: intrinsic homeostasis of new cells
      for (let q = 0; q < A.length; q++) { const i = A[q]; thr[i] += h * (sp[i] - r0); } }
    if (this.mxStart && params.plasticity) {   // v15 learned mixing (unsupervised competitive rule + homeostatic threshold)
      const mx = this.g.mix; if (this.p.mixLr > 0) for (let s = 0; s < nSpk; s++) if (mx[spk[s]]) this.mixLearn(spk[s]);
      if (this.thr && !this.mixFrozen()) { const ml = this.mxList, hr = this.p.mixHomeo, r0 = this.p.mixRate, thr = this.thr; for (let q = 0; q < ml.length; q++) { const i = ml[q]; thr[i] += hr * (sp[i] - r0); } } }
    if (this.gd) this.granDemandDrive(spk, nSpk, syn, null);   // R102: demand-grown claws (no-op unless P.granDemand grew this brain)
    if (this.gu) this.guDrive(spk, nSpk, syn, null);
    if (this.g.gran) this.granInh(spk, nSpk, syn, null);   // R83 granule feedforward inhibition
    if (this.ng) this.needTrace(spk, nSpk);   // v28 need-growth source traces
    if (this.teachTr) {                     // teacher events: smoothed drive from sensory (input) neurons
      const drv = this.drv, nIn = this.g.nIn, tT = this.teachTr, thr = this.p.teachThr, q7 = this.dtF ? this.t7 : 0.7;
      const TL = this.tgtList, nL = TL ? TL.length : N - nIn, plat = this.plat;
      if (TL) { const Z = this.tgtZero; for (let q = 0; q < Z.length; q++) drv[Z[q]] = 0; } else drv.fill(0);
      for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (i >= nIn) break; if (this.instrIn && !this.instrIn[i]) continue; for (let k = start[i], e = start[i + 1]; k < e; k++) if (ws[k] > 0) drv[posts[k]] += ws[k]; }
      for (let q = 0; q < nL; q++) { const i = TL ? TL[q] : nIn + q; tT[i] = tT[i] * q7 + drv[i]; if (plat[i] > 0) plat[i]--;
        if (tT[i] >= thr && this.armed[i]) { this.plat[i] = this.p.plateau; this.armed[i] = 0; if (this.ng && this.ng.pred && this.ng.rcv[i]) this.ng.on.push(i); if (this.trust && this.trustT < 0 && this.trustRecv[i]) this.trustT = this.p.trustDelay; }
        else if (tT[i] < thr / 2) { if (this.ahp && !this.armed[i] && this.ahpRecv[i]) this.ahp[i] = this.p.teachAHPDur; this.armed[i] = 1; } }
      if (this.ng && this.ng.on.length) this.needMiss();
      if (this.ahp) { const ah = this.ahp, d = this.p.teachAHP; for (let q = 0; q < nL; q++) { const i = TL ? TL[q] : nIn + q; if (ah[i] > 0) { syn[i] -= d; ah[i]--; } } }   // v16 post-teacher afterhyperpolarisation
      if (this.trust && this.trustT >= 0 && this.trustT-- === 0) this.updateTrust();
    }
    for (let c = 0; c < this.nCh; c++) { const s = this.chSrc[c]; for (let q = 0; q < s.length; q++) this.chSpikes[c] += sp[s[q]]; }
    if (this.ec) this.ecSub(spk, nSpk);   // Phase O brain economy (off = absent)
    if (this.cu) this.cuSub(spk, nSpk);   // Phase P curiosity (off = absent)
    if (this.rw) this.rwSub(spk, nSpk);   // Phase P activity rewire (off = absent)
    if (this.rw) this.rwStdp();
    if (this.ld) this.ldSub(spk, nSpk); if (this.fx) this.fxSub(spk, nSpk);
    if (this.learning || this.use || (this.glia && this.glia.gate && params.plasticity)) this.stdp();
  }
  buildEl(isEl) {                            // R66: outgoing / incoming eligibility synapses of every cell (CSR order), with the other end
    const N = this.N, st = this.start, P = this.posts, inS = this.inStart, inE = this.inEdges, pres = this.pres;
    const oS = new Int32Array(N + 1), oK = [], iS = new Int32Array(N + 1), iK = [];
    for (let i = 0; i < N; i++) { oS[i] = oK.length; for (let k = st[i], e = st[i + 1]; k < e; k++) if (isEl[k]) oK.push(k);
      iS[i] = iK.length; for (let q = inS[i], e = inS[i + 1]; q < e; q++) if (isEl[inE[q]]) iK.push(inE[q]); }
    oS[N] = oK.length; iS[N] = iK.length;
    this.elO = { isEl, s: oS, k: Int32Array.from(oK), p: Int32Array.from(oK, k => P[k]) }; this.elI = { s: iS, k: Int32Array.from(iK), p: Int32Array.from(iK, k => pres[k]) };
  }
  stdp() {
    const N = this.N, sp = this.spiked, xPre = this.xPre, xPost = this.xPost, el = this.elig, use = this.use;
    const learn = this.learning || !!(this.glia && this.glia.gate && params.plasticity), pl = this.plastic, dE = this.dElig, dE2 = this.dElig2;
    if (dE2 && !this.elig2) this.elig2 = new Float32Array(el.length); const el2 = this.elig2;
    const teach = !!this.teachTr && !(this.uni && this.eOn), spk = this.spk, nSpk = this.nSpk;   // v22 unified rule: eligibility traces kept (for dopamine-learning receivers)
    const lz = this.uni && this.eOn && learn, isEl = this.uni ? this.isE : this.isPlastic;   // v22 unified rule: LAZY eligibility decay (each trace is decayed when it is touched; same values, far fewer operations)
    if (lz) { if (!this.eT) { this.eT = new Int32Array(el.length); this.eSub = 0; this.ePow = new Float32Array(8192); for (let n = 0; n < 8192; n++) this.ePow[n] = Math.pow(dE, n); if (dE2) { this.ePow2 = new Float32Array(8192); for (let n = 0; n < 8192; n++) this.ePow2[n] = Math.pow(dE2, n); } } this.eSub++; }
    const eT = this.eT, eS = this.eSub, eP = this.ePow, eP2 = this.ePow2;   // (R65: the lazy decay eAt(k) is inlined where it is used)
    if (learn && !teach && !lz) for (let q = 0; q < pl.length; q++) { el[pl[q]] *= dE; if (el2) el2[pl[q]] *= dE2; }     // eligibility decays (the teacher rule never uses it: all 0)
    const start = this.start, posts = this.posts, pres = this.pres, isP = this.isPlastic,
          inS = this.inStart, inE = this.inEdges, aM = this.p.aMinus;
    if (learn && this.teachTr) {             // teacher-gated rule: a spike during a teacher plateau potentiates
      const lr0 = this.p.lr * (this.uni ? this.p.uniI : 1), lr = lr0, ws = this.ws, wMax = params.wMax, dirty = this.dirtyList, nd = this.normDirty, xT = this.xLag || xPre, mE = this.metaE, mN = this.p.metaN, mC = this.p.metaCap || 0, tro = this.ng ? this.ng.tro : null;
      const pe = this.p.predErr || 0;   // R41 predErr (0 = off): prediction-MISMATCH depression. A taught cell that fires with no teacher plateau
      // predicted an input that did not arrive: its recently active plastic inputs are depressed by predErr*lr*x (local, cerebellar-LTD-like).
      // With the plateau potentiation this makes a sign-balanced, error-driven local delta rule: the cell learns to predict its own next input.
      // R47 peMode (bitmask, 0 = R41 rule): 1 soft-bound LTD (dw proportional to w / wMax), 2 depressed inputs are re-normalised by preNorm
      // (heterosynaptic balance: depression redistributes a fixed presynaptic budget instead of removing it), 4 one depression per
      // prediction (only the first unconfirmed spike of an armed cycle; re-armed by the next teacher plateau), 8 surprise-scaled: dw x (1 - c)
      // with c the cell's own running confirmation rate (confident cells that were usually right are barely depressed by one miss).
      // R53 peMode 16 hybrid LTD: dw = g x (peFix + (1 - peFix) w / wMax), a small fixed-size part plus a weight-proportional part (overrides bit 1)
      const pm = this.p.peMode || 0, PD = globalThis.__peDbg, pf = this.p.peFix || 0, xg = this.fastE ? (this.xLag ? this.xG : this.pG) : 1;   // (R66 fast engine: traces are stored scaled, true value = stored x factor)
      // R71 fanRef (global param, 0/undefined = off, bit-identical): fan-in-normalised learning rate. A taught cell with n > fanRef plastic
      // inputs learns at lr x fanRef / n, so the drive one teacher plateau adds stays the same when a bigger source region gives it more inputs
      // (homeostatic synaptic scaling of the plastic total; local: each cell only needs its own input count).
      const tF = (params.trophic & 2) ? (this.trF || this.trophicS()) : null;   // R73 trophic bit 2: the learning step of a synapse x 1 / (size factor of its presynaptic region)
      const fR = params.fanRef > 0 ? params.fanRef : 0; if (fR && (!this.lrF || this.lrFR !== fR)) this.lrF = this.fanLrF(fR); const lF = fR ? this.lrF : ((params.trophic & 8) || params.scaleInvariant > 0) ? (this.lrF8 || this.fanEqF()) : null;   // (R74 bit 8 when fanRef is off; enabled by scaleInvariant)
      if (pe > 0 && (pm & 4) && !this.peDone) this.peDone = new Uint8Array(N);
      if (pe > 0 && (pm & 8) && !this.peConf) this.peConf = new Float32Array(N).fill(0.5);
      const ipS = this.ipStart, ipK = this.ipK, ipP = this.ipPre, w0 = this.w0, plat = this.plat;
      const gX = this.g.gran && params.granLr > 0 ? this.g.gran : null;   // R83b: granule -> prediction synapses learn only by the cerebellar rule (granStep)
      if (gX) this.granStep(xT, xg, plat);
      if (pe > 0) for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (i < this.g.nIn) continue;
        if (this.plat[i] > 0) { if (this.peConf) this.peConf[i] += 0.02 * (1 - this.peConf[i]); if (this.peDone) this.peDone[i] = 0; continue; }
        if (!this.armed[i]) continue;
        if (this.peDone) { if (this.peDone[i]) continue; this.peDone[i] = 1; }
        let g = pe * lr * (lF ? lF[i] : 1); if (this.peConf) { g *= 1 - this.peConf[i]; this.peConf[i] *= 0.98; }
        if (ipS) { for (let q = ipS[i], e = ipS[i + 1]; q < e; q++) { const j = ipP[q], x = xT[j] * xg; if (x < 0.01) continue; const k = ipK[q];
          const d = Math.min(ws[k], g * x * ((pm & 16) ? pf + (1 - pf) * ws[k] / wMax : (pm & 1) ? ws[k] / wMax : 1)); ws[k] -= d; if (PD) { PD.d += d; PD.n++; }
          if ((pm & 2) && !nd[j]) { nd[j] = 1; dirty.push(j); } } continue; }
        for (let q = inS[i], e = inS[i + 1]; q < e; q++) { const k = inE[q]; if (!isP[k] || this.w0[k] <= 0) continue; const x = xT[pres[k]] * xg; if (x < 0.01) continue;
          const d = Math.min(ws[k], g * x * ((pm & 16) ? pf + (1 - pf) * ws[k] / wMax : (pm & 1) ? ws[k] / wMax : 1)); ws[k] -= d; if (PD) { PD.d += d; PD.n++; }
          if ((pm & 2) && !nd[pres[k]]) { nd[pres[k]] = 1; dirty.push(pres[k]); } } }
      // R78c actRef (global param, 0/undefined = off, bit-identical): per taught cell and per presynaptic class (region x cell type),
      // the step of each active input x min(1, actRef / (active inputs of that class at this plateau)): every input population adds
      // at most the drive of actRef active cells per teacher event, so a population that grows with brain size (the current-symbol
      // conjunctions C onto P) does not swamp a sparse informative one (the context-mixing cells).
      const aR = params.actRef > 0 ? params.actRef : 0, aC = aR ? (this.actCls || this.actClsF()) : null, aN = aR ? (this.actN || (this.actN = new Float32Array(this.actNC))) : null;
      const dL = this.p.deltaLr > 0 ? this.p.deltaLr : 0;   // R82 delta rule (pl.deltaLr, 0/undefined = off, bit-identical off): see deltaStep()
      if (dL) this.deltaStep(dL, xT, xg, lF, plat, spk, nSpk);
      if (dL && !this.p.deltaKeep) {}   // (delta replaces the per-spike plateau potentiation unless pl.deltaKeep=1)
      else if (ipS) for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (plat[i] <= 0) continue; const lr = lF ? lr0 * lF[i] : lr0;
        if (aR) { aN.fill(0); for (let q = ipS[i], e = ipS[i + 1]; q < e; q++) { const j = ipP[q]; if (xT[j] * xg >= 0.01) aN[aC[j]]++; } for (let c = 0; c < aN.length; c++) aN[c] = aN[c] > aR ? aR / aN[c] : 1; }
        for (let q = ipS[i], e = ipS[i + 1]; q < e; q++) { const j = ipP[q], x = xT[j] * xg; if (x < 0.01 || (gX && gX[j])) continue; const k = ipK[q];
          const lx = (tF ? lr * x * tF[j] : lr * x) * (aR ? aN[aC[j]] : 1);
          if (mE) { const d = lx; ws[k] = Math.min(wMax, ws[k] + d * mN / (mN + mE[j])); mE[j] += d; if (mC > 0 && mE[j] > mC) mE[j] = mC; }
          else ws[k] = Math.min(wMax, ws[k] + lx);
          if (PD) PD.p += lr * x;
          if (tro) tro[j] += lr * x;
          if (!nd[j]) { nd[j] = 1; dirty.push(j); } } }
      else for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (this.plat[i] <= 0) continue; const lr = lF ? lr0 * lF[i] : lr0;
        if (aR) { aN.fill(0); for (let q = inS[i], e = inS[i + 1]; q < e; q++) { const k = inE[q]; if (isP[k] && this.w0[k] > 0 && xT[pres[k]] * xg >= 0.01) aN[aC[pres[k]]]++; } for (let c = 0; c < aN.length; c++) aN[c] = aN[c] > aR ? aR / aN[c] : 1; }
        for (let q = inS[i], e = inS[i + 1]; q < e; q++) { const k = inE[q]; if (!isP[k] || this.w0[k] <= 0) continue; const x = xT[pres[k]] * xg; if (x < 0.01 || (gX && gX[pres[k]])) continue;
          const lx = (tF ? lr * x * tF[pres[k]] : lr * x) * (aR ? aN[aC[pres[k]]] : 1);
          if (mE) { const j = pres[k], d = lx; ws[k] = Math.min(wMax, ws[k] + d * mN / (mN + mE[j])); mE[j] += d; if (mC > 0 && mE[j] > mC) mE[j] = mC; }   // R62 metaCap > 0: consolidation stops at metaCap (learning-rate floor lr mN / (mN + metaCap))
          else ws[k] = Math.min(wMax, ws[k] + lx);
          if (globalThis.__peDbg) globalThis.__peDbg.p += lr * x;
          if (tro) tro[pres[k]] += lr * x;
          if (!nd[pres[k]]) { nd[pres[k]] = 1; dirty.push(pres[k]); } } }
      if (this.p.preNorm > 0) for (let q = 0; q < dirty.length; q++) this.normPre(dirty[q]);
      for (let q = 0; q < dirty.length; q++) nd[dirty[q]] = 0; dirty.length = 0;
    }
    const gPr = this.fastE ? this.pG : 1, gPo = this.fastE ? this.qG : 1;
    if (learn && !teach && !use && this.fast) {   // R66 (bit-identical): the same updates over per-cell lists of the eligibility synapses only
      if (!this.elO || this.elO.isEl !== isEl) this.buildEl(isEl);
      const oS = this.elO.s, oK = this.elO.k, oP = this.elO.p, iS = this.elI.s, iK = this.elI.k, iP = this.elI.p;
      for (let s = 0; s < nSpk; s++) { const i = spk[s];
        for (let q = oS[i], e = oS[i + 1]; q < e; q++) { const k = oK[q]; if (lz) { const n = eS - eT[k]; eT[k] = eS; if (el2) el2[k] *= n < 8192 ? eP2[n] : 0; el[k] *= n < 8192 ? eP[n] : 0; }
          const d = aM * xPost[oP[q]] * gPo; el[k] -= d; if (el2) el2[k] -= d; }
        for (let q = iS[i], e = iS[i + 1]; q < e; q++) { const k = iK[q], x = xPre[iP[q]] * gPr;
          if (lz) { const n = eS - eT[k]; eT[k] = eS; if (el2) el2[k] *= n < 8192 ? eP2[n] : 0; el[k] *= n < 8192 ? eP[n] : 0; } el[k] += x; if (el2) el2[k] += x; } } }
    else if ((learn && !teach) || use) for (let s = 0; s < nSpk; s++) { const i = spk[s];   // (teacher rule without pruning: nothing to do here)
      if (learn && !teach) for (let k = start[i], e = start[i + 1]; k < e; k++)    // i is PRE: post fired earlier -> depress
        if (isEl[k]) { if (lz) { const n = eS - eT[k]; eT[k] = eS; if (el2) el2[k] *= n < 8192 ? eP2[n] : 0; el[k] *= n < 8192 ? eP[n] : 0; }   // (= eAt(k), inlined)
          const d = aM * xPost[posts[k]] * gPo; el[k] -= d; if (el2) el2[k] -= d; }
      for (let q = inS[i], e = inS[i + 1]; q < e; q++) {      // i is POST: pre fired earlier -> potentiate
        const k = inE[q], x = xPre[pres[k]] * gPr;
        if (learn && isEl[k] && !teach) { if (lz) { const n = eS - eT[k]; eT[k] = eS; if (el2) el2[k] *= n < 8192 ? eP2[n] : 0; el[k] *= n < 8192 ? eP[n] : 0; } el[k] += x; if (el2) el2[k] += x; }
        if (use) use[k] += x;
      }
    }
    if (this.d2 && learn && !teach) this.d2Step();
    if (this.ae && learn && !teach) this.aeStep();
    const dPre = this.dPre, dPost = this.dPost;
    if (this.fastE) return this.tracesFast();
    if (this.xLag && this.fast && !this.trNeedPre && !this.trNeedPost) {   // R65: only the lagged trace is read; the lag line keeps spike LISTS
      // (exact: a cell that spiked preLag substeps ago gets x*d + 1 from its saved pre-decay value, every other cell x*d = x*d + 0, as before)
      const xL = this.xLag, P = this.p.preLag, slot = this.lagPos;
      if (!this.lagL) { this.lagL = Array.from({ length: P }, () => new Int32Array(N)); this.lagN = new Int32Array(P); this.lagSv = new Float64Array(N); }
      const Ls = this.lagL[slot], nL = this.lagN[slot], sv = this.lagSv;
      for (let q = 0; q < nL; q++) sv[q] = xL[Ls[q]];
      for (let i = 0; i < N; i++) xL[i] = xL[i] * dPre;
      for (let q = 0; q < nL; q++) xL[Ls[q]] = sv[q] * dPre + 1;
      for (let q = 0; q < nSpk; q++) Ls[q] = spk[q]; this.lagN[slot] = nSpk; this.lagPos = (slot + 1) % P; }
    else if (this.xLag) { const xL = this.xLag, lb = this.lagBuf, o = this.lagPos * N;   // pre trace of spikes older than preLag substeps (perf: fused with the pre/post trace loop, same per-element arithmetic)
      for (let i = 0; i < N; i++) { const si = sp[i]; xPre[i] = xPre[i] * dPre + si; xPost[i] = xPost[i] * dPost + si; xL[i] = xL[i] * dPre + lb[o + i]; lb[o + i] = si; } this.lagPos = (this.lagPos + 1) % this.p.preLag; }
    else for (let i = 0; i < N; i++) { xPre[i] = xPre[i] * dPre + sp[i]; xPost[i] = xPost[i] * dPost + sp[i]; }
  }
  // Called once per tick by the Agent with this tick's reward events
  // (pos = good, e.g. food / correct; neg = bad, e.g. poison / wrong; bump = small pain, e.g. wall contact).
  modulate(food, poison, bump, outcome) {
    if (this.ec) this.ecTick();   // Phase O brain economy (off = absent)
    if (this.cu) this.cuTick(food);   // Phase P curiosity (off = absent)
    if (this.rw) this.rwTick();   // Phase P activity rewire (off = absent)
    if (this.ld) this.ldTick();   // Phase P live-drive homeostasis (off = absent)
    if (this.fx) this.fxTick();   // canary flags rate/aversion bookkeeping (off = absent)
    if (this.sensPrev) {
      const ext = this.ext, prev = this.sensPrev, nIn = this.g.nIn; let diff = 0, mag = 0;
      for (let i = 0; i < nIn; i++) { const x = ext[i]; diff += Math.abs(x - prev[i]); mag += Math.abs(x) + Math.abs(prev[i]); prev[i] = x; }
      this.sensNovel = 0.95 * this.sensNovel + 0.05 * (diff / (1e-6 + mag));
    }
    if (this.glia) this.gliaTick();
    const mods = this.mods;
    if (this.glia && this.p.rpe > 0) {
      const ch = this.chs[0], rw = ch.gFood * food - ch.gPoison * poison - ch.gWall * bump, d = this.p.rpeGain * this.gliaCriticStep(rw, outcome);
      if (this.ng && !this.ng.pred && (rw !== 0 || outcome)) this.needEvent(this.p.ngFail > 0 ? (outcome ? (rw > 0 ? 0 : 1) : (rw < 0 ? 1 : 0)) : Math.min(1, Math.max(0, -this.delta)));
      for (let c = 0; c < this.nCh; c++) { mods[c] = mods[c] * this.dMods[c] + d; this.chSpikes[c] = 0; }
    } else if (this.crit) {                         // v20: dopamine = reward prediction error (one global signal)
      const ch = this.chs[0], rw = ch.gFood * food - ch.gPoison * poison - ch.gWall * bump, d = this.p.rpeGain * this.criticStep(rw, outcome);
      if (this.ng && !this.ng.pred && (rw !== 0 || outcome)) this.needEvent(this.p.ngFail > 0 ? (outcome ? (rw > 0 ? 0 : 1) : (rw < 0 ? 1 : 0)) : Math.min(1, Math.max(0, -this.delta)));   // R40 ngFail: raw failure (no surprise needed)   // v28 need-growth: negative outcome RPE
      for (let c = 0; c < this.nCh; c++) { mods[c] = mods[c] * this.dMods[c] + d; this.chSpikes[c] = 0; }
    } else
    for (let c = 0; c < this.nCh; c++) {
      const ch = this.chs[c];
      mods[c] = mods[c] * this.dMods[c] + ch.gFood * food - ch.gPoison * poison - ch.gWall * bump + ch.gSpike * this.chSpikes[c];
      this.chSpikes[c] = 0;
    }
    this.mod = mods[0]; this.dwSum = 0; this.tickNo++;
    if (this.stg && params.plasticity) this.stageStep();   // R65 staged maturation
    if (this.dStr && params.plasticity) this.devStretchStep();   // Run 40 task-agnostic developmental resolution stretching
    if (this.attnCell) this.attnWtaStep();   // Run 43 sensory salience WTA attention gate
    if (this.p.trophComp > 0 && params.plasticity) this.trophCompStep();
    if (this.use && this.tickNo === this.pruning.tick) this.prune();
    if (this.glia && this.glia.gate && params.plasticity) this.gliaGateStep(mods[0]);
    if (!this.learning || (this.teachTr && !(this.uni && this.eOn))) return;   // (teacher rule: the eligibility traces stay 0, so w += lr*M*0 changes nothing)
    const lr = this.p.lr, pl = this.uni ? this.eList : this.plastic, el = this.elig, ws = this.ws, w0 = this.w0, wMax = params.wMax, sc = this.synCh;
    if ((this.p.synHet || 0) > 0 && !this.lastDw) this.lastDw = new Float32Array(ws.length);
    const cpS = (this.p.credProt > 0 || this.p.credCons > 0 || this.p.recvZeroSum > 0) ? this.cpSnap(pl) : null;
    const tpOn = (this.ae && this.p.tagPool > 0 && !this.uni) ? (this.tp || this.tpInit(pl)) : null; if (tpOn) { const K = tpOn.k, w = tpOn.w; for (let i = 0; i < K.length; i++) w[i] = ws[K[i]]; }   // credProt: snapshot before the rule writes
    const eT = this.eT, eS = this.eSub, eP = this.ePow, eP2 = this.ePow2, el2 = this.elig2, mx = el2 ? this.p.eligMix : 0, tro = this.ng ? this.ng.tro : null;
    const gm = el2 ? this.p.eligGate : 0; let gI = mx;
    if (gm === 2) { if (outcome) { this.oIsi = this.tickNo - (this.lastOut || 0); this.lastOut = this.tickNo; } const T = this.p.eligGateT, d = (this.oIsi || T) - T; gI = 1 / (1 + Math.exp(d / (0.2 * T + 0.5))); }   // short outcome intervals -> fast tag, long -> slow tag
    // R71 fanRefR (global param, 0/undefined = off): fan-in-normalised rate for the reward / unified rule (the teacher rule uses fanRef):
    // a receiver with n > fanRefR plastic inputs learns at lr x fanRefR / n (per receiver; n counted once over this rule's plastic list).
    const fRR = params.fanRefR > 0 ? params.fanRefR : 0; if (fRR && (!this.lrFr || this.lrFRR !== fRR)) { const f = new Float32Array(this.N), ps = this.posts; for (let q = 0; q < pl.length; q++) f[ps[pl[q]]]++; for (let i = 0; i < this.N; i++) f[i] = f[i] > fRR ? fRR / f[i] : 1; this.lrFr = f; this.lrFRR = fRR; }
    if (!fRR && ((params.trophic & 16) || params.scaleInvariant > 0) && !this.lrF16) { const t = this.trF || this.trophicS(), n = new Float32Array(this.N), e1 = new Float32Array(this.N), ps = this.posts, pr = this.pres; for (let q = 0; q < pl.length; q++) { n[ps[pl[q]]]++; e1[ps[pl[q]]] += t[pr[pl[q]]]; } for (let i = 0; i < this.N; i++) n[i] = n[i] > 0 && e1[i] < n[i] ? e1[i] / n[i] : 1; this.lrF16 = n; }   // R74 trophic bit 16: reward-rule step x min(1, 1x-equivalent fan-in / fan-in) per receiver
    const fanPl = (this.p.lrFan || 0) > 0 ? +this.p.lrFan : 0;
    if (fanPl && (!this.lrFanV || this.lrFanR !== fanPl)) {
      const f = new Float32Array(this.N), ps = this.posts;
      for (let q = 0; q < pl.length; q++) f[ps[pl[q]]]++;
      for (let i = 0; i < this.N; i++) f[i] = f[i] > fanPl ? fanPl / f[i] : 1;
      this.lrFanV = f; this.lrFanR = fanPl;
    }
    let lFr = fanPl ? this.lrFanV : (fRR ? this.lrFr : ((params.trophic & 16) || params.scaleInvariant > 0) ? this.lrF16 : null), pst = this.posts, tFr = (params.trophic & 2) ? (this.trF || this.trophicS()) : null;
    if (this.ecLr) lFr = this.ecLrMix(lFr);   // Phase O econCredit (off = absent)
    // eligNorm (0 = off, bit-identical): scale each receiver's eligible traces
    // so their |e| sums to eligNorm (credit is a share, not diluted by fan-in).
    const eN = (this.p.eligNorm || 0) > 0 ? +this.p.eligNorm : 0;
    let eSc = null;
    if (eN > 0) {
      if (!this.eNorm) this.eNorm = new Float32Array(this.N);
      eSc = this.eNorm; eSc.fill(0);
      const ps = this.posts;
      for (let q = 0; q < pl.length; q++) {
        const k = pl[q]; if (mods[sc[k]] === 0) continue;
        if (this.prunedMask && this.prunedMask[k]) continue;
        eSc[ps[k]] += Math.abs(el[k]);
      }
      for (let i = 0; i < this.N; i++) eSc[i] = eSc[i] > 1e-12 ? eN / eSc[i] : 0;
    }
    const d2Map = this.d2 ? this.d2.qToI : null, d2El = this.d2 ? this.d2.elig : null, d2G = this.d2 ? this.d2.gain : null;
    const d2U = (d2Map && this.crit && this.crit.uMap) ? this.crit.u : null, d2UM = d2U ? this.crit.uMap : null;
    const d2Gl = (d2Map && !d2U && this.glia) ? this.glia : null;
    let d2Wc = d2U ? (this.p.wConsol > 0 ? this.p.wConsol : 8) : (d2Gl ? (this.p.gliaConsol > 0 ? this.p.gliaConsol : 8) : 0);
    if ((d2U || d2Gl) && this.p.d2Consol > 0) d2Wc = +this.p.d2Consol;   // Part 51 d2Consol (0 = off)
    if ((d2U || d2Gl) && this.p.d2GateNorm > 0) {   // Part 51 d2GateNorm (0 = off): Val divided by its current cross-tile RMS (k dimensionless)
      const va = d2U ? d2U : d2Gl.Val; let ss = 0; for (let i = 0; i < va.length; i++) ss += va[i] * va[i];
      const rms = va.length ? Math.sqrt(ss / va.length) : 0; this.d2Rms = rms; d2Wc = rms > 1e-9 ? this.p.d2GateNorm / rms : 0;
    }
    const useDiffB = (this.tsBuckets && this.tsBuckets.length) ? this.tsBuckets : (this.glia && this.glia.dwBuckets.length ? this.glia.dwBuckets : null);
    const aeM = this.ae ? this.ae.qToI : null, aeT = aeM ? this.ae.tr : null, aeTN = aeM && this.ae.trN ? this.ae.trN : null, aeA = aeM ? this.ae.a : 0, aeK = aeM ? this.ae.k : 0, tpD = tpOn ? tpOn.d : null, tpVb = tpOn && this.p.tagBase > 0 ? tpOn.vb : null; const tpX = tpOn && this.p.tagExec > 0 && this.ae && this.ae.trX ? this.ae.trX : null, tpXg = +this.p.tagExec; const tpPO = this.p.tagPosOnly > 0; const tpIN = this.ae && this.ae.innate && this.p.tagInnateNeg > 0 ? this.ae.innate : null;
    let s = 0; const cO = this.crObs || null;   // credit diagnosis: per-synapse learning-rule dw, clip count, anchor dw (absent = off)
    if (useDiffB) {
      const isGlB = useDiffB !== this.tsBuckets;
      const tsDw = isGlB ? this.glia.dwRaw : this.tsDw; tsDw.fill(0);
      for (let q = 0; q < pl.length; q++) {
        const k = pl[q], m = mods[sc[k]]; if (m === 0) continue;
        if (this.prunedMask && this.prunedMask[k]) continue;
        let e = el[k]; if (eT) { const n = eS - eT[k]; eT[k] = eS; e = el[k] = n < 8192 ? e * eP[n] : 0; if (el2) el2[k] = n < 8192 ? el2[k] * eP2[n] : 0; }
        if (el2) { let g = mx;
          if (gm === 1) { const a = Math.abs(e); g = a > 1e-9 ? Math.min(1, Math.abs(el2[k]) / a) : 0; }
          else if (gm === 2) g = gI;
          e = (1 - g) * e + g * el2[k]; }
        if (this.smoothD2Inputs?.[k]) e *= this.smoothD2Factor(this.pres[k]);
        if (d2Map) {
          const di = d2Map[q];
          if (di >= 0) {
            let av = 1;
            if (d2U) { const ci = d2UM[this.pres[k]], uv = ci >= 0 ? d2U[ci] : 0; if (uv < 0) { const ku = d2Wc * uv; av = 1 - 1 / (1 + ku * ku); } else av = 0; }
            else if (d2Gl) { const ci = d2Gl.cellStateTile[this.pres[k]], uv = ci >= 0 ? d2Gl.Val[ci] : 0; if (uv < 0) { const ku = d2Wc * uv; av = 1 - 1 / (1 + ku * ku); } else av = 0; }
            if (av > 0) e = (1 - av) * e + av * (d2G[di] * d2El[di]);
          }
        }
        if (aeM) { const ai = aeM[q]; if (ai >= 0) { const trVal = (aeTN && m < 0) ? aeTN[ai] : aeT[ai]; if (tpD) { if (!(m < 0 && (tpPO || (tpIN && tpIN[ai])))) tpD[ai] += (tpVb ? m - tpVb[this.pres[k]] : m) * aeK * (tpX && m < 0 ? tpX[ai] + (1 - tpXg) * (trVal - tpX[ai]) : trVal); } else e = (1 - aeA) * e + aeA * aeK * trVal; } }
        const mmpGain = (isGlB && this.p.gliaReset > 0 && this.glia.mmp) ? (() => { const mS = this.glia.mmpEff || this.glia.mmp; const ci = this.glia.cellStateTile[this.pres[k]]; const mp = ci >= 0 ? mS[ci] : 0; return mp > 0.35 ? 1 + 2.0 * ((mp - 0.35) / 0.65) : 1; })() : 1;
        tsDw[q] = (lFr ? lr * lFr[pst[k]] : lr) * (tFr ? tFr[this.pres[k]] : 1) * (eSc ? eSc[pst[k]] : 1) * mmpGain * m * e;
      }
      const B = useDiffB, Ks = isGlB ? this.glia.dwK : this.tsK, effDw = isGlB ? this.glia.dwEff : this.tsEff, actJ = isGlB ? this.glia.dwAct : this.tsAct, actV = isGlB ? this.glia.dwActV : this.tsActV;
      const dwP = (isGlB && this.glia.corr) ? this.glia.corr.dwPairIdx : null, pG = dwP ? this.glia.corr.pGate : null;
      const gs = (isGlB && this.p.gliaSharp > 0) ? this.p.gliaSharp : 0;
      const gTile = gs > 0 ? this.glia.cellStateTile : null, gValS = gs > 0 ? this.glia.Val : null;
      effDw.set(tsDw);
      for (let bi = 0; bi < B.length; bi++) {
        const b = B[bi], nb = b.length, K = Ks[bi], bp = dwP ? dwP[bi] : null;
        let na = 0;
        for (let j = 0; j < nb; j++) { const dv = tsDw[b[j]]; if (dv !== 0) { actJ[na] = j; actV[na] = dv; na++; } }
        if (na === 0) continue;
        for (let i = 0; i < nb; i++) {
          const row = i * nb;
          let shI = 1;
          if (gs > 0) { const ti = gTile[this.pres[pl[b[i]]]]; if (ti >= 0) { const kv = gs * gValS[ti]; shI = 1 / (1 + kv * kv); } }
          let num = 0, den = 0;
          for (let a = 0; a < na; a++) {
            const aj = actJ[a];
            let wK = K[row + aj];
            if (aj !== i) {
              if (bp) { const pid = bp[row + aj]; wK *= (pid >= 0 ? pG[pid] : (pid === -2 ? this.glia.meanGate : 0)); }
              if (gs > 0) wK *= shI;
            }
            if (wK === 0) continue;
            num += wK * actV[a]; den += wK;
          }
          effDw[b[i]] = den > 1 ? num / den : num;
        }
      }
      if (this.p.dwNoDiff > 0) effDw.set(tsDw);   // dwNoDiff (0 = off): every synapse skips glia dw diffusion (decomposition test)
      else if (aeM && this.ae.noDiff) for (let q = 0; q < pl.length; q++) if (aeM[q] >= 0) effDw[q] = tsDw[q];   // actNoDiff: tagged synapses only
      for (let q = 0; q < pl.length; q++) {
        const dw = effDw[q]; if (dw === 0) continue;
        const k = pl[q], old = ws[k];
        let w = old + dw;
        if (w0[k] > 0) w = w < 0 ? 0 : w > wMax ? wMax : w;
        else w = w > 0 ? 0 : w < -wMax ? -wMax : w;
        ws[k] = w; s += Math.abs(w - old);
        if (cO) { cO.dp[k] += dw; cO.dl[k] += ws[k] - old; cO.nW++; if (w !== old + dw) cO.nClip++; }
        if (this.lastDw) this.lastDw[k] = w - old;
        if (tro && w0[k] > 0 && w > old) tro[this.pres[k]] += w - old;
      }
    } else
    for (let q = 0; q < pl.length; q++) {
      const k = pl[q], m = mods[sc[k]]; if (m === 0) continue;
      if (this.prunedMask && this.prunedMask[k]) continue;   // pruned
      const old = ws[k];
      let e = el[k]; if (eT) { const n = eS - eT[k]; eT[k] = eS; e = el[k] = n < 8192 ? e * eP[n] : 0; if (el2) el2[k] = n < 8192 ? el2[k] * eP2[n] : 0; }   // v22 lazy eligibility decay
      if (el2) { let g = mx;   // v31 dual-timescale: slow (tauElig) and fast (tauElig2) tags, mixed
        if (gm === 1) { const a = Math.abs(e); g = a > 1e-9 ? Math.min(1, Math.abs(el2[k]) / a) : 0; }   // R35 gate 1: the synapse's own recency (fast/slow tag ratio)
        else if (gm === 2) g = gI;                                                                        // R35 gate 2: outcome timing (interval since the previous outcome)
        e = (1 - g) * e + g * el2[k]; }
      if (this.smoothD2Inputs?.[k]) e *= this.smoothD2Factor(this.pres[k]);
      if (d2Map) {
        const di = d2Map[q];
        if (di >= 0) {
          let av = 1;
          if (d2U) { const ci = d2UM[this.pres[k]], uv = ci >= 0 ? d2U[ci] : 0; if (uv < 0) { const ku = d2Wc * uv; av = 1 - 1 / (1 + ku * ku); } else av = 0; }
          else if (d2Gl) { const ci = d2Gl.cellStateTile[this.pres[k]], uv = ci >= 0 ? d2Gl.Val[ci] : 0; if (uv < 0) { const ku = d2Wc * uv; av = 1 - 1 / (1 + ku * ku); } else av = 0; }
          if (av > 0) e = (1 - av) * e + av * (d2G[di] * d2El[di]);
        }
      }
      if (aeM) { const ai = aeM[q]; if (ai >= 0) { const trVal = (aeTN && m < 0) ? aeTN[ai] : aeT[ai]; if (tpD) { if (!(m < 0 && (tpPO || (tpIN && tpIN[ai])))) tpD[ai] += (tpVb ? m - tpVb[this.pres[k]] : m) * aeK * (tpX && m < 0 ? tpX[ai] + (1 - tpXg) * (trVal - tpX[ai]) : trVal); } else e = (1 - aeA) * e + aeA * aeK * trVal; } }
      let w = old + (lFr ? lr * lFr[pst[k]] : lr) * (tFr ? tFr[this.pres[k]] : 1) * (eSc ? eSc[pst[k]] : 1) * m * e;   // (R73 trophic bit 2)
      const crP = w;
      if (w0[k] > 0) w = w < 0 ? 0 : w > wMax ? wMax : w;    // sign preserved
      else w = w > 0 ? 0 : w < -wMax ? -wMax : w;
      ws[k] = w; s += Math.abs(w - old);
      if (cO) { cO.dp[k] += crP - old; cO.dl[k] += ws[k] - old; cO.nW++; if (w !== crP) cO.nClip++; }
      if (this.lastDw) this.lastDw[k] = w - old;
      if (tro && w0[k] > 0 && w > old) tro[this.pres[k]] += w - old;
    }
    if (tpOn) this.tpMid();
    if (cpS) { if (this.p.recvZeroSum > 0) this.rzApply(pl, cpS, cO); if (this.p.credCons > 0) this.ccGate(pl, cpS, cO); if (this.p.credProt > 0) this.cpTrack(pl, cpS); }
    const sfOn = this.p.steerFree > 0; if (sfOn && !(this.p.steerFreeMode > 0)) this.sfMark();
    // v31 (R33) eligUse (0..1, 0 = off): an outcome CONSUMES the eligibility tags it acted on (tag capture): traces shrink by
    // eligUse at every outcome event, so the credit of one choice does not spill into the next trial's outcome.
    if (outcome && this.p.eligUse > 0) { const f = 1 - this.p.eligUse;
      for (let q = 0; q < pl.length; q++) { const k = pl[q]; if (eT) { const n = eS - eT[k]; eT[k] = eS; el[k] = n < 8192 ? el[k] * eP[n] : 0; if (el2) el2[k] = n < 8192 ? el2[k] * eP2[n] : 0; } el[k] *= f; if (el2) el2[k] *= f; } }
    const amB = this.p.anchorMode > 0 && this.p.wAnchor > 0 ? (this.amB || (this.amB = { d: new Float32Array(ws.length), s: new Float64Array(this.N), n: new Int32Array(this.N), ks: [] })) : null;
    if (this.p.wAnchor > 0) {
      const anc = this.p.wAnchor, xP = this.xPre, gP = this.fastE ? this.pG : 1, pr = this.pres;
      const wc = this.p.wConsol > 0 && this.crit && this.crit.uMap ? this.p.wConsol : 0;
      const uMap = wc ? this.crit.uMap : null, u = wc ? this.crit.u : null;
      const gWc = !wc && this.glia && this.p.gliaConsol > 0 ? this.p.gliaConsol : 0;
      const gMap = gWc || (this.glia && this.p.gliaReset > 0) ? this.glia.cellStateTile : null, gVal = gWc ? this.glia.Val : null;
      const gMmp = this.glia && this.p.gliaReset > 0 ? (this.glia.mmpEff || this.glia.mmp) : null;
      for (let q = 0; q < pl.length; q++) {
        const k = pl[q]; if (this.prunedMask && this.prunedMask[k]) continue;
        const pre = pr[k], x = xP[pre] * gP; if (x <= 1e-4) continue;
        let ea = anc;
        if (wc) { const ci = uMap[pre]; if (ci >= 0) { const ku = wc * u[ci]; ea = anc / (1 + ku * ku); } }
        else if (gWc || gMmp) {
          const ci = gMap[pre];
          if (ci >= 0) {
            const mpRaw = gMmp ? gMmp[ci] : 0;
            const mp = mpRaw > 0.35 ? (mpRaw - 0.35) / 0.65 : 0;
            if (gWc) { const ku = gWc * (1 - mp) * gVal[ci]; ea = anc / (1 + ku * ku); }
            if (mp > 0) ea *= (1 + 20 * mp);
          }
        }
        const old = ws[k], w = cpS ? old + Math.min(1, ea * x) * (w0[k] - old) * (1 - this.cp.pi[k]) : old + Math.min(1, ea * x) * (w0[k] - old);
        if (amB) { amB.d[k] = w - old; amB.s[pre] += w - old; amB.n[pre]++; amB.ks.push(k); continue; }
        ws[k] = w; s += Math.abs(w - old); if (cO) cO.da[k] += ws[k] - old;
      }
    }
    if (amB && amB.ks.length) { const ks = amB.ks, pr = this.pres; for (let i = 0; i < ks.length; i++) { const k = ks[i], p0 = pr[k], old = ws[k]; let w = old + amB.s[p0] / amB.n[p0]; if (w0[k] > 0 && w < 0) w = 0; ws[k] = w; s += Math.abs(w - old); if (cO) cO.da[k] += w - old; }
      for (let i = 0; i < ks.length; i++) { const p0 = pr[ks[i]]; amB.s[p0] = 0; amB.n[p0] = 0; } ks.length = 0; }
    if (sfOn && this.p.steerFreeMode > 0) this.sfMark();
    if (cpS && this.p.credProt > 0) this.cpAct = true;
    if (this.fx && this.fx.av) this.avStep(poison);   // canary avTau/avGain/avThr (off = absent)
    const nrmOn = ((this.p.normStr || 0) > 0 && this.p.normStr < 1) || (this.p.normTau || 0) > 1;
    if (this.p.preNorm > 0 && s > 0 && !(this.p.preNormOff > 0) && !((this.p.rateHomeoSlow || 0) > 0)) { if (nrmOn) this._nrmTick = 1; if (!this.npStart) this.buildNp(); for (let i = 0; i < this.N; i++) if (this.npStart[i + 1] > this.npStart[i]) this.normPre(i); this._nrmTick = 0; }
    if (this.fx && this.fx.rh) this.rhsApply();   // canary rateHomeoSlow replaces the per-tick preNorm pull (off = absent)   // v20: competition between targets (preNormOff 1 = diagnosis: no per-tick re-normalisation)
    // R72 postCap (global param, 0/undefined = off): postsynaptic scaling. preNorm gives every presynaptic cell the same outgoing budget, so a
    // receiver's plastic total grows with the number of cells projecting to it (a 4x cortex: ~5x the corticostriatal weight, R72). With postCap > 0
    // a receiver whose excitatory plastic inputs of this rule sum to more than postCap is scaled down to postCap (homeostatic synaptic scaling).
    // postCapRel > 0 instead: the cap is postCapRel x the receiver's own genome (birth) total of those inputs (scale-free).
    const budRel = (this.p.synBudgetRel || 0) > 0 ? +this.p.synBudgetRel : 0, budAbs = (!budRel && (this.p.synBudget || 0) > 0) ? +this.p.synBudget : 0, het = (this.p.synHet || 0) > 0;
    if (this.ld) { if (s > 0) this.ldApply(false); }   // liveDrive replaces the receiver budget (counts only inputs from active cells)
    else if ((params.postCap > 0 || params.postCapRel > 0 || params.scaleInvariant > 0 || budAbs > 0 || budRel > 0) && s > 0) { if (!this.pcStart) this.buildPc(pl); const st = this.pcStart, ix = this.pcIdx, c0 = this.pcW0, rel = budRel ? 0 : (params.postCapRel > 0 ? params.postCapRel : params.scaleInvariant > 0 ? 1.5 : 0), pN = params.postN > 0 ? params.postN : 0;   // synBudget (absolute cap) / synBudgetRel (k x birth incoming sum, body-size invariant)
      const rb = ((params.recvBudget & 2) || params.scaleInvariant > 0) ? (this.rbScaled || (this.rbScaled = this.scaledRecv(st, ix))) : null;   // R76 recvBudget bit 2: only receivers with inputs from a sized region are capped (replaces the postN cutoff; exactly neutral at 1x)
      const dW = het ? this.lastDw : null;
      for (let r = 0, R = st.length - 1; r < R; r++) {
        if (!budAbs && !budRel && (rb ? !rb[r] : (pN && st[r + 1] - st[r] <= pN))) continue;
        let cap = budRel ? budRel * c0[r] : (budAbs || (rel ? rel * c0[r] : params.postCap)); if (this.ecBud) cap *= this.ecBud[this.posts[ix[st[r]]]]; if (this.crCapMul) cap *= this.crCapMul[this.posts[ix[st[r]]]];   // credit trim test: per-receiver cap multiplier (absent = off)   // Phase O econTypes budget multiplier (off = absent)
        let t = 0; for (let q = st[r]; q < st[r + 1]; q++) t += ws[ix[q]];
        const rwc = this.rw && this.rw.ghostOn ? this.rw : null; let jP = -1, sdl = null;   // rewireGhost: sides + retracted ghost mass share the receiver's budget
        if (rwc) { jP = this.posts[ix[st[r]]]; sdl = rwc.sidesBy.get(jP); if (sdl) for (const x of sdl) t += x.w; t += rwc.ghost[jP]; }
        if (t <= cap) continue;
        if (dW) {
          // synHet: shave the excess off punished / non-potentiated inputs first, so rewarded synapses keep their gain.
          let pay = 0; const payI = [];
          for (let q = st[r]; q < st[r + 1]; q++) { const k = ix[q]; if (dW[k] <= 0 && ws[k] > 0) { pay += ws[k]; payI.push(k); } }
          const excess = t - cap;
          if (pay > excess && payI.length) {
            const f = 1 - excess / pay; for (const k of payI) ws[k] *= f;
          } else {
            const f = cap / t; for (let q = st[r]; q < st[r + 1]; q++) ws[ix[q]] *= f;
          }
        } else {
          if ((this.p.addNorm & 2) && !rwc) { this.anProj(ix, st[r], st[r + 1], cap, params.wMax); continue; }
          if (this.cpAct && !rwc && this.cpScale(ix, st[r], st[r + 1], cap, 1e9)) continue;
          const f = cap / t; for (let q = st[r]; q < st[r + 1]; q++) ws[ix[q]] *= f;
          if (rwc) { rwc.ghost[jP] *= f; if (sdl) for (const x of sdl) x.w *= f; }
        }
      }
    }
    this.cpAct = false;
    if (tpOn) this.tpPost(cO);
    if (sfOn) this.sfRestore();
    if (this.p.inCap > 0 && s > 0) this.inCapApply();   // diagnosis flag: no single input above 1/inCap of the receiver budget (0 = off, bit-identical)
    if (this.lastDw && s > 0) this.lastDw.fill(0);
    this.dwSum = s;
  }
  prune() {
    const min = this.pruning.min, use = this.use, ws = this.ws; let n = 0;
    for (let k = 0; k < ws.length; k++) if (use[k] < min) { ws[k] = 0; this.prunedMask[k] = 1; n++; }
    this.pruned = n;
  }
  // Total |w - w_genome| over all synapses: how far learning has moved this brain.
  drift() { let s = 0; for (let k = 0; k < this.ws.length; k++) s += Math.abs(this.ws[k] - this.w0[k]); return s; }
  structDrift() { const wS = this.wStruct || this.ws; let s = 0; for (let k = 0; k < wS.length; k++) s += Math.abs(wS[k] - this.w0[k]); return s; }
  // Smoothed firing rate of a neuron in [0,1] (spikes per substep)
  rate(i) { const td = this.dtF ? this.td : params.traceDecay; return this.fastE ? this.trS[i] * this.trG * (1 - td) : this.trace[i] * (1 - td); }
}
/* ---------------- BRAIN ECONOMY (Phase O; every flag 0 / absent = off, bit-identical) ----------------
 * Short local rules over the hidden cells. "Sellers" = hidden cells with plastic excitatory outputs; "buyers" = the receivers of those synapses.
 *  econObs      passive bookkeeping only (income, spikes, metrics); changes nothing.
 *  econPay  g   backward payment: a seller's income per tick = sum over its plastic synapses of w x (pre spikes x post spikes this tick)
 *               x (0.2 + |dopamine|). Balance B decays with tau 1000 ticks. Every 100 ticks each buyer shifts its plastic input shares
 *               toward richer sellers: w *= exp(0.1 g (min(rel,3) - 1)), renormalised so the buyer's total is unchanged (rel = B / mean B).
 *  econBankrupt th  a seller with rel < th for 5 periods (after a 1000-tick grace) dissolves: its plastic outputs go to 0 and their sum
 *               goes to a pool (never more than half the sellers die). When the pool holds one birth budget (mean seller birth output),
 *               a dead slot is reborn as a daughter of the richest seller: its outputs copy the parent's pattern (scaled to the budget)
 *               and its dendrite is coupled to the parent's input (syn[d] += econRebirth x syn[parent]); it then earns or dies like any seller.
 *  econEnergy c per-spike energy cost: E += (1-E)/200 - c per spike; deficit current -10 (1-E) mV (excitability falls when spent).
 *  econCredit y credit decides learning: credit_j = decaying sum of buyer spikes x |dopamine|; buyer lr x clip(credit/mean, .2, 4)^y.
 *  econTypes pS (+ econTypeH pH, econTypeBS, econTypeBH, econTypeF): each hidden cell draws a type from a hash of its index
 *               (specialist pS, hub pH, else generalist). Budget multiplier (synBudget cap / pay share) bS, bH, 1; specialists keep only
 *               their strongest fraction F of plastic inputs (re-applied every period).
 *  econTime pT (+ econTimeD substeps, econTimeP mV): a hashed fraction pT of hidden cells are time cells: outgoing spikes delivered
 *               econTimeD substeps late (delay line), and a persistent self-drive econTimeP x p, p = max(p decay(tau 40 substeps), spike). */
Object.assign(SpikingNet.prototype, {
  initEcon() {
    const p = this.p, g = this.g, N = this.N, h0 = g.nIn, h1 = g.nIn + g.nHid, pl = this.plastic, pres = this.pres, posts = this.posts, w0 = this.w0;
    const act = (p.econPay > 0 || p.econBankrupt > 0 || p.econEnergy > 0 || p.econCredit > 0 || p.econTypes > 0 || p.econTime > 0);
    const isS = new Uint8Array(N), isB = new Uint8Array(N), outK = Array.from({ length: N }, () => []), inK = Array.from({ length: N }, () => []);
    const K = [];
    for (let q = 0; q < pl.length; q++) { const k = pl[q], i = pres[k], j = posts[k]; if (!(w0[k] > 0) || i < h0 || i >= h1) continue; isS[i] = 1; isB[j] = 1; outK[i].push(k); inK[j].push(k); K.push(k); }
    const S = [], Bu = []; for (let i = 0; i < N; i++) { if (isS[i]) S.push(i); if (isB[i]) Bu.push(i); }
    const bud0 = new Float64Array(N), rcv0 = new Float64Array(N);
    for (const k of K) { bud0[pres[k]] += w0[k]; rcv0[posts[k]] += w0[k]; }
    const type = new Uint8Array(N), hash = i => { let a = (i * 2654435761) ^ 0x5eedec0; a = Math.imul(a ^ (a >>> 15), 0x2c1b3c6d); a = Math.imul(a ^ (a >>> 12), 0x297a2d39); return ((a ^ (a >>> 15)) >>> 0) / 4294967296; };
    const pS = p.econTypes > 0 ? +p.econTypes : 0, pH = pS && p.econTypeH > 0 ? +p.econTypeH : 0;
    if (pS) for (let i = h0; i < h1; i++) { const u = hash(i); type[i] = u < pS ? 1 : (u < pS + pH ? 2 : 0); }
    let bud = null; if (pS) { const bS = p.econTypeBS > 0 ? +p.econTypeBS : 0.6, bH = p.econTypeBH > 0 ? +p.econTypeBH : 1.6; bud = new Float32Array(N).fill(1); for (let i = h0; i < h1; i++) bud[i] = type[i] === 1 ? bS : type[i] === 2 ? bH : 1; this.ecBud = bud; }
    const pT = p.econTime > 0 ? +p.econTime : 0, tc = [];
    if (pT) for (let i = h0; i < h1; i++) if (hash(i + 7919) < pT) tc.push(i);
    this.ec = { act: act && true, S: Int32Array.from(S), Bu: Int32Array.from(Bu), K: Int32Array.from(K), outK, inK, isS, bud0, rcv0, type,
      cnt: new Float32Array(N), cumS: new Float64Array(N), B: new Float64Array(N), cumI: new Float64Array(N), inc: new Float64Array(N), low: new Uint16Array(N),
      dead: new Uint8Array(N), par: new Int32Array(N).fill(-1), born: new Float64Array(N), cr: new Float64Array(N), t: 0, pool: 0, births: 0, deaths: 0, tc: Int32Array.from(tc), log: [],
      En: p.econEnergy > 0 ? new Float32Array(N).fill(1) : null, pers: (pT && p.econTimeP > 0) ? new Float32Array(N) : null,
      ring: (pT && p.econTimeD >= 1) ? new Float32Array(64 * N) : null, rs: 0, isT: new Uint8Array(N), dl: [], nDl: 0 };
    for (const i of tc) this.ec.isT[i] = 1;
    if (p.econCredit > 0) { this.ecLr = new Float32Array(N).fill(1); this.ecLrBuf = new Float32Array(N); }
  },
  ecSub(spk, nSpk) {                         // every substep, after propagation (both engines)
    const ec = this.ec, c = ec.cnt; for (let s = 0; s < nSpk; s++) c[spk[s]]++;
    if (!ec.act) return;
    const N = this.N, syn = this.syn, ws = this.ws, p = this.p, mk = this.fDense === false ? this.mk : null;
    if (ec.nDl) for (let q = 0; q < ec.nDl; q++) { const ks = ec.outK[ec.dl[q]]; for (let z = 0; z < ks.length; z++) ws[ks[z]] = 0; }   // dissolved sellers keep no output
    if (ec.ring) {                           // delay lines of time cells: cancel the immediate delivery, deliver D substeps later
      const D = Math.min(63, Math.max(1, Math.round(p.econTimeD))), rg = ec.ring, st = this.start, ps = this.posts, isT = ec.isT;
      for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (!isT[i]) continue; const o = ((ec.rs + D) & 63) * N;
        for (let k = st[i], e = st[i + 1]; k < e; k++) { const j = ps[k], w = ws[k]; syn[j] -= w; rg[o + j] += w; } }
      const o = ec.rs * N; for (let j = 0; j < N; j++) { const d = rg[o + j]; if (d !== 0) { syn[j] += d; rg[o + j] = 0; if (mk) mk[j] = 1; } }
      ec.rs = (ec.rs + 1) & 63;
    }
    if (ec.pers) { const P = ec.pers, T = ec.tc, a = 0.975, kP = +p.econTimeP, isT = ec.isT;   // persistent activity (tau 40 substeps)
      for (let q = 0; q < T.length; q++) P[T[q]] *= a; for (let s = 0; s < nSpk; s++) if (isT[spk[s]]) P[spk[s]] = 1;
      for (let q = 0; q < T.length; q++) { const i = T[q], x = P[i]; if (x > 1e-3) { syn[i] += kP * x; if (mk) mk[i] = 1; } } }
    if (ec.En) { const En = ec.En, cE = +p.econEnergy, h0 = this.g.nIn, h1 = h0 + this.g.nHid;
      for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (i >= h0 && i < h1) En[i] -= cE; }
      for (let i = h0; i < h1; i++) { let e = En[i] + (1 - En[i]) * 0.005; if (e < 0) e = 0; En[i] = e; if (e < 0.999) { syn[i] -= 10 * (1 - e); if (mk) mk[i] = 1; } } }
    if (ec.births) { const par = ec.par, kap = p.econRebirth > 0 ? +p.econRebirth : 0.7; for (let q = 0; q < ec.S.length; q++) { const d = ec.S[q], pa = par[d]; if (pa >= 0 && !ec.dead[d]) { syn[d] += kap * syn[pa]; if (mk) mk[d] = 1; } } }
  },
  ecTick() {                                 // once per tick, at the start of modulate (dopamine of the previous tick)
    const ec = this.ec, c = ec.cnt, ws = this.ws, pres = this.pres, posts = this.posts, K = ec.K, inc = ec.inc, dB = 0.999, p = this.p;
    const credit = Math.abs(this.mods[0] || 0), price = 0.2 + credit, bud = this.ecBud;
    for (let q = 0; q < K.length; q++) { const k = K[q], i = pres[k], j = posts[k]; const ci = c[i]; if (ci === 0) continue; const cj = c[j]; if (cj === 0) continue; const w = ws[k]; if (w > 0) inc[i] += w * ci * cj; }
    const S = ec.S; for (let q = 0; q < S.length; q++) { const i = S[q], x = inc[i] * price * (bud ? bud[i] : 1); ec.B[i] = ec.B[i] * dB + x; ec.cumI[i] += x; inc[i] = 0; }
    if (this.ecLr) { const Bu = ec.Bu; for (let q = 0; q < Bu.length; q++) { const j = Bu[q]; ec.cr[j] = ec.cr[j] * dB + c[j] * credit; } }
    for (let i = 0; i < c.length; i++) if (c[i]) { ec.cumS[i] += c[i]; c[i] = 0; }
    ec.t++;
    if (ec.act && params.plasticity && ec.t % 100 === 0) this.ecPeriod();
  },
  ecPeriod() {
    const ec = this.ec, p = this.p, ws = this.ws, pres = this.pres, S = ec.S, B = ec.B, dead = ec.dead;
    let mB = 0, nA = 0; for (let q = 0; q < S.length; q++) { const i = S[q]; if (!dead[i]) { mB += B[i]; nA++; } } mB = nA ? mB / nA : 0;
    const rel = i => mB > 0 ? B[i] / mB : 1;
    if (p.econPay > 0 && mB > 0) { const gk = 0.1 * p.econPay;   // buyers shift input shares toward paid sellers (total unchanged)
      for (const j of ec.Bu) { const ks = ec.inK[j]; let W = 0, WF = 0; for (const k of ks) { const w = ws[k]; if (w > 0) { const f = Math.exp(gk * (Math.min(3, rel(pres[k])) - 1)); W += w; WF += w * f; } }
        if (W > 0 && WF > 0) { const nrm = W / WF; for (const k of ks) { const w = ws[k]; if (w > 0) ws[k] = w * Math.exp(gk * (Math.min(3, rel(pres[k])) - 1)) * nrm; } } } }
    if (p.econTypes > 0 && p.econTypeF > 0) { const F = +p.econTypeF;   // specialists keep only their strongest inputs
      for (const j of ec.Bu) { if (ec.type[j] !== 1) continue; const ks = ec.inK[j].filter(k => ws[k] > 0).sort((a, b) => ws[b] - ws[a]); const keep = Math.max(1, Math.ceil(F * ec.inK[j].length)); for (let z = keep; z < ks.length; z++) ws[ks[z]] = 0; } }
    if (this.ecLr) { const Bu = ec.Bu, y = +p.econCredit; let m = 0; for (const j of Bu) m += ec.cr[j]; m /= Math.max(1, Bu.length); if (m > 0) for (const j of Bu) this.ecLr[j] = Math.pow(clamp(ec.cr[j] / m, 0.2, 4), y); }
    if (p.econBankrupt > 0 && mB > 0) {
      const th = +p.econBankrupt, grace = 1000; let nDead = 0; for (const i of S) nDead += dead[i];
      for (const i of S) { if (dead[i]) continue; ec.low[i] = rel(i) < th ? ec.low[i] + 1 : 0;
        if (ec.low[i] >= 5 && ec.t - ec.born[i] >= grace && (nDead + 1) * 2 <= S.length) { let x = 0; for (const k of ec.outK[i]) { if (ws[k] > 0) x += ws[k]; ws[k] = 0; this.elig[k] = 0; }
          ec.pool += x; dead[i] = 1; ec.par[i] = -1; ec.low[i] = 0; nDead++; ec.deaths++; ec.log.push([ec.t, -1, i]); } }
      const cost = (() => { let s = 0; for (const i of S) s += ec.bud0[i]; return s / Math.max(1, S.length); })();
      while (ec.pool >= cost && cost > 0) {
        let d = -1; for (const i of S) if (dead[i]) { d = i; break; } if (d < 0) break;
        let pa = -1, best = -1; for (const i of S) { if (dead[i] || ec.par[i] >= 0 || ec.t - ec.born[i] < grace) continue; const r = rel(i); if (r > best) { best = r; pa = i; } } if (pa < 0) break;
        const pw = new Map(); let pm = 0, pn = 0; for (const k of ec.outK[pa]) { if (ws[k] > 0) { pw.set(this.posts[k], ws[k]); pm += ws[k]; pn++; } } pm = pn ? pm / pn : 0;
        const ks = ec.outK[d]; let tot = 0; const nw = ks.map(k => { const v = pw.has(this.posts[k]) ? pw.get(this.posts[k]) : pm; tot += v; return v; });
        if (!(tot > 0)) break; const sc = cost / tot; ks.forEach((k, z) => { ws[k] = nw[z] * sc; this.elig[k] = 0; });
        dead[d] = 0; ec.par[d] = pa; ec.born[d] = ec.t; ec.B[d] = mB; ec.low[d] = 0; ec.pool -= cost; ec.births++; ec.log.push([ec.t, 1, d, pa]);
      }
    }
    const dl = []; for (const i of S) if (dead[i]) dl.push(i); ec.dl = dl; ec.nDl = dl.length;
  },
  ecLrMix(lFr) {                             // credit-scaled per-receiver learning rate composed with any existing per-receiver factor
    const b = this.ecLrBuf, e = this.ecLr; for (let i = 0; i < b.length; i++) b[i] = (lFr ? lFr[i] : 1) * e[i]; return b;
  },
  ecExport() { const ec = this.ec; return { B: Float64Array.from(ec.B), cumI: Float64Array.from(ec.cumI), cumS: Float64Array.from(ec.cumS), low: Uint16Array.from(ec.low), dead: Uint8Array.from(ec.dead), par: Int32Array.from(ec.par), born: Float64Array.from(ec.born), cr: Float64Array.from(ec.cr), t: ec.t, pool: ec.pool, births: ec.births, deaths: ec.deaths, log: ec.log.slice(), lr: this.ecLr ? Float32Array.from(this.ecLr) : null }; },
  ecImport(s) { const ec = this.ec; if (!ec || !s) return; ec.B.set(s.B); ec.cumI.set(s.cumI); ec.cumS.set(s.cumS); ec.low.set(s.low); ec.dead.set(s.dead); ec.par.set(s.par); ec.born.set(s.born); ec.cr.set(s.cr); ec.t = s.t; ec.pool = s.pool; ec.births = s.births; ec.deaths = s.deaths; ec.log = s.log.slice(); if (s.lr && this.ecLr) this.ecLr.set(s.lr);
    const dl = []; for (const i of ec.S) if (ec.dead[i]) dl.push(i); ec.dl = dl; ec.nDl = dl.length; },
  econStats() {                              // economy metrics (also for brains with every econ rule off, via econObs)
    const ec = this.ec; if (!ec) return null; const ws = this.ws, S = Array.from(ec.S), Bu = Array.from(ec.Bu);
    const gini = a => { const x = a.slice().sort((u, v) => u - v), n = x.length; let s = 0, t = 0; for (let i = 0; i < n; i++) { s += (2 * (i + 1) - n - 1) * x[i]; t += x[i]; } return t > 0 ? s / (n * t) : 0; };
    const cv = a => { const n = a.length; if (!n) return 0; const m = a.reduce((u, v) => u + v, 0) / n; if (!(m > 0)) return 0; return Math.sqrt(a.reduce((u, v) => u + (v - m) * (v - m), 0) / n) / m; };
    const inc = S.map(i => ec.cumI[i]), sInc = inc.slice().sort((a, b) => b - a), tot = sInc.reduce((a, b) => a + b, 0), top = Math.max(1, Math.round(0.1 * sInc.length));
    const outT = S.map(i => { let x = 0; for (const k of ec.outK[i]) if (ws[k] > 0) x += ws[k]; return x; });
    const rcvRel = Bu.map(j => { let x = 0; for (const k of ec.inK[j]) if (ws[k] > 0) x += ws[k]; return ec.rcv0[j] > 0 ? x / ec.rcv0[j] : 0; });
    const hhi = Bu.map(j => { let W = 0, H = 0; for (const k of ec.inK[j]) if (ws[k] > 0) W += ws[k]; if (!(W > 0)) return 1; for (const k of ec.inK[j]) if (ws[k] > 0) H += (ws[k] / W) ** 2; return H; });
    const nIn = Bu.map(j => ec.inK[j].length), mean = a => a.length ? a.reduce((u, v) => u + v, 0) / a.length : 0;
    const silent = S.filter(i => ec.cumS[i] === 0).length, paid0 = S.filter(i => ec.cumI[i] === 0).length;
    return { sellers: S.length, buyers: Bu.length, ticks: ec.t, payGini: +gini(inc).toFixed(4), payTop10: tot > 0 ? +(sInc.slice(0, top).reduce((a, b) => a + b, 0) / tot).toFixed(4) : 0,
      unpaidFrac: +(paid0 / Math.max(1, S.length)).toFixed(4), silentFrac: +(silent / Math.max(1, S.length)).toFixed(4),
      sellerBudgetCV: +cv(outT).toFixed(4), sellerBudgetGini: +gini(outT).toFixed(4), buyerBudgetRel: +mean(rcvRel).toFixed(4), buyerBudgetCV: +cv(rcvRel).toFixed(4),
      inputHHI: +mean(hhi).toFixed(4), effInputs: +mean(hhi.map(h => 1 / h)).toFixed(3), fanIn: +mean(nIn).toFixed(2),
      births: ec.births, deaths: ec.deaths, alive: S.length - S.filter(i => ec.dead[i]).length, turnoverPer1k: +(1000 * (ec.births + ec.deaths) / Math.max(1, ec.t)).toFixed(3) };
  },
});
/* ---------------- BRAIN CURIOSITY (Phase P; every flag 0 / absent = off, bit-identical) ----------------
 *  curioAvoid c  exploration drive. reward rate: short EMA (tau 300 ticks) and long EMA (tau 1500 ticks) of food events;
 *                boredom b = clip(1 - short/long, 0, 1) once the long rate is above 0.0005/tick. While b > 0, every spike of a cell with
 *                inhibitory (NoGo) synapses onto outputs delivers only (1 - c b) of that inhibition, so currently-avoided stimuli get
 *                sampled when reward dries up. No stimulus identity, no world knowledge.
 *  goDecay f     Go-side (plastic excitatory) weights relax toward their birth value w0 by a fraction f per 1000 ticks, checked every
 *                10 ticks; a synapse that was potentiated since the last check is "reinforced" and skips the relaxation. */
Object.assign(SpikingNet.prototype, {
  initCurio() {
    const g = this.g, N = this.N, o0 = g.nIn + g.nHid, p = this.p, st = this.start, ps = this.posts, ws = this.ws;
    const cA = p.curioAvoid > 0 ? +p.curioAvoid : 0, gD = p.goDecay > 0 ? +p.goDecay : 0;
    const hasNo = new Uint8Array(N); let any = 0;
    if (cA) for (let i = 0; i < N; i++) for (let k = st[i], e = st[i + 1]; k < e; k++) if (ws[k] < 0 && ps[k] >= o0) { hasNo[i] = 1; any = 1; break; }
    const K = []; if (gD) for (let q = 0; q < this.plastic.length; q++) { const k = this.plastic[q]; if (this.w0[k] > 0) K.push(k); }
    this.cu = { cA, gD, hasNo: any ? hasNo : null, o0, rS: 0, rL: 0, b: 0, t: 0, K: Int32Array.from(K), wPrev: Float32Array.from(K, k => ws[k]), rate: gD ? -Math.log(1 - Math.min(0.99, gD)) / 1000 : 0 };
  },
  cuSub(spk, nSpk) {                         // every substep, after propagation (both engines)
    const cu = this.cu; if (!cu.hasNo || cu.b <= 0.001) return;
    const f = cu.cA * cu.b, hn = cu.hasNo, st = this.start, ps = this.posts, ws = this.ws, syn = this.syn, o0 = cu.o0, mk = this.fDense === false ? this.mk : null;
    for (let s = 0; s < nSpk; s++) { const i = spk[s]; if (!hn[i]) continue;
      for (let k = st[i], e = st[i + 1]; k < e; k++) if (ws[k] < 0 && ps[k] >= o0) { syn[ps[k]] -= ws[k] * f; if (mk) mk[ps[k]] = 1; } }
  },
  cuTick(food) {                             // once per tick at the start of modulate (food events of this tick)
    const cu = this.cu; cu.t++;
    if (cu.cA) { cu.rS += ((food > 0 ? 1 : 0) - cu.rS) / 300; cu.rL += ((food > 0 ? 1 : 0) - cu.rL) / 1500;
      cu.b = cu.rL > 0.0005 ? Math.min(1, Math.max(0, 1 - cu.rS / cu.rL)) : 0; }
    if (cu.gD && params.plasticity && cu.t % 10 === 0) { const K = cu.K, wP = cu.wPrev, ws = this.ws, w0 = this.w0, r = cu.rate * 10;
      for (let q = 0; q < K.length; q++) { const k = K[q], w = ws[k]; if (w > wP[q] + 1e-3 * w0[k]) { wP[q] = w; continue; }
        const nw = w + r * (w0[k] - w); ws[k] = nw; wP[q] = nw; } }
  },
  cuExport() { const cu = this.cu; return { rS: cu.rS, rL: cu.rL, b: cu.b, t: cu.t }; },
  cuImport(s) { const cu = this.cu; if (!cu || !s) return; cu.rS = s.rS; cu.rL = s.rL; cu.b = s.b; cu.t = s.t; const K = cu.K; for (let q = 0; q < K.length; q++) cu.wPrev[q] = this.ws[K[q]]; },
});
/* ---------------- ACTIVITY REWIRE (Phase P+; every flag 0 / absent = off, bit-identical) ----------------
 *  rewireObs        count spikes and report ray/dead-input metrics; changes nothing.
 *  rewireSilent W   synapses whose current presynaptic cell has not spiked for W ticks retract (plastic excitatory only).
 *                   Their weight is a budget that regrows onto active nearby cells (spatial g.pos, radius rewireRad or 0.6):
 *                   existing inputs from those cells are strengthened, otherwise the freed edge is retargeted (side list;
 *                   CSR weight stays 0 so delivery/STDP of the original pre are unchanged). At most half of a post's
 *                   inputs are retracted in one period (every 100 ticks, after a W-tick grace).
 *  rewireGrow T     development-time version: T warmup ticks with random input drive, one rewire pass, then membrane
 *                   and traces are reset so only the wiring change remains.
 *  rewireRad r      neighbourhood radius on the body sheet (default 0.6).
 *  rewireFrac f     only this fraction (0..1, default 1) of the freed weight is regrown; the rest disappears (f=0: pure pruning).
 *  rewireSheet 1    regrow only onto live sheet cells (cells with an eye input): no input cells, no deep cells.
 *  rewireNoLife 1   development only: no in-life passes (rewireGrow warmup is the only rewiring). Silence of a sensory cell in life means 'stimulus absent', not 'dead';
 *                   silence under spontaneous drive on every input channel means 'no path from any sensor'.
 *  rewireGhost 1    the (1-rewireFrac) share of a retracted weight is not deleted: it stays as inert 'ghost' mass inside the receiver's synBudgetRel budget
 *                   (as the dead synapses' weight did originally), and moved side weights count toward that budget too, so freeing a silent
 *                   synapse cannot hand the live inputs more total drive than the receiver was allowed.
 *  rewireKeep 1    the retracted fraction (rewireFrac) leaves the silent synapse and goes to new standalone side synapses; the rest stays ON the silent synapse
 *                   (inert, still under the budget and the flux rules exactly as before). rewireFrac->0 is then bit-identical to no rewiring in delivery.
 *  rewireSame 1     (implies sheet) keep the receiver's receptor-class mix: each class gets the freed weight in proportion to its live
 *                   input weight and it goes onto live sheet cells of that class within rewireRad of an existing live input of that class. */
Object.assign(SpikingNet.prototype, {
  initRewire() {
    const p = this.p, g = this.g, N = this.N, h0 = g.nIn, h1 = g.nIn + g.nHid, pl = this.plastic, pres = this.pres, posts = this.posts, w0 = this.w0;
    const act = (p.rewireSilent > 0) && !(p.rewireNoLife > 0), anyW = p.rewireSilent > 0;
    const inK = Array.from({ length: N }, () => []);
    for (let q = 0; q < pl.length; q++) { const k = pl[q]; if (w0[k] > 0) inK[posts[k]].push(k); }
    this.rw = { act, W: anyW ? Math.max(50, +p.rewireSilent) : 0, rad: p.rewireRad > 0 ? +p.rewireRad : 0.6,
      last: new Int32Array(N).fill(-1e9), cumS: new Float64Array(N), inK, sides: [], nSide: 0, sideOf: new Int32Array(this.ws.length).fill(-1),
      t: 0, nRetract: 0, nRetarget: 0, nMerge: 0, nGrow: 0,
      frac: p.rewireFrac > 0 ? Math.min(1, +p.rewireFrac) : (p.rewireFrac === 0 ? 0 : 1), same: p.rewireSame > 0, keep: p.rewireKeep > 0, sheet: p.rewireSame > 0 || p.rewireSheet > 0,
      corr: p.rewireCorr > 0 || p.rewireCorrMod > 0, mod: p.rewireCorrMod > 0 ? (p.rewireCorrMod | 0) : 0, typ: new Int8Array(N).fill(-1), ghostOn: p.rewireGhost > 0, ghost: new Float64Array(N), sidesBy: new Map() };
    if (this.rw.corr) { const rIdx = new Int32Array(N).fill(-1), rows = []; for (let j = h0; j < h1; j++) if (inK[j].length) { rIdx[j] = rows.length; rows.push(j); }
      Object.assign(this.rw, { rIdx, rows, cv: new Float32Array(rows.length * h1), mi: new Float64Array(N), cnt: new Float64Array(N), ns: 0, cn: 0, h1 });
      if (this.rw.mod) {   // rewireCorrMod: three-factor regrow. eligibility e = EMA_L of centred co-activity, R = running mean of e x global dopamine (this.mods[0], signed); sgn = sign of the receiver's own fixed output effect (sum of its non-plastic outgoing weights into the output layer)
        const sg = new Int8Array(rows.length), isP = this.isPlastic;
        for (let k = 0; k < this.ws.length; k++) { const r = rIdx[pres[k]]; if (r >= 0 && posts[k] >= h1 && !(isP && isP[k])) sg[r] += w0[k] > 0 ? 1 : w0[k] < 0 ? -1 : 0; }
        const D = p.rewireModShuf > 0 ? p.rewireModShuf | 0 : 0;
        Object.assign(this.rw, { el: new Float32Array(rows.length * h1), R: new Float32Array(rows.length * h1), sgn: sg, L: p.rewireModLen > 0 ? +p.rewireModLen : 30, D, ring: D ? new Float32Array(D) : null }); } }
    { const nI = g.nIn; for (let k = 0; k < this.ws.length; k++) { const a = pres[k], b = posts[k]; if (a < nI && b >= h0 && b < h1) this.rw.typ[b] = a % 3; } }   // sheet cell -> receptor class (input channel % 3) of its single eye input
    if (p.rewireGrow > 0) { const was = this.rw.act; this.rw.act = true; this.rwGrow(+p.rewireGrow); this.rw.act = was; }
    if (p.rewirePrune > 0) { const was = this.rw.act; this.rw.act = true; this.rwGrow(+p.rewirePrune, true); this.rw.act = was; }
  },
  rwSub(spk, nSpk) {                         // every substep, after propagation
    const rw = this.rw, last = rw.last, t = rw.t, cum = rw.cumS;
    if (rw.corr) { rw.ns++; const c = rw.cnt; for (let s = 0; s < nSpk; s++) c[spk[s]]++; }
    for (let s = 0; s < nSpk; s++) { const i = spk[s]; last[i] = t; cum[i]++; }
    if (!rw.nSide) return;
    const syn = this.syn, S = rw.sides, mk = this.fDense === false ? this.mk : null, sp = this.spiked;
    for (let q = 0; q < rw.nSide; q++) { const s = S[q]; if (s.w !== 0 && sp[s.pre]) { syn[s.post] += s.w; if (mk) mk[s.post] = 1; } }
  },
  rwStdp() {                                 // same moment as stdp (traces still from the previous substep)
    const rw = this.rw; if (!rw.nSide || !params.plasticity) return;
    const sp = this.spiked, xPre = this.xPre, xPost = this.xPost, aM = this.p.aMinus || 0.3, d = this.dElig;
    const gP = this.fastE ? this.pG : 1, gQ = this.fastE ? this.qG : 1, S = rw.sides;
    for (let q = 0; q < rw.nSide; q++) { const s = S[q]; if (s.pre < 0) continue; s.e *= d; if (sp[s.post]) s.e += xPre[s.pre] * gP; if (sp[s.pre]) s.e -= aM * xPost[s.post] * gQ; }
  },
  rwTick() {                                 // once per tick, in modulate
    const rw = this.rw; rw.t++;
    if (rw.corr) this.rwCorrTick();
    if (rw.act && params.plasticity && rw.t >= rw.W && rw.t % rw.W === 0 && rw.t <= 3 * rw.W) this.rwPeriod();   // critical period: at most 3 passes
    if (rw.nSide && this.learning && params.plasticity) {
      const lr = this.p.lr, M = this.mod, wMax = params.wMax || 15, S = rw.sides;
      for (let q = 0; q < rw.nSide; q++) { if (S[q].pre < 0) continue; let w = S[q].w + lr * M * S[q].e; if (w < 0) w = 0; if (w > wMax) w = wMax; S[q].w = w; }
    }
  },
  rwPeriod() {
    const rw = this.rw, N = this.N, g = this.g, h0 = g.nIn, h1 = g.nIn + g.nHid, pos = g.pos, t = rw.t, W = rw.W, rad = rw.rad, last = rw.last;
    const ws = this.ws, w0 = this.w0, pres = this.pres, posts = this.posts, elig = this.elig;
    const silent = i => (t - last[i]) >= W;
    const preOf = k => { const q = rw.sideOf[k]; return q >= 0 ? rw.sides[q].pre : pres[k]; };
    const wOf = k => { const q = rw.sideOf[k]; return q >= 0 ? rw.sides[q].w : ws[k]; };
    const setW = (k, w) => { const q = rw.sideOf[k]; if (q >= 0) rw.sides[q].w = w; else ws[k] = w; };
    const live = []; for (let i = 0; i < h1; i++) if (!silent(i) && (!rw.sheet || rw.typ[i] >= 0)) live.push(i);
    const liveAll = rw.sheet ? null : live;
    if (!live.length) return;
    const dist2 = (a, b) => { const pa = pos && pos[a], pb = pos && pos[b]; if (!pa || !pb) return 0; const dx = pa[0] - pb[0], dy = (pa[1] || 0) - (pb[1] || 0); return dx * dx + dy * dy; };
    const rad2 = rad * rad;
    const near = (src) => { const o = []; for (const i of live) { if (i === src) continue; if (!pos || !pos[src] || dist2(i, src) <= rad2) o.push(i); } return o.length ? o : live.filter(i => i !== src); };
    for (let j = h0; j < h1; j++) {
      const ks = rw.inK[j]; if (!ks.length) continue;
      const dead = []; let nLive = 0; for (const k of ks) { if (wOf(k) > 0) { if (silent(preOf(k))) dead.push(k); else nLive++; } }
      if (!dead.length) continue;
      const cap = Math.max(1, (dead.length + nLive) >> 1); if (dead.length > cap) dead.length = cap;   // at most half
      const LOG = SpikingArena.__rwLog, ph = rw.inGrow ? 0 : 1;
      let pool = 0;
      if (rw.keep) { for (const k of dead) { const w = wOf(k), mv = w * rw.frac; if (LOG) LOG.push(['r', ph, t, j, preOf(k), mv]); pool += mv; setW(k, w - mv); rw.nRetract++; } }   // rewireKeep: the freed fraction leaves the silent synapse, the rest stays on it (in budget, inert)
      else for (const k of dead) { if (LOG) LOG.push(['r', ph, t, j, preOf(k), wOf(k)]); pool += wOf(k); setW(k, 0); if (elig) elig[k] = 0; const q = rw.sideOf[k]; if (q >= 0) { rw.sides[q].e = 0; rw.sides[q].pre = -1; } rw.nRetract++; }
      if (!rw.keep) { if (rw.ghostOn) rw.ghost[j] += pool * (1 - rw.frac);
      pool *= rw.frac; }                        // rewireFrac: only this fraction of the freed weight is regrown (the rest simply disappears)
      if (!(pool > 0)) continue;
      const from = new Map(); for (const k of ks) { const w = wOf(k); if (w > 0) from.set(preOf(k), k); }
      if (rw.corr) {                          // rewireCorr: freed weight goes to live hidden cells within rewireRad of the receiver in proportion to their positive running co-activity (covariance) with it (top 8)
        const r = rw.rIdx[j], o = r * rw.h1, mj = rw.mi[j], sc = [];
        for (const i of live) { if (i < h0 || i === j) continue; if (pos && pos[j] && pos[i] && dist2(i, j) > rad2) continue; let c; if (rw.mod) { const R = rw.R[o + i], sg = rw.mod === 1 ? rw.sgn[r] : 0; c = sg > 0 ? R : sg < 0 ? -R : Math.abs(R); if (!(c > 1e-12)) continue; } else c = rw.cv[o + i] - rw.mi[i] * mj; if (c > 0) sc.push([i, c]); }
        sc.sort((a, b) => b[1] - a[1]); sc.length = Math.min(sc.length, 8); let tot = 0; for (const e of sc) tot += e[1];
        if (!(tot > 0)) { rw.nFb = (rw.nFb || 0) + 1; const k0 = dead[0]; setW(k0, wOf(k0) + pool); continue; }   // no correlated candidate: the weight stays where it was
        rw.nOk = (rw.nOk || 0) + 1;
        let si3 = 0;
        for (const [i, c] of sc) { const amt3 = pool * c / tot, exist = from.get(i);
          if (exist != null) { if (LOG) LOG.push(['m', ph, t, j, i, amt3]); setW(exist, wOf(exist) + amt3); rw.nMerge++; continue; }
          if (rw.keep) { const sd = { pre: i, post: j, w: amt3, e: 0, k: -1 }; if (LOG) LOG.push(['s', ph, t, j, i, amt3]); this.rwSideAdd(sd); rw.nRetarget++; continue; }
          let k = dead[si3++]; while (k != null && rw.sideOf[k] >= 0 && rw.sides[rw.sideOf[k]].pre >= 0) k = dead[si3++];
          if (k == null) { const e = ks.find(x => wOf(x) > 0 && !silent(preOf(x))); if (e != null) setW(e, wOf(e) + amt3); continue; }
          ws[k] = 0; if (elig) elig[k] = 0; if (LOG) LOG.push(['s', ph, t, j, i, amt3]);
          const side = { pre: i, post: j, w: amt3, e: 0, k }; rw.sideOf[k] = rw.sides.length; this.rwSideAdd(side); rw.nRetarget++; from.set(i, k); }
        continue;
      }
      if (rw.same) {                          // rewireSame: keep the receiver's receptor-class mix; grow only onto live sheet cells of the same class near its existing live inputs
        const typW = [0, 0, 0], typSrc = [[], [], []];
        for (const k of ks) { const w = wOf(k); if (w > 0 && !silent(preOf(k)) && rw.typ[preOf(k)] >= 0) { const ty = rw.typ[preOf(k)]; typW[ty] += w; typSrc[ty].push(preOf(k)); } }
        const tot = typW[0] + typW[1] + typW[2];
        if (!(tot > 0)) { const k0 = dead[0]; setW(k0, pool); continue; }
        let si2 = 0;
        for (let ty = 0; ty < 3; ty++) {
          if (!(typW[ty] > 0)) continue; const part = pool * typW[ty] / tot, srcs = typSrc[ty];
          const cs = live.filter(i => i !== j && rw.typ[i] === ty && srcs.some(e => dist2(i, e) <= rad2));
          const tg = cs.length ? cs : srcs, amt2 = part / tg.length;
          for (const i of tg) {
            const exist = from.get(i);
            if (exist != null) { if (LOG) LOG.push(['m', ph, t, j, i, amt2]); setW(exist, wOf(exist) + amt2); rw.nMerge++; continue; }
            if (rw.keep) { const sd = { pre: i, post: j, w: amt2, e: 0, k: -1 }; if (LOG) LOG.push(['s', ph, t, j, i, amt2]); this.rwSideAdd(sd); rw.nRetarget++; continue; }
            let k = dead[si2++]; while (k != null && rw.sideOf[k] >= 0 && rw.sides[rw.sideOf[k]].pre >= 0) k = dead[si2++];
            if (k == null) { const e = ks.find(x => wOf(x) > 0 && !silent(preOf(x))); if (e != null) setW(e, wOf(e) + amt2); continue; }
            ws[k] = 0; if (elig) elig[k] = 0;
            if (LOG) LOG.push(['s', ph, t, j, i, amt2]);
            const side = { pre: i, post: j, w: amt2, e: 0, k };
            rw.sideOf[k] = rw.sides.length; this.rwSideAdd(side); rw.nRetarget++; from.set(i, k);
          }
        }
        continue;
      }
      const cands = [];
      for (const k of dead) for (const i of near(pres[k])) if (i !== j && !cands.includes(i)) cands.push(i);
      const share = cands.slice();
      if (!share.length) { const k0 = dead[0]; setW(k0, pool); continue; }   // nowhere to go: restore on the first edge
      const amt = pool / share.length; let si = 0;
      for (const i of share) {
        const exist = from.get(i);
        if (exist != null) { if (LOG) LOG.push(['m', ph, t, j, i, amt]); setW(exist, wOf(exist) + amt); rw.nMerge++; from.set(i, exist); }
        else {
          if (rw.keep) { const sd = { pre: i, post: j, w: amt, e: 0, k: -1 }; if (LOG) LOG.push(['s', ph, t, j, i, amt]); this.rwSideAdd(sd); rw.nRetarget++; continue; }
          let k = dead[si++]; while (k != null && rw.sideOf[k] >= 0 && rw.sides[rw.sideOf[k]].pre >= 0) k = dead[si++];
          if (k == null) { const e = ks.find(x => wOf(x) > 0 && !silent(preOf(x))); if (e != null) setW(e, wOf(e) + amt); continue; }
          ws[k] = 0; if (elig) elig[k] = 0;
          if (LOG) LOG.push(['s', ph, t, j, i, amt]);
          const side = { pre: i, post: j, w: amt, e: 0, k };
          rw.sideOf[k] = rw.sides.length; this.rwSideAdd(side); rw.nRetarget++; from.set(i, k);
        }
      }
    }
  },
  rwCorrTick() {                             // running co-activity (spikes per substep, running mean then tau 1000 ticks) of every hidden cell with every receiver
    const rw = this.rw, h1 = rw.h1, cnt = rw.cnt, mi = rw.mi, cv = rw.cv, ns = rw.ns || 1; rw.ns = 0; const n = ++rw.cn, a = 1 / Math.min(n, 1000), nI = this.g.nIn;
    for (let i = 0; i < h1; i++) { const x = cnt[i] / ns; cnt[i] = x; }
    if (rw.mod) {
      let m = this.mods[0]; if (rw.D) { const q = (n - 1) % rw.D, old = rw.ring[q]; rw.ring[q] = m; m = n > rw.D ? old : 0; }   // shuffled control: the reward signal is replayed D ticks late
      const el = rw.el, R = rw.R, dl = 1 / rw.L, kl = 1 - dl;
      for (let r = 0; r < rw.rows.length; r++) { const rr = rw.rows[r], dxr = cnt[rr] - mi[rr], o = r * h1; for (let i = nI; i < h1; i++) { const e = el[o + i] * kl + (cnt[i] - mi[i]) * dxr; el[o + i] = e; R[o + i] += (e * m - R[o + i]) * a; } }
    }
    for (let r = 0; r < rw.rows.length; r++) { const xr = cnt[rw.rows[r]], o = r * h1; for (let i = nI; i < h1; i++) cv[o + i] += (cnt[i] * xr - cv[o + i]) * a; }
    for (let i = 0; i < h1; i++) { mi[i] += (cnt[i] - mi[i]) * a; cnt[i] = 0; }
  },
  rwPruneDead() {                            // rewirePrune T: after T warmup ticks of random drive on every input channel, plastic synapses from cells that never spiked are zeroed AND removed from the budget sum (w0 = 0)
    const rw = this.rw, pl = this.plastic, w0 = this.w0, ws = this.ws, pres = this.pres, nIn = this.g.nIn; let n = 0;
    for (let q = 0; q < pl.length; q++) { const k = pl[q]; if (!(w0[k] > 0)) continue; const i = pres[k]; if (i >= nIn && rw.cumS[i] === 0) { ws[k] = 0; w0[k] = 0; n++; } }
    rw.nPruned = n;
  },
  initDrive() {
    const K = []; for (let q = 0; q < this.plastic.length; q++) { const k = this.plastic[q]; if (this.w0[k] > 0) K.push(k); }
    this.ds = { f: +this.p.driveScale, K: Int32Array.from(K), sv: new Float32Array(K.length), in: false };
  },
  dsStep() {                                 // excitatory plastic synapses deliver f x their weight in this substep; weights themselves (learning, budget) are untouched
    const ds = this.ds, K = ds.K, ws = this.ws, sv = ds.sv, f = ds.f;
    for (let q = 0; q < K.length; q++) { const k = K[q]; sv[q] = ws[k]; ws[k] = sv[q] * f; }
    ds.in = true; this.step(); ds.in = false;
    for (let q = 0; q < K.length; q++) ws[K[q]] = sv[q];
  },
  rwSideAdd(side) { const rw = this.rw; rw.sides.push(side); rw.nSide = rw.sides.length; let a = rw.sidesBy.get(side.post); if (!a) rw.sidesBy.set(side.post, a = []); a.push(side); },
  rwGrow(T, prune) {                              // short spontaneous activity, one rewire pass, reset transients
    const N = this.N, nIn = this.g.nIn, ext = this.ext, v = this.v, syn = this.syn, tr = this.trace, xPre = this.xPre, xPost = this.xPost;
    const rng = mulberry32((0xA11CE ^ N * 2654435761) >>> 0), prev = params.plasticity; params.plasticity = false;
    const W = this.rw.W; this.rw.W = Math.min(W, Math.max(20, (T / 4) | 0)); this.rw.inGrow = true;   // warmup uses a shorter silent window
    for (let t = 0; t < T; t++) {
      ext.fill(0); for (let i = 0; i < nIn; i++) if (rng() < 0.08) ext[i] = 8;
      this.rw.t++; this.step(); this.tickNo++;
      if (this.rw.corr) this.rwCorrTick();
      if (!prune && this.rw.t >= this.rw.W && this.rw.t % 20 === 0) this.rwPeriod();
    }
    if (prune) this.rwPruneDead();
    this.rw.W = W; this.rw.inGrow = false; this.rw.nGrow = this.rw.nRetract; params.plasticity = prev;
    v.fill(V_REST); syn.fill(0); ext.fill(0); if (tr) tr.fill(0); if (xPre) xPre.fill(0); if (xPost) xPost.fill(0);
    this.spiked.fill(0); this.nSpk = 0; this.spikeCount = 0; this.tickNo = 0; this.rw.t = 0; this.rw.last.fill(-1e9); this.rw.cumS.fill(0);
    if (this.rw.corr) { const r = this.rw; r.cv.fill(0); r.mi.fill(0); r.cnt.fill(0); r.ns = 0; r.cn = 0; if (r.mod) { r.el.fill(0); r.R.fill(0); if (r.ring) r.ring.fill(0); } }   // co-activity of spontaneous drive is not carried into life
    if (this.elig) this.elig.fill(0); if (this.fastE && this.trS) { this.trS.fill(0); this.trG = 1; }
    if (this.pG) { this.pG = 1; this.qG = 1; }
  },
  rwPreOf(k) { const q = this.rw.sideOf[k]; return q >= 0 && this.rw.sides[q].pre >= 0 ? this.rw.sides[q].pre : this.pres[k]; },
  rwWOf(k) { const q = this.rw.sideOf[k]; return q >= 0 && this.rw.sides[q].pre >= 0 ? this.rw.sides[q].w : this.ws[k]; },
  rayStats() {
    const g = this.g, N = this.N, nIn = g.nIn, h0 = nIn, h1 = nIn + g.nHid, o0 = h1, preOf = this.rw ? this.rwPreOf.bind(this) : (k => this.pres[k]), wOf = this.rw ? this.rwWOf.bind(this) : (k => this.ws[k]);
    const cum = this.rw ? this.rw.cumS : null, fired = i => !cum || cum[i] > 0, E0 = this.ws.length;
    const eI = [], eJ = [], eW = []; for (let k = 0; k < E0; k++) { const w = wOf(k); if (w !== 0) { eI.push(preOf(k)); eJ.push(this.posts[k]); eW.push(w); } }
    if (this.rw) for (const sd of this.rw.sides) if (sd.k < 0 && sd.w > 0) { eI.push(sd.pre); eJ.push(sd.post); eW.push(sd.w); }   // standalone sides (rewireKeep)
    const E = eI.length;
    const isProj = new Uint8Array(N), isSheet = new Uint8Array(N), reach = Array.from({ length: N }, () => new Set());
    for (let k = 0; k < E; k++) { const i = eI[k], j = eJ[k]; if (i >= h0 && i < h1 && j >= o0) isProj[i] = 1; if (i < nIn && j >= h0 && j < h1) { isSheet[j] = 1; if (i < 27) reach[j].add((i / 3) | 0); } }
    for (let k = 0; k < E; k++) { const i = eI[k], j = eJ[k]; if (i >= h0 && i < h1 && j >= h0 && j < h1 && fired(i)) for (const r of reach[i]) reach[j].add(r); }
    let nSheet = 0, nDeadSheet = 0, nDeep = 0, nDeadDeep = 0, nSP = 0, nDeadSP = 0, nProj = 0, raySum = 0, nLiveSP = 0, wSP = 0, wDead = 0;
    for (let i = h0; i < h1; i++) {
      if (isSheet[i]) { nSheet++; if (!fired(i)) nDeadSheet++; }
      else { nDeep++; if (!fired(i)) nDeadDeep++; }
      if (isProj[i]) nProj++;
    }
    const per = []; let rlSum = 0;
    for (let j = h0; j < h1; j++) if (isProj[j]) {
      const rs = new Set(), rayW = new Float64Array(9);
      for (let k = 0; k < E; k++) { const i = eI[k]; if (eJ[k] !== j || i < h0 || i >= h1) continue; nSP++; wSP += eW[k]; if (!fired(i)) { nDeadSP++; wDead += eW[k]; } else { nLiveSP++; for (const r of reach[i]) { rs.add(r); rayW[r] += eW[k] / reach[i].size; } } }
      per.push(rs.size); raySum += rs.size; let tw = 0; for (let r = 0; r < 9; r++) tw += rayW[r]; let nl = 0; for (let r = 0; r < 9; r++) if (rayW[r] >= 0.05 * tw && tw > 0) nl++; rlSum += nl;
    }
    const rw = this.rw;
    return { nSheet, nDeadSheet, nDeep, nDeadDeep, nProj, nSynSP: nSP, deadWFrac: wSP ? +((wDead / wSP).toFixed(4)) : 0, deadFrac: nSP ? +((nDeadSP / nSP).toFixed(4)) : 0, raysPerProj: nProj ? +(raySum / nProj).toFixed(3) : 0, raysLive: nProj ? +(rlSum / nProj).toFixed(3) : 0, raysMin: per.length ? Math.min(...per) : 0, raysMax: per.length ? Math.max(...per) : 0, nRetract: rw ? rw.nRetract : 0, nRetarget: rw ? rw.nRetarget : 0, nMerge: rw ? rw.nMerge : 0, nGrow: rw ? rw.nGrow : 0, nSide: rw ? rw.nSide : 0, nOk: rw ? rw.nOk || 0 : 0, nFb: rw ? rw.nFb || 0 : 0 };
  },
  rwExport() { const rw = this.rw; return { last: Int32Array.from(rw.last), cumS: Float64Array.from(rw.cumS), sides: rw.sides.map(s => Object.assign({}, s)), sideOf: Int32Array.from(rw.sideOf), ghost: Float64Array.from(rw.ghost), cv: rw.cv ? Float32Array.from(rw.cv) : null, mi: rw.mi ? Float64Array.from(rw.mi) : null, cn: rw.cn, nOk: rw.nOk || 0, nFb: rw.nFb || 0, el: rw.el ? Float32Array.from(rw.el) : null, R: rw.R ? Float32Array.from(rw.R) : null, t: rw.t, nRetract: rw.nRetract, nRetarget: rw.nRetarget, nMerge: rw.nMerge, nGrow: rw.nGrow }; },
  rwImport(s) { const rw = this.rw; if (!rw || !s) return; rw.last.set(s.last); rw.cumS.set(s.cumS); rw.sides = s.sides.map(x => Object.assign({}, x)); rw.nSide = rw.sides.length; rw.sideOf.set(s.sideOf); if (s.ghost) rw.ghost.set(s.ghost); if (rw.corr && s.cv) { rw.cv.set(s.cv); rw.mi.set(s.mi); rw.cn = s.cn; if (rw.mod && s.R) { rw.el.set(s.el); rw.R.set(s.R); } } rw.sidesBy = new Map(); for (const x of rw.sides) { let a = rw.sidesBy.get(x.post); if (!a) rw.sidesBy.set(x.post, a = []); a.push(x); } rw.t = s.t; rw.nOk = s.nOk || 0; rw.nFb = s.nFb || 0; rw.nRetract = s.nRetract; rw.nRetarget = s.nRetarget; rw.nMerge = s.nMerge; rw.nGrow = s.nGrow; },
});
/* ---------------- LIVE DRIVE (Phase P+; liveDrive / liveRate 0 = off, bit-identical) ----------------
 *  Every cell keeps a slow activity estimate (spikes per substep, tau 2000 ticks, starts just above the activity threshold so a cell
 *  must stay silent for ~4000 ticks to count as dead). A receiver's synaptic budget counts only its excitatory plastic inputs from
 *  ACTIVE presynaptic cells (including rewire side synapses); silent cells' weights are not counted and not scaled.
 *  liveDrive S   set point: the receiver's live input weight is capped at S x its birth input sum (S replaces synBudgetRel); with
 *                liveUp 1 (default) it is also pulled toward S from below (rate liveGain per 10 ticks, default 0.02).
 *  liveRate T    target firing rate (spikes per substep, slow estimate over ~500 ticks): the receiver's live inputs are scaled by
 *                (T / rate)^liveGain every 10 ticks (factor clipped to 0.7..1.4). Without liveDrive the cap is synBudgetRel, live-only.
 *  The same rule runs on every receiver (any cell with plastic excitatory inputs); nothing refers to projectors or outputs. */
Object.assign(SpikingNet.prototype, {
  initLive() {
    const p = this.p, N = this.N, S = p.liveDrive > 0 ? +p.liveDrive : 0, T = p.liveRate > 0 ? +p.liveRate : 0;
    this.ld = { S, T, gain: p.liveGain > 0 ? +p.liveGain : 0.02, up: !(p.liveUp === 0 || p.liveUp < 0), thr: p.liveThr > 0 ? +p.liveThr : 0.002, r: new Float64Array(N).fill(0.02), rp: new Float64Array(N).fill(T || 0.15), rc: T > 0 && p.liveRateCap > 0, m: new Float64Array(N).fill(S > 0 ? S : (+p.synBudgetRel || 0)), cnt: new Float64Array(N), ns: 0, t: 0 };
  },
  /* ---------------- CANARY FLAGS (all 0 = off, bit-identical) ----------------
   *  normStr in (0,1): the per-tick preNorm rescale moves only this fraction of the way to the budget (1 or 0 = full pull, as before).
   *  normTau > 1 (ticks): the budget is compared with a running mean of each sender's outgoing sum instead of the instantaneous sum,
   *     so a fresh aligned write is removed over ~normTau ticks rather than in the same tick (bounded: a sustained excess is still pulled back).
   *  rateHomeoSlow > 0: the per-tick preNorm pull is OFF; instead every receiver's plastic excitatory inputs are scaled by
   *     1 + (rhsRate - r)/max(rhsRate, r)/rhsTau per tick (r = its firing rate, spikes/substep, EMA over min(500, rhsTau) ticks).
   *  avTau > 0 (ticks): slow taste trace e_k (EMA of pre&post co-activity per tick, in [0,1]) on plastic excitatory synapses onto
   *     output cells; a bad-taste tick (poison > avThr) multiplies w_k by 1 - min(1, avGain*poison*e_k) and consumes e_k.
   */
  initFx() { const p = this.p, N = this.N, o0 = (this.g.nIn || 0) + (this.g.nHid || 0); const fx = { cnt: new Float64Array(N), ns: 0, act: new Uint8Array(N), rh: null, av: null };
    const exc = []; for (const k of this.plastic) if (this.w0[k] > 0) exc.push(k);
    if ((p.rateHomeoSlow || 0) > 0) { const T = (p.rhsRate || 0) > 0 ? +p.rhsRate : 0.02, tau = (p.rhsTau || 0) > 1 ? +p.rhsTau : 1000; fx.rh = { T, tau, rt: Math.min(500, tau), r: new Float64Array(N).fill(T), ks: Int32Array.from(exc) }; }
    if ((p.avTau || 0) > 0) { let ks = exc.filter(k => this.posts[k] >= o0); if (!ks.length || !(o0 > 0)) ks = exc; fx.av = { d: Math.exp(-1 / Math.max(1, +p.avTau)), gain: (p.avGain || 0) > 0 ? +p.avGain : 1, thr: (p.avThr || 0) > 0 ? +p.avThr : 0, ks: Int32Array.from(ks), e: new Float64Array(ks.length) }; }
    this.fx = fx; },
  fxSub(spk, nSpk) { const fx = this.fx; fx.ns++; const c = fx.cnt; for (let s = 0; s < nSpk; s++) c[spk[s]]++; },
  fxTick() { const fx = this.fx, N = this.N, c = fx.cnt, ns = fx.ns || 1, act = fx.act, rh = fx.rh; fx.ns = 0;
    for (let i = 0; i < N; i++) { const x = c[i] / ns; act[i] = c[i] > 0 ? 1 : 0; c[i] = 0; if (rh) rh.r[i] += (x - rh.r[i]) / rh.rt; }
    const av = fx.av; if (av) { const ks = av.ks, e = av.e, d = av.d, pr = this.pres, po = this.posts; for (let q = 0; q < ks.length; q++) { const k = ks[q]; e[q] = e[q] * d + (1 - d) * (act[pr[k]] && act[po[k]] ? 1 : 0); } } },
  avStep(poison) { const av = this.fx.av; if (!(poison > av.thr) || !params.plasticity) return; const ks = av.ks, e = av.e, ws = this.ws;
    for (let q = 0; q < ks.length; q++) { if (!(e[q] > 0)) continue; const k = ks[q], f = Math.min(1, av.gain * poison * e[q]); ws[k] *= 1 - f; e[q] = 0; } },
  rhsApply() { if (!params.plasticity) return; const rh = this.fx.rh, ks = rh.ks, ws = this.ws, po = this.posts, r = rh.r, T = rh.T, tau = rh.tau, wMax = params.wMax || 15;
    for (let q = 0; q < ks.length; q++) { const k = ks[q], x = r[po[k]], g = 1 + (T - x) / Math.max(T, x) / tau; const w = ws[k] * g; ws[k] = w > wMax ? wMax : w; } },
  nrmF(key, target, s) { const p = this.p, tau = (p.normTau || 0) > 1 ? +p.normTau : 0; let den = s;
    if (tau) { if (!this.nrmR) this.nrmR = new Map(); let r = this.nrmR.get(key); r = r === undefined ? s : r + (s - r) / tau; this.nrmR.set(key, r); den = r > 1e-9 ? r : s; }
    let f = target / den; const st = (p.normStr || 0) > 0 && p.normStr < 1 ? +p.normStr : 0; if (st) f = 1 + st * (f - 1); return f; },
  ldSub(spk, nSpk) { const ld = this.ld; ld.ns++; const c = ld.cnt; for (let s = 0; s < nSpk; s++) c[spk[s]]++; },
  ldTick() {
    const ld = this.ld, N = this.N, c = ld.cnt, r = ld.r, rp = ld.rp, ns = ld.ns || 1; ld.t++; ld.ns = 0;
    for (let i = 0; i < N; i++) { const x = c[i] / ns; c[i] = 0; r[i] += (x - r[i]) / 2000; rp[i] += (x - rp[i]) / 500; }
    if (ld.t % 10 === 0 && params.plasticity && this.learning && (ld.T > 0 || (ld.S > 0 && ld.up))) this.ldApply(true);
  },
  ldApply(reg) {
    const ld = this.ld, p = this.p, rw = this.rw, ws = this.ws, pres = this.pres, posts = this.posts, wMax = params.wMax || 15;
    const rel = ld.S > 0 ? ld.S : (+p.synBudgetRel || 0); if (!(rel > 0)) return;
    if (!this.pcStart) this.buildPc(this.plastic);
    const st = this.pcStart, ix = this.pcIdx, c0 = this.pcW0, r = ld.r, thr = ld.thr;
    const noSide = p.ldNoSide > 0;   // diagnosis flag: rewire side synapses are exempt from the live-drive cap (0 = off, bit-identical)
    const preOf = k => { if (rw) { const q = rw.sideOf[k]; if (q >= 0) return rw.sides[q].pre; } return pres[k]; };
    const wOf = k => { if (rw) { const q = rw.sideOf[k]; if (q >= 0) return rw.sides[q].w; } return ws[k]; };
    const setW = (k, w) => { if (rw) { const q = rw.sideOf[k]; if (q >= 0) { rw.sides[q].w = w; return; } } ws[k] = w; };
    for (let g = 0, R = st.length - 1; g < R; g++) {
      if (st[g + 1] <= st[g]) continue;
      const j = posts[ix[st[g]]], ks = [];
      if (ld.rc && reg) { let f2 = Math.pow(ld.T / Math.max(1e-3, ld.rp[j]), ld.gain); f2 = f2 < 0.7 ? 0.7 : f2 > 1.4 ? 1.4 : f2; let m2 = ld.m[j] * f2; if (m2 > rel) m2 = rel; if (m2 < 0.02) m2 = 0.02; ld.m[j] = m2; }
      const cap = (ld.rc ? ld.m[j] : rel) * c0[g];
      let tL = 0;
      for (let q = st[g]; q < st[g + 1]; q++) { const k = ix[q]; if (noSide && rw && rw.sideOf[k] >= 0) continue; const w = wOf(k), i = preOf(k); if (w > 0 && i >= 0 && r[i] > thr) { tL += w; ks.push(k); } }
      const sdl = rw && rw.sidesBy && !noSide ? rw.sidesBy.get(j) : null, sx = [];
      if (sdl) for (const x of sdl) if (x.k < 0 && x.pre >= 0 && x.w > 0 && r[x.pre] > thr) { tL += x.w; sx.push(x); }
      if (!(tL > 0)) continue;
      let f = 1;
      if (reg && !ld.rc) { if (ld.T > 0) { const rr = Math.max(1e-3, ld.rp[j]); f = Math.pow(ld.T / rr, ld.gain); f = f < 0.7 ? 0.7 : f > 1.4 ? 1.4 : f; } else if (ld.S > 0 && ld.up) { f = Math.pow(cap / tL, ld.gain); f = f < 0.7 ? 0.7 : f > 1.4 ? 1.4 : f; } }
      let t2 = tL * f; if (t2 > cap) f *= cap / t2;
      if (f === 1) continue;
      for (const k of ks) { let w = wOf(k) * f; if (w > wMax) w = wMax; setW(k, w); }
      for (const x of sx) { let w = x.w * f; if (w > wMax) w = wMax; x.w = w; }
    }
  },
  inCapApply() {
    const p = this.p, kk = +p.inCap, ld = this.ld, rw = this.rw, ws = this.ws, posts = this.posts, rel = ld ? (ld.S > 0 ? ld.S : (+p.synBudgetRel || 0)) : (+p.synBudgetRel || 0);
    if (!(rel > 0) || !(kk > 0)) return; if (!this.pcStart) this.buildPc(this.plastic);
    const st = this.pcStart, ix = this.pcIdx, c0 = this.pcW0;
    for (let g = 0, R = st.length - 1; g < R; g++) {
      if (st[g + 1] <= st[g]) continue;
      const lim = rel * c0[g] / kk, j = posts[ix[st[g]]];
      for (let q = st[g]; q < st[g + 1]; q++) { const k = ix[q]; if (rw) { const sq = rw.sideOf[k]; if (sq >= 0) { if (rw.sides[sq].w > lim) rw.sides[sq].w = lim; continue; } } if (ws[k] > lim) ws[k] = lim; }
      const sdl = rw && rw.sidesBy ? rw.sidesBy.get(j) : null; if (sdl) for (const x of sdl) if (x.k < 0 && x.w > lim) x.w = lim;
    }
  },
  ldExport() { const ld = this.ld; return { r: Float64Array.from(ld.r), rp: Float64Array.from(ld.rp), m: Float64Array.from(ld.m), t: ld.t }; },
  ldImport(s) { const ld = this.ld; if (!ld || !s) return; ld.r.set(s.r); ld.rp.set(s.rp); if (s.m) ld.m.set(s.m); ld.t = s.t; },
});
Object.assign(SpikingArena, { SpikingNet });
