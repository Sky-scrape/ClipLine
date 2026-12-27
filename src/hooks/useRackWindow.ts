import { useCallback, useEffect, useRef, useState } from "react";
import type { AppSettings, CardItem, Rack } from "../types";
import type { ContextMenuState } from "../components/ContextMenu";
import {
  isFullscreenAppActive,
  isNativeDialogOpen,
  isTauriEnv,
  listenOpenSettings,
  listenRackWidthChanged,
  listenToggleRack,
  setRackExpanded,
  setWindowFocusable,
} from "../lib/bridge";
import { DEFAULT_STAGE_W } from "../lib/layout";
import { useAsyncListener } from "./useAsyncListener";

export type ActiveOverlay =
  | { type: "none" }
  | { type: "editor"; card: CardItem | null; rackId: string | null; initialContent?: string }
  | { type: "settings" }
  | { type: "history" }
  | { type: "context-menu"; menu: ContextMenuState }
  | { type: "add-rack" }
  | { type: "rename-rack"; rack: Rack }
  | { type: "confirm-delete-rack"; rack: Rack }
  | { type: "confirm-clear-rack"; rack: Rack };

export const NO_OVERLAY: ActiveOverlay = { type: "none" };

interface UseRackWindowOptions {
  settings: AppSettings;
  isDraggingCard: boolean;
  isAnimatingClear?: boolean;
  isCardHeld: () => boolean;
  onBeforeClose?: () => void;
  onExpanded?: (foregroundProcess: string | null) => void;
}

function overlayNeedsFocus(overlay: ActiveOverlay): boolean {
  return (
    overlay.type === "editor" ||
    overlay.type === "settings" ||
    overlay.type === "add-rack" ||
    overlay.type === "rename-rack" ||
    overlay.type === "confirm-delete-rack" ||
    overlay.type === "confirm-clear-rack"
  );
}

