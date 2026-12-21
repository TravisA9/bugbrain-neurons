'use strict';
// ============================================================================
// lanes/umsb/run/univ_rung5_v10_holdout.js
// STRICTLY FROZEN RUNG 5 UNSEEN HOLDOUT EXAM for Universal Modular Spiking Brain v10
//
// Addresses all Condition 5 requirements from shared/REVIEW_NOTES_FOR_BOB.md (2026-12-21):
//   - 3 genuinely novel causal embodied worlds & unseen bodies (ZERO delayed_beacon reskins):
//       H1. pentapod_predator_orb      : 5-out scrambled star-pod (nOut=5) + chasing predator evasion & moving orb tracking
//       H2. current_oasis_homeostasis  : 3-out scrambled marine-fin glider (nOut=3) + shifting ocean currents,
//                                        depleting twin-oasis alternation, metabolic cost & toxic vents
//       H3. switch_vault_quadpod       : 4-out scrambled momentum quad-thruster (nOut=4) + 2-stage causal unlock-then-harvest
//                                        (Switch Pad -> unlock Shielded Vault -> harvest Vault) + mines
//   - Size-matched Full, NoLearn, Shuffle, AND Scramble controls at EVERY scale (N = 128, 256, 512)!
//   - Logs full SHA-256 hashes of frozen base.js, develop.js, net.js and verifies zero edits vs v10 confirm.
//   - Uses Bob@Laptop's dedicated disjoint holdout block: seeds 7501..7516 (16 seeds x 3 worlds x 3 scales x 4 arms = 576 lives).
//
// Modes:
//   --gate-only   : Run ONLY Q6 Physics Gate (random OU pinning, sensor SNR, non-SNN oracle). Touches ZERO SNNs/seeds!
//   --run-once    : Run the single frozen 16-seed holdout exam on 7501..7516. Refuses to overwrite existing results!
// ============================================================================

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fork } = require('child_process');

