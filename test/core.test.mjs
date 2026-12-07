// Run with: node --test test/core.test.mjs   (fixtures are generated on demand)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

import { parseFiles, parseChatGPT, parseClaude, parseGeminiActivity, parseAIStudio, detectAndParse, stripHtml } from '../js/parsers.js';
import { computeStats, filterYear, detectRude, detectTexting, detectCheating } from '../js/stats.js';
import { mineQuotes, quoteContext } from '../js/quotes.js';
import { compressConversation, triageLine, estimateTokens } from '../js/compress.js';

const here = dirname(fileURLToPath(import.meta.url));
const FX = join(here, 'fixtures');
if (!existsSync(join(FX, 'expected.json'))) execFileSync('node', [join(here, 'make-fixtures.mjs')]);

const readJson = (name) => JSON.parse(readFileSync(join(FX, name), 'utf8'));
const expected = readJson('expected.json');
const gpt = parseChatGPT(readJson('chatgpt-conversations.json'));
const claude = parseClaude(readJson('claude-conversations.json'));
const gemini = parseGeminiActivity(readJson('gemini-MyActivity.json'));
const studio = ['aistudio-trip-planner', 'aistudio-sql-helper', 'aistudio-story-ideas']
  .flatMap((n) => parseAIStudio(readJson(n), n, Date.UTC(2026, 5, 1)).conversations);

const all = [...gpt.conversations, ...claude.conversations, ...gemini.conversations, ...studio];
const userCount = (convs) => convs.reduce((n, c) => n + c.messages.filter((m) => m.role === 'user').length, 0);

test('ChatGPT parser: counts, branches, models, skipped roles', () => {
  assert.equal(gpt.conversations.length, expected.chatgpt.conversations);
  assert.equal(userCount(gpt.conversations), expected.chatgpt.userMessages);
  assert.ok(gpt.conversations.some((c) => c.branches > 0));
  assert.ok(gpt.conversations.every((c) => c.id.startsWith('chatgpt:') && c.messages.length));
  assert.ok(gpt.conversations.some((c) => c.model === 'gpt-5'));
  assert.ok(gpt.conversations.every((c) => c.messages.every((m) => (m.role === 'user' || m.role === 'assistant') && m.text)));
  assert.equal(gpt.warnings.length, 0);
});

test('Claude parser: branches from parent_message_uuid', () => {
  assert.ok(claude.conversations.some((c) => c.branches > 0));
  const one = parseClaude([{ uuid: 'x', name: 'n', created_at: '2026-01-01T00:00:00Z', chat_messages: [
    { uuid: 'a', sender: 'human', text: 'hi', parent_message_uuid: 'root' },
    { uuid: 'b', sender: 'assistant', text: 'yo', parent_message_uuid: 'a' },
    { uuid: 'c', sender: 'assistant', text: 'yo2', parent_message_uuid: 'a' }] }]);
  assert.equal(one.conversations[0].branches, 1);
});

test('Claude parser: counts and content fallback', () => {
  assert.equal(claude.conversations.length, expected.claude.conversations);
  assert.equal(userCount(claude.conversations), expected.claude.userMessages);
  assert.ok(claude.conversations.every((c) => c.messages.every((m) => m.text)));
});

test('Gemini parser: prompts only, sessionized, HTML stripped', () => {
  assert.equal(userCount(gemini.conversations), expected.gemini.prompts);
  assert.ok(gemini.conversations.length > 1 && gemini.conversations.length < expected.gemini.prompts);
  for (const c of gemini.conversations) {
    assert.ok(!/^(Prompted|Asked) /.test(c.messages[0].text));
    assert.ok(c.messages.every((m) => !/<[a-z/]/i.test(m.text)));
  }
  assert.equal(stripHtml('<p>a &amp; b</p><ul><li>x</li></ul>'), 'a & b\n- x');
});

test('AI Studio parser: thoughts skipped, model and title set', () => {
  assert.equal(studio.length, expected.aistudio.conversations);
  assert.ok(studio.every((c) => c.model === 'gemini-2.5-pro' && !c.messages.some((m) => /Thinking about/.test(m.text))));
  assert.equal(studio[0].createdAt, Date.UTC(2026, 5, 1));
});

