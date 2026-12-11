// src/utils/llmUtil.ts
import { createOpenAI } from "@ai-sdk/openai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { ModelMessage, streamText, LanguageModel, ToolSet, isStepCount } from "ai";
import { multiProviderSettings, normalizeLocalHttpBaseUrl } from "../settings";
import { AI_PROVIDERS, AIProvider, AgentStep, WriteProposal, inferProviderFromModel } from "../types";

interface LLMConfig {
  provider: string;
  model: string;
  apiKey: string;
  baseUrl?: string;
  temperature?: number;
  maxTokens: number;
}

interface LLMMessage {
  role: string;
  content: string;
}

export interface LLMStreamChunk {
  text: string;
  isComplete: boolean;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
    /** Billed input over every step of a tool loop (promptTokens is the last step only). */
    totalInputTokens?: number;
  };
  error?: string;
  /** Present when a tool call starts or finishes. */
  step?: AgentStep;
  /** Present when a tool proposed a change to the graph. */
  proposal?: WriteProposal;
}

export interface StreamOptions {
  signal?: AbortSignal;
  tools?: ToolSet;
  /** Maximum model calls in one answer, including the final text step. */
  maxSteps?: number;
  /** Use this model instead of building one from the config (offline tests). */
  model?: LanguageModel;
}

interface ResolvedProvider {
  provider: AIProvider;
  apiKey: string;
}

const DEFAULT_OLLAMA_BASE_URL = "http://localhost:11434";
const DEFAULT_CUSTOM_OPENAI_BASE_URL = "https://api.openai.com/v1";

function getOllamaBaseUrl(): string {
  return (multiProviderSettings.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL).replace(/\/+$/, "");
}

function getCustomOpenAIBaseUrl(): string {
  return normalizeLocalHttpBaseUrl(
    multiProviderSettings.customOpenAIBaseUrl || DEFAULT_CUSTOM_OPENAI_BASE_URL
  );
}

function getConfiguredBaseUrl(config: LLMConfig): string {
  switch (config.provider) {
    case "openai":
      return config.baseUrl || "https://api.openai.com/v1";
    case "anthropic":
      return config.baseUrl || "https://api.anthropic.com/v1";
    case "groq":
      return config.baseUrl || "https://api.groq.com/openai/v1";
    case "xai":
      return config.baseUrl || "https://api.x.ai/v1";
    case "ollama":
      return `${getOllamaBaseUrl()}/v1`;
    case "gemini":
      return config.baseUrl || "https://generativelanguage.googleapis.com/v1beta";
    case "deepseek":
      return config.baseUrl || "https://api.deepseek.com";
    case "custom-openai":
      return config.baseUrl || getCustomOpenAIBaseUrl();
    default:
      return config.baseUrl || "";
  }
}

