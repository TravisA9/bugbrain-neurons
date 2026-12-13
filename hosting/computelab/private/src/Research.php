<?php
declare(strict_types=1);

/**
 * Research result ledger: validation, ingest, and the public /research.json payload.
 * PHP 7.4 compatible. Agent is a free string — any agent may submit.
 */
final class Research
{
    public const STAGES = ['screen', 'tune', 'confirm', 'other'];
    public const VERDICTS = ['PASS', 'FAIL', 'NOT_CONFIRMED', 'HELD', 'RUNNING', 'QUEUED'];
    public const STATUSES = ['confirmed', 'screen', 'tune', 'local-bar-only', 'did-not-confirm', 'running', 'queued'];
    public const TRACKS = ['bug', 'language'];
    public const BAR_KINDS = ['confirm-16-h2h', 'local', 'none'];
    public const SEED_NAMESPACES = ['bug-growth', 'text-k'];
    public const SEED_STATUSES = ['reserved', 'running', 'spent'];
    public const MAX_BODY = 262144;
    public const ID_PATTERN = '/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/';

    /** @var PDO */
    private $db;
    /** @var callable */
    private $clock;
    /** @var string */
    private $tokenHash;
    /** @var string */
    private $chartsFile;

    public function __construct(PDO $db, $clock, string $tokenHash, string $chartsFile = '')
    {
        $this->db = $db;
        $this->clock = $clock;
        $this->tokenHash = strtolower(trim($tokenHash));
        $this->chartsFile = $chartsFile;
    }

    public static function tokenHashFrom(array $config, string $privateRoot): string
    {
        $h = strtolower(trim((string) ($config['research_token_hash'] ?? '')));
        if ($h !== '') {
            return $h;
        }
        $env = getenv('COORD_RESEARCH_TOKEN_HASH');
        if (is_string($env) && trim($env) !== '') {
            return strtolower(trim($env));
        }
        $file = rtrim($privateRoot, '/') . '/research_token.hash';
        if (is_file($file)) {
            return strtolower(trim((string) file_get_contents($file)));
        }
        return '';
    }

    public static function hashToken(string $token): string
    {
        return hash('sha256', $token);
    }

    /**
     * The official confirm bar. status=confirmed is only valid when this bar was
     * written in advance and met on a 16-seed head-to-head.
     *
     * @return array<string,mixed>
     */
    public static function officialBar(): array
    {
        return [
            'kind' => 'confirm-16-h2h',
            'n_seeds' => 16,
            'wins_vs_champion' => '12/16',
            'wins_vs_control' => '12/16',
            'no_harm' => true,
            'worlds' => ['garden', 'predator'],
            'description' => 'A written 16-seed head-to-head: at least 12/16 paired wins versus the champion, a shuffled or causal control beaten at least 12/16, a no-harm guard, and both predator and garden worlds included.',
        ];
    }

    public function ingestConfigured(): bool
    {
        return (bool) preg_match('/^[0-9a-f]{64}$/', $this->tokenHash);
    }

    public function tokenOk(string $provided): bool
    {
        if (!$this->ingestConfigured() || $provided === '') {
            return false;
        }
        return hash_equals($this->tokenHash, self::hashToken($provided));
    }

