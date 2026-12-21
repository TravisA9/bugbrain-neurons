'use strict';
// ============================================================================
// bugexp/run/univ_rung5_holdout.js
// STRICTLY FROZEN RUNG 5 UNSEEN HOLDOUT EXAM for Universal Modular Spiking Brain
//
// Evaluates frozen UMSB (sc.univGrow=1, pl.univLearn=1, UNIV_RULES) ONCE with
// ZERO retuning on 3 brand-new unseen embodied worlds/bodies not in Pillars 1-6:
//   H1. rudder_glider_harvest   : 3-out scrambled Ackermann/rudder glider +
//                                 2-phase state-dependent cargo harvest & delivery
//   H2. pentapod_predator_orb   : 5-out scrambled pentagonal star-pod (novel nOut=5!) +
//                                 simultaneous chasing predator evasion & moving orb tracking
//   H3. delayed_3cue_sled       : 4-out scrambled viscous drift-sled +
//                                 3-cue delayed working-memory matching across 3 permuted beacons
//
// Modes:
//   --gate-only   : Run ONLY Pillar 0 Physics Gate (random OU pinning, sensor SNR, oracle).
//                   Touches ZERO SNNs and ZERO holdout seeds!
//   --run-once    : Run the single frozen 16-seed holdout exam (seeds 7201..7216, 240 SNN lives:
//                   Full N=128/256/512 + paired NoLearn N=256 + paired Shuffle N=256).
//                   Refuses to overwrite an existing results file unless explicitly absent.
// ============================================================================

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fork } = require('child_process');

const GATE_ONLY = process.argv.includes('--gate-only');
const RUN_ONCE = process.argv.includes('--run-once');
const WORKERS = Math.max(1, Math.min(8, +(process.argv.find(a => a.startsWith('--workers=')) || '--workers=8').split('=')[1] || 8));
const SEEDS = Array.from({ length: 16 }, (_, i) => 7201 + i);
const OUT_JSON = path.join(__dirname, 'univ_rung5_holdout_results.json');

