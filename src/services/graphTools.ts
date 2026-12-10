// src/services/graphTools.ts
// Read-only tools that let the model look things up in the user's Roam graph.
// Every value that comes from the model is passed to Datalog as an :in input,
// never interpolated into the query string.
import { jsonSchema, tool, ToolSet } from "ai";
import { roamPull } from "../utils/roamPull";

export interface GraphToolOutput {
  /** Short, human-readable result shown in the agent trace. */
  summary: string;
  /** Text sent back to the model. */
  text: string;
}

export const GRAPH_TOOL_LIMITS = {
  maxResultChars: 8000,
  searchDefault: 20,
  searchMax: 40,
  backlinksDefault: 30,
  backlinksMax: 60,
  blockChars: 400,
  pageDepth: 4,
  maxDailyRangeDays: 31,
  maxQueryTerms: 5,
};

type PullEntity = Record<string, any>;

function getApi() {
  const api = window.roamAlphaAPI;
  if (!api || typeof api.q !== "function") {
    throw new Error("Roam API is not available");
  }
  return api;
}

/** Run a Datalog query, preferring Roam's async API so large scans don't freeze the UI. */
async function runQuery(query: string, ...inputs: any[]): Promise<any[]> {
  const api = getApi();
  const asyncQ = api.data?.async?.q;
  let rows: any[] | undefined;
  if (typeof asyncQ === "function") {
    try {
      rows = await asyncQ(query, ...inputs);
    } catch (error) {
      console.warn("Async Roam query failed; retrying synchronously:", error);
    }
  }
  if (!Array.isArray(rows)) rows = api.q(query, ...inputs);
  return Array.isArray(rows) ? rows : [];
}

function pull(selector: any[], eid: any): PullEntity | null {
  return roamPull(selector, eid);
}

/** Pages where Copilot stores its own conversations; never treat them as notes. */
export function isCopilotStoragePage(title: unknown): boolean {
  return (
    typeof title === "string" &&
    (title === "Roam Copilot Conversations" ||
      title.startsWith("Roam Copilot Data/") ||
      // Skills and memory: read through their own paths, not as notes
      title === "Copilot/Memory" ||
      title.startsWith("Copilot/Skills/"))
  );
}

