import type { CardItem, CardKind, ClipboardHistoryItem } from "../types";

const FRECENCY_STORAGE_KEY = "clipline_frecency_v1";
const MAX_FRECENCY_ENTRIES = 300;
const CJK_RE = /[\u4e00-\u9fff]/;
const EXT_TOKEN_RE = /^\.[a-z0-9]{1,8}$/i;
const ASCII_ALNUM_RE = /^[a-z0-9_-]+$/i;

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

// Phrase-level polyphone / brand / proper-noun corrections (checked longest-first at each index).
const POLYPHONE_PHRASES: ReadonlyArray<readonly [string, string]> = [
  ["重庆银行", "cqyh"],
  ["阿里巴巴", "albb"],
  ["银行卡", "yhk"],
  ["银行", "yh"],
  ["行长", "hz"],
  ["同行", "th"],
  ["央行", "yh"],
  ["支行", "zh"],
  ["分行", "fh"],
  ["总行", "zh"],
  ["建行", "jh"],
  ["工行", "gh"],
  ["农行", "nh"],
  ["招行", "zh"],
  ["中行", "zh"],
  ["交行", "jh"],
  ["单行", "dh"],
  ["换行", "hh"],
  ["行业", "hy"],
  ["行动", "xd"],
  ["行程", "xc"],
  ["行政", "xz"],
  ["重庆", "cq"],
  ["重新", "cx"],
  ["重复", "cf"],
  ["重启", "cq"],
  ["重命名", "cmm"],
  ["重做", "cz"],
  ["重置", "cz"],
  ["重试", "cs"],
  ["重量", "zl"],
  ["重要", "zy"],
  ["重点", "zd"],
  ["重视", "zs"],
  ["权重", "qz"],
  ["严重", "yz"],
  ["长安", "ca"],
  ["长度", "cd"],
  ["长期", "cq"],
  ["长按", "ca"],
  ["成长", "cz"],
  ["音乐", "yy"],
  ["快乐", "kl"],
  ["娱乐", "yl"],
  ["乐队", "yd"],
  ["乐器", "yq"],
  ["厦门", "xm"],
  ["处理", "cl"],
  ["处罚", "cf"],
  ["处置", "cz"],
  ["处方", "cf"],
  ["到处", "dc"],
  ["下载", "xz"],
  ["加载", "jz"],
  ["转载", "zz"],
  ["卸载", "xz"],
  ["调整", "tz"],
  ["调试", "ts"],
  ["调优", "ty"],
  ["调节", "tj"],
  ["调配", "tp"],
  ["调查", "dc"],
  ["调研", "dy"],
  ["调用", "dy"],
  ["调度", "dd"],
  ["回调", "hd"],
  ["音调", "yd"],
  ["声调", "sd"],
  ["单调", "dd"],
  ["查询", "cx"],
  ["查看", "ck"],
  ["查找", "cz"],
  ["检查", "jc"],
  ["排查", "pc"],
  ["审查", "sc"],
  ["复查", "fc"],
  ["核查", "hc"],
  ["查重", "cc"],
  ["朝阳", "cy"],
  ["朝向", "cx"],
  ["会计", "kj"],
  ["便宜", "py"],
  ["方便", "fb"],
  ["单据", "dj"],
  ["菜单", "cd"],
  ["表单", "bd"],
  ["清单", "qd"],
  ["订单", "dd"],
  ["账单", "zd"],
];

// Single-character overrides for frequent polyphones where GB2312 collator ordering is inaccurate.
const POLYPHONE_CHAR_OVERRIDES: Readonly<Record<string, string>> = {
  查: "c",
  重: "z",
  行: "x",
  长: "c",
  乐: "l",
  调: "t",
  载: "z",
  处: "c",
  厦: "x",
  阿: "a",
  里: "l",
};

const PHRASE_INDEX = new Map<string, Array<readonly [string, string]>>();
for (const entry of POLYPHONE_PHRASES) {
  const first = entry[0][0];
  let bucket = PHRASE_INDEX.get(first);
  if (!bucket) {
    bucket = [];
    PHRASE_INDEX.set(first, bucket);
  }
  bucket.push(entry);
}
for (const bucket of PHRASE_INDEX.values()) {
  bucket.sort((a, b) => b[0].length - a[0].length);
}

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

export function hasChineseChars(text: string): boolean {
  return CJK_RE.test(text);
}

