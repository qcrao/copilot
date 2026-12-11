// src/components/SkillsSection.tsx
// The home screen's skills: the user's own (pages under Copilot/Skills/), the
// built-ins they haven't replaced. Skill pages live in
// the graph, so the list is re-read when the user comes back to the window.
import React, { useCallback, useEffect, useState } from "react";
import { Button, Icon } from "@blueprintjs/core";
import {
  Skill,
  createSkill,
  customizeBuiltinSkill,
  listBuiltinSkills,
  listSkills,
  moveCustomTemplatesToSkills,
} from "../services/skills";
import { readLegacyTemplates } from "../services/legacyTemplates";
import { openPage } from "../services/copilotPages";

interface SkillsSectionProps {
  onRunSkill: (skill: Skill) => void;
  /** Reports how many skills of their own the user has */
  onSkillCountChange?: (count: number) => void;
}

const COLLAPSED_KEY = "rr-copilot-skills-collapsed";
const BUILTIN_COLLAPSED_KEY = "rr-copilot-builtin-skills-collapsed";
// Longer lists show the first few and a "Show N more" toggle
const VISIBLE_SKILLS = 4;

const readFlag = (key: string) => {
  try {
    return localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
};

const writeFlag = (key: string, value: boolean) => {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Storage can be unavailable (private mode); the toggle still works for this session.
  }
};

export const usePersistentFlag = (key: string): [boolean, () => void] => {
  const [value, setValue] = useState(() => readFlag(key));
  const toggle = useCallback(() => {
    setValue((prev) => {
      writeFlag(key, !prev);
      return !prev;
    });
  }, [key]);
  return [value, toggle];
};

const SkillRow: React.FC<{
  skill: Skill;
  onRun: (skill: Skill) => void;
}> = ({ skill, onRun }) => (
  <div className="rr-copilot-skill-row">
    <button type="button" className="rr-copilot-skill-run" onClick={() => onRun(skill)} title={`Run ${skill.name}`}>
      <Icon
        icon={(skill.builtin?.icon as any) || "lightning"}
        size={14}
        className={`rr-copilot-skill-icon${skill.builtin ? " is-builtin" : ""}`}
      />
      <span className="rr-copilot-skill-text">
        <span className="rr-copilot-skill-name">{skill.name}</span>
        {skill.description && <span className="rr-copilot-skill-desc">{skill.description}</span>}
      </span>
    </button>
    {skill.builtin ? (
      <Button
        minimal
        small
        icon="edit"
        className="rr-copilot-skill-edit"
        title="Customize: copy to an editable skill page"
        onClick={() => void customizeBuiltinSkill(skill.builtin!)}
      />
    ) : (
      <Button
        minimal
        small
        icon="edit"
        className="rr-copilot-skill-edit"
        title="Edit skill page"
        onClick={() => void openPage(skill.title)}
      />
    )}
  </div>
);

