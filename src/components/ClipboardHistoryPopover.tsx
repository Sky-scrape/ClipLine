import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { History, Paperclip, Trash2, X } from "lucide-react";
import type { ClipboardHistoryItem } from "../types";

interface ClipboardHistoryPopoverProps {
  open: boolean;
  count: number;
  items: ClipboardHistoryItem[];
  onToggle: () => void;
  onClose: () => void;
  onClear: () => void;
  onDeleteItem: (id: string) => void;
  onCopyItem: (item: ClipboardHistoryItem) => void;
  onPromoteItem: (item: ClipboardHistoryItem) => void;
}

export function ClipboardHistoryPopover({
  open,
  count,
  items,
  onToggle,
  onClose,
  onClear,
  onDeleteItem,
  onCopyItem,
  onPromoteItem,
}: ClipboardHistoryPopoverProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const leaveCloseTimerRef = useRef<number | null>(null);
  const [hoveredImageUrl, setHoveredImageUrl] = useState<string | null>(null);
  const [previewBox, setPreviewBox] = useState<{
    top: number;
    left?: number;
    right?: number;
    maxWidth: number;
    maxHeight: number;
  } | null>(null);

  const updatePreviewPosition = () => {
    const el = popoverRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const gap = 8;
    const edgePad = 12;
    const spaceLeft = rect.left - gap - edgePad;
    const spaceRight = window.innerWidth - rect.right - gap - edgePad;
    const placeRight = spaceRight >= spaceLeft;
    const availW = placeRight ? spaceRight : spaceLeft;
    const top = Math.max(edgePad, Math.min(rect.top, window.innerHeight - 140));
    const maxHeight = Math.max(120, window.innerHeight - top - edgePad);
    const maxWidth = Math.max(180, Math.min(540, availW));

    setPreviewBox(
      placeRight
        ? { top, left: rect.right + gap, maxWidth, maxHeight }
        : { top, right: window.innerWidth - rect.left + gap, maxWidth, maxHeight }
    );
  };

  const clearLeaveCloseTimer = () => {
    if (leaveCloseTimerRef.current) {
      window.clearTimeout(leaveCloseTimerRef.current);
      leaveCloseTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!open) {
      clearLeaveCloseTimer();
      setHoveredImageUrl(null);
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        clearLeaveCloseTimer();
        onClose();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      clearLeaveCloseTimer();
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open, onClose]);

  return (
    <div
      className="relative"
      ref={containerRef}
      onMouseEnter={clearLeaveCloseTimer}
      onMouseLeave={() => {
        if (!open) return;
        clearLeaveCloseTimer();
        leaveCloseTimerRef.current = window.setTimeout(() => {
          leaveCloseTimerRef.current = null;
          setHoveredImageUrl(null);
          onClose();
        }, 180);
      }}
    >
      <button
        type="button"
        onClick={onToggle}
        title="待晾晒区（最近 15 条剪贴板记录）"
        className={`inline-flex items-center gap-1 px-1.5 py-1.5 rounded-[7px] text-[11.5px] transition-colors ${
          open
            ? "bg-accent/14 text-accent"
            : "text-ink-secondary hover:text-ink hover:bg-hover-tint"
        }`}
      >
        <History className="w-3.5 h-3.5 stroke-[1.8]" />
        <span className="px-1 rounded-full text-[9.5px] leading-[14px] bg-accent/15 text-accent font-medium tabular-nums">
          {count}
        </span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            key="history-popover"
            initial={{ opacity: 0, y: -4, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -3, scale: 0.97 }}
            transition={{ duration: 0.12, ease: "easeOut" }}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onMouseLeave={() => setHoveredImageUrl(null)}
            className="absolute right-0 top-full pt-2 z-[65]"
          >
            <div
              ref={popoverRef}
              className="w-[288px] max-h-[260px] flex flex-col rounded-[11px] border border-hairline bg-paper text-ink shadow-[0_16px_36px_-10px_rgba(24,22,18,0.28)] overflow-visible"
            >
            <div className="px-3 py-2 border-b border-hairline flex items-center justify-between text-[11px]">
              <span className="font-semibold">待晾晒区 · 最近剪贴板</span>
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={onClear}
                  className="inline-flex items-center gap-1 text-[10.5px] text-ink-muted hover:text-danger transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                  清空
                </button>
              )}
            </div>
            <div className="p-1.5 overflow-y-auto space-y-1 no-scrollbar max-h-[220px]">
              {items.length === 0 ? (
                <div className="py-6 text-center text-[11px] text-ink-muted">
                  暂无临时剪贴板记录
                </div>
              ) : (
                items.map((item) => (
                  <div
                    key={item.id}
                    className="group/hist flex items-center gap-2 px-2 py-1.5 rounded-[7px] hover:bg-hover-tint transition-colors cursor-pointer"
                    onClick={() => onCopyItem(item)}
                    onMouseEnter={() => {
                      if (item.kind === "image" && item.imageDataUrl) {
                        updatePreviewPosition();
                        setHoveredImageUrl(item.imageDataUrl);
                      } else {
                        setHoveredImageUrl(null);
                      }
                    }}
                  >
                    {item.kind === "image" && item.imageDataUrl ? (
                      <img
                        src={item.imageDataUrl}
                        alt="剪贴板图片"
                        className="w-7 h-7 rounded-[4px] object-cover border border-hairline shrink-0"
                      />
                    ) : (
                      <span className="w-7 h-7 rounded-[4px] bg-surface-subtle flex items-center justify-center text-[10px] font-mono text-ink-muted shrink-0">
                        Aa
                      </span>
                    )}
                    <span className="flex-1 text-[11.5px] truncate">{item.preview}</span>
                    <button
                      type="button"
                      title="夹上当前挂绳"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPromoteItem(item);
                      }}
                      className="p-1 rounded-[5px] text-ink-muted hover:text-accent hover:bg-hover-tint shrink-0 transition-colors"
                    >
                      <Paperclip className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      title="删除此条记录"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteItem(item.id);
                      }}
                      className="opacity-0 group-hover/hist:opacity-100 p-1 rounded-[5px] text-ink-muted hover:text-danger hover:bg-hover-tint shrink-0 transition-opacity"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))
              )}
            </div>

            {createPortal(
              <AnimatePresence>
                {hoveredImageUrl && previewBox && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.96 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    transition={{ duration: 0.1 }}
                    style={{
                      top: previewBox.top,
                      left: previewBox.left,
                      right: previewBox.right,
                      maxWidth: previewBox.maxWidth,
                      maxHeight: previewBox.maxHeight,
                    }}
                    className="pointer-events-none fixed p-1.5 rounded-[10px] border border-hairline bg-paper shadow-[0_14px_32px_-8px_rgba(24,22,18,0.32)] z-[70]"
                  >
                    <img
                      src={hoveredImageUrl}
                      alt="剪贴板图片预览"
                      style={{
                        maxWidth: previewBox.maxWidth - 14,
                        maxHeight: previewBox.maxHeight - 14,
                      }}
                      className="rounded-[6px] object-contain block"
                    />
                  </motion.div>
                )}
              </AnimatePresence>,
              document.body
            )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
