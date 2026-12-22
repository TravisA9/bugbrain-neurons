'use strict';

/**
 * Clean-room coupled spiking Tissue Kernel (Cycle 34 v34: Laws 1-31 + Law 32 Scale-Continuous Opponent Motor-Pool Ensemble at 2x/4x/8x).
 * General biological cell types only: Sensor, Motor, Excitatory, Inhibitory, Modulator.
 * Zero body-specific or task-specific hand-wiring.
 *
 * Strictly local, scale-invariant biological laws:
 *   1. Zero-deadzone linear rate-coding sensors + scale-aware thalamic arborization
 *   2. Agonist/Antagonist (M+/M-) push-pull opponent motor pools with reciprocal motor-pool OU babbling
 *      (exact 0.500 neutral, scale-invariant exploration amplitude & credit-assignment SNR across 0.5x->8x)
 *   3. Anisotropic cortical columns: scale-invariant depth (X) + parallel modular columns (Y) + sparse long-range tracts
 *   4. Decoupled structural consolidation/pruning (chronic utility EMA) vs fast online weight plasticity + Vogels iSTDP
 *   5. Gain-dominated coincidence-detector homeostasis + slow NMDA recurrent excitatory conductance
 *   6. Adaptive VTA Dopamine RPE gain control + presynaptically-gated 3-factor R-STDP (rate-normalized traces)
 */

const { createRng } = require('./rng');
const { clampGenome } = require('./genome');

const CELL_SENSOR = 0;
const CELL_MOTOR  = 1;
const CELL_EXC    = 2;
const CELL_INH    = 3;
const CELL_MOD    = 4;

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

class Tissue {
  constructor(opts) {
    const cfg = opts || {};
    this.nNeurons = Math.max(16, (cfg.nNeurons | 0) || 64);
    this.nSensors = Math.max(1, (cfg.nSensors | 0) || 8);
    this.nMotors  = Math.max(1, (cfg.nMotors | 0) || 2);
    this.genome   = clampGenome(cfg.genome);
    this.rng      = createRng(cfg.seed === undefined ? 1 : cfg.seed);

    const N = this.nNeurons;
    const nS = Math.min(this.nSensors, Math.floor(N * 0.35));

    // Agonist/Antagonist (M+/M-) opponent motor pools: scales with N for sqrt(pool) readout SNR
    const maxMotorNeurons = Math.max(2 * this.nMotors, Math.floor(N * 0.25));
    // Law 32: Scale-continuous opponent motor-pool ensemble (1, 1, 3, 6, 8 pairs across 0.5x->8x)
    const desiredPool = N >= 128 ? Math.max(1, Math.min(8, Math.round(N / 44))) : 1;
    const motorPool = Math.max(1, Math.min(desiredPool, Math.floor(maxMotorNeurons / (2 * this.nMotors))));
    const nM = Math.min(maxMotorNeurons, 2 * this.nMotors * motorPool);

    this.nSensorsUsed = nS;
    this.nMotorsUsed  = nM;
    this.motorPool    = motorPool;

    const nInternal = Math.max(4, N - nS - nM);
    const nMod = Math.max(2, Math.round(nInternal * 0.06));
    const nInh = Math.max(2, Math.round((nInternal - nMod) * this.genome.inhFrac));
    const nExc = Math.max(2, nInternal - nMod - nInh);

    this.nInternal = nInternal;
    this.nMod = nMod;
    this.nInh = nInh;
    this.nExc = nExc;

    // Per-neuron typed arrays
    this.type      = new Uint8Array(N);
    this.motorIdx  = new Int16Array(N);
    this.motorPol  = new Int8Array(N);
    this.motorIdx.fill(-1);
    this.posX      = new Float32Array(N);
    this.posY      = new Float32Array(N);
    this.v         = new Float32Array(N);
    this.refrac    = new Uint8Array(N);
    this.spike     = new Uint8Array(N);
    this.rateAvg   = new Float32Array(N);
    this.fastRate  = new Float32Array(N);
    this.medRate   = new Float32Array(N);
    this.adapt     = new Float32Array(N);
    this.ouNorm        = new Float32Array(N);
    this.motorSig      = new Float32Array(N);
    this.apicalFb      = new Float32Array(N);
    this.apicalCnt     = new Float32Array(N);
    this.preTrace  = new Float32Array(N);
    this.postTrace = new Float32Array(N);
    this.nmdaTrace = new Float32Array(N);
    this.ouNoise   = new Float32Array(N);
    this.gain      = new Float32Array(N);
    this.bias      = new Float32Array(N);
    this.synInput  = new Float32Array(N);
    this.predInput = new Float32Array(N);
    this.dendB0    = new Float32Array(N);
    this.dendB1    = new Float32Array(N);
    this.plateau   = new Float32Array(N);
    this.inDeg     = new Int32Array(N);
    this.inExcSum  = new Float32Array(N);
    this.inInhSum  = new Float32Array(N);
    // Law 10: Local cortical minicolumns along Y (~10 internal cells/column) for strictly local PV-basket lateral inhibition
    this.nCols       = Math.max(2, Math.round(nInternal / 10));
    this.colIdx      = new Int16Array(N);
    this.colIdx.fill(-1);
    this.colSize     = new Int32Array(this.nCols);
    this.colDriveSum = new Float32Array(this.nCols);
    this.colDriveMax = new Float32Array(this.nCols);
    this.colSpkPool  = new Float32Array(this.nCols);
    this.rawDrive    = new Float32Array(N);
    // Law 13: Heterogeneous cortical column intrinsic timescales (fast phasic -> slow working-memory)
    this.cellVDecay     = new Float32Array(N);
    this.cellPredDecay  = new Float32Array(N);
    this.cellPredAlpha  = new Float32Array(N);
    this.cellAdaptDecay = new Float32Array(N);
    this.cellAdaptAlpha = new Float32Array(N);

    // Reciprocal motor-pool OU babbling state (1 scalar per motor axis -> scale-invariant exploration)
    this.motorOu   = new Float32Array(this.nMotors);
    this.motorConf = new Float32Array(this.nMotors);
    this.surpriseEma = 0.3;

    // Life-wide telemetry & VTA adaptive dopamine RPE state
    this.totalSpikes = new Float64Array(N);
    this.lifeTicks   = 0;
    this.nanCount    = 0;
    this.valBase     = 0;
    this.prevValence = 0;
    this.rpeVar      = 0.01;
    this._vPrevPh = 0; this._vAutoN = 0; this._vAutoD = 0; this._dvVar = 1e-4; this._contG = 0; this._normDv = 0;
    this.rpeRateEma  = 0.15;

    // Law 7: Local Striatal TD(lambda) Value Critic V(t) (sensory+hidden -> scalar value)
    this.criticW       = new Float32Array(N);
    this.criticTrace   = new Float32Array(N);
    this.criticState   = new Float32Array(N);
    this.nCritic       = Math.max(1, N - nM);
    this.invSqrtCritic = 1.0 / Math.sqrt(this.nCritic);
    this.criticGamma   = Math.exp(-1.0 / this.genome.valBaseTau);
    this.valPrev       = 0;
    this.lastV         = 0;
    this.lastTdErr     = 0;

    // Law 8: Local Intrinsic Sensory-Novelty / Anti-Stasis Drive
    this.sensSlow      = new Float32Array(nS);
    this.sensDeltaAvg  = 0.05;
    this.sensDeltaEma  = 0.06;
    this.lastSensDelta = 0;
    this.novEma = 0.06;
    this.extRateEma = 0.05;
    this.motorSmooth = new Float32Array(this.nMotors);
    this._extRateFast = 0.25;
    this._wMM = new Float32Array(this.nMotors * this.nMotors);
    this._eMM = new Float32Array(this.nMotors * this.nMotors);
    this._mPrevAct = new Float32Array(this.nMotors);
    this._mAdaptEma = new Float32Array(this.nMotors);
    this._mmDrv = new Float32Array(this.nMotors);
    this._sPrevRaw = new Float32Array(this.nSensors);
    this._sDelta2Ema = 0.01; this._sSurpTick = 0; this._sSurpGate = 0; this._lastSZ = 0;
    this._cTag1 = new Float32Array(N); this._cTag2 = new Float32Array(N);

    // Law 86B: Local motor-efference cortical forward model (W_mh x criticW_H) with local R^2 shrinkage
    this._pMRing   = new Float32Array(8 * this.nMotors);
    this._pHRing   = new Float32Array(8 * N);
    this._pHead    = 0;
    this._pWmh     = new Float32Array(N * this.nMotors);
    this._gModel   = new Float32Array(this.nMotors);
    this._pTick    = 0;
    this._emaDhHat = 0;
    this._emaDh2   = 0.01;
    this._emaHhat2 = 0.01;
    this._pRelGate = 1.0;
    this._bSRing = new Float32Array(8 * nS);
    this._gBilinS = new Float32Array(this.nMotors);
    this._vRewS = new Float32Array(nS);
    this._gRewS = new Float32Array(this.nMotors);
    this._vRewCnt = 0;
    this._nDendP = (nS * (nS - 1)) >> 1;
    this._dendFeat = new Float32Array(Math.max(1, this._nDendP));
    this._sAdaptEma = new Float32Array(Math.max(1, this.nSensorsUsed)).fill(0.22);
    this._dendSeed = (cfg.seed === undefined ? 1 : cfg.seed);
    this._hDendBuilt = false;
    this._hDendPair = null;
    this._hDendMot = null;
    this._hDendHIdx = null;
    this._hDendCount = 0;
    this._cwJ = new Float32Array(nS * this.nMotors);
    this._cwPrevS = new Float32Array(nS);
    this._cwMEma = new Float32Array(this.nMotors);
    this._cwVSImm = new Float32Array(nS);
    this._cwVSDel = new Float32Array(nS);
    this._cwT1 = new Float32Array(nS);
    this._cwT2 = new Float32Array(nS);
    this._cwT2M = new Float32Array(nS);
    this._cwT2V = new Float32Array(nS).fill(0.01); this._dlRing = new Float32Array(50 * nS); this._dlHead = 0; this._dlAb = new Float32Array(9).fill(1e-4); this._dlSc = new Float32Array(9); this._dlBinS = new Float32Array(9 * nS); this._dlW = new Float32Array(9); this._dlVSDel = new Float32Array(nS); this._dlZS = new Float32Array(nS); this._dlVCnt = 0; this._dlLock = 0; this._dlMaxSc = 0;
    this._cwZS = new Float32Array(nS);
    this._dvSEma = new Float32Array(nS);
    this._dvSVar = 0.002; this._dvRpeInt = 0; this._dvConf = 0;
    this._cwPrevA = new Float32Array(nM);
    this._cwJB = new Float32Array(nS * nS * nM);
    this._cwDrv = new Float32Array(this.nMotors); this._cwGVarM = new Float32Array(this.nMotors).fill(0.003); this._cwConfM = new Float32Array(this.nMotors);
    this._cwBuf = { sm: new Float32Array(nS), sv: new Float32Array(nS).fill(0.05), feat: new Float32Array(nS), invSqrtS: 1.0 / Math.sqrt(Math.max(1, nS)), am: new Float32Array(nM), y: new Float32Array(nS), pvj: new Float32Array(nM).fill(0.1), pvjb: new Float32Array(nS * nM).fill(0.05), pj: new Float32Array(nM).fill(1), pjb: new Float32Array(nS * nM).fill(1), rbCap: 16, rbAm: new Float32Array(16 * nM), rbF: new Float32Array(16 * nS), rbY: new Float32Array(16 * nS), rbHead: 0, rbLen: 0, x: new Float32Array(nS * nM), dx: new Float32Array(nS * nM), dam: new Float32Array(nM) };
    this._cwFmGateM = new Float32Array(this.nMotors);
    this._cwYH = 0; this._cwY2 = 0.01; this._cwH2 = 0.01; this._cwTick = 0; this._cwVCntImm = 0; this._cwVCntDel = 0;
    this._cwRelayBuilt = false; this._cwRelS = null; this._cwRelM = null; this._cwRelCnt = 0; this._cwMotCnt = new Int32Array(this.nMotors); this._cwMotH = new Int32Array(this.nMotors);
    this._hDendMCnt = new Int32Array(this.nMotors);
    this._hDendW = null;
    this._hDendE = null;
    this._hDendEV = null;
    this._hDendDrv = new Float32Array(this.nMotors);
    this._scMPos = new Float32Array(this.nMotors);
    this._scMNeg = new Float32Array(this.nMotors);
    this._scMPosN = new Int32Array(this.nMotors);
    this._scMNegN = new Int32Array(this.nMotors);
    this._scHSum = new Float32Array(this.nMotors);
    this._scHAct = new Int32Array(this.nMotors);
    this._scHW2 = new Float32Array(this.nMotors);
    this._scColSpk = new Int32Array(Math.max(1, this.nCols));
    this._scVEff = new Float32Array(Math.max(1, this.nSensorsUsed));
    this._scMSum = new Float32Array(this.nMotors);
    this._scMSigH = new Float32Array(this.nMotors);
    this._scMOuSum = new Float32Array(this.nMotors);
    this._scMOuN = new Int32Array(this.nMotors);

    this._bWms = new Float32Array(nS * this.nMotors);
    this._bWsms = new Float32Array(nS * nS * this.nMotors);
    this._bSEmaYH = 0; this._bSEmaY2 = 0.01; this._bSEmaH2 = 0.01; this._bSRelGate = 0.0;
    this._neRBarSlow = 0; this._neRBarFast = 0;
    this._neNegShock = 0; this._neVSlow = 0; this._neVFast = 0;
    this._neSig = 0; this._nePost = 0;
    this._neV2Ema = 0.01;
    this.motorSmooth.fill(0.5);
    this._pMRing.fill(0);
    this._pHRing.fill(0);
    this._pHead = 0;
    this._pWmh.fill(0);
    this._gModel.fill(0);
    this._pTick = 0;
    this._emaDhHat = 0;
    this._emaDh2 = 0.01;
    this._emaHhat2 = 0.01;
    this._pRelGate = 1.0;
    this.colSpkPool.fill(this.genome.targetRate);

    // Assign cell types and initial 2D spatial coordinates in [0, 1]^2
    let idx = 0;
    for (let i = 0; i < nS; i++, idx++) {
      this.type[idx] = CELL_SENSOR;
      this.posX[idx] = 0.06;
      this.posY[idx] = (i + 0.5) / nS;
      this.v[idx]    = this.rng.next();
    }
    // Motor layout: index mStart + (m * 2 + pol) + p * (2 * nMotors)
    // pol=0 => Agonist (M+, +1), pol=1 => Antagonist (M-, -1)
    const nChannels = 2 * this.nMotors;
    for (let i = 0; i < nM; i++, idx++) {
      const chan = i % nChannels;
      this.type[idx] = CELL_MOTOR;
      this.motorIdx[idx] = chan >> 1;
      this.motorPol[idx] = (chan & 1) === 0 ? 1 : -1;
      this.posX[idx] = 0.94;
      this.posY[idx] = clamp((chan + 0.5) / nChannels + (this.rng.next() - 0.5) * 0.03, 0.05, 0.95);
    }

    // Stratified jittered placement for internal cells (Exc, Inh, Mod)
    const internalTypes = [];
    for (let i = 0; i < nExc; i++) internalTypes.push(CELL_EXC);
    for (let i = 0; i < nInh; i++) internalTypes.push(CELL_INH);
    for (let i = 0; i < nMod; i++) internalTypes.push(CELL_MOD);
    this.rng.shuffle(internalTypes);

    // Keep cortical depth layers ~constant while adding parallel columns along Y as N grows
    const depthCols = Math.max(3, Math.min(5, Math.round(Math.sqrt(Math.min(64, internalTypes.length)))));
    const tangRows  = Math.ceil(internalTypes.length / depthCols);
    for (let k = 0; k < internalTypes.length && idx < N; k++, idx++) {
      this.type[idx] = internalTypes[k];
      const gx = k % depthCols;
      const gy = Math.floor(k / depthCols);
      this.posX[idx] = clamp(0.16 + ((gx + 0.15 + 0.7 * this.rng.next()) / depthCols) * 0.68, 0.14, 0.86);
      this.posY[idx] = clamp(0.05 + ((gy + 0.15 + 0.7 * this.rng.next()) / tangRows)  * 0.90, 0.04, 0.96);
    }

    // Initialize homeostatic state (subthreshold fluctuation-driven operating point)
    for (let i = 0; i < N; i++) {
      this.rateAvg[i]  = this.genome.targetRate;
      this.fastRate[i] = this.genome.targetRate;
      this.medRate[i]  = this.genome.targetRate;
      this.adapt[i]    = 0;
      this.ouNorm[i]   = 0;
      this.gain[i]     = 1.8;
      this.bias[i]     = 0.10 + 0.04 * (this.rng.next() - 0.5);
    }

    // Scale-invariant target fan-in: grows logarithmically with N
    this.targetInDeg = Math.min(N - 1, Math.max(8, Math.round(10 + 1.5 * Math.log2(Math.max(16, N) / 16))));
    this.maxEdges = N * (this.targetInDeg * 2 + 6);

    // Law 3: Anisotropic cortical columns (scale-invariant depth X, narrower columns Y)
    this.radiusX = this.genome.initConnRadius;
    this.radiusY = this.genome.initConnRadius / Math.pow(Math.max(32, N) / 64, 0.45);

    // Flat typed-array synapse store
    this.edgePre      = new Int32Array(this.maxEdges);
    this.edgePost     = new Int32Array(this.maxEdges);
    this.edgeW        = new Float32Array(this.maxEdges);
    this.edgeWFast    = new Float32Array(this.maxEdges);
    this.edgeUtil     = new Float32Array(this.maxEdges);
    this.edgeSign     = new Int8Array(this.maxEdges);
    this.edgeEligFast = new Float32Array(this.maxEdges);
    this.edgeEligSlow = new Float32Array(this.maxEdges);
    this.edgeEligVar  = new Float32Array(this.maxEdges);
    this._eTag1 = new Float32Array(this.maxEdges);
    this._eTag2 = new Float32Array(this.maxEdges);
    this._eTagVar = new Float32Array(this.maxEdges);
    this._eTagVar.fill(0.04);
    this.edgeCount    = 0;

    this.edgeKeySet = new Set();

    // Precompute decay constants
    this.vDecay       = 0.76;
    this.adaptDecay   = Math.exp(-1.0 / 25.0);
    this.adaptAlpha   = 1.0 - this.adaptDecay;
    this.nmdaDecay    = 0.93;
    this.predDecay    = Math.exp(-1.0 / this.genome.predTau);
    this.predAlpha    = 1.0 - this.predDecay; // rate-normalized preTrace in [0, 1]
    this.postDecay    = Math.exp(-1.0 / Math.max(2.0, this.genome.predTau * 0.75));
    this.fastDecay    = Math.exp(-1.0 / this.genome.eligFastTau);
    this.fastAlpha    = 1.0 - this.fastDecay;
    this.slowDecay    = Math.exp(-1.0 / this.genome.eligSlowTau);
    this.slowAlpha    = 1.0 - this.slowDecay;
    this.homeoAlpha   = 1.0 / this.genome.homeoTau;
    this.valBaseAlpha = 1.0 / this.genome.valBaseTau;
    this.ouDecay      = Math.exp(-1.0 / this.genome.exploreTau);
    this.ouScale      = this.genome.exploreNoise * Math.sqrt(Math.max(1e-4, 1.0 - this.ouDecay * this.ouDecay));
    this.wFastDecay   = Math.exp(-1.0 / this.genome.fastWeightTau);
    this.wUnit        = this.genome.synBudget / Math.max(1, this.targetInDeg);
    const nSM_init = Math.min(this.nSensorsUsed, 10);
    this.nHM_target   = 12;
    const mDeg_base   = Math.min(this.nNeurons - 1, nSM_init + 12);
    this.mWUnit       = this.genome.synBudget / Math.max(1, mDeg_base);
    this.mWUnitH      = this.mWUnit;

    this._assignColumns();
    this._develop();
  }

