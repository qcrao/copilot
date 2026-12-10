// src/components/CopilotWidget.tsx
import React, { useState, useEffect, useRef, useCallback } from "react";
import { Button, Icon } from "@blueprintjs/core";
import { IconNames } from "@blueprintjs/icons";
// Removing chatscope imports - using custom MessageList now
import {
  ChatMessage,
  CopilotState,
  PageContext,
} from "../types";
import { AIService } from "../services/aiService";
import { RoamService } from "../services/roamService";
import { ConversationService } from "../services/conversationService";
import { ContextManager } from "../services/contextManager";
import type { ContextItem } from "../services/contextManager";
import { composeUnifiedContext } from "../services/contextComposer";
import { multiProviderSettings } from "../settings";
import { AI_PROVIDERS, AgentStep, WriteProposal, inferProviderFromModel } from "../types";
import { applyProposal, undoProposal } from "../services/writeTools";
import { COPILOT_RUN_EVENT, takePendingCopilotRun } from "../services/blockActions";
import { Skill, buildSkillRequest } from "../services/skills";
import { openPage } from "../services/copilotPages";
import { PROMPT_TEMPLATES } from "../data/promptTemplates";
import { ChatInput, ChatInputHandle } from "./ChatInput";
import { ConversationList } from "./ConversationList";
import { PromptTemplatesGrid } from "./PromptTemplatesGrid";
import { SetupCard } from "./SetupCard";
import { MessageList } from "./MessageList";
import { PromptBuilder } from "../utils/promptBuilder";
import { measureAsync } from "../utils/performance";
import { UI_CONSTANTS } from "../utils/shared/constants";
import {
  FLOATING_MIN,
  FloatingGeometry,
  clampGeometry,
  loadGeometry,
  saveGeometry,
  toggleLayout,
} from "../utils/layout";

const VERBOSE_COPILOT_LOGS = false;
const copilotDebugLog = (...args: unknown[]) => {
  if (VERBOSE_COPILOT_LOGS) {
    globalThis.console.log(...args);
  }
};

interface CopilotWidgetProps {
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
  embedMode?: "overlay" | "sidebar";
}

