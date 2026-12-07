// Run with: node --test test/insights.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseChatGPT, parseClaude, parseGeminiActivity } from '../js/parsers.js';
import { computeStats } from '../js/stats.js';
import { mineQuotes } from '../js/quotes.js';
import { localCategories, categorize } from '../js/localcat.js';
import { ARCHETYPES, pickArchetype, rarityTier } from '../js/personality.js';
import { buildInsights, selectInsights, CUT_TARGETS } from '../js/insights.js';

const here = dirname(fileURLToPath(import.meta.url));
const FX = join(here, 'fixtures');
if (!existsSync(join(FX, 'expected.json'))) execFileSync('node', [join(here, 'make-fixtures.mjs')]);
const readJson = (n) => JSON.parse(readFileSync(join(FX, n), 'utf8'));

const gpt = parseChatGPT(readJson('chatgpt-conversations.json')).conversations;
const claude = parseClaude(readJson('claude-conversations.json')).conversations;
const gemini = parseGeminiActivity(readJson('gemini-MyActivity.json')).conversations;
const all = [...gpt, ...claude, ...gemini];

function pipeline(convs, narrative = null) {
  const stats = computeStats(convs, { year: 2026 });
  const categories = localCategories(convs.filter((c) => c.createdAt >= Date.UTC(2026, 0, 1)));
  const archetype = pickArchetype(stats, categories);
  const quoteCandidates = mineQuotes(convs, { year: 2026 });
  const insights = buildInsights({ stats, categories, topics: [], months: [], quoteCandidates, archetype, narrative });
  return { stats, categories, archetype, quoteCandidates, insights };
}
const P = pipeline(all);
const byId = (list, id) => list.find((i) => i.id === id);
const mkStats = (over = {}) => ({ ...JSON.parse(JSON.stringify(P.stats)), ...over });

function checkSelection(sel, cut, { sparse = false } = {}) {
  const mode = sparse ? 'sparse' : cut;
  const { min, max } = CUT_TARGETS[mode];
  assert.ok(sel.length >= min && sel.length <= max, `${mode}: ${sel.length} not in ${min}..${max}: ${sel.map((i) => i.id)}`);
  assert.equal(new Set(sel.map((i) => i.id)).size, sel.length);
  for (let i = 1; i < sel.length; i++) assert.ok(!(sel[i].kind === 'quote' && sel[i - 1].kind === 'quote'), 'adjacent quotes');
  for (const ins of sel) {
    assert.ok(ins.data && Object.keys(ins.data).length > 0, `${ins.id} empty data`);
    assert.ok(ins.facts.length > 0 && ins.facts.length <= 200, `${ins.id} facts`);
    if (ins.kind === 'bigNumber') {
      const v = ins.data.value ?? ins.data.count ?? ins.data.days ?? ins.data.messages ?? ins.data.words ?? ins.data.share ?? ins.data.perMessage ?? ins.data.ratio;
      assert.ok(v > 0, `${ins.id} zero bigNumber`);
    }
  }
  const acts = sel.map((i) => i.act);
  assert.deepEqual(acts, [...acts].sort((a, b) => a - b), 'act order');
  assert.equal(sel[0].id, 'intro');
  assert.equal(sel[sel.length - 1].id, 'summary');
}

test('fixture user: Quick and Deep hit targets, force-includes present', () => {
  const quick = selectInsights(P.insights, { cut: 'quick' });
  const deep = selectInsights(P.insights, { cut: 'deep' });
  checkSelection(quick, 'quick');
  checkSelection(deep, 'deep');
  for (const sel of [quick, deep]) {
    for (const id of ['intro', 'volume', 'sources', 'topTopics', 'archetype', 'summary', 'growth', 'rudeWall', 'texting']) assert.ok(byId(sel, id), `${id} missing`);
  }
  assert.equal(quick.filter((i) => i.kind === 'quote').length, 3);
  assert.ok(deep.filter((i) => i.kind === 'quote').length >= 6);
  assert.ok(quick.every((i) => i.cuts.includes('quick')));
  assert.ok(byId(deep, 'overview') && byId(deep, 'prediction'));
  assert.ok(!byId(quick, 'overview'));
  // group caps
  const groups = (sel) => sel.reduce((m, i) => m.set(i.group, (m.get(i.group) || 0) + 1), new Map());
  const forced = new Set(P.insights.filter((i) => i.force).map((i) => i.group));
  for (const [g, n] of groups(deep)) if (!['quote', 'wild'].includes(g) && !forced.has(g)) assert.ok(n <= 2, `${g} ${n}`);
  assert.equal(byId(quick, 'growth').data.items.length <= 3, true);
  console.log('QUICK', quick.map((i) => i.id).join(','));
  console.log('DEEP', deep.map((i) => i.id).join(','));
  console.log('ARCHETYPE', P.archetype.id, 'rude', P.stats.rudeness.count, 'texting chats', P.stats.texting.chats);
});

