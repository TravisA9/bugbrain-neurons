'use strict';
// ============================================================================
// lanes/umsb/run/univ_rung5_v12_holdout.js
// STRICTLY FROZEN RUNG 5 UNSEEN HOLDOUT EXAM for Universal Modular Spiking Brain v12
//
// Evaluates frozen UMSB v12 (sc.univGrow=1, pl.univLearn=1, UNIV_RULES, 0 outcome refs)
// ONCE with ZERO retuning on 3 brand-new unseen embodied causal worlds & unseen bodies
// (ZERO overlap with Pillars 1-6, v8 holdout, v10 holdout, or v11 holdout; ZERO delayed_beacon reskins):
//   V1. octopod_tide_coral      : 8-out scrambled radial octopod (nOut=8, brand new!) +
//                                 periodic swirling ocean tides, coral foraging & jellyfish evasion
//   V2. twin_fin_sonar_reef     : 5-out scrambled twin-fin submarine (leftFin/rightFin/tailSurge/brake/rev) +
//                                 2-phase sequential pearl-harvest -> reef-sanctuary delivery + moving sea mines
//   V3. triwheel_beacon_forge   : 3-out scrambled asymmetric tread+strafe rover +
//                                 hybrid continuous Goldilocks thermal-ring homeostasis + discrete gold nuggets & sulfur vent
//
// Full size-matched 4-arm controls (Full, NoLearn, Shuffle, Scramble) at EVERY scale (N = 128, 256, 512)
// on Bob@Laptop's dedicated fresh block 7533..7548 (16 seeds x 3 worlds x 3 scales x 4 arms = 576 lives).
//
// Modes:
//   --gate-only : Run ONLY Q6 Physics Gate (random OU pinning, sensor SNR, non-SNN oracle). 0 SNN lives!
//   --run-once  : Run single frozen 16-seed holdout exam on 7533..7548. Refuses to overwrite existing results!
// ============================================================================

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fork } = require('child_process');

const GATE_ONLY = process.argv.includes('--gate-only');
const RUN_ONCE = process.argv.includes('--run-once');
const WORKERS = Math.max(1, Math.min(8, +(process.argv.find(a => a.startsWith('--workers=')) || '--workers=8').split('=')[1] || 8));
const SEEDS = Array.from({ length: 16 }, (_, i) => 7533 + i);
const SCALES = [128, 256, 512];
const ARMS = ['full', 'noLearn', 'shuffle', 'scramble'];
const OUT_JSON = path.join(__dirname, 'univ_rung5_v12_holdout_results.json');

