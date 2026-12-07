// Fixed, deterministic personality list (ARCHITECTURE §5.4, rarity §5.13). The LLM only writes the roast.
// Each archetype has score(stats, catShare, ctx) in 0..1, built from signals normalized with lin(x, lo, hi):
// 0 at/below lo, 1 at/above hi. Thresholds are documented inline. Highest score wins, ties by list order.

const lin = (x, lo, hi) => Math.max(0, Math.min(1, (x - lo) / (hi - lo)));
const pct = (x) => `${Math.round(x * 100)}%`;
const n = (x) => Math.round(x).toLocaleString('en-US');

/** Common >= 15% . Uncommon 7-15 . Rare 3-7 . Epic 1-3 . Legendary < 1. */
export function rarityTier(percent) {
  if (percent >= 15) return 'Common';
  if (percent >= 7) return 'Uncommon';
  if (percent >= 3) return 'Rare';
  if (percent >= 1) return 'Epic';
  return 'Legendary';
}
const rarity = (percent) => ({ tier: rarityTier(percent), percent });

const SLOT_MIN_COUNT = 200;
const SLOT_MIN_RATE = 0.12;

function providers(stats) {
  const entries = Object.entries(stats.sources || {}).filter(([, c]) => c > 0);
  const total = entries.reduce((a, [, c]) => a + c, 0) || 1;
  return { n: entries.length, maxShare: entries.length ? Math.max(...entries.map(([, c]) => c)) / total : 1 };
}

function entropy(shares) {
  const xs = shares.filter((s) => s > 0);
  if (xs.length < 2) return 0;
  const tot = xs.reduce((a, b) => a + b, 0);
  const h = -xs.reduce((a, s) => a + (s / tot) * Math.log(s / tot), 0);
  return h / Math.log(xs.length); // 0..1 evenness
}

const G = (c, name) => c[name] || 0;

