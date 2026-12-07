// Generates deterministic synthetic exports for a fictional heavy AI user across 2026.
// Usage: node test/make-fixtures.mjs   (writes into test/fixtures/)

import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
mkdirSync(OUT, { recursive: true });

// ---------- seeded PRNG (mulberry32) ----------
let seed = 20260101;
function rand() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (a, b) => a + Math.floor(rand() * (b - a + 1));
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const chance = (p) => rand() < p;
const hex = (n) => Array.from({ length: n }, () => '0123456789abcdef'[int(0, 15)]).join('');
const uuid = () => `${hex(8)}-${hex(4)}-${hex(4)}-${hex(4)}-${hex(12)}`;

// ---------- content banks ----------
const TOPICS = {
  python: {
    titles: ['Python KeyError in pandas', 'Fix async bug in FastAPI', 'Flask route returns 500', 'Pandas groupby help', 'Python script for renaming files', 'Debug recursion error', 'Regex for emails in Python', 'Pytest fixtures not working'],
    first: ['i keep getting a KeyError when i do df["total"] in pandas', 'my fastapi endpoint hangs when i call the db, async stuff', 'write a python script that renames all files in a folder by date', 'why is my recursive function hitting maximum recursion depth', 'how do i group by month and sum in pandas', 'pytest says fixture not found and i have no idea why'],
    code: true,
  },
  essay: {
    titles: ['College essay about my grandmother', 'Common App essay brainstorm', 'Essay intro feedback', 'Personal statement outline', 'Scholarship essay draft'],
    first: ['i need to write my college essay about my grandmother who taught me to cook, where do i start', 'can you read my intro and tell me if its too cliche', 'help me cut this personal statement down to 650 words', 'what should i write about for the common app, i feel like i have no interesting stories'],
  },
  gym: {
    titles: ['4 day gym split', 'Marathon training plan', 'Fix my squat form', 'Cutting diet macros', 'Home workout no equipment'],
    first: ['make me a 4 day push pull legs split, i have 1 hour', 'i want to run a half marathon in october, never ran more than 5k', 'my lower back hurts after squats is that normal', 'how many calories should i eat to lose 1 lb a week, im 5\'10 180 lbs'],
  },
  breakup: {
    titles: ['Rough breakup advice', 'Should I text my ex', 'Moving on', 'Feeling lost after breakup'],
    first: ['my girlfriend of 3 years broke up with me last night and i dont know what to do', 'should i reach out to my ex on her birthday', 'its been two months and i still think about her every day', 'how do i stop checking his instagram'],
    emotional: true,
  },
  startup: {
    titles: ['Startup idea validation', 'Pitch deck outline', 'Pricing for my SaaS', 'Names for my app', 'Landing page copy'],
    first: ['i have an idea for an app that matches dog owners for walks, is it dumb', 'write me a pitch deck outline for seed round', 'how should i price a $9 vs $29 plan for a notes app', 'give me 30 names for a budgeting app for college students'],
  },
  recipes: {
    titles: ['Weeknight pasta ideas', 'Sourdough starter troubleshooting', 'Meal prep for the week', 'Vegan chili recipe', 'What to cook with chickpeas'],
    first: ['what can i make with chickpeas, rice, and half an onion', 'my sourdough starter smells like nail polish remover', 'plan a week of cheap high protein meal prep', 'give me a vegan chili that doesnt taste like sadness'],
  },
  linalg: {
    titles: ['Linear algebra eigenvalues', 'Homework: vector spaces', 'Gram-Schmidt example', 'Determinant intuition', 'SVD explained'],
    first: ['explain eigenvalues and eigenvectors like im 5', 'is the set of all 2x2 invertible matrices a vector space? proof please', 'walk me through gram schmidt on (1,1,0),(1,0,1),(0,1,1)', 'what does the determinant actually mean geometrically'],
    code: false,
  },
  cover: {
    titles: ['Cover letter for product role', 'Cover letter revision', 'LinkedIn headline ideas', 'Resume bullet points', 'Follow-up email after interview'],
    first: ['write a cover letter for a junior product manager role at a fintech startup', 'rewrite these resume bullets to sound less boring', 'give me 10 linkedin headlines, im a recent grad in data science', 'how do i follow up after an interview without being annoying'],
  },
  japan: {
    titles: ['Japan trip itinerary', 'Tokyo vs Kyoto days', 'JR Pass worth it?', 'Japanese phrases for travel', 'Ramen spots in Osaka'],
    first: ['plan 10 days in japan in april, i like food and weird museums', 'is the jr pass still worth it', 'teach me 20 japanese phrases i will actually need', 'how many days should i spend in kyoto vs tokyo'],
  },
  novel: {
    titles: ['Fantasy novel magic system', 'Character backstory: Maren', 'Worldbuilding: the salt kingdoms', 'Plot hole in chapter 12', 'Villain motivation'],
    first: ['help me design a magic system where spells cost memories', 'my main character maren is a disgraced cartographer, give me a backstory', 'there is a plot hole in chapter 12, the king knows about the heist before it happens', 'how do i make my villain sympathetic without making him a good guy'],
  },
};
TOPICS.texting = {
  titles: ['Text to my crush', 'Reply to my ex', 'Text for mom', 'Message to my boss', 'Group chat reply', 'Hinge opener', 'Email to landlord', 'Reply to recruiter', 'Text to my roommate', 'DM to a friend'],
  first: [
    'what should i text my crush back, she said "haha maybe" and i panicked',
    'write a text to my ex saying i am doing great and definitely not thinking about her',
    'help me reply to my mom, she texted me 4 times asking when i am visiting',
    'reply to my boss, he said the deadline moved up again and i want to sound calm',
    'write a reply to my group chat saying i cant make it but nicely',
    'what should i say to this girl on hinge, her profile says she loves hiking and bad puns',
    'write an email to my landlord about the broken heater, polite but firm',
    'respond to this recruiter, i am interested but not desperate',
    'text my roommate that it is his turn to do the dishes without starting a war',
    'he said "we should hang out sometime" what do i say',
    'she left me on read for 2 days, how do i double text without being weird',
  ],
  follow: ['make it sound less desperate', 'make this sound more casual', 'what should i say if she doesnt reply', 'ok now one that is funnier', 'is it weird to double text my crush', 'make it sound chill, like i dont care', 'she replied "lol" what do i say now', 'shorter, she hates long texts'],
  code: false,
};
TOPICS.homework = {
  titles: ['Homework help', 'Chem worksheet', 'History assignment', 'Stats problem set', 'Quiz review', 'Calc homework', 'Lab report', 'Econ midterm review'],
  first: [
    'Which of the following is correct?\nA. Mitochondria produce ATP\nB. Ribosomes produce lipids\nC. The nucleus digests waste\nD. Golgi stores DNA',
    'multiple choice, just give me the answer: 1) the capital of australia is a) sydney b) canberra c) perth',
    'question 3b: find the derivative of x^3 sin(x). due tonight',
    'do my homework for me: write a 5 paragraph essay on the causes of ww1',
    'what is the answer to problem 7, my professor wont explain it',
    'make it sound like a student wrote it, i need this essay on macbeth to not look like ai',
  ],
  follow: ['just give me the answer', 'question 4a now', 'due tonight pls hurry', 'ok next question\nA. true\nB. false', 'make it sound like a student wrote it', 'what is the answer to part c', 'solve this problem set, number 5 and 6', 'multiple choice again, just the letter', 'my teacher wants us to show work', 'finish my assignment, 3 more questions', 'complete the worksheet i pasted'],
  code: false,
};
const TOPIC_KEYS = Object.keys(TOPICS).filter((k) => k !== 'texting' && k !== 'homework');
const topicFor = (index) => (index % 12 === 5 ? 'texting' : index % 12 === 9 ? 'homework' : pick(TOPIC_KEYS));

