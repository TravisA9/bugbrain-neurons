<?php
declare(strict_types=1);
/* Write the SHA-256 hash of a research ingest token to private/research_token.hash.
 * Usage:
 *   php tools/set_research_token.php                # reads the token from stdin (one line)
 *   COORD_RESEARCH_TOKEN='...' php tools/set_research_token.php
 * Does not print the raw token. Does not write config.php. Safe to run more than once.
 */
$root = dirname(__DIR__);
$dest = $root . '/private/research_token.hash';
$token = getenv('COORD_RESEARCH_TOKEN');
if (!is_string($token) || $token === '') {
    $token = trim((string) stream_get_contents(STDIN));
}
if ($token === '') {
    fwrite(STDERR, "Provide the raw token on stdin or in COORD_RESEARCH_TOKEN.\n");
    exit(1);
}
if (strlen($token) < 16) {
    fwrite(STDERR, "Token is too short. Use at least 16 characters.\n");
    exit(1);
}
$hash = hash('sha256', $token);
if (!is_dir(dirname($dest))) {
    fwrite(STDERR, "private/ directory is missing.\n");
    exit(1);
}
$tmp = $dest . '.tmp';
if (file_put_contents($tmp, $hash . "\n") === false) {
    fwrite(STDERR, "Could not write the hash file.\n");
    exit(1);
}
chmod($tmp, 0600);
rename($tmp, $dest);
chmod($dest, 0600);
echo "Wrote research token hash to private/research_token.hash (64 hex chars). Keep the raw token somewhere safe; it is not stored here.\n";
