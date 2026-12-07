import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { scavenge, toMs, parseLooseDate, extractAssignedJson } from '../js/scavenge.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'formats');
const fx = (n) => readFileSync(join(dir, n), 'utf8');
const roles = (c) => c.messages.map((m) => m.role).join(',');

test('toMs normalizes seconds, ms, ISO, strings', () => {
  assert.equal(toMs(1733400000), 1733400000000);
  assert.equal(toMs(1733400000123), 1733400000123);
  assert.equal(toMs('2025-03-04T09:15:00Z'), Date.parse('2025-03-04T09:15:00Z'));
  assert.equal(toMs('1733400000'), 1733400000000);
  assert.equal(toMs(null), null);
  assert.equal(toMs('garbage'), null);
});

test('parseLooseDate handles English and localized Takeout dates', () => {
  assert.equal(parseLooseDate('Dec 5, 2025, 10:12:03 PM EST'), Date.parse('2025-12-06T03:12:03Z'));
  const fr = new Date(parseLooseDate('7 déc. 2025, 08:30:00 UTC'));
  assert.equal(fr.getFullYear(), 2025);
  assert.equal(fr.getMonth(), 11);
  assert.equal(parseLooseDate('no date here'), null);
});

test('ChatGPT conversations-000.json: all content types', async () => {
  const r = await scavenge(fx('chatgpt-conversations-000.json'), { name: 'conversations-000.json' });
  assert.equal(r.source, 'chatgpt');
  assert.equal(r.format, 'chatgpt-json');
  assert.ok(r.confidence >= 0.9);
  assert.equal(r.conversations.length, 2);
  const a = r.conversations[0];
  assert.equal(a.id, 'chatgpt:c-0001');
  assert.equal(a.createdAt, 1733400000500);
  assert.equal(a.branches, 1);
  assert.equal(a.model, 'gpt-4o');
  // user, then ONE merged assistant message (visible code + final text); thoughts/recap/tool/context skipped
  assert.equal(roles(a), 'user,assistant');
  assert.equal(a.messages[0].text, 'Plot a sine wave in python');
  assert.equal(a.messages[0].ts, 1733400010000);
  assert.match(a.messages[1].text, /plt\.plot/);
  assert.match(a.messages[1].text, /one full period/);
  assert.doesNotMatch(JSON.stringify(a), /Planning|Thought for|0\.8414|import numpy|Be brief|Discarded/);
  const b = r.conversations[1];
  assert.equal(b.id, 'chatgpt:c-0002');
  assert.equal(roles(b), 'user,assistant');
  assert.equal(b.messages[0].text, 'What is in this picture?');
  assert.doesNotMatch(JSON.stringify(b), /Extracted pdf|Tool failed|search\(/);
});

test('ChatGPT chat.html with embedded jsonData (tricky brackets/strings)', async () => {
  const html = fx('chatgpt-chat.html');
  assert.ok(Array.isArray(extractAssignedJson(html)));
  const r = await scavenge(html, { name: 'chat.html' });
  assert.equal(r.source, 'chatgpt');
  assert.equal(r.format, 'chatgpt-html');
  assert.equal(r.conversations.length, 2);
  const c = r.conversations[0];
  assert.equal(c.title, 'Haiku "quotes" and ] brackets');
  assert.equal(roles(c), 'user,assistant,user');
  assert.match(c.messages[0].text, /\] and \}/);
  assert.equal(c.messages[2].ts, 1735000010000);
});

test('Claude conversations.json: text vs content blocks, noise skipped, branches', async () => {
  const r = await scavenge(JSON.parse(fx('claude-conversations.json')));
  assert.equal(r.source, 'claude');
  assert.equal(r.conversations.length, 2);
  const a = r.conversations[0];
  assert.equal(a.id, 'claude:cl-1');
  assert.equal(roles(a), 'user,assistant,assistant');
  assert.equal(a.messages[0].text, 'Refactor this parser');
  assert.equal(a.messages[0].ts, Date.parse('2025-03-04T09:15:01Z'));
  assert.doesNotMatch(JSON.stringify(a), /Hidden chain|TOOL OUTPUT|SECRET ATTACHMENT|read_file/);
  const b = r.conversations[1];
  assert.equal(b.branches, 1);
  assert.equal(b.title, 'What is 2+2?'); // empty name falls back to first message
  assert.deepEqual(b.messages.map((m) => m.text), ['What is 2+2?', 'Four.']);
});

