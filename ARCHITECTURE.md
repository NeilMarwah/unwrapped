# Unwrapped — your year with AI, wrapped

A Spotify-Wrapped-style recap of a year of ChatGPT / Claude / Gemini / AI Studio chats.
Two cuts: **Quick** (~12 slides, 3–5 min) and **Deep** (~24 slides, ~8 min).

## 1. Getting the data (research result)

| Source | Remote API for chat history? | What we use |
|---|---|---|
| ChatGPT | No public consumer API (Enterprise Compliance API only). Private web backend exists but needs session cookies = scraping/ToS risk. | **Export**: Settings → Data controls → Export → zip with `conversations.json` (newer exports may split into `conversations-000.json`, `-001`…). |
| Claude | No consumer API (Enterprise compliance API only). | **Export**: Settings → Privacy → Export data → zip with `conversations.json` (+ users/projects). |
| Gemini app | No API. Google Data Portability API exists but is EEA-only + needs OAuth app verification. | **Google Takeout** → My Activity → Gemini Apps, format **JSON** → `MyActivity.json`. |
| AI Studio | Chats are saved as extensionless JSON files in Drive folder "Google AI Studio". Drive API (drive.readonly OAuth) *could* read them remotely — v2 feature. | **Upload** the files from Drive (download folder as zip). |

Conclusion: exports are the only reliable, ToS-clean path. Everything is parsed **in the browser**; raw chats never leave the device except the trimmed snippets sent to the LLM.

### Formats (parsers must be defensive — all community-documented)
- **ChatGPT** `conversations.json`: array of `{id|conversation_id, title, create_time (unix s), update_time, mapping: {nodeId: {id, parent, children[], message: {author:{role}, content:{content_type, parts[]}, create_time, metadata:{model_slug}}}}, current_node}`. Mapping is a tree (edits/regenerations = branches). Walk from `current_node` up via `parent` to get the active branch. Count extra branches as "regenerations/edits". `parts` may contain non-strings (images) — skip them. Skip roles `system`/`tool`, and empty texts.
- **Claude** `conversations.json`: array of `{uuid, name, created_at (ISO), updated_at, chat_messages: [{uuid, sender: 'human'|'assistant', text, content: [{type:'text', text}|…], created_at, attachments, files}]}`. Use `text` if non-empty else join `content[].text` where type==='text'.
- **Gemini** `MyActivity.json`: array of `{header:'Gemini Apps', title:'Prompted <prompt text>' (or other verbs), time (ISO), products:['Gemini Apps'], safeHtmlItem?: [{html}] (response), subtitles?, details?}`. One record = one prompt. No conversation ids → **sessionize**: sort by time, new conversation when gap > 30 min. Title = first prompt truncated. Strip the leading "Prompted " / "Asked ". Response text = strip HTML from safeHtmlItem.
- **AI Studio** file: JSON with `chunkedPrompt.chunks[]` `{role:'user'|'model', text, isThought?}` (skip thoughts), `runSettings.model`. Title = filename. Timestamps often missing → use file `lastModified`.

## 2. Pipeline (cost target: < $0.20 for a heavy year; typically ~$0.03–0.08)

Assumption for a heavy user: 2,500 conversations, ~3M words (~4M tokens) total. Reading everything with even a $0.05/M model = $0.20 → we never read everything.

```
 files ──► Stage 0  LOCAL (free)  parse • normalize • dedupe • stats • quote candidates
             │
             ▼
           Stage 1  TRIAGE (cheap model, ~60 tok/chat)  title + first 140 chars of 1st prompt
             │      → category, 2–4 word topic, significance 0–3      ≈150k tok in
             ▼
           Stage 2  LOCAL SELECT  budgeted stratified pick of ≤450 chats
             │      (significance, length, category & month coverage, outliers)
             ▼
           Stage 3  EXTRACT (cheap model, 6 chats/call)  compressed transcripts ≤1.8k tok each
             │      → 1-line summary, vibe, outcome, best quote ids        ≈150k tok in
             ▼
           Stage 3b MONTHS (cheap model, 1 call/month)  EVERY triaged chat as a row + that month's digests
             │      → month summary, themes, shift   (guarantees whole-year coverage, not just samples)
             ▼
           Stage 4  SYNTHESIZE (one better-model call)  stats + topic table + digests + quote pool
                    → narrative JSON (theme, archetype, lines, quote picks)  ≈20k tok in, ~3k out
```

