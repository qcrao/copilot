// src/services/skills.ts
// Skills are Roam pages titled "Copilot/Skills/<name>". The page outline is
// the instruction; an optional "Description:: ..." block labels it in menus.
// Running a skill sends the instruction as the user's request, so the model
// can use the graph tools and propose writes like any other request.
import { CopilotRunRequest } from "./blockActions";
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
  return text
    .replace(/\{page\}/gi, vars.pageTitle ? `[[${vars.pageTitle}]]` : "the current page")
    .replace(/\{today\}/gi, `[[${todayTitle}]]`)
    .replace(/\{date\}/gi, iso)
    .replace(/\{selection\}/gi, vars.selection?.trim() ? `"${vars.selection.trim()}"` : "(nothing selected)");
}

/** The skill's instruction (its outline without the description), or null if empty. */
export function readSkillInstruction(title: string): string | null {
  const text = outlineText(readPageTree(title).filter((node) => !isDescription(node)));
  return text.trim() ? text : null;
}

/**
 * Build the request for a skill run. The instruction goes in <block> tags,
 * which aiService also reads to detect the user's language.
 */
export function buildSkillRequest(
  skill: Pick<Skill, "title" | "name">,
  vars: SkillVariables,
  extra?: string
): CopilotRunRequest | null {
  const instruction = readSkillInstruction(skill.title);
  if (!instruction) return null;
  const filled = fillSkillVariables(instruction, vars);
  const note = extra?.trim() ? `\n\nThe user added: ${extra.trim()}` : "";
  return {
    display: `Skill: ${skill.name}${extra?.trim() ? ` — ${extra.trim()}` : ""}`,
    prompt:
      `Run the skill [[${skill.title}]]. Follow its instructions below as the user's request. ` +
      `Write in the same language as the skill.\n\n<block>\n${filled}\n</block>${note}`,
  };
}

// [text, children]. The variable hint sits under Description, which is never
// sent to the model, so its braces aren't filled in.
const STARTER: Array<[string, string[]]> = [
  [
    "Description:: Turn this week's daily notes into a short review",
    [
      "Variables: {page} the page I have open, {today} today's daily note, {date} today's date, {selection} the text I selected.",
    ],
  ],
  ["Read my daily notes from the last 7 days, up to {today}.", []],
  ["Summarize what I worked on, what I finished, and what is still open.", []],
  ["Propose the review as blocks on {today} under a block called \"Weekly review\".", []],
];

/** Create a new skill page from a starter outline and open it. Returns its title. */
export async function createSkill(name = "Weekly review"): Promise<string> {
  let title = `${SKILL_PREFIX}${name}`;
  for (let i = 2; getPageUid(title); i++) title = `${SKILL_PREFIX}${name} ${i}`;
  const api = window.roamAlphaAPI;
  const pageUid = api.util.generateUID();
  await api.createPage({ page: { title, uid: pageUid } });
  for (let order = 0; order < STARTER.length; order++) {
    const [text, children] = STARTER[order];
    const uid = api.util.generateUID();
    await api.createBlock({ location: { "parent-uid": pageUid, order }, block: { string: text, uid } });
    for (let i = 0; i < children.length; i++) {
      await api.createBlock({
        location: { "parent-uid": uid, order: i },
        block: { string: children[i], uid: api.util.generateUID() },
      });
    }
  }
  await openPage(title);
  return title;
}
