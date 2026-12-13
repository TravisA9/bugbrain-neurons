<?php
declare(strict_types=1);
/* php tests/search_test.php : search runs (owner batches, seed blocks + ledger, routing allow-list/cap/memory, results, report, seed skipping). */
require dirname(__DIR__) . '/private/src/App.php';

$fail = 0;
$n = 0;
function check(bool $ok, string $what): void
{
    global $fail, $n;
    $n++;
    if (!$ok) {
        fwrite(STDERR, "FAIL $what\n");
        $fail++;
    } else {
        echo "ok   $what\n";
    }
}
function throws(callable $f, string $needle = ''): bool
{
    try {
        $f();
    } catch (InvalidArgumentException $e) {
        return $needle === '' || strpos($e->getMessage(), $needle) !== false;
    }
    return false;
}
$config = [
    'driver' => 'sqlite', 'base_path' => '/computelab', 'lease_seconds' => 600, 'result_bytes' => 2048,
    'login_per_minute' => 3, 'api_per_minute' => 5, 'max_attempts' => 3, 'protocol' => dirname(__DIR__) . '/PROTOCOL.txt',
];
$ON = ['search_enabled' => true, 'search_tune_seeds' => [12001, 12200], 'search_confirm_seeds' => [13001, 13016],
    'search_workers' => ['travirtual', 'chromium'], 'search_max_per_worker' => 2];
function lab(array $over): array
{
    global $config;
    $box = new stdClass();
    $box->t = '2026-12-12T18:00:00+00:00';
    $db = new PDO('sqlite::memory:');
    $app = new App($db, $over + $config, static function () use ($box): string { return $box->t; });
    $app->migrate();
    return [$app, $db, $box];
}
function worker(App $app, string $name, array $rt): array
{
    $e = $app->enroll($name, ['bugbrain'], 2, true);
    $w = $app->workerByToken($e['token']);
    $app->heartbeat($w, ['runtime' => $rt]);
    return $app->workerByToken($e['token']);
}
function batch(array $over = []): array
{
    return array_replace(['search' => 's1-setpoint', 'generation' => 0, 'phase' => 'tune',
        'arms' => [['arm' => 'g0c0', 'variant' => 'ab.liveDrive=1.2,ab.liveGain=0.03,pl.lr=0.09'], ['arm' => 'g0c1', 'variant' => '']],
        'bodies' => ['1x_PURE_ac050'], 'worlds' => ['lab_normal'], 'seedCount' => 2, 'memGB' => 1.5, 'minutes' => 10], $over);
}
function research(array $job, array $over = []): array
{
    $a = $job['spec']['arena'];
    return array_replace(['version' => 'bb-arena-1', 'protocol' => 2, 'id' => $a['id'], 'arm' => $a['arm'], 'phase' => $a['phase'], 'body' => $a['body'],
        'world' => $a['world'], 'seed' => $a['seed'], 'variant' => $a['variant'] === '' ? 'base' : $a['variant'],
        'metrics' => ['score' => 39, 'food' => 74, 'poison' => 35, 'wallStuckPct' => 22.9], 'arena' => ['hash' => '3d9e77a0cf2a1234'], 'wallMs' => 52000], $over);
}

/* ---- off by default ---- */
[$off, $offDb] = lab([]);
check(!$off->search()->enabled() && throws(static fn () => $off->search()->createBatch(batch()), 'off'), 'default config: search is off and a batch is refused');
check($off->experimentsReportOn() === false, 'default config: /experiments.json stays 404 (search adds nothing while off)');
check((int) $offDb->query('SELECT COUNT(*) FROM search_batches')->fetchColumn() === 0 && $off->seedReservedRanges() === [], 'tables exist, no reserved ranges by default');
$offSeeds = $off->experimentSeeds(['id' => 'x', 'seeds' => ['tune' => 2, 'confirm' => 1]]);
check($offSeeds === [5001, 5002, 5003], 'experiment seeds unchanged with no reserved ranges');

