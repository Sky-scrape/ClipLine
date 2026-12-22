import { useCallback, useEffect, useRef, useState } from "react";
import type { CardItem, RackStore } from "../types";
import { saveStore } from "../lib/bridge";

export function normalizeRackCards(cards: CardItem[], rackId: string): CardItem[] {
  const rackCards = cards.filter((c) => c.rackId === rackId);
  let keptPinned = false;
  let pinnedCard: CardItem | null = null;
  const unpinned: CardItem[] = [];
  for (const c of rackCards) {
    if (c.pinned && !keptPinned) {
      keptPinned = true;
      pinnedCard = c;
    } else {
      unpinned.push(c.pinned ? { ...c, pinned: false } : c);
    }
  }
  const ordered = pinnedCard ? [pinnedCard, ...unpinned] : unpinned;
  let cursor = 0;
  return cards.map((c) => (c.rackId === rackId ? ordered[cursor++] : c));
}

export function insertCardIntoRack(cards: CardItem[], newCard: CardItem): CardItem[] {
  const cleaned = newCard.pinned
    ? cards.map((c) =>
        c.rackId === newCard.rackId && c.pinned ? { ...c, pinned: false } : c
      )
    : cards;
  if (newCard.pinned) {
    return normalizeRackCards([newCard, ...cleaned], newCard.rackId);
  }
  let lastPinnedIdx = -1;
  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i].rackId === newCard.rackId && cleaned[i].pinned) {
      lastPinnedIdx = i;
    }
  }
  const next = [...cleaned];
  next.splice(lastPinnedIdx + 1, 0, newCard);
  return normalizeRackCards(next, newCard.rackId);
}

interface UseRackStoreOptions {
  onSaveError?: (message: string) => void;
}

export function useRackStore(options?: UseRackStoreOptions) {
  const [store, setStoreState] = useState<RackStore | null>(null);
  const storeRef = useRef<RackStore | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const onSaveErrorRef = useRef(options?.onSaveError);
  onSaveErrorRef.current = options?.onSaveError;

  const setStore = useCallback((next: RackStore | null) => {
    storeRef.current = next;
    setStoreState(next);
  }, []);

  const enqueueSave = useCallback((snapshot: RackStore) => {
    saveQueueRef.current = saveQueueRef.current
      .then(async () => {
        await saveStore(snapshot);
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : "保存数据失败";
        onSaveErrorRef.current?.(msg);
      });
  }, []);

  const persistStore = useCallback(
    (
      updater: (prev: RackStore) => RackStore,
      opts?: { immediate?: boolean }
    ) => {
      setStoreState((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        storeRef.current = next;

        if (debounceTimerRef.current !== null) {
          window.clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        if (opts?.immediate) {
          enqueueSave(next);
        } else {
          debounceTimerRef.current = window.setTimeout(() => {
            debounceTimerRef.current = null;
            if (storeRef.current) {
              enqueueSave(storeRef.current);
            }
          }, 140);
        }
        return next;
      });
    },
    [enqueueSave]
  );

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, []);

  return {
    store,
    setStore,
    persistStore,
  };
}