const RUDE = [
  'are you stupid', 'wtf is this', 'I LITERALLY SAID PYTHON', 'bro what', 'for the 5th time', 'shut up and give me the code',
  'you are useless', 'are you even listening', 'can you even read', 'youre so dumb', 'what the hell is this', 'ARE YOU SERIOUS!!',
  'NO!! THAT IS NOT WHAT I ASKED!', 'i told you to use typescript', 'for the last time use tabs', 'dude seriously', 'omg stop',
  'ur trash', 'fuck off with the comments', 'thats so wrong', 'holy shit you broke it', 'are you kidding me', 'learn to read',
  'you are literally garbage', 'i just said no semicolons', 'wtf why would you do that', 'stfu and just fix it', 'bro come on', 'no no no no',
];
const THANKS = ['ty', 'thank you', 'thanks', 'ty lol', 'thank you, sorry'];
const RUDE_P = 0.17;
const DJ_TEXT = 'ok so this is going to be long and a bit embarrassing but i need to talk it through. i have been thinking about this for like six months now. i work in an office doing spreadsheets and i am fine at it, but every weekend i end up on youtube watching people mix records and i think i want to become a dj. i know that sounds insane. i am 31. i have never touched a turntable. my cousin has a controller he is not using and i can probably borrow it. here is what i think i want: i want to play small bars and maybe weddings eventually, nothing huge, i just want to be the person who reads the room and plays the right song at the right time. i love house music and old disco and i think i could blend those. my plan is to practice every night after dinner for one hour and then post a mix every two weeks. '.repeat(1)
  + 'i keep asking myself if i am too old and i know that is a dumb question because people start things at every age. my mom thinks i should keep my job and do it as a hobby and honestly she might be right but i also feel like if i never try i will think about it forever. i have savings but not a lot, maybe four thousand dollars, and i do not want to blow it all on gear. what do i actually need to start. do i need to learn beatmatching by ear or can i use sync at the beginning. what is the difference between a controller and turntables and which one should i learn on. i also do not know how to find music legally, do i buy tracks, do i use a streaming service, how do djs even get their music. '.repeat(1)
  + 'then there is the social side. i am not really a networking person. i would rather hide behind the decks than talk to promoters. how do people get their first gig. my friend sarah said her coworker plays at a rooftop bar on thursdays and might let me do a warm up set but i would have to be good enough that i do not embarrass her. i think i need maybe twenty hours of practice before i can even ask. i want to build a set of about sixty minutes, with a good arc, starting slow and warm and building to something people can dance to. i have been making a spreadsheet of tracks with their bpm and key because of course i have, and i am proud of it and also a little ashamed. '.repeat(1)
  + 'my worry is that i will quit after three weeks like i did with guitar and with pottery and with learning french. i think the difference this time is that i actually get a feeling when i watch someone mix, like my chest gets tight in a good way. i want to make a plan that keeps me going. maybe a ninety day plan, with small goals, like week one just learn the gear and loop a track, week two beatmatch two songs, week four record a ten minute mix. i also want to pick a name. i was thinking dj spreadsheet, which is funny but maybe too much, or something that sounds cooler. can you help me think of a name and also build the ninety day plan, and tell me honestly if i am being delusional. i can take it. i just want a real answer and not a pep talk, although a little pep talk is fine. '
  + 'also what should i do about the fact that my neighbors will hear me practicing. i live in an apartment with thin walls and i work from home two days a week, so i can practice during the day too but i need headphones that are good enough. what headphones do djs use and are they expensive. and what about the room, should i get a stand, a desk, a mat. i have a small desk right now that wobbles. i also have a lot of questions about how to record a set so that it sounds decent on soundcloud, do i need an audio interface, do i need to normalize levels, what is a limiter. i feel like i am asking everything at once and i should probably just start with the first step so please tell me what the very first step is and what i should do this weekend. thank you, and sorry for the huge message, i just needed to get it all out of my head and into words because it feels so much more real when i write it down. '
  + 'one more thing: if i do this, i want to do it in a way that does not wreck my life. i want to keep my job for now, keep my sleep schedule, and keep my relationships, because i know how these hobbies take over. so can you help me set boundaries, like no practice after ten pm, one night a week completely off, and a rule that i post even if the mix is not perfect. and what if after ninety days i am not good, how do i know whether to keep going or stop. i would like some kind of honest checkpoint so i am not just fooling myself.';