test('detectAndParse recognizes each shape and rejects unknown JSON', () => {
  assert.equal(detectAndParse(readJson('chatgpt-conversations.json')).source, 'chatgpt');
  assert.equal(detectAndParse(readJson('claude-conversations.json')).source, 'claude');
  assert.equal(detectAndParse(readJson('gemini-MyActivity.json')).source, 'gemini');
  assert.equal(detectAndParse(readJson('aistudio-sql-helper'), 'x').source, 'aistudio');
  assert.equal(detectAndParse({ hello: 'world' }).source, null);
  assert.equal(detectAndParse([{ header: 'Search' }]).source, null);
});

test('parsers are defensive against garbage', () => {
  const junk = [null, 5, 'x', {}, { id: 'a', mapping: { n: null } }, { id: 'b', mapping: 5 }, { uuid: 'c', chat_messages: [null, { sender: 'human' }] }];
  assert.doesNotThrow(() => parseChatGPT(junk));
  assert.doesNotThrow(() => parseClaude(junk));
  assert.doesNotThrow(() => parseGeminiActivity(junk));
  assert.deepEqual(parseAIStudio({}).conversations, []);
});

test('parseFiles: plain files, dedupe, and zip', async (t) => {
  const asFile = (name, path) => ({ name, lastModified: 1, text: async () => readFileSync(path, 'utf8') });
  const files = [
    asFile('conversations.json', join(FX, 'chatgpt-conversations.json')),
    asFile('conversations (1).json', join(FX, 'chatgpt-conversations.json')), // duplicate export
    asFile('MyActivity.json', join(FX, 'gemini-MyActivity.json')),
    asFile('claude.json', join(FX, 'claude-conversations.json')),
    asFile('Trip planner', join(FX, 'aistudio-trip-planner')),
    asFile('notes.txt', join(FX, 'expected.json')),
  ];
  const res = await parseFiles(files);
  const { formats, ...counts } = res.detected;
  assert.deepEqual(counts, { chatgpt: 400, claude: 150, gemini: gemini.conversations.length, aistudio: 1 });
  assert.ok(Array.isArray(formats) && formats.length >= 5 && formats.every((f) => f.file && f.format && typeof f.confidence === 'number'));
  assert.equal(res.conversations.length, 400 + 150 + gemini.conversations.length + 1);

  let JSZip = globalThis.JSZip;
  if (!JSZip) {
    try { JSZip = (await import('jszip')).default; } catch {
      try { JSZip = createRequire(join(process.env.JSZIP_DIR || '/nonexistent', 'x.js'))('jszip'); } catch { /* not installed */ }
    }
  }
  if (!JSZip) return t.skip('jszip not installed (npm i jszip, or set JSZIP_DIR to a dir containing node_modules/jszip)');
  globalThis.JSZip = JSZip;
  const buf = readFileSync(join(FX, 'chatgpt-export.zip'));
  const zipRes = await parseFiles([{ name: 'export.zip', arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) }]);
  assert.equal(zipRes.detected.chatgpt, 400);
});

test('computeStats: contract fields and sane values', () => {
  const s = computeStats(all, { year: 2026 });
  const numFields = ['year', 'ratio', 'peakHour', 'peakWeekday', 'peakMonth', 'avgPromptWords', 'medianPromptWords', 'shortestPromptsShare', 'questionShare'];
  for (const f of numFields) assert.equal(typeof s[f], 'number', f);
  for (const k of ['conversations', 'userMessages', 'assistantMessages', 'userWords', 'assistantWords', 'activeDays', 'codeBlocksReceived', 'regenerations']) {
    assert.equal(typeof s.totals[k], 'number', k);
  }
  assert.deepEqual(Object.keys(s.sources).sort(), ['aistudio', 'chatgpt', 'claude', 'gemini']);
  assert.equal(s.byMonth.length, 12);
  assert.equal(s.byHour.length, 24);
  assert.equal(s.byWeekday.length, 7);
  assert.equal(s.byMonth.reduce((a, b) => a + b, 0), s.totals.userMessages);
  assert.equal(s.byHour.reduce((a, b) => a + b, 0), s.totals.userMessages);
  assert.ok(s.longestStreak.days >= 20, `streak ${s.longestStreak.days}`);
  assert.match(s.busiestDay.date, /^2026-\d\d-\d\d$/);
  assert.ok(s.topModels.length > 0 && s.topModels.length <= 5);
  assert.ok(s.topTitleWords.length > 0 && !s.topTitleWords.some((w) => ['help', 'chat', 'new'].includes(w.word)));
  assert.ok(s.lateNight.share >= 0 && s.lateNight.share <= 1);
  assert.ok(s.frustration.capsMessages > 0 && s.frustration.swears > 0 && s.manners.please > 0);
  assert.ok(s.openers.every((o) => o.count >= 3) && s.openers.length <= 5);
  for (const k of ['title', 'date']) assert.equal(typeof s.firstChat[k], 'string');
  assert.equal(typeof s.wordsEquivalent.novels, 'number');
  assert.equal(computeStats(all).year, 2026); // auto-picks the busiest year
  assert.equal(computeStats([]).totals.userMessages, 0);
});