function loadSA() {
  return require(path.join(__dirname, '..', 'js', 'node_load.js'))();
}

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex').slice(0, 16);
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
// H1: RUDDER-GLIDER TWO-PHASE CARGO HARVESTER (Novel 3-out Glider + State-Dependent Task)
// ============================================================================
// Body: 3 scrambled outputs [throttle, rudderL, rudderR]. Forward glide inertia +
//       velocity-coupled rudder steering (completely unlike diff-drive/omni/hover!).
// Task: 2-phase causal cycle:
//   - carrying == 0: touch Energy Beacon (type 1) -> pick up cargo (+1.0, carrying = 1)
//   - carrying == 1: touch Delivery Dock (type 2) -> deliver cargo (+2.0, carrying = 0)
//   - touching Hazard (type 3) in either state -> damage (-1.0)
// Sensors: 7 directional eyes x 4 channels (wall, beacon, dock, hazard) + 2 cargo state
//          sensors (empty, carrying) + 2 wall-contact sensors = 32 sensors, ALL scrambled!
function makeRudderGliderHarvest(SA) {
  const W = 620, H = 460, R = 10, IR = 12, EYE_RANGE = 165, nEyes = 7;
  const eyeAngles = Array.from({ length: nEyes }, (_, k) => (k - 3) * 0.36);
  const walls = [[10, 10, 610, 10], [610, 10, 610, 450], [610, 450, 10, 450], [10, 450, 10, 10]];
  const nIn = nEyes * 4 + 4, nOut = 3;
  const inPerm = makeScramble(SA, nIn, 0x51A00101);
  const outPerm = makeScramble(SA, nOut, 0x51A00102);
  const spec = SA.makeSpec({
    inputs: Array.from({ length: nIn }, (_, i) => ({ name: 'rg' + i, group: 'rg', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: nOut }, (_, m) => ({ name: 'rm' + m, group: 'rm', tag: 4, pos: [0, 0], bias: 3.0 })),
  });
  function ptSeg2(px, py, s) {
    const dx = s[2] - s[0], dy = s[3] - s[1];
    const t = clamp(((px - s[0]) * dx + (py - s[1]) * dy) / (dx * dx + dy * dy), 0, 1);
    const ex = s[0] + t * dx - px, ey = s[1] + t * dy - py;
    return ex * ex + ey * ey;
  }
  function nearWall(x, y, r) { const r2 = r * r; for (const s of walls) if (ptSeg2(x, y, s) < r2) return true; return false; }

  return {
    spec,
    create(rSeed) {
      const rng = SA.mulberry32(rSeed);
      const items = [];
      const spawn = (type) => {
        let x, y;
        do { x = 32 + rng() * (W - 64); y = 32 + rng() * (H - 64); } while (nearWall(x, y, IR + 14));
        return { x, y, type };
      };
      for (let i = 0; i < 16; i++) items.push(spawn(1)); // Energy Beacons
      for (let i = 0; i < 16; i++) items.push(spawn(2)); // Delivery Docks
      for (let i = 0; i < 18; i++) items.push(spawn(3)); // Static Hazards
      let ax = 80 + rng() * (W - 160), ay = 80 + rng() * (H - 160), angle = rng() * Math.PI * 2;
      let speed = 1.6, carrying = 0, pickups = 0, deliveries = 0, hazards = 0, stuck = 0, t = 0;
      const histX = new Float32Array(30), histY = new Float32Array(30);
      const rawExt = new Float32Array(nIn);
      const eyes = Array.from({ length: nEyes }, () => ({ dist: EYE_RANGE, type: -1 }));
      let bumpL = 0, bumpR = 0;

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
        bumpL = bumpR = 0;
        for (const s of walls) {
          if (ptSeg2(ax, ay, s) < (R + 6) ** 2) {
            const dx = s[2] - s[0], dy = s[3] - s[1];
            const u = clamp(((ax - s[0]) * dx + (ay - s[1]) * dy) / (dx * dx + dy * dy), 0, 1);
            const rel = Math.atan2(s[1] + u * dy - ay, s[0] + u * dx - ax) - angle;
            const wRel = Math.atan2(Math.sin(rel), Math.cos(rel));
            if (wRel < 0) bumpL = 1; else bumpR = 1;
          }
        }
      }
      look();

      return {
        get state() { return { ax, ay, angle, carrying, eyes, items, inPerm, outPerm }; },
        sense(ext) {
          rawExt.fill(0);
          for (let k = 0; k < nEyes; k++) {
            const e = eyes[k];
            if (e.type >= 0) rawExt[k * 4 + e.type] = (1 - e.dist / EYE_RANGE) * 11;
          }
          rawExt[nEyes * 4 + 0] = carrying === 0 ? 9.0 : 0.0;
          rawExt[nEyes * 4 + 1] = carrying === 1 ? 9.0 : 0.0;
          rawExt[nEyes * 4 + 2] = bumpL * 14;
          rawExt[nEyes * 4 + 3] = bumpR * 14;
          for (let i = 0; i < nIn; i++) ext[i] = rawExt[inPerm[i]];
        },
        act(out) {
          const rM = new Float64Array(nOut);
          for (let m = 0; m < nOut; m++) rM[outPerm[m]] = out.rates[m];
          // Ackermann / Rudder-Glider kinematics: forward glide speed + velocity-coupled rudder turn!
          const thr = clamp(rM[0] * 5.0, 0.25, 1.35);
          speed = 0.86 * speed + 0.45 * thr;
          speed = clamp(speed, 0.9, 3.6);
          const rudder = clamp((rM[1] - rM[2]) * 5.0, -1, 1);
          angle += rudder * (0.045 + 0.085 * (speed / 3.6));
          let nx = ax + Math.cos(angle) * speed, ny = ay + Math.sin(angle) * speed, bumped = 0;
          if (!nearWall(nx, ny, R)) { ax = nx; ay = ny; }
          else {
            bumped = 1;
            if (!nearWall(nx, ay, R)) { ax = nx; angle = -angle; }
            else if (!nearWall(ax, ny, R)) { ay = ny; angle = Math.PI - angle; }
            else { angle += 0.7; }
          }
          const h = t % 30;
          if (t >= 30) { const ddx = ax - histX[h], ddy = ay - histY[h]; if (ddx * ddx + ddy * ddy < 100) stuck++; }
          histX[h] = ax; histY[h] = ay;
          let pos = 0, neg = 0;
          for (let i = 0; i < items.length; i++) {
            const it = items[i], dx = it.x - ax, dy = it.y - ay;
            if (dx * dx + dy * dy < (R + IR) ** 2) {
              if (it.type === 1 && carrying === 0) {
                carrying = 1; pickups++; pos += 1.0; items[i] = spawn(1);
              } else if (it.type === 2 && carrying === 1) {
                carrying = 0; deliveries++; pos += 2.0; items[i] = spawn(2);
              } else if (it.type === 3) {
                hazards++; neg += 1.0; items[i] = spawn(3);
              }
            }
          }
          t++; look();
          return { pos, neg, pain: bumped };
        },
        summary() {
          return { score: +(pickups + 2 * deliveries - hazards).toFixed(2), extra1: deliveries, extra2: hazards, stuck };
        },
      };
    },
  };
}

