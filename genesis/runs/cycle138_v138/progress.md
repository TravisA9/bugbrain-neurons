# Cycle 138 (cycle138_v138, Law 156) — Held Frozen `v64`; `CF`/`DT` `8x` Error Autopsy Exposes Dense-Valence `_hDend` Desensitization & Post-Flip Spiking Conflict, While NE Motor Depotentiation Lifts Unseen `CF` to `+0.4914` & `8x` to `+0.3517`

**Finding (Confirmed, Grown)** — Cycle 138 **cleanly held frozen `v64`** (`tissue.js === tissue_v64.js`, keeping `tissue_v63.js`, frozen genome `runs/cycle116_v116/best_genome.json`, and `holdout.js` untouched). Following a targeted `CF`/`DT` `8x` error autopsy, 2 balanced 10-seed 4-world screening rounds (34 configs on `v64 + D2_dtGain_190 + F0_fastLoop`), and 1 single-pass 600-episode unseen confirmation (`eval15_rand`, 30 seeds `2001–2015` + `3001–3015`, all 4 worlds):

- **Carried base (`0_base_D2fast` = `v64 + D2_dtGain_190 + F0_fastLoop`) confirmed again:** `m5 = +0.2782`, `8x = +0.3511`, `slope = +0.1496`, `4/4` mono, `14/16` wMn, `DT = +0.3170`, `CF = +0.4836`, `0%` `DF/ST` bleed, `ms1x = 96.5 ms` (`22%` faster than `v64`).
- **Why `v64` is held (zero confirm retries):** Stronger local norepinephrine (`_neSig`) depotentiation of motor spiking weights (`R5_neW35_WF65`) lifted unseen `CF` to `+0.4914` (`+0.0084` over `v64`), `ST` to `+0.1087` (`+0.0027`), `DF` to `+0.2069` (`+0.0009`), and `DT 8x` to `+0.3652`, while `R6_neW25WF50_lr22` reached `8x = +0.3517`, `slope = +0.1661`, `DF = +0.2092`, `DT 8x = +0.3662`, `wMn = 14/16`. However, uniform slow-weight (`w`) NE reset regressed `DT` at `0.5x–4x` (`0.3153 -> 0.3052..0.3119`) and `CF 8x` (`0.6407 -> 0.6323..0.6351`), missing the direct `v65` promotion gates (`m5 >= 0.2825`, `8x >= 0.3560`, all 4 worlds `>= v64`).

## Part 1 — Targeted `8x` Error Autopsy on `CF` and `DT` (`0_base_D2fast`, 10 seeds `2001–2005` + `3001–3005`, `1x, 4x, 8x`)

Script: `/workspace/genesis/runs/cycle138_v138/autopsy_c138.js`

