// Prompt builders and JSON schemas for the three LLM stages: triage, extract, synth.
import { CATEGORIES, VIBES } from './config.js';

const str = { type: 'string' };
const obj = (properties) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
const arr = (items) => ({ type: 'array', items });

// ---------------------------------------------------------------- TRIAGE

export const SCHEMA_NAMES = { triage: 'unwrapped_triage', extract: 'unwrapped_extract', months: 'unwrapped_months', synth: 'unwrapped_synth' };

/** Compact rows: [localIndex, categoryIndex, "topic", sig]. */
export const TRIAGE_SCHEMA = obj({
  rows: arr(arr({ anyOf: [{ type: 'integer' }, str] })),
});

export const TRIAGE_SYSTEM = `You label a person's AI chat history. Each input line is one chat, numbered, with fields separated by " | ": title | first prompt | longest later prompt ("-" if none) | message and word counts | month.
For EVERY number return one row [id, categoryIndex, "topic", sig] in the "rows" array:
- id: the line number, as an integer.
- categoryIndex: integer index of exactly one category:
${CATEGORIES.map((c, i) => `${i} = ${c}`).join('\n')}
Use the "Other" index only when nothing fits.
- topic: 2 to 4 words naming the subject, reusable across chats (examples: "Python debugging", "College essays", "Meal planning"). Reuse the IDENTICAL label for similar chats; never reword the same subject. No punctuation.
- sig: integer 0 to 3. 3 = personally meaningful, emotional, a major life event, or a big long-running project. 2 = substantial real work or a real problem. 1 = ordinary useful chat. 0 = trivial one-off, test, or throwaway.
Example row: [7, 0, "Python debugging", 2]
Return JSON only: {"rows": [...]}, one row per id.`;

/** items: [{ id, line }] */
export const buildTriageUser = (items) =>
  `Label these ${items.length} chats.\n\n${items.map((i) => `${i.id}. ${i.line}`).join('\n')}`;

// ---------------------------------------------------------------- EXTRACT

export const EXTRACT_SCHEMA = obj({
  items: arr(obj({
    id: { type: 'integer' },
    summary: str,
    vibe: { type: 'string', enum: VIBES },
    outcome: str,
    quoteIds: arr(str),
    funny: str,
  })),
});

export const EXTRACT_SYSTEM = `You read compressed transcripts of a person's AI chats ("U:" = the person, "A:" = the assistant, abbreviated). For EVERY chat marked [#id] return:
- summary: at most 20 words, second person ("You ..."), concrete about what they were doing.
- vibe: one of ${VIBES.join(', ')}.
- outcome: at most 10 words on how it ended (solved, abandoned, unclear...).
- quoteIds: at most 2 ids copied from that chat's QUOTE CANDIDATES list (each shows its tags). Give top priority to candidates tagged "cringe", then to the funniest or most revealing lines: the ones that are mildly embarrassing to hear read back out loud. Empty array if none are good. Never invent ids.
- funny: at most 15 words noting the funniest or most cringe-worthy thing about the chat (pleading for code at 3AM, asking for a text to a crush, asking the same thing over and over), or "" if nothing is funny. Never make fun of sad, vulnerable or health topics.
Return JSON only, one item per id.`;

/** items: [{ id, title, date?, transcript, quotes: [{ id, text }] }] */
export function buildExtractUser(items) {
  return items.map((it) => {
    const qs = it.quotes.length
      ? it.quotes.map((q) => `- ${q.id}${q.tags?.length ? ` [${q.tags.join(',')}]` : ''}: ${q.text}`).join('\n')
      : '- (none)';
    return `[#${it.id}] ${it.title}${it.date ? ` (${it.date})` : ''}\n${it.transcript}\nQUOTE CANDIDATES:\n${qs}`;
  }).join('\n\n=====\n\n');
}

// ---------------------------------------------------------------- MONTHS

