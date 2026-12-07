// Format scavenging: best-effort extraction of chats from every known (and unknown) export variant.
//
// RESEARCH NOTES (what the formats look like; sources in brackets)
// ---------------------------------------------------------------
// ChatGPT conversations.json / conversations-000.json ...  (large exports are split into numbered files)
//   Array of {id|conversation_id, title, create_time (unix seconds, float), update_time, current_node,
//   default_model_slug, mapping:{nodeId:{id,parent,children[],message:{author:{role},recipient,create_time,
//   content:{content_type,...},metadata:{model_slug,is_visually_hidden_from_conversation,...}}}}}.
//   content_type variants [https://difegam.github.io/chatgpt-to-markdown/reference/data-models,
//   https://difegam.github.io/chatgpt-to-markdown/explanation/export-format]:
//     text{parts:[str]} | multimodal_text{parts:[str|{content_type:'image_asset_pointer',asset_pointer,...}|
//     {content_type:'audio_transcription',text}]} | code{language,text} (assistant tool call, recipient='python')
//     | execution_output{text} (role tool) | tether_quote{domain,url,title,text} (role tool)
//     | tether_browsing_display (tool placeholder) | thoughts{thoughts:[{content,summary}]} | reasoning_recap
//     ("Thought for N seconds" placeholder) | user_editable_context (custom instructions, role user)
//     | system_error{name,text} | sonic_webpage | computer_output | unknown "fallback" types with extra keys.
//   Active branch = walk parent links from current_node; siblings = edits/regenerations.
//   chat.html (newer exports): self-contained page; the whole history sits in one very long line
//   `var jsonData = [ ...conversations... ];` (+ an `assetsJson` map) rendered client-side
//   [https://community.openai.com/t/decoding-exported-data-by-parsing-conversations-json-and-or-chat-html/403144 -
//   the thread notes a "really long line of json data" and that the format changed over time].
//   Third party: pionxzh/chatgpt-exporter [https://github.com/pionxzh/chatgpt-exporter]: JSON = the raw backend
//   conversation object ({title,create_time,update_time,mapping,current_node,...}, or an array for "export all");
//   text/markdown = "You:"/"ChatGPT:" labels (markdown uses `#### You:` headings after a YAML front matter with
//   title/source[/c/<id> url]/author/create_time). ChatGPT's own "copy" gives "You said:" / "ChatGPT said:".
// Claude conversations.json  [https://docs.rs/pond-db/0.3.2/src/pond/adapter/claude_ai_export.rs.html,
//   https://tomzxcode.github.io/llm-conversations-viewer/docs/formats]
//   Array of {uuid,name,summary,created_at,updated_at,account:{uuid},chat_messages:[{uuid,sender:'human'|'assistant',
//   text,content:[{type:'text',text}|{type:'thinking',thinking}|{type:'tool_use',name,input}|
//   {type:'tool_result',content}|{type:'token_budget'}],created_at,updated_at,attachments:[{file_name,
//   extracted_content}],files, parent_message_uuid}]}. Human messages made only of tool_result blocks are noise.
// Google Takeout "Gemini Apps" MyActivity [https://developers.google.com/data-portability/schema-reference/my_activity,
//   https://support.google.com/gemini/answer/16920332]
//   JSON: [{header:'Gemini Apps',title:'Prompted <text>' (nbsp after the verb),time:ISO,products:['Gemini Apps'],
//   safeHtmlItem:[{html}] (response),subtitles,details,description,activityControls,attachedFiles}].
//   HTML (the DEFAULT format) uses the common Takeout "material design lite" markup (seen in third-party YouTube/Search
//   takeout parsers, e.g. https://gist.github.com/hmelenok/60f194b1dc70a73c67acb7d718c57c58):
//   <div class="outer-cell mdl-cell mdl-cell--12-col mdl-shadow--2dp"><div class="mdl-grid">
//     <div class="header-cell ..."><p class="mdl-typography--title">Gemini Apps<br></p></div>
//     <div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1">Prompted&nbsp;PROMPT<br>Dec 5, 2025,
//       10:12:03 PM EST<br><p>RESPONSE html</p></div>
//     <div class="content-cell ... mdl-typography--text-right"></div>
//     <div class="content-cell ... mdl-typography--caption"><b>Products:</b><br>&emsp;Gemini Apps<br>...</div>
//   </div></div>. Dates are localized text ("5 Dec 2025, 22:12:03 GMT", "5. Dez. 2025, ..."), verbs are localized.
//   NOTE: the exact HTML was not available as a fetched real sample; the layout above is from the shared Takeout
//   template and is parsed defensively (first content-cell = verb+prompt, date line, response).
// Google AI Studio (Drive "Google AI Studio" folder, extensionless JSON)
//   {runSettings:{model:'models/gemini-...',temperature,...},systemInstruction,chunkedPrompt:{chunks:[{text,role:
//   'user'|'model',tokenCount,isThought?,parts?:[{text,thought?}]} | {driveDocument|inlineImage...}],pendingInputs}}.
//   Legacy/exported shapes: {contents:[{role,parts:[{text}]}]} (Gemini API style). No timestamps -> file lastModified.
//   (Not documented publicly; shape from community reports and the existing fixtures in this repo.)
//
// Design: everything is string/JSON based (no DOM) so it also works in Node and on 100MB+ inputs: no regexes run
// over whole documents, HTML records are processed one at a time with indexOf, JSON structures are walked iteratively
// where they can be huge. scavenge() never throws.

