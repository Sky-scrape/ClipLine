import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_STAGE_W, RAIL_PAD_X } from "../lib/layout";

interface UseRailScrollOptions {
  expanded: boolean;
  stageWidth: number;
  visibleCardsCount: number;
  totalContentWidth: number;
  activeRackId: string;
  searchQuery: string;
  onReset?: () => void;
  /** Called synchronously on scroll frames to update mounted card transforms directly without React re-render or CSS var style recalc. */
  onScrollFrame?: (scrollLeft: number, viewportWidth: number) => void;
}

export function useRailScroll({
  expanded,
  stageWidth,
  visibleCardsCount,
  totalContentWidth,
  activeRackId,
  searchQuery,
  onReset,
  onScrollFrame,
}: UseRailScrollOptions) {
  const [railScrollLeft, setRailScrollLeft] = useState(0);
  const [scrollEdges, setScrollEdges] = useState({ left: false, right: false });
  const [railWidth, setRailWidth] = useState(DEFAULT_STAGE_W);
  const [isScrolling, setIsScrolling] = useState(false);

  const railRef = useRef<HTMLDivElement>(null);
  const totalContentWidthRef = useRef(totalContentWidth);
  totalContentWidthRef.current = totalContentWidth;
  const visibleCardsCountRef = useRef(visibleCardsCount);
  visibleCardsCountRef.current = visibleCardsCount;
  const lastCommittedScrollRef = useRef<number>(0);
  const scrollAnimRef = useRef<number | null>(null);
  const scrollTargetRef = useRef<number>(0);
  const scrollPosRef = useRef<number>(0);
  const scrollEndTimerRef = useRef<number | null>(null);
  const swayAngleRef = useRef<number>(0);
  const swayVelRef = useRef<number>(0);
  const targetSwayRef = useRef<number>(0);
  const lastScrollXRef = useRef<number>(0);
  const lastScrollTimeRef = useRef<number>(0);
  const swayRafRef = useRef<number | null>(null);
  const onResetRef = useRef(onReset);
  onResetRef.current = onReset;
  const onScrollFrameRef = useRef(onScrollFrame);
  onScrollFrameRef.current = onScrollFrame;

  const getStableMaxScroll = useCallback((el: HTMLDivElement) => {
    return Math.max(0, totalContentWidthRef.current + RAIL_PAD_X * 2 - el.clientWidth);
  }, []);

  const updateScrollEdges = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;
      const maxScroll = getStableMaxScroll(el);
      const left = el.scrollLeft > 4;
      const right = maxScroll > 4 && el.scrollLeft < maxScroll - 4;
      setScrollEdges((prev) =>
        prev.left === left && prev.right === right ? prev : { left, right }
      );
    },
    [getStableMaxScroll]
  );

  const stopScrollAnimations = useCallback(() => {
    if (scrollAnimRef.current !== null) {
      window.cancelAnimationFrame(scrollAnimRef.current);
      scrollAnimRef.current = null;
    }
    if (scrollEndTimerRef.current !== null) {
      window.clearTimeout(scrollEndTimerRef.current);
      scrollEndTimerRef.current = null;
    }
    if (swayRafRef.current !== null) {
      window.cancelAnimationFrame(swayRafRef.current);
      swayRafRef.current = null;
    }
    swayAngleRef.current = 0;
    swayVelRef.current = 0;
    targetSwayRef.current = 0;
    setIsScrolling(false);
    railRef.current?.style.setProperty("--rail-sway", "0deg");
  }, []);

  const kickSwayPhysics = useCallback(() => {
    if (swayRafRef.current !== null) return;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const el = railRef.current;
      if (!el) {
        swayRafRef.current = null;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.008, (now - lastTs) / 1000));
      lastTs = now;

      if (now - lastScrollTimeRef.current > 45) {
        targetSwayRef.current *= Math.exp(-16 * dt);
        if (Math.abs(targetSwayRef.current) < 0.04) {
          targetSwayRef.current = 0;
        }
      }

      const stiffness = 135;
      const damping = 21.5;
      const force =
        stiffness * (targetSwayRef.current - swayAngleRef.current) - damping * swayVelRef.current;
      swayVelRef.current += force * dt;
      swayAngleRef.current += swayVelRef.current * dt;

      if (
        Math.abs(targetSwayRef.current) < 0.04 &&
        Math.abs(swayAngleRef.current) < 0.04 &&
        Math.abs(swayVelRef.current) < 0.12
      ) {
        swayAngleRef.current = 0;
        swayVelRef.current = 0;
        targetSwayRef.current = 0;
        el.style.setProperty("--rail-sway", "0deg");
        swayRafRef.current = null;
        return;
      }

      el.style.setProperty("--rail-sway", `${swayAngleRef.current.toFixed(2)}deg`);
      swayRafRef.current = window.requestAnimationFrame(tick);
    };
    swayRafRef.current = window.requestAnimationFrame(tick);
  }, []);

  const markScrollingActive = useCallback(() => {
    setIsScrolling((prev) => (prev ? prev : true));
    if (scrollEndTimerRef.current !== null) {
      window.clearTimeout(scrollEndTimerRef.current);
    }
    scrollEndTimerRef.current = window.setTimeout(() => {
      scrollEndTimerRef.current = null;
      if (scrollAnimRef.current === null) {
        setIsScrolling(false);
      }
    }, 140);
  }, []);

  const handleRailScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget;
      const maxScroll = getStableMaxScroll(el);
      const nextLeft = Math.max(0, Math.min(maxScroll, el.scrollLeft));
      const deltaX = nextLeft - lastScrollXRef.current;
      const now = performance.now();

      if (lastScrollTimeRef.current > 0 && Math.abs(deltaX) >= 0.5) {
        markScrollingActive();
        const atBoundary = nextLeft <= 0.5 || nextLeft >= maxScroll - 0.5;
        if (atBoundary) {
          targetSwayRef.current = 0;
        } else {
          const dt = Math.max(8, now - lastScrollTimeRef.current);
          const velPxPerSec = (deltaX / dt) * 1000;
          const desired = Math.max(-3.2, Math.min(3.2, -velPxPerSec * 0.002));
          targetSwayRef.current = targetSwayRef.current * 0.55 + desired * 0.45;
        }
        kickSwayPhysics();
        lastScrollXRef.current = nextLeft;
        lastScrollTimeRef.current = now;
      } else if (lastScrollTimeRef.current === 0) {
        lastScrollXRef.current = nextLeft;
        lastScrollTimeRef.current = now;
      }

      if (scrollAnimRef.current === null) {
        scrollPosRef.current = nextLeft;
        scrollTargetRef.current = nextLeft;
      }

      // Direct DOM CSS-variable arc update (0 React re-renders per scroll frame!)
      onScrollFrameRef.current?.(nextLeft, el.clientWidth);

      // Only commit React railScrollLeft when virtualization (>24 cards) crosses a 180px bucket
      if (
        visibleCardsCountRef.current > 24 &&
        Math.abs(nextLeft - lastCommittedScrollRef.current) >= 180
      ) {
        lastCommittedScrollRef.current = nextLeft;
        setRailScrollLeft(nextLeft);
      }
      updateScrollEdges(el);
    },
    [getStableMaxScroll, kickSwayPhysics, markScrollingActive, updateScrollEdges]
  );

  // Smooth horizontal wheel scrolling
  useEffect(() => {
    if (!expanded) return;
    const el = railRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      const maxScroll = getStableMaxScroll(el);
      if (maxScroll <= 1) return;
      if (Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;

      e.preventDefault();
      const delta = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
      const baseTarget = scrollAnimRef.current === null ? el.scrollLeft : scrollTargetRef.current;
      const clampedTarget = Math.max(0, Math.min(maxScroll, baseTarget + delta * 1.12));

      if (Math.abs(clampedTarget - el.scrollLeft) < 0.5 && scrollAnimRef.current === null) {
        return;
      }
      markScrollingActive();
      if (scrollAnimRef.current === null) {
        scrollPosRef.current = Math.max(0, Math.min(maxScroll, el.scrollLeft));
      }
      scrollTargetRef.current = clampedTarget;

      if (scrollAnimRef.current !== null) return;
      let lastTs = performance.now();
      const step = (now: number) => {
        const container = railRef.current;
        if (!container) {
          scrollAnimRef.current = null;
          setIsScrolling(false);
          return;
        }
        const dt = Math.min(0.05, Math.max(0.008, (now - lastTs) / 1000));
        lastTs = now;
        const alpha = 1 - Math.exp(-14 * dt);
        const next = scrollPosRef.current + (scrollTargetRef.current - scrollPosRef.current) * alpha;
        if (Math.abs(scrollTargetRef.current - next) < 0.4) {
          scrollPosRef.current = scrollTargetRef.current;
          container.scrollLeft = scrollTargetRef.current;
          scrollAnimRef.current = null;
          markScrollingActive();
          return;
        }
        scrollPosRef.current = next;
        container.scrollLeft = next;
        scrollAnimRef.current = window.requestAnimationFrame(step);
      };
      scrollAnimRef.current = window.requestAnimationFrame(step);
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
    };
  }, [expanded, getStableMaxScroll, markScrollingActive]);

  useEffect(() => {
    return () => {
      stopScrollAnimations();
    };
  }, [stopScrollAnimations]);

  // Reset scroll when switching rack or search query
  useEffect(() => {
    stopScrollAnimations();
    onResetRef.current?.();
    if (railRef.current) {
      railRef.current.scrollLeft = 0;
      scrollPosRef.current = 0;
      scrollTargetRef.current = 0;
      lastScrollXRef.current = 0;
      lastScrollTimeRef.current = 0;
      lastCommittedScrollRef.current = 0;
      window.requestAnimationFrame(() => {
        if (railRef.current) {
          updateScrollEdges(railRef.current);
          onScrollFrameRef.current?.(0, railRef.current.clientWidth);
        }
      });
    }
    setRailScrollLeft(0);
  }, [activeRackId, searchQuery, stopScrollAnimations, updateScrollEdges]);

  // Sync viewport width & scroll edges on resize
  useEffect(() => {
    if (!expanded) return;
    const el = railRef.current;
    if (!el) return;
    const syncMetrics = () => {
      const w = el.clientWidth || stageWidth;
      setRailWidth((prev) => (prev === w ? prev : w));
      lastCommittedScrollRef.current = el.scrollLeft;
      setRailScrollLeft((prev) => (prev === el.scrollLeft ? prev : el.scrollLeft));
      updateScrollEdges(el);
      onScrollFrameRef.current?.(el.scrollLeft, w);
    };
    syncMetrics();
    const ro = new ResizeObserver(syncMetrics);
    ro.observe(el);
    return () => ro.disconnect();
  }, [expanded, visibleCardsCount, stageWidth, updateScrollEdges]);

  return {
    railRef,
    railScrollLeft,
    scrollEdges,
    railWidth,
    isScrolling,
    handleRailScroll,
  };
}