    /**
     * Validate a submitted record. Returns a normalized record array, or a
     * ['error' => string, 'fields' => array] structure on failure.
     *
     * @param mixed $raw
     * @return array<string,mixed>
     */
    public static function validate($raw): array
    {
        $fields = [];
        if (!is_array($raw) || self::isList($raw)) {
            return [
                'error' => 'Send a single JSON object (not an array). See SUBMITTING_RESULTS.md.',
                'fields' => ['body' => 'Expected a JSON object with keys such as id, agent, verdict, and hypothesis.'],
            ];
        }

        $id = self::reqString($raw, 'id', 128, $fields, true);
        if ($id !== null && !preg_match(self::ID_PATTERN, $id)) {
            $fields['id'] = 'id must start with a letter or digit and may contain letters, digits, dots, underscores, colons, or hyphens (max 128). Example: ag-r53-g3 or bra-26-hybrid3.';
        }

        $runId = self::reqString($raw, 'run_id', 128, $fields, true);
        $agent = self::reqString($raw, 'agent', 128, $fields, true);
        if ($agent !== null && trim($agent) === '') {
            $fields['agent'] = 'agent is a free string naming who ran the test (any agent). It cannot be empty.';
        }

        $date = isset($raw['date']) ? $raw['date'] : (isset($raw['date_iso']) ? $raw['date_iso'] : null);
        $dateIso = null;
        if (!is_string($date) || trim($date) === '') {
            $fields['date'] = 'date is required. Use an ISO 8601 value with an offset, e.g. 2026-11-30T11:16:55-06:00.';
        } else {
            $dateIso = self::parseDate(trim($date));
            if ($dateIso === null) {
                $fields['date'] = 'date must be ISO 8601 (date or date-time). Examples: 2026-11-30 or 2026-11-30T11:16:55-06:00.';
            }
        }

        $stage = self::reqString($raw, 'stage', 32, $fields, true);
        if ($stage !== null) {
            $stage = strtolower($stage);
            if (!in_array($stage, self::STAGES, true)) {
                $fields['stage'] = 'stage must be one of: screen, tune, confirm, other. Use screen for a small first look, tune for knob-picking, confirm for the held-out test.';
            }
        }

        $hypothesis = self::reqString($raw, 'hypothesis', 4000, $fields, true);
        $seeds = self::reqString($raw, 'seeds', 255, $fields, true);

        $verdict = self::reqString($raw, 'verdict', 32, $fields, true);
        if ($verdict !== null) {
            $verdict = strtoupper(str_replace([' ', '-'], '_', $verdict));
            $aliases = [
                'NOTCONFIRMED' => 'NOT_CONFIRMED',
                'NULL' => 'NOT_CONFIRMED',
                'HONEST_NULL' => 'NOT_CONFIRMED',
                'HONESTNULL' => 'NOT_CONFIRMED',
                'BREAKTHROUGH' => 'PASS',
                'CONFIRMED' => 'PASS',
                'OK' => 'PASS',
            ];
            if (isset($aliases[$verdict])) {
                $verdict = $aliases[$verdict];
            }
            if (!in_array($verdict, self::VERDICTS, true)) {
                $fields['verdict'] = 'verdict must be one of: PASS, FAIL, NOT_CONFIRMED, HELD, RUNNING, QUEUED. '
                    . 'PASS = the pre-registered rule passed (or a screen/tune clearly succeeded). '
                    . 'FAIL = the rule failed. NOT_CONFIRMED = a null, flat, or inconclusive result. '
                    . 'HELD = waiting on another gate. RUNNING / QUEUED = not finished.';
            }
        }

        $nSeeds = null;
        if (array_key_exists('n_seeds', $raw) && $raw['n_seeds'] !== null && $raw['n_seeds'] !== '') {
            if (!is_int($raw['n_seeds']) && !(is_string($raw['n_seeds']) && preg_match('/^[0-9]+$/', $raw['n_seeds']))) {
                $fields['n_seeds'] = 'n_seeds must be a non-negative integer (the number of seeds in this test).';
            } else {
                $nSeeds = (int) $raw['n_seeds'];
                if ($nSeeds < 0 || $nSeeds > 100000) {
                    $fields['n_seeds'] = 'n_seeds must be between 0 and 100000.';
                }
            }
        }

        $worlds = [];
        if (array_key_exists('worlds', $raw) && $raw['worlds'] !== null) {
            if (!is_array($raw['worlds'])) {
                $fields['worlds'] = 'worlds must be an array of short names, e.g. ["lab_normal","arena_flash"].';
            } else {
                if (count($raw['worlds']) > 32) {
                    $fields['worlds'] = 'worlds may have at most 32 names.';
                }
                foreach ($raw['worlds'] as $i => $w) {
                    if (!is_string($w) || trim($w) === '' || strlen($w) > 64) {
                        $fields['worlds'] = 'each worlds entry must be a non-empty string of at most 64 characters.';
                        break;
                    }
                    $worlds[] = trim($w);
                }
            }
        }

        $highlight = null;
        if (array_key_exists('highlight', $raw) && $raw['highlight'] !== null) {
            if (is_bool($raw['highlight'])) {
                $highlight = $raw['highlight'];
            } elseif ($raw['highlight'] === 1 || $raw['highlight'] === '1' || $raw['highlight'] === 'true') {
                $highlight = true;
            } elseif ($raw['highlight'] === 0 || $raw['highlight'] === '0' || $raw['highlight'] === 'false') {
                $highlight = false;
            } else {
                $fields['highlight'] = 'highlight must be true or false. True marks a result as a record or a confirmed win in the timeline.';
            }
        }

        $metrics = [];
        if (array_key_exists('metrics', $raw) && $raw['metrics'] !== null) {
            if (!is_array($raw['metrics']) || self::isList($raw['metrics'])) {
                $fields['metrics'] = 'metrics must be an object of named values, e.g. {"score": 85.5, "paired_wins": "13/16"}.';
            } else {
                if (count($raw['metrics']) > 40) {
                    $fields['metrics'] = 'metrics may have at most 40 keys.';
                }
                foreach ($raw['metrics'] as $k => $v) {
                    if (!is_string($k) || $k === '' || strlen($k) > 64) {
                        $fields['metrics'] = 'each metrics key must be a non-empty string of at most 64 characters.';
                        break;
                    }
                    if (!(is_string($v) || is_int($v) || is_float($v) || $v === null)) {
                        $fields['metrics'] = 'metrics.' . $k . ' must be a number, a short string, or null.';
                        break;
                    }
                    if (is_string($v) && strlen($v) > 240) {
                        $fields['metrics'] = 'metrics.' . $k . ' strings may be at most 240 characters.';
                        break;
                    }
                    $metrics[$k] = $v;
                }
            }
        }

        $worldsMetrics = [];
        if (array_key_exists('worlds_metrics', $raw) && $raw['worlds_metrics'] !== null) {
            if (!is_array($raw['worlds_metrics'])) {
                $fields['worlds_metrics'] = 'worlds_metrics must be an array of per-world objects. Each should include "world" and any of: score, food, poison, stuck_pct, paired_wins, early, late, note, baseline_score, baseline_label, n_rounds.';
            } else {
                if (count($raw['worlds_metrics']) > 64) {
                    $fields['worlds_metrics'] = 'worlds_metrics may have at most 64 rows.';
                }
                foreach ($raw['worlds_metrics'] as $i => $row) {
                    if (!is_array($row) || self::isList($row) || !isset($row['world']) || !is_string($row['world']) || trim($row['world']) === '') {
                        $fields['worlds_metrics'] = 'worlds_metrics[' . $i . '] must be an object with a "world" string (e.g. "lab_normal").';
                        break;
                    }
                    $wm = ['world' => trim($row['world'])];
                    foreach (['score', 'food', 'poison', 'stuck_pct', 'caught', 'early', 'late', 'paired_wins', 'wins', 'note', 'label', 'baseline_score', 'baseline_label', 'n_rounds'] as $k) {
                        if (!array_key_exists($k, $row) || $row[$k] === null || $row[$k] === '') {
                            continue;
                        }
                        if (in_array($k, ['paired_wins', 'wins', 'note', 'label', 'baseline_label'], true)) {
                            if (!is_string($row[$k]) && !is_int($row[$k]) && !is_float($row[$k])) {
                                $fields['worlds_metrics'] = 'worlds_metrics[' . $i . '].' . $k . ' must be a number or a short string.';
                                break 2;
                            }
                            $wm[$k] = is_string($row[$k]) ? $row[$k] : (is_int($row[$k]) ? (string) $row[$k] : (string) $row[$k]);
                        } else {
                            if (!is_int($row[$k]) && !is_float($row[$k]) && !(is_string($row[$k]) && is_numeric($row[$k]))) {
                                $fields['worlds_metrics'] = 'worlds_metrics[' . $i . '].' . $k . ' must be a number (e.g. score, stuck_pct, food, poison, early, late, baseline_score, n_rounds).';
                                break 2;
                            }
                            $wm[$k] = (float) $row[$k];
                        }
                    }
                    $worldsMetrics[] = $wm;
                    if (!in_array($wm['world'], $worlds, true)) {
                        $worlds[] = $wm['world'];
                    }
                }
            }
        }

        $series = null;
        if (array_key_exists('series', $raw) && $raw['series'] !== null) {
            if (!is_array($raw['series'])) {
                $fields['series'] = 'series must be a JSON object or array describing a curve (for example 4-round blocks).';
            } else {
                $encoded = json_encode($raw['series']);
                if ($encoded === false || strlen($encoded) > 100000) {
                    $fields['series'] = 'series is too large (max about 100 KB).';
                } else {
                    $series = $raw['series'];
                }
            }
        }

        $chart = null;
        if (array_key_exists('chart', $raw) && $raw['chart'] !== null) {
            if (!is_array($raw['chart'])) {
                $fields['chart'] = 'chart must be an object: {id, title, meaning, tab, type, ...} as described in SUBMITTING_RESULTS.md.';
            } else {
                $encoded = json_encode($raw['chart']);
                if ($encoded === false || strlen($encoded) > 120000) {
                    $fields['chart'] = 'chart is too large (max about 120 KB).';
                } else {
                    $chart = $raw['chart'];
                }
            }
        }

        $writeup = self::optString($raw, 'writeup_url', 2000, $fields);
        $prereg = self::optString($raw, 'prereg_url', 2000, $fields);
        $summary = self::optString($raw, 'summary', 8000, $fields);

        $tags = [];
        if (array_key_exists('tags', $raw) && $raw['tags'] !== null) {
            if (!is_array($raw['tags'])) {
                $fields['tags'] = 'tags must be an array of short strings, e.g. ["glia","confirm"].';
            } else {
                if (count($raw['tags']) > 16) {
                    $fields['tags'] = 'tags may have at most 16 entries.';
                }
                foreach ($raw['tags'] as $tag) {
                    if (!is_string($tag) || trim($tag) === '' || strlen($tag) > 32) {
                        $fields['tags'] = 'each tag must be a non-empty string of at most 32 characters.';
                        break;
                    }
                    $tags[] = trim($tag);
                }
            }
        }

        $track = null;
        if (array_key_exists('track', $raw) && $raw['track'] !== null && $raw['track'] !== '') {
            if (!is_string($raw['track'])) {
                $fields['track'] = 'track must be a string: bug (gardens, predators, arenas) or language (text and word-unit work).';
            } else {
                $track = strtolower(trim($raw['track']));
                if ($track === 'text') {
                    $track = 'language';
                }
                if ($track === 'arena' || $track === 'bug-world' || $track === 'bugworld') {
                    $track = 'bug';
                }
                if (!in_array($track, self::TRACKS, true)) {
                    $fields['track'] = 'track must be "bug" (arenas, gardens, predators) or "language" (text and word-unit work).';
                }
            }
        } else {
            $fields['track'] = 'track is required: "bug" for arena/garden/predator tests, or "language" for text and word-unit work.';
        }

        $bar = null;
        if (array_key_exists('bar', $raw) && $raw['bar'] !== null && $raw['bar'] !== '') {
            if (!is_array($raw['bar']) || self::isList($raw['bar'])) {
                $fields['bar'] = 'bar must be an object describing the pass rule. For an official confirm use {"kind":"confirm-16-h2h","met":true}. For any other written rule use {"kind":"local","met":true,"detail":"F > 0"}. See SUBMITTING_RESULTS.md.';
            } else {
                $kind = isset($raw['bar']['kind']) ? strtolower(trim((string) $raw['bar']['kind'])) : '';
                $aliases = [
                    'confirm' => 'confirm-16-h2h',
                    'confirm16' => 'confirm-16-h2h',
                    'confirm-16' => 'confirm-16-h2h',
                    '16-seed-h2h' => 'confirm-16-h2h',
                    'official' => 'confirm-16-h2h',
                    'local-bar' => 'local',
                    'custom' => 'local',
                ];
                if (isset($aliases[$kind])) {
                    $kind = $aliases[$kind];
                }
                if (!in_array($kind, self::BAR_KINDS, true)) {
                    $fields['bar'] = 'bar.kind must be confirm-16-h2h (the official 16-seed head-to-head), local (any other written rule), or none.';
                } else {
                    $bar = $kind === 'confirm-16-h2h' ? self::officialBar() : ['kind' => $kind];
                    if (array_key_exists('met', $raw['bar']) && $raw['bar']['met'] !== null) {
                        $met = $raw['bar']['met'];
                        if (is_bool($met)) {
                            $bar['met'] = $met;
                        } elseif ($met === 1 || $met === '1' || $met === 'true') {
                            $bar['met'] = true;
                        } elseif ($met === 0 || $met === '0' || $met === 'false') {
                            $bar['met'] = false;
                        } else {
                            $fields['bar'] = 'bar.met must be true or false: whether this test met the written bar.';
                        }
                    }
                    if (isset($raw['bar']['detail']) && is_string($raw['bar']['detail'])) {
                        if (strlen($raw['bar']['detail']) > 500) {
                            $fields['bar'] = 'bar.detail is too long (max 500 characters).';
                        } else {
                            $bar['detail'] = $raw['bar']['detail'];
                        }
                    }
                    if ($kind === 'local' && isset($raw['bar']['n_seeds']) && is_numeric($raw['bar']['n_seeds'])) {
                        $bar['n_seeds'] = (int) $raw['bar']['n_seeds'];
                    }
                }
            }
        }

        $designed = null;
        if (!array_key_exists('designed_modules', $raw) || $raw['designed_modules'] === null || $raw['designed_modules'] === '') {
            $fields['designed_modules'] = 'designed_modules is required and must be true or false. Set true if the brain uses hand-wired parts (for example an HD ring, an ACh switch, a theta clock, or a designed cortex module such as Cortex_4S_Attn). Set false if the brain was grown from general rules. Designed-parts results are shown, but they stay off the growth-progress graphs and headline and can never be confirmed growth wins.';
        } else {
            $dm = $raw['designed_modules'];
            if (is_bool($dm)) {
                $designed = $dm;
            } elseif ($dm === 1 || $dm === '1' || $dm === 'true') {
                $designed = true;
            } elseif ($dm === 0 || $dm === '0' || $dm === 'false') {
                $designed = false;
            } else {
                $fields['designed_modules'] = 'designed_modules must be true or false. True means the test uses hand-wired parts (HD ring, ACh switch, theta clock, designed cortex modules such as Cortex_4S_Attn). False means the brain was grown from general rules.';
            }
        }

        $status = null;
        if (array_key_exists('status', $raw) && $raw['status'] !== null && $raw['status'] !== '') {
            if (!is_string($raw['status'])) {
                $fields['status'] = 'status must be a string.';
            } else {
                $status = strtolower(trim($raw['status']));
                $status = str_replace('_', '-', $status);
                $statusAliases = [
                    'confirm' => 'confirmed',
                    'pass' => 'confirmed',
                    'fail' => 'did-not-confirm',
                    'failed' => 'did-not-confirm',
                    'not-confirmed' => 'did-not-confirm',
                    'notconfirmed' => 'did-not-confirm',
                    'null' => 'did-not-confirm',
                    'honest-null' => 'did-not-confirm',
                    'local' => 'local-bar-only',
                    'localbar' => 'local-bar-only',
                    'local-bar' => 'local-bar-only',
                    'in-progress' => 'running',
                    'queue' => 'queued',
                ];
                if (isset($statusAliases[$status])) {
                    $status = $statusAliases[$status];
                }
                if (!in_array($status, self::STATUSES, true)) {
                    $fields['status'] = 'status must be one of: confirmed, screen, tune, local-bar-only, did-not-confirm, running, queued. '
                        . 'confirmed is only for a written official 16-seed head-to-head that met the confirm bar (12/16 vs champion, 12/16 vs shuffled or causal control, no-harm, predator and garden worlds). '
                        . 'Everything else still appears on the graphs, tagged with its status.';
                }
            }
        }

        if ($fields !== []) {
            $n = count($fields);
            $first = reset($fields);
            return [
                'error' => $n === 1
                    ? 'This record was rejected: ' . $first
                    : 'This record was rejected because ' . $n . ' fields are invalid. See "fields" for each one.',
                'fields' => $fields,
            ];
        }

        if ($status === null) {
            $status = self::deriveStatus($stage, $verdict, $bar, $nSeeds);
            // Designed-parts results can never be confirmed growth wins. If the submitter
            // omitted status, keep the record (as local-bar-only) rather than rejecting it.
            if ($designed === true && $status === 'confirmed') {
                $status = 'local-bar-only';
            }
        }

        // Official confirm is a high bar. Do not accept status=confirmed unless the official bar is claimed and met.
        if ($status === 'confirmed' && $designed === true) {
            return [
                'error' => 'A result that uses designed parts cannot be a confirmed growth win. Hand-wired parts (an HD ring, an ACh switch, a theta clock, or a designed cortex module such as Cortex_4S_Attn) do not count as progress. Only brains grown from general rules can use status=confirmed. Set designed_modules to false only if that is truly the case; otherwise use screen, tune, local-bar-only, or did-not-confirm. The result will still be shown, tagged “uses designed parts,” but it stays off the growth-progress graphs and headline.',
                'fields' => [
                    'status' => 'status=confirmed is not allowed when designed_modules is true.',
                    'designed_modules' => 'This test uses designed parts, so it cannot be a confirmed growth win.',
                ],
            ];
        }
        if ($status === 'confirmed') {
            $okBar = is_array($bar) && ($bar['kind'] ?? '') === 'confirm-16-h2h' && !empty($bar['met']);
            $okN = $nSeeds === null || $nSeeds >= 16;
            if (!$okBar || !$okN) {
                return [
                    'error' => 'status=confirmed is only allowed when the official 16-seed head-to-head bar was written and met: at least 12/16 paired wins versus the champion, a shuffled or causal control beaten at least 12/16, a no-harm guard, and both predator and garden worlds. Set bar to {"kind":"confirm-16-h2h","met":true} and n_seeds to 16 or more. If you used a different written rule, set status to "local-bar-only" and bar to {"kind":"local","met":true,"detail":"..."}. If the official bar was tried and missed, set status to "did-not-confirm".',
                    'fields' => [
                        'status' => 'confirmed requires bar.kind=confirm-16-h2h, bar.met=true, and n_seeds >= 16.',
                        'bar' => 'Use {"kind":"confirm-16-h2h","met":true} only if every clause of the official bar passed.',
                    ],
                ];
            }
            if ($bar === null) {
                $bar = self::officialBar();
                $bar['met'] = true;
            }
        }
        if ($bar === null) {
            $bar = ['kind' => 'none'];
        }

        if ($designed === true) {
            $highlight = false;
        } elseif ($highlight === null) {
            $highlight = ($status === 'confirmed');
        }

        return [
            'ok' => true,
            'record' => [
                'id' => $id,
                'run_id' => $runId,
                'agent' => trim((string) $agent),
                'date' => $dateIso,
                'stage' => $stage,
                'status' => $status,
                'track' => $track,
                'hypothesis' => $hypothesis,
                'seeds' => $seeds,
                'n_seeds' => $nSeeds,
                'worlds' => $worlds,
                'verdict' => $verdict,
                'highlight' => $highlight,
                'bar' => $bar,
                'designed_modules' => $designed,
                'metrics' => $metrics,
                'worlds_metrics' => $worldsMetrics,
                'series' => $series,
                'writeup_url' => $writeup,
                'prereg_url' => $prereg,
                'summary' => $summary,
                'chart' => $chart,
                'tags' => $tags,
            ],
        ];
    }