test('filterYear excludes other years', () => {
  const y25 = filterYear(all, 2025);
  assert.ok(y25.length > 0 && y25.length < 30);
  assert.ok(y25.every((c) => c.messages.every((m) => new Date(m.ts ?? c.createdAt).getFullYear() === 2025)));
});

test('mineQuotes: verbatim, bounded, diverse, capped per conversation', () => {
  const quotes = mineQuotes(all, { year: 2026 });
  assert.ok(quotes.length > 20 && quotes.length <= 250);
  const byId = new Map(all.map((c) => [c.id, c]));
  const perConv = new Map();
  for (const q of quotes) {
    const conv = byId.get(q.convId);
    assert.ok(conv.messages.some((m) => m.role === 'user' && m.text.includes(q.text)), q.text);
    const words = q.text.split(/\s+/).length;
    assert.ok(words >= 3 && words <= 40);
    assert.ok(q.tags.length && q.score > 0);
    perConv.set(q.convId, (perConv.get(q.convId) || 0) + 1);
    assert.equal(typeof quoteContext(all, q), 'string');
  }
  assert.ok([...perConv.values()].every((n) => n <= 3));
  assert.deepEqual(quotes.map((q) => q.id), quotes.map((_, i) => `q${i + 1}`));
  assert.ok(quotes.every((q, i) => i === 0 || quotes[i - 1].score >= q.score));
  assert.ok(new Set(quotes.map((q) => new Date(q.ts).getMonth())).size >= 6);
  assert.ok(quotes.some((q) => q.tags.includes('cringe')));
  assert.equal(new Set(quotes.map((q) => q.text.toLowerCase())).size, quotes.length);
});

