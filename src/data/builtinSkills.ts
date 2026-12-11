// src/data/builtinSkills.ts
// Skills that ship with Copilot. They run exactly like a user's skill page
// (same variables, same request shape); "Customize" copies one into
// Copilot/Skills/<name>, which then replaces the built-in in the list.
// Keep them short: the model already has the page as context and knows its
// graph tools, so say what to produce and where, not how to think.

export interface BuiltinSkill {
  id: string;
  name: string;
  description: string;
  icon: string;
  instruction: string;
}

export const BUILTIN_SKILLS: BuiltinSkill[] = [
  {
    id: "meeting-notes",
    name: "Meeting notes",
    description: "Decisions and action items from a meeting page",
    icon: "people",
    instruction: [
      "Treat {page} as meeting notes.",
      "List the decisions that were made and the open questions, each in one line, citing the source block.",
      "Then list every action item as a TODO block: {{[[TODO]]}} what, who (as a [[page]] link if a name is given), and when if one was mentioned.",
      "Propose the action items as blocks under a block called \"Action items\" on {page}.",
      "If the page already has an action item as a TODO, don't propose it again; propose only what is missing, and if nothing is, say so instead of proposing.",
      "Skip any section that has nothing in it. Don't invent owners or dates.",
    ].join("\n"),
  },
  {
    id: "plan-next-actions",
    name: "Plan next actions",
    description: "Turn a page into a short list of next steps",
    icon: "timeline-events",
    instruction: [
      "Read {page} and work out what I am trying to get done.",
      "Write at most 7 concrete next actions, most important first. Each starts with a verb and is small enough to do in one sitting.",
      "Search my graph for related open TODOs and mention any that overlap instead of duplicating them.",
      "Propose the actions as {{[[TODO]]}} blocks on {today} under a block called \"Next actions for {page}\".",
    ].join("\n"),
  },
  {
    id: "find-connections",
    name: "Find connections",
    description: "Related notes in your graph you could link",
    icon: "graph",
    instruction: [
      "Find notes in my graph that relate to {page} but are not linked from it yet: search for its key ideas, people and projects, and check its backlinks.",
      "Show the 3 to 7 strongest connections. For each, cite the block and say in one sentence why it matters for {page}.",
      "If a connection deserves a link, propose adding it as a block under a block called \"Related\" on {page}.",
    ].join("\n"),
  },
  {
    id: "reflect",
    name: "Reflect",
    description: "Patterns, blind spots and questions in your notes",
    icon: "lightbulb",
    instruction: [
      "Read {page} as my own thinking, not as material to summarize.",
      "Point out what I may not see: recurring patterns, contradictions, assumptions I haven't tested, and what I seem to be avoiding. Use my graph if earlier notes show the same pattern.",
      "Back each point with the block it comes from.",
      "End with 3 questions worth sitting with. Be direct and kind, and keep it short.",
    ].join("\n"),
  },
  {
    id: "brainstorm",
    name: "Brainstorm",
    description: "New ideas from this page and related notes",
    icon: "flash",
    instruction: [
      "Use {page} as the starting point. Pull in related notes from my graph that could combine with it.",
      "Give 5 to 8 ideas, each one or two lines: what it is and which notes it builds on (cite them).",
      "Favour ideas that connect different notes over obvious next steps, and mark the one you would try first.",
      "If I want to keep them, offer to add them as blocks on {page}.",
    ].join("\n"),
  },
  {
    id: "research-questions",
    name: "Research questions",
    description: "Open questions, and what your graph already says",
    icon: "search-template",
    instruction: [
      "List the open questions on {page}: the ones I wrote down and the ones the notes imply.",
      "For each, search my graph and say what I already know about it (cite the blocks) or that I have nothing yet.",
      "Put the questions with no answer yet first, and suggest a next step for each one.",
    ].join("\n"),
  },
  {
    id: "weekly-review",
    name: "Weekly review",
    description: "What happened this week, from your daily notes",
    icon: "calendar",
    instruction: [
      "Read my daily notes from the last 7 days.",
      "Write a short weekly review: wins, what slipped, open TODOs still worth doing, and one pattern you noticed. Cite the blocks.",
      "End with 3 suggestions for next week.",
      "Propose the review as blocks on {today} under a block called \"Weekly review\".",
    ].join("\n"),
  },
  {
    id: "remember",
    name: "Remember",
    description: "Save what's worth remembering from this chat",
    icon: "bookmark",
    instruction: [
      "Look back over our conversation so far.",
      "Pick at most 3 lasting facts about me worth remembering next time: preferences, my role, ongoing projects, how I like answers. Skip one-off details, anything already in your memory notes and anything you already proposed in this chat, even if worded differently.",
      "Propose each one with propose_memory, then say in one line what you suggested. If nothing is worth keeping, say so.",
    ].join("\n"),
  },
];
