'use strict';

/**
 * Deterministic seeded PRNG (mulberry32) with Box-Muller normal sampling.
 * Zero external dependencies, 100% reproducible across platforms.
 */

function hashSeed() {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < arguments.length; i++) {
    const val = arguments[i];
    if (typeof val === 'number') {
      let x = (val | 0) >>> 0;
      h ^= x;
      h = Math.imul(h, 16777619) >>> 0;
    } else {
      const s = String(val);
      for (let j = 0; j < s.length; j++) {
        h ^= s.charCodeAt(j);
        h = Math.imul(h, 16777619) >>> 0;
      }
    }
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

function createRng(seed) {
  let state = (typeof seed === 'number' ? (seed >>> 0) : hashSeed(seed)) || 0x9e3779b9;
  let hasSpare = false;
  let spare = 0;

  function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function uniform(min, max) {
    return min + (max - min) * next();
  }

  function int(min, max) {
    return min + Math.floor(next() * (max - min + 1));
  }

  function randn() {
    if (hasSpare) {
      hasSpare = false;
      return spare;
    }
    let u = 0;
    let v = 0;
    while (u <= 1e-12) u = next();
    v = next();
    const mag = Math.sqrt(-2.0 * Math.log(u));
    const z0 = mag * Math.cos(2.0 * Math.PI * v);
    const z1 = mag * Math.sin(2.0 * Math.PI * v);
    spare = z1;
    hasSpare = true;
    return z0;
  }

  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function choice(arr) {
    return arr[Math.floor(next() * arr.length)];
  }

  function fork(salt) {
    return createRng(hashSeed(state, salt === undefined ? 0 : salt));
  }

  return { next, uniform, int, randn, shuffle, choice, fork };
}

module.exports = { createRng, hashSeed };
