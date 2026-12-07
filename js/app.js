// Screens + wiring. Parsers/pipeline are imported lazily so the demo works regardless.
import { buildQuick, buildDeep, drawSummaryCard, SRC_NAME, fmt, estMinutes } from './slides.js';
import { playStory } from './story.js';

const $ = (s, r = document) => r.querySelector(s);
const KEY = 'unwrapped.openrouter_key';
const THEMES = { landing: 'lime', setup: 'cream', proc: 'ink', pick: 'pink' };
const state = { files: [], convs: [], year: null, analysis: null, story: null, cut: null, ctrl: null };

function show(name) {
  document.querySelectorAll('.screen').forEach(s => { s.hidden = s.id !== 's-' + name; });
  document.body.dataset.theme = THEMES[name] || 'lime';
  document.body.classList.remove('in-story');
  window.scrollTo(0, 0);
  const h = document.querySelector(`#s-${name} [tabindex="-1"]`); h?.focus({ preventScroll: true });
}
const showErr = (id, msg) => { const e = $(id); e.hidden = !msg; e.textContent = msg || ''; };

/* ---------- landing / file ingestion ---------- */
async function entriesToFiles(items) {
  const out = [];
  const walk = async (entry, path = '') => {
    if (entry.isFile) {
      const f = await new Promise((res, rej) => entry.file(res, rej));
      try { Object.defineProperty(f, 'webkitRelativePath', { value: path + f.name }); } catch {}
      out.push(f);
    } else if (entry.isDirectory) {
      const rd = entry.createReader();
      let batch;
      do { batch = await new Promise((res, rej) => rd.readEntries(res, rej)); for (const e of batch) await walk(e, path + entry.name + '/'); } while (batch.length);
    }
  };
  const ents = [...items].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
  for (const e of ents) await walk(e);
  return out;
}

async function handleFiles(files) {
  files = [...files];
  if (!files.length) return;
  showErr('#landing-err', '');
  $('#drop-t').textContent = 'Reading your chats…';
  $('#drop').classList.add('busy');
  try {
    const { parseFiles } = await import('./parsers.js');
    const res = await parseFiles(files);
    const convs = Array.isArray(res) ? res : (res?.conversations || []);
    if (!convs.length) { const e = new Error('empty'); e.warn = res?.warnings?.[0]; throw e; }
    state.files = files; state.convs = convs; state.detected = res?.detected; state.warnings = res?.warnings || [];
    initSetup();
    show('setup');
  } catch (err) {
    console.error(err);
    showErr('#landing-err', err.message === 'empty'
      ? (err.warn ? err.warn + ' ' : '') + "Try the zip straight from your export email, or pick the whole folder."
      : 'Something went wrong reading those files: ' + (err.message || err));
  } finally {
    $('#drop-t').textContent = 'Drop your exports here';
    $('#drop').classList.remove('busy');
  }
}

const drop = $('#drop');
['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', async e => {
  const items = e.dataTransfer.items;
  let files = [];
  try { if (items?.length && items[0].webkitGetAsEntry) files = await entriesToFiles(items); } catch {}
  if (!files.length) files = [...e.dataTransfer.files];
  handleFiles(files);
});
$('#pick-files').onclick = () => $('#in-files').click();
$('#pick-folder').onclick = () => $('#in-folder').click();
$('#in-files').onchange = e => { handleFiles(e.target.files); e.target.value = ''; };
$('#in-folder').onchange = e => { handleFiles(e.target.files); e.target.value = ''; };

