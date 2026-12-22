'use strict';

/**
 * Compact 22-parameter dimensionless, scale-invariant developmental & learning genome (Cycle 8 v8).
 * No body-specific or task-specific parameters.
 */

const GENOME_SPEC = {
  // Spatial growth & modularity
  wireCost:       { min: 0.2,    max: 4.5,   default: 1.5,   logScale: false, group: 'spatial',   desc: 'Distance penalty in spatial wiring & pruning' },
  sproutRate:     { min: 0.002,  max: 0.25,  default: 0.04,  logScale: true,  group: 'spatial',   desc: 'Structural sprouting rate for under-driven cells' },
  pruneThr:       { min: 0.005,  max: 0.20,  default: 0.02,  logScale: true,  group: 'spatial',   desc: 'Weight threshold below which weak synapses retract' },
  inhFrac:        { min: 0.12,   max: 0.40,  default: 0.22,  logScale: false, group: 'spatial',   desc: 'Fraction of internal neurons that are inhibitory' },
  initConnRadius: { min: 0.14,   max: 0.80,  default: 0.34,  logScale: false, group: 'spatial',   desc: 'Characteristic local spatial connection radius at 1x' },

  // Homeostatic self-regulation
  targetRate:     { min: 0.05,   max: 0.25,  default: 0.12,  logScale: false, group: 'homeo',     desc: 'Target firing rate (spikes/tick)' },
  homeoTau:       { min: 15.0,   max: 240.0, default: 60.0,  logScale: true,  group: 'homeo',     desc: 'Homeostatic rate-averaging & scaling time constant' },
  synBudget:      { min: 0.25,   max: 2.5,   default: 1.4,   logScale: false, group: 'homeo',     desc: 'Scale-invariant postsynaptic incoming weight budget' },

  // Recurrent dynamics & temporally correlated exploration (motor babbling)
  nmdaFrac:       { min: 0.0,    max: 0.65,  default: 0.25,  logScale: false, group: 'recurrent', desc: 'Fraction of excitatory drive via slow NMDA recurrent trace' },
  exploreNoise:   { min: 0.01,   max: 0.40,  default: 0.10,  logScale: true,  group: 'explore',   desc: 'Intrinsic OU exploratory current amplitude (motor babbling)' },
  exploreTau:     { min: 3.0,    max: 25.0,  default: 10.0,  logScale: true,  group: 'explore',   desc: 'Temporal correlation time constant of OU motor babbling' },

  // Unsupervised predictive / E-I balance plasticity
  predLr:         { min: 0.0005, max: 0.08,  default: 0.010, logScale: true,  group: 'pred',      desc: 'Local predictive & iSTDP plasticity learning rate' },
  predTau:        { min: 2.0,    max: 40.0,  default: 8.0,   logScale: true,  group: 'pred',      desc: 'Presynaptic prediction trace time constant' },

  // 3-factor multi-timescale R-STDP + Striatal TD-Critic V(t) + Intrinsic Sensory-Novelty
  valLr:          { min: 0.05,   max: 5.0,   default: 0.45,  logScale: true,  group: 'valence',   desc: '3-factor covariance RPE plasticity learning rate (scale-invariant wUnit)' },
  valBaseTau:     { min: 6.0,    max: 100.0, default: 22.0,  logScale: true,  group: 'valence',   desc: 'Temporal discount horizon tau for striatal TD-critic (gamma = exp(-1/tau))' },
  eligFastTau:    { min: 3.0,    max: 35.0,  default: 10.0,  logScale: true,  group: 'valence',   desc: 'Fast eligibility trace time constant (ticks)' },
  eligSlowTau:    { min: 25.0,   max: 200.0, default: 70.0,  logScale: true,  group: 'valence',   desc: 'Slow eligibility trace time constant (ticks)' },
  inhValGain:     { min: 0.05,   max: 2.0,   default: 0.65,  logScale: false, group: 'valence',   desc: 'Smooth aversive/appetitive gating gain on inhibitory synapses' },
  fastWeightTau:  { min: 25.0,   max: 350.0, default: 120.0, logScale: true,  group: 'valence',   desc: 'Decay time constant of fast-labile early-LTP synaptic weights (ticks)' },
  arousalGain:    { min: 0.0,    max: 4.0,   default: 1.2,   logScale: false, group: 'valence',   desc: 'Phasic locus-coeruleus surprise/arousal gain on RPE plasticity' },
  criticLr:       { min: 0.005,  max: 0.50,  default: 0.06,  logScale: true,  group: 'valence',   desc: 'Striatal TD(lambda) value critic learning rate (scale-invariant)' },
  intrinsicGain:  { min: 0.0,    max: 0.15,  default: 0.03,  logScale: false, group: 'explore',   desc: 'Intrinsic sensory-novelty / anti-stasis drive weight (bounded below external valence)' }
};

const GENOME_KEYS = Object.keys(GENOME_SPEC);

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function defaultGenome() {
  const g = {};
  for (let i = 0; i < GENOME_KEYS.length; i++) {
    const k = GENOME_KEYS[i];
    g[k] = GENOME_SPEC[k].default;
  }
  return g;
}

function clampGenome(input) {
  const g = {};
  const src = input || {};
  for (let i = 0; i < GENOME_KEYS.length; i++) {
    const k = GENOME_KEYS[i];
    const spec = GENOME_SPEC[k];
    const raw = Number(src[k]);
    g[k] = Number.isFinite(raw) ? clamp(raw, spec.min, spec.max) : spec.default;
  }
  return g;
}

function randomGenome(rng) {
  const g = {};
  for (let i = 0; i < GENOME_KEYS.length; i++) {
    const k = GENOME_KEYS[i];
    const spec = GENOME_SPEC[k];
    const u = rng.next();
    if (spec.logScale) {
      const lo = Math.log(spec.min);
      const hi = Math.log(spec.max);
      g[k] = Math.exp(lo + u * (hi - lo));
    } else {
      g[k] = spec.min + u * (spec.max - spec.min);
    }
  }
  return g;
}

function genomeToVector(g) {
  const cg = clampGenome(g);
  const vec = new Float64Array(GENOME_KEYS.length);
  for (let i = 0; i < GENOME_KEYS.length; i++) {
    const k = GENOME_KEYS[i];
    const spec = GENOME_SPEC[k];
    if (spec.logScale) {
      const lo = Math.log(spec.min);
      const hi = Math.log(spec.max);
      vec[i] = clamp((Math.log(cg[k]) - lo) / (hi - lo), 0, 1);
    } else {
      vec[i] = clamp((cg[k] - spec.min) / (spec.max - spec.min), 0, 1);
    }
  }
  return vec;
}

function vectorToGenome(vec) {
  const g = {};
  for (let i = 0; i < GENOME_KEYS.length; i++) {
    const k = GENOME_KEYS[i];
    const spec = GENOME_SPEC[k];
    const u = clamp(Number(vec[i]), 0, 1);
    if (spec.logScale) {
      const lo = Math.log(spec.min);
      const hi = Math.log(spec.max);
      g[k] = Math.exp(lo + u * (hi - lo));
    } else {
      g[k] = spec.min + u * (spec.max - spec.min);
    }
  }
  return g;
}

module.exports = {
  GENOME_SPEC,
  GENOME_KEYS,
  defaultGenome,
  clampGenome,
  randomGenome,
  genomeToVector,
  vectorToGenome
};
