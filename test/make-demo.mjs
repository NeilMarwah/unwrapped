// node test/make-demo.mjs  ->  data/demo-analysis.json
// Real stats/insights/topics/quotes from the fixtures (free-mode pipeline), overlaid with a hand-written
// Narrative v2 (the kind of copy the synth model should write), then validated with normalizeNarrative.
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseChatGPT, parseClaude, parseGeminiActivity, parseAIStudio } from '../js/parsers.js';
import { buildLocalOnlyAnalysis } from '../js/pipeline.js';
import { buildInsights, selectInsights } from '../js/insights.js';
import { normalizeNarrative, templateNarrative, TEMPLATE_IDS, BANNED_PHRASES } from '../js/narrative.js';
import { mineQuotes } from '../js/quotes.js';
import { VIBES } from '../js/config.js';

const here = dirname(fileURLToPath(import.meta.url));
const FX = join(here, 'fixtures');
const OUT = join(here, '..', 'data', 'demo-analysis.json');
if (!existsSync(join(FX, 'expected.json'))) execFileSync('node', [join(here, 'make-fixtures.mjs')]);
const readJson = (n) => JSON.parse(readFileSync(join(FX, n), 'utf8'));

// ------------------------------------------------------------ 1. real analysis from fixtures
const conversations = [
  ...parseChatGPT(readJson('chatgpt-conversations.json')).conversations,
  ...parseClaude(readJson('claude-conversations.json')).conversations,
  ...parseGeminiActivity(readJson('gemini-MyActivity.json')).conversations,
];
for (const name of ['aistudio-sql-helper', 'aistudio-story-ideas', 'aistudio-trip-planner']) {
  // AI Studio files carry no timestamp: pin them to mid-2026 like a file's lastModified would.
  conversations.push(...parseAIStudio(readJson(name), name, Date.UTC(2026, 5, 15)).conversations);
}
const YEAR = 2026;
const base = buildLocalOnlyAnalysis(conversations, { year: YEAR });
const { stats, categories, archetypePick } = base;
const candidates = mineQuotes(conversations.filter((c) => new Date(c.createdAt).getFullYear() === YEAR), { year: YEAR });
const candById = new Map(candidates.map((q) => [q.id, q]));

// Cosmetic: the local topic labels are single title words. Give the top ones readable names (counts untouched).
const RELABEL = {
  App: 'App Ideas & Common App',
  Text: 'Texts to Real People',
  Outline: 'Outlines & Pitch Decks',
  After: 'Follow-Ups',
  Plan: 'Plans',
};
const topics = base.topics.map((t) => ({ ...t, label: RELABEL[t.label] || t.label }));