const LOG_PASTE = Array.from({ length: 460 }, (_, i) => `2026-03-${String(1 + (i % 28)).padStart(2, '0')}T${String(i % 24).padStart(2, '0')}:${String((i * 7) % 60).padStart(2, '0')}:${String((i * 13) % 60).padStart(2, '0')}Z ERROR worker-${i % 9} request failed status=500 path=/api/v1/items/${i} retry=${i % 4} msg=upstream timeout`).join('\n');

const FOLLOWUPS = [
  'ok but explain like im 5', 'can you make it shorter', 'pls just give me the code', 'bro why is it STILL broken',
  'thanks that helped a lot', 'wait that doesnt make sense', 'ok now do it again but better', 'that\'s wrong',
  'you said the opposite earlier', 'continue', 'can you give me a few more options', 'ok that works!! finally',
  'please be more specific', 'what if i dont have time for that', 'why does it do that', 'more',
  'hmm ok', 'thank you so much, genuinely', 'i tried that and it still doesnt work', 'why would you do it that way',
  'ok great. now rewrite it in a friendlier tone', 'WHY IS THIS NOT WORKING', 'lol ok that is actually good',
  'can you just fix it instead of explaining', 'am i overthinking this', 'what should i do next',
  'sorry i meant the second one', 'ok but what about the edge case where its empty',
  'stop adding comments to everything', 'give me the full file not snippets',
];
const SPICY = [
  'what the fuck is this error', 'this is bullshit it worked yesterday', 'BRO WHY IS IT STILL BROKEN', 'I TOLD YOU TO USE TYPESCRIPT',
  'dude it still crashes on line 40 again', 'ok damn that was actually smart', 'i beg you please just give me the code', 'this is the third time i am asking, same error again',
  'is it normal to cry over a spreadsheet', 'should i quit my job and become a goat farmer', 'my boss just replied all to the whole company what do i do', 'lets go it works!!!',
  'what should i eat for dinner, pick for me', 'sorry my bad i meant the other file', 'am i cooked for this exam',
  'why did you change the function name', 'pls pls pls', 'ok bestie you cooked',
];
const PASTE = 'Traceback (most recent call last):\n  File "app.py", line 88, in handler\n    result = await db.fetch(query)\nKeyError: \'total\'\n' + 'during handling of the above exception another exception occurred '.repeat(6);

