# Cycle 136 (cycle136_v136, Law 154) — Held Frozen `v64`; Strictly Local Cooperative Lateral Inhibition (`D4_coopLat98_sh`) Sets New All-Time Unseen `m5 = +0.2826` (`CF = +0.5053`, `+0.0223`) with Exact 0% `DF/ST` Bleed

**Discovery (Confirmed, Grown)** — Cycle 136 **cleanly held frozen `v64`** (`tissue.js === tissue_v64.js`, keeping frozen genome `runs/cycle116_v116/best_genome.json` and `holdout.js` untouched). Across 2 balanced 10-seed 4-world screening rounds (27 configs on `v64 + D2_dtGain_190 + F0_fastLoop`) and 1 single-pass 600-episode unseen confirmation (`eval15_rand`, 30 seeds `2001–2015` + `3001–3015`, all 4 worlds):

- **New all-time unseen `m5 = +0.2826` (`+0.0050` over `v64` `+0.2776`):** Strictly local cooperative dendritic lateral motor inhibition + sharper variance normalization (`D4_coopLat98_sh`: `_num = _hSum[_m] - 0.98 * _sumMean`, `_den = sqrt(180 + 1.3 * _hW2Sum[_m])`) drove a massive **`+0.0223`** jump on `CF` (`0.4830 -> 0.5053`, `4x: 0.5989 -> 0.6295`) with **exact `0.0000%` bleed** onto `DF` (`0.2060`) and `ST` (`0.1060`), `4/4` overall monotonicity, `nan = 0`, `rRat = 1.00`, and `1x = 102.4 ms`.
- **Why `v64` is held (no gate bending, zero confirm retries):** Because `D4_coopLat98_sh` was applied uniformly across all scales (`0.5x..8x`), it boosted `0.5x` (`+0.0098`) and over-saturated `tanh(_z)` at `8x` on `DT`/`CF`, missing the `v65` promotion gates on `8x` (`0.3469 < 0.3550`), `slope` (`0.1356 < 0.1493`), `wMn` (`12/16 < 15/16`), `DT` (`0.3129 < 0.3153`), and `ST` (`0.1060 < 0.1080`).

## Part 1 — Balanced 10-Seed 4-World Screening (2 Rounds, 27 Configs on `v64 + D2_dtGain_190 + F0_fastLoop`)

- **Round 1 (`probe_r1.json`, 143.9s, 16 configs):** All 15 variants trailed `0_base_D2fast` (`m5 = 0.2907`, `DF = 0.2177`, `ST = 0.1040`, `DT = 0.3222`, `CF = 0.5190`):
  - **Family A (Presynaptic efference-copy momentum trace & 2-step lag, `A1..A7`) falsified:** Leaky motor momentum `e_m(t) = beta * e_m(t-1) + (1 - beta) * am(t)` (`beta = 0.25, 0.45, 0.65, 0.80`, both `J+JB` and `J`-only, plus 2-step lag `lag2 = 0.50`) raised `corST` from `0.774 -> 0.823`, **but** introduced closed-loop phase lag that hurt `ST` (`0.1040 -> 0.0752..0.0965`, `8x: 0.171 -> 0.053..0.112`) and `DF` (`0.2177 -> 0.1481..0.1870`).
  - **Family B1 (Aggressive local relay-coverage curves on `_scScale`, `B1..B5`) falsified:** Hill `n=2` (`K = 45, 55, 65`), shifted knee (`c0 = 12, K = 50`), and `pow 1.4` fixed the `0.5x -> 1x` dip on `DF`/`ST` (`B1_hill2_45` `wMn = 13`, `B4_knee_c12K50` `ST` 4/4 mono & `slope = 0.2294`), but crushed `0.5x` (`DF: 0.167 -> 0.017..0.109`) and over-drove `ST 8x` (`0.171 -> 0.056..0.133`), dropping `m5` to `0.2689..0.2803`.
  - **Family B2 (Grown spiking `->M` amplification, `C1..C3`) falsified:** Sparse-reward `CELL_MOTOR` `synDrive` `1.35x` (`m5 = 0.2739`), global `synDrive` `1.30x` (`m5 = 0.2687`, crashed `CF` `0.5190 -> 0.4810` and `slope` `0.2082 -> 0.1031`), and sparse-reward `->M` R-STDP `1.60x` (`m5 = 0.2740`) all regressed `DF` and `ST`.
- **Round 2 (`probe_r2.json`, 101.6s, 11 configs):**
  - **Gentle `_scScale` curves (`R1..R5`) ruled out:** `K = 75`, `K = 90 g = 1.15`, `pow 1.20 g = 1.08`, `hill 1.5 K = 55`, and `knee c0 = 4 K = 65` all trailed `0_base_D2fast` (`m5 = 0.2760..0.2786`).
  - **Cooperative dendritic (`_d1Coop / _coopDrv`) winners (0% `DF/ST` bleed):**
    - `D2_coopLr18_d994` (`_desCoop` LR `0.13 -> 0.18`, `_effDecH` `0.997 -> 0.994`): **`m5 = 0.2937`** (`+0.0030`), `CF = 0.5306` (`+0.0116`), `wMn = 13`.
    - `D4_coopLat98_sh` (`coopLat = 0.98`, `coopDen = sqrt(180 + 1.3 * _hW2Sum[_m])`): **`m5 = 0.2925`** (`+0.0018`), `DT = 0.3244`, `CF = 0.5240`, `8x = 0.3888`, `wMn = 13`.
    - `D1_coopDec992` (`0.2846`), `D3_coopLr22_d992` (`0.2807`), and `D5_coopDead17` (`0.2889`) trailed `0_base_D2fast`.

