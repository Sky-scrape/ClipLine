import { memo, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  AlertTriangle,
  Check,
  Clock,
  File,
  FileArchive,
  FileAudio,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Lock,
  Pencil,
  Pin,
  Presentation,
  Trash2,
} from "lucide-react";
import type { CardItem } from "../types";
import { formatRemainingTime } from "../lib/expiry";
import { DEFAULT_CARD_WIDTH, IMAGE_CARD_WIDTH } from "../lib/layout";
import { extractDomain, formatShortPath } from "../lib/pathAndUrl";
import { hasTemplateVariables } from "../lib/template";
import { Clothespin } from "./Clothespin";

interface HangingCardProps {
  card: CardItem;
  imageUrl?: string;
  isCopied: boolean;
  isSelected?: boolean;
  isPathMissing?: boolean;
  isDragging: boolean;
  shiftX?: number;
  snapX?: boolean;
  disableLayout?: boolean;
  isScrolling?: boolean;
  arcY: number;
  arcAngle: number;
  absIdx?: number;
  onRegisterMotionNode?: (
    cardId: string,
    absIdx: number,
    arcEl: HTMLDivElement | null,
    swayEl: HTMLDivElement | null,
    swayWeight: number
  ) => void;
  quickIndex?: number;
  dragEnabled: boolean;
  onCopy: (card: CardItem, shiftKey?: boolean) => void;
  onEdit: (card: CardItem) => void;
  onDelete: (card: CardItem) => void;
  onTogglePin: (card: CardItem) => void;
  onCardPointerDown: (card: CardItem, e: React.PointerEvent<HTMLDivElement>) => void;
  onCardContextMenu: (card: CardItem, e: React.MouseEvent<HTMLDivElement>) => void;
  onHoverPreviewStart?: (card: CardItem, rect: DOMRect) => void;
  onHoverPreviewEnd?: () => void;
  shouldSuppressClick: () => boolean;
}


type FileCategory = "doc" | "sheet" | "slide" | "archive" | "code" | "media" | "generic";

function makeFileTone(varName: string, label: string, category: FileCategory) {
  const color = `var(${varName})`;
  return {
    label,
    color,
    bg: `color-mix(in srgb, ${color} 11%, transparent)`,
    border: `color-mix(in srgb, ${color} 28%, transparent)`,
    category,
  };
}

function getFileVisual(ext?: string): {
  label: string;
  color: string;
  bg: string;
  border: string;
  category: FileCategory;
} {
  const normalized = (ext ?? "").toLowerCase();
  const label = normalized ? normalized.toUpperCase() : "FILE";

  if (normalized === "pdf") {
    return makeFileTone("--file-pdf", "PDF", "doc");
  }
  if (["doc", "docx", "txt", "md", "rtf", "odt"].includes(normalized)) {
    return makeFileTone("--file-doc", label, "doc");
  }
  if (["xls", "xlsx", "csv", "ods", "tsv"].includes(normalized)) {
    return makeFileTone("--file-sheet", label, "sheet");
  }
  if (["ppt", "pptx", "key", "odp"].includes(normalized)) {
    return makeFileTone("--file-slide", label, "slide");
  }
  if (["zip", "rar", "7z", "tar", "gz", "bz2", "xz"].includes(normalized)) {
    return makeFileTone("--file-archive", label, "archive");
  }
  if (
    [
      "ts", "tsx", "js", "jsx", "py", "rs", "go", "java", "c", "cpp", "h", "cs",
      "html", "css", "json", "yaml", "yml", "toml", "sql", "sh", "ps1", "xml",
    ].includes(normalized)
  ) {
    return makeFileTone("--file-code", label, "code");
  }
  if (
    ["mp3", "wav", "flac", "aac", "ogg", "m4a", "mp4", "mkv", "avi", "mov", "webm"].includes(
      normalized
    )
  ) {
    return makeFileTone("--file-media", label, "media");
  }
  return makeFileTone("--file-generic", label, "generic");
}

