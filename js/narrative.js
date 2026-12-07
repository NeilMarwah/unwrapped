// Deterministic narrative templates (free mode + fallbacks) and Narrative validation.
// Pure functions over Stats; no network.
import { pickArchetype } from './personality.js';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const n0 = (v) => (Number.isFinite(v) ? v : 0);
export const fmt = (v) => Math.round(n0(v)).toLocaleString('en-US');
const pct = (v) => `${Math.round(n0(v) * 100)} percent`;
const hourLabel = (h) => (h === 0 ? '12am' : h < 12 ? `${h}am` : h === 12 ? '12pm' : `${h - 12}pm`);
const plural = (n, one, many = `${one}s`) => (n === 1 ? one : many);
const frustrationTotal = (f = {}) => n0(f.capsMessages) + n0(f.swears) + n0(f.again) + n0(f.stillBroken) + n0(f.wrongs);

/** The twelve-month quarters used for era names. */
const QUARTERS = [[0, 2], [3, 5], [6, 8], [9, 11]];

function quarterEras(s) {
  const by = s.byMonth || new Array(12).fill(0);
  const sums = QUARTERS.map(([a, b]) => by.slice(a, b + 1).reduce((x, y) => x + n0(y), 0));
  const total = sums.reduce((x, y) => x + y, 0) || 1;
  const max = Math.max(...sums);
  const min = Math.min(...sums);
  const active = QUARTERS.map((q, i) => ({ q, i, sum: sums[i] })).filter((e) => e.sum > 0);
  const list = active.length >= 3 ? active : QUARTERS.map((q, i) => ({ q, i, sum: sums[i] }));
  const name = (e, idx) => {
    if (e.sum === max) return 'The Peak';
    if (e.sum === min) return 'The Quiet Stretch';
    return idx === 0 ? 'The Warm-Up' : idx === list.length - 1 ? 'The Home Stretch' : 'The Middle Act';
  };
  return list.map((e, idx) => ({
    months: `${MONTHS[e.q[0]]} to ${MONTHS[e.q[1]]}`,
    name: name(e, idx),
    line: `${pct(e.sum / total)} of your year landed here: ${fmt(e.sum)} messages.`,
  }));
}

/** Phrases that mark generic AI-sounding copy. */
export const BANNED_PHRASES = [
  'journey', 'tapestry', 'delve', 'testament', 'navigating', "in today's", "it's clear that",
  "you're not alone", 'embark', 'a true', "whether it's", 'game-changer', 'unleash', 'dive into', 'realm',
];
const hasBanned = (s) => { const l = s.toLowerCase().replace(/\u2019/g, "'"); return BANNED_PHRASES.some((p) => l.includes(p)); };

const TEXT_KEYS = new Set(['tagline', 'line', 'roast', 'short', 'long', 'setup', 'kicker']);
const tokens = (s) => new Set(s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2));
function jaccard(a, b) {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter || 1);
}

/** All free-text slots of a narrative as [container, key, path] triples. */
function textSlots(node, path = [], out = []) {
  if (Array.isArray(node)) node.forEach((v, i) => textSlots(v, [...path, i], out));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (typeof v === 'string' && (TEXT_KEYS.has(k) || path[path.length - 1] === 'lines')) out.push([node, k, [...path, k]]);
      else textSlots(v, [...path, k], out);
    }
  }
  return out;
}
const getPath = (root, path) => path.reduce((o, k) => (o == null ? o : o[k]), root);
const SLOT_FALLBACK = { setup: 'You said this.', roast: 'No notes.' };

/**
 * Replace lines that sound generic (banned phrase) or repeat an earlier line
 * (Jaccard >= 0.6) with the deterministic template for the same slot.
 */
