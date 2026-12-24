export type CardKind = "text" | "image" | "file" | "folder" | "link";
export type ClipStyle = "wood" | "brass";
export type StorageMode = "reference" | "managed";

export interface Rack {
  id: string;
  name: string;
  color: string;
  boundApps?: string[];
}

export interface CardItem {
  id: string;
  rackId: string;
  kind: CardKind;
  title: string;
  content: string;
  imageFile?: string;
  filePath?: string;
  fileExt?: string;
  storageMode?: StorageMode;
  url?: string;
  clipStyle?: ClipStyle;
  tilt?: number;
  pinned?: boolean;
  masked?: boolean;
  expiresAt?: number;
  createdAt: number;
}

export interface RackStore {
  schemaVersion?: number;
  racks: Rack[];
  cards: CardItem[];
  activeRackId: string;
}

export interface RackExpandResult {
  width: number;
  height: number;
  foregroundProcess?: string | null;
}

export interface ShortcutStatus {
  shortcut: string;
  registered: boolean;
  error?: string | null;
}

export type HandlePosition = "hidden" | "side-left" | "side-right" | "left" | "center" | "right";
export type ThemeMode = "light" | "dark" | "system";

export interface AppSettings {
  shortcut: string;
  autostart: boolean;
  autoPaste: boolean;
  hoverToOpen: boolean;
  hoverDelayMs: number;
  collapseDelayMs: number;
  handlePosition: HandlePosition;
  theme: ThemeMode;
  soundEnabled: boolean;
  customDataDir?: string | null;
}

export interface ImportBackupResult {
  store: RackStore;
  settings: AppSettings;
}

export interface ClipboardHistoryItem {
  id: string;
  kind: "text" | "image";
  preview: string;
  text?: string;
  imageDataUrl?: string;
  thumbPath?: string;
  width?: number;
  height?: number;
  createdAt: number;
}

export interface ClipboardHistoryMeta {
  count: number;
  revision: number;
}

export interface BootstrapPayload {
  settings: AppSettings;
  store: RackStore;
  shortcutStatus: ShortcutStatus;
  clipboardMeta: ClipboardHistoryMeta;
  activeThumbPaths: Record<string, string>;
}

export interface LinkMetadata {
  url: string;
  title: string;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion?: string | null;
  hasUpdate: boolean;
  releaseUrl: string;
  releaseNotes?: string | null;
}

export interface ClipboardPayload {
  kind: "text" | "image" | "file" | "folder" | "link" | "empty";
  text?: string;
  imageFile?: string;
  thumbPath?: string;
  dataUrl?: string;
  filePath?: string;
  fileName?: string;
  fileExt?: string;
  storageMode?: StorageMode;
}

export interface SavedImageResult {
  imageFile: string;
  thumbPath?: string;
  thumbUrl?: string;
}

export interface ImportedDropItem {
  kind: "image" | "file" | "folder";
  name: string;
  imageFile?: string;
  thumbPath?: string;
  filePath?: string;
  fileExt?: string;
  storageMode?: StorageMode;
}

export interface PickedPathResult {
  path: string;
  name: string;
  ext?: string;
}