/* ---- batches and seeds ---- */
[$lab, $db, $clock] = lab($ON);
$r = $lab->search()->createBatch(batch());
check($r['jobs'] === 4 && $r['seeds'] === [12001, 12002], 'tune batch: 2 arms x 1 body x 1 world x 2 seeds = 4 jobs on the first two tune seeds');
check((int) $db->query("SELECT COUNT(*) FROM jobs WHERE template_id = 'bb-search' AND status = 'queued'")->fetchColumn() === 4
    && $db->query("SELECT runner FROM templates WHERE id = 'bb-search'")->fetchColumn() === 'run/arena_exp.js', 'jobs queued under template bb-search (runner run/arena_exp.js)');
check($db->query("SELECT experiment_id FROM exp_seed_ledger WHERE seed = 12001")->fetchColumn() === 'SEARCH-TUNE', 'tune seeds are recorded in exp_seed_ledger as SEARCH-TUNE');
$r2 = $lab->search()->createBatch(batch(['generation' => 1]));
check($r2['seeds'] === [12003, 12004], 'the next batch of the same search moves on through the tune block');
$r3 = $lab->search()->createBatch(batch(['generation' => 2, 'seedCount' => null, 'seeds' => [12001, 12002]]));
check($r3['seeds'] === [12001, 12002], 'tune seeds are reusable (explicit seeds inside the block)');
check(throws(static fn () => $lab->search()->createBatch(batch(['seedCount' => null, 'seeds' => [11999]])), 'outside the tune block'), 'a seed outside the tune block is refused');
check(throws(static fn () => $lab->search()->createBatch(batch(['arms' => [['arm' => 'a', 'variant' => 'ab.x=1;rm']]])), 'characters'), 'a variant with shell characters is refused');
check(throws(static fn () => $lab->search()->createBatch(batch(['arms' => [['arm' => 'a', 'variant' => 'zz.x=1']]])), 'Bad variant'), 'a variant outside ab./pl. is refused');
check(throws(static fn () => $lab->search()->createBatch(batch(['bodies' => ['huge']])), 'Unknown body'), 'unknown body refused');
check(throws(static fn () => $lab->search()->createBatch(batch(['seedCount' => 16, 'bodies' => ['1x_PURE_ac050', '2x_PURE_ac050'], 'worlds' => Search::WORLDS, 'arms' => array_map(static fn ($i) => ['arm' => 'a' . $i, 'variant' => ''], range(1, 16))])), 'limit'), 'an oversized batch is refused');
check(throws(static fn () => $lab->search()->createBatch(batch(['phase' => 'confirm', 'seedCount' => null, 'seeds' => [13001], 'prereg' => 'x'])), 'off for this search'), 'confirm is off unless the search is listed in search_confirm_enable');
$db->exec("INSERT INTO exp_seed_ledger (seed, experiment_id, created_at) VALUES (12010, 'lag-depth', 'x')");
check(throws(static fn () => $lab->search()->createBatch(batch(['seedCount' => null, 'seeds' => [12010]])), 'already belongs'), 'a tune seed some experiment already owns is refused');
check((int) $db->query('SELECT COUNT(*) FROM search_batches')->fetchColumn() === 3, 'refused batches leave nothing behind (transaction rolled back)');

[$cf, $cfDb] = lab($ON + ['search_confirm_enable' => ['s1-setpoint']]);
check(throws(static fn () => $cf->search()->createBatch(batch(['phase' => 'confirm', 'seedCount' => null, 'seeds' => [13001]])), 'pre-registration'), 'confirm needs a prereg link');
$c = $cf->search()->createBatch(batch(['phase' => 'confirm', 'seedCount' => null, 'seeds' => [13001, 13002], 'prereg' => 'RESEARCH_BACKLOG.md#s1']));
check($c['seeds'] === [13001, 13002] && $cfDb->query('SELECT experiment_id FROM exp_seed_ledger WHERE seed = 13001')->fetchColumn() === 'search-confirm:s1-setpoint', 'an allowed confirm batch takes its seeds once');
check(throws(static fn () => $cf->search()->createBatch(batch(['phase' => 'confirm', 'seedCount' => null, 'seeds' => [13002], 'prereg' => 'x'])), 'already used'), 'confirm seeds are single use');
check(throws(static fn () => $cf->search()->createBatch(batch(['phase' => 'confirm', 'seedCount' => null, 'seeds' => [12001], 'prereg' => 'x'])), 'outside the confirm block'), 'confirm seeds must come from the confirm block');

