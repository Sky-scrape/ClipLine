import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  AppWindow,
  ChevronRight,
  ChevronUp,
  ClipboardPaste,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FolderInput,
  FolderOpen,
  FolderSearch,
  Globe,
  HardDriveDownload,
  Link2,
  Lock,
  LockOpen,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Scissors,
  Trash2,
  Upload,
} from "lucide-react";
import type { CardItem, Rack } from "../types";
import { computeExpiryTimestamp, EXPIRY_OPTIONS } from "../lib/expiry";
import { PASTE_SHORTCUT_LABEL, REVEAL_IN_FILE_MANAGER_LABEL } from "../lib/platform";

export type ContextMenuState =
  | { kind: "card"; x: number; y: number; card: CardItem }
  | { kind: "rack"; x: number; y: number; rack: Rack }
  | { kind: "canvas"; x: number; y: number };

export interface CardMenuActions {
  onCopy: (card: CardItem) => void;
  onCopyTarget: (card: CardItem) => void;
  onCopyFile: (card: CardItem) => void;
  onOpen: (card: CardItem) => void;
  onRevealInExplorer: (card: CardItem) => void;
  onConvertToManaged: (card: CardItem) => void;
  onRelocatePath: (card: CardItem) => void;
  onEdit: (card: CardItem) => void;
  onTogglePin: (card: CardItem) => void;
  onToggleMask: (card: CardItem) => void;
  onSetExpiry: (card: CardItem, expiresAt?: number) => void;
  onToggleClipStyle: (card: CardItem) => void;
  onMoveToRack: (card: CardItem, targetRackId: string) => void;
  onDelete: (card: CardItem) => void;
}

export interface RackMenuActions {
  onRename: (rack: Rack) => void;
  onNewCard: (rackId: string) => void;
  onToggleBindApp?: (rack: Rack, processName: string) => void;
  onExportRack: (rack: Rack) => void;
  onClearRack: (rack: Rack) => void;
  onRemove: (rack: Rack) => void;
}

export interface CanvasMenuActions {
  onHangFromClipboard: () => void;
  onNewCard: () => void;
  onImportRack: () => void;
  onTogglePinPanel: () => void;
  onCloseRack: () => void;
}

interface ContextMenuProps {
  menu: ContextMenuState;
  racks: Rack[];
  rackCounts?: Record<string, number>;
  isClearingRack?: boolean;
  pinnedPanel: boolean;
  foregroundProcess?: string | null;
  onClose: () => void;
  cardActions: CardMenuActions;
  rackActions: RackMenuActions;
  canvasActions: CanvasMenuActions;
  // The menu floats outside the rack's own hit area, so it reports hover state back to the rack.
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
}

const MARGIN = 8;

