// src/components/ModelSelector.tsx
// Model picker in the chat input toolbar: a minimal Blueprint button that opens
// a menu of the available models, grouped by provider.
import React, { useMemo, useState } from "react";
import { Button, Icon, InputGroup, Menu, MenuDivider, MenuItem, Popover, Position } from "@blueprintjs/core";
import { getModelDisplayInfo } from "../utils/iconUtils";

interface ModelSelectorProps {
  value: string;
  onChange: (model: string, provider?: string) => void;
  options: Array<{ model: string; provider: string; providerName: string }>;
  disabled?: boolean;
  isLoading?: boolean;
}

// Show a filter box once the list gets long
const FILTER_THRESHOLD = 10;

/** Provider logo on a white tile (logos are dark, so the tile stays white in dark mode too). */
const ModelLogo: React.FC<{ model: string; provider: string }> = ({ model, provider }) => {
  const info = getModelDisplayInfo(model, provider);
  const [failed, setFailed] = useState(false);
  return (
    <span className={`rr-copilot-model-logo${info.isLocal ? " is-local" : ""}`} aria-hidden="true">
      {info.blueprintIcon ? (
        <Icon icon={info.blueprintIcon} size={12} style={{ color: info.color || "#666" }} />
      ) : info.iconUrl && !failed ? (
        <img src={info.iconUrl} alt="" onError={() => setFailed(true)} />
      ) : (
        <span>{info.fallbackIcon || "🤖"}</span>
      )}
    </span>
  );
};

export const ModelSelector: React.FC<ModelSelectorProps> = ({
  value,
  onChange,
  options,
  disabled = false,
  isLoading = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [filter, setFilter] = useState("");

  const selected = options.find((option) => option.model === value);
  const selectedName = selected ? getModelDisplayInfo(selected.model, selected.provider).name : "";

  const groups = useMemo(() => {
    const query = filter.trim().toLowerCase();
    const byProvider = new Map<string, typeof options>();
    for (const option of options) {
      const name = getModelDisplayInfo(option.model, option.provider).name;
      if (query && !`${name} ${option.model} ${option.providerName}`.toLowerCase().includes(query)) continue;
      const list = byProvider.get(option.providerName) || [];
      list.push(option);
      byProvider.set(option.providerName, list);
    }
    return Array.from(byProvider.entries());
  }, [options, filter]);

  const menu = (
    <div className="rr-copilot-model-menu">
      {options.length > FILTER_THRESHOLD && (
        <InputGroup
          small
          autoFocus
          leftIcon="search"
          placeholder="Filter models"
          value={filter}
          onChange={(event: React.ChangeEvent<HTMLInputElement>) => setFilter(event.target.value)}
          className="rr-copilot-model-filter"
        />
      )}
      <Menu>
        {groups.length === 0 && <MenuItem disabled text="No matching models" />}
        {groups.map(([providerName, models]) => (
          <React.Fragment key={providerName}>
            {groups.length > 1 && <MenuDivider title={providerName} />}
            {models.map((option) => (
              <MenuItem
                key={`${option.provider}:${option.model}`}
                icon={<ModelLogo model={option.model} provider={option.provider} />}
                text={getModelDisplayInfo(option.model, option.provider).name}
                labelElement={option.model === value ? <Icon icon="tick" size={12} /> : undefined}
                active={option.model === value}
                title={option.model}
                onClick={() => {
                  onChange(option.model, option.provider);
                  setIsOpen(false);
                  setFilter("");
                }}
              />
            ))}
          </React.Fragment>
        ))}
      </Menu>
    </div>
  );

  return (
    <Popover
      content={menu}
      position={Position.TOP_LEFT}
      minimal
      popoverClassName="rr-copilot-popover"
      isOpen={isOpen}
      onInteraction={(next: boolean) => {
        setIsOpen(next);
        if (!next) setFilter("");
      }}
      disabled={disabled || isLoading}
    >
      <Button
        minimal
        small
        className="rr-copilot-model-button"
        disabled={disabled || isLoading}
        icon={selected ? <ModelLogo model={selected.model} provider={selected.provider} /> : undefined}
        rightIcon="caret-down"
        text={isLoading ? "Loading models…" : selectedName || "Select model"}
        title={selected ? `${selected.providerName} · ${selected.model}` : undefined}
      />
    </Popover>
  );
};
