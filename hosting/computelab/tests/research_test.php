<?php
declare(strict_types=1);
require dirname(__DIR__) . '/private/src/App.php';
require dirname(__DIR__) . '/private/src/Research.php';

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

function sample(array $over = []): array
{
    $base = [
        'id' => 'test-grown-1',
        'run_id' => 'test1',
        'agent' => 'TestAgent',
        'date' => '2026-11-30T12:00:00-06:00',
        'stage' => 'screen',
        'status' => 'screen',
        'track' => 'bug',
        'hypothesis' => 'A grown-from-rules screen.',
        'seeds' => '9001-9004',
        'n_seeds' => 4,
        'verdict' => 'HELD',
        'designed_modules' => false,
    ];
    return array_merge($base, $over);
}

function officialConfirm(array $over = []): array
{
    return sample(array_merge([
        'id' => 'test-confirm-1',
        'run_id' => 'confirm1',
        'stage' => 'confirm',
        'status' => 'confirmed',
        'seeds' => '9101-9116',
        'n_seeds' => 16,
        'verdict' => 'PASS',
        'designed_modules' => false,
        'worlds' => ['lab_normal', 'arena_predator'],
        'bar' => ['kind' => 'confirm-16-h2h', 'met' => true],
        'worlds_metrics' => [
            ['world' => 'lab_normal', 'score' => 80.0],
            ['world' => 'arena_predator', 'score' => 20.0],
        ],
    ], $over));
}

$missing = Research::validate(sample(['designed_modules' => null]));
/* array_merge with null still has the key; force omit */
$raw = sample();
unset($raw['designed_modules']);
$missing = Research::validate($raw);
check(!isset($missing['ok']) && isset($missing['fields']['designed_modules']), 'designed_modules is required');

$badDm = Research::validate(sample(['designed_modules' => 'maybe']));
check(!isset($badDm['ok']) && isset($badDm['fields']['designed_modules']), 'designed_modules rejects a non-boolean');

$okFalse = Research::validate(sample(['designed_modules' => false]));
check(isset($okFalse['ok']) && $okFalse['record']['designed_modules'] === false, 'designed_modules=false is accepted');

$okTrue = Research::validate(sample(['designed_modules' => true, 'id' => 'test-designed-1']));
check(isset($okTrue['ok']) && $okTrue['record']['designed_modules'] === true && $okTrue['record']['highlight'] === false, 'designed_modules=true is accepted and cannot be highlighted');

$noBar = Research::validate(officialConfirm(['bar' => null]));
check(!isset($noBar['ok']) && isset($noBar['fields']['status']), 'confirmed without the official bar is rejected');

$shortN = Research::validate(officialConfirm(['n_seeds' => 8]));
check(!isset($shortN['ok']), 'confirmed with fewer than 16 seeds is rejected');

$okConfirm = Research::validate(officialConfirm());
check(isset($okConfirm['ok']) && $okConfirm['record']['status'] === 'confirmed', 'grown-from-rules official confirm is accepted');

$designedConfirm = Research::validate(officialConfirm([
    'id' => 'test-designed-confirm',
    'designed_modules' => true,
]));
check(
    !isset($designedConfirm['ok'])
    && isset($designedConfirm['fields']['status'])
    && isset($designedConfirm['fields']['designed_modules']),
    'designed_modules=true cannot be status=confirmed'
);

$omit = officialConfirm([
    'id' => 'test-designed-omit-status',
    'designed_modules' => true,
]);
unset($omit['status']);
$downgraded = Research::validate($omit);
check(
    isset($downgraded['ok']) && $downgraded['record']['status'] === 'local-bar-only' && $downgraded['record']['designed_modules'] === true,
    'omitted status on a designed-parts confirm is stored as local-bar-only, not confirmed'
);

$noTrack = sample();
unset($noTrack['track']);
$trackMissing = Research::validate($noTrack);
check(!isset($trackMissing['ok']) && isset($trackMissing['fields']['track']), 'track is required');

$lang = Research::validate(sample(['id' => 'test-lang-1', 'track' => 'language', 'seeds' => 'k9001-k9002']));
check(isset($lang['ok']) && $lang['record']['track'] === 'language', 'track=language is accepted');

