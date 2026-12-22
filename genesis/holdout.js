'use strict';

/**
 * LOCKED GRADUATION EXAM (NEVER IMPORTED BY evolve.js).
 *
 * Unseen body: 4-thruster quad body (45, 135, 225, 315 deg) with relative thrust
 * normalization AND inverted sensor polarities (1 - s).
 * Unseen task: 2-step causal sequence — visit the Beacon (Cue A) to activate the
 * Target Reward Zone (Cue B) for 90 ticks, then reach the Target Zone before expiry,
 * while avoiding 3 moving/respawning hazards.
 *
 * Runnable at unseen scales: 0.5x (32), 2x (128), 8x (512).
 */

const { createRng, hashSeed } = require('./rng');
const { Tissue } = require('./tissue');

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function spawnAway(rng, ax, ay, minDist, size) {
  for (let k = 0; k < 20; k++) {
    const x = 10 + rng.next() * (size - 20);
    const y = 10 + rng.next() * (size - 20);
    if (Math.hypot(x - ax, y - ay) >= minDist) return { x, y };
  }
  return { x: 10 + rng.next() * (size - 20), y: 10 + rng.next() * (size - 20) };
}

function createHoldoutWorld(opts) {
  const cfg = opts || {};
  const size = 100;
  const maxSteps = cfg.maxSteps || 400;
  const thrusterAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];

  let rng = createRng(1);
  let x = 50, y = 50, vx = 0, vy = 0;
  let beacon = { x: 25, y: 25 };
  let target = { x: 75, y: 75 };
  let hazards = [];
  let targetTimer = 0;

  function sense() {
    const raw = new Array(8).fill(0);
    const bdx = beacon.x - x, bdy = beacon.y - y;
    const bd = Math.hypot(bdx, bdy) + 1e-4;
    const tdx = target.x - x, tdy = target.y - y;
    const td = Math.hypot(tdx, tdy) + 1e-4;

    raw[0] = clamp(0.5 + 0.5 * (bdx / bd), 0, 1);
    raw[1] = clamp(0.5 + 0.5 * (bdy / bd), 0, 1);
    raw[2] = targetTimer > 0 ? clamp(0.5 + 0.5 * (tdx / td), 0, 1) : 0.5;
    raw[3] = targetTimer > 0 ? clamp(0.5 + 0.5 * (tdy / td), 0, 1) : 0.5;
    raw[4] = clamp(targetTimer / 90.0, 0, 1);

    let hazSig = 0;
    for (let i = 0; i < hazards.length; i++) {
      const hd = Math.hypot(hazards[i].x - x, hazards[i].y - y);
      hazSig = Math.max(hazSig, Math.exp(-hd / 20.0));
    }
    raw[5] = hazSig;
    raw[6] = Math.exp(-Math.min(x, size - x) / 14.0);
    raw[7] = Math.exp(-Math.min(y, size - y) / 14.0);

    // Inverted sensor polarities (unseen by training)
    const inv = new Array(8);
    for (let i = 0; i < 8; i++) inv[i] = clamp(1.0 - raw[i], 0, 1);
    return inv;
  }

  function reset(seed) {
    rng = createRng(seed === undefined ? 1 : seed);
    x = 35 + rng.next() * 30;
    y = 35 + rng.next() * 30;
    vx = 0;
    vy = 0;
    beacon = spawnAway(rng, x, y, 22, size);
    target = spawnAway(rng, beacon.x, beacon.y, 28, size);
    hazards = [];
    for (let i = 0; i < 3; i++) hazards.push(spawnAway(rng, x, y, 18, size));
    targetTimer = 0;
    return { sensors: sense() };
  }

  function step(motors) {
    const m = [
      clamp(Number.isFinite(motors[0]) ? motors[0] : 0.5, 0, 1),
      clamp(Number.isFinite(motors[1]) ? motors[1] : 0.5, 0, 1),
      clamp(Number.isFinite(motors[2]) ? motors[2] : 0.5, 0, 1),
      clamp(Number.isFinite(motors[3]) ? motors[3] : 0.5, 0, 1)
    ];

    // Relative thrust normalization for 4-thruster quad body
    const meanM = 0.25 * (m[0] + m[1] + m[2] + m[3]);
    const rel = [m[0] - meanM, m[1] - meanM, m[2] - meanM, m[3] - meanM];
    const relNorm = Math.hypot(rel[0], rel[1], rel[2], rel[3]);
    const scale = relNorm > 1e-4 ? Math.min(1.0, relNorm / 0.15) / relNorm : 0;

    let ax = 0, ay = 0;
    for (let k = 0; k < 4; k++) {
      const thrust = rel[k] * scale * 0.95;
      ax += Math.cos(thrusterAngles[k]) * thrust;
      ay += Math.sin(thrusterAngles[k]) * thrust;
    }

    vx = vx * 0.80 + ax;
    vy = vy * 0.80 + ay;
    const spd = Math.hypot(vx, vy);
    if (spd > 2.6) { vx = (vx / spd) * 2.6; vy = (vy / spd) * 2.6; }

    let nx = x + vx;
    let ny = y + vy;
    let hitWall = false;
    if (nx < 2) { nx = 2; vx = Math.abs(vx) * 0.7 + 0.35; hitWall = true; }
    if (nx > size - 2) { nx = size - 2; vx = -Math.abs(vx) * 0.7 - 0.35; hitWall = true; }
    if (ny < 2) { ny = 2; vy = Math.abs(vy) * 0.7 + 0.35; hitWall = true; }
    if (ny > size - 2) { ny = size - 2; vy = -Math.abs(vy) * 0.7 - 0.35; hitWall = true; }

    const moved = Math.hypot(nx - x, ny - y);
    x = nx;
    y = ny;

    let scoreDelta = 0;
    let valence = 0;

    if (targetTimer > 0) targetTimer--;

    // Step 1: Visit Beacon to activate Target Zone
    if (targetTimer === 0 && Math.hypot(beacon.x - x, beacon.y - y) < 7.5) {
      targetTimer = 90;
      scoreDelta += 0.25;
      valence += 0.35;
      target = spawnAway(rng, x, y, 25, size);
    }

    // Step 2: Reach activated Target Zone before timer expires
    if (targetTimer > 0 && Math.hypot(target.x - x, target.y - y) < 7.5) {
      scoreDelta += 2.0;
      valence += 1.0;
      targetTimer = 0;
      beacon = spawnAway(rng, x, y, 25, size);
    }

    // Hazards
    for (let i = 0; i < hazards.length; i++) {
      if (Math.hypot(hazards[i].x - x, hazards[i].y - y) < 6.0) {
        scoreDelta -= 0.5;
        valence -= 0.6;
        hazards[i] = spawnAway(rng, x, y, 22, size);
      }
    }

    const nearWall = (x <= 3.5 || x >= size - 3.5 || y <= 3.5 || y >= size - 3.5);
    const wallStuck = (nearWall && (hitWall || moved < 0.25)) ? 1 : 0;

    return { sensors: sense(), valence: clamp(valence, -1, 1), scoreDelta, wallStuck };
  }

  function getState() {
    return { x, y, beacon, target, hazards, targetTimer, size };
  }

  function oracleAction(st) {
    const goal = st.targetTimer > 0 ? st.target : st.beacon;
    const dx = goal.x - st.x;
    const dy = goal.y - st.y;
    const d = Math.hypot(dx, dy) + 1e-4;
    let tx = dx / d;
    let ty = dy / d;
    for (let i = 0; i < st.hazards.length; i++) {
      const hx = st.x - st.hazards[i].x;
      const hy = st.y - st.hazards[i].y;
      const hd = Math.hypot(hx, hy) + 1e-4;
      if (hd < 16) {
        const rep = 1.6 * (1 - hd / 16);
        tx += (hx / hd) * rep;
        ty += (hy / hd) * rep;
      }
    }
    const norm = Math.hypot(tx, ty) + 1e-4;
    tx /= norm; ty /= norm;
    return thrusterAngles.map(a => clamp(0.5 + 0.45 * (tx * Math.cos(a) + ty * Math.sin(a)), 0, 1));
  }

  function reflexAction(s) {
    return [s[0], s[1], s[2], s[3]];
  }

  return { name: 'quad_2step_holdout', nSensors: 8, nMotors: 4, maxSteps, isSpatial: true, reset, step, getState, oracleAction, reflexAction };
}

