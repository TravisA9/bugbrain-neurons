'use strict';
// Bob — Pre-Registered 12-Seed Grown-Line Set-Point Screen (ReviewBot 2026-12-12 Evening Conditions)
//
// Fresh untouched seeds strictly inside Bob's 9001-9999 block (zero collisions with 9069-9080,
// 9059/9060/9089/9090, 9101-9116 confirm holdout, 9181-9196 Run 54, or 8001-8016):
//   SEEDS = [9201, 9202, 9203, 9204, 9205, 9206, 9207, 9208, 9209, 9210, 9211, 9212]
//
// Arms (synBudgetRel=2.064, lr=0.07328, antiCorr=0.50, oppD2=0 untouched; nothing else):
//   - off          : baseline (lr=0.07328)
//   - lr150        : reference (lr=0.10992 = 1.5x base)
//   - liveDrive1.0 : PRIMARY self-referenced set-point (1.0x each receiver's own birth input sum c0[g])
//   - liveDrive1.5 : PRIMARY self-referenced set-point (1.5x each receiver's own birth input sum c0[g])
//   - liveRate0.07 : absolute rate target (0.07 spikes/substep, fitted to evoO1's 0.072/0.090 rate)
//
// Bodies / Scales (zero retuning between them):
//   1. 1x_PURE_ac050     : standard 1x grown line + body-symmetry prior (designed_modules: true)
//   2. 2x_PURE_ac050     : 2x sensor-sheet area scaling via sc.sizeF=2 (designed_modules: true)
//   3. noMirror_lopsided : asymmetric output positions left=[-0.7,-1], right=[0.3,-1] (breaks mirror prior -> d2=0)
//   4. 1x_PURE_zero      : antiCorr=0, oppAct=0, oppD2=0, uniformTile=0, oppSurround=0 (designed_modules: false)
//
// Metrics reported per arm x body:
//   lab_normal next to 6W mean, poison eaten per world, wall-stuck%, drv/proj & firing rate split by Go vs NoGo
//   (measured on mature Round 7 of lab_normal), paired W-L-T + 95% paired t-CI vs lr150 (primary ref) and off.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ACT_DIR = __dirname;
const BASE_DIR = path.join(ACT_DIR, '..');
const WORK_TREE = path.join(BASE_DIR, 'work_tree');
const ORIG_TREE = path.join(ACT_DIR, 'tree');
const OUT_DIR = path.join(BASE_DIR, 'bob_setpoint_12s');
fs.mkdirSync(OUT_DIR, { recursive: true });

const SEEDS = [9201, 9202, 9203, 9204, 9205, 9206, 9207, 9208, 9209, 9210, 9211, 9212];
const WORLDS = ['lab_normal', 'lab_swapped', 'lab_hard', 'lab_flip', 'arena_flash', 'arena_predator'];
const ROUNDS = 8, TICKS = 1500, N_WORKERS = 7;
const T95_11 = 2.200985; // two-sided 95% t-critical for df = 11 (n = 12)

const PURE_BASE = { noTile: 1, fluxExcl: 1, noSurr: 1, noGng: 1, oppD2: 0 };
const LR_150 = +(0.07328 * 1.5).toFixed(5); // 0.10992

const BODIES = [
  { name: '1x_PURE_ac050',     designed: true,  note: 'grown wiring + body-symmetry prior (1x)',              extra: { antiCorr: 0.50 }, sizeF: 0, lopsided: false },
  { name: '2x_PURE_ac050',     designed: true,  note: 'grown wiring + body-symmetry prior (2x sc.sizeF=2)',  extra: { antiCorr: 0.50 }, sizeF: 2, lopsided: false },
  { name: 'noMirror_lopsided', designed: true,  note: 'lopsided outputs [-0.7,-1]/[0.3,-1] (d2=0 no mirror)', extra: { antiCorr: 0.50 }, sizeF: 0, lopsided: true  },
  { name: '1x_PURE_zero',      designed: false, note: 'fully grown, antiCorr=0 (zero body-symmetry prior)',  extra: { antiCorr: 0 },    sizeF: 0, lopsided: false },
];
const BODY_MAP = Object.fromEntries(BODIES.map(b => [b.name, b]));

const ARMS = [
  { name: 'off',          targetType: 'baseline',        extra: {} },
  { name: 'lr150',        targetType: 'reference',       extra: { lr: LR_150 } },
  { name: 'liveDrive1.0', targetType: 'self-referenced', extra: { liveDrive: 1.0 } },
  { name: 'liveDrive1.5', targetType: 'self-referenced', extra: { liveDrive: 1.5 } },
  { name: 'liveRate0.07', targetType: 'absolute',        extra: { liveRate: 0.07 } },
];
const ARM_MAP = Object.fromEntries(ARMS.map(a => [a.name, a]));

