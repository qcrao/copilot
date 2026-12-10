// src/utils/tokenLimits.ts
//
// Single source of truth for all token-related limits and estimation.
// Two distinct concepts:
//   1. Context window   – total tokens a model can accept
//   2. Completion limit – max tokens a model can generate in one response
//
// Limits are resolved by model family (first matching rule wins), so new
// model IDs within a known family get sensible values without code changes.
// Last reviewed: 2026-12.

// Default output budget. Reasoning / always-thinking models count thinking
// tokens against this budget, so it must not be too small.
export const DEFAULT_MAX_COMPLETION_TOKENS = 16384;
// Providers whose rate limits count the requested output budget against small
// per-minute token quotas (e.g. Groq's free tier) keep a smaller default.
const PROVIDER_DEFAULT_COMPLETION_TOKENS: Record<string, number> = {
  groq: 4096,
};
const MIN_COMPLETION_TOKENS = 256;
const DEFAULT_CONTEXT_WINDOW = 48000;

interface ModelLimitRule {
  /** Tested against the lowercase model ID. */
  match: RegExp;
  context: number;
  /** Max completion tokens. Omit when unknown (no clamping is applied). */
  output?: number;
}

/** Ordered from most to least specific. */
const MODEL_LIMIT_RULES: ModelLimitRule[] = [
  // ── OpenAI ──────────────────────────────────
  { match: /gpt-6/, context: 1050000, output: 128000 },
  { match: /gpt-5(\.\d+)?-chat/, context: 128000, output: 16384 },
  { match: /gpt-5/, context: 400000, output: 128000 },
  { match: /gpt-4\.1/, context: 1047576, output: 32768 },
  { match: /(^|\/)o[134](-mini)?($|-)/, context: 200000, output: 100000 },
  { match: /gpt-4o/, context: 128000, output: 16384 },
  { match: /gpt-4-turbo/, context: 128000, output: 4096 },
  { match: /gpt-4/, context: 8192, output: 8192 },
  { match: /gpt-3\.5/, context: 16385, output: 4096 },

  // ── Anthropic ───────────────────────────────
  { match: /claude-(fable|mythos|opus|sonnet|haiku)-[5-9]/, context: 1000000, output: 128000 },
  { match: /claude-(opus-4-[6-9]|sonnet-4-6)/, context: 1000000, output: 128000 },
  { match: /claude-(opus|sonnet|haiku)-4-5/, context: 200000, output: 64000 },
  { match: /claude-opus-4/, context: 200000, output: 32000 },
  { match: /claude-(sonnet-4|3-7-sonnet)/, context: 200000, output: 64000 },
  { match: /claude/, context: 200000, output: 8192 },

  // ── Google Gemini ───────────────────────────
  { match: /gemini-([3-9]|2\.5)/, context: 1048576, output: 65536 },
  { match: /gemini/, context: 1048576, output: 8192 },

  // ── xAI Grok ────────────────────────────────
  { match: /grok-4\.([4-9]|1\d)/, context: 500000, output: 16000 },
  { match: /grok-4\.(3|2\d)/, context: 1000000, output: 16000 },
  { match: /grok-4(-1)?-fast/, context: 2000000, output: 16000 },
  { match: /grok-4/, context: 256000, output: 16000 },
  { match: /grok/, context: 131072, output: 16000 },

  // ── DeepSeek ────────────────────────────────
  { match: /deepseek-(flash|v4)/, context: 1000000, output: 384000 },
  { match: /deepseek-(chat|reasoner|coder)/, context: 64000, output: 8192 },

  // ── Groq-hosted & open-weight models ────────
  { match: /gpt-oss/, context: 131072, output: 65536 },
  { match: /llama-3\.1-8b-instant/, context: 131072, output: 131072 },
  { match: /llama-3\.3/, context: 131072, output: 32768 },
  { match: /llama-3\.1/, context: 131072, output: 8192 },

  // ── Common Ollama families (context only) ───
  { match: /deepseek-r1|deepseek-coder/, context: 64000 },
  { match: /llama3\.[1-3]/, context: 128000 },
  { match: /llama3/, context: 32000 },
  { match: /qwen|mistral|mixtral|phi|gemma|codellama/, context: 32000 },
];

function findRule(model?: string): ModelLimitRule | undefined {
  if (!model) return undefined;
  const normalized = model.toLowerCase();
  return MODEL_LIMIT_RULES.find((rule) => rule.match.test(normalized));
}

/** Ollama model size heuristic when no family rule matches. */
function getOllamaContextWindowBySize(model: string): number {
  const m = model.toLowerCase();
  if (m.includes("70b") || m.includes("72b")) return 128000;
  if (m.includes("13b") || m.includes("14b") || m.includes("34b")) return 32000;
  if (m.includes("7b") || m.includes("8b") || m.includes("9b")) return 32000;
  if (m.includes("3b") || m.includes("4b")) return 8000;
  if (m.includes("1b") || m.includes("2b")) return 4000;
  return 32000; // safe default for unknown Ollama models
}

/**
 * Estimate token count for a given text.
 * Uses ~4 chars/token for Latin text, ~1.5 chars/token for CJK.
 */
export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  const cjkCount = (text.match(/[\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/g) || []).length;
  const otherCount = text.length - cjkCount;
  return Math.ceil(cjkCount / 1.5 + otherCount / 4);
}

/**
 * Get the context window size (total input capacity) for a model.
 * Used by context composers and history trimmers to decide how much to send.
 */
export function getModelContextWindow(provider?: string, model?: string): number {
  const rule = findRule(model);
  if (rule) return rule.context;
  if (provider === "ollama" && model) return getOllamaContextWindowBySize(model);
  return DEFAULT_CONTEXT_WINDOW;
}

/**
 * Get a safe max-completion-tokens value clamped to the model's ceiling.
 * Used when building the LLM request to cap the output length.
 */
export function getSafeMaxCompletionTokens(
  provider: string | undefined,
  model: string | undefined,
  requested?: number
): number {
  const fallback =
    (provider && PROVIDER_DEFAULT_COMPLETION_TOKENS[provider]) || DEFAULT_MAX_COMPLETION_TOKENS;
  const target = typeof requested === "number" && requested > 0 ? requested : fallback;
  const upperBound = findRule(model)?.output ?? target;
  return Math.max(MIN_COMPLETION_TOKENS, Math.min(target, upperBound));
}