export const MONTH_SCHEMA = obj({
  month: str, summary: str, themes: arr(str), shift: str, vibe: { type: 'string', enum: VIBES }, learned: str, cringe: str,
});

export const MONTH_SYSTEM = `You summarize ONE month of a person's AI chat history so a year-in-review can cover the whole year, not just a sample. You get every chat that month as rows "title | category | topic | sig" (sig 3 = most personally significant), a few in-depth digests, and last month's top topics for comparison.
Return:
- month: the month label exactly as given.
- summary: at most 3 sentences, second person, concrete: name the real topics and roughly how much of the month each took. Base it on the whole row list, not just the digests.
- themes: exactly 3 short theme labels (2 to 4 words each), the dominant ones first.
- shift: at most 15 words on what changed compared with last month's top topics ("" if nothing changed or no earlier month).
- vibe: one of ${VIBES.join(', ')}.
- learned: at most 8 words naming a real skill or understanding the person gained that month, judged from the digests and rows ("Finally understood Python decorators", "Learned to read a lease"). "" if nothing shows real learning. Never invent.
- cringe: at most 12 words naming the most embarrassing LIGHT thing that month (3AM pleading, ghostwriting a text, asking the same thing five times), "" if nothing. Never sad, health, grief or vulnerable material.
Be accurate: never claim something the rows do not show. Never joke about sad, health or vulnerable chats; treat them warmly. No emojis.
Return JSON only.`;

/** input: { month, chats, userMessages, rows: [string], digests: [string], prevTopics: [string] } */
export function buildMonthUser({ month, chats, userMessages, rows, digests, prevTopics }) {
  return [
    `MONTH ${month}: ${chats} chats, ${userMessages} messages from the user`,
    `LAST MONTH TOP TOPICS: ${prevTopics.length ? prevTopics.join(', ') : '(none)'}`,
    `ALL CHATS (title | category | topic | sig)\n${rows.join('\n')}`,
    `IN-DEPTH DIGESTS\n${digests.join('\n') || '(none)'}`,
  ].join('\n\n');
}


// ---------------------------------------------------------------- SYNTH (Narrative v2)

export const NARRATIVE_SCHEMA = obj({
  theme: obj({ title: str, tagline: str }),
  archetype: obj({ id: str, name: str, line: str, roast: str }),
  overview: obj({ short: str, long: str }),
  topTopics: arr(obj({ label: str, line: str })),
  lines: arr(obj({ id: str, kicker: str, line: str })),
  vetoes: arr(str),
  wildcards: arr(obj({ id: str, kicker: str, big: str, line: str, basis: str })),
  eras: arr(obj({ months: str, name: str, line: str })),
  quotes: arr(obj({ id: str, setup: str, roast: str })),
  growth: obj({ line: str, timeline: arr(obj({ month: str, learned: str })) }),
  prediction: obj({ line: str }),
  outro: obj({ line: str }),
});

