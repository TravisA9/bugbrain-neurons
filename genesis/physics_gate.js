'use strict';

/**
 * Automated 5-Minute Physics Gate pre-flight for all 4 training worlds + locked holdout.
 * Verifies:
 *   1. Random policy does not permanently pin (wallStuck < 0.25 where spatial).
 *   2. Simple non-SNN oracle scores strongly positive (> 3x |random| or clear positive margin).
 *   3. On context_flip_kcue, static reflexAction scores near 0 (|reflex| <= 0.15 * oracle).
 * Exits non-zero if any gate fails.
 */

const { createRng, hashSeed } = require('./rng');
const { createTrainingWorlds } = require('./worlds');
const { createHoldoutWorld } = require('./holdout');

function evalPolicy(worldFactory, mode, seeds) {
  let scoreSum = 0;
  let stuckSum = 0;
  let stepTotal = 0;

  for (let i = 0; i < seeds.length; i++) {
    const w = worldFactory();
    const rng = createRng(hashSeed('gate', mode, w.name, seeds[i]));
    let { sensors } = w.reset(seeds[i]);
    let epScore = 0;

    for (let t = 0; t < w.maxSteps; t++) {
      let motors;
      if (mode === 'random') {
        motors = new Array(w.nMotors);
        for (let m = 0; m < w.nMotors; m++) motors[m] = rng.next();
      } else if (mode === 'oracle') {
        motors = w.oracleAction(w.getState());
      } else {
        motors = w.reflexAction(sensors);
      }
      const res = w.step(motors);
      sensors = res.sensors;
      epScore += res.scoreDelta;
      stuckSum += res.wallStuck;
      stepTotal++;
    }
    scoreSum += epScore;
  }

  return {
    meanScore: scoreSum / seeds.length,
    wallStuck: stepTotal > 0 ? stuckSum / stepTotal : 0
  };
}

function runPhysicsGate(opts) {
  const cfg = opts || {};
  const seeds = cfg.seeds || [101, 102, 103, 104, 105, 106];

  const factories = [
    () => createTrainingWorlds()[0],
    () => createTrainingWorlds()[1],
    () => createTrainingWorlds()[2],
    () => createTrainingWorlds()[3],
    () => createHoldoutWorld()
  ];

  const rows = [];
  let allPass = true;

  for (let i = 0; i < factories.length; i++) {
    const sample = factories[i]();
    const randRes = evalPolicy(factories[i], 'random', seeds);
    const oracRes = evalPolicy(factories[i], 'oracle', seeds);
    const reflRes = evalPolicy(factories[i], 'reflex', seeds);

    const wallOk = !sample.isSpatial || randRes.wallStuck < 0.25;
    const oracleMarginOk = oracRes.meanScore > 0 && (
      randRes.meanScore > 0
        ? oracRes.meanScore > Math.max(3.0 * randRes.meanScore, randRes.meanScore + 2.0)
        : (oracRes.meanScore >= 2.0 && (oracRes.meanScore - randRes.meanScore) >= 5.0)
    );
    const reflexOk = sample.name !== 'context_flip_kcue'
      ? true
      : Math.abs(reflRes.meanScore) <= 0.15 * oracRes.meanScore;

    const pass = wallOk && oracleMarginOk && reflexOk;
    if (!pass) allPass = false;

    rows.push({
      world: sample.name,
      isSpatial: sample.isSpatial,
      randomScore: randRes.meanScore,
      randomWallStuck: randRes.wallStuck,
      oracleScore: oracRes.meanScore,
      oracleWallStuck: oracRes.wallStuck,
      reflexScore: reflRes.meanScore,
      wallOk,
      oracleMarginOk,
      reflexOk,
      pass
    });
  }

  return { allPass, rows };
}

if (require.main === module) {
  const { allPass, rows } = runPhysicsGate();
  console.log('=== GENESIS PHYSICS GATE (5/5 WORLDS) ===');
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    console.log(
      (r.pass ? '[PASS] ' : '[FAIL] ') +
      r.world.padEnd(22) +
      ' | rand=' + r.randomScore.toFixed(2).padStart(7) +
      ' (stuck=' + (r.randomWallStuck * 100).toFixed(1).padStart(4) + '%)' +
      ' | oracle=' + r.oracleScore.toFixed(2).padStart(7) +
      ' | reflex=' + r.reflexScore.toFixed(2).padStart(7)
    );
  }
  console.log('Result: ' + rows.filter(r => r.pass).length + '/' + rows.length + ' PASS');
  if (!allPass) process.exit(1);
}

module.exports = { runPhysicsGate, evalPolicy };
