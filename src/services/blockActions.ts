// src/services/blockActions.ts
// Copilot actions on a single block, started from Roam's block context menu or
// the command palette. Each action sends an instruction to the chat; the model
// answers with a proposal card, so nothing is written without the user's click.

export const COPILOT_RUN_EVENT = "rr-copilot-run";

export interface CopilotRunRequest {
  /** Full instruction sent to the model. */
  prompt: string;
  /** Short text shown as the user's message in the chat. */
  display: string;
}

let pendingRun: CopilotRunRequest | null = null;

/** Queue a request for the chat. The widget picks it up when it is mounted and idle. */
export function requestCopilotRun(request: CopilotRunRequest) {
  pendingRun = request;
  window.dispatchEvent(new Event(COPILOT_RUN_EVENT));
}

export function takePendingCopilotRun(): CopilotRunRequest | null {
  const request = pendingRun;
  pendingRun = null;
  return request;
}

export const COPILOT_SKILL_PICK_EVENT = "rr-copilot-skill-pick";

export interface SkillTarget {
  /** The first block; with several blocks, `uids` lists them all. */
  uid: string;
  /** The block's text, or an outline of every selected block. */
  text: string;
  uids?: string[];
}

/** One target for several selected blocks: their text as an outline, in order. */
export function multiBlockTarget(uids: string[]): SkillTarget | null {
  const blocks = uids
    .map((uid) => ({ uid, text: getBlockText(uid) }))
    .filter((b): b is { uid: string; text: string } => !!b.text?.trim());
  if (!blocks.length) return null;
  if (blocks.length === 1) return blocks[0];
  return {
    uid: blocks[0].uid,
    uids: blocks.map((b) => b.uid),
    text: blocks.map((b) => `- ${b.text}`).join("\n"),
  };
}

let pendingSkillPick: { target: SkillTarget | null } | null = null;

/** Ask the chat to open the skill menu, optionally to run a skill on a block. */
export function requestSkillPicker(target: SkillTarget | null) {
  pendingSkillPick = { target };
  window.dispatchEvent(new Event(COPILOT_SKILL_PICK_EVENT));
}

export function takePendingSkillPick(): { target: SkillTarget | null } | null {
  const request = pendingSkillPick;
  pendingSkillPick = null;
  return request;
}

export interface BlockAction {
  id: string;
  label: string;
  /** canPropose: the current model has the graph tools (propose_* included). */
  build: (uid: string, text: string, canPropose: boolean) => CopilotRunRequest;
}

/** Short single-line preview of block text for labels. */
export function blockSnippet(text: string, max = 28): string {
  const plain = text
    .replace(/\{\{\[\[(TODO|DONE)\]\]\}\}\s*/g, "")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > max ? `${plain.slice(0, max).trimEnd()}…` : plain;
}

/** Wrap the block text in a tag that aiService also uses to detect the user's language. */
const quote = (text: string) => `<block>\n${text}\n</block>`;

const LANGUAGE = "Write in the same language as the block. Keep [[page links]], ((block refs)) and #tags intact.";
const WITH_TOOLS =
  `${LANGUAGE} Use the propose tools so the user can review the change; don't paste the result as plain text only. ` +
  "After proposing, reply with one short sentence; the card already shows the change.";
const WITHOUT_TOOLS = `${LANGUAGE} You can't edit the graph here, so reply with only the result, formatted as a markdown outline the user can copy.`;

export const BLOCK_ACTIONS: BlockAction[] = [
  {
    id: "rewrite",
    label: "Rewrite",
    build: (uid, text, canPropose) => ({
      display: `Rewrite “${blockSnippet(text)}” ((${uid}))`,
      prompt:
        `Rewrite block ((${uid})) so it reads clearly and concisely, keeping its meaning.\n` +
        (canPropose ? `Propose the new text with propose_update_block (uid ${uid}). ${WITH_TOOLS}` : WITHOUT_TOOLS) +
        `\n\n${quote(text)}`,
    }),
  },
  {
    id: "summarize",
    label: "Summarize",
    build: (uid, text, canPropose) => ({
      display: `Summarize “${blockSnippet(text)}” ((${uid}))`,
      prompt: canPropose
        ? `Summarize block ((${uid})) together with its children (read them with read_block).\n` +
          `Propose the summary as a single child block at the top of ((${uid})) with propose_add_blocks ` +
          `(location "((${uid}))", position "first"), starting with "Summary: ". ${WITH_TOOLS}\n\n${quote(text)}`
        : `Summarize this block in one or two sentences. ${WITHOUT_TOOLS}\n\n${quote(text)}`,
    }),
  },
  {
    id: "continue",
    label: "Continue writing",
    build: (uid, text, canPropose) => ({
      display: `Continue “${blockSnippet(text)}” ((${uid}))`,
      prompt:
        `Continue the thought in block ((${uid})) with one to three follow-up points in the same voice.\n` +
        (canPropose
          ? `Propose them as its children with propose_add_blocks (location "((${uid}))"). Read its page with read_block first if more context helps. ${WITH_TOOLS}`
          : WITHOUT_TOOLS) +
        `\n\n${quote(text)}`,
    }),
  },
  {
    id: "split",
    label: "Break into sub-blocks",
    build: (uid, text, canPropose) => ({
      display: `Break “${blockSnippet(text)}” into sub-blocks ((${uid}))`,
      prompt:
        `Block ((${uid})) holds several ideas in one block. Split it into an outline with a short heading and the individual points nested under it. Keep every piece of information.\n` +
        (canPropose
          ? `1. propose_update_block (uid ${uid}) to shorten the block to the heading;\n` +
            `2. propose_add_blocks (location "((${uid}))") with the points as child blocks. ${WITH_TOOLS}`
          : WITHOUT_TOOLS) +
        `\n\n${quote(text)}`,
    }),
  },
];

export function getBlockText(uid: string): string | null {
  try {
    const rows = window.roamAlphaAPI.q(
      "[:find ?s :in $ ?uid :where [?b :block/uid ?uid] [?b :block/string ?s]]",
      uid
    );
    return typeof rows?.[0]?.[0] === "string" ? rows[0][0] : null;
  } catch {
    return null;
  }
}

/** Build the request for an action on a block; null if the block is gone or empty. */
export function buildBlockRequest(
  action: BlockAction,
  uid: string,
  canPropose: boolean
): CopilotRunRequest | null {
  const text = getBlockText(uid);
  if (text === null || !text.trim()) return null;
  return action.build(uid, text, canPropose);
}