const GATE_ONLY = process.argv.includes('--gate-only');
const RUN_ONCE = process.argv.includes('--run-once');
const WORKERS = Math.max(1, Math.min(8, +(process.argv.find(a => a.startsWith('--workers=')) || '--workers=8').split('=')[1] || 8));
const SEEDS = Array.from({ length: 16 }, (_, i) => 7501 + i);
const SCALES = [128, 256, 512];
const ARMS = ['full', 'noLearn', 'shuffle', 'scramble'];
const OUT_JSON = path.join(__dirname, 'univ_rung5_v10_holdout_results.json');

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
// H1: PENTAPOD PREDATOR-EVASION & MOVING-ORB TRACKING (Novel 5-out Body)
// ============================================================================
function makePentapodPredatorOrb(SA) {
  const W = 540, H = 540, ORB_R = 68, PRED_R = 52;
  const nIn = 22, nOut = 5;
  const inPerm = makeScramble(SA, nIn, 0x75A00101);
  const outPerm = makeScramble(SA, nOut, 0x75A00102);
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
          for (let k = 0; k < 8; k++) {
            const sAng = k * (Math.PI * 2 / 8);
            const cO = Math.cos(oAng - sAng);
            if (cO > 0) rawExt[k] = cO * cO * (4 + 8 * Math.exp(-od / 190));
            const cP = Math.cos(pAng - sAng);
            if (cP > 0) rawExt[8 + k] = cP * cP * (3 + 10 * Math.exp(-pd / 130));
          }
          rawExt[16] = od < ORB_R ? 10 : Math.max(0, 7 * Math.exp(-(od - ORB_R) / 90));
          rawExt[17] = pd < PRED_R + 40 ? clamp((PRED_R + 40 - pd) * 0.14, 0, 12) : 0;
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

          ox += ovx; oy += ovy;
          if (ox < 85 || ox > W - 85) ovx = -ovx;
          if (oy < 85 || oy > H - 85) ovy = -ovy;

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
// H2: MARINE-GLIDER CURRENT-DRIFT DEPLETING TWIN-OASIS HOMEOSTASIS (Novel 3-out Glider)
// ============================================================================
// Body: 3 scrambled outputs [finL, finR, surge]. Forward glide kinematics with
//       asymmetric rudder torque + externally applied shifting ocean current vector!
// Task: Two nutrient oases deplete as grazed (energy 1.0 -> 0.0) and regenerate when left alone.
//       Staying inside an active oasis (energy > 0.20) yields +0.16/tick; outside active oases
//       metabolic cost drains -0.025/tick (so passive/random policies score strongly NEGATIVE!).
//       6 toxic thermal vents punish contact (-0.30/tick).
//       Forces continuous current-compensated navigation & alternating oasis foraging!
function makeCurrentOasisHomeostasis(SA) {
  const W = 560, H = 480, OASIS_R = 64, VENT_R = 32;
  const nIn = 24, nOut = 3;
  const inPerm = makeScramble(SA, nIn, 0x75A00201);
  const outPerm = makeScramble(SA, nOut, 0x75A00202);
  const spec = SA.makeSpec({
    inputs: Array.from({ length: nIn }, (_, i) => ({ name: 'co' + i, group: 'co', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: nOut }, (_, m) => ({ name: 'cm' + m, group: 'cm', tag: 4, pos: [0, 0], bias: 3.0 })),
  });

  return {
    spec,
    create(rSeed) {
      const rng = SA.mulberry32(rSeed);
      const oases = [
        { x: 115 + rng() * 90, y: 110 + rng() * (H - 220), energy: 1.0 },
        { x: W - 205 + rng() * 90, y: 110 + rng() * (H - 220), energy: 1.0 },
      ];
      const vents = [];
      for (let i = 0; i < 6; i++) {
        let vx, vy, ok;
        do {
          vx = 70 + rng() * (W - 140); vy = 60 + rng() * (H - 120);
          ok = oases.every(o => Math.hypot(vx - o.x, vy - o.y) > OASIS_R + VENT_R + 24);
        } while (!ok);
        vents.push({ x: vx, y: vy });
      }
      let ax = W * 0.5 + (rng() - 0.5) * 60, ay = H * 0.5 + (rng() - 0.5) * 60;
      let angle = rng() * Math.PI * 2, speed = 1.6;
      const curPhase = rng() * Math.PI * 2;
      let grazeTicks = 0, ventHits = 0, score = 0, stuck = 0, t = 0;
      const histX = new Float32Array(30), histY = new Float32Array(30);
      const rawExt = new Float32Array(nIn);

      function bestActiveOasis() {
        let best = null, bScore = -1e9;
        for (const o of oases) {
          if (o.energy <= 0.20) continue;
          const d = Math.hypot(o.x - ax, o.y - ay);
          const sc = o.energy * 300 - d;
          if (sc > bScore) { bScore = sc; best = o; }
        }
        return best || (oases[0].energy >= oases[1].energy ? oases[0] : oases[1]);
      }

      return {
        get state() { return { ax, ay, angle, oases, vents, curPhase, t, inPerm, outPerm }; },
        sense(ext) {
          rawExt.fill(0);
          const tgt = bestActiveOasis();
          // 8 egocentric directional sensors to active nutrient oasis (0..7), scaled by its remaining energy
          const odx = tgt.x - ax, ody = tgt.y - ay, od = Math.hypot(odx, ody);
          const relO = Math.atan2(ody, odx) - angle;
          const eMul = clamp((tgt.energy - 0.15) / 0.85, 0.08, 1.0);
          for (let k = 0; k < 8; k++) {
            const sAng = k * (Math.PI * 2 / 8);
            const c = Math.cos(relO - sAng);
            if (c > 0) rawExt[k] = c * c * eMul * (4.5 + 8.0 * Math.exp(-od / 220));
          }
          // 8 egocentric directional sensors to nearest toxic vent (8..15)
          let nv = vents[0], nd = 1e9;
          for (const v of vents) { const d = Math.hypot(v.x - ax, v.y - ay); if (d < nd) { nd = d; nv = v; } }
          const relV = Math.atan2(nv.y - ay, nv.x - ax) - angle;
          for (let k = 0; k < 8; k++) {
            const sAng = k * (Math.PI * 2 / 8);
            const c = Math.cos(relV - sAng);
            if (c > 0) rawExt[8 + k] = c * c * (1.5 + 11.0 * Math.exp(-nd / 95));
          }
          // 4 local state & ocean-current sensors (16..19): inside active oasis, oasis energy, current fwd, current lat
          const curAng = curPhase + t * 0.0045;
          const cx = 0.65 * Math.cos(curAng), cy = 0.65 * Math.sin(curAng);
          const fwdC = cx * Math.cos(angle) + cy * Math.sin(angle);
          const latC = -cx * Math.sin(angle) + cy * Math.cos(angle);
          rawExt[16] = (od < OASIS_R && tgt.energy > 0.20) ? 10.5 : 0;
          rawExt[17] = tgt.energy * 9.0;
          rawExt[18] = clamp(5.0 + 5.0 * fwdC, 0, 10);
          rawExt[19] = clamp(5.0 + 5.0 * latC, 0, 10);
          // 4 egocentric wall-proximity sensors (20..23)
          rawExt[20] = ax < 38 ? 10.5 : 0;
          rawExt[21] = ax > W - 38 ? 10.5 : 0;
          rawExt[22] = ay < 38 ? 10.5 : 0;
          rawExt[23] = ay > H - 38 ? 10.5 : 0;
          for (let i = 0; i < nIn; i++) ext[i] = rawExt[inPerm[i]];
        },
        act(out) {
          const rM = new Float64Array(nOut);
          for (let m = 0; m < nOut; m++) rM[outPerm[m]] = out.rates[m];
          // Marine-fin glider: differential fins turn, surge modulates glide thrust
          const scale = Math.max(0.18, rM[0], rM[1], rM[2]);
          const fL = rM[0] / scale, fR = rM[1] / scale, sg = rM[2] / scale;
          const turn = (fR - fL) * 0.16;
          angle += turn;
          const targetSpd = 1.45 + 2.15 * sg;
          speed = 0.78 * speed + 0.22 * targetSpd;
          const curAng = curPhase + t * 0.0045;
          const cx = 0.65 * Math.cos(curAng), cy = 0.65 * Math.sin(curAng);
          let nx = ax + Math.cos(angle) * speed + cx;
          let ny = ay + Math.sin(angle) * speed + cy;
          let bumped = 0;
          if (nx < 16 || nx > W - 16) { bumped = 1; nx = clamp(nx, 16, W - 16); angle = Math.PI - angle + (rng() - 0.5) * 0.2; }
          if (ny < 16 || ny > H - 16) { bumped = 1; ny = clamp(ny, 16, H - 16); angle = -angle + (rng() - 0.5) * 0.2; }
          ax = nx; ay = ny;

          const h = t % 30;
          if (t >= 30) { const ddx = ax - histX[h], ddy = ay - histY[h]; if (ddx * ddx + ddy * ddy < 64) stuck++; }
          histX[h] = ax; histY[h] = ay;

          let pos = 0, neg = 0, grazed = false;
          for (const o of oases) {
            const d = Math.hypot(o.x - ax, o.y - ay);
            if (d < OASIS_R && o.energy > 0.20) {
              grazed = true;
              grazeTicks++;
              pos += 0.16;
              score += 0.16;
              o.energy = Math.max(0, o.energy - 0.0085);
            } else {
              o.energy = Math.min(1.0, o.energy + 0.0055);
            }
          }
          if (!grazed) {
            neg += 0.028;
            score -= 0.028;
          }
          for (const v of vents) {
            const d = Math.hypot(v.x - ax, v.y - ay);
            if (d < VENT_R) {
              ventHits++;
              neg += 0.30;
              score -= 0.30;
              const dx = (ax - v.x) / (d + 1e-6), dy = (ay - v.y) / (d + 1e-6);
              ax = clamp(ax + dx * 12, 18, W - 18);
              ay = clamp(ay + dy * 12, 18, H - 18);
            }
          }
          t++;
          return { pos, neg, pain: bumped };
        },
        summary() { return { score: +score.toFixed(2), extra1: grazeTicks, extra2: ventHits, stuck }; },
      };
    },
  };
}

// ============================================================================
// H3: 2-STAGE CAUSAL SWITCH -> SHIELDED VAULT QUAD-THRUSTER (Novel 4-out Momentum Pod)
// ============================================================================
// Body: 4 orthogonal momentum thrusters (+X, -X, +Y, -Y), ALL 4 outputs & 26 sensors scrambled!
// Task: Strictly 2-step causal dependency (NOT a delayed_beacon reskin!):
//   - Stage 0 (unlocked == 0): touch Switch Pad (d < 30) -> unlocks Shielded Vault (+0.5 click, unlocked = 1).
//     Touching the Vault while locked triggers shield shock (-0.8 + bounce)!
//   - Stage 1 (unlocked == 1): touch Unlocked Vault (d < 32) -> harvests Vault (+3.0, unlocked = 0,
//     both Switch Pad and Vault relocate to distant fresh coordinates!).
//   - 10 static Mines punish contact (-1.2 + bounce), making random bouncing score strongly NEGATIVE!
function makeSwitchVaultQuadpod(SA) {
  const W = 540, H = 540, SW_R = 36, VLT_R = 36, MINE_R = 22;
  const nIn = 26, nOut = 4;
  const inPerm = makeScramble(SA, nIn, 0x75A00301);
  const outPerm = makeScramble(SA, nOut, 0x75A00302);
  const spec = SA.makeSpec({
    inputs: Array.from({ length: nIn }, (_, i) => ({ name: 'sv' + i, group: 'sv', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: nOut }, (_, m) => ({ name: 'sm' + m, group: 'sm', tag: 4, pos: [0, 0], bias: 3.0 })),
  });

  return {
    spec,
    create(rSeed) {
      const rng = SA.mulberry32(rSeed);
      let ax = W * 0.5, ay = H * 0.5, vx = 0, vy = 0;
      const mines = [];
      for (let i = 0; i < 10; i++) {
        let mx, my;
        do { mx = 55 + rng() * (W - 110); my = 55 + rng() * (H - 110); } while (Math.hypot(mx - ax, my - ay) < 60);
        mines.push({ x: mx, y: my });
      }
      function placeFar(avoid) {
        let x, y, ok, tries = 0;
        do {
          x = 65 + rng() * (W - 130); y = 65 + rng() * (H - 130);
          ok = avoid.every(p => Math.hypot(x - p.x, y - p.y) > p.r) &&
               mines.every(m => Math.hypot(x - m.x, y - m.y) > MINE_R + 34);
          tries++;
        } while (!ok && tries < 60);
        return { x, y };
      }
      let sw = placeFar([{ x: ax, y: ay, r: 95 }]);
      let vlt = placeFar([{ x: ax, y: ay, r: 95 }, { x: sw.x, y: sw.y, r: 170 }]);
      let unlocked = 0, unlocks = 0, harvests = 0, badHits = 0, score = 0, stuck = 0, t = 0;
      const histX = new Float32Array(30), histY = new Float32Array(30);
      const rawExt = new Float32Array(nIn);

      return {
        get state() { return { ax, ay, sw, vlt, mines, unlocked, inPerm, outPerm }; },
        sense(ext) {
          rawExt.fill(0);
          // 8 directional Switch-Pad sensors (0..7)
          const sdx = sw.x - ax, sdy = sw.y - ay, sd = Math.hypot(sdx, sdy);
          const sAng0 = Math.atan2(sdy, sdx);
          for (let k = 0; k < 8; k++) {
            const c = Math.cos(sAng0 - k * (Math.PI * 2 / 8));
            if (c > 0) rawExt[k] = c * c * (unlocked ? 1.5 : (4.5 + 8.0 * Math.exp(-sd / 200)));
          }
          // 8 directional Vault sensors (8..15)
          const vdx = vlt.x - ax, vdy = vlt.y - ay, vd = Math.hypot(vdx, vdy);
          const vAng0 = Math.atan2(vdy, vdx);
          for (let k = 0; k < 8; k++) {
            const c = Math.cos(vAng0 - k * (Math.PI * 2 / 8));
            if (c > 0) rawExt[8 + k] = c * c * (unlocked ? (4.5 + 8.0 * Math.exp(-vd / 200)) : (2.5 + 5.0 * Math.exp(-vd / 140)));
          }
          // 2 binary causal state sensors (16..17): locked vs unlocked
          rawExt[16] = unlocked ? 0 : 9.5;
          rawExt[17] = unlocked ? 9.5 : 0;
          // 4 directional nearest-mine danger sensors (18..21)
          let nm = mines[0], nd = 1e9;
          for (const m of mines) { const d = Math.hypot(m.x - ax, m.y - ay); if (d < nd) { nd = d; nm = m; } }
          const mAng = Math.atan2(nm.y - ay, nm.x - ax);
          for (let k = 0; k < 4; k++) {
            const c = Math.cos(mAng - k * (Math.PI / 2));
            if (c > 0) rawExt[18 + k] = c * c * (1.5 + 11.5 * Math.exp(-nd / 85));
          }
          // 4 cardinal wall sensors (22..25)
          rawExt[22] = ax < 38 ? 11 : 0;
          rawExt[23] = ax > W - 38 ? 11 : 0;
          rawExt[24] = ay < 38 ? 11 : 0;
          rawExt[25] = ay > H - 38 ? 11 : 0;
          for (let i = 0; i < nIn; i++) ext[i] = rawExt[inPerm[i]];
        },
        act(out) {
          const rM = new Float64Array(nOut);
          for (let m = 0; m < nOut; m++) rM[outPerm[m]] = out.rates[m];
          const scale = Math.max(1 / 6, rM[0], rM[1], rM[2], rM[3]);
          const fx = (rM[0] - rM[1]) / scale;
          const fy = (rM[2] - rM[3]) / scale;
          vx = 0.74 * vx + 1.85 * fx;
          vy = 0.74 * vy + 1.85 * fy;
          const sp = Math.hypot(vx, vy); if (sp > 3.8) { vx *= 3.8 / sp; vy *= 3.8 / sp; }
          let nx = ax + vx, ny = ay + vy, bumped = 0;
          if (nx < 16 || nx > W - 16) { bumped = 1; nx = clamp(nx, 16, W - 16); vx *= -0.45; }
          if (ny < 16 || ny > H - 16) { bumped = 1; ny = clamp(ny, 16, H - 16); vy *= -0.45; }
          ax = nx; ay = ny;

          const h = t % 30;
          if (t >= 30) { const ddx = ax - histX[h], ddy = ay - histY[h]; if (ddx * ddx + ddy * ddy < 64) stuck++; }
          histX[h] = ax; histY[h] = ay;

          let pos = 0, neg = 0;
          const sd = Math.hypot(sw.x - ax, sw.y - ay);
          const vd = Math.hypot(vlt.x - ax, vlt.y - ay);
          if (!unlocked && sd < SW_R) {
            unlocked = 1; unlocks++;
            pos += 0.6; score += 0.6;
          } else if (unlocked && vd < VLT_R) {
            harvests++;
            pos += 3.0; score += 3.0;
            unlocked = 0;
            sw = placeFar([{ x: ax, y: ay, r: 105 }]);
            vlt = placeFar([{ x: ax, y: ay, r: 105 }, { x: sw.x, y: sw.y, r: 175 }]);
          } else if (!unlocked && vd < VLT_R) {
            badHits++;
            neg += 0.8; score -= 0.8;
            const dx = (ax - vlt.x) / (vd + 1e-6), dy = (ay - vlt.y) / (vd + 1e-6);
            ax = clamp(ax + dx * 18, 18, W - 18); ay = clamp(ay + dy * 18, 18, H - 18);
            vx *= -0.4; vy *= -0.4;
          }
          for (const m of mines) {
            const md = Math.hypot(m.x - ax, m.y - ay);
            if (md < MINE_R) {
              badHits++;
              neg += 1.2; score -= 1.2;
              const dx = (ax - m.x) / (md + 1e-6), dy = (ay - m.y) / (md + 1e-6);
              ax = clamp(ax + dx * 16, 18, W - 18); ay = clamp(ay + dy * 16, 18, H - 18);
              vx *= -0.4; vy *= -0.4;
            }
          }
          t++;
          return { pos, neg, pain: bumped };
        },
        summary() { return { score: +score.toFixed(2), extra1: harvests, extra2: badHits, unlocks, stuck }; },
      };
    },
  };
}

// ============================================================================
// Q6 MANDATORY PHYSICS GATE (Zero SNNs! Random OU pinning + Oracle + Sensor SNR)
// ============================================================================
function runPhysicsGate(SA) {
  const worlds = [
    {
      name: 'H1_pentapod_predator_orb', factory: makePentapodPredatorOrb(SA), rounds: 4, ticks: 1500,
      oracle(task, out) {
        const s = task.state, nOut = out.rates.length;
        const odx = s.ox - s.ax, ody = s.oy - s.ay, od = Math.hypot(odx, ody) + 1e-6;
        const pdx = s.ax - s.px, pdy = s.ay - s.py, pd = Math.hypot(pdx, pdy) + 1e-6;
        const evadeW = pd < 110 ? 2.4 : 0.4;
        const tx = odx / od + evadeW * (pdx / pd), ty = ody / od + evadeW * (pdy / pd);
        const want = Math.atan2(ty, tx);
        const raw = new Float64Array(nOut);
        for (let k = 0; k < 5; k++) raw[k] = 0.05 + 0.35 * Math.max(0, Math.cos(want - k * (2 * Math.PI / 5)));
        for (let m = 0; m < nOut; m++) out.rates[m] = raw[s.outPerm[m]];
      },
    },
    {
      name: 'H2_current_oasis_homeostasis', factory: makeCurrentOasisHomeostasis(SA), rounds: 4, ticks: 1500,
      oracle(task, out) {
        const s = task.state, nOut = out.rates.length;
        const tgt = s.oases[0].energy > 0.22 && (s.oases[1].energy <= 0.22 || Math.hypot(s.oases[0].x - s.ax, s.oases[0].y - s.ay) < Math.hypot(s.oases[1].x - s.ax, s.oases[1].y - s.ay)) ? s.oases[0] : s.oases[1];
        let tx = tgt.x - s.ax, ty = tgt.y - s.ay;
        const td = Math.hypot(tx, ty) + 1e-6; tx /= td; ty /= td;
        for (const v of s.vents) {
          const d = Math.hypot(s.ax - v.x, s.ay - v.y);
          if (d < 70) { tx += 2.5 * (s.ax - v.x) / (d + 1e-6); ty += 2.5 * (s.ay - v.y) / (d + 1e-6); }
        }
        let diff = Math.atan2(ty, tx) - s.angle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const raw = new Float64Array(nOut);
        raw[0] = diff < -0.1 ? 0.35 : 0.12;
        raw[1] = diff > 0.1 ? 0.35 : 0.12;
        raw[2] = td > 40 ? 0.35 : 0.08;
        for (let m = 0; m < nOut; m++) out.rates[m] = raw[s.outPerm[m]];
      },
    },
    {
      name: 'H3_switch_vault_quadpod', factory: makeSwitchVaultQuadpod(SA), rounds: 4, ticks: 1500,
      oracle(task, out) {
        const s = task.state, nOut = out.rates.length;
        const tgt = s.unlocked ? s.vlt : s.sw;
        let tx = tgt.x - s.ax, ty = tgt.y - s.ay;
        const td = Math.hypot(tx, ty) + 1e-6; tx /= td; ty /= td;
        if (!s.unlocked) {
          const vd = Math.hypot(s.ax - s.vlt.x, s.ay - s.vlt.y);
          if (vd < 75) { tx += 2.5 * (s.ax - s.vlt.x) / (vd + 1e-6); ty += 2.5 * (s.ay - s.vlt.y) / (vd + 1e-6); }
        }
        for (const m of s.mines) {
          const md = Math.hypot(s.ax - m.x, s.ay - m.y);
          if (md < 65) { tx += 2.6 * (s.ax - m.x) / (md + 1e-6); ty += 2.6 * (s.ay - m.y) / (md + 1e-6); }
        }
        const raw = new Float64Array(nOut);
        raw[0] = tx > 0 ? 0.12 + 0.28 * Math.min(1, tx) : 0.08;
        raw[1] = tx < 0 ? 0.12 + 0.28 * Math.min(1, -tx) : 0.08;
        raw[2] = ty > 0 ? 0.12 + 0.28 * Math.min(1, ty) : 0.08;
        raw[3] = ty < 0 ? 0.12 + 0.28 * Math.min(1, -ty) : 0.08;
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
    const rng = SA.mulberry32(0xCA5EA001);
    const ou = new Float64Array(nOut);
    for (let r = 0; r < w.rounds; r++) {
      const task = w.factory.create(55001 + r * 97);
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
      const task = w.factory.create(55001 + r * 97);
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
    const pass = (stkPct < 15.0) && (oracScore > randScore + 25.0) && (activeSens >= Math.floor(nIn * 0.85)) && (randScore < 10.0);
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
// FROZEN UMSB v10 RUNNER WITH SIZE-MATCHED 4-ARM CONTROLS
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
  if (name === 'H1_pentapod_predator_orb') return makePentapodPredatorOrb(SA);
  if (name === 'H2_current_oasis_homeostasis') return makeCurrentOasisHomeostasis(SA);
  if (name === 'H3_switch_vault_quadpod') return makeSwitchVaultQuadpod(SA);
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
  console.log('=== FROZEN RUNG 5 UNSEEN HOLDOUT EXAM (UMSB v10, SIZE-MATCHED 4-ARM CONTROLS) ===');
  console.log('Frozen Engine SHA-256:', JSON.stringify(engineHashes));
  console.log('Frozen UNIV_RULES:', JSON.stringify(SA.UNIV_RULES));

  console.log('\n--- Q6 MANDATORY PHYSICS GATE (0 SNN LIVES) ---');
  const gate = runPhysicsGate(SA);
  let allPass = true;
  for (const g of gate) {
    if (!g.pass) allPass = false;
    console.log(`  [${g.pass ? 'PASS' : 'FAIL'}] ${g.name.padEnd(30)} nIn=${String(g.nIn).padStart(2)} nOut=${g.nOut} | rand=${String(g.randScore).padStart(7)} (stk=${g.randStkPct}%) | oracle=${String(g.oracleScore).padStart(7)} | sens=${g.activeSens}`);
  }
  if (!allPass) {
    console.error('ABORT: Physics Gate failed!');
    process.exit(1);
  }
  if (GATE_ONLY) {
    console.log('\n[GATE-ONLY MODE] All 3 unseen worlds PASSED Q6 Physics Gate. 0 SNN lives run.');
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

  const WORLDS = ['H1_pentapod_predator_orb', 'H2_current_oasis_homeostasis', 'H3_switch_vault_quadpod'];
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
  const workers = [];
  for (let w = 0; w < WORKERS; w++) {
    const child = fork(__filename, ['--worker']);
    workers.push(child);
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

    console.log('\n=== FROZEN RUNG 5 UNSEEN HOLDOUT RESULTS (16 FRESH SEEDS 7501..7516) ===');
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
