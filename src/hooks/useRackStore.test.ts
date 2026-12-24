import { describe, expect, it, vi } from "vitest";
import type { CardItem, RackStore } from "../types";
import {
  createRackStorePersistence,
  insertCardIntoRack,
  insertCardsBatchIntoRack,
  normalizeRackCards,
} from "./useRackStore";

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

function makeStore(cards: CardItem[]): RackStore {
  return {
    schemaVersion: 1,
    racks: [
      { id: "r1", name: "R1", color: "#000" },
      { id: "r2", name: "R2", color: "#111" },
    ],
    cards,
    activeRackId: "r1",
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

  it("inserts a batch of cards preserving order right after pinned card", () => {
    const cards = [
      makeCard("pin", "r1", true),
      makeCard("old", "r1", false),
      makeCard("other", "r2", false),
    ];
    const batch = [makeCard("b1", "r1"), makeCard("b2", "r2"), makeCard("b3", "r1")];
    const next = insertCardsBatchIntoRack(cards, "r1", batch);
    expect(next.filter((c) => c.rackId === "r1").map((c) => c.id)).toEqual([
      "pin",
      "b1",
      "b2",
      "b3",
      "old",
    ]);
    expect(next.find((c) => c.id === "other")?.rackId).toBe("r2");
  });
});

describe("rack store persistence reliability", () => {
  it("tracks committed backend version and skips duplicate version writes", async () => {
    const persistFn = vi.fn(async (_store: RackStore) => 42);
    const errors: Array<string | null> = [];
    const controller = createRackStorePersistence(persistFn, {
      onErrorChange: (err) => errors.push(err),
    });

    const store = makeStore([makeCard("a", "r1")]);
    const v1 = controller.nextVersion();
    await controller.enqueueSave(store, v1);
    // Duplicate save for already-saved version should be skipped
    await controller.enqueueSave(store, v1);

    expect(persistFn).toHaveBeenCalledTimes(1);
    expect(controller.getState().savedVersion).toBe(1);
    expect(controller.getState().committedBackendVersion).toBe(42);
    expect(controller.getState().saveError).toBeNull();
    expect(errors).toEqual([]);
  });

  it("retains saveError on failure, reports false on flushSave, and clears on retrySave", async () => {
    let shouldFail = true;
    const persistFn = vi.fn(async (_store: RackStore) => {
      if (shouldFail) throw new Error("disk full");
      return 7;
    });
    const onSaveError = vi.fn();
    const controller = createRackStorePersistence(persistFn, { onSaveError });

    const store = makeStore([makeCard("a", "r1")]);
    const v1 = controller.nextVersion();
    await controller.enqueueSave(store, v1);

    expect(controller.getState().saveError).toBe("disk full");
    expect(onSaveError).toHaveBeenCalledWith("disk full");

    const flushedWhileFailing = await controller.flushSave(() => store);
    expect(flushedWhileFailing).toBe(false);

    // Now disk recovers and user retries
    shouldFail = false;
    await controller.retrySave(() => store);

    expect(controller.getState().saveError).toBeNull();
    expect(controller.getState().savedVersion).toBe(v1);
    expect(controller.getState().committedBackendVersion).toBe(7);
  });

  it("handles void return from saveStore gracefully (backwards compatible)", async () => {
    const persistFn = vi.fn(async (_store: RackStore) => undefined);
    const controller = createRackStorePersistence(persistFn);
    const store = makeStore([makeCard("a", "r1")]);
    const v1 = controller.nextVersion();
    await controller.enqueueSave(store, v1);

    expect(controller.getState().savedVersion).toBe(v1);
    expect(controller.getState().committedBackendVersion).toBeNull();
    expect(controller.getState().saveError).toBeNull();
  });
});
