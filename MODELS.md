# OpenRouter model shortlist (snapshot 2026-12-06)

Source: https://openrouter.ai/api/v1/models. Prices are USD per 1M tokens. Excluded: `:free`, `:batch`, `:tee`, `~` alias slugs, routers, context < 32k.

## 1. Triage / extract (cheapest input, JSON-capable)

| # | Model ID | In $/M | Out $/M | Context | response_format | structured_outputs |
|---|---|---|---|---|---|---|
| 1 | deepseek/deepseek-v4.1-flash-1017 | 0.02 | 0.20 | 1,048,576 | yes | yes |
| 2 | mistralai/mistral-nemo | 0.029 | 0.03 | 131,072 | yes | yes |
| 3 | openai/gpt-oss-20b | 0.03 | 0.13 | 131,072 | yes | yes |
| 4 | qwen/qwen3.7-flash | 0.03 | 0.13 | 1,000,000 | yes | no |
| 5 | z-ai/glm-5.3-flash | 0.036 | 0.081 | 1,048,576 | yes | yes |
| 6 | meta-llama/llama-3.1-8b-instruct | 0.05 | 0.08 | 131,072 | yes | yes |
| 7 | openai/gpt-5-nano | 0.05 | 0.40 | 400,000 | yes | yes |
| 8 | deepseek/deepseek-v4-flash-0731 | 0.06 | 0.18 | 1,048,576 | yes | yes |

Also checked: anthropic/claude-haiku-5.5 at 0.10 / 0.50 (1M ctx, both params yes). openai/gpt-oss-120b at 0.09 / 0.36. Not included: upstage/solar-mini-4-5 (0.01) and inclusionai/ling-3.0-flash (0.021), which are from less-known vendors. qwen3.7-flash lacks structured_outputs. Note: `deepseek/deepseek-v4-flash` (0423) is 0.09 / 0.18.

## 2. Synthesis / writer (one call ~20k in, 3k out)

Per-call cost = 20k x in + 3k x out.

| Model ID | In $/M | Out $/M | Context | response_format | structured_outputs | Cost/call |
|---|---|---|---|---|---|---|
| anthropic/claude-haiku-5.5 | 0.10 | 0.50 | 1,000,000 | yes | yes | $0.0035 |
| deepseek/deepseek-v4-pro-0813 | 0.30 | 4.40 | 1,048,576 | yes | yes | $0.0192 |
| openai/gpt-5-mini | 0.25 | 2.00 | 400,000 | yes | yes | $0.0110 |
| google/gemini-3.7-flash | 0.75 | 3.75 | 1,048,576 | yes | yes | $0.0263 |
| google/gemini-3.8-flash | 0.825 | 4.125 | 1,048,576 | yes | yes | $0.0289 |
| openai/gpt-5.4-mini | 0.75 | 4.50 | 400,000 | yes | yes | $0.0285 |
| anthropic/claude-sonnet-5.5 | 2.00 | 10.00 | 1,000,000 | yes | yes | $0.0700 |

Notes: `~google/gemini-flash-latest` and `~anthropic/claude-haiku-latest` are alias slugs; prefer the pinned IDs above. The "writes well / funny" judgement is not measured here, only specs and prices.

## Recommendation

- **Triage/extract best:** `deepseek/deepseek-v4.1-flash-1017` ($0.02 in / $0.20 out). Cheapest reliable option with structured outputs and 1M context.
- **Triage backup:** `openai/gpt-oss-20b` ($0.03 / $0.13).
- **Synthesis, cheap:** `anthropic/claude-haiku-5.5` ($0.10 / $0.50, about $0.0035 per call).
- **Synthesis, premium:** `anthropic/claude-sonnet-5.5` ($2 / $10, about $0.07 per call).

## CORS

`OPTIONS https://openrouter.ai/api/v1/chat/completions` with Origin `http://localhost:8000` returns HTTP 204 with `access-control-allow-origin: *`, allow-headers including `Authorization` and `Content-Type`, and allow-methods including POST. Direct browser calls are allowed. Keeping the API key client-side is still a security risk.
