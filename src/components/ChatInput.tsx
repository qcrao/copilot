// src/components/ChatInput.tsx
import React, {
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
  useImperativeHandle,
} from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Dropcursor } from "@tiptap/extension-dropcursor";
import { Placeholder } from "@tiptap/extension-placeholder";
import {
  ReferenceChip,
  insertReferenceChip,
  parseReferencesFromText,
  serializeWithReferences,
} from "./ReferenceChip";
import { RoamQuery } from "../utils/roamQuery";
import { PromptMenu } from "./PromptMenu";
import { PROMPT_TEMPLATES } from "../data/promptTemplates";
import { ChatMessage, PromptTemplate } from "../types";
import { UserTemplateService } from "../services/userTemplateService";
import { UniversalSearchDropdown } from "./UniversalSearchDropdown";
import { RoamService } from "../services/roamService";
import { UniversalSearchResult } from "../types";
import { multiProviderSettings, getAvailableModels, saveCurrentModel, MODELS_CHANGED_EVENT } from "../settings";
import { CONTENT_LIMITS } from "../utils/shared/constants";
import { ModelSelector } from "./ModelSelector";
import { ContextPreview } from "./ContextPreview";
import { PageContext } from "../types";
import { UI_CONSTANTS } from "../utils/shared/constants";
import { SKILL_PREFIX, listSkills } from "../services/skills";

const SKILL_ID_PREFIX = "skill:";

interface ChatInputProps {
  placeholder?: string;
  onSend: (message: string) => void;
  disabled?: boolean;
  onModelChange?: (model: string) => void;
  value?: string;
  onChange?: (value: string) => void;
  onDateSelect?: (date: string, notes: string) => void;
  onTemplateSelect?: (templateId: string, prompt: string) => void;
  /** Run a skill picked from the / menu; extra is any text typed before the slash. */
  onRunSkill?: (skill: { title: string; name: string }, extra?: string) => void;
  isLoading?: boolean;
  onCancel?: () => void;
  context?: PageContext | null;
  messages?: ChatMessage[];
  onExcludeContextBlock?: (uid: string) => void;
  isContextLocked?: boolean;
  hasConversationSpecificContext?: boolean;
  templateSettingsVersion?: number;
  onMentionedPageChange?: (pageUid: string | null, pageTitle: string | null) => void;
}

export interface ChatInputHandle {
  clear: (options?: { preserveMentionedPageContext?: boolean }) => void;
  setContent: (value: string) => Promise<void>;
  updateContent: (
    updater: (current: string) => string
  ) => Promise<void>;
  getSerializedContent: () => string;
}

