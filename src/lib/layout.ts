import type { CardItem } from "../types";

export const RACK_COLORS = ["#2C4A63", "#5A6B5C", "#8A6D53", "#736478", "#6B7278"];

export const DEFAULT_STAGE_W = 1020;
export const ROPE_Y0 = 2;
export const ROPE_YC = 98;
export const CARD_GAP = 20;
export const RAIL_PAD_X = 52;
export const DRAG_THRESHOLD_PX = 5;
// Where a lifted card hangs while it is carried: just under the 36px toolbar, clear of its tabs.
export const LIFTED_CARD_TOP_Y = 34;

export const IMAGE_CARD_WIDTH = 158;
export const DEFAULT_CARD_WIDTH = 180;

export function cardWidth(card: CardItem): number {
  return card.kind === "image" ? IMAGE_CARD_WIDTH : DEFAULT_CARD_WIDTH;
}

export function getRopeAnchors(stageW: number) {
  const x0 = 18;
  const x3 = Math.max(x0 + 120, stageW - 18);
  const x1 = Math.round(stageW * (150 / DEFAULT_STAGE_W));
  const x2 = Math.round(stageW * (870 / DEFAULT_STAGE_W));
  return { x0, x1, x2, x3 };
}

function evalCubicX(t: number, x0: number, x1: number, x2: number, x3: number): number {
  const mt = 1 - t;
  return (
    mt * mt * mt * x0 +
    3 * mt * mt * t * x1 +
    3 * mt * t * t * x2 +
    t * t * t * x3
  );
}

const ROPE_LUT_SAMPLES = 128;

interface RopeLut {
  x0: number;
  span: number;
  ys: Float32Array;
  angles: Float32Array;
}

const ropeLutCache = new Map<number, RopeLut>();

function getRopeLut(stageW: number): RopeLut {
  const key = Math.round(stageW);
  const cached = ropeLutCache.get(key);
  if (cached) return cached;

  const { x0, x1, x2, x3 } = getRopeAnchors(stageW);
  const span = Math.max(1, x3 - x0);
  const ys = new Float32Array(ROPE_LUT_SAMPLES + 1);
  const angles = new Float32Array(ROPE_LUT_SAMPLES + 1);

  for (let s = 0; s <= ROPE_LUT_SAMPLES; s++) {
    const x = x0 + (span * s) / ROPE_LUT_SAMPLES;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) * 0.5;
      if (evalCubicX(mid, x0, x1, x2, x3) < x) lo = mid;
      else hi = mid;
    }
    const t = (lo + hi) * 0.5;
    const mt = 1 - t;
    ys[s] = ROPE_Y0 + 3 * t * mt * (ROPE_YC - ROPE_Y0);
    const dx =
      3 * mt * mt * (x1 - x0) +
      6 * mt * t * (x2 - x1) +
      3 * t * t * (x3 - x2);
    const dy = 3 * (1 - 2 * t) * (ROPE_YC - ROPE_Y0);
    angles[s] = (Math.atan2(dy, dx) * 180) / Math.PI;
  }

  const lut: RopeLut = { x0, span, ys, angles };
  if (ropeLutCache.size > 16) ropeLutCache.clear();
  ropeLutCache.set(key, lut);
  return lut;
}

export function sampleRopeAtX(rawX: number, stageW: number): { y: number; angle: number } {
  const lut = getRopeLut(stageW);
  const ratio = Math.max(0, Math.min(1, (rawX - lut.x0) / lut.span));
  const scaled = ratio * ROPE_LUT_SAMPLES;
  const idx = Math.min(ROPE_LUT_SAMPLES - 1, Math.floor(scaled));
  const frac = scaled - idx;
  const y = lut.ys[idx] + (lut.ys[idx + 1] - lut.ys[idx]) * frac;
  const angle = lut.angles[idx] + (lut.angles[idx + 1] - lut.angles[idx]) * frac;
  return { y, angle };
}

export interface CardLayoutMetrics {
  lefts: number[];
  widths: number[];
  totalWidth: number;
}

export function buildCardLayout(cards: CardItem[]): CardLayoutMetrics {
  const n = cards.length;
  const lefts = new Array<number>(n);
  const widths = new Array<number>(n);
  let cursor = 0;
  for (let i = 0; i < n; i++) {
    const w = cardWidth(cards[i]);
    lefts[i] = cursor;
    widths[i] = w;
    cursor += w + CARD_GAP;
  }
  const totalWidth = n > 0 ? cursor - CARD_GAP : 0;
  return { lefts, widths, totalWidth };
}

/**
 * O(log N) binary-search windowing for horizontal virtualization.
 * Returns inclusive `[start, end]` indices (or `[0, -1]` if empty).
 */
export function findVisibleCardRange(
  lefts: number[],
  widths: number[],
  scrollLeft: number,
  viewportW: number,
  overscanPx = 360
): [number, number] {
  const n = lefts.length;
  if (n === 0) return [0, -1];
  const minX = Math.max(0, scrollLeft - RAIL_PAD_X - overscanPx);
  const maxX = scrollLeft - RAIL_PAD_X + viewportW + overscanPx;

  // Binary search first card whose right edge >= minX
  let lo = 0;
  let hi = n - 1;
  let start = n;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (lefts[mid] + widths[mid] >= minX) {
      start = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  if (start >= n) return [n - 1, n - 1];

  // Binary search last card whose left edge <= maxX
  lo = start;
  hi = n - 1;
  let end = start;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (lefts[mid] <= maxX) {
      end = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return [start, end];
}
