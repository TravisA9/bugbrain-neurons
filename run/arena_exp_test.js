// node run/arena_exp_test.js : search-run arena runner (run/arena_exp.js, experiment protocol 2) and its coord.js plumbing.
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const A = require('./arena_exp.js'), C = require('./coord.js'), E = require('./exp.js');
let fails = 0, n = 0;
const check = (ok, what) => { n++; if (ok) console.log('ok   ' + what); else { fails++; console.error('FAIL ' + what); } };
const throws = (f, re) => { try { f(); return false; } catch (e) { return re.test(e.message); } };
const job = (o) => Object.assign({ version: 'bb-arena-1', protocol: 2, id: 'search-t', arm: 'g0c1', phase: 'tune', body: '1x_PURE_ac050', world: 'lab_normal',
  seed: 12001, brain: 'evoO1', variant: '', strictFlags: true, rounds: 1, ticks: 300 }, o);

check(A.PROTOCOL === 2 && C.EXP_PROTOCOL === 2 && E.PROTOCOL === 1 && C.ALLOWED.has('run/arena_exp.js') && C.ALLOWED.has('run/exp.js'),
  'the worker reports experiment protocol 2, keeps run/exp.js (protocol 1) and has run/arena_exp.js on the runner allowlist');
check(throws(() => A.validateJob(job({ protocol: 3 })), /protocol 3/), 'a job needing a newer protocol is refused');
check(throws(() => A.validateJob(job({ protocol: 1 })), /protocol 1/), 'a protocol-1 job is not an arena job');
check(throws(() => A.validateJob(job({ version: 'bb-exp-1' })), /bb-arena-1/), 'only bb-arena-1 jobs run');
check(throws(() => A.validateJob(job({ body: 'giant' })), /unknown body/), 'an unknown body is refused');
check(throws(() => A.validateJob(job({ world: 'moon' })), /unknown world/), 'an unknown world is refused');
check(throws(() => A.validateJob(job({ seed: 0 })), /bad seed/) && throws(() => A.validateJob(job({ seed: 1.5 })), /bad seed/), 'seeds must be positive integers');
check(throws(() => A.validateJob(job({ variant: 'pl.lr=1;rm -rf /' })), /characters/), 'a variant with shell characters is refused');
check(throws(() => A.validateJob(job({ variant: 'P.lr=1' })), /ab\.<genomeOption> or pl\./), 'variant keys must be ab.<option> or pl.<gene>');
check(throws(() => A.validateJob(job({ variant: 'pl.lr=1,pl.lr=2' })), /twice/), 'a variant cannot set a key twice');
check(throws(() => A.validateJob(job({ ticks: 99999 })), /bad ticks/), 'rounds/ticks are bounded');
check(throws(() => A.checkStrict(A.parseVariant('pl.noSuchGene=1')), /unknown plasticity gene pl\.noSuchGene/), 'strict mode refuses a plasticity gene the pinned engine does not read');
check(throws(() => A.checkStrict(A.parseVariant('ab.noSuchOption=1')), /unknown genome option ab\.noSuchOption/), 'strict mode refuses a genome option genome.js does not read');
let ok = true; try { A.checkStrict(A.parseVariant('ab.liveDrive=1.5,ab.liveGain=0.02,ab.lr=0.1,pl.gliaConsol=8,pl.tagPool=0.2,pl.tagInnateNeg=1')); } catch (e) { ok = false; console.error(e.message); }
check(ok, 'the SEARCH_PLAN stage 1/2 genes (liveDrive, liveGain, lr, gliaConsol, tagPool, tagInnateNeg) all exist in the pinned arena');
const pin = A.arenaPin(true);
check(/^[a-f0-9]{64}$/.test(pin.hash), 'every pinned arena file matches arena/SHA256SUMS.txt (pin ' + pin.short + ')');
// coord plumbing
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-test-'));
const args = C.runnerArgs({ runner: 'run/arena_exp.js', spec: { arena: job({ heapMB: 2000 }) } }, out);
check(/^--max-old-space-size=\d+$/.test(args[0]) && args[1].endsWith(path.join('run', 'arena_exp.js')) && args[2] === '--job' && JSON.parse(fs.readFileSync(args[3], 'utf8')).seed === 12001,
  'coord.js passes the heap size first and writes the arena object as job.json');
check(C.runnerArgs({ runner: 'run/arena_exp.js', spec: { arena: job({}) } }, out)[0].endsWith(path.join('run', 'arena_exp.js')), 'no heapMB: no heap flag');
check(throws(() => C.runnerArgs({ runner: 'run/arena_exp.js', spec: {} }, out), /arena object/), 'an arena job without its arena object is refused');
check(throws(() => C.runnerArgs({ runner: 'run/other.js', spec: {} }, out), /allowlist/), 'a runner off the allowlist is refused');
// one short real life, as the worker spawns it, twice (deterministic per seed)
const runOnce = (j, dir) => { const jf = path.join(out, 'j-' + dir + '.json'); fs.writeFileSync(jf, JSON.stringify(j));
  const r = cp.spawnSync(process.execPath, [path.join(__dirname, 'arena_exp.js'), '--job', jf, '--out', path.join(out, dir)], { encoding: 'utf8' });
  let res = null; try { res = JSON.parse(fs.readFileSync(path.join(out, dir, 'result.json'), 'utf8')); } catch (e) {} return { r, res }; };