const MAX_WARN = 12;
const GAP_MS = 30 * 60 * 1000;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';

// ---------------------------------------------------------------- helpers

export function hash(s) {
  let h1 = 0x811c9dc5, h2 = 5381;
  const str = String(s);
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = (Math.imul(h2, 33) + c) >>> 0;
  }
  return h1.toString(36) + h2.toString(36);
}

/** seconds | ms | µs | ISO | numeric string | {seconds} -> ms epoch or null. */
export function toMs(v) {
  if (v === null || v === undefined || v === '') return null;
  if (isObj(v) && typeof v.seconds === 'number') return Math.round(v.seconds * 1000);
  if (isStr(v)) {
    const t = v.trim();
    if (/^\d+(\.\d+)?$/.test(t)) v = Number(t);
    else { const p = Date.parse(t); return isNaN(p) ? null : p; }
  }
  if (typeof v === 'number' && isFinite(v) && v > 0) {
    if (v < 1e11) return Math.round(v * 1000);
    if (v < 1e14) return Math.round(v);
    if (v < 1e17) return Math.round(v / 1000);
    return Math.round(v / 1e6);
  }
  return null;
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', emsp: ' ', ensp: ' ', thinsp: ' ', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

/** HTML -> text without a DOM. Keeps U+00A0 for &nbsp; (callers normalize). */
export function htmlToText(html) {
  if (!isStr(html) || !html) return '';
  let s = html;
  if (s.indexOf('<') >= 0) {
    s = s.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|pre|blockquote)\s*>/gi, '\n')
      .replace(/<li\b[^>]*>/gi, '- ')
      .replace(/<[^>]*>/g, '');
  }
  if (s.indexOf('&') >= 0) {
    s = s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
      }
      return ENT[e.toLowerCase()] ?? m;
    });
  }
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
const plain = (s) => s.replace(/[  ]/g, ' ');