export function ContextMenu({
  menu,
  racks,
  rackCounts,
  isClearingRack = false,
  pinnedPanel,
  foregroundProcess,
  onClose,
  cardActions,
  rackActions,
  canvasActions,
  onPointerEnter,
  onPointerLeave,
}: ContextMenuProps) {
  const {
    onCopy: onCopyCard,
    onCopyTarget: onCopyCardTarget,
    onCopyFile,
    onOpen: onOpenCard,
    onRevealInExplorer,
    onConvertToManaged,
    onRelocatePath: onRelocateCardPath,
    onEdit: onEditCard,
    onTogglePin: onTogglePinCard,
    onToggleMask: onToggleMaskCard,
    onSetExpiry: onSetCardExpiry,
    onToggleClipStyle,
    onMoveToRack: onMoveCardToRack,
    onDelete: onDeleteCard,
  } = cardActions;
  const {
    onRename: onRenameRack,
    onNewCard: onNewCardInRack,
    onToggleBindApp,
    onExportRack,
    onClearRack,
    onRemove: onRemoveRack,
  } = rackActions;
  const { onHangFromClipboard, onNewCard, onImportRack, onTogglePinPanel, onCloseRack } = canvasActions;
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y, ready: false });
  const [moveSubmenuOpen, setMoveSubmenuOpen] = useState(false);
  const [expirySubmenuOpen, setExpirySubmenuOpen] = useState(false);
  const [submenuFlipLeft, setSubmenuFlipLeft] = useState(false);
  const [submenuFlipUp, setSubmenuFlipUp] = useState(false);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = menu.x;
    let top = menu.y;
    if (left + rect.width > vw - MARGIN) {
      left = Math.max(MARGIN, vw - rect.width - MARGIN);
    }
    if (top + rect.height > vh - MARGIN) {
      top = Math.max(MARGIN, vh - rect.height - MARGIN);
    }
    setPos({ left, top, ready: true });
    setSubmenuFlipLeft(left + rect.width + 148 > vw - MARGIN);
    setSubmenuFlipUp(top + rect.height > vh - 160);
    setMoveSubmenuOpen(false);
    setExpirySubmenuOpen(false);
  }, [menu]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onBlur = () => onClose();
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [onClose]);

  const run = (fn: () => void) => {
    onClose();
    fn();
  };

  const itemClass =
    "w-full flex items-center justify-between gap-3 px-2.5 py-[5px] rounded-[6px] text-[12px] leading-[1.3] text-ink hover:bg-hover-tint transition-colors text-left";
  const dangerItemClass =
    "w-full flex items-center justify-between gap-3 px-2.5 py-[5px] rounded-[6px] text-[12px] leading-[1.3] text-danger hover:bg-danger/10 transition-colors text-left";
  const disabledItemClass =
    "w-full flex items-center justify-between gap-3 px-2.5 py-[5px] rounded-[6px] text-[12px] leading-[1.3] text-ink-muted opacity-45 cursor-not-allowed text-left";

  const otherRacks =
    menu.kind === "card" ? racks.filter((r) => r.id !== menu.card.rackId) : [];

  return (
    <motion.div
      ref={menuRef}
      role="menu"
      initial={{ opacity: 0, scale: 0.96, y: -3 }}
      animate={{ opacity: pos.ready ? 1 : 0, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97, y: -2 }}
      transition={{ duration: 0.11, ease: "easeOut" }}
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseEnter={onPointerEnter}
      onMouseLeave={onPointerLeave}
      className="fixed z-[70] min-w-[172px] rounded-[10px] border border-hairline bg-paper p-1 select-none"
    >
      {menu.kind === "card" && (
        <>
          {menu.card.kind === "folder" ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => run(() => onOpenCard(menu.card))}
                className={itemClass}
              >
                <span className="inline-flex items-center gap-2">
                  <FolderOpen className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
                  <span>打开文件夹</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => run(() => onCopyCardTarget(menu.card))}
                className={itemClass}
              >
                <span className="inline-flex items-center gap-2">
                  <Link2 className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
                  <span>复制路径</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => run(() => onRelocateCardPath(menu.card))}
                className={itemClass}
              >
                <span className="inline-flex items-center gap-2">
                  <FolderSearch className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
                  <span>重新定位文件夹</span>
                </span>
              </button>
              <div className="my-0.5 h-px bg-hover-tint" />
            </>
          ) : menu.card.kind === "file" ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => run(() => onOpenCard(menu.card))}
                className={itemClass}
              >
                <span className="inline-flex items-center gap-2">
                  <ExternalLink className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
                  <span>打开文件</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => run(() => onCopyFile(menu.card))}
                className={itemClass}
              >
                <span className="inline-flex items-center gap-2">
                  <Copy className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
                  <span>复制文件</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => run(() => onRevealInExplorer(menu.card))}
                className={itemClass}
              >
                <span className="inline-flex items-center gap-2">
                  <FolderOpen className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
                  <span>{REVEAL_IN_FILE_MANAGER_LABEL}</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => run(() => onCopyCardTarget(menu.card))}
                className={itemClass}
              >
                <span className="inline-flex items-center gap-2">
                  <Link2 className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
                  <span>复制路径</span>
                </span>
              </button>
              {menu.card.storageMode !== "managed" && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => run(() => onConvertToManaged(menu.card))}
                  className={itemClass}
                >
                  <span className="inline-flex items-center gap-2">
                    <HardDriveDownload className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
                    <span>转为托管副本</span>
                  </span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => run(() => onRelocateCardPath(menu.card))}
                className={itemClass}
              >
                <span className="inline-flex items-center gap-2">
                  <FolderSearch className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
                  <span>重新定位文件</span>
                </span>
              </button>
              <div className="my-0.5 h-px bg-hover-tint" />
            </>
          ) : menu.card.kind === "link" ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => run(() => onOpenCard(menu.card))}
                className={itemClass}
              >
                <span className="inline-flex items-center gap-2">
                  <Globe className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
                  <span>打开网页</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => run(() => onCopyCardTarget(menu.card))}
                className={itemClass}
              >
                <span className="inline-flex items-center gap-2">
                  <Copy className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
                  <span>复制链接</span>
                </span>
              </button>
              <div className="my-0.5 h-px bg-hover-tint" />
            </>
          ) : (
            <>
              {menu.card.kind === "image" && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => run(() => onOpenCard(menu.card))}
                  className={itemClass}
                >
                  <span className="inline-flex items-center gap-2">
                    <ExternalLink className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
                    <span>打开图片</span>
                  </span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => run(() => onCopyCard(menu.card))}
                className={itemClass}
              >
                <span className="inline-flex items-center gap-2">
                  <Copy className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
                  <span>{menu.card.kind === "image" ? "复制图片" : "复制文本"}</span>
                </span>
              </button>
            </>
          )}

          <button
            type="button"
            role="menuitem"
            onClick={() => run(() => onEditCard(menu.card))}
            className={itemClass}
          >
            <span className="inline-flex items-center gap-2">
              <Pencil className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
              <span>编辑</span>
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => run(() => onTogglePinCard(menu.card))}
            className={itemClass}
          >
            <span className="inline-flex items-center gap-2">
              {menu.card.pinned ? (
                <PinOff className="w-3.5 h-3.5 text-accent stroke-[1.8]" />
              ) : (
                <Pin className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
              )}
              <span>{menu.card.pinned ? "取消固定" : "固定在最前"}</span>
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => run(() => onToggleMaskCard(menu.card))}
            className={itemClass}
          >
            <span className="inline-flex items-center gap-2">
              {menu.card.masked ? (
                <LockOpen className="w-3.5 h-3.5 text-accent stroke-[1.8]" />
              ) : (
                <Lock className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
              )}
              <span>{menu.card.masked ? "取消隐私遮罩" : "开启隐私遮罩"}</span>
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => run(() => onToggleClipStyle(menu.card))}
            className={itemClass}
          >
            <span className="inline-flex items-center gap-2">
              <Paperclip className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
              <span>
                {(menu.card.clipStyle ?? "wood") === "wood" ? "换为黄铜夹" : "换为木夹"}
              </span>
            </span>
          </button>

          <div
            className="relative"
            onMouseEnter={() => setExpirySubmenuOpen(true)}
            onMouseLeave={() => setExpirySubmenuOpen(false)}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => setExpirySubmenuOpen((v) => !v)}
              className={`${itemClass} ${expirySubmenuOpen ? "bg-hover-tint" : ""}`}
            >
              <span className="inline-flex items-center gap-2">
                <Clock className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
                <span>定时摘下</span>
              </span>
              <ChevronRight className="w-3 h-3 text-ink-muted" />
            </button>

            {expirySubmenuOpen && (
              <div
                className={`absolute ${
                  submenuFlipUp ? "bottom-[-4px]" : "top-[-4px]"
                } min-w-[136px] max-h-[calc(100vh-16px)] overflow-y-auto no-scrollbar rounded-[10px] border border-hairline bg-paper p-1 ${
                  submenuFlipLeft ? "right-full mr-1" : "left-full ml-1"
                }`}
              >
                {EXPIRY_OPTIONS.map(({ preset, menuLabel }) => (
                  <button
                    key={preset}
                    type="button"
                    role="menuitem"
                    onClick={() =>
                      run(() => onSetCardExpiry(menu.card, computeExpiryTimestamp(preset)))
                    }
                    className={itemClass}
                  >
                    <span>{menuLabel}</span>
                  </button>
                ))}
                {menu.card.expiresAt && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => run(() => onSetCardExpiry(menu.card, undefined))}
                    className={itemClass}
                  >
                    <span>取消定时</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {otherRacks.length > 0 && (
            <div
              className="relative"
              onMouseEnter={() => setMoveSubmenuOpen(true)}
              onMouseLeave={() => setMoveSubmenuOpen(false)}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => setMoveSubmenuOpen((v) => !v)}
                className={`${itemClass} ${moveSubmenuOpen ? "bg-hover-tint" : ""}`}
              >
                <span className="inline-flex items-center gap-2">
                  <FolderInput className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
                  <span>移到其他杆</span>
                </span>
                <ChevronRight className="w-3 h-3 text-ink-muted" />
              </button>

              {moveSubmenuOpen && (
                <div
                  className={`absolute ${
                    submenuFlipUp ? "bottom-[-4px]" : "top-[-4px]"
                  } min-w-[132px] max-h-[calc(100vh-16px)] overflow-y-auto no-scrollbar rounded-[10px] border border-hairline bg-paper p-1 ${
                    submenuFlipLeft ? "right-full mr-1" : "left-full ml-1"
                  }`}
                >
                  {otherRacks.map((targetRack) => (
                    <button
                      key={targetRack.id}
                      type="button"
                      role="menuitem"
                      onClick={() => run(() => onMoveCardToRack(menu.card, targetRack.id))}
                      className={itemClass}
                    >
                      <span className="truncate">{targetRack.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="my-0.5 h-px bg-hover-tint" />

          <button
            type="button"
            role="menuitem"
            onClick={() => run(() => onDeleteCard(menu.card))}
            className={dangerItemClass}
          >
            <span className="inline-flex items-center gap-2">
              <Trash2 className="w-3.5 h-3.5 stroke-[1.8]" />
              <span>摘下</span>
            </span>
          </button>
        </>
      )}

      {menu.kind === "rack" && (
        <>
          <button
            type="button"
            role="menuitem"
            onClick={() => run(() => onRenameRack(menu.rack))}
            className={itemClass}
          >
            <span className="inline-flex items-center gap-2">
              <Pencil className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
              <span>重命名此杆</span>
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => run(() => onNewCardInRack(menu.rack.id))}
            className={itemClass}
          >
            <span className="inline-flex items-center gap-2">
              <Plus className="w-3.5 h-3.5 text-ink-muted stroke-[1.9]" />
              <span>在此杆新建卡片</span>
            </span>
          </button>

          {foregroundProcess && onToggleBindApp && (() => {
            const isBound = (menu.rack.boundApps ?? []).some(
              (app) => app.toLowerCase() === foregroundProcess.toLowerCase()
            );
            return (
              <button
                type="button"
                role="menuitem"
                onClick={() => run(() => onToggleBindApp(menu.rack, foregroundProcess))}
                className={itemClass}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <AppWindow
                    className={`w-3.5 h-3.5 shrink-0 stroke-[1.8] ${isBound ? "text-accent" : "text-ink-muted"}`}
                  />
                  <span className="truncate">
                    {isBound ? `解绑 ${foregroundProcess}` : `绑定到 ${foregroundProcess}`}
                  </span>
                </span>
              </button>
            );
          })()}

          <button
            type="button"
            role="menuitem"
            onClick={() => run(() => onExportRack(menu.rack))}
            className={itemClass}
          >
            <span className="inline-flex items-center gap-2">
              <Download className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
              <span>导出此杆 (.zip)</span>
            </span>
          </button>

          <div className="my-0.5 h-px bg-hover-tint" />

          {(() => {
            const rackCardCount = rackCounts?.[menu.rack.id] ?? 0;
            const isEmpty = rackCardCount === 0;
            const isDisabled = isEmpty || isClearingRack;
            return (
              <button
                type="button"
                role="menuitem"
                disabled={isDisabled}
                aria-disabled={isDisabled}
                title={
                  isClearingRack
                    ? "正在清空挂绳"
                    : isEmpty
                      ? "当前挂绳没有卡片"
                      : `剪断并清空 ${rackCardCount} 张卡片`
                }
                onClick={() => {
                  if (isDisabled) return;
                  run(() => onClearRack(menu.rack));
                }}
                className={isDisabled ? disabledItemClass : dangerItemClass}
              >
                <span className="inline-flex items-center gap-2">
                  <Scissors className="w-3.5 h-3.5 stroke-[1.8]" />
                  <span>清除所有卡片</span>
                </span>
                {isClearingRack ? (
                  <span className="text-[10.5px]">清空中</span>
                ) : isEmpty ? (
                  <span className="text-[10.5px]">空</span>
                ) : null}
              </button>
            );
          })()}

          {racks.length > 1 && (
            <button
              type="button"
              role="menuitem"
              onClick={() => run(() => onRemoveRack(menu.rack))}
              className={dangerItemClass}
            >
              <span className="inline-flex items-center gap-2">
                <Trash2 className="w-3.5 h-3.5 stroke-[1.8]" />
                <span>移除此杆</span>
              </span>
            </button>
          )}
        </>
      )}

      {menu.kind === "canvas" && (
        <>
          <button
            type="button"
            role="menuitem"
            onClick={() => run(onHangFromClipboard)}
            className={itemClass}
          >
            <span className="inline-flex items-center gap-2">
              <ClipboardPaste className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
              <span>挂入剪贴板</span>
            </span>
            <span className="text-[10.5px] text-ink-muted">{PASTE_SHORTCUT_LABEL}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => run(onNewCard)}
            className={itemClass}
          >
            <span className="inline-flex items-center gap-2">
              <Plus className="w-3.5 h-3.5 text-ink-muted stroke-[1.9]" />
              <span>新建卡片</span>
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => run(onImportRack)}
            className={itemClass}
          >
            <span className="inline-flex items-center gap-2">
              <Upload className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
              <span>导入挂绳 (.zip)</span>
            </span>
          </button>

          <div className="my-0.5 h-px bg-hover-tint" />

          <button
            type="button"
            role="menuitem"
            onClick={() => run(onTogglePinPanel)}
            className={itemClass}
          >
            <span className="inline-flex items-center gap-2">
              {pinnedPanel ? (
                <PinOff className="w-3.5 h-3.5 text-accent stroke-[1.8]" />
              ) : (
                <Pin className="w-3.5 h-3.5 text-ink-muted stroke-[1.8]" />
              )}
              <span>{pinnedPanel ? "取消钉住" : "钉住面板"}</span>
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => run(onCloseRack)}
            className={itemClass}
          >
            <span className="inline-flex items-center gap-2">
              <ChevronUp className="w-3.5 h-3.5 text-ink-muted stroke-[1.9]" />
              <span>收起 ClipLine</span>
            </span>
            <span className="text-[10.5px] text-ink-muted">Esc</span>
          </button>
        </>
      )}
    </motion.div>
  );
}
