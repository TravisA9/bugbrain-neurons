/* =====================================================================
 * ui/viewer.js (v18, round 19 + Glia Sub-Network Lab): the growth viewer
 * page (viewer.html). Grows a genome with the passive development recorder
 * and shows it with TissueView (timeline + 2D Glia syncytium + live plastic
 * wires) and WiringView (population graph); optional live run with Bug mini-arena.
 * URL hash: #arena, #src=glia:t6, #src=glia:ws9, #src=glia:mmp9, #run=1,
 *           #morph=inverted_eyes, #speed=6, #frame=20, #view=wiring, #plan=<id>.
 * ===================================================================== */
(function () {
'use strict';
const SA = window.SpikingArena, $ = id => document.getElementById(id), P = SA.params;
const GV = SA.GliaViewer;
const HANDOFF_KEY = 'spikingArena.viewer';
const PRESETS = [
  ['glia:stretch',  '★ Bug · 4-Stage Stretched Cortex (Attn + ACh + L2s)', 'bug', { task: 'normal', randomValence: true, sotaPhysics: false }],
  ['glia:genome4s', '★ Bug · 100% Genome-Grown 4S Cortex (Run 44b DNA)',   'bug', { task: 'normal', randomValence: true, sotaPhysics: false }],
  ['glia:t6',       '★ Bug · Glia T-6 (Bilateral Callosal Syncytium)',   'bug', { task: 'normal', randomValence: true, sotaPhysics: false }],
  ['glia:ws9',      '★ Bug · Glia WS-9 (0-Wire Self-Wiring Embryo)',     'bug', { task: 'normal', randomValence: true, sotaPhysics: false }],
  ['glia:ws9mmp9',  '★ Bug · 0-Wire + MMP-9 Reopening (Run 39)',         'bug', { task: 'normal', randomValence: true, sotaPhysics: false }],
  ['glia:mmp9',     '★ Bug · Glia MMP-9 (Multi-Bite LC-NE Reversal)',    'bug', { task: 'normal', randomValence: true, sotaPhysics: false }],
  ['bug', 'Bug arena', 'bug', {}],
  ['cue', 'Cue-then-turn (memory)', 'cue', {}],
  ['recall', 'Sequence: symbol recall', 'recall', {}],
  ['seq:cycle', 'Sequence prediction (cycle)', 'seq', { source: 'cycle' }],
  ['seq:text', 'Sequence prediction, Text corpus', 'seq', { source: 'text' }],
];
const st = { src: null, genome: null, env: 'bug', envP: {}, label: '', seed: null, model: null, brain: null, frame: 0, playing: false, view: 'tissue', run: null, handoff: null, fileName: '', selH: null };
const hash = new URLSearchParams(location.hash.slice(1).replace(/^arena$/, 'src=arena'));
const tip = $('tip');
const tipAt = (html, x, y) => { if (!html) { tip.style.display = 'none'; return; } tip.innerHTML = html; tip.style.display = 'block';
  const bw = $('canvasBox').clientWidth; tip.style.left = Math.min(x + 14, bw - tip.offsetWidth - 4) + 'px'; tip.style.top = (y + 16) + 'px'; };
// v21: st.model = the tissue model (for a multi-region brain: the selected region's own tissue), st.wmodel = the wiring model (whole brain)
const tv = new SA.TissueView($('cvTissue'), { onHover: (h, x, y) => tipAt(h && st.model ? SA.devDescribe(st.model, h, Math.floor(st.frame)) : '', x, y), onSelect: h => { st.selH = h; showInspector(h); if (h && h.kind === 'cell' && st.model.cells[h.id].pop != null) { wv.sel = st.model.cells[h.id].pop; wv.dirty = true; } } });
const wv = new SA.WiringView($('cvWiring'), { onHover: (id, x, y) => tipAt(id != null && st.wmodel ? popTip(id) : '', x, y), onSelect: id => { st.selH = null; $('insBody').innerHTML = id != null ? SA.devPopHTML(st.wmodel, id) : SA.devInspectHTML(st.model, null); wireLinks(); } });
function popTip(id) { const p = st.wmodel.pops[id]; return `<b style="color:${p.color}">${p.kind === 'hid' ? p.short + ': ' : ''}${p.name}</b> · ${p.nodes.length} ${p.kind === 'hid' ? 'neurons' : 'channels'}` + (wv.rates ? ` · rate ${(wv.rates[id] * 1000).toFixed(1)} spikes / 1000 substeps` : ''); }

/* ---------- sources ---------- */
function loadHandoff() { try { const o = JSON.parse(localStorage.getItem(HANDOFF_KEY)); return o && o.format === 'spiking-arena-viewer/v1' ? o : null; } catch (e) { return null; } }
function buildSrc() {
  st.handoff = loadHandoff();
  const opts = (st.handoff ? [['arena', `From the arena: ${st.handoff.label || 'watched brain'}`]] : [])
    .concat(PRESETS.map(([id, n]) => [id, GV && GV.isGliaPreset(id) ? n : n + ' · default plan']))
    .concat(st.fileName ? [['file', 'File: ' + st.fileName]] : []);
  $('selSrc').innerHTML = opts.map(([v, t]) => `<option value="${v}">${t.replace(/</g, '&lt;')}</option>`).join('');
}
function buildPlans() {
  const env = SA.currentEnv(), dp = SA.defaultPlanId(env);
  $('selPlan').innerHTML = `<option value="">(the brain's own genome)</option>` + Object.values(SA.PLANS).map(p => `<option value="${p.id}">${p.id === dp ? '★ ' : ''}${p.label.replace(/</g, '&lt;')}</option>`).join('');
}
function syncLivePanelVis() {
  const isBug = st.env === 'bug';
  $('livePanel').style.display = isBug ? '' : 'none';
  if (isBug && !st.run) drawIdleArena();
}
function setSource(src, keepPlan) {
  st.src = src; $('selSrc').value = src; stopRun();
  if (src === 'arena') { const h = st.handoff; st.env = h.env; st.envP = h.envParams || {}; if (h.params) for (const k in h.params) if (k in P && k !== 'env' && k !== 'popSize') P[k] = h.params[k];
    SA.setEnv(st.env, Object.assign(SA.recommendedEnvParams(st.env), st.envP)); st.genome = SA.genomeFromCompact(h.genome); st.label = h.label || 'brain from the arena'; }
  else if (src === 'file') { SA.setEnv(st.env, Object.assign(SA.recommendedEnvParams(st.env), st.envP || {})); }
  else if (GV && GV.isGliaPreset(src)) {
    const pr = PRESETS.find(p => p[0] === src), gp = GV.PRESETS[src];
    for (const k in SA.PARAM_DEFAULTS) if (k !== 'env') P[k] = SA.PARAM_DEFAULTS[k];
    P.plasticity = true;
    st.env = pr[2]; st.envP = SA.recommendedEnvParams(pr[2], pr[3], Object.keys(pr[3]));
    SA.setEnv(st.env, st.envP);
    st.genome = GV.buildPresetGenome(src, SA.currentEnv().spec);
    st.label = gp.short;
  }
  else { const pr = PRESETS.find(p => p[0] === src) || PRESETS[3]; for (const k in SA.PARAM_DEFAULTS) if (k !== 'env') P[k] = SA.PARAM_DEFAULTS[k];
    st.env = pr[2]; st.envP = SA.recommendedEnvParams(pr[2], pr[3], Object.keys(pr[3])); SA.setEnv(st.env, st.envP);
    const pl = SA.planFor('env'); st.genome = pl.make(); st.label = pl.label + ' (default plan)'; }
  buildPlans(); $('selPlan').value = ''; syncLivePanelVis();
  if (keepPlan) { $('selPlan').value = keepPlan; usePlan(keepPlan); return; }
  st.seed = null; $('inSeed').value = st.genome.seed >>> 0; grow();
}
function usePlan(id) { if (!id) return setSource(st.src); const pl = SA.PLANS[id]; st.genome = pl.make(); st.label = pl.label; $('inSeed').value = st.genome.seed >>> 0; st.seed = null; grow(); }
$('selSrc').onchange = () => setSource($('selSrc').value);
$('selPlan').onchange = () => usePlan($('selPlan').value);
$('btnRegrow').onclick = () => { st.seed = +$('inSeed').value >>> 0; grow(); };
$('btnFile').onclick = () => $('fileIn').click();
$('fileIn').onchange = e => { const f = e.target.files[0]; if (!f) return; f.text().then(t => { try { const o = JSON.parse(t); let g, env, envP;
    if (/^spiking-arena-session\//.test(o.format)) { const c = o.champion ? o.champion.genome : o.population[0]; g = SA.genomeFromCompact(c); env = SA.ENVS[o.env] ? o.env : 'bug'; envP = o.envParams || {}; }
    else { const b = SA.brainFromFile(o); g = b.genome; env = b.env; envP = b.envParams || {}; }
    st.genome = g; st.env = SA.ENVS[env].redirect ? 'seq' : env; st.envP = envP; st.label = f.name; st.fileName = f.name; buildSrc(); st.src = 'file'; $('selSrc').value = 'file';
    SA.setEnv(st.env, Object.assign(SA.recommendedEnvParams(st.env), envP)); buildPlans(); $('selPlan').value = ''; syncLivePanelVis(); $('inSeed').value = g.seed >>> 0; st.seed = null; grow(); }
  catch (err) { $('info').textContent = 'Could not load: ' + err.message; } }); e.target.value = ''; };

/* ---------- grow + record ---------- */
function isShootTask() { const v = $('selTask') ? $('selTask').value : ''; return v === 'shoot' || v === 'shoot_pred'; }
function grow(onDone) {
  $('busy').style.display = 'flex'; stopRun();
  setTimeout(() => {
    const t0 = performance.now();
    const env = (st.env === 'bug' && isShootTask() && GV) ? GV.makeShootEnv($('selTask').value === 'shoot_pred') : SA.currentEnv();
    if (GV && GV.isGliaPreset(st.src)) st.genome = GV.buildPresetGenome(st.src, env.spec);
    try {
      let b0 = SA.growCell(st.genome, st.seed != null ? { record: true, seed: st.seed, spec: env.spec } : { record: true, spec: env.spec });
      if (st.src === 'glia:stretch' && GV && GV.intercalateSpikingL2) b0 = GV.intercalateSpikingL2(b0);
      st.brain = b0; st.wmodel = SA.DevModel(st.brain, env.spec); st.region = st.wmodel.sub ? st.wmodel.outRegion : -1; st.model = st.wmodel.sub ? st.wmodel.sub[st.region] : st.wmodel;
    }
    catch (err) { $('busy').style.display = 'none'; $('info').textContent = 'Growth failed: ' + err.message; console.error(err); return; }
    const ms = performance.now() - t0, m = st.model, b = st.brain, ds = b.devStats, R = st.wmodel.regions;
    $('regionBox').style.display = R ? '' : 'none'; if (R) { $('selRegion').innerHTML = R.map((r, k) => `<option value="${k}" style="color:${r.color}">${r.name}${r.outputs ? ' (outputs)' : ''}</option>`).join(''); $('selRegion').value = st.region; }
    tv.setModel(m); wv.setModel(st.wmodel); wv.minSyn = +$('minSyn').value;
    $('tlSlider').max = m.TT - 1;
    $('tlMarks').innerHTML = [[0, 'step 1', 0], [10, '10', 0], [20, '20', 0], [30, '30', 0], [m.T, 'selection', 0], [m.T + 1, 'trophic', 1], [m.T + 3.5, 'juvenile activity', 0], [m.T + 6, 'pruned', 1]]
      .map(([t, n, row]) => `<span style="left:${(100 * t / (m.TT - 1)).toFixed(2)}%;top:${row ? 11 : 0}px">${n}</span>`).join('');
    setFrame(hash.has('frame') && !st.grown ? +hash.get('frame') : m.TT - 1); st.grown = true;
    const glTag = b.pl && b.pl.glia > 0 ? ` · <span style="color:#38e8ff">Glia syncytium (${tv.staticGlia ? tv.staticGlia.nS : '?'} tiles)</span>` : '';
    $('info').innerHTML = `<b>${st.label.replace(/</g, '&lt;')}</b> · ${env.def.name}${glTag} · ${R ? `${R.length} regions (${R.map(r => `<span style="color:${r.color}">${r.name}</span>`).join(', ')}), ${b.tracts.length} tract${b.tracts.length > 1 ? 's' : ''}` : `${m.GS}×${m.GS} tissue`} · ${ds.cells} cells → ${ds.neurons} neurons → <b>${b.nHid}</b> survived · ${ds.synapses} synapses · ${st.wmodel.pops.length} populations · grown in ${ms.toFixed(0)} ms`;
    $('busy').style.display = 'none'; st.selH = null; showInspector(null); legend(); syncLivePanelVis(); updateGliaStats(); tv.dirty = wv.dirty = true;
    if (st.autoRun) { st.autoRun = false; startRun(); }
    if (onDone) onDone();
  }, 30);
}

/* ---------- timeline ---------- */
function setFrame(f) { if (!st.model) return; st.frame = Math.max(0, Math.min(st.model.TT - 1, f)); tv.setFrame(st.frame); $('tlSlider').value = st.frame; $('stageLbl').textContent = (Math.floor(st.frame) < st.model.T ? `step ${Math.floor(st.frame) + 1}/${st.model.T}: ` : '') + st.model.stageAt(Math.floor(st.frame)); }
function setPlay(on) { st.playing = on; $('btnPlay').textContent = on ? '⏸ Pause' : '▶ Play'; if (on && st.frame >= st.model.TT - 1.01) setFrame(0); }
$('tlSlider').oninput = () => { setPlay(false); setFrame(+$('tlSlider').value); };
$('btnPlay').onclick = () => setPlay(!st.playing);
$('btnBack').onclick = () => { setPlay(false); setFrame(Math.ceil(st.frame) - 1); };
$('btnFwd').onclick = () => { setPlay(false); setFrame(Math.floor(st.frame) + 1); };

/* ---------- views, layers, legend ---------- */
function setView(v) { st.view = v; $('tabTissue').classList.toggle('on', v === 'tissue'); $('tabWiring').classList.toggle('on', v === 'wiring');
  $('cvTissue').style.display = v === 'tissue' ? '' : 'none'; $('cvWiring').style.display = v === 'wiring' ? '' : 'none'; $('minSynBox').style.display = v === 'wiring' ? '' : 'none';
  tipAt(''); (v === 'tissue' ? tv : wv).dirty = true; legend(); }
function setRegion(k) { st.region = k; st.model = st.wmodel.sub[k]; tv.setModel(st.model); $('tlSlider').max = st.model.TT - 1; setFrame(Math.min(st.frame, st.model.TT - 1));
  if (st.run) { st.run.lact = new Float32Array(st.model.N); tv.act = st.run.lact; } showInspector(null); legend(); tv.dirty = true; }
$('selRegion').onchange = () => setRegion(+$('selRegion').value);
$('tabTissue').onclick = () => setView('tissue'); $('tabWiring').onclick = () => setView('wiring');
const cur = () => st.view === 'tissue' ? tv : wv;
$('btnFit').onclick = () => cur().fit(); $('btnZin').onclick = () => { const v = cur(); v.zoomAt(v.W / 2, v.H / 2, 1.4); }; $('btnZout').onclick = () => { const v = cur(); v.zoomAt(v.W / 2, v.H / 2, 1 / 1.4); };
$('minSyn').oninput = () => { wv.minSyn = +$('minSyn').value; $('minSynV').textContent = wv.minSyn; wv.dirty = true; };
$('selChem').innerHTML = '<option value="-1">none</option>' + SA.CHEM_NAMES.map((n, k) => `<option value="${k}">${k}: ${n}${k === 4 || k === 5 ? ' (emitted by cells, per step)' : ''}</option>`).join('');
$('selChem').value = '1'; $('selChem').onchange = () => tv.setLayer('chem', +$('selChem').value);
$('selColor').onchange = () => { tv.setLayer('colorBy', $('selColor').value); legend(); };
const LAYERS = [
  ['glia', 'glia syncytium'], ['liveWires', 'live plastic wires'],
  ['cells', 'cells'], ['axons', 'axons'], ['cones', 'growth cones'],
  ['synapses', 'synapses'], ['pruned', 'removed synapses'], ['deaths', 'deaths'],
  ['labels', 'labels'], ['sensors', 'sensors / outputs'],
];
$('layerBox').innerHTML = LAYERS.map(([k, n]) => `<label class="chk"><input type="checkbox" data-layer="${k}" ${tv.layers[k] ? 'checked' : ''}> ${n}</label>`).join('');
for (const cb of document.querySelectorAll('[data-layer]')) cb.onchange = () => tv.setLayer(cb.dataset.layer, cb.checked);
function legend() {
  const m = st.model, items = [];
  if (st.view === 'wiring') {
    items.push(['line', '#4cd964', 'excitatory link'], ['line', '#ff5a5a', 'inhibitory link'], ['line', '#ffd34d', 'mostly plastic (dashed)'], ['dot', '#7fb2ff', 'sensors'], ['dot', '#ffc83c', 'outputs'], ['dot', '#ffffff', 'glow = firing rate (Run)']);
    const w = st.wmodel; if (w && w.regions) w.regions.forEach(r => items.push(['ring', r.color, 'region ' + r.name + ' (ring)']));
    if (w) for (const p of w.pops.filter(p => p.kind === 'hid').slice(0, w.regions ? 18 : 14)) items.push(['dot', p.color, `${p.short}: ${p.name}`]);
  } else {
    const hasGlia = !!(st.brain && st.brain.pl && st.brain.pl.glia > 0);
    if (hasGlia) {
      items.push(
        ['ring', '#2ee87e', 'astrocyte Val+ (food)'], ['ring', '#ff4a5e', 'astrocyte Val− (poison)'],
        ['line', '#38e8ff', 'Connexin-43 gap junction'], ['line', '#c684ff', 'callosal mirror bridge'],
        ['ring', '#ffc424', 'MMP-9 surprise / E[T]'], ['line', '#fff4b8', 'live wire / myelin'],
      );
    }
    const cb = tv.layers.colorBy;
    if (cb === 'tag' && m) (m.spec.tagNames || []).forEach((n, k) => items.push(['dot', SA.TAG_COLORS_DEV[k], /^tag/.test(n) ? n : 'tag ' + n]));
    if (cb === 'fate') for (const t of SA.DEV_TRAITS) if (t[4]) items.push(['dot', t[4], t[1]]);
    if (cb === 'fate') items.push(['dot', '#b8a8e0', 'plain excitatory']);
    if (cb === 'pop' && m) for (const p of m.pops.filter(p => p.kind === 'hid').slice(0, 16)) items.push(['dot', p.color, `${p.short}: ${p.name}`]);
    items.push(['dot', '#5b636d', 'progenitor'], ['ring', '#ff5a5a', 'inhibitory neuron'], ['sq', '#7fb2ff', 'sensor (front)'], ['dot', '#ffc83c', 'output (back)'],
      ['sq', '#ebf0f5', 'synapse: exc'], ['sq', '#ff6060', 'synapse: inh'], ['sq', '#ffd64d', 'synapse: plastic'], ['sq', '#e650e6', 'removed'],
      ['x', '#ff5a5a', 'programmed death'], ['x', '#ffa03c', 'trophic death'], ['dot', '#ffffff', 'growth cone'], ['line', '#7fb2ff', 'sensor axon']);
  }
  $('legend').innerHTML = items.map(([k, c, t]) => `<div>${k === 'dot' ? `<span class="sw" style="background:${c}"></span>` : k === 'ring' ? `<span class="sw" style="border:2px solid ${c};width:10px;height:10px"></span>` : k === 'sq' ? `<span class="sq" style="background:${c};width:6px;height:6px;margin:2px 7px 2px 2px"></span>` : k === 'x' ? `<span style="color:${c};margin-right:5px;font-weight:bold">✕</span>` : `<span class="sq" style="background:${c};height:3px;vertical-align:3px"></span>`}${t.replace(/</g, '&lt;')}</div>`).join('');
}

/* ---------- inspector ---------- */
function showInspector(h) {
  $('insBody').innerHTML = st.model ? SA.devInspectHTML(st.model, h, Math.floor(st.frame), st.run ? st.run.a.net : null, st.run ? st.run.ws9 : null) : '';
  for (const cv of document.querySelectorAll('#insBody canvas.ins-heat')) SA.devDrawHeat(cv, st.model);
  wireLinks();
}
function wireLinks() { for (const a of document.querySelectorAll('#insBody a.ins-link')) a.onclick = e => { e.preventDefault();
  if (a.dataset.cell) { setView('tissue'); tv.selectCell(+a.dataset.cell); }
  else if (a.dataset.node) { setView('tissue'); tv.selectNode(+a.dataset.node); }
  else if (a.dataset.pop) { wv.sel = +a.dataset.pop; wv.dirty = true; $('insBody').innerHTML = SA.devPopHTML(st.wmodel, wv.sel); wireLinks(); } }; }

/* ---------- live Bug mini-arena + Glia telemetry ---------- */
function drawIdleArena() {
  const cv = $('cvArena'); if (!cv) return;
  const ctx = cv.getContext('2d');
  cv.width = 700; cv.height = 500;
  try {
    const w = new SA.bug.World(2100, Object.assign({}, SA.envParams.bug, { task: $('selTask').value === 'hard' ? 'hard' : 'normal', randomValence: true }));
    w.greenIsFood = $('selTask').value !== 'c1';
    w.look(); w.render(ctx, 700, 500, { showStats: false });
  } catch (e) { ctx.fillStyle = '#f4f1ea'; ctx.fillRect(0, 0, 700, 500); }
  ctx.fillStyle = 'rgba(13,16,20,0.62)'; ctx.fillRect(0, 210, 700, 82);
  ctx.fillStyle = '#dde6f0'; ctx.font = 'bold 24px system-ui'; ctx.textAlign = 'center';
  ctx.fillText('Click ▶ Run brain below to watch live', 350, 246);
  ctx.fillStyle = '#9ac8ff'; ctx.font = '16px system-ui';
  const gp = GV && GV.PRESETS[st.src];
  ctx.fillText(gp ? gp.short : 'Bug + Glia sub-network live simulation', 350, 274);
  ctx.textAlign = 'left';
  updateColorBadge($('selTask').value !== 'c1');
}
function updateColorBadge(greenIsFood) {
  const b = $('colorBadge'); if (!b) return;
  b.textContent = greenIsFood ? 'GREEN = food' : 'RED = food';
  b.className = 'gBadge ' + (greenIsFood ? 'green' : 'red');
}
function makeLiveEnv() {
  const taskVal = $('selTask').value, morph = $('selMorph').value;
  if ((taskVal === 'shoot' || taskVal === 'shoot_pred') && GV) return GV.makeShootEnv(taskVal === 'shoot_pred');
  const task = taskVal === 'hard' ? 'hard' : 'normal';
  const base = SA.setEnv('bug', { task, randomValence: true, sotaPhysics: false, episodeTicks: 1500 });
  if (morph === 'garden') {
    return Object.assign({}, base, { def: Object.assign({}, base.def, { create: (sd, p) => new SA.bug.World(sd, p, SA.bug.GARDEN) }) });
  }
  return base;
}
function spawnLiveAgent(roundIdx, prevSnap, flipped) {
  const env = st.env === 'bug' ? makeLiveEnv() : SA.currentEnv();
  const baseSeed = ((+$('inSeed').value || 42) >>> 0);
  const taskVal = $('selTask').value;
  const wantC1 = (taskVal === 'c1') !== !!flipped;
  const arenaSeed = ((baseSeed * 100 + roundIdx) * 2) + (wantC1 ? 1 : 0);
  const a = new SA.Agent(st.genome, arenaSeed, st.brain, env);
  if (st.env === 'bug') {
    if (a.task && typeof a.task.greenIsFood === 'boolean') a.task.greenIsFood = !wantC1;
    if (GV) GV.applyMorphology(a, $('selMorph').value);
  }
  let ws9 = null, stretch = null;
  if (GV && GV.PRESETS[st.src] && GV.PRESETS[st.src].isWs9 && a.net && a.net.plastic) {
    ws9 = GV.makeWs9State(a.net, GV.PRESETS[st.src].ws9Cfg, baseSeed);
  }
  if (GV && st.src === 'glia:stretch' && st.brain && st.brain.l2Meta) {
    stretch = GV.makeStretchCtrl(a, st.brain);
  }
  if (prevSnap && GV) {
    GV.restoreLife(a.net, ws9, prevSnap);
    if (stretch && prevSnap.stretch) {
      stretch.globalTick = prevSnap.stretch.globalTick;
      stretch.l2Awake = prevSnap.stretch.l2Awake;
      stretch.s4Awake = !!prevSnap.stretch.s4Awake;
      stretch.syncStage();
    }
  }
  return { a, ws9, stretch };
}
function updateGliaStats() {
  const box = $('gliaStats'), bars = $('ws9Bars');
  if (!box) return;
  if (!st.run) {
    const gl = tv.staticGlia;
    const isWs9 = !!(GV && GV.PRESETS[st.src] && GV.PRESETS[st.src].isWs9);
    box.innerHTML = gl
      ? `<div>state <b>resting</b></div><div>tiles <b>${gl.nS}</b> (${gl.edgeA.length} gaps)</div>` +
        `<div>wires <b>${isWs9 ? '0% (embryo)' : '100%'}</b></div><div>callosal <b>${(st.brain.pl.gliaCallosal || 0).toFixed(2)}</b></div>`
      : `<div>state <b>idle</b></div><div>glia <b>off</b></div>`;
    bars.innerHTML = '';
    return;
  }
  const R = st.run, a = R.a, net = a.net, gl = net && net.glia, ws9 = R.ws9;
  const scr = a.task && a.task.score ? a.task.score() : 0;
  const food = a.task && a.task.food != null ? a.task.food : 0;
  const pois = a.task && a.task.poison != null ? a.task.poison : 0;
  const wPct = ws9 ? (100 * ws9.activeWires / Math.max(1, ws9.totalPlastic)) : 100;
  let vMin = 0, vMax = 0, mMax = 0;
  if (gl) {
    for (let i = 0; i < gl.nS; i++) {
      if (gl.Val[i] < vMin) vMin = gl.Val[i];
      if (gl.Val[i] > vMax) vMax = gl.Val[i];
      if (gl.mmp && gl.mmp[i] > mMax) mMax = gl.mmp[i];
    }
  }
  const morphLbl = $('selMorph').value === 'normal' ? '' : ` · <span style="color:#ffd84d">${$('selMorph').selectedOptions[0].textContent}</span>`;
  const hasShoot = a.task && a.task.shots != null;
  const shHits = hasShoot ? (a.task.redShot + a.task.greenShot) : 0;
  const shPct = shHits > 0 ? Math.round(100 * a.task.redShot / shHits) + '%R' : '–';
  box.innerHTML =
    `<div>R<b>${R.round}</b> t<b>${a.t}</b></div><div>scr <b style="color:${scr >= 0 ? '#4ce886' : '#ff6b7a'}">${scr >= 0 ? '+' : ''}${scr}</b> (${food}f/${pois}p)</div>` +
    (hasShoot ? `<div>shots <b style="color:#ffca76">${a.task.shots}</b> (${a.task.redShot}R/${a.task.greenShot}G ${shPct})</div><div>stun <b style="color:#38e8ff">${a.task.stuns}</b> · cgt <b style="color:#ff6b7a">${a.task.caught}</b></div>` : '') +
    `<div>wires <b style="color:#ffd84d">${wPct.toFixed(1)}%</b>${ws9 ? ` (${ws9.activeWires})` : ''}</div>` +
    `<div>Val <b style="color:#4ce886">+${vMax.toFixed(2)}</b>/<b style="color:#ff6b7a">${vMin.toFixed(2)}</b></div>` +
    (gl ? `<div>pGate <b style="color:#38e8ff">${gl.meanGate.toFixed(2)}</b></div><div>${mMax > 0.01 ? `MMP9 <b style="color:#ffc424">${mMax.toFixed(2)}</b>` : `novel <b>${gl.novel.toFixed(3)}</b>`}</div>` : '') +
    (morphLbl ? `<div style="grid-column:1/-1;color:#8a919c">body${morphLbl}</div>` : '');
  if (ws9 && ws9.nL > 0) {
    bars.innerHTML = Array.from(ws9.lamMat).map((v, i) =>
      `<div class="ws9Row"><span>lam ${i}</span><span class="ws9Bar"><i style="width:${(100 * v).toFixed(0)}%"></i></span><span>${(100 * v).toFixed(0)}%</span></div>`
    ).join('');
  } else {
    bars.innerHTML = '';
  }
}

function updateStretchBar() {
  const bar = $('stretchBar'), lbl = $('stretchStageLbl'), btn = $('btnNextStage');
  if (!bar) return;
  const show = st.src === 'glia:stretch';
  bar.style.display = show ? 'flex' : 'none';
  if (!show) return;
  const sc = st.run && st.run.stretch;
  const stage = sc ? sc.stage : 1;
  lbl.textContent = stage === 1 ? 'Stage 1: Embryo (Coarse 3-Zone)'
    : stage === 2 ? 'Stage 2: Mitosis (3→9 Stretch)'
    : stage === 3 ? 'Stage 3: Obj-Memory + Loom (L2a/L2b)'
    : 'Stage 4: 2-Eye Spatial Cortex (L2s)';
  lbl.style.color = stage === 1 ? '#38e8ff' : stage === 2 ? '#4ce886' : stage === 3 ? '#ffd84d' : '#ff66d9';
  if (btn) btn.disabled = !sc || stage >= 4;
}
/* ---------- live run: activity + glia + arena overlay ---------- */
function stopRun() {
  st.run = null; tv.act = null; tv.liveNet = null; tv.liveWs9 = null; tv.liveStretch = null; wv.rates = null;
  $('btnRun').textContent = '▶ Run brain'; $('btnRun').classList.remove('on'); $('runInfo').textContent = '';
  if (st.env === 'bug') drawIdleArena();
  updateStretchBar();
  updateGliaStats();
  tv.dirty = wv.dirty = true;
}
function startRun() {
  if (!st.model) return;
  const m = st.wmodel, { a, ws9, stretch } = spawnLiveAgent(0, null, false);
  st.run = { a, ws9, stretch, round: 1, flipped: false, act: new Float32Array(m.N), rates: new Float32Array(m.pops.length), ticks: 0, uiFrame: 0 };
  wv.rates = st.run.rates;
  if (m.sub) st.run.lact = new Float32Array(st.model.N);
  tv.act = st.run.lact || st.run.act;
  tv.liveNet = a.net;
  tv.liveWs9 = ws9;
  tv.liveStretch = stretch;
  setFrame(st.model.TT - 1); setPlay(false);
  $('btnRun').textContent = '⏸ Stop'; $('btnRun').classList.add('on');
  if (st.env === 'bug' && a.task) updateColorBadge(a.task.greenIsFood);
  updateStretchBar();
  updateGliaStats();
  tv.dirty = wv.dirty = true;
}
if ($('btnNextStage')) $('btnNextStage').onclick = () => {
  if (!st.run || !st.run.stretch) return;
  const sc = st.run.stretch;
  if (sc.stage < 4) { sc.jumpStage(sc.stage + 1); updateStretchBar(); tv.dirty = true; }
};
$('btnRun').onclick = () => { if (st.run) return stopRun(); startRun(); };
$('btnResetLife').onclick = () => { stopRun(); startRun(); };
$('btnFlip').onclick = () => {
  if (!st.run) { $('selTask').value = $('selTask').value === 'c1' ? 'c0' : 'c1'; drawIdleArena(); return; }
  const R = st.run; R.flipped = !R.flipped;
  if (R.a.task && typeof R.a.task.greenIsFood === 'boolean') {
    R.a.task.greenIsFood = !R.a.task.greenIsFood;
    updateColorBadge(R.a.task.greenIsFood);
  }
};
$('selMorph').onchange = () => { if (st.run) { stopRun(); startRun(); } };
$('selTask').onchange = () => {
  const wasRun = !!st.run;
  const needOut = isShootTask() ? 4 : 3;
  if (st.brain && st.brain.nOut !== needOut) { st.autoRun = wasRun; grow(); return; }
  if (wasRun) { stopRun(); startRun(); } else drawIdleArena();
};

function runStep() {
  const R = st.run, m = st.wmodel, sub = P.substeps;
  const maxSteps = Math.max(1, +($('selRunSpd') ? $('selRunSpd').value : 2));
  const cnt = new Float32Array(m.pops.length), tStart = performance.now();
  let a = R.a, steps = 0;
  for (let t = 0; t < maxSteps; t++) {
    if (a.net && a.net.outBias && a.net.outBias.length > 3) a.net.outBias[3] = 0;
    if (R.ws9 && GV) GV.preTickWs9(a.net, R.ws9);
    a.tick(net => { const sp = net.spiked; for (let i = 0; i < m.N; i++) { if (sp[i]) { R.act[i] = 1; cnt[m.popOfNode[i]]++; } } });
    if (R.ws9 && GV) GV.postTickWs9(a.net, R.ws9);
    if (R.stretch) R.stretch.postTick();
    for (let i = 0; i < m.N; i++) R.act[i] *= 0.6;
    R.ticks++; steps++;
    if (a.done) {
      const snap = GV ? GV.snapshotLife(a.net, R.ws9) : null;
      if (snap && R.stretch) snap.stretch = { globalTick: R.stretch.globalTick, l2Awake: R.stretch.l2Awake, s4Awake: R.stretch.s4Awake };
      R.round++;
      const nxt = spawnLiveAgent(R.round - 1, snap, R.flipped);
      R.a = a = nxt.a; R.ws9 = nxt.ws9; R.stretch = nxt.stretch;
      tv.liveNet = a.net; tv.liveWs9 = R.ws9; tv.liveStretch = R.stretch;
      if (st.env === 'bug' && a.task) updateColorBadge(a.task.greenIsFood);
    }
    if (t >= 1 && performance.now() - tStart > 10) break;
  }
  m.pops.forEach((p, k) => { const r = cnt[k] / (p.nodes.length * steps * sub); R.rates[k] = 0.85 * R.rates[k] + 0.15 * r; });
  if (R.lact) { const loc = m.regions[st.region].local; for (let i = 0; i < loc.length; i++) R.lact[i] = loc[i] >= 0 ? R.act[loc[i]] : 0; }
  // Draw live Bug arena mini-view
  if (st.env === 'bug' && a.task && a.task.render) {
    const cv = $('cvArena');
    if (cv.width !== a.task.width || cv.height !== a.task.height) { cv.width = a.task.width; cv.height = a.task.height; }
    a.task.render(cv.getContext('2d'), cv.width, cv.height, { showStats: false });
  }
  $('runInfo').textContent = `R${R.round} · tick ${a.t} · ${a.task.statusLine ? a.task.statusLine() : ''}`;
  R.uiFrame++;
  if (R.uiFrame % 4 === 0) { updateGliaStats(); if (R.stretch) updateStretchBar(); }
  if (R.uiFrame % 12 === 0 && st.selH) showInspector(st.selH);
  tv.actVer = (tv.actVer || 0) + 1; tv.dirty = wv.dirty = true;
}

/* ---------- main loop + keys ---------- */
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (st.playing && st.model) { const f = st.frame + dt * +$('selSpeed').value; if (f >= st.model.TT - 1) { setFrame(st.model.TT - 1); setPlay(false); } else setFrame(f); }
  if (st.run) runStep();
  if (st.view === 'tissue') tv.draw(); else wv.draw();
  requestAnimationFrame(loop);
}
document.addEventListener('keydown', e => { if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'range') return;
  if (e.key === ' ') { e.preventDefault(); setPlay(!st.playing); } else if (e.key === 'ArrowLeft') { e.preventDefault(); $('btnBack').click(); } else if (e.key === 'ArrowRight') { e.preventDefault(); $('btnFwd').click(); }
  else if (e.key === 'f' || e.key === 'F') cur().fit(); else if (e.key === 'w' || e.key === 'W') setView(st.view === 'tissue' ? 'wiring' : 'tissue');
  else if (e.key === '?' || e.key === 'h') $('btnHelp').click(); else if (e.key === 'Escape') { $('help').style.display = 'none'; tv.select(null); } });
$('btnHelp').onclick = () => { const h = $('help'); h.style.display = h.style.display === 'block' ? 'none' : 'block'; }; $('btnHelpClose').onclick = () => { $('help').style.display = 'none'; };
window.addEventListener('resize', () => { tv.dirty = wv.dirty = true; });

buildSrc();
if (hash.has('morph') && $('selMorph')) $('selMorph').value = hash.get('morph');
if (hash.has('task') && $('selTask')) $('selTask').value = hash.get('task');
if (hash.has('speed') && $('selRunSpd')) $('selRunSpd').value = hash.get('speed');
const want = hash.get('src') || (st.handoff ? 'arena' : 'glia:ws9');
const validWant = PRESETS.some(p => p[0] === want) || (want === 'arena' && st.handoff);
st.autoRun = hash.get('run') === '1';
setSource(validWant ? want : 'glia:ws9', hash.get('plan') || '');
if (hash.get('view') === 'wiring') setView('wiring');
if (!localStorage.getItem('spikingArena.viewerHelpSeen') && !hash.has('run')) { $('help').style.display = 'block'; try { localStorage.setItem('spikingArena.viewerHelpSeen', '1'); } catch (e) {} }
legend(); requestAnimationFrame(loop);
window.__viewer = { st, tv, wv, setFrame, setView, setSource, setPlay, setRegion, startRun, stopRun };
})();
