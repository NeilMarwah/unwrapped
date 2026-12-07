// node --test test/pipeline.test.mjs  (fetch is mocked; no network)
import test from 'node:test';
import assert from 'node:assert/strict';
import { runPipeline, buildLocalOnlyAnalysis, estimatePlan, clusterTopics } from '../js/pipeline.js';
import { chatJSON, extractJSON, CostMeter } from '../js/llm.js';
import { CATEGORIES, MODELS } from '../js/config.js';
import { selectInsights } from '../js/insights.js';
import { TEMPLATE_IDS } from '../js/narrative.js';

const YEAR = 2025;
const T = (m, d, h = 14) => new Date(YEAR, m, d, h, 0, 0).getTime();

function conv(i, month, title, userTexts) {
  const messages = [];
  userTexts.forEach((t, k) => {
    const ts = T(month, 3 + k, k === 0 ? 2 : 14);
    messages.push({ role: 'user', text: t, ts });
    messages.push({ role: 'assistant', text: `Sure. Here is a long helpful answer number ${k} about ${title}.`, ts: ts + 1000 });
  });
  return { id: `chatgpt:${i}`, source: 'chatgpt', title, createdAt: T(month, 3), updatedAt: T(month, 4), model: 'gpt-4o', branches: 0, messages };
}

function makeConvs(count = 30) {
  const list = [];
  const specs = [
    ['Python bug', ['why is my python script crashing again pls fix it', 'STILL BROKEN!!! it does not work', 'thanks that worked finally']],
    ['Essay help', ['can you help me write my college essay intro', 'make it shorter please', 'bro that is wrong, again']],
    ['Dinner ideas', ['what should i eat tonight, i have rice and eggs', 'something else pls']],
    ['Trip plan', ['plan a 3 day trip to lisbon for me', 'add food spots please', 'thank you so much']],
    ['Gym plan', ['build me a beginner gym routine with 3 days a week', 'make it 4 days instead']],
  ];
  let i = 0;
  for (let k = 0; k < count; k++) {
    const [title, texts] = specs[k % specs.length];
    list.push(conv(i++, k % 12, `${title} ${k}`, texts));
  }
  list.push(conv(i++, 5, 'hi', ['hi'])); // trivial: skipped locally
  return list;
}

// ---------------------------------------------------------------- fetch mock