// ------------------------------------------------------------ 2. months (hand-written rollups of the real chat mix)
const months = [
  { month: '2026-01', chats: 47, vibe: 'curious', themes: ['Pitch decks', 'Essay intros', 'Osaka ramen'],
    summary: '47 chats: pitch deck outlines, essay intros, ramen in Osaka and one squat form check.',
    shift: 'Opened the year with job-hunt emails and food research.',
    learned: 'How to structure a pitch deck', cringe: 'Typed "do my homework for me" with zero shame.' },
  { month: '2026-02', chats: 41, vibe: 'curious', themes: ['Determinants', 'Plot holes', 'Personal statements'],
    summary: '41 chats: determinant intuition three times, plot holes, chickpea recipes, a personal statement outline.',
    shift: 'School stuff creeps in, plus a lot of chickpeas.',
    learned: 'What a determinant actually measures', cringe: 'Needed three separate chats for one determinant.' },
  { month: '2026-03', chats: 182, vibe: 'chaotic', themes: ['Startup validation', 'Common App', 'Vector spaces'],
    summary: '182 chats and 953 messages: startup validation, Common App essays, vector spaces, marathon plans and Japan, all at once.',
    shift: 'Everything happens at once and the swearing starts.',
    learned: 'Vector spaces make sense if you stop panicking', cringe: 'Told a language model "stfu and just fix it".' },
  { month: '2026-04', chats: 34, vibe: 'focused', themes: ['Scholarship essays', 'Stats', 'Gym split'],
    summary: '34 chats, the quietest month: scholarship essay drafts, a stats problem set, a 4 day gym split.',
    shift: 'The storm passes and the chat count collapses.',
    learned: 'Scholarship essays need a story, not adjectives', cringe: 'Asked for chickpea ideas again. Same chickpeas.' },
  { month: '2026-05', chats: 41, vibe: 'playful', themes: ['Japan trip', 'Cover letters', 'Regex'],
    summary: '41 chats: pitch deck outlines, Japan itinerary, weeknight pasta, Japanese phrases and a regex for emails.',
    shift: 'Japan trip planning begins in earnest.',
    learned: 'Basic Japanese phrases and regex for emails', cringe: 'Asked for a text saying "definitely not thinking about her".' },
  { month: '2026-06', chats: 39, vibe: 'curious', themes: ['LinkedIn headline', 'Home workouts', 'Recursion'],
    summary: '39 chats: LinkedIn headline ideas, home workouts, the JR Pass question and a recursion depth error.',
    shift: 'Career polish and workouts without equipment.',
    learned: 'Why recursion needs a base case', cringe: 'Asked the JR Pass question twice in one month.' },
  { month: '2026-07', chats: 41, vibe: 'playful', themes: ['App names', 'Startup ideas', 'Fantasy worldbuilding'],
    summary: '41 chats: names for an app, JR Pass doubts, chem worksheets, Tokyo versus Kyoto, a fantasy magic system.',
    shift: 'Startup brainstorming meets fantasy worldbuilding.',
    learned: 'How to think about pricing tiers', cringe: 'Asked for app names three times. Same app.' },
  { month: '2026-08', chats: 45, vibe: 'focused', themes: ['LinkedIn', 'Eigenvalues', 'Landing page copy'],
    summary: '45 chats: LinkedIn headlines again, linear algebra eigenvalues, landing page copy, regex for emails.',
    shift: 'Math and marketing take turns.',
    learned: 'What eigenvalues actually mean', cringe: 'Workshopped one LinkedIn headline across three chats.' },
  { month: '2026-09', chats: 40, vibe: 'focused', themes: ['Marathon plan', 'Pandas', 'Pitch deck'],
    summary: '40 chats: marathon training plans, pitch deck outlines, pandas groupby, a 4 day gym split.',
    shift: 'Data work and training plans, again.',
    learned: 'Pandas groupby, and why it works', cringe: 'Requested yet another marathon training plan.' },
  { month: '2026-10', chats: 35, vibe: 'proud', themes: ['Cover letter', 'SVD', 'Fantasy novel'],
    summary: '35 chats: cover letters, pitch decks, SVD, a fantasy magic system, determinants.',
    shift: 'A calmer month with a few very long chats.',
    learned: 'SVD, and how to revise a cover letter', cringe: 'Wrote 907 words in a chat called Cover letter revision.' },
  { month: '2026-11', chats: 37, vibe: 'focused', themes: ['Lab reports', 'Gram-Schmidt', 'Marathon plan'],
    summary: '37 chats: lab reports, Gram-Schmidt, marathon plans, a message to the boss, a pandas KeyError.',
    shift: 'Homework returns, along with the marathon plan.',
    learned: 'Gram-Schmidt, and sounding calm to your boss', cringe: 'Asked whether to text the ex. Twice.' },
  { month: '2026-12', chats: 31, vibe: 'playful', themes: ['Sourdough', 'DMs', 'Python'],
    summary: '31 chats: four sourdough troubleshooting chats, DMs to a friend, a Python KeyError.',
    shift: 'The year ends with bread.',
    learned: 'How to rescue a sourdough starter', cringe: 'Four sourdough rescue chats about one starter.' },
];

