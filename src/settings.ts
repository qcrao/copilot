// src/settings.ts
import React from "react";
import { MultiProviderSettings, AI_PROVIDERS, AIProvider } from "./types";
import { DEFAULT_MAX_COMPLETION_TOKENS } from "./utils/tokenLimits";
import { LAYOUT_LABELS, getLayout, setLayout } from "./utils/layout";

export function normalizeLocalHttpBaseUrl(baseUrl: string): string {
  return baseUrl.replace(
    /^https:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?=[:/]|$)/i,
    "http://$1"
  );
}

const DEFAULT_TEMPERATURE = 0.7;
const DEFAULT_MAX_INPUT_TOKENS = 120000;

// New multi-provider settings
export let multiProviderSettings: MultiProviderSettings = {
  currentModel: "",
  temperature: DEFAULT_TEMPERATURE,
  maxInputTokens: DEFAULT_MAX_INPUT_TOKENS,
  responseLanguage: "",
  apiKeys: {},
  ollamaBaseUrl: "http://localhost:11434",
  customOpenAIBaseUrl: "https://api.openai.com/v1",
  customModels: {},
  graphTools: true,
  memory: true,
};

/** Window event fired when keys or the current model change outside the selector. */
export const MODELS_CHANGED_EVENT = "rr-copilot-models-changed";

// Roam extensionAPI handle, captured on load so UI code can persist settings.
let extensionAPIRef: any = null;

/** Persist the selected model (and its provider) so it survives reloads. */
export function saveCurrentModel(model: string, provider?: string) {
  multiProviderSettings.currentModel = model;
  if (provider) {
    multiProviderSettings.currentModelProvider = provider;
  }
  try {
    extensionAPIRef?.settings.set("copilot-current-model", model);
    if (provider) {
      extensionAPIRef?.settings.set("copilot-current-model-provider", provider);
    }
  } catch (error) {
    console.warn("Could not save model setting:", error);
  }
}

/** Persist an API key entered outside the Roam settings panel (e.g. first-run setup). */
export function saveApiKey(providerId: string, apiKey: string) {
  const value = apiKey.trim();
  multiProviderSettings.apiKeys[providerId] = value;
  try {
    extensionAPIRef?.settings.set(`copilot-api-key-${providerId}`, value);
  } catch (error) {
    console.warn("Could not save API key:", error);
  }
}

function parsePositiveNumber(value: unknown, parse: (v: string) => number): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const n = parse(String(value));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export function loadInitialSettings(extensionAPI: any) {
  extensionAPIRef = extensionAPI;
  const get = (key: string) => extensionAPI.settings.get(key);

  // Load API keys and custom model lists for all providers
  const apiKeys: { [providerId: string]: string } = {};
  const customModels: { [providerId: string]: string } = {};
  AI_PROVIDERS.forEach((provider) => {
    const savedKey = get(`copilot-api-key-${provider.id}`);
    if (savedKey) apiKeys[provider.id] = savedKey;
    const savedCustomModels = get(`copilot-custom-models-${provider.id}`);
    if (savedCustomModels) customModels[provider.id] = savedCustomModels;
  });

  // Validate the saved model against currently available models. The saved
  // model may have been retired or its provider removed; fall back to a model
  // from the same provider when possible and keep the provider in sync.
  const availableModels = getSyncAvailableModelsWithKeys(apiKeys, customModels);
  const savedModel: string = get("copilot-current-model") || "";
  const savedProvider: string | undefined = get("copilot-current-model-provider") || undefined;

  const match =
    availableModels.find((m) => m.model === savedModel && m.provider === savedProvider) ||
    availableModels.find((m) => m.model === savedModel) ||
    availableModels.find((m) => m.provider === savedProvider) ||
    availableModels[0];

  // Ollama models are fetched dynamically and are not in the sync list.
  const keepSavedOllamaModel = savedProvider === "ollama" && !!savedModel;

  const savedTemperature = parseFloat(get("copilot-temperature"));

  // Default on. Store it so Roam's settings switch, which reads the stored value, shows it as on.
  for (const key of ["copilot-graph-tools", "copilot-memory"]) {
    if (get(key) === undefined || get(key) === null) {
      try {
        extensionAPI.settings.set(key, true);
      } catch {
        // Settings unavailable; the in-memory default still applies.
      }
    }
  }

  multiProviderSettings = {
    apiKeys,
    currentModel: keepSavedOllamaModel ? savedModel : match?.model || "",
    currentModelProvider: keepSavedOllamaModel ? "ollama" : match?.provider,
    temperature:
      Number.isFinite(savedTemperature) && savedTemperature >= 0 && savedTemperature <= 1
        ? savedTemperature
        : DEFAULT_TEMPERATURE,
    // Undefined unless the user set it; a provider-specific default applies then.
    maxTokens: parsePositiveNumber(get("copilot-max-tokens"), parseInt),
    maxInputTokens:
      parsePositiveNumber(get("copilot-max-input-tokens"), parseInt) ?? DEFAULT_MAX_INPUT_TOKENS,
    responseLanguage: (get("copilot-response-language") || "").trim(),
    ollamaBaseUrl: get("copilot-ollama-base-url") || "http://localhost:11434",
    customOpenAIBaseUrl: normalizeLocalHttpBaseUrl(
      get("copilot-custom-openai-base-url") || "https://api.openai.com/v1"
    ),
    customModels,
    graphTools: get("copilot-graph-tools") !== false,
    memory: get("copilot-memory") !== false,
  };
}