function clip(text: string, max: number): string {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" ? value : parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Append lines until the character budget is spent; report how many were dropped. */
function joinWithinBudget(lines: string[], budget = GRAPH_TOOL_LIMITS.maxResultChars): string {
  const out: string[] = [];
  let used = 0;
  for (let i = 0; i < lines.length; i++) {
    if (used + lines[i].length + 1 > budget) {
      out.push(`… (${lines.length - i} more lines omitted to save space)`);
      break;
    }
    out.push(lines[i]);
    used += lines[i].length + 1;
  }
  return out.join("\n");
}

const BLOCK_TREE_SPEC = (depth: number): any[] => {
  const spec: any[] = [":block/uid", ":block/string", ":block/order"];
  if (depth > 0) spec.push({ ":block/children": BLOCK_TREE_SPEC(depth - 1) });
  return spec;
};

function renderTree(children: PullEntity[] | undefined, level: number, lines: string[]): void {
  if (!Array.isArray(children)) return;
  const sorted = [...children].sort(
    (a, b) => (a[":block/order"] ?? 0) - (b[":block/order"] ?? 0)
  );
  for (const child of sorted) {
    const uid = child[":block/uid"];
    const text = child[":block/string"] || "";
    if (uid && text.trim()) {
      lines.push(`${"  ".repeat(level)}- ((${uid})) ${clip(text, GRAPH_TOOL_LIMITS.blockChars)}`);
    }
    renderTree(child[":block/children"], level + 1, lines);
  }
}

// ---------------------------------------------------------------------------
// Tool implementations (exported for offline testing)
// ---------------------------------------------------------------------------

export async function searchGraph(input: { query: string; limit?: number }): Promise<GraphToolOutput> {
  const terms = (input.query || "")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, GRAPH_TOOL_LIMITS.maxQueryTerms);
  if (terms.length === 0) {
    return { summary: "empty query", text: "Provide a non-empty query." };
  }
  const limit = clampInt(input.limit, GRAPH_TOOL_LIMITS.searchDefault, 1, GRAPH_TOOL_LIMITS.searchMax);
  const patterns = terms.map((t) => `(?i)${escapeRegex(t)}`);

  // Query shape depends only on the number of terms; the terms themselves are inputs.
  const inVars = patterns.map((_, i) => `?p${i}`).join(" ");
  const matchClauses = patterns
    .map((_, i) => `[(re-pattern ?p${i}) ?re${i}] [(re-find ?re${i} ?s)]`)
    .join(" ");
  const blockQuery = `[:find ?uid ?s ?title ?t
    :in $ ${inVars}
    :where [?b :block/string ?s] ${matchClauses}
           [?b :block/uid ?uid] [?b :block/page ?p] [?p :node/title ?title]
           [(get-else $ ?b :edit/time 0) ?t]]`;
  const titleClauses = patterns
    .map((_, i) => `[(re-pattern ?p${i}) ?re${i}] [(re-find ?re${i} ?title)]`)
    .join(" ");
  const pageQuery = `[:find ?title ?uid
    :in $ ${inVars}
    :where [?p :node/title ?title] ${titleClauses} [?p :block/uid ?uid]]`;

  const [blockRows, pageRows] = await Promise.all([
    runQuery(blockQuery, ...patterns),
    runQuery(pageQuery, ...patterns),
  ]);

  const blocks = blockRows
    .filter((r) => Array.isArray(r) && r.length >= 4 && !isCopilotStoragePage(r[2]))
    .sort((a, b) => (b[3] || 0) - (a[3] || 0));
  const pages = pageRows
    .filter((r) => Array.isArray(r) && r.length >= 2 && !isCopilotStoragePage(r[0]))
    .slice(0, 10);

  const lines: string[] = [];
  if (pages.length) {
    lines.push("Pages with matching titles:");
    for (const [title] of pages) lines.push(`- [[${title}]]`);
    lines.push("");
  }
  lines.push(
    blocks.length
      ? `Blocks matching "${terms.join(" ")}" (most recently edited first, showing ${Math.min(limit, blocks.length)} of ${blocks.length}):`
      : `No blocks match "${terms.join(" ")}".`
  );
  for (const [uid, text, title] of blocks.slice(0, limit)) {
    lines.push(`- ((${uid})) on [[${title}]]: ${clip(text, GRAPH_TOOL_LIMITS.blockChars)}`);
  }

  return {
    summary: `${blocks.length} block${blocks.length === 1 ? "" : "s"}${pages.length ? `, ${pages.length} page${pages.length === 1 ? "" : "s"}` : ""}`,
    text: joinWithinBudget(lines),
  };
}

export async function findPageUid(title: string): Promise<string | null> {
  const rows = await runQuery(
    `[:find ?uid :in $ ?title :where [?p :node/title ?title] [?p :block/uid ?uid]]`,
    title
  );
  return rows[0]?.[0] ?? null;
}

export async function readPage(input: { title: string }): Promise<GraphToolOutput> {
  const title = (input.title || "").replace(/^\[\[|\]\]$/g, "").trim();
  if (!title) return { summary: "no title", text: "Provide a page title." };

  const uid = await findPageUid(title);
  if (!uid) {
    return { summary: "not found", text: `No page titled "${title}". Try search_graph to find the right title.` };
  }
  const page = pull([":node/title", { ":block/children": BLOCK_TREE_SPEC(GRAPH_TOOL_LIMITS.pageDepth) }], [":block/uid", uid]);
  const lines: string[] = [];
  renderTree(page?.[":block/children"], 0, lines);
  if (lines.length === 0) {
    return { summary: "empty page", text: `[[${title}]] exists but has no content.` };
  }
  return {
    summary: `${lines.length} block${lines.length === 1 ? "" : "s"}`,
    text: joinWithinBudget([`Page [[${title}]]:`, ...lines]),
  };
}

