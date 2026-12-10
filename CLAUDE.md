# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

"Roam Copilot" is a Roam Research extension that adds an AI chat sidebar on the right side of the Roam workspace. It uses the visible page, sidebar notes and referenced blocks as context, and streams answers from the user's chosen model provider.

## Build Commands

Every time you make a change to the code, build the extension:

```bash
sh build.sh          # npm install + roamjs-scripts build --depot (what Roam Depot runs)
npm run typecheck    # tsc --noEmit
npm run dev          # roamjs-scripts dev build with watch
```

`roamjs-scripts` owns the webpack config. It outputs `extension.js` (CSS is inlined via style-loader) and externalizes React, ReactDOM and Blueprint, which Roam provides at runtime. Do not upgrade those packages across major versions; they must match what Roam ships.

## Architecture

- **Entry point**: `src/index.tsx` – extension lifecycle (onload/onunload), sidebar container rendering
- **Settings**: `src/settings.ts` – provider API keys, custom model lists, `saveCurrentModel()` for persisting the selected model
- **Providers & models**: `src/types.ts` (`AI_PROVIDERS`, `inferProviderFromModel`) and `src/utils/tokenLimits.ts` (context window / output limits resolved by model family)
- **LLM calls**: `src/utils/llmUtil.ts` – Vercel AI SDK (`ai` v7) streaming; Ollama uses its native `/api/chat` endpoint
- **Prompting**: `src/services/aiService.ts` – system prompt, history trimming, context message
- **Graph tools**: `src/services/graphTools.ts` – read-only AI SDK tools (search_graph, read_page, get_backlinks, read_daily_notes, read_block). Model input goes to Datalog only as `:in` arguments; results are capped and carry `((uid))` for citations. Enabled for providers in `TOOL_CAPABLE_PROVIDERS` (`aiService.ts`) when the "Search Your Graph" setting is on; tool calls stream to the UI as `AgentStep`s (`AgentTrace.tsx`). Copilot's own conversation pages (`Roam Copilot Data/...`) are excluded from results
- **Write proposals**: `src/services/writeTools.ts` – `propose_add_blocks` / `propose_update_block` never write; they return a `WriteProposal` rendered by `ProposalCard.tsx`. Only the user's Apply calls `applyProposal` (records every written uid); `undoProposal` reverts exactly that and refuses if the user has since edited those blocks or nested their own under them. Proposal outcomes are appended to history so the model knows what happened
- **Context**: `src/services/roamService.ts`, `contextManager.ts`, `contextComposer.ts` – Datalog queries and DOM inspection to build page context
- **UI**: `src/components/` – `CopilotWidget` (main chat), `SetupCard` (first-run provider/key setup), `AgentTrace` (tool-call outline), `ProposalCard` (review/apply/undo graph writes), `ChatInput` (TipTap editor with @ page search, / templates, block drag & drop), `MessageList`, `ModelSelector`

### Providers

OpenAI (Responses API), Anthropic, Google Gemini, DeepSeek via their AI SDK providers; Groq, xAI, Ollama and custom OpenAI-compatible endpoints via `createOpenAI(...).chat()` (Chat Completions). All requests run directly from the browser, so providers must allow CORS (Anthropic needs the `anthropic-dangerous-direct-browser-access` header).

The AI SDK providers know which models reject sampling parameters (e.g. `temperature` on reasoning models and recent Claude models) and drop them automatically. Keep the SDK current rather than hand-coding per-model parameter rules.

### Updating model lists

1. Edit the provider's `models` array in `src/types.ts` (remove retired models).
2. Make sure a rule in `MODEL_LIMIT_RULES` (`src/utils/tokenLimits.ts`) covers the new model family; only add values confirmed in official docs.
3. Saved settings that point at a removed model fall back to another model of the same provider in `loadInitialSettings`.

## Code Style Guidelines

- All code text (comments, logs, error messages, string literals) must be in English; no Chinese characters in code.
- Follow existing patterns; 2-space indentation, double quotes, semicolons.
- Run `sh build.sh` after changes. There is no automated test suite; verify flows manually in Roam (sidebar load, provider switching, streaming replies, templates).
