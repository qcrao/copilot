// src/components/SkillsSection.tsx
// The user's skills (pages under Copilot/Skills/) and memory, shown above the
// prompt templates. Both live in the graph, so the list is re-read whenever
// the user comes back to the window.
import React, { useCallback, useEffect, useState } from "react";
import { Icon } from "@blueprintjs/core";
import { PromptTemplate } from "../types";
import { PromptCard } from "./PromptCard";
import { Skill, createSkill, listSkills, moveCustomTemplatesToSkills } from "../services/skills";
import { UserTemplateService } from "../services/userTemplateService";
import { MEMORY_PAGE, memoryEnabled, readMemory } from "../services/memory";
import { openPage } from "../services/copilotPages";

interface SkillsSectionProps {
  onRunSkill: (skill: Skill) => void;
  /** Called after templates were moved, so the template grid can reload */
  onTemplatesChanged?: () => void;
}

const asCard = (skill: Skill): PromptTemplate => ({
  id: skill.uid,
  title: skill.name,
  description: skill.description || "Your skill",
  prompt: "",
  category: "skills",
  icon: "lightning",
  color: "#D9822B",
  requiresContext: false,
});

export const SkillsSection: React.FC<SkillsSectionProps> = ({ onRunSkill, onTemplatesChanged }) => {
  const [skills, setSkills] = useState<Skill[]>([]);
  const [memoryCount, setMemoryCount] = useState(0);
  const [customTemplateCount, setCustomTemplateCount] = useState(0);
  const [isMoving, setIsMoving] = useState(false);

  const refresh = useCallback(() => {
    setSkills(listSkills());
    setMemoryCount(memoryEnabled() ? readMemory().count : 0);
    UserTemplateService.getVisibleCustomTemplates()
      .then((templates) => setCustomTemplateCount(templates.length))
      .catch(() => setCustomTemplateCount(0));
  }, []);

  const handleMoveTemplates = async () => {
    setIsMoving(true);
    try {
      await moveCustomTemplatesToSkills();
      setCustomTemplateCount(0);
      refresh();
      onTemplatesChanged?.();
    } catch (error) {
      console.error("Could not move templates to skills:", error);
    } finally {
      setIsMoving(false);
    }
  };

  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    // Skill pages are usually edited in Roam right next to the sidebar
    const timer = setInterval(refresh, 5000);
    return () => {
      window.removeEventListener("focus", refresh);
      clearInterval(timer);
    };
  }, [refresh]);

  const handleNewSkill = async () => {
    try {
      await createSkill();
      refresh();
    } catch (error) {
      console.error("Could not create a skill page:", error);
    }
  };

  return (
    <div className="rr-copilot-skills">
      <div className="rr-copilot-skills-head">
        <h3>Your skills</h3>
        <button type="button" className="rr-copilot-skills-new" onClick={handleNewSkill}>
          <Icon icon="plus" size={12} /> New skill
        </button>
      </div>

      {skills.length > 0 ? (
        <div className="rr-copilot-skills-grid">
          {skills.map((skill) => (
            <PromptCard
              key={skill.uid}
              template={asCard(skill)}
              onClick={() => onRunSkill(skill)}
            />
          ))}
        </div>
      ) : (
        <p className="rr-copilot-skills-empty">
          A skill is a page under <code>Copilot/Skills/</code> whose outline tells Copilot what to do, such as a
          weekly review. Write it once, run it from here or with <code>/</code> in the input.
        </p>
      )}

      {customTemplateCount > 0 && (
        <div className="rr-copilot-skills-migrate">
          <span>
            {customTemplateCount === 1
              ? "You have 1 custom template. Turn it into a skill page you can edit in Roam? The template is hidden, not deleted."
              : `You have ${customTemplateCount} custom templates. Turn them into skill pages you can edit in Roam? The templates are hidden, not deleted.`}
          </span>
          <button type="button" onClick={handleMoveTemplates} disabled={isMoving}>
            {isMoving ? "Moving…" : "Move to skills"}
          </button>
        </div>
      )}

      {memoryEnabled() && (
        <button type="button" className="rr-copilot-memory-link" onClick={() => openPage(MEMORY_PAGE)} disabled={!memoryCount}>
          <Icon icon="bookmark" size={12} />
          {memoryCount
            ? `Copilot remembers ${memoryCount} thing${memoryCount === 1 ? "" : "s"} about you`
            : "Copilot has no memories yet. Tell it what to remember."}
        </button>
      )}
    </div>
  );
};
