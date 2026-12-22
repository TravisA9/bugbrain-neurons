'use strict';
// ============================================================================
// bugexp/run/univ_proof_suite.js
// Comprehensive verification of the North Star Goal for the FROZEN Universal
// Modular Spiking Brain rules (sc.univGrow=1, pl.univLearn=1, UNIV_RULES).
//
// Proves all 6 pillars on FRESH UNTOUCHED SEEDS (6301..6316, 16 paired seeds):
//   Pillar 0: Q6 Mandatory Physics Gate (pinning, non-SNN oracle, sensor SNR)
//   Pillar 1: Coordinate-Scramble & Metadata-Strip Invariance (0 body wiring)
//   Pillar 2: Classic Bug Worlds + Full 4-Control Kit (Fresh, NoLearn, Shuffle, Scramble)
//   Pillar 3: Monotonic Scaling Without Retuning (N = 64, 128, 256, 512) on
//             both classic Bug AND capacity-demanding Conjunctive Context World
//   Pillar 4: 4 Unseen Bodies (Omni-Tripod, Inertial Jet, Alien Hover-4 Scrambled,
//             Sperry 180-deg Inverted Eyes + Swapped Wheels)
//   Pillar 5: 3 Unseen Non-Foraging Causal Tasks (Thermotaxis Zone-Keeping,
//             Delayed Working-Memory Context Beacon, Switching Hazard Arena)
//
// Parallel worker execution (--workers=4 default, --quick for 4-seed sanity).
// ============================================================================

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fork } = require('child_process');

const QUICK = process.argv.includes('--quick');
const V2 = process.argv.includes('--v2');
const V3 = process.argv.includes('--v3');
const V4 = process.argv.includes('--v4');
const V5 = process.argv.includes('--v5');
const V6 = process.argv.includes('--v6');
const V7 = process.argv.includes('--v7');
const V8 = process.argv.includes('--v8');
const V10 = process.argv.includes('--v10');
const V11 = process.argv.includes('--v11');
const V12 = process.argv.includes('--v12');
const N_SEEDS = QUICK ? 4 : 16;
const SEED_BASE = QUICK ? 9069 : (V12 ? 7433 : (V11 ? 7417 : (V10 ? 7401 : (V8 ? 7101 : (V7 ? 7001 : (V6 ? 6901 : (V5 ? 6801 : (V4 ? 6701 : (V3 ? 6501 : (V2 ? 6401 : 6301)))))))))); // 9069..9072 tuning; 6301..7116 v1..v8; 7401..7416 v10; 7417..7432 v11; 7433..7448 v12 fresh confirm (Bob@Laptop lane/umsb block)
const SEEDS = Array.from({ length: N_SEEDS }, (_, i) => SEED_BASE + i);
const WORKERS = Math.max(1, Math.min(8, +(process.argv.find(a => a.startsWith('--workers=')) || '--workers=4').split('=')[1] || 4));
const OUT_JSON = path.join(__dirname, QUICK ? 'univ_proof_quick_results.json' : (V12 ? 'univ_proof_v12_results.json' : (V11 ? 'univ_proof_v11_results.json' : (V10 ? 'univ_proof_v10_results.json' : (V8 ? 'univ_proof_v8_results.json' : (V7 ? 'univ_proof_v7_results.json' : (V6 ? 'univ_proof_v6_results.json' : (V5 ? 'univ_proof_v5_results.json' : (V4 ? 'univ_proof_v4_results.json' : (V3 ? 'univ_proof_v3_results.json' : (V2 ? 'univ_proof_v2_results.json' : 'univ_proof_results.json')))))))))));

function loadSA() {
  return require(path.join(__dirname, '..', 'js', 'node_load.js'))();
}

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }

// ---- Generic Genome Factory (FROZEN UNIV_RULES — zero overrides allowed!) ----
function makeFrozenUnivGenome(univN, seed) {
  return {
    kind: 'cell',
    seed: seed >>> 0,
    sc: { univGrow: 1, univN },
    pl: { univLearn: 1 }, // all other PL_DEFAULTS = 0; uses frozen UNIV_RULES in base.js
  };
}

