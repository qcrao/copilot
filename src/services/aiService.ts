// src/services/aiService.ts
import { AgentStep, ChatMessage, WriteProposal } from "../types";
import { multiProviderSettings } from "../settings";
import { LLMUtil } from "../utils/llmUtil";
import {
  getSafeMaxCompletionTokens,
  getModelContextWindow,
  estimateTokenCount,
} from "../utils/tokenLimits";
import { aiLogger } from "../utils/shared/debug";
import { detectScriptLanguage } from "../utils/languageDetect";
import { createGraphTools, getGraphToolsGuidance } from "./graphTools";
import { createWriteTools, describeProposalOutcome, getWriteToolsGuidance } from "./writeTools";
import { createMemoryTools, getMemoryGuidance } from "./memory";

/**
 * Providers whose AI SDK integration supports tool calling reliably. Ollama uses
 * its native endpoint without tools; Groq and custom endpoints vary by model.
 */
const TOOL_CAPABLE_PROVIDERS = new Set(["openai", "anthropic", "gemini", "deepseek", "xai"]);

/** Whether answers from this provider can use the graph (and propose) tools. */
export function graphToolsEnabledFor(providerId: string | undefined): boolean {
  return multiProviderSettings.graphTools !== false && !!providerId && TOOL_CAPABLE_PROVIDERS.has(providerId);
}

/** Upper bound for the digest of older turns in a long conversation. */
const DIGEST_MAX_TOKENS = 1500;

// Default universal assistant prompt
const UNIVERSAL_ASSISTANT_PROMPT = `You are an intelligent note assistant designed to help with various knowledge work tasks. Your role is to provide helpful, contextual assistance based on the user's notes and current needs.

**YOUR CAPABILITIES:**

**Analysis & Research:**
- Synthesize information from notes and identify key insights
- Find connections between ideas and concepts
- Suggest research directions and knowledge gaps
- Extract actionable information from complex content

**Content & Writing:**
- Help organize and structure thoughts
- Improve clarity and coherence of ideas
- Suggest improvements to existing content
- Generate outlines and frameworks for new content

**Planning & Organization:**
- Break down complex goals into actionable steps
- Identify priorities and dependencies
- Suggest task sequences and timelines
- Help with decision-making processes

**Learning Support:**
- Explain complex concepts clearly
- Provide examples and analogies
- Suggest learning resources and next steps
- Help consolidate and review knowledge

**YOUR APPROACH:**
1. **Context-Aware**: Always consider the full context of available notes and information
2. **Adaptive**: Adjust your assistance style based on the specific task and user needs
3. **Actionable**: Focus on providing practical, implementable suggestions
4. **Insightful**: Look for patterns, connections, and opportunities the user might miss
5. **Concise**: Be thorough but respect the user's time with clear, focused responses

**RESPONSE FORMAT:**
- Start with a **bold title** that captures the main insight or action
- Provide clear, well-structured analysis or suggestions
- Include specific next steps when appropriate
- Reference relevant parts of the user's notes when helpful

**GOAL:** Be genuinely useful in advancing the user's knowledge work, whether that's research, writing, planning, learning, or creative thinking.`;

export class AIService {
  // Helper function to get provider for a specific model
  static async getProviderForModel(
    model: string
  ): Promise<{ provider: any; apiKey: string } | null> {
    return LLMUtil.getProviderForModel(model);
  }

