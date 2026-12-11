// src/components/ProposalCard.tsx
// A change Copilot wants to make to the graph. Shows exactly what will be
// written (Roam syntax kept, nothing clipped; block refs shown the way Roam
// will render them, with the raw ((uid)) on hover) and writes only on Apply.
import React, { useState } from "react";
import { Button } from "@blueprintjs/core";
import { ProposedBlock, WriteProposal } from "../types";
import { countBlocks, outlineToText, parseOutline } from "../services/writeTools";
import { getBlockText } from "../services/blockActions";

export type ProposalAction = "apply" | "undo" | "discard";

interface ProposalCardProps {
  proposal: WriteProposal;
  onAction: (proposal: WriteProposal, action: ProposalAction) => void;
}

function openPage(title: string) {
  try {
    (window as any).roamAlphaAPI?.ui?.mainWindow?.openPage?.({ page: { title } });
  } catch (error) {
    console.warn("Could not open page:", error);
  }
}

const BLOCK_REF = /\(\(([^()\s]+)\)\)/g;

/** Text with each ((uid)) shown as the referenced block's text, as Roam renders it. */
const WithRefs: React.FC<{ text: string }> = ({ text: raw }) => {
  // Show TODO/DONE markers as checkboxes, as Roam will render them
  const text = raw.replace(/\{\{\[\[TODO\]\]\}\}\s*/g, "☐ ").replace(/\{\{\[\[DONE\]\]\}\}\s*/g, "☑ ");
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(BLOCK_REF)) {
    const index = match.index ?? 0;
    const refText = getBlockText(match[1]);
    if (refText === null) continue; // Unknown uid: leave the raw text visible
    parts.push(text.slice(last, index));
    parts.push(
      <span key={index} className="rr-copilot-proposal-ref" title={match[0]}>
        {refText.length > 60 ? `${refText.slice(0, 59)}…` : refText}
      </span>
    );
    last = index + match[0].length;
  }
  if (!parts.length) return <>{text}</>;
  parts.push(text.slice(last));
  return <>{parts}</>;
};

const GhostBlocks: React.FC<{ blocks: ProposedBlock[] }> = ({ blocks }) => (
  <ul className="rr-copilot-proposal-blocks">
    {blocks.map((block, i) => (
      <li key={i}>
        <span className="rr-copilot-proposal-text">
          <WithRefs text={block.text} />
        </span>
        {block.children.length > 0 && <GhostBlocks blocks={block.children} />}
      </li>
    ))}
  </ul>
);