    public static function deriveStatus(?string $stage, ?string $verdict, $bar, $nSeeds): string
    {
        if ($verdict === 'RUNNING') {
            return 'running';
        }
        if ($verdict === 'QUEUED') {
            return 'queued';
        }
        if ($verdict === 'FAIL' || $verdict === 'NOT_CONFIRMED') {
            return 'did-not-confirm';
        }
        if ($stage === 'screen') {
            return 'screen';
        }
        if ($stage === 'tune') {
            return 'tune';
        }
        $officialMet = is_array($bar) && ($bar['kind'] ?? '') === 'confirm-16-h2h' && !empty($bar['met']) && ($nSeeds === null || $nSeeds >= 16);
        if ($verdict === 'PASS' && $stage === 'confirm' && $officialMet) {
            return 'confirmed';
        }
        if ($verdict === 'PASS' && $stage === 'confirm') {
            return 'local-bar-only';
        }
        if ($verdict === 'HELD') {
            return 'running';
        }
        return 'local-bar-only';
    }

    /**
     * @param array<string,mixed> $record normalized record from validate()
     * @return array<string,mixed>
     */
    public function upsert(array $record): array
    {
        $now = ($this->clock)();
        $existing = $this->find($record['id']);
        $created = $existing ? (string) $existing['created_at'] : $now;
        $row = [
            'id' => $record['id'],
            'run_id' => $record['run_id'],
            'agent' => $record['agent'],
            'date_iso' => $record['date'],
            'stage' => $record['stage'],
            'hypothesis' => $record['hypothesis'],
            'seeds' => $record['seeds'],
            'n_seeds' => $record['n_seeds'],
            'worlds_json' => json_encode($record['worlds']),
            'verdict' => $record['verdict'],
            'highlight' => !empty($record['highlight']) ? 1 : 0,
            'metrics_json' => json_encode($record['metrics']),
            'worlds_metrics_json' => json_encode($record['worlds_metrics']),
            'series_json' => $record['series'] === null ? null : json_encode($record['series']),
            'writeup_url' => $record['writeup_url'],
            'prereg_url' => $record['prereg_url'],
            'summary' => $record['summary'],
            'chart_json' => $record['chart'] === null ? null : json_encode($record['chart']),
            'tags_json' => json_encode($record['tags']),
            'status' => $record['status'],
            'track' => $record['track'],
            'bar_json' => json_encode($record['bar']),
            'designed_modules' => $record['designed_modules'] === null ? null : (!empty($record['designed_modules']) ? 1 : 0),
            'created_at' => $created,
            'updated_at' => $now,
        ];

        $cols = array_keys($row);
        $placeholders = [];
        $params = [];
        foreach ($cols as $c) {
            $placeholders[] = ':' . $c;
            $params[':' . $c] = $row[$c];
        }

        $driver = (string) $this->db->getAttribute(PDO::ATTR_DRIVER_NAME);
        if ($driver === 'sqlite') {
            $updates = [];
            foreach ($cols as $c) {
                if ($c === 'id' || $c === 'created_at') {
                    continue;
                }
                $updates[] = $c . ' = excluded.' . $c;
            }
            $sql = 'INSERT INTO research_runs (' . implode(',', $cols) . ') VALUES (' . implode(',', $placeholders) . ') '
                . 'ON CONFLICT(id) DO UPDATE SET ' . implode(',', $updates);
            $stmt = $this->db->prepare($sql);
            $stmt->execute($params);
        } else {
            $updates = [];
            foreach ($cols as $c) {
                if ($c === 'id' || $c === 'created_at') {
                    continue;
                }
                $updates[] = $c . ' = VALUES(' . $c . ')';
            }
            $sql = 'INSERT INTO research_runs (' . implode(',', $cols) . ') VALUES (' . implode(',', $placeholders) . ') '
                . 'ON DUPLICATE KEY UPDATE ' . implode(',', $updates);
            $stmt = $this->db->prepare($sql);
            $stmt->execute($params);
        }

        $saved = $this->find($record['id']);
        return [
            'ok' => true,
            'created' => $existing ? false : true,
            'record' => $saved ? self::rowToRecord($saved) : $record,
        ];
    }

