import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FolderSync,
  Keyboard,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import type {
  AppSettings,
  HandlePosition,
  ImportBackupResult,
  ThemeMode,
  UpdateCheckResult,
} from "../types";
import {
  APP_VERSION,
  GITHUB_REPO_URL,
  changeDataDir,
  checkForUpdates,
  exportBackupZip,
  importBackupZip,
  isTauriEnv,
  listenShortcutCapture,
  openPath,
  pickDataDir,
  setShortcutRecording,
} from "../lib/bridge";
import { useAsyncListener } from "../hooks/useAsyncListener";
import { DEFAULT_DATA_DIR_LABEL, IS_MAC, formatShortcutForDisplay } from "../lib/platform";
import { ModalScrim } from "./ModalScrim";

interface SettingsModalProps {
  settings: AppSettings;
  onClose: () => void;
  onSaveSettings: (next: AppSettings) => Promise<AppSettings>;
  onSettingsUpdated?: (next: AppSettings) => void;
  onDataChanged: (imported?: ImportBackupResult) => Promise<void>;
  onToast: (message: string) => void;
}

function formatRecordedShortcut(e: React.KeyboardEvent): string | null {
  const modifiers: string[] = [];
  if (e.ctrlKey) modifiers.push("Ctrl");
  if (e.altKey) modifiers.push("Alt");
  if (e.shiftKey) modifiers.push("Shift");
  if (e.metaKey) modifiers.push("Super");

  const code = e.code;
  if (
    code === "ControlLeft" ||
    code === "ControlRight" ||
    code === "AltLeft" ||
    code === "AltRight" ||
    code === "ShiftLeft" ||
    code === "ShiftRight" ||
    code === "MetaLeft" ||
    code === "MetaRight"
  ) {
    return null;
  }

  if (modifiers.length === 0) return null;

  let keyPart = "";
  if (code === "Space") keyPart = "Space";
  else if (code.startsWith("Key")) keyPart = code.slice(3);
  else if (code.startsWith("Digit")) keyPart = code.slice(5);
  else if (/^F\d{1,2}$/.test(code)) keyPart = code;
  else if (
    ["Backquote", "Minus", "Equal", "BracketLeft", "BracketRight", "Semicolon", "Quote", "Comma", "Period", "Slash", "Backslash", "Tab"].includes(
      code
    )
  ) {
    keyPart = code;
  } else {
    return null;
  }

  return [...modifiers, keyPart].join("+");
}