export async function getBacklinks(input: { title: string; limit?: number }): Promise<GraphToolOutput> {
  const title = (input.title || "").replace(/^\[\[|\]\]$/g, "").trim();
  if (!title) return { summary: "no title", text: "Provide a page title." };
  const limit = clampInt(input.limit, GRAPH_TOOL_LIMITS.backlinksDefault, 1, GRAPH_TOOL_LIMITS.backlinksMax);

  const rows = await runQuery(
    `[:find ?uid ?s ?ptitle ?t
      :in $ ?title
      :where [?target :node/title ?title] [?b :block/refs ?target]
             [?b :block/string ?s] [?b :block/uid ?uid]
             [?b :block/page ?p] [?p :node/title ?ptitle]
             [(get-else $ ?b :edit/time 0) ?t]]`,
    title
  );
  const sorted = rows
    .filter((r) => Array.isArray(r) && r.length >= 4 && !isCopilotStoragePage(r[2]))
    .sort((a, b) => (b[3] || 0) - (a[3] || 0));
  if (sorted.length === 0) {
    return { summary: "no backlinks", text: `Nothing links to [[${title}]].` };
  }
  const lines = [`Blocks that reference [[${title}]] (showing ${Math.min(limit, sorted.length)} of ${sorted.length}):`];
  for (const [uid, text, ptitle] of sorted.slice(0, limit)) {
    lines.push(`- ((${uid})) on [[${ptitle}]]: ${clip(text, GRAPH_TOOL_LIMITS.blockChars)}`);
  }
  return {
    summary: `${sorted.length} reference${sorted.length === 1 ? "" : "s"}`,
    text: joinWithinBudget(lines),
  };
}