Key cost tricks
1. **Numbers are never produced by an LLM.** All stats are computed locally → accurate + free.
2. **Quotes are never produced by an LLM.** Stage 0 regex-mines ~250 candidate user messages (caps, !!!/???, swears, "bro", "pls", "why", "again", "still", "you said", "that's wrong", very short demands…), each with an id. LLMs return **ids**; the UI shows the verbatim text. Zero hallucinated quotes.
3. **Compression**: user messages kept (≤350 chars each, they are what we roast), assistant messages cut to first 120 chars, code blocks replaced by `[code: 40 lines python]`, long pastes replaced by `[pasted 2,300 words]`.
4. Triage uses titles, which ChatGPT/Claude already auto-summarized for us.
5. Hard budget guard: pipeline estimates tokens before every stage (chars/4) and shrinks selection to stay under `MAX_USD`.

Default models (via OpenRouter, user brings key; configurable in `js/config.js`):
- Stages 1, 3, 3b: `deepseek/deepseek-v4.1-flash-1017` ($0.02 in / $0.20 out per 1M), auto-fallback `openai/gpt-oss-20b`.
- Stage 4: `z-ai/glm-5.3-flash` ($0.036 / $0.081); "sharper writing" option `deepseek/deepseek-v4-pro-0813` ($0.30 / $4.40).
- Estimated heavy year (2,500 chats): ~$0.04 default / ~$0.05 sharper on synthetic data; real long chats land higher; hard cap $0.20.

## 3. Shared data contracts (ALL modules must follow exactly)

```js
// Normalized conversation (output of parsers)
Conversation = {
  id: string,                 // `${source}:${originalId}`
  source: 'chatgpt'|'claude'|'gemini'|'aistudio',
  title: string,
  createdAt: number,          // ms epoch
  updatedAt: number,
  model: string|null,         // most-used model slug in convo, if known
  branches: number,           // extra branches (ChatGPT edits/regens), else 0
  messages: Message[]
}
Message = { role: 'user'|'assistant', text: string, ts: number|null }

// Output of stats.computeStats(conversations, {year})
Stats = {
  year: number,
  sources: { chatgpt: n, claude: n, gemini: n, aistudio: n },   // convo counts
  totals: { conversations, userMessages, assistantMessages, userWords, assistantWords,
            activeDays, codeBlocksReceived, regenerations },
  ratio: number,                       // assistantWords / userWords
  byMonth: number[12],                 // user messages per month
  byHour: number[24],                  // user messages per local hour
  byWeekday: number[7],                // 0=Sun
  peakHour: number, peakWeekday: number, peakMonth: number,
  lateNight: { messages: n, share: 0..1 },   // 00:00–04:59
  busiestDay: { date: 'YYYY-MM-DD', messages: n },
  longestStreak: { days: n, start: 'YYYY-MM-DD', end: 'YYYY-MM-DD' },
  longestConversation: { id, title, messages: n, words: n },
  avgPromptWords: number, medianPromptWords: number,
  shortestPromptsShare: 0..1,          // share of prompts ≤ 3 words
  manners: { please: n, thanks: n, sorry: n, perMessage: 0..1 },
  frustration: { capsMessages: n, swears: n, again: n, stillBroken: n, wrongs: n }, // "again"/"still"/"doesn't work"/"that's wrong"
  questionShare: 0..1,                 // user msgs containing '?'
  topModels: [{ model, messages }],    // top 5
  topTitleWords: [{ word, count }],    // top 15, stopwords removed
  firstChat: { title, date }, lastChat: { title, date },
  openers: [{ phrase, count }],        // most common first 2–3 words of prompts, top 5
  wordsEquivalent: { novels: n }       // userWords / 90000
}

// Output of quotes.mineQuotes(conversations)
QuoteCandidate = { id: 'q123', convId, text, ts, tags: string[], score: number }  // ≤250, text 3–40 words

// Output of pipeline.run(...) — this is what the UI consumes
Analysis = {
  version: 1,
  generatedAt: ISO,
  stats: Stats,
  categories: [{ name, count, share }],          // from triage, sorted desc
  topics: [{ label, category, count, months, days, convIds: [] }],  // top 15, ranked by sustained use (days*2 + months*3 + count)
  months: [{ month: 'YYYY-MM', summary, themes: [], shift, vibe, chats }], // one cheap call per month over ALL triaged chats
  sparse: boolean,                                // < ~25 chats → short cut only
  quotes: { [id]: QuoteCandidate },               // only the ones narrative references
  narrative: Narrative,
  cost: { usd, tokensIn, tokensOut, calls, byStage: {...} }
}

Narrative = {
  theme: { title, tagline },                 // e.g. "The Year of 'Just Fix It'" / one sentence
  archetype: { name, line, roast },          // "The 2AM Debugger"
  overview: { short, long },                 // how they actually used AI overall: 1–2 sentences / 4–6 sentences (Deep)
  topTopics: [{ label, line }],              // 5, order = rank
  lines: {                                   // one roast-y sentence each, about the matching stat
    volume, ratio, nightOwl, peakTime, streak, busiestDay,
    longestConvo, manners, frustration, promptLength, regenerations, topModel, multiModel
  },
  eras: [{ months, name, line }],            // 3–4 chronological "eras" (Deep)
  quotes: [{ id, setup, roast }],            // ≥6 picks from candidate ids; first 3 used in Quick
  growth: { line },                          // something they genuinely learned/improved (wholesome)
  prediction: { line },                      // playful 2027 prediction
  outro: { line }                            // wholesome sign-off
}
```