/* ---------- setup ---------- */
function yearsOf(convs) {
  const m = new Map();
  convs.forEach(c => { const y = new Date(c.createdAt).getFullYear(); m.set(y, (m.get(y) || 0) + 1); });
  return m;
}
function renderDetect() {
  const el = $('#detect'); if (!el) return;
  const det = Array.isArray(state.detected?.formats) && state.detected.formats.length ? state.detected.formats : state.detected, rows = [];
  const label = x => SRC_NAME[x] || x;
  if (Array.isArray(det)) det.forEach(x => {
    const nm = x.source ? label(x.source) : 'Unknown format';
    const cnt = x.chats ?? x.count ?? x.conversations ?? 0;
    rows.push(`${x.file ? x.file + ' \u00b7 ' : ''}${nm} \u00b7 ${fmt(cnt)} chats${x.confidence != null && (x.confidence === 'low' || x.confidence < .6 || !x.source) ? ' (best guess)' : ''}`);
  });
  else if (det && typeof det === 'object') Object.entries(det).forEach(([k, v]) => { if (v > 0) rows.push(`${label(k)} \u00b7 ${fmt(typeof v === 'object' ? (v.chats ?? v.count ?? 0) : v)} chats${v?.guess ? ' (best guess)' : ''}`); });
  const warns = (state.warnings || []).slice(0, 4);
  el.innerHTML = rows.map(r => `<li>${esc(r)}</li>`).join('') + warns.map(w => `<li class="warn">${esc(w)}</li>`).join('');
  el.hidden = !el.innerHTML;
}
const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let estToken = 0;
function initSetup() {
  const ys = yearsOf(state.convs);
  const sorted = [...ys.keys()].sort((a, b) => b - a);
  const best = [...ys.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
  $('#year').innerHTML = sorted.map(y => `<option value="${y}" ${y === best ? 'selected' : ''}>${y} (${fmt(ys.get(y))} chats)</option>`).join('');
  state.year = best;
  $('#key').value = localStorage.getItem(KEY) || '';
  refreshSetup();
}
function refreshSetup() {
  state.year = +$('#year').value;
  const inYear = state.convs.filter(c => new Date(c.createdAt).getFullYear() === state.year);
  const counts = {};
  inYear.forEach(c => counts[c.source] = (counts[c.source] || 0) + 1);
  const found = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  renderDetect();
  $('#found').innerHTML = found.length
    ? found.map(([k, v]) => `<li><b>${fmt(v)}</b><span>${SRC_NAME[k] || k} chats</span></li>`).join('')
    : '<li><b>0</b><span>chats in this year</span></li>';
  updateEstimate();
}
async function updateEstimate() {
  const tok = ++estToken, el = $('#est');
  el.textContent = 'Estimating…';
  try {
    const { estimatePlan } = await import('./pipeline.js');
    const p = estimatePlan(state.convs, { year: state.year });
    if (tok !== estToken) return;
    const usd = $('#premium').checked ? (p.estUsdPremium ?? p.estUsd + 0.02) : p.estUsd;
    state.sparse = !!p.sparse;
    el.innerHTML = `Estimated cost: <b>~$${usd < 0.01 ? '0.01' : usd.toFixed(2)}</b> &middot; ${fmt(p.convs)} chats sorted, ${fmt(p.deepReadCount)} read closely`;
  } catch (e) { console.warn(e); if (tok === estToken) el.textContent = 'Estimated cost: a few cents.'; }
}
$('#year').onchange = refreshSetup;
$('#premium').onchange = updateEstimate;
$('#forget').onclick = () => { localStorage.removeItem(KEY); $('#key').value = ''; $('#key').focus(); };
$('#setup-back').onclick = () => show('landing');
$('#pick-back').onclick = () => { state.analysis = null; history.replaceState(null, '', location.pathname); show('landing'); };

$('#go').onclick = async () => {
  const key = $('#key').value.trim();
  if (!key) { showErr('#setup-err', 'Paste an OpenRouter API key first, or make the free stats-only version.'); $('#key').focus(); return; }
  showErr('#setup-err', '');
  localStorage.setItem(KEY, key);
  await runWithPipeline(key);
};
$('#free').onclick = async () => {
  showErr('#setup-err', '');
  try {
    const { buildLocalOnlyAnalysis } = await import('./pipeline.js');
    state.analysis = buildLocalOnlyAnalysis(state.convs, { year: state.year });
    setupPick();
  } catch (e) { console.error(e); showErr('#setup-err', 'Could not build the free version: ' + (e.message || e)); }
};

/* ---------- processing ---------- */
const STAGES = { parse: 'Reading ##N## chats…', triage: 'Sorting the chaos…', select: 'Sorting the chaos\u2026', months: 'Going month by month\u2026', extract: 'Reading the juicy ones…', synth: 'Writing your roast…', done: 'Done. Brace yourself.' };
const WEIGHT = { parse: [0, .05], triage: [.05, .35], select: [.35, .4], extract: [.4, .7], months: [.7, .82], synth: [.82, .99], done: [1, 1] };
function starPoints() { const p = []; for (let i = 0; i < 24; i++) { const r = i % 2 ? 30 : 50, a = Math.PI * i / 12; p.push((50 + r * Math.cos(a)).toFixed(1) + ',' + (50 + r * Math.sin(a)).toFixed(1)); } return p.join(' '); }
$('#pstar').setAttribute('points', starPoints());

async function runWithPipeline(key) {
  show('proc');
  const inYear = state.convs.filter(c => new Date(c.createdAt).getFullYear() === state.year).length;
  const label = $('.stagelabel'), fill = $('#pfill'), cost = $('#pcost');
  const setP = pct => { fill.style.transform = `scaleX(${pct})`; $('.pbar').setAttribute('aria-valuenow', Math.round(pct * 100)); };
  label.textContent = STAGES.parse.replace('##N##', fmt(inYear)); setP(.02); cost.textContent = '$0.000';
  const ctrl = state.ctrl = new AbortController();
  try {
    const { runPipeline } = await import('./pipeline.js');
    const a = await runPipeline({
      conversations: state.convs, apiKey: key, year: state.year, premium: $('#premium').checked, signal: ctrl.signal,
      onProgress: p => {
        const st = p.stage || 'parse', w = WEIGHT[st] || [0, 1];
        label.textContent = (STAGES[st] || p.message || 'Working…').replace('##N##', fmt(inYear));
        const frac = p.total ? Math.min(1, p.done / p.total) : 0;
        setP(w[0] + (w[1] - w[0]) * frac);
        const usd = p.cost?.usd ?? p.usd; if (usd != null) cost.textContent = '$' + usd.toFixed(3);
      },
    });
    state.analysis = a;
    setupPick();
  } catch (e) {
    if (ctrl.signal.aborted) { show('setup'); return; }
    console.error(e);
    const why = e.status === 401 || e.status === 403 ? 'OpenRouter rejected that API key. Check it and try again.'
      : e.status === 402 ? 'Your OpenRouter account is out of credit.'
      : e.status === 429 ? 'OpenRouter is rate-limiting us. Wait a minute and try again.'
      : 'The pipeline failed: ' + (e.message || e);
    show('setup'); showErr('#setup-err', why + ' You can try again, or make the free version.');
  }
}
$('#cancel').onclick = () => { state.ctrl?.abort(); show('setup'); };

/* ---------- pick + story ---------- */
let quick = [], deep = [];
async function setupPick() {
  show('pick');
  try { [quick, deep] = await Promise.all([buildQuick(state.analysis), buildDeep(state.analysis)]); }
  catch (e) { console.error(e); quick = []; deep = []; }
  const sparse = !!state.analysis.sparse;
  $('#cut-quick-n').textContent = `${estMinutes(quick)} min`;
  $('#cut-deep-n').textContent = `${estMinutes(deep)} min`;
  $('#cut-quick-d').textContent = sparse ? `${quick.length} slides. Short, because you gave us a short year.` : `${quick.length} slides. The greatest hits. Mildly humiliating.`;
  $('#cut-deep').hidden = sparse;
  $('.cuts').classList.toggle('one', sparse);
  $('#cut-deep-d').textContent = `${deep.length} slides. Every receipt, every era, every 3AM.`;
}
async function fontsReady() {
  try { await Promise.race([Promise.all([document.fonts.load('900 48px Archivo'), document.fonts.load('800 48px Archivo'), document.fonts.load('600 16px "Instrument Sans"')]), new Promise(r => setTimeout(r, 1800))]); } catch {}
}
async function startStory(cut) {
  await fontsReady();
  state.cut = cut;
  document.body.classList.add('in-story');
  const slides = cut === 'quick' ? quick : deep;
  const actions = {
    download: downloadCard,
    again: () => { state.story?.destroy(); startStory(cut); },
    other: () => { state.story?.destroy(); startStory(cut === 'quick' ? 'deep' : 'quick'); },
  };
  state.story = playStory({
    host: $('#story'), slides, ctx: { actions, otherLabel: cut === 'quick' ? 'Watch the deep cut' : 'Watch the quick cut' },
    onExit: () => show('pick'), onEnd: () => {},
  });
}
$('#cut-quick').onclick = () => startStory('quick');
$('#cut-deep').onclick = () => startStory('deep');

async function downloadCard() {
  await fontsReady();
  const cv = document.createElement('canvas');
  drawSummaryCard(cv, state.analysis);
  cv.toBlob(b => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b); a.download = `unwrapped-${state.analysis.stats?.year || ''}.png`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, 'image/png');
}

/* ---------- boot ---------- */
(async function boot() {
  const q = new URLSearchParams(location.search);
  if (q.get('demo')) {
    try {
      state.analysis = await (await fetch('data/demo-analysis.json')).json();
      await setupPick();
      const s = q.get('slide'), c = q.get('cut');
      if (c) { await startStory(c); if (s) state.story.goto(+s); }
    } catch (e) { console.error(e); show('landing'); showErr('#landing-err', 'Could not load the demo: ' + e.message); }
  } else show('landing');
  window.__unwrapped = state;
})();