  _assignColumns() {
    this.colIdx.fill(-1);
    this.colSize.fill(0);
    const nC = this.nCols;
    for (let i = 0; i < this.nNeurons; i++) {
      const t = this.type[i];
      if (t === CELL_EXC) {
        const c = Math.min(nC - 1, Math.max(0, Math.floor(((this.posY[i] - 0.04) / 0.92) * nC)));
        this.colIdx[i] = c;
        this.colSize[c]++;
      }
      if (t !== CELL_SENSOR && t !== CELL_MOTOR) {
        // Strictly local geometric spectrum of column timescales along Y (zero world/body knowledge)
        const u = clamp((this.posY[i] - 0.04) / 0.92, 0, 1);
        const vTau = 2.2 * Math.pow(6.4, u);
        this.cellVDecay[i] = Math.exp(-1.0 / vTau);
        const pTau = Math.max(1.5, this.genome.predTau * 0.4 * Math.pow(6.25, u));
        this.cellPredDecay[i] = Math.exp(-1.0 / pTau);
        this.cellPredAlpha[i] = 1.0 - this.cellPredDecay[i];
        const aTau = 10.0 * Math.pow(6.5, u);
        this.cellAdaptDecay[i] = Math.exp(-1.0 / aTau);
        this.cellAdaptAlpha[i] = 1.0 - this.cellAdaptDecay[i];
      } else {
        this.cellVDecay[i] = this.vDecay;
        this.cellPredDecay[i] = this.predDecay;
        this.cellPredAlpha[i] = this.predAlpha;
        this.cellAdaptDecay[i] = this.adaptDecay;
        this.cellAdaptAlpha[i] = this.adaptAlpha;
      }
    }
  }

  _dist(i, j) {
    const dx = this.posX[i] - this.posX[j];
    const dy = this.posY[i] - this.posY[j];
    return Math.sqrt(dx * dx + dy * dy);
  }

  _anisoDist(i, j) {
    const dx = (this.posX[i] - this.posX[j]) / this.radiusX;
    const dy = (this.posY[i] - this.posY[j]) / this.radiusY;
    return Math.sqrt(dx * dx + dy * dy);
  }

  _addEdge(pre, post, weight) {
    if (pre === post || this.edgeCount >= this.maxEdges) return false;
    if (this.type[post] === CELL_SENSOR) return false;
    const key = pre * this.nNeurons + post;
    if (this.edgeKeySet.has(key)) return false;

    const e = this.edgeCount++;
    const w = clamp(weight, 0, this.genome.synBudget);
    this.edgePre[e]      = pre;
    this.edgePost[e]     = post;
    this.edgeW[e]        = w;
    this.edgeWFast[e]    = 0;
    this.edgeUtil[e]     = w;
    this.edgeSign[e]     = this.type[pre] === CELL_INH ? -1 : 1;
    this.edgeEligFast[e] = 0;
    this.edgeEligSlow[e] = 0;
    this.edgeEligVar[e]  = 0.04;
    this.inDeg[post]++;
    this.edgeKeySet.add(key);
    return true;
  }

  _removeEdgeAt(e) {
    const last = this.edgeCount - 1;
    const pre = this.edgePre[e];
    const post = this.edgePost[e];
    this.edgeKeySet.delete(pre * this.nNeurons + post);
    this.inDeg[post]--;

    if (e !== last) {
      this.edgePre[e]      = this.edgePre[last];
      this.edgePost[e]     = this.edgePost[last];
      this.edgeW[e]        = this.edgeW[last];
      this.edgeWFast[e]    = this.edgeWFast[last];
      this.edgeUtil[e]     = this.edgeUtil[last];
      this.edgeSign[e]     = this.edgeSign[last];
      this.edgeEligFast[e] = this.edgeEligFast[last];
      this.edgeEligSlow[e] = this.edgeEligSlow[last];
      this.edgeEligVar[e]  = this.edgeEligVar[last];
      this._eTag1[e] = this._eTag1[last];
      this._eTag2[e] = this._eTag2[last];
      this._eTagVar[e] = this._eTagVar[last];
    }
    this.edgeCount--;
  }

  _wireInitial() {
    const N = this.nNeurons;
    const g = this.genome;
    const overgrowDeg = Math.min(N - 1, Math.round(this.targetInDeg * 1.55));
    const sensorBoost = Math.max(1.0, (N / 64) * 1.6);

    const probs = new Float64Array(N);
    // 1. Wire all internal cortical / inhibitory / modulator neurons
    for (let post = 0; post < N; post++) {
      if (this.type[post] === CELL_SENSOR || this.type[post] === CELL_MOTOR) continue;
      let totalP = 0;
      const postInSensoryZone = this.posX[post] < 0.58;

      for (let pre = 0; pre < N; pre++) {
        if (pre === post) {
          probs[pre] = 0;
          continue;
        }
        const d = this._dist(pre, post);
        const ad = this._anisoDist(pre, post);
        let p = 0.85 * Math.exp(-g.wireCost * ad) + 0.15 * Math.exp(-0.5 * g.wireCost * d);

        if (this.type[pre] === CELL_SENSOR && postInSensoryZone) {
          // Thalamic arborization across tangential columns so every column forms distinct sensor conjunctions
          const dx = Math.abs(this.posX[pre] - this.posX[post]) / this.radiusX;
          const dy = Math.abs(this.posY[pre] - this.posY[post]);
          p = (0.70 * Math.exp(-g.wireCost * dx) * Math.exp(-0.5 * g.wireCost * dy) + 0.30 * Math.exp(-0.4 * g.wireCost * d)) * sensorBoost;
        }
        probs[pre] = p;
        totalP += p;
      }

      if (totalP <= 0) continue;
      let added = 0;
      let attempts = 0;
      const maxAttempts = overgrowDeg * 5;
      while (added < overgrowDeg && attempts < maxAttempts) {
        attempts++;
        let r = this.rng.next() * totalP;
        let chosen = -1;
        for (let pre = 0; pre < N; pre++) {
          r -= probs[pre];
          if (r <= 0) {
            chosen = pre;
            break;
          }
        }
        if (chosen < 0) chosen = N - 1;
        const u = this.rng.next();
        const initW = (this.type[post] === CELL_EXC)
          ? (g.synBudget / overgrowDeg) * (0.20 + 2.4 * u * u)
          : (g.synBudget / overgrowDeg) * (0.65 + 0.7 * u);
        if (this._addEdge(chosen, post, initW)) {
          added++;
        }
      }
    }

    // 2. Law 16: Bifurcating Corticostriatal Opponent Collaterals (biological D1/D2 direct/indirect pathway)
    // Every sensory or cortical axon projecting to motor pool (m, p) bifurcates to innervate BOTH M+ and M-
    // with matched naive initial weight (0.35 * wUnit) and exact scale-constant S->M (25%) vs H->M (75%) share.
    // => Exact 0.000 random initial differential reflex bias + bidirectional +/- learning + sign-aligned apical feedback!
    const mStart = this.nSensorsUsed;
    const nChannels = 2 * this.nMotors;
    const smFrac = 0.25;
    const initFrac = 0.35;
    const sIdx = new Int32Array(this.nSensorsUsed);

    for (let p = 0; p < this.motorPool; p++) {
      for (let m = 0; m < this.nMotors; m++) {
        const posM = mStart + p * nChannels + m * 2;
        const negM = mStart + p * nChannels + m * 2 + 1;
        if (negM >= mStart + this.nMotorsUsed) continue;

        const nSM = Math.min(this.nSensorsUsed, 10);
        const mDeg = Math.min(N - 1, nSM + this.nHM_target);
        const nHM = Math.max(1, mDeg - nSM);

        for (let s = 0; s < this.nSensorsUsed; s++) sIdx[s] = s;
        for (let s = this.nSensorsUsed - 1; s > 0; s--) {
          const j = Math.floor(this.rng.next() * (s + 1));
          const tmp = sIdx[s]; sIdx[s] = sIdx[j]; sIdx[j] = tmp;
        }
        const w0Base = this.mWUnit * initFrac;
        const w0BaseH = this.mWUnitH * initFrac;
        for (let k = 0; k < nSM; k++) {
          const w0 = w0Base * (0.90 + 0.20 * this.rng.next());
          this._addEdge(sIdx[k], posM, w0);
          this._addEdge(sIdx[k], negM, w0);
        }

        let totalP = 0;
        for (let pre = 0; pre < N; pre++) {
          if (this.type[pre] === CELL_SENSOR || this.type[pre] === CELL_MOTOR) {
            probs[pre] = 0;
            continue;
          }
          const dx = Math.abs(this.posX[pre] - this.posX[posM]) / this.radiusX;
          const ad = this._anisoDist(pre, posM);
          const pr = 0.50 * Math.exp(-0.35 * g.wireCost * Math.abs(this.posX[pre] - this.posX[posM])) + 0.50 * Math.exp(-0.50 * g.wireCost * Math.abs(this.posY[pre] - this.posY[posM]));
          probs[pre] = pr;
          totalP += pr;
        }
        let added = 0;
        let attempts = 0;
        const maxAttempts = nHM * 6;
        while (added < nHM && attempts < maxAttempts && totalP > 0) {
          attempts++;
          let r = this.rng.next() * totalP;
          let chosen = -1;
          for (let pre = 0; pre < N; pre++) {
            r -= probs[pre];
            if (r <= 0) {
              chosen = pre;
              break;
            }
          }
          if (chosen < 0) continue;
          const w0 = w0BaseH * (0.90 + 0.20 * this.rng.next());
          if (this._addEdge(chosen, posM, w0)) {
            this._addEdge(chosen, negM, w0);
            added++;
          }
        }
      }
    }

    this._normalizeIncomingBudgets();
    for (let e = 0; e < this.edgeCount; e++) {
      this.edgeUtil[e] = this.edgeW[e];
    }
  }

  _relaxSpatialLayout(iters) {
    const N = this.nNeurons;
    const fx = new Float32Array(N);
    const fy = new Float32Array(N);
    const minSep = 0.45 / Math.sqrt(Math.max(16, this.nInternal));
    const minSep2 = minSep * minSep;
    const kSpring = 0.018 * Math.min(2.0, this.genome.wireCost);
    const kRepel = 0.025;

    for (let it = 0; it < iters; it++) {
      fx.fill(0);
      fy.fill(0);

      for (let e = 0; e < this.edgeCount; e++) {
        const a = this.edgePre[e];
        const b = this.edgePost[e];
        const dx = this.posX[b] - this.posX[a];
        const dy = this.posY[b] - this.posY[a];
        const wPull = kSpring * Math.min(1.5, this.edgeW[e]);
        fx[a] += dx * wPull;
        fy[a] += dy * wPull;
        fx[b] -= dx * wPull;
        fy[b] -= dy * wPull;
      }

      const stride = N > 256 ? 2 : 1;
      for (let i = 0; i < N; i++) {
        if (this.type[i] === CELL_SENSOR || this.type[i] === CELL_MOTOR) continue;
        for (let j = i + 1; j < N; j += stride) {
          const dx = this.posX[i] - this.posX[j];
          const dy = this.posY[i] - this.posY[j];
          const d2 = dx * dx + dy * dy + 1e-6;
          if (d2 < minSep2) {
            const inv = kRepel * (minSep / Math.sqrt(d2) - 1.0);
            fx[i] += dx * inv;
            fy[i] += dy * inv;
            if (this.type[j] !== CELL_SENSOR && this.type[j] !== CELL_MOTOR) {
              fx[j] -= dx * inv;
              fy[j] -= dy * inv;
            }
          }
        }
      }

      for (let i = 0; i < N; i++) {
        if (this.type[i] === CELL_SENSOR || this.type[i] === CELL_MOTOR) continue;
        this.posX[i] = clamp(this.posX[i] + clamp(fx[i], -0.04, 0.04), 0.14, 0.86);
        this.posY[i] = clamp(this.posY[i] + clamp(fy[i], -0.04, 0.04), 0.04, 0.96);
      }
    }
  }

  _normalizeIncomingBudgets() {
    const N = this.nNeurons;
    const budget = this.genome.synBudget;
    this.inExcSum.fill(0);
    this.inInhSum.fill(0);

    for (let e = 0; e < this.edgeCount; e++) {
      const post = this.edgePost[e];
      if (this.edgeSign[e] > 0) this.inExcSum[post] += this.edgeW[e];
      else this.inInhSum[post] += this.edgeW[e];
    }

    for (let e = 0; e < this.edgeCount; e++) {
      const post = this.edgePost[e];
      if (this.edgeSign[e] > 0) {
        const s = this.inExcSum[post];
        if (this.type[post] === CELL_MOTOR && s > 1e-4) {
          // Law 17: Strictly local Turrigiano opponent-pair multiplicative synaptic scaling (prevents unrewarded tonic DC bias)
          const opp = this.motorPol[post] > 0 ? post + 1 : post - 1;
          const sOpp = (opp >= this.nSensorsUsed && opp < this.nSensorsUsed + this.nMotorsUsed) ? this.inExcSum[opp] : s;
          const tgt = Math.min(budget, Math.max(budget * 0.35, 0.5 * (s + sOpp)));
          const mult = 1.0 + 0.35 * (tgt / s - 1.0);
          this.edgeW[e] *= clamp(mult, 0.5, 1.5);
        } else if (s > budget) {
          this.edgeW[e] *= (budget / s);
        }
      } else {
        const s = this.inInhSum[post];
        const inhBudget = budget * 0.75;
        if (s > inhBudget) this.edgeW[e] *= (inhBudget / s);
      }
    }

    // Heterosynaptic dendritic competition on fast-labile weights: keep total effective drive bounded
    this.inExcSum.fill(0);
    this.inInhSum.fill(0);
    const maxEffW = budget * 1.15;
    for (let e = 0; e < this.edgeCount; e++) {
      const post = this.edgePost[e];
      const wEff = clamp(this.edgeW[e] + this.edgeWFast[e], 0.0, maxEffW);
      if (this.edgeSign[e] > 0) this.inExcSum[post] += wEff;
      else this.inInhSum[post] += wEff;
    }
    const fastCap = budget * 1.25;
    const fastInhCap = budget * 0.90;
    for (let e = 0; e < this.edgeCount; e++) {
      const post = this.edgePost[e];
      if (this.edgeSign[e] > 0) {
        const s = this.inExcSum[post];
        if (s > fastCap && this.edgeWFast[e] > 0) this.edgeWFast[e] *= (fastCap / s);
      } else {
        const s = this.inInhSum[post];
        if (s > fastInhCap && this.edgeWFast[e] > 0) this.edgeWFast[e] *= (fastInhCap / s);
      }
    }
  }