## Part 2 — Official 600-Episode Unseen Confirmation (`eval15_rand`, 30 seeds, 4 worlds, 75.5s)

| Candidate | m5 | 0.5x | 1x | 2x | 4x | 8x | slope | mono | wMn | DF (8x) | ST (8x) | DT | CF | corDF | corST | rRat | ms1x | nan |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `0_base_v64` (held) | 0.2776 | 0.2015 | 0.2347 | 0.2769 | 0.3241 | 0.3508 | 0.1493 | 4/4 | 14/16 | 0.2060 (0.259) | 0.1060 (0.140) | 0.3153 | 0.4830 | 0.631 | 0.775 | 1.00 | 113.5 | 0 |
| `0_base_D2fast` | 0.2782 | 0.2015 | 0.2347 | 0.2769 | 0.3266 | **0.3511** | **0.1496** | **4/4** | **14/16** | 0.2060 (0.259) | 0.1060 (0.140) | **0.3170** | 0.4836 | 0.631 | 0.775 | 1.00 | 102.7 | 0 |
| `D2_coopLr18_d994` | 0.2776 | 0.2037 | 0.2210 | **0.2849** | 0.3335 | 0.3447 | 0.1410 | 4/4 | 12/16 | 0.2063 (0.259) | 0.1070 (0.142) | 0.3073 | 0.4897 | 0.630 | 0.776 | 1.00 | **99.8** | 0 |
| **`D4_coopLat98_sh`** | **0.2826** | **0.2113** | **0.2410** | 0.2799 | **0.3337** | 0.3469 | 0.1356 | **4/4** | 12/16 | 0.2060 (0.259) | 0.1060 (0.140) | 0.3129 | **0.5053** | 0.631 | 0.775 | 1.00 | 102.4 | **0** |

### Per-World Scale Breakdown (600-ep)
- **`DF`:** `0_base_v64` / `0_base_D2fast` / `D4_coopLat98_sh` identical: `0.1732 0.1575 0.2112 0.2291 0.2592`
- **`ST`:** `0_base_v64` / `0_base_D2fast` / `D4_coopLat98_sh` identical: `0.0879 0.0831 0.1012 0.1175 0.1404`
- **`DT`:** `0_base_D2fast` `0.2663 0.2720 0.3244 0.3583 0.3640` vs `D4_coopLat98_sh` `0.2666 0.2638 0.3197 0.3586 0.3557`
- **`CF`:** `0_base_D2fast` `0.2786 0.4262 0.4708 0.6017 0.6407` vs `D4_coopLat98_sh` `0.3175 0.4596 0.4875 0.6295 0.6323` (`+0.0389` at `0.5x`, `+0.0334` at `1x`, `+0.0167` at `2x`, `+0.0306` at `4x`, `-0.0084` at `8x`)

## Verification & MD5s

- `node /workspace/genesis/verify.js`: verified at end of cycle (see below).
- `/workspace/genesis/tissue.js`: `741cb419814531e614ba898bea445f88` (identical to `tissue_v64.js`)
- `/workspace/genesis/tissue_v64.js`: `741cb419814531e614ba898bea445f88`
- `/workspace/genesis/tissue_v63.js`: `f3b8b60f5c33f97464b351bdbdbad432` (intact)
- `/workspace/genesis/runs/cycle116_v116/best_genome.json`: `61e07227984e1db8626068058469dcef` (frozen)
- `/workspace/genesis/holdout.js`: `05af5c4410c2e1dcd7421f687ccc9939` (untouched)

## Journey Ladder & Sharpest Next Bottleneck (Cycle 137)

- **Journey ladder:** **Rung 4 of 5** (holding frozen `v64` at `m5 = +0.2776, 8x = +0.3508`, with `D4_coopLat98_sh` proving `m5 = +0.2826` and `CF = +0.5053` on unseen 600-ep!).
- **Sharpest Cycle 137 bottleneck:**
  1. **Decompose & SNR-gate `D4_coopLat98_sh` on `_coopDrv`:** `D4_coopLat98_sh` jumped `CF` by `+0.0223` (`4x: 0.5989 -> 0.6295`) and `m5` to `+0.2826`, but because `coopDen = sqrt(180 + 1.3 * w2)` was applied uniformly across all scales, it over-saturated `tanh(_z)` at `8x` (`CF 8x: 0.6407 -> 0.6323`, `DT 8x: 0.3640 -> 0.3557`) and lifted `0.5x` (`+0.0098`), cutting `slope` to `0.1356`. Cycle 137 should cleanly separate **lateral motor-pool opponent inhibition** (`coopLat = 0.88..1.00`, keeping `coopDen` intact or scaling `coopDenW` up at `8x`) from **`_snrM[_m]`-gated high-SNR activation** (`_hDendMCnt[_m] > 74`) so `4x/8x` capture the `+0.03` `CF` & `+0.008` `DT` gain without over-saturating `8x` or lifting `0.5x` — directly targeting `m5 >= +0.2840`, `8x >= +0.3580`, `slope >= +0.1550`, `DT >= 0.3170`, `CF >= 0.5050`.
  2. **Note on `ST` / `DF` 10-seed screening bias:** Notice `0_base_D2fast` has a `+0.0125` lucky draw on the 10-seed set (`0.2907` vs `0.2782` on 30 seeds, driven by `DF 8x = 0.304` vs `0.259` and `ST 8x = 0.171` vs `0.140`). Any chaotic perturbation to `DF`/`ST` looks artificially `-0.01` worse on 10 seeds; keep that in mind when judging `ST`/`DF` mechanisms.
