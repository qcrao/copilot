// src/types.ts

export interface AIProvider {
  id: string;
  name: string;
  baseUrl?: string;
  models: string[];
  apiKeyUrl?: string; // URL to generate/manage API keys
  billingUrl?: string; // URL to view billing/usage
  isLocal?: boolean; // Indicates whether it's a local service
  requiresApiKey?: boolean; // Whether API key is required
  supportsDynamicModels?: boolean; // Whether models can be fetched dynamically
}

export interface MultiProviderSettings {
  apiKeys: { [providerId: string]: string };
  currentModel: string;
  currentModelProvider?: string; // Provider ID for the current model
  temperature?: number;
  maxTokens?: number;
  maxInputTokens?: number; // Maximum input tokens for requests
  responseLanguage?: string;
  ollamaBaseUrl?: string; // Ollama local service address
  customOpenAIBaseUrl?: string; // Custom OpenAI compatible API base URL
  customModels?: { [providerId: string]: string }; // Custom model lists for each provider (comma-separated)
  graphTools?: boolean; // Let the model search and read the graph with tools
  memory?: boolean; // Read Copilot/Memory into the prompt and let the model propose new facts
}

/** One tool call the assistant made while answering (shown as the agent trace). */
export interface AgentStep {
  id: string;
  tool: string;
  input?: Record<string, unknown>;
  status: "running" | "done" | "error";
  summary?: string;
}

/** A block (and its children) Copilot proposes to add. */
export interface ProposedBlock {
  text: string;
  children: ProposedBlock[];
}

/**
 * A change Copilot proposes to the graph. Nothing is written until the user
 * applies it; undo only reverts what this proposal wrote.
 */