export const SkillsSection: React.FC<SkillsSectionProps> = ({ onRunSkill, onSkillCountChange }) => {
  const [skills, setSkills] = useState<Skill[]>(() => listSkills());
  const [builtins, setBuiltins] = useState<Skill[]>(() => listBuiltinSkills());
  const [legacyCount, setLegacyCount] = useState(0);
  const [isMoving, setIsMoving] = useState(false);
  const [collapsed, toggleCollapsed] = usePersistentFlag(COLLAPSED_KEY);
  const [builtinCollapsed, toggleBuiltinCollapsed] = usePersistentFlag(BUILTIN_COLLAPSED_KEY);
  const [showAll, setShowAll] = useState(false);
  const [showAllBuiltins, setShowAllBuiltins] = useState(false);

  const refresh = useCallback(() => {
    const own = listSkills();
    setSkills(own);
    setBuiltins(listBuiltinSkills(own));
  }, []);

  const refreshLegacy = useCallback(() => {
    readLegacyTemplates()
      .then((templates) => setLegacyCount(templates.length))
      .catch(() => setLegacyCount(0));
  }, []);

  useEffect(() => {
    onSkillCountChange?.(skills.length);
  }, [skills.length, onSkillCountChange]);

  useEffect(() => {
    refresh();
    refreshLegacy();
    const onFocus = () => {
      refresh();
      refreshLegacy();
    };
    window.addEventListener("focus", onFocus);
    // Skill pages are usually edited in Roam right next to the sidebar
    const timer = setInterval(refresh, 5000);
    return () => {
      window.removeEventListener("focus", onFocus);
      clearInterval(timer);
    };
  }, [refresh, refreshLegacy]);

  const handleNewSkill = async () => {
    try {
      await createSkill("My skill");
      refresh();
    } catch (error) {
      console.error("Could not create a skill page:", error);
    }
  };

  const handleMoveTemplates = async () => {
    setIsMoving(true);
    try {
      await moveCustomTemplatesToSkills();
      refresh();
    } catch (error) {
      console.error("Could not move templates to skills:", error);
    } finally {
      setIsMoving(false);
      refreshLegacy();
    }
  };

  const visibleSkills = showAll ? skills : skills.slice(0, VISIBLE_SKILLS);
  const total = skills.length + builtins.length;

  return (
    <div className="rr-copilot-skills">
      <div className="rr-copilot-skills-head">
        <button
          type="button"
          className="rr-copilot-section-toggle"
          onClick={toggleCollapsed}
          aria-expanded={!collapsed}
          title={collapsed ? "Show skills" : "Hide skills"}
        >
          <Icon icon={collapsed ? "chevron-right" : "chevron-down"} size={14} />
          <h3>Skills</h3>
          {collapsed && total > 0 && <span className="rr-copilot-section-count">{total}</span>}
        </button>
        <button type="button" className="rr-copilot-skills-new" onClick={handleNewSkill}>
          <Icon icon="plus" size={12} /> New skill
        </button>
      </div>

      {!collapsed && (
        <>
          {legacyCount > 0 && (
            <div className="rr-copilot-skills-migrate">
              <span>
                {legacyCount === 1
                  ? "You have 1 custom template. Templates are now skills: turn it into a skill page you can edit in Roam. The template is hidden, not deleted."
                  : `You have ${legacyCount} custom templates. Templates are now skills: turn them into skill pages you can edit in Roam. The templates are hidden, not deleted.`}
              </span>
              <button type="button" onClick={handleMoveTemplates} disabled={isMoving}>
                {isMoving ? "Moving…" : "Move to skills"}
              </button>
            </div>
          )}

          {skills.length > 0 ? (
            <>
              <div className="rr-copilot-skills-list">
                {visibleSkills.map((skill) => (
                  <SkillRow key={skill.uid} skill={skill} onRun={onRunSkill} />
                ))}
              </div>
              {skills.length > VISIBLE_SKILLS && (
                <Button
                  minimal
                  small
                  className="rr-copilot-section-action rr-copilot-skills-more"
                  rightIcon={showAll ? "chevron-up" : "chevron-down"}
                  text={showAll ? "Show fewer" : `Show ${skills.length - VISIBLE_SKILLS} more`}
                  onClick={() => setShowAll((prev) => !prev)}
                />
              )}
            </>
          ) : (
            <p className="rr-copilot-skills-empty">
              A skill is a page under <code>Copilot/Skills/</code> that tells Copilot what to do. Run one from here or
              with <code>/</code> in the input. Start from <strong>New skill</strong>, or customize a built-in below.
            </p>
          )}

          {builtins.length > 0 && (
            <>
              <button
                type="button"
                className="rr-copilot-section-toggle rr-copilot-builtin-toggle"
                onClick={toggleBuiltinCollapsed}
                aria-expanded={!builtinCollapsed}
              >
                <Icon icon={builtinCollapsed ? "chevron-right" : "chevron-down"} size={12} />
                <span>Built-in</span>
                {builtinCollapsed && <span className="rr-copilot-section-count">{builtins.length}</span>}
              </button>
              {!builtinCollapsed && (
                <>
                  <div className="rr-copilot-skills-list">
                    {(showAllBuiltins ? builtins : builtins.slice(0, VISIBLE_SKILLS)).map((skill) => (
                      <SkillRow key={skill.uid} skill={skill} onRun={onRunSkill} />
                    ))}
                  </div>
                  {builtins.length > VISIBLE_SKILLS && (
                    <Button
                      minimal
                      small
                      className="rr-copilot-section-action rr-copilot-skills-more"
                      rightIcon={showAllBuiltins ? "chevron-up" : "chevron-down"}
                      text={showAllBuiltins ? "Show fewer" : `Show ${builtins.length - VISIBLE_SKILLS} more`}
                      onClick={() => setShowAllBuiltins((prev) => !prev)}
                    />
                  )}
                </>
              )}
            </>
          )}
        </>
      )}

    </div>
  );
};