export function scrubNarrative(narr, fallback) {
  const seen = [];
  for (const [node, key, path] of textSlots(narr)) {
    const fb = getPath(fallback, path) ?? SLOT_FALLBACK[key];
    const tok = tokens(node[key]);
    const dup = key !== 'kicker' && path[0] !== 'overview' && seen.some((s) => jaccard(s, tok) >= 0.6);
    if ((hasBanned(node[key]) || dup) && typeof fb === 'string') {
      node[key] = fb;
      seen.push(tokens(fb));
    } else {
      seen.push(tok);
    }
  }
  return narr;
}

/** Quote picks spread across months and tags. cands: QuoteCandidate[] sorted any way. */
export function pickQuotes(cands, n = 6) {
  const rank = (q) => n0(q.score) + ((q.tags || []).includes('cringe') ? 1000 : 0);
  const sorted = [...cands].sort((a, b) => rank(b) - rank(a));
  const usedMonths = new Set();
  const usedTags = new Set();
  const out = [];
  for (const pass of [0, 1]) {
    for (const q of sorted) {
      if (out.length >= n) break;
      if (out.includes(q)) continue;
      const m = q.ts ? new Date(q.ts).getMonth() : -1;
      const t = (q.tags || [])[0];
      if (pass === 0 && (usedMonths.has(m) || (t && usedTags.has(t)))) continue;
      usedMonths.add(m);
      if (t) usedTags.add(t);
      out.push(q);
    }
  }
  return out;
}

const SETUPS = {
  cringe: 'You typed this. Then you pressed send.',
  caps: 'The caps lock came out.',
  swear: 'Things got colorful.',
  again: 'Round two, same problem.',
  still: 'The fix did not fix it.',
  wrong: 'You corrected the machine.',
  please: 'Manners, even here.',
};
const GENERIC_SETUPS = ['You said this out loud, in writing.', 'A direct quote, no notes.', 'Exhibit A.', 'Pure unfiltered you.', 'A moment of clarity.', 'You meant every word.'];
const ROASTS = ['Chef kiss, honestly.', 'The robot read that twice.', 'Bold. Clear. Slightly unhinged.', 'We stand by it.', 'No notes.', 'History will judge.'];

export function genericQuotePicks(cands, n = 6, have = []) {
  const taken = new Set(have.map((h) => h.id));
  return pickQuotes(cands.filter((c) => !taken.has(c.id)), n).map((q, i) => {
    const tag = (q.tags || []).find((t) => SETUPS[t]);
    return { id: q.id, setup: tag ? SETUPS[tag] : GENERIC_SETUPS[i % GENERIC_SETUPS.length], roast: ROASTS[i % ROASTS.length] };
  });
}

function topicLines(topics, stats) {
  const lines = ['You outsource things to this that you could answer yourself.', 'A repeat visitor in your history.', 'You keep coming back to this.', 'Quietly a pattern.', 'Still on the list.'];
  const base = topics.length
    ? topics.slice(0, 5).map((t) => ({ label: t.label, count: t.count, months: t.months, share: t.share }))
    : (stats.topTitleWords || []).slice(0, 5).map((w) => ({ label: w.word, count: w.count }));
  return base.map((t, i) => {
    const span = t.months > 1 ? ` across ${t.months} months` : '';
    const sh = t.share >= 0.02 ? ` That is ${Math.round(t.share * 100)} percent of everything you sent.` : '';
    return { label: t.label, line: `${fmt(t.count)} ${plural(t.count, 'chat')}${span}.${sh} ${lines[i % lines.length]}` };
  });
}

/** Every insight id in the §5.5 catalog (plus legacy line keys) gets a template. */
export const TEMPLATE_IDS = [
  'intro', 'volume', 'sources', 'wordsWritten', 'nightOwl', 'peakTime', 'weekday', 'weekend', 'months', 'trend',
  'heatmap', 'streak', 'busiestDay', 'topTopics', 'categories', 'longestConvo', 'longPrompt', 'longestPaste',
  'rudeWall', 'thanksAfter', 'texting', 'manners', 'apologies', 'frustration', 'shortPrompts', 'openers', 'ratio',
  'regenerations', 'codeBlocks', 'cheating', 'firstChat', 'overview', 'eras', 'archetype', 'growth', 'prediction',
  'summary', 'promptLength', 'topModel', 'multiModel',
];

