import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, ClipboardPaste, Image as ImageIcon, Paperclip } from "lucide-react";
import type {
  AppSettings,
  CardItem,
  ClipboardHistoryItem,
  ClipboardHistoryMeta,
  ImportBackupResult,
  RackStore,
} from "./types";
import { HangingCard } from "./components/HangingCard";
import { ContextMenu } from "./components/ContextMenu";
import { RopeBackdrop } from "./components/RopeBackdrop";
import { RopeCutOverlay } from "./components/RopeCutOverlay";
import { RackToolbar } from "./components/RackToolbar";
import {
  bootstrapApp,
  checkPathsExist,
  clearClipboardHistory,
  DEFAULT_SETTINGS,
  deleteClipboardHistoryItem,
  deleteImage,
  deleteStoredFile,
  getClipboardHistory,
  importDroppedPaths,
  isTauriEnv,
  listenClipboardHistoryMeta,
  listenDragDrop,
  listenMenubarDndDropFiles,
  listenMenubarDndDropText,
  listenStoreExternalChanged,
  loadStore,
  patchActiveRack,
  prefetchImageCopy,
  resolveImageOriginalUrls,
  resolveImageThumbUrls,
  saveSettings,
  setWindowFocusable,
  toAssetUrl,
} from "./lib/bridge";
import {
  buildCardLayout,
  CARD_GAP,
  cardWidth,
  DRAG_THRESHOLD_PX,
  findVisibleCardRange,
  RAIL_PAD_X,
  sampleRopeAtX,
} from "./lib/layout";
import { filterAndRankCards, filterClipboardHistory, parseSearchQuery } from "./lib/search";
import {
  getCardDropCssVars,
  prefersReducedMotion,
  ROPE_CUT_TIMING,
  type RopeCutMode,
  type RopeCutPhase,
} from "./lib/ropeCut";
import { playRopeCutSound, playRopeRehangSound } from "./lib/sound";
import { hasTemplateVariables } from "./lib/template";
import { formatShortcutForDisplay, PASTE_SHORTCUT_LABEL } from "./lib/platform";
import { useAsyncListener } from "./hooks/useAsyncListener";
import { useCardDrag } from "./hooks/useCardDrag";
import { insertCardIntoRack, normalizeRackCards, useRackStore } from "./hooks/useRackStore";
import { NO_OVERLAY, useRackWindow } from "./hooks/useRackWindow";
import { useRailScroll } from "./hooks/useRailScroll";
import { makeId, randomClipStyle, randomTilt, useCardActions } from "./hooks/useCardActions";
import {
  collectExclusiveMediaToDelete,
  restoreClearedCardsInStore,
  restoreDeletedRackInStore,
  useRackActions,
  type ClearRackCommitResult,
  type RemoveRackCommitResult,
  type RemoveRackMode,
} from "./hooks/useRackActions";

const CardEditorModal = lazy(() =>
  import("./components/CardEditorModal").then((m) => ({ default: m.CardEditorModal }))
);
const ClearRackModal = lazy(() =>
  import("./components/ClearRackModal").then((m) => ({ default: m.ClearRackModal }))
);
const DeleteRackModal = lazy(() =>
  import("./components/DeleteRackModal").then((m) => ({ default: m.DeleteRackModal }))
);
const SettingsModal = lazy(() =>
  import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal }))
);

interface ClearFxState {
  rackId: string | null;
  phase: RopeCutPhase;
  mode: RopeCutMode;
  capturedIds: Set<string>;
  removedCount: number;
  reduced: boolean;
}

const IDLE_CLEAR_FX: ClearFxState = {
  rackId: null,
  phase: "idle",
  mode: "clear",
  capturedIds: new Set(),
  removedCount: 0,
  reduced: false,
};

interface ToastState {
  id: number;
  message: string;
  undoLabel?: string;
  onUndo?: () => void;
  durationMs: number;
}