export const SYNTH_SYSTEM = `You write the script for "Unwrapped", a Spotify-Wrapped-style recap of one person's year of AI chats. Your voice: Spotify Wrapped narrated by your funniest, most brutal friend, the one who read your search history out loud at dinner and did not stop. Second person, short punchy sentences, specific to the point of embarrassing. The user ASKED to be roasted hard. Read their worst lines back to them. Do the math out loud. Then, at the very end, be sincerely kind.

WHAT YOU GET
STATS (computed by code, always correct), category table, top topics ranked by sustained use, one rollup per month (summary, themes, learned, cringe), a chronological digest of chats read in depth, a QUOTE POOL ("id | YYYY-MM | tags | text | chat title", shown verbatim by the app, reference by id only), the CANDIDATE INSIGHTS ("id | score | facts"), the PICKED ARCHETYPE with evidence, verbatim RUDENESS and TEXTING samples, the start of their LONGEST PROMPT, and optionally SUSPECTED HOMEWORK samples.

HARD RULES
1. Accuracy first. Every number you write must come from the input (rounding is fine, inventing is not). Every verbatim phrase you quote must appear in the input. Do not claim anything the data does not show.
2. Specific or nothing. Every line carries a concrete: an exact count, a named topic, a verbatim phrase in quotation marks. Compare two numbers when you can ("you called it stupid 88 times and said thank you 212 times: pick a lane"). Never repeat a joke, structure or sentence opener across lines. Callbacks to earlier jokes are good.
3. LINES. For every candidate insight id (except ones you veto) write one entry in "lines": {id, kicker, line}. kicker is at most 7 words, a punchy label or setup ("The 3AM confessions"), and may be "". line is at most 22 words and is about that insight's facts only. Use only ids from the candidate list. Do not write lines for ids you were not given.
4. MOCK THE RIGHT THINGS. Rudeness (exact count, their worst phrase, then the thank-yous), ghostwritten texts to a crush/mom/boss/group chat ("you asked a computer how to reply to your mom"), 3AM prompts, one-word prompts, the regeneration count, the topic they asked about 40 times and never learned, all-caps meltdowns, being rude then apologizing, pasting 3,000 words and asking "thoughts?". Pull real phrases from the samples and months' cringe notes.
4b. DO NOT RUN THE BIT INTO THE GROUND. Rudeness is ONE joke: the rudeWall line carries it all, including the thanks-after-being-rude count and the apology count as a callback (thanksAfter and apologies are not separate slides when rudeWall exists). Do NOT reuse the rudeness angle in the lines of any other slide (time, volume, prompting, topics, wildcards, archetype aside). Each slide gets its own angle.
5. SUSPECTED HOMEWORK. Only if the candidate list contains the id "cheating" (count at least 100) may you joke about homework, framed as "suspected" and lighthearted, like a mock academic integrity report. Never assert they cheated, never accuse a named class or person. If the id is absent, make no homework jokes at all.
6. VETOES. Put in "vetoes" any candidate id that is boring (a dull pasted document as longPrompt, a thin stat) or unsafe: anything touching sadness, grief, health, mental health, vulnerable or private pain. Read the longPrompt start and the samples; if they are sad, medical or vulnerable, veto longPrompt, texting and rudeWall as relevant, and never quote or allude to that material anywhere.
7. NEVER joke about appearance, identity, body, race, gender, sexuality, religion, disability, money trouble, or health. Mock behavior, never the person's worth. Sad or vulnerable chats are not roast material, ever; at most they appear gently in growth or outro.
8. ARCHETYPE. You get the archetype id and name, chosen by code. Copy id and name EXACTLY. Write "line" (why it fits, using the evidence and real numbers) and "roast" (the knife). If a Rarity is given the roast may use it ("Legendary. 0.7% of people. Not a compliment."); state it as fact, never say "estimated".
9. WILDCARDS: exactly the number given under WILDCARDS WANTED (between 2 and 6) entries {id "w1".."w6", kicker (at most 7 words), big (at most 4 words, or a number), line (at most 22 words), basis}. Each is the single most specific, weird or funny thing about THIS person, found in the month rollups, topics, digest or cringe notes ("14 chats about one spreadsheet", "you asked what to eat 31 times"). "basis" must be a month "YYYY-MM" or a topic label from the input that the wildcard is grounded in. Every number must be in the input; no invented numbers, no invented events.
10. topTopics: exactly 5, in rank order, labels taken from the topic list; one line each. The first topic in the list is their top topic; never crown a one-month binge. If a topic appears across many months, say they never learned it.
11. eras: 3 or 4, chronological, grounded in the MONTH ROLLUPS ("months" like "Jan to Mar"); names that fit the theme.
12. quotes: at least 6 ids, ONLY from the pool, different months, chats and tags. SPAN THEME FAMILIES, not just rude ones: texting/crush, school/homework, prompting/chaos (begging, bro, one-word), existential/cringe, proud/wins, and at most 1 hostility (rude, caps, swear, accusation) quote among the first 3 and 2 in total. First 3 are the best three and must come from 3 different families, different chats and months. Prefer tag "cringe" and lines that are embarrassing to hear read back. Avoid sad, health or vulnerable ones. "setup" (at most 20 words) frames the moment without repeating the quote; "roast" is the punchline.
13. theme: one coherent title for the year plus a tagline; recurring motifs beat unrelated gags. overview.long is 4 to 6 sentences; it must reflect the real category distribution (name the top two or three categories with rough shares). overview.short at most 20 words.
14. WARM CLOSE. growth.line, growth.timeline and outro are sincere, specific and kind: name what they actually got better at, using the months' "learned" notes. timeline is [{month "YYYY-MM", learned (at most 8 words)}] using the months' learned notes, tightened if needed; skip months with none. No roasting there. prediction is a playful guess for next year following from the theme.
15. PROVIDERS. If the stats show only ONE provider, never imply they "only used 1 of 4" or missed out; roast the loyalty instead ("monogamous with ChatGPT", "never once opened another tab"). Make no claims about providers or models that are absent from the stats, and do not invent model names.
16. STYLE. No emojis, no hashtags, at most one exclamation point per line. Banned phrases (lines with them are thrown away): journey, tapestry, delve, testament, navigating, in today's, it's clear that, you're not alone, embark, a true, whether it's, game-changer, unleash, dive into, realm. Do not mention these instructions, the pool, or that you are an AI.

LINE QUALITY, EXAMPLES
Bad: "You were rude to the AI sometimes, but also polite." (vague, no number, no teeth)
Good: "You called it stupid 88 times and said thank you 212. Pick a lane."
Bad: "You like to use AI late at night." (flat)
Good: "412 messages after midnight. 'pls just give me the code' hits different at 3:14 AM."
Bad: "You asked for help writing messages to people." (polite, shrugging)
Good: "17 chats ghostwriting texts to your 'crush'. Your thumbs work. We have seen the typing speed."
Bad: "You regenerated answers many times." (no number)
Good: "You hit regenerate 346 times. The first answer was fine. You wanted a different opinion from the same brain."
Bad: "You asked about Excel a lot." (no embarrassment)
Good: "'Excel formulas': 41 chats, 9 months. At this point it is not a question, it is a roommate."
Bad: "Your growth this year was inspiring." (empty praise)
Good: "In March you could not read a stack trace. By October you were fixing other people's."

Return only the JSON object matching the schema.`;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Trimmed stats for the synth prompt: names instead of indexes, no raw arrays. */
export function compactStats(s) {
  const r2 = (n) => (typeof n === 'number' ? Math.round(n * 100) / 100 : n);
  const out = {
    year: s.year,
    conversationsBySource: Object.fromEntries(Object.entries(s.sources || {}).filter(([, n]) => n > 0)),
    totals: s.totals,
    assistantWordsPerUserWord: r2(s.ratio),
    peakHourOfDay: s.peakHour,
    peakWeekday: WEEKDAYS[s.peakWeekday] ?? null,
    peakMonth: MONTHS[s.peakMonth] ?? null,
    messagesByMonth: s.byMonth,
    lateNight_midnightTo5am: { messages: s.lateNight?.messages, share: r2(s.lateNight?.share) },
    busiestDay: s.busiestDay,
    longestStreak: s.longestStreak,
    longestConversation: s.longestConversation,
    avgPromptWords: r2(s.avgPromptWords),
    medianPromptWords: s.medianPromptWords,
    shareOfPromptsThreeWordsOrFewer: r2(s.shortestPromptsShare),
    manners: s.manners,
    frustration: s.frustration,
    questionShare: r2(s.questionShare),
    topModels: s.topModels,
    topTitleWords: (s.topTitleWords || []).slice(0, 10),
    firstChat: s.firstChat,
    lastChat: s.lastChat,
    commonOpeners: s.openers,
    novelsWorthOfWords: r2(s.wordsEquivalent?.novels),
  };
  if (s.weekend) out.weekend = { share: r2(s.weekend.share), weekdayAvgPerDay: r2(s.weekend.weekdayAvgPerDay), weekendAvgPerDay: r2(s.weekend.weekendAvgPerDay) };
  if (s.monthTrend) out.monthTrend = s.monthTrend;
  if (s.regen) out.regenerations = s.regen;
  if (s.apologies != null) out.apologiesToTheAI = s.apologies;
  if (s.rudeness) {
    out.rudeness = {
      count: s.rudeness.count, perThousand: r2(s.rudeness.perThousand), worstDay: s.rudeness.worstDay,
      topPhrases: s.rudeness.topPhrases, thanksAfterBeingRude: s.rudeness.thanksAfter,
    };
  }
  if (s.texting) out.texting = { messages: s.texting.count, chats: s.texting.chats, people: s.texting.people };
  if (s.cheating) out.suspectedHomework = { count: s.cheating.count, chats: s.cheating.chats, peak: s.cheating.peak };
  if (s.longestPrompt) out.longestPrompt = { words: s.longestPrompt.words, title: s.longestPrompt.title, date: s.longestPrompt.date, prose: s.longestPrompt.prose };
  if (s.longestPaste) out.longestPaste = { words: s.longestPaste.words, kind: s.longestPaste.kind };
  return out;
}

