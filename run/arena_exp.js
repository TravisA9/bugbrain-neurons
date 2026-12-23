'use strict';
// Search-run arena life (Compute Lab, experiment protocol 2; server side: hosting/computelab "search" spec kind, see EXPERIMENTS.md).
// node [--max-old-space-size=N] run/arena_exp.js --job <job.json> --out <dir>
// job.json = { version 'bb-arena-1', protocol 2, id, arm, phase, body, world, seed, brain, variant, strictFlags, arena?, rounds?, ticks? }
// Runs ONE BugBrain arena/lab life on the pinned arena tree in arena/ (credit_part15 work_tree + life_ac.js + genome.js; see arena/PINNED.md),
// exactly like Bob's bob_part15_setpoint_12s.js runJob (same bodies, same PURE base, same life options), and writes
// <out>/result.json = { version, id, arm, phase, body, world, seed, variant, metrics {score, food, poison, ...}, arena {hash, ...}, wallMs }.
// variant = comma list of ab.<key>=<number> (genome options, as Bob's arm.extra) and pl.<key>=<number> (plasticity genes, life opts.pl).
// strictFlags (default on): every ab key must be read by arena/genome.js and every pl key by the pinned engine, so a missing gene fails
// loudly (exit 3, no result) instead of silently running the baseline.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const PROTOCOL = 2, VERSION = 'bb-arena-1';
// Pinned arena trees: a job's arena pin picks the tree; a job without one runs on the first (arena/, 3d9e77a0cf2a).
// arena-flags/ = arena/ with the canary flags engine (net.js + base.js: 10 default-off pl.* genes, engine 203ede86f6e5), see arena-flags/PINNED.md.
const ARENA_DIRS = ['arena', 'arena-flags', 'arena-v2'].map(d => path.join(__dirname, '..', d));
let ARENA = ARENA_DIRS[0];
const WORLDS = ['lab_normal', 'lab_swapped', 'lab_hard', 'lab_flip', 'arena_flash', 'arena_predator'];
const BRAINS = ['evoO1', 'evo1', 't6_full'];
const PURE_BASE = { noTile: 1, fluxExcl: 1, noSurr: 1, noGng: 1, oppD2: 0 };
// Bodies as in bob_part15_setpoint_12s.js (+ the 4x sheet held-out). designed = uses the body-symmetry prior (antiCorr).
const BODIES = {
  '1x_PURE_ac050':     { designed: true,  extra: { antiCorr: 0.50 }, sizeF: 0, lopsided: false },
  '2x_PURE_ac050':     { designed: true,  extra: { antiCorr: 0.50 }, sizeF: 2, lopsided: false },
  '4x_PURE_ac050':     { designed: true,  extra: { antiCorr: 0.50 }, sizeF: 4, lopsided: false },
  'noMirror_lopsided': { designed: true,  extra: { antiCorr: 0.50 }, sizeF: 0, lopsided: true },
  '1x_PURE_zero':      { designed: false, extra: { antiCorr: 0 },    sizeF: 0, lopsided: false },
};
function arg(name) { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; }
function fail(msg, code) { process.stderr.write('arena_exp.js: ' + msg + '\n'); process.exit(code || 2); }

