'use strict';

/**
 * Four radically different, Physics-Gated embodied causal training worlds:
 *   1. delayed_foraging      (2D wheeled arena, D=25 tick delayed valence)
 *   2. scrambled_tripod      (3-thruster omnidirectional body, relative thrust norm, permuted sensors & angles)
 *   3. drifting_thermotaxis  (non-foraging continuous control inside a drifting temperature comfort band)
 *   4. context_flip_kcue     (reflex-proof working-memory & K-cue capacity world with mid-life context flip)
 *
 * Uniform interface:
 *   { name, nSensors, nMotors, maxSteps, isSpatial, reset(seed), step(motors), getState(), oracleAction(state), reflexAction(sensors) }
 */

const { createRng } = require('./rng');

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function wrapAngle(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

function spawnAway(rng, ax, ay, minDist, size) {
  for (let k = 0; k < 20; k++) {
    const x = 10 + rng.next() * (size - 20);
    const y = 10 + rng.next() * (size - 20);
    const dx = x - ax;
    const dy = y - ay;
    if (dx * dx + dy * dy >= minDist * minDist) return { x, y };
  }
  return { x: 10 + rng.next() * (size - 20), y: 10 + rng.next() * (size - 20) };
}

/* ============================================================================
 * World 1: delayed_foraging
 * ============================================================================ */
function createDelayedForaging(opts) {
  const cfg = opts || {};
  const size = 100;
  const delayTicks = cfg.delayTicks || 25;
  const maxSteps = cfg.maxSteps || 400;
  const nFood = 6;
  const nPoison = 6;

  let rng = createRng(1);
  let x = 50, y = 50, heading = 0;
  let food = [];
  let poison = [];
  let delayQueue = [];
  let stepCount = 0;
  let recentContact = 0;

  function sense() {
    const s = new Array(8).fill(0);
    const leftAngle = heading - 0.55;
    const rightAngle = heading + 0.55;

    for (let i = 0; i < food.length; i++) {
      const dx = food[i].x - x;
      const dy = food[i].y - y;
      const dist = Math.sqrt(dx * dx + dy * dy) + 1e-4;
      const intensity = Math.exp(-dist / 32.0);
      const ang = Math.atan2(dy, dx);
      const dL = Math.cos(wrapAngle(ang - leftAngle));
      const dR = Math.cos(wrapAngle(ang - rightAngle));
      if (dL > 0) s[0] = Math.max(s[0], intensity * dL);
      if (dR > 0) s[1] = Math.max(s[1], intensity * dR);
    }

    for (let i = 0; i < poison.length; i++) {
      const dx = poison[i].x - x;
      const dy = poison[i].y - y;
      const dist = Math.sqrt(dx * dx + dy * dy) + 1e-4;
      const intensity = Math.exp(-dist / 28.0);
      const ang = Math.atan2(dy, dx);
      const dL = Math.cos(wrapAngle(ang - leftAngle));
      const dR = Math.cos(wrapAngle(ang - rightAngle));
      if (dL > 0) s[2] = Math.max(s[2], intensity * dL);
      if (dR > 0) s[3] = Math.max(s[3], intensity * dR);
    }

    // Wall proximity sensors (front, left, right)
    const wallDist = (ang) => {
      const cx = Math.cos(ang);
      const cy = Math.sin(ang);
      let tMin = 100;
      if (cx > 1e-4) tMin = Math.min(tMin, (size - x) / cx);
      if (cx < -1e-4) tMin = Math.min(tMin, -x / cx);
      if (cy > 1e-4) tMin = Math.min(tMin, (size - y) / cy);
      if (cy < -1e-4) tMin = Math.min(tMin, -y / cy);
      return Math.exp(-Math.max(0, tMin) / 16.0);
    };
    s[4] = wallDist(heading);
    s[5] = wallDist(heading - 0.8);
    s[6] = wallDist(heading + 0.8);
    s[7] = clamp(recentContact, 0, 1);
    return s;
  }

  function reset(seed) {
    rng = createRng(seed === undefined ? 1 : seed);
    x = 30 + rng.next() * 40;
    y = 30 + rng.next() * 40;
    heading = rng.next() * Math.PI * 2;
    food = [];
    poison = [];
    for (let i = 0; i < nFood; i++) food.push(spawnAway(rng, x, y, 16, size));
    for (let i = 0; i < nPoison; i++) poison.push(spawnAway(rng, x, y, 16, size));
    delayQueue = [];
    stepCount = 0;
    recentContact = 0;
    return { sensors: sense() };
  }

  function step(motors) {
    const m0 = clamp(Number.isFinite(motors[0]) ? motors[0] : 0.5, 0, 1);
    const m1 = clamp(Number.isFinite(motors[1]) ? motors[1] : 0.5, 0, 1);
    const speed = 0.65 + 1.85 * 0.5 * (m0 + m1);
    const turn = 0.42 * (m1 - m0);
    heading = wrapAngle(heading + turn);

    let nx = x + Math.cos(heading) * speed;
    let ny = y + Math.sin(heading) * speed;
    let hitWall = false;

    if (nx < 2) { nx = 2; heading = wrapAngle(Math.PI - heading + 0.25 * (rng.next() - 0.5)); hitWall = true; }
    if (nx > size - 2) { nx = size - 2; heading = wrapAngle(Math.PI - heading + 0.25 * (rng.next() - 0.5)); hitWall = true; }
    if (ny < 2) { ny = 2; heading = wrapAngle(-heading + 0.25 * (rng.next() - 0.5)); hitWall = true; }
    if (ny > size - 2) { ny = size - 2; heading = wrapAngle(-heading + 0.25 * (rng.next() - 0.5)); hitWall = true; }

    const moved = Math.hypot(nx - x, ny - y);
    x = nx;
    y = ny;
    stepCount++;
    recentContact *= 0.85;

    let scoreDelta = 0;
    for (let i = 0; i < food.length; i++) {
      if (Math.hypot(food[i].x - x, food[i].y - y) < 6.5) {
        scoreDelta += 1.0;
        delayQueue.push({ deliverAt: stepCount + delayTicks, val: 1.0 });
        food[i] = spawnAway(rng, x, y, 22, size);
        recentContact = 1.0;
      }
    }
    for (let i = 0; i < poison.length; i++) {
      if (Math.hypot(poison[i].x - x, poison[i].y - y) < 6.0) {
        scoreDelta -= 1.0;
        delayQueue.push({ deliverAt: stepCount + delayTicks, val: -1.0 });
        poison[i] = spawnAway(rng, x, y, 22, size);
        recentContact = 1.0;
      }
    }

    let valence = 0;
    while (delayQueue.length > 0 && delayQueue[0].deliverAt <= stepCount) {
      valence += delayQueue.shift().val;
    }
    valence = clamp(valence, -1, 1);

    const nearWall = (x <= 3.5 || x >= size - 3.5 || y <= 3.5 || y >= size - 3.5);
    const wallStuck = (nearWall && (hitWall || moved < 0.35)) ? 1 : 0;

    return { sensors: sense(), valence, scoreDelta, wallStuck };
  }

  function getState() {
    return { x, y, heading, food, poison, size };
  }

  function oracleAction(st) {
    let bestF = null, bestD = 1e9;
    for (let i = 0; i < st.food.length; i++) {
      const d = Math.hypot(st.food[i].x - st.x, st.food[i].y - st.y);
      if (d < bestD) { bestD = d; bestF = st.food[i]; }
    }
    let tx = bestF ? (bestF.x - st.x) / (bestD + 1e-4) : 0;
    let ty = bestF ? (bestF.y - st.y) / (bestD + 1e-4) : 0;
    for (let i = 0; i < st.poison.length; i++) {
      const dx = st.x - st.poison[i].x;
      const dy = st.y - st.poison[i].y;
      const d = Math.hypot(dx, dy) + 1e-4;
      if (d < 18) {
        const rep = 1.8 * (1 - d / 18);
        tx += (dx / d) * rep;
        ty += (dy / d) * rep;
      }
    }
    const desired = Math.atan2(ty, tx);
    const err = wrapAngle(desired - st.heading);
    const steer = clamp(err * 1.4, -0.5, 0.5);
    return [clamp(0.75 - steer, 0, 1), clamp(0.75 + steer, 0, 1)];
  }

  function reflexAction(s) {
    const diff = (s[1] - s[0]) - 0.8 * (s[3] - s[2]);
    const steer = clamp(diff * 1.6, -0.45, 0.45);
    return [clamp(0.7 - steer, 0, 1), clamp(0.7 + steer, 0, 1)];
  }

  return { name: 'delayed_foraging', nSensors: 8, nMotors: 2, maxSteps, isSpatial: true, reset, step, getState, oracleAction, reflexAction };
}

/* ============================================================================
 * World 2: scrambled_tripod
 * 3-thruster omnidirectional body with relative thrust normalization.
 * Sensor angles AND channel order are randomly scrambled every episode.
 * ============================================================================ */
function createScrambledTripod(opts) {
  const cfg = opts || {};
  const size = 100;
  const maxSteps = cfg.maxSteps || 400;
  const thrusterAngles = [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3];

  let rng = createRng(1);
  let x = 50, y = 50, vx = 0, vy = 0;
  let food = [];
  let poison = [];
  let sensorAngleOffset = 0;
  let perm = [0, 1, 2, 3, 4, 5, 6, 7];

  function sense() {
    const raw = new Array(8).fill(0);
    // 3 food directional sectors + 3 poison directional sectors + 2 wall sensors
    for (let k = 0; k < 3; k++) {
      const ang = sensorAngleOffset + thrusterAngles[k];
      const cx = Math.cos(ang), cy = Math.sin(ang);
      for (let i = 0; i < food.length; i++) {
        const dx = food[i].x - x, dy = food[i].y - y;
        const d = Math.hypot(dx, dy) + 1e-4;
        const dot = (dx * cx + dy * cy) / d;
        if (dot > 0) raw[k] = Math.max(raw[k], Math.exp(-d / 35.0) * dot);
      }
      for (let i = 0; i < poison.length; i++) {
        const dx = poison[i].x - x, dy = poison[i].y - y;
        const d = Math.hypot(dx, dy) + 1e-4;
        const dot = (dx * cx + dy * cy) / d;
        if (dot > 0) raw[3 + k] = Math.max(raw[3 + k], Math.exp(-d / 30.0) * dot);
      }
    }
    raw[6] = Math.exp(-Math.min(x, size - x) / 14.0);
    raw[7] = Math.exp(-Math.min(y, size - y) / 14.0);

    // Scramble channel order
    const out = new Array(8);
    for (let i = 0; i < 8; i++) out[i] = raw[perm[i]];
    return out;
  }

  function reset(seed) {
    rng = createRng(seed === undefined ? 1 : seed);
    x = 30 + rng.next() * 40;
    y = 30 + rng.next() * 40;
    vx = 0;
    vy = 0;
    sensorAngleOffset = rng.next() * Math.PI * 2;
    perm = rng.shuffle([0, 1, 2, 3, 4, 5, 6, 7]);
    food = [];
    poison = [];
    for (let i = 0; i < 6; i++) food.push(spawnAway(rng, x, y, 16, size));
    for (let i = 0; i < 6; i++) poison.push(spawnAway(rng, x, y, 16, size));
    return { sensors: sense() };
  }

  function step(motors) {
    const m0 = clamp(Number.isFinite(motors[0]) ? motors[0] : 0.5, 0, 1);
    const m1 = clamp(Number.isFinite(motors[1]) ? motors[1] : 0.5, 0, 1);
    const m2 = clamp(Number.isFinite(motors[2]) ? motors[2] : 0.5, 0, 1);

    // Relative thrust normalization (T21 physics fix: preserves steering even under uniform baseline)
    const meanM = (m0 + m1 + m2) / 3.0;
    const rel = [m0 - meanM, m1 - meanM, m2 - meanM];
    const relNorm = Math.hypot(rel[0], rel[1], rel[2]);
    const scale = relNorm > 1e-4 ? Math.min(1.0, relNorm / 0.15) / relNorm : 0;

    let ax = 0, ay = 0;
    for (let k = 0; k < 3; k++) {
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
    for (let i = 0; i < food.length; i++) {
      if (Math.hypot(food[i].x - x, food[i].y - y) < 6.8) {
        scoreDelta += 1.0;
        valence += 1.0;
        food[i] = spawnAway(rng, x, y, 22, size);
      }
    }
    for (let i = 0; i < poison.length; i++) {
      if (Math.hypot(poison[i].x - x, poison[i].y - y) < 6.2) {
        scoreDelta -= 1.0;
        valence -= 1.0;
        poison[i] = spawnAway(rng, x, y, 22, size);
      }
    }

    const nearWall = (x <= 3.5 || x >= size - 3.5 || y <= 3.5 || y >= size - 3.5);
    const wallStuck = (nearWall && (hitWall || moved < 0.25)) ? 1 : 0;

    return { sensors: sense(), valence: clamp(valence, -1, 1), scoreDelta, wallStuck };
  }

  function getState() {
    return { x, y, vx, vy, food, poison, size };
  }

  function oracleAction(st) {
    let bestF = null, bestD = 1e9;
    for (let i = 0; i < st.food.length; i++) {
      const d = Math.hypot(st.food[i].x - st.x, st.food[i].y - st.y);
      if (d < bestD) { bestD = d; bestF = st.food[i]; }
    }
    let tx = bestF ? (bestF.x - st.x) / (bestD + 1e-4) : 0;
    let ty = bestF ? (bestF.y - st.y) / (bestD + 1e-4) : 0;
    for (let i = 0; i < st.poison.length; i++) {
      const dx = st.x - st.poison[i].x;
      const dy = st.y - st.poison[i].y;
      const d = Math.hypot(dx, dy) + 1e-4;
      if (d < 18) {
        const rep = 1.9 * (1 - d / 18);
        tx += (dx / d) * rep;
        ty += (dy / d) * rep;
      }
    }
    const norm = Math.hypot(tx, ty) + 1e-4;
    tx /= norm; ty /= norm;
    return [
      clamp(0.5 + 0.45 * (tx * Math.cos(thrusterAngles[0]) + ty * Math.sin(thrusterAngles[0])), 0, 1),
      clamp(0.5 + 0.45 * (tx * Math.cos(thrusterAngles[1]) + ty * Math.sin(thrusterAngles[1])), 0, 1),
      clamp(0.5 + 0.45 * (tx * Math.cos(thrusterAngles[2]) + ty * Math.sin(thrusterAngles[2])), 0, 1)
    ];
  }

  function reflexAction(s) {
    return [clamp(0.3 + 0.6 * s[0], 0, 1), clamp(0.3 + 0.6 * s[1], 0, 1), clamp(0.3 + 0.6 * s[2], 0, 1)];
  }

  return { name: 'scrambled_tripod', nSensors: 8, nMotors: 3, maxSteps, isSpatial: true, reset, step, getState, oracleAction, reflexAction };
}

/* ============================================================================
 * World 3: drifting_thermotaxis
 * Non-foraging continuous control: stay inside a drifting temperature comfort band.
 * Zero discrete food or poison items.
 * ============================================================================ */
function createDriftingThermotaxis(opts) {
  const cfg = opts || {};
  const size = 100;
  const maxSteps = cfg.maxSteps || 400;

  let rng = createRng(1);
  let x = 50, y = 50, vx = 0, vy = 0;
  let t = 0;
  let phaseX = 0, phaseY = 0, phaseT = 0;

  function hotspot(tick) {
    const cx = 50 + 28 * Math.sin(tick * 0.014 + phaseX);
    const cy = 50 + 28 * Math.cos(tick * 0.011 + phaseY);
    return { cx, cy };
  }

  function tempAt(px, py, tick) {
    const { cx, cy } = hotspot(tick);
    const d = Math.hypot(px - cx, py - cy);
    return clamp(1.0 - d / 85.0, 0, 1);
  }

  function targetTemp(tick) {
    return 0.72 + 0.10 * Math.sin(tick * 0.02 + phaseT);
  }

  function sense() {
    const T = tempAt(x, y, t);
    const Tt = targetTemp(t);
    const err = T - Tt;
    const dTdx = (tempAt(x + 2, y, t) - tempAt(x - 2, y, t)) * 8.0;
    const dTdy = (tempAt(x, y + 2, t) - tempAt(x, y - 2, t)) * 8.0;
    return [
      clamp(T, 0, 1),
      clamp(Tt, 0, 1),
      clamp(err * 3.5, 0, 1),    // tooHot
      clamp(-err * 3.5, 0, 1),   // tooCold
      clamp(0.5 + dTdx, 0, 1),   // gradX
      clamp(0.5 + dTdy, 0, 1)    // gradY
    ];
  }

  function reset(seed) {
    rng = createRng(seed === undefined ? 1 : seed);
    x = 15 + rng.next() * 70;
    y = 15 + rng.next() * 70;
    vx = 0;
    vy = 0;
    t = 0;
    phaseX = rng.next() * Math.PI * 2;
    phaseY = rng.next() * Math.PI * 2;
    phaseT = rng.next() * Math.PI * 2;
    return { sensors: sense() };
  }

  function step(motors) {
    const m0 = clamp(Number.isFinite(motors[0]) ? motors[0] : 0.5, 0, 1);
    const m1 = clamp(Number.isFinite(motors[1]) ? motors[1] : 0.5, 0, 1);

    vx = vx * 0.78 + (m0 - 0.5) * 1.6;
    vy = vy * 0.78 + (m1 - 0.5) * 1.6;
    let nx = x + vx;
    let ny = y + vy;
    let hitWall = false;
    if (nx < 2) { nx = 2; vx = Math.abs(vx) * 0.6 + 0.25; hitWall = true; }
    if (nx > size - 2) { nx = size - 2; vx = -Math.abs(vx) * 0.6 - 0.25; hitWall = true; }
    if (ny < 2) { ny = 2; vy = Math.abs(vy) * 0.6 + 0.25; hitWall = true; }
    if (ny > size - 2) { ny = size - 2; vy = -Math.abs(vy) * 0.6 - 0.25; hitWall = true; }

    const moved = Math.hypot(nx - x, ny - y);
    x = nx;
    y = ny;
    t++;

    const T = tempAt(x, y, t);
    const Tt = targetTemp(t);
    const absErr = Math.abs(T - Tt);
    const band = 0.10;
    let valence;
    if (absErr <= band) {
      valence = 0.25 * (1.0 - absErr / band);
    } else {
      valence = -0.25 * Math.min(1.0, (absErr - band) / 0.22);
    }

    const nearWall = (x <= 3.5 || x >= size - 3.5 || y <= 3.5 || y >= size - 3.5);
    const wallStuck = (nearWall && (hitWall || moved < 0.2)) ? 1 : 0;

    return { sensors: sense(), valence, scoreDelta: valence, wallStuck };
  }

  function getState() {
    const T = tempAt(x, y, t);
    const Tt = targetTemp(t);
    const gx = tempAt(x + 2, y, t) - tempAt(x - 2, y, t);
    const gy = tempAt(x, y + 2, t) - tempAt(x, y - 2, t);
    return { x, y, T, Tt, gx, gy };
  }

  function oracleAction(st) {
    const diff = st.Tt - st.T; // positive => move warmer (along +grad)
    const norm = Math.hypot(st.gx, st.gy) + 1e-5;
    const dir = clamp(diff * 12.0, -1, 1);
    return [
      clamp(0.5 + 0.45 * dir * (st.gx / norm), 0, 1),
      clamp(0.5 + 0.45 * dir * (st.gy / norm), 0, 1)
    ];
  }

  function reflexAction(s) {
    const dir = (s[3] - s[2]); // tooCold - tooHot
    const gx = s[4] - 0.5;
    const gy = s[5] - 0.5;
    return [clamp(0.5 + 1.8 * dir * gx, 0, 1), clamp(0.5 + 1.8 * dir * gy, 0, 1)];
  }

  return { name: 'drifting_thermotaxis', nSensors: 6, nMotors: 2, maxSteps, isSpatial: true, reset, step, getState, oracleAction, reflexAction };
}

/* ============================================================================
 * World 4: context_flip_kcue
 * Reflex-proof working-memory & K-cue capacity world.
 * Ambient context cue (+1 / -1) flips mid-life, inverting cue valences.
 * Static reflexAction scores ~0; oracleAction scores strongly positive.
 * ============================================================================ */
function createContextFlipKCue(opts) {
  const cfg = opts || {};
  const K = clamp((cfg.K | 0) || 4, 2, 8);
  const trialLen = 16;
  const nTrials = 24; // 12 in ctx=+1, 12 in ctx=-1 -> exact balance!
  const maxSteps = trialLen * nTrials; // 384

  let rng = createRng(1);
  let cueParity = [];
  let trialCues = [];
  let stepCount = 0;
  let heldValence = 0;
  let heldValTicks = 0;

  function currentTrial() {
    return Math.min(nTrials - 1, Math.floor(stepCount / trialLen));
  }

  function currentContext() {
    return currentTrial() < (nTrials / 2) ? 1 : -1;
  }

  function sense() {
    const s = new Array(K + 3).fill(0);
    const tr = currentTrial();
    const cue = trialCues[tr];
    const ctx = currentContext();
    const tickInTrial = stepCount % trialLen;

    s[cue] = 0.95;
    s[K] = ctx > 0 ? 0.92 : 0.05;
    s[K + 1] = ctx < 0 ? 0.92 : 0.05;
    s[K + 2] = tickInTrial / (trialLen - 1);
    return s;
  }

  function reset(seed) {
    rng = createRng(seed === undefined ? 1 : seed);
    cueParity = new Array(K);
    for (let c = 0; c < K; c++) cueParity[c] = (c % 2 === 0) ? 1 : -1;

    // Build balanced trial sequence for each half so every cue appears equally before & after flip
    const half = nTrials / 2;
    const firstHalf = [];
    const secondHalf = [];
    for (let i = 0; i < half; i++) {
      firstHalf.push(i % K);
      secondHalf.push(i % K);
    }
    rng.shuffle(firstHalf);
    rng.shuffle(secondHalf);
    trialCues = firstHalf.concat(secondHalf);

    stepCount = 0;
    heldValence = 0;
    heldValTicks = 0;
    return { sensors: sense() };
  }

  function step(motors) {
    const m0 = clamp(Number.isFinite(motors[0]) ? motors[0] : 0.5, 0, 1);
    const m1 = clamp(Number.isFinite(motors[1]) ? motors[1] : 0.5, 0, 1);

    const tr = currentTrial();
    const cue = trialCues[tr];
    const ctx = currentContext();
    const tickInTrial = stepCount % trialLen;

    let scoreDelta = 0;
    if (tickInTrial === trialLen - 1) {
      const wantApproach = (cueParity[cue] * ctx) > 0;
      const choseApproach = m0 > m1;
      if (choseApproach === wantApproach) {
        scoreDelta = 1.0;
        heldValence = 0.9;
      } else {
        scoreDelta = -1.0;
        heldValence = -0.9;
      }
      heldValTicks = 4;
    }

    let valence = 0;
    if (heldValTicks > 0) {
      valence = heldValence;
      heldValTicks--;
    }

    stepCount++;
    return { sensors: sense(), valence, scoreDelta, wallStuck: 0 };
  }

  function getState() {
    const tr = currentTrial();
    const cue = trialCues[tr];
    const ctx = currentContext();
    return { cue, ctx, parity: cueParity[cue] };
  }

  function oracleAction(st) {
    const wantApproach = (st.parity * st.ctx) > 0;
    return wantApproach ? [0.9, 0.1] : [0.1, 0.9];
  }

  function reflexAction(s) {
    // Static cue-only reflex (ignores context flip -> scores ~0 across the two halves)
    let bestCue = 0;
    let bestVal = -1;
    for (let c = 0; c < K; c++) {
      if (s[c] > bestVal) { bestVal = s[c]; bestCue = c; }
    }
    return (bestCue % 2 === 0) ? [0.9, 0.1] : [0.1, 0.9];
  }

  return { name: 'context_flip_kcue', nSensors: K + 3, nMotors: 2, maxSteps, isSpatial: false, reset, step, getState, oracleAction, reflexAction };
}

function createTrainingWorlds(opts) {
  return [
    createDelayedForaging(opts),
    createScrambledTripod(opts),
    createDriftingThermotaxis(opts),
    createContextFlipKCue(opts)
  ];
}

module.exports = {
  createDelayedForaging,
  createScrambledTripod,
  createDriftingThermotaxis,
  createContextFlipKCue,
  createTrainingWorlds
};
