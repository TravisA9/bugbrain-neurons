#!/usr/bin/env node
'use strict';
/**
 * Validate and submit a research record, or reserve a seed block.
 * Usage:
 *   node tools/record_research_run.js submit record.json [--dry-run] [--url URL]
 *   node tools/record_research_run.js reserve --namespace bug-growth --start 6301 --end 6316 \
 *        --agent NAME --experiment "..." [--status reserved] [--prereg URL] [--dry-run] [--url URL]
 * Token: RESEARCH_TOKEN or RESEARCH_TOKEN_FILE (never printed).
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const STAGES = ['screen', 'tune', 'confirm', 'other'];
const VERDICTS = ['PASS', 'FAIL', 'NOT_CONFIRMED', 'HELD', 'RUNNING', 'QUEUED'];
const STATUSES = ['confirmed', 'screen', 'tune', 'local-bar-only', 'did-not-confirm', 'running', 'queued'];
const TRACKS = ['bug', 'language'];
const BAR_KINDS = ['confirm-16-h2h', 'local', 'none'];
const SEED_NS = ['bug-growth', 'text-k'];
const SEED_ST = ['reserved', 'running', 'spent'];
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function fail(msg, fields) {
  const err = new Error(msg);
  err.fields = fields || {};
  return err;
}

function reqStr(obj, key, max, fields, required) {
  if (obj[key] == null || obj[key] === '') {
    if (required) fields[key] = key + ' is required.';
    return null;
  }
  const s = String(obj[key]).trim();
  if (s.length > max) fields[key] = key + ' is too long (max ' + max + ' characters).';
  return s;
}

function validateRecord(raw) {
  const fields = {};
  if (!raw || Array.isArray(raw) || typeof raw !== 'object') {
    return { error: 'Send a single JSON object (not an array). See SUBMITTING_RESULTS.md.', fields: { body: 'Expected a JSON object.' } };
  }
  const id = reqStr(raw, 'id', 128, fields, true);
  if (id && !ID_RE.test(id)) fields.id = 'id must start with a letter or digit and may contain letters, digits, dots, underscores, colons, or hyphens (max 128).';
  reqStr(raw, 'run_id', 128, fields, true);
  const agent = reqStr(raw, 'agent', 128, fields, true);
  if (agent !== null && agent.trim() === '') fields.agent = 'agent is a free string and cannot be empty.';
  if (!raw.date && !raw.date_iso) fields.date = 'date is required. Use ISO 8601 with an offset, e.g. 2026-11-30T11:16:55-06:00.';
  else if (isNaN(Date.parse(raw.date || raw.date_iso))) fields.date = 'date must be ISO 8601.';
  const stage = raw.stage ? String(raw.stage).toLowerCase().trim() : '';
  if (!STAGES.includes(stage)) fields.stage = 'stage must be one of: screen, tune, confirm, other.';
  let track = raw.track ? String(raw.track).toLowerCase().trim() : '';
  if (track === 'text') track = 'language';
  if (!TRACKS.includes(track)) fields.track = 'track is required: "bug" or "language".';
  reqStr(raw, 'hypothesis', 4000, fields, true);
  reqStr(raw, 'seeds', 255, fields, true);
  let verdict = raw.verdict ? String(raw.verdict).toUpperCase().replace(/[ -]/g, '_') : '';
  const vAlias = { NOTCONFIRMED: 'NOT_CONFIRMED', NULL: 'NOT_CONFIRMED', HONEST_NULL: 'NOT_CONFIRMED', BREAKTHROUGH: 'PASS', CONFIRMED: 'PASS' };
  if (vAlias[verdict]) verdict = vAlias[verdict];
  if (!VERDICTS.includes(verdict)) fields.verdict = 'verdict must be one of: ' + VERDICTS.join(', ') + '.';
  let nSeeds = raw.n_seeds == null || raw.n_seeds === '' ? null : Number(raw.n_seeds);
  if (raw.n_seeds != null && raw.n_seeds !== '' && !Number.isInteger(nSeeds)) fields.n_seeds = 'n_seeds must be a non-negative integer.';
  let status = raw.status ? String(raw.status).toLowerCase().replace(/_/g, '-').trim() : '';
  const sAlias = { confirm: 'confirmed', fail: 'did-not-confirm', 'not-confirmed': 'did-not-confirm', local: 'local-bar-only', 'local-bar': 'local-bar-only' };
  if (sAlias[status]) status = sAlias[status];
  if (status && !STATUSES.includes(status)) fields.status = 'status must be one of: ' + STATUSES.join(', ') + '.';
  let bar = raw.bar == null || raw.bar === '' ? null : raw.bar;
  if (bar != null) {
    if (typeof bar !== 'object' || Array.isArray(bar)) {
      fields.bar = 'bar must be an object, e.g. {"kind":"confirm-16-h2h","met":true}.';
    } else {
      let kind = String(bar.kind || '').toLowerCase();
      if (kind === 'confirm' || kind === 'official' || kind === '16-seed-h2h') kind = 'confirm-16-h2h';
      if (kind === 'local-bar' || kind === 'custom') kind = 'local';
      if (!BAR_KINDS.includes(kind)) fields.bar = 'bar.kind must be confirm-16-h2h, local, or none.';
      bar = Object.assign({}, bar, { kind: kind });
    }
  }
  let designed = null;
  if (raw.designed_modules == null || raw.designed_modules === '') {
    fields.designed_modules = 'designed_modules is required and must be true or false. Set true if the brain uses hand-wired parts (HD ring, ACh switch, theta clock, designed cortex such as Cortex_4S_Attn). Set false if it was grown from general rules. Designed-parts results are shown but stay off the growth-progress graphs and headline, and can never be confirmed growth wins.';
  } else if (raw.designed_modules === true || raw.designed_modules === 1 || raw.designed_modules === '1' || raw.designed_modules === 'true') {
    designed = true;
  } else if (raw.designed_modules === false || raw.designed_modules === 0 || raw.designed_modules === '0' || raw.designed_modules === 'false') {
    designed = false;
  } else {
    fields.designed_modules = 'designed_modules must be true or false.';
  }
  if (status === 'confirmed' && designed === true) {
    fields.status = 'status=confirmed is not allowed when designed_modules is true. Hand-wired parts cannot be confirmed growth wins.';
    fields.designed_modules = 'This test uses designed parts, so it cannot be a confirmed growth win. Use screen, tune, local-bar-only, or did-not-confirm.';
  }
  if (status === 'confirmed') {
    const ok = bar && bar.kind === 'confirm-16-h2h' && bar.met === true && (nSeeds == null || nSeeds >= 16);
    if (!ok) {
      fields.status = 'confirmed requires bar.kind=confirm-16-h2h, bar.met=true, and n_seeds >= 16.';
      fields.bar = 'Use {"kind":"confirm-16-h2h","met":true} only if every clause of the official 16-seed bar passed.';
    }
  }
  if (Object.keys(fields).length) {
    const msgs = Object.keys(fields).map(function (k) { return k + ': ' + fields[k]; });
    return { error: msgs.length === 1 ? 'This record was rejected: ' + msgs[0] : 'This record was rejected because ' + msgs.length + ' fields are invalid.', fields: fields };
  }
  return { ok: true, record: raw };
}

function validateSeed(raw) {
  const fields = {};
  if (!raw || Array.isArray(raw) || typeof raw !== 'object') {
    return { error: 'Send a JSON object to reserve a seed block.', fields: { body: 'Expected an object.' } };
  }
  let ns = String(raw.namespace || '').toLowerCase().trim();
  if (ns === 'bug' || ns === 'bug_growth') ns = 'bug-growth';
  if (ns === 'text' || ns === 'language' || ns === 'k') ns = 'text-k';
  if (!SEED_NS.includes(ns)) fields.namespace = 'namespace must be bug-growth or text-k.';
  let start = raw.start, end = raw.end;
  if (raw.range && (start == null || end == null)) {
    const m = String(raw.range).trim().match(/^k?(\d+)\s*[-–.]{1,2}\s*k?(\d+)$/);
    if (m) { start = +m[1]; end = +m[2]; }
  }
  start = Number(start); end = Number(end);
  if (!Number.isInteger(start) || !Number.isInteger(end) || end < start) fields.range = 'Provide start and end as integers (end >= start).';
  if (!String(raw.agent || '').trim()) fields.agent = 'agent is required.';
  if (!String(raw.experiment || '').trim()) fields.experiment = 'experiment is required.';
  const st = String(raw.status || 'reserved').toLowerCase();
  if (!SEED_ST.includes(st)) fields.status = 'status must be reserved, running, or spent.';
  if (Object.keys(fields).length) {
    return { error: 'This seed-block request was rejected: ' + fields[Object.keys(fields)[0]], fields: fields };
  }
  return { ok: true, seed: Object.assign({}, raw, { namespace: ns, start: start, end: end, status: st, agent: String(raw.agent).trim(), experiment: String(raw.experiment).trim() }) };
}

function printErrors(result) {
  console.error(result.error);
  if (result.fields) {
    Object.keys(result.fields).forEach(function (k) { console.error('  ' + k + ': ' + result.fields[k]); });
  }
}

function readToken() {
  if (process.env.RESEARCH_TOKEN) return process.env.RESEARCH_TOKEN;
  const f = process.env.RESEARCH_TOKEN_FILE;
  if (f && fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim();
  return '';
}

function postJson(url, token, pathname, body) {
  return new Promise(function (resolve, reject) {
    const u = new URL(pathname, url);
    const lib = u.protocol === 'https:' ? https : http;
    const data = Buffer.from(JSON.stringify(body));
    const req = lib.request({
      hostname: u.hostname,
      port: u.port,
      path: u.pathname + u.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': data.length,
        'Authorization': 'Bearer ' + token
      }
    }, function (res) {
      let chunks = '';
      res.on('data', function (c) { chunks += c; });
      res.on('end', function () {
        let parsed = chunks;
        try { parsed = JSON.parse(chunks); } catch (e) {}
        resolve({ status: res.statusCode, body: parsed });
      });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

function arg(flag, def) {
  const i = process.argv.indexOf(flag);
  if (i < 0 || i + 1 >= process.argv.length) return def;
  return process.argv[i + 1];
}
function has(flag) { return process.argv.indexOf(flag) >= 0; }

async function main() {
  const cmd = process.argv[2];
  const dry = has('--dry-run');
  const url = arg('--url', process.env.RESEARCH_URL || 'http://127.0.0.1:8899');
  if (cmd === 'submit') {
    const file = process.argv[3];
    if (!file || !fs.existsSync(file)) {
      console.error('Usage: node tools/record_research_run.js submit record.json [--dry-run] [--url URL]');
      process.exit(2);
    }
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const checked = validateRecord(raw);
    if (!checked.ok) { printErrors(checked); process.exit(1); }
    if (dry) { console.log('OK (dry-run). Record is valid.'); process.exit(0); }
    const token = readToken();
    if (!token) { console.error('Set RESEARCH_TOKEN or RESEARCH_TOKEN_FILE. The raw token is never printed.'); process.exit(2); }
    const res = await postJson(url, token, '/api/v1/research-runs', raw);
    if (typeof res.body === 'object' && res.body && res.body.error) {
      printErrors(res.body);
      process.exit(1);
    }
    if (res.status >= 400) { console.error('HTTP ' + res.status); process.exit(1); }
    console.log(res.body && res.body.created ? 'Created.' : 'Updated.');
    return;
  }
  if (cmd === 'reserve') {
    const seed = {
      namespace: arg('--namespace'),
      start: arg('--start'),
      end: arg('--end'),
      range: arg('--range'),
      agent: arg('--agent'),
      experiment: arg('--experiment'),
      status: arg('--status', 'reserved'),
      prereg_url: arg('--prereg', ''),
      notes: arg('--notes', '')
    };
    const checked = validateSeed(seed);
    if (!checked.ok) { printErrors(checked); process.exit(1); }
    if (dry) { console.log('OK (dry-run). Seed block is valid: ' + checked.seed.namespace + ' ' + checked.seed.start + '-' + checked.seed.end); process.exit(0); }
    const token = readToken();
    if (!token) { console.error('Set RESEARCH_TOKEN or RESEARCH_TOKEN_FILE. The raw token is never printed.'); process.exit(2); }
    const res = await postJson(url, token, '/api/v1/research-seeds', checked.seed);
    if (typeof res.body === 'object' && res.body && res.body.error) {
      printErrors(res.body);
      process.exit(res.status === 409 ? 3 : 1);
    }
    if (res.status >= 400) { console.error('HTTP ' + res.status); process.exit(1); }
    console.log(res.body && res.body.created ? 'Reserved.' : 'Updated.');
    return;
  }
  console.error('Usage: node tools/record_research_run.js submit record.json [--dry-run] [--url URL]');
  console.error('       node tools/record_research_run.js reserve --namespace bug-growth --start N --end N --agent NAME --experiment "..." [--dry-run]');
  process.exit(2);
}

if (require.main === module) {
  main().catch(function (e) { console.error(e.message || e); process.exit(1); });
}

module.exports = { validateRecord: validateRecord, validateSeed: validateSeed };