function parseVariant(v) {
  if (v === '' || v === 'base' || v == null) return [];
  v = String(v);
  if (v.length > 600 || /[\n\r;&|\x60$\s]/.test(v)) throw new Error('variant has characters the worker will not pass through');
  return v.split(',').map(kv => {
    const p = kv.split('=');
    if (p.length !== 2 || !/^-?[0-9.]+(e[+-]?[0-9]+)?$/i.test(p[1]) || !isFinite(+p[1])) throw new Error('bad variant item ' + kv.slice(0, 60));
    const m = /^(ab|pl)\.([A-Za-z][A-Za-z0-9_]{0,39})$/.exec(p[0]);
    if (!m) throw new Error('bad variant key ' + p[0].slice(0, 60) + ' (use ab.<genomeOption> or pl.<plasticityGene>)');
    return { ns: m[1], key: m[2], v: +p[1] };
  });
}
function validateJob(job) {
  if (!job || job.version !== VERSION) throw new Error('not a ' + VERSION + ' job');
  if (!(job.protocol >= 2 && job.protocol <= PROTOCOL)) throw new Error('job needs experiment protocol ' + job.protocol + ', this runner has ' + PROTOCOL);
  if (!Object.prototype.hasOwnProperty.call(BODIES, job.body)) throw new Error('unknown body ' + String(job.body).slice(0, 40));
  if (WORLDS.indexOf(job.world) < 0) throw new Error('unknown world ' + String(job.world).slice(0, 40));
  if (BRAINS.indexOf(job.brain || 'evoO1') < 0) throw new Error('unknown brain ' + String(job.brain).slice(0, 40));
  if (!Number.isInteger(job.seed) || job.seed < 1 || job.seed > 1000000000) throw new Error('bad seed');
  if (job.rounds != null && !(Number.isInteger(job.rounds) && job.rounds >= 1 && job.rounds <= 20)) throw new Error('bad rounds');
  if (job.ticks != null && !(Number.isInteger(job.ticks) && job.ticks >= 100 && job.ticks <= 3000)) throw new Error('bad ticks');
  if (job.arena != null && !/^[a-f0-9]{12,64}$/.test(String(job.arena))) throw new Error('bad arena hash');
  const items = parseVariant(job.variant);
  const seen = new Set();
  for (const it of items) { const k = it.ns + '.' + it.key; if (seen.has(k)) throw new Error('variant sets ' + k + ' twice'); seen.add(k); }
  return items;
}
// Pin identity: sha256 of arena/SHA256SUMS.txt (the per-file hashes of the pinned tree), checked against the files on disk once.
let PIN = null;
function arenaPin(verify) {
  if (PIN && !verify) return PIN;
  const sums = fs.readFileSync(path.join(ARENA, 'SHA256SUMS.txt'), 'utf8').replace(/\r\n/g, '\n');
  const hash = crypto.createHash('sha256').update(sums).digest('hex');
  if (verify) {
    for (const line of sums.split('\n')) {
      const m = /^([a-f0-9]{64}) (\S+)$/.exec(line.trim());
      if (!m) continue;
      const f = path.join(ARENA, m[2]);
      const h = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
      if (h !== m[1]) throw new Error('pinned arena file changed: ' + m[2]);
    }
  }
  PIN = { hash: hash, short: hash.slice(0, 12) };
  return PIN;
}
// Pick the pinned tree a job asks for (by pin prefix); refuse when no tree on this worker has that pin.
function useArena(want) {
  let dir = ARENA_DIRS[0];
  if (want) {
    const have = [];
    dir = null;
    for (const d of ARENA_DIRS) {
      const sf = path.join(d, 'SHA256SUMS.txt');
      if (!fs.existsSync(sf)) continue;
      const h = crypto.createHash('sha256').update(fs.readFileSync(sf, 'utf8').replace(/\r\n/g, '\n')).digest('hex');
      have.push(h.slice(0, 12));
      if (h.indexOf(String(want)) === 0) { dir = d; break; }
    }
    if (!dir) throw new Error('job wants arena ' + want + ', this worker has ' + have.join(', '));
  }
  if (dir !== ARENA) { ARENA = dir; PIN = null; NAMES = null; }
  return ARENA;
}
// Names the pinned code reads: ab keys = opt.<key> in genome.js or its ECON_KEYS list; pl keys = p.<key> / this.p.<key> in js/core + T6_CFG keys.
let NAMES = null;
function knownNames() {
  if (NAMES) return NAMES;
  const ab = new Set(), pl = new Set();
  const gsrc = fs.readFileSync(path.join(ARENA, 'genome.js'), 'utf8');
  let m; const reOpt = /\bopt\.([A-Za-z_][A-Za-z0-9_]*)/g; while ((m = reOpt.exec(gsrc))) ab.add(m[1]);
  const ek = /const ECON_KEYS = \[([^\]]*)\]/.exec(gsrc);
  if (ek) for (const q of ek[1].match(/'([A-Za-z0-9_]+)'/g) || []) ab.add(q.slice(1, -1));
  const core = path.join(ARENA, 'tree', 'js', 'core');
  for (const f of fs.readdirSync(core)) {
    if (!f.endsWith('.js')) continue;
    const t = fs.readFileSync(path.join(core, f), 'utf8'); const re = /\bp\.([A-Za-z_][A-Za-z0-9_]*)/g; while ((m = re.exec(t))) pl.add(m[1]);
  }
  for (const k of Object.keys(require(path.join(ARENA, 'genome.js')).T6_CFG)) pl.add(k);
  NAMES = { ab, pl };
  return NAMES;
}
function checkStrict(items) {
  const N = knownNames();
  for (const it of items) if (!N[it.ns].has(it.key)) throw new Error('unknown ' + (it.ns === 'ab' ? 'genome option ab.' : 'plasticity gene pl.') + it.key + ' (the pinned arena does not read it)');
}
const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;