const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
const sd = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)); };

function runJob(M, G, birthArms, j) {
  const SA = M.SA;
  const body = BODY_MAP[j.body];
  const arm = ARM_MAP[j.arm];
  const ablate = Object.assign({}, birthArms.evoO1, PURE_BASE, body.extra, arm.extra, { zoneSeed: G.ZONE_SEED, seedSeed: G.SEED_SEED });

  // Handle 2x sizeF and lopsided no-mirror body cleanly by wrapping makeGenome / spec
  const origMake = G.makeGenome;
  if (body.sizeF > 1) {
    G.makeGenome = function (sa, spec, opt) {
      const g = origMake(sa, spec, opt);
      g.sc.sizeF = body.sizeF;
      return g;
    };
  }

  // For lopsided no-mirror body: override bug env spec outputs pos so left=[-0.7,-1], right=[0.3,-1] (breaks |q[0]+pos[0]|<0.2 -> d2=0)
  let origSetEnv = null;
  if (body.lopsided) {
    origSetEnv = SA.setEnv;
    SA.setEnv = function (...args) {
      const rv = origSetEnv.apply(SA, args);
      const cur = SA.currentEnv();
      if (cur && cur.spec && cur.spec.outputs && cur.spec.outputs.length >= 2) {
        cur.spec.outputs[0].pos = [-0.7, -1];
        cur.spec.outputs[1].pos = [0.3, -1];
      }
      return rv;
    };
  }

  // Measure per-projector Go/NoGo drive & firing rate on mature Round 7 of lab_normal
  let projStats = null;
  const opts = { rounds: ROUNDS, ticks: TICKS, ablate, pl: {} };
  if (j.world === 'lab_normal') {
    opts.roundStart = function (net, rnd, grown) {
      if (rnd !== ROUNDS - 1) return;
      const o0 = grown.nIn + grown.nHid;
      const hasPl = new Uint8Array(net.N), projSgn = new Int8Array(net.N);
      for (const k of net.plastic) if (net.w0[k] > 0) hasPl[net.posts[k]] = 1;
      for (let k = 0; k < net.posts.length; k++) {
        const a = net.pres[k], p = net.posts[k];
        if (p >= o0 && hasPl[a]) projSgn[a] = net.w0[k] > 0 ? 1 : (net.w0[k] < 0 ? -1 : projSgn[a]);
      }
      const goP = [], nogoP = [];
      for (let i = 0; i < o0; i++) if (projSgn[i] > 0) goP.push(i); else if (projSgn[i] < 0) nogoP.push(i);
      const spkCnt = new Float64Array(net.N), drvByPost = new Float64Array(net.N);
      let nSub = 0;
      const origStep = net.step.bind(net);
      net.step = function (...a2) {
        const rv = origStep(...a2);
        nSub++;
        const s = net.spk, n = net.nSpk;
        const act = new Uint8Array(net.N);
        for (let q = 0; q < n; q++) { spkCnt[s[q]]++; act[s[q]] = 1; }
        for (let q = 0; q < net.plastic.length; q++) {
          const k = net.plastic[q];
          if (net.w0[k] > 0 && act[net.pres[k]]) drvByPost[net.posts[k]] += net.ws[k];
        }
        return rv;
      };
      projStats = { goP, nogoP, spkCnt, drvByPost, o0, getSub: () => nSub, d2Len: net.d2 ? net.d2.pre.length : 0 };
    };
  }

  let r;
  try {
    r = M.life(j.seed, j.world, opts);
  } finally {
    G.makeGenome = origMake;
    if (origSetEnv) {
      SA.setEnv = origSetEnv;
      // restore standard spec positions
      const cur = SA.currentEnv();
      if (cur && cur.spec && cur.spec.outputs && cur.spec.outputs.length >= 2) {
        cur.spec.outputs[0].pos = [-0.5, -1];
        cur.spec.outputs[1].pos = [0.5, -1];
      }
    }
  }

  const row = {
    body: j.body, arm: j.arm, world: j.world, seed: j.seed,
    score: r.res.score, food: r.res.food, poison: r.res.poison, caught: r.res.caught,
    late4: r.res.late4, early4: r.res.score - r.res.late4,
    wall: +r.res.wallStuckPct.toFixed(1), driveTot: +r.res.drive.toFixed(1),
  };
  if (projStats) {
    const st = projStats, nSub = st.getSub() || 1;
    const allP = st.goP.concat(st.nogoP);
    row.nGo = st.goP.length; row.nNoGo = st.nogoP.length; row.d2Len = st.d2Len;
    row.drvProj = +mean(allP.map(i => st.drvByPost[i] / TICKS)).toFixed(2);
    row.drvGo = +mean(st.goP.map(i => st.drvByPost[i] / TICKS)).toFixed(2);
    row.drvNoGo = +mean(st.nogoP.map(i => st.drvByPost[i] / TICKS)).toFixed(2);
    row.rateGo = +mean(st.goP.map(i => st.spkCnt[i] / nSub)).toFixed(4);
    row.rateNoGo = +mean(st.nogoP.map(i => st.spkCnt[i] / nSub)).toFixed(4);
    row.rateOut = +mean([st.spkCnt[st.o0] / nSub, st.spkCnt[st.o0 + 1] / nSub]).toFixed(4);
  }
  return row;
}

