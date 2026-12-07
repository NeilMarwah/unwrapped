// Parsers: turn ChatGPT / Claude / Gemini / AI Studio exports into normalized Conversations.
// Every parse function returns { conversations, warnings } and never throws on bad records.

const SOURCES = ['chatgpt', 'claude', 'gemini', 'aistudio'];
const GEMINI_SESSION_GAP_MS = 30 * 60 * 1000;

// ---------- small helpers ----------

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : '');

/** Seconds-epoch number -> ms, or null. */
function secToMs(v) {
  return typeof v === 'number' && isFinite(v) && v > 0 ? Math.round(v * 1000) : null;
}

/** ISO string (or ms number) -> ms, or null. */
function isoToMs(v) {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return isNaN(t) ? null : t;
}

/** Most frequent non-empty value in an array, or null. */
function mostCommon(values) {
  const counts = new Map();
  let best = null;
  let bestN = 0;
  for (const v of values) {
    if (!v) continue;
    const n = (counts.get(v) || 0) + 1;
    counts.set(v, n);
    if (n > bestN) { best = v; bestN = n; }
  }
  return best;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Regex-based HTML -> plain text (works without a DOM). */
export function stripHtml(html) {
  return str(html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function truncate(s, n) {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
}

// ---------- ChatGPT ----------

/** Plain text of a ChatGPT message's content (strings in parts only; images etc. skipped). */
function chatgptText(content) {
  if (!isObj(content)) return '';
  if (Array.isArray(content.parts)) {
    return content.parts.filter((p) => typeof p === 'string').join('\n').trim();
  }
  return typeof content.text === 'string' && content.content_type === 'text' ? content.text.trim() : '';
}

/** Pick the active leaf: current_node, else the leaf with the latest create_time. */
function chatgptLeaf(mapping, currentNode) {
  if (currentNode && mapping[currentNode]) return currentNode;
  let best = null;
  let bestTime = -Infinity;
  for (const id in mapping) {
    const node = mapping[id];
    if (!node || (Array.isArray(node.children) && node.children.length)) continue;
    const t = typeof node.message?.create_time === 'number' ? node.message.create_time : 0;
    if (t >= bestTime) { best = id; bestTime = t; }
  }
  return best;
}

function parseChatGPTConversation(raw) {
  const mapping = isObj(raw.mapping) ? raw.mapping : {};
  let branches = 0;
  for (const id in mapping) {
    const kids = mapping[id]?.children;
    if (Array.isArray(kids) && kids.length > 1) branches += kids.length - 1;
  }

  // Walk leaf -> root along parents (cycle-safe), then reverse.
  const path = [];
  const seen = new Set();
  let cursor = chatgptLeaf(mapping, raw.current_node);
  while (cursor && mapping[cursor] && !seen.has(cursor)) {
    seen.add(cursor);
    path.push(mapping[cursor]);
    cursor = mapping[cursor].parent;
  }
  path.reverse();

  const messages = [];
  const models = [];
  for (const node of path) {
    const msg = node.message;
    const role = msg?.author?.role;
    if ((role !== 'user' && role !== 'assistant') || msg.metadata?.is_visually_hidden_from_conversation) continue;
    const text = chatgptText(msg.content);
    if (!text) continue;
    messages.push({ role, text, ts: secToMs(msg.create_time) });
    if (role === 'assistant') models.push(str(msg.metadata?.model_slug));
  }
  if (!messages.length) return null;

  const firstTs = messages.find((m) => m.ts)?.ts ?? null;
  const lastTs = [...messages].reverse().find((m) => m.ts)?.ts ?? null;
  const createdAt = secToMs(raw.create_time) ?? firstTs ?? 0;
  return {
    id: `chatgpt:${raw.id || raw.conversation_id}`,
    source: 'chatgpt',
    title: str(raw.title).trim() || 'Untitled',
    createdAt,
    updatedAt: secToMs(raw.update_time) ?? lastTs ?? createdAt,
    model: mostCommon(models),
    branches,
    messages,
  };
}

export function parseChatGPT(json) {
  const list = Array.isArray(json) ? json : Array.isArray(json?.conversations) ? json.conversations : [];
  return parseList(list, 'ChatGPT', (raw) => (raw.id || raw.conversation_id) ? parseChatGPTConversation(raw) : null);
}

// ---------- Claude ----------

function claudeText(m) {
  const text = str(m.text).trim();
  if (text) return text;
  if (!Array.isArray(m.content)) return '';
  return m.content
    .filter((c) => isObj(c) && c.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text)
    .join('\n')
    .trim();
}

function parseClaudeConversation(raw) {
  const messages = [];
  // Newer exports carry parent_message_uuid: two messages sharing a parent = a retry/edit branch.
  const siblings = new Map();
  for (const m of Array.isArray(raw.chat_messages) ? raw.chat_messages : []) {
    if (!isObj(m)) continue;
    const role = m.sender === 'human' ? 'user' : m.sender === 'assistant' ? 'assistant' : null;
    const text = claudeText(m);
    if (role && text) messages.push({ role, text, ts: isoToMs(m.created_at) });
    if (typeof m.parent_message_uuid === 'string' && m.parent_message_uuid) {
      siblings.set(m.parent_message_uuid, (siblings.get(m.parent_message_uuid) || 0) + 1);
    }
  }
  if (!messages.length) return null;
  let branches = 0;
  for (const n of siblings.values()) if (n > 1) branches += n - 1;
  const createdAt = isoToMs(raw.created_at) ?? messages.find((m) => m.ts)?.ts ?? 0;
  return {
    id: `claude:${raw.uuid}`,
    source: 'claude',
    title: str(raw.name).trim() || 'Untitled',
    createdAt,
    updatedAt: isoToMs(raw.updated_at) ?? messages[messages.length - 1].ts ?? createdAt,
    model: str(raw.model) || null,
    branches,
    messages,
  };
}

export function parseClaude(json) {
  const list = Array.isArray(json) ? json : Array.isArray(json?.conversations) ? json.conversations : [];
  return parseList(list, 'Claude', (raw) => (raw.uuid ? parseClaudeConversation(raw) : null));
}

/** Shared loop: parse each record, isolate failures into warnings, dedupe by id. */
function parseList(list, label, parseOne) {
  const byId = new Map();
  const warnings = [];
  let failed = 0;
  for (const raw of list) {
    if (!isObj(raw)) continue;
    try {
      const conv = parseOne(raw);
      if (conv && !byId.has(conv.id)) byId.set(conv.id, conv);
    } catch (err) {
      if (++failed <= 5) warnings.push(`${label}: skipped a conversation (${err.message})`);
    }
  }
  if (failed > 5) warnings.push(`${label}: ${failed} conversations could not be parsed in total`);
  return { conversations: [...byId.values()], warnings };
}

// ---------- Gemini (Takeout MyActivity.json) ----------

const GEMINI_PROMPT_PREFIX = /^(?:Prompted|Asked Gemini|Asked|Searched for|Said|Told Gemini|Sent)\s+/i;

const isGeminiRecord = (r) =>
  isObj(r) &&
  (/gemini|bard/i.test(str(r.header)) ||
    (Array.isArray(r.products) && r.products.some((p) => /gemini|bard/i.test(str(p)))));

/** One Gemini record -> { prompt, response, ts } or null when it is not a prompt. */
function geminiPrompt(rec) {
  const ts = isoToMs(rec.time);
  const title = str(rec.title).replace(/ /g, ' ').trim();
  if (ts === null || !GEMINI_PROMPT_PREFIX.test(title)) return null;
  const prompt = title.replace(GEMINI_PROMPT_PREFIX, '').trim();
  if (!prompt) return null;
  const response = Array.isArray(rec.safeHtmlItem)
    ? rec.safeHtmlItem.map((i) => stripHtml(i?.html)).filter(Boolean).join('\n\n')
    : '';
  return { prompt, response, ts };
}

export function parseGeminiActivity(json) {
  const warnings = [];
  const prompts = [];
  for (const rec of Array.isArray(json) ? json : []) {
    if (!isGeminiRecord(rec)) continue;
    try {
      const p = geminiPrompt(rec);
      if (p) prompts.push(p);
    } catch (err) {
      warnings.push(`Gemini: skipped an activity record (${err.message})`);
    }
  }
  prompts.sort((a, b) => a.ts - b.ts);

  // Sessionize: a gap of more than 30 minutes starts a new conversation.
  const sessions = [];
  for (const p of prompts) {
    const last = sessions[sessions.length - 1];
    if (last && p.ts - last[last.length - 1].ts <= GEMINI_SESSION_GAP_MS) last.push(p);
    else sessions.push([p]);
  }

  const byId = new Map();
  for (const s of sessions) {
    const messages = [];
    for (const p of s) {
      messages.push({ role: 'user', text: p.prompt, ts: p.ts });
      if (p.response) messages.push({ role: 'assistant', text: p.response, ts: p.ts });
    }
    const id = `gemini:${s[0].ts}`;
    byId.set(id, {
      id,
      source: 'gemini',
      title: truncate(s[0].prompt, 60),
      createdAt: s[0].ts,
      updatedAt: s[s.length - 1].ts,
      model: null,
      branches: 0,
      messages,
    });
  }
  return { conversations: [...byId.values()], warnings };
}

// ---------- AI Studio ----------

export function parseAIStudio(json, name = '', lastModified = 0) {
  const warnings = [];
  const chunks = json?.chunkedPrompt?.chunks;
  if (!Array.isArray(chunks)) return { conversations: [], warnings };

  const base = str(name).split('/').pop().replace(/\.json$/i, '').trim();
  const ts = isoToMs(json.createTime) ?? (lastModified || null);
  const messages = [];
  for (const c of chunks) {
    if (!isObj(c) || c.isThought) continue;
    const role = c.role === 'user' ? 'user' : c.role === 'model' ? 'assistant' : null;
    const text = str(c.text).trim();
    if (role && text) messages.push({ role, text, ts });
  }
  if (!messages.length) return { conversations: [], warnings };

  const createdAt = ts ?? 0;
  const model = str(json.runSettings?.model).replace(/^models\//, '') || null;
  return {
    conversations: [{
      id: `aistudio:${base || createdAt}`,
      source: 'aistudio',
      title: base || truncate(messages[0].text, 60),
      createdAt,
      updatedAt: createdAt,
      model,
      branches: 0,
      messages,
    }],
    warnings,
  };
}

// ---------- detection ----------

/** Identify the export shape of parsed JSON; returns a source name or null. */
export function detectSource(json) {
  if (isObj(json)) return isObj(json.chunkedPrompt) || Array.isArray(json.chunkedPrompt?.chunks) ? 'aistudio' : null;
  if (!Array.isArray(json)) return null;
  for (const rec of json.slice(0, 200)) {
    if (!isObj(rec)) continue;
    if (isObj(rec.mapping)) return 'chatgpt';
    if (Array.isArray(rec.chat_messages)) return 'claude';
    if (isGeminiRecord(rec)) return 'gemini';
  }
  return null;
}

/** Detect the format by shape and parse. Returns { source, conversations, warnings } (source null if unknown). */
export function detectAndParse(json, name = '', lastModified = 0) {
  const source = detectSource(json);
  switch (source) {
    case 'chatgpt': return { source, ...parseChatGPT(json) };
    case 'claude': return { source, ...parseClaude(json) };
    case 'gemini': return { source, ...parseGeminiActivity(json) };
    case 'aistudio': return { source, ...parseAIStudio(json, name, lastModified) };
    default: return { source: null, conversations: [], warnings: [] };
  }
}

async function viaScavenge(input, name, lastModified) {
  try {
    const mod = await import('./scavenge.js'); // optional module
    const r = await mod.scavenge(input, { name, lastModified });
    if (r && Array.isArray(r.conversations) && r.conversations.length) return r;
  } catch { /* scavenge.js missing or failed: ignore */ }
  return null;
}

/**
 * Like detectAndParse, but when shape detection fails falls back to ./scavenge.js (optional).
 * `input` is parsed JSON or raw text. Returns { source, conversations, warnings, format?, confidence? }.
 */
export async function detectAndParseAsync(input, name = '', lastModified = 0) {
  if (input && typeof input === 'object') {
    const res = detectAndParse(input, name, lastModified);
    if (res.source) return { ...res, format: `${res.source}-json`, confidence: 1 };
  }
  const r = await viaScavenge(input, name, lastModified);
  if (r) return { source: r.source || r.conversations[0].source, conversations: r.conversations, warnings: r.warnings || [], format: r.format, confidence: r.confidence };
  return { source: null, conversations: [], warnings: [] };
}

// ---------- file handling ----------

// Files inside exports that are JSON but never chat history.
const IGNORED_ENTRY = /(^|\/)(__MACOSX|\.DS_Store)|\.(png|jpe?g|gif|webp|mp3|wav|mp4|pdf|csv)$/i;

function readTextFile(file) {
  return typeof file.text === 'function' ? file.text() : Promise.resolve(String(file));
}

/** Parse JSON text and feed it to detectAndParse; non-JSON content is silently ignored. */
async function parseText(text, name, lastModified, acc) {
  let res;
  if (/\.(html?|md|markdown|txt|jsonl)$/i.test(name)) {
    // Gemini MyActivity.html, ChatGPT chat.html, markdown/plain transcripts: scavenge is the preferred path.
    const r = await viaScavenge(text, name, lastModified);
    res = r ? { source: r.source, conversations: r.conversations, warnings: r.warnings || [], format: r.format, confidence: r.confidence } : { source: null };
  } else {
    let input = text;
    try { input = JSON.parse(text); } catch { /* not JSON: scavenge handles raw text */ }
    res = await detectAndParseAsync(input, name, lastModified);
    if (!res.source && typeof input !== 'string') {
      const r = await viaScavenge(text, name, lastModified);
      if (r) res = { source: r.source, conversations: r.conversations, warnings: r.warnings || [], format: r.format, confidence: r.confidence };
    }
  }
  if (!res.source) return;
  acc.warnings.push(...res.warnings);
  acc.formats.push({ file: name, format: res.format || `${res.source}-json`, source: res.source, confidence: res.confidence ?? 1, chats: res.conversations.length });
  if ((res.confidence ?? 1) < 0.7) acc.warnings.push(`${name}: format "${res.format}" recognized with low confidence (${res.confidence}); best guess for ${res.conversations.length} chats`);
  for (const conv of res.conversations) {
    if (!acc.byId.has(conv.id)) acc.byId.set(conv.id, conv);
  }
}

async function parseZip(file, acc) {
  const JSZip = globalThis.JSZip;
  if (!JSZip) {
    acc.warnings.push(`${file.name}: JSZip is not loaded, cannot open zip files`);
    return;
  }
  let zip;
  try {
    zip = await JSZip.loadAsync(typeof file.arrayBuffer === 'function' ? await file.arrayBuffer() : file);
  } catch (err) {
    acc.warnings.push(`${file.name}: could not open zip (${err.message})`);
    return;
  }
  // Sequential on purpose: one big conversations.json in memory at a time.
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || IGNORED_ENTRY.test(entry.name)) continue;
    try {
      const text = await entry.async('string');
      await parseText(text, entry.name, entry.date ? entry.date.getTime() : 0, acc);
    } catch (err) {
      acc.warnings.push(`${file.name}/${entry.name}: unreadable (${err.message})`);
    }
  }
}

/** Parse uploaded files (zip, json or extensionless) into deduped conversations. */
export async function parseFiles(fileList) {
  const acc = { byId: new Map(), warnings: [], formats: [] };
  for (const file of Array.from(fileList || [])) {
    const name = str(file.name);
    try {
      if (/\.zip$/i.test(name)) await parseZip(file, acc);
      else if (!IGNORED_ENTRY.test(name)) await parseText(await readTextFile(file), name, file.lastModified || 0, acc);
    } catch (err) {
      acc.warnings.push(`${name}: could not be read (${err.message})`);
    }
  }
  const conversations = [...acc.byId.values()];
  const detected = Object.fromEntries(SOURCES.map((s) => [s, 0]));
  for (const c of conversations) detected[c.source] = (detected[c.source] || 0) + 1;
  detected.formats = acc.formats;
  if (!conversations.length) acc.warnings.push('No supported chat history was found in the uploaded files.');
  return { conversations, warnings: acc.warnings, detected };
}
