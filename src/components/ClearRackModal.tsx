import { useEffect, useMemo } from "react";
import { motion } from "motion/react";
import { FolderOpen, Image as ImageIcon, Pin, Scissors, X } from "lucide-react";
import type { CardItem, Rack } from "../types";
import { ModalScrim } from "./ModalScrim";

interface ClearRackModalProps {
  rack: Rack;
  cards: CardItem[];
  onClose: () => void;
  onConfirm: (rack: Rack) => void;
}

export function ClearRackModal({
  rack,
  cards,
  onClose,
  onConfirm,
}: ClearRackModalProps) {
  const cardCount = cards.length;

  const summary = useMemo(() => {
    let pinnedCount = 0;
    let imageCount = 0;
    let managedFileCount = 0;
    let refFileCount = 0;

    for (const card of cards) {
      if (card.pinned) pinnedCount += 1;
      if (card.kind === "image" && card.imageFile) imageCount += 1;
      if (card.kind === "file" && card.storageMode === "managed" && card.filePath) {
        managedFileCount += 1;
      } else if (
        card.kind === "folder" ||
        (card.kind === "file" && card.storageMode !== "managed")
      ) {
        refFileCount += 1;
      }
    }

    return { pinnedCount, imageCount, managedFileCount, refFileCount };
  }, [cards]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.repeat) return;
      if (e.key === "Enter") {
        const target = e.target as HTMLElement | null;
        if (target?.closest("button")) return;
        e.preventDefault();
        if (cardCount > 0) onConfirm(rack);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cardCount, onConfirm, rack]);

  const mediaSummaryParts: string[] = [];
  if (summary.imageCount > 0) mediaSummaryParts.push(`${summary.imageCount} 张图片`);
  if (summary.managedFileCount > 0) mediaSummaryParts.push(`${summary.managedFileCount} 个托管文件`);

  const hasNotices =
    summary.pinnedCount > 0 || mediaSummaryParts.length > 0 || summary.refFileCount > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <ModalScrim className="w-[460px] bg-black/20" />

      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="clear-rack-title"
        initial={{ opacity: 0, y: -8, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -6, scale: 0.97 }}
        transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 w-full max-w-[420px] rounded-[16px] border border-hairline bg-paper text-ink overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-hairline">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: rack.color }}
            />
            <h2 id="clear-rack-title" className="text-[14px] font-semibold truncate">
              清空挂绳「{rack.name}」
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="p-1 rounded-[7px] text-ink-muted hover:text-ink hover:bg-hover-tint transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-3.5 space-y-3">
          <p className="text-[12.5px] leading-[1.6] text-ink-secondary">
            将剪断此挂绳并永久移除全部{" "}
            <span className="font-semibold text-ink">{cardCount}</span>{" "}
            张卡片，随后重新挂上空绳。
          </p>

          {hasNotices && (
            <div className="flex flex-col gap-1.5">
              {summary.pinnedCount > 0 && (
                <div className="flex items-center gap-2 rounded-[9px] border border-accent/25 bg-accent/[0.06] px-2.5 py-1.5 text-[11.5px] text-accent">
                  <Pin className="w-3.5 h-3.5 shrink-0 stroke-[1.9]" />
                  <span>
                    含 {summary.pinnedCount} 张已固定卡片（也会一并清除）
                  </span>
                </div>
              )}

              {mediaSummaryParts.length > 0 && (
                <div className="flex items-center gap-2 rounded-[9px] border border-hairline bg-hover-tint/50 px-2.5 py-1.5 text-[11.5px] text-ink-secondary">
                  <ImageIcon className="w-3.5 h-3.5 shrink-0 text-ink-muted stroke-[1.8]" />
                  <span>
                    含 {mediaSummaryParts.join(" / ")}（本地副本将删除）
                  </span>
                </div>
              )}

              {summary.refFileCount > 0 && (
                <div className="flex items-center gap-2 rounded-[9px] border border-hairline bg-hover-tint/35 px-2.5 py-1.5 text-[11.5px] text-ink-muted">
                  <FolderOpen className="w-3.5 h-3.5 shrink-0 stroke-[1.8]" />
                  <span>引用的本地文件/目录不会被删除</span>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              disabled={cardCount === 0}
              onClick={() => onConfirm(rack)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-[10px] bg-danger hover:opacity-90 disabled:opacity-45 disabled:cursor-not-allowed text-ink-inverse px-3.5 py-2 text-[12.5px] font-medium transition-opacity cursor-pointer"
            >
              <Scissors className="w-3.5 h-3.5 stroke-[1.9]" />
              <span>剪断并清空 {cardCount} 张卡片</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="shrink-0 rounded-[10px] px-3.5 py-2 text-[12px] text-ink-muted hover:text-ink hover:bg-hover-tint transition-colors cursor-pointer"
            >
              取消
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
