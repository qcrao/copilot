// src/services/skills.ts
// Skills are Roam pages titled "Copilot/Skills/<name>". New and migrated
// skills are one code block: a "Description: ..." first line that labels the
// skill in menus, then the instruction. The whole skill can be copied out (or
// pasted in) verbatim and Roam doesn't render its syntax. Older pages use a
// "Description:: ..." block plus plain outline blocks, which still work.
// Running a skill sends the instruction as the user's request, so the model
// can use the graph tools and propose writes like any other request.
import { CopilotRunRequest, blockSnippet } from "./blockActions";
import { hideLegacyTemplates, readLegacyTemplates } from "./legacyTemplates";
import { BUILTIN_SKILLS, BuiltinSkill } from "../data/builtinSkills";
import {
  COPILOT_NAMESPACE,
  OutlineNode,
  getPageUid,
  openPage,
  outlineText,
  readPageTree,
} from "./copilotPages";

export const SKILL_PREFIX = `${COPILOT_NAMESPACE}Skills/`;

export interface Skill {
  uid: string;
  title: string;
  name: string;
  description: string;
  /** Set for skills that ship with Copilot (no page; the instruction is in code) */
  builtin?: BuiltinSkill;
}

const BUILTIN_ID_PREFIX = "builtin:";

const asSkill = (builtin: BuiltinSkill): Skill => ({
  uid: `${BUILTIN_ID_PREFIX}${builtin.id}`,
  title: `${SKILL_PREFIX}${builtin.name}`,
  name: builtin.name,
  description: builtin.description,
  builtin,
});

/**
 * Built-in skills, minus the ones the user has customized: a skill page with
 * the same name replaces the built-in.
 */
export function listBuiltinSkills(userSkills: Skill[] = listSkills()): Skill[] {
  const taken = new Set(userSkills.map((skill) => skill.name.toLowerCase()));
  return BUILTIN_SKILLS.filter((skill) => !taken.has(skill.name.toLowerCase())).map(asSkill);
}

/** The user's skills first, then the built-ins they haven't replaced. */
export function listAllSkills(): Skill[] {
  const userSkills = listSkills();
  return [...userSkills, ...listBuiltinSkills(userSkills)];
}

const DESCRIPTION_RE = /^description::\s*/i;

const isDescription = (node: OutlineNode) => DESCRIPTION_RE.test(node.text.trim());

// Inside a code block: an optional first "Description:" line, then the instruction
const CODE_DESCRIPTION_RE = /^\s*description::?[ \t]*([^\n]*)\n?/i;
// Notes for the writer (like the variables hint); never sent to the model
const COMMENT_RE = /<!--[\s\S]*?-->/g;

/** Split a code block body into its description line and the instruction. */
function splitCodeSkill(body: string): { description: string; instruction: string } {
  const match = body.match(CODE_DESCRIPTION_RE);
  if (!match) return { description: "", instruction: body };
  return { description: match[1].trim(), instruction: body.slice(match[0].length) };
}

function skillDescription(nodes: OutlineNode[]): string {
  const block = nodes.find(isDescription);
  if (block) return block.text.trim().replace(DESCRIPTION_RE, "");
  for (const node of nodes) {
    const code = codeBlockBody(node.text);
    if (code !== null) return splitCodeSkill(code).description;
  }
  return "";
}

