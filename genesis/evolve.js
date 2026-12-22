'use strict';

/**
 * Parallel evolutionary driver for ComputeLab genesis/ (v22).
 * Uses Node worker_threads to run elitist (mu/mu_w, lambda) sparse+isotropic ES
 * with rotating CRN training batches + periodic 8-seed training validation
 * across all 4 training worlds at 1x (64) & 4x (256).
 *
 * Fitness = mean_world_norm + 0.35 * min(0, worst_world_norm) + 0.20 * worst_world_norm
 *         + 0.25 * clamp(mean_4x_norm - max(0, mean_1x_norm), -0.5, 0.5) - health_penalty
 */

const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { createRng, hashSeed } = require('./rng');
const { GENOME_KEYS, defaultGenome, clampGenome, randomGenome, genomeToVector, vectorToGenome } = require('./genome');
const { Tissue } = require('./tissue');
const { createTrainingWorlds } = require('./worlds');
const { runAutopsy } = require('./autopsy');

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function evalEpisode(world, genome, nNeurons, seed) {
  const { sensors: initS } = world.reset(seed);
  const brain = new Tissue({
    nNeurons,
    nSensors: world.nSensors,
    nMotors: world.nMotors,
    genome,
    seed: hashSeed('ep', world.name, nNeurons, seed)
  });

  let sensors = initS;
  let valence = 0;
  let score = 0;
  let stuckSum = 0;

  for (let t = 0; t < world.maxSteps; t++) {
    const motors = brain.step(sensors, valence);
    const res = world.step(motors);
    sensors = res.sensors;
    valence = res.valence;
    score += res.scoreDelta;
    stuckSum += res.wallStuck;
  }

  return {
    score,
    wallStuck: stuckSum / Math.max(1, world.maxSteps),
    metrics: brain.metrics()
  };
}