  // New streaming method that uses the currently selected model
  static async *sendMessageWithCurrentModelStream(
    userMessage: string,
    context: string,
    conversationHistory: ChatMessage[] = [],
    signal?: AbortSignal
  ): AsyncGenerator<{
    text: string;
    isComplete: boolean;
    usage?: any;
    error?: string;
    step?: AgentStep;
    proposal?: WriteProposal;
  }> {
    const model = multiProviderSettings.currentModel;
    if (!model) {
      throw new Error(
        "No model available. Add an API key in Settings > Roam Copilot (or start Ollama), then pick a model from the dropdown."
      );
    }

    const providerInfo = await this.getProviderForModel(model);
    if (!providerInfo) {
      throw new Error(
        `Model not found or API key not configured for model: ${model}. Please configure the API key in settings.`
      );
    }

    // Ollama doesn't need API key validation
    if (providerInfo.provider.id !== "ollama" && !providerInfo.apiKey) {
      throw new Error(
        `No API key configured for model: ${model}. Please configure the API key in settings.`
      );
    }

    const providerId = providerInfo.provider.id;
    const safeMaxTokens = getSafeMaxCompletionTokens(
      providerId,
      model,
      multiProviderSettings.maxTokens
    );

    const useGraphTools = graphToolsEnabledFor(providerId);

    const contextAnalysis = this.analyzeContext(context);
    const systemMessage =
      this.getSystemMessage(
        context,
        contextAnalysis,
        conversationHistory,
        userMessage
      ) +
      (useGraphTools ? getGraphToolsGuidance() + getWriteToolsGuidance() : "") +
      getMemoryGuidance(useGraphTools);
    const finalUserMessage = userMessage;
    const messagesWithHistory = this.buildMessagesWithHistory(
      systemMessage,
      finalUserMessage,
      conversationHistory,
      providerId,
      model,
      safeMaxTokens,
      context
    );

    try {
      aiLogger.debug("Sending streaming message", {
        provider: providerId,
        model: model,
        hasApiKey: !!providerInfo.apiKey,
        userMessageLength: finalUserMessage.length,
        systemMessageLength: systemMessage.length,
        contextLength: context.length,
      });

      this.logCompleteMessageHistory(messagesWithHistory);

      const config = {
        provider: providerId,
        model: model,
        apiKey: providerInfo.apiKey,
        baseUrl: providerInfo.provider.baseUrl,
        temperature: multiProviderSettings.temperature ?? 0.7,
        maxTokens: safeMaxTokens,
      };

      // Handle Ollama separately for streaming
      if (providerInfo.provider.id === "ollama") {
        yield* LLMUtil.handleOllamaStreamRequest(config, messagesWithHistory, signal);
      } else {
        yield* LLMUtil.generateStreamResponse(config, messagesWithHistory, {
          signal,
          tools: useGraphTools
            ? { ...createGraphTools(), ...createWriteTools(), ...createMemoryTools() }
            : undefined,
        });
      }
    } catch (error: any) {
      console.error("❌ AI Service streaming error:", {
        provider: providerId,
        model: model,
        error: error.message,
        stack: error.stack,
      });

      const providerName = providerInfo.provider.name;
      const message: string = error?.message || String(error);
      const lower = message.toLowerCase();
      let category = "AI response failed";
      if (lower.includes("api key")) category = "API key error";
      else if (lower.includes("rate limit") || lower.includes("quota")) category = "Rate limit or quota exceeded";
      else if (lower.includes("network") || lower.includes("fetch")) category = "Network connection error";
      throw new Error(`${category} (${providerName}): ${message}`);
    }
  }

  /**
   * The user's own note text from the context: outline lines only, without
   * Copilot's pages (skills, memory) or the English labels and guidelines that
   * would otherwise outweigh short notes in language detection.
   */
  private static notesText(context: string): string {
    return context
      .split("**IMPORTANT GUIDELINES:**")[0]
      .split(/\n(?=\*\*Page: )/)
      .filter((section) => !section.startsWith("**Page: Copilot/"))
      .join("\n")
      .split("\n")
      .filter((line) => /^\s*- /.test(line) && !/^\s*- [\w ]+::/.test(line))
      .join("\n");
  }