export interface WriteProposal {
  id: string;
  kind: "add" | "update";
  status: "pending" | "applying" | "applied" | "discarded" | "undone" | "failed";
  /** add: where the blocks go */
  target?: {
    /** Page title shown on the card (and created on apply if missing). */
    pageTitle: string;
    /** Page uid; for daily notes this is MM-DD-YYYY. */
    pageUid?: string;
    /** Set when the parent is a block rather than the page itself. */
    parentBlockUid?: string;
    parentBlockText?: string;
    position: "first" | "last";
    /** True if the page did not exist when proposed. */
    createsPage?: boolean;
  };
  blocks?: ProposedBlock[];
  /** update: the block, its text when proposed, and the replacement */
  blockUid?: string;
  oldText?: string;
  newText?: string;
  /** What apply actually wrote, so undo can revert exactly that. */
  written?: {
    blocks: Array<{ uid: string; text: string; parentUid: string }>;
    createdPageUid?: string;
  };
  error?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** What the model saw for this turn when it differs from the shown content
   * (block actions and skills show a short label). Kept for follow-ups. */
  promptContent?: string;
  timestamp: Date;
  model?: string; // AI model used for this message
  modelProvider?: string; // Provider of the model (openai, anthropic, etc.)
  isStreaming?: boolean; // Whether this message is currently being streamed
  steps?: AgentStep[]; // Graph lookups made while generating this answer
  proposals?: WriteProposal[]; // Changes to the graph the assistant proposed
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

export interface RoamBlock {
  uid: string;
  string: string;
  children?: RoamBlock[];
  order?: number;
}

export interface RoamPage {
  title: string;
  uid: string;
  blocks: RoamBlock[];
}

export interface PageContext {
  currentPage?: RoamPage;
  visibleBlocks: RoamBlock[];
  selectedText?: string;
  dailyNote?: RoamPage;
  linkedReferences: RoamBlock[];
  linkedReferencesTotal?: number; // Total backlinks count (may exceed array length)
  sidebarNotes?: RoamPage[];
  visibleDailyNotes?: RoamPage[]; // New: visible daily notes for daily notes view
}

export interface CopilotState {
  isOpen: boolean;
  isMinimized: boolean;
  messages: ChatMessage[];
  isLoading: boolean;
}

// Context preservation interfaces
export interface PreservedContextItem {
  uid: string;
  type: "page" | "block" | "dailyNote" | "linkedReference" | "sidebarNote";
  title?: string;
  content?: string; // Optional: can be reconstructed from UID
  timestamp: string;
}

export interface PreservedContext {
  timestamp: string;
  currentPageUid?: string;
  visibleBlockUids: string[];
  selectedText?: string;
  dailyNoteUid?: string;
  linkedReferenceUids: string[];
  sidebarNoteUids: string[];
  visibleDailyNoteUids?: string[];
  contextItems?: PreservedContextItem[]; // Full context items for fallback
}

// Conversation management interfaces
export interface ConversationMetadata {
  id: string;
  title: string;
  lastUpdated: string;
  messageCount: number;
  createdAt: string;
  tags?: string[];
  preservedContext?: PreservedContext;
}

export interface ConversationData {
  id: string;
  messages: ChatMessage[];
  metadata: ConversationMetadata;
}

export interface ConversationSettings {
  maxConversations: number; // Default 50
  maxMessagesPerConversation: number; // Default 100
  autoCleanup: boolean; // Auto clean old conversation
  compressionThreshold: number; // Compression threshold (character count)
  maxAge: number; // Maximum save days
}

export interface ConversationListState {
  conversations: ConversationMetadata[];
  currentConversationId: string | null;
  isLoading: boolean;
  searchQuery: string;
  showList: boolean;
}

// Prompt Template interfaces

export interface PromptTemplate {
  id: string;
  title: string;
  description: string;
  prompt: string;
  category: string;
  icon: string;
  color: string;
  requiresContext: boolean;
  contextType?: "current-page" | "date-range" | "selected-text";
}

export interface PromptTemplateSettings {
  hiddenTemplates: string[]; // Array of template IDs that are hidden
}

export interface CustomPromptTemplate extends PromptTemplate {
  isCustom: true;
  createdAt: string;
  updatedAt: string;
}

export interface UserTemplateSettings {
  customTemplates: CustomPromptTemplate[];
  hiddenCustomTemplates: string[]; // Array of custom template IDs that are hidden
}

// Universal search interfaces for @ symbol triggered search
export interface UniversalSearchResult {
  type: "page" | "block" | "daily-note";
  uid: string;
  title?: string; // for pages and daily notes
  content?: string; // for blocks
  preview: string; // formatted preview text for display
  pageTitle?: string; // parent page title for blocks
  highlightedText?: string; // text with search term highlighted
}

export interface UniversalSearchResponse {
  results: UniversalSearchResult[];
  totalFound: number;
  searchTerm: string;
  executionTime: number;
}

// Default model lists shown in the model selector. Users can override any
// provider's list via the "Custom Models" setting. Last reviewed: 2026-12.
const OPENAI_MODELS = [
  "gpt-6.2-astra", // Most capable GPT-6.2 model
  "gpt-6.2-sol", // Balanced GPT-6.2 model
  "gpt-6.1-terra", // GPT-6.1 Terra
  "gpt-6-luna", // Fastest, most cost-effective GPT-6 model
  "gpt-5.2", // Previous generation
  "gpt-5.1", // Previous generation (retires 2027-04)
];

export const AI_PROVIDERS: AIProvider[] = [
  {
    id: "openai",
    name: "OpenAI",
    models: OPENAI_MODELS,
    apiKeyUrl: "https://platform.openai.com/api-keys",
    billingUrl: "https://platform.openai.com/usage",
    requiresApiKey: true,
  },
  {
    id: "anthropic",
    name: "Anthropic",
    models: [
      "claude-opus-5-5", // Latest Opus
      "claude-sonnet-5-5", // Latest Sonnet
      "claude-haiku-5-5", // Latest Haiku, most cost-effective
      "claude-fable-5-2", // Most capable (premium pricing)
      "claude-opus-4-8", // Previous Opus
      "claude-sonnet-4-6", // Previous Sonnet
      "claude-haiku-4-5", // Previous Haiku
    ],
    apiKeyUrl: "https://console.anthropic.com/settings/keys",
    billingUrl: "https://console.anthropic.com/settings/billing",
    requiresApiKey: true,
  },
  {
    id: "groq",
    name: "Groq",
    models: [
      "openai/gpt-oss-120b", // OpenAI open-weight reasoning model
      "openai/gpt-oss-20b", // Smaller OpenAI open-weight model
      "llama-3.3-70b-versatile",
      "llama-3.1-8b-instant", // Most cost-effective
    ],
    apiKeyUrl: "https://console.groq.com/keys",
    billingUrl: "https://console.groq.com/settings/billing",
    requiresApiKey: true,
  },
  {
    id: "xai",
    name: "xAI (Grok)",
    models: [
      "grok-4.7", // Latest flagship model
      "grok-4.6",
      "grok-4.3", // 1M context, lower price
      "grok-4.20-0309-reasoning",
      "grok-4.20-0309-non-reasoning",
    ],
    apiKeyUrl: "https://console.x.ai/",
    billingUrl: "https://console.x.ai/",
    requiresApiKey: true,
  },
  {
    id: "gemini",
    name: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    models: [
      "gemini-4-carbon", // Strongest reasoning model
      "gemini-4-neon", // Frontier intelligence, faster
      "gemini-4-hydrogen", // Fast and efficient everyday model
      "gemini-3.8-flash", // Previous-generation Flash
      "gemini-3.5-flash-lite", // Fastest, most cost-effective
    ],
    apiKeyUrl: "https://aistudio.google.com/app/apikey",
    billingUrl: "https://console.cloud.google.com/billing",
    requiresApiKey: true,
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    models: [
      "deepseek-flash", // DeepSeek V4.1 Flash
      "deepseek-v4-pro", // DeepSeek V4 Pro (thinking by default)
    ],
    apiKeyUrl: "https://platform.deepseek.com/api_keys",
    billingUrl: "https://platform.deepseek.com/usage",
    requiresApiKey: true,
  },
  {
    id: "custom-openai",
    name: "Custom OpenAI",
    models: OPENAI_MODELS,
    apiKeyUrl: "",
    billingUrl: "",
    requiresApiKey: true,
  },
  {
    id: "ollama",
    name: "Ollama (Local)",
    models: [], // Dynamically fetched, not hardcoded here
    isLocal: true,
    requiresApiKey: false,
    supportsDynamicModels: true,
  },
];

/**
 * Best-effort guess of the provider for a model ID that is not in any
 * provider's model list (e.g. a model saved before the list was updated).
 * Returns undefined when the model family is unknown.
 */
export function inferProviderFromModel(model: string): string | undefined {
  const m = model.toLowerCase();
  if (m.includes("gpt-oss")) return "groq";
  if (m.startsWith("gpt-") || /^o\d/.test(m)) return "openai";
  if (m.includes("claude")) return "anthropic";
  if (m.includes("gemini")) return "gemini";
  if (m.includes("grok")) return "xai";
  if (m.startsWith("deepseek-")) return "deepseek";
  if (m.startsWith("llama-")) return "groq";
  return undefined;
}
