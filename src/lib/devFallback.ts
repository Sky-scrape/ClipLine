import type { UnlistenFn } from "@tauri-apps/api/event";
import type {
  AppSettings,
  ClipboardPayload,
  PickedPathResult,
  RackExpandResult,
  RackStore,
  SavedImageResult,
} from "../types";
import { extractDomain, isValidHttpUrl } from "./pathAndUrl";

const STORAGE_KEY = "clipline_fallback_store_v1";
const IMAGE_MAP_KEY = "clipline_fallback_images_v1";
const SETTINGS_KEY = "clipline_fallback_settings_v1";

export const DEFAULT_SETTINGS: AppSettings = {
  shortcut: "Alt+Space",
  autostart: false,
  autoPaste: true,
  hoverToOpen: true,
  hoverDelayMs: 260,
  collapseDelayMs: 160,
  handlePosition: "center",
  theme: "light",
  soundEnabled: false,
  customDataDir: null,
};

function getFallbackImages(): Record<string, string> {
  try {
    const raw = localStorage.getItem(IMAGE_MAP_KEY);
    if (raw) return JSON.parse(raw) as Record<string, string>;
  } catch {
    // ignore
  }
  return {};
}

function saveFallbackImages(map: Record<string, string>) {
  try {
    localStorage.setItem(IMAGE_MAP_KEY, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

export const devFallback = {
  loadStore(): RackStore {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw) as RackStore;
    } catch {
      // ignore
    }
    const now = Date.now();
    return {
      schemaVersion: 1,
      racks: [
        { id: "common", name: "常用", color: "#C97A4A" },
        { id: "work", name: "工作", color: "#5D7A68" },
        { id: "images", name: "图片", color: "#6E7F96" },
      ],
      cards: [
        {
          id: "seed-1",
          rackId: "common",
          kind: "text",
          title: "收货地址",
          content: "上海市静安区南京西路 1266 号恒隆广场 1 座 1802 室（放前台即可，谢谢）",
          clipStyle: "wood",
          tilt: -0.8,
          pinned: true,
          createdAt: now,
        },
        {
          id: "seed-2",
          rackId: "common",
          kind: "text",
          title: "常用邮箱",
          content: "hello@studio-paper.cn",
          clipStyle: "brass",
          tilt: 0.6,
          pinned: false,
          createdAt: now + 1,
        },
        {
          id: "seed-3",
          rackId: "work",
          kind: "text",
          title: "开票抬头",
          content:
            "名称：轻纸创意设计工作室\n税号：91310106MA1FY88K2X\n开户行：招商银行上海静安支行",
          clipStyle: "wood",
          tilt: -0.4,
          pinned: true,
          createdAt: now + 2,
        },
      ],
      activeRackId: "common",
    };
  },

  saveStore(store: RackStore): void {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  },

  async copyImage(imageFile: string): Promise<void> {
    const dataUrl = getFallbackImages()[imageFile];
    if (!dataUrl) return;
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
  },

  openPath(path: string): void {
    if (isValidHttpUrl(path)) {
      window.open(path, "_blank", "noopener,noreferrer");
      return;
    }
    throw new Error("浏览器预览暂不支持直接打开本地路径");
  },

  async openImage(imageFile: string): Promise<void> {
    const dataUrl = getFallbackImages()[imageFile];
    if (!dataUrl) throw new Error("原图数据不存在");
    const res = await fetch(dataUrl);
    const blobUrl = URL.createObjectURL(await res.blob());
    window.open(blobUrl, "_blank", "noopener,noreferrer");
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  },

  saveDocumentBase64(fileName: string): PickedPathResult {
    const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
    return {
      path: fileName,
      name: fileName.replace(/\.[^.]+$/, ""),
      ext,
    };
  },

  async readClipboard(): Promise<ClipboardPayload> {
    try {
      const text = await navigator.clipboard.readText();
      const trimmed = text.trim();
      if (trimmed) {
        if (isValidHttpUrl(trimmed)) {
          return { kind: "link", text: trimmed, fileName: extractDomain(trimmed) };
        }
        return { kind: "text", text };
      }
    } catch {
      // ignore
    }
    return { kind: "empty" };
  },

  saveImageBase64(dataUrl: string): SavedImageResult {
    const imageFile = `img_${Date.now()}.png`;
    const map = getFallbackImages();
    map[imageFile] = dataUrl;
    saveFallbackImages(map);
    return { imageFile, thumbUrl: dataUrl };
  },

  resolveImageThumbUrls(imageFiles: string[]): Record<string, string> {
    const fallback = getFallbackImages();
    const urls: Record<string, string> = {};
    for (const file of imageFiles) {
      if (fallback[file]) urls[file] = fallback[file];
    }
    return urls;
  },

  deleteImage(imageFile: string): void {
    const map = getFallbackImages();
    delete map[imageFile];
    saveFallbackImages(map);
  },

  setRackExpanded(expanded: boolean): RackExpandResult {
    return expanded
      ? { width: Math.min(1020, Math.max(320, window.innerWidth - 32)), height: 580 }
      : { width: 210, height: 26 };
  },

  listenRackWidthChanged(handler: (width: number) => void): UnlistenFn {
    const onResize = () => handler(Math.min(1020, Math.max(320, window.innerWidth - 32)));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  },

  listenToggleRack(handler: () => void): UnlistenFn {
    const onKey = (e: KeyboardEvent) => {
      // Alt+Space on Windows / Option+Space on macOS (avoids Spotlight Cmd+Space)
      if (e.altKey && e.code === "Space") {
        e.preventDefault();
        handler();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  },

  getSettings(): AppSettings {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<AppSettings>) };
    } catch {
      // ignore
    }
    return { ...DEFAULT_SETTINGS };
  },

  saveSettings(settings: AppSettings): AppSettings {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    return settings;
  },

  getClipboardHistoryPreview(_id: string, _hd: boolean): string | null {
    return null;
  },

  changeDataDir(newDir: string | null): AppSettings {
    const next = { ...devFallback.getSettings(), customDataDir: newDir };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    return next;
  },
};
