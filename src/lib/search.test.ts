import { beforeEach, describe, expect, it } from "vitest";
import type { CardItem, ClipboardHistoryItem } from "../types";
import {
  clearFrecencyCacheForTests,
  filterAndRankCards,
  filterClipboardHistory,
  parseSearchQuery,
  recordCardUsage,
  toPinyinInitials,
} from "./search";

const SAMPLE_CARDS: CardItem[] = [
  {
    id: "c1",
    rackId: "common",
    kind: "text",
    title: "收货地址",
    content: "上海市静安区南京西路 1266 号",
    pinned: true,
    createdAt: 1000,
  },
  {
    id: "c2",
    rackId: "work",
    kind: "text",
    title: "开票抬头",
    content: "轻纸创意设计工作室 税号 91310106",
    pinned: false,
    createdAt: 2000,
  },
  {
    id: "c3",
    rackId: "images",
    kind: "image",
    title: "产品架构图",
    content: "",
    imageFile: "arch.png",
    pinned: false,
    createdAt: 3000,
  },
  {
    id: "c4",
    rackId: "work",
    kind: "link",
    title: "GitHub 仓库",
    content: "ClipLine 源码",
    url: "https://github.com/Sky-scrape/ClipLine",
    pinned: false,
    createdAt: 4000,
  },
];

describe("search engine", () => {
  beforeEach(() => {
    clearFrecencyCacheForTests();
  });

  it("extracts Chinese pinyin initials and preserves ASCII alphanumerics", () => {
    expect(toPinyinInitials("收货地址")).toBe("shdz");
    expect(toPinyinInitials("开票抬头")).toBe("kptt");
    expect(toPinyinInitials("GitHub 仓库")).toBe("githubck");
  });

  it("parses type prefix filters and multi-token queries", () => {
    const parsed = parseSearchQuery("@img @pin 架构 图");
    expect(parsed.kinds).toEqual(["image"]);
    expect(parsed.pinnedOnly).toBe(true);
    expect(parsed.tokens).toEqual(["架构", "图"]);
  });

  it("matches cards by pinyin initials and multi-token AND", () => {
    const res1 = filterAndRankCards(SAMPLE_CARDS, "shdz");
    expect(res1.map((c) => c.id)).toEqual(["c1"]);

    const res2 = filterAndRankCards(SAMPLE_CARDS, "kp 9131");
    expect(res2.map((c) => c.id)).toEqual(["c2"]);

    const res3 = filterAndRankCards(SAMPLE_CARDS, "@img jgt");
    expect(res3.map((c) => c.id)).toEqual(["c3"]);
  });

  it("boosts frequently and recently used cards via Frecency", () => {
    const now = 1_700_000_000_000;
    recordCardUsage("c2", now);
    recordCardUsage("c2", now);
    recordCardUsage("c2", now);

    // Both c1 and c2 are @text; c2 has strong frecency boost over c1's pin
    const res = filterAndRankCards(SAMPLE_CARDS, "@text", undefined, now);
    expect(res[0].id).toBe("c2");
  });

  it("filters clipboard history items with pinyin and @clip", () => {
    const history: ClipboardHistoryItem[] = [
      { id: "h1", kind: "text", preview: "会议纪要总结", text: "会议纪要总结", createdAt: 10 },
      { id: "h2", kind: "image", preview: "图片 1200×800", createdAt: 20 },
    ];
    expect(filterClipboardHistory(history, "@clip hyjy").map((h) => h.id)).toEqual(["h1"]);
    expect(filterClipboardHistory(history, "@img").map((h) => h.id)).toEqual(["h2"]);
  });
});
