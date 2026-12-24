import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type {
  AppSettings,
  BootstrapPayload,
  ClipboardHistoryItem,
  ClipboardHistoryMeta,
  ClipboardPayload,
  ImportBackupResult,
  ImportedDropItem,
  LinkMetadata,
  PickedPathResult,
  RackExpandResult,
  RackStore,
  SavedImageResult,
  ShortcutStatus,
  UpdateCheckResult,
} from "../types";
import { DEFAULT_SETTINGS, devFallback } from "./devFallback";
import { extractDomain } from "./pathAndUrl";
import { FILE_MANAGER_NAME } from "./platform";

export { DEFAULT_SETTINGS };

export function isTauriEnv(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

let nativeDialogDepth = 0;

export function isNativeDialogOpen(): boolean {
  return nativeDialogDepth > 0;
}

// A native dialog takes the focus away from the main window; callers that fold the rack on blur
// must not mistake that for the user clicking elsewhere.
async function withNativeDialog<T>(open: () => Promise<T>): Promise<T> {
  nativeDialogDepth += 1;
  try {
    return await open();
  } finally {
    nativeDialogDepth -= 1;
  }
}

export async function bootstrapApp(): Promise<BootstrapPayload> {
  if (isTauriEnv()) {
    const res = await invoke<BootstrapPayload>("bootstrap_app");
    const activeThumbPaths: Record<string, string> = {};
    for (const [key, filePath] of Object.entries(res.activeThumbPaths ?? {})) {
      if (filePath) activeThumbPaths[key] = convertFileSrc(filePath);
    }
    return { ...res, activeThumbPaths };
  }
  const store = devFallback.loadStore();
  const settings = devFallback.getSettings();
  const activeImages = store.cards
    .filter((c) => c.rackId === store.activeRackId && c.kind === "image" && c.imageFile)
    .map((c) => c.imageFile as string);
  return {
    settings,
    store,
    shortcutStatus: { shortcut: settings.shortcut, registered: true, error: null },
    clipboardMeta: { count: 0, revision: 0 },
    activeThumbPaths: devFallback.resolveImageThumbUrls(activeImages),
  };
}

export async function loadStore(): Promise<RackStore> {
  return isTauriEnv() ? invoke<RackStore>("load_store") : devFallback.loadStore();
}

export async function saveStore(store: RackStore): Promise<number | void> {
  if (isTauriEnv()) {
    return invoke<number | void>("save_store", { store });
  }
  devFallback.saveStore(store);
}

export async function saveRackStore(store: RackStore): Promise<number | void> {
  return saveStore(store);
}

export async function patchActiveRack(rackId: string): Promise<void> {
  if (isTauriEnv()) {
    await invoke("patch_active_rack", { rackId });
    return;
  }
  const current = devFallback.loadStore();
  devFallback.saveStore({ ...current, activeRackId: rackId });
}

export function prefetchImageCopy(imageFile: string): void {
  if (!imageFile || !isTauriEnv()) return;
  void invoke("prefetch_image_copy", { imageFile }).catch(() => {});
}

export async function copyText(text: string): Promise<void> {
  if (isTauriEnv()) {
    await invoke("copy_text", { text });
    return;
  }
  await navigator.clipboard.writeText(text);
}

export async function copyImage(imageFile: string): Promise<void> {
  if (isTauriEnv()) {
    await invoke("copy_image", { imageFile });
    return;
  }
  await devFallback.copyImage(imageFile);
}

export async function copyFile(filePath: string): Promise<void> {
  if (isTauriEnv()) {
    await invoke("copy_file", { filePath });
    return;
  }
  await navigator.clipboard.writeText(filePath);
}

export async function openPath(path: string): Promise<void> {
  if (isTauriEnv()) {
    await invoke("open_path", { path });
    return;
  }
  devFallback.openPath(path);
}

export async function revealInExplorer(path: string): Promise<void> {
  if (isTauriEnv()) {
    await invoke("reveal_in_explorer", { path });
    return;
  }
  throw new Error(`浏览器预览暂不支持在${FILE_MANAGER_NAME}中显示`);
}

export async function openImage(imageFile: string): Promise<void> {
  if (isTauriEnv()) {
    const path = await invoke<string>("get_image_original_path", { imageFile });
    await invoke("open_path", { path });
    return;
  }
  await devFallback.openImage(imageFile);
}

export async function pickDocumentFile(): Promise<PickedPathResult | null> {
  if (!isTauriEnv()) return null;
  return withNativeDialog(() => invoke<PickedPathResult | null>("pick_document_file"));
}

export async function pickFolder(): Promise<PickedPathResult | null> {
  if (!isTauriEnv()) return null;
  return withNativeDialog(() => invoke<PickedPathResult | null>("pick_folder"));
}

export async function saveDocumentBase64(
  fileName: string,
  dataBase64: string
): Promise<PickedPathResult> {
  if (isTauriEnv()) {
    return invoke<PickedPathResult>("save_document_base64", { fileName, dataBase64 });
  }
  return devFallback.saveDocumentBase64(fileName);
}

export async function deleteStoredFile(filePath: string): Promise<void> {
  if (isTauriEnv()) await invoke("delete_stored_file", { filePath });
}

export async function readClipboard(): Promise<ClipboardPayload> {
  return isTauriEnv() ? invoke<ClipboardPayload>("read_clipboard") : devFallback.readClipboard();
}

export async function saveImageBase64(dataUrl: string): Promise<SavedImageResult> {
  if (isTauriEnv()) {
    const res = await invoke<SavedImageResult>("save_image_base64", { dataUrl });
    return {
      ...res,
      thumbUrl: res.thumbPath ? convertFileSrc(res.thumbPath) : res.thumbUrl,
    };
  }
  return devFallback.saveImageBase64(dataUrl);
}

export function toAssetUrl(filePath?: string): string {
  if (!filePath) return "";
  return isTauriEnv() ? convertFileSrc(filePath) : filePath;
}

export async function resolveImageThumbUrls(
  imageFiles: string[]
): Promise<Record<string, string>> {
  if (imageFiles.length === 0) return {};
  if (isTauriEnv()) {
    const paths = await invoke<Record<string, string>>("resolve_image_thumb_paths", {
      imageFiles,
    });
    const urls: Record<string, string> = {};
    for (const [key, filePath] of Object.entries(paths)) {
      if (filePath) urls[key] = convertFileSrc(filePath);
    }
    return urls;
  }
  return devFallback.resolveImageThumbUrls(imageFiles);
}

export async function resolveImageOriginalUrls(
  imageFiles: string[]
): Promise<Record<string, string>> {
  if (imageFiles.length === 0) return {};
  if (isTauriEnv()) {
    const paths = await invoke<Record<string, string>>("resolve_image_original_paths", {
      imageFiles,
    });
    const urls: Record<string, string> = {};
    for (const [key, filePath] of Object.entries(paths)) {
      if (filePath) urls[key] = convertFileSrc(filePath);
    }
    return urls;
  }
  return devFallback.resolveImageThumbUrls(imageFiles);
}

export async function resolveImagePaths(
  imageFiles: string[]
): Promise<Record<string, string>> {
  return resolveImageThumbUrls(imageFiles);
}

export async function resolveSingleImagePath(
  imageFile: string
): Promise<string | null> {
  if (!imageFile) return null;
  const urls = await resolveImageThumbUrls([imageFile]);
  return urls[imageFile] ?? null;
}

export async function importDroppedPaths(paths: string[]): Promise<ImportedDropItem[]> {
  return isTauriEnv() ? invoke<ImportedDropItem[]>("import_dropped_paths", { paths }) : [];
}

export async function checkPathsExist(paths: string[]): Promise<Record<string, boolean>> {
  if (paths.length === 0) return {};
  if (isTauriEnv()) return invoke<Record<string, boolean>>("check_paths_exist", { paths });
  return Object.fromEntries(paths.map((p) => [p, true]));
}

export async function convertToManagedFile(filePath: string): Promise<PickedPathResult> {
  if (isTauriEnv()) return invoke<PickedPathResult>("convert_to_managed_file", { filePath });
  return { path: filePath, name: filePath };
}

export async function listenDragDrop(
  handler: (event: { type: "enter" | "over" | "leave" | "drop"; paths?: string[] }) => void
): Promise<UnlistenFn> {
  if (!isTauriEnv()) return () => {};
  return getCurrentWebview().onDragDropEvent((event) => {
    if (event.payload.type === "enter") {
      handler({ type: "enter", paths: event.payload.paths });
    } else if (event.payload.type === "over") {
      handler({ type: "over" });
    } else if (event.payload.type === "drop") {
      handler({ type: "drop", paths: event.payload.paths });
    } else {
      handler({ type: "leave" });
    }
  });
}

function normalizeDroppedPath(raw: string): string {
  if (!raw.startsWith("file://")) return raw;
  try {
    return decodeURIComponent(new URL(raw).pathname);
  } catch {
    return decodeURIComponent(raw.replace(/^file:\/\//, ""));
  }
}

export async function listenMenubarDndDropFiles(
  handler: (paths: string[]) => void
): Promise<UnlistenFn> {
  if (!isTauriEnv()) return () => {};
  return listen<string[]>("menubar-dnd://drop-files", (event) => {
    const paths = (event.payload ?? [])
      .map(normalizeDroppedPath)
      .filter(Boolean);
    if (paths.length > 0) handler(paths);
  });
}

export async function listenMenubarDndDropText(
  handler: (text: string) => void
): Promise<UnlistenFn> {
  if (!isTauriEnv()) return () => {};
  return listen<string>("menubar-dnd://drop-text", (event) => {
    const text = (event.payload ?? "").trim();
    if (text) handler(text);
  });
}

export async function deleteImage(imageFile: string): Promise<void> {
  if (isTauriEnv()) {
    await invoke("delete_image", { imageFile });
    return;
  }
  devFallback.deleteImage(imageFile);
}

export async function setRackExpanded(expanded: boolean): Promise<RackExpandResult> {
  return isTauriEnv()
    ? invoke<RackExpandResult>("set_rack_expanded", { expanded })
    : devFallback.setRackExpanded(expanded);
}

export async function getShortcutStatus(): Promise<ShortcutStatus> {
  return isTauriEnv()
    ? invoke<ShortcutStatus>("get_shortcut_status")
    : { shortcut: "Alt+Space", registered: true, error: null };
}

export async function listenRackWidthChanged(
  handler: (width: number) => void
): Promise<UnlistenFn> {
  return isTauriEnv()
    ? listen<number>("rack-width-changed", (event) => handler(event.payload))
    : devFallback.listenRackWidthChanged(handler);
}

export async function setWindowFocusable(focusable: boolean): Promise<void> {
  if (isTauriEnv()) await invoke("set_window_focusable", { focusable });
}

export async function setShortcutRecording(recording: boolean): Promise<void> {
  if (isTauriEnv()) await invoke("set_shortcut_recording", { recording });
}

export type TrayMenuAction = "toggle" | "settings" | "quit";

export async function trayMenuAction(action: TrayMenuAction): Promise<void> {
  if (isTauriEnv()) await invoke("tray_menu_action", { action });
}

export async function hideTrayMenu(): Promise<void> {
  if (isTauriEnv()) await invoke("hide_tray_menu");
}

export async function listenShortcutCapture(
  handler: (combo: string) => void
): Promise<UnlistenFn> {
  if (!isTauriEnv()) return () => {};
  return listen<string>("shortcut-capture", (event) => handler(event.payload));
}

export async function isFullscreenAppActive(): Promise<boolean> {
  return isTauriEnv() ? invoke<boolean>("is_fullscreen_app_active") : false;
}

export async function listenToggleRack(handler: () => void): Promise<UnlistenFn> {
  return isTauriEnv()
    ? listen("toggle-rack", () => handler())
    : devFallback.listenToggleRack(handler);
}

export async function getSettings(): Promise<AppSettings> {
  return isTauriEnv() ? invoke<AppSettings>("get_settings") : devFallback.getSettings();
}

export async function saveSettings(settings: AppSettings): Promise<AppSettings> {
  return isTauriEnv()
    ? invoke<AppSettings>("save_settings", { settings })
    : devFallback.saveSettings(settings);
}

export async function autoPasteAfterCopy(): Promise<void> {
  if (isTauriEnv()) await invoke("auto_paste_after_copy");
}

export async function pickDataDir(): Promise<string | null> {
  if (!isTauriEnv()) return null;
  return withNativeDialog(() => invoke<string | null>("pick_data_dir"));
}

export async function changeDataDir(
  newDir: string | null,
  migrate: boolean
): Promise<AppSettings> {
  return isTauriEnv()
    ? invoke<AppSettings>("change_data_dir", { newDir, migrate })
    : devFallback.changeDataDir(newDir);
}

export async function exportBackupZip(): Promise<string | null> {
  if (!isTauriEnv()) throw new Error("浏览器预览暂不支持导出 Zip 备份包");
  return withNativeDialog(() => invoke<string | null>("export_backup_zip"));
}

export async function importBackupZip(): Promise<ImportBackupResult | null> {
  if (!isTauriEnv()) throw new Error("浏览器预览暂不支持导入 Zip 备份包");
  return withNativeDialog(() => invoke<ImportBackupResult | null>("import_backup_zip"));
}

export async function exportRackZip(rackId: string, rackName: string): Promise<string | null> {
  if (!isTauriEnv()) throw new Error("浏览器预览暂不支持导出挂绳包");
  return withNativeDialog(() => invoke<string | null>("export_rack_zip", { rackId, rackName }));
}

export async function importRackZip(): Promise<RackStore | null> {
  if (!isTauriEnv()) throw new Error("浏览器预览暂不支持导入挂绳包");
  return withNativeDialog(() => invoke<RackStore | null>("import_rack_zip"));
}

export async function listenStoreExternalChanged(handler: () => void): Promise<UnlistenFn> {
  if (!isTauriEnv()) return () => {};
  return listen("store-external-changed", () => handler());
}

export async function listenOpenSettings(handler: () => void): Promise<UnlistenFn> {
  if (!isTauriEnv()) return () => {};
  return listen("open-settings", () => handler());
}

export async function getClipboardHistoryMeta(): Promise<ClipboardHistoryMeta> {
  return isTauriEnv()
    ? invoke<ClipboardHistoryMeta>("get_clipboard_history_meta")
    : { count: 0, revision: 0 };
}

export async function getClipboardHistory(): Promise<ClipboardHistoryItem[]> {
  if (!isTauriEnv()) return [];
  const items = await invoke<ClipboardHistoryItem[]>("get_clipboard_history");
  return items.map((item) => ({
    ...item,
    imageDataUrl:
      item.imageDataUrl ?? (item.thumbPath ? convertFileSrc(item.thumbPath) : undefined),
  }));
}

export async function getClipboardHistoryPreview(
  id: string,
  hd: boolean
): Promise<string | null> {
  if (!id) return null;
  if (isTauriEnv()) {
    return invoke<string | null>("get_clipboard_history_preview", { id, hd });
  }
  return devFallback.getClipboardHistoryPreview(id, hd);
}

export async function clearClipboardHistory(): Promise<void> {
  if (isTauriEnv()) await invoke("clear_clipboard_history");
}

export async function deleteClipboardHistoryItem(id: string): Promise<void> {
  if (isTauriEnv()) await invoke("delete_clipboard_history_item", { id });
}

export async function copyClipboardHistoryItem(id: string): Promise<void> {
  if (isTauriEnv()) await invoke("copy_clipboard_history_item", { id });
}

export async function promoteClipboardHistoryItem(id: string): Promise<ClipboardPayload> {
  return isTauriEnv()
    ? invoke<ClipboardPayload>("promote_clipboard_history_item", { id })
    : { kind: "empty" };
}

export async function listenClipboardHistoryMeta(
  handler: (meta: ClipboardHistoryMeta) => void
): Promise<UnlistenFn> {
  if (!isTauriEnv()) return () => {};
  return listen<ClipboardHistoryMeta>("clipboard-history-meta", (event) =>
    handler(event.payload)
  );
}

export const APP_VERSION = "0.2";
export const GITHUB_REPO_URL = "https://github.com/Sky-scrape/ClipLine";

export async function fetchLinkMetadata(url: string): Promise<LinkMetadata> {
  return isTauriEnv()
    ? invoke<LinkMetadata>("fetch_link_metadata", { url })
    : { url: url.trim(), title: extractDomain(url) };
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  if (isTauriEnv()) {
    return invoke<UpdateCheckResult>("check_for_updates");
  }
  return {
    currentVersion: APP_VERSION,
    latestVersion: null,
    hasUpdate: false,
    releaseUrl: `${GITHUB_REPO_URL}/releases`,
    releaseNotes: null,
  };
}