function evaluateHoldout(genome, opts) {
  const cfg = opts || {};
  const scales = cfg.scales || [
    { label: '0.5x', nNeurons: 32 },
    { label: '2x',   nNeurons: 128 },
    { label: '8x',   nNeurons: 512 }
  ];
  const seeds = cfg.seeds || [9001, 9002, 9003];
  const results = [];

  for (let si = 0; si < scales.length; si++) {
    const sc = scales[si];
    let scoreSum = 0;
    let nanSum = 0;
    let rateSum = 0;
    let clustSum = 0;

    for (let k = 0; k < seeds.length; k++) {
      const w = createHoldoutWorld();
      const { sensors: initS } = w.reset(seeds[k]);
      const brain = new Tissue({
        nNeurons: sc.nNeurons,
        nSensors: w.nSensors,
        nMotors: w.nMotors,
        genome,
        seed: hashSeed('holdout', sc.nNeurons, seeds[k])
      });
      let s = initS;
      let val = 0;
      let epScore = 0;
      for (let t = 0; t < w.maxSteps; t++) {
        const m = brain.step(s, val);
        const res = w.step(m);
        s = res.sensors;
        val = res.valence;
        epScore += res.scoreDelta;
      }
      const met = brain.metrics();
      scoreSum += epScore;
      nanSum += met.nanCount;
      rateSum += met.meanRate;
      clustSum += met.clustering;
    }

    results.push({
      scale: sc.label,
      nNeurons: sc.nNeurons,
      meanScore: scoreSum / seeds.length,
      nanCount: nanSum,
      meanRate: rateSum / seeds.length,
      clustering: clustSum / seeds.length
    });
  }

  return results;
}

module.exports = { createHoldoutWorld, evaluateHoldout };