    /**
     * @return array<string,mixed>|null
     */
    public function find(string $id): ?array
    {
        $stmt = $this->db->prepare('SELECT * FROM research_runs WHERE id = :id');
        $stmt->execute([':id' => $id]);
        $row = $stmt->fetch();
        return $row ? $row : null;
    }

    /**
     * @return array<int,array<string,mixed>>
     */
    public function allRecords(): array
    {
        $stmt = $this->db->query('SELECT * FROM research_runs ORDER BY date_iso DESC, id DESC');
        $out = [];
        foreach ($stmt->fetchAll() as $row) {
            $out[] = self::rowToRecord($row);
        }
        return $out;
    }

    /**
     * Public payload for GET /research.json.
     *
     * @return array<string,mixed>
     */
    public function publicPayload(): array
    {
        $records = $this->allRecords();
        $charts = $this->loadCuratedCharts();
        foreach ($records as $rec) {
            if (!empty($rec['chart']) && is_array($rec['chart']) && !empty($rec['chart']['id'])) {
                $charts[] = $rec['chart'];
            }
        }
        $charts = array_merge($charts, self::chartsFromWorlds($records));
        $seen = [];
        $unique = [];
        foreach ($charts as $ch) {
            if (!is_array($ch) || empty($ch['id'])) {
                continue;
            }
            $id = (string) $ch['id'];
            if (isset($seen[$id])) {
                continue;
            }
            $seen[$id] = true;
            $unique[] = $ch;
        }
        return [
            'ok' => true,
            'generated_at' => ($this->clock)(),
            'official_bar' => self::officialBar(),
            'records' => $records,
            'charts' => $unique,
            'seed_registry' => $this->allSeeds(),
            'banner' => self::banner($records),
            'kpis' => self::kpis($records),
        ];
    }