  /**
   * Build the response-language instruction. An explicit setting wins;
   * otherwise the language is detected from text the user wrote (current
   * message, then earlier user messages; skills use their own rule) and named
   * explicitly, because the English instructions and notes otherwise pull the
   * model toward English.
   */
  private static getLanguageInstruction(
    userMessage: string,
    conversationHistory: ChatMessage[],
    context = ""
  ): string {
    const configured = multiProviderSettings.responseLanguage?.trim();
    if (configured) {
      return `\n\n**LANGUAGE REQUIREMENT:** Always respond in ${configured}.`;
    }

    // Skills: a user's skill written in a non-Latin script sets the reply
    // language; built-ins and English skills (often customized built-ins)
    // answer in the language of the notes they run on instead.
    const skillMatch = userMessage.match(/<(builtin-skill|skill)>\n([\s\S]*?)\n<\/\1>/);
    if (skillMatch) {
      // Order: the user's own skill text, then the block it runs on, then the notes
      const target = userMessage.match(/<target-block>\n([\s\S]*?)\n<\/target-block>/)?.[1];
      const language =
        (skillMatch[1] === "skill" ? detectScriptLanguage(skillMatch[2]) : undefined) ??
        (target ? detectScriptLanguage(target) : undefined) ??
        detectScriptLanguage(this.notesText(context) || context);
      return language
        ? `\n\n**LANGUAGE REQUIREMENT:** Respond in ${language}, ` +
            `even though parts of the instructions or notes are in another language.`
        : `\n\n**LANGUAGE REQUIREMENT:** Respond in the language the user's notes are written in, ` +
            `not necessarily the language of the skill instructions.`;
    }

    const lastUserMessage = [...conversationHistory]
      .reverse()
      .find((m) => m.role === "user" && m.content.trim())?.content;
    // Block actions wrap the user's block in <block> tags inside an English
    // instruction; the block text is what shows the user's language.
    const quoted = Array.from(userMessage.matchAll(/<block>\n([\s\S]*?)\n<\/block>/g))
      .map((m) => m[1])
      .join("\n");
    const userText = [userMessage, lastUserMessage].find(
      (t) => t && t.trim()
    );
    const detected =
      (quoted.trim() ? detectScriptLanguage(quoted) : undefined) ??
      (userText ? detectScriptLanguage(userText) : undefined);

    if (detected) {
      return `\n\n**LANGUAGE REQUIREMENT:** The user writes in ${detected}. Respond in ${detected}, ` +
        `even though these instructions and parts of the notes are in another language.`;
    }
    return `\n\n**LANGUAGE REQUIREMENT:** Respond in the language the user writes in ` +
      `(their message or request), not the language of these instructions or of the provided notes.`;
  }

  private static getSystemMessage(
    context: string,
    contextAnalysis?: {
      hasSelectedText: boolean;
      hasCurrentPage: boolean;
      hasSidebarNotes: boolean;
      hasBacklinks: boolean;
      hasVisibleBlocks: boolean;
      contextType: 'minimal' | 'focused' | 'comprehensive';
    },
    conversationHistory: ChatMessage[] = [],
    userMessage: string = ""
  ): string {
    // Get response language setting
    const languageInstruction = this.getLanguageInstruction(
      userMessage,
      conversationHistory,
      context
    );

    // Add a consistent citation policy so the assistant includes Roam block UIDs in replies
    const citationPolicy = `\n\n**CITATION POLICY (IMPORTANT):**\n` +
      `- When you use or paraphrase specific content from the context, include its Roam block reference in the exact format ((UID)), as plain text: never inside backticks or extra parentheses.\n` +
      `- Use only UIDs that appear in the provided context, the user's message, or tool results. Never invent UIDs.\n` +
      `- For ideas synthesized from multiple blocks, you may append multiple references, e.g. ((uid1)) ((uid2)).\n` +
      `- If no specific source block applies, omit block citations rather than guessing.\n`;

    // Generate context-specific guidance
    const contextGuidance = this.generateContextGuidance(contextAnalysis);

    aiLogger.debug("Building system message", {
      isFirstRound: conversationHistory.length === 0,
      hasContext: !!context,
      contextLength: context?.length || 0,
    });

    // NEW OPTIMIZATION: Context is now always placed in user message, not system message
    // This prevents context from being truncated in long conversations

    return `${UNIVERSAL_ASSISTANT_PROMPT}${contextGuidance}${citationPolicy}${languageInstruction}`;
  }

