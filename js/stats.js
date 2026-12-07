// Local stats: every number in the story is computed here, never by an LLM.
// All time bucketing uses the viewer's local time zone.

export const SWEAR_RE = /\b(fuck\w*|shit\w*|damn\w*|wtf|crap\w*|bs|bullshit|hell|ass|asshole|bitch\w*|piss\w*|dumbass|goddamn)\b/gi;
const PLEASE_RE = /\bplease\b|\bpl[sz]\b|\bplease\b/i;
const THANKS_RE = /\bthank(s|you| you)?\b|\bthx\b|\bty\b/i;
const SORRY_RE = /\b(sorry|apologi[sz]e|my bad)\b/i;
const AGAIN_RE = /\bagain\b/i;
const STILL_BROKEN_RE = /\bstill\b|doesn'?t work|does not work|didn'?t work|not working|broken/i;
const WRONG_RE = /\bwrong\b|\bincorrect\b|that'?s not (right|correct)|that is not (right|correct)/i;

const TITLE_STOPWORDS = new Set((
  'a an and are as at be but by can could do does for from get got had has have how i in is it its '
  + 'me my need of on or our please should so some that the their them then there these this to up '
  + 'use used using want was we what when where which who why will with would you your about into '
  + 'help request requests question questions new chat chats conversation conversations assistance '
  + 'issue issues problem problems fix error review explain explanation advice tips tip ideas idea '
  + 'create make write writing guide best way ways need needs needed doing work working task '
  + 'info information general discussion query response answer answers support check summary '
  + 'untitled hello hi hey regarding versus vs'
).split(/\s+/));

export const countWords = (text) => (text.trim() ? text.trim().split(/\s+/).length : 0);

/** CAPS message: >=3 words with letters, >=8 letters, >=70% of letters uppercase. */
export function isCapsMessage(text) {
  const letters = text.match(/\p{L}/gu);
  if (!letters || letters.length < 8) return false;
  if (text.split(/\s+/).filter((w) => /\p{L}/u.test(w)).length < 3) return false;
  const upper = letters.filter((c) => c !== c.toLowerCase() && c === c.toUpperCase()).length;
  return upper / letters.length >= 0.7;
}


// ---------- v2 detectors (ARCHITECTURE §5.2) ----------

