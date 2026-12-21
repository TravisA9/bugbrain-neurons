'use strict';
// ============================================================================
// bugexp/run/rung5_unseen_holdout.js
// STRICTLY FROZEN RUNG-5 UNSEEN HOLDOUT EXAM FOR UMSB v8
//
// Evaluates the 100%-FROZEN Universal Modular Spiking Brain rules
// (sc.univGrow=1, pl.univLearn=1, UNIV_RULES — ZERO retuning, ZERO net.js edits)
// ONCE on 3 brand-new unseen embodied worlds/bodies (novel kinematics + novel
// causal tasks NOT in Pillars 1-6), all with anonymous scrambled sensors/motors
// (pos=[0,0], zero body metadata), on 16 fresh unused seeds (7201..7216).
//
// Unseen Holdout Worlds:
//   1. river_rudder_boat      — Hydrodynamic rudder+throttle boat (nOut=3, scrambled)
//                               under reversing lateral river current; buoys vs whirlpools (nIn=23)
//   2. orbital_gravity_probe  — Non-orthogonal 5-thruster inertial probe (nOut=5, scrambled)
//                               in central gravity well tracking an orbiting docking zone (nIn=20)
//   3. crab_delayed_forager   — Sideways-scuttling crab walker (nOut=3, scrambled) solving
//                               delayed working-memory olfactory-cue prey selection (nIn=15)
//
// Usage:
//   node bugexp/run/rung5_unseen_holdout.js --gate-only   (Physics Gate ONLY, 0 SNN lives)
//   node bugexp/run/rung5_unseen_holdout.js --workers=6   (One-shot 16-seed frozen exam, 7201..7216)
// ============================================================================

const fs = require('fs');
const path = require('path');
const { fork } = require('child_process');

const GATE_ONLY = process.argv.includes('--gate-only');
const WORKERS = Math.max(1, Math.min(6, +(process.argv.find(a => a.startsWith('--workers=')) || '--workers=6').split('=')[1] || 6));
const SEED_BASE = 7201;
const N_SEEDS = 16;
const SEEDS = Array.from({ length: N_SEEDS }, (_, i) => SEED_BASE + i);
const OUT_JSON = path.join(__dirname, 'rung5_unseen_holdout_results.json');

function loadSA() {
  return require(path.join(__dirname, '..', 'js', 'node_load.js'))();
}

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }

function makeFrozenUnivGenome(univN, seed) {
  return {
    kind: 'cell',
    seed: seed >>> 0,
    sc: { univGrow: 1, univN },
    pl: { univLearn: 1 },
  };
}

function makePerm(SA, n, seed) {
  const r = SA.mulberry32(seed >>> 0);
  const p = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = (r() * (i + 1)) | 0;
    const t = p[i]; p[i] = p[j]; p[j] = t;
  }
  return p;
}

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
  return Object.assign({}, brain, { W: W2, P: P2 });
}