### 1. `CF` (`context_flip_kcue`) Error Decomposition
- **Pair composition & weight mass at `8x` (`nN = 512`):** `H` conjunctive coverage = `41.2%`; `_hDend` pairs = `37.2%` `cue×ctx` (`63.9%` of `|_hDendW|` mass), `30.0%` `cue×cue` (`21.7%` mass), `18.9%` `cue×t` (`8.1%` mass), `4.7%` `ctx×ctx` (`3.2%` mass).
- **Post-flip reversal lag & spiking drive conflict at `8x`:**
  - `init(0–63)`: `win% = 60.0%`, `act% = 47.5%` (lower than `4x`'s `59.4%`), `hD% = 55.3%`, `syn% = 56.4%`, `absZ = 0.39`.
  - `preSS(64–191)`: `win% = 86.3%`, `act% = 73.8%`, `hD% = 78.5%`, `syn% = 57.7%`, `|hD| = 1.96`, `|syn| = 0.75`, `z>2% = 19.7%`.
  - `post0–15`: `win% = 70.0%`, `act% = 56.9%`, `hD% = 61.9%`, **`syn% = 38.1%`** (`|syn| = 0.70`, actively opposing the oracle!), `neSig = 0.099` (vs `0.149` at `4x`).
  - `post16–40`: `win% = 100.0%`, `act% = 67.5%`, `hD% = 75.4%`, **`syn% = 37.5%`** (`|syn| = 0.70`), `neSig = 0.300` (vs `0.430` at `4x`), `z>2% = 30.0%`.
  - `post41–100`: `win% = 92.5%`, `act% = 77.0%`, `hD% = 79.2%`, **`syn% = 45.3%`**, `z>2% = 45.5%`, `w>2% = 24.5%`.
  - `lateSS(292+)`: `win% = 95.0%`, `act% = 70.4%`, `hD% = 79.8%`, `syn% = 57.4%`, `z>2% = 35.1%`, **`w>2% = 26.9%`**.
  - `_hDendW` cosine `cos(pre191, post)` at `8x`: `+16 = 0.980`, `+40 = 0.871`, `+100 = 0.623`, `end = 0.406` (non-conjunctive `cue×cue`/`cue×t` weights never reset because `_neSig` has zero decay on `_hDendW`).

### 2. `DT` (`drifting_thermotaxis`) Error Decomposition
- **`_hDend` is 99.2% silent at `8x`:** Even though `51.1%` of `_hDend` pairs are `temp×grad` (`55.6%` of weight mass), `_hDendDrv` is nonzero on only `31 / 4000` steps at `8x` (`max|_hDendW| = 0.2434 < 0.25` deadzone; `818 / 4000` at `4x`). Cause: dense every-step valence (`extRateEma = 1.000`) drives quadratic desensitization `1 + 14 * _rExt^2 = 15.0`, cutting `_effLrH` by `8.3×` vs `CF`, while `_d1Dead = 1.0` disables the `c0 = 74` deadzone lowering.
- **Spiking drive & inertia lag:** `DT` is driven almost entirely by spiking `synDiff` (`|syn| = 0.19 -> 0.40`, `synC = 0.057 -> 0.146`, `far: 0.160`, `near: -0.027`, `postSignFlip: actC = -0.085, synC = -0.001`). `H`-neuron firing saturation is negligible (`hSat% = 0.4–1.1%`).
- **Regime separation across all 4 worlds (`nN = 512`):** `DF maxExtEma = 0.116`, `ST maxExtEma = 0.083`, `CF maxExtEma = 0.297 (maxNE = 1.000)`, `DT maxExtEma = 1.000`.

## Part 2 — Balanced 10-Seed 4-World Screening (2 Rounds, 34 Configs on `0_base_D2fast`)

- **Round 1 (`probe_r1.json`, 167.9s, 19 configs):**
  - **Family A (Waking up `_hDend` on `DT` via linear/sqrt desensitization & deadzone lowering — `A1..A6`):** **Ruled out decisively.** Every variant regressed `DT 8x` (`0.3715 -> 0.2480..0.3155`) and `m5` (`0.2907 -> 0.2637..0.2858`). Because `DT` has 2nd-order velocity inertia (`vx = 0.78*vx + 1.6*(m0-0.5)`), instantaneous-valence `_hDend` learning fights the phase-lagged gradient follower; desensitization on dense valence was protecting `DT`.
  - **Family B (Local NE depotentiation — `B1..B5`):** Ungated `_hDendW` NE decay (`B1..B4`) hurt `0.5x/1x` `CF`, though `B1_neDec03` lifted `CF 8x` (`0.7025 -> 0.7107`). **`B5_neSpk25_50`** (stronger local `_neSig` motor spiking reset `w: 0.1->0.25, wf: 0.2->0.5`) jumped to **`m5 = 0.2931 (+0.0024)`, `8x = 0.3919 (+0.0048)`, `wMn = 13`, `DF = 0.2225`, `ST = 0.1051`, `CF = 0.5322 (+0.0132)`, `DT 8x = 0.3826 (+0.0111)`, `CF 8x = 0.7107 (+0.0082)`**.
  - **Family C (Asymmetric punishment, soft bound, faster decay — `C1..C4`):** `C3_softBnd004` lifted `8x` (`0.3892`) and `CF 8x` (`0.7107`) by curbing `w>2%` pinning, but hurt `1x–4x` ungated. `C1_asymPun15` lifted `DT` (`0.3249`) but dipped `CF`.
  - **Family D (Sensory adaptation rate & SNR-gated LR — `D1..D3`):** `D1_sAdapt010` lifted `DT` (`0.3263`) but adapted away the constant context cue on `CF` (`CF 8x: 0.7025 -> 0.6446`).
- **Round 2 (`probe_r2.json`, 138.2s, 15 configs):**
  - Mapped `neSpkW / neSpkWF`, motor NE re-learning boost (`neLrM = 2.2`), lower NE threshold (`neThr = 0.30` — regressed), and SNR-gated `softBound`/`neDec` (`R9..R14`).
  - Top 3 finalists advancing to single-pass 600-ep unseen confirmation: `R4_neW25_WF50` (`m5 = 0.2931, 8x = 0.3919`), `R5_neW35_WF65` (`m5 = 0.2920, 8x = 0.3907, DT 8x = 0.3858`), and `R6_neW25WF50_lr22` (`m5 = 0.2918, 8x = 0.3905, wMn = 14, DF = 0.2314, DT 8x = 0.3850`).

## Part 3 — Official Single-Pass 600-Episode Unseen Confirmation (`eval15_rand`, 30 seeds, 4 worlds, 92.5s)

| Candidate | m5 | 0.5x | 1x | 2x | 4x | 8x | slope | mono | wMn | DF (8x) | ST (8x) | DT | CF | corDF | corST | rRat | ms1x | nan |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `0_base_v64` (held) | 0.2776 | 0.2015 | 0.2347 | 0.2769 | 0.3241 | 0.3508 | 0.1493 | 4/4 | 14/16 | 0.2060 (0.259) | 0.1060 (0.140) | 0.3153 | 0.4830 | 0.631 | 0.775 | 1.004 | 124.1 | 0 |
| `0_base_D2fast` | **0.2782** | 0.2015 | 0.2347 | 0.2769 | **0.3266** | 0.3511 | 0.1496 | **4/4** | **14/16** | 0.2060 (0.259) | 0.1060 (0.140) | **0.3170** | 0.4836 | 0.631 | 0.775 | 1.004 | **96.5** | 0 |
| `R4_neW25_WF50` | 0.2765 | 0.1947 | 0.2387 | 0.2776 | 0.3208 | 0.3507 | 0.1560 | 4/4 | 13/16 | 0.2056 (0.259) | 0.1072 (0.146) | 0.3069 | 0.4864 | 0.632 | 0.776 | 1.006 | 97.1 | 0 |
| `R6_neW25WF50_lr22` | 0.2761 | 0.1856 | 0.2412 | 0.2784 | 0.3236 | **0.3517** | **0.1661** | 4/4 | **14/16** | **0.2092** (0.259) | 0.1058 (0.146) | 0.3119 | 0.4774 | 0.632 | 0.777 | 1.006 | 98.4 | 0 |
| `R5_neW35_WF65` | 0.2781 | 0.1958 | **0.2452** | **0.2825** | 0.3176 | 0.3493 | 0.1535 | 4/4 | 13/16 | 0.2069 (0.259) | **0.1087** (0.140) | 0.3052 | **0.4914** | 0.631 | 0.775 | 1.005 | 103.8 | 0 |

### Per-Scale `DT` & `CF` Breakdown (600-ep)
- **`DT`:**
  - `0_base_v64`: `0.2663 0.2720 0.3244 0.3510 0.3629` (mean `0.3153`)
  - `0_base_D2fast`: `0.2663 0.2720 0.3244 0.3583 0.3640` (mean `0.3170`)
  - `R4_neW25_WF50`: `0.2573 0.2530 0.3199 0.3421 0.3623` (mean `0.3069`)
  - `R6_neW25WF50_lr22`: `0.2652 0.2500 0.3337 0.3442 0.3662` (mean `0.3119`)
  - `R5_neW35_WF65`: `0.2569 0.2505 0.3221 0.3314 0.3652` (mean `0.3052`)
- **`CF`:**
  - `0_base_v64`: `0.2786 0.4262 0.4708 0.5989 0.6407` (mean `0.4830`)
  - `0_base_D2fast`: `0.2786 0.4262 0.4708 0.6017 0.6407` (mean `0.4836`)
  - `R4_neW25_WF50`: `0.2813 0.4345 0.4875 0.5933 0.6351` (mean `0.4864`)
  - `R6_neW25WF50_lr22`: `0.2312 0.4401 0.4791 0.6017 0.6351` (mean `0.4774`)
  - `R5_neW35_WF65`: `0.2702 0.4652 0.5070 0.5822 0.6323` (mean `0.4914`)

## Verification & MD5s

- `/workspace/genesis/tissue.js`: `741cb419814531e614ba898bea445f88` (identical to `tissue_v64.js`)
- `/workspace/genesis/tissue_v64.js`: `741cb419814531e614ba898bea445f88`
- `/workspace/genesis/tissue_v63.js`: `f3b8b60f5c33f97464b351bdbdbad432` (intact)
- `/workspace/genesis/runs/cycle116_v116/best_genome.json`: `61e07227984e1db8626068058469dcef` (frozen)
- `/workspace/genesis/holdout.js`: `05af5c4410c2e1dcd7421f687ccc9939` (untouched)

## Journey Ladder & Sharpest Next Bottleneck (Cycle 139)

- **Journey ladder:** **Rung 4 of 5** (holding frozen `v64` at `m5 = +0.2776, 8x = +0.3508`, carried base `0_base_D2fast` at `m5 = +0.2782, 8x = +0.3511, slope = +0.1496`).
- **Sharpest Cycle 139 bottleneck:**
  1. **Why `CF 8x` is stuck at `0.6407` despite `95%` late trial wins:** Our autopsy pinpointed two remaining structural ceilings at `8x`: (a) `init(0–63)` accuracy at `8x` is only `47.5%` (`win% = 60.0%`, *worse* than `4x`'s `59.4% / 65.0%`) because `~215` dendritic pairs generate `3×` larger early noise (`absZ = 0.39` vs `0.14`) before weights converge, and (b) `30%` of `_hDend` pairs are non-conjunctive `cue×cue` (`21.7%` weight mass) + `19%` `cue×t` (`8.1%` mass) that permanently oppose post-flip adaptation. Adding **local variance/SNR-weighted dendritic pair selection or local heterosynaptic pruning** (pruning/downweighting low-correlation or redundant `_hDend` pairs as `H` scales up, and gating `neSpk` fast-weight `wf` reset without erasing slow `w` on `DT`) directly attacks the `8x` representation ceiling without hurting `0.5x–4x`.
  2. **Why `DT 8x` is stuck at `0.3640`:** `DT` relies 99.2% on the spiking `S->M / H->M` pathway, whose `postSignFlip` cosine is `-0.001` (`actC = -0.085`) and `near` cosine is `-0.027`. Targeting **spiking `H->M` eligibility time constant / velocity-aware (derivative) sensory pre-traces** or **`H`-layer predictive coding (`Urbanczik-Senn`) selectivity** on `DT` (where `_hDend` is rightly desensitized) is the cleanest path to pushing `DT 8x > 0.39`.