## 4. UI

Static site, no build step: `index.html`, `css/`, `js/*.js` ES modules. JSZip via CDN for zips.
Screens: **Landing/upload** → **Processing** (live stage + cost meter) → **Pick a cut** (Quick / Deep) → **Story player** → **Summary card**.
`?demo=1` loads `data/demo-analysis.json` so the UI works with no key.

Design rules (Spotify-Wrapped grammar, not AI slop):
- 9:16 story frame (full-screen on mobile, centered on desktop), segmented progress bar, tap/click right = next, left = back, hold = pause, ←/→/space keys. Auto-advance ~6–9 s/slide (Deep slides longer).
- Each slide = ONE idea: a kicker line, one giant thing (number / name / quote), one punchline. Max ~25 words of body on Quick slides.
- Flat, saturated, **solid** colour fields with hard-edged geometric shapes; each slide has its own bg/fg pair from a fixed palette. No gradients, no glassmorphism, no blur glows, no purple→blue, no emoji icons, no card grids, no drop shadows, no Inter.
- Type: one heavy display grotesk (huge, tight tracking, all-caps for numbers) + one plain text face. Type *is* the visual.
- Motion: big and snappy — words slam in staggered, numbers count up, shapes slide/rotate in on beat, ranks drop one by one. Respect `prefers-reduced-motion`.
- Voice: second person, teasing, specific, never mean about appearance/identity; always end with something warm.

---

# 5. v2 — Adaptive Wrapped (SUPERSEDES §3 Narrative.lines/archetype and §4 slide lists where they conflict)

## 5.0 Goals (from the user, verbatim intent)
1. **Truly adaptive.** Every person gets a different set of slides. A slide only appears if it is *interesting for that person*. "Longest prompt" is shown only if it is long AND the text is interesting. Some slides are **core** and always stay: total messages, which AIs/models you used, top topics, quotes, personality, summary.
2. **Bully harder, end warm.** Read their worst lines back to them. Mock the texting, the rudeness, the 3AM. Never appearance/identity, never genuinely sad/health/vulnerable material. Last two slides are about real growth.
3. **The Rude Wall.** Find EVERY time the user was rude to the AI and show them *all*, popping up in an accelerating avalanche with a counter, then the number.
4. **Texting.** Detect and mock every time they had AI write/answer texts, DMs, emails to real people (crush, ex, mom, boss, group chat...).
5. **New analyses:** longest prompt, weekday, month, weekday×hour heatmap, weekend vs weekday, H1 vs H2 trend, apologies-after-insults, openers.
6. **Fixed personality list** (16 archetypes) chosen deterministically from data; the LLM only writes the roast for it.
7. **Learning timeline** fills the "what you learned" slide: month by month what they figured out.
8. **Both cuts slightly longer:** Quick 15–18 slides (≈4–5 min), Deep 30–34 slides (≈8–9 min).
9. Cost still < $0.20 for a heavy year.

## 5.1 Regenerations — what the exports actually contain
- **ChatGPT**: YES. `mapping` keeps every edit/regenerate branch as sibling nodes → `branches` is real.
- **Claude**: PARTIAL. Newer exports include `parent_message_uuid` on messages; if two messages share a parent → a branch (retry/edit). Count if present, else 0.
- **Gemini / AI Studio**: NO.
- `stats.regen = { count, rate, available: bool, sources: ['chatgpt',...] }`. The regenerations slide appears only if `available && count ≥ 200 && rate > 0.02` (rate = regenerations ÷ user messages in the providers that record branches) and its copy must name the source ("in ChatGPT").

