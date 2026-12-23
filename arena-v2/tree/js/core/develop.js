'use strict';
/* ---------------- 2c. Cellular development (grown by local signalling) ----------------
 * A brain is GROWN in a 2D sheet of tissue (CG x CG grid; x: left -1 .. right +1,
 * y: back -1 .. front +1) by cells that all share ONE genome (like DNA). No backprop,
 * no global blueprint: every decision is local.
 *  1. MORPHOGENS (7 chemicals). Fixed sources: 0 midline, 1 anterior (front edge),
 *     2 sensor cue (emitted by the environment's cue sensors), 3 motor cue (emitted by
 *     the output cells), 6 central zone (a stripe between sensors and outputs).
 *     4 and 5 are emitted by cells themselves (amount = gene expression) and diffuse/decay
 *     on the grid. Decay lengths are genes.
 *  2. GENE REGULATORY NETWORK: each cell has an expression state s (CH_H genes).
 *     Every step: s = tanh(Wg * [local chemicals, s, developmental time, 1]);
 *     outputs o = sigmoid(R * [s, 1]) decide: divide, die, migrate, emit chem 4/5,
 *     become a neuron (and grow an axon), inhibitory?, threshold, plastic?, branching,
 *     an 8-number ADDRESS TAG T ("who I am"), an 8-number SEEK TAG S ("whom my axon
 *     looks for") and 6 guidance weights (attraction(+)/repulsion(-) per chemical).
 *  3. AXON GUIDANCE: growth cones climb the chemical mix their cell chose. Midline rule:
 *     after crossing the midline an axon's midline attraction turns into repulsion
 *     (like netrin/robo in real embryos). A synapse forms when the cone touches a neuron
 *     whose tag matches: strength = scale * dot(S_pre, T_post). Sensors and outputs are
 *     fixed cells placed from the environment's IO SPEC (io.js): every sensor channel has
 *     a tag (0..8) and its axon grows straight back into the tissue; outputs carry the
 *     seek tags 4 or 5. (Bug arena: wall/green/red eyes 0/1/2, bump 3, tonic 6, gyro 8,
 *     wheels 4, speed 5.)
 *  4. NEUROTROPHIC COMPETITION: outputs release a fixed amount of trophic factor, shared
 *     among their inputs by synaptic weight and passed back up the chain; neurons that
 *     receive too little die (no useful output = no survival).
 *  5. ACTIVITY-DEPENDENT REFINEMENT: a juvenile phase of spontaneous waves across the
 *     sensors (spec.juvenile); synapses whose pre and post fire together are strengthened, rarely
 *     co-active ones are pruned (Hebbian).
 *  6. HOMEOSTASIS: during the same phase each neuron nudges its threshold and scales its
 *     incoming synapses toward a target firing rate.
 * The result is an ordinary network (neurons + edges), so everything else (environments,
 * reward-modulated learning, export) works unchanged. Growth is deterministic for a
 * genome + noise seed; params.cellTrophic / cellRefine / cellHomeo switch 4-6 off.
 */
const CG = 24, CH_NCHEM = 7, CH_H = 10, CH_NIN = CH_NCHEM + CH_H + 2, CH_STEPS = 40;
const Y_CENTRAL = -0.65;   // the 'central zone' morphogen comes from a stripe between the sensory zone and the motors
// outputs 32-34 were added in v5: COLL = number of local axon collaterals (0-4), CLEN = their length
// (short = local, long = reaching nearby populations), G6 = guidance weight for the central-zone chemical.
// outputs 35-37 (v6): T8 / S8 = address / seek for the 'gyro' tag (turning sensors), LEAK = slow membrane
// (leak per substep from params.leak up to 0.998 when the output is above 0.1: natural memory cells).
// RECV > 0.5 (v9): the cell is RECEPTIVE to plastic input (only used when cell parameter plastRecv is on):
//   synapses from PLAST cells onto RECV cells are the plastic ones (all other synapses are fixed), and they
//   ignore topographic matching (a broad, learnable projection, like parallel fibres onto Purkinje cells).
const CO = { DIV: 0, DIE: 1, MIG: 2, EM4: 3, EM5: 4, INH: 5, THR: 6, PLAST: 7, AXON: 8, BRANCH: 9, T: 10, S: 18, G: 26, COLL: 32, CLEN: 33, G6: 34, T8: 35, S8: 36, LEAK: 37, PROJ: 38, XSYN: 39, TOPO: 40, BIF: 41, RECV: 42, BIF4: 43, CLAW: 44, MIX: 45 };
// PROJ > 0.5: the main axon is a pure PROJECTION axon (synapses only on motors); local wiring is left to the collaterals.
// XSYN > 0.5 (v7): COMMISSURAL axon: it makes no synapses before it has crossed the midline (like robo3 in
// real embryos), so crossed inhibition reaches the other side instead of being used up locally.
// (v10: on an axon with a delayed split (bifAt), XSYN means: no synapses before the split.)
// TOPO > 0.5 (v8): TOPOGRAPHIC matching. The cell carries a positional label (its x position when it became a
//   neuron; a sensor / output carries its spec 'topo' value, default its x). Synapses between two labelled
//   partners (TOPO cell -> TOPO cell or output; sensor -> TOPO cell) are scaled by exp(-((label_pre - label_post) / topoW)^2): like ephrin/Eph
//   gradient matching in retinotopic maps. Channel i -> cells under it -> output i, for any number of channels.
// BIF > 0.5 (v8): BIFURCATING axon (like cerebellar parallel fibres): the main axon splits into two branches
//   that run in opposite directions along x, so one cell reaches a whole band of tissue (e.g. shared inhibition).
// BIF4 > 0.5 (v10): a delayed-split bifurcating axon (cell parameter bifAt) that is attracted to signal A
//   (guidance G4 > 0) splits where signal A >= bifAt instead of signal B (two different target layers).
// CLAW > 0.5 (v10): CLAW DENDRITES (cerebellar granule cell): of all parallel-fibre synapses the cell received,
//   it keeps only those of ONE source column (one presynaptic topographic label, chosen at random after
//   growth, like a claw that ends up with one mossy-fibre rosette); fibre synapses onto it ignore topography.
//   With its own column's direct input this makes a sparse MIXED-SELECTIVITY (conjunctive) cell.
// MIX > 0.5 (v14): MIXING cell (Kenyon / second-layer granule cell): after growth it keeps the excitatory hidden inputs
//   of only mixK randomly chosen presynaptic cells (cell parameter; 0 = keep all), with a fast membrane (mixLeak) and
//   a fixed input budget (mixNorm), so with a high threshold it fires only for a specific combination of its inputs.
//   The network can give mixing cells feedforward (APL / Golgi-like) inhibition: plasticity gene mixInh.
const tagOut = tag => tag < 8 ? CO.T + tag : CO.T8;
const cellLeak = o => o[CO.LEAK] > 0.1 ? params.leak + (0.998 - params.leak) * (o[CO.LEAK] - 0.1) / 0.9 : 0;
const guideW = (o, k) => 2 * o[k < 6 ? CO.G + k : CO.G6] - 1;
const CH_NO = 46, CHEM_NAMES = ['midline', 'anterior', 'sensor cue', 'motor cue', 'cell signal A', 'cell signal B', 'central zone'];
const CELL_SC = { wIn: [16, 0, 30], wHid: [10, 0, 30], theta: [0.3, 0.05, 2], pDiv: [0.35, 0, 1], maxCells: [120, 4, 400],
  eyeReach: [1.6, 0.2, 2], rIn: [0.2, 0.05, 0.5], rSyn: [0.14, 0.05, 0.4], axonStart: [0.3, 0, 0.9], axonLen: [40, 2, 80],
  trophMin: [0.005, 0, 0.5], trophHid: [0, 0, 1], hebb: [0.2, 0, 1], pruneFrac: [0.1, 0, 0.8], homeoTarget: [0.05, 0.005, 0.3], homeoRate: [1, 0, 5],
  // v8 growth-reliability genes (0 / below 1 = off, so older genomes grow exactly as before):
  //  normE / normI: SYNAPTIC SCALING of total input. Every neuron (hidden and output) scales its excitatory
  //    (inhibitory) inputs from hidden neurons so that they sum to normE (normI) mV, like a fixed dendritic
  //    resource. Then a neuron's drive no longer depends on how many axons happened to find it.
  //  satisfy: GROWTH UNTIL SATISFIED. An axon or collateral that has made no synapse when it reaches its
  //    length keeps growing, up to 'satisfy' x its normal length.
  normE: [0, 0, 80], normI: [0, 0, 160], satisfy: [0, 0, 4],
  topoW: [0, 0, 1],          // width of topographic matching (gene TOPO); 0 = off
  topoSnap: [0, 0, 1],       // > 0.5: INPUT-INSTRUCTED identity: a TOPO cell takes the label of the nearest labelled input
                             //   channel (like a barrel taking the identity of its thalamic input), so columns are discrete
  branchMax: [4, 1, 40],     // synapses per axon branch = 1 + BRANCH x branchMax (v4-v7: 4)
  // v8 HUNGER (need-based attraction; 0 = off). An output (motor) cell with fewer than hungerTarget excitatory
  //   input synapses, or a sensor with fewer than hungerTarget targets, builds up a 'need' (+hungerRate per
  //   developmental step, reset once satisfied). Outputs emit it as an attractant (range hungerLam): growing
  //   excitatory axons are pulled towards needy outputs (gain 'hunger'), and tag matching is relaxed in proportion
  //   to the need (hungerRelax), so orphan outputs get wired. A needy sensor relaxes its tag matching and keeps growing.
  hunger: [0, 0, 3], hungerRate: [0.05, 0, 0.5], hungerTarget: [3, 1, 20], hungerRelax: [0.8, 0, 1], hungerLam: [0.4, 0.1, 2],
  // v8 REQUEST (activity-timed variant; 0 = off): during axon growth, sensors fire spontaneously (separate noise
  //   stream). Cells they reach get a decaying eligibility trace; reqDelay steps later the outputs paired with that
  //   sensor (spec.juvenile.pairs; without pairs: all needy outputs) emit a decaying 'request'. Axons of eligible
  //   cells are pulled towards requesting outputs, and their tag matching is relaxed (gain 'request').
  request: [0, 0, 3], reqDelay: [2, 0, 8], reqDecay: [0.6, 0, 0.95],
  // v27 DEMAND (pure local connection demand; 0 = off, older genomes unchanged). Kept separate from activity (request),
  //   prediction mismatch (teacher plateau), outcome (dopamine) and homeostasis. An output with fewer than demandTarget
  //   excitatory inputs emits an attractant proportional to its CURRENT deficit (1 - inputs/target; no time build-up),
  //   with steady-state diffusion profile exp(-d/demandLam). Excitatory axons are pulled up the gradient (gain 'demand'),
  //   tag matching is relaxed by demandRelax x deficit, and the signal vanishes once the target is satisfied.
  //   A sensor with a target deficit, or an axon with no partner yet while demand remains, keeps exploring (one extension).
  //   With demand on, request no longer falls back to 'outputs below hungerTarget' (that mixed need into the activity signal).
  // DEMAND_SC (v27 default, R28): demand 1 with demandRelax 0 = attraction only (relaxed matching admitted wrong partners early).
  demand: [0, 0, 3], demandStart: [0, 0, 1], demandTarget: [3, 1, 20], demandRelax: [0, 0, 1], demandLam: [0.4, 0.1, 2],
  // v9 (all off by default = older genomes grow exactly as before):
  //  grid: tissue resolution (grid cells per side; 24 before v9). A larger grid gives room for more columns.
  //  plastRecv > 0.5: only synapses from PLAST cells onto RECV cells are plastic (gene RECV), and they are not
  //    topographically matched (broad learnable projection).
  //  bifAt > 0: a bifurcating axon that is attracted to signal B (guidance G5 > 0) grows as a single axon and
  //    only splits into its two parallel fibres when it arrives where signal B >= bifAt (like a granule-cell
  //    axon that ascends and then forms a T in the molecular layer); each branch gets its own synapse budget.
  //    The two parallel fibres make synapses all along their way (no synapse budget).
  //  afferent > 0.5: AFFERENT-DEPENDENT SURVIVAL: RECV cells that receive no sensory (instructive) synapse die.
  grid: [24, 24, 48], plastRecv: [0, 0, 1], bifAt: [0, 0, 2], afferent: [0, 0, 1],
  // v10 (off = 0): membrane and input budget of CLAW cells (gene CLAW), like small electrotonically compact
  //   granule cells: clawLeak = their leak per substep (fast membrane, e.g. 0.5: they respond to the inputs that
  //   are active NOW), clawNorm = their total excitatory input (instead of normE). With a fast membrane a cell
  //   whose total input is split between two sources fires only when both are active: a conjunction.
  //   clawIn = their total excitatory SENSORY input (e.g. a clock gate), independent of how many sensors they reach.
  clawLeak: [0, 0, 0.95], slowLeak: [0, 0, 0.999], clawNorm: [0, 0, 80], clawIn: [0, 0, 80],
  // v11: coneSpeed = growth-cone steps per developmental step (integer, default 1). On a finer grid (e.g. 60) a cone
  //   would otherwise cover only 24/grid of the distance in the same developmental time.
  // v11: bifAt4 = split threshold of BIF4 axons (signal 4); 0 = same as bifAt.
  coneSpeed: [1, 0.5, 4], bifAt4: [0, 0, 3],
  // v14 (off = 0): MIX cells (gene MIX): mixK = how many presynaptic (hidden, excitatory) cells each keeps (random
  //   choice after growth), mixNorm = their total excitatory hidden input, mixLeak = their leak per substep.
  mixK: [0, 0, 20], mixNorm: [0, 0, 80], mixLeak: [0, 0, 0.95] };
function cellDefaults() { const o = {}; for (const k in CELL_SC) o[k] = CELL_SC[k][0]; return o; }
const sigm = x => 1 / (1 + Math.exp(-x));
// v4 / early-v5 cellular genomes (6 chemicals, 8 genes, 32 outputs) are migrated: the new genes,
// inputs and outputs are switched off, so they grow exactly the same brain as before.
function migrateCell(d) {
  if (d.Wg.length === CH_H * CH_NIN && d.R.length === CH_NO * (CH_H + 1)) return d;
  if (d.Wg.length === CH_H * CH_NIN && [35, 39, 40, 42, 43, 45].includes(d.R.length / (CH_H + 1))) {   // v5-v13 -> v14: new outputs, all off
    const R = d.R.slice(); for (let o = d.R.length / (CH_H + 1); o < CH_NO; o++) for (let k = 0; k <= CH_H; k++) R.push(k === CH_H ? -5 : 0);
    return Object.assign({}, d, { R });
  }
  const oH = 8, oNIN = 16, oNO = 32, oNC = 6;
  if (d.Wg.length !== oH * oNIN || d.R.length !== oNO * (oH + 1)) throw new Error('unknown cellular genome layout');
  const col = c => c < oNC ? c : c < oNC + oH ? c + (CH_NCHEM - oNC) : c === oNC + oH ? CH_NCHEM + CH_H : CH_NCHEM + CH_H + 1;
  const Wg = new Array(CH_H * CH_NIN).fill(0), R = new Array(CH_NO * (CH_H + 1)).fill(0);
  for (let g = 0; g < oH; g++) for (let c = 0; c < oNIN; c++) Wg[g * CH_NIN + col(c)] = d.Wg[g * oNIN + c];
  for (let o = 0; o < oNO; o++) { for (let k = 0; k < oH; k++) R[o * (CH_H + 1) + k] = d.R[o * (oH + 1) + k]; R[o * (CH_H + 1) + CH_H] = d.R[o * (oH + 1) + oH]; }
  for (const o of [CO.COLL, CO.CLEN, CO.T8, CO.S8, CO.LEAK, CO.PROJ, CO.XSYN, CO.TOPO, CO.BIF, CO.RECV, CO.BIF4, CO.CLAW, CO.MIX]) R[o * (CH_H + 1) + CH_H] = -5;   // no collaterals; G6 bias 0 = indifferent
  const s0 = d.s0.slice(); while (s0.length < CH_H) s0.push(0);
  const lam = d.lam.slice(); while (lam.length < CH_NCHEM) lam.push(0.3);
  return Object.assign({}, d, { Wg, R, s0, lam });
}
function cloneCell(d) {
  if (d.kind === 'regions') return cloneRegions(d);   // v21: multi-region genome (core/regions.js)
  d = migrateCell(d);
  const out = { kind: 'cell', seed: d.seed, Wg: d.Wg.slice(), R: d.R.slice(), lam: d.lam.slice(), seeds: d.seeds.map(p => p.slice()),
           s0: d.s0.slice(), sc: Object.assign(cellDefaults(), d.sc), pl: cleanPl(d.pl), nCh: d.nCh || 1,
           ch: (d.ch || [defaultChannel()]).map(c => Object.assign({}, c)), label: d.label || '', fitness: null };
  if (d.sotaBug) out.sotaBug = true;
  return out;
}
function cellParamCount(d) { if (d.kind === 'regions') return d.regions.reduce((s, R) => s + cellParamCount(R.g), 0); return d.Wg.length + d.R.length + d.lam.length + d.seeds.length * 2 + d.s0.length + Object.keys(CELL_SC).length + Object.keys(PL_DEFAULTS).length + d.nCh * 6; }
function createRandomCellGenome(r) {
  const d = createHandCellGenome();
  for (let i = 0; i < d.Wg.length; i++) d.Wg[i] = gauss(r) * 2;
  for (let i = 0; i < d.R.length; i++) d.R[i] = gauss(r) * 2;
  d.lam = d.lam.map(() => 0.2 + r() * 0.8);
  d.seeds = [[-0.2 - r() * 0.6, r() * 1.4 - 0.7]]; d.seeds.push([-d.seeds[0][0], d.seeds[0][1]]);
  d.seed = (r() * 2 ** 31) | 0; d.label = 'random';
  return d;
}
function mutateCell(d, r) {
  if (d.kind === 'regions') { for (const R of d.regions) { mutateCell(R.g, r); if (R.area) for (const k of ['a', 'o', 'b']) if (r() < params.cellMut * 3) R.area[k] += gauss(r); } delete d._ph; delete d._vg; return d; }   // v21: every region's gene program mutates; v29: + area receptor genes
  const pm = params.cellMut, nud = (x, s) => x + gauss(r) * (s + 0.2 * Math.abs(x));
  for (let i = 0; i < d.Wg.length; i++) if (r() < pm) d.Wg[i] = nud(d.Wg[i], 0.5);
  for (let i = 0; i < d.R.length; i++) if (r() < pm) d.R[i] = nud(d.R[i], 0.5);
  for (let i = 0; i < d.lam.length; i++) if (r() < pm * 3) d.lam[i] = clamp(d.lam[i] * Math.exp(gauss(r) * 0.2), 0.05, 2);
  for (const p of d.seeds) if (r() < pm * 3) { p[0] = clamp(p[0] + gauss(r) * 0.05, -0.95, 0.95); p[1] = clamp(p[1] + gauss(r) * 0.05, -0.95, 0.95); }
  for (let i = 0; i < d.s0.length; i++) if (r() < pm) d.s0[i] = clamp(nud(d.s0[i], 0.3), -1, 1);
  for (const k in CELL_SC) if (r() < pm * 3) { const [, lo, hi] = CELL_SC[k]; d.sc[k] = clamp(d.sc[k] + gauss(r) * (hi - lo) * 0.05, lo, hi); }
  if (r() < 0.02) d.seed = (r() * 2 ** 31) | 0;           // different developmental noise
  mutatePlasticityGenes(d, r, params.mutRate);
  delete d._ph; delete d._vg;
  return d;
}
function crossCell(a, b, r) {
  if (a.kind === 'regions') { const c = cloneRegions(a); if (b.kind === 'regions' && b.regions.length === a.regions.length) c.regions.forEach((R, k) => { R.g = crossCell(a.regions[k].g, b.regions[k].g, r); }); return c; }
  if (b.kind === 'regions') return cloneCell(a);
  const c = cloneCell(a), H = CH_H;
  for (let g = 0; g < H; g++) if (r() < 0.5) for (let k = 0; k < CH_NIN; k++) c.Wg[g * CH_NIN + k] = b.Wg[g * CH_NIN + k];
  for (let o = 0; o < CH_NO; o++) if (r() < 0.5) for (let k = 0; k <= H; k++) c.R[o * (H + 1) + k] = b.R[o * (H + 1) + k];
  return c;
}
// ---- growth ----
// The network a genome produces for an IO spec (cached per spec for developmental genomes).
function phenotype(g, spec) {
  if (g.kind !== 'cell' && g.kind !== 'regions') return g;
  spec = spec || currentEnv().spec;
  if (!g._ph || g._ph.specKey !== spec.key) Object.defineProperty(g, '_ph', { value: growCell(g, { spec }), writable: true, configurable: true, enumerable: false });
  return g._ph;
}
// opts: { seed (developmental noise; default the genome's own), spec (IO spec; default current env), record }

