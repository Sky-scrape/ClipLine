import { describe, expect, it } from "vitest";
import type { RackStore } from "../types";
import { removeRackFromStore } from "./useRackActions";

function makeStore(): RackStore {
  return {
    schemaVersion: 1,
    activeRackId: "rack-2",
    racks: [
      { id: "rack-1", name: "工作", color: "#c2783e", boundApps: [] },
      { id: "rack-2", name: "临时", color: "#5c7a6b", boundApps: [] },
      { id: "rack-3", name: "灵感", color: "#4e6d8a", boundApps: [] },
    ],
    cards: [
      {
        id: "c1",
        rackId: "rack-1",
        kind: "text",
        title: "工作卡",
        content: "a",
        clipStyle: "wood",
        pinned: true,
        order: 0,
        createdAt: 1,
      },
      {
        id: "c2",
        rackId: "rack-2",
        kind: "text",
        title: "临时卡1",
        content: "b",
        clipStyle: "wood",
        pinned: true,
        order: 0,
        createdAt: 2,
      },
      {
        id: "c3",
        rackId: "rack-2",
        kind: "text",
        title: "临时卡2",
        content: "c",
        clipStyle: "brass",
        pinned: false,
        order: 1,
        createdAt: 3,
      },
    ],
  };
}

describe("removeRackFromStore", () => {
  it("deletes rack and all cards on it when mode is delete", () => {
    const next = removeRackFromStore(makeStore(), "rack-2", "delete");
    expect(next.racks.map((r) => r.id)).toEqual(["rack-1", "rack-3"]);
    expect(next.cards.map((c) => c.id)).toEqual(["c1"]);
    expect(next.activeRackId).toBe("rack-1");
  });

  it("moves cards to chosen target rack and clears duplicate pin when mode is move", () => {
    const next = removeRackFromStore(makeStore(), "rack-2", "move", "rack-1");
    expect(next.racks.map((r) => r.id)).toEqual(["rack-1", "rack-3"]);
    expect(next.cards.map((c) => c.id)).toEqual(["c1", "c2", "c3"]);
    expect(next.cards.every((c) => c.rackId === "rack-1")).toBe(true);
    expect(next.cards.find((c) => c.id === "c2")?.pinned).toBe(false);
    expect(next.activeRackId).toBe("rack-1");
  });

  it("moves cards to a non-first selected target rack and preserves pin if target has none", () => {
    const next = removeRackFromStore(makeStore(), "rack-2", "move", "rack-3");
    expect(next.activeRackId).toBe("rack-3");
    expect(next.cards.find((c) => c.id === "c2")?.rackId).toBe("rack-3");
    expect(next.cards.find((c) => c.id === "c2")?.pinned).toBe(true);
  });

  it("does nothing when only one rack remains", () => {
    const single: RackStore = {
      ...makeStore(),
      activeRackId: "rack-1",
      racks: [{ id: "rack-1", name: "工作", color: "#c2783e", boundApps: [] }],
      cards: [makeStore().cards[0]],
    };
    expect(removeRackFromStore(single, "rack-1", "delete")).toBe(single);
  });
});