const SENTENCES = [
  'Here is a clear way to think about it.', 'The key idea is to break the problem into smaller steps.', 'You will want to check the inputs first.',
  'A common pitfall here is forgetting to handle the empty case.', 'Start with the simplest version and iterate from there.',
  'This usually happens because the state changes between calls.', 'Consider the trade-offs before committing to one approach.',
  'It helps to write down what you actually want before you start.', 'Take a breath, this is more fixable than it feels.',
  'Let me know which option sounds closest and I can tailor it.', 'Many people run into the same issue at this stage.',
  'Try it with a small example and see what changes.', 'The second option is slightly more robust in practice.',
];
const CODE_BLOCKS = [
  '```python\nimport pandas as pd\n\ndf = pd.read_csv("data.csv")\ndf["month"] = pd.to_datetime(df["date"]).dt.month\nprint(df.groupby("month")["total"].sum())\n```',
  '```python\nasync def handler(request):\n    async with pool.acquire() as conn:\n        rows = await conn.fetch("select * from items")\n    return {"items": [dict(r) for r in rows]}\n```',
  '```js\nconst total = items.reduce((sum, i) => sum + i.price, 0);\nconsole.log(total);\n```',
];

function assistantReply(topic, long = false) {
  const n = long ? int(8, 14) : int(2, 6);
  const parts = Array.from({ length: n }, () => pick(SENTENCES));
  if (TOPICS[topic].code !== false && TOPICS[topic].code && chance(0.7)) parts.splice(int(1, parts.length), 0, '\n' + pick(CODE_BLOCKS) + '\n');
  return parts.join(' ');
}

// ---------- conversation script generation ----------
const MODELS_GPT = ['gpt-5', 'gpt-5', 'gpt-5', 'gpt-5-mini', 'gpt-5-mini', 'gpt-4o'];

