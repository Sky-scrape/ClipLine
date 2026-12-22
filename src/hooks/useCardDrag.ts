import { useCallback, useEffect, useRef, useState } from "react";
import type { CardItem } from "../types";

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
  minDelta: number;
  maxDelta: number;
  lastClientX: number;
  lastMoveTime: number;
  smoothVelocity: number;
  clampedOffsetX: number;
  // Where the rack tabs were when the drag started; dropping on one moves the card there.
  dropRects: DropRect[];
  dropRackId: string | null;
  active: boolean;
}

interface UseCardDragOptions {
  searchQuery: string;
  visibleCardsRef: React.MutableRefObject<CardItem[]>;
  activeRackIdRef: React.MutableRefObject<string>;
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
// along the rope. Deliberately long, so a sideways reorder with a little upward drift stays a reorder.
const LIFT_RANGE_PX = 110;

// Smooth 0→1 progression of the lift, so the card leaves the rope without a jerk.
export function liftFactor(lift: number): number {
  return lift * lift * (3 - 2 * lift);
}

function collectDropRects(): DropRect[] {
  return Array.from(document.querySelectorAll<HTMLElement>("[data-rack-tab]")).map((el) => {
    const { left, top, right, bottom } = el.getBoundingClientRect();
    return { id: el.dataset.rackTab ?? "", left, top, right, bottom };
  });
}

function findDropRack(
  x: number,
  y: number,
  rects: DropRect[],
  currentRackId: string
): string | null {
  // Tabs are small; forgive a few pixels around them.
  const PAD = 8;
  const hit = rects.find(
    (r) => x >= r.left - PAD && x <= r.right + PAD && y >= r.top - PAD && y <= r.bottom + PAD
  );
  return hit && hit.id !== currentRackId ? hit.id : null;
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
  cardWidth,
  cardGap,
  dragThresholdPx,
  canDragSingleCard,
  onCommitMove,
  onDropOnRack,
  onDragActivated,
}: UseCardDragOptions) {
  const [draggingCardId, setDraggingCardId] = useState<string | null>(null);
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [dragTilt, setDragTilt] = useState(0);
  // 0-1: how far the card is pulled up off its rope, towards the rack tabs.
  const [dragLift, setDragLift] = useState(0);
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

        // Released over another rope's tab: hand the card over instead of reordering this rope.
        if (commitDrop && session.dropRackId) {
          onDropOnRack?.(session.cardId, session.dropRackId);
        } else {
          const didMove = session.targetIdx !== session.fromIdx;

          if (didMove) {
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
        }
      }

      setDraggingCardId(null);
      setDragOffsetX(0);
      setDragTilt(0);
      setDragLift(0);
      setDropRackId(null);
      setPreviewShifts({});
    },
    [cardGap, onCommitMove, onDropOnRack, visibleCardsRef]
  );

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
        minDelta,
        maxDelta,
        lastClientX: e.clientX,
        lastMoveTime: performance.now(),
        smoothVelocity: 0,
        clampedOffsetX: 0,
        dropRects: [],
        dropRackId: null,
        active: false,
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
          // A drag may start in any direction, so pulling a card straight up works too.
          const moved =
            Math.hypot(rawDelta, latestClientY - current.startClientY) >= dragThresholdPx;
          if (!moved) return;
          current.active = true;
          current.dropRects = collectDropRects();
          onDragActivated?.();
          setDraggingCardId(current.cardId);
        }

        // Pulling the pointer up lifts the card off the rope. A lifted card is carried by the
        // pointer instead of sliding along the rope, and while it is over another rope's tab,
        // that rope is where it lands.
        const lift = Math.max(
          0,
          Math.min(1, (current.startClientY - latestClientY) / LIFT_RANGE_PX)
        );
        const carried = liftFactor(lift);
        current.dropRackId = findDropRack(
          latestClientX,
          latestClientY,
          current.dropRects,
          current.rackId
        );
        setDragLift(lift);
        setDropRackId(current.dropRackId);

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
        // Heading for another rope (or simply lifted off): leave this rope's order alone instead
        // of previewing a swap.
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
        setDragOffsetX(offsetX);
        setDragTilt(Number((velocityTilt + edgeTilt).toFixed(2)));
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

      // Only a real release may drop the card on another rope, never a cancel or a lost window.
      const onPointerUpOrCancel = (upEvent: PointerEvent) => {
        const current = dragSessionRef.current;
        if (!current || upEvent.pointerId !== current.pointerId) return;
        endCardDrag(upEvent.type === "pointerup");
      };

      const onWindowBlur = () => {
        endCardDrag();
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUpOrCancel);
      window.addEventListener("pointercancel", onPointerUpOrCancel);
      window.addEventListener("blur", onWindowBlur);

      dragCleanupRef.current = () => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUpOrCancel);
        window.removeEventListener("pointercancel", onPointerUpOrCancel);
        window.removeEventListener("blur", onWindowBlur);
      };
    },
    [
      activeRackIdRef,
      canDragSingleCard,
      cardGap,
      cardWidth,
      dragThresholdPx,
      endCardDrag,
      onDragActivated,
      searchQuery,
      visibleCardsRef,
    ]
  );

  const shouldSuppressClick = useCallback(() => {
    return suppressClickRef.current;
  }, []);

  // Whether a card is pressed (drag running or not yet activated) — kept in a ref so an event
  // handler reading it synchronously sees the truth before the next render.
  const isCardHeld = useCallback(() => dragHeldRef.current, []);

  return {
    draggingCardId,
    dragOffsetX,
    dragTilt,
    dragLift,
    dropRackId,
    previewShifts,
    suppressLayout,
    settleState,
    isDraggingCard: Boolean(draggingCardId),
    isCardHeld,
    handleCardPointerDown,
    endCardDrag,
    shouldSuppressClick,
  };
}