export function charToPinyinInitial(ch: string): string {
  const code = ch.charCodeAt(0);
  if (code < 0x4e00 || code > 0x9fff) {
    return ch.toLowerCase();
  }
  const override = POLYPHONE_CHAR_OVERRIDES[ch];
  if (override !== undefined) return override;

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
    const bucket = PHRASE_INDEX.get(ch);
    if (bucket) {
      let matched = false;
      for (let b = 0; b < bucket.length; b++) {
        const [phrase, initials] = bucket[b];
        if (text.startsWith(phrase, i)) {
          out += initials;
          i += phrase.length - 1;
          matched = true;
          break;
        }
      }
      if (matched) continue;
    }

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

export interface QueryClassification {
  hasChinese: boolean;
  hasAsciiOrPinyin: boolean;
  hasExtension: boolean;
  hasTypeFilter: boolean;
  isMultiWord: boolean;
  isClipboardQuery: boolean;
}

export interface ParsedSearchQuery {
  raw: string;
  normalized: string;
  tokens: string[];
  tokenHasChinese: boolean[];
  kinds: CardKind[];
  pinnedOnly: boolean;
  clipboardOnly: boolean;
  classification: QueryClassification;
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
  const normalized = raw.trim().toLowerCase();
  const parts = normalized ? normalized.split(/\s+/).filter(Boolean) : [];
  const tokens: string[] = [];
  const tokenHasChinese: boolean[] = [];
  const kinds: CardKind[] = [];
  let pinnedOnly = false;
  let clipboardOnly = false;
  let hasChinese = false;
  let hasAsciiOrPinyin = false;
  let hasExtension = false;

  for (const part of parts) {
    if (part in FILTER_ALIAS_KIND) {
      const k = FILTER_ALIAS_KIND[part];
      if (!kinds.includes(k)) kinds.push(k);
    } else if (part === "@pin" || part === "@置顶") {
      pinnedOnly = true;
    } else if (part === "@clip" || part === "@history" || part === "@剪贴板") {
      clipboardOnly = true;
    } else {
      const isZh = hasChineseChars(part);
      if (isZh) hasChinese = true;
      else if (EXT_TOKEN_RE.test(part)) hasExtension = true;
      else if (ASCII_ALNUM_RE.test(part)) hasAsciiOrPinyin = true;
      tokens.push(part);
      tokenHasChinese.push(isZh);
    }
  }

  return {
    raw,
    normalized,
    tokens,
    tokenHasChinese,
    kinds,
    pinnedOnly,
    clipboardOnly,
    classification: {
      hasChinese,
      hasAsciiOrPinyin,
      hasExtension,
      hasTypeFilter: kinds.length > 0 || pinnedOnly,
      isMultiWord: tokens.length > 1,
      isClipboardQuery: clipboardOnly,
    },
  };
}

let frecencyCache: FrecencyMap | null = null;
let frecencyVersion = 0;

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
  frecencyVersion += 1;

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
  frecencyVersion += 1;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(FRECENCY_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

interface IncrementalSearchCache {
  cardsRef: CardItem[];
  racksRef: Record<string, string> | undefined;
  filterKey: string;
  prevQuery: string;
  prevResult: CardItem[];
  frecencyVersion: number;
}

let incrementalCache: IncrementalSearchCache | null = null;
let lastCandidatePoolSize = 0;

export function resetIncrementalSearchCache(): void {
  incrementalCache = null;
  lastCandidatePoolSize = 0;
}

/** Diagnostic helper used by unit tests to confirm incremental candidate narrowing fired. */
export function getLastSearchCandidateCount(): number {
  return lastCandidatePoolSize;
}

function makeFilterKey(parsed: ParsedSearchQuery): string {
  const sortedKinds =
    parsed.kinds.length > 1 ? [...parsed.kinds].sort().join(",") : parsed.kinds[0] ?? "";
  return `${sortedKinds}|${parsed.pinnedOnly ? 1 : 0}|${parsed.clipboardOnly ? 1 : 0}`;
}

export function filterAndRankCards(
  cards: CardItem[],
  rawQuery: string,
  rackNamesById?: Record<string, string>,
  now = Date.now()
): CardItem[] {
  const parsed = parseSearchQuery(rawQuery);
  if (parsed.clipboardOnly) {
    lastCandidatePoolSize = 0;
    return [];
  }
  if (parsed.tokens.length === 0 && parsed.kinds.length === 0 && !parsed.pinnedOnly) {
    lastCandidatePoolSize = cards.length;
    resetIncrementalSearchCache();
    return cards;
  }

  const filterKey = makeFilterKey(parsed);
  const canNarrow =
    incrementalCache !== null &&
    incrementalCache.cardsRef === cards &&
    incrementalCache.racksRef === rackNamesById &&
    incrementalCache.filterKey === filterKey &&
    incrementalCache.prevQuery.length > 0 &&
    parsed.normalized.startsWith(incrementalCache.prevQuery);

  // If the normalized query is identical and frecency didn't change, return previous result.
  if (
    canNarrow &&
    incrementalCache !== null &&
    parsed.normalized === incrementalCache.prevQuery &&
    incrementalCache.frecencyVersion === frecencyVersion
  ) {
    lastCandidatePoolSize = incrementalCache.prevResult.length;
    return incrementalCache.prevResult;
  }

  const candidatePool = canNarrow && incrementalCache ? incrementalCache.prevResult : cards;
  lastCandidatePoolSize = candidatePool.length;

  // Precompute rack-name lowercase & pinyin initials once per rack.
  const rackLowerCache = new Map<string, string>();
  const rackInitialsCache = new Map<string, string>();
  const getRackLower = (rackId: string): string => {
    let val = rackLowerCache.get(rackId);
    if (val === undefined) {
      val = (rackNamesById?.[rackId] ?? "").toLowerCase();
      rackLowerCache.set(rackId, val);
    }
    return val;
  };
  const getRackInitials = (rackId: string): string => {
    let val = rackInitialsCache.get(rackId);
    if (val === undefined) {
      val = toPinyinInitials(rackNamesById?.[rackId] ?? "");
      rackInitialsCache.set(rackId, val);
    }
    return val;
  };

  const hasAnyAsciiToken = parsed.tokenHasChinese.some((isZh) => !isZh);
  const scored: Array<{ card: CardItem; score: number; index: number }> = [];

  for (let i = 0; i < candidatePool.length; i++) {
    const card = candidatePool[i];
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
    // Lazily populated ONLY when title did not match a token.
    let contentLower: string | null = null;
    let urlLower: string | null = null;
    let pathLower: string | null = null;
    let extLower: string | null = null;
    let rackLower: string | null = null;

    // Lazily populated ONLY when a non-Chinese token misses literal matching.
    let titleInitials: string | null = null;
    let contentInitials: string | null = null;

    let allMatched = true;
    let score = 0;

    for (let t = 0; t < parsed.tokens.length; t++) {
      const token = parsed.tokens[t];
      if (titleLower === token) {
        score += 100;
        continue;
      }
      if (titleLower.startsWith(token)) {
        score += 65;
        continue;
      }
      if (titleLower.includes(token)) {
        score += 45;
        continue;
      }

      if (contentLower === null) contentLower = card.content.toLowerCase();
      if (contentLower.includes(token)) {
        score += 22;
        continue;
      }
      if (urlLower === null) urlLower = (card.url ?? "").toLowerCase();
      if (urlLower.includes(token)) {
        score += 22;
        continue;
      }
      if (pathLower === null) pathLower = (card.filePath ?? "").toLowerCase();
      if (pathLower.includes(token)) {
        score += 22;
        continue;
      }
      if (extLower === null) extLower = (card.fileExt ?? "").toLowerCase();
      if (extLower.includes(token)) {
        score += 22;
        continue;
      }
      if (rackLower === null) rackLower = getRackLower(card.rackId);
      if (rackLower.includes(token)) {
        score += 22;
        continue;
      }

      // Skip pinyin matching completely when the token contains Chinese characters.
      if (!hasAnyAsciiToken || parsed.tokenHasChinese[t]) {
        allMatched = false;
        break;
      }

      if (titleInitials === null) titleInitials = toPinyinInitials(card.title);
      if (titleInitials.includes(token)) {
        score += 36;
        continue;
      }
      if (getRackInitials(card.rackId).includes(token)) {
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

    if (!allMatched) continue;
    score += (card.pinned ? 10 : 0) + getFrecencyScore(card.id, now);
    scored.push({ card, score, index: i });
  }

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  const result = scored.map((item) => item.card);

  incrementalCache = {
    cardsRef: cards,
    racksRef: rackNamesById,
    filterKey,
    prevQuery: parsed.normalized,
    prevResult: result,
    frecencyVersion,
  };

  return result;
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
    for (let t = 0; t < parsed.tokens.length; t++) {
      const token = parsed.tokens[t];
      if (text.includes(token)) continue;
      if (parsed.tokenHasChinese[t]) return false;
      if (initials === null) initials = toPinyinInitials(item.preview);
      if (!initials.includes(token)) return false;
    }
    return true;
  });
}