test('vetoes remove insights; sparse targets 8-11', () => {
  const sel = selectInsights(P.insights, { cut: 'quick', vetoes: ['longPrompt', 'weekday'] });
  assert.ok(!byId(sel, 'longPrompt') && !byId(sel, 'weekday'));
  const sparse = selectInsights(P.insights, { cut: 'quick', sparse: true });
  checkSelection(sparse, 'quick', { sparse: true });
  assert.ok(selectInsights(P.insights, { cut: 'deep', sparse: true }).length <= 11, 'sparse forces the short cut');
});

test('scoring thresholds', () => {
  const build = (over, extra = {}) => buildInsights({ stats: { ...mkStats(), ...over }, categories: P.categories, quoteCandidates: P.quoteCandidates, archetype: P.archetype, ...extra });
  // longPrompt: excluded when not prose or short
  const lp = (p) => byId(build({ longestPrompt: p }), 'longPrompt')?.score ?? 0;
  const base = { convId: 'c', title: 't', date: '2026-01-01', text: 'x' };
  assert.equal(lp({ ...base, words: 900, prose: false }), 0);
  assert.equal(lp({ ...base, words: 100, prose: true }), 0);
  assert.ok(lp({ ...base, words: 900, prose: true }) > 0.35);
  // rude wall
  const rudeOf = (count) => build({ rudeness: { ...P.stats.rudeness, count, instances: P.stats.rudeness.instances.slice(0, count) } });
  assert.equal(byId(rudeOf(4), 'rudeWall').score, 0);
  assert.ok(byId(rudeOf(5), 'rudeWall').score >= 0.5 && !byId(rudeOf(5), 'rudeWall').force);
  assert.ok(byId(rudeOf(20), 'rudeWall').force);
  // texting
  const tx = (chats) => byId(build({ texting: { ...P.stats.texting, chats } }), 'texting');
  assert.equal(tx(2).score, 0);
  assert.ok(tx(3).score > 0.55 && !tx(3).force && tx(5).force);
  assert.ok(byId(P.insights, 'texting').data.instances.length <= 40);
  // cheating
  const ch = (count) => byId(build({ cheating: { ...P.stats.cheating, count } }), 'cheating');
  assert.equal(ch(99).score, 0);
  assert.ok(ch(100).score >= 0.62 && !ch(100).force && ch(200).force);
  // regenerations gate: count>=200 && rate>0.02
  const rg = (count, rate) => byId(build({ regen: { count, rate, available: true, sources: ['chatgpt'] } }), 'regenerations').score;
  assert.equal(rg(199, 0.2), 0);
  assert.equal(rg(300, 0.02), 0);
  assert.ok(rg(300, 0.05) > 0.4);
  // forced insights survive a tight cut even with score 0 siblings, and a zero-score insight is never selected
  const sel = selectInsights(rudeOf(25), { cut: 'quick' });
  assert.ok(byId(sel, 'rudeWall'));
  assert.ok(!selectInsights(rudeOf(4), { cut: 'deep' }).some((i) => i.id === 'rudeWall'));
});

test('rude wall / texting / longPrompt data shapes', () => {
  const wall = byId(P.insights, 'rudeWall').data;
  assert.equal(wall.instances.length, P.stats.rudeness.count);
  for (const k of ['count', 'perThousand', 'topPhrases', 'thanksAfter', 'worstDay']) assert.ok(k in wall);
  const lp = byId(P.insights, 'longPrompt').data;
  assert.ok(lp.words > 800 && lp.text && lp.title && lp.date);
  const t = byId(P.insights, 'texting').data;
  assert.ok(t.chats > 0 && t.people.length && t.instances.length);
  const g = byId(P.insights, 'growth').data;
  assert.ok(g.items.length > 0 && g.items.every((i) => i.learned && i.month));
});

