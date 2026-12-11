// src/components/HomePanel.tsx
// What the chat shows before the first message: a welcome line for people
// without skills of their own yet, then the skills (theirs and built-in) and what Copilot remembers.
import React, { useState } from "react";
import { Icon } from "@blueprintjs/core";
import { Skill, listSkills } from "../services/skills";
import { SkillsSection } from "./SkillsSection";
import { MemorySection } from "./MemorySection";

interface HomePanelProps {
  onRunSkill: (skill: Skill) => void;
}

export const HomePanel: React.FC<HomePanelProps> = ({ onRunSkill }) => {
  // Read once up front so the welcome line doesn't flash for users with skills
  const [skillCount, setSkillCount] = useState(() => listSkills().length);

  return (
    <div className="rr-copilot-home">
      {skillCount === 0 && (
        <div className="rr-copilot-home-welcome">
          <Icon icon="lightbulb" size={28} />
          <p>Ask about your notes, or run a skill below.</p>
        </div>
      )}
      <SkillsSection onRunSkill={onRunSkill} onSkillCountChange={setSkillCount} />
      <MemorySection />
    </div>
  );
};