export function listSkills(): Skill[] {
  let rows: any[] = [];
  try {
    rows =
      window.roamAlphaAPI.q(
        `[:find ?t ?u :in $ ?prefix :where [?p :node/title ?t] [(clojure.string/starts-with? ?t ?prefix)] [?p :block/uid ?u]]`,
        SKILL_PREFIX
      ) || [];
  } catch (error) {
    console.warn("Could not list skills:", error);
    return [];
  }
  return rows
    .filter((row) => typeof row?.[0] === "string" && row[0].length > SKILL_PREFIX.length)
    .map(([title, uid]: [string, string]) => {
      return {
        uid,
        title,
        name: title.slice(SKILL_PREFIX.length),
        description: skillDescription(readPageTree(title)),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface SkillVariables {
  pageTitle?: string;
  selection?: string;
  now?: Date;
  /** Block(s) the skill runs on (block menu "Run skill…"); also fills {selection}. */
  block?: { uid: string; text: string; uids?: string[] };
}

/**
 * Fill the variables a skill may use:
 * {page} the page open in Roam, {today} today's daily note, {date} YYYY-MM-DD,
 * {selection} the text selected in Roam.
 * Single braces, because {{...}} is Roam's component syntax.
 */
export function fillSkillVariables(text: string, vars: SkillVariables): string {
  const now = vars.now || new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const iso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  let todayTitle = iso;
  try {
    todayTitle = (window as any).roamAlphaAPI.util.dateToPageTitle(now);
  } catch {
    // Keep the ISO date if the Roam helper is unavailable.
  }
  const selection = (vars.block?.text ?? vars.selection)?.trim();
  const values: Record<string, string> = {
    page: vars.pageTitle ? `[[${vars.pageTitle}]]` : "the current page",
    today: `[[${todayTitle}]]`,
    date: iso,
    selection: selection ? `"${selection}"` : "(nothing selected)",
  };
  // One pass, so a page title or selection containing "{date}" isn't filled again
  return text.replace(/\{(page|today|date|selection)\}/gi, (_, name: string) => values[name.toLowerCase()]);
}

// Roam stores a code block as "```lang\n...```" in a single block.
const CODE_BLOCK_RE = /^\s*```[^\n]*\n([\s\S]*?)\n?```\s*$/;

const codeBlockBody = (text: string): string | null => {
  const match = text.match(CODE_BLOCK_RE);
  return match ? match[1] : null;
};

/** Outline as text; a code block contributes its content verbatim. */
function instructionText(nodes: OutlineNode[], level = 0): string {
  return nodes
    .map((node) => {
      const body = codeBlockBody(node.text);
      if (body === null) return outlineText([node], level);
      const code = splitCodeSkill(body).instruction;
      const kids = instructionText(node.children, level);
      return kids ? `${code}\n${kids}` : code;
    })
    .filter((part) => part.trim())
    .join("\n");
}

/** The skill's instruction (without the description and comments), or null if empty. */
export function readSkillInstruction(title: string): string | null {
  const text = instructionText(readPageTree(title).filter((node) => !isDescription(node)))
    .replace(COMMENT_RE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text ? text : null;
}

/**
 * Build the request for a skill run. The instruction goes in <skill> (or
 * <builtin-skill>) tags, which aiService reads to pick the reply language.
 */
export function buildSkillRequest(
  skill: Pick<Skill, "title" | "name" | "builtin">,
  vars: SkillVariables,
  extra?: string
): CopilotRunRequest | null {
  const target = vars.block;
  const many = target?.uids && target.uids.length > 1 ? target.uids : null;
  const display =
    `Skill: ${skill.name}` +
    (many
      ? ` on ${many.length} blocks`
      : target
        ? ` on “${blockSnippet(target.text)}” ((${target.uid}))`
        : "") +
    (extra?.trim() ? ` — ${extra.trim()}` : "");
  // The target goes in its own tag; aiService reads it for the reply language
  const where = many
    ? `these blocks ${many.map((uid) => `((${uid}))`).join(" ")} (together they are the selection)`
    : `block ((${target?.uid})) (this is the selection)`;
  const note =
    (target
      ? `\n\nRun it on ${where}. If you can read the graph, ` +
        `read ${many ? "them" : "it"} with read_block to include child blocks. The text:\n` +
        `<target-block>\n${target.text}\n</target-block>`
      : "") + (extra?.trim() ? `\n\nThe user added: ${extra.trim()}` : "");
  if (skill.builtin) {
    // Built-ins are written in English for everyone, so the reply follows the
    // notes' language instead (aiService reads the <builtin-skill> tag)
    const filled = fillSkillVariables(skill.builtin.instruction, vars);
    return {
      display,
      prompt:
        `Run the built-in skill "${skill.name}". Follow its instructions below as the user's request.\n\n` +
        `<builtin-skill>\n${filled}\n</builtin-skill>${note}`,
    };
  }
  const instruction = readSkillInstruction(skill.title);
  if (!instruction) return null;
  const filled = fillSkillVariables(instruction, vars);
  return {
    display,
    prompt:
      `Run the skill [[${skill.title}]]. Follow its instructions below as the user's request.\n\n` +
      `<skill>\n${filled}\n</skill>${note}`,
  };
}

const VARIABLES_HINT =
  "Variables: {page} the page I have open, {today} today's daily note, {date} today's date, {selection} the text I selected.";
// Kept in the code block as a comment, which is stripped before sending
const HINT_COMMENT =
  `<!-- The first line labels the skill in menus; the rest is the instruction. ${VARIABLES_HINT} Comments like this one are not sent. -->`;

/** A Roam code block holding the instruction verbatim (no newline before the closing fence). */
const toCodeBlock = (body: string) => "```markdown\n" + body.replace(/\s+$/, "") + "```";

// [text, children]. The hints are never sent to the model, so their braces
// aren't filled in.
type SkillOutline = Array<[string, string[]]>;

const skillOutline = (description: string, instruction: string): SkillOutline => {
  const oneLine = description.replace(/\s+/g, " ").trim();
  // A fence inside the text would end the code block early; use plain blocks then
  if (instruction.includes("```") || oneLine.includes("```")) {
    return [
      [`Description:: ${description}`, [VARIABLES_HINT]],
      ...instruction
        .split("\n")
        .filter((line) => line.trim())
        .map((line): [string, string[]] => [line.trim(), []]),
    ];
  }
  return [[toCodeBlock(`Description: ${oneLine}\n${HINT_COMMENT}\n\n${instruction.trim()}`), []]];
};

const STARTER = skillOutline(
  "Say in one line what this skill does",
  [
    "Read {page} and pick out the three most important points.",
    'Propose them as blocks on {today} under a block called "Key points from {page}".',
  ].join("\n")
);

/** Write a skill page (unique title) from an outline. Returns its title. */
async function writeSkillPage(name: string, outline: SkillOutline): Promise<string> {
  const safeName = name.replace(/[\[\]]/g, "").trim() || "Untitled";
  let title = `${SKILL_PREFIX}${safeName}`;
  for (let i = 2; getPageUid(title); i++) title = `${SKILL_PREFIX}${safeName} ${i}`;
  const api = window.roamAlphaAPI;
  const pageUid = api.util.generateUID();
  await api.createPage({ page: { title, uid: pageUid } });
  for (let order = 0; order < outline.length; order++) {
    const [text, children] = outline[order];
    const uid = api.util.generateUID();
    await api.createBlock({ location: { "parent-uid": pageUid, order }, block: { string: text, uid } });
    for (let i = 0; i < children.length; i++) {
      await api.createBlock({
        location: { "parent-uid": uid, order: i },
        block: { string: children[i], uid: api.util.generateUID() },
      });
    }
  }
  return title;
}

/**
 * Rewrite older skill pages (a "Description::" block plus plain outline
 * blocks) as one code block. The outline is kept as indented "- " lines.
 * Pages already in a code block, or whose text holds a fence, are left alone.
 * Returns the titles that were converted.
 */
export async function convertSkillPagesToCodeBlock(): Promise<string[]> {
  const api = window.roamAlphaAPI;
  const converted: string[] = [];
  for (const skill of listSkills()) {
    const nodes = readPageTree(skill.title);
    if (nodes.length === 1 && codeBlockBody(nodes[0].text) !== null) continue;
    const instruction = instructionText(nodes.filter((node) => !isDescription(node))).trim();
    if (!instruction) continue;
    const outline = skillOutline(skill.description || skill.name, instruction);
    if (outline.length !== 1) continue;
    await api.createBlock({
      location: { "parent-uid": skill.uid, order: 0 },
      block: { string: outline[0][0], uid: api.util.generateUID() },
    });
    for (const node of nodes) await api.deleteBlock({ block: { uid: node.uid } });
    converted.push(skill.title);
  }
  return converted;
}

/** Create a new skill page from a starter outline and open it. Returns its title. */
export async function createSkill(name = "My skill"): Promise<string> {
  const title = await writeSkillPage(name, STARTER);
  await openPage(title);
  return title;
}

/**
 * Copy a built-in skill into an editable page, which from then on replaces the
 * built-in. Returns the page title.
 */
export async function customizeBuiltinSkill(builtin: BuiltinSkill): Promise<string> {
  const existing = `${SKILL_PREFIX}${builtin.name}`;
  if (getPageUid(existing)) {
    await openPage(existing);
    return existing;
  }
  const title = await writeSkillPage(builtin.name, skillOutline(builtin.description, builtin.instruction));
  await openPage(title);
  return title;
}

/** Copy a prompt template into a skill page. Returns the new page's title. */
export async function createSkillFromTemplate(
  template: { title: string; description?: string; prompt: string },
  options: { open?: boolean } = {}
): Promise<string> {
  const description = (template.description || "").replace(/\s+/g, " ").trim();
  // Templates used [DATE]; skills use {date}
  const instruction = template.prompt.replace(/\[DATE\]/g, "{date}").trim();
  const title = await writeSkillPage(template.title, skillOutline(description || template.title, instruction));
  if (options.open) await openPage(title);
  return title;
}

/**
 * Copy every visible custom template into a skill page, then hide the
 * template (not delete it, so nothing is lost). Returns the new page titles.
 */
export async function moveCustomTemplatesToSkills(): Promise<string[]> {
  const templates = await readLegacyTemplates();
  const titles: string[] = [];
  const moved: string[] = [];
  try {
    for (const template of templates) {
      titles.push(await createSkillFromTemplate(template));
      moved.push(template.id);
    }
  } finally {
    // Hide whatever was copied, even if a later one failed
    await hideLegacyTemplates(moved);
  }
  return titles;
}