test('narrative: quotes, wildcards, lines, archetype line are wired in', () => {
  const picks = P.quoteCandidates.slice(0, 7).map((q) => ({ id: q.id, setup: 's', roast: 'r' }));
  const narrative = {
    quotes: picks, wildcards: [{ id: 'w1', kicker: 'k', big: '42', line: 'l', basis: 'June' }, { id: 'w2', kicker: 'k2', big: 'DJ', line: 'l2', basis: 'x' }],
    lines: { volume: { kicker: 'A lot', line: 'So many messages.' }, weekday: 'Tuesdays, huh' },
    archetype: { line: 'al', roast: 'ar' }, overview: { short: 'S', long: 'L' }, growth: { line: 'proud', timeline: [{ month: '2026-03', learned: 'regex basics' }] },
  };
  const { insights } = pipeline(all, narrative);
  assert.equal(insights.filter((i) => i.kind === 'quote').length, 7);
  assert.equal(byId(insights, 'q1').data.setup, 's');
  assert.equal(insights.filter((i) => i.kind === 'wildcard').length, 2);
  assert.equal(byId(insights, 'volume').data.line, 'So many messages.');
  assert.equal(byId(insights, 'weekday').data.line, 'Tuesdays, huh');
  assert.equal(byId(insights, 'archetype').data.roast, 'ar');
  assert.equal(byId(insights, 'growth').data.items[0].learned, 'regex basics');
  const quick = selectInsights(insights, { cut: 'quick' });
  const deep = selectInsights(insights, { cut: 'deep' });
  assert.equal(quick.filter((i) => i.kind === 'wildcard').length, 1);
  assert.equal(deep.filter((i) => i.kind === 'wildcard').length, 2);
  checkSelection(quick, 'quick');
  checkSelection(deep, 'deep');
});

test('single-provider users (ChatGPT-only, Gemini-only) still reach targets with no empty slides', () => {
  for (const [name, convs, mode] of [['chatgpt', gpt, 'models'], ['gemini', gemini, 'loyal']]) {
    const r = pipeline(convs);
    const src = byId(r.insights, 'sources').data;
    assert.ok(src.mode === mode || (mode === 'models' && src.mode === 'loyal'), `${name} mode ${src.mode}`);
    assert.equal(src.providers.length, 1);
    assert.ok(src.providers.every((p) => p.conversations > 0));
    assert.notEqual(r.archetype.id, 'hopper');
    const quick = selectInsights(r.insights, { cut: 'quick' });
    const deep = selectInsights(r.insights, { cut: 'deep' });
    checkSelection(quick, 'quick');
    checkSelection(deep, 'deep');
    if (name === 'gemini') assert.ok(!r.insights.some((i) => i.id === 'regenerations' && i.score > 0));
  }
  assert.equal(byId(pipeline(all).insights, 'sources').data.mode, 'multi');
});

