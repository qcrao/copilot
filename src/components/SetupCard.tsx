// src/components/SetupCard.tsx
// First-run setup shown in place of the empty chat when no model is configured.
import React, { useState } from "react";
import { AI_PROVIDERS } from "../types";
import { saveApiKey, saveCurrentModel, MODELS_CHANGED_EVENT } from "../settings";
import { LLMUtil } from "../utils/llmUtil";

interface SetupCardProps {
  pageTitle?: string;
  onAsk: (question: string) => void;
  onSkip: () => void;
}

/** Providers offered in setup, with the model selected after the key is saved. */
const SETUP_PROVIDERS: Array<{ id: string; label: string; model?: string }> = [
  { id: "anthropic", label: "Anthropic", model: "claude-sonnet-5-5" },
  { id: "openai", label: "OpenAI", model: "gpt-6.2-sol" },
  { id: "gemini", label: "Gemini", model: "gemini-4-neon" },
  { id: "deepseek", label: "DeepSeek", model: "deepseek-flash" },
  { id: "xai", label: "xAI" },
  { id: "groq", label: "Groq" },
  { id: "ollama", label: "Ollama (local)" },
];

function pickModel(providerId: string, preferred?: string): string | undefined {
  const models = AI_PROVIDERS.find((p) => p.id === providerId)?.models || [];
  return preferred && models.includes(preferred) ? preferred : models[0];
}

export const SetupCard: React.FC<SetupCardProps> = ({ pageTitle, onAsk, onSkip }) => {
  const [providerId, setProviderId] = useState("anthropic");
  const [apiKey, setApiKey] = useState("");
  const [status, setStatus] = useState<"idle" | "working" | "ready">("idle");
  const [error, setError] = useState("");

  const provider = AI_PROVIDERS.find((p) => p.id === providerId);
  const providerLabel = SETUP_PROVIDERS.find((p) => p.id === providerId)?.label || providerId;
  const isOllama = providerId === "ollama";

  const finish = (model: string, id: string) => {
    saveCurrentModel(model, id);
    window.dispatchEvent(new Event(MODELS_CHANGED_EVENT));
    setStatus("ready");
  };

  const handleSave = async () => {
    setError("");
    if (isOllama) {
      setStatus("working");
      const models = await LLMUtil.getOllamaModels().catch(() => [] as string[]);
      if (models.length === 0) {
        setStatus("idle");
        setError(
          "Ollama isn't reachable at http://localhost:11434, or has no models. Start it with OLLAMA_ORIGINS=* and pull a model, then try again."
        );
        return;
      }
      finish(models[0], "ollama");
      return;
    }

    const key = apiKey.trim();
    if (!key) {
      setError(`Paste your ${providerLabel} API key first.`);
      return;
    }
    const model = pickModel(providerId, SETUP_PROVIDERS.find((p) => p.id === providerId)?.model);
    if (!model) {
      setError("This provider has no default model. Add one under Custom Models in Settings.");
      return;
    }
    saveApiKey(providerId, key);
    finish(model, providerId);
  };

  const suggestions = pageTitle
    ? [`Summarize the key points of [[${pageTitle}]]`, `Which of my other notes relate to [[${pageTitle}]]?`]
    : ["What did I write about in my notes this week?", "Summarize what's on this page"];

  const ready = status === "ready";

  return (
    <div className="rr-copilot-setup">
      <div>
        <h3 className="rr-copilot-setup-title">Connect a model to start</h3>
        <p className="rr-copilot-setup-lede">
          Copilot reads the page you're on and answers with links back to your blocks.
        </p>
      </div>

      <ol className="rr-copilot-setup-steps">
        <li className={ready ? "is-done" : ""}>
          <div className="rr-copilot-setup-label">Choose a provider</div>
          <div className="rr-copilot-setup-body rr-copilot-setup-providers">
            {SETUP_PROVIDERS.map((p) => (
              <button
                key={p.id}
                type="button"
                className="rr-copilot-setup-provider"
                aria-pressed={providerId === p.id}
                disabled={ready}
                onClick={() => {
                  setProviderId(p.id);
                  setError("");
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
        </li>

        <li className={ready ? "is-done" : ""}>
          <div className="rr-copilot-setup-label">
            {isOllama ? "Connect to Ollama" : "Paste your API key"}
          </div>
          <div className="rr-copilot-setup-body">
            {!isOllama && (
              <input
                className="rr-copilot-setup-key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={`${providerLabel} API key`}
                aria-label={`${providerLabel} API key`}
                value={apiKey}
                disabled={ready}
                onChange={(e) => setApiKey(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSave();
                }}
              />
            )}
            <div className="rr-copilot-setup-hint-text">
              {isOllama ? (
                "Runs on this computer. Start Ollama with OLLAMA_ORIGINS=* so Roam can reach it."
              ) : (
                <>
                  Saved in this graph's extension settings. Requests go straight from your browser to{" "}
                  {providerLabel}.
                  {provider?.apiKeyUrl && (
                    <>
                      {" "}
                      <a href={provider.apiKeyUrl} target="_blank" rel="noopener noreferrer">
                        Get a key
                      </a>
                    </>
                  )}
                </>
              )}
            </div>
            {error && (
              <div className="rr-copilot-setup-error" role="alert">
                {error}
              </div>
            )}
            {!ready && (
              <button
                type="button"
                className="rr-copilot-setup-save"
                onClick={handleSave}
                disabled={status === "working"}
              >
                {isOllama ? (status === "working" ? "Connecting…" : "Connect") : "Save key"}
              </button>
            )}
            {ready && (
              <div className="rr-copilot-setup-saved">
                {isOllama ? "Connected to Ollama." : "Key saved."} You can switch models any time in the selector below.
              </div>
            )}
          </div>
        </li>

        <li className={ready ? "" : "is-pending"}>
          <div className="rr-copilot-setup-label">Ask about your notes</div>
          <div className="rr-copilot-setup-body rr-copilot-setup-suggestions">
            {suggestions.map((q) => (
              <button key={q} type="button" disabled={!ready} onClick={() => onAsk(q)}>
                {q}
              </button>
            ))}
            {ready && (
              <button type="button" className="rr-copilot-setup-skip" onClick={onSkip}>
                Browse prompt templates instead
              </button>
            )}
          </div>
        </li>
      </ol>
    </div>
  );
};
