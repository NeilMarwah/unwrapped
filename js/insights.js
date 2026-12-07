// Insight pool: the adaptivity engine (ARCHITECTURE §5.5, §5.9, §5.11, §5.13).
// buildInsights({stats, categories, topics, months, quoteCandidates, archetype, narrative?}) -> Insight[]
// selectInsights(insights, {cut, sparse, vetoes}) -> ordered Insight[]
//
// Interpretation notes (spec ambiguities, simplest choice):
//  - Core insights get score 1 (their table score is "—"); `core:true` + `cuts` decide inclusion.
//  - overview / eras / prediction are core but deep-only (cuts:['deep']). Without a narrative they use local
//    fallbacks (a stat sentence / months-based eras / a canned prediction) so data is never empty.
//  - Quotes: one insight per narrative.quotes pick (else top diverse candidates), ids q1..qN, group 'quote'.
//    Quick takes the first 3, Deep up to 7, sparse 2. Wildcards (w1..) group 'wild': Quick best 1, Deep all.
//  - `force:true` marks force-includes (rudeWall count>=20, texting chats>=5, cheating count>=200): they bypass
//    score thresholds and group caps in both cuts.
//  - Growth: Quick/sparse slice data.items to 3, Deep keeps all. Items come from narrative.growth.timeline,
//    else months[].learned, else a local fallback (stats.monthFirstWords: first-seen title word per month).
//  - Group caps: Quick/sparse 1 per group, Deep 2 (wild: Quick 1 / Deep 6). If a cut ends below its (soft) minimum,
//    the Quick threshold relaxes 0.3 -> 0.15, then group caps +1 (Deep threshold stays 0.2).
//  - Quotes are interleaved after act-3..5 slides (preferring act 4 "behavior" slides), never adjacent.
//  - No filler: an optional insight whose real score is below its threshold (Quick >=0.15 after relaxation,
//    Deep >=0.2) is never included. A thin pool simply yields a shorter cut; min is a soft target
//    (Deep ~20, Quick ~12, sparse ~8). LLM wildcards (score 0.7) outrank weak stats when filling.
//  - Per-insight `data` carries everything the slide renders; narrative.lines[id] is copied to data.line/kicker.

export const CUT_TARGETS = {
  // min is SOFT: it only triggers threshold/cap relaxation; the cut may end shorter (no padding).
  quick: { min: 12, max: 18 },
  deep: { min: 20, max: 34 },
  sparse: { min: 8, max: 11 },
};

// ARCHITECTURE §5.14: families stop the same joke repeating (groups only stop exact duplicates).
export const FAMILY_OF = {
  rudeWall: 'hostility', thanksAfter: 'hostility', apologies: 'hostility', manners: 'hostility', frustration: 'hostility',
  texting: 'texting', cheating: 'school',
  nightOwl: 'time', peakTime: 'time', weekday: 'time', weekend: 'time', months: 'time', trend: 'time', heatmap: 'time', streak: 'time', busiestDay: 'time',
  shortPrompts: 'prompting', openers: 'prompting', longPrompt: 'prompting', longestPaste: 'prompting', regenerations: 'prompting', ratio: 'prompting',
  volume: 'volume', codeBlocks: 'volume', longestConvo: 'volume',
  intro: 'intro', sources: 'models', topTopics: 'topics', categories: 'topics', firstChat: 'first', overview: 'overview',
  eras: 'eras', archetype: 'archetype', growth: 'growth', prediction: 'prediction', summary: 'summary',
};
// Families that are subject to per-cut caps (the six theme families; everything else is one-off).
export const CAPPED_FAMILIES = new Set(['hostility', 'texting', 'school', 'time', 'prompting', 'volume']);
export const familyCap = (family, mode) => (family === 'time' && mode === 'deep' ? 4 : mode === 'deep' ? 3 : 2);

/** Family of a quote from its candidate tags (first match wins). */
export function quoteFamily(tags = []) {
  const t = new Set(tags || []);
  if (t.has('texting')) return 'texting';
  if (t.has('cheating')) return 'school';
  if (['rude', 'caps', 'accusation', 'swear'].some((x) => t.has(x))) return 'hostility';
  if (t.has('existential') || t.has('cringe')) return 'existential';
  if (['begging', 'chaos', 'bro'].some((x) => t.has(x))) return 'prompting';
  if (t.has('proud')) return 'proud';
  return 'misc';
}
const monthOfTs = (ts) => (ts ? `${new Date(ts).getFullYear()}-${new Date(ts).getMonth()}` : '');

/**
 * Order quote picks so the first 3 (Quick) span families (<=1 hostility, distinct chats and months where
 * possible) and the first 7 (Deep) have <=2 per family (hostility <=2). Narrative picks come first; when one
 * violates, the next-best pool candidate from an under-used family is swapped in (no setup/roast).
 */
