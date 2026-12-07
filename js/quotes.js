// Quote mining: regex-score short user messages so LLMs only ever pick quote ids.
// Quote text is always a verbatim (trimmed) user message.

import { countWords, detectCheating, detectRude, detectTexting, filterYear, isCapsMessage, pickYear, SWEAR_RE } from './stats.js';

const MIN_WORDS = 3;
const MAX_WORDS = 40;
const MAX_PER_CONVERSATION = 3;
const MIN_SCORE = 2;

// tag -> [test, weight]
const FEATURES = [
  // v2: rude-to-the-AI and texting-help lines are prime read-back material (cringe weighting stays).
  ['rude', (t) => !!detectRude(t), 4],
  ['texting', (t) => !!detectTexting(t), 4],
  ['cheating', (t) => detectCheating(t), 2.5],
  // Mildly embarrassing to hear read back: texting help, outsourced decisions, apologizing to the AI.
  ['cringe', (t) => CRINGE_RE.test(t), 5],
  ['exclaim', (t) => /!{2,}/.test(t), 2],
  ['confused', (t) => /\?{3,}/.test(t) || /\bwhy\b/i.test(t) || /\bwhat\b.*\?/i.test(t), 1.5],
  ['swear', (t) => new RegExp(SWEAR_RE.source, 'i').test(t), 3],
  ['bro', (t) => /\b(bro|dude|man|bestie|lol|lmao|lmfao)\b/i.test(t), 2],
  ['begging', (t) => /\b(please|pls|plz)\b|\bi beg\b/i.test(t), 3],
  ['again', (t) => /\bagain\b/i.test(t), 2],
  ['still', (t) => /\bstill\b/i.test(t), 2],
  ['accusation', (t) => /you said|that'?s wrong|you'?re wrong|youre wrong|that is not what|i told you|\bstop\b/i.test(t), 3.5],
  ['existential', (t) => /\bam i\b|\bshould i\b|is it normal|my life|\bmy (mom|ex|boss)\b/i.test(t), 3],
  ['chaos', (t, words) => words <= 6 && t === t.toLowerCase() && !/[.,!?;:]/.test(t), 1],
  ['polite', (t) => /thank you so much|thanks so much|you'?re the best|you are the best|i appreciate/i.test(t), 1.5],
  ['proud', (t) => /\bit works\b|\bfinally\b|let'?s go|lets go/i.test(t), 2.5],
];

const CRINGE_RE = new RegExp([
  'text (her|him|them)', 'reply to', 'what should i (say|text|reply|eat|wear|watch)', 'my crush', 'rizz',
  'double text', 'left on read', 'is it weird', 'does (she|he) like me', 'situationship', 'my ex',
  'pick for me', 'decide for me', '\\b(sorry|my bad)\\b', 'am i (dumb|stupid|cooked)',
].join('|'), 'i');

const URL_RE = /\bhttps?:\/\/\S+|\bwww\.\S+/gi;

/** Heuristic: does this look like pasted code rather than prose? */
function looksLikeCode(text) {
  return /```/.test(text)
    || /[;{}]\s*(\n|$)/.test(text) && /[{};]/.test(text) && /\n/.test(text)
    || /^\s*(def |function |import |const |let |class |#include|SELECT )/m.test(text);
}

function normalize(text) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
}

/** Score one message; returns null when it is not a usable candidate. */
function scoreMessage(raw) {
  const text = raw.trim();
  const noUrls = text.replace(URL_RE, ' ');
  const words = countWords(noUrls);
  if (countWords(text) < MIN_WORDS || countWords(text) > MAX_WORDS || words < MIN_WORDS) return null;
  if (looksLikeCode(text) || text.split('\n').length > 4) return null;

  const tags = [];
  let score = 0;
  for (const [tag, test, weight] of FEATURES) {
    if (test(text, words)) { tags.push(tag); score += weight; }
  }
  if (isCapsMessage(text)) { tags.push('caps'); score += 4.5; }
  if (/\?{3,}/.test(text)) score += 1.5; // extra for full-on confusion
  if (words <= 15) score += 0.5;          // punchy beats rambling
  if (noUrls !== text) score -= 2;
  return tags.length && score >= MIN_SCORE ? { text, tags, score: Math.round(score * 100) / 100 } : null;
}

/** Spread picks across months: round-robin over each month's best-first list. */
function roundRobinByMonth(candidates, limit) {
  const months = new Map();
  for (const c of candidates) {
    const m = new Date(c.ts).getMonth();
    if (!months.has(m)) months.set(m, []);
    months.get(m).push(c);
  }
  const lists = [...months.values()].sort((a, b) => b[0].score - a[0].score);
  const picked = [];
  for (let i = 0; picked.length < limit && lists.some((l) => i < l.length); i++) {
    for (const list of lists) {
      if (i < list.length && picked.length < limit) picked.push(list[i]);
    }
  }
  return picked;
}

export function mineQuotes(conversations, { year, max = 250 } = {}) {
  const y = year ?? pickYear(conversations);
  const seen = new Set();
  const found = [];

  for (const conv of filterYear(conversations, y)) {
    for (const m of conv.messages) {
      if (m.role !== 'user') continue;
      const scored = scoreMessage(m.text);
      if (!scored) continue;
      // Near-duplicate guard: exact text and the first five words.
      const norm = normalize(scored.text);
      const prefix = 'p:' + norm.split(' ').slice(0, 5).join(' ');
      if (seen.has(norm) || seen.has(prefix)) continue;
      seen.add(norm);
      seen.add(prefix);
      found.push({ convId: conv.id, ts: m.ts ?? conv.createdAt, ...scored });
    }
  }

  found.sort((a, b) => b.score - a.score || a.ts - b.ts);

  // At most three quotes per conversation.
  const perConv = new Map();
  const capped = found.filter((q) => {
    const n = perConv.get(q.convId) || 0;
    perConv.set(q.convId, n + 1);
    return n < MAX_PER_CONVERSATION;
  });

  return roundRobinByMonth(capped, max)
    .sort((a, b) => b.score - a.score || a.ts - b.ts)
    .map((q, i) => ({ id: `q${i + 1}`, convId: q.convId, text: q.text, ts: q.ts, tags: q.tags, score: q.score }));
}

/** The conversation title a quote came from ('' if unknown). */
export function quoteContext(conversations, quote) {
  return conversations.find((c) => c.id === quote.convId)?.title ?? '';
}