$now = '2026-11-30T18:00:00+00:00';
$config = [
    'driver' => 'sqlite',
    'base_path' => '/computelab',
    'lease_seconds' => 60,
    'result_bytes' => 2048,
    'login_per_minute' => 8,
    'api_per_minute' => 120,
    'protocol' => dirname(__DIR__) . '/PROTOCOL.txt',
];
$db = new PDO('sqlite::memory:');
$app = new App($db, $config, static function () use (&$now): string { return $now; });
$app->migrate();

$tables = [];
foreach ($db->query("SELECT name FROM sqlite_master WHERE type='table'") as $row) {
    $tables[] = $row['name'];
}
check(in_array('research_runs', $tables, true) && in_array('research_seeds', $tables, true), 'migrate creates research_runs and research_seeds');

$cols = [];
foreach ($db->query('PRAGMA table_info(research_runs)') as $row) {
    $cols[] = $row['name'];
}
check(
    in_array('status', $cols, true) && in_array('track', $cols, true) && in_array('bar_json', $cols, true) && in_array('designed_modules', $cols, true),
    'research_runs has status, track, bar_json, and designed_modules columns'
);

$hash = Research::hashToken('research-test-token-please-ignore');
$research = new Research($db, static function () use (&$now): string { return $now; }, $hash, dirname(__DIR__) . '/data/research_charts.json');
check($research->ingestConfigured(), 'a 64-hex token hash enables ingest');
check($research->tokenOk('research-test-token-please-ignore') === true, 'the matching research token is accepted');
check($research->tokenOk('wrong-token') === false, 'a wrong research token is rejected');
check($research->tokenOk('') === false, 'an empty token is rejected');

$grown = Research::validate(officialConfirm([
    'id' => 'grown-confirm',
    'worlds_metrics' => [
        ['world' => 'lab_normal', 'score' => 80.0],
        ['world' => 'arena_predator', 'score' => 20.0],
    ],
]));
$research->upsert($grown['record']);

$designed = Research::validate(sample([
    'id' => 'designed-screen',
    'run_id' => 'R-designed',
    'designed_modules' => true,
    'status' => 'screen',
    'verdict' => 'HELD',
    'highlight' => true,
    'worlds_metrics' => [
        ['world' => 'lab_normal', 'score' => 99.0],
        ['world' => 'arena_predator', 'score' => 50.0],
    ],
]));
$research->upsert($designed['record']);

$runningGrown = Research::validate(sample([
    'id' => 'grown-running',
    'run_id' => 'hybrid-running',
    'status' => 'running',
    'verdict' => 'RUNNING',
    'stage' => 'confirm',
    'designed_modules' => false,
]));
$research->upsert($runningGrown['record']);

$payload = $research->publicPayload();
$ids = [];
foreach ($payload['records'] as $r) {
    $ids[$r['id']] = $r;
}
check(isset($ids['grown-confirm'], $ids['designed-screen']), 'upsert stores grown and designed records');
check(!empty($ids['designed-screen']['designed_modules']), 'designed record is flagged designed_modules=true in the public payload');
check(empty($ids['designed-screen']['highlight']), 'designed record is not a headline highlight');

$banner = $payload['banner'];
check(is_array($banner) && ($banner['id'] ?? '') === 'grown-running', 'headline banner prefers a grown-from-rules running result, not a designed one');

$kpiLabels = [];
foreach ($payload['kpis'] as $k) {
    $kpiLabels[$k['label']] = $k['value'];
}
check(($kpiLabels['Official confirms'] ?? '') === '1', 'official confirms KPI counts only the grown confirm');
check(($kpiLabels['Uses designed parts'] ?? '') === '1', 'uses-designed-parts KPI counts the designed record');

$autoIds = [];
foreach ($payload['charts'] as $ch) {
    $autoIds[] = $ch['id'];
    if (($ch['id'] ?? '') === 'auto-scores-by-world') {
        $names = [];
        foreach ($ch['groups'] as $g) {
            foreach ($g['bars'] as $b) {
                $names[] = $b['name'];
            }
        }
        $joined = implode(' ', $names);
        check(strpos($joined, 'R-designed') === false, 'growth-progress scores-by-world omits designed-parts results');
        check(strpos($joined, 'confirm1') !== false || strpos($joined, 'grown') !== false, 'growth-progress scores-by-world includes the grown confirm');
    }
}
check(in_array('auto-scores-by-world', $autoIds, true), 'auto scores-by-world chart is present');

