/* Compute Lab research page. Renders /research.json: timeline, charts, ledger. */
(function () {
  'use strict';

  var tip = document.getElementById('research-tip');
  var params = new URLSearchParams(window.location.search || '');
  var activeTab = params.get('tab') || 'latest';
  var activeTrack = params.get('track') || 'all';
  var activeRun = params.get('run') || '';
  var payload = null;
  var patternSeq = 0;

  /* Bright Antigravity dashboard palette. Neutrals stay reserved for baselines and controls. */
  var PALETTE = [
    '#38bdf8',
    '#34d399',
    '#f59e0b',
    '#c084fc',
    '#f87171',
    '#fb7185',
    '#818cf8',
    '#2dd4bf',
    '#fb923c',
    '#e879f9'
  ];
  var REF_BASE = '#64748b';
  var REF_CONTROL = '#94a3b8';
  var COLOR = {
    text: '#e6edf7',
    muted: '#8ea0bc',
    grid: '#25324a',
    zero: 'rgba(230,237,247,0.55)',
    panel: '#121826',
    pos: '#34d399',
    accent: '#38bdf8'
  };
  var AGENT_COLOR = {
    grokbot: '#38bdf8',
    antigravity: '#f59e0b'
  };
  var NAME_COLOR = {
    'hybrid4': '#34d399',
    'hybrid3': '#c084fc',
    'hybrid1': '#fb7185',
    'arena h2h 2': '#38bdf8',
    'color 0': '#38bdf8',
    'color 1': '#34d399',
    'hd place map': '#38bdf8',
    'attract inverse': '#f59e0b',
    'attract': '#f59e0b',
    'ws-9': '#34d399',
    't-6': '#38bdf8',
    't6 multibite': '#38bdf8',
    'base': '#64748b',
    'base + ach': '#64748b',
    'cortex 4s attn': '#34d399',
    'cortex 4s base': '#c084fc',
    'genome grown 4s': '#f59e0b'
  };
  var TAKEAWAYS = {
    'r53-scores': 'The place map is slightly ahead of its base on garden, but several pairings miss the official 12/16 bar.',
    'r53-late-stuck': 'Late-life scores stay close; the place map’s clearest effect is lower wall-stuck on garden.',
    'r52-scores': 'The ACh switch lifted late scores and beat an inverted control, under a local bar — not an official confirm.',
    'r51-scores': 'Sleep replay beat wake and shuffled replay on T-6, under a local bar, and is not an official confirm.',
    'r50-curves': 'A 20-round life shows a late surge on the hard predator and stuck-creep in the designed 4-stage cortex.',
    'r49-attention': 'Threat-preserving attention cured the poison-blindness of earlier WTA, under a local bar.',
    'r48-resonance': 'Theta binding cut late wall-stuck in a 4-seed screen; the 16-seed confirm is still running.',
    'foraging-trajectory': 'Successive grown bodies climb foraging score and cut wall-stuck, from a bare net to WallScaff and T-6.',
    'predator-trajectory': 'Hard-predator scores rise from a frozen v3h collapse toward stretched and T-6 bodies.',
    'zerowire-trajectory': 'Bodies that start with no visual birth wires later match or beat prewired scores.',
    'stretch-paired': 'A stretched cortex (layers waking in order) beats the same body with all layers awake at birth.',
    'stretch-cohorts': 'The stretch benefit shows up again across eight independent cohorts.',
    'stretch-ablations': 'Ablations show what the stretched cortex needs, and mark a wall-stuck record.',
    'alien-body': 'On a flipped-eyes or swapped-wheels body, the grown WS-9 brain still works; prewired bodies fail.',
    'reversal-scatter': 'Grown glia bodies stay good on a stable world and still reverse when colors flip.',
    'crosstask': 'The same ideas transfer to shoot, lesions, sequences, bandit, and text, at different strengths.',
    'auto-scores-by-world': 'Grown-from-rules tests only. Hybrid 4 leads the lab gardens on its local bar; none of these is an official confirm.'
  };

  function $(id) { return document.getElementById(id); }

  function text(s) {
    return String(s == null ? '' : s);
  }

  function escapeHtml(s) {
    return text(s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Chicago',
        month: 'short', day: 'numeric', year: 'numeric',
        hour: 'numeric', minute: '2-digit'
      }).format(d) + ' CT';
    } catch (e) {
      return iso;
    }
  }

  function fmtNum(v) {
    if (typeof v !== 'number' || !isFinite(v)) return text(v);
    var a = Math.abs(v);
    var n = a >= 100 ? Math.round(v) : (a >= 10 ? Math.round(v * 10) / 10 : Math.round(v * 100) / 100);
    return String(n);
  }

  function fmtSigned(v) {
    var s = fmtNum(v);
    if (typeof v === 'number' && v > 0 && s.charAt(0) !== '+') s = '+' + s;
    return s;
  }

  function statusInfo(status, confirmed) {
    var s = confirmed ? 'confirmed' : (status || '');
    if (s === 'confirmed') return { key: 'confirmed', label: 'Confirmed' };
    if (s === 'did-not-confirm') return { key: 'did-not-confirm', label: 'Did not confirm' };
    if (s === 'running') return { key: 'running', label: 'Running' };
    if (s === 'queued') return { key: 'queued', label: 'Queued' };
    if (s === 'local-bar-only') return { key: 'local-bar-only', label: 'Local bar only' };
    if (s === 'tune') return { key: 'tune', label: 'Tune' };
    if (s === 'screen') return { key: 'screen', label: 'Screen' };
    return { key: s || 'screen', label: s || 'Screen' };
  }

  function designedBadge() {
    return '<span class="badge b-designed">uses designed parts</span>';
  }

  function designedTag(record) {
    return record && record.designed_modules ? designedBadge() : '';
  }

  function badge(record) {
    var s = record.status || '';
    var map = {
      'confirmed': { cls: 'b-pass', label: 'Confirmed' },
      'screen': { cls: 'b-screen', label: 'Screen' },
      'tune': { cls: 'b-open', label: 'Tune' },
      'local-bar-only': { cls: 'b-local', label: 'Local bar only' },
      'did-not-confirm': { cls: 'b-fail', label: 'Did not confirm' },
      'running': { cls: 'b-run', label: 'Running' },
      'queued': { cls: 'b-queue', label: 'Queued' }
    };
    if (map[s]) return map[s];
    var v = record.verdict || '';
    var stage = record.stage || '';
    if (v === 'RUNNING') return { cls: 'b-run', label: 'Running' };
    if (v === 'QUEUED') return { cls: 'b-queue', label: 'Queued' };
    if (v === 'FAIL' || v === 'NOT_CONFIRMED') return { cls: 'b-fail', label: 'Did not confirm' };
    if (v === 'PASS' && stage === 'confirm') return { cls: 'b-pass', label: 'Confirmed' };
    return { cls: 'b-open', label: s || v || stage };
  }

  function barLabel(bar, short) {
    if (!bar || !bar.kind || bar.kind === 'none') return '';
    if (bar.kind === 'confirm-16-h2h') {
      var met = bar.met === true ? 'met' : (bar.met === false ? 'not met' : 'unscored');
      return 'official 16-seed head-to-head (' + met + ')';
    }
    var met2 = bar.met === true ? 'met' : (bar.met === false ? 'not met' : 'unscored');
    if (short) return 'local bar (' + met2 + ')';
    return 'local bar (' + met2 + ')' + (bar.detail ? ': ' + bar.detail : '');
  }

  function inTrack(record) {
    if (activeTrack === 'all') return true;
    return (record.track || '') === activeTrack;
  }

  function normalizeName(name) {
    var n = String(name || '').toLowerCase();
    n = n.replace(/\s*[·•].*$/, '');
    n = n.replace(/\s*\([^)]*\)/g, '');
    n = n.replace(/[_-]+/g, ' ');
    n = n.replace(/\s+/g, ' ').trim();
    n = n.replace(/\bg\s*(\d+)\b/, 'g$1');
    n = n.replace(/\brun\s+(\d+)/, 'r$1');
    return n;
  }

  function refKind(name) {
    var n = normalizeName(name);
    if (!n) return 'series';
    if (/(^|\b)(shuf|shuffle|shuffled|mean|inverted|anti phase)(\b|$)/.test(n)) return 'control';
    if (/^base\b|^baseline\b|\bfrozen\b|\bv3h\b|^none\b|^off\b|^wake only$|^awake at birth$|cortex 4s base/.test(n)) return 'baseline';
    return 'series';
  }

  function hashName(name) {
    var s = normalizeName(name);
    var h = 0;
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h;
  }

  var colorMemo = {};
  function seriesColor(name) {
    var kind = refKind(name);
    if (kind === 'baseline') return REF_BASE;
    if (kind === 'control') return REF_CONTROL;
    var key = normalizeName(name);
    if (NAME_COLOR[key]) return NAME_COLOR[key];
    if (colorMemo[key]) return colorMemo[key];
    var idx = hashName(key) % PALETTE.length;
    var used = {};
    Object.keys(colorMemo).forEach(function (k) { used[colorMemo[k]] = true; });
    var tries = 0;
    while (used[PALETTE[idx]] && tries < PALETTE.length) {
      idx = (idx + 1) % PALETTE.length;
      tries++;
    }
    colorMemo[key] = PALETTE[idx];
    return colorMemo[key];
  }

  function agentColor(agent) {
    var k = String(agent || '').toLowerCase().replace(/\s+/g, '');
    if (AGENT_COLOR[k]) return AGENT_COLOR[k];
    return seriesColor(agent || 'agent');
  }

  function agentClass(agent) {
    var k = String(agent || '').replace(/[^A-Za-z0-9_-]/g, '');
    return k ? 'ag-' + k : '';
  }

  function contrastInk(hex) {
    var h = String(hex || '').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length !== 6) return '#0B1219';
    var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    var y = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return y > 0.62 ? '#0B1219' : '#F2F6FA';
  }


  var LABEL_INK = '#f1f5f9';
  var LABEL_PILL = '#0B1219';

  function approxLabelWidth(s, fontSize) {
    return Math.ceil(String(s).length * fontSize * 0.62 + 2);
  }

  function rectsOverlap(a, b, gap) {
    gap = gap == null ? 2 : gap;
    return !(a.x + a.w + gap <= b.x || b.x + b.w + gap <= a.x || a.y + a.h + gap <= b.y || b.y + b.h + gap <= a.y);
  }

  /* High-contrast value label: light text on a solid dark pill, no paint-order stroke. */
  function drawPillLabel(svg, x, y, text, opts) {
    opts = opts || {};
    var size = opts.size || 11;
    var weight = opts.weight || 600;
    var padX = opts.padX != null ? opts.padX : 5;
    var padY = opts.padY != null ? opts.padY : 2.5;
    var ink = opts.ink || LABEL_INK;
    var pill = opts.pill || LABEL_PILL;
    var tw = approxLabelWidth(text, size);
    var w = tw + padX * 2;
    var h = size + padY * 2;
    var left = x - w / 2;
    var top = y - h / 2;
    if (opts.anchor === 'start') left = x;
    if (opts.anchor === 'end') left = x - w;
    if (opts.minX != null && left < opts.minX) left = opts.minX;
    if (opts.maxX != null && left + w > opts.maxX) left = opts.maxX - w;
    if (opts.minY != null && top < opts.minY) top = opts.minY;
    if (opts.maxY != null && top + h > opts.maxY) top = opts.maxY - h;
    var box = { x: left, y: top, w: w, h: h };
    if (opts.occupied) {
      var i;
      for (i = 0; i < opts.occupied.length; i++) {
        if (rectsOverlap(box, opts.occupied[i], 3)) return null;
      }
      opts.occupied.push(box);
    }
    svgEl('rect', {
      x: left,
      y: top,
      width: w,
      height: h,
      rx: Math.min(6, h / 2),
      fill: pill,
      'fill-opacity': opts.opacity != null ? String(opts.opacity) : '0.92',
      'pointer-events': 'none'
    }, svg);
    svgEl('text', {
      x: left + w / 2,
      y: top + h / 2 + size * 0.35,
      fill: ink,
      'font-size': size,
      'font-weight': weight,
      'font-family': 'DM Sans, sans-serif',
      'text-anchor': 'middle',
      'pointer-events': 'none'
    }, svg).textContent = text;
    return box;
  }

  function showTip(ev, html) {
    if (!tip) return;
    tip.innerHTML = html.replace(/\n/g, '<br>');
    tip.hidden = false;
    var pad = 14, w = tip.offsetWidth, h = tip.offsetHeight;
    var x = ev.clientX + pad, y = ev.clientY + pad;
    if (x + w > window.innerWidth - 8) x = ev.clientX - w - pad;
    if (y + h > window.innerHeight - 8) y = ev.clientY - h - pad;
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  }
  function hideTip() { if (tip) tip.hidden = true; }
  window.addEventListener('scroll', hideTip, true);

  function bindTip(node, html) {
    node.addEventListener('mousemove', function (e) { showTip(e, html); });
    node.addEventListener('mouseleave', hideTip);
  }

  function svgEl(tag, attrs, parent) {
    var n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(n);
    return n;
  }

  function hatchId(svg, color) {
    patternSeq += 1;
    var id = 'hatch-' + patternSeq;
    var defs = svg.querySelector('defs');
    if (!defs) defs = svgEl('defs', {}, svg);
    var pat = svgEl('pattern', {
      id: id, width: 10, height: 10, patternUnits: 'userSpaceOnUse',
      patternTransform: 'rotate(45)'
    }, defs);
    svgEl('rect', { width: 10, height: 10, fill: color, 'fill-opacity': '1' }, pat);
    svgEl('line', { x1: 0, y1: 0, x2: 0, y2: 10, stroke: '#0b0f17', 'stroke-width': 1.3, 'stroke-opacity': '0.28' }, pat);
    return 'url(#' + id + ')';
  }

  function paintForStatus(svg, color, status, confirmed) {
    var info = statusInfo(status, confirmed);
    var key = info.key;
    if (key === 'confirmed') {
      return { fill: color, stroke: color, strokeWidth: 0.6, dash: 'none', hatch: false, ink: contrastInk(color) };
    }
    if (key === 'did-not-confirm') {
      return { fill: color, stroke: '#e6edf7', strokeWidth: 1.6, dash: 'none', hatch: false, faded: true, ink: contrastInk(color) };
    }
    if (key === 'running') {
      return { fill: color, stroke: '#fbbf24', strokeWidth: 2.4, dash: '5 4', hatch: false, running: true, ink: contrastInk(color) };
    }
    /* Screen, tune, or local bar: solid color first, sparse hatch only as a secondary cue. */
    return { fill: hatchId(svg, color), stroke: color, strokeWidth: 0.8, dash: 'none', hatch: true, ink: contrastInk(color) };
  }

  function tipFrom(item, yLabel) {
    var lines = [];
    var name = item.name || item.label || '';
    if (name) lines.push('<b>' + escapeHtml(name) + '</b>');
    if (item.score != null && item.baseline_score != null) {
      lines.push('Gain: ' + escapeHtml(fmtSigned(Number(item.delta != null ? item.delta : item.value))));
      lines.push('Score: ' + escapeHtml(fmtNum(Number(item.score))) + ' vs ' + escapeHtml((item.baseline_label || 'baseline') + ' ' + fmtNum(Number(item.baseline_score))));
    } else if (item.value != null && item.value !== '') {
      lines.push('Value: ' + escapeHtml((item.delta != null ? fmtSigned(Number(item.value)) : fmtNum(item.value))) + (yLabel ? ' · ' + escapeHtml(yLabel) : ''));
    } else if (item.x != null && item.y != null) {
      lines.push('Value: ' + escapeHtml(fmtNum(item.x)) + ', ' + escapeHtml(fmtNum(item.y)));
    }
    if (item.life) lines.push('Life: ' + escapeHtml(item.life));
    else if (item.n_rounds) lines.push('Life: ' + escapeHtml(String(item.n_rounds) + '-round lives'));
    var st = statusInfo(item.status, item.confirmed);
    if (st.label) lines.push('Status: ' + escapeHtml(st.label));
    if (item.seeds) lines.push('Seeds: ' + escapeHtml(item.seeds) + (item.n_seeds ? ' (n=' + item.n_seeds + ')' : ''));
    if (item.paired_wins) lines.push('Paired wins: ' + escapeHtml(item.paired_wins));
    if (item.agent) lines.push('Agent: ' + escapeHtml(item.agent));
    var extra = text(item.tooltip || '');
    if (extra) {
      extra.split('\n').forEach(function (line) {
        var t = line.trim();
        if (!t) return;
        var low = t.toLowerCase();
        if (name && low === String(name).toLowerCase()) return;
        if (/^value:|^status:|^seeds:|^paired wins:|^agent:/.test(low)) return;
        lines.push(escapeHtml(t));
      });
    }
    return lines.join('\n');
  }

  function takeawayOf(ch) {
    if (ch.takeaway) return ch.takeaway;
    if (ch.id && TAKEAWAYS[ch.id]) return TAKEAWAYS[ch.id];
    var m = text(ch.meaning || '').trim();
    if (!m) return '';
    var cut = m.split(/(?<=\.)\s+/)[0] || m;
    if (cut.length > 180) cut = cut.slice(0, 177) + '…';
    return cut;
  }

  function metricLine(record) {
    var parts = [];
    var m = record.metrics || {};
    Object.keys(m).forEach(function (k) {
      if (m[k] == null || m[k] === '') return;
      parts.push(k.replace(/_/g, ' ') + ' ' + m[k]);
    });
    if (!parts.length && record.worlds_metrics) {
      record.worlds_metrics.forEach(function (w) {
        if (w.score != null) parts.push((w.world || '') + ' ' + w.score);
      });
    }
    return parts.join(' · ');
  }

  function renderBanner(data) {
    var el = $('research-banner');
    if (!el) return;
    if (!data.banner) { el.hidden = true; return; }
    var running = data.banner.kind === 'running';
    el.hidden = false;
    el.innerHTML = (running ? '<span class="pulse"></span><b>In progress:</b> ' : '<b>Latest highlight:</b> ')
      + escapeHtml(data.banner.text)
      + (data.banner.agent ? ' <span style="color:var(--muted)">· ' + escapeHtml(data.banner.agent) + '</span>' : '');
  }

  function sparkSvg(values, color) {
    var vals = (values || []).map(Number).filter(function (v) { return isFinite(v); });
    if (vals.length < 2) return '';
    var w = 120, h = 28, min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    if (min === max) return '';
    var pts = vals.map(function (v, i) {
      var x = vals.length === 1 ? w / 2 : i * (w - 2) / (vals.length - 1);
      var y = 2 + (h - 4) * (1 - (v - min) / (max - min));
      return x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');
    return '<svg class="kpi-spark" viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" aria-hidden="true">'
      + '<polyline points="' + pts + '" fill="none" stroke="' + color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></polyline>'
      + '<circle cx="' + pts.split(' ').pop().split(',')[0] + '" cy="' + pts.split(' ').pop().split(',')[1] + '" r="2.4" fill="' + color + '"></circle>'
      + '</svg>';
  }

  function renderKpis(data) {
    var box = $('research-kpis');
    if (!box) return;
    box.innerHTML = (data.kpis || []).map(function (k, i) {
      var extra = (k.tone === 'designed') ? ' kpi-designed' : (i === 0 ? ' kpi-hero' : '');
      var col = k.tone === 'designed' ? '#f59e0b' : (i === 0 ? '#34d399' : (i === 1 ? '#38bdf8' : (i === 2 ? '#f87171' : '#c084fc')));
      return '<div class="kpi' + extra + '"><div class="kpi-lbl">' + escapeHtml(k.label) + '</div>'
        + '<div class="kpi-top"><div class="kpi-val" style="color:' + col + '">' + escapeHtml(k.value) + '</div>'
        + sparkSvg(k.spark, col) + '</div>'
        + '<div class="kpi-note">' + escapeHtml(k.note || '') + '</div></div>';
    }).join('');
  }

  function firstSentence(s) {
    var t = text(s).trim();
    if (!t) return '';
    var m = t.match(/^[^.!?]+[.!?]/);
    return m ? m[0] : t;
  }

  function clip(s, n) {
    var t = text(s).trim();
    if (t.length <= n) return t;
    return t.slice(0, n - 1).replace(/[,;:\s]+$/, '') + '…';
  }

  function renderTimeline(records) {
    var ol = $('research-timeline');
    if (!ol) return;
    var items = records.filter(function (r) { return inTrack(r) && r.status !== 'queued'; });
    if (!items.length) {
      ol.innerHTML = '<li><div></div><div class="quiet">No results yet.</div></li>';
      return;
    }
    ol.innerHTML = items.map(function (r) {
      var b = badge(r);
      var ac = agentColor(r.agent);
      var exp = seriesColor(r.run_id || r.id);
      return '<li class="' + escapeHtml(agentClass(r.agent)) + ' is-clickable" data-run="' + escapeHtml(r.id) + '" title="Open this run">'
        + '<div class="tl-when">' + escapeHtml(fmtDate(r.date)) + '</div><div>'
        + '<div class="tl-chips">'
        + '<span class="badge ' + b.cls + '">' + escapeHtml(b.label) + '</span>'
        + designedTag(r)
        + '<span class="agent-chip" style="color:' + ac + ';border-color:' + ac + ';background:' + ac + '22">'
        + escapeHtml(r.agent || '') + '</span>'
        + '</div>'
        + '<span class="tl-title" style="color:' + exp + '">' + escapeHtml(r.run_id || r.id) + '</span>'
        + '<div class="tl-hyp">' + escapeHtml(r.hypothesis || '') + '</div>'
        + '<div class="tl-meta">seeds ' + escapeHtml(r.seeds || '')
        + (r.n_seeds ? ' (n=' + r.n_seeds + ')' : '')
        + (r.track ? ' · ' + escapeHtml(r.track) : '')
        + (barLabel(r.bar, true) ? ' · ' + escapeHtml(barLabel(r.bar, true)) : '')
        + '</div>'
        + (metricLine(r) ? '<div class="metric-line">' + escapeHtml(clip(metricLine(r), 160)) + '</div>' : '')
        + '<div class="tl-open">Open run →</div>'
        + '</div></li>';
    }).join('');
    Array.prototype.forEach.call(ol.querySelectorAll('li[data-run]'), function (li) {
      li.addEventListener('click', function () { openRun(li.getAttribute('data-run')); });
      li.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openRun(li.getAttribute('data-run')); }
      });
      li.setAttribute('role', 'button');
      li.setAttribute('tabindex', '0');
    });
  }

  function renderSeeds(seeds) {
    var body = $('research-seeds');
    if (!body) return;
    var rows = seeds || [];
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="6" class="quiet">No seed blocks reserved yet.</td></tr>';
      return;
    }
    body.innerHTML = rows.map(function (s) {
      var cls = s.status === 'spent' ? 'b-fail' : (s.status === 'running' ? 'b-run' : 'b-queue');
      var ac = agentColor(s.agent);
      return '<tr><td class="mono">' + escapeHtml(s.namespace) + '</td>'
        + '<td class="mono">' + escapeHtml(s.range || (s.start + '–' + s.end)) + '</td>'
        + '<td><span class="badge ' + cls + '">' + escapeHtml(s.status) + '</span></td>'
        + '<td><span class="agent-chip" style="color:' + ac + ';border-color:' + ac + ';background:' + ac + '22">'
        + escapeHtml(s.agent) + '</span></td>'
        + '<td>' + escapeHtml(s.experiment) + '</td>'
        + '<td>' + escapeHtml(s.notes || '') + (s.prereg_url ? ' <span class="mono">' + escapeHtml(s.prereg_url) + '</span>' : '') + '</td></tr>';
    }).join('');
  }

  function chartsForTab(charts, tab) {
    return (charts || []).filter(function (c) { return (c.tab || 'latest') === tab; });
  }


  function openRun(id) {
    if (!id) return;
    activeRun = id;
    var url = new URL(window.location.href);
    url.searchParams.set('run', id);
    history.pushState({ run: id }, '', url);
    if (payload) {
      renderCharts(payload, activeTab);
      var host = $('research-charts');
      if (host) host.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function closeRun() {
    activeRun = '';
    var url = new URL(window.location.href);
    url.searchParams.delete('run');
    history.pushState({ run: '' }, '', url);
    if (payload) renderCharts(payload, activeTab);
  }

  function bindLedgerClicks(host) {
    Array.prototype.forEach.call(host.querySelectorAll('tr[data-run]'), function (tr) {
      tr.addEventListener('click', function () { openRun(tr.getAttribute('data-run')); });
    });
  }

  function runCharts(record) {
    var charts = [];
    var wm = (record.worlds_metrics || []).filter(function (w) { return w && w.world; });
    var color = seriesColor(record.run_id || record.id);
    var scored = wm.filter(function (w) { return w.score != null; });
    if (scored.length) {
      charts.push({
        id: 'run-scores',
        title: 'Score on each world vs this test’s own baseline',
        takeaway: scored.some(function (w) { return w.baseline_score != null; })
          ? 'Gray bars are this test’s own baseline. Heights are raw scores at this test’s life length, not a comparison to other experiments.'
          : 'Raw scores for this test only. Life length is noted where known.',
        type: 'grouped-bar',
        yLabel: 'Score',
        span: 'full',
        groups: scored.map(function (w) {
          var bars = [];
          if (w.baseline_score != null && w.baseline_score !== '') {
            bars.push({ name: w.baseline_label || 'baseline', value: Number(w.baseline_score), status: 'confirmed', confirmed: true });
          }
          bars.push({
            name: record.run_id || record.id,
            value: Number(w.score),
            status: record.status,
            confirmed: record.status === 'confirmed' && !record.designed_modules,
            seeds: record.seeds,
            n_seeds: record.n_seeds,
            paired_wins: w.paired_wins,
            score: w.score,
            baseline_score: w.baseline_score,
            baseline_label: w.baseline_label,
            life: w.n_rounds ? (w.n_rounds + '-round lives') : (record.n_rounds ? (record.n_rounds + '-round lives') : ''),
            tooltip: w.note || ''
          });
          return { label: w.world.replace(/_/g, ' '), world: w.world, bars: bars };
        })
      });
    }
    var stacked = wm.filter(function (w) { return w.food != null || w.poison != null || w.caught != null; });
    if (stacked.length) {
      charts.push({
        id: 'run-stack',
        title: 'Food, poison, and catches (counts, not the score)',
        takeaway: 'These are event counts. Score subtracts poison and penalizes catches; do not add the stacks to get the score.',
        type: 'stacked-bar',
        yLabel: 'Count',
        span: 'half',
        groups: stacked.map(function (w) {
          var segs = [];
          if (w.food != null) segs.push({ name: 'food', value: Number(w.food) });
          if (w.poison != null) segs.push({ name: 'poison', value: Number(w.poison) });
          if (w.caught != null) segs.push({ name: 'caught', value: Number(w.caught) });
          return { label: w.world.replace(/_/g, ' '), segments: segs };
        })
      });
    }
    var stuck = wm.filter(function (w) { return w.stuck_pct != null; });
    if (stuck.length) {
      charts.push({
        id: 'run-stuck',
        title: 'Wall-stuck percent',
        takeaway: 'Lower is better.',
        type: 'grouped-bar',
        yLabel: 'Wall-stuck %',
        yMin: 0,
        span: 'half',
        groups: stuck.map(function (w) {
          return { label: w.world.replace(/_/g, ' '), bars: [{ name: 'Stuck %', value: Number(w.stuck_pct), status: record.status, confirmed: false, color: color }] };
        })
      });
    }
    var early = wm.filter(function (w) { return w.early != null || w.late != null; });
    if (early.length) {
      charts.push({
        id: 'run-early-late',
        title: 'Early vs late rounds',
        takeaway: 'A learning curve for this test: early-round score versus late-round score on each world.',
        type: 'line',
        yLabel: 'Score',
        span: 'half',
        xLabels: early.map(function (w) { return w.world.replace(/_/g, ' '); }),
        series: [
          { name: 'Early rounds', values: early.map(function (w) { return w.early != null ? Number(w.early) : null; }), color: '#38bdf8', status: record.status },
          { name: 'Late rounds', values: early.map(function (w) { return w.late != null ? Number(w.late) : null; }), color: '#34d399', status: record.status }
        ]
      });
    }
    var wins = wm.filter(function (w) { return w.paired_wins || w.wins; });
    if (wins.length) {
      charts.push({
        id: 'run-wins',
        title: 'Paired seed wins',
        takeaway: 'Each filled dot is a seed win in the reported paired comparison. The official confirm bar is 12/16 on the written contrasts.',
        type: 'wins-strip',
        span: 'half',
        rows: wins.map(function (w) {
          return { name: w.world.replace(/_/g, ' '), wins: w.paired_wins || w.wins, color: color };
        })
      });
    }
    return charts;
  }

  function renderRunDetail(host, data, id) {
    var rec = null;
    (data.records || []).forEach(function (r) { if (r.id === id) rec = r; });
    host.innerHTML = '';
    host.classList.add('is-run');
    if (!rec) {
      host.innerHTML = '<div class="chart-card"><p>That run was not found.</p><p><button type="button" class="btn" id="run-back">Back to overview</button></p></div>';
      var b = document.getElementById('run-back');
      if (b) b.addEventListener('click', closeRun);
      return;
    }
    var badgeInfo = badge(rec);
    var ac = agentColor(rec.agent);
    var exp = seriesColor(rec.run_id || rec.id);
    var life = rec.n_rounds ? (rec.n_rounds + '-round lives') : '';
    if (!life && rec.worlds_metrics) {
      (rec.worlds_metrics || []).forEach(function (w) {
        if (!life && w && w.n_rounds) life = w.n_rounds + '-round lives';
      });
    }

    var head = document.createElement('div');
    head.className = 'chart-card run-head is-full';
    head.innerHTML = '<button type="button" class="btn" id="run-back">← Back to overview</button>'
      + '<div class="tl-chips" style="margin-top:12px">'
      + '<span class="badge ' + badgeInfo.cls + '">' + escapeHtml(badgeInfo.label) + '</span>'
      + designedTag(rec)
      + '<span class="agent-chip" style="color:' + ac + ';border-color:' + ac + ';background:' + ac + '22">' + escapeHtml(rec.agent || '') + '</span>'
      + (rec.track ? '<span class="badge b-queue">' + escapeHtml(rec.track) + '</span>' : '')
      + '</div>'
      + '<h2 style="color:' + exp + '">' + escapeHtml(rec.run_id || rec.id) + '</h2>'
      + '<p class="chart-takeaway">' + escapeHtml(rec.hypothesis || rec.summary || '') + '</p>'
      + '<div class="run-meta">'
      + '<div><span class="kpi-lbl">Date</span><div>' + escapeHtml(fmtDate(rec.date)) + '</div></div>'
      + '<div><span class="kpi-lbl">Seeds</span><div class="mono">' + escapeHtml(rec.seeds || '—') + (rec.n_seeds ? ' (n=' + rec.n_seeds + ')' : '') + '</div></div>'
      + '<div><span class="kpi-lbl">Bar</span><div>' + escapeHtml(barLabel(rec.bar, true) || '—') + '</div></div>'
      + '<div><span class="kpi-lbl">Life</span><div>' + escapeHtml(life || 'See tooltips') + '</div></div>'
      + '<div><span class="kpi-lbl">Verdict</span><div>' + escapeHtml(rec.verdict || rec.status || '—') + '</div></div>'
      + '</div>'
      + (rec.summary && rec.summary !== rec.hypothesis ? '<p class="meaning">' + escapeHtml(rec.summary) + '</p>' : '');
    host.appendChild(head);
    var back = document.getElementById('run-back');
    if (back) back.addEventListener('click', closeRun);
    if (rec.designed_modules) {
      var note = document.createElement('p');
      note.className = 'chart-designed-note';
      note.innerHTML = designedBadge() + ' This run uses designed parts. It is shown for the record, is not growth progress, and cannot be a confirmed growth win.';
      head.appendChild(note);
    }
    var charts = runCharts(rec);
    if (!charts.length) {
      var empty = document.createElement('div');
      empty.className = 'chart-card is-full';
      empty.innerHTML = '<p class="meaning">No per-world metrics were filed with this run. The summary and seed block above are the record.</p>';
      host.appendChild(empty);
      return;
    }
    charts.forEach(function (ch) {
      var card = document.createElement('div');
      card.className = 'chart-card' + (ch.span === 'half' ? ' is-half' : ' is-full');
      var h2 = document.createElement('h2');
      h2.textContent = ch.title;
      card.appendChild(h2);
      var take = document.createElement('p');
      take.className = 'chart-takeaway';
      take.textContent = ch.takeaway || '';
      if (!take.textContent) take.hidden = true;
      card.appendChild(take);
      var tools = document.createElement('div');
      tools.className = 'chart-tools';
      var slot = document.createElement('div');
      slot.className = 'chart-slot';
      var key = document.createElement('div');
      key.className = 'chart-key';
      card.appendChild(tools);
      card.appendChild(slot);
      card.appendChild(key);
      host.appendChild(card);
      drawChart(ch, slot, tools, key, take, null, h2, null);
    });
  }

  function renderCharts(data, tab) {
    var host = $('research-charts');
    if (!host) return;
    if (activeRun) {
      host.classList.add('is-run');
      renderRunDetail(host, data, activeRun);
      return;
    }
    host.classList.remove('is-run');
    if (tab === 'ledger') {
      host.innerHTML = ledgerHtml(data.records || []);
      bindLedgerClicks(host);
      return;
    }
    var charts = chartsForTab(data.charts, tab).filter(function (c) {
      if (activeTrack === 'all' || !c.track) return true;
      return c.track === activeTrack;
    });
    if (!charts.length) {
      host.innerHTML = '<div class="chart-card"><p class="meaning">No charts in this tab yet. New results with per-world scores appear under “Scores by world.”</p></div>';
      return;
    }
    host.innerHTML = '';
    charts.forEach(function (ch) {
      var card = document.createElement('div');
      card.className = 'chart-card' + (ch.designed_modules ? ' is-designed' : '') + (ch.span === 'half' ? ' is-half' : ' is-full');
      card.id = 'chart-card-' + ch.id;
      var h2 = document.createElement('h2');
      h2.textContent = ch.title || ch.id;
      card.appendChild(h2);
      if (ch.designed_modules) {
        var tag = document.createElement('p');
        tag.className = 'chart-designed-note';
        tag.innerHTML = designedBadge() + ' This chart is shown for the record. It is not growth progress and does not count as a confirmed growth win.';
        card.appendChild(tag);
      }
      var take = document.createElement('p');
      take.className = 'chart-takeaway';
      take.textContent = takeawayOf(ch);
      if (!take.textContent) take.hidden = true;
      card.appendChild(take);
      var details = document.createElement('details');
      details.className = 'chart-details';
      var sum = document.createElement('summary');
      sum.textContent = 'Details';
      details.appendChild(sum);
      var meaning = document.createElement('p');
      meaning.className = 'meaning';
      var full = ch.meaning || '';
      meaning.textContent = (full && full !== take.textContent) ? full : '';
      details.appendChild(meaning);
      details.hidden = !meaning.textContent;
      card.appendChild(details);
      var tools = document.createElement('div');
      tools.className = 'chart-tools';
      var slot = document.createElement('div');
      slot.className = 'chart-slot';
      slot.id = 'slot-' + ch.id;
      var key = document.createElement('div');
      key.className = 'chart-key';
      card.appendChild(tools);
      card.appendChild(slot);
      card.appendChild(key);
      host.appendChild(card);
      drawChart(ch, slot, tools, key, take, meaning, h2, details);
    });
  }

  function ledgerHtml(records) {
    var rows = records.filter(inTrack).map(function (r) {
      var b = badge(r);
      var ac = agentColor(r.agent);
      var exp = seriesColor(r.run_id || r.id);
      var wm = (r.worlds_metrics || []).filter(function (w) { return w.score != null; }).slice(0, 4).map(function (w) {
        return (w.world || '') + ' ' + w.score + (w.paired_wins ? ' (' + w.paired_wins + ')' : '');
      }).join(' · ');
      return '<tr class="is-clickable" data-run="' + escapeHtml(r.id) + '"><td><span class="badge ' + b.cls + '">' + escapeHtml(b.label) + '</span> ' + designedTag(r) + '</td>'
        + '<td><b style="color:' + exp + '">' + escapeHtml(r.run_id || r.id) + '</b><div class="tl-meta">' + escapeHtml(r.id) + ' · Open run →</div></td>'
        + '<td><span class="agent-chip" style="color:' + ac + ';border-color:' + ac + ';background:' + ac + '22">'
        + escapeHtml(r.agent) + '</span></td>'
        + '<td>' + escapeHtml(r.track || '') + '</td>'
        + '<td>' + escapeHtml(fmtDate(r.date)) + '</td>'
        + '<td>' + escapeHtml(r.stage) + '</td>'
        + '<td>' + escapeHtml(r.seeds) + (r.n_seeds ? ' (n=' + r.n_seeds + ')' : '') + '</td>'
        + '<td>' + escapeHtml(barLabel(r.bar, true) || '—') + '</td>'
        + '<td>' + escapeHtml(r.hypothesis || '') + '</td>'
        + '<td class="metric-line">' + escapeHtml(clip(metricLine(r), 80)) + (wm ? '<div class="tl-meta">' + escapeHtml(wm) + '</div>' : '') + '</td></tr>';
    }).join('');
    return '<div class="chart-card"><h2>All records</h2>'
      + '<p class="chart-takeaway">Every submitted test, including fails, queued work, running confirms, and tests that use designed parts.</p>'
      + '<div class="ledger-wrap"><table><thead><tr>'
      + '<th>Status</th><th>Run</th><th>Agent</th><th>Track</th><th>Date</th><th>Stage</th><th>Seeds</th><th>Bar</th><th>What was tested</th><th>Metrics</th>'
      + '</tr></thead><tbody>' + rows + '</tbody></table></div></div>';
  }

  function drawChart(ch, slot, tools, key, takeEl, meaningEl, titleEl, detailsEl) {
    if (ch.views && typeof ch.views === 'object') {
      var keys = Object.keys(ch.views);
      var current = ch.defaultView && ch.views[ch.defaultView] ? ch.defaultView : keys[0];
      function show(viewKey) {
        Array.prototype.forEach.call(tools.querySelectorAll('.pill'), function (p) {
          p.classList.toggle('is-active', p.getAttribute('data-key') === viewKey);
        });
        var view = Object.assign({}, ch, ch.views[viewKey]);
        if (titleEl && (ch.views[viewKey].title || ch.title)) titleEl.textContent = ch.views[viewKey].title || ch.title;
        if (takeEl) {
          var t = takeawayOf(view);
          takeEl.textContent = t;
          takeEl.hidden = !t;
        }
        if (meaningEl) {
          var full = view.meaning || ch.meaning || '';
          meaningEl.textContent = (full && full !== (takeEl && takeEl.textContent)) ? full : '';
          if (detailsEl) detailsEl.hidden = !meaningEl.textContent;
          else meaningEl.hidden = !meaningEl.textContent;
        }
        drawSingle(view, slot, key);
      }
      tools.innerHTML = '';
      keys.forEach(function (viewKey) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'pill' + (viewKey === current ? ' is-active' : '');
        b.setAttribute('data-key', viewKey);
        b.textContent = (ch.views[viewKey].label || viewKey).replace(/_/g, ' ');
        b.addEventListener('click', function () { show(viewKey); });
        tools.appendChild(b);
      });
      show(current);
      return;
    }
    drawSingle(ch, slot, key);
  }

  function parseWins(text) {
    var m = String(text || '').match(/(\d+)\s*\/\s*(\d+)/);
    if (!m) return null;
    return { w: +m[1], n: +m[2] };
  }

  function pivotGroupsToLine(ch) {
    var groups = ch.groups || [];
    var names = [];
    groups.forEach(function (g) {
      (g.bars || []).forEach(function (b) {
        if (b.name && names.indexOf(b.name) === -1) names.push(b.name);
      });
    });
    var series = names.map(function (name) {
      var meta = {};
      var values = groups.map(function (g) {
        var found = null;
        (g.bars || []).forEach(function (b) { if (b.name === name) found = b; });
        if (found) {
          meta.status = found.status || meta.status;
          meta.confirmed = found.confirmed || meta.confirmed;
          meta.seeds = found.seeds || meta.seeds;
          meta.paired_wins = found.paired_wins || meta.paired_wins;
        }
        return found && typeof found.value === 'number' ? found.value : null;
      });
      return {
        name: name,
        values: values,
        status: meta.status,
        confirmed: meta.confirmed,
        seeds: meta.seeds,
        paired_wins: meta.paired_wins
      };
    });
    return Object.assign({}, ch, {
      type: 'line',
      series: series,
      xLabels: groups.map(function (g) { return g.label || g.world || ''; })
    });
  }

  function prepareChart(ch) {
    var type = ch.type || 'grouped-bar';
    if ((type === 'line' || ch.renderAs === 'line') && !(ch.series && ch.series.length) && ch.groups) {
      return pivotGroupsToLine(ch);
    }
    return ch;
  }

  function drawSingle(ch, slot, key) {
    slot.innerHTML = '';
    if (key) key.innerHTML = '';
    ch = prepareChart(ch);
    var type = ch.type || 'grouped-bar';
    if (type === 'line') drawLine(ch, slot, key);
    else if (type === 'scatter') drawScatter(ch, slot, key);
    else if (type === 'hbar') drawHBar(ch, slot, key);
    else if (type === 'stacked-bar') drawStackedBar(ch, slot, key);
    else if (type === 'wins-strip') drawWinsStrip(ch, slot, key);
    else drawGroupedBar(ch, slot, key);
  }

  function niceTicks(min, max, n) {
    if (!isFinite(min) || !isFinite(max) || min === max) {
      min = Math.min(0, min || 0);
      max = Math.max(1, max || 1);
    }
    var span = max - min;
    var step = Math.pow(10, Math.floor(Math.log(span / n) / Math.LN10));
    var err = (span / n) / step;
    if (err >= 7.5) step *= 10;
    else if (err >= 3) step *= 5;
    else if (err >= 1.5) step *= 2;
    var start = Math.floor(min / step) * step;
    var ticks = [];
    for (var v = start; v <= max + step * 0.01; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
    return ticks;
  }

  function wrapText(textEl, str, maxChars) {
    var s = String(str);
    if (s.length <= maxChars) { textEl.textContent = s; return; }
    var window = s.slice(0, maxChars + 6);
    var sp = Math.max(window.lastIndexOf(' '), window.lastIndexOf('-'));
    if (sp < 4) sp = s.indexOf(' ', Math.floor(maxChars * 0.45));
    if (sp < 4) { textEl.textContent = s; return; }
    if (s[sp] === '-') sp += 1;
    var a = s.slice(0, sp).trim(), b = s.slice(sp).trim();
    textEl.textContent = '';
    var t1 = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
    t1.setAttribute('x', textEl.getAttribute('x'));
    t1.setAttribute('dy', '0');
    t1.textContent = a;
    var t2 = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
    t2.setAttribute('x', textEl.getAttribute('x'));
    t2.setAttribute('dy', '15');
    t2.textContent = b;
    textEl.appendChild(t1);
    textEl.appendChild(t2);
  }

  function collectNames(groups) {
    var items = [], seen = {};
    (groups || []).forEach(function (g) {
      (g.bars || []).forEach(function (b) {
        if (!b.name || seen[b.name]) return;
        seen[b.name] = true;
        items.push({ name: b.name, label: b.key_label || b.name });
      });
    });
    return items;
  }

  function orderBars(bars) {
    var hasRef = bars.some(function (b) { return refKind(b.name) !== 'series'; });
    var hasSer = bars.some(function (b) { return refKind(b.name) === 'series'; });
    if (!hasRef || !hasSer) return bars.slice();
    var rank = { baseline: 0, control: 1, series: 2 };
    return bars.slice().sort(function (a, b) {
      var ra = rank[refKind(a.name)] || 0, rb = rank[refKind(b.name)] || 0;
      if (ra !== rb) return ra - rb;
      return 0;
    });
  }

  function renderKey(host, names, statuses) {
    if (!host) return;
    host.innerHTML = '';
    if (names && names.length) {
      var row = document.createElement('div');
      row.className = 'chart-key-row';
      var lab = document.createElement('span');
      lab.className = 'chart-key-label';
      lab.textContent = 'Series';
      row.appendChild(lab);
      names.forEach(function (entry) {
        var name = entry && typeof entry === 'object' ? entry.name : entry;
        var label = entry && typeof entry === 'object' ? (entry.label || entry.name) : entry;
        var color = seriesColor(name);
        var item = document.createElement('span');
        item.className = 'lg-item';
        item.innerHTML = '<span class="lg-solid" style="background:' + color + ';border-color:' + color + '"></span>'
          + escapeHtml(label);
        row.appendChild(item);
      });
      host.appendChild(row);
    }
    var stRow = document.createElement('div');
    stRow.className = 'chart-key-row';
    var stLab = document.createElement('span');
    stLab.className = 'chart-key-label';
    stLab.textContent = 'Status';
    stRow.appendChild(stLab);
    stRow.innerHTML += '<span class="lg-item"><span class="lg-solid"></span> Official confirm</span>'
      + '<span class="lg-item"><span class="lg-hatch"></span> Screen, tune, or local bar (light hatch)</span>'
      + '<span class="lg-item"><span class="lg-fail"></span> Did not confirm</span>'
      + '<span class="lg-item"><span class="lg-run"></span> Running</span>';
    host.appendChild(stRow);
  }

  function drawGroupedBar(ch, slot, key) {
    var groups = (ch.groups || []).map(function (g) {
      return { label: g.label, world: g.world, bars: orderBars(g.bars || []) };
    });
    if (!groups.length) {
      slot.textContent = 'No data.';
      return;
    }
    var W = 980, H = 480, ml = 72, mr = 20, mt = 36, mb = 86;
    var svg = svgEl('svg', {
      viewBox: '0 0 ' + W + ' ' + H,
      role: 'img',
      'aria-label': ch.title || 'Bar chart',
      style: 'width:100%;height:auto;display:block;overflow:visible'
    }, slot);
    var all = [];
    groups.forEach(function (g) {
      (g.bars || []).forEach(function (b) { if (typeof b.value === 'number') all.push(b.value); });
    });
    var yMin = ch.yMin != null ? ch.yMin : Math.min(0, Math.min.apply(null, all));
    var yMax = ch.yMax != null ? ch.yMax : Math.max(0, Math.max.apply(null, all));
    if (yMin === yMax) { yMin -= 1; yMax += 1; }
    var pad = (yMax - yMin) * 0.12;
    yMin -= (yMin < 0 ? pad : 0);
    yMax += pad;
    var pw = W - ml - mr, ph = H - mt - mb;
    var Xg = function (i) { return ml + (i + 0.08) * (pw / groups.length); };
    var Gw = pw / groups.length * 0.84;
    var Y = function (v) { return mt + ph * (1 - (v - yMin) / (yMax - yMin)); };
    niceTicks(yMin, yMax, 6).forEach(function (t) {
      var y = Y(t);
      var isZero = Math.abs(t) < 1e-9;
      var ln = { x1: ml, x2: W - mr, y1: y, y2: y, stroke: isZero ? COLOR.zero : COLOR.grid, 'stroke-width': isZero ? 1.5 : 1 };
      if (!isZero) ln['stroke-dasharray'] = '3 3';
      svgEl('line', ln, svg);
      svgEl('text', { x: ml - 10, y: y + 4, fill: isZero ? COLOR.pos : COLOR.muted, 'font-size': 12, 'font-family': 'DM Sans, sans-serif', 'text-anchor': 'end' }, svg).textContent = fmtNum(t);
    });
    if (yMin < 0 && yMax > 0) {
      svgEl('line', { x1: ml, x2: W - mr, y1: Y(0), y2: Y(0), stroke: COLOR.zero, 'stroke-width': 1.8 }, svg);
    }
    var occupied = [];
    groups.forEach(function (g, gi) {
      var bars = g.bars || [];
      var n = Math.max(bars.length, 1);
      var bw = Math.min(36, Gw / n * 0.82);
      bars.forEach(function (b, bi) {
        var x = Xg(gi) + (bi + 0.5) * (Gw / n) - bw / 2;
        var y0 = Y(0), yv = Y(b.value);
        var y = Math.min(y0, yv), h = Math.max(2, Math.abs(yv - y0));
        var color = b.color || seriesColor(b.name);
        var paint = paintForStatus(svg, color, b.status, b.confirmed);
        var rectAttrs = {
          x: x, y: y, width: bw, height: h, rx: 3,
          fill: paint.fill,
          stroke: paint.stroke,
          'stroke-width': paint.strokeWidth,
          class: paint.running ? 'hover-bar bar-running' : 'hover-bar'
        };
        if (paint.dash && paint.dash !== 'none') rectAttrs['stroke-dasharray'] = paint.dash;
        if (paint.faded) rectAttrs['fill-opacity'] = '0.72';
        var rect = svgEl('rect', rectAttrs, svg);
        if (paint.running) {
          var anim = document.createElementNS('http://www.w3.org/2000/svg', 'animate');
          anim.setAttribute('attributeName', 'stroke-dashoffset');
          anim.setAttribute('values', '0;-18');
          anim.setAttribute('dur', '0.7s');
          anim.setAttribute('repeatCount', 'indefinite');
          rect.appendChild(anim);
        }
        bindTip(rect, tipFrom(b, ch.yLabel));
        var useSigned = ch.valueFormat === 'delta';
        var lbl = useSigned ? fmtSigned(b.value) : fmtNum(b.value);
        var lblW = approxLabelWidth(lbl, 11) + 10;
        /* Value label sits above a positive bar (below a negative one) on a dark pill. Skip if the bar is too narrow or it would collide. */
        if (paint.running) {
          var runY = b.value >= 0 ? y - 32 : y + h + 32;
          drawPillLabel(svg, x + bw / 2, runY, 'running', { size: 11, ink: '#fde68a', occupied: occupied, minY: 2 });
        }
        if (bw >= 10 && lblW <= (Gw / n) + 14) {
          var ly = b.value >= 0 ? y - 12 : y + h + 12;
          var placed = drawPillLabel(svg, x + bw / 2, ly, lbl, { size: 11, occupied: occupied, minY: 2, maxY: H - mb + 4 });
          if (!placed) {
            var ly2 = b.value >= 0 ? y - 30 : y + h + 30;
            drawPillLabel(svg, x + bw / 2, ly2, lbl, { size: 11, occupied: occupied, minY: 2, maxY: H - mb + 4 });
          }
        }
      });
      var gl = svgEl('text', {
        x: Xg(gi) + Gw / 2, y: H - mb + 22, fill: COLOR.muted, 'font-size': 13,
        'font-family': 'DM Sans, sans-serif', 'text-anchor': 'middle'
      }, svg);
      wrapText(gl, g.label || '', 20);
    });
    if (ch.yLabel) {
      var yl = svgEl('text', {
        x: 16, y: mt + ph / 2, fill: COLOR.text, 'font-size': 15, 'font-weight': 600,
        'font-family': 'DM Sans, sans-serif',
        transform: 'rotate(-90 16 ' + (mt + ph / 2) + ')', 'text-anchor': 'middle'
      }, svg);
      yl.textContent = ch.yLabel;
    }
    renderKey(key, collectNames(groups));
  }

  function drawLine(ch, slot, key) {
    var series = ch.series || [];
    var labels = ch.xLabels || ch.labels || [];
    if (series.length && series[0].values && !labels.length) {
      labels = series[0].values.map(function (_, i) { return String(i + 1); });
    }
    var W = 980, H = ch.span === 'half' ? 360 : 420, ml = 64, mr = 20, mt = 36, mb = 62;
    var svg = svgEl('svg', {
      viewBox: '0 0 ' + W + ' ' + H,
      role: 'img',
      'aria-label': ch.title || 'Line chart',
      style: 'width:100%;height:auto;display:block;overflow:visible'
    }, slot);
    var all = [];
    var lineOccupied = [];
    series.forEach(function (s) {
      (s.values || []).forEach(function (v) { if (typeof v === 'number') all.push(v); });
    });
    if (!all.length) { slot.textContent = 'No data.'; return; }
    var yMin = ch.yMin != null ? ch.yMin : Math.min(0, Math.min.apply(null, all));
    var yMax = ch.yMax != null ? ch.yMax : Math.max(0, Math.max.apply(null, all));
    if (yMin === yMax) { yMin -= 1; yMax += 1; }
    var pad = (yMax - yMin) * 0.16;
    yMin -= (yMin < 0 ? pad : 0);
    yMax += pad;
    var pw = W - ml - mr, ph = H - mt - mb;
    var X = function (i) { return ml + (labels.length <= 1 ? pw / 2 : i * pw / (labels.length - 1)); };
    var Y = function (v) { return mt + ph * (1 - (v - yMin) / (yMax - yMin)); };
    if (yMin < 0 && yMax > 0) {
      svgEl('rect', { x: ml, y: mt, width: pw, height: Math.max(0, Y(0) - mt), fill: '#34d399', 'fill-opacity': '0.06' }, svg);
    }
    niceTicks(yMin, yMax, 6).forEach(function (t) {
      var y = Y(t);
      var isZero = Math.abs(t) < 1e-9;
      var ln = { x1: ml, x2: W - mr, y1: y, y2: y, stroke: isZero ? COLOR.pos : COLOR.grid, 'stroke-width': isZero ? 1.5 : 1 };
      if (!isZero) ln['stroke-dasharray'] = '3 3';
      svgEl('line', ln, svg);
      svgEl('text', { x: ml - 8, y: y + 4, fill: isZero ? COLOR.pos : COLOR.muted, 'font-size': 12, 'font-family': 'DM Sans, sans-serif', 'text-anchor': 'end' }, svg).textContent = fmtNum(t);
    });
    if (yMin < 0 && yMax > 0) {
      svgEl('line', { x1: ml, x2: W - mr, y1: Y(0), y2: Y(0), stroke: COLOR.pos, 'stroke-width': 1.5, 'stroke-opacity': '0.7' }, svg);
    }
    (ch.flipAt || []).forEach(function (idx) {
      var x = X(idx);
      svgEl('line', { x1: x, x2: x, y1: mt, y2: H - mb, stroke: '#f59e0b', 'stroke-dasharray': '4 3', 'stroke-width': 1.3 }, svg);
    });
    if (ch.refLine != null) {
      var yRef = Y(ch.refLine);
      svgEl('line', { x1: ml, x2: W - mr, y1: yRef, y2: yRef, stroke: '#f59e0b', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }, svg);
      svgEl('text', { x: W - mr - 4, y: yRef - 6, fill: '#f59e0b', 'font-size': 11, 'font-weight': 700, 'font-family': 'DM Sans, sans-serif', 'text-anchor': 'end' }, svg).textContent = ch.refLabel || ('ref ' + fmtNum(ch.refLine));
    }
    labels.forEach(function (lb, i) {
      var t = svgEl('text', { x: X(i), y: H - mb + 20, fill: COLOR.muted, 'font-size': 12, 'font-family': 'DM Sans, sans-serif', 'text-anchor': 'middle' }, svg);
      wrapText(t, String(lb), 16);
    });
    series.forEach(function (s) {
      var color = s.color || seriesColor(s.name);
      var st = statusInfo(s.status, s.confirmed);
      var pts = [];
      (s.values || []).forEach(function (v, i) {
        if (typeof v === 'number') pts.push([i, v]);
      });
      var d = pts.map(function (p, j) { return (j ? 'L' : 'M') + X(p[0]) + ' ' + Y(p[1]); }).join(' ');
      if (st.key === 'running') {
        var runPath = svgEl('path', {
          d: d, fill: 'none', stroke: '#fbbf24', 'stroke-width': 6,
          'stroke-linejoin': 'round', 'stroke-linecap': 'round',
          'stroke-dasharray': '5 4', class: 'bar-running'
        }, svg);
        var runAnim = document.createElementNS('http://www.w3.org/2000/svg', 'animate');
        runAnim.setAttribute('attributeName', 'stroke-dashoffset');
        runAnim.setAttribute('values', '0;-18');
        runAnim.setAttribute('dur', '0.7s');
        runAnim.setAttribute('repeatCount', 'indefinite');
        runPath.appendChild(runAnim);
      }
      svgEl('path', {
        d: d, fill: 'none', stroke: color, 'stroke-width': 2.6,
        'stroke-linejoin': 'round', 'stroke-linecap': 'round',
        'stroke-opacity': st.key === 'did-not-confirm' ? 0.75 : 1
      }, svg);
      var labelAt = {};
      if (pts.length) {
        if (pts.length <= 8) {
          pts.forEach(function (p) { labelAt[p[0]] = true; });
        } else {
          var maxI = 0, minI = 0, k;
          for (k = 1; k < pts.length; k++) {
            if (pts[k][1] > pts[maxI][1]) maxI = k;
            if (pts[k][1] < pts[minI][1]) minI = k;
          }
          labelAt[pts[0][0]] = true;
          labelAt[pts[pts.length - 1][0]] = true;
          labelAt[pts[maxI][0]] = true;
          labelAt[pts[minI][0]] = true;
        }
      }
      pts.forEach(function (p) {
        var i = p[0], v = p[1];
        var c = svgEl('circle', {
          cx: X(i), cy: Y(v), r: 5.2,
          fill: color, stroke: COLOR.panel, 'stroke-width': 1.6,
          class: 'hover-pt'
        }, svg);
        if (labelAt[i]) {
          drawPillLabel(svg, X(i), v >= 0 ? Y(v) - 18 : Y(v) + 18, fmtNum(v), {
            size: 11, occupied: lineOccupied, minY: 2
          });
        }
        if (st.key === 'running' && i === pts[pts.length - 1][0]) {
          drawPillLabel(svg, X(i) + 10, Y(v) - 34, 'running', { size: 11, ink: '#fde68a', anchor: 'start', occupied: lineOccupied, minY: 2 });
        }
        bindTip(c, tipFrom({
          name: s.name, value: v, status: s.status, confirmed: s.confirmed,
          seeds: s.seeds, paired_wins: s.paired_wins, tooltip: (s.tooltip || s.name) + ' @ ' + labels[i]
        }, ch.yLabel));
      });
    });
    if (ch.yLabel) {
      svgEl('text', {
        x: 16, y: mt + ph / 2, fill: COLOR.text, 'font-size': 14, 'font-weight': 600,
        'font-family': 'DM Sans, sans-serif',
        transform: 'rotate(-90 16 ' + (mt + ph / 2) + ')', 'text-anchor': 'middle'
      }, svg).textContent = ch.yLabel;
    }
    renderKey(key, series.map(function (s) { return s.name; }));
  }

  function drawHBar(ch, slot, key) {
    var rows = ch.rows || (ch.groups || []).map(function (g) {
      var b = (g.bars || [])[0] || {};
      return {
        name: g.label || b.name || '',
        value: b.value,
        color: b.color,
        status: b.status,
        confirmed: b.confirmed,
        note: b.tooltip || g.note,
        sub: b.name
      };
    });
    if (!rows.length) { slot.textContent = 'No data.'; return; }
    var W = 980, rowH = 42, ml = 220, mr = 200, mt = 16, mb = 20;
    var H = mt + mb + rows.length * rowH;
    var svg = svgEl('svg', {
      viewBox: '0 0 ' + W + ' ' + H,
      role: 'img', 'aria-label': ch.title || 'Bar chart',
      style: 'width:100%;height:auto;display:block;overflow:visible'
    }, slot);
    var all = rows.map(function (r) { return r.value; }).filter(function (v) { return typeof v === 'number'; });
    var yMin = ch.yMin != null ? ch.yMin : Math.min(0, Math.min.apply(null, all));
    var yMax = ch.yMax != null ? ch.yMax : Math.max(0, Math.max.apply(null, all));
    if (yMin === yMax) { yMin -= 1; yMax += 1; }
    var pad = (yMax - yMin) * 0.12;
    yMin -= (yMin < 0 ? pad : 0); yMax += pad;
    var pw = W - ml - mr;
    var X = function (v) { return ml + pw * ((v - yMin) / (yMax - yMin)); };
    var x0 = X(0);
    svgEl('line', { x1: x0, x2: x0, y1: mt, y2: H - mb, stroke: COLOR.zero, 'stroke-width': 1.5 }, svg);
    rows.forEach(function (row, i) {
      var cy = mt + (i + 0.5) * rowH, bh = 18;
      var color = row.color || seriesColor(row.name);
      var paint = paintForStatus(svg, color, row.status, row.confirmed);
      var val = row.value;
      var x = val >= 0 ? x0 : X(val);
      var w = Math.max(3, Math.abs(X(val) - x0));
      var attrs = { x: x, y: cy - bh / 2, width: w, height: bh, rx: 4, fill: paint.fill, stroke: paint.stroke, 'stroke-width': paint.strokeWidth, class: 'hover-bar' };
      if (paint.faded) attrs['fill-opacity'] = '0.72';
      var r = svgEl('rect', attrs, svg);
      svgEl('text', { x: ml - 10, y: cy + 4, fill: COLOR.text, 'font-size': 12, 'font-weight': 600, 'font-family': 'DM Sans, sans-serif', 'text-anchor': 'end' }, svg).textContent = row.name;
      var note = (row.sub && row.sub !== row.name) ? ' · ' + row.sub : '';
      var label = (ch.valueFormat === 'delta' ? fmtSigned(val) : fmtNum(val)) + note;
      var vtx = val >= 0 ? x + w + 8 : Math.max(x0 + 8, x + w + 8);
      drawPillLabel(svg, vtx, cy, label, { size: 12, anchor: 'start', maxX: W - 4 });
      bindTip(r, tipFrom(row, ch.yLabel));
    });
    renderKey(key, rows.map(function (r) { return r.name; }));
  }

  function drawStackedBar(ch, slot, key) {
    var groups = ch.groups || [];
    if (!groups.length) { slot.textContent = 'No data.'; return; }
    var segNames = [];
    groups.forEach(function (g) {
      (g.segments || []).forEach(function (seg) {
        if (seg.name && segNames.indexOf(seg.name) === -1) segNames.push(seg.name);
      });
    });
    var W = 980, H = 380, ml = 64, mr = 20, mt = 28, mb = 70;
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': ch.title || 'Stacked bar chart', style: 'width:100%;height:auto;display:block;overflow:visible' }, slot);
    var totals = groups.map(function (g) {
      return (g.segments || []).reduce(function (a, s) { return a + (Math.abs(s.value) || 0); }, 0);
    });
    var yMax = Math.max(1, Math.max.apply(null, totals)) * 1.16;
    var yMin = 0;
    var pw = W - ml - mr, ph = H - mt - mb;
    var Xg = function (i) { return ml + (i + 0.08) * (pw / groups.length); };
    var Gw = pw / groups.length * 0.7;
    var Y = function (v) { return mt + ph * (1 - v / yMax); };
    niceTicks(0, yMax, 5).forEach(function (t) {
      var y = Y(t);
      svgEl('line', { x1: ml, x2: W - mr, y1: y, y2: y, stroke: COLOR.grid, 'stroke-width': 1, 'stroke-dasharray': '3 3' }, svg);
      svgEl('text', { x: ml - 8, y: y + 4, fill: COLOR.muted, 'font-size': 12, 'font-family': 'DM Sans, sans-serif', 'text-anchor': 'end' }, svg).textContent = fmtNum(t);
    });
    var segColor = { food: '#34d399', poison: '#f87171', caught: '#f59e0b', stuck: '#c084fc' };
    groups.forEach(function (g, gi) {
      var x = Xg(gi) + Gw * 0.15, bw = Gw * 0.7, acc = 0;
      (g.segments || []).forEach(function (seg) {
        var mag = Math.abs(seg.value) || 0;
        if (!mag) return;
        var y = Y(acc + mag), h = Math.max(2, Y(acc) - y);
        var color = seg.color || segColor[String(seg.name || '').toLowerCase()] || seriesColor(seg.name);
        var r = svgEl('rect', { x: x, y: y, width: bw, height: h, fill: color, class: 'hover-bar' }, svg);
        var segLbl = fmtNum(seg.value);
        if (h >= 19 && approxLabelWidth(segLbl, 11) + 10 <= bw + 2) {
          drawPillLabel(svg, x + bw / 2, y + h / 2, segLbl, { size: 11, padY: 2 });
        }
        bindTip(r, tipFrom({ name: (g.label || '') + ' · ' + seg.name, value: seg.value }, ch.yLabel));
        acc += mag;
      });
      var gl = svgEl('text', { x: Xg(gi) + Gw / 2, y: H - mb + 20, fill: COLOR.muted, 'font-size': 12, 'font-family': 'DM Sans, sans-serif', 'text-anchor': 'middle' }, svg);
      wrapText(gl, g.label || '', 16);
    });
    if (ch.yLabel) {
      svgEl('text', { x: 16, y: mt + ph / 2, fill: COLOR.text, 'font-size': 14, 'font-weight': 600, 'font-family': 'DM Sans, sans-serif', transform: 'rotate(-90 16 ' + (mt + ph / 2) + ')', 'text-anchor': 'middle' }, svg).textContent = ch.yLabel;
    }
    renderKey(key, segNames);
  }

  function drawWinsStrip(ch, slot, key) {
    var rows = ch.rows || [];
    if (!rows.length) { slot.textContent = 'No data.'; return; }
    var W = 980, rowH = 44, ml = 200, mr = 80, mt = 12, mb = 12;
    var H = mt + mb + rows.length * rowH;
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': ch.title || 'Paired wins', style: 'width:100%;height:auto;display:block;overflow:visible' }, slot);
    rows.forEach(function (row, i) {
      var cy = mt + (i + 0.5) * rowH;
      var parsed = parseWins(row.wins || row.paired_wins || row.value);
      var color = row.color || seriesColor(row.name);
      svgEl('text', { x: ml - 12, y: cy + 4, fill: COLOR.text, 'font-size': 12, 'font-weight': 600, 'font-family': 'DM Sans, sans-serif', 'text-anchor': 'end' }, svg).textContent = row.name;
      if (!parsed) {
        svgEl('text', { x: ml, y: cy + 4, fill: COLOR.muted, 'font-size': 12, 'font-family': 'DM Sans, sans-serif' }, svg).textContent = String(row.wins || '—');
        return;
      }
      var n = parsed.n, w = parsed.w;
      var gap = Math.min(16, (W - ml - mr) / Math.max(n, 1));
      for (var k = 0; k < n; k++) {
        var cx = ml + k * gap + 6;
        var won = k < w;
        svgEl('circle', { cx: cx, cy: cy, r: 6, fill: won ? color : 'transparent', stroke: color, 'stroke-width': 1.6, class: 'hover-pt' }, svg);
      }
      svgEl('text', { x: ml + n * gap + 10, y: cy + 4, fill: color, 'font-size': 12, 'font-weight': 700, 'font-family': 'DM Sans, sans-serif' }, svg).textContent = w + '/' + n;
    });
    renderKey(key, rows.map(function (r) { return r.name; }));
  }

  function drawScatter(ch, slot, key) {
    var pts = ch.points || [];
    var W = 980, H = 460, ml = 76, mr = 28, mt = 28, mb = 64;
    var svg = svgEl('svg', {
      viewBox: '0 0 ' + W + ' ' + H,
      role: 'img',
      'aria-label': ch.title || 'Scatter chart',
      style: 'width:100%;height:auto;display:block;overflow:visible'
    }, slot);
    var xs = pts.map(function (p) { return p.x; }), ys = pts.map(function (p) { return p.y; });
    var xMin = ch.xMin != null ? ch.xMin : Math.min.apply(null, xs.concat([0]));
    var xMax = ch.xMax != null ? ch.xMax : Math.max.apply(null, xs.concat([1]));
    var yMin = ch.yMin != null ? ch.yMin : Math.min.apply(null, ys.concat([0]));
    var yMax = ch.yMax != null ? ch.yMax : Math.max.apply(null, ys.concat([1]));
    var padX = (xMax - xMin) * 0.1 || 1, padY = (yMax - yMin) * 0.12 || 1;
    xMin -= padX; xMax += padX; yMin -= padY; yMax += padY;
    var pw = W - ml - mr, ph = H - mt - mb;
    var X = function (v) { return ml + (v - xMin) / (xMax - xMin) * pw; };
    var Y = function (v) { return mt + ph * (1 - (v - yMin) / (yMax - yMin)); };
    niceTicks(xMin, xMax, 6).forEach(function (t) {
      svgEl('line', { x1: X(t), x2: X(t), y1: mt, y2: mt + ph, stroke: COLOR.grid }, svg);
      svgEl('text', { x: X(t), y: H - mb + 22, fill: COLOR.muted, 'font-size': 14, 'font-family': 'DM Sans, sans-serif', 'text-anchor': 'middle' }, svg).textContent = fmtNum(t);
    });
    niceTicks(yMin, yMax, 6).forEach(function (t) {
      svgEl('line', { x1: ml, x2: W - mr, y1: Y(t), y2: Y(t), stroke: COLOR.grid }, svg);
      svgEl('text', { x: ml - 10, y: Y(t) + 4, fill: COLOR.muted, 'font-size': 14, 'font-family': 'DM Sans, sans-serif', 'text-anchor': 'end' }, svg).textContent = fmtNum(t);
    });
    if (xMin < 0 && xMax > 0) svgEl('line', { x1: X(0), x2: X(0), y1: mt, y2: mt + ph, stroke: COLOR.zero, 'stroke-width': 1.8 }, svg);
    if (yMin < 0 && yMax > 0) svgEl('line', { x1: ml, x2: W - mr, y1: Y(0), y2: Y(0), stroke: COLOR.zero, 'stroke-width': 1.8 }, svg);
    var names = [];
    pts.forEach(function (p) {
      var name = p.label || p.name || '';
      if (names.indexOf(name) === -1) names.push(name);
      var color = p.color || seriesColor(name);
      var st = statusInfo(p.status, p.confirmed);
      var c = svgEl('circle', {
        cx: X(p.x), cy: Y(p.y), r: 8,
        fill: st.key === 'confirmed' ? color : (st.key === 'did-not-confirm' ? COLOR.panel : color),
        'fill-opacity': st.key === 'confirmed' ? 1 : (st.key === 'did-not-confirm' ? 1 : 0.45),
        stroke: color, 'stroke-width': 2.4
      }, svg);
      bindTip(c, tipFrom({
        name: name, x: p.x, y: p.y, status: p.status, confirmed: p.confirmed,
        seeds: p.seeds, paired_wins: p.paired_wins, tooltip: p.tooltip
      }));
      svgEl('text', { x: X(p.x) + 11, y: Y(p.y) - 8, fill: COLOR.text, 'font-size': 13, 'font-family': 'DM Sans, sans-serif' }, svg).textContent = name;
    });
    if (ch.xLabel) svgEl('text', { x: ml + pw / 2, y: H - 10, fill: COLOR.text, 'font-size': 15, 'font-weight': 600, 'font-family': 'DM Sans, sans-serif', 'text-anchor': 'middle' }, svg).textContent = ch.xLabel;
    if (ch.yLabel) svgEl('text', {
      x: 16, y: mt + ph / 2, fill: COLOR.text, 'font-size': 15, 'font-weight': 600,
      'font-family': 'DM Sans, sans-serif',
      transform: 'rotate(-90 16 ' + (mt + ph / 2) + ')', 'text-anchor': 'middle'
    }, svg).textContent = ch.yLabel;
    renderKey(key, names);
  }

  function syncTrackButtons() {
    var pills = document.querySelectorAll('.research-filters .pill');
    Array.prototype.forEach.call(pills, function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-track') === activeTrack);
    });
  }

  function syncTabButtons() {
    var tabs = document.querySelectorAll('.research-tabs .btn');
    Array.prototype.forEach.call(tabs, function (b) {
      var on = b.getAttribute('data-tab') === activeTab;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  function bindTrack() {
    var pills = document.querySelectorAll('.research-filters .pill');
    Array.prototype.forEach.call(pills, function (btn) {
      btn.addEventListener('click', function () {
        activeTrack = btn.getAttribute('data-track');
        syncTrackButtons();
        if (payload) {
          renderTimeline(payload.records || []);
          renderCharts(payload, activeTab);
        }
      });
    });
    syncTrackButtons();
  }

  function bindTabs() {
    var tabs = document.querySelectorAll('.research-tabs .btn');
    Array.prototype.forEach.call(tabs, function (btn) {
      btn.addEventListener('click', function () {
        activeTab = btn.getAttribute('data-tab');
        syncTabButtons();
        if (payload) renderCharts(payload, activeTab);
      });
    });
    syncTabButtons();
  }

  function boot(data) {
    payload = data;
    renderBanner(data);
    renderKpis(data);
    renderTimeline(data.records || []);
    renderSeeds(data.seed_registry || []);
    renderCharts(data, activeTab);
    var shot = params.get('shot');
    if (shot === 'timeline') {
      var t = document.getElementById('timeline-title');
      if (t && t.scrollIntoView) t.scrollIntoView();
    }
  }

  bindTrack();
  bindTabs();
  window.addEventListener('popstate', function () {
    var q = new URLSearchParams(window.location.search || '');
    activeTab = q.get('tab') || activeTab;
    activeTrack = q.get('track') || 'all';
    activeRun = q.get('run') || '';
    if (payload) {
      renderCharts(payload, activeTab);
    }
  });

  var url = window.RESEARCH_URL || 'research.json';
  fetch(url, { cache: 'no-store' }).then(function (res) {
    if (!res.ok) throw new Error('Could not load research.json (' + res.status + ')');
    return res.json();
  }).then(boot).catch(function (err) {
    var host = $('research-charts');
    if (host) host.innerHTML = '<div class="chart-card"><p class="meaning">' + escapeHtml(err.message) + '</p></div>';
  });
})();
