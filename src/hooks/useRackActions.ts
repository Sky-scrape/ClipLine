import { useCallback } from "react";
import type { Rack, RackStore } from "../types";
import type { ActiveOverlay } from "./useRackWindow";
import { exportRackZip, importRackZip } from "../lib/bridge";
import { RACK_COLORS } from "../lib/layout";
import { normalizeRackCards } from "./useRackStore";
import { makeId } from "./useCardActions";

export type RemoveRackMode = "delete" | "move";

export function removeRackFromStore(
  prev: RackStore,
  rackId: string,
  mode: RemoveRackMode,
  targetRackId?: string
): RackStore {
  if (prev.racks.length <= 1) return prev;
  const remainingRacks = prev.racks.filter((r) => r.id !== rackId);
  if (remainingRacks.length === prev.racks.length) return prev;

  const fallbackRack =
    (targetRackId ? remainingRacks.find((r) => r.id === targetRackId) : undefined) ??
    remainingRacks[0];
  if (!fallbackRack) return prev;

  const nextActiveRackId = prev.activeRackId === rackId ? fallbackRack.id : prev.activeRackId;

  if (mode === "delete") {
    return {
      ...prev,
      racks: remainingRacks,
      cards: prev.cards.filter((c) => c.rackId !== rackId),
      activeRackId: nextActiveRackId,
    };
  }

  const targetHasPinned = prev.cards.some((c) => c.rackId === fallbackRack.id && c.pinned);
  const movedCards = prev.cards.map((c) =>
    c.rackId === rackId
      ? { ...c, rackId: fallbackRack.id, pinned: targetHasPinned ? false : c.pinned }
      : c
  );

  return {
    ...prev,
    racks: remainingRacks,
    cards: normalizeRackCards(movedCards, fallbackRack.id),
    activeRackId: nextActiveRackId,
  };
}

interface UseRackActionsOptions {
  store: RackStore | null;
  persistStore: (updater: (prev: RackStore) => RackStore, opts?: { immediate?: boolean }) => void;
  setOverlay: (next: ActiveOverlay) => void;
  closeOverlay: () => void;
  reloadStoreAndThumbs: () => Promise<void>;
  showToast: (message: string) => void;
}

export function useRackActions({
  store,
  persistStore,
  setOverlay,
  closeOverlay,
  reloadStoreAndThumbs,
  showToast,
}: UseRackActionsOptions) {
  const handleAddRack = useCallback(
    (rawName: string) => {
      const name = rawName.trim();
      closeOverlay();
      if (!name || !store) return;
      const newRack: Rack = {
        id: makeId("rack"),
        name: name.slice(0, 8),
        color: RACK_COLORS[store.racks.length % RACK_COLORS.length],
        boundApps: [],
      };
      persistStore((prev) => ({
        ...prev,
        racks: [...prev.racks, newRack],
        activeRackId: newRack.id,
      }));
      showToast(`已新增「${newRack.name}」`);
    },
    [closeOverlay, persistStore, showToast, store]
  );

  const handleCommitRenameRack = useCallback(
    (rackId: string, rawName: string) => {
      closeOverlay();
      const trimmed = rawName.trim().slice(0, 8);
      if (!trimmed) return;
      persistStore((prev) => ({
        ...prev,
        racks: prev.racks.map((r) => (r.id === rackId ? { ...r, name: trimmed } : r)),
      }));
      showToast(`已重命名为「${trimmed}」`);
    },
    [closeOverlay, persistStore, showToast]
  );

  const handleConfirmRemoveRack = useCallback(
    (rack: Rack, mode: RemoveRackMode, targetRackId?: string) => {
      closeOverlay();
      if (!store || store.racks.length <= 1) return;
      const remainingRacks = store.racks.filter((r) => r.id !== rack.id);
      const targetRack =
        (targetRackId ? remainingRacks.find((r) => r.id === targetRackId) : undefined) ??
        remainingRacks[0];
      if (!targetRack) return;

      const cardCount = store.cards.filter((c) => c.rackId === rack.id).length;

      persistStore((prev) => removeRackFromStore(prev, rack.id, mode, targetRack.id), {
        immediate: true,
      });

      if (mode === "delete") {
        showToast(
          cardCount > 0 ? `已删除「${rack.name}」及 ${cardCount} 张卡片` : `已删除「${rack.name}」`
        );
      } else {
        showToast(`已移除「${rack.name}」，${cardCount} 张卡片已移至「${targetRack.name}」`);
      }
    },
    [closeOverlay, persistStore, showToast, store]
  );

  const handleRemoveRack = useCallback(
    (rack: Rack) => {
      if (!store || store.racks.length <= 1) return;
      const cardCount = store.cards.filter((c) => c.rackId === rack.id).length;
      if (cardCount === 0) {
        handleConfirmRemoveRack(rack, "delete");
        return;
      }
      setOverlay({ type: "confirm-delete-rack", rack });
    },
    [handleConfirmRemoveRack, setOverlay, store]
  );

  const handleToggleBindApp = useCallback(
    (rack: Rack, processName: string) => {
      const normalized = processName.trim().toLowerCase();
      if (!normalized) return;
      const alreadyBound = (rack.boundApps ?? []).some(
        (app) => app.toLowerCase() === normalized
      );
      persistStore((prev) => ({
        ...prev,
        racks: prev.racks.map((r) => {
          const list = (r.boundApps ?? []).filter((app) => app.toLowerCase() !== normalized);
          if (r.id === rack.id && !alreadyBound) {
            return { ...r, boundApps: [...list, normalized] };
          }
          return { ...r, boundApps: list };
        }),
      }));
      showToast(
        alreadyBound
          ? `已取消「${rack.name}」与 ${normalized} 的绑定`
          : `在 ${normalized} 中呼出时将自动切到「${rack.name}」`
      );
    },
    [persistStore, showToast]
  );

  const handleExportRack = useCallback(
    async (rack: Rack) => {
      try {
        const saved = await exportRackZip(rack.id, rack.name);
        if (saved) showToast(`已导出挂绳「${rack.name}」`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "导出挂绳失败");
      }
    },
    [showToast]
  );

  const handleImportRack = useCallback(async () => {
    try {
      const imported = await importRackZip();
      if (imported) {
        await reloadStoreAndThumbs();
        const latestRack = imported.racks[imported.racks.length - 1];
        showToast(latestRack ? `已导入挂绳「${latestRack.name}」` : "已导入挂绳");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "导入挂绳失败");
    }
  }, [reloadStoreAndThumbs, showToast]);

  return {
    handleAddRack,
    handleCommitRenameRack,
    handleRemoveRack,
    handleConfirmRemoveRack,
    handleToggleBindApp,
    handleExportRack,
    handleImportRack,
  };
}
