import type { CardItem, CardKind, ClipboardHistoryItem } from "../types";

const FRECENCY_STORAGE_KEY = "clipline_frecency_v1";
const MAX_FRECENCY_ENTRIES = 300;

interface FrecencyRecord {
  count: number;
  lastUsedAt: number;
}

type FrecencyMap = Record<string, FrecencyRecord>;

// GB2312 Pinyin initial boundaries (excluding i, u, v which are not valid Mandarin initials)
const PINYIN_BOUNDARIES: ReadonlyArray<readonly [string, string]> = [
  ["a", "阿"],
  ["b", "芭"],
  ["c", "擦"],
  ["d", "搭"],
  ["e", "蛾"],
  ["f", "发"],
  ["g", "噶"],
  ["h", "哈"],
  ["j", "击"],
  ["k", "喀"],
  ["l", "垃"],
  ["m", "妈"],
  ["n", "拿"],
  ["o", "哦"],
  ["p", "啪"],
  ["q", "期"],
  ["r", "然"],
  ["s", "撒"],
  ["t", "塌"],
  ["w", "挖"],
  ["x", "昔"],
  ["y", "压"],
  ["z", "匝"],
];

let zhCollator: Intl.Collator | null = null;
const charInitialCache = new Map<string, string>();

function getZhCollator(): Intl.Collator | null {
  if (zhCollator) return zhCollator;
  try {
    zhCollator = new Intl.Collator("zh-Hans-CN", { sensitivity: "base" });
    return zhCollator;
  } catch {
    return null;
  }
}

export function charToPinyinInitial(ch: string): string {
  const code = ch.charCodeAt(0);
  if (code < 0x4e00 || code > 0x9fff) {
    return ch.toLowerCase();
  }
  const cached = charInitialCache.get(ch);
  if (cached !== undefined) return cached;

  const collator = getZhCollator();
  if (!collator) {
    charInitialCache.set(ch, "");
    return "";
  }

  let lo = 0;
  let hi = PINYIN_BOUNDARIES.length - 1;
  let result = "";
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cmp = collator.compare(ch, PINYIN_BOUNDARIES[mid][1]);
    if (cmp >= 0) {
      result = PINYIN_BOUNDARIES[mid][0];
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  charInitialCache.set(ch, result);
  return result;
}

export function toPinyinInitials(text: string): string {
  if (!text) return "";
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const code = ch.charCodeAt(0);
    if (code >= 0x4e00 && code <= 0x9fff) {
      out += charToPinyinInitial(ch);
    } else if (
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122)
    ) {
      out += ch.toLowerCase();
    }
  }
  return out;
}

export interface ParsedSearchQuery {
  raw: string;
  tokens: string[];
  kinds: CardKind[];
  pinnedOnly: boolean;
  clipboardOnly: boolean;
}

const FILTER_ALIAS_KIND: Record<string, CardKind> = {
  "@img": "image",
  "@image": "image",
  "@pic": "image",
  "@图片": "image",
  "@file": "file",
  "@文件": "file",
  "@folder": "folder",
  "@dir": "folder",
  "@文件夹": "folder",
  "@link": "link",
  "@url": "link",
  "@链接": "link",
  "@text": "text",
  "@txt": "text",
  "@文本": "text",
};

export function parseSearchQuery(raw: string): ParsedSearchQuery {
  const parts = raw.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const tokens: string[] = [];
  const kinds: CardKind[] = [];
  let pinnedOnly = false;
  let clipboardOnly = false;

  for (const part of parts) {
    if (part in FILTER_ALIAS_KIND) {
      const k = FILTER_ALIAS_KIND[part];
      if (!kinds.includes(k)) kinds.push(k);
    } else if (part === "@pin" || part === "@置顶") {
      pinnedOnly = true;
    } else if (part === "@clip" || part === "@history" || part === "@剪贴板") {
      clipboardOnly = true;
    } else {
      tokens.push(part);
    }
  }

  return { raw, tokens, kinds, pinnedOnly, clipboardOnly };
}

let frecencyCache: FrecencyMap | null = null;

function loadFrecencyMap(): FrecencyMap {
  if (frecencyCache) return frecencyCache;
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(FRECENCY_STORAGE_KEY);
      if (raw) {
        frecencyCache = JSON.parse(raw) as FrecencyMap;
        return frecencyCache;
      }
    }
  } catch {
    // ignore storage errors
  }
  frecencyCache = {};
  return frecencyCache;
}