$deltaCharts = Research::chartsFromWorlds([
    [
        'id' => 'delta-a',
        'run_id' => 'hybridA',
        'status' => 'local-bar-only',
        'designed_modules' => false,
        'worlds_metrics' => [
            ['world' => 'lab_normal', 'score' => 100.0, 'baseline_score' => 80.0, 'baseline_label' => 'no-inheritance', 'n_rounds' => 16],
        ],
    ],
    [
        'id' => 'delta-b',
        'run_id' => 'hybridB',
        'status' => 'local-bar-only',
        'designed_modules' => false,
        'worlds_metrics' => [
            ['world' => 'lab_normal', 'score' => 50.0, 'baseline_score' => 40.0, 'baseline_label' => 'frozen WS-9', 'n_rounds' => 8],
        ],
    ],
    [
        'id' => 'raw-only',
        'run_id' => 'noBaseline',
        'status' => 'screen',
        'designed_modules' => false,
        'worlds_metrics' => [
            ['world' => 'lab_normal', 'score' => 999.0],
        ],
    ],
]);
$delta = $deltaCharts[0] ?? null;
$deltaBars = [];
if (is_array($delta)) {
    foreach ($delta['groups'] as $g) {
        foreach ($g['bars'] as $b) {
            $deltaBars[$b['name']] = $b;
        }
    }
}
check(is_array($delta) && ($delta['valueFormat'] ?? '') === 'delta', 'by-world chart switches to deltas when baselines are present');
check(isset($deltaBars['hybridA'], $deltaBars['hybridB']) && !isset($deltaBars['noBaseline']), 'delta chart includes only tests with a baseline');
check(isset($deltaBars['hybridA']) && abs($deltaBars['hybridA']['value'] - 20.0) < 0.001 && abs($deltaBars['hybridA']['score'] - 100.0) < 0.001, 'delta bar value is score minus its own baseline');
check(is_array($delta) && strpos((string) $delta['takeaway'], 'own baseline') !== false && strpos((string) $delta['takeaway'], '16-round') !== false && strpos((string) $delta['takeaway'], '8-round') !== false, 'delta takeaway names the baselines and differing life lengths');

$kept = Research::validate(sample([
    'id' => 'test-baseline-fields',
    'worlds_metrics' => [
        ['world' => 'lab_normal', 'score' => 10, 'baseline_score' => 4, 'baseline_label' => 'no-inheritance', 'n_rounds' => 16],
    ],
]));
$keptWm = $kept['record']['worlds_metrics'][0] ?? [];
check(
    isset($kept['ok']) && ($keptWm['baseline_score'] ?? null) == 4 && ($keptWm['baseline_label'] ?? '') === 'no-inheritance' && (int) ($keptWm['n_rounds'] ?? 0) === 16,
    'worlds_metrics keeps baseline_score, baseline_label, and n_rounds'
);


$s1 = Research::validateSeed([
    'namespace' => 'bug-growth',
    'start' => 9001,
    'end' => 9016,
    'agent' => 'TestAgent',
    'experiment' => 'first block',
    'status' => 'reserved',
]);
check(isset($s1['ok']), 'a seed block validates');
$saved = $research->upsertSeed($s1['seed']);
check(!empty($saved['ok']) && !empty($saved['created']), 'first seed block is reserved');

$overlap = Research::validateSeed([
    'namespace' => 'bug-growth',
    'start' => 9010,
    'end' => 9020,
    'agent' => 'TestAgent',
    'experiment' => 'overlap',
    'status' => 'reserved',
]);
$conflicted = $research->upsertSeed($overlap['seed']);
check(empty($conflicted['ok']) && isset($conflicted['conflict']), 'overlapping seed block in the same namespace is rejected');

$sameNumbers = Research::validateSeed([
    'namespace' => 'text-k',
    'start' => 9001,
    'end' => 9016,
    'agent' => 'TestAgent',
    'experiment' => 'language block',
    'status' => 'reserved',
]);
$okNs = $research->upsertSeed($sameNumbers['seed']);
check(!empty($okNs['ok']), 'the same numbers in text-k do not collide with bug-growth');