// ------------------------------------------------------------ 3. the hand-written Narrative v2
const L = (kicker, line) => ({ id: null, kicker, line });
const lines = {
  intro: L('Sit down. Seriously.', '3,242 messages to software in 2026. We read every single one, including the ones you regret.'),
  volume: L('The count', '3,242 messages across 261 days, about 12 a day. The robot has seen you more than your dentist has.'),
  sources: L('Your AI situationship', 'ChatGPT got 385 chats. Claude got 141, Gemini 84, and AI Studio got 3 pity visits.'),
  wordsWritten: L('Two thirds of a novel', '59,910 words typed, mostly "fix it" variations. The AI wrote 183,011 words back and never once asked for a break.'),
  nightOwl: L('Nothing good happens at 2AM', '580 messages between midnight and 5am, 195 of them at 2AM alone. Sleep is a suggestion.'),
  peakTime: L('Your peak hour', '8AM is your busiest hour, 247 messages. You open the robot before you open your eyes.'),
  weekday: L('Tuesday has a problem', 'Tuesday: 1,205 messages, 2.6 times a normal day. Friday: 279. Nobody is asking what happens on Tuesdays.'),
  weekend: L('Weekends off. Respect.', 'Only 19.5% of your messages landed on weekends. You take Saturdays off from the robot. It takes it personally.'),
  months: L('March happened to you', '953 messages in March, 176 in April. Something went down in March and the robot was the only witness.'),
  trend: L('You tapered off', 'First half: 2,027 messages. Second half: 1,215. March burned through your entire supply of motivation.'),
  heatmap: L('Your standing appointment', 'Tuesday at noon: 121 messages. Lunch break, but for a chatbot.'),
  streak: L('32 days, no days off', 'March 1 to April 1, every single day. Even the robot did not ask for a weekend.'),
  busiestDay: L('March 24th. We remember.', '127 messages in one day, five times a normal one. Whatever you were building, it fought back.'),
  topTopics: L('What you actually care about', 'App names, texts you could not write, Python, outlines and follow-ups. A very specific personality.'),
  categories: L('School runs your life', 'School & Homework took 19% of your chats. Planning & Travel took 10%, mostly one trip to Japan.'),
  longestConvo: L('The marathon chat', '"Pitch deck outline" ran 44 messages. Fourteen other chats with the same title say the deck was not finished.'),
  longPrompt: L('907 words, zero questions', '907 words, a cousin with an unused controller and a four-thousand-dollar budget. A business plan in a diary costume.'),
  longestPaste: L('The big paste', '4,600 words of log pasted in with no question. You handed a robot a haystack and said "find it".'),
  codeBlocks: L('Copy, paste, pray', '206 code blocks received, 193 messages saying "still". The math is not mathing.'),
  rudeWall: L('We need to talk.', '393 insults, "That\'s wrong" alone 48 times. Yet you said thanks right after 157 times and apologized 98. Villain arc, apology tour.'),
  thanksAfter: L('Villain arc, then apology tour', '157 times you said thanks right after being rude. Bad cop, good cop, same person, same minute.'),
  texting: L('Your thumbs work. We checked.', '49 chats of ghostwritten texts, 24 messages about one crush. "Make it sound less desperate" never fully worked.'),
  cheating: L('Academic integrity report', 'Suspected incidents: 297 across 43 chats. "Make it sound like a student wrote it" is not a defense.'),
  manners: L('Manners, but unstable', '159 pleases, 238 thanks, 98 sorrys. Also 393 insults. The robot does not know which of you to believe.'),
  apologies: L('Sorry, robot', '98 apologies to a language model. "Sorry my bad i meant the other file" was a real sentence you sent.'),
  frustration: L('Keyboard casualties', '111 all-caps messages, 193 "still", 118 "again". Your caps lock needs hazard pay.'),
  shortPrompts: L('Telegram energy', '14% of your prompts are three words or fewer. "Pls pls pls" counts as a full sentence.'),
  openers: L('Your catchphrases', '"Can you" opened 169 prompts and "ok but" opened 102. Polite request, then immediate pushback. Every time.'),
  ratio: L('One of you talks', 'The AI wrote 183,011 words to your 59,910. You talk like a telegram and get answers like a podcast.'),
  regenerations: L('Try again, but different', '335 re-rolls and edits in ChatGPT and Claude. Roughly one in nine messages was a request for a second opinion.'),
  firstChat: L('How the year went', 'January 2: a follow-up email after an interview. December 30: sourdough troubleshooting. Career panic became bread panic.'),
  overview: L('The short version', '3,242 messages, 613 chats, mostly homework, plans and Python. March alone was 29% of your year.'),
  eras: L('Your four chapters', 'March took most of the book. The other eleven months fought over the rest.'),
  archetype: L('Your type', 'The Menace, Legendary tier. 393 rude messages and 157 thank-yous, sometimes seconds apart.'),
  growth: L('But look at you', 'Eigenvalues, recursion, pandas groupby, basic Japanese. You came for shortcuts and accidentally learned things.'),
  prediction: L('The 2027 forecast', 'You will ask if the JR Pass is worth it once more, then finally book the flight.'),
  summary: L('The receipt', '3,242 messages, 261 days, 12 Japan itineraries, one sourdough starter. Same time next year?'),
};