// ============================================================================
// H2: PENTAPOD PREDATOR-EVASION & MOVING-ORB TRACKING (Novel 5-out Body + Dual-Agent Task)
// ============================================================================
// Body: 5-Thruster Pentagonal Star-Pod (nOut = 5, 72 deg apart, relative-thrust holonomic,
//       ALL 5 motor indices and ALL 22 sensor indices scrambled!).
// Task: Simultaneously stay inside a moving Golden Orb (+0.12/tick when d < 68) while
//       evading an actively chasing Predator (-0.12/tick when d < 52)!
function makePentapodPredatorOrb(SA) {
  const W = 540, H = 540, R = 10, ORB_R = 68, PRED_R = 52;
  const nIn = 22, nOut = 5;
  const inPerm = makeScramble(SA, nIn, 0x51A00201);
  const outPerm = makeScramble(SA, nOut, 0x51A00202);
  const thrAngs = Array.from({ length: 5 }, (_, k) => k * (2 * Math.PI / 5));
  const spec = SA.makeSpec({
    inputs: Array.from({ length: nIn }, (_, i) => ({ name: 'pp' + i, group: 'pp', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: nOut }, (_, m) => ({ name: 'pm' + m, group: 'pm', tag: 4, pos: [0, 0], bias: 3.0 })),
  });

  return {
    spec,
    create(rSeed) {
      const rng = SA.mulberry32(rSeed);
      let ax = 120 + rng() * (W - 240), ay = 120 + rng() * (H - 240), vx = 0, vy = 0;
      let ox = 100 + rng() * (W - 200), oy = 100 + rng() * (H - 200);
      let ovx = Math.cos(rng() * 6.28) * 0.85, ovy = Math.sin(rng() * 6.28) * 0.85;
      // Spawn predator on opposite side from agent
      let px = ax > W / 2 ? 70 : W - 70, py = ay > H / 2 ? 70 : H - 70;
      let orbTicks = 0, predTicks = 0, score = 0, stuck = 0, t = 0;
      const histX = new Float32Array(30), histY = new Float32Array(30);
      const rawExt = new Float32Array(nIn);

      return {
        get state() { return { ax, ay, ox, oy, px, py, inPerm, outPerm }; },
        sense(ext) {
          rawExt.fill(0);
          const odx = ox - ax, ody = oy - ay, od = Math.hypot(odx, ody);
          const oAng = Math.atan2(ody, odx);
          const pdx = px - ax, pdy = py - ay, pd = Math.hypot(pdx, pdy);
          const pAng = Math.atan2(pdy, pdx);
          // 8 directional Golden Orb sensors (0..7)
          for (let k = 0; k < 8; k++) {
            const sAng = k * (Math.PI * 2 / 8);
            const cO = Math.cos(oAng - sAng);
            if (cO > 0) rawExt[k] = cO * cO * (4 + 8 * Math.exp(-od / 190));
            const cP = Math.cos(pAng - sAng);
            if (cP > 0) rawExt[8 + k] = cP * cP * (3 + 10 * Math.exp(-pd / 130));
          }
          // Core state sensors (16..17): inside orb / predator danger
          rawExt[16] = od < ORB_R ? 10 : Math.max(0, 7 * Math.exp(-(od - ORB_R) / 90));
          rawExt[17] = pd < PRED_R + 40 ? clamp((PRED_R + 40 - pd) * 0.14, 0, 12) : 0;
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
          // 5-thruster pentagonal star-pod with relative-thrust normalization
          let scale = 1 / 6;
          for (let k = 0; k < 5; k++) if (rM[k] > scale) scale = rM[k];
          let fx = 0, fy = 0;
          for (let k = 0; k < 5; k++) {
            const tk = rM[k] / scale;
            fx += tk * Math.cos(thrAngs[k]);
            fy += tk * Math.sin(thrAngs[k]);
          }
          vx = 0.72 * vx + 1.9 * fx; vy = 0.72 * vy + 1.9 * fy;
          const sp = Math.hypot(vx, vy); if (sp > 3.6) { vx *= 3.6 / sp; vy *= 3.6 / sp; }
          let nx = ax + vx, ny = ay + vy, bumped = 0;
          if (nx < 16 || nx > W - 16) { bumped = 1; nx = clamp(nx, 16, W - 16); vx *= -0.4; }
          if (ny < 16 || ny > H - 16) { bumped = 1; ny = clamp(ny, 16, H - 16); vy *= -0.4; }
          ax = nx; ay = ny;

          // Move Golden Orb smoothly
          ox += ovx; oy += ovy;
          if (ox < 85 || ox > W - 85) ovx = -ovx;
          if (oy < 85 || oy > H - 85) ovy = -ovy;

          // Predator actively pursues the agent at 1.45 px/tick (slow enough for skilled evasion, fast enough to punish stasis!)
          const pdx = ax - px, pdy = ay - py, pd0 = Math.hypot(pdx, pdy) + 1e-6;
          px = clamp(px + 1.45 * (pdx / pd0), 20, W - 20);
          py = clamp(py + 1.45 * (pdy / pd0), 20, H - 20);

          const h = t % 30;
          if (t >= 30) { const ddx = ax - histX[h], ddy = ay - histY[h]; if (ddx * ddx + ddy * ddy < 64) stuck++; }
          histX[h] = ax; histY[h] = ay;

          const od = Math.hypot(ox - ax, oy - ay);
          const pd = Math.hypot(px - ax, py - ay);
          let pos = 0, neg = 0;
          if (pd < PRED_R) {
            predTicks++; neg = 0.14; score -= 0.12;
            // Brief knockback so predator doesn't permanently glue onto center
            px = clamp(px - 18 * (pdx / pd0), 20, W - 20);
            py = clamp(py - 18 * (pdy / pd0), 20, H - 20);
          } else if (od < ORB_R) {
            orbTicks++; pos = 0.14; score += 0.12;
          }
          t++;
          return { pos, neg, pain: bumped };
        },
        summary() { return { score: +score.toFixed(2), extra1: orbTicks, extra2: predTicks, stuck }; },
      };
    },
  };
}

// ============================================================================
// H3: 3-CUE DELAYED WORKING-MEMORY DRIFT-SLED (Novel 4-out Sled + 3-Class Spatial WM!)
// ============================================================================
// Body: 4-Thruster Viscous Drift-Sled (+X, -X, +Y, -Y, scrambled outputs, no heading angle!).
// Task: Episodic trials (TRIAL_T = 135 ticks). Ticks 0..14 flash 1 of 3 Context Cues (0, 1, 2)
//       which then VANISHES! Three beacons (B0, B1, B2) sit at randomly permuted positions among
//       3 target slots (top-right, mid-right, bot-right). Agent must remember the cue and pilot
//       its 4-thruster sled to the matching beacon (+1.5 right, -1.5 wrong, -0.25 timeout).
//       Chance accuracy = 33.3% (expected net score = -0.50 per hit -> NEGATIVE for reflexes!).
function makeDelayed3CueSled(SA) {
  const W = 400, H = 340, R = 10, BR = 26, TRIAL_T = 135;
  // Sensors: 4 cardinal bearing channels x 3 beacons (12) + 3 context cues (12..14) + 4 walls (15..18) = 19 sensors, scrambled!
  const nIn = 19, nOut = 4;
  const inPerm = makeScramble(SA, nIn, 0x51A00301);
  const outPerm = makeScramble(SA, nOut, 0x51A00302);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const slots = [[245, 72], [260, 170], [245, 268]];
  const spec = SA.makeSpec({
    inputs: Array.from({ length: nIn }, (_, i) => ({ name: 'ds' + i, group: 'ds', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: nOut }, (_, m) => ({ name: 'dm' + m, group: 'dm', tag: 4, pos: [0, 0], bias: 3.0 })),
  });

  return {
    spec,
    create(rSeed) {
      const rng = SA.mulberry32(rSeed);
      let ax, ay, vx, vy, cue, bPos, tInTrial = 0;
      let correct = 0, wrong = 0, timeouts = 0;
      const rawExt = new Float32Array(nIn);
      function resetTrial() {
        ax = 75; ay = H / 2 + (rng() - 0.5) * 24; vx = 0; vy = 0;
        cue = (rng() * 3) | 0;
        const perm = [0, 1, 2];
        for (let i = 2; i > 0; i--) { const j = (rng() * (i + 1)) | 0; const t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
        bPos = [slots[perm[0]], slots[perm[1]], slots[perm[2]]];
        tInTrial = 0;
      }
      resetTrial();

      return {
        get state() { return { ax, ay, cue, bPos, tInTrial, inPerm, outPerm }; },
        sense(ext) {
          rawExt.fill(0);
          for (let b = 0; b < 3; b++) {
            const dx = bPos[b][0] - ax, dy = bPos[b][1] - ay, d = Math.hypot(dx, dy) + 1e-6;
            const ux = dx / d, uy = dy / d, amp = 4 + 7 * Math.exp(-d / 170);
            for (let k = 0; k < 4; k++) {
              const dp = ux * dirs[k][0] + uy * dirs[k][1];
              if (dp > 0) rawExt[b * 4 + k] = dp * dp * amp;
            }
          }
          if (tInTrial < 15) {
            rawExt[12 + cue] = 11.5;
          }
          rawExt[15] = ax < 24 ? 12 : 0;
          rawExt[16] = ax > W - 24 ? 12 : 0;
          rawExt[17] = ay < 24 ? 12 : 0;
          rawExt[18] = ay > H - 24 ? 12 : 0;
          for (let i = 0; i < nIn; i++) ext[i] = rawExt[inPerm[i]];
        },
        act(out) {
          const rM = new Float64Array(nOut);
          for (let m = 0; m < nOut; m++) rM[outPerm[m]] = out.rates[m];
          const tx = (rM[0] - rM[1]) * 14.0;
          const ty = (rM[2] - rM[3]) * 14.0;
          vx = 0.78 * vx + 0.35 + tx * 0.45; // gentle rightward current + full 4-way viscous sled control
          vy = 0.78 * vy + ty * 0.45;
          const sp = Math.hypot(vx, vy); if (sp > 3.6) { vx *= 3.6 / sp; vy *= 3.6 / sp; }
          let nx = ax + vx, ny = ay + vy, bumped = 0;
          if (nx < 16 || nx > W - 16) { bumped = 1; nx = clamp(nx, 16, W - 16); vx *= -0.4; }
          if (ny < 16 || ny > H - 16) { bumped = 1; ny = clamp(ny, 16, H - 16); vy *= -0.4; }
          ax = nx; ay = ny; tInTrial++;
          for (let b = 0; b < 3; b++) {
            if (Math.hypot(bPos[b][0] - ax, bPos[b][1] - ay) < R + BR) {
              const isRight = (b === cue);
              if (isRight) correct++; else wrong++;
              resetTrial();
              return { pos: isRight ? 1.5 : 0, neg: isRight ? 0 : 1.5, pain: 0, outcome: true };
            }
          }
          if (tInTrial >= TRIAL_T) {
            timeouts++; resetTrial();
            return { pos: 0, neg: 0.25, pain: bumped, outcome: true };
          }
          return { pos: 0, neg: 0, pain: bumped, outcome: false };
        },
        summary() {
          return { score: +(correct - wrong).toFixed(2), extra1: correct, extra2: wrong, stuck: timeouts };
        },
      };
    },
  };
}

// ============================================================================
// PILLAR 0: Q6 MANDATORY PHYSICS GATE (Zero SNNs touched!)
// ============================================================================
function runPhysicsGate(SA) {
  const results = [];
  function check(name, factory, oracleFn) {
    const nIn = factory.spec.nIn, nOut = factory.spec.nOut;
    const ext = new Float32Array(nIn);
    const rng = SA.mulberry32(0x6A7E5001);
    const tRand = factory.create(777);
    const sMax = new Float32Array(nIn), sMin = new Float32Array(nIn).fill(1e9);
    const randOut = { rates: new Float64Array(nOut).fill(0.16), spikes: new Uint16Array(nOut) };
    const ou = new Float64Array(nOut);
    for (let t = 0; t < 1500; t++) {
      ext.fill(0); tRand.sense(ext);
      for (let i = 0; i < nIn; i++) { if (ext[i] > sMax[i]) sMax[i] = ext[i]; if (ext[i] < sMin[i]) sMin[i] = ext[i]; }
      for (let m = 0; m < nOut; m++) {
        ou[m] = 0.90 * ou[m] + 0.055 * (rng() * 2 - 1);
        randOut.rates[m] = clamp(0.16 + ou[m], 0.02, 0.34);
      }
      tRand.act(randOut);
    }
    const stRand = tRand.summary();
    let activeSens = 0;
    for (let i = 0; i < nIn; i++) if (sMax[i] - sMin[i] > 1e-3) activeSens++;

    const tOr = factory.create(777);
    const orOut = { rates: new Float64Array(nOut), spikes: new Uint16Array(nOut) };
    for (let t = 0; t < 1500; t++) {
      ext.fill(0); tOr.sense(ext);
      oracleFn(tOr.state, orOut.rates);
      tOr.act(orOut);
    }
    const stOr = tOr.summary();
    const stkPct = +(100 * (stRand.stuck || 0) / 1500).toFixed(1);
    const pass = stkPct < 30 && stOr.score > stRand.score + 5 && activeSens >= Math.floor(nIn * 0.75);
    results.push({ name, nIn, nOut, randScore: stRand.score, randStkPct: stkPct, oracleScore: stOr.score, activeSens: `${activeSens}/${nIn}`, pass });
  }

  check('H1_rudder_glider_harvest', makeRudderGliderHarvest(SA), (st, r) => {
    // Steer toward nearest target item (type 1 if empty, type 2 if carrying), avoid type 3
    const want = st.carrying === 0 ? 1 : 2;
    let bestD = 1e9, tx = 310, ty = 230;
    for (const it of st.items) {
      if (it.type !== want) continue;
      const d = Math.hypot(it.x - st.ax, it.y - st.ay);
      if (d < bestD) { bestD = d; tx = it.x; ty = it.y; }
    }
    const rel = Math.atan2(Math.sin(Math.atan2(ty - st.ay, tx - st.ax) - st.angle), Math.cos(Math.atan2(ty - st.ay, tx - st.ax) - st.angle));
    const raw = [0.24, rel > 0.12 ? 0.28 : 0.10, rel < -0.12 ? 0.28 : 0.10];
    for (let m = 0; m < 3; m++) r[m] = raw[st.outPerm[m]];
  });

  check('H2_pentapod_predator_orb', makePentapodPredatorOrb(SA), (st, r) => {
    const odx = st.ox - st.ax, ody = st.oy - st.ay, od = Math.hypot(odx, ody) + 1e-6;
    const pdx = st.ax - st.px, pdy = st.ay - st.py, pd = Math.hypot(pdx, pdy) + 1e-6;
    const rep = pd < 130 ? 2.6 * (130 - pd) / 130 : 0;
    const vx = (odx / od) + rep * (pdx / pd), vy = (ody / od) + rep * (pdy / pd);
    const ang = Math.atan2(vy, vx);
    const raw = Array.from({ length: 5 }, (_, k) => 0.10 + 0.22 * Math.max(0, Math.cos(ang - k * 2 * Math.PI / 5)));
    for (let m = 0; m < 5; m++) r[m] = raw[st.outPerm[m]];
  });

  check('H3_delayed_3cue_sled', makeDelayed3CueSled(SA), (st, r) => {
    const tgt = st.bPos[st.cue];
    const dx = tgt[0] - st.ax, dy = tgt[1] - st.ay;
    const raw = [dx > 0 ? 0.26 : 0.10, dx < 0 ? 0.26 : 0.10, dy > 0 ? 0.26 : 0.10, dy < 0 ? 0.26 : 0.10];
    for (let m = 0; m < 4; m++) r[m] = raw[st.outPerm[m]];
  });

  return results;
}

// ============================================================================
// FROZEN UMSB RUNNER (Identical protocol to univ_proof_suite.js; zero overrides)
// ============================================================================
function runLife(SA, worldFactory, univN, seed, rounds, ticks, control) {
  const prevPlast = SA.params.plasticity;
  SA.params.plasticity = control !== 'noLearn';
  const spec = worldFactory.spec;
  const genome = {
    kind: 'cell',
    seed: seed >>> 0,
    sc: { univGrow: 1, univN },
    pl: Object.assign(SA.defaultPlasticity(), { univLearn: 1 }),
  };
  const brain = SA.growCell(genome, { seed, spec });
  const makeNet = () => new SA.SpikingNet(brain);
  let net = makeNet();
  const o0 = brain.nIn + brain.nHid, nOut = brain.nOut;
  const out = { rates: new Float64Array(nOut), spikes: new Uint16Array(nOut), input: new Float64Array(nOut) };

  let totScore = 0, totE1 = 0, totE2 = 0, totStuck = 0, totTicks = 0, rFirst = 0, rLast = 0;
  const half = Math.floor(rounds / 2);

  for (let rnd = 0; rnd < rounds; rnd++) {
    if (control === 'noLearn') net = makeNet();
    const rSeed = (seed * 1009 + rnd * 97 + 13) >>> 0;
    const task = worldFactory.create(rSeed, rnd, rounds);
    let shufEvs = null;
    if (control === 'shuffle') {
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
      net.ext.fill(0); task.sense(net.ext);
      for (let m = 0; m < nOut; m++) { net.ext[o0 + m] = spec.outputs[m].bias; out.spikes[m] = 0; out.input[m] = 0; }
      for (let s = 0; s < SA.params.substeps; s++) {
        net.step();
        for (let m = 0; m < nOut; m++) { out.spikes[m] += net.spiked[o0 + m]; out.input[m] += net.syn[o0 + m]; }
      }
      for (let m = 0; m < nOut; m++) out.rates[m] = net.rate(o0 + m);
      const ev = task.act(out) || {};
      if (shufEvs) { const se = shufEvs[t]; net.modulate(se[0], se[1], se[2], se[3]); }
      else net.modulate(ev.pos || 0, ev.neg || 0, ev.pain || 0, !!ev.outcome);
    }
    const st = task.summary();
    totScore += st.score; totE1 += st.extra1 || 0; totE2 += st.extra2 || 0; totStuck += st.stuck || 0; totTicks += ticks;
    if (rnd < half) rFirst += st.score; else rLast += st.score;
  }

  SA.params.plasticity = prevPlast;
  const U = net.univ;
  let meanAssocR = 0, activeAssoc = 0;
  for (let a = 0; a < U.nA; a++) { const rv = U.rSlow[U.assocList[a]]; meanAssocR += rv; if (rv > 0.004) activeAssoc++; }
  return {
    score: +totScore.toFixed(3), rFirst: +rFirst.toFixed(3), rLast: +rLast.toFixed(3),
    extra1: +totE1.toFixed(3), extra2: +totE2.toFixed(3),
    stkPct: +(100 * totStuck / Math.max(1, totTicks)).toFixed(2),
    modQ: brain.univMeta.modularityQ,
    rAssoc: +(meanAssocR / Math.max(1, U.nA)).toFixed(4),
    activePct: +(100 * activeAssoc / Math.max(1, U.nA)).toFixed(1),
    nan: U.nanCount, clips: U.hardClips,
  };
}

if (process.argv.includes('--worker')) {
  const SA = loadSA();
  const worlds = {
    H1_rudder_glider_harvest: makeRudderGliderHarvest(SA),
    H2_pentapod_predator_orb: makePentapodPredatorOrb(SA),
    H3_delayed_3cue_sled: makeDelayed3CueSled(SA),
  };
  process.on('message', msg => {
    if (msg.type === 'exit') process.exit(0);
    try {
      const j = msg.job;
      const res = runLife(SA, worlds[j.world], j.univN, j.seed, j.rounds, j.ticks, j.control);
      process.send({ type: 'done', res: Object.assign({}, j, res) });
    } catch (e) {
      process.send({ type: 'err', err: e.stack || String(e) });
    }
  });
} else {
  const SA = loadSA();
  const coreDir = path.join(__dirname, '..', 'js', 'core');
  const hashes = {
    base: sha256File(path.join(coreDir, 'base.js')),
    develop: sha256File(path.join(coreDir, 'develop.js')),
    net: sha256File(path.join(coreDir, 'net.js')),
  };
  console.log('=== FROZEN UMSB v8 — RUNG 5 UNSEEN HOLDOUT EXAM ===');
  console.log('Frozen engine hashes:', JSON.stringify(hashes));
  console.log('Frozen UNIV_RULES:', JSON.stringify(SA.UNIV_RULES));

  console.log('\n--- PILLAR 0: Q6 MANDATORY PHYSICS GATE (UNSEEN HOLDOUT WORLDS) ---');
  const gate = runPhysicsGate(SA);
  for (const g of gate) {
    console.log(`  [${g.pass ? 'PASS' : 'FAIL'}] ${g.name.padEnd(26)} nIn=${String(g.nIn).padStart(2)} nOut=${g.nOut} | rand=${String(g.randScore).padStart(6)} (stk=${g.randStkPct}%) | oracle=${String(g.oracleScore).padStart(6)} | sens=${g.activeSens}`);
  }
  if (!gate.every(g => g.pass)) {
    console.error('PHYSICS GATE FAILED!');
    process.exit(1);
  }
  if (GATE_ONLY || !RUN_ONCE) {
    console.log('\n(--gate-only mode: zero SNN lives executed; pass --run-once to execute the single frozen Rung 5 holdout exam.)');
    process.exit(0);
  }
  if (fs.existsSync(OUT_JSON)) {
    console.error(`REFUSING TO RE-RUN: ${OUT_JSON} already exists! Frozen holdout exam may only be run ONCE.`);
    process.exit(1);
  }

  const jobs = [];
  for (const world of ['H1_rudder_glider_harvest', 'H2_pentapod_predator_orb', 'H3_delayed_3cue_sled']) {
    for (const seed of SEEDS) {
      jobs.push({ tag: `${world}_N128`, world, univN: 128, seed, rounds: 8, ticks: 1500, control: null });
      jobs.push({ tag: `${world}_N256`, world, univN: 256, seed, rounds: 8, ticks: 1500, control: null });
      jobs.push({ tag: `${world}_N512`, world, univN: 512, seed, rounds: 8, ticks: 1500, control: null });
      jobs.push({ tag: `${world}_noLearn`, world, univN: 256, seed, rounds: 8, ticks: 1500, control: 'noLearn' });
      jobs.push({ tag: `${world}_shuffle`, world, univN: 256, seed, rounds: 8, ticks: 1500, control: 'shuffle' });
    }
  }
  console.log(`\nRunning ${jobs.length} frozen holdout SNN lives (seeds 7201..7216) across ${WORKERS} workers...`);
  const t0 = Date.now();
  const results = [];
  let nextIdx = 0, done = 0;
  const workers = Array.from({ length: WORKERS }, () => fork(__filename, ['--worker']));
  const p = new Promise((resolve, reject) => {
    for (const w of workers) {
      const dispatch = () => { if (nextIdx < jobs.length) w.send({ type: 'job', job: jobs[nextIdx++] }); else w.send({ type: 'exit' }); };
      w.on('message', msg => {
        if (msg.type === 'err') reject(new Error(msg.err));
        else if (msg.type === 'done') {
          results.push(msg.res); done++;
          if (done % 40 === 0 || done === jobs.length) console.log(`  progress: ${done}/${jobs.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
          if (done === jobs.length) resolve(); else dispatch();
        }
      });
      w.on('error', reject);
      dispatch();
    }
  });
  p.then(() => {
    for (const w of workers) w.kill();
    const byTag = {};
    for (const r of results) (byTag[r.tag] = byTag[r.tag] || []).push(r);
    const mean = (arr, fn) => arr.reduce((s, x) => s + fn(x), 0) / Math.max(1, arr.length);
    const summary = {};
    for (const [tag, arr] of Object.entries(byTag)) {
      summary[tag] = {
        n: arr.length,
        score: +mean(arr, x => x.score).toFixed(2),
        rFirst: +mean(arr, x => x.rFirst).toFixed(2),
        rLast: +mean(arr, x => x.rLast).toFixed(2),
        extra1: +mean(arr, x => x.extra1).toFixed(1),
        extra2: +mean(arr, x => x.extra2).toFixed(1),
        stkPct: +mean(arr, x => x.stkPct).toFixed(1),
        modQ: +mean(arr, x => x.modQ).toFixed(3),
        rAssoc: +mean(arr, x => x.rAssoc).toFixed(4),
        activePct: +mean(arr, x => x.activePct).toFixed(1),
        nan: arr.reduce((s, x) => s + x.nan, 0),
        clips: arr.reduce((s, x) => s + x.clips, 0),
      };
    }
    const paired = (aTag, bTag) => {
      const a = new Map((byTag[aTag] || []).map(x => [x.seed, x.score]));
      const b = new Map((byTag[bTag] || []).map(x => [x.seed, x.score]));
      let w = 0, l = 0, t = 0;
      for (const [s, va] of a) {
        const vb = b.get(s); if (vb == null) continue;
        if (va > vb + 1e-9) w++; else if (vb > va + 1e-9) l++; else t++;
      }
      return `${w}-${l}-${t}`;
    };
    console.log('\n--- FROZEN RUNG 5 UNSEEN HOLDOUT RESULTS (16 FRESH SEEDS 7201..7216) ---');
    const pairedSummary = {};
    for (const world of ['H1_rudder_glider_harvest', 'H2_pentapod_predator_orb', 'H3_delayed_3cue_sled']) {
      const vsNL = paired(`${world}_N256`, `${world}_noLearn`);
      const vsSh = paired(`${world}_N256`, `${world}_shuffle`);
      const vs512NL = paired(`${world}_N512`, `${world}_noLearn`);
      pairedSummary[world] = { N256_vs_noLearn: vsNL, N256_vs_shuffle: vsSh, N512_vs_noLearn: vs512NL };
      console.log(`\n${world} [N256 vsNL:${vsNL} vsSh:${vsSh} | N512 vsNL:${vs512NL}]`);
      for (const suf of ['N128', 'N256', 'N512', 'noLearn', 'shuffle']) {
        const s = summary[`${world}_${suf}`];
        console.log(`  ${suf.padEnd(8)} sc=${String(s.score).padStart(7)} (H1:${String(s.rFirst).padStart(6)} H2:${String(s.rLast).padStart(6)}) | e1=${String(s.extra1).padStart(6)} e2=${String(s.extra2).padStart(6)} | stk=${String(s.stkPct).padStart(5)}% | Q=${s.modQ} rA=${s.rAssoc} nan=${s.nan} clip=${s.clips}`);
      }
    }
    fs.writeFileSync(OUT_JSON, JSON.stringify({
      timestamp: new Date().toISOString(),
      frozenHashes: hashes,
      univRules: SA.UNIV_RULES,
      seeds: SEEDS,
      physicsGate: gate,
      paired: pairedSummary,
      summary,
      rows: results,
    }, null, 2));
    console.log(`\nSaved frozen Rung 5 holdout record to ${OUT_JSON} in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
  }).catch(err => {
    for (const w of workers) w.kill();
    console.error(err);
    process.exit(1);
  });
}