test('personality: rarity sums to 100, tiers, gates', () => {
  assert.equal(ARCHETYPES.length, 17);
  assert.ok(Math.abs(ARCHETYPES.reduce((a, x) => a + x.rarity.percent, 0) - 100) < 1e-9);
  assert.deepEqual([17, 7, 3, 1, 0.99].map(rarityTier), ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary']);
  assert.ok(ARCHETYPES.every((a) => a.tagline && a.name && a.rarity.tier));
  const a = P.archetype;
  assert.ok(a.id && a.rarity.tier && a.runnerUp.id && a.evidence.length > 0 && a.score > 0);
  assert.match(byId(P.insights, 'archetype').facts, new RegExp(`${a.rarity.tier}, ${a.rarity.percent}%`));
  assert.equal(byId(P.insights, 'archetype').data.rarity.percent, a.rarity.percent);
  // slotmachine only at rate >= 0.12 and count >= 200
  const pick = (regen) => pickArchetype({ ...mkStats(), regen, rudeness: { ...P.stats.rudeness, perThousand: 0, count: 0 }, texting: { ...P.stats.texting, chats: 0 }, cheating: { count: 0 } }, P.categories);
  assert.notEqual(pick({ count: 800, rate: 0.05, available: true, sources: ['chatgpt'] }).id, 'slotmachine');
  assert.notEqual(pick({ count: 100, rate: 0.3, available: true, sources: ['chatgpt'] }).id, 'slotmachine');
  assert.equal(pick({ count: 900, rate: 0.3, available: true, sources: ['chatgpt'] }).id, 'slotmachine');
  // hopper only multi-provider
  const single = { ...mkStats(), sources: { chatgpt: 100, claude: 0, gemini: 0, aistudio: 0 } };
  assert.notEqual(pickArchetype(single, []).id, 'hopper');
  // tiny user -> casual
  const tiny = { ...mkStats(), sources: { chatgpt: 10, claude: 0, gemini: 0, aistudio: 0 }, totals: { ...P.stats.totals, userMessages: 50 }, rudeness: { count: 0, perThousand: 0 }, texting: { chats: 0, people: [] }, cheating: { count: 0 }, regen: { count: 0, rate: 0, available: false, sources: [] } };
  assert.equal(pickArchetype(tiny, []).id, 'casual');
});

test('localcat', () => {
  assert.equal(categorize('Python KeyError in pandas', 'i keep getting a KeyError'), 'Coding & Debugging');
  assert.equal(categorize('Text to my crush', 'what should i text her back'), 'Texting & Dating');
  assert.equal(categorize('Japan trip itinerary', ''), 'Planning & Travel');
  assert.equal(categorize('zzz', 'qqq'), 'Other');
});

test('no padding: light single-provider Deep is shorter and never includes sub-threshold optionals', async () => {
  const { wildcardsWantedFor } = await import('../js/pipeline.js');
  const counts = {};
  for (const [name, convs] of [['all', all], ['chatgpt', gpt], ['gemini', gemini]]) {
    const r = pipeline(convs);
    const quick = selectInsights(r.insights, { cut: 'quick' });
    const deep = selectInsights(r.insights, { cut: 'deep' });
    counts[name] = [deep.length, quick.length];
    for (const i of deep) if (!i.core && !i.force) assert.ok(i.score >= 0.2, `deep ${name} ${i.id} ${i.score}`);
    for (const i of quick) if (!i.core && !i.force) assert.ok(i.score >= 0.15, `quick ${name} ${i.id} ${i.score}`);
    counts[name].push(wildcardsWantedFor(deep.length));
  }
  console.log('COUNTS [deep, quick, wildcardsWanted]', JSON.stringify(counts));
  assert.ok(counts.gemini[0] < counts.all[0], 'light user gets a shorter Deep');
  assert.ok(counts.gemini[2] >= counts.all[2]);
  assert.equal(wildcardsWantedFor(34), 2);
  assert.equal(wildcardsWantedFor(30), 4);
  assert.equal(wildcardsWantedFor(10), 6);
});

// ---------- theme families (ARCHITECTURE §5.14) ----------
import { CAPPED_FAMILIES, familyCap, quoteFamily } from '../js/insights.js';

const famCases = [['all', all], ['chatgpt', gpt], ['gemini', gemini]].map(([n, c]) => [n, pipeline(c)]);

test('every insight has a family; quotes derive it from tags', () => {
  for (const [, r] of famCases) for (const i of r.insights) assert.ok(i.family, i.id);
  assert.equal(quoteFamily(['rude', 'caps']), 'hostility');
  assert.equal(quoteFamily(['texting', 'cringe']), 'texting');
  assert.equal(quoteFamily(['cheating']), 'school');
  assert.equal(quoteFamily(['begging', 'chaos']), 'prompting');
  assert.equal(quoteFamily(['cringe']), 'existential');
});

test('per-family caps hold in Quick and Deep (core slides exempt, quotes counted)', () => {
  for (const [name, r] of famCases) {
    for (const cut of ['quick', 'deep']) {
      const sel = selectInsights(r.insights, { cut });
      const n = {};
      for (const i of sel) {
        const counts = i.kind === 'quote' || !i.core || i.id === 'nightOwl' || i.id === 'peakTime';
        if (CAPPED_FAMILIES.has(i.family) && counts && !i.force) n[i.family] = (n[i.family] || 0) + 1;
      }
      for (const [f, c] of Object.entries(n)) assert.ok(c <= familyCap(f, cut) + 0, `${name} ${cut} ${f}=${c}`);
    }
  }
});

test('no two consecutive slides share a family', () => {
  for (const [name, r] of famCases) {
    for (const cut of ['quick', 'deep']) {
      const sel = selectInsights(r.insights, { cut });
      sel.forEach((i, k) => { if (k && i.family !== 'wild') assert.notEqual(i.family, sel[k - 1].family, `${name} ${cut} ${sel[k - 1].id}->${i.id}`); });
    }
  }
});

test('quote diversity: <=1 hostility quote in Quick, <=2 in Deep, distinct chats in Quick', () => {
  for (const [name, r] of famCases) {
    const quick = selectInsights(r.insights, { cut: 'quick' }).filter((i) => i.kind === 'quote');
    const deep = selectInsights(r.insights, { cut: 'deep' }).filter((i) => i.kind === 'quote');
    assert.ok(quick.filter((q) => q.family === 'hostility').length <= 1, `${name} quick`);
    assert.ok(deep.filter((q) => q.family === 'hostility').length <= 2, `${name} deep`);
    assert.equal(new Set(quick.map((q) => q.data.convId)).size, quick.length, `${name} quick convs`);
  }
});

test('rude quote picks are swapped for other families when the narrative picks all hostility', () => {
  const r = famCases[0][1];
  const host = r.quoteCandidates.filter((q) => quoteFamily(q.tags) === 'hostility').slice(0, 6);
  const narrative = { quotes: host.map((q) => ({ id: q.id, setup: 's', roast: 'r' })), lines: {} };
  const ins = buildInsights({ stats: r.stats, categories: r.categories, topics: [], months: [], quoteCandidates: r.quoteCandidates, archetype: r.archetype, narrative });
  const q = selectInsights(ins, { cut: 'quick' }).filter((i) => i.kind === 'quote');
  assert.ok(q.filter((x) => x.family === 'hostility').length <= 1);
  assert.ok(new Set(q.map((x) => x.family)).size >= 2);
});

test('Rude Wall absorbs thanksAfter and apologies', () => {
  for (const cut of ['quick', 'deep']) {
    const ids = selectInsights(P.insights, { cut }).map((i) => i.id);
    if (ids.includes('rudeWall')) { assert.ok(!ids.includes('thanksAfter')); assert.ok(!ids.includes('apologies')); }
  }
  const wall = byId(P.insights, 'rudeWall');
  assert.ok('apologies' in wall.data && Array.isArray(wall.data.finaleLines));
});

test('hour-of-day chart is always present in both cuts (nightOwl >=12% late, else peakTime)', () => {
  for (const [, r] of famCases) {
    const hasNight = r.stats.lateNight.share >= 0.12;
    for (const cut of ['quick', 'deep']) {
      const ids = selectInsights(r.insights, { cut }).map((i) => i.id);
      assert.equal(ids.includes('nightOwl') + ids.includes('peakTime'), 1);
      assert.ok(ids.includes(hasNight ? 'nightOwl' : 'peakTime'));
    }
  }
  const quiet = mkStats({ lateNight: { share: 0.03, messages: 20 } });
  const ins = buildInsights({ stats: quiet, categories: P.categories, topics: [], months: [], quoteCandidates: P.quoteCandidates, archetype: P.archetype });
  assert.ok(selectInsights(ins, { cut: 'quick' }).some((i) => i.id === 'peakTime'));
  assert.ok(!ins.some((i) => i.id === 'nightOwl'));
});

test('ratio (you vs AI words) is core: always selected in both cuts, right after sources, caps-exempt', () => {
  const r = byId(P.insights, 'ratio');
  assert.ok(r.core && r.score === 1 && r.act === 1 && r.kind === 'split');
  for (const cut of ['quick', 'deep']) {
    const sel = selectInsights(P.insights, { cut });
    const ids = sel.map((i) => i.id);
    assert.ok(ids.includes('ratio'), `${cut} missing ratio`);
    const ri = ids.indexOf('ratio');
    assert.ok(ri > ids.indexOf('sources') && ri < ids.indexOf('nightOwl') + (ids.includes('nightOwl') ? 0 : 99) && (ids.indexOf('peakTime') < 0 || ri < ids.indexOf('peakTime')), `${cut} order ${ids}`);
    assert.notEqual(sel[ri - 1].family, 'prompting');
    assert.notEqual(sel[ri + 1].family, 'prompting');
  }
  assert.equal(CUT_TARGETS.quick.max, 18);
  // core does not count against the prompting cap
  const base = selectInsights(P.insights.filter((i) => i.id !== 'ratio'), { cut: 'quick' }).filter((i) => i.family === 'prompting').length;
  const withR = selectInsights(P.insights, { cut: 'quick' }).filter((i) => i.family === 'prompting' && i.id !== 'ratio').length;
  assert.equal(withR, base);
  // absent when either side has zero words
  assert.ok(!buildInsights({ stats: mkStats({ totals: { ...P.stats.totals, assistantWords: 0 } }), categories: P.categories, topics: [], months: [], quoteCandidates: P.quoteCandidates, archetype: P.archetype, narrative: null }).some((i) => i.id === 'ratio'));
});

test('ratio folds in words-written: both sides carry novels, no standalone wordsWritten', () => {
  const r = byId(P.insights, 'ratio').data;
  assert.equal(r.userNovels, Math.round(r.userWords / 900) / 100);
  assert.equal(r.assistantNovels, Math.round(r.assistantWords / 900) / 100);
  assert.ok(!P.insights.some((i) => i.id === 'wordsWritten'));
  for (const cut of ['quick', 'deep']) assert.ok(!selectInsights(P.insights, { cut }).some((i) => i.id === 'wordsWritten'));
});