  _homeostasisAndStructure(isDev, doStructure) {
    const N = this.nNeurons;
    const g = this.genome;
    const stepScale = isDev ? 0.65 : 0.45;

    // Gain-dominated subthreshold coincidence-detector homeostasis (bias <= 0.18 < 1 - vDecay = 0.24 -> zero deaf pacemakers)
    const gainK = isDev ? 2.8 : 2.0;
    for (let i = 0; i < N; i++) {
      if (this.type[i] === CELL_SENSOR) continue;
      const cellTarget = g.targetRate;
      const err = cellTarget - this.rateAvg[i];
      this.gain[i] = clamp(this.gain[i] * (1.0 + stepScale * gainK * err), 0.35, 10.0);
      this.bias[i] = clamp(this.bias[i] + 0.22 * stepScale * err, -0.20, 0.23);
    }

    this._normalizeIncomingBudgets();

    // Update slow chronic utility EMA for structural consolidation
    const utilAlpha = isDev ? 0.35 : 0.12;
    for (let e = 0; e < this.edgeCount; e++) {
      this.edgeUtil[e] += utilAlpha * (this.edgeW[e] - this.edgeUtil[e]);
    }

    if (!doStructure) return;

    // Decoupled slow structural pruning with scale-aware degree floor
    const minDeg = Math.max(4, Math.round(this.targetInDeg * 0.72));
    for (let e = this.edgeCount - 1; e >= 0; e--) {
      const pre = this.edgePre[e];
      const post = this.edgePost[e];
      if (this.inDeg[post] <= minDeg) continue;
      if (this.type[post] === CELL_MOTOR) continue; // preserve bifurcating opponent motor collaterals
      const isSensAff = this.type[pre] === CELL_SENSOR;
      const d = this._dist(pre, post);
      const dEff = isSensAff ? 0.25 * d : d;
      const effThr = g.pruneThr * (isSensAff ? 0.35 : 0.70 + 0.35 * g.wireCost * dEff);
      const metric = isDev ? this.edgeW[e] : this.edgeUtil[e];
      if (metric < effThr) {
        this._removeEdgeAt(e);
      }
    }

    if (!isDev) {
      // Law 22: Online local structural H->M collateral turnover at strictly fixed nHM = 12
      const mStart = this.nSensorsUsed;
      const mEnd = mStart + this.nMotorsUsed;
      const w0H = this.mWUnitH * 0.35;
      for (let posM = mStart; posM + 1 < mEnd; posM += 2) {
        const negM = posM + 1;
        let worstPre = -1, worstScore = 1e9, ePosW = -1, eNegW = -1;
        const connH = new Set();
        for (let e = 0; e < this.edgeCount; e++) {
          const post = this.edgePost[e];
          if (post !== posM && post !== negM) continue;
          const pre = this.edgePre[e];
          if (this.type[pre] !== CELL_EXC) continue;
          connH.add(pre);
        }
        for (const pre of connH) {
          let eP = -1, eN = -1;
          for (let e = 0; e < this.edgeCount; e++) {
            if (this.edgePre[e] === pre) {
              if (this.edgePost[e] === posM) eP = e;
              else if (this.edgePost[e] === negM) eN = e;
            }
          }
          if (eP < 0 || eN < 0) continue;
          const sc = Math.abs(this.edgeWFast[eP]) + Math.abs(this.edgeWFast[eN])
            + 0.25 * (this.edgeEligVar[eP] + this.edgeEligVar[eN]) * this.mWUnitH;
          if (sc < worstScore) { worstScore = sc; worstPre = pre; ePosW = eP; eNegW = eN; }
        }
        if (worstPre >= 0 && worstScore < 0.04 * this.mWUnitH) {
          let bestH = -1, bestAct = -1;
          for (let k = 0; k < 8; k++) {
            const c = mEnd + Math.floor(this.rng.next() * Math.max(1, N - mEnd));
            if (c >= N || this.type[c] !== CELL_EXC || connH.has(c)) continue;
            const act = Math.abs(this.fastRate[c] - this.rateAvg[c]) + 0.35 * this.fastRate[c];
            if (act > bestAct) { bestAct = act; bestH = c; }
          }
          if (bestH >= 0) {
            this.edgePre[ePosW] = bestH;
            this.edgePre[eNegW] = bestH;
            this.edgeW[ePosW] = w0H; this.edgeW[eNegW] = w0H;
            this.edgeWFast[ePosW] = 0; this.edgeWFast[eNegW] = 0;
            this.edgeEligFast[ePosW] = 0; this.edgeEligFast[eNegW] = 0;
            this.edgeEligSlow[ePosW] = 0; this.edgeEligSlow[eNegW] = 0;
            this.edgeEligVar[ePosW] = 0.04; this.edgeEligVar[eNegW] = 0.04;
          }
        }
      }
    }
    if (!isDev && g.sproutRate > 0) {
      for (let post = 0; post < N; post++) {
        if (this.type[post] === CELL_SENSOR || this.type[post] === CELL_MOTOR) continue;
        const needMore = this.inDeg[post] < this.targetInDeg || this.rateAvg[post] < g.targetRate * 0.65;
        if (!needMore || this.inDeg[post] >= this.targetInDeg * 2) continue;
        if (this.rng.next() > g.sproutRate) continue;

        let bestPre = -1;
        let bestScore = -1;
        for (let k = 0; k < 4; k++) {
          const cand = Math.floor(this.rng.next() * N);
          if (cand === post) continue;
          const ad = this._anisoDist(cand, post);
          const sc = Math.exp(-g.wireCost * ad);
          if (sc > bestScore) {
            bestScore = sc;
            bestPre = cand;
          }
        }
        if (bestPre >= 0) {
          this._addEdge(bestPre, post, g.pruneThr * 2.0);
        }
      }
    }
  }

  _develop() {
    this._wireInitial();
    this._relaxSpatialLayout(10);
    this._assignColumns();

    this.rateAvg.fill(0);
    const devTicks = 48;
    const waveSensors = new Float32Array(this.nSensors);
    for (let t = 0; t < devTicks; t++) {
      const phase = (t / devTicks) * Math.PI * 2;
      for (let s = 0; s < this.nSensors; s++) {
        const y = (s + 0.5) / this.nSensors;
        const wv = Math.sin(phase * 2.0 + y * Math.PI * 2.0);
        waveSensors[s] = wv > 0.35 ? ((wv - 0.35) / 0.65) * 0.85 : 0.05;
      }
      this._tickInternal(waveSensors, 0, true);
      if ((t + 1) % 6 === 0) {
        this._homeostasisAndStructure(true, t === 41);
      }
    }
    this.rateAvg.fill(this.genome.targetRate);

    for (let i = 0; i < this.nNeurons; i++) {
      this.v[i] = i < this.nSensorsUsed ? this.rng.next() : (0.20 + 0.65 * this.rng.next());
    }
    this.refrac.fill(0);
    this.spike.fill(0);
    this.preTrace.fill(0);
    this.postTrace.fill(0);
    this.nmdaTrace.fill(0);
    this.plateau.fill(0);
    this.ouNoise.fill(0);
    this.motorOu.fill(0);
    this.motorConf.fill(0);
    this.surpriseEma = 0.3;
    this._neRBarSlow = 0; this._neRBarFast = 0; this._neNegShock = 0; this._neVSlow = 0; this._neVFast = 0; this._neSig = 0; this._nePost = 0;
    this._neV2Ema = 0.01;

    this.edgeWFast.fill(0);
    this.edgeEligFast.fill(0);
    this.edgeEligSlow.fill(0);
    this.edgeEligVar.fill(0.04);
    this.totalSpikes.fill(0);
    this.fastRate.fill(this.genome.targetRate);
    this.medRate.fill(this.genome.targetRate);
    this.adapt.fill(0);
    this.ouNorm.fill(0);
    this.motorSig.fill(0);
    this.lifeTicks = 0;
    this.valBase = 0;
    this.prevValence = 0;
    this.rpeVar = 0.01;
    this._vPrevPh = 0; this._vAutoN = 0; this._vAutoD = 0; this._dvVar = 1e-4; this._contG = 0; this._normDv = 0;
    this.rpeRateEma = 0.15;
    this.criticW.fill(0);
    this.criticTrace.fill(0);
    this.criticState.fill(0);
    this.criticBias = 0;
    this.criticBias = 0;
    this.valPrev = 0;
    this.lastV = 0;
    this.lastTdErr = 0;
    this.sensSlow.fill(this.genome.targetRate);
    this.sensDeltaAvg = 0.05;
    this.sensDeltaEma = 0.06;
    this.lastSensDelta = 0;
    this.novEma = 0.06;
    this.extRateEma = 0.05;
    this.motorSmooth.fill(0.5);
    this._extRateFast = 0.25;
    this._wMM.fill(0); this._eMM.fill(0); this._mPrevAct.fill(0); this._mAdaptEma.fill(0); this._mmDrv.fill(0);
    this._sPrevRaw.fill(0); this._sDelta2Ema = 0.01; this._sSurpTick = 0; this._sSurpGate = 0; this._lastSZ = 0;
    this._eTag1.fill(0); this._eTag2.fill(0); this._eTagVar.fill(0.04);
    this._cwJ.fill(0); this._cwPrevS.fill(0); this._cwMEma.fill(0);
    this._cwVSImm.fill(0); this._cwVSDel.fill(0); this._cwT1.fill(0); this._cwT2.fill(0); this._dlRing.fill(0); this._dlHead = 0; this._dlAb.fill(1e-4); this._dlSc.fill(0); this._dlVSDel.fill(0); this._dlZS.fill(0); this._dlVCnt = 0; this._dlLock = 0; this._dlMaxSc = 0; this._cwDrv.fill(0); this._cwFmGateM.fill(0); this._cwGVarM.fill(0.003); this._cwConfM.fill(0); this._cwBuf.sm.fill(0); this._cwBuf.sv.fill(0.05); this._cwBuf.feat.fill(0); this._cwBuf.am.fill(0); this._cwBuf.y.fill(0); this._cwBuf.pvj.fill(0.1); this._cwBuf.pvjb.fill(0.05); this._cwBuf.pj.fill(1); this._cwBuf.pjb.fill(1); this._cwBuf.rbAm.fill(0); this._cwBuf.rbF.fill(0); this._cwBuf.rbY.fill(0); this._cwBuf.rbHead = 0; this._cwBuf.rbLen = 0;
    this._cwT2M.fill(0); this._cwT2V.fill(0.01); this._cwZS.fill(0);
    this._dvSEma.fill(0); this._dvSVar = 0.002; this._dvRpeInt = 0; this._dvConf = 0;
    this._cwPrevA.fill(0); this._cwJB.fill(0);
    this._cwYH = 0; this._cwY2 = 0.01; this._cwH2 = 0.01; this._cwTick = 0; this._cwVCntImm = 0; this._cwVCntDel = 0;
    this._cwRelayBuilt = false; this._cwRelCnt = 0; this._cwMotCnt.fill(0); this._cwMotH.fill(0);
    this._cTag1.fill(0); this._cTag2.fill(0);
    this._vRewS.fill(0); this._gRewS.fill(0); this._vRewCnt = 0;
    this._dendFeat.fill(0);
    if (this._sAdaptEma) this._sAdaptEma.fill(0.22);
    this._hDendDrv.fill(0);
    if (this._hDendW) { this._hDendW.fill(0); this._hDendE.fill(0); this._hDendEV.fill(0); }


    // Symmetrize opponent (M+, M-) gains & biases after dev waves so t=0 differential is exact 0.000
    const mStart = this.nSensorsUsed;
    const nChannels = 2 * this.nMotors;
    for (let p = 0; p < this.motorPool; p++) {
      for (let m = 0; m < this.nMotors; m++) {
        const posM = mStart + p * nChannels + m * 2;
        const negM = mStart + p * nChannels + m * 2 + 1;
        if (negM >= mStart + this.nMotorsUsed) continue;
        const avgG = 0.5 * (this.gain[posM] + this.gain[negM]);
        const avgB = 0.5 * (this.bias[posM] + this.bias[negM]);
        this.gain[posM] = avgG;
        this.gain[negM] = avgG;
        this.bias[posM] = avgB;
        this.bias[negM] = avgB;
      }
    }
  }

