// src/services/legacyTemplates.ts
// Custom prompt templates from before skills existed. They live on the
// "Roam Copilot Templates" page as "TEMPLATE:" blocks with a JSON payload, next
// to one "SETTINGS:" block. All that is left to do with them is turn them into
// skill pages. Nothing here creates that page, and template data is never
// deleted: a moved template only joins the hidden list in the settings block.

const LEGACY_PAGE = "Roam Copilot Templates";
const TEMPLATE_PREFIX = "TEMPLATE:";
const SETTINGS_PREFIX = "SETTINGS:";
const JSON_BLOCK = /```json\n([\s\S]*?)\n```/;

export interface LegacyTemplate {
  id: string;
  title: string;
  description?: string;
  prompt: string;
}

interface LegacyBlock {
  uid: string;
  string: string;
}

function readBlocks(): LegacyBlock[] {
  try {
    const rows =
      window.roamAlphaAPI.q(
        `[:find ?u ?s :in $ ?title :where [?p :node/title ?title] [?p :block/children ?b] [?b :block/uid ?u] [?b :block/string ?s]]`,
        LEGACY_PAGE
      ) || [];
    return rows.map(([uid, string]: [string, string]) => ({ uid, string }));
  } catch (error) {
    console.warn("Could not read legacy templates:", error);
    return [];
  }
}

function parseJson(text: string): any | null {
  const match = text.match(JSON_BLOCK);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

function readSettings(blocks: LegacyBlock[]): { block?: LegacyBlock; data: any } {
  const block = blocks.find((b) => b.string.startsWith(SETTINGS_PREFIX));
  const data = (block && parseJson(block.string)) || {};
  return { block, data };
}

/** Custom templates that haven't been moved to skills yet. */
export async function readLegacyTemplates(): Promise<LegacyTemplate[]> {
  const blocks = readBlocks();
  if (!blocks.length) return [];
  const hidden = new Set<string>(readSettings(blocks).data.userTemplateSettings?.hiddenCustomTemplates || []);
  return blocks
    .filter((b) => b.string.startsWith(TEMPLATE_PREFIX))
    .map((b) => parseJson(b.string))
    .filter(
      (t): t is LegacyTemplate =>
        !!t && typeof t.id === "string" && typeof t.prompt === "string" && !!t.prompt.trim() && !hidden.has(t.id)
    )
    .map((t) => ({ id: t.id, title: t.title || "Untitled", description: t.description, prompt: t.prompt }));
}

/** Mark templates as moved (hidden), keeping every other stored setting. */
export async function hideLegacyTemplates(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const blocks = readBlocks();
  const { block, data } = readSettings(blocks);
  const user = data.userTemplateSettings || { customTemplates: [], hiddenCustomTemplates: [] };
  const hidden = new Set<string>(user.hiddenCustomTemplates || []);
  ids.forEach((id) => hidden.add(id));
  const next = {
    ...data,
    userTemplateSettings: { ...user, hiddenCustomTemplates: Array.from(hidden) },
    globalTemplateSettings: data.globalTemplateSettings || { hiddenTemplates: [] },
  };
  const string = `${SETTINGS_PREFIX} Template Settings\n\`\`\`json\n${JSON.stringify(next, null, 2)}\n\`\`\``;
  const api = window.roamAlphaAPI;
  if (block) {
    await api.updateBlock({ block: { uid: block.uid, string } });
    return;
  }
  const pageUid = api.q(
    `[:find ?u . :in $ ?title :where [?p :node/title ?title] [?p :block/uid ?u]]`,
    LEGACY_PAGE
  ) as unknown as string | null;
  if (!pageUid) return; // No templates page means nothing was moved from it
  await api.createBlock({
    location: { "parent-uid": pageUid, order: blocks.length },
    block: { string, uid: api.util.generateUID() },
  });
}
