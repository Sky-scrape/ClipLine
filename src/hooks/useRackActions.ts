import { useCallback, useRef } from "react";
import type { CardItem, Rack, RackStore } from "../types";
import type { ActiveOverlay } from "./useRackWindow";
import { deleteImage, deleteStoredFile, exportRackZip, importRackZip } from "../lib/bridge";
import { RACK_COLORS } from "../lib/layout";
import { normalizeRackCards } from "./useRackStore";
import { makeId } from "./useCardActions";

export type RemoveRackMode = "delete" | "move";

export function clearRackCardsInStore(
  prev: RackStore,
  rackId: string,
  cardIds?: ReadonlySet<string> | readonly string[]
): RackStore {
  const idSet = cardIds
    ? cardIds instanceof Set
      ? cardIds
      : new Set(cardIds)
    : null;

  const nextCards = prev.cards.filter((c) => {
    if (c.rackId !== rackId) return true;
    return idSet ? !idSet.has(c.id) : false;
  });

  if (nextCards.length === prev.cards.length) return prev;
  return {
    ...prev,
    cards: nextCards,
  };
}

export function collectExclusiveMediaToDelete(
  removedCards: readonly CardItem[],
  keptCards: readonly CardItem[]
): { images: string[]; managedFiles: string[] } {
  const keptImages = new Set<string>();
  const keptManagedPaths = new Set<string>();

  for (const card of keptCards) {
    if (card.imageFile) keptImages.add(card.imageFile);
    if (card.kind === "file" && card.storageMode === "managed" && card.filePath) {
      keptManagedPaths.add(card.filePath);
    }
  }

  const images = new Set<string>();
  const managedFiles = new Set<string>();

  for (const card of removedCards) {
    if (card.imageFile && !keptImages.has(card.imageFile)) {
      images.add(card.imageFile);
    }
    if (
      card.kind === "file" &&
      card.storageMode === "managed" &&
      card.filePath &&
      !keptManagedPaths.has(card.filePath)
    ) {
      managedFiles.add(card.filePath);
    }
  }

  return {
    images: Array.from(images),
    managedFiles: Array.from(managedFiles),
  };
}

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

export interface ClearRackCommitResult {
  removedCards: CardItem[];
  originalOrderIds: string[];
}

export interface RemoveRackCommitResult {
  rack: Rack;
  rackIndex: number;
  removedCards: CardItem[];
  originalOrderIds: string[];
}

export function restoreDeletedRackInStore(
  prev: RackStore,
  rack: Rack,
  rackIndex: number,
  restoredCards: readonly CardItem[],
  originalOrderIds?: readonly string[]
): RackStore {
  const alreadyExists = prev.racks.some((r) => r.id === rack.id);
  const nextRacks = alreadyExists
    ? prev.racks
    : (() => {
        const clampedIdx = Math.max(0, Math.min(rackIndex, prev.racks.length));
        const copy = [...prev.racks];
        copy.splice(clampedIdx, 0, rack);
        return copy;
      })();

  const baseStore: RackStore = alreadyExists
    ? prev
    : {
        ...prev,
        racks: nextRacks,
      };

  if (restoredCards.length === 0) {
    return baseStore;
  }

  const orderIds = originalOrderIds ?? restoredCards.map((c) => c.id);
  return restoreClearedCardsInStore(baseStore, rack.id, restoredCards, orderIds);
}