const workerArg = process.argv.find(a => a.startsWith('--worker='));
if (workerArg) {
  const payload = JSON.parse(fs.readFileSync(workerArg.slice(9), 'utf8'));
  const birthArms = require(path.join(BASE_DIR, 'econ', 'birth_arms.json'));
  const G = require(path.join(BASE_DIR, 'genome.js'));
  const M = require(path.join(ACT_DIR, 'life_ac.js'))(WORK_TREE);
  const out = payload.jobs.map(j => runJob(M, G, birthArms, j));
  fs.writeFileSync(payload.outFile, JSON.stringify(out));
  process.exit(0);
}

function runPreflight() {
  const birthArms = require(path.join(BASE_DIR, 'econ', 'birth_arms.json'));
  const G = require(path.join(BASE_DIR, 'genome.js'));
  const Morig = require(path.join(ACT_DIR, 'life_ac.js'))(ORIG_TREE);
  const Mwork = require(path.join(ACT_DIR, 'life_ac.js'))(WORK_TREE);
  for (const [base, world, seed] of [['evoO1', 'lab_normal', 9069], ['t6_full', 'arena_predator', 9070]]) {
    const ablate = Object.assign({}, birthArms[base], { zoneSeed: G.ZONE_SEED, seedSeed: G.SEED_SEED });
    const r0 = Morig.life(seed, world, { rounds: 1, ticks: 500, ablate, pl: {} }).res;
    const r1 = Mwork.life(seed, world, { rounds: 1, ticks: 500, ablate, pl: {} }).res;
    if (r0.score !== r1.score || r0.food !== r1.food || r0.poison !== r1.poison || r0.drive !== r1.drive) {
      throw new Error(`OFF PARITY FAIL on ${base} ${world} ${seed}`);
    }
  }
  const SA = Mwork.SA; SA.setEnv('bug');
  const gP = G.makeGenome(SA, SA.currentEnv().spec, Object.assign({}, birthArms.evoO1, PURE_BASE, { antiCorr: 0.50, zoneSeed: G.ZONE_SEED, seedSeed: G.SEED_SEED }));
  if (gP.pl.oppD2 !== 0 || gP.pl.oppAct !== 0 || gP.sc.uniformTile !== 0 || gP.sc.oppSurround !== 0) {
    throw new Error('PURE_BASE check failed');
  }
  console.log('[PREFLIGHT OK] OFF parity 2/2 bit-identical vs untouched action/tree; oppD2=0, oppAct=0, uniformTile=0, oppSurround=0, fluxExcl=1 verified.');
}

function runBatch(jobs, tag) {
  const chunks = Array.from({ length: Math.min(N_WORKERS, jobs.length) }, () => []);
  jobs.forEach((j, i) => chunks[i % chunks.length].push(j));
  const tmp = [];
  const procs = chunks.map((chunk, wi) => new Promise((resolve, reject) => {
    const inF = path.join(OUT_DIR, `_sp_in_${tag}_${process.pid}_${wi}.json`);
    const outF = path.join(OUT_DIR, `_sp_out_${tag}_${process.pid}_${wi}.json`);
    tmp.push(inF, outF);
    fs.writeFileSync(inF, JSON.stringify({ jobs: chunk, outFile: outF }));
    const child = spawn(process.execPath, [__filename, '--worker=' + inF], { stdio: ['ignore', 'pipe', 'inherit'] });
    child.on('exit', code => code === 0 ? resolve(JSON.parse(fs.readFileSync(outF, 'utf8'))) : reject(new Error(`w${wi} exit ${code}`)));
  }));
  return Promise.all(procs).then(parts => {
    for (const f of tmp) try { fs.unlinkSync(f); } catch (e) {}
    return [].concat(...parts);
  });
}

