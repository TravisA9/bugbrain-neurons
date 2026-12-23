'use strict';
/* run/genesis_eval.js: ComputeLab worker runner for genesis-eval batches.
 * Fetches a pinned zip bundle from the coordinator, verifies zip MD5 + refuses any
 * holdout path, extracts to a clean temp dir, verifies kernel/genome/harness MD5s,
 * runs ReviewBot's eval_batch.js, and writes the raw out.json to <out>/result.json.
 * Zero npm dependencies; works identically on Linux and Windows. */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const cp = require('child_process');

const MD5_RE = /^[0-9a-f]{32}$/;

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--job' && i + 1 < argv.length) out.job = argv[++i];
    else if (argv[i] === '--out' && i + 1 < argv.length) out.out = argv[++i];
    else if (argv[i] === '--local-zip' && i + 1 < argv.length) out.localZip = argv[++i];
  }
  return out;
}

function md5Buf(buf) {
  return crypto.createHash('md5').update(buf).digest('hex');
}

function md5File(p) {
  return md5Buf(fs.readFileSync(p));
}

function refuse(msg) {
  console.error('REFUSED: ' + msg);
  process.exit(2);
}

function stateDir() {
  return process.env.BB_STATE_DIR || path.join(os.homedir(), '.bugbrain');
}

/* Pure-Node ZIP extractor (supports stored method 0 and deflate method 8).
 * Inspects every entry name before writing a single byte to disk. */