const T = (n) => topics[n].label;
const raw = {
  theme: {
    title: 'The Year of "That\'s Wrong"',
    tagline: '3,242 messages, 393 insults, one chaotic March and a sourdough starter that smelled like nail polish remover.',
  },
  overview: {
    short: '3,242 messages in 613 chats, mostly homework, plans, Python and texts you could have written yourself.',
    long: 'You sent 3,242 messages across 613 chats and 261 days. ChatGPT took most of them, Claude took 141 chats, and Gemini got 84 and a cold shoulder. '
      + 'March swallowed 29% of your year: 953 messages, a 32-day streak, and 127 messages on March 24 alone. '
      + 'You typed 59,910 words, the AI answered with 183,011, and you still called it garbage. '
      + 'Underneath the chaos is someone planning a Japan trip, a marathon and a pitch deck, in that order, forever.',
  },
  topTopics: [
    { label: T(0), line: '30 chats across 10 months. Names for an app that does not exist, plus a Common App essay that very much does.' },
    { label: T(1), line: '26 chats drafting messages to people who own phones. Your crush, your mom, your roommate. All reachable by thumb.' },
    { label: T(2), line: '22 chats, and one March where you screamed both "I LITERALLY SAID PYTHON" and "I TOLD YOU TO USE TYPESCRIPT".' },
    { label: T(3), line: '21 chats across 11 months. Pitch decks, personal statements, outlines of outlines. You love a plan more than a finished thing.' },
    { label: T(4), line: '11 chats titled "Follow-up email after interview". How many follow-ups does one interview need? Fewer than that.' },
  ],
  lines: Object.entries(lines).map(([id, v]) => ({ id, kicker: v.kicker, line: v.line })),
  vetoes: [],
  wildcards: [
    { kicker: 'March ate your year', big: '953', basis: '2026-03',
      line: 'Messages in March alone, 29% of the year. Startups, vector spaces, a marathon plan and Japan, all in the same 31 days.' },
    { kicker: 'Plan number sixteen', big: '16 plans', basis: T(5),
      line: 'You asked for a marathon training plan 16 times across 9 months. At some point the plan has to become a run.' },
    { kicker: 'Is the JR Pass worth it', big: '11 times', basis: 'Japan trip itinerary',
      line: 'Eleven chats about the JR Pass across 8 months, plus 12 itineraries. Book the flight. The robot cannot go for you.' },
  ],
  eras: [
    { months: 'Jan to Feb', name: 'The Pitch Deck Prologue', line: 'Pitch decks, essay intros and Osaka ramen research. 438 messages of calm before the storm.' },
    { months: 'Mar', name: 'The March Meltdown', line: '953 messages, a 32-day streak, startups, vector spaces and a language model told to stfu.' },
    { months: 'Apr to Aug', name: 'The Life Admin Years', line: '1,060 messages of Japan itineraries, JR Pass doubts, LinkedIn headlines and eigenvalues. Peak maintenance.' },
    { months: 'Sep to Dec', name: 'The Sourdough Resolution', line: '791 messages: marathon plan after marathon plan, a 907-word manifesto, then a starter that needed rescuing.' },
  ],
  quotes: [
    { id: 'q14', setup: 'March. Caps lock. A language model, personally attacked.',
      roast: 'Python, TypeScript, tabs, no semicolons. Strong opinions, zero consistency, and the robot took the blame for all of it.' },
    { id: 'q7', setup: 'May. Drafting a message to the ex.',
      roast: '"Definitely not thinking about her" is a sentence only someone thinking about her would write.' },
    { id: 'q73', setup: 'January. Subtle as a brick:',
      roast: 'Suspected academic integrity incident number one. The syllabus did not stand a chance.' },
    { id: 'q22', setup: 'August. Outsourcing the smallest decision:', roast: 'Free will, delegated. The robot said pasta. You sat there and let it.' },
    { id: 'q56', setup: 'Begging, March edition:',
      roast: 'Not "please explain". Not "help me understand". Just the code, and a prayer.' },
    { id: 'q48', setup: 'The one happy March message:',
      roast: 'Three exclamation marks for working code. Frame it. It happened once.' },
    { id: 'q8', setup: 'July. Mom texted four times:',
      roast: 'You asked software how to tell your mother when you are visiting. She just wants a date, champ.' },
  ],
  archetype: {
    line: '393 rude messages, 121 per 1,000. "That\'s wrong" was your hit single, 48 plays.',
    roast: 'Only 0.7% of people get The Menace. Legendary tier, and the 98 apologies did not talk you down a rank.',
  },
  growth: {
    line: 'Look at what you actually picked up: determinants, eigenvalues, recursion, pandas, pricing tiers, basic Japanese, and how to sound calm to your boss. The questions got better, and so did you.',
    timeline: months.map((m) => ({ month: m.month, learned: m.learned })),
  },
  prediction: { line: 'In 2027 you will ask if the JR Pass is worth it eleven more times, then book the flight, and the starter will become a thriving colony.' },
  outro: { line: 'Your rude messages fell from 31 in January to 19 in December, and you learned more math than you will admit. Go book Japan. We believe in you.' },
};

