import { describe, expect, it } from "vitest";
import type { CardItem } from "../types";
import {
  buildCardLayout,
  CARD_GAP,
  cardWidth,
  DEFAULT_CARD_WIDTH,
  DEFAULT_STAGE_W,
  findVisibleCardRange,
  getRopeAnchors,
  IMAGE_CARD_WIDTH,
  ROPE_Y0,
  ROPE_YC,
  sampleRopeAtX,
} from "./layout";

const baseCard: CardItem = {
  id: "c1",
  rackId: "common",
  kind: "text",
  title: "Test",
  content: "hello",
  clipStyle: "wood",
  tilt: 0,
  createdAt: 1,
};

describe("layout geometry", () => {
  it("returns distinct widths for image vs non-image cards", () => {
    expect(cardWidth(baseCard)).toBe(DEFAULT_CARD_WIDTH);
    expect(cardWidth({ ...baseCard, kind: "image" })).toBe(IMAGE_CARD_WIDTH);
  });

  it("produces symmetric rope anchors and sags deepest at center", () => {
    const anchors = getRopeAnchors(DEFAULT_STAGE_W);
    expect(anchors.x0).toBe(18);
    expect(anchors.x3).toBe(DEFAULT_STAGE_W - 18);

    const left = sampleRopeAtX(anchors.x0, DEFAULT_STAGE_W);
    const center = sampleRopeAtX(DEFAULT_STAGE_W / 2, DEFAULT_STAGE_W);
    const right = sampleRopeAtX(anchors.x3, DEFAULT_STAGE_W);

    expect(left.y).toBeCloseTo(ROPE_Y0, 0);
    expect(right.y).toBeCloseTo(ROPE_Y0, 0);
    expect(center.y).toBeGreaterThan(left.y);
    expect(center.y).toBeLessThanOrEqual(ROPE_YC);
    expect(Math.abs(center.angle)).toBeLessThan(0.5);
    expect(left.angle).toBeGreaterThan(0);
    expect(right.angle).toBeLessThan(0);
  });

  it("computes prefix-sum card layout and bounds 10,000-card virtualization window", () => {
    const cards: CardItem[] = Array.from({ length: 10_000 }, (_, i) => ({
      ...baseCard,
      id: `card-${i}`,
      kind: i % 3 === 0 ? "image" : "text",
    }));

    const layout = buildCardLayout(cards);
    expect(layout.lefts.length).toBe(10_000);
    expect(layout.lefts[0]).toBe(0);
    expect(layout.lefts[1]).toBe(IMAGE_CARD_WIDTH + CARD_GAP);
    expect(layout.totalWidth).toBe(layout.lefts[9999] + layout.widths[9999]);

    const t0 = performance.now();
    const [start, end] = findVisibleCardRange(layout.lefts, layout.widths, 500_000, DEFAULT_STAGE_W, 360);
    const elapsed = performance.now() - t0;

    expect(end - start + 1).toBeGreaterThan(4);
    expect(end - start + 1).toBeLessThanOrEqual(14);
    expect(elapsed).toBeLessThan(5);
  });
});
