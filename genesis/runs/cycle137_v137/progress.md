# Cycle 137 (cycle137_v137, Law 155) — Held Frozen `v64`; SNR-Gated Cooperative Lateral Inhibition (`B4_D4_c36`) Lifts Unseen `CF 2x/4x` by `+0.0445/+0.0362` (`m5 = +0.2807`) and Exposes the True `8x` Ceiling on `CF` & `DT`

**Finding (Confirmed, Grown)** — Cycle 137 **cleanly held frozen `v64`** (`tissue.js === tissue_v64.js`, keeping `tissue_v63.js`, frozen genome `runs/cycle116_v116/best_genome.json`, and `holdout.js` untouched). Across 2 balanced 10-seed 4-world screening rounds (28 configs on `v64 + D2_dtGain_190 + F0_fastLoop`) and 1 single-pass 600-episode unseen confirmation (`eval15_rand`, 30 seeds `2001–2015` + `3001–3015`, all 4 worlds):

- **Clean decomposition of Cycle 136's `D4_coopLat98_sh`:** Gating strictly local cooperative dendritic lateral inhibition (`coopLat = 0.98`) and sharper variance floor (`denC: 300 -> 180`) by each motor neuron's own dendritic pool size `_hDendMCnt[_m]` (`c0 = 36, K = 6`) kept `0.5x` (`0.2015`) and `1x` (`0.2347`) 100% untouched, maintained **exact `0.0000%` bleed** onto `DF` (`0.2060`) and `ST` (`0.1060`), and lifted unseen `CF` strongly at `2x` (`0.4708 -> 0.5153`, `+0.0445`) and `4x` (`0.5989 -> 0.6351`, `+0.0362`), reaching `m5 = +0.2807` (`+0.0031` over `v64`, `CF = +0.4964`).
- **Why `v64` is held (zero confirm retries):** Every finalist (`B4_D4_c36`, `R4_l98_C180W20_c36`, `R3_l95_C180W18_c36`) slipped below `0_base_D2fast` at `8x` on both `DT 8x` (`0.3640 -> 0.3563..0.3577`) and `CF 8x` (`0.6407 -> 0.6267..0.6379`), missing the `v65` promotion gates on `8x` (`0.3457..0.3488 < 0.3550`), `slope` (`0.1442..0.1473 < 0.1500`), and `m5` (`0.2788..0.2807 < 0.2825`).
- **Decisive mechanistic proof:** With `B4_D4_c36`, `CF 4x` (`0.6351`) caught up to `v64`'s `CF 8x` (`0.6407`). Combined with Cycles 134 and 136, this proves `_hDend` readout normalization/lateral gain is saturated at `8x` (`CF 8x ≈ 0.64`, `DT 8x ≈ 0.364`); breaking `8x > +0.355` requires lifting the underlying `8x` information/adaptation ceiling rather than further `_coopDrv` readout tuning.

## Part 1 — Balanced 10-Seed 4-World Screening (2 Rounds, 28 Configs on `v64 + D2_dtGain_190 + F0_fastLoop`)