export function arrangeQuotes(picks, pool = [], max = 8) {
  const seen = new Set(picks.map((p) => p.cand.id));
  const reserve = [...pool].filter((q) => q && q.text && !seen.has(q.id))
    .sort((a, b) => ((b.tags || []).includes('cringe') - (a.tags || []).includes('cringe')) || b.score - a.score)
    .map((cand) => ({ cand }));
  const seq = [...picks, ...reserve];
  const out = [];
  const used = new Set();
  const fam = (p) => quoteFamily(p.cand.tags);
  const count = (f) => out.filter((p) => fam(p) === f).length;
  const tryPass = (until, { famMax, distinctConv, distinctMonth, hostMax }) => {
    for (const p of seq) {
      if (out.length >= until) break;
      if (used.has(p.cand.id)) continue;
      const f = fam(p);
      if (count(f) >= famMax) continue;
      if (f === 'hostility' && count('hostility') >= hostMax) continue;
      if (distinctConv && out.some((o) => o.cand.convId && o.cand.convId === p.cand.convId)) continue;
      if (distinctMonth && p.cand.ts && out.some((o) => monthOfTs(o.cand.ts) === monthOfTs(p.cand.ts))) continue;
      used.add(p.cand.id);
      out.push(p);
    }
  };
  // Quick prefix
  tryPass(3, { famMax: 1, distinctConv: true, distinctMonth: true, hostMax: 1 });
  tryPass(3, { famMax: 1, distinctConv: true, distinctMonth: false, hostMax: 1 });
  tryPass(3, { famMax: 2, distinctConv: true, distinctMonth: false, hostMax: 1 });
  tryPass(3, { famMax: 2, distinctConv: false, distinctMonth: false, hostMax: 1 });
  // Deep: widen gradually
  tryPass(7, { famMax: 1, distinctConv: true, distinctMonth: false, hostMax: 2 });
  tryPass(7, { famMax: 2, distinctConv: true, distinctMonth: false, hostMax: 2 });
  tryPass(7, { famMax: 2, distinctConv: false, distinctMonth: false, hostMax: 2 });
  // Remaining (Deep spillover): keep it diverse, no more than 2 per family.
  tryPass(max, { famMax: 2, distinctConv: false, distinctMonth: false, hostMax: 2 });
  return out;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const PROVIDERS = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', aistudio: 'AI Studio' };

const c01 = (x) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0);
const r2 = (x) => Math.round(x * 100) / 100;
const fmt = (x) => Math.round(x).toLocaleString('en-US');
const pct = (x) => `${Math.round(x * 100)}%`;
const hourLabel = (h) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'am' : 'pm'}`;
const trunc = (s, n = 200) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);
const argmax = (a) => a.reduce((b, v, i) => (v > a[b] ? i : b), 0);
const sum = (a) => a.reduce((x, y) => x + y, 0);
const monthIdx = (ym) => Number(String(ym).slice(5, 7)) - 1;

function evenSample(list, n) {
  if (list.length <= n) return list;
  return Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]);
}
function niceDate(key) {
  if (!key) return '';
  const [y, m, d] = key.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}
function dateKeyOf(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function activeSpan(byMonth) {
  const idx = byMonth.map((n, i) => (n > 0 ? i : -1)).filter((i) => i >= 0);
  return idx.length ? [idx[0], idx[idx.length - 1]] : [0, 0];
}

// ---------- builders ----------

export function buildInsights({ stats, categories = [], topics = [], months = [], quoteCandidates = [], archetype = null, narrative = null } = {}) {
  if (!stats) return [];
  const out = [];
  const lines = narrative?.lines || {};
  const total = stats.totals.userMessages;
  const activeDays = stats.totals.activeDays || 0;
  const avgActiveDay = activeDays ? total / activeDays : 0;

  const add = (id, kind, act, group, score, cuts, data, facts, opts = {}) => {
    const line = lines[id];
    const ex = line && (typeof line === 'string' ? { line } : { kicker: line.kicker, line: line.line });
    out.push({
      id, kind, act, group, family: opts.family || FAMILY_OF[id] || id, core: !!opts.core, score: r2(c01(opts.core ? 1 : score)), cuts, force: !!opts.force,
      data: data && ex ? { ...data, ...Object.fromEntries(Object.entries(ex).filter(([, v]) => v)) } : data,
      facts: trunc(facts),
    });
  };
  const BOTH = ['quick', 'deep'];
  const DEEP = ['deep'];

  // --- act 1
  add('intro', 'intro', 1, 'intro', 1, BOTH, {
    year: stats.year, conversations: stats.totals.conversations, activeDays, userMessages: total,
    firstDate: stats.firstChat?.date || '', lastDate: stats.lastChat?.date || '',
  }, `${stats.year}: ${fmt(stats.totals.conversations)} chats over ${fmt(activeDays)} active days.`, { core: true });

  add('volume', 'bigNumber', 1, 'volume', 1, BOTH, {
    value: total, perActiveDay: r2(avgActiveDay), conversations: stats.totals.conversations,
    assistantMessages: stats.totals.assistantMessages, userWords: stats.totals.userWords,
  }, `${fmt(total)} messages sent, ${fmt(stats.totals.conversations)} chats, ${fmt(activeDays)} active days (${r2(avgActiveDay)}/day).`, { core: true });

  // sources: multi | models | loyal (§5.11)
  {
    const provs = Object.entries(stats.sources).filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1]);
    const provTotal = sum(provs.map(([, c]) => c)) || 1;
    const providers = provs.map(([source, conversations]) => ({ source, label: PROVIDERS[source] || source, conversations, share: r2(conversations / provTotal) }));
    const modelTotal = sum(stats.topModels.map((m) => m.messages)) || 1;
    const models = stats.topModels.map((m) => ({ model: m.model, messages: m.messages, share: r2(m.messages / modelTotal) }));
    const mode = providers.length >= 2 ? 'multi' : models.length >= 2 ? 'models' : 'loyal';
    const [from, to] = activeSpan(stats.byMonth);
    const activeMonths = stats.byMonth.filter((n) => n > 0).length;
    const data = { mode, providers, models, provider: providers[0]?.label || '', providerCount: providers.length };
    let facts;
    if (mode === 'multi') facts = `Used ${providers.length} AIs: ${providers.map((p) => `${p.label} ${pct(p.share)}`).join(', ')}. Top model: ${models[0]?.model || 'unknown'}.`;
    else if (mode === 'models') facts = `${providers[0]?.label || 'One AI'} only. Models: ${models.map((m) => `${m.model} ${pct(m.share)}`).join(', ')}.`;
    else {
      Object.assign(data, { monthsActive: activeMonths, firstMonth: MONTHS[from], lastMonth: MONTHS[to], byMonth: stats.byMonth, model: models[0]?.model || '' });
      facts = `Loyal: ${pct(providers[0]?.share ?? 1)} ${providers[0]?.label || 'one AI'}, active ${activeMonths} months.`;
    }
    add('sources', 'sources', 1, 'models', 1, BOTH, data, facts, { core: true });
  }

  // ratio (you vs AI words) is core in both cuts like the hour chart, but exempt from family caps.
  if (stats.ratio > 0 && stats.totals.userWords > 0 && stats.totals.assistantWords > 0) {
    add('ratio', 'split', 1, 'ratio', 1, BOTH, {
      ratio: stats.ratio, userWords: stats.totals.userWords, assistantWords: stats.totals.assistantWords,
      userNovels: r2(stats.totals.userWords / 90000), assistantNovels: r2(stats.totals.assistantWords / 90000),
      left: { label: 'You', value: stats.totals.userWords }, right: { label: 'AI', value: stats.totals.assistantWords },
    }, `You wrote ${fmt(stats.totals.userWords)} words (${r2(stats.totals.userWords / 90000)} novels); AI wrote ${fmt(stats.totals.assistantWords)} (${r2(stats.totals.assistantWords / 90000)} novels), ${stats.ratio}x more.`, { core: true });
  }

  // --- act 2: when
  const hourBars = (focus) => ({
    values: stats.byHour, labels: stats.byHour.map((_, h) => hourLabel(h)), peakIndex: stats.peakHour,
    peakLabel: hourLabel(stats.peakHour), lateShare: stats.lateNight.share, lateMessages: stats.lateNight.messages, focus,
  });
  // The hour-of-day chart ALWAYS appears (both cuts): nightOwl when late-night share >= 12%, else peakTime.
  // It is core (never dropped) but still counts toward the `time` family cap.
  if (stats.lateNight.share >= 0.12) {
    add('nightOwl', 'bars', 2, 'time', 1, BOTH, hourBars('late'),
      `${pct(stats.lateNight.share)} of messages between 12am and 5am (${fmt(stats.lateNight.messages)}). Peak hour ${hourLabel(stats.peakHour)}.`, { core: true });
  } else {
    add('peakTime', 'bars', 2, 'time', 1, BOTH, hourBars('peak'), `Busiest hour: ${hourLabel(stats.peakHour)} (${fmt(stats.byHour[stats.peakHour])} msgs).`, { core: true });
  }

  {
    const mean = total / 7;
    const max = Math.max(...stats.byWeekday);
    const ratio = mean ? max / mean : 0;
    const peak = argmax(stats.byWeekday);
    add('weekday', 'weekday', 2, 'time2', (ratio - 1.12) / 0.5, BOTH, {
      values: stats.byWeekday, labels: DAYS, peakIndex: peak, peakLabel: DAYS_FULL[peak], ratio: r2(ratio),
      lowIndex: stats.byWeekday.indexOf(Math.min(...stats.byWeekday)), lowLabel: DAYS_FULL[stats.byWeekday.indexOf(Math.min(...stats.byWeekday))],
    }, `${DAYS_FULL[peak]} is your day: ${fmt(max)} msgs, ${r2(ratio)}x the daily average.`);
  }

  if (stats.weekend && total) {
    const sh = stats.weekend.share;
    add('weekend', 'split', 2, 'time2', Math.abs(sh - 0.2857) / 0.2, BOTH, {
      weekendShare: sh, weekdayShare: r2(1 - sh), weekdayAvgPerDay: stats.weekend.weekdayAvgPerDay, weekendAvgPerDay: stats.weekend.weekendAvgPerDay,
      left: { label: 'Weekdays', value: r2(1 - sh) }, right: { label: 'Weekends', value: sh },
    }, `${pct(sh)} of messages on weekends. ${stats.weekend.weekdayAvgPerDay}/day on weekdays vs ${stats.weekend.weekendAvgPerDay}/day on weekends.`);
  }

  if (stats.monthTrend && total) {
    const mt = stats.monthTrend;
    const [from, to] = activeSpan(stats.byMonth);
    const span = stats.byMonth.slice(from, to + 1);
    const mean = sum(span) / (span.length || 1);
    const sd = Math.sqrt(sum(span.map((v) => (v - mean) ** 2)) / (span.length || 1));
    const cv = mean ? sd / mean : 0;
    add('months', 'months', 2, 'months', mt.spike ? 0.8 : cv / 0.6, BOTH, {
      values: stats.byMonth, labels: MONTHS, peakIndex: mt.peakMonth, lowIndex: mt.lowMonth, peakLabel: MONTHS_FULL[mt.peakMonth],
      lowLabel: MONTHS_FULL[mt.lowMonth], peakCount: mt.peakCount, lowCount: mt.lowCount, spike: mt.spike, spanFrom: from, spanTo: to,
    }, `Peak ${MONTHS_FULL[mt.peakMonth]} (${fmt(mt.peakCount)} msgs), low ${MONTHS_FULL[mt.lowMonth]} (${fmt(mt.lowCount)}).${mt.spike ? ' A real spike.' : ''}`);

    const h1 = sum(stats.byMonth.slice(0, 6));
    const h2 = sum(stats.byMonth.slice(6));
    if (h1 > 0 && h2 > 0 && mt.h2vsh1 > 0) {
      add('trend', 'bigNumber', 2, 'months', Math.abs(Math.log2(mt.h2vsh1)) / 1.5, DEEP, {
        ratio: mt.h2vsh1, direction: mt.h2vsh1 >= 1 ? 'up' : 'down', h1, h2, percent: Math.round(Math.abs(mt.h2vsh1 - 1) * 100),
      }, `Second half of the year: ${fmt(h2)} msgs vs ${fmt(h1)} in the first (${mt.h2vsh1}x).`);
    }
  }

  if (total >= 500 && stats.byWeekdayHour) {
    const grid = stats.byWeekdayHour;
    const max = Math.max(...grid.flat());
    let pd = 0;
    let ph = 0;
    grid.forEach((row, d) => row.forEach((v, h) => { if (v > grid[pd][ph]) { pd = d; ph = h; } }));
    const levels = grid.map((row) => row.map((v) => (v === 0 ? 0 : Math.min(4, 1 + Math.floor((v / max) * 4 - 1e-9)))));
    add('heatmap', 'heatmap', 2, 'heat', 0.4, DEEP, {
      grid, levels, max, peak: { weekday: pd, hour: ph, count: grid[pd][ph] }, dayLabels: DAYS, hourLabels: grid[0].map((_, h) => hourLabel(h)),
    }, `Hottest slot: ${DAYS_FULL[pd]} at ${hourLabel(ph)} (${fmt(grid[pd][ph])} msgs).`);
  }

  if (stats.longestStreak.days > 0) {
    add('streak', 'bigNumber', 2, 'streak', (stats.longestStreak.days - 5) / 40, BOTH, {
      days: stats.longestStreak.days, start: stats.longestStreak.start, end: stats.longestStreak.end,
      startLabel: niceDate(stats.longestStreak.start), endLabel: niceDate(stats.longestStreak.end),
    }, `Longest streak: ${stats.longestStreak.days} days in a row (${niceDate(stats.longestStreak.start)} to ${niceDate(stats.longestStreak.end)}).`);
  }
  if (stats.busiestDay.messages > 0 && avgActiveDay) {
    add('busiestDay', 'bigNumber', 2, 'streak', (stats.busiestDay.messages / avgActiveDay - 4) / 10, BOTH, {
      date: stats.busiestDay.date, dateLabel: niceDate(stats.busiestDay.date), messages: stats.busiestDay.messages, avgActiveDay: r2(avgActiveDay),
      multiple: r2(stats.busiestDay.messages / avgActiveDay),
    }, `Busiest day ${niceDate(stats.busiestDay.date)}: ${fmt(stats.busiestDay.messages)} msgs (${r2(stats.busiestDay.messages / avgActiveDay)}x a normal day).`);
  }

  // --- act 3: what
  {
    const items = topics.length
      ? topics.slice(0, 5).map((t) => ({ label: t.label, category: t.category, count: t.count, months: t.months, days: t.days, chats: t.chats, messages: t.messages, share: t.share, minutes: t.minutes }))
      : stats.topTitleWords.slice(0, 5).map((w) => ({ label: w.word, count: w.count }));
    if (items.length) {
      add('topTopics', 'rankList', 3, 'topics', 1, BOTH, { items, source: topics.length ? 'topics' : 'titleWords' },
        `Top topics: ${items.map((t) => `${t.label} (${t.count})`).join(', ')}.`, { core: true });
    }
  }
  if (categories.length >= 2) {
    const items = categories.slice(0, 6).map((c) => ({ ...c }));
    add('categories', 'rankList', 3, 'topics', 0.5, DEEP, { items }, `Categories: ${items.map((c) => `${c.name} ${pct(c.share)}`).join(', ')}.`);
  }
  if (stats.longestConversation.messages > 0) {
    const lc = stats.longestConversation;
    add('longestConvo', 'bigNumber', 3, 'long', (lc.messages - 60) / 300, BOTH, { id: lc.id, title: lc.title, messages: lc.messages, words: lc.words },
      `Longest chat: "${lc.title}", ${fmt(lc.messages)} messages, ${fmt(lc.words)} words.`);
  }
  if (stats.longestPrompt) {
    const lp = stats.longestPrompt;
    add('longPrompt', 'longPrompt', 3, 'long', lp.prose && lp.words >= 150 ? 0.35 + (lp.words - 150) / 1500 : 0, BOTH,
      { words: lp.words, text: lp.text, title: lp.title, date: lp.date, dateLabel: niceDate(lp.date), convId: lp.convId },
      `Longest prose prompt: ${fmt(lp.words)} words in "${lp.title}" on ${niceDate(lp.date)}. Starts: "${lp.text.slice(0, 80).replace(/\s+/g, ' ')}"`);
  }
  if (stats.longestPaste) {
    const lp = stats.longestPaste;
    add('longestPaste', 'bigNumber', 3, 'long', lp.words >= 3000 ? 0.4 : 0, DEEP,
      { words: lp.words, kind: lp.kind, title: lp.title, date: lp.date, dateLabel: niceDate(lp.date), convId: lp.convId },
      `Biggest paste: ${fmt(lp.words)} words of ${lp.kind} in "${lp.title}".`);
  }
  if (stats.totals.codeBlocksReceived > 0) {
    add('codeBlocks', 'bigNumber', 3, 'code', stats.totals.codeBlocksReceived >= 100 ? 0.35 : 0, BOTH, { value: stats.totals.codeBlocksReceived },
      `The AI handed you ${fmt(stats.totals.codeBlocksReceived)} code blocks.`);
  }

  // --- act 4: behavior
  const rude = stats.rudeness;
  if (rude && rude.count > 0) {
    const sc = rude.count >= 5 ? 0.5 + Math.log10(rude.count) / 4 : 0;
    const finaleLines = [];
    if (rude.thanksAfter >= 5) finaleLines.push(`Said thanks right after ${fmt(rude.thanksAfter)} times.`);
    if (stats.apologies >= 10) finaleLines.push(`Apologized to the AI ${fmt(stats.apologies)} times.`);
    add('rudeWall', 'wall', 4, 'rude', sc, BOTH, {
      count: rude.count, perThousand: rude.perThousand, instances: rude.instances, topPhrases: rude.topPhrases,
      thanksAfter: rude.thanksAfter, apologies: stats.apologies || 0, finaleLines, worstDay: rude.worstDay, byMonth: rude.byMonth,
    }, `${fmt(rude.count)} rude msgs (${rude.perThousand}/1000). top: ${rude.topPhrases.slice(0, 3).map((p) => `'${p.phrase}' x${p.count}`).join(', ') || 'varied'}. thanks right after: ${fmt(rude.thanksAfter)}. apologies to AI: ${fmt(stats.apologies || 0)}`,
    { force: rude.count >= 20 });
    add('thanksAfter', 'split', 4, 'rude2', rude.thanksAfter >= 5 ? 0.6 : 0, BOTH, {
      thanksAfter: rude.thanksAfter, count: rude.count, share: r2(rude.thanksAfter / rude.count),
      left: { label: 'Rude', value: rude.count }, right: { label: 'Thanked right after', value: rude.thanksAfter },
    }, `After ${fmt(rude.count)} rude msgs you said thanks within 3 messages ${fmt(rude.thanksAfter)} times.`);
  }
  const tx = stats.texting;
  if (tx && tx.chats > 0) {
    add('texting', 'texting', 4, 'texting', tx.chats >= 3 ? 0.55 + tx.chats / 40 : 0, BOTH, {
      chats: tx.chats, count: tx.count, people: tx.people, instances: evenSample(tx.instances, 40),
    }, `${fmt(tx.chats)} chats outsourcing texts (${fmt(tx.count)} msgs). People: ${tx.people.slice(0, 4).map((p) => `${p.label} x${p.count}`).join(', ')}.`, { force: tx.chats >= 5 });
  }
  if (stats.cheating && stats.cheating.count > 0) {
    const ch = stats.cheating;
    const pm = argmax(ch.byMonth);
    add('cheating', 'bigNumber', 4, 'school', ch.count >= 100 ? 0.5 + ch.count / 800 : 0, BOTH, {
      count: ch.count, chats: ch.chats, byMonth: ch.byMonth, peak: ch.peak, peakMonthLabel: MONTHS_FULL[pm], examples: ch.examples,
    }, `${fmt(ch.count)} suspected homework hand-offs in ${fmt(ch.chats)} chats. Peak month ${MONTHS_FULL[pm]}.`, { force: ch.count >= 200 });
  }
  {
    const m = stats.manners;
    const any = m.please + m.thanks + m.sorry;
    if (any > 0) {
      add('manners', 'bigNumber', 4, 'manners', Math.abs(m.perMessage - 0.05) / 0.1, BOTH, {
        perMessage: m.perMessage, please: m.please, thanks: m.thanks, sorry: m.sorry,
      }, `${pct(m.perMessage)} of msgs polite: ${fmt(m.please)} please, ${fmt(m.thanks)} thanks, ${fmt(m.sorry)} sorry.`);
    }
  }
  if (stats.apologies >= 10) {
    add('apologies', 'bigNumber', 4, 'manners', 0.45, BOTH, { count: stats.apologies }, `You apologized to the AI ${fmt(stats.apologies)} times.`);
  }
  {
    const f = stats.frustration;
    const tot = f.capsMessages + f.again + f.stillBroken + f.wrongs;
    if (tot > 0 && total) {
      add('frustration', 'bigNumber', 4, 'frustration', (tot / total) * 20, BOTH, {
        value: tot, caps: f.capsMessages, again: f.again, stillBroken: f.stillBroken, wrongs: f.wrongs, swears: f.swears, share: r2(tot / total),
      }, `${fmt(tot)} frustrated msgs: ${fmt(f.capsMessages)} caps, ${fmt(f.again)} "again", ${fmt(f.stillBroken)} "still", ${fmt(f.wrongs)} "wrong".`);
    }
  }
  if (stats.shortestPromptsShare > 0) {
    add('shortPrompts', 'bigNumber', 4, 'prompts', (stats.shortestPromptsShare - 0.15) / 0.3, BOTH, {
      share: stats.shortestPromptsShare, avgWords: stats.avgPromptWords, medianWords: stats.medianPromptWords,
    }, `${pct(stats.shortestPromptsShare)} of prompts are 3 words or fewer. Median ${stats.medianPromptWords} words.`);
  }
  if (stats.openers[0]) {
    const o = stats.openers[0];
    add('openers', 'bigNumber', 4, 'prompts', o.count >= 25 ? 0.4 + o.count / 500 : 0, BOTH, { phrase: o.phrase, count: o.count, list: stats.openers },
      `Favorite opener: "${o.phrase}" x${fmt(o.count)}. Next: ${stats.openers.slice(1, 3).map((x) => `"${x.phrase}" x${x.count}`).join(', ')}.`);
  }
  if (stats.regen) {
    const rg = stats.regen;
    const ok = rg.available && rg.count >= 200 && rg.rate > 0.02;
    add('regenerations', 'bigNumber', 4, 'regen', ok ? 0.4 + rg.count / 1500 : 0, BOTH, {
      count: rg.count, rate: rg.rate, sources: rg.sources, sourceLabels: rg.sources.map((s) => PROVIDERS[s] || s),
      sourceLabel: rg.sources.map((s) => PROVIDERS[s] || s).join(' and '),
    }, `${fmt(rg.count)} regenerations/edits in ${rg.sources.map((s) => PROVIDERS[s] || s).join(', ')} (${pct(rg.rate)} of msgs).`);
  }

  // first chat (act 1, deep)
  if (stats.firstChat.title) {
    add('firstChat', 'text', 1, 'first', 0.3, DEEP, {
      title: stats.firstChat.title, date: stats.firstChat.date, dateLabel: niceDate(stats.firstChat.date),
      lastTitle: stats.lastChat.title, lastDate: stats.lastChat.date,
    }, `First chat of ${stats.year}: "${stats.firstChat.title}" (${niceDate(stats.firstChat.date)}). Latest: "${stats.lastChat.title}".`);
  }

  // --- quotes
  {
    const byId = new Map((Array.isArray(quoteCandidates) ? quoteCandidates : Object.values(quoteCandidates || {})).map((q) => [q.id, q]));
    const list = Array.isArray(quoteCandidates) ? quoteCandidates : [...byId.values()];
    let picks;
    if (narrative?.quotes?.length) {
      picks = narrative.quotes.map((p) => ({ cand: byId.get(p.id), setup: p.setup, roast: p.roast })).filter((p) => p.cand);
    } else {
      picks = [];
      const used = new Set();
      const ranked = [...list].sort((a, b) => b.score - a.score);
      const take = (q) => { if (q && !used.has(q.id) && picks.length < 7) { used.add(q.id); picks.push({ cand: q }); } };
      take(ranked.find((q) => q.tags.includes('rude')));
      take(ranked.find((q) => q.tags.includes('texting')));
      const convs = new Set(picks.map((p) => p.cand.convId));
      for (const q of ranked) { if (!convs.has(q.convId)) { convs.add(q.convId); take(q); } }
      picks.sort((a, b) => b.cand.score - a.cand.score);
    }
    picks = arrangeQuotes(picks, list, Math.min(8, Math.max(picks.length, 7)));
    picks.slice(0, 8).forEach((p, i) => {
      add(`q${i + 1}`, 'quote', 4, 'quote', 1, BOTH, {
        quoteId: p.cand.id, text: p.cand.text, ts: p.cand.ts, date: p.cand.ts ? dateKeyOf(p.cand.ts) : '', convId: p.cand.convId,
        tags: p.cand.tags, setup: p.setup || '', roast: p.roast || '',
      }, `Quote ${p.cand.id}: "${p.cand.text.slice(0, 150)}"`, { core: true, family: quoteFamily(p.cand.tags) });
    });
  }

  // --- wildcards (from LLM)
  (narrative?.wildcards || []).slice(0, 6).forEach((w, i) => {
    if (!w || !(w.big || w.line)) return;
    add(`w${i + 1}`, 'wildcard', i % 2 ? 4 : 3, 'wild', 0.7, BOTH, {
      kicker: w.kicker || '', big: String(w.big || ''), line: w.line || '', basis: w.basis || '', wildId: w.id || `w${i + 1}`,
    }, `Wildcard: ${w.big} - ${w.line || ''}`.trim(), { family: 'wild' });
  });

  // --- deep text slides
  {
    const ov = narrative?.overview;
    const top = topics[0]?.label || stats.topTitleWords[0]?.word || 'everything';
    const local = `${fmt(total)} messages across ${fmt(activeDays)} days, mostly about ${top}. Peak hour ${hourLabel(stats.peakHour)}, peak day ${DAYS_FULL[stats.peakWeekday]}.`;
    add('overview', 'text', 3, 'overview', 1, DEEP, { short: ov?.short || local, long: ov?.long || local, text: ov?.long || ov?.short || local, local: !ov },
      trunc(`Overview: ${local}`), { core: true });
  }
  {
    let eras = (narrative?.eras || []).filter((e) => e && e.name);
    let local = false;
    if (eras.length < 3 && months.length >= 3) {
      local = true;
      const k = Math.min(4, months.length);
      eras = Array.from({ length: k }, (_, i) => {
        const chunk = months.slice(Math.floor((i * months.length) / k), Math.floor(((i + 1) * months.length) / k));
        const first = chunk[0];
        return {
          months: chunk.length > 1 ? `${first.month} to ${chunk[chunk.length - 1].month}` : first.month,
          name: first.themes?.[0] || first.summary?.split(/[.,;]/)[0] || first.month,
          line: first.summary || '',
        };
      });
    }
    if (eras.length >= 3 || (narrative?.eras?.length && eras.length)) {
      add('eras', 'eras', 3, 'eras', 1, DEEP, { eras, local }, `Eras: ${eras.map((e) => e.name).join(' > ')}`, { core: true });
    }
  }
  {
    const pr = narrative?.prediction?.line;
    const top = topics[0]?.label || 'more of the same';
    const text = pr || `2027: you will ask about ${top} again, and say please about ${Math.max(1, Math.round(stats.manners.perMessage * 100))}% of the time.`;
    add('prediction', 'text', 6, 'prediction', 1, DEEP, { text, local: !pr }, `Prediction: ${text}`, { core: true });
  }

  // --- act 5/6
  if (archetype) {
    const rar = archetype.rarity;
    add('archetype', 'archetype', 5, 'archetype', 1, BOTH, {
      id: archetype.id, name: archetype.name, tagline: archetype.tagline, score: archetype.score, runnerUp: archetype.runnerUp,
      evidence: archetype.evidence, rarity: rar, line: narrative?.archetype?.line || '', roast: narrative?.archetype?.roast || '',
    }, `Archetype: ${archetype.name} (${rar ? `${rar.tier}, ${rar.percent}%` : ''}). ${archetype.evidence.join('; ')}`, { core: true });
  }
  {
    let items = (narrative?.growth?.timeline || []).filter((t) => t && t.learned).map((t) => ({ month: t.month, learned: t.learned }));
    let local = false;
    if (!items.length) items = months.filter((m) => m.learned).map((m) => ({ month: m.month, learned: m.learned }));
    if (!items.length) {
      local = true;
      items = (stats.monthFirstWords || []).map((w) => ({ month: w.month, learned: `Got into ${w.word}` }));
    }
    items = items.map((it) => ({ ...it, label: MONTHS[monthIdx(it.month)] || it.month, monthFull: MONTHS_FULL[monthIdx(it.month)] || it.month }));
    if (items.length) {
      add('growth', 'timeline', 6, 'growth', 1, BOTH, { items, line: narrative?.growth?.line || '', local },
        `Growth timeline (${items.length}): ${items.slice(0, 4).map((i) => `${i.label}: ${i.learned}`).join('; ')}`, { core: true });
    }
  }
  {
    const top = topics[0]?.label || stats.topTitleWords[0]?.word || '';
    add('summary', 'summary', 6, 'summary', 1, BOTH, {
      year: stats.year, userMessages: total, conversations: stats.totals.conversations, activeDays, userWords: stats.totals.userWords,
      topTopic: top, topTopics: topics.slice(0, 3).map((t) => t.label), archetype: archetype ? { id: archetype.id, name: archetype.name, rarity: archetype.rarity } : null,
      peakHour: stats.peakHour, peakHourLabel: hourLabel(stats.peakHour), peakWeekday: DAYS_FULL[stats.peakWeekday],
      rudeCount: stats.rudeness?.count || 0, textingChats: stats.texting?.chats || 0, longestStreak: stats.longestStreak.days,
      topModel: stats.topModels[0]?.model || '', outro: narrative?.outro?.line || '',
    }, `Summary: ${fmt(total)} msgs, ${fmt(activeDays)} days, top topic ${top}, archetype ${archetype?.name || 'n/a'}.`, { core: true });
  }
  return out;
}

// ---------- selection ----------

const PINNED = new Set(['intro', 'summary', 'archetype', 'growth', 'prediction']);
/** No two consecutive slides from the same family: pull a later slide of the same/adjacent act forward. */
function separateFamilies(list) {
  const R = [...list];
  const fam = (x) => (x ? x.family : null);
  const clash = (a, b) => a && b && ((a.family === b.family && a.family !== 'wild') || (a.kind === 'quote' && b.kind === 'quote'));
  for (let guard = 0; guard < 200; guard++) {
    const i = R.findIndex((x, k) => k > 0 && clash(R[k - 1], x));
    if (i < 0) break;
    let moved = false;
    for (let j = i + 1; j < R.length && !moved; j++) {
      const c = R[j];
      if (PINNED.has(c.id) || c.act !== R[i].act) continue;
      if (clash(R[i - 1], c) || clash(c, R[i])) continue;
      if (j + 1 < R.length && j - 1 !== i && clash(R[j - 1], R[j + 1])) continue;
      R.splice(i, 0, R.splice(j, 1)[0]);
      moved = true;
    }
    if (moved) continue;
    // Re-home the offender: any position keeping act order and clean neighbours (quotes adopt the host act).
    const x = R[i];
    if (PINNED.has(x.id)) break;
    const rest = R.filter((_, k) => k !== i);
    let at = -1;
    for (let p = 1; p < rest.length && at < 0; p++) {
      const prev = rest[p - 1];
      const next = rest[p];
      const act = x.kind === 'quote' ? prev.act : x.act;
      if (prev.act > act || next.act < act || (x.kind === 'quote' && (prev.act >= 5 || prev.act < 3 || prev.id === 'overview' || prev.id === 'eras'))) continue;
      if (clash(prev, x) || clash(x, next)) continue;
      at = p;
    }
    if (at >= 0) { rest.splice(at, 0, x.kind === 'quote' ? { ...x, act: rest[at - 1].act } : x); R.length = 0; R.push(...rest); continue; }
    if (x.kind !== 'quote') {
      // Last resort before dropping: slot it into the next act's territory (adopting that act) rather than lose it.
      for (let p = 3; p < rest.length && at < 0; p++) {
        const prev = rest[p - 1];
        const next = rest[p];
        if (prev.act > 4 || next.act > 5 || PINNED.has(prev.id) || clash(prev, x) || clash(x, next)) continue;
        at = p;
      }
      if (at >= 0) { rest.splice(at, 0, { ...x, act: rest[at - 1].act }); R.length = 0; R.push(...rest); continue; }
    }
    if (!x.core && !x.force && x.kind !== 'quote') { R.splice(i, 1); continue; }
    break;
  }
  return R;
}

const hasData = (i) => i && i.data && typeof i.data === 'object' && Object.keys(i.data).length > 0 && (i.kind !== 'quote' || !!i.data.text);

export function selectInsights(insights, { cut = 'quick', sparse = false, vetoes = [] } = {}) {
  const cutName = sparse ? 'quick' : cut;
  const mode = sparse ? 'sparse' : cut;
  const { min, max } = CUT_TARGETS[mode];
  const veto = new Set(vetoes);
  let ok = insights.filter((i) => !veto.has(i.id) && i.cuts.includes(cutName) && hasData(i) && (i.core || i.score > 0));
  // The Rude Wall absorbs thanksAfter + apologies (they become its finale lines), never separate slides.
  if (ok.some((i) => i.id === 'rudeWall')) ok = ok.filter((i) => i.id !== 'thanksAfter' && i.id !== 'apologies');
  const order = new Map(insights.map((i, idx) => [i.id, idx]));

  const quoteN = { quick: 3, deep: 7, sparse: 2 }[mode];
  const quotes = ok.filter((i) => i.kind === 'quote').slice(0, quoteN);
  const quoteSet = new Set(quotes);
  const picked = new Set(ok.filter((i) => i.core && i.kind !== 'quote'));
  for (const q of quotes) picked.add(q);
  const forced = ok.filter((i) => i.force && !picked.has(i)).sort((a, b) => b.score - a.score);
  for (const f of forced) if (picked.size < max) picked.add(f);

  // LLM wildcards are the most specific things about this user: reserve their slots (Quick best 1, Deep all).
  const wildN = { quick: 1, deep: 6, sparse: 0 }[mode];
  for (const w of ok.filter((i) => i.group === 'wild').sort((a, b) => b.score - a.score).slice(0, wildN)) if (picked.size < max) picked.add(w);

  const groupCount = new Map();
  for (const i of picked) groupCount.set(i.group, (groupCount.get(i.group) || 0) + 1);
  // Family caps count quotes, forced and optional slides plus the hour chart; other core slides are exempt.
  const famCount = new Map();
  const countsForFamily = (i) => i.kind === 'quote' || !i.core || i.id === 'nightOwl' || i.id === 'peakTime';
  const bump = (i) => { if (CAPPED_FAMILIES.has(i.family) && countsForFamily(i)) famCount.set(i.family, (famCount.get(i.family) || 0) + 1); };
  for (const i of picked) bump(i);
  const famFull = (i) => CAPPED_FAMILIES.has(i.family) && (famCount.get(i.family) || 0) >= familyCap(i.family, mode);
  const capFor = (group, extra) => {
    if (group === 'wild') return (mode === 'deep' ? 6 : 1) + extra;
    return (mode === 'deep' ? 2 : 1) + extra;
  };
  const optional = ok.filter((i) => !picked.has(i) && i.kind !== 'quote').sort((a, b) => b.score - a.score || order.get(a.id) - order.get(b.id));
  const base = mode === 'deep' ? 0.2 : 0.3;
  const lo = mode === 'deep' ? 0.2 : 0.15; // hard floor on real scores: never pad below this
  const stages = [{ thr: base, extra: 0 }, { thr: lo, extra: 0 }, { thr: lo, extra: 1 }, { thr: lo, extra: 2 }];
  stages.forEach((st, idx) => {
    if (idx > 0 && picked.size >= min) return;
    for (const i of optional) {
      if (picked.size >= max) break;
      if (picked.has(i) || i.score < st.thr) continue;
      if ((groupCount.get(i.group) || 0) >= capFor(i.group, st.extra)) continue;
      if (famFull(i)) continue;
      picked.add(i);
      bump(i);
      groupCount.set(i.group, (groupCount.get(i.group) || 0) + 1);
    }
  });

  // order by act (stable on catalog order), then interleave quotes
  const items = [...picked].filter((i) => !quoteSet.has(i)).sort((a, b) => a.act - b.act || order.get(a.id) - order.get(b.id));
  const qs = quotes.filter((q) => picked.has(q));
  const slotsAt = (pred) => items.map((it, idx) => (idx < items.length - 1 && pred(it) ? idx : -1)).filter((x) => x >= 0);
  const spread = (list, n) => (n >= list.length ? list : Array.from({ length: n }, (_, k) => list[Math.floor(((k + 0.5) * list.length) / n)]));
  let chosen = [];
  for (const tier of [[4], [3], [5], [2]]) {
    const need = qs.length - chosen.length;
    if (need <= 0) break;
    const avail = slotsAt((it) => tier.includes(it.act)).filter((x) => !chosen.includes(x));
    chosen = chosen.concat(spread(avail, need));
  }
  if (chosen.length < qs.length) {
    const rest = items.map((_, idx) => idx).filter((x) => x < items.length - 1 && x > 0 && !chosen.includes(x));
    chosen = chosen.concat(rest.slice(0, qs.length - chosen.length));
  }
  chosen.sort((a, b) => a - b);
  const result = [];
  const left = [...qs];
  items.forEach((it, idx) => {
    result.push(it);
    if (chosen.includes(idx) && left.length) {
      // prefer the next quote whose family differs from both neighbours (avoids a quote after a same-family slide)
      const nf = items[idx + 1]?.family;
      const k = Math.max(0, left.findIndex((q) => q.family !== it.family && q.family !== nf));
      result.push({ ...left.splice(k, 1)[0], act: it.act });
    }
  });
  while (left.length) result.splice(Math.max(1, result.length - 2), 0, left.shift());

  const fixed = separateFamilies(result);
  return fixed.map((i) => {
    if (i.id === 'growth' && mode !== 'deep') return { ...i, data: { ...i.data, items: i.data.items.slice(0, 3) } };
    return i;
  });
}
