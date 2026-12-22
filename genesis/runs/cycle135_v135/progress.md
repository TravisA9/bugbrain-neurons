# Cycle 135 (cycle135_v135, Law 153) — Held Frozen `v64`; `ST` Autopsy Pinpoints Second-Order Inertial Kinematics & Exhausts Immediate-Valence Readout Tuning

**Finding (Confirmed, Grown)** — Cycle 135 **cleanly held frozen `v64`** (`tissue.js === tissue_v64.js`, keeping frozen genome `runs/cycle116_v116/best_genome.json` and `holdout.js` untouched). The Part 1 `ST` & `0.5x->1x` autopsy revealed why `ST` stays at `+0.1060` despite `corST = 0.775` and `vCos = 0.84–0.86`, and 22 balanced 10-seed 4-world variants across 2 screening rounds (plus 1 single-pass 600-episode unseen confirmation) proved that `v64 + D2_dtGain_190 + F0_fastLoop` is already at a sharp local optimum for immediate-valence readout, extinction, confidence knee, and `J/JB` weighting.

## Part 1 — Targeted `ST` Steering, Immediate-Valence & `0.5x -> 1x` Dip Autopsy (`0.5x..8x`, 10 seeds)

1. **`_cwVSImm` is NOT the bottleneck on `ST`:**
   - Immediate-valence event hit rate: `9.1–10.6 / 10.0–11.8` events/life (`delAct = 0.0%`), end-of-life `vCos(100/200/400) = 0.58 / 0.72 / 0.84`, sign accuracy `80–88%`, non-zero coverage `81–92%`.
   - Although `_cwVSImm` extinction (`_maxDrop > 0.08`) fires `29–37` times/life on `ST` (vs `0.0` on `DF`), Round 2 + 600-ep confirmation proved it is **actively beneficial** (`E4_extOff_dec999` dropped `ST` `0.1060 -> 0.0890`, `8x: 0.1404 -> 0.081`) because it cleans spurious wall-sensor drops out of `_cwVSImm`.
2. **Why `ST = +0.1060` despite `corST = 0.775` — Second-Order Inertial Kinematics & `J` vs `JB`:**
   - On `ST`, centered cosine vs `oracleAction` showed `cos(J)` is **negative** at `1x..8x` (`-0.069, -0.108, -0.086, -0.047`), while `cos(JB)` is strongly **positive** (`+0.019, +0.098, +0.139, +0.241`), dragging `cos(_cwDrv)` down to `-0.068, -0.053, -0.002, +0.132`. Even with oracle ground-truth sensor valence `vTrue`, `cos(oracV)` was only `+0.028..+0.068` at `4x/8x`.
   - Meanwhile, the grown spiking circuit `synDiff` (`|syn| = 0.237..0.294`) achieved **higher** oracle alignment than `_cwDrv` at `1x..4x` (`cos(syn) = +0.116, +0.141, +0.206` vs `cos(cw) = -0.068, -0.053, -0.002`).
   - **Root cause:** `ST` is a **2nd-order inertial body** (`vx = 0.80 * vx + ax`) with relative thrust normalization. Predicting 1-step `Δs(t) = s(t) - s(t-1)` from `a(t-1)` yields high `corST = 0.775` because autocorrelated motor output tracks carried-over velocity `v(t-1)`, NOT because `_cwJ/_cwJB` isolates the true thruster-to-acceleration Jacobian `∂²s/∂t² / ∂a`.
3. **Why `0.5x -> 1x` dips on `DF` (`0.1732 -> 0.1575`) and `ST` (`0.0879 -> 0.0831`):**
   - At `0.5x`, `_scScale = 0.08–0.13` keeps `|_cwDrv|` tiny (`0.095` on `ST`, `0.230` on `DF`). At `1x`, `|_cwDrv|` more than doubles (`0.230` on `ST`, `0.505` on `DF`) before `_cwRel` has dense `(s, m)` coverage, amplifying `cos(J) < 0` noise (`cos(cw)` drops `+0.113 -> -0.068` on `ST` and `+0.165 -> +0.115` on `DF`) until `2x–8x` `_cwJB` and denser relays take over.

## Part 2 — Balanced 10-Seed 4-World Screening (2 Rounds, 24 Configs on `v64 + D2_dtGain_190 + fastLoop`)

- **Round 1 (`probe_r1.json`, 127.3s, 12 configs):** All 11 variants trailed `0_base_D2fast` (`m5 = 0.2907`, `ST = 0.1040 (0.171)`, `DF = 0.2177 (0.304)`, `DT = 0.3222`, `CF = 0.5190`):
  - Attenuating `_cwJ` (`jMix = 0.5, 0.25, 0.0`) crashed `ST` (`0.0789, 0.0795, 0.0464`) and `DF` (`0.1918, 0.1625, 0.1857`) — `_cwJ` is required to maintain cruising thrust.
  - Per-motor tonic-bias subtraction (`gBiasSub = 0.5, 0.85, 1.0`), raising `thGCap` (`22.0`), lowering `immK` (`1.2, 0.8`), zero-mean `featCenter = 1.0`, and motor relative centering (`relCenter = 0.5`) all hurt `ST` (`0.0725..0.0933`) and `m5` (`0.2726..0.2879`).
