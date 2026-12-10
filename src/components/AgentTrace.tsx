// src/components/AgentTrace.tsx
// Shows the graph lookups behind an answer as a small outline, in Roam's own
// bullet-and-thread style. Expanded while the answer streams, collapsed after.
import React, { useState } from "react";
import { blockSnippet, getBlockText } from "../services/blockActions";
import { AgentStep } from "../types";

/** "((uid))" locations read better as a quote of the block. */
function describeLocation(location: string): string {
  const uid = location.match(/^\(\(([^()\s]+)\)\)$/)?.[1];
  if (!uid) return location;
  const text = getBlockText(uid);
  return text ? `“${blockSnippet(text)}”` : "a block";
}

interface AgentTraceProps {
  steps: AgentStep[];
  isStreaming?: boolean;
}

function openPage(title: string) {
  try {
    (window as any).roamAlphaAPI?.ui?.mainWindow?.openPage?.({ page: { title } });
  } catch (error) {
    console.warn("Could not open page:", error);
  }
}

const PageRef: React.FC<{ title: string }> = ({ title }) => (
  <button
    type="button"
    className="rr-copilot-trace-page"
    onClick={() => openPage(title)}
    title={`Open ${title}`}
  >
    {title}
  </button>
);

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function describe(step: AgentStep): React.ReactNode {
  const input = step.input || {};
  switch (step.tool) {
    case "search_graph":
      return (
        <>
          <span className="rr-copilot-trace-verb">Searched</span> “{str(input.query)}”
        </>
      );
    case "read_page":
      return (
        <>
          <span className="rr-copilot-trace-verb">Opened</span> <PageRef title={str(input.title)} />
        </>
      );
    case "get_backlinks":
      return (
        <>
          <span className="rr-copilot-trace-verb">Checked references to</span>{" "}
          <PageRef title={str(input.title)} />
        </>
      );
    case "read_daily_notes": {
      const start = str(input.start_date);
      const end = str(input.end_date);
      return (
        <>
          <span className="rr-copilot-trace-verb">Read daily notes</span>{" "}
          {end && end !== start ? `${start} – ${end}` : start}
        </>
      );
    }
    case "read_block":
      return <span className="rr-copilot-trace-verb">Read a block</span>;
    case "propose_add_blocks": {
      const location = str(input.location);
      return (
        <>
          <span className="rr-copilot-trace-verb">Drafted blocks for</span>{" "}
          {!location || location.toLowerCase() === "today" ? "today's note" : describeLocation(location)}
        </>
      );
    }
    case "propose_memory":
      return <span className="rr-copilot-trace-verb">Suggested something to remember</span>;
    case "propose_update_block":
      return <span className="rr-copilot-trace-verb">Drafted an edit to a block</span>;
    default:
      return <span className="rr-copilot-trace-verb">{step.tool}</span>;
  }
}

export const AgentTrace: React.FC<AgentTraceProps> = ({ steps, isStreaming }) => {
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  if (!steps.length) return null;

  const open = userOpen ?? !!isStreaming;
  const working = !!isStreaming && steps.some((s) => s.status === "running");
  // Drafting a proposal isn't "looking through" the graph
  const count = steps.filter((s) => !s.tool.startsWith("propose_")).length;
  const label = working
    ? "Looking through your graph…"
    : count === 0
      ? "Drafted a change for your graph"
      : `Looked through ${count} ${count === 1 ? "place" : "places"} in your graph`;

  return (
    <div className="rr-copilot-trace">
      <button
        type="button"
        className="rr-copilot-trace-head"
        aria-expanded={open}
        onClick={() => setUserOpen(!open)}
      >
        <span className={`rr-copilot-trace-chev${open ? " is-open" : ""}`} aria-hidden="true">
          ▾
        </span>
        {label}
      </button>
      {open && (
        <ul className="rr-copilot-trace-steps">
          {steps.map((step) => {
            // A step still "running" after the stream ended was cut off by a stop or an error.
            const status =
              step.status === "running" && !isStreaming ? "stopped" : step.status;
            return (
              <li key={step.id} className={`rr-copilot-trace-step is-${status}`}>
                {describe(step)}
                {status === "stopped" ? (
                  <span className="rr-copilot-trace-result"> — stopped</span>
                ) : step.summary ? (
                  <span className="rr-copilot-trace-result"> — {step.summary}</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
