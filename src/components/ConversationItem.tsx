// src/components/ConversationItem.tsx
import React, { useState } from "react";
import { Button, Checkbox } from "@blueprintjs/core";
import { ConversationMetadata } from "../types";

interface ConversationItemProps {
  conversation: ConversationMetadata;
  isActive: boolean;
  onClick: () => void;
  onDelete: (id: string) => void;
  disabled?: boolean;
  /** Selection mode: a click toggles the checkbox instead of opening the chat. */
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
  /** Where a search matched when it wasn't the title, e.g. "…text…". */
  matchSnippet?: string;
}

export const ConversationItem: React.FC<ConversationItemProps> = ({
  conversation,
  isActive,
  onClick,
  onDelete,
  disabled = false,
  selectable = false,
  selected = false,
  onToggleSelect,
  matchSnippet,
}) => {
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDeleteClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    setShowDeleteConfirm(true);
  };

  const handleConfirmDelete = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsDeleting(true);
    try {
      await onDelete(conversation.id);
    } catch (error) {
      console.error("Failed to delete conversation:", error);
    } finally {
      setIsDeleting(false);
      setShowDeleteConfirm(false);
    }
  };

  const handleCancelDelete = (e: React.MouseEvent) => {
    e.stopPropagation();
    setShowDeleteConfirm(false);
  };

  const formatDate = (dateString: string): string => {
    const messageDate = new Date(dateString);
    const now = new Date();
    
    // Reset time to compare dates only
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const msgDate = new Date(messageDate.getFullYear(), messageDate.getMonth(), messageDate.getDate());
    
    const timeString = messageDate.toLocaleTimeString([], { 
      hour: 'numeric', 
      minute: '2-digit',
      hour12: true 
    });
    
    if (msgDate.getTime() === today.getTime()) {
      // Today - just show time
      return timeString;
    } else if (msgDate.getTime() === yesterday.getTime()) {
      // Yesterday
      return `Yesterday, ${timeString}`;
    } else {
      // Other dates - show full date
      const dateString = messageDate.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric', 
        year: 'numeric'
      });
      return `${dateString}, ${timeString}`;
    }
  };

  return (
    <div
      className={`rr-copilot-conversation-item ${isActive ? 'active' : ''} ${disabled ? 'disabled' : ''}`}
      onClick={
        disabled ? undefined : selectable ? () => onToggleSelect?.(conversation.id) : onClick
      }
      style={{
        padding: "10px 14px",
        borderRadius: "6px", // Softer corners like Roam
        cursor: disabled ? "not-allowed" : "pointer",
        backgroundColor: isActive ? "var(--rc-bg, #ffffff)" : "transparent",
        border: isActive ? "1px solid var(--rc-border, #d1d9e0)" : "1px solid transparent", 
        borderLeft: isActive ? "3px solid #5c7cfa" : "3px solid transparent", // Blue accent for active state
        margin: "2px 6px", // Better spacing
        transition: "all 0.2s cubic-bezier(0.4, 0, 0.2, 1)", // Smoother easing
        position: "relative",
        display: "flex",
        flexDirection: "column",
        gap: "4px",
        opacity: disabled ? 0.5 : 1,
        boxShadow: isActive ? "0 1px 3px rgba(0,0,0,0.06)" : "none", // Subtle shadow for active
      }}
      onMouseEnter={(e) => {
        if (disabled) return;
        if (!isActive) {
          e.currentTarget.style.backgroundColor = "var(--rc-bg-subtle, #f8f9fa)";
          e.currentTarget.style.border = "1px solid var(--rc-border, #e8eaed)";
          e.currentTarget.style.borderLeft = "3px solid var(--rc-border-strong, #e1e5e9)";
        }
        // Show delete button on hover
        const deleteBtn = e.currentTarget.querySelector('button[title="Delete conversation"]') as HTMLElement;
        if (deleteBtn) {
          deleteBtn.style.opacity = "0.7";
        }
      }}
      onMouseLeave={(e) => {
        if (disabled) return;
        if (!isActive) {
          e.currentTarget.style.backgroundColor = "transparent";
          e.currentTarget.style.border = "1px solid transparent";
          e.currentTarget.style.borderLeft = "3px solid transparent";
        }
        // Hide delete button when not hovering
        const deleteBtn = e.currentTarget.querySelector('button[title="Delete conversation"]') as HTMLElement;
        if (deleteBtn) {
          deleteBtn.style.opacity = "0.0";
        }
      }}
    >
      {/* Main content */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        {selectable && (
          <Checkbox
            className="rr-copilot-conversation-check"
            checked={selected}
            // The row toggles; a second handler here would undo the click
            onChange={() => undefined}
            tabIndex={-1}
            aria-label={`Select ${conversation.title}`}
          />
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontSize: "13px",
              fontWeight: isActive ? "500" : "400", // Softer weight
              color: isActive ? "var(--rc-text, #202124)" : "var(--rc-text-muted, #5f6368)", // More subtle color hierarchy
              lineHeight: "1.4",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap"
            }}
            title={conversation.title}
          >
            {conversation.title}
          </div>
          
          {/* Date display */}
          <div
            style={{
              fontSize: "11px",
              color: "var(--rc-text-faint, #9aa0a6)",
              marginTop: "2px",
              fontWeight: "400",
            }}
          >
            {formatDate(conversation.lastUpdated)}
          </div>
          {matchSnippet && <div className="rr-copilot-conversation-match">{matchSnippet}</div>}
          
        </div>

        {/* Delete button */}
        {selectable ? null : !showDeleteConfirm ? (
          <Button
            minimal
            small
            icon="trash"
            onClick={handleDeleteClick}
            style={{
              minWidth: "20px",
              minHeight: "20px",
              color: "var(--rc-text-faint, #9ca3af)",
              opacity: 0.0,
              marginLeft: "8px",
              transition: "opacity 0.2s ease"
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.opacity = "1";
              e.currentTarget.style.color = "#f44336";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.opacity = "0.0";
              e.currentTarget.style.color = "var(--rc-text-faint, #9ca3af)";
            }}
            title="Delete conversation"
          />
        ) : (
          <div 
            style={{ 
              display: "flex", 
              gap: "4px",
              marginLeft: "8px"
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <Button
              minimal
              small
              icon={isDeleting ? "refresh" : "tick"}
              onClick={handleConfirmDelete}
              disabled={isDeleting}
              style={{
                minWidth: "20px",
                minHeight: "20px",
                color: "#f44336"
              }}
              title="Confirm delete"
            />
            <Button
              minimal
              small
              icon="cross"
              onClick={handleCancelDelete}
              disabled={isDeleting}
              style={{
                minWidth: "20px",
                minHeight: "20px",
                color: "var(--rc-text-muted, #666)"
              }}
              title="Cancel"
            />
          </div>
        )}
      </div>

      {/* Tags if available */}
      {conversation.tags && conversation.tags.length > 0 && (
        <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
          {conversation.tags.slice(0, 3).map((tag, index) => (
            <span
              key={index}
              style={{
                fontSize: "10px",
                color: "var(--rc-text, #393a3d)",
                backgroundColor: "var(--rc-bg-muted, #f0f0f0)",
                padding: "2px 6px",
                borderRadius: "8px",
                fontWeight: "400"
              }}
            >
              {tag}
            </span>
          ))}
          {conversation.tags.length > 3 && (
            <span
              style={{
                fontSize: "10px",
                color: "var(--rc-text-faint, #999)",
                fontWeight: "400"
              }}
            >
              +{conversation.tags.length - 3}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