export const ARCHETYPES = [
  {
    id: 'debugger', name: 'The 2AM Debugger', rarity: rarity(9),
    tagline: 'Your code works fine. It is your sleep schedule that has a stack trace.',
    // coding share 15%..50% x late-night share 5%..20% (geometric mean)
    score: (s, c) => 0.9 * Math.sqrt(lin(G(c, 'Coding & Debugging'), 0.15, 0.5) * lin(s.lateNight.share, 0.05, 0.2)),
    evidence: (s, c) => [`${pct(G(c, 'Coding & Debugging'))} of chats were coding`, `${pct(s.lateNight.share)} of messages sent between midnight and 5am (${n(s.lateNight.messages)})`],
  },
  {
    id: 'owl', name: 'The Night Owl Philosopher', rarity: rarity(5),
    tagline: 'Midnight hits and suddenly you have questions about everything.',
    // late-night 12%..30%, boosted by Learning + Feelings share
    score: (s, c) => 0.9 * lin(s.lateNight.share, 0.12, 0.3) * (0.5 + 0.5 * lin(G(c, 'Learning & Curiosity') + G(c, 'Relationships & Feelings'), 0.1, 0.4)),
    evidence: (s, c) => [`${pct(s.lateNight.share)} of messages after midnight`, `${pct(G(c, 'Learning & Curiosity'))} of chats were curiosity questions`],
  },
  {
    id: 'ghostwriter', name: 'The Ghostwritten Romantic', rarity: rarity(1.6),
    tagline: 'You have not written your own text message since the spring.',
    // texting chats 5..40, or Texting & Dating chat share 3%..20%
    score: (s, c) => 0.9 * Math.max(lin(s.texting?.chats || 0, 5, 40), lin(G(c, 'Texting & Dating'), 0.03, 0.2)),
    evidence: (s) => [`${n(s.texting?.chats || 0)} chats were you outsourcing texts`, ...(s.texting?.people?.[0] ? [`most-texted: ${s.texting.people[0].label} (${s.texting.people[0].count})`] : [])],
  },
  {
    id: 'launderer', name: 'The Homework Launderer', rarity: rarity(12),
    tagline: 'Education is a team sport. You are the coach who never plays.',
    // School chat share 20%..60%, or suspected-cheating messages 100..400
    score: (s, c) => 0.9 * Math.max(lin(G(c, 'School & Homework'), 0.2, 0.6), lin(s.cheating?.count || 0, 100, 400)),
    evidence: (s, c) => [`${pct(G(c, 'School & Homework'))} of chats were schoolwork`, ...(s.cheating?.count ? [`${n(s.cheating.count)} suspected homework hand-offs`] : [])],
  },
  {
    id: 'climber', name: 'The LinkedIn Climber', rarity: rarity(10),
    tagline: 'Every message is a quarterly update in disguise.',
    // Work & Career share 20%..55%
    score: (s, c) => 0.9 * lin(G(c, 'Work & Career'), 0.2, 0.55),
    evidence: (s, c) => [`${pct(G(c, 'Work & Career'))} of chats were work and career`],
  },
  {
    id: 'goblin', name: 'The Prompt Goblin', rarity: rarity(6),
    tagline: 'Three words. No context. Somehow you expect a miracle.',
    // short prompts (<=3 words) 15%..45% x volume 300..2000 msgs (geometric mean)
    score: (s) => 0.9 * Math.sqrt(lin(s.shortestPromptsShare, 0.15, 0.45) * lin(s.totals.userMessages, 300, 2000)),
    evidence: (s) => [`${pct(s.shortestPromptsShare)} of prompts were 3 words or fewer`, `median prompt: ${s.medianPromptWords} words across ${n(s.totals.userMessages)} messages`],
  },
  {
    id: 'novelist', name: 'The Unpaid Novelist', rarity: rarity(1.2),
    tagline: 'You do not send prompts. You send chapters.',
    // avg prompt 40..150 words, or longest prose prompt 300..1500 words (x0.9)
    score: (s) => 0.9 * Math.max(lin(s.avgPromptWords, 40, 150), 0.9 * lin(s.longestPrompt?.words || 0, 300, 1500)),
    evidence: (s) => [`average prompt: ${s.avgPromptWords} words`, ...(s.longestPrompt ? [`longest prompt: ${n(s.longestPrompt.words)} words`] : [])],
  },
  {
    id: 'hostage', name: 'The Polite Hostage', rarity: rarity(8),
    tagline: 'You say please to a machine. It knows. It is taking notes.',
    // please/thanks/sorry in 10%..40% of messages, discounted by rudeness 5..40 per 1000
    score: (s) => 0.85 * lin(s.manners.perMessage, 0.1, 0.4) * (1 - lin(s.rudeness?.perThousand || 0, 5, 40)),
    evidence: (s) => [`${pct(s.manners.perMessage)} of messages had please/thanks/sorry`, `${n(s.rudeness?.count || 0)} rude messages`],
  },
  {
    id: 'menace', name: 'The Menace', rarity: rarity(0.7),
    tagline: 'The machines are not taking over. They are filing a report on you.',
    // rude messages per 1000: 15..100
    score: (s) => 0.95 * lin(s.rudeness?.perThousand || 0, 15, 100),
    evidence: (s) => [`${n(s.rudeness?.count || 0)} rude messages (${s.rudeness?.perThousand || 0} per 1,000)`, ...(s.rudeness?.thanksAfter ? [`${n(s.rudeness.thanksAfter)} times you said thanks right after`] : [])],
  },
  {
    id: 'slotmachine', name: 'The Slot Machine Player', rarity: rarity(0.4),
    tagline: 'Pull the lever. Pull the lever. Pull the lever. It is a chatbot, not Vegas.',
    // ONLY eligible if regen.available && count >= 200 && rate >= 0.12; score 0.5 at the gate, 0.95 at rate 0.30
    eligible: (s) => !!s.regen && s.regen.available && s.regen.count >= SLOT_MIN_COUNT && s.regen.rate >= SLOT_MIN_RATE,
    score: (s) => 0.5 + 0.45 * lin(s.regen.rate, SLOT_MIN_RATE, 0.3),
    evidence: (s) => [`${n(s.regen.count)} regenerations/edits`, `${pct(s.regen.rate)} of messages re-rolled`],
  },
  {
    id: 'generalist', name: 'The Curious Generalist', rarity: rarity(14),
    tagline: 'Monday: tax law. Tuesday: sourdough. Wednesday: why is the sky.',
    // evenness (normalized entropy) of the category mix 0.55..0.9; floor 0.25 so it is the catch-all
    score: (s, c, ctx) => Math.max(0.25, 0.8 * lin(ctx.entropy, 0.55, 0.9)),
    evidence: (s, c, ctx) => [`${ctx.catCount} different categories of chat`, `top category only ${pct(ctx.topShare)} of your chats`],
  },
  {
    id: 'oversharer', name: 'The Oversharer', rarity: rarity(2.6),
    tagline: 'Therapists charge for this. You just hit enter.',
    // Relationships & Feelings share 10%..35%
    score: (s, c) => 0.9 * lin(G(c, 'Relationships & Feelings'), 0.1, 0.35),
    evidence: (s, c) => [`${pct(G(c, 'Relationships & Feelings'))} of chats were about feelings and relationships`],
  },
  {
    id: 'founder', name: 'The Side-Quest Founder', rarity: rarity(3.5),
    tagline: 'Seventeen business ideas. Zero incorporated. All named.',
    // Money & Business share 10%..40%
    score: (s, c) => 0.9 * lin(G(c, 'Money & Business'), 0.1, 0.4),
    evidence: (s, c) => [`${pct(G(c, 'Money & Business'))} of chats were money and business`],
  },
  {
    id: 'gymbro', name: 'The Gym Bro Scientist', rarity: rarity(4),
    tagline: 'You asked about protein more than you asked about anything else.',
    // Health & Fitness share 10%..40%
    score: (s, c) => 0.9 * lin(G(c, 'Health & Fitness'), 0.1, 0.4),
    evidence: (s, c) => [`${pct(G(c, 'Health & Fitness'))} of chats were health and fitness`],
  },
  {
    id: 'weekender', name: 'The Weekend Warrior', rarity: rarity(2),
    tagline: 'Monday to Friday you are fine. Saturday you have questions.',
    // weekend share of messages 35%..55% (even spread = 28.6%)
    score: (s) => 0.9 * lin(s.weekend?.share || 0, 0.35, 0.55),
    evidence: (s) => [`${pct(s.weekend?.share || 0)} of messages on weekends`],
  },
  {
    id: 'hopper', name: 'The Model Hopper', rarity: rarity(3),
    tagline: 'Loyalty is a setting you have never enabled.',
    // ONLY eligible when sources mode is multi (>= 2 providers). >=3 providers -> 0.7+; else no provider > 60% -> 0.55
    eligible: (s) => providers(s).n >= 2,
    score: (s) => { const p = providers(s); return p.n >= 3 ? 0.7 + 0.1 * lin(1 - p.maxShare, 0.3, 0.6) : p.maxShare <= 0.6 ? 0.55 : 0.2; },
    evidence: (s) => [`${providers(s).n} different AI providers`, `biggest one only ${pct(providers(s).maxShare)} of chats`],
  },
  {
    id: 'casual', name: 'The Casual', rarity: rarity(17),
    tagline: 'You use AI like a normal person. Suspicious.',
    // fallback: < 300 user messages -> 0.6 (strong signals can still beat it)
    score: (s) => (s.totals.userMessages < 300 ? 0.6 : 0.05),
    evidence: (s) => [`${n(s.totals.userMessages)} messages all year`],
  },
];

/** Pick the archetype for this user. categories: [{name, count, share}] (share of chats). */
export function pickArchetype(stats, categories = []) {
  const catShare = {};
  for (const c of categories) catShare[c.name] = c.share ?? 0;
  const shares = categories.map((c) => c.share ?? 0);
  const ctx = { entropy: entropy(shares), catCount: categories.length, topShare: Math.max(0, ...shares) };

  const ranked = [];
  ARCHETYPES.forEach((a, i) => {
    if (a.eligible && !a.eligible(stats)) return;
    ranked.push({ a, i, score: Math.round(Math.max(0, Math.min(1, a.score(stats, catShare, ctx))) * 1000) / 1000 });
  });
  ranked.sort((x, y) => y.score - x.score || x.i - y.i);
  const best = ranked[0];
  const next = ranked[1] || best;
  return {
    id: best.a.id, name: best.a.name, tagline: best.a.tagline, score: best.score, rarity: best.a.rarity,
    runnerUp: { id: next.a.id, name: next.a.name },
    evidence: best.a.evidence(stats, catShare, ctx).filter(Boolean).slice(0, 4),
  };
}