test('Gemini MyActivity.html (default Takeout format)', async () => {
  const r = await scavenge(fx('gemini-MyActivity.html'), { name: 'MyActivity.html' });
  assert.equal(r.source, 'gemini');
  assert.equal(r.format, 'gemini-html');
  assert.equal(r.conversations.length, 2); // Dec 5 session + Dec 7 session
  const [s1, s2] = r.conversations;
  assert.equal(roles(s1), 'user,assistant,user,assistant');
  assert.equal(s1.messages[0].text, 'What is the capital of France?');
  assert.match(s1.messages[1].text, /capital of France is Paris\./);
  assert.match(s1.messages[1].text, /Seine/);
  assert.equal(s1.messages[0].ts, Date.parse('2025-12-06T03:12:03Z'));
  assert.equal(s1.messages[2].text, 'And Germany?');
  assert.doesNotMatch(JSON.stringify(r.conversations), /Assistant feature|cats|Products/);
  assert.equal(s2.messages[0].text, 'Donne-moi une recette de crêpes'); // localized verb
  assert.equal(s2.messages[1].text, 'Mélangez farine, oeufs et lait.');
  assert.equal(new Date(s2.messages[0].ts).getMonth(), 11);
});

test('Gemini MyActivity.json incl. localized verb, sessionizing, non-Gemini skipped', async () => {
  const r = await scavenge(fx('gemini-MyActivity.json'));
  assert.equal(r.source, 'gemini');
  assert.equal(r.format, 'gemini-json');
  assert.equal(r.conversations.length, 2);
  assert.equal(roles(r.conversations[0]), 'user,assistant,user,assistant');
  assert.equal(r.conversations[0].messages[0].text, 'Explain recursion');
  assert.equal(r.conversations[0].messages[1].text, 'Recursion is when a function calls itself.');
  assert.equal(r.conversations[1].messages[0].text, 'Wie spät ist es?');
  assert.doesNotMatch(JSON.stringify(r.conversations), /Assistant feature|cats/);
});

test('AI Studio chunkedPrompt: thoughts skipped, parts, merged model turns, model, lastModified', async () => {
  const r = await scavenge(fx('aistudio-chunked'), { name: 'Limerick helper', lastModified: 1750000000000 });
  assert.equal(r.source, 'aistudio');
  assert.equal(r.format, 'aistudio-chunked');
  assert.equal(r.conversations.length, 1);
  const c = r.conversations[0];
  assert.equal(c.title, 'Limerick helper');
  assert.equal(c.model, 'gemini-2.5-pro');
  assert.equal(c.createdAt, 1750000000000);
  assert.equal(roles(c), 'user,assistant,user,assistant');
  assert.equal(c.messages[3].text, 'Now it has more lines.');
  assert.doesNotMatch(JSON.stringify(c), /thinking about rhymes|internal thought/);
});

test('AI Studio legacy contents/parts', async () => {
  const r = await scavenge(fx('aistudio-legacy.json'), { name: 'old.json', lastModified: 5e11 });
  assert.equal(r.source, 'aistudio');
  assert.equal(r.format, 'aistudio-legacy');
  assert.equal(roles(r.conversations[0]), 'user,assistant,user');
  assert.equal(r.conversations[0].model, 'gemini-1.5-pro');
  assert.equal(r.conversations[0].createdAt, 5e11);
});

test('third-party exporter JSON (raw backend conversation object)', async () => {
  const r = await scavenge(fx('exporter-pionxzh.json'));
  assert.equal(r.source, 'chatgpt');
  assert.equal(r.conversations.length, 1);
  assert.equal(r.conversations[0].id, 'chatgpt:ex-1');
  assert.equal(roles(r.conversations[0]), 'user,assistant,user');
  assert.equal(r.conversations[0].createdAt, 1736000000250);
});

test('third-party exporter Markdown with front matter; fenced marker and H1 stay in the message', async () => {
  const r = await scavenge(fx('exporter-pionxzh.md'), { name: 'x.md' });
  assert.equal(r.format, 'exporter-markdown');
  assert.equal(r.source, 'chatgpt');
  const c = r.conversations[0];
  assert.equal(c.id, 'chatgpt:abc-123-def');
  assert.equal(c.title, 'Exporter markdown chat');
  assert.equal(roles(c), 'user,assistant,user,assistant');
  assert.match(c.messages[1].text, /You: this marker inside a fence/);
  assert.match(c.messages[1].text, /A heading inside the answer/);
  assert.equal(c.createdAt, 1736000000000);
});

test('plain-text transcripts: User/Assistant, Human/Claude, You said/ChatGPT said, bold', async () => {
  let r = await scavenge(fx('transcript-user-assistant.txt'));
  assert.equal(r.format, 'transcript');
  assert.equal(roles(r.conversations[0]), 'user,assistant,user,assistant');
  assert.equal(r.conversations[0].messages[1].text, 'How about Biscuit?\nIt is soft and round.');

  r = await scavenge(fx('transcript-human-claude.txt'));
  assert.equal(r.source, 'claude');
  assert.equal(r.conversations[0].messages.length, 4);

  r = await scavenge(fx('transcript-chatgpt-said.txt'));
  assert.equal(r.source, 'chatgpt');
  assert.deepEqual(r.conversations[0].messages.map((m) => m.text),
    ['Write a tagline for a bakery', "Rise and shine, it's baked fresh.", 'shorter', 'Fresh. Baked. Yours.']);

  r = await scavenge(fx('transcript-bold.md'));
  assert.equal(r.conversations[0].messages.length, 4);
  assert.equal(r.conversations[0].messages[0].text, 'Hello there');
});

