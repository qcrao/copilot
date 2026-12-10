// src/utils/shared/constants.ts

/**
 * Shared constants for Roam Copilot
 */

// Content Length Limits
export const CONTENT_LIMITS = {
  BLOCK_PREVIEW: 100,
} as const;

// UI Constants
export const UI_CONSTANTS = {
  CHAT_INPUT: {
    PLACEHOLDER_TEXT: "Ask anything — drag blocks, @ for pages, / for prompts",
  },
} as const;

// Debug Categories
export const DEBUG_CATEGORIES = {
  AI_SERVICE: "AI_SERVICE",
  ROAM_QUERY: "ROAM_QUERY",
  CONTEXT_MANAGER: "CONTEXT_MANAGER",
} as const;

// Feature Flags
export const FEATURE_FLAGS = {
  ENABLE_DEBUG_LOGGING: false,
} as const;