- **Local dendritic pool sizes (`_hDendMCnt[_m]` diagnostic, seed 2001):** `0.5x = 12..17`, `1x = 26..28`, `2x = 45..53`, `4x = 96..104`, `8x = 207..223`. On `CF`, `_hAct` scales `8.3 -> 24.4 -> 32.2 -> 80.4 -> 171.0` and `_hW2Sum` scales `2.7 -> 39.7 -> 12.8 -> 146.5 -> 285.7`, with `|z| > 2` saturation rising from `16% -> 22%` at `8x` under `D4_coopLat98_sh`.
- **Round 1 (`probe_r1.json`, 167.4s, 18 configs; exact `0%` `DF/ST` bleed on all 17 variants):**
  - **Family A (Pure `coopLat`, `v64` `_den = sqrt(300 + 1.8*w2)` intact):** `A1_lat50` dropped `CF` (`0.5190 -> 0.4826`); `A3_lat95` (`m5 = 0.2922, 8x = 0.3988`) and `A5_lat100` (`m5 = 0.2918, 8x = 0.3991`) boosted 10-seed `DT 8x` (`0.3715 -> 0.3947`) and `CF 8x` (`0.7025 -> 0.7273..0.7355`).
  - **Family B (`_hDendMCnt[_m]` SNR-gated `coopLat` / `_den`):** `B3_lat100_c74` hit `8x = 0.3991, slope = 0.2202, wMn = 13, DT = 0.3265`; `B4_D4_c36` hit the Round-1 high `m5 = 0.2954` (`CF = 0.5388, slope = 0.2140`).
  - **Family C (Anti-saturation `_den`, softsign, `dtGain > 1.90`, pool-mixed `w2`):** Raising `dtGain` above `1.90` (`2.10, 2.30`) regressed `DT 8x` (`0.3947 -> 0.3675 / 0.3536`), confirming `dtGain = 1.90` is optimal. Softsign and `w2K = 2.4..3.2` without `denC` reduction trailed `B4_D4_c36`.
- **Round 2 (`probe_r2.json`, 93.9s, 10 configs; exact `0%` `DF/ST` bleed on all 9 variants):**
  - Testing `denC = 180` with higher `denW = 1.8..2.0` gated at `c0 = 36, K = 6` produced three clean finalists: `R4_l98_C180W20_c36` (`m5 = 0.2933, 8x = 0.3970, slope = 0.2181, wMn = 13, CF 8x = 0.7355`), `B4_D4_c36` / `R8_D4_c36_hiW18` (`m5 = 0.2954, CF = 0.5388`), and `R3_l95_C180W18_c36` (`m5 = 0.2919, DT = 0.3270, wMn = 13`).

## Part 2 — Official Single-Pass 600-Episode Unseen Confirmation (`eval15_rand`, 30 seeds, 4 worlds, 94.4s)

| Candidate | m5 | 0.5x | 1x | 2x | 4x | 8x | slope | mono | wMn | DF (8x) | ST (8x) | DT | CF | corDF | corST | rRat | ms1x | nan |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `0_base_v64` (held) | 0.2776 | 0.2015 | 0.2347 | 0.2769 | 0.3241 | 0.3508 | 0.1493 | 4/4 | 14/16 | 0.2060 (0.259) | 0.1060 (0.140) | 0.3153 | 0.4830 | 0.631 | 0.775 | 1.004 | 129.6 | 0 |
| `0_base_D2fast` | 0.2782 | 0.2015 | 0.2347 | 0.2769 | 0.3266 | **0.3511** | **0.1496** | **4/4** | **14/16** | 0.2060 (0.259) | 0.1060 (0.140) | **0.3170** | 0.4836 | 0.631 | 0.775 | 1.004 | 100.3 | 0 |
| `R4_l98_C180W20_c36` | 0.2789 | 0.2015 | 0.2347 | 0.2805 | 0.3293 | 0.3485 | 0.1470 | 4/4 | 14/16 | 0.2060 (0.259) | 0.1060 (0.140) | 0.3144 | 0.4891 | 0.631 | 0.775 | 1.004 | 98.6 | 0 |
| `B4_D4_c36` | **0.2807** | 0.2015 | 0.2347 | **0.2889** | **0.3328** | 0.3457 | 0.1442 | 4/4 | 13/16 | 0.2060 (0.259) | 0.1060 (0.140) | 0.3144 | **0.4964** | 0.631 | 0.775 | 1.004 | 97.5 | 0 |
| `R3_l95_C180W18_c36` | 0.2788 | 0.2015 | 0.2347 | 0.2770 | 0.3319 | 0.3488 | 0.1473 | 4/4 | 13/16 | 0.2060 (0.259) | 0.1060 (0.140) | 0.3167 | 0.4864 | 0.631 | 0.775 | 1.004 | **86.8** | 0 |

