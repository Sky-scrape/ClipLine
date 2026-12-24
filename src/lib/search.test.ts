import { beforeEach, describe, expect, it } from "vitest";
import type { CardItem, ClipboardHistoryItem } from "../types";
import {
  clearFrecencyCacheForTests,
  filterAndRankCards,
  filterClipboardHistory,
  getLastSearchCandidateCount,
  hasChineseChars,
  parseSearchQuery,
  recordCardUsage,
  resetIncrementalSearchCache,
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
  {
    id: "c5",
    rackId: "work",
    kind: "text",
    title: "重庆银行对公账户",
    content: "长安分行行长电话与下载链接",
    pinned: false,
    createdAt: 5000,
  },
];

describe("search engine", () => {
  beforeEach(() => {
    clearFrecencyCacheForTests();
    resetIncrementalSearchCache();
  });

  it("extracts Chinese pinyin initials and preserves ASCII alphanumerics", () => {
    expect(toPinyinInitials("收货地址")).toBe("shdz");
    expect(toPinyinInitials("开票抬头")).toBe("kptt");
    expect(toPinyinInitials("GitHub 仓库")).toBe("githubck");
  });

  it("fixes common Chinese polyphone and brand initials", () => {
    expect(toPinyinInitials("银行")).toBe("yh");
    expect(toPinyinInitials("重庆银行")).toBe("cqyh");
    expect(toPinyinInitials("重庆")).toBe("cq");
    expect(toPinyinInitials("长安")).toBe("ca");
    expect(toPinyinInitials("音乐")).toBe("yy");
    expect(toPinyinInitials("厦门")).toBe("xm");
    expect(toPinyinInitials("阿里巴巴")).toBe("albb");
    expect(toPinyinInitials("行长")).toBe("hz");
    expect(toPinyinInitials("重量")).toBe("zl");
    expect(toPinyinInitials("处理")).toBe("cl");
    expect(toPinyinInitials("下载")).toBe("xz");
    expect(toPinyinInitials("调整")).toBe("tz");
    expect(toPinyinInitials("查询")).toBe("cx");
  });

  it("classifies query types accurately and marks Chinese tokens", () => {
    const parsed = parseSearchQuery("@img @pin 架构 .png");
    expect(parsed.kinds).toEqual(["image"]);
    expect(parsed.pinnedOnly).toBe(true);
    expect(parsed.tokens).toEqual(["架构", ".png"]);
    expect(parsed.tokenHasChinese).toEqual([true, false]);
    expect(parsed.classification.hasChinese).toBe(true);
    expect(parsed.classification.hasExtension).toBe(true);
    expect(parsed.classification.hasTypeFilter).toBe(true);
    expect(parsed.classification.isMultiWord).toBe(true);
    expect(hasChineseChars("银行")).toBe(true);
    expect(hasChineseChars("cqyh")).toBe(false);
  });

  it("matches cards by pinyin initials, polyphones, and multi-token AND", () => {
    expect(filterAndRankCards(SAMPLE_CARDS, "shdz").map((c) => c.id)).toEqual(["c1"]);
    expect(filterAndRankCards(SAMPLE_CARDS, "kp 9131").map((c) => c.id)).toEqual(["c2"]);
    expect(filterAndRankCards(SAMPLE_CARDS, "@img jgt").map((c) => c.id)).toEqual(["c3"]);
    expect(filterAndRankCards(SAMPLE_CARDS, "cqyh").map((c) => c.id)).toEqual(["c5"]);
    expect(filterAndRankCards(SAMPLE_CARDS, "ca hz xz").map((c) => c.id)).toEqual(["c5"]);
  });

  it("skips pinyin branch for Chinese queries and returns only literal matches", () => {
    const res = filterAndRankCards(SAMPLE_CARDS, "收货");
    expect(res.map((c) => c.id)).toEqual(["c1"]);

    const miss = filterAndRankCards(SAMPLE_CARDS, "不存在的中文");
    expect(miss).toEqual([]);
  });

  it("narrows candidate pool incrementally when appending characters and resets on deletion", () => {
    const first = filterAndRankCards(SAMPLE_CARDS, "c");
    expect(first.length).toBeGreaterThan(1);
    expect(getLastSearchCandidateCount()).toBe(SAMPLE_CARDS.length);

    const second = filterAndRankCards(SAMPLE_CARDS, "cq");
    expect(second.map((c) => c.id)).toEqual(["c5"]);
    expect(getLastSearchCandidateCount()).toBe(first.length);

    const third = filterAndRankCards(SAMPLE_CARDS, "cqy");
    expect(third.map((c) => c.id)).toEqual(["c5"]);
    expect(getLastSearchCandidateCount()).toBe(1);

    // Deleting characters resets cleanly to full pool
    const afterDelete = filterAndRankCards(SAMPLE_CARDS, "s");
    expect(afterDelete.map((c) => c.id)).toContain("c1");
    expect(getLastSearchCandidateCount()).toBe(SAMPLE_CARDS.length);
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

  it("filters clipboard history items with pinyin, Chinese, and @clip", () => {
    const history: ClipboardHistoryItem[] = [
      { id: "h1", kind: "text", preview: "重庆银行对账单", text: "重庆银行对账单", createdAt: 10 },
      { id: "h2", kind: "image", preview: "图片 1200×800", createdAt: 20 },
    ];
    expect(filterClipboardHistory(history, "@clip cqyh").map((h) => h.id)).toEqual(["h1"]);
    expect(filterClipboardHistory(history, "@clip 银行").map((h) => h.id)).toEqual(["h1"]);
    expect(filterClipboardHistory(history, "@img").map((h) => h.id)).toEqual(["h2"]);
  });
});
