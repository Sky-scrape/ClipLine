import { useEffect, useRef, useState } from "react";
import { ChevronUp, ClipboardPaste, Pin, Plus, Search, Settings, X } from "lucide-react";
import type { ClipboardHistoryItem, Rack } from "../types";
import type { ActiveOverlay } from "../hooks/useRackWindow";
import { ClipboardHistoryPopover } from "./ClipboardHistoryPopover";
import { PASTE_SHORTCUT_LABEL } from "../lib/platform";

interface RackToolbarProps {
  racks: Rack[];
  rackCounts: Record<string, number>;
  activeRackId: string;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onSearchFocus: () => void;
  onSearchBlur: () => void;
  onSearchSubmit: () => void;
  overlay: ActiveOverlay;
  onSelectRack: (rackId: string) => void;
  onRackContextMenu: (rack: Rack, e: React.MouseEvent<HTMLDivElement>) => void;
  onStartAddRack: () => void;
  onCommitAddRack: (name: string) => void;
  onCommitRenameRack: (rackId: string, name: string) => void;
  onCancelRackInput: () => void;
  onRemoveRack: (rack: Rack) => void;
  isDraggingCard: boolean;
  hasMultipleRacks: boolean;
  dropRackId: string | null;
  clipboardHistoryCount: number;
  clipboardHistoryRevision?: number;
  clipboardHistory: ClipboardHistoryItem[];
  onToggleHistory: () => void;
  onCloseHistory: () => void;
  onClearHistory: () => void;
  onCopyHistoryItem: (item: ClipboardHistoryItem) => void;
  onPromoteHistoryItem: (item: ClipboardHistoryItem) => void;
  onDeleteHistoryItem: (id: string) => void;
  onHangFromClipboard: () => void;
  onNewCard: () => void;
  onOpenSettings: () => void;
  pinnedPanel: boolean;
  onTogglePinPanel: () => void;
  onCloseRack: () => void;
}