function truncate(s, n) {
  const t = String(s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
}

function mostCommon(values) {
  const c = new Map();
  let best = null, bn = 0;
  for (const v of values) {
    if (!v) continue;
    const n = (c.get(v) || 0) + 1;
    c.set(v, n);
    if (n > bn) { best = v; bn = n; }
  }
  return best;
}

/** Build a Conversation (or null when no messages). */
function mkConv(source, idPart, title, rawMsgs, o = {}) {
  const messages = [];
  for (const m of rawMsgs) {
    const text = isStr(m.text) ? m.text.trim() : '';
    if (!text || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const prev = messages[messages.length - 1];
    if (o.mergeAssistant && prev && prev.role === 'assistant' && m.role === 'assistant') {
      prev.text += '\n\n' + text;
      continue;
    }
    messages.push({ role: m.role, text, ts: m.ts ?? null });
  }
  if (!messages.length) return null;
  const firstTs = messages.find((m) => m.ts)?.ts ?? null;
  const lastTs = [...messages].reverse().find((m) => m.ts)?.ts ?? null;
  const createdAt = o.createdAt ?? firstTs ?? o.lastModified ?? 0;
  const t = (isStr(title) && title.trim()) || truncate(messages[0].text, 60) || 'Untitled';
  return {
    id: `${source}:${idPart || hash(t + '|' + (firstTs ?? createdAt))}`,
    source,
    title: t.trim(),
    createdAt,
    updatedAt: o.updatedAt ?? lastTs ?? createdAt,
    model: o.model || null,
    branches: o.branches || 0,
    messages,
  };
}

// ---------------------------------------------------------------- ChatGPT

const CHATGPT_SKIP_CT = new Set(['thoughts', 'reasoning_recap', 'user_editable_context', 'model_editable_context',
  'tether_quote', 'tether_browsing_display', 'system_error', 'execution_output', 'computer_output', 'sonic_webpage',
  'app_pairing_content', 'multimodal_text_placeholder']);

function chatgptMsgText(msg, role) {
  const c = msg.content;
  if (!isObj(c)) return '';
  const ct = c.content_type;
  if (CHATGPT_SKIP_CT.has(ct)) return '';
  if (msg.recipient && msg.recipient !== 'all') return ''; // tool call, not user-visible prose
  if (ct === 'code') {
    if (role !== 'assistant' || !isStr(c.text)) return '';
    const lang = c.language && c.language !== 'unknown' ? c.language : '';
    return '```' + lang + '\n' + c.text + '\n```';
  }
  if (Array.isArray(c.parts)) {
    const out = [];
    for (const p of c.parts) {
      if (isStr(p)) out.push(p);
      else if (isObj(p) && p.content_type === 'audio_transcription' && isStr(p.text)) out.push(p.text);
    }
    return out.join('\n').trim();
  }
  if (isStr(c.text) && (ct === 'text' || ct === undefined)) return c.text.trim();
  return '';
}

function chatgptLeaf(mapping, cur) {
  if (cur && mapping[cur]) return cur;
  let best = null, bt = -Infinity;
  for (const id in mapping) {
    const n = mapping[id];
    if (!n || (Array.isArray(n.children) && n.children.length)) continue;
    const t = typeof n.message?.create_time === 'number' ? n.message.create_time : 0;
    if (t >= bt) { best = id; bt = t; }
  }
  return best;
}

export function chatgptConversation(raw, lastModified = 0) {
  const mapping = isObj(raw.mapping) ? raw.mapping : {};
  let branches = 0;
  for (const id in mapping) {
    const k = mapping[id]?.children;
    if (Array.isArray(k) && k.length > 1) branches += k.length - 1;
  }
  const path = [];
  const seen = new Set();
  let cur = chatgptLeaf(mapping, raw.current_node);
  while (cur && mapping[cur] && !seen.has(cur)) { seen.add(cur); path.push(mapping[cur]); cur = mapping[cur].parent; }
  path.reverse();
  const msgs = [];
  const models = [];
  for (const node of path) {
    const m = node?.message;
    const role = m?.author?.role;
    if ((role !== 'user' && role !== 'assistant') || !m) continue;
    if (m.metadata?.is_visually_hidden_from_conversation || m.metadata?.is_user_system_message) continue;
    const text = chatgptMsgText(m, role);
    if (!text) continue;
    msgs.push({ role, text, ts: toMs(m.create_time) });
    if (role === 'assistant' && m.metadata?.model_slug) models.push(m.metadata.model_slug);
  }
  return mkConv('chatgpt', raw.id || raw.conversation_id || raw.conversation_template_id || '', raw.title, msgs, {
    mergeAssistant: true, branches, lastModified,
    createdAt: toMs(raw.create_time), updatedAt: toMs(raw.update_time),
    model: mostCommon(models) || raw.default_model_slug || null,
  });
}

// ---------------------------------------------------------------- Claude

function claudeText(m) {
  if (isStr(m.text) && m.text.trim()) return m.text.trim();
  if (!Array.isArray(m.content)) return '';
  return m.content.filter((b) => isObj(b) && b.type === 'text' && isStr(b.text)).map((b) => b.text).join('\n').trim();
}

export function claudeConversation(raw, lastModified = 0) {
  let list = (Array.isArray(raw.chat_messages) ? raw.chat_messages : []).filter(isObj);
  let branches = 0;
  if (list.some((m) => m.parent_message_uuid)) {
    const kids = new Map();
    const byId = new Map();
    for (const m of list) {
      byId.set(m.uuid, m);
      kids.set(m.parent_message_uuid, (kids.get(m.parent_message_uuid) || 0) + 1);
    }
    for (const [p, n] of kids) if (n > 1 && byId.has(p)) branches += n - 1;
    if (branches) { // follow the active branch: from the last message up through parents
      const path = [];
      const seen = new Set();
      let cur = list[list.length - 1];
      while (cur && !seen.has(cur.uuid)) { seen.add(cur.uuid); path.push(cur); cur = byId.get(cur.parent_message_uuid); }
      if (path.length) list = path.reverse();
    }
  }
  const msgs = [];
  for (const m of list) {
    const role = m.sender === 'human' ? 'user' : m.sender === 'assistant' ? 'assistant' : null;
    if (role) msgs.push({ role, text: claudeText(m), ts: toMs(m.created_at) });
  }
  return mkConv('claude', raw.uuid || '', raw.name, msgs, {
    branches, lastModified, createdAt: toMs(raw.created_at), updatedAt: toMs(raw.updated_at),
    model: isStr(raw.model) ? raw.model : null,
  });
}

// ---------------------------------------------------------------- AI Studio

function aiStudioParts(parts) {
  if (!Array.isArray(parts)) return '';
  return parts.filter((p) => isObj(p) && isStr(p.text) && !p.thought && !p.isThought).map((p) => p.text).join('\n');
}

export function aistudioConversation(json, name = '', lastModified = 0) {
  const msgs = [];
  const ts = toMs(json.createTime) ?? toMs(json.createdTime) ?? toMs(json.createdAt) ?? (lastModified || null);
  const chunks = json.chunkedPrompt?.chunks;
  const addTurn = (roleRaw, text, t) => {
    const role = roleRaw === 'user' ? 'user' : (roleRaw === 'model' || roleRaw === 'assistant') ? 'assistant' : null;
    if (role && text) msgs.push({ role, text, ts: t ?? ts });
  };
  let format = 'aistudio-chunked';
  if (Array.isArray(chunks)) {
    for (const c of chunks) {
      if (!isObj(c) || c.isThought || c.thought) continue;
      const text = isStr(c.text) && c.text ? c.text : aiStudioParts(c.parts);
      addTurn(c.role, text, toMs(c.createTime));
    }
  } else {
    format = 'aistudio-legacy';
    const turns = Array.isArray(json.contents) ? json.contents : Array.isArray(json.history) ? json.history : [];
    for (const c of turns) if (isObj(c)) addTurn(c.role || 'user', aiStudioParts(c.parts) || (isStr(c.text) ? c.text : ''), null);
  }
  const base = String(name || '').split(/[\\/]/).pop().replace(/\.json$/i, '').trim();
  const model = String(json.runSettings?.model || json.model || '').replace(/^models\//, '') || null;
  const first = msgs.find((m) => m.text)?.text || '';
  const conv = mkConv('aistudio', `${base || 'prompt'}-${hash(first.slice(0, 200))}`, base || json.title || '', msgs,
    { mergeAssistant: true, lastModified, createdAt: ts, model });
  return { conv, format };
}

// ---------------------------------------------------------------- Gemini

const GEMINI_VERBS = ['Prompted', 'Asked Gemini', 'Asked', 'Said', 'Told Gemini', 'Sent', 'Prompt', 'Promptée', 'Promptee',
  'Prompté', 'Gefragt', 'Prompt gestellt', 'Preguntado', 'Pregunta', 'Preguntaste', 'Hai chiesto', 'Chiesto', 'Demandé',
  'Perguntou', 'Perguntado', 'Gevraagd', 'Запрос', 'Запросил', 'Запросили', 'プロンプト', '質問', '已提示', '提问', '提示', '프롬프트'];
const GEMINI_NONPROMPT = /^(Used|Gave|Shared|Deleted|Created|Visited|Utilisé|Verwendet|Usó|Utilizó|Ha usato|Utilizou|Deleted|Turned|Opened)\b/i;

/** Returns the prompt text with the (possibly localized) leading verb removed, or null when it is not a prompt. */
function geminiPromptText(raw) {
  const t = String(raw).replace(/^\s+/, '');
  for (const v of GEMINI_VERBS) {
    if (t.length > v.length && t.startsWith(v)) {
      const next = t[v.length];
      if (/[\s  :：]/.test(next)) return t.slice(v.length + 1).replace(/^[\s  :：]+/, '').trim() || null;
    }
  }
  // Unknown (localized) verb: Takeout glues verb and text with a non-breaking space.
  const m = /^([^\s :：]{2,24}(?: [^\s :：]{2,24}){0,2}) /.exec(t.slice(0, 80));
  if (m && !GEMINI_NONPROMPT.test(t)) return t.slice(m[0].length).trim() || null;
  if (GEMINI_NONPROMPT.test(t)) return null;
  return null;
}

const MONTH3 = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, mai: 4, jun: 5, jui: 5, jul: 6, aug: 7, aou: 7, sep: 8, set: 8, oct: 9, okt: 9, ott: 9,
  nov: 10, dec: 11, dez: 11, dic: 11, ene: 0, gen: 0, abr: 3, avr: 3, ago: 7, fev: 1, mag: 4, giu: 5, lug: 6, mrt: 2, mei: 4 };

/** Localized Takeout date text ("Dec 5, 2025, 10:12:03 PM EST", "5. Dez. 2025, 22:12:03 MEZ") -> ms or null. */
const TZ = { utc: 0, gmt: 0, z: 0, est: -300, edt: -240, cst: -360, cdt: -300, mst: -420, mdt: -360, pst: -480, pdt: -420,
  cet: 60, cest: 120, mez: 60, mesz: 120, bst: 60, eet: 120, eest: 180, wet: 0, west: 60, jst: 540, aest: 600, aedt: 660 };

export function parseLooseDate(text) {
  const s = String(text).replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/\d{4}/.test(s) || s.length > 80) return null;
  const norm = (w) => w.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  let y, mo, d;
  let m = /(\d{1,2})\.?\s+(\p{L}{3,10})\.?,?\s+(\d{4})/u.exec(s);
  if (m) { d = +m[1]; mo = m[2]; y = +m[3]; } else if ((m = /(\p{L}{3,10})\.?\s+(\d{1,2}),?\s+(\d{4})/u.exec(s))) { mo = m[1]; d = +m[2]; y = +m[3]; }
  const mi = m ? MONTH3[norm(mo).slice(0, 3)] : undefined;
  if (mi === undefined) { const p = /^\d{4}-\d{2}-\d{2}|^\d{1,2}\/\d{1,2}\/\d{4}/.test(s) ? Date.parse(s) : NaN; return isNaN(p) ? null : p; }
  const after = s.slice(m.index + m[0].length);
  const tm = /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp])?\.?[Mm]?\.?/.exec(after);
  let hh = 0, mm = 0, ss = 0;
  if (tm) {
    hh = +tm[1]; mm = +tm[2]; ss = +(tm[3] || 0);
    if (tm[4] && /p/i.test(tm[4]) && hh < 12) hh += 12;
    if (tm[4] && /a/i.test(tm[4]) && hh === 12) hh = 0;
  }
  let off = null;
  const tail = tm ? after.slice(tm.index + tm[0].length) : after;
  const zm = /(?:GMT|UTC)\s*([+-])(\d{1,2})(?::?(\d{2}))?|\b([A-Za-z]{1,4})\b/.exec(tail);
  if (zm) {
    if (zm[1]) off = (zm[1] === '-' ? -1 : 1) * (+zm[2] * 60 + +(zm[3] || 0));
    else if (zm[4] && TZ[zm[4].toLowerCase()] !== undefined) off = TZ[zm[4].toLowerCase()];
  }
  const t = off === null ? new Date(y, mi, d, hh, mm, ss).getTime() : Date.UTC(y, mi, d, hh, mm, ss) - off * 60000;
  return isNaN(t) ? null : t;
}