// Helper function to get models for a provider (custom or default)
function getProviderModels(provider: AIProvider, customModels: { [providerId: string]: string }): string[] {
  // Check if there are custom models for this provider
  const customModelList = customModels[provider.id];
  if (customModelList && customModelList.trim()) {
    // Parse comma-separated custom models
    return customModelList.split(',').map(model => model.trim()).filter(model => model);
  }
  
  // Use default models
  return provider.models;
}

// Synchronous version for initial loading (uses fallback models for Ollama)
function getSyncAvailableModelsWithKeys(
  apiKeys: { [providerId: string]: string },
  customModels: { [providerId: string]: string } = {}
): Array<{ model: string; provider: string; providerName: string }> {
  const availableModels: Array<{
    model: string;
    provider: string;
    providerName: string;
  }> = [];

  AI_PROVIDERS.forEach((provider) => {
    // Ollama doesn't need API key, directly available
    const hasApiKey =
      provider.id === "ollama" ||
      (apiKeys[provider.id] && apiKeys[provider.id].trim() !== "");

    if (hasApiKey) {
      const models = getProviderModels(provider, customModels);
      
      // For Ollama, skip if no models defined (will be loaded dynamically)
      if (provider.id === "ollama" && models.length === 0) {
        return;
      }

      models.forEach((model) => {
        availableModels.push({
          model,
          provider: provider.id,
          providerName: provider.name,
        });
      });
    }
  });

  return availableModels;
}

// Helper function to get available models with given API keys
async function getAvailableModelsWithKeys(
  apiKeys: { [providerId: string]: string },
  customModels: { [providerId: string]: string } = {}
): Promise<Array<{ model: string; provider: string; providerName: string }>> {
  const availableModels: Array<{
    model: string;
    provider: string;
    providerName: string;
  }> = [];

  for (const provider of AI_PROVIDERS) {
    // Ollama doesn't need API key, directly available
    const hasApiKey =
      provider.id === "ollama" ||
      (apiKeys[provider.id] && apiKeys[provider.id].trim() !== "");

    if (hasApiKey) {
      let models = getProviderModels(provider, customModels);

      const shouldFetchDynamicOllamaModels =
        provider.id === "ollama" &&
        provider.supportsDynamicModels &&
        !customModels[provider.id] &&
        multiProviderSettings.currentModelProvider === "ollama";

      // For Ollama, only fetch dynamic models when the current conversation is using Ollama.
      if (shouldFetchDynamicOllamaModels) {
        try {
          const { AIService } = await import("./services/aiService");
          const dynamicModels = await AIService.getOllamaModels();
          if (dynamicModels.length > 0) {
            models = dynamicModels;
          }
        } catch (error: any) {
          // Skip adding any Ollama models when any error occurs (CORS, network, etc.)
          continue;
        }
      }

      if (
        provider.id === "ollama" &&
        provider.supportsDynamicModels &&
        !customModels[provider.id] &&
        !shouldFetchDynamicOllamaModels
      ) {
        continue;
      }

      models.forEach((model) => {
        availableModels.push({
          model,
          provider: provider.id,
          providerName: provider.name,
        });
      });
    }
  }

  return availableModels;
}

