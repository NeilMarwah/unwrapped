// Compression: shrink conversations into compact transcripts for cheap LLM calls.

const USER_CHARS = 450;
const ASSISTANT_CHARS = 120;
const PASTE_WORDS = 1500;
const PASTE_KEEP_CHARS = 200;
const EDGE_EXCHANGES = 4;

export const estimateTokens = (str) => Math.ceil(str.length / 4);

const isoDate = (ms) => {
  const d = new Date(ms || 0);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const oneLine = (s) => s.replace(/\s+/g, ' ').trim();

function clip(s, n) {
  return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
}

/** Replace fenced code (including an unclosed trailing fence) with a size marker. */
function collapseCode(text) {
  return text.replace(/```([\w+#.-]*)[^\n]*\n?([\s\S]*?)(?:```|$)/g, (_, lang, body) => {
    const lines = body.split('\n').filter((l) => l.trim()).length;
    return `[code: ${lines} lines${lang ? ' ' + lang : ''}]`;
  });
}

/** One message -> a single transcript line body. */
function renderMessage(msg) {
  const limit = msg.role === 'user' ? USER_CHARS : ASSISTANT_CHARS;
  const words = msg.text.trim().split(/\s+/).length;
  if (words > PASTE_WORDS) {
    const head = clip(oneLine(msg.text.slice(0, PASTE_KEEP_CHARS * 2)), PASTE_KEEP_CHARS);
    return `[pasted ${words} words] ${head}`;
  }
  const collapsed = oneLine(collapseCode(msg.text));
  const clipped = clip(collapsed, limit);
  // Keep code markers visible even when the prose around them gets clipped.
  const markers = collapsed.match(/\[code: [^\]]*\]/g);
  if (!markers || clipped.includes(markers[0])) return clipped;
  const prose = collapsed.replace(/\[code: [^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
  const tail = ' ' + markers.slice(0, 2).join(' ');
  return clip(prose, limit - tail.length) + tail;
}

function header(conv) {
  return `[#${conv.id}] "${oneLine(conv.title)}" (${conv.source}, ${isoDate(conv.createdAt)}, ${conv.messages.length} msgs)`;
}

/** Build the transcript from header + lines, marking runs of omitted lines. */
function assemble(head, lines, keep) {
  const out = [head];
  let skipped = 0;
  lines.forEach((line, i) => {
    if (keep.has(i)) {
      if (skipped) { out.push(`[… ${skipped} messages skipped …]`); skipped = 0; }
      out.push(line.text);
    } else {
      skipped++;
    }
  });
  if (skipped) out.push(`[… ${skipped} messages skipped …]`);
  return out.join('\n');
}

export function compressConversation(conv, { maxChars = 7200 } = {}) {
  const head = header(conv);
  const lines = conv.messages.map((m) => ({
    role: m.role,
    text: `${m.role === 'user' ? 'U' : 'A'}: ${renderMessage(m)}`,
  }));

  const all = new Set(lines.keys());
  const full = assemble(head, lines, all);
  if (full.length <= maxChars) return full;

  // Over budget: keep shrinking the first/last exchanges until they fit.
  let edge = EDGE_EXCHANGES * 2;
  const edgeSet = (n) => new Set([
    ...Array.from({ length: Math.min(n, lines.length) }, (_, i) => i),
    ...Array.from({ length: Math.min(n, lines.length) }, (_, i) => lines.length - 1 - i),
  ]);
  let keep = edgeSet(edge);
  while (edge > 0 && assemble(head, lines, keep).length > maxChars) keep = edgeSet(--edge);

  // Fill the remaining budget with the longest user messages from the middle.
  const middle = lines
    .map((l, i) => ({ i, len: l.text.length, user: l.role === 'user' }))
    .filter((l) => l.user && !keep.has(l.i))
    .sort((a, b) => b.len - a.len)
    .slice(0, 60);
  for (const { i } of middle) {
    keep.add(i);
    if (assemble(head, lines, keep).length > maxChars) keep.delete(i);
  }

  const result = assemble(head, lines, keep);
  return result.length <= maxChars ? result : clip(result, maxChars);
}

/**
 * One-line triage summary, 5 ' | ' fields:
 * title | first prompt (260) | longest other user msg (120) | msgs, words | YYYY-MM
 */
export function triageLine(conv) {
  const users = conv.messages.filter((m) => m.role === 'user');
  const words = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0);
  const userWords = users.reduce((n, m) => n + words(m.text), 0);
  const first = users[0];
  const other = users.slice(1).sort((a, b) => b.text.length - a.text.length)[0];
  const d = new Date(conv.createdAt || 0);
  const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  return [
    oneLine(conv.title).replace(/ \| /g, ' / '),
    oneLine(first?.text ?? '').slice(0, 260).replace(/ \| /g, ' / '),
    other ? oneLine(other.text).slice(0, 120).replace(/ \| /g, ' / ') : '-',
    `${conv.messages.length} msgs, ${userWords} words`,
    month,
  ].join(' | ');
}
