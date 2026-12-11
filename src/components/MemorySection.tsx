// src/components/MemorySection.tsx
// What Copilot remembers about the user (the Copilot/Memory page), on the home
// screen: read, add and forget facts without leaving the chat.
import React, { useCallback, useEffect, useState } from "react";
import { Button, Icon, InputGroup } from "@blueprintjs/core";
import {
  MEMORY_PAGE,
  addMemoryFact,
  deleteMemoryFact,
  listMemoryFacts,
  memoryEnabled,
} from "../services/memory";
import { openPage } from "../services/copilotPages";
import { usePersistentFlag } from "./SkillsSection";

const COLLAPSED_KEY = "rr-copilot-memory-collapsed";
const VISIBLE_FACTS = 5;

export const MemorySection: React.FC = () => {
  const [facts, setFacts] = useState(() => listMemoryFacts());
  const [collapsed, toggleCollapsed] = usePersistentFlag(COLLAPSED_KEY);
  const [showAll, setShowAll] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => setFacts(listMemoryFacts()), []);

  useEffect(() => {
    window.addEventListener("focus", refresh);
    // The page can be edited in Roam right next to the sidebar
    const timer = setInterval(refresh, 5000);
    return () => {
      window.removeEventListener("focus", refresh);
      clearInterval(timer);
    };
  }, [refresh]);

  if (!memoryEnabled()) return null;

  const add = async () => {
    if (!draft.trim() || busy) return;
    setBusy(true);
    try {
      await addMemoryFact(draft);
      setDraft("");
      refresh();
    } finally {
      setBusy(false);
    }
  };

  const forget = async (uid: string) => {
    await deleteMemoryFact(uid);
    refresh();
  };

  const visible = showAll ? facts : facts.slice(0, VISIBLE_FACTS);

  return (
    <div className="rr-copilot-skills rr-copilot-memory">
      <div className="rr-copilot-skills-head">
        <button
          type="button"
          className="rr-copilot-section-toggle"
          onClick={toggleCollapsed}
          aria-expanded={!collapsed}
        >
          <Icon icon={collapsed ? "chevron-right" : "chevron-down"} size={12} />
          <span>Memory</span>
          {collapsed && facts.length > 0 && <span className="rr-copilot-section-count">{facts.length}</span>}
        </button>
        {facts.length > 0 && (
          <Button minimal small icon="document-open" onClick={() => openPage(MEMORY_PAGE)} title="Open the memory page">
            Open
          </Button>
        )}
      </div>

      {!collapsed && (
        <>
          {facts.length === 0 && (
            <p className="rr-copilot-memory-empty">
              Nothing yet. Add a fact below, or ask Copilot to remember something (or run /remember in a chat).
            </p>
          )}
          {facts.length > 0 && (
            <ul className="rr-copilot-memory-list">
              {visible.map((fact) => (
                <li key={fact.uid} className="rr-copilot-memory-fact">
                  <span title={fact.text}>{fact.text}</span>
                  <Button
                    minimal
                    small
                    icon="cross"
                    className="rr-copilot-memory-forget"
                    onClick={() => forget(fact.uid)}
                    title="Forget this"
                  />
                </li>
              ))}
            </ul>
          )}
          {facts.length > VISIBLE_FACTS && (
            <Button
              minimal
              small
              className="rr-copilot-section-action rr-copilot-skills-more"
              rightIcon={showAll ? "chevron-up" : "chevron-down"}
              text={showAll ? "Show fewer" : `Show ${facts.length - VISIBLE_FACTS} more`}
              onClick={() => setShowAll((prev) => !prev)}
            />
          )}
          <InputGroup
            small
            className="rr-copilot-memory-input"
            placeholder="Add something Copilot should know about you"
            value={draft}
            disabled={busy}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) => setDraft(event.target.value)}
            onKeyDown={(event: React.KeyboardEvent<HTMLInputElement>) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void add();
              }
            }}
            rightElement={
              draft.trim() ? <Button minimal small icon="plus" onClick={() => void add()} title="Add" /> : undefined
            }
          />
        </>
      )}
    </div>
  );
};