// ---- flux-growth layout (sc.fluxGrow > 0; absent/0 = off, bit-identical) ----
// Sensors are sources, motors are sinks. A short Physarum / Kirchhoff rule on a
// 2D lattice places hidden cells on conducting paths. Roles (sheet / Go / NoGo)
// come from hop-distance to the nearest motor (and, if that collapses, from
// distance to the motor): nothing is read from the fate table or start rows.
//
// Flux at growth time is a STATIC Kirchhoff solve from sensor and motor
// positions (plus a small tonic at every source). Runtime spikes do not yet
// exist when the tissue has to be laid down, so they are not used here.
function fluxLayout(spec, sc, rng) {
  const mu = sc.fluxMu > 0 ? sc.fluxMu : 1.8;
  const decay = sc.fluxDecay > 0 ? sc.fluxDecay : 0.08;
  const alpha = 1.0, budget = 80, dt = 1, I = 1, D0 = 0.15, Dsprout = 0.08;
  const prune = 0.02, Dfloor = sc.fluxFloor != null ? sc.fluxFloor : (mu < 1.5 ? 0.03 : 0.01);
  const ticks = sc.fluxTicks > 0 ? Math.round(sc.fluxTicks) : 200;
  const W = sc.fluxW > 0 ? Math.round(sc.fluxW) : 28;
  const Hlat = sc.fluxH > 0 ? Math.round(sc.fluxH) : 18;
  const seedFill = 0.55, spikeP = 0.45, leak = 1e-6, cgIters = 140;
  const tonic = sc.fluxTonic != null ? +sc.fluxTonic : 0.35;
  const n = W * Hlat;
  const xy = new Float64Array(n * 2);
  for (let j = 0; j < Hlat; j++) for (let i = 0; i < W; i++) {
    const q = j * W + i;
    xy[2 * q] = -1 + (W === 1 ? 0 : 2 * i / (W - 1));
    xy[2 * q + 1] = -1 + (Hlat === 1 ? 0 : 2 * j / (Hlat - 1));
  }
  const nodeAt = (x, y) => {
    const i = Math.max(0, Math.min(W - 1, Math.round((x + 1) * (W - 1) / 2)));
    const j = Math.max(0, Math.min(Hlat - 1, Math.round((y + 1) * (Hlat - 1) / 2)));
    return j * W + i;
  };
  // sources: unique sensor x at the anterior edge; sinks: motor positions
  const src = [], srcX = [], seenX = new Set();
  const ins = spec.inputs || [];
  for (const c of ins) {
    const x = (c.at && c.at[0] != null) ? c.at[0] : (c.pos ? c.pos[0] : 0);
    const key = Math.round(x * 200);
    if (seenX.has(key)) continue;
    seenX.add(key);
    src.push(nodeAt(x, 1));
    srcX.push(x);
  }
  if (!src.length) src.push(nodeAt(0, 1));
  const snk = (spec.outputs || []).map(o => nodeAt((o.pos || [0, -1])[0], (o.pos || [0, -1])[1]));
  const isSink = new Uint8Array(n);
  for (const s of snk) isSink[s] = 1;

  // 8-neighbour lattice, random seed fill
  const pairs = [], cand = [];
  const tryE = (a, b) => { if (a > b) { const t = a; a = b; b = t; } if (a !== b) cand.push([a, b]); };
  for (let j = 0; j < Hlat; j++) for (let i = 0; i < W; i++) {
    const a = j * W + i;
    if (i + 1 < W) tryE(a, a + 1);
    if (j + 1 < Hlat) tryE(a, a + W);
    if (i + 1 < W && j + 1 < Hlat) tryE(a, a + W + 1);
    if (i > 0 && j + 1 < Hlat) tryE(a, a + W - 1);
  }
  // unique candidates
  const seenE = new Set();
  const C = [];
  for (const e of cand) { const k = e[0] * n + e[1]; if (seenE.has(k)) continue; seenE.add(k); C.push(e); }
  for (const e of C) if (rng() < seedFill) pairs.push(e);
  // guarantee a stub off every terminal
  const ensure = (u, v) => {
    const a = Math.min(u, v), b = Math.max(u, v);
    if (a === b) return;
    if (!pairs.some(e => e[0] === a && e[1] === b)) pairs.push([a, b]);
  };
  for (const s of src) if (s >= W) ensure(s, s - W);
  for (const s of snk) if (s + W < n) ensure(s, s + W);

  const setEdges = (pairsNow, Dnow) => {
    const m = pairsNow.length;
    const ea = new Int32Array(m), eb = new Int32Array(m), L = new Float64Array(m);
    for (let k = 0; k < m; k++) {
      ea[k] = pairsNow[k][0]; eb[k] = pairsNow[k][1];
      const dx = xy[2 * ea[k]] - xy[2 * eb[k]], dy = xy[2 * ea[k] + 1] - xy[2 * eb[k] + 1];
      L[k] = Math.max(Math.hypot(dx, dy), 1 / Math.max(W, Hlat));
    }
    return { ea, eb, L, D: Dnow, m };
  };
  let E = setEdges(pairs, Float64Array.from({ length: pairs.length }, () => D0));

  const conduct = () => {
    const g = new Float64Array(E.m);
    for (let k = 0; k < E.m; k++) g[k] = E.D[k] / E.L[k];
    return g;
  };
  const accBuf = new Float64Array(n), outBuf = new Float64Array(n);
  const rBuf = new Float64Array(n), zBuf = new Float64Array(n), dBuf = new Float64Array(n), AdBuf = new Float64Array(n);
  const invBuf = new Float64Array(n), denBuf = new Float64Array(n);
  const solve = (inject) => {
    const g = conduct(), m = E.m, ea = E.ea, eb = E.eb;
    denBuf.fill(0);
    for (let k = 0; k < m; k++) { denBuf[ea[k]] += g[k]; denBuf[eb[k]] += g[k]; }
    for (let i = 0; i < n; i++) denBuf[i] += leak;
    const press = new Float64Array(n);
    for (let i = 0; i < n; i++) invBuf[i] = isSink[i] ? 0 : 1 / denBuf[i];
    const matvec = (p, out) => {
      accBuf.fill(0);
      for (let k = 0; k < m; k++) { accBuf[ea[k]] += g[k] * p[eb[k]]; accBuf[eb[k]] += g[k] * p[ea[k]]; }
      for (let i = 0; i < n; i++) out[i] = isSink[i] ? 0 : denBuf[i] * p[i] - accBuf[i];
    };
    matvec(press, AdBuf);
    let rz = 0, bnorm = 0;
    for (let i = 0; i < n; i++) {
      const rhs = isSink[i] ? 0 : inject[i];
      rBuf[i] = rhs - AdBuf[i]; zBuf[i] = invBuf[i] * rBuf[i]; dBuf[i] = zBuf[i];
      rz += rBuf[i] * zBuf[i]; bnorm += rhs * rhs;
    }
    bnorm = Math.sqrt(bnorm) + 1e-12;
    for (let it = 0; it < cgIters; it++) {
      if (rz < 1e-20) break;
      matvec(dBuf, AdBuf);
      let denom = 1e-12; for (let i = 0; i < n; i++) denom += dBuf[i] * AdBuf[i];
      const al = rz / denom;
      let rnorm = 0;
      for (let i = 0; i < n; i++) { press[i] += al * dBuf[i]; if (isSink[i]) press[i] = 0; rBuf[i] -= al * AdBuf[i]; rnorm += rBuf[i] * rBuf[i]; }
      if (Math.sqrt(rnorm) < 1e-8 * bnorm) break;
      let rzN = 0; for (let i = 0; i < n; i++) { zBuf[i] = invBuf[i] * rBuf[i]; rzN += rBuf[i] * zBuf[i]; }
      const beta = rzN / (rz + 1e-12);
      for (let i = 0; i < n; i++) dBuf[i] = zBuf[i] + beta * dBuf[i];
      rz = rzN;
    }
    for (let i = 0; i < n; i++) if (isSink[i]) press[i] = 0;
    return press;
  };

  const inject = new Float64Array(n);
  for (let t = 0; t < ticks; t++) {
    inject.fill(0);
    for (const s of src) {
      inject[s] += tonic * I;
      if (rng() < spikeP) inject[s] += I;
    }
    const press = solve(inject);
    const g = conduct();
    const m = E.m;
    const absQ = new Float64Array(m);
    for (let k = 0; k < m; k++) {
      const Q = g[k] * (press[E.ea[k]] - press[E.eb[k]]);
      absQ[k] = Math.abs(Q);
    }
    let tot = 0;
    for (let k = 0; k < m; k++) {
      const f = Math.pow(absQ[k] + 1e-12, mu) / (1 + Math.pow(absQ[k] + 1e-12, mu));
      E.D[k] = Math.max(0, E.D[k] + dt * (alpha * f - decay * E.D[k]));
      tot += E.D[k];
    }
    if (tot > 1e-12 && budget > 0) { const s = budget / tot; for (let k = 0; k < m; k++) E.D[k] *= s; }
    if (Dfloor > 0) for (let k = 0; k < m; k++) if (E.D[k] < Dfloor) E.D[k] = Dfloor;
  }

  // equal-current probe: how much each source actually delivers into the grounded sinks
  const probe = new Float64Array(n);
  for (const s of src) probe[s] += 1 / src.length;
  const pProbe = solve(probe);
  const gP = conduct();
  const srcCurr = src.map(() => 0);
  for (let k = 0; k < E.m; k++) {
    const Q = gP[k] * (pProbe[E.ea[k]] - pProbe[E.eb[k]]);
    for (let s = 0; s < src.length; s++) {
      if (E.ea[k] === src[s]) srcCurr[s] += Q;
      else if (E.eb[k] === src[s]) srcCurr[s] -= Q;
    }
  }

  const thresh = Math.max(prune * 2, 0.04);
  const adj = Array.from({ length: n }, () => []);
  let nCond = 0;
  for (let k = 0; k < E.m; k++) if (E.D[k] >= thresh) {
    adj[E.ea[k]].push(E.eb[k]); adj[E.eb[k]].push(E.ea[k]); nCond++;
  }
  // hop-distance to nearest sink
  const hop = new Int32Array(n).fill(1e9);
  const q = [];
  for (const s of snk) { hop[s] = 0; q.push(s); }
  for (let h = 0; h < q.length; h++) {
    const u = q[h];
    for (const v of adj[u]) if (hop[v] > hop[u] + 1) { hop[v] = hop[u] + 1; q.push(v); }
  }
  // candidate tissue nodes: conducting, not a sink (motors already occupy those sites)
  const nodes = [];
  for (let u = 0; u < n; u++) {
    if (isSink[u]) continue;
    if (hop[u] >= 1e9) continue;
    if (adj[u].length === 0) continue;
    nodes.push(u);
  }
  const distMotor = u => {
    let d = 1e9;
    for (const s of snk) {
      const dx = xy[2 * u] - xy[2 * s], dy = xy[2 * u + 1] - xy[2 * s + 1];
      const dd = Math.hypot(dx, dy); if (dd < d) d = dd;
    }
    return d;
  };
  // Role: hop 1 = NoGo (closest to motors, inhibitory), hop 2 = Go, farther = sheet.
  // If the path is so short that hop 2 is missing, split hop-1 by distance to the motor
  // (farther = Go, closer = NoGo) — still a local rule relative to the motors.
  const hasHop2 = nodes.some(u => hop[u] === 2);
  const roleOf = u => {
    const h = hop[u];
    if (h === 1) {
      if (hasHop2) return 'nogo';
      const d = distMotor(u);
      // median split among hop-1
      return d >= hop1med ? 'go' : 'nogo';
    }
    if (h === 2) return 'go';
    return 'sheet';
  };
  const hop1d = nodes.filter(u => hop[u] === 1).map(distMotor).sort((a, b) => a - b);
  const hop1med = hop1d.length ? hop1d[(hop1d.length / 2) | 0] : 0;

  // cap: keep all Go/NoGo, subsample sheet by walking every other hop along paths if needed
  const maxC = Math.max(20, (sc.maxCells || 140) - 6);
  let kept = nodes.slice();
  if (kept.length > maxC) {
    const term = kept.filter(u => roleOf(u) !== 'sheet');
    let sheet = kept.filter(u => roleOf(u) === 'sheet');
    sheet.sort((a, b) => hop[b] - hop[a] || a - b);
    const need = Math.max(0, maxC - term.length);
    sheet = sheet.filter((_, i) => i % Math.ceil(sheet.length / Math.max(1, need)) === 0).slice(0, need);
    kept = term.concat(sheet);
  }
  // Every source keeps a column of tissue if flux did not already thicken one — a local
  // rule (terminals stay reachable), not a hand-placed fate table.
  const colOf = u => u % W;
  const covered = new Set(kept.map(colOf));
  for (const s of src) {
    const col = colOf(s);
    if (covered.has(col)) continue;
    // walk down (decreasing y / decreasing j) until we meet a conducting node or the floor
    let u = s;
    while (u >= W) {
      const below = u - W;
      if (!isSink[below] && !kept.includes(below)) { kept.push(below); hop[below] = Math.min(hop[below], hop[u] === 1e9 ? 1e8 : hop[u] + 1); }
      if (hop[below] < 1e9 || isSink[below] || kept.includes(below) && hop[below] < 1e8) {
        // connect into the existing graph if we met it
        break;
      }
      u = below;
    }
    covered.add(col);
  }
  const seeds = [], roles = [];
  const used = new Set();
  for (const u of kept) {
    const x = xy[2 * u], y = xy[2 * u + 1];
    const key = Math.round(x * 200) + ':' + Math.round(y * 200);
    if (used.has(key)) continue;
    used.add(key);
    seeds.push([x, y]);
    roles.push(roleOf(u));
  }
  // A column of sheet cells at each source's exact x, between the anterior edge and the
  // motor-adjacent ring, so a source axon can find tissue even when the lattice path zigzags.
  let yRing = -0.2;
  for (let k = 0; k < seeds.length; k++) if (roles[k] !== 'sheet') yRing = Math.max(yRing, seeds[k][1]);
  // motor-adjacent cells have low y; take the most anterior of them as the ring, else a fallback
  yRing = Infinity;
  for (let k = 0; k < seeds.length; k++) if (roles[k] !== 'sheet') yRing = Math.min(yRing, seeds[k][1]);
  if (!isFinite(yRing)) yRing = -0.3;
  const yAnt = 0.85, nCol = 4;
  for (const x of srcX) {
    for (let s = 0; s < nCol; s++) {
      const y = yAnt - (yAnt - yRing) * (s + 0.5) / nCol;
      const key = Math.round(x * 200) + ':' + Math.round(y * 200);
      if (used.has(key)) continue;
      used.add(key);
      seeds.push([x, y]);
      roles.push('sheet');
    }
  }
  // fluxLamina (0 / absent = off, bit-identical): under each source x, place one
  // anterior sheet cell on every designed uniformTile residue (j % nGrp) inside
  // sensor reach (y > 0). A local rule that cooperates with designed tiling —
  // it does not name a sense type or a task.
  if ((sc.fluxLamina || 0) > 0) {
    const groups = [];
    for (const c of ins) {
      const g = c.group != null ? c.group : '_';
      if (groups.indexOf(g) < 0) groups.push(g);
    }
    const nGrp = Math.max(1, groups.length);
    const GS = sc.grid > 24.5 ? Math.round(sc.grid) : CG;
    const h = 2 / GS;
    const yOf = j => -1 + (j + 0.5) * h;
    const targetY = 0.55;
    for (let r = 0; r < nGrp; r++) {
      let bestJ = -1, bestD = 1e9;
      for (let j = 0; j < GS; j++) {
        if ((j % nGrp) !== r) continue;
        const y = yOf(j);
        if (y < 0.15 || y > 0.85) continue;
        const d = Math.abs(y - targetY);
        if (d < bestD) { bestD = d; bestJ = j; }
      }
      if (bestJ < 0) continue;
      const y = yOf(bestJ);
      for (const x of srcX) {
        const key = Math.round(x * 200) + ':' + Math.round(y * 200);
        if (used.has(key)) continue;
        used.add(key);
        seeds.push([x, y]);
        roles.push('sheet');
      }
    }
  }
  // ---- optional neuron-in-the-loop modes (off = stamp roles on tubes, as before) ----
  const modeScaffold = (sc.fluxScaffold || 0) > 0;
  const modeFrag = (sc.fluxFrag || 0) > 0;
  const frames = [];
  const GS_f = sc.grid > 24.5 ? Math.round(sc.grid) : CG;
  const edgeList = () => {
    const out = [];
    for (let k = 0; k < E.m; k++) if (E.D[k] >= thresh) {
      out.push([
        +xy[2 * E.ea[k]].toFixed(3), +xy[2 * E.ea[k] + 1].toFixed(3),
        +xy[2 * E.eb[k]].toFixed(3), +xy[2 * E.eb[k] + 1].toFixed(3),
        +E.D[k].toFixed(3)
      ]);
    }
    return out;
  };
  const rebuildAdjHop = () => {
    for (let u = 0; u < n; u++) adj[u].length = 0;
    nCond = 0;
    for (let k = 0; k < E.m; k++) if (E.D[k] >= thresh) {
      adj[E.ea[k]].push(E.eb[k]); adj[E.eb[k]].push(E.ea[k]); nCond++;
    }
    hop.fill(1e9);
    const qq = [];
    for (const s of snk) { hop[s] = 0; qq.push(s); }
    for (let h = 0; h < qq.length; h++) {
      const u = qq[h];
      for (const v of adj[u]) if (hop[v] > hop[u] + 1) { hop[v] = hop[u] + 1; qq.push(v); }
    }
  };
  const nodeMag = (press) => {
    const g = conduct();
    const mag = new Float64Array(n), net = new Float64Array(n);
    const deg = new Int32Array(n);
    for (let k = 0; k < E.m; k++) {
      if (E.D[k] < thresh) continue;
      const Q = g[k] * (press[E.ea[k]] - press[E.eb[k]]);
      const aQ = Math.abs(Q);
      mag[E.ea[k]] += aQ; mag[E.eb[k]] += aQ;
      net[E.ea[k]] += Q; net[E.eb[k]] -= Q;
      deg[E.ea[k]]++; deg[E.eb[k]]++;
    }
    return { mag, net, deg };
  };
  const interpField = () => {
    const nodeD = new Float64Array(n);
    for (let k = 0; k < E.m; k++) if (E.D[k] >= thresh) {
      nodeD[E.ea[k]] += E.D[k]; nodeD[E.eb[k]] += E.D[k];
    }
    let mx = 0; for (let u = 0; u < n; u++) if (nodeD[u] > mx) mx = nodeD[u];
    const scale = mx > 0 ? 1 / mx : 0;
    const field = new Float64Array(GS_f * GS_f);
    const h = 2 / GS_f;
    for (let j = 0; j < GS_f; j++) for (let i = 0; i < GS_f; i++) {
      const x = -1 + (i + 0.5) * h, y = -1 + (j + 0.5) * h;
      const fi = Math.max(0, Math.min(W - 1, (x + 1) * (W - 1) / 2));
      const fj = Math.max(0, Math.min(Hlat - 1, (y + 1) * (Hlat - 1) / 2));
      const i0 = fi | 0, j0 = fj | 0, i1 = Math.min(W - 1, i0 + 1), j1 = Math.min(Hlat - 1, j0 + 1);
      const tx = fi - i0, ty = fj - j0;
      const v = (1 - tx) * (1 - ty) * nodeD[j0 * W + i0] + tx * (1 - ty) * nodeD[j0 * W + i1]
              + (1 - tx) * ty * nodeD[j1 * W + i0] + tx * ty * nodeD[j1 * W + i1];
      field[j * GS_f + i] = v * scale;
    }
    return field;
  };
  const OFFS = [[0, 0], [0.05, 0], [-0.05, 0], [0, 0.05], [0, -0.05], [0.05, 0.05], [-0.05, 0.05], [0.05, -0.05], [-0.05, -0.05]];
  const pushSeeds = (nodes, roleFn) => {
    seeds.length = 0; roles.length = 0; used.clear();
    for (const u of nodes) {
      if (isSink[u]) continue;
      const x0 = xy[2 * u], y0 = xy[2 * u + 1];
      for (const [dx, dy] of OFFS) {
        const x = x0 + dx, y = y0 + dy;
        if (x < -1 || x > 1 || y < -1 || y > 1) continue;
        const key = Math.round(x * 200) + ':' + Math.round(y * 200);
        if (used.has(key)) continue;
        used.add(key);
        seeds.push([x, y]);
        roles.push(roleFn(u));
        break;
      }
    }
  };

  if (modeFrag) {
    // (B) Fragmentation with feedback: tubes break into neurons where flux is
    // hot, branched, or concentrated. Each new cell is a current source or sink
    // and the flow is re-solved, so later tubes grow around the new activity.
    const rounds = sc.fluxRounds > 0 ? Math.round(sc.fluxRounds) : 5;
    const ticksR = sc.fluxFragTicks > 0 ? Math.round(sc.fluxFragTicks) : 50;
    const fragSrc = [], fragSnk = [];
    const isNeuron = new Uint8Array(n);
    const Ifrag = 0.6;
    const snapNeurons = () => {
      const cells = [];
      for (const u of fragSrc) cells.push({ x: +xy[2 * u].toFixed(3), y: +xy[2 * u + 1].toFixed(3), kind: 'source' });
      for (const u of fragSnk) cells.push({ x: +xy[2 * u].toFixed(3), y: +xy[2 * u + 1].toFixed(3), kind: 'sink' });
      return cells;
    };
    // Round 0 is the tube growth already done above.
    {
      const inj0 = new Float64Array(n);
      for (const s of src) inj0[s] += 1 / Math.max(1, src.length);
      frames.push({ t: 0, round: 0, stage: 'tubes', edges: edgeList(), cells: snapNeurons(), src: srcX.slice(), snk: snk.map(s => [+xy[2 * s].toFixed(3), +xy[2 * s + 1].toFixed(3)]) });
    }
    for (let rd = 1; rd <= rounds; rd++) {
      rebuildAdjHop();
      const injP = new Float64Array(n);
      for (const s of src) injP[s] += 1 / Math.max(1, src.length);
      for (const s of fragSrc) injP[s] += Ifrag;
      for (const s of fragSnk) injP[s] -= Ifrag;
      const press = solve(injP);
      const F = nodeMag(press);
      const vals = [];
      for (let u = 0; u < n; u++) if (F.deg[u] > 0 && !isSink[u]) vals.push(F.mag[u]);
      vals.sort((a, b) => a - b);
      const cut = vals.length ? vals[Math.floor(vals.length * 0.7)] : 0;
      const cand = [];
      for (const s of src) if (!isNeuron[s] && !isSink[s]) cand.push(s);
      for (let u = 0; u < n; u++) {
        if (isSink[u] || isNeuron[u] || F.deg[u] === 0) continue;
        if (src.indexOf(u) >= 0) continue;
        let peak = F.mag[u] >= cut && F.mag[u] > 0;
        if (peak) {
          for (const v of adj[u]) if (F.mag[v] > F.mag[u] * 1.05) { peak = false; break; }
        }
        const branch = F.deg[u] >= 3;
        const hot = F.mag[u] >= cut;
        if (branch || hot || peak) cand.push(u);
      }
      cand.sort((a, b) => {
        const aSrc = src.indexOf(a) >= 0 ? 1 : 0, bSrc = src.indexOf(b) >= 0 ? 1 : 0;
        return bSrc - aSrc || F.mag[b] - F.mag[a] || a - b;
      });
      const maxNew = sc.fluxFragN > 0 ? Math.round(sc.fluxFragN) : 12;
      let added = 0;
      for (const u of cand) {
        if (added >= maxNew) break;
        if (isNeuron[u]) continue;
        isNeuron[u] = 1;
        // Closer to a motor (low hop) absorbs current; farther injects. Local, no task.
        if (hop[u] <= 2) fragSnk.push(u); else fragSrc.push(u);
        added++;
      }
      frames.push({ t: rd, round: rd, stage: 'fragment', edges: edgeList(), cells: snapNeurons(),
        src: srcX.slice(), snk: snk.map(s => [+xy[2 * s].toFixed(3), +xy[2 * s + 1].toFixed(3)]), added });
      // Re-grow tubes around the new activity.
      for (let t = 0; t < ticksR; t++) {
        inject.fill(0);
        for (const s of src) { inject[s] += tonic * I; if (rng() < spikeP) inject[s] += I; }
        for (const s of fragSrc) inject[s] += Ifrag;
        for (const s of fragSnk) inject[s] -= Ifrag;
        const pr = solve(inject);
        const gC = conduct(), m = E.m;
        let tot = 0;
        for (let k = 0; k < m; k++) {
          const Q = gC[k] * (pr[E.ea[k]] - pr[E.eb[k]]);
          const f = Math.pow(Math.abs(Q) + 1e-12, mu) / (1 + Math.pow(Math.abs(Q) + 1e-12, mu));
          E.D[k] = Math.max(0, E.D[k] + dt * (alpha * f - decay * E.D[k]));
          tot += E.D[k];
        }
        if (tot > 1e-12 && budget > 0) { const s = budget / tot; for (let k = 0; k < m; k++) E.D[k] *= s; }
        if (Dfloor > 0) for (let k = 0; k < m; k++) if (E.D[k] < Dfloor) E.D[k] = Dfloor;
      }
      frames.push({ t: rd + 0.5, round: rd, stage: 'regrow', edges: edgeList(), cells: snapNeurons(),
        src: srcX.slice(), snk: snk.map(s => [+xy[2 * s].toFixed(3), +xy[2 * s + 1].toFixed(3)]) });
    }
    rebuildAdjHop();
    const hop2 = Array.from({ length: n }, (_, u) => hop[u] === 2);
    const has2 = hop2.some(Boolean);
    const d1 = [];
    for (let u = 0; u < n; u++) if (isNeuron[u] && hop[u] === 1) d1.push(distMotor(u));
    d1.sort((a, b) => a - b);
    const med1 = d1.length ? d1[(d1.length / 2) | 0] : 0;
    const roleFrag = u => {
      const h = hop[u];
      if (h === 1) return has2 ? 'nogo' : (distMotor(u) >= med1 ? 'go' : 'nogo');
      if (h === 2) return 'go';
      return 'sheet';
    };
    const fragNodes = [];
    for (let u = 0; u < n; u++) if (isNeuron[u]) fragNodes.push(u);
    pushSeeds(fragNodes, roleFrag);
  } else if (modeScaffold) {
    // (A) Glial scaffold: tubes are a guidance field only. Neuroblasts are born
    // on high-conductance sites, crawl toward sinks along high-D, and settle.
    // Axons later follow the same field (see guideAt).
    rebuildAdjHop();
    const nodeD = new Float64Array(n);
    for (let k = 0; k < E.m; k++) if (E.D[k] >= thresh) { nodeD[E.ea[k]] += E.D[k]; nodeD[E.eb[k]] += E.D[k]; }
    let mxD = 0; for (let u = 0; u < n; u++) if (nodeD[u] > mxD) mxD = nodeD[u];
    const births = [];
    const takenB = new Set(snk);
    for (const s of src) if (!takenB.has(s)) { births.push(s); takenB.add(s); }
    const ranked = [];
    for (let u = 0; u < n; u++) if (!takenB.has(u) && !isSink[u] && hop[u] < 1e9 && nodeD[u] > 0) ranked.push(u);
    ranked.sort((a, b) => nodeD[b] - nodeD[a] || a - b);
    const want = Math.min(ranked.length, Math.max(40, Math.round((sc.maxCells || 140) * 0.55)));
    for (const u of ranked) {
      if (births.length >= want) break;
      births.push(u); takenB.add(u);
    }
    // Walk each neuroblast along high-D toward sinks.
    const nSteps = 16;
    const pos = births.map(u => u);
    const settled = births.map(() => false);
    const at = (round) => pos.map((u, i) => ({ x: +xy[2 * u].toFixed(3), y: +xy[2 * u + 1].toFixed(3), settled: settled[i] }));
    frames.push({ t: 0, round: 0, stage: 'born', edges: edgeList(), cells: at(0),
      src: srcX.slice(), snk: snk.map(s => [+xy[2 * s].toFixed(3), +xy[2 * s + 1].toFixed(3)]) });
    for (let st = 1; st <= nSteps; st++) {
      for (let i = 0; i < pos.length; i++) {
        if (settled[i]) continue;
        const u = pos[i];
        const yu = xy[2 * u + 1];
        // Anterior-born cells mostly stay as first stations (sensor reach).
        if (yu >= 0.2 && rng() < 0.7) { settled[i] = true; continue; }
        // Settle near motors, or stall mid-path with a small chance (sheet).
        if (hop[u] <= 1 && st > 2) { settled[i] = true; continue; }
        if (hop[u] === 2 && rng() < 0.25) { settled[i] = true; continue; }
        if (hop[u] > 2 && rng() < 0.14) { settled[i] = true; continue; }
        let best = u, bestH = hop[u], bestD = nodeD[u];
        for (const v of adj[u]) {
          if (isSink[v]) { best = u; settled[i] = true; break; }
          if (hop[v] < bestH || (hop[v] === bestH && nodeD[v] > bestD)) { bestH = hop[v]; bestD = nodeD[v]; best = v; }
        }
        if (!settled[i]) pos[i] = best;
        if (hop[pos[i]] <= 1) settled[i] = true;
      }
      if (st === 1 || st === 4 || st === 8 || st === 12 || st === nSteps) {
        frames.push({ t: st, round: st, stage: 'migrate', edges: edgeList(), cells: at(st),
          src: srcX.slice(), snk: snk.map(s => [+xy[2 * s].toFixed(3), +xy[2 * s + 1].toFixed(3)]) });
      }
    }
    const has2s = pos.some(u => hop[u] === 2);
    const d1s = pos.filter(u => hop[u] === 1).map(distMotor).sort((a, b) => a - b);
    const med1s = d1s.length ? d1s[(d1s.length / 2) | 0] : 0;
    const roleSc = u => {
      const h = hop[u];
      if (h === 1) return has2s ? 'nogo' : (distMotor(u) >= med1s ? 'go' : 'nogo');
      if (h === 2) return 'go';
      return 'sheet';
    };
    pushSeeds(pos, roleSc);
  }

  // First stations: under each source, one anterior sheet cell per designed
  // tiling residue, in sensor reach. Needed so source axons can meet the
  // scaffold; pushSeeds above cleared the earlier copy of this rule.
  if (modeScaffold || modeFrag || (sc.fluxLamina || 0) > 0) {
    const groups = [];
    for (const c of ins) {
      const g = c.group != null ? c.group : '_';
      if (groups.indexOf(g) < 0) groups.push(g);
    }
    const nGrp = Math.max(1, groups.length);
    const hS = 2 / GS_f;
    const yOf = j => -1 + (j + 0.5) * hS;
    const targetY = 0.55;
    for (let r = 0; r < nGrp; r++) {
      let bestJ = -1, bestD = 1e9;
      for (let j = 0; j < GS_f; j++) {
        if ((j % nGrp) !== r) continue;
        const y = yOf(j);
        if (y < 0.15 || y > 0.85) continue;
        const d = Math.abs(y - targetY);
        if (d < bestD) { bestD = d; bestJ = j; }
      }
      if (bestJ < 0) continue;
      const y = yOf(bestJ);
      for (const x of srcX) {
        const key = Math.round(x * 200) + ':' + Math.round(y * 200);
        if (used.has(key)) continue;
        used.add(key);
        seeds.push([x, y]);
        roles.push('sheet');
      }
    }
  }

  // fluxSettle (0 / absent = off, bit-identical): neuroblasts crawl toward
  // active input sources (flux terminals) and settle in the sensor-reach belt.
  // No tiling table, no group list, no j%nGrp. Every tissue row in that belt
  // under each source gets a sheet cell, so a source axon can meet tissue
  // whatever designed tiling is later in force.
  if ((sc.fluxSettle || 0) > 0) {
    const GSs = sc.grid > 24.5 ? Math.round(sc.grid) : CG;
    const hS = 2 / GSs;
    const yOf = j => -1 + (j + 0.5) * hS;
    // Default belt is the fixed y 0.15-0.85 range (bit-identical when fluxMig6 is off).
    // fluxMig6 (Rule 6): the belt is the support of the source-reach field F, so
    // somata settle where a sensor axon can meet them. F is high along each
    // source's southward corridor over eyeReach, peaking mid-reach (sin bump).
    let yLo = 0.15, yHi = 0.85;
    if ((sc.fluxMig6 || 0) > 0) {
      const reach = sc.eyeReach || 1;
      const Frow = new Float64Array(GSs);
      let maxF = 0;
      for (let j = 0; j < GSs; j++) {
        const y = yOf(j), dy = 1 - y;
        if (dy <= 0.04 || dy >= reach) continue;
        const bump = Math.sin(Math.PI * Math.min(1, Math.max(0, dy / reach)));
        Frow[j] = bump;
        if (bump > maxF) maxF = bump;
      }
      if (maxF > 0) {
        const thr = 0.25 * maxF;
        yLo = 2; yHi = -2;
        for (let j = 0; j < GSs; j++) if (Frow[j] >= thr) {
          const y = yOf(j);
          if (y < yLo) yLo = y;
          if (y > yHi) yHi = y;
        }
        if (!(yLo < yHi)) { yLo = 0.15; yHi = 0.85; }
      }
    }
    const reachJ = [];
    for (let j = 0; j < GSs; j++) {
      const y = yOf(j);
      if (y >= yLo && y <= yHi) reachJ.push(j);
    }
    if (reachJ.length) {
      const midJ = reachJ[(reachJ.length / 2) | 0];
      const crawlers = srcX.map((x, i) => ({ x, y: 0.0, done: false }));
      const snap = (stage, tStep) => {
        frames.push({
          t: tStep, round: tStep, stage,
          edges: edgeList(),
          cells: crawlers.map(c => ({ x: +c.x.toFixed(3), y: +c.y.toFixed(3), settled: c.done })),
          src: srcX.slice(),
          snk: snk.map(s => [+xy[2 * s].toFixed(3), +xy[2 * s + 1].toFixed(3)])
        });
      };
      snap('seek-born', 0);
      const ty = yOf(midJ);
      for (let st = 1; st <= 8; st++) {
        for (let i = 0; i < crawlers.length; i++) {
          const c = crawlers[i];
          if (c.done) continue;
          c.y += 0.12 * (ty - c.y);
          c.x += 0.25 * (srcX[i] - c.x);
          if (Math.abs(c.y - ty) < 0.08) { c.y = ty; c.x = srcX[i]; c.done = true; }
        }
        if (st === 1 || st === 3 || st === 5 || st === 8) snap('seek', st);
      }
      for (const j of reachJ) {
        const y = yOf(j);
        for (const x of srcX) {
          const key = Math.round(x * 200) + ':' + Math.round(y * 200);
          if (used.has(key)) continue;
          used.add(key);
          seeds.push([x, y]);
          roles.push('sheet');
        }
      }
    }
  }

  let field = null;
  if (modeScaffold || modeFrag) field = interpField();

  const nGo = roles.filter(r => r === 'go').length, nNoGo = roles.filter(r => r === 'nogo').length, nSheet = roles.filter(r => r === 'sheet').length;
  const srcConnected = src.map(s => hop[s] < 1e9);
  const srcReport = src.map((s, i) => ({ x: srcX[i], node: s, current: srcCurr[i], connected: hop[s] < 1e9, hop: hop[s] < 1e9 ? hop[s] : null }));
  const mode = modeFrag ? 'frag' : modeScaffold ? 'scaffold' : 'stamp';
  return { seeds, roles, field, frames, info: { mu, decay, Dfloor, ticks, tonic, W, H: Hlat, nCond, nNodes: seeds.length, nGo, nNoGo, nSheet, nSrc: src.length, nSnk: snk.length, method: 'static-kirchhoff', mode, sources: srcReport, nFrames: frames.length } };
}