export const CopilotWidget: React.FC<CopilotWidgetProps> = ({
  isOpen,
  onToggle,
  onClose,
  embedMode = "overlay",
}) => {
  const isSidebar = embedMode === "sidebar";

  const [state, setState] = useState<CopilotState>({
    isOpen,
    isMinimized: !isOpen,
    messages: [],
    isLoading: false,
  });

  const [pageContext, setPageContext] = useState<PageContext | null>(null);
  // First-run setup: shown until a model is configured and the user moves on.
  const [showSetup, setShowSetup] = useState(() => !multiProviderSettings.currentModel);
  const pageContextRef = useRef<PageContext | null>(null);
  const [isContextLocked, setIsContextLocked] = useState(false);
  const [, setPreservedContext] = useState<PageContext | null>(null);
  const [excludedContextUids, setExcludedContextUids] = useState<Set<string>>(
    new Set()
  );
  const [hasConversationSpecificContext, setHasConversationSpecificContext] = useState(false);
  const [mentionedPageContext, setMentionedPageContext] = useState<PageContext | null>(null);
  const [mentionedPageUid, setMentionedPageUid] = useState<string | null>(null);
  const [mentionedPageTitle, setMentionedPageTitle] = useState<string | null>(null);
  const mentionContextVersionRef = useRef(0);
  const preservedMentionContextVersionRef = useRef<number | null>(null);
  const handleExcludeFromContext = useCallback((uid: string) => {
    setExcludedContextUids((prev) => {
      const next = new Set(prev);
      next.add(uid);
      return next;
    });
  }, []);

  const handleMentionedPageChange = useCallback(async (pageUid: string | null, pageTitle: string | null) => {
    setMentionedPageUid(pageUid);
    setMentionedPageTitle(pageTitle);

    if (pageUid && pageTitle) {
      copilotDebugLog("📄 Fetching context for mentioned page:", pageTitle);
      try {
        // Fetch the mentioned page's data
        const page = await RoamService.getPageByTitle(pageTitle);
        if (page) {
          // Create a PageContext from the page data
          const mentionedContext: PageContext = {
            currentPage: {
              title: page.title,
              uid: page.uid,
              blocks: page.blocks || [],
            },
            visibleBlocks: page.blocks || [],
            selectedText: undefined,
            dailyNote: undefined,
            linkedReferences: [],
            linkedReferencesTotal: 0,
            sidebarNotes: [],
          };
          setMentionedPageContext(mentionedContext);
          copilotDebugLog("✅ Mentioned page context loaded:", pageTitle);
        } else {
          console.warn("❌ Page not found:", pageTitle);
          setMentionedPageContext(null);
        }
      } catch (error) {
        console.error("❌ Failed to fetch mentioned page context:", error);
        setMentionedPageContext(null);
      }
    } else {
      setMentionedPageContext(null);
    }
    mentionContextVersionRef.current += 1;
  }, []);
  const [copiedMessageIndex, setCopiedMessageIndex] = useState<number | null>(
    null
  );
  const [showConversationList, setShowConversationList] = useState(false);
  const [currentConversationId, setCurrentConversationId] = useState<
    string | null
  >(null);
  const conversationIdRef = useRef<string | null>(null);

  // Keep ref in sync with state
  useEffect(() => {
    conversationIdRef.current = currentConversationId;
  }, [currentConversationId]);
  const [showTemplates, setShowTemplates] = useState(false);
  const [dateNotesCache, setDateNotesCache] = useState<{
    [date: string]: string;
  }>({});
  const [selectedTemplate, setSelectedTemplate] = useState<{
    id: string;
    prompt: string;
  } | null>(null);
  const [templateSettingsVersion, setTemplateSettingsVersion] = useState(0);
  // Floating window geometry, restored from the last session on this device
  const [initialGeometry] = useState(loadGeometry);
  const [windowPosition, setWindowPosition] = useState<{
    top: number;
    left: number;
  } | null>(() => ({ top: initialGeometry.top, left: initialGeometry.left }));
  const [windowSize, setWindowSize] = useState<{
    width: number;
    height: number;
  }>(() => ({ width: initialGeometry.width, height: initialGeometry.height }));
  const geometryRef = useRef<FloatingGeometry>(initialGeometry);
  geometryRef.current = {
    top: windowPosition?.top ?? initialGeometry.top,
    left: windowPosition?.left ?? initialGeometry.left,
    width: windowSize.width,
    height: windowSize.height,
  };
  const [isResizing, setIsResizing] = useState(false);
  const [resizeHandle, setResizeHandle] = useState<string | null>(null);
  const [startMousePos, setStartMousePos] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });
  const [startWindowSize, setStartWindowSize] = useState<{
    width: number;
    height: number;
  }>({ width: 0, height: 0 });
  const [startWindowPos, setStartWindowPos] = useState<{
    top: number;
    left: number;
  }>({ top: 0, left: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStartPos, setDragStartPos] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });
  const [dragStartWindowPos, setDragStartWindowPos] = useState<{
    top: number;
    left: number;
  }>({ top: 0, left: 0 });
  const [isUnmounting, setIsUnmounting] = useState(false);
  const [, setLastContextUpdate] = useState<number>(0);
  const [, setIsUpdatingContext] = useState<boolean>(false);
  const updateContextTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const throttledUpdateRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isUpdatingContextRef = useRef(false);
  const lastContextUpdateRef = useRef(0);
  const currentRequestAbortController = useRef<AbortController | null>(null);
  const chatInputRef = useRef<ChatInputHandle | null>(null);

  useEffect(() => {
    if (isUnmounting) return;

    setState((prev) => {
      // Only update if the isOpen state actually changed
      if (prev.isOpen !== isOpen) {
        return {
          ...prev,
          isOpen,
          isMinimized: !isOpen,
        };
      }
      return prev;
    });
  }, [isOpen, isUnmounting]);

  // Keep the floating window on screen when the browser window shrinks
  useEffect(() => {
    if (isSidebar) return;
    const onResize = () => {
      const g = clampGeometry(geometryRef.current);
      setWindowPosition({ top: g.top, left: g.left });
      setWindowSize({ width: g.width, height: g.height });
    };
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [isSidebar]);

  const updatePageContext = useCallback(
    async (forceUpdate: boolean = false) => {
      if (isUnmounting) return;
      if (isUpdatingContextRef.current && !forceUpdate) {
        copilotDebugLog("⏸ Context update already in progress, skipping");
        return;
      }

      // Don't update context if it's locked to a conversation (even for forced updates)
      if (isContextLocked) {
        copilotDebugLog('🔒 Context is locked, skipping update (forceUpdate ignored for consistency)');
        return;
      }

      // Prevent rapid successive updates that could cause infinite loops (unless forced)
      if (!forceUpdate) {
        const now = Date.now();
        const timeSinceLastUpdate = now - lastContextUpdateRef.current;
        const isDailyNotesView =
          window.location.href.includes("/page/Daily Notes") ||
          document.querySelector(".roam-log-page") !== null;
        const MIN_UPDATE_INTERVAL = isDailyNotesView ? 1200 : 2500;

        if (timeSinceLastUpdate < MIN_UPDATE_INTERVAL) {
          const remaining = Math.max(
            MIN_UPDATE_INTERVAL - timeSinceLastUpdate,
            150
          );
          copilotDebugLog(
            `⏳ Context update throttled (${timeSinceLastUpdate}ms since last update, daily notes: ${isDailyNotesView})`
          );

          if (!throttledUpdateRef.current) {
            throttledUpdateRef.current = setTimeout(() => {
              throttledUpdateRef.current = null;
              updatePageContext();
            }, remaining);
          }
          return;
        }
      } else if (throttledUpdateRef.current) {
        clearTimeout(throttledUpdateRef.current);
        throttledUpdateRef.current = null;
      }

      if (throttledUpdateRef.current) {
        clearTimeout(throttledUpdateRef.current);
        throttledUpdateRef.current = null;
      }

      // Clear any pending timeout
      if (updateContextTimeoutRef.current) {
        clearTimeout(updateContextTimeoutRef.current);
        updateContextTimeoutRef.current = null;
      }

      try {
        const now = Date.now();
        isUpdatingContextRef.current = true;
        lastContextUpdateRef.current = now;
        setIsUpdatingContext(true);
        setLastContextUpdate(now);
        copilotDebugLog("🔄 Updating page context...");

        const context = await measureAsync("updatePageContext", () =>
          RoamService.getPageContext()
        );

        if (!isUnmounting) {
          // Filter out excluded items if any
          const filterBlocks = (blocks: any[] | undefined) =>
            (blocks || []).filter((b: any) => !excludedContextUids.has(b.uid));

          const filtered: PageContext = {
            currentPage: context.currentPage
              ? {
                  ...context.currentPage,
                  blocks: filterBlocks(context.currentPage.blocks),
                }
              : undefined,
            visibleBlocks: filterBlocks(context.visibleBlocks),
            selectedText: context.selectedText,
            dailyNote: context.dailyNote
              ? {
                  ...context.dailyNote,
                  blocks: filterBlocks(context.dailyNote.blocks),
                }
              : undefined,
            linkedReferences: filterBlocks(context.linkedReferences) as any,
            linkedReferencesTotal: context.linkedReferencesTotal,
            sidebarNotes: context.sidebarNotes || [], // 🔧 Fix: Include sidebar notes!
            visibleDailyNotes: context.visibleDailyNotes
              ? context.visibleDailyNotes.map(dailyNote => ({
                  ...dailyNote,
                  blocks: filterBlocks(dailyNote.blocks),
                }))
              : undefined, // 🔧 Fix: Include visible daily notes with filtering!
          } as PageContext;

          setPageContext(filtered);
          pageContextRef.current = filtered;
          copilotDebugLog("✅ Page context updated successfully");
        }
      } catch (error) {
        console.error("❌ Failed to get page context:", error);
        // Reset throttle on error to allow retry
        lastContextUpdateRef.current = 0;
        setLastContextUpdate(0);
      } finally {
        setIsUpdatingContext(false);
        isUpdatingContextRef.current = false;
      }
    },
    [isUnmounting, excludedContextUids, isContextLocked]
  );

  useEffect(() => {
    if (isOpen) {
      updatePageContext();
    }
  }, [isOpen, updatePageContext]);

    // Monitor page changes to update context for preview
  useEffect(() => {
    if (!isOpen) return; // Only monitor when widget is open

    let lastUrl = window.location.href;
    let lastTitle = document.title;

    const checkForPageChange = () => {
      const currentUrl = window.location.href;
      const currentTitle = document.title;

      if (currentUrl !== lastUrl || currentTitle !== lastTitle) {
        copilotDebugLog("📄 Page change detected");
        lastUrl = currentUrl;
        lastTitle = currentTitle;

        // Skip page change updates if context is locked
        if (isContextLocked) {
          copilotDebugLog("🔒 Context locked, ignoring page change");
          return;
        }

        copilotDebugLog("📄 Updating context for page change...");
        
        // Debounce the update to avoid too frequent calls
        if (updateContextTimeoutRef.current) {
          clearTimeout(updateContextTimeoutRef.current);
        }

        updateContextTimeoutRef.current = setTimeout(() => {
          updatePageContext(true);
        }, 400); // Faster context refresh after navigation while still debounced
      }
    };

    // Check for URL changes (hash changes, etc.)
    const handleHashChange = () => {
      copilotDebugLog("🔗 Hash change detected");
      checkForPageChange();
    };

    // Use MutationObserver to watch for DOM changes that might indicate page navigation or content changes
    const observer = new MutationObserver((mutations) => {
      let hasSignificantChange = false;
      let hasContentChange = false;

      mutations.forEach((mutation) => {
        // Check for major page structure changes
        if (mutation.type === "childList" && mutation.addedNodes.length > 0) {
          for (let node of mutation.addedNodes) {
            if (node.nodeType === Node.ELEMENT_NODE) {
              const element = node as Element;
              // Look for Roam's main content indicators
              if (
                element.classList?.contains("roam-article") ||
                element.classList?.contains("rm-article-wrapper") ||
                element.querySelector?.(".roam-article, .rm-article-wrapper")
              ) {
                hasSignificantChange = true;
                break;
              }

              // Look for block content changes
              if (
                element.classList?.contains("roam-block") ||
                element.classList?.contains("rm-block") ||
                element.classList?.contains("roam-block-container") ||
                element.classList?.contains("rm-block-main") ||
                element.querySelector?.(
                  ".roam-block, .rm-block, .roam-block-container, .rm-block-main"
                )
              ) {
                hasContentChange = true;
              }
            }
          }
        }

        // Also check for removed nodes (block deletion)
        if (mutation.type === "childList" && mutation.removedNodes.length > 0) {
          for (let node of mutation.removedNodes) {
            if (node.nodeType === Node.ELEMENT_NODE) {
              const element = node as Element;
              if (
                element.classList?.contains("roam-block") ||
                element.classList?.contains("rm-block") ||
                element.classList?.contains("roam-block-container") ||
                element.classList?.contains("rm-block-main")
              ) {
                hasContentChange = true;
                break;
              }
            }
          }
        }
      });

      if (hasSignificantChange) {
        checkForPageChange();
      } else if (hasContentChange) {
        // Block content change detected, updating context
        // Debounce content updates with a shorter delay
        if (updateContextTimeoutRef.current) {
          clearTimeout(updateContextTimeoutRef.current);
        }
        updateContextTimeoutRef.current = setTimeout(() => {
          updatePageContext();
        }, 600); // Slightly longer delay to coalesce rapid content edits
      }
    });

    // Observe the main Roam content area
    const roamApp = document.querySelector("#app, .roam-app, .rm-app");
    if (roamApp) {
      observer.observe(roamApp, {
        childList: true,
        subtree: true,
        attributes: false,
      });
    }

    // Listen for hash changes
    window.addEventListener("hashchange", handleHashChange);

    // Listen for text selection changes to update context
    const handleSelectionChange = () => {
      copilotDebugLog("📝 Selection change detected");
      
      // Skip selection updates if context is locked
      if (isContextLocked) {
        copilotDebugLog("🔒 Context locked, ignoring selection change");
        return;
      }
      
      // Debounce the update to avoid too frequent calls
      if (updateContextTimeoutRef.current) {
        clearTimeout(updateContextTimeoutRef.current);
      }
      updateContextTimeoutRef.current = setTimeout(() => {
        updatePageContext();
      }, 600); // Extra delay to prevent frequent selection churn
    };

    // Listen for scroll events to update context when user scrolls
    const handleScroll = () => {
      copilotDebugLog("📜 Scroll detected");
      
      // Skip scroll updates if context is locked
      if (isContextLocked) {
        copilotDebugLog("🔒 Context locked, ignoring scroll update");
        return;
      }
      
      // Dynamic delay based on content type: daily notes need faster updates
      const isDailyNotesView = window.location.href.includes('/page/Daily Notes') || 
                              document.querySelector('.roam-log-page') !== null;
      const scrollDelay = isDailyNotesView ? 350 : 650; // Balance responsiveness with heavy graphs
      
      // Debounce the update to avoid too frequent calls during scrolling
      if (updateContextTimeoutRef.current) {
        clearTimeout(updateContextTimeoutRef.current);
      }
      updateContextTimeoutRef.current = setTimeout(() => {
        updatePageContext();
      }, scrollDelay);
    };

    document.addEventListener("selectionchange", handleSelectionChange);
    window.addEventListener("scroll", handleScroll, { passive: true });

    // Some Roam layouts use a scrollable main container. Observe it as well.
    const mainScrollable =
      (document.querySelector('.roam-main') as HTMLElement) ||
      (document.querySelector('.rm-main') as HTMLElement) ||
      (document.querySelector('.roam-article') as HTMLElement) ||
      (document.querySelector('[data-testid="main-content"]') as HTMLElement);
    if (mainScrollable) {
      mainScrollable.addEventListener('scroll', handleScroll, { passive: true });
    }

    // Also check periodically as a fallback
    const intervalId = setInterval(checkForPageChange, 2000); // Check every 2 seconds

    // Use the new RoamService sidebar monitoring system
    const handleSidebarChange = () => {
      // Skip sidebar updates if context is locked
      if (isContextLocked) {
        copilotDebugLog("🔒 Context locked, ignoring sidebar change");
        return;
      }
      
      if (updateContextTimeoutRef.current) {
        clearTimeout(updateContextTimeoutRef.current);
      }
      updateContextTimeoutRef.current = setTimeout(() => {
        updatePageContext();
      }, 500); // Debounced to reduce repeated sidebar pulls
    };

    // Register with RoamService's sidebar monitoring system
    const cleanupSidebarMonitoring =
      RoamService.onSidebarChange(handleSidebarChange);

    return () => {
      if (updateContextTimeoutRef.current) {
        clearTimeout(updateContextTimeoutRef.current);
        updateContextTimeoutRef.current = null;
      }
      if (throttledUpdateRef.current) {
        clearTimeout(throttledUpdateRef.current);
        throttledUpdateRef.current = null;
      }
      window.removeEventListener("hashchange", handleHashChange);
      document.removeEventListener("selectionchange", handleSelectionChange);
      window.removeEventListener("scroll", handleScroll);
      if (mainScrollable) {
        mainScrollable.removeEventListener('scroll', handleScroll);
      }
      observer.disconnect();
      cleanupSidebarMonitoring(); // Cleanup the sidebar monitoring
      clearInterval(intervalId);
    };
  }, [isOpen, updatePageContext]);

  const addMessage = (
    message: Omit<ChatMessage, "id" | "timestamp"> & { id?: string }
  ) => {
    const newMessage: ChatMessage = {
      ...message,
      id: message.id || Date.now().toString(),
      timestamp: new Date(),
    };

    setState((prev) => {
      const updatedMessages = [...prev.messages, newMessage];

      // Check if this is the first message using ref for immediate sync check
      if (!conversationIdRef.current && prev.messages.length === 0) {
        const newConversationId = `conv_${Date.now()}_${Math.random()
          .toString(36)
          .substr(2, 9)}`;

        // Set both ref and state immediately
        conversationIdRef.current = newConversationId;
        setCurrentConversationId(newConversationId);

        // Save immediately for new conversation to prevent race condition
        requestAnimationFrame(async () => {
          try {
            // Extract context for title generation
            const contextForTitle = pageContext ? 
              pageContext.currentPage?.title || 
              (pageContext.visibleBlocks && pageContext.visibleBlocks.length > 0 ? 
                pageContext.visibleBlocks[0]?.string : '') ||
              pageContext.selectedText ||
              'Current Page'
              : undefined;
              
            await ConversationService.saveConversationWithId(
              newConversationId,
              updatedMessages,
              contextForTitle,
              pageContext || undefined
            );
            
            // Lock context after saving first message
            if (pageContext) {
              copilotDebugLog('🔒 Context locked for new conversation:', newConversationId);
              setPreservedContext(pageContext);
              setIsContextLocked(true);
            }
            copilotDebugLog(
              "Immediately saved new conversation:",
              newConversationId
            );
          } catch (error) {
            console.error(
              "Failed to immediately save new conversation:",
              error
            );
          }
        });
      } else {
        // For existing conversations or subsequent messages, use debounced save
        requestAnimationFrame(() => {
          saveConversationDebounced(updatedMessages);
        });
      }

      return {
        ...prev,
        messages: updatedMessages,
      };
    });
  };

  // Helper methods for extracting references
  const extractPageReferences = (text: string): string[] => {
    const pageRefPattern = /\[\[([^\]]+)\]\]/g;
    const matches = [];
    let match;

    while ((match = pageRefPattern.exec(text)) !== null) {
      matches.push(match[1]);
    }

    return [...new Set(matches)]; // Remove duplicates
  };

  const extractBlockReferences = (text: string): string[] => {
    const blockRefPattern = /\(\(([^)]+)\)\)/g;
    const matches = [];
    let match;

    while ((match = blockRefPattern.exec(text)) !== null) {
      matches.push(match[1]);
    }

    return [...new Set(matches)]; // Remove duplicates
  };

  const handleSendMessage = async (
    messageInput: string | any,
    templateInfo?: { id: string; prompt: string },
    options?: { display?: string }
  ) => {
    if (state.isLoading) return;
    preservedMentionContextVersionRef.current = null;

    let userMessage: string;
    let finalUserMessage: string;

    // Handle both string input (legacy) and editor JSON
    if (typeof messageInput === "string") {
      finalUserMessage = messageInput.trim();
      if (!finalUserMessage) return;
      // Block actions show a short label in the chat and send the full instruction
      userMessage = options?.display?.trim() || finalUserMessage;
    } else {
      // Handle TipTap editor JSON
      try {
        // Extract serialized text with references for display (preserves ((UID)) format)
        userMessage = PromptBuilder.serializeForStorage(messageInput);
        if (!userMessage.trim()) return;

        // Get model-specific token limit
        const currentModel = multiProviderSettings.currentModel;
        const provider = await AIService.getProviderForModel(currentModel);
        // copilotDebugLog(`DEBUG: Model "${currentModel}" detected provider:`, provider?.provider?.id || 'null');
        const maxTokens = RoamService.getModelTokenLimit(
          provider?.provider?.id || "openai",
          currentModel
        );

        // Build expanded prompt with reference content
        const promptResult = await PromptBuilder.buildPrompt(
          messageInput,
          maxTokens
        );
        finalUserMessage = promptResult.text;

        copilotDebugLog("Prompt expansion result:", {
          originalLength: userMessage.length,
          expandedLength: finalUserMessage.length,
          referencesExpanded: promptResult.metadata.referencesExpanded,
          estimatedTokens: promptResult.metadata.totalTokensEstimate,
          truncated: promptResult.metadata.truncated,
        });
      } catch (error) {
        console.error("Error processing editor content:", error);
        // Fallback to string conversion
        userMessage = String(messageInput).trim();
        if (!userMessage) return;
        finalUserMessage = userMessage;
      }
    }

    // Check if we're using a selected template
    let customPrompt: string | undefined = undefined;
    let actualUserMessage = finalUserMessage;
    let templateRequiresCurrentPage = false;

    // Check if we have template info passed directly or from state
    // Block actions carry their own instruction; don't apply a selected template to them
    const currentTemplate = templateInfo || (options?.display ? null : selectedTemplate);

    if (currentTemplate) {
      customPrompt = currentTemplate.prompt;
      actualUserMessage = ""; // Clear user message since we're using the template as system prompt
      copilotDebugLog(
        "🎯 Using template:",
        currentTemplate.id,
        "- using as custom system prompt"
      );
      copilotDebugLog(
        "🎯 Custom prompt set to:",
        customPrompt.substring(0, 100) + "..."
      );

      // Check if this template requires current page context
      const template = PROMPT_TEMPLATES.find(
        (t) => t.id === currentTemplate.id
      );
      templateRequiresCurrentPage =
        template?.requiresContext === true &&
        template?.contextType === "current-page";

      if (templateRequiresCurrentPage) {
        copilotDebugLog(
          "🔄 Template requires current page context, will refresh context"
        );
      }

      // Clear the selected template state if it was used
      if (selectedTemplate) {
        setSelectedTemplate(null);
      }
    } else {
      copilotDebugLog("📝 No template selected. User message will be sent as-is.");
      copilotDebugLog(
        "📝 First 100 chars of user message:",
        userMessage.substring(0, 100)
      );
    }

    // If we have a custom prompt but no actual user message, provide a default prompt to trigger AI response
    if (customPrompt && !actualUserMessage.trim()) {
      actualUserMessage =
        "Please analyze the current context and provide insights.";
    }

    // Block actions don't come from the input box: leave the user's draft alone
    if (typeof messageInput === "string" && !options?.display) {
      const hasMentionedContext = !!mentionedPageContext;
      chatInputRef.current?.clear({
        preserveMentionedPageContext: hasMentionedContext,
      });
      preservedMentionContextVersionRef.current = hasMentionedContext
        ? mentionContextVersionRef.current
        : null;
    }

    // Check if message contains date references and add cached notes
    const datePattern = /\[(\d{4}-\d{2}-\d{2})\]/g;
    const dateMatches = userMessage.match(datePattern);

    if (dateMatches && !customPrompt) {
      // Only add date notes if we're not using a custom prompt template
      for (const dateMatch of dateMatches) {
        const dateString = dateMatch.slice(1, -1); // Remove brackets
        const cachedNotes = dateNotesCache[dateString];

        if (cachedNotes) {
          actualUserMessage += `\n\nHere are my notes from ${dateString}:\n${cachedNotes}`;
        } else {
          actualUserMessage += `\n\nNote: No notes found for ${dateString}.`;
        }
      }
    }

    try {
      // CRITICAL: Get context BEFORE any state changes to ensure preview-send consistency
      // Use mentioned page context if available, otherwise use current page context
      let currentContext = mentionedPageContext || pageContextRef.current;
      
      copilotDebugLog("🔍 CONTEXT SOURCE COMPARISON:", {
        fromState: pageContext?.currentPage?.title || "None (state)",
        fromRef: pageContextRef.current?.currentPage?.title || "None (ref)",
        fromMentioned: mentionedPageContext?.currentPage?.title || "None (mentioned)",
        usingMentioned: !!mentionedPageContext,
        stateVisibleDailyNotes: pageContext?.visibleDailyNotes?.length || 0,
        refVisibleDailyNotes: pageContextRef.current?.visibleDailyNotes?.length || 0,
        areEqual: pageContext === pageContextRef.current
      });
      
      copilotDebugLog("🔍 PRE-SEND context snapshot:", {
        currentPage: currentContext?.currentPage?.title || "None",
        visibleDailyNotesCount: currentContext?.visibleDailyNotes?.length || 0,
        visibleDailyNotes: currentContext?.visibleDailyNotes?.map(dn => dn.title) || [],
        visibleDailyNotesDetails: currentContext?.visibleDailyNotes?.map(dn => ({ 
          title: dn.title, 
          uid: dn.uid,
          blocks: dn.blocks?.length || 0,
          firstBlockPreview: dn.blocks?.[0]?.string?.substring(0, 50) + "..." || "No blocks"
        })) || [],
        isLocked: isContextLocked,
        source: "pageContext component state"
      });

      // VERIFICATION: Compare with what ContextPreview would see
      if ((window as any).__copilotDebug?.lastPreviewContext) {
        const preview = (window as any).__copilotDebug.lastPreviewContext;
        copilotDebugLog("🔍 IMMEDIATE COMPARISON with last preview:", {
          previewVisibleDailyNotes: preview.visibleDailyNotes,
          previewDailyNotes: preview.visibleDailyNotesDetails,
          sendVisibleDailyNotes: currentContext?.visibleDailyNotes?.length || 0,
          sendDailyNotes: currentContext?.visibleDailyNotes?.map(dn => dn.title) || [],
          timeDiffMs: new Date().getTime() - new Date(preview.timestamp).getTime()
        });
      }
      
      // Only refresh context if template specifically requires it AND context is not locked
      if (templateRequiresCurrentPage && !isContextLocked) {
        copilotDebugLog("🔄 Refreshing page context for template (context not locked)");
        try {
          // Get fresh context directly without relying on state updates
          const latestContext = await RoamService.getPageContext();
          currentContext = latestContext;
          copilotDebugLog(
            "✅ Got fresh context for template directly from RoamService"
          );
        } catch (error) {
          console.error("❌ Failed to refresh context for template:", error);
          // Continue with existing context
        }
      } else if (isContextLocked) {
        copilotDebugLog("🔒 Context is locked, using preserved context for send consistency");
      }

      // Add user message (display the template content if using template, otherwise original message)
      addMessage({
        role: "user",
        content: customPrompt ? customPrompt : userMessage,
        // Block actions and skills show a label; keep the full request for follow-ups
        ...(options?.display ? { promptContent: actualUserMessage } : {}),
      });

      setState((prev) => ({ ...prev, isLoading: true }));
      
      // Context sync validation for debugging
      const contextSyncInfo = {
        isLocked: isContextLocked,
        currentPage: currentContext?.currentPage?.title || "None",
        currentPageBlocks: currentContext?.currentPage?.blocks?.length || 0,
        visibleBlocks: currentContext?.visibleBlocks?.length || 0,
        visibleDailyNotes: currentContext?.visibleDailyNotes?.length || 0,
        dailyNote: currentContext?.dailyNote?.title || "None",
        dailyNoteBlocks: currentContext?.dailyNote?.blocks?.length || 0,
        linkedReferences: currentContext?.linkedReferences?.length || 0,
        sidebarNotes: currentContext?.sidebarNotes?.length || 0,
        hasTemplateRefresh: templateRequiresCurrentPage && !isContextLocked,
        timestamp: new Date().toISOString()
      };
      
      copilotDebugLog("📋 SEND MESSAGE - Context sync info:", contextSyncInfo);
      
      // Store this info for comparison with what preview shows
      (window as any).__copilotDebug = {
        ...((window as any).__copilotDebug || {}),
        lastSentContext: contextSyncInfo,
        compareContexts: () => {
          const debugInfo = (window as any).__copilotDebug;
          if (!debugInfo.lastPreviewContext || !debugInfo.lastSentContext) {
            console.log("🔍 Missing context data for comparison");
            return;
          }
          
          const preview = debugInfo.lastPreviewContext;
          const sent = debugInfo.lastSentContext;
          
          console.log("🔍 CONTEXT SYNC COMPARISON:");
          console.log("Preview Context:", preview);
          console.log("Sent Context:", sent);
          
          const diffs = [];
          if (preview.currentPage !== sent.currentPage) diffs.push(`currentPage: ${preview.currentPage} ≠ ${sent.currentPage}`);
          if (preview.currentPageBlocks !== sent.currentPageBlocks) diffs.push(`currentPageBlocks: ${preview.currentPageBlocks} ≠ ${sent.currentPageBlocks}`);
          if (preview.visibleBlocks !== sent.visibleBlocks) diffs.push(`visibleBlocks: ${preview.visibleBlocks} ≠ ${sent.visibleBlocks}`);
          if (preview.visibleDailyNotes !== sent.visibleDailyNotes) diffs.push(`visibleDailyNotes: ${preview.visibleDailyNotes} ≠ ${sent.visibleDailyNotes}`);
          if (preview.dailyNote !== sent.dailyNote) diffs.push(`dailyNote: ${preview.dailyNote} ≠ ${sent.dailyNote}`);
          if (preview.dailyNoteBlocks !== sent.dailyNoteBlocks) diffs.push(`dailyNoteBlocks: ${preview.dailyNoteBlocks} ≠ ${sent.dailyNoteBlocks}`);
          if (preview.linkedReferences !== sent.linkedReferences) diffs.push(`linkedReferences: ${preview.linkedReferences} ≠ ${sent.linkedReferences}`);
          if (preview.sidebarNotes !== sent.sidebarNotes) diffs.push(`sidebarNotes: ${preview.sidebarNotes} ≠ ${sent.sidebarNotes}`);
          if (preview.isLocked !== sent.isLocked) diffs.push(`isLocked: ${preview.isLocked} ≠ ${sent.isLocked}`);
          
          if (diffs.length > 0) {
            console.warn("❌ CONTEXT SYNC ISSUES DETECTED:");
            diffs.forEach(diff => console.warn(`  ${diff}`));
          } else {
            console.log("✅ Context preview and sent context are in sync");
          }
        }
      };

      // Extract page references and block references from the message
      const pageReferences = extractPageReferences(actualUserMessage);
      const blockReferences = extractBlockReferences(actualUserMessage);

      // Check if user has explicitly referenced specific content
      const hasExplicitReferences =
        pageReferences.length > 0 || blockReferences.length > 0;

      // For TipTap editor input, also check if references were expanded
      let hasEditorReferences = false;
      if (typeof messageInput !== "string") {
        try {
          // Check if the original editor JSON contains reference chips
          const promptResult = await PromptBuilder.buildPrompt(
            messageInput,
            1000
          ); // Small limit just to check
          hasEditorReferences = promptResult.metadata.referencesExpanded > 0;
        } catch (error) {
          // Ignore error, just continue
        }
      }

      const hasSpecificIntent = hasExplicitReferences || hasEditorReferences;

      // Set conversation-specific context flag when user provides specific intent
      if (hasSpecificIntent) {
        setHasConversationSpecificContext(true);
      }

      // Create filtered context based on user intent
      let filteredContext = currentContext;
      if (hasSpecificIntent) {
        // User has specific intent - exclude ambient context to avoid confusion
        copilotDebugLog(
          "🎯 User has specific intent, filtering out ambient context"
        );
        filteredContext = {
          currentPage: undefined, // Don't include current page content
          visibleBlocks: [], // Don't include visible blocks
          selectedText: undefined, // Don't include selected text
          dailyNote: undefined, // Don't include daily note
          linkedReferences: [], // Don't include current page's backlinks
        };
      } else {
        copilotDebugLog(
          "🌍 No specific intent detected, using full ambient context"
        );
      }

      // Build enhanced context using ContextManager
      let contextString = "";
      let contextItems: ContextItem[] = [];

      copilotDebugLog("🔍 Building enhanced context for:", {
        pageReferences,
        blockReferences,
        hasSpecificIntent,
        currentPage: currentContext?.currentPage?.title,
        strategy: hasSpecificIntent ? "specific-intent" : "ambient-context",
      });

      const contextManager = new ContextManager({
        maxDepth: 3,
        maxItems: 50,
        includeBacklinks: true,
        includeBlockRefs: true,
        includeParentBlocks: true,
        includeSiblingBlocks: true,
        includeAncestorPath: true,
        includeBacklinkChildren: false, // Don't include all children by default to avoid too much content
        autoIncludeMinimalBacklinkChildren: true, // But auto-include children for backlinks that only contain page references
      });

      // Determine pages to include based on user intent
      let pagesToInclude: string[] = [];
      if (hasSpecificIntent) {
        // Only include explicitly referenced pages
        pagesToInclude = pageReferences;
      } else {
        // Include current page if no specific references
        const currentPageTitle = currentContext?.currentPage?.title;
        pagesToInclude = currentPageTitle ? [currentPageTitle] : [];
      }

      copilotDebugLog("🎯 Pages to include in context:", pagesToInclude);

      contextItems = await contextManager.buildContext(
        pagesToInclude,
        blockReferences
      );

      // Respect user exclusions from the preview bar
      if (excludedContextUids.size > 0) {
        contextItems = contextItems.filter(
          (item: any) => !excludedContextUids.has(item.uid)
        );
      }

      let enhancedUserMessage = actualUserMessage;
      
      // Determine if this is the first round of conversation
      const isFirstRound = state.messages.length === 0;
      const isFirstRoundWithTemplate = isFirstRound && !!customPrompt;
      
      copilotDebugLog("🔄 Conversation stage:", {
        isFirstRound,
        isFirstRoundWithTemplate,
        hasCustomPrompt: !!customPrompt,
        messagesCount: state.messages.length
      });

      // Always use unified composer for consistency and dynamic budgeting
      enhancedUserMessage = actualUserMessage; // Never add context to user message

      const currentModelForContext = multiProviderSettings.currentModel;
      const providerInfoForContext = await AIService.getProviderForModel(
        currentModelForContext
      );
      const providerIdForContext =
        providerInfoForContext?.provider?.id || "openai";

      copilotDebugLog("🔍 CONTEXT DEBUG:", {
        hasSpecificIntent,
        includeDailyNotes: !hasSpecificIntent,
        filteredContextHasVisibleDailyNotes: !!filteredContext?.visibleDailyNotes?.length,
        visibleDailyNotesCount: filteredContext?.visibleDailyNotes?.length || 0,
        currentContextHasVisibleDailyNotes: !!currentContext?.visibleDailyNotes?.length,
        currentContextVisibleDailyNotesCount: currentContext?.visibleDailyNotes?.length || 0
      });

      copilotDebugLog("🔧 CONTEXT COMPOSE INPUT:", {
        contextItems: contextItems.length,
        filteredContextDetails: {
          currentPage: filteredContext?.currentPage?.title || "None",
          visibleDailyNotes: filteredContext?.visibleDailyNotes?.map(dn => ({ title: dn.title, blocks: dn.blocks?.length })) || [],
          visibleDailyNotesCount: filteredContext?.visibleDailyNotes?.length || 0,
        },
        tokenBudgetInfo: {
          provider: providerIdForContext,
          model: currentModelForContext,
          modelLimit: RoamService.getModelTokenLimit(providerIdForContext, currentModelForContext),
          maxInputTokens: multiProviderSettings.maxInputTokens,
          includeSidebarNotes: !hasSpecificIntent,
          includeDailyNotes: !hasSpecificIntent,
          hasSpecificIntent
        }
      });

      contextString = composeUnifiedContext(contextItems as any, filteredContext as any, {
        provider: providerIdForContext,
        model: currentModelForContext,
        // Prefer settings-driven cap if provided; otherwise composer uses model window * 0.7
        maxContextTokens: multiProviderSettings.maxInputTokens,
        includeSidebarNotes: !hasSpecificIntent, // exclude ambient extras when intent is specific
        includeDailyNotes: !hasSpecificIntent, // exclude ambient extras when intent is specific
        includeGuidelines: true,
      });
      
      copilotDebugLog("🔧 CONTEXT COMPOSE OUTPUT:", {
        contextStringLength: contextString.length,
        contextStringPreview: contextString.substring(0, 200) + "...",
        isMinimal: contextString.trim().startsWith("**Context Note:** This is minimal context")
      });

      // Fallback: if unified composer produced minimal placeholder, rebuild with full ambient context
      const isMinimalContext =
        !contextString ||
        contextString.trim().startsWith(
          "**Context Note:** This is minimal context for tool execution"
        );

      if (isMinimalContext) {
        try {
          copilotDebugLog(
            "⚠️ Unified context is minimal; falling back to full page context with SAME data"
          );
          copilotDebugLog("🔧 FALLBACK INPUT CONTEXT:", {
            currentPage: currentContext?.currentPage?.title || "None",
            visibleDailyNotes: currentContext?.visibleDailyNotes?.map(dn => ({ title: dn.title, blocks: dn.blocks?.length })) || [],
            visibleDailyNotesCount: currentContext?.visibleDailyNotes?.length || 0,
          });
          
          const fallback = RoamService.formatContextForAI(
            // CRITICAL: Use the exact same currentContext to ensure consistency
            currentContext || ({} as any),
            multiProviderSettings.maxInputTokens,
            providerIdForContext,
            currentModelForContext
          );
          if (fallback && fallback.trim().length > 0) {
            contextString = fallback;
            copilotDebugLog("✅ Used fallback context, preview-send consistency maintained");
          }
        } catch (e) {
          console.error("❌ Fallback context build failed:", e);
        }
      }

      copilotDebugLog(`✅ Using unified context composer (${contextItems.length} curated items)`);

      copilotDebugLog("Sending message with context:", {
        isFirstRound,
        isFirstRoundWithTemplate,
        currentPage: filteredContext?.currentPage?.title,
        traditionalBlocksCount:
          filteredContext?.currentPage?.blocks?.length || 0,
        enhancedContextItems: contextItems.length,
        model: multiProviderSettings.currentModel,
        dateNotesIncluded: dateMatches ? dateMatches.length : 0,
        originalMessageLength: actualUserMessage.length,
        enhancedMessageLength: enhancedUserMessage.length,
        usingEnhancedContext: contextItems.length > 0,
        contextStringLength: contextString.length,
        contextPreview: contextString.substring(0, 300) + "...",
        conversationHistoryLength: state.messages.length,
      });

      // Create a streaming message placeholder with model info
      const streamingMessageId = `streaming_${Date.now()}`;
      let streamingContent = "";

      // Get model info before creating the streaming message
      const currentModel = multiProviderSettings.currentModel;
      const provider = await AIService.getProviderForModel(currentModel);
      const currentProvider = provider?.provider?.id || "ollama";

      addMessage({
        role: "assistant",
        content: "",
        id: streamingMessageId,
        isStreaming: true,
        model: currentModel,
        modelProvider: currentProvider,
      });

      try {
        // Create a new AbortController for this request
        const abortController = new AbortController();
        currentRequestAbortController.current = abortController;

        // Use streaming response
        copilotDebugLog("🚀 Calling AI service with:", {
          userMessage: enhancedUserMessage,
          hasCustomPrompt: !!customPrompt,
          customPrompt: customPrompt,
        });

        let streamGenerator: AsyncGenerator<{
          text: string;
          isComplete: boolean;
          usage?: any;
          step?: AgentStep;
          proposal?: WriteProposal;
        }>;

        try {
          streamGenerator = AIService.sendMessageWithCurrentModelStream(
            enhancedUserMessage,
            contextString,
            state.messages,
            customPrompt,
            abortController.signal
          );
        } catch (initError: any) {
          // Handle immediate errors (like invalid API key) before streaming starts
          console.error("❌ Error initializing stream:", initError);
          throw initError;
        }

        try {
          for await (const chunk of streamGenerator) {
            // Check if request was cancelled - just exit without changing content
            // The handleCancelRequest already updated the message state
            if (abortController.signal.aborted) {
              copilotDebugLog("🛑 Stream processing cancelled, exiting gracefully");
              return;
            }

            if (chunk.isComplete) {
              // Check if there's an error in the chunk
              if ("error" in chunk && chunk.error) {
                console.error("❌ Stream completed with error:", chunk.error);
                // Update message with error and stop streaming
                setState((prev) => {
                  const updatedMessages = prev.messages.map((msg) =>
                    msg.id === streamingMessageId
                      ? {
                          ...msg,
                          content: `❌ Error: ${chunk.error}`,
                          isStreaming: false,
                        }
                      : msg
                  );

                  copilotDebugLog(
                    "🔧 Stream error detected - setting isStreaming to false"
                  );

                  // Save conversation even after error
                  requestAnimationFrame(() => {
                    saveConversationDebounced(updatedMessages);
                  });

                  return {
                    ...prev,
                    messages: updatedMessages,
                  };
                });
                return; // Exit the function early
              }

              // Update final message with usage info (normal completion)
              setState((prev) => {
                const updatedMessages = prev.messages.map((msg) =>
                  msg.id === streamingMessageId
                    ? { ...msg, isStreaming: false, usage: chunk.usage }
                    : msg
                );

                // Save conversation after streaming is complete
                requestAnimationFrame(() => {
                  saveConversationDebounced(updatedMessages);
                });

                return {
                  ...prev,
                  messages: updatedMessages,
                };
              });
              break;
            } else if (chunk.proposal) {
              // The model proposed a change to the graph: show it as a card
              const proposal = chunk.proposal;
              setState((prev) => ({
                ...prev,
                messages: prev.messages.map((msg) => {
                  if (msg.id !== streamingMessageId) return msg;
                  const proposals = (msg.proposals || []).filter((p) => p.id !== proposal.id);
                  return { ...msg, proposals: [...proposals, proposal] };
                }),
              }));
            } else if (chunk.step) {
              // A graph lookup started or finished: upsert it into the trace
              const step = chunk.step;
              setState((prev) => ({
                ...prev,
                messages: prev.messages.map((msg) => {
                  if (msg.id !== streamingMessageId) return msg;
                  const steps = msg.steps ? [...msg.steps] : [];
                  const index = steps.findIndex((s) => s.id === step.id);
                  if (index >= 0) steps[index] = { ...steps[index], ...step };
                  else steps.push(step);
                  return { ...msg, steps };
                }),
              }));
            } else {
              // Update streaming content
              streamingContent += chunk.text;
              setState((prev) => ({
                ...prev,
                messages: prev.messages.map((msg) =>
                  msg.id === streamingMessageId
                    ? { ...msg, content: streamingContent }
                    : msg
                ),
              }));

              // Scrolling is handled by MessageList component
            }
          }
        } catch (streamIterationError: any) {
          console.error(
            "❌ Error during stream iteration:",
            streamIterationError
          );

          // Check if this is an abort error (user cancellation)
          const isAbortError =
            streamIterationError.name === "AbortError" ||
            streamIterationError.message.includes("aborted") ||
            streamIterationError.message.includes(
              "BodyStreamBuffer was aborted"
            ) ||
            currentRequestAbortController.current?.signal.aborted ||
            false;

          if (isAbortError) {
            copilotDebugLog("🛑 Stream iteration stopped due to user cancellation");
            // Don't update the message content - handleCancelRequest already did
            return;
          }

          // Handle real errors
          setState((prev) => {
            const updatedMessages = prev.messages.map((msg) =>
              msg.id === streamingMessageId
                ? {
                    ...msg,
                    content: `❌ Error: ${streamIterationError.message}`,
                    isStreaming: false,
                  }
                : msg
            );

            copilotDebugLog(
              "🔧 Stream iteration error - setting isStreaming to false"
            );

            return {
              ...prev,
              messages: updatedMessages,
            };
          });

          // Don't re-throw here, as we've handled the error
          return;
        }

        // Model info is already set when creating the streaming message, just update the final state
        setState((prev) => {
          const updatedMessages = prev.messages.map((msg) =>
            msg.id === streamingMessageId ? { ...msg, isStreaming: false } : msg
          );

          // Save conversation after streaming is complete
          requestAnimationFrame(() => {
            saveConversationDebounced(updatedMessages);
          });

          return {
            ...prev,
            messages: updatedMessages,
          };
        });
      } catch (streamingError: any) {
        console.error("❌ Streaming error caught:", streamingError);

        // Check if the error is due to cancellation
        const isAbortError =
          streamingError.name === "AbortError" ||
          streamingError.message.includes("aborted") ||
          streamingError.message.includes("BodyStreamBuffer was aborted") ||
          currentRequestAbortController.current?.signal.aborted ||
          false;

        if (isAbortError) {
          copilotDebugLog("🛑 Request was cancelled - preserving partial content");
          // Don't update the message content - handleCancelRequest already did
          return;
        }

        // Handle real errors
        copilotDebugLog(
          "🔧 Handling real streaming error:",
          streamingError.message
        );
        setState((prev) => {
          const updatedMessages = prev.messages.map((msg) =>
            msg.id === streamingMessageId
              ? {
                  ...msg,
                  content: `❌ Error: ${streamingError.message}`,
                  isStreaming: false,
                }
              : msg
          );

          copilotDebugLog(
            "🔧 Updated streaming message with error, isStreaming set to false"
          );

          // Save conversation even after error
          requestAnimationFrame(() => {
            saveConversationDebounced(updatedMessages);
          });

          return {
            ...prev,
            messages: updatedMessages,
          };
        });
      }
    } finally {
      setState((prev) => ({ ...prev, isLoading: false }));
      // Clear the abort controller if it still exists
      currentRequestAbortController.current = null;
      if (preservedMentionContextVersionRef.current !== null) {
        if (
          preservedMentionContextVersionRef.current ===
          mentionContextVersionRef.current
        ) {
          setMentionedPageContext(null);
          setMentionedPageUid(null);
          setMentionedPageTitle(null);
          mentionContextVersionRef.current += 1;
        }
        preservedMentionContextVersionRef.current = null;
      }
    }
  };

  const handleCancelRequest = () => {
    if (currentRequestAbortController.current) {
      copilotDebugLog("🛑 User requested cancellation");
      currentRequestAbortController.current.abort();

      // Find the currently streaming message and mark it as cancelled but keep content
      setState((prev) => {
        const updatedMessages = prev.messages.map((msg) => {
          if (msg.isStreaming) {
            const currentContent = msg.content || "";
            return {
              ...msg,
              content:
                currentContent +
                (currentContent ? "\n\n" : "") +
                "*[Request cancelled by user]*",
              isStreaming: false,
            };
          }
          return msg;
        });

        // Save conversation with current state
        requestAnimationFrame(() => {
          saveConversationDebounced(updatedMessages);
        });

        return {
          ...prev,
          messages: updatedMessages,
        };
      });

      currentRequestAbortController.current = null;
    }
  };

  const handleModelChange = (newModel: string) => {
    copilotDebugLog("Model changed to:", newModel);
    // The model is already updated in the ChatInput component
    // We could add additional logic here if needed
  };

  // Requests from block actions (context menu / command palette). Picked up when
  // the widget is idle; a request made while a reply streams waits for it.
  const handleSendMessageRef = useRef(handleSendMessage);
  handleSendMessageRef.current = handleSendMessage;
  const isLoadingRef = useRef(state.isLoading);
  isLoadingRef.current = state.isLoading;

  // A request queued while minimized waits until the widget is expanded
  // (picked up by the isOpen effect below)
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  const consumePendingRun = useCallback(() => {
    if (isLoadingRef.current || !isOpenRef.current) return;
    const request = takePendingCopilotRun();
    if (!request) return;
    setShowSetup(false);
    setShowTemplates(false);
    handleSendMessageRef.current(request.prompt, undefined, { display: request.display });
  }, []);

  useEffect(() => {
    window.addEventListener(COPILOT_RUN_EVENT, consumePendingRun);
    const timer = setTimeout(consumePendingRun, 0); // a request made before mount
    return () => {
      window.removeEventListener(COPILOT_RUN_EVENT, consumePendingRun);
      clearTimeout(timer);
    };
  }, [consumePendingRun]);

  useEffect(() => {
    if (!state.isLoading && isOpen) consumePendingRun();
  }, [state.isLoading, isOpen, consumePendingRun]);

  // Proposal cards: apply / undo / discard. Only these user actions write to the graph.
  const proposalsInFlightRef = useRef<Set<string>>(new Set());
  const saveConversationRef = useRef<(messages: ChatMessage[]) => void>(() => {});

  const setProposal = useCallback(
    (messageId: string, proposal: WriteProposal, persist: boolean) => {
      setState((prev) => {
        const messages = prev.messages.map((msg) =>
          msg.id === messageId
            ? {
                ...msg,
                proposals: (msg.proposals || []).map((p) => (p.id === proposal.id ? proposal : p)),
              }
            : msg
        );
        if (persist) requestAnimationFrame(() => saveConversationRef.current(messages));
        return { ...prev, messages };
      });
    },
    []
  );

  const handleProposalAction = useCallback(
    async (messageId: string, proposal: WriteProposal, action: "apply" | "undo" | "discard") => {
      const inFlight = proposalsInFlightRef.current;
      if (inFlight.has(proposal.id)) return; // ignore double clicks
      if (action === "discard") {
        setProposal(messageId, { ...proposal, status: "discarded", error: undefined }, true);
        return;
      }
      inFlight.add(proposal.id);
      try {
        if (action === "apply") {
          setProposal(messageId, { ...proposal, status: "applying", error: undefined }, false);
          const result = await applyProposal({ ...proposal, status: "pending" });
          setProposal(messageId, result, true);
        } else {
          const result = await undoProposal(proposal);
          setProposal(messageId, result, true);
        }
      } catch (error: any) {
        console.error("Proposal action failed:", error);
        setProposal(
          messageId,
          {
            ...proposal,
            status: action === "apply" ? "failed" : proposal.status,
            error: error?.message || String(error),
          },
          true
        );
      } finally {
        inFlight.delete(proposal.id);
      }
    },
    [setProposal]
  );

  const handleCopyMessage = async (content: string, messageIndex: number) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMessageIndex(messageIndex);
      setTimeout(() => setCopiedMessageIndex(null), 2000); // Reset after 2 seconds
      copilotDebugLog("Message copied to clipboard");
    } catch (error) {
      console.error("Failed to copy message:", error);
      // Fallback for older browsers
      const textArea = document.createElement("textarea");
      textArea.value = content;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand("copy");
      document.body.removeChild(textArea);
      setCopiedMessageIndex(messageIndex);
      setTimeout(() => setCopiedMessageIndex(null), 2000);
    }
  };

  // Auto-save function to be called when new messages are added
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isSavingRef = useRef<boolean>(false);

  const saveConversationDebounced = useCallback(
    (messages: ChatMessage[]) => {
      if (isUnmounting) return;

      // Clear existing timeout
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }

      // Set new timeout
      saveTimeoutRef.current = setTimeout(async () => {
        if (isUnmounting || isSavingRef.current) return;

        isSavingRef.current = true;

        try {
          // Use ref to get the latest conversation ID synchronously
          const latestConversationId = conversationIdRef.current;

          if (latestConversationId) {
            // Always try to update existing conversation first
            try {
              await ConversationService.updateConversation(
                latestConversationId,
                messages
              );
              copilotDebugLog(
                "Updated existing conversation:",
                latestConversationId
              );
            } catch (updateError) {
              copilotDebugLog(
                "Conversation doesn't exist yet, creating:",
                latestConversationId
              );
              // If update fails, the conversation doesn't exist yet, so create it
              // Extract context for title generation
              const contextForTitle = pageContext ? 
                pageContext.currentPage?.title || 
                (pageContext.visibleBlocks && pageContext.visibleBlocks.length > 0 ? 
                  pageContext.visibleBlocks[0]?.string : '') ||
                pageContext.selectedText ||
                'Current Page'
                : undefined;
                
              await ConversationService.saveConversationWithId(
                latestConversationId,
                messages,
                contextForTitle,
                pageContext || undefined
              );
            }
          } else {
            // This should rarely happen now due to immediate ID generation
            console.warn("No conversation ID found, creating new conversation");
            // Extract context for title generation
            const contextForTitle = pageContext ? 
              pageContext.currentPage?.title || 
              (pageContext.visibleBlocks && pageContext.visibleBlocks.length > 0 ? 
                pageContext.visibleBlocks[0]?.string : '') ||
              pageContext.selectedText ||
              'Current Page'
              : undefined;
              
            const newConversationId =
              await ConversationService.saveConversation(messages, contextForTitle, pageContext || undefined);
            if (!isUnmounting) {
              conversationIdRef.current = newConversationId;
              setCurrentConversationId(newConversationId);
            }
          }
          copilotDebugLog("Conversation auto-saved");
        } catch (error) {
          console.error("Failed to auto-save conversation:", error);
        } finally {
          isSavingRef.current = false;
        }
      }, 2000);
    },
    [currentConversationId, isUnmounting]
  );
  saveConversationRef.current = saveConversationDebounced;

  const handleConversationSelect = async (conversationId: string) => {
    if (state.isLoading) return;

    try {
      setState((prev) => ({ ...prev, isLoading: true }));

      // Load conversation messages
      const messages = await ConversationService.loadConversationMessages(
        conversationId,
        0,
        100
      );

      // Try to restore preserved context
      const restoredContext = await ConversationService.restorePreservedContext(conversationId);
      if (restoredContext) {
        copilotDebugLog('🔒 Context locked for conversation:', conversationId);
        setPreservedContext(restoredContext);
        setPageContext(restoredContext);
        pageContextRef.current = restoredContext;
        setIsContextLocked(true);
      } else {
        // Check if the loaded messages contain specific references
        const hasSpecificReferences = messages.some(message => {
          if (message.role === 'user') {
            const content = message.content;
            // Check for block references ((uid)) or page references [[page]]
            return content.includes('((') || content.includes('[[');
          }
          return false;
        });

        if (hasSpecificReferences) {
          copilotDebugLog('🎯 History contains specific references, clearing ambient context');
          setIsContextLocked(false);
          setPreservedContext(null);
          setPageContext(null); // Clear current context since user had specific intent
          pageContextRef.current = null;
          setHasConversationSpecificContext(true); // Mark this conversation as having specific context
        } else {
          copilotDebugLog('🔓 No preserved context and no specific references, using current context');
          setIsContextLocked(false);
          setPreservedContext(null);
          setHasConversationSpecificContext(false); // No specific context in this conversation
          // Keep current context as fallback for general conversations
        }
      }

      setState((prev) => ({
        ...prev,
        messages,
        isLoading: false,
      }));

      conversationIdRef.current = conversationId;
      setCurrentConversationId(conversationId);
      copilotDebugLog(
        "Loaded conversation:",
        conversationId,
        messages.length,
        "messages"
      );
    } catch (error) {
      console.error("Failed to load conversation:", error);
      setState((prev) => ({ ...prev, isLoading: false }));
    }
  };

  const handleNewConversation = () => {
    // Cancel any ongoing request first
    if (currentRequestAbortController.current) {
      currentRequestAbortController.current.abort();
      currentRequestAbortController.current = null;
    }

    // Immediately clear messages to prevent race conditions
    setState((prev) => ({
      ...prev,
      messages: [],
      isLoading: false,
    }));
    conversationIdRef.current = null;
    setCurrentConversationId(null);
    chatInputRef.current?.clear();

    // Unlock context for new conversation
    copilotDebugLog('🔓 Context unlocked for new conversation');
    setIsContextLocked(false);
    setPreservedContext(null);
    setHasConversationSpecificContext(false); // Reset specific context flag

    // Clear mentioned page context
    setMentionedPageContext(null);
    setMentionedPageUid(null);
    setMentionedPageTitle(null);
    mentionContextVersionRef.current += 1;
    preservedMentionContextVersionRef.current = null;

    // Clear date notes cache
    setDateNotesCache({});

    // Refresh current context
    updatePageContext(true);
  };

  const toggleConversationList = () => {
    setShowConversationList((prev) => !prev);
  };

  const handleMinimize = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();

      // Force reset any stuck resize state that might block interactions
      if (isResizing) {
        setIsResizing(false);
        setResizeHandle(null);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      }

      // Force reset any stuck drag state
      if (isDragging) {
        setIsDragging(false);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      }

      // Close conversation list if open
      if (showConversationList) {
        setShowConversationList(false);
      }

      // Hide templates if showing
      if (showTemplates) {
        setShowTemplates(false);
      }

      // Call the parent's toggle function to minimize
      onToggle();
    },
    [showConversationList, showTemplates, onToggle, isResizing, isDragging]
  );

  const handlePromptSelect = async (prompt: string) => {
    copilotDebugLog("📝 Template selected:", prompt.substring(0, 100) + "...");

    try {
      // Import UserTemplateService dynamically to avoid circular imports
      const {
        UserTemplateService,
      } = require("../services/userTemplateService");

      // Get all templates (official + custom) - now async
      const allTemplates = await UserTemplateService.getAllTemplates();

      // Find the template that matches this prompt (try exact match first)
      let template = allTemplates.find((t: any) => t.prompt === prompt);

      // If no exact match, try to find by base prompt (before language instructions)
      if (!template) {
        template = allTemplates.find((t: any) => {
          // Check if the prompt starts with the template's base prompt
          const basePrompt = t.prompt.trim();
          const normalizedPrompt = prompt.trim();

          if (normalizedPrompt.startsWith(basePrompt)) {
            // Check if the remaining part is just language instruction
            const remainingText = normalizedPrompt
              .substring(basePrompt.length)
              .trim();
            return (
              remainingText === "" ||
              remainingText.startsWith("IMPORTANT: Please respond")
            );
          }
          return false;
        });
      }

      if (template) {
        copilotDebugLog("🎯 Found matching template:", template.id, template.title);

        // Hide templates since we're sending a message
        setShowTemplates(false);

        // Send the prompt directly with template info
        handleSendMessage(prompt, {
          id: template.id,
          prompt: template.prompt, // Use the original template prompt, not the modified one
        });
      } else {
        console.error(
          "❌ No matching template found for prompt:",
          prompt.substring(0, 100) + "..."
        );
        copilotDebugLog(
          "Available templates:",
          allTemplates.map((t: any) => ({ id: t.id, title: t.title }))
        );
      }
    } catch (error) {
      console.error("Failed to load templates for prompt selection:", error);
      // Fallback: still send the prompt even if we can't match it to a template
      setShowTemplates(false);
      handleSendMessage(prompt);
    }
  };

  // Skills: the page outline becomes the request, with {page}/{today} filled in
  const handleRunSkill = (skill: Pick<Skill, "title" | "name">, extra?: string) => {
    const context = mentionedPageContext || pageContextRef.current;
    const request = buildSkillRequest(
      skill,
      { pageTitle: context?.currentPage?.title, selection: context?.selectedText },
      extra
    );
    if (!request) {
      void openPage(skill.title); // Empty skill: take the user to the page to write it
      return;
    }
    setShowSetup(false);
    setShowTemplates(false);
    handleSendMessage(request.prompt, undefined, { display: request.display });
  };

  const handleDateSelect = (date: string, notes: string) => {
    // Cache the notes for this date
    setDateNotesCache((prev) => ({
      ...prev,
      [date]: notes,
    }));

    // Update input value with new date
    void chatInputRef.current?.updateContent((prev) =>
      prev.replace(/\[\d{4}-\d{2}-\d{2}\]/, `[${date}]`)
    );
  };

  const handleTemplateSelect = (templateId: string, prompt: string) => {
    copilotDebugLog("📝 Template selected from slash command:", templateId);
    // Note: For slash commands, the template content is already in the input
    // We just need to set the template state so it's detected when sent
    setSelectedTemplate({
      id: templateId,
      prompt: prompt,
    });
  };

  // Handle clicks outside conversation list to close it
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (!showConversationList) return;

      const target = event.target as Element;
      const conversationPanel = document.querySelector(
        ".rr-copilot-conversation-list-panel"
      );
      const menuButton = document.querySelector('[title*="chat list"]');

      // Don't close if clicking on the conversation panel itself or the menu button
      if (conversationPanel && conversationPanel.contains(target)) return;
      if (menuButton && menuButton.contains(target)) return;

      // Close the conversation list
      setShowConversationList(false);
    };

    if (showConversationList) {
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [showConversationList]);

  // Resize handlers
  const handleResizeStart = (e: React.MouseEvent, handle: string) => {
    // Prevent resize from interfering with button clicks
    if (
      (e.target as Element).closest("button") ||
      (e.target as Element).closest(".bp4-button")
    ) {
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    setIsResizing(true);
    setResizeHandle(handle);
    setStartMousePos({ x: e.clientX, y: e.clientY });
    setStartWindowSize({ width: windowSize.width, height: windowSize.height });
    setStartWindowPos({
      top: windowPosition?.top || 0,
      left: windowPosition?.left || 0,
    });

    document.body.style.cursor = getCursor(handle);
    document.body.style.userSelect = "none";
  };

  const handleResizeMove = useCallback(
    (e: MouseEvent) => {
      if (!isResizing || !resizeHandle) return;

      const deltaX = e.clientX - startMousePos.x;
      const deltaY = e.clientY - startMousePos.y;

      // Apply constraints
      const minWidth = FLOATING_MIN.width;
      const minHeight = FLOATING_MIN.height;
      const maxWidth = window.innerWidth - 40;
      const maxHeight = window.innerHeight - 40;

      let newWidth = startWindowSize.width;
      let newHeight = startWindowSize.height;
      let newTop = startWindowPos.top;
      let newLeft = startWindowPos.left;

      // Handle different resize directions
      switch (resizeHandle) {
        case "nw": // Northwest corner
          newWidth = Math.max(
            minWidth,
            Math.min(maxWidth, startWindowSize.width - deltaX)
          );
          newHeight = Math.max(
            minHeight,
            Math.min(maxHeight, startWindowSize.height - deltaY)
          );
          newLeft = startWindowPos.left + (startWindowSize.width - newWidth);
          newTop = startWindowPos.top + (startWindowSize.height - newHeight);
          break;
        case "ne": // Northeast corner
          newWidth = Math.max(
            minWidth,
            Math.min(maxWidth, startWindowSize.width + deltaX)
          );
          newHeight = Math.max(
            minHeight,
            Math.min(maxHeight, startWindowSize.height - deltaY)
          );
          newTop = startWindowPos.top + (startWindowSize.height - newHeight);
          break;
        case "sw": // Southwest corner
          newWidth = Math.max(
            minWidth,
            Math.min(maxWidth, startWindowSize.width - deltaX)
          );
          newHeight = Math.max(
            minHeight,
            Math.min(maxHeight, startWindowSize.height + deltaY)
          );
          newLeft = startWindowPos.left + (startWindowSize.width - newWidth);
          break;
        case "se": // Southeast corner
          newWidth = Math.max(
            minWidth,
            Math.min(maxWidth, startWindowSize.width + deltaX)
          );
          newHeight = Math.max(
            minHeight,
            Math.min(maxHeight, startWindowSize.height + deltaY)
          );
          break;
        case "n": // North edge
          newHeight = Math.max(
            minHeight,
            Math.min(maxHeight, startWindowSize.height - deltaY)
          );
          newTop = startWindowPos.top + (startWindowSize.height - newHeight);
          break;
        case "s": // South edge
          newHeight = Math.max(
            minHeight,
            Math.min(maxHeight, startWindowSize.height + deltaY)
          );
          break;
        case "w": // West edge
          newWidth = Math.max(
            minWidth,
            Math.min(maxWidth, startWindowSize.width - deltaX)
          );
          newLeft = startWindowPos.left + (startWindowSize.width - newWidth);
          break;
        case "e": // East edge
          newWidth = Math.max(
            minWidth,
            Math.min(maxWidth, startWindowSize.width + deltaX)
          );
          break;
      }

      // Keep the window on screen, with the same margins as dragging
      const g = clampGeometry({ top: newTop, left: newLeft, width: newWidth, height: newHeight });
      setWindowSize({ width: g.width, height: g.height });
      setWindowPosition({ top: g.top, left: g.left });
    },
    [
      isResizing,
      resizeHandle,
      startMousePos.x,
      startMousePos.y,
      startWindowSize.width,
      startWindowSize.height,
      startWindowPos.top,
      startWindowPos.left,
    ]
  );

  const handleResizeEnd = useCallback(() => {
    setIsResizing(false);
    setResizeHandle(null);
    saveGeometry(clampGeometry(geometryRef.current));
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  }, []);

  const getCursor = (handle: string) => {
    switch (handle) {
      case "nw":
        return "nw-resize";
      case "ne":
        return "ne-resize";
      case "sw":
        return "sw-resize";
      case "se":
        return "se-resize";
      case "n":
        return "n-resize";
      case "s":
        return "s-resize";
      case "w":
        return "w-resize";
      case "e":
        return "e-resize";
      default:
        return "default";
    }
  };

  // Window drag handlers
  const handleDragStart = (e: React.MouseEvent) => {
    // Don't start drag if clicking on buttons or interactive elements
    const target = e.target as Element;
    if (
      target.closest("button") ||
      target.closest(".bp4-button") ||
      target.closest("input") ||
      target.closest("textarea")
    ) {
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    setIsDragging(true);
    setDragStartPos({ x: e.clientX, y: e.clientY });
    setDragStartWindowPos({
      top: windowPosition?.top || 0,
      left: windowPosition?.left || 0,
    });

    document.body.style.cursor = "grabbing";
    document.body.style.userSelect = "none";
  };

  const handleDragMove = useCallback(
    (e: MouseEvent) => {
      if (!isDragging) return;

      const deltaX = e.clientX - dragStartPos.x;
      const deltaY = e.clientY - dragStartPos.y;

      const newLeft = dragStartWindowPos.left + deltaX;
      const newTop = dragStartWindowPos.top + deltaY;

      // Ensure window doesn't go completely off-screen but allow free movement
      const minVisible = 50; // Keep at least 50px visible
      const maxLeft = window.innerWidth - minVisible; // Can go mostly off right edge
      const maxTop = window.innerHeight - minVisible; // Can go mostly off bottom edge
      const minLeft = -windowSize.width + minVisible; // Can go mostly off left edge
      const minTop = -windowSize.height + minVisible; // Can go mostly off top edge (this is key!)

      const finalLeft = Math.max(minLeft, Math.min(newLeft, maxLeft));
      const finalTop = Math.max(minTop, Math.min(newTop, maxTop));

      setWindowPosition({ top: finalTop, left: finalLeft });
    },
    [
      isDragging,
      dragStartPos.x,
      dragStartPos.y,
      dragStartWindowPos.left,
      dragStartWindowPos.top,
      windowSize.width,
    ]
  );

  const handleDragEnd = useCallback(() => {
    setIsDragging(false);
    // Dragging may leave the window partly off screen; settle it back inside
    const g = clampGeometry(geometryRef.current);
    setWindowPosition({ top: g.top, left: g.left });
    saveGeometry(g);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  }, []);

  // Manage resize event listeners
  useEffect(() => {
    if (isResizing) {
      document.addEventListener("mousemove", handleResizeMove);
      document.addEventListener("mouseup", handleResizeEnd);
      // Add mouseleave to handle cases where mouse exits window during resize
      document.addEventListener("mouseleave", handleResizeEnd);
      // Add window blur to reset state if user switches windows
      window.addEventListener("blur", handleResizeEnd);

      return () => {
        document.removeEventListener("mousemove", handleResizeMove);
        document.removeEventListener("mouseup", handleResizeEnd);
        document.removeEventListener("mouseleave", handleResizeEnd);
        window.removeEventListener("blur", handleResizeEnd);
      };
    }
  }, [isResizing, handleResizeMove, handleResizeEnd]);

  // Manage drag event listeners
  useEffect(() => {
    if (isDragging) {
      document.addEventListener("mousemove", handleDragMove);
      document.addEventListener("mouseup", handleDragEnd);
      // Add mouseleave to handle cases where mouse exits window during drag
      document.addEventListener("mouseleave", handleDragEnd);
      // Add window blur to reset state if user switches windows
      window.addEventListener("blur", handleDragEnd);

      return () => {
        document.removeEventListener("mousemove", handleDragMove);
        document.removeEventListener("mouseup", handleDragEnd);
        document.removeEventListener("mouseleave", handleDragEnd);
        window.removeEventListener("blur", handleDragEnd);
      };
    }
  }, [isDragging, handleDragMove, handleDragEnd]);

  // Cleanup only on actual unmount (no dependencies)
  useEffect(() => {
    return () => {
      setIsUnmounting(true);

      // Clear any pending timeouts
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }

      if (updateContextTimeoutRef.current) {
        clearTimeout(updateContextTimeoutRef.current);
        updateContextTimeoutRef.current = null;
      }

      // Cancel any ongoing requests
      if (currentRequestAbortController.current) {
        currentRequestAbortController.current.abort();
        currentRequestAbortController.current = null;
      }

      // Cleanup resize state
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, []); // Empty dependency array - only runs on actual mount/unmount

  if (state.isMinimized) {
    return (
      <div className="roam-copilot-minimized-container">
        <div
          className="roam-copilot-minimized"
          style={{ position: "relative" }}
        >
          <div
            onClick={onToggle}
            title="Open Roam Copilot"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: "60px",
              height: "60px",
              cursor: "pointer",
            }}
          >
            <Icon icon={IconNames.LIGHTBULB} size={24} color="white" />
          </div>
          <Button
            minimal
            small
            icon="cross"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            title="Close Copilot"
            style={{
              position: "absolute",
              top: "-8px",
              right: "-8px",
              backgroundColor: "#f55656",
              color: "white",
              borderRadius: "50%",
              width: "20px",
              height: "20px",
              minWidth: "20px",
              minHeight: "20px",
              padding: "0",
              boxShadow: "0 2px 4px rgba(0,0,0,0.2)",
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className={isSidebar ? "roam-copilot-expanded" : "roam-copilot-expanded is-floating"}
      style={
        isSidebar
          ? {
              position: "relative",
              top: "auto",
              left: "auto",
              transform: "none",
              width: "100%",
              height: "100%",
            }
          : {
              top: windowPosition?.top || "50%",
              left: windowPosition?.left || "50%",
              transform: windowPosition ? "none" : "translate(-50%, -50%)",
              width: windowSize.width,
              height: windowSize.height,
            }
      }
    >
      {/* Resize Handles - disabled in sidebar mode */}
      {!isSidebar && (
        <>
          {/* Corner handles */}
          <div
            className="rr-copilot-resize-handle rr-copilot-resize-nw"
            onMouseDown={(e) => handleResizeStart(e, "nw")}
          />
          <div
            className="rr-copilot-resize-handle rr-copilot-resize-ne"
            onMouseDown={(e) => handleResizeStart(e, "ne")}
          />
          <div
            className="rr-copilot-resize-handle rr-copilot-resize-sw"
            onMouseDown={(e) => handleResizeStart(e, "sw")}
          />
          <div
            className="rr-copilot-resize-handle rr-copilot-resize-se"
            onMouseDown={(e) => handleResizeStart(e, "se")}
          />
          {/* Edge handles */}
          <div
            className="rr-copilot-resize-handle rr-copilot-resize-n"
            onMouseDown={(e) => handleResizeStart(e, "n")}
          />
          <div
            className="rr-copilot-resize-handle rr-copilot-resize-s"
            onMouseDown={(e) => handleResizeStart(e, "s")}
          />
          <div
            className="rr-copilot-resize-handle rr-copilot-resize-w"
            onMouseDown={(e) => handleResizeStart(e, "w")}
          />
          <div
            className="rr-copilot-resize-handle rr-copilot-resize-e"
            onMouseDown={(e) => handleResizeStart(e, "e")}
          />
        </>
      )}

      {/* Conversation List Panel */}
      <ConversationList
        isVisible={showConversationList}
        onToggle={toggleConversationList}
        currentConversationId={currentConversationId}
        onConversationSelect={handleConversationSelect}
        onNewConversation={handleNewConversation}
        isLoading={state.isLoading}
      />

      {/* Main Chat Area */}
      <div
        className="roam-copilot-content-wrapper"
        style={{
          height: "100%",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div
          className="roam-copilot-header"
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            width: "100%",
            cursor: isSidebar ? "default" : isDragging ? "grabbing" : "grab",
          }}
          onMouseDown={isSidebar ? undefined : handleDragStart}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <Button
              minimal
              small
              icon="menu"
              onClick={toggleConversationList}
              title={showConversationList ? "Hide chat list" : "Show chat list"}
              style={{ marginRight: "4px" }}
            />
            <Button
              minimal
              small
              icon="plus"
              onClick={handleNewConversation}
              title="New Chat"
              disabled={state.isLoading}
              style={{ marginRight: "4px" }}
            />
            <Icon icon={IconNames.LIGHTBULB} size={16} />
            <span>Roam Copilot</span>
            {currentConversationId && (
              <span
                style={{
                  fontSize: "12px",
                  color: "var(--rc-text-muted, #666)",
                  marginLeft: "8px",
                  display: "flex",
                  alignItems: "center",
                  gap: "4px",
                }}
              >
                <span
                  style={{
                    width: "8px",
                    height: "8px",
                    borderRadius: "50%",
                    backgroundColor: "#69B58E",
                    display: "inline-block",
                  }}
                ></span>
                Saved
              </span>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "2px" }}>
            <Button
              minimal
              small
              icon={isSidebar ? "application" : "column-layout"}
              onClick={toggleLayout}
              title={isSidebar ? "Pop out as a floating window" : "Dock to the sidebar"}
            />
            <Button
              minimal
              small
              icon="minimize"
              onClick={handleMinimize}
              title="Minimize Copilot"
              style={{
                transition: "all 0.2s ease",
                borderRadius: "4px",
              }}
            />
          </div>
        </div>

        <div
          className="roam-copilot-content"
          style={{
            position: "relative",
            height: "100%",
            flex: 1,
            display: "flex",
            flexDirection: "column",
          }}
        >
          <div style={{ flex: 1, overflow: "hidden", position: "relative" }}>
            {state.messages.length === 0 || showTemplates ? (
              <div
                style={{
                  height: "100%",
                  overflow: "auto",
                  position: "relative",
                }}
              >
                {/* Close button for templates when in overlay mode */}
                {state.messages.length > 0 && showTemplates && (
                  <div
                    style={{
                      position: "absolute",
                      top: "8px",
                      right: "8px",
                      zIndex: 10,
                    }}
                  >
                    <Button
                      minimal
                      small
                      icon="cross"
                      onClick={() => setShowTemplates(false)}
                      title="Hide prompt templates"
                      style={{
                        backgroundColor: "rgba(255, 255, 255, 0.9)",
                        border: "1px solid var(--rc-border, #e1e4e8)",
                      }}
                    />
                  </div>
                )}
                {showSetup && state.messages.length === 0 ? (
                  <SetupCard
                    pageTitle={pageContext?.currentPage?.title}
                    onAsk={(question) => {
                      setShowSetup(false);
                      handleSendMessage(question);
                    }}
                    onSkip={() => setShowSetup(false)}
                  />
                ) : (
                  <PromptTemplatesGrid
                    onPromptSelect={handlePromptSelect}
                    onRunSkill={handleRunSkill}
                    onTemplateSettingsChanged={() => setTemplateSettingsVersion(prev => prev + 1)}
                  />
                )}
              </div>
            ) : (
              <>
                <MessageList
                  onProposalAction={handleProposalAction}
                  messages={state.messages}
                  isLoading={state.isLoading}
                  onCopyMessage={handleCopyMessage}
                  copiedMessageIndex={copiedMessageIndex}
                  currentModel={multiProviderSettings.currentModel}
                  currentProvider={
                    multiProviderSettings.currentModelProvider ||
                    AI_PROVIDERS.find((p) =>
                      p.models.includes(multiProviderSettings.currentModel)
                    )?.id ||
                    inferProviderFromModel(multiProviderSettings.currentModel) ||
                    "ollama"
                  }
                />
              </>
            )}
          </div>

          {/* Context Preview moved into ChatInput for placement control */}

          <ChatInput
            ref={chatInputRef}
            placeholder={UI_CONSTANTS.CHAT_INPUT.PLACEHOLDER_TEXT}
            onSend={handleSendMessage}
            disabled={false} // Don't disable input while loading
            onModelChange={handleModelChange}
            onDateSelect={handleDateSelect}
            onTemplateSelect={handleTemplateSelect}
            onRunSkill={handleRunSkill}
            isLoading={state.isLoading} // Pass loading state for send button
            onCancel={handleCancelRequest} // Pass cancel handler
            context={mentionedPageContext || pageContext}
            messages={state.messages}
            onExcludeContextBlock={handleExcludeFromContext}
            isContextLocked={isContextLocked}
            hasConversationSpecificContext={hasConversationSpecificContext}
            templateSettingsVersion={templateSettingsVersion}
            onMentionedPageChange={handleMentionedPageChange}
          />
        </div>
      </div>
    </div>
  );
};