const norm = (t) => t.replace(/[\u2018\u2019]/g, "'");
const INTENS = '(?:so\\s+|fucking\\s+|such\\s+an?\\s+|literally\\s+|actually\\s+|being\\s+)*';
const RUDE3 = [
  new RegExp(`\\b(?:you(?:'re| are|r)?|ur|u r)\\s+${INTENS}(?:stupid|dumb|useless|an idiot|idiot|a moron|moron|trash|garbage|brain ?dead|incompetent|pathetic|worthless|clueless)\\b`, 'i'),
  /\b(?:are you|r u|are u)\s+(?:stupid|dumb|serious|kidding me|high|braindead|even listening|blind)\b/i,
  /\bfuck\s+(?:you|off|this)\b/i,
  /\bstfu\b|\bshut up\b/i,
];
const RUDE3_NAME = /\b(?:dumbass|idiot|moron)\b/i;
const RUDE3_CTX = /\b(?:you|u|it|this)\b/i;
const RUDE2 = [
  /\bwtf\b|\bwhat the (?:fuck|hell)\b|\bfor fucks? sake\b|\bholy shit\b|\bcan you (?:even )?read\b|\blearn to read\b/i,
  /\bi (?:literally |just )?(?:said|told you)\b/i,
  /\bfor the (?:\d+(?:st|nd|rd|th)?|last|hundredth) time\b/i,
  /\bare you (?:ok|okay)\b/i,
];
const RUDE1 = /\b(?:bro|dude) (?:what|wtf|come on|seriously)\b|\bomg (?:stop|no)\b|\bthat'?s (?:so )?wrong\b|\bno no no\b/i;
const CODE_LINE_RE = /^\s*(?:def |function |import |from \S+ import |const |let |var |class |#include|SELECT |[{}]\s*$|<\/?\w+[^>]*>|at \S+\(|\s{4,}\S|"[^"]+"\s*:|\d{4}-\d\d-\d\d[T ]|\[?\d\d:\d\d:\d\d|Traceback|(?:ERROR|WARN|INFO|DEBUG)\b)|[;{}]\s*$/;
const LOG_LINE_RE = /^\s*(?:\d{4}-\d\d-\d\d[T ]|\[?\d\d:\d\d:\d\d|Traceback|(?:ERROR|WARN|INFO|DEBUG|FATAL)\b|at \S+\(|\s+File ")/;

/** Share of non-empty lines that look like code/log/JSON. */
function codeLineShare(text) {
  const lines = text.split('\n').filter((l) => l.trim());
  if (!lines.length) return 0;
  let n = 0;
  for (const l of lines) if (CODE_LINE_RE.test(l)) n++;
  return n / lines.length;
}

/** Normalize a matched insult so "you are so stupid" and "you're stupid" count together. */
function normPhrase(s) {
  return s.toLowerCase().replace(/\b(?:you are|youre|you're|you|ur|u r)\b/g, (m) => (m === 'you' ? m : "you're"))
    .replace(/\b(?:so|fucking|such|literally|actually|being)\s+/g, '')
    .replace(/\b\d+(?:st|nd|rd|th)?\b/g, 'nth')
    .replace(/\s+/g, ' ').trim();
}

/**
 * Is this user message rude to the AI? -> { severity: 1|2|3, phrase } | null.
 * Skips pastes (>80 words) and code/log text.
 */
export function detectRude(raw) {
  if (raw.length > 1000) return null;
  const text = norm(raw);
  if (countWords(text) > 80 || text.includes('```')) return null;
  if (text.includes('\n') && codeLineShare(text) >= 0.3) return null;
  let m;
  for (const re of RUDE3) if ((m = re.exec(text))) return { severity: 3, phrase: normPhrase(m[0]) };
  if ((m = RUDE3_NAME.exec(text)) && RUDE3_CTX.test(text)) return { severity: 3, phrase: normPhrase(m[0]) };
  for (const re of RUDE2) if ((m = re.exec(text))) return { severity: 2, phrase: normPhrase(m[0]) };
  if ((m = RUDE1.exec(text))) return { severity: 1, phrase: normPhrase(m[0]) };
  if (/[!?]/.test(text) && isCapsMessage(text)) return { severity: 1, phrase: 'all caps' };
  return null;
}

const TEXT_R1 = /\b(?:text|message|dm|reply to|respond to|answer|email|write (?:a|an|back to))\b.{0,40}?\b(?:my|her|him|them|this (?:girl|guy)|the group(?: ?chat)?)\b/i;
const TEXT_R1_OBJ = /\b(?:her|him|them|this (?:girl|guy)|the group(?: ?chat)?)\b/i;
const TEXT_OTHERS = [
  /\bwhat (?:should|do|can) i (?:say|text|reply|send|respond)\b/i,
  /\bmake (?:this|it) sound (?:less|more|casual|chill|normal|not desperate|nicer)\b/i,
  /\b(?:she|he|they) (?:said|texted|replied|wrote|left me on read|hasn'?t replied)\b/i,
  /\b(?:rizz|pick ?up line|double text|left on read|situationship|hinge|tinder|bumble|first date|ask (?:her|him) out)\b/i,
];
// Person labels, first match in this order wins.
const PEOPLE = [
  ['crush', /\b(?:crush|this (?:girl|guy))\b/i],
  ['ex', /\bex\b|\bmy ex\b|\bex-?(?:girlfriend|boyfriend|gf|bf)\b/i],
  ['partner', /\b(?:girlfriend|boyfriend|gf|bf|partner|wife|husband)\b/i],
  ['mom', /\b(?:mom|mum|mother|mama)\b/i],
  ['dad', /\b(?:dad|father|papa)\b/i],
  ['parents', /\bparents\b/i],
  ['boss', /\b(?:boss|manager|supervisor)\b/i],
  ['coworker', /\b(?:coworker|co-worker|colleague)\b/i],
  ['professor', /\b(?:professor|prof|teacher)\b/i],
  ['group chat', /\bgroup ?chat\b|\bthe group\b/i],
  ['friend', /\b(?:friend|bestie|bff)\b/i],
  ['roommate', /\b(?:roommate|flatmate)\b/i],
  ['landlord', /\blandlord\b/i],
  ['recruiter', /\brecruiter\b/i],
  ['match', /\b(?:hinge|tinder|bumble)\b|\bmy match\b/i],
];

/** Did the user have the AI write/answer a message to a real person? -> { person } | null. */
export function detectTexting(raw) {
  if (raw.length > 1200) return null;
  const text = norm(raw);
  if (countWords(text) > 150) return null;
  let person = null;
  const label = () => {
    if (person) return person;
    person = 'someone';
    for (const [name, re] of PEOPLE) if (re.test(text)) { person = name; break; }
    return person;
  };
  const r1 = TEXT_R1.exec(text);
  if (r1) {
    // "my" alone ("answer my question") is not a person: need a person word or a pronoun object.
    label();
    if (person !== 'someone' || TEXT_R1_OBJ.test(r1[0])) return { person };
  }
  for (const re of TEXT_OTHERS) if (re.test(text)) return { person: label() };
  return null;
}

/** Cut at a word boundary, collapsing whitespace. */
function cutWords(text, max) {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:-]+$/, '') + '\u2026';
}

const FIRST_PERSON_RE = /\b(?:i|me|my|we)\b/gi;
function isProse(text) {
  if (codeLineShare(text) >= 0.15) return false;
  if ((text.match(FIRST_PERSON_RE) || []).length >= 3) return true;
  return (text.match(/\?/g) || []).length >= 2;
}
function pasteKind(text) {
  if (text.includes('```') || codeLineShare(text) >= 0.3 && !/(?:^|\n)\s*(?:Traceback|\d{4}-\d\d-\d\d)/.test(text)) {
    const lines = text.split('\n').filter((l) => l.trim());
    const logs = lines.filter((l) => LOG_LINE_RE.test(l)).length;
    return logs / (lines.length || 1) >= 0.3 ? 'log' : 'code';
  }
  const lines = text.split('\n').filter((l) => l.trim());
  const logs = lines.filter((l) => LOG_LINE_RE.test(l)).length;
  if (lines.length && logs / lines.length >= 0.3) return 'log';
  return 'doc';
}

const CHEAT_STRONG = [
  /\b(?:do|solve|answer|finish|write|complete)\s+(?:my|this|these|the)\s+(?:homework|hw|assignment|worksheet|problem set|pset|lab report|essay|quiz|questions?)\b/i,
  /\bwhat(?:'?s| is) the answer\b/i,
  /\bjust (?:give me|tell me) the answer\b/i,
  /\bmultiple choice\b/i,
  /\b(?:due|submit(?:ting)?) (?:tonight|tomorrow|in \d+ (?:min|hour)s?)\b/i,
  /\bmake it (?:sound|look) (?:like a student|human|less ai|not ai)\b/i,
  /\bbypass (?:turnitin|gptzero|ai detect)/i,
  /\b(?:midterm|final|exam|quiz) (?:question|answers?)\b/i,
];
const CHEAT_WEAK = [
  /\b(?:question|q|problem|part)\s*\d+[a-z]?\b/i,
  /\bshow (?:your |the )?work\b/i,
  /\bmy (?:professor|teacher|prof|ta)\b/i,
  /\bfor (?:my|a) class\b/i,
  /\b(?:homework|hw|assignment|worksheet)\b/i,
];
const OPTION_LINE_RE = /^\s*(?:\(?[a-dA-D][).]|[1-9][0-9]?[).])\s/;

/**
 * Does this user message look like handing homework to the AI? (>=1 strong or >=2 weak signal.)
 * The "School & Homework chat category" weak signal is not used here (stats has no categories).
 */
export function detectCheating(raw) {
  const text = raw.length > 4000 ? raw.slice(0, 4000) : raw;
  for (const re of CHEAT_STRONG) if (re.test(text)) return true;
  if (text.includes('\n')) {
    let opts = 0;
    for (const l of text.split('\n')) if (OPTION_LINE_RE.test(l) && ++opts >= 2) return true;
  }
  let weak = 0;
  for (const re of CHEAT_WEAK) if (re.test(text) && ++weak >= 2) return true;
  return false;
}

// ---------- year filtering ----------

const messageTs = (conv, msg) => msg.ts ?? conv.createdAt ?? 0;
const yearOf = (ms) => new Date(ms).getFullYear();

/** Conversations restricted to messages in `year` (message ts, falling back to createdAt). */
export function filterYear(conversations, year) {
  const out = [];
  for (const conv of conversations) {
    const messages = conv.messages.filter((m) => yearOf(messageTs(conv, m)) === year);
    if (!messages.length) continue;
    out.push(messages.length === conv.messages.length ? conv : { ...conv, messages });
  }
  return out;
}

/** The calendar year with the most user messages (current year if no data). */
export function pickYear(conversations) {
  const counts = new Map();
  for (const conv of conversations) {
    for (const m of conv.messages) {
      if (m.role !== 'user') continue;
      const y = yearOf(messageTs(conv, m));
      counts.set(y, (counts.get(y) || 0) + 1);
    }
  }
  let best = new Date().getFullYear();
  let bestN = 0;
  for (const [y, n] of counts) if (n > bestN) { best = y; bestN = n; }
  return best;
}

// ---------- helpers ----------

const pad = (n) => String(n).padStart(2, '0');
export const dateKey = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Day number for a YYYY-MM-DD key (DST-proof). */
const dayIndex = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
};

const argmax = (arr) => arr.reduce((best, v, i) => (v > arr[best] ? i : best), 0);
const round = (n, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits;

function topCounts(map, limit, minCount = 1) {
  return [...map.entries()]
    .filter(([, n]) => n >= minCount)
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
    .slice(0, limit);
}

function longestStreak(dayKeys) {
  const days = [...new Set(dayKeys)].sort();
  let best = { days: 0, start: '', end: '' };
  let runStart = 0;
  for (let i = 0; i < days.length; i++) {
    if (i > 0 && dayIndex(days[i]) - dayIndex(days[i - 1]) !== 1) runStart = i;
    const len = i - runStart + 1;
    if (len > best.days) best = { days: len, start: days[runStart], end: days[i] };
  }
  return best;
}

/** First two words of a prompt, lowercased, punctuation stripped; null if shorter. */
function opener(text) {
  const words = text.toLowerCase().replace(/[^\p{L}\p{N}'\s]/gu, ' ').split(/\s+/).filter(Boolean);
  return words.length >= 2 ? `${words[0]} ${words[1]}` : null;
}

// ---------- main ----------

const CAP_RUDE = 5000;
const CAP_TEXTING = 300;
const THANKS_AFTER_RE = /\bthank(?:s| you|you)?\b|\bthx\b|\bty\b/i;
const APOLOGY_RE = /\b(?:sorry|my bad|apologi[sz]e|apologies)\b/i;

function evenSample(list, n) {
  if (list.length <= n) return list;
  return Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]);
}

export function computeStats(conversations, { year } = {}) {
  const y = year ?? pickYear(conversations);
  const convs = filterYear(conversations, y);

  const stats = {
    year: y,
    sources: { chatgpt: 0, claude: 0, gemini: 0, aistudio: 0 },
    totals: {
      conversations: convs.length, userMessages: 0, assistantMessages: 0, userWords: 0,
      assistantWords: 0, activeDays: 0, codeBlocksReceived: 0, regenerations: 0,
    },
    byMonth: new Array(12).fill(0),
    byHour: new Array(24).fill(0),
    byWeekday: new Array(7).fill(0),
    byWeekdayHour: Array.from({ length: 7 }, () => new Array(24).fill(0)),
    manners: { please: 0, thanks: 0, sorry: 0, perMessage: 0 },
    frustration: { capsMessages: 0, swears: 0, again: 0, stillBroken: 0, wrongs: 0 },
  };

  const dayCounts = new Map();
  const weekdayDays = new Set();
  const weekendDays = new Set();
  const modelCounts = new Map();
  const titleWords = new Map();
  const openers = new Map();
  const promptWordCounts = [];
  const convMonthWords = [];
  const branchSources = new Set();
  const branchCounts = {};
  let branchUserMsgs = 0;
  let lateNight = 0;
  let shortPrompts = 0;
  let questions = 0;
  let politeMessages = 0;
  let apologies = 0;
  let longest = { id: '', title: '', messages: 0, words: 0 };
  let first = null;
  let last = null;

  const rude = [];
  const rudeDay = new Map();
  const rudePhrases = new Map();
  const rudeByMonth = new Array(12).fill(0);
  let thanksAfter = 0;
  const texts = [];
  const textChats = new Set();
  const textPeople = new Map();
  const cheats = [];
  const cheatChats = new Set();
  const cheatByMonth = new Array(12).fill(0);
  const cheatDay = new Map();
  let bestProse = null;
  let bestPaste = null;

  for (const conv of convs) {
    if (stats.sources[conv.source] !== undefined) stats.sources[conv.source]++;
    stats.totals.regenerations += conv.branches || 0;
    if (conv.branches) {
      branchSources.add(conv.source);
      branchCounts[conv.source] = (branchCounts[conv.source] || 0) + conv.branches;
    }
    if (!first || conv.createdAt < first.createdAt) first = conv;
    if (!last || conv.createdAt > last.createdAt) last = conv;

    const cwords = [];
    for (const w of conv.title.toLowerCase().match(/[a-z][a-z']{2,}/g) || []) {
      if (!TITLE_STOPWORDS.has(w)) {
        titleWords.set(w, (titleWords.get(w) || 0) + 1);
        cwords.push(w);
      }
    }

    let convWords = 0;
    let convUserMessages = 0;
    const flags = []; // per user message: { rude, thanks }
    let convMonth = -1;
    for (const m of conv.messages) {
      const words = countWords(m.text);
      convWords += words;
      if (m.role === 'assistant') {
        stats.totals.assistantMessages++;
        stats.totals.assistantWords += words;
        stats.totals.codeBlocksReceived += Math.floor((m.text.match(/```/g) || []).length / 2);
        continue;
      }

      convUserMessages++;
      stats.totals.userMessages++;
      stats.totals.userWords += words;
      promptWordCounts.push(words);
      if (words <= 3) shortPrompts++;
      if (m.text.includes('?')) questions++;

      const ts = messageTs(conv, m);
      const d = new Date(ts);
      const month = d.getMonth();
      const wd = d.getDay();
      const hr = d.getHours();
      if (convMonth < 0) convMonth = month;
      stats.byMonth[month]++;
      stats.byHour[hr]++;
      stats.byWeekday[wd]++;
      stats.byWeekdayHour[wd][hr]++;
      if (hr < 5) lateNight++;
      const key = dateKey(ts);
      dayCounts.set(key, (dayCounts.get(key) || 0) + 1);
      (wd === 0 || wd === 6 ? weekendDays : weekdayDays).add(key);

      const pleases = PLEASE_RE.test(m.text);
      const thanks = THANKS_RE.test(m.text);
      const sorry = SORRY_RE.test(m.text);
      if (pleases) stats.manners.please++;
      if (thanks) stats.manners.thanks++;
      if (sorry) stats.manners.sorry++;
      if (pleases || thanks || sorry) politeMessages++;
      if (APOLOGY_RE.test(m.text)) apologies++;

      if (isCapsMessage(m.text)) stats.frustration.capsMessages++;
      stats.frustration.swears += (m.text.match(SWEAR_RE) || []).length;
      if (AGAIN_RE.test(m.text)) stats.frustration.again++;
      if (STILL_BROKEN_RE.test(m.text)) stats.frustration.stillBroken++;
      if (WRONG_RE.test(m.text)) stats.frustration.wrongs++;

      const op = opener(m.text);
      if (op) openers.set(op, (openers.get(op) || 0) + 1);

      // rudeness
      const r = detectRude(m.text);
      if (r) {
        rude.push({ text: cutWords(m.text, 140), ts, convId: conv.id, severity: r.severity });
        rudeDay.set(key, (rudeDay.get(key) || 0) + 1);
        rudeByMonth[month]++;
        rudePhrases.set(r.phrase, (rudePhrases.get(r.phrase) || 0) + 1);
      }
      flags.push({ rude: !!r, thanks: THANKS_AFTER_RE.test(m.text) && words <= 12 });

      // texting
      const t = detectTexting(m.text);
      if (t) {
        texts.push({ text: cutWords(m.text, 160), ts, convId: conv.id, person: t.person });
        textChats.add(conv.id);
        textPeople.set(t.person, (textPeople.get(t.person) || 0) + 1);
      }

      // suspected cheating
      if (detectCheating(m.text)) {
        cheats.push({ text: cutWords(m.text, 140), ts, convId: conv.id });
        cheatChats.add(conv.id);
        cheatByMonth[month]++;
        cheatDay.set(key, (cheatDay.get(key) || 0) + 1);
      }

      // longest prose prompt vs longest paste (classify lazily: only candidates that could win)
      if (words >= 40 && (!bestProse || words > bestProse.words || !bestPaste || words > bestPaste.words)) {
        const prose = isProse(m.text);
        const cur = prose ? bestProse : bestPaste;
        if (!cur || words > cur.words) {
          const rec = { convId: conv.id, title: conv.title, date: dateKey(ts), words, text: m.text, prose };
          if (prose) bestProse = rec; else bestPaste = rec;
        }
      }
    }

    for (let i = 0; i < flags.length; i++) {
      if (!flags[i].rude) continue;
      for (let j = i + 1; j <= i + 3 && j < flags.length; j++) {
        if (flags[j].thanks) { thanksAfter++; break; }
      }
    }
    if (branchSources.has(conv.source)) branchUserMsgs += convUserMessages;

    if (convUserMessages && conv.model) {
      modelCounts.set(conv.model, (modelCounts.get(conv.model) || 0) + convUserMessages);
    }
    if (convMonth >= 0) convMonthWords.push([convMonth, cwords]);
    if (conv.messages.length > longest.messages) {
      longest = { id: conv.id, title: conv.title, messages: conv.messages.length, words: convWords };
    }
  }

  const { userMessages, userWords, assistantWords } = stats.totals;
  stats.totals.activeDays = dayCounts.size;
  stats.ratio = userWords ? round(assistantWords / userWords) : 0;
  stats.peakHour = argmax(stats.byHour);
  stats.peakWeekday = argmax(stats.byWeekday);
  stats.peakMonth = argmax(stats.byMonth);
  stats.lateNight = { messages: lateNight, share: userMessages ? round(lateNight / userMessages, 3) : 0 };

  const busiest = topCounts(dayCounts, 1)[0];
  stats.busiestDay = busiest ? { date: busiest[0], messages: busiest[1] } : { date: '', messages: 0 };
  stats.longestStreak = longestStreak([...dayCounts.keys()]);
  stats.longestConversation = longest;

  const sortedWords = [...promptWordCounts].sort((a, b) => a - b);
  const mid = sortedWords.length >> 1;
  stats.avgPromptWords = userMessages ? round(userWords / userMessages, 1) : 0;
  stats.medianPromptWords = sortedWords.length
    ? (sortedWords.length % 2 ? sortedWords[mid] : (sortedWords[mid - 1] + sortedWords[mid]) / 2)
    : 0;
  stats.shortestPromptsShare = userMessages ? round(shortPrompts / userMessages, 3) : 0;
  stats.manners.perMessage = userMessages ? round(politeMessages / userMessages, 3) : 0;
  stats.questionShare = userMessages ? round(questions / userMessages, 3) : 0;

  stats.topModels = topCounts(modelCounts, 5).map(([model, messages]) => ({ model, messages }));
  stats.topTitleWords = topCounts(titleWords, 15).map(([word, count]) => ({ word, count }));
  stats.firstChat = first ? { title: first.title, date: dateKey(first.createdAt) } : { title: '', date: '' };
  stats.lastChat = last ? { title: last.title, date: dateKey(last.createdAt) } : { title: '', date: '' };
  stats.openers = topCounts(openers, 5, 3).map(([phrase, count]) => ({ phrase, count }));
  stats.wordsEquivalent = { novels: round(userWords / 90000) };

  // ----- v2 -----
  const weekendMsgs = stats.byWeekday[0] + stats.byWeekday[6];
  stats.weekend = {
    share: userMessages ? round(weekendMsgs / userMessages, 3) : 0,
    weekdayAvgPerDay: weekdayDays.size ? round((userMessages - weekendMsgs) / weekdayDays.size, 1) : 0,
    weekendAvgPerDay: weekendDays.size ? round(weekendMsgs / weekendDays.size, 1) : 0,
  };

  // Month trend over the active span (first..last month with messages) so a part-year doesn't read as "low".
  const activeIdx = stats.byMonth.map((n, i) => (n > 0 ? i : -1)).filter((i) => i >= 0);
  const spanFrom = activeIdx.length ? activeIdx[0] : 0;
  const spanTo = activeIdx.length ? activeIdx[activeIdx.length - 1] : 0;
  let lowMonth = spanFrom;
  for (let i = spanFrom; i <= spanTo; i++) if (stats.byMonth[i] < stats.byMonth[lowMonth]) lowMonth = i;
  const h1 = stats.byMonth.slice(0, 6).reduce((a, b) => a + b, 0);
  const h2 = stats.byMonth.slice(6).reduce((a, b) => a + b, 0);
  const activeSorted = activeIdx.map((i) => stats.byMonth[i]).sort((a, b) => a - b);
  const medianActive = activeSorted.length
    ? (activeSorted.length % 2 ? activeSorted[activeSorted.length >> 1]
      : (activeSorted[(activeSorted.length >> 1) - 1] + activeSorted[activeSorted.length >> 1]) / 2) : 0;
  stats.monthTrend = {
    peakMonth: stats.peakMonth,
    lowMonth,
    peakCount: stats.byMonth[stats.peakMonth],
    lowCount: stats.byMonth[lowMonth],
    h2vsh1: h1 ? round(h2 / h1) : (h2 ? 4 : 1),
    spike: activeSorted.length >= 3 && stats.byMonth[stats.peakMonth] >= 2 * medianActive,
  };

  stats.longestPrompt = bestProse
    ? { convId: bestProse.convId, title: bestProse.title, date: bestProse.date, words: bestProse.words, text: bestProse.text.slice(0, 900), prose: true }
    : null;
  stats.longestPaste = bestPaste
    ? { convId: bestPaste.convId, title: bestPaste.title, date: bestPaste.date, words: bestPaste.words, kind: pasteKind(bestPaste.text) }
    : null;

  rude.sort((a, b) => a.ts - b.ts);
  const worstRude = topCounts(rudeDay, 1)[0];
  stats.rudeness = {
    count: rude.length,
    perThousand: userMessages ? round((rude.length / userMessages) * 1000, 1) : 0,
    instances: rude.slice(0, CAP_RUDE).map((r, i) => ({ id: `r${i + 1}`, ...r })),
    byMonth: rudeByMonth,
    worstDay: worstRude ? { date: worstRude[0], count: worstRude[1] } : null,
    topPhrases: topCounts(rudePhrases, 5, 2).map(([phrase, count]) => ({ phrase, count })),
    thanksAfter,
  };

  texts.sort((a, b) => a.ts - b.ts);
  stats.texting = {
    count: texts.length,
    chats: textChats.size,
    people: topCounts(textPeople, 20).map(([label, count]) => ({ label, count }))
      .sort((a, b) => (a.label === 'someone') - (b.label === 'someone')), // unlabeled last
    instances: texts.slice(0, CAP_TEXTING).map((t, i) => ({ id: `t${i + 1}`, ...t })),
  };
  stats.apologies = apologies;

  cheats.sort((a, b) => a.ts - b.ts);
  const peakCheat = topCounts(cheatDay, 1)[0];
  stats.cheating = {
    count: cheats.length,
    chats: cheatChats.size,
    byMonth: cheatByMonth,
    peak: peakCheat ? { date: peakCheat[0], count: peakCheat[1] } : null,
    examples: evenSample(cheats, 30).map((c, i) => ({ id: `c${i + 1}`, ...c })),
  };

  // regen: only ChatGPT (always) and Claude (when parent ids are present) record branches.
  const regenSources = [...branchSources];
  if (!regenSources.length && stats.sources.chatgpt > 0) regenSources.push('chatgpt');
  stats.regen = {
    count: stats.totals.regenerations,
    rate: branchUserMsgs ? round(stats.totals.regenerations / branchUserMsgs, 3) : 0,
    available: regenSources.length > 0,
    sources: regenSources,
  };
  if (!branchUserMsgs && stats.sources.chatgpt > 0) {
    // chatgpt convs without any branches: rate stays 0
    stats.regen.rate = 0;
  }

  // First-seen title word per month ("learned" fallback for the growth timeline).
  const seen = new Set();
  stats.monthFirstWords = [];
  for (let mo = 0; mo < 12; mo++) {
    const counts = new Map();
    for (const [cm, ws] of convMonthWords) if (cm === mo) for (const w of ws) counts.set(w, (counts.get(w) || 0) + 1);
    const fresh = [...counts.entries()].filter(([w]) => !seen.has(w));
    for (const w of counts.keys()) seen.add(w);
    const best = fresh.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    if (best) stats.monthFirstWords.push({ month: `${y}-${pad(mo + 1)}`, word: best[0], count: best[1] });
  }
  return stats;
}
