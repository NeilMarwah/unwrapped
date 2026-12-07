// OpenRouter client for the browser: structured JSON chat, retries, cost metering, worker pool.
import { MODELS, FALLBACK_CHEAP, OPENROUTER_URL } from './config.js';

const MAX_RETRIES = 3;

export class LLMError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.name = 'LLMError';
    this.status = status;
    this.body = body;
  }
}

/** True for errors retrying will not fix (bad key, no credit, blocked). */
export const isFatalError = (e) => e?.name === 'AbortError' || [401, 402, 403].includes(e?.status);

/** Robustly pull a JSON object out of model text (fences, chatter around it). */
export function extractJSON(text) {
  if (Array.isArray(text)) text = text.map((p) => p?.text ?? '').join('');
  if (typeof text !== 'string' || !text.trim()) throw new LLMError('Empty model response');
  let s = text.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  try { return JSON.parse(s); } catch { /* try outermost braces */ }
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try { return JSON.parse(s.slice(a, b + 1)); } catch { /* fall through */ }
  }
  throw new LLMError('Model did not return valid JSON');
}

/** Dollar cost of a call: OpenRouter's own usage.cost wins, else configured prices. */
export function computeCost(model, usage = {}) {
  if (typeof usage.cost === 'number') return usage.cost;
  const price = [...Object.values(MODELS), FALLBACK_CHEAP].find((m) => m.id === model);
  if (!price) return 0;
  return ((usage.prompt_tokens || 0) * price.inPerM + (usage.completion_tokens || 0) * price.outPerM) / 1e6;
}

const abortError = () => Object.assign(new Error('Aborted'), { name: 'AbortError' });

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(abortError()); }, { once: true });
  });
}

const retryable = (status) => status === 429 || status >= 500;

/** POST with exponential backoff on 429/5xx and network errors. Returns parsed JSON. */
async function post(body, { apiKey, signal, baseDelayMs }) {
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, 'X-Title': 'Unwrapped' };
  if (typeof location !== 'undefined' && location.origin && location.origin !== 'null') headers['HTTP-Referer'] = location.origin;
  for (let attempt = 0; ; attempt++) {
    let status, json, text = '';
    try {
      const res = await fetch(OPENROUTER_URL, { method: 'POST', headers, body: JSON.stringify(body), signal });
      status = res.status;
      text = await res.text();
      try { json = JSON.parse(text); } catch { json = null; }
      // OpenRouter may answer 200 with an error payload
      if (res.ok && json && !json.choices && json.error) status = Number(json.error.code) || 500;
    } catch (e) {
      if (signal?.aborted || e.name === 'AbortError') throw e;
      status = 599; // network failure
      text = e.message;
    }
    if (status >= 200 && status < 300 && json) return json;
    if (retryable(status) && attempt < MAX_RETRIES) {
      await sleep(baseDelayMs * 2 ** attempt, signal);
      continue;
    }
    const detail = json?.error?.message || text.slice(0, 200) || 'request failed';
    throw new LLMError(`OpenRouter ${status}: ${detail}`, { status, body: text });
  }
}

const messageText = (json) => {
  const c = json?.choices?.[0]?.message?.content;
  return c;
};

/**
 * Ask a model for a JSON object. Tries strict json_schema first, then json_object.
 * Resolves { data, usage: {prompt_tokens, completion_tokens}, usd }.
 */
export async function chatJSON(opts) {
  try {
    return await chatOnce(opts);
  } catch (e) {
    if (opts.fallbackModel && opts.fallbackModel !== opts.model && isModelError(e)) {
      return chatOnce({ ...opts, model: opts.fallbackModel });
    }
    throw e;
  }
}

/** A 400/404 that blames the model itself rather than the request format. */
const isModelError = (e) => [400, 404].includes(e?.status)
  && /model/i.test(e.body || e.message) && !/response_format|json_schema|structured/i.test(e.body || '');

async function chatOnce({
  apiKey, model, system, user, schemaName = 'result', schema, maxTokens = 1000,
  temperature = 0.4, signal, baseDelayMs = 800,
}) {
  const modes = schema ? ['json_schema', 'json_object'] : ['json_object'];
  let lastErr;
  for (const mode of modes) {
    const sys = mode === 'json_object' && schema
      ? `${system}\n\nReply with a single JSON object matching this JSON Schema:\n${JSON.stringify(schema)}`
      : system;
    const response_format = mode === 'json_schema'
      ? { type: 'json_schema', json_schema: { name: schemaName, strict: true, schema } }
      : { type: 'json_object' };
    const body = {
      model, temperature, max_tokens: maxTokens, response_format,
      messages: [{ role: 'system', content: sys }, { role: 'user', content: user }],
    };
    try {
      const json = await post(body, { apiKey, signal, baseDelayMs });
      const data = extractJSON(messageText(json));
      const u = json.usage || {};
      return {
        data,
        usage: { prompt_tokens: u.prompt_tokens || 0, completion_tokens: u.completion_tokens || 0 },
        usd: computeCost(model, u),
      };
    } catch (e) {
      if (isFatalError(e) || signal?.aborted) throw e;
      lastErr = e;
      const formatProblem = !e.status || [400, 404, 422].includes(e.status);
      if (!formatProblem || isModelError(e)) throw e; // exhausted retries on 429/5xx: another mode will not help
    }
  }
  throw lastErr;
}

/** Run fn over items with bounded concurrency; results keep input order. */
export async function pool(items, concurrency, fn, signal) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    for (;;) {
      if (signal?.aborted) throw abortError();
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  }
  const n = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: n }, worker));
  return results;
}

/** Accumulates spend by stage; onChange(snapshot) fires after every call. */
export class CostMeter {
  constructor(onChange) {
    this.onChange = onChange;
    this.usd = 0;
    this.tokensIn = 0;
    this.tokensOut = 0;
    this.calls = 0;
    this.byStage = {};
  }

  add(stage, { usage = {}, usd = 0 } = {}) {
    const s = (this.byStage[stage] ||= { usd: 0, tokensIn: 0, tokensOut: 0, calls: 0 });
    const tin = usage.prompt_tokens || 0;
    const tout = usage.completion_tokens || 0;
    for (const t of [this, s]) {
      t.usd += usd; t.tokensIn += tin; t.tokensOut += tout; t.calls += 1;
    }
    this.onChange?.(this.snapshot());
  }

  snapshot() {
    return {
      usd: this.usd, tokensIn: this.tokensIn, tokensOut: this.tokensOut, calls: this.calls,
      byStage: JSON.parse(JSON.stringify(this.byStage)),
    };
  }
}
