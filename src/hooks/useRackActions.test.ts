import { describe, expect, it } from "vitest";
import type { CardItem, RackStore } from "../types";
import {
  clearRackCardsInStore,
  collectExclusiveMediaToDelete,
  removeRackFromStore,
  restoreClearedCardsInStore,
  restoreDeletedRackInStore,
} from "./useRackActions";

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

describe("clearRackCardsInStore", () => {
  it("removes all cards on the target rack including pinned cards and leaves other racks untouched", () => {
    const store = makeStore();
    const next = clearRackCardsInStore(store, "rack-2");
    expect(next.racks).toBe(store.racks);
    expect(next.activeRackId).toBe("rack-2");
    expect(next.cards.map((c) => c.id)).toEqual(["c1"]);
  });

  it("removes only capturedIds on the target rack so cards added mid-animation survive", () => {
    const store = makeStore();
    const newlyAdded: CardItem = {
      id: "c4-new",
      rackId: "rack-2",
      kind: "text",
      title: "新卡片",
      content: "fresh",
      clipStyle: "wood",
      pinned: false,
      order: 2,
      createdAt: 4,
    };
    const withNew: RackStore = { ...store, cards: [...store.cards, newlyAdded] };
    const capturedIds = new Set(["c2", "c3", "c1"]);
    const next = clearRackCardsInStore(withNew, "rack-2", capturedIds);
    expect(next.cards.map((c) => c.id)).toEqual(["c1", "c4-new"]);
  });

  it("is a no-op when the target rack has zero matching cards", () => {
    const store = makeStore();
    expect(clearRackCardsInStore(store, "rack-3")).toBe(store);
    expect(clearRackCardsInStore(store, "rack-2", new Set(["non-existent"]))).toBe(store);
  });
});

describe("collectExclusiveMediaToDelete", () => {
  it("dedupes exclusive images and managed files while preserving shared media", () => {
    const removed: CardItem[] = [
      {
        id: "r1",
        rackId: "rack-2",
        kind: "image",
        title: "独享图1",
        content: "",
        imageFile: "exclusive-a.png",
        createdAt: 1,
      },
      {
        id: "r2",
        rackId: "rack-2",
        kind: "image",
        title: "独享图1重复",
        content: "",
        imageFile: "exclusive-a.png",
        createdAt: 2,
      },
      {
        id: "r3",
        rackId: "rack-2",
        kind: "image",
        title: "共享图",
        content: "",
        imageFile: "shared.png",
        createdAt: 3,
      },
      {
        id: "r4",
        rackId: "rack-2",
        kind: "file",
        title: "托管文件1",
        content: "",
        filePath: "/managed/a.pdf",
        storageMode: "managed",
        createdAt: 4,
      },
      {
        id: "r5",
        rackId: "rack-2",
        kind: "file",
        title: "托管文件1重复",
        content: "",
        filePath: "/managed/a.pdf",
        storageMode: "managed",
        createdAt: 5,
      },
      {
        id: "r6",
        rackId: "rack-2",
        kind: "file",
        title: "共享托管文件",
        content: "",
        filePath: "/managed/shared.pdf",
        storageMode: "managed",
        createdAt: 6,
      },
    ];
    const kept: CardItem[] = [
      {
        id: "k1",
        rackId: "rack-1",
        kind: "image",
        title: "保留共享图",
        content: "",
        imageFile: "shared.png",
        createdAt: 10,
      },
      {
        id: "k2",
        rackId: "rack-1",
        kind: "file",
        title: "保留共享托管文件",
        content: "",
        filePath: "/managed/shared.pdf",
        storageMode: "managed",
        createdAt: 11,
      },
    ];

    expect(collectExclusiveMediaToDelete(removed, kept)).toEqual({
      images: ["exclusive-a.png"],
      managedFiles: ["/managed/a.pdf"],
    });
  });

  it("never includes reference files or folder paths", () => {
    const removed: CardItem[] = [
      {
        id: "ref-1",
        rackId: "rack-2",
        kind: "file",
        title: "引用文件",
        content: "",
        filePath: "C:/docs/report.docx",
        storageMode: "reference",
        createdAt: 1,
      },
      {
        id: "ref-2",
        rackId: "rack-2",
        kind: "file",
        title: "未标记存储模式",
        content: "",
        filePath: "C:/docs/notes.txt",
        createdAt: 2,
      },
      {
        id: "dir-1",
        rackId: "rack-2",
        kind: "folder",
        title: "项目目录",
        content: "",
        filePath: "C:/projects/clipline",
        storageMode: "reference",
        createdAt: 3,
      },
    ];

    expect(collectExclusiveMediaToDelete(removed, [])).toEqual({
      images: [],
      managedFiles: [],
    });
  });
});

