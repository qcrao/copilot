// src/utils/iconUtils.ts

// Official LobeHub AI icons, pinned to a fixed version so icons cannot change
// or break unexpectedly.
const ICON_BASE = "https://unpkg.com/@lobehub/icons-static-svg@1.104.0/icons";
const ICON_URLS = {
  // Official AI provider icons from LobeHub CDN
  openai: `${ICON_BASE}/openai.svg`,
  anthropic:
    `${ICON_BASE}/anthropic.svg`,
  groq: `${ICON_BASE}/groq.svg`,
  grok: `${ICON_BASE}/grok.svg`,
  ollama: `${ICON_BASE}/ollama.svg`,
  deepseek:
    `${ICON_BASE}/deepseek.svg`,
  gemma: `${ICON_BASE}/gemma.svg`,
  gemini: `${ICON_BASE}/gemini.svg`,
  qwen: `${ICON_BASE}/qwen.svg`,
};

// Helper function to get display name for provider
export const getProviderDisplayName = (provider?: string): string => {
  if (provider === "custom-openai") {
    return "custom";
  }
  return provider || "unknown";
};

const capitalize = (word: string): string =>
  word ? word.charAt(0).toUpperCase() + word.slice(1) : word;

// Turn a model ID into a readable name using family-level rules, so new
// model IDs display well without per-model mappings.
const cleanModelName = (modelName: string): string => {
  // Remove date suffixes like -20241022 and Ollama's :latest tag
  const name = modelName.replace(/-\d{8}$/, "").replace(/:latest$/i, "");
  const lower = name.toLowerCase();

  // claude-opus-5-5 -> Claude Opus 5.5, claude-haiku-4-5 -> Claude Haiku 4.5
  const claude = lower.match(/^claude-([a-z]+)-(\d+)(?:-(\d+))?$/);
  if (claude) {
    return `Claude ${capitalize(claude[1])} ${claude[2]}${claude[3] ? `.${claude[3]}` : ""}`;
  }

  // gpt-6.2-astra -> GPT-6.2 Astra, gpt-4o-mini -> GPT-4o Mini
  if (lower.startsWith("gpt-")) {
    const [version, ...rest] = name.slice(4).split("-");
    return [`GPT-${version}`, ...rest.map(capitalize)].join(" ");
  }

  // gemini-4-carbon -> Gemini 4 Carbon, grok-4.7 -> Grok 4.7
  if (/^(gemini|grok|deepseek)-/.test(lower)) {
    return name
      .split("-")
      .map(capitalize)
      .join(" ")
      .replace(/^Deepseek/, "DeepSeek");
  }

  return name;
};