const a1 = runOnce(job({ variant: 'ab.liveDrive=1.5,pl.gliaConsol=8' }), 'a1'), a2 = runOnce(job({ variant: 'ab.liveDrive=1.5,pl.gliaConsol=8' }), 'a2');
check(a1.r.status === 0 && a1.res && a1.res.version === 'bb-arena-1' && typeof a1.res.metrics.score === 'number' && typeof a1.res.metrics.rateGo === 'number' && a1.res.arena.hash === pin.short,
  'a short life writes result.json with score/poison/wall metrics, Go/NoGo drive on lab_normal and the arena pin');
check(a2.res && JSON.stringify(a2.res.metrics) === JSON.stringify(a1.res.metrics), 'the same job gives the same metrics (deterministic per seed)');
const b = runOnce(job({ seed: 12002, variant: 'ab.liveDrive=1.5,pl.gliaConsol=8' }), 'b');
check(b.res && JSON.stringify(b.res.metrics) !== JSON.stringify(a1.res.metrics), 'a different seed gives a different life');
const bad = runOnce(job({ variant: 'pl.noSuchGene=1' }), 'bad');
check(bad.r.status === 3 && /unknown plasticity gene/.test(bad.r.stderr) && !bad.res, 'an unknown gene exits 3 with no result, so the server sees an error, not a wrong score');
const wrongPin = runOnce(job({ arena: 'deadbeefdead' }), 'pin');
check(wrongPin.r.status === 3 && /wants arena deadbeefdead/.test(wrongPin.r.stderr), 'a job pinned to another arena tree is refused');
// parity with Bob's TacoBell run (bob_setpoint_12s, Dec 12): off arm, 1x_PURE_ac050, lab_normal, seed 9201, full 8 x 1500 life
if (process.env.ARENA_PARITY === '1') {
  const p = runOnce(job({ arm: 'off', seed: 9201, rounds: undefined, ticks: undefined }), 'parity');
  const m = p.res && p.res.metrics;
  check(m && m.score === 39 && m.food === 74 && m.poison === 35 && m.late4 === 28 && Math.abs(m.wallStuckPct - 22.9) < 0.05 && Math.abs(m.drive - 870.9) < 0.05 && Math.abs(m.drvProj - 21.94) < 0.005,
    'full off life reproduces Bob\'s TacoBell numbers exactly (score 39, food 74, poison 35, wall 22.9%, drive 870.9)');
}
// arena-flags/: the canary flags engine as a second pinned tree, picked by the job's arena pin
const FLAGS_PIN = '9b23ff284ff1';
const fl = runOnce(job({ arena: FLAGS_PIN }), 'fl'), fo = runOnce(job({ arena: pin.short }), 'fo'), fd = runOnce(job({}), 'fd');
check(fl.r.status === 0 && fl.res && fl.res.arena.hash === FLAGS_PIN && fo.res && fo.res.arena.hash === pin.short && fd.res && fd.res.arena.hash === pin.short,
  'a job picks arena/ or arena-flags/ by its pin (every pinned file checked); no pin = arena/');
check(fl.res && fo.res && JSON.stringify(fl.res.metrics) === JSON.stringify(fo.res.metrics), 'flags off, arena-flags/ gives exactly the arena/ life');
const NEW_PL = 'pl.normStr=0.3,pl.normTau=50,pl.rateHomeoSlow=1,pl.rhsTau=500,pl.rhsRate=0.02,pl.d2GateNorm=4,pl.d2Consol=20,pl.avTau=500,pl.avGain=10,pl.avThr=0.1';
const fn = runOnce(job({ arena: FLAGS_PIN, variant: NEW_PL }), 'fn'), fz = runOnce(job({ arena: pin.short, variant: 'pl.normStr=0.3' }), 'fz');
check(fn.r.status === 0 && fn.res && fn.res.arena.hash === FLAGS_PIN && fz.r.status === 3 && /unknown plasticity gene pl\.normStr/.test(fz.r.stderr),
  'the 10 new pl.* genes run on arena-flags/ and are refused on arena/');
const fz0 = runOnce(job({ arena: FLAGS_PIN, variant: NEW_PL.replace(/=[0-9.]+/g, '=0') }), 'fz0');
check(fz0.res && fo.res && JSON.stringify(fz0.res.metrics) === JSON.stringify(fo.res.metrics), 'all 10 new genes set to 0 on arena-flags/ give the arena/ life exactly');
fs.rmSync(out, { recursive: true, force: true });
console.log(fails ? fails + ' of ' + n + ' checks FAILED' : 'ALL OK (' + n + ' checks)');
process.exit(fails ? 1 : 0);
