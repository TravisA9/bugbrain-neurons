# Cycle 133 (cycle133_v133, Law 151) — Direct Frozen Promotion to `v64` (`C3_noSh_74_06_90`): All-Time Unseen `m5 = +0.2776`, First-Ever `8x = +0.3508`, `slope = +0.1493`, `CF = +0.4830`

**Progress (Confirmed, Grown)** — Cycle 133 **directly promoted frozen `v64`** (`tissue.js === tissue_v64.js`, keeping frozen genome `runs/cycle116_v116/best_genome.json` untouched) after **`C3_noSh_74_06_90`** cleared **every single promotion gate** on the single official 600-episode unseen benchmark (`eval15_rand`, 30 seeds `2001–2015` + `3001–3015`, all 4 worlds):

- **Law 151 (`v64`, strictly local, zero full-matrix RLS, zero body/task-specific wiring):**
  1. **Strictly local per-motor divisive cortical readout normalization** (`M6_perMot_185`: RMSprop + `jDec 0.9998` + `vImm` NLMS + `ext 0.04` + per-motor gain cap `1.85`).
  2. **Strictly local cortical-to-spiking habit consolidation** (`R2_H2`: `hmHabit = 0.03`, `hmHabitDec = 0.05` on grown `->M` synapses gated by local `_cwFmGateM`).
  3. **Strictly local sparse-regime Hill dendritic-SNR deadzone relaxation** on each motor neuron's own grown dendritic pool count `_hDendMCnt[_m]` (`c0 = 74, K = 6, delta = 0.090`, keeping `0.5x–2x` 100% at `0.250` for noise rejection while unlocking `~0.177` at `4x` and `~0.164` at `8x`).
