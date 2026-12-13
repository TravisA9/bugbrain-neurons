<?php
declare(strict_types=1);
/*
 * Search runs (spec kind "search", {"kind": "external"}): tune-only batches of arms posted by an outside optimizer
 * (search/es_driver.js on TacoBell, SEARCH_PLAN.md) through an owner-only endpoint, run as BugBrain arena lives
 * (worker runner run/arena_exp.js, experiment protocol 2) on an allow-list of computers, with results per arm.
 * The server does no planning here: the driver chooses arms; the server owns seeds, routing, leases and results.
 *
 * Everything is off unless config search_enabled is true. See hosting/computelab/SEARCH.md for the request shapes.
 *
 * Config (all optional; defaults keep the feature off or inert):
 *   search_enabled            bool   false   master switch (endpoint 404s, no job is ever handed out while false)
 *   search_driver_token_sha256 string ''     sha256 hex of the driver's bearer token (owner-only endpoint; empty = endpoint refuses)
 *   search_tune_seeds         [lo,hi] none   reusable TUNING block (SEED_REGISTRY.md SEARCH-TUNE, e.g. [12001, 12200])
 *   search_confirm_seeds      [lo,hi] none   single-use CONFIRM block (SEED_REGISTRY.md SEARCH-CONFIRM, e.g. [13001, 13016])
 *   search_confirm_enable     list   []      search ids allowed to post a confirm batch (needs a prereg link too); empty = no confirm
 *   search_workers            list   []      worker ids or names that may take search runs (Travis's computers); empty = none
 *   search_max_per_worker     int    0       search runs at once per computer (0 = no extra cap beyond slots and memory)
 *   search_max_by_worker      map    {}      per-computer override of that cap, keyed by worker id or name
 *   search_mem_reserve_gb     float  4       memory kept free: a computer takes a run only if memGB - reserve >= (runs held + 1) x run memGB
 *   search_mem_per_run_gb     float  1       run memory when a batch names none
 *   search_max_batch_jobs     int    400     largest batch (arms x bodies x worlds x seeds)
 *   search_max_minutes        int    0       lease cut-off per run (0 = 3 x the batch's minutes, else 60)
 */
final class Search
{
    public const PROTOCOL = 2;
    public const VERSION = 'bb-arena-1';
    public const TEMPLATE = 'bb-search';
    public const RUNNER = 'run/arena_exp.js';
    public const BODIES = ['1x_PURE_ac050', '2x_PURE_ac050', '4x_PURE_ac050', 'noMirror_lopsided', '1x_PURE_zero'];
    public const WORLDS = ['lab_normal', 'lab_swapped', 'lab_hard', 'lab_flip', 'arena_flash', 'arena_predator'];
    public const BRAINS = ['evoO1', 'evo1', 't6_full'];
    public const TUNE_LEDGER = 'SEARCH-TUNE';

    /** @var App */
    private $app;

    public function __construct(App $app)
    {
        $this->app = $app;
    }

    private function cfg(string $k, $default = null)
    {
        return $this->app->config[$k] ?? $default;
    }

    public function enabled(): bool
    {
        return $this->cfg('search_enabled', false) === true;
    }

    public static function migrate(PDO $db, string $auto): void
    {
        $db->exec('CREATE TABLE IF NOT EXISTS search_batches (
            id VARCHAR(40) PRIMARY KEY,
            search_id VARCHAR(40) NOT NULL,
            generation INTEGER NOT NULL,
            phase VARCHAR(16) NOT NULL,
            seeds_json TEXT NOT NULL,
            seed_count INTEGER NOT NULL,
            arms_json TEXT NOT NULL,
            n_jobs INTEGER NOT NULL,
            prereg TEXT,
            created_at VARCHAR(40) NOT NULL
        )');
        $db->exec('CREATE TABLE IF NOT EXISTS search_runs (
            id ' . $auto . ',
            batch_id VARCHAR(40) NOT NULL,
            search_id VARCHAR(40) NOT NULL,
            arm VARCHAR(40) NOT NULL,
            variant TEXT NOT NULL,
            body VARCHAR(32) NOT NULL,
            world VARCHAR(32) NOT NULL,
            seed INTEGER NOT NULL,
            job_id VARCHAR(191) NOT NULL,
            status VARCHAR(16) NOT NULL,
            metrics_json TEXT,
            worker_id VARCHAR(191),
            created_at VARCHAR(40) NOT NULL,
            done_at VARCHAR(40)
        )');
    }