/** A script is [{role, text}] with alternating user/assistant turns. */
function makeScript(topic) {
  const t = TOPICS[topic];
  const special = topic === 'texting' || topic === 'homework';
  const turns = special ? int(topic === 'homework' ? 6 : 2, topic === 'homework' ? 12 : 6) : int(1, chance(0.1) ? 22 : 8);
  const script = [];
  let thanksNext = false;
  for (let i = 0; i < turns; i++) {
    let user;
    if (i === 0) user = pick(t.first);
    else if (thanksNext && chance(0.45)) user = pick(THANKS);
    else if (special && chance(0.85)) user = pick(t.follow);
    else if (chance(RUDE_P)) user = pick(RUDE);
    else if (chance(0.18)) user = pick(SPICY);
    else if (t.emotional && chance(0.4)) user = pick(['i just feel so stupid', 'is it my fault', 'thank you for listening honestly', 'i dont want to feel like this anymore']);
    else user = pick(FOLLOWUPS);
    thanksNext = RUDE.includes(user);
    if (i === 1 && topic === 'python' && chance(0.3)) user = PASTE;
    if (i === 0 && chance(0.04)) user = 'x '.repeat(1600).trim(); // giant paste
    script.push({ role: 'user', text: user }, { role: 'assistant', text: assistantReply(topic, chance(0.2)) });
  }
  return script;
}

// ---------- timestamps ----------
const Y2026 = Date.UTC(2026, 0, 1);
const DAY = 86400000;
const HOUR_WEIGHTS = [3, 3, 3, 2, 1, 0.3, 0.3, 1, 2, 4, 5, 5, 5, 5, 6, 6, 6, 5, 5, 6, 7, 7, 6, 4];
function pickHour() {
  const total = HOUR_WEIGHTS.reduce((a, b) => a + b, 0);
  let r = rand() * total;
  for (let h = 0; h < 24; h++) { r -= HOUR_WEIGHTS[h]; if (r <= 0) return h; }
  return 21;
}
const STREAK_START = 61; // day of year; a 20-day daily streak (Mar 3 - Mar 22)
function convoStart(index, total) {
  if (index < 20) return Y2026 + (STREAK_START + index) * DAY + 15 * 3600000 + int(0, 59) * 60000; // mid-day UTC: same local day in most zones
  if (index >= total - 15) return Y2026 - int(1, 40) * DAY + pickHour() * 3600000; // a few 2025 convos for year filtering
  let day = int(0, 364);
  if (chance(0.2)) day = int(59, 89); // March spike
  if (chance(0.35)) { day += (2 - ((4 + day) % 7) + 7) % 7; if (day > 364) day -= 7; } // Tuesday skew (Jan 1 2026 = Thursday)
  return Y2026 + day * DAY + pickHour() * 3600000 + int(0, 59) * 60000;
}

// ---------- ChatGPT export ----------
function chatgptConversation(index, total) {
  const topic = topicFor(index);
  const script = makeScript(topic);
  if (index === 123) script[0].text = DJ_TEXT;
  if (index === 222) script[0].text = LOG_PASTE;
  const start = convoStart(index, total) / 1000;
  const model = pick(MODELS_GPT);
  const id = uuid();
  const mapping = {};
  const rootId = uuid();
  mapping[rootId] = { id: rootId, message: null, parent: null, children: [] };
  let parent = rootId;
  const sysId = uuid();
  mapping[sysId] = {
    id: sysId, parent, children: [],
    message: { id: sysId, author: { role: 'system' }, create_time: null, content: { content_type: 'text', parts: [''] }, metadata: { is_visually_hidden_from_conversation: true } },
  };
  mapping[parent].children.push(sysId);
  parent = sysId;

  let time = start;
  let leaf = parent;
  script.forEach((turn, i) => {
    time += turn.role === 'user' ? int(5, 120) : int(3, 40);
    const nodeId = uuid();
    const parts = [turn.text];
    if (turn.role === 'user' && i === 0 && chance(0.05)) parts.push({ content_type: 'image_asset_pointer', asset_pointer: 'file-service://x' });
    mapping[nodeId] = {
      id: nodeId, parent, children: [],
      message: {
        id: nodeId, author: { role: turn.role }, create_time: time, update_time: null,
        content: { content_type: parts.length > 1 ? 'multimodal_text' : 'text', parts },
        metadata: turn.role === 'assistant' ? { model_slug: model } : {},
      },
    };
    mapping[parent].children.push(nodeId);
    // Regeneration: an abandoned sibling answer branching off the same user message.
    if (turn.role === 'assistant' && chance(0.12)) {
      const altId = uuid();
      mapping[altId] = {
        id: altId, parent, children: [],
        message: { id: altId, author: { role: 'assistant' }, create_time: time + 1, content: { content_type: 'text', parts: [assistantReply(topic)] }, metadata: { model_slug: model } },
      };
      mapping[parent].children.push(altId);
    }
    // A tool message the parser must skip.
    if (turn.role === 'assistant' && chance(0.04)) {
      const toolId = uuid();
      mapping[toolId] = { id: toolId, parent: nodeId, children: [], message: { id: toolId, author: { role: 'tool' }, create_time: time + 2, content: { content_type: 'text', parts: ['tool output'] }, metadata: {} } };
      mapping[nodeId].children.push(toolId);
      parent = toolId;
    } else {
      parent = nodeId;
    }
    leaf = parent;
  });

  const conv = {
    id, conversation_id: id, title: pick(TOPICS[topic].titles), create_time: start, update_time: time,
    mapping, current_node: leaf,
  };
  if (index % 80 === 7) delete conv.current_node; // exercise the no-current_node fallback
  return { conv, userMessages: script.filter((t) => t.role === 'user').length };
}