/* ---- seed skipping ---- */
check($lab->experimentSeeds(['id' => 'e1', 'seeds' => ['tune' => 2, 'confirm' => 0]]) === [5001, 5002], 'search seeds in the ledger do not push experiment seeds past the search blocks');
[$rs, $rsDb] = lab($ON + ['seed_reserved_ranges' => [[5003, 5004], [10001, 10916]]]);
$rsDb->exec("INSERT INTO exp_seed_ledger (seed, experiment_id, created_at) VALUES (5001, 'a', 'x'), (5002, 'a', 'x')");
check($rs->experimentSeeds(['id' => 'e2', 'seeds' => ['tune' => 3, 'confirm' => 0]]) === [5005, 5006, 5007], 'experiment seeds skip seed_reserved_ranges');
$rsDb->exec("INSERT INTO exp_seed_ledger (seed, experiment_id, created_at) VALUES (10000, 'b', 'x')");
check($rs->experimentSeeds(['id' => 'e3', 'seeds' => ['tune' => 1, 'confirm' => 0]]) === [10917], 'a block ending just below a reserved range jumps over it');
[$fs] = lab(['seed_reserved_ranges' => [[1, 1000000000]], 'seed_max' => 50]);
$okFresh = true;
check($fs->seedReserved(10001) && !$off->seedReserved(10001), 'seedReserved follows config');
[$fs2] = lab(['seed_reserved_ranges' => [[1, 40]], 'seed_max' => 50, 'seed_extended_max' => 50]);
for ($i = 0; $i < 40; $i++) {
    $s = $fs2->freshSeed();
    $okFresh = $okFresh && $s > 40;
}
check($okFresh, 'freshSeed never picks a reserved seed');

/* ---- routing ---- */
$noProto = worker($lab, 'travirtual', ['cores' => 8, 'slots' => 4, 'experiments' => 1, 'memGB' => 32]);
check($lab->claim($noProto, 0) === null, 'an allowed computer on experiment protocol 1 gets no search run');
$stranger = worker($lab, 'analinux', ['cores' => 8, 'slots' => 4, 'experiments' => 2, 'memGB' => 32]);
check($lab->claim($stranger, 0) === null, 'a computer not in search_workers gets no search run');
$small = worker($lab, 'chromium', ['cores' => 8, 'slots' => 4, 'experiments' => 2, 'memGB' => 5]);
check($lab->claim($small, 0) === null, 'memory rule: 5 GB - 4 GB reserve < 1.5 GB run');
$tb = worker($lab, 'travirtual', ['cores' => 8, 'slots' => 8, 'experiments' => 2, 'memGB' => 31.8]);
$j1 = $lab->claim($tb, 0);
check($j1 !== null && $j1['runner'] === 'run/arena_exp.js' && $j1['spec']['arena']['version'] === 'bb-arena-1' && $j1['spec']['arena']['strictFlags'] === true
    && $j1['spec']['arena']['protocol'] === 2, 'an allowed protocol-2 computer gets a search run (runner, version, strict flags)');
$j2 = $lab->claim($tb, 1);
check($j2 !== null && $lab->claim($tb, 2) === null, 'search_max_per_worker = 2 caps concurrent runs');
[$byLab] = lab($ON + ['search_max_by_worker' => ['travirtual' => 1]]);
$byLab->search()->createBatch(batch());
$bw = worker($byLab, 'travirtual', ['cores' => 8, 'slots' => 8, 'experiments' => 2, 'memGB' => 31.8]);
check($byLab->claim($bw, 0) !== null && $byLab->claim($bw, 1) === null, 'search_max_by_worker overrides the cap per computer');
[$memLab] = lab(['search_max_per_worker' => 0, 'search_mem_reserve_gb' => 4] + $ON);
$memLab->search()->createBatch(batch(['memGB' => 3, 'seedCount' => 4]));
$mw = worker($memLab, 'chromium', ['cores' => 8, 'slots' => 8, 'experiments' => 2, 'memGB' => 11]);
check($memLab->claim($mw, 0) !== null && $memLab->claim($mw, 1) !== null && $memLab->claim($mw, 2) === null, 'memory rule: 11 GB - 4 GB reserve fits two 3 GB runs, not three');
check($lab->claimableQueued() >= 0 && (int) $db->query("SELECT COUNT(*) FROM jobs WHERE template_id='bb-search' AND status='queued'")->fetchColumn() > 0, 'claimableQueued runs with search jobs queued');

