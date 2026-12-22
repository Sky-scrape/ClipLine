import { useState } from "react";
import { motion } from "motion/react";
import { ArrowRightLeft, Trash2, X } from "lucide-react";
import type { Rack } from "../types";
import type { RemoveRackMode } from "../hooks/useRackActions";
import { ModalScrim } from "./ModalScrim";

interface DeleteRackModalProps {
  rack: Rack;
  cardCount: number;
  otherRacks: Rack[];
  onClose: () => void;
  onConfirm: (rack: Rack, mode: RemoveRackMode, targetRackId?: string) => void;
}

export function DeleteRackModal({
  rack,
  cardCount,
  otherRacks,
  onClose,
  onConfirm,
}: DeleteRackModalProps) {
  const [targetRackId, setTargetRackId] = useState<string>(otherRacks[0]?.id ?? "");
  const selectedTarget = otherRacks.find((r) => r.id === targetRackId) ?? otherRacks[0];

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
        aria-labelledby="delete-rack-title"
        initial={{ opacity: 0, y: -8, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -6, scale: 0.97 }}
        transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 w-full max-w-[420px] rounded-[16px] border border-hairline bg-paper text-ink shadow-[0_10px_24px_-10px_rgba(24,22,18,0.28)] overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-hairline">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: rack.color }}
            />
            <h2 id="delete-rack-title" className="text-[14px] font-semibold truncate">
              删除挂绳「{rack.name}」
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
            这条挂绳上还有 <span className="font-semibold text-ink">{cardCount}</span>{" "}
            张卡片，请选择如何处理这些内容：
          </p>

          {otherRacks.length > 1 && selectedTarget && (
            <div className="flex items-center justify-between gap-2 rounded-[10px] border border-hairline bg-hover-tint/50 px-3 py-2">
              <span className="text-[12px] text-ink-secondary">若保留卡片，移至挂绳</span>
              <select
                value={selectedTarget.id}
                onChange={(e) => setTargetRackId(e.target.value)}
                className="rounded-[7px] border border-hairline bg-paper px-2 py-1 text-[12px] text-ink outline-none focus:border-accent"
              >
                {otherRacks.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex flex-col gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => onConfirm(rack, "delete")}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-[10px] bg-red-600 hover:bg-red-700 text-white px-3.5 py-2 text-[12.5px] font-medium transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>连同 {cardCount} 张卡片一起删除</span>
            </button>

            <div className="flex items-center gap-2">
              {selectedTarget && (
                <button
                  type="button"
                  onClick={() => onConfirm(rack, "move", selectedTarget.id)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-hairline bg-paper hover:bg-hover-tint text-ink px-3 py-2 text-[12px] font-medium transition-colors cursor-pointer"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5 text-ink-secondary" />
                  <span className="truncate">保留卡片并移至「{selectedTarget.name}」</span>
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                className="shrink-0 rounded-[10px] px-3 py-2 text-[12px] text-ink-muted hover:text-ink hover:bg-hover-tint transition-colors cursor-pointer"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