    /* ---------------- seeds ---------------- */

    private function block(string $key): ?array
    {
        $b = $this->cfg($key);
        if (!is_array($b) || count($b) !== 2) {
            return null;
        }
        $lo = (int) $b[0];
        $hi = (int) $b[1];
        return ($lo >= 1 && $hi >= $lo && $hi - $lo < 100000) ? [$lo, $hi] : null;
    }

    /** Ledger owner of a seed, or null. */
    private function ledgerOwner(int $seed): ?string
    {
        $st = $this->app->db->prepare('SELECT experiment_id FROM exp_seed_ledger WHERE seed = ?');
        $st->execute([$seed]);
        $v = $st->fetchColumn();
        return $v === false ? null : (string) $v;
    }

    /** Tune seeds: the next $count seeds of the TUNE block for this search (round robin), or the driver's explicit seeds inside it.
     * Each is recorded once in exp_seed_ledger under SEARCH-TUNE; a seed some experiment already owns is refused. */
    public function tuneSeeds(string $searchId, int $count, ?array $explicit): array
    {
        $b = $this->block('search_tune_seeds');
        if ($b === null) {
            throw new InvalidArgumentException('No tune seed block is configured (search_tune_seeds).');
        }
        $size = $b[1] - $b[0] + 1;
        if ($explicit !== null) {
            $seeds = array_values(array_unique(array_map('intval', $explicit)));
            foreach ($seeds as $s) {
                if ($s < $b[0] || $s > $b[1]) {
                    throw new InvalidArgumentException('Seed ' . $s . ' is outside the tune block ' . $b[0] . '-' . $b[1] . '.');
                }
            }
        } else {
            if ($count < 1 || $count > min(16, $size)) {
                throw new InvalidArgumentException('seedCount must be from 1 to ' . min(16, $size) . '.');
            }
            $st = $this->app->db->prepare("SELECT COALESCE(SUM(seed_count), 0) FROM search_batches WHERE search_id = ? AND phase = 'tune'");
            $st->execute([$searchId]);
            $cursor = (int) $st->fetchColumn();
            $seeds = [];
            for ($i = 0; $i < $count; $i++) {
                $seeds[] = $b[0] + (($cursor + $i) % $size);
            }
        }
        foreach ($seeds as $s) {
            $owner = $this->ledgerOwner($s);
            if ($owner === null) {
                $this->app->db->prepare('INSERT INTO exp_seed_ledger (seed, experiment_id, created_at) VALUES (?, ?, ?)')->execute([$s, self::TUNE_LEDGER, $this->app->now()]);
            } elseif ($owner !== self::TUNE_LEDGER) {
                throw new InvalidArgumentException('Seed ' . $s . ' already belongs to ' . $owner . ' in the seed ledger.');
            }
        }
        return $seeds;
    }

    /** Confirm seeds: explicit, inside the CONFIRM block, never used before (single use), and only for a search listed in search_confirm_enable. */
    public function confirmSeeds(string $searchId, ?array $explicit, string $prereg): array
    {
        if (!in_array($searchId, array_map('strval', (array) $this->cfg('search_confirm_enable', [])), true)) {
            throw new InvalidArgumentException('Confirm batches are off for this search (needs Travis\'s OK: config search_confirm_enable).');
        }
        if (trim($prereg) === '') {
            throw new InvalidArgumentException('A confirm batch needs its pre-registration link (prereg).');
        }
        $b = $this->block('search_confirm_seeds');
        if ($b === null || $explicit === null || $explicit === []) {
            throw new InvalidArgumentException('A confirm batch names its seeds inside the configured confirm block.');
        }
        $seeds = array_values(array_unique(array_map('intval', $explicit)));
        foreach ($seeds as $s) {
            if ($s < $b[0] || $s > $b[1]) {
                throw new InvalidArgumentException('Seed ' . $s . ' is outside the confirm block ' . $b[0] . '-' . $b[1] . '.');
            }
            $owner = $this->ledgerOwner($s);
            if ($owner !== null) {
                throw new InvalidArgumentException('Confirm seed ' . $s . ' was already used (' . $owner . ').');
            }
        }
        foreach ($seeds as $s) {
            $this->app->db->prepare('INSERT INTO exp_seed_ledger (seed, experiment_id, created_at) VALUES (?, ?, ?)')->execute([$s, substr('search-confirm:' . $searchId, 0, 64), $this->app->now()]);
        }
        return $seeds;
    }