function installFetch({ badQuoteId = true, formatReject = false, synthContent = null } = {}) {
  const log = { calls: [], usd: 0, rejected: 0 };
  const prices = (id) => [...Object.values(MODELS)].find((m) => m.id === id);
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    const rf = body.response_format;
    if (formatReject && rf.type === 'json_schema' && log.rejected < 1) {
      log.rejected++;
      return new Response(JSON.stringify({ error: { message: 'response_format not supported' } }), { status: 400 });
    }
    const stage = rf.json_schema?.name ?? ['Label', 'read compressed', 'ONE month', 'script'].find((k) => body.messages[0].content.includes(k));
    const user = body.messages[1].content;
    let content;
    let usage;
    if (stage === 'unwrapped_triage' || stage === 'Label') {
      const ids = [...user.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]));
      content = { rows: ids.slice(0, ids.length - 1).map((id, k) => [id, k % 4, k % 2 ? 'Python debugging' : 'College essays', k % 4]) };
      usage = { prompt_tokens: 1000, completion_tokens: 200 };
    } else if (stage === 'unwrapped_months' || stage === 'ONE month') {
      content = { month: user.match(/MONTH (\S+):/)[1], summary: 'You mixed code and essays.', themes: ['Python debugging', 'College essays', 'Trips'], shift: 'More essays than before', vibe: 'focused', learned: 'Learned to structure an essay argument properly today', cringe: '' };
      usage = { prompt_tokens: 2000, completion_tokens: 150 };
    } else if (stage === 'unwrapped_extract' || stage === 'read compressed') {
      const ids = [...user.matchAll(/\[#(\d+)\]/g)].map((m) => Number(m[1]));
      content = { items: ids.map((id) => ({ id, summary: 'You fixed something stubborn.', vibe: 'frustrated', outcome: 'Solved eventually', quoteIds: ['q_nope'], funny: '' })) };
      usage = { prompt_tokens: 3000, completion_tokens: 300 };
    } else {
      const ids = [...user.matchAll(/^(q\d+) \|/gm)].map((m) => m[1]);
      const picks = ids.slice(0, 2).map((id) => ({ id, setup: 'Setup line.', roast: 'Roast line.' }));
      if (badQuoteId) picks.push({ id: 'q_bad', setup: 'x', roast: 'y' });
      const candText = user.split('CANDIDATE INSIGHTS')[1]?.split('\n\n')[0] ?? '';
      const candIds = [...candText.matchAll(/^(\w+) \| [\d.]+ \|/gm)].map((m) => m[1]);
      const topic = user.split('TOP TOPICS')[1]?.split('\n')[1]?.split(' | ')[0] ?? '';
      const ctx = { candIds, topic, user };
      content = synthContent ? synthContent(picks, ctx) : {
        theme: { title: 'The Year of Fix It', tagline: 'One tagline.' }, quotes: picks, overview: { short: 'Short.', long: 'Long.' },
        archetype: { id: 'made_up', name: 'The Renamed One', line: 'Archetype line from the LLM.', roast: 'Archetype roast from the LLM.' },
        lines: [
          { id: candIds[0], kicker: 'Custom kicker', line: 'Custom LLM line for the first candidate, 412 reasons.' },
          { id: 'not_a_real_id', kicker: 'x', line: 'This must be dropped.' },
        ],
        vetoes: [candIds[1], 'not_a_real_id'],
        wildcards: [
          { id: 'w1', kicker: 'Obsession detected', big: topic, line: `You keep returning to ${topic}.`, basis: topic },
          { id: 'w2', kicker: 'Made up', big: '9,999 times', line: 'Invented number nobody computed, 777 times.', basis: topic },
          { id: 'w3', kicker: 'Ungrounded', big: 'x', line: 'No basis here.', basis: 'nonsense basis' },
        ],
        growth: { line: 'You really improved.', timeline: [{ month: '2025-01', learned: 'Sharper essay arguments' }] },
      };
      usage = { prompt_tokens: 8000, completion_tokens: 900 };
    }
    log.calls.push(stage);
    const price = prices(body.model);
    log.usd += (usage.prompt_tokens * price.inPerM + usage.completion_tokens * price.outPerM) / 1e6;
    return new Response(JSON.stringify({ choices: [{ message: { content: '```json\n' + JSON.stringify(content) + '\n```' } }], usage }), { status: 200 });
  };
  return log;
}

function assertValidAnalysis(a) {
  assert.equal(a.version, 1);
  assert.ok(!Number.isNaN(Date.parse(a.generatedAt)));
  assert.ok(a.stats && a.stats.totals);
  assert.ok(Array.isArray(a.categories));
  assert.ok(a.topics.length <= 15);
  assert.equal(typeof a.sparse, 'boolean');
  const n = a.narrative;
  for (const k of ['theme', 'archetype', 'overview', 'lines', 'growth', 'prediction', 'outro']) assert.ok(n[k], k);
  for (const k of TEMPLATE_IDS) {
    assert.equal(typeof n.lines[k]?.line, 'string', k);
    assert.ok(n.lines[k].line.length > 0, k);
    assert.equal(typeof n.lines[k].kicker, 'string', k);
  }
  assert.ok(Array.isArray(n.vetoes) && Array.isArray(n.wildcards) && n.wildcards.length <= 4);
  assert.ok(Array.isArray(n.growth.timeline));
  assert.ok(n.archetype.id && n.archetype.name && n.archetype.line && n.archetype.roast);
  assert.ok(Array.isArray(a.insights) && a.insights.length > 0);
  assert.ok(a.archetypePick && a.archetypePick.id === n.archetype.id);
  assert.ok(a.topics.every((t) => t.messages >= 0 && t.share >= 0 && t.share <= 1 && 'minutes' in t && t.firstMonth && t.lastMonth && t.chats === t.count));
  assert.ok(n.topTopics.length >= 1 && n.topTopics.length <= 5);
  assert.ok(n.eras.length >= 3 && n.eras.length <= 4);
  assert.ok(n.quotes.length >= 3);
  for (const q of n.quotes) assert.ok(a.quotes[q.id], `quote ${q.id} in map`);
  assert.deepEqual(Object.keys(a.quotes).sort(), n.quotes.map((q) => q.id).sort());
  assert.ok(a.cost && 'usd' in a.cost && a.cost.byStage);
}

// ---------------------------------------------------------------- tests

test('runPipeline produces a contract-valid Analysis and adds up cost', async () => {
  const log = installFetch();
  const events = [];
  const a = await runPipeline({ conversations: makeConvs(), apiKey: 'sk-test', year: YEAR, onProgress: (e) => events.push(e) });
  assertValidAnalysis(a);
  for (const k of ['unwrapped_triage', 'unwrapped_extract', 'unwrapped_months', 'unwrapped_synth']) assert.ok(log.calls.includes(k), k);
  assert.equal(a.sparse, false);
  assert.ok(a.months.length === 12 && a.months.every((m) => m.themes.length === 3 && m.chats > 0 && m.learned && m.cringe === ''));
  assert.ok(a.topics.every((t) => t.months >= 1 && t.days >= 1));
  assert.equal(a.cost.calls, log.calls.length);
  assert.ok(Math.abs(a.cost.usd - log.usd) < 1e-9);
  const stageSum = Object.values(a.cost.byStage).reduce((s, x) => s + x.usd, 0);
  assert.ok(Math.abs(stageSum - a.cost.usd) < 1e-9);
  assert.ok(a.cost.usd < 0.2);
  // trivial chat is excluded from categories
  assert.equal(a.categories.reduce((s, c) => s + c.count, 0), 30);
  assert.ok(a.categories.every((c) => CATEGORIES.includes(c.name)));
  const stages = new Set(events.map((e) => e.stage));
  for (const s of ['parse', 'triage', 'select', 'extract', 'months', 'synth', 'done']) assert.ok(stages.has(s), s);
  assert.equal(events.at(-1).stage, 'done');
});

test('bad quote ids are dropped and filled from top candidates', async () => {
  installFetch({ badQuoteId: true });
  const a = await runPipeline({ conversations: makeConvs(), apiKey: 'sk-test', year: YEAR });
  assert.ok(!a.narrative.quotes.some((q) => q.id === 'q_bad'));
  assert.ok(!('q_bad' in a.quotes));
  assert.ok(a.narrative.quotes.length >= 3); // only 2 valid picks came back: topped up
  assert.equal(a.narrative.theme.title, 'The Year of Fix It'); // valid LLM text kept
  assert.ok(a.narrative.lines.volume.line.length > 0); // missing field filled by template
});

test('banned phrases and near-duplicate lines are replaced by templates', async () => {
  let ids;
  installFetch({
    synthContent: (picks, ctx) => {
      ids = ctx.candIds.slice(0, 3);
      return {
        quotes: picks,
        lines: [
          { id: ids[0], kicker: 'A kicker', line: 'What a journey this year was for you and your chats.' },
          { id: ids[1], kicker: 'B kicker', line: 'You typed a lot of words into the box this year.' },
          { id: ids[2], kicker: 'C kicker', line: 'You typed a lot of words into the box this year!' },
        ],
        growth: { line: 'You got better at asking, and it shows in 2025.', timeline: [] },
      };
    },
  });
  const a = await runPipeline({ conversations: makeConvs(), apiKey: 'sk-test', year: YEAR });
  const l = a.narrative.lines;
  assert.ok(!/journey/i.test(l[ids[0]].line));
  assert.equal(l[ids[1]].line, 'You typed a lot of words into the box this year.'); // first copy kept
  assert.equal(l[ids[1]].kicker, 'B kicker');
  assert.notEqual(l[ids[2]].line, 'You typed a lot of words into the box this year!'); // duplicate replaced
  assert.equal(a.narrative.growth.line, 'You got better at asking, and it shows in 2025.');
});

test('Narrative v2: archetype not renamed, unknown ids dropped, vetoes honored, wildcards grounded', async () => {
  let ctxSeen;
  installFetch({ synthContent: null });
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.response_format.json_schema?.name === 'unwrapped_synth') ctxSeen = body.messages[1].content;
    return orig(url, init);
  };
  const a = await runPipeline({ conversations: makeConvs(), apiKey: 'sk-test', year: YEAR });
  const n = a.narrative;
  // synth input carries the v2 sections
  for (const h of ['CANDIDATE INSIGHTS', 'PICKED ARCHETYPE', 'RUDENESS SAMPLES', 'TEXTING SAMPLES', 'LONGEST PROMPT', '| learned:', 'of all your messages']) assert.ok(ctxSeen.includes(h), h);
  assert.ok(ctxSeen.includes(a.archetypePick.id));
  // archetype id/name forced
  assert.equal(n.archetype.id, a.archetypePick.id);
  assert.equal(n.archetype.name, a.archetypePick.name);
  assert.equal(n.archetype.line, 'Archetype line from the LLM.');
  // unknown ids dropped, valid LLM line kept
  assert.ok(!('not_a_real_id' in n.lines));
  assert.ok(Object.values(n.lines).some((v) => v.line.startsWith('Custom LLM line')));
  // vetoes honored by selectInsights
  assert.ok(n.vetoes.length >= 1 && !n.vetoes.includes('not_a_real_id'));
  for (const cut of ['quick', 'deep']) {
    const sel = selectInsights(a.insights, { cut, sparse: false, vetoes: n.vetoes });
    for (const v of n.vetoes) assert.ok(!sel.some((i) => i.id === v), `${cut} excludes ${v}`);
  }
  // wildcards: only the grounded one survives, ids renumbered
  assert.equal(n.wildcards.length, 1);
  assert.equal(n.wildcards[0].id, 'w1');
  assert.ok(a.topics.some((t) => t.label === n.wildcards[0].basis));
  // growth timeline from months[].learned
  assert.ok(n.growth.timeline.length >= 1 && n.growth.timeline.every((x) => /^\d{4}-\d{2}$/.test(x.month) && x.learned));
  assert.equal(n.growth.timeline.find((x) => x.month === '2025-01')?.learned, 'Sharper essay arguments');
});

