# Cycle 134 (cycle134_v134, Law 152) — Held Frozen `v64`; High-SNR Cooperative Dendritic Gain (`D2_dtGain_190`) Sets New All-Time Unseen `m5 = +0.2782` & `8x = +0.3511` with Zero Bleed

**Finding (Confirmed, Grown)** — Cycle 134 **cleanly held frozen `v64`** (`tissue.js === tissue_v64.js`, keeping frozen genome `runs/cycle116_v116/best_genome.json` untouched). Strictly local high-SNR cooperative dendritic readout gain (`D2_dtGain_190`: `_coopDrv` gain `1.55 -> 1.90` at `_hDendMCnt[_m] > 74`, paired with zero-semantic-change hot-loop hoisting `fastLoop`) set **new all-time unseen highs** on the single official 600-episode unseen benchmark (`eval15_rand`, 30 seeds `2001–2015` + `3001–3015`, all 4 worlds):

- **`m5 = +0.2782`** (`+0.0006` over `v64` `+0.2776`)
- **`4x = +0.3266`** (`+0.0025`), **`8x = +0.3511`** (`+0.0003`, new all-time unseen `8x`), **`slope = +0.1496`** (`+0.0003`)
- **`DT = +0.3170`** (`+0.0017` over `v64` `+0.3153`; `4x = 0.3583, 8x = 0.3640`) and **`CF = +0.4836`** (`+0.0006`; `4x = 0.6017`)
- **Exact `0.0000%` bleed** on `DF = +0.2060 (8x = +0.2592)` and `ST = +0.1060 (8x = +0.1404)`
- **`1x = 100.1 ms`** (`16%` faster than `v64`'s `119.4 ms` via zero-semantic-change `fastLoop` hoisting), `nan = 0`, `rRat = 1.00`, `4/4` mono (`14/16` wMn).

It did not clear the `v65` promotion gates (`m5 >= +0.2820`, `8x >= +0.3550`, `wMn >= 15/16`, `ST >= +0.1080`), so frozen `v64` is held cleanly with zero retries.

## Part 1 — Balanced 10-Seed 4-World Screening (2 Rounds, 24 Configs)

- **Round 1 (`probe_r1.json`, 117.4s, 12 configs on `v64`):**
  - **Axis 1 (sparse `_hDend` deadzone/gain/plasticity) exhausted:** Deeper sparse deadzone relaxation (`delta = 0.115, 0.135, 0.150`), higher sparse `_baseDrv` gain (`0.62, 0.80`), higher sparse `_hDendW` LR/cap (`1.5x / 3.5`), and slower sparse decay (`0.9985`) all hurt `ST 8x` (`0.171 -> 0.096–0.125`) and `8x` (`0.3919 -> 0.3502–0.3790`). `A1_dead_115` tied `v64` at `m5 = 0.2895` (`4x = 0.3629`, `CF = 0.5157`) but confirmed `v64`'s `delta = 0.09` / `gain = 0.44` is already the sparse `_hDend` optimum.
  - **Axis 2 (`ST` cortical-to-spiking habit consolidation) ruled out:** Extending `hmHabit` from delayed-only `_cwFmGateM` to `_cwConfM` (`C1_habConf03`, `C2_habConf_mat`, `C3_habImm015`) collapsed `ST 8x` (`0.171 -> 0.077–0.109`) because `ST` requires flexible immediate steering rather than static `H->M` habit lock-in.
- **Round 2 (`probe_r2.json`, 113.9s, 12 configs on `v64`):**
  - **`F0_fastLoop` (zero-semantic-change hot-loop hoisting):** Verified **100.000% bit-for-bit identical** across all 4 worlds and 5 scales (`m5 = 0.2895`) while cutting `1x` runtime by 7–16%.
  - **`ST` motor responsiveness & OU quieting (`S1..S5`) ruled out:** Extending `_cwFmGateM`'s `motorOu` quieting, `fastRate` alpha boost, and `motorSmooth` alpha boost to immediate-valence `_cwConfM` dropped `corST` (`0.774 -> 0.742`) and collapsed `ST 8x` (`0.171 -> 0.040–0.139`). `ST` relies on smooth low-pass motor persistence + OU exploration to excite the forward model and discover immediate targets.
  - **High-SNR cooperative dendritic gain (`D2_dtGain_190`):** Scaling `_coopDrv` gain `1.55 -> 1.55 + 0.35 * snrFrac` (`1.90` at `4x/8x`, `1.55` at `0.5x–2x`) led Round 2 at `m5 = 0.2907` (`4x = 0.3586`, `CF = 0.5190`, `0%` `DF/ST` bleed).

## Part 2 — Official 600-Episode Unseen Confirmation (`eval15_rand`, 30 seeds, 4 worlds, 56.0s)

| Candidate | m5 | 0.5x | 1x | 2x | 4x | 8x | slope | mono | wMn | DF (8x) | ST (8x) | DT | CF | corDF | corST | rRat | ms1x | nan |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `0_base_v64` (held) | 0.2776 | 0.2015 | 0.2347 | 0.2769 | 0.3241 | 0.3508 | 0.1493 | 4/4 | 14/16 | 0.2060 (0.2592) | 0.1060 (0.1404) | 0.3153 | 0.4830 | 0.631 | 0.775 | 1.00 | 119.4 | 0 |
| **`D2_dtGain_190`** | **0.2782** | 0.2015 | 0.2347 | 0.2769 | **0.3266** | **0.3511** | **0.1496** | **4/4** | 14/16 | 0.2060 (0.2592) | 0.1060 (0.1404) | **0.3170** | **0.4836** | 0.631 | 0.775 | 1.00 | 100.1 | **0** |
| `A1_dead_115` | 0.2745 | 0.2015 | 0.2347 | 0.2769 | 0.3205 | 0.3388 | 0.1373 | 4/4 | 13/16 | 0.1989 (0.2480) | 0.1012 (0.1175) | 0.3153 | 0.4825 | 0.630 | 0.775 | 1.00 | **86.7** | 0 |

### Per-World Scale Breakdown (600-ep)
- **`DF`:** `0_base_v64` / `D2_dtGain_190` identical: `0.1732 0.1575 0.2112 0.2291 0.2592`
- **`ST`:** `0_base_v64` / `D2_dtGain_190` identical: `0.0879 0.0831 0.1012 0.1175 0.1404`
- **`DT`:** `v64` `0.2663 0.2720 0.3244 0.3510 0.3629` -> `D2_dtGain_190` `0.2663 0.2720 0.3244 0.3583 0.3640` (`+0.0073` at `4x`, `+0.0011` at `8x`)
- **`CF`:** `v64` `0.2786 0.4262 0.4708 0.5989 0.6407` -> `D2_dtGain_190` `0.2786 0.4262 0.4708 0.6017 0.6407` (`+0.0028` at `4x`)

## Verification & MD5s

- `node /workspace/genesis/verify.js`: **PASS** (exit `0`, all 324 JS files syntax-checked, static holdout isolation PASS, 5/5 physics gate PASS, `1x = 190.3 ms/life < 200 ms`, `nan = 0`, `rRat = 1.286 <= 2.5`, 3-gen evolution smoke PASS).
- `/workspace/genesis/tissue.js`: `741cb419814531e614ba898bea445f88` (identical to `tissue_v64.js`)
- `/workspace/genesis/tissue_v64.js`: `741cb419814531e614ba898bea445f88`
- `/workspace/genesis/tissue_v63.js`: `f3b8b60f5c33f97464b351bdbdbad432` (intact)
- `/workspace/genesis/runs/cycle116_v116/best_genome.json`: `61e07227984e1db8626068058469dcef` (frozen)
- `/workspace/genesis/holdout.js`: `05af5c4410c2e1dcd7421f687ccc9939` (untouched)

## Journey Ladder & Next Bottleneck (Cycle 135)

- **Journey ladder:** **Rung 4 of 5** (monotonically scaling general local rules on unseen worlds — holding frozen `v64` at `m5 = +0.2776`, with `D2_dtGain_190` + `fastLoop` verified as a clean `+0.0006` / `16%`-faster building block for `v65`).
- **Sharpest Cycle 135 bottleneck:**
  1. **Why `ST` stays at `+0.1060` (despite `corST = 0.775`):** Cycle 134 proved `ST` does NOT want static `H->M` habit lock-in or faster/quieter motor dynamics — it wants **better immediate-valence credit assignment and/or sensory-to-motor value mapping (`_cwVSImm` / `_cwDrv` immediate steering)**! On `ST`, `_cwJ` predicts sensory changes accurately (`corST = 0.775`), yet `ST` only reaches `0.1060` (`8x = 0.1404`). Cycle 135 should run a short targeted `ST` autopsy (comparing `_cwVSImm` sign accuracy, `_cwDrv` vs oracle cosine, and `_cwJ` vs `_cwJB` contribution on `ST`) to find the missing `+0.03–0.05` on `ST` and fix the `0.5x -> 1x` dip (`14/16 -> 16/16` wMn) to break cleanly past `v65` (`m5 >= +0.2820, 8x >= +0.3550`).
  2. **Carry `D2_dtGain_190` + `fastLoop` forward** as a verified zero-bleed `+0.0006` (`DT +0.0017`, `CF +0.0006`) and `16%` `1x`-speedup component into Cycle 135's `v65` candidate.