export const ProposalCard: React.FC<ProposalCardProps> = ({ proposal: original, onAction }) => {
  const [draft, setDraft] = useState<string | null>(null);
  const [draftError, setDraftError] = useState("");
  // User edits made with "Edit first"; applied on top of the model's proposal
  const [edits, setEdits] = useState<Pick<WriteProposal, "blocks" | "newText"> | null>(null);
  const proposal: WriteProposal =
    edits && original.status === "pending" ? { ...original, ...edits } : original;

  const { status } = proposal;
  const isAdd = proposal.kind === "add";
  const count = countBlocks(proposal.blocks);
  const target = proposal.target;
  const pending = status === "pending";
  const done = status === "applied";
  const plural = (n: number) => `${n} block${n === 1 ? "" : "s"}`;

  // Apply the edited draft (if any) on top of the proposal
  const withDraft = (): WriteProposal | null => {
    if (draft === null) return proposal;
    try {
      if (isAdd) {
        const blocks = parseOutline(draft);
        if (blocks.length === 0) throw new Error("Add at least one block.");
        return { ...proposal, blocks };
      }
      const text = draft.trim();
      if (!text) throw new Error("The block text can't be empty.");
      return { ...proposal, newText: text };
    } catch (error: any) {
      setDraftError(error?.message || String(error));
      return null;
    }
  };

  const finishEditing = () => {
    const next = withDraft();
    if (!next) return;
    setDraftError("");
    setDraft(null);
    setEdits({ blocks: next.blocks, newText: next.newText });
  };

  const written = done || status === "undone";
  const settled = status === "discarded" || status === "failed";
  const verb = isAdd
    ? written
      ? "Added to"
      : settled
        ? "Proposed for"
        : "Will add to"
    : written
      ? "Changed a block"
      : settled
        ? "Proposed a change to a block"
        : "Will change a block";

  // Read the parent's current text: another card (e.g. "Break into sub-blocks")
  // may have rewritten it since this proposal was drafted
  const parentText =
    (target?.parentBlockUid && getBlockText(target.parentBlockUid)) || target?.parentBlockText;

  return (
    <div className={`rr-copilot-proposal is-${status}`}>
      <div className="rr-copilot-proposal-where">
        {verb}
        {isAdd && target && (
          <>
            {" "}
            <button type="button" className="rr-copilot-proposal-page" onClick={() => openPage(target.pageTitle)}>
              {target.pageTitle}
            </button>
            {parentText && (
              <span className="rr-copilot-proposal-parent">
                {" "}› {parentText.length > 50 ? `${parentText.slice(0, 49)}…` : parentText}
              </span>
            )}
            {target.createsPage && pending && <span className="rr-copilot-proposal-tag">new page</span>}
            {target.position === "first" && pending && <span className="rr-copilot-proposal-tag">at the top</span>}
          </>
        )}
      </div>

      {draft !== null ? (
        <div className="rr-copilot-proposal-edit">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={Math.min(14, Math.max(3, draft.split("\n").length + 1))}
            aria-label={isAdd ? "Blocks to add, one per line" : "New block text"}
            spellCheck={false}
          />
          {isAdd && <div className="rr-copilot-proposal-hint">One block per line, starting with "- ". Indent two spaces to nest.</div>}
          {draftError && (
            <div className="rr-copilot-proposal-error" role="alert">
              {draftError}
            </div>
          )}
        </div>
      ) : isAdd ? (
        <GhostBlocks blocks={proposal.blocks || []} />
      ) : (
        <div className="rr-copilot-proposal-diff">
          <del>{proposal.oldText}</del>
          <span className="rr-copilot-proposal-text">
            <WithRefs text={proposal.newText || ""} />
          </span>
        </div>
      )}

      {proposal.error && (
        <div className="rr-copilot-proposal-error" role="alert">
          {proposal.error}
        </div>
      )}

      {(pending || status === "applying") && (
        <div className="rr-copilot-proposal-actions">
          {draft !== null ? (
            <Button small intent="primary" icon="tick" text="Done editing" onClick={finishEditing} />
          ) : (
            <>
              <Button
                small
                intent="primary"
                icon={isAdd ? "add" : "tick"}
                loading={status === "applying"}
                text={isAdd ? `Add ${plural(count)}` : "Apply change"}
                onClick={() => onAction(proposal, "apply")}
              />
              <Button
                small
                minimal
                icon="edit"
                text="Edit"
                title="Edit before applying"
                disabled={status === "applying"}
                onClick={() => {
                  setDraft(isAdd ? outlineToText(proposal.blocks) : proposal.newText || "");
                  setDraftError("");
                }}
              />
              <Button
                small
                minimal
                text="Discard"
                disabled={status === "applying"}
                onClick={() => onAction(proposal, "discard")}
              />
            </>
          )}
        </div>
      )}

      {done && (
        <div className="rr-copilot-proposal-receipt">
          {isAdd ? `Added ${plural(proposal.written?.blocks.length ?? count)}.` : "Changed."}
          <Button small minimal icon="undo" text="Undo" onClick={() => onAction(proposal, "undo")} />
        </div>
      )}
      {status === "undone" && <div className="rr-copilot-proposal-note">Undone.</div>}
      {status === "discarded" && <div className="rr-copilot-proposal-note">Discarded.</div>}
    </div>
  );
};
