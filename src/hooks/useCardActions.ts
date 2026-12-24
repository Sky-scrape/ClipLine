import { useCallback, useRef } from "react";
import { FILE_MANAGER_NAME } from "../lib/platform";
import type {
  AppSettings,
  CardItem,
  CardKind,
  ClipboardHistoryItem,
  ClipboardPayload,
  ClipStyle,
  RackStore,
  StorageMode,
} from "../types";
import {
  autoPasteAfterCopy,
  convertToManagedFile,
  copyClipboardHistoryItem,
  copyFile,
  copyImage,
  copyText,
  deleteImage,
  deleteStoredFile,
  fetchLinkMetadata,
  openImage,
  openPath,
  pickDocumentFile,
  pickFolder,
  promoteClipboardHistoryItem,
  readClipboard,
  revealInExplorer,
  saveDocumentBase64,
  saveImageBase64,
  toAssetUrl,
} from "../lib/bridge";
import { extractDomain, extractExt, isValidHttpUrl } from "../lib/pathAndUrl";
import { recordCardUsage } from "../lib/search";
import { playClipSound } from "../lib/sound";
import {
  hasTemplateVariables,
  needsClipboardVariable,
  resolveTemplateVariables,
} from "../lib/template";
import { insertCardIntoRack, normalizeRackCards } from "./useRackStore";

export function randomTilt(): number {
  return Number(((Math.random() - 0.5) * 1.6).toFixed(2));
}

export function randomClipStyle(): ClipStyle {
  return Math.random() > 0.45 ? "wood" : "brass";
}

export function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export interface SaveCardPayload {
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
}

interface UseCardActionsOptions {
  store: RackStore | null;
  activeRackId: string;
  settings: AppSettings;
  persistStore: (updater: (prev: RackStore) => RackStore, opts?: { immediate?: boolean }) => void;
  setImageCache: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setPathExistsMap: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  setCopiedCardId: React.Dispatch<React.SetStateAction<string | null>>;
  railRef: React.RefObject<HTMLDivElement | null>;
  clearHoverPreview: () => void;
  canAutoClose: (shiftKey?: boolean) => boolean;
  closeRack: () => Promise<void>;
  closeOverlay: () => void;
  showToast: (message: string) => void;
}