    /* ---------------- batches ---------------- */

    public static function checkVariant(string $v): void
    {
        if ($v === '' || $v === 'base') {
            return;
        }
        if (strlen($v) > 600 || preg_match('/[\s;&|`$]/', $v)) {
            throw new InvalidArgumentException('Variant has characters the worker will not run.');
        }
        $seen = [];
        foreach (explode(',', $v) as $kv) {
            if (!preg_match('/^(ab|pl)\.([A-Za-z][A-Za-z0-9_]{0,39})=(-?[0-9.]+(e[+-]?[0-9]+)?)$/i', $kv, $m) || !is_finite((float) $m[3])) {
                throw new InvalidArgumentException('Bad variant item ' . substr($kv, 0, 60) . ' (use ab.<option>=<n> or pl.<gene>=<n>).');
            }
            if (isset($seen[$m[1] . '.' . $m[2]])) {
                throw new InvalidArgumentException('Variant sets ' . $m[1] . '.' . $m[2] . ' twice.');
            }
            $seen[$m[1] . '.' . $m[2]] = true;
        }
    }

    private static function pickList($v, array $allowed, string $what, int $max): array
    {
        if (!is_array($v) || $v === [] || count($v) > $max) {
            throw new InvalidArgumentException($what . ' must list 1 to ' . $max . ' names.');
        }
        $out = [];
        foreach ($v as $x) {
            if (!is_string($x) || !in_array($x, $allowed, true)) {
                throw new InvalidArgumentException('Unknown ' . $what . ': ' . substr((string) (is_scalar($x) ? $x : gettype($x)), 0, 40) . '.');
            }
            $out[$x] = true;
        }
        return array_keys($out);
    }