type PendingUndoAction =
  | {
      kind: "clear";
      id: number;
      rackId: string;
      rackName: string;
      removedCards: CardItem[];
      originalOrderIds: string[];
      timerId: number;
    }
  | {
      kind: "delete";
      id: number;
      rack: { id: string; name: string; color: string; boundApps?: string[] };
      rackIndex: number;
      removedCards: CardItem[];
      originalOrderIds: string[];
      timerId: number;
    };

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [clipboardHistoryMeta, setClipboardHistoryMeta] = useState<ClipboardHistoryMeta>({
    count: 0,
    revision: 0,
  });
  const [clipboardHistory, setClipboardHistory] = useState<ClipboardHistoryItem[]>([]);
  const [hoverPreview, setHoverPreview] = useState<{
    card: CardItem;
    x: number;
    y: number;
  } | null>(null);
  const [imageCache, setImageCache] = useState<Record<string, string>>({});
  const [originalImageCache, setOriginalImageCache] = useState<Record<string, string>>({});
  const [pathExistsMap, setPathExistsMap] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [copiedCardId, setCopiedCardId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [externalDragOver, setExternalDragOver] = useState(false);
  const [clearFx, setClearFx] = useState<ClearFxState>(IDLE_CLEAR_FX);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const hoverPreviewTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastSeqRef = useRef(0);
  const pendingUndoRef = useRef<PendingUndoAction | null>(null);
  const pendingUndoSeqRef = useRef(0);
  const pathCheckCacheRef = useRef<Map<string, { exists: boolean; checkedAt: number }>>(new Map());
  const clearFxRef = useRef<ClearFxState>(IDLE_CLEAR_FX);
  clearFxRef.current = clearFx;
  const clearCommittedRef = useRef(false);
  const clearTimersRef = useRef<number[]>([]);
  const clearRafRef = useRef<number | null>(null);
  const clearDropVarsRef = useRef<Map<string, CSSProperties>>(new Map());
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const showToast = useCallback(
    (
      message: string,
      opts?: { undoLabel?: string; onUndo?: () => void; durationMs?: number }
    ) => {
      const durationMs = opts?.durationMs ?? (opts?.onUndo ? 5000 : 1700);
      const id = ++toastSeqRef.current;
      setToast({
        id,
        message,
        undoLabel: opts?.undoLabel,
        onUndo: opts?.onUndo,
        durationMs,
      });
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => {
        setToast((curr) => (curr?.id === id ? null : curr));
      }, durationMs);
    },
    []
  );

  const clearHoverPreview = useCallback(() => {
    if (hoverPreviewTimerRef.current) {
      window.clearTimeout(hoverPreviewTimerRef.current);
      hoverPreviewTimerRef.current = null;
    }
    setHoverPreview(null);
  }, []);

  const { store, setStore, persistStore, insertCardsBatch, saveError, retrySave, flushSave } =
    useRackStore({
      onSaveError: (msg) => showToast(`保存失败：${msg}`),
    });
  const storeRef = useRef<RackStore | null>(store);
  storeRef.current = store;

  const activeRackId = store?.activeRackId ?? store?.racks[0]?.id ?? "common";
  const hasMultipleRacks = (store?.racks.length ?? 0) > 1;

  // Precomputed O(N) rack counts & normalized search index (zero per-keystroke allocations)
  const rackCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    if (!store) return counts;
    for (const card of store.cards) {
      counts[card.rackId] = (counts[card.rackId] ?? 0) + 1;
    }
    return counts;
  }, [store]);

  const rackNamesById = useMemo(() => {
    const map: Record<string, string> = {};
    if (!store) return map;
    for (const rack of store.racks) {
      map[rack.id] = rack.name;
    }
    return map;
  }, [store]);

  const isClipSearch = useMemo(
    () => parseSearchQuery(searchQuery).clipboardOnly,
    [searchQuery]
  );

  const matchedClipHistory = useMemo(
    () => (isClipSearch ? filterClipboardHistory(clipboardHistory, searchQuery) : []),
    [isClipSearch, clipboardHistory, searchQuery]
  );

  const visibleCards = useMemo(() => {
    if (!store) return [];
    if (isClipSearch) return [];
    if (searchQuery.trim()) {
      return filterAndRankCards(store.cards, searchQuery, rackNamesById);
    }
    const pinned: CardItem[] = [];
    const normal: CardItem[] = [];
    for (let i = 0; i < store.cards.length; i++) {
      const card = store.cards[i];
      if (card.rackId === activeRackId) {
        if (card.pinned) pinned.push(card);
        else normal.push(card);
      }
    }
    return pinned.length > 0 ? [...pinned, ...normal] : normal;
  }, [store, rackNamesById, activeRackId, searchQuery]);

  const cardLayout = useMemo(() => buildCardLayout(visibleCards), [visibleCards]);

  const visibleCardsRef = useRef<CardItem[]>(visibleCards);
  visibleCardsRef.current = visibleCards;
  const activeRackIdRef = useRef<string>(activeRackId);
  activeRackIdRef.current = activeRackId;
  const cardLayoutRef = useRef(cardLayout);
  cardLayoutRef.current = cardLayout;
  const railElBridgeRef = useRef<HTMLDivElement | null>(null);
  const stageWidthRef = useRef<number>(1020);

  // Ref bridges so useCardDrag / flushPendingClear can run before useRackWindow & actions with no circular deps
  const commitMoveRef = useRef<(rackId: string, fromIdx: number, toIdx: number) => void>(() => {});
  const dropOnRackRef = useRef<(cardId: string, targetRackId: string) => void>(() => {});
  const dragActivatedRef = useRef<() => void>(() => {});
  const confirmClearRackRef = useRef<
    (
      rack: { id: string; name: string; color: string; boundApps?: string[] },
      capturedIds?: ReadonlySet<string>,
      opts?: { deferMediaDelete?: boolean }
    ) => ClearRackCommitResult | null
  >(() => null);
  const confirmRemoveRackRef = useRef<
    (
      rack: { id: string; name: string; color: string; boundApps?: string[] },
      mode: RemoveRackMode,
      targetRackId?: string,
      opts?: { toastMessage?: string; deferMediaDelete?: boolean }
    ) => RemoveRackCommitResult | null
  >(() => null);
  const startRopeCutRef = useRef<
    (
      rack: { id: string; name: string; color: string; boundApps?: string[] },
      mode: RopeCutMode
    ) => void
  >(() => {});

  const flushPendingUndoMedia = useCallback(() => {
    const pending = pendingUndoRef.current;
    if (!pending) return;
    pendingUndoRef.current = null;
    window.clearTimeout(pending.timerId);
    const latestCards = storeRef.current?.cards ?? [];
    const media = collectExclusiveMediaToDelete(pending.removedCards, latestCards);
    for (const imageFile of media.images) {
      void deleteImage(imageFile);
    }
    for (const filePath of media.managedFiles) {
      void deleteStoredFile(filePath);
    }
  }, []);

  const handleUndoPending = useCallback(() => {
    const pending = pendingUndoRef.current;
    if (!pending) return;
    pendingUndoRef.current = null;
    window.clearTimeout(pending.timerId);

    const current = storeRef.current;
    if (pending.kind === "delete") {
      const existingIds = new Set(current?.cards.map((c) => c.id) ?? []);
      const restoredCount = pending.removedCards.filter((c) => !existingIds.has(c.id)).length;
      setSearchQuery("");
      persistStore(
        (prev) => ({
          ...restoreDeletedRackInStore(
            prev,
            pending.rack,
            pending.rackIndex,
            pending.removedCards,
            pending.originalOrderIds
          ),
          activeRackId: pending.rack.id,
        }),
        { immediate: true }
      );
      void patchActiveRack(pending.rack.id);
      showToast(
        restoredCount > 0
          ? `已撤销移除挂杆「${pending.rack.name}」（${restoredCount} 张卡片）`
          : `已撤销移除挂杆「${pending.rack.name}」`
      );
      return;
    }

    if (!current || !current.racks.some((r) => r.id === pending.rackId)) {
      const latestCards = current?.cards ?? [];
      const media = collectExclusiveMediaToDelete(pending.removedCards, latestCards);
      for (const imageFile of media.images) {
        void deleteImage(imageFile);
      }
      for (const filePath of media.managedFiles) {
        void deleteStoredFile(filePath);
      }
      return;
    }

    const existingIds = new Set(current.cards.map((c) => c.id));
    const restoredCount = pending.removedCards.filter((c) => !existingIds.has(c.id)).length;
    persistStore(
      (prev) =>
        restoreClearedCardsInStore(
          prev,
          pending.rackId,
          pending.removedCards,
          pending.originalOrderIds
        ),
      { immediate: true }
    );
    showToast(`已撤销清空「${pending.rackName}」（${restoredCount} 张卡片）`);
  }, [persistStore, showToast]);

  const commitClearWithUndo = useCallback(
    (
      rack: { id: string; name: string; color: string; boundApps?: string[] },
      capturedIds: ReadonlySet<string>
    ) => {
      flushPendingUndoMedia();
      const result = confirmClearRackRef.current(rack, capturedIds, {
        deferMediaDelete: true,
      });
      if (!result || result.removedCards.length === 0) return;

      const UNDO_WINDOW_MS = 5000;
      const undoId = ++pendingUndoSeqRef.current;
      const timerId = window.setTimeout(() => {
        if (pendingUndoRef.current?.id === undoId) {
          flushPendingUndoMedia();
        }
      }, UNDO_WINDOW_MS);

      pendingUndoRef.current = {
        kind: "clear",
        id: undoId,
        rackId: rack.id,
        rackName: rack.name,
        removedCards: result.removedCards,
        originalOrderIds: result.originalOrderIds,
        timerId,
      };

      showToast(
        `已剪断并清空「${rack.name}」（${result.removedCards.length} 张卡片）`,
        {
          undoLabel: "撤销",
          onUndo: handleUndoPending,
          durationMs: UNDO_WINDOW_MS,
        }
      );
    },
    [flushPendingUndoMedia, handleUndoPending, showToast]
  );

  const commitDeleteWithUndo = useCallback(
    (rack: { id: string; name: string; color: string; boundApps?: string[] }) => {
      flushPendingUndoMedia();
      const result = confirmRemoveRackRef.current(rack, "delete", undefined, {
        deferMediaDelete: true,
      });
      if (!result) return;

      const UNDO_WINDOW_MS = 5000;
      const undoId = ++pendingUndoSeqRef.current;
      const timerId = window.setTimeout(() => {
        if (pendingUndoRef.current?.id === undoId) {
          flushPendingUndoMedia();
        }
      }, UNDO_WINDOW_MS);

      pendingUndoRef.current = {
        kind: "delete",
        id: undoId,
        rack: result.rack,
        rackIndex: result.rackIndex,
        removedCards: result.removedCards,
        originalOrderIds: result.originalOrderIds,
        timerId,
      };

      showToast(
        result.removedCards.length > 0
          ? `已剪断并移除挂杆「${result.rack.name}」（${result.removedCards.length} 张卡片）`
          : `已剪断并移除挂杆「${result.rack.name}」`,
        {
          undoLabel: "撤销",
          onUndo: handleUndoPending,
          durationMs: UNDO_WINDOW_MS,
        }
      );
    },
    [flushPendingUndoMedia, handleUndoPending, showToast]
  );

  const cancelClearTimers = useCallback(() => {
    for (const id of clearTimersRef.current) {
      window.clearTimeout(id);
    }
    clearTimersRef.current = [];
    if (clearRafRef.current !== null) {
      window.cancelAnimationFrame(clearRafRef.current);
      clearRafRef.current = null;
    }
  }, []);

  const flushPendingClear = useCallback(() => {
    const fx = clearFxRef.current;
    if (fx.phase === "idle") return;
    cancelClearTimers();
    if (!clearCommittedRef.current && fx.rackId) {
      clearCommittedRef.current = true;
      const rack = storeRef.current?.racks.find((r) => r.id === fx.rackId);
      if (rack) {
        if (fx.mode === "delete") {
          commitDeleteWithUndo(rack);
        } else if (fx.capturedIds.size > 0) {
          commitClearWithUndo(rack, fx.capturedIds);
        }
      }
    }
    clearDropVarsRef.current.clear();
    clearFxRef.current = IDLE_CLEAR_FX;
    setClearFx(IDLE_CLEAR_FX);
  }, [cancelClearTimers, commitClearWithUndo, commitDeleteWithUndo]);

  useEffect(() => {
    return () => {
      flushPendingClear();
      flushPendingUndoMedia();
    };
  }, [flushPendingClear, flushPendingUndoMedia]);

  const handleCommitMoveBridge = useCallback(
    (rackId: string, fromIdx: number, toIdx: number) => commitMoveRef.current(rackId, fromIdx, toIdx),
    []
  );
  const handleDropOnRackBridge = useCallback(
    (cardId: string, targetRackId: string) => dropOnRackRef.current(cardId, targetRackId),
    []
  );
  const handleDragActivatedBridge = useCallback(() => dragActivatedRef.current(), []);

  const {
    draggingCardId,
    dropRackId,
    previewShifts,
    suppressLayout,
    settleState,
    isDraggingCard,
    isCardHeld,
    handleCardPointerDown,
    endCardDrag,
    shouldSuppressClick,
  } = useCardDrag({
    searchQuery,
    visibleCardsRef,
    activeRackIdRef,
    railRef: railElBridgeRef,
    stageWidthRef,
    cardWidth,
    cardGap: CARD_GAP,
    dragThresholdPx: DRAG_THRESHOLD_PX,
    canDragSingleCard: hasMultipleRacks,
    onCommitMove: handleCommitMoveBridge,
    onDropOnRack: handleDropOnRackBridge,
    onDragActivated: handleDragActivatedBridge,
  });

  const isDraggingCardRef = useRef(isDraggingCard);
  isDraggingCardRef.current = isDraggingCard;
  const draggingCardIdRef = useRef(draggingCardId);
  draggingCardIdRef.current = draggingCardId;

  const {
    expanded,
    expandedRef,
    handleVisible,
    pinnedPanel,
    setPinnedPanel,
    setPointerLeft,
    stageWidth,
    foregroundProcess,
    overlay,
    overlayRef,
    setOverlay,
    closeOverlay,
    openRack,
    closeRack,
    onStageExitComplete,
    canAutoClose,
    handleHandleMouseEnter,
    handleHandleMouseLeave,
  } = useRackWindow({
    settings,
    isDraggingCard,
    isAnimatingClear: clearFx.phase !== "idle",
    isCardHeld,
    onBeforeClose: () => {
      endCardDrag();
      flushPendingClear();
      setSearchQuery("");
      setSelectedCardId(null);
      clearHoverPreview();
      void flushSave();
    },
    onExpanded: (fgProc) => {
      if (!fgProc || !storeRef.current) return;
      const target = fgProc.toLowerCase();
      const matched = storeRef.current.racks.find((r) =>
        (r.boundApps ?? []).some((app) => app.toLowerCase() === target)
      );
      if (matched && matched.id !== activeRackIdRef.current) {
        setStore({ ...storeRef.current, activeRackId: matched.id });
      }
    },
  });

  stageWidthRef.current = stageWidth;

  const handleRailReset = useCallback(() => {
    endCardDrag();
    if (overlayRef.current.type === "context-menu") {
      setOverlay(NO_OVERLAY);
    }
  }, [endCardDrag, overlayRef, setOverlay]);

  const cardArcNodesRef = useRef<
    Map<
      string,
      {
        arcEl: HTMLDivElement;
        swayEl: HTMLDivElement;
        absIdx: number;
        swayWeight: number;
      }
    >
  >(new Map());

  const registerCardMotionNode = useCallback(
    (
      cardId: string,
      absIdx: number,
      arcEl: HTMLDivElement | null,
      swayEl: HTMLDivElement | null,
      swayWeight: number
    ) => {
      if (arcEl && swayEl) {
        cardArcNodesRef.current.set(cardId, { arcEl, swayEl, absIdx, swayWeight });
      } else {
        cardArcNodesRef.current.delete(cardId);
      }
    },
    []
  );

  const handleScrollFrame = useCallback((scrollLeft: number, viewportW: number) => {
    const nodes = cardArcNodesRef.current;
    if (nodes.size === 0) return;
    const { lefts, widths, totalWidth } = cardLayoutRef.current;
    const sw = stageWidthRef.current;
    const vw = viewportW || sw;
    const fitsStage = totalWidth + RAIL_PAD_X * 2 <= vw;
    const originX = fitsStage ? (vw - totalWidth) / 2 : RAIL_PAD_X - scrollLeft;
    const draggingId = draggingCardIdRef.current;

    nodes.forEach((entry, id) => {
      if (id === draggingId) return;
      const idx = entry.absIdx;
      if (idx < 0 || idx >= lefts.length) return;
      const centerX = originX + lefts[idx] + widths[idx] / 2;
      const { y, angle } = sampleRopeAtX(centerX, sw);
      entry.arcEl.style.transform = `translate3d(0px, ${(y - 6).toFixed(1)}px, 0)`;
      entry.swayEl.style.transform = `rotate(calc(var(--rail-sway, 0deg) * ${entry.swayWeight} + ${(angle * 0.25).toFixed(2)}deg))`;
    });
  }, []);

  const { railRef, railScrollLeft, scrollEdges, railWidth, isScrolling, handleRailScroll } = useRailScroll({
    expanded,
    stageWidth,
    visibleCardsCount: visibleCards.length,
    totalContentWidth: cardLayout.totalWidth,
    activeRackId,
    searchQuery,
    onReset: handleRailReset,
    onScrollFrame: handleScrollFrame,
  });
  railElBridgeRef.current = railRef.current;

  const actions = useCardActions({
    store,
    activeRackId,
    settings,
    persistStore,
    setImageCache,
    setPathExistsMap,
    setCopiedCardId,
    railRef,
    clearHoverPreview,
    canAutoClose,
    closeRack,
    closeOverlay,
    showToast,
  });

  commitMoveRef.current = actions.commitMoveRackCard;
  dropOnRackRef.current = (cardId, targetRackId) => {
    const card = visibleCardsRef.current.find((c) => c.id === cardId);
    if (card) actions.handleMoveCardToRack(card, targetRackId);
  };
  dragActivatedRef.current = closeOverlay;

  // Block default WebView2 context menu globally (keep native menu inside text inputs)
  useEffect(() => {
    const onGlobalContextMenu = (e: MouseEvent) => {
      if ((e.target as HTMLElement | null)?.closest("input, textarea")) return;
      e.preventDefault();
    };
    window.addEventListener("contextmenu", onGlobalContextMenu);
    return () => window.removeEventListener("contextmenu", onGlobalContextMenu);
  }, []);

  // Flush any pending debounced store save and deferred media deletion before window closes / page hides
  useEffect(() => {
    const onBeforeUnload = () => {
      flushPendingClear();
      flushPendingUndoMedia();
      void flushSave();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        void flushSave();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [flushPendingClear, flushPendingUndoMedia, flushSave]);

  const selectRack = useCallback(
    (rackId: string) => {
      const current = storeRef.current;
      // Always exit search & clear selection even when clicking the already-active rack
      setSearchQuery("");
      setSelectedCardId(null);
      if (!current || current.activeRackId === rackId) return;
      flushPendingClear();
      setStore({ ...current, activeRackId: rackId });
      void patchActiveRack(rackId);
    },
    [flushPendingClear, setStore]
  );

  const reloadStoreAndThumbs = useCallback(async () => {
    const loaded = await loadStore();
    let normalizedCards = loaded.cards;
    for (const rack of loaded.racks) {
      normalizedCards = normalizeRackCards(normalizedCards, rack.id);
    }
    setStore({ ...loaded, cards: normalizedCards });
    const activeImages = normalizedCards
      .filter((c) => c.rackId === loaded.activeRackId && c.kind === "image" && c.imageFile)
      .map((c) => c.imageFile as string);
    if (activeImages.length > 0) {
      const thumbUrls = await resolveImageThumbUrls(activeImages);
      setImageCache((prev) => ({ ...prev, ...thumbUrls }));
    }
  }, [setStore]);

  const handleBeforeClearRequest = useCallback(() => {
    endCardDrag();
    clearHoverPreview();
  }, [clearHoverPreview, endCardDrag]);

  const handleDeleteRackViaCut = useCallback(
    (rack: { id: string; name: string; color: string; boundApps?: string[] }) => {
      startRopeCutRef.current(rack, "delete");
    },
    []
  );

  const rackActions = useRackActions({
    store,
    storeRef,
    isClearingRack: clearFx.phase !== "idle",
    onBeforeClearRequest: handleBeforeClearRequest,
    onDeleteRack: handleDeleteRackViaCut,
    persistStore,
    setOverlay,
    closeOverlay,
    reloadStoreAndThumbs,
    showToast,
  });
  confirmClearRackRef.current = rackActions.handleConfirmClearRack;
  confirmRemoveRackRef.current = rackActions.handleConfirmRemoveRack;

  const startRopeCut = useCallback(
    (
      rack: { id: string; name: string; color: string; boundApps?: string[] },
      mode: RopeCutMode
    ) => {
      closeOverlay();
      if (clearFxRef.current.phase !== "idle") return;
      const currentStore = storeRef.current;
      if (!currentStore) return;
      if (mode === "delete" && currentStore.racks.length <= 1) return;

      const capturedIds = new Set(
        currentStore.cards.filter((c) => c.rackId === rack.id).map((c) => c.id)
      );
      if (mode === "clear" && capturedIds.size === 0) return;

      flushPendingUndoMedia();
      endCardDrag();
      clearHoverPreview();
      setSelectedCardId(null);

      const needsViewSwitch =
        currentStore.activeRackId !== rack.id || Boolean(searchQuery.trim());

      if (searchQuery.trim()) {
        setSearchQuery("");
      }
      if (currentStore.activeRackId !== rack.id) {
        setStore({ ...currentStore, activeRackId: rack.id });
        void patchActiveRack(rack.id);
      }

      cancelClearTimers();
      clearCommittedRef.current = false;
      clearDropVarsRef.current.clear();

      const reduced = prefersReducedMotion();
      const initialFx: ClearFxState = {
        rackId: rack.id,
        phase: reduced ? "drop" : "approach",
        mode,
        capturedIds,
        removedCount: capturedIds.size,
        reduced,
      };

      const launchTimeline = () => {
        const fx = initialFx;
        clearFxRef.current = fx;
        setClearFx(fx);

        const schedule = (ms: number, fn: () => void) => {
          const id = window.setTimeout(fn, ms);
          clearTimersRef.current.push(id);
        };

        if (reduced) {
          if (mode === "delete") {
            schedule(
              ROPE_CUT_TIMING.reducedDeleteTotalMs ?? ROPE_CUT_TIMING.reducedCommitMs,
              () => {
                if (!clearCommittedRef.current) {
                  clearCommittedRef.current = true;
                  commitDeleteWithUndo(rack);
                }
                clearDropVarsRef.current.clear();
                clearFxRef.current = IDLE_CLEAR_FX;
                setClearFx(IDLE_CLEAR_FX);
              }
            );
            return;
          }

          schedule(ROPE_CUT_TIMING.reducedCommitMs, () => {
            if (!clearCommittedRef.current) {
              clearCommittedRef.current = true;
              commitClearWithUndo(rack, capturedIds);
            }
            const next: ClearFxState = { ...fx, phase: "rehang" };
            clearFxRef.current = next;
            setClearFx(next);
          });
          schedule(ROPE_CUT_TIMING.reducedTotalMs, () => {
            clearDropVarsRef.current.clear();
            clearFxRef.current = IDLE_CLEAR_FX;
            setClearFx(IDLE_CLEAR_FX);
          });
          return;
        }

        schedule(ROPE_CUT_TIMING.approachMs, () => {
          playRopeCutSound(settingsRef.current.soundEnabled);
          const next: ClearFxState = { ...fx, phase: "snip" };
          clearFxRef.current = next;
          setClearFx(next);
        });

        schedule(ROPE_CUT_TIMING.snipEndMs, () => {
          const scrollLeft = railRef.current?.scrollLeft ?? 0;
          const viewportW = railRef.current?.clientWidth || stageWidthRef.current;
          const { lefts, widths, totalWidth } = cardLayoutRef.current;
          const cardsNow = visibleCardsRef.current;
          const sw = stageWidthRef.current;
          const fitsStage = totalWidth + RAIL_PAD_X * 2 <= viewportW;
          const originX = fitsStage ? (viewportW - totalWidth) / 2 : RAIL_PAD_X - scrollLeft;

          const nextVars = new Map<string, CSSProperties>();
          const total = cardsNow.length;
          for (let i = 0; i < total; i++) {
            const c = cardsNow[i];
            if (!capturedIds.has(c.id)) continue;
            const centerX = originX + lefts[i] + widths[i] / 2;
            nextVars.set(c.id, getCardDropCssVars(centerX, sw, i, total));
          }
          clearDropVarsRef.current = nextVars;

          const next: ClearFxState = { ...fx, phase: "drop" };
          clearFxRef.current = next;
          setClearFx(next);
        });

        if (mode === "delete") {
          schedule(
            ROPE_CUT_TIMING.deleteTotalMs ?? ROPE_CUT_TIMING.dropEndMs,
            () => {
              if (!clearCommittedRef.current) {
                clearCommittedRef.current = true;
                commitDeleteWithUndo(rack);
              }
              clearDropVarsRef.current.clear();
              clearFxRef.current = IDLE_CLEAR_FX;
              setClearFx(IDLE_CLEAR_FX);
            }
          );
          return;
        }

        schedule(ROPE_CUT_TIMING.dropEndMs, () => {
          if (!clearCommittedRef.current) {
            clearCommittedRef.current = true;
            commitClearWithUndo(rack, capturedIds);
          }
          clearDropVarsRef.current.clear();
          const next: ClearFxState = { ...fx, phase: "breath" };
          clearFxRef.current = next;
          setClearFx(next);
        });

        schedule(ROPE_CUT_TIMING.breathEndMs, () => {
          playRopeRehangSound(settingsRef.current.soundEnabled);
          const next: ClearFxState = { ...fx, phase: "rehang" };
          clearFxRef.current = next;
          setClearFx(next);
        });

        schedule(ROPE_CUT_TIMING.totalMs, () => {
          clearDropVarsRef.current.clear();
          clearFxRef.current = IDLE_CLEAR_FX;
          setClearFx(IDLE_CLEAR_FX);
        });
      };

      if (needsViewSwitch) {
        clearFxRef.current = initialFx;
        clearRafRef.current = window.requestAnimationFrame(() => {
          clearRafRef.current = null;
          launchTimeline();
        });
      } else {
        launchTimeline();
      }
    },
    [
      cancelClearTimers,
      clearHoverPreview,
      closeOverlay,
      commitClearWithUndo,
      commitDeleteWithUndo,
      endCardDrag,
      flushPendingUndoMedia,
      railRef,
      searchQuery,
      setStore,
    ]
  );
  startRopeCutRef.current = startRopeCut;

  const startClearRack = useCallback(
    (rack: { id: string; name: string; color: string; boundApps?: string[] }) => {
      startRopeCut(rack, "clear");
    },
    [startRopeCut]
  );

  const handleConfirmDeleteRackModal = useCallback(
    (
      rack: { id: string; name: string; color: string; boundApps?: string[] },
      mode: RemoveRackMode,
      targetRackId?: string
    ) => {
      if (mode === "delete") {
        startRopeCut(rack, "delete");
        return;
      }
      rackActions.handleConfirmRemoveRack(rack, mode, targetRackId);
    },
    [rackActions, startRopeCut]
  );

  // Single-IPC startup bootstrap: settings + store + shortcut status + clipboard meta + active rack thumbs
  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        const boot = await bootstrapApp();
        if (!mounted) return;
        setSettings(boot.settings);
        if (!boot.shortcutStatus.registered && boot.shortcutStatus.error) {
          showToast(boot.shortcutStatus.error);
        }
        let normalizedCards = boot.store.cards;
        for (const rack of boot.store.racks) {
          normalizedCards = normalizeRackCards(normalizedCards, rack.id);
        }
        setStore({ ...boot.store, cards: normalizedCards });
        setClipboardHistoryMeta(boot.clipboardMeta);
        if (Object.keys(boot.activeThumbPaths).length > 0) {
          setImageCache(boot.activeThumbPaths);
        }
      } catch (err) {
        if (mounted) showToast(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      mounted = false;
    };
  }, [setStore, showToast]);

  // On-demand thumbnail resolution for newly visible racks / search results
  const imageCacheRef = useRef(imageCache);
  imageCacheRef.current = imageCache;
  useEffect(() => {
    const missing: string[] = [];
    for (const card of visibleCards) {
      if (card.kind === "image" && card.imageFile && !imageCacheRef.current[card.imageFile]) {
        missing.push(card.imageFile);
      }
    }
    if (missing.length === 0) return;
    let cancelled = false;
    void resolveImageThumbUrls(missing).then((urls) => {
      if (!cancelled && Object.keys(urls).length > 0) {
        setImageCache((prev) => ({ ...prev, ...urls }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [visibleCards]);

  useAsyncListener(
    () => listenClipboardHistoryMeta((meta) => setClipboardHistoryMeta(meta)),
    []
  );

  // On-demand fetch of clipboard history items while the history popover is open or `@clip` search is active
  useEffect(() => {
    if (overlay.type !== "history" && !(expanded && isClipSearch)) return;
    let cancelled = false;
    void getClipboardHistory().then((items) => {
      if (!cancelled) setClipboardHistory(items);
    });
    return () => {
      cancelled = true;
    };
  }, [overlay.type, expanded, isClipSearch, clipboardHistoryMeta.revision]);

  useAsyncListener(
    () =>
      listenStoreExternalChanged(() => {
        void reloadStoreAndThumbs().then(() => showToast("检测到外部同步更新，已重新加载"));
      }),
    [reloadStoreAndThumbs, showToast]
  );

  // Periodically remove expired cards (startup + every 60s)
  useEffect(() => {
    if (!store) return;
    const sweepExpired = () => {
      const now = Date.now();
      const expired = store.cards.filter((c) => c.expiresAt && c.expiresAt <= now);
      if (expired.length === 0) return;
      for (const c of expired) {
        if (c.imageFile) void deleteImage(c.imageFile);
        if (c.kind === "file" && c.filePath && c.storageMode === "managed") {
          void deleteStoredFile(c.filePath);
        }
      }
      persistStore((prev) => ({
        ...prev,
        cards: prev.cards.filter((c) => !c.expiresAt || c.expiresAt > now),
      }));
    };
    sweepExpired();
    const timer = window.setInterval(sweepExpired, 60_000);
    return () => window.clearInterval(timer);
  }, [persistStore, store]);

  // Apply light / dark / system theme
  useEffect(() => {
    const apply = (isDark: boolean) => {
      document.documentElement.dataset.theme = isDark ? "dark" : "light";
    };
    if (settings.theme === "dark") {
      apply(true);
      return;
    }
    if (settings.theme === "light") {
      apply(false);
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    apply(mq.matches);
    const onChange = (e: MediaQueryListEvent) => apply(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [settings.theme]);

  // Path existence checking is performed below `virtualWindow` so only visible cards are checked.

  useEffect(() => {
    setSelectedCardId(null);
  }, [searchQuery]);

  // Keep keyboard-selected card smoothly scrolled into view (supports virtualized off-screen cards)
  useEffect(() => {
    if (!selectedCardId || !railRef.current) return;
    const idx = visibleCards.findIndex((c) => c.id === selectedCardId);
    if (idx === -1) return;
    const container = railRef.current;
    const cardLeft = RAIL_PAD_X + cardLayout.lefts[idx];
    const cardRight = cardLeft + cardLayout.widths[idx];
    const viewLeft = container.scrollLeft;
    const viewRight = viewLeft + container.clientWidth;
    if (cardLeft < viewLeft + 24) {
      container.scrollTo({ left: Math.max(0, cardLeft - 36), behavior: "smooth" });
    } else if (cardRight > viewRight - 24) {
      container.scrollTo({ left: cardRight - container.clientWidth + 36, behavior: "smooth" });
    }
  }, [selectedCardId, visibleCards, cardLayout, railRef]);

  // Keyboard shortcuts while rack is expanded
  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // Ignore IME composition events so typing CJK never triggers shortcuts
      if (e.isComposing || e.keyCode === 229) return;
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT";
      const ov = overlayRef.current.type;

      if (e.key === "Escape") {
        if (ov === "context-menu") {
          closeOverlay();
          return;
        }
        if (isDraggingCardRef.current) {
          endCardDrag();
          return;
        }
        if (ov !== "none") {
          closeOverlay();
          return;
        }
        if (searchQuery) {
          setSearchQuery("");
          searchInputRef.current?.blur();
          return;
        }
        void closeRack();
        return;
      }

      if (ov === "settings" || ov === "confirm-delete-rack" || ov === "confirm-clear-rack") return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v" && !isTyping && ov !== "editor") {
        if (e.repeat) return;
        e.preventDefault();
        void actions.handleHangFromClipboard();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && ov !== "editor") {
        e.preventDefault();
        void setWindowFocusable(true);
        searchInputRef.current?.focus();
        return;
      }

      if ((e.altKey || e.ctrlKey || e.metaKey) && ov === "none" && /^[1-9]$/.test(e.key)) {
        if (e.repeat) return;
        const quickCard = visibleCardsRef.current[Number(e.key) - 1];
        if (quickCard) {
          e.preventDefault();
          void actions.handleActivateCard(quickCard, e.shiftKey);
        }
        return;
      }

      if (!isTyping && ov !== "editor" && ov !== "context-menu" && store && /^[1-9]$/.test(e.key)) {
        const targetRack = store.racks[Number(e.key) - 1];
        if (targetRack) {
          selectRack(targetRack.id);
        }
        return;
      }

      if (!isTyping && ov === "none") {
        const list = visibleCardsRef.current;
        if (e.key === "Tab" && store && store.racks.length > 1) {
          e.preventDefault();
          const curIdx = store.racks.findIndex((r) => r.id === activeRackIdRef.current);
          const step = e.shiftKey ? -1 : 1;
          const nextIdx = (curIdx + step + store.racks.length) % store.racks.length;
          selectRack(store.racks[nextIdx].id);
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e" && selectedCardId) {
          const targetCard = list.find((c) => c.id === selectedCardId);
          if (targetCard) {
            e.preventDefault();
            setOverlay({ type: "editor", card: targetCard, rackId: null });
          }
          return;
        }
        if ((e.key === "Delete" || e.key === "Backspace") && selectedCardId) {
          const targetCard = list.find((c) => c.id === selectedCardId);
          if (targetCard) {
            e.preventDefault();
            actions.handleDeleteCard(targetCard);
            setSelectedCardId(null);
          }
          return;
        }
        if (e.key === "ArrowRight" && list.length > 0) {
          e.preventDefault();
          const curIdx = selectedCardId ? list.findIndex((c) => c.id === selectedCardId) : -1;
          setSelectedCardId(list[curIdx < 0 ? 0 : (curIdx + 1) % list.length].id);
          return;
        }
        if (e.key === "ArrowLeft" && list.length > 0) {
          e.preventDefault();
          const curIdx = selectedCardId ? list.findIndex((c) => c.id === selectedCardId) : -1;
          setSelectedCardId(list[curIdx <= 0 ? list.length - 1 : curIdx - 1].id);
          return;
        }
        if (e.key === "Enter" && selectedCardId) {
          if (e.repeat) return;
          const targetCard = list.find((c) => c.id === selectedCardId);
          if (targetCard) {
            e.preventDefault();
            void actions.handleActivateCard(targetCard);
          }
          return;
        }
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          void setWindowFocusable(true);
          setSearchQuery((prev) => prev + e.key);
          searchInputRef.current?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    actions,
    closeOverlay,
    closeRack,
    endCardDrag,
    expanded,
    overlayRef,
    searchQuery,
    selectRack,
    selectedCardId,
    setOverlay,
    store,
  ]);

  const importFilesToActiveRack = useCallback(
    async (rawPaths: string[]) => {
      const paths = [...new Set(rawPaths)];
      if (paths.length === 0) return;
      // Capture target rack at drop time before any async work
      const targetRackId = activeRackIdRef.current;
      try {
        const imported = await importDroppedPaths(paths);
        if (imported.length === 0) {
          showToast("未识别到可挂入的文件或文件夹");
          return;
        }
        const newThumbUrls: Record<string, string> = {};
        const newCards: CardItem[] = imported.map((item, idx) => {
          if (item.kind === "image" && item.imageFile && item.thumbPath) {
            newThumbUrls[item.imageFile] = toAssetUrl(item.thumbPath);
          }
          return {
            id: makeId("card"),
            rackId: targetRackId,
            kind: item.kind,
            title: item.name,
            content: "",
            imageFile: item.imageFile,
            filePath: item.filePath,
            fileExt: item.fileExt,
            storageMode: item.storageMode,
            clipStyle: randomClipStyle(),
            tilt: randomTilt(),
            pinned: false,
            createdAt: Date.now() + idx,
          };
        });
        if (Object.keys(newThumbUrls).length > 0) {
          setImageCache((prev) => ({ ...prev, ...newThumbUrls }));
        }
        insertCardsBatch(targetRackId, newCards);
        showToast(
          newCards.length === 1
            ? `已挂入「${newCards[0].title}」`
            : `已挂入 ${newCards.length} 个项目`
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : "拖入挂起失败");
      }
    },
    [insertCardsBatch, showToast]
  );

  // Tauri v2 native drag & drop listener
  useAsyncListener(
    () =>
      listenDragDrop(async (ev) => {
        if (isDraggingCardRef.current) return;
        if (ev.type === "enter" || ev.type === "over") {
          setExternalDragOver(true);
          setPointerLeft(false);
          if (!expandedRef.current) void openRack();
        } else if (ev.type === "leave") {
          setExternalDragOver(false);
          setPointerLeft(true);
        } else if (ev.type === "drop") {
          setExternalDragOver(false);
          await importFilesToActiveRack(ev.paths ?? []);
        }
      }),
    [expandedRef, importFilesToActiveRack, openRack, setPointerLeft]
  );

  // macOS menubar icon direct drop: files/folders
  useAsyncListener(
    () =>
      listenMenubarDndDropFiles(async (paths) => {
        await importFilesToActiveRack(paths);
        if (!expandedRef.current) {
          await openRack();
        }
      }),
    [expandedRef, importFilesToActiveRack, openRack]
  );

  // macOS menubar icon direct drop: text or URL
  useAsyncListener(
    () =>
      listenMenubarDndDropText(async (text) => {
        const isUrl = /^https?:\/\/\S+$/i.test(text);
        const card: CardItem = {
          id: makeId("card"),
          rackId: activeRackIdRef.current,
          kind: isUrl ? "link" : "text",
          title: isUrl ? text.replace(/^https?:\/\//i, "").slice(0, 32) : text.slice(0, 24),
          content: text,
          url: isUrl ? text : undefined,
          clipStyle: randomClipStyle(),
          tilt: randomTilt(),
          pinned: false,
          createdAt: Date.now(),
        };
        persistStore((prev) => ({
          ...prev,
          cards: insertCardIntoRack(prev.cards, card),
        }));
        showToast(isUrl ? "已从菜单栏挂入链接" : "已从菜单栏挂入文本");
        if (!expandedRef.current) {
          await openRack();
        }
      }),
    [expandedRef, openRack, persistStore, showToast]
  );

  const handleHoverPreviewStart = useCallback(
    (card: CardItem, rect: DOMRect) => {
      if (hoverPreviewTimerRef.current) {
        window.clearTimeout(hoverPreviewTimerRef.current);
        hoverPreviewTimerRef.current = null;
      }
      if (card.masked || isDraggingCardRef.current || overlayRef.current.type !== "none") {
        return;
      }
      const isImageCard = card.kind === "image" && Boolean(card.imageFile);
      const isLongText =
        card.kind === "text" &&
        (card.content.length > 60 || hasTemplateVariables(card.content));
      if (!isImageCard && !isLongText) return;

      const marginX = isImageCard ? 250 : 150;
      const anchorX = Math.max(marginX, Math.min(window.innerWidth - marginX, rect.left + rect.width / 2));
      const anchorY = rect.bottom + 8;

      hoverPreviewTimerRef.current = window.setTimeout(() => {
        hoverPreviewTimerRef.current = null;
        if (isDraggingCardRef.current || overlayRef.current.type !== "none") return;
        if (isImageCard && card.imageFile) {
          const file = card.imageFile;
          // Pre-decode RGBA in Rust LRU cache only after hover intent delay
          prefetchImageCopy(file);
          if (!originalImageCache[file]) {
            void resolveImageOriginalUrls([file]).then((urls) => {
              if (urls[file]) {
                setOriginalImageCache((prev) => ({ ...prev, ...urls }));
              }
            });
          }
        }
        setHoverPreview({ card, x: anchorX, y: anchorY });
      }, isImageCard ? 320 : 450);
    },
    [originalImageCache, overlayRef]
  );

  const handleCardContextMenu = useCallback(
    (card: CardItem, e: React.MouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      clearHoverPreview();
      endCardDrag();
      setOverlay({
        type: "context-menu",
        menu: { kind: "card", x: e.clientX, y: e.clientY, card },
      });
    },
    [clearHoverPreview, endCardDrag, setOverlay]
  );

  const handleCopyCard = useCallback(
    (c: CardItem, shiftKey?: boolean) => {
      void actions.handleActivateCard(c, shiftKey);
    },
    [actions]
  );

  const handleEditCard = useCallback(
    (c: CardItem) => {
      setOverlay({ type: "editor", card: c, rackId: null });
    },
    [setOverlay]
  );

  // O(log N) horizontal virtualization (for large racks > 24 cards) + O(1) rope LUT sampling
  const virtualWindow = useMemo(() => {
    const n = visibleCards.length;
    if (n === 0) {
      return {
        isVirtualized: false,
        startIdx: 0,
        endIdx: -1,
        leftSpacerW: 0,
        rightSpacerW: 0,
        metrics: [] as { arcY: number; arcAngle: number }[],
      };
    }
    const { lefts, widths, totalWidth } = cardLayout;
    const viewportW = railWidth || stageWidth;
    const fitsStage = totalWidth + RAIL_PAD_X * 2 <= viewportW;
    const isVirtualized = !fitsStage && n > 24;
    const effectiveScrollLeft = fitsStage ? 0 : (railRef.current?.scrollLeft ?? railScrollLeft);

    let startIdx = 0;
    let endIdx = n - 1;
    if (isVirtualized) {
      [startIdx, endIdx] = findVisibleCardRange(lefts, widths, effectiveScrollLeft, viewportW, 480);
      if (draggingCardId) {
        const di = visibleCards.findIndex((c) => c.id === draggingCardId);
        if (di !== -1) {
          if (di < startIdx) startIdx = di;
          if (di > endIdx) endIdx = di;
        }
      }
      if (settleState) {
        const si = visibleCards.findIndex((c) => c.id === settleState.id);
        if (si !== -1) {
          if (si < startIdx) startIdx = si;
          if (si > endIdx) endIdx = si;
        }
      }
    }

    const leftSpacerW = startIdx > 0 ? Math.max(0, lefts[startIdx] - CARD_GAP) : 0;
    const rightSpacerW =
      endIdx < n - 1 ? Math.max(0, totalWidth - (lefts[endIdx] + widths[endIdx]) - CARD_GAP) : 0;
    const originX = fitsStage ? (viewportW - totalWidth) / 2 : RAIL_PAD_X - effectiveScrollLeft;

    const metrics: { arcY: number; arcAngle: number }[] = new Array(endIdx - startIdx + 1);
    for (let i = startIdx; i <= endIdx; i++) {
      const card = visibleCards[i];
      const baseCenterX = originX + lefts[i] + widths[i] / 2;
      const liveShiftX =
        settleState?.id === card.id ? settleState.x : (previewShifts[card.id] ?? 0);
      const { y, angle } = sampleRopeAtX(baseCenterX + liveShiftX, stageWidth);
      metrics[i - startIdx] = {
        arcY: Number((y - 6).toFixed(1)),
        arcAngle: Number(angle.toFixed(2)),
      };
    }

    return { isVirtualized, startIdx, endIdx, leftSpacerW, rightSpacerW, metrics };
  }, [
    visibleCards,
    cardLayout,
    railScrollLeft,
    railRef,
    clearFx.phase,
    draggingCardId,
    previewShifts,
    settleState,
    railWidth,
    stageWidth,
  ]);

  // Keep DOM catenary arc offsets in sync with live scrollLeft across React re-renders
  // (useRailScroll only commits railScrollLeft state when visibleCardsCount > 24).
  useLayoutEffect(() => {
    if (!expanded || !railRef.current) return;
    handleScrollFrame(railRef.current.scrollLeft, railRef.current.clientWidth);
  }, [expanded, clearFx.phase, overlay.type, railRef, handleScrollFrame]);

  // Check file/folder path existence for visible virtual window (+ small overscan) only, with O(N) Set dedup and 15s TTL cache
  useEffect(() => {
    if (!expanded || visibleCards.length === 0 || virtualWindow.endIdx < virtualWindow.startIdx) return;
    const now = Date.now();
    const PATH_TTL_MS = 15_000;
    const overscan = 4;
    const lo = Math.max(0, virtualWindow.startIdx - overscan);
    const hi = Math.min(visibleCards.length - 1, virtualWindow.endIdx + overscan);
    const stalePathSet = new Set<string>();
    const cachedSnapshot: Record<string, boolean> = {};
    let hasCached = false;

    for (let i = lo; i <= hi; i++) {
      const c = visibleCards[i];
      if ((c.kind !== "file" && c.kind !== "folder") || !c.filePath) continue;
      const hit = pathCheckCacheRef.current.get(c.filePath);
      if (hit && now - hit.checkedAt < PATH_TTL_MS) {
        cachedSnapshot[c.filePath] = hit.exists;
        hasCached = true;
      } else {
        stalePathSet.add(c.filePath);
      }
    }
    if (hasCached) {
      setPathExistsMap((prev) => ({ ...prev, ...cachedSnapshot }));
    }
    if (stalePathSet.size === 0) return;
    const stalePaths = Array.from(stalePathSet);
    let cancelled = false;
    void checkPathsExist(stalePaths).then((res) => {
      if (cancelled) return;
      const ts = Date.now();
      for (const [p, exists] of Object.entries(res)) {
        pathCheckCacheRef.current.set(p, { exists, checkedAt: ts });
      }
      setPathExistsMap((prev) => ({ ...prev, ...res }));
    });
    return () => {
      cancelled = true;
    };
  }, [expanded, visibleCards, virtualWindow.startIdx, virtualWindow.endIdx]);

  const handleBackdropClick = (e: React.MouseEvent) => {
    if (
      e.target === e.currentTarget &&
      !pinnedPanel &&
      overlay.type === "none" &&
      !shouldSuppressClick()
    ) {
      void closeRack();
    }
  };

  const isClearingActiveRack = clearFx.phase !== "idle" && clearFx.rackId === activeRackId;
  const dragEnabled = !searchQuery.trim() && !isClearingActiveRack && (visibleCards.length > 1 || hasMultipleRacks);

  const handlePos = settings.handlePosition;
  const isHiddenHandle = handlePos === "hidden";
  const isSideLeft = handlePos === "side-left";
  const isSideRight = handlePos === "side-right";
  const isSideHandle = isSideLeft || isSideRight;

  const stageMotion = isSideLeft
    ? {
        initial: { opacity: 0, x: -18, scale: 0.988 },
        animate: { opacity: 1, x: 0, scale: 1, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] as const } },
        exit: { opacity: 0, x: -14, scale: 0.99, transition: { duration: 0.11, ease: [0.4, 0, 1, 1] as const } },
        origin: "0% 30%",
      }
    : isSideRight
      ? {
          initial: { opacity: 0, x: 18, scale: 0.988 },
          animate: { opacity: 1, x: 0, scale: 1, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] as const } },
          exit: { opacity: 0, x: 14, scale: 0.99, transition: { duration: 0.11, ease: [0.4, 0, 1, 1] as const } },
          origin: "100% 30%",
        }
      : {
          initial: { opacity: 0, y: -14, scale: 0.988 },
          animate: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.24, ease: [0.16, 1, 0.3, 1] as const } },
          exit: { opacity: 0, y: -12, scale: 0.99, transition: { duration: 0.11, ease: [0.4, 0, 1, 1] as const } },
          origin: "50% 0%",
        };

  return (
    <div className="relative w-full h-full flex flex-col items-center bg-transparent">
      {!expanded && handleVisible && !isHiddenHandle && (
        <motion.div
          key={`handle-${handlePos}`}
          initial={isSideLeft ? { opacity: 0, x: -6 } : isSideRight ? { opacity: 0, x: 6 } : { opacity: 0, y: -6 }}
          animate={{
            opacity: 1,
            x: 0,
            y: 0,
            transition: { duration: 0.16, ease: [0.16, 1, 0.3, 1] },
          }}
          style={{ willChange: "transform, opacity" }}
          onMouseEnter={handleHandleMouseEnter}
          onMouseLeave={handleHandleMouseLeave}
          onClick={() => void openRack()}
          onWheel={(e) => {
            if (isSideHandle ? Math.abs(e.deltaX) > 0 || Math.abs(e.deltaY) > 0 : e.deltaY > 0) {
              void openRack();
            }
          }}
          onDragEnter={(e) => {
            e.preventDefault();
            void openRack();
          }}
          onDragOver={(e) => e.preventDefault()}
          title={`ClipLine · 悬停、点击或按 ${formatShortcutForDisplay(settings.shortcut)} 呼出`}
          className={
            isSideLeft
              ? "group absolute left-0 top-1/2 -translate-y-1/2 z-40 cursor-pointer py-3 pr-2"
              : isSideRight
                ? "group absolute right-0 top-1/2 -translate-y-1/2 z-40 cursor-pointer py-3 pl-2"
                : "group absolute top-0 left-1/2 -translate-x-1/2 z-40 cursor-pointer px-4 pb-2"
          }
        >
          {isSideHandle ? (
            <div
              className={`w-[11px] h-[92px] border-y border-hairline bg-handle-bg flex items-center justify-center transition-all duration-200 ease-out group-hover:w-[15px] group-hover:h-[108px] group-hover:bg-paper ${
                isSideLeft ? "rounded-r-[9px] border-r" : "rounded-l-[9px] border-l"
              }`}
            >
              <span className="h-7 w-[2px] rounded-full bg-ink/30 group-hover:h-9 group-hover:bg-accent transition-all duration-200" />
            </div>
          ) : (
            <div className="h-[11px] w-[112px] rounded-b-[9px] border-x border-b border-hairline bg-handle-bg flex items-center justify-center transition-all duration-200 ease-out group-hover:h-[15px] group-hover:w-[132px] group-hover:bg-paper">
              <span className="w-7 h-[2px] rounded-full bg-ink/30 group-hover:w-9 group-hover:bg-accent transition-all duration-200" />
            </div>
          )}
        </motion.div>
      )}

      <AnimatePresence onExitComplete={onStageExitComplete}>
        {expanded && (
          <motion.section
            key="frameless-stage"
            initial={stageMotion.initial}
            animate={stageMotion.animate}
            exit={stageMotion.exit}
            style={{
              width: stageWidth,
              willChange: "transform, opacity",
              transformOrigin: stageMotion.origin,
            }}
            onMouseEnter={() => setPointerLeft(false)}
            onMouseLeave={() => {
              const ov = overlayRef.current.type;
              if (ov === "none" || ov === "history") setPointerLeft(true);
            }}
            onDragOver={
              isTauriEnv()
                ? undefined
                : (e) => {
                    e.preventDefault();
                    if (!isDraggingCardRef.current) setExternalDragOver(true);
                  }
            }
            onDragLeave={
              isTauriEnv()
                ? undefined
                : (e) => {
                    if (e.currentTarget === e.target) setExternalDragOver(false);
                  }
            }
            onDrop={
              isTauriEnv()
                ? undefined
                : (e) => {
                    e.preventDefault();
                    setExternalDragOver(false);
                    if (!isDraggingCardRef.current) void actions.handleBrowserDrop(e);
                  }
            }
            onContextMenu={(e) => {
              if ((e.target as HTMLElement | null)?.closest("input, textarea")) return;
              e.preventDefault();
              setOverlay({
                type: "context-menu",
                menu: { kind: "canvas", x: e.clientX, y: e.clientY },
              });
            }}
            onClick={handleBackdropClick}
            className="relative h-[380px] bg-transparent overflow-visible"
          >
            <RopeBackdrop
              stageWidth={stageWidth}
              highlighted={externalDragOver}
              cutPhase={isClearingActiveRack ? clearFx.phase : "idle"}
              mode={clearFx.mode}
            />

            <RopeCutOverlay
              stageWidth={stageWidth}
              phase={isClearingActiveRack && !clearFx.reduced ? clearFx.phase : "idle"}
              mode={clearFx.mode}
            />

            <RackToolbar
              racks={store?.racks ?? []}
              rackCounts={rackCounts}
              activeRackId={activeRackId}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              searchInputRef={searchInputRef}
              onSearchFocus={() => void setWindowFocusable(true)}
              onSearchBlur={() => {
                if (!expandedRef.current && overlayRef.current.type === "none") {
                  void setWindowFocusable(false);
                }
              }}
              onSearchSubmit={() => {
                if (isClipSearch) {
                  if (matchedClipHistory[0]) {
                    void actions.handleCopyHistoryItem(matchedClipHistory[0]);
                  }
                  return;
                }
                if (visibleCards[0]) {
                  void actions.handleActivateCard(visibleCards[0]);
                } else if (searchQuery.trim()) {
                  const initialContent = searchQuery.trim();
                  setSearchQuery("");
                  setOverlay({ type: "editor", card: null, rackId: null, initialContent });
                }
              }}
              overlay={overlay}
              onSelectRack={selectRack}
              onRackContextMenu={(rack, e) => {
                e.preventDefault();
                e.stopPropagation();
                setOverlay({
                  type: "context-menu",
                  menu: { kind: "rack", x: e.clientX, y: e.clientY, rack },
                });
              }}
              onStartAddRack={() => setOverlay({ type: "add-rack" })}
              onCommitAddRack={(name) => rackActions.handleAddRack(name)}
              onCommitRenameRack={(rackId, name) => rackActions.handleCommitRenameRack(rackId, name)}
              onCancelRackInput={closeOverlay}
              onRemoveRack={rackActions.handleRemoveRack}
              isDraggingCard={isDraggingCard}
              hasMultipleRacks={hasMultipleRacks}
              dropRackId={dropRackId}
              clipboardHistoryCount={clipboardHistoryMeta.count}
              clipboardHistoryRevision={clipboardHistoryMeta.revision}
              clipboardHistory={clipboardHistory}
              onToggleHistory={() =>
                setOverlay((prev) => (prev.type === "history" ? NO_OVERLAY : { type: "history" }))
              }
              onCloseHistory={() =>
                setOverlay((prev) => (prev.type === "history" ? NO_OVERLAY : prev))
              }
              onClearHistory={() => void clearClipboardHistory()}
              onCopyHistoryItem={(item) => void actions.handleCopyHistoryItem(item)}
              onPromoteHistoryItem={(item) => void actions.handlePromoteHistoryItem(item)}
              onDeleteHistoryItem={(id) => void deleteClipboardHistoryItem(id)}
              onHangFromClipboard={() => void actions.handleHangFromClipboard()}
              onNewCard={() => setOverlay({ type: "editor", card: null, rackId: null })}
              onOpenSettings={() => setOverlay({ type: "settings" })}
              pinnedPanel={pinnedPanel}
              onTogglePinPanel={() => setPinnedPanel((p) => !p)}
              onCloseRack={() => void closeRack()}
            />

            {/* Frameless cards hanging directly along the curved rope */}
            <div
              ref={railRef}
              onScroll={handleRailScroll}
              onClick={handleBackdropClick}
              className={`rail-scroll absolute inset-0 z-20 flex items-start overflow-x-auto overflow-y-visible ${
                scrollEdges.left && scrollEdges.right
                  ? "rail-fade-both"
                  : scrollEdges.left
                    ? "rail-fade-left"
                    : scrollEdges.right
                      ? "rail-fade-right"
                      : ""
              }`}
            >
              {isClipSearch ? (
                <div className="w-full pt-[72px] flex justify-center pointer-events-none px-6">
                  <div className="pointer-events-auto floating-toolbar w-full max-w-[680px] rounded-[13px] border border-hairline overflow-hidden">
                    <div className="px-3.5 py-2 border-b border-hairline flex items-center justify-between text-[11.5px] text-ink-secondary">
                      <span className="font-medium text-ink">
                        剪贴板历史搜索 · 匹配 {matchedClipHistory.length} 条
                      </span>
                      <button
                        type="button"
                        onClick={() => setSearchQuery("")}
                        className="text-ink-muted hover:text-ink hover:underline underline-offset-4"
                      >
                        退出 @clip
                      </button>
                    </div>
                    <div className="max-h-[210px] overflow-y-auto modal-scroll p-1.5 space-y-1">
                      {matchedClipHistory.length === 0 ? (
                        <div className="py-6 text-center text-[11.5px] text-ink-muted">
                          未找到匹配的剪贴板记录
                        </div>
                      ) : (
                        matchedClipHistory.map((item, idx) => (
                          <div
                            key={item.id}
                            onClick={() => void actions.handleCopyHistoryItem(item)}
                            className="group/cliprow flex items-center gap-2.5 px-2.5 py-1.5 rounded-[8px] hover:bg-hover-tint cursor-pointer transition-colors"
                          >
                            {item.kind === "image" ? (
                              <span className="w-7 h-7 rounded-[5px] bg-surface-subtle flex items-center justify-center text-ink-muted shrink-0">
                                <ImageIcon className="w-3.5 h-3.5" />
                              </span>
                            ) : (
                              <span className="w-7 h-7 rounded-[5px] bg-surface-subtle flex items-center justify-center text-[10px] font-mono text-ink-muted shrink-0">
                                Aa
                              </span>
                            )}
                            <span className="flex-1 text-[12px] text-ink truncate">
                              {item.preview || (item.kind === "image" ? "剪贴板图片" : "")}
                            </span>
                            {idx === 0 && (
                              <span className="text-[10px] font-mono text-ink-muted px-1.5 py-0.5 rounded-[4px] border border-hairline shrink-0">
                                Enter
                              </span>
                            )}
                            <button
                              type="button"
                              title="复制并直接粘贴"
                              onClick={(e) => {
                                e.stopPropagation();
                                void actions.handleCopyHistoryItem(item);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-[6px] text-[11px] text-ink-secondary hover:text-accent hover:bg-paper shrink-0 transition-colors"
                            >
                              <ClipboardPaste className="w-3 h-3" />
                              <span>复制</span>
                            </button>
                            <button
                              type="button"
                              title="固定为卡片"
                              onClick={(e) => {
                                e.stopPropagation();
                                void actions.handlePromoteHistoryItem(item);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-[6px] text-[11px] text-ink-secondary hover:text-accent hover:bg-paper shrink-0 transition-colors"
                            >
                              <Paperclip className="w-3 h-3" />
                              <span>挂起</span>
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              ) : visibleCards.length > 0 ? (
                <motion.div
                  key={searchQuery.trim() ? "__search__" : activeRackId}
                  initial={{ opacity: 0, y: -3 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ type: "spring", stiffness: 460, damping: 36, mass: 0.8 }}
                  className="min-w-full w-max flex shrink-0"
                >
                  <div className="relative flex items-start gap-[20px] mx-auto shrink-0 px-[52px]">
                    {virtualWindow.leftSpacerW > 0 && (
                      <div
                        aria-hidden="true"
                        className="shrink-0 pointer-events-none"
                        style={{ width: virtualWindow.leftSpacerW, height: 1 }}
                      />
                    )}
                    {(() => {
                      const isSearching = Boolean(searchQuery.trim());
                      const renderedCards =
                        virtualWindow.endIdx >= virtualWindow.startIdx
                          ? visibleCards
                              .slice(virtualWindow.startIdx, virtualWindow.endIdx + 1)
                              .map((card, offset) => {
                                const absIdx = virtualWindow.startIdx + offset;
                                const metric = virtualWindow.metrics[offset] ?? {
                                  arcY: 66,
                                  arcAngle: 0,
                                };
                                const isCardDragging = draggingCardId === card.id;
                                const isCardSettling = settleState?.id === card.id;
                                const shiftX = isCardSettling
                                  ? settleState!.x
                                  : (previewShifts[card.id] ?? 0);
                                const isPathMissing =
                                  (card.kind === "file" || card.kind === "folder") &&
                                  Boolean(card.filePath) &&
                                  pathExistsMap[card.filePath!] === false;
                                const isCapturedForClear =
                                  isClearingActiveRack && clearFx.capturedIds.has(card.id);
                                const isDropping = isCapturedForClear && clearFx.phase === "drop";
                                const isGone =
                                  isCapturedForClear &&
                                  (clearFx.phase === "breath" || clearFx.phase === "rehang");
                                const dropVars =
                                  isDropping && !clearFx.reduced
                                    ? (clearDropVarsRef.current.get(card.id) ??
                                      (() => {
                                        const scrollLeft = railRef.current?.scrollLeft ?? 0;
                                        const viewportW = railRef.current?.clientWidth || stageWidth;
                                        const fitsStage =
                                          cardLayout.totalWidth + RAIL_PAD_X * 2 <= viewportW;
                                        const originX = fitsStage
                                          ? (viewportW - cardLayout.totalWidth) / 2
                                          : RAIL_PAD_X - scrollLeft;
                                        const centerX =
                                          originX +
                                          cardLayout.lefts[absIdx] +
                                          cardLayout.widths[absIdx] / 2;
                                        return getCardDropCssVars(
                                          centerX,
                                          stageWidth,
                                          absIdx,
                                          visibleCards.length
                                        );
                                      })())
                                    : undefined;
                                return (
                                  <div
                                    key={card.id}
                                    style={dropVars}
                                    className={`shrink-0 ${
                                      isCapturedForClear ? "pointer-events-none" : ""
                                    } ${
                                      isDropping
                                        ? clearFx.reduced
                                          ? "rope-clear-reduced"
                                          : "rope-clear-drop"
                                        : isGone
                                          ? "opacity-0"
                                          : ""
                                    }`}
                                  >
                                    <HangingCard
                                      card={card}
                                      imageUrl={card.imageFile ? imageCache[card.imageFile] : undefined}
                                      isCopied={copiedCardId === card.id}
                                      isSelected={selectedCardId === card.id}
                                      isPathMissing={isPathMissing}
                                      isDragging={isCardDragging}
                                      shiftX={shiftX}
                                      snapX={isCardSettling}
                                      disableLayout={
                                        isDraggingCard ||
                                        suppressLayout ||
                                        virtualWindow.isVirtualized ||
                                        isClearingActiveRack
                                      }
                                      isScrolling={isScrolling}
                                      arcY={metric.arcY}
                                      arcAngle={metric.arcAngle}
                                      absIdx={absIdx}
                                      onRegisterMotionNode={registerCardMotionNode}
                                      quickIndex={isSearching && absIdx < 9 ? absIdx + 1 : undefined}
                                      dragEnabled={dragEnabled}
                                      onCopy={handleCopyCard}
                                      onEdit={handleEditCard}
                                      onDelete={actions.handleDeleteCard}
                                      onTogglePin={actions.handleTogglePinCard}
                                      onCardPointerDown={handleCardPointerDown}
                                      onCardContextMenu={handleCardContextMenu}
                                      onHoverPreviewStart={handleHoverPreviewStart}
                                      onHoverPreviewEnd={clearHoverPreview}
                                      shouldSuppressClick={shouldSuppressClick}
                                    />
                                  </div>
                                );
                              })
                          : null;
                      return virtualWindow.isVirtualized || isClearingActiveRack ? (
                        renderedCards
                      ) : (
                        <AnimatePresence initial={false}>{renderedCards}</AnimatePresence>
                      );
                    })()}
                    {virtualWindow.rightSpacerW > 0 && (
                      <div
                        aria-hidden="true"
                        className="shrink-0 pointer-events-none"
                        style={{ width: virtualWindow.rightSpacerW, height: 1 }}
                      />
                    )}
                  </div>
                </motion.div>
              ) : isClearingActiveRack ? null : (
                <div className="w-full pt-[92px] flex justify-center pointer-events-none">
                  <div className="pointer-events-auto floating-toolbar rounded-[12px] px-5 py-3 flex items-center gap-3 text-[12px] text-ink-secondary">
                    <span className="font-medium text-ink">
                      {searchQuery ? "未找到匹配内容" : "空绳"}
                    </span>
                    <span className="text-ink-muted/40">·</span>
                    {searchQuery ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const initialContent = searchQuery.trim();
                            setSearchQuery("");
                            setOverlay({ type: "editor", card: null, rackId: null, initialContent });
                          }}
                          className="text-accent font-medium hover:underline underline-offset-4"
                        >
                          按 Enter 新建卡片
                        </button>
                        <span className="text-ink-muted/40">·</span>
                        <button
                          type="button"
                          onClick={() => setSearchQuery("")}
                          className="text-ink-muted hover:text-ink hover:underline underline-offset-4"
                        >
                          清空搜索
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="text-ink-muted">拖入图文/文档，或按 {PASTE_SHORTCUT_LABEL}</span>
                        <button
                          type="button"
                          onClick={() => setOverlay({ type: "editor", card: null, rackId: null })}
                          className="text-accent font-medium hover:underline underline-offset-4"
                        >
                          新建卡片
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>

            <AnimatePresence>
              {externalDragOver && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  className="pointer-events-none absolute top-[84px] left-1/2 -translate-x-1/2 z-40 rounded-full bg-accent text-ink-inverse px-4 py-1.5 text-[12px] font-medium"
                >
                  松开即可挂上挂绳
                </motion.div>
              )}
            </AnimatePresence>

            <AnimatePresence>
              {saveError && (
                <motion.div
                  initial={{ opacity: 0, y: 8, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.97 }}
                  transition={{ duration: 0.14, ease: "easeOut" }}
                  role="alert"
                  className="pointer-events-auto fixed top-[276px] left-1/2 -translate-x-1/2 z-[80] inline-flex items-center gap-2 rounded-full border border-danger/35 bg-paper text-ink px-3.5 py-1.5 text-[11.5px]"
                >
                  <span className="text-danger font-medium truncate max-w-[280px]">
                    保存失败：{saveError}
                  </span>
                  <button
                    type="button"
                    onClick={() => void retrySave()}
                    className="px-2 py-0.5 rounded-full bg-danger text-ink-inverse text-[10.5px] font-medium hover:opacity-90 transition-opacity shrink-0"
                  >
                    重试
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            <AnimatePresence>
              {toast && (
                <motion.div
                  key={toast.id}
                  initial={{ opacity: 0, y: 8, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.97 }}
                  transition={{ duration: 0.14, ease: "easeOut" }}
                  className={`${
                    toast.onUndo ? "pointer-events-auto" : "pointer-events-none"
                  } fixed top-[316px] left-1/2 -translate-x-1/2 z-[90] overflow-hidden inline-flex items-center gap-1.5 rounded-full border border-hairline bg-ink text-ink-inverse px-3.5 py-1.5 text-[12px] font-medium tracking-[0.01em]`}
                >
                  {(toast.message.startsWith("已复制") ||
                    toast.message.startsWith("已打开") ||
                    toast.message.startsWith("已挂入")) && (
                    <span className="w-4 h-4 rounded-full bg-accent text-ink-inverse flex items-center justify-center shrink-0">
                      <Check className="w-2.5 h-2.5 stroke-[2.8]" />
                    </span>
                  )}
                  <span>{toast.message}</span>
                  {toast.onUndo && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const fn = toast.onUndo;
                          if (toastTimerRef.current) {
                            window.clearTimeout(toastTimerRef.current);
                            toastTimerRef.current = null;
                          }
                          setToast(null);
                          fn?.();
                        }}
                        className="ml-1 px-2 py-0.5 rounded-full bg-accent text-ink-inverse text-[11px] font-medium hover:opacity-90 transition-opacity shrink-0 cursor-pointer"
                      >
                        {toast.undoLabel ?? "撤销"}
                      </button>
                      <motion.div
                        key={`progress-${toast.id}`}
                        aria-hidden="true"
                        initial={{ scaleX: 1 }}
                        animate={{ scaleX: 0 }}
                        transition={{ duration: toast.durationMs / 1000, ease: "linear" }}
                        style={{ transformOrigin: "left center" }}
                        className="absolute bottom-0 left-0 right-0 h-[2px] bg-accent"
                      />
                    </>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            <AnimatePresence>
              {hoverPreview && !hoverPreview.card.masked && (
                <motion.div
                  key={hoverPreview.card.id}
                  initial={{ opacity: 0, y: -4, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.97 }}
                  transition={{ duration: 0.14 }}
                  style={{
                    left: hoverPreview.x,
                    top: hoverPreview.y,
                    transform: "translateX(-50%)",
                    backgroundColor: "var(--color-paper)",
                    color: "var(--color-ink)",
                  }}
                  className={`pointer-events-none fixed z-[60] rounded-[10px] border border-[var(--color-hairline)] ${
                    hoverPreview.card.kind === "image"
                      ? "p-1.5 max-w-[480px]"
                      : "p-2.5 max-w-[300px]"
                  }`}
                >
                  {hoverPreview.card.kind === "image" && hoverPreview.card.imageFile ? (
                    <img
                      src={
                        originalImageCache[hoverPreview.card.imageFile] ??
                        imageCache[hoverPreview.card.imageFile]
                      }
                      alt={hoverPreview.card.title}
                      style={{
                        maxHeight: Math.max(120, Math.min(300, window.innerHeight - hoverPreview.y - 24)),
                      }}
                      className="block max-w-[468px] w-auto h-auto rounded-[7px] object-contain"
                    />
                  ) : (
                    <p className="text-[11.5px] leading-[1.55] whitespace-pre-wrap break-words max-h-[110px] overflow-hidden text-[var(--color-ink-secondary)]">
                      {hoverPreview.card.content}
                    </p>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </motion.section>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {overlay.type === "context-menu" && store && (
          <ContextMenu
            menu={overlay.menu}
            racks={store.racks}
            rackCounts={rackCounts}
            isClearingRack={clearFx.phase !== "idle"}
            pinnedPanel={pinnedPanel}
            foregroundProcess={foregroundProcess}
            onClose={closeOverlay}
            onPointerEnter={() => setPointerLeft(false)}
            onPointerLeave={() => setPointerLeft(true)}
            cardActions={{
              onCopy: (c) => void actions.handleActivateCard(c),
              onCopyTarget: (c) => void actions.handleCopyCardTarget(c),
              onCopyFile: (c) => void actions.handleCopyFileCard(c),
              onOpen: (c) => void actions.handleOpenCard(c),
              onRevealInExplorer: (c) => void actions.handleRevealInExplorer(c),
              onConvertToManaged: (c) => void actions.handleConvertToManaged(c),
              onRelocatePath: (c) => void actions.handleRelocateCardPath(c),
              onEdit: (c) => setOverlay({ type: "editor", card: c, rackId: null }),
              onTogglePin: actions.handleTogglePinCard,
              onToggleMask: actions.handleToggleMaskCard,
              onSetExpiry: actions.handleSetCardExpiry,
              onToggleClipStyle: actions.handleToggleClipStyle,
              onMoveToRack: actions.handleMoveCardToRack,
              onDelete: actions.handleDeleteCard,
            }}
            rackActions={{
              onRename: (rack) => setOverlay({ type: "rename-rack", rack }),
              onNewCard: (rackId) => setOverlay({ type: "editor", card: null, rackId }),
              onToggleBindApp: rackActions.handleToggleBindApp,
              onExportRack: (rack) => void rackActions.handleExportRack(rack),
              onClearRack: rackActions.handleRequestClearRack,
              onRemove: rackActions.handleRemoveRack,
            }}
            canvasActions={{
              onHangFromClipboard: () => void actions.handleHangFromClipboard(),
              onNewCard: () => setOverlay({ type: "editor", card: null, rackId: null }),
              onImportRack: () => void rackActions.handleImportRack(),
              onTogglePinPanel: () => setPinnedPanel((p) => !p),
              onCloseRack: () => void closeRack(),
            }}
          />
        )}
      </AnimatePresence>

      <Suspense fallback={null}>
        <AnimatePresence>
          {overlay.type === "editor" && store && (
            <CardEditorModal
              racks={store.racks}
              defaultRackId={overlay.rackId ?? activeRackId}
              editingCard={overlay.card}
              initialContent={overlay.initialContent}
              initialImageUrl={
                overlay.card?.imageFile
                  ? (originalImageCache[overlay.card.imageFile] ??
                    imageCache[overlay.card.imageFile])
                  : undefined
              }
              onClose={closeOverlay}
              onSave={actions.handleSaveCard}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {overlay.type === "settings" && (
            <SettingsModal
              settings={settings}
              onClose={closeOverlay}
              onSaveSettings={async (next) => {
                const saved = await saveSettings(next);
                setSettings(saved);
                return saved;
              }}
              onSettingsUpdated={(next) => setSettings(next)}
              onDataChanged={async (imported?: ImportBackupResult) => {
                if (imported) setSettings(imported.settings);
                await reloadStoreAndThumbs();
              }}
              onToast={showToast}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {overlay.type === "confirm-delete-rack" && store && (
            <DeleteRackModal
              rack={overlay.rack}
              cardCount={store.cards.filter((c) => c.rackId === overlay.rack.id).length}
              otherRacks={store.racks.filter((r) => r.id !== overlay.rack.id)}
              onClose={closeOverlay}
              onConfirm={handleConfirmDeleteRackModal}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {overlay.type === "confirm-clear-rack" && store && (
            <ClearRackModal
              rack={overlay.rack}
              cards={store.cards.filter((c) => c.rackId === overlay.rack.id)}
              onClose={closeOverlay}
              onConfirm={startClearRack}
            />
          )}
        </AnimatePresence>
      </Suspense>
    </div>
  );
}