export function recordCardUsage(cardId: string, now = Date.now()): void {
  if (!cardId) return;
  const map = loadFrecencyMap();
  const prev = map[cardId];
  map[cardId] = {
    count: (prev?.count ?? 0) + 1,
    lastUsedAt: now,
  };

  // Prune least recently used if over cap
  const keys = Object.keys(map);
  if (keys.length > MAX_FRECENCY_ENTRIES) {
    keys
      .sort((a, b) => (map[a]?.lastUsedAt ?? 0) - (map[b]?.lastUsedAt ?? 0))
      .slice(0, keys.length - MAX_FRECENCY_ENTRIES)
      .forEach((k) => {
        delete map[k];
      });
  }

  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(FRECENCY_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // ignore quota errors
  }
}

export function getFrecencyScore(cardId: string, now = Date.now()): number {
  const rec = loadFrecencyMap()[cardId];
  if (!rec) return 0;
  const ageHours = Math.max(0, (now - rec.lastUsedAt) / 3_600_000);
  const decay = 1 / (1 + ageHours / 48);
  return Math.min(25, rec.count * 4 * decay);
}

export function clearFrecencyCacheForTests(): void {
  frecencyCache = {};
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(FRECENCY_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export function filterAndRankCards(
  cards: CardItem[],
  rawQuery: string,
  rackNamesById?: Record<string, string>,
  now = Date.now()
): CardItem[] {
  const parsed = parseSearchQuery(rawQuery);
  if (parsed.clipboardOnly) return [];
  if (parsed.tokens.length === 0 && parsed.kinds.length === 0 && !parsed.pinnedOnly) {
    return cards;
  }

  const scored: Array<{ card: CardItem; score: number; index: number }> = [];

  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    if (parsed.pinnedOnly && !card.pinned) continue;
    if (parsed.kinds.length > 0 && !parsed.kinds.includes(card.kind)) continue;

    if (parsed.tokens.length === 0) {
      scored.push({
        card,
        score: (card.pinned ? 10 : 0) + getFrecencyScore(card.id, now),
        index: i,
      });
      continue;
    }

    const titleLower = card.title.toLowerCase();
    const contentLower = card.content.toLowerCase();
    const urlLower = (card.url ?? "").toLowerCase();
    const pathLower = (card.filePath ?? "").toLowerCase();
    const extLower = (card.fileExt ?? "").toLowerCase();
    const rackLower = (rackNamesById?.[card.rackId] ?? "").toLowerCase();

    let titleInitials: string | null = null;
    let contentInitials: string | null = null;
    let rackInitials: string | null = null;

    let allMatched = true;
    let score = 0;

    for (const token of parsed.tokens) {
      if (titleLower === token) {
        score += 100;
      } else if (titleLower.startsWith(token)) {
        score += 65;
      } else if (titleLower.includes(token)) {
        score += 45;
      } else if (
        contentLower.includes(token) ||
        urlLower.includes(token) ||
        pathLower.includes(token) ||
        extLower.includes(token) ||
        rackLower.includes(token)
      ) {
        score += 22;
      } else {
        if (titleInitials === null) titleInitials = toPinyinInitials(card.title);
        if (titleInitials.includes(token)) {
          score += 36;
          continue;
        }
        if (rackInitials === null) {
          rackInitials = toPinyinInitials(rackNamesById?.[card.rackId] ?? "");
        }
        if (rackInitials.includes(token)) {
          score += 20;
          continue;
        }
        if (contentInitials === null) {
          contentInitials = toPinyinInitials(card.content.slice(0, 120));
        }
        if (contentInitials.includes(token)) {
          score += 15;
          continue;
        }
        allMatched = false;
        break;
      }
    }

    if (!allMatched) continue;
    score += (card.pinned ? 10 : 0) + getFrecencyScore(card.id, now);
    scored.push({ card, score, index: i });
  }

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((item) => item.card);
}

export function filterClipboardHistory(
  items: ClipboardHistoryItem[],
  rawQuery: string
): ClipboardHistoryItem[] {
  const parsed = parseSearchQuery(rawQuery);
  if (parsed.pinnedOnly) return [];
  if (parsed.kinds.length > 0 && !parsed.kinds.some((k) => k === "text" || k === "image")) {
    return [];
  }

  return items.filter((item) => {
    if (parsed.kinds.length > 0 && !parsed.kinds.includes(item.kind)) {
      return false;
    }
    if (parsed.tokens.length === 0) return true;
    const text = `${item.preview} ${item.text ?? ""}`.toLowerCase();
    let initials: string | null = null;
    return parsed.tokens.every((token) => {
      if (text.includes(token)) return true;
      if (initials === null) initials = toPinyinInitials(item.preview);
      return initials.includes(token);
    });
  });
}