/* ---- results ---- */
check(throws(static fn () => $lab->submitResult($tb, $j1['id'], ['status' => 'done', 'summary' => 's', 'research' => research($j1, ['arm' => 'other'])]), 'does not match'), 'a report for another arm is refused');
check(throws(static fn () => $lab->submitResult($tb, $j1['id'], ['status' => 'done', 'summary' => 's', 'research' => research($j1, ['metrics' => ['score' => 'x']])]), 'missing score'), 'a report without a numeric score is refused');
$lab->submitResult($tb, $j1['id'], ['status' => 'done', 'summary' => 'Search ok', 'research' => research($j1)]);
$row = $db->query("SELECT status, metrics_json FROM search_runs WHERE job_id = " . $db->quote($j1['id']))->fetch();
check($row['status'] === 'done' && json_decode($row['metrics_json'], true)['score'] === 39, 'a matching report marks the run done with its metrics');
$lab->submitResult($tb, $j2['id'], ['status' => 'error', 'summary' => 'unknown flag ab.zz']);
$b1 = (string) $db->query('SELECT batch_id FROM search_runs WHERE job_id = ' . $db->quote($j1['id']))->fetchColumn();
$st = $lab->search()->batchStatus($b1);
check($st['counts']['done'] === 1 && $st['counts']['done'] + $st['counts']['queued'] === 4 && count($st['runs']) === 4 && $st['complete'] === false, 'batch status counts done and queued runs (an errored run is re-queued)');

/* ---- long runs ---- */
$j3 = $lab->claim($tb, 1);
$clock->t = '2026-12-12T18:31:00+00:00';
$db->exec("UPDATE leases SET started_at = '2026-12-12T18:00:00+00:00', until_at = '2026-12-12T20:00:00+00:00'");
$lab->expireLeases();
check(!$db->query('SELECT 1 FROM leases WHERE job_id = ' . $db->quote($j3['id']))->fetch(), 'a run past 3 x its minutes loses its lease');

/* ---- report ---- */
$rep = $lab->experimentsReport();
$b0 = null;
foreach ($rep['search']['batches'] as $b) {
    if ($b['batch'] === $b1) {
        $b0 = $b;
    }
}
$arm = null;
foreach ($b0['arms'] as $a) {
    if ($a['arm'] === $j1['spec']['arena']['arm']) {
        $arm = $a;
    }
}
check($lab->experimentsReportOn() && $rep['search']['enabled'] === true && $arm['done'] === 1 && $arm['meanScore'] === 39.0 && $arm['scoreByBody']['1x_PURE_ac050'] === 39.0,
    '/experiments.json shows per-arm results of each batch');
check(strpos(json_encode($rep['search']), 'travirtual') === false, 'the report names no computer');

/* ---- claim survives a supply error; only a real duplicate key is a seed clash ---- */
$dup = new PDOException('SQLSTATE[23000]: Integrity constraint violation: 1062 Duplicate entry');
$dup->errorInfo = ['23000', 1062, 'Duplicate entry'];
$nul = new PDOException('SQLSTATE[23000]: Integrity constraint violation: 1048 Column cannot be null');
$nul->errorInfo = ['23000', 1048, 'Column cannot be null'];
$rp = new ReflectionProperty(Exception::class, 'code');
$rp->setAccessible(true);
$rp->setValue($dup, '23000');
$rp->setValue($nul, '23000');
check(App::isDuplicateKey($dup) && !App::isDuplicateKey($nul), 'only MySQL 1062 / UNIQUE counts as a duplicate seed; 1048 does not');
[$sup, $supDb] = lab($ON);
$supDb->exec('DROP TABLE task_policies');
$sw = worker($sup, 'travirtual', ['cores' => 8, 'slots' => 8, 'experiments' => 2, 'memGB' => 31.8]);
$sup->search()->createBatch(batch());
$ok = true;
try {
    $got = $sup->claim($sw, 0);
} catch (Throwable $e) {
    $ok = false;
}
check($ok && !$supDb->inTransaction(), 'a claim still answers when topping up the job supply throws');

echo "\n$n checks, $fail failed\n";
exit($fail ? 1 : 0);
