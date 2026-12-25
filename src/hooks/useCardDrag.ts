import { useCallback, useEffect, useRef, useState } from "react";
import type { CardItem } from "../types";
import { LIFTED_CARD_TOP_Y, RAIL_PAD_X, sampleRopeAtX } from "../lib/layout";

interface DropRect {
  id: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface DragSession {
  cardId: string;
  rackId: string;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  fromIdx: number;
  targetIdx: number;
  minIdx: number;
  maxIdx: number;
  origLefts: number[];
  origCenters: number[];
  widths: number[];
  totalWidth: number;
  minDelta: number;
  maxDelta: number;
  lastClientX: number;
  lastMoveTime: number;
  smoothVelocity: number;
  smoothScale: number;
  smoothOpacity: number;
  clampedOffsetX: number;
  // Where the rack tabs were when the drag started; dropping on one moves the card there.
  dropRects: DropRect[];
  dropRackId: string | null;
  active: boolean;
  cardEl: HTMLElement | null;
}

interface UseCardDragOptions {
  searchQuery: string;
  visibleCardsRef: React.MutableRefObject<CardItem[]>;
  activeRackIdRef: React.MutableRefObject<string>;
  railRef?: React.RefObject<HTMLDivElement | null>;
  stageWidthRef?: React.MutableRefObject<number>;
  cardWidth: (card: CardItem) => number;
  cardGap: number;
  dragThresholdPx: number;
  // Let a card start dragging even when it is alone on its rope, so it can be moved to another one.
  canDragSingleCard?: boolean;
  onCommitMove: (rackId: string, fromIdx: number, toIdx: number) => void;
  onDropOnRack?: (cardId: string, targetRackId: string) => void;
  onDragActivated?: () => void;
}

// How far the pointer must travel upwards before the card is carried by it rather than sliding
// along the rope. Long enough that a sideways reorder with minor drift stays a reorder, short
// enough that lifting to a rack tab feels responsive.
const LIFT_RANGE_PX = 72;

// Smooth 0→1 progression of the lift, so the card leaves the rope without a jerk.
export function liftFactor(lift: number): number {
  return lift * lift * (3 - 2 * lift);
}

function collectDropRects(): DropRect[] {
  const tabs = Array.from(document.querySelectorAll<HTMLElement>("[data-rack-tab]"));
  if (tabs.length === 0) return [];
  const nav = tabs[0].closest("nav");
  const navRect = nav?.getBoundingClientRect() ?? null;

  return tabs.flatMap((el) => {
    const { left, top, right, bottom } = el.getBoundingClientRect();
    const clippedLeft = navRect ? Math.max(left, navRect.left) : left;
    const clippedRight = navRect ? Math.min(right, navRect.right) : right;
    if (clippedRight - clippedLeft < 10) return [];
    return [{ id: el.dataset.rackTab ?? "", left: clippedLeft, top, right: clippedRight, bottom }];
  });
}

function findDropRack(
  x: number,
  y: number,
  rects: DropRect[],
  currentRackId: string
): string | null {
  // Tabs are small and sit at the very top of the window; accept hitting the top edge (y >= 0)
  // and forgive a small band below the tab strip so aiming feels effortless.
  const PAD_X = 6;
  const PAD_BOTTOM = 14;
  const hit = rects.find(
    (r) => x >= r.left - PAD_X && x <= r.right + PAD_X && y >= 0 && y <= r.bottom + PAD_BOTTOM
  );
  return hit && hit.id !== currentRackId ? hit.id : null;
}

function clearDragCssVars(el: HTMLElement | null) {
  if (!el) return;
  el.style.removeProperty("--drag-x");
  el.style.removeProperty("--drag-y");
  el.style.removeProperty("--drag-tilt");
  el.style.removeProperty("--drag-scale");
  el.style.removeProperty("--drag-opacity");
}

function computeTargetIdx(
  origCenters: number[],
  widths: number[],
  fromIdx: number,
  currentTargetIdx: number,
  minIdx: number,
  maxIdx: number,
  draggedCenter: number
): number {
  // Trigger swap naturally when passing ~65% toward a neighbor's center,
  // with a 12px hysteresis deadzone so hovering near the threshold never flickers.
  const HYSTERESIS_PX = 12;
  let next = fromIdx;

  if (draggedCenter >= origCenters[fromIdx]) {
    for (let i = fromIdx + 1; i <= maxIdx; i++) {
      const lead = widths[i] * 0.3;
      const threshold =
        i <= currentTargetIdx
          ? origCenters[i] - lead - HYSTERESIS_PX
          : origCenters[i] - lead + HYSTERESIS_PX;
      if (draggedCenter > threshold) {
        next = i;
      } else {
        break;
      }
    }
  } else {
    for (let i = fromIdx - 1; i >= minIdx; i--) {
      const lead = widths[i] * 0.3;
      const threshold =
        i >= currentTargetIdx
          ? origCenters[i] + lead + HYSTERESIS_PX
          : origCenters[i] + lead - HYSTERESIS_PX;
      if (draggedCenter < threshold) {
        next = i;
      } else {
        break;
      }
    }
  }

  return next;
}

function computePreviewShifts(
  cards: CardItem[],
  widths: number[],
  origLefts: number[],
  cardGap: number,
  fromIdx: number,
  targetIdx: number
): { shifts: Record<string, number>; draggedSlotDelta: number } {
  const shifts: Record<string, number> = {};
  if (fromIdx === targetIdx) {
    return { shifts, draggedSlotDelta: 0 };
  }

  const reordered = cards.map((card, origIdx) => ({ card, origIdx, width: widths[origIdx] }));
  const [moved] = reordered.splice(fromIdx, 1);
  reordered.splice(targetIdx, 0, moved);

  let cursor = 0;
  let draggedSlotDelta = 0;
  for (let newIdx = 0; newIdx < reordered.length; newIdx++) {
    const entry = reordered[newIdx];
    const delta = cursor - origLefts[entry.origIdx];
    if (entry.origIdx === fromIdx) {
      draggedSlotDelta = delta;
    } else if (delta !== 0) {
      shifts[entry.card.id] = delta;
    }
    cursor += entry.width + cardGap;
  }

  return { shifts, draggedSlotDelta };
}

export function useCardDrag({
  searchQuery,
  visibleCardsRef,
  activeRackIdRef,
  railRef,
  stageWidthRef,
  cardWidth,
  cardGap,
  dragThresholdPx,
  canDragSingleCard,
  onCommitMove,
  onDropOnRack,
  onDragActivated,
}: UseCardDragOptions) {
  const [draggingCardId, setDraggingCardId] = useState<string | null>(null);
  const [dropRackId, setDropRackId] = useState<string | null>(null);
  const [previewShifts, setPreviewShifts] = useState<Record<string, number>>({});
  const [suppressLayout, setSuppressLayout] = useState(false);
  const [settleState, setSettleState] = useState<{ id: string; x: number } | null>(null);

  const dragSessionRef = useRef<DragSession | null>(null);
  // True from the moment a card is pressed until the drag is over, whether or not it activated:
  // a focus change during that time must not be read as the user leaving.
  const dragHeldRef = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const moveRafRef = useRef<number | null>(null);
  const settleRafRef = useRef<number | null>(null);
  const suppressLayoutTimerRef = useRef<number | null>(null);
  // Once a drag is over, the browser still fires a click (on the card, or on the common ancestor
  // of press and release when a card lands on another rope's tab or is cancelled with Esc). That
  // click belongs to the drag and must do nothing; the flag lasts until the next press anywhere.
  const suppressClickRef = useRef(false);
  const suppressClickTimerRef = useRef<number | null>(null);

  const endCardDrag = useCallback(
    (commitDrop = false) => {
      if (moveRafRef.current !== null) {
        window.cancelAnimationFrame(moveRafRef.current);
        moveRafRef.current = null;
      }
      if (settleRafRef.current !== null) {
        window.cancelAnimationFrame(settleRafRef.current);
        settleRafRef.current = null;
      }

      const session = dragSessionRef.current;
      dragSessionRef.current = null;
      dragHeldRef.current = false;

      if (session?.cardEl) {
        clearDragCssVars(session.cardEl);
      }

      if (dragCleanupRef.current) {
        dragCleanupRef.current();
        dragCleanupRef.current = null;
      }

      if (session?.active) {
        suppressClickRef.current = true;
        if (suppressClickTimerRef.current !== null) {
          window.clearTimeout(suppressClickTimerRef.current);
        }
        suppressClickTimerRef.current = window.setTimeout(() => {
          suppressClickTimerRef.current = null;
          suppressClickRef.current = false;
        }, 1200);

        // ONLY a valid pointerup may commit a cross-rack move or same-rack reorder.
        // Cancels (Escape, pointercancel, window blur) restore the original order with zero saves.
        if (commitDrop) {
          if (session.dropRackId) {
            onDropOnRack?.(session.cardId, session.dropRackId);
          } else if (session.targetIdx !== session.fromIdx) {
            const { draggedSlotDelta } = computePreviewShifts(
              visibleCardsRef.current,
              session.widths,
              session.origLefts,
              cardGap,
              session.fromIdx,
              session.targetIdx
            );
            const residualX = session.clampedOffsetX - draggedSlotDelta;

            // Keep FLIP layout off across the single commit frame so swapped cards never flash
            setSuppressLayout(true);
            if (suppressLayoutTimerRef.current !== null) {
              window.clearTimeout(suppressLayoutTimerRef.current);
            }
            onCommitMove(session.rackId, session.fromIdx, session.targetIdx);

            if (Math.abs(residualX) > 1) {
              setSettleState({ id: session.cardId, x: residualX });
              settleRafRef.current = window.requestAnimationFrame(() => {
                settleRafRef.current = window.requestAnimationFrame(() => {
                  setSettleState(null);
                  settleRafRef.current = null;
                });
              });
            } else {
              setSettleState(null);
            }

            suppressLayoutTimerRef.current = window.setTimeout(() => {
              setSuppressLayout(false);
              suppressLayoutTimerRef.current = null;
            }, 90);
          }
        } else {
          setSettleState(null);
        }
      }

      setDraggingCardId(null);
      setDropRackId(null);
      setPreviewShifts({});
    },
    [cardGap, onCommitMove, onDropOnRack, visibleCardsRef]
  );

  const cancelCardDrag = useCallback(() => {
    endCardDrag(false);
  }, [endCardDrag]);

  useEffect(() => {
    // A fresh press starts a new gesture: the stale post-drag click can no longer arrive.
    const onPointerDown = () => {
      suppressClickRef.current = false;
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      if (moveRafRef.current !== null) {
        window.cancelAnimationFrame(moveRafRef.current);
        moveRafRef.current = null;
      }
      if (settleRafRef.current !== null) {
        window.cancelAnimationFrame(settleRafRef.current);
        settleRafRef.current = null;
      }
      if (suppressLayoutTimerRef.current !== null) {
        window.clearTimeout(suppressLayoutTimerRef.current);
        suppressLayoutTimerRef.current = null;
      }
      if (suppressClickTimerRef.current !== null) {
        window.clearTimeout(suppressClickTimerRef.current);
        suppressClickTimerRef.current = null;
      }
      if (dragCleanupRef.current) {
        dragCleanupRef.current();
        dragCleanupRef.current = null;
      }
    };
  }, []);

  const handleCardPointerDown = useCallback(
    (card: CardItem, e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      if (searchQuery.trim()) return;
      const list = visibleCardsRef.current;
      if (list.length <= 1 && !canDragSingleCard) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("button, input, textarea, select")) return;

      const fromIdx = list.findIndex((c) => c.id === card.id);
      if (fromIdx === -1) return;

      const cardEl = e.currentTarget as HTMLElement;
      endCardDrag();

      const widths = list.map((c) => cardWidth(c));
      const origLefts: number[] = [];
      const origCenters: number[] = [];
      let cursor = 0;
      for (let i = 0; i < list.length; i++) {
        origLefts.push(cursor);
        origCenters.push(cursor + widths[i] / 2);
        cursor += widths[i] + cardGap;
      }
      const totalWidth = Math.max(0, cursor - cardGap);

      const isPinned = Boolean(list[fromIdx].pinned);
      let minIdx = fromIdx;
      while (minIdx > 0 && Boolean(list[minIdx - 1].pinned) === isPinned) minIdx--;
      let maxIdx = fromIdx;
      while (maxIdx < list.length - 1 && Boolean(list[maxIdx + 1].pinned) === isPinned) maxIdx++;

      const groupLeft = origLefts[minIdx];
      const groupRight = origLefts[maxIdx] + widths[maxIdx];
      const minDelta = groupLeft - origLefts[fromIdx];
      const maxDelta = groupRight - widths[fromIdx] - origLefts[fromIdx];

      const session: DragSession = {
        cardId: card.id,
        rackId: activeRackIdRef.current,
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        fromIdx,
        targetIdx: fromIdx,
        minIdx,
        maxIdx,
        origLefts,
        origCenters,
        widths,
        totalWidth,
        minDelta,
        maxDelta,
        lastClientX: e.clientX,
        lastMoveTime: performance.now(),
        smoothVelocity: 0,
        smoothScale: 1.025,
        smoothOpacity: 1,
        clampedOffsetX: 0,
        dropRects: [],
        dropRackId: null,
        active: false,
        cardEl,
      };
      dragSessionRef.current = session;
      dragHeldRef.current = true;

      let latestClientX = e.clientX;
      let latestClientY = e.clientY;
      let latestButtons = e.buttons;

      const flushFrame = () => {
        moveRafRef.current = null;
        const current = dragSessionRef.current;
        if (!current) return;
        if (latestButtons === 0) {
          endCardDrag();
          return;
        }

        const rawDelta = latestClientX - current.startClientX;
        if (!current.active) {
          const moved =
            Math.hypot(rawDelta, latestClientY - current.startClientY) >= dragThresholdPx;
          if (!moved) return;
          current.active = true;
          current.dropRects = collectDropRects();
          onDragActivated?.();
          setDraggingCardId(current.cardId);
        }

        const lift = Math.max(
          0,
          Math.min(1, (current.startClientY - latestClientY) / LIFT_RANGE_PX)
        );
        const carried = liftFactor(lift);

        // Auto-scroll the rack tab strip when hovering near its horizontal edges during a lift.
        const navEl = document.querySelector<HTMLElement>("header nav");
        if (navEl && navEl.scrollWidth > navEl.clientWidth + 2) {
          const navRect = navEl.getBoundingClientRect();
          if (latestClientY >= 0 && latestClientY <= navRect.bottom + 14) {
            const EDGE = 26;
            const prevScroll = navEl.scrollLeft;
            if (latestClientX >= navRect.left - 8 && latestClientX < navRect.left + EDGE) {
              navEl.scrollLeft -= 8;
            } else if (latestClientX <= navRect.right + 8 && latestClientX > navRect.right - EDGE) {
              navEl.scrollLeft += 8;
            }
            if (navEl.scrollLeft !== prevScroll) {
              current.dropRects = collectDropRects();
            }
          }
        }

        const nextDropRackId = findDropRack(
          latestClientX,
          latestClientY,
          current.dropRects,
          current.rackId
        );
        if (nextDropRackId !== current.dropRackId) {
          current.dropRackId = nextDropRackId;
          setDropRackId(nextDropRackId);
        }

        // Rubber-band resistance past group boundaries
        let offsetX = rawDelta;
        let edgeTilt = 0;
        if (offsetX < current.minDelta) {
          const over = offsetX - current.minDelta;
          offsetX = current.minDelta + Math.max(-42, over * 0.22);
          edgeTilt = Math.max(-3, over * 0.04);
        } else if (offsetX > current.maxDelta) {
          const over = offsetX - current.maxDelta;
          offsetX = current.maxDelta + Math.min(42, over * 0.22);
          edgeTilt = Math.min(3, over * 0.04);
        }
        offsetX = offsetX * (1 - carried) + rawDelta * carried;
        current.clampedOffsetX = offsetX;

        const draggedCenter = current.origCenters[current.fromIdx] + offsetX;
        const nextTargetIdx =
          current.dropRackId || carried > 0.6
            ? current.fromIdx
            : computeTargetIdx(
                current.origCenters,
                current.widths,
                current.fromIdx,
                current.targetIdx,
                current.minIdx,
                current.maxIdx,
                draggedCenter
              );

        if (nextTargetIdx !== current.targetIdx) {
          current.targetIdx = nextTargetIdx;
          const { shifts } = computePreviewShifts(
            visibleCardsRef.current,
            current.widths,
            current.origLefts,
            cardGap,
            current.fromIdx,
            nextTargetIdx
          );
          setPreviewShifts(shifts);
        }

        const now = performance.now();
        const dt = Math.max(8, now - current.lastMoveTime);
        const instantVel = (latestClientX - current.lastClientX) / dt;
        current.smoothVelocity = current.smoothVelocity * 0.65 + instantVel * 0.35;
        current.lastClientX = latestClientX;
        current.lastMoveTime = now;

        const velocityTilt = Math.max(-6.5, Math.min(6.5, -current.smoothVelocity * 4.4));

        // Zero-React-re-render GPU compositor update directly on the dragged card DOM element
        const el = current.cardEl;
        if (el) {
          const stageW = stageWidthRef?.current ?? 1020;
          const railEl = railRef?.current;
          const viewportW = railEl?.clientWidth || stageW;
          const scrollLeft = railEl?.scrollLeft ?? 0;
          const fitsStage = current.totalWidth + RAIL_PAD_X * 2 <= viewportW;
          const originX = fitsStage ? (viewportW - current.totalWidth) / 2 : RAIL_PAD_X - scrollLeft;
          const { y, angle } = sampleRopeAtX(originX + draggedCenter, stageW);
          const arcY = (y - 6) * (1 - carried) + LIFTED_CARD_TOP_Y * carried;
          const tilt = current.dropRackId
            ? velocityTilt * 0.45
            : angle * (1 - carried) * 0.3 + velocityTilt + edgeTilt;
          const targetScale = current.dropRackId ? 0.78 : 1.02 - lift * 0.04;
          const targetOpacity = current.dropRackId ? 0.82 : 1;
          current.smoothScale += (targetScale - current.smoothScale) * 0.32;
          current.smoothOpacity += (targetOpacity - current.smoothOpacity) * 0.32;

          el.style.setProperty("--drag-x", `${offsetX.toFixed(1)}px`);
          el.style.setProperty("--drag-y", `${arcY.toFixed(1)}px`);
          el.style.setProperty("--drag-tilt", `${tilt.toFixed(2)}deg`);
          el.style.setProperty("--drag-scale", current.smoothScale.toFixed(3));
          el.style.setProperty("--drag-opacity", current.smoothOpacity.toFixed(3));
        }
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        const current = dragSessionRef.current;
        if (!current || moveEvent.pointerId !== current.pointerId) return;
        latestClientX = moveEvent.clientX;
        latestClientY = moveEvent.clientY;
        latestButtons = moveEvent.buttons;
        if (moveRafRef.current === null) {
          moveRafRef.current = window.requestAnimationFrame(flushFrame);
        }
      };

      const onPointerUpOrCancel = (upEvent: PointerEvent) => {
        const current = dragSessionRef.current;
        if (!current || upEvent.pointerId !== current.pointerId) return;
        endCardDrag(upEvent.type === "pointerup");
      };

      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === "Escape") {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
          cancelCardDrag();
        }
      };