/* HTTP ingest: 401 and 201 */
$tmp = sys_get_temp_dir() . '/cl-research-http-' . bin2hex(random_bytes(3));
mkdir($tmp, 0700, true);
$dbPath = $tmp . '/lab.sqlite';
$cfgPath = $tmp . '/config.php';
$token = 'research-http-token-' . bin2hex(random_bytes(8));
$hash = Research::hashToken($token);
$configSrc = '<?php return ' . var_export([
    'driver' => 'sqlite',
    'sqlite' => ['path' => $dbPath],
    'base_path' => '/computelab',
    'lease_seconds' => 60,
    'result_bytes' => 2048,
    'login_per_minute' => 8,
    'api_per_minute' => 120,
    'protocol' => dirname(__DIR__) . '/PROTOCOL.txt',
    'research_token_hash' => $hash,
], true) . ";\n";
file_put_contents($cfgPath, $configSrc);
$port = 18080 + (getmypid() % 400);
$public = dirname(__DIR__) . '/public';
$private = dirname(__DIR__) . '/private';
$cmd = 'exec env COORD_CONFIG=' . escapeshellarg($cfgPath)
    . ' COORD_PRIVATE=' . escapeshellarg($private)
    . ' php -S 127.0.0.1:' . $port
    . ' -t ' . escapeshellarg($public)
    . ' ' . escapeshellarg($public . '/index.php');
$log = $tmp . '/server.log';
$proc = proc_open($cmd, [
    0 => ['file', '/dev/null', 'r'],
    1 => ['file', $log, 'w'],
    2 => ['file', $log, 'w'],
], $pipes, $public);
check(is_resource($proc), 'local PHP server starts for ingest tests');

$ready = false;
for ($i = 0; $i < 40; $i++) {
    usleep(100000);
    $fp = @fsockopen('127.0.0.1', $port, $errno, $errstr, 0.2);
    if (is_resource($fp)) {
        fclose($fp);
        $ready = true;
        break;
    }
}
check($ready, 'local PHP server is listening');

function http_json(string $url, string $method, $body, array $headers): array
{
    $opts = [
        'http' => [
            'method' => $method,
            'header' => implode("\r\n", $headers),
            'content' => $body === null ? '' : json_encode($body),
            'ignore_errors' => true,
            'timeout' => 5,
        ],
    ];
    $raw = @file_get_contents($url, false, stream_context_create($opts));
    $meta = $http_response_header ?? [];
    $status = 0;
    if ($meta) {
        if (preg_match('/\s(\d{3})\s/', $meta[0], $m)) {
            $status = (int) $m[1];
        }
    }
    $json = is_string($raw) ? json_decode($raw, true) : null;
    return ['status' => $status, 'body' => $json, 'raw' => $raw];
}

$base = 'http://127.0.0.1:' . $port . '/computelab';
$unauth = http_json($base . '/api/v1/research-runs', 'POST', sample(['id' => 'http-unauth']), [
    'Content-Type: application/json',
    'Authorization: Bearer not-the-token',
]);
check($unauth['status'] === 401 && empty($unauth['body']['ok']), 'POST /api/v1/research-runs with a bad token returns 401');

$created = http_json($base . '/api/v1/research-runs', 'POST', sample(['id' => 'http-created', 'run_id' => 'http1']), [
    'Content-Type: application/json',
    'Authorization: Bearer ' . $token,
]);
check($created['status'] === 201 && !empty($created['body']['ok']), 'POST /api/v1/research-runs with the research token returns 201');

$again = http_json($base . '/api/v1/research-runs', 'POST', sample(['id' => 'http-created', 'run_id' => 'http1']), [
    'Content-Type: application/json',
    'Authorization: Bearer ' . $token,
]);
check($again['status'] === 200 && !empty($again['body']['ok']), 'upsert of the same id returns 200');

$page = @file_get_contents($base . '/research');
check(is_string($page) && strpos($page, 'uses designed parts') !== false && strpos($page, 'How the brains are growing') !== false, 'GET /research renders the research page');

$pub = http_json($base . '/research.json', 'GET', null, []);
check($pub['status'] === 200 && !empty($pub['body']['ok']) && isset($pub['body']['records']), 'GET /research.json is public and has records');

if (is_resource($proc)) {
    $st = proc_get_status($proc);
    if (!empty($st['pid'])) {
        @posix_kill((int) $st['pid'], 15);
    }
    proc_close($proc);
}

echo "\n$n checks, $fail failed\n";
exit($fail ? 1 : 0);