function applyFluxFate(c, spec, sc) {
  const o = c.o;
  for (let i = 0; i < o.length; i++) o[i] = 0.1;
  for (let k = 0; k < 7; k++) o[k < 6 ? CO.G + k : CO.G6] = 0.5;
  o[CO.DIV] = 0.1; o[CO.DIE] = 0.1; o[CO.MIG] = 0.1;
  o[CO.AXON] = 0.9; o[CO.PLAST] = 0.9; o[CO.BRANCH] = 0.9;
  const role = c.fluxRole || 'sheet';
  const outTags = [], seen = new Set();
  for (const out of (spec.outputs || [])) {
    const tg = out.tag;
    if (tg >= 0 && tg < 8 && !seen.has(tg)) { seen.add(tg); outTags.push(tg); }
  }
  if (role === 'sheet') {
    o[CO.INH] = 0.1; o[CO.THR] = 0.5; o[CO.TOPO] = 0.9; o[CO.RECV] = 0.1; o[CO.PROJ] = 0.1;
    o[CO.T + 1] = 0.9; o[CO.S + 7] = 0.9; o[CO.G + 3] = 0.9;
    // Midline cue (fluxMid / fluxCross; 0 / absent = off, bit-identical).
    // Like netrin/robo: sheet axons are attracted to the midline (chem 0)
    // and, once they have crossed, the existing guideAt rule flips that
    // weight to repulsion. XSYN stays off so ipsilateral synapses can form
    // before the crossing. fluxMid is the G+0 weight (the 0.9 extreme
    // overshot to almost-only-contralateral). fluxCross>0 without fluxMid
    // keeps the old extreme (0.9) for compatibility.
    // fluxLamina also attracts sheet cells toward active sources (chem 2)
    // so neuroblasts settle in sensor reach; it does not name a sense type.
    const mid = sc ? ((sc.fluxMid || 0) > 0 ? +sc.fluxMid : ((sc.fluxCross || 0) > 0 ? 0.9 : 0)) : 0;
    if (mid > 0) o[CO.G + 0] = mid;
    // fluxLamina placement (in fluxLayout) puts sheet cells in sensor reach
    // under each source, on every designed tiling residue. Source attraction
    // is not applied to sheet axons: chem-2 would pull them back toward the
    // eyes and starve the motor-ward projections (seen on 7283 with G+2=0.9).
  } else {
    o[CO.INH] = role === 'nogo' ? 0.9 : 0.1;
    o[CO.THR] = 0.8; o[CO.TOPO] = 0.9; o[CO.RECV] = 0.9; o[CO.PROJ] = 0.9;
    o[CO.T + 7] = 0.9;
    for (const tg of outTags) o[CO.S + tg] = 0.9;
    o[CO.G + 3] = 0.9; o[CO.EM5] = 0.6;
  }
}