- **All-time unseen records on official 600-ep (`eval15_rand`):**
  - **`m5 = +0.2776`** (`+0.0094` over `v63`, clearing `>= +0.2735` by `+0.0041`, beating even earlier full-matrix RLS highs)
  - **`8x = +0.3508`** (**first-ever > `+0.3500`**, `+0.0223` over `v63`, clearing `>= +0.3330`)
  - **`slope = +0.1493`** (`+0.0132` over `v63`, clearing `>= +0.1361`)
  - **`4/4` overall monotonicity** (`0.2015 < 0.2347 < 0.2769 < 0.3241 < 0.3508`, `14/16` per-world mono)
  - **`DF = +0.2060` (`8x = +0.2592`)** (`+0.0118` mean and `+0.0380` at `8x` over `v63`, clearing `>= +0.1950`)
  - **`ST = +0.1060` (`8x = +0.1404`)** (`+0.0049` mean over `v63`, clearing `>= +0.1050`)
  - **`DT = +0.3153`** (exact `0.0000%` bleed, **PASS**)
  - **`CF = +0.4830` (`4x = +0.5989`, `8x = +0.6407`)** (`+0.0206` over `v63`, `+0.0557` at `4x` and `+0.0474` at `8x`, **PASS**)
  - **`nan = 0`**, **`rRat = 1.00`**, **`1x = 103.1 ms`** (19% faster than `v63`'s `127.8 ms`).

## Part 1 — Balanced 10-Seed 4-World Screening (2 Rounds, 24 Configs)

- **Round 1 (`probe_r1.json`, 111.4s, 12 configs):**
  - Raising the local dendritic-pool knee to `c0 = 68–74` with sharper `K = 6` and `delta = 0.080–0.095` completely eliminated `D1`'s `CF 2x` leakage while unlocking `CF 4x` (`0.6116 -> 0.6612`).
  - `C3_shH_74_06_90` led Round 1 at `m5 = 0.2885`, `4x = 0.3545`, `8x = 0.3799`, `DF = 0.2177 (0.304)`, `CF = 0.5124` (vs `v63` `0.5058`), `DT = 0.3241`.
- **Round 2 (`probe_r2.json`, 114.2s, 12 configs):**
  - Removing cortical shunting on `C3` (`R2_2_C3_noSh`: `c0 = 74, K = 6, delta = 0.090`) outperformed all shunted variants (`immShunt: "hard"`, `"immCnt"`, smooth `1/(1+10*_immC)`) and all `hmHabit` tweaks (`0.025, 0.035, habSnr`): `m5 = 0.2895`, `8x = 0.3919`, `slope = 0.2130`, `DF = 0.2177 (0.304)`, `ST = 0.1040 (0.171)`, `DT = 0.3241`, `CF = 0.5124`, `wMn = 13/16`.
  - Why no shunting beat hard shunting: with `c0 = 74, K = 6`, `0.5x–2x` stay untouched at `0.250`, and at `4x/8x` the larger dendritic pool has high enough SNR to help `ST 8x` cleanly without a mid-life deadzone step discontinuity when `_immC` turns on.

## Part 2 — Official 600-Episode Unseen Confirmation (`eval15_rand`, 30 seeds, 4 worlds, 55.8s)

| Candidate | m5 | 0.5x | 1x | 2x | 4x | 8x | slope | mono | wMn | DF (8x) | ST (8x) | DT | CF | corDF | corST | rRat | ms1x | nan |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `0_base_v63` | 0.2682 | 0.1924 | **0.2372** | **0.2775** | 0.3056 | 0.3285 | 0.1361 | 4/4 | **16/16** | 0.1942 (0.2212) | 0.1011 (0.1366) | 0.3153 | 0.4624 | 0.630 | 0.765 | 1.00 | 127.8 | 0 |
| **`C3_noSh_74_06_90` (v64)** | **0.2776** | **0.2015** | 0.2347 | 0.2769 | **0.3241** | **0.3508** | **0.1493** | **4/4** | 14/16 | **0.2060** (**0.2592**) | **0.1060** (**0.1404**) | **0.3153** | **0.4830** | **0.631** | **0.775** | **1.00** | 103.1 | **0** |
| `C3_shH_74_06_90` | 0.2769 | 0.2015 | 0.2347 | 0.2769 | 0.3239 | 0.3476 | 0.1461 | 4/4 | 14/16 | 0.2054 (0.2559) | 0.1039 (0.1309) | 0.3153 | 0.4830 | 0.631 | 0.775 | 1.00 | **96.6** | 0 |

### Per-World Scale Breakdown (600-ep)
- **`DF`:** `v63` `0.1542 0.1676 0.2078 0.2201 0.2212` -> **`v64`** `0.1732 0.1575 0.2112 0.2291 0.2592` (`+0.0380` at `8x`)
- **`ST`:** `v63` `0.0707 0.0831 0.1070 0.1079 0.1366` -> **`v64`** `0.0879 0.0831 0.1012 0.1175 0.1404` (`+0.0096` at `4x`, `+0.0038` at `8x`)
- **`DT`:** exact `0.2663 0.2720 0.3244 0.3510 0.3629` across all three (`0.0000%` bleed)
- **`CF`:** `v63` `0.2786 0.4262 0.4708 0.5432 0.5933` -> **`v64`** `0.2786 0.4262 0.4708 0.5989 0.6407` (`+0.0557` at `4x`, `+0.0474` at `8x`)

## Verification & MD5s

- `node /workspace/genesis/verify.js`: **PASS** (exit `0`, all 323 JS files syntax-checked, static holdout isolation PASS, 5/5 physics gate PASS, `1x = 197.3 ms/life < 200 ms`, `nan = 0`, `rRat = 1.286 <= 2.5`, 3-gen evolution smoke PASS).
- `/workspace/genesis/tissue.js`: `741cb419814531e614ba898bea445f88` (identical to `tissue_v64.js`)
- `/workspace/genesis/tissue_v64.js`: `741cb419814531e614ba898bea445f88`
- `/workspace/genesis/tissue_v63.js`: `f3b8b60f5c33f97464b351bdbdbad432` (intact)
- `/workspace/genesis/runs/cycle116_v116/best_genome.json`: `61e07227984e1db8626068058469dcef` (frozen)
- `/workspace/genesis/holdout.js`: `05af5c4410c2e1dcd7421f687ccc9939` (untouched)

## Journey Ladder & Next Bottleneck (Cycle 134)

- **Journey ladder:** **Rung 4 of 5** (monotonically scaling general local rules on unseen worlds — now with frozen `v64` promoted at `m5 = +0.2776`, `8x = +0.3508`, `slope = +0.1493`, zero full-matrix RLS).
- **Sharpest Cycle 134 bottleneck:**
  1. **`1x` dip in `DF` and `ST` (`14/16` wMn vs `v63`'s `16/16`):** Under `v64`, both `DF` (`0.1732 -> 0.1575`) and `ST` (`0.0879 -> 0.0831`) dip slightly from `0.5x` to `1x` because `M6_perMot_185` + `hmHabit` boosts `0.5x` while `1x` (`_cwMotH ~ 20`) has noisy habit consolidation before cortical relay density matures. Restoring `16/16` per-world monotonicity while lifting `1x–2x` (and keeping `0.5x` clean for `slope`) is the cleanest immediate win.
  2. **`ST` remains the weakest world (`+0.1060`, `8x = +0.1404`)** and **`1x` speed in `verify.js` is `197.3 ms/life`** (close to the `200 ms` ceiling) — Cycle 134 should also keep an eye on `1x` runtime headroom and target `ST`'s remaining `~0.11 -> 0.15+` headroom via strictly local spiking/dendritic credit assignment.