// ------------------------------------------------------------ 4. validate through the pipeline's own normalizer
const validIds = new Set(candidates.map((q) => q.id));
const lineIds = new Set([...base.insights.map((i) => i.id), ...TEMPLATE_IDS, ...Object.keys(lines)]);
const fallback = templateNarrative(stats, { topics, categories, months, archetype: archetypePick, quotes: candidates });
const narrative = normalizeNarrative(raw, fallback, validIds, candidates, { lineIds, archetype: archetypePick, months, topics, groundText: '' });

// Safety net: tell us if the normalizer/scrubber replaced anything we wrote.
const words = (s) => String(s).trim().split(/\s+/).filter(Boolean).length;
const problems = [];
const same = (a, b, where) => { if (a !== b) problems.push(`${where}\n   wrote: ${a}\n   got:   ${b}`); };
for (const l of raw.lines) {
  const got = narrative.lines[l.id];
  same(l.line, got.line, `lines.${l.id}.line`); same(l.kicker, got.kicker, `lines.${l.id}.kicker`);
  if (words(l.kicker) > 7) problems.push(`kicker too long (${l.id}): ${l.kicker}`);
  if (words(l.line) > 22) problems.push(`line too long (${l.id}, ${words(l.line)}): ${l.line}`);
}
raw.topTopics.forEach((t, i) => { same(t.line, narrative.topTopics[i].line, `topTopics[${i}]`); if (words(t.line) > 22) problems.push(`topTopic long ${i}`); });
raw.quotes.forEach((q, i) => { same(q.setup, narrative.quotes[i]?.setup, `quotes[${i}].setup`); same(q.roast, narrative.quotes[i]?.roast, `quotes[${i}].roast`); });
raw.eras.forEach((e, i) => same(e.line, narrative.eras[i]?.line, `eras[${i}]`));
raw.wildcards.forEach((w, i) => same(w.line, narrative.wildcards[i]?.line, `wildcards[${i}]`));
same(raw.theme.tagline, narrative.theme.tagline, 'theme.tagline');
same(raw.archetype.line, narrative.archetype.line, 'archetype.line'); same(raw.archetype.roast, narrative.archetype.roast, 'archetype.roast');
same(raw.growth.line, narrative.growth.line, 'growth.line'); same(raw.outro.line, narrative.outro.line, 'outro.line');
same(raw.prediction.line, narrative.prediction.line, 'prediction.line');
same(raw.overview.long, narrative.overview.long, 'overview.long');
if (narrative.wildcards.length !== 3) problems.push(`wildcards kept: ${narrative.wildcards.length}`);
if (narrative.quotes.length !== raw.quotes.length) problems.push(`quotes kept: ${narrative.quotes.length}`);
if (narrative.growth.timeline.length !== 12) problems.push(`growth timeline: ${narrative.growth.timeline.length}`);
for (const m of months) {
  if (!VIBES.includes(m.vibe)) problems.push(`bad vibe ${m.month}`);
  if (words(m.learned) > 8) problems.push(`learned >8 words ${m.month}: ${m.learned}`);
  if (words(m.cringe) > 12) problems.push(`cringe >12 words ${m.month}: ${m.cringe}`);
}
const allText = JSON.stringify(narrative);
for (const p of [...BANNED_PHRASES, 'estimated', 'tapestry', 'delve', 'unleash', 'embark', 'navigate', '#']) {
  if (allText.toLowerCase().includes(p)) problems.push(`banned/forbidden text: ${p}`);
}
if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(allText)) problems.push('emoji found');
if (narrative.archetype.id !== archetypePick.id || narrative.archetype.name !== archetypePick.name) problems.push('archetype id/name changed');
if (problems.length) { console.error('PROBLEMS:\n' + problems.join('\n')); process.exitCode = 1; }

