// src/services/copilotPages.ts
// Helpers for the pages Copilot keeps in the user's graph under "Copilot/"
// (skills and memory). These pages are plain Roam outlines the user can edit.
import { roamPull } from "../utils/roamPull";

export const COPILOT_NAMESPACE = "Copilot/";

export interface OutlineNode {
  uid: string;
  text: string;
  children: OutlineNode[];
}

const TREE_SELECTOR =
  "[:block/uid :block/string :block/order {:block/children ...}]";

function toNodes(children: any[] | undefined): OutlineNode[] {
  if (!Array.isArray(children)) return [];
  return [...children]
    .sort((a, b) => (a[":block/order"] ?? 0) - (b[":block/order"] ?? 0))
    .map((child) => ({
      uid: child[":block/uid"] || "",
      text: typeof child[":block/string"] === "string" ? child[":block/string"] : "",
      children: toNodes(child[":block/children"]),
    }));
}

export function getPageUid(title: string): string | null {
  try {
    const rows = window.roamAlphaAPI.q(
      "[:find ?u :in $ ?t :where [?p :node/title ?t] [?p :block/uid ?u]]",
      title
    );
    return typeof rows?.[0]?.[0] === "string" ? rows[0][0] : null;
  } catch {
    return null;
  }
}

/** The page's top-level blocks with their children, in order. */
export function readPageTree(title: string): OutlineNode[] {
  try {
    const entity = roamPull(TREE_SELECTOR, [":node/title", title]);
    return toNodes(entity?.[":block/children"]);
  } catch (error) {
    console.warn(`Could not read [[${title}]]:`, error);
    return [];
  }
}

/** Markdown outline ("- text", two spaces per level), skipping empty blocks. */
export function outlineText(nodes: OutlineNode[], level = 0): string {
  return nodes
    .flatMap((node) => {
      const own = node.text.trim() ? [`${"  ".repeat(level)}- ${node.text.trim()}`] : [];
      const kids = outlineText(node.children, node.text.trim() ? level + 1 : level);
      return kids ? [...own, kids] : own;
    })
    .join("\n");
}

export async function openPage(title: string): Promise<void> {
  const uid = getPageUid(title);
  if (!uid) return;
  await (window as any).roamAlphaAPI.ui.mainWindow.openPage({ page: { uid } });
}