## 5.2 New Stats fields (js/stats.js, computed locally, free)
```js
Stats += {
  byWeekdayHour: number[7][24],
  weekend: { share: 0..1, weekdayAvgPerDay, weekendAvgPerDay },     // share of user msgs on Sat/Sun
  monthTrend: { peakMonth, lowMonth, peakCount, lowCount, h2vsh1: ratio, spike: bool }, // spike = peak ≥ 2× median active month
  longestPrompt: { convId, title, date, words, text /*first 900 chars*/, prose: bool } | null,
                  // longest USER message that is prose: <15% lines look like code/log/JSON, not a paste of a doc (heuristic: has ≥3 first-person words "i|me|my|we" OR ≥2 question marks)
  longestPaste: { convId, title, date, words, kind: 'code'|'log'|'doc' } | null,   // longest non-prose user message
  rudeness: {
    count, perThousand,                              // per 1000 user msgs
    instances: [{ id:'r1', text /*≤140 chars, cut at word*/, ts, convId, severity: 1|2|3 }],  // ALL, chronological, cap 5000
    byMonth: number[12], worstDay: { date, count } | null,
    topPhrases: [{ phrase, count }],                 // top 5 normalized insults ("are you stupid", "wtf")
    thanksAfter: n                                   // "thanks/thank you/ty" within the next 3 user msgs of a rude one in the same convo
  },
  texting: {
    count /*user msgs*/, chats /*distinct convs*/,
    people: [{ label, count }],                      // labels: crush, ex, partner, mom, dad, parents, boss, coworker, professor, group chat, friend, roommate, landlord, recruiter, match (dating apps)
    instances: [{ id:'t1', text /*≤160*/, ts, convId, person }]   // cap 300, chronological
  },
  apologies: n,                                      // "sorry|my bad|apologies" addressed to AI
  regen: { count, rate /*count ÷ user msgs in branch-recording providers*/, available, sources: [] }
}
```
**Rudeness detector** (directed at the AI, case-insensitive, word-boundaries; severity 3 = direct insult, 2 = hostile, 1 = exasperated):
- sev3: `\b(you('re| are|r)?|ur|u r)\s+(so\s+|fucking\s+|such\s+an?\s+|literally\s+|actually\s+|being\s+)*(stupid|dumb|useless|an idiot|idiot|a moron|moron|trash|garbage|brain ?dead|incompetent|pathetic|worthless|clueless)\b`, `\b(are you|r u|are u)\s+(stupid|dumb|serious|kidding me|high|braindead|even listening|blind)\b`, `\bdumbass\b|\bidiot\b|\bmoron\b` (when message also contains you/u/it/this), `\bfuck\s+(you|off|this)\b`, `\bstfu\b|\bshut up\b`
- sev2: `\bwtf\b|\bwhat the (fuck|hell)\b|\bfor fucks? sake\b|\bholy shit\b|\bcan you (even )?read\b|\blearn to read\b|\bi (literally |just )?(said|told you)\b|\bfor the (\d+(st|nd|rd|th)?|last|hundredth) time\b|\bare you (ok|okay)\b`
- sev1: ALL-CAPS message (existing caps rule) containing `!`/`?`, or `\b(bro|dude) (what|wtf|come on|seriously)\b`, `\bomg (stop|no)\b`, `\bthat'?s (so )?wrong\b`, `\bno no no\b`
- Exclusions: quoted code/log lines, messages > 80 words (it's a paste), lines where "you" refers to a third party is acceptable noise.
**Texting detector**: `\b(text|message|dm|reply to|respond to|answer|email|write (a|an|back to))\b.{0,40}\b(my|her|him|them|this (girl|guy)|the group( ?chat)?)\b`, `\bwhat (should|do|can) i (say|text|reply|send|respond)\b`, `\bmake (this|it) sound (less|more|casual|chill|normal|not desperate|nicer)\b`, `\b(she|he|they) (said|texted|replied|wrote|left me on read|hasn'?t replied)\b`, `\b(rizz|pick ?up line|double text|left on read|situationship|hinge|tinder|bumble|first date|ask (her|him) out)\b`. Person = first matching label keyword (crush, ex, girlfriend/boyfriend/gf/bf→partner, mom, dad, parents, boss/manager, coworker, professor/prof/teacher, group chat, friend/bestie, roommate, landlord, recruiter, hinge/tinder/bumble match→match); default 'someone'.

## 5.3 Local category fallback (js/localcat.js)
`categorize(title, firstPrompt) → category` with regex keyword maps over the same CATEGORIES as config.js, plus a new category **"Texting & Dating"** (add to config CATEGORIES too). Used in free mode and to backfill triage misses.

## 5.4 Personality (js/personality.js) — fixed list, deterministic
`ARCHETYPES` (id, name, tagline) and `pickArchetype(stats, categories) → { id, name, tagline, score, runnerUp: {id,name}, evidence: string[] }`. Each archetype has a `score(stats, catShare)` in 0..1; pick max, ties by list order.
| id | name | main signal |
|---|---|---|
| debugger | The 2AM Debugger | Coding share × lateNight share |
| owl | The Night Owl Philosopher | lateNight high + Learning/Feelings share |
| ghostwriter | The Ghostwritten Romantic | texting.chats high |
| launderer | The Homework Launderer | School share |
| climber | The LinkedIn Climber | Work & Career share |
| goblin | The Prompt Goblin | shortestPromptsShare high + many msgs |
| novelist | The Unpaid Novelist | avgPromptWords high / longestPrompt |
| hostage | The Polite Hostage | manners.perMessage high, rudeness low |
| menace | The Menace | rudeness.perThousand high |
| slotmachine | The Slot Machine Player | ONLY eligible if regen.available && regen.count ≥ 200 && regen.rate ≥ 0.12 (very rare); score scales from 0.12 → 0.3 rate |
| generalist | The Curious Generalist | category entropy high |
| oversharer | The Oversharer | Relationships & Feelings share (roast lightly, warm) |
| founder | The Side-Quest Founder | Money & Business share |
| gymbro | The Gym Bro Scientist | Health & Fitness share |
| weekender | The Weekend Warrior | weekend.share high |
| hopper | The Model Hopper | ≥3 sources or no source > 60% |
| casual | The Casual | fallback: < 300 user msgs |

## 5.5 Insight pool (js/insights.js) — the adaptivity engine
```js
Insight = {
  id: string,            // stable key, also the key into narrative.lines
  kind: 'intro'|'bigNumber'|'sources'|'bars'|'weekday'|'months'|'heatmap'|'rankList'|'quote'|'wall'|'texting'|'longPrompt'|'split'|'text'|'eras'|'timeline'|'archetype'|'wildcard'|'summary',
  act: 1..6,             // story order: 1 opener, 2 when, 3 what, 4 how-you-behave, 5 who-you-are, 6 warm close
  core: boolean,         // always included if data exists
  group: string,         // at most 1 per group in Quick, 2 in Deep (e.g. 'time','volume','behavior-rude')
  score: 0..1,           // interestingness for THIS user (see table)
  cuts: ['quick','deep'] | ['deep'],
  data: object,          // everything the slide needs (numbers, arrays, ids) — UI renders from this, never recomputes
  facts: string          // ≤200 chars compact fact line for the LLM, e.g. "1,284 rude msgs (41/1000). top: 'are you stupid' x88. thanks right after: 212"
}
```
`buildInsights(analysisLike) → Insight[]` (input: {stats, categories, topics, months, quotes(candidates), archetype}) and
`selectInsights(insights, { cut, sparse, vetoes = [] }) → Insight[]` (ordered).

**Catalog + scoring** (clamp to 0..1; "—" = core):
| id | kind | act | group | score |
|---|---|---|---|---|
| intro | intro | 1 | intro | — |
| volume | bigNumber | 1 | volume | — (userMessages) |
| sources | sources | 1 | models | — (sources + topModels; always) |
| nightOwl | bars(byHour) | 2 | time | **core, both cuts**: used when lateNight.share ≥ 0.12 (caption e.g. "34% of your messages landed between midnight and 5AM. Go to bed.") |
| peakTime | bars(byHour) | 2 | time | **core, both cuts**: used instead when lateNight.share < 0.12 (caption about the peak hour). Exactly one of nightOwl/peakTime always exists; it counts toward the `time` family cap but is never the slide dropped (weekday/weekend/etc. go first) |
| weekday | weekday | 2 | time2 | (max/mean − 1.12)/0.5 |
| weekend | split | 2 | time2 | |weekend.share − 0.2857|/0.2 |
| months | months | 2 | months | spike ? 0.8 : CV(byMonth)/0.6 |
| trend | bigNumber | 2 | months | |log2(h2vsh1)|/1.5 (deep) |
| heatmap | heatmap | 2 | heat | 0.4 if userMessages ≥ 500 (deep) |
| streak | bigNumber | 2 | streak | (days − 5)/40 |
| busiestDay | bigNumber | 2 | streak | (msgs/avgActiveDay − 4)/10 |
| topTopics | rankList | 3 | topics | — |
| categories | rankList | 3 | topics | 0.5 (deep) |
| longestConvo | bigNumber | 3 | long | (messages − 60)/300 |
| longPrompt | longPrompt | 3 | long | prose && words ≥ 150 ? 0.35 + (words−150)/1500 : 0 |
| longestPaste | bigNumber | 3 | long | words ≥ 3000 ? 0.4 : 0 (deep) |
| rudeWall | wall | 4 | rude | count ≥ 5 ? 0.5 + log10(count)/4 : 0 ; **count ≥ 20 → force-include both cuts** |
| thanksAfter | split | 4 | rude2 | thanksAfter ≥ 5 ? 0.6 : 0 |
| texting | texting | 4 | texting | chats ≥ 3 ? 0.55 + chats/40 : 0 ; **chats ≥ 5 → force-include** |
| manners | bigNumber | 4 | manners | |perMessage − 0.05|/0.1 |
| apologies | bigNumber | 4 | manners | apologies ≥ 10 ? 0.45 : 0 |
| frustration | bigNumber | 4 | frustration | (caps+again+stillBroken+wrongs)/userMessages × 20 |
| shortPrompts | bigNumber | 4 | prompts | (shortestPromptsShare − 0.15)/0.3 |
| openers | bigNumber | 4 | prompts | top opener count ≥ 25 ? 0.4 + count/500 : 0 |
| ratio | split | 1 | ratio | core (always on in both cuts when userWords and assistantWords > 0; sits after sources; exempt from family caps like core slides). Folds in the old `wordsWritten` slide (removed from selection; `stats.wordsEquivalent` kept): data has `userNovels`/`assistantNovels` (words/90000); both sides render symmetrically "N words · X novels" |
| regenerations | bigNumber | 4 | regen | regen.available && count ≥ 200 && rate > 0.02 ? 0.4 + count/1500 : 0 |
| codeBlocks | bigNumber | 3 | code | codeBlocksReceived ≥ 100 ? 0.35 : 0 |
| firstChat | text | 1 | first | 0.3 (deep) |
| quotes q1..qN | quote | 3–5 interleaved | quote | — (Quick 3, Deep 6–7) |
| wildcard w1..w6 | wildcard | 3–4 | wild | 0.7 (from LLM; Quick takes best 1, Deep all) |
| overview | text | 3 | overview | — deep |
| eras | eras | 3 | eras | — deep (needs ≥3 months) |
| archetype | archetype | 5 | archetype | — |
| growth | timeline | 6 | growth | — (Quick: 3 items; Deep: all months with `learned`) |
| prediction | text | 6 | prediction | deep |
| summary | summary | 6 | summary | — |
**Selection**: drop vetoed + score 0 + missing data. Quick = all core (with quick cut) + optional by score desc, ≤1 per group, score ≥ 0.3 (relaxes to 0.15 only if under ~12), stop at 18 (core `ratio` may push Quick one past 17). Deep = core + optional ≤2 per group, score ≥ 0.2 (no relaxation), stop at 34. No filler: an optional insight below its threshold is never included; a thin pool just gives a shorter cut (soft minimums: Deep ~20, Quick ~12, sparse ~8). LLM wildcards (0.7) outrank weak stats. Then order by `act`, interleaving quotes so no two quotes are adjacent and a quote follows each behavior slide where possible. Sparse → Quick only, target 8–11.

## 5.6 Narrative v2 (LLM synth output)
```js
Narrative = {
  theme, overview, topTopics, eras, quotes, prediction, outro,      // as §3
  archetype: { id, name, line, roast },     // id+name copied from pickArchetype (LLM MUST NOT rename)
  lines: { [insightId]: { kicker?: string /*≤7 words*/, line: string /*≤22 words*/ } },  // one per selected-candidate insight sent to it
  vetoes: string[],                          // insight ids the LLM judged boring/unsafe (e.g. a longPrompt that is a dull pasted essay or a sad topic)
  wildcards: [{ id:'w1', kicker, big /*≤4 words or a number*/, line, basis /*month or topic it came from*/ }],  // 2–6 (pipeline asks for clamp(34 − dry-run Deep count, 2, 6); free mode gets none), grounded in month rollups/topics, the most specific weird things about THIS person
  growth: { line, timeline: [{ month:'YYYY-MM', learned /*≤8 words*/ }] }   // timeline from months[].learned, LLM may tighten wording
}
```
UI must accept `lines[k]` as either a string or `{kicker,line}`.
**Months rollup v2** adds `learned` (≤8 words, a real skill/understanding gained) and `cringe` (≤12 words or "", the most embarrassing light thing that month).
**Synth input v2** adds: the candidate insight list (`id | score | facts`, all with score > 0, max 40), the picked archetype + evidence, rudeness/texting samples (top 12 each, verbatim, ids), month `learned`/`cringe`.
**Voice v2**: meaner, more specific, more embarrassing; reference exact counts and verbatim phrases; never cruel about identity/looks/sad stuff; growth + outro sincerely warm.

## 5.7 New slide kinds (UI)
- **wall** (Rude Wall, `js/wall.js`): canvas. 0–2.5 s kicker ("We need to talk about how you treat your coworkers."). 2.5–11 s: instances pop in — first 4 large & slow (600 ms apart), then rate accelerates (ease-in, up to ~250/s), size shrinks with count, random positions/rotations (±6°), each = text on a flat palette block (hard edges, no shadow), pop-scale overshoot; old ones stay and pile up. Big counter ticks in sync (continues to the real count if instances > render cap 1500). 11–16 s: freeze → hard cut to solid black → giant number + "times you were rude to a computer." → LLM line (e.g. thanksAfter callback). If count 5–40: slower, larger, all readable. Pausable via player hooks; reduced-motion → static collage + number. Duration 16 s (Quick 14 s).
- **texting**: kicker → big number (chats) → stacked "your crush ×12" chips appearing one by one → one verbatim instance → roast line. 12 s.
- **longPrompt**: "Your longest prompt: 1,412 words." then the text scrolls as a teleprompter in a hard-cropped box (no gradient mask) → roast line. 13 s.
- **weekday**: 7 bars, peak day name HUGE. **months**: 12 bars, peak & low labelled. **heatmap**: 7×24 flat squares, 5 discrete steps (no gradients).
- **timeline** (growth): months reveal top-to-bottom with `learned` items, fills the frame; growth.line at the end. 16 s Deep / 10 s Quick.
- **wildcard**: kicker, giant `big`, line.
- Durations: bigNumber 7 s, bars 8 s, quote 8 s, text 14 s, wall 16 s, timeline 16 s. Quick total ≈ 2.5–3 min autoplay (4–5 min with pauses); Deep ≈ 6–7 min autoplay (8–9 with pauses).

## 5.8 File ownership (v2 build)
- **Analytics agent**: js/stats.js, js/parsers.js (Claude branches), js/quotes.js, js/localcat.js (new), js/personality.js (new), js/insights.js (new), test/core.test.mjs, test/insights.test.mjs (new), test/make-fixtures.mjs (+ hundreds of rude msgs, dozens of texting msgs, a long prose prompt, a long log paste).
- **Pipeline agent**: js/config.js (add category), js/prompts.js, js/pipeline.js, js/narrative.js, test/pipeline.test.mjs.
- **Wall agent**: js/wall.js (new) only.
- **UI agent**: js/slides.js, js/story.js, js/app.js, css/app.css, index.html.
- **Demo agent** (after analytics): test/make-demo.mjs → data/demo-analysis.json built from fixtures + hand-written narrative.

## 5.9 "Suspected cheating" counter (students)
`stats.cheating = { count, chats, byMonth: number[12], peak: { date, count } | null, examples: [{ id:'c1', text /*≤140*/, ts, convId }] /*≤30*/ }` — USER messages that look like handing homework to the AI. Lighthearted, "suspected", no certainty needed.
Signals (count a message if ≥1 strong or ≥2 weak):
- strong: `\b(do|solve|answer|finish|write|complete)\s+(my|this|these|the)\s+(homework|hw|assignment|worksheet|problem set|pset|lab report|essay|quiz|questions?)\b`, `\bwhat('?s| is) the answer\b`, `\bjust (give me|tell me) the answer\b`, `\bmultiple choice\b`, a pasted block with ≥2 of `^\s*(\(?[a-dA-D][).]|[1-9][0-9]?[).])\s` option/numbered lines, `\b(due|submit(ting)?) (tonight|tomorrow|in \d+ (min|hour)s?)\b`, `\bmake it (sound|look) (like a student|human|less ai|not ai)\b`, `\bbypass (turnitin|gptzero|ai detect)`, `\b(midterm|final|exam|quiz) (question|answers?)\b`.
- weak: `\b(question|q|problem|part)\s*\d+[a-z]?\b`, `\bshow (your |the )?work\b`, `\bmy (professor|teacher|prof|ta)\b`, `\bfor (my|a) class\b`, `\b(homework|hw|assignment|worksheet)\b`, chat category School & Homework.
Insight `cheating` (kind bigNumber, act 4, group 'school', cuts both): score = count ≥ 100 ? 0.5 + count/800 : 0; **force-include if count ≥ 200**. Copy frames it as a mock "academic integrity report" ("Suspected academic integrity incidents: 412. The AI is not your lab partner.").

## 5.10 Format scavenging (exports vary by version)
`js/scavenge.js` handles every known variant + a generic fallback; parsers.js calls it when shape detection fails and for HTML/markdown inputs.
- ChatGPT: `conversations.json` or `conversations-000.json…`; `content.content_type` ∈ text | multimodal_text (parts mix strings + asset objects) | code | execution_output | tether_quote | tether_browsing_display | thoughts / reasoning_recap (skip) | user_editable_context (skip). Also `chat.html` (embeds `var jsonData = [...]`). Also third-party exporter JSON/Markdown (best-effort).
- Claude: `conversations.json`: message `text` OR `content[]` blocks {type:text|thinking(skip)|tool_use|tool_result|token_budget}; `sender` human|assistant; optional `parent_message_uuid`.
- Gemini: Takeout default is **HTML** (`MyActivity.html`, outer-cell divs with "Prompted …" + response HTML) — parse with DOMParser; JSON when the user switched format. Localized verbs ("Prompted", "Promptée", "Gefragt", …) → treat text after the header as the prompt when the record is under Gemini Apps.
- AI Studio: extensionless JSON; `chunkedPrompt.chunks[]` with `text` or `parts[{text}]`, `role` user|model, `isThought` (skip); legacy `{contents:[{role, parts}]}`; `runSettings.model`.
- **Generic fallback**: walk any JSON tree, find arrays of ≥2 objects that each have a role-ish key (role|author.role|sender|from|speaker) and a text-ish key (text|content|parts|message|value|body); group siblings as one conversation; titles from nearest `title|name`; timestamps from nearest `create_time|created_at|timestamp|time|date` (s or ms or ISO). Also plain-text/markdown transcripts with `User:/Assistant:`, `**You:**/**ChatGPT:**`, `Human:/Claude:` markers.
- Report per file: detected format + confidence in `warnings`/`detected` so the setup screen can say "Found 1,203 ChatGPT chats, 88 from an unknown format (best guess)".

## 5.11 Single-provider users (very common) — must feel complete, not degraded
- `sources` insight adapts its `data.mode`: `'multi'` (≥2 providers: per-provider split + top models), `'models'` (1 provider, ≥2 models: split by model inside it, e.g. GPT-5 62% / GPT-4o 30% / o3 8%), `'loyal'` (1 provider, 1 known model or unknown models: a "ride or die" slide — "100% ChatGPT. Didn't even open another tab." + months active with it).
- Copy never says "you used 1 of 4 AIs" and never shows empty provider bars. Provider-specific notes (e.g. regenerations exist only in ChatGPT/Claude exports) are omitted when that provider is absent.
- Archetype `hopper` only eligible when mode = 'multi'. Selection targets (Quick 15–18, Deep 30–34) must still be reachable for a heavy single-provider user — tests must include a ChatGPT-only and a Gemini-only (no model names, no assistant timestamps) fixture user.

## 5.12 How much you talked about each topic
Each `analysis.topics[i]` and `analysis.categories[i]` also carries, computed locally from its member conversations (exact, free):
`{ chats, messages /*user msgs*/, words /*user words*/, share /*of the year's user messages, 0..1*/, minutes /*≈ userWords/40 + assistantWords/250, rounded*/, firstMonth, lastMonth }`.
UI rankList: each row shows a flat proportional bar (width = share / maxShare) and a sub-line like "212 chats · 3,400 messages · 9% of your year" (Deep adds "≈ 31 hours"). Long topic names must fit-text, never clip.

## 5.13 Personality rarity
Each archetype has a fixed `rarity: { tier, percent }` shown to the user as a plain fact ("Only 0.7% of people get The Menace."). No "estimated"/"approximately" wording in UI copy. (Internal note: percents are design targets that sum to 100 and roughly match how strict each archetype's gate is.)
Tiers: Common ≥ 15% · Uncommon 7–15% · Rare 3–7% · Epic 1–3% · Legendary < 1%.
| id | % | tier | | id | % | tier |
|---|---|---|---|---|---|---|
| casual | 17 | Common | | hopper | 3 | Rare |
| generalist | 14 | Uncommon | | oversharer | 2.6 | Epic |
| launderer | 12 | Uncommon | | weekender | 2 | Epic |
| climber | 10 | Uncommon | | ghostwriter | 1.6 | Epic |
| debugger | 9 | Uncommon | | novelist | 1.2 | Epic |
| hostage | 8 | Uncommon | | menace | 0.7 | Legendary |
| goblin | 6 | Rare | | slotmachine | 0.4 | Legendary |
| owl | 5 | Rare | | | | |
| gymbro | 4 | Rare | | | | |
| founder | 3.5 | Rare | | | | |
`pickArchetype` returns `rarity`. Archetype slide: after the name reveal, a flat tier badge slams in (tier colours: Common = cream/ink, Uncommon = mint, Rare = cobalt, Epic = hot pink, Legendary = butter-yellow with a spinning star shape) + "Only 0.7% of people get this." (Common: "17% of people are this. You're the default setting."). Summary card shows the tier badge too. Synth may roast the rarity.

## 5.14 Theme families — no running a bit into the ground
Groups stop exact duplicates; **families** stop the same *joke* repeating. Every insight (and every quote, via its candidate tags) belongs to one family:
| family | members |
|---|---|
| hostility | rudeWall, thanksAfter, apologies, manners, frustration, quotes tagged rude/caps/accusation/swear |
| texting | texting, quotes tagged texting/cringe-dating |
| school | cheating, quotes tagged cheating |
| time | nightOwl, peakTime, weekday, weekend, months, trend, heatmap, streak, busiestDay |
| prompting | shortPrompts, openers, longPrompt, longestPaste, regenerations, ratio, quotes tagged begging/chaos/bro |
| volume | volume, codeBlocks, longestConvo |
Caps (counting quotes): **Quick ≤ 2 per family, Deep ≤ 3 per family** — except `time` (Deep ≤ 4) and core slides, which don't count against caps. Within a family the highest-scoring insight wins; the rest drop. The hour-of-day chart (nightOwl/peakTime) is always present and counts toward `time`. The Rude Wall absorbs its siblings: thanksAfter and apologies become lines inside the wall finale, not separate slides, whenever rudeWall is selected.
**Quote diversity:** quote picks must cover different families; at most 1 hostility quote in Quick, 2 in Deep; no two quotes from the same conversation or month in Quick. The synth prompt states this, and selection enforces it (swap in the next-best candidate quote from an under-used family).
No two consecutive slides from the same family (reorder within act).
