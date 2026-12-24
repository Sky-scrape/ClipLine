use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize};
use std::sync::mpsc::SyncSender;
use std::sync::{Mutex, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

pub const CURRENT_SCHEMA_VERSION: u32 = 1;

fn default_schema_version() -> u32 {
    CURRENT_SCHEMA_VERSION
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rack {
    pub id: String,
    pub name: String,
    pub color: String,
    #[serde(default)]
    pub bound_apps: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardItem {
    pub id: String,
    pub rack_id: String,
    pub kind: String,
    pub title: String,
    pub content: String,
    #[serde(default)]
    pub image_file: Option<String>,
    #[serde(default)]
    pub file_path: Option<String>,
    #[serde(default)]
    pub file_ext: Option<String>,
    #[serde(default)]
    pub storage_mode: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub clip_style: Option<String>,
    #[serde(default)]
    pub tilt: Option<f32>,
    #[serde(default)]
    pub pinned: Option<bool>,
    #[serde(default)]
    pub masked: Option<bool>,
    #[serde(default)]
    pub expires_at: Option<u64>,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RackStore {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    #[serde(default)]
    pub racks: Vec<Rack>,
    #[serde(default)]
    pub cards: Vec<CardItem>,
    #[serde(default)]
    pub active_rack_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardPayload {
    pub kind: String,
    pub text: Option<String>,
    pub image_file: Option<String>,
    pub thumb_path: Option<String>,
    pub data_url: Option<String>,
    pub file_path: Option<String>,
    pub file_name: Option<String>,
    pub file_ext: Option<String>,
    pub storage_mode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedImageResult {
    pub image_file: String,
    pub thumb_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedDropItem {
    pub kind: String,
    pub name: String,
    pub image_file: Option<String>,
    pub thumb_path: Option<String>,
    pub file_path: Option<String>,
    pub file_ext: Option<String>,
    pub storage_mode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedPathResult {
    pub path: String,
    pub name: String,
    pub ext: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RackExpandResult {
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub foreground_process: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutStatus {
    pub shortcut: String,
    pub registered: bool,
    pub error: Option<String>,
}

fn default_shortcut() -> String {
    if cfg!(debug_assertions) {
        "Ctrl+Alt+Space".to_string()
    } else {
        "Alt+Space".to_string()
    }
}

fn default_true() -> bool {
    true
}

fn default_hover_delay_ms() -> u32 {
    260
}

fn default_collapse_delay_ms() -> u32 {
    160
}

pub fn default_handle_position() -> String {
    if cfg!(target_os = "macos") {
        "hidden".to_string()
    } else {
        "center".to_string()
    }
}

fn default_theme() -> String {
    "light".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default = "default_shortcut")]
    pub shortcut: String,
    #[serde(default)]
    pub autostart: bool,
    #[serde(default = "default_true")]
    pub auto_paste: bool,
    #[serde(default = "default_true")]
    pub hover_to_open: bool,
    #[serde(default = "default_hover_delay_ms")]
    pub hover_delay_ms: u32,
    #[serde(default = "default_collapse_delay_ms")]
    pub collapse_delay_ms: u32,
    #[serde(default = "default_handle_position")]
    pub handle_position: String,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default)]
    pub sound_enabled: bool,
    #[serde(default)]
    pub custom_data_dir: Option<String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            shortcut: default_shortcut(),
            autostart: false,
            auto_paste: true,
            hover_to_open: true,
            hover_delay_ms: default_hover_delay_ms(),
            collapse_delay_ms: default_collapse_delay_ms(),
            handle_position: default_handle_position(),
            theme: default_theme(),
            sound_enabled: false,
            custom_data_dir: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportBackupResult {
    pub store: RackStore,
    pub settings: AppSettings,
}

#[derive(Debug, Clone, Copy)]
pub struct MonitorGeometry {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub scale_factor: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardHistoryItem {
    pub id: String,
    pub kind: String,
    pub preview: String,
    pub text: Option<String>,
    pub image_data_url: Option<String>,
    #[serde(default)]
    pub thumb_path: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardHistoryMeta {
    pub count: usize,
    pub revision: u64,
}

#[derive(Debug, Clone)]
pub struct ClipboardHistoryEntry {
    pub id: String,
    pub kind: String,
    pub preview: String,
    pub text: Option<String>,
    /// Compact fast-encoded lossless PNG kept in memory for copy/promote without holding raw RGBA.
    pub png_bytes: Option<Vec<u8>>,
    /// Lazily generated JPEG preview file path under thumbs/ (served via zero-copy asset://).
    pub thumb_path: Option<String>,
    /// Fallback data URL when thumbs_dir is unavailable (kept for struct compatibility).
    #[allow(dead_code)]
    pub preview_data_url: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub created_at: u64,
    pub content_hash: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapPayload {
    pub settings: AppSettings,
    pub shortcut_status: ShortcutStatus,
    pub store: RackStore,
    pub active_thumb_paths: HashMap<String, String>,
    pub clipboard_meta: ClipboardHistoryMeta,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkMetadata {
    pub url: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub has_update: bool,
    pub release_url: String,
    pub release_notes: Option<String>,
}

pub struct AppState {
    pub prev_foreground_hwnd: Mutex<Option<isize>>,
    pub shortcut_status: Mutex<ShortcutStatus>,
    pub is_expanded: AtomicBool,
    pub hidden_by_fullscreen: AtomicBool,
    pub ignore_clipboard_until_ms: AtomicU64,
    pub shortcut_recording: AtomicBool,
    pub clipboard_history: Mutex<VecDeque<ClipboardHistoryEntry>>,
    pub clipboard_history_rev: AtomicU64,
    pub settings_cache: Mutex<Option<AppSettings>>,
    pub store_cache: RwLock<Option<RackStore>>,
    pub store_save_lock: Mutex<()>,
    pub store_save_version: AtomicU64,
    pub store_committed_version: AtomicU64,
    pub store_save_in_flight: AtomicUsize,
    pub store_dirty: AtomicBool,
    pub data_dir_epoch: AtomicU64,
    pub session_started_at_ms: u64,
    pub clipboard_signal_tx: Mutex<Option<SyncSender<()>>>,
    pub last_self_save_ms: AtomicU64,
    pub last_backup_ms: AtomicU64,
}

impl AppState {
    pub fn new(shortcut: &str) -> Self {
        let session_started_at_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        Self {
            prev_foreground_hwnd: Mutex::new(None),
            shortcut_status: Mutex::new(ShortcutStatus {
                shortcut: shortcut.to_string(),
                registered: false,
                error: None,
            }),
            is_expanded: AtomicBool::new(false),
            hidden_by_fullscreen: AtomicBool::new(false),
            ignore_clipboard_until_ms: AtomicU64::new(0),
            shortcut_recording: AtomicBool::new(false),
            clipboard_history: Mutex::new(VecDeque::with_capacity(16)),
            clipboard_history_rev: AtomicU64::new(0),
            settings_cache: Mutex::new(None),
            store_cache: RwLock::new(None),
            store_save_lock: Mutex::new(()),
            store_save_version: AtomicU64::new(0),
            store_committed_version: AtomicU64::new(0),
            store_save_in_flight: AtomicUsize::new(0),
            store_dirty: AtomicBool::new(false),
            data_dir_epoch: AtomicU64::new(0),
            session_started_at_ms,
            clipboard_signal_tx: Mutex::new(None),
            last_self_save_ms: AtomicU64::new(0),
            last_backup_ms: AtomicU64::new(0),
        }
    }
}