function renderFileCategoryIcon(category: FileCategory) {
  switch (category) {
    case "sheet":
      return <FileSpreadsheet className="w-4.5 h-4.5 stroke-[1.7]" />;
    case "slide":
      return <Presentation className="w-4.5 h-4.5 stroke-[1.7]" />;
    case "archive":
      return <FileArchive className="w-4.5 h-4.5 stroke-[1.7]" />;
    case "code":
      return <FileCode2 className="w-4.5 h-4.5 stroke-[1.7]" />;
    case "media":
      return <FileAudio className="w-4.5 h-4.5 stroke-[1.7]" />;
    case "doc":
      return <FileText className="w-4.5 h-4.5 stroke-[1.7]" />;
    default:
      return <File className="w-4.5 h-4.5 stroke-[1.7]" />;
  }
}


export const HangingCard = memo(function HangingCard({
  card,
  imageUrl,
  isCopied,
  isSelected = false,
  isPathMissing = false,
  isDragging,
  shiftX = 0,
  snapX = false,
  disableLayout = false,
  isScrolling = false,
  arcY,
  arcAngle,
  absIdx = 0,
  onRegisterMotionNode,
  quickIndex,
  dragEnabled,
  onCopy,
  onEdit,
  onDelete,
  onTogglePin,
  onCardPointerDown,
  onCardContextMenu,
  onHoverPreviewStart,
  onHoverPreviewEnd,
  shouldSuppressClick,
}: HangingCardProps) {
  const [hovered, setHovered] = useState(false);
  const arcLayerRef = useRef<HTMLDivElement | null>(null);
  const swayLayerRef = useRef<HTMLDivElement | null>(null);
  const rawTilt = card.tilt ?? 0;
  const baseTilt = Number(Math.max(-8, Math.min(8, rawTilt * 0.35)).toFixed(2));
  const isImage = card.kind === "image";
  const isFile = card.kind === "file";
  const isFolder = card.kind === "folder";
  const isLink = card.kind === "link";
  const isTemplate = card.kind === "text" && hasTemplateVariables(card.content);
  const remainingLabel = formatRemainingTime(card.expiresAt);
  const fileVisual = isFile ? getFileVisual(card.fileExt) : null;

  const tooltip =
    isImage
      ? `${card.title || "图片"} · 单击复制 · 左右拖动排序`
      : isFile
        ? `${card.title || "文档"}${card.filePath ? `\n${card.filePath}` : ""}\n单击打开文件 · 右键可复制或定位`
        : isFolder
          ? `${card.title || "文件夹"}${card.filePath ? `\n${card.filePath}` : ""}\n单击打开文件夹 · 右键可复制路径`
          : isLink
            ? `${card.title || "网页链接"}\n${card.url || card.content}\n单击在浏览器中打开`
            : `${card.title} · 单击复制 · 左右拖动排序`;

  const swayWeight = isImage ? 1.15 : isLink ? 0.96 : 1.0;
  const targetX = isDragging ? 0 : shiftX;

  useEffect(() => {
    if (!onRegisterMotionNode) return;
    onRegisterMotionNode(card.id, absIdx, arcLayerRef.current, swayLayerRef.current, swayWeight);
    return () => {
      onRegisterMotionNode(card.id, absIdx, null, null, swayWeight);
    };
  }, [onRegisterMotionNode, card.id, absIdx, swayWeight]);

  return (
    <motion.div
      data-card-id={card.id}
      layout={disableLayout || isDragging || isScrolling ? false : "position"}
      initial={isScrolling ? false : { opacity: 0, y: -10 }}
      animate={{
        opacity: 1,
        x: targetX,
        y: 0,
      }}
      exit={{ opacity: 0, y: 12, transition: { duration: 0.14 } }}
      transition={{
        x:
          isDragging || snapX || isScrolling
            ? { duration: 0 }
            : { type: "spring", stiffness: 440, damping: 36, mass: 0.85 },
        y:
          isDragging || snapX || isScrolling
            ? { duration: 0 }
            : disableLayout
              ? { type: "spring", stiffness: 440, damping: 36, mass: 0.85 }
              : { type: "spring", stiffness: 900, damping: 62 },
        layout: { type: "spring", stiffness: 420, damping: 34, mass: 0.85 },
        default: { type: "spring", stiffness: 300, damping: 24, mass: 0.85 },
      }}
      style={
        {
          zIndex: isDragging ? 50 : hovered ? 25 : 10,
          touchAction: "none",
        } as React.CSSProperties
      }
      onPointerDown={(e) => onCardPointerDown(card, e)}
      onContextMenu={(e) => onCardContextMenu(card, e)}
      onMouseEnter={(e) => {
        setHovered(true);
        onHoverPreviewStart?.(card, e.currentTarget.getBoundingClientRect());
      }}
      onMouseLeave={() => {
        setHovered(false);
        onHoverPreviewEnd?.();
      }}
      className={`relative shrink-0 select-none ${
        dragEnabled ? (isDragging ? "cursor-grabbing" : "cursor-grab") : "cursor-pointer"
      }`}
    >
      {/* Zero-React-re-render GPU compositor layer for scroll catenary & drag translation */}
      <div
        ref={arcLayerRef}
        className="card-arc-layer"
        style={{
          transform: isDragging
            ? `translate3d(var(--drag-x, 0px), var(--drag-y, ${arcY}px), 0)`
            : `translate3d(0px, ${arcY}px, 0)`,
          willChange: isDragging || isScrolling ? "transform" : undefined,
        }}
      >
      {/* Rotation lives on a non-layout wrapper so Framer Motion never overrides transformOrigin */}
      <motion.div
        initial={isScrolling ? false : { rotate: baseTilt - 4.5, scale: 0.96 }}
        animate={{
          rotate: isDragging
            ? 0
            : isCopied
              ? baseTilt + 1.8
              : hovered
                ? baseTilt + (baseTilt >= 0 ? 1.3 : -1.3)
                : baseTilt,
          scale: isDragging ? 1 : isCopied ? 0.975 : 1,
        }}
        exit={{ scale: 0.95, transition: { duration: 0.14 } }}
        transition={{
          rotate: isDragging || (isScrolling && !hovered && !isCopied)
            ? { duration: 0 }
            : { type: "spring", stiffness: 240, damping: 20, mass: 0.9 },
          scale: isDragging
            ? { duration: 0 }
            : { type: "spring", stiffness: 320, damping: 24, mass: 0.8 },
        }}
        style={{ transformOrigin: "50% 6px" }}
      >
      <div
        ref={swayLayerRef}
        className="card-sway-layer relative pt-[16px]"
        style={
          {
            transformOrigin: "50% 6px",
            transform: isDragging
              ? "rotate(var(--drag-tilt, 0deg)) scale(var(--drag-scale, 1.025))"
              : `rotate(calc(var(--rail-sway, 0deg) * ${swayWeight} + ${(arcAngle * 0.25).toFixed(2)}deg))`,
          } as React.CSSProperties
        }
      >
      {/* Slim clothespin seated right on the curved rope (rope line sits at y = 6px) */}
      <div
        className={`absolute left-1/2 -translate-x-1/2 z-20 ${
          (card.clipStyle ?? "wood") === "brass" ? "top-[0px]" : "top-[-6px]"
        }`}
      >
        <Clothespin styleType={card.clipStyle ?? "wood"} pinned={Boolean(card.pinned)} />
      </div>

      {/* Archival cotton index card / photo print / file / folder */}
      <div
        role="button"
        tabIndex={0}
        draggable={false}
        onClick={(e) => {
          if (shouldSuppressClick()) return;
          onCopy(card, e.shiftKey);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onCopy(card, e.shiftKey);
          }
        }}
        title={isImage ? undefined : tooltip}
        style={{ width: isImage ? IMAGE_CARD_WIDTH : DEFAULT_CARD_WIDTH }}
        className={`group relative flex flex-col rounded-[11px] border outline-none focus-visible:ring-1 focus-visible:ring-[#2C4A63]/35 ${
          isImage ? "h-[168px] p-1.5 pb-2.5" : "h-[168px] px-3.5 pt-4 pb-3.5"
        } paper-card ${isDragging ? "paper-card-dragging border-hairline" : ""} ${
          isPathMissing ? "opacity-65 grayscale-[0.45]" : ""
        } ${
          isCopied
            ? "border-accent"
            : isSelected
              ? "border-accent ring-2 ring-[#2C4A63]/35"
              : "border-hairline hover:border-hairline"
        }`}
      >
        {/* Subtle quick-paste index badge (Alt+1..9 / Ctrl+1..9) */}
        {quickIndex !== undefined && quickIndex >= 1 && quickIndex <= 9 && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-2 left-2 z-10 inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-[4px] bg-paper/90 border border-hairline text-[9.5px] font-mono font-semibold text-ink-muted shadow-[0_1px_2px_rgba(0,0,0,0.05)]"
          >
            {quickIndex}
          </span>
        )}

        {/* Quiet hover micro-actions */}
        <div
          className={`absolute top-2 right-2 z-10 flex items-center gap-0.5 rounded-[7px] bg-paper backdrop-blur-md border border-hairline p-0.5 shadow-[0_2px_8px_rgba(28,27,24,0.08)] transition-all duration-150 ${
            hovered && !isDragging
              ? "opacity-100 translate-y-0"
              : "opacity-0 -translate-y-0.5 pointer-events-none"
          }`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => onTogglePin(card)}
            title={card.pinned ? "取消固定" : "固定在最前"}
            className={`p-1 rounded-[5px] transition-colors ${
              card.pinned
                ? "text-accent bg-accent"
                : "text-ink-muted hover:text-ink hover:bg-hover-tint"
            }`}
          >
            <Pin className={`w-3 h-3 ${card.pinned ? "fill-current" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => onEdit(card)}
            title="编辑"
            className="p-1 rounded-[5px] text-ink-muted hover:text-ink hover:bg-hover-tint transition-colors"
          >
            <Pencil className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => onDelete(card)}
            title="摘下"
            className="p-1 rounded-[5px] text-ink-muted hover:text-[#A63D33] hover:bg-[#A63D33]/8 transition-colors"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>

        {isImage ? (
          <>
            <div className="relative w-full flex-1 mt-1 rounded-[6px] overflow-hidden bg-surface-subtle ring-1 ring-inset ring-black/[0.06] flex items-center justify-center">
              {imageUrl ? (
                <>
                  <img
                    src={imageUrl}
                    alt={card.title || "图片卡片"}
                    draggable={false}
                    className={`w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02] ${
                      card.masked ? "blur-[12px] scale-105" : ""
                    }`}
                  />
                  {card.masked && (
                    <div className="absolute inset-0 bg-ink flex items-center justify-center">
                      <span className="w-7 h-7 rounded-full bg-paper text-ink-secondary flex items-center justify-center shadow-xs">
                        <Lock className="w-3.5 h-3.5 stroke-[1.9]" />
                      </span>
                    </div>
                  )}
                </>
              ) : (
                <div className="flex flex-col items-center gap-1 text-ink-muted">
                  <ImageIcon className="w-4 h-4 stroke-[1.6]" />
                  <span className="text-[10.5px]">加载中</span>
                </div>
              )}
            </div>
            <div className="mt-2 px-1 flex items-center justify-between gap-1.5">
              <span className="text-[11.5px] font-medium text-ink-secondary truncate tracking-[-0.01em]">
                {card.title || "未命名图片"}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                {card.masked && (
                  <Lock className="w-2.5 h-2.5 text-ink-muted" />
                )}
                {card.pinned && (
                  <Pin className="w-2.5 h-2.5 text-accent fill-current opacity-80" />
                )}
              </div>
            </div>
          </>
        ) : isFile && fileVisual ? (
          <div className="flex flex-col justify-between min-h-0 flex-1">
            <div className="flex items-center">
              <div
                className="w-9 h-9 rounded-[8px] flex items-center justify-center border shrink-0"
                style={{
                  backgroundColor: fileVisual.bg,
                  borderColor: fileVisual.border,
                  color: fileVisual.color,
                }}
              >
                {renderFileCategoryIcon(fileVisual.category)}
              </div>
            </div>

            <div className="flex flex-col gap-1 mt-2 min-h-0">
              <div className="flex items-center gap-1">
                {card.pinned && (
                  <Pin className="w-2.5 h-2.5 text-accent fill-current shrink-0 opacity-80" />
                )}
                <h3 className="text-[12.5px] font-semibold text-ink line-clamp-2 leading-[1.35] tracking-[-0.01em] break-all">
                  {card.title || "未命名文档"}
                </h3>
              </div>
              {card.filePath && (
                <p className="text-[10.5px] leading-[1.4] text-ink-muted truncate flex items-center gap-1">
                  {card.masked ? (
                    <>
                      <Lock className="w-2.5 h-2.5 shrink-0" />
                      <span>••••••••</span>
                    </>
                  ) : (
                    formatShortPath(card.filePath)
                  )}
                </p>
              )}
            </div>

            <div className="mt-auto pt-1.5 flex items-center justify-between gap-1 text-[10px] text-ink-muted">
              {isPathMissing ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[5px] text-[10px] font-medium leading-none border border-[#A63D33]/25 bg-[#A63D33]/[0.08] text-[#A63D33]">
                  <AlertTriangle className="w-2.5 h-2.5" />
                  路径失效
                </span>
              ) : card.storageMode === "managed" ? (
                <span className="text-[10px] text-ink-muted">托管</span>
              ) : (
                <span />
              )}
              <span
                className="px-1.5 py-0.5 rounded-[5px] text-[10px] font-semibold leading-none tracking-[0.04em] border shrink-0"
                style={{
                  color: fileVisual.color,
                  backgroundColor: fileVisual.bg,
                  borderColor: fileVisual.border,
                }}
              >
                {fileVisual.label}
              </span>
            </div>
          </div>
        ) : isFolder ? (
          <div className="flex flex-col justify-between min-h-0 flex-1">
            <div className="flex items-center">
              <div className="w-9 h-9 rounded-[8px] flex items-center justify-center border border-warm bg-warm/[0.08] text-warm shrink-0">
                {hovered ? (
                  <FolderOpen className="w-4.5 h-4.5 stroke-[1.7]" />
                ) : (
                  <Folder className="w-4.5 h-4.5 stroke-[1.7]" />
                )}
              </div>
            </div>

            <div className="flex flex-col gap-1 mt-2 min-h-0">
              <div className="flex items-center gap-1">
                {card.pinned && (
                  <Pin className="w-2.5 h-2.5 text-accent fill-current shrink-0 opacity-80" />
                )}
                <h3 className="text-[12.5px] font-semibold text-ink line-clamp-2 leading-[1.35] tracking-[-0.01em] break-all">
                  {card.title || "文件夹"}
                </h3>
              </div>
              {card.filePath && (
                <p className="text-[10.5px] leading-[1.4] text-ink-muted truncate flex items-center gap-1">
                  {card.masked ? (
                    <>
                      <Lock className="w-2.5 h-2.5 shrink-0" />
                      <span>••••••••</span>
                    </>
                  ) : (
                    formatShortPath(card.filePath)
                  )}
                </p>
              )}
            </div>

            <div className="mt-auto pt-1.5 flex items-center justify-between gap-1 text-[10px] text-ink-muted">
              {isPathMissing ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[5px] text-[10px] font-medium leading-none border border-[#A63D33]/25 bg-[#A63D33]/[0.08] text-[#A63D33]">
                  <AlertTriangle className="w-2.5 h-2.5" />
                  路径失效
                </span>
              ) : (
                <span />
              )}
              <span className="px-1.5 py-0.5 rounded-[5px] text-[10px] font-medium leading-none tracking-[0.02em] border border-warm bg-warm/[0.07] text-warm shrink-0">
                文件夹
              </span>
            </div>
          </div>
        ) : isLink ? (
          <div className="flex flex-col justify-between min-h-0 flex-1">
            <div className="flex items-center">
              <div className="w-9 h-9 rounded-[8px] flex items-center justify-center border border-accent bg-accent/[0.08] text-accent shrink-0">
                <Globe className="w-4.5 h-4.5 stroke-[1.7]" />
              </div>
            </div>

            <div className="flex flex-col gap-1 mt-2 min-h-0">
              <div className="flex items-center gap-1">
                {card.pinned && (
                  <Pin className="w-2.5 h-2.5 text-accent fill-current shrink-0 opacity-80" />
                )}
                {card.masked && (
                  <Lock className="w-2.5 h-2.5 text-ink-muted shrink-0" />
                )}
                <h3 className="text-[12.5px] font-semibold text-ink line-clamp-2 leading-[1.35] tracking-[-0.01em] break-all">
                  {card.title || extractDomain(card.url || card.content)}
                </h3>
              </div>
              <p className="text-[10.5px] leading-[1.4] text-ink-muted truncate">
                {card.masked
                  ? "••••••••"
                  : (() => {
                      const raw = card.url || card.content;
                      const dom = extractDomain(raw);
                      if (card.title === dom) {
                        return raw.replace(/^https?:\/\//i, "").replace(/\/$/, "");
                      }
                      return dom;
                    })()}
              </p>
            </div>

            <div className="mt-auto pt-1.5 flex items-center justify-between gap-1 text-[10px] text-ink-muted">
              {remainingLabel ? (
                <span className="inline-flex items-center gap-0.5 text-warm">
                  <Clock className="w-2.5 h-2.5" />
                  {remainingLabel}
                </span>
              ) : (
                <span />
              )}
              <span className="px-1.5 py-0.5 rounded-[5px] text-[10px] font-medium leading-none tracking-[0.02em] border border-accent bg-accent/[0.07] text-accent shrink-0">
                链接
              </span>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5 min-h-0 flex-1 overflow-hidden">
            <div className="flex items-center gap-1 pr-1">
              {card.pinned && (
                <Pin className="w-2.5 h-2.5 text-accent fill-current shrink-0 opacity-80" />
              )}
              {card.masked && (
                <Lock className="w-2.5 h-2.5 text-ink-muted shrink-0" />
              )}
              <h3 className="text-[12.5px] font-semibold text-ink truncate tracking-[-0.01em]">
                {card.title || "便签"}
              </h3>
            </div>
            <p
              className={`flex-1 text-[11.5px] leading-[1.62] text-ink-secondary whitespace-pre-wrap break-words overflow-hidden text-fade-mask ${
                card.masked ? "blur-[5px] select-none opacity-75" : ""
              }`}
            >
              {card.masked ? "••••••••••••••••••••••••••••••" : card.content}
            </p>
            {(isTemplate || remainingLabel) && (
              <div className="mt-auto pt-1 flex items-center justify-between gap-1 text-[10px] text-ink-muted">
                {remainingLabel ? (
                  <span className="inline-flex items-center gap-0.5 text-warm">
                    <Clock className="w-2.5 h-2.5" />
                    {remainingLabel}
                  </span>
                ) : (
                  <span />
                )}
                {isTemplate && (
                  <span className="px-1 py-0.5 rounded-[4px] font-mono text-[9.5px] leading-none border border-accent bg-accent/[0.07] text-accent">
                    {"{{}}"}
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {/* Restrained frosted-paper copied/opened confirmation */}
        {isCopied && (
          <div className="absolute inset-0 rounded-[10px] bg-paper backdrop-blur-[3px] flex flex-col items-center justify-center gap-1.5 text-ink">
            <div className="w-6 h-6 rounded-full bg-accent text-ink-inverse flex items-center justify-center shadow-xs">
              <Check className="w-3.5 h-3.5 stroke-[2.4]" />
            </div>
            <span className="text-[11.5px] font-medium tracking-[0.02em] text-accent">
              {isFolder || isFile ? "已打开" : "已复制"}
            </span>
          </div>
        )}
      </div>
      </div>
      </motion.div>
      </div>
    </motion.div>
  );
});
