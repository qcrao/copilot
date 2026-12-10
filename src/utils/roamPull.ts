// src/utils/roamPull.ts
// Safe wrapper around roamAlphaAPI.pull. Roam documents the pull pattern as an
// EDN string, so selectors written as JS arrays/objects are converted first,
// and the call keeps roamAlphaAPI as its receiver.

type Selector = string | Array<string | Record<string, Selector>>;

/** Convert a JS pull selector such as [":block/uid", {":block/children": [...]}] to EDN. */
export function selectorToEdn(selector: Selector | Record<string, Selector>): string {
  if (typeof selector === "string") return selector;
  if (Array.isArray(selector)) {
    return `[${selector.map((item) => selectorToEdn(item as any)).join(" ")}]`;
  }
  return `{${Object.entries(selector)
    .map(([key, value]) => `${key} ${selectorToEdn(value)}`)
    .join(" ")}}`;
}

/**
 * Pull an entity. Returns null when the entity doesn't exist or the API is
 * unavailable; throws only if every call form fails.
 */
export function roamPull(selector: Selector, eid: any): Record<string, any> | null {
  const api = (window as any).roamAlphaAPI;
  const pullFn = api?.data?.pull || api?.pull;
  if (typeof pullFn !== "function") return null;
  const receiver = api?.data?.pull ? api.data : api;

  const pattern = typeof selector === "string" ? selector : selectorToEdn(selector);
  try {
    return pullFn.call(receiver, pattern, eid) || null;
  } catch (ednError) {
    if (typeof selector === "string") throw ednError;
    // Older API versions accepted the selector as a JS value.
    return pullFn.call(receiver, selector, eid) || null;
  }
}