  _tickInternal(sensors, valence, isDev) {
    const N = this.nNeurons;
    const E = this.edgeCount;
    const g = this.genome;
    const vDecay = this.vDecay;
    const nmdaDecay = this.nmdaDecay;
    const nmdaFrac = g.nmdaFrac;
    const ampaFrac = 1.0 - nmdaFrac;
    const predDecay = this.predDecay;
    const predAlpha = this.predAlpha;
    const postDecay = this.postDecay;
    const fastDecay = this.fastDecay;
    const fastAlpha = this.fastAlpha;
    const slowDecay = this.slowDecay;
    const slowAlpha = this.slowAlpha;
    const homeoAlpha = isDev ? 0.14 : this.homeoAlpha;
    const ouDecay = this.ouDecay;
    const ouScale = isDev ? this.ouScale * 0.5 : this.ouScale;

    const vIn = Number.isFinite(valence) ? clamp(valence, -1.0, 1.0) : 0;

    // Law 8b/8c/8d: Local Striatal-value + LC-NE motor-confidence & negative-TD-surprise exploration-exploitation taper
    const valExpl = isDev ? 1.0 : clamp(1.0 - 0.15 * this.lastV, 0.75, 1.30);
    const stasisBoost = isDev ? 1.0 : (1.0 + (1.0 + 12.0 * g.intrinsicGain) * Math.exp(-this.sensDeltaEma / 0.025));
    const stasisGain = isDev ? 1.0 : valExpl * stasisBoost;
    const minTaper = 0.25;
    // Update reciprocal motor-pool OU babbling drives (1 per motor axis -> scale-invariant across 0.5x->8x)
    for (let m = 0; m < this.nMotors; m++) {
      let mGain = stasisGain;
      if (!isDev) {
        const confFactor = 1.0 / (1.0 + 5.0 * this.motorConf[m]);
        const surpBoost = clamp(0.60 * this.surpriseEma + 0.6 * this._neSig, 0.0, 1.05);
        const lcGate = clamp(minTaper + (1.0 - minTaper) * clamp(confFactor + surpBoost, 0.0, 1.0), minTaper, 1.35);
        mGain = lcGate * stasisGain;
      }
      const effMotorOuScale = Math.min(0.45, ouScale * mGain) * Math.max(0.10, 1.0 - 0.55 * this._cwFmGateM[m]);
      this.motorOu[m] = ouDecay * this.motorOu[m] + effMotorOuScale * (this.rng.next() * 2.0 - 1.0);
    }

    // Accumulate synaptic currents (fast AMPA + slow NMDA recurrent) & presynaptic predictions
    this.synInput.fill(0);
    this.predInput.fill(0);
    this.dendB0.fill(0);
    this.dendB1.fill(0);

    const maxEffW = g.synBudget * 1.15;
    for (let e = 0; e < E; e++) {
      const pre = this.edgePre[e];
      const post = this.edgePost[e];
      const w = clamp(this.edgeW[e] + this.edgeWFast[e], 0.0, maxEffW);
      const sgn = this.edgeSign[e];

      const pt = this.preTrace[pre];
      const spkDrive = (sgn > 0 && this.type[pre] === CELL_EXC && nmdaFrac > 0)
        ? (ampaFrac * this.spike[pre] + nmdaFrac * this.nmdaTrace[pre])
        : this.spike[pre];
      const epspDrive = 0.65 * spkDrive + 0.35 * pt;
      if (epspDrive > 1e-5) {
        const cur = sgn * w * epspDrive;
        this.synInput[post] += cur;
        if (sgn > 0 && this.type[post] === CELL_EXC) {
          // Law 56a: Local 2-branch dendritic NMDA coincidence (enables arbitrary SxS, SxH, HxH conjunctions)
          const br = (((pre * 2654435761) ^ (post * 2246822519)) >>> 16) & 1;
          if (br === 0) this.dendB0[post] += cur;
          else this.dendB1[post] += cur;
        }
      }
      if (pt > 1e-4) {
        this.predInput[post] += sgn * w * pt;
      }
    }

    let modRateSum = 0;
    let modCount = 0;

    const adaptDecay = this.adaptDecay;
    const adaptAlpha = this.adaptAlpha;
    const ouNormMotorDenom = Math.max(0.015, g.exploreNoise * stasisGain * 0.65);
    const ouNormHiddenDenom = Math.max(0.010, g.exploreNoise * 0.35);

    // Law 19b: Local motor-pool fastRate averages (Ia reciprocal inhibitory interneuron pool & spinal efference copy)
    const mPoolPos = this._scMPos; mPoolPos.fill(0);
    const mPoolNeg = this._scMNeg; mPoolNeg.fill(0);
    const mPoolPosN = this._scMPosN; mPoolPosN.fill(0);
    const mPoolNegN = this._scMNegN; mPoolNegN.fill(0);
    {
      const mS = this.nSensorsUsed, mE = mS + this.nMotorsUsed;
      for (let i = mS; i < mE; i++) {
        const mi = this.motorIdx[i];
        if (this.motorPol[i] > 0) { mPoolPos[mi] += this.fastRate[i]; mPoolPosN[mi]++; }
        else { mPoolNeg[mi] += this.fastRate[i]; mPoolNegN[mi]++; }
      }
      for (let m = 0; m < this.nMotors; m++) {
        mPoolPos[m] = mPoolPosN[m] > 0 ? mPoolPos[m] / mPoolPosN[m] : g.targetRate;
        mPoolNeg[m] = mPoolNegN[m] > 0 ? mPoolNeg[m] / mPoolNegN[m] : g.targetRate;
      }
    }
    if (!isDev) {
      const _spMM = 1.0 - clamp(this._extRateFast / 0.1, 0.0, 1.0);
      const _nM = this.nMotors;
      const _invM = 1.0 / Math.sqrt(Math.max(1, _nM - 1));
      for (let _a = 0; _a < _nM; _a++) {
        let _drv = 0;
        if (_spMM > 1e-4) {
          for (let _b = 0; _b < _nM; _b++) {
            if (_a === _b) continue;
            _drv += this._wMM[_a * _nM + _b] * this._mPrevAct[_b];
          }
          _drv = 0.4 * _spMM * Math.tanh(_drv * _invM);
          _drv -= 0.08 * _spMM * this._mAdaptEma[_a];
        }
        this._mmDrv[_a] = _drv;
      }
    }
    if (!isDev && sensors && sensors.length > 0) {
      let _ds2 = 0;
      for (let _si = 0; _si < this.nSensors; _si++) {
        const _sv = sensors[_si] || 0;
        const _dd = _sv - this._sPrevRaw[_si];
        _ds2 += _dd * _dd;
        this._sPrevRaw[_si] = _sv;
      }
      const _sZ = this._sSurpTick > 2 ? Math.sqrt(_ds2 / (this._sDelta2Ema + 1e-4)) : 0;
      this._lastSZ = _sZ;
      this._sDelta2Ema = 0.96 * this._sDelta2Ema + 0.04 * _ds2;
      this._sSurpTick++;
      this._sSurpGate = clamp((_sZ - 1.8) / 1.0, 0.0, 1.0);
    }
    if (!isDev && this._nDendP > 0) {
      const _nSU = this.nSensorsUsed;
      const _invR = 1.0 / Math.max(0.05, g.targetRate);
      let _pk = 0;
      // Law 113: Strictly local Tonic-D1 Slow Homeostatic Sensory Adaptation (s_i - E[s_i], alpha = 0.004)
      for (let _s = 0; _s < _nSU; _s++) this._sAdaptEma[_s] += 0.004 * (this.fastRate[_s] - this._sAdaptEma[_s]);
      const _sMix = clamp((this.extRateEma - 0.14) / 0.1, 0.0, 1.0);
      const _sBase = (1.0 - _sMix) * 0.22;
      for (let _a = 0; _a < _nSU; _a++) {
        const _xa = clamp((this.fastRate[_a] - (_sBase + _sMix * this._sAdaptEma[_a])) * _invR, -2.5, 2.5);
        for (let _b = _a + 1; _b < _nSU; _b++) {
          const _xb = clamp((this.fastRate[_b] - (_sBase + _sMix * this._sAdaptEma[_b])) * _invR, -2.5, 2.5);
          this._dendFeat[_pk++] = clamp(_xa * _xb, -3.5, 3.5);
        }
      }
      if (!this._hDendBuilt) {
        this._hDendBuilt = true;
        const _nSU2 = this.nSensorsUsed, _nP = this._nDendP, _nM = this.nMotors;
        const _rngH = createRng(this._dendSeed ^ 0x6b2f91c3);
        const _pairs = [], _mots = [], _hidxs = [];
        this._hDendMCnt.fill(0);
        const _sIn = Array.from({ length: this.nNeurons }, () => []);
        for (let _e = 0; _e < this.edgeCount; _e++) {
          const _pre = this.edgePre[_e], _post = this.edgePost[_e];
          if (this.type[_pre] === CELL_SENSOR && this.type[_post] === CELL_EXC) _sIn[_post].push(_pre);
        }
        let _hc = 0;
        for (let _i = 0; _i < this.nNeurons; _i++) {
          if (this.type[_i] !== CELL_EXC) continue;
          const _arr = _sIn[_i];
          if (_arr.length < 2) continue;
          for (let _k = 0; _k < 1; _k++) {
            const _ia = Math.floor(_rngH.next() * _arr.length);
            let _ib = Math.floor(_rngH.next() * (_arr.length - 1));
            if (_ib >= _ia) _ib++;
            const _sa = Math.min(_arr[_ia], _arr[_ib]), _sb = Math.max(_arr[_ia], _arr[_ib]);
            const _pIdx = _sa * _nSU2 - ((_sa * (_sa + 1)) >> 1) + (_sb - _sa - 1);
            for (let _m = 0; _m < _nM; _m++) { _pairs.push(_pIdx); _mots.push(_m); _hidxs.push(_i); this._hDendMCnt[_m]++; }
          }
          _hc++;
        }
        this._hDendCount = _pairs.length;
        this._hDendPair = Int16Array.from(_pairs);
        this._hDendMot = Int8Array.from(_mots);
        this._hDendHIdx = Int16Array.from(_hidxs);
        this._hDendW = new Float32Array(_pairs.length);
        this._hDendE = new Float32Array(_pairs.length);
        this._hDendEV = new Float32Array(_pairs.length);
      }
      if (this._hDendCount > 0) {
        const _nM = this.nMotors, _cnt = this._hDendCount;
        const _hSum = this._scHSum; _hSum.fill(0);
        const _hAct = this._scHAct; _hAct.fill(0);
        const _hW2Sum = this._scHW2; _hW2Sum.fill(0);
        const _d1Dead = clamp((this.extRateEma - 0.14) / 0.1, 0.0, 1.0);
        const _deadM = this._scDeadM || (this._scDeadM = new Float32Array(_nM));
        for (let _m = 0; _m < _nM; _m++) {
          const _immC = Math.max(0, this._cwConfM[_m] - this._cwFmGateM[_m]);
          _deadM[_m] = 0.25 - 0.09 * (Math.max(0, this._hDendMCnt[_m] - 74) / (6 + Math.max(0, this._hDendMCnt[_m] - 74))) * (1.0 - _d1Dead) * 1.0;
        }
        for (let _j = 0; _j < _cnt; _j++) {
          const _m = this._hDendMot[_j];
          let _w = this._hDendW[_j];
          const _aw = Math.abs(_w);
          const _thr = _deadM[_m];
          if (_aw <= _thr) continue;
          const _ew = _aw - _thr;
          _w = (_w > 0 ? 1 : -1) * _ew;
          const _df = this._dendFeat[this._hDendPair[_j]];
          _hSum[_m] += _w * _df;
          _hW2Sum[_m] += _ew * _ew;
          _hAct[_m]++;
        }
        const _d1R = clamp((this.extRateEma - 0.14) / 0.1, 0.0, 1.0);
        let _sumMean = 0; for (let _m = 0; _m < _nM; _m++) _sumMean += _hSum[_m]; _sumMean /= _nM;
        for (let _m = 0; _m < _nM; _m++) {
          const _den = Math.sqrt(300 + 1.8 * _hW2Sum[_m]);
          const _baseDrv = 0.44 * Math.tanh(_hSum[_m] / Math.sqrt(20 + _hAct[_m]));
          const _num = _hSum[_m] - 0.8 * _sumMean;
          const _z = _num / _den;
          const _coopDrv = 1.55 * (_hAct[_m] / (16 + _hAct[_m])) * Math.tanh(_z);
          this._hDendDrv[_m] = (1.0 - _d1R) * _baseDrv + _d1R * _coopDrv;
        }
      }
    }
    if (!isDev && sensors && sensors.length > 0 && this._cwRelayBuilt) {
      const _spCW0 = 1.0 - clamp(this._extRateFast / 0.1, 0.0, 1.0);
      const _nSW0 = this.nSensorsUsed, _nMW0 = this.nMotors;
      if (_spCW0 > 1e-4 && this._cwTick > 0) {
        const _cor0 = this._cwYH / Math.sqrt(this._cwY2 * this._cwH2 + 1e-6);
        const _effDelC0 = (this._dlVCnt >= 2 && this._dlVCnt > this._cwVCntImm && this._dlMaxSc >= 1.5) ? Math.max(this._cwVCntDel, this._dlVCnt) : this._cwVCntDel;
        const _isDel0 = (_effDelC0 > this._cwVCntImm);
        const _delActive0 = _isDel0 ? 1.0 : (1.0 / (1.0 + this._cwVCntImm));
        const _immActive0 = _isDel0 ? 0.0 : 1.0;
        const _vEff0 = this._scVEff; _vEff0.fill(0);
        let _vn0 = 0;
        const _useDL0 = (this._dlVCnt >= 2 && this._dlVCnt > this._cwVCntImm && this._dlMaxSc >= 1.5); const _vDelSrc0 = _useDL0 ? this._dlVSDel : this._cwVSDel;
        for (let _s = 0; _s < _nSW0; _s++) { const _vv = _immActive0 * this._cwVSImm[_s] + _delActive0 * _vDelSrc0[_s]; _vEff0[_s] = _vv; _vn0 += _vv * _vv; }
        const _vRms0 = Math.sqrt(_vn0 / Math.max(1, _nSW0) + 0.005);
        for (let _s = 0; _s < _nSW0; _s++) _vEff0[_s] /= _vRms0;
        const _delOk0 = (this._cwVCntImm > 0 || this._cwVCntDel >= 0) ? 1.0 : 0.0;
        const _totVC0 = _isDel0 ? _effDelC0 : (this._cwVCntImm + (_delActive0 > 0 ? this._cwVCntDel : 0));
        const _vConf0 = _spCW0 * _delOk0 * (_totVC0 / (_totVC0 + (_isDel0 ? 0.8 : 2.5)));
        const _fGate0 = clamp((_cor0 - 0.08) / 0.15, 0.0, 1.0);
        const _fsR = this._cwBuf.invSqrtS;
        for (let _si = 0; _si < _nSW0; _si++) {
          const _sr = clamp(sensors[_si] || 0, 0, 1);
          this._cwBuf.feat[_si] = _fsR * clamp((_sr - 0.75 * this._cwBuf.sm[_si]) / Math.sqrt(this._cwBuf.sv[_si] + 0.05), -2.5, 2.5);
        }
        const _fmBase0 = (_isDel0 ? (_vConf0 * _fGate0) : 0.0);
        const _mSum0 = this._scMSum; _mSum0.fill(0);
        for (let _r = 0; _r < this._cwRelCnt; _r++) {
          const _rs = this._cwRelS[_r], _rm = this._cwRelM[_r];
          let _jVal = this._cwJ[_rs * _nMW0 + _rm];
          const _bOff = _rs * _nSW0 * _nMW0; for (let _si = 0; _si < _nSW0; _si++) _jVal += this._cwJB[_bOff + _si * _nMW0 + _rm] * this._cwBuf.feat[_si];
          _mSum0[_rm] += _vEff0[_rs] * _jVal;
        }
        for (let _m = 0; _m < _nMW0; _m++) {
          const _cntM = this._cwMotCnt[_m], _cntH = this._cwMotH[_m];
          const _meanG = _cntM > 0 ? (_mSum0[_m] / _cntM) * _nSW0 : 0;
          const _scScale = _cntH / (60 + _cntH);
          if (_vConf0 > 0.05 && _fGate0 > 0.05) this._cwGVarM[_m] = 0.96 * this._cwGVarM[_m] + 0.04 * (_meanG * _meanG);
          const _thGEff = Math.min(13.05, 1.85 / Math.sqrt(this._cwGVarM[_m] + 0.001));
          this._cwFmGateM[_m] = _fmBase0 * _scScale; this._cwConfM[_m] = _vConf0 * _fGate0 * _scScale;
          const _tgt = 3 * 1.9 * _scScale * _vConf0 * _fGate0 * Math.tanh(_meanG * _thGEff);
          this._cwDrv[_m] = _tgt;
        }
      } else { this._cwDrv.fill(0); this._cwFmGateM.fill(0); this._cwConfM.fill(0); }
    }
    // Pass 1 (strictly local O(N)): compute pre-competition dendritic drive & local column PV-basket pools
    const nCols = this.nCols;
    this.colDriveSum.fill(0);
    this.colDriveMax.fill(-1e9);
    for (let i = 0; i < N; i++) {
      const t = this.type[i];
      if (t === CELL_SENSOR) continue;
      let ouDrive;
      if (t === CELL_MOTOR) {
        // Pure coherent common motor-pool exploratory drive (zero private jitter -> zero 1/sqrt(P) cancellation across motor pools)
        ouDrive = this.motorPol[i] * this.motorOu[this.motorIdx[i]];
        this.ouNorm[i] = clamp(ouDrive / ouNormMotorDenom, -2.5, 2.5);
      } else {
        // Low private jitter on H neurons so cortical columns encode clean sensory+context conjunctions instead of noise
        const ou = ouDecay * this.ouNoise[i] + 0.16 * ouScale * (this.rng.next() * 2.0 - 1.0);
        this.ouNoise[i] = ou;
        ouDrive = ou;
        this.ouNorm[i] = clamp(ouDrive / ouNormHiddenDenom, -2.5, 2.5);
      }
      const adaptCurr = 0.85 * this.adapt[i];
      const synDrive = 1.15 * Math.tanh((this.synInput[i] * this.gain[i]) / 1.15);
      const ouGain = t === CELL_MOTOR ? 1.05 : 0.40;
      let recipInh = 0;
      if (t === CELL_MOTOR) {
        const mi = this.motorIdx[i];
        const oppRate = this.motorPol[i] > 0 ? mPoolNeg[mi] : mPoolPos[mi];
        recipInh = 0.25 * (oppRate - g.targetRate);
      }
      let nmdaBoost = 0;
      let effSyn = synDrive;
      if (t === CELL_EXC) {
        const b0 = Math.max(0, this.dendB0[i] * this.gain[i]);
        const b1 = Math.max(0, this.dendB1[i] * this.gain[i]);
        const coinc = Math.tanh(3.5 * b0 * b1);
        this.plateau[i] = 0.975 * this.plateau[i] + 0.025 * coinc;
        nmdaBoost = 0.45 * coinc + 0.20 * this.plateau[i];
        effSyn = 0.90 * synDrive;
      }
      const _pGate = (!isDev && t === CELL_MOTOR) ? (this._pRelGate / (1.0 + 2.0 * this.motorConf[this.motorIdx[i]])) : 0;
      const predMotorDrv = (!isDev && t === CELL_MOTOR) ? ((0.3 * _pGate * this.motorPol[i] * this._gModel[this.motorIdx[i]]) + (0.18 * (this._bSRelGate / (1.0 + 2 * this.motorConf[this.motorIdx[i]])) * this.motorPol[i] * this._gBilinS[this.motorIdx[i]]) + (0.25 * (this._bSRelGate / (1.0 + 2.0 * this.motorConf[this.motorIdx[i]])) * this.motorPol[i] * this._gRewS[this.motorIdx[i]])) : 0;
      const mmLat = (!isDev && t === CELL_MOTOR) ? (this.motorPol[i] * this._mmDrv[this.motorIdx[i]] + this.motorPol[i] * this._hDendDrv[this.motorIdx[i]] + this.motorPol[i] * this._cwDrv[this.motorIdx[i]]) : 0;
      const d = effSyn + nmdaBoost + this.bias[i] + ouGain * ouDrive + predMotorDrv + mmLat - adaptCurr - recipInh;
      this.rawDrive[i] = d;
      if (t === CELL_EXC) {
        const c = this.colIdx[i];
        if (c >= 0) {
          if (d > 0) this.colDriveSum[c] += d;
          if (d > this.colDriveMax[c]) this.colDriveMax[c] = d;
        }
      }
    }

    // Pass 2: Update neurons with local PV-basket competitive lateral inhibition inside each cortical column
    const colSpkCount = this._scColSpk; colSpkCount.fill(0);
    const sparseTarget = g.targetRate;
    for (let i = 0; i < N; i++) {
      const t = this.type[i];
      let fired = 0;

      if (t === CELL_SENSOR) {
        const sVal = i < sensors.length && Number.isFinite(sensors[i]) ? clamp(sensors[i], 0, 1) : 0;
        this.v[i] += 0.03 + 0.45 * sVal;
        if (this.v[i] >= 1.0) {
          fired = 1;
          this.v[i] -= 1.0;
          if (this.v[i] > 1.0) this.v[i] = 0.0;
        }
      } else {
        let effDrive = this.rawDrive[i];
        if (t === CELL_EXC) {
          const c = this.colIdx[i];
          const sz = c >= 0 ? this.colSize[c] : 0;
          if (sz >= 2) {
            const colMean = this.colDriveSum[c] / sz;
            // Activity-gated local PV-basket competitive lateral inhibition: scales with actual column firing so quiet columns never starve
            const pvScale = clamp(this.colSpkPool[c] / Math.max(0.03, sparseTarget), 0.10, 1.5);
            const colExcess = Math.max(0, this.colSpkPool[c] - sparseTarget * 0.75);
            const pvInh = 0.28 * pvScale * colMean + 1.35 * colExcess;
            effDrive = (effDrive - pvInh) / (1.0 + 0.15 * pvScale * colMean);
          }
        }

        if (this.refrac[i] > 0) {
          this.refrac[i]--;
          this.v[i] = 0;
        } else {
          const vd = this.cellVDecay[i];
          const driveScale = (1.0 - vd) / (1.0 - 0.76);
          let nv = this.v[i] * vd + effDrive * (0.45 + 0.55 * driveScale);
          if (!Number.isFinite(nv)) {
            this.nanCount++;
            nv = 0;
          }
          nv = clamp(nv, -1.5, 2.5);
          if (nv >= 1.0) {
            fired = 1;
            this.v[i] = 0;
            this.refrac[i] = 1;
          } else {
            this.v[i] = nv;
          }
        }
      }

      this.spike[i] = fired;
      if (t === CELL_EXC && fired) {
        const c = this.colIdx[i];
        if (c >= 0) colSpkCount[c]++;
      }
      // Rate-normalized presynaptic trace in [0, 1] (invariant to predTau!)
      this.preTrace[i] = this.preTrace[i] * this.cellPredDecay[i] + this.cellPredAlpha[i] * fired;
      this.postTrace[i] = this.postTrace[i] * postDecay + (1.0 - postDecay) * fired;
      this.nmdaTrace[i] = this.nmdaTrace[i] * nmdaDecay + (1.0 - nmdaDecay) * fired;
      this.adapt[i] = this.adapt[i] * this.cellAdaptDecay[i] + this.cellAdaptAlpha[i] * fired;
      const _frA = (t === CELL_MOTOR && !isDev) ? (0.16 + 0.58 * this._cwFmGateM[this.motorIdx[i]]) : 0.16;
      this.fastRate[i] = (1.0 - _frA) * this.fastRate[i] + _frA * fired;
      this.medRate[i] = 0.95 * this.medRate[i] + 0.05 * fired;
      this.rateAvg[i] += (fired - this.rateAvg[i]) * homeoAlpha;

      if (!isDev) {
        this.totalSpikes[i] += fired;
      }
      if (t === CELL_MOD) {
        modRateSum += this.rateAvg[i];
        modCount++;
      }
    }
    // Update fast local PV-basket column activity pool
    for (let c = 0; c < nCols; c++) {
      const sz = this.colSize[c];
      if (sz > 0) {
        this.colSpkPool[c] = 0.55 * this.colSpkPool[c] + 0.45 * (colSpkCount[c] / sz);
      }
    }

    // Law 7 & 8: Local Intrinsic Sensory-Novelty + Striatal TD(lambda) Value Critic V(t) -> VTA Dopamine RPE
    const invRate = 1.0 / Math.max(0.04, g.targetRate);
    let normRpe = 0;
    if (!isDev) {
      // Strictly local sensory innovation (collapses to 0 when wall-stuck, rises on novel sensory flow)
      let sensDelta = 0;
      const nSU = this.nSensorsUsed;
      for (let s = 0; s < nSU; s++) {
        const r = this.fastRate[s];
        sensDelta += Math.abs(r - this.sensSlow[s]);
        this.sensSlow[s] += 0.04 * (r - this.sensSlow[s]);
      }
      sensDelta /= Math.max(1, nSU);
      this.sensDeltaAvg += 0.05 * (sensDelta - this.sensDeltaAvg);
      this.sensDeltaEma += 0.08 * (sensDelta - this.sensDeltaEma);
      this.lastSensDelta = sensDelta;

      // Pure external valence + state-dependent Striatal TD(lambda) critic (zero silent-tick anti-learning, zero self-erasure)
      // Law 112: Strictly local Phasic-Derivative Dopamine Adaptation in continuous autocorrelated valence fields
      const _dvPh = vIn - this._vPrevPh;
      this._vAutoN = 0.96 * this._vAutoN + 0.04 * (vIn * this._vPrevPh);
      this._vAutoD = 0.96 * this._vAutoD + 0.04 * (vIn * vIn);
      const _vAuto = clamp(this._vAutoN / (this._vAutoD + 1e-6), 0.0, 1.0);
      if (_dvPh * _dvPh > 1e-10) this._dvVar = 0.96 * this._dvVar + 0.04 * (_dvPh * _dvPh);
      this._normDv = clamp(_dvPh / Math.sqrt(this._dvVar + 0.00002), -2.5, 2.5);
      this._contG = clamp((_vAuto - 0.85) / 0.1, 0.0, 1.0) * clamp((this.extRateEma - 0.14) / 0.1, 0.0, 1.0);
      this._vPrevPh = vIn;
      this.prevValence = vIn;
      this.valBase += (vIn - this.valBase) * 0.015;

      this._extRateFast += 0.03 * ((Math.abs(vIn) > 1e-4 ? 1.0 : 0.0) - this._extRateFast);
      const invSqrtC = this.invSqrtCritic;
      let vSum = 0;
      for (let i = 0; i < N; i++) {
        if (this.type[i] === CELL_MOTOR) continue;
        const refI = this.type[i] === CELL_SENSOR ? 0.22 : this.rateAvg[i];
        const x = clamp((this.fastRate[i] - refI) * invRate, -3.0, 3.0);
        const cs = 0.35 * this.criticState[i] + 0.65 * x;
        this.criticState[i] = cs;
        vSum += this.criticW[i] * cs;
      }
      const vCurr = 2.5 * Math.tanh(invSqrtC * vSum + this.criticBias);
      const tdErr = vIn + this.criticGamma * vCurr - this.valPrev;

      // Scale-invariant Striatal NLMS TD(lambda) critic: accumulating trace, activity-gated decay (no silent-tick erasure)
      let trNorm2 = 0;
      for (let i = 0; i < N; i++) {
        if (this.type[i] === CELL_MOTOR) continue;
        const tr = this.criticTrace[i];
        trNorm2 += tr * tr;
      }
      const effPower = invSqrtC * invSqrtC * trNorm2;
      const cStep = (g.criticLr * 8.0 * invSqrtC * tdErr) / (effPower + 1.0);
      const decayGate = 0.001 * Math.min(1.0, Math.abs(tdErr));
      const trDecay = this.criticGamma * 0.80;
      for (let i = 0; i < N; i++) {
        if (this.type[i] === CELL_MOTOR) continue;
        let wv = this.criticW[i] + cStep * this.criticTrace[i] - decayGate * this.criticW[i];
        if (!Number.isFinite(wv)) {
          this.nanCount++;
          wv = 0;
        }
        this.criticW[i] = clamp(wv, -3.0, 3.0);
        this.criticTrace[i] = clamp(this.criticTrace[i] * trDecay + this.criticState[i], -4.0, 4.0);
      }
      this.criticBias = clamp(this.criticBias + g.criticLr * 0.02 * tdErr - 0.0005 * Math.min(1.0, Math.abs(tdErr)) * this.criticBias, -3.0, 3.0);
      {
        const _spVR = 1.0 - clamp(this._extRateFast / 0.1, 0.0, 1.0);
        if (_spVR > 1e-4 && Math.abs(vIn) > 1e-4) {
          this._vRewCnt++;
          const _vDel = clamp((2.2 - this._lastSZ) / 1.2, 0.0, 1.0);
          const _nSUV = this.nSensorsUsed;
          const _lag1Off = ((this._pHead - 1 + 8) & 7) * _nSUV;
          const _lag2Off = ((this._pHead - 2 + 8) & 7) * _nSUV;
          const _lag3Off = ((this._pHead - 3 + 8) & 7) * _nSUV;
          for (let _s = 0; _s < _nSUV; _s++) {
            const _sCur = clamp((this.fastRate[_s] - 0.22) * invRate, -3.0, 3.0);
            const _eS = ((1.0 - _vDel) * ((_sCur - this._bSRing[_lag1Off + _s])));
            this._vRewS[_s] = clamp(this._vRewS[_s] * 0.98 + 0.3 * vIn * _eS, -3.0, 3.0);
          }
        }
      }
      const _spTagC = 1.0 - clamp(this._extRateFast / 0.1, 0.0, 1.0);
      if (_spTagC > 1e-4) {
        const _cDelG = clamp((2.2 - this._lastSZ) / 1.2, 0.0, 1.0);
        if (Math.abs(vIn) > 1e-4 && _cDelG > 1e-4) {
          let _ctN2 = 0;
          for (let i = 0; i < N; i++) if (this.type[i] !== CELL_MOTOR) _ctN2 += this._cTag2[i] * this._cTag2[i];
          const _ctStep = (0.9 * _cDelG * _spTagC * g.criticLr * 8.0 * invSqrtC * vIn) / (invSqrtC * invSqrtC * _ctN2 + 1.0);
          for (let i = 0; i < N; i++) if (this.type[i] !== CELL_MOTOR) this.criticW[i] = clamp(this.criticW[i] + _ctStep * this._cTag2[i], -3.0, 3.0);
        }
        for (let i = 0; i < N; i++) {
          if (this.type[i] === CELL_MOTOR) continue;
          this._cTag1[i] = 0.95 * this._cTag1[i] + this._sSurpGate * this.criticTrace[i];
          this._cTag2[i] = 0.95 * this._cTag2[i] + 0.0500 * this._cTag1[i];
        }
      }
      this.valPrev = vCurr;
      this.lastV = vCurr;
      this.lastTdErr = tdErr;
      // Local LC-NE negative-TD surprise tracker (triggers fast re-exploration on drift/context flip)
      const negSurp = tdErr < -0.05 ? Math.min(2.0, -tdErr * 3.0) : 0.0;
      this.surpriseEma = 0.94 * this.surpriseEma + 0.06 * negSurp;

      // Adaptive VTA dopamine RPE normalizer with clean variance floor (prevents baseline drift amplification on silent ticks)
      const r2 = tdErr * tdErr;
      if (r2 > 1e-6) {
        this.rpeVar += (r2 - this.rpeVar) * 0.04;
      }
      normRpe = clamp(tdErr / Math.sqrt(this.rpeVar + 0.025), -2.5, 2.5);
      if (this._contG > 1e-4) { const _rm = 0.7 * this._contG; normRpe = clamp((1.0 - _rm) * normRpe + _rm * this._normDv, -2.5, 2.5); }
      this._neRBarSlow = 0.985 * this._neRBarSlow + 0.015 * vIn;
      this._neRBarFast = 0.88 * this._neRBarFast + 0.12 * vIn;
      this._neNegShock = 0.88 * this._neNegShock + 0.12 * Math.max(0, -normRpe);
      this._neVSlow = 0.985 * this._neVSlow + 0.015 * vCurr;
      this._neVFast = 0.88 * this._neVFast + 0.12 * vCurr;
      this._neV2Ema = 0.985 * this._neV2Ema + 0.015 * (vCurr * vCurr);
      const _vRms = Math.sqrt(this._neV2Ema + 1e-4);
      const _neDrop = (this._neVSlow > 0.12 * _vRms) ? Math.max(0, this._neVSlow - this._neVFast) : 0.0;
      const _neRaw = _neDrop / _vRms;
      this._neSig = clamp((_neRaw - 0.4) / 0.45, 0.0, 1.0);
      this._nePost = Math.max((clamp(this._extRateFast / 0.1, 0.0, 1.0) * this._neSig), 0.997 * this._nePost);
      if (this._neSig > 1e-4) {
        const _cKeep = 1.0 - 0.08 * this._neSig;
        for (let _ci = 0; _ci < N; _ci++) if (this.type[_ci] !== CELL_MOTOR) this.criticW[_ci] *= _cKeep;
        const _bKeep = 1.0 - 0.08 * this._neSig;
        for (let _bi = 0; _bi < this._bWms.length; _bi++) this._bWms[_bi] *= _bKeep;
        for (let _bi = 0; _bi < this._bWsms.length; _bi++) this._bWsms[_bi] *= _bKeep;
      }
    }

    // Neuromodulatory gain from Modulator population + normalized VTA dopamine RPE + LC phasic arousal
    const modAct = modCount > 0 ? clamp((modRateSum / modCount) / Math.max(0.02, g.targetRate), 0.5, 1.8) : 1.0;
    // Law 7b: Local D1/D2 dopamine receptor metaplastic adaptation to recent RPE surge rate
    // High sensitivity on sparse rewards (~1.5% duty cycle), smooth desensitization on dense continuous rewards (100% duty cycle)
    const metaGain = isDev ? 1.0 : clamp(1.0 / Math.sqrt(this.rpeRateEma / 0.18 + 0.03), 0.35, 4.0);
    let rpeIntEff = 0.0;
    if (!isDev) {
      this.rpeRateEma += 0.02 * (Math.abs(normRpe) - this.rpeRateEma);
      // Law 40: Local Asymmetric Anti-Stasis Intrinsic VTA RPE (punishes sensory stagnation during external-reward silence)
      const extEvt = Math.abs(vIn) > 1e-4 ? 1.0 : 0.0;
      this.extRateEma += 0.03 * (extEvt - this.extRateEma);
      const sD = this.lastSensDelta;
      const cut = 0.30 * this.novEma;
      if (sD < cut) {
        const rpeInt = -clamp((cut - sD) / (cut + 0.02), 0.0, 1.0);
        const extSilence = 1.0 / (1.0 + 15.0 * this.extRateEma);
        rpeIntEff = 0.10 * extSilence * rpeInt;
      }
      this.novEma += 0.02 * (sD - this.novEma);
    }
    if (!isDev) {
      // Law 86B: Dense 400-tick strictly local motor-efference cortical forward model (W_mh)
      // predicting dH[i] from M[t-3], coupled with local Striatal hidden criticW[i] and R^2 shrinkage
      const nMo = this.nMotors;
      const mStartP = this.nSensorsUsed + this.nMotorsUsed;
      const nH = Math.max(1, N - mStartP);
      const lagSlot = (this._pHead - 3 + 8) & 7;
      if (this._pTick >= 3) {
        const mOff = lagSlot * nMo;
        let mNorm2 = 0;
        for (let m = 0; m < nMo; m++) { const mv = this._pMRing[mOff + m]; mNorm2 += mv * mv; }
        const etaMh = 0.04 / (mNorm2 + 0.5);
        for (let i = mStartP; i < N; i++) {
          const dh = clamp((this.fastRate[i] - this._pHRing[lagSlot * N + i]) * invRate, -2.5, 2.5);
          let hHat = 0;
          const offMh = i * nMo;
          for (let m = 0; m < nMo; m++) hHat += this._pWmh[offMh + m] * this._pMRing[mOff + m];
          const eH = clamp(dh - hHat, -2.0, 2.0);
          this._emaDhHat = 0.995 * this._emaDhHat + 0.005 * (dh * hHat);
          this._emaDh2   = 0.995 * this._emaDh2   + 0.005 * (dh * dh);
          this._emaHhat2 = 0.995 * this._emaHhat2 + 0.005 * (hHat * hHat);
          for (let m = 0; m < nMo; m++) {
            this._pWmh[offMh + m] = clamp(this._pWmh[offMh + m] * 0.998 + etaMh * eH * this._pMRing[mOff + m], -1.5, 1.5);
          }
        }
        const invSqrtH = 1.0 / Math.sqrt(nH);
        for (let m = 0; m < nMo; m++) {
          let gH = 0;
          for (let i = mStartP; i < N; i++) {
            gH += this.criticW[i] * this._pWmh[i * nMo + m];
          }
          this._gModel[m] = 0.5 * this._gModel[m] + 0.5 * Math.tanh(gH * invSqrtH);
        }
        const _corH = this._emaDhHat / Math.sqrt(this._emaDh2 * this._emaHhat2 + 1e-6);
        this._pRelGate = clamp(_corH / 0.08, 0.0, 1.0);
      }
      // Law 89A: Simultaneous strictly local SxM + HxM state-conditioned bilinear forward models
      {
        const _nSU = this.nSensorsUsed;
        const _bLagSlot = (this._pHead - 3 + 8) & 7;
        const _bDec = 0.998;
        if (this._pTick >= 3) {
          const _mOff = _bLagSlot * nMo;
          const _sOff = _bLagSlot * _nSU;
          const _invSqS = 1.0 / Math.sqrt(Math.max(1, _nSU));
          let _mN2 = 0;
          for (let _m = 0; _m < nMo; _m++) { const _v = this._pMRing[_mOff + _m]; _mN2 += _v * _v; }
          // SxM pathway
          let _sN2 = 0;
          for (let _s = 0; _s < _nSU; _s++) { const _v = this._bSRing[_sOff + _s]; _sN2 += _v * _v; }
          const _etaS = 0.06 / (_mN2 * (1.0 + _sN2) + 1.0);
          for (let _so = 0; _so < _nSU; _so++) {
            const _sLagRaw = 0.22 + this._bSRing[_sOff + _so] / invRate;
            const _y = clamp((this.fastRate[_so] - _sLagRaw) * invRate, -2.5, 2.5);
            let _yHat = 0;
            const _offL = _so * nMo;
            for (let _m = 0; _m < nMo; _m++) {
              const _mv = this._pMRing[_mOff + _m];
              _yHat += this._bWms[_offL + _m] * _mv;
              const _baseSM = (_so * _nSU) * nMo + _m;
              for (let _si = 0; _si < _nSU; _si++) _yHat += this._bWsms[_baseSM + _si * nMo] * this._bSRing[_sOff + _si] * _mv;
            }
            const _err = clamp(_y - _yHat, -2.5, 2.5);
            this._bSEmaYH = 0.995 * this._bSEmaYH + 0.005 * (_y * _yHat);
            this._bSEmaY2 = 0.995 * this._bSEmaY2 + 0.005 * (_y * _y);
            this._bSEmaH2 = 0.995 * this._bSEmaH2 + 0.005 * (_yHat * _yHat);
            for (let _m = 0; _m < nMo; _m++) {
              const _mv = this._pMRing[_mOff + _m];
              this._bWms[_offL + _m] = clamp(this._bWms[_offL + _m] * _bDec + _etaS * _err * _mv, -2.0, 2.0);
              const _baseSM = (_so * _nSU) * nMo + _m;
              const _stepM = _etaS * _err * _mv;
              for (let _si = 0; _si < _nSU; _si++) {
                const _idx = _baseSM + _si * nMo;
                this._bWsms[_idx] = clamp(this._bWsms[_idx] * _bDec + _stepM * this._bSRing[_sOff + _si], -2.0, 2.0);
              }
            }
          }
          for (let _m = 0; _m < nMo; _m++) {
            let _gB = 0;
            for (let _so = 0; _so < _nSU; _so++) {
              const _cW = this.criticW[_so];
              let _jS = this._bWms[_so * nMo + _m];
              const _baseSM = (_so * _nSU) * nMo + _m;
              for (let _si = 0; _si < _nSU; _si++) {
                const _scC = clamp((this.fastRate[_si] - 0.22) * invRate, -3.0, 3.0);
                _jS += this._bWsms[_baseSM + _si * nMo] * _scC;
              }
              _gB += _cW * _jS;
            }
            this._gBilinS[_m] = 0.5 * this._gBilinS[_m] + 0.5 * Math.tanh(_gB * _invSqS);
          }
          const _spGRS = 1.0 - clamp(this._extRateFast / 0.1, 0.0, 1.0);
          if (_spGRS > 1e-4 && this._vRewCnt > 0) {
            let _vS2 = 0;
            for (let _so = 0; _so < _nSU; _so++) _vS2 += this._vRewS[_so] * this._vRewS[_so];
            const _vSRms = Math.sqrt(_vS2 / Math.max(1, _nSU) + 1e-4);
            const _vConf = _spGRS * (this._vRewCnt / (this._vRewCnt + 2));
            for (let _m = 0; _m < nMo; _m++) {
              let _gR = 0;
              for (let _so = 0; _so < _nSU; _so++) {
                const _cW = this._vRewS[_so] / _vSRms;
                let _jS = this._bWms[_so * nMo + _m];
                const _baseSM = (_so * _nSU) * nMo + _m;
                for (let _si = 0; _si < _nSU; _si++) {
                  const _scC = clamp((this.fastRate[_si] - 0.22) * invRate, -3.0, 3.0);
                  _jS += this._bWsms[_baseSM + _si * nMo] * _scC;
                }
                _gR += _cW * _jS;
              }
              this._gRewS[_m] = 0.5 * this._gRewS[_m] + 0.5 * _vConf * Math.tanh(_gR * _invSqS);
            }
          } else {
            for (let _m = 0; _m < nMo; _m++) this._gRewS[_m] = 0;
          }
          const _corS = this._bSEmaYH / Math.sqrt(this._bSEmaY2 * this._bSEmaH2 + 1e-6);
          this._bSRelGate = clamp(_corS / 0.06, 0.0, 1.0);
        }
        const _curB = this._pHead & 7;
        for (let _s = 0; _s < _nSU; _s++) this._bSRing[_curB * _nSU + _s] = clamp((this.fastRate[_s] - 0.22) * invRate, -3.0, 3.0);
      }
      const cur = this._pHead & 7;
      for (let m = 0; m < nMo; m++) this._pMRing[cur * nMo + m] = 2.0 * (this.motorSmooth[m] - 0.5);
      for (let i = mStartP; i < N; i++) this._pHRing[cur * N + i] = this.fastRate[i];
      this._pHead = (this._pHead + 1) & 7;
      this._pTick++;
    }
    if (!isDev && sensors && sensors.length > 0) {
      if (!this._cwRelayBuilt) {
        const _nN = this.nNeurons, _nM = this.nMotors;
        const _hS = Array.from({ length: _nN }, () => []);
        const _hM = Array.from({ length: _nN }, () => []);
        for (let _e = 0; _e < this.edgeCount; _e++) {
          const _pre = this.edgePre[_e], _post = this.edgePost[_e];
          if (this.type[_pre] === 0 && (this.type[_post] === 2 || this.type[_post] === 3)) _hS[_post].push(_pre);
          if ((this.type[_pre] === 2 || this.type[_pre] === 3) && this.type[_post] === 1) _hM[_pre].push(this.motorIdx[_post]);
        }
        const _rS = [], _rM = [];
        this._cwMotCnt.fill(0); this._cwMotH.fill(0);
        for (let _h = 0; _h < _nN; _h++) {
          if (_hS[_h].length === 0) continue;
          const _mPick = _hM[_h].length > 0 ? _hM[_h][0] : (_h % _nM);
          this._cwMotH[_mPick]++;
          const _hs = _hS[_h];
          for (let _k = 0; _k < _hs.length; _k++) { _rS.push(_hs[_k]); _rM.push(_mPick); this._cwMotCnt[_mPick]++; }
        }
        this._cwRelS = new Int16Array(_rS);
        this._cwRelM = new Int16Array(_rM);
        this._cwRelCnt = _rS.length;
        this._cwRelayBuilt = true;
      }
      const _spCW = 1.0 - clamp(this._extRateFast / 0.1, 0.0, 1.0);
      const _nSW = this.nSensorsUsed, _nMW = this.nMotors;
      if (this._cwTick > 0) {
        let _ds2 = 0, _maxDrop = 0;
        for (let _s = 0; _s < _nSW; _s++) {
          const _sc = clamp(sensors[_s] || 0, 0, 1);
          const _d = _sc - this._cwPrevS[_s];
          _ds2 += _d * _d;
          const _dr = this._cwPrevS[_s] - _sc;
          if (_dr > _maxDrop) _maxDrop = _dr;
        }
          for (let _s = 0; _s < _nSW; _s++) { const _ps = this._cwPrevS[_s]; if (this._cwTick <= 1) this._cwBuf.sm[_s] = _ps; else { this._cwBuf.sm[_s] = 0.9700 * this._cwBuf.sm[_s] + 0.03 * _ps; const _d = _ps - this._cwBuf.sm[_s]; this._cwBuf.sv[_s] = 0.9700 * this._cwBuf.sv[_s] + 0.03 * (_d * _d); } }
        this._stepCwFm(sensors, _nSW, _nMW, _ds2, _maxDrop);
        const _surpG = (_maxDrop > 0.12 && this._lastSZ > 2.0) ? 1.0 : 0.0;
        for (let _s = 0; _s < _nSW; _s++) {
          const _sc = clamp(sensors[_s] || 0, 0, 1);
          const _dr = Math.max(0, (this._cwPrevS[_s] - _sc) - 0.08);
          this._cwT1[_s] = 0.94 * this._cwT1[_s] + _surpG * _dr;
          this._cwT2[_s] = 0.94 * this._cwT2[_s] + 0.0600 * this._cwT1[_s];
          this._cwT2M[_s] = 0.99 * this._cwT2M[_s] + 0.01 * this._cwT2[_s];
          const _dS = this._cwT2[_s] - this._cwT2M[_s];
          this._cwT2V[_s] = 0.99 * this._cwT2V[_s] + 0.01 * _dS * _dS;
        }
        if (Math.abs(vIn) > 1e-4) {
          if (_maxDrop > 0.05 && this._lastSZ > 1.3) {
            this._cwVCntImm++;
            let _vHat = 0, _phi2 = 0.05;
            for (let _s = 0; _s < _nSW; _s++) {
              const _sc = clamp(sensors[_s] || 0, 0, 1);
              const _d0 = Math.max(0, this._cwPrevS[_s] - _sc - 0.02);
              this._cwZS[_s] = _d0; _vHat += this._cwVSImm[_s] * _d0; _phi2 += _d0 * _d0;
            }
            const _eV = clamp(vIn - _vHat, -2.0, 2.0);
            const _stepV = (0.85 / _phi2) * _eV;
            for (let _s = 0; _s < _nSW; _s++) {
              this._cwVSImm[_s] = clamp(this._cwVSImm[_s] * 0.995 + _stepV * this._cwZS[_s], -3.0, 3.0);
            }
          } else if (this._cwTick > 20) {
            let _predS = 0, _n2S = 0.02, _z2Sum = 0;
            for (let _s = 0; _s < _nSW; _s++) {
              const _z = Math.max(0, this._cwT2[_s] - this._cwT2M[_s]) / Math.sqrt(this._cwT2V[_s] + 0.001);
              this._cwZS[_s] = _z; _predS += this._cwVSDel[_s] * _z; _n2S += _z * _z; _z2Sum += _z * _z;
            }
            if (_z2Sum > 0.03) {
              this._cwVCntDel++;
              const _errS = clamp(vIn - _predS * 0.25, -2.0, 2.0);
              const _etaS = 0.8 / _n2S;
              for (let _s = 0; _s < _nSW; _s++) { this._cwVSDel[_s] = clamp(this._cwVSDel[_s] * 0.995 + _etaS * _errS * this._cwZS[_s], -3.0, 3.0); this._cwT1[_s] *= 0.2000; this._cwT2[_s] *= 0.2000; }
            }
          }
        } else if (this._cwVCntImm > 0 && _maxDrop > 0.08 && this._cwVCntImm >= this._cwVCntDel) {
          let _vHatE = 0, _phi2E = 0.08;
          for (let _s = 0; _s < _nSW; _s++) {
            const _sc = clamp(sensors[_s] || 0, 0, 1);
            const _d0 = Math.max(0, this._cwPrevS[_s] - _sc - 0.02);
            this._cwZS[_s] = _d0; _vHatE += this._cwVSImm[_s] * _d0; _phi2E += _d0 * _d0;
          }
          const _stepE = (-0.04 * clamp(_vHatE, -1.5, 1.5)) / _phi2E;
          for (let _s = 0; _s < _nSW; _s++) this._cwVSImm[_s] = clamp(this._cwVSImm[_s] + _stepE * this._cwZS[_s], -3.0, 3.0);
        } else if (this._cwTick > 20 && this._cwVCntDel > this._cwVCntImm) {
          let _predS = 0, _n2S = 0.02, _z2Sum = 0;
          for (let _s = 0; _s < _nSW; _s++) {
            const _z = Math.max(0, this._cwT2[_s] - this._cwT2M[_s]) / Math.sqrt(this._cwT2V[_s] + 0.001);
            this._cwZS[_s] = _z; _predS += this._cwVSDel[_s] * _z; _n2S += _z * _z; _z2Sum += _z * _z;
          }
          if (_z2Sum > 0.25) {
            const _errS = clamp(-_predS * 0.25, -2.0, 2.0);
            const _etaS = 0.02 / _n2S;
            for (let _s = 0; _s < _nSW; _s++) {
              let _w = this._cwVSDel[_s] + _etaS * _errS * this._cwZS[_s];
              _w *= Math.max(0.5, 1.0 - 0.005 * this._cwZS[_s]);
              this._cwVSDel[_s] = clamp(_w, -3.0, 3.0);
            }
          }
        }
        const _cor = this._cwYH / Math.sqrt(this._cwY2 * this._cwH2 + 1e-6);
        const _delActive = (1.0 / (1.0 + this._cwVCntImm));
        const _vEff = this._scVEff; _vEff.fill(0);
        // Law 132: Parallel Symmetric Synfire Delay-Line Pathway
        {
          const _surpDL = (_maxDrop > 0.1 && this._lastSZ > 1.6) ? 1.0 : 0.0;
          const _dlR = this._dlRing, _dlAb = this._dlAb, _dlSc = this._dlSc, _dlBS = this._dlBinS, _dlW = this._dlW;
          const _hOff = this._dlHead * _nSW;
          for (let _s = 0; _s < _nSW; _s++) {
            const _sc = clamp(sensors[_s] || 0, 0, 1);
            _dlR[_hOff + _s] = _surpDL * Math.max(0, (this._cwPrevS[_s] - _sc) - 0.08);
          }
          this._dlHead = (this._dlHead + 1) % 50;
          for (let _k = 1; _k <= 8; _k++) {
            let _aSum = 0;
            const _dLo = Math.max(1, _k * 5 - 2), _dHi = _k * 5 + 2;
            for (let _d = _dLo; _d <= _dHi; _d++) {
              if (_d > this._cwTick) continue;
              const _idx = ((this._dlHead - 1 - _d + 200) % 50) * _nSW;
              for (let _s = 0; _s < _nSW; _s++) _aSum += _dlR[_idx + _s];
            }
            _dlAb[_k] = 0.99 * _dlAb[_k] + 0.01 * _aSum;
          }
          if (Math.abs(vIn) > 1e-4) {
            if (!(_maxDrop > 0.05 && this._lastSZ > 1.3) && this._cwTick > 20 && this._cwVCntImm <= this._dlVCnt) {
              _dlBS.fill(0);
              let _maxSc = -1e9;
              for (let _k = 1; _k <= 8; _k++) {
                let _aSum = 0;
                const _bOff = _k * _nSW;
                const _dLo = Math.max(1, _k * 5 - 2), _dHi = _k * 5 + 2;
                for (let _d = _dLo; _d <= _dHi; _d++) {
                  if (_d > this._cwTick) continue;
                  const _idx = ((this._dlHead - 1 - _d + 200) % 50) * _nSW;
                  for (let _s = 0; _s < _nSW; _s++) { const _v = _dlR[_idx + _s]; _dlBS[_bOff + _s] += _v; _aSum += _v; }
                }
                const _rel = _aSum / (_dlAb[_k] + 0.0001); _dlSc[_k] = 0.9 * _dlSc[_k] + clamp(_rel - 1.0, -1.5, 3);
                if (_dlSc[_k] > _maxSc) _maxSc = _dlSc[_k];
              }
              this._dlMaxSc = _maxSc;
              let _wSum = 0, _maxW = 0;
              for (let _k = 1; _k <= 8; _k++) { const _ew = Math.exp(clamp(4 * (_dlSc[_k] - _maxSc), -12, 0)); _dlW[_k] = _ew; _wSum += _ew; }
              let _predS = 0, _n2S = 0.02, _z2Sum = 0;
              for (let _s = 0; _s < _nSW; _s++) this._dlZS[_s] = 0;
              for (let _k = 1; _k <= 8; _k++) {
                const _wk = _dlW[_k] / Math.max(1e-6, _wSum);
                if (_wk > _maxW) _maxW = _wk;
                if (_wk < 1e-4) continue;
                const _bOff = _k * _nSW;
                let _kSum = 0; for (let _s = 0; _s < _nSW; _s++) _kSum += _dlBS[_bOff + _s];
                if (_kSum > 1e-4) { const _inv = _wk / (_kSum + 1e-4); for (let _s = 0; _s < _nSW; _s++) this._dlZS[_s] += _inv * _dlBS[_bOff + _s]; }
              }
              this._dlLock = _maxW;
              for (let _s = 0; _s < _nSW; _s++) { const _z = this._dlZS[_s]; _predS += this._dlVSDel[_s] * _z; _n2S += _z * _z; _z2Sum += _z * _z; }
              if (_z2Sum > 0.02) {
                this._dlVCnt++;
                const _errS = clamp(vIn - _predS * 0.4, -2.0, 2.0);
                const _etaS = 1 / _n2S;
                for (let _s = 0; _s < _nSW; _s++) this._dlVSDel[_s] = clamp(this._dlVSDel[_s] * 0.995 + _etaS * _errS * this._dlZS[_s], -3.0, 3.0);
              }
            }
          } else if (this._cwTick > 20 && this._dlVCnt > this._cwVCntImm) {  let _bestK = 1, _maxSc = -1e9;  for (let _k = 1; _k <= 8; _k++) { if (_dlSc[_k] > _maxSc) { _maxSc = _dlSc[_k]; _bestK = _k; } }  let _kSum = 0; for (let _s = 0; _s < _nSW; _s++) this._dlZS[_s] = 0;  const _dLo = Math.max(1, _bestK * 5 - 2), _dHi = _bestK * 5 + 2;  for (let _d = _dLo; _d <= _dHi; _d++) {    if (_d > this._cwTick) continue;    const _idx = ((this._dlHead - 1 - _d + 200) % 50) * _nSW;    for (let _s = 0; _s < _nSW; _s++) { const _v = _dlR[_idx + _s]; this._dlZS[_s] += _v; _kSum += _v; }  }  if (_kSum > 0.05) {    let _predS = 0, _n2S = 0.02; const _inv = 1.0 / (_kSum + 1e-4);    for (let _s = 0; _s < _nSW; _s++) { const _z = this._dlZS[_s] * _inv; this._dlZS[_s] = _z; _predS += this._dlVSDel[_s] * _z; _n2S += _z * _z; }    const _errS = clamp(-_predS * 0.4, -2.0, 2.0);    const _etaS = 0.015 / _n2S;    for (let _s = 0; _s < _nSW; _s++) { let _w = this._dlVSDel[_s] + _etaS * _errS * this._dlZS[_s]; _w *= Math.max(0.5, 1.0 - 0.01 * this._dlZS[_s]); this._dlVSDel[_s] = clamp(_w, -3.0, 3.0); }  }}
        }
        let _vn = 0;
        const _useDL1 = (this._dlVCnt >= 2 && this._dlVCnt > this._cwVCntImm && this._dlMaxSc >= 1.5); const _vDelSrc1 = _useDL1 ? this._dlVSDel : this._cwVSDel;
        for (let _s = 0; _s < _nSW; _s++) { const _vv = this._cwVSImm[_s] + _delActive * _vDelSrc1[_s]; _vEff[_s] = _vv; _vn += _vv * _vv; }
        const _vRms = Math.sqrt(_vn / Math.max(1, _nSW) + 0.005);
        for (let _s = 0; _s < _nSW; _s++) _vEff[_s] /= _vRms;
        const _delOk = (this._cwVCntImm > 0 || this._cwVCntDel >= 0) ? 1.0 : 0.0;
        const _totVC = this._cwVCntImm + (_delActive > 0 ? this._cwVCntDel : 0);
        const _vConf = _spCW * _delOk * (_totVC / (_totVC + 2));
        const _cwScaleDel = (this._cwVCntImm === 0 && _delActive > 0) ? 1 : 1.0;
        this._dvConf = 0;
        const _isJump = (Math.abs(vIn) > 1e-4 || _maxDrop > 0.10 || _ds2 > 0.08);
        let _dvRaw = 0;
        for (let _s = 0; _s < _nSW; _s++) {
          const _sc = clamp(sensors[_s] || 0, 0, 1); const _prevE = this._dvSEma[_s];
          if (_isJump || this._cwTick <= 1) { this._dvSEma[_s] = _sc; }
          else { this._dvSEma[_s] = (1.0 - 0.65) * _prevE + 0.65 * _sc; _dvRaw += _vEff[_s] * (this._dvSEma[_s] - _prevE); }
        }
        if (!_isJump && _dvRaw * _dvRaw > 1e-10) this._dvSVar = 0.96 * this._dvSVar + 0.04 * (_dvRaw * _dvRaw);
        const _dvNorm = _isJump ? 0 : clamp(_dvRaw / Math.sqrt(this._dvSVar + 1e-5), -1.8, 1.8);
        this._dvRpeInt = 0 * this._dvConf * _dvNorm;
      } else {
        this._cwDrv.fill(0);
        this._dvRpeInt = 0;
        this._dvConf = 0;
      }
      for (let _s = 0; _s < _nSW; _s++) this._cwPrevS[_s] = clamp(sensors[_s] || 0, 0, 1);
      for (let _m = 0; _m < _nMW; _m++) { const _aNow = 2.0 * (this.motorSmooth[_m] - 0.5); this._cwPrevA[_m] = _aNow; this._cwMEma[_m] = 0.65 * this._cwMEma[_m] + 0.35 * _aNow; }
      this._cwTick++;
    }
    const normRpeEff = clamp(normRpe + rpeIntEff + this._dvRpeInt, -2.5, 2.5);
    if (!isDev && Math.abs(this._dvRpeInt) > 1e-4) this.rpeRateEma += 0.02 * (Math.abs(this._dvRpeInt) - this.rpeRateEma);
    const metaGainEff = (!isDev && Math.abs(this._dvRpeInt) > 1e-4) ? clamp(1.0 / Math.sqrt(this.rpeRateEma / 0.18 + 0.03), 0.35, 4.0) : metaGain;
    const effValence = normRpeEff * modAct * metaGainEff * (1.0 + 0.6 * this._contG);
    const absExtRpe = Math.abs(normRpe);
    const absRpe = Math.abs(normRpeEff);
    const arousal = (absRpe / (0.25 + absRpe)) * (1.0 + g.arousalGain * absRpe);
    const predLr = isDev ? g.predLr * 0.6 : g.predLr;
    const valLr = isDev ? 0 : g.valLr;
    const inhValGain = g.inhValGain;
    const targetRate = g.targetRate;
    const maxW = g.synBudget * 0.85;
    const wUnit = this.wUnit;
    const mWUnit = this.mWUnit;
    const maxFastPosH = 2.2 * wUnit;
    const maxFastPosM = 2.2 * mWUnit;
    // Law 18: Dopamine/RPE-gated Early-LTP decay & synaptic tagging (preserves sparse-reward memory across silent gaps)
    const wfDecayPower = 0.15 + 0.85 * Math.min(1.0, absExtRpe * 2.0);
    const wFastDecay = Math.pow(this.wFastDecay, wfDecayPower);
    const doVal = valLr > 0 && Math.abs(effValence) > 1e-4;
    // Law 12b & 15b: Local opponent action-perturbation signal (0.30*ouNorm + 0.70*oppDiff) for ->M R-STDP & retrograde apicalFb
    const mS0 = this.nSensorsUsed, mE0 = mS0 + this.nMotorsUsed;
    mPoolPos.fill(0); mPoolNeg.fill(0);
    for (let i = mS0; i < mE0; i++) {
      const mi = this.motorIdx[i];
      if (this.motorPol[i] > 0) mPoolPos[mi] += this.fastRate[i];
      else mPoolNeg[mi] += this.fastRate[i];
    }
    for (let m = 0; m < this.nMotors; m++) {
      if (mPoolPosN[m] > 0) mPoolPos[m] /= mPoolPosN[m];
      if (mPoolNegN[m] > 0) mPoolNeg[m] /= mPoolNegN[m];
    }
    for (let i = mS0; i < mE0; i++) {
      const mi = this.motorIdx[i];
      const pDiff = clamp(this.motorPol[i] * (mPoolPos[mi] - mPoolNeg[mi]) * invRate, -2.5, 2.5);
      this.motorSig[i] = 0.30 * this.ouNorm[i] + 0.70 * pDiff;
    }
    this.apicalFb.fill(0);
    this.apicalCnt.fill(0);
    for (let e = 0; e < E; e++) {
      const post = this.edgePost[e];
      if (this.type[post] === CELL_MOTOR) {
        const pre = this.edgePre[e];
        if (this.type[pre] !== CELL_SENSOR) {
          const wEff = clamp(this.edgeW[e] + this.edgeWFast[e], 0.0, maxEffW);
          this.apicalFb[pre] += this.edgeSign[e] * wEff * this.motorSig[post];
          this.apicalCnt[pre] += wEff;
        }
      }
    }

    if (!isDev) {
      const _spMM = 1.0 - clamp(this._extRateFast / 0.1, 0.0, 1.0);
      const _nM = this.nMotors;
      for (let _a = 0; _a < _nM; _a++) {
        const _actA = 2.0 * (this.motorSmooth[_a] - 0.5);
        this._mAdaptEma[_a] += 0.1 * (_actA - this._mAdaptEma[_a]);
        if (_spMM > 1e-4) {
          const _mPertA = clamp((mPoolPos[_a] - mPoolNeg[_a]) * invRate, -2.5, 2.5);
          for (let _b = 0; _b < _nM; _b++) {
            if (_a === _b) continue;
            const _idx = _a * _nM + _b;
            const _cov = clamp(this._mPrevAct[_b] * _mPertA, -3.0, 3.0);
            this._eMM[_idx] = 0.82 * this._eMM[_idx] + 0.1800 * _cov;
            if (doVal) {
              this._wMM[_idx] = clamp(this._wMM[_idx] * 0.996 + 0.15 * _spMM * effValence * this._eMM[_idx], -2.0, 2.0);
            }
          }
        }
        this._mPrevAct[_a] = _actA;
      }
      if (this._hDendCount > 0) {
        const _nM = this.nMotors, _cnt = this._hDendCount;
        const _mSigH = this._scMSigH; _mSigH.fill(0);
        const _mOuSum = this._scMOuSum; _mOuSum.fill(0);
        const _mOuN = this._scMOuN; _mOuN.fill(0);
        for (let _i = mS0; _i < mE0; _i++) {
          const _mi = this.motorIdx[_i];
          _mOuSum[_mi] += this.motorPol[_i] * this.ouNorm[_i];
          _mOuN[_mi]++;
        }
        for (let _m = 0; _m < _nM; _m++) {
          const _pD = clamp((mPoolPos[_m] - mPoolNeg[_m]) * invRate, -2.5, 2.5);
          const _ouM = _mOuN[_m] > 0 ? (_mOuSum[_m] / _mOuN[_m]) : 0;
          _mSigH[_m] = 0.3 * _ouM + 0.7 * _pD;
        }
        const _rExt = this._extRateFast;
        const _d1Low = clamp(_rExt / 0.18, 0.0, 1.0);
        const _desBase = _d1Low / (1.0 + 5.0 * _rExt);
        const _d1Coop = clamp((this.extRateEma - 0.14) / 0.1, 0.0, 1.0);
        const _desCoop = _d1Coop / (1.0 + 14 * _rExt * _rExt);
        const _effLrH = (1.0 + 1.2 * this._neSig) * ((1.0 - _d1Coop) * (0.08 * _desBase) + 0.13 * _desCoop);
        const _effDecH = (0.996 + (0.0010000000000000009) * _d1Coop);
        for (let _j = 0; _j < _cnt; _j++) {
          const _el = this._hDendE[_j];
          this._hDendEV[_j] = 0.96 * this._hDendEV[_j] + 0.04 * (_el * _el);
          if (doVal) {
            const _nEl = clamp(_el / Math.sqrt(this._hDendEV[_j] + 0.04), -2.5, 2.5);
            this._hDendW[_j] = clamp(this._hDendW[_j] * _effDecH + _effLrH * effValence * _nEl, -2.5, 2.5);
          }
          this._hDendE[_j] = _el * fastDecay + fastAlpha * clamp(this._dendFeat[this._hDendPair[_j]] * _mSigH[this._hDendMot[_j]], -4.0, 4.0);
        }
      }
    }
    // Channel 1 (Vogels iSTDP + Centered Predictive) & Channel 2 (Fast-Labile Early-LTP + Slow Late-LTP 3-Factor R-STDP)
    for (let e = 0; e < E; e++) {
      const pre = this.edgePre[e];
      const post = this.edgePost[e];
      const preTr = this.preTrace[pre];
      const postSpk = this.spike[post];
      const sgn = this.edgeSign[e];

      let w = this.edgeW[e];
      let wf = this.edgeWFast[e] * wFastDecay;
      if (!isDev && this._neSig > 1e-4 && this.type[post] === CELL_MOTOR) {
        const _neS = this._neSig;
        const _uWF = this.type[pre] === CELL_SENSOR ? mWUnit : this.mWUnitH;
        w += (0.1 * _neS) * (_uWF - w);
        wf *= (1.0 - 0.2 * _neS);
      }

      // Channel 1: local unsupervised plasticity (acts on slow consolidated scaffold)
      if (predLr > 0 && preTr > 1e-4) {
        if (sgn < 0) {
          w += predLr * 0.35 * preTr * (postSpk - targetRate);
        } else if (this.type[post] !== CELL_MOTOR) {
          // Law 24: Local Urbanczik-Senn dendritic predictive plasticity (every-tick self-supervised cortex)
          const y = this.fastRate[post];
          const preRefU = this.type[pre] === CELL_SENSOR ? 0.22 : this.rateAvg[pre];
          const preCentU = clamp((preTr - preRefU) * invRate, -2.5, 2.5);
          const pDrive = 1.15 * Math.tanh((this.predInput[post] * this.gain[post]) / 1.15) + this.bias[post];
          const logit = 2.5 * (pDrive - 0.55) + Math.log(targetRate / Math.max(0.02, 1.0 - targetRate));
          const predProb = 1.0 / (1.0 + Math.exp(-clamp(logit, -8, 8)));
          const predErr = postSpk - predProb;
          const dpLr = (isDev ? 15.0 : 12.0) * predLr * wUnit;
          const dwPred = dpLr * (preCentU * predErr - 0.45 * y * (w / Math.max(0.05, wUnit)));
          w += clamp(dwPred, -0.15 * wUnit, 0.15 * wUnit);
        }
      }

      // Channel 2 (Law 12): Unbiased Local Perturbation-Gated 3-Factor R-STDP (Fiete & Seung 2006 / Legenstein et al. 2010)
      // Presynaptic activity preDrive >= 0 gates credit strictly to ACTIVE sparse feature detectors (zero noise from silent H cells),
      // while zero-mean local postsynaptic perturbation ouNorm[post] provides exact unbiased policy-gradient sign alignment!
      const preRef = this.type[pre] === CELL_SENSOR ? 0.22 : this.rateAvg[pre];
      const preDrive = clamp((preTr - preRef) * invRate, -2.5, 2.5);
      let postPerturb;
      if (this.type[post] === CELL_MOTOR) {
        postPerturb = this.motorSig[post];
      } else {
        const apC = this.apicalCnt[post];
        const apSig = apC > 1e-4 ? clamp(this.apicalFb[post] / Math.max(0.05, Math.sqrt(apC * wUnit)), -2.5, 2.5) : 0;
        const rateDev = clamp((this.fastRate[post] - this.rateAvg[post]) * invRate, -2.0, 2.0);
        postPerturb = apC > 1e-4
          ? (0.75 * apSig + 0.25 * rateDev)
          : (0.65 * this.ouNorm[post] + 0.35 * rateDev);
      }
      // Law 26: Local NMDA dendritic plateau-coupled slow eligibility (bridges 20-60 tick working-memory delays on H->M & H->H)
      const preSlow = (this.type[pre] === CELL_EXC && (this.type[post] === CELL_MOTOR || this.type[post] === CELL_EXC))
        ? clamp(preDrive + this.plateau[pre], -3.0, 3.0)
        : preDrive;
      const covFast = clamp(preDrive * postPerturb, -4.0, 4.0);
      const covSlow = clamp(preSlow * postPerturb, -4.0, 4.0);

      const slowScale = Math.sqrt(Math.max(1.0, fastAlpha / Math.max(1e-5, slowAlpha)));
      const rawElig = 0.85 * this.edgeEligFast[e] + 0.15 * this.edgeEligSlow[e] * slowScale;
      if (!isDev) {
        this.edgeEligVar[e] = 0.96 * this.edgeEligVar[e] + 0.04 * (rawElig * rawElig);
      }

      if (doVal) {
        // Law 14: Strictly local per-synapse CaMKII eligibility RMS metaplasticity (equalizes sparse cue vs dense tonic SNR)
        const elig = clamp(rawElig / Math.sqrt(this.edgeEligVar[e] + 0.04), -2.5, 2.5);
        const dir = sgn > 0 ? 1.0 : -inhValGain;
        const uW = this.type[post] === CELL_MOTOR ? (this.type[pre] === CELL_SENSOR ? mWUnit : this.mWUnitH) : wUnit;
        const _neLrM = (this.type[post] === CELL_MOTOR) ? (1.0 + 1.2 * this._neSig) : 1.0;
        const rawStep = dir * valLr * _neLrM * uW * effValence * elig;
        const maxTickStep = 1.60 * uW;
        const baseStep = clamp(rawStep, -maxTickStep, maxTickStep);
        wf += clamp(baseStep * arousal, -2.00 * uW, 2.00 * uW);
        w  += 0.45 * baseStep;
      }

      const _spTag = isDev ? 0 : (1.0 - clamp(this._extRateFast / 0.1, 0.0, 1.0));
      if (_spTag > 1e-4 && (this.type[post] === CELL_MOTOR)) {
        const _tagVal = this._eTag2[e];
        this._eTagVar[e] = 0.98 * this._eTagVar[e] + 0.02 * (_tagVal * _tagVal);
        const _eDelG = clamp((2.2 - this._lastSZ) / 1.2, 0.0, 1.0);
        if (valLr > 0 && Math.abs(vIn) > 1e-4 && _eDelG > 1e-4) {
          const _tElig = clamp(_tagVal / Math.sqrt(this._eTagVar[e] + 0.01), -2.5, 2.5);
          const _tDir = sgn > 0 ? 1.0 : -inhValGain;
          const _tUW = this.type[post] === CELL_MOTOR ? (this.type[pre] === CELL_SENSOR ? mWUnit : this.mWUnitH) : wUnit;
          const _tStep = clamp(_tDir * valLr * 1.8 * _eDelG * _spTag * _tUW * (vIn * modAct * metaGain) * _tElig, -2.2 * _tUW, 2.2 * _tUW);
          wf += clamp(_tStep * arousal, -2.00 * _tUW, 2.00 * _tUW);
          w  += 0.45 * _tStep;
        }
      }
      if (!isDev && this.type[post] === CELL_MOTOR) {
        const _fmH = this._cwFmGateM[this.motorIdx[post]];
        if (_fmH > 0.03) {
          const _hUW = this.type[pre] === CELL_SENSOR ? mWUnit : this.mWUnitH;
          const _hDir = sgn > 0 ? 1.0 : -inhValGain;
          const _hStep = clamp(_hDir * 0.03 * _fmH * _hUW * (preDrive * this.motorSig[post] - 0.05 * (w / Math.max(0.05, _hUW))), -0.25 * _hUW, 0.25 * _hUW);
          w += _hStep;
        }
      }
      this.edgeEligFast[e] = this.edgeEligFast[e] * fastDecay + fastAlpha * covFast;
      if (_spTag > 1e-4 && (this.type[post] === CELL_MOTOR)) {
        this._eTag1[e] = 0.95 * this._eTag1[e] + this._sSurpGate * this.edgeEligFast[e];
        this._eTag2[e] = 0.95 * this._eTag2[e] + 0.0500 * this._eTag1[e];
      }

      this.edgeEligSlow[e] = this.edgeEligSlow[e] * slowDecay + slowAlpha * covSlow;

      // Early-LTP -> Late-LTP synaptic tagging & consolidation
      if (!isDev && Math.abs(wf) > 1e-5) {
        w += 0.015 * wfDecayPower * wf;
      }

      if (!Number.isFinite(w) || !Number.isFinite(wf)) {
        this.nanCount++;
        w = g.pruneThr;
        wf = 0;
      }
      this.edgeW[e] = clamp(w, 0.0, maxW);
      const mfp = this.type[post] === CELL_MOTOR ? maxFastPosM : maxFastPosH;
      this.edgeWFast[e] = clamp(wf, -mfp, mfp);
    }

    if (!isDev) {
      this.lifeTicks++;
      if (this.lifeTicks % 10 === 0) {
        this._homeostasisAndStructure(false, this.lifeTicks % 50 === 0);
      }

      // Push-pull Agonist (M+) vs Antagonist (M-) opponent motor readout
      const mStart = this.nSensorsUsed;
      const nChannels = 2 * this.nMotors;
      const scaleRate = Math.max(0.03, targetRate);

      for (let m = 0; m < this.nMotors; m++) {
        // Track local opponent synaptic drive confidence |syn(M+) - syn(M-)| for LC-NE exploration taper
        let sp = 0, sn = 0, cp = 0, cn = 0;
        const mEndC = mStart + this.nMotorsUsed;
        for (let i = mStart; i < mEndC; i++) {
          if (this.motorIdx[i] === m) {
            if (this.motorPol[i] > 0) { sp += this.synInput[i]; cp++; }
            else { sn += this.synInput[i]; cn++; }
          }
        }
        const synDiff = Math.abs((cp > 0 ? sp / cp : 0) - (cn > 0 ? sn / cn : 0));
        this.motorConf[m] = 0.96 * this.motorConf[m] + 0.04 * synDiff;
        let posSum = 0, posCnt = 0;
        let negSum = 0, negCnt = 0;
        const posChan = m * 2;
        const negChan = m * 2 + 1;

        let posRate, negRate;
        if (this.motorPool > 1) {
          let wSum = 0;
          for (let i = posChan; i + 1 < this.nMotorsUsed; i += nChannels) {
            const pNi = mStart + i;
            const nNi = mStart + i + 1;
            const pR = this.fastRate[pNi] - 0.78 * (this.rateAvg[pNi] - targetRate);
            const nR = this.fastRate[nNi] - 0.78 * (this.rateAvg[nNi] - targetRate);
            // Law 31: Sharper opponent-pair confidence readout (confBase=0.15) reduces unconfident-pair dilution at 4x/8x
            const confW = Math.max(0.008, 0.15 * (1.0 - 0.95 * this._nePost)) + Math.abs(this.synInput[pNi] - this.synInput[nNi]);
            posSum += confW * pR;
            negSum += confW * nR;
            wSum += confW;
          }
          posRate = wSum > 1e-6 ? posSum / wSum : targetRate;
          negRate = wSum > 1e-6 ? negSum / wSum : targetRate;
        } else {
          for (let i = posChan; i < this.nMotorsUsed; i += nChannels) {
            const ni = mStart + i;
            posSum += this.fastRate[ni] - 0.78 * (this.rateAvg[ni] - targetRate);
            posCnt++;
          }
          for (let i = negChan; i < this.nMotorsUsed; i += nChannels) {
            const ni = mStart + i;
            negSum += this.fastRate[ni] - 0.78 * (this.rateAvg[ni] - targetRate);
            negCnt++;
          }
          posRate = posCnt > 0 ? posSum / posCnt : targetRate;
          negRate = negCnt > 0 ? negSum / negCnt : targetRate;
        }
        const diff = (posRate - negRate) / scaleRate;
        const popAct = 0.5 + 0.5 * Math.tanh(1.15 * diff);
        const _msA = (!isDev) ? (0.55 + 0.41 * this._cwFmGateM[m]) : 0.55;
        this.motorSmooth[m] = (1.0 - _msA) * this.motorSmooth[m] + _msA * popAct;
      }
    }
  }

