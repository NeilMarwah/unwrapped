// Orchestrates the Unwrapped analysis: local stats -> triage -> select -> extract -> synth.
import { MODELS, FALLBACK_CHEAP, BUDGET, CATEGORIES, VIBES } from './config.js';
import { chatJSON, pool, CostMeter, isFatalError } from './llm.js';
import {
  candidateInsights,
  SCHEMA_NAMES, TRIAGE_SCHEMA, TRIAGE_SYSTEM, buildTriageUser,
  EXTRACT_SCHEMA, EXTRACT_SYSTEM, buildExtractUser,
  MONTH_SCHEMA, MONTH_SYSTEM, buildMonthUser,
  NARRATIVE_SCHEMA, SYNTH_SYSTEM, buildSynthUser,
} from './prompts.js';
import { computeStats, filterYear } from './stats.js';
import { mineQuotes } from './quotes.js';
import { compressConversation, triageLine, estimateTokens } from './compress.js';
import { templateNarrative, normalizeNarrative, fmt } from './narrative.js';
import { categorize } from './localcat.js';
import { pickArchetype } from './personality.js';
import { buildInsights, selectInsights } from './insights.js';

const COMPRESS_CHARS = BUDGET.compressChars; // ~1.8k tokens per deep-read transcript
const SPARSE_BELOW = 25;           // fewer chats than this: flag analysis.sparse, skip month rollups
const MONTH_ROWS_MAX = 300;        // chat rows sent per month call
const MAX_QUOTES_PER_CONVO = 6;
const POOL_MAX = 70;               // quotes shown to the synth model
const OVERHEAD = { triageSys: 450, extractSys: 450, monthSys: 420, synthSys: 3900 };
const OUT_TOK = { triageItem: 18, extractItem: 90, month: 280, synth: 4300 };
// Synth v2 extras: 40 candidate insights, archetype, 24 verbatim samples, longest prompt, month learned/cringe.
const SYNTH_V2_EXTRA = 5000;
const ROW_TOK = 28;                // one "title | category | topic | sig" row
const DIGEST_TOK = 25;
const BUDGET_SAFETY = 0.85;

// ------------------------------------------------------------ small helpers

const words = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0);
const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
const price = (m, tin, tout) => (tin * m.inPerM + tout * m.outPerM) / 1e6;
const isCringe = (q) => (q.tags || []).includes('cringe');
// Mildly embarrassing quotes outrank everything else when choosing what to show.
const quoteRank = (q) => (q.score || 0) + (isCringe(q) ? 1000 : 0);
const monthIdx = (ms) => new Date(ms).getMonth();
const ym = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