test('compress: respects maxChars, markers, code and paste collapsing', () => {
  const year = filterYear(all, 2026);
  for (const conv of year) {
    for (const maxChars of [4800, 1500]) {
      const out = compressConversation(conv, { maxChars });
      assert.ok(out.length <= maxChars, `${conv.id} ${out.length}`);
      assert.ok(out.startsWith(`[#${conv.id}] "`));
    }
  }
  const long = year.find((c) => c.messages.length > 30);
  assert.match(compressConversation(long, { maxChars: 2000 }), /\[… \d+ messages skipped …\]/);
  const withCode = year.find((c) => c.messages.some((m) => m.role === 'assistant' && m.text.includes('```')));
  assert.match(compressConversation(withCode, { maxChars: 100000 }), /\[code: \d+ lines/);
  const paste = year.find((c) => c.messages.some((m) => m.text.split(/\s+/).length > 1500));
  assert.match(compressConversation(paste, { maxChars: 100000 }), /\[pasted \d+ words\]/);
  assert.equal(estimateTokens('abcdefgh'), 2);
  assert.equal(triageLine(year[0]).split(' | ').length, 5);
});

test('report: sample stats, top quotes, token estimates', () => {
  const year = filterYear(all, 2026);
  const stats = computeStats(all, { year: 2026 });
  console.log('\n--- computeStats sample ---\n' + JSON.stringify(stats, null, 1));
  console.log('\n--- top 15 quotes ---');
  for (const q of mineQuotes(all, { year: 2026 }).slice(0, 15)) console.log(`${q.id} [${q.tags.join(',')}] ${q.score}  "${q.text}"`);

  const triage = year.map(triageLine).join('\n');
  const compressed = year.map((c) => compressConversation(c));
  const compChars = compressed.reduce((n, s) => n + s.length, 0);
  console.log(`\n--- cost estimate (${year.length} conversations in 2026) ---`);
  console.log(`triage: ${triage.length} chars = ~${estimateTokens(triage)} tokens`);
  console.log(`compressed (all): ${compChars} chars = ~${Math.ceil(compChars / 4)} tokens, avg ${Math.ceil(compChars / 4 / year.length)} tokens/convo`);
  assert.ok(triage.length > 0);
});

test('v2 stats: weekday/hour, trend, prose vs paste, rudeness, texting, cheating, regen', () => {
  const s = computeStats(all, { year: 2026 });
  assert.equal(s.byWeekdayHour.length, 7);
  assert.equal(s.byWeekdayHour.flat().reduce((a, b) => a + b, 0), s.totals.userMessages);
  assert.ok(Math.abs(s.weekend.share - (s.byWeekday[0] + s.byWeekday[6]) / s.totals.userMessages) < 0.001);
  assert.equal(s.peakWeekday, 2, 'Tuesday skew');
  assert.equal(s.monthTrend.peakMonth, 2, 'March spike');
  assert.ok(s.monthTrend.spike);
  assert.ok(s.longestPrompt.prose && s.longestPrompt.words > 800 && s.longestPrompt.text.length <= 900);
  assert.ok(s.longestPaste.words >= 3000 && s.longestPaste.kind === 'log');
  const r = s.rudeness;
  assert.ok(r.count >= 300 && r.count <= 450, `rude ${r.count}`);
  assert.equal(r.instances.length, r.count);
  assert.ok(r.instances.every((x, i) => x.id === `r${i + 1}` && x.text.length <= 141 && [1, 2, 3].includes(x.severity) && (i === 0 || r.instances[i - 1].ts <= x.ts)));
  assert.equal(r.byMonth.reduce((a, b) => a + b, 0), r.count);
  assert.ok(r.thanksAfter > 20 && r.topPhrases.length >= 3 && r.worstDay.count >= 2);
  assert.ok(s.texting.chats >= 35 && s.texting.chats <= 70 && s.texting.instances.length <= 300);
  assert.ok(s.texting.people.some((p) => p.label === 'crush') && s.texting.instances.every((t) => t.text.length <= 161 && t.person));
  assert.ok(s.cheating.count >= 200 && s.cheating.examples.length <= 30 && s.cheating.byMonth.length === 12 && s.cheating.peak);
  assert.ok(s.apologies > 0);
  assert.ok(s.regen.available && s.regen.count === s.totals.regenerations && s.regen.sources.includes('chatgpt') && s.regen.rate > 0);
  assert.ok(s.monthFirstWords.length > 3);
});

test('detectors: rude / texting / cheating', () => {
  for (const [t, sev] of [['are you stupid', 3], ['shut up and give me the code', 3], ['wtf is this', 2], ['I LITERALLY SAID PYTHON', 2], ['for the 5th time', 2], ['bro what', 1], ['WHY IS THIS BROKEN?!', 1]]) {
    assert.equal(detectRude(t)?.severity, sev, t);
  }
  assert.equal(detectRude('please write a function that stops the idiot-proof loop'), null);
  assert.equal(detectRude('wtf '.repeat(100)), null, 'pastes are excluded');
  assert.equal(detectRude('```\nwtf is this\n```'), null);
  assert.equal(detectTexting('what should i text my crush back')?.person, 'crush');
  assert.equal(detectTexting('write an email to my landlord about the heater')?.person, 'landlord');
  assert.equal(detectTexting('answer my question about pandas'), null);
  assert.ok(detectCheating('just give me the answer'));
  assert.ok(detectCheating('A. one\nB. two'));
  assert.ok(!detectCheating('how do i bake bread'));
});

test('quotes: rude and texting lines are candidates', () => {
  const quotes = mineQuotes(all, { year: 2026 });
  assert.ok(quotes.some((q) => q.tags.includes('rude')) && quotes.some((q) => q.tags.includes('texting')));
});

test('performance: 100k messages', () => {
  const base = filterYear(all, 2026);
  const big = [];
  for (let k = 0; big.length < 2500; k++) for (const c of base) { big.push({ ...c, id: `${c.id}#${k}` }); if (big.length >= 2500) break; }
  const t0 = Date.now();
  computeStats(big, { year: 2026 });
  assert.ok(Date.now() - t0 < 5000, `slow: ${Date.now() - t0}ms`);
});