  step(sensors, valence) {
    this._tickInternal(sensors || [], valence || 0, false);
    const out = new Array(this.nMotors);
    for (let m = 0; m < this.nMotors; m++) {
      out[m] = this.motorSmooth[m];
    }
    return out;
  }

  _stepCwFm(sensors, _nSW, _nMW, _ds2, _maxDrop) {
    if (_ds2 <= 0.08 && _maxDrop <= 0.10) {
      const _fsU = this._cwBuf.invSqrtS;
      const _fArr = this._cwBuf.feat;
      const _prevS = this._cwPrevS;
      const _cwSM = this._cwBuf.sm;
      const _cwSV = this._cwBuf.sv;
      for (let _si = 0; _si < _nSW; _si++) {
        _fArr[_si] = _fsU * clamp((_prevS[_si] - 0.75 * _cwSM[_si]) / Math.sqrt(_cwSV[_si] + 0.05), -2.5, 2.5);
      }
      const _amArr = this._cwBuf.am;
      const _mSm = this.motorSmooth;
      const _prevA = this._cwPrevA;
      for (let _m = 0; _m < _nMW; _m++) _amArr[_m] = (0.75 * (2.0 * (_mSm[_m] - 0.5)) + 0.2500 * _prevA[_m]);
      const _yArr = this._cwBuf.y;
      for (let _s = 0; _s < _nSW; _s++) _yArr[_s] = clamp(sensors[_s] || 0, 0, 1) - _prevS[_s];

      const _cwPVJ = this._cwBuf.pvj, _cwPVJB = this._cwBuf.pvjb;
      const _cwPJ = this._cwBuf.pj, _cwPJB = this._cwBuf.pjb;
      const _xArr = this._cwBuf.x;
      let _rSum = 0;
      for (let _m = 0; _m < _nMW; _m++) {
        const _am = _amArr[_m];
        const _vj = 0.9800 * _cwPVJ[_m] + 0.02 * (_am * _am);
        _cwPVJ[_m] = _vj;
        const _rj = 1.0 / Math.sqrt(_vj + 0.005);
        _cwPJ[_m] = _rj; _rSum += _rj;
        for (let _si = 0; _si < _nSW; _si++) {
          const _pi = _si * _nMW + _m;
          const _x = _fArr[_si] * _am;
          _xArr[_pi] = _x;
          const _vb = 0.9800 * _cwPVJB[_pi] + 0.02 * (_x * _x);
          _cwPVJB[_pi] = _vb;
          const _rb = 1.0 / Math.sqrt(_vb + 0.005);
          _cwPJB[_pi] = _rb; _rSum += _rb;
        }
      }
      const _invMeanR = (_nMW * (1 + _nSW)) / Math.max(1e-6, _rSum);
      let _pNorm = 0;
      for (let _m = 0; _m < _nMW; _m++) {
        const _am = _amArr[_m];
        const _pj = _cwPJ[_m] * _invMeanR;
        _cwPJ[_m] = _pj; _pNorm += _pj * (_am * _am);
        for (let _si = 0; _si < _nSW; _si++) {
          const _pi = _si * _nMW + _m;
          const _x = _xArr[_pi];
          const _pb = _cwPJB[_pi] * _invMeanR;
          _cwPJB[_pi] = _pb; _pNorm += _pb * (_x * _x);
        }
      }
      const _eta = 0.48 / (_pNorm + 0.015);
      const _hasPrevI = (this._cwBuf.rbLen >= 1);
      const _slotI = _hasPrevI ? ((this._cwBuf.rbHead - 1 + this._cwBuf.rbCap) % this._cwBuf.rbCap) : 0;
      const _a1 = _slotI * _nMW, _f1 = _slotI * _nSW, _y1 = _slotI * _nSW;
      const _rbAm = this._cwBuf.rbAm, _rbF = this._cwBuf.rbF, _rbY = this._cwBuf.rbY;
      const _damArr = this._cwBuf.dam, _dxArr = this._cwBuf.dx;
      let _dNorm = 0;
      if (_hasPrevI) {
        for (let _m = 0; _m < _nMW; _m++) {
          const _rAm = _rbAm[_a1 + _m];
          const _dam = _amArr[_m] - 0.85 * _rAm;
          _damArr[_m] = _dam;
          _dNorm += _cwPJ[_m] * _dam * _dam;
          const _rAm85 = 0.85 * _rAm;
          for (let _si = 0; _si < _nSW; _si++) {
            const _pi = _si * _nMW + _m;
            const _dx = _xArr[_pi] - _rAm85 * _rbF[_f1 + _si];
            _dxArr[_pi] = _dx;
            _dNorm += _cwPJB[_pi] * _dx * _dx;
          }
        }
      }
      const _etaIn = 0.42 / (_dNorm + 0.015);
      const _cwJ = this._cwJ, _cwJB = this._cwJB;
      const _nSM = _nSW * _nMW;
      for (let _s = 0; _s < _nSW; _s++) {
        const _y0 = _yArr[_s];
        const _jOff = _s * _nMW;
        const _bOff = _s * _nSM;
        let _yh0 = 0;
        for (let _m = 0; _m < _nMW; _m++) _yh0 += _cwJ[_jOff + _m] * _amArr[_m];
        for (let _pi = 0; _pi < _nSM; _pi++) _yh0 += _cwJB[_bOff + _pi] * _xArr[_pi];
        this._cwYH = 0.98 * this._cwYH + 0.02 * (_y0 * _yh0);
        this._cwY2 = 0.98 * this._cwY2 + 0.02 * (_y0 * _y0);
        this._cwH2 = 0.98 * this._cwH2 + 0.02 * (_yh0 * _yh0);
        const _e0 = clamp(_y0 - _yh0, -1.5, 1.5);
        const _etaE0 = _eta * _e0;
        for (let _m = 0; _m < _nMW; _m++) {
          const _jIdx = _jOff + _m;
          let _nv = _cwJ[_jIdx] * 0.9998 + _etaE0 * _cwPJ[_m] * _amArr[_m]; _cwJ[_jIdx] = _nv < -4.0 ? -4.0 : (_nv > 4.0 ? 4.0 : _nv);
        }
        for (let _pi = 0; _pi < _nSM; _pi++) {
          const _idx = _bOff + _pi;
          let _nv = _cwJB[_idx] * 0.9998 + _etaE0 * _cwPJB[_pi] * _xArr[_pi]; _cwJB[_idx] = _nv < -4.0 ? -4.0 : (_nv > 4.0 ? 4.0 : _nv);
        }
        if (_hasPrevI) {
          const _dy = _y0 - 0.85 * _rbY[_y1 + _s];
          let _dyh = 0;
          for (let _m = 0; _m < _nMW; _m++) _dyh += _cwJ[_jOff + _m] * _damArr[_m];
          for (let _pi = 0; _pi < _nSM; _pi++) _dyh += _cwJB[_bOff + _pi] * _dxArr[_pi];
          const _de = clamp(_dy - _dyh, -1.5, 1.5);
          const _etaDe = _etaIn * _de;
          for (let _m = 0; _m < _nMW; _m++) {
            const _jIdx = _jOff + _m;
            let _nv = _cwJ[_jIdx] + _etaDe * _cwPJ[_m] * _damArr[_m]; _cwJ[_jIdx] = _nv < -4.0 ? -4.0 : (_nv > 4.0 ? 4.0 : _nv);
          }
          for (let _pi = 0; _pi < _nSM; _pi++) {
            const _idx = _bOff + _pi;
            let _nv = _cwJB[_idx] + _etaDe * _cwPJB[_pi] * _dxArr[_pi]; _cwJB[_idx] = _nv < -4.0 ? -4.0 : (_nv > 4.0 ? 4.0 : _nv);
          }
        }
      }
      {
        const _h = this._cwBuf.rbHead;
        const _aH = _h * _nMW, _fH = _h * _nSW, _yH = _h * _nSW;
        for (let _m = 0; _m < _nMW; _m++) _rbAm[_aH + _m] = _amArr[_m];
        for (let _si = 0; _si < _nSW; _si++) { _rbF[_fH + _si] = _fArr[_si]; _rbY[_yH + _si] = _yArr[_si]; }
        this._cwBuf.rbHead = (_h + 1) % this._cwBuf.rbCap;
        if (this._cwBuf.rbLen < this._cwBuf.rbCap) this._cwBuf.rbLen++;
      }
    }
  }
  metrics() {
    const N = this.nNeurons;
    const ticks = Math.max(1, this.lifeTicks);
    let sumRate = 0;
    let count = 0;
    const rates = [];

    for (let i = 0; i < N; i++) {
      if (this.type[i] === CELL_SENSOR) continue;
      const r = this.totalSpikes[i] / ticks;
      rates.push(r);
      sumRate += r;
      count++;
    }
    const meanRate = count > 0 ? sumRate / count : 0;
    let varSum = 0;
    for (let i = 0; i < rates.length; i++) {
      const d = rates[i] - meanRate;
      varSum += d * d;
    }
    const stdRate = count > 0 ? Math.sqrt(varSum / count) : 0;

    let wireSum = 0;
    let inhRelayPaths = 0;
    const adj = new Array(N);
    for (let i = 0; i < N; i++) adj[i] = new Set();

    for (let e = 0; e < this.edgeCount; e++) {
      const u = this.edgePre[e];
      const v = this.edgePost[e];
      wireSum += this._dist(u, v);
      adj[u].add(v);
      adj[v].add(u);
      if (this.type[u] === CELL_INH && this.type[v] === CELL_INH) {
        inhRelayPaths++;
      }
    }
    const meanWireLen = this.edgeCount > 0 ? wireSum / this.edgeCount : 0;

    let clustSum = 0;
    let clustNodes = 0;
    const step = N > 256 ? 2 : 1;
    for (let i = 0; i < N; i += step) {
      const nb = Array.from(adj[i]);
      const k = nb.length;
      if (k < 2) continue;
      let links = 0;
      const limit = Math.min(k, 24);
      let pairs = 0;
      for (let a = 0; a < limit; a++) {
        const na = nb[a];
        const setA = adj[na];
        for (let b = a + 1; b < limit; b++) {
          pairs++;
          if (setA.has(nb[b])) links++;
        }
      }
      if (pairs > 0) {
        clustSum += links / pairs;
        clustNodes++;
      }
    }
    const clustering = clustNodes > 0 ? clustSum / clustNodes : 0;

    return {
      meanRate,
      stdRate,
      nanCount: this.nanCount,
      meanWireLen,
      clustering,
      activeEdges: this.edgeCount,
      inhRelayPaths
    };
  }
}

module.exports = {
  Tissue,
  CELL_SENSOR,
  CELL_MOTOR,
  CELL_EXC,
  CELL_INH,
  CELL_MOD
};