- **Round 2 (`probe_r2.json`, 112.3s, 12 configs):** All 11 variants again trailed `0_base_D2fast` (`0.2907`):
  - Disabling/raising `_cwVSImm` extinction (`E1..E4`) dropped `ST` (`0.0795..0.0944`, best `E4_extOff_dec999` at `m5 = 0.2883`).
  - Raising `immK` (`3.5, 4.0`, `M1..M3`) dropped `ST` (`0.0699..0.0928`).
  - Boosting `jbMix` (`1.35, 1.60`, `B1..B2`) hurt both `DF` (`0.1604..0.1747`) and `ST` (`0.0757..0.0997`).
  - Raising `dtGainDelta` (`0.35 -> 0.55`, `D1..D2`) slightly regressed `DT` (`0.3222 -> 0.3210`) and `CF` (`0.5190 -> 0.5174`).

## Part 3 — Official 600-Episode Unseen Confirmation (`eval15_rand`, 30 seeds, 4 worlds, 58.3s)

| Candidate | m5 | 0.5x | 1x | 2x | 4x | 8x | slope | mono | wMn | DF (8x) | ST (8x) | DT | CF | corDF | corST | rRat | ms1x | nan |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `0_base_v64` (held) | 0.2776 | 0.2015 | 0.2347 | 0.2769 | 0.3241 | 0.3508 | 0.1493 | 4/4 | 14/16 | 0.2060 (0.259) | 0.1060 (0.140) | 0.3153 | 0.4830 | 0.631 | 0.775 | 1.00 | 131.3 | 0 |
| `0_base_D2fast` | **0.2782** | 0.2015 | 0.2347 | 0.2769 | **0.3266** | **0.3511** | **0.1496** | **4/4** | 14/16 | 0.2060 (0.259) | 0.1060 (0.140) | **0.3170** | **0.4836** | 0.631 | 0.775 | 1.00 | **97.2** | **0** |
| `E4_extOff_dec999` | 0.2737 | 0.1998 | 0.2331 | 0.2788 | 0.3219 | 0.3352 | 0.1353 | 4/4 | 12/16 | 0.2054 (0.255) | 0.0890 (0.081) | 0.3170 | 0.4836 | 0.632 | 0.780 | 1.00 | 112.5 | 0 |

## Verification & MD5s

- `node /workspace/genesis/verify.js`: **PASS** (exit `0`, all 325 JS files syntax-checked, static holdout isolation PASS, 5/5 physics gate PASS, `1x = 185.4 ms/life < 200 ms`, `nan = 0`, `rRat = 1.286 <= 2.5`, 3-gen evolution smoke PASS).
- `/workspace/genesis/tissue.js`: `741cb419814531e614ba898bea445f88` (identical to `tissue_v64.js`)
- `/workspace/genesis/tissue_v64.js`: `741cb419814531e614ba898bea445f88`
- `/workspace/genesis/tissue_v63.js`: `f3b8b60f5c33f97464b351bdbdbad432` (intact)
- `/workspace/genesis/runs/cycle116_v116/best_genome.json`: `61e07227984e1db8626068058469dcef` (frozen)
- `/workspace/genesis/holdout.js`: `05af5c4410c2e1dcd7421f687ccc9939` (untouched)

## Journey Ladder & Next Bottleneck (Cycle 136)

- **Journey ladder:** **Rung 4 of 5** (holding frozen `v64` at `m5 = +0.2776, 8x = +0.3508`, with `D2_dtGain_190 + F0_fastLoop` carried forward at `m5 = +0.2782, 8x = +0.3511`, `26%` faster `1x`).
- **Sharpest Cycle 136 bottleneck:** Immediate-valence cortical readout tuning around `_cwJ/_cwJB/_cwVSImm` is now **exhausted**. Two clean, untested structural paths remain to break `v65` (`m5 >= +0.2820, 8x >= +0.3550, wMn >= 15/16`):
  1. **Second-order inertial forward-model credit on `ST` (or spiking-circuit `S->H->M` synergy):** Because `ST` has `0.80` velocity momentum, `_stepCwFm`'s 1-step `Δs(t)` regression conflates carried-over velocity with thrust. Test strictly local `O(D)` **multi-step / inertial-trace action eligibility** (using a leaky motor-momentum trace `a_mom(t) = γ a_mom(t-1) + (1-γ) a(t)` or predicting sensory acceleration/innovation `Δs(t) - γ Δs(t-1)` strictly for updating `_cwJ/_cwJB`) — OR amplify the already-oracle-aligned grown spiking pathway (`cos(syn) = +0.116..+0.206` on `ST 1x..4x`) via strictly local R-STDP eligibility / dendritic gain on immediate-valence worlds.
  2. **Clean `1x` monotonicity (`14/16 -> 16/16` wMn):** Fixing the `0.5x -> 1x` dip on `DF` and `ST` by scaling `_cwDrv` confidence with local relay coverage / maturity (`_cwMotH` knee or quadratic `_scScale`) so `1x` does not amplify sparse-relay `cos(J) < 0` noise before `2x–8x` take over.
