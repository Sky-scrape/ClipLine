export function isMacOS(): boolean {
  if (typeof navigator === "undefined") return false;
  const platform = navigator.platform || "";
  const ua = navigator.userAgent || "";
  return /mac/i.test(platform) || /macintosh|mac os x/i.test(ua);
}

export const IS_MAC = isMacOS();
export const PRIMARY_MOD_LABEL = IS_MAC ? "⌘" : "Ctrl";
export const ALT_MOD_LABEL = IS_MAC ? "⌥" : "Alt";
export const PASTE_SHORTCUT_LABEL = IS_MAC ? "⌘V" : "Ctrl+V";
export const FILE_MANAGER_NAME = IS_MAC ? "Finder" : "资源管理器";
export const REVEAL_IN_FILE_MANAGER_LABEL = IS_MAC
  ? "在 Finder 中显示"
  : "在资源管理器中显示";
export const DEFAULT_DATA_DIR_LABEL = IS_MAC
  ? "默认应用数据目录（~/Library/Application Support）"
  : "默认应用数据目录（%APPDATA%）";
export const FOLDER_PATH_EXAMPLE = IS_MAC
  ? "/Users/you/Documents/工作资料"
  : "D:\\Projects\\工作资料";

/**
 * Formats a canonical Tauri shortcut string (e.g. `Alt+Space`, `Super+Shift+K`)
 * for UI display without altering the stored value sent to the backend.
 */
export function formatShortcutForDisplay(shortcut: string): string {
  if (!IS_MAC) return shortcut;
  const parts = shortcut.split("+").filter(Boolean);
  const mapped = parts.map((part) => {
    switch (part) {
      case "Alt":
      case "Option":
        return "⌥";
      case "Ctrl":
      case "Control":
        return "⌃";
      case "Shift":
        return "⇧";
      case "Super":
      case "Meta":
      case "Command":
      case "Cmd":
        return "⌘";
      default:
        return part;
    }
  });
  return mapped.join("");
}