test('thin data is flagged sparse and skips month rollups', async () => {
  const log = installFetch();
  const a = await runPipeline({ conversations: makeConvs(10), apiKey: 'sk-test', year: YEAR });
  assert.equal(a.sparse, true);
  assert.deepEqual(a.months, []);
  assert.ok(!log.calls.includes('unwrapped_months'));
  assertValidAnalysis(a);
});

test('topics rank by sustained use, not one binge', () => {
  const D = (m, d) => new Date(2025, m, d, 12).getTime();
  const mk = (topic, id, m, d) => ({ topic, category: 'Other', conv: { id, createdAt: D(m, d) } });
  const binge = Array.from({ length: 6 }, (_, k) => mk('Tax forms', 100 + k, 3, 1)); // 6 chats, 1 day
  const steady = [mk('Python debugging', 1, 0, 2), mk('Python debugging', 2, 2, 9), mk('Python debugging', 3, 5, 4), mk('Python debugging', 4, 8, 1)];
  const c = clusterTopics([...binge, ...steady]);
  assert.equal(c[0].label, 'Python debugging');
  assert.deepEqual([c[0].months, c[0].days, c[0].count], [4, 4, 4]);
});

test('falls back to json_object when response_format is rejected', async () => {
  const log = installFetch({ formatReject: true });
  const out = await chatJSON({
    apiKey: 'k', model: MODELS.triage.id, system: 'Label these', user: '1. a', schema: { type: 'object' }, schemaName: 'unwrapped_triage', baseDelayMs: 1,
  });
  assert.equal(log.rejected, 1);
  assert.ok(Array.isArray(out.data.rows));
});

