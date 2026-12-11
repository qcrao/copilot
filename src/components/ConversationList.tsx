// src/components/ConversationList.tsx
import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  Button,
  Checkbox,
  Icon,
  InputGroup,
  Menu,
  MenuDivider,
  MenuItem,
  Popover,
  Position,
  Spinner,
} from "@blueprintjs/core";
import { ConversationMetadata } from "../types";
import { ConversationService } from "../services/conversationService";
import { ConversationItem } from "./ConversationItem";

interface ConversationListProps {
  isVisible: boolean;
  onToggle: () => void;
  currentConversationId: string | null;
  onConversationSelect: (conversationId: string) => void;
  onNewConversation: () => void;
  isLoading: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const olderThan = (conversations: ConversationMetadata[], days: number) => {
  const cutoff = Date.now() - days * DAY_MS;
  return conversations.filter((c) => new Date(c.lastUpdated).getTime() < cutoff);
};

/** A short excerpt around the first match in a conversation's text. */
function snippetAround(text: string, query: string): string {
  const at = text.indexOf(query);
  if (at < 0) return "";
  const start = Math.max(0, at - 24);
  const end = Math.min(text.length, at + query.length + 40);
  const body = text
    .slice(start, end)
    .replace(/\(\([A-Za-z0-9_-]{9}\)\)/g, "") // block refs mean nothing out of context
    .replace(/\s+/g, " ")
    .trim();
  return `${start > 0 ? "…" : ""}${body}${end < text.length ? "…" : ""}`;
}

export const ConversationList: React.FC<ConversationListProps> = ({
  isVisible,
  onToggle,
  currentConversationId,
  onConversationSelect,
  onNewConversation,
  isLoading,
}) => {
  const [conversations, setConversations] = useState<ConversationMetadata[]>([]);
  const [searchIndex, setSearchIndex] = useState<Map<string, string>>(new Map());
  const [isListLoading, setIsListLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Selection mode for batch delete
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadConversations = useCallback(async () => {
    setIsRefreshing(true);
    setIsListLoading(true);
    try {
      setConversations(await ConversationService.loadConversations());
      setSearchIndex(ConversationService.loadSearchIndex());
    } catch (error) {
      console.error("Failed to load conversations:", error);
    } finally {
      setIsListLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  // Refresh whenever the list is shown
  useEffect(() => {
    if (isVisible) loadConversations();
  }, [isVisible, loadConversations]);

  const exitSelection = useCallback(() => {
    setSelecting(false);
    setSelectedIds(new Set());
    setConfirmDelete(false);
  }, []);

  // Leaving the panel ends selection mode
  useEffect(() => {
    if (!isVisible) exitSelection();
  }, [isVisible, exitSelection]);

  const query = searchQuery.trim().toLowerCase();
  const { filtered, snippets } = useMemo(() => {
    const snippets = new Map<string, string>();
    if (!query) return { filtered: conversations, snippets };
    const filtered = conversations.filter((conv) => {
      if (conv.title.toLowerCase().includes(query)) return true;
      if (conv.tags?.some((tag) => tag.toLowerCase().includes(query))) return true;
      const text = searchIndex.get(conv.id);
      if (text && text.includes(query)) {
        snippets.set(conv.id, snippetAround(text, query));
        return true;
      }
      return false;
    });
    return { filtered, snippets };
  }, [conversations, searchIndex, query]);

  // Only conversations still on screen count as selected, so a search can't
  // leave hidden ones queued for deletion
  const visibleSelected = useMemo(
    () => filtered.filter((c) => selectedIds.has(c.id)).map((c) => c.id),
    [filtered, selectedIds]
  );
  const allVisibleSelected = filtered.length > 0 && visibleSelected.length === filtered.length;

  const toggleSelect = useCallback((id: string) => {
    setConfirmDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = () => {
    setConfirmDelete(false);
    setSelectedIds(allVisibleSelected ? new Set() : new Set(filtered.map((c) => c.id)));
  };

  /** Enter selection mode with these conversations ticked (and the search cleared). */
  const startSelection = (ids: string[]) => {
    setSearchQuery("");
    setSelecting(true);
    setConfirmDelete(false);
    setSelectedIds(new Set(ids));
  };

  const deleteSelected = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    const ids = visibleSelected;
    setIsDeleting(true);
    try {
      // Leave the open chat first, so it isn't saved back under a deleted id
      if (currentConversationId && ids.includes(currentConversationId)) onNewConversation();
      await ConversationService.deleteConversations(ids);
      exitSelection();
      await loadConversations();
    } catch (error) {
      console.error("Failed to delete conversations:", error);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDeleteConversation = useCallback(
    async (conversationId: string) => {
      await ConversationService.deleteConversation(conversationId);
      if (conversationId === currentConversationId) onNewConversation();
      await loadConversations();
    },
    [currentConversationId, onNewConversation, loadConversations]
  );

  const older30 = olderThan(conversations, 30);
  const older90 = olderThan(conversations, 90);

  const cleanupMenu = (
    <Menu className="rr-copilot-cleanup-menu">
      <MenuItem icon="tick" text="Select conversations" onClick={() => startSelection([])} />
      <MenuDivider />
      <MenuItem
        icon="history"
        text="Not updated in 30 days"
        label={String(older30.length)}
        disabled={older30.length === 0}
        onClick={() => startSelection(older30.map((c) => c.id))}
      />
      <MenuItem
        icon="history"
        text="Not updated in 90 days"
        label={String(older90.length)}
        disabled={older90.length === 0}
        onClick={() => startSelection(older90.map((c) => c.id))}
      />
      <MenuItem
        icon="trash"
        text="All conversations"
        label={String(conversations.length)}
        onClick={() => startSelection(conversations.map((c) => c.id))}
      />
    </Menu>
  );

  return (
    <div
      className="rr-copilot-conversation-list-panel"
      style={{
        position: "absolute",
        left: "0",
        top: "0",
        bottom: "0",
        width: "280px",
        backgroundColor: "var(--rc-bg-subtle, #fbfcfd)",
        borderLeft: "1px solid var(--rc-border, #e1e5e9)",
        borderRight: "1px solid var(--rc-border, #e1e5e9)",
        display: "flex",
        flexDirection: "column",
        zIndex: 1001,
        boxShadow: "0 0 12px rgba(0,0,0,0.04), 1px 0 4px rgba(0,0,0,0.06)",
        transform: isVisible ? "translateX(0)" : "translateX(-100%)",
        transition: "transform 0.3s cubic-bezier(0.4, 0, 0.2, 1)",
      }}
    >
      {/* Header */}
      <div
        style={{
          height: "45px",
          padding: "0 10px 0 16px",
          borderBottom: "1px solid var(--rc-border, #e8eaed)",
          backgroundColor: "var(--rc-bg-muted, #f1f3f4)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <Icon icon="chat" size={16} color="#5c7080" />
          <span
            style={{
              fontSize: "13px",
              fontWeight: "500",
              color: "var(--rc-text-muted, #5c7080)",
              letterSpacing: "0.3px",
            }}
          >
            Chat History
          </span>
        </div>

        <div style={{ display: "flex", gap: "2px" }}>
          <Button
            minimal
            small
            icon="refresh"
            onClick={loadConversations}
            title={isRefreshing ? "Refreshing..." : "Refresh list"}
            disabled={isRefreshing}
            className={isRefreshing ? "rr-copilot-refresh-spinning" : ""}
          />
          {conversations.length > 0 && !selecting && (
            <Popover
              content={cleanupMenu}
              position={Position.BOTTOM_RIGHT}
              minimal
              popoverClassName="rr-copilot-popover"
            >
              <Button minimal small icon="trash" title="Clean up conversations" />
            </Popover>
          )}
          <Button minimal small icon="chevron-left" onClick={onToggle} title="Hide chat list" />
        </div>
      </div>

      {/* Search */}
      <div style={{ padding: "10px 16px 6px", backgroundColor: "var(--rc-bg-subtle, #fbfcfd)" }}>
        <InputGroup
          placeholder="Search titles and messages..."
          value={searchQuery}
          onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
            setSearchQuery(event.target.value);
            setConfirmDelete(false);
          }}
          leftIcon="search"
          rightElement={
            searchQuery ? (
              <Button
                minimal
                small
                icon="cross"
                onClick={() => {
                  setSearchQuery("");
                  setConfirmDelete(false);
                }}
                title="Clear search"
              />
            ) : undefined
          }
          small
        />
      </div>

      {/* Selection bar */}
      {selecting && (
        <div className="rr-copilot-selection-bar">
          <Checkbox
            checked={allVisibleSelected}
            indeterminate={visibleSelected.length > 0 && !allVisibleSelected}
            onChange={toggleSelectAll}
            label={visibleSelected.length ? `${visibleSelected.length} selected` : "All"}
            disabled={filtered.length === 0 || isDeleting}
          />
          <div style={{ display: "flex", gap: "4px", marginLeft: "auto" }}>
            <Button
              small
              intent="danger"
              icon={confirmDelete ? "warning-sign" : "trash"}
              loading={isDeleting}
              disabled={visibleSelected.length === 0 || isLoading}
              onClick={deleteSelected}
              title={isLoading ? "Wait for the reply to finish" : undefined}
            >
              {confirmDelete ? `Delete ${visibleSelected.length}?` : "Delete"}
            </Button>
            <Button small minimal onClick={exitSelection} disabled={isDeleting}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {/* Conversation List */}
      <div style={{ flex: 1, overflowY: "auto", padding: "4px 6px 8px" }}>
        {isListLoading && conversations.length === 0 ? (
          <div style={{ display: "flex", justifyContent: "center", alignItems: "center", height: "100px" }}>
            <Spinner size={24} />
          </div>
        ) : filtered.length === 0 ? (
          <div
            style={{
              textAlign: "center",
              color: "var(--rc-text-muted, #666)",
              fontSize: "13px",
              padding: "40px 20px",
              lineHeight: "1.5",
            }}
          >
            <Icon icon={query ? "search" : "chat"} size={32} style={{ opacity: 0.3, marginBottom: "12px" }} />
            {query ? (
              <div>No matching conversations</div>
            ) : (
              <>
                <div>No saved conversations yet</div>
                <div style={{ marginTop: "8px", fontSize: "12px" }}>
                  Conversations are saved after chatting
                </div>
              </>
            )}
          </div>
        ) : (
          filtered.map((conversation) => (
            <ConversationItem
              key={conversation.id}
              conversation={conversation}
              isActive={conversation.id === currentConversationId}
              onClick={() => onConversationSelect(conversation.id)}
              onDelete={handleDeleteConversation}
              disabled={isLoading && !selecting}
              selectable={selecting}
              selected={selectedIds.has(conversation.id)}
              onToggleSelect={toggleSelect}
              matchSnippet={snippets.get(conversation.id)}
            />
          ))
        )}
      </div>

      {/* Footer */}
      <div
        style={{
          padding: "8px 16px",
          borderTop: "1px solid var(--rc-border, #e8eaed)",
          backgroundColor: "var(--rc-bg-muted, #f1f3f4)",
          fontSize: "11px",
          color: "var(--rc-text-muted, #5c7080)",
          textAlign: "center",
        }}
      >
        {filtered.length} conversation{filtered.length !== 1 ? "s" : ""}
        {query && ` (of ${conversations.length})`}
      </div>
    </div>
  );
};