test('generic JSON tree-walker fallback', async () => {
  const r = await scavenge(fx('generic-unknown.json'), { name: 'whatever.json' });
  assert.equal(r.source, 'unknown');
  assert.equal(r.format, 'generic-json');
  assert.ok(r.confidence < 0.5);
  assert.equal(r.conversations.length, 2); // "Solo" has a single message -> not a chat array
  const [trip, math] = r.conversations;
  assert.equal(trip.title, 'Trip planning');
  assert.equal(roles(trip), 'user,assistant'); // system skipped
  assert.equal(trip.messages[0].ts, 1738404000000);
  assert.equal(math.title, 'Math');
  assert.equal(math.createdAt, 1738500000000);
  assert.deepEqual(math.messages.map((m) => m.text), ['What is 5*5?', '25']);
  assert.ok(r.warnings.length > 0);
});

test('JSONL input and wrapped {conversations:[...]} are accepted', async () => {
  const claude = JSON.parse(fx('claude-conversations.json'));
  const jsonl = claude.map((c) => JSON.stringify(c)).join('\n');
  assert.equal((await scavenge(jsonl)).conversations.length, 2);
  assert.equal((await scavenge({ conversations: claude })).conversations.length, 2);
});

test('never throws: garbage, empty, truncated, wrong types', async () => {
  for (const bad of ['', '   ', 'hello world', '{"a":', '[1,2,3]', '{}', null, undefined, 42, '<html></html>', { x: 1 }, [null, 5, 'x']]) {
    const r = await scavenge(bad);
    assert.deepEqual(r.conversations, []);
    assert.equal(r.source, 'unknown');
    assert.equal(r.confidence, 0);
    assert.ok(Array.isArray(r.warnings));
  }
  // truncated ChatGPT JSON must not throw either
  const r = await scavenge(fx('chatgpt-conversations-000.json').slice(0, 900));
  assert.ok(Array.isArray(r.conversations));
});

test('large input (60MB of Gemini HTML + 40MB ChatGPT HTML) stays fast', async () => {
  const card = (i) => `<div class="outer-cell mdl-cell"><div class="mdl-grid"><div class="header-cell"><p class="mdl-typography--title">Gemini Apps<br></p></div><div class="content-cell mdl-cell--6-col mdl-typography--body-1">Prompted&nbsp;Question ${i}<br>Dec 5, 2025, 10:${String(i % 60).padStart(2, '0')}:03 PM EST<br><p>${'answer '.repeat(200)}</p></div><div class="content-cell mdl-typography--text-right"></div><div class="content-cell mdl-typography--caption"><b>Products:</b><br>Gemini Apps</div></div></div>\n`;
  const one = card(0).length;
  const n = Math.ceil(60e6 / one);
  const parts = [];
  for (let i = 0; i < n; i++) parts.push(card(i));
  const big = '<html><body>' + parts.join('') + '</body></html>';
  let t = Date.now();
  const r = await scavenge(big);
  assert.equal(r.format, 'gemini-html');
  assert.equal(r.conversations.reduce((a, c) => a + c.messages.length, 0), n * 2);
  assert.ok(Date.now() - t < 15000, `gemini took ${Date.now() - t}ms`);

  const conv = (i) => ({ id: 'g' + i, title: 't' + i, create_time: 1.7e9 + i, current_node: 'b', mapping: { a: { id: 'a', parent: null, children: ['b'], message: { author: { role: 'user' }, create_time: 1.7e9, content: { content_type: 'text', parts: ['q ' + 'x'.repeat(400)] }, metadata: {} } }, b: { id: 'b', parent: 'a', children: [], message: { author: { role: 'assistant' }, create_time: 1.7e9 + 1, content: { content_type: 'text', parts: ['a ' + 'y'.repeat(400)] }, metadata: {} } } } });
  const list = Array.from({ length: 45000 }, (_, i) => conv(i));
  const html = '<html><script>var jsonData = ' + JSON.stringify(list) + ';\nvar assetsJson = {};</script></html>';
  t = Date.now();
  const r2 = await scavenge(html);
  assert.equal(r2.format, 'chatgpt-html');
  assert.equal(r2.conversations.length, 45000);
  assert.ok(Date.now() - t < 15000, `chatgpt html took ${Date.now() - t}ms`);
});