function run(job) {
  const T0 = Date.now(), items = validateJob(job);
  useArena(job.arena);
  const pin = arenaPin(true);
  if (job.arena && pin.hash.indexOf(String(job.arena)) !== 0) throw new Error('job wants arena ' + job.arena + ', this worker has ' + pin.short);
  if (job.strictFlags !== false) checkStrict(items);
  const ab = {}, pl = {};
  for (const it of items) (it.ns === 'ab' ? ab : pl)[it.key] = it.v;
  const G = require(path.join(ARENA, 'genome.js'));
  const birthArms = require(path.join(ARENA, 'econ', 'birth_arms.json'));
  const M = require(path.join(ARENA, 'action', 'life_ac.js'))(path.join(ARENA, 'tree'));
  const SA = M.SA, body = BODIES[job.body], brain = job.brain || 'evoO1';
  const ROUNDS = job.rounds || 8, TICKS = job.ticks || 1500;
  const ablate = Object.assign({}, birthArms[brain], PURE_BASE, body.extra, ab, { zoneSeed: G.ZONE_SEED, seedSeed: G.SEED_SEED });
  if (body.sizeF > 1) {
    const orig = G.makeGenome;
    G.makeGenome = function (sa, spec, opt) { const g = orig(sa, spec, opt); g.sc.sizeF = body.sizeF; return g; };
  }
  if (body.lopsided) {
    const origSet = SA.setEnv;
    SA.setEnv = function () {
      const rv = origSet.apply(SA, arguments), cur = SA.currentEnv();
      if (cur && cur.spec && cur.spec.outputs && cur.spec.outputs.length >= 2) { cur.spec.outputs[0].pos = [-0.7, -1]; cur.spec.outputs[1].pos = [0.3, -1]; }
      return rv;
    };
  }
  // Go/NoGo projector drive and rate on the last round of lab_normal (as Bob's runJob does on Round 7).
  let proj = null;
  const opts = { rounds: ROUNDS, ticks: TICKS, ablate, pl };
  if (job.world === 'lab_normal') {
    opts.roundStart = function (net, rnd, grown) {
      if (rnd !== ROUNDS - 1) return;
      const o0 = grown.nIn + grown.nHid, hasPl = new Uint8Array(net.N), sgn = new Int8Array(net.N);
      for (const k of net.plastic) if (net.w0[k] > 0) hasPl[net.posts[k]] = 1;
      for (let k = 0; k < net.posts.length; k++) { const a = net.pres[k], q = net.posts[k]; if (q >= o0 && hasPl[a]) sgn[a] = net.w0[k] > 0 ? 1 : (net.w0[k] < 0 ? -1 : sgn[a]); }
      const go = [], nogo = [];
      for (let i = 0; i < o0; i++) if (sgn[i] > 0) go.push(i); else if (sgn[i] < 0) nogo.push(i);
      const spk = new Float64Array(net.N), drv = new Float64Array(net.N); let nSub = 0;
      const step = net.step.bind(net);
      net.step = function () {
        const rv = step.apply(null, arguments); nSub++;
        const s = net.spk, n = net.nSpk, act = new Uint8Array(net.N);
        for (let q = 0; q < n; q++) { spk[s[q]]++; act[s[q]] = 1; }
        for (let q = 0; q < net.plastic.length; q++) { const k = net.plastic[q]; if (net.w0[k] > 0 && act[net.pres[k]]) drv[net.posts[k]] += net.ws[k]; }
        return rv;
      };
      proj = { go, nogo, spk, drv, o0, sub: () => nSub || 1 };
    };
  }
  const r = M.life(job.seed, job.world, opts).res;
  const metrics = { score: r.score, food: r.food, poison: r.poison, caught: r.caught, late4: r.late4, early4: r.score - r.late4,
    wallStuckPct: +(+r.wallStuckPct).toFixed(3), stuckPct: +(+r.stuckPct).toFixed(3), drive: +(+r.drive).toFixed(3) };
  if (proj) {
    const n = proj.sub(), all = proj.go.concat(proj.nogo);
    metrics.nGo = proj.go.length; metrics.nNoGo = proj.nogo.length;
    metrics.drvProj = +mean(all.map(i => proj.drv[i] / TICKS)).toFixed(4);
    metrics.drvGo = +mean(proj.go.map(i => proj.drv[i] / TICKS)).toFixed(4);
    metrics.drvNoGo = +mean(proj.nogo.map(i => proj.drv[i] / TICKS)).toFixed(4);
    metrics.rateGo = +mean(proj.go.map(i => proj.spk[i] / n)).toFixed(5);
    metrics.rateNoGo = +mean(proj.nogo.map(i => proj.spk[i] / n)).toFixed(5);
  }
  return { version: VERSION, id: String(job.id || ''), arm: String(job.arm || ''), phase: String(job.phase || 'tune'), body: job.body, world: job.world,
    seed: job.seed, brain, variant: String(job.variant || 'base'), rounds: ROUNDS, ticks: TICKS, designed: body.designed, metrics,
    arena: { hash: pin.short, node: process.version }, wallMs: Date.now() - T0 };
}
if (require.main === module) {
  const jf = arg('--job'), out = arg('--out');
  if (!jf || !out) fail('usage: node run/arena_exp.js --job <job.json> --out <dir>');
  let job; try { job = JSON.parse(fs.readFileSync(jf, 'utf8')); } catch (e) { fail('cannot read job: ' + e.message); }
  let res; try { res = run(job); } catch (e) { fail(e.message, 3); }
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(res));
  console.log(JSON.stringify(res));
}
module.exports = { PROTOCOL, VERSION, BODIES, WORLDS, ARENA_DIRS, parseVariant, validateJob, useArena, arenaPin, knownNames, checkStrict, run };
