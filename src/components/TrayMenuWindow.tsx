import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { motion } from "motion/react";
import { PanelTop, Power, Settings } from "lucide-react";
import { getSettings, isTauriEnv, trayMenuAction, type TrayMenuAction } from "../lib/bridge";

const ITEM_CLASS =
  "group w-full flex items-center gap-2.5 px-2.5 py-[6.5px] rounded-[8px] text-[12px] font-medium leading-[1.3] text-ink hover:bg-hover-tint active:scale-[0.99] transition-all text-left cursor-pointer";

const DANGER_ITEM_CLASS =
  "group w-full flex items-center gap-2.5 px-2.5 py-[6.5px] rounded-[8px] text-[12px] font-medium leading-[1.3] text-ink-secondary hover:bg-danger/10 hover:text-danger active:scale-[0.99] transition-all text-left cursor-pointer";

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
    <div className="w-full h-full p-2 select-none flex items-end justify-center">
      <motion.div
        role="menu"
        initial={{ opacity: 0, y: 4, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.12, ease: [0.22, 1, 0.36, 1] }}
        className="w-full overflow-hidden rounded-[12px] border border-hairline bg-paper p-1 shadow-[0_10px_28px_-6px_rgba(24,22,18,0.28),0_2px_6px_-2px_rgba(24,22,18,0.12)]"
      >
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 mb-1 rounded-[8px] bg-surface-subtle/75">
          <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.01em] text-ink">
            <span className="w-1.5 h-1.5 rounded-full bg-accent shrink-0" />
            ClipLine
          </span>
          {shortcut && (
            <kbd className="px-1.5 py-[1px] rounded-[4px] border border-hairline bg-paper text-[9.5px] leading-[1.3] font-mono text-ink-secondary truncate shadow-[0_1px_0_rgba(28,27,24,0.06)]">
              {shortcut}
            </kbd>
          )}
        </div>

        <button type="button" role="menuitem" onClick={() => run("toggle")} className={ITEM_CLASS}>
          <PanelTop className="w-3.5 h-3.5 text-ink-muted group-hover:text-accent transition-colors stroke-[1.8] shrink-0" />
          <span>展开 / 收起挂架</span>
        </button>

        <button type="button" role="menuitem" onClick={() => run("settings")} className={ITEM_CLASS}>
          <Settings className="w-3.5 h-3.5 text-ink-muted group-hover:text-accent transition-colors stroke-[1.8] shrink-0" />
          <span>偏好设置</span>
        </button>

        <div className="my-1 mx-2 h-px bg-hairline" />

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
