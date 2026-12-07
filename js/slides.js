// Slide builders (Analysis -> slide specs) and renderers (spec -> DOM).
// Spec: { kind, pal:{bg,fg,ac}, dur(ms), hold?, ...data }

export const PALS = {
  lime:  { bg: '#D7FF3C', fg: '#0E3B2E', ac: '#FF5FA2' },
  pink:  { bg: '#FF5FA2', fg: '#121212', ac: '#FFE45C' },
  cobalt:{ bg: '#2F3BEB', fg: '#F4EEDF', ac: '#FFE45C' },
  butter:{ bg: '#FFE45C', fg: '#141414', ac: '#FF5FA2' },
  plum:  { bg: '#2A0E2E', fg: '#FF6B1A', ac: '#7AF0C6' },
  mint:  { bg: '#7AF0C6', fg: '#0B1B3F', ac: '#FF6B1A' },
  ink:   { bg: '#121212', fg: '#FF5FA2', ac: '#D7FF3C' },
  cream: { bg: '#F4EEDF', fg: '#2F3BEB', ac: '#FF6B1A' },
  tang:  { bg: '#FF6B1A', fg: '#2A0E2E', ac: '#F4EEDF' },
  navy:  { bg: '#0B1B3F', fg: '#7AF0C6', ac: '#FFE45C' },
  forest:{ bg: '#0E3B2E', fg: '#D7FF3C', ac: '#FF6B1A' },
};
const SEQ = ['lime', 'pink', 'cobalt', 'butter', 'plum', 'mint', 'ink', 'cream', 'tang', 'navy', 'forest'];

/* ---------- helpers ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmt = n => Math.round(n).toLocaleString('en-US');
const compact = n => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 2).replace(/\.?0+$/, '') + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'K' : n >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K' : String(Math.round(n));
const hourLabel = h => (h % 12 === 0 ? 12 : h % 12) + (h < 12 ? 'AM' : 'PM');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SRC_NAME = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', aistudio: 'AI Studio' };
const sum = a => (a || []).reduce((x, y) => x + (+y || 0), 0);
const ymd = d => { const [, m, dd] = String(d).split('-').map(Number); return (MONTHS_LONG[m - 1] || '') + ' ' + dd; };
const lum = hex => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
export const darker = p => (lum(p.bg) < lum(p.fg) ? p.bg : p.fg);
export const lighter = p => (lum(p.bg) < lum(p.fg) ? p.fg : p.bg);
export function shade(hex, k = .72) {
  const c = [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * k));
  return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
}
const wc = s => String(s || '').trim().split(/\s+/).filter(Boolean).length;
export function minutesWithAI(s) { return Math.round((s.totals?.userWords || 0) / 40 + (s.totals?.assistantWords || 0) / 238); }

/* ---------- builders (Insight pool -> slide specs) ---------- */
const textDur = (s, base = 6000, per = 260, max = 14000) => Math.min(max, base + wc(s) * per);
const DUR = { intro: 7000, bigNumber: 7000, sources: 9500, bars: 8000, weekday: 8000, months: 8500, heatmap: 9000, rankList: 9000, quote: 8000, wall: 16000, texting: 12000, longPrompt: 13000, split: 8000, eras: 13000, timeline: 16000, archetype: 10000, wildcard: 7000 };
const argmax = a => a.reduce((b, v, i) => (v > a[b] ? i : b), 0);
const argmin = a => a.reduce((b, v, i) => (v < a[b] ? i : b), 0);
const num = v => (Number.isFinite(+v) ? +v : 0);
const lineOf = (L, id) => { const v = L?.[id]; if (!v) return {}; return typeof v === 'string' ? { line: v } : { kicker: v.kicker, line: v.line }; };
const pct = x => Math.round(num(x) * 100);
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const QUOTE_KICKERS = ['We need to talk about this one.', 'You really typed this. Out loud. To a computer.', 'The receipts.', 'Please sit down. Read it back.', 'Yes, this is really yours.', 'Verbatim. No edits. No mercy.', 'Exhibit A.'];
const PEOPLE = { crush: 'your crush', ex: 'your ex', partner: 'your partner', mom: 'your mom', dad: 'your dad', parents: 'your parents', boss: 'your boss', coworker: 'a coworker', professor: 'your professor', 'group chat': 'the group chat', friend: 'a friend', roommate: 'your roommate', landlord: 'your landlord', recruiter: 'a recruiter', match: 'a dating match', someone: 'someone' };
const pick = (o, ks) => Object.fromEntries(ks.filter(k => o?.[k] != null && o[k] !== '').map(k => [k, o[k]]));

// Per-id number slides. Reads insight.data first, then already-computed stats fields (no recomputation).
function bigFallback(id, s, d) {
  const t = s.totals || {}, f = d;
  switch (id) {
    case 'volume': return { kicker: 'This year you sent', value: d.value ?? t.userMessages, unit: 'messages to AI' };
    case 'wordsWritten': return { kicker: 'You typed', value: d.value ?? t.userWords, unit: 'words', small: d.novels >= .5 ? `about ${(+d.novels).toFixed(1)} novels` : '' };
    case 'trend': { const up = d.direction ? d.direction === 'up' : s.monthTrend?.h2vsh1 >= 1; const r = d.ratio || s.monthTrend?.h2vsh1 || 0; const x = up ? r : r ? 1 / r : 0; return { kicker: up ? 'Second half of the year' : 'First half of the year', value: +x.toFixed(1), decimals: 1, unit: up ? 'times busier than the first' : 'times busier than the second' }; }
    case 'streak': return { kicker: 'Your longest streak', value: d.days ?? s.longestStreak?.days, unit: 'days in a row', small: d.startLabel ? `${d.startLabel} to ${d.endLabel}` : '' };
    case 'busiestDay': return { kicker: 'Worst day · ' + (d.dateLabel || (s.busiestDay?.date ? ymd(s.busiestDay.date) : '')), value: d.messages ?? s.busiestDay?.messages, unit: 'messages in one day' };
    case 'longestConvo': return { kicker: 'Your longest conversation', value: d.messages ?? s.longestConversation?.messages, unit: 'messages. one chat.', small: d.title ?? s.longestConversation?.title };
    case 'longestPaste': return { kicker: 'Your biggest paste', value: d.words, unit: `words of ${d.kind || 'text'} in one message`, small: d.title };
    case 'manners': return d.thanks ? { kicker: 'You said thank you', value: d.thanks, unit: 'times' } : { kicker: 'You said please', value: d.please, unit: 'times' };
    case 'apologies': return { kicker: 'You apologised to a computer', value: d.count, unit: 'times' };
    case 'frustration': return d.again ? { kicker: 'You typed "again"', value: d.again, unit: 'times, give or take' } : { kicker: 'Messages in ALL CAPS', value: d.caps, unit: 'of them' };
    case 'shortPrompts': return { kicker: 'Prompts of three words or less', value: pct(d.share), unit: 'percent of everything you sent', suffix: '%' };
    case 'openers': return { kicker: 'Your favourite way to start', value: d.count, unit: 'times: "' + (d.phrase || '') + '…"' };
    case 'regenerations': return { kicker: 'You hit regenerate', value: d.count, unit: 'times' + (d.sourceLabel ? ` in ${d.sourceLabel}` : '') + ', hoping it would change its mind' };
    case 'codeBlocks': return { kicker: 'Code blocks you received', value: d.value, unit: 'of them. Did you read any?' };
    case 'cheating': return { kicker: 'Academic integrity report', value: d.count, unit: 'suspected incidents', example: d.examples?.[0]?.text };
    default: return { value: d.value, unit: d.unit };
  }
}

