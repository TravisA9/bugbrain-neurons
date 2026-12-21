'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fork } = require('node:child_process');
const load = require('../js/node_load');
const { runPureGrownLife, createSynthPlan, makeGrandState, preTickGrand, postTickGrand } =
  require('./bug_run56_pure_grown_fullstack_exp');

const worlds = ['flash_garden', 'normal_c0', 'lab_swapped', 'lab_hard', 'flip_c0_c1', 'arena_predator'];
const configs = [
  { arm: 'off', maturation: 0, shuffle: false },
  { arm: 'strong', maturation: 1, shuffle: false },
  { arm: 'shuffle', maturation: 1, shuffle: true },
];
const results = stage => path.join(__dirname, 'bob_maturation_' + stage + '_results.json');
const save = (stage, data) => fs.writeFileSync(results(stage), JSON.stringify(data, null, 2), { flag: 'wx' });

function probe(SA) {
  assert.equal(SA.PL_DEFAULTS.progMature, 0);
  assert.equal(SA.PL_RANGES.progMature, undefined);
  const E = SA.setEnv('bug', { task: 'normal' });
  const genome = createSynthPlan(SA, { oppSurround: 0, gliaArouse: 0 }, E.spec);
  const seed = 9050;
  const cases = [];
  for (const kind of ['legacy', 'off', 'single-window', 'alternating', 'repeated']) {
    Object.assign(genome.pl, { progLearn: 1, progMature: Number(kind !== 'legacy' && kind !== 'off') });
    const brain = SA.growCell(genome, { seed: seed * 31 + 7, spec: E.spec });
    if (kind === 'legacy') delete brain.pl.progMature;
    const net = new SA.SpikingNet(brain);
    const st = makeGrandState(SA, net, 'grand', { mStart: 0.15 }, seed);
    const q = st.synL.findIndex(lid => lid >= 0);
    assert.ok(q >= 0);
    const k = net.plastic[q];
    net.ws[k] = net.w0[k] = 10;
    net.prunedMask[k] = 0;
    st.mask[q] = 1;
    const weights = [];
    for (let tick = 1; tick <= 64; tick++) {
      preTickGrand(net, st);
      const requested = tick <= 16 || kind !== 'single-window' ?
        (kind === 'alternating' && Math.floor((tick - 1) / 16) % 2 ? 0.5 : -0.5) : 0;
      net.ws[k] += requested;
      if (net.progressMaturation) net.progressMaturation.request[k] = requested;
      postTickGrand(SA, net, st);
      weights.push(net.ws[k]);
    }
    const state = Buffer.from(net.ws.buffer, net.ws.byteOffset, net.ws.byteLength).toString('hex');
    cases.push({ kind, tick47: weights[46], tick48: weights[47], tick64: weights[63],
      promotions: net.progressMaturation?.promotions || 0, weights, state });
  }
  assert.deepEqual(cases[0].weights, cases[1].weights);
  assert.equal(cases[0].state, cases[1].state);
  for (const row of cases.slice(0, 4)) {
    assert.equal(row.tick64, 10, row.kind);
    assert.equal(row.promotions, 0, row.kind);
  }
  const repeated = cases.at(-1);
  assert.equal(repeated.tick47, 10);
  assert.ok(Math.abs(repeated.tick48 - 9.92) < 1e-6);
  assert.ok(repeated.tick64 < repeated.tick48);
  return { seed, offBitIdentical: true, cases: cases.map(({ state, ...row }) => row) };
}

function rowsFor(seed) {
  const rows = [];
  for (const world of worlds) for (const config of configs) {
    const r = runPureGrownLife(load(), 'WS9_0W_Base', seed, world, 8, { gain: 1, fixedNoise: 6, ...config });
    rows.push({ world, designed_modules: false, ...config, ...r });
    console.log(seed, world, config.arm, 'score', r.score, 'pin', r.wallPinPct.toFixed(2),
      'retained L1', r.admitted.toFixed(2), 'promotions', r.promotions);
  }
  return rows;
}

function qualifies(rows) {
  const flash = rows.filter(r => r.world === 'flash_garden');
  const strong = flash.filter(r => r.arm === 'strong');
  const shuffle = flash.filter(r => r.arm === 'shuffle');
  const total = (rows, field) => rows.reduce((sum, row) => sum + row[field], 0);
  return strong.length > 0 && strong.length === shuffle.length &&
    strong.every(row => row.admitted > 0) &&
    total(strong, 'score') > total(shuffle, 'score') &&
    total(strong, 'wallPinPct') < total(shuffle, 'wallPinPct');
}

async function main() {
  const stage = process.argv[2];
  if (fs.existsSync(results(stage))) throw new Error('Stage already recorded');
  if (stage === 'probe') {
    const r = probe(load());
    save(stage, r);
    console.table(r.cases.map(({ weights, ...row }) => row));
    return;
  }
  if (!['screen', 'repeat'].includes(stage)) throw new Error('Use probe, screen or repeat');
  if (!fs.existsSync(results('probe'))) throw new Error('Run the end-of-tick probe first');
  if (stage === 'repeat' && !qualifies(require(results('screen')))) throw new Error('Screen gate missed');
  const seeds = stage === 'screen' ? [9051, 9052] : [9061, 9062];
  const peers = await Promise.all(seeds.map(seed => new Promise((resolve, reject) => {
    const child = fork(__filename, [String(seed)], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    let rows;
    child.once('message', value => { rows = value; });
    child.once('error', reject);
    child.once('exit', code => code === 0 && rows ? resolve(rows) : reject(new Error('Failed seed ' + seed)));
  })));
  save(stage, peers.flat());
}

module.exports = { probe, qualifies };
if (require.main === module) {
  if (process.send) process.send(rowsFor(Number(process.argv[2])), () => process.disconnect());
  else main().catch(error => { console.error(error); process.exitCode = 1; });
}