function isLocalBaseUrl(baseUrl: string): boolean {
  return /(^https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/i.test(baseUrl);
}

function getReadableNetworkError(config: LLMConfig, error: any): string {
  const message = error?.message || String(error);
  const baseUrl = getConfiguredBaseUrl(config);

  if (!message.toLowerCase().includes("fetch")) {
    return message;
  }

  if (isLocalBaseUrl(baseUrl)) {
    return [
      `Cannot connect to ${config.provider} at ${baseUrl}.`,
      "Check that the local service is running and the base URL protocol is correct.",
      "For Ollama, use http://localhost:11434, not https://localhost:11434.",
      "If Roam still blocks the request, start Ollama with OLLAMA_ORIGINS=*.",
    ].join(" ");
  }

  return [
    `Network request failed for ${config.provider} at ${baseUrl}.`,
    "Check the provider base URL, network access, and whether the provider allows browser-based requests from Roam.",
  ].join(" ");
}

function hasKey(apiKey?: string): apiKey is string {
  return typeof apiKey === "string" && apiKey.trim() !== "";
}

function parseModelList(list?: string): string[] {
  if (!list || !list.trim()) return [];
  return list
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
}

/** Resolve the API key (and dynamic base URL) for a provider, or null if unusable. */
function resolveProvider(provider: AIProvider | undefined): ResolvedProvider | null {
  if (!provider) return null;
  if (provider.id === "ollama") {
    return { provider, apiKey: "" };
  }
  const apiKey = multiProviderSettings.apiKeys[provider.id];
  if (!hasKey(apiKey)) return null;
  if (provider.id === "custom-openai") {
    return { provider: { ...provider, baseUrl: getCustomOpenAIBaseUrl() }, apiKey };
  }
  return { provider, apiKey };
}

function findProvider(id?: string): AIProvider | undefined {
  return id ? AI_PROVIDERS.find((p) => p.id === id) : undefined;
}

export class LLMUtil {
  private static getProviderClient(config: LLMConfig): LanguageModel {
    const { provider, model, apiKey, baseUrl } = config;

    switch (provider) {
      case "openai":
        // OpenAI itself uses the default (Responses API) model.
        return createOpenAI({ baseURL: baseUrl, apiKey })(model);

      case "anthropic":
        return createAnthropic({
          baseURL: baseUrl,
          apiKey,
          headers: {
            // Required so Claude accepts requests directly from Roam's browser context.
            "anthropic-dangerous-direct-browser-access": "true",
          },
        })(model);

      case "gemini":
        return createGoogle({ apiKey, baseURL: baseUrl })(model);

      case "deepseek":
        return createDeepSeek({ baseURL: baseUrl, apiKey })(model);

      // OpenAI-compatible servers: use Chat Completions, which every
      // compatible server implements (the Responses API is OpenAI-specific).
      case "groq":
      case "xai":
      case "ollama":
      case "custom-openai":
        return createOpenAI({
          baseURL: getConfiguredBaseUrl(config),
          apiKey: provider === "ollama" ? "ollama" : apiKey,
        }).chat(model);

      default:
        throw new Error(`Unsupported provider: ${provider}`);
    }
  }

  static async *generateStreamResponse(
    config: LLMConfig,
    messages: LLMMessage[],
    options: StreamOptions = {}
  ): AsyncGenerator<LLMStreamChunk> {
    const { signal, tools } = options;
    const hasTools = !!tools && Object.keys(tools).length > 0;
    const maxSteps = Math.max(2, options.maxSteps ?? 6);
    try {
      const model = options.model ?? this.getProviderClient(config);
      const instructions = messages
        .filter((m) => m.role === "system")
        .map((m) => m.content)
        .join("\n\n");
      const conversationMessages: ModelMessage[] = messages
        .filter((m) => m.role === "user" || m.role === "assistant")
        .map((m) => ({
          role: m.role as "user" | "assistant",
          content: m.content,
        }));

      let streamError: string | null = null;

      const result = streamText({
        model,
        instructions: instructions || undefined,
        messages: conversationMessages,
        temperature: config.temperature,
        maxOutputTokens: config.maxTokens,
        abortSignal: signal,
        ...(hasTools
          ? {
              tools,
              stopWhen: isStepCount(maxSteps),
              // Force a text answer on the last allowed step so the reply never ends on a tool call.
              prepareStep: ({ stepNumber }: { stepNumber: number }) =>
                stepNumber >= maxSteps - 1 ? { toolChoice: "none" as const } : undefined,
            }
          : {}),
        onError({ error }) {
          console.error("AI SDK stream error:", error);
          streamError = getReadableNetworkError(config, error);
        },
      });

      // Input tokens of the last model call: what the context actually held.
      // totalUsage sums input across steps and would overstate it.
      let lastStepInputTokens: number | undefined;
      // Separate text written in different steps (e.g. a sentence before a tool call
      // and the answer after it) so they don't run together.
      let hasText = false;
      let toolSinceText = false;

      for await (const part of result.stream) {
        switch (part.type) {
          case "text-delta":
            if (!part.text) break;
            if (hasText && toolSinceText) {
              yield { text: "\n\n", isComplete: false };
            }
            hasText = true;
            toolSinceText = false;
            yield { text: part.text, isComplete: false };
            break;
          case "tool-call": {
            toolSinceText = true;
            const call = part as any;
            yield {
              text: "",
              isComplete: false,
              step: {
                id: call.toolCallId,
                tool: call.toolName,
                input: typeof call.input === "object" && call.input ? call.input : undefined,
                status: call.invalid ? "error" : "running",
                summary: call.invalid ? "invalid input" : undefined,
              },
            };
            break;
          }
          case "tool-result": {
            const res = part as any;
            yield {
              text: "",
              isComplete: false,
              step: {
                id: res.toolCallId,
                tool: res.toolName,
                input: typeof res.input === "object" && res.input ? res.input : undefined,
                status: "done",
                summary: typeof res.output?.summary === "string" ? res.output.summary : undefined,
              },
            };
            if (res.output?.proposal && typeof res.output.proposal === "object") {
              yield { text: "", isComplete: false, proposal: res.output.proposal as WriteProposal };
            }
            break;
          }
          case "tool-error": {
            const err = part as any;
            yield {
              text: "",
              isComplete: false,
              step: {
                id: err.toolCallId,
                tool: err.toolName,
                input: typeof err.input === "object" && err.input ? err.input : undefined,
                status: "error",
                summary: "failed",
              },
            };
            break;
          }
          case "finish-step":
            lastStepInputTokens = part.usage?.inputTokens ?? lastStepInputTokens;
            break;
          case "finish": {
            const promptTokens = lastStepInputTokens ?? part.totalUsage?.inputTokens;
            const completionTokens = part.totalUsage?.outputTokens;
            yield {
              text: "",
              isComplete: true,
              usage: part.totalUsage && {
                promptTokens,
                completionTokens,
                totalTokens:
                  promptTokens !== undefined && completionTokens !== undefined
                    ? promptTokens + completionTokens
                    : part.totalUsage.totalTokens,
                totalInputTokens: part.totalUsage.inputTokens,
              },
            };
            break;
          }
          case "error":
            console.error("Stream error part:", part.error);
            yield {
              text: "",
              isComplete: true,
              error: getReadableNetworkError(config, part.error),
            };
            return;
        }
      }

      // onError was called but no error part was yielded
      if (streamError) {
        yield { text: "", isComplete: true, error: streamError };
      }
    } catch (error: any) {
      console.error("LLM streaming error:", error);
      yield {
        text: "",
        isComplete: true,
        error: `LLM streaming failed: ${getReadableNetworkError(config, error)}`,
      };
    }
  }

  static async getProviderForModel(model: string): Promise<ResolvedProvider | null> {
    // 1. The provider explicitly saved together with the current model
    if (
      multiProviderSettings.currentModel === model &&
      multiProviderSettings.currentModelProvider
    ) {
      const resolved = resolveProvider(findProvider(multiProviderSettings.currentModelProvider));
      if (resolved) return resolved;
    }

    // 2. Default model lists
    for (const provider of AI_PROVIDERS) {
      if (provider.models.includes(model)) {
        const resolved = resolveProvider(provider);
        if (resolved) return resolved;
      }
    }

    // 3. User-defined custom model lists
    const customModels = multiProviderSettings.customModels || {};
    for (const provider of AI_PROVIDERS) {
      if (parseModelList(customModels[provider.id]).includes(model)) {
        const resolved = resolveProvider(provider);
        if (resolved) return resolved;
      }
    }

    // 4. Locally installed Ollama models. Checked before name-based inference so
    //    names like "gpt-oss:20b" are not misidentified as hosted models.
    const ollamaProvider = findProvider("ollama");
    if (ollamaProvider?.supportsDynamicModels) {
      try {
        const dynamicModels = await this.getOllamaModels();
        if (dynamicModels.includes(model)) {
          return { provider: ollamaProvider, apiKey: "" };
        }
      } catch {
        // Ollama not reachable; continue with name-based inference
      }
    }

    // 5. Infer the provider from the model family
    const inferred = resolveProvider(findProvider(inferProviderFromModel(model)));
    if (inferred) return inferred;

    console.warn(`Model "${model}" not found in any configured provider`);
    return null;
  }

  static async getOllamaModels(baseUrl?: string): Promise<string[]> {
    const url = (baseUrl || getOllamaBaseUrl()).replace(/\/+$/, "");

    try {
      const response = await fetch(`${url}/api/tags`, { method: "GET" });

      if (!response.ok) {
        console.warn(`Failed to fetch Ollama models: HTTP ${response.status}`);
        return [];
      }

      const data = await response.json();
      return data.models?.map((model: any) => model.name) || [];
    } catch (error: any) {
      const message = error?.message?.toLowerCase() || "";
      if (message.includes("cors") || message.includes("cross-origin")) {
        console.warn(
          "CORS error detected when fetching Ollama models. Please configure CORS on your Ollama instance."
        );
        throw new Error("CORS_ERROR");
      }

      console.warn(
        `Ollama is not reachable or is blocked by the browser at ${url}. Skipping dynamic Ollama models.`
      );
      return [];
    }
  }

  /**
   * Stream a chat response from Ollama's native /api/chat endpoint.
   */
  static async *handleOllamaStreamRequest(
    config: LLMConfig,
    messages: LLMMessage[],
    signal?: AbortSignal
  ): AsyncGenerator<LLMStreamChunk> {
    const baseUrl = getOllamaBaseUrl();
    const { model, temperature, maxTokens } = config;

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages,
          stream: true,
          options: {
            ...(temperature !== undefined && { temperature }),
            num_predict: maxTokens,
          },
        }),
        signal,
      });
    } catch (error: any) {
      if (error?.name === "AbortError") {
        yield { text: "", isComplete: true };
        return;
      }
      throw new Error(
        `Cannot connect to Ollama service (${baseUrl}). Please ensure:\n1. Ollama is installed and running\n2. Service URL is configured correctly\n3. Model "${model}" is downloaded`
      );
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new Error(
        `Ollama API error: ${response.status} ${errorText || response.statusText}`
      );
    }

    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error("No response body available");
    }

    const decoder = new TextDecoder();
    // NDJSON lines can be split across network chunks; keep the partial tail.
    let buffer = "";

    const parseLine = (line: string): LLMStreamChunk[] => {
      if (!line.trim()) return [];
      let data: any;
      try {
        data = JSON.parse(line);
      } catch {
        return [];
      }
      if (data.error) {
        return [{ text: "", isComplete: true, error: `Ollama error: ${data.error}` }];
      }
      const chunks: LLMStreamChunk[] = [];
      if (data.message?.content) {
        chunks.push({ text: data.message.content, isComplete: false });
      }
      if (data.done) {
        const promptTokens = data.prompt_eval_count ?? 0;
        const completionTokens = data.eval_count ?? 0;
        chunks.push({
          text: "",
          isComplete: true,
          usage: {
            promptTokens,
            completionTokens,
            totalTokens: promptTokens + completionTokens,
          },
        });
      }
      return chunks;
    };

    try {
      while (true) {
        if (signal?.aborted) {
          yield { text: "", isComplete: true };
          return;
        }

        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          for (const chunk of parseLine(line)) {
            yield chunk;
            if (chunk.isComplete) return;
          }
        }
      }

      buffer += decoder.decode();
      for (const chunk of parseLine(buffer)) {
        yield chunk;
        if (chunk.isComplete) return;
      }
      yield { text: "", isComplete: true };
    } catch (error: any) {
      if (error?.name === "AbortError") {
        yield { text: "", isComplete: true };
        return;
      }
      throw error;
    } finally {
      reader.releaseLock();
    }
  }
}