function evaluateCandidate(genome, baselines, evalSeeds, scalesOpt) {
  const worlds = createTrainingWorlds();
  const scales = scalesOpt || [64, 256];

  const perWorld = {};
  let sum1xNorm = 0;
  let sum4xNorm = 0;
  let worstWorldNorm = Infinity;
  let sumWorldNorm = 0;

  const aggMetrics = {};
  for (const sc of scales) {
    aggMetrics[sc] = { meanRate: 0, stdRate: 0, nanCount: 0, meanWireLen: 0, clustering: 0, activeEdges: 0, inhRelayPaths: 0, count: 0 };
  }

  for (let wi = 0; wi < worlds.length; wi++) {
    const w = worlds[wi];
    const base = baselines[w.name];
    const denom = Math.max(1e-4, base.oracle - base.random);
    const scaleRaw = {};
    const scaleNorm = {};

    for (let si = 0; si < scales.length; si++) {
      const nN = scales[si];
      let rawSum = 0;
      for (let ki = 0; ki < evalSeeds.length; ki++) {
        const res = evalEpisode(w, genome, nN, evalSeeds[ki]);
        rawSum += res.score;
        const am = aggMetrics[nN];
        am.meanRate += res.metrics.meanRate;
        am.stdRate += res.metrics.stdRate;
        am.nanCount += res.metrics.nanCount;
        am.meanWireLen += res.metrics.meanWireLen;
        am.clustering += res.metrics.clustering;
        am.activeEdges += res.metrics.activeEdges;
        am.inhRelayPaths += res.metrics.inhRelayPaths;
        am.count++;
      }
      const rawMean = rawSum / evalSeeds.length;
      const norm = clamp((rawMean - base.random) / denom, -1.0, 1.5);
      scaleRaw[nN] = rawMean;
      scaleNorm[nN] = norm;
    }

    const normMean = scales.reduce((acc, sc) => acc + scaleNorm[sc], 0) / scales.length;
    perWorld[w.name] = {
      raw1x: scaleRaw[64],
      raw4x: scaleRaw[256],
      norm1x: scaleNorm[64],
      norm4x: scaleNorm[256],
      norm8x: scaleNorm[512] !== undefined ? scaleNorm[512] : scaleNorm[256],
      normMean
    };

    sum1xNorm += scaleNorm[64];
    sum4xNorm += scaleNorm[256];
    sumWorldNorm += normMean;
    if (normMean < worstWorldNorm) worstWorldNorm = normMean;
  }

  const finalizeM = (am) => {
    const c = Math.max(1, am.count);
    return {
      meanRate: am.meanRate / c,
      stdRate: am.stdRate / c,
      nanCount: am.nanCount,
      meanWireLen: am.meanWireLen / c,
      clustering: am.clustering / c,
      activeEdges: am.activeEdges / c,
      inhRelayPaths: am.inhRelayPaths / c
    };
  };

  const metricsByScale = {};
  let totalNan = 0;
  let minR = Infinity;
  let maxR = -Infinity;
  let badRate = false;
  for (const sc of scales) {
    const ms = finalizeM(aggMetrics[sc]);
    metricsByScale[sc] = ms;
    totalNan += ms.nanCount;
    if (ms.meanRate < minR) minR = ms.meanRate;
    if (ms.meanRate > maxR) maxR = ms.meanRate;
    if (ms.meanRate < 0.015 || ms.meanRate > 0.50) badRate = true;
  }
  const metrics1x = metricsByScale[64] || metricsByScale[scales[0]];
  const metrics4x = metricsByScale[256] || metricsByScale[scales[scales.length - 1]];
  const mean1xNorm = sum1xNorm / worlds.length;
  const mean4xNorm = sum4xNorm / worlds.length;
  const meanWorldNorm = sumWorldNorm / worlds.length;

  let healthPenalty = 0;
  if (totalNan > 0) {
    healthPenalty += 10.0;
  }
  const rateRatio = minR > 1e-5 ? maxR / minR : 10.0;
  if (rateRatio > 1.25) {
    healthPenalty += 0.50 * (rateRatio - 1.25);
  }
  if (badRate) healthPenalty += 0.5;

  const floorTerm = 0.35 * Math.min(0, worstWorldNorm) + 0.20 * worstWorldNorm;
  let scaleBonus;
  if (scales.includes(512)) {
    let sum8xNorm = 0;
    for (const wName of Object.keys(perWorld)) sum8xNorm += perWorld[wName].norm8x;
    const mean8xNorm = sum8xNorm / worlds.length;
    scaleBonus = 0.15 * clamp(mean4xNorm - Math.max(0, mean1xNorm), -0.5, 0.5)
               + 0.15 * clamp(mean8xNorm - Math.max(0, mean1xNorm), -0.5, 0.5);
  } else {
    scaleBonus = 0.25 * clamp(mean4xNorm - Math.max(0, mean1xNorm), -0.5, 0.5);
  }
  const fitness = meanWorldNorm + floorTerm + scaleBonus - healthPenalty;

  return {
    fitness,
    worstWorldNorm,
    meanWorldNorm,
    mean1xNorm,
    mean4xNorm,
    scaleBonus,
    healthPenalty,
    perWorld,
    metrics1x,
    metrics4x,
    genome
  };
}

