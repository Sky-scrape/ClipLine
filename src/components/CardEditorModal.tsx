import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  CalendarClock,
  CalendarDays,
  Clock,
  ClipboardPaste,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  Hash,
  Image as ImageIcon,
  Layers,
  Lock,
  Type,
  Upload,
  X,
  type LucideIcon,
} from "lucide-react";
import type { CardItem, CardKind, ClipStyle, Rack, StorageMode } from "../types";
import {
  convertToManagedFile,
  fetchLinkMetadata,
  isTauriEnv,
  pickDocumentFile,
  pickFolder,
  saveDocumentBase64,
} from "../lib/bridge";
import {
  computeExpiryTimestamp,
  EXPIRY_OPTIONS,
  inferExpiryPreset,
  type ExpiryPreset,
} from "../lib/expiry";
import { extractBaseName, extractDomain, extractExt, isValidHttpUrl } from "../lib/pathAndUrl";
import { FOLDER_PATH_EXAMPLE, PASTE_SHORTCUT_LABEL } from "../lib/platform";
import { ModalScrim } from "./ModalScrim";

const TEMPLATE_VARS: { token: string; label: string; Icon: LucideIcon }[] = [
  { token: "{{date}}", label: "日期", Icon: CalendarDays },
  { token: "{{date:YYYY/MM/DD}}", label: "斜杠日期", Icon: CalendarDays },
  { token: "{{time}}", label: "时间", Icon: Clock },
  { token: "{{datetime}}", label: "日期时间", Icon: CalendarClock },
  { token: "{{uuid}}", label: "UUID", Icon: Hash },
  { token: "{{clipboard}}", label: "剪贴板", Icon: ClipboardPaste },
];

const SELECT_CLASS =
  "h-[26px] rounded-[7px] border border-hairline bg-surface-subtle px-2 text-[11.5px] leading-none text-ink outline-none focus:border-accent transition-colors";

const CARD_KINDS: { value: CardKind; label: string; Icon: LucideIcon; resetPath?: boolean }[] = [
  { value: "text", label: "文本", Icon: Type },
  { value: "image", label: "图片", Icon: ImageIcon },
  { value: "file", label: "文件", Icon: FileText, resetPath: true },
  { value: "folder", label: "目录", Icon: Folder, resetPath: true },
  { value: "link", label: "链接", Icon: Globe },
];

interface CardEditorModalProps {
  racks: Rack[];
  defaultRackId: string;
  editingCard: CardItem | null;
  initialContent?: string;
  initialImageUrl?: string;
  onClose: () => void;
  onSave: (payload: {
    id?: string;
    rackId: string;
    kind: CardKind;
    title: string;
    content: string;
    clipStyle: ClipStyle;
    imageDataUrl?: string;
    existingImageFile?: string;
    filePath?: string;
    fileExt?: string;
    storageMode?: StorageMode;
    url?: string;
    masked?: boolean;
    expiresAt?: number;
    existingFilePath?: string;
  }) => Promise<void>;
}