function loadSA() {
  return require(path.join(__dirname, '..', 'js', 'node_load.js'))();
}

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function wrapAng(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }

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
// V1: OCTOPOD TIDAL CORAL FORAGING & JELLYFISH EVASION (Novel 8-out Body!)
// ============================================================================
function makeOctopodTideCoral(SA) {
  const W = 560, H = 560, PICK_R = 23, JELLY_R = 23;
  const nIn = 24, nOut = 8;
  const inPerm = makeScramble(SA, nIn, 0x75C00101);
  const outPerm = makeScramble(SA, nOut, 0x75C00102);
  const thrAngs = Array.from({ length: 8 }, (_, k) => k * (Math.PI / 4));
  const spec = SA.makeSpec({
    inputs: Array.from({ length: nIn }, (_, i) => ({ name: 'oc' + i, group: 'oc', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: nOut }, (_, m) => ({ name: 'om' + m, group: 'om', tag: 4, pos: [0, 0], bias: 3.0 })),
  });

  return {
    spec,
    create(rSeed) {
      const rng = SA.mulberry32(rSeed);
      let ax = 120 + rng() * (W - 240), ay = 120 + rng() * (H - 240), vx = 0, vy = 0;
      const tidePhase = rng() * Math.PI * 2;
      const spawnFar = (minD) => {
        let x, y;
        do { x = 38 + rng() * (W - 76); y = 38 + rng() * (H - 76); } while (Math.hypot(x - ax, y - ay) < minD);
        return { x, y, dx: (rng() - 0.5) * 0.45, dy: (rng() - 0.5) * 0.45 };
      };
      const corals = Array.from({ length: 14 }, () => spawnFar(55));
      const jellies = Array.from({ length: 14 }, () => spawnFar(65));
      let nCoral = 0, nJelly = 0, score = 0, stuck = 0, t = 0;
      const histX = new Float32Array(30), histY = new Float32Array(30);
      const rawExt = new Float32Array(nIn);

      return {
        get state() {
          const tAng = tidePhase + t * (2 * Math.PI / 750);
          return { ax, ay, corals, jellies, tideX: Math.cos(tAng), tideY: Math.sin(tAng), inPerm, outPerm };
        },
        sense(ext) {
          rawExt.fill(0);
          const tAng = tidePhase + t * (2 * Math.PI / 750);
          const tideX = Math.cos(tAng), tideY = Math.sin(tAng);
          // 8 distance-gated directional Coral sensors (0..7, range 210)
          for (const c of corals) {
            const d = Math.hypot(c.x - ax, c.y - ay);
            if (d < 210) {
              const ang = Math.atan2(c.y - ay, c.x - ax), prox = 1 - d / 210;
              for (let k = 0; k < 8; k++) {
                const cs = Math.cos(ang - k * (Math.PI / 4));
                if (cs > 0) { const v = cs * cs * (2.0 + 9.5 * prox); if (v > rawExt[k]) rawExt[k] = v; }
              }
            }
          }
          // 8 distance-gated directional Jellyfish sensors (8..15, range 185)
          for (const j of jellies) {
            const d = Math.hypot(j.x - ax, j.y - ay);
            if (d < 185) {
              const ang = Math.atan2(j.y - ay, j.x - ax), prox = 1 - d / 185;
              for (let k = 0; k < 8; k++) {
                const cs = Math.cos(ang - k * (Math.PI / 4));
                if (cs > 0) { const v = cs * cs * (2.0 + 9.5 * prox); if (v > rawExt[8 + k]) rawExt[8 + k] = v; }
              }
            }
          }
          // 4 ocean tide sensors (16..19)
          rawExt[16] = tideX > 0 ? 8.5 * tideX : 0;
          rawExt[17] = tideX < 0 ? -8.5 * tideX : 0;
          rawExt[18] = tideY > 0 ? 8.5 * tideY : 0;
          rawExt[19] = tideY < 0 ? -8.5 * tideY : 0;
          // 4 wall sensors (20..23)
          rawExt[20] = ax < 38 ? 11.0 : 0;
          rawExt[21] = ax > W - 38 ? 11.0 : 0;
          rawExt[22] = ay < 38 ? 11.0 : 0;
          rawExt[23] = ay > H - 38 ? 11.0 : 0;
          for (let i = 0; i < nIn; i++) ext[i] = rawExt[inPerm[i]];
        },
        act(out) {
          const rM = new Float64Array(nOut);
          for (let m = 0; m < nOut; m++) rM[outPerm[m]] = out.rates[m];
          let scale = 1 / 6;
          for (let k = 0; k < 8; k++) if (rM[k] > scale) scale = rM[k];
          let fx = 0, fy = 0;
          for (let k = 0; k < 8; k++) {
            const tk = rM[k] / scale;
            fx += tk * Math.cos(thrAngs[k]);
            fy += tk * Math.sin(thrAngs[k]);
          }
          const tAng = tidePhase + t * (2 * Math.PI / 750);
          const tideX = 0.34 * Math.cos(tAng), tideY = 0.34 * Math.sin(tAng);
          vx = 0.76 * vx + 1.15 * fx + tideX;
          vy = 0.76 * vy + 1.15 * fy + tideY;
          const sp = Math.hypot(vx, vy);
          if (sp > 3.9) { vx *= 3.9 / sp; vy *= 3.9 / sp; }
          let nx = ax + vx, ny = ay + vy, bumped = 0;
          if (nx < 16 || nx > W - 16) { bumped = 1; nx = clamp(nx, 16, W - 16); vx *= -0.45; }
          if (ny < 16 || ny > H - 16) { bumped = 1; ny = clamp(ny, 16, H - 16); vy *= -0.45; }
          ax = nx; ay = ny;

          // Drift jellies gently
          for (const j of jellies) {
            j.x += j.dx + 0.18 * tideX; j.y += j.dy + 0.18 * tideY;
            if (j.x < 28 || j.x > W - 28) { j.dx *= -1; j.x = clamp(j.x, 28, W - 28); }
            if (j.y < 28 || j.y > H - 28) { j.dy *= -1; j.y = clamp(j.y, 28, H - 28); }
          }

          const h = t % 30;
          if (t >= 30) { const ddx = ax - histX[h], ddy = ay - histY[h]; if (ddx * ddx + ddy * ddy < 64) stuck++; }
          histX[h] = ax; histY[h] = ay;

          let pos = 0, neg = 0;
          for (const c of corals) {
            if (Math.hypot(c.x - ax, c.y - ay) < PICK_R) {
              nCoral++; pos += 1.5; score += 1.5;
              const p = spawnFar(95); c.x = p.x; c.y = p.y;
            }
          }
          for (const j of jellies) {
            if (Math.hypot(j.x - ax, j.y - ay) < JELLY_R) {
              nJelly++; neg += 1.6; score -= 1.6;
              const p = spawnFar(105); j.x = p.x; j.y = p.y;
            }
          }
          t++;
          return { pos, neg, pain: bumped };
        },
        summary() { return { score: +score.toFixed(2), extra1: nCoral, extra2: nJelly, stuck }; },
      };
    },
  };
}

// ============================================================================
// V2: TWIN-FIN SONAR SUBMARINE — 2-PHASE PEARL HARVEST & REEF DELIVERY (nOut=5!)
// ============================================================================
function makeTwinFinSonarReef(SA) {
  const W = 580, H = 580, PEARL_R = 25, REEF_R = 36, MINE_R = 22;
  const nIn = 23, nOut = 5;
  const inPerm = makeScramble(SA, nIn, 0x75C00201);
  const outPerm = makeScramble(SA, nOut, 0x75C00202);
  const sectAngs = [-2.0, -1.2, -0.4, 0.4, 1.2, 2.0];
  const spec = SA.makeSpec({
    inputs: Array.from({ length: nIn }, (_, i) => ({ name: 'sf' + i, group: 'sf', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: nOut }, (_, m) => ({ name: 'sm' + m, group: 'sm', tag: 4, pos: [0, 0], bias: 3.0 })),
  });

  return {
    spec,
    create(rSeed) {
      const rng = SA.mulberry32(rSeed);
      let ax = 140 + rng() * (W - 280), ay = 140 + rng() * (H - 280), angle = rng() * Math.PI * 2, speed = 1.6;
      const spawnFar = (minD) => {
        let x, y;
        do { x = 42 + rng() * (W - 84); y = 42 + rng() * (H - 84); } while (Math.hypot(x - ax, y - ay) < minD);
        return { x, y, dx: (rng() - 0.5) * 0.55, dy: (rng() - 0.5) * 0.55 };
      };
      const pearls = Array.from({ length: 12 }, () => spawnFar(65));
      const mines = Array.from({ length: 10 }, () => spawnFar(80));
      let reef = spawnFar(150);
      let carrying = 0, nDeliv = 0, nMine = 0, score = 0, stuck = 0, t = 0;
      const histX = new Float32Array(30), histY = new Float32Array(30);
      const rawExt = new Float32Array(nIn);

      return {
        get state() { return { ax, ay, angle, carrying, pearls, reef, mines, inPerm, outPerm }; },
        sense(ext) {
          rawExt.fill(0);
          // 6 egocentric Pearl sonar sectors (0..5, active when empty)
          if (!carrying) {
            for (const p of pearls) {
              const d = Math.hypot(p.x - ax, p.y - ay);
              if (d < 260) {
                const rel = wrapAng(Math.atan2(p.y - ay, p.x - ax) - angle), prox = 1 - d / 260;
                for (let k = 0; k < 6; k++) {
                  const cs = Math.cos(rel - sectAngs[k]);
                  if (cs > 0) { const v = cs * cs * (2.2 + 9.5 * prox); if (v > rawExt[k]) rawExt[k] = v; }
                }
              }
            }
          } else {
            // 6 egocentric Reef Sanctuary sonar sectors (6..11, active when carrying, long-range 520)
            const d = Math.hypot(reef.x - ax, reef.y - ay);
            const rel = wrapAng(Math.atan2(reef.y - ay, reef.x - ax) - angle), prox = clamp(1 - d / 540, 0.1, 1.0);
            for (let k = 0; k < 6; k++) {
              const cs = Math.cos(rel - sectAngs[k]);
              if (cs > 0) rawExt[6 + k] = cs * cs * (2.5 + 9.5 * prox);
            }
          }
          // 6 egocentric Sea Mine sonar sectors (12..17, always active, range 175)
          for (const m of mines) {
            const d = Math.hypot(m.x - ax, m.y - ay);
            if (d < 175) {
              const rel = wrapAng(Math.atan2(m.y - ay, m.x - ax) - angle), prox = 1 - d / 175;
              for (let k = 0; k < 6; k++) {
                const cs = Math.cos(rel - sectAngs[k]);
                if (cs > 0) { const v = cs * cs * (2.0 + 9.5 * prox); if (v > rawExt[12 + k]) rawExt[12 + k] = v; }
              }
            }
          }
          // 2 proprioceptive carrying state sensors (18..19)
          rawExt[18] = carrying ? 0 : 9.0;
          rawExt[19] = carrying ? 9.0 : 0;
          // 3 egocentric hull wall sensors (20..22: left/front/right)
          const feel = [angle - 0.85, angle, angle + 0.85];
          for (let k = 0; k < 3; k++) {
            const fx = ax + Math.cos(feel[k]) * 38, fy = ay + Math.sin(feel[k]) * 38;
            if (fx < 18 || fx > W - 18 || fy < 18 || fy > H - 18) rawExt[20 + k] = 11.0;
          }
          for (let i = 0; i < nIn; i++) ext[i] = rawExt[inPerm[i]];
        },
        act(out) {
          const rM = new Float64Array(nOut);
          for (let m = 0; m < nOut; m++) rM[outPerm[m]] = out.rates[m];
          let scale = 1 / 6;
          for (let k = 0; k < 5; k++) if (rM[k] > scale) scale = rM[k];
          const finL = rM[0] / scale, finR = rM[1] / scale, surge = rM[2] / scale, brake = rM[3] / scale, rev = rM[4] / scale;
          const turn = (finR - finL) * 0.24;
          angle = wrapAng(angle + turn);
          const thrust = 1.6 + 2.4 * surge + 0.45 * (finL + finR) - 1.1 * brake - 0.9 * rev;
          speed = clamp(0.70 * speed + 0.30 * thrust, 0.75, 3.8);
          let nx = ax + Math.cos(angle) * speed, ny = ay + Math.sin(angle) * speed, bumped = 0;
          if (nx < 16 || nx > W - 16) { bumped = 1; nx = clamp(nx, 16, W - 16); angle = wrapAng(Math.PI - angle); }
          if (ny < 16 || ny > H - 16) { bumped = 1; ny = clamp(ny, 16, H - 16); angle = wrapAng(-angle); }
          ax = nx; ay = ny;

          for (const m of mines) {
            m.x += m.dx; m.y += m.dy;
            if (m.x < 30 || m.x > W - 30) { m.dx *= -1; m.x = clamp(m.x, 30, W - 30); }
            if (m.y < 30 || m.y > H - 30) { m.dy *= -1; m.y = clamp(m.y, 30, H - 30); }
          }

          const h = t % 30;
          if (t >= 30) { const ddx = ax - histX[h], ddy = ay - histY[h]; if (ddx * ddx + ddy * ddy < 64) stuck++; }
          histX[h] = ax; histY[h] = ay;

          let pos = 0, neg = 0;
          if (!carrying) {
            for (const p of pearls) {
              if (Math.hypot(p.x - ax, p.y - ay) < PEARL_R) {
                carrying = 1; pos += 1.0; score += 1.0;
                const np = spawnFar(110); p.x = np.x; p.y = np.y;
                break;
              }
            }
          } else if (Math.hypot(reef.x - ax, reef.y - ay) < REEF_R) {
            carrying = 0; nDeliv++; pos += 2.5; score += 2.5;
            reef = spawnFar(170);
          }
          for (const m of mines) {
            if (Math.hypot(m.x - ax, m.y - ay) < MINE_R) {
              nMine++; neg += 1.8; score -= 1.8;
              const nm = spawnFar(120); m.x = nm.x; m.y = nm.y;
            }
          }
          t++;
          return { pos, neg, pain: bumped };
        },
        summary() { return { score: +score.toFixed(2), extra1: nDeliv, extra2: nMine, stuck }; },
      };
    },
  };
}

// ============================================================================
// V3: TRIWHEEL BEACON FORGE — ASYMMETRIC TREAD+STRAFE + HYBRID THERMAL/NUGGET WORLD
// ============================================================================
function makeTriwheelBeaconForge(SA) {
  const W = 560, H = 560, NUG_R = 22;
  const nIn = 23, nOut = 3;
  const inPerm = makeScramble(SA, nIn, 0x75C00301);
  const outPerm = makeScramble(SA, nOut, 0x75C00302);
  const spec = SA.makeSpec({
    inputs: Array.from({ length: nIn }, (_, i) => ({ name: 'tf' + i, group: 'tf', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: nOut }, (_, m) => ({ name: 'tm' + m, group: 'tm', tag: 4, pos: [0, 0], bias: 3.0 })),
  });

  return {
    spec,
    create(rSeed) {
      const rng = SA.mulberry32(rSeed);
      let ax = 140 + rng() * (W - 280), ay = 140 + rng() * (H - 280), angle = rng() * Math.PI * 2;
      const spawnFar = (minD) => {
        let x, y;
        do { x = 44 + rng() * (W - 88); y = 44 + rng() * (H - 88); } while (Math.hypot(x - ax, y - ay) < minD);
        return { x, y };
      };
      let gx = 150 + rng() * (W - 300), gy = 150 + rng() * (H - 300), gvx = (rng() - 0.5) * 0.5, gvy = (rng() - 0.5) * 0.5;
      let sx = 120 + rng() * (W - 240), sy = 120 + rng() * (H - 240), svx = (rng() - 0.5) * 0.6, svy = (rng() - 0.5) * 0.6;
      if (Math.hypot(sx - gx, sy - gy) < 160) { sx = W - gx; sy = H - gy; }
      const nuggets = Array.from({ length: 12 }, () => spawnFar(55));
      let nNug = 0, ringTicks = 0, acidTicks = 0, score = 0, stuck = 0, t = 0;
      const histX = new Float32Array(30), histY = new Float32Array(30);
      const rawExt = new Float32Array(nIn);

      return {
        get state() { return { ax, ay, angle, gx, gy, sx, sy, nuggets, inPerm, outPerm }; },
        sense(ext) {
          rawExt.fill(0);
          // 8 egocentric distance-gated Gold Nugget directional rays (0..7, range 220)
          for (const n of nuggets) {
            const d = Math.hypot(n.x - ax, n.y - ay);
            if (d < 220) {
              const rel = wrapAng(Math.atan2(n.y - ay, n.x - ax) - angle), prox = 1 - d / 220;
              for (let k = 0; k < 8; k++) {
                const cs = Math.cos(rel - k * (Math.PI / 4));
                if (cs > 0) { const v = cs * cs * (2.2 + 9.5 * prox); if (v > rawExt[k]) rawExt[k] = v; }
              }
            }
          }
          // 6 egocentric Gold Vent bearing & thermal-band sensors (8..13)
          const gd = Math.hypot(gx - ax, gy - ay);
          const gRel = wrapAng(Math.atan2(gy - ay, gx - ax) - angle);
          for (let k = 0; k < 4; k++) {
            const cs = Math.cos(gRel - k * (Math.PI / 2));
            if (cs > 0) rawExt[8 + k] = cs * cs * (2.0 + 9.0 * Math.exp(-gd / 200));
          }
          rawExt[12] = (gd >= 34 && gd <= 112) ? 10.5 : 0; // Optimal Goldilocks warm ring
          rawExt[13] = gd < 34 ? 11.5 : 0;                 // Scalding core
          // 6 egocentric Sulfur Vent bearing & acid-zone sensors (14..19)
          const sd = Math.hypot(sx - ax, sy - ay);
          const sRel = wrapAng(Math.atan2(sy - ay, sx - ax) - angle);
          if (sd < 240) {
            const prox = 1 - sd / 240;
            for (let k = 0; k < 4; k++) {
              const cs = Math.cos(sRel - k * (Math.PI / 2));
              if (cs > 0) rawExt[14 + k] = cs * cs * (2.0 + 9.5 * prox);
            }
          }
          rawExt[18] = (sd < 135 && sd >= 92) ? 9.5 : 0;
          rawExt[19] = sd < 92 ? 11.5 : 0;
          // 3 egocentric wall bumpers (20..22)
          const feel = [angle - 0.85, angle, angle + 0.85];
          for (let k = 0; k < 3; k++) {
            const fx = ax + Math.cos(feel[k]) * 36, fy = ay + Math.sin(feel[k]) * 36;
            if (fx < 18 || fx > W - 18 || fy < 18 || fy > H - 18) rawExt[20 + k] = 11.0;
          }
          for (let i = 0; i < nIn; i++) ext[i] = rawExt[inPerm[i]];
        },
        act(out) {
          const rM = new Float64Array(nOut);
          for (let m = 0; m < nOut; m++) rM[outPerm[m]] = out.rates[m];
          let scale = 1 / 6;
          for (let k = 0; k < 3; k++) if (rM[k] > scale) scale = rM[k];
          const trL = rM[0] / scale, trR = rM[1] / scale, strafe = (rM[2] / scale - 0.55) * 1.9;
          const fwd = 1.4 + 2.3 * 0.5 * (trL + trR);
          const turn = (trR - trL) * 0.23;
          angle = wrapAng(angle + turn);
          const dx = Math.cos(angle) * fwd - Math.sin(angle) * strafe;
          const dy = Math.sin(angle) * fwd + Math.cos(angle) * strafe;
          let nx = ax + dx, ny = ay + dy, bumped = 0;
          if (nx < 16 || nx > W - 16) { bumped = 1; nx = clamp(nx, 16, W - 16); angle = wrapAng(Math.PI - angle); }
          if (ny < 16 || ny > H - 16) { bumped = 1; ny = clamp(ny, 16, H - 16); angle = wrapAng(-angle); }
          ax = nx; ay = ny;

          // Migrate vents smoothly
          gx += gvx; gy += gvy;
          if (gx < 95 || gx > W - 95) { gvx *= -1; gx = clamp(gx, 95, W - 95); }
          if (gy < 95 || gy > H - 95) { gvy *= -1; gy = clamp(gy, 95, H - 95); }
          sx += svx; sy += svy;
          if (sx < 90 || sx > W - 90) { svx *= -1; sx = clamp(sx, 90, W - 90); }
          if (sy < 90 || sy > H - 90) { svy *= -1; sy = clamp(sy, 90, H - 90); }
          if (Math.hypot(sx - gx, sy - gy) < 155) {
            const ang = Math.atan2(sy - gy, sx - gx);
            svx = Math.cos(ang) * 0.55; svy = Math.sin(ang) * 0.55;
          }

          const h = t % 30;
          if (t >= 30) { const ddx = ax - histX[h], ddy = ay - histY[h]; if (ddx * ddx + ddy * ddy < 64) stuck++; }
          histX[h] = ax; histY[h] = ay;

          let pos = 0, neg = 0;
          const gd = Math.hypot(gx - ax, gy - ay);
          if (gd >= 34 && gd <= 112) { ringTicks++; pos += 0.04; score += 0.04; }
          else if (gd < 34) { neg += 0.12; score -= 0.12; }
          const sd = Math.hypot(sx - ax, sy - ay);
          if (sd < 92) { acidTicks++; neg += 0.09; score -= 0.09; }
          for (const n of nuggets) {
            if (Math.hypot(n.x - ax, n.y - ay) < NUG_R) {
              nNug++; pos += 1.2; score += 1.2;
              const np = spawnFar(85); n.x = np.x; n.y = np.y;
            }
          }
          t++;
          return { pos, neg, pain: bumped };
        },
        summary() { return { score: +score.toFixed(2), extra1: nNug, extra2: acidTicks, stuck }; },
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
      name: 'V1_octopod_tide_coral', factory: makeOctopodTideCoral(SA), rounds: 4, ticks: 1500,
      oracle(task, out) {
        const s = task.state, nOut = out.rates.length;
        let nc = s.corals[0], ncd = 1e9;
        for (const c of s.corals) { const d = Math.hypot(c.x - s.ax, c.y - s.ay); if (d < ncd) { ncd = d; nc = c; } }
        let tx = (nc.x - s.ax) / (ncd + 1e-6), ty = (nc.y - s.ay) / (ncd + 1e-6);
        for (const j of s.jellies) {
          const d = Math.hypot(s.ax - j.x, s.ay - j.y);
          if (d < 85) { tx += 3.0 * (s.ax - j.x) / (d + 1e-6); ty += 3.0 * (s.ay - j.y) / (d + 1e-6); }
        }
        const want = Math.atan2(ty, tx);
        const raw = new Float64Array(nOut);
        for (let k = 0; k < 8; k++) raw[k] = 0.04 + 0.36 * Math.max(0, Math.cos(want - k * (Math.PI / 4)));
        for (let m = 0; m < nOut; m++) out.rates[m] = raw[s.outPerm[m]];
      },
    },
    {
      name: 'V2_twin_fin_sonar_reef', factory: makeTwinFinSonarReef(SA), rounds: 4, ticks: 1500,
      oracle(task, out) {
        const s = task.state, nOut = out.rates.length;
        let tx, ty;
        if (!s.carrying) {
          let np = s.pearls[0], npd = 1e9;
          for (const p of s.pearls) { const d = Math.hypot(p.x - s.ax, p.y - s.ay); if (d < npd) { npd = d; np = p; } }
          tx = (np.x - s.ax) / (npd + 1e-6); ty = (np.y - s.ay) / (npd + 1e-6);
        } else {
          const rd = Math.hypot(s.reef.x - s.ax, s.reef.y - s.ay) + 1e-6;
          tx = (s.reef.x - s.ax) / rd; ty = (s.reef.y - s.ay) / rd;
        }
        for (const m of s.mines) {
          const d = Math.hypot(s.ax - m.x, s.ay - m.y);
          if (d < 78) { tx += 3.2 * (s.ax - m.x) / (d + 1e-6); ty += 3.2 * (s.ay - m.y) / (d + 1e-6); }
        }
        const diff = wrapAng(Math.atan2(ty, tx) - s.angle);
        const raw = new Float64Array(nOut);
        raw[0] = diff < -0.1 ? 0.36 : 0.10;
        raw[1] = diff > 0.1 ? 0.36 : 0.10;
        raw[2] = 0.36;
        raw[3] = 0.04;
        raw[4] = 0.04;
        for (let m = 0; m < nOut; m++) out.rates[m] = raw[s.outPerm[m]];
      },
    },
    {
      name: 'V3_triwheel_beacon_forge', factory: makeTriwheelBeaconForge(SA), rounds: 4, ticks: 1500,
      oracle(task, out) {
        const s = task.state, nOut = out.rates.length;
        const gd = Math.hypot(s.gx - s.ax, s.gy - s.ay) + 1e-6;
        let tx = (s.gx - s.ax) / gd, ty = (s.gy - s.ay) / gd;
        if (gd < 55) { tx = -tx; ty = -ty; } // orbit optimal ring!
        const sd = Math.hypot(s.ax - s.sx, s.ay - s.sy) + 1e-6;
        if (sd < 130) { tx += 3.0 * (s.ax - s.sx) / sd; ty += 3.0 * (s.ay - s.sy) / sd; }
        const diff = wrapAng(Math.atan2(ty, tx) - s.angle);
        const raw = new Float64Array(nOut);
        // turn = (trR - trL) * 0.23 -> diff > 0 wants trR > trL!
        raw[0] = diff < -0.1 ? 0.34 : 0.12;
        raw[1] = diff > 0.1 ? 0.34 : 0.12;
        raw[2] = 0.18;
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
    const rng = SA.mulberry32(0xCA5EC001);
    const ou = new Float64Array(nOut);
    for (let r = 0; r < w.rounds; r++) {
      const task = w.factory.create(66001 + r * 97);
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
      const task = w.factory.create(66001 + r * 97);
      for (let t = 0; t < w.ticks; t++) {
        ext.fill(0); task.sense(ext);
        for (let i = 0; i < nIn; i++) { if (ext[i] < sMin[i]) sMin[i] = ext[i]; if (ext[i] > sMax[i]) sMax[i] = ext[i]; }
        w.oracle(task, out);
        task.act(out);
      }
      oracScore += task.summary().score;
    }
    let activeSens = 0;
    for (let i = 0; i < nIn; i++) if (sMax[i] - sMin[i] > 0.25) activeSens++;
    const randStkPct = +(100 * randStuck / (w.rounds * w.ticks)).toFixed(1);
    const pass = (randStkPct < 30) && (activeSens >= Math.floor(0.75 * nIn)) && (oracScore > randScore + 10);
    report.push({
      name: w.name, nIn, nOut,
      randScore: +randScore.toFixed(1), randStkPct,
      oracleScore: +oracScore.toFixed(1), activeSens: `${activeSens}/${nIn}`, pass,
    });
  }
  return report;
}

// ============================================================================
// SCRAMBLE CONTROL (Compartment-preserving structural wiring scramble)
// ============================================================================
function scrambleBrainWiring(SA, brain, seed) {
  const N = brain.N, nIn = brain.nIn, nHid = brain.nHid, o0 = nIn + nHid;
  const W2 = new Float32Array(N * N), P2 = new Uint8Array(N * N);
  const r = SA.mulberry32((seed ^ 0x5C4A1B1E) >>> 0);
  const compOf = idx => idx < nIn ? 0 : (idx < o0 ? 1 : 2);
  const nodesIn = [[], [], []];
  for (let i = 0; i < N; i++) nodesIn[compOf(i)].push(i);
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
  if (name === 'V1_octopod_tide_coral') return makeOctopodTideCoral(SA);
  if (name === 'V2_twin_fin_sonar_reef') return makeTwinFinSonarReef(SA);
  if (name === 'V3_triwheel_beacon_forge') return makeTriwheelBeaconForge(SA);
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
  console.log('=== FROZEN RUNG 5 UNSEEN HOLDOUT EXAM (UMSB v12, SIZE-MATCHED 4-ARM CONTROLS) ===');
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

  const WORLDS = ['V1_octopod_tide_coral', 'V2_twin_fin_sonar_reef', 'V3_triwheel_beacon_forge'];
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

    console.log('\n=== FROZEN RUNG 5 UNSEEN HOLDOUT RESULTS (UMSB v12, 16 FRESH SEEDS 7533..7548) ===');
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
