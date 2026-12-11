// src/utils/pricing.ts
// Per-model list prices, used only to show an estimated cost next to replies.
// Add a rule only with prices confirmed in the provider's official pricing
// page; models without a rule show token counts but no cost.

interface PriceRule {
  match: RegExp;
  /** USD per million input tokens. */
  input: number;
  /** USD per million output tokens (thinking tokens included). */
  output: number;
}

// Gemini API paid tier, from ai.google.dev/gemini-api/docs/pricing (December 2026)
const PRICE_RULES: PriceRule[] = [
  { match: /^gemini-4-carbon/, input: 4.0, output: 20.0 },
  { match: /^gemini-4-neon/, input: 3.0, output: 15.0 },
  { match: /^gemini-4-hydrogen/, input: 1.5, output: 7.5 },
];

/** Estimated USD cost of a reply, or undefined when the model's price is unknown. */
export function estimateCost(
  model: string | undefined,
  inputTokens: number | undefined,
  outputTokens: number | undefined
): number | undefined {
  if (!model || inputTokens === undefined || outputTokens === undefined) return undefined;
  const rule = PRICE_RULES.find((r) => r.match.test(model.toLowerCase()));
  if (!rule) return undefined;
  return (inputTokens * rule.input + outputTokens * rule.output) / 1_000_000;
}

export function formatTokens(count: number): string {
  return count >= 1000 ? `${(count / 1000).toFixed(count >= 10000 ? 0 : 1)}k` : String(count);
}

export function formatCost(usd: number): string {
  if (usd < 0.01) return "<$0.01";
  return `$${usd.toFixed(usd < 1 ? 3 : 2)}`;
}