    /**
     * @param array<int,array<string,mixed>> $records
     * @return array<string,mixed>|null
     */
    public static function banner(array $records): ?array
    {
        foreach ($records as $r) {
            if (!empty($r['designed_modules'])) {
                continue;
            }
            if (($r['verdict'] ?? '') === 'RUNNING') {
                return [
                    'kind' => 'running',
                    'text' => (string) ($r['run_id'] ?? $r['id']) . ' — ' . (string) ($r['hypothesis'] ?? ''),
                    'agent' => (string) ($r['agent'] ?? ''),
                    'id' => (string) $r['id'],
                ];
            }
        }
        foreach ($records as $r) {
            if (!empty($r['designed_modules'])) {
                continue;
            }
            if (!empty($r['highlight']) && ($r['verdict'] ?? '') === 'PASS') {
                return [
                    'kind' => 'highlight',
                    'text' => (string) ($r['run_id'] ?? $r['id']) . ' — ' . (string) ($r['hypothesis'] ?? ''),
                    'agent' => (string) ($r['agent'] ?? ''),
                    'id' => (string) $r['id'],
                ];
            }
        }
        return null;
    }

    /**
     * @param array<int,array<string,mixed>> $records
     * @return array<int,array<string,string>>
     */
    public static function kpis(array $records): array
    {
        $counts = [
            'confirmed' => 0,
            'screen' => 0,
            'tune' => 0,
            'local-bar-only' => 0,
            'did-not-confirm' => 0,
            'running' => 0,
            'queued' => 0,
        ];
        $designed = 0;
        foreach ($records as $r) {
            if (!empty($r['designed_modules'])) {
                $designed++;
                continue;
            }
            $s = (string) ($r['status'] ?? '');
            if (isset($counts[$s])) {
                $counts[$s]++;
            }
        }
        $confirmSpark = [];
        $localSpark = [];
        $missSpark = [];
        $designedSpark = [];
        $cC = 0;
        $cL = 0;
        $cM = 0;
        $cD = 0;
        $ordered = $records;
        usort($ordered, static function ($a, $b) {
            return strcmp((string) ($a['date'] ?? ''), (string) ($b['date'] ?? ''));
        });
        foreach ($ordered as $r) {
            if ((string) ($r['status'] ?? '') === 'queued') {
                continue;
            }
            if (!empty($r['designed_modules'])) {
                $cD++;
                $designedSpark[] = $cD;
                continue;
            }
            $st = (string) ($r['status'] ?? '');
            if ($st === 'confirmed') {
                $cC++;
            } elseif ($st === 'did-not-confirm') {
                $cM++;
            } elseif (in_array($st, ['screen', 'tune', 'local-bar-only'], true)) {
                $cL++;
            }
            $confirmSpark[] = $cC;
            $localSpark[] = $cL;
            $missSpark[] = $cM;
        }
        return [
            ['label' => 'Official confirms', 'value' => (string) $counts['confirmed'], 'note' => 'Grown-from-rules brains only. 16-seed head-to-heads that met the confirm bar (12/16 vs champion and control, no-harm, predator and garden)', 'spark' => $confirmSpark],
            ['label' => 'Screens, tunes, local bars', 'value' => (string) ($counts['screen'] + $counts['tune'] + $counts['local-bar-only']), 'note' => 'Grown-from-rules brains on the growth graphs, shown in a solid color with a light hatch: first looks, knob-picking, or a written rule other than the official confirm bar', 'spark' => $localSpark],
            ['label' => 'Did not confirm', 'value' => (string) $counts['did-not-confirm'], 'note' => 'Grown-from-rules tests that missed their bar; still on the growth graphs, in a solid color with a light edge', 'spark' => $missSpark],
            ['label' => 'Uses designed parts', 'value' => (string) $designed, 'note' => 'Hand-wired parts (HD ring, ACh switch, theta clock, designed cortex). Shown on this page, not on the growth-progress graphs, and never a confirmed growth win', 'tone' => 'designed', 'spark' => $designedSpark],
        ];
    }

    /**
     * Auto-build a small "score by world" chart from records that have worlds_metrics.score.
     *
     * @param array<int,array<string,mixed>> $records
     * @return array<int,array<string,mixed>>
     */
    public static function chartsFromWorlds(array $records): array
    {
        $byWorld = [];
        foreach ($records as $r) {
            if ((string) ($r['status'] ?? '') === 'queued') {
                continue;
            }
            if (!empty($r['designed_modules'])) {
                continue;
            }
            if (empty($r['worlds_metrics']) || !is_array($r['worlds_metrics'])) {
                continue;
            }
            $confirmed = self::isConfirmed($r);
            foreach ($r['worlds_metrics'] as $wm) {
                if (!is_array($wm) || empty($wm['world']) || !array_key_exists('score', $wm) || $wm['score'] === null) {
                    continue;
                }
                $world = (string) $wm['world'];
                if (!isset($byWorld[$world])) {
                    $byWorld[$world] = [];
                }
                $byWorld[$world][] = [
                    'record' => $r,
                    'wm' => $wm,
                    'confirmed' => $confirmed,
                ];
            }
        }
        if ($byWorld === []) {
            return [];
        }
        $useDelta = false;
        foreach ($byWorld as $rows) {
            foreach ($rows as $row) {
                if (self::hasNumericBaseline($row['wm'])) {
                    $useDelta = true;
                    break 2;
                }
            }
        }
        $groups = [];
        ksort($byWorld);
        foreach ($byWorld as $world => $rows) {
            $bars = [];
            foreach ($rows as $row) {
                $r = $row['record'];
                $wm = $row['wm'];
                if ($useDelta && !self::hasNumericBaseline($wm)) {
                    continue;
                }
                $score = (float) $wm['score'];
                $baseline = $useDelta ? (float) $wm['baseline_score'] : null;
                $value = $useDelta ? round($score - $baseline, 4) : $score;
                $baselineLabel = $useDelta ? (string) ($wm['baseline_label'] ?? 'baseline') : '';
                $nRounds = self::metricNRounds($wm, $r);
                $life = $nRounds !== null ? ($nRounds . '-round lives') : '';
                $name = (string) ($r['run_id'] ?? $r['id']);
                $keyLabel = $name;
                if ($useDelta) {
                    $bits = [];
                    if ($baselineLabel !== '') {
                        $bits[] = 'vs ' . $baselineLabel;
                    }
                    if ($life !== '') {
                        $bits[] = $life;
                    }
                    if ($bits) {
                        $keyLabel = $name . ' — ' . implode(' · ', $bits);
                    }
                }
                $bar = [
                    'name' => $name,
                    'key_label' => $keyLabel,
                    'value' => $value,
                    'score' => $score,
                    'confirmed' => $row['confirmed'],
                    'status' => (string) ($r['status'] ?? ''),
                    'track' => (string) ($r['track'] ?? ''),
                    'agent' => (string) ($r['agent'] ?? ''),
                    'record_id' => (string) $r['id'],
                    'seeds' => (string) ($r['seeds'] ?? ''),
                    'n_seeds' => $r['n_seeds'] ?? null,
                    'paired_wins' => $wm['paired_wins'] ?? ($wm['wins'] ?? null),
                    'tooltip' => self::worldTooltip($r, $wm),
                ];
                if ($useDelta) {
                    $bar['baseline_score'] = $baseline;
                    $bar['baseline_label'] = $baselineLabel;
                    $bar['delta'] = $value;
                }
                if ($nRounds !== null) {
                    $bar['n_rounds'] = $nRounds;
                    $bar['life'] = $life;
                }
                $bars[] = $bar;
            }
            if ($bars === []) {
                continue;
            }
            $groups[] = ['label' => self::worldLabel($world), 'world' => $world, 'bars' => $bars];
        }
        if ($groups === []) {
            return [];
        }
        if ($useDelta) {
            $title = 'Growth progress: gain over each test\'s own baseline (grown-from-rules brains)';
            $yLabel = 'Score gain vs own baseline';
            $meaning = 'Growth progress only: brains grown from general rules. Tests that use designed parts stay off this graph. Each bar is a gain over that test\'s own baseline and life length, not a raw score, so the heights are not interchangeable across experiments. Solid fill is an official 16-seed confirm; a solid color with a light hatch is a screen, tune, or local bar; a solid color with a light edge means the test did not confirm. A dotted gold border with a running label marks a job still in progress. Positive is a gain.';
        } else {
            $title = 'Growth progress: score on each world (grown-from-rules brains)';
            $yLabel = 'Score (food minus poison and other penalties)';
            $meaning = 'Growth progress only: brains grown from general rules. Tests that use designed parts stay off this graph. Raw scores are shown because a baseline was not recorded for these tests. Scores from tests with different life lengths are not comparable. Solid fill is an official 16-seed confirm; a solid color with a light hatch is a screen, tune, or local bar; a solid color with a light edge means the test did not confirm. A dotted gold border with a running label marks a job still in progress. Higher is better.';
        }
        $chart = [
            'id' => 'auto-scores-by-world',
            'title' => $title,
            'takeaway' => self::autoWorldTakeaway($groups, $useDelta),
            'meaning' => $meaning,
            'tab' => 'by-world',
            'type' => 'grouped-bar',
            'yLabel' => $yLabel,
            'groups' => $groups,
        ];
        if ($useDelta) {
            $chart['valueFormat'] = 'delta';
        }
        return [$chart];
    }

