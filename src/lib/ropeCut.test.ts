import { describe, expect, it } from "vitest";
import {
  DEFAULT_STAGE_W,
  getRopeAnchors,
  ROPE_Y0,
  ROPE_YC,
  sampleRopeAtX,
} from "./layout";
import {
  getCardDropCssVars,
  prefersReducedMotion,
  ROPE_CUT_TIMING,
  splitRopeAtMidpoint,
  type RopeCutMode,
} from "./ropeCut";

function parseEndpoint(path: string, end: "start" | "end"): { x: number; y: number } {
  const nums = path.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  if (end === "start") {
    return { x: nums[0], y: nums[1] };
  }
  return { x: nums[nums.length - 2], y: nums[nums.length - 1] };
}

function parseMs(val: unknown): number {
  return Number.parseFloat(String(val ?? "0"));
}

describe("ROPE_CUT_TIMING", () => {
  it("matches the exact phased animation contract including delete mode", () => {
    const modes: RopeCutMode[] = ["clear", "delete"];
    expect(modes).toEqual(["clear", "delete"]);
    expect(ROPE_CUT_TIMING).toEqual({
      approachMs: 220,
      snipEndMs: 380,
      dropEndMs: 920,
      breathEndMs: 1060,
      totalMs: 1560,
      deleteTotalMs: 920,
      reducedTotalMs: 300,
      reducedCommitMs: 180,
      reducedDeleteTotalMs: 180,
    });
    expect(ROPE_CUT_TIMING.deleteTotalMs).toBe(ROPE_CUT_TIMING.dropEndMs);
    expect(ROPE_CUT_TIMING.reducedDeleteTotalMs).toBe(ROPE_CUT_TIMING.reducedCommitMs);
  });
});

describe("splitRopeAtMidpoint", () => {
  it("splits at exact midpoint (stageWidth / 2, 74) on default stage", () => {
    const split = splitRopeAtMidpoint(DEFAULT_STAGE_W);
    expect(split.midpoint.x).toBeCloseTo(DEFAULT_STAGE_W / 2, 5);
    expect(split.midpoint.y).toBeCloseTo(74, 5);

    // Matches sampleRopeAtX curve height at midpoint
    const sampled = sampleRopeAtX(split.midpoint.x, DEFAULT_STAGE_W);
    expect(split.midpoint.y).toBeCloseTo(sampled.y, 1);
  });

  it("maintains exact C0 continuity between leftPath and rightPath at t = 0.5", () => {
    for (const width of [480, 760, 1020, 1440, 2560]) {
      const split = splitRopeAtMidpoint(width);
      const leftEnd = parseEndpoint(split.leftPath, "end");
      const rightStart = parseEndpoint(split.rightPath, "start");
      const leftStart = parseEndpoint(split.leftPath, "start");
      const rightEnd = parseEndpoint(split.rightPath, "end");
      const anchors = getRopeAnchors(width);

      expect(leftEnd.x).toBeCloseTo(rightStart.x, 2);
      expect(leftEnd.y).toBeCloseTo(rightStart.y, 2);
      expect(leftEnd.x).toBeCloseTo(split.midpoint.x, 2);
      expect(leftEnd.y).toBeCloseTo(split.midpoint.y, 2);

      expect(leftStart.x).toBeCloseTo(anchors.x0, 2);
      expect(leftStart.y).toBeCloseTo(ROPE_Y0, 2);
      expect(rightEnd.x).toBeCloseTo(anchors.x3, 2);
      expect(rightEnd.y).toBeCloseTo(ROPE_Y0, 2);

      expect(split.leftControl.mx).toBeCloseTo(split.midpoint.x, 5);
      expect(split.rightControl.mx).toBeCloseTo(split.midpoint.x, 5);
      expect(split.leftControl.my).toBeCloseTo(74, 5);
      expect(split.rightControl.my).toBeCloseTo(74, 5);
      expect(split.leftControl.y0).toBe(ROPE_Y0);
      expect(split.rightControl.y3).toBe(ROPE_Y0);
      expect(split.leftControl.y1).toBe((ROPE_Y0 + ROPE_YC) / 2);
      expect(split.rightControl.y2).toBe((ROPE_YC + ROPE_Y0) / 2);
    }
  });

  it("stays bounded and finite on narrow and very wide stages", () => {
    const narrow = splitRopeAtMidpoint(320);
    expect(Number.isFinite(narrow.midpoint.x)).toBe(true);
    expect(narrow.midpoint.y).toBeCloseTo(74, 5);
    expect(narrow.midpoint.x).toBeGreaterThan(narrow.leftControl.x0);
    expect(narrow.midpoint.x).toBeLessThan(narrow.rightControl.x3);

    const tiny = splitRopeAtMidpoint(100);
    expect(tiny.rightControl.x3).toBe(138);
    expect(tiny.midpoint.y).toBeCloseTo(74, 5);
    expect(tiny.midpoint.x).toBeGreaterThan(tiny.leftControl.x0);
    expect(tiny.midpoint.x).toBeLessThan(tiny.rightControl.x3);

    const ultrawide = splitRopeAtMidpoint(3440);
    expect(ultrawide.midpoint.x).toBeCloseTo(1720, 1);
    expect(ultrawide.midpoint.y).toBeCloseTo(74, 5);
  });
});