function resolveYear(conversations, year) {
  if (Number.isFinite(year)) return year;
  const counts = new Map();
  for (const c of conversations) {
    const y = new Date(c.createdAt).getFullYear();
    counts.set(y, (counts.get(y) || 0) + c.messages.length);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? new Date().getFullYear();
}

function convFacts(conv) {
  let userMsgs = 0;
  let userWords = 0;
  let asstWords = 0;
  for (const m of conv.messages) {
    if (m.role === 'user') { userMsgs++; userWords += words(m.text); } else asstWords += words(m.text);
  }
  return { conv, userMsgs, userWords, asstWords, trivial: userMsgs < 2 && userWords < 15 };
}

const firstPrompt = (conv) => conv.messages.find((m) => m.role === 'user')?.text || '';

/** Free local classification (keyword rules) for chats the LLM did not label. */
function applyLocal(item) {
  item.category = CATEGORIES.includes(categorize(item.conv.title, firstPrompt(item.conv))) ? categorize(item.conv.title, firstPrompt(item.conv)) : 'Other';
  item.topic = cleanTopic(item.conv.title, 'Misc chats');
  item.sig = item.sig ?? 1;
}

function localSetup(conversations, year) {
  const y = resolveYear(conversations, year);
  const convs = filterYear(conversations, y);
  const stats = computeStats(convs, { year: y });
  return { year: y, convs, stats, facts: convs.map(convFacts) };
}

// ------------------------------------------------------------ cost estimates

const synthTokensIn = (deep, months) =>
  OVERHEAD.synthSys + SYNTH_V2_EXTRA + 1700 + 15 * 20 + months * 150 + deep * DIGEST_TOK + POOL_MAX * 50;

function extractTokens(compTokens, nQuotes) {
  return compTokens + 25 * nQuotes + 40;
}

/**
 * Estimated USD for extract + months + synth. tokList = per-convo extract input tokens;
 * shape = { chats: non-trivial chat count, months: active months, premium }.
 */
function estimateDeepUsd(tokList, { chats, months, premium }) {
  const batches = Math.ceil(tokList.length / BUDGET.extractBatch);
  const tin = tokList.reduce((x, y) => x + y, 0) + batches * OVERHEAD.extractSys;
  const extract = price(MODELS.extract, tin, tokList.length * OUT_TOK.extractItem);
  const monthsIn = chats * ROW_TOK + tokList.length * DIGEST_TOK + months * OVERHEAD.monthSys;
  const monthsUsd = months ? price(MODELS.extract, monthsIn, months * OUT_TOK.month) : 0;
  const synthModel = premium ? MODELS.synthPremium : MODELS.synth;
  return extract + monthsUsd + price(synthModel, synthTokensIn(tokList.length, months), OUT_TOK.synth);
}

/** Drop lowest-priority picks (list is priority-ordered) until the budget fits. */
function shrinkToBudget(tokList, spent, shape) {
  const limit = BUDGET.maxUsd * BUDGET_SAFETY;
  let n = tokList.length;
  while (n > 0 && spent + estimateDeepUsd(tokList.slice(0, n), shape) > limit) n -= Math.max(1, Math.ceil(n / 40));
  return Math.max(0, n);
}

function triageUsd(facts) {
  const lines = facts.filter((f) => !f.trivial);
  const tin = lines.reduce((x, f) => x + estimateTokens(triageLine(f.conv)) + 6, 0)
    + Math.ceil(lines.length / BUDGET.triageBatch) * OVERHEAD.triageSys;
  return { usd: price(MODELS.triage, tin, lines.length * OUT_TOK.triageItem), tokens: tin };
}

const distinctMonths = (facts) => new Set(facts.map((f) => ym(f.conv.createdAt))).size;

/** Local, API-free plan so the UI can show an estimate before running. */
export function estimatePlan(conversations, { year } = {}) {
  const { convs, facts } = localSetup(conversations, year);
  const tri = triageUsd(facts);
  const live = facts.filter((f) => !f.trivial);
  const eligible = [...live].sort((a, b) => b.userWords - a.userWords).slice(0, BUDGET.maxDeepRead);
  const toks = eligible.map((f) => extractTokens(estimateTokens(compressConversation(f.conv, { maxChars: COMPRESS_CHARS })), 3));
  const sparse = convs.length < SPARSE_BELOW;
  const shape = { chats: live.length, months: sparse ? 0 : distinctMonths(live), premium: false };
  const n = shrinkToBudget(toks, tri.usd, shape);
  const usd = (premium) => tri.usd + (live.length ? estimateDeepUsd(toks.slice(0, n), { ...shape, premium }) : 0);
  return {
    convs: convs.length,
    triageTokens: tri.tokens,
    deepReadCount: n,
    estUsd: usd(false),
    estUsdPremium: usd(true),
    sparse,
  };
}

// ------------------------------------------------------------ triage

const cleanTopic = (t, fallback) => {
  const s = String(t ?? '').replace(/[^\p{L}\p{N}&' -]/gu, ' ').replace(/\s+/g, ' ').trim();
  return s ? s.split(' ').slice(0, 5).join(' ') : fallback;
};

/** Apply a compact row [id, categoryIndex, topic, sig] (or an empty one) to an item. */
function applyTriage(item, row = []) {
  const sig = Math.max(0, Math.min(3, Math.round(Number(row[3])) || 0));
  item.category = CATEGORIES[Number(row[1])] ?? 'Other';
  item.topic = cleanTopic(row[2], cleanTopic(item.conv.title, 'Misc chats'));
  item.sig = sig;
}

async function runTriage(items, ctx) {
  const batches = chunk(items, BUDGET.triageBatch);
  let done = 0;
  ctx.progress('triage', 0, batches.length, `Sorting ${items.length} chats`);
  await pool(batches, BUDGET.concurrency, async (batch) => {
    const lines = batch.map((it, i) => ({ id: i + 1, line: triageLine(it.conv) }));
    try {
      const res = await chatJSON({
        apiKey: ctx.apiKey, model: MODELS.triage.id, system: TRIAGE_SYSTEM, user: buildTriageUser(lines),
        schemaName: SCHEMA_NAMES.triage, schema: TRIAGE_SCHEMA, fallbackModel: FALLBACK_CHEAP.id,
        maxTokens: batch.length * 28 + 200, temperature: 0.1, signal: ctx.signal,
      });
      ctx.meter.add('triage', res);
      for (const row of Array.isArray(res.data?.rows) ? res.data.rows : []) {
        const it = Array.isArray(row) ? batch[Number(row[0]) - 1] : null;
        if (it) applyTriage(it, row);
      }
    } catch (e) {
      if (isFatalError(e)) throw e;
    }
    ctx.progress('triage', ++done, batches.length, `Sorted ${done} of ${batches.length} batches`);
  }, ctx.signal);
  for (const it of items) if (!it.category) applyLocal(it);
}

// ------------------------------------------------------------ selection

function scoreItem(it, catCounts, quoteCount, cringeCount = 0) {
  const rare = 1 / Math.sqrt(catCounts.get(it.category) || 1);
  return it.sig * 3 + Math.log2(1 + it.userWords) / 2 + (quoteCount ? 0.7 : 0) + (cringeCount ? 1 : 0) + rare;
}

/** Priority-ordered picks: category/month coverage first, then best remaining by score. */
function selectDeepReads(items, max) {
  const byScore = [...items].sort((a, b) => b.score - a.score);
  const picked = new Set();
  const take = (arr, k) => { for (const it of arr.slice(0, k)) picked.add(it); };
  const groups = (keyFn) => {
    const m = new Map();
    for (const it of byScore) { const k = keyFn(it); (m.get(k) || m.set(k, []).get(k)).push(it); }
    return m;
  };
  for (const list of groups((i) => i.category).values()) if (list.length >= 3) take(list, 1);
  for (const list of groups((i) => monthIdx(i.conv.createdAt)).values()) take(list, 2);
  const mandatory = byScore.filter((i) => picked.has(i));
  const rest = byScore.filter((i) => !picked.has(i));
  return mandatory.concat(rest).slice(0, max);
}

// ------------------------------------------------------------ extract

function cleanExtract(r, allowedIds) {
  const trim = (v, n) => String(v ?? '').trim().split(/\s+/).slice(0, n).join(' ');
  return {
    summary: trim(r.summary, 20),
    vibe: VIBES.includes(r.vibe) ? r.vibe : 'focused',
    outcome: trim(r.outcome, 10),
    quoteIds: (Array.isArray(r.quoteIds) ? r.quoteIds : []).filter((q) => allowedIds.has(q)).slice(0, 2),
    funny: trim(r.funny, 15),
  };
}

/** compressConversation's own header carries the real conv id; we number chats per call instead. */
const transcriptBody = (conv) => compressConversation(conv, { maxChars: COMPRESS_CHARS }).split('\n').slice(1).join('\n');

async function runExtract(picks, quotesByConv, ctx) {
  const batches = chunk(picks, BUDGET.extractBatch);
  let done = 0;
  ctx.progress('extract', 0, batches.length, `Reading ${picks.length} chats closely`);
  await pool(batches, BUDGET.concurrency, async (batch) => {
    const inputs = batch.map((it, i) => ({
      id: i + 1,
      title: it.conv.title,
      date: ym(it.conv.createdAt),
      transcript: transcriptBody(it.conv),
      quotes: (quotesByConv.get(it.conv.id) || []).map((q) => ({ id: q.id, text: q.text, tags: q.tags })),
    }));
    try {
      const res = await chatJSON({
        apiKey: ctx.apiKey, model: MODELS.extract.id, system: EXTRACT_SYSTEM, user: buildExtractUser(inputs),
        schemaName: SCHEMA_NAMES.extract, schema: EXTRACT_SCHEMA, fallbackModel: FALLBACK_CHEAP.id,
        maxTokens: batch.length * 140 + 200, temperature: 0.2, signal: ctx.signal,
      });
      ctx.meter.add('extract', res);
      for (const r of res.data?.items || []) {
        const idx = Number(r.id) - 1;
        if (!batch[idx]) continue;
        const allowed = new Set(inputs[idx].quotes.map((q) => q.id));
        batch[idx].extract = cleanExtract(r, allowed);
      }
    } catch (e) {
      if (isFatalError(e)) throw e;
    }
    ctx.progress('extract', ++done, batches.length, `Read ${done} of ${batches.length} batches`);
  }, ctx.signal);
}

// ------------------------------------------------------------ topics & categories

const singular = (w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const tokenize = (label) => new Set(label.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean).map(singular));

function jaccard(a, b) {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter || 1);
}

const mostCommon = (list) => {
  const m = new Map();
  for (const x of list) m.set(x, (m.get(x) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
};

const dayKey = (ms) => { const d = new Date(ms); return `${ym(ms)}-${String(d.getDate()).padStart(2, '0')}`; };

const monthKey = (ms) => ym(ms);

/** Usage totals for a group of items: chats, messages, words, share, minutes, firstMonth, lastMonth. */
function usage(members, totalMsgs) {
  let messages = 0; let wordsN = 0; let minutes = 0;
  const months = [];
  for (const m of members) {
    messages += m.userMsgs || 0;
    wordsN += m.userWords || 0;
    minutes += (m.userWords || 0) / 40 + (m.asstWords || 0) / 250;
    if (m.conv?.createdAt) months.push(monthKey(m.conv.createdAt));
  }
  months.sort();
  return {
    chats: members.length, messages, words: wordsN,
    share: totalMsgs > 0 ? messages / totalMsgs : 0,
    minutes: Math.round(minutes),
    firstMonth: months[0] ?? null, lastMonth: months[months.length - 1] ?? null,
  };
}

const sumMsgs = (items) => items.reduce((x, it) => x + (it.userMsgs || 0), 0);

/**
 * Merge near-identical topic labels and rank by sustained use, not one binge:
 * score = distinctDays*2 + distinctMonths*3 + count. totalMsgs = the year's user messages (share base).
 */
export function clusterTopics(items, limit = 15, totalMsgs = sumMsgs(items)) {
  const clusters = [];
  for (const it of items) {
    const tok = tokenize(it.topic);
    const hit = clusters.find((c) => jaccard(c.tokens, tok) >= 0.5);
    if (hit) { hit.members.push(it); continue; }
    clusters.push({ tokens: tok, members: [it] });
  }
  return clusters
    .map((c) => {
      const days = new Set(c.members.map((m) => dayKey(m.conv.createdAt))).size;
      const months = new Set(c.members.map((m) => ym(m.conv.createdAt))).size;
      return {
        score: days * 2 + months * 3 + c.members.length,
        label: mostCommon(c.members.map((m) => m.topic)),
        category: mostCommon(c.members.map((m) => m.category)),
        count: c.members.length, months, days,
        ...usage(c.members, totalMsgs),
        convIds: c.members.map((m) => m.conv.id),
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ score, ...topic }) => topic);
}

/** share = share of chats (sums to 1); msgShare = share of the year's user messages. */
export function categoryTable(items, totalMsgs = sumMsgs(items)) {
  const groups = new Map();
  for (const it of items) (groups.get(it.category) || groups.set(it.category, []).get(it.category)).push(it);
  const total = items.length || 1;
  return [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([name, list]) => {
      const u = usage(list, totalMsgs);
      return { name, count: list.length, ...u, share: list.length / total, msgShare: u.share };
    });
}

// ------------------------------------------------------------ month rollups

const clean = (v) => String(v ?? '').replace(/\s*\|\s*/g, ' / ').replace(/\s+/g, ' ').trim();
const topTopics = (list, n) => {
  const m = new Map();
  for (const it of list) m.set(it.topic, (m.get(it.topic) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([t]) => t);
};

/** Deterministic rollup used when the model call fails, so every month is always covered. */
function localRollup(month, list) {
  const themes = topTopics(list, 3);
  return { month, chats: list.length, summary: `${list.length} chats, mostly ${themes.join(', ') || 'assorted questions'}.`, themes, shift: '', vibe: 'focused', learned: '', cringe: '' };
}

function cleanRollup(raw, month, list) {
  const base = localRollup(month, list);
  const r = raw && typeof raw === 'object' ? raw : {};
  const themes = (Array.isArray(r.themes) ? r.themes : []).map(clean).filter(Boolean).slice(0, 3);
  return {
    month, chats: list.length,
    summary: clean(r.summary) || base.summary,
    themes: themes.length ? themes : base.themes,
    shift: clean(r.shift).split(' ').slice(0, 15).join(' '),
    vibe: VIBES.includes(r.vibe) ? r.vibe : base.vibe,
    learned: clean(r.learned).split(' ').slice(0, 8).join(' '),
    cringe: clean(r.cringe).split(' ').slice(0, 12).join(' '),
  };
}

/** One cheap call per active month, fed EVERY triaged chat of that month plus its deep-read digests. */
async function runMonths(items, picks, stats, ctx) {
  const groups = new Map();
  for (const it of [...items].sort((a, b) => a.conv.createdAt - b.conv.createdAt)) {
    const k = ym(it.conv.createdAt);
    (groups.get(k) || groups.set(k, []).get(k)).push(it);
  }
  const keys = [...groups.keys()].sort();
  let done = 0;
  ctx.progress('months', 0, keys.length, 'Looking at your year month by month');
  const out = await pool(keys, BUDGET.concurrency, async (month, idx) => {
    const list = groups.get(month);
    const rows = [...list].sort((a, b) => b.sig - a.sig).slice(0, MONTH_ROWS_MAX)
      .map((it) => `${clean(it.conv.title).slice(0, 70)} | ${it.category} | ${it.topic} | ${it.sig}`);
    const digests = picks.filter((it) => it.extract?.summary && ym(it.conv.createdAt) === month)
      .map((it) => `${it.topic} | ${it.extract.summary} | ${it.extract.vibe}${it.extract.funny ? ` | funny: ${it.extract.funny}` : ''}`);
    const prev = idx > 0 ? topTopics(groups.get(keys[idx - 1]), 3) : [];
    let raw = null;
    try {
      const res = await chatJSON({
        apiKey: ctx.apiKey, model: MODELS.extract.id, system: MONTH_SYSTEM, schemaName: SCHEMA_NAMES.months,
        schema: MONTH_SCHEMA, fallbackModel: FALLBACK_CHEAP.id, maxTokens: 600, temperature: 0.3, signal: ctx.signal,
        user: buildMonthUser({
          month, chats: list.length, userMessages: stats.byMonth?.[Number(month.slice(5)) - 1] ?? 0,
          rows, digests, prevTopics: prev,
        }),
      });
      ctx.meter.add('months', res);
      raw = res.data;
    } catch (e) {
      if (isFatalError(e)) throw e;
    }
    ctx.progress('months', ++done, keys.length, `Summarized ${done} of ${keys.length} months`);
    return cleanRollup(raw, month, list);
  }, ctx.signal);
  return out;
}

// ------------------------------------------------------------ synth

function buildQuotePool(quotes, extracted, convTitle) {
  const chosen = new Set(extracted.flatMap((it) => it.extract?.quoteIds || []));
  const ranked = [...quotes].sort((a, b) => quoteRank(b) - quoteRank(a));
  const pool = quotes.filter((q) => chosen.has(q.id));
  for (const q of ranked) if (pool.length < POOL_MAX && !chosen.has(q.id)) pool.push(q);
  return pool.slice(0, POOL_MAX).map((q) => ({
    q,
    line: `${q.id} | ${q.ts ? ym(q.ts) : '?'} | ${(q.tags || []).join(',')} | ${q.text.slice(0, 220).replace(/\s+/g, ' ')} | ${convTitle.get(q.convId) || ''}`,
  }));
}

function buildDigest(extracted) {
  return extracted
    .filter((it) => it.extract && it.extract.summary)
    .sort((a, b) => a.conv.createdAt - b.conv.createdAt)
    .map((it) => `${ym(it.conv.createdAt)} | ${it.topic} | ${it.extract.summary} | ${it.extract.vibe}`);
}

// ------------------------------------------------------------ main

/** Wildcard-first fill: LLM wildcards to ask for = clamp(34 - slides a dry-run Deep cut yields without a narrative, 2, 6). */
export function wildcardsWantedFor(deepCount) {
  return Math.max(2, Math.min(6, 34 - deepCount));
}

/** Insight pool for the UI. Pass the narrative once it exists so quotes/wildcards become insights. */
function makeInsights({ stats, categories, topics, months, quotes, archetype, narrative = null, referenced = null }) {
  try {
    return buildInsights({
      stats, categories, topics, months, quotes, quoteCandidates: quotes, archetype, narrative,
      ...(referenced ? { quotesById: referenced } : {}),
    }) || [];
  } catch (e) {
    return [];
  }
}

function assemble({ stats, categories, topics, months = [], narrative, quotes, cost, sparse, archetypePick }) {
  const referenced = {};
  for (const pick of narrative.quotes) {
    const q = quotes.find((x) => x.id === pick.id);
    if (q) referenced[q.id] = q;
  }
  const insights = makeInsights({ stats, categories, topics, months, quotes, archetype: archetypePick, narrative, referenced });
  return {
    version: 1, generatedAt: new Date().toISOString(), stats, categories, topics, months,
    quotes: referenced, narrative, insights, archetypePick, cost, sparse,
  };
}

export async function runPipeline({ conversations, apiKey, year, premium = false, onProgress, signal }) {
  const meter = new CostMeter();
  const progress = (stage, done, total, message) =>
    onProgress?.({ stage, done, total, message, cost: meter.snapshot() });
  const ctx = { apiKey, signal, meter, progress };

  // Stage 0: local
  progress('parse', 0, 1, 'Crunching your numbers');
  const { convs, stats, facts } = localSetup(conversations, year);
  const sparse = convs.length < SPARSE_BELOW;
  const quotes = mineQuotes(convs, { year: stats.year });
  const convTitle = new Map(convs.map((c) => [c.id, c.title]));
  progress('parse', 1, 1, `${convs.length} conversations in ${stats.year}`);

  // Stage 1: triage (trivial chats never leave the device; they get a free local category)
  const items = facts.filter((f) => !f.trivial);
  for (const f of facts) if (f.trivial) applyLocal(f);
  await runTriage(items, ctx);
  const trivialCount = facts.length - items.length;

  // Stage 2: local selection
  progress('select', 0, 1, 'Picking the chats worth a close read');
  const quotesByConv = new Map();
  for (const q of [...quotes].sort((a, b) => quoteRank(b) - quoteRank(a))) {
    const list = quotesByConv.get(q.convId) || [];
    if (list.length < MAX_QUOTES_PER_CONVO) quotesByConv.set(q.convId, list.concat(q));
  }
  const catCounts = new Map();
  for (const it of items) catCounts.set(it.category, (catCounts.get(it.category) || 0) + 1);
  for (const it of items) {
    const qs = quotesByConv.get(it.conv.id) || [];
    it.score = scoreItem(it, catCounts, qs.length, qs.filter(isCringe).length);
  }
  const ordered = selectDeepReads(items, BUDGET.maxDeepRead);
  const toks = ordered.map((it) => extractTokens(
    estimateTokens(compressConversation(it.conv, { maxChars: COMPRESS_CHARS })),
    (quotesByConv.get(it.conv.id) || []).length,
  ));
  const shape = { chats: items.length, months: sparse ? 0 : distinctMonths(items), premium };
  const picks = ordered.slice(0, shrinkToBudget(toks, meter.usd, shape));
  progress('select', 1, 1, `${picks.length} chats selected for a close read`);

  // Stage 3: extract
  await runExtract(picks, quotesByConv, ctx);

  // Stage 3b: one rollup per active month, covering every triaged chat
  const months = items.length && !sparse ? await runMonths(items, picks, stats, ctx) : [];

  // Stage 4: topics + categories (local), archetype + insight candidates (local), then synth
  const totalMsgs = stats.totals?.userMessages || sumMsgs(items);
  const categories = categoryTable(items, totalMsgs);
  const topics = clusterTopics(items, 15, totalMsgs);
  const archetypePick = pickArchetype(stats, categories);
  const poolEntries = buildQuotePool(quotes, picks, convTitle);
  const poolIds = new Set(poolEntries.map((p) => p.q.id));
  const dry = makeInsights({ stats, categories, topics, months, quotes, archetype: archetypePick });
  const candidates = candidateInsights(dry, 40);
  const wildcardsWanted = wildcardsWantedFor(sparse ? 34 : selectInsights(dry, { cut: 'deep' }).length);
  const candidateIds = new Set(candidates.map((c) => c.id));
  const fallback = templateNarrative(stats, { topics, categories, months, archetype: archetypePick, quotes: poolEntries.map((p) => p.q) });

  progress('synth', 0, 1, 'Writing your story');
  let raw = null;
  let synthUser = '';
  if (items.length) {
    try {
      const model = premium ? MODELS.synthPremium : MODELS.synth;
      synthUser = buildSynthUser({
        stats, categories, topics, months, trivialCount, insights: candidates, archetype: archetypePick,
        digest: buildDigest(picks), quotePool: poolEntries.map((p) => p.line), wildcardsWanted,
      });
      const res = await chatJSON({
        apiKey, model: model.id, system: SYNTH_SYSTEM, schemaName: SCHEMA_NAMES.synth, schema: NARRATIVE_SCHEMA,
        user: synthUser, maxTokens: 6000, temperature: 0.85, signal,
      });
      meter.add('synth', res);
      raw = res.data;
    } catch (e) {
      if (isFatalError(e)) throw e;
    }
  }
  const narrative = normalizeNarrative(raw, fallback, poolIds, poolEntries.map((p) => p.q), {
    lineIds: candidateIds, archetype: archetypePick, months, topics, groundText: synthUser,
  });
  progress('synth', 1, 1, raw ? 'Story written' : 'Story written from templates');

  const analysis = assemble({ stats, categories, topics, months, narrative, quotes, cost: meter.snapshot(), sparse, archetypePick });
  progress('done', 1, 1, `Done for $${meter.usd.toFixed(4)}`);
  return analysis;
}

/** Free mode: no LLM at all. Local keyword categories + topics, narrative from templates. */
export function buildLocalOnlyAnalysis(conversations, { year } = {}) {
  const { convs, stats, facts } = localSetup(conversations, year);
  const quotes = mineQuotes(convs, { year: stats.year });
  const items = facts.filter((f) => !f.trivial);
  const titleWords = (stats.topTitleWords || []).map((w) => w.word);
  for (const it of items) {
    applyLocal(it);
    const t = it.conv.title.toLowerCase();
    const w = titleWords.find((x) => t.includes(x.toLowerCase()));
    if (w) it.topic = w[0].toUpperCase() + w.slice(1);
  }
  const totalMsgs = stats.totals?.userMessages || sumMsgs(items);
  const categories = categoryTable(items, totalMsgs);
  const topics = clusterTopics(items, 15, totalMsgs);
  const archetypePick = pickArchetype(stats, categories);
  const fallback = templateNarrative(stats, { topics, categories, months: [], archetype: archetypePick, quotes });
  const narrative = normalizeNarrative(null, fallback, new Set(quotes.map((q) => q.id)), quotes, {
    lineIds: new Set(), archetype: archetypePick, months: [], topics,
  });
  return assemble({
    stats, categories, topics, narrative, quotes, archetypePick, sparse: convs.length < SPARSE_BELOW,
    cost: { usd: 0, tokensIn: 0, tokensOut: 0, calls: 0, byStage: {} },
  });
}

export { fmt as formatNumber };