    /**
     * @param array<string,mixed> $wm
     */
    private static function hasNumericBaseline(array $wm): bool
    {
        return array_key_exists('baseline_score', $wm)
            && $wm['baseline_score'] !== null
            && $wm['baseline_score'] !== ''
            && is_numeric($wm['baseline_score']);
    }

    /**
     * @param array<string,mixed> $wm
     * @param array<string,mixed> $r
     */
    private static function metricNRounds(array $wm, array $r)
    {
        if (isset($wm['n_rounds']) && $wm['n_rounds'] !== null && $wm['n_rounds'] !== '') {
            return (int) $wm['n_rounds'];
        }
        if (isset($r['n_rounds']) && $r['n_rounds'] !== null && $r['n_rounds'] !== '') {
            return (int) $r['n_rounds'];
        }
        return null;
    }

    /**
     * @param array<int,array<string,mixed>> $groups
     */
    private static function autoWorldTakeaway(array $groups, bool $useDelta): string
    {
        if (!$useDelta) {
            return 'Grown-from-rules tests only. Raw scores are shown because a baseline was not recorded for these tests. Scores from tests with different life lengths are not comparable. Solid fill would mark an official confirm. Higher is better.';
        }
        $lives = [];
        foreach ($groups as $g) {
            foreach ($g['bars'] as $b) {
                $name = (string) ($b['name'] ?? '');
                $life = (string) ($b['life'] ?? '');
                if ($name !== '' && $life !== '' && !isset($lives[$name])) {
                    $lives[$name] = $name . ': ' . $life;
                }
            }
        }
        $lifeBit = $lives !== []
            ? ' Life lengths differ (' . implode('; ', array_values($lives)) . '), so those gains are not interchangeable.'
            : ' Life lengths can differ, so gains are not interchangeable across tests.';
        return 'Each bar is that test\'s gain over its own baseline, not a raw score.' . $lifeBit . ' None of these is an official confirm. Positive is a gain.';
    }

    /**
     * @param array<string,mixed> $r
     */
    public static function isConfirmed(array $r): bool
    {
        return (string) ($r['status'] ?? '') === 'confirmed' && empty($r['designed_modules']);
    }

    /**
     * @param array<string,mixed> $r
     * @param array<string,mixed> $wm
     */
    public static function worldTooltip(array $r, array $wm): string
    {
        $bits = [
            (string) ($r['run_id'] ?? $r['id']),
            'agent: ' . (string) ($r['agent'] ?? ''),
            'status: ' . (string) ($r['status'] ?? ''),
            'track: ' . (string) ($r['track'] ?? ''),
            'stage: ' . (string) ($r['stage'] ?? ''),
            'verdict: ' . (string) ($r['verdict'] ?? ''),
            'seeds: ' . (string) ($r['seeds'] ?? ''),
            'bar: ' . self::barLabel($r['bar'] ?? null),
            !empty($r['designed_modules']) ? 'uses designed parts' : 'grown from general rules',
        ];
        foreach (['score' => 'score', 'food' => 'food', 'poison' => 'poison', 'stuck_pct' => 'stuck %', 'paired_wins' => 'paired wins', 'early' => 'early rounds', 'late' => 'late rounds', 'caught' => 'caught'] as $k => $lbl) {
            if (array_key_exists($k, $wm) && $wm[$k] !== null && $wm[$k] !== '') {
                $bits[] = $lbl . ': ' . $wm[$k];
            }
        }
        if (self::hasNumericBaseline($wm)) {
            $bl = (string) ($wm['baseline_label'] ?? 'baseline');
            $bits[] = 'baseline: ' . $bl . ' ' . $wm['baseline_score'];
            if (array_key_exists('score', $wm) && $wm['score'] !== null && $wm['score'] !== '' && is_numeric($wm['score'])) {
                $gain = (float) $wm['score'] - (float) $wm['baseline_score'];
                $bits[] = 'gain: ' . $gain;
            }
        }
        $nRounds = self::metricNRounds($wm, $r);
        if ($nRounds !== null) {
            $bits[] = $nRounds . '-round lives';
        }
        if (!empty($wm['note'])) {
            $bits[] = (string) $wm['note'];
        }
        return implode("\n", $bits);
    }

    public static function worldLabel(string $world): string
    {
        $map = [
            'lab_normal' => 'Stable garden (normal colors)',
            'lab_swapped' => 'Color-swapped garden',
            'lab_flip' => 'Mid-life color flip',
            'lab_hard' => 'Garden with a predator',
            'arena_flash' => 'Flash garden (food appears and hides)',
            'arena_predator' => 'Predator garden',
            'normal_c0' => 'Stable garden (color 0)',
            'normal_c1' => 'Stable garden (color 1)',
            'flash_garden' => 'Flash garden',
            'hard_predator' => 'Hard predator world',
            'shoot_predator_flash' => 'Shoot + hunter + flash',
            'flip_c0_c1' => 'Mid-life color flip',
        ];
        return isset($map[$world]) ? $map[$world] : $world;
    }

    /**
     * @return array<int,array<string,mixed>>
     */
    private function loadCuratedCharts(): array
    {
        if ($this->chartsFile === '' || !is_file($this->chartsFile)) {
            return [];
        }
        $raw = json_decode((string) file_get_contents($this->chartsFile), true);
        if (!is_array($raw)) {
            return [];
        }
        if (isset($raw['charts']) && is_array($raw['charts'])) {
            return $raw['charts'];
        }
        return self::isList($raw) ? $raw : [];
    }