describe("getCardDropCssVars", () => {
  it("gives a single card zero delay, slight outward drift, and flutter vars", () => {
    const center = getCardDropCssVars(510, 1020, 0, 1) as Record<string, string>;
    expect(center["--drop-delay"]).toBe("0ms");
    expect(Math.abs(parseMs(center["--drop-dx"]))).toBe(28);
    expect(Math.abs(parseMs(center["--drop-rot"]))).toBe(18);
    expect(Math.abs(parseMs(center["--drop-sway"]))).toBe(18);
    expect(parseMs(center["--drop-tilt"])).toBeGreaterThan(0);
    expect(parseMs(center["--drop-dy"])).toBeGreaterThanOrEqual(260);
    expect(parseMs(center["--drop-dur"])).toBeLessThanOrEqual(520);

    const leftOfMid = getCardDropCssVars(300, 1020, 0, 1) as Record<string, string>;
    expect(parseMs(leftOfMid["--drop-dx"])).toBeLessThan(0);
    expect(parseMs(leftOfMid["--drop-rot"])).toBeLessThan(0);
    expect(parseMs(leftOfMid["--drop-sway"])).toBeGreaterThan(0);
  });

  it("releases cards center-outward, includes flutter vars, and caps delay at 160ms", () => {
    const mid = getCardDropCssVars(510, 1020, 2, 5) as Record<string, string>;
    const near = getCardDropCssVars(660, 1020, 3, 5) as Record<string, string>;
    const edge = getCardDropCssVars(980, 1020, 4, 5) as Record<string, string>;
    const far = getCardDropCssVars(2400, 1020, 12, 15) as Record<string, string>;

    expect(parseMs(mid["--drop-delay"])).toBe(0);
    expect(parseMs(near["--drop-delay"])).toBeGreaterThan(parseMs(mid["--drop-delay"]));
    expect(parseMs(edge["--drop-delay"])).toBeGreaterThan(parseMs(near["--drop-delay"]));
    expect(parseMs(far["--drop-delay"])).toBe(160);

    // Every card must finish fading within the conservative snipEnd..dropEnd (540ms) window.
    for (const v of [mid, near, edge, far]) {
      expect(parseMs(v["--drop-delay"]) + parseMs(v["--drop-dur"])).toBeLessThanOrEqual(520);
      expect(parseMs(v["--drop-dy"])).toBeGreaterThanOrEqual(260);
      expect(Number.isFinite(parseMs(v["--drop-sway"]))).toBe(true);
      expect(Math.abs(parseMs(v["--drop-sway"]))).toBeGreaterThanOrEqual(12);
      expect(parseMs(v["--drop-tilt"])).toBeGreaterThanOrEqual(10);
    }
  });

  it("drifts left cards left and right cards right", () => {
    const left = getCardDropCssVars(200, 1020, 0, 4) as Record<string, string>;
    const right = getCardDropCssVars(820, 1020, 3, 4) as Record<string, string>;
    expect(parseMs(left["--drop-dx"])).toBeLessThan(0);
    expect(parseMs(left["--drop-rot"])).toBeLessThan(0);
    expect(parseMs(right["--drop-dx"])).toBeGreaterThan(0);
    expect(parseMs(right["--drop-rot"])).toBeGreaterThan(0);
  });
});

describe("prefersReducedMotion", () => {
  it("safely returns false when window/matchMedia is absent", () => {
    expect(prefersReducedMotion()).toBe(false);
  });
});