export const getModelDisplayInfo = (model?: string, provider?: string) => {
  if (!model) {
    return {
      iconUrl: null,
      fallbackIcon: "🤖",
      name: "AI Assistant",
      color: "#666",
      isLocal: false,
      blueprintIcon: null,
    };
  }

  // Clean the model name for display
  const cleanedName = cleanModelName(model);

  // Normalize model name for comparison
  const normalizedModel = model.toLowerCase();

  // Check if it's a local model (Ollama)
  const isLocal = provider === "ollama";

  // For local models, use original name to preserve tags like :latest, :70b
  const displayName = isLocal ? model : cleanedName;

  // For Ollama models, determine the specific icon based on model name
  if (isLocal) {
    // Specific local model icons based on model name
    if (normalizedModel.includes("deepseek")) {
      return {
        iconUrl: ICON_URLS.deepseek,
        fallbackIcon: "🔍",
        name: displayName,
        color: "#1A233A",
        isLocal: true,
        blueprintIcon: null,
      };
    }

    if (normalizedModel.includes("gemma")) {
      return {
        iconUrl: ICON_URLS.gemma,
        fallbackIcon: "💎",
        name: displayName,
        color: "#4285F4",
        isLocal: true,
        blueprintIcon: null,
      };
    }

    if (normalizedModel.includes("gpt")) {
      return {
        iconUrl: ICON_URLS.openai,
        fallbackIcon: "🤖",
        name: displayName,
        color: "#10A37F",
        isLocal: true,
        blueprintIcon: null,
      };
    }

    if (normalizedModel.includes("llama")) {
      return {
        iconUrl: ICON_URLS.groq,
        fallbackIcon: "⚡",
        name: displayName,
        color: "#FF6B6B",
        isLocal: true,
        blueprintIcon: null,
      };
    }

    if (normalizedModel.includes("qwen")) {
      return {
        iconUrl: ICON_URLS.qwen,
        fallbackIcon: "🧠",
        name: displayName,
        color: "#6366F1",
        isLocal: true,
        blueprintIcon: null,
      };
    }

    if (normalizedModel.includes("claude")) {
      return {
        iconUrl: ICON_URLS.anthropic,
        fallbackIcon: "🧠",
        name: displayName,
        color: "#CC785C",
        isLocal: true,
        blueprintIcon: null,
      };
    }

    if (normalizedModel.includes("gemini")) {
      return {
        iconUrl: ICON_URLS.gemini,
        fallbackIcon: "💎",
        name: displayName,
        color: "#4285F4",
        isLocal: true,
        blueprintIcon: null,
      };
    }

    // Default for other local models
    return {
      iconUrl: ICON_URLS.ollama,
      fallbackIcon: "🏠",
      name: displayName,
      color: "#2E7D32",
      isLocal: true,
      blueprintIcon: null,
    };
  }

  // Non-Ollama providers: use provider-based icons regardless of model name
  switch (provider) {
    case "openai":
      return {
        iconUrl: ICON_URLS.openai,
        fallbackIcon: "🤖",
        name: cleanedName,
        color: "#10A37F",
        isLocal: false,
        blueprintIcon: null,
      };

    case "anthropic":
      return {
        iconUrl: ICON_URLS.anthropic,
        fallbackIcon: "🧠",
        name: cleanedName,
        color: "#CC785C",
        isLocal: false,
        blueprintIcon: null,
      };

    case "groq":
      return {
        iconUrl: ICON_URLS.groq,
        fallbackIcon: "⚡",
        name: cleanedName,
        color: "#FF6B6B",
        isLocal: false,
        blueprintIcon: null,
      };

    case "xai":
      return {
        iconUrl: ICON_URLS.grok,
        fallbackIcon: "🚀",
        name: cleanedName,
        color: "#1D9BF0",
        isLocal: false,
        blueprintIcon: null,
      };

    case "gemini":
      return {
        iconUrl: ICON_URLS.gemini,
        fallbackIcon: "💎",
        name: cleanedName,
        color: "#4285F4",
        isLocal: false,
        blueprintIcon: null,
      };

    case "deepseek":
      return {
        iconUrl: ICON_URLS.deepseek,
        fallbackIcon: "🔍",
        name: cleanedName,
        color: "#1A233A",
        isLocal: false,
        blueprintIcon: null,
      };

    case "custom-openai":
      // Smart icon matching for custom OpenAI provider based on model name
      let iconUrl = ICON_URLS.openai; // Default to OpenAI icon
      let fallbackIcon = "🤖";

      // Choose icon based on model name
      if (normalizedModel.includes("deepseek")) {
        iconUrl = ICON_URLS.deepseek;
        fallbackIcon = "🔍";
      } else if (normalizedModel.includes("claude")) {
        iconUrl = ICON_URLS.anthropic;
        fallbackIcon = "🧠";
      } else if (normalizedModel.includes("gemini")) {
        iconUrl = ICON_URLS.gemini;
        fallbackIcon = "💎";
      } else if (normalizedModel.includes("llama")) {
        iconUrl = ICON_URLS.groq;
        fallbackIcon = "⚡";
      } else if (normalizedModel.includes("grok")) {
        iconUrl = ICON_URLS.grok;
        fallbackIcon = "🚀";
      } else if (normalizedModel.includes("qwen")) {
        iconUrl = ICON_URLS.qwen;
        fallbackIcon = "🧠";
      } else if (normalizedModel.includes("gemma")) {
        iconUrl = ICON_URLS.gemma;
        fallbackIcon = "💎";
      }

      // All custom OpenAI models use purple color regardless of model type
      return {
        iconUrl,
        fallbackIcon,
        name: cleanedName,
        color: "#6366F1", // Purple for all custom-openai models
        isLocal: false,
        blueprintIcon: null,
      };

    default:
      // Fallback for unknown providers
      return {
        iconUrl: null,
        fallbackIcon: "🤖",
        name: cleanedName,
        color: "#666",
        isLocal: false,
        blueprintIcon: null,
      };
  }
};
