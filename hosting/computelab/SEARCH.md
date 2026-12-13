# Search runs (spec kind "search")

Off by default. Nothing below changes server behaviour until config `search_enabled` is `true`.

A search run is one BugBrain arena life (worker runner `run/arena_exp.js`, job version `bb-arena-1`, experiment
protocol 2, pinned code tree `arena/` on worker branch `cursor/arena-search-worker`). An outside optimizer
(`search/es_driver.js` on TacoBell, SEARCH_PLAN.md stage 1) chooses arms; the server owns seeds, routing, leases
and results. In the experiments spec language this is `{"kind": "external"}`: the server does no planning.

## Config (private/config.php)

| key | default | meaning |
| --- | --- | --- |
| search_enabled | false | master switch; endpoint 404s and no search job is handed out while false |
| search_driver_token_sha256 | '' | sha256 hex of the driver's bearer token (empty = endpoint refuses everyone) |
| search_tune_seeds | none | reusable tuning block, SEED_REGISTRY.md SEARCH-TUNE: `[12001, 12200]` |
| search_confirm_seeds | none | single-use confirm block, SEARCH-CONFIRM: `[13001, 13016]` |
| search_confirm_enable | [] | search ids allowed to post a confirm batch (Travis's OK per search, plus a prereg link) |
| search_workers | [] | worker ids or names that may take search runs, e.g. `['travirtual', 'analinux', 'chromium']` |
| search_max_per_worker | 0 | search runs at once per computer (0 = only slots and memory limit it) |
| search_max_by_worker | {} | per-computer override, keyed by worker id or name |
| search_mem_reserve_gb | 4 | memory rule: reported memGB - reserve >= memory of held search/experiment runs + this run |
| search_mem_per_run_gb | 1 | run memory when a batch names none |
| search_max_batch_jobs | 400 | largest batch |
| search_max_minutes | 0 | lease cut-off per run (0 = 3 x batch minutes, else 60) |
| seed_reserved_ranges | [] | `[[lo, hi], ...]` seed blocks automatic seed picking must skip (fresh job seeds and experiment ledger seeds); the two search blocks are always skipped |

Suggested reserved ranges from SEED_REGISTRY.md: `[[10001, 10916], [11001, 11912], [12001, 12200], [13001, 13016]]`
(TEXT-CONFIRM k21001-21208 are string seeds on the text side, not integer server seeds).

## Driver API

All calls: `Authorization: Bearer <driver token>` (the token whose sha256 is in config). Worker tokens are refused.
Errors: `400 {"error": "..."}` (bad batch), `401` (token), `404` (search off / unknown batch), `429` (rate limit).

### POST /api/v1/search/batch

```json
{
  "search": "s1-setpoint",
  "generation": 3,
  "phase": "tune",
  "arms": [{"arm": "g3c0", "variant": "ab.liveDrive=1.2,ab.liveGain=0.03,ab.lr=0.09,pl.gliaConsol=6"},
           {"arm": "g3base", "variant": ""}],
  "bodies": ["1x_PURE_ac050", "2x_PURE_ac050", "1x_PURE_zero"],
  "worlds": ["lab_normal"],
  "seedCount": 2,
  "brain": "evoO1",
  "arena": "3d9e77a0cf2a",
  "rounds": 8, "ticks": 1500,
  "memGB": 1.5, "heapMB": 0, "minutes": 10, "priority": 3
}
```

- `search`: lower-case id, 2-40 chars. `generation`: whole number. `phase`: `tune` (default) or `confirm`.
- `arms`: 1-16, unique ids; `variant` is a comma list of `ab.<genome option>=<n>` / `pl.<plasticity gene>=<n>`
  (empty = base). The worker runs with strict flags, so an unknown name fails the run instead of being ignored.
- `bodies` (1x_PURE_ac050, 2x_PURE_ac050, 4x_PURE_ac050, noMirror_lopsided, 1x_PURE_zero) and
  `worlds` (lab_normal, lab_swapped, lab_hard, lab_flip, arena_flash, arena_predator): 1-6 each.
- Seeds, tune: `seedCount` (1-16) takes the next seeds of the tune block for this search, round robin; or
  `"seeds": [12001, ...]` names them (must be inside the block). Tune seeds are reusable and recorded once in
  exp_seed_ledger as `SEARCH-TUNE`; a seed another experiment owns is refused. Tune numbers are never evidence.
- Seeds, confirm: `"seeds"` inside the confirm block, `"prereg"` link required, the search must be listed in
  `search_confirm_enable`; each seed is used once (ledger id `search-confirm:<search>`).
- `arena`: pin hash prefix the worker must match (refused otherwise). `rounds` 1-20, `ticks` 100-3000 (worker defaults otherwise).
- Jobs = arms x bodies x worlds x seeds, at most `search_max_batch_jobs`.

Reply: `{"ok": true, "batch": "b1a2b3c4d5e6", "search": "s1-setpoint", "generation": 3, "phase": "tune", "seeds": [12005, 12006], "jobs": 12}`

### GET /api/v1/search/batch?id=<batch>

```json
{"batch": "b1a2...", "search": "s1-setpoint", "generation": 3, "phase": "tune", "seeds": [12005, 12006],
 "arms": {"g3c0": "ab.liveDrive=1.2,..."}, "counts": {"done": 10, "running": 1, "queued": 0, "failed": 1},
 "complete": false,
 "runs": [{"arm": "g3c0", "body": "1x_PURE_ac050", "world": "lab_normal", "seed": 12005, "status": "done",
           "metrics": {"score": 39, "food": 74, "poison": 35, "wallStuckPct": 22.9, "wallMs": 52000}}]}
```

A run errored by the worker is retried (max_attempts) and then counts as `failed`; the driver decides whether to resubmit.

## Routing

A search job goes only to a computer that is in `search_workers`, reports experiment protocol >= 2 and `memGB`,
is under its cap, and passes the memory rule. It is never counted in the auto-supply queue. Results are checked
against the job (version, id, arm, body, world, seed, variant, numeric score/food/poison, arena pin) and limited to 60 KB.

## Report

`/experiments.json` gains `"search"`: the latest 8 batches with per-arm runs, done, failed, mean score, mean poison,
mean wall-stuck %, and mean score per body. No computer names.