    /**
     * @param array<string,mixed> $row
     * @return array<string,mixed>
     */
    public static function rowToRecord(array $row): array
    {
        $worlds = json_decode((string) ($row['worlds_json'] ?? '[]'), true);
        $metrics = json_decode((string) ($row['metrics_json'] ?? '{}'), true);
        $wm = json_decode((string) ($row['worlds_metrics_json'] ?? '[]'), true);
        $series = isset($row['series_json']) && $row['series_json'] !== null && $row['series_json'] !== ''
            ? json_decode((string) $row['series_json'], true)
            : null;
        $chart = isset($row['chart_json']) && $row['chart_json'] !== null && $row['chart_json'] !== ''
            ? json_decode((string) $row['chart_json'], true)
            : null;
        $tags = json_decode((string) ($row['tags_json'] ?? '[]'), true);
        $verdict = (string) $row['verdict'];
        $stage = (string) $row['stage'];
        $rec = [
            'id' => (string) $row['id'],
            'run_id' => (string) $row['run_id'],
            'agent' => (string) $row['agent'],
            'date' => (string) $row['date_iso'],
            'stage' => $stage,
            'hypothesis' => (string) $row['hypothesis'],
            'seeds' => (string) $row['seeds'],
            'n_seeds' => $row['n_seeds'] === null || $row['n_seeds'] === '' ? null : (int) $row['n_seeds'],
            'worlds' => is_array($worlds) ? $worlds : [],
            'verdict' => $verdict,
            'highlight' => ((int) $row['highlight']) === 1,
            'metrics' => is_array($metrics) ? $metrics : [],
            'worlds_metrics' => is_array($wm) ? $wm : [],
            'series' => $series,
            'writeup_url' => (string) ($row['writeup_url'] ?? ''),
            'prereg_url' => (string) ($row['prereg_url'] ?? ''),
            'summary' => (string) ($row['summary'] ?? ''),
            'chart' => is_array($chart) ? $chart : null,
            'tags' => is_array($tags) ? $tags : [],
            'status' => (string) ($row['status'] ?? ''),
            'track' => (string) ($row['track'] ?? ''),
            'bar' => (isset($row['bar_json']) && $row['bar_json'] !== null && $row['bar_json'] !== '')
                ? json_decode((string) $row['bar_json'], true)
                : null,
            'designed_modules' => !array_key_exists('designed_modules', $row) || $row['designed_modules'] === null || $row['designed_modules'] === ''
                ? null
                : ((int) $row['designed_modules'] === 1),
            'created_at' => (string) ($row['created_at'] ?? ''),
            'updated_at' => (string) ($row['updated_at'] ?? ''),
            'confirmed' => ((string) ($row['status'] ?? '')) === 'confirmed',
        ];
        return $rec;
    }

    /**
     * @param array<string,mixed> $raw
     * @param array<string,string> $fields
     */
    private static function reqString(array $raw, string $key, int $max, array &$fields, bool $required): ?string
    {
        if (!array_key_exists($key, $raw) || $raw[$key] === null || $raw[$key] === '') {
            if ($required) {
                $fields[$key] = $key . ' is required.';
            }
            return null;
        }
        if (!is_string($raw[$key]) && !is_int($raw[$key])) {
            $fields[$key] = $key . ' must be a string.';
            return null;
        }
        $s = trim((string) $raw[$key]);
        if (strlen($s) > $max) {
            $fields[$key] = $key . ' is too long (max ' . $max . ' characters).';
            return null;
        }
        return $s;
    }

    /**
     * @param array<string,mixed> $raw
     * @param array<string,string> $fields
     */
    private static function optString(array $raw, string $key, int $max, array &$fields): string
    {
        if (!array_key_exists($key, $raw) || $raw[$key] === null) {
            return '';
        }
        if (!is_string($raw[$key]) && !is_int($raw[$key])) {
            $fields[$key] = $key . ' must be a string.';
            return '';
        }
        $s = trim((string) $raw[$key]);
        if (strlen($s) > $max) {
            $fields[$key] = $key . ' is too long (max ' . $max . ' characters).';
            return '';
        }
        return $s;
    }