export function useRackWindow({
  settings,
  isDraggingCard,
  isAnimatingClear = false,
  isCardHeld,
  onBeforeClose,
  onExpanded,
}: UseRackWindowOptions) {
  const [expanded, setExpanded] = useState(false);
  const [handleVisible, setHandleVisible] = useState(true);
  const [pinnedPanel, setPinnedPanel] = useState(false);
  const [pointerLeft, setPointerLeft] = useState(false);
  const [stageWidth, setStageWidth] = useState(DEFAULT_STAGE_W);
  const [foregroundProcess, setForegroundProcess] = useState<string | null>(null);
  const [overlay, setOverlay] = useState<ActiveOverlay>(NO_OVERLAY);

  const expandedRef = useRef(expanded);
  const handleVisibleRef = useRef(handleVisible);
  const pinnedPanelRef = useRef(pinnedPanel);
  const overlayRef = useRef(overlay);
  const isCardHeldRef = useRef(isCardHeld);
  const isAnimatingClearRef = useRef(isAnimatingClear);
  const onBeforeCloseRef = useRef(onBeforeClose);
  const onExpandedRef = useRef(onExpanded);

  expandedRef.current = expanded;
  handleVisibleRef.current = handleVisible;
  pinnedPanelRef.current = pinnedPanel;
  overlayRef.current = overlay;
  isCardHeldRef.current = isCardHeld;
  isAnimatingClearRef.current = isAnimatingClear;
  onBeforeCloseRef.current = onBeforeClose;
  onExpandedRef.current = onExpanded;

  const hoverOpenTimerRef = useRef<number | null>(null);
  const collapseGuardTimerRef = useRef<number | null>(null);
  const windowBoundsCollapsedRef = useRef(false);
  const transitionTokenRef = useRef(0);

  const clearTimers = useCallback(() => {
    if (hoverOpenTimerRef.current) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (collapseGuardTimerRef.current) {
      window.clearTimeout(collapseGuardTimerRef.current);
      collapseGuardTimerRef.current = null;
    }
  }, []);

  const closeOverlay = useCallback(() => {
    setPointerLeft(false);
    setOverlay(NO_OVERLAY);
  }, []);

  const openRack = useCallback(async () => {
    clearTimers();
    if (expandedRef.current) return;
    const token = ++transitionTokenRef.current;
    const isHiddenHandle = settings.handlePosition === "hidden";

    // Zero-resize fast path: when handle is hidden, there is no handle frame to clear
    if (!isHiddenHandle && handleVisibleRef.current) {
      setHandleVisible(false);
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      if (token !== transitionTokenRef.current) return;
    }

    const expandRes = await setRackExpanded(true);
    if (token !== transitionTokenRef.current) return;
    setStageWidth(expandRes.width);
    const fgProc = expandRes.foregroundProcess ?? null;
    setForegroundProcess(fgProc);
    onExpandedRef.current?.(fgProc);

    // Wait only if WebView2 viewport actually needs to grow (skipped completely in zero-resize mode)
    const targetW = Math.floor(expandRes.width) - 4;
    if (window.innerWidth < targetW) {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          window.removeEventListener("resize", onResize);
          window.clearTimeout(fallbackTimer);
          window.requestAnimationFrame(() => resolve());
        };
        const onResize = () => {
          if (window.innerWidth >= targetW) finish();
        };
        const fallbackTimer = window.setTimeout(finish, 50);
        window.addEventListener("resize", onResize);
        if (window.innerWidth >= targetW) finish();
      });
    }
    if (token !== transitionTokenRef.current) return;
    setPointerLeft(false);
    setExpanded(true);
  }, [clearTimers, settings.handlePosition]);

  const closeRack = useCallback(async () => {
    clearTimers();
    onBeforeCloseRef.current?.();
    if (!expandedRef.current) return;
    ++transitionTokenRef.current;
    setExpanded(false);
    setOverlay(NO_OVERLAY);
    // The window shrinks once the exit animation reports back; make sure it shrinks even if that
    // callback never runs, otherwise the transparent window keeps covering whatever is beneath.
    const token = transitionTokenRef.current;
    windowBoundsCollapsedRef.current = false;
    if (collapseGuardTimerRef.current) window.clearTimeout(collapseGuardTimerRef.current);
    collapseGuardTimerRef.current = window.setTimeout(() => {
      collapseGuardTimerRef.current = null;
      if (
        !windowBoundsCollapsedRef.current &&
        token === transitionTokenRef.current &&
        !expandedRef.current
      ) {
        void setRackExpanded(false);
      }
    }, 500);
    await setWindowFocusable(false);
  }, [clearTimers]);

  const toggleRack = useCallback(() => {
    if (expandedRef.current) {
      void closeRack();
    } else {
      void openRack();
    }
  }, [closeRack, openRack]);

  const onStageExitComplete = useCallback(() => {
    if (!expandedRef.current) {
      const token = transitionTokenRef.current;
      void setRackExpanded(false).then(() => {
        windowBoundsCollapsedRef.current = true;
        if (token === transitionTokenRef.current && !expandedRef.current) {
          window.requestAnimationFrame(() => {
            if (token === transitionTokenRef.current && !expandedRef.current) {
              setHandleVisible(true);
            }
          });
        }
      });
    }
  }, []);

  const canAutoClose = useCallback((shiftKey = false) => {
    return (
      !pinnedPanelRef.current &&
      !isAnimatingClearRef.current &&
      overlayRef.current.type !== "editor" &&
      overlayRef.current.type !== "settings" &&
      overlayRef.current.type !== "confirm-delete-rack" &&
      overlayRef.current.type !== "confirm-clear-rack" &&
      !shiftKey
    );
  }, []);

  // A freshly loaded page always starts collapsed: bring the OS window in step, or after a reload
  // (dev HMR) it keeps its expanded size and covers whatever is beneath it.
  useEffect(() => {
    if (!isTauriEnv() || expandedRef.current) return;
    void setRackExpanded(false);
  }, []);

  // Switching to another app (click, Alt+Tab, taskbar) folds the rack as well.
  useEffect(() => {
    // WebView2's own popups (an input's context menu, a <select> dropdown) take the focus away
    // too; they give it back when they close, which clears the flag.
    let nativeUiOpen = false;
    const onBlur = () => {
      if (!expandedRef.current || pinnedPanelRef.current) return;
      if (isCardHeldRef.current()) return;
      if (
        overlayRef.current.type === "editor" ||
        overlayRef.current.type === "confirm-delete-rack" ||
        overlayRef.current.type === "confirm-clear-rack" ||
        nativeUiOpen ||
        isNativeDialogOpen()
      ) {
        return;
      }
      void closeRack();
    };
    const onFocus = () => {
      nativeUiOpen = false;
    };
    const onContextMenu = (e: MouseEvent) => {
      if ((e.target as HTMLElement | null)?.closest("input, textarea")) nativeUiOpen = true;
    };
    const onPointerDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement | null)?.closest("select")) nativeUiOpen = true;
    };
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    window.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [closeRack]);

  // Auto-collapse once the pointer leaves the rack and no modal, menu, drag, or clear animation is active.
  useEffect(() => {
    if (
      !expanded ||
      !pointerLeft ||
      pinnedPanel ||
      (overlay.type !== "none" && overlay.type !== "history") ||
      isDraggingCard ||
      isAnimatingClear
    ) {
      return;
    }
    const delay = settings.collapseDelayMs ?? 160;
    const timer = window.setTimeout(() => {
      void closeRack();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [
    expanded,
    pointerLeft,
    pinnedPanel,
    overlay.type,
    isDraggingCard,
    isAnimatingClear,
    closeRack,
    settings.collapseDelayMs,
  ]);

  // Manage focusable window flag when modal or inline rack-name input is active.
  useEffect(() => {
    if (overlayNeedsFocus(overlay)) {
      void setWindowFocusable(true);
    } else if (!expanded) {
      void setWindowFocusable(false);
    }
  }, [overlay, expanded]);

  // Tray "Settings" click
  useAsyncListener(
    () =>
      listenOpenSettings(() => {
        void (async () => {
          if (!expandedRef.current) {
            await openRack();
          }
          await setWindowFocusable(true);
          setOverlay({ type: "settings" });
        })();
      }),
    [openRack]
  );

  // Dynamic rack width updates (multi-monitor / DPI)
  useAsyncListener(
    () =>
      listenRackWidthChanged((width) => {
        setStageWidth(width);
      }),
    []
  );

  // Global shortcut / tray toggle
  useAsyncListener(
    () =>
      listenToggleRack(() => {
        toggleRack();
      }),
    [toggleRack]
  );

  const handleHandleMouseEnter = useCallback(() => {
    if (!settings.hoverToOpen) return;
    clearTimers();
    hoverOpenTimerRef.current = window.setTimeout(async () => {
      const fullscreen = await isFullscreenAppActive();
      if (!fullscreen) {
        void openRack();
      }
    }, settings.hoverDelayMs);
  }, [clearTimers, openRack, settings.hoverDelayMs, settings.hoverToOpen]);

  const handleHandleMouseLeave = useCallback(() => {
    if (hoverOpenTimerRef.current) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
  }, []);

  return {
    expanded,
    expandedRef,
    handleVisible,
    pinnedPanel,
    pinnedPanelRef,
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
  };
}