    /** Create the jobs of one batch. Returns ['batch' => id, 'seeds' => [...], 'jobs' => n]. */
    public function createBatch(array $b): array
    {
        if (!$this->enabled()) {
            throw new InvalidArgumentException('Search runs are off.');
        }
        $search = (string) ($b['search'] ?? '');
        if (!preg_match('/^[a-z0-9][a-z0-9-]{1,39}$/', $search)) {
            throw new InvalidArgumentException('search must be a short lower-case id.');
        }
        $gen = $b['generation'] ?? null;
        if (!is_int($gen) || $gen < 0 || $gen > 100000) {
            throw new InvalidArgumentException('generation must be a whole number.');
        }
        $phase = (string) ($b['phase'] ?? 'tune');
        if (!in_array($phase, ['tune', 'confirm'], true)) {
            throw new InvalidArgumentException('phase must be tune or confirm.');
        }
        $arms = $b['arms'] ?? null;
        if (!is_array($arms) || $arms === [] || count($arms) > 16) {
            throw new InvalidArgumentException('arms must list 1 to 16 arms.');
        }
        $armList = [];
        foreach ($arms as $a) {
            $id = is_array($a) ? (string) ($a['arm'] ?? '') : '';
            if (!preg_match('/^[A-Za-z0-9_.-]{1,40}$/', $id) || isset($armList[$id])) {
                throw new InvalidArgumentException('Each arm needs a unique id (letters, digits, _ . -).');
            }
            $variant = (string) ($a['variant'] ?? '');
            self::checkVariant($variant);
            $armList[$id] = $variant;
        }
        $bodies = self::pickList($b['bodies'] ?? null, self::BODIES, 'body', 6);
        $worlds = self::pickList($b['worlds'] ?? null, self::WORLDS, 'world', 6);
        $brain = (string) ($b['brain'] ?? 'evoO1');
        if (!in_array($brain, self::BRAINS, true)) {
            throw new InvalidArgumentException('Unknown brain.');
        }
        $rounds = isset($b['rounds']) ? (int) $b['rounds'] : null;
        $ticks = isset($b['ticks']) ? (int) $b['ticks'] : null;
        if (($rounds !== null && ($rounds < 1 || $rounds > 20)) || ($ticks !== null && ($ticks < 100 || $ticks > 3000))) {
            throw new InvalidArgumentException('rounds 1-20, ticks 100-3000.');
        }
        $arena = isset($b['arena']) ? (string) $b['arena'] : null;
        if ($arena !== null && !preg_match('/^[a-f0-9]{12,64}$/', $arena)) {
            throw new InvalidArgumentException('arena must be the pin hash (12-64 hex).');
        }
        $memGB = isset($b['memGB']) ? (float) $b['memGB'] : (float) $this->cfg('search_mem_per_run_gb', 1);
        $heapMB = max(0, min(32000, (int) ($b['heapMB'] ?? 0)));
        $minutes = max(0, min(600, (int) ($b['minutes'] ?? 0)));
        $prio = max(0, min(5, (int) ($b['priority'] ?? 3)));
        $explicit = isset($b['seeds']) && is_array($b['seeds']) ? $b['seeds'] : null;
        $count = (int) ($b['seedCount'] ?? ($explicit === null ? 0 : count($explicit)));
        $n = count($armList) * count($bodies) * count($worlds) * max(1, $explicit === null ? $count : count($explicit));
        $maxJobs = max(1, (int) $this->cfg('search_max_batch_jobs', 400));
        if ($n > $maxJobs) {
            throw new InvalidArgumentException('Batch has ' . $n . ' runs; the limit is ' . $maxJobs . '.');
        }
        $db = $this->app->db;
        $this->ensureTemplate();
        $db->beginTransaction();
        try {
            $seeds = $phase === 'tune' ? $this->tuneSeeds($search, $count, $explicit) : $this->confirmSeeds($search, $explicit, (string) ($b['prereg'] ?? ''));
            $batch = 'b' . bin2hex(random_bytes(6));
            $now = $this->app->now();
            $db->prepare('INSERT INTO search_batches (id, search_id, generation, phase, seeds_json, seed_count, arms_json, n_jobs, prereg, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                ->execute([$batch, $search, $gen, $phase, json_encode($seeds), count($seeds), json_encode($armList), count($armList) * count($bodies) * count($worlds) * count($seeds),
                    substr((string) ($b['prereg'] ?? ''), 0, 300), $now]);
            $insJob = $db->prepare('INSERT INTO jobs (id, project_id, template_id, title, spec_json, code_hash, priority, status, created_at, seed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
            $insRun = $db->prepare('INSERT INTO search_runs (batch_id, search_id, arm, variant, body, world, seed, job_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
            $hash = $this->app->protocolHash();
            $made = 0;
            foreach ($seeds as $seed) {
                foreach ($armList as $arm => $variant) {
                    foreach ($bodies as $body) {
                        foreach ($worlds as $world) {
                            $arenaJob = ['version' => self::VERSION, 'protocol' => self::PROTOCOL, 'id' => $search, 'arm' => $arm, 'phase' => $phase,
                                'body' => $body, 'world' => $world, 'seed' => (int) $seed, 'brain' => $brain, 'variant' => $variant, 'strictFlags' => true,
                                'memGB' => $memGB, 'heapMB' => $heapMB, 'minutes' => $minutes];
                            if ($arena !== null) {
                                $arenaJob['arena'] = $arena;
                            }
                            if ($rounds !== null) {
                                $arenaJob['rounds'] = $rounds;
                            }
                            if ($ticks !== null) {
                                $arenaJob['ticks'] = $ticks;
                            }
                            $id = 'srch-' . $batch . '-' . bin2hex(random_bytes(4));
                            $title = substr('Search ' . $search . ' g' . $gen . ' ' . $arm . ' ' . $body . ' ' . $world . ' s' . $seed, 0, 120);
                            $insJob->execute([$id, 'bugbrain', self::TEMPLATE, $title, json_encode(['seed' => (int) $seed, 'arena' => $arenaJob]), $hash, $prio, 'queued', $now, (int) $seed]);
                            $insRun->execute([$batch, $search, $arm, $variant, $body, $world, (int) $seed, $id, 'planned', $now]);
                            $made++;
                        }
                    }
                }
            }
            $db->commit();
        } catch (Exception $e) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            throw $e;
        }
        return ['ok' => true, 'batch' => $batch, 'search' => $search, 'generation' => $gen, 'phase' => $phase, 'seeds' => $seeds, 'jobs' => $made];
    }