const ARCH_ROASTS = {
  debugger: 'The code does not fear your schedule. The bugs just wait for 3AM.',
  owl: 'Deep thoughts at 2AM are just tired thoughts with better branding.',
  ghostwriter: 'Your thumbs work. The robot is doing your flirting and getting the credit.',
  launderer: 'Homework goes in, a suspiciously confident essay comes out.',
  climber: 'Your LinkedIn voice was mostly written by a robot, and it shows.',
  goblin: 'Four words, no punctuation, maximum expectation. Still gets answers.',
  novelist: 'You write essays at a chatbot. Publish something, anything.',
  hostage: 'You say please to a machine that cannot be held hostage by manners.',
  menace: 'The robot has a file on you. It is thick.',
  slotmachine: 'Pull the lever again. Surely this answer will pay out.',
  generalist: 'Interested in everything, finished with nothing. Respect.',
  oversharer: 'The robot knows more about you than your group chat. That is a choice.',
  founder: 'Seventeen business ideas, zero incorporated. The robot is your cofounder and your only employee.',
  gymbro: 'Treating your body like a research project, with the bro science to match.',
  weekender: 'Your weekends have a standing meeting with a chatbot.',
  hopper: 'Loyal to no model. Every app thinks it is the only one.',
  casual: 'Barely a footprint. The robot is hardly worried.',
};