function parseIsoDate(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((value || "").trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getMonth() === Number(m[2]) - 1 ? d : null;
}

/** Roam daily note pages use the uid MM-DD-YYYY. */
export function dailyNoteUid(date: Date): string {
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${mm}-${dd}-${date.getFullYear()}`;
}

export async function readDailyNotes(input: { start_date: string; end_date?: string }): Promise<GraphToolOutput> {
  const start = parseIsoDate(input.start_date);
  const end = parseIsoDate(input.end_date || input.start_date);
  if (!start || !end) {
    return { summary: "bad dates", text: "Dates must be YYYY-MM-DD." };
  }
  const [from, to] = start <= end ? [start, end] : [end, start];
  const days = Math.round((to.getTime() - from.getTime()) / 86400000) + 1;
  if (days > GRAPH_TOOL_LIMITS.maxDailyRangeDays) {
    return {
      summary: "range too wide",
      text: `The range covers ${days} days; the maximum is ${GRAPH_TOOL_LIMITS.maxDailyRangeDays}. Split it into smaller ranges, or use search_graph.`,
    };
  }

  const lines: string[] = [];
  let found = 0;
  for (let i = 0; i < days; i++) {
    const day = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
    const page = pull(
      [":node/title", { ":block/children": BLOCK_TREE_SPEC(GRAPH_TOOL_LIMITS.pageDepth - 1) }],
      [":block/uid", dailyNoteUid(day)]
    );
    if (!page?.[":node/title"]) continue;
    const pageLines: string[] = [];
    renderTree(page[":block/children"], 1, pageLines);
    if (pageLines.length === 0) continue;
    found++;
    lines.push(`[[${page[":node/title"]}]]`, ...pageLines);
  }

  if (found === 0) {
    return { summary: "no notes", text: "No daily notes with content in that range." };
  }
  return {
    summary: `${found} day${found === 1 ? "" : "s"}`,
    text: joinWithinBudget(lines),
  };
}

export async function readBlock(input: { uid: string }): Promise<GraphToolOutput> {
  const uid = (input.uid || "").replace(/^\(\(|\)\)$/g, "").trim();
  if (!uid) return { summary: "no uid", text: "Provide a block uid." };

  const block = pull(
    [
      ...BLOCK_TREE_SPEC(GRAPH_TOOL_LIMITS.pageDepth - 1),
      { ":block/page": [":node/title"] },
      { ":block/parents": [":block/uid", ":block/string", ":node/title"] },
    ],
    [":block/uid", uid]
  );
  if (!block?.[":block/uid"]) {
    return { summary: "not found", text: `No block with uid ${uid}.` };
  }
  const pageTitle = block[":block/page"]?.[":node/title"];
  const path = (block[":block/parents"] || [])
    .filter((p: PullEntity) => p[":block/string"])
    .map((p: PullEntity) => `((${p[":block/uid"]})) ${clip(p[":block/string"], 80)}`);

  const lines = [
    `Block on [[${pageTitle || "unknown page"}]]${path.length ? `, under: ${path.join(" > ")}` : ""}`,
    `- ((${uid})) ${clip(block[":block/string"] || "", GRAPH_TOOL_LIMITS.blockChars * 2)}`,
  ];
  renderTree(block[":block/children"], 1, lines);
  return {
    summary: pageTitle ? `on ${pageTitle}` : "found",
    text: joinWithinBudget(lines),
  };
}

// ---------------------------------------------------------------------------
// AI SDK tool set
// ---------------------------------------------------------------------------

const toModelOutput = ({ output }: { output: GraphToolOutput }) => ({
  type: "text" as const,
  value: output.text,
});

async function safely<T>(fn: (input: T) => Promise<GraphToolOutput>, input: T): Promise<GraphToolOutput> {
  try {
    return await fn(input);
  } catch (error: any) {
    console.warn("Graph tool failed:", error);
    return { summary: "failed", text: `The lookup failed: ${error?.message || String(error)}` };
  }
}

export function createGraphTools(): ToolSet {
  return {
    search_graph: tool({
      description:
        "Full-text search across every block and page title in the user's Roam graph. " +
        "All words must appear (case-insensitive). Returns block uids, their page, and text, most recently edited first. " +
        "Use short keywords in the language of the notes, not full sentences.",
      inputSchema: jsonSchema<{ query: string; limit?: number }>({
        type: "object",
        properties: {
          query: { type: "string", description: "One to five keywords separated by spaces." },
          limit: { type: "integer", description: "Maximum blocks to return (default 20, max 40)." },
        },
        required: ["query"],
      }),
      execute: (input) => safely(searchGraph, input),
      toModelOutput,
    }),
    read_page: tool({
      description: "Read the full outline of a Roam page by its exact title, with block uids.",
      inputSchema: jsonSchema<{ title: string }>({
        type: "object",
        properties: { title: { type: "string", description: "Exact page title without brackets." } },
        required: ["title"],
      }),
      execute: (input) => safely(readPage, input),
      toModelOutput,
    }),
    get_backlinks: tool({
      description: "List blocks anywhere in the graph that reference a page (its linked references).",
      inputSchema: jsonSchema<{ title: string; limit?: number }>({
        type: "object",
        properties: {
          title: { type: "string", description: "Exact page title without brackets." },
          limit: { type: "integer", description: "Maximum blocks to return (default 30, max 60)." },
        },
        required: ["title"],
      }),
      execute: (input) => safely(getBacklinks, input),
      toModelOutput,
    }),
    read_daily_notes: tool({
      description:
        "Read the user's daily notes for one day or a date range (at most 31 days). Use for questions about a time period.",
      inputSchema: jsonSchema<{ start_date: string; end_date?: string }>({
        type: "object",
        properties: {
          start_date: { type: "string", description: "First day, YYYY-MM-DD." },
          end_date: { type: "string", description: "Last day, YYYY-MM-DD. Omit for a single day." },
        },
        required: ["start_date"],
      }),
      execute: (input) => safely(readDailyNotes, input),
      toModelOutput,
    }),
    read_block: tool({
      description: "Read one block by uid, with its page, parent path and children.",
      inputSchema: jsonSchema<{ uid: string }>({
        type: "object",
        properties: { uid: { type: "string", description: "Block uid, e.g. from ((uid))." } },
        required: ["uid"],
      }),
      execute: (input) => safely(readBlock, input),
      toModelOutput,
    }),
  };
}

/** Guidance appended to the system prompt when graph tools are enabled. */
export function getGraphToolsGuidance(today: Date = new Date()): string {
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  return (
    `\n\n**GRAPH TOOLS:**\n` +
    `Today is ${iso}. You can look things up in the user's Roam graph with tools.\n` +
    `- If the provided context already answers the question (e.g. it is about the current page), answer directly without tools.\n` +
    `- Use tools when the question reaches beyond the provided context: other pages, a topic across the graph, a time period, or a block the user mentions.\n` +
    `- Prefer one or two focused searches; refine keywords rather than repeating the same search.\n` +
    `- Tool results contain ((uid)) references; cite them like context blocks.`
  );
}
