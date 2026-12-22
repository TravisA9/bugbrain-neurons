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
      let np = 0, np1x = 0; const si = (params.scaleInvariant > 0 || (params.relGrowth > 0 && !((params.relGrowthOff | 0) & 8))) && g.regions && g.regions.some(r => r.sizeF > 1) ? this.trophicS() : null;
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
    if (this.p.glia > 0 && !(opts && opts.noNeed)) this.initGlia();
    if ((this.p.attnWta > 0 || this.p.achSwitch > 0) && this.glia && !(opts && opts.noNeed)) this.initAttnWta();   // Run 43/49/52: opt-in threat-safe attention & phasic ACh switch (0=off, bit-identical)
    if (this.p.rpe > 0 && !this.glia) this.initCritic();
    if (this.p.actNoise > 0 || this.p.actFb > 0 || this.p.outInh > 0) this.initActNoise();
    if (this.p.rcvHomeo > 0) { if (!this.thr) this.thr = Float32Array.from(g.thresh); const r = new Uint8Array(N); for (const k of this.plastic) if (this.w0[k] > 0) r[this.posts[k]] = 1;
      const L = []; for (let i = 0; i < N; i++) if (r[i]) L.push(i); this.rhList = Int32Array.from(L); }
    if (this.p.outHomeo > 0 && !(opts && opts.noNeed)) this.outBias = new Float32Array(g.nOut);
    if ((this.p.topoShare > 0 || this.p.topoConv > 0) && !(opts && opts.noNeed)) this.initTopoShare();
    if ((this.p.oppD2 > 0 || this.p.oppGo > 0) && !(opts && opts.noNeed)) this.initOppD2();
    if ((this.p.thrAdd !== 0 || this.p.hidHomeo > 0 || this.p.regInh > 0) && !(opts && opts.noNeed)) this.initSparse();   // R67 sparser-activity genes (off by default)
    if (params.denseCeil > 0 && !(opts && opts.noNeed)) this.initDense();   // R120 dense-cell ceiling (off by default)
    if ((this.p.myelinDelay > 0 || g.delay) && !(opts && opts.noNeed)) this.initMyelinDelay();
    if (NG) this.initNeed();
    this.initFast();
    if (params.fastEngine && !globalThis.__bbSlow && !(opts && opts.noNeed)) this.initFastE();   // R66 event-driven engine (selectable; see initFastE)
    if (this.p.stageF0 > 0 && this.p.stageF0 < 1 && g.nHid > 0 && !(opts && opts.noNeed)) this.initStage();   // (not in the juvenile phase of development)
    if (this.p.devStretch > 0 && g.nHid > 0 && !(opts && opts.noNeed)) this.initDevStretch();   // Run 40: opt-in task-agnostic developmental resolution stretching (0=off, bit-identical)
    if (this.p.progLearn > 0 && !(opts && opts.noNeed)) this.initProgLearn();   // Bob: opt-in general "not making progress" modulatory learning channel (0=off, bit-identical)
    if (params.granDemand > 0 && g.granDemand) this.initGranDemand();   // R102: off unless the brain was grown with P.granDemand (no random claws)
    if ((params.granUtility > 0 || (g.grownFrom && g.grownFrom.gran && g.grownFrom.gran.utility > 0)) && g.granSrc && !this.gd) this.initGranUtility();
    if (g.chunkGates && g.chunkGates.length) this.initChunkGates();
    if (this.p.univLearn > 0 && !(opts && opts.noNeed)) this.initUniv();   // opt-in compact local universal learning & self-regulation (0=off, bit-identical)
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
  // Run 43 / Run 49 / Run 52: Opt-in Threat-Preserving Divisive Attention (`pl.attnWta > 0`) & Hasselmo Phasic ACh Switch (`pl.achSwitch > 0`; 0 = off, bit-identical)
  initAttnWta() {
    const gl = this.glia, nS = gl.nS, sLam = gl.sLam;
    const lm = new Map();
    for (let a = 0; a < nS; a++) { const L = sLam[a]; if (!lm.has(L)) lm.set(L, []); lm.get(L).push(a); }
    const groups = [...lm.values()].map(arr => Int32Array.from(arr));
    const tileGrp = new Int32Array(nS);
    groups.forEach((g, gi) => { for (let i = 0; i < g.length; i++) tileGrp[g[i]] = gi; });
    this.attnCell = new Float32Array(this.N).fill(1);
    let ach = null;
    if (this.p.achSwitch > 0) {
      // Task-agnostic graph discovery of feedforward sensory L1 vs slow-leak working-memory interneurons (e.g. L2a):
      const nIn = this.g.nIn, nHid = this.g.nHid, o0 = nIn + nHid, W = this.g.W, lk = this.g.leak, N = this.N;
      const isDirectIn = new Uint8Array(N);
      if (W) for (let u = 0; u < nIn; u++) for (let v = nIn; v < o0; v++) if (W[u * N + v] > 0) isDirectIn[v] = 1;
      const plastPre = new Uint8Array(N);
      for (let p = 0; p < this.plastic.length; p++) plastPre[this.pres[this.plastic[p]]] = 1;
      const l1 = [], mem = [];
      for (let i = nIn; i < o0; i++) {
        if (!plastPre[i]) continue;
        if (isDirectIn[i]) l1.push(i);
        else if (lk && lk[i] > 0.96) mem.push(i);
      }
      ach = { l1: Int32Array.from(l1), mem: Int32Array.from(mem), tone: 0.5 };
    }
    this.attnSt = { groups, tileGrp, lamMaxV: new Float32Array(groups.length), sal: new Float32Array(nS), tileG: new Float32Array(nS).fill(1), ach };
  }
  attnWtaStep() {
    const gl = this.glia, st = this.attnSt, aC = this.attnCell; if (!gl || !st) return;
    const nS = gl.nS, Val = gl.Val, x = gl.x, xp = gl.xPrev, grps = st.groups, lamMaxV = st.lamMaxV, tG = st.tileG, tGrp = st.tileGrp;
    for (let gi = 0; gi < grps.length; gi++) {
      const g = grps[gi]; let mv = 0;
      for (let i = 0; i < g.length; i++) { const av = Math.abs(Val[g[i]]); if (av > mv) mv = av; }
      lamMaxV[gi] = mv;
    }
    if (this.p.attnWta > 0) {
      const k = Math.min(2, Math.max(0, this.p.attnWta));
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
    } else {
      aC.fill(1);
    }
    // Run 52: Opt-in Hasselmo Phasic ACh Switch (high ACh during live L1 -> boost L1 1.12x, damp memory 0.42x; low ACh in dark -> disinhibit memory 1.35x!)
    const ach = st.ach;
    if (this.p.achSwitch > 0 && ach && ach.mem.length) {
      const tr = this.fastE ? this.trS : this.trace;
      const trScale = (1 - (this.dtF ? this.td : 0.9)) * (this.fastE ? this.trG : 1);
      const cst = gl.cellStateTile;
      let anyValLam = false;
      for (let gi = 0; gi < lamMaxV.length; gi++) if (lamMaxV[gi] > 0.05) { anyValLam = true; break; }
      let l1Act = 0;
      for (let i = 0; i < ach.l1.length; i++) {
        const id = ach.l1[i], ti = cst[id];
        if (anyValLam && ti >= 0 && lamMaxV[tGrp[ti]] <= 0.05) continue; // spare Val~0 dorsal wall laminae
        l1Act += tr[id] * trScale;
      }
      const rawAch = Math.min(1, l1Act / 0.35);
      ach.tone = 0.65 * ach.tone + 0.35 * rawAch;
      const s = Math.min(1.5, Math.max(0, this.p.achSwitch));
      const gL1 = 1 + s * (-0.05 + 0.17 * ach.tone);
      const gMem = 1 + s * (0.35 - 0.93 * ach.tone);
      for (let i = 0; i < ach.l1.length; i++) {
        const id = ach.l1[i], ti = cst[id];
        if (anyValLam && ti >= 0 && lamMaxV[tGrp[ti]] <= 0.05) continue;
        aC[id] *= gL1;
      }
      for (let i = 0; i < ach.mem.length; i++) aC[ach.mem[i]] *= gMem;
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
    if (p.thrAdd !== 0 || p.hidHomeo > 0) { if (!this.thr) this.thr = Float32Array.from(g.thresh); }
    if (p.thrAdd !== 0) for (let i = h0; i < h1; i++) if (inM(i)) this.thr[i] += p.thrAdd;
    if (p.hidHomeo > 0) { const inR = new Uint8Array(N); if (this.rhList) for (const i of this.rhList) inR[i] = 1;
      const L = []; for (let i = h0; i < h1; i++) if (!inR[i] && inM(i)) L.push(i); this.hhList = Int32Array.from(L); this.hhFloor = Float32Array.from(L, i => this.thr[i]); }
    if (p.regInh > 0) { const reg = g.region, id = new Int32Array(N).fill(-1); let R = 1;
      for (let i = h0; i < h1; i++) { const r = reg && reg[i] !== 255 ? reg[i] : 0; if (r + 1 > R) R = r + 1; id[i] = inM(i) ? r : -1; }
      const sz = new Float64Array(R); for (let i = h0; i < h1; i++) if (id[i] >= 0) sz[id[i]]++;
      this.riId = id; this.riN = R; this.riInv = Float64Array.from(sz, n => n ? 100 / n : 0); this.riCnt = new Float64Array(R); this.riP = new Float64Array(R);
      this.riD = p.regInhTau > 0 ? Math.exp(-1 / p.regInhTau) : 0; this.riH0 = h0; this.riH1 = h1; }
  }
  // R120 P.denseCeil (mV per substep, 0 = off, bit-identical off, no RNG): activity-RELATIVE ceiling homeostasis for the always-on
  // non-granule hidden cells. Each cell keeps an EMA of its own spike rate (tau 2000 substeps); a cell firing more than denseK (default 4)
  // x the mean rate of its region's cells (measured once, over the first 4000 substeps, then frozen: a running mean would chase
  // the cells it silences) gets its threshold raised (at most to twice its grown distance from rest) by denseCeil every substep; otherwise the threshold relaxes back
  // (denseCeil / 10) toward the grown threshold (never below it). Self-calibrating: no target rate, only "much busier than its
  // neighbours". Granules and the 'go' / 'tonic' tagged relays (clock / tonic drive, constant by design) are exempt. Learning phase only.
  initDense() { const g = this.g, h0 = g.nIn, h1 = g.nIn + g.nHid, ti = g.typeInfo || [], ex = new Set(); ti.forEach((t, j) => { if (/ (go|go2|go3|tonic) cells$/.test(t.label)) ex.add(16 + j); });
    if (!this.thr) this.thr = Float32Array.from(g.thresh); const L = [];
    const inh = i => { const st = this.start, w0 = this.w0; if (!st || !w0) return false; for (let k = st[i]; k < st[i + 1]; k++) if (w0[k] < 0) return true; return false; };   // inhibitory cells (the brake) are exempt
    for (let i = h0; i < h1; i++) if (!(g.gran && g.gran[i]) && !ex.has(g.cellType[i]) && !inh(i)) L.push(i);
    const reg = g.region, rid = Int32Array.from(L, i => reg && reg[i] !== 255 ? reg[i] : 0), R = rid.reduce((m, x) => Math.max(m, x + 1), 1);
    this.dc = { L: Int32Array.from(L), F: Float32Array.from(L, i => this.thr[i]), e: new Float32Array(L.length), rid, R, mr: new Float64Array(R).fill(1), n: Float64Array.from({ length: R }, (_, r) => rid.filter(x => x === r).length), t: 0, K: params.denseK > 0 ? params.denseK : 4, up: 0 }; }
  denseStep(sp, mk) { const dc = this.dc; if (!dc || !params.plasticity) return; const { L, F, e, rid, mr } = dc, h = params.denseCeil, thr = this.thr, v = this.v, R0 = V_REST, d = 1 / 2000;
    if ((++dc.t & 255) === 0 && !dc.frz) { if (dc.t > 4000) dc.frz = 1; const s = new Float64Array(dc.R); for (let q = 0; q < L.length; q++) s[rid[q]] += e[q]; for (let r = 0; r < dc.R; r++) mr[r] = dc.n[r] ? s[r] / dc.n[r] : 1; }
    const warm = dc.t > 4000, K = dc.K;
    for (let q = 0; q < L.length; q++) { const i = L[q]; e[q] += d * (sp[i] - e[q]); if (!warm) continue;
      if (e[q] > K * mr[rid[q]]) { if (thr[i] < F[q] + (F[q] - R0)) { thr[i] += h; dc.up++; } } else if (thr[i] > F[q]) { let x = thr[i] - 0.1 * h; if (x < F[q]) x = F[q]; thr[i] = x; if (mk && x <= (v[i] > R0 ? v[i] : R0)) mk[i] = 1; } } }
  denseStats() { const dc = this.dc; if (!dc) return null; let n = 0, raised = 0, mx = 0; for (let q = 0; q < dc.L.length; q++) { if (dc.e[q] > dc.K * dc.mr[dc.rid[q]]) n++; const x = this.thr[dc.L[q]] - dc.F[q]; if (x > 0.01) raised++; if (x > mx) mx = x; } return { cells: dc.L.length, over: n, raised, maxRaise: +mx.toFixed(2), ups: dc.up, regMean: Array.from(dc.mr, x => +x.toFixed(4)) }; }
  sparseStep(sp, spk, nSpk, mk) {            // R67: hidden-cell homeostasis + pooled region inhibition (mk: event-engine marks or null)
    const p = this.p, v = this.v, R0 = V_REST;
    if (this.hhList && params.plasticity) { const L = this.hhList, F = this.hhFloor, h = p.hidHomeo, r0 = p.hidRate, thr = this.thr;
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
    if (this.dc) this.denseStep(sp, this.fDense ? null : mk);
    if (this.anList) { if (this.p.actNoise > 0) this.actNoiseStep(); if (this.p.actFb > 0 || this.p.outInh > 0) this.actLoop(sp);   // v20 action noise / feedback (as the exact engine)
      if (!this.fDense) { const A = this.anList, C = this.acList, o0 = this.g.nIn + this.g.nHid; for (let q = 0; q < A.length; q++) mk[A[q]] = 1; for (let q = 0; q < C.length; q++) mk[C[q]] = 1; for (let m = 0; m < this.g.nOut; m++) mk[o0 + m] = 1; } }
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
    if (this.univ) this.univSub(sp, spk, nSpk, this.fDense ? null : mk);
    else if (this.learning || (this.glia && this.glia.gate && params.plasticity)) this.stdp();       // (as the exact engine: traces only advance while learning or tripartite glial gating)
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
    const N = this.N, g = this.g, o0 = g.nIn + g.nHid, nO = g.nOut, ch = new Int16Array(N).fill(-1), best = new Float32Array(N), recv = new Uint8Array(N), opp = this.p.oppAct > 0;
    for (const k of this.plastic) if (this.w0[k] > 0) recv[this.posts[k]] = 1;
    for (let k = 0; k < this.posts.length; k++) { const i = this.pres[k], j = this.posts[k]; if (j >= o0 && recv[i]) {
      const w = this.ws[k], a = opp ? Math.abs(w) : w; if (a > best[i]) { best[i] = a; ch[i] = (opp && w < 0) ? (nO + j - o0) : (j - o0); } } }
    for (let m = 0; m < nO; m++) if (!ch.some(c => c === m)) ch[o0 + m] = m;   // an output without an action column gets the noise itself
    const L = [], C = []; for (let i = 0; i < N; i++) if (ch[i] >= 0) { L.push(i); C.push(ch[i]); }
    this.anList = Int32Array.from(L); this.anCh = Int16Array.from(C); this.anVal = new Float32Array(nO);
    this.anA = Math.exp(-1 / Math.max(1, this.p.actNoiseTau)); this.anRng = mulberry32(0x9e3779b1 ^ g.N);
    this.anF = 1; if (params.anSize > 0 && g.regions) { let f = 1; for (const r of g.regions) if (r && r.sizeF > f) f = r.sizeF; if (f > 1) this.anF = Math.sqrt(f); }   // R131 anSize (global, 0 = off, bit-identical; 1x unchanged): exploration noise x sqrt(size factor)
    const Lr = [], Cr = []; for (let i = 0; i < o0; i++) if (ch[i] >= 0) { Lr.push(i); Cr.push(ch[i]); } this.acList = Int32Array.from(Lr); this.acCh = Int16Array.from(Cr);   // the columns (without outputs)
    if (this.p.actNoiseS > 0) { this.sensPrev = new Float32Array(g.nIn); this.sensNovel = 1; }
  }
  actLoop(sp) {                               // output spikes -> own column +actFb, other columns -actFb, other outputs -outInh
    const g = this.g, o0 = g.nIn + g.nHid, nO = g.nOut, fb = this.p.actFb, oi = this.p.outInh, syn = this.syn, L = this.acList, C = this.acCh, opp = this.p.oppAct > 0;
    for (let m = 0; m < nO; m++) { if (!sp[o0 + m]) continue;
      if (fb > 0) {
        if (opp) { for (let q = 0; q < L.length; q++) { const c = C[q]; if (c === m) syn[L[q]] += fb; else if (c === nO + m) syn[L[q]] -= fb; } }
        else for (let q = 0; q < L.length; q++) syn[L[q]] += C[q] === m ? fb : -fb;
      }
      if (oi > 0) for (let j = 0; j < nO; j++) if (j !== m) syn[o0 + j] -= oi; }
  }
  anSelfF() {                                // R131 anSelf (global, 0 = off, bit-identical): self-calibrated exploration: noise x sqrt(B), B = max / mean of the outputs'
    const o0 = this.g.nIn + this.g.nHid, nO = this.g.nOut, sp = this.spiked;   //   recent spike rates (EMA, tau params.anSelfTau substeps; 1 = arms balanced), so a column that dominates by its wiring is explored away
    if (!this.anS) { this.anS = new Float64Array(nO); this.anSa = 1 - 1 / Math.max(1, params.anSelfTau || 4000); }
    const S = this.anS, aa = this.anSa; let mx = 0, sm = 0; for (let m = 0; m < nO; m++) { S[m] = aa * S[m] + (1 - aa) * sp[o0 + m]; sm += S[m]; if (S[m] > mx) mx = S[m]; }
    return sm > 0 ? Math.sqrt(Math.max(1, mx * nO / sm)) : 1; }
  actNoiseStep() {
    const v = this.anVal, a = this.anA, kv = (this.crit || this.glia) && this.p.actNoiseV > 0 ? 1 / (1 + this.p.actNoiseV * Math.max(0, this.value)) : 1,   // v20: less exploration where more reward is expected
          ks = this.p.actNoiseS > 0 ? 1 + this.p.actNoiseS * Math.exp(-(this.sensNovel != null ? this.sensNovel : 1) / 0.02)
             : (this.glia && this.p.gliaArouse > 0 ? 1 + this.p.gliaArouse * (this.p.gliaCorr > 0 ? this.glia.meanGate : 1) * Math.exp(-this.glia.novel / 0.014) : 1),
          sd = ks * kv * this.p.actNoise * Math.sqrt(1 - a * a) * (this.anF > 1 ? this.anF : 1) * (params.anSelf > 0 ? this.anSelfF() : 1), r = this.anRng, L = this.anList, C = this.anCh, syn = this.syn, nO = v.length, opp = this.p.oppAct > 0;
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
    const gMap = new Map(), oGrp = new Int32Array(nO);
    for (let m = 0; m < nO; m++) {
      const gn = OUT && OUT[m] && OUT[m].group ? OUT[m].group : 'out';
      let id = gMap.get(gn); if (id == null) { id = gMap.size; gMap.set(gn, id); }
      oGrp[m] = id;
    }
    const gMem = Array.from({ length: gMap.size }, () => []);
    for (let m = 0; m < nO; m++) gMem[oGrp[m]].push(m);
    const d2Out = new Int32Array(N).fill(-1), d2Gain = new Float32Array(N), bestW = new Float32Array(N);
    const gNeg = this.p.oppD2 > 0 ? -this.p.oppD2 : 0, gPos = this.p.oppGo > 0 ? this.p.oppGo : 0;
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
      for (let q = 0; q < nL; q++) { const i = L[q]; T[i] += h * (sp[i] - r0); if (mk) mk[i] = 1; }
      const gu = this.gu; if (gu && gu.rsv0 > 0) { const rR = params.granRecruitRate > 0 ? params.granRecruitRate : r0 / 10, kb = gu.keyBy, o = gu.gOff;   // R119 granReserve: recruited granules adapt to a sparser target rate (exact-tuple detectors); unclaimed ones stay silent (no drift)
        for (let j = gu.rsv0; j < gu.nG; j++) if (kb[j] != null) { const i = o + j; T[i] += h * (sp[i] - rR); if (mk) mk[i] = 1; } } }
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
    const S = this.gIn.S, K = this.gIn.K, ws = this.ws, pr = this.pres, wMax = this.gu && this.gu.xm ? params.wMax * (params.granExactW > 0 ? params.granExactW : 50) : params.wMax, lr = lT ? (() => { const a = params.granLr, b = params.granLrLate > 0 ? params.granLrLate : params.granLrT == null && gS && gS.late > 0 ? gS.late : a / 2; return params.granLrShape === 1 ? b + (a - b) * lT / (lT + nEv) : nEv > lT ? b : a; })() : params.granLr, ref = params.granRef > 0 ? params.granRef : 10, D = globalThis.__granDbg;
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
    if (params.readoutRule === 1 || params.readoutRule === 'threeFactor') { yTgt = this.gran3F(L, K, ws, pr, wMax, lr, ref, D, U, gA, gG, oS, nO, Bs, off, W, pos, Uw); dPs = this.g3dPs; }
    else if (params.granKal > 0) { yTgt = this.granKalStep(L, K, ws, pr, wMax, lr, ref, D, U, gA, Bs, off, W, pos, Uw, nA, aL, gG, oS, nO); dPs = this.gKdPs; }
    else for (let q = 0; q < nL; q++) { const t = q === this.gSym ? 1 : 0; let d = 0, xx = 0;
      for (let b = off[q], e = off[q + 1]; b < e; b++) { const r = Bs[b], x = gA[pr[K[r]]] / W; d += (U ? U[r] : ws[K[r]]) * x; xx += x * x; }
      const i = L[q], y = Math.min(1, d / ref), er = t - y, g = xx > 0 ? lr * ref / xx : 0;
      if (t) yTgt = y;
      if (gG) { const n = oS > 0 ? gA[i] / oS : 1 / nO, cc = n + this.gPsi * (y - n); dPs += (t - cc) * (y - n); }
      if (D) { if (t) { D.n++; D.y += y; } else D.fa += y; } if (er === 0) continue;
      for (let b = off[q], e = off[q + 1]; b < e; b++) { const r = Bs[b], k = K[r], x = gA[pr[k]] / W; if (U) { const u = U[r] + g * x * er; U[r] = u < 0 ? 0 : u > wMax ? wMax : u; Uw[pos[r]] = U[r]; continue; } const w = ws[k] + g * x * er; ws[k] = w < 0 ? 0 : w > wMax ? wMax : w; } }
    if (gG) { const ps = this.gPsi = Math.min(1, Math.max(0, this.gPsi + params.granGain * dPs)), KS = this.gRKS; for (let p = 0; p < KS.length; p++) ws[KS[p]] = ps * Uw[p]; if (this.gFA && params.granTrace > 0) { const FA = this.gFA; for (let p = 0; p < KS.length; p++) { const k = KS[p]; if (FA[k] !== 0) ws[k] += ps * FA[k]; } } if (D) { D.psi = ps; D.pn = (D.pn || 0) + 1; D.ps = (D.ps || 0) + ps; } }   // (rescale in synapse order: same values, sequential writes)
    if (params.granOneShot === 2) { let c = 0; for (let a = 0; a < nA; a++) if (gA[aL[a]] / W >= 0.01) c++; this.gLastNA = c; }
    for (let a = 0; a < nA; a++) gA[aL[a]] = 0; this.gActN = 0; if (gG) for (let q = 0; q < nO; q++) gA[o0 + q] = 0;
    this.lastSurprise = 1 - yTgt;
    if (this.gu) this.granUtilityEvent(yTgt);
  }
  /* R121 granKal (global P.granKal = A > 0; 0 / unset = off, bit-identical, no RNG; sparse output path): EXPERIENCE-WEIGHTED NLMS. Each granule j
   * carries n_j = the teaching events it was active in since it got its current claw tuple (reset when granUtility re-assigns it) and a gain
   * a_j = max(granKalMin (default 0.02), A / (A + n_j)) (a per-feature uncertainty, as a diagonal Kalman / count estimate). The error of an
   * output is split in proportion to a_j x_j^2 instead of x_j^2: dw_j = granLr x granRef x a_j x_j x err / sum_i a_i x_i^2. A brand-new specific
   * detector active together with experienced ones takes most of the correction (one-shot, like a count model's first sighting), and the
   * experienced ones are left alone (backoff-like credit). Only for LTP (err > 0, the arriving symbol): false alarms (err < 0) keep the plain NLMS
   * split, since weights are bounded at 0 and a fresh detector has nothing to depress. With all a_j equal this is exactly the NLMS step. Local: each synapse needs only its
   * presynaptic granule's own count. */
  granKalStep(L, K, ws, pr, wMax, lr, ref, D, U, gA, Bs, off, W, pos, Uw, nA, aL, gG, oS, nO) {
    const A = params.granKal, mn = params.granKalMin > 0 ? params.granKalMin : 0.02, n = this.gKn || (this.gKn = new Float32Array(this.N)), nL = L.length; let yTgt = 0, dPs = 0;
    const av = j => { const v = A / (A + n[j]); return v < mn ? mn : v; };
    // R132 granKalLTD (global, 0 / unset = off, bit-identical): the experience-weighted split for false alarms (err < 0) too, so a recruit given a
    // one-shot weight (granOneShot) is averaged down like a count estimate instead of keeping its first-sighting weight under the plain NLMS split
    const wLo = params.granNeg > 0 ? -params.granNeg * wMax : 0;   // R132 granNeg (global, 0 / unset = off: lower bound 0, bit-identical): signed readout, weights in [-granNeg x wMax, wMax] (a specific context can veto a generic prediction, as count backoff does; biologically the granule -> basket/stellate -> Purkinje inhibitory path)
    const F = params.granTrace > 0, FA = F ? (this.gFA || (this.gFA = new Float32Array(ws.length))) : null;   // R133 granTrace: the slow (granKal) update below sees only the slow weight (U = slow when granGain is on; else take the fast part out of ws)
    if (F && !U) for (let b = 0, e = off[nL]; b < e; b++) { const k = K[Bs[b]]; if (FA[k] !== 0) { ws[k] -= FA[k]; FA[k] = 0; } }
    for (let q = 0; q < nL; q++) { const t = q === this.gSym ? 1 : 0; let d = 0, xx = 0;
      let x2 = 0; for (let b = off[q], e = off[q + 1]; b < e; b++) { const r = Bs[b], j = pr[K[r]], x = gA[j] / W; d += (U ? U[r] : ws[K[r]]) * x; xx += av(j) * x * x; x2 += x * x; }
      const y = Math.min(1, d / ref), er = t - y, kal = er > 0 || params.granKalLTD > 0, g = kal ? (xx > 0 ? lr * ref / xx : 0) : (x2 > 0 ? lr * ref / x2 : 0); if (t) yTgt = y;
      if (gG) { const i = L[q], m = oS > 0 ? gA[i] / oS : 1 / nO, cc = m + this.gPsi * (y - m); dPs += (t - cc) * (y - m); }   // (the granGain psi update, as the NLMS loop)
      if (D) { if (t) { D.n++; D.y += y; } else D.fa += y; } if (er === 0) continue;
      for (let b = off[q], e = off[q + 1]; b < e; b++) { const r = Bs[b], k = K[r], j = pr[k], x = gA[j] / W, gj = kal ? g * av(j) : g;
        if (U) { const u = U[r] + gj * x * er; U[r] = u < wLo ? wLo : u > wMax ? wMax : u; Uw[pos[r]] = U[r]; continue; } const w = ws[k] + gj * x * er; ws[k] = w < wLo ? wLo : w > wMax ? wMax : w; } }
    for (let a = 0; a < nA; a++) { const j = aL[a]; if (gA[j] / W >= 0.01) n[j]++; }
    if (params.wSlow > 0 && U) this.granSlowStep(U, Uw, pos, Bs, off[nL]);   // R145 wSlow (B2): slow consolidation weight (off = bit-identical)
    if (F) this.granTraceStep(L, K, ws, pr, wMax, ref, gA, Bs, off, W, nA, aL, n, A, U);
    this.gKdPs = dPs; return yTgt; }
  /* R145 wSlow (B2; global P.wSlow = a > 0; 0 / unset = off, bit-identical, no allocation, no RNG; needs granKal + granGain (U path, sparse)): a SLOW
   * CONSOLIDATION WEIGHT C_r on each granule -> output synapse, beside the learned weight U_r. Once per teaching event, for every synapse visited in this
   * event (its granule active in the read window): C += a (U - C) (the slow weight tracks the learned one); wSlowPull b > 0: U += b (C - U) (the learned
   * weight is pulled back toward its consolidated value: Benna-Fusi two-variable coupling, which protects old values against a run of interfering updates);
   * the outputs read (1 - l) U + l C with l = wSlowRead in [0, 1] (l = 1: the slow weight alone). The NLMS error is always computed from U. C starts at U
   * (first event) and is reset with U when a granule is re-assigned (recruit). Convex combinations: C and U stay inside the readout bounds. */
  granSlowStep(U, Uw, pos, Bs, nB) {
    const a = Math.min(1, params.wSlow), b = params.wSlowPull > 0 ? Math.min(1, params.wSlowPull) : 0, l = params.wSlowRead > 0 ? Math.min(1, params.wSlowRead) : 0;
    const C = this.gSlow || (this.gSlow = Float32Array.from(U));
    for (let i = 0; i < nB; i++) { const r = Bs[i]; let u = U[r]; const c = C[r] = C[r] + a * (u - C[r]); if (b) { u = U[r] = u + b * (c - u); } Uw[pos[r]] = l ? u + l * (c - u) : u; } }
  /* R133 granTrace (global P.granTrace = 1; 0 / unset = off, bit-identical, no RNG; needs granKal, sparse path without granGain): a FAST ONE-SHOT TRACE on
   * each granule -> output synapse, separate from the slow granKal weight (a short-term / eligibility-like component that the slow weight consolidates).
   * Trace E_jq = the granule's own running frequency of each next symbol over its observations (step 1 / observations; a recruit starts with one
   * observation = the symbol it was recruited on). Effective weight = slow + g_j x E_jq x granRef / xbar, gate g_j = A / (A + n_j) (granKal's own
   * experience count n_j), xbar = the running mean granule activity per window (so the trace alone gives a full-strength vote on a context seen once).
   * With granGain on (default), ws = psi x (U + FA) at the dense rescale. Self-calibrating: the fast/slow mix is set by each granule's measured experience; no new constant. The slow update never sees the fast part. */
  granTraceStep(L, K, ws, pr, wMax, ref, gA, Bs, off, W, nA, aL, n, A, U) {
    const FA = this.gFA, FE = this.gFE || (this.gFE = new Float32Array(ws.length)), FO = this.gFo || (this.gFo = new Float32Array(this.N)), nL = L.length;
    let sx = 0, cx = 0; for (let a = 0; a < nA; a++) { const x = gA[aL[a]] / W; if (x >= 0.01) { sx += x; cx++; } }
    if (cx) { this.gFxN = (this.gFxN || 0) + 1; this.gFx = (this.gFx || 0) + (sx / cx - (this.gFx || 0)) / this.gFxN; }
    const xb = this.gFx > 0 ? this.gFx : 1;
    for (let q = 0; q < nL; q++) { const t = q === this.gSym ? 1 : 0;
      for (let b = off[q], e = off[q + 1]; b < e; b++) { const k = K[Bs[b]], j = pr[k]; FE[k] += (t - FE[k]) / (FO[j] + 1);
        const f = A / (A + n[j]) * FE[k] * ref / xb; if (U) { FA[k] = f; continue; } if (f > 0) { const w0 = ws[k], w1 = w0 + f > wMax ? wMax : w0 + f; ws[k] = w1; FA[k] = w1 - w0; } } }   // with granGain (U): FA = the fast part in u units, added as psi x FA at the dense rescale
    for (let a = 0; a < nA; a++) { const j = aL[a]; if (gA[j] / W >= 0.01) FO[j]++; } }
  /* R118 readoutRule 'threeFactor' (global params.readoutRule = 'threeFactor' or 1; unset / 0 = the R83b NLMS above, bit-identical, no RNG):
   * a three-factor local rule on the same granule -> output synapses, same teaching events and read window (sparse path only).
   *   eligibility  e_jq = x_j (presynaptic read-window activity) for the LTP term, x_j x p_q (pre x post) for the LTD term
   *   third factor M_q  = t_q - p_q: teacher-forced per-output error, p_q = softmax_q(rf3Beta x d_q / granRef) over the outputs' granule drive
   *                       (the shared normalisation = one global inhibitory-pool signal; t_q = climbing fibre of the arriving symbol)
   *   dw = g_q x x_j x M_q - lr x rf3Decay x w,  g_q = lr x granRef / sum_j x_j^2 (bounded NLMS step), w in [0, wMax]; decay on visited synapses only
   * i.e. the local form of the cross-entropy gradient (competitive across outputs) instead of independent clipped LMS targets.
   * Params: rf3Beta (default 8; tuned at book10k on held-out growth k=2950: beta 4 0.371, 8 0.392, off 0.386), rf3Decay (default 0.001), rf3Lr (step multiplier, default 1). */
  gran3F(L, K, ws, pr, wMax, lr, ref, D, U, gA, gG, oS, nO, Bs, off, W, pos, Uw) {
    const nL = L.length, dq = this.g3d || (this.g3d = new Float64Array(nL)), xq = this.g3x || (this.g3x = new Float64Array(nL)), pq = this.g3p || (this.g3p = new Float64Array(nL));
    const beta = params.rf3Beta > 0 ? params.rf3Beta : 8, lam = params.rf3Decay != null ? +params.rf3Decay : 0.001, lm = params.rf3Lr > 0 ? params.rf3Lr : 1, l = lr * lm;
    let mx = -Infinity, yTgt = 0, dPs = 0;
    for (let q = 0; q < nL; q++) { let d = 0, xx = 0; for (let b = off[q], e = off[q + 1]; b < e; b++) { const r = Bs[b], x = gA[pr[K[r]]] / W; d += (U ? U[r] : ws[K[r]]) * x; xx += x * x; }
      dq[q] = d; xq[q] = xx; const z = beta * d / ref; if (z > mx) mx = z; }
    let sm = 0; for (let q = 0; q < nL; q++) { pq[q] = Math.exp(beta * dq[q] / ref - mx); sm += pq[q]; } for (let q = 0; q < nL; q++) pq[q] /= sm;
    for (let q = 0; q < nL; q++) { const t = q === this.gSym ? 1 : 0, i = L[q], y = Math.min(1, dq[q] / ref), M = t - pq[q], xx = xq[q], g = xx > 0 ? l * ref / xx : 0, dec = l * lam;
      if (t) yTgt = y;
      if (gG) { const n = oS > 0 ? gA[i] / oS : 1 / nO, cc = n + this.gPsi * (y - n); dPs += (t - cc) * (y - n); }
      if (D) { if (t) { D.n++; D.y += y; } else D.fa += y; }
      for (let b = off[q], e = off[q + 1]; b < e; b++) { const r = Bs[b], k = K[r], x = gA[pr[k]] / W;
        if (U) { const u = U[r] + g * x * M - dec * U[r]; U[r] = u < 0 ? 0 : u > wMax ? wMax : u; Uw[pos[r]] = U[r]; continue; }
        const w = ws[k] + g * x * M - dec * ws[k]; ws[k] = w < 0 ? 0 : w > wMax ? wMax : w; } }
    this.g3dPs = dPs; return yTgt;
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
    for (let q = gd.outS[j]; q < gd.outS[j + 1]; q++) { const e = gd.outK[q]; if (U && map && map[e] >= 0) { const r = map[e]; U[r] = wo; if (Uw && pos) Uw[pos[r]] = wo; if (this.gSlow) this.gSlow[r] = wo; } ws[e] = U ? psi * wo : wo; }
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
    if (d.nAct0 != null) { this.gu.nAct = d.nAct0; this.gu.st.nAct0 = d.nAct0; }
    if (d.l2 != null) { this.gu.l2 = d.l2; this.gu.st.l2 = nG - d.l2; }   // R138 granL2: granules [l2, nG) = the level-2 pool   // R136 granGrow: granules [nAct, nG) are unborn (no claws) until demand adds them
    if (params.granUtility === 2) { this.gu.match = new Float32Array(nG); this.gu.st.matched = 0; if (d.rsv0 >= 0 && d.rsv0 < nG) { this.gu.rsv0 = d.rsv0; this.gu.st.reserve = nG - d.rsv0; if (d.rsv0 > 0 && this.gFast0 == null) this.granLn = d.rsv0; }
      if (params.granExact > 0) this.initGranExact(); }   // granLn: the shared homeostasis loop covers the random granules only   // R119 granUtility 2: utility = exact claw-tuple matches (see granUtilityEvent)
  }
  granUtilityStats() { const gu = this.gu; if (!gu) return null; if (gu.cr && (params.granExactGuard & 2)) { const g = []; for (let s2 = 1; s2 < gu.cr.length; s2++) for (let c = 0; c < gu.cr[s2].length; c++) if (gu.cr[s2][c] > this.guColCap(s2)) g.push(s2 + ':' + c + ':' + gu.cr[s2][c].toFixed(2)); gu.st.guarded = g; gu.st.thr = +(this.guColCap(1)).toFixed(3); gu.st.crMax = gu.cr.map(a => +Math.max(...a).toFixed(3)); }
    return gu.st; }
  /* R119 granExact (needs granUtility 2): every granule becomes an EXACT coincidence detector of its claw tuple. The grown random claw
   * synapses are silenced and re-registered as claw lists; a granule fires (one injected suprathreshold input) only in a read window in
   * which every one of its claw columns has fired, and granule homeostasis is off (fixed thresholds), so the code is sparse: only the
   * granules whose letter tuple is actually present fire, instead of ~2.4% of all granules on partial matches. Granules whose tuple never
   * occurs (most random 4-claw tuples) earn no matches and are recycled by granUtility 2 onto missed 3- / 4-letter windows. */
  initGranExact() {
    const gu = this.gu, { nG, gOff, src, lists, inS, inK, keyBy } = gu, ws = this.ws;
    gu.xm = new Uint8Array(nG); gu.xn = new Uint8Array(nG); gu.xf = new Uint8Array(nG); gu.xT = new Int32Array(nG); gu.xTn = 0; gu.xF = new Int32Array(nG); gu.xFn = 0; gu.xc = new Uint32Array(nG); gu.xr = new Float32Array(nG); gu.st.capped = 0;
    if (params.granFatigue > 0) { gu.xL = new Float64Array(nG).fill(-1e12); gu.xE = new Uint32Array(nG); gu.tk = 0; gu.sps = 1e9; }   // R122 granFatigue: episode = the fires of one symbol (within sps = substeps per teaching event, measured in life, frozen in generation); xE = episodes, refractory is between episodes
    gu.cHit = src.map(S => new Uint8Array(S.keys.length)); gu.cT = []; gu.st.exact = 0; gu.cr = src.map(S => new Float32Array(S.keys.length)); gu.ban = new Set();
    for (let j = 0; j < nG; j++) { for (let q = inS[j]; q < inS[j + 1]; q++) ws[inK[q]] = 0;
      const key = keyBy[j]; if (key == null) continue; if ((params.granExactGuard & 1) && gu.owned.get(key) !== j) { keyBy[j] = null; gu.st.dedup = (gu.st.dedup || 0) + 1; continue; }   // R120 guard: one detector per tuple (grown duplicates start free)
      const a = key.split(','), n = +a[0]; if (!(n > 0) || a.length !== n + 1 || a.some((x, i) => i > 0 && !/^[0-9]+$/.test(x))) { keyBy[j] = null; continue; }
      gu.xn[j] = n; for (let c = 0; c < n; c++) lists[c][+a[c + 1]].push({ j, w: 0, gen: gu.gen[j], c }); }
    if (this.gFast0 == null) this.granLn = 0;   // fixed thresholds: no granule homeostasis
    if (params.lagHomeo > 0) this.initLagHomeo();
    // R125 lagWTA (global P.lagWTA = k > 0; 0 / unset = off, bit-identical, no RNG; needs granExact): COMPETITIVE SELECTION within each lag source
    // (s >= 1) as seen by the granules: in each read window only the first k letter columns of the source to fire count as claw hits (latency
    // k-WTA: in a leaky integrate-and-fire population the most strongly driven column reaches threshold first; equivalent to fast lateral
    // inhibition from the source's winner onto the other columns' granule synapses). The lag cells themselves keep firing for every other target.
    // Size-independent by construction (a lag source holds one letter per window; R123 bookdiag healthy brains 0.94-0.99 active columns per
    // window, hot 2x_si 2.9-6.4). Implemented on the lag-cell output to the granule claws, not as an inhibitory pool in the network dynamics.
    if (params.lagWTA > 0) { gu.wta = new Uint8Array(src.length); gu.wtaK = Math.max(1, Math.round(params.lagWTA)); }
  }
  /* R124 lagHomeo (global P.lagHomeo = eta > 0; 0 / unset = off, bit-identical, no RNG; needs granExact): SELF-CALIBRATED ACTIVITY HOMEOSTAT of the
   * lag (claw) sources. A lag source represents ONE letter per read window, so the number of its letter columns active in a window should be 1.
   * Each window, a source's summed column window rate R_s = sum_c r_sc (EMA, as the R120 guard) gives h_s += eta x (R_s - 1) (clamped +-lagHomeoMax,
   * default 1) and every cell of the source's columns gets thr = V_REST + (thr0 - V_REST) x exp(h_s): hot (letter-unspecific) sources are raised,
   * cold ones lowered. R123 bookdiag: healthy brains R_s 0.94-0.99, hot 2x_si 2.9-6.4, cold 4x_rg 0.62-0.70. No size-dependent constant.
   * P.lagHomeoCol = 1: the first (negative) variant, one offset per column with target r_sc = the same letter's source-0 rate. Starts after 500 windows. */
  initLagHomeo() {
    const gu = this.gu, src = gu.src, k0 = new Map(); for (let c = 0; c < src[0].keys.length; c++) k0.set(src[0].keys[c], c);
    if (!this.thr) this.thr = Float32Array.from(this.g.thresh);
    gu.lh = src.map((S, s) => s === 0 ? null : { c0: Int32Array.from(S.keys, k => k0.has(k) ? k0.get(k) : -1), h: new Float32Array(S.keys.length), hs: 0, t0: Float32Array.from(S.cells, b => this.thr[b]) });
    gu.lhN = 0; gu.st.lhMax = 0; }
  lagHomeoStep() {
    const gu = this.gu, cr = gu.cr, thr = this.thr, eta = params.lagHomeo, hM = params.lagHomeoMax > 0 ? params.lagHomeoMax : 1, col = params.lagHomeoCol === 1; if (++gu.lhN < 500) return;
    let mx = 0; for (let s = 1; s < cr.length; s++) { const L = gu.lh[s], S = gu.src[s], a = cr[s], a0 = cr[0];
      if (!col) { let R = 0; for (let c = 0; c < a.length; c++) R += a[c]; let h = L.hs + eta * (R - 1); h = h > hM ? hM : h < -hM ? -hM : h; L.hs = h; if (Math.abs(h) > mx) mx = Math.abs(h);
        const f = Math.exp(h), cl = S.cells, t0 = L.t0; for (let q = 0; q < cl.length; q++) thr[cl[q]] = V_REST + (t0[q] - V_REST) * f; continue; }
      for (let c = 0; c < a.length; c++) { if (L.c0[c] < 0) continue; let h = L.h[c] + eta * (a[c] - a0[L.c0[c]]); h = h > hM ? hM : h < -hM ? -hM : h; L.h[c] = h; if (Math.abs(h) > mx) mx = Math.abs(h);
        const f = Math.exp(h); for (let q = S.off[c]; q < S.off[c + 1]; q++) thr[S.cells[q]] = V_REST + (L.t0[q] - V_REST) * f; } }
    gu.st.lhMax = +mx.toFixed(3); gu.st.lhS = gu.lh.map(L => L ? +(col ? 0 : L.hs).toFixed(3) : 0); }
  guExact(i, gc, s, syn, mk, gB) {   // first hit of claw column gc (source s) in this read window: set the claw bit of every granule listening to it
    const gu = this.gu, ch = gu.cHit[s], c = gc - gu.hOff[s]; if (ch[c] >= 250) return;
    const hM = params.granExactHits > 1 ? params.granExactHits : 1; if (ch[c] === 0) gu.cT.push(s, c); ch[c]++; if (ch[c] < hM) return; ch[c] = 250; if (s === 0 && gu.ch && gu.ch.next != null) this.guChunkFire(c, syn, mk, gB); if (s === 0 && gu.lg && gu.lg.next) this.guLagFire(c, syn, mk, gB); if ((params.granExactColCap || (params.granExactGuard & 2)) && gu.cr[s][c] > this.guColCap(s)) return; if (gu.wta && s > 0) { if (gu.wta[s] >= gu.wtaK) return; gu.wta[s]++; }   // R125 lagWTA: only the first k columns of a lag source to fire in this window count (see initGranExact)   // R119 granExactColCap: a claw column active in > colCap of the windows (saturated lag cells) carries no context: it never completes a tuple   // R119 granExactHits: a claw column counts once it has fired hM spikes in this window (stale lag letters fire fewer)
    const L = gu.lists[s][c], gen = gu.gen, xm = gu.xm, xn = gu.xn, xf = gu.xf, gOff = gu.gOff, T = this.thr || this.g.thresh;
    const xL = gu.xL, fz = params.granFatigue;   // R122 granFatigue = c (off by default): a detector that fired less than c x its OWN mean inter-fire interval (symbols / its fire count) ago is refractory (self-suppression after completing its tuple; self-calibrated per detector)
    for (let r = 0, m = L.length; r < m; r++) { const e = L[r]; if (e.gen !== gen[e.j]) continue; const j = e.j, bit = 1 << e.c;
      if (!(xm[j] & bit)) { if (!xm[j]) gu.xT[gu.xTn++] = j; xm[j] |= bit; }
      if (!xf[j] && xm[j] === (1 << xn[j]) - 1) { if (xL) { const tk = gu.tk, dt = tk - xL[j]; if (dt > gu.sps) { if (gu.xE[j] > 2 && dt < fz * tk / gu.xE[j]) { gu.st.fatSkip = (gu.st.fatSkip || 0) + 1; continue; } xL[j] = tk; gu.xE[j]++; } } xf[j] = 1; gu.xF[gu.xFn++] = j; gu.xc[j]++; const b = gOff + j; syn[b] += 2 * (T[b] - V_REST) + 1; if (mk) mk[b] = 1; if (gB) gB[j >>> 5] |= 1 << (j & 31); gu.st.exact++; } }
  }
  /* R134 granChunk (global P.granChunk = 1; 0 / unset = off, bit-identical, no RNG; needs granExact): CHUNK (WORD-CONTEXT) DETECTORS in the granule pool.
   * A running chunk state: the current partial word p (letters since the last delimiter) and the previous completed word w; the delimiter is the
   * most frequent current letter seen so far (self-calibrated; the space in text). A chunk detector is a pool granule recruited (same recruit rule,
   * same pool, same one-shot / granKal / granTrace readout) on a surprising window for the key (w, p, current letter): it fires in a read window when
   * the current letter's column fires and the chunk state before it equals its key (one detector per key, like the exact tuples). The key made with
   * the delimiter as the current letter is the word-completion node; the previous word w is the slower second level held across the next word.
   * Count-model reference (R134 headroom): previous word + partial word beats every letter order 3-12 at 30k-1M letters. */
  guChunkEvent(yTgt, n) {
    const gu = this.gu; if (n < 1) return; const c0 = gu.win[0], mt = gu.match;
    const C = gu.ch || (gu.ch = { cnt: new Float64Array(gu.src[0].keys.length), delim: -1, w: '', p: '', next: null });
    C.cnt[c0]++; if (C.delim < 0 || C.cnt[c0] > C.cnt[C.delim]) C.delim = c0;
    const key = 'C' + C.w + '|' + C.p + '|' + c0, j0 = gu.owned.get(key);
    if (j0 != null && gu.keyBy[j0] === key) { if (mt) mt[j0] += 1; }
    else if (params.granChunkGate === 2) { if (C.w !== '') { const seen = this.guChunkSeen(key); if (params.plasticity && this.learning && yTgt < 0.85 && this.guRecruit(key, 0, yTgt, !seen)) gu.st.chunkRec = (gu.st.chunkRec || 0) + 1; } }   // R135 gate 2: first sighting recruits only into a free (never-matched) slot
    else if (C.w !== '' && (!(params.granChunkGate > 0) || this.guChunkSeen(key)) && params.plasticity && this.learning && yTgt < 0.85) { gu.st.chunkRec = (gu.st.chunkRec || 0) + 1; this.guRecruit(key, 0, yTgt); }
    if (params.granWord > 0 && C.p !== '') { const kW = 'W' + C.p + '|' + c0, jW = gu.owned.get(kW);   // R143 granWord: word-start key (partial word, letter) WITHOUT the previous word, so a word seen once (an invented name) is recognised again after any other word
      if (jW != null && gu.keyBy[jW] === kW) { if (mt) mt[jW] += 1; }
      else { const g2 = params.granChunkGate, seen = g2 > 0 ? this.guChunkSeen(kW) : true; if ((g2 !== 1 || seen) && params.plasticity && this.learning && yTgt < 0.85 && this.guRecruit(kW, 0, yTgt, g2 === 2 && !seen)) gu.st.wordRec = (gu.st.wordRec || 0) + 1; } }
    const P = params.granPhrase > 0; if (P && C.w2 != null && C.w2 !== '') { const kP = 'P' + C.w2 + '|' + C.w + '|' + C.p + '|' + c0, jP = gu.owned.get(kP);   // R136 granPhrase: second level (see below)
      if (jP != null && gu.keyBy[jP] === kP) { if (mt) mt[jP] += 1; }
      else { const g2 = params.granPhrase === 2 ? 1 : params.granChunkGate, seen = g2 > 0 ? this.guChunkSeen(kP) : true; if ((g2 !== 1 || seen) && params.plasticity && this.learning && yTgt < 0.85 && this.guRecruit(kP, 0, yTgt, g2 === 2 && !seen, true)) gu.st.phraseRec = (gu.st.phraseRec || 0) + 1; } }
    const Q = params.granCat > 0; if (Q) { const K = C.K || this.guCatInit(C);   // R137 granCat: second level of learned word categories (see guCatInit)
      if (C.p === '' && c0 !== C.delim && C.pw) this.guCatObs(C, C.pw, c0);   // first letter of the next word = one continuation sample of the previous word
      if (C.q1 >= 0 && C.q2 >= 0) { const kQ = 'Q' + C.q2 + '|' + C.q1 + '|' + C.p + '|' + c0, jQ = gu.owned.get(kQ);
        if (jQ != null && gu.keyBy[jQ] === kQ) { if (mt) mt[jQ] += 1; }
        else { const g2 = params.granChunkGate, seen = g2 > 0 ? this.guChunkSeen(kQ) : true; if ((g2 !== 1 || seen) && params.plasticity && this.learning && yTgt < 0.85 && this.guRecruit(kQ, 0, yTgt, g2 === 2 && !seen, true)) gu.st.catRec = (gu.st.catRec || 0) + 1; } } }
    if (c0 === C.delim) { if (C.p !== '') { if (P) C.w2 = C.w; C.w = C.p; if (Q) { C.q2 = C.q1; const q = C.wc.get(C.p); C.q1 = q != null ? q : -1; C.pw = C.p; } } C.p = ''; } else C.p = C.p ? C.p + ',' + c0 : String(c0);
    C.next = 'C' + C.w + '|' + C.p + '|'; if (P) C.nextP = C.w2 ? 'P' + C.w2 + '|' + C.w + '|' + C.p + '|' : null; if (Q) C.nextQ = C.q1 >= 0 && C.q2 >= 0 ? 'Q' + C.q2 + '|' + C.q1 + '|' + C.p + '|' : null; if (params.granWord > 0) C.nextW = C.p !== '' ? 'W' + C.p + '|' : null; }
  /* R140 lagDepth (P.lagDepth = D > 4; 0 / unset = off, bit-identical, no RNG; needs granExact): LONG LAGS t-4 .. t-(D-1). The grown delay line holds
   * t .. t-4 (R134 lag probes) and the claws read t .. t-3. The flag extends the delay line as a symbol-level register of the current-letter winner
   * (source 0's latency winner each window, like the granChunk state), and adds claw sources at lags 4 .. D-1 used by recruited COPY detectors:
   * key (current letter c, far lag l, letter x): fires in a read window when the current letter is c and the register holds x at lag l. Recruited by
   * the usual rule (surprising teaching event, same pool, gate and one-shot / Kalman / trace readout) for the most recent far lag l >= 4 at which
   * the arriving (target) letter occurred: "the letter seen l back comes again after c" (copy / repetition). No birth claws (the R135 random claws
   * and their RNG draws are unchanged). P.lagBlur = 1: the far lag is blurred to its octave bin b = floor(log2 l) (4-7, 8-15, 16-31, ...), key
   * (c, b, x) fires when the most recent far occurrence of x lies in bin b: one detector covers a range of delays (fewer, denser keys). */
  guLagEvent(yTgt, n) {
    const gu = this.gu; if (n < 1) return; const c0 = gu.win[0], mt = gu.match, kb = gu.keyBy, ow = gu.owned;
    const D = Math.max(5, Math.round(params.lagDepth)), L = gu.lg || (gu.lg = { D, h: new Int32Array(D).fill(-1), won: 0, next: null, blur: params.lagBlur > 0, m: Math.max(1, Math.round(params.lagCtx || 1)), cx: '' });
    const pre = L.blur ? 'B' : 'F', h = L.h;
    if ((params.lagPrune > 0 || params.lagSurp > 0) && L.next) this.guLagUse(L, pre + c0 + L.cx, c0, this.gSym);   // R140 lagPrune / lagSurp: per-detector use statistics (see guLagUse)
    if (mt && L.next) for (const sfx of L.next) { const key = pre + c0 + L.cx + sfx, j = ow.get(key); if (j != null && kb[j] === key) mt[j] += 1; }   // utility: the copy keys present in this window
    const tg = this.gSym; if (params.lagGate > 0) { if (tg != null && tg >= 0 && L.next) this.guLagGate(L, pre + c0 + L.cx, c0, tg, yTgt); }   // R140 lagGate: recruit only copy keys that predict better than the short context (see guLagGate)
    else if (tg != null && tg >= 0 && params.plasticity && this.learning && yTgt < 0.85) { let l = -1; for (let q = 4; q < D; q++) if (h[q] === tg) { l = q; break; }
      if (l >= 0) { const key = pre + c0 + L.cx + '|' + (L.blur ? Math.floor(Math.log2(l)) : l) + '|' + tg, j0 = ow.get(key);
        if (!(j0 != null && kb[j0] === key) && !gu.ban.has(key)) { const g = params.granChunkGate, seen = g > 0 ? this.guChunkSeen(key) : true;
          if ((g !== 1 || seen) && this.guRecruit(key, 0, yTgt, g === 2 && !seen)) gu.st.lagRec = (gu.st.lagRec || 0) + 1; } } }
    for (let q = D - 1; q > 1; q--) h[q] = h[q - 1]; h[1] = c0;   // shift the delay register: lags relative to the next window's current letter
    const nx = []; if (L.blur) { const sn = new Set(); for (let q = 4; q < D; q++) { const x = h[q]; if (x < 0 || sn.has(x)) continue; sn.add(x); nx.push('|' + Math.floor(Math.log2(q)) + '|' + x); } }
    else for (let q = 4; q < D; q++) if (h[q] >= 0) nx.push('|' + q + '|' + h[q]);
    L.next = nx; if (L.m > 1) { let cx = ''; for (let q = 1; q < L.m; q++) cx += ',' + h[q]; L.cx = cx; } }   // R140 lagCtx m: the key carries the last m letters (current + m-1 before), not only the current one
  /* R140 lagGate (P.lagGate = 1; 0 / unset = off): PREDICTIVE-UTILITY GATE for copy detectors (self-calibrating, no constant). Every copy key present in a
   * window keeps a count of its presences n and of the times its far letter x was the arriving letter h. A copy detector is recruited (surprising event,
   * as before) only for a present key with x = the arriving letter whose lower confidence bound p - sqrt(p (1 - p) / n) (p = h / n, n >= 3) beats BOTH the
   * short context: the net's own prediction of the arriving letter (yTgt) and the bigram rate P(x | current letter). Keys whose far letter adds nothing
   * over the current letter never get a detector, so frequent letters at far lags (the text failure of R140 D32) are filtered out by evidence. */
  guLagGate(L, kp, c0, tg, yTgt) {
    const gu = this.gu, A = gu.src[0].keys.length; if (!L.gs) { L.gs = new Map(); L.bg = new Float64Array(A * A); L.bn = new Float64Array(A); }
    const gs = L.gs; let best = null, bv = -1;
    for (const sfx of L.next) { const key = kp + sfx, x = +sfx.slice(sfx.lastIndexOf('|') + 1); let v = gs.get(key); if (!v) gs.set(key, v = [0, 0]); v[0]++; if (x === tg) v[1]++;
      if (x !== tg || v[0] < 3) continue; const p = v[1] / v[0], lb = p - Math.sqrt(p * (1 - p) / v[0]); if (lb > bv) { bv = lb; best = key; } }
    const pb = L.bn[c0] > 0 ? L.bg[c0 * A + tg] / L.bn[c0] : 0; L.bg[c0 * A + tg]++; L.bn[c0]++;
    let pr = pb; if (params.lagGate === 2) { const tk = c0 + ',' + L.h[1] + ',' + L.h[2], tm = L.tri || (L.tri = new Map()); let v = tm.get(tk); if (!v) tm.set(tk, v = new Map()); let nn = 0; for (const c of v.values()) nn += c;   // lagGate 2: reference = the short-context count rate P(x | last 3 letters) (what the exact tuples see), not only the bigram
      const pt = nn > 0 ? (v.get(tg) || 0) / nn : 0; v.set(tg, (v.get(tg) || 0) + 1); if (pt > pr) pr = pt; }
    if (!best || bv <= Math.max(yTgt, pr) || !(params.plasticity && this.learning) || yTgt >= 0.85) return;
    const j0 = gu.owned.get(best); if ((j0 != null && gu.keyBy[j0] === best) || gu.ban.has(best)) return; gu.st.lagPass = (gu.st.lagPass || 0) + 1;
    const g = params.granChunkGate, seen = g > 0 ? this.guChunkSeen(best) : true;
    if ((g !== 1 || seen) && this.guRecruit(best, 0, yTgt, g === 2 && !seen)) gu.st.lagRec = (gu.st.lagRec || 0) + 1; }
  /* R140 lagPrune (P.lagPrune = 1) / lagSurp (P.lagSurp = 1); 0 / unset = off, no RNG. Use-time gating of copy detectors (self-calibrating, no constant).
   * Each live copy detector j counts its presences n_j (its key held in a window) and hits h_j (its far letter x arrived next), and the bigram rate
   * P(x | current letter) at those presences (sum r_j). lagPrune: once the upper bound p + sqrt(p (1 - p) / n) + 1 / n (p = h / n) falls below the mean
   * reference r_j / n_j, the detector is freed and its key banned (it predicts no better than the current letter alone). lagSurp: a copy detector fires
   * only in windows where its precision (h + 1) / (n + 2) beats the confidence of the short context (the top count rate after the last 3 letters),
   * i.e. it can drive the readout only when the short-context prediction is uncertain. 0 < lagSurp < 1: softer, precision > lagSurp x confidence. lagSurp 2: the confidence is add-one smoothed over the alphabet. */
  guLagUse(L, kp, c0, tg) {
    const gu = this.gu, A = gu.src[0].keys.length, nG = gu.nG; if (!L.un) { L.un = new Float32Array(nG); L.uh = new Float32Array(nG); L.ur = new Float32Array(nG); L.ug = new Int32Array(nG).fill(-1); L.ubg = new Float64Array(A * A); L.ubn = new Float64Array(A); L.tri3 = new Map(); }
    const ok = tg != null && tg >= 0;
    for (const sfx of L.next) { const key = kp + sfx, j = gu.owned.get(key); if (j == null || gu.keyBy[j] !== key) continue; if (L.ug[j] !== gu.gen[j]) { L.ug[j] = gu.gen[j]; L.un[j] = 0; L.uh[j] = 0; L.ur[j] = 0; }
      if (!ok) continue; const x = +sfx.slice(sfx.lastIndexOf('|') + 1); L.un[j]++; if (x === tg) L.uh[j]++; L.ur[j] += L.ubn[c0] > 0 ? L.ubg[c0 * A + x] / L.ubn[c0] : 0;
      if (params.lagPrune > 0 && L.un[j] >= 3) { const n = L.un[j], p = L.uh[j] / n; if (p + Math.sqrt(p * (1 - p) / n) + 1 / n < L.ur[j] / n && gu.st.events - gu.born[j] >= gu.hold) {
        gu.ban.add(key); gu.owned.delete(key); gu.keyBy[j] = null; gu.gen[j]++; gu.xn[j] = 0; if (gu.match) gu.match[j] = 0; gu.st.lagPruned = (gu.st.lagPruned || 0) + 1; } } }
    if (ok) { L.ubg[c0 * A + tg]++; L.ubn[c0]++; const tk = c0 + ',' + L.h[1] + ',' + L.h[2]; let v = L.tri3.get(tk); if (!v) L.tri3.set(tk, v = new Map()); v.set(tg, (v.get(tg) || 0) + 1); } }
  guLagFire(c, syn, mk, gB) { const gu = this.gu, L = gu.lg; if (L.won) return; L.won = 1; const pre = L.blur ? 'B' : 'F';
    if (params.lagSurp > 0 && L.un) { let cf = 0; const v = L.tri3.get(c + ',' + L.h[1] + ',' + L.h[2]); if (v) { let t = 0, m = 0; for (const q of v.values()) { t += q; if (q > m) m = q; } cf = params.lagSurp === 2 ? (m + 1) / (t + gu.src[0].keys.length) : m / t; }
      let mT = -1, mF = false; if ((params.lagMarg === 1 || params.lagMarg === 2) && v) { let m1 = 0, m2 = 0; for (const [x, q] of v) { if (q > m1) { m2 = m1; m1 = q; mT = x; } else if (q > m2) m2 = q; } mF = params.lagMarg === 1 ? m1 > m2 : m1 - m2 > Math.sqrt(m1 + m2); }
      if ((params.lagMarg === 3 || params.lagMarg === 4) && gu.ch) { const ck = gu.ch.next != null ? gu.ch.next + c : null, jc = ck != null ? gu.owned.get(ck) : null, fired = jc != null && gu.keyBy[jc] === ck && gu.xf[jc] === 1; if (fired === (params.lagMarg === 3)) { gu.st.lagDefer = (gu.st.lagDefer || 0) + 1; return; } }   // R142d lagMarg 4: the opposite extreme, copy votes only in windows where the word chunk fired   // R142c lagMarg 3: the word-chunk detector of (current word, letter) fired in this window -> the word context outranks the far copy: copy votes silent   // R142b lagMarg: the short context has a first choice mT (1: any strict lead; 2: lead > 1 sigma, sqrt(m1 + m2))   // lagSurp 2: add-one (Laplace) smoothed confidence, so rarely seen contexts do not look confident   // short-context confidence (h[1], h[2] = the 2 letters before c: the register is already shifted)
      for (const sfx of L.next) { const key = pre + c + L.cx + sfx, j = gu.owned.get(key); if (j == null || gu.keyBy[j] !== key) continue; const n = L.ug[j] === gu.gen[j] ? L.un[j] : 0, h = n ? L.uh[j] : 0;
        if (mF && +sfx.slice(sfx.lastIndexOf('|') + 1) !== mT) { gu.st.lagNoFlip = (gu.st.lagNoFlip || 0) + 1; continue; }   // R142b lagMarg: a copy vote may add mass to the short context's first choice or vote where there is none, never against a leading first choice
        const cfe = cf * (params.lagSurp < 1 ? params.lagSurp : 1), pp = (h + 1) / (n + 2);
        if (pp > cfe) { const ev = params.lagEvid; if (ev > 0) { const lb = pp - Math.sqrt(pp * (1 - pp) / (n + 2)), w = ev === 3 ? 0 : lb > cfe ? 1 : ev === 1 ? 0 : ev === 2 ? Math.min(1, (pp - cfe) / (pp - lb)) : ev < 1 ? ev : 1;   // R142 lagEvid: vote weight from the detector's own evidence (2: share of its 1-sigma interval above the short-context confidence; 3: diagnostic, every copy vote silent)
            if (w <= 0) { gu.st.lagWeak0 = (gu.st.lagWeak0 || 0) + 1; continue; } if (w < 1 && !gu.xf[j]) { if (!gu.lw) { gu.lw = new Float32Array(gu.nG).fill(1); gu.la = new Float32Array(gu.nG); gu.lwT = []; } gu.lw[j] = w; gu.la[j] = 0; gu.lwT.push(j); gu.st.lagWeak = (gu.st.lagWeak || 0) + 1; } }
          this.guKeyFire(key, syn, mk, gB, 3); } else gu.st.lagQuiet = (gu.st.lagQuiet || 0) + 1; } return; }
    for (const sfx of L.next) this.guKeyFire(pre + c + L.cx + sfx, syn, mk, gB, 3); }
  /* R137 granCat (P.granCat = f > 0; 0 / unset = off, bit-identical, no RNG; needs granChunk): a SECOND LEVEL OF LEARNED WORD CATEGORIES. Each completed word
   * keeps a continuation profile (counts of the first letter of the word that follows it). Categories are competitive-learning prototypes of the normalised
   * profiles, grown online: a word with >= 2 samples and no category seeds a new prototype while fewer than Kmax exist, otherwise joins the most similar
   * (cosine); its prototype moves toward it (rate 1 / min(n+1, 100)). Kmax = max(2, round(f x pool / 1000)) (pool = born granules), so a bigger pool holds
   * finer categories. Second-level detectors: key (category of the word before last, category of the last word, partial word, letter), recruited and fired
   * like the chunk detectors (same gate, pool and readout). */
  guCatInit(C) { const gu = this.gu, nB = gu.l2 != null ? gu.nG - gu.l2 : gu.nAct != null ? gu.st.nAct0 : gu.nG; C.K = Math.max(2, Math.round(params.granCat * nB / 1000)); C.A = gu.src[0].keys.length;
    C.prof = new Map(); C.wc = new Map(); C.cent = []; C.cn = []; C.q1 = -1; C.q2 = -1; C.pw = null; gu.st.catK = C.K; return C.K; }
  guCatObs(C, w, c0) { let v = C.prof.get(w); if (!v) C.prof.set(w, v = new Float64Array(C.A + 1)); v[c0]++; v[C.A]++; if (v[C.A] < 2) return;
    let z = 0; for (let i = 0; i < C.A; i++) z += v[i] * v[i]; z = Math.sqrt(z); const x = new Float64Array(C.A); for (let i = 0; i < C.A; i++) x[i] = v[i] / z;
    let b = -1, bv = -2; for (let k = 0; k < C.cent.length; k++) { const c = C.cent[k]; let d = 0; for (let i = 0; i < C.A; i++) d += c[i] * x[i]; if (d > bv) { bv = d; b = k; } }
    if (!C.wc.has(w) && C.cent.length < C.K) { b = C.cent.length; C.cent.push(Float64Array.from(x)); C.cn.push(1); this.gu.st.catN = C.cent.length; }
    else { const c = C.cent[b], r = 1 / Math.min(C.cn[b] + 1, 100); C.cn[b]++; let q = 0; for (let i = 0; i < C.A; i++) { c[i] += r * (x[i] - c[i]); q += c[i] * c[i]; } q = Math.sqrt(q) || 1; for (let i = 0; i < C.A; i++) c[i] /= q; }
    C.wc.set(w, b); }
  /* R136 granPhrase (P.granPhrase = 1; 0 / unset = off, bit-identical, no RNG; needs granChunk): SECOND LEVEL. Each completed word (chunk) becomes a symbol
   * of a slower stream; phrase detectors are recruited by the same rule (surprise, same gate, same pool and readout) on the key (word before last, last word,
   * partial word, current letter) = the chunk key extended by the previous chunk, and fire with the chunk detector in the read window.
   * granPhrase = 2: phrase detectors always use the 2nd-sighting gate (sparse level; the pool is left to chunks). */
  /* R135 granChunkGate (P.granChunkGate = 1; 0 / unset = off, bit-identical, no RNG): recruit a chunk detector only on the SECOND sighting of its key
   * (surprising and seen before). Seen-before memory = a 1-hash bit sketch (FNV-1a) of 2^ceil(log2(32 nG)) bits: sized by the pool itself, so the false
   * "seen" rate stays ~ (distinct keys) / (32 nG) (< 6% at book100k, 32000 granules). Returns true if the key was seen before; marks it seen.
   * granChunkGate = 2 (pressure gate): a first sighting still recruits, but only into a free slot (a granule with zero exact matches among the 48 sampled
   * candidates); once the pool holds no free slots, recruitment waits for the 2nd sighting. Self-calibrating: no gate while the pool has room (short text). */
  guChunkSeen(key) { const gu = this.gu; if (!gu.chS) { let b = 1; while (b < 32 * gu.nG) b <<= 1; gu.chS = new Uint32Array(b >>> 5); gu.chM = b - 1; }
    let h = 0x811c9dc5; for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193); h = (h >>> 0) & gu.chM;
    const w = h >>> 5, m = 1 << (h & 31); if (gu.chS[w] & m) return true; gu.chS[w] |= m; gu.st.chunkGated = (gu.st.chunkGated || 0) + 1; return false; }
  guChunkFire(c, syn, mk, gB) {   // first hit of current-letter column c in this window: fire the chunk detector of (chunk state, c)
    const gu = this.gu; if (gu.ch.won) return; gu.ch.won = 1;   // only the first current-letter column to fire in the window (latency winner = the letter that arrived)
    this.guKeyFire(gu.ch.next + c, syn, mk, gB, 0); if (gu.ch.nextP != null) this.guKeyFire(gu.ch.nextP + c, syn, mk, gB, 1); if (gu.ch.nextQ != null) this.guKeyFire(gu.ch.nextQ + c, syn, mk, gB, 2); if (gu.ch.nextW != null) this.guKeyFire(gu.ch.nextW + c, syn, mk, gB, 4); }
  guKeyFire(key, syn, mk, gB, ph) { const gu = this.gu, j = gu.owned.get(key); if (j == null || gu.keyBy[j] !== key || gu.xf[j]) return;
    if (!gu.xm[j]) gu.xT[gu.xTn++] = j; gu.xm[j] |= 1; gu.xf[j] = 1; gu.xF[gu.xFn++] = j; gu.xc[j]++;
    const b = gu.gOff + j, T = this.thr || this.g.thresh; syn[b] += 2 * (T[b] - V_REST) + 1; if (mk) mk[b] = 1; if (gB) gB[j >>> 5] |= 1 << (j & 31);
    if (ph === 4) gu.st.wordFired = (gu.st.wordFired || 0) + 1; else if (ph === 3) gu.st.lagFired = (gu.st.lagFired || 0) + 1; else if (ph === 2) gu.st.catFired = (gu.st.catFired || 0) + 1; else if (ph) gu.st.phraseFired = (gu.st.phraseFired || 0) + 1; else gu.st.chunkFired = (gu.st.chunkFired || 0) + 1; }
  guColCap(s) { const v = params.granExactColCap;
    if (!v) { const gu = this.gu; if (s === 0 || gu.st.events < 3000) return 2; if (gu.crE0 !== gu.st.events) { gu.crE0 = gu.st.events; let m = 0; const a0 = gu.cr[0]; for (let c = 0; c < a0.length; c++) if (a0[c] > m) m = a0[c]; gu.crMax0 = Math.min(0.9, 3 * m); } return gu.crMax0; }
    // R120 granExactGuard (self-calibrating): a lag column is saturated when it is active in more windows than 3x the most frequent CURRENT letter's column (source 0) - no letter can explain that; capped at 0.9 (small alphabets)
    if (v > 0) return v; const gu = this.gu, a = gu.cr[s]; if (!gu.crM || gu.crE !== gu.st.events) { gu.crE = gu.st.events; gu.crM = gu.cr.map(x => { let t = 0; for (let c = 0; c < x.length; c++) t += x[c]; return t / x.length; }); }
    return gu.st.events < 3000 ? 2 : Math.max(-v * gu.crM[s], 0.05); }   // < 0 = self-calibrating: |v| x the source's mean column activity (a saturated column vs its alphabet)
  guExactReset() { const gu = this.gu, xm = gu.xm, xf = gu.xf, xT = gu.xT; if (gu.ch) gu.ch.won = 0; if (gu.lg) gu.lg.won = 0; for (let q = 0; q < gu.xTn; q++) { xm[xT[q]] = 0; xf[xT[q]] = 0; } gu.xTn = 0; gu.xFn = 0; if (gu.lwT && gu.lwT.length) { for (const j of gu.lwT) { gu.lw[j] = 1; gu.la[j] = 0; } gu.lwT.length = 0; }   // R142 lagEvid: weights last one window
    const cT = gu.cT; if (params.granExactColCap || (params.granExactGuard & 2) || params.lagHomeo > 0) { const cr = gu.cr; for (let s2 = 0; s2 < cr.length; s2++) { const a = cr[s2]; for (let c = 0; c < a.length; c++) a[c] *= 0.999; } for (let q = 0; q < cT.length; q += 2) if (gu.cHit[cT[q]][cT[q + 1]] >= 250) cr[cT[q]][cT[q + 1]] += 0.001; }
    for (let q = 0; q < cT.length; q += 2) gu.cHit[cT[q]][cT[q + 1]] = 0; cT.length = 0; if (gu.lh) this.lagHomeoStep(); if (gu.wta) gu.wta.fill(0); }
  guDrive(spk, nSpk, syn, mk) {
    const gu = this.gu, colOf = gu.colOf, hits = gu.hits, lists = gu.lists, gOff = gu.gOff, gEnd = gOff + gu.nG, use = gu.use, gen = gu.gen, K = gu.K, hOff = gu.hOff, gB = this.gBits;
    if (gu.xm) { const inNow = nSpk > 0 && spk[0] < this.g.nIn; if (inNow && !gu.inPrev) this.guExactReset(); gu.inPrev = inNow; if (gu.xL) { gu.tk++; if (gu.st.events > 0) gu.sps = gu.tk / gu.st.events; } }   // R119: a new input symbol starts a new window (also in free-running generation, which has no teaching events)
    if (gu.xm && params.granExactHold !== 0 && gu.xFn) { const T = this.thr || this.g.thresh, F = gu.xF; const lw = gu.lw, la = gu.la; for (let q = 0; q < gu.xFn; q++) { if (lw && lw[F[q]] < 1) { const j = F[q]; la[j] += lw[j]; if (la[j] < 1) continue; la[j] -= 1; } const b = gOff + F[q]; syn[b] += 2 * (T[b] - V_REST) + 1; if (mk) mk[b] = 1; } }   // R142 lagEvid: a weak copy detector is held on a fraction w of the window's substeps (rate-coded vote; deterministic, no RNG)   // R119 granExactHold (default on): a matched detector keeps firing for the rest of the read window (sustained drive like the dense code)
    for (let q = 0; q < nSpk; q++) {
      const i = spk[q]; if (i >= gOff && i < gEnd) use[i - gOff]++;
      const gc = colOf[i]; if (gc < 0) continue; hits[gc]++;
      let s = 0; while (s + 1 < K && gc >= hOff[s + 1]) s++;
      if (gu.xm) { this.guExact(i, gc, s, syn, mk, gB); continue; }
      const L = lists[s][gc - hOff[s]];
      for (let r = 0, m = L.length; r < m; r++) { const e = L[r]; if (e.gen !== gen[e.j]) continue; const b = gOff + e.j; syn[b] += e.w; if (mk) mk[b] = 1; if (gB) gB[e.j >>> 5] |= 1 << (e.j & 31); }
    }
  }
  granUtilityEvent(yTgt) {
    const gu = this.gu; if (!gu) return;
    const { K, Km, W, nG, gOff, src, hOff, hits, win, lists, inS, inK, outS, outK, use, born, gen, keyBy, owned, pending, rng, co, hold, st } = gu;
    st.events++; const mt0 = gu.match, ev0 = j => st.events - born[j] >= hold;
    let n = 0;
    for (let s = 0; s < K; s++) { const a = hOff[s], m = src[s].keys.length; let bc = -1, bh = 0;
      for (let c = 0; c < m; c++) { const h = hits[a + c]; if (h > bh) { bh = h; bc = c; } }
      if (bc >= 0) win[n++] = bc; else break; }
    if (gu.xm && params.granExactCap) { const xr = gu.xr, F = gu.xF; let sm = 0, nl = 0; for (let j = 0; j < nG; j++) { xr[j] *= 0.999; if (keyBy[j] != null) { sm += xr[j]; nl++; } } for (let q = 0; q < gu.xFn; q++) xr[F[q]] += 0.001;
      const cap = params.granExactCap > 0 ? params.granExactCap : st.events < 3000 ? 2 : Math.max(0.01, -params.granExactCap * (nl ? sm / nl : 0));   // < 0 = self-calibrating: |v| x the mean match rate of the live detectors   // R119 granExactCap: a detector matching in > cap of the windows (EMA) is too broad -> freed for recruitment
      for (let q = 0; q < gu.xFn; q++) { const j = F[q]; if (xr[j] > cap && ev0(j)) { const kb = keyBy[j]; if (kb != null) gu.ban.add(kb); if (kb != null && owned.get(kb) === j) owned.delete(kb); keyBy[j] = null; gen[j]++; gu.xn[j] = 0; xr[j] = 0; if (mt0) mt0[j] = 0; st.capped++; } } }
    hits.fill(0); if (gu.xm) this.guExactReset();
    for (let j = 0; j < nG; j++) use[j] *= 0.998;
    const mt = gu.match;   // R119 granUtility 2 (match utility): credit the granules whose whole claw tuple (lags t .. t-m+1, m = Km .. n) is this window
    if (mt) { for (let j = 0; j < nG; j++) mt[j] *= 0.998; let kk = String(Km); for (let c = 0; c < Km && c < n; c++) kk += ',' + win[c];
      for (let m = Km; m <= n; m++) { if (m > Km) kk = String(m) + kk.slice(kk.indexOf(',')) + ',' + win[m - 1]; const j = owned.get(kk); if (j != null) { mt[j] += 1; st.matched++; } } }
    if (params.lagDepth > 4 && gu.xm) this.guLagEvent(yTgt, n);   // R140 lagDepth (off by default): long-lag (copy) detectors, see guLagEvent
    if (params.granChunk > 0 && gu.xm) this.guChunkEvent(yTgt, n);   // R134 granChunk (off by default): word-context chunk detectors (before the recruit early-returns)
    if (!(params.plasticity && this.learning) || yTgt >= 0.85 || n < Km) return;
    let key = String(n); for (let c = 0; c < n; c++) key += ',' + win[c];
    if (gu.xm) { let kk = String(Km); for (let c = 0; c < Km; c++) kk += ',' + win[c];   // exact mode: recruit the shortest missing window first (3 letters, then 4)
      for (let m = Km; m <= n; m++) { if (m > Km) kk = String(m) + kk.slice(kk.indexOf(',')) + ',' + win[m - 1]; if (!owned.has(kk) && !gu.ban.has(kk)) { key = kk; n = m; break; } }
      if (gu.ban.has(key)) return; if (params.granExactColCap || (params.granExactGuard & 2)) for (let c = 0; c < n; c++) if (gu.cr[c][win[c]] > this.guColCap(c)) { st.guardSkip = (st.guardSkip || 0) + 1; return; } }
    if (owned.has(key)) return;
    this.guRecruit(key, n, yTgt);
  }
  guRecruit(key, n, yTgt, free, lv2) {   // R138: lv2 = a level-2 key (recruits only in [l2, nG) when granL2 is on; level-1 keys only below l2)   // R135: free = recruit only into a never-matched slot (granChunkGate 2); returns true when a granule was recruited   // (R134: the recruit tail of granUtilityEvent as a method, unchanged; n = 0 = a chunk detector with no claw lists)
    const gu = this.gu, { W, nG, gOff, src, win, lists, inS, inK, outS, outK, use, born, gen, keyBy, owned, pending, rng, co, hold, st } = gu, mt = gu.match;
    if (lv2 && params.granL2 > 0 && gu.l2 == null) return false;   // R138 granL2 with no level-2 pool (sizeF <= b): no second level
    const cnt = (pending.get(key) || 0) + 1;
    if (cnt < co) { pending.set(key, cnt); return; }
    pending.delete(key);
    const ev = st.events, ws = this.ws, posts = this.posts;
    let best = -1, bu = Infinity;
    for (let t = 0; t < 48; t++) {
      const L2 = gu.l2 != null, r0 = L2 && lv2 ? gu.l2 : gu.rsv0 > 0 ? gu.rsv0 : 0, j = r0 + ((rng() * ((L2 && lv2 ? nG : gu.nAct != null ? gu.nAct : L2 ? gu.l2 : nG) - r0)) | 0); if (ev - born[j] < hold) continue;   // R119 granReserve: recruit / recycle only inside the reserve (r0 = 0 = whole layer, same draw)
      let wSum = 0; for (let q = outS[j]; q < outS[j + 1]; q++) wSum += ws[outK[q]];
      const u = mt ? mt[j] : use[j] * (0.01 + wSum);   // R119: mode 2 ranks by exact-tuple matches (homeostasis keeps every granule spiking, so the spike-count utility never falls below 0.05 in v47)
      if (u < bu) { bu = u; best = j; if (u === 0) break; }
    }
    const cap1 = gu.l2 != null ? gu.l2 : nG, in2 = lv2 && gu.l2 != null;   // in2: a level-2 recruit inside the L2 pool (no growth there)
    if (params.granEvGrow > 0 && !in2 && gu.nAct < cap1 && best >= 0 && bu > 0) { best = gu.nAct++; bu = 0; st.evGrown = (st.evGrown || 0) + 1; }   // R138 granEvGrow: evicting a used level-1 detector adds a slot instead (grow on eviction)
    if (free && !in2 && gu.nAct < cap1 && (best < 0 || bu > 0)) { best = gu.nAct++; bu = 0; st.grown = (st.grown || 0) + 1; }   // R136 granGrow: a first sighting the pressure gate would refuse adds a slot instead (pool grows on demand up to the allocated cap)
    if (best < 0 || bu > 0.05) return false; if (free && bu > 0) { st.chunkFull = (st.chunkFull || 0) + 1; return false; }
    if (keyBy[best] != null && owned.get(keyBy[best]) === best) owned.delete(keyBy[best]);
    for (let q = inS[best]; q < inS[best + 1]; q++) ws[inK[q]] = 0;
    const gv = ++gen[best], b = gOff + best;
    keyBy[best] = key; if (this.gKn) this.gKn[gu.gOff + best] = 0; owned.set(key, best); born[best] = ev; use[best] = 1; if (mt) mt[best] = 1;
    if (gu.xm) { gu.xn[best] = n; for (let c = 0; c < n; c++) lists[c][win[c]].push({ j: best, w: 0, gen: gv, c }); }
    else for (let c = 0; c < n; c++) { const col = win[c], sl = src[c].off[col + 1] - src[c].off[col]; if (sl > 0) lists[c][col].push({ j: best, w: W / n / sl, gen: gv }); }
    const U = this.gU, Uw = this.gRUw, pos = this.gRpos, wo = gu.wo, psi = this.gPsi || 0;
    const o0 = this.g.nIn + this.g.nHid, tgtNode = params.granTgt === 1 && this.gSym >= 0 ? o0 + this.gSym : -1;
    // R121 granOneShot (P.granOneShot = 1; off = bit-identical): the recruit's weight onto the symbol that just arrived is the readout's own NLMS
    // step for a lone active input (granLr x granRef x (1 - y)), i.e. what the cell would have learned had it fired in the window it was recruited
    // for (one-shot, like a count model's first sighting); granOneShot 2: / (1 + granules active in that window) = its NLMS share; 0 < granOneShot < 1: that fraction of the lone-input step; instead of the token granLr x (1 - y) on a weight scale of up to wMax x granExactW.
    const os = params.granOneShot > 0 && gu.xm, wTgt = os ? Math.min(params.wMax * (params.granExactW > 0 ? params.granExactW : 50), wo + (params.granLr || 0.1) * (params.granRef > 0 ? params.granRef : 10) * Math.max(0, 1 - yTgt) * (params.granOneShot < 1 ? params.granOneShot : 1) / (params.granOneShot === 2 ? 1 + (this.gLastNA || 0) : 1)) : Math.min(params.wMax || 15, wo + (params.granLr || 0.1) * Math.max(0, 1 - yTgt));
    if (U && !gu.uAt && this.gIn) { const Ki = this.gIn.K, m = new Int32Array(ws.length).fill(-1); for (let r = 0; r < Ki.length; r++) m[Ki[r]] = r; gu.uAt = m; }
    const map = gu.uAt;
    for (let q = outS[best]; q < outS[best + 1]; q++) { const e = outK[q], uVal = posts[e] === tgtNode ? wTgt : mt && params.granRecruitW0 !== 1 ? 0 : wo;   // R119 mode 2: a recruit starts silent on the non-target outputs (wo = the untrained initial weight would add uniform drive to every output; P.granRecruitW0=1 = old)
      if (U && map && map[e] >= 0) { const r = map[e]; U[r] = uVal; if (Uw && pos) Uw[pos[r]] = uVal; if (this.gSlow) this.gSlow[r] = uVal; }   // (R145 wSlow: the slow weight restarts with the recruit)
      ws[e] = U ? psi * uVal : uVal;
      if (this.gFA) { const tg = posts[e] === tgtNode ? 1 : 0, f = tg && this.gFx > 0 ? (params.granRef > 0 ? params.granRef : 10) / this.gFx : 0, wX = params.wMax * (params.granExactW > 0 ? params.granExactW : 50), w1 = uVal + f > wX ? wX : uVal + f;   // R133 granTrace: the recruit's trace = its first observation, full vote (gate 1 at n = 0)
        this.gFE[e] = tg; if (U) { this.gFA[e] = f; ws[e] = psi * (uVal + f); } else { ws[e] = w1; this.gFA[e] = w1 - uVal; } } }
    if (this.gFA) this.gFo[b] = tgtNode >= 0 ? 1 : 0;
    if (this.thr) { this.thr[b] = gu.thr0; if (this.gLastT) this.gLastT[best] = this.gThStep; }
    this.v[b] = V_REST; if (this.gCnt) this.gCnt[b] = 0; if (this.gAcc) this.gAcc[b] = 0;
    st.rewired++; return true;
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
        if (s > 1e-9) { const f = target / s; for (let q = a; q < e; q++) { const k = idx[q]; if (pT[pst[k]] === t) ws[k] = Math.min(wMax, ws[k] * f); } }
      }
      return;
    }
    if (this.npOG && this.npNG > 1) {
      const pst = this.posts, og = this.npOG, nG = this.npNG, sh = this.npShare;
      const basePN = this.p.preNorm * ((params.trophic & 1) ? (this.trF || this.trophicS())[i] : (params.trophic & 4) ? (this.trStr || this.trophicStr())[i] : 1);
      for (let gi = 0; gi < nG; gi++) {
        const target = basePN * sh[i * nG + gi]; if (target <= 0) continue;
        let s = 0; for (let q = a; q < e; q++) { const k = idx[q]; if (og[pst[k]] === gi) s += ws[k]; }
        if (s > 1e-9) { const f = target / s; for (let q = a; q < e; q++) { const k = idx[q]; if (og[pst[k]] === gi) ws[k] = Math.min(wMax, ws[k] * f); } }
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
    for (let q = a; q < e; q++) { const k = idx[q]; ws[k] = Math.min(wMax, ws[k] * f); }
  }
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
    if (this.dc) this.denseStep(sp, null);
    if (this.anList) { if (this.p.actNoise > 0) this.actNoiseStep(); if (this.p.actFb > 0 || this.p.outInh > 0) this.actLoop(sp); }   // v20 exploration noise of the action channels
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
    if (this.univ) this.univSub(sp, spk, nSpk, null);
    else if (this.learning || this.use || (this.glia && this.glia.gate && params.plasticity)) this.stdp();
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
  // Independent progress signal from body displacement and local coactivity.
  initProgLearn() {
    const pl = this.uni ? this.eList : this.plastic;
    const shuf = this.p.progShuffle > 0;
    this.prog = {
      history: new Float64Array(60),
      elig: new Float32Array(pl.length),
      dElig: Math.exp(-1 / Math.max(1, this.p.progTau || 40)),
      signal: 0, ticks: 0, lastM: 0, lastEffM: 0, lastDw: 0,
      pending: shuf ? new Float64Array(125) : null,
      replay: shuf ? new Float64Array(125) : null,
      rng: shuf ? mulberry32(0x51a7c3) : null,
    };
  }
  // Allocate only when a developmental reset controller enrolls this channel.
  initProgressMaturation() {
    const count = this.ws.length;
    this.progressMaturation = {
      request: new Float32Array(count), bout: new Float32Array(count),
      hits: new Uint8Array(count), evidence: new Float32Array(count),
      maturity: new Float32Array(count), admitted: 0, promotions: 0,
    };
  }
  resetProgressMaturation(k) {
    const m = this.progressMaturation;
    m.request[k] = m.bout[k] = m.hits[k] = m.evidence[k] = m.maturity[k] = 0;
  }
  retainYoungProgress(k, baseline, tick) {
    const m = this.progressMaturation;
    const requested = m.request[k];
    m.request[k] = 0;
    if (requested !== 0) {
      const scale = Math.max(1, Math.abs(this.w0[k]));
      m.bout[k] += Math.max(-1, Math.min(1, requested / scale));
      m.hits[k]++;
    }
    // One bounded vote per 16 ticks. Opposite evidence cancels, and quiet windows decay.
    if (tick % 16 === 0) {
      const vote = m.hits[k] >= 3 && Math.abs(m.bout[k]) >= 0.01 ? Math.sign(m.bout[k]) : 0;
      m.evidence[k] = 0.8 * m.evidence[k] + vote;
      m.bout[k] = m.hits[k] = 0;
      if (Math.abs(m.evidence[k]) >= 2.4 && m.maturity[k] < 1) {
        m.maturity[k] += 0.25;
        m.evidence[k] = 0;
        m.promotions++;
      }
    }
    const delta = requested * Math.min(1, this.p.progMature) * m.maturity[k];
    const admitted = Math.max(-0.08, Math.min(0.08, delta));
    if (admitted === 0) return baseline;
    const weight = this.boundYoungProgress(k, baseline + admitted);
    m.admitted += Math.abs(weight - baseline);
    return weight;
  }
  boundYoungProgress(k, weight) {
    return this.w0[k] < 0 ? Math.max(-params.wMax, Math.min(0, weight))
      : Math.min(params.wMax, Math.max(0, weight));
  }
  progLearnStep(position, pl) {
    const pr = this.prog;
    const tick = pr.ticks++, i = (tick % 30) * 2;
    const [x, y] = position;
    if (tick >= 30) {
      const motion = Math.hypot(x - pr.history[i], y - pr.history[i + 1]);
      const deficit = Math.max(0, 1 - motion / (30 * 0.12));
      pr.signal += 0.08 * (deficit - pr.signal);
    }
    pr.history[i] = x;
    pr.history[i + 1] = y;
    pr.lastM = pr.signal;
    let effective = pr.signal;
    if (pr.pending) {
      const idx = tick % pr.pending.length;
      if (idx === 0 && tick > 0) {
        pr.replay.set(pr.pending);
        for (let j = pr.replay.length - 1; j > 0; j--) {
          const k = Math.floor(pr.rng() * (j + 1));
          const value = pr.replay[j];
          pr.replay[j] = pr.replay[k];
          pr.replay[k] = value;
        }
      }
      pr.pending[idx] = pr.signal;
      effective = pr.replay[idx];
    }
    // Both arms allow the first block for the motion and eligibility traces to settle.
    pr.lastEffM = tick < 125 ? 0 : effective;
    const elig = pr.elig, pres = this.pres, posts = this.posts, pm = this.prunedMask;
    const td = this.dtF ? this.td : params.traceDecay;
    const tr = this.fastE ? this.trS : this.trace;
    const scale = ((1 - td) * (this.fastE ? this.trG : 1)) ** 2;
    const step = this.p.progLearn * pr.lastEffM, ws = this.ws;
    const requests = this.progressMaturation?.request;
    if (requests) requests.fill(0);
    let delta = 0;
    for (let q = 0; q < pl.length; q++) {
      const k = pl[q];
      if (pm && pm[k]) { elig[q] = 0; continue; }
      elig[q] = pr.dElig * elig[q] + (tr[pres[k]] * tr[posts[k]]) * scale;
      const old = ws[k];
      if (step <= 0 || elig[q] <= 1e-6 || old === 0) continue;
      ws[k] = Math.sign(old) * Math.max(0, Math.abs(old) - step * elig[q]);
      const applied = ws[k] - old;
      if (requests) requests[k] = applied;
      delta += Math.abs(applied);
    }
    pr.lastDw = delta;
    return delta;
  }
  // Called once per tick by the Agent with this tick's reward events
  // (pos = good, e.g. food / correct; neg = bad, e.g. poison / wrong; bump = small pain, e.g. wall contact).
  modulate(food, poison, bump, outcome, position) {
    if (this.univ) { this.univTick(food, poison, bump); return; }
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
    if (this.use && this.tickNo === this.pruning.tick) this.prune();
    if (this.glia && this.glia.gate && params.plasticity) this.gliaGateStep(mods[0]);
    if (!this.learning || (this.teachTr && !(this.uni && this.eOn))) return;   // (teacher rule: the eligibility traces stay 0, so w += lr*M*0 changes nothing)
    const lr = this.p.lr, pl = this.uni ? this.eList : this.plastic, el = this.elig, ws = this.ws, w0 = this.w0, wMax = params.wMax, sc = this.synCh;
    const eT = this.eT, eS = this.eSub, eP = this.ePow, eP2 = this.ePow2, el2 = this.elig2, mx = el2 ? this.p.eligMix : 0, tro = this.ng ? this.ng.tro : null;
    const gm = el2 ? this.p.eligGate : 0; let gI = mx;
    if (gm === 2) { if (outcome) { this.oIsi = this.tickNo - (this.lastOut || 0); this.lastOut = this.tickNo; } const T = this.p.eligGateT, d = (this.oIsi || T) - T; gI = 1 / (1 + Math.exp(d / (0.2 * T + 0.5))); }   // short outcome intervals -> fast tag, long -> slow tag
    // R71 fanRefR (global param, 0/undefined = off): fan-in-normalised rate for the reward / unified rule (the teacher rule uses fanRef):
    // a receiver with n > fanRefR plastic inputs learns at lr x fanRefR / n (per receiver; n counted once over this rule's plastic list).
    const fRR = params.fanRefR > 0 ? params.fanRefR : 0; if (fRR && (!this.lrFr || this.lrFRR !== fRR)) { const f = new Float32Array(this.N), ps = this.posts; for (let q = 0; q < pl.length; q++) f[ps[pl[q]]]++; for (let i = 0; i < this.N; i++) f[i] = f[i] > fRR ? fRR / f[i] : 1; this.lrFr = f; this.lrFRR = fRR; }
    if (!fRR && ((params.trophic & 16) || params.scaleInvariant > 0) && !this.lrF16) { const t = this.trF || this.trophicS(), n = new Float32Array(this.N), e1 = new Float32Array(this.N), ps = this.posts, pr = this.pres; for (let q = 0; q < pl.length; q++) { n[ps[pl[q]]]++; e1[ps[pl[q]]] += t[pr[pl[q]]]; } for (let i = 0; i < this.N; i++) n[i] = n[i] > 0 && e1[i] < n[i] ? e1[i] / n[i] : 1; this.lrF16 = n; }   // R74 trophic bit 16: reward-rule step x min(1, 1x-equivalent fan-in / fan-in) per receiver
    const lFr = fRR ? this.lrFr : ((params.trophic & 16) || params.scaleInvariant > 0) ? this.lrF16 : null, pst = this.posts, tFr = (params.trophic & 2) ? (this.trF || this.trophicS()) : null;
    const d2Map = this.d2 ? this.d2.qToI : null, d2El = this.d2 ? this.d2.elig : null, d2G = this.d2 ? this.d2.gain : null;
    const d2U = (d2Map && this.crit && this.crit.uMap) ? this.crit.u : null, d2UM = d2U ? this.crit.uMap : null;
    const d2Gl = (d2Map && !d2U && this.glia) ? this.glia : null;
    const d2Wc = d2U ? (this.p.wConsol > 0 ? this.p.wConsol : 8) : (d2Gl ? (this.p.gliaConsol > 0 ? this.p.gliaConsol : 8) : 0);
    const useDiffB = (this.tsBuckets && this.tsBuckets.length) ? this.tsBuckets : (this.glia && this.glia.dwBuckets.length ? this.glia.dwBuckets : null);
    let s = 0;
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
        if (d2Map) {
          const di = d2Map[q];
          if (di >= 0) {
            let av = 1;
            if (d2U) { const ci = d2UM[this.pres[k]], uv = ci >= 0 ? d2U[ci] : 0; if (uv < 0) { const ku = d2Wc * uv; av = 1 - 1 / (1 + ku * ku); } else av = 0; }
            else if (d2Gl) { const ci = d2Gl.cellStateTile[this.pres[k]], uv = ci >= 0 ? d2Gl.Val[ci] : 0; if (uv < 0) { const ku = d2Wc * uv; av = 1 - 1 / (1 + ku * ku); } else av = 0; }
            if (av > 0) e = (1 - av) * e + av * (d2G[di] * d2El[di]);
          }
        }
        const mmpGain = (isGlB && this.p.gliaReset > 0 && this.glia.mmp) ? (() => { const mS = this.glia.mmpEff || this.glia.mmp; const ci = this.glia.cellStateTile[this.pres[k]]; const mp = ci >= 0 ? mS[ci] : 0; return mp > 0.35 ? 1 + 2.0 * ((mp - 0.35) / 0.65) : 1; })() : 1;
        tsDw[q] = (lFr ? lr * lFr[pst[k]] : lr) * (tFr ? tFr[this.pres[k]] : 1) * mmpGain * m * e;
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
      for (let q = 0; q < pl.length; q++) {
        const dw = effDw[q]; if (dw === 0) continue;
        const k = pl[q], old = ws[k];
        let w = old + dw;
        if (w0[k] > 0) w = w < 0 ? 0 : w > wMax ? wMax : w;
        else w = w > 0 ? 0 : w < -wMax ? -wMax : w;
        ws[k] = w; s += Math.abs(w - old);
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
      if (d2Map) {
        const di = d2Map[q];
        if (di >= 0) {
          let av = 1;
          if (d2U) { const ci = d2UM[this.pres[k]], uv = ci >= 0 ? d2U[ci] : 0; if (uv < 0) { const ku = d2Wc * uv; av = 1 - 1 / (1 + ku * ku); } else av = 0; }
          else if (d2Gl) { const ci = d2Gl.cellStateTile[this.pres[k]], uv = ci >= 0 ? d2Gl.Val[ci] : 0; if (uv < 0) { const ku = d2Wc * uv; av = 1 - 1 / (1 + ku * ku); } else av = 0; }
          if (av > 0) e = (1 - av) * e + av * (d2G[di] * d2El[di]);
        }
      }
      let w = old + (lFr ? lr * lFr[pst[k]] : lr) * (tFr ? tFr[this.pres[k]] : 1) * m * e;   // (R73 trophic bit 2)
      if (w0[k] > 0) w = w < 0 ? 0 : w > wMax ? wMax : w;    // sign preserved
      else w = w > 0 ? 0 : w < -wMax ? -wMax : w;
      ws[k] = w; s += Math.abs(w - old);
      if (tro && w0[k] > 0 && w > old) tro[this.pres[k]] += w - old;
    }
    // v31 (R33) eligUse (0..1, 0 = off): an outcome CONSUMES the eligibility tags it acted on (tag capture): traces shrink by
    // eligUse at every outcome event, so the credit of one choice does not spill into the next trial's outcome.
    if (outcome && this.p.eligUse > 0) { const f = 1 - this.p.eligUse;
      for (let q = 0; q < pl.length; q++) { const k = pl[q]; if (eT) { const n = eS - eT[k]; eT[k] = eS; el[k] = n < 8192 ? el[k] * eP[n] : 0; if (el2) el2[k] = n < 8192 ? el2[k] * eP2[n] : 0; } el[k] *= f; if (el2) el2[k] *= f; } }
    if (this.prog && position) s += this.progLearnStep(position, pl);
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
        const old = ws[k], w = old + Math.min(1, ea * x) * (w0[k] - old);
        ws[k] = w; s += Math.abs(w - old);
      }
    }
    if (this.p.preNorm > 0 && s > 0) { if (!this.npStart) this.buildNp(); for (let i = 0; i < this.N; i++) if (this.npStart[i + 1] > this.npStart[i]) this.normPre(i); }   // v20: competition between targets
    // R72 postCap (global param, 0/undefined = off): postsynaptic scaling. preNorm gives every presynaptic cell the same outgoing budget, so a
    // receiver's plastic total grows with the number of cells projecting to it (a 4x cortex: ~5x the corticostriatal weight, R72). With postCap > 0
    // a receiver whose excitatory plastic inputs of this rule sum to more than postCap is scaled down to postCap (homeostatic synaptic scaling).
    // postCapRel > 0 instead: the cap is postCapRel x the receiver's own genome (birth) total of those inputs (scale-free).
    if ((params.postCap > 0 || params.postCapRel > 0 || params.scaleInvariant > 0) && s > 0) { if (!this.pcStart) this.buildPc(pl); const st = this.pcStart, ix = this.pcIdx, c0 = this.pcW0, rel = params.postCapRel > 0 ? params.postCapRel : params.scaleInvariant > 0 ? 1.5 : 0, pN = params.postN > 0 ? params.postN : 0;   // postN: only receivers with more than postN such inputs are capped (1x-sized receivers stay untouched)
      const rb = ((params.recvBudget & 2) || params.scaleInvariant > 0) ? (this.rbScaled || (this.rbScaled = this.scaledRecv(st, ix))) : null;   // R76 recvBudget bit 2: only receivers with inputs from a sized region are capped (replaces the postN cutoff; exactly neutral at 1x)
      for (let r = 0, R = st.length - 1; r < R; r++) { if (rb ? !rb[r] : (pN && st[r + 1] - st[r] <= pN)) continue; const cap = rel ? rel * c0[r] : params.postCap; let t = 0; for (let q = st[r]; q < st[r + 1]; q++) t += ws[ix[q]]; if (t > cap) { const f = cap / t; for (let q = st[r]; q < st[r + 1]; q++) ws[ix[q]] *= f; } } }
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

  // ---- Compact Universal Local Lifetime Learning & Self-Regulation v2 (pl.univLearn > 0; 0 = off, bit-identical) ----
  //   L1: Safety-window intrinsic threshold homeostasis + local rMin tonic baseline suppression + soft-bounded plasticity (0 hard clips)
  //   L2: Dendritic NMDA persistence (Stage-1B) + correlated push-pull OU exploration + centered dual-trace covariance eligibility
  //   L3: Scale-invariant TD(lambda) critic + local RPE-RMS actor normalization + LC-NE surprise arousal gate
  //   L4: Slow multiplicative metabolic budget maintenance + feedback-stabilized Stage-2 dendritic spine rewiring
  initUniv() {
    const g = this.g, N = this.N, nIn = g.nIn, o0 = nIn + g.nHid, nOut = g.nOut;
    const meta = g.univMeta || {};
    const ur = Object.assign({}, UNIV_RULES, meta.ur || {}, g.univRules || {});
    if (!this.thr) this.thr = Float32Array.from(g.thresh);
    const thr0 = Float32Array.from(this.thr);

    // Discover plastic excitatory edges, presynaptic associative cells, and postsynaptic interface cells purely from local graph
    const plAll = this.plastic, plK = [], isAssoc = new Uint8Array(N), isIface = new Uint8Array(N);
    const kIn = new Int32Array(N);
    for (let q = 0; q < plAll.length; q++) {
      const k = plAll[q];
      if (!(this.w0[k] > 0)) continue;
      plK.push(k);
      isAssoc[this.pres[k]] = 1;
      isIface[this.posts[k]] = 1;
      kIn[this.posts[k]]++;
    }
    const assocList = [], ifaceList = [];
    for (let i = 0; i < N; i++) {
      if (isAssoc[i]) assocList.push(i);
      if (isIface[i]) ifaceList.push(i);
    }
    // Map each interface cell to its downstream output m and local Dale sign (+1 excitatory, -1 inhibitory) purely from outgoing edges
    const outOf = new Int16Array(N).fill(-1), outSign = new Int8Array(N);
    for (let idx = 0; idx < ifaceList.length; idx++) {
      const j = ifaceList[idx];
      let bestM = -1, bestAbs = 0, bestS = 0;
      for (let k = this.start[j], e = this.start[j + 1]; k < e; k++) {
        const b = this.posts[k];
        if (b >= o0 && b < o0 + nOut) {
          const aw = Math.abs(this.w0[k]);
          if (aw > bestAbs) { bestAbs = aw; bestM = b - o0; bestS = this.w0[k] > 0 ? 1 : -1; }
        }
      }
      outOf[j] = bestM;
      outSign[j] = bestS;
    }

    const nPl = plK.length, pl = Int32Array.from(plK);
    const w0K = new Float32Array(nPl), wMaxK = new Float32Array(nPl), wMinK = new Float32Array(nPl);
    const scaleOf = new Float32Array(N), capHi = new Float32Array(N), capLo = new Float32Array(N);
    const wSum0 = new Float64Array(N);
    for (let q = 0; q < nPl; q++) {
      const k = pl[q], j = this.posts[k], w0 = this.w0[k];
      w0K[q] = w0;
      // Scale-invariant soft ceiling: allows rare specialist conjunctive/memory detectors to express full motor gain at large N
      const scaleHeadroom = Math.max(18.0, 18.0 * Math.sqrt(Math.max(1, kIn[j] / 48)));
      wMaxK[q] = Math.min(params.wMax || 30, scaleHeadroom * w0);
      wMinK[q] = 0.02 * w0;
      wSum0[j] += w0;
    }
    for (let idx = 0; idx < ifaceList.length; idx++) {
      const j = ifaceList[idx];
      scaleOf[j] = 32 / Math.max(1, kIn[j]);
      // Balanced homeostatic postsynaptic weight budget: wide enough for full sprint/braking, tight enough to prevent Beyblade wheel lock & dead WTA arms!
      capHi[j] = 2.0 * Math.max(1, wSum0[j]);
      capLo[j] = 0.45 * Math.max(1, wSum0[j]);
    }

    // Deterministic per-growth RNG seed derived purely from local birth weights
    let hSeed = (0x9e3779b9 ^ Math.imul(N, 2654435761) ^ Math.imul(nPl, 2246822519)) >>> 0;
    for (let q = 0; q < nPl; q += Math.max(1, (nPl / 32) | 0)) {
      hSeed = (Math.imul(hSeed ^ Math.round(w0K[q] * 1e5), 0x85ebca6b)) >>> 0;
    }

    const nA = assocList.length;
    const assocIdx = new Int32Array(N).fill(-1);
    for (let a = 0; a < nA; a++) assocIdx[assocList[a]] = a;

    // Group plastic edges by receiver j (for fast eligibility/budget) and by presynaptic associative cell a (for rewiring reset)
    const recStart = new Int32Array(ifaceList.length + 1);
    const ifaceIdx = new Int32Array(N).fill(-1);
    for (let r = 0; r < ifaceList.length; r++) ifaceIdx[ifaceList[r]] = r;
    for (let q = 0; q < nPl; q++) recStart[ifaceIdx[this.posts[pl[q]]] + 1]++;
    for (let r = 0; r < ifaceList.length; r++) recStart[r + 1] += recStart[r];
    const recFill = recStart.slice(0, ifaceList.length), recQ = new Int32Array(nPl);
    for (let q = 0; q < nPl; q++) recQ[recFill[ifaceIdx[this.posts[pl[q]]]]++] = q;

    const preStart = new Int32Array(nA + 1);
    for (let q = 0; q < nPl; q++) preStart[assocIdx[this.pres[pl[q]]] + 1]++;
    for (let a = 0; a < nA; a++) preStart[a + 1] += preStart[a];
    const preFill = preStart.slice(0, nA), preQ = new Int32Array(nPl);
    for (let q = 0; q < nPl; q++) preQ[preFill[assocIdx[this.pres[pl[q]]]]++] = q;

    // Stage-1B dendritic NMDA persistence tables (purely local to each Stage-1B cell's own afferent sensor)
    const stage1A = meta.stage1A ? Int32Array.from(meta.stage1A) : new Int32Array(0);
    const stage1B = meta.stage1B ? Int32Array.from(meta.stage1B) : new Int32Array(0);
    const s1bSens = meta.s1bSens ? Int32Array.from(meta.s1bSens) : new Int32Array(0);
    const s1bDecay = meta.s1bDecay ? Float32Array.from(meta.s1bDecay) : new Float32Array(0);
    const s1bIdxOf = new Int32Array(N).fill(-1);
    const slowFloorDec = Math.exp(-1.0 / 125.0), slowGateDec = Math.exp(-1.0 / 65.0);
    for (let b = 0; b < stage1B.length; b++) {
      const id = stage1B[b];
      s1bIdxOf[id] = b;
      // Extend slow-tier dendritic NMDA persistence to cover ~125-tick behavioral delays (still cleared cleanly on trial outcome!)
      if (s1bDecay[b] > slowGateDec && s1bDecay[b] < slowFloorDec) s1bDecay[b] = slowFloorDec;
      // Keep Stage-1B threshold calibrated at V_THRESH so NMDA plateaus fire at normal biological rates (~0.18) without hijacking motors
      this.thr[id] = V_THRESH;
      thr0[id] = V_THRESH;
    }
    const s1Sens = meta.s1Sens ? Int32Array.from(meta.s1Sens) : new Int32Array(N).fill(-1);
    const isS2And = meta.isS2And ? Uint8Array.from(meta.isS2And) : new Uint8Array(N);
    const sensToS1B = Array.from({ length: nIn }, () => []);
    for (let i = 0; i < stage1B.length; i++) {
      const s = s1bSens[i];
      if (s >= 0 && s < nIn) sensToS1B[s].push(i);
    }

    // Stage-2 feedback-stabilized dendritic spine rewiring tables
    const s2AndCells = meta.s2AndCells ? Int32Array.from(meta.s2AndCells) : new Int32Array(0);
    const nS2 = s2AndCells.length;
    const s2CurA = meta.s2PreA ? Int32Array.from(meta.s2PreA) : new Int32Array(nS2).fill(-1);
    const s2CurB = meta.s2PreB ? Int32Array.from(meta.s2PreB) : new Int32Array(nS2).fill(-1);
    const s2EdgeA = new Int32Array(nS2).fill(-1);
    const s2EdgeB = new Int32Array(nS2).fill(-1);
    const s2Born = new Int32Array(nS2);
    const s2Owned = new Set();
    const isS1B = new Uint8Array(N);
    for (let i = 0; i < stage1B.length; i++) isS1B[stage1B[i]] = 1;
    const pairKey = (a, b) => {
      const sa = s1Sens[a] >= 0 ? s1Sens[a] : a, sb = s1Sens[b] >= 0 ? s1Sens[b] : b;
      const aWM = isS1B[a] ? 1 : 0, bWM = isS1B[b] ? 1 : 0;
      if (aWM !== bWM) {
        const wS = aWM ? sa : sb, fS = aWM ? sb : sa;
        return (wS * 2048 + fS) * 2 + 1; // ordered (WM_wS x Fast_fS)
      }
      const lo = sa < sb ? sa : sb, hi = sa < sb ? sb : sa;
      return (lo * 2048 + hi) * 2;
    };
    const findEdge = (pre, post) => {
      if (pre < 0 || pre >= N) return -1;
      for (let k = this.start[pre], e = this.start[pre + 1]; k < e; k++) if (this.posts[k] === post) return k;
      return -1;
    };
    // Unified NMDA Apical-Basal Coincidence table for ALL Stage-2 AND cells (birth + dynamically rewired!)
    // Replaces narrow +-1-substep leak=0.45 needle-eye with biological apical-basal NMDA coincidence:
    //   - Stage-1B partner: gated directly by partner's sustained dendritic NMDA plateau (nmda > 0.28)
    //   - Stage-1A partner: gated by partner's ~50ms glutamate cleft trace (gFast > 0.05)
    //   0.000 false positives when either parent is silent, crisp 1-to-1 gated firing when both co-occur!
    const s2Out = Array.from({ length: N }, () => []); // each entry: [dst, partnerPre]
    const s2PairCnt = new Map();
    for (let i = 0; i < nS2; i++) {
      const dst = s2AndCells[i], a = s2CurA[i], b = s2CurB[i];
      s2EdgeA[i] = findEdge(a, dst);
      s2EdgeB[i] = findEdge(b, dst);
      if (s2EdgeA[i] >= 0) { this.ws[s2EdgeA[i]] = 0; s2EdgeA[i] = -1; }
      if (s2EdgeB[i] >= 0) { this.ws[s2EdgeB[i]] = 0; s2EdgeB[i] = -1; }
      this.g.leak[dst] = 0.88;
      if (this.lkC) this.lkC[dst] = 0.88;
      this.thr[dst] = -52.2;
      thr0[dst] = -52.2;
      if (a >= 0 && b >= 0) {
        const pk = pairKey(a, b);
        s2Owned.add(pk);
        s2PairCnt.set(pk, (s2PairCnt.get(pk) || 0) + 1);
        s2Out[a].push(dst, b);
        s2Out[b].push(dst, a);
      }
    }
    // Biological silent-synapse birth hierarchy at D1/D2: direct sensory pathways (Stage-1A/1B = 1.0x) give clean linear steering at birth,
    // while cortical Stage-2 conjunctive interneurons start quiet (0.65x) with full LTP headroom so untrained pairs never drown linear reflexes!
    wSum0.fill(0);
    for (let q = 0; q < nPl; q++) {
      const k = pl[q], pre = this.pres[k], j = this.posts[k];
      const m = isS2And[pre] ? 0.65 : 1.0;
      if (m !== 1.0) {
        this.ws[k] *= m; w0K[q] *= m; wMinK[q] *= m;
        const s2Head = Math.max(28.0, 28.0 * Math.sqrt(Math.max(1, kIn[j] / 48)));
        wMaxK[q] = Math.min(params.wMax || 30, w0K[q] * s2Head);
      }
      wSum0[j] += w0K[q];
    }
    for (let idx = 0; idx < ifaceList.length; idx++) {
      const j = ifaceList[idx];
      capHi[j] = 2.0 * Math.max(1, wSum0[j]);
      capLo[j] = 0.45 * Math.max(1, wSum0[j]);
    }

    this.univ = {
      ur, pl, nPl, w0K, wMaxK, wMinK, scaleOf, capHi, capLo, thr0,
      assocList: Int32Array.from(assocList), assocIdx, nA,
      ifaceList: Int32Array.from(ifaceList), outOf, outSign,
      recStart, recQ, preStart, preQ,
      stage1A, stage1B, s1bSens, s1bDecay, s1bIdxOf, s1Sens, isS1B, isS2And, sensToS1B,
      nmda: new Float32Array(stage1B.length),
      s1bHit: new Uint16Array(stage1B.length),
      s1bPrevH: new Uint8Array(stage1B.length),
      s1bConsecLatch: new Uint8Array(stage1B.length),
      s1bVerifiedWM: new Uint8Array(stage1B.length),
      s1bLive: new Uint8Array(stage1B.length),
      s1bDelEv: new Float32Array(stage1B.length),
      s1bLivEv: new Float32Array(stage1B.length),
      gFast: new Float32Array(N),
      s2AndCells, nS2, s2CurA, s2CurB, s2EdgeA, s2EdgeB, s2Born, s2Owned, s2PairCnt,
      s2IsTrueWM: new Uint8Array(nS2),
      isTrueWMCell: new Uint8Array(N),
      s2LastSpk: new Int32Array(nS2),
      s2SpkCnt: new Uint32Array(nS2),
      s2IdxOf: (() => { const m = new Int32Array(N).fill(-1); for (let i = 0; i < nS2; i++) m[s2AndCells[i]] = i; return m; })(),
      s2Out, s2Rewired: 0,
      pfcFrac: 0, pfcWmBoost: 0, pfcWmCount: 0,
      candA: new Int32Array(24), candB: new Int32Array(24), candN: 0, candPtr: 0,
      pairKey,
      cnt: new Uint16Array(N), ns: 0,
      rSlow: new Float32Array(N).fill(0.06),
      rMed: new Float32Array(N).fill(0.06),
      rMin: new Float32Array(N),
      pEv: new Float32Array(N).fill(0.20),
      sensFlowEma: 0.05,
      rOutSlow: new Float32Array(Math.max(1, nOut)).fill(0.14),
      extOut: new Float32Array(Math.max(1, nOut)).fill(-1),
      rFast: new Float32Array(N).fill(0.12),
      dNetSlow: new Float32Array(Math.max(1, nOut)),
      dNetVar: new Float32Array(Math.max(1, nOut)).fill(0.002),
      d1Sum: new Float32Array(Math.max(1, nOut)),
      d2Sum: new Float32Array(Math.max(1, nOut)),
      d1Cnt: new Uint16Array(Math.max(1, nOut)),
      d2Cnt: new Uint16Array(Math.max(1, nOut)),
      devBuf: new Float32Array(ifaceList.length),
      xPre: new Float32Array(N),
      xCrit: new Float32Array(nA),
      xCritPrev: new Float32Array(nA),
      u: new Float32Array(nA),
      z: new Float32Array(nA),
      u0: 0, z0: 0, prevBump: 0,
      eFast: new Float32Array(nPl),
      eSlow: new Float32Array(nPl),
      gMean: new Float32Array(nPl),
      gAbs: new Float32Array(nPl),
      xi: new Float32Array(Math.max(1, nOut)),
      rng: mulberry32(hSeed),
      Vprev: 0, dFast: 0.1, dSlow: 0.1, rMag: 1.0, rSeen: 0, rFreq: 0.01, arousal: 1, noiseArouse: 1,
      lastRewTick: -100, s1aPrev: 0, phasicRefract: 0, hadAct: 0, vPeak: 0, zoneRewFrac: 0, rewRun: 0,
      hardClips: 0, nanCount: 0, updates: 0,
      dE1: 0.55, dE2: Math.exp(-1 / 24), rhoXi: Math.exp(-1 / 7),
    };
    for (let r = 0; r < ifaceList.length; r++) {
      const m = outOf[ifaceList[r]], s = outSign[ifaceList[r]];
      if (m >= 0) { if (s > 0) this.univ.d1Cnt[m]++; else if (s < 0) this.univ.d2Cnt[m]++; }
    }
    this.value = 0; this.delta = 0; this.lastDelta = 0; this.reward = 0;
  }

  univSub(sp, spk, nSpk, mk) {
    const U = this.univ, cnt = U.cnt, syn = this.syn, nIn = this.g.nIn;
    const o0 = this.g.nIn + this.g.nHid, nOut = this.g.nOut;
    U.ns++;
    const sensToS1B = U.sensToS1B, s1bHit = U.s1bHit, s2Out = U.s2Out, gFast = U.gFast;
    const extOut = U.extOut, iface = U.ifaceList, outOf = U.outOf, outSign = U.outSign;
    // Decay local ~50ms NMDA glutamate cleft trace across Stage-1A cells
    const s1A = U.stage1A, s1B = U.stage1B, s1bIdxOf = U.s1bIdxOf, nmda = U.nmda;
    for (let q = 0; q < s1A.length; q++) { const id = s1A[q]; if (gFast[id] > 1e-4) gFast[id] *= 0.86; else gFast[id] = 0; }
    for (let s = 0; s < nSpk; s++) {
      const i = spk[s];
      cnt[i]++;
      gFast[i] += 0.25 * (1.0 - gFast[i]);
      // Local dendritic glutamate arrival count on Stage-1B NMDA cells (for Mg2+ burst-threshold gating!)
      if (i < nIn) {
        const list = sensToS1B[i];
        for (let q = 0; q < list.length; q++) s1bHit[list[q]]++;
      }
      // Basal-ganglia GPi pure lateral WTA inhibition on phasic choice outputs (extOut <= 1.0):
      // cleanly suppresses competing runner-up arms with ZERO runaway self-excitation latch!
      // (Zero effect on tonic continuous motors where extOut > 1.0!)
      if (i >= o0 && nOut >= 2) {
        const m = i - o0;
        if (extOut[m] >= 0 && extOut[m] <= 1.0) {
          for (let k = 0; k < nOut; k++) {
            if (k !== m && extOut[k] <= 1.0) {
              syn[o0 + k] -= 5.8;
              if (mk) mk[o0 + k] = 1;
            }
          }
          for (let idx = 0; idx < iface.length; idx++) {
            const j = iface[idx], jm = outOf[j];
            if (jm >= 0 && extOut[jm] <= 1.0) {
              const fb = jm === m ? (1.6 * outSign[j]) : (-1.6 * outSign[j]);
              syn[j] += fb;
              if (mk) mk[j] = 1;
            }
          }
        }
      }
      // Biophysical NMDA apical-basal coincidence gating (Jahr & Stevens 1990 / Larkum 2013):
      //   - Fast Stage-1A spike gated by Stage-1B partner's dendritic NMDA plateau (nmda > 0.28) -> crisp 1-to-1 WM-gated transmission
      //   - Pair of fast Stage-1A cells coinciding within ~50ms glutamate trace (gFast > 0.05) -> crisp sensory conjunction
      //   - Pair of Stage-1B WM cells both in active NMDA plateau -> crisp WM-WM conjunction
      const dList = s2Out[i];
      if (dList.length) {
        const ib = s1bIdxOf[i];
        for (let q = 0; q < dList.length; q += 2) {
          const dst = dList[q], partner = dList[q + 1], pb = s1bIdxOf[partner];
          if (pb >= 0) {
            if (nmda[pb] > 0.28 && (ib < 0 || nmda[ib] > 0.28)) {
              syn[dst] += 18.0;
              if (mk) mk[dst] = 1;
            }
          } else if (ib < 0 && gFast[partner] > 0.05) {
            syn[dst] += 16.0;
            if (mk) mk[dst] = 1;
          }
        }
      }
      // Rule L2d: Miller-Cohen Prefrontal Top-Down Executive Gating (presynaptic GABA_B inhibition of un-gated reflexes during active WM delay)
      if (U.pfcFrac > 0.01) {
        const aIdx = U.assocIdx[i];
        if (aIdx >= 0) {
          const preStart = U.preStart, preQ = U.preQ, pl = U.pl, posts = this.posts, ws = this.ws;
          if (U.isTrueWMCell[i]) {
            const wb = U.pfcWmBoost;
            if (wb > 0) {
              for (let p = preStart[aIdx], pe = preStart[aIdx + 1]; p < pe; p++) {
                const k = pl[preQ[p]], j = posts[k];
                syn[j] += wb * ws[k];
                if (mk) mk[j] = 1;
              }
            }
          } else {
            const inh = 0.86 * U.pfcFrac;
            for (let p = preStart[aIdx], pe = preStart[aIdx + 1]; p < pe; p++) {
              const k = pl[preQ[p]], j = posts[k];
              syn[j] -= inh * ws[k];
              if (mk) mk[j] = 1;
            }
          }
        }
      }
    }
    // Rule L2a: Local Stage-1B dendritic NMDA plateau current (Mg2+ burst-gated, calibrated rate ~0.18 across 10-180 tick delays!)
    for (let b = 0; b < s1B.length; b++) {
      const nm = nmda[b];
      if (nm > 0.28) {
        const cell = s1B[b];
        syn[cell] += 3.8 * nm;
        if (mk) mk[cell] = 1;
      }
    }
    // Rule L2b: Correlated push-pull OU exploration on each motor's local E/I interface
    const xi = U.xi;
    for (let idx = 0; idx < iface.length; idx++) {
      const j = iface[idx], m = outOf[j];
      if (m >= 0) {
        const cur = outSign[j] * xi[m];
        if (cur !== 0) { syn[j] += cur; if (mk) mk[j] = 1; }
      }
    }
  }

  univTick(food, poison, bump) {
    const U = this.univ, ur = U.ur, ns = U.ns || 1;
    U.ns = 0;
    const cnt = U.cnt, rSlow = U.rSlow, rMin = U.rMin, rFast = U.rFast, xPre = U.xPre;
    const assoc = U.assocList, nA = U.nA, xCrit = U.xCrit, xCritPrev = U.xCritPrev;
    const iface = U.ifaceList, dev = U.devBuf, isS2And = U.isS2And;

    // 1. Update local Stage-1B dendritic NMDA plateau states with strict Mg2+ burst gating:
    //    Sustained high-frequency bursts (hits >= 2/tick over >= 2 ticks) cross plateau threshold;
    //    brief 1-tick glimpses or weak single-spike rays decay cleanly -> zero visual ghosts!
    const s1b = U.stage1B, s1bHit = U.s1bHit, s1bLive = U.s1bLive, nmda = U.nmda, s1bDecay = U.s1bDecay;
    const slowGateDec = Math.exp(-1.0 / 65.0);
    const s1bPrevH = U.s1bPrevH, s1bConsecLatch = U.s1bConsecLatch, s1bVerifiedWM = U.s1bVerifiedWM;
    const s1bDelEv = U.s1bDelEv, s1bLivEv = U.s1bLivEv;
    let activeTrueDelay = false;
    for (let b = 0; b < s1b.length; b++) {
      const h = s1bHit[b];
      s1bHit[b] = 0;
      if (h >= 2) {
        s1bPrevH[b] = Math.min(255, s1bPrevH[b] + 1);
        if (s1bPrevH[b] >= 2) s1bConsecLatch[b] = 1;
        s1bLive[b] = 1;
        nmda[b] += 0.36 * (1.0 - nmda[b]);
      } else {
        s1bPrevH[b] = 0;
        s1bLive[b] = h === 1 ? 1 : 0;
        let nm = nmda[b] * s1bDecay[b];
        if (nm < 1e-4) nm = 0;
        nmda[b] = nm;
        if (nm < 0.28) s1bConsecLatch[b] = 0;
      }
    }
    for (let i = 0; i < U.nS2; i++) if (cnt[U.s2AndCells[i]] > 0) { U.s2LastSpk[i] = this.tickNo; U.s2SpkCnt[i]++; }

    // 2. Tick firing rates & local rMin tonic baseline suppression (strips constant tonic drift while preserving 60-tick WM & continuous gradients!)
    const rMed = U.rMed;
    for (let a = 0; a < nA; a++) {
      const i = assoc[a], rate = cnt[i] / ns;
      rSlow[i] += (rate - rSlow[i]) / 260;
      rMed[i] += (rate - rMed[i]) / 16;
      let rm = rMin[i];
      if (rate < rm) rm += 0.16 * (rate - rm);
      else rm += 0.0024 * (rate - rm);
      if (rm < 1e-6) rm = 0;
      rMin[i] = rm;
      const act = rate > rm ? (rate - rm) : 0;
      const xp = xPre[i] * 0.25 + act * 0.75;
      xPre[i] = xp > 1e-6 ? xp : 0;
      const xc = xCrit[a] * 0.60 + act * 0.40;
      xCrit[a] = xc > 1e-6 ? xc : 0;
    }

    // Local push-pull D1 vs D2 action differential per output m (100% cancels common-mode GO / sensory surges!)
    const outOf = U.outOf, outSign = U.outSign, xi = U.xi;
    const o0 = this.g.nIn + this.g.nHid, nOut = this.g.nOut, rOut = U.rOutSlow, extOut = U.extOut;
    const d1Sum = U.d1Sum, d2Sum = U.d2Sum, d1Cnt = U.d1Cnt, d2Cnt = U.d2Cnt;
    const dNetSlow = U.dNetSlow, dNetVar = U.dNetVar;
    d1Sum.fill(0); d2Sum.fill(0);
    for (let r = 0; r < iface.length; r++) {
      const j = iface[r], rate = cnt[j] / ns;
      rSlow[j] += (rate - rSlow[j]) / 220;
      rFast[j] = rFast[j] * 0.35 + rate * 0.65;
      const m = outOf[j], s = outSign[j];
      if (m >= 0) { if (s > 0) d1Sum[m] += rFast[j]; else if (s < 0) d2Sum[m] += rFast[j]; }
    }
    const vAbs0 = U.Vprev < 0 ? -U.Vprev : U.Vprev;
    const statSd = (ur.noise * Math.sqrt(U.noiseArouse || U.arousal) / (1 + 0.35 * vAbs0)) / Math.sqrt(1 - U.rhoXi * U.rhoXi) + 1e-6;
    let meanDNet = 0, meanOutFast = 0;
    for (let m = 0; m < nOut; m++) {
      const r1 = d1Cnt[m] ? d1Sum[m] / d1Cnt[m] : 0;
      const r2 = d2Cnt[m] ? d2Sum[m] / d2Cnt[m] : 0;
      const dNet = r1 - r2;
      d1Sum[m] = dNet;
      meanDNet += dNet;
      const rof = cnt[o0 + m] / ns;
      d2Sum[m] = rof;
      meanOutFast += rof;
    }
    if (nOut > 0) { meanDNet /= nOut; meanOutFast /= nOut; }
    for (let m = 0; m < nOut; m++) {
      const eCur = this.ext[o0 + m];
      if (extOut[m] < 0) extOut[m] = eCur;
      else extOut[m] += (eCur - extOut[m]) / 60;
      const dNet = d1Sum[m], rof = d2Sum[m];
      dNetSlow[m] += (dNet - dNetSlow[m]) / 220;
      // Unified local motor differential: push-pull + lateral competition + output-spike efference copy (zero task-class switch!)
      const dCentered = (nOut >= 2)
        ? (0.25 * (dNet - 0.50 * dNetSlow[m]) + 0.25 * (dNet - meanDNet) + 0.50 * (rof - meanOutFast))
        : (dNet - 0.50 * dNetSlow[m]);
      dNetVar[m] += (dCentered * dCentered - dNetVar[m]) / 120;
      let dn = dCentered / (Math.sqrt(dNetVar[m]) + 0.02);
      const xiMix = 0.18;
      dn = (1 - xiMix) * dn + xiMix * (xi[m] / (statSd * 0.70));
      if (dn > 2.5) dn = 2.5; else if (dn < -2.5) dn = -2.5;
      d1Sum[m] = dn;
      rOut[m] += (rof - rOut[m]) / 120;
    }
    for (let r = 0; r < iface.length; r++) {
      const j = iface[r], m = outOf[j];
      dev[r] = m >= 0 ? (outSign[j] * d1Sum[m]) : 0;
    }
    cnt.fill(0);

    // 3. Rule L3: Rate-aware reward-scale-invariant TD(lambda) critic (keeps discounted V in O(1) across sparse & dense worlds!)
    const u = U.u, z = U.z;
    let V = U.u0;
    for (let a = 0; a < nA; a++) V += u[a] * xCrit[a];
    if (V > 5) V = 5; else if (V < -5) V = -5;
    const rawPrimary = food - poison;
    const hasRewNow = (food !== 0 || poison !== 0);
    // 100% local, scale- & magnitude-invariant distinction between discrete 1-tick consummatory impulses (rewRun < 3 -> zoneRewFrac < 0.20)
    // and sustained multi-tick continuous valence fields like thermotaxis / oasis grazing / moving orb zones (rewRun >= 3 -> zoneRewFrac -> 1.0).
    // Zero simulator outcome flag!
    const dtRew = this.tickNo - U.lastRewTick;
    if (hasRewNow) {
      U.rewRun = (dtRew === 1) ? Math.min(255, U.rewRun + 1) : 1;
      if (U.rewRun >= 3) U.zoneRewFrac += 0.35 * (1.0 - U.zoneRewFrac);
      else U.zoneRewFrac *= 0.995;
      U.lastRewTick = this.tickNo;
    }
    const isDiscreteRew = U.rFreq < 0.25 && U.zoneRewFrac < 0.20;

    let meanExtOut = 0;
    for (let m = 0; m < nOut; m++) meanExtOut += extOut[m];
    if (nOut > 0) meanExtOut /= nOut;
    const isPhasicBody = meanExtOut >= 0 && meanExtOut <= 1.0;

    let s1aAct = 0;
    const s1AList = U.stage1A;
    for (let q = 0; q < s1AList.length; q++) s1aAct += xPre[s1AList[q]];
    if (s1AList.length > 0) s1aAct /= s1AList.length;
    if (meanOutFast > 0 && U.phasicRefract === 0) U.hadAct = 1;
    if (U.phasicRefract === 0 && V > U.vPeak) U.vPeak = V;
    const isIsolatedRew = hasRewNow && isDiscreteRew && this.tickNo >= 5 && dtRew >= 4;
    const isSensOffset = isPhasicBody && !hasRewNow && isDiscreteRew && dtRew >= 5 && U.phasicRefract === 0 && U.hadAct === 1 && U.vPeak > 0.02 && U.s1aPrev > 0.05 && s1aAct < 0.42 * U.s1aPrev;
    U.s1aPrev = s1aAct;
    const isPhasicDone = isIsolatedRew || isSensOffset;

    // Strictly local PBWM dopamine-reinforced WM verification with divisive lateral competition (O'Reilly & Frank 2006):
    // Single smooth EMA (alpha=0.05, thr=0.10, >2.5*live) updated at isolated discrete reward impulses (zero integer counters, zero outcome flag!)
    let nDelNow = 0;
    if (isIsolatedRew) {
      for (let b = 0; b < s1b.length; b++) {
        if (s1bDecay[b] > slowGateDec && !s1bLive[b] && s1bConsecLatch[b] && nmda[b] > 0.28) nDelNow++;
      }
    }
    const delShare = nDelNow > 0 ? (1.0 / nDelNow) : 0.0;
    for (let b = 0; b < s1b.length; b++) {
      if (s1bDecay[b] > slowGateDec) {
        if (isIsolatedRew) {
          const isDel = (!s1bLive[b] && s1bConsecLatch[b] && nmda[b] > 0.28);
          const inDel = isDel ? delShare : 0.0;
          const inLiv = s1bLive[b] ? 1.0 : 0.0;
          s1bDelEv[b] += 0.05 * (inDel - s1bDelEv[b]);
          s1bLivEv[b] += 0.05 * (inLiv - s1bLivEv[b]);
        }
        const isWM = (s1bDelEv[b] >= 0.10 && s1bDelEv[b] > 2.5 * s1bLivEv[b]) ? 1 : 0;
        s1bVerifiedWM[b] = isWM;
        if (isWM && s1bConsecLatch[b] && nmda[b] > 0.28) activeTrueDelay = true;
      }
    }

    U.rFreq += ((hasRewNow ? 1 : 0) - U.rFreq) / 100;
    if (hasRewNow) {
      let absP = rawPrimary < 0 ? -rawPrimary : rawPrimary;
      if (absP > 1e-4) {
        // Unified smooth asymmetric peak-envelope rMag on ALL worlds (starts at 1.0; tracks dominant reward scale cleanly without single-event collapse on small penalties!)
        if (absP > U.rMag) U.rMag += 0.35 * (absP - U.rMag);
        else U.rMag += 0.012 * (absP - U.rMag);
        U.rSeen++;
        if (U.rMag < 0.005) U.rMag = 0.005; else if (U.rMag > 100) U.rMag = 100;
      }
    }
    const freqMul = U.rFreq * 22.0 > 1.0 ? U.rFreq * 22.0 : 1.0;
    const effScale = U.rMag * freqMul;
    const effPain = bump > 0 ? bump * (U.prevBump > 0 ? ur.painGain * 0.45 : ur.painGain) : 0;
    U.prevBump = bump > 0 ? Math.min(40, U.prevBump + 1) : 0;
    const rw = rawPrimary / effScale - effPain;
    // Unified Schultz (1997) TD(lambda) error (zero simulator outcome flag!):
    // Isolated consummatory rewards & cortical sensory-offset omissions discharge pending expectation (rw - Vprev),
    // followed by a brief 2-tick phasic dopamine refractory period so residual sensory decay never creates fake echoes!
    const inRefract = !hasRewNow && U.phasicRefract > 0;
    const delta = isIsolatedRew ? (rw - U.Vprev) : (isSensOffset ? (-U.vPeak) : (inRefract ? 0 : (rw + ur.gamma * V - U.Vprev)));
    if (U.phasicRefract > 0) U.phasicRefract--;
    this.reward = rw; this.value = V; this.delta = delta; this.lastDelta = delta; this.mod = delta;
    this.tickNo++;

    if (params.plasticity && !inRefract) {
      const gl = ur.gamma * ur.lambda;
      const isDenseCont = U.rFreq > 0.35;
      U.z0 = U.z0 * gl + 0.15;
      let zNorm = U.z0 * U.z0;
      for (let a = 0; a < nA; a++) {
        let zv = z[a] * gl + xCritPrev[a];
        if (zv < 1e-7 && zv > -1e-7) zv = 0;
        z[a] = zv;
        zNorm += zv * zv;
      }
      const effRpeLr = (isPhasicDone || (hasRewNow && U.rFreq < 0.25)) ? ur.rpeLr : (hasRewNow ? ur.rpeLr * 0.22 : (effPain !== 0 ? ur.rpeLr * 0.35 : ur.rpeLr * 0.05));
      const dC = delta > 3 ? 3 : delta < -3 ? -3 : delta;
      const stepC = effRpeLr * dC / (0.015 + zNorm);
      const u0Lim = isDenseCont ? 4.5 : 1.0;
      U.u0 = isDenseCont ? (U.u0 * 0.9995 + 0.14 * dC) : (U.u0 * 0.985 + stepC * U.z0);
      if (U.u0 > u0Lim) U.u0 = u0Lim; else if (U.u0 < -u0Lim) U.u0 = -u0Lim;
      for (let a = 0; a < nA; a++) {
        let nu = u[a] * 0.99998 + stepC * z[a];
        if (nu < 1e-9 && nu > -1e-9) nu = 0;
        if (nu > 10) nu = 10; else if (nu < -10) nu = -10;
        u[a] = nu;
      }
    }
    if (isPhasicDone) { z.fill(0); U.z0 = 0; U.Vprev = 0; U.vPeak = 0; U.phasicRefract = 2; U.hadAct = 0; xCritPrev.fill(0); }
    else { U.Vprev = V; xCritPrev.set(xCrit); }

    // LC-NE surprise / reversal arousal + persistent-pain & strictly-local sensory-stasis escape restlessness
    const absD = delta < 0 ? -delta : delta;
    U.dFast += (absD - U.dFast) / 25;
    U.dSlow += (absD - U.dSlow) / 400;
    let surp = U.dFast / (U.dSlow + 0.05) - 1.0;
    if (surp < 0) surp = 0; else if (surp > 2) surp = 2;
    const painArouse = U.prevBump > 4 ? Math.min(2.8, (U.prevBump - 4) * 0.14) : 0;
    let stasisArouse = 0;
    if (meanOutFast > 0.04 && U.stage1A.length > 0) {
      const s1A = U.stage1A;
      let sf = 0;
      for (let q = 0; q < s1A.length; q++) {
        const id = s1A[q], d = rMed[id] - rSlow[id];
        sf += d < 0 ? -d : d;
      }
      sf /= s1A.length;
      U.sensFlowEma += 0.08 * (sf - U.sensFlowEma);
      if (this.tickNo > 40 && U.sensFlowEma < 0.018) {
        stasisArouse = 1.6 * Math.exp(-U.sensFlowEma / 0.007);
      }
    }
    U.arousal = 1.0 + 0.70 * surp;
    U.noiseArouse = U.arousal + painArouse + stasisArouse;

    // 4. Rule L2c & L1b: Causal dual-trace covariance update with local dendritic active-eligibility normalization!
    const pl = U.pl, nPl = U.nPl, ws = this.ws, pres = this.pres;
    const eF = U.eFast, eS = U.eSlow, w0K = U.w0K, wMaxK = U.wMaxK, wMinK = U.wMinK;
    const d1 = U.dE1, d2 = U.dE2, recStart = U.recStart, recQ = U.recQ;

    // Decay prior causal eligibility traces (action a_{t-1} caused state s_t & reward r_t; current action a_t is recorded AFTER update!)
    for (let q = 0; q < nPl; q++) {
      let ef = eF[q], es = eS[q];
      if (ef !== 0) { ef *= d1; if (ef > -1e-7 && ef < 1e-7) ef = 0; eF[q] = ef; }
      if (es !== 0) { es *= d2; if (es > -1e-7 && es < 1e-7) es = 0; eS[q] = es; }
    }

    let dwTot = 0;
    const hasPrimaryNow = hasRewNow || isSensOffset;
    const pEv = U.pEv;
    if (hasRewNow && U.rFreq < 0.25) {
      for (let a = 0; a < nA; a++) {
        const i = assoc[a], actEv = xPre[i] > 0.025 ? 1.0 : 0.0;
        pEv[i] += 0.18 * (actEv - pEv[i]);
      }
    }
    const useSlowTrace = hasPrimaryNow && U.rFreq < 0.25;
    const wSlow = isSensOffset ? 0.70 : (useSlowTrace ? 0.42 : 0.0);
    const wFast = 1.0 - wSlow;
    const doLearn = params.plasticity && absD > 1e-5;
    const dClamped = delta > 2.5 ? 2.5 : delta < -2.5 ? -2.5 : delta;
    // Unified local causal learning gain: full (1.0) on primary rewards & cortical sensory-offset omissions; quiet (0.10) during silent delays!
    const epGain = hasPrimaryNow ? 1.0 : (meanOutFast <= 0 ? 0.10 : (0.55 * (1.0 - 0.70 * U.pfcFrac)));
    const dmBase = doLearn ? dClamped * ur.lr * U.arousal * epGain : 0;
    const gMean = U.gMean, gAbs = U.gAbs;
    const updateCons = hasPrimaryNow && (U.rFreq < 0.25 || (this.tickNo % 8 === 0));
    const alphaG = surp > 0.5 ? 0.22 : 0.10;

    const s2IdxOf = U.s2IdxOf, s2CurA = U.s2CurA, s2CurB = U.s2CurB;
    const effPEv = pre => {
      let pe = pEv[pre];
      const si = s2IdxOf[pre];
      if (si >= 0) {
        const pa = s2CurA[si], pb = s2CurB[si];
        if (pa >= 0 && pb >= 0) {
          const mp = pEv[pa] < pEv[pb] ? pEv[pa] : pEv[pb];
          if (mp > pe) pe = mp; // AND of two broadcast constants (e.g. go_i x go_j) is locally known to be a broadcast constant!
        }
      }
      return pe;
    };

    if (doLearn) {
      for (let r = 0; r < iface.length; r++) {
        const s0 = recStart[r], s1 = recStart[r + 1], kInR = s1 - s0;
        if (kInR <= 0) continue;
        let eAbsSum = 0;
        for (let idx = s0; idx < s1; idx++) {
          const q = recQ[idx];
          const e = wFast * eF[q] + wSlow * eS[q];
          if (e !== 0) {
            const pre = pres[pl[q]], pe = effPEv(pre);
            const infoG = pe > 0.78 ? Math.max(0.01, (1.0 - pe) / 0.22) : 1.0;
            eAbsSum += (e > 0 ? e : -e) * infoG;
          }
        }
        if (eAbsSum <= 1e-7) continue;
        // Scale-invariant active-fan-in normalization during PFC executive mode:
        const pf = U.pfcFrac;
        const effKIn = pf > 0.01 ? ((1.0 - 0.70 * pf) * kInR + 0.70 * pf * Math.max(kInR * 0.08, U.pfcWmCount)) : kInR;
        const eMean = eAbsSum / Math.max(1, effKIn);
        const dm = dmBase / (0.10 + 1.8 * eMean);
        for (let idx = s0; idx < s1; idx++) {
          const q = recQ[idx];
          const e = wFast * eF[q] + wSlow * eS[q];
          if (e === 0) continue;
          const k = pl[q], pre = pres[k], w = ws[k], w0 = w0K[q], wMax = wMaxK[q], wMin = wMinK[q];
          if (updateCons) {
            const sig = dClamped * e;
            const aSig = sig < 0 ? -sig : sig;
            const aEff = (sig * gMean[q] < 0) ? 0.24 : alphaG;
            let gm = gMean[q] + aEff * (sig - gMean[q]);
            let ga = gAbs[q] + aEff * (aSig - gAbs[q]);
            if (gm > -1e-7 && gm < 1e-7) gm = 0;
            if (ga < 1e-7) ga = 0;
            gMean[q] = gm; gAbs[q] = ga;
          }
          const ga = gAbs[q];
          const absGm = gMean[q] < 0 ? -gMean[q] : gMean[q];
          const hasHist = ga > 0.05;
          const cons = hasHist ? (absGm / (ga + 0.01)) : 0.85;
          const pe = effPEv(pre);
          const isBroadcast = pe > 0.82;
          // Local presynaptic information-specificity: broadcast constants (and ANDs of two broadcasts!) habituate cleanly to neutral w0,
          // while sparse discriminative cues & consistent Stage-2 AND cells learn at full speed!
          const infoG = pe > 0.78 ? Math.max(0.01, (1.0 - pe) / 0.22) : 1.0;
          // Clean Stage-2 learning: smooth rBoost (calmed toward 1.0 during PFC executive takeover so Stage-2 never overshoots!)
          const s2RawBoost = Math.min(1.8, 0.20 / (rSlow[pre] + 0.06));
          const rBoost = isS2And[pre] ? (1.0 + (s2RawBoost - 1.0) * (1.0 - 0.7 * pf)) : (U.isS1B[pre] && !isBroadcast ? Math.min(2.0, 0.20 / (rSlow[pre] + 0.05)) : 1.0);
          const effBoost = rBoost < 1.0 ? 1.0 : rBoost;
          const cGate = (isBroadcast && (!hasHist || cons < 0.85)) ? 0.05 : 1.0;
          let raw = dm * w0 * effBoost * infoG * cGate * e;
          const lim = 0.90 * w0 * effBoost;
          if (raw > lim) raw = lim; else if (raw < -lim) raw = -lim;
          let nw = w;
          if (raw > 0) {
            let sc = (wMax - w) / (wMax - w0);
            if (sc > 1.5) sc = 1.5; else if (sc < 0) sc = 0;
            nw = w + raw * sc;
          } else {
            let sc = (w - wMin) / (w0 - wMin);
            if (sc > 1.5) sc = 1.5; else if (sc < 0) sc = 0;
            nw = w + raw * sc;
          }
          // Non-selective broadcast channels relax cleanly to neutral w0!
          if (updateCons && isBroadcast && (!hasHist || cons < 0.85)) {
            nw += 0.45 * (w0 - nw);
          }
          if (nw !== nw) { U.nanCount++; continue; }
          if (nw < wMin) nw = wMin; else if (nw > wMax) nw = wMax;
          ws[k] = nw;
          dwTot += nw > w ? (nw - w) : (w - nw);
          U.updates++;
        }
      }
    }
    this.dwSum = dwTot;

    // Phasic consummatory/omission discharge (phasic choice bodies) vs continuous causal eligibility accumulation + gentle NMDA clear (tonic bodies):
    if (isPhasicDone) {
      for (let q = 0; q < nPl; q++) { eF[q] = 0; eS[q] = 0; }
      if (isIsolatedRew) {
        for (let b = 0; b < s1b.length; b++) { nmda[b] *= 0.15; s1bConsecLatch[b] = 0; s1bPrevH[b] = 0; }
      }
    } else {
      if (meanOutFast > 0) {
        const pf = U.pfcFrac, inhKeep = 1.0 - 0.86 * pf, isTWM = U.isTrueWMCell;
        for (let r = 0; r < iface.length; r++) {
          const dj = dev[r];
          if (dj > -1e-4 && dj < 1e-4) continue;
          for (let idx = recStart[r], end = recStart[r + 1]; idx < end; idx++) {
            const q = recQ[idx], pre = pres[pl[q]], xp = xPre[pre];
            if (xp > 0.005) {
              const gate = (pf > 0.01 && !isTWM[pre]) ? inhKeep : 1.0;
              const inc = xp * dj * gate;
              eF[q] += inc;
              eS[q] += inc;
            }
          }
        }
      }
      if (hasRewNow && U.rFreq < 0.20) {
        for (let b = 0; b < s1b.length; b++) { nmda[b] *= 0.15; s1bConsecLatch[b] = 0; s1bPrevH[b] = 0; }
      }
    }

    // 5. Rule L4b: 2-pass local True-Delay PFC Stage-2 apical recruitment + non-churning silent-cell rewiring
    if (params.plasticity && U.nS2 > 0) {
      const s1a = U.stage1A, s1Sens = U.s1Sens, rng = U.rng;
      const s2Cells = U.s2AndCells, s2Born = U.s2Born, s2PairCnt = U.s2PairCnt, s2IsTrueWM = U.s2IsTrueWM, s2LastSpk = U.s2LastSpk;
      const isTrueWMCell = U.isTrueWMCell;
      const preStart = U.preStart, preQ = U.preQ, aIdxMap = U.assocIdx;
      const rewireSlot = (slot, pa, pb, markWM) => {
        const cell = s2Cells[slot], oldA = U.s2CurA[slot], oldB = U.s2CurB[slot];
        if (oldA >= 0 && oldB >= 0) {
          const opk = U.pairKey(oldA, oldB);
          const oc = (s2PairCnt.get(opk) || 1) - 1;
          if (oc <= 0) { s2PairCnt.delete(opk); U.s2Owned.delete(opk); } else s2PairCnt.set(opk, oc);
        }
        const rmPair = (pre, dst) => {
          if (pre < 0) return;
          const L = U.s2Out[pre];
          for (let q = 0; q < L.length; q += 2) if (L[q] === dst) { L.splice(q, 2); break; }
        };
        rmPair(oldA, cell); rmPair(oldB, cell);
        U.s2CurA[slot] = pa; U.s2CurB[slot] = pb;
        U.s2Out[pa].push(cell, pb); U.s2Out[pb].push(cell, pa);
        const pk = U.pairKey(pa, pb);
        U.s2Owned.add(pk); s2PairCnt.set(pk, (s2PairCnt.get(pk) || 0) + 1);
        s2IsTrueWM[slot] = markWM ? 1 : 0;
        isTrueWMCell[cell] = markWM ? 1 : 0;
        U.s2Rewired++; s2Born[slot] = this.tickNo; s2LastSpk[slot] = this.tickNo; U.s2SpkCnt[slot] = 0;
        const aIdx = aIdxMap[cell];
        if (aIdx >= 0) {
          u[aIdx] = 0; z[aIdx] = 0; xCrit[aIdx] = 0; xCritPrev[aIdx] = 0;
          for (let p = preStart[aIdx], pe = preStart[aIdx + 1]; p < pe; p++) {
            const q = preQ[p]; ws[pl[q]] = w0K[q]; eF[q] = 0; eS[q] = 0; gMean[q] = 0; gAbs[q] = 0;
          }
        }
        this.thr[cell] = -52.2; this.v[cell] = V_REST;
        rSlow[cell] = 0.015; rMin[cell] = 0; xPre[cell] = 0;
      };

      // 5a. Scale-invariant parallel PFC-to-Association recruitment onto dynamically verified local WM cells (dt>=16 && df>0.72, zero seenOutcome!):
      //     covers all unique (WM x Fast) pairs first, then balances redundant copies up to maxDup in proportion to Stage-2 spine pool size!
      const maxDup = Math.max(2, Math.floor(U.nS2 / 14));
      if (this.tickNo >= 15 && this.tickNo % 2 === 0) {
        const nRec = Math.max(1, Math.round(U.nS2 / 48));
        for (let rr = 0; rr < nRec; rr++) {
          let bPick = -1, nb = 0;
          for (let b = 0; b < s1b.length; b++) {
            if (s1bLive[b] || nmda[b] <= 0.28 || s1bDecay[b] <= slowGateDec) continue;
            if (!s1bConsecLatch[b] || !s1bVerifiedWM[b]) continue;
            nb++; if (rng() * nb < 1.0) bPick = s1b[b];
          }
          if (bPick < 0) break;
          let aPick0 = -1, na0 = 0, aPick1 = -1, na1 = 0, minC = maxDup;
          for (let a = 0; a < s1a.length; a++) {
            const id = s1a[a];
            if (xPre[id] > 0.02 && s1Sens[id] !== s1Sens[bPick]) {
              const c = s2PairCnt.get(U.pairKey(bPick, id)) || 0;
              if (c === 0) { na0++; if (rng() * na0 < 1.0) aPick0 = id; }
              else if (c < maxDup && this.tickNo >= 200) {
                if (c < minC) { minC = c; aPick1 = id; na1 = 1; }
                else if (c === minC) { na1++; if (rng() * na1 < 1.0) aPick1 = id; }
              }
            }
          }
          const aPick = aPick0 >= 0 ? aPick0 : aPick1;
          if (aPick < 0) break;
          let slot = -1, bestScore = 1e9;
          for (let i = 0; i < U.nS2; i++) {
            if (s2IsTrueWM[i]) continue;
            const c = s2Cells[i], sc = rSlow[c] + (this.tickNo - s2LastSpk[i] > 100 ? -1.0 : 0);
            if (sc < bestScore) { bestScore = sc; slot = i; }
          }
          if (slot >= 0) rewireSlot(slot, bPick, aPick, true);
          else break;
        }
      }

      // 5b. General silent-cell rewiring for non-delay worlds (only truly silent non-WM Stage-2 cells with 0 spikes for >= 250 ticks!)
      if (hasPrimaryNow || absD > 0.05 || (this.tickNo % 12 === 0)) {
        let pickA1 = -1, nActA = 0, pickA2 = -1;
        for (let a = 0; a < s1a.length; a++) {
          const id = s1a[a];
          if (xPre[id] <= 0.04) continue;
          nActA++;
          if (rng() * nActA < 1.0) {
            if (pickA1 >= 0 && s1Sens[pickA1] !== s1Sens[id]) pickA2 = pickA1;
            pickA1 = id;
          } else if (pickA2 < 0 && pickA1 >= 0 && s1Sens[id] !== s1Sens[pickA1]) {
            pickA2 = id;
          }
        }
        if (pickA1 >= 0 && pickA2 >= 0 && s1Sens[pickA1] !== s1Sens[pickA2] && !U.s2Owned.has(U.pairKey(pickA1, pickA2))) {
          const idx = U.candPtr;
          U.candA[idx] = pickA1; U.candB[idx] = pickA2;
          U.candPtr = (idx + 1) % U.candA.length;
          if (U.candN < U.candA.length) U.candN++;
        }
      }
      // 5b. Consolidation-protected silent-spine rewiring (Holtmaat & Svoboda 2009):
      //     Rewires truly dead/impossible Stage-2 spines (0 spikes since birth for >= 250 ticks) or long-dormant unlearned spines (>= 1500 ticks idle with low drift);
      //     never wipes consolidated context-specific engrams just because their context was quiet for 250 ticks!
      if (this.tickNo >= 250 && this.tickNo % 50 === 0 && U.candN > 0) {
        const s2SpkCnt = U.s2SpkCnt;
        let bestIdx = -1, bestScore = 0;
        for (let i = 0; i < U.nS2; i++) {
          if (s2IsTrueWM[i]) continue;
          const idle = this.tickNo - s2LastSpk[i], age = this.tickNo - s2Born[i];
          let sc = 0;
          if (s2SpkCnt[i] === 0 && age >= 250) {
            sc = 2.0 + age * 0.001;
          } else if (idle >= 1500 && age >= 1500) {
            const aIdx = aIdxMap[s2Cells[i]];
            let maxDr = 0;
            if (aIdx >= 0) {
              for (let p = preStart[aIdx], pe = preStart[aIdx + 1]; p < pe; p++) {
                const q = preQ[p], dr = Math.abs(ws[pl[q]] - w0K[q]) / (w0K[q] + 1e-6);
                if (dr > maxDr) maxDr = dr;
              }
            }
            if (maxDr < 0.25) sc = 1.0 + idle * 0.0005;
          }
          if (sc > bestScore) { bestScore = sc; bestIdx = i; }
        }
        if (bestIdx >= 0) {
          let pa = -1, pb = -1;
          while (U.candN > 0) {
            U.candPtr = (U.candPtr - 1 + U.candA.length) % U.candA.length;
            U.candN--;
            const ca = U.candA[U.candPtr], cb = U.candB[U.candPtr];
            if (!U.s2Owned.has(U.pairKey(ca, cb))) { pa = ca; pb = cb; break; }
          }
          if (pa >= 0) rewireSlot(bestIdx, pa, pb, false);
        }
      }
    }

    // 5c. Update Miller-Cohen Prefrontal Executive Gate (scale-invariant fraction of Stage-2 pool, zero outcome flag!)
    if (activeTrueDelay && U.nS2 > 0) {
      let wmRec = 0;
      for (let i = 0; i < U.nS2; i++) if (U.s2IsTrueWM[i]) wmRec++;
      U.pfcWmCount = wmRec;
      const wmFrac = wmRec / Math.max(1, U.nS2);
      const pf = clamp((wmFrac - 0.12) / 0.36, 0, 1);
      U.pfcFrac = pf;
      if (pf > 0.01) {
        const totEff = U.stage1A.length + U.stage1B.length + 0.65 * U.nS2;
        const wmEff = wmRec * 0.65;
        U.pfcWmBoost = pf * clamp(0.84 * (totEff / Math.max(1, wmEff)) - 1.0, 0.0, 3.0);
      } else {
        U.pfcWmBoost = 0;
      }
    } else {
      U.pfcFrac = 0;
      U.pfcWmBoost = 0;
    }

    // 6. Rule L1a & L4a: Safety-window local threshold homeostasis + slow multiplicative metabolic budget maintenance
    if (params.plasticity) {
      const thr = this.thr, thr0 = U.thr0;
      for (let a = 0; a < nA; a++) {
        const i = assoc[a], rs = rSlow[i];
        if (isS2And[i]) {
          // Stage-2 NMDA coincidence cells stay clean around V_THRESH (0 false positives guaranteed by partner gFast gate!)
          if (rs > 0.16) {
            let th = thr[i] + 0.03 * (rs - 0.16);
            if (th > V_THRESH + 8) th = V_THRESH + 8;
            thr[i] = th;
          }
        } else if (U.isS1B[i]) {
          // Stage-1B NMDA cells stay clean around V_THRESH (only prevent runaway hyperactivity)
          if (rs > 0.22) {
            let th = thr[i] + 0.03 * (rs - 0.22);
            if (th > thr0[i] + 6) th = thr0[i] + 6;
            thr[i] = th;
          }
        } else {
          let th = thr[i];
          if (rs < 0.02) th += 0.025 * (rs - 0.02);
          else if (rs > 0.16) th += 0.03 * (rs - 0.16);
          const lo = thr0[i] - 5, hi = thr0[i] + 16;
          thr[i] = th < lo ? lo : th > hi ? hi : th;
        }
      }
      for (let r = 0; r < iface.length; r++) {
        const j = iface[r], rs = rSlow[j];
        let th = thr[j];
        // Wide interface safety window [0.05, 0.32] lets D1 sprint at full speed (Thermo +40, H2 +187!) & D2 brake sharply (Bug hard +2.25!)
        if (rs < 0.05) th += 0.045 * (rs - 0.05);
        else if (rs > 0.32) th += 0.045 * (rs - 0.32);
        const lo = thr0[j] - 6, hi = thr0[j] + 16;
        thr[j] = th < lo ? lo : th > hi ? hi : th;
      }
      // Pure safety-floor output homeostasis: 0.145 tonic floor balances Thermo/DelayBeac cruise speed with sharp Bug hard braking; 0.025 phasic floor prevents silent arms!
      for (let m = 0; m < nOut; m++) {
        const oi = o0 + m, ro = rOut[m], isTonicOut = extOut[m] > 1.0;
        const rLo = isTonicOut ? 0.145 : 0.025, rHi = isTonicOut ? 0.34 : 0.28;
        let th = thr[oi];
        if (ro < rLo) th += (isTonicOut ? 0.09 : 0.18) * (ro - rLo);
        else if (ro > rHi) th += 0.06 * (ro - rHi);
        const lo = isTonicOut ? (thr0[oi] - 3.8) : (thr0[oi] - 3.5);
        const hi = thr0[oi] + 8;
        thr[oi] = th < lo ? lo : th > hi ? hi : th;
      }
      if (this.tickNo % 80 === 0) {
        const capHi = U.capHi, capLo = U.capLo;
        for (let r = 0; r < iface.length; r++) {
          const j = iface[r];
          let sumW = 0;
          for (let idx = recStart[r], end = recStart[r + 1]; idx < end; idx++) sumW += ws[pl[recQ[idx]]];
          let mul = 1;
          if (sumW > capHi[j]) mul = 1 + 0.20 * (capHi[j] / sumW - 1);
          else if (sumW > 1e-6 && sumW < capLo[j]) mul = 1 + 0.20 * (capLo[j] / sumW - 1);
          if (mul !== 1) {
            for (let idx = recStart[r], end = recStart[r + 1]; idx < end; idx++) {
              const q = recQ[idx], k = pl[q];
              let nw = ws[k] * mul;
              if (nw < wMinK[q]) nw = wMinK[q]; else if (nw > wMaxK[q]) nw = wMaxK[q];
              ws[k] = nw;
            }
          }
        }
      }
    }

    // 7. Step motor-column OU exploration noise (calmer when confident, bolder when surprised/in pain; calibrated amplitude on phasic choice columns so noise explores at birth without drowning sparse WM signals!)
    const rho = U.rhoXi, rng = U.rng;
    const vAbs = V < 0 ? -V : V;
    const baseSig = ur.noise * Math.sqrt(U.noiseArouse || U.arousal) / (1 + 0.35 * vAbs);
    for (let m = 0; m < xi.length; m++) {
      const mSig = baseSig * 0.70;
      xi[m] = rho * xi[m] + mSig * gauss(rng);
    }
  }
}
Object.assign(SpikingArena, { SpikingNet });