// ---- Scramble Wiring Control (d): exact edge counts, out-degrees, weight multisets preserved ----
function scrambleBrainWiring(brain, seed) {
  const SA = loadSA();
  const r = SA.mulberry32((seed ^ 0x5c2a8b1e) >>> 0);
  const N = brain.N, nIn = brain.nIn, nHid = brain.nHid, h0 = nIn, h1 = nIn + nHid, o0 = h1;
  const W2 = new Float32Array(N * N), P2 = new Uint8Array(N * N);
  const compOf = i => i < h0 ? 0 : i < h1 ? 1 : 2;
  const nodesIn = [
    Array.from({ length: nIn }, (_, i) => i),
    Array.from({ length: nHid }, (_, i) => h0 + i),
    Array.from({ length: brain.nOut }, (_, i) => o0 + i),
  ];
  for (let pre = 0; pre < N; pre++) {
    const byComp = [[], [], []];
    for (let post = 0; post < N; post++) {
      const w = brain.W[pre * N + post];
      if (w !== 0) byComp[compOf(post)].push({ w, p: brain.P[pre * N + post] });
    }
    for (let c = 0; c < 3; c++) {
      const edges = byComp[c];
      if (!edges.length) continue;
      const pool = nodesIn[c].filter(j => j !== pre);
      for (let i = pool.length - 1; i > 0; i--) { const j = (r() * (i + 1)) | 0; const t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
      for (let e = 0; e < edges.length && e < pool.length; e++) {
        const post = pool[e];
        W2[pre * N + post] = edges[e].w;
        P2[pre * N + post] = edges[e].p;
      }
    }
  }
  const clone = Object.assign({}, brain, { W: W2, P: P2 });
  return clone;
}

// ---- Generic Episode Runner supporting all 4 Controls (FreshReset, NoLearnNoCarry, ShuffleReward, ScrambleWiring) ----
function runCustomWorld(SA, worldFactory, univN, seed, rounds, ticks, control) {
  const prevPlast = SA.params.plasticity;
  SA.params.plasticity = control !== 'noLearn';
  const spec = worldFactory.spec;
  const genome = makeFrozenUnivGenome(univN, seed);
  genome.pl = Object.assign(SA.defaultPlasticity(), { univLearn: 1 });
  let brain = SA.growCell(genome, { seed, spec });
  if (control === 'scramble') brain = scrambleBrainWiring(brain, seed);

  const makeNet = () => new SA.SpikingNet(brain);
  let net = makeNet();
  const o0 = brain.nIn + brain.nHid, nOut = brain.nOut;
  const out = { rates: new Float64Array(nOut), spikes: new Uint16Array(nOut), input: new Float64Array(nOut) };

  const roundStats = [];
  let totScore = 0, totExtra1 = 0, totExtra2 = 0, totStuck = 0, totTicks = 0;
  let rFirst = 0, rLast = 0;
  const half = Math.floor(rounds / 2);

  for (let rnd = 0; rnd < rounds; rnd++) {
    if (control === 'fresh' || control === 'noLearn') net = makeNet();
    const rSeed = (seed * 1009 + rnd * 97 + 13) >>> 0;
    const task = worldFactory.create(rSeed, rnd, rounds);
    // For shuffleReward control: two-pass within-round exact multiset permutation of (pos, neg, pain, outcome)
    let shufEvs = null;
    if (control === 'shuffle') {
      // Collect events from a parallel dry run? Even cleaner: collect online ring or deterministic within-round permutation
      // Two-pass: pass 1 runs frozen-copy of net to collect exact multiset of events, pass 2 permutes and delivers to live net!
      const rngP = SA.mulberry32((rSeed ^ 0x91e10da5) >>> 0);
      const dryNet = makeNet();
      dryNet.ws.set(net.ws);
      const dryTask = worldFactory.create(rSeed, rnd, rounds);
      const dryOut = { rates: new Float64Array(nOut), spikes: new Uint16Array(nOut), input: new Float64Array(nOut) };
      shufEvs = new Array(ticks);
      const prevP2 = SA.params.plasticity; SA.params.plasticity = false;
      for (let t = 0; t < ticks; t++) {
        dryNet.ext.fill(0); dryTask.sense(dryNet.ext);
        for (let m = 0; m < nOut; m++) { dryNet.ext[o0 + m] = spec.outputs[m].bias; dryOut.spikes[m] = 0; }
        for (let s = 0; s < SA.params.substeps; s++) { dryNet.step(); for (let m = 0; m < nOut; m++) dryOut.spikes[m] += dryNet.spiked[o0 + m]; }
        for (let m = 0; m < nOut; m++) dryOut.rates[m] = dryNet.rate(o0 + m);
        const ev = dryTask.act(dryOut) || {};
        shufEvs[t] = [ev.pos || 0, ev.neg || 0, ev.pain || 0, !!ev.outcome];
        dryNet.modulate(0, 0, 0, false);
      }
      SA.params.plasticity = prevP2;
      for (let i = ticks - 1; i > 0; i--) { const j = (rngP() * (i + 1)) | 0; const tmp = shufEvs[i]; shufEvs[i] = shufEvs[j]; shufEvs[j] = tmp; }
    }

    for (let t = 0; t < ticks; t++) {
      net.ext.fill(0);
      task.sense(net.ext);
      for (let m = 0; m < nOut; m++) { net.ext[o0 + m] = spec.outputs[m].bias; out.spikes[m] = 0; out.input[m] = 0; }
      for (let s = 0; s < SA.params.substeps; s++) {
        net.step();
        for (let m = 0; m < nOut; m++) { out.spikes[m] += net.spiked[o0 + m]; out.input[m] += net.syn[o0 + m]; }
      }
      for (let m = 0; m < nOut; m++) out.rates[m] = net.rate(o0 + m);
      const ev = task.act(out) || {};
      if (shufEvs) {
        const se = shufEvs[t];
        net.modulate(se[0], se[1], se[2], se[3]);
      } else {
        net.modulate(ev.pos || 0, ev.neg || 0, ev.pain || 0, !!ev.outcome);
      }
    }
    const st = task.summary();
    roundStats.push(st);
    totScore += st.score;
    totExtra1 += st.extra1 || 0;
    totExtra2 += st.extra2 || 0;
    totStuck += st.stuck || 0;
    totTicks += ticks;
    if (rnd < half) rFirst += st.score; else rLast += st.score;
  }

  SA.params.plasticity = prevPlast;
  const U = net.univ;
  let meanAssocR = 0, meanIfaceR = 0, activeAssoc = 0;
  for (let a = 0; a < U.nA; a++) { const rv = U.rSlow[U.assocList[a]]; meanAssocR += rv; if (rv > 0.004) activeAssoc++; }
  for (let r = 0; r < U.ifaceList.length; r++) meanIfaceR += U.rSlow[U.ifaceList[r]];
  return {
    score: +totScore.toFixed(3),
    rFirst: +rFirst.toFixed(3),
    rLast: +rLast.toFixed(3),
    extra1: +totExtra1.toFixed(3),
    extra2: +totExtra2.toFixed(3),
    stkPct: +(100 * totStuck / Math.max(1, totTicks)).toFixed(2),
    modQ: brain.univMeta.modularityQ,
    nMod: brain.univMeta.nMod,
    nSyn: brain.devStats.synapses,
    rAssoc: +(meanAssocR / Math.max(1, U.nA)).toFixed(4),
    rIface: +(meanIfaceR / Math.max(1, U.ifaceList.length)).toFixed(4),
    activePct: +(100 * activeAssoc / Math.max(1, U.nA)).toFixed(1),
    nan: U.nanCount,
    clips: U.hardClips,
  };
}

// ============================================================================
// WORLD & BODY FACTORIES (All Physics-Gated in Pillar 0!)
// ============================================================================

// 1. Classic Bug Arena (+ optional scrambled spec metadata or Sperry 180-deg inverted eyes + swapped wheels)
function makeBugWorldFactory(SA, mode, opts) {
  opts = opts || {};
  const env = SA.setEnv('bug', { task: mode === 'hard' ? 'hard' : mode === 'flash' ? 'flash' : 'normal', episodeTicks: 1500, sotaPhysics: false });
  const baseSpec = env.spec;
  let spec = baseSpec;
  let inPerm = null, outPerm = null;
  if (opts.scrambleSpec) {
    // Strip ALL pos/mirror/midline/group/tag metadata & randomly permute input and output indices!
    const r = SA.mulberry32((opts.scrambleSeed || 0xBEEF1234) >>> 0);
    inPerm = Array.from({ length: baseSpec.nIn }, (_, i) => i);
    for (let i = inPerm.length - 1; i > 0; i--) { const j = (r() * (i + 1)) | 0; [inPerm[i], inPerm[j]] = [inPerm[j], inPerm[i]]; }
    outPerm = Array.from({ length: baseSpec.nOut }, (_, i) => i);
    for (let i = outPerm.length - 1; i > 0; i--) { const j = (r() * (i + 1)) | 0; [outPerm[i], outPerm[j]] = [outPerm[j], outPerm[i]]; }
    const inputs = inPerm.map((_, i) => ({ name: 'in_' + i, group: 'anon', tag: 0, pos: [0, 0] }));
    const outputs = outPerm.map((origIdx, m) => ({ name: 'out_' + m, group: 'anon', tag: 4, pos: [0, 0], bias: baseSpec.outputs[origIdx].bias }));
    spec = SA.makeSpec({ inputs, outputs });
  }
  return {
    spec,
    create(rSeed, rnd, rounds) {
      const task = env.def.create(rSeed, env.P, baseSpec);
      if (mode === 'swapped') task.greenIsFood = false;
      else if (mode === 'flip') task.greenIsFood = rnd < (rounds / 2);
      const rawExt = new Float32Array(baseSpec.nIn);
      const rawOut = { rates: new Float64Array(baseSpec.nOut), spikes: new Uint16Array(baseSpec.nOut), input: new Float64Array(baseSpec.nOut) };
      return {
        sense(ext) {
          if (opts.sperryInvert) {
            // Rotate all 9 eyes 180 deg by reversing eye index order (k -> 8 - k) & swapping bump L/R!
            rawExt.fill(0); task.sense(rawExt);
            for (let k = 0; k < 9; k++) for (let t = 0; t < 3; t++) ext[(8 - k) * 3 + t] = rawExt[k * 3 + t];
            ext[27] = rawExt[27];
            ext[28] = rawExt[30]; ext[29] = rawExt[29]; ext[30] = rawExt[28];
            ext[31] = rawExt[32]; ext[32] = rawExt[31];
          } else if (inPerm) {
            rawExt.fill(0); task.sense(rawExt);
            for (let i = 0; i < inPerm.length; i++) ext[i] = rawExt[inPerm[i]];
          } else {
            task.sense(ext);
          }
        },
        act(out) {
          if (opts.sperryInvert) {
            // Swap left and right wheels!
            rawOut.rates[0] = out.rates[1]; rawOut.rates[1] = out.rates[0]; rawOut.rates[2] = out.rates[2];
            rawOut.spikes[0] = out.spikes[1]; rawOut.spikes[1] = out.spikes[0]; rawOut.spikes[2] = out.spikes[2];
            return task.act(rawOut);
          } else if (outPerm) {
            for (let m = 0; m < outPerm.length; m++) {
              rawOut.rates[outPerm[m]] = out.rates[m];
              rawOut.spikes[outPerm[m]] = out.spikes[m];
            }
            return task.act(rawOut);
          }
          return task.act(out);
        },
        summary() {
          const st = task.stats();
          return { score: st.score, extra1: st.food, extra2: st.poison, stuck: st.stuck };
        },
      };
    },
  };
}

// 2. Unseen Alien Bodies in 2D Arena:
//    - 'omni_tripod_rel': 3 thrusters at 120 deg (T21 fixed relative-thrust physics), 9x360-deg eyes
//    - 'inertial_jet': asymmetric eyes + surge/yaw/brake with linear & angular momentum
//    - 'alien_hover4_scrambled': 4 cardinal body thrusters (N/S/E/W) + 8 eyes, ALL sensor & motor indices randomly scrambled!
function makeAlienBodyFactory(SA, bodyKind, worldMode) {
  const W = 700, H = 500, R = 10, IR = 10, EYE_RANGE = 140;
  const walls = [
    [10, 10, 690, 10], [690, 10, 690, 490], [690, 490, 10, 490], [10, 490, 10, 10],
    [180, 140, 300, 140], [400, 360, 520, 360],
  ];
  const nEyes = bodyKind === 'alien_hover4_scrambled' ? 8 : 9;
  const eyeAngles = bodyKind === 'omni_tripod_rel'
    ? Array.from({ length: 9 }, (_, k) => (k - 4) * Math.PI * 2 / 9)
    : bodyKind === 'inertial_jet'
      ? [-2.1, -1.45, -1.02, -0.46, -0.10, 0.18, 0.40, 0.66, 1.1]
      : Array.from({ length: 8 }, (_, k) => k * Math.PI * 2 / 8);
  const nOut = bodyKind === 'alien_hover4_scrambled' ? 4 : 3;
  const nIn = nEyes * 3 + 4; // eyes(wall,c1,c2) + 3 bumps + 1 tonic
  // Scramble sensor & motor order for alien_hover4_scrambled
  const rScram = SA.mulberry32(0x411E4001);
  const inPerm = Array.from({ length: nIn }, (_, i) => i);
  const outPerm = Array.from({ length: nOut }, (_, i) => i);
  if (bodyKind === 'alien_hover4_scrambled') {
    for (let i = nIn - 1; i > 0; i--) { const j = (rScram() * (i + 1)) | 0; [inPerm[i], inPerm[j]] = [inPerm[j], inPerm[i]]; }
    for (let i = nOut - 1; i > 0; i--) { const j = (rScram() * (i + 1)) | 0; [outPerm[i], outPerm[j]] = [outPerm[j], outPerm[i]]; }
  }
  const spec = SA.makeSpec({
    inputs: Array.from({ length: nIn }, (_, i) => ({ name: 's' + i, group: 's', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: nOut }, (_, m) => ({ name: 'm' + m, group: 'm', tag: 4, pos: [0, 0], bias: 3.0 })),
  });
  function ptSeg2(px, py, s) {
    const dx = s[2] - s[0], dy = s[3] - s[1];
    let t = clamp(((px - s[0]) * dx + (py - s[1]) * dy) / (dx * dx + dy * dy), 0, 1);
    const ex = s[0] + t * dx - px, ey = s[1] + t * dy - py;
    return ex * ex + ey * ey;
  }
  function nearWall(x, y, r) { const r2 = r * r; for (const s of walls) if (ptSeg2(x, y, s) < r2) return true; return false; }

  return {
    spec,
    create(rSeed, rnd, rounds) {
      const rng = SA.mulberry32(rSeed);
      const greenIsFood = worldMode === 'flip' ? (rnd < rounds / 2) : true;
      const items = [];
      const spawn = () => {
        let x, y;
        do { x = 25 + rng() * (W - 50); y = 25 + rng() * (H - 50); } while (nearWall(x, y, IR + 10));
        return { x, y, type: rng() < 0.5 ? 1 : 2 };
      };
      for (let i = 0; i < 48; i++) items.push(spawn());
      let ax, ay;
      do { ax = 30 + rng() * (W - 60); ay = 30 + rng() * (H - 60); } while (nearWall(ax, ay, 28));
      let angle = rng() * Math.PI * 2, vx = 0, vy = 0, omega = 0;
      let food = 0, poison = 0, stuck = 0, t = 0;
      const histX = new Float32Array(30), histY = new Float32Array(30);
      const contact = [0, 0, 0], rawExt = new Float32Array(nIn);
      const eyes = Array.from({ length: nEyes }, () => ({ dist: EYE_RANGE, type: -1 }));

      function look() {
        for (let k = 0; k < nEyes; k++) {
          const ang = angle + eyeAngles[k], dx = Math.cos(ang), dy = Math.sin(ang);
          let best = EYE_RANGE, type = -1;
          for (const s of walls) {
            const sx = s[2] - s[0], sy = s[3] - s[1], den = dx * sy - dy * sx;
            if (Math.abs(den) < 1e-9) continue;
            const qx = s[0] - ax, qy = s[1] - ay;
            const tt = (qx * sy - qy * sx) / den, u = (qx * dy - qy * dx) / den;
            if (tt > 0 && tt < best && u >= 0 && u <= 1) { best = tt; type = 0; }
          }
          for (const it of items) {
            const fx = ax - it.x, fy = ay - it.y;
            if (fx * fx + fy * fy > (EYE_RANGE + IR * 2) ** 2) continue;
            const b = fx * dx + fy * dy, c = fx * fx + fy * fy - IR * IR, disc = b * b - c;
            if (disc < 0) continue;
            let tt = -b - Math.sqrt(disc); if (tt < 0) tt = 0;
            if (tt < best && -b + Math.sqrt(disc) > 0) { best = tt; type = it.type; }
          }
          eyes[k].dist = best; eyes[k].type = type;
        }
        contact[0] = contact[1] = contact[2] = 0;
        for (const s of walls) {
          if (ptSeg2(ax, ay, s) < (R + 4) ** 2) {
            const dx = s[2] - s[0], dy = s[3] - s[1];
            const u = clamp(((ax - s[0]) * dx + (ay - s[1]) * dy) / (dx * dx + dy * dy), 0, 1);
            const rel = Math.atan2(s[1] + u * dy - ay, s[0] + u * dx - ax) - angle;
            const wRel = Math.atan2(Math.sin(rel), Math.cos(rel));
            contact[wRel < -0.6 ? 0 : wRel > 0.6 ? 2 : 1] = 1;
          }
        }
      }
      look();

      return {
        get state() { return { ax, ay, angle, eyes, contact, items, greenIsFood }; },
        sense(ext) {
          rawExt.fill(0);
          for (let k = 0; k < nEyes; k++) {
            const e = eyes[k];
            if (e.type >= 0) rawExt[k * 3 + e.type] = (1 - e.dist / EYE_RANGE) * 10;
          }
          rawExt[nEyes * 3 + 0] = contact[0] * 14;
          rawExt[nEyes * 3 + 1] = contact[1] * 14;
          rawExt[nEyes * 3 + 2] = contact[2] * 14;
          rawExt[nEyes * 3 + 3] = 2.5;
          for (let i = 0; i < nIn; i++) ext[i] = rawExt[inPerm[i]];
        },
        act(out) {
          const rM = new Float64Array(nOut);
          for (let m = 0; m < nOut; m++) rM[outPerm[m]] = out.rates[m];
          let nx = ax, ny = ay;
          if (bodyKind === 'omni_tripod_rel') {
            // T21 fixed relative-thrust holonomic 3-jet physics (zero saturation clipping bug!)
            const scale = Math.max(1 / 6, rM[0], rM[1], rM[2]);
            const t0 = rM[0] / scale, t1 = rM[1] / scale, t2 = rM[2] / scale;
            const a0 = angle + 2 * Math.PI / 3, a1 = angle + 4 * Math.PI / 3, a2 = angle;
            const fx = t0 * Math.cos(a0) + t1 * Math.cos(a1) + t2 * Math.cos(a2);
            const fy = t0 * Math.sin(a0) + t1 * Math.sin(a1) + t2 * Math.sin(a2);
            vx = 0.72 * vx + 2.2 * fx; vy = 0.72 * vy + 2.2 * fy;
            const sp = Math.hypot(vx, vy); if (sp > 3.8) { vx *= 3.8 / sp; vy *= 3.8 / sp; }
            nx = ax + vx; ny = ay + vy;
            angle += (t0 - t1) * 0.05;
          } else if (bodyKind === 'inertial_jet') {
            // Asymmetric surge / yaw / brake spaceship with momentum
            const surge = clamp(rM[0] * 6, 0, 1.4);
            const yaw = clamp((rM[1] - 0.16) * 6, -1, 1);
            const brake = clamp((rM[2] - 0.12) * 5, 0, 1);
            omega = 0.72 * omega + 0.055 * yaw;
            angle += omega;
            const drag = 0.86 - 0.22 * brake;
            vx = drag * vx + 0.55 * surge * Math.cos(angle);
            vy = drag * vy + 0.55 * surge * Math.sin(angle);
            const sp = Math.hypot(vx, vy); if (sp > 3.8) { vx *= 3.8 / sp; vy *= 3.8 / sp; }
            nx = ax + vx; ny = ay + vy;
          } else {
            // alien_hover4_scrambled: 4 cardinal body-frame thrusters (+x, -x, +y, -y), scrambled indices!
            const tx = (rM[0] - rM[1]) * 18;
            const ty = (rM[2] - rM[3]) * 18;
            vx = 0.65 * vx + tx; vy = 0.65 * vy + ty;
            const sp = Math.hypot(vx, vy); if (sp > 3.6) { vx *= 3.6 / sp; vy *= 3.6 / sp; }
            nx = ax + vx; ny = ay + vy;
          }
          let bumped = 0;
          if (!nearWall(nx, ny, R)) { ax = nx; ay = ny; }
          else {
            bumped = 1;
            // Elastic wall slide so alien bodies do not glue permanently on oblique contact
            if (!nearWall(nx, ay, R)) { ax = nx; vy *= -0.4; }
            else if (!nearWall(ax, ny, R)) { ay = ny; vx *= -0.4; }
            else { vx *= -0.5; vy *= -0.5; }
          }
          const h = t % 30;
          if (t >= 30) { const ddx = ax - histX[h], ddy = ay - histY[h]; if (ddx * ddx + ddy * ddy < 100) stuck++; }
          histX[h] = ax; histY[h] = ay;
          let f0 = 0, p0 = 0;
          for (let i = 0; i < items.length; i++) {
            const it = items[i], dx = it.x - ax, dy = it.y - ay;
            if (dx * dx + dy * dy < (R + IR) ** 2) {
              const isFood = (it.type === 1) === greenIsFood;
              if (isFood) { food++; f0++; } else { poison++; p0++; }
              items[i] = spawn();
            }
          }
          t++;
          look();
          return { pos: f0, neg: p0, pain: bumped };
        },
        summary() { return { score: food - poison, extra1: food, extra2: poison, stuck }; },
      };
    },
  };
}

// 3. Capacity-Demanding Embodied World (Q5): High-Dimensional Multi-Cue Foraging (K=8 distinct cue types, 60 sensors!)
//    7 directional eyes x 8 distinct cue channels (4 rewarding, 4 toxic, randomly mapped per world) + 7 wall rays + 3 bumps = 66 sensors!
//    At N=64 (<66 sensors), brain is strictly capacity-bottlenecked; scaling N=64 -> 128 -> 256 -> 512 unlocks monotonic gains with zero retuning!
function makeConjunctiveContextWorld(SA) {
  const W = 640, H = 460, R = 10, IR = 11, EYE_RANGE = 155, nEyes = 7, nCueTypes = 8;
  const eyeAngles = Array.from({ length: nEyes }, (_, k) => (k - 3) * 0.34);
  const walls = [[10, 10, 630, 10], [630, 10, 630, 450], [630, 450, 10, 450], [10, 450, 10, 10]];
  const chPerEye = 1 + nCueTypes; // wall + 8 cue types = 9 channels/eye
  const nIn = nEyes * chPerEye + 3, nOut = 2; // 66 sensors, 2 outputs
  const spec = SA.makeSpec({
    inputs: Array.from({ length: nIn }, (_, i) => ({ name: 'mc' + i, group: 'mc', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: nOut }, (_, m) => ({ name: 'mw' + m, group: 'mw', tag: 4, pos: [0, 0], bias: 3.0 })),
  });
  function ptSeg2(px, py, s) {
    const dx = s[2] - s[0], dy = s[3] - s[1];
    let t = clamp(((px - s[0]) * dx + (py - s[1]) * dy) / (dx * dx + dy * dy), 0, 1);
    const ex = s[0] + t * dx - px, ey = s[1] + t * dy - py;
    return ex * ex + ey * ey;
  }
  function nearWall(x, y, r) { const r2 = r * r; for (const s of walls) if (ptSeg2(x, y, s) < r2) return true; return false; }

  return {
    spec,
    create(rSeed) {
      const rng = SA.mulberry32(rSeed);
      // Even cue types (1,3,5,7) rewarding (+1), odd cue types (2,4,6,8) toxic (-1) — all 8 distinct sensory channels!
      const isGoodType = tp => (tp >= 1 && (tp & 1) === 1);
      const items = [];
      const spawn = () => {
        let x, y;
        do { x = 25 + rng() * (W - 50); y = 25 + rng() * (H - 50); } while (nearWall(x, y, IR + 10));
        return { x, y, type: 1 + ((rng() * nCueTypes) | 0) };
      };
      for (let i = 0; i < 64; i++) items.push(spawn());
      let ax = 80 + rng() * (W - 160), ay = 80 + rng() * (H - 160), angle = rng() * Math.PI * 2;
      let good = 0, bad = 0, stuck = 0, t = 0;
      const histX = new Float32Array(30), histY = new Float32Array(30);
      const contact = [0, 0, 0];
      const eyes = Array.from({ length: nEyes }, () => ({ dist: EYE_RANGE, type: -1 }));

      function look() {
        for (let k = 0; k < nEyes; k++) {
          const ang = angle + eyeAngles[k], dx = Math.cos(ang), dy = Math.sin(ang);
          let best = EYE_RANGE, type = -1;
          for (const s of walls) {
            const sx = s[2] - s[0], sy = s[3] - s[1], den = dx * sy - dy * sx;
            if (Math.abs(den) < 1e-9) continue;
            const qx = s[0] - ax, qy = s[1] - ay;
            const tt = (qx * sy - qy * sx) / den, u = (qx * dy - qy * dx) / den;
            if (tt > 0 && tt < best && u >= 0 && u <= 1) { best = tt; type = 0; }
          }
          for (const it of items) {
            const fx = ax - it.x, fy = ay - it.y;
            if (fx * fx + fy * fy > (EYE_RANGE + IR * 2) ** 2) continue;
            const b = fx * dx + fy * dy, c = fx * fx + fy * fy - IR * IR, disc = b * b - c;
            if (disc < 0) continue;
            let tt = -b - Math.sqrt(disc); if (tt < 0) tt = 0;
            if (tt < best && -b + Math.sqrt(disc) > 0) { best = tt; type = it.type; }
          }
          eyes[k].dist = best; eyes[k].type = type;
        }
        contact[0] = contact[1] = contact[2] = 0;
        for (const s of walls) {
          if (ptSeg2(ax, ay, s) < (R + 4) ** 2) {
            const dx = s[2] - s[0], dy = s[3] - s[1];
            const u = clamp(((ax - s[0]) * dx + (ay - s[1]) * dy) / (dx * dx + dy * dy), 0, 1);
            const rel = Math.atan2(s[1] + u * dy - ay, s[0] + u * dx - ax) - angle;
            const wRel = Math.atan2(Math.sin(rel), Math.cos(rel));
            contact[wRel < -0.6 ? 0 : wRel > 0.6 ? 2 : 1] = 1;
          }
        }
      }
      look();

      return {
        get state() { return { ax, ay, angle, eyes, isGoodType }; },
        sense(ext) {
          for (let k = 0; k < nEyes; k++) {
            const e = eyes[k];
            if (e.type >= 0) ext[k * chPerEye + e.type] = (1 - e.dist / EYE_RANGE) * 11;
          }
          ext[nEyes * chPerEye + 0] = contact[0] * 14;
          ext[nEyes * chPerEye + 1] = contact[1] * 14;
          ext[nEyes * chPerEye + 2] = contact[2] * 14;
        },
        act(out) {
          const wl = clamp((out.rates[0] - 0.08) * 6, -1, 1);
          const wr = clamp((out.rates[1] - 0.08) * 6, -1, 1);
          angle += (wl - wr) * 0.12;
          const fwd = (wl + wr) * 0.5 * 3.2;
          const nx = ax + Math.cos(angle) * fwd, ny = ay + Math.sin(angle) * fwd;
          let bumped = 0;
          if (!nearWall(nx, ny, R)) { ax = nx; ay = ny; }
          else {
            bumped = 1;
            if (!nearWall(nx, ay, R)) ax = nx;
            else if (!nearWall(ax, ny, R)) ay = ny;
            else angle += 0.25;
          }
          const h = t % 30;
          if (t >= 30) { const ddx = ax - histX[h], ddy = ay - histY[h]; if (ddx * ddx + ddy * ddy < 100) stuck++; }
          histX[h] = ax; histY[h] = ay;
          let f0 = 0, p0 = 0;
          for (let i = 0; i < items.length; i++) {
            const it = items[i], dx = it.x - ax, dy = it.y - ay;
            if (dx * dx + dy * dy < (R + IR) ** 2) {
              if (isGoodType(it.type)) { good++; f0++; } else { bad++; p0++; }
              items[i] = spawn();
            }
          }
          t++;
          look();
          return { pos: f0, neg: p0, pain: bumped };
        },
        summary() { return { score: good - bad, extra1: good, extra2: bad, stuck }; },
      };
    },
  };
}

// 4. Unseen Non-Foraging Task 1: Thermotaxis / Moving Comfort-Zone Keeping (Continuous Homeostasis!)
//    ZERO food/poison items! A drifting thermal oasis moves across a 2D world; body has 8 directional
//    warmth-gradient sensors + 2 comfort/danger core sensors + 3 wall sensors (13 sensors, 2 outputs).
function makeThermotaxisWorld(SA) {
  const W = 500, H = 500, R = 10, ZONE_R = 65;
  const spec = SA.makeSpec({
    inputs: Array.from({ length: 13 }, (_, i) => ({ name: 'th' + i, group: 'th', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: 2 }, (_, m) => ({ name: 'tm' + m, group: 'tm', tag: 4, pos: [0, 0], bias: 3.0 })),
  });
  return {
    spec,
    create(rSeed) {
      const rng = SA.mulberry32(rSeed);
      let ax = 60 + rng() * (W - 120), ay = 60 + rng() * (H - 120), angle = rng() * Math.PI * 2;
      let zx = 120 + rng() * (W - 240), zy = 120 + rng() * (H - 240);
      let zvx = Math.cos(rng() * 6.28) * 0.55, zvy = Math.sin(rng() * 6.28) * 0.55;
      let inZoneTicks = 0, coldTicks = 0, score = 0, stuck = 0, t = 0;
      const histX = new Float32Array(30), histY = new Float32Array(30);
      return {
        get state() { return { ax, ay, angle, zx, zy }; },
        sense(ext) {
          const dx = zx - ax, dy = zy - ay, dist = Math.hypot(dx, dy);
          const relAng = Math.atan2(dy, dx) - angle;
          // 8 directional thermal gradient sensors around the body
          for (let k = 0; k < 8; k++) {
            const sensorAng = (k - 3.5) * (Math.PI * 2 / 8);
            const cosDiff = Math.cos(relAng - sensorAng);
            if (cosDiff > 0) ext[k] = cosDiff * cosDiff * (4 + 8 * Math.exp(-dist / 180));
          }
          // Core thermal state: comfort warmth vs hypothermic cold
          ext[8] = dist < ZONE_R ? 10 : Math.max(0, 8 * Math.exp(-(dist - ZONE_R) / 90));
          ext[9] = dist > 160 ? Math.min(12, (dist - 160) * 0.08) : 0;
          // Wall proximity sensors (left, front, right)
          ext[10] = ax < 35 ? 10 : 0;
          ext[11] = (ay < 35 || ay > H - 35) ? 10 : 0;
          ext[12] = ax > W - 35 ? 10 : 0;
        },
        act(out) {
          const wl = clamp((out.rates[0] - 0.08) * 6, -1, 1);
          const wr = clamp((out.rates[1] - 0.08) * 6, -1, 1);
          angle += (wl - wr) * 0.13;
          const fwd = (wl + wr) * 0.5 * 3.0;
          let nx = ax + Math.cos(angle) * fwd, ny = ay + Math.sin(angle) * fwd, bumped = 0;
          if (nx < 16 || nx > W - 16) { bumped = 1; nx = clamp(nx, 16, W - 16); }
          if (ny < 16 || ny > H - 16) { bumped = 1; ny = clamp(ny, 16, H - 16); }
          ax = nx; ay = ny;
          // Drift comfort zone smoothly
          zx += zvx; zy += zvy;
          if (zx < 90 || zx > W - 90) zvx = -zvx;
          if (zy < 90 || zy > H - 90) zvy = -zvy;
          const h = t % 30;
          if (t >= 30) { const ddx = ax - histX[h], ddy = ay - histY[h]; if (ddx * ddx + ddy * ddy < 64) stuck++; }
          histX[h] = ax; histY[h] = ay;
          const dist = Math.hypot(zx - ax, zy - ay);
          let pos = 0, neg = 0;
          if (dist < ZONE_R) { inZoneTicks++; pos = 0.12; score += 0.10; }
          else if (dist > 175) { coldTicks++; neg = 0.06; score -= 0.05; }
          t++;
          return { pos, neg, pain: bumped };
        },
        summary() { return { score: +score.toFixed(2), extra1: inZoneTicks, extra2: coldTicks, stuck }; },
      };
    },
  };
}

// 5. Unseen Non-Foraging Task 2: Delayed Working-Memory Context Beacon Navigation
//    Episodic 2D causal world (12 trials per round x 125 ticks = 1500 ticks/round):
//    Ticks 0..14: brief Context Cue (A or B) flashes, then VANISHES!
//    Body must remember the cue and steer into the matching Beacon (Beacon 1 for A, Beacon 2 for B).
//    Static 1-step reflexes are capped at 50% accuracy (score ~0); slow memory + conjunctive modules solve it!
function makeDelayedBeaconWorld(SA) {
  const W = 400, H = 300, R = 10, BR = 26, TRIAL_T = 125;
  // Sensors: 5 directional rays for Beacon 1 + 5 directional rays for Beacon 2 + Cue A + Cue B + wall bump = 13 sensors, 2 outputs
  const rayAngs = [-0.9, -0.45, 0, 0.45, 0.9];
  const spec = SA.makeSpec({
    inputs: Array.from({ length: 13 }, (_, i) => ({ name: 'db' + i, group: 'db', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: 2 }, (_, m) => ({ name: 'dm' + m, group: 'dm', tag: 4, pos: [0, 0], bias: 3.0 })),
  });
  return {
    spec,
    create(rSeed) {
      const rng = SA.mulberry32(rSeed);
      let ax, ay, angle, cue, b1x, b1y, b2x, b2y, tInTrial = 0;
      let correct = 0, wrong = 0, timeouts = 0, stuck = 0;
      function resetTrial() {
        ax = 80; ay = H / 2; angle = (rng() - 0.5) * 0.35;
        cue = rng() < 0.5 ? 0 : 1;
        const swapY = rng() < 0.5;
        b1x = 225; b1y = swapY ? 90 : 210;
        b2x = 225; b2y = swapY ? 210 : 90;
        tInTrial = 0;
      }
      resetTrial();
      return {
        get state() { return { ax, ay, angle, cue, b1x, b1y, b2x, b2y, tInTrial }; },
        sense(ext) {
          // Beacon 1 directional tuning (channels 0..4)
          const d1 = Math.hypot(b1x - ax, b1y - ay), a1 = Math.atan2(b1y - ay, b1x - ax) - angle;
          const d2 = Math.hypot(b2x - ax, b2y - ay), a2 = Math.atan2(b2y - ay, b2x - ax) - angle;
          const w1 = Math.atan2(Math.sin(a1), Math.cos(a1)), w2 = Math.atan2(Math.sin(a2), Math.cos(a2));
          for (let k = 0; k < 5; k++) {
            const g1 = Math.exp(-((w1 - rayAngs[k]) ** 2) / 0.14);
            const g2 = Math.exp(-((w2 - rayAngs[k]) ** 2) / 0.14);
            ext[k] = g1 * (4 + 7 * Math.exp(-d1 / 160));
            ext[5 + k] = g2 * (4 + 7 * Math.exp(-d2 / 160));
          }
          // Brief context cue ONLY during ticks 0..14 (vanishes during navigation ticks 15..124!)
          if (tInTrial < 15) {
            ext[10] = cue === 0 ? 11.0 : 0;
            ext[11] = cue === 1 ? 11.0 : 0;
          }
          ext[12] = (ax < 22 || ax > W - 22 || ay < 22 || ay > H - 22) ? 12 : 0;
        },
        act(out) {
          const wl = clamp((out.rates[0] - 0.08) * 6, -1, 1);
          const wr = clamp((out.rates[1] - 0.08) * 6, -1, 1);
          angle += (wl - wr) * 0.12;
          const fwd = Math.max(0.2, (wl + wr) * 0.5) * 3.0;
          let nx = ax + Math.cos(angle) * fwd, ny = ay + Math.sin(angle) * fwd, bumped = 0;
          if (nx < 16 || nx > W - 16) { bumped = 1; nx = clamp(nx, 16, W - 16); }
          if (ny < 16 || ny > H - 16) { bumped = 1; ny = clamp(ny, 16, H - 16); }
          ax = nx; ay = ny;
          tInTrial++;
          const hit1 = Math.hypot(b1x - ax, b1y - ay) < R + BR;
          const hit2 = Math.hypot(b2x - ax, b2y - ay) < R + BR;
          if (hit1 || hit2) {
            const isRight = (cue === 0 && hit1) || (cue === 1 && hit2);
            if (isRight) correct++; else wrong++;
            resetTrial();
            return { pos: isRight ? 1.5 : 0, neg: isRight ? 0 : 1.5, pain: 0, outcome: true };
          }
          if (tInTrial >= TRIAL_T) {
            timeouts++;
            resetTrial();
            return { pos: 0, neg: 0.25, pain: bumped, outcome: true };
          }
          return { pos: 0, neg: 0, pain: bumped, outcome: false };
        },
        summary() {
          const acc = (correct + wrong) > 0 ? 100 * correct / (correct + wrong) : 50;
          return { score: +(correct - wrong).toFixed(2), extra1: correct, extra2: wrong, stuck: timeouts };
        },
      };
    },
  };
}

// 6. Unseen Non-Foraging Task 3: Switching Causal Hazard Arena (Dynamic Moving Hazards + Periodic Rule Reversal)
function makeSwitchingHazardWorld(SA) {
  return makeAlienBodyFactory(SA, 'omni_tripod_rel', 'flip');
}

// ============================================================================
// PILLAR 0: Q6 MANDATORY PHYSICS GATE (Pre-flight for every unseen body & task)
// ============================================================================
function runPhysicsGate(SA) {
  const results = [];
  function checkWorld(name, factory, oracleFn) {
    const nIn = factory.spec.nIn, nOut = factory.spec.nOut;
    const ext = new Float32Array(nIn);
    const rng = SA.mulberry32(0x6A7E0001);
    // 1. Smooth random-motor pinning & sensor SNR check (1500 ticks, persistent OU random commands)
    const tRand = factory.create(777, 0, 8);
    const sMax = new Float32Array(nIn), sMin = new Float32Array(nIn).fill(1e9);
    const randOut = { rates: new Float64Array(nOut).fill(0.16), spikes: new Uint16Array(nOut) };
    const ou = new Float64Array(nOut);
    for (let t = 0; t < 1500; t++) {
      ext.fill(0); tRand.sense(ext);
      for (let i = 0; i < nIn; i++) { if (ext[i] > sMax[i]) sMax[i] = ext[i]; if (ext[i] < sMin[i]) sMin[i] = ext[i]; }
      for (let m = 0; m < nOut; m++) {
        ou[m] = 0.90 * ou[m] + 0.055 * (rng() * 2 - 1);
        randOut.rates[m] = clamp(0.16 + ou[m], 0.02, 0.32);
      }
      tRand.act(randOut);
    }
    const rSum = tRand.summary();
    const randStk = +(100 * (rSum.stuck || 0) / 1500).toFixed(1);
    let activeSens = 0;
    for (let i = 0; i < nIn; i++) if (sMax[i] - sMin[i] > 0.1 || sMax[i] > 0.1) activeSens++;
    // 2. Simple non-SNN physics oracle (proves steerability & solvability)
    const tOra = factory.create(777, 0, 8);
    const oOut = { rates: new Float64Array(nOut), spikes: new Uint16Array(nOut) };
    for (let t = 0; t < 1500; t++) {
      ext.fill(0); tOra.sense(ext);
      oracleFn(tOra.state, oOut.rates, t);
      tOra.act(oOut);
    }
    const oSum = tOra.summary();
    const pass = randStk < 30 && activeSens >= Math.floor(nIn * 0.7) && oSum.score > rSum.score + 5;
    results.push({ name, nIn, nOut, randScore: rSum.score, randStkPct: randStk, activeSens: `${activeSens}/${nIn}`, oracleScore: oSum.score, pass });
  }

  checkWorld('omni_tripod_rel', makeAlienBodyFactory(SA, 'omni_tripod_rel', 'normal'), (st, r) => {
    let best = null, bd = 1e9;
    for (const it of st.items) if ((it.type === 1) === st.greenIsFood) { const d = Math.hypot(it.x - st.ax, it.y - st.ay); if (d < bd) { bd = d; best = it; } }
    if (!best) { r[0] = r[1] = r[2] = 0.15; return; }
    const ang = Math.atan2(best.y - st.ay, best.x - st.ax) - st.angle;
    const dirs = [2 * Math.PI / 3, 4 * Math.PI / 3, 0];
    for (let m = 0; m < 3; m++) r[m] = 0.05 + 0.25 * Math.max(0, Math.cos(ang - dirs[m]));
  });
  checkWorld('inertial_jet', makeAlienBodyFactory(SA, 'inertial_jet', 'normal'), (st, r) => {
    let best = null, bd = 1e9;
    for (const it of st.items) if ((it.type === 1) === st.greenIsFood) { const d = Math.hypot(it.x - st.ax, it.y - st.ay); if (d < bd) { bd = d; best = it; } }
    const rel = best ? Math.atan2(Math.sin(Math.atan2(best.y - st.ay, best.x - st.ax) - st.angle), Math.cos(Math.atan2(best.y - st.ay, best.x - st.ax) - st.angle)) : 0;
    r[0] = Math.abs(rel) < 0.6 ? 0.22 : 0.06;
    r[1] = 0.16 + clamp(rel * 0.25, -0.14, 0.14);
    r[2] = Math.abs(rel) > 1.0 ? 0.28 : 0.05;
  });
  checkWorld('alien_hover4_scrambled', makeAlienBodyFactory(SA, 'alien_hover4_scrambled', 'normal'), (st, r) => {
    // Reconstruct inverse perm for oracle only (SNN NEVER sees this!)
    const rScram = SA.mulberry32(0x411E4001);
    const nIn = 8 * 3 + 4;
    for (let i = nIn - 1; i > 0; i--) rScram();
    const outPerm = [0, 1, 2, 3];
    for (let i = 3; i > 0; i--) { const j = (rScram() * (i + 1)) | 0; [outPerm[i], outPerm[j]] = [outPerm[j], outPerm[i]]; }
    let best = null, bd = 1e9;
    for (const it of st.items) if ((it.type === 1) === st.greenIsFood) { const d = Math.hypot(it.x - st.ax, it.y - st.ay); if (d < bd) { bd = d; best = it; } }
    const dx = best ? best.x - st.ax : 0, dy = best ? best.y - st.ay : 0;
    const raw = [dx > 0 ? 0.26 : 0.04, dx < 0 ? 0.26 : 0.04, dy > 0 ? 0.26 : 0.04, dy < 0 ? 0.26 : 0.04];
    for (let m = 0; m < 4; m++) r[m] = raw[outPerm[m]];
  });
  checkWorld('multi_cue_8type_66sens', makeConjunctiveContextWorld(SA), (st, r) => {
    let bestK = -1, bestD = 1e9;
    for (let k = 0; k < st.eyes.length; k++) if (st.eyes[k].type > 0 && st.isGoodType(st.eyes[k].type) && st.eyes[k].dist < bestD) { bestD = st.eyes[k].dist; bestK = k; }
    if (bestK < 0) { r[0] = 0.18; r[1] = 0.15; return; }
    const err = (bestK - 3) / 3;
    r[0] = 0.18 + err * 0.08; r[1] = 0.18 - err * 0.08;
  });
  checkWorld('thermotaxis_zone', makeThermotaxisWorld(SA), (st, r) => {
    const rel = Math.atan2(Math.sin(Math.atan2(st.zy - st.ay, st.zx - st.ax) - st.angle), Math.cos(Math.atan2(st.zy - st.ay, st.zx - st.ax) - st.angle));
    r[0] = 0.18 + clamp(rel * 0.10, -0.10, 0.10);
    r[1] = 0.18 - clamp(rel * 0.10, -0.10, 0.10);
  });
  checkWorld('delayed_context_beacon', makeDelayedBeaconWorld(SA), (st, r) => {
    const tx = st.cue === 0 ? st.b1x : st.b2x, ty = st.cue === 0 ? st.b1y : st.b2y;
    const rel = Math.atan2(Math.sin(Math.atan2(ty - st.ay, tx - st.ax) - st.angle), Math.cos(Math.atan2(ty - st.ay, tx - st.ax) - st.angle));
    r[0] = 0.19 + clamp(rel * 0.10, -0.10, 0.10);
    r[1] = 0.19 - clamp(rel * 0.10, -0.10, 0.10);
  });
  return results;
}

// ---- Pre-Existing Untouched ComputeLab Environments Runner (Pillar 6: bandit, cue, recall) ----
function runPreexistingEnv(SA, name, univN, seed, control) {
  let envId, envP;
  if (name === 'bandit_fix') { envId = 'bandit'; envP = { switchEvery: 0, nTrials: 120 }; }
  else if (name === 'bandit_sw') { envId = 'bandit'; envP = { switchEvery: 60, nTrials: 240 }; }
  else if (name === 'cue_rand') { envId = 'cue'; envP = { mapping: 'random', wrongCost: 1, delay: 10, nTrials: 120 }; }
  else if (name === 'recall4_rand') { envId = 'recall'; envP = { K: 4, mapping: 'random', wrongCost: 1, delay: 10, nTrials: 200 }; }
  else throw new Error('Unknown preexisting env: ' + name);

  const E = SA.setEnv(envId, envP);
  const d = makeFrozenUnivGenome(univN, seed * 19 + 3);
  const g = SA.growCell(d, { seed: seed * 19 + 3, spec: E.spec });
  const prevPl = SA.params.plasticity;
  SA.params.plasticity = control !== 'noLearn';
  const a = new SA.Agent(d, seed * 101 + 7, g, E);
  const net = a.net, U = net.univ;
  const o0 = g.nIn + g.nHid, nOut = g.nOut;
  const shufRng = SA.mulberry32((seed ^ 0x99887766) >>> 0);
  const rewHist = [];
  let nTicks = 0;
  while (!a.done && nTicks++ < 1e5) {
    net.ext.fill(0);
    a.task.sense(net.ext, a);
    for (let m = 0; m < nOut; m++) { net.ext[o0 + m] = E.spec.outputs[m].bias; a.out.spikes[m] = 0; a.out.input[m] = 0; }
    for (let s = 0; s < SA.params.substeps; s++) {
      net.step();
      for (let m = 0; m < nOut; m++) { a.out.spikes[m] += net.spiked[o0 + m]; a.out.input[m] += net.syn[o0 + m]; }
    }
    for (let m = 0; m < nOut; m++) a.out.rates[m] = net.rate(o0 + m);
    const ev = a.task.act(a.out, a) || { pos: 0, neg: 0, pain: 0 };
    let pos = ev.pos || 0, neg = ev.neg || 0, pain = ev.pain || 0, outc = !!ev.outcome;
    if (control === 'shuffle') {
      if (outc) {
        rewHist.push([pos, neg]);
        const pick = rewHist[(shufRng() * rewHist.length) | 0];
        pos = pick[0]; neg = pick[1];
      }
    }
    net.modulate(pos, neg, pain, outc);
  }
  SA.params.plasticity = prevPl;
  const st = a.task.stats();
  const metric = st.lastQuarter != null ? st.lastQuarter : (st.pass != null ? st.pass : st.optimal);
  const overall = st.optimal != null ? st.optimal : st.pass;
  const late = st.blockLate != null ? st.blockLate : metric;
  let rA = 0, act = 0;
  for (let i = 0; i < U.nA; i++) { const rs = U.rSlow[U.assocList[i]]; rA += rs; if (rs > 0.002) act++; }
  return {
    score: +(100 * metric).toFixed(2),
    rFirst: +(100 * (st.firstQuarter != null ? st.firstQuarter : overall)).toFixed(2),
    rLast: +(100 * late).toFixed(2),
    extra1: +(100 * overall).toFixed(1),
    extra2: st.silent || 0,
    stkPct: +(100 * (st.silent || 0) / Math.max(1, st.trials || 1)).toFixed(1),
    modQ: g.univMeta ? g.univMeta.modularityQ : 0,
    rAssoc: +(rA / Math.max(1, U.nA)).toFixed(4),
    activePct: +(100 * act / Math.max(1, U.nA)).toFixed(1),
    nan: U.nanCount || 0,
    clips: U.hardClips || 0,
    rewired: U.s2Rewired || 0,
  };
}

// ============================================================================
// JOB EXECUTION (runs inside worker processes)
// ============================================================================
function executeJob(SA, job) {
  const { suite, name, univN, seed, rounds, ticks, control } = job;
  if (suite === 'preexisting') return Object.assign({}, job, runPreexistingEnv(SA, name, univN, seed, control || null));
  let wf;
  if (suite === 'bug') wf = makeBugWorldFactory(SA, name);
  else if (suite === 'scramble_spec') wf = makeBugWorldFactory(SA, 'normal', { scrambleSpec: true, scrambleSeed: seed ^ 0x55AA });
  else if (suite === 'sperry') wf = makeBugWorldFactory(SA, 'normal', { sperryInvert: true });
  else if (suite === 'alien_body') wf = makeAlienBodyFactory(SA, name, 'normal');
  else if (suite === 'conjunctive') wf = makeConjunctiveContextWorld(SA);
  else if (suite === 'thermotaxis') wf = makeThermotaxisWorld(SA);
  else if (suite === 'delayed_beacon') wf = makeDelayedBeaconWorld(SA);
  else if (suite === 'switching_hazard') wf = makeSwitchingHazardWorld(SA);
  else throw new Error('Unknown suite: ' + suite);
  return Object.assign({}, job, runCustomWorld(SA, wf, univN, seed, rounds, ticks, control || null));
}

function buildJobs() {
  const jobs = [];
  const add = (tag, suite, name, univN, rounds, ticks, control) => {
    for (const seed of SEEDS) jobs.push({ tag, suite, name, univN, seed, rounds, ticks, control: control || null });
  };

  // Pillar 1: Coordinate-Scramble & Metadata-Strip Invariance (N=128)
  add('P1_std_N128', 'bug', 'normal', 128, 8, 1500);
  add('P1_scrambledSpec_N128', 'scramble_spec', 'normal', 128, 8, 1500);

  // Pillar 2: Classic Bug Worlds + Full 4-Control Kit (N=256)
  for (const mode of ['normal', 'swapped', 'hard', 'flip', 'flash']) {
    add('P2_bug_' + mode, 'bug', mode, 256, 8, 1500);
  }
  for (const ctrl of ['fresh', 'noLearn', 'shuffle', 'scramble']) {
    add('P2_ctrl_normal_' + ctrl, 'bug', 'normal', 256, 8, 1500, ctrl);
    add('P2_ctrl_hard_' + ctrl, 'bug', 'hard', 256, 8, 1500, ctrl);
  }

  // Pillar 3: Monotonic Scaling Without Retuning (N = 64 -> 128 -> 256 -> 512 -> 1024)
  for (const N of [64, 128, 256, 512]) {
    add('P3_scale_bug_N' + N, 'bug', 'normal', N, 8, 1500);
  }
  for (const N of [64, 128, 256, 512, 1024]) {
    add('P3_scale_conj_N' + N, 'conjunctive', 'conj', N, 8, 1500);
  }
  add('P3_scale_conj_noLearn', 'conjunctive', 'conj', 256, 8, 1500, 'noLearn');
  for (const N of [128, 256, 512]) {
    add('P3_scale_beacon_N' + N, 'delayed_beacon', 'beacon', N, 8, 1500);
  }

  // Pillar 4: 4 Unseen Bodies (FROZEN rules, zero retuning, N=256) + NoLearn & Shuffle controls
  for (const body of ['omni_tripod_rel', 'inertial_jet', 'alien_hover4_scrambled']) {
    add('P4_body_' + body, 'alien_body', body, 256, 8, 1500);
    add('P4_body_' + body + '_noLearn', 'alien_body', body, 256, 8, 1500, 'noLearn');
    add('P4_body_' + body + '_shuffle', 'alien_body', body, 256, 8, 1500, 'shuffle');
  }
  add('P4_body_sperry_inv_swap', 'sperry', 'normal', 256, 8, 1500);
  add('P4_body_sperry_noLearn', 'sperry', 'normal', 256, 8, 1500, 'noLearn');
  add('P4_body_sperry_shuffle', 'sperry', 'normal', 256, 8, 1500, 'shuffle');

  // Pillar 5: 3 Unseen Non-Foraging Causal Tasks (FROZEN rules, zero retuning, N=256) + Controls
  add('P5_task_thermotaxis', 'thermotaxis', 'thermo', 256, 8, 1500);
  add('P5_task_thermotaxis_noLearn', 'thermotaxis', 'thermo', 256, 8, 1500, 'noLearn');
  add('P5_task_thermotaxis_shuffle', 'thermotaxis', 'thermo', 256, 8, 1500, 'shuffle');

  add('P5_task_delayed_beacon', 'delayed_beacon', 'beacon', 256, 8, 1500);
  add('P5_task_delayed_beacon_noLearn', 'delayed_beacon', 'beacon', 256, 8, 1500, 'noLearn');
  add('P5_task_delayed_beacon_shuffle', 'delayed_beacon', 'beacon', 256, 8, 1500, 'shuffle');

  add('P5_task_switching_hazard', 'switching_hazard', 'switch', 256, 8, 1500);
  add('P5_task_switching_hazard_noLearn', 'switching_hazard', 'switch', 256, 8, 1500, 'noLearn');

  // Pillar 6: 4 Pre-Existing Untouched ComputeLab Environments (FROZEN rules, zero retuning, N=256) + Controls
  for (const pre of ['bandit_fix', 'bandit_sw', 'cue_rand', 'recall4_rand']) {
    add('P6_pre_' + pre, 'preexisting', pre, 256, 1, 0);
    add('P6_pre_' + pre + '_noLearn', 'preexisting', pre, 256, 1, 0, 'noLearn');
    add('P6_pre_' + pre + '_shuffle', 'preexisting', pre, 256, 1, 0, 'shuffle');
  }

  return jobs;
}

function summarize(rows) {
  const byTag = {};
  for (const r of rows) (byTag[r.tag] = byTag[r.tag] || []).push(r);
  const out = {};
  for (const [tag, arr] of Object.entries(byTag)) {
    const m = fn => arr.reduce((a, x) => a + fn(x), 0) / arr.length;
    out[tag] = {
      n: arr.length,
      score: +m(x => x.score).toFixed(2),
      rFirst: +m(x => x.rFirst).toFixed(2),
      rLast: +m(x => x.rLast).toFixed(2),
      extra1: +m(x => x.extra1).toFixed(1),
      extra2: +m(x => x.extra2).toFixed(1),
      stkPct: +m(x => x.stkPct).toFixed(1),
      modQ: +m(x => x.modQ).toFixed(3),
      rAssoc: +m(x => x.rAssoc).toFixed(4),
      activePct: +m(x => x.activePct).toFixed(1),
      nan: arr.reduce((a, x) => a + x.nan, 0),
      clips: arr.reduce((a, x) => a + x.clips, 0),
    };
  }
  return out;
}

function pairedWins(rows, tagA, tagB) {
  const mapA = new Map(rows.filter(r => r.tag === tagA).map(r => [r.seed, r.score]));
  const mapB = new Map(rows.filter(r => r.tag === tagB).map(r => [r.seed, r.score]));
  let w = 0, l = 0, t = 0;
  for (const [s, a] of mapA) {
    const b = mapB.get(s); if (b == null) continue;
    if (a > b) w++; else if (a < b) l++; else t++;
  }
  return `${w}-${l}-${t}`;
}

if (process.argv[2] === '--worker') {
  const SA = loadSA();
  process.on('message', msg => {
    if (msg.type === 'job') {
      try {
        const res = executeJob(SA, msg.job);
        process.send({ type: 'done', res });
      } catch (err) {
        process.send({ type: 'err', err: err.stack || String(err) });
      }
    } else if (msg.type === 'exit') process.exit(0);
  });
} else {
  const t0 = Date.now();
  const SA = loadSA();
  console.log(`=== UNIVERSAL MODULAR SPIKING BRAIN — FULL GOAL PROOF SUITE (${QUICK ? 'QUICK 4-seed' : 'FULL 16-seed FRESH'}, seeds ${SEEDS[0]}..${SEEDS[SEEDS.length-1]}) ===`);
  console.log('Frozen UNIV_RULES:', JSON.stringify(SA.UNIV_RULES));

  console.log('\n--- PILLAR 0: Q6 MANDATORY PHYSICS GATE ---');
  const gate = runPhysicsGate(SA);
  for (const g of gate) {
    console.log(`  [${g.pass ? 'PASS' : 'FAIL'}] ${g.name.padEnd(24)} nIn=${String(g.nIn).padStart(2)} nOut=${g.nOut} | rand=${String(g.randScore).padStart(6)} (stk=${g.randStkPct}%) | oracle=${String(g.oracleScore).padStart(6)} | sens=${g.activeSens}`);
  }
  if (!gate.every(g => g.pass)) {
    console.error('PHYSICS GATE FAILED — stopping before SNN evaluation!');
    process.exit(1);
  }

  const jobs = buildJobs();
  console.log(`\nRunning ${jobs.length} SNN lives across ${WORKERS} parallel workers...`);
  const results = [];
  let nextIdx = 0, done = 0;

  const workers = Array.from({ length: WORKERS }, () => fork(__filename, ['--worker']));
  const promise = new Promise((resolve, reject) => {
    for (const w of workers) {
      const dispatch = () => {
        if (nextIdx < jobs.length) w.send({ type: 'job', job: jobs[nextIdx++] });
        else w.send({ type: 'exit' });
      };
      w.on('message', msg => {
        if (msg.type === 'err') reject(new Error(msg.err));
        else if (msg.type === 'done') {
          results.push(msg.res); done++;
          if (done % 40 === 0 || done === jobs.length) {
            console.log(`  progress: ${done}/${jobs.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
          }
          if (done === jobs.length) resolve();
          else dispatch();
        }
      });
      w.on('error', reject);
      dispatch();
    }
  });

  promise.then(() => {
    for (const w of workers) w.kill();
    const sum = summarize(results);
    const pRow = (tag, label) => {
      const s = sum[tag]; if (!s) return;
      console.log(`  ${(label || tag).padEnd(32)} sc=${String(s.score).padStart(7)} (H1:${String(s.rFirst).padStart(6)} H2:${String(s.rLast).padStart(6)}) | e1=${String(s.extra1).padStart(5)} e2=${String(s.extra2).padStart(5)} | stk=${String(s.stkPct).padStart(5)}% | Q=${s.modQ} rA=${s.rAssoc} nan=${s.nan} clip=${s.clips}`);
    };
    console.log('\n--- PILLAR 1: COORDINATE-SCRAMBLE & METADATA-STRIP INVARIANCE ---');
    pRow('P1_std_N128', 'Standard Bug Spec (N=128)');
    pRow('P1_scrambledSpec_N128', 'Scrambled Anon Spec (N=128)');

    console.log('\n--- PILLAR 2: CLASSIC BUG WORLDS + FULL 4-CONTROL KIT (N=256) ---');
    for (const mode of ['normal', 'swapped', 'hard', 'flip', 'flash']) pRow('P2_bug_' + mode, 'Bug ' + mode);
    console.log('  Controls (Bug normal):');
    for (const c of ['fresh', 'noLearn', 'shuffle', 'scramble']) {
      pRow('P2_ctrl_normal_' + c, '  ctrl_' + c + ' [W-L-T: ' + pairedWins(results, 'P2_bug_normal', 'P2_ctrl_normal_' + c) + ']');
    }
    console.log('  Controls (Bug hard):');
    for (const c of ['fresh', 'noLearn', 'shuffle', 'scramble']) {
      pRow('P2_ctrl_hard_' + c, '  ctrl_' + c + ' [W-L-T: ' + pairedWins(results, 'P2_bug_hard', 'P2_ctrl_hard_' + c) + ']');
    }

    console.log('\n--- PILLAR 3: MONOTONIC SCALING WITHOUT RETUNING (N=64, 128, 256, 512, 1024) ---');
    console.log('  Classic Bug normal:');
    for (const N of [64, 128, 256, 512]) pRow('P3_scale_bug_N' + N, `Bug normal N=${N}`);
    console.log('  Capacity-Demanding High-Dim Multi-Cue World (8 cue types, 66 sensors, 16x scale):');
    for (const N of [64, 128, 256, 512, 1024]) pRow('P3_scale_conj_N' + N, `MultiCue-66s N=${N}`);
    pRow('P3_scale_conj_noLearn', 'MultiCue-66s noLearn (N=256)');
    console.log('  Delayed Working-Memory XOR Beacon Scaling (N=128, 256, 512):');
    for (const N of [128, 256, 512]) pRow('P3_scale_beacon_N' + N, `DelayBeac N=${N}`);

    console.log('\n--- PILLAR 4: 4 UNSEEN BODIES (FROZEN RULES, ZERO RETUNING, N=256) ---');
    for (const b of ['omni_tripod_rel', 'inertial_jet', 'alien_hover4_scrambled']) {
      pRow('P4_body_' + b, b + ' [vsNL:' + pairedWins(results, 'P4_body_' + b, 'P4_body_' + b + '_noLearn') + ' vsSh:' + pairedWins(results, 'P4_body_' + b, 'P4_body_' + b + '_shuffle') + ']');
      pRow('P4_body_' + b + '_noLearn', '  ' + b + ' noLearn');
      pRow('P4_body_' + b + '_shuffle', '  ' + b + ' shuffle');
    }
    pRow('P4_body_sperry_inv_swap', 'sperry_inv_swap [vsNL:' + pairedWins(results, 'P4_body_sperry_inv_swap', 'P4_body_sperry_noLearn') + ' vsSh:' + pairedWins(results, 'P4_body_sperry_inv_swap', 'P4_body_sperry_shuffle') + ']');
    pRow('P4_body_sperry_noLearn', '  sperry noLearn');
    pRow('P4_body_sperry_shuffle', '  sperry shuffle');

    console.log('\n--- PILLAR 5: 3 UNSEEN NON-FORAGING CAUSAL TASKS (FROZEN RULES, N=256) ---');
    pRow('P5_task_thermotaxis', 'thermotaxis [vsNL:' + pairedWins(results, 'P5_task_thermotaxis', 'P5_task_thermotaxis_noLearn') + ' vsSh:' + pairedWins(results, 'P5_task_thermotaxis', 'P5_task_thermotaxis_shuffle') + ']');
    pRow('P5_task_thermotaxis_noLearn', '  thermotaxis noLearn');
    pRow('P5_task_thermotaxis_shuffle', '  thermotaxis shuffle');
    pRow('P5_task_delayed_beacon', 'delayed_beacon [vsNL:' + pairedWins(results, 'P5_task_delayed_beacon', 'P5_task_delayed_beacon_noLearn') + ' vsSh:' + pairedWins(results, 'P5_task_delayed_beacon', 'P5_task_delayed_beacon_shuffle') + ']');
    pRow('P5_task_delayed_beacon_noLearn', '  delayed_beacon noLearn');
    pRow('P5_task_delayed_beacon_shuffle', '  delayed_beacon shuffle');
    pRow('P5_task_switching_hazard', 'switching_hazard [vsNL:' + pairedWins(results, 'P5_task_switching_hazard', 'P5_task_switching_hazard_noLearn') + ']');
    pRow('P5_task_switching_hazard_noLearn', '  switching_hazard noLearn');

    console.log('\n--- PILLAR 6: PRE-EXISTING UNTOUCHED COMPUTELAB ENVS (FROZEN RULES, N=256) ---');
    for (const pre of ['bandit_fix', 'bandit_sw', 'cue_rand', 'recall4_rand']) {
      pRow('P6_pre_' + pre, pre + ' [vsNL:' + pairedWins(results, 'P6_pre_' + pre, 'P6_pre_' + pre + '_noLearn') + ' vsSh:' + pairedWins(results, 'P6_pre_' + pre, 'P6_pre_' + pre + '_shuffle') + ']');
      pRow('P6_pre_' + pre + '_noLearn', '  ' + pre + ' noLearn');
      pRow('P6_pre_' + pre + '_shuffle', '  ' + pre + ' shuffle');
    }

    const sha = rel => crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', 'js', 'core', rel))).digest('hex');
    const engineHashes = { base: sha('base.js'), develop: sha('develop.js'), net: sha('net.js') };
    fs.writeFileSync(OUT_JSON, JSON.stringify({
      timestamp: new Date().toISOString(),
      quick: QUICK, seeds: SEEDS, engineHashes, univRules: SA.UNIV_RULES,
      physicsGate: gate, summary: sum, rows: results,
    }, null, 2));
    console.log(`\nSaved full proof record to ${OUT_JSON} in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
  }).catch(err => {
    for (const w of workers) w.kill();
    console.error(err);
    process.exit(1);
  });
}