const isDateish = (s) => s.length < 70 && /\d{4}/.test(s) && /\d{1,2}[:.]\d{2}/.test(s);

/** One Takeout HTML activity record (from "outer-cell" up to the next one). */
function geminiHtmlRecord(slice) {
  const c1 = slice.indexOf('class="content-cell');
  if (c1 < 0) return null;
  const h = slice.indexOf('header-cell');
  let header = '';
  if (h >= 0 && h < c1) {
    const hm = /<p[^>]*>([\s\S]*?)<\/p>/.exec(slice.slice(h, Math.min(c1, h + 800)));
    header = hm ? plain(htmlToText(hm[1])) : '';
  }
  if (header && !/gemini|bard/i.test(header)) return null;
  if (!header && !slice.includes('Gemini')) return null;
  const open = slice.indexOf('>', c1) + 1;
  const c2 = slice.indexOf('class="content-cell', c1 + 10);
  let end = c2 < 0 ? slice.length : slice.lastIndexOf('<div', c2);
  if (end < open) end = c2 < 0 ? slice.length : c2;
  const inner = slice.slice(open, end).replace(/(?:<\/div>\s*)+$/i, '');
  const segs = inner.split(/<br\s*\/?>/i);
  let di = -1;
  for (let i = 1; i < Math.min(segs.length, 40); i++) if (isDateish(plain(htmlToText(segs[i])))) { di = i; break; }
  const promptHtml = di > 0 ? segs.slice(0, di).join('\n') : segs[0];
  const prompt = geminiPromptText(htmlToText(promptHtml));
  if (!prompt) return null;
  const ts = di > 0 ? parseLooseDate(htmlToText(segs[di])) : null;
  const response = plain(htmlToText(segs.slice(di > 0 ? di + 1 : 1).join('<br>')));
  return { prompt: plain(prompt), response, ts };
}