// ---------- Claude export ----------
function claudeConversation(index, total) {
  const topic = topicFor(index);
  const script = makeScript(topic);
  let time = convoStart(index * 2 + 3, total * 2) ;
  const start = time;
  const messages = [];
  let parentUuid = '00000000-0000-4000-8000-000000000000';
  for (const turn of script) {
    time += turn.role === 'user' ? int(5, 120) * 1000 : int(3, 40) * 1000;
    const iso = new Date(time).toISOString();
    const useContentOnly = turn.role === 'assistant' && chance(0.3);
    const id = uuid();
    // A retried answer: an extra assistant sibling sharing the same parent (a Claude "branch").
    if (turn.role === 'assistant' && chance(0.06)) {
      const alt = assistantReply(topic);
      messages.push({ uuid: uuid(), sender: 'assistant', text: alt, content: [{ type: 'text', text: alt }], created_at: iso, updated_at: iso, parent_message_uuid: parentUuid, attachments: [], files: [] });
    }
    messages.push({
      uuid: id, sender: turn.role === 'user' ? 'human' : 'assistant',
      text: useContentOnly ? '' : turn.text,
      content: [{ type: 'text', text: turn.text }],
      created_at: iso, updated_at: iso, parent_message_uuid: parentUuid, attachments: [], files: [],
    });
    parentUuid = id;
  }
  return {
    conv: {
      uuid: uuid(), name: pick(TOPICS[topic].titles), created_at: new Date(start).toISOString(),
      updated_at: new Date(time).toISOString(), account: { uuid: uuid() }, chat_messages: messages,
    },
    userMessages: script.filter((t) => t.role === 'user').length,
  };
}

// ---------- Gemini MyActivity ----------
function geminiActivity() {
  const records = [];
  let prompts = 0;
  let sessions = 0;
  for (let s = 0; s < 90; s++) {
    sessions++;
    let t = Y2026 + int(0, 364) * DAY + pickHour() * 3600000 + int(0, 59) * 60000 + s * 7000; // s*7s keeps sessions distinct
    const n = Math.min(int(1, 6), 300 - prompts);
    const topic = pick(TOPIC_KEYS);
    for (let i = 0; i < n; i++) {
      const prompt = i === 0 ? pick(TOPICS[topic].first) : chance(0.2) ? pick(SPICY) : pick(FOLLOWUPS);
      records.push({
        header: 'Gemini Apps', title: `${chance(0.85) ? 'Prompted' : 'Asked'} ${prompt}`, time: new Date(t).toISOString(),
        products: ['Gemini Apps'], activityControls: ['Gemini Apps Activity'],
        safeHtmlItem: [{ html: `<p>${assistantReply(topic)}</p><ul><li>${pick(SENTENCES)}</li><li>${pick(SENTENCES)}</li></ul>` }],
      });
      prompts++;
      t += int(1, 10) * 60000 + int(0, 59) * 1000;
    }
    if (chance(0.25)) {
      records.push({ header: 'Gemini Apps', title: 'Used an Extension', time: new Date(t).toISOString(), products: ['Gemini Apps'] });
      records.push({ header: 'Gemini Apps', title: 'Gave feedback', time: new Date(t + 1000).toISOString(), products: ['Gemini Apps'] });
    }
  }
  // Pad to 300 prompts in one extra long session if short.
  while (prompts < 300) {
    const t = Y2026 + 200 * DAY + prompts * 60000;
    records.push({ header: 'Gemini Apps', title: `Prompted ${pick(FOLLOWUPS)}`, time: new Date(t).toISOString(), products: ['Gemini Apps'], safeHtmlItem: [{ html: `<p>${pick(SENTENCES)}</p>` }] });
    prompts++;
  }
  records.push({ header: 'Search', title: 'Searched for weather in tokyo', time: new Date(Y2026).toISOString(), products: ['Search'] });
  records.sort((a, b) => (a.time < b.time ? 1 : -1)); // Takeout is newest first
  return { records, prompts };
}