if (!isMainThread) {
  const { baselines, evalSeeds } = workerData;
  parentPort.on('message', (msg) => {
    const seedsToUse = msg.evalSeeds || evalSeeds;
    const baseToUse = msg.baselines || baselines;
    const result = evaluateCandidate(msg.genome, baseToUse, seedsToUse, msg.scales);
    parentPort.postMessage({ id: msg.id, result });
  });
} else {
  function parseArgs(argv) {
    const opts = {
      gens: 10,
      pop: 16,
      workers: 4,
      seed: 42,
      seeds: 4,
      init: null,
      out: path.join(__dirname, 'runs', 'latest')
    };
    for (let i = 2; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--gens' && argv[i + 1]) opts.gens = parseInt(argv[++i], 10);
      else if (a === '--pop' && argv[i + 1]) opts.pop = parseInt(argv[++i], 10);
      else if (a === '--workers' && argv[i + 1]) opts.workers = parseInt(argv[++i], 10);
      else if (a === '--seed' && argv[i + 1]) opts.seed = parseInt(argv[++i], 10);
      else if (a === '--seeds' && argv[i + 1]) opts.seeds = parseInt(argv[++i], 10);
      else if (a === '--init' && argv[i + 1]) opts.init = path.resolve(argv[++i]);
      else if (a === '--out' && argv[i + 1]) opts.out = path.resolve(argv[++i]);
    }
    return opts;
  }

  function computeBaselines(evalSeeds) {
    const worlds = createTrainingWorlds();
    const out = {};
    for (let wi = 0; wi < worlds.length; wi++) {
      const w = worlds[wi];
      let rSum = 0;
      let oSum = 0;
      for (let ki = 0; ki < evalSeeds.length; ki++) {
        const s = evalSeeds[ki];
        const rng = createRng(hashSeed('base_rand', w.name, s));
        w.reset(s);
        for (let t = 0; t < w.maxSteps; t++) {
          const m = new Array(w.nMotors);
          for (let j = 0; j < w.nMotors; j++) m[j] = rng.next();
          rSum += w.step(m).scoreDelta;
        }
        w.reset(s);
        for (let t = 0; t < w.maxSteps; t++) {
          const m = w.oracleAction(w.getState());
          oSum += w.step(m).scoreDelta;
        }
      }
      out[w.name] = {
        random: rSum / evalSeeds.length,
        oracle: oSum / evalSeeds.length
      };
    }
    return out;
  }

  function createPool(nWorkers, baselines, evalSeeds) {
    const workers = [];
    for (let i = 0; i < nWorkers; i++) {
      workers.push(new Worker(__filename, { workerData: { baselines, evalSeeds } }));
    }

    // Properly forward per-batch evalSeeds & baselines to workers!
    function evalBatch(genomes, batchSeeds, batchBaselines, batchScales) {
      return new Promise((resolve, reject) => {
        const results = new Array(genomes.length);
        let nextIdx = 0;
        let done = 0;
        let failed = false;

        function dispatch(worker) {
          if (failed || nextIdx >= genomes.length) return;
          const id = nextIdx++;
          worker.postMessage({
            id,
            genome: genomes[id],
            evalSeeds: batchSeeds || evalSeeds,
            baselines: batchBaselines || baselines,
            scales: batchScales || null
          });
        }

        const handlers = workers.map((w) => {
          const onMsg = (msg) => {
            results[msg.id] = msg.result;
            done++;
            if (done === genomes.length) {
              cleanup();
              resolve(results);
            } else {
              dispatch(w);
            }
          };
          const onErr = (err) => {
            if (!failed) {
              failed = true;
              cleanup();
              reject(err);
            }
          };
          w.on('message', onMsg);
          w.on('error', onErr);
          return { w, onMsg, onErr };
        });

        function cleanup() {
          for (let i = 0; i < handlers.length; i++) {
            handlers[i].w.off('message', handlers[i].onMsg);
            handlers[i].w.off('error', handlers[i].onErr);
          }
        }

        for (let i = 0; i < workers.length; i++) dispatch(workers[i]);
      });
    }

    async function close() {
      await Promise.all(workers.map(w => w.terminate()));
    }

    return { evalBatch, close };
  }

  function mutateSparse(baseVec, sigma, dim, rng, minK, maxK) {
    const vec = Float64Array.from(baseVec);
    const k = minK + Math.floor(rng.next() * (maxK - minK + 1));
    for (let m = 0; m < k; m++) {
      const d = Math.floor(rng.next() * dim);
      vec[d] = clamp(vec[d] + sigma * rng.randn(), 0, 1);
    }
    return vec;
  }

  function mutateIso(baseVec, sigma, dim, rng) {
    const vec = new Float64Array(dim);
    for (let d = 0; d < dim; d++) {
      vec[d] = clamp(baseVec[d] + sigma * rng.randn(), 0, 1);
    }
    return vec;
  }

  async function main() {
    const opts = parseArgs(process.argv);
    fs.mkdirSync(opts.out, { recursive: true });

    const rng = createRng(opts.seed);
    const poolSize = Math.max(opts.seeds, 16);
    const seedPool = [];
    for (let i = 0; i < poolSize; i++) seedPool.push(1001 + i);

    // 16-seed DISJOINT 5-scale validation set (1021..1036: 320 episodes, disjoint from training pool 1001..1016 & unseen eval5/eval15)
    const valSeeds = [];
    for (let i = 0; i < 16; i++) valSeeds.push(1021 + i);
    const valScales = [32, 64, 128, 256, 512];
    const valBaselines = computeBaselines(valSeeds);

    // Rotating CRN batches of size opts.seeds across the 16-seed training pool
    const genSeedSets = [];
    const genBaselines = [];
    for (let off = 0; off < poolSize; off += 2) {
      const sSet = [];
      for (let k = 0; k < opts.seeds; k++) sSet.push(seedPool[(off + k) % poolSize]);
      genSeedSets.push(sSet);
      genBaselines.push(computeBaselines(sSet));
    }

    const nWorkers = Math.max(1, Math.min(opts.workers, opts.pop));
    const pool = createPool(nWorkers, valBaselines, valSeeds);

    const dim = GENOME_KEYS.length;
    const mu = Math.max(4, Math.floor(opts.pop / 4));
    const sigmaFloor = 0.025;
    const sigmaCeil = 0.075;

    let initGenome = defaultGenome();
    if (opts.init) {
      const raw = JSON.parse(fs.readFileSync(opts.init, 'utf8'));
      initGenome = clampGenome(raw.best ? raw.best.genome : raw);
    }
    
    function toTrustGenome(vec) {
      const g = vectorToGenome(vec);
      if (!opts.init) return g;
      const out = {};
      for (const k of GENOME_KEYS) {
        const baseV = initGenome[k];
        const lo = baseV * 0.65;
        const hi = baseV * 1.50;
        out[k] = clamp(g[k], lo, hi);
      }
      return clampGenome(out);
    }
    function toTrustVec(vec) {
      return opts.init ? genomeToVector(toTrustGenome(vec)) : vec;
    }

    let meanVec = genomeToVector(initGenome);
    let bestVec = Float64Array.from(meanVec);
    let sigma = opts.init ? 0.040 : 0.14;

    const history = [];
    const t0 = Date.now();

    let bestValidated = null;
    let recentWinners = [];
    let stallGens = 0;

    try {
      // Evaluate initial genome on 8-seed disjoint 4-scale [0.5x..4x] validation set as baseline anchor
      const initVal = (await pool.evalBatch([initGenome], valSeeds, valBaselines, valScales))[0];
      bestValidated = initVal;
      bestVec = genomeToVector(initVal.genome);
      console.log(
        'Init 16-seed 5-scale val | fit=' + bestValidated.fitness.toFixed(4) +
        ' | worstW=' + bestValidated.worstWorldNorm.toFixed(3) +
        ' | 1x=' + bestValidated.mean1xNorm.toFixed(3) +
        ' | 4x=' + bestValidated.mean4xNorm.toFixed(3)
      );

      for (let gen = 1; gen <= opts.gens; gen++) {
        const gStart = Date.now();
        const popGenomes = [];
        const popVecs = [];

        // Slot 0: current weighted ES mean; Slot 1: current 8-seed validated incumbent (same-batch fair comparison!)
        popVecs.push(Float64Array.from(meanVec));
        popGenomes.push(toTrustGenome(meanVec));
        popVecs.push(Float64Array.from(bestVec));
        popGenomes.push(toTrustGenome(bestVec));

        if (gen === 1 && !opts.init) {
          for (let i = 2; i < opts.pop; i++) {
            const vec = i < Math.ceil(opts.pop * 0.5)
              ? mutateIso(meanVec, sigma, dim, rng)
              : genomeToVector(randomGenome(rng));
            popVecs.push(vec);
            popGenomes.push(toTrustGenome(vec));
          }
        } else {
          const rem = opts.pop - 2;
          const nSparseMean = Math.round(rem * 0.45);
          const nIsoMean    = Math.round(rem * 0.30);
          const nSparseBest = Math.round(rem * 0.15);
          const nExplore    = Math.max(0, rem - nSparseMean - nIsoMean - nSparseBest);

          for (let i = 0; i < nSparseMean; i++) {
            const vec = mutateSparse(meanVec, sigma, dim, rng, 3, 6);
            popVecs.push(vec);
            popGenomes.push(toTrustGenome(vec));
          }
          for (let i = 0; i < nIsoMean; i++) {
            const vec = mutateIso(meanVec, 0.50 * sigma, dim, rng);
            popVecs.push(vec);
            popGenomes.push(toTrustGenome(vec));
          }
          for (let i = 0; i < nSparseBest; i++) {
            const vec = mutateSparse(bestVec, 0.75 * sigma, dim, rng, 2, 5);
            popVecs.push(vec);
            popGenomes.push(toTrustGenome(vec));
          }
          for (let i = 0; i < nExplore; i++) {
            const vec = (stallGens >= 6 && i === 0)
              ? mutateSparse(bestVec, Math.min(0.11, sigma * 1.5), dim, rng, 3, 6)
              : mutateIso(meanVec, Math.min(0.10, sigma * 1.25), dim, rng);
            popVecs.push(vec);
            popGenomes.push(toTrustGenome(vec));
          }
        }

        const gSlot = (gen - 1) % genSeedSets.length;
        const evals = await pool.evalBatch(popGenomes, genSeedSets[gSlot], genBaselines[gSlot]);
        const incumbentBatchFit = evals[1].fitness;

        const ranked = evals.map((ev, idx) => ({ ev, vec: popVecs[idx], idx }))
          .sort((a, b) => b.ev.fitness - a.ev.fitness);

        const genBest = ranked[0].ev;
        const beatIncumbent = genBest.fitness > incumbentBatchFit + 1e-4;
        if (beatIncumbent) {
          recentWinners.push(genBest.genome);
          stallGens = 0;
        } else {
          stallGens++;
        }

        // (mu/mu_w, lambda) log-weighted recombination of top-mu (naturally includes meanVec/bestVec when they win)
        const topK = Math.min(mu, ranked.length);
        const newMean = new Float64Array(dim);
        let wSum = 0;
        for (let i = 0; i < topK; i++) {
          const w = Math.log(topK + 0.5) - Math.log(i + 1);
          wSum += w;
          for (let d = 0; d < dim; d++) newMean[d] += w * ranked[i].vec[d];
        }
        for (let d = 0; d < dim; d++) {
          meanVec[d] = clamp(0.65 * (newMean[d] / wSum) + 0.35 * meanVec[d], 0, 1);
        }
        meanVec = toTrustVec(meanVec);

        // Adaptive step size: refine smoothly when improving, gently re-anchor to bestVec if stalled
        if (beatIncumbent) {
          sigma = clamp(sigma * 1.04, sigmaFloor, sigmaCeil);
        } else if (stallGens >= 8) {
          for (let d = 0; d < dim; d++) {
            meanVec[d] = clamp(0.5 * meanVec[d] + 0.5 * bestVec[d], 0, 1);
          }
          sigma = 0.055;
          stallGens = 0;
        } else {
          sigma = clamp(sigma * 0.94, sigmaFloor, sigmaCeil);
        }

        // Periodic 8-seed training validation every 10 gens (and final gen) to lock real generalizing gains
        let valNote = '';
        if (gen % 10 === 0 || gen === opts.gens) {
          const cands = [toTrustGenome(meanVec), genBest.genome];
          for (const g of recentWinners.slice(-4)) cands.push(g);
          recentWinners = [];
          const valRes = await pool.evalBatch(cands, valSeeds, valBaselines, valScales);
          valRes.sort((a, b) => b.fitness - a.fitness);
          if (valRes[0].fitness > bestValidated.fitness + 0.012) {
            bestValidated = valRes[0];
            bestVec = genomeToVector(bestValidated.genome);
            valNote = ' [VAL UP -> ' + bestValidated.fitness.toFixed(4) + ']';
          } else {
            valNote = ' [val=' + valRes[0].fitness.toFixed(4) + ']';
          }
        }

        const genMs = Date.now() - gStart;
        const meanFit = evals.reduce((acc, e) => acc + e.fitness, 0) / evals.length;

        const rec = {
          gen,
          bestFit: bestValidated.fitness,
          genBestFit: genBest.fitness,
          meanFit,
          worstWorldNorm: bestValidated.worstWorldNorm,
          mean1xNorm: bestValidated.mean1xNorm,
          mean4xNorm: bestValidated.mean4xNorm,
          sigma,
          stallGens,
          ms: genMs
        };
        history.push(rec);

        console.log(
          'Gen ' + String(gen).padStart(3) + '/' + opts.gens +
          ' | valBest=' + bestValidated.fitness.toFixed(4) +
          ' | genBest=' + genBest.fitness.toFixed(4) +
          ' | inc=' + incumbentBatchFit.toFixed(4) +
          ' | mean=' + meanFit.toFixed(4) +
          ' | worstW=' + bestValidated.worstWorldNorm.toFixed(3) +
          ' | 1x=' + bestValidated.mean1xNorm.toFixed(3) +
          ' | 4x=' + bestValidated.mean4xNorm.toFixed(3) +
          ' | sig=' + sigma.toFixed(3) +
          valNote +
          ' | ' + genMs + 'ms'
        );
      }
    } finally {
      await pool.close();
    }

    const totalMs = Date.now() - t0;
    const bestEver = bestValidated;
    const report = {
      meta: {
        gens: opts.gens,
        pop: opts.pop,
        workers: nWorkers,
        seed: opts.seed,
        evalSeeds: valSeeds,
        init: opts.init,
        totalMs,
        timestamp: new Date().toISOString()
      },
      baselines: valBaselines,
      best: bestEver,
      history
    };

    const bestPath = path.join(opts.out, 'best_genome.json');
    fs.writeFileSync(bestPath, JSON.stringify(report, null, 2) + '\n', 'utf8');

    const autopsy = runAutopsy(report);
    const autopsyPath = path.join(opts.out, 'autopsy.json');
    fs.writeFileSync(autopsyPath, JSON.stringify(autopsy, null, 2) + '\n', 'utf8');

    const mdLines = [
      '# Genesis Evolution Progress',
      '',
      '- **Generations:** ' + opts.gens + ' | **Pop:** ' + opts.pop + ' | **Workers:** ' + nWorkers + ' | **Total Time:** ' + totalMs + ' ms',
      '- **Best Fitness (8-seed val):** ' + bestEver.fitness.toFixed(4) + ' (worst_world=' + bestEver.worstWorldNorm.toFixed(3) + ', 1x=' + bestEver.mean1xNorm.toFixed(3) + ', 4x=' + bestEver.mean4xNorm.toFixed(3) + ')',
      '- **Autopsy:** ' + autopsy.summary,
      '',
      '## Per-World Breakdown (Best Genome)',
      '',
      '| World | 1x Raw | 4x Raw | 1x Norm | 4x Norm | Mean Norm |',
      '|---|---:|---:|---:|---:|---:|'
    ];
    for (const wName of Object.keys(bestEver.perWorld)) {
      const pw = bestEver.perWorld[wName];
      mdLines.push(
        '| ' + wName + ' | ' + pw.raw1x.toFixed(2) + ' | ' + pw.raw4x.toFixed(2) +
        ' | ' + pw.norm1x.toFixed(3) + ' | ' + pw.norm4x.toFixed(3) + ' | ' + pw.normMean.toFixed(3) + ' |'
      );
    }
    mdLines.push('', '## Generation History', '', '| Gen | Val Best | Gen Best | Mean Fit | Worst World | 1x Norm | 4x Norm | ms |', '|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const h of history) {
      mdLines.push(
        '| ' + h.gen + ' | ' + h.bestFit.toFixed(4) + ' | ' + h.genBestFit.toFixed(4) +
        ' | ' + h.meanFit.toFixed(4) + ' | ' + h.worstWorldNorm.toFixed(3) +
        ' | ' + h.mean1xNorm.toFixed(3) + ' | ' + h.mean4xNorm.toFixed(3) + ' | ' + h.ms + ' |'
      );
    }
    fs.writeFileSync(path.join(opts.out, 'progress.md'), mdLines.join('\n') + '\n', 'utf8');
  }

  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
