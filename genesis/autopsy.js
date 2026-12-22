'use strict';

/**
 * Automated Equation Autopsy: diagnoses which world, scale (1x vs 4x),
 * or structural health metric is the primary bottleneck for a candidate genome.
 */

const fs = require('fs');
const path = require('path');

function runAutopsy(report) {
  const best = report.best || {};
  const perWorld = best.perWorld || {};
  const worlds = Object.keys(perWorld);

  // 1. Identify weakest world
  let worstWorld = null;
  let worstNorm = Infinity;
  for (let i = 0; i < worlds.length; i++) {
    const w = worlds[i];
    const norm = perWorld[w].normMean;
    if (norm < worstNorm) {
      worstNorm = norm;
      worstWorld = w;
    }
  }

  // 2. Scale analysis (4x vs 1x)
  const mean1x = Number.isFinite(best.mean1xNorm) ? best.mean1xNorm : 0;
  const mean4x = Number.isFinite(best.mean4xNorm) ? best.mean4xNorm : 0;
  const scaleDelta = mean4x - mean1x;

  // 3. Structural health analysis
  const m1 = best.metrics1x || {};
  const m4 = best.metrics4x || {};
  const nanTotal = (m1.nanCount || 0) + (m4.nanCount || 0);
  const r1 = m1.meanRate || 0;
  const r4 = m4.meanRate || 0;
  const rateRatio = Math.min(r1, r4) > 1e-5 ? Math.max(r1, r4) / Math.min(r1, r4) : Infinity;

  const findings = [];
  let category = 'world_bottleneck';
  let primaryBottleneck = worstWorld || 'unknown';
  let recommendedEquationAction = '';

  if (nanTotal > 0) {
    category = 'numerical_instability';
    primaryBottleneck = 'nan_explosion';
    findings.push('Detected ' + nanTotal + ' NaN/Inf events across 1x/4x evaluations.');
    recommendedEquationAction = 'Tighten weight/voltage clamping and normalize postsynaptic drive before plasticity updates.';
  } else if (rateRatio > 2.0 || r1 < 0.02 || r4 < 0.02 || r1 > 0.5 || r4 > 0.5) {
    category = 'homeostasis_drift';
    primaryBottleneck = 'firing_rate_scaling';
    findings.push('Firing rate mismatch between 1x (' + r1.toFixed(4) + ') and 4x (' + r4.toFixed(4) + '), ratio=' + rateRatio.toFixed(2) + '.');
    recommendedEquationAction = 'Strengthen local postsynaptic homeostatic scaling and tighten incoming synBudget normalization.';
  } else if (scaleDelta < -0.05) {
    category = 'scaling_regression';
    primaryBottleneck = '4x_underperforms_1x';
    findings.push('4x normalized score (' + mean4x.toFixed(3) + ') trails 1x (' + mean1x.toFixed(3) + '), delta=' + scaleDelta.toFixed(3) + '.');
    recommendedEquationAction = 'Increase wireCost / spatial modularity or scale eligibility credit assignment so 4x forms sparse functional modules instead of diluted flat activity.';
  } else {
    category = 'world_bottleneck';
    primaryBottleneck = worstWorld;
    findings.push('Weakest training world is ' + worstWorld + ' (norm=' + worstNorm.toFixed(3) + ').');
    if (worstWorld === 'delayed_foraging') {
      recommendedEquationAction = 'Tune slow eligibility trace decay (eligSlowTau) and valence smoothing to bridge the D=25 tick credit delay.';
    } else if (worstWorld === 'scrambled_tripod') {
      recommendedEquationAction = 'Strengthen unsupervised predictive / motor-babbling plasticity (predLr, predTau) to map permuted sensorimotor channels online.';
    } else if (worstWorld === 'drifting_thermotaxis') {
      recommendedEquationAction = 'Improve continuous motor rate sensitivity and homeostatic responsiveness to smooth gradient valence.';
    } else if (worstWorld === 'context_flip_kcue') {
      recommendedEquationAction = 'Strengthen inhibitory gating (inhFrac, inhValGain) and recurrent local clustering to support fast context-dependent remapping.';
    } else {
      recommendedEquationAction = 'Inspect per-world telemetry and adjust local developmental or plasticity rules.';
    }
  }

  findings.push(
    'Scale delta (4x - 1x): ' + (scaleDelta >= 0 ? '+' : '') + scaleDelta.toFixed(3) +
    ' | 1x rate=' + r1.toFixed(4) + ', 4x rate=' + r4.toFixed(4) + ' (ratio=' + rateRatio.toFixed(2) + ')' +
    ' | 1x clust=' + (m1.clustering || 0).toFixed(3) + ', 4x clust=' + (m4.clustering || 0).toFixed(3)
  );

  return {
    timestamp: new Date().toISOString(),
    generations: report.generations || 0,
    bestFitness: best.fitness,
    primaryBottleneck,
    category,
    worstWorld,
    worstWorldNorm: worstNorm,
    mean1xNorm: mean1x,
    mean4xNorm: mean4x,
    scaleDelta,
    structuralHealth: {
      nanTotal,
      rate1x: r1,
      rate4x: r4,
      rateRatio,
      clustering1x: m1.clustering || 0,
      clustering4x: m4.clustering || 0,
      meanWireLen1x: m1.meanWireLen || 0,
      meanWireLen4x: m4.meanWireLen || 0,
      activeEdges1x: m1.activeEdges || 0,
      activeEdges4x: m4.activeEdges || 0,
      inhRelayPaths1x: m1.inhRelayPaths || 0,
      inhRelayPaths4x: m4.inhRelayPaths || 0
    },
    findings,
    recommendedEquationAction,
    summary: category + ' -> ' + primaryBottleneck + ' (fitness=' + (best.fitness || 0).toFixed(3) + ', worst=' + worstWorld + ':' + worstNorm.toFixed(3) + ', 4x-1x=' + (scaleDelta >= 0 ? '+' : '') + scaleDelta.toFixed(3) + ')'
  };
}

if (require.main === module) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('Usage: node autopsy.js <run_dir>');
    process.exit(1);
  }
  const bestPath = path.join(dir, 'best_genome.json');
  const data = JSON.parse(fs.readFileSync(bestPath, 'utf8'));
  const out = runAutopsy(data);
  fs.writeFileSync(path.join(dir, 'autopsy.json'), JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(out.summary);
}

module.exports = { runAutopsy };
