# Pinned BugBrain arena tree: canary flags engine (search runs, pin 9b23ff284ff1)

Re-pinned 2026-12-15 (CST) as a NEW copy next to arena/ (which stays pinned at 3d9e77a0cf2a and is unchanged). Nothing here is edited
in place; change it only by re-pinning (new copy + new SHA256SUMS.txt + new pin hash).

What it is: arena/ with exactly two files replaced by BrainBot's canary flags build
(TacoBell C:\Users\Dell\Desktop\ComputeLab\shared\canary_flags_build\engine_copy\work_tree\js\core\, verified PASS by Bob on
2026-12-15, shared\canary_flags_build\VERIFY.md; search/arena_eval.js engineHash 203ede86f6e5, was 150783a57a3d):

| File | arena/ (3d9e77a0cf2a) | arena-flags/ (9b23ff284ff1) |
|---|---|---|
| tree/js/core/net.js | d6797b99... | e4c1a539064c085b2254597f09279451eb1d4b87e5e8e25a1828e1f3c2f135f6 |
| tree/js/core/base.js | 7140b31c... | ed1b0d6bfb7c95612fd9ea02cc9de59712e3579a304374f542e395f8e73340b5 |

Every other file is byte-identical to arena/. The build adds 10 plasticity genes, all default 0 (off) and outside PL_RANGES:
pl.normStr, pl.normTau, pl.rateHomeoSlow, pl.rhsTau, pl.rhsRate, pl.d2GateNorm, pl.d2Consol, pl.avTau, pl.avGain, pl.avThr.
With all of them off (omitted or 0) a life is bit-identical to arena/ (Bob's VERIFY.md; run/arena_exp_test.js checks it too).

run/arena_exp.js picks the tree by the job's arena pin: arena 9b23ff284ff1 runs here, arena 3d9e77a0cf2a (or no pin) runs on arena/.
Pin hash = sha256(SHA256SUMS.txt) = 9b23ff284ff1e0b9cdc1b5f502d7b1f124246b11ba48de98675f7bcf0bbdb4d7. arena-flags/** is -text in
.gitattributes so Windows checkouts keep the exact bytes.
