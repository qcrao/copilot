// src/commands.ts
import {
  BLOCK_ACTIONS,
  BlockAction,
  buildBlockRequest,
  requestCopilotRun,
} from "./services/blockActions";
import { AIService, graphToolsEnabledFor } from "./services/aiService";
import { multiProviderSettings } from "./settings";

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
};
const blockMenuLabel = (label: string) => `Copilot: ${label}`;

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

  return () => {
    for (const action of BLOCK_ACTIONS) {
      try {
        contextMenu?.removeCommand({ label: blockMenuLabel(action.label) });
      } catch {
        // Menu item already gone
      }
    }
  };
};