const sp = (n) => Math.max(0, Math.round(n0(n)));
const first = (arr) => (Array.isArray(arr) ? arr[0] : undefined);
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const nameOf = (src) => ({ chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', aistudio: 'AI Studio' }[src] || src);
const L = (kicker, line) => ({ kicker, line });

/** Provider facts used by templates: never implies "1 of 4". */
function providers(s) {
  const present = Object.entries(s.sources || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  return { present, count: present.length };
}

/** Per-insight templates: {kicker, line}. Each cites data, mean but light. */
export function templateLines(s, { topics = [], categories = [], months = [], archetype = null } = {}) {
  const t = s.totals || {};
  const f = s.frustration || {};
  const m = s.manners || {};
  const rude = s.rudeness || {};
  const txt = s.texting || {};
  const novels = n0(s.wordsEquivalent?.novels);
  const novelText = novels >= 1 ? `${novels.toFixed(1)} novels` : `${pct(novels)} of a novel`;
  const top = s.topModels?.[0];
  const streak = s.longestStreak || {};
  const night = n0(s.lateNight?.share);
  const ratio = n0(s.ratio);
  const regen = s.regen || { count: n0(t.regenerations), available: n0(t.regenerations) > 0, sources: [] };
  const prov = providers(s);
  const byWd = s.byWeekday || [];
  const wdMax = Math.max(0, ...byWd.map(n0));
  const wdPeak = byWd.length ? byWd.findIndex((v) => n0(v) === wdMax) : s.peakWeekday;
  const bm = s.byMonth || [];
  const hasMonths = bm.length === 12;
  const mt = s.monthTrend || {};
  const peakM = hasMonths ? bm.indexOf(Math.max(...bm)) : s.peakMonth;
  const activeBm = bm.filter((v) => n0(v) > 0);
  const lowM = hasMonths && activeBm.length ? bm.indexOf(Math.min(...activeBm)) : -1;
  const opener = first(s.openers);
  const person = first(txt.people);
  const phrase = first(rude.topPhrases);
  const ch = s.cheating || {};
  const lp = s.longestPrompt;
  const lpaste = s.longestPaste;
  const catA = categories[0];
  const catB = categories[1];
  const topic = topics[0];
  const regenWhere = regen.sources?.length ? ` in ${regen.sources.map(nameOf).join(' and ')}` : '';
  const hotCell = (() => {
    let best = { v: 0, d: 0, h: 0 };
    (s.byWeekdayHour || []).forEach((row, d) => (row || []).forEach((v, h) => { if (n0(v) > best.v) best = { v: n0(v), d, h }; }));
    return best;
  })();
  const learned = months.filter((x) => x.learned);

  const out = {
    intro: L('Brace yourself', `${fmt(t.userMessages)} messages to a machine in ${s.year}. We read them. All of them. Sit down.`),
    volume: L('The count', `${fmt(t.conversations)} conversations across ${fmt(t.activeDays)} days. That is not a tool, that is a coworker you never onboarded.`),
    sources: prov.count > 1
      ? L('Your AI harem', `${prov.count} different AIs. ${top ? `${top.model} got ${fmt(top.messages)} messages and the rest got a polite lie.` : 'Commitment is not your thing.'}`)
      : L('Ride or die', `${prov.present[0] ? `Monogamous with ${nameOf(prov.present[0][0])}` : 'One assistant'}, ${fmt(prov.present[0]?.[1] ?? t.conversations)} chats. Never opened another tab. Loyalty or inertia, you decide.`),
    wordsWritten: L('Word count', `You typed ${fmt(t.userWords)} words. That is ${novelText}, minus the plot and the editor.`),
    nightOwl: night >= 0.06
      ? L('After midnight', `${fmt(s.lateNight?.messages)} messages between midnight and 5am. "pls just give me the code" hits different at 3AM.`)
      : L('Early to bed', `Only ${pct(night)} came after midnight. Healthy. Suspicious, but healthy.`),
    peakTime: L('Peak hours', `${hourLabel(n0(s.peakHour))} is when you cave. The robot knows your schedule better than your calendar does.`),
    weekday: L('Day of the week', `${WEEKDAYS[wdPeak] ?? 'One day'} is your worst: ${fmt(wdMax)} messages. The other six days are warm-ups.`),
    weekend: L('Weekend plans', n0(s.weekend?.weekendAvgPerDay) > n0(s.weekend?.weekdayAvgPerDay)
      ? `Weekends beat weekdays: ${n0(s.weekend?.weekendAvgPerDay).toFixed(1)} messages a day against ${n0(s.weekend?.weekdayAvgPerDay).toFixed(1)}. Saturday has a standing meeting with a chatbot.`
      : `${pct(s.weekend?.share)} of your messages came on weekends. Even your days off have a chatbot on the invite.`),
    months: L('Month by month', `${MONTHS[peakM] ?? 'One month'} hit ${fmt(Math.max(0, ...bm))} messages${lowM >= 0 ? `; ${MONTHS[lowM]} managed ${fmt(bm[lowM])}` : ''}. Something happened, and the robot was the only witness.`),
    trend: L(n0(mt.h2vsh1) >= 1 ? 'It got worse' : 'You cooled off', n0(mt.h2vsh1) >= 1
      ? `The second half of the year ran ${n0(mt.h2vsh1).toFixed(1)}x the first. The honeymoon never ended. It escalated.`
      : `The second half ran at ${pct(mt.h2vsh1)} of the first. Touching grass, or cheating with another app.`),
    heatmap: L('Your hottest slot', `${WEEKDAYS[hotCell.d]} at ${hourLabel(hotCell.h)}: ${fmt(hotCell.v)} messages. A standing appointment, no invite needed.`),
    streak: n0(streak.days) > 1
      ? L('No days off', `${fmt(streak.days)} days in a row, ${streak.start} to ${streak.end}. Dedication, or one very specific problem.`)
      : L('Commitment issues', 'Your longest streak was a single day. Commitment issues, but make it a lifestyle.'),
    busiestDay: L('One big day', s.busiestDay?.date
      ? `${s.busiestDay.date}: ${fmt(s.busiestDay.messages)} messages in one day. We hope it was worth it.`
      : 'One day stood out. Nobody is naming names.'),
    topTopics: L('Your actual hobbies', topic
      ? `"${topic.label}": ${fmt(topic.count)} chats across ${fmt(topic.months)} months${topic.share ? `, ${Math.round(topic.share * 100)} percent of everything you sent` : ''}. At this point it is a roommate.`
      : 'You keep coming back to the same few things. It is a pattern.'),
    categories: L('What it was for', catA
      ? `${pct(catA.share)} of your chats were ${catA.name}${catB ? `, then ${catB.name} at ${pct(catB.share)}` : ''}. Range, kind of.`
      : 'Your chats ran everywhere. Range, kind of.'),
    longestConvo: L('The marathon', s.longestConversation?.title
      ? `"${s.longestConversation.title}" ran ${fmt(s.longestConversation.messages)} messages. Some relationships get less airtime.`
      : 'Your longest chat was a marathon. Hydrate.'),
    longPrompt: L('One very long message', lp
      ? `${fmt(lp.words)} words in a single prompt. That is not a question, that is a short story with a deadline.`
      : 'You wrote one prompt that needed its own table of contents.'),
    longestPaste: L('The big paste', lpaste
      ? `${fmt(lpaste.words)} words of pasted ${lpaste.kind || 'text'}. No question, no context, just vibes and a clipboard.`
      : 'You pasted something enormous and let the robot sort it out.'),
    rudeWall: L('We need to talk', n0(rude.count) > 0
      ? `${fmt(rude.count)} times you were rude to a computer${phrase ? `, "${phrase.phrase}" alone ${fmt(phrase.count)} times` : ''}.${n0(rude.thanksAfter) >= 5 ? ` Then you said thanks right after ${fmt(rude.thanksAfter)} times` : ''}${n0(rude.thanksAfter) >= 5 && n0(s.apologies) >= 10 ? ` and apologized ${fmt(s.apologies)} times.` : n0(rude.thanksAfter) >= 5 ? '.' : n0(s.apologies) >= 10 ? ` You also apologized ${fmt(s.apologies)} times.` : ' It does not have a lawyer. Yet.'}`
      : 'Almost no rudeness on record. Suspiciously saintly.'),
    thanksAfter: L('Pick a lane', n0(rude.thanksAfter) > 0
      ? `You were rude, then said thanks right after ${fmt(rude.thanksAfter)} times. Villain arc, apology tour, repeat.`
      : 'Rude, then silent. Not even a thank-you. Cold.'),
    texting: L('Ghostwritten feelings', n0(txt.chats) > 0
      ? `${fmt(txt.chats)} chats asking a robot what to text${person ? `, mostly your ${person.label}` : ''}. Your thumbs work. We checked.`
      : 'You wrote your own texts. Brave.'),
    manners: L('Manners check', n0(m.please) + n0(m.thanks) > 0
      ? `You said please ${fmt(m.please)} ${plural(m.please, 'time')} and thanks ${fmt(m.thanks)}. The robot has noticed, and it is keeping notes.`
      : 'Zero pleases, zero thank-yous. Efficient. Cold, but efficient.'),
    apologies: L('Sorry, robot', `You apologized to a language model ${fmt(s.apologies)} times. It does not have feelings. You, apparently, do.`),
    frustration: L('Keyboard casualties', frustrationTotal(f) >= 5
      ? `You went all caps ${fmt(f.capsMessages)} times and said "again" ${fmt(f.again)} times. Your keyboard has seen things.`
      : 'Barely any frustration on record. Either you are zen or the bot is good.'),
    shortPrompts: L('Telegram energy', `${pct(s.shortestPromptsShare)} of your prompts were three words or fewer. Why use a sentence when a grunt gets results.`),
    openers: L('Your catchphrase', opener
      ? `You opened ${fmt(opener.count)} prompts with "${opener.phrase}". That is not a greeting, that is a tic.`
      : 'You never open the same way twice. Creative, or lost.'),
    ratio: L('Who talks more', ratio >= 1
      ? `For every word you typed, it wrote ${ratio.toFixed(1)}. One of you does the talking, and it is not you.`
      : 'You out-talked the AI. Rare, and slightly alarming.'),
    regenerations: L('Hit it again', n0(regen.count) > 0
      ? `You hit regenerate or edited ${fmt(regen.count)} times${regenWhere}. The first answer was fine. You wanted a second opinion from the same brain.`
      : 'You never hit regenerate. Confident, or you did not know it existed.'),
    codeBlocks: L('Copy, paste, pray', `${fmt(t.codeBlocksReceived)} code blocks received. Copy, paste, pray: a complete engineering process.`),
    cheating: L('Academic integrity report', `Suspected academic integrity incidents: ${fmt(ch.count)}${ch.chats ? ` across ${fmt(ch.chats)} chats` : ''}. Your professor would like a word.`),
    firstChat: L('How it started', s.firstChat?.title
      ? `Your year began with "${s.firstChat.title}"${s.firstChat.date ? ` on ${s.firstChat.date}` : ''}. Everything after that was a choice.`
      : 'Your year began quietly. It did not stay that way.'),
    overview: L('The short version', `${fmt(t.conversations)} chats, ${fmt(t.userWords)} words, ${fmt(t.activeDays)} active days. You kept showing up.`),
    eras: L('Your eras', 'Your year had phases, and the robot saw every one.'),
    archetype: L('Your type', archetype ? `${archetype.name}. ${archetype.tagline || ''}`.trim() : 'You are a type. The robot has a name for it.'),
    growth: L('But look at you', learned.length
      ? `${learned.length} months where you picked something up, from "${learned[0].learned}" onward. That is not nothing.`
      : `${pct(s.questionShare)} of your messages were questions. Asking is how everything gets learned.`),
    prediction: L('Next year', `In ${n0(s.year) + 1} you will ask the AI what to eat for dinner and then ignore its answer.`),
    summary: L('The receipt', `${fmt(t.userMessages)} messages, ${fmt(t.activeDays)} days, one very patient assistant. Same time next year?`),
    promptLength: L('Prompt length', `Your average prompt is ${n0(s.avgPromptWords).toFixed(0)} words, and ${pct(s.shortestPromptsShare)} are three words or fewer.`),
    topModel: L('Favorite', top
      ? `${top.model} got most of your attention, ${fmt(top.messages)} messages. Loyal. Mostly.`
      : 'No model got your loyalty. Free agent energy.'),
    multiModel: L('Model hopping', (s.topModels || []).length > 1
      ? `You used ${(s.topModels || []).length} different models. Commitment is for people who are not spoiled for choice.`
      : 'One model, start to finish. Loyal to a fault.'),
  };
  return out;
}

/** Archetype template: line from evidence, roast from the fixed table, rarity when known. */
function archetypeTemplate(pick) {
  if (!pick) return { id: 'casual', name: 'The Casual', line: 'Not much on file yet.', roast: ARCH_ROASTS.casual };
  const r = pick.rarity;
  const rare = r && Number.isFinite(r.percent) && r.tier
    ? ` ${cap(String(r.tier))}. ${r.percent}% of people. Not a compliment.`
    : '';
  return {
    id: pick.id, name: pick.name,
    line: (pick.evidence && pick.evidence[0]) || pick.tagline || `You are ${pick.name}.`,
    roast: `${ARCH_ROASTS[pick.id] || 'The data does not lie. We checked.'}${rare}`.trim(),
  };
}

function growthTemplate(s, months) {
  const timeline = months.filter((x) => x.learned).map((x) => ({ month: x.month, learned: x.learned }));
  const line = timeline.length
    ? `You picked something up in ${timeline.length} of your months, starting with "${timeline[0].learned}". Real skills, built one chat at a time.`
    : `${pct(s.questionShare)} of your messages were questions. Asking is how everything gets learned.`;
  return { line, timeline };
}

/** Full Narrative v2 built from stats alone. ctx: { topics, categories, months, archetype, quotes } */
export function templateNarrative(s, { topics = [], categories = [], months = [], archetype = null, quotes = [] } = {}) {
  const t = s.totals || {};
  const opener = s.openers?.[0]?.phrase;
  const streak = s.longestStreak || {};
  const novels = n0(s.wordsEquivalent?.novels);
  const novelText = novels >= 1 ? `${novels.toFixed(1)} novels` : `${pct(novels)} of a novel`;
  const pick = archetype || pickArchetype(s, categories);

  return {
    theme: {
      title: opener ? `The Year of "${opener}"` : `The ${s.year} Chronicles`,
      tagline: `${fmt(t.userMessages)} messages, ${fmt(t.activeDays)} active days, and one very patient assistant.`,
    },
    archetype: archetypeTemplate(pick),
    overview: {
      short: `You started ${fmt(t.conversations)} chats in ${s.year} and wrote ${fmt(t.userWords)} words doing it.`,
      long: `You started ${fmt(t.conversations)} conversations in ${s.year} and sent ${fmt(t.userMessages)} messages. `
        + `That adds up to ${novelText} of your own typing. `
        + `Your most active month was ${MONTHS[s.peakMonth] ?? 'a mystery'}, and your favorite hour was ${hourLabel(n0(s.peakHour))}. `
        + `Your longest streak ran ${fmt(streak.days)} ${plural(n0(streak.days), 'day')}. `
        + 'Whatever you were building, you kept showing up.',
    },
    topTopics: topicLines(topics, s),
    lines: templateLines(s, { topics, categories, months, archetype: pick }),
    vetoes: [],
    wildcards: [],
    eras: quarterEras(s),
    quotes: genericQuotePicks(quotes, 6),
    growth: growthTemplate(s, months),
    prediction: { line: `In ${n0(s.year) + 1} you will ask the AI what to eat for dinner and then ignore its answer.` },
    outro: { line: 'Same time next year? The assistant will be here, probably.' },
  };
}

// ------------------------------------------------------------ validation

const text = (v, fb) => (typeof v === 'string' && v.trim() ? v.trim() : fb);
const objOf = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

function mergeList(raw, fallback, shape, min, max) {
  const ok = (Array.isArray(raw) ? raw : [])
    .map((x) => objOf(x))
    .filter((x) => shape.every((k) => typeof x[k] === 'string' && x[k].trim()))
    .slice(0, max)
    .map((x) => Object.fromEntries(shape.map((k) => [k, x[k].trim()])));
  return ok.length >= min ? ok : fallback.slice(0, max);
}

const wc = (s) => String(s).trim().split(/\s+/).filter(Boolean).length;

/** Numbers in `s` as comma-free strings. */
const numsIn = (s) => (String(s).replace(/(\d),(\d)/g, '$1$2').match(/\d+(?:\.\d+)?/g) || []);

/** True if every number of `str` occurs in the grounding text (no invented numbers). */
function grounded(str, groundText) {
  if (!groundText) return true;
  const g = new Set(numsIn(groundText));
  return numsIn(str).every((n) => g.has(n) || n === '0' || n === '1');
}

/**
 * Coerce an LLM narrative (Narrative v2) into the contract. Missing fields come from `fallback`;
 * quote picks must exist in `validIds`. cands: scored QuoteCandidates for filler.
 * opts: { lineIds: Set of candidate insight ids the LLM saw, archetype: pickArchetype result,
 *         months, topics, groundText }.
 */
export function normalizeNarrative(raw, fallback, validIds, cands = [], opts = {}) {
  const r = objOf(raw);
  const { lineIds = new Set(), archetype = null, months = [], topics = [], groundText = '' } = opts;
  const pick = (name, keys) => Object.fromEntries(keys.map((k) => [k, text(objOf(r[name])[k], fallback[name][k])]));
  const seen = new Set();
  let quotes = (Array.isArray(r.quotes) ? r.quotes : [])
    .map((q) => objOf(q))
    .filter((q) => validIds.has(q.id) && !seen.has(q.id) && seen.add(q.id))
    .map((q) => ({ id: q.id, setup: text(q.setup, 'You said this.'), roast: text(q.roast, 'No notes.') }));
  if (quotes.length < 3) {
    const extra = genericQuotePicks(cands.filter((c) => validIds.has(c.id)), 6 - quotes.length, quotes);
    quotes = quotes.concat(extra);
  }
  const topTopics = mergeList(r.topTopics, fallback.topTopics, ['label', 'line'], 5, 5);

  // lines: array [{id,kicker,line}] (or a legacy map) -> map keyed by insight id; unknown ids dropped.
  const rawLines = Array.isArray(r.lines)
    ? r.lines
    : Object.entries(objOf(r.lines)).map(([id, v]) => (typeof v === 'string' ? { id, line: v } : { id, ...objOf(v) }));
  const lines = Object.fromEntries(Object.entries(fallback.lines).map(([id, v]) => [id, { ...v }]));
  for (const item of rawLines) {
    const o = objOf(item);
    if (typeof o.id !== 'string' || !lineIds.has(o.id) || !lines[o.id]) continue;
    const line = text(o.line, '');
    if (!line || wc(line) > 32) continue;
    const kicker = text(o.kicker, '');
    lines[o.id] = { kicker: kicker && wc(kicker) <= 9 ? kicker : lines[o.id].kicker, line };
  }

  // vetoes: only ids the LLM was shown
  const vetoes = [...new Set((Array.isArray(r.vetoes) ? r.vetoes : []).filter((x) => typeof x === 'string' && lineIds.has(x)))];

  // wildcards: grounded in a real month or topic, non-empty, real numbers only, max 6
  const monthKeys = new Set(months.map((x) => x.month));
  const topicLabels = topics.map((x) => x.label.toLowerCase());
  const wildcards = (Array.isArray(r.wildcards) ? r.wildcards : [])
    .map((w) => objOf(w))
    .filter((w) => ['kicker', 'big', 'line', 'basis'].every((k) => typeof w[k] === 'string' && w[k].trim()))
    .filter((w) => !hasBanned(`${w.kicker} ${w.big} ${w.line}`) && wc(w.line) <= 32 && wc(w.big) <= 6)
    .filter((w) => {
      const b = w.basis.trim().toLowerCase();
      return monthKeys.has(w.basis.trim()) || topicLabels.some((l) => b.includes(l) || l.includes(b));
    })
    .filter((w) => grounded(`${w.big} ${w.line}`, groundText))
    .slice(0, 6)
    .map((w, i) => ({ id: `w${i + 1}`, kicker: w.kicker.trim(), big: w.big.trim(), line: w.line.trim(), basis: w.basis.trim() }));

  // growth timeline: month keys that exist and carry a learned note; LLM may tighten the wording
  const llmTl = new Map((Array.isArray(objOf(r.growth).timeline) ? r.growth.timeline : [])
    .map((x) => objOf(x)).filter((x) => typeof x.month === 'string' && typeof x.learned === 'string' && x.learned.trim() && wc(x.learned) <= 10)
    .map((x) => [x.month, x.learned.trim()]));
  const timeline = months.filter((x) => x.learned).map((x) => ({ month: x.month, learned: llmTl.get(x.month) || x.learned }));

  // archetype: id + name always from the deterministic pick
  const fa = fallback.archetype;
  const ra = objOf(r.archetype);
  const arch = {
    id: archetype?.id ?? fa.id, name: archetype?.name ?? fa.name,
    line: text(ra.line, fa.line), roast: text(ra.roast, fa.roast),
  };

  return scrubNarrative({
    theme: pick('theme', ['title', 'tagline']),
    archetype: arch,
    overview: pick('overview', ['short', 'long']),
    topTopics,
    lines,
    vetoes,
    wildcards,
    eras: mergeList(r.eras, fallback.eras, ['months', 'name', 'line'], 3, 4),
    quotes,
    growth: { line: text(objOf(r.growth).line, fallback.growth.line), timeline },
    prediction: pick('prediction', ['line']),
    outro: pick('outro', ['line']),
  }, fallback);
}