export function SettingsModal({
  settings,
  onClose,
  onSaveSettings,
  onSettingsUpdated,
  onDataChanged,
  onToast,
}: SettingsModalProps) {
  const [recordingShortcut, setRecordingShortcut] = useState(false);
  const [shortcutError, setShortcutError] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [pendingDataDir, setPendingDataDir] = useState<string | null | undefined>(
    undefined
  );
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [updateError, setUpdateError] = useState<string>("");

  const update = async (patch: Partial<AppSettings>) => {
    setShortcutError("");
    setBusy(true);
    try {
      await onSaveSettings({ ...settings, ...patch });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "保存设置失败";
      if (patch.shortcut !== undefined) {
        setShortcutError(msg);
      } else {
        onToast(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const commitShortcut = async (combo: string) => {
    setRecording(false);
    if (combo === settings.shortcut) return;
    await update({ shortcut: combo });
  };

  // Windows never delivers Alt+Space to the page (it opens the window menu instead), so the
  // backend reports that combo as an event while the recorder is armed.
  const recordingRef = useRef(false);
  const commitShortcutRef = useRef(commitShortcut);
  commitShortcutRef.current = commitShortcut;

  function setRecording(on: boolean) {
    recordingRef.current = on;
    setRecordingShortcut(on);
    void setShortcutRecording(on).catch(() => {});
  }

  useAsyncListener(
    () =>
      listenShortcutCapture((combo) => {
        if (recordingRef.current) void commitShortcutRef.current(combo);
      }),
    []
  );

  useEffect(
    () => () => {
      void setShortcutRecording(false).catch(() => {});
    },
    []
  );

  const handleShortcutKeyDown = async (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!recordingShortcut) return;
    e.preventDefault();
    e.stopPropagation();

    if (e.key === "Escape") {
      setRecording(false);
      return;
    }

    const combo = formatRecordedShortcut(e);
    if (!combo) return;

    await commitShortcut(combo);
  };

  const handlePickCustomDir = async () => {
    if (!isTauriEnv()) {
      onToast("浏览器预览暂不支持切换本地目录");
      return;
    }
    const picked = await pickDataDir();
    if (!picked || picked === settings.customDataDir) return;
    setPendingDataDir(picked);
  };

  const handleApplyDataDir = async (migrate: boolean) => {
    if (pendingDataDir === undefined) return;
    setBusy(true);
    try {
      const updated = await changeDataDir(pendingDataDir, migrate);
      if (onSettingsUpdated) {
        onSettingsUpdated(updated);
      } else {
        await onSaveSettings(updated);
      }
      await onDataChanged();
      setPendingDataDir(undefined);
      onToast(
        updated.customDataDir
          ? migrate
            ? "已迁移数据并切换同步目录"
            : "已切换数据目录"
          : "已恢复默认数据目录"
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : "切换目录失败");
    } finally {
      setBusy(false);
    }
  };

  const handleExportZip = async () => {
    setBusy(true);
    try {
      const savedPath = await exportBackupZip();
      if (savedPath) {
        onToast("备份包已导出");
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : "导出备份包失败");
    } finally {
      setBusy(false);
    }
  };

  const handleImportZip = async () => {
    setBusy(true);
    try {
      const res = await importBackupZip();
      if (res) {
        await onDataChanged(res);
        onToast("备份包已导入并生效");
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : "导入备份包失败");
    } finally {
      setBusy(false);
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdate(true);
    setUpdateError("");
    try {
      const result = await checkForUpdates();
      setUpdateResult(result);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === "string"
            ? err
            : "检查更新失败，请稍后重试";
      setUpdateError(msg);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleOpenExternalUrl = async (url: string) => {
    try {
      await openPath(url);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === "string"
            ? err
            : "打开链接失败";
      onToast(msg);
    }
  };

  const sectionTitle =
    "text-[11px] font-semibold tracking-[0.04em] uppercase text-[var(--color-ink-muted)] mb-1.5";
  const rowClass =
    "flex items-center justify-between gap-3 py-1.5 text-[12px] text-[var(--color-ink)]";

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" onClick={onClose}>
      {/* The scrim hugs the sheet instead of dimming the whole, mostly transparent rack window */}
      <ModalScrim className="bg-black/15" />
      <motion.div
        initial={{ opacity: 0, y: -8, scale: 0.975 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -6, scale: 0.975 }}
        transition={{ type: "spring", stiffness: 400, damping: 32 }}
        onClick={(e) => e.stopPropagation()}
        style={{ backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
        className="relative w-full max-w-[468px] max-h-[calc(100vh-24px)] flex flex-col rounded-[14px] border border-[var(--color-hairline)] overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 pt-3 pb-2.5 border-b border-[var(--color-hairline)] shrink-0">
          <h2 className="text-[13px] font-semibold tracking-[-0.01em]">ClipLine 设置</h2>
          <button
            type="button"
            aria-label="关闭设置"
            onClick={onClose}
            className="p-1 rounded-[6px] text-[var(--color-ink-muted)] hover:text-[var(--color-ink)] hover:bg-hover-tint transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4 modal-scroll">
          {/* 呼出与快捷键 */}
          <section>
            <div className={sectionTitle}>呼出与快捷键</div>
            <div className={rowClass}>
              <span>全局呼出快捷键</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setShortcutError("");
                  setRecording(!recordingShortcut);
                }}
                onKeyDown={(e) => void handleShortcutKeyDown(e)}
                onBlur={() => setRecording(false)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[7px] text-[11.5px] font-mono border transition-colors ${
                  recordingShortcut
                    ? "border-[var(--color-accent)] bg-[var(--color-accent)]/12 text-[var(--color-accent)]"
                    : "border-[var(--color-hairline)] bg-[var(--color-surface-subtle)] hover:border-[var(--color-accent)]/60"
                }`}
              >
                <Keyboard className="w-3 h-3" />
                <span>{recordingShortcut ? "请按下组合键…" : formatShortcutForDisplay(settings.shortcut)}</span>
              </button>
            </div>
            {shortcutError && (
              <p className="text-[11px] text-[#A63D33] mt-0.5 mb-1">{shortcutError}</p>
            )}

            <div className={rowClass}>
              <span>{IS_MAC ? "浮标把手位置" : "浮标停靠位置"}</span>
              <div className="inline-flex rounded-[7px] p-0.5 bg-[var(--color-surface-subtle)] border border-[var(--color-hairline)]">
                {(
                  IS_MAC
                    ? ([
                        ["hidden", "隐藏（推荐）"],
                        ["side-left", "左侧边"],
                        ["side-right", "右侧边"],
                      ] as [HandlePosition, string][])
                    : ([
                        ["left", "靠左"],
                        ["center", "居中"],
                        ["right", "靠右"],
                        ["side-left", "左侧"],
                        ["side-right", "右侧"],
                        ["hidden", "隐藏"],
                      ] as [HandlePosition, string][])
                ).map(([pos, label]) => (
                  <button
                    key={pos}
                    type="button"
                    onClick={() => void update({ handlePosition: pos })}
                    className={`px-2 py-0.5 rounded-[5px] text-[11px] transition-colors ${
                      settings.handlePosition === pos
                        ? "bg-[var(--color-paper)] font-medium"
                        : "text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {settings.handlePosition === "hidden" && (
              <p className="text-[11px] text-[var(--color-ink-muted)] -mt-0.5 mb-1">
                已隐藏桌面浮标：点击{IS_MAC ? "顶部菜单栏" : "系统托盘"}图标，或按{" "}
                {formatShortcutForDisplay(settings.shortcut)} 展开挂架。
              </p>
            )}

            <div className={rowClass}>
              <span className={settings.handlePosition === "hidden" ? "opacity-50" : ""}>
                悬停浮标自动展开
              </span>
              <input
                type="checkbox"
                disabled={settings.handlePosition === "hidden"}
                checked={settings.hoverToOpen}
                onChange={(e) => void update({ hoverToOpen: e.target.checked })}
                className="accent-[var(--color-accent)] disabled:opacity-40"
              />
            </div>

            <div className={rowClass}>
              <span
                className={
                  !settings.hoverToOpen || settings.handlePosition === "hidden"
                    ? "opacity-50"
                    : ""
                }
              >
                悬停触发延迟（{settings.hoverDelayMs} ms）
              </span>
              <input
                type="range"
                min={150}
                max={600}
                step={10}
                disabled={!settings.hoverToOpen || settings.handlePosition === "hidden"}
                value={settings.hoverDelayMs}
                onChange={(e) =>
                  void update({ hoverDelayMs: Number(e.target.value) })
                }
                className="w-32 accent-[var(--color-accent)] disabled:opacity-40"
              />
            </div>

            <div className={rowClass}>
              <span>离开收起延迟（{settings.collapseDelayMs ?? 160} ms）</span>
              <input
                type="range"
                min={0}
                max={800}
                step={20}
                value={settings.collapseDelayMs ?? 160}
                onChange={(e) =>
                  void update({ collapseDelayMs: Number(e.target.value) })
                }
                className="w-32 accent-[var(--color-accent)]"
              />
            </div>
          </section>

          <div className="h-px bg-[var(--color-hairline)]" />

          {/* 粘贴与外观 */}
          <section>
            <div className={sectionTitle}>粘贴与外观</div>
            <div className={rowClass}>
              <div>
                <div>一键直接粘贴（Auto-Paste）</div>
                <div className="text-[10.5px] text-[var(--color-ink-muted)]">
                  点击文本/图片后自动收起并粘贴到原窗口（按住 Shift 或固定面板仅复制）
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.autoPaste}
                onChange={(e) => void update({ autoPaste: e.target.checked })}
                className="accent-[var(--color-accent)] shrink-0"
              />
            </div>

            <div className={rowClass}>
              <span>木夹 / 黄铜夹轻触音效</span>
              <input
                type="checkbox"
                checked={settings.soundEnabled}
                onChange={(e) => void update({ soundEnabled: e.target.checked })}
                className="accent-[var(--color-accent)]"
              />
            </div>

            <div className={rowClass}>
              <span>开机自动启动</span>
              <input
                type="checkbox"
                checked={settings.autostart}
                onChange={(e) => void update({ autostart: e.target.checked })}
                className="accent-[var(--color-accent)]"
              />
            </div>

            <div className={rowClass}>
              <span>纸感主题</span>
              <div className="inline-flex rounded-[7px] p-0.5 bg-[var(--color-surface-subtle)] border border-[var(--color-hairline)]">
                {(
                  [
                    ["light", "浅色"],
                    ["dark", "深色"],
                    ["system", "跟随系统"],
                  ] as [ThemeMode, string][]
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => void update({ theme: mode })}
                    className={`px-2 py-0.5 rounded-[5px] text-[11px] transition-colors ${
                      settings.theme === mode
                        ? "bg-[var(--color-paper)] font-medium"
                        : "text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <div className="h-px bg-[var(--color-hairline)]" />

          {/* 同步与备份 */}
          <section>
            <div className={sectionTitle}>数据目录与备份包</div>
            <div className="rounded-[8px] border border-[var(--color-hairline)] bg-[var(--color-surface-subtle)] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--color-ink-secondary)] truncate">
                  {settings.customDataDir || DEFAULT_DATA_DIR_LABEL}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handlePickCustomDir()}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-[6px] text-[11px] border border-[var(--color-hairline)] bg-[var(--color-paper)] hover:border-[var(--color-accent)]/60 transition-colors"
                  >
                    <FolderSync className="w-3 h-3" />
                    选择同步目录
                  </button>
                  {settings.customDataDir && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setPendingDataDir(null)}
                      title="恢复默认目录"
                      className="p-1 rounded-[6px] border border-[var(--color-hairline)] bg-[var(--color-paper)] text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              {pendingDataDir !== undefined && (
                <div className="rounded-[6px] border border-[var(--color-accent)]/35 bg-[var(--color-paper)] p-2 flex items-center justify-between gap-2 text-[11px]">
                  <span className="truncate">
                    是否将现有数据迁移到{" "}
                    {pendingDataDir ? pendingDataDir : "默认目录"}？
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleApplyDataDir(true)}
                      className="px-2 py-0.5 rounded-[5px] bg-[var(--color-accent)] text-white"
                    >
                      迁移并切换
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleApplyDataDir(false)}
                      className="px-2 py-0.5 rounded-[5px] border border-[var(--color-hairline)]"
                    >
                      仅切换
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setPendingDataDir(undefined)}
                      className="px-1.5 py-0.5 text-[var(--color-ink-muted)]"
                    >
                      取消
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleExportZip()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-[8px] text-[11.5px] font-medium border border-[var(--color-hairline)] bg-[var(--color-surface-subtle)] hover:border-[var(--color-accent)]/60 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                导出备份包 (.clipline.zip)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleImportZip()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-[8px] text-[11.5px] font-medium border border-[var(--color-hairline)] bg-[var(--color-surface-subtle)] hover:border-[var(--color-accent)]/60 transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                导入备份包
              </button>
            </div>
          </section>

          <div className="h-px bg-[var(--color-hairline)]" />

          {/* 关于与更新 */}
          <section>
            <div className={sectionTitle}>关于与更新</div>
            <div className="rounded-[8px] border border-[var(--color-hairline)] bg-[var(--color-surface-subtle)] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[12px] font-medium text-[var(--color-ink)]">
                      ClipLine
                    </span>
                    <span className="px-1.5 py-0.5 rounded-[5px] text-[10px] font-mono bg-[var(--color-paper)] border border-[var(--color-hairline)] text-[var(--color-ink-secondary)]">
                      v{(updateResult?.currentVersion ?? APP_VERSION).replace(/^v/i, "").replace(/\.0$/, "")}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-[var(--color-ink-muted)] mt-0.5">
                    开源桌面顶栏挂绳工具 · MIT License
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={checkingUpdate}
                    onClick={() => void handleCheckUpdates()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] text-[11px] font-medium border border-[var(--color-hairline)] bg-[var(--color-paper)] text-[var(--color-ink)] hover:border-[var(--color-accent)]/60 disabled:opacity-60 transition-colors"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${checkingUpdate ? "animate-spin" : ""}`}
                    />
                    {checkingUpdate ? "检查中…" : "检查更新"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleOpenExternalUrl(GITHUB_REPO_URL)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] text-[11px] font-medium border border-[var(--color-hairline)] bg-[var(--color-paper)] text-[var(--color-ink)] hover:border-[var(--color-accent)]/60 transition-colors"
                  >
                    <ExternalLink className="w-3 h-3" />
                    GitHub
                  </button>
                </div>
              </div>

              {updateResult && updateResult.hasUpdate && updateResult.latestVersion && (
                <div className="rounded-[6px] border border-[var(--color-accent)]/35 bg-[var(--color-paper)] px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5 min-w-0 text-[var(--color-ink)]">
                    <Sparkles className="w-3.5 h-3.5 text-[var(--color-accent)] shrink-0" />
                    <span className="truncate">
                      发现新版本 <strong className="font-mono">v{updateResult.latestVersion}</strong>
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleOpenExternalUrl(updateResult.releaseUrl)}
                    className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-[var(--color-accent)] text-white text-[11px] font-medium hover:opacity-90 transition-opacity"
                  >
                    前往下载
                    <ExternalLink className="w-2.5 h-2.5" />
                  </button>
                </div>
              )}

              {updateResult && !updateResult.hasUpdate && updateResult.latestVersion && (
                <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400 px-0.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>已是最新版本（v{updateResult.currentVersion}）</span>
                </div>
              )}

              {updateResult && !updateResult.latestVersion && (
                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--color-ink-muted)] px-0.5">
                  <span>暂未发布线上版本，可在 GitHub 查看最新动态</span>
                  <button
                    type="button"
                    onClick={() => void handleOpenExternalUrl(updateResult.releaseUrl)}
                    className="shrink-0 text-[var(--color-accent)] hover:underline"
                  >
                    查看 Releases
                  </button>
                </div>
              )}

              {updateError && (
                <div className="text-[11px] text-rose-600 dark:text-rose-400 px-0.5">
                  {updateError}
                </div>
              )}
            </div>
          </section>
        </div>
      </motion.div>
    </div>
  );
}