export function useCardActions({
  store,
  activeRackId,
  settings,
  persistStore,
  setImageCache,
  setPathExistsMap,
  setCopiedCardId,
  railRef,
  clearHoverPreview,
  canAutoClose,
  closeRack,
  closeOverlay,
  showToast,
}: UseCardActionsOptions) {
  // Prevents rapid duplicate copy + auto-paste pairs from interleaving.
  const copyOpInFlightRef = useRef(false);
  const copyOpTokenRef = useRef(0);

  const hydrateLinkTitle = useCallback(
    (cardId: string, targetUrl: string) => {
      void fetchLinkMetadata(targetUrl)
        .then((meta) => {
          if (meta.title) {
            persistStore((prev) => ({
              ...prev,
              cards: prev.cards.map((c) => (c.id === cardId ? { ...c, title: meta.title } : c)),
            }));
          }
        })
        .catch(() => {});
    },
    [persistStore]
  );

  // Unified card creation path for clipboard paste, history promote, and browser drop.
  const createCardFromPayload = useCallback(
    (
      payload: ClipboardPayload,
      rackId: string,
      opts?: { defaultClipStyle?: ClipStyle; toastPrefix?: string }
    ): boolean => {
      const clipStyle = opts?.defaultClipStyle ?? randomClipStyle();
      const now = Date.now();

      if (payload.kind === "folder" && payload.filePath) {
        const newCard: CardItem = {
          id: makeId("card"),
          rackId,
          kind: "folder",
          title: payload.fileName || "文件夹",
          content: "",
          filePath: payload.filePath,
          storageMode: payload.storageMode ?? "reference",
          clipStyle,
          tilt: randomTilt(),
          pinned: false,
          createdAt: now,
        };
        playClipSound("hang", clipStyle, settings.soundEnabled);
        persistStore((prev) => ({ ...prev, cards: insertCardIntoRack(prev.cards, newCard) }));
        showToast(`${opts?.toastPrefix ?? "已挂入"}文件夹「${newCard.title}」`);
        return true;
      }

      if (payload.kind === "file" && payload.filePath) {
        const newCard: CardItem = {
          id: makeId("card"),
          rackId,
          kind: "file",
          title: payload.fileName || "文件",
          content: "",
          filePath: payload.filePath,
          fileExt: payload.fileExt,
          storageMode: payload.storageMode ?? "reference",
          clipStyle,
          tilt: randomTilt(),
          pinned: false,
          createdAt: now,
        };
        playClipSound("hang", clipStyle, settings.soundEnabled);
        persistStore((prev) => ({ ...prev, cards: insertCardIntoRack(prev.cards, newCard) }));
        showToast(`${opts?.toastPrefix ?? "已挂入"}文件「${newCard.title}」`);
        return true;
      }

      if (payload.kind === "image" && payload.imageFile) {
        const thumbUrl = payload.thumbPath ? toAssetUrl(payload.thumbPath) : payload.dataUrl;
        if (thumbUrl) {
          setImageCache((prev) => ({ ...prev, [payload.imageFile!]: thumbUrl }));
        }
        const newCard: CardItem = {
          id: makeId("card"),
          rackId,
          kind: "image",
          title:
            payload.fileName ||
            `截图 ${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`,
          content: "",
          imageFile: payload.imageFile,
          clipStyle,
          tilt: randomTilt(),
          pinned: false,
          createdAt: now,
        };
        playClipSound("hang", clipStyle, settings.soundEnabled);
        persistStore((prev) => ({ ...prev, cards: insertCardIntoRack(prev.cards, newCard) }));
        showToast(`${opts?.toastPrefix ?? "已挂入"}图片`);
        return true;
      }

      if (payload.kind === "link" && payload.text) {
        const targetUrl = payload.text.trim();
        const cardId = makeId("card");
        const newCard: CardItem = {
          id: cardId,
          rackId,
          kind: "link",
          title: payload.fileName || extractDomain(targetUrl),
          content: targetUrl,
          url: targetUrl,
          clipStyle,
          tilt: randomTilt(),
          pinned: false,
          createdAt: now,
        };
        playClipSound("hang", clipStyle, settings.soundEnabled);
        persistStore((prev) => ({ ...prev, cards: insertCardIntoRack(prev.cards, newCard) }));
        showToast(`${opts?.toastPrefix ?? "已挂入"}网页链接`);
        hydrateLinkTitle(cardId, targetUrl);
        return true;
      }

      if (payload.kind === "text" && payload.text) {
        const firstLine = payload.text.trim().split(/\r?\n/)[0] ?? "";
        const newCard: CardItem = {
          id: makeId("card"),
          rackId,
          kind: "text",
          title: firstLine.slice(0, 14) || "新便签",
          content: payload.text,
          clipStyle,
          tilt: randomTilt(),
          pinned: false,
          createdAt: now,
        };
        playClipSound("hang", clipStyle, settings.soundEnabled);
        persistStore((prev) => ({ ...prev, cards: insertCardIntoRack(prev.cards, newCard) }));
        showToast(`${opts?.toastPrefix ?? "已挂入"}文本`);
        return true;
      }

      return false;
    },
    [hydrateLinkTitle, persistStore, setImageCache, settings.soundEnabled, showToast]
  );

  // Primary click action: opens link/file/folder cards, copies text/image cards.
  const handleActivateCard = useCallback(
    async (card: CardItem, shiftKey = false) => {
      clearHoverPreview();
      const finishWithFeedback = (toastMessage: string) => {
        setCopiedCardId(card.id);
        showToast(toastMessage);
        window.setTimeout(() => {
          setCopiedCardId((curr) => (curr === card.id ? null : curr));
          if (canAutoClose(shiftKey)) {
            void closeRack();
          }
        }, 420);
      };

      try {
        if (card.kind === "link") {
          const targetUrl = card.url || card.content;
          if (!targetUrl) {
            showToast("链接地址为空");
            return;
          }
          await openPath(targetUrl);
          recordCardUsage(card.id);
          playClipSound("copy", card.clipStyle, settings.soundEnabled);
          finishWithFeedback(`已打开「${card.title || extractDomain(targetUrl)}」`);
          return;
        }

        if (card.kind === "folder" || card.kind === "file") {
          if (!card.filePath) {
            showToast(card.kind === "folder" ? "文件夹路径为空" : "文件路径为空");
            return;
          }
          await openPath(card.filePath);
          recordCardUsage(card.id);
          playClipSound("copy", card.clipStyle, settings.soundEnabled);
          finishWithFeedback(`已打开「${card.title || (card.kind === "folder" ? "文件夹" : "文档")}」`);
          return;
        }

        if (copyOpInFlightRef.current) return;
        copyOpInFlightRef.current = true;
        const opToken = ++copyOpTokenRef.current;
        try {
          if (card.kind === "image" && card.imageFile) {
            await copyImage(card.imageFile);
          } else {
            let textToCopy = card.content;
            if (hasTemplateVariables(textToCopy)) {
              let clipText = "";
              if (needsClipboardVariable(textToCopy)) {
                try {
                  const payload = await readClipboard();
                  if ((payload.kind === "text" || payload.kind === "link") && payload.text) {
                    clipText = payload.text;
                  }
                } catch {
                  clipText = "";
                }
              }
              textToCopy = resolveTemplateVariables(textToCopy, clipText);
            }
            await copyText(textToCopy);
          }

          if (opToken !== copyOpTokenRef.current) return;
          recordCardUsage(card.id);
          playClipSound("copy", card.clipStyle, settings.soundEnabled);

          const copyToast = `已复制「${card.title || (card.kind === "image" ? "图片" : "便签")}」`;

          if (settings.autoPaste && canAutoClose(shiftKey)) {
            // Zero-dead-wait auto-paste: immediately fold rack and trigger OS-focus-confirmed paste
            void closeRack();
            await autoPasteAfterCopy().catch(() => {});
            return;
          }

          finishWithFeedback(copyToast);
        } finally {
          if (opToken === copyOpTokenRef.current) {
            copyOpInFlightRef.current = false;
          }
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "操作失败");
      }
    },
    [
      canAutoClose,
      clearHoverPreview,
      closeRack,
      setCopiedCardId,
      settings.autoPaste,
      settings.soundEnabled,
      showToast,
    ]
  );

  const handleCopyFileCard = useCallback(
    async (card: CardItem) => {
      if (!card.filePath) {
        showToast("文件路径为空");
        return;
      }
      try {
        await copyFile(card.filePath);
        setCopiedCardId(card.id);
        showToast(`已复制文件「${card.title || "文档"}」`);
        window.setTimeout(() => {
          setCopiedCardId((curr) => (curr === card.id ? null : curr));
        }, 420);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "复制文件失败");
      }
    },
    [setCopiedCardId, showToast]
  );

  const handleOpenCard = useCallback(
    async (card: CardItem) => {
      const isImage = card.kind === "image";
      const target = isImage ? card.imageFile : card.filePath;
      if (!target) {
        showToast(isImage ? "图片数据为空" : "目标路径为空");
        return;
      }
      try {
        if (isImage) {
          await openImage(target);
        } else {
          await openPath(target);
        }
        showToast(
          `已打开「${card.title || (isImage ? "图片" : card.kind === "folder" ? "文件夹" : "文档")}」`
        );
        if (canAutoClose()) {
          window.setTimeout(() => void closeRack(), 260);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "打开失败");
      }
    },
    [canAutoClose, closeRack, showToast]
  );

  const handleRevealInExplorer = useCallback(
    async (card: CardItem) => {
      if (!card.filePath) {
        showToast("目标路径为空");
        return;
      }
      try {
        await revealInExplorer(card.filePath);
        showToast(`已在${FILE_MANAGER_NAME}中定位`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "定位失败");
      }
    },
    [showToast]
  );

  const handleCopyCardTarget = useCallback(
    async (card: CardItem) => {
      const target = card.kind === "link" ? card.url || card.content : card.filePath;
      if (!target) {
        showToast(card.kind === "link" ? "链接地址为空" : "目标路径为空");
        return;
      }
      try {
        await copyText(target);
        showToast(card.kind === "link" ? "已复制链接" : "已复制路径");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "复制失败");
      }
    },
    [showToast]
  );

  const handleHangFromClipboard = useCallback(async () => {
    if (!store) return;
    try {
      const payload = await readClipboard();
      if (!createCardFromPayload(payload, activeRackId)) {
        showToast("剪贴板为空");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "读取剪贴板失败");
    }
  }, [activeRackId, createCardFromPayload, showToast, store]);

  const handleCopyHistoryItem = useCallback(
    async (item: ClipboardHistoryItem) => {
      if (copyOpInFlightRef.current) return;
      copyOpInFlightRef.current = true;
      const opToken = ++copyOpTokenRef.current;
      try {
        await copyClipboardHistoryItem(item.id);
        if (opToken !== copyOpTokenRef.current) return;
        playClipSound("copy", "wood", settings.soundEnabled);
        closeOverlay();
        if (settings.autoPaste && canAutoClose()) {
          void closeRack();
          await autoPasteAfterCopy().catch(() => {});
          return;
        }
        showToast("已复制到剪贴板");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "复制失败");
      } finally {
        if (opToken === copyOpTokenRef.current) {
          copyOpInFlightRef.current = false;
        }
      }
    },
    [canAutoClose, closeOverlay, closeRack, settings.autoPaste, settings.soundEnabled, showToast]
  );

  const handlePromoteHistoryItem = useCallback(
    async (item: ClipboardHistoryItem) => {
      try {
        const payload = await promoteClipboardHistoryItem(item.id);
        const created = createCardFromPayload(payload, activeRackId, {
          defaultClipStyle: payload.kind === "link" ? "brass" : "wood",
          toastPrefix: "已夹上",
        });
        if (created) {
          closeOverlay();
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "操作失败");
      }
    },
    [activeRackId, closeOverlay, createCardFromPayload, showToast]
  );

  const handleSaveCard = useCallback(
    async (payload: SaveCardPayload) => {
      let imageFile = payload.existingImageFile;
      if (payload.kind === "image" && payload.imageDataUrl) {
        const saved = await saveImageBase64(payload.imageDataUrl);
        if (imageFile && imageFile !== saved.imageFile) {
          void deleteImage(imageFile);
        }
        imageFile = saved.imageFile;
        if (saved.thumbUrl) {
          setImageCache((prev) => ({ ...prev, [saved.imageFile]: saved.thumbUrl! }));
        }
      }

      if (
        payload.kind === "file" &&
        payload.existingFilePath &&
        payload.filePath &&
        payload.existingFilePath !== payload.filePath
      ) {
        void deleteStoredFile(payload.existingFilePath);
      }

      if (payload.id) {
        persistStore((prev) => {
          const updated = prev.cards.map((c) =>
            c.id === payload.id
              ? {
                  ...c,
                  rackId: payload.rackId,
                  title: payload.title,
                  content: payload.content,
                  clipStyle: payload.clipStyle,
                  imageFile,
                  filePath: payload.filePath ?? c.filePath,
                  fileExt: payload.fileExt ?? c.fileExt,
                  storageMode: payload.storageMode ?? c.storageMode,
                  url: payload.url ?? c.url,
                  masked: payload.masked ?? c.masked,
                  expiresAt: payload.expiresAt,
                }
              : c
          );
          return {
            ...prev,
            activeRackId: payload.rackId,
            cards: normalizeRackCards(updated, payload.rackId),
          };
        });
        showToast("已更新");
      } else {
        const newCard: CardItem = {
          id: makeId("card"),
          rackId: payload.rackId,
          kind: payload.kind,
          title: payload.title,
          content: payload.content,
          imageFile,
          filePath: payload.filePath,
          fileExt: payload.fileExt,
          storageMode: payload.storageMode,
          url: payload.url,
          masked: payload.masked,
          expiresAt: payload.expiresAt,
          clipStyle: payload.clipStyle,
          tilt: randomTilt(),
          pinned: false,
          createdAt: Date.now(),
        };
        playClipSound("hang", payload.clipStyle, settings.soundEnabled);
        persistStore((prev) => ({
          ...prev,
          activeRackId: payload.rackId,
          cards: insertCardIntoRack(prev.cards, newCard),
        }));
        showToast("已挂上");
      }
    },
    [persistStore, setImageCache, settings.soundEnabled, showToast]
  );

  const handleDeleteCard = useCallback(
    (card: CardItem) => {
      if (card.imageFile) {
        void deleteImage(card.imageFile);
      }
      if (card.kind === "file" && card.filePath && card.storageMode === "managed") {
        void deleteStoredFile(card.filePath);
      }
      persistStore((prev) => ({
        ...prev,
        cards: prev.cards.filter((c) => c.id !== card.id),
      }));
      showToast("已摘下");
    },
    [persistStore, showToast]
  );

  const handleConvertToManaged = useCallback(
    async (card: CardItem) => {
      if (card.kind !== "file" || !card.filePath || card.storageMode === "managed") return;
      try {
        const managed = await convertToManagedFile(card.filePath);
        persistStore((prev) => ({
          ...prev,
          cards: prev.cards.map((c) =>
            c.id === card.id
              ? {
                  ...c,
                  filePath: managed.path,
                  fileExt: managed.ext ?? c.fileExt,
                  storageMode: "managed",
                }
              : c
          ),
        }));
        showToast("已转为托管副本");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "转为托管副本失败");
      }
    },
    [persistStore, showToast]
  );

  const handleRelocateCardPath = useCallback(
    async (card: CardItem) => {
      try {
        const picked = card.kind === "folder" ? await pickFolder() : await pickDocumentFile();
        if (!picked) return;
        if (card.kind === "file" && card.filePath && card.storageMode === "managed") {
          void deleteStoredFile(card.filePath);
        }
        persistStore((prev) => ({
          ...prev,
          cards: prev.cards.map((c) =>
            c.id === card.id
              ? {
                  ...c,
                  filePath: picked.path,
                  fileExt:
                    card.kind === "file" ? (picked.ext ?? extractExt(picked.path)) : undefined,
                  storageMode: "reference",
                }
              : c
          ),
        }));
        setPathExistsMap((prev) => ({ ...prev, [picked.path]: true }));
        showToast("已重新定位路径");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "重新定位失败");
      }
    },
    [persistStore, setPathExistsMap, showToast]
  );

  const handleTogglePinCard = useCallback(
    (card: CardItem) => {
      const nextPinned = !card.pinned;
      persistStore((prev) => {
        const target = prev.cards.find((c) => c.id === card.id);
        if (!target) return prev;
        const updatedCard: CardItem = { ...target, pinned: nextPinned };
        const rest = prev.cards
          .filter((c) => c.id !== card.id)
          .map((c) =>
            nextPinned && c.rackId === target.rackId && c.pinned ? { ...c, pinned: false } : c
          );
        const nextCards = nextPinned
          ? normalizeRackCards([updatedCard, ...rest], target.rackId)
          : insertCardIntoRack(rest, updatedCard);
        return { ...prev, cards: nextCards };
      });
      if (nextPinned && railRef.current) {
        railRef.current.scrollTo({ left: 0, behavior: "smooth" });
      }
      showToast(
        nextPinned
          ? `已固定「${card.title || (card.kind === "image" ? "图片" : "便签")}」在最前`
          : "已取消固定"
      );
    },
    [persistStore, railRef, showToast]
  );

  const handleToggleMaskCard = useCallback(
    (card: CardItem) => {
      const nextMasked = !card.masked;
      persistStore((prev) => ({
        ...prev,
        cards: prev.cards.map((c) => (c.id === card.id ? { ...c, masked: nextMasked } : c)),
      }));
      showToast(nextMasked ? "已开启隐私遮罩" : "已取消隐私遮罩");
    },
    [persistStore, showToast]
  );

  const handleSetCardExpiry = useCallback(
    (card: CardItem, expiresAt?: number) => {
      persistStore((prev) => ({
        ...prev,
        cards: prev.cards.map((c) => (c.id === card.id ? { ...c, expiresAt } : c)),
      }));
      showToast(expiresAt ? "已设置定时摘下" : "已取消定时摘下");
    },
    [persistStore, showToast]
  );

  const handleToggleClipStyle = useCallback(
    (card: CardItem) => {
      const nextClip: ClipStyle = (card.clipStyle ?? "wood") === "wood" ? "brass" : "wood";
      playClipSound("clip", nextClip, settings.soundEnabled);
      persistStore((prev) => ({
        ...prev,
        cards: prev.cards.map((c) => (c.id === card.id ? { ...c, clipStyle: nextClip } : c)),
      }));
      showToast(nextClip === "brass" ? "已换为黄铜夹" : "已换为木夹");
    },
    [persistStore, settings.soundEnabled, showToast]
  );

  const commitMoveRackCard = useCallback(
    (rackId: string, fromRackIdx: number, toRackIdx: number) => {
      persistStore(
        (prev) => {
          const normalized = normalizeRackCards(prev.cards, rackId);
          const rackCards = normalized.filter((c) => c.rackId === rackId);
          if (
            fromRackIdx < 0 ||
            toRackIdx < 0 ||
            fromRackIdx >= rackCards.length ||
            toRackIdx >= rackCards.length ||
            fromRackIdx === toRackIdx
          ) {
            return prev;
          }
          if (Boolean(rackCards[fromRackIdx].pinned) !== Boolean(rackCards[toRackIdx].pinned)) {
            return prev;
          }
          const reordered = [...rackCards];
          const [moved] = reordered.splice(fromRackIdx, 1);
          reordered.splice(toRackIdx, 0, moved);

          let cursor = 0;
          const nextCards = normalized.map((card) =>
            card.rackId === rackId ? reordered[cursor++] : card
          );
          return { ...prev, cards: nextCards };
        },
        { immediate: true }
      );
    },
    [persistStore]
  );

  const handleMoveCardToRack = useCallback(
    (card: CardItem, targetRackId: string) => {
      if (card.rackId === targetRackId) return;
      const targetRackName = store?.racks.find((r) => r.id === targetRackId)?.name ?? "目标挂绳";
      persistStore((prev) => {
        const target = prev.cards.find((c) => c.id === card.id);
        if (!target) return prev;
        const moved: CardItem = { ...target, rackId: targetRackId };
        const rest = prev.cards.filter((c) => c.id !== card.id);
        return { ...prev, cards: insertCardIntoRack(rest, moved) };
      });
      showToast(`已移至「${targetRackName}」`);
    },
    [persistStore, showToast, store?.racks]
  );

  const handleBrowserDrop = useCallback(
    async (e: React.DragEvent) => {
      const files = Array.from(e.dataTransfer.files ?? []);
      const imageFileObj = files.find((f) => f.type.startsWith("image/"));
      if (imageFileObj) {
        const dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
          reader.readAsDataURL(imageFileObj);
        });
        if (dataUrl) {
          const saved = await saveImageBase64(dataUrl);
          createCardFromPayload(
            {
              kind: "image",
              imageFile: saved.imageFile,
              dataUrl: saved.thumbUrl,
              fileName: imageFileObj.name.replace(/\.[^.]+$/, "") || "图片",
            },
            activeRackId,
            { defaultClipStyle: "wood" }
          );
          return;
        }
      }

      const docFileObj = files[0];
      if (docFileObj) {
        try {
          const dataUrl = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
            reader.readAsDataURL(docFileObj);
          });
          if (dataUrl) {
            const saved = await saveDocumentBase64(docFileObj.name, dataUrl);
            createCardFromPayload(
              {
                kind: "file",
                filePath: saved.path,
                fileName: saved.name || docFileObj.name.replace(/\.[^.]+$/, "") || "文件",
                fileExt: saved.ext ?? extractExt(docFileObj.name),
                storageMode: "managed",
              },
              activeRackId
            );
            return;
          }
        } catch (err) {
          showToast(err instanceof Error ? err.message : "挂入文件失败");
          return;
        }
      }

      const droppedText = e.dataTransfer.getData("text/plain");
      if (droppedText && droppedText.trim()) {
        const trimmed = droppedText.trim();
        createCardFromPayload(
          isValidHttpUrl(trimmed)
            ? { kind: "link", text: trimmed, fileName: extractDomain(trimmed) }
            : { kind: "text", text: droppedText },
          activeRackId,
          { defaultClipStyle: "brass" }
        );
      }
    },
    [activeRackId, createCardFromPayload, showToast]
  );

  return {
    handleActivateCard,
    handleCopyFileCard,
    handleOpenCard,
    handleRevealInExplorer,
    handleCopyCardTarget,
    handleHangFromClipboard,
    handleCopyHistoryItem,
    handlePromoteHistoryItem,
    handleSaveCard,
    handleDeleteCard,
    handleConvertToManaged,
    handleRelocateCardPath,
    handleTogglePinCard,
    handleToggleMaskCard,
    handleSetCardExpiry,
    handleToggleClipStyle,
    commitMoveRackCard,
    handleMoveCardToRack,
    handleBrowserDrop,
  };
}