    private function ensureTemplate(): void
    {
        if (!$this->app->db->query("SELECT id FROM templates WHERE id = 'bb-search'")->fetch()) {
            $this->app->db->prepare('INSERT INTO templates (id, project_id, title, runner, spec_json, code_hash) VALUES (?, ?, ?, ?, ?, ?)')
                ->execute([self::TEMPLATE, 'bugbrain', 'Search-run arena life', self::RUNNER, '{}', $this->app->protocolHash()]);
        }
    }

    /** One batch with every run and its metrics (for the driver). */
    public function batchStatus(string $batch): ?array
    {
        $st = $this->app->db->prepare('SELECT * FROM search_batches WHERE id = ?');
        $st->execute([$batch]);
        $b = $st->fetch();
        if (!$b) {
            return null;
        }
        $rs = $this->app->db->prepare('SELECT r.arm, r.body, r.world, r.seed, r.status, r.metrics_json, j.status AS job_status, j.attempts FROM search_runs r
            LEFT JOIN jobs j ON j.id = r.job_id WHERE r.batch_id = ? ORDER BY r.id ASC');
        $rs->execute([$batch]);
        $runs = [];
        $counts = ['done' => 0, 'running' => 0, 'queued' => 0, 'failed' => 0];
        foreach ($rs->fetchAll() as $r) {
            $s = self::runStatus((string) $r['status'], (string) ($r['job_status'] ?? ''));
            $counts[$s]++;
            $runs[] = ['arm' => $r['arm'], 'body' => $r['body'], 'world' => $r['world'], 'seed' => (int) $r['seed'], 'status' => $s,
                'metrics' => $r['metrics_json'] ? json_decode((string) $r['metrics_json'], true) : null];
        }
        return ['batch' => $b['id'], 'search' => $b['search_id'], 'generation' => (int) $b['generation'], 'phase' => $b['phase'],
            'seeds' => json_decode((string) $b['seeds_json'], true), 'arms' => json_decode((string) $b['arms_json'], true),
            'counts' => $counts, 'complete' => $counts['done'] + $counts['failed'] === count($runs), 'runs' => $runs, 'createdAt' => $b['created_at']];
    }

    public static function runStatus(string $run, string $job): string
    {
        if ($run === 'done') {
            return 'done';
        }
        if (in_array($job, ['failed', 'held', ''], true)) {
            return 'failed';
        }
        return $job === 'leased' ? 'running' : 'queued';
    }

    /* ---------------- routing ---------------- */

    public function workerAllowed(array $worker): bool
    {
        $list = array_map('strval', (array) $this->cfg('search_workers', []));
        return $list !== [] && (in_array((string) $worker['id'], $list, true) || in_array((string) ($worker['name'] ?? ''), $list, true));
    }

    public function capFor(array $worker): int
    {
        $by = (array) $this->cfg('search_max_by_worker', []);
        foreach ([(string) $worker['id'], (string) ($worker['name'] ?? '')] as $k) {
            if ($k !== '' && isset($by[$k])) {
                return max(0, (int) $by[$k]);
            }
        }
        return max(0, (int) $this->cfg('search_max_per_worker', 0));
    }

    /** Can this computer take this search run now? Allow-list, protocol 2, per-computer cap, and the memory rule:
     * reported memGB minus search_mem_reserve_gb must cover every search/experiment run it holds plus this one. */
    public function fits(array $worker, array $spec): bool
    {
        if (!$this->enabled() || !$this->workerAllowed($worker)) {
            return false;
        }
        $job = $spec['arena'] ?? null;
        if (!is_array($job)) {
            return false;
        }
        $rt = json_decode((string) ($worker['runtime_json'] ?? ''), true);
        $rt = is_array($rt) ? $rt : [];
        if ((int) ($rt['experiments'] ?? 0) < self::PROTOCOL) {
            return false;
        }
        $st = $this->app->db->prepare("SELECT j.template_id, j.spec_json FROM leases l JOIN jobs j ON j.id = l.job_id
            WHERE l.worker_id = ? AND j.template_id IN ('bb-search', 'bb-experiment')");
        $st->execute([(string) $worker['id']]);
        $held = 0;
        $usedGB = 0.0;
        foreach ($st->fetchAll() as $row) {
            $s = json_decode((string) $row['spec_json'], true);
            if ($row['template_id'] === self::TEMPLATE) {
                $held++;
                $usedGB += (float) ($s['arena']['memGB'] ?? 0);
            } else {
                $usedGB += (float) ($s['experiment']['memGB'] ?? 0);
            }
        }
        $cap = $this->capFor($worker);
        if ($cap > 0 && $held >= $cap) {
            return false;
        }
        $mem = (float) ($rt['memGB'] ?? 0);
        $need = (float) ($job['memGB'] ?? $this->cfg('search_mem_per_run_gb', 1));
        $reserve = (float) $this->cfg('search_mem_reserve_gb', 4);
        return $mem > 0 && ($mem - $reserve) >= $usedGB + $need;
    }

    /* ---------------- results ---------------- */

    public function checkResult(array $row, $research): void
    {
        $spec = json_decode((string) $row['spec_json'], true);
        $job = is_array($spec) ? ($spec['arena'] ?? []) : [];
        if (!is_array($research) || ($research['version'] ?? '') !== self::VERSION
            || ($research['id'] ?? null) !== ($job['id'] ?? '') || ($research['arm'] ?? null) !== ($job['arm'] ?? '')
            || ($research['body'] ?? null) !== ($job['body'] ?? '') || ($research['world'] ?? null) !== ($job['world'] ?? '')
            || ($research['seed'] ?? null) !== ($job['seed'] ?? -1) || ($research['variant'] ?? null) !== (($job['variant'] ?? '') === '' ? 'base' : $job['variant'])
            || !is_array($research['metrics'] ?? null)) {
            throw new InvalidArgumentException('Search report does not match the job.');
        }
        foreach (['score', 'food', 'poison'] as $k) {
            $v = $research['metrics'][$k] ?? null;
            if (!(is_int($v) || is_float($v)) || !is_finite((float) $v)) {
                throw new InvalidArgumentException('Search report is missing ' . $k . '.');
            }
        }
        if (isset($job['arena']) && strpos((string) $job['arena'], (string) ($research['arena']['hash'] ?? '-')) !== 0) {
            throw new InvalidArgumentException('Search report came from another arena pin.');
        }
    }

    public function saveResult(string $jobId, string $workerId, array $research): void
    {
        $m = [];
        foreach ((array) $research['metrics'] as $k => $v) {
            if (is_string($k) && strlen($k) <= 24 && (is_int($v) || is_float($v)) && is_finite((float) $v) && count($m) < 40) {
                $m[$k] = $v;
            }
        }
        $m['wallMs'] = (int) ($research['wallMs'] ?? 0);
        $this->app->db->prepare("UPDATE search_runs SET status = 'done', metrics_json = ?, worker_id = ?, done_at = ? WHERE job_id = ?")
            ->execute([json_encode($m), $workerId, $this->app->now(), $jobId]);
    }

    public function maxMinutes(array $job): int
    {
        $cfg = (int) $this->cfg('search_max_minutes', 0);
        if ($cfg > 0) {
            return $cfg;
        }
        $m = (int) ($job['minutes'] ?? 0);
        return $m > 0 ? 3 * $m : 60;
    }

    /** Drop the lease of a search run that passed its time limit (a hung run that still heartbeats). */
    public function expireLongRuns(callable $fail): void
    {
        $rows = $this->app->db->query("SELECT job_id, worker_id, started_at FROM leases WHERE job_id LIKE 'srch-%'")->fetchAll();
        $now = strtotime($this->app->now());
        foreach ($rows as $row) {
            if (empty($row['started_at'])) {
                continue;
            }
            $st = $this->app->db->prepare("SELECT spec_json FROM jobs WHERE id = ? AND template_id = 'bb-search'");
            $st->execute([(string) $row['job_id']]);
            $spec = json_decode((string) $st->fetchColumn(), true);
            $limit = $this->maxMinutes(is_array($spec['arena'] ?? null) ? $spec['arena'] : []);
            if (($now - strtotime((string) $row['started_at'])) / 60 > $limit) {
                $fail((string) $row['job_id'], (string) $row['worker_id'], 'Search run passed its ' . $limit . ' min limit without a result.');
            }
        }
    }

    /* ---------------- report (/experiments.json) ---------------- */

    /** Per-arm results of the latest batches (no computer names). */
    public function report(int $batches = 8): array
    {
        $db = $this->app->db;
        $out = [];
        foreach ($db->query('SELECT id, search_id, generation, phase, created_at FROM search_batches ORDER BY created_at DESC, id DESC LIMIT ' . max(1, min(50, $batches)))->fetchAll() as $b) {
            $st = $db->prepare('SELECT r.arm, r.body, r.world, r.status, r.metrics_json, j.status AS job_status FROM search_runs r LEFT JOIN jobs j ON j.id = r.job_id WHERE r.batch_id = ?');
            $st->execute([(string) $b['id']]);
            $arms = [];
            foreach ($st->fetchAll() as $r) {
                $a = (string) $r['arm'];
                if (!isset($arms[$a])) {
                    $arms[$a] = ['arm' => $a, 'runs' => 0, 'done' => 0, 'failed' => 0, 'score' => [], 'poison' => [], 'wall' => [], 'bodies' => []];
                }
                $arms[$a]['runs']++;
                $s = self::runStatus((string) $r['status'], (string) ($r['job_status'] ?? ''));
                if ($s === 'failed') {
                    $arms[$a]['failed']++;
                }
                if ($s !== 'done') {
                    continue;
                }
                $m = json_decode((string) $r['metrics_json'], true);
                $arms[$a]['done']++;
                $arms[$a]['score'][] = (float) ($m['score'] ?? 0);
                $arms[$a]['poison'][] = (float) ($m['poison'] ?? 0);
                $arms[$a]['wall'][] = (float) ($m['wallStuckPct'] ?? 0);
                $arms[$a]['bodies'][(string) $r['body']][] = (float) ($m['score'] ?? 0);
            }
            $mean = static function (array $v): ?float {
                return $v === [] ? null : round(array_sum($v) / count($v), 3);
            };
            $list = [];
            foreach ($arms as $a) {
                $bodies = [];
                foreach ($a['bodies'] as $k => $v) {
                    $bodies[$k] = $mean($v);
                }
                $list[] = ['arm' => $a['arm'], 'runs' => $a['runs'], 'done' => $a['done'], 'failed' => $a['failed'],
                    'meanScore' => $mean($a['score']), 'meanPoison' => $mean($a['poison']), 'meanWallPct' => $mean($a['wall']), 'scoreByBody' => $bodies];
            }
            $out[] = ['batch' => $b['id'], 'search' => $b['search_id'], 'generation' => (int) $b['generation'], 'phase' => $b['phase'], 'createdAt' => $b['created_at'], 'arms' => $list];
        }
        return ['enabled' => $this->enabled(), 'protocol' => self::PROTOCOL, 'workers' => count((array) $this->cfg('search_workers', [])), 'batches' => $out];
    }
}