export const ChatInput = React.forwardRef<ChatInputHandle, ChatInputProps>((
  {
  placeholder = UI_CONSTANTS.CHAT_INPUT.PLACEHOLDER_TEXT,
  onSend,
  disabled = false,
  onModelChange,
  value: controlledValue,
  onChange,
  onDateSelect,
  onTemplateSelect,
  onRunSkill,
  isLoading = false,
  onCancel,
  context,
  messages = [],
  onExcludeContextBlock,
  isContextLocked = false,
  hasConversationSpecificContext = false,
  templateSettingsVersion = 0,
  onMentionedPageChange,
  },
  ref
) => {
  const [availableModels, setAvailableModels] = useState<
    Array<{ model: string; provider: string; providerName: string }>
  >([]);
  const [isLoadingModels, setIsLoadingModels] = useState(true);
  const [isComposing, setIsComposing] = useState(false);
  const [isInitializing, setIsInitializing] = useState(false);
  const [editorContentVersion, setEditorContentVersion] = useState(0);

  // Prompt menu states
  const [showPromptMenu, setShowPromptMenu] = useState(false);
  const [promptFilter, setPromptFilter] = useState("");
  const [selectedPromptIndex, setSelectedPromptIndex] = useState(0);
  const [filteredPrompts, setFilteredPrompts] = useState<PromptTemplate[]>([]);
  const [allTemplates, setAllTemplates] = useState<PromptTemplate[]>(PROMPT_TEMPLATES);
  const [promptMenuPosition, setPromptMenuPosition] = useState({
    top: 0,
    left: 0,
  });

  // Universal search states for @ symbol triggered search
  const [showUniversalSearch, setShowUniversalSearch] = useState(false);
  const [universalSearchResults, setUniversalSearchResults] = useState<
    UniversalSearchResult[]
  >([]);
  const [selectedUniversalIndex, setSelectedUniversalIndex] = useState(0);
  const [universalSearchTerm, setUniversalSearchTerm] = useState("");
  const [universalSearchPosition, setUniversalSearchPosition] = useState({
    top: 0,
    left: 0,
  });
  const [universalSearchLoading, setUniversalSearchLoading] = useState(false);
  // Track @ mentioned pages for context override
  const [mentionedPageUid, setMentionedPageUid] = useState<string | null>(null);
  const [mentionedPageTitle, setMentionedPageTitle] = useState<string | null>(null);

  // Performance optimization: Simple cache for search results
  const searchCache = useRef<Map<string, UniversalSearchResult[]>>(new Map());
  const debounceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const serializedContentRef = useRef<string>(controlledValue || "");

  // Create refs for functions that need to be called from TipTap handleKeyDown
  const handlePromptSelectRef = useRef<(template: PromptTemplate) => void>();
  // The keydown listener is memoized; these refs make it call the latest send
  // and prompt handlers, so a message never goes out with a stale history.
  const handleSendRef = useRef<() => void>(() => {});
  const closePromptMenuRef = useRef<() => void>();

  // TipTap editor
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        // Disable default drop cursor since we're using Dropcursor extension
        dropcursor: false,
      }),
      Dropcursor.configure({
        color: "var(--rc-text, #393a3d)",
        width: 2,
      }),
      Placeholder.configure({
        placeholder: placeholder,
        emptyEditorClass: "is-editor-empty",
        emptyNodeClass: "is-empty",
      }),
      ReferenceChip,
    ],
    content: controlledValue || "",
    autofocus: false, // Don't autofocus on creation
    editorProps: {
      handleKeyDown: (_view, event) => {
        // Handle universal search Enter key at TipTap level to prevent default paragraph creation
        if (
          showUniversalSearch &&
          universalSearchResults.length > 0 &&
          event.key === "Enter"
        ) {
          event.preventDefault();
          event.stopPropagation();
          if (universalSearchResults[selectedUniversalIndex]) {
            insertUniversalSearchResult(
              universalSearchResults[selectedUniversalIndex]
            );
          }
          return true; // Prevent TipTap's default handling
        }

        // Handle prompt template Enter key at TipTap level to prevent default paragraph creation
        if (
          showPromptMenu &&
          filteredPrompts.length > 0 &&
          event.key === "Enter"
        ) {
          event.preventDefault();
          event.stopPropagation();
          if (
            filteredPrompts[selectedPromptIndex] &&
            handlePromptSelectRef.current
          ) {
            handlePromptSelectRef.current(filteredPrompts[selectedPromptIndex]);
          }
          return true; // Prevent TipTap's default handling
        }

        return false; // Allow normal TipTap handling
      },
      attributes: {
        class: "rr-copilot-editor",
        style:
          "outline: none; min-height: 52px; max-height: 120px; overflow-y: auto; line-height: 1.5;",
        "data-placeholder": placeholder,
        tabindex: "0",
      },
      handleDrop: (_view, event) => {
        // Handle Roam block drops
        if (event.dataTransfer) {
          const uid = RoamQuery.extractUidFromDragData(event.dataTransfer);
          if (uid) {
            event.preventDefault();
            handleBlockDrop(uid, event);
            return true;
          }
        }
        return false;
      },
      handleClick: () => {
        // Don't interfere with default click handling
        return false;
      },
    },
    onUpdate: ({ editor }) => {
      const text = editor.getText();
      handleContentChange(text);
      // Update content version to trigger canSend recalculation
      setEditorContentVersion((prev) => prev + 1);
    },
    onCreate: () => {
      // Initialize with controlled value if provided
      if (controlledValue) {
        initializeWithReferences(controlledValue);
      }
    },
    onFocus: ({ editor }) => {
      // Ensure caret is visible when focused
      setTimeout(() => {
        if (editor.view && editor.view.dom) {
          const dom = editor.view.dom as HTMLElement;
          dom.style.caretColor = "var(--rc-text, #393a3d)";
        }
      }, 0);
    },
    onBlur: () => {
      // Keep caret color but allow natural blur
    },
  });

  const updateSerializedContent = useCallback(() => {
    if (!editor) {
      serializedContentRef.current = "";
      return "";
    }
    const serialized = serializeWithReferences(editor);
    serializedContentRef.current = serialized;
    return serialized;
  }, [editor]);

  // Define prompt menu functions and assign to refs
  const handlePromptSelect = (template: PromptTemplate) => {
    if (!editor) return;

    const text = editor.getText();
    const commandMatch = text.match(/\/[^\/\s]*$/);

    if (commandMatch) {
      const beforeCommand = text.slice(0, commandMatch.index).trim();

      if (template.id.startsWith(SKILL_ID_PREFIX)) {
        const title = template.id.slice(SKILL_ID_PREFIX.length);
        editor.commands.clearContent();
        onChange?.("");
        closePromptMenu();
        onRunSkill?.({ title, name: title.slice(SKILL_PREFIX.length) }, beforeCommand);
        setEditorContentVersion((prev) => prev + 1);
        return;
      }

      let processedPrompt = template.prompt;

      // Replace date placeholders
      const today = new Date().toISOString().split("T")[0];
      processedPrompt = processedPrompt.replace(/\[DATE\]/g, today);

      // Combine any existing content before the command with the processed prompt
      const finalContent = beforeCommand
        ? `${beforeCommand} ${processedPrompt}`
        : processedPrompt;

      // Clear the input field first
      editor.commands.clearContent();
      if (onChange) {
        onChange("");
      }

      // Notify parent component about template selection and send directly
      if (onTemplateSelect) {
        onTemplateSelect(template.id, processedPrompt);
      }

      // Close prompt menu
      closePromptMenu();

      // Send the template content directly without showing in input
      onSend(finalContent);

      // Update content version to trigger canSend recalculation
      setEditorContentVersion((prev) => prev + 1);
    } else {
      closePromptMenu();
    }
  };

  const closePromptMenu = () => {
    setShowPromptMenu(false);
    setPromptFilter("");
    setSelectedPromptIndex(0);
    setFilteredPrompts([]);
  };

  // Assign functions to refs
  handlePromptSelectRef.current = handlePromptSelect;
  closePromptMenuRef.current = closePromptMenu;

  // Load all visible templates (official + custom) on mount and when settings change
  useEffect(() => {
    const loadAllTemplates = async () => {
      try {
        const templates = await UserTemplateService.getAllVisibleTemplates();
        setAllTemplates(templates);
      } catch (error) {
        console.error("Failed to load templates:", error);
        setAllTemplates(PROMPT_TEMPLATES);
      }
    };

    loadAllTemplates();
  }, [templateSettingsVersion]);

  // Get all available models from providers with API keys
  useEffect(() => {
    const loadModels = async () => {
      setIsLoadingModels(true);
      try {
        const models = await getAvailableModels();
        setAvailableModels(models);
      } catch (error) {
        console.error("Failed to load available models:", error);
        setAvailableModels([]);
      } finally {
        setIsLoadingModels(false);
      }
    };

    loadModels();
    const interval = setInterval(loadModels, 30000);
    // First-run setup saves a key and announces it so the selector updates at once.
    window.addEventListener(MODELS_CHANGED_EVENT, loadModels);
    return () => {
      clearInterval(interval);
      window.removeEventListener(MODELS_CHANGED_EVENT, loadModels);
    };
  }, [multiProviderSettings.ollamaBaseUrl]);

  // Ensure selectedModel is valid
  const getValidModel = () => {
    if (
      availableModels.some(
        (m) => m.model === multiProviderSettings.currentModel
      )
    ) {
      return multiProviderSettings.currentModel;
    }
    return availableModels.length > 0 ? availableModels[0].model : "";
  };

  const [selectedModel, setSelectedModel] = useState(getValidModel());

  const hasDraftContent = useMemo(() => {
    if (!editor) return false;

    const hasTextContent = (editor.getText()?.trim().length || 0) > 0;
    const serializedContent = serializedContentRef.current || "";
    const hasReferences =
      serializedContent.includes("((") || serializedContent.includes("[[");

    return hasTextContent || hasReferences;
  }, [editor, editorContentVersion]);

  const threadContextUsage = useMemo(() => {
    const selectedModelInfo = availableModels.find(
      (modelInfo) => modelInfo.model === selectedModel
    );
    const provider = selectedModelInfo?.provider ||
      multiProviderSettings.currentModelProvider ||
      "openai";

    if (!selectedModel) {
      return {
        usedTokens: 0,
        maxTokens: 0,
        remainingTokens: 0,
        remainingPercent: 100,
        fullPercent: 0,
        fullPercentLabel: "0",
      };
    }

    try {
      const modelLimit = RoamService.getModelTokenLimit(provider, selectedModel);
      const maxTokens = modelLimit;
      const latestPromptUsage = [...messages]
        .reverse()
        .find((message) => message.role === "assistant" && message.usage?.promptTokens)
        ?.usage?.promptTokens || 0;
      const usedTokens = latestPromptUsage;
      const remainingTokens = Math.max(0, maxTokens - usedTokens);
      const remainingPercent = maxTokens > 0
        ? Math.max(0, Math.min(100, Math.round((remainingTokens / maxTokens) * 100)))
        : 100;
      const fullPercent = maxTokens > 0
        ? Math.max(0, Math.min(100, (usedTokens / maxTokens) * 100))
        : 0;
      const fullPercentLabel =
        fullPercent > 0 && fullPercent < 1
          ? "<1"
          : Math.round(fullPercent).toString();
      return {
        usedTokens,
        maxTokens,
        remainingTokens,
        remainingPercent,
        fullPercent,
        fullPercentLabel,
      };
    } catch (error) {
      return {
        usedTokens: 0,
        maxTokens: 0,
        remainingTokens: 0,
        remainingPercent: 100,
        fullPercent: 0,
        fullPercentLabel: "0",
      };
    }
  }, [availableModels, messages, selectedModel]);

  const formatCompactTokens = (tokens: number) => {
    if (tokens >= 1000) {
      return `${Math.round(tokens / 1000)}k`;
    }
    return tokens.toLocaleString();
  };

  // Update selectedModel when available models change. This fallback is kept
  // in memory only: a temporarily unavailable provider (e.g. Ollama not
  // running) must not overwrite the user's saved choice.
  useEffect(() => {
    if (!isLoadingModels && availableModels.length > 0) {
      const validModel = getValidModel();
      if (validModel !== selectedModel) {
        setSelectedModel(validModel);
        if (validModel) {
          const modelInfo =
            availableModels.find(
              (m) =>
                m.model === validModel &&
                m.provider === multiProviderSettings.currentModelProvider
            ) || availableModels.find((m) => m.model === validModel);
          multiProviderSettings.currentModel = validModel;
          if (modelInfo) {
            multiProviderSettings.currentModelProvider = modelInfo.provider;
          }
        }
      }
    }
  }, [availableModels, isLoadingModels, selectedModel]);

  // Handle block drop
  const handleBlockDrop = async (uid: string, event: DragEvent) => {
    try {
      // Validate UID
      if (!uid || typeof uid !== 'string' || uid.length < 6 || uid.length > 20) {
        console.error("Invalid block UID:", uid);
        return;
      }

      const roamAPI = typeof window !== 'undefined' ? (window as any).roamAlphaAPI : null;
      const canQueryRoam = !!(roamAPI && typeof roamAPI.pull === 'function');

      if (!canQueryRoam) {
        console.error("Roam API unavailable");
        return;
      }

      // Try multiple methods to get block content
      let blockContent: string | null = null;
      let blockFound = false;

      // Method 1: Try direct query first (more reliable)
      try {
        const queryResult = roamAPI.q(`[:find ?s :in $ ?u :where [?b :block/uid ?u] [?b :block/string ?s]]`, uid);
        if (queryResult && queryResult.length > 0 && queryResult[0].length > 0) {
          blockContent = queryResult[0][0];
          blockFound = true;
        }
      } catch (queryError) {
        // Query method failed, try next method
      }

      // Method 2: Fallback to pull API if query failed
      if (!blockFound) {
        try {
          const blockData = await RoamQuery.getBlock(uid);
          if (blockData && blockData.string) {
            blockContent = blockData.string;
            blockFound = true;
          }
        } catch (pullError) {
          // Pull API method failed, try next method
        }
      }

      // Method 3: Try to find the block in the DOM as last resort
      if (!blockFound) {
        try {
          const blockElement = document.querySelector(`[data-uid="${uid}"]`);
          if (blockElement) {
            const textElement = blockElement.querySelector('.roam-block') ||
                              blockElement.querySelector('.rm-block-text') ||
                              blockElement;
            if (textElement && textElement.textContent) {
              blockContent = textElement.textContent.trim();
              blockFound = true;
            }
          }
        } catch (domError) {
          // DOM method failed
        }
      }

      // If still not found, use fallback preview
      if (!blockFound || !blockContent) {
        console.warn("Could not fetch block data for:", uid, "- using fallback");
        blockContent = `[[Block: ${uid}]]`;
      }

      // Create preview text
      const preview = RoamQuery.formatBlockPreview(
        blockContent,
        CONTENT_LIMITS.BLOCK_PREVIEW
      );

      // Insert the reference chip at drop position
      if (editor) {
        // Get the drop position
        const coords = { left: event.clientX, top: event.clientY };
        const pos = editor.view.posAtCoords(coords);

        if (pos) {
          editor.commands.setTextSelection(pos.pos);
        }

        // Insert the reference chip (which already includes focus and space)
        insertReferenceChip(editor, uid, preview);

        // Ensure the editor remains focused and cursor is visible
        setTimeout(() => {
          if (editor && editor.view && editor.view.dom) {
            editor.commands.focus();
            // Trigger a content change to ensure the editor is properly updated
            const serializedContent = updateSerializedContent();
            if (onChange) {
              onChange(serializedContent);
            }
            // Update content version to trigger canSend recalculation
            setEditorContentVersion((prev) => prev + 1);
          }
        }, 50);
      }
    } catch (error) {
      console.error("Error handling block drop:", error);
    }
  };

  // Initialize editor with references from text
  const initializeWithReferences = useCallback(
    async (text: string) => {
      if (!editor) return;

      setIsInitializing(true);

      try {
        const references = parseReferencesFromText(text);

        if (references.length === 0) {
          editor.commands.setContent(text);
        } else {
          // Build the content with reference chips
          let currentText = text;
          const sortedReferences = references.sort(
            (a, b) => currentText.indexOf(a.text) - currentText.indexOf(b.text)
          );

          // Clear the editor first
          editor.commands.clearContent();

          // Process text parts and references in order
          let lastIndex = 0;

          for (const ref of sortedReferences) {
            const refIndex = currentText.indexOf(ref.text, lastIndex);

            // Add text before the reference
            if (refIndex > lastIndex) {
              const textBefore = currentText.slice(lastIndex, refIndex);
              if (textBefore) {
                editor.commands.insertContent(textBefore);
              }
            }

            // Add the reference chip
            try {
              const blockData = await RoamQuery.getBlock(ref.uid);
              const preview = blockData
                ? RoamQuery.formatBlockPreview(
                    blockData.string,
                    CONTENT_LIMITS.BLOCK_PREVIEW
                  )
                : `Block ${ref.uid}`;

              insertReferenceChip(editor, ref.uid, preview);
            } catch (error) {
              console.error("Error loading reference:", ref.uid, error);
              // Fallback to text
              editor.commands.insertContent(`[Block ${ref.uid}]`);
            }

            lastIndex = refIndex + ref.text.length;
          }

          // Add any remaining text after the last reference
          if (lastIndex < currentText.length) {
            const textAfter = currentText.slice(lastIndex);
            if (textAfter) {
              editor.commands.insertContent(textAfter);
            }
          }
        }

        updateSerializedContent();
      } finally {
        setIsInitializing(false);
        // Trigger canSend recalculation after initialization
        setEditorContentVersion((prev) => prev + 1);
      }
    },
    [editor, updateSerializedContent]
  );

  // Handle controlled value changes (e.g., when widget reopens)
  useEffect(() => {
    if (editor && controlledValue !== undefined) {
      // Always update if controlled value is different from current editor content
      const currentSerializedContent =
        serializedContentRef.current || updateSerializedContent();
      if (currentSerializedContent !== controlledValue) {
        initializeWithReferences(controlledValue);
      }
    }
  }, [editor, controlledValue, initializeWithReferences, updateSerializedContent]);

  useImperativeHandle(
    ref,
    () => ({
      clear: (options?: { preserveMentionedPageContext?: boolean }) => {
        if (!editor) return;
        const preserveMentionedPageContext =
          options?.preserveMentionedPageContext ?? false;
        editor.commands.clearContent();
        serializedContentRef.current = "";
        setMentionedPageUid(null);
        setMentionedPageTitle(null);
        if (!preserveMentionedPageContext && onMentionedPageChange) {
          onMentionedPageChange(null, null);
        }
        if (onChange) {
          onChange("");
        }
        setEditorContentVersion((prev) => prev + 1);
      },
      setContent: async (value: string) => {
        if (!editor) return;
        await initializeWithReferences(value);
        if (onChange) {
          onChange(serializedContentRef.current || value);
        }
      },
      updateContent: async (updater: (current: string) => string) => {
        if (!editor) return;
        const currentValue = serializedContentRef.current || updateSerializedContent();
        const nextValue = updater(currentValue);
        if (nextValue === currentValue) {
          return;
        }
        await initializeWithReferences(nextValue);
        if (onChange) {
          onChange(serializedContentRef.current || nextValue);
        }
      },
      getSerializedContent: () => serializedContentRef.current || "",
    }),
    [editor, initializeWithReferences, onChange, updateSerializedContent]
  );

  // Handle content changes
  const handleContentChange = (text: string) => {
    const serializedContent = updateSerializedContent();

    if (onChange && !isComposing && !isInitializing) {
      onChange(serializedContent);
    }

    // Get cursor position for bracket context
    const cursorPos = editor?.state.selection.from || 0;

    // Check for @ symbol context (universal search)
    updateAtSymbolContext(text, cursorPos);

    // Check for prompt command
    // Don't show prompt menu if we're in @ search context (e.g., "@roam/css")
    const commandInfo = parsePromptCommand(text, cursorPos);

    if (commandInfo.isCommand && !commandInfo.isInAtContext) {
      const newFilter = commandInfo.filter || "";
      const filtered = filterPrompts(newFilter);

      setPromptFilter(newFilter);
      setFilteredPrompts(filtered);
      setSelectedPromptIndex(0);

      if (!showPromptMenu) {
        setShowPromptMenu(true);
        setPromptMenuPosition(calculateMenuPosition());
      }
    } else {
      if (showPromptMenu) {
        closePromptMenu();
      }
    }

    // Handle date patterns
    if (!isComposing) {
      handleDateChange(text);
    }
  };

  // Prompt menu utility functions
  const parsePromptCommand = (inputValue: string, cursorPos: number) => {
    const match = inputValue.match(/\/([^\/\s]*)$/);
    if (match && match.index !== undefined) {
      // Check if the / is within an @ search context
      // Look backwards from the / position to see if there's an @ symbol before it
      // Allow spaces in @ context (e.g., "@roam/css" or "@november 2")
      let isInAtContext = false;
      const slashPos = match.index;
      
      for (let i = slashPos - 1; i >= 0; i--) {
        if (inputValue[i] === "@") {
          // Check if this @ symbol is at word boundary (start of line or after space/newline)
          if (i === 0 || inputValue[i - 1] === " " || inputValue[i - 1] === "\n") {
            isInAtContext = true;
            break;
          }
        }
        // Only stop on newline, not on space (allow spaces in @ context like "@roam/css")
        if (inputValue[i] === "\n") {
          break;
        }
      }
      
      return {
        isCommand: true,
        filter: match[1] || "",
        startIndex: match.index,
        isInAtContext,
      };
    }
    return { isCommand: false, isInAtContext: false };
  };

  const filterPrompts = (filter: string) => {
    // Skills are pages the user edits, so read them fresh each time
    const skills: PromptTemplate[] = onRunSkill
      ? listSkills().map((skill) => ({
          id: `${SKILL_ID_PREFIX}${skill.title}`,
          title: skill.name,
          description: skill.description || "Your skill",
          prompt: "",
          category: "skill",
          icon: "lightning",
          color: "#D9822B",
          requiresContext: false,
        }))
      : [];
    const pool = [...skills, ...allTemplates];
    if (!filter) return pool;

    return pool.filter(
      (template) =>
        template.title.toLowerCase().includes(filter.toLowerCase()) ||
        template.description.toLowerCase().includes(filter.toLowerCase()) ||
        template.category.toLowerCase().includes(filter.toLowerCase())
    );
  };

  const calculateMenuPosition = () => {
    if (!editor?.view?.dom) {
      return { top: 0, left: 0 };
    }

    const editorRect = (editor.view.dom as HTMLElement).getBoundingClientRect();
    const gapBetweenMenuAndInput = 16; // Distance between menu bottom and input top

    return {
      top: editorRect.top - gapBetweenMenuAndInput, // Menu bottom will be 16px above input top
      left: editorRect.left,
    };
  };

  // Universal search functions for @ symbol triggered search
  const closeUniversalSearch = () => {
    setShowUniversalSearch(false);
    setUniversalSearchResults([]);
    setSelectedUniversalIndex(0);
    setUniversalSearchTerm("");
    setUniversalSearchLoading(false);
  };

  const searchUniversal = async (searchTerm: string) => {
    try {
      // Check cache first
      const cacheKey = searchTerm.toLowerCase().trim();
      if (searchCache.current.has(cacheKey)) {
        const cachedResults = searchCache.current.get(cacheKey)!;
        setUniversalSearchResults(cachedResults);
        setSelectedUniversalIndex(0);
        setUniversalSearchLoading(false);
        return;
      }

      setUniversalSearchLoading(true);
      const response = await RoamService.universalSearch(searchTerm, 10);

      // Cache the results (limit cache size to prevent memory issues)
      if (searchCache.current.size > 50) {
        // Remove oldest entries
        const firstKey = searchCache.current.keys().next().value;
        if (firstKey !== undefined) {
          searchCache.current.delete(firstKey);
        }
      }
      searchCache.current.set(cacheKey, response.results);

      setUniversalSearchResults(response.results);
      setSelectedUniversalIndex(0);
    } catch (error) {
      console.error("Error in universal search:", error);
      setUniversalSearchResults([]);
    } finally {
      setUniversalSearchLoading(false);
    }
  };

  // Debounced search function to prevent excessive API calls
  const debouncedSearchUniversal = useCallback((searchTerm: string) => {
    // Clear existing timeout
    if (debounceTimeoutRef.current) {
      window.clearTimeout(debounceTimeoutRef.current);
    }

    // Set loading state immediately for better UX
    setUniversalSearchLoading(true);

    // Set new timeout
    debounceTimeoutRef.current = setTimeout(() => {
      searchUniversal(searchTerm);
    }, 300); // 300ms debounce delay
  }, []);

  // Cleanup timeout on unmount
  useEffect(() => {
    return () => {
      if (debounceTimeoutRef.current) {
        window.clearTimeout(debounceTimeoutRef.current);
      }
    };
  }, []);

  const calculateUniversalSearchPosition = () => {
    if (!editor?.view?.dom) {
      return { top: 0, left: 0 };
    }

    const editorRect = (editor.view.dom as HTMLElement).getBoundingClientRect();

    // Align bottom with prompt template's bottom
    // Prompt template starts at editorRect.top - 320 and has max height of 300px
    // So its bottom is at editorRect.top - 320 + 300 = editorRect.top - 20
    return {
      top: editorRect.top - 20,
      left: editorRect.left,
    };
  };

  // src/components/ChatInput.tsx

  const insertUniversalSearchResult = (result: UniversalSearchResult) => {
    if (!editor) {
      return;
    }

    const searchTermWithAt = `@${universalSearchTerm}`;

    const { state } = editor;
    const { selection } = state;
    let start = -1;
    let end = -1;

    state.doc.nodesBetween(0, selection.from, (node, pos) => {
      if (node.isText) {
        const text = node.text || "";
        const index = text.lastIndexOf(searchTermWithAt);
        if (index !== -1) {
          start = pos + index;
          end = start + searchTermWithAt.length;
        }
      }
      return start === -1;
    });

    if (start === -1) {
      console.error(
        "Unable to locate search term in document: ",
        searchTermWithAt
      );
      return;
    }

    editor
      .chain()
      .focus()
      .setTextSelection({ from: start, to: end })
      .deleteSelection()
      .insertContent({
        type: "referenceChip",
        attrs: {
          uid: result.uid,
          preview:
            result.type === "page" || result.type === "daily-note"
              ? result.title || result.preview
              : result.preview,
          type:
            result.type === "page" || result.type === "daily-note"
              ? "page"
              : "block",
        },
      })
      .insertContent(" ")
      .run();

    // Track mentioned page for context override (only for pages, not blocks)
    if (result.type === "page" || result.type === "daily-note") {
      const uid = result.uid;
      const title = result.title || result.preview;
      setMentionedPageUid(uid);
      setMentionedPageTitle(title);

      // Notify parent component about mentioned page change
      if (onMentionedPageChange) {
        onMentionedPageChange(uid, title);
      }
    }

    // Update React state as before
    closeUniversalSearch();
    const serializedContent = updateSerializedContent();
    if (onChange) {
      onChange(serializedContent);
    }
    setEditorContentVersion((prev) => prev + 1);
  };

  // Check for @ symbol context in text
  const updateAtSymbolContext = (text: string, cursorPos: number) => {
    // Look backwards to find @ symbol
    // Allow spaces within the search term (e.g., "@november 2")
    // Only stop at newline or when we find a @ at word boundary
    let atSymbolPos = -1;

    for (let i = cursorPos - 1; i >= 0; i--) {
      if (text[i] === "@") {
        // Check if this @ symbol is at word boundary (start of line or after space/newline)
        if (i === 0 || text[i - 1] === " " || text[i - 1] === "\n") {
          atSymbolPos = i;
          break;
        }
      }
      // Only stop on newline, not on space (allow spaces in search term like "@november 2")
      if (text[i] === "\n") {
        break;
      }
    }

    // Check if we're in a valid @ context
    const isInAtContext = atSymbolPos !== -1;

    if (isInAtContext) {
      // Extract the current search term (everything after @ excluding newlines)
      const searchStart = atSymbolPos + 1;
      let currentSearchTerm = text.substring(searchStart, cursorPos);

      // Remove newlines but preserve spaces (for date searches like "november 2")
      currentSearchTerm = currentSearchTerm.replace(/\n/g, "");
      const trimmedSearchTerm = currentSearchTerm.trim();

      // Context start position tracked implicitly via term updates

      // Use trimmed version for comparison but keep original for context
      if (trimmedSearchTerm !== universalSearchTerm) {
        setUniversalSearchTerm(trimmedSearchTerm);

        if (trimmedSearchTerm.length > 0) {
          debouncedSearchUniversal(trimmedSearchTerm);
        } else {
          // Show empty search state for @ with no search term
          setUniversalSearchResults([]);
          setUniversalSearchLoading(false);
        }

        if (!showUniversalSearch) {
          setShowUniversalSearch(true);
          setUniversalSearchPosition(calculateUniversalSearchPosition());
        }
      }
    } else {
      if (showUniversalSearch) {
        closeUniversalSearch();
      }
    }
  };

  // Handle date changes
  const handleDateChange = async (text: string) => {
    if (isComposing || !onDateSelect) return;

    const datePattern = /\[(\d{4}-\d{2}-\d{2})\]/;
    const match = text.match(datePattern);

    if (match) {
      const dateString = match[1];
      try {
        const { RoamService } = await import("../services/roamService");
        const dateNotes = await RoamService.getNotesFromDate(dateString);
        let notesContent = "";

        if (dateNotes && dateNotes.blocks.length > 0) {
          notesContent = RoamService.formatBlocksForAI(dateNotes.blocks, 0);
        }

        onDateSelect(dateString, notesContent);
      } catch (error) {
        console.error("Error fetching date notes:", error);
        onDateSelect(dateString, "");
      }
    }
  };

  // Handle keyboard events
  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (!editor) return;

      // Handle universal search navigation
      if (showUniversalSearch && universalSearchResults.length > 0) {
        switch (event.key) {
          case "ArrowDown":
            event.preventDefault();
            setSelectedUniversalIndex((prev) =>
              prev < universalSearchResults.length - 1 ? prev + 1 : 0
            );
            return;
          case "ArrowUp":
            event.preventDefault();
            setSelectedUniversalIndex((prev) =>
              prev > 0 ? prev - 1 : universalSearchResults.length - 1
            );
            return;
          case "Escape":
            event.preventDefault();
            closeUniversalSearch();
            return;
        }
      }

      // Handle prompt menu navigation
      if (showPromptMenu) {
        switch (event.key) {
          case "ArrowDown":
            event.preventDefault();
            setSelectedPromptIndex((prev) =>
              prev < filteredPrompts.length - 1 ? prev + 1 : 0
            );
            return;
          case "ArrowUp":
            event.preventDefault();
            setSelectedPromptIndex((prev) =>
              prev > 0 ? prev - 1 : filteredPrompts.length - 1
            );
            return;
          case "Enter":
            event.preventDefault();
            if (filteredPrompts[selectedPromptIndex]) {
              handlePromptSelectRef.current?.(filteredPrompts[selectedPromptIndex]);
            }
            return;
          case "Escape":
            event.preventDefault();
            closePromptMenu();
            return;
        }
      }

      // Handle send message
      if (event.key === "Enter" && !event.shiftKey && !isComposing) {
        event.preventDefault();
        handleSendRef.current();
      }
    },
    [
      editor,
      showPromptMenu,
      filteredPrompts,
      selectedPromptIndex,
      showUniversalSearch,
      universalSearchResults,
      selectedUniversalIndex,
      isComposing,
      allTemplates,
    ]
  );

  // Add keyboard event listener and focus management
  useEffect(() => {
    if (editor?.view?.dom) {
      const dom = editor.view.dom as HTMLElement;
      dom.addEventListener("keydown", handleKeyDown);

      // Add focus and blur event listeners to manage caret visibility
      const handleFocus = () => {
        // Ensure caret is visible and force a reflow
        dom.style.caretColor = "var(--rc-text, #393a3d)";
        // Force cursor visibility by briefly setting selection
        setTimeout(() => {
          if (editor && editor.view) {
            const { selection } = editor.state;
            editor.view.dispatch(editor.state.tr.setSelection(selection));
          }
        }, 0);
      };

      const handleBlur = () => {
        // Keep caret color but allow natural blur behavior
      };

      // Add mouse events to ensure cursor is visible after clicks
      const handleMouseDown = () => {
        setTimeout(() => {
          if (editor && editor.view) {
            dom.style.caretColor = "var(--rc-text, #393a3d)";
          }
        }, 0);
      };

      dom.addEventListener("focus", handleFocus);
      dom.addEventListener("blur", handleBlur);
      dom.addEventListener("mousedown", handleMouseDown);

      return () => {
        dom.removeEventListener("keydown", handleKeyDown);
        dom.removeEventListener("focus", handleFocus);
        dom.removeEventListener("blur", handleBlur);
        dom.removeEventListener("mousedown", handleMouseDown);
      };
    }
  }, [editor, handleKeyDown]);

  // Handle send
  const handleSend = () => {
    if (!editor) return;

    const text = editor.getText().trim();
    const serializedContent = updateSerializedContent();

    if (
      (text ||
        serializedContent.includes("((") ||
        serializedContent.includes("[[")) &&
      !disabled
    ) {
      // Send the editor JSON for processing references
      const editorJSON = editor.getJSON();
      onSend(editorJSON as any);
      editor.commands.clearContent();
      serializedContentRef.current = "";
      if (onChange) {
        onChange("");
      }
      // Update content version to trigger canSend recalculation
      setEditorContentVersion((prev) => prev + 1);
    }
  };
  handleSendRef.current = handleSend;

  // Handle model change
  const handleModelChange = (newModel: string, newProvider?: string) => {
    setSelectedModel(newModel);
    saveCurrentModel(newModel, newProvider);

    if (onModelChange) {
      onModelChange(newModel);
    }
  };

  const canSend = useMemo(() => {
    if (!editor || disabled || isLoading) return false;
    return hasDraftContent;
  }, [editor, disabled, isLoading, hasDraftContent]);

  // Handle composition events
  const handleCompositionStart = () => {
    setIsComposing(true);
  };

  const handleCompositionEnd = () => {
    setIsComposing(false);
    if (editor && onChange) {
      const serializedContent = updateSerializedContent();
      onChange(serializedContent);
    }
  };

  // Handle editor container click to ensure cursor activation
  const handleEditorContainerClick = (event: React.MouseEvent) => {
    if (editor && editor.view) {
      // Check if we clicked in an empty area or need to focus
      const target = event.target as HTMLElement;

      // If we clicked on the container but not on the editor content, focus the editor
      if (
        target.classList.contains("rr-copilot-editor-container") ||
        (target.closest(".rr-copilot-editor-container") &&
          !target.closest(".ProseMirror"))
      ) {
        event.preventDefault();
        editor.commands.focus();
      }
    }
  };

  // Calculate selector width for ModelSelector
  // Check if user has specified context through input
  const hasUserSpecifiedContext = useMemo(() => {
    if (!editor) return hasConversationSpecificContext;

    // Check if there are reference chips in the input
    const serializedContent = serializedContentRef.current || "";
    const hasReferences = serializedContent.includes("((") || serializedContent.includes("[[");

    // Check if @ symbol universal search is active
    const hasActiveSearch = showUniversalSearch && universalSearchTerm.length > 0;

    // Check if user has mentioned a page with @
    const hasMentionedPage = mentionedPageUid !== null;

    // If this conversation already has specific context, keep hiding preview
    return hasReferences || hasActiveSearch || hasMentionedPage || hasConversationSpecificContext;
  }, [editor, editorContentVersion, showUniversalSearch, universalSearchTerm, mentionedPageUid, hasConversationSpecificContext]);

  return (
    <div
      className="rr-copilot-input-container"
      style={{ position: "relative" }}
    >
      {/* Compact context chips right above the input box - hide when user specifies context */}
      {!hasUserSpecifiedContext && (
        <div
          style={{
            display: "flex",
            gap: 8,
            padding: "0 0 6px 0",
            flexWrap: "wrap",
          }}
        >
          <ContextPreview
            context={context || null}
            onExcludeBlock={onExcludeContextBlock}
            isContextLocked={isContextLocked}
          />
        </div>
      )}
      <div className="rr-copilot-input-box">
        <div
          className="rr-copilot-editor-container"
          onCompositionStart={handleCompositionStart}
          onCompositionEnd={handleCompositionEnd}
          onClick={handleEditorContainerClick}
        >
          <EditorContent editor={editor} />
        </div>

        <div className="rr-copilot-input-toolbar">
          {!isLoadingModels && availableModels.length === 0 ? (
            <div className="rr-copilot-setup-hint" role="note">
              <span className="rr-copilot-setup-hint__title">No model available</span>
              <span className="rr-copilot-setup-hint__body">
                {messages.length === 0
                  ? "Finish the setup above to choose a model."
                  : "Add an API key in Settings → Roam Depot → Roam Copilot, or start Ollama."}
              </span>
            </div>
          ) : (
            <>
              <div className="rr-copilot-model-selector-wrapper">
                <ModelSelector
                  value={selectedModel}
                  onChange={handleModelChange}
                  options={availableModels}
                  disabled={disabled}
                  isLoading={isLoadingModels}
                />
              </div>

              <div
                className="rr-copilot-context-capacity"
                aria-label={`Thread context: ${threadContextUsage.fullPercentLabel}% full, ${threadContextUsage.usedTokens.toLocaleString()} of ${threadContextUsage.maxTokens.toLocaleString()} prompt tokens sent`}
                tabIndex={0}
                style={{
                  "--rr-context-full": `${threadContextUsage.fullPercent}%`,
                } as React.CSSProperties}
              >
                <span className="rr-copilot-context-capacity__ring" />
                <span className="rr-copilot-context-capacity__tooltip" role="tooltip">
                  <span className="rr-copilot-context-capacity__tooltip-muted">
                    Thread context:
                  </span>
                  <span className="rr-copilot-context-capacity__tooltip-muted">
                    {threadContextUsage.fullPercentLabel}% full
                  </span>
                  <span className="rr-copilot-context-capacity__tooltip-strong">
                    {formatCompactTokens(threadContextUsage.usedTokens)} /{" "}
                    {formatCompactTokens(threadContextUsage.maxTokens)} tokens sent
                  </span>
                </span>
              </div>
            </>
          )}

          <div className="rr-copilot-input-actions">
            {isLoading ? (
              <button
                className="rr-copilot-cancel-button"
                onClick={onCancel}
                disabled={!onCancel}
                type="button"
                title="Cancel request"
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
              >
                <rect
                  x="4"
                  y="4"
                  width="8"
                  height="8"
                  rx="1"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  fill="currentColor"
                />
              </svg>
              </button>
            ) : (
              <button
                className={`rr-copilot-send-button ${
                  canSend ? "active" : "inactive"
                }`}
                onClick={handleSend}
                disabled={!canSend}
                type="button"
                title="Send message"
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  d="M8 2L8 14M8 2L3 7M8 2L13 7"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                </svg>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Prompt Menu */}
      <PromptMenu
        isVisible={showPromptMenu}
        prompts={filteredPrompts}
        selectedIndex={selectedPromptIndex}
        onSelect={handlePromptSelect}
        onClose={closePromptMenu}
        position={promptMenuPosition}
        filter={promptFilter}
      />

      {/* Universal Search Dropdown */}
      <UniversalSearchDropdown
        isVisible={showUniversalSearch}
        results={universalSearchResults}
        selectedIndex={selectedUniversalIndex}
        onSelect={insertUniversalSearchResult}
        onClose={closeUniversalSearch}
        position={universalSearchPosition}
        searchTerm={universalSearchTerm}
        isLoading={universalSearchLoading}
      />
    </div>
  );
});

ChatInput.displayName = "ChatInput";