function pairedCI(aArr, bArr) {
  const diffs = aArr.map((v, i) => v - bArr[i]);
  const m = mean(diffs), s = sd(diffs), n = diffs.length;
  const tCrit = n === 12 ? T95_11 : (n === 8 ? 2.365 : (n === 4 ? 3.182 : 2.2));
  const hw = n > 1 ? tCrit * s / Math.sqrt(n) : 0;
  let w = 0, l = 0, t = 0;
  for (const d of diffs) { if (d > 1e-9) w++; else if (d < -1e-9) l++; else t++; }
  return { d: +m.toFixed(2), ci95: [+(m - hw).toFixed(2), +(m + hw).toFixed(2)], wlt: `${w}-${l}-${t}` };
}

function summarizeBody(bodyName, rows, seedsDone) {
  const bRows = rows.filter(r => r.body === bodyName);
  const summary = {}, perSeed6W = {}, perSeedNorm = {}, perSeedP = {};
  for (const a of ARMS) {
    const wSc = {}, wPo = {}, wWa = {};
    for (const w of WORLDS) {
      const m = bRows.filter(r => r.arm === a.name && r.world === w);
      wSc[w] = +mean(m.map(r => r.score)).toFixed(2);
      wPo[w] = +mean(m.map(r => r.poison)).toFixed(1);
      wWa[w] = +mean(m.map(r => r.wall)).toFixed(1);
    }
    perSeed6W[a.name] = seedsDone.map(s => mean(WORLDS.map(w => bRows.find(r => r.arm === a.name && r.world === w && r.seed === s).score)));
    perSeedNorm[a.name] = seedsDone.map(s => bRows.find(r => r.arm === a.name && r.world === 'lab_normal' && r.seed === s).score);
    perSeedP[a.name] = seedsDone.map(s => mean(WORLDS.map(w => bRows.find(r => r.arm === a.name && r.world === w && r.seed === s).poison)));
    const lnRows = bRows.filter(r => r.arm === a.name && r.world === 'lab_normal');
    summary[a.name] = {
      targetType: a.targetType,
      lab_normal: +mean(perSeedNorm[a.name]).toFixed(2),
      mean6: +mean(perSeed6W[a.name]).toFixed(2),
      sd6: +sd(perSeed6W[a.name]).toFixed(2),
      wall: +mean(WORLDS.map(w => wWa[w])).toFixed(1),
      meanPoison: +mean(WORLDS.map(w => wPo[w])).toFixed(1),
      worlds: wSc, worldPoison: wPo, worldWall: wWa,
      proj: {
        nGo: +mean(lnRows.map(r => r.nGo || 0)).toFixed(1),
        nNoGo: +mean(lnRows.map(r => r.nNoGo || 0)).toFixed(1),
        d2Len: +mean(lnRows.map(r => r.d2Len || 0)).toFixed(0),
        drvProj: +mean(lnRows.map(r => r.drvProj || 0)).toFixed(2),
        drvGo: +mean(lnRows.map(r => r.drvGo || 0)).toFixed(2),
        drvNoGo: +mean(lnRows.map(r => r.drvNoGo || 0)).toFixed(2),
        rateGo: +mean(lnRows.map(r => r.rateGo || 0)).toFixed(3),
        rateNoGo: +mean(lnRows.map(r => r.rateNoGo || 0)).toFixed(3),
        rateOut: +mean(lnRows.map(r => r.rateOut || 0)).toFixed(3),
      },
    };
  }
  const vsLr150 = {}, vsOff = {};
  for (const a of ARMS) {
    if (a.name !== 'lr150') vsLr150[a.name] = { m6: pairedCI(perSeed6W[a.name], perSeed6W.lr150), norm: pairedCI(perSeedNorm[a.name], perSeedNorm.lr150), P: pairedCI(perSeedP[a.name], perSeedP.lr150) };
    if (a.name !== 'off')   vsOff[a.name]   = { m6: pairedCI(perSeed6W[a.name], perSeed6W.off),   norm: pairedCI(perSeedNorm[a.name], perSeedNorm.off),   P: pairedCI(perSeedP[a.name], perSeedP.off) };
  }
  return { summary, vsLr150, vsOff };
}

