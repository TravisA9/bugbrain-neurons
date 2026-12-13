<?php
declare(strict_types=1);
/* Import a JSON or JSONL file of seed-registry blocks (upsert by id).
 * Usage: php tools/import_research_seeds.php path/to/seeds.jsonl
 * Uses COORD_CONFIG or private/config.php. Does not print secrets. Does not run install.php.
 */
$root = dirname(__DIR__);
require $root . '/private/src/App.php';
require $root . '/private/src/Research.php';

$path = $argv[1] ?? '';
if ($path === '' || !is_file($path)) {
    fwrite(STDERR, "Usage: php tools/import_research_seeds.php <seeds.json|seeds.jsonl>\n");
    exit(1);
}
$cfgPath = getenv('COORD_CONFIG');
if (!is_string($cfgPath) || !is_file($cfgPath)) {
    $cfgPath = $root . '/private/config.php';
}
if (!is_file($cfgPath)) {
    fwrite(STDERR, "No config found. Set COORD_CONFIG to a local config that points at SQLite or MySQL. Do not run install.php.\n");
    exit(1);
}
$config = require $cfgPath;
if (($config['driver'] ?? '') === 'sqlite') {
    $dir = dirname((string) $config['sqlite']['path']);
    if (!is_dir($dir)) {
        mkdir($dir, 0700, true);
    }
    $db = new PDO('sqlite:' . $config['sqlite']['path']);
} else {
    $m = $config['mysql'];
    $dsn = 'mysql:host=' . $m['host'] . ';dbname=' . $m['database'] . ';charset=' . ($m['charset'] ?? 'utf8mb4');
    $db = new PDO($dsn, (string) $m['user'], (string) $m['password']);
}
$app = new App($db, $config);
$app->migrate();
$private = dirname($cfgPath);
if (basename($private) !== 'private') {
    $private = $root . '/private';
}
$research = new Research($db, $app->clock, Research::tokenHashFrom($config, $private));

$raw = file_get_contents($path);
if ($raw === false || $raw === '') {
    fwrite(STDERR, "File is empty.\n");
    exit(1);
}
$items = [];
$trim = ltrim($raw);
if ($trim !== '' && ($trim[0] === '[' || $trim[0] === '{')) {
    $decoded = json_decode($raw, true);
    if (is_array($decoded)) {
        if (isset($decoded['seeds']) && is_array($decoded['seeds'])) {
            $items = $decoded['seeds'];
        } elseif (isset($decoded['namespace']) || isset($decoded['start'])) {
            $items = [$decoded];
        } else {
            $ok = true;
            foreach ($decoded as $row) {
                if (!is_array($row)) { $ok = false; break; }
            }
            if ($ok) {
                $items = $decoded;
            }
        }
    }
}
if ($items === []) {
    foreach (preg_split("/\r\n|\n|\r/", $raw) as $line) {
        $line = trim($line);
        if ($line === '' || $line[0] === '#') {
            continue;
        }
        $row = json_decode($line, true);
        if (!is_array($row)) {
            fwrite(STDERR, "Skipping a line that is not JSON.\n");
            continue;
        }
        $items[] = $row;
    }
}

$ok = 0;
$fail = 0;
$conflict = 0;
foreach ($items as $i => $row) {
    $checked = Research::validateSeed($row);
    if (!isset($checked['ok'])) {
        $fail++;
        $id = is_array($row) && isset($row['id']) ? $row['id'] : ('item ' . $i);
        fwrite(STDERR, "REJECT $id: " . $checked['error'] . "\n");
        foreach ($checked['fields'] as $k => $msg) {
            fwrite(STDERR, "  $k: $msg\n");
        }
        continue;
    }
    $saved = $research->upsertSeed($checked['seed']);
    if (empty($saved['ok'])) {
        $conflict++;
        fwrite(STDERR, "CONFLICT " . $checked['seed']['id'] . ": " . ($saved['error'] ?? 'overlap') . "\n");
        continue;
    }
    $ok++;
}
echo "Imported $ok seed block(s). Rejected $fail. Conflicts $conflict.\n";
exit(($fail || $conflict) ? 1 : 0);