function toSpec(ins, A, cut) {
  const deep = cut === 'deep';
  const s = A.stats || {}, n = A.narrative || {}, L = n.lines || {}, d = ins.data || {}, id = ins.id;
  const ln = lineOf(L, id); if (!ln.line && d.line) ln.line = d.line; if (!ln.kicker && d.kicker) ln.kicker = d.kicker;
  const base = { id, kind: ins.kind, cut, dur: DUR[ins.kind] || 8000 };
  switch (ins.kind) {
    case 'intro': return { ...base, year: s.year, title: n.theme?.title || 'Your year with AI', tagline: n.theme?.tagline || '' };
    case 'bigNumber': {
      const f = bigFallback(id, s, d);
      if (!(num(f.value) > 0)) return null;
      const sp = { ...base, kicker: f.kicker || ln.kicker || '', value: num(f.value), unit: f.unit || '', small: f.small, decimals: f.decimals, suffix: f.suffix, line: ln.line || '' };
      if (id === 'cheating') { sp.variant = 'case'; sp.example = f.example; sp.dur = 10000; sp.kicker = 'Academic integrity report'; sp.unit = 'suspected incidents'; sp.small = ''; }
      return sp;
    }
    case 'sources': {
      const items = (d.providers || Object.entries(s.sources || {}).map(([k, v]) => ({ label: SRC_NAME[k] || k, conversations: v }))).filter(x => x.conversations > 0).map(x => ({ name: x.label, count: x.conversations }));
      const models = (d.models || d.topModels || s.topModels || []).filter(m => m.model && m.messages > 0).slice(0, Math.min(deep ? 5 : 4, items.length > 1 ? Math.max(2, 7 - items.length) : 9)).map(m => ({ model: m.model, messages: m.messages }));
      if (!items.length && !models.length) return null;
      let mode = d.mode || (items.length > 1 ? 'multi' : models.length > 1 ? 'models' : 'loyal');
      if (items.length > 1) mode = 'multi';
      const prov = d.provider || items[0]?.name || '';
      if (d.mode === 'loyal' || (items.length === 1 && models.length <= 1)) models.length = 0;
      const sp = { ...base, mode, items, models, provider: prov, line: ln.line || '', dur: deep ? 11000 : 9500 };
      if (mode === 'multi') sp.kicker = ln.kicker || 'You saw all of these. Same year.';
      else if (mode === 'models') { sp.kicker = ln.kicker || `All ${prov}. Different models.`; }
      else { sp.kicker = ln.kicker || 'Ride or die'; sp.months = d.monthsActive; sp.chats = items[0]?.count; sp.dur = 8000; }
      return sp;
    }
    case 'bars': {
      const v = d.values || d.byHour || s.byHour || [];
      if (!(sum(v) > 0)) return null;
      const pk = d.peakIndex ?? s.peakHour ?? argmax(v);
      const share = d.lateShare ?? s.lateNight?.share;
      const late = id === 'nightOwl' && share > .1;
      return { ...base, kicker: id === 'nightOwl' ? 'The hour you were up' : 'You were most active at', values: v, peak: pk, hero: hourLabel(pk),
        labels: v.map((_, i) => hourLabel(i).replace('AM', 'a').replace('PM', 'p')), labelOn: v.map((_, i) => i === pk || (i % 6 === 0 && Math.abs(i - pk) > 1)),
        sub: late ? `${pct(share)}% of your messages landed between midnight and 5AM. Go to bed.` : '', line: ln.line || '', dur: deep ? 9000 : 8000 };
    }
    case 'weekday': {
      const v = d.values || d.byWeekday || s.byWeekday || [];
      if (v.length !== 7 || !(sum(v) > 0)) return null;
      const pk = d.peakIndex ?? argmax(v), lo = d.lowIndex ?? argmin(v), tot = sum(v);
      return { ...base, kicker: 'Your day', values: v, peak: pk, low: lo, hero: WEEKDAYS[pk], labels: WEEKDAYS.map(x => x.slice(0, 3)), labelOn: v.map(() => true),
        sub: `${Math.round(v[pk] / tot * 100)}% of your messages landed on a ${WEEKDAYS[pk]}. ${WEEKDAYS[lo]} got the leftovers.`, line: ln.line || '' };
    }
    case 'months': {
      const v = d.values || d.byMonth || s.byMonth || [];
      if (v.length !== 12 || !(sum(v) > 0)) return null;
      const pk = d.peakIndex ?? argmax(v), lo = d.lowIndex ?? argmin(v);
      return { ...base, kicker: 'Your biggest month', values: v, peak: pk, low: lo, hero: MONTHS_LONG[pk], labels: MONTHS, labelOn: v.map(() => true), lowTag: true,
        sub: `${fmt(v[pk])} messages in ${MONTHS_LONG[pk]}. Just ${fmt(v[lo])} in ${MONTHS_LONG[lo]}.`, line: ln.line || '' };
    }
    case 'heatmap': {
      const m = d.grid || s.byWeekdayHour;
      if (!Array.isArray(m) || m.length !== 7 || !(sum(m.map(sum)) > 0)) return null;
      let bd = d.peak?.weekday ?? 0, bh = d.peak?.hour ?? 0, bv = -1; if (!d.peak) m.forEach((r, i) => r.forEach((x, h) => { if (x > bv) { bv = x; bd = i; bh = h; } }));
      return { ...base, kicker: 'Your week, hour by hour', matrix: m, levels: d.levels, hero: WEEKDAYS[bd], hero2: hourLabel(bh), line: ln.line || '' };
    }
    case 'rankList': {
      const subOf = x => {
        const parts = [];
        if (x.chats > 0) parts.push(`${fmt(x.chats)} chats`);
        if (x.messages > 0) parts.push(`${fmt(x.messages)} messages`);
        if (x.share > 0) parts.push(`${x.share < .01 ? '<1' : Math.round(x.share * 100)}% of your year`);
        if (deep && x.minutes >= 60) parts.push(`\u2248 ${Math.round(x.minutes / 60)} hours`);
        return parts.join(' \u00b7 ');
      };
      const find = x => (A.topics || []).find(q => String(q.label).toLowerCase() === String(x.label).toLowerCase()) || {};
      let items;
      if (id === 'categories') items = (d.items || A.categories || []).slice(0, 5).map(c => ({ label: c.name || c.label, ...c, sub: subOf(c) || (c.share != null ? `${pct(c.share)}% of your chats` : ''), line: '' }));
      else items = (d.items || n.topTopics || []).slice(0, 5).map(x => { const tp = { ...find(x), ...x }; return { label: x.label, line: x.line || '', share: tp.share, sub: subOf(tp) || (tp.months > 1 ? `Across ${tp.months} months` : '') }; });
      items = items.filter(x => x.label);
      if (!items.length) return null;
      const mx = Math.max(...items.map(x => x.share || 0), 0);
      items.forEach(x => { x.bar = mx > 0 && x.share > 0 ? x.share / mx : 0; });
      return { ...base, kicker: id === 'categories' ? 'The shape of your year' : 'What you actually talked about', items, dur: deep ? 12500 : 9000 };
    }
    case 'quote': {
      const q = (n.quotes || []).find(x => x.id === d.quoteId) || {};
      if (!d.text) return null;
      const meta = [d.ts ? new Date(d.ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '', SRC_NAME[String(d.convId || '').split(':')[0]] || ''].filter(Boolean).join('  ·  ');
      return { ...base, kicker: '', text: d.text, meta, setup: q.setup || d.setup || '', roast: q.roast || d.roast || '', dur: deep ? 9500 : 8500 };
    }
    case 'wall': {
      const r = s.rudeness || {};
      const inst = d.instances || r.instances || [];
      const count = d.count ?? r.count ?? inst.length;
      if (!(count > 0)) return null;
      return { ...base, kicker: ln.kicker || 'We need to talk about how you treat your coworkers.', instances: inst, count, perThousand: d.perThousand ?? r.perThousand, topPhrases: d.topPhrases || r.topPhrases || [], thanksAfter: d.thanksAfter ?? r.thanksAfter ?? 0, line: ln.line || '', dur: deep ? 16000 : 14000, hold: false };
    }
    case 'texting': {
      const t = s.texting || {};
      const chats = d.chats ?? t.chats, inst = d.instances || t.instances || [], people = (d.people || t.people || []).filter(p => p.count > 0).slice(0, deep ? 7 : 5);
      if (!(chats > 0)) return null;
      const ex = d.example || inst.find(x => x.text && x.text.length > 25) || inst[0];
      return { ...base, kicker: ln.kicker || 'Let us talk about your love life.', chats, count: d.count ?? t.count, people, example: ex, line: ln.line || '' };
    }
    case 'longPrompt': {
      const p = { ...(s.longestPrompt || {}), ...d };
      if (!p.text || !(p.words > 0)) return null;
      return { ...base, kicker: ln.kicker || 'Your longest prompt', words: p.words, text: p.text, date: p.date, line: ln.line || '' };
    }
    case 'split': {
      const novelsOf = (n) => (n >= 1 ? `${n >= 10 ? Math.round(n) : (+n).toFixed(1)} novels` : `${Math.round(n * 100)}% of a novel`);
      const t = s.totals || {};
      let sp;
      if (id === 'weekend' && s.weekend) {
        const w = s.weekend;
        sp = { kicker: 'Weekdays vs weekends', a: { value: (d.weekdayAvgPerDay ?? w.weekdayAvgPerDay ?? 0).toFixed(1), label: 'messages on an average weekday', n: d.weekdayAvgPerDay ?? w.weekdayAvgPerDay }, b: { value: (d.weekendAvgPerDay ?? w.weekendAvgPerDay ?? 0).toFixed(1), label: 'on an average weekend day', n: d.weekendAvgPerDay ?? w.weekendAvgPerDay } };
      } else if (id === 'thanksAfter') {
        const r = s.rudeness || {};
        sp = { kicker: 'Then, the plot twist', a: { value: fmt(d.count ?? r.count ?? 0), label: 'times you were rude', n: d.count ?? r.count }, b: { value: fmt(d.thanksAfter ?? r.thanksAfter ?? 0), label: 'times you said thanks right after', n: d.thanksAfter ?? r.thanksAfter } };
      } else {
        if (!(s.ratio > 0 && t.userWords > 0)) return null;
        sp = { kicker: 'Who talked more', a: { value: compact(t.userWords), label: `words you wrote \u00b7 ${novelsOf(d.userNovels ?? t.userWords / 90000)}`, n: t.userWords }, b: { value: compact(t.assistantWords), label: `words it wrote back \u00b7 ${novelsOf(d.assistantNovels ?? t.assistantWords / 90000)}`, n: t.assistantWords }, mult: s.ratio };
      }
      const A1 = d.a ?? sp.a, B1 = d.b ?? sp.b;
      if (!(num(A1.n ?? parseFloat(A1.value)) > 0) || !(num(B1.n ?? parseFloat(B1.value)) > 0)) return null;
      return { ...base, ...sp, a: A1, b: B1, line: ln.line || '' };
    }
    case 'text': {
      let body = d.body || d.text || ln.line, kicker = ln.kicker || d.kicker, big = false;
      if (id === 'overview') { body = n.overview?.long || n.overview?.short || body; kicker = 'The big picture (we have notes)'; }
      else if (id === 'prediction') { body = n.prediction?.line || body; kicker = 'Our 2027 prediction'; }
      else if (id === 'outro') { body = n.outro?.line || body; kicker = 'Okay. Deep breath.'; big = true; }
      else if (id === 'firstChat') { const fc = d.title ? d : s.firstChat; kicker = 'Where it started'; body = [fc?.title ? `Your first chat of the year: "${fc.title}."` : '', ln.line].filter(Boolean).join(' '); }
      if (!body) return null;
      return { ...base, kicker: kicker || '', body, big, dur: textDur(body, 5000, 300, 14000) };
    }
    case 'eras': {
      let eras = (d.eras || n.eras || []).slice(0, 4);
      if (!eras.length && A.months?.length >= 3) {
        const mo = A.months, k = Math.min(4, mo.length), step = mo.length / k;
        eras = Array.from({ length: k }, (_, i) => { const m = mo[Math.floor(i * step)]; const mi = +String(m.month).slice(5, 7) - 1; return { months: MONTHS[mi] || m.month, name: m.themes?.[0] || m.shift || '', line: m.summary || m.shift || '' }; }).filter(e => e.name && e.line);
      }
      if (eras.length < 2) return null;
      return { ...base, kicker: 'Your year, in eras', eras };
    }
    case 'timeline': {
      let tl = (d.items || n.growth?.timeline || (A.months || []).filter(m => m.learned).map(m => ({ month: m.month, learned: m.learned }))).filter(x => x.learned);
      if (!tl.length && !n.growth?.line) return null;
      if (!deep && tl.length > 3) tl = [tl[0], tl[Math.floor(tl.length / 2)], tl[tl.length - 1]];
      return { ...base, kicker: 'Okay, the nice part. What you learned', items: tl.map(x => ({ month: +String(x.month).slice(5, 7) - 1, learned: x.learned })), line: d.line || n.growth?.line || '', dur: deep ? 16000 : 10000 };
    }
    case 'archetype': {
      const a = { ...(n.archetype || {}), ...(d.name ? d : {}) };
      if (!a.name) return null;
      const ru = d.runnerUp?.name || A.archetypePick?.runnerUp?.name || '';
      const rarity = d.rarity || A.archetypePick?.rarity || a.rarity || null;
      return { ...base, name: a.name, rarity: rarity?.tier ? rarity : null, tagline: a.tagline || '', line: a.line || ln.line || '', roast: a.roast || '', runnerUp: deep ? ru : '', dur: deep ? 11500 : 10000 };
    }
    case 'wildcard': {
      const w = (n.wildcards || []).find(x => x.id === id) || {};
      const big = d.big || w.big, line = d.line || w.line || ln.line;
      if (!big || !line) return null;
      return { ...base, kicker: d.kicker || w.kicker || ln.kicker || '', big: String(big), line };
    }
    case 'summary': return { ...base, kind: 'summary', analysis: A, dur: 10000, hold: true };
    default: return null;
  }
}

export async function buildStory(a, cut) {
  const { buildInsights, selectInsights } = await import('./insights.js');
  const pool = a.insights ?? buildInsights({ ...a, quoteCandidates: a.quotes, archetype: a.archetypePick });
  const picked = selectInsights(pool, { cut, sparse: !!a.sparse, vetoes: a.narrative?.vetoes || [] });
  const out = [];
  for (const ins of picked) {
    let sp = null;
    try { sp = toSpec(ins, a, cut); } catch (e) { console.warn('slide failed', ins.id, e); }
    if (sp) out.push(sp);
  }
  if (!out.some(x => x.kind === 'intro') && a.stats?.year) out.unshift(toSpec({ id: 'intro', kind: 'intro', data: {} }, a, cut));
  if (!out.some(x => x.kind === 'summary')) out.push(toSpec({ id: 'summary', kind: 'summary', data: {} }, a, cut));
  // palettes: cycle, never the same twice in a row; special slides get fixed palettes
  let k = 0, prev = null;
  out.forEach(sp => {
    const fixed = sp.kind === 'wall' ? 'butter' : sp.kind === 'summary' ? 'butter' : sp.variant === 'case' ? 'cream' : null;
    let name = fixed || SEQ[k++ % SEQ.length];
    if (!fixed && name === prev) name = SEQ[k++ % SEQ.length];
    sp.pal = PALS[name]; prev = name;
  });
  let qk = 0;
  out.forEach(sp => { if (sp.kind === 'quote') sp.kicker = QUOTE_KICKERS[qk++ % QUOTE_KICKERS.length]; });
  return out;
}
export const buildQuick = a => buildStory(a, 'quick');
export const buildDeep = a => buildStory(a, 'deep');
export const totalMs = slides => slides.filter(s => !s.hold).reduce((x, s) => x + s.dur, 0);
export const estMinutes = slides => Math.max(1, Math.round(totalMs(slides) * 1.35 / 60000));

/* ---------- shapes ---------- */
function star(n = 12, r1 = 50, r2 = 33) {
  const p = [];
  for (let i = 0; i < n * 2; i++) { const r = i % 2 ? r2 : r1, an = Math.PI * i / n - Math.PI / 2; p.push((50 + r * Math.cos(an)).toFixed(1) + ',' + (50 + r * Math.sin(an)).toFixed(1)); }
  return `<polygon points="${p.join(' ')}"/>`;
}
const SHAPES = {
  circle: ['0 0 100 100', '<circle cx="50" cy="50" r="50"/>'],
  half: ['0 0 100 50', '<path d="M0 50A50 50 0 0 1 100 50Z"/>'],
  star: ['0 0 100 100', star(12, 50, 34)],
  star8: ['0 0 100 100', star(8, 50, 24)],
  stripes: ['0 0 100 100', '<rect y="0" width="100" height="15"/><rect y="28" width="100" height="15"/><rect y="56" width="100" height="15"/><rect y="84" width="100" height="15"/>'],
  plus: ['0 0 100 100', '<polygon points="35,0 65,0 65,35 100,35 100,65 65,65 65,100 35,100 35,65 0,65 0,35 35,35"/>'],
  squiggle: ['0 0 100 30', '<path d="M0 15Q12.5 -8 25 15T50 15T75 15T100 15" fill="none" stroke="currentColor" stroke-width="9"/>'],
  block: ['0 0 100 100', '<rect width="100" height="100"/>'],
};
function sh(name, pos, o = {}) {
  const [vb, body] = SHAPES[name];
  const [, , vw, vh] = vb.split(' ').map(Number);
  const w = pos.w, h = pos.h ?? w * vh / vw;
  const st = ['left', 'right', 'top', 'bottom'].filter(k => pos[k] != null).map(k => `${k}:${pos[k]}cqw`).join(';');
  return `<div class="shape a ${o.enter || 'pop'}" style="${st};width:${w}cqw;height:${h}cqw;color:var(--${o.c || 'ac'});--d:${o.d || 0}ms" aria-hidden="true"><svg class="${o.idle ? 'idle-' + o.idle : ''}" viewBox="${vb}" width="100%" height="100%" fill="currentColor">${body}</svg></div>`;
}
const words = (text, d = 0, step = 70) => String(text || '').split(/\s+/).filter(Boolean).map((w, i) => `<span class="wd a slam" style="--d:${d + i * step}ms">${esc(w)}</span>`).join(' ');
const kicker = (t, d = 0) => `<div class="kicker a rise" style="--d:${d}ms">${esc(t)}</div>`;

/* ---------- renderers (HTML) ---------- */
const TIERS = { Common: { bg: '#F4EEDF', fg: '#121212' }, Uncommon: { bg: '#7AF0C6', fg: '#0B1B3F' }, Rare: { bg: '#2F3BEB', fg: '#F4EEDF' }, Epic: { bg: '#FF5FA2', fg: '#121212' }, Legendary: { bg: '#FFE45C', fg: '#141414' } };
export const rarityLine = r => { const p = +r.percent; const ps = (p < 1 ? p.toFixed(1) : Number.isInteger(p) ? String(p) : p.toFixed(1)).replace(/\.0$/, ''); return r.tier === 'Common' ? `${ps}% of people are this. You're the default setting.` : `Only ${ps}% of people get this.`; };
const badge = (r, d = 0, cls = '') => r ? `<span class="tier ${cls} a stampIn" style="background:${(TIERS[r.tier] || TIERS.Common).bg};color:${(TIERS[r.tier] || TIERS.Common).fg};--d:${d}ms">${r.tier === 'Legendary' ? '<svg viewBox="0 0 100 100" class="idle-spin" fill="currentColor">' + star(8, 50, 24) + '</svg>' : ''}${esc(r.tier)}</span>` : '';
const R = {};
R.intro = s => `
  ${sh('circle', { w: 80, right: -34, bottom: -34 }, { enter: 'fromR', d: 200, idle: 'drift' })}
  <div class="pad">
    ${kicker('Unwrapped  ·  Your year with AI')}
    <div class="yr fit1 a slam" data-max="40" style="--d:150ms">${esc(s.year)}</div>
    <div class="fit title" data-max="19" style="flex:1 1 0">${words(s.title, 500, 110)}</div>
    <div class="body a rise tag" style="--d:1700ms">${esc(s.tagline)}</div>
  </div>`;

R.bigNumber = s => {
  if (s.variant === 'case') return `
  <div class="casebar a fromT" style="--d:100ms"><span>Case file</span><span>No. ${String(fmt(s.value)).replace(/\D/g, '').padStart(4, '0').slice(-4)}</span></div>
  <div class="pad">
    ${kicker(s.kicker, 200)}
    <div class="grow-mid">
      <div class="num fit1 a slam" data-max="46" data-num="${s.value}" style="--d:300ms">${fmt(s.value)}</div>
      <div class="unit a rise" style="--d:1000ms">${esc(s.unit)}</div>
      <div class="stampbox a stampIn" style="--d:2200ms"><span class="fit1" data-max="14">Suspected</span></div>
      ${s.example ? `<div class="exhibit a rise" style="--d:3600ms"><b>Exhibit A</b><span>&ldquo;${esc(s.example)}&rdquo;</span></div>` : ''}
    </div>
    <div class="body a rise" style="--d:${s.example ? 4600 : 3600}ms">${esc(s.line)}</div>
  </div>`;
  return `
  ${[sh('circle', { w: 44, right: -12, top: 17 }, { enter: 'fromR', d: 300 }), sh('star', { w: 40, right: -8, top: 18 }, { enter: 'spinIn', d: 300, idle: 'spin' }), sh('half', { w: 52, right: -2, top: 25 }, { enter: 'fromT', d: 300 })][String(s.kicker).length % 3]}
  ${sh('block', { w: 100, h: 3, left: 0, bottom: 38 }, { enter: 'fromL', d: 700 })}
  <div class="pad">
    ${kicker(s.kicker)}
    <div class="grow-mid">
      <div class="num fit1 a slam" data-max="46" data-num="${s.value}" data-dec="${s.decimals || 0}" data-suf="${esc(s.suffix || '')}" style="--d:200ms">${fmt(s.value)}${esc(s.suffix || '')}</div>
      <div class="unit a rise" style="--d:900ms">${esc(s.unit)}</div>
      ${s.small ? `<div class="small a rise" style="--d:1100ms">&ldquo;${esc(s.small)}&rdquo;</div>` : ''}
    </div>
    <div class="body bigline a rise" style="--d:1500ms">${esc(s.line)}</div>
  </div>`;
};

const tagPos = (i, n) => i < 2 ? 'left:0' : i > n - 3 ? 'right:0' : `left:${(i + .5) / n * 100}%;transform:translateX(-50%)`;
function barsHTML(s) {
  const v = s.values, n = v.length, mx = Math.max(...v, 1), pk = s.peak;
  const cols = v.map((x, i) => `<i class="bar a growY${i === pk ? ' pk' : ''}" style="height:${Math.max(2, x / mx * 100)}%;--d:${300 + i * (n > 12 ? 28 : 70)}ms"></i>`).join('');
  const lab = v.map((_, i) => `<span class="${s.labelOn[i] ? 'on' : ''}${i === pk ? ' pkl' : ''}">${esc(s.labels[i])}</span>`).join('');
  const t0 = 300 + n * (n > 12 ? 28 : 70) + 400;
  const tag = (i, cls, d) => `<div class="ptag ${cls} a pop" style="${tagPos(i, n)};bottom:calc(${Math.max(2, v[i] / mx * 100)}% + 1.6cqw);--d:${d}ms">${fmt(v[i])}</div>`;
  return `
  ${sh('star8', { w: 26, right: -6, top: 16 }, { enter: 'spinIn', d: 200, idle: 'spin' })}
  <div class="pad">
    ${kicker(s.kicker)}
    <div class="fit1 hero a slam" data-max="${n === 24 ? 30 : 26}" style="--d:150ms">${esc(s.hero)}</div>
    <div class="plotwrap">
      <div class="plot" style="grid-template-columns:repeat(${n},1fr)">${cols}${tag(pk, '', t0)}${s.lowTag && s.low !== pk ? tag(s.low, 'low', t0 + 300) : ''}</div>
      <div class="axis" style="grid-template-columns:repeat(${n},1fr)">${lab}</div>
    </div>
    ${s.sub ? `<div class="sub a rise" style="--d:1300ms">${esc(s.sub)}</div>` : ''}
    <div class="body a rise" style="--d:1800ms">${esc(s.line)}</div>
  </div>`;
}
R.bars = barsHTML; R.weekday = barsHTML; R.months = barsHTML;

R.heatmap = s => {
  const m = s.matrix, mx = Math.max(...m.flat(), 1);
  const lvl = v => v <= 0 ? 0 : Math.min(4, 1 + Math.floor(Math.sqrt(v / mx) * 4 - .0001));
  const cells = m.map((r, d) => r.map((v, h) => `<i class="hc l${s.levels?.[d]?.[h] ?? lvl(v)} a fadeA" style="--d:${300 + h * 45 + d * 25}ms"></i>`).join('')).join('');
  const dl = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  return `
  ${sh('plus', { w: 14, right: 5, top: 15 }, { enter: 'spinIn', d: 200, idle: 'spin' })}
  <div class="pad">
    ${kicker(s.kicker)}
    <div class="heroes"><div class="fit1 hero a slam" data-max="30" style="--d:150ms">${esc(s.hero)}</div><div class="fit1 hero h2 a slam" data-max="30" style="--d:400ms">${esc(s.hero2)}</div></div>
    <div class="heatwrap">
      <div class="heatgrid"><div class="hdays">${dl.map(x => `<span>${x}</span>`).join('')}</div><div class="heat">${cells}</div></div>
      <div class="hhours"><span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>11p</span></div>
      <div class="legend"><span>less</span>${[0, 1, 2, 3, 4].map(l => `<i class="hc l${l}"></i>`).join('')}<span>more</span></div>
    </div>
    <div class="sub a rise" style="--d:2600ms">Your hottest hour of the whole week.</div>
    <div class="body a rise" style="--d:3000ms">${esc(s.line)}</div>
  </div>`;
};

R.rankList = s => {
  const it = s.items, n = it.length;
  return `
  <div class="pad">
    ${kicker(s.kicker)}
    <div class="ranks">${it.map((x, i) => {
      const d = 300 + i * 650;
      return `<div class="row r${i === 0 ? 1 : 0} a rise" style="--d:${d}ms">
        <span class="rk">${i + 1}</span>
        <div class="rt"><div class="fit1 lb" data-max="${i === 0 ? 15 : 8.5}">${esc(x.label)}</div>
          ${x.bar > 0 ? `<div class="rbar"><i class="a growX" style="width:${Math.max(3, x.bar * 100)}%;--d:${d + 350}ms"></i></div>` : ''}
          ${x.sub ? `<div class="rsub">${esc(x.sub)}</div>` : ''}
          ${x.line ? `<div class="ln">${esc(x.line)}</div>` : ''}</div></div>`;
    }).join('')}</div>
  </div>`;
};

R.quote = s => `
  ${sh('block', { w: 2.4, h: 178, left: 0, top: 0 }, { enter: 'fromT', d: 100 })}
  <div class="pad">
    ${kicker(s.kicker)}
    <div class="qwrap">
      <div class="fit q" data-max="13" style="flex:1 1 0">${words('“' + s.text + '”', 250, 55)}</div>
      <div class="meta a rise" style="--d:${Math.min(2200, 250 + wc(s.text) * 55 + 300)}ms">${esc(s.meta)}</div>
    </div>
    <div class="after">
      <div class="setup a rise" style="--d:3000ms">${esc(s.setup)}</div>
      <div class="roast a slam" style="--d:3700ms">${esc(s.roast)}</div>
    </div>
  </div>`;

R.archetype = s => {
  const nm = String(s.name || '').split(/\s+/).filter(Boolean);
  let k = 0;
  const name = nm.map(w => `<span class="aw">${[...w].map(ch => `<span class="lt a pop" style="--d:${1250 + (k++) * 65}ms">${esc(ch)}</span>`).join('')}</span>`).join(' ');
  const end = 1250 + k * 65;
  return `
  ${sh('star', { w: 62, right: -18, bottom: 14 }, { enter: 'spinIn', d: end - 200, idle: 'spin' })}
  <div class="wipe a wipeA" aria-hidden="true"></div>
  <div class="pad">
    ${kicker('Brace yourself. Your AI personality is…')}
    <div class="fit arch" data-max="30" style="flex:1 1 0" aria-label="${esc(s.name)}">${name}</div>
    ${s.tagline ? `<div class="unit tagl a rise" style="--d:${end + 150}ms">${esc(s.tagline)}</div>` : ''}
    ${s.rarity ? `<div class="rarrow">${badge(s.rarity, end + 500)}<span class="rartxt a rise" style="--d:${end + 900}ms">${esc(rarityLine(s.rarity))}</span></div>` : ''}
    <div class="body a rise" style="--d:${end + 1400}ms">${esc(s.line)}</div>
    <div class="roast small-roast a slam" style="--d:${end + 2400}ms">${esc(s.roast)}</div>
    ${s.runnerUp ? `<div class="runner a rise" style="--d:${end + 3400}ms">Runner-up: ${esc(s.runnerUp)}</div>` : ''}
  </div>`;
};

R.split = s => {
  const na = +(s.a.n ?? parseFloat(String(s.a.value).replace(/,/g, ''))) || 1, nb = +(s.b.n ?? parseFloat(String(s.b.value).replace(/,/g, ''))) || 1;
  const share = Math.max(.4, Math.min(.52, na / (na + nb)));
  return `
  <div class="splitA a fromT" style="--d:100ms;flex:${share}">
    <div class="splitin"><div class="kicker">${esc(s.kicker)}</div>
      <div class="num fit1" data-max="34" style="margin-top:auto">${esc(s.a.value)}</div><div class="unit">${esc(s.a.label)}</div></div>
  </div>
  <div class="splitB a fromB" style="--d:500ms;flex:${1 - share}">
    <div class="splitin"><div class="num fit1" data-max="30">${esc(s.b.value)}</div><div class="unit">${esc(s.b.label)}</div>
      <div class="body" style="margin-top:3cqw">${esc(s.line)}</div></div>
  </div>
  ${s.mult ? `<div class="stamp a pop" style="--d:1200ms;top:calc(${share * 100}% - 12cqw)">&times;${s.mult >= 10 ? Math.round(s.mult) : s.mult.toFixed(1)}</div>` : ''}`;
};

R.eras = s => `
  ${sh('plus', { w: 11, right: 6, bottom: 3 }, { enter: 'spinIn', d: 200, idle: 'spin' })}
  <div class="pad">
    ${kicker(s.kicker)}
    <div class="eras">${s.eras.map((e, i) => `
      <div class="era a fromL" style="--d:${500 + i * 1500}ms">
        <div class="em">${esc(e.months)}</div>
        <div class="en fit1" data-max="11">${esc(e.name)}</div>
        <div class="el">${esc(e.line)}</div>
      </div>`).join('')}</div>
  </div>`;

R.text = s => {
  const sents = String(s.body).match(/[^.!?]+[.!?]+["')”]*\s*|[^.!?]+$/g) || [s.body];
  const per = Math.min(1600, Math.max(700, (s.dur - 3000) / sents.length));
  const w = wc(s.body), mx = s.big ? 14 : w <= 14 ? 11.5 : w <= 28 ? 8.6 : w <= 50 ? 7 : 5.8;
  return `
  ${sh(s.big ? 'circle' : 'half', { w: s.big ? 70 : 50, right: s.big ? -22 : -6, bottom: s.big ? -22 : -1 }, { enter: s.big ? 'fromR' : 'fromB', d: 200 })}
  <div class="pad">
    ${kicker(s.kicker)}
    <div class="fit txt${s.big ? ' txtbig' : ''}" data-max="${mx}" style="flex:1 1 0">${sents.map((t, i) => `<span class="sent a rise" style="--d:${500 + i * per}ms">${esc(t.trim())} </span>`).join('')}</div>
  </div>`;
};

R.sources = s => {
  if (s.mode === 'loyal') return `
  ${sh('star', { w: 40, right: -10, top: 8 }, { enter: 'spinIn', d: 300, idle: 'spin' })}
  <div class="pad">
    ${kicker(s.kicker)}
    <div class="grow-mid">
      <div class="num fit1 a slam" data-max="46" style="--d:200ms">100%</div>
      <div class="fit1 loyal a slam" data-max="30" style="--d:600ms">${esc(s.provider)}</div>
      <div class="unit a rise" style="--d:1200ms">${s.chats ? fmt(s.chats) + ' chats. ' : ''}${s.months ? s.months + ' months. ' : ''}One AI.</div>
    </div>
    <div class="body bigline a rise" style="--d:1700ms">${esc(s.line || "Didn't even open another tab.")}</div>
  </div>`;
  const tot = sum(s.items.map(i => i.count)), mt = sum(s.models.map(m => m.messages));
  const hs = s.items.map(i => Math.max(.14, i.count / tot)), hsum = sum(hs);
  const top = s.mode === 'multi'
    ? `<div class="srcs">${s.items.map((it, i) => `
      <div class="src s${i % 3} a growX" style="flex:${(hs[i] / hsum).toFixed(3)};--d:${300 + i * 350}ms">
        <span class="sn fit1" data-max="${s.items.length > 3 ? 8.5 : 11}">${esc(it.name)}</span><span class="sc">${fmt(it.count)} chats</span>
      </div>`).join('')}</div>` : '';
  const mods = s.models.length ? `<div class="mods ${s.mode === 'models' ? 'big' : ''}"><div class="mh">${s.mode === 'models' ? 'Models you used' : 'Top models'}</div>${s.models.map((m, i) => `
      <div class="mrow a rise" style="--d:${900 + i * 250}ms"><span class="mn fit1" data-max="${s.mode === 'models' ? 7 : 5.2}">${esc(m.model)}</span>
      <i class="mbar"><b class="a growX" style="width:${Math.max(4, m.messages / s.models[0].messages * 100)}%;--d:${1100 + i * 250}ms"></b></i>
      <span class="mc">${Math.round(m.messages / (mt || 1) * 100)}%</span></div>`).join('')}</div>` : '';
  return `
  <div class="pad">
    ${kicker(s.kicker)}
    ${top}${mods}
    <div class="body a rise" style="--d:${1200 + s.models.length * 250}ms">${esc(s.line)}</div>
  </div>`;
};

R.wall = s => `<div class="wallhost"></div>`;

R.texting = s => {
  const n = s.people.length, c0 = 2200, step = 400, t1 = c0 + n * step + 500;
  return `
  ${sh('half', { w: 46, right: -4, bottom: -1 }, { enter: 'fromB', d: 200 })}
  <div class="pad">
    ${kicker(s.kicker)}
    <div class="grow-tx">
      <div class="num fit1 a slam" data-max="26" data-num="${s.chats}" style="--d:500ms">${fmt(s.chats)}</div>
      <div class="unit a rise" style="--d:1200ms">chats where a robot wrote to a human for you</div>
    </div>
    <div class="chips">${s.people.map((p, i) => `<span class="chip a pop" style="--d:${c0 + i * step}ms">${esc(PEOPLE[p.label] || p.label)} <b>&times;${fmt(p.count)}</b></span>`).join('')}</div>
    ${s.example ? `<div class="excerpt a rise" style="--d:${t1}ms"><div class="fit q2" data-max="8" style="flex:1 1 0">&ldquo;${esc(s.example.text)}&rdquo;</div><span>to ${esc(PEOPLE[s.example.person] || s.example.person || 'someone')}</span></div>` : ''}
    <div class="roast a slam" style="--d:${t1 + 2400}ms">${esc(s.line)}</div>
  </div>`;
};

R.longPrompt = s => `
  <div class="pad">
    ${kicker(s.kicker)}
    <div class="lpn"><div class="num fit1 a slam" data-max="40" data-num="${s.words}" style="--d:300ms">${fmt(s.words)}</div><div class="unit a rise" style="--d:1000ms">words. in one message.</div></div>
    <div class="tele a rise" style="--d:1400ms"><div class="teleIn">${esc(s.text)}</div></div>
    <div class="roast a slam" style="--d:${Math.max(6500, s.dur - 4500)}ms">${esc(s.line)}</div>
  </div>`;

R.timeline = s => {
  const n = s.items.length, span = s.dur * .62, per = Math.min(900, span / Math.max(1, n));
  const mx = n <= 3 ? 12 : n <= 6 ? 8.6 : n <= 9 ? 6.4 : 5.2;
  return `
  <div class="pad">
    ${kicker(s.kicker)}
    <div class="tl">${s.items.map((x, i) => `
      <div class="tlr a fromL" style="--d:${700 + i * per}ms"><span class="tlm">${MONTHS[x.month] || ''}</span><div class="fit tlt" data-max="${mx}">${esc(x.learned)}</div></div>`).join('')}</div>
    ${s.line ? `<div class="tlend a slam" style="--d:${700 + n * per + 700}ms">${esc(s.line)}</div>` : ''}
  </div>`;
};

R.wildcard = s => `
  ${sh('star8', { w: 60, right: -16, top: 10 }, { enter: 'spinIn', d: 200, idle: 'spin' })}
  <div class="pad">
    ${kicker(s.kicker || 'Wait, one more thing')}
    <div class="fit wbig a slam" data-max="40" style="flex:1 1 0;--d:300ms">${esc(s.big)}</div>
    <div class="body bigline a rise" style="--d:1300ms">${esc(s.line)}</div>
  </div>`;

R.summary = s => {
  const a = s.analysis, st = a.stats || {}, n = a.narrative || {}, t = st.totals || {};
  const topics = (n.topTopics || []).slice(0, 5);
  return `
  <div class="pad sumpad">
    <div class="card">
      <div class="crow"><b>UNWRAPPED</b><b>${esc(st.year)}</b></div>
      <div class="fit ctitle a slam" data-max="19" style="flex:1.1 1 0;--d:100ms">${esc(n.theme?.title || '')}</div>
      <div class="carch a growX" style="--d:500ms"><span>Your AI personality ${badge(a.archetypePick?.rarity || n.archetype?.rarity, 900, 'sm')}</span><div class="fit" data-max="9.5" style="height:11cqw">${esc(n.archetype?.name || '')}</div></div>
      <ol class="ctop">${topics.map((x, i) => `<li class="a rise" style="--d:${800 + i * 140}ms"><i>${i + 1}</i><span>${esc(x.label)}</span></li>`).join('')}</ol>
      <div class="cstats a rise" style="--d:1600ms">
        <div><b>${fmt(t.userMessages || 0)}</b><span>messages</span></div>
        <div><b class="fit1" data-max="6.5">${esc(st.topModels?.[0]?.model || '—')}</b><span>top model</span></div>
        <div><b>${fmt(minutesWithAI(st))}</b><span>minutes with AI</span></div>
      </div>
    </div>
    <div class="acts a rise" style="--d:2000ms">
      <button class="btn solid" data-act="download">Download image</button>
      <button class="btn" data-act="again">Watch again</button>
      <button class="btn" data-act="other"></button>
    </div>
  </div>`;
};

/* ---------- fit text ---------- */
export function fitEl(e, W) {
  const max = (parseFloat(e.dataset.max) || 10) * W / 100, min = Math.max(9, max * .12);
  const oneLine = e.classList.contains('fit1');
  const over = () => (!oneLine && e.scrollHeight > e.clientHeight + 1) || e.scrollWidth > e.clientWidth + 1;
  e.style.fontSize = max + 'px';
  if (!over()) return;
  let lo = min, hi = max;
  for (let i = 0; i < 12; i++) { const mid = (lo + hi) / 2; e.style.fontSize = mid + 'px'; over() ? hi = mid : lo = mid; }
  e.style.fontSize = lo + 'px';
}
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const easeOut = x => 1 - Math.pow(1 - x, 4);

/* ---------- renderSlide ---------- */
export function renderSlide(spec, host, ctx = {}) {
  const el = document.createElement('div');
  const p = spec.pal;
  el.className = `slide k-${spec.kind}${spec.variant ? ' v-' + spec.variant : ''} measuring`;
  el.style.cssText = `--bg:${p.bg};--fg:${p.fg};--ac:${p.ac};--dk:${darker(p)};--lt:${lighter(p)}`;
  el.innerHTML = R[spec.kind](spec);
  host.replaceChildren(el);
  const W = host.clientWidth || 360;
  el.querySelectorAll('.fit, .fit1').forEach(e => fitEl(e, W));
  const ticks = [];
  el.querySelectorAll('[data-num]').forEach(e => {
    const v = +e.dataset.num, dec = +e.dataset.dec || 0, suf = e.dataset.suf || '', d0 = 350, dur = 1500;
    const f = x => (dec ? x.toFixed(dec) : fmt(x)) + suf;
    e.textContent = f(v);
    if (reduced()) return;
    e.textContent = f(0);
    ticks.push(t => { const k = Math.max(0, Math.min(1, (t - d0) / dur)); e.textContent = f(v * easeOut(k)); });
  });
  if (spec.kind === 'longPrompt') {
    const box = el.querySelector('.tele'), inner = el.querySelector('.teleIn');
    const dist = Math.max(0, inner.scrollHeight - box.clientHeight + 8);
    if (dist > 0 && !reduced()) { inner.style.setProperty('--dist', dist + 'px'); inner.style.animation = `tele ${Math.max(3000, spec.dur - 6500)}ms linear 2200ms both`; }
  }
  if (spec.kind === 'summary') {
    el.querySelectorAll('[data-act]').forEach(b => {
      if (b.dataset.act === 'other') b.textContent = ctx.otherLabel || 'Watch the other cut';
      b.addEventListener('click', ev => { ev.stopPropagation(); ctx.actions?.[b.dataset.act]?.(); });
    });
  }
  el.classList.remove('measuring');
  const h = { el, tick: t => ticks.forEach(f => f(t)) };
  if (spec.kind === 'wall') {
    let wall = null, dead = false, wasPaused = false;
    const pal = { bg: p.bg, fg: p.fg, accents: [PALS.pink.bg, PALS.mint.bg, PALS.tang.bg, PALS.cobalt.bg, '#FFFFFF'] };
    h.enter = async () => {
      try {
        const { mountWall } = await import('./wall.js');
        if (dead) return;
        wall = mountWall(el.querySelector('.wallhost'), { instances: spec.instances, count: spec.count, perThousand: spec.perThousand, topPhrases: spec.topPhrases, thanksAfter: spec.thanksAfter, kicker: spec.kicker, line: spec.line, palette: pal, durationMs: spec.dur, reducedMotion: reduced() });
        wall.play?.();
        if (wasPaused) wall.pause?.();
      } catch (e) { console.warn('wall failed', e); el.querySelector('.wallhost').innerHTML = `<div class="pad"><div class="num fit1" data-max="46">${fmt(spec.count)}</div><div class="unit">times you were rude to a computer.</div><div class="body">${esc(spec.line)}</div></div>`; el.querySelectorAll('.fit1').forEach(x => fitEl(x, W)); }
    };
    h.pause = () => { wasPaused = true; wall?.pause?.(); };
    h.resume = () => { wasPaused = false; wall?.resume?.(); };
    h.leave = () => { dead = true; try { wall?.destroy?.(); } catch {} wall = null; };
  }
  return h;
}

/* ---------- summary card -> canvas ---------- */
export function drawSummaryCard(canvas, a) {
  const W = 1080, H = 1920, p = PALS.butter, st = a.stats || {}, n = a.narrative || {}, t = st.totals || {};
  canvas.width = W; canvas.height = H;
  const c = canvas.getContext('2d');
  const font = (w, px) => { c.font = `${w} ${px}px Archivo, "Arial Narrow", sans-serif`; };
  const stretch = v => { if ('fontStretch' in c) c.fontStretch = v; };
  const body = px => { c.font = `600 ${px}px "Instrument Sans", Arial, sans-serif`; stretch('normal'); };
  c.fillStyle = p.bg; c.fillRect(0, 0, W, H);
  c.fillStyle = p.ac; c.beginPath(); c.arc(W - 60, 150, 190, 0, Math.PI * 2); c.fill();
  c.fillStyle = p.fg;
  const M = 80;
  font(800, 40); stretch('expanded'); c.textAlign = 'left'; c.fillText('UNWRAPPED', M, 120);
  c.textAlign = 'right'; c.fillText(String(st.year || ''), W - M, 120); c.textAlign = 'left';
  function fitBlock(text, x, y, w, h, maxPx, weight, stretchV, lh = .92) {
    const T = String(text).toUpperCase();
    let px = maxPx, lines = [];
    for (; px > 16; px -= 2) {
      font(weight, px); stretch(stretchV);
      lines = []; let cur = '';
      for (const wd of T.split(/\s+/)) { const tr = cur ? cur + ' ' + wd : wd; if (c.measureText(tr).width > w && cur) { lines.push(cur); cur = wd; } else cur = tr; }
      lines.push(cur);
      if (lines.length * px * lh <= h && lines.every(l => c.measureText(l).width <= w)) break;
    }
    lines.forEach((l, i) => c.fillText(l, x, y + px * .86 + i * px * lh));
  }
  fitBlock(n.theme?.title || 'Your year with AI', M, 220, W - 2 * M, 480, 150, 900, 'condensed', .9);
  const ay = 740; c.fillStyle = p.ac; c.fillRect(M, ay, W - 2 * M, 250);
  c.fillStyle = p.fg; body(30); c.fillText('YOUR AI PERSONALITY', M + 34, ay + 58);
  fitBlock(n.archetype?.name || '', M + 34, ay + 78, W - 2 * M - 68, 150, 120, 900, 'condensed', .95);
  const rr = a.archetypePick?.rarity || n.archetype?.rarity;
  if (rr?.tier) {
    const tc = TIERS[rr.tier] || TIERS.Common, label = rr.tier.toUpperCase();
    font(900, 34); stretch('expanded');
    const bw = c.measureText(label).width + 48;
    c.fillStyle = tc.bg; c.fillRect(W - M - bw, ay - 62, bw, 62); c.fillStyle = tc.fg; c.textAlign = 'center'; c.fillText(label, W - M - bw / 2, ay - 18); c.textAlign = 'left'; c.fillStyle = p.fg;
  }
  let y = 1080; c.fillStyle = p.fg; c.fillRect(M, y - 20, W - 2 * M, 8);
  (n.topTopics || []).slice(0, 5).forEach((tp, i) => {
    font(900, 64); stretch('condensed'); c.fillText(String(i + 1), M, y + 70 + i * 96);
    let px = 60; font(800, px); stretch('condensed');
    const txt = String(tp.label).toUpperCase();
    while (c.measureText(txt).width > W - 2 * M - 90 && px > 24) { px -= 2; font(800, px); }
    c.fillText(txt, M + 90, y + 70 + i * 96);
  });
  y = 1610; c.fillRect(M, y, W - 2 * M, 8);
  const cols = [[fmt(t.userMessages || 0), 'messages'], [st.topModels?.[0]?.model || '—', 'top model'], [fmt(minutesWithAI(st)), 'minutes with AI']];
  const cw = (W - 2 * M) / 3;
  cols.forEach(([v, l], i) => {
    let px = 78; font(900, px); stretch('condensed');
    while (c.measureText(v).width > cw - 24 && px > 24) { px -= 2; font(900, px); }
    c.fillText(v, M + i * cw, y + 110);
    body(30); c.fillText(l.toUpperCase(), M + i * cw, y + 160);
  });
  body(28); c.fillText('unwrapped — your year with AI', M, H - 70);
}
export { SRC_NAME };