// Helper function to get all available models (only providers with API keys)
export async function getAvailableModels(): Promise<
  Array<{ model: string; provider: string; providerName: string }>
> {
  return await getAvailableModelsWithKeys(
    multiProviderSettings.apiKeys,
    multiProviderSettings.customModels || {}
  );
}

export function initPanelConfig(extensionAPI: any) {
  // Create settings for all providers
  const providerSettings: any[] = [];

  AI_PROVIDERS.forEach((provider) => {
    // Custom OpenAI needs both API key and base URL configuration
    if (provider.id === "custom-openai") {
      // Add base URL input setting first
      providerSettings.push({
        id: `copilot-custom-openai-base-url`,
        name: `${provider.name} Base URL`,
        description: React.createElement(
          React.Fragment,
          {},
          "Enter the base URL of an OpenAI API compatible server",
          React.createElement("br"),
          React.createElement("small", {}, "Default: https://api.openai.com/v1"),
          React.createElement("br"),
          React.createElement("small", {}, "Example: https://your-server.com/v1")
        ),
        action: {
          type: "input",
          placeholder: "https://api.openai.com/v1",
          value:
            multiProviderSettings.customOpenAIBaseUrl || "https://api.openai.com/v1",
          onChange: (evt: any) => {
            const value = evt?.target?.value;
            if (value !== undefined) {
              multiProviderSettings.customOpenAIBaseUrl =
                normalizeLocalHttpBaseUrl(value || "https://api.openai.com/v1");
              extensionAPI.settings.set(
                "copilot-custom-openai-base-url",
                multiProviderSettings.customOpenAIBaseUrl
              );
            }
          },
        },
      });

      // Continue with regular API key and custom models settings (don't return early)
    }

    // Ollama is a local service, doesn't need API key, but needs service address configuration
    else if (provider.id === "ollama") {
      providerSettings.push({
        id: `copilot-ollama-base-url`,
        name: `${provider.name} Service URL`,
        description: React.createElement(
          React.Fragment,
          {},
          "Enter your local Ollama service URL",
          React.createElement("br"),
          React.createElement("small", {}, "Default: http://localhost:11434"),
          React.createElement("br"),
          React.createElement(
            "a",
            {
              href: "https://ollama.com/",
              target: "_blank",
              rel: "noopener noreferrer",
            },
            "📥 Download Ollama"
          ),
          " | ",
          React.createElement(
            "a",
            {
              href: "https://ollama.com/library",
              target: "_blank",
              rel: "noopener noreferrer",
            },
            "🤖 Browse Models"
          )
        ),
        action: {
          type: "input",
          placeholder: "http://localhost:11434",
          value:
            multiProviderSettings.ollamaBaseUrl || "http://localhost:11434",
          onChange: (evt: any) => {
            const value = evt?.target?.value;
            if (value !== undefined) {
              multiProviderSettings.ollamaBaseUrl =
                value || "http://localhost:11434";
              extensionAPI.settings.set(
                "copilot-ollama-base-url",
                multiProviderSettings.ollamaBaseUrl
              );
            }
          },
        },
      });

      // Add custom models input for Ollama
      providerSettings.push({
        id: `copilot-custom-models-${provider.id}`,
        name: `${provider.name} Custom Models`,
        description: React.createElement(
          React.Fragment,
          {},
          "Enter custom models for Ollama (comma-separated)",
          React.createElement("br"),
          React.createElement("small", {}, "Leave empty to auto-detect models"),
          React.createElement("br"),
          React.createElement("small", {}, "Example: llama3.2:1b, codellama:7b")
        ),
        action: {
          type: "input",
          placeholder: "llama3.2:1b, codellama:7b",
          value: multiProviderSettings.customModels?.[provider.id] || "",
          onChange: (evt: any) => {
            const value = evt?.target?.value;
            if (value === undefined) return;

            if (!multiProviderSettings.customModels) {
              multiProviderSettings.customModels = {};
            }
            multiProviderSettings.customModels[provider.id] = value;
            extensionAPI.settings.set(`copilot-custom-models-${provider.id}`, value);
          },
        },
      });

      return; // Skip API key setting for Ollama
    }

    // Build description with clickable links for API-based providers
    const links: React.ReactElement[] = [];
    if (provider.apiKeyUrl) {
      links.push(
        React.createElement(
          "a",
          {
            key: "api-key",
            href: provider.apiKeyUrl,
            target: "_blank",
            rel: "noopener noreferrer",
          },
          "🔑 Get API Key"
        )
      );
    }
    if (provider.billingUrl) {
      links.push(
        React.createElement(
          "a",
          {
            key: "billing",
            href: provider.billingUrl,
            target: "_blank",
            rel: "noopener noreferrer",
          },
          "💳 View Usage"
        )
      );
    }

    const description =
      links.length > 0
        ? React.createElement(
            React.Fragment,
            {},
            `Enter your ${provider.name} API key`,
            React.createElement("br"),
            ...links.map((link, index) =>
              React.createElement(
                React.Fragment,
                { key: index },
                index > 0 ? " | " : "",
                link
              )
            )
          )
        : `Enter your ${provider.name} API key`;

    // Add API key input setting
    providerSettings.push({
      id: `copilot-api-key-${provider.id}`,
      name: `${provider.name} API Key`,
      description: description,
      action: {
        type: "input",
        placeholder: `Enter your ${provider.name} API key...`,
        value: multiProviderSettings.apiKeys[provider.id] || "",
        onChange: (evt: any) => {
          const value = evt?.target?.value;
          if (value === undefined) return;

          multiProviderSettings.apiKeys[provider.id] = value;
          extensionAPI.settings.set(`copilot-api-key-${provider.id}`, value);
        },
      },
    });

    // Add custom models input setting
    const defaultModels = provider.models.join(", ");
    providerSettings.push({
      id: `copilot-custom-models-${provider.id}`,
      name: `${provider.name} Custom Models`,
      description: React.createElement(
        React.Fragment,
        {},
        `Enter custom models for ${provider.name} (comma-separated)`,
        React.createElement("br"),
        React.createElement("small", {}, `Default: ${defaultModels}`),
        React.createElement("br"),
        React.createElement("small", {}, "Leave empty to use default models")
      ),
      action: {
        type: "input",
        placeholder: defaultModels,
        value: multiProviderSettings.customModels?.[provider.id] || "",
        onChange: (evt: any) => {
          const value = evt?.target?.value;
          if (value === undefined) return;

          if (!multiProviderSettings.customModels) {
            multiProviderSettings.customModels = {};
          }
          multiProviderSettings.customModels[provider.id] = value;
          extensionAPI.settings.set(`copilot-custom-models-${provider.id}`, value);
        },
      },
    });
  });

  return {
    tabTitle: "Roam Copilot",
    settings: [
      ...providerSettings,
      {
        id: "copilot-response-language",
        name: "Response Language",
        description: React.createElement(
          React.Fragment,
          {},
          "Language for AI responses",
          React.createElement("br"),
          React.createElement("small", {}, "Leave empty to reply in the language you write in. Or enter a fixed language (e.g., English, Chinese, Japanese).")
        ),
        action: {
          type: "input",
          placeholder: "Auto (match your message)",
          value: multiProviderSettings.responseLanguage || "",
          onChange: (evt: any) => {
            const value = evt?.target?.value;
            if (value !== undefined) {
              multiProviderSettings.responseLanguage = value.trim();
              extensionAPI.settings.set("copilot-response-language", multiProviderSettings.responseLanguage);
            }
          },
        },
      },
      {
        id: "copilot-graph-tools",
        name: "Search Your Graph",
        description:
          "Let the model search pages, backlinks and daily notes across your graph, and propose blocks to add or edit (written only when you click Apply). Works with OpenAI, Anthropic, Gemini, DeepSeek and xAI.",
        action: {
          type: "switch",
          value: multiProviderSettings.graphTools !== false,
          onChange: (evt: any) => {
            const enabled = !!evt?.target?.checked;
            multiProviderSettings.graphTools = enabled;
            extensionAPI.settings.set("copilot-graph-tools", enabled);
          },
        },
      },
      {
        id: "copilot-memory",
        name: "Memory",
        description:
          "Copilot reads the page [[Copilot/Memory]] to remember your preferences and projects, and can suggest new facts to save there (only when you click Apply). Edit or delete facts on that page.",
        action: {
          type: "switch",
          value: multiProviderSettings.memory !== false,
          onChange: (evt: any) => {
            const enabled = !!evt?.target?.checked;
            multiProviderSettings.memory = enabled;
            extensionAPI.settings.set("copilot-memory", enabled);
          },
        },
      },
      {
        id: "copilot-layout",
        name: "Window",
        description:
          "Show Copilot as a sidebar on the right, or as a floating window you can drag and resize. You can also switch from the button in Copilot's header.",
        action: {
          type: "select",
          items: [LAYOUT_LABELS.sidebar, LAYOUT_LABELS.floating],
          value: LAYOUT_LABELS[getLayout()],
          onChange: (evt: any) => {
            const label = typeof evt === "string" ? evt : evt?.target?.value;
            setLayout(label === LAYOUT_LABELS.floating ? "floating" : "sidebar");
          },
        },
      },
      {
        id: "copilot-temperature",
        name: "Temperature",
        description: "Control randomness in responses (0.0 - 1.0)",
        action: {
          type: "input",
          placeholder: "0.7",
          value: multiProviderSettings.temperature?.toString(),
          onChange: (evt: any) => {
            const value = evt?.target?.value;
            if (!value) return;

            const temp = parseFloat(value);
            if (!isNaN(temp) && temp >= 0 && temp <= 1) {
              multiProviderSettings.temperature = temp;
              extensionAPI.settings.set("copilot-temperature", temp.toString());
            }
          },
        },
      },
      {
        id: "copilot-max-tokens",
        name: "Max Output Tokens",
        description: "Maximum number of tokens in a response (includes thinking tokens for reasoning models; clamped to each model's limit)",
        action: {
          type: "input",
          placeholder: String(DEFAULT_MAX_COMPLETION_TOKENS),
          value: multiProviderSettings.maxTokens?.toString() || "",
          onChange: (evt: any) => {
            const value = evt?.target?.value;
            if (!value) return;

            const tokens = parseInt(value);
            if (!isNaN(tokens) && tokens > 0) {
              multiProviderSettings.maxTokens = tokens;
              extensionAPI.settings.set(
                "copilot-max-tokens",
                tokens.toString()
              );
            }
          },
        },
      },
      {
        id: "copilot-max-input-tokens",
        name: "Max Input Tokens",
        description: "Maximum number of tokens in input (including context)",
        action: {
          type: "input",
          placeholder: "120000",
          value: multiProviderSettings.maxInputTokens?.toString(),
          onChange: (evt: any) => {
            const value = evt?.target?.value;
            if (!value) return;

            const tokens = parseInt(value);
            if (!isNaN(tokens) && tokens > 0) {
              multiProviderSettings.maxInputTokens = tokens;
              extensionAPI.settings.set(
                "copilot-max-input-tokens",
                tokens.toString()
              );
            }
          },
        },
      },
    ],
  };
}
