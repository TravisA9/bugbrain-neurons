# ComputeLab `genesis/` — Meta-Developmental Discovery Engine

Clean-room, zero-dependency, 100% deterministic Node.js (CommonJS) spiking-brain discovery engine built directly around Travis's North Star Goal:

> Discover and prove a compact set of local developmental and learning rules that grow a self-regulating, modular spiking brain from scratch for any embodied, causal world — with no body-specific or task-specific hand-wiring — whose capability improves monotonically as neuron count scales up without retuning, verified by freezing the rules and succeeding on unseen bodies and tasks.

## Architecture & Files

- `rng.js` — Deterministic seeded PRNG (`mulberry32` + Box-Muller `randn`) and `hashSeed`.
- `genome.js` — Compact **14-parameter dimensionless, scale-invariant genome** (`wireCost`, `sproutRate`, `pruneThr`, `inhFrac`, `initConnRadius`, `targetRate`, `homeoTau`, `synBudget`, `predLr`, `predTau`, `valLr`, `eligFastTau`, `eligSlowTau`, `inhValGain`).
- `tissue.js` — Fast typed-array coupled spiking Tissue Kernel (~450 lines). General cell types only (`Sensor`, `Motor`, `Excitatory`, `Inhibitory`, `Modulator`). Combines spatial distance-penalized wiring, elastic spring relaxation + self-avoidance, spontaneous-wave overgrow-then-prune, continuous homeostatic scaling, unsupervised predictive/motor-babbling plasticity, and 3-factor multi-timescale eligibility + smooth valence plasticity.
- `worlds.js` — 4 radically different embodied causal training worlds:
  1. `delayed_foraging` (2D wheeled arena, `D=25` tick delayed valence)
  2. `scrambled_tripod` (3-thruster omnidirectional body with relative thrust normalization, permuted sensor channels & rotated angles each episode)
  3. `drifting_thermotaxis` (non-foraging continuous control inside a drifting temperature comfort band)
  4. `context_flip_kcue` (reflex-proof working-memory & `K`-cue capacity world with mid-life context flip)
- `holdout.js` — **LOCKED Graduation Exam** (never imported by `evolve.js`): unseen 4-thruster quad body with inverted sensor polarities + 2-step causal sequence task across unseen scales `0.5x (32)`, `2x (128)`, `8x (512)`.
- `physics_gate.js` — Automated pre-flight verifying all 4 training worlds + `holdout.js` (low wall-pinning, strong oracle margin, near-zero static reflex on `context_flip_kcue`).
- `evolve.js` — Parallel `worker_threads` elitist ES optimizer over all 4 training worlds at both `1x (64)` and `4x (256)` neurons.
- `autopsy.js` — Automated equation autopsy identifying the primary bottleneck (world, scale regression, or homeostatic/structural health).
- `verify.js` — End-to-end verification suite (syntax checks, holdout isolation, Physics Gate, `0.5x -> 8x` scale-invariance & speed benchmark, and 3-gen evolution smoke test).

## CLI Commands

```bash
# Run full end-to-end verification
node verify.js

# Run Physics Gate alone (5/5 worlds)
node physics_gate.js

# Run parallel multi-world, multi-scale evolution
node evolve.js --gens 20 --pop 24 --workers 8 --out ./runs/exp01

# Run automated autopsy on an existing run directory
node autopsy.js ./runs/exp01
```