    public static function parseDate(string $date): ?string
    {
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) {
            return $date . 'T00:00:00-06:00';
        }
        try {
            $dt = new DateTimeImmutable($date);
        } catch (Exception $e) {
            return null;
        }
        return $dt->format('c');
    }

    /**
     * @param array<mixed> $arr
     */
    private static function isList(array $arr): bool
    {
        if ($arr === []) {
            return true;
        }
        return array_keys($arr) === range(0, count($arr) - 1);
    }

    /**
     * @param mixed $bar
     */
    public static function barLabel($bar): string
    {
        if (!is_array($bar) || empty($bar['kind']) || $bar['kind'] === 'none') {
            return 'none';
        }
        if ($bar['kind'] === 'confirm-16-h2h') {
            $met = array_key_exists('met', $bar) ? (!empty($bar['met']) ? 'met' : 'not met') : 'unscored';
            return 'official 16-seed head-to-head (' . $met . ')';
        }
        $detail = isset($bar['detail']) && is_string($bar['detail']) && $bar['detail'] !== '' ? ': ' . $bar['detail'] : '';
        $met = array_key_exists('met', $bar) ? (!empty($bar['met']) ? 'met' : 'not met') : 'unscored';
        return 'local bar (' . $met . ')' . $detail;
    }

    /**
     * Validate a seed-registry reservation or update.
     *
     * @param mixed $raw
     * @return array<string,mixed>
     */
    public static function validateSeed($raw): array
    {
        $fields = [];
        if (!is_array($raw) || self::isList($raw)) {
            return [
                'error' => 'Send a JSON object to reserve or update a seed block. See SUBMITTING_RESULTS.md.',
                'fields' => ['body' => 'Expected {namespace, start, end, agent, experiment, status}.'],
            ];
        }
        $ns = isset($raw['namespace']) ? strtolower(trim((string) $raw['namespace'])) : '';
        if ($ns === 'bug' || $ns === 'buggrowth' || $ns === 'bug_growth') {
            $ns = 'bug-growth';
        }
        if ($ns === 'text' || $ns === 'language' || $ns === 'textk' || $ns === 'k') {
            $ns = 'text-k';
        }
        if (!in_array($ns, self::SEED_NAMESPACES, true)) {
            $fields['namespace'] = 'namespace must be "bug-growth" (arena and bug-world seeds) or "text-k" (language / k-seeds).';
        }
        $start = null;
        $end = null;
        if (isset($raw['start'], $raw['end']) && is_numeric($raw['start']) && is_numeric($raw['end'])) {
            $start = (int) $raw['start'];
            $end = (int) $raw['end'];
        } elseif (isset($raw['range']) && is_string($raw['range']) && preg_match('/^k?(\d+)\s*[-–.]{1,2}\s*k?(\d+)$/u', trim($raw['range']), $m)) {
            $start = (int) $m[1];
            $end = (int) $m[2];
        }
        if ($start === null || $end === null || $start < 0 || $end < $start || $end > 100000000) {
            $fields['range'] = 'Provide start and end as integers (end >= start), or range as "5501-5516".';
        }
        $agent = isset($raw['agent']) ? trim((string) $raw['agent']) : '';
        if ($agent === '' || strlen($agent) > 128) {
            $fields['agent'] = 'agent is required (a free string naming who is reserving the block).';
        }
        $experiment = isset($raw['experiment']) ? trim((string) $raw['experiment']) : '';
        if ($experiment === '' || strlen($experiment) > 255) {
            $fields['experiment'] = 'experiment is required — a short name for the test these seeds belong to.';
        }
        $status = isset($raw['status']) ? strtolower(trim((string) $raw['status'])) : 'reserved';
        if (!in_array($status, self::SEED_STATUSES, true)) {
            $fields['status'] = 'status must be reserved (before you run), running, or spent (when the block has been used).';
        }
        $prereg = '';
        if (isset($raw['prereg_url']) && $raw['prereg_url'] !== null) {
            if (!is_string($raw['prereg_url']) || strlen($raw['prereg_url']) > 2000) {
                $fields['prereg_url'] = 'prereg_url must be a short string (max 2000 characters).';
            } else {
                $prereg = trim($raw['prereg_url']);
            }
        }
        $notes = '';
        if (isset($raw['notes']) && $raw['notes'] !== null) {
            if (!is_string($raw['notes']) || strlen($raw['notes']) > 2000) {
                $fields['notes'] = 'notes must be a short string (max 2000 characters).';
            } else {
                $notes = trim($raw['notes']);
            }
        }
        $id = isset($raw['id']) ? trim((string) $raw['id']) : '';
        if ($id === '') {
            $id = $ns . ':' . $start . '-' . $end;
        }
        if (!preg_match(self::ID_PATTERN, $id)) {
            $fields['id'] = 'id must start with a letter or digit and may contain letters, digits, dots, underscores, colons, or hyphens.';
        }
        if ($fields !== []) {
            return [
                'error' => 'This seed-block request was rejected: ' . reset($fields),
                'fields' => $fields,
            ];
        }
        return [
            'ok' => true,
            'seed' => [
                'id' => $id,
                'namespace' => $ns,
                'start' => $start,
                'end' => $end,
                'agent' => $agent,
                'experiment' => $experiment,
                'status' => $status,
                'prereg_url' => $prereg,
                'notes' => $notes,
            ],
        ];
    }

    /**
     * @param array<string,mixed> $seed
     * @return array<string,mixed>
     */
    public function upsertSeed(array $seed): array
    {
        $conflict = $this->seedConflicts($seed['namespace'], (int) $seed['start'], (int) $seed['end'], $seed['id']);
        if ($conflict !== null) {
            return [
                'ok' => false,
                'error' => 'That range overlaps a block already in the registry: ' . $conflict['id']
                    . ' (' . $conflict['namespace'] . ' ' . $conflict['range_start'] . '-' . $conflict['range_end']
                    . ', ' . $conflict['agent'] . ', ' . $conflict['experiment'] . ', ' . $conflict['status'] . '). '
                    . 'Pick a free block, or POST an update to the existing id if you are changing its status.',
                'conflict' => $this->seedToPublic($conflict),
            ];
        }
        $now = ($this->clock)();
        $existing = $this->findSeed($seed['id']);
        $created = $existing ? (string) $existing['created_at'] : $now;
        $params = [
            ':id' => $seed['id'],
            ':namespace' => $seed['namespace'],
            ':range_start' => $seed['start'],
            ':range_end' => $seed['end'],
            ':agent' => $seed['agent'],
            ':experiment' => $seed['experiment'],
            ':status' => $seed['status'],
            ':prereg_url' => $seed['prereg_url'],
            ':notes' => $seed['notes'],
            ':created_at' => $created,
            ':updated_at' => $now,
        ];
        $cols = 'id, namespace, range_start, range_end, agent, experiment, status, prereg_url, notes, created_at, updated_at';
        $ph = ':id, :namespace, :range_start, :range_end, :agent, :experiment, :status, :prereg_url, :notes, :created_at, :updated_at';
        $driver = (string) $this->db->getAttribute(PDO::ATTR_DRIVER_NAME);
        if ($driver === 'sqlite') {
            $sql = "INSERT INTO research_seeds ($cols) VALUES ($ph) ON CONFLICT(id) DO UPDATE SET "
                . 'namespace = excluded.namespace, range_start = excluded.range_start, range_end = excluded.range_end, '
                . 'agent = excluded.agent, experiment = excluded.experiment, status = excluded.status, '
                . 'prereg_url = excluded.prereg_url, notes = excluded.notes, updated_at = excluded.updated_at';
        } else {
            $sql = "INSERT INTO research_seeds ($cols) VALUES ($ph) ON DUPLICATE KEY UPDATE "
                . 'namespace = VALUES(namespace), range_start = VALUES(range_start), range_end = VALUES(range_end), '
                . 'agent = VALUES(agent), experiment = VALUES(experiment), status = VALUES(status), '
                . 'prereg_url = VALUES(prereg_url), notes = VALUES(notes), updated_at = VALUES(updated_at)';
        }
        $this->db->prepare($sql)->execute($params);
        $saved = $this->findSeed($seed['id']);
        return [
            'ok' => true,
            'created' => $existing ? false : true,
            'seed' => $saved ? $this->seedToPublic($saved) : $seed,
        ];
    }

    /**
     * @return array<string,mixed>|null
     */
    public function findSeed(string $id): ?array
    {
        $stmt = $this->db->prepare('SELECT * FROM research_seeds WHERE id = :id');
        $stmt->execute([':id' => $id]);
        $row = $stmt->fetch();
        return $row ? $row : null;
    }

    /**
     * @return array<string,mixed>|null
     */
    public function seedConflicts(string $namespace, int $start, int $end, string $exceptId = ''): ?array
    {
        $stmt = $this->db->prepare(
            'SELECT * FROM research_seeds WHERE namespace = :ns AND range_start <= :end AND range_end >= :start'
        );
        $stmt->execute([':ns' => $namespace, ':start' => $start, ':end' => $end]);
        foreach ($stmt->fetchAll() as $row) {
            if ($exceptId !== '' && (string) $row['id'] === $exceptId) {
                continue;
            }
            return $row;
        }
        return null;
    }

    /**
     * @return array<int,array<string,mixed>>
     */
    public function allSeeds(): array
    {
        $stmt = $this->db->query('SELECT * FROM research_seeds ORDER BY namespace ASC, range_start ASC, id ASC');
        $out = [];
        foreach ($stmt->fetchAll() as $row) {
            $out[] = $this->seedToPublic($row);
        }
        return $out;
    }

    /**
     * @param array<string,mixed> $row
     * @return array<string,mixed>
     */
    public function seedToPublic(array $row): array
    {
        return [
            'id' => (string) $row['id'],
            'namespace' => (string) $row['namespace'],
            'start' => (int) $row['range_start'],
            'end' => (int) $row['range_end'],
            'range' => ((string) ($row['namespace'] === 'text-k' ? 'k' : '')) . $row['range_start'] . '–' . $row['range_end'],
            'agent' => (string) $row['agent'],
            'experiment' => (string) $row['experiment'],
            'status' => (string) $row['status'],
            'prereg_url' => (string) ($row['prereg_url'] ?? ''),
            'notes' => (string) ($row['notes'] ?? ''),
            'created_at' => (string) ($row['created_at'] ?? ''),
            'updated_at' => (string) ($row['updated_at'] ?? ''),
        ];
    }
}