// ------------------------------------------------------------ 5. assemble (same shape as pipeline.assemble)
const referenced = {};
for (const pick of narrative.quotes) if (candById.has(pick.id)) referenced[pick.id] = candById.get(pick.id);
const insights = buildInsights({ stats, categories, topics, months, quotes: candidates, quoteCandidates: candidates, archetype: archetypePick, narrative });
const analysis = {
  version: 1, generatedAt: '2026-12-05T21:14:00.000Z', stats, categories, topics, months,
  quotes: referenced, narrative, insights, archetypePick,
  cost: { usd: 0.11, tokensIn: 218000, tokensOut: 9400, calls: 31, byStage: {} },
  sparse: false,
};

// Keep the file small enough to ship; only trim rude instances if needed (never below 400).
let json = JSON.stringify(analysis, null, 1);
const LIMIT = 1.5 * 1024 * 1024;
if (json.length > LIMIT && stats.rudeness.instances.length > 400) {
  const keep = Math.max(400, stats.rudeness.instances.length - Math.ceil((json.length - LIMIT) / 60));
  const step = stats.rudeness.instances.length / keep;
  stats.rudeness.instances = Array.from({ length: keep }, (_, i) => stats.rudeness.instances[Math.floor(i * step)]);
  json = JSON.stringify({ ...analysis, insights: buildInsights({ stats, categories, topics, months, quotes: candidates, quoteCandidates: candidates, archetype: archetypePick, narrative }) }, null, 1);
}
writeFileSync(OUT, json);

for (const cut of ['quick', 'deep']) {
  const sel = selectInsights(insights, { cut });
  console.log(`${cut} (${sel.length}): ${sel.map((i) => i.id).join(', ')}`);
  const noLine = sel.filter((i) => !['quote', 'wildcard'].includes(i.kind) && !narrative.lines[i.id]).map((i) => i.id);
  if (noLine.length) console.log(`  no narrative line for: ${noLine.join(', ')}`);
}
console.log(`wrote ${OUT} (${(statSync(OUT).size / 1024).toFixed(0)} KB), archetype ${archetypePick.name} [${archetypePick.rarity.tier} ${archetypePick.rarity.percent}%]`);