describe("restoreClearedCardsInStore", () => {
  it("restores cleared cards in their original relative order and leaves other racks untouched", () => {
    const original = makeStore();
    const cleared = clearRackCardsInStore(original, "rack-2");
    const removed = original.cards.filter((c) => c.rackId === "rack-2");
    const orderIds = removed.map((c) => c.id);

    const restored = restoreClearedCardsInStore(cleared, "rack-2", removed, orderIds);
    expect(restored.cards.filter((c) => c.rackId === "rack-1").map((c) => c.id)).toEqual(["c1"]);
    expect(restored.cards.filter((c) => c.rackId === "rack-2").map((c) => c.id)).toEqual([
      "c2",
      "c3",
    ]);
    expect(restored.cards.find((c) => c.id === "c2")?.pinned).toBe(true);
  });

  it("demotes restored pinned card if the rack gained a new pinned card during the undo window", () => {
    const original = makeStore();
    const cleared = clearRackCardsInStore(original, "rack-2");
    const removed = original.cards.filter((c) => c.rackId === "rack-2");
    const orderIds = removed.map((c) => c.id);

    const newPinned: CardItem = {
      id: "c-new-pin",
      rackId: "rack-2",
      kind: "text",
      title: "新固定",
      content: "new",
      clipStyle: "wood",
      pinned: true,
      createdAt: 100,
    };
    const withNewPin: RackStore = {
      ...cleared,
      cards: [...cleared.cards, newPinned],
    };

    const restored = restoreClearedCardsInStore(withNewPin, "rack-2", removed, orderIds);
    const rack2 = restored.cards.filter((c) => c.rackId === "rack-2");
    expect(rack2.filter((c) => c.pinned).map((c) => c.id)).toEqual(["c-new-pin"]);
    expect(rack2.map((c) => c.id)).toEqual(["c-new-pin", "c2", "c3"]);
  });

  it("skips duplicate IDs already present in the store", () => {
    const original = makeStore();
    const removed = original.cards.filter((c) => c.rackId === "rack-2");
    const partial: RackStore = {
      ...original,
      cards: original.cards.filter((c) => c.id !== "c3"),
    };

    const restored = restoreClearedCardsInStore(partial, "rack-2", removed, ["c2", "c3"]);
    const rack2Ids = restored.cards.filter((c) => c.rackId === "rack-2").map((c) => c.id);
    expect(rack2Ids).toEqual(["c2", "c3"]);
  });

  it("returns prev unchanged when target rack no longer exists", () => {
    const original = makeStore();
    const withoutRack2: RackStore = {
      ...original,
      activeRackId: "rack-1",
      racks: original.racks.filter((r) => r.id !== "rack-2"),
      cards: original.cards.filter((c) => c.rackId !== "rack-2"),
    };
    const removed = original.cards.filter((c) => c.rackId === "rack-2");

    expect(restoreClearedCardsInStore(withoutRack2, "rack-2", removed, ["c2", "c3"])).toBe(
      withoutRack2
    );
  });
});

describe("restoreDeletedRackInStore", () => {
  it("restores deleted rack at beginning, middle, and end indices preserving properties and cards", () => {
    const original = makeStore();
    const rack2 = { ...original.racks[1], boundApps: ["code.exe"] };
    const removedCards = original.cards.filter((c) => c.rackId === "rack-2");
    const orderIds = removedCards.map((c) => c.id);
    const deleted = removeRackFromStore(original, "rack-2", "delete");

    // Middle (index 1)
    const mid = restoreDeletedRackInStore(deleted, rack2, 1, removedCards, orderIds);
    expect(mid.racks.map((r) => r.id)).toEqual(["rack-1", "rack-2", "rack-3"]);
    expect(mid.racks[1]).toEqual(rack2);
    expect(mid.cards.filter((c) => c.rackId === "rack-2").map((c) => c.id)).toEqual(["c2", "c3"]);
    expect(mid.cards.find((c) => c.id === "c2")?.pinned).toBe(true);
    expect(mid.cards.filter((c) => c.rackId === "rack-1").map((c) => c.id)).toEqual(["c1"]);

    // Beginning (clamped below 0 -> 0)
    const start = restoreDeletedRackInStore(deleted, rack2, -2, removedCards, orderIds);
    expect(start.racks.map((r) => r.id)).toEqual(["rack-2", "rack-1", "rack-3"]);

    // End (clamped past length -> end)
    const end = restoreDeletedRackInStore(deleted, rack2, 99, removedCards, orderIds);
    expect(end.racks.map((r) => r.id)).toEqual(["rack-1", "rack-3", "rack-2"]);
  });

  it("restores a 0-card empty rack without altering existing cards", () => {
    const original = makeStore();
    const rack3 = original.racks[2];
    const deleted = removeRackFromStore(original, "rack-3", "delete");

    const restored = restoreDeletedRackInStore(deleted, rack3, 2, []);
    expect(restored.racks.map((r) => r.id)).toEqual(["rack-1", "rack-2", "rack-3"]);
    expect(restored.cards).toEqual(original.cards);
  });

  it("does not duplicate an existing rack ID or card ID and enforces single-pin invariant", () => {
    const original = makeStore();
    const rack2 = original.racks[1];
    const dupCard: CardItem = {
      id: "c-extra-pin",
      rackId: "rack-2",
      kind: "text",
      title: "额外固定",
      content: "dup",
      pinned: true,
      createdAt: 99,
    };

    const restored = restoreDeletedRackInStore(
      original,
      rack2,
      0,
      [original.cards[1], dupCard],
      ["c2", "c-extra-pin"]
    );
    expect(restored.racks.map((r) => r.id)).toEqual(["rack-1", "rack-2", "rack-3"]);
    const rack2Cards = restored.cards.filter((c) => c.rackId === "rack-2");
    expect(rack2Cards.map((c) => c.id)).toEqual(["c2", "c-extra-pin", "c3"]);
    expect(rack2Cards.filter((c) => c.pinned).map((c) => c.id)).toEqual(["c2"]);
  });
});