function geminiSessions(records, lastModified, warnings) {
  const dated = records.filter((r) => r.ts !== null);
  const undated = records.filter((r) => r.ts === null);
  dated.sort((a, b) => a.ts - b.ts);
  const sessions = [];
  for (const p of dated) {
    const last = sessions[sessions.length - 1];
    if (last && p.ts - last[last.length - 1].ts <= GAP_MS) last.push(p); else sessions.push([p]);
  }
  if (undated.length) {
    warnings.push(`Gemini: ${undated.length} activity records had no readable date; grouped into one conversation`);
    sessions.push(undated.reverse()); // Takeout lists newest first
  }
  const convs = [];
  for (const s of sessions) {
    const msgs = [];
    for (const p of s) {
      msgs.push({ role: 'user', text: p.prompt, ts: p.ts });
      if (p.response) msgs.push({ role: 'assistant', text: p.response, ts: p.ts });
    }
    const t0 = s[0].ts;
    const c = mkConv('gemini', t0 ? String(t0) : `undated-${hash(s[0].prompt)}`, truncate(s[0].prompt, 60), msgs,
      { lastModified, createdAt: t0 ?? lastModified });
    if (c) convs.push(c);
  }
  return convs;
}

function geminiJsonRecords(list, warnings) {
  const out = [];
  for (const rec of list) {
    try {
      const prompt = geminiPromptText(plain0(rec.title));
      if (!prompt) continue;
      const response = Array.isArray(rec.safeHtmlItem)
        ? rec.safeHtmlItem.map((i) => plain(htmlToText(i?.html))).filter(Boolean).join('\n\n') : '';
      out.push({ prompt: plain(prompt), response, ts: toMs(rec.time) });
    } catch (e) { warnings.push(`Gemini: skipped a record (${e.message})`); }
  }
  return out;
}
const plain0 = (s) => (isStr(s) ? s : '');
const isGeminiRec = (r) => isObj(r) && (/gemini|bard/i.test(plain0(r.header)) ||
  (Array.isArray(r.products) && r.products.some((p) => /gemini|bard/i.test(plain0(p)))));

function scavengeGeminiHtml(html, lastModified, warnings) {
  const records = [];
  let skipped = 0;
  let pos = html.indexOf('class="outer-cell');
  while (pos >= 0) {
    const next = html.indexOf('class="outer-cell', pos + 17);
    try {
      const r = geminiHtmlRecord(html.slice(pos, next < 0 ? html.length : next));
      if (r) records.push(r); else skipped++;
    } catch (e) { skipped++; }
    pos = next;
  }
  if (skipped && records.length) warnings.push(`Gemini HTML: ${skipped} activity cards were not prompts (or not Gemini) and were skipped`);
  return geminiSessions(records, lastModified, warnings);
}

// ---------------------------------------------------------------- generic JSON walker

const ROLE_KEYS = ['role', 'author', 'sender', 'from', 'speaker', 'participant'];
const TEXT_KEYS = ['text', 'content', 'parts', 'message', 'value', 'body', 'msg', 'prompt', 'response'];
const TIME_KEYS = ['create_time', 'created_at', 'createdAt', 'timestamp', 'time', 'date', 'ts', 'sent_at', 'created'];
const TITLE_KEYS = ['title', 'name', 'subject', 'topic'];
const NOISE_BLOCK = new Set(['thinking', 'redacted_thinking', 'reasoning', 'tool_use', 'tool_result', 'token_budget', 'thoughts', 'function_call', 'function_response']);

function roleValue(item) {
  for (const k of ROLE_KEYS) {
    let v = item[k];
    if (isObj(v)) v = v.role ?? v.name ?? v.type;
    if (isStr(v) && v) return v.toLowerCase();
  }
  return null;
}
function hasTextKey(item) { return TEXT_KEYS.some((k) => item[k] !== undefined && item[k] !== null); }

function genericText(v, depth = 0) {
  if (depth > 6 || v === null || v === undefined) return '';
  if (isStr(v)) return v;
  if (Array.isArray(v)) return v.map((x) => genericText(x, depth + 1)).filter(Boolean).join('\n');
  if (isObj(v)) {
    if (isStr(v.type) && NOISE_BLOCK.has(v.type)) return '';
    if (v.thought === true || v.isThought === true) return '';
    for (const k of ['text', 'parts', 'content', 'message', 'value', 'body']) {
      const t = genericText(v[k], depth + 1);
      if (t) return t;
    }
  }
  return '';
}