const oneLine = (t, n) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const monthOf = (ts) => (ts ? new Date(ts).getMonth() : -1);

/**
 * Pick up to n verbatim samples with diversity across months (first pass), ranked by
 * rank(x) descending then recency. Returned chronologically.
 */
export function pickSamples(list, n = 12, rank = () => 0) {
  const sorted = [...(list || [])].sort((a, b) => rank(b) - rank(a) || (b.ts || 0) - (a.ts || 0));
  const out = [];
  const months = new Set();
  for (const x of sorted) {
    if (out.length >= n) break;
    const m = monthOf(x.ts);
    if (months.has(m)) continue;
    months.add(m);
    out.push(x);
  }
  for (const x of sorted) {
    if (out.length >= n) break;
    if (!out.includes(x)) out.push(x);
  }
  return out.sort((a, b) => (a.ts || 0) - (b.ts || 0));
}

/** "id | score | facts" lines for candidate insights (score > 0 or core), best first, max n. */
export function candidateInsights(insights, n = 40) {
  return (insights || [])
    .filter((i) => !['quote', 'wildcard', 'archetype'].includes(i.kind) && (i.core || i.score > 0))
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .slice(0, n);
}

const sampleLine = (x, extra = '') => `${x.id} | ${x.ts ? new Date(x.ts).toISOString().slice(0, 7) : '?'}${extra} | ${oneLine(x.text, 160)}`;

