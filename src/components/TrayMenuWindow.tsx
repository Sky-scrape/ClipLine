import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { motion } from "motion/react";
import { PanelTop, Power, Settings } from "lucide-react";
import { getSettings, isTauriEnv, trayMenuAction, type TrayMenuAction } from "../lib/bridge";

const ITEM_CLASS =
  "w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[7px] text-[12px] leading-[1.35] text-ink hover:bg-hover-tint transition-colors text-left cursor-pointer";

const DANGER_ITEM_CLASS =
  "w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[7px] text-[12px] leading-[1.35] text-ink-secondary hover:bg-red-500/10 hover:text-red-600 transition-colors text-left cursor-pointer";

/**
 * The tray icon's right-click menu, rendered in its own non-focusable transparent window so it
 * never collapses Windows' hidden-tray overflow while still dismissing on outside clicks or Esc.
 */
export function TrayMenuWindow() {
  const [shortcut, setShortcut] = useState<string>("");

  const syncSettings = useCallback(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    void getSettings()
      .then((settings) => {
        const dark =
          settings.theme === "dark" || (settings.theme === "system" && media.matches);
        document.documentElement.dataset.theme = dark ? "dark" : "light";
        setShortcut(settings.shortcut || "");
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    syncSettings();

    let unlisten: (() => void) | null = null;
    if (isTauriEnv()) {
      void listen("tray-menu-shown", () => syncSettings()).then((fn) => {
        unlisten = fn;
      });
    }

    const onContextMenu = (e: MouseEvent) => e.preventDefault();
    window.addEventListener("contextmenu", onContextMenu);
    return () => {
      unlisten?.();
      window.removeEventListener("contextmenu", onContextMenu);
    };
  }, [syncSettings]);

  const run = (action: TrayMenuAction) => void trayMenuAction(action);

  return (
    <div className="w-full h-full p-2.5 select-none flex items-end justify-center">
      <motion.div
        role="menu"
        initial={{ opacity: 0, y: 4, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.12, ease: [0.22, 1, 0.36, 1] }}
        className="w-full rounded-[11px] border border-hairline bg-paper p-1 shadow-[0_6px_16px_-5px_rgba(24,22,18,0.2),0_2px_4px_-2px_rgba(24,22,18,0.1)]"
      >
        <div className="flex items-center justify-between gap-2 px-2.5 pt-1 pb-1.5 mb-0.5 border-b border-hairline">
          <span className="text-[11px] font-semibold tracking-[0.01em] text-ink">ClipLine</span>
          {shortcut && (
            <span className="text-[10px] font-mono text-ink-muted truncate">{shortcut}</span>
          )}
        </div>

        <button type="button" role="menuitem" onClick={() => run("toggle")} className={ITEM_CLASS}>
          <PanelTop className="w-3.5 h-3.5 text-ink-muted stroke-[1.8] shrink-0" />
          <span>展开 / 收起挂架</span>
        </button>

        <button type="button" role="menuitem" onClick={() => run("settings")} className={ITEM_CLASS}>
          <Settings className="w-3.5 h-3.5 text-ink-muted stroke-[1.8] shrink-0" />
          <span>偏好设置</span>
        </button>

        <div className="my-1 mx-1 h-px bg-hairline" />

        <button
          type="button"
          role="menuitem"
          onClick={() => run("quit")}
          className={DANGER_ITEM_CLASS}
        >
          <Power className="w-3.5 h-3.5 stroke-[1.8] shrink-0" />
          <span>退出 ClipLine</span>
        </button>
      </motion.div>
    </div>
  );
}