const USER_ROLES = new Set(['user', 'human', 'you', 'me', 'customer', 'prompt', 'question', 'client']);
const ASSIST_ROLES = new Set(['assistant', 'ai', 'bot', 'model', 'gpt', 'chatgpt', 'claude', 'gemini', 'bard', 'copilot', 'response', 'answer', 'agent']);

function isMessageArray(arr) {
  if (arr.length < 2) return false;
  let ok = 0;
  const lim = Math.min(arr.length, 50);
  for (let i = 0; i < lim; i++) { const it = arr[i]; if (isObj(it) && roleValue(it) && hasTextKey(it)) ok++; }
  return ok >= 2 && ok >= lim * 0.6;
}

function genericGroupToConv(arr, ctx, source, lastModified) {
  const roles = [...new Set(arr.map((i) => (isObj(i) ? roleValue(i) : null)).filter(Boolean))];
  let map = (r) => (USER_ROLES.has(r) ? 'user' : ASSIST_ROLES.has(r) ? 'assistant' : null);
  const known = roles.some((r) => USER_ROLES.has(r)) || roles.some((r) => ASSIST_ROLES.has(r));
  if (!known && roles.length === 2) map = (r) => (r === roles[0] ? 'user' : 'assistant');
  const msgs = [];
  for (const it of arr) {
    if (!isObj(it)) continue;
    const role = map(roleValue(it));
    if (!role) continue;
    let ts = null;
    for (const k of TIME_KEYS) { ts = toMs(it[k]); if (ts) break; }
    msgs.push({ role, text: genericText(it.text !== undefined ? it.text : it.content !== undefined ? it.content : it.parts ?? it.message ?? it.value ?? it.body ?? it.msg ?? it.prompt ?? it.response), ts });
  }
  return mkConv(source, '', ctx.title, msgs, { lastModified, createdAt: ctx.ts });
}

export function genericWalk(json, source, lastModified = 0) {
  const convs = [];
  let nodes = 0;
  const stack = [{ v: json, ctx: { title: '', ts: null }, d: 0 }];
  while (stack.length && nodes < 5e6) {
    const { v, ctx, d } = stack.pop();
    nodes++;
    if (d > 40 || v === null || typeof v !== 'object') continue;
    if (Array.isArray(v)) {
      if (isMessageArray(v)) { const c = genericGroupToConv(v, ctx, source, lastModified); if (c) convs.push(c); continue; }
      for (let i = v.length - 1; i >= 0; i--) if (v[i] && typeof v[i] === 'object') stack.push({ v: v[i], ctx, d: d + 1 });
    } else {
      let c2 = ctx;
      let title = '', ts = null;
      for (const k of TITLE_KEYS) if (isStr(v[k]) && v[k].trim() && v[k].length < 300) { title = v[k].trim(); break; }
      for (const k of TIME_KEYS) { ts = toMs(v[k]); if (ts) break; }
      if (title || ts) c2 = { title: title || ctx.title, ts: ts ?? ctx.ts };
      const keys = Object.keys(v);
      for (let i = keys.length - 1; i >= 0; i--) { const x = v[keys[i]]; if (x && typeof x === 'object') stack.push({ v: x, ctx: c2, d: d + 1 }); }
    }
  }
  return convs;
}

// ---------------------------------------------------------------- text / markdown transcripts

const ROLE_WORD = { user: 'user', you: 'user', human: 'user', me: 'user', prompt: 'user', question: 'user',
  assistant: 'assistant', chatgpt: 'assistant', claude: 'assistant', gemini: 'assistant', bard: 'assistant', ai: 'assistant',
  model: 'assistant', copilot: 'assistant', response: 'assistant', answer: 'assistant', bot: 'assistant' };