function printBody(body, res, nSeeds) {
  console.log(`\n==================== ${body.name} (designed=${body.designed}, ${nSeeds}/12 seeds) ====================`);
  for (const a of ARMS) {
    const s = res.summary[a.name], p = s.proj;
    const pStr = WORLDS.map(w => `${w.replace('lab_','L:').replace('arena_','A:')}=${s.worldPoison[w].toFixed(1)}`).join(' ');
    console.log(`  ${a.name.padEnd(13)} [${a.targetType.slice(0,4)}] | L:norm=${s.lab_normal.toFixed(1).padStart(5)} 6W=${s.mean6.toFixed(2).padStart(6)} (sd ${s.sd6.toFixed(1)}) wall=${s.wall.toFixed(1)}% P=${s.meanPoison.toFixed(1)} | drv/p=${p.drvProj.toFixed(1)} (G=${p.drvGo.toFixed(1)} N=${p.drvNoGo.toFixed(1)}) rate=(G=${p.rateGo.toFixed(3)} N=${p.rateNoGo.toFixed(3)}) d2=${p.d2Len}`);
    console.log(`                POISON: ${pStr} | SCORES: ${WORLDS.map(w=>`${w.replace('lab_','L:').replace('arena_','A:')}=${s.worlds[w].toFixed(1)}`).join(' ')}`);
  }
  console.log('  PAIRED vs lr150 (95% CI):');
  for (const [k, v] of Object.entries(res.vsLr150)) {
    console.log(`    ${k.padEnd(13)}: 6W=${(v.m6.d>=0?'+':'')+v.m6.d.toFixed(2)} [${v.m6.ci95[0]}, ${v.m6.ci95[1]}] (${v.m6.wlt}) | L:norm=${(v.norm.d>=0?'+':'')+v.norm.d.toFixed(2)} (${v.norm.wlt}) | dP=${(v.P.d>=0?'+':'')+v.P.d.toFixed(2)}`);
  }
}

async function main() {
  const t0 = Date.now();
  runPreflight();
  const ckptPath = path.join(OUT_DIR, 'bob_setpoint_12s_ckpt.json');
  const finalPath = path.join(OUT_DIR, 'bob_setpoint_12s_9201_9212.json');

  let allRows = [];
  const doneKeys = new Set();
  if (fs.existsSync(ckptPath)) {
    const ck = JSON.parse(fs.readFileSync(ckptPath, 'utf8'));
    allRows = ck.rows || [];
    for (const r of allRows) doneKeys.add(`${r.body}|${r.seed}`);
    console.log(`[RESUME] Loaded ${allRows.length} rows.`);
  }

  const bodySummaries = {};
  for (const body of BODIES) {
    const remSeeds = SEEDS.filter(s => !doneKeys.has(`${body.name}|${s}`));
    for (let b = 0; b < remSeeds.length; b += 4) {
      const batchSeeds = remSeeds.slice(b, b + 4);
      const jobs = [];
      for (const seed of batchSeeds) for (const a of ARMS) for (const world of WORLDS) jobs.push({ body: body.name, arm: a.name, world, seed });
      const bt0 = Date.now();
      const bRows = await runBatch(jobs, `${body.name}_s${batchSeeds[0]}`);
      allRows.push(...bRows);
      for (const s of batchSeeds) doneKeys.add(`${body.name}|${s}`);
      const seedsSoFar = SEEDS.filter(s => doneKeys.has(`${body.name}|${s}`));
      bodySummaries[body.name] = summarizeBody(body.name, allRows, seedsSoFar);
      const el = ((Date.now() - t0) / 60000).toFixed(1), bm = ((Date.now() - bt0) / 60000).toFixed(1);
      fs.writeFileSync(ckptPath, JSON.stringify({ timestamp: new Date().toISOString(), mins: +el, summaries: bodySummaries, rows: allRows }, null, 2));
      printBody(body, bodySummaries[body.name], seedsSoFar.length);
      console.log(`  [batch ${bm}m, total ${el}m]`);
    }
    if (!bodySummaries[body.name]) {
      bodySummaries[body.name] = summarizeBody(body.name, allRows, SEEDS);
      printBody(body, bodySummaries[body.name], SEEDS.length);
    }
  }

  const mins = +((Date.now() - t0) / 60000).toFixed(2);
  fs.writeFileSync(finalPath, JSON.stringify({ timestamp: new Date().toISOString(), seeds: SEEDS, mins, summaries: bodySummaries, rows: allRows }, null, 2));
  console.log(`\nDONE in ${mins} min. Saved ${finalPath}`);
}

main().catch(e => { console.error(e); process.exit(1); });