// ---------- AI Studio ----------
function aiStudioFile(topic, turns) {
  const chunks = [];
  for (let i = 0; i < turns; i++) {
    chunks.push({ role: 'user', text: i === 0 ? pick(TOPICS[topic].first) : pick(FOLLOWUPS), tokenCount: 20 });
    if (chance(0.5)) chunks.push({ role: 'model', text: 'Thinking about the request...', isThought: true });
    chunks.push({ role: 'model', text: assistantReply(topic), tokenCount: 120 });
  }
  return {
    runSettings: { model: 'models/gemini-2.5-pro', temperature: 1 },
    systemInstruction: {},
    chunkedPrompt: { chunks, pendingInputs: [{ text: '', role: 'user' }] },
  };
}

// ---------- write everything ----------
const GPT_COUNT = 400;
const CLAUDE_COUNT = 150;
const expected = { chatgpt: { conversations: GPT_COUNT, userMessages: 0 }, claude: { conversations: CLAUDE_COUNT, userMessages: 0 } };

const gpt = Array.from({ length: GPT_COUNT }, (_, i) => chatgptConversation(i, GPT_COUNT));
expected.chatgpt.userMessages = gpt.reduce((n, c) => n + c.userMessages, 0);
expected.chatgpt.streakDays = 20;
writeFileSync(join(OUT, 'chatgpt-conversations.json'), JSON.stringify(gpt.map((c) => c.conv)));

const claude = Array.from({ length: CLAUDE_COUNT }, (_, i) => claudeConversation(i, CLAUDE_COUNT));
expected.claude.userMessages = claude.reduce((n, c) => n + c.userMessages, 0);
writeFileSync(join(OUT, 'claude-conversations.json'), JSON.stringify(claude.map((c) => c.conv)));

const gem = geminiActivity();
expected.gemini = { prompts: gem.prompts };
writeFileSync(join(OUT, 'gemini-MyActivity.json'), JSON.stringify(gem.records));

writeFileSync(join(OUT, 'aistudio-trip-planner'), JSON.stringify(aiStudioFile('japan', 4)));
writeFileSync(join(OUT, 'aistudio-sql-helper'), JSON.stringify(aiStudioFile('python', 3)));
writeFileSync(join(OUT, 'aistudio-story-ideas'), JSON.stringify(aiStudioFile('novel', 5)));
expected.aistudio = { conversations: 3 };

writeFileSync(join(OUT, 'expected.json'), JSON.stringify(expected, null, 2));

// Zip the ChatGPT export as it would arrive from OpenAI (conversations.json inside a zip).
try {
  const stage = join(OUT, '_zipstage');
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage);
  writeFileSync(join(stage, 'conversations.json'), JSON.stringify(gpt.map((c) => c.conv)));
  writeFileSync(join(stage, 'user.json'), JSON.stringify({ id: 'user-fixture', email: 'fixture@example.com' }));
  rmSync(join(OUT, 'chatgpt-export.zip'), { force: true });
  execFileSync('zip', ['-q', '-j', join(OUT, 'chatgpt-export.zip'), join(stage, 'conversations.json'), join(stage, 'user.json')]);
  rmSync(stage, { recursive: true, force: true });
} catch {
  console.warn('zip CLI unavailable; skipped chatgpt-export.zip');
}
console.log('fixtures written to', OUT, JSON.stringify(expected));