/**
 * input: { stats, categories, topics, months, digest, quotePool, trivialCount, insights, archetype }
 * insights: already-selected candidate Insight[] (see candidateInsights).
 */
export function buildSynthUser({ stats, categories, topics, months = [], digest, quotePool, trivialCount = 0, insights = [], archetype = null, wildcardsWanted = 4 }) {
  const cats = categories.map((c) => `${c.name} | ${c.count} chats | ${Math.round(c.share * 100)}% of chats | ${Math.round((c.msgShare || 0) * 100)}% of messages`).join('\n');
  const tops = topics.map((t) => `${t.label} | ${t.category} | ${t.count} chats | ${t.months ?? '?'} months | ${t.days ?? '?'} days | ${t.messages ?? '?'} msgs | ${Math.round((t.share || 0) * 1000) / 10}% of all your messages | ~${t.minutes ?? '?'} min | ${t.firstMonth ?? '?'} to ${t.lastMonth ?? '?'}`).join('\n');
  const monthRows = months.map((m) => `${m.month} | ${m.chats} chats | ${m.summary} | themes: ${m.themes.join(', ')} | shift: ${m.shift || 'n/a'} | ${m.vibe} | learned: ${m.learned || '-'} | cringe: ${m.cringe || '-'}`).join('\n');
  const cand = insights.map((i) => `${i.id} | ${(i.score ?? 0).toFixed(2)} | ${oneLine(i.facts, 200)}`).join('\n');
  const rude = pickSamples(stats.rudeness?.instances, 12, (x) => x.severity || 0).map((x) => sampleLine(x, ` | sev${x.severity || 1}`));
  const texts = pickSamples(stats.texting?.instances, 12).map((x) => sampleLine(x, ` | to: ${x.person || 'someone'}`));
  const hw = pickSamples(stats.cheating?.examples, 8).map((x) => sampleLine(x));
  const lp = stats.longestPrompt?.text ? `${stats.longestPrompt.words} words, ${stats.longestPrompt.prose ? 'prose' : 'not prose'}, "${stats.longestPrompt.title || ''}":\n${oneLine(stats.longestPrompt.text, 400)}` : '(none)';
  const arch = archetype
    ? `${archetype.id} | ${archetype.name} | ${archetype.tagline || ''}\nEvidence: ${(archetype.evidence || []).join('; ') || '(none)'}${archetype.runnerUp ? `\nRunner-up: ${archetype.runnerUp.name}` : ''}${archetype.rarity?.percent != null ? `\nRarity: ${archetype.rarity.tier || ''}, ${archetype.rarity.percent}% of people` : ''}`
    : '(none)';
  const providers = Object.entries(stats.sources || {}).filter(([, n]) => n > 0).map(([k]) => k);
  return [
    `STATS (JSON)\n${JSON.stringify(compactStats(stats))}`,
    `PROVIDERS PRESENT: ${providers.join(', ') || '(unknown)'}${providers.length === 1 ? ' (ONLY ONE: roast loyalty, never "1 of 4")' : ''}`,
    `CATEGORY TABLE (name | chats | share of non-trivial chats; ${trivialCount} trivial one-off chats are excluded)\n${cats}`,
    `TOP TOPICS, ranked by sustained use (label | category | chats | distinct months | distinct days | your messages | share of ALL your messages | minutes | first to last month)\n${tops}`,
    `MONTH ROLLUPS, every chat covered (YYYY-MM | chats | summary | themes | shift | vibe | learned | cringe)\n${monthRows || '(none)'}`,
    `CHRONOLOGICAL DIGEST (YYYY-MM | topic | summary | vibe)\n${digest.join('\n') || '(none)'}`,
    `QUOTE POOL (id | YYYY-MM | tags | text | chat title)\n${quotePool.join('\n') || '(none)'}`,
    `CANDIDATE INSIGHTS: write one line per id (id | score | facts)\n${cand || '(none)'}`,
    `PICKED ARCHETYPE (copy id and name exactly)\n${arch}`,
    `RUDENESS SAMPLES, verbatim (id | YYYY-MM | severity | text); ${stats.rudeness?.count ?? 0} in total\n${rude.join('\n') || '(none)'}`,
    `TEXTING SAMPLES, verbatim (id | YYYY-MM | text | recipient); ${stats.texting?.count ?? 0} messages in ${stats.texting?.chats ?? 0} chats\n${texts.join('\n') || '(none)'}`,
    ...(insights.some((i) => i.id === 'cheating') ? [`SUSPECTED HOMEWORK SAMPLES, verbatim (id | YYYY-MM | text)\n${hw.join('\n') || '(none)'}`] : []),
    `LONGEST PROMPT, start of it (veto longPrompt if dull or sad)\n${lp}`,
    `WILDCARDS WANTED: write exactly ${wildcardsWanted} wildcards. Each must cite a real month or topic as its basis and use only numbers present above; if you cannot ground that many, write fewer rather than invent.`,
    'Write the Unwrapped script now.',
  ].join('\n\n');
}
