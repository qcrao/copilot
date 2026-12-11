// src/services/memory.ts
// Long-term memory lives on the Roam page "Copilot/Memory", one fact per
// top-level block. Copilot reads it into the system prompt; it can only
// propose new facts (propose_memory), which the user applies on a card. The
// user edits or deletes facts directly on the page.
import { jsonSchema, tool, ToolSet } from "ai";
import { multiProviderSettings } from "../settings";
import { COPILOT_NAMESPACE, getPageUid, outlineText, readPageTree } from "./copilotPages";
import { proposeAddBlocks, WriteToolOutput } from "./writeTools";

export const MEMORY_PAGE = `${COPILOT_NAMESPACE}Memory`;

/** Keep the prompt bounded even if the page grows large. */
const MAX_MEMORY_CHARS = 4000;
const MAX_FACT_CHARS = 300;

export const memoryEnabled = () => multiProviderSettings.memory !== false;

export function readMemory(): { text: string; count: number } {
  const nodes = readPageTree(MEMORY_PAGE).filter((node) => node.text.trim() || node.children.length);
  let text = outlineText(nodes);
  if (text.length > MAX_MEMORY_CHARS) text = `${text.slice(0, MAX_MEMORY_CHARS)}\n- …`;
  return { text, count: nodes.length };
}

/** The remembered facts (top-level blocks), for the home screen list. */
export function listMemoryFacts(): Array<{ uid: string; text: string }> {
  return readPageTree(MEMORY_PAGE)
    .filter((node) => node.text.trim())
    .map((node) => ({ uid: node.uid, text: node.text.trim() }));
}

/** Add a fact the user typed on the home screen (their own action, no card). */
export async function addMemoryFact(fact: string): Promise<void> {
  const text = fact.replace(/\s+/g, " ").trim();
  if (!text) return;
  const api = window.roamAlphaAPI;
  let pageUid = getPageUid(MEMORY_PAGE);
  if (!pageUid) {
    pageUid = api.util.generateUID();
    await api.createPage({ page: { title: MEMORY_PAGE, uid: pageUid } });
  }
  await api.createBlock({
    location: { "parent-uid": pageUid, order: "last" as any },
    block: { string: text, uid: api.util.generateUID() },
  });
}

/** Forget a fact: deletes its block (and anything nested under it). */
export async function deleteMemoryFact(uid: string): Promise<void> {
  await window.roamAlphaAPI.deleteBlock({ block: { uid } });
}

export function getMemoryGuidance(canPropose: boolean): string {
  if (!memoryEnabled()) return "";
  const { text } = readMemory();
  const known = text
    ? `\n\n**WHAT YOU KNOW ABOUT THE USER** (from [[${MEMORY_PAGE}]], which they can edit):\n${text}\n` +
      `Use this quietly to tailor answers; don't recite it. If a note contradicts the user's message, trust the message.`
    : "";
  const howToRemember = canPropose
    ? `\n\n**REMEMBERING:**\n` +
      `- When the user tells you something lasting about themselves (preferences, role, ongoing projects, how they like answers) ` +
      `or asks you to remember something, call propose_memory with one short fact.\n` +
      `- Don't store one-off details, secrets, or anything already in the list above or proposed earlier in this chat, even if you would word it differently.\n` +
      `- It only creates a card; the user decides whether to save it.`
    : "";
  return known + howToRemember;
}

const toModelOutput = ({ output }: { output: WriteToolOutput }) => ({
  type: "text" as const,
  value: output.text,
});

export function createMemoryTools(): ToolSet {
  if (!memoryEnabled()) return {};
  return {
    propose_memory: tool({
      description:
        `Propose saving one lasting fact about the user to their memory page [[${MEMORY_PAGE}]]. ` +
        "Nothing is written until the user approves it on a card.",
      inputSchema: jsonSchema<{ fact: string }>({
        type: "object",
        properties: {
          fact: {
            type: "string",
            description: "One short sentence in the user's language, e.g. \"Prefers answers as bullet points\".",
          },
        },
        required: ["fact"],
      }),
      execute: async (input, options) => {
        const fact = (input.fact || "").replace(/\s+/g, " ").trim();
        if (!fact) return { summary: "empty", text: "fact must not be empty." };
        if (fact.length > MAX_FACT_CHARS) {
          return { summary: "too long", text: `Keep the fact under ${MAX_FACT_CHARS} characters.` };
        }
        try {
          const output = await proposeAddBlocks({ location: MEMORY_PAGE, content: `- ${fact}` }, options.toolCallId);
          return { ...output, summary: "suggested a memory" };
        } catch (error: any) {
          return { summary: "failed", text: `Could not prepare the memory: ${error?.message || String(error)}` };
        }
      },
      toModelOutput,
    }),
  };
}