const MARKER = /^ {0,3}(#{1,6}\s*)?([*_]{1,3})?(User|You|Human|Me|Prompt|Question|Assistant|ChatGPT|Claude|Gemini|Bard|AI|Model|Copilot|Response|Answer|Bot|GPT-?[\w.-]*)(?:\s+said)?([*_]{1,3})?[ \t]*([:：])?([*_]{1,3})?[ \t]*/i;

function markerAt(line) {
  const m = MARKER.exec(line.length > 120 ? line.slice(0, 120) : line);
  if (!m) return null;
  const colon = !!m[5];
  const emphasised = !!(m[1] || m[2]);
  const rest = line.slice(m[0].length);
  if (!colon && !(emphasised && rest === '')) return null; // bare words need a colon, or a heading/bold line alone
  const w = m[3].toLowerCase();
  const role = ROLE_WORD[w] || (w.startsWith('gpt') ? 'assistant' : null);
  return role ? { role, rest } : null;
}

export function parseTranscript(text, name = '', lastModified = 0) {
  const convs = [];
  let fm = {};
  let body = text;
  const fmm = /^---\r?\n/.test(text.slice(0, 5)) ? text.indexOf('\n---', 4) : -1;
  if (fmm > 0 && fmm < 5000) {
    for (const l of text.slice(4, fmm).split(/\r?\n/)) { const k = /^([\w-]+):\s*(.*)$/.exec(l); if (k) fm[k[1].toLowerCase()] = k[2].replace(/^["']|["']$/g, ''); }
    body = text.slice(text.indexOf('\n', fmm + 1) + 1);
  }
  let title = fm.title || '';
  let cur = null; // {role, lines:[]}
  let msgs = [];
  let fence = false;
  let markers = 0;
  const flushMsg = () => { if (cur) { msgs.push({ role: cur.role, text: cur.lines.join('\n').trim(), ts: null }); cur = null; } };
  const flushConv = () => {
    flushMsg();
    const idm = /\/c\/([\w-]+)/.exec(fm.source || fm.url || fm.link || '');
    if (msgs.some((m) => m.text)) convs.push({ msgs, title, id: idm ? idm[1] : '' });
    msgs = [];
  };
  let pos = 0;
  const n = body.length;
  while (pos <= n) {
    let e = body.indexOf('\n', pos);
    if (e < 0) e = n;
    let line = body.slice(pos, e);
    if (line.endsWith('\r')) line = line.slice(0, -1);
    pos = e + 1;
    if (/^ {0,3}(```|~~~)/.test(line.length > 10 ? line.slice(0, 10) : line)) fence = !fence;
    const mk = fence ? null : markerAt(line);
    if (mk) {
      markers++;
      flushMsg();
      cur = { role: mk.role, lines: mk.rest ? [mk.rest] : [] };
      continue;
    }
    if (cur) cur.lines.push(line);
    else if (!fence && !msgs.length && line.startsWith('# ')) title = title || line.slice(2).trim();
  }
  flushConv();
  const out = [];
  const roles = new Set();
  for (const c of convs) {
    const guessed = guessSource(c.msgs, name, text);
    c.msgs.forEach((m) => roles.add(m.role));
    const ts = toMs(fm.create_time) ?? toMs(fm.date) ?? toMs(fm.created) ?? (lastModified || null);
    const conv = mkConv(guessed, c.id, c.title || String(name).replace(/\.\w+$/, ''), c.msgs, { lastModified, createdAt: ts });
    if (conv) out.push(conv);
  }
  const ok = markers >= 2 && roles.has('user') && roles.has('assistant');
  return { convs: ok ? out : [], hadFrontMatter: !!fm.title || !!fm.source, markers };
}

function guessSource(msgs, name, text) {
  const head = (String(name) + ' ' + text.slice(0, 20000)).toLowerCase();
  const sc = { claude: (head.match(/claude|anthropic|human:/g) || []).length, gemini: (head.match(/gemini|bard/g) || []).length,
    chatgpt: (head.match(/chatgpt|gpt-|openai/g) || []).length };
  const best = Object.entries(sc).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0 ? best[0] : 'chatgpt';
}

// ---------------------------------------------------------------- embedded JSON (chat.html)

function balancedEnd(s, start) {
  let depth = 0, inStr = false;
  for (let i = start; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (inStr) { if (c === 92) i++; else if (c === 34) inStr = false; }
    else if (c === 34) inStr = true;
    else if (c === 91 || c === 123) depth++;
    else if (c === 93 || c === 125) { if (--depth === 0) return i + 1; }
  }
  return -1;
}

/** Extract the JSON value assigned to `varName` (e.g. `var jsonData = [...]`). */
export function extractAssignedJson(html, varName = 'jsonData') {
  let from = 0;
  for (let guard = 0; guard < 50; guard++) {
    const i = html.indexOf(varName, from);
    if (i < 0) return null;
    from = i + varName.length;
    let j = from;
    while (j < html.length && /\s/.test(html[j])) j++;
    if (html[j] !== '=') continue;
    j++;
    while (j < html.length && /\s/.test(html[j])) j++;
    if (html[j] !== '[' && html[j] !== '{') continue;
    const end = balancedEnd(html, j);
    if (end < 0) continue;
    try { return JSON.parse(html.slice(j, end)); } catch { /* try next occurrence */ }
  }
  return null;
}

// ---------------------------------------------------------------- JSON dispatch

const WRAPPER_KEYS = ['conversations', 'chats', 'data', 'items', 'history', 'results', 'records'];
const isChatGPTRec = (r) => isObj(r) && isObj(r.mapping);
const isClaudeRec = (r) => isObj(r) && Array.isArray(r.chat_messages);
const isAIStudioRec = (r) => isObj(r) && (isObj(r.chunkedPrompt) || (Array.isArray(r.contents) && r.contents.some((c) => isObj(c) && Array.isArray(c.parts))));

function unwrap(json) {
  if (Array.isArray(json)) return json;
  if (!isObj(json)) return [];
  if (isChatGPTRec(json) || isClaudeRec(json) || isAIStudioRec(json)) return [json];
  for (const k of WRAPPER_KEYS) if (Array.isArray(json[k]) && json[k].length) return json[k];
  return [json];
}

function scavengeJson(json, o, warnings) {
  const records = unwrap(json);
  const by = { chatgpt: [], claude: [], aistudio: [], gemini: [] };
  let fail = 0;
  const rest = [];
  const safe = (fn, rec) => {
    try { return fn(rec); } catch (e) { if (++fail <= 3) warnings.push(`Skipped a record (${e.message})`); return null; }
  };
  const aiFormats = new Set();
  const geminiRecs = [];
  for (const rec of records) {
    if (isChatGPTRec(rec)) { const c = safe((r) => chatgptConversation(r, o.lastModified), rec); if (c) by.chatgpt.push(c); }
    else if (isClaudeRec(rec)) { const c = safe((r) => claudeConversation(r, o.lastModified), rec); if (c) by.claude.push(c); }
    else if (isAIStudioRec(rec)) {
      const r = safe((x) => aistudioConversation(x, o.name, o.lastModified), rec);
      if (r?.conv) { by.aistudio.push(r.conv); aiFormats.add(r.format); }
    } else if (isGeminiRec(rec) && isStr(rec.title)) geminiRecs.push(rec);
    else rest.push(rec);
  }
  if (geminiRecs.length) by.gemini = geminiSessions(geminiJsonRecords(geminiRecs, warnings), o.lastModified, warnings);
  if (fail > 3) warnings.push(`${fail} records could not be parsed in total`);

  const counts = Object.entries(by).map(([s, a]) => [s, a.length]).sort((a, b) => b[1] - a[1]);
  const total = counts.reduce((a, [, n]) => a + n, 0);
  if (total) {
    const source = counts[0][0];
    const conversations = Object.values(by).flat();
    if (rest.length && rest.length > 0 && Array.isArray(json)) warnings.push(`${rest.length} records had an unrecognized shape and were skipped`);
    const format = { chatgpt: 'chatgpt-json', claude: 'claude-json', gemini: 'gemini-json', aistudio: [...aiFormats][0] || 'aistudio-chunked' }[source];
    const confidence = { chatgpt: 0.95, claude: 0.95, gemini: 0.9, aistudio: format === 'aistudio-legacy' ? 0.8 : 0.9 }[source];
    return { conversations, source, format, confidence };
  }
  // Generic fallback
  const conversations = genericWalk(json, hintSource(o.name, json), o.lastModified);
  if (conversations.length) {
    warnings.push(`Unrecognized JSON layout: ${conversations.length} conversations recovered by best guess`);
    return { conversations, source: 'unknown', format: 'generic-json', confidence: 0.35 };
  }
  return null;
}

function hintSource(name, json) {
  const n = String(name).toLowerCase();
  if (/claude|anthropic/.test(n)) return 'claude';
  if (/gemini|bard|takeout|myactivity/.test(n)) return 'gemini';
  if (/aistudio|ai-studio/.test(n)) return 'aistudio';
  return 'chatgpt';
}

// ---------------------------------------------------------------- entry point

function firstNonSpace(s) {
  const lim = Math.min(s.length, 1024);
  for (let i = 0; i < lim; i++) { const c = s.charCodeAt(i); if (c > 32 && c !== 0xfeff) return s[i]; }
  return '';
}

function parseJsonl(s) {
  const out = [];
  let pos = 0;
  while (pos < s.length) {
    let e = s.indexOf('\n', pos);
    if (e < 0) e = s.length;
    const line = s.slice(pos, e).trim();
    pos = e + 1;
    if (!line) continue;
    try { out.push(JSON.parse(line)); } catch { return null; }
  }
  return out.length > 1 ? out : null;
}

export async function scavenge(input, { name = '', lastModified = Date.now() } = {}) {
  const warnings = [];
  const empty = (format = 'unknown', extra) => {
    if (extra) warnings.push(extra);
    return { conversations: [], warnings: warnings.slice(0, MAX_WARN), source: 'unknown', format, confidence: 0 };
  };
  try {
    const o = { name, lastModified };
    let res = null;
    let json;
    let text = null;
    if (isStr(input)) {
      text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
      const c = firstNonSpace(text);
      if (c === '{' || c === '[') {
        try { json = JSON.parse(text); } catch {
          const rows = parseJsonl(text);
          if (rows) json = rows; else warnings.push('Looked like JSON but did not parse (possibly truncated); trying text heuristics');
        }
      }
    } else if (input && typeof input === 'object') json = input;
    else return empty('unknown', 'Input was empty or of an unsupported type');

    if (json !== undefined) {
      res = scavengeJson(json, o, warnings);
    } else if (text !== null) {
      if (text.indexOf('jsonData') >= 0 && /<(html|script|body|head)[\s>]/i.test(text.slice(0, 5000) + text.slice(-2000)) || (text.indexOf('jsonData') >= 0 && text.indexOf('<script') >= 0)) {
        const data = extractAssignedJson(text, 'jsonData');
        if (data !== null) {
          const r = scavengeJson(data, o, warnings);
          if (r) res = { ...r, format: r.source === 'chatgpt' ? 'chatgpt-html' : r.format, confidence: Math.min(r.confidence, 0.9) };
        } else warnings.push('chat.html: found jsonData but could not parse it');
      }
      if (!res && text.indexOf('class="outer-cell') >= 0) {
        const conversations = scavengeGeminiHtml(text, lastModified, warnings);
        if (conversations.length) res = { conversations, source: 'gemini', format: 'gemini-html', confidence: 0.85 };
      }
      if (!res) {
        const t = parseTranscript(text, name, lastModified);
        if (t.convs.length) {
          const fmt = t.hadFrontMatter ? 'exporter-markdown' : 'transcript';
          const srcs = t.convs.map((c) => c.source);
          res = { conversations: t.convs, source: mostCommon(srcs) || 'unknown', format: fmt, confidence: t.hadFrontMatter ? 0.65 : 0.55 };
        }
      }
    }
    if (!res || !res.conversations.length) return empty('unknown', 'No chat structure could be recognized in this input');

    const seen = new Set();
    const conversations = [];
    for (const c of res.conversations) if (!seen.has(c.id)) { seen.add(c.id); conversations.push(c); }
    const w = warnings.length > MAX_WARN ? warnings.slice(0, MAX_WARN).concat(`...and ${warnings.length - MAX_WARN} more warnings`) : warnings;
    return { conversations, warnings: w, source: res.source, format: res.format, confidence: res.confidence };
  } catch (err) {
    return empty('unknown', `Scavenge failed unexpectedly: ${err && err.message ? err.message : err}`);
  }
}

export default scavenge;
