// Central configuration: models, budget, categories. Prices are USD per million tokens.
export const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

export const MODELS = {
  triage: { id: 'deepseek/deepseek-v4.1-flash-1017', inPerM: 0.02, outPerM: 0.20 },
  extract: { id: 'deepseek/deepseek-v4.1-flash-1017', inPerM: 0.02, outPerM: 0.20 },
  synth: { id: 'z-ai/glm-5.3-flash', inPerM: 0.036, outPerM: 0.081 },
  synthPremium: { id: 'deepseek/deepseek-v4-pro-0813', inPerM: 0.30, outPerM: 4.40 },
};

// Used automatically by triage/extract if the primary model returns a model 400/404.
export const FALLBACK_CHEAP = { id: 'openai/gpt-oss-20b', inPerM: 0.03, outPerM: 0.13 };

export const BUDGET = {
  maxUsd: 0.20,        // hard ceiling for a whole run
  maxDeepRead: 450,    // max conversations read in depth
  compressChars: 7200, // max chars of one transcript sent to extract
  triageBatch: 120,    // conversations per triage call
  extractBatch: 6,     // conversations per extract call
  concurrency: 6,      // parallel LLM calls
};

export const CATEGORIES = [
  'Coding & Debugging',
  'School & Homework',
  'Writing & Editing',
  'Work & Career',
  'Learning & Curiosity',
  'Health & Fitness',
  'Relationships & Feelings',
  'Money & Business',
  'Creative Projects',
  'Tech Support',
  'Planning & Travel',
  'Food & Cooking',
  'Entertainment & Games',
  'Texting & Dating',
  'Other',
];

export const VIBES = ['focused', 'frustrated', 'curious', 'chaotic', 'vulnerable', 'proud', 'playful'];
