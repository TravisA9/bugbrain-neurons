'use strict';
// ============================================================================
// lanes/umsb/run/univ_rung5_v11_holdout.js
// STRICTLY FROZEN RUNG 5 UNSEEN HOLDOUT EXAM for Universal Modular Spiking Brain v11
//
// Evaluates frozen UMSB v11 (sc.univGrow=1, pl.univLearn=1, UNIV_RULES, 0 outcome refs)
// ONCE with ZERO retuning on 3 brand-new unseen embodied causal worlds & unseen bodies
// (ZERO overlap with Pillars 1-6, v8 holdout, or v10 holdout; ZERO delayed_beacon reskins):
//   U1. hexapod_ring_hunter     : 6-out scrambled hexagonal thruster pod (nOut=6, brand new!) +
//                                 migrating energy-ring tracking & chasing hunter-drone evasion
//   U2. wind_sail_spores        : 3-out scrambled wind-sail craft (rudderL/rudderR/sailTrim,
//                                 wind-angle-coupled sail aerodynamics!) + spore harvest & acid clouds
//   U3. xquad_phase_crystals    : 4-out scrambled diagonal X-quadcopter (45/135/225/315 deg thrusters) +
//                                 non-stationary phase-inverting crystal harvest (conjunctive crystal x phase!)
//
// Full size-matched 4-arm controls (Full, NoLearn, Shuffle, Scramble) at EVERY scale (N = 128, 256, 512)
// on Bob@Laptop's dedicated fresh block 7517..7532 (16 seeds x 3 worlds x 3 scales x 4 arms = 576 lives).
//
// Modes:
//   --gate-only : Run ONLY Q6 Physics Gate (random OU pinning, sensor SNR, non-SNN oracle). 0 SNN lives!
//   --run-once  : Run single frozen 16-seed holdout exam on 7517..7532. Refuses to overwrite existing results!
// ============================================================================

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fork } = require('child_process');

const GATE_ONLY = process.argv.includes('--gate-only');
const RUN_ONCE = process.argv.includes('--run-once');
const WORKERS = Math.max(1, Math.min(8, +(process.argv.find(a => a.startsWith('--workers=')) || '--workers=8').split('=')[1] || 8));
const SEEDS = Array.from({ length: 16 }, (_, i) => 7517 + i);
const SCALES = [128, 256, 512];
const ARMS = ['full', 'noLearn', 'shuffle', 'scramble'];
const OUT_JSON = path.join(__dirname, 'univ_rung5_v11_holdout_results.json');

function loadSA() {
  return require(path.join(__dirname, '..', 'js', 'node_load.js'))();
}

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }

function sha256Full(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function makeScramble(SA, n, seed) {
  const r = SA.mulberry32(seed >>> 0);
  const perm = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = (r() * (i + 1)) | 0;
    const t = perm[i]; perm[i] = perm[j]; perm[j] = t;
  }
  return perm;
}