function extractZipSafe(zipBuf, destDir) {
  let eocd = -1;
  const minOff = Math.max(0, zipBuf.length - 65557);
  for (let i = zipBuf.length - 22; i >= minOff; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) refuse('invalid zip: EOCD signature not found');
  const cdCount = zipBuf.readUInt16LE(eocd + 10);
  const cdSize = zipBuf.readUInt32LE(eocd + 12);
  const cdOff = zipBuf.readUInt32LE(eocd + 16);
  if (cdOff + cdSize > zipBuf.length) refuse('invalid zip: central directory out of bounds');

  const entries = [];
  let pos = cdOff;
  for (let i = 0; i < cdCount; i++) {
    if (pos + 46 > zipBuf.length || zipBuf.readUInt32LE(pos) !== 0x02014b50) {
      refuse('invalid zip: bad central directory entry');
    }
    const method = zipBuf.readUInt16LE(pos + 10);
    const compSize = zipBuf.readUInt32LE(pos + 20);
    const uncompSize = zipBuf.readUInt32LE(pos + 24);
    const nameLen = zipBuf.readUInt16LE(pos + 28);
    const extraLen = zipBuf.readUInt16LE(pos + 30);
    const commentLen = zipBuf.readUInt16LE(pos + 32);
    const localOff = zipBuf.readUInt32LE(pos + 42);
    const name = zipBuf.slice(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (!name || name.startsWith('/') || name.includes('\\') || name.split('/').includes('..')) {
      refuse('unsafe path in bundle zip: ' + name);
    }
    if (/holdout/i.test(name)) {
      refuse('forbidden holdout path in bundle zip: ' + name);
    }
    entries.push({ name, method, compSize, uncompSize, localOff });
  }

  fs.mkdirSync(destDir, { recursive: true });
  for (const e of entries) {
    if (e.name.endsWith('/')) {
      fs.mkdirSync(path.join(destDir, e.name), { recursive: true });
      continue;
    }
    const lo = e.localOff;
    if (lo + 30 > zipBuf.length || zipBuf.readUInt32LE(lo) !== 0x04034b50) {
      refuse('invalid zip: bad local header for ' + e.name);
    }
    const lNameLen = zipBuf.readUInt16LE(lo + 26);
    const lExtraLen = zipBuf.readUInt16LE(lo + 28);
    const dataStart = lo + 30 + lNameLen + lExtraLen;
    const dataEnd = dataStart + e.compSize;
    if (dataEnd > zipBuf.length) refuse('invalid zip: truncated data for ' + e.name);
    const comp = zipBuf.slice(dataStart, dataEnd);
    let data;
    if (e.method === 0) data = comp;
    else if (e.method === 8) data = zlib.inflateRawSync(comp);
    else refuse('unsupported zip compression method ' + e.method + ' for ' + e.name);
    if (data.length !== e.uncompSize) refuse('size mismatch extracting ' + e.name);
    const target = path.join(destDir, e.name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
  return entries.map(e => e.name);
}

async function ensureBundleZip(bundleMd5, localZip) {
  if (!MD5_RE.test(bundleMd5)) refuse('invalid bundleMd5: ' + bundleMd5);
  if (localZip) {
    const buf = fs.readFileSync(localZip);
    if (md5Buf(buf) !== bundleMd5) refuse('local zip md5 mismatch');
    return buf;
  }
  const cacheDir = path.join(stateDir(), 'genesis-bundles');
  fs.mkdirSync(cacheDir, { recursive: true });
  const cachePath = path.join(cacheDir, bundleMd5 + '.zip');
  if (fs.existsSync(cachePath)) {
    const buf = fs.readFileSync(cachePath);
    if (md5Buf(buf) === bundleMd5) return buf;
    try { fs.unlinkSync(cachePath); } catch (e) {}
  }
  const base = (process.env.BB_COORD_BASE || '').replace(/\/+$/, '');
  const token = process.env.BB_COORD_TOKEN || '';
  if (!base || !token) refuse('missing BB_COORD_BASE or BB_COORD_TOKEN');
  const url = base + '/api/v1/genesis/bundle?md5=' + encodeURIComponent(bundleMd5);
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error('Bundle download failed (' + res.status + '): ' + txt.slice(0, 200));
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const got = md5Buf(buf);
  if (got !== bundleMd5) refuse('downloaded bundle md5 mismatch: got ' + got + ' expected ' + bundleMd5);
  const tmp = cachePath + '.tmp' + process.pid;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, cachePath);
  return buf;
}

function safeRelFile(f) {
  if (typeof f !== 'string' || !f || f.startsWith('/') || f.includes('..') || f.includes('\\') || /holdout/i.test(f)) {
    refuse('invalid or forbidden file name: ' + f);
  }
  return f;
}

async function main() {
  const a = parseArgs(process.argv);
  if (!a.job || !a.out) {
    console.error('usage: node run/genesis_eval.js --job <job.json> --out <outDir>');
    process.exit(2);
  }
  const spec = JSON.parse(fs.readFileSync(a.job, 'utf8'));
  const bundleMd5 = String(spec.bundleMd5 || '').toLowerCase();
  const batch = spec.batch;
  if (!batch || typeof batch !== 'object') refuse('missing batch object');
  if (!batch.batchId || !batch.kernel || !batch.genome || !batch.harness) refuse('incomplete batch contract');

  const kFile = safeRelFile(batch.kernel.file);
  const gFile = safeRelFile(batch.genome.file);
  const hFile = safeRelFile(batch.harness.file);

  const zipBuf = await ensureBundleZip(bundleMd5, a.localZip);
  const workDir = path.join(a.out, 'bundle');
  extractZipSafe(zipBuf, workDir);

  for (const [label, file, want] of [
    ['kernel', kFile, String(batch.kernel.md5 || '').toLowerCase()],
    ['genome', gFile, String(batch.genome.md5 || '').toLowerCase()],
    ['harness', hFile, String(batch.harness.md5 || '').toLowerCase()],
  ]) {
    const full = path.join(workDir, file);
    if (!fs.existsSync(full)) refuse(label + ' file missing from bundle: ' + file);
    const got = md5File(full);
    if (!MD5_RE.test(want) || got !== want) {
      refuse(label + ' md5 mismatch for ' + file + ': got ' + got + ' expected ' + want);
    }
  }

  const batchPath = path.join(workDir, 'batch.json');
  const outPath = path.resolve(path.join(a.out, 'result.json'));
  fs.writeFileSync(batchPath, JSON.stringify(batch, null, 2));

  const run = cp.spawnSync(process.execPath, [hFile, batchPath, outPath], {
    cwd: workDir,
    stdio: 'inherit',
  });
  if (run.error) throw run.error;
  if (run.status !== 0) process.exit(run.status == null ? 1 : run.status);

  if (!fs.existsSync(outPath)) throw new Error('eval_batch.js exited 0 but did not write result.json');
  const res = JSON.parse(fs.readFileSync(outPath, 'utf8'));
  if (res.batchId !== batch.batchId || res.kernelMd5 !== batch.kernel.md5 ||
      res.genomeMd5 !== batch.genome.md5 || res.harnessMd5 !== batch.harness.md5 ||
      !Array.isArray(res.results)) {
    refuse('result.json failed contract verification');
  }
}

main().catch(err => { console.error(err && err.stack ? err.stack : String(err)); process.exit(1); });