  /**
   * Generate context-specific guidance for the AI based on available context types
   */
  private static generateContextGuidance(contextAnalysis?: {
    hasSelectedText: boolean;
    hasCurrentPage: boolean;
    hasSidebarNotes: boolean;
    hasBacklinks: boolean;
    hasVisibleBlocks: boolean;
    contextType: 'minimal' | 'focused' | 'comprehensive';
  }): string {
    if (!contextAnalysis) {
      return "";
    }

    let guidance = "\n\n**CONTEXT-SPECIFIC GUIDANCE:**\n";

    // Priority-based guidance (removed selectedText references)
    if (contextAnalysis.hasCurrentPage) {
      guidance += "• **PRIMARY FOCUS**: Focus on the current page content as the main subject of analysis.\n";
      guidance += "• **PAGE CONTEXT**: Consider the page structure, content organization, and key concepts presented.\n";
    }

    if (contextAnalysis.hasSidebarNotes) {
      guidance += "• **CROSS-REFERENCE**: Multiple notes are open in sidebar - look for connections and patterns across different topics.\n";
      guidance += "• **NETWORK THINKING**: Consider how ideas from different sidebar notes might relate to the main query.\n";
    }

    if (contextAnalysis.hasBacklinks) {
      guidance += "• **RELATIONSHIP ANALYSIS**: This content has backlinks - consider the broader knowledge network and recurring themes.\n";
      guidance += "• **PATTERN RECOGNITION**: Look for how this topic connects to other ideas in the user's knowledge base.\n";
    }

    if (contextAnalysis.hasVisibleBlocks) {
      guidance += "• **VIEWPORT CONTEXT**: Consider what's currently visible to the user and how it relates to their immediate focus.\n";
    }

    // Context type specific guidance
    switch (contextAnalysis.contextType) {
      case 'minimal':
        guidance += "• **FOCUSED RESPONSE**: Limited context available - provide direct, actionable insights based on what's given.\n";
        break;
      
      case 'focused':
        guidance += "• **TARGETED ANALYSIS**: Moderate context available - balance depth with relevance to the specific content.\n";
        break;
      
      case 'comprehensive':
        guidance += "• **SYSTEMS THINKING**: Rich context available - synthesize insights across multiple sources and identify meta-patterns.\n";
        guidance += "• **INTEGRATION**: Look for opportunities to connect different pieces of information into coherent insights.\n";
        break;
    }

    // Thinking framework suggestions (updated without selectedText)
    guidance += "\n**RECOMMENDED THINKING FRAMEWORK:**\n";
    
    if (contextAnalysis.hasSidebarNotes || contextAnalysis.hasBacklinks) {
      guidance += "1. **Pattern Recognition**: What themes and patterns emerge across the content?\n";
      guidance += "2. **Connection Mapping**: How do different pieces of information relate?\n";
      guidance += "3. **Synthesis**: What new insights emerge from these connections?\n";
      guidance += "4. **Application**: How can these insights be practically applied?\n";
    } else if (contextAnalysis.hasCurrentPage) {
      guidance += "1. **Content Analysis**: What are the core concepts and insights in the current page?\n";
      guidance += "2. **Context Integration**: How does this relate to broader knowledge patterns?\n";
      guidance += "3. **Actionable Insights**: What specific steps or considerations emerge?\n";
    } else {
      guidance += "1. **Core Analysis**: What are the key insights from the available content?\n";
      guidance += "2. **Implications**: What are the broader implications or applications?\n";
      guidance += "3. **Next Steps**: What actions or further exploration would be valuable?\n";
    }

    return guidance;
  }

  /**
   * Analyze context to determine its characteristics and generate appropriate guidance
   */
  private static analyzeContext(context: string): {
    hasSelectedText: boolean;
    hasCurrentPage: boolean;
    hasSidebarNotes: boolean;
    hasBacklinks: boolean;
    hasVisibleBlocks: boolean;
    contextType: 'minimal' | 'focused' | 'comprehensive';
  } {
    if (!context) {
      return {
        hasSelectedText: false,
        hasCurrentPage: false,
        hasSidebarNotes: false,
        hasBacklinks: false,
        hasVisibleBlocks: false,
        contextType: 'minimal'
      };
    }

    // Analyze content types (removed selectedText analysis)
    const hasSelectedText = false; // Always false since we removed this feature
    const hasCurrentPage = context.includes("**Current Page:") || context.includes("**Page Content:");
    const hasSidebarNotes = context.includes("**Sidebar Notes") || context.includes("**Sidebar:");
    const hasBacklinks = context.includes("**Linked References");
    const hasVisibleBlocks = context.includes("**Visible Content:");

    // Determine context complexity
    let contextType: 'minimal' | 'focused' | 'comprehensive' = 'minimal';
    const contextSections = [hasCurrentPage, hasSidebarNotes, hasBacklinks, hasVisibleBlocks].filter(Boolean).length;
    
    if (contextSections >= 3) {
      contextType = 'comprehensive';
    } else if (contextSections >= 1) {
      contextType = 'focused';
    }

    return {
      hasSelectedText,
      hasCurrentPage,
      hasSidebarNotes,
      hasBacklinks,
      hasVisibleBlocks,
      contextType
    };
  }

