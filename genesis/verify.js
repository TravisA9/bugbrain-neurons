'use strict';

/**
 * End-to-end verification suite for ComputeLab genesis/.
 * Checks:
 *   1. node --check on every .js file in /workspace/genesis/
 *   2. Static isolation check: evolve.js NEVER imports holdout.js
 *   3. Physics Gate: 5/5 PASS across all 4 training worlds + holdout
 *   4. Scale-invariance & speed benchmark: 0.5x (32) -> 8x (512)
 *      (nanCount === 0, max/min meanRate ratio <= 2.5, clustering > 0, ms/life)
 *   5. 3-generation smoke test of evolve.js + output artifact validation
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { defaultGenome } = require('./genome');
const { Tissue } = require('./tissue');
const { createDelayedForaging } = require('./worlds');
const { runPhysicsGate } = require('./physics_gate');

const ROOT = __dirname;
let failures = 0;

function fail(msg) {
  console.error('[FAIL] ' + msg);
  failures++;
}

function pass(msg) {
  console.log('[PASS] ' + msg);
}

console.log('============================================================');
console.log('  GENESIS END-TO-END VERIFICATION');
console.log('============================================================');

// 1. Syntax check all .js files
const jsFiles = fs.readdirSync(ROOT).filter(f => f.endsWith('.js')).sort();
for (let i = 0; i < jsFiles.length; i++) {
  try {
    execFileSync(process.execPath, ['--check', path.join(ROOT, jsFiles[i])], { stdio: 'pipe' });
  } catch (err) {
    fail('node --check failed on ' + jsFiles[i] + ': ' + err.message);
  }
}
pass('node --check passed on all ' + jsFiles.length + ' JS files (' + jsFiles.join(', ') + ')');

// 2. Static holdout isolation check
const evolveSrc = fs.readFileSync(path.join(ROOT, 'evolve.js'), 'utf8');
if (/holdout/i.test(evolveSrc)) {
  fail('evolve.js references holdout! Locked graduation exam must never be imported by evolve.js.');
} else {
  pass('Static isolation: evolve.js has zero references to holdout.js');
}

// 3. Physics Gate (5/5 worlds)
console.log('\n--- Step 3: Physics Gate (5/5 Worlds) ---');
const gate = runPhysicsGate();
for (let i = 0; i < gate.rows.length; i++) {
  const r = gate.rows[i];
  const line =
    (r.pass ? '[PASS] ' : '[FAIL] ') +
    r.world.padEnd(22) +
    ' | rand=' + r.randomScore.toFixed(2).padStart(7) +
    ' (stuck=' + (r.randomWallStuck * 100).toFixed(1).padStart(4) + '%)' +
    ' | oracle=' + r.oracleScore.toFixed(2).padStart(7) +
    ' | reflex=' + r.reflexScore.toFixed(2).padStart(7);
  console.log(line);
}
if (!gate.allPass) {
  fail('Physics Gate failed on one or more worlds');
} else {
  pass('Physics Gate: 5/5 worlds PASS');
}

// 4. Scale-invariance & speed benchmark (0.5x -> 8x)
console.log('\n--- Step 4: Scale-Invariance & Speed Benchmark (0.5x -> 8x) ---');
const scales = [
  { label: '0.5x', n: 32 },
  { label: '1x',   n: 64 },
  { label: '2x',   n: 128 },
  { label: '4x',   n: 256 },
  { label: '8x',   n: 512 }
];
const genome = defaultGenome();
const scaleRows = [];
let minRate = Infinity;
let maxRate = -Infinity;
let anyNan = 0;
let anyZeroClust = false;

for (let i = 0; i < scales.length; i++) {
  const sc = scales[i];
  const w = createDelayedForaging();
  const { sensors: initS } = w.reset(777);
  const t0 = process.hrtime.bigint();
  const brain = new Tissue({
    nNeurons: sc.n,
    nSensors: w.nSensors,
    nMotors: w.nMotors,
    genome,
    seed: 1000 + sc.n
  });
  let s = initS;
  let val = 0;
  for (let t = 0; t < w.maxSteps; t++) {
    const m = brain.step(s, val);
    const res = w.step(m);
    s = res.sensors;
    val = res.valence;
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const met = brain.metrics();
  scaleRows.push({ label: sc.label, n: sc.n, ms, met });

  if (met.meanRate < minRate) minRate = met.meanRate;
  if (met.meanRate > maxRate) maxRate = met.meanRate;
  anyNan += met.nanCount;
  if (met.clustering <= 0) anyZeroClust = true;

  console.log(
    sc.label.padEnd(4) + ' (N=' + String(sc.n).padStart(3) + ')' +
    ' | ms/life=' + ms.toFixed(1).padStart(6) +
    ' | rate=' + met.meanRate.toFixed(4) + ' +/- ' + met.stdRate.toFixed(4) +
    ' | clust=' + met.clustering.toFixed(3) +
    ' | wire=' + met.meanWireLen.toFixed(3) +
    ' | edges=' + String(met.activeEdges).padStart(4) +
    ' | inhRelay=' + String(met.inhRelayPaths).padStart(3) +
    ' | nan=' + met.nanCount
  );
}

const rateRatio = minRate > 1e-6 ? maxRate / minRate : Infinity;
console.log('Firing rate ratio across 16x neuron span (0.5x->8x): ' + rateRatio.toFixed(3) + ' (limit <= 2.500)');
if (anyNan > 0) fail('Scale benchmark encountered nanCount=' + anyNan);
else pass('Scale benchmark: nanCount === 0 across all 5 scales');

if (rateRatio > 2.5) fail('Firing rate ratio ' + rateRatio.toFixed(3) + ' exceeds 2.5');
else pass('Scale benchmark: flat firing rates across 0.5x->8x (ratio=' + rateRatio.toFixed(3) + ' <= 2.5)');

if (anyZeroClust) fail('Zero clustering detected at one or more scales');
else pass('Scale benchmark: non-zero emergent clustering at all scales');

const ms1x = scaleRows.find(r => r.label === '1x').ms;
if (ms1x > 200) fail('1x speed ' + ms1x.toFixed(1) + 'ms exceeds 200ms target');
else pass('1x speed: ' + ms1x.toFixed(1) + ' ms/life (well under 200 ms target)');

// 5. 3-generation evolution smoke test
console.log('\n--- Step 5: 3-Generation Evolution Smoke Test ---');
const smokeDir = path.join(ROOT, 'runs', 'smoke');
fs.rmSync(smokeDir, { recursive: true, force: true });
try {
  const out = execFileSync(
    process.execPath,
    [path.join(ROOT, 'evolve.js'), '--gens', '3', '--pop', '8', '--workers', '4', '--out', smokeDir],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  );
  console.log(out.trim());
} catch (err) {
  fail('evolve.js smoke test failed: ' + (err.stderr || err.message));
}

const requiredArtifacts = ['best_genome.json', 'progress.md', 'autopsy.json'];
for (let i = 0; i < requiredArtifacts.length; i++) {
  const p = path.join(smokeDir, requiredArtifacts[i]);
  if (!fs.existsSync(p) || fs.statSync(p).size === 0) {
    fail('Missing or empty smoke artifact: ' + requiredArtifacts[i]);
  }
}

if (fs.existsSync(path.join(smokeDir, 'autopsy.json'))) {
  const autopsy = JSON.parse(fs.readFileSync(path.join(smokeDir, 'autopsy.json'), 'utf8'));
  pass('3-gen evolution smoke PASS | Autopsy: ' + autopsy.summary);
}

console.log('\n============================================================');
if (failures === 0) {
  console.log('  ALL CHECKS PASSED (0 failures)');
  console.log('============================================================');
  process.exit(0);
} else {
  console.error('  VERIFICATION FAILED (' + failures + ' failure(s))');
  console.log('============================================================');
  process.exit(1);
}