export function restoreClearedCardsInStore(
  prev: RackStore,
  rackId: string,
  restoredCards: readonly CardItem[],
  originalOrderIds: readonly string[]
): RackStore {
  if (restoredCards.length === 0) return prev;
  if (!prev.racks.some((r) => r.id === rackId)) return prev;

  const existingIds = new Set(prev.cards.map((c) => c.id));
  const toRestore = restoredCards.filter((c) => !existingIds.has(c.id));
  if (toRestore.length === 0) return prev;

  const rackHasPinned = prev.cards.some((c) => c.rackId === rackId && c.pinned);
  let seenPinnedInRestore = rackHasPinned;

  const restoredById = new Map<string, CardItem>();
  for (const card of toRestore) {
    const shouldPin = Boolean(card.pinned) && !seenPinnedInRestore;
    if (shouldPin) seenPinnedInRestore = true;
    restoredById.set(card.id, {
      ...card,
      rackId,
      pinned: shouldPin,
    });
  }

  const currentRackCards = prev.cards.filter((c) => c.rackId === rackId);
  const currentRackById = new Map(currentRackCards.map((c) => [c.id, c]));
  const orderedRackCards: CardItem[] = [];
  const placedIds = new Set<string>();

  for (const id of originalOrderIds) {
    const existing = currentRackById.get(id);
    if (existing) {
      orderedRackCards.push(existing);
      placedIds.add(id);
      continue;
    }
    const restored = restoredById.get(id);
    if (restored) {
      orderedRackCards.push(restored);
      placedIds.add(id);
    }
  }

  for (const card of toRestore) {
    if (!placedIds.has(card.id)) {
      orderedRackCards.push(restoredById.get(card.id)!);
      placedIds.add(card.id);
    }
  }

  for (const card of currentRackCards) {
    if (!placedIds.has(card.id)) {
      orderedRackCards.push(card);
      placedIds.add(card.id);
    }
  }

  let nextCards: CardItem[];
  if (currentRackCards.length > 0) {
    let inserted = false;
    nextCards = [];
    for (const card of prev.cards) {
      if (card.rackId === rackId) {
        if (!inserted) {
          nextCards.push(...orderedRackCards);
          inserted = true;
        }
      } else {
        nextCards.push(card);
      }
    }
  } else {
    nextCards = [...prev.cards, ...orderedRackCards];
  }

  return {
    ...prev,
    cards: normalizeRackCards(nextCards, rackId),
  };
}

interface UseRackActionsOptions {
  store: RackStore | null;
  storeRef?: { current: RackStore | null };
  isClearingRack?: boolean;
  onBeforeClearRequest?: () => void;
  onDeleteRack?: (rack: Rack) => void;
  persistStore: (updater: (prev: RackStore) => RackStore, opts?: { immediate?: boolean }) => void;
  setOverlay: (next: ActiveOverlay) => void;
  closeOverlay: () => void;
  reloadStoreAndThumbs: () => Promise<void>;
  showToast: (message: string) => void;
}