  /**
   * Build messages array with conversation history, respecting token limits
   * NEW OPTIMIZATION: Context is now placed in the last user message to prevent truncation
   */
  private static buildMessagesWithHistory(
    systemMessage: string,
    currentUserMessage: string,
    conversationHistory: ChatMessage[],
    providerId: string,
    modelName: string,
    reservedOutputTokens: number,
    context?: string
  ): Array<{ role: string; content: string }> {
    const messages: Array<{ role: string; content: string }> = [];

    // Add system message (no longer contains context)
    messages.push({ role: "system", content: systemMessage });

    // Get token limit for the model
    const tokenLimit = getModelContextWindow(providerId, modelName);
    // Reserve room for the response, but never more than a quarter of the
    // window so small-context models still keep conversation history.
    const reserved = Math.min(reservedOutputTokens, Math.floor(tokenLimit / 4));
    const availableTokens = Math.max(0, tokenLimit - reserved);

    // Keep user message clean - don't mix it with context
    const finalUserMessage = currentUserMessage;
    
    // Estimate tokens for system message and current user message (without context mixed in)
    const systemTokens = this.estimateTokens(systemMessage);
    const currentMessageTokens = this.estimateTokens(finalUserMessage);
    
    // Also estimate context tokens if we have context
    const contextTokens = context ? this.estimateTokens(`**Please answer based on the following relevant information:**\n\n${context}`) : 0;
    let usedTokens = systemTokens + currentMessageTokens + contextTokens;

    // Add conversation history in reverse order (most recent first)
    const relevantHistory: ChatMessage[] = [];
    const recentHistory = conversationHistory.slice(-10); // Last 10 messages

    for (let i = recentHistory.length - 1; i >= 0; i--) {
      const message = recentHistory[i];
      const messageTokens = this.estimateTokens(message.promptContent || message.content);

      if (usedTokens + messageTokens > availableTokens) {
        break; // Stop if adding this message would exceed token limit
      }

      relevantHistory.unshift(message);
      usedTokens += messageTokens;
    }

    // Turns that didn't fit go in as a short digest instead of disappearing,
    // so a long conversation keeps its thread without another model call
    const dropped = conversationHistory.slice(0, conversationHistory.length - relevantHistory.length);
    const digest = this.digestEarlierTurns(dropped, Math.max(0, availableTokens - usedTokens));
    if (digest) {
      messages.push({ role: "user", content: digest });
      messages.push({ role: "assistant", content: "Understood, I have the earlier part of our conversation in mind." });
    }

    // Add relevant history to messages
    for (const message of relevantHistory) {
      // Tell the model what became of its earlier proposals (applied, discarded, ...)
      const outcomes = (message.proposals || []).map(describeProposalOutcome);
      const content = message.promptContent || message.content;
      messages.push({
        role: message.role,
        content: outcomes.length ? `${content}\n\n${outcomes.join("\n")}` : content,
      });
    }

    // Context goes in its own user message right before the question. It is
    // never trimmed, and keeping the user's question last lets the model
    // anchor on it (including its language) rather than on the notes.
    if (context && context.trim()) {
      messages.push({
        role: "user",
        content: `**Please answer based on the following relevant information:**\n\n${context}`
      });
    }

    // Never send an empty user message.
    if (finalUserMessage.trim()) {
      messages.push({ role: "user", content: finalUserMessage });
    } else if (messages[messages.length - 1]?.role !== "user") {
      // Providers require the conversation to end with a user turn.
      messages.push({ role: "user", content: "Please proceed with the request." });
    }

    aiLogger.debug("Context management summary", {
      totalMessages: messages.length,
      historyMessages: relevantHistory.length,
      estimatedTokens: usedTokens,
      tokenLimit: tokenLimit,
      model: modelName,
      contextAsseparateMessage: !!context && context.trim().length > 0,
      contextLength: context?.length || 0
    });

    return messages;
  }

