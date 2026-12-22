import { describe, expect, it } from "vitest";
import type { CardItem } from "../types";
import { insertCardIntoRack, normalizeRackCards } from "./useRackStore";

function makeCard(id: string, rackId: string, pinned = false): CardItem {
  return {
    id,
    rackId,
    kind: "text",
    title: id,
    content: id,
    clipStyle: "wood",
    tilt: 0,
    pinned,
    createdAt: 1,
  };
}

describe("rack card ordering invariants", () => {
  it("keeps at most one pinned card at the front of a rack", () => {
    const cards = [
      makeCard("a", "r1", false),
      makeCard("b", "r1", true),
      makeCard("c", "r1", true),
      makeCard("other", "r2", true),
    ];
    const normalized = normalizeRackCards(cards, "r1");
    const r1 = normalized.filter((c) => c.rackId === "r1");
    expect(r1.map((c) => c.id)).toEqual(["b", "a", "c"]);
    expect(r1.map((c) => c.pinned)).toEqual([true, false, false]);
    // Other racks stay untouched
    expect(normalized.find((c) => c.id === "other")?.pinned).toBe(true);
  });

  it("inserts unpinned cards right after the pinned card", () => {
    const cards = [makeCard("pin", "r1", true), makeCard("old", "r1", false)];
    const next = insertCardIntoRack(cards, makeCard("fresh", "r1", false));
    expect(next.map((c) => c.id)).toEqual(["pin", "fresh", "old"]);
  });

  it("replaces existing pinned card when inserting a new pinned card", () => {
    const cards = [makeCard("oldPin", "r1", true), makeCard("a", "r1", false)];
    const next = insertCardIntoRack(cards, makeCard("newPin", "r1", true));
    expect(next.map((c) => c.id)).toEqual(["newPin", "oldPin", "a"]);
    expect(next.map((c) => c.pinned)).toEqual([true, false, false]);
  });
});