      const onWindowBlur = () => {
        cancelCardDrag();
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUpOrCancel);
      window.addEventListener("pointercancel", onPointerUpOrCancel);
      window.addEventListener("keydown", onKeyDown, true);
      window.addEventListener("blur", onWindowBlur);

      dragCleanupRef.current = () => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUpOrCancel);
        window.removeEventListener("pointercancel", onPointerUpOrCancel);
        window.removeEventListener("keydown", onKeyDown, true);
        window.removeEventListener("blur", onWindowBlur);
      };
    },
    [
      activeRackIdRef,
      canDragSingleCard,
      cancelCardDrag,
      cardGap,
      cardWidth,
      dragThresholdPx,
      endCardDrag,
      onDragActivated,
      railRef,
      searchQuery,
      stageWidthRef,
      visibleCardsRef,
    ]
  );

  const shouldSuppressClick = useCallback(() => {
    return suppressClickRef.current;
  }, []);

  const isCardHeld = useCallback(() => dragHeldRef.current, []);

  return {
    draggingCardId,
    dropRackId,
    previewShifts,
    suppressLayout,
    settleState,
    isDraggingCard: Boolean(draggingCardId),
    isCardHeld,
    handleCardPointerDown,
    endCardDrag,
    cancelCardDrag,
    shouldSuppressClick,
  };
}
