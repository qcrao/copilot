// src/commands.ts
import {
  BLOCK_ACTIONS,
  BlockAction,
  buildBlockRequest,
  getBlockText,
  multiBlockTarget,
  requestCopilotRun,
  requestSkillPicker,
} from "./services/blockActions";
import { AIService, graphToolsEnabledFor } from "./services/aiService";
import { multiProviderSettings } from "./settings";
import { convertSkillPagesToCodeBlock } from "./services/skills";

export const loadRoamExtensionCommands = async (
  extensionAPI: any,
  toggleCopilot: () => void,
  openCopilot: () => void,
  closeCopilot: () => void,
  toggleFloating: () => void
) => {
  extensionAPI.ui.commandPalette.addCommand({
    label: "Toggle Roam Copilot",
    callback: () => {
      toggleCopilot();
    },
  });

  extensionAPI.ui.commandPalette.addCommand({
    label: "Open Roam Copilot",
    callback: () => {
      openCopilot();
    },
  });

  extensionAPI.ui.commandPalette.addCommand({
    label: "Close Roam Copilot",
    callback: () => {
      closeCopilot();
    },
  });

  extensionAPI.ui.commandPalette.addCommand({
    label: "Roam Copilot: Switch between sidebar and floating window",
    callback: toggleFloating,
  });

  extensionAPI.ui.commandPalette.addCommand({
    label: "Roam Copilot: Convert skill pages to one code block",
    callback: async () => {
      try {
        const titles = await convertSkillPagesToCodeBlock();
        window.alert(
          titles.length
            ? `Converted ${titles.length} skill page(s):\n${titles.join("\n")}`
            : "All skill pages already use one code block."
        );
      } catch (error) {
        console.error("Could not convert skill pages:", error);
        window.alert("Could not convert skill pages. See the console for details.");
      }
    },
  });
};
const blockMenuLabel = (label: string) => `Copilot: ${label}`;
const RUN_SKILL_LABEL = "Run skill…";

/**
 * Add Copilot actions to the block context menu and the command palette.
 * Returns a cleanup function for the context menu items (palette commands are
 * removed by Roam with the extension).
 */
export const loadBlockActionCommands = (
  extensionAPI: any,
  openCopilot: () => void
): (() => void) => {
  const run = async (action: BlockAction, uid: string | undefined) => {
    if (!uid) return;
    // Same provider resolution as the send path, so a custom endpoint or Ollama
    // model named like "gpt-*" isn't mistaken for a tool-capable provider
    const model = multiProviderSettings.currentModel;
    const provider = model ? await AIService.getProviderForModel(model).catch(() => null) : null;
    const request = buildBlockRequest(action, uid, graphToolsEnabledFor(provider?.provider?.id));
    if (!request) return;
    openCopilot();
    requestCopilotRun(request);
  };

  const contextMenu = (window as any).roamAlphaAPI?.ui?.blockContextMenu;
  for (const action of BLOCK_ACTIONS) {
    try {
      contextMenu?.addCommand({
        label: blockMenuLabel(action.label),
        callback: (props: any) => run(action, props?.["block-uid"]),
      });
    } catch (error) {
      console.warn("Could not add block context menu item:", error);
    }

    extensionAPI.ui.commandPalette.addCommand({
      label: `${blockMenuLabel(action.label)} (focused block)`,
      callback: () => {
        const focused = (window as any).roamAlphaAPI?.ui?.getFocusedBlock?.();
        run(action, focused?.["block-uid"]);
      },
    });
  }

  // "Run skill…": open the skill menu with the block as the skill's target
  const pickSkill = (uid: string | undefined) => {
    const text = uid ? getBlockText(uid) : null;
    openCopilot();
    requestSkillPicker(uid && text?.trim() ? { uid, text } : null);
  };
  try {
    contextMenu?.addCommand({
      label: blockMenuLabel(RUN_SKILL_LABEL),
      callback: (props: any) => pickSkill(props?.["block-uid"]),
    });
  } catch (error) {
    console.warn("Could not add block context menu item:", error);
  }
  // Several blocks selected (shift-click or drag): Roam's multi-select menu
  const multiMenu = (window as any).roamAlphaAPI?.ui?.msContextMenu;
  try {
    multiMenu?.addCommand({
      label: blockMenuLabel(RUN_SKILL_LABEL),
      callback: (props: any) => {
        const fromProps: string[] = Array.isArray(props?.blocks)
          ? props.blocks.map((b: any) => b?.["block-uid"]).filter(Boolean)
          : [];
        const uids = fromProps.length
          ? fromProps
          : (window as any).roamAlphaAPI?.ui?.individualMultiselect?.getSelectedUids?.() || [];
        openCopilot();
        requestSkillPicker(multiBlockTarget(uids));
      },
    });
  } catch (error) {
    console.warn("Could not add multi-select menu item:", error);
  }
  extensionAPI.ui.commandPalette.addCommand({
    label: `${blockMenuLabel(RUN_SKILL_LABEL)} (focused block)`,
    callback: () => pickSkill((window as any).roamAlphaAPI?.ui?.getFocusedBlock?.()?.["block-uid"]),
  });

  return () => {
    try {
      contextMenu?.removeCommand({ label: blockMenuLabel(RUN_SKILL_LABEL) });
      multiMenu?.removeCommand({ label: blockMenuLabel(RUN_SKILL_LABEL) });
    } catch {
      // Menu item already gone
    }
    for (const action of BLOCK_ACTIONS) {
      try {
        contextMenu?.removeCommand({ label: blockMenuLabel(action.label) });
      } catch {
        // Menu item already gone
      }
    }
  };
};