export function RackToolbar({
  racks,
  rackCounts,
  activeRackId,
  searchQuery,
  onSearchChange,
  searchInputRef,
  onSearchFocus,
  onSearchBlur,
  onSearchSubmit,
  overlay,
  onSelectRack,
  onRackContextMenu,
  onStartAddRack,
  onCommitAddRack,
  onCommitRenameRack,
  onCancelRackInput,
  onRemoveRack,
  isDraggingCard,
  hasMultipleRacks,
  dropRackId,
  clipboardHistoryCount,
  clipboardHistoryRevision,
  clipboardHistory,
  onToggleHistory,
  onCloseHistory,
  onClearHistory,
  onCopyHistoryItem,
  onPromoteHistoryItem,
  onDeleteHistoryItem,
  onHangFromClipboard,
  onNewCard,
  onOpenSettings,
  pinnedPanel,
  onTogglePinPanel,
  onCloseRack,
}: RackToolbarProps) {
  const [searchFocused, setSearchFocused] = useState(false);
  const [newRackName, setNewRackName] = useState("");
  const [renamingName, setRenamingName] = useState("");
  const newRackInputRef = useRef<HTMLInputElement>(null);
  const renameRackInputRef = useRef<HTMLInputElement>(null);
  const rackNavRef = useRef<HTMLElement>(null);

  const addingRack = overlay.type === "add-rack";
  const renamingRack = overlay.type === "rename-rack" ? overlay.rack : null;

  useEffect(() => {
    const nav = rackNavRef.current;
    if (!nav || searchQuery) return;
    const escapedId =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(activeRackId)
        : activeRackId.replace(/"/g, '\\"');
    const activeTab = nav.querySelector<HTMLElement>(`[data-rack-tab="${escapedId}"]`);
    activeTab?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
      inline: "nearest",
    });
  }, [activeRackId, racks.length, searchQuery, renamingRack?.id]);

  useEffect(() => {
    if (addingRack) {
      setNewRackName("");
      const t = window.setTimeout(() => newRackInputRef.current?.focus(), 30);
      return () => window.clearTimeout(t);
    }
  }, [addingRack]);

  useEffect(() => {
    if (renamingRack) {
      setRenamingName(renamingRack.name);
      const t = window.setTimeout(() => {
        renameRackInputRef.current?.focus();
        renameRackInputRef.current?.select();
      }, 30);
      return () => window.clearTimeout(t);
    }
  }, [renamingRack]);

  return (
    <div className="relative z-30 flex justify-center pointer-events-none">
      <header className="pointer-events-auto floating-toolbar inline-flex items-center gap-2 h-[36px] px-2.5 rounded-b-[13px]">
        {/* Rack tabs */}
        <nav
          ref={rackNavRef}
          className="flex items-center gap-0.5 max-w-[320px] px-0.5 py-0.5 overflow-x-auto no-scrollbar"
        >
          {racks.map((rack, idx) => {
            const active = rack.id === activeRackId && !searchQuery;
            const count = rackCounts[rack.id] ?? 0;
            const isRenaming = renamingRack?.id === rack.id;
            const isDropTarget = dropRackId === rack.id;
            const isDroppable = isDraggingCard && rack.id !== activeRackId;

            if (isRenaming) {
              return (
                <div
                  key={rack.id}
                  className="inline-flex items-center bg-paper border border-accent rounded-[7px] px-1.5 py-0.5 shrink-0"
                >
                  <input
                    ref={renameRackInputRef}
                    type="text"
                    value={renamingName}
                    onChange={(e) => setRenamingName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") onCommitRenameRack(rack.id, renamingName);
                      if (e.key === "Escape") onCancelRackInput();
                    }}
                    onBlur={() => onCommitRenameRack(rack.id, renamingName)}
                    className="w-[60px] text-[12px] bg-transparent outline-none text-ink"
                  />
                </div>
              );
            }

            return (
              <div
                key={rack.id}
                onClick={() => onSelectRack(rack.id)}
                onContextMenu={(e) => onRackContextMenu(rack, e)}
                data-rack-tab={rack.id}
                title={`快捷键 ${idx + 1}${rack.boundApps && rack.boundApps.length > 0 ? ` · 已绑定 ${rack.boundApps.join(", ")}` : ""} · 可拖入卡片 · 右键更多操作`}
                className={`group/tab inline-flex items-center gap-1 px-2 py-0.5 rounded-[7px] text-[12px] cursor-pointer shrink-0 transition-all ${
                  isDropTarget
                    ? "bg-accent/15 text-accent font-medium scale-[1.06] outline outline-solid outline-1 outline-offset-1 outline-accent"
                    : active
                      ? "bg-paper text-ink font-medium outline outline-solid outline-1 outline-hairline"
                      : "text-ink-muted hover:text-ink hover:bg-hover-tint"
                } ${
                  isDroppable && !isDropTarget
                    ? "outline outline-dashed outline-1 outline-offset-1 outline-accent/60"
                    : ""
                }`}
              >
                {rack.boundApps && rack.boundApps.length > 0 && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-accent/75 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span>{rack.name}</span>
                <span
                  className={`text-[10px] tabular-nums ${
                    isDropTarget ? "text-accent/80" : "text-ink-muted"
                  }`}
                >
                  {count}
                </span>
                {racks.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveRack(rack);
                    }}
                    title="移除此挂绳"
                    className="opacity-0 group-hover/tab:opacity-100 -mr-0.5 p-0.5 rounded-[4px] hover:bg-hover-tint text-ink-muted hover:text-ink transition-opacity"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
            );
          })}

          {addingRack ? (
            <div className="inline-flex items-center bg-paper border border-accent rounded-[7px] px-1.5 py-0.5">
              <input
                ref={newRackInputRef}
                type="text"
                value={newRackName}
                onChange={(e) => setNewRackName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") onCommitAddRack(newRackName);
                  if (e.key === "Escape") onCancelRackInput();
                }}
                onBlur={() => onCommitAddRack(newRackName)}
                placeholder="挂绳名"
                className="w-[56px] text-[11.5px] bg-transparent outline-none text-ink placeholder:text-ink-muted"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={onStartAddRack}
              title="新增挂绳"
              className="p-1 rounded-[6px] text-ink-muted hover:text-ink hover:bg-hover-tint transition-colors shrink-0"
            >
              <Plus className="w-3.5 h-3.5 stroke-[1.8]" />
            </button>
          )}
        </nav>

        <div className="w-px h-3.5 bg-hover-tint" />

        {/* Quiet right controls */}
        <div className="flex items-center gap-0.5 shrink-0">
          <div className="relative flex items-center mr-0.5">
            <Search className="w-3 h-3 text-ink-muted absolute left-2 pointer-events-none stroke-[1.9]" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onFocus={() => {
                setSearchFocused(true);
                onSearchFocus();
              }}
              onBlur={() => {
                setSearchFocused(false);
                onSearchBlur();
              }}
              onChange={(e) => onSearchChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  onSearchSubmit();
                } else if (e.key === "Escape" && searchQuery) {
                  e.preventDefault();
                  onSearchChange("");
                  e.currentTarget.blur();
                }
              }}
              placeholder="搜索"
              className={`rounded-[7px] pl-6 pr-5 py-0.5 text-[11.5px] text-ink placeholder:text-ink-muted outline-none transition-all duration-200 ${
                searchFocused || searchQuery
                  ? "w-[136px] bg-paper border border-hairline"
                  : "w-[72px] bg-hover-tint border border-transparent hover:bg-hover-tint"
              }`}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange("")}
                className="absolute right-1.5 text-ink-muted hover:text-ink"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onHangFromClipboard}
            title={`挂入剪贴板 (${PASTE_SHORTCUT_LABEL} · 支持文本/图片/文档/文件夹)`}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-[7px] text-[11.5px] text-ink-secondary hover:text-ink hover:bg-hover-tint transition-colors"
          >
            <ClipboardPaste className="w-3.5 h-3.5 stroke-[1.8]" />
            <span>粘贴</span>
          </button>

          <ClipboardHistoryPopover
            open={overlay.type === "history"}
            count={clipboardHistoryCount}
            revision={clipboardHistoryRevision}
            items={clipboardHistory}
            onToggle={onToggleHistory}
            onClose={onCloseHistory}
            onClear={onClearHistory}
            onCopyItem={onCopyHistoryItem}
            onPromoteItem={onPromoteHistoryItem}
            onDeleteItem={onDeleteHistoryItem}
          />

          <button
            type="button"
            onClick={onNewCard}
            title="新建卡片"
            className="inline-flex items-center gap-0.5 px-2 py-1 rounded-[7px] text-[11.5px] font-medium bg-ink text-ink-inverse hover:bg-ink/90 transition-colors"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2]" />
            <span>新建</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title="设置"
            className="p-1.5 rounded-[7px] text-ink-muted hover:text-ink hover:bg-hover-tint transition-colors"
          >
            <Settings className="w-3.5 h-3.5 stroke-[1.8]" />
          </button>

          <button
            type="button"
            aria-pressed={pinnedPanel}
            onClick={onTogglePinPanel}
            title={pinnedPanel ? "取消钉住" : "钉住面板"}
            className={`p-1.5 rounded-[7px] transition-colors ${
              pinnedPanel
                ? "bg-accent/15 text-accent"
                : "text-ink-muted hover:text-ink hover:bg-hover-tint"
            }`}
          >
            <Pin className={`w-3.5 h-3.5 stroke-[1.8] ${pinnedPanel ? "fill-current" : ""}`} />
          </button>

          <button
            type="button"
            onClick={onCloseRack}
            title="收起 (Esc)"
            className="p-1.5 rounded-[7px] text-ink-muted hover:text-ink hover:bg-hover-tint transition-colors"
          >
            <ChevronUp className="w-3.5 h-3.5 stroke-[1.9]" />
          </button>
        </div>
      </header>
      {isDraggingCard && hasMultipleRacks && (
        <div className="pointer-events-none absolute top-full left-1/2 -translate-x-1/2 mt-1.5 z-30 whitespace-nowrap rounded-full border border-hairline bg-paper px-2 py-0.5 text-[10.5px] text-ink-muted">
          {dropRackId
            ? `松手，移到「${racks.find((r) => r.id === dropRackId)?.name ?? "目标挂绳"}」`
            : "往上拖到其他挂绳页签上可移动"}
        </div>
      )}
    </div>
  );
}