test('retries 429 then succeeds; extractJSON handles fences and chatter', async () => {
  let n = 0;
  globalThis.fetch = async () => (++n < 3
    ? new Response('{}', { status: 429 })
    : new Response(JSON.stringify({ choices: [{ message: { content: 'Sure! {"a":1} hope that helps' } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.5 } })));
  const r = await chatJSON({ apiKey: 'k', model: 'x/y', system: 's', user: 'u', baseDelayMs: 1 });
  assert.equal(n, 3);
  assert.deepEqual(r.data, { a: 1 });
  assert.equal(r.usd, 0.5); // provider cost preferred
  assert.deepEqual(extractJSON('```json\n{"b":2}\n```'), { b: 2 });
  const m = new CostMeter();
  m.add('x', r);
  assert.equal(m.snapshot().calls, 1);
});

test('buildLocalOnlyAnalysis works without any API', () => {
  globalThis.fetch = () => { throw new Error('no network in free mode'); };
  const a = buildLocalOnlyAnalysis(makeConvs(), { year: YEAR });
  assertValidAnalysis(a);
  assert.equal(a.cost.usd, 0);
  assert.ok(a.categories.every((c) => CATEGORIES.includes(c.name)));
  assert.ok(a.categories.length > 1, 'local categories are not all Other');
  assert.ok(a.topics.length > 0);
  // all lines are templates: identical to templateNarrative output, no vetoes, no wildcards
  assert.deepEqual(a.narrative.vetoes, []);
  assert.deepEqual(a.narrative.wildcards, []);
  assert.ok(selectInsights(a.insights, { cut: 'quick', sparse: false, vetoes: [] }).length > 0);
});

test('single-provider (Gemini-only, no model names) still yields a complete analysis', async () => {
  const convs = makeConvs().map((c) => ({ ...c, id: c.id.replace('chatgpt', 'gemini'), source: 'gemini', model: null }));
  installFetch();
  const a = await runPipeline({ conversations: convs, apiKey: 'sk-test', year: YEAR });
  assertValidAnalysis(a);
  const text = JSON.stringify(a.narrative.lines);
  assert.ok(!/1 of 4|one of four|only used one/i.test(text));
  assert.ok(!/ChatGPT|Claude|AI Studio/.test(a.narrative.lines.sources.line), 'no claims about absent providers');
  const free = buildLocalOnlyAnalysis(convs, { year: YEAR });
  assertValidAnalysis(free);
  assert.match(free.narrative.lines.sources.line, /Monogamous with Gemini/);
  assert.ok(free.insights.some((i) => i.id === 'sources'));
});

test('cheating template reads like an academic integrity report', () => {
  globalThis.fetch = () => { throw new Error('no network'); };
  const a = buildLocalOnlyAnalysis(makeConvs(), { year: YEAR });
  const line = a.narrative.lines.cheating.line;
  assert.match(line, /Suspected academic integrity incidents/);
});

test('estimatePlan is local and clusterTopics merges near duplicates', () => {
  globalThis.fetch = () => { throw new Error('no network'); };
  const p = estimatePlan(makeConvs(), { year: YEAR });
  assert.ok(p.convs >= 12 && p.estUsd > 0 && p.estUsd < 0.2 && p.deepReadCount <= 120);
  console.log('estimatePlan fixture:', JSON.stringify(p));
  const mk = (topic, id) => ({ topic, category: 'Coding & Debugging', conv: { id } });
  const c = clusterTopics([mk('Python debugging', 1), mk('python Debugging', 2), mk('Python debugging', 3), mk('Meal plans', 4), mk('Meal plan', 5)]);
  assert.equal(c.length, 2);
  assert.equal(c[0].count, 3);
});