// ============================================================================
// U1: HEXAPOD MIGRATING-RING TRACKING & HUNTER-DRONE EVASION (Novel 6-out Body!)
// ============================================================================
function makeHexapodRingHunter(SA) {
  const W = 540, H = 540, RING_R = 76, HUNT_R = 54;
  const nIn = 22, nOut = 6;
  const inPerm = makeScramble(SA, nIn, 0x75B00101);
  const outPerm = makeScramble(SA, nOut, 0x75B00102);
  const thrAngs = Array.from({ length: 6 }, (_, k) => k * (Math.PI / 3));
  const spec = SA.makeSpec({
    inputs: Array.from({ length: nIn }, (_, i) => ({ name: 'hx' + i, group: 'hx', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: nOut }, (_, m) => ({ name: 'hm' + m, group: 'hm', tag: 4, pos: [0, 0], bias: 3.0 })),
  });

  return {
    spec,
    create(rSeed) {
      const rng = SA.mulberry32(rSeed);
      let ax = 120 + rng() * (W - 240), ay = 120 + rng() * (H - 240), vx = 0, vy = 0;
      let rx = 110 + rng() * (W - 220), ry = 110 + rng() * (H - 220);
      let rvx = Math.cos(rng() * 6.28) * 0.9, rvy = Math.sin(rng() * 6.28) * 0.9;
      let hx = ax > W / 2 ? 70 : W - 70, hy = ay > H / 2 ? 70 : H - 70;
      let ringTicks = 0, huntHits = 0, score = 0, stuck = 0, t = 0;
      const histX = new Float32Array(30), histY = new Float32Array(30);
      const rawExt = new Float32Array(nIn);

      return {
        get state() { return { ax, ay, rx, ry, hx, hy, inPerm, outPerm }; },
        sense(ext) {
          rawExt.fill(0);
          const rdx = rx - ax, rdy = ry - ay, rd = Math.hypot(rdx, rdy);
          const rAng = Math.atan2(rdy, rdx);
          const hdx = hx - ax, hdy = hy - ay, hd = Math.hypot(hdx, hdy);
          const hAng = Math.atan2(hdy, hdx);
          for (let k = 0; k < 8; k++) {
            const sAng = k * (Math.PI * 2 / 8);
            const cR = Math.cos(rAng - sAng);
            if (cR > 0) rawExt[k] = cR * cR * (4.0 + 8.0 * Math.exp(-rd / 195));
            const cH = Math.cos(hAng - sAng);
            if (cH > 0) rawExt[8 + k] = cH * cH * (3.0 + 10.0 * Math.exp(-hd / 135));
          }
          rawExt[16] = rd < RING_R ? 10.5 : Math.max(0, 7.0 * Math.exp(-(rd - RING_R) / 90));
          rawExt[17] = hd < HUNT_R + 45 ? clamp((HUNT_R + 45 - hd) * 0.13, 0, 12) : 0;
          rawExt[18] = ax < 38 ? 11 : 0;
          rawExt[19] = ax > W - 38 ? 11 : 0;
          rawExt[20] = ay < 38 ? 11 : 0;
          rawExt[21] = ay > H - 38 ? 11 : 0;
          for (let i = 0; i < nIn; i++) ext[i] = rawExt[inPerm[i]];
        },
        act(out) {
          const rM = new Float64Array(nOut);
          for (let m = 0; m < nOut; m++) rM[outPerm[m]] = out.rates[m];
          let scale = 1 / 6;
          for (let k = 0; k < 6; k++) if (rM[k] > scale) scale = rM[k];
          let fx = 0, fy = 0;
          for (let k = 0; k < 6; k++) {
            const tk = rM[k] / scale;
            fx += tk * Math.cos(thrAngs[k]);
            fy += tk * Math.sin(thrAngs[k]);
          }
          vx = 0.72 * vx + 1.85 * fx; vy = 0.72 * vy + 1.85 * fy;
          const sp = Math.hypot(vx, vy); if (sp > 3.7) { vx *= 3.7 / sp; vy *= 3.7 / sp; }
          let nx = ax + vx, ny = ay + vy, bumped = 0;
          if (nx < 16 || nx > W - 16) { bumped = 1; nx = clamp(nx, 16, W - 16); vx *= -0.4; }
          if (ny < 16 || ny > H - 16) { bumped = 1; ny = clamp(ny, 16, H - 16); vy *= -0.4; }
          ax = nx; ay = ny;

          rx += rvx; ry += rvy;
          if (rx < 90 || rx > W - 90) rvx = -rvx;
          if (ry < 90 || ry > H - 90) rvy = -rvy;

          const hdx = ax - hx, hdy = ay - hy, hd0 = Math.hypot(hdx, hdy) + 1e-6;
          hx = clamp(hx + 1.48 * (hdx / hd0), 20, W - 20);
          hy = clamp(hy + 1.48 * (hdy / hd0), 20, H - 20);

          const h = t % 30;
          if (t >= 30) { const ddx = ax - histX[h], ddy = ay - histY[h]; if (ddx * ddx + ddy * ddy < 64) stuck++; }
          histX[h] = ax; histY[h] = ay;

          const rd = Math.hypot(rx - ax, ry - ay);
          const hd = Math.hypot(hx - ax, hy - ay);
          let pos = 0, neg = 0;
          if (hd < HUNT_R) {
            huntHits++; neg = 0.16; score -= 0.14;
            hx = clamp(hx - 18 * (hdx / hd0), 20, W - 20);
            hy = clamp(hy - 18 * (hdy / hd0), 20, H - 20);
          } else if (rd < RING_R) {
            ringTicks++; pos = 0.15; score += 0.14;
          }
          t++;
          return { pos, neg, pain: bumped };
        },
        summary() { return { score: +score.toFixed(2), extra1: ringTicks, extra2: huntHits, stuck }; },
      };
    },
  };
}

// ============================================================================
// U2: WIND-SAIL CRAFT SPORE HARVEST & ACID CLOUD AVOIDANCE (Novel Sail Aerodynamics!)
// ============================================================================
// Body: 3 scrambled outputs [rudderL, rudderR, sailTrim]. Forward thrust couples to
//       relative wind angle + sail trim (reaches max speed on beam reach, slows head-to-wind,
//       plus gentle downwind leeward drift!).
// Task: Harvest 14 glowing nectar spores (+1.2) while avoiding 18 drifting acid clouds (-1.5).
//       Random sailing hits more clouds than spores -> NEGATIVE baseline!
function makeWindSailSpores(SA) {
  const W = 580, H = 480, SPORE_R = 22, CLOUD_R = 24;
  const nIn = 24, nOut = 3;
  const inPerm = makeScramble(SA, nIn, 0x75B00201);
  const outPerm = makeScramble(SA, nOut, 0x75B00202);
  const spec = SA.makeSpec({
    inputs: Array.from({ length: nIn }, (_, i) => ({ name: 'ws' + i, group: 'ws', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: nOut }, (_, m) => ({ name: 'wm' + m, group: 'wm', tag: 4, pos: [0, 0], bias: 3.0 })),
  });

  return {
    spec,
    create(rSeed) {
      const rng = SA.mulberry32(rSeed);
      let ax = 100 + rng() * (W - 200), ay = 100 + rng() * (H - 200), angle = rng() * Math.PI * 2, speed = 1.6;
      const windPhase = rng() * Math.PI * 2;
      const spawnFar = (minD) => {
        let x, y;
        do { x = 40 + rng() * (W - 80); y = 40 + rng() * (H - 80); } while (Math.hypot(x - ax, y - ay) < minD);
        return { x, y };
      };
      const spores = Array.from({ length: 14 }, () => spawnFar(50));
      const clouds = Array.from({ length: 18 }, () => spawnFar(55));
      let nSpore = 0, nCloud = 0, score = 0, stuck = 0, t = 0;
      const histX = new Float32Array(30), histY = new Float32Array(30);
      const rawExt = new Float32Array(nIn);

      return {
        get state() { return { ax, ay, angle, spores, clouds, windPhase, t, inPerm, outPerm }; },
        sense(ext) {
          rawExt.fill(0);
          // 8 egocentric nearest-spore sensors (0..7)
          let ns = spores[0], nsd = 1e9;
          for (const s of spores) { const d = Math.hypot(s.x - ax, s.y - ay); if (d < nsd) { nsd = d; ns = s; } }
          const relS = Math.atan2(ns.y - ay, ns.x - ax) - angle;
          for (let k = 0; k < 8; k++) {
            const c = Math.cos(relS - k * (Math.PI * 2 / 8));
            if (c > 0) rawExt[k] = c * c * (3.5 + 9.0 * Math.exp(-nsd / 160));
          }
          // 8 egocentric nearest-cloud sensors (8..15)
          let nc = clouds[0], ncd = 1e9;
          for (const cl of clouds) { const d = Math.hypot(cl.x - ax, cl.y - ay); if (d < ncd) { ncd = d; nc = cl; } }
          const relC = Math.atan2(nc.y - ay, nc.x - ax) - angle;
          for (let k = 0; k < 8; k++) {
            const c = Math.cos(relC - k * (Math.PI * 2 / 8));
            if (c > 0) rawExt[8 + k] = c * c * (2.5 + 10.5 * Math.exp(-ncd / 110));
          }
          // 4 egocentric wind-vector sensors (16..19): cos+, cos-, sin+, sin-
          const wAng = windPhase + t * 0.003;
          const relW = wAng - angle;
          const cw = Math.cos(relW), sw = Math.sin(relW);
          rawExt[16] = cw > 0 ? cw * 8.5 : 0;
          rawExt[17] = cw < 0 ? -cw * 8.5 : 0;
          rawExt[18] = sw > 0 ? sw * 8.5 : 0;
          rawExt[19] = sw < 0 ? -sw * 8.5 : 0;
          // 4 cardinal wall proximity sensors (20..23)
          rawExt[20] = ax < 40 ? 11 : 0;
          rawExt[21] = ax > W - 40 ? 11 : 0;
          rawExt[22] = ay < 40 ? 11 : 0;
          rawExt[23] = ay > H - 40 ? 11 : 0;
          for (let i = 0; i < nIn; i++) ext[i] = rawExt[inPerm[i]];
        },
        act(out) {
          const rM = new Float64Array(nOut);
          for (let m = 0; m < nOut; m++) rM[outPerm[m]] = out.rates[m];
          const scale = Math.max(0.18, rM[0], rM[1], rM[2]);
          const rL = rM[0] / scale, rR = rM[1] / scale, trim = rM[2] / scale;
          angle += (rR - rL) * 0.16;
          const wAng = windPhase + t * 0.003;
          const relW = wAng - angle;
          // Sail aerodynamics: beam reach (|sin| high) + tailwind catch gives strong drive; head-to-wind slows
          const sailCatch = 0.55 + 0.45 * Math.abs(Math.sin(relW)) + 0.25 * Math.max(0, Math.cos(relW));
          const targetSpd = (1.1 + 1.8 * trim) * sailCatch;
          speed = 0.78 * speed + 0.22 * targetSpd;
          const leeX = 0.35 * Math.cos(wAng), leeY = 0.35 * Math.sin(wAng);
          let nx = ax + Math.cos(angle) * speed + leeX;
          let ny = ay + Math.sin(angle) * speed + leeY;
          let bumped = 0;
          if (nx < 16 || nx > W - 16) { bumped = 1; nx = clamp(nx, 16, W - 16); angle = Math.PI - angle + (rng() - 0.5) * 0.2; }
          if (ny < 16 || ny > H - 16) { bumped = 1; ny = clamp(ny, 16, H - 16); angle = -angle + (rng() - 0.5) * 0.2; }
          ax = nx; ay = ny;

          const h = t % 30;
          if (t >= 30) { const ddx = ax - histX[h], ddy = ay - histY[h]; if (ddx * ddx + ddy * ddy < 64) stuck++; }
          histX[h] = ax; histY[h] = ay;

          let pos = 0, neg = 0;
          for (const s of spores) {
            if (Math.hypot(s.x - ax, s.y - ay) < SPORE_R) {
              nSpore++; pos += 1.2; score += 1.2;
              const p = spawnFar(85); s.x = p.x; s.y = p.y;
            }
          }
          for (const cl of clouds) {
            if (Math.hypot(cl.x - ax, cl.y - ay) < CLOUD_R) {
              nCloud++; neg += 1.5; score -= 1.5;
              const p = spawnFar(95); cl.x = p.x; cl.y = p.y;
            }
          }
          t++;
          return { pos, neg, pain: bumped };
        },
        summary() { return { score: +score.toFixed(2), extra1: nSpore, extra2: nCloud, stuck }; },
      };
    },
  };
}

// ============================================================================
// U3: DIAGONAL X-QUADCOPTER PHASE-INVERTING CRYSTAL HARVEST (Conjunctive Causal World!)
// ============================================================================
// Body: 4 diagonal thrusters at 45, 135, 225, 315 deg (nOut=4, scrambled, momentum physics).
// Task: 14 Alpha crystals & 14 Beta crystals. A global Phase Beacon flips polarity every 375 ticks
//       (4 phase switches per round!):
//         - Phase 0: Alpha = +1.4, Beta = -1.6
//         - Phase 1: Alpha = -1.6, Beta = +1.4
//       Linear sensory-to-motor reflexes average to NEGATIVE across phase switches!
//       Only conjunctive Stage-2 (crystal_direction x phase_context) learning solves it positively!
function makeXQuadPhaseCrystals(SA) {
  const W = 540, H = 540, CR_R = 23;
  const nIn = 22, nOut = 4;
  const inPerm = makeScramble(SA, nIn, 0x75B00301);
  const outPerm = makeScramble(SA, nOut, 0x75B00302);
  const thrAngs = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
  const spec = SA.makeSpec({
    inputs: Array.from({ length: nIn }, (_, i) => ({ name: 'xq' + i, group: 'xq', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: nOut }, (_, m) => ({ name: 'xm' + m, group: 'xm', tag: 4, pos: [0, 0], bias: 3.0 })),
  });

  return {
    spec,
    create(rSeed) {
      const rng = SA.mulberry32(rSeed);
      let ax = 120 + rng() * (W - 240), ay = 120 + rng() * (H - 240), vx = 0, vy = 0;
      const spawnFar = (minD) => {
        let x, y;
        do { x = 40 + rng() * (W - 80); y = 40 + rng() * (H - 80); } while (Math.hypot(x - ax, y - ay) < minD);
        return { x, y };
      };
      const alphas = Array.from({ length: 12 }, () => spawnFar(55));
      const betas = Array.from({ length: 12 }, () => spawnFar(55));
      const startPhase = (rng() < 0.5) ? 0 : 1;
      let goodHits = 0, badHits = 0, score = 0, stuck = 0, t = 0;
      const histX = new Float32Array(30), histY = new Float32Array(30);
      const rawExt = new Float32Array(nIn);

      return {
        get state() { return { ax, ay, alphas, betas, phase: (startPhase + Math.floor(t / 375)) % 2, inPerm, outPerm }; },
        sense(ext) {
          rawExt.fill(0);
          const phase = (startPhase + Math.floor(t / 375)) % 2;
          // 8 directional nearest-Alpha sensors (0..7)
          let na = alphas[0], nad = 1e9;
          for (const a of alphas) { const d = Math.hypot(a.x - ax, a.y - ay); if (d < nad) { nad = d; na = a; } }
          const aAng = Math.atan2(na.y - ay, na.x - ax);
          for (let k = 0; k < 8; k++) {
            const c = Math.cos(aAng - k * (Math.PI * 2 / 8));
            if (c > 0) rawExt[k] = c * c * (3.5 + 9.0 * Math.exp(-nad / 150));
          }
          // 8 directional nearest-Beta sensors (8..15)
          let nb = betas[0], nbd = 1e9;
          for (const b of betas) { const d = Math.hypot(b.x - ax, b.y - ay); if (d < nbd) { nbd = d; nb = b; } }
          const bAng = Math.atan2(nb.y - ay, nb.x - ax);
          for (let k = 0; k < 8; k++) {
            const c = Math.cos(bAng - k * (Math.PI * 2 / 8));
            if (c > 0) rawExt[8 + k] = c * c * (3.5 + 9.0 * Math.exp(-nbd / 150));
          }
          // 2 binary Phase Context sensors (16..17)
          rawExt[16] = phase === 0 ? 10.0 : 0;
          rawExt[17] = phase === 1 ? 10.0 : 0;
          // 4 cardinal wall sensors (18..21)
          rawExt[18] = ax < 38 ? 11 : 0;
          rawExt[19] = ax > W - 38 ? 11 : 0;
          rawExt[20] = ay < 38 ? 11 : 0;
          rawExt[21] = ay > H - 38 ? 11 : 0;
          for (let i = 0; i < nIn; i++) ext[i] = rawExt[inPerm[i]];
        },
        act(out) {
          const rM = new Float64Array(nOut);
          for (let m = 0; m < nOut; m++) rM[outPerm[m]] = out.rates[m];
          let scale = 1 / 6;
          for (let k = 0; k < 4; k++) if (rM[k] > scale) scale = rM[k];
          let fx = 0, fy = 0;
          for (let k = 0; k < 4; k++) {
            const tk = rM[k] / scale;
            fx += tk * Math.cos(thrAngs[k]);
            fy += tk * Math.sin(thrAngs[k]);
          }
          vx = 0.74 * vx + 1.85 * fx; vy = 0.74 * vy + 1.85 * fy;
          const sp = Math.hypot(vx, vy); if (sp > 3.7) { vx *= 3.7 / sp; vy *= 3.7 / sp; }
          let nx = ax + vx, ny = ay + vy, bumped = 0;
          if (nx < 16 || nx > W - 16) { bumped = 1; nx = clamp(nx, 16, W - 16); vx *= -0.45; }
          if (ny < 16 || ny > H - 16) { bumped = 1; ny = clamp(ny, 16, H - 16); vy *= -0.45; }
          ax = nx; ay = ny;

          const h = t % 30;
          if (t >= 30) { const ddx = ax - histX[h], ddy = ay - histY[h]; if (ddx * ddx + ddy * ddy < 64) stuck++; }
          histX[h] = ax; histY[h] = ay;

          const phase = (startPhase + Math.floor(t / 375)) % 2;
          let pos = 0, neg = 0;
          for (const a of alphas) {
            if (Math.hypot(a.x - ax, a.y - ay) < CR_R) {
              if (phase === 0) { goodHits++; pos += 1.5; score += 1.5; }
              else { badHits++; neg += 1.8; score -= 1.8; }
              const p = spawnFar(85); a.x = p.x; a.y = p.y;
            }
          }
          for (const b of betas) {
            if (Math.hypot(b.x - ax, b.y - ay) < CR_R) {
              if (phase === 1) { goodHits++; pos += 1.5; score += 1.5; }
              else { badHits++; neg += 1.8; score -= 1.8; }
              const p = spawnFar(85); b.x = p.x; b.y = p.y;
            }
          }
          t++;
          return { pos, neg, pain: bumped };
        },
        summary() { return { score: +score.toFixed(2), extra1: goodHits, extra2: badHits, stuck }; },
      };
    },
  };
}

// ============================================================================
// Q6 MANDATORY PHYSICS GATE (0 SNN LIVES!)
// ============================================================================
function runPhysicsGate(SA) {
  const worlds = [
    {
      name: 'U1_hexapod_ring_hunter', factory: makeHexapodRingHunter(SA), rounds: 4, ticks: 1500,
      oracle(task, out) {
        const s = task.state, nOut = out.rates.length;
        const rdx = s.rx - s.ax, rdy = s.ry - s.ay, rd = Math.hypot(rdx, rdy) + 1e-6;
        const hdx = s.ax - s.hx, hdy = s.ay - s.hy, hd = Math.hypot(hdx, hdy) + 1e-6;
        const evW = hd < 115 ? 2.5 : 0.4;
        const want = Math.atan2(rdy / rd + evW * (hdy / hd), rdx / rd + evW * (hdx / hd));
        const raw = new Float64Array(nOut);
        for (let k = 0; k < 6; k++) raw[k] = 0.05 + 0.35 * Math.max(0, Math.cos(want - k * (Math.PI / 3)));
        for (let m = 0; m < nOut; m++) out.rates[m] = raw[s.outPerm[m]];
      },
    },
    {
      name: 'U2_wind_sail_spores', factory: makeWindSailSpores(SA), rounds: 4, ticks: 1500,
      oracle(task, out) {
        const s = task.state, nOut = out.rates.length;
        let ns = s.spores[0], nsd = 1e9;
        for (const sp of s.spores) { const d = Math.hypot(sp.x - s.ax, sp.y - s.ay); if (d < nsd) { nsd = d; ns = sp; } }
        let tx = (ns.x - s.ax) / (nsd + 1e-6), ty = (ns.y - s.ay) / (nsd + 1e-6);
        for (const cl of s.clouds) {
          const d = Math.hypot(s.ax - cl.x, s.ay - cl.y);
          if (d < 65) { tx += 2.6 * (s.ax - cl.x) / (d + 1e-6); ty += 2.6 * (s.ay - cl.y) / (d + 1e-6); }
        }
        let diff = Math.atan2(ty, tx) - s.angle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const raw = new Float64Array(nOut);
        raw[0] = diff < -0.1 ? 0.35 : 0.12;
        raw[1] = diff > 0.1 ? 0.35 : 0.12;
        raw[2] = 0.35;
        for (let m = 0; m < nOut; m++) out.rates[m] = raw[s.outPerm[m]];
      },
    },
    {
      name: 'U3_xquad_phase_crystals', factory: makeXQuadPhaseCrystals(SA), rounds: 4, ticks: 1500,
      oracle(task, out) {
        const s = task.state, nOut = out.rates.length;
        const goods = s.phase === 0 ? s.alphas : s.betas;
        const bads = s.phase === 0 ? s.betas : s.alphas;
        let ng = goods[0], ngd = 1e9;
        for (const g of goods) { const d = Math.hypot(g.x - s.ax, g.y - s.ay); if (d < ngd) { ngd = d; ng = g; } }
        let tx = (ng.x - s.ax) / (ngd + 1e-6), ty = (ng.y - s.ay) / (ngd + 1e-6);
        for (const b of bads) {
          const d = Math.hypot(s.ax - b.x, s.ay - b.y);
          if (d < 80) { tx += 3.2 * (s.ax - b.x) / (d + 1e-6); ty += 3.2 * (s.ay - b.y) / (d + 1e-6); }
        }
        const want = Math.atan2(ty, tx);
        const thrAngs = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
        const raw = new Float64Array(nOut);
        for (let k = 0; k < 4; k++) raw[k] = 0.04 + 0.38 * Math.max(0, Math.cos(want - thrAngs[k]));
        for (let m = 0; m < nOut; m++) out.rates[m] = raw[s.outPerm[m]];
      },
    },
  ];

  const report = [];
  for (const w of worlds) {
    const spec = w.factory.spec, nIn = spec.nIn, nOut = spec.nOut;
    const ext = new Float32Array(nIn);
    const out = { rates: new Float64Array(nOut), spikes: new Uint16Array(nOut), input: new Float64Array(nOut) };
    const sMin = new Float64Array(nIn).fill(1e9), sMax = new Float64Array(nIn).fill(-1e9);

    let randScore = 0, randStuck = 0, oracScore = 0;
    const rng = SA.mulberry32(0xCA5EB001);
    const ou = new Float64Array(nOut);
    for (let r = 0; r < w.rounds; r++) {
      const task = w.factory.create(65001 + r * 97);
      ou.fill(0);
      for (let t = 0; t < w.ticks; t++) {
        ext.fill(0); task.sense(ext);
        for (let i = 0; i < nIn; i++) { if (ext[i] < sMin[i]) sMin[i] = ext[i]; if (ext[i] > sMax[i]) sMax[i] = ext[i]; }
        for (let m = 0; m < nOut; m++) { ou[m] = 0.85 * ou[m] + 0.12 * (rng() * 2 - 1); out.rates[m] = clamp(0.18 + ou[m], 0.02, 0.45); }
        task.act(out);
      }
      const st = task.summary();
      randScore += st.score; randStuck += st.stuck;
    }
    for (let r = 0; r < w.rounds; r++) {
      const task = w.factory.create(65001 + r * 97);
      for (let t = 0; t < w.ticks; t++) {
        ext.fill(0); task.sense(ext);
        for (let i = 0; i < nIn; i++) { if (ext[i] < sMin[i]) sMin[i] = ext[i]; if (ext[i] > sMax[i]) sMax[i] = ext[i]; }
        w.oracle(task, out);
        task.act(out);
      }
      oracScore += task.summary().score;
    }
    let activeSens = 0;
    for (let i = 0; i < nIn; i++) if (sMax[i] - sMin[i] > 0.5) activeSens++;
    const stkPct = 100 * randStuck / (w.rounds * w.ticks);
    const pass = (stkPct < 15.0) && (oracScore > randScore + 25.0) && (activeSens >= Math.floor(nIn * 0.85)) && (randScore < 5.0);
    report.push({
      name: w.name, nIn, nOut,
      randScore: +randScore.toFixed(2),
      randStkPct: +stkPct.toFixed(1),
      oracleScore: +oracScore.toFixed(2),
      activeSens: `${activeSens}/${nIn}`,
      pass,
    });
  }
  return report;
}

// ============================================================================
// FROZEN UMSB v11 RUNNER WITH SIZE-MATCHED 4-ARM CONTROLS
// ============================================================================
function scrambleBrainWiring(SA, brain, seed) {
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
      for (let i = pool.length - 1; i > 0; i--) { const j = (r() * (i + 1)) | 0; const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp; }
      for (let e = 0; e < edges.length && e < pool.length; e++) {
        const post = pool[e];
        W2[pre * N + post] = edges[e].w;
        P2[pre * N + post] = edges[e].p;
      }
    }
  }
  return Object.assign({}, brain, { W: W2, P: P2 });
}

function makeWorldByName(SA, name) {
  if (name === 'U1_hexapod_ring_hunter') return makeHexapodRingHunter(SA);
  if (name === 'U2_wind_sail_spores') return makeWindSailSpores(SA);
  if (name === 'U3_xquad_phase_crystals') return makeXQuadPhaseCrystals(SA);
  throw new Error('Unknown holdout world: ' + name);
}

function runHoldoutLife(SA, job) {
  const { worldName, univN, seed, rounds, ticks, arm } = job;
  const wf = makeWorldByName(SA, worldName);
  const spec = wf.spec;
  const prevPlast = SA.params.plasticity;
  SA.params.plasticity = arm !== 'noLearn';

  const genome = { kind: 'cell', seed: seed >>> 0, sc: { univGrow: 1, univN }, pl: Object.assign(SA.defaultPlasticity(), { univLearn: 1 }) };
  let brain = SA.growCell(genome, { seed, spec });
  if (arm === 'scramble') brain = scrambleBrainWiring(SA, brain, seed);

  const makeNet = () => new SA.SpikingNet(brain);
  let net = makeNet();
  const o0 = brain.nIn + brain.nHid, nOut = brain.nOut;
  const out = { rates: new Float64Array(nOut), spikes: new Uint16Array(nOut), input: new Float64Array(nOut) };

  let totScore = 0, rFirst = 0, rLast = 0, totExtra1 = 0, totExtra2 = 0, totStuck = 0, totTicks = 0;
  const half = Math.floor(rounds / 2);

  for (let rnd = 0; rnd < rounds; rnd++) {
    if (arm === 'noLearn') net = makeNet();
    const rSeed = (seed * 1009 + rnd * 97 + 13) >>> 0;
    const task = wf.create(rSeed);
    let shufEvs = null;
    if (arm === 'shuffle') {
      const rngP = SA.mulberry32((rSeed ^ 0x91e10da5) >>> 0);
      const dryNet = makeNet();
      dryNet.ws.set(net.ws);
      const dryTask = wf.create(rSeed);
      const dryOut = { rates: new Float64Array(nOut), spikes: new Uint16Array(nOut), input: new Float64Array(nOut) };
      shufEvs = new Array(ticks);
      const prevP2 = SA.params.plasticity; SA.params.plasticity = false;
      for (let t = 0; t < ticks; t++) {
        dryNet.ext.fill(0); dryTask.sense(dryNet.ext);
        for (let m = 0; m < nOut; m++) { dryNet.ext[o0 + m] = spec.outputs[m].bias; dryOut.spikes[m] = 0; }
        for (let s = 0; s < SA.params.substeps; s++) { dryNet.step(); for (let m = 0; m < nOut; m++) dryOut.spikes[m] += dryNet.spiked[o0 + m]; }
        for (let m = 0; m < nOut; m++) dryOut.rates[m] = dryNet.rate(o0 + m);
        const ev = dryTask.act(dryOut) || {};
        shufEvs[t] = [ev.pos || 0, ev.neg || 0, ev.pain || 0];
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
        net.modulate(se[0], se[1], se[2], false);
      } else {
        net.modulate(ev.pos || 0, ev.neg || 0, ev.pain || 0, false);
      }
    }
    const st = task.summary();
    totScore += st.score;
    totExtra1 += st.extra1 || 0;
    totExtra2 += st.extra2 || 0;
    totStuck += st.stuck || 0;
    totTicks += ticks;
    if (rnd < half) rFirst += st.score; else rLast += st.score;
  }

  SA.params.plasticity = prevPlast;
  const U = net.univ;
  let meanA = 0;
  for (let a = 0; a < U.nA; a++) meanA += U.rSlow[U.assocList[a]];
  return Object.assign({}, job, {
    score: +totScore.toFixed(2),
    rFirst: +rFirst.toFixed(2),
    rLast: +rLast.toFixed(2),
    extra1: +totExtra1.toFixed(1),
    extra2: +totExtra2.toFixed(1),
    stkPct: +(100 * totStuck / Math.max(1, totTicks)).toFixed(1),
    modQ: brain.univMeta.modularityQ,
    rAssoc: +(meanA / Math.max(1, U.nA)).toFixed(4),
    nan: U.nanCount,
    clips: U.hardClips,
  });
}

if (process.argv[2] === '--worker') {
  const SA = loadSA();
  process.on('message', msg => {
    if (msg.type === 'job') {
      try {
        const res = runHoldoutLife(SA, msg.job);
        process.send({ type: 'done', res });
      } catch (err) {
        process.send({ type: 'err', err: err.stack || String(err) });
      }
    } else if (msg.type === 'exit') process.exit(0);
  });
} else {
  const SA = loadSA();
  const coreDir = path.join(__dirname, '..', 'js', 'core');
  const engineHashes = {
    base: sha256Full(path.join(coreDir, 'base.js')),
    develop: sha256Full(path.join(coreDir, 'develop.js')),
    net: sha256Full(path.join(coreDir, 'net.js')),
  };
  console.log('=== FROZEN RUNG 5 UNSEEN HOLDOUT EXAM (UMSB v11, SIZE-MATCHED 4-ARM CONTROLS) ===');
  console.log('Frozen Engine SHA-256:', JSON.stringify(engineHashes));
  console.log('Frozen UNIV_RULES:', JSON.stringify(SA.UNIV_RULES));

  console.log('\n--- Q6 MANDATORY PHYSICS GATE (0 SNN LIVES) ---');
  const gate = runPhysicsGate(SA);
  let allPass = true;
  for (const g of gate) {
    if (!g.pass) allPass = false;
    console.log(`  [${g.pass ? 'PASS' : 'FAIL'}] ${g.name.padEnd(28)} nIn=${String(g.nIn).padStart(2)} nOut=${g.nOut} | rand=${String(g.randScore).padStart(7)} (stk=${g.randStkPct}%) | oracle=${String(g.oracleScore).padStart(7)} | sens=${g.activeSens}`);
  }
  if (!allPass) {
    console.error('ABORT: Physics Gate failed!');
    process.exit(1);
  }
  if (GATE_ONLY) {
    console.log('\n[GATE-ONLY MODE] All 3 brand-new unseen worlds PASSED Q6 Physics Gate. 0 SNN lives run.');
    process.exit(0);
  }
  if (!RUN_ONCE) {
    console.error('Specify --gate-only or --run-once.');
    process.exit(1);
  }
  if (fs.existsSync(OUT_JSON)) {
    console.error(`ABORT: ${OUT_JSON} already exists! Frozen holdout exam is single-shot.`);
    process.exit(1);
  }

  const WORLDS = ['U1_hexapod_ring_hunter', 'U2_wind_sail_spores', 'U3_xquad_phase_crystals'];
  const jobs = [];
  for (const worldName of WORLDS) {
    for (const univN of SCALES) {
      for (const arm of ARMS) {
        const tag = `${worldName}_N${univN}_${arm}`;
        for (const seed of SEEDS) {
          jobs.push({ tag, worldName, univN, seed, rounds: 8, ticks: 1500, arm });
        }
      }
    }
  }

  console.log(`\nLaunching ${jobs.length} frozen holdout SNN lives (seeds ${SEEDS[0]}..${SEEDS[SEEDS.length - 1]}) across ${WORKERS} workers...`);
  const t0 = Date.now();
  const results = [];
  let next = 0, done = 0;
  for (let w = 0; w < WORKERS; w++) {
    const child = fork(__filename, ['--worker']);
    const sendNext = () => {
      if (next < jobs.length) child.send({ type: 'job', job: jobs[next++] });
      else child.send({ type: 'exit' });
    };
    child.on('message', msg => {
      if (msg.type === 'err') { console.error(msg.err); process.exit(1); }
      results.push(msg.res);
      done++;
      if (done % 48 === 0 || done === jobs.length) {
        console.log(`  progress: ${done}/${jobs.length} lives (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
      }
      sendNext();
      if (done === jobs.length) finish();
    });
    sendNext();
  }

  function pairedWLT(tagA, tagB) {
    const mapA = new Map(results.filter(r => r.tag === tagA).map(r => [r.seed, r.score]));
    const mapB = new Map(results.filter(r => r.tag === tagB).map(r => [r.seed, r.score]));
    let w = 0, l = 0, t = 0;
    for (const [s, a] of mapA) { const b = mapB.get(s); if (b == null) continue; if (a > b) w++; else if (a < b) l++; else t++; }
    return `${w}-${l}-${t}`;
  }

  function finish() {
    const byTag = {};
    for (const r of results) (byTag[r.tag] = byTag[r.tag] || []).push(r);
    const summary = {};
    for (const [tag, arr] of Object.entries(byTag)) {
      const m = fn => arr.reduce((a, x) => a + fn(x), 0) / arr.length;
      summary[tag] = {
        n: arr.length,
        score: +m(x => x.score).toFixed(2),
        rFirst: +m(x => x.rFirst).toFixed(2),
        rLast: +m(x => x.rLast).toFixed(2),
        extra1: +m(x => x.extra1).toFixed(1),
        extra2: +m(x => x.extra2).toFixed(1),
        stkPct: +m(x => x.stkPct).toFixed(1),
        modQ: +m(x => x.modQ).toFixed(3),
        rAssoc: +m(x => x.rAssoc).toFixed(4),
        nan: arr.reduce((a, x) => a + x.nan, 0),
        clips: arr.reduce((a, x) => a + x.clips, 0),
      };
    }

    console.log('\n=== FROZEN RUNG 5 UNSEEN HOLDOUT RESULTS (UMSB v11, 16 FRESH SEEDS 7517..7532) ===');
    for (const w of WORLDS) {
      console.log(`\n--- ${w} ---`);
      for (const N of SCALES) {
        const fTag = `${w}_N${N}_full`;
        const f = summary[fTag];
        const nl = summary[`${w}_N${N}_noLearn`];
        const sh = summary[`${w}_N${N}_shuffle`];
        const sc = summary[`${w}_N${N}_scramble`];
        console.log(
          `  N=${String(N).padEnd(3)} Full=${f.score.toFixed(2).padStart(7)} (H1=${f.rFirst.toFixed(2).padStart(7)} H2=${f.rLast.toFixed(2).padStart(7)} stk=${f.stkPct}% Q=${f.modQ} rA=${f.rAssoc}) | ` +
          `NL=${nl.score.toFixed(2).padStart(7)} [${pairedWLT(fTag, `${w}_N${N}_noLearn`)}] | ` +
          `Shuf=${sh.score.toFixed(2).padStart(7)} [${pairedWLT(fTag, `${w}_N${N}_shuffle`)}] | ` +
          `Scram=${sc.score.toFixed(2).padStart(7)} [${pairedWLT(fTag, `${w}_N${N}_scramble`)}] | nan=${f.nan} clips=${f.clips}`
        );
      }
    }

    fs.writeFileSync(OUT_JSON, JSON.stringify({
      timestamp: new Date().toISOString(),
      seeds: SEEDS, scales: SCALES, arms: ARMS,
      engineHashes, univRules: SA.UNIV_RULES,
      physicsGate: gate, summary, rows: results,
    }, null, 2));
    console.log(`\nSaved frozen holdout record to ${OUT_JSON} in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
  }
}
