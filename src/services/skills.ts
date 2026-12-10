// src/services/skills.ts
// Skills are Roam pages titled "Copilot/Skills/<name>". The page outline is
// the instruction; an optional "Description:: ..." block labels it in menus.
// New and migrated skills keep the instruction in one code block, so it can be
// copied out (or pasted in) verbatim and Roam doesn't render its syntax.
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
      const descriptionNode = readPageTree(title).find(isDescription);
      return {
        uid,
        title,
        name: title.slice(SKILL_PREFIX.length),
        description: descriptionNode ? descriptionNode.text.trim().replace(DESCRIPTION_RE, "") : "",
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface SkillVariables {
  pageTitle?: string;
  selection?: string;
  now?: Date;
  /** A block the skill runs on (block menu "Run skill…"); also fills {selection}. */
  block?: { uid: string; text: string };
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
      const code = codeBlockBody(node.text);
      if (code === null) return outlineText([node], level);
      const kids = instructionText(node.children, level);
      return kids ? `${code}\n${kids}` : code;
    })
    .filter((part) => part.trim())
    .join("\n");
}

/** The skill's instruction (its outline without the description), or null if empty. */
export function readSkillInstruction(title: string): string | null {
  const text = instructionText(readPageTree(title).filter((node) => !isDescription(node)));
  return text.trim() ? text : null;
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
  const display =
    `Skill: ${skill.name}` +
    (target ? ` on “${blockSnippet(target.text)}” ((${target.uid}))` : "") +
    (extra?.trim() ? ` — ${extra.trim()}` : "");
  // The target block goes in its own tag; aiService reads it for the reply language
  const note =
    (target
      ? `\n\nRun it on block ((${target.uid})) (this is the selection). If you can read the graph, ` +
        `read it with read_block to include its child blocks. Its text:\n` +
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
const FORMAT_HINT =
  "The instruction is the code block below, so you can copy it out or paste one in. Plain blocks work too.";

/** A Roam code block holding the instruction verbatim (no newline before the closing fence). */
const toCodeBlock = (body: string) => "```markdown\n" + body.replace(/\s+$/, "") + "```";

// [text, children]. The hints sit under Description, which is never sent to
// the model, so their braces aren't filled in.
type SkillOutline = Array<[string, string[]]>;

const skillOutline = (description: string, instruction: string): SkillOutline => {
  // A fence inside the text would end the code block early; use plain blocks then
  if (instruction.includes("```")) {
    return [
      [`Description:: ${description}`, [VARIABLES_HINT]],
      ...instruction
        .split("\n")
        .filter((line) => line.trim())
        .map((line): [string, string[]] => [line.trim(), []]),
    ];
  }
  return [
    [`Description:: ${description}`, [VARIABLES_HINT, FORMAT_HINT]],
    [toCodeBlock(instruction), []],
  ];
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