function growCell(d, opts) {
  const relayFate = d.sc?.devInhRelay
    ? mulberry32(((opts && opts.seed != null ? opts.seed : d.seed) ^ 0x458bdac3) >>> 0)
    : null;
  if (d.kind === 'regions') return growRegions(d, opts);   // v21 multi-region genome (regions.js)
  opts = opts || {};
  const spec = opts.spec || currentEnv().spec, IN = spec.inputs, OUT = spec.outputs, nIn = IN.length, nOut = OUT.length;
  const t0 = nowMs();
  // v18 (round 19): the development RECORDER (opts.record) is passive: it only copies state, never draws random numbers
  //   or changes a decision, so a recorded growth is bit-identical to an unrecorded one. It stores events / deltas
  //   (cell moves and fate changes, synapse formation and removal, deaths), quantized cell-emitted chemicals per step and
  //   int8 gene-expression histories, plus the post-growth stages (selection, trophic competition, juvenile activity, pruning).
  const rec = opts.record ? { v: 2, deaths: [], fixedChem: null, dynQ: [], dynMax: [], synA: [] } : null;
  const r = mulberry32((opts.seed != null ? opts.seed : d.seed) >>> 0), sc = Object.assign(cellDefaults(), d.sc);
  // R71 (I87 / I80, all off by default, identical when off): sizeF > 1 scales this tissue by an AREA factor relative to its own genes:
  //   grid, coneSpeed and axonLen x sqrt(f), maxCells x f (sizeF 4 on a grid-60 region = the 4xS variant), so a region can be scaled alone;
  //   sizeNorm > 1: size-invariant synaptic scaling (see the normE / normI step); divReach > 1: daughter cells may be placed up to
  //   round(divReach) sites away (proliferation spreads as fast, in sheet units, on a finer grid).
  // R76 sizeCone (global param, 0/undefined = off, bit-identical): scale the EFFECTIVE growth-cone speed max(1, round(coneSpeed)) by sqrt(f), rounded up
  //   instead of the raw gene. A region whose gene is < 1 (striatum 0.5) moves 1 site per step at 1x; without this its scaled speed stays
  //   round(0.5 x sqrt f) = 1 site on a sqrt(f) x finer grid up to f ~ 5, so axons reach 1 / sqrt(f) as far and the output-projecting cells lose
  //   all afferents (afferent survival kills them: seqchoice outputs orphaned at striatum sizeF >= 1.5, R76).
  if (sc.sizeF > 1) { const q = Math.sqrt(sc.sizeF), si = params.scaleInvariant > 0 || sc.scaleInvariant > 0; sc.grid = (sc.grid > 24.5 ? sc.grid : CG) * q; sc.maxCells *= sc.sizeF; sc.coneSpeed = (params.sizeCone > 0 || si) ? Math.ceil(Math.max(1, Math.round(sc.coneSpeed || 1)) * q - 1e-9) : (sc.coneSpeed || 1) * q; sc.axonLen *= q; if (si) { sc.trophMin /= sc.sizeF; sc.divRep = Math.max(sc.divRep || 1, Math.ceil(Math.log2(sc.sizeF))); sc.divReach = Math.max(sc.divReach || 1, Math.ceil(q - 1e-9)); } }
  const GS = sc.grid > 24.5 ? Math.round(sc.grid) : CG, h = 2 / GS, NS = GS * GS, H = CH_H;
  const sx = i => -1 + (i + 0.5) * h, cidx = v => clamp(Math.floor((v + 1) / h), 0, GS - 1);
  // fixed morphogen fields (analytic steady state of diffusion + decay from the sources)
  const lam = d.lam, chem = Array.from({ length: CH_NCHEM }, () => new Float32Array(NS));
  const eyes = spec.cueSources, motors = OUT.map(o => o.pos);
  for (let j = 0; j < GS; j++) for (let i = 0; i < GS; i++) {
    const x = sx(i), y = sx(j), q = j * GS + i;
    chem[0][q] = Math.exp(-Math.abs(x) / lam[0]);
    chem[1][q] = Math.exp(-(1 - y) / lam[1]);
    let e = 0; for (const p of eyes) e = Math.max(e, Math.exp(-Math.hypot(x - p[0], y - p[1]) / lam[2])); chem[2][q] = e;
    let m = 0; for (const p of motors) m = Math.max(m, Math.exp(-Math.hypot(x - p[0], y - p[1]) / lam[3])); chem[3][q] = m;
    chem[6][q] = Math.exp(-Math.abs(y - Y_CENTRAL) / lam[6]);
  }
  if (rec) rec.fixedChem = [0, 1, 2, 3, 6].map(k => Float32Array.from(chem[k]));
  const coneSpeed = Math.max(1, Math.round(sc.coneSpeed || 1));   // v11: growth-cone steps per developmental step (fine grids: same distances in the same time)
  const difBuf = new Float32Array(NS), srcBuf = new Float32Array(NS), Dif = 0.2, kDec = [4, 5].map(c => Dif * (h / lam[c]) ** 2);
  // cells
  const cells = [], occ = new Int32Array(NS).fill(-1); let nAliveCells = 0;   // (v11: counted, not recounted per division)
  const newCell = (i, j, s, parent) => {
    const c = { id: cells.length, i, j, s: Float32Array.from(s), o: new Float32Array(CH_NO), alive: true, neuron: false, cone: null, parent, born: -1 };
    if (rec) c.rec = { moves: [], ev: [], sH: new Int8Array(CH_STEPS * CH_H), died: -1, cause: '', neuronAt: -1, lx: NaN, ly: NaN, lk: -1, s: null, o: null };
    cells.push(c); occ[j * GS + i] = c.id; nAliveCells++; return c;
  };
  // params.cellMirror: bilateral symmetry IMPOSED (every random decision of a left cell is copied,
  // mirrored, to its right twin), otherwise the two sides develop independently (noisy).
  const mirror = !!params.cellMirror, HALF = GS / 2;
  const mi = i => GS - 1 - i;
  // fluxGrow (0 / absent = off, bit-identical): replace start-row seeds with cells on conducting flux paths.
  const fluxOn = (sc.fluxGrow || 0) > 0;
  let fluxPlan = null;
  if (fluxOn) fluxPlan = fluxLayout(spec, sc, r);
  const seedList = fluxOn ? fluxPlan.seeds : d.seeds;
  const fluxRoleAt = new Map();
  if (fluxOn) for (let k = 0; k < fluxPlan.seeds.length; k++) {
    const p = fluxPlan.seeds[k], ii = cidx(mirror ? -Math.abs(p[0]) : p[0]), jj = cidx(p[1]);
    fluxRoleAt.set(jj * GS + ii, fluxPlan.roles[k]);
  }
  for (const p of seedList) {
    const x = mirror ? -Math.abs(p[0]) : p[0], i = cidx(x), j = cidx(p[1]);
    if (occ[j * GS + i] >= 0) continue;
    const c = newCell(i, j, d.s0, -1);
    if (fluxOn) c.fluxRole = fluxRoleAt.get(j * GS + i) || 'sheet';
    if (mirror && occ[j * GS + mi(i)] < 0) { const t = newCell(mi(i), j, d.s0, -1); c.twin = t; t.twin = c; t.isTwin = true; if (fluxOn) t.fluxRole = c.fluxRole; }
  }
  // Settled reach columns may outnumber the default cap; don't immediately
  // starve cells we just planted (flag already on; off path unchanged).
  if (fluxOn && (sc.fluxSettle || 0) > 0 && nAliveCells > sc.maxCells) sc.maxCells = nAliveCells;
  const u = new Float32Array(CH_NIN), sNew = new Float32Array(H), Wg = d.Wg, R = d.R, nRO = Math.min(CH_NO, Math.floor(R.length / (H + 1)));   // (older genomes: missing outputs stay 0 = off)
  const express = (c, tf) => {
    if (fluxOn) {
      applyFluxFate(c, spec, sc);
      if (sc.devInhRelay && c.fluxRole === 'sheet' && c.t18Fate == null) {
        c.t18Fate = relayFate() < 0.20;
        if (c.t18Fate) c.relayInputs = 0;
      }
      if (c.t18Fate) {
        c.o[CO.INH] = 0.9;
        c.o[CO.T + 7] = 0.9;
        c.o[CO.RECV] = 0.9;
      }
      return;
    }
    const q = c.j * GS + c.i;
    for (let k = 0; k < CH_NCHEM; k++) u[k] = Math.min(2, chem[k][q]);
    for (let k = 0; k < H; k++) u[CH_NCHEM + k] = c.s[k];
    u[CH_NCHEM + H] = tf; u[CH_NCHEM + H + 1] = 1;
    for (let g = 0; g < H; g++) { let a = 0; const o = g * CH_NIN; for (let k = 0; k < CH_NIN; k++) a += Wg[o + k] * u[k]; sNew[g] = Math.tanh(a); }
    c.s.set(sNew);
    for (let o = 0; o < nRO; o++) { let a = R[o * (H + 1) + H]; const b = o * (H + 1); for (let k = 0; k < H; k++) a += R[b + k] * sNew[k]; c.o[o] = sigm(a); }
  };
  const fluxGuide = (fluxOn && fluxPlan && fluxPlan.field && fluxPlan.field.length === NS) ? fluxPlan.field : null;
  const fluxGuideW = fluxGuide ? Math.max(0.5, +(sc.fluxScaffold || sc.fluxFrag || 1)) : 0;
  const guideAt = (q, g, crossed) => {          // guidance potential at a grid site
    // Third arg is a repulsion factor r in [0,1] (historically a boolean).
    // r=0 keeps attraction; r=1 is the old immediate flip to -|w| on chem 0.
    // Intermediate r interpolates (Rule 1 delayed switch). Boolean true===1.
    const rFlip = crossed ? Math.min(1, +crossed) : 0;
    let p = 0; for (let k = 0; k < CH_NCHEM; k++) { let w = g[k]; if (k === 0 && rFlip) w = (1 - rFlip) * w - rFlip * Math.abs(w); p += w * chem[k][q]; }
    if (fluxGuide) p += fluxGuideW * fluxGuide[q];
    return p;
  };
  // fluxSwitch (Rule 1): r stays 0 until the tip's laterality x changes sign,
  // then r→1 after delay tau so the tube exits and won't recross. 0/absent = off,
  // bit-identical (immediate flip). Value >1 is tau in cone steps (default 4).
  const switchOn = fluxOn && (sc.fluxSwitch || 0) > 0;
  const switchTau = switchOn ? ((sc.fluxSwitch > 1 ? +sc.fluxSwitch : 4)) : 0;
  const roboR = cn => {
    if (!cn.crossed) return 0;
    if (!switchOn) return 1;
    return Math.min(1, (cn.crossAge || 0) / Math.max(1, switchTau));
  };
  // fluxTroph5 (Rule 5): unconnected sensors emit a seeking field S that
  // hidden axons climb. 0/absent = off, bit-identical.
  const troph5 = fluxOn ? (sc.fluxTroph5 || 0) : 0;
  const seekF = troph5 > 0 ? new Float32Array(NS) : null;
  let recrossN = 0, crossedN = 0, deadEndN = 0, meshN = 0, reachFilled = 0;
  // fluxReach (0/absent = off, bit-identical): unreached output sinks emit a
  // seeking pull on hidden axons that sit downstream of a still-incomplete
  // source. Demand already counts synapses; this rule is about source→sink
  // reach (the 32% hole was proj→motor coverage, not silent sensors).
  const reachOn = fluxOn && (sc.fluxReach || 0) > 0;
  const reachW = reachOn ? +sc.fluxReach : 0;
  const unreachSM = Array.from({ length: nIn }, () => new Uint8Array(nOut));
  const updateReach = () => {
    if (!reachOn) return;
    const adj = new Map();
    const add = (a, b) => { let L = adj.get(a); if (!L) { L = []; adj.set(a, L); } L.push(b); };
    for (const s of syns) {
      const a = s.pre < 0 ? 's' + (-1 - s.pre) : s.pre;
      add(a, typeof s.post === 'number' ? s.post : s.post);
    }
    for (let s = 0; s < nIn; s++) {
      const seen = new Set(), q = ['s' + s]; seen.add('s' + s);
      for (let qi = 0; qi < q.length; qi++) {
        const nb = adj.get(q[qi]); if (!nb) continue;
        for (const v of nb) if (!seen.has(v)) { seen.add(v); q.push(v); }
      }
      for (let m = 0; m < nOut; m++) unreachSM[s][m] = seen.has('m' + m) ? 0 : 1;
    }
  };
  const neededMotors = (cellId) => {
    const need = new Uint8Array(nOut);
    if (!reachOn) return need;
    for (const s of syns) if (s.pre < 0 && s.post === cellId) {
      const si = -1 - s.pre;
      for (let m = 0; m < nOut; m++) if (unreachSM[si][m]) need[m] = 1;
    }
    return need;
  };
  const sourceIncomplete = (cellId) => {
    const n = neededMotors(cellId);
    for (let m = 0; m < nOut; m++) if (n[m]) return true;
    return false;
  };
  const ZERO_G = new Array(CH_NCHEM).fill(0);
  const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
  const DREP = sc.divRep > 1 ? Math.round(sc.divRep) : 1;   // R71 divRep (I80): divisions per dividing cell per developmental step
  const DR = sc.divReach > 1 ? Math.round(sc.divReach) : 1, NDIV = DR > 1 ? [] : N8;   // R71: division placement neighbourhood
  if (DR > 1) for (let b2 = -DR; b2 <= DR; b2++) for (let a2 = -DR; a2 <= DR; a2++) if (a2 || b2) NDIV.push([a2, b2]);
  const synSet = new KeySet(), syns = [];      // {pre (cell id or 'sensor index'), post, w, plastic, t}   (R66: typed hash set, same membership as a Set)
  // sensor growth cones (fixed behaviour: grow straight back, fixed tags)
  const cones = [];
  const sensorCone = (inputIdx, x, y, tag) => cones.push({ sensor: true, pre: -1 - inputIdx, x, y, dx: 0, dy: -1, len: 0, maxLen: Math.round((fluxGuide ? Math.max(sc.eyeReach, 1.8) : sc.eyeReach) / h),
    nsyn: 0, maxSyn: 1e9, tag, g: [0, -1, 0, 0, 0, 0, 0], crossed: false, side: 0, rad: sc.rIn, path: rec ? [x, y, 0] : null, done: false, started: false });
  // sensor axons start where the spec puts them (in spec.coneOrder: the order matters for the noise stream);
  // channels with ownRng draw their noise from a separate stream (added later without disturbing old genomes)
  const rgOwn = mulberry32(((opts.seed != null ? opts.seed : d.seed) ^ 0x5bd1e995) >>> 0);
  // opt-in plan constant uniformTile (absent / 0 = off, bit-identical):
  //   1: evenly tiles all nIn sensor channels by index across [-0.92, +0.92] with uniform tag 1
  //   2: uses generic spec positions IN[i].at[0] with uniform tag 1 and laminar separation by IN[i].group
  const uTileMode = sc.uniformTile > 1.5 ? 2 : sc.uniformTile > 0.5 ? 1 : 0;
  const fExcl = uTileMode === 0 && (sc.fluxExcl || 0) > 0;
  const uTile = uTileMode > 0 || fExcl, uInX = i => nIn <= 1 ? 0 : -0.92 + 1.84 * i / (nIn - 1);
  const uGroups = uTileMode === 2 ? [] : null;
  const uInGrp = uTileMode === 2 ? IN.map(c => { let k = uGroups.indexOf(c.group); if (k < 0) { k = uGroups.length; uGroups.push(c.group); } return k; }) : null;
  const uNGrp = uGroups ? Math.max(1, uGroups.length) : 1;
  for (const i of spec.coneOrder) { const c = IN[i]; sensorCone(i, uTileMode === 1 ? uInX(i) : c.at[0], uTile ? 1 : c.at[1], uTile ? 1 : c.tag); if (c.ownRng) cones[cones.length - 1].rng = rgOwn; }
  if (mirror) {   // sensor twins (spec 'mirror'); midline sensors get no sideways noise
    const byIdx = new Map(cones.map(c => [-1 - c.pre, c]));
    IN.forEach((c, i) => { if (c.mirror != null && c.mirror > i) { const a = byIdx.get(i), b = byIdx.get(c.mirror); a.twin = b; b.isTwin = true; }
                           if (c.midline) byIdx.get(i).midline = true; });
  }
  // topographic labels (gene TOPO, width sc.topoW)
  const recvOn = sc.plastRecv > 0.5;
  const topoOn = sc.topoW > 0.005, inLabel = IN.map((c, i) => uTileMode === 1 ? uInX(i) : (uTileMode === 2 || fExcl) ? c.at[0] : (c.topo != null ? c.topo : c.at[0])), outLabel = OUT.map(c => c.topo != null ? c.topo : c.pos[0]);
  const topoMatch = (a, b) => Math.exp(-(((a - b) / sc.topoW) ** 2));
  const snapLabels = uTileMode === 1 ? inLabel.slice() : (uTileMode === 2 || fExcl) ? Array.from(new Set(inLabel)) : IN.filter(c => c.topo != null).map(c => c.topo);
  // v20 plan constant topoOut (not mutated; absent = off): labels also snap to the OUTPUT labels, so action columns form under
  // every output even where no input channel sits (actor of plan rewardK: K arms, C contexts)
  if (!uTile && sc.topoOut > 0.5) for (const c of OUT) if (c.topo != null && !snapLabels.includes(c.topo)) snapLabels.push(c.topo);
  const cellLabel = (x, isOutProj) => {
    if (uTile && isOutProj && outLabel.length) { let b = outLabel[0]; for (const l of outLabel) if (Math.abs(l - x) < Math.abs(b - x)) b = l; return b; }
    if (sc.topoSnap <= 0.5 || !snapLabels.length) return x; let b = snapLabels[0]; for (const l of snapLabels) if (Math.abs(l - x) < Math.abs(b - x)) b = l; return b; };
  const outOrder = OUT.map((o, m) => m), outMirror = OUT.map((o, m) => o.mirror != null ? o.mirror : m);
  // hunger / request state (genes hunger, request; UI toggles params.cellHunger, params.cellRequest)
  const hungOn = sc.hunger > 0 && params.cellHunger !== false, reqOn = sc.request > 0 && params.cellRequest !== false;
  const needOut = new Float32Array(nOut), outIn = new Int32Array(nOut), needIn = new Float32Array(nIn);
  const req = new Float32Array(nOut), elig = new Map(), reqQueue = [], pairs = (spec.juvenile && spec.juvenile.pairs) || null;
  const rgReq = mulberry32(((opts.seed != null ? opts.seed : d.seed) ^ 0x3c6ef372) >>> 0);
  const reqInputs = spec.juvenile ? [].concat(...spec.juvenile.waves) : [];
  let hungerSyn = 0;
  const demOn = sc.demand > 0 && params.cellDemand !== false, dT = Math.max(1, sc.demandTarget || 3);
  let demLive = false;   // v27: demand switches on at tf >= demandStart (after tag-guided wiring had its chance)
  const defOut = m => demOn && demLive ? Math.max(0, 1 - outIn[m] / dT) : 0;
  let demandSyn = 0, defLeft = () => { for (let m = 0; m < nOut; m++) if (outIn[m] < dT) return true; return false; };
  const pullOf = (cn, m) => (hungOn ? sc.hunger * Math.min(2, needOut[m]) : 0) + (reqOn && !cn.sensor ? sc.request * (elig.get(cn.pre) || 0) * req[m] : 0);
  const motBox = [Math.min(...motors.map(p => p[0])), Math.max(...motors.map(p => p[0])), Math.min(...motors.map(p => p[1])), Math.max(...motors.map(p => p[1]))];
  const masks = new Map(), reachMask = (rad, rr) => { let m = masks.get(rad); if (m) return m;   // v11: offsets that can be within rad
    m = new Uint8Array((2 * rr + 1) ** 2); const rh = rad / h;
    for (let a = -rr; a <= rr; a++) for (let b = -rr; b <= rr; b++) { const ea = Math.max(0, Math.abs(a) - 0.5), eb = Math.max(0, Math.abs(b) - 0.5);
      m[(a + rr) * (2 * rr + 1) + b + rr] = ea * ea + eb * eb <= rh * rh * 1.0001 + 1e-9 ? 1 : 0; }
    masks.set(rad, m); return m; };
  // fluxValence (Rule 7): innate receptor-class prior, never a food/poison name
  // in the routing rule. approach=+1, avoid=-1, untagged=0.
  // Prior (stated in the writeup for Travis to judge): wall, poison, and bump
  // are avoid; food and tonic are approach; gyro is untagged.
  const valenceOn = fluxOn && (sc.fluxValence || 0) > 0;
  const antiOn = fluxOn && (sc.fluxAnti || 0) > 0;
  const recClass = new Int8Array(nIn);
  if (valenceOn || antiOn) {
    for (let i = 0; i < nIn; i++) {
      const grp = (IN[i].group || '');
      if (grp === 'eye-wall' || grp === 'eye-poison' || grp === 'bump') recClass[i] = -1;
      else if (grp === 'eye-food' || grp === 'tonic') recClass[i] = 1;
    }
  }
  const antiSig = antiOn && sc.fluxAnti > 0.05 && sc.fluxAnti !== 1 ? +sc.fluxAnti : 0.5;

  const tension = sc.devTension > 0;
  const capture = sc.devDendCapture > 0;
  const mechanics = {retractions: 0, retractedLength: 0, captures: 0, survivingCaptures: 0};
  function retract(cn, t) {
    if (!cn.len || cn.sensor || cn.retracted) return;
    const cell = cells[cn.pre];
    const anchor = cn.anchors?.findLast(contact => typeof contact.post !== 'number' || cells[contact.post].alive);
    if (!cn.done && anchor === cn.anchors?.at(-1)) return;
    // A stopped or detached distal segment contracts toward the last living contact.
    const x = anchor?.x ?? sx(cell.i), y = anchor?.y ?? sx(cell.j);
    const length = Math.hypot(cn.x - x, cn.y - y);
    if (length > 1e-9) {
      cn.x = x; cn.y = y;
      cn.dx = cn.dy = 0;
      mechanics.retractions++;
      mechanics.retractedLength += length;
      if (cn.path) cn.path.push(x, y, t);
    }
    cn.retracted = cn.done;
    if (cn.anchors && anchor !== cn.anchors.at(-1)) {
      cn.anchors.length = anchor ? cn.anchors.indexOf(anchor) + 1 : 0;
    }
  }
  const tryTargets = (cn, t) => {
    const ci = cidx(cn.x), cj = cidx(cn.y), rr = Math.ceil(cn.rad / h), preCell = cn.sensor ? null : cells[cn.pre];
    const S = cn.sensor ? null : preCell.o;
    const topoPre = topoOn && preCell && preCell.o[CO.TOPO] > 0.5, sLab = cn.sensor ? inLabel[-1 - cn.pre] : 0;
    const rad2hi = cn.rad * cn.rad * (1 + 1e-9), rad2lo = cn.rad * cn.rad * (1 - 1e-9);
    const make = (postKey, score, postCell, needy) => {
      const relayExc = postCell && postCell.relayInputs != null && preCell
        && preCell.o[CO.INH] <= 0.5 && preCell.o[CO.PLAST] > 0.5;
      if (relayExc && postCell.relayInputs >= 6) return;
      if ((valenceOn || antiOn) && cn.sensor && postCell) {
        const cls = recClass[-1 - cn.pre];
        if (cls && postCell.stream && postCell.stream !== cls) return; // mutual exclusion
        if (cls && !postCell.stream) postCell.stream = cls;
      }
      const key = (cn.pre + nIn) * 65536 + (typeof postKey === 'number' ? postKey : 65000 + +postKey.slice(1)); if (synSet.has(key)) return; synSet.add(key);   // numeric key (v11; was 'pre:post')
      if (needy) { score = Math.max(score, sc.theta); if (needy === 'd') demandSyn++; else hungerSyn++; }    // admitted through relaxed matching: normal strength
      let w, plastic;
      if (cn.sensor) { w = (sc.wDiffuse > 0 && IN[-1 - cn.pre].diffuse ? sc.wDiffuse : sc.wIn) * score;   // v20 plan constant wDiffuse (absent = wIn): weight of broadcast (diffuse) inputs
        plastic = postCell && !recvOn ? postCell.o[CO.PLAST] > 0.5 : false; }
      else {
        let pf = 1;
        const oppRef = Math.abs(sc.oppSurround || 0) > 1.5;
        if (recvOn && preCell.o[CO.PLAST] > 0.5 && postCell) {
          const isR = postCell.o[CO.RECV] > 0.5, isRefProj = oppRef && !isR && postCell.o[CO.PROJ] > 0.5;
          if (sc.oppSurround && (oppRef ? isRefProj : isR)) {
            const dx = preCell.topo - postCell.topo, sw = sc.oppSurroundW > 0 ? sc.oppSurroundW : 0.5, g0 = Math.exp(-((dx / sw) ** 2));
            const center = (sc.oppSurround > 0) !== (postCell.o[CO.INH] > 0.5);
            pf *= Math.max(1e-3, center ? g0 : 1 - g0);
          }
          if (sc.topoProj > 0 && isR) {
            const dx = preCell.topo - postCell.topo;
            pf *= Math.max(1e-3, Math.exp(-((dx / sc.topoProj) ** 2)));
          }
        }
        w = sc.wHid * score * pf * (preCell.o[CO.INH] > 0.5 ? -1 : 1);
        plastic = preCell.o[CO.PLAST] > 0.5 && (!recvOn || (!!postCell && postCell.o[CO.RECV] > 0.5));
      }
      syns.push(cn.fibre ? { pre: cn.pre, post: postKey, w, plastic, t, fibre: true } : { pre: cn.pre, post: postKey, w, plastic, t }); cn.nsyn++;
      if (relayExc && plastic) postCell.relayInputs++;

      if (capture && postCell) postCell.captureDegree = (postCell.captureDegree || 0) + 1;
      if (tension && !cn.sensor) (cn.anchors ||= []).push({post: postKey, x: cn.x, y: cn.y});
      if (typeof postKey === 'string' && w > 0) outIn[+postKey.slice(1)]++;
      if (rec) { syns[syns.length - 1].ri = rec.synA.length / 7; rec.synA.push(cn.pre, typeof postKey === 'number' ? postKey : -1 - +postKey.slice(1), t, cn.x, cn.y, w, plastic ? 1 : 0); }
    };
    if (!(cn.proj || (cn.xsyn && !cn.crossed)))   // (such cones make no synapses on cells; v11: the scan is skipped)
    for (let dj = -rr, mq = 0, mask = reachMask(cn.rad, rr); dj <= rr && cn.nsyn < cn.maxSyn; dj++) { mq = (dj + rr) * (2 * rr + 1);
      for (let dd = -rr; dd <= rr && cn.nsyn < cn.maxSyn; dd++) {
      if (!mask[mq + dd + rr]) continue;   // site certainly out of reach
      const di = cn.isTwin ? -dd : dd, i = ci + di, j = cj + dj; if (i < 0 || j < 0 || i >= GS || j >= GS) continue;
      const id = occ[j * GS + i]; if (id < 0) continue; const c = cells[id];
      if (cn.proj || (cn.xsyn && !cn.crossed)) break;
      if (!c.neuron || (!cn.sensor && id === cn.pre)) continue;
      { const ex = sx(i) - cn.x, ey = sx(j) - cn.y, d2 = ex * ex + ey * ey;   // squared-distance prefilter; exact hypot only near the edge
        if (d2 > rad2hi || (d2 >= rad2lo && Math.hypot(ex, ey) > cn.rad)) continue; }
      let score;
      if (uTileMode === 2 && cn.sensor && (j % uNGrp) !== uInGrp[-1 - cn.pre]) continue;
      if (cn.sensor) score = c.o[tagOut(cn.tag)];
      else { const co = c.o; score = 0; for (let k = 0; k < 8; k++) score += S[CO.S + k] * co[CO.T + k];
        if (S[CO.S8] > 0.05) score += S[CO.S8] * co[CO.T8]; }
      if (topoOn && c.o[CO.TOPO] > 0.5 && ((cn.sensor && !IN[-1 - cn.pre].diffuse) || topoPre) && !(recvOn && !cn.sensor && S[CO.PLAST] > 0.5 && (c.o[CO.RECV] > 0.5 || (Math.abs(sc.oppSurround || 0) > 1.5 && c.o[CO.PROJ] > 0.5))) && !(cn.fibre && c.o[CO.CLAW] > 0.5)) score *= topoMatch(cn.sensor ? sLab : preCell.topo, c.topo);   // both sides carry labels
      if (antiOn || valenceOn) {
        const cls = cn.sensor ? recClass[-1 - cn.pre] : ((preCell && preCell.stream) || 0);
        if (cls) {
          const xp = cn.x, xo = sx(i);
          // Rule 3: approach matches laterality (ipsi); avoid anti-matches (contra).
          if (cls === 1) score *= Math.exp(-((xp - xo) * (xp - xo)) / (2 * antiSig * antiSig));
          else if (cls === -1) score *= Math.exp(-((xp + xo) * (xp + xo)) / (2 * antiSig * antiSig));
        }
        // Rule 7 Go/NoGo preference only on projectors (sheet first-hop is not a valence post).
        if (valenceOn && cn.sensor && c.o[CO.PROJ] > 0.5) {
          const cls = recClass[-1 - cn.pre];
          if (cls === 1 && c.o[CO.INH] > 0.5) score *= 0.3;
          else if (cls === -1 && c.o[CO.INH] <= 0.5) score *= 0.3;
        }
        // Rule 3 at the commissural hop (pre is hidden, post is a projector): avoid anti-matches.
        // Sensor→sheet stays local (already biased by exp(-(xp-xo)^2) for approach; for avoid
        // we do not anti-match onto the lamina, which would silence ipsilateral first hops).
        if (antiOn && !cn.sensor && c.o[CO.PROJ] > 0.5) { /* already applied general anti/match above */ }
        if (antiOn && cn.sensor) {
          // undo contra anti-match on lamina: restore a local (ipsi) preference for first hop
          const cls = recClass[-1 - cn.pre];
          const xp = cn.x, xo = sx(i);
          if (cls === -1) {
            const anti = Math.exp(-((xp + xo) * (xp + xo)) / (2 * antiSig * antiSig));
            const match = Math.exp(-((xp - xo) * (xp - xo)) / (2 * antiSig * antiSig));
            if (anti > 1e-9) score *= match / anti;
          }
        }
      }
      if (score > sc.theta) make(id, score, c);
      else if (cn.sensor && demOn && demLive && cn.nsyn < dT && score > sc.theta * (1 - Math.min(1, (sc.demandRelax || 0) * (1 - cn.nsyn / dT)))) make(id, score, c, 'd');
      else if (cn.sensor && hungOn && needIn[-1 - cn.pre] > 0 && score > sc.theta * (1 - Math.min(1, sc.hungerRelax * needIn[-1 - cn.pre]))) make(id, score, c, true);
    } }

    if (capture && !cn.sensor && !(cn.xsyn && !cn.crossed) &&
        (cn.captureCount || 0) < 6) {
      const x = cn.segmentX, y = cn.segmentY;
      const dx = cn.x - x, dy = cn.y - y;
      const norm = dx * dx + dy * dy;
      const radius = 3 * h;
      const angle = t * 2.399963229728653;
      const ux = Math.cos(angle), uy = Math.sin(angle);
      const reach = 5;
      for (let j = Math.max(0, cj - reach); j <= Math.min(GS - 1, cj + reach); j++) {
        for (let i = Math.max(0, ci - reach); i <= Math.min(GS - 1, ci + reach); i++) {
          const id = occ[j * GS + i], target = cells[id];
          if (!target?.alive || !target.neuron || id === cn.pre ||
              (target.captureDegree || 0) >= 8 || (cn.captureCount || 0) >= 6) continue;
          const key = (cn.pre + nIn) * 65536 + id;
          if (synSet.has(key)) continue;
          const rProbe = radius / (1 + (target.captureDegree || 0) / 4);
          // Probe tips sweep in opposite directions, with reach set by local input degree.
          for (const side of [-1, 1]) {
            const px = sx(i) + side * rProbe * ux, py = sx(j) + side * rProbe * uy;
            const along = norm ? clamp(((px - x) * dx + (py - y) * dy) / norm, 0, 1) : 0;
            if (Math.hypot(px - x - along * dx, py - y - along * dy) > 0.55 * h) continue;
            synSet.add(key);
            const w = sc.wHid * sc.theta * (S[CO.INH] > 0.5 ? -1 : 1);
            syns.push({pre: cn.pre, post: id, w, plastic: S[CO.PLAST] > 0.5, t, capture: true});
            if (rec) {
              syns.at(-1).ri = rec.synA.length / 7;
              rec.synA.push(cn.pre, id, t, px, py, w, S[CO.PLAST] > 0.5 ? 1 : 0);
            }
            if (tension) (cn.anchors ||= []).push({post: id, x: x + along * dx, y: y + along * dy});
            target.captureDegree = (target.captureDegree || 0) + 1;
            cn.captureCount = (cn.captureCount || 0) + 1;
            mechanics.captures++;
            break;
          }
        }
      }
    }
    const Rm = Math.max(cn.rad, 0.2) * (1 + 1e-9);   // v11: skip the output scan when every output is certainly out of reach
    if (!cn.sensor && !cn.coll && !(cn.xsyn && !cn.crossed) && !(cn.y - motBox[3] > Rm || motBox[2] - cn.y > Rm || cn.x - motBox[1] > Rm || motBox[0] - cn.x > Rm))
    for (const m of (cn.isTwin ? outMirror : outOrder)) { if (cn.nsyn >= cn.maxSyn) break;    // fixed output targets (seek tag = output's tag)
      { const ex = motors[m][0] - cn.x, ey = motors[m][1] - cn.y, d2 = ex * ex + ey * ey, R = Math.max(cn.rad, 0.2);   // squared prefilter (v11)
        if (d2 > R * R * (1 + 1e-9) || (d2 >= R * R * (1 - 1e-9) && Math.hypot(ex, ey) > R)) continue; }
      let score = S[CO.S + OUT[m].tag] * (topoPre ? topoMatch(preCell.topo, outLabel[m]) : 1);
      if (valenceOn && preCell) {
        const cls = preCell.stream || 0;
        const mx = motors[m][0], cx = cn.x;
        const same = (Math.sign(mx) === Math.sign(cx)) || Math.abs(cx) < h || Math.abs(mx) < 0.05;
        if (cls === 1) score *= same ? 1.6 : 0.4;              // approach: same-side motor
        else if (cls === -1) {                                  // avoid: opposite motor, or inhibit same side
          if (preCell.o[CO.INH] > 0.5) score *= same ? 1.6 : 0.4;
          else score *= same ? 0.4 : 1.6;
        }
      }
      if (score > sc.theta) { make('m' + m, score, null); continue; }
      if ((hungOn || reqOn) && S[CO.INH] <= 0.5) {                  // needy / requesting output: relaxed matching (excitatory axons only)
        const relax = Math.min(1, (hungOn ? sc.hungerRelax * needOut[m] : 0) + (reqOn ? Math.min(1, sc.request * (elig.get(cn.pre) || 0) * req[m]) : 0));
        if (relax > 0 && score > sc.theta * (1 - relax)) { make('m' + m, score, null, true); continue; }
      }
      if (demOn && S[CO.INH] <= 0.5) { const dr = Math.min(1, (sc.demandRelax || 0) * defOut(m)); if (dr > 0 && score > sc.theta * (1 - dr)) make('m' + m, score, null, 'd'); }
      if (reachOn && neededMotors(cn.pre)[m] && score > sc.theta * 0.2) { make('m' + m, Math.max(score, sc.theta), null, 'd'); reachFilled++; }
    }
  };
  const growCone = (cn, t, nx, ny) => {
    const ci = cidx(cn.x), cj = cidx(cn.y), q = cj * GS + ci;
    const P = (i, j) => guideAt(clamp(j, 0, GS - 1) * GS + clamp(i, 0, GS - 1), cn.g, roboR(cn));
    let gx = (P(ci + 1, cj) - P(ci - 1, cj)) / 2, gy = (P(ci, cj + 1) - P(ci, cj - 1)) / 2;
    if (ci === 0 || ci === GS - 1) gx *= 2; if (cj === 0 || cj === GS - 1) gy *= 2;
    const gn = Math.hypot(gx, gy);
    let dx = cn.dx * 0.4, dy = cn.dy * 0.4;
    if (gn > 1e-6) { dx += 0.6 * gx / gn; dy += 0.6 * gy / gn; }
    // Rule 5 seeking field: hidden axons (not the silent sensor's own cone,
    // which already sits at the peak) climb S so tissue meets unconnected sources.
    if (seekF && !cn.sensor) {
      const Sij = (i, j) => seekF[clamp(j, 0, GS - 1) * GS + clamp(i, 0, GS - 1)];
      let sx_ = (Sij(ci + 1, cj) - Sij(ci - 1, cj)) / 2, sy_ = (Sij(ci, cj + 1) - Sij(ci, cj - 1)) / 2;
      if (ci === 0 || ci === GS - 1) sx_ *= 2; if (cj === 0 || cj === GS - 1) sy_ *= 2;
      const sn = Math.hypot(sx_, sy_);
      if (sn > 1e-6) { dx += troph5 * 0.5 * sx_ / sn; dy += troph5 * 0.5 * sy_ / sn; }
    }
    dx += nx; dy += ny;
    if (cn.bifPending && chem[cn.bifChem || 5][q] >= (cn.bifChem === 4 && sc.bifAt4 > 0 ? sc.bifAt4 : sc.bifAt)) {   // (v11: bifAt4 = own threshold for BIF4 axons)   // arrived in the target layer: T-shaped split into two parallel fibres
      cn.bifPending = false; cn.bif = -1; cn.nsyn = 0; cn.fibre = true; cn.maxSyn = 1e9; cn.maxLen = cn.len + Math.round(sc.axonLen);
      if (cn.xsyn) cn.crossed = true;   // v10: a commissural (XSYN) axon with a delayed split makes its first synapses on its fibres
      const c2 = Object.assign({}, cn, { bif: 1, path: cn.path ? [cn.x, cn.y, t] : null }); cones.push(c2);
    }
    if (cn.bif) dx += cn.bif;                    // bifurcated branch: keeps running along x
    if ((hungOn || reqOn) && !cn.sensor && !cn.coll && cells[cn.pre].o[CO.INH] <= 0.5) {   // attraction to needy / requesting outputs
      for (let m = 0; m < nOut; m++) { const a = pullOf(cn, m); if (a <= 0) continue;
        const ex = motors[m][0] - cn.x, ey = motors[m][1] - cn.y, dd = Math.hypot(ex, ey) || 1e-6, f = a * Math.exp(-dd / sc.hungerLam) / dd;
        dx += f * ex; dy += f * ey; }
    }
    if (demOn && !cn.sensor && !cn.coll && cells[cn.pre].o[CO.INH] <= 0.5) {   // v27: climb the demand attractant of under-connected outputs
      for (let m = 0; m < nOut; m++) { const a = sc.demand * defOut(m); if (a <= 0) continue;
        const ex = motors[m][0] - cn.x, ey = motors[m][1] - cn.y, dd = Math.hypot(ex, ey) || 1e-6, f = a * Math.exp(-dd / (sc.demandLam || 0.4)) / dd;
        dx += f * ex; dy += f * ey; }
    }
    // fluxReach: climb toward output sinks that this axon\'s upstream sources still cannot reach.
    if (reachOn && !cn.sensor && !cn.coll) {
      const need = neededMotors(cn.pre);
      for (let m = 0; m < nOut; m++) if (need[m]) {
        const ex = motors[m][0] - cn.x, ey = motors[m][1] - cn.y, dd = Math.hypot(ex, ey) || 1e-6;
        const f = reachW * Math.exp(-dd / (sc.demandLam || 0.4)) / dd;
        dx += f * ex; dy += f * ey;
      }
    }
    if (tension) retract(cn, t);
    const n = Math.hypot(dx, dy) || 1; cn.dx = dx / n; cn.dy = dy / n;
    const L = cn.sensor ? h : 1.5 * h;
    if (capture) { cn.segmentX = cn.x; cn.segmentY = cn.y; }
    cn.x = clamp(cn.x + cn.dx * L, -1 + h / 2, 1 - h / 2); cn.y = clamp(cn.y + cn.dy * L, -1 + h / 2, 1 - h / 2);
    {
      const was = cn.crossed;
      if (!cn.crossed && cn.side !== 0 && Math.sign(cn.x) === -cn.side && Math.abs(cn.x) > h / 2) { cn.crossed = true; cn.crossAge = 0; }
      if (cn.crossed) cn.crossAge = (cn.crossAge || 0) + 1;
      if (was && cn.side && Math.sign(cn.x) === cn.side && Math.abs(cn.x) > h / 2) { if (!cn.recrossed) { cn.recrossed = true; recrossN++; } }
    }
    cn.len++; if (cn.path) cn.path.push(cn.x, cn.y, t);
    tryTargets(cn, t);
    if (cn.nsyn >= cn.maxSyn) cn.done = true;
    else if (cn.len >= cn.maxLen) {
      if (!cn.sensor && cn.nsyn === 0 && sc.satisfy >= 1 && !cn.extended) { cn.extended = true; cn.maxLen = Math.round(cn.maxLen * sc.satisfy); if (cn.len >= cn.maxLen) cn.done = true; }
      else if (demOn && !cn.extended && !cn.coll && demLive && (cn.sensor ? cn.nsyn < dT : cn.nsyn === 0 && defLeft())) { cn.extended = true; cn.maxLen += Math.round(cn.maxLen * Math.min(1, sc.demand)); }   // v27: unpartnered source keeps exploring while demand remains
      else if (cn.sensor && hungOn && cn.nsyn < sc.hungerTarget && !cn.extended) { cn.extended = true; cn.maxLen += Math.round(cn.maxLen * Math.min(1, sc.hunger)); }   // under-used sensor keeps growing
      else if (reachOn && !cn.sensor && sourceIncomplete(cn.pre) && !cn.reachExt) {
        cn.reachExt = true; cn.maxLen += Math.round(Math.max(8, cn.maxLen * 0.5)); cn.maxSyn += 6; cn.done = false;
      }
      else cn.done = true;
    }
    if (tension && cn.done) retract(cn, t);
  };
  const kill = (c, t, cause) => { if (c.alive) nAliveCells--; c.alive = false; occ[c.j * GS + c.i] = -1; if (c.cone) c.cone.done = true;
    if (rec) { rec.deaths.push({ id: c.id, t, cause, x: sx(c.i), y: sx(c.j) }); c.rec.died = t; c.rec.cause = cause; c.rec.s = Float32Array.from(c.s); c.rec.o = Float32Array.from(c.o); } };
  const T = CH_STEPS; let apoptosis = 0;
  const prep = cn => { if (cn.done) return false;
      if (!cn.sensor) { const c = cells[cn.pre]; if (!c.alive) { cn.done = true; return false; }
        if (cn.coll) return true;
        const G = cn.gOwn === cn.g && cn.g ? cn.g : (cn.gOwn = cn.g = new Array(CH_NCHEM)); for (let k = 0; k < CH_NCHEM; k++) G[k] = guideW(c.o, k); if (!cn.fibre) cn.maxSyn = 1 + Math.floor(c.o[CO.BRANCH] * sc.branchMax); }
      return true; };
  for (let t = 0; t < T; t++) {
    const tf = t / T;
    const order = cells.filter(c => c.alive);
    for (const c of order) express(c, tf);
    const nAlive = () => nAliveCells;
    const freeSite = (i, j) => i >= 0 && j >= 0 && i < GS && j < GS && occ[j * GS + i] < 0 && (!mirror || (i < HALF && occ[j * GS + mi(i)] < 0));
    const moveTo = (c, i, j) => { occ[c.j * GS + c.i] = -1; c.i = i; c.j = j; occ[j * GS + i] = c.id; };
    for (const c of order) {
      if (!c.alive || c.neuron || c.isTwin) continue;        // twins copy their left partner's decisions
      const o = c.o, tw = mirror ? c.twin : null;
      if (o[CO.DIE] > 0.5 && r() < (o[CO.DIE] - 0.5)) { kill(c, t, 'apoptosis'); apoptosis++; if (tw && tw.alive) { kill(tw, t, 'apoptosis'); apoptosis++; } continue; }
      if (o[CO.DIV] > 0.5 && r() < sc.pDiv * (o[CO.DIV] - 0.5) * 2 && nAlive() < sc.maxCells) {
        for (let rep = 0; rep < DREP; rep++) {   // R71 divRep: a dividing cell may divide up to divRep times per developmental step (1 = as before)
        if (rep > 0 && !(r() < sc.pDiv * (o[CO.DIV] - 0.5) * 2 && nAlive() < sc.maxCells)) break;
        const free = NDIV.map(([a, b]) => [c.i + a, c.j + b]).filter(([i, j]) => freeSite(i, j));
        if (free.length) {
          const [i, j] = free[(r() * free.length) | 0], noise = Array.from({ length: H }, (_, k) => k < 8 ? gauss(r) * 0.02 : 0);   // (8: keeps old genomes' random stream)
          const dc = newCell(i, j, c.s, c.id); dc.born = t; for (let k = 0; k < H; k++) dc.s[k] += noise[k];
          if (tw && tw.alive) { const dt = newCell(mi(i), j, tw.s, tw.id); dt.born = t; for (let k = 0; k < H; k++) dt.s[k] += noise[k]; dc.twin = dt; dt.twin = dc; dt.isTwin = true; }
        } else break; }
      } else if (o[CO.MIG] > 0.5) {
        const g = []; for (let k = 0; k < CH_NCHEM; k++) g.push(guideW(o, k));
        let best = null, bp = guideAt(c.j * GS + c.i, g, false);
        for (const [a, b] of N8) { const i = c.i + a, j = c.j + b; if (!freeSite(i, j)) continue;
          const p = guideAt(j * GS + i, g, false); if (p > bp) { bp = p; best = [i, j]; } }
        if (best) { moveTo(c, best[0], best[1]); if (tw && tw.alive) moveTo(tw, mi(best[0]), best[1]); }
      }
      if (o[CO.AXON] > 0.5) for (const n of (tw && tw.alive ? [c, tw] : [c])) {   // become a neuron (post-mitotic) and sprout an axon
        n.neuron = true;
        const x = sx(n.i), y = sx(n.j);
        n.cone = { sensor: false, proj: n.o[CO.PROJ] > 0.5, xsyn: n.o[CO.XSYN] > 0.5, pre: n.id, x, y, dx: 0, dy: 0, len: 0, maxLen: Math.round(sc.axonLen), nsyn: 0, maxSyn: 1 + Math.floor(n.o[CO.BRANCH] * sc.branchMax),
                   tag: -1, g: null, crossed: false, side: Math.sign(x) || 1, rad: sc.rSyn, path: rec ? [x, y, t] : null, done: false, isTwin: !!n.isTwin };
        cones.push(n.cone); n.topo = cellLabel(x, n.o[CO.RECV] > 0.5 || (Math.abs(sc.oppSurround || 0) > 1.5 && n.o[CO.PROJ] > 0.5));
        if (n.o[CO.BIF] > 0.5 && sc.bifAt > 0 && n.o[CO.BIF4] > 0.5 && guideW(n.o, 4) > 0) { n.cone.bifPending = true; n.cone.bifChem = 4; }   // splits on arrival in signal A (v10)
        else if (n.o[CO.BIF] > 0.5 && sc.bifAt > 0 && guideW(n.o, 5) > 0) n.cone.bifPending = true;   // splits on arrival (v9)
        else if (n.o[CO.BIF] > 0.5) {                            // bifurcating axon: a second branch, both run along x
          n.cone.bif = n.isTwin ? 1 : -1; n.cone2 = Object.assign({}, n.cone, { bif: -n.cone.bif, path: rec ? [x, y, t] : null }); cones.push(n.cone2);
        }
        const nColl = Math.min(4, Math.floor(n.o[CO.COLL] * 5)), cLen = 2 + Math.round(n.o[CO.CLEN] * 10);
        for (let b = 0; b < nColl; b++) {                        // local axon collaterals (random directions, no guidance)
          const a = r() * Math.PI * 2;
          cones.push({ sensor: false, coll: true, pre: n.id, x, y, dx: Math.cos(a), dy: Math.sin(a), len: 0, maxLen: cLen, nsyn: 0, maxSyn: 1 + Math.floor(n.o[CO.BRANCH] * sc.branchMax),
                       tag: -1, g: ZERO_G, crossed: false, side: Math.sign(x) || 1, rad: sc.rSyn, path: rec ? [x, y, t] : null, done: false, isTwin: false });
        }
      }
      if (tw && c.cone && tw.cone) { c.cone.twin = tw.cone; if (c.cone2 && tw.cone2) c.cone2.twin = tw.cone2; }
    }
    // cell-emitted chemicals: sources + explicit diffusion/decay
    for (let ch = 4; ch <= 5; ch++) {
      const c4 = chem[ch], src = srcBuf.fill(0), oi = ch === 4 ? CO.EM4 : CO.EM5, kd = kDec[ch - 4];
      let any = false;
      for (const c of cells) if (c.alive && c.o[oi] > 0.1) { src[c.j * GS + c.i] = c.o[oi] * 0.2; any = true; }
      if (!any) { let mx = 0; for (let q = 0; q < NS; q++) if (c4[q] > mx) mx = c4[q]; if (mx < 1e-6) continue; }   // nothing to diffuse
      for (let it = 0; it < 3; it++) {
        const nx = difBuf;
        for (let j = 0; j < GS; j++) for (let i = 0; i < GS; i++) {
          const q = j * GS + i, v = c4[q];
          const lap = (i > 0 ? c4[q - 1] : v) + (i < GS - 1 ? c4[q + 1] : v) + (j > 0 ? c4[q - GS] : v) + (j < GS - 1 ? c4[q + GS] : v) - 4 * v;
          nx[q] = Math.max(0, v + Dif * lap - kd * v + src[q]);
        }
        c4.set(nx);
      }
    }
    // axon growth
    if ((hungOn || reqOn) && tf >= sc.axonStart) {               // needs, spontaneous sensor events, requests
      if (hungOn) {
        for (let m = 0; m < nOut; m++) needOut[m] = outIn[m] < sc.hungerTarget ? needOut[m] + sc.hungerRate : 0;
        for (const cn of cones) if (cn.sensor) { const i = -1 - cn.pre; needIn[i] = cn.nsyn < sc.hungerTarget ? needIn[i] + sc.hungerRate : 0; }
      }
      if (reqOn) {
        for (const [k, v] of elig) { const nv = v * sc.reqDecay; if (nv < 0.01) elig.delete(k); else elig.set(k, nv); }
        for (let m = 0; m < nOut; m++) req[m] *= sc.reqDecay;
        if (reqInputs.length) {
          const i = reqInputs[(rgReq() * reqInputs.length) | 0], hit = new Set();
          for (const s of syns) if (s.pre === -1 - i && typeof s.post === 'number' && cells[s.post].alive) { hit.add(s.post); elig.set(s.post, 1); }
          for (const s of syns) if (s.pre >= 0 && hit.has(s.pre) && s.w > 0 && typeof s.post === 'number' && !hit.has(s.post)) elig.set(s.post, Math.max(elig.get(s.post) || 0, 0.5));
          reqQueue.push([t + Math.round(sc.reqDelay), i]);
        }
        while (reqQueue.length && reqQueue[0][0] <= t) { const [, i] = reqQueue.shift();
          if (pairs) { for (const [a, m] of pairs) if (a === i) req[m] += 1; }
          else for (let m = 0; m < nOut; m++) if (demOn || outIn[m] < sc.hungerTarget) req[m] += 1; }
      }
    }
    demLive = tf >= (sc.demandStart || 0);
    if (seekF && tf >= sc.axonStart) {
      seekF.fill(0);
      const connected = new Uint8Array(nIn);
      for (const cn of cones) if (cn.sensor && cn.nsyn > 0 && cn.pre < 0) connected[-1 - cn.pre] = 1;
      for (const s of syns) if (s.pre < 0) connected[-1 - s.pre] = 1;
      const rSeek = Math.max(0.08, sc.rIn || 0.08), inv2r = 1 / (2 * rSeek * rSeek);
      for (let i = 0; i < nIn; i++) if (!connected[i] && !IN[i].diffuse) {
        const p = IN[i].at || IN[i].pos, xs = p[0], ys = p[1];
        // Emit along the southward corridor (not only at the soma) so tissue is pulled under the silent axon.
        for (let j = 0; j < GS; j++) {
          const y = sx(j), dy = ys - y;
          if (dy < -0.02 || dy > (sc.eyeReach || 1)) continue;
          const bump = Math.sin(Math.PI * Math.min(1, Math.max(0, dy / (sc.eyeReach || 1))));
          if (bump <= 0) continue;
          for (let ii = 0; ii < GS; ii++) {
            const x = sx(ii), ddx = x - xs;
            seekF[j * GS + ii] += bump * Math.exp(-ddx * ddx * inv2r);
          }
        }
      }
    }
    if (reachOn && tf >= sc.axonStart) updateReach();
    if (tf >= sc.axonStart) for (let cs = 0; cs < coneSpeed; cs++) for (const cn of cones) {
      if (mirror && cn.isTwin) continue;                         // grown together with its left partner
      const rr_ = cn.rng || r, nx = cn.midline ? 0 : gauss(rr_) * 0.12, ny = gauss(rr_) * 0.12;
      if (prep(cn)) growCone(cn, t, nx, ny);
      if (mirror && cn.twin && prep(cn.twin)) growCone(cn.twin, t, -nx, ny);
    }
    if (rec) {   // deltas only: a cell's position / fate is stored when it changes; expression as int8; chemicals 4 and 5 as uint8 x max
      for (const c of cells) { if (!c.alive) continue; const R = c.rec, x = sx(c.i), y = sx(c.j);
        if (R.lx !== x || R.ly !== y) { R.moves.push(t, x, y); R.lx = x; R.ly = y; }
        const cl = cellClass(c.o), ne = c.neuron ? 1 : 0, ih = c.o[CO.INH] > 0.5 ? 1 : 0, key = cl * 4 + ne * 2 + ih;
        if (R.lk !== key) { R.ev.push(t, cl, ne, ih); R.lk = key; if (ne && R.neuronAt < 0) R.neuronAt = t; }
        for (let k = 0; k < H; k++) R.sH[t * H + k] = Math.round(clamp(c.s[k], -1, 1) * 127); }
      const q = new Uint8Array(2 * NS), mx = [0, 0];
      for (let a = 0; a < 2; a++) { const f = chem[4 + a]; for (let k = 0; k < NS; k++) if (f[k] > mx[a]) mx[a] = f[k]; const sc_ = mx[a] > 0 ? 255 / mx[a] : 0; for (let k = 0; k < NS; k++) q[a * NS + k] = Math.round(f[k] * sc_); }
      rec.dynQ.push(q); rec.dynMax.push(mx);
    }
  }
  // fluxReach epilogue: reopen axons that can still complete a source→sink path
  // and give them a short extra growth burst (still feedforward, no mesh).
  if (reachOn) {
    updateReach();
    for (const cn of cones) {
      if (cn.sensor || cn.coll) continue;
      if (sourceIncomplete(cn.pre)) { cn.done = false; cn.maxLen += 16; cn.maxSyn += 6; cn.reachExt = true; }
    }
    const rSteps = 12, rSpeed = Math.max(1, coneSpeed || 1);
    for (let rt = 0; rt < rSteps; rt++) {
      updateReach();
      for (let cs = 0; cs < rSpeed; cs++) for (const cn of cones) {
        if (mirror && cn.isTwin) continue;
        if (cn.done && reachOn && !cn.sensor && sourceIncomplete(cn.pre)) { cn.done = false; cn.maxLen = cn.len + 8; }
        const rr_ = cn.rng || r, nx = cn.midline ? 0 : gauss(rr_) * 0.12, ny = gauss(rr_) * 0.12;
        if (prep(cn) && !cn.done) growCone(cn, T, nx, ny);
        if (mirror && cn.twin && prep(cn.twin) && !cn.twin.done) growCone(cn.twin, T, -nx, ny);
      }
    }
    updateReach();
  }

  if (tension) for (const cn of cones) {
    if (!cn.sensor) { cn.done = true; retract(cn, T); }
  }
  // ---- build: surviving neurons ----
  let neurons = cells.filter(c => c.alive && c.neuron);
  const synOf = s => typeof s.post === 'number' ? s.post : s.post;
  let live = syns.filter(s => (s.pre < 0 || cells[s.pre].alive) && (typeof s.post !== 'number' || cells[s.post].alive));
  // Rule 7 competitive uptake with mutual exclusion: a postsynaptic cell keeps
  // only the stronger of the two receptor-class streams (approach vs avoid).
  if (valenceOn) {
    const posts = new Map();
    for (const s of live) if (s.pre < 0 && typeof s.post === 'number') {
      const cls = recClass[-1 - s.pre]; if (!cls) continue;
      let rec = posts.get(s.post); if (!rec) { rec = { p: 0, n: 0 }; posts.set(s.post, rec); }
      if (cls > 0) rec.p += Math.abs(s.w); else rec.n += Math.abs(s.w);
    }
    const drop = new Set();
    for (const [id, rec] of posts) {
      const winner = rec.p >= rec.n ? 1 : -1;
      const c = cells[id]; if (c) c.stream = (rec.p + rec.n) > 0 ? winner : 0;
      if (rec.p && rec.n) {
        for (const s of live) if (s.pre < 0 && s.post === id) {
          const cls = recClass[-1 - s.pre];
          if (cls && cls !== winner) drop.add(s);
        }
      }
    }
    if (drop.size) live = live.filter(s => !drop.has(s));
  }
  // recorder: synapse ends (t = removal time, why: 1 claw selection, 2 mixing selection, 3 partner lost afferents, 4 partner lost trophic competition, 5 Hebbian pruning)
  const synEnd = rec ? new Float32Array(rec.synA.length / 7).fill(-1) : null, synWhy = rec ? new Uint8Array(rec.synA.length / 7) : null;
  const markGone = (before, after, t, why) => { if (!rec) return; const keep = new Set(after); for (const s of before) if (!keep.has(s) && s.ri != null && synEnd[s.ri] < 0) { synEnd[s.ri] = t; synWhy[s.ri] = why; } };
  // claw dendrites (v10): a CLAW cell keeps the parallel-fibre synapses of one source column only
  let clawFibreCells = null, clawFed = null;
  if (neurons.some(c => c.o[CO.CLAW] > 0.5)) {
    // (all synapses, fibre or collateral, from cells that send fibres to claw cells count: one source column survives)
    const rc = mulberry32(((opts.seed != null ? opts.seed : d.seed) ^ 0x2545f491) >>> 0), byPost = new Map();
    for (const s of live) if (s.fibre && typeof s.post === 'number' && cells[s.post].o[CO.CLAW] > 0.5) { if (!byPost.has(s.post)) byPost.set(s.post, new Set()); byPost.get(s.post).add(s.pre); }
    const keepLab = new Map();
    // balanced choice: claw cells of the same territory (own topo label) prefer the source column fewest of them took
    //   so far (competition for fibre partners), in random order; ties random
    const order = [...byPost.keys()]; for (let i = order.length - 1; i > 0; i--) { const j = (rc() * (i + 1)) | 0; [order[i], order[j]] = [order[j], order[i]]; }
    const taken = new Map();
    for (const post of order) { const pres = byPost.get(post), labs = [...new Set([...pres].map(p => cells[p].topo))].sort((a, b) => a - b);
      const key = l => cells[post].topo + '|' + l, n = l => taken.get(key(l)) || 0, mn = Math.min(...labs.map(n)), cand = labs.filter(l => n(l) === mn);
      // v19 clawOwn (plan constant, off by default): an INHIBITORY claw cell keeps its own column's fibres when they reached it
      //   and drops the other columns' fibres (local feedback inhibition: a gated reset cell is driven by, and silences, its own column, e.g. X2 -| M2)
      if (sc.clawOwn > 0.5 && cells[post].o[CO.INH] > 0.5) { const own = cells[post].topo; taken.set(key(own), n(own) + 1); keepLab.set(post, { pres, keep: own }); continue; }
      const keep = cand[(rc() * cand.length) | 0]; taken.set(key(keep), mn + 1); keepLab.set(post, { pres, keep }); }
    clawFed = new Set(byPost.keys());
    const fibreCells = clawFibreCells = new Set(); for (const [, pres] of byPost) for (const p of pres) fibreCells.add(p);   // cells whose fibres reach claw cells
    const drop = new Set();
    for (const s of live) { const k = typeof s.post === 'number' && keepLab.get(s.post); if (k && fibreCells.has(s.pre) && cells[s.pre].topo !== k.keep) drop.add(s); }
    if (drop.size) { const b = live; live = live.filter(s => !drop.has(s)); markGone(b, live, T, 1); }
  }
  // mixing cells (v14): each keeps the excitatory hidden inputs of mixK random presynaptic cells
  if (sc.mixK > 0 && neurons.some(c => c.o[CO.MIX] > 0.5)) {
    const rm = mulberry32(((opts.seed != null ? opts.seed : d.seed) ^ 0x6d1c4b2f) >>> 0), byPost = new Map();
    for (const s of live) if (s.pre >= 0 && s.w > 0 && typeof s.post === 'number' && cells[s.post].o[CO.MIX] > 0.5) { if (!byPost.has(s.post)) byPost.set(s.post, new Set()); byPost.get(s.post).add(s.pre); }
    const keep = new Map();
    for (const post of [...byPost.keys()].sort((a, b) => a - b)) { const pres = [...byPost.get(post)].sort((a, b) => a - b);
      for (let i = pres.length - 1; i > 0; i--) { const j = (rm() * (i + 1)) | 0; [pres[i], pres[j]] = [pres[j], pres[i]]; }
      keep.set(post, new Set(pres.slice(0, sc.mixK))); }
    { const b = live; live = live.filter(s => !(s.pre >= 0 && s.w > 0 && typeof s.post === 'number' && keep.has(s.post) && !keep.get(s.post).has(s.pre))); markGone(b, live, T, 2); }
  }
  // afferent-dependent survival (v9): receptive cells without any sensory input die
  if (sc.afferent > 0.5) { const fed = new Set(); for (const s of live) if (s.pre < 0 && typeof s.post === 'number') fed.add(s.post);
    for (const c of neurons) if (c.o[CO.RECV] > 0.5 && !fed.has(c.id)) kill(c, T, 'no afferent');
    neurons = neurons.filter(c => c.alive); const b = live; live = live.filter(s => (s.pre < 0 || cells[s.pre].alive) && (typeof s.post !== 'number' || cells[s.post].alive)); markGone(b, live, T, 3); }
  // 4. neurotrophic competition
  let trophicDeaths = 0;
  if (params.cellTrophic) {
    const tro = new Map();
    for (let it = 0; it < 4; it++) {
      const supply = new Map(); for (let m = 0; m < nOut; m++) supply.set('m' + m, 1);
      for (const [id, v] of tro) supply.set(id, 0.7 * v + sc.trophHid);   // hidden targets give some factor too (gene trophHid)
      if (sc.trophHid > 0) for (const c of neurons) if (!supply.has(c.id)) supply.set(c.id, sc.trophHid);
      const inSum = new Map();
      for (const s of live) if (s.pre >= 0) inSum.set(s.post, (inSum.get(s.post) || 0) + Math.abs(s.w));
      const nt = new Map(); for (const c of neurons) nt.set(c.id, 0);
      for (const s of live) if (s.pre >= 0 && supply.has(s.post)) nt.set(s.pre, nt.get(s.pre) + supply.get(s.post) * Math.abs(s.w) / inSum.get(s.post));
      tro.clear(); for (const [k, v] of nt) tro.set(k, v);
    }
    // Glial scaffold / flux tubes provide a trophic floor to cells that sit on them
    // (a short local rule: the guidance field also supports survival).
    if (fluxGuide) {
      for (const c of neurons) {
        const q = c.j * GS + c.i;
        if (fluxGuide[q] > 0.02) tro.set(c.id, Math.max(tro.get(c.id) || 0, sc.trophMin + 1e-6));
      }
    }
    for (const c of neurons) if (tro.get(c.id) < sc.trophMin) { kill(c, T + 1, 'trophic'); trophicDeaths++; }   // (t: recorder timeline only)
    neurons = neurons.filter(c => c.alive);
    { const b = live; live = live.filter(s => (s.pre < 0 || cells[s.pre].alive) && (typeof s.post !== 'number' || cells[s.post].alive)); markGone(b, live, T + 1, 4); }
  }
  // Rule 5: apoptosis of dead-end tubes and isolated neurons (no in and no out,
  // or an axon that made no contacts). Off unless fluxTroph5 > 0.
  if (troph5 > 0) {
    const hasIn = new Set(), hasOut = new Set();
    for (const s of live) {
      if (typeof s.post === 'number') hasIn.add(s.post);
      if (s.pre >= 0) hasOut.add(s.pre);
    }
    for (const c of neurons) {
      const inn = hasIn.has(c.id), outg = hasOut.has(c.id);
      if (!inn && !outg) { kill(c, T + 1, 'dead-end'); deadEndN++; }
      else if (inn && !outg && (c.o[CO.PROJ] <= 0.5)) { kill(c, T + 1, 'dead-end'); deadEndN++; }
    }
    neurons = neurons.filter(c => c.alive);
    { const b = live; live = live.filter(s => (s.pre < 0 || cells[s.pre].alive) && (typeof s.post !== 'number' || cells[s.post].alive)); markGone(b, live, T + 1, 6); }
  }
  // fluxExcl (0 / absent = off, bit-identical): group-blind monoreceptor competitive exclusivity
  // replacing uniformTile's IN[i].group shortcut. Each hidden cell with >=1 sensor candidate keeps ONLY
  // the single winning sensor minimizing claimed[sensor] (trophic self-avoidance / olfactory receptor locking).
  if (fExcl) {
    const byPost = new Map();
    for (let idx = 0; idx < live.length; idx++) {
      const s = live[idx];
      if (s.pre < 0 && typeof s.post === 'number') {
        let arr = byPost.get(s.post);
        if (!arr) byPost.set(s.post, arr = []);
        arr.push(idx);
      }
    }
    // Process cells with fewest candidate sensors first so unambiguous cells lock first
    const posts = Array.from(byPost.entries()).sort((a, b) => a[1].length - b[1].length || a[0] - b[0]);
    const claimed = new Int32Array(nIn);
    const drop = new Uint8Array(live.length);
    for (const [, idxs] of posts) {
      let best = idxs[0], bLoad = claimed[-1 - live[best].pre], bW = Math.abs(live[best].w);
      for (let q = 1; q < idxs.length; q++) {
        const k = idxs[q], ld = claimed[-1 - live[k].pre], aw = Math.abs(live[k].w);
        if (ld < bLoad || (ld === bLoad && aw > bW)) { best = k; bLoad = ld; bW = aw; }
      }
      claimed[-1 - live[best].pre]++;
      for (let q = 0; q < idxs.length; q++) if (idxs[q] !== best) drop[idxs[q]] = 1;
    }
    const b = live; live = live.filter((_, idx) => !drop[idx]); markGone(b, live, T + 1, 8);
  }
  // fluxMesh (0 / absent = off, bit-identical): co-innervated neighbors in the
  // same y-belt sprout reciprocal lateral collaterals. A short, task-agnostic
  // mesh rule (activity-driven sprouting, with shared afferents as the
  // co-activity proxy). The flag value is synaptic strength.
  if (fluxOn && (sc.fluxMesh || 0) > 0) {
    const strength = +sc.fluxMesh, yTol = 0.18, xSig = 0.35;
    const kCap = (sc.fluxMeshK || 0) > 0 ? Math.max(1, Math.round(+sc.fluxMeshK)) : 0;
    const inhMode = sc.fluxMeshInh || 0; // 0 = all excitatory (old), 1 = all inhibitory, 2 = Rule 2 (crossed inh, ipsi exc)
    const afferents = new Map(), hasSyn = new Set();
    for (const s of live) if (typeof s.post === 'number') {
      if (!afferents.has(s.post)) afferents.set(s.post, new Set());
      afferents.get(s.post).add(s.pre);
      if (s.pre >= 0) hasSyn.add(s.pre + ':' + s.post);
    }
    const hidden = neurons.filter(c => c.alive);
    const cands = [];
    for (let a = 0; a < hidden.length; a++) {
      for (let b = a + 1; b < hidden.length; b++) {
        const ca = hidden[a], cb = hidden[b];
        const ya = sx(ca.j), yb = sx(cb.j), xa = sx(ca.i), xb = sx(cb.i);
        if (Math.abs(ya - yb) > yTol) continue;
        const Aa = afferents.get(ca.id), Ab = afferents.get(cb.id);
        if (!Aa || !Ab) continue;
        let share = 0; for (const p of Aa) if (Ab.has(p)) share++;
        if (!share) continue;
        const mag = strength * Math.min(2, share) * Math.exp(-((xa - xb) * (xa - xb)) / (2 * xSig * xSig));
        if (mag < 0.05) continue;
        let sign = 1;
        if (inhMode === 1) sign = -1;
        else if (inhMode === 2) {
          const crossed = (xa * xb < 0) && Math.abs(xa) > 0.05 && Math.abs(xb) > 0.05;
          sign = crossed ? -1 : 1;
        }
        cands.push({ ca, cb, xa, xb, mag, w: sign * mag });
      }
    }
    cands.sort((u, v) => v.mag - u.mag);
    const used = new Map();
    const take = id => used.get(id) || 0;
    for (const c of cands) {
      if (kCap && (take(c.ca.id) >= kCap || take(c.cb.id) >= kCap)) continue;
      if (!hasSyn.has(c.ca.id + ':' + c.cb.id)) { live.push({ pre: c.ca.id, post: c.cb.id, w: c.w, plastic: true, t: T, mesh: true }); hasSyn.add(c.ca.id + ':' + c.cb.id); meshN++; }
      if (!hasSyn.has(c.cb.id + ':' + c.ca.id)) { live.push({ pre: c.cb.id, post: c.ca.id, w: c.w, plastic: true, t: T, mesh: true }); hasSyn.add(c.cb.id + ':' + c.ca.id); meshN++; }
      if (kCap) { used.set(c.ca.id, take(c.ca.id) + 1); used.set(c.cb.id, take(c.cb.id) + 1); }
    }
  }
  // fluxEcon (0 / absent = off, bit-identical): A/T/Q market on the grown
  // body. Cells specialize in the resource neighbors lack (Q -> inhibitory).
  // Existing synapses are trade links with upkeep and survive only if both
  // ends receive a resource they were short of. Flag value scales upkeep and
  // specialization rate (1 ~= the Phase F toy).
  let fluxEconInfo = null;
  if (fluxOn && (sc.fluxEcon || 0) > 0) {
    const strength = +sc.fluxEcon;
    const STEPS = 32, DECAY = 0.08, TRADE_MIN = 0.03;
    const UPKEEP = 0.02 * strength, SPEC_RATE = 0.25 * Math.min(2.5, strength);
    const rgE = mulberry32(((opts.seed != null ? opts.seed : d.seed) ^ 0x7f4a7c15) >>> 0);
    const hidden = neurons.filter(c => c.alive);
    const ids = hidden.map(c => c.id);
    const loc = new Map(); ids.forEach((id, i) => loc.set(id, i));
    const H = hidden.length;
    const prod = Array.from({ length: H }, (_, i) => {
      const c = hidden[i], o = c.o;
      // weak prior from current fate, still mixed so type can emerge
      let A = 0.35 + 0.3 * rgE(), T = 0.35 + 0.3 * rgE(), Q = 0.35 + 0.3 * rgE();
      if (o[CO.INH] > 0.5) Q += 0.35;
      else if (o[CO.PROJ] > 0.5) A += 0.35;
      else T += 0.25;
      return [A, T, Q];
    });
    const typ = new Int8Array(H).fill(-1);
    const stock = Array.from({ length: H }, () => [0.3, 0.3, 0.3]);
    // boundary nodes (sensors = A sources, motors = T sinks) participate in
    // trade but do not change type. Keys: 's'+inputIndex, 'm'+motorIndex.
    const bProd = new Map(), bStock = new Map(), bSur = new Map(), bShort = new Map();
    const bKeyS = i => 's' + i, bKeyM = m => 'm' + m;
    for (let i = 0; i < nIn; i++) { const k = bKeyS(i); bProd.set(k, [1.0, 0.2, 0.2]); bStock.set(k, [0.3, 0.3, 0.3]); }
    for (let m = 0; m < nOut; m++) { const k = bKeyM(m); bProd.set(k, [0.2, 1.0, 0.2]); bStock.set(k, [0.3, 0.3, 0.3]); }
    const isB = k => typeof k === 'string';
    const nodeKey = s => {
      // undirected pair key for a live synapse
      let a, b;
      if (s.pre < 0) a = bKeyS(-1 - s.pre);
      else if (!loc.has(s.pre)) return null;
      else a = s.pre;
      if (typeof s.post === 'string') b = s.post; // already 'm0'..
      else if (typeof s.post === 'number') {
        if (!loc.has(s.post)) return null;
        b = s.post;
      } else return null;
      if (a === b) return null;
      return (typeof a === 'string' || typeof b === 'string')
        ? (String(a) < String(b) ? a + '|' + b : b + '|' + a)
        : (a < b ? a + '|' + b : b + '|' + a);
    };
    const links = new Map(); // key -> {w, ends:[a,b]}
    for (const s of live) {
      const k = nodeKey(s); if (!k) continue;
      const cur = links.get(k);
      const ww = Math.abs(s.w) || 0.2;
      if (!cur) {
        const parts = k.split('|');
        const ea = parts[0][0] === 's' || parts[0][0] === 'm' ? parts[0] : +parts[0];
        const eb = parts[1][0] === 's' || parts[1][0] === 'm' ? parts[1] : +parts[1];
        links.set(k, { w: ww, a: ea, b: eb });
      } else cur.w = Math.max(cur.w, ww);
    }
    const demandOf = (p, r) => {
      const tot = p[0] + p[1] + p[2] || 1;
      return 0.85 * (1 - p[r] / tot) + 0.15;
    };
    const getProd = id => isB(id) ? bProd.get(id) : prod[loc.get(id)];
    const getStock = id => isB(id) ? bStock.get(id) : stock[loc.get(id)];
    function snapshotEnds() {
      // produce then consume for hidden + boundary
      const surplus = new Map(), short = new Map();
      const tickOne = (id, p, st) => {
        const sur = [0, 0, 0], sh = [0, 0, 0];
        for (let r = 0; r < 3; r++) {
          st[r] += p[r];
          const d = demandOf(p, r);
          const ate = Math.min(st[r], d);
          st[r] -= ate;
          sh[r] = d - ate;
          sur[r] = st[r];
        }
        surplus.set(id, sur); short.set(id, sh);
      };
      for (let i = 0; i < H; i++) tickOne(ids[i], prod[i], stock[i]);
      for (const [k, p] of bProd) tickOne(k, p, bStock.get(k));
      return { surplus, short };
    }
    let pruned = 0;
    for (let t = 1; t <= STEPS; t++) {
      const { surplus, short } = snapshotEnds();
      const gain = new Map();
      for (const [k, L] of links) {
        if (L.w < 0.02) continue;
        let val = 0, usedA = false, usedB = false;
        const ends = [L.a, L.b];
        for (let dir = 0; dir < 2; dir++) {
          const fr = ends[dir], to = ends[1 - dir];
          const sur = surplus.get(fr), sh = short.get(to);
          const stFr = getStock(fr), stTo = getStock(to);
          if (!sur || !sh) continue;
          for (let r = 0; r < 3; r++) {
            if (sur[r] > 1e-6 && sh[r] > 1e-6) {
              const ship = Math.min(sur[r], sh[r], L.w);
              sur[r] -= ship; stFr[r] -= ship;
              sh[r] -= ship; stTo[r] += ship;
              val += ship; usedA = true; usedB = true;
            }
          }
        }
        gain.set(k, usedA && usedB ? val : 0);
      }
      for (let i = 0; i < H; i++) for (let r = 0; r < 3; r++) stock[i][r] = Math.max(0, stock[i][r] * (1 - DECAY));
      for (const st of bStock.values()) for (let r = 0; r < 3; r++) st[r] = Math.max(0, st[r] * (1 - DECAY));
      for (const [k, L] of [...links]) {
        const v = gain.get(k) || 0;
        const nw = L.w + 1.2 * v - UPKEEP;
        if (nw < TRADE_MIN) { links.delete(k); pruned++; }
        else L.w = Math.min(2, nw);
      }
      // specialize hidden cells toward what current trade partners lack
      const partners = Array.from({ length: H }, () => []);
      for (const L of links.values()) {
        const ia = isB(L.a) ? -1 : loc.get(L.a), ib = isB(L.b) ? -1 : loc.get(L.b);
        if (ia >= 0 && ib >= 0) { partners[ia].push(ib); partners[ib].push(ia); }
        else if (ia >= 0 && isB(L.b)) partners[ia].push(L.b);
        else if (ib >= 0 && isB(L.a)) partners[ib].push(L.a);
      }
      for (let i = 0; i < H; i++) {
        const nb = partners[i];
        const lack = [0, 0, 0];
        if (!nb.length) continue;
        for (const j of nb) {
          const p = isB(j) ? bProd.get(j) : prod[j];
          const tot = p[0] + p[1] + p[2] || 1;
          for (let r = 0; r < 3; r++) lack[r] += 1 - p[r] / tot;
        }
        let best = 0; for (let r = 1; r < 3; r++) if (lack[r] > lack[best]) best = r;
        const p = prod[i], sum0 = p[0] + p[1] + p[2];
        p[best] += SPEC_RATE;
        const sum1 = p[0] + p[1] + p[2], sc2 = sum0 / sum1;
        p[0] *= sc2; p[1] *= sc2; p[2] *= sc2;
        typ[i] = (p[0] >= p[1] && p[0] >= p[2]) ? 0 : (p[1] >= p[2] ? 1 : 2);
      }
    }
    // apply types (Q -> inhibitory) and flip outgoing synapse signs
    let typA = 0, typT = 0, typQ = 0, mixed = 0, flipped = 0;
    for (let i = 0; i < H; i++) {
      const c = hidden[i], tp = typ[i];
      if (tp < 0) { mixed++; continue; }
      const wasInh = c.o[CO.INH] > 0.5;
      if (tp === 2) { c.o[CO.INH] = 0.9; typQ++; }
      else if (tp === 0) { c.o[CO.INH] = 0.1; typA++; }
      else { typT++; } // trophic: leave INH as grown
      const nowInh = c.o[CO.INH] > 0.5;
      if (nowInh !== wasInh) {
        for (const s of live) if (s.pre === c.id && s.w) {
          s.w = Math.abs(s.w) * (nowInh ? -1 : 1);
          flipped++;
        }
      }
    }
    // prune synapses whose undirected trade link died (upkeep)
    const keep = live.length;
    const before = live;
    live = live.filter(s => {
      const k = nodeKey(s);
      return !k || links.has(k);
    });
    const dropped = keep - live.length;
    if (dropped) markGone(before, live, T + 2, 7);
    fluxEconInfo = { typA, typT, typQ, mixed, flipped, prunedLinks: pruned, droppedSyn: dropped, nLinks: links.size, strength };
  }

  // sideReach (0 / absent = off, bit-identical): each hemifield of motor
  // projectors grows toward any motor it does not yet innervate, except
  // strictly contralateral motors (so ipsilateral turning is left intact
  // and midline sinks such as speed are filled from both sides). A short
  // task-agnostic completeness rule on projector→motor coverage. Flag
  // value scales the sprouted weight (1 = mean |existing motor weight|).
  let sideReachInfo = null;
  if ((sc.sideReach || 0) > 0) {
    const strength = +sc.sideReach;
    const proj = new Map();
    for (const syn of live) {
      if (syn.pre < 0 || typeof syn.post !== 'string' || syn.post[0] !== 'm') continue;
      const m = +syn.post.slice(1);
      if (!Number.isFinite(m)) continue;
      const c = cells[syn.pre]; if (!c || !c.alive) continue;
      if (!proj.has(syn.pre)) proj.set(syn.pre, { x: sx(c.i), mot: {}, wabs: 0, n: 0 });
      const rec = proj.get(syn.pre);
      rec.mot[m] = (rec.mot[m] || 0) + syn.w;
      rec.wabs += Math.abs(syn.w); rec.n++;
    }
    const sides = { L: [], R: [] };
    for (const [id, rec] of proj) {
      if (rec.x < -0.05) sides.L.push([id, rec]);
      else if (rec.x > 0.05) sides.R.push([id, rec]);
    }
    const hasSyn = new Set();
    for (const syn of live) if (syn.pre >= 0 && typeof syn.post === 'string') hasSyn.add(syn.pre + ':' + syn.post);
    let added = 0;
    for (const [side, list] of [['L', sides.L], ['R', sides.R]]) {
      if (!list.length) continue;
      const hit = new Set();
      for (const [, rec] of list) for (const m of Object.keys(rec.mot)) hit.add(+m);
      for (let m = 0; m < nOut; m++) {
        if (hit.has(m)) continue;
        const mx = OUT[m].pos[0];
        if (side === 'L' && mx > 0.05) continue;   // not the contralateral wheel
        if (side === 'R' && mx < -0.05) continue;
        for (const [id, rec] of list) {
          const key = id + ':m' + m; if (hasSyn.has(key)) continue;
          const mag = (rec.n ? rec.wabs / rec.n : 0.5) * strength;
          let sum = 0; for (const w of Object.values(rec.mot)) sum += w;
          live.push({ pre: id, post: 'm' + m, w: (sum >= 0 ? 1 : -1) * mag, plastic: false, t: T, sideReach: true });
          hasSyn.add(key); added++;
        }
      }
    }
    sideReachInfo = { added, nProj: proj.size, strength };
  }

  // fluxDend (0 / absent = off, bit-identical): afferent-seeking dendrite. A hidden sheet cell that ended growth with no
  // input at all extends one dendrite toward the nearest input source axon (straight-south corridor of each non-tonic
  // sensor, within reach y >= 1 - eyeReach); the value is the maximum dendrite length. Ties go to the least-served
  // source (soft fan-in balance) and a laminar match is a soft preference only. No random draws.
  let fluxDendInfo = null;
  if (fluxOn && (sc.fluxDend || 0) > 0) {
    const Rd = +sc.fluxDend, reachY = 1 - (sc.eyeReach || 1);
    const hasIn = new Set(), load = new Float64Array(nIn);
    for (const s of live) { if (typeof s.post === 'number') hasIn.add(s.post); if (s.pre < 0) load[-1 - s.pre]++; }
    let nDend = 0, nOrph = 0;
    for (const c of neurons) {
      if (!c.alive || hasIn.has(c.id) || (c.fluxRole && c.fluxRole !== 'sheet')) continue;
      nOrph++;
      const x = sx(c.i), y = sx(c.j);
      let best = -1, bd = 1e9;
      for (let i = 0; i < nIn; i++) {
        if (IN[i].tonic) continue;
        const xi = IN[i].at ? IN[i].at[0] : IN[i].pos[0];
        const dy = y >= reachY ? 0 : reachY - y;
        let dd = Math.hypot(x - xi, dy);
        if (dd > Rd) continue;
        dd += 0.0005 * load[i] + (uTileMode === 2 && (c.j % uNGrp) !== uInGrp[i] ? 0.01 : 0);
        if (dd < bd) { bd = dd; best = i; }
      }
      if (best < 0) continue;
      live.push({ pre: -1 - best, post: c.id, w: sc.wIn * 0.9, plastic: false, t: T + 2, fluxDend: true });
      load[best]++; nDend++;
    }
    fluxDendInfo = { R: Rd, nOrph, nDend };
  }
  // fluxDiv (0 / absent = off, bit-identical): divide when overloaded.
  // A hidden cell whose incoming fan-in exceeds capacity C (= flag) divides;
  // the daughter takes half the inputs by presynaptic locality (a co-activity
  // proxy), hidden outputs are split the same way, and motor outputs are
  // copied then re-seek missing same-side / midline sinks. Iterates until
  // every cell is under C or a pass adds no one. Supply rises to meet
  // demand; projector count is not a fixed target.
  let fluxDivInfo = null;
  if (fluxOn && (sc.fluxDiv || 0) > 0) {
    const cap = +sc.fluxDiv;
    const preX = s => {
      if (s.pre < 0) { const inp = IN[-1 - s.pre]; return (inp && inp.pos) ? inp.pos[0] : 0; }
      const c = cells[s.pre]; return (c && c.alive) ? sx(c.i) : 0;
    };
    const postX = s => {
      if (typeof s.post === 'string') { const m = +s.post.slice(1); return (OUT[m] && OUT[m].pos) ? OUT[m].pos[0] : 0; }
      const c = cells[s.post]; return (c && c.alive) ? sx(c.i) : 0;
    };
    const placeNear = c => {
      const dirs = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1],[2,0],[-2,0],[0,2],[0,-2],[2,1],[-2,1],[2,-1],[-2,-1],[1,2],[-1,2],[1,-2],[-1,-2]];
      const side = sx(c.i);
      const cand = dirs.map(d => [c.i + d[0], c.j + d[1], d[0]*d[0] + d[1]*d[1]]).filter(d => d[0] >= 0 && d[1] >= 0 && d[0] < GS && d[1] < GS && occ[d[1] * GS + d[0]] < 0);
      cand.sort((a, b) => (Math.abs(sx(a[0]) - side) - Math.abs(sx(b[0]) - side)) || (a[2] - b[2]));
      return cand.length ? [cand[0][0], cand[0][1]] : null;
    };
    const seekMotors = (id, rec) => {
      const x = sx(cells[id].i);
      const has = new Set();
      let wabs = 0, n = 0, sum = 0;
      for (const syn of live) {
        if (syn.pre !== id || typeof syn.post !== 'string' || syn.post[0] !== 'm') continue;
        const m = +syn.post.slice(1);
        has.add(m); wabs += Math.abs(syn.w); n++; sum += syn.w;
      }
      const mag = (n ? wabs / n : (rec && rec.mag) || 0.5);
      const sign = sum >= 0 || (rec && rec.sign >= 0) ? 1 : -1;
      const have = new Set();
      for (const syn of live) if (syn.pre === id && typeof syn.post === 'string') have.add(syn.pre + ':' + syn.post);
      let added = 0;
      for (let m = 0; m < nOut; m++) {
        if (has.has(m)) continue;
        const mx = OUT[m].pos[0];
        if (x < -0.05 && mx > 0.05) continue;
        if (x > 0.05 && mx < -0.05) continue;
        const key = id + ':m' + m; if (have.has(key)) continue;
        live.push({ pre: id, post: 'm' + m, w: sign * mag, plastic: false, t: T + 3, fluxDiv: true });
        have.add(key); added++;
      }
      return added;
    };
    let nDiv = 0, nSeek = 0, nPass = 0, skipped = 0;
    for (let pass = 0; pass < 4; pass++) {
      const fan = new Map();
      for (const syn of live) if (typeof syn.post === 'number' && cells[syn.post] && cells[syn.post].alive)
        fan.set(syn.post, (fan.get(syn.post) || 0) + 1);
      const hot = [];
      for (const c of neurons) {
        if (!c.alive) continue;
        const n = fan.get(c.id) || 0;
        if (n > cap) hot.push({ c, n });
      }
      if (!hot.length) break;
      nPass++;
      let did = 0;
      hot.sort((a, b) => b.n - a.n);
      for (const { c, n } of hot) {
        const site = placeNear(c);
        if (!site) { skipped++; continue; }
        sc.maxCells = Math.max(sc.maxCells || 0, nAliveCells + 2);
        const d = newCell(site[0], site[1], c.s, c.id);
        d.born = T + 3; d.neuron = true;
        d.o = Float32Array.from(c.o);
        if (c.topo != null) d.topo = c.topo;
        if (c.fluxRole) d.fluxRole = c.fluxRole;
        neurons.push(d);
        // split incoming by presynaptic x (locality / co-activity proxy)
        const inc = [];
        for (const syn of live) if (syn.post === c.id) inc.push(syn);
        inc.sort((a, b) => preX(a) - preX(b) || a.pre - b.pre);
        const mid = inc.length >> 1;
        if ((sc.fluxDivSplit || 0) > 0) { for (let i = 1; i < inc.length; i += 2) inc[i].post = d.id; }   // fluxDivSplit (0 / absent = off, bit-identical): interleaved split keeps every presynaptic range in both cells
        else for (let i = mid; i < inc.length; i++) inc[i].post = d.id;
        // split hidden->hidden outgoing by target x; copy motor axons then re-seek
        const hidOut = [], motOut = [];
        for (const syn of live) {
          if (syn.pre !== c.id) continue;
          if (typeof syn.post === 'string') motOut.push(syn);
          else if (typeof syn.post === 'number') hidOut.push(syn);
        }
        hidOut.sort((a, b) => postX(a) - postX(b) || (a.post - b.post));
        const midH = hidOut.length >> 1;
        for (let i = midH; i < hidOut.length; i++) hidOut[i].pre = d.id;
        let mag = 0.5, sign = 1, wabs = 0, ns = 0, sumw = 0;
        for (const syn of motOut) { wabs += Math.abs(syn.w); ns++; sumw += syn.w; }
        if (ns) { mag = wabs / ns; sign = sumw >= 0 ? 1 : -1; }
        for (const syn of motOut)
          live.push({ pre: d.id, post: syn.post, w: syn.w, plastic: syn.plastic, t: T + 3, fluxDiv: true });
        nSeek += seekMotors(c.id, { mag, sign });
        nSeek += seekMotors(d.id, { mag, sign });
        did++; nDiv++;
      }
      if (!did) break;
    }
    fluxDivInfo = { cap, nDiv, nSeek, nPass, skipped, nHid: neurons.filter(c => c.alive).length };
  }

  // fluxComp (0 / absent = off, bit-identical): trophic competition with
  // apoptosis. A sheet cell (hidden, not a motor projector) survives only
  // with enough uptake from afferents AND downstream use. Score = uptake x
  // use; cells below k x the median score die (k = flag). Projectors and a
  // sensor's unique target are kept. Size emerges from competition, not a
  // fixed count. Two passes so support can be re-shared after a cut.
  let fluxCompInfo = null;
  if (fluxOn && (sc.fluxComp || 0) > 0) {
    const kComp = +sc.fluxComp;
    const isProj = new Set();
    for (const c of neurons) if (c.alive && c.o[CO.PROJ] > 0.5) isProj.add(c.id);
    const sensorTargets = new Map();
    for (const syn of live) if (syn.pre < 0 && typeof syn.post === 'number') {
      if (!sensorTargets.has(syn.pre)) sensorTargets.set(syn.pre, []);
      sensorTargets.get(syn.pre).push(syn.post);
    }
    const onlyTgt = new Set();
    for (const posts of sensorTargets.values()) {
      const u = [];
      for (const p of posts) if (cells[p] && cells[p].alive && !u.includes(p)) u.push(p);
      if (u.length === 1) onlyTgt.add(u[0]);
    }
    let killed = 0, nSheet0 = 0, lastMed = 0, lastThr = 0;
    for (let pass = 0; pass < 2; pass++) {
      const downUsed = new Set();
      for (const syn of live) {
        if (syn.pre < 0 || !cells[syn.pre] || !cells[syn.pre].alive) continue;
        if (typeof syn.post === 'string' || isProj.has(syn.post)) downUsed.add(syn.pre);
      }
      const uptake = new Map(), use = new Map();
      for (const syn of live) {
        if (typeof syn.post === 'number' && cells[syn.post] && cells[syn.post].alive)
          uptake.set(syn.post, (uptake.get(syn.post) || 0) + Math.abs(syn.w));
        if (syn.pre >= 0 && cells[syn.pre] && cells[syn.pre].alive) {
          const useful = (typeof syn.post === 'string') || isProj.has(syn.post) || downUsed.has(syn.post);
          if (useful) use.set(syn.pre, (use.get(syn.pre) || 0) + Math.abs(syn.w));
        }
      }
      const sheet = [], scores = [];
      for (const c of neurons) {
        if (!c.alive || isProj.has(c.id)) continue;
        sheet.push(c);
        scores.push((uptake.get(c.id) || 0) * (use.get(c.id) || 0));
      }
      if (pass === 0) nSheet0 = sheet.length;
      const sorted = scores.slice().sort((a, b) => a - b);
      const med = sorted.length ? sorted[sorted.length >> 1] : 0;
      const pos = scores.filter(v => v > 0);
      const meanPos = pos.length ? pos.reduce((a, b) => a + b, 0) / pos.length : 0;
      const thr = kComp * (med > 0 ? med : meanPos);
      lastMed = med; lastThr = thr;
      let died = 0;
      for (let i = 0; i < sheet.length; i++) {
        if (onlyTgt.has(sheet[i].id)) continue;
        if (scores[i] < thr || (med === 0 && scores[i] <= 0)) {
          kill(sheet[i], T + 2, 'troph-comp');
          died++;
        }
      }
      if (!died) break;
      killed += died;
      neurons = neurons.filter(c => c.alive);
      const b = live;
      live = live.filter(s => (s.pre < 0 || cells[s.pre].alive) && (typeof s.post !== 'number' || cells[s.post].alive));
      markGone(b, live, T + 2, 8);
    }
    fluxCompInfo = { k: kComp, median: lastMed, thr: lastThr, killed, nSheet0, nSheet1: neurons.filter(c => c.alive && !isProj.has(c.id)).length, nHid: neurons.length };
  }

  // assemble ordinary network
  const g = createNetGenome(nIn, neurons.length, nOut), N = g.N;
  if (fluxEconInfo) { Object.defineProperty(g, 'fluxEcon', { value: fluxEconInfo, writable: true, configurable: true, enumerable: false }); }
  if (sideReachInfo) { Object.defineProperty(g, 'sideReach', { value: sideReachInfo, writable: true, configurable: true, enumerable: false }); }
  if (fluxCompInfo) { Object.defineProperty(g, 'fluxComp', { value: fluxCompInfo, writable: true, configurable: true, enumerable: false }); }
  if (fluxDendInfo) { Object.defineProperty(g, 'fluxDend', { value: fluxDendInfo, writable: true, configurable: true, enumerable: false }); }
  if (fluxDivInfo) { Object.defineProperty(g, 'fluxDiv', { value: fluxDivInfo, writable: true, configurable: true, enumerable: false }); }

  g.pl = cleanPl(d.pl); g.nCh = d.nCh || 1; g.ch = (d.ch || [defaultChannel()]).map(c => Object.assign({}, c));
  g.pos = new Array(N); g.cellType = new Int16Array(N);
  const idx = new Map(); neurons.forEach((c, k) => idx.set(c.id, nIn + k));
  { const bn = new Float32Array(N).fill(-1); neurons.forEach((c, k) => { bn[nIn + k] = c.born; }); Object.defineProperty(g, 'born', { value: bn, writable: true, configurable: true, enumerable: false }); }   // R65: birth step of each neuron (staged maturation; not saved)
  for (let i = 0; i < nIn; i++) { g.pos[i] = IN[i].pos; g.cellType[i] = IN[i].cls; }
  for (let m = 0; m < nOut; m++) { const i = g.nIn + g.nHid + m; g.pos[i] = OUT[m].pos; g.cellType[i] = OUT[m].cls; }
  neurons.forEach((c, k) => { const i = nIn + k; g.pos[i] = [sx(c.i), sx(c.j)]; g.cellType[i] = N_FIXED + cellClass(c.o); g.thresh[i] = -60 + 10 * c.o[CO.THR]; if (c.topo != null) { g.topo = g.topo || new Float32Array(N).fill(NaN); g.topo[i] = c.topo; }
    if (d.kind === 'cell' && c.o[CO.RECV] > 0.5 && c.o[CO.INH] <= 0.5) { g.recv = g.recv || new Uint8Array(N); g.recv[i] = 1; }   // v21: excitatory plastic receivers (tract targets of multi-region brains; no effect on the dynamics)
    let lk = c.o[CO.CLAW] > 0.5 && sc.clawLeak > 0 ? sc.clawLeak : c.o[CO.MIX] > 0.5 && sc.mixLeak > 0 ? sc.mixLeak : cellLeak(c.o); if (sc.slowLeak > 0 && !(c.o[CO.CLAW] > 0.5) && !(c.o[CO.MIX] > 0.5)) { lk = sc.slowLeak; }   // R47 slowLeak (plan constant, 0 = off): every non-claw, non-mixing cell of the region integrates slowly (slow context layer)
    if (lk) { g.slow = g.slow || new Uint8Array(N); g.slow[i] = 1; g.leak[i] = lk; }
    if (c.o[CO.MIX] > 0.5) { g.mix = g.mix || new Uint8Array(N); g.mix[i] = 1; } });   // v14: mixing cells (for feedforward inhibition)
  if (sc.devInhRelay) {
    g.t18Relay = new Uint8Array(N);
    for (const cell of neurons) {
      if (cell.relayInputs != null) g.t18Relay[idx.get(cell.id)] = 1;
    }
  }
  const nodeOf = key => typeof key === 'number' ? idx.get(key) : g.nIn + g.nHid + +key.slice(1);
  for (const s of live) {
    const a = s.pre < 0 ? -1 - s.pre : idx.get(s.pre), b = nodeOf(s.post);
    if (a == null || b == null || a === b) continue;
    const q = a * N + b; g.W[q] += s.w; if (s.plastic) g.P[q] = 1;
  }

  if (capture || tension) {
    g.t19Growth = mechanics;
    mechanics.survivingCaptures = live.filter(s => s.capture).length;
  }
  if (tension) {
    const stop = nIn + g.nHid;
    const edges = live.filter(s => s.pre >= 0 && typeof s.post === 'number')
      .map(s => [idx.get(s.pre), idx.get(s.post)])
      .filter(([a, b]) => a != null && b != null && a !== b);
    const meanLength = () => edges.reduce((sum, [a, b]) =>
      sum + Math.hypot(g.pos[a][0] - g.pos[b][0], g.pos[a][1] - g.pos[b][1]), 0) / (edges.length || 1);
    mechanics.before = meanLength();
    for (let step = 0; step < 6; step++) {
      const fx = new Float64Array(stop), fy = new Float64Array(stop);
      const force = (a, b, dx, dy, scale) => {
        fx[a] += dx * scale; fy[a] += dy * scale;
        fx[b] -= dx * scale; fy[b] -= dy * scale;
      };
      for (const [a, b] of edges) {
        const dx = g.pos[b][0] - g.pos[a][0], dy = g.pos[b][1] - g.pos[a][1];
        force(a, b, dx, dy, Math.min(0.04, 0.2 * h / (Math.hypot(dx, dy) || 1)));
      }
      for (let a = nIn; a < stop; a++) for (let b = a + 1; b < stop; b++) {
        const dx = g.pos[b][0] - g.pos[a][0], dy = g.pos[b][1] - g.pos[a][1];
        const d = Math.hypot(dx, dy), separation = 0.8 * h;
        if (d > 0 && d < separation) force(a, b, dx, dy, -0.5 * (separation - d) / d);
      }
      for (let a = nIn; a < stop; a++) {
        const q = Math.min(1, 0.22 * h / (Math.hypot(fx[a], fy[a]) || 1));
        const p = g.pos[a];
        p[0] = clamp(p[0] + q * fx[a], -1 + h / 2, 1 - h / 2);
        p[1] = clamp(p[1] + q * fy[a], -1 + h / 2, 1 - h / 2);
      }
    }
    mechanics.after = meanLength();
  }
  if (clawFibreCells && clawFibreCells.size && sc.clawNorm > 0) {   // cells whose fibres reach claw cells, and the claw cells they reach
    g._fib = new Set(); for (const id of clawFibreCells) if (idx.has(id)) g._fib.add(idx.get(id));
    g._fed = new Set(); for (const id of clawFed) if (idx.has(id)) g._fed.add(idx.get(id)); }
  // Phase 2 (0 = off, bit-identical): general centre-surround kernel on plastic hidden→action afferents.
  // Go (excitatory to a motor): centre-ON Gaussian of Δtopo (else Δx). NoGo: surround-ON (1 - g0).
  // Existing normE/normI then restores per-cell budgets, as designed oppSurround does.
  if (sc.csGrow > 0) {
    const a = sc.csGrow, sw = sc.csGrowW > 0 ? sc.csGrowW : 0.5, o0 = nIn + neurons.length, nO = nOut, pos = g.pos, topo = g.topo;
    const signMot = new Int8Array(N);
    for (let i = nIn; i < o0; i++) {
      let best = 0, s = 0;
      for (let m = 0; m < nO; m++) { const w = g.W[i * N + (o0 + m)], aw = Math.abs(w); if (aw > best) { best = aw; s = w >= 0 ? 1 : -1; } }
      if (best > 0) signMot[i] = s;
    }
    const coord = i => (topo && isFinite(topo[i]) ? topo[i] : (pos[i] ? pos[i][0] : null));
    const mix = Math.min(1, a);
    for (let b = nIn; b < o0; b++) if (signMot[b]) {
      const xb = coord(b); if (xb == null) continue;
      for (let i = nIn; i < o0; i++) {
        const q = i * N + b; if (!g.P[q] || g.W[q] === 0) continue;
        const xa = coord(i); if (xa == null) continue;
        const g0 = Math.exp(-(((xa - xb) / sw) ** 2));
        const pf = Math.max(1e-3, signMot[b] > 0 ? g0 : 1 - g0);
        g.W[q] *= (1 - mix) + mix * pf;
        if (a > 1) g.W[q] *= Math.pow(Math.max(1e-3, pf), a - 1);
      }
    }
  }
  // Phase 2 (0 = off, bit-identical): alignment prior from sensor/motor positions.
  // Scale sensor→hidden and hidden→motor weights by a Gaussian of physical x (strength alignMap, width alignMapW or 0.5).
  if (sc.alignMap > 0 && g.pos) {
    const a = sc.alignMap, W = sc.alignMapW > 0 ? sc.alignMapW : 0.5, inv = 1 / (2 * W * W);
    const o0 = nIn + neurons.length, nO = nOut, pos = g.pos, mix = Math.min(1, a);
    const kern = (x, y) => Math.max(1e-3, Math.exp(-((x - y) * (x - y)) * inv));
    for (let s = 0; s < nIn; s++) {
      if (!pos[s]) continue;
      for (let i = nIn; i < o0; i++) {
        const q = s * N + i; if (g.W[q] === 0 || !pos[i]) continue;
        let k = kern(pos[s][0], pos[i][0]);
        g.W[q] *= (1 - mix) + mix * k;
        if (a > 1) g.W[q] *= Math.pow(k, a - 1);
      }
    }
    for (let i = nIn; i < o0; i++) if (pos[i]) {
      for (let m = 0; m < nO; m++) {
        const j = o0 + m, q = i * N + j; if (g.W[q] === 0 || !pos[j]) continue;
        let k = kern(pos[i][0], pos[j][0]);
        g.W[q] *= (1 - mix) + mix * k;
        if (a > 1) g.W[q] *= Math.pow(k, a - 1);
      }
    }
  }
  // synaptic scaling of total hidden->X input (genes normE / normI; off below 1)
  if (sc.normE >= 1 || sc.normI >= 1 || sc.clawNorm > 0 || sc.mixNorm > 0) {
    const h0 = nIn, h1 = nIn + neurons.length, CS = colLists(g.W, N, h0, h1, h0), cS = CS.st, cA = CS.a;   // (R66: hidden inputs of each cell, ascending: the dense column scans without the zeros)
    for (let b = h0; b < N; b++) {
      let e = 0, i = 0, ne = 0, ni = 0; for (let u = cS[b], z = cS[b + 1]; u < z; u++) { const w = g.W[cA[u] * N + b]; if (w > 0) { e += w; ne++; } else if (w < 0) { i -= w; ni++; } }
      const claw = sc.clawNorm > 0 && b < h1 && neurons[b - h0].o[CO.CLAW] > 0.5;
      if (claw && g._fib && g._fed.has(b)) {   // claw cell with parallel-fibre input: input from fibre-sending cells and the rest get half of the budget each
        let ef = 0; for (let u = cS[b], z = cS[b + 1]; u < z; u++) { const a = cA[u], q = a * N + b; if (g.W[q] > 0 && g._fib.has(a)) ef += g.W[q]; }
        if (ef > 0 && e - ef > 0) { const ff = sc.clawNorm / 2 / ef, fd = sc.clawNorm / 2 / (e - ef);
          for (let u = cS[b], z = cS[b + 1]; u < z; u++) { const a = cA[u], q = a * N + b; if (g.W[q] > 0) g.W[q] *= g._fib.has(a) ? ff : fd; } continue; }
      }
      const mixC = sc.mixNorm > 0 && b < h1 && neurons[b - h0].o[CO.MIX] > 0.5;
      // R71 sizeNorm s > 1: the normE / normI set point becomes min(set point, n x wMax / s) for a cell with n such inputs. At 1x few-input cells
      //   are held below the set point by the wMax clamp (e.g. 3 inhibitory inputs x 30 = 90 < normI 200); a brain with s times the cells gives
      //   them s times the inputs and the full set point (inhibition doubles). With s = the area factor the total stays at its 1x value.
      const sN = sc.sizeNorm > 1 ? sc.sizeNorm : 0, tE = sN ? Math.min(sc.normE, ne * params.wMax / sN) : sc.normE, tI = sN ? Math.min(sc.normI, ni * params.wMax / sN) : sc.normI;
      const fe = claw && e > 0 ? sc.clawNorm / e : mixC && e > 0 ? sc.mixNorm / e : sc.normE >= 1 && e > 0 ? tE / e : 1, fi = sc.normI >= 1 && i > 0 ? tI / i : 1;
      if (fe !== 1 || fi !== 1) for (let u = cS[b], z = cS[b + 1]; u < z; u++) { const q = cA[u] * N + b; if (g.W[q] > 0) g.W[q] *= fe; else if (g.W[q] < 0) g.W[q] *= fi; }
    }
  }
  delete g._fib; delete g._fed;
  if (sc.clawIn > 0) for (let b = nIn; b < nIn + neurons.length; b++) if (neurons[b - nIn].o[CO.CLAW] > 0.5) {   // claw cells: fixed total sensory (gate) input
    let s = 0; for (let a = 0; a < nIn; a++) if (g.W[a * N + b] > 0) s += g.W[a * N + b];
    if (s > 0) for (let a = 0; a < nIn; a++) if (g.W[a * N + b] > 0) g.W[a * N + b] *= sc.clawIn / s; }
  clampW(g.W, params.wMax);
  g.typeInfo = spec.tagNames.map((n, j) => ({ label: 'tag ' + n + ' cells', inh: false }));
  g.fixedNames = spec.classes; g.specKey = spec.key;
  // 5 + 6. juvenile phase: spontaneous waves, Hebbian refinement, homeostasis
  const jrec = rec ? { spikes: [], thresh: [], pruned: [], thresh0: Float32Array.from(g.thresh), per: 0 } : null;
  const juv = (params.cellRefine || params.cellHomeo) && g.nHid > 0 ? juvenilePhase(g, sc, r, spec, jrec) : { pruned: 0 };
  g.kind = 'direct'; g.grownFrom = d;
  // axon targeting statistics (cones of surviving cells that made no synapse at all; commissural axons that never crossed)
  const cst = { sensor: 0, sensorFail: 0, main: 0, mainFail: 0, coll: 0, collFail: 0, xsyn: 0, xsynNoCross: 0 };
  for (const cn of cones) { if (!cn.sensor && !cells[cn.pre].alive) continue;
    const k = cn.sensor ? 'sensor' : cn.coll ? 'coll' : 'main'; cst[k]++; if (cn.nsyn === 0) cst[k + 'Fail']++;
    if (cn.xsyn) { cst.xsyn++; if (!cn.crossed) cst.xsynNoCross++; } }
  // I/O connectivity: outputs without any excitatory input, (non-tonic) inputs without any target
  let orphanOut = 0, silentIn = 0, nInUsed = 0;
  for (let m = 0; m < nOut; m++) { const b = g.nIn + g.nHid + m; let k = 0; for (let a = 0; a < g.nIn + g.nHid; a++) if (g.W[a * N + b] > 0) { k = 1; break; } if (!k) orphanOut++; }
  for (let i = 0; i < nIn; i++) { if (IN[i].tonic) continue; nInUsed++; let k = 0; for (let b = 0; b < N; b++) if (g.W[i * N + b] !== 0) { k = 1; break; } if (!k) silentIn++; }
  g.devStats = { cells: cells.length, orphanOut, nOut, silentIn, nInUsed, hungerSyn, demandSyn, synapses: syns.length, outInMean: nOut ? Array.from(outIn).reduce((a, b) => a + b, 0) / nOut : 0, outCov: nOut ? Array.from(outIn).filter(v => v >= dT).length / nOut : 0, neurons: cells.filter(c => c.neuron).length, apoptosis, trophicDeaths, survivors: g.nHid, cones: cst,
                 synapses: countSynapses(g), refinePruned: juv.pruned, ms: nowMs() - t0 };
  if (rec) {
    rec.cones = cones.filter(c => c.path).map(c => ({ pre: c.pre, sensor: c.sensor, coll: !!c.coll, fibre: !!(c.fibre || c.bif), tag: c.tag, nsyn: c.nsyn,
      pts: Float32Array.from(c.path), cls: c.sensor ? -1 : cellClass(cells[c.pre].o) }));
    if (jrec) { const pr = new Set(); for (let k = 0; k < jrec.pruned.length; k += 2) pr.add(jrec.pruned[k] * N + jrec.pruned[k + 1]);   // Hebbian pruning -> synapse records
      const A = rec.synA; for (let k = 0; k < synEnd.length; k++) { if (synEnd[k] >= 0) continue; const pre = A[k * 7], post = A[k * 7 + 1];
        const a = pre < 0 ? -1 - pre : idx.get(pre), b = post < 0 ? g.nIn + g.nHid + (-1 - post) : idx.get(post);
        if (a != null && b != null && pr.has(a * N + b)) { synEnd[k] = T + 6; synWhy[k] = 5; } } }
    rec.syn = { n: synEnd.length, a: Float32Array.from(rec.synA), end: synEnd, why: synWhy }; delete rec.synA;
    rec.cells = cells.map(c => { const R = c.rec; return { id: c.id, parent: c.parent, born: c.born, moves: Float32Array.from(R.moves), ev: Int16Array.from(R.ev), sH: R.sH,
      died: R.died, cause: R.cause, neuronAt: R.neuronAt, s: R.s || Float32Array.from(c.s), o: R.o || Float32Array.from(c.o), topo: c.topo, node: idx.has(c.id) ? idx.get(c.id) : -1 }; });
    rec.nodeCell = new Int32Array(N); for (let i = 0; i < N; i++) rec.nodeCell[i] = i < nIn ? -1 - i : i < nIn + g.nHid ? neurons[i - nIn].id : -1000 - (i - nIn - g.nHid);
    rec.juv = jrec; rec.T = T; rec.TT = T + 7; rec.GS = GS; rec.H = H; rec.NS = NS;
    rec.stages = [[0, 'growth: division, migration, fate, axon guidance, synapse formation'], [T, 'selection: claw / mixing-cell input choice, afferent-dependent survival'],
      [T + 1, 'neurotrophic competition: neurons without useful output die'], [T + 2, 'juvenile spontaneous activity 1/4 (waves + homeostasis)'], [T + 3, 'juvenile activity 2/4'],
      [T + 4, 'juvenile activity 3/4'], [T + 5, 'juvenile activity 4/4'], [T + 6, 'Hebbian refinement + pruning: the final brain']];
    g.devLog = rec; }
  if (d.sotaBug) g.sotaBug = true;
  if (fluxOn && fluxPlan) {
    const role = {};
    g.fluxRole = new Array(g.N).fill('');
    neurons.forEach((c, k) => { g.fluxRole[nIn + k] = c.fluxRole || 'sheet'; role[c.fluxRole || 'sheet'] = (role[c.fluxRole || 'sheet'] || 0) + 1; });
    for (const cn of cones) if (cn.crossed) crossedN++;
    g.flux = Object.assign({}, fluxPlan.info, { survivors: { go: role.go || 0, nogo: role.nogo || 0, sheet: role.sheet || 0 }, recross: recrossN, nCrossed: crossedN, deadEnds: deadEndN, meshN, reachFilled, switchTau: switchOn ? switchTau : 0 });
    if (fluxPlan.frames && fluxPlan.frames.length) g.flux.frames = fluxPlan.frames;
  }
  return g;
}
// R66 growth helpers (same results as the dense loops they replace, in small functions the JIT optimises)
class KeySet {                              // set of non-negative integer keys < 2^32 (open addressing)
  constructor() { this.cap = 1 << 16; this.k = new Uint32Array(this.cap); this.has0 = false; this.n = 0; }
  slot(key) { const m = this.cap - 1, K = this.k; let i = Math.imul(key, 0x9e3779b1) >>> 0 & m; while (K[i] !== 0 && K[i] !== key) i = (i + 1) & m; return i; }
  has(key) { if (key === 0) return this.has0; if (key > 0xffffffff) return !!this.big && this.big.has(key); return this.k[this.slot(key)] === key; }
  add(key) { if (key === 0) { this.has0 = true; return; } if (key > 0xffffffff) { (this.big = this.big || new Set()).add(key); return; } const i = this.slot(key); if (this.k[i] === key) return; this.k[i] = key; if (++this.n * 2 > this.cap) this.grow(); }
  grow() { const o = this.k; this.cap *= 2; this.k = new Uint32Array(this.cap); for (let i = 0; i < o.length; i++) if (o[i] !== 0) this.k[this.slot(o[i])] = o[i]; }
}
function colLists(W, N, a0, a1, b0) {       // incoming lists (pre a in [a0, a1), non-zero W) of every cell b >= b0, ascending a
  const cnt = new Int32Array(N + 1);
  for (let a = a0; a < a1; a++) { const r = a * N; for (let b = b0; b < N; b++) if (W[r + b] !== 0) cnt[b + 1]++; }
  for (let b = 0; b < N; b++) cnt[b + 1] += cnt[b];
  const f = cnt.slice(0, N), A = new Int32Array(cnt[N]);
  for (let a = a0; a < a1; a++) { const r = a * N; for (let b = b0; b < N; b++) if (W[r + b] !== 0) A[f[b]++] = a; }
  return { st: cnt, a: A };
}
function clampW(W, wMax) { for (let q = 0; q < W.length; q++) { const w = W[q]; if (w > wMax) W[q] = wMax; else if (w < -wMax) W[q] = -wMax; } }
function cellClass(o) { let b = 0; for (let k = 1; k < 8; k++) if (o[CO.T + k] > o[CO.T + b]) b = k; return b; }
// Spontaneous activity (spec.juvenile): travelling waves along each wave line of sensors,
// tonic channels, random kicks; outputs get their bias. NB the order of random draws is fixed
// (old genomes regrow identically).
function juvenilePhase(g, sc, r, spec, jrec) {   // jrec (recorder, optional): spikes / thresholds per block, pruned edges
  const J = spec.juvenile, lines = J.waves.filter(l => l.length), kicks = J.kicks && J.kicks.chans.length ? J.kicks : null;
  const keep = g.prune; g.prune = { tick: 1e9, min: 0 };
  const net = new SpikingNet(g, { noNeed: true }); g.prune = keep;   // (v28: no lifetime need-growth during development)
  const N = g.N, E = net.ws.length, hid0 = g.nIn, hid1 = g.nIn + g.nHid, iL = hid1;
  const blocks = 4, per = 50, spk = new Float32Array(N), tot = new Float32Array(N);
  let wave = null, gap = 0;
  const incS = new Int32Array(N + 1), inc = new Int32Array(E); for (let k = 0; k < E; k++) incS[net.posts[k] + 1]++; for (let i = 0; i < N; i++) incS[i + 1] += incS[i];   // incoming CSR (R66: typed, same order)
  { const f = incS.slice(0, N); for (let k = 0; k < E; k++) inc[f[net.posts[k]]++] = k; }
  for (let b = 0; b < blocks; b++) {
    spk.fill(0);
    for (let t = 0; t < per; t++) {
      const ext = net.ext; ext.fill(0);
      if (lines.length && params.juvMode >= 3) {   // R40 task-shaped juvenile activity: discrete symbol pulses in sequence (3) or random order (4), same count / gain
        if (t % params.juvHold === 0) { if (!wave) wave = { ch: 0, k: -1 }; const line = lines[wave.ch], n = line.length;
          if (params.juvMode === 3) { wave.k++; if (wave.k >= n) { wave.k = 0; wave.ch = (wave.ch + 1) % lines.length; } } else { wave.ch = (r() * lines.length) | 0; wave.k = (r() * lines[wave.ch].length) | 0; } }
        if (wave) ext[lines[wave.ch][wave.k]] = J.waveGain;
      } else if (lines.length) {
        if (!wave && --gap <= 0) { const c0 = r() < 0.5 ? -1 : null; wave = { c: c0, v: 0, ch: (r() * lines.length) | 0 }; if (wave.c == null) wave.c = lines[wave.ch].length; wave.v = wave.c < 0 ? 0.3 : -0.3; }
        if (wave) { const line = lines[wave.ch], n = line.length; wave.c += wave.v; for (let k = 0; k < n; k++) ext[line[k]] = J.waveGain * Math.exp(-((k - wave.c) ** 2));
          if (params.juvMode === 1) { const v = line.map(i => ext[i]); for (let k = n - 1; k > 0; k--) { const q = (r() * (k + 1)) | 0; [v[k], v[q]] = [v[q], v[k]]; } line.forEach((i, k) => { ext[i] = v[k]; }); }   // R39 shuffled control: same values, no spatial order
          else if (params.juvMode === 2) for (let k = 0; k < n; k++) ext[line[k]] = 0;
          if (wave.c < -1.5 || wave.c > n + 0.5) { wave = null; gap = 5; } }
      }
      for (const [i, I] of J.tonic) ext[i] = I;
      if (kicks && r() < kicks.p) ext[kicks.chans[(r() * kicks.chans.length) | 0]] = kicks.gain;
      for (let m = 0; m < g.nOut; m++) ext[iL + m] = spec.outputs[m].bias;
      for (let s = 0; s < params.substeps; s++) { net.step(); for (let i = 0; i < N; i++) { spk[i] += net.spiked[i]; tot[i] += net.spiked[i]; } }
    }
    if (params.cellHomeo && sc.homeoRate > 0) {                     // 6. homeostasis
      for (let i = hid0; i < hid1; i++) {
        const rate = spk[i] / (per * params.substeps), err = (rate - sc.homeoTarget) / sc.homeoTarget;
        g.thresh[i] = clamp(g.thresh[i] + sc.homeoRate * clamp(err, -1, 1), -65, -45);
        const f = rate < sc.homeoTarget * 0.2 ? 1.15 : rate > sc.homeoTarget * 3 ? 0.87 : 1;
        if (f !== 1) for (let q = incS[i], q1 = incS[i + 1]; q < q1; q++) { const k = inc[q]; net.ws[k] = clamp(net.ws[k] * f, -params.wMax, params.wMax); }
      }
    }
    if (jrec) { jrec.spikes.push(Float32Array.from(spk)); jrec.thresh.push(Float32Array.from(g.thresh)); jrec.per = per * params.substeps; }
  }
  let pruned = 0;
  if (params.cellRefine) {                                          // 5. Hebbian refinement + pruning
    // efficacy = how reliably the post neuron fires right after this input fires
    // (co-activity per presynaptic spike). Inputs that were silent during the waves, and
    // inhibitory synapses, are left alone.
    const eff = new Float32Array(E), sum = new Float32Array(N), cnt = new Float32Array(N);
    for (let k = 0; k < E; k++) { const pr = tot[net.pres[k]]; if (pr < 3 || net.ws[k] < 0) { eff[k] = -1; continue; }   // (inhibitory synapses: not Hebbian)
      eff[k] = net.use[k] / pr; sum[net.posts[k]] += eff[k]; cnt[net.posts[k]]++; }
    for (let k = 0; k < E; k++) {
      const p = net.posts[k]; if (eff[k] < 0 || cnt[p] < 2) continue;
      const m = sum[p] / cnt[p]; if (m <= 0) continue;
      if (eff[k] < sc.pruneFrac * m) { net.ws[k] = 0; pruned++; if (jrec) jrec.pruned.push(net.pres[k], net.posts[k]); continue; }
      net.ws[k] = clamp(net.ws[k] * clamp(1 + sc.hebb * (eff[k] / m - 1), 0.5, 1.5), -params.wMax, params.wMax);
    }
  }
  g.W.fill(0); for (let k = 0; k < E; k++) if (net.ws[k] !== 0) g.W[net.pres[k] * N + net.posts[k]] = net.ws[k];
  return { pruned };
}

Object.assign(SpikingArena, { CG, CH_NCHEM, CH_H, CH_NIN, CH_STEPS, CH_NO, CO, CHEM_NAMES, CELL_SC, Y_CENTRAL, cellDefaults, migrateCell, cloneCell, cellParamCount, fluxLayout,
  createRandomCellGenome, mutateCell, crossCell, growCell, phenotype, cellClass });