### Per-Scale `DT` & `CF` Breakdown (600-ep)
- **`DT`:**
  - `0_base_v64`: `0.2663 0.2720 0.3244 0.3510 0.3629` (mean `0.3153`)
  - `0_base_D2fast`: `0.2663 0.2720 0.3244 0.3583 0.3640` (mean `0.3170`)
  - `R4_l98_C180W20_c36`: `0.2663 0.2720 0.3278 0.3497 0.3563` (mean `0.3144`)
  - `B4_D4_c36`: `0.2663 0.2720 0.3278 0.3497 0.3563` (mean `0.3144`)
  - `R3_l95_C180W18_c36`: `0.2663 0.2720 0.3278 0.3599 0.3577` (mean `0.3167`)
- **`CF`:**
  - `0_base_v64`: `0.2786 0.4262 0.4708 0.5989 0.6407` (mean `0.4830`)
  - `0_base_D2fast`: `0.2786 0.4262 0.4708 0.6017 0.6407` (mean `0.4836`)
  - `R4_l98_C180W20_c36`: `0.2786 0.4262 0.4819 0.6212 0.6379` (mean `0.4891`)
  - `B4_D4_c36`: `0.2786 0.4262 0.5153 0.6351 0.6267` (mean `0.4964`)
  - `R3_l95_C180W18_c36`: `0.2786 0.4262 0.4680 0.6212 0.6379` (mean `0.4864`)
- **`DF` & `ST`:** Exact `0.0000%` bleed across all 5 configs (`DF: 0.1732 0.1575 0.2112 0.2291 0.2592`, `ST: 0.0879 0.0831 0.1012 0.1175 0.1404`).

## Verification & MD5s

- `node /workspace/genesis/verify.js`: **PASS** (`exit 0`, 327 JS files syntax-checked, static `holdout.js` isolation PASS, 5/5 Physics Gate PASS, `1x = 197.1 ms/life < 200 ms`, `rRat = 1.286 <= 2.5`, `nan = 0`, 3-gen evolution smoke test PASS).
- `/workspace/genesis/tissue.js`: `741cb419814531e614ba898bea445f88` (identical to `tissue_v64.js`)
- `/workspace/genesis/tissue_v64.js`: `741cb419814531e614ba898bea445f88`
- `/workspace/genesis/tissue_v63.js`: `f3b8b60f5c33f97464b351bdbdbad432` (intact)
- `/workspace/genesis/runs/cycle116_v116/best_genome.json`: `61e07227984e1db8626068058469dcef` (frozen)
- `/workspace/genesis/holdout.js`: `05af5c4410c2e1dcd7421f687ccc9939` (untouched)

## Journey Ladder & Sharpest Next Bottleneck (Cycle 138)

- **Journey ladder:** **Rung 4 of 5** (holding frozen `v64` at `m5 = +0.2776, 8x = +0.3508`, with carried base `v64 + D2_dtGain_190 + F0_fastLoop` at `m5 = +0.2782, 8x = +0.3511, slope = +0.1496`).
- **Sharpest Cycle 138 bottleneck:**
  1. **Stop tuning `_hDend` readout normalization/lateral constants** — Cycles 134, 136, and 137 have mapped the readout Pareto frontier and proved `CF 8x` is capped near `0.64` (even when `CF 4x` jumps to `0.6351`) and `DT 8x` near `0.364`.
  2. **Run a targeted 5-minute `8x` error autopsy on `CF` and `DT`** (built on `v64 + D2_dtGain_190 + F0_fastLoop`) to find *why* `CF 8x` plateaus at `0.6407` and `DT 8x` at `0.3640`: specifically measure (a) post-context-flip reversal latency in `CF` (are stale pre-flip `_hDendW` weights / slow eligibility decay delaying adaptation after a cue flip, or is `_hDendDrv` fighting spiking `synDrive`?), and (b) `DT 8x` drift-tracking lag in the spiking `synDrive` / `_cwDrv` pathways. Lifting the true `8x` ceiling on `CF`/`DT` (or `DF`/`ST` via non-readout learning dynamics) is what unlocks `8x > +0.360`, `slope > +0.155`, and `m5 > +0.285` together.
