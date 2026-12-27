import type { CSSProperties } from "react";
import { getRopeAnchors, ROPE_Y0, ROPE_YC } from "./layout";

export type RopeCutPhase = "idle" | "approach" | "snip" | "drop" | "breath" | "rehang";

export type RopeCutMode = "clear" | "delete";

export interface RopeCutTiming {
  approachMs: number;
  snipEndMs: number;
  dropEndMs: number;
  breathEndMs: number;
  totalMs: number;
  deleteTotalMs: number;
  reducedTotalMs: number;
  reducedCommitMs: number;
  reducedDeleteTotalMs: number;
}

export const ROPE_CUT_TIMING: RopeCutTiming = {
  approachMs: 220,
  snipEndMs: 380,
  dropEndMs: 920,
  breathEndMs: 1060,
  totalMs: 1560,
  deleteTotalMs: 920,
  reducedTotalMs: 300,
  reducedCommitMs: 180,
  reducedDeleteTotalMs: 180,
};

export interface RopeSplitGeometry {
  midpoint: { x: number; y: number };
  leftPath: string;
  rightPath: string;
  leftControl: { x0: number; y0: number; x1: number; y1: number; mx: number; my: number };
  rightControl: { x3: number; y3: number; x2: number; y2: number; mx: number; my: number };
  fullPath: string;
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

/**
 * Exact de Casteljau subdivision of the suspension rope cubic Bezier at t = 0.5.
 * Guarantees zero gap or kink between the left and right halves at the snip point.
 */
export function splitRopeAtMidpoint(stageWidth: number): RopeSplitGeometry {
  const { x0, x1, x2, x3 } = getRopeAnchors(stageWidth);
  const y0 = ROPE_Y0;
  const y1 = ROPE_YC;
  const y2 = ROPE_YC;
  const y3 = ROPE_Y0;

  // Level 1 midpoints
  const p01x = (x0 + x1) * 0.5;
  const p01y = (y0 + y1) * 0.5;
  const p12x = (x1 + x2) * 0.5;
  const p12y = (y1 + y2) * 0.5;
  const p23x = (x2 + x3) * 0.5;
  const p23y = (y2 + y3) * 0.5;

  // Level 2 midpoints
  const p012x = (p01x + p12x) * 0.5;
  const p012y = (p01y + p12y) * 0.5;
  const p123x = (p12x + p23x) * 0.5;
  const p123y = (p12y + p23y) * 0.5;

  // Level 3 midpoint (exact point on curve at t = 0.5)
  const mx = (p012x + p123x) * 0.5;
  const my = (p012y + p123y) * 0.5;

  const fullPath = `M ${fmt(x0)} ${fmt(y0)} C ${fmt(x1)} ${fmt(y1)}, ${fmt(x2)} ${fmt(y2)}, ${fmt(x3)} ${fmt(y3)}`;
  const leftPath = `M ${fmt(x0)} ${fmt(y0)} C ${fmt(p01x)} ${fmt(p01y)}, ${fmt(p012x)} ${fmt(p012y)}, ${fmt(mx)} ${fmt(my)}`;
  const rightPath = `M ${fmt(mx)} ${fmt(my)} C ${fmt(p123x)} ${fmt(p123y)}, ${fmt(p23x)} ${fmt(p23y)}, ${fmt(x3)} ${fmt(y3)}`;

  return {
    midpoint: { x: mx, y: my },
    leftPath,
    rightPath,
    leftControl: { x0, y0, x1: p01x, y1: p01y, mx, my },
    rightControl: { x3, y3, x2: p23x, y2: p23y, mx, my },
    fullPath,
  };
}

/**
 * Generates GPU-friendly CSS custom properties for each mounted card's drop trajectory.
 * Cards release center-outward from the snip point and finish fading before store commit.
 */
export function getCardDropCssVars(
  cardCenterX: number,
  stageWidth: number,
  index: number,
  total: number
): CSSProperties {
  const safeTotal = Math.max(1, total);
  const midX = stageWidth * 0.5;
  const offset = cardCenterX - midX;
  const fallbackSign = index % 2 === 0 ? 1 : -1;
  const sign = offset === 0 ? fallbackSign : Math.sign(offset);

  if (safeTotal === 1) {
    return {
      "--drop-delay": "0ms",
      "--drop-dx": `${sign * 28}px`,
      "--drop-dy": "276px",
      "--drop-rot": `${sign * 18}deg`,
      "--drop-sway": `${-sign * 18}px`,
      "--drop-tilt": "16deg",
      "--drop-dur": "460ms",
    } as CSSProperties;
  }

  const delayMs = Math.min(160, Math.round(Math.abs(offset) * 0.22));
  const normDist = Math.min(1, Math.abs(offset) / Math.max(1, midX));
  // Deterministic per-card variation avoids robotic lockstep without runtime randomness.
  const jitter = ((Math.abs(index) * 37) % 11) / 10;
  const flutterSign = index % 2 === 0 ? -sign : sign;

  const dx = Math.round(sign * (18 + normDist * 26 + jitter * 14));
  const dy = Math.round(260 + (1 - normDist * 0.4) * 32 + jitter * 20);
  const rot = Math.round(sign * (14 + normDist * 9 + jitter * 5));
  const sway = Math.round(flutterSign * (12 + jitter * 14));
  const tilt = Math.round(11 + jitter * 11);

  // Conservative window from snipEndMs (380) to dropEndMs (920) is 540ms; cap at 520ms for safety.
  const maxDur = Math.max(300, 520 - delayMs);
  const rawDur = Math.round(450 + jitter * 35 - normDist * 45);
  const durMs = Math.min(maxDur, Math.max(320, rawDur));

  return {
    "--drop-delay": `${delayMs}ms`,
    "--drop-dx": `${dx}px`,
    "--drop-dy": `${dy}px`,
    "--drop-rot": `${rot}deg`,
    "--drop-sway": `${sway}px`,
    "--drop-tilt": `${tilt}deg`,
    "--drop-dur": `${durMs}ms`,
  } as CSSProperties;
}

/**
 * Safely checks whether the user prefers reduced motion.
 * Returns false in non-browser environments (e.g. Node unit tests).
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}