// ============================================================================
// UNSEEN WORLD 1: river_rudder_boat
// Novel Kinematics: Hydrodynamic rudder-left / rudder-right / propeller-throttle
// (nOut=3, scrambled) with keel slip, angular damping, and a reversing lateral
// cross-current every 375 ticks.
// Novel Task: Collect floating energy buoys (+1) and avoid whirlpools (-1)
// using 7 forward-biased sonar rays (wall, buoy, whirlpool) + 2 hull drift
// slip sensors + 3 hull contact sensors = 26 anonymous scrambled sensors.
// ============================================================================
function makeRiverBoatWorld(SA) {
  const W = 680, H = 480, R = 11, IR = 11, EYE_RANGE = 155;
  const walls = [[12, 12, 668, 12], [668, 12, 668, 468], [668, 468, 12, 468], [12, 468, 12, 12]];
  const rayAngles = [-1.45, -0.95, -0.45, 0, 0.45, 0.95, 1.45];
  const nRays = rayAngles.length;
  const nIn = nRays * 3 + 5; // 21 sonar + 2 lateral current/slip + 3 hull contact = 26
  const nOut = 3; // rudderL, rudderR, throttle (all scrambled!)
  const inPerm = makePerm(SA, nIn, 0xB0A70001);
  const outPerm = makePerm(SA, nOut, 0xB0A70002);
  const spec = SA.makeSpec({
    inputs: Array.from({ length: nIn }, (_, i) => ({ name: 'rb_s' + i, group: 'anon', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: nOut }, (_, m) => ({ name: 'rb_m' + m, group: 'anon', tag: 4, pos: [0, 0], bias: 3.0 })),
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
    outPerm,
    create(rSeed) {
      const rng = SA.mulberry32(rSeed);
      const items = [];
      const spawn = () => {
        let x, y;
        do { x = 32 + rng() * (W - 64); y = 32 + rng() * (H - 64); } while (nearWall(x, y, IR + 12));
        return { x, y, type: rng() < 0.5 ? 1 : 2 };
      };
      for (let i = 0; i < 50; i++) items.push(spawn());
      let ax = 80 + rng() * (W - 160), ay = 80 + rng() * (H - 160);
      let angle = rng() * Math.PI * 2, vx = 0, vy = 0, omega = 0;
      let buoys = 0, whirls = 0, stuck = 0, t = 0;
      const histX = new Float32Array(30), histY = new Float32Array(30);
      const contact = [0, 0, 0], rawExt = new Float32Array(nIn);
      const rays = Array.from({ length: nRays }, () => ({ dist: EYE_RANGE, type: -1 }));

      function currentVec() {
        // Reversing cross-current every 375 ticks
        const sign = ((Math.floor(t / 375)) & 1) === 0 ? 1 : -1;
        return { cx: 0.34 * sign, cy: 0.14 * sign };
      }

      function look() {
        for (let k = 0; k < nRays; k++) {
          const ang = angle + rayAngles[k], dx = Math.cos(ang), dy = Math.sin(ang);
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
          rays[k].dist = best; rays[k].type = type;
        }
        contact[0] = contact[1] = contact[2] = 0;
        for (const s of walls) {
          if (ptSeg2(ax, ay, s) < (R + 5) ** 2) {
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
        get state() { return { ax, ay, angle, vx, vy, items, outPerm }; },
        sense(ext) {
          rawExt.fill(0);
          for (let k = 0; k < nRays; k++) {
            const e = rays[k];
            if (e.type >= 0) rawExt[k * 3 + e.type] = (1 - e.dist / EYE_RANGE) * 10.5;
          }
          // Lateral slip velocity relative to hull normal (port vs starboard)
          const nx = -Math.sin(angle), ny = Math.cos(angle);
          const slip = vx * nx + vy * ny;
          rawExt[nRays * 3 + 0] = slip > 0 ? clamp(slip * 4.5, 0, 10) : 0;
          rawExt[nRays * 3 + 1] = slip < 0 ? clamp(-slip * 4.5, 0, 10) : 0;
          rawExt[nRays * 3 + 2] = contact[0] * 14;
          rawExt[nRays * 3 + 3] = contact[1] * 14;
          rawExt[nRays * 3 + 4] = contact[2] * 14;
          for (let i = 0; i < nIn; i++) ext[i] = rawExt[inPerm[i]];
        },
        act(out) {
          const rM = new Float64Array(nOut);
          for (let m = 0; m < nOut; m++) rM[outPerm[m]] = out.rates[m];
          // rM[0]=rudderL, rM[1]=rudderR, rM[2]=throttle
          const rudder = clamp((rM[0] - rM[1]) * 7.5, -1, 1);
          const throttle = clamp(0.28 + rM[2] * 5.0, 0.25, 1.35);
          const fwdSp = vx * Math.cos(angle) + vy * Math.sin(angle);
          const rudderAuth = 0.45 + 0.55 * clamp(Math.abs(fwdSp) / 3.0, 0, 1);
          omega = 0.68 * omega + 0.068 * rudder * rudderAuth;
          angle += omega;
          // Hydrodynamic keel drag (stronger laterally than longitudinally) + river current
          const hx = Math.cos(angle), hy = Math.sin(angle);
          const sx = -hy, sy = hx;
          let vFwd = vx * hx + vy * hy;
          let vLat = vx * sx + vy * sy;
          vFwd = 0.84 * vFwd + 0.56 * throttle;
          vLat = 0.68 * vLat;
          const cur = currentVec();
          vx = vFwd * hx + vLat * sx + cur.cx * 0.25;
          vy = vFwd * hy + vLat * sy + cur.cy * 0.25;
          const sp = Math.hypot(vx, vy);
          if (sp > 3.7) { vx *= 3.7 / sp; vy *= 3.7 / sp; }
          let nx = ax + vx, ny = ay + vy, bumped = 0;
          if (!nearWall(nx, ny, R)) { ax = nx; ay = ny; }
          else {
            bumped = 1;
            if (!nearWall(nx, ay, R)) { ax = nx; vy *= -0.45; angle += 0.16; }
            else if (!nearWall(ax, ny, R)) { ay = ny; vx *= -0.45; angle += 0.16; }
            else { vx *= -0.5; vy *= -0.5; angle += 0.35; }
          }
          const h = t % 30;
          if (t >= 30) { const ddx = ax - histX[h], ddy = ay - histY[h]; if (ddx * ddx + ddy * ddy < 100) stuck++; }
          histX[h] = ax; histY[h] = ay;
          let f0 = 0, p0 = 0;
          for (let i = 0; i < items.length; i++) {
            const it = items[i], dx = it.x - ax, dy = it.y - ay;
            if (dx * dx + dy * dy < (R + IR) ** 2) {
              if (it.type === 1) { buoys++; f0++; } else { whirls++; p0++; }
              items[i] = spawn();
            }
          }
          t++;
          look();
          return { pos: f0, neg: p0, pain: bumped };
        },
        summary() { return { score: buoys - whirls, extra1: buoys, extra2: whirls, stuck }; },
      };
    },
  };
}

// ============================================================================
// UNSEEN WORLD 2: orbital_gravity_probe
// Novel Kinematics: Non-orthogonal 5-thruster inertial orbital probe (nOut=5,
// scrambled, irregular thruster angles) in a central gravitational well!
// Novel Task: Zero foraging items! Stay inside a continuously orbiting safe
// docking zone around a lethal gravity core (orbit reverses mid-life!).
// Sensors: 8 docking-zone gradient sensors + 8 gravity-core warning sensors +
// 2 zone-state sensors + 2 outer-boundary sensors = 20 anonymous scrambled sensors.
// ============================================================================
function makeOrbitalProbeWorld(SA) {
  const W = 520, H = 520, CX = W / 2, CY = H / 2, R = 10;
  const ORB_R = 135, DOCK_R = 62, CORE_R = 56, OUTER_R = 225;
  const thrusterAngles = [0.0, 1.15, 2.55, 3.85, 5.15]; // Asymmetric non-orthogonal 5-jet body!
  const nIn = 20, nOut = 5;
  const inPerm = makePerm(SA, nIn, 0x05B17001);
  const outPerm = makePerm(SA, nOut, 0x05B17002);
  const spec = SA.makeSpec({
    inputs: Array.from({ length: nIn }, (_, i) => ({ name: 'op_s' + i, group: 'anon', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: nOut }, (_, m) => ({ name: 'op_m' + m, group: 'anon', tag: 4, pos: [0, 0], bias: 3.0 })),
  });

  return {
    spec,
    outPerm,
    thrusterAngles,
    create(rSeed, rnd, rounds) {
      const rng = SA.mulberry32(rSeed);
      let orbAng = rng() * Math.PI * 2;
      const orbDir = rnd < rounds / 2 ? 1 : -1;
      const startAng = orbAng + (rng() - 0.5) * 1.4;
      let ax = CX + Math.cos(startAng) * (ORB_R + (rng() - 0.5) * 40);
      let ay = CY + Math.sin(startAng) * (ORB_R + (rng() - 0.5) * 40);
      let vx = 0, vy = 0;
      let inDock = 0, dangerTicks = 0, score = 0, stuck = 0, t = 0;
      const histX = new Float32Array(30), histY = new Float32Array(30);
      const rawExt = new Float32Array(nIn);

      return {
        get state() {
          const zx = CX + Math.cos(orbAng) * ORB_R;
          const zy = CY + Math.sin(orbAng) * ORB_R;
          return { ax, ay, vx, vy, zx, zy, CX, CY, outPerm, thrusterAngles };
        },
        sense(ext) {
          rawExt.fill(0);
          const zx = CX + Math.cos(orbAng) * ORB_R;
          const zy = CY + Math.sin(orbAng) * ORB_R;
          const dzx = zx - ax, dzy = zy - ay, dDock = Math.hypot(dzx, dzy);
          const aDock = Math.atan2(dzy, dzx);
          const dcx = CX - ax, dcy = CY - ay, dCore = Math.hypot(dcx, dcy);
          const aCore = Math.atan2(dcy, dcx);
          // 8 world-frame directional docking beacon sensors
          for (let k = 0; k < 8; k++) {
            const sAng = k * Math.PI * 2 / 8;
            const cD = Math.cos(aDock - sAng);
            if (cD > 0) rawExt[k] = cD * cD * (4.0 + 8.0 * Math.exp(-dDock / 170));
            const cC = Math.cos(aCore - sAng);
            if (cC > 0 && dCore < 150) rawExt[8 + k] = cC * cC * (1 - dCore / 150) * 11.0;
          }
          // Core & ring telemetry
          rawExt[16] = dDock < DOCK_R ? 10.0 : Math.max(0, 7.0 * Math.exp(-(dDock - DOCK_R) / 90));
          rawExt[17] = dCore < CORE_R + 24 ? clamp((CORE_R + 24 - dCore) * 0.35, 0, 12) : 0;
          rawExt[18] = dCore > OUTER_R - 30 ? clamp((dCore - (OUTER_R - 30)) * 0.30, 0, 12) : 0;
          rawExt[19] = (ax < 34 || ax > W - 34 || ay < 34 || ay > H - 34) ? 12.0 : 0;
          for (let i = 0; i < nIn; i++) ext[i] = rawExt[inPerm[i]];
        },
        act(out) {
          const rM = new Float64Array(nOut);
          for (let m = 0; m < nOut; m++) rM[outPerm[m]] = out.rates[m];
          // Relative 5-thruster vector sum (scale-safe & non-orthogonal)
          let meanR = 0;
          for (let m = 0; m < nOut; m++) meanR += rM[m];
          meanR /= nOut;
          let fx = 0, fy = 0;
          for (let m = 0; m < nOut; m++) {
            const drive = clamp((rM[m] - meanR) * 14.0, -1.2, 1.5);
            fx += drive * Math.cos(thrusterAngles[m]);
            fy += drive * Math.sin(thrusterAngles[m]);
          }
          // Gentle central gravity pull toward (CX, CY)
          const gx = CX - ax, gy = CY - ay, gd = Math.max(24, Math.hypot(gx, gy));
          const gMag = 0.22 * (110 / gd);
          vx = 0.74 * vx + 0.85 * fx + gMag * (gx / gd);
          vy = 0.74 * vy + 0.85 * fy + gMag * (gy / gd);
          const sp = Math.hypot(vx, vy);
          if (sp > 3.6) { vx *= 3.6 / sp; vy *= 3.6 / sp; }
          let nx = ax + vx, ny = ay + vy, bumped = 0;
          if (nx < 18 || nx > W - 18) { bumped = 1; nx = clamp(nx, 18, W - 18); vx *= -0.4; }
          if (ny < 18 || ny > H - 18) { bumped = 1; ny = clamp(ny, 18, H - 18); vy *= -0.4; }
          // Elastic bounce off solid inner core radius 24 so probe never collapses to singularity
          const cd = Math.hypot(nx - CX, ny - CY);
          if (cd < 24) {
            bumped = 1;
            const ux = (nx - CX) / Math.max(1e-6, cd), uy = (ny - CY) / Math.max(1e-6, cd);
            nx = CX + ux * 26; ny = CY + uy * 26;
            vx = ux * 1.4; vy = uy * 1.4;
          }
          ax = nx; ay = ny;
          orbAng += 0.0055 * orbDir;
          const h = t % 30;
          if (t >= 30) { const ddx = ax - histX[h], ddy = ay - histY[h]; if (ddx * ddx + ddy * ddy < 64) stuck++; }
          histX[h] = ax; histY[h] = ay;
          const zx = CX + Math.cos(orbAng) * ORB_R, zy = CY + Math.sin(orbAng) * ORB_R;
          const dDock = Math.hypot(zx - ax, zy - ay);
          const dCore = Math.hypot(CX - ax, CY - ay);
          let pos = 0, neg = 0;
          if (dDock < DOCK_R) { inDock++; pos = 0.12; score += 0.10; }
          else if (dCore < CORE_R || dCore > OUTER_R || dDock > 190) { dangerTicks++; neg = 0.07; score -= 0.05; }
          t++;
          return { pos, neg, pain: bumped };
        },
        summary() { return { score: +score.toFixed(2), extra1: inDock, extra2: dangerTicks, stuck }; },
      };
    },
  };
}

// ============================================================================
// UNSEEN WORLD 3: crab_delayed_forager
// Novel Kinematics: Non-rotating sideways-scuttling crab walker (nOut=3,
// scrambled: crab-left, crab-right, forward-lunge). No heading rotation!
// Novel Task: Episodic delayed working-memory prey capture (115 ticks/trial).
// Ticks 0..13: brief olfactory cue (A or B) flashes and VANISHES.
// Two drifting prey species (Type 1 vs Type 2) swim across the upper reef.
// Crab must remember the vanished cue, scuttle sideways to align, and lunge
// to catch the matching species (+1.5) while avoiding the toxic one (-1.5).
// ============================================================================
function makeCrabDelayedWorld(SA) {
  const W = 400, H = 300, R = 11, PR = 25, TRIAL_T = 115;
  // 5 lateral offset bins for Species 1 + 5 for Species 2 + Cue A + Cue B + 3 boundary sensors = 15
  const binCenters = [-140, -70, 0, 70, 140];
  const nIn = 15, nOut = 3;
  const inPerm = makePerm(SA, nIn, 0xC8AB0001);
  const outPerm = makePerm(SA, nOut, 0xC8AB0002);
  const spec = SA.makeSpec({
    inputs: Array.from({ length: nIn }, (_, i) => ({ name: 'cb_s' + i, group: 'anon', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: nOut }, (_, m) => ({ name: 'cb_m' + m, group: 'anon', tag: 4, pos: [0, 0], bias: 3.0 })),
  });

  return {
    spec,
    outPerm,
    create(rSeed) {
      const rng = SA.mulberry32(rSeed);
      let ax, ay, vx, vy, cue, p1x, p1y, p2x, p2y, p1v, p2v, tInTrial = 0;
      let correct = 0, wrong = 0, timeouts = 0;
      const rawExt = new Float32Array(nIn);

      function resetTrial() {
        ax = W / 2 + (rng() - 0.5) * 30;
        ay = H - 55;
        vx = 0; vy = 0;
        cue = rng() < 0.5 ? 0 : 1;
        const swapX = rng() < 0.5;
        p1x = swapX ? 115 : 285; p1y = 88;
        p2x = swapX ? 285 : 115; p2y = 88;
        p1v = (rng() < 0.5 ? 1 : -1) * 0.35;
        p2v = -p1v;
        tInTrial = 0;
      }
      resetTrial();

      return {
        get state() { return { ax, ay, cue, p1x, p1y, p2x, p2y, tInTrial, outPerm }; },
        sense(ext) {
          rawExt.fill(0);
          const dx1 = p1x - ax, dy1 = Math.max(0, ay - p1y);
          const dx2 = p2x - ax, dy2 = Math.max(0, ay - p2y);
          const d1 = Math.hypot(dx1, dy1), d2 = Math.hypot(dx2, dy2);
          for (let k = 0; k < 5; k++) {
            const g1 = Math.exp(-((dx1 - binCenters[k]) ** 2) / (2 * 52 * 52));
            const g2 = Math.exp(-((dx2 - binCenters[k]) ** 2) / (2 * 52 * 52));
            rawExt[k] = g1 * (4.0 + 7.0 * Math.exp(-d1 / 190));
            rawExt[5 + k] = g2 * (4.0 + 7.0 * Math.exp(-d2 / 190));
          }
          if (tInTrial < 14) {
            rawExt[10] = cue === 0 ? 11.0 : 0;
            rawExt[11] = cue === 1 ? 11.0 : 0;
          }
          rawExt[12] = ax < 26 ? 12.0 : 0;
          rawExt[13] = ax > W - 26 ? 12.0 : 0;
          rawExt[14] = ay < 26 ? 12.0 : 0;
          for (let i = 0; i < nIn; i++) ext[i] = rawExt[inPerm[i]];
        },
        act(out) {
          const rM = new Float64Array(nOut);
          for (let m = 0; m < nOut; m++) rM[outPerm[m]] = out.rates[m];
          // rM[0]=crab-left, rM[1]=crab-right, rM[2]=forward-lunge (toward top of reef, -y)
          const latCmd = clamp((rM[1] - rM[0]) * 9.0, -1.2, 1.2);
          const lungeCmd = clamp(0.32 + rM[2] * 4.5, 0.28, 1.35);
          vx = 0.62 * vx + 1.55 * latCmd;
          vy = 0.62 * vy - 1.05 * lungeCmd;
          let nx = ax + vx, ny = ay + vy, bumped = 0;
          if (nx < 18 || nx > W - 18) { bumped = 1; nx = clamp(nx, 18, W - 18); vx *= -0.3; }
          if (ny < 18 || ny > H - 18) { bumped = 1; ny = clamp(ny, 18, H - 18); vy *= -0.3; }
          ax = nx; ay = ny;
          // Gentle lateral swimming drift of both prey species
          p1x += p1v; if (p1x < 65 || p1x > W - 65) p1v = -p1v;
          p2x += p2v; if (p2x < 65 || p2x > W - 65) p2v = -p2v;
          // Keep prey separated so they don't overlap identically
          if (Math.abs(p1x - p2x) < 70) { p1v = p1x < p2x ? -Math.abs(p1v) : Math.abs(p1v); p2v = -p1v; }
          tInTrial++;
          const hit1 = Math.hypot(p1x - ax, p1y - ay) < R + PR;
          const hit2 = Math.hypot(p2x - ax, p2y - ay) < R + PR;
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
          return { score: +(correct - wrong).toFixed(2), extra1: correct, extra2: wrong, stuck: timeouts };
        },
      };
    },
  };
}

// ============================================================================
// PILLAR 0: Q6 MANDATORY PHYSICS GATE (ZERO SNN LIVES)
// ============================================================================
function runPhysicsGate(SA) {
  const results = [];
  function checkWorld(name, factory, oracleFn) {
    const nIn = factory.spec.nIn, nOut = factory.spec.nOut;
    const ext = new Float32Array(nIn);
    const rng = SA.mulberry32(0x6A7E5001);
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

    const tOra = factory.create(777, 0, 8);
    const oOut = { rates: new Float64Array(nOut), spikes: new Uint16Array(nOut) };
    for (let t = 0; t < 1500; t++) {
      ext.fill(0); tOra.sense(ext);
      oracleFn(tOra.state, oOut.rates, t);
      tOra.act(oOut);
    }
    const oSum = tOra.summary();
    const pass = randStk < 20 && activeSens >= Math.floor(nIn * 0.85) && oSum.score > rSum.score + 10;
    results.push({ name, nIn, nOut, randScore: rSum.score, randStkPct: randStk, activeSens: `${activeSens}/${nIn}`, oracleScore: oSum.score, pass });
  }

  checkWorld('river_rudder_boat', makeRiverBoatWorld(SA), (st, r) => {
    let best = null, bd = 1e9;
    for (const it of st.items) if (it.type === 1) { const d = Math.hypot(it.x - st.ax, it.y - st.ay); if (d < bd) { bd = d; best = it; } }
    const rel = best ? Math.atan2(Math.sin(Math.atan2(best.y - st.ay, best.x - st.ax) - st.angle), Math.cos(Math.atan2(best.y - st.ay, best.x - st.ax) - st.angle)) : 0;
    const raw = [rel > 0.08 ? 0.26 : 0.08, rel < -0.08 ? 0.26 : 0.08, Math.abs(rel) < 0.7 ? 0.24 : 0.08];
    for (let m = 0; m < 3; m++) r[m] = raw[st.outPerm[m]];
  });

  checkWorld('orbital_gravity_probe', makeOrbitalProbeWorld(SA), (st, r) => {
    const dx = st.zx - st.ax, dy = st.zy - st.ay;
    const ang = Math.atan2(dy, dx);
    const raw = st.thrusterAngles.map(ta => 0.14 + 0.14 * Math.cos(ang - ta));
    for (let m = 0; m < 5; m++) r[m] = raw[st.outPerm[m]];
  });

  checkWorld('crab_delayed_forager', makeCrabDelayedWorld(SA), (st, r) => {
    const tx = st.cue === 0 ? st.p1x : st.p2x;
    const dx = tx - st.ax;
    const raw = [dx < -10 ? 0.26 : 0.06, dx > 10 ? 0.26 : 0.06, Math.abs(dx) < 55 ? 0.26 : 0.08];
    for (let m = 0; m < 3; m++) r[m] = raw[st.outPerm[m]];
  });

  return results;
}

// ============================================================================
// GENERIC EPISODE RUNNER (Exact same protocol as univ_proof_suite.js)
// ============================================================================
function runUnseenWorld(SA, worldFactory, univN, seed, rounds, ticks, control) {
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

  let totScore = 0, totExtra1 = 0, totExtra2 = 0, totStuck = 0, totTicks = 0;
  let rFirst = 0, rLast = 0;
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
    totScore += st.score;
    totExtra1 += st.extra1 || 0;
    totExtra2 += st.extra2 || 0;
    totStuck += st.stuck || 0;
    totTicks += ticks;
    if (rnd < half) rFirst += st.score; else rLast += st.score;
  }

  SA.params.plasticity = prevPlast;
  const U = net.univ;
  let meanAssocR = 0, activeAssoc = 0;
  for (let a = 0; a < U.nA; a++) { const rv = U.rSlow[U.assocList[a]]; meanAssocR += rv; if (rv > 0.004) activeAssoc++; }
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
    activePct: +(100 * activeAssoc / Math.max(1, U.nA)).toFixed(1),
    nan: U.nanCount,
    clips: U.hardClips,
  };
}

function runSingleJob(SA, job) {
  let factory;
  if (job.world === 'river_rudder_boat') factory = makeRiverBoatWorld(SA);
  else if (job.world === 'orbital_gravity_probe') factory = makeOrbitalProbeWorld(SA);
  else if (job.world === 'crab_delayed_forager') factory = makeCrabDelayedWorld(SA);
  else throw new Error('Unknown world: ' + job.world);
  return runUnseenWorld(SA, factory, job.univN, job.seed, job.rounds, job.ticks, job.control);
}

// ---- Worker entrypoint ----
if (process.argv.includes('--worker')) {
  const SA = loadSA();
  process.on('message', msg => {
    if (msg.type === 'run') {
      const res = runSingleJob(SA, msg.job);
      process.send({ type: 'done', id: msg.id, res });
    } else if (msg.type === 'exit') {
      process.exit(0);
    }
  });
  process.send({ type: 'ready' });
} else {
  // ---- Master entrypoint ----
  const SA = loadSA();
  console.log(`\n=== STRICTLY FROZEN RUNG-5 UNSEEN HOLDOUT EXAM (UMSB v8, seeds ${SEEDS[0]}..${SEEDS[SEEDS.length - 1]}) ===`);
  console.log(`Frozen UNIV_RULES: ${JSON.stringify(SA.UNIV_RULES)}`);

  console.log('\n--- PILLAR 0: Q6 MANDATORY PHYSICS GATE (UNSEEN WORLDS, 0 SNN LIVES) ---');
  const gate = runPhysicsGate(SA);
  let allGatePass = true;
  for (const g of gate) {
    if (!g.pass) allGatePass = false;
    console.log(`  [${g.pass ? 'PASS' : 'FAIL'}] ${g.name.padEnd(24)} nIn=${String(g.nIn).padStart(2)} nOut=${g.nOut} | rand=${String(g.randScore).padStart(6)} (stk=${g.randStkPct}%) | oracle=${String(g.oracleScore).padStart(6)} | sens=${g.activeSens}`);
  }
  if (!allGatePass) {
    console.error('PHYSICS GATE FAILED! Aborting before any SNN run.');
    process.exit(1);
  }
  if (GATE_ONLY) {
    console.log('\n[GATE-ONLY MODE] All 3 unseen worlds PASSED Q6 Physics Gate cleanly (0 SNN lives run).');
    process.exit(0);
  }

  // Build frozen holdout jobs: 3 unseen worlds x 6 arms x 16 fresh seeds = 288 lives
  const worlds = ['river_rudder_boat', 'orbital_gravity_probe', 'crab_delayed_forager'];
  const jobs = [];
  let jid = 0;
  for (const w of worlds) {
    for (const seed of SEEDS) {
      // Multi-scale frozen ladder (zero retuning)
      jobs.push({ id: jid++, group: `${w}_N128`, world: w, univN: 128, seed, rounds: 8, ticks: 1500, control: 'full' });
      jobs.push({ id: jid++, group: `${w}_N256`, world: w, univN: 256, seed, rounds: 8, ticks: 1500, control: 'full' });
      jobs.push({ id: jid++, group: `${w}_N512`, world: w, univN: 512, seed, rounds: 8, ticks: 1500, control: 'full' });
      // Paired causal controls at N=256
      jobs.push({ id: jid++, group: `${w}_NL`,    world: w, univN: 256, seed, rounds: 8, ticks: 1500, control: 'noLearn' });
      jobs.push({ id: jid++, group: `${w}_Shuf`,  world: w, univN: 256, seed, rounds: 8, ticks: 1500, control: 'shuffle' });
      jobs.push({ id: jid++, group: `${w}_Scram`, world: w, univN: 256, seed, rounds: 8, ticks: 1500, control: 'scramble' });
    }
  }

  console.log(`\nRunning ${jobs.length} frozen SNN lives across ${WORKERS} parallel workers...`);
  const t0 = Date.now();
  const results = new Array(jobs.length);
  let nextJob = 0, completed = 0;
  const workers = [];

  for (let w = 0; w < WORKERS; w++) {
    const child = fork(__filename, ['--worker']);
    workers.push(child);
    child.on('message', msg => {
      if (msg.type === 'ready' || msg.type === 'done') {
        if (msg.type === 'done') {
          results[msg.id] = msg.res;
          completed++;
          if (completed % 24 === 0 || completed === jobs.length) {
            const el = ((Date.now() - t0) / 1000).toFixed(1);
            console.log(`  Progress: ${completed}/${jobs.length} lives (${el}s)`);
          }
        }
        if (nextJob < jobs.length) {
          const job = jobs[nextJob++];
          child.send({ type: 'run', id: job.id, job });
        } else if (completed === jobs.length) {
          for (const ch of workers) ch.send({ type: 'exit' });
          summarize(gate, jobs, results, (Date.now() - t0) / 1000);
        }
      }
    });
  }
}

function summarize(gate, jobs, results, elapsedSec) {
  const byGroup = {};
  let totalNaN = 0, totalClips = 0;
  for (let i = 0; i < jobs.length; i++) {
    const g = jobs[i].group;
    if (!byGroup[g]) byGroup[g] = [];
    byGroup[g].push({ seed: jobs[i].seed, ...results[i] });
    totalNaN += results[i].nan || 0;
    totalClips += results[i].clips || 0;
  }
  function mean(arr, k) { return arr.reduce((a, x) => a + x[k], 0) / Math.max(1, arr.length); }
  function wlt(a, b) {
    let w = 0, l = 0, t = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i].score > b[i].score) w++;
      else if (a[i].score < b[i].score) l++;
      else t++;
    }
    return `${w}-${l}-${t}`;
  }

  console.log(`\n===============================================================================`);
  console.log(`FROZEN RUNG-5 UNSEEN HOLDOUT SUMMARY (${elapsedSec.toFixed(1)}s, seeds ${SEEDS[0]}..${SEEDS[SEEDS.length - 1]}, NaN=${totalNaN}, Clips=${totalClips})`);
  console.log(`===============================================================================`);
  const summary = {};
  for (const w of ['river_rudder_boat', 'orbital_gravity_probe', 'crab_delayed_forager']) {
    const g128 = byGroup[`${w}_N128`];
    const g256 = byGroup[`${w}_N256`];
    const g512 = byGroup[`${w}_N512`];
    const gNL  = byGroup[`${w}_NL`];
    const gSh  = byGroup[`${w}_Shuf`];
    const gSc  = byGroup[`${w}_Scram`];
    const m128 = +mean(g128, 'score').toFixed(2);
    const m256 = +mean(g256, 'score').toFixed(2);
    const m512 = +mean(g512, 'score').toFixed(2);
    const mNL  = +mean(gNL, 'score').toFixed(2);
    const mSh  = +mean(gSh, 'score').toFixed(2);
    const mSc  = +mean(gSc, 'score').toFixed(2);
    const h1 = +mean(g256, 'rFirst').toFixed(2);
    const h2 = +mean(g256, 'rLast').toFixed(2);
    const mono = m128 < m256 && m256 < m512;
    const vsNL = wlt(g256, gNL), vsSh = wlt(g256, gSh), vsSc = wlt(g256, gSc);
    const vsNL512 = wlt(g512, gNL), vsSh512 = wlt(g512, gSh);
    summary[w] = {
      m128, m256, m512, mono,
      mNL, mSh, mSc,
      h1_256: h1, h2_256: h2,
      h1_512: +mean(g512, 'rFirst').toFixed(2), h2_512: +mean(g512, 'rLast').toFixed(2),
      vsNL, vsSh, vsSc, vsNL512, vsSh512,
      Q256: +mean(g256, 'modQ').toFixed(3),
      rA128: +mean(g128, 'rAssoc').toFixed(4),
      rA256: +mean(g256, 'rAssoc').toFixed(4),
      rA512: +mean(g512, 'rAssoc').toFixed(4),
      stk256: +mean(g256, 'stkPct').toFixed(2),
    };
    console.log(`\n[${w}]`);
    console.log(`  Frozen Scaling (128 -> 256 -> 512): ${m128} -> ${m256} -> ${m512}  [monotonic=${mono}]`);
    console.log(`  N=256 H1->H2: ${h1} -> ${h2} | N=512 H1->H2: ${summary[w].h1_512} -> ${summary[w].h2_512}`);
    console.log(`  Controls (N=256): NL=${mNL} (${vsNL}), Shuf=${mSh} (${vsSh}), Scram=${mSc} (${vsSc})`);
    console.log(`  N=512 vs N=256 Controls: vsNL=${vsNL512}, vsShuf=${vsSh512}`);
    console.log(`  Homeostasis: Q=${summary[w].Q256}, rA(128/256/512)=${summary[w].rA128}/${summary[w].rA256}/${summary[w].rA512}, stk=${summary[w].stk256}%`);
  }

  fs.writeFileSync(OUT_JSON, JSON.stringify({
    timestamp: new Date().toISOString(),
    seeds: SEEDS,
    elapsedSec: +elapsedSec.toFixed(1),
    totalNaN,
    totalClips,
    physicsGate: gate,
    summary,
    groups: byGroup,
  }, null, 2));
  console.log(`\nSaved complete frozen Rung-5 results to: ${OUT_JSON}`);
}
