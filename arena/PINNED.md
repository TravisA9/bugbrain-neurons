# Pinned BugBrain arena tree (search runs)

Copied 2026-12-12 (21:4x CST) from TacoBell, read-only, for run/arena_exp.js (experiment protocol 2). Nothing here is edited; run/arena_exp.js
loads it exactly as Bob's harness does. Change it only by re-pinning (new copy + new SHA256SUMS.txt + new pin hash), never by editing in place.

Source: C:\Users\Dell\Desktop\ComputeLab\shared\credit_part15_for_antigravity\credit_part15_for_antigravity\
(credit_part15 pack, GrokBot Dec 11 2026, engine = patches 1-19; flag-off hash 53651.841155 per its README)

| Here | Source |
|---|---|
| tree/js/node_load.js, tree/js/core/*.js, tree/js/envs/*.js (minus book.js) | work_tree/js/... |
| action/life_ac.js | action/life_ac.js |
| genome.js | genome.js |
| antigravity/run_glia_top_performers.js | antigravity/run_glia_top_performers.js (genome.js reads createBugACGenome from it) |
| econ/birth_arms.json | econ/birth_arms.json (evoO1 / evo1 / t6_full birth arms) |
| action/bob_part15_setpoint_12s.js | reference only: the runJob that run/arena_exp.js mirrors (bodies, PURE base, Go/NoGo probe); never executed by the worker |

Left out: work_tree/js/envs/book.js (3.4 MB text corpus; node_load.js skips missing files; bug lives never touch it), js/ui, champions,
docs and results. Parity check: the full off life (1x_PURE_ac050, lab_normal, seed 9201) gives score 39, food 74, poison 35, wall 22.9%,
drive 870.9, drvProj 21.94 on Linux, identical to Bob's TacoBell (Windows) run in bob_setpoint_12s (run ARENA_PARITY=1 node run/arena_exp_test.js).

Pin hash = sha256(SHA256SUMS.txt) = first 12 hex shown as arena.hash in every result (3d9e77a0cf2a). arena/** is marked -text in .gitattributes
so Windows checkouts keep the exact bytes (CRLF conversion would break the hash check).

## SHA256SUMS.txt
```
a747936bbd339186ba213fa2a55d7c4186453c284624f9b7f986460d25b7abfb genome.js
c9b865f429c43aae555487a49564aac0029a6b4abbc7f702aef5a3c25fe7eff0 action/bob_part15_setpoint_12s.js
cd54f2e122cef9d5c44b16c4cedb266163e8f3f88a37fb7eb0cd4e5f8285ab8a action/life_ac.js
66a01caaa491042379fb600dcf32e6fd6f1412b43d73529e70139639776f2c0b antigravity/run_glia_top_performers.js
e0ada89bb915898ae6593c666d2a3a715c066e8af00059cf647bfac484c52eec econ/birth_arms.json
aa7d306699739ecaf4920391a375968629fb60fd8b677f8ee76664cb2b9227a9 tree/js/node_load.js
28706afdce83655bb5a022b576e5f15ae1227109b8308c2111c53056f6f6ee81 tree/js/core/agent.js
7140b31cf0e50e6331eec93ed68e4d59c2c64b0571ae639c797036e9d4805f38 tree/js/core/base.js
49597f1fdfb25aecbaacd7ae17228a50a1582b536faf479edaeab3f17cef37ba tree/js/core/develop.js
6e5ddf817ffe25110aeb44f18addd313e4a51ce1f4433e760b6f254a29ec0f04 tree/js/core/evolve.js
7b31babfee5c24467374a06cde1b3b69d52fd9b039e0eb3d9086d75528a5446e tree/js/core/files.js
bff1973ac970115b0725c5ecdcd9f139421536a0a97320d38dc38355d4b69cf8 tree/js/core/io.js
d6797b99d9ca8cf163f965234e2ea3e5f4c4141d1097d0e1bd7a9093d4ff53fa tree/js/core/net.js
d4df42b1d996a4759a544775e07615bb22c92ea4e098054be843b8a1cfba1847 tree/js/core/plans.js
c774b91b01928a99f7d5e2a542081ee223188e1f1196c60327fa3663631ba0fc tree/js/core/regions.js
68d35920ef4cc61dd1535d1e8dabaa5129a9183826c6c777c4d72737567c44af tree/js/envs/bandit.js
2f0d7b06d6d907767ba2d0b6ed4ab20ef03fd29486a20c8595506466ccacd26e tree/js/envs/bug.js
56aa00de6ce77a776bd11cd1b2d4216c4cac022688be7521b00eba84de804a0a tree/js/envs/example_echo.js
efd2bc1e0508aa5068334bf260b2236476a55701db1e2a2e9df5c66ad8c00ee6 tree/js/envs/memory.js
2eb6760e0d0cc65ca58bd41feb18ce961de2514e3ed2317a7abf360a71a30e84 tree/js/envs/reward_evolved.js
8b285a54bac3c1f6a6cf741de10080fc1f85ebb3ed01d0bf735b2ff8cc314c64 tree/js/envs/seqchoice.js
04d3c3194a458162b9a86dc0a19619954b36e2b16aa25fe7b64570f18e4e8ab9 tree/js/envs/sequence.js
1e5607a1702c0f1d090ab0607f99cd60ad2122f53ad8cf570473383d66239057 tree/js/envs/text.js
6cf029cd6bc41b94313e9620d7841d27836606cc9f8cf45459b3a9c8e487e639 work_tree/js/envs/book.js (not copied)
```