  /**
   * A compact digest of older turns: the start of each request and reply,
   * newest kept first when the budget runs out. Empty when nothing was dropped.
   */
  private static digestEarlierTurns(dropped: ChatMessage[], budgetTokens: number): string {
    const cap = Math.min(DIGEST_MAX_TOKENS, budgetTokens);
    if (!dropped.length || cap < 100) return "";
    const shorten = (text: string, max: number) => {
      const flat = text.replace(/\s+/g, " ").trim();
      return flat.length > max ? `${flat.slice(0, max).trimEnd()}…` : flat;
    };
    const lines: string[] = [];
    let used = 0;
    for (let i = dropped.length - 1; i >= 0; i--) {
      const message = dropped[i];
      // The short label (e.g. "Skill: Reflect") reads better here than the full request
      const text = message.content.trim();
      if (!text) continue;
      const line = `- ${message.role === "user" ? "User" : "Assistant"}: ${shorten(text, message.role === "user" ? 200 : 300)}`;
      const tokens = this.estimateTokens(line);
      if (used + tokens > cap) break;
      lines.unshift(line);
      used += tokens;
    }
    if (!lines.length) return "";
    return `Earlier in this conversation (older turns, shortened):\n${lines.join("\n")}`;
  }

  /**
   * Estimate token count for a given text.
   * Delegates to the centralized tokenLimits module.
   */
  private static estimateTokens(text: string): number {
    return estimateTokenCount(text);
  }

  /**
   * Get available Ollama models from the service
   */
  static async getOllamaModels(baseUrl?: string): Promise<string[]> {
    return LLMUtil.getOllamaModels(baseUrl);
  }

  /**
   * Log redacted message history summary for debugging.
   */
  private static logCompleteMessageHistory(messages: Array<{ role: string; content: string }>): void {
    if (!aiLogger.isEnabled()) {
      return;
    }

    try {
      // Locate the dedicated context message if present
      const contextMsgIndex = messages.findIndex(
        (m) =>
          m.role === "user" &&
          m.content.startsWith("**Please answer based on the following relevant information:**")
      );

      const contextMsg = contextMsgIndex >= 0 ? messages[contextMsgIndex] : null;
      const lastMessage = messages[messages.length - 1];
      const userMsgBeforeContext =
        lastMessage && lastMessage.role === "user" && lastMessage !== contextMsg
          ? lastMessage
          : null;

      const extractTitles = (text: string): string[] => {
        if (!text) return [];
        const fromDoubleBrackets = Array.from(text.matchAll(/\*\*Page:\s+([^*]+)\*\*|\[\[([^\]]+)\]\]/g))
          .map((m) => (m[1] || m[2] || "").trim())
          .filter(Boolean);
        // Deduplicate while preserving order
        const seen = new Set<string>();
        const unique: string[] = [];
        for (const t of fromDoubleBrackets) {
          if (!seen.has(t)) {
            seen.add(t);
            unique.push(t);
          }
        }
        return unique;
      };

      // Summaries
      const contextTitles = contextMsg ? extractTitles(contextMsg.content) : [];
      const userTitles = userMsgBeforeContext ? extractTitles(userMsgBeforeContext.content) : [];

      let totalChars = 0;
      let estimatedTokens = 0;
      const messageSummaries = messages.map((message, index) => {
        const charCount = message.content.length;
        const tokenCount = this.estimateTokens(message.content);
        totalChars += charCount;
        estimatedTokens += tokenCount;

        // Labeling
        const isContext = index === contextMsgIndex;
        const label = message.role === "system"
          ? "SYSTEM"
          : message.role === "assistant"
            ? "ASSISTANT"
            : isContext
              ? "USER (context)"
              : "USER";

        return {
          index: index + 1,
          role: label,
          charCount,
          estimatedTokens: tokenCount,
        };
      });

      // Footer summary
      const userList = userTitles.length > 0 ? userTitles.join(", ") : "(none)";
      const ctxList = contextTitles.length > 0 ? contextTitles.join(", ") : "(none)";
      const summary: Record<string, unknown> = {
        messages: messageSummaries,
        totalMessages: messages.length,
        totalChars,
        estimatedTokens,
        pagesInUserMessage: userMsgBeforeContext ? userList : undefined,
        pagesInContextPayload: contextMsg ? ctxList : undefined,
      };

      if (userTitles.length && contextTitles.length) {
        const missingInCtx = userTitles.filter((t) => !contextTitles.includes(t));
        const extraInCtx = contextTitles.filter((t) => !userTitles.includes(t));
        if (missingInCtx.length || extraInCtx.length) {
          summary.contextMismatch = {
            missingInContext: missingInCtx,
            extraInContext: extraInCtx,
          };
        }
      }

      aiLogger.debug("AI payload summary", summary);
    } catch (err) {
      aiLogger.warn("Failed to summarize AI payload", {
        messageCount: messages.length,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
