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

/**
 * Inserts a batch of cards into the target rack in their original order,
 * respecting the single-pinned-card invariant and normalizing once.
 */
export function insertCardsBatchIntoRack(
  cards: CardItem[],
  rackId: string,
  newCards: CardItem[]
): CardItem[] {
  if (newCards.length === 0) return cards;
  const normalizedIncoming = newCards.map((c) => (c.rackId === rackId ? c : { ...c, rackId }));
  const hasPinnedIncoming = normalizedIncoming.some((c) => c.pinned);

  const cleaned = hasPinnedIncoming
    ? cards.map((c) => (c.rackId === rackId && c.pinned ? { ...c, pinned: false } : c))
    : cards;

  if (hasPinnedIncoming) {
    return normalizeRackCards([...normalizedIncoming, ...cleaned], rackId);
  }

  let lastPinnedIdx = -1;
  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i].rackId === rackId && cleaned[i].pinned) {
      lastPinnedIdx = i;
    }
  }
  const next = [...cleaned];
  next.splice(lastPinnedIdx + 1, 0, ...normalizedIncoming);
  return normalizeRackCards(next, rackId);
}

export interface RackStorePersistenceController {
  markLoaded: () => void;
  enqueueSave: (snapshot: RackStore, version: number) => Promise<void>;
  nextVersion: () => number;
  getState: () => {
    contentVersion: number;
    savedVersion: number;
    committedBackendVersion: number | null;
    saveError: string | null;
  };
  retrySave: (getCurrentSnapshot: () => RackStore | null) => Promise<void>;
  flushSave: (getCurrentSnapshot: () => RackStore | null) => Promise<boolean>;
}

export function createRackStorePersistence(
  persistFn: (snapshot: RackStore) => Promise<number | void>,
  callbacks?: {
    onErrorChange?: (error: string | null) => void;
    onSaveError?: (message: string) => void;
  }
): RackStorePersistenceController {
  let contentVersion = 0;
  let savedVersion = 0;
  let failedVersion = 0;
  let committedBackendVersion: number | null = null;
  let saveError: string | null = null;
  let saveQueue: Promise<void> = Promise.resolve();

  const setError = (err: string | null) => {
    saveError = err;
    callbacks?.onErrorChange?.(err);
  };

  const enqueueSave = (snapshot: RackStore, version: number): Promise<void> => {
    saveQueue = saveQueue
      .then(async () => {
        if (version <= savedVersion && saveError === null) {
          return;
        }
        try {
          const committed = await persistFn(snapshot);
          if (typeof committed === "number" && Number.isFinite(committed)) {
            committedBackendVersion = committed;
          }
          if (version > savedVersion) {
            savedVersion = version;
          }
          if (saveError !== null && (version >= failedVersion || savedVersion >= contentVersion)) {
            setError(null);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : "保存数据失败";
          failedVersion = version;
          setError(msg);
          callbacks?.onSaveError?.(msg);
        }
      });
    return saveQueue;
  };

  return {
    markLoaded() {
      savedVersion = contentVersion;
      failedVersion = 0;
      if (saveError !== null) setError(null);
    },
    nextVersion() {
      contentVersion += 1;
      return contentVersion;
    },
    enqueueSave,
    getState() {
      return {
        contentVersion,
        savedVersion,
        committedBackendVersion,
        saveError,
      };
    },
    async retrySave(getCurrentSnapshot) {
      const snapshot = getCurrentSnapshot();
      if (!snapshot) return;
      if (savedVersion >= contentVersion && saveError === null) {
        await saveQueue;
        return;
      }
      await enqueueSave(snapshot, contentVersion);
    },
    async flushSave(getCurrentSnapshot) {
      const snapshot = getCurrentSnapshot();
      if (snapshot && savedVersion < contentVersion) {
        await enqueueSave(snapshot, contentVersion);
      } else {
        await saveQueue;
      }
      return saveError === null && savedVersion >= contentVersion;
    },
  };
}

interface UseRackStoreOptions {
  onSaveError?: (message: string) => void;
}

export function useRackStore(options?: UseRackStoreOptions) {
  const [store, setStoreState] = useState<RackStore | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const storeRef = useRef<RackStore | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const onSaveErrorRef = useRef(options?.onSaveError);
  onSaveErrorRef.current = options?.onSaveError;

  const persistenceRef = useRef<RackStorePersistenceController | null>(null);
  if (!persistenceRef.current) {
    persistenceRef.current = createRackStorePersistence((snapshot) => saveStore(snapshot), {
      onErrorChange: (err) => setSaveError(err),
      onSaveError: (msg) => onSaveErrorRef.current?.(msg),
    });
  }

  const clearDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const setStore = useCallback(
    (next: RackStore | null) => {
      clearDebounce();
      storeRef.current = next;
      persistenceRef.current?.markLoaded();
      setStoreState(next);
    },
    [clearDebounce]
  );

  const scheduleSave = useCallback(
    (next: RackStore, immediate?: boolean) => {
      const persistence = persistenceRef.current;
      if (!persistence) return;
      const version = persistence.nextVersion();
      clearDebounce();
      if (immediate) {
        void persistence.enqueueSave(next, version);
      } else {
        debounceTimerRef.current = window.setTimeout(() => {
          debounceTimerRef.current = null;
          if (storeRef.current) {
            void persistence.enqueueSave(storeRef.current, persistence.getState().contentVersion);
          }
        }, 140);
      }
    },
    [clearDebounce]
  );

  const persistStore = useCallback(
    (updater: (prev: RackStore) => RackStore, opts?: { immediate?: boolean }) => {
      setStoreState((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        if (next === prev) return prev;
        storeRef.current = next;
        scheduleSave(next, opts?.immediate);
        return next;
      });
    },
    [scheduleSave]
  );

  const insertCardsBatch = useCallback(
    (rackId: string, newCards: CardItem[], opts?: { immediate?: boolean }) => {
      if (newCards.length === 0) return;
      setStoreState((prev) => {
        if (!prev) return prev;
        const nextCards = insertCardsBatchIntoRack(prev.cards, rackId, newCards);
        const next: RackStore = { ...prev, cards: nextCards };
        storeRef.current = next;
        scheduleSave(next, opts?.immediate ?? true);
        return next;
      });
    },
    [scheduleSave]
  );

  const retrySave = useCallback(async () => {
    clearDebounce();
    await persistenceRef.current?.retrySave(() => storeRef.current);
  }, [clearDebounce]);

  const flushSave = useCallback(async (): Promise<boolean> => {
    clearDebounce();
    if (!persistenceRef.current) return true;
    return persistenceRef.current.flushSave(() => storeRef.current);
  }, [clearDebounce]);

  useEffect(() => {
    return () => {
      clearDebounce();
    };
  }, [clearDebounce]);

  return {
    store,
    setStore,
    persistStore,
    insertCardsBatch,
    saveError,
    retrySave,
    flushSave,
  };
}
