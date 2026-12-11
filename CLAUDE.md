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

- **Entry point**: `src/index.tsx` – extension lifecycle (onload/onunload), sidebar container rendering. Docked, floating and minimized all render the same tree (`CopilotSidebar` > `CopilotWidget`, only classes change) so switching never remounts the widget or drops the conversation; keep it that way
- **Layout**: `src/utils/layout.ts` – sidebar or floating window (`copilot-layout` setting; Roam stores the select's label, so both forms are parsed), switched from the header button, the settings panel or the command palette. Floating position/size live in localStorage per device and are clamped to the viewport; the window sits at z-index 19, under Blueprint portals (20)
- **Settings**: `src/settings.ts` – provider API keys, custom model lists, `saveCurrentModel()` for persisting the selected model
- **Providers & models**: `src/types.ts` (`AI_PROVIDERS`, `inferProviderFromModel`) and `src/utils/tokenLimits.ts` (context window / output limits resolved by model family)
- **LLM calls**: `src/utils/llmUtil.ts` – Vercel AI SDK (`ai` v7) streaming; Ollama uses its native `/api/chat` endpoint
- **Prompting**: `src/services/aiService.ts` – system prompt, history trimming, context message. History keeps the last 10 messages that fit; older turns go in as a short digest (`digestEarlierTurns`, no extra model call)
- **Graph tools**: `src/services/graphTools.ts` – read-only AI SDK tools (search_graph, read_page, get_backlinks, read_daily_notes, read_block). Model input goes to Datalog only as `:in` arguments; results are capped and carry `((uid))` for citations. Enabled for providers in `TOOL_CAPABLE_PROVIDERS` (`aiService.ts`) when the "Search Your Graph" setting is on; tool calls stream to the UI as `AgentStep`s (`AgentTrace.tsx`). Copilot's own conversation pages (`Roam Copilot Data/...`) are excluded from results
- **Write proposals**: `src/services/writeTools.ts` – `propose_add_blocks` / `propose_update_block` never write; they return a `WriteProposal` rendered by `ProposalCard.tsx`. Only the user's Apply calls `applyProposal` (records every written uid); `undoProposal` reverts exactly that and refuses if the user has since edited those blocks or nested their own under them. Proposal outcomes are appended to history so the model knows what happened
- **Block actions**: `src/services/blockActions.ts` – Rewrite / Summarize / Continue / Break into sub-blocks in Roam's block context menu and the command palette (`commands.ts`). They queue a request (`requestCopilotRun`) that `CopilotWidget` sends with a short display label (no template, the input draft is left alone); results come back as proposal cards. When the current model has no graph tools (`graphToolsEnabledFor`), the prompt asks for plain text instead. The block text is wrapped in `<block>` tags, which `getLanguageInstruction` in `aiService.ts` reads to detect the reply language; keep the two in sync. "Run skill…" (block menu and palette) calls `requestSkillPicker`: the widget keeps the block as a visible, removable skill target (cleared after a skill run, a plain message or a new chat) and opens the `/` menu; `buildSkillRequest` adds it as `<target-block>` and as `{selection}`. With several blocks selected, Roam's multi-select menu (`msContextMenu`, shown under "Plugins") passes them all (`multiBlockTarget`)
- **Skills**: `src/services/skills.ts` – a skill is a page titled `Copilot/Skills/<name>`; its instruction is sent as the user's request inside `<skill>` tags, with `{page}`, `{today}`, `{date}`, `{selection}` filled in. Single braces on purpose: Roam renders `{{date}}`/`{{page}}` as components. Built-in skills live in `src/data/builtinSkills.ts` and run through the same `buildSkillRequest`, wrapped in `<builtin-skill>` tags instead. `getLanguageInstruction` reads both tags: a skill written in a non-Latin script sets the reply language, then the `<target-block>` text, otherwise the notes' own blocks (built-ins, English or customized built-in skills); "Customize" (`customizeBuiltinSkill`) copies one to a page, and a page with the same name hides the built-in (`listBuiltinSkills`). Listed in `SkillsSection.tsx` (home screen, `HomePanel.tsx`) and in the `/` menu (`ChatInput`, ids prefixed `skill:` + skill uid). New and migrated skills are one ```` ```markdown ```` code block: a `Description: ...` first line (the menu label), then the instruction, copied verbatim when read so a whole skill can be copied between graphs; `<!-- -->` comments (the variables hint) are stripped before sending. Roam stores it as ```` ```lang\n...``` ```` with no newline before the closing fence. Older pages (a `Description::` block plus plain outline blocks) still work; the palette command "Convert skill pages to one code block" (`convertSkillPagesToCodeBlock`) rewrites them, keeping the outline as indented `- ` lines. Prompt templates were removed in favour of skills. Old custom templates on the "Roam Copilot Templates" page are only read by `legacyTemplates.ts` (it never creates that page) and moved with `moveCustomTemplatesToSkills` (`[DATE]` becomes `{date}`); moved templates are only marked hidden, never deleted. Skills and block actions show a short label in the chat but keep the full request in `ChatMessage.promptContent`, which is what history sends on follow-ups
- **Memory**: `src/services/memory.ts` – facts live on `Copilot/Memory` (one per top-level block), read into the system prompt (capped) when the Memory setting is on. The model can only call `propose_memory`, which reuses `proposeAddBlocks` so the fact arrives as a normal proposal card; the built-in "Remember" skill asks it to do that for the current chat. `MemorySection.tsx` (home screen) lists facts and lets the user add or forget one directly. `copilotPages.ts` reads these pages; graph search/backlinks skip `Copilot/Memory` and `Copilot/Skills/` (`isCopilotStoragePage`)
- **Theme**: `src/utils/theme.ts` detects Roam's dark look from the painted background and sets `body.rr-copilot-theme-dark`. Colours are written as `var(--rc-token, light value)`; the tokens are defined only for dark mode at the end of `styles.css`, so light mode keeps the literal values. Use the same pattern for new colours. Don't put `bp3-dark` on the sidebar: Roam's `.bp3-dark button` rule overrides every button colour; Blueprint controls and portals (popovers, dialogs) get dark styles in `styles.css` instead
- **Context**: `src/services/roamService.ts`, `contextManager.ts`, `contextComposer.ts` – Datalog queries and DOM inspection to build page context
- **UI**: `src/components/` – `CopilotWidget` (main chat), `SetupCard` (first-run provider/key setup), `AgentTrace` (tool-call outline), `ProposalCard` (review/apply/undo graph writes), `ChatInput` (TipTap editor with @ page search, / skills, block drag & drop; its keydown listener is memoized, so it reaches send/prompt handlers through refs, otherwise Enter sends with a stale history), `MessageList`, `ConversationList` (full-text search over message content via `ConversationService.loadSearchIndex`; batch delete with `deleteConversations`, where only selected rows still visible under the search count. Conversations are never deleted automatically), `ModelSelector` (Blueprint `Popover` + `Menu`; UI is built from Blueprint core components only, which Roam ships as v3, so use v3 props such as `minimal`, `small`, `rightIcon` even though the local v5 types mark them deprecated). Portaled Blueprint content needs `popoverClassName="rr-copilot-popover"` to get the dark styles

### Providers

OpenAI (Responses API), Anthropic, Google Gemini, DeepSeek via their AI SDK providers; Groq, xAI, Ollama and custom OpenAI-compatible endpoints via `createOpenAI(...).chat()` (Chat Completions). All requests run directly from the browser, so providers must allow CORS (Anthropic needs the `anthropic-dangerous-direct-browser-access` header).

The AI SDK providers know which models reject sampling parameters (e.g. `temperature` on reasoning models and recent Claude models) and drop them automatically. Keep the SDK current rather than hand-coding per-model parameter rules.

### Usage and cost

Each reply shows its tokens (input summed over every tool step) and, when the model has a rule in `src/utils/pricing.ts`, an estimated cost at list price. Only add prices confirmed on the provider's official pricing page.

### Updating model lists

1. Edit the provider's `models` array in `src/types.ts` (remove retired models).
2. Make sure a rule in `MODEL_LIMIT_RULES` (`src/utils/tokenLimits.ts`) covers the new model family; only add values confirmed in official docs.
3. Saved settings that point at a removed model fall back to another model of the same provider in `loadInitialSettings`.

## Code Style Guidelines

- All code text (comments, logs, error messages, string literals) must be in English; no Chinese characters in code.
- Follow existing patterns; 2-space indentation, double quotes, semicolons.
- Run `sh build.sh` after changes. There is no automated test suite; verify flows manually in Roam (sidebar load, provider switching, streaming replies, skills).