export function useRackActions({
  store,
  storeRef,
  isClearingRack = false,
  onBeforeClearRequest,
  onDeleteRack,
  persistStore,
  setOverlay,
  closeOverlay,
  reloadStoreAndThumbs,
  showToast,
}: UseRackActionsOptions) {
  const internalStoreRef = useRef<RackStore | null>(store);
  internalStoreRef.current = store;
  const isClearingRef = useRef(isClearingRack);
  isClearingRef.current = isClearingRack;
  const onBeforeClearRequestRef = useRef(onBeforeClearRequest);
  onBeforeClearRequestRef.current = onBeforeClearRequest;
  const onDeleteRackRef = useRef(onDeleteRack);
  onDeleteRackRef.current = onDeleteRack;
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
    (
      rack: Rack,
      mode: RemoveRackMode,
      targetRackId?: string,
      opts?: { toastMessage?: string; deferMediaDelete?: boolean }
    ): RemoveRackCommitResult | null => {
      closeOverlay();
      const current = storeRef?.current ?? internalStoreRef.current;
      if (!current || current.racks.length <= 1) return null;
      const rackIndex = current.racks.findIndex((r) => r.id === rack.id);
      if (rackIndex === -1) return null;
      const snapshotRack = current.racks[rackIndex];
      const remainingRacks = current.racks.filter((r) => r.id !== rack.id);
      const targetRack =
        (targetRackId ? remainingRacks.find((r) => r.id === targetRackId) : undefined) ??
        remainingRacks[0];
      if (!targetRack) return null;

      const rackCards = current.cards.filter((c) => c.rackId === rack.id);
      const originalOrderIds = rackCards.map((c) => c.id);
      const cardCount = rackCards.length;

      persistStore((prev) => removeRackFromStore(prev, rack.id, mode, targetRack.id), {
        immediate: true,
      });

      if (opts?.deferMediaDelete && mode === "delete") {
        return {
          rack: snapshotRack,
          rackIndex,
          removedCards: rackCards,
          originalOrderIds,
        };
      }

      if (opts?.toastMessage) {
        showToast(opts.toastMessage);
      } else if (mode === "delete") {
        showToast(
          cardCount > 0 ? `已删除「${rack.name}」及 ${cardCount} 张卡片` : `已删除「${rack.name}」`
        );
      } else {
        showToast(`已移除「${rack.name}」，${cardCount} 张卡片已移至「${targetRack.name}」`);
      }

      return mode === "delete"
        ? {
            rack: snapshotRack,
            rackIndex,
            removedCards: rackCards,
            originalOrderIds,
          }
        : null;
    },
    [closeOverlay, persistStore, showToast, storeRef]
  );

  const handleRemoveRack = useCallback(
    (rack: Rack) => {
      const current = storeRef?.current ?? internalStoreRef.current;
      if (!current || current.racks.length <= 1 || isClearingRef.current) return;
      const cardCount = current.cards.filter((c) => c.rackId === rack.id).length;
      if (cardCount === 0) {
        if (onDeleteRackRef.current) {
          onDeleteRackRef.current(rack);
        } else {
          handleConfirmRemoveRack(rack, "delete");
        }
        return;
      }
      setOverlay({ type: "confirm-delete-rack", rack });
    },
    [handleConfirmRemoveRack, setOverlay, storeRef]
  );

  const handleRequestClearRack = useCallback(
    (rack: Rack) => {
      onBeforeClearRequestRef.current?.();
      const current = storeRef?.current ?? internalStoreRef.current;
      if (!current || isClearingRef.current) return;
      const hasCards = current.cards.some((c) => c.rackId === rack.id);
      if (!hasCards) return;
      setOverlay({ type: "confirm-clear-rack", rack });
    },
    [setOverlay, storeRef]
  );

  const handleConfirmClearRack = useCallback(
    (
      rack: Rack,
      capturedIds?: ReadonlySet<string>,
      opts?: { deferMediaDelete?: boolean }
    ): ClearRackCommitResult | null => {
      const current = storeRef?.current ?? internalStoreRef.current;
      if (!current) return null;

      const rackCards = current.cards.filter((c) => c.rackId === rack.id);
      const originalOrderIds = rackCards.map((c) => c.id);
      const removedCards = rackCards.filter((c) =>
        capturedIds ? capturedIds.has(c.id) : true
      );
      if (removedCards.length === 0) return null;

      const removedIdSet = new Set(removedCards.map((c) => c.id));

      persistStore((prev) => clearRackCardsInStore(prev, rack.id, removedIdSet), {
        immediate: true,
      });

      if (!opts?.deferMediaDelete) {
        const keptCards = current.cards.filter((c) => !removedIdSet.has(c.id));
        const media = collectExclusiveMediaToDelete(removedCards, keptCards);
        for (const imageFile of media.images) {
          void deleteImage(imageFile);
        }
        for (const filePath of media.managedFiles) {
          void deleteStoredFile(filePath);
        }
        showToast(`已剪断并清空「${rack.name}」（${removedCards.length} 张卡片）`);
      }

      return { removedCards, originalOrderIds };
    },
    [persistStore, showToast, storeRef]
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
    handleRequestClearRack,
    handleConfirmClearRack,
    handleToggleBindApp,
    handleExportRack,
    handleImportRack,
  };
}