export function CardEditorModal({
  racks,
  defaultRackId,
  editingCard,
  initialContent,
  initialImageUrl,
  onClose,
  onSave,
}: CardEditorModalProps) {
  const [kind, setKind] = useState<CardKind>(editingCard?.kind ?? "text");
  const [rackId, setRackId] = useState<string>(editingCard?.rackId ?? defaultRackId);
  const [title, setTitle] = useState<string>(editingCard?.title ?? "");
  const [content, setContent] = useState<string>(editingCard?.content ?? initialContent ?? "");
  const [clipStyle, setClipStyle] = useState<ClipStyle>(editingCard?.clipStyle ?? "wood");
  const [imagePreview, setImagePreview] = useState<string>(initialImageUrl ?? "");
  const [newImageDataUrl, setNewImageDataUrl] = useState<string | undefined>(undefined);
  const [filePath, setFilePath] = useState<string>(editingCard?.filePath ?? "");
  const [fileExt, setFileExt] = useState<string>(editingCard?.fileExt ?? "");
  const [storageMode, setStorageMode] = useState<StorageMode>(
    editingCard?.storageMode ?? "reference"
  );
  const [url, setUrl] = useState<string>(editingCard?.url ?? "");
  const [fetchingTitle, setFetchingTitle] = useState(false);
  const [masked, setMasked] = useState<boolean>(Boolean(editingCard?.masked));
  const [expiryPreset, setExpiryPreset] = useState<ExpiryPreset>(() =>
    inferExpiryPreset(editingCard?.expiresAt)
  );
  const [expiresAt, setExpiresAt] = useState<number | undefined>(editingCard?.expiresAt);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  // A second submit can arrive before React has re-rendered the button as disabled (a fast double
  // click on 挂上去 / 保存). This ref makes the guard immediate, so a card is never saved twice.
  const savingRef = useRef(false);
  const [error, setError] = useState<string>("");
  const imageInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const textAreaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    titleInputRef.current?.focus();
  }, []);

  const handleImageFileChange = (file: File | undefined) => {
    if (!file || !file.type.startsWith("image/")) {
      setError("请选择图片文件（PNG / JPG / WebP）");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      if (result) {
        setImagePreview(result);
        setNewImageDataUrl(result);
        if (!title.trim()) {
          setTitle(file.name.replace(/\.[^.]+$/, ""));
        }
        setError("");
      }
    };
    reader.readAsDataURL(file);
  };

  const handleDocFileInput = async (file: File | undefined) => {
    if (!file) return;
    const ext = extractExt(file.name);
    setPicking(true);
    setError("");
    try {
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
        reader.readAsDataURL(file);
      });
      const saved = await saveDocumentBase64(file.name, dataUrl);
      setFilePath(saved.path);
      setFileExt(saved.ext ?? ext);
      setStorageMode("managed");
      if (!title.trim()) {
        setTitle(saved.name);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "读取文件失败");
    } finally {
      setPicking(false);
    }
  };

  const handlePickDocument = async () => {
    setError("");
    if (!isTauriEnv()) {
      docInputRef.current?.click();
      return;
    }
    setPicking(true);
    try {
      const picked = await pickDocumentFile();
      if (picked) {
        setFilePath(picked.path);
        setFileExt(picked.ext ?? extractExt(picked.path));
        setStorageMode("reference");
        if (!title.trim()) {
          setTitle(picked.name);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "选择文件失败");
    } finally {
      setPicking(false);
    }
  };

  const handlePickFolder = async () => {
    setError("");
    if (!isTauriEnv()) {
      setError("浏览器预览请直接粘贴本地文件夹路径");
      return;
    }
    setPicking(true);
    try {
      const picked = await pickFolder();
      if (picked) {
        setFilePath(picked.path);
        setFileExt("");
        setStorageMode("reference");
        if (!title.trim()) {
          setTitle(picked.name);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "选择文件夹失败");
    } finally {
      setPicking(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRef.current) return;
    setError("");

    if (kind === "text" && !content.trim()) {
      setError("请填写要挂上去的文本内容");
      return;
    }
    if (kind === "image" && !imagePreview && !editingCard?.imageFile) {
      setError("请先选择或粘贴一张图片");
      return;
    }
    if (kind === "file") {
      const trimmedPath = filePath.trim();
      if (!trimmedPath) {
        setError("请先选择一个文件");
        return;
      }
    }
    if (kind === "folder" && !filePath.trim()) {
      setError("请先选择或输入文件夹路径");
      return;
    }
    if (kind === "link" && !isValidHttpUrl(url)) {
      setError("请输入合法的 http:// 或 https:// 链接");
      return;
    }

    const trimmedPath = filePath.trim();
    const trimmedUrl = url.trim();
    const resolvedExt = kind === "file" ? (fileExt || extractExt(trimmedPath)) : undefined;
    const fallbackTitle =
      kind === "image"
        ? "常用图片"
        : kind === "file"
          ? extractBaseName(trimmedPath).replace(/\.[^.]+$/, "") || "文档"
          : kind === "folder"
            ? extractBaseName(trimmedPath) || "文件夹"
            : kind === "link"
              ? extractDomain(trimmedUrl)
              : content.trim().slice(0, 12);

    savingRef.current = true;
    setSaving(true);
    try {
      await onSave({
        id: editingCard?.id,
        rackId,
        kind,
        title: title.trim() || fallbackTitle,
        content: kind === "text" ? content : kind === "link" ? trimmedUrl : "",
        clipStyle,
        imageDataUrl: newImageDataUrl,
        existingImageFile: editingCard?.imageFile,
        filePath: kind === "file" || kind === "folder" ? trimmedPath : undefined,
        fileExt: resolvedExt,
        storageMode: kind === "file" || kind === "folder" ? storageMode : undefined,
        url: kind === "link" ? trimmedUrl : undefined,
        masked,
        expiresAt,
        existingFilePath: editingCard?.filePath,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败，请重试");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const kindLabel =
    kind === "image"
      ? "图片卡片"
      : kind === "file"
        ? "文件卡片"
        : kind === "folder"
          ? "文件夹指向"
          : kind === "link"
            ? "网页链接"
            : "文本卡片";

  const titlePlaceholder =
    kind === "image"
      ? "图片名称（如：收款码）"
      : kind === "file"
        ? "文档名称（默认取文件名）"
        : kind === "folder"
          ? "文件夹名称（默认取目录名）"
          : kind === "link"
            ? "网页标题（可自动获取或留空取域名）"
            : "简短标题（如：公司开票信息）";

  const insertTemplateVar = (token: string) => {
    const el = textAreaRef.current;
    if (!el) {
      setContent((prev) => prev + token);
      return;
    }
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const next = content.slice(0, start) + token + content.slice(end);
    setContent(next);
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2"
      onClick={onClose}
    >
      {/* The scrim hugs the sheet instead of dimming the whole, mostly transparent rack window */}
      <ModalScrim className="bg-black/15" />
      <motion.div
        initial={{ opacity: 0, y: -8, scale: 0.975 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -6, scale: 0.975 }}
        transition={{ type: "spring", stiffness: 400, damping: 32 }}
        onClick={(e) => e.stopPropagation()}
        onPaste={(e) => {
          const items = e.clipboardData?.items;
          if (!items) return;
          for (const item of items) {
            if (item.type.startsWith("image/")) {
              const file = item.getAsFile();
              if (file) {
                setKind("image");
                handleImageFileChange(file);
                e.preventDefault();
                return;
              }
            }
          }
        }}
        className="relative w-full max-w-[460px] h-[344px] max-h-[calc(100vh-16px)] flex flex-col rounded-[14px] border border-hairline bg-paper shadow-[0_24px_48px_-16px_rgba(28,27,24,0.28),0_4px_12px_-4px_rgba(28,27,24,0.08)] overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 py-1.5 border-b border-hairline shrink-0">
          <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-ink">
            {editingCard ? "编辑卡片" : "新增卡片"}
          </h2>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="p-1 rounded-[6px] text-ink-muted hover:text-ink hover:bg-hover-tint transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 min-h-0 overflow-y-auto modal-scroll px-4 py-2 flex flex-col gap-2">
          {/* Type segmented row: full-width 5 equal columns when creating */}
          {!editingCard ? (
            <div className="shrink-0 grid grid-cols-5 gap-0.5 rounded-[8px] bg-surface-subtle p-0.5 border border-hairline">
              {CARD_KINDS.map(({ value, label, Icon, resetPath }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setKind(value);
                    if (resetPath) {
                      setFilePath("");
                      setFileExt("");
                    }
                    setError("");
                  }}
                  className={`flex items-center justify-center gap-1 py-1 rounded-[6px] text-[11.5px] font-medium whitespace-nowrap transition-all ${
                    kind === value
                      ? "bg-paper text-ink shadow-[0_1px_2px_rgba(28,27,24,0.08)]"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  <Icon className="w-3 h-3 shrink-0" />
                  {label}
                </button>
              ))}
            </div>
          ) : (
            <div className="shrink-0 flex items-center justify-between px-0.5">
              <span className="text-[11.5px] font-medium text-ink-muted">{kindLabel}</span>
            </div>
          )}

          {/* Meta row: rack selector (left) & clip style switch (right) */}
          <div className="shrink-0 flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 min-w-0">
              <Layers className="w-3.5 h-3.5 text-ink-muted shrink-0" />
              <span className="text-[11.5px] text-ink-secondary shrink-0">挂架</span>
              <select
                value={rackId}
                onChange={(e) => setRackId(e.target.value)}
                className={`${SELECT_CLASS} max-w-[180px]`}
              >
                {racks.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="inline-flex h-[26px] items-center rounded-[7px] bg-surface-subtle p-0.5 border border-hairline shrink-0">
              <button
                type="button"
                onClick={() => setClipStyle("wood")}
                className={`h-full px-2.5 rounded-[5px] text-[11px] font-medium transition-all ${
                  clipStyle === "wood"
                    ? "bg-paper text-ink shadow-[0_1px_2px_rgba(28,27,24,0.08)]"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                木夹
              </button>
              <button
                type="button"
                onClick={() => setClipStyle("brass")}
                className={`h-full px-2.5 rounded-[5px] text-[11px] font-medium transition-all ${
                  clipStyle === "brass"
                    ? "bg-paper text-ink shadow-[0_1px_2px_rgba(28,27,24,0.08)]"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                黄铜
              </button>
            </div>
          </div>

          {/* Unified paper card container */}
          <div className="flex-1 min-h-[132px] flex flex-col rounded-[10px] border border-hairline bg-paper overflow-hidden transition-all focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/10">
            <input
              ref={titleInputRef}
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={titlePlaceholder}
              className="shrink-0 w-full bg-transparent px-3 py-1.5 text-[12.5px] leading-[1.4] font-medium text-ink placeholder:font-normal placeholder:text-ink-muted outline-none"
            />
            <div className="flex-1 min-h-0 flex flex-col border-t border-hairline">
              {kind === "text" ? (
                <>
                  <textarea
                    ref={textAreaRef}
                    rows={3}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    placeholder="输入要常驻挂起的文本内容…"
                    className="flex-1 min-h-0 w-full resize-none bg-transparent px-3 py-1.5 text-[12px] leading-[1.5] text-ink placeholder:text-ink-muted outline-none modal-scroll"
                  />
                  <div className="shrink-0 border-t border-hairline bg-surface-subtle/75 px-2 py-1 flex items-center gap-1 flex-nowrap overflow-x-auto no-scrollbar">
                    <span className="text-[10.5px] text-ink-muted shrink-0 pr-0.5 select-none">
                      变量
                    </span>
                    {TEMPLATE_VARS.map(({ token, label, Icon }) => (
                      <button
                        key={token}
                        type="button"
                        title={`插入 ${token}`}
                        aria-label={`插入${label}变量 ${token}`}
                        onClick={() => insertTemplateVar(token)}
                        className="group inline-flex items-center gap-0.5 px-1.5 py-[3px] rounded-[5px] text-[10.5px] font-medium leading-none whitespace-nowrap shrink-0 border border-hairline bg-paper/85 text-ink-secondary transition duration-150 hover:bg-paper hover:text-ink hover:border-accent/40 hover:shadow-[0_1px_2px_rgba(28,27,24,0.06)] active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                      >
                        <Icon className="w-2.5 h-2.5 stroke-[1.8] text-ink-muted transition-colors group-hover:text-current shrink-0" />
                        {label}
                      </button>
                    ))}
                  </div>
                </>
              ) : kind === "link" ? (
                <div className="flex-1 min-h-0 p-3 flex flex-col justify-center gap-2">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="url"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://example.com"
                      className="flex-1 min-w-0 rounded-[7px] border border-hairline bg-surface-subtle/60 px-2.5 py-1.5 text-[12px] text-ink placeholder:text-ink-muted outline-none focus:border-accent transition-colors"
                    />
                    <button
                      type="button"
                      disabled={fetchingTitle || !isValidHttpUrl(url)}
                      onClick={() => {
                        void (async () => {
                          setFetchingTitle(true);
                          setError("");
                          try {
                            const meta = await fetchLinkMetadata(url);
                            if (meta.title) setTitle(meta.title);
                          } catch (err) {
                            setError(err instanceof Error ? err.message : "获取标题失败");
                          } finally {
                            setFetchingTitle(false);
                          }
                        })();
                      }}
                      className="px-2.5 py-1.5 rounded-[7px] text-[11.5px] border border-hairline bg-surface-subtle text-ink hover:border-accent disabled:opacity-50 transition-colors shrink-0"
                    >
                      {fetchingTitle ? "获取中…" : "获取标题"}
                    </button>
                  </div>
                  <p className="text-[10.5px] text-ink-muted">
                    左键点击链接卡片将直接用系统默认浏览器打开
                  </p>
                </div>
              ) : kind === "image" ? (
                <div className="flex-1 min-h-0 p-2 flex flex-col">
                  <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleImageFileChange(e.target.files?.[0])}
                  />
                  <div
                    onClick={() => imageInputRef.current?.click()}
                    className="flex-1 min-h-0 rounded-[8px] border border-dashed border-hairline bg-surface-subtle hover:border-accent transition-colors cursor-pointer flex items-center justify-center overflow-hidden"
                  >
                    {imagePreview ? (
                      <img
                        src={imagePreview}
                        alt="预览"
                        className="max-h-full max-w-full object-contain"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-1.5 text-ink-muted">
                        <Upload className="w-4 h-4 stroke-[1.6]" />
                        <span className="text-[11.5px]">点击选择图片，或直接 {PASTE_SHORTCUT_LABEL} 粘贴</span>
                      </div>
                    )}
                  </div>
                </div>
              ) : kind === "file" ? (
                <div className="flex-1 min-h-0 p-2 flex flex-col gap-1.5">
                  <input
                    ref={docInputRef}
                    type="file"
                    className="hidden"
                    onChange={(e) => void handleDocFileInput(e.target.files?.[0])}
                  />
                  <button
                    type="button"
                    disabled={picking}
                    onClick={() => void handlePickDocument()}
                    className="flex-1 min-h-0 rounded-[8px] border border-dashed border-hairline bg-surface-subtle hover:border-accent transition-colors cursor-pointer flex flex-col items-center justify-center gap-1 px-3 text-ink-muted disabled:opacity-60"
                  >
                    <FileText className="w-4 h-4 stroke-[1.7] text-accent shrink-0" />
                    <span className="text-[12px] font-medium text-ink">
                      {picking
                        ? "正在打开文件选择…"
                        : filePath
                          ? "点击重新选择文件"
                          : "点击选择本地文件"}
                    </span>
                    <span className="text-[10.5px] text-ink-muted">
                      默认仅引用原路径，不复制大文件
                    </span>
                  </button>
                  {filePath && (
                    <div className="shrink-0 rounded-[7px] border border-hairline bg-surface-subtle px-2.5 py-1 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-ink-secondary truncate" title={filePath}>
                        {filePath}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isTauriEnv() && storageMode !== "managed" && (
                          <button
                            type="button"
                            disabled={picking}
                            onClick={() => {
                              void (async () => {
                                setPicking(true);
                                setError("");
                                try {
                                  const managed = await convertToManagedFile(filePath);
                                  setFilePath(managed.path);
                                  if (managed.ext) setFileExt(managed.ext);
                                  setStorageMode("managed");
                                } catch (err) {
                                  setError(err instanceof Error ? err.message : "转为托管副本失败");
                                } finally {
                                  setPicking(false);
                                }
                              })();
                            }}
                            className="px-1.5 py-0.5 rounded-[5px] text-[10px] font-medium border border-accent bg-accent/[0.08] text-accent hover:bg-accent/[0.14] transition-colors"
                          >
                            转为托管副本
                          </button>
                        )}
                        {storageMode === "managed" && (
                          <span className="px-1.5 py-0.5 rounded-[5px] text-[10px] font-medium border border-hairline bg-hover-tint text-ink-secondary">
                            已托管
                          </span>
                        )}
                        {(fileExt || extractExt(filePath)) && (
                          <span className="text-[10px] font-semibold uppercase text-accent shrink-0">
                            {fileExt || extractExt(filePath)}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex-1 min-h-0 p-2 flex flex-col gap-1.5">
                  <button
                    type="button"
                    disabled={picking}
                    onClick={() => void handlePickFolder()}
                    className="flex-1 min-h-0 rounded-[8px] border border-dashed border-hairline bg-surface-subtle hover:border-accent transition-colors cursor-pointer flex flex-col items-center justify-center gap-0.5 px-3 text-ink-muted disabled:opacity-60"
                  >
                    <FolderOpen className="w-4 h-4 stroke-[1.7] text-warm shrink-0" />
                    <span className="text-[12px] font-medium text-ink leading-tight">
                      {picking
                        ? "正在打开目录选择…"
                        : filePath
                          ? "重新选择文件夹"
                          : "选择要指向的文件夹"}
                    </span>
                    <span className="text-[10px] text-ink-muted leading-tight">
                      仅保存路径指向，不复制文件夹内容
                    </span>
                  </button>
                  <input
                    type="text"
                    value={filePath}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFilePath(val);
                      if (!title.trim() && val.trim()) {
                        setTitle(extractBaseName(val.trim()));
                      }
                    }}
                    placeholder={`或直接粘贴文件夹路径，例如 ${FOLDER_PATH_EXAMPLE}`}
                    className="shrink-0 h-[28px] w-full rounded-[7px] border border-hairline bg-surface-subtle/60 px-2.5 text-[11.5px] text-ink placeholder:text-ink-muted outline-none focus:border-accent transition-colors"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Bottom attributes row */}
          <div className="shrink-0 flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 select-none">
              <button
                type="button"
                role="switch"
                aria-checked={masked}
                aria-label="隐私遮罩"
                onClick={() => setMasked((prev) => !prev)}
                className={`relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  masked
                    ? "bg-accent border-accent"
                    : "bg-surface-subtle border-hairline"
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-[12px] w-[12px] rounded-full shadow-[0_1px_2px_rgba(28,27,24,0.2)] transition-transform ${
                    masked
                      ? "translate-x-[16px] bg-ink-inverse"
                      : "translate-x-[2px] bg-ink-muted/70"
                  }`}
                />
              </button>
              <button
                type="button"
                onClick={() => setMasked((prev) => !prev)}
                className="inline-flex items-center gap-1 text-[11.5px] text-ink-secondary hover:text-ink transition-colors cursor-pointer"
              >
                <Lock className={`w-3 h-3 ${masked ? "text-accent" : "text-ink-muted"}`} />
                <span>隐私遮罩</span>
              </button>
            </div>

            <div className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-secondary shrink-0">
              <Clock className="w-3 h-3 text-ink-muted" />
              <span>定时摘下</span>
              <select
                value={expiryPreset}
                onChange={(e) => {
                  const nextPreset = e.target.value as ExpiryPreset;
                  setExpiryPreset(nextPreset);
                  setExpiresAt(computeExpiryTimestamp(nextPreset));
                }}
                className={SELECT_CLASS}
              >
                <option value="none">不定时</option>
                {EXPIRY_OPTIONS.map(({ preset, label }) => (
                  <option key={preset} value={preset}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          </div>

          <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-1.5 border-t border-hairline bg-paper">
            <div className="min-w-0">
              {error && <p className="text-[11px] text-danger truncate">{error}</p>}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-[8px] text-[12px] text-ink-muted hover:text-ink hover:bg-hover-tint transition-colors"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={saving || picking}
                className="px-3.5 py-1.5 rounded-[8px] text-[12px] font-medium bg-ink text-ink-inverse hover:bg-ink/90 disabled:opacity-55 transition-colors"
              >
                {saving ? "保存中…" : editingCard ? "保存" : "挂上去"}
              </button>
            </div>
          </div>
        </form>
      </motion.div>
    </div>
  );
}
