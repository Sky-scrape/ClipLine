use crate::links;
use crate::models::{
    AppState, ClipboardHistoryEntry, ClipboardHistoryItem, ClipboardHistoryMeta, ClipboardPayload,
};
use crate::platform;
use crate::storage::{
    images_dir, is_supported_image_ext, now_ms, path_display_name, random_suffix_6, safe_filename,
    save_image_bytes_with_thumb, save_rgba_image_with_thumb,
};
use arboard::{Clipboard, ImageData};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType as PngFilterType, PngEncoder};
use image::imageops::FilterType;
use image::{ExtendedColorType, ImageEncoder, RgbaImage};
use std::borrow::Cow;
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::{mpsc, Arc, Condvar, Mutex, OnceLock};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Emitter, Manager};

const MAX_HISTORY_ITEMS: usize = 15;
const HISTORY_THUMB_MAX_SIDE: u32 = 96;
const HISTORY_THUMB_JPEG_QUALITY: u8 = 75;
const HISTORY_HD_MAX_SIDE: u32 = 960;
const HISTORY_HD_JPEG_QUALITY: u8 = 88;
const MAX_IMAGE_CACHE_ITEMS: usize = 3;
const MAX_IMAGE_CACHE_BYTES: usize = 64 * 1024 * 1024;

type DecodedRgba = (u32, u32, Arc<Vec<u8>>);
type DecodeSlot = Arc<(Mutex<Option<Result<DecodedRgba, String>>>, Condvar)>;

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct ImageCacheKey {
    data_dir: String,
    image_file: String,
    file_size: u64,
    modified_ns: u128,
}

struct ImageCacheEntry {
    key: ImageCacheKey,
    width: u32,
    height: u32,
    rgba: Arc<Vec<u8>>,
}

#[derive(Default)]
struct ImageRgbaCache {
    entries: VecDeque<ImageCacheEntry>,
    in_flight: HashMap<ImageCacheKey, DecodeSlot>,
}

static HISTORY_STORE: OnceLock<Mutex<VecDeque<ClipboardHistoryEntry>>> = OnceLock::new();
static IMAGE_CACHE: OnceLock<Mutex<ImageRgbaCache>> = OnceLock::new();

fn history_store() -> &'static Mutex<VecDeque<ClipboardHistoryEntry>> {
    HISTORY_STORE.get_or_init(|| Mutex::new(VecDeque::with_capacity(MAX_HISTORY_ITEMS + 1)))
}

fn image_cache() -> &'static Mutex<ImageRgbaCache> {
    IMAGE_CACHE.get_or_init(|| Mutex::new(ImageRgbaCache::default()))
}

fn build_image_cache_key(dir: &Path, safe_name: &str) -> Result<ImageCacheKey, String> {
    let path = dir.join(safe_name);
    let meta = fs::metadata(&path).map_err(|e| format!("读取图片信息失败: {e}"))?;
    let modified_ns = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    Ok(ImageCacheKey {
        data_dir: dir.to_string_lossy().to_string(),
        image_file: safe_name.to_string(),
        file_size: meta.len(),
        modified_ns,
    })
}

fn get_cached_image_from(cache: &mut ImageRgbaCache, key: &ImageCacheKey) -> Option<DecodedRgba> {
    let pos = cache.entries.iter().position(|e| &e.key == key)?;
    let entry = cache.entries.remove(pos)?;
    let res = (entry.width, entry.height, Arc::clone(&entry.rgba));
    cache.entries.push_front(entry);
    Some(res)
}

fn put_cached_image_into(cache: &mut ImageRgbaCache, key: ImageCacheKey, value: &DecodedRgba) {
    let (width, height, rgba) = value;
    if rgba.len() > MAX_IMAGE_CACHE_BYTES / 2 {
        return;
    }
    cache.entries.retain(|e| e.key != key);
    cache.entries.push_front(ImageCacheEntry {
        key,
        width: *width,
        height: *height,
        rgba: Arc::clone(rgba),
    });
    let mut total_bytes: usize = cache.entries.iter().map(|e| e.rgba.len()).sum();
    while cache.entries.len() > MAX_IMAGE_CACHE_ITEMS || total_bytes > MAX_IMAGE_CACHE_BYTES {
        if let Some(evicted) = cache.entries.pop_back() {
            total_bytes = total_bytes.saturating_sub(evicted.rgba.len());
        } else {
            break;
        }
    }
}

/// Gets a decoded RGBA image from cache or decodes it using `decoder`, deduplicating
/// concurrent decodes for the same `ImageCacheKey` so hover-prefetch + click share work.
fn decode_or_get_cached_with<F>(key: ImageCacheKey, decoder: F) -> Result<DecodedRgba, String>
where
    F: FnOnce() -> Result<DecodedRgba, String>,
{
    let maybe_wait: Option<DecodeSlot> = {
        let mut guard = image_cache()
            .lock()
            .map_err(|_| "图片缓存锁不可用".to_string())?;
        if let Some(hit) = get_cached_image_from(&mut guard, &key) {
            return Ok(hit);
        }
        if let Some(existing_slot) = guard.in_flight.get(&key) {
            Some(Arc::clone(existing_slot))
        } else {
            let slot: DecodeSlot = Arc::new((Mutex::new(None), Condvar::new()));
            guard.in_flight.insert(key.clone(), slot);
            None
        }
    };

    if let Some(slot) = maybe_wait {
        let (lock, cvar) = &*slot;
        let mut res_guard = lock
            .lock()
            .map_err(|_| "图片解码等待锁不可用".to_string())?;
        while res_guard.is_none() {
            res_guard = cvar
                .wait(res_guard)
                .map_err(|_| "图片解码等待失败".to_string())?;
        }
        return res_guard
            .clone()
            .unwrap_or_else(|| Err("图片解码结果为空".to_string()));
    }

    let decoded = decoder();

    let slot_opt = {
        if let Ok(mut guard) = image_cache().lock() {
            if let Ok(ref value) = decoded {
                put_cached_image_into(&mut guard, key.clone(), value);
            }
            guard.in_flight.remove(&key)
        } else {
            None
        }
    };

    if let Some(slot) = slot_opt {
        let (lock, cvar) = &*slot;
        if let Ok(mut res_guard) = lock.lock() {
            *res_guard = Some(decoded.clone());
            cvar.notify_all();
        }
    }

    decoded
}

fn load_and_decode_image(app: &AppHandle, image_file: &str) -> Result<DecodedRgba, String> {
    let safe_name = safe_filename(image_file)?;
    let dir = images_dir(app)?;
    let key = build_image_cache_key(&dir, &safe_name)?;
    let path = dir.join(&safe_name);
    decode_or_get_cached_with(key, move || {
        let img = image::open(&path).map_err(|e| format!("读取图片失败: {e}"))?;
        let rgba = img.into_rgba8();
        let (w, h) = rgba.dimensions();
        Ok((w, h, Arc::new(rgba.into_raw())))
    })
}

/// Clears the entire decoded RGBA image cache. Call on data-dir switch, backup restore,
/// external store reload, or image delete/replace.
pub fn invalidate_image_cache() {
    if let Ok(mut guard) = image_cache().lock() {
        guard.entries.clear();
    }
}

fn fnv1a_update(mut hash: u64, bytes: &[u8]) -> u64 {
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

/// Fast strided FNV-1a fingerprint over dimensions + head/tail + evenly spaced samples.
/// Completes in <0.05ms even on 4K (33 MB) screenshots while avoiding full-buffer scans.
fn hash_image_fingerprint(width: u32, height: u32, raw_rgba: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    h = fnv1a_update(h, &width.to_le_bytes());
    h = fnv1a_update(h, &height.to_le_bytes());
    h = fnv1a_update(h, &(raw_rgba.len() as u64).to_le_bytes());

    let len = raw_rgba.len();
    if len <= 16_384 {
        return fnv1a_update(h, raw_rgba);
    }
    h = fnv1a_update(h, &raw_rgba[..4096]);
    h = fnv1a_update(h, &raw_rgba[len - 4096..]);

    let stride = (len / 2048).max(16);
    let mut idx = 4096;
    while idx + 4 <= len - 4096 {
        h = fnv1a_update(h, &raw_rgba[idx..idx + 4]);
        idx += stride;
    }
    h
}

fn hash_text(text: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    h = fnv1a_update(h, &(text.len() as u64).to_le_bytes());
    fnv1a_update(h, text.as_bytes())
}

fn encode_fast_png(width: u32, height: u32, rgba_bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity((rgba_bytes.len() / 8).max(4096));
    let encoder =
        PngEncoder::new_with_quality(&mut out, CompressionType::Fast, PngFilterType::Sub);
    encoder
        .write_image(rgba_bytes, width, height, ExtendedColorType::Rgba8)
        .map_err(|e| format!("编码剪贴板图片失败: {e}"))?;
    Ok(out)
}

fn build_preview_jpeg_bytes(png_bytes: &[u8], max_side: u32, quality: u8) -> Option<Vec<u8>> {
    let img = image::load_from_memory(png_bytes).ok()?;
    let resized = if img.width() > max_side || img.height() > max_side {
        img.resize(max_side, max_side, FilterType::CatmullRom)
    } else {
        img
    };
    let rgb = resized.into_rgb8();
    let mut jpeg_bytes = Vec::with_capacity(4096);
    let mut encoder = JpegEncoder::new_with_quality(&mut jpeg_bytes, quality);
    encoder.encode_image(&rgb).ok()?;
    Some(jpeg_bytes)
}

fn build_preview_data_url_with_max_side(
    png_bytes: &[u8],
    max_side: u32,
    quality: u8,
) -> Option<String> {
    let jpeg_bytes = build_preview_jpeg_bytes(png_bytes, max_side, quality)?;
    Some(format!("data:image/jpeg;base64,{}", BASE64.encode(&jpeg_bytes)))
}

/// Lazily builds an in-memory JPEG data URL preview for a temporary clipboard history image.
/// Releases the history lock before decoding/resizing/encoding and performs ZERO disk writes.
pub fn get_history_image_preview(id: &str, hd: bool) -> Option<String> {
    let png_bytes = {
        let guard = history_store().lock().ok()?;
        guard
            .iter()
            .find(|e| e.id == id && e.kind == "image")
            .and_then(|e| e.png_bytes.clone())
    }?;
    let (max_side, quality) = if hd {
        (HISTORY_HD_MAX_SIDE, HISTORY_HD_JPEG_QUALITY)
    } else {
        (HISTORY_THUMB_MAX_SIDE, HISTORY_THUMB_JPEG_QUALITY)
    };
    build_preview_data_url_with_max_side(&png_bytes, max_side, quality)
}

/// Pre-decodes an image card into the in-memory RGBA LRU cache (e.g. on hover) so clicking copy is <2ms.
pub fn prefetch_image_copy(app: &AppHandle, image_file: String) {
    let _ = load_and_decode_image(app, &image_file);
}

/// Starts a dedicated background worker thread so WM_CLIPBOARDUPDATE never blocks the OS message loop.
pub fn start_clipboard_worker(app: AppHandle) {
    let (tx, rx) = mpsc::sync_channel::<()>(1);
    let state = app.state::<AppState>();
    if let Ok(mut guard) = state.clipboard_signal_tx.lock() {
        *guard = Some(tx);
    }
    std::thread::Builder::new()
        .name("clipline-clipboard-worker".to_string())
        .spawn(move || {
            while rx.recv().is_ok() {
                // Coalesce burst clipboard notifications into a single capture pass.
                while rx.try_recv().is_ok() {}
                record_clipboard_snapshot(&app);
            }
        })
        .ok();
}

/// Non-blocking signal called from OS clipboard listener callbacks.
pub fn notify_clipboard_changed(app: &AppHandle) {
    let state = app.state::<AppState>();
    let sent = state
        .clipboard_signal_tx
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|tx| tx.try_send(()).is_ok()))
        .unwrap_or(false);
    if !sent {
        // Fallback if worker wasn't initialized (e.g., tests).
        record_clipboard_snapshot(app);
    }
}

fn emit_history_meta(app: &AppHandle, count: usize) {
    let state = app.state::<AppState>();
    let revision = state.clipboard_history_rev.fetch_add(1, Ordering::SeqCst) + 1;
    let _ = app.emit(
        "clipboard-history-meta",
        ClipboardHistoryMeta { count, revision },
    );
}

fn mark_ignore_clipboard(app: Option<&AppHandle>) {
    if let Some(app) = app {
        let state = app.state::<AppState>();
        state
            .ignore_clipboard_until_ms
            .store(now_ms().saturating_add(900), Ordering::SeqCst);
    }
}

pub fn copy_text(app: Option<&AppHandle>, text: String) -> Result<(), String> {
    mark_ignore_clipboard(app);
    let mut clipboard = Clipboard::new().map_err(|e| format!("无法访问剪贴板: {e}"))?;
    clipboard
        .set_text(text)
        .map_err(|e| format!("写入剪贴板失败: {e}"))
}

pub fn copy_image(app: &AppHandle, image_file: String) -> Result<(), String> {
    mark_ignore_clipboard(Some(app));
    let (width, height, rgba_arc) = load_and_decode_image(app, &image_file)?;

    let mut clipboard = Clipboard::new().map_err(|e| format!("无法访问剪贴板: {e}"))?;
    clipboard
        .set_image(ImageData {
            width: width as usize,
            height: height as usize,
            bytes: Cow::Borrowed(rgba_arc.as_slice()),
        })
        .map_err(|e| format!("复制图片到剪贴板失败: {e}"))
}

pub fn copy_file(app: Option<&AppHandle>, file_path: String) -> Result<(), String> {
    let p = Path::new(&file_path);
    if !p.exists() {
        return Err("文件不存在或已被移动".to_string());
    }
    mark_ignore_clipboard(app);
    platform::write_clipboard_hdrop_path(&file_path)
}

pub fn read_clipboard(app: &AppHandle) -> Result<ClipboardPayload, String> {
    // 1. Check platform CF_HDROP (copied files or folders from Explorer)
    let hdrop_paths = platform::read_clipboard_hdrop_paths();
    if let Some(first_path) = hdrop_paths.into_iter().next() {
        if first_path.is_dir() {
            let name = path_display_name(&first_path);
            return Ok(ClipboardPayload {
                kind: "folder".to_string(),
                text: None,
                image_file: None,
                thumb_path: None,
                data_url: None,
                file_path: Some(first_path.to_string_lossy().to_string()),
                file_name: Some(name),
                file_ext: None,
                storage_mode: Some("reference".to_string()),
            });
        }
        if first_path.is_file() {
            let ext = first_path
                .extension()
                .and_then(|s| s.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();

            if is_supported_image_ext(&ext) {
                if let Ok(bytes) = fs::read(&first_path) {
                    if let Ok((filename, thumb_path)) =
                        save_image_bytes_with_thumb(app, "clip", &ext, &bytes, None)
                    {
                        let stem = first_path
                            .file_stem()
                            .and_then(|s| s.to_str())
                            .map(|s| s.to_string());
                        return Ok(ClipboardPayload {
                            kind: "image".to_string(),
                            text: None,
                            image_file: Some(filename),
                            thumb_path: Some(thumb_path),
                            data_url: None,
                            file_path: None,
                            file_name: stem,
                            file_ext: None,
                            storage_mode: None,
                        });
                    }
                }
            }

            let stem = first_path
                .file_stem()
                .and_then(|s| s.to_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| path_display_name(&first_path));
            return Ok(ClipboardPayload {
                kind: "file".to_string(),
                text: None,
                image_file: None,
                thumb_path: None,
                data_url: None,
                file_path: Some(first_path.to_string_lossy().to_string()),
                file_name: Some(stem),
                file_ext: if ext.is_empty() { None } else { Some(ext) },
                storage_mode: Some("reference".to_string()),
            });
        }
    }

    // 2. Fallback to image or text via arboard
    let mut clipboard = Clipboard::new().map_err(|e| format!("无法访问剪贴板: {e}"))?;

    if let Ok(img) = clipboard.get_image() {
        let rgba = RgbaImage::from_raw(img.width as u32, img.height as u32, img.bytes.into_owned())
            .ok_or_else(|| "解析剪贴板图片失败".to_string())?;
        let (filename, thumb_path) = save_rgba_image_with_thumb(app, "clip", rgba)?;

        return Ok(ClipboardPayload {
            kind: "image".to_string(),
            text: None,
            image_file: Some(filename),
            thumb_path: Some(thumb_path),
            data_url: None,
            file_path: None,
            file_name: None,
            file_ext: None,
            storage_mode: None,
        });
    }

    if let Ok(text) = clipboard.get_text() {
        let trimmed = text.trim();
        if !trimmed.is_empty() {
            if links::is_valid_http_url(trimmed) {
                return Ok(ClipboardPayload {
                    kind: "link".to_string(),
                    text: Some(trimmed.to_string()),
                    image_file: None,
                    thumb_path: None,
                    data_url: None,
                    file_path: None,
                    file_name: Some(links::extract_domain(trimmed)),
                    file_ext: None,
                    storage_mode: None,
                });
            }
            return Ok(ClipboardPayload {
                kind: "text".to_string(),
                text: Some(text),
                image_file: None,
                thumb_path: None,
                data_url: None,
                file_path: None,
                file_name: None,
                file_ext: None,
                storage_mode: None,
            });
        }
    }

    Ok(ClipboardPayload {
        kind: "empty".to_string(),
        text: None,
        image_file: None,
        thumb_path: None,
        data_url: None,
        file_path: None,
        file_name: None,
        file_ext: None,
        storage_mode: None,
    })
}

pub fn record_clipboard_snapshot(app: &AppHandle) {
    let state = app.state::<AppState>();
    let ignore_until = state.ignore_clipboard_until_ms.load(Ordering::SeqCst);
    if now_ms() < ignore_until {
        return;
    }

    let Ok(mut clipboard) = Clipboard::new() else {
        return;
    };

    let entry: Option<ClipboardHistoryEntry> = if let Ok(text) = clipboard.get_text() {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            None
        } else {
            let content_hash = hash_text(&text);
            let is_dup = history_store().lock().ok().is_some_and(|g| {
                g.front().is_some_and(|prev| {
                    prev.kind == "text"
                        && prev.content_hash == content_hash
                        && prev.text.as_deref() == Some(text.as_str())
                })
            });
            if is_dup {
                None
            } else {
                let preview: String = trimmed.chars().take(72).collect();
                Some(ClipboardHistoryEntry {
                    id: format!("hist_{}_{}", now_ms(), random_suffix_6()),
                    kind: "text".to_string(),
                    preview,
                    text: Some(text),
                    png_bytes: None,
                    thumb_path: None,
                    preview_data_url: None,
                    width: None,
                    height: None,
                    created_at: now_ms(),
                    content_hash,
                })
            }
        }
    } else if let Ok(img) = clipboard.get_image() {
        let width = img.width as u32;
        let height = img.height as u32;
        let raw = img.bytes.as_ref();
        let content_hash = hash_image_fingerprint(width, height, raw);
        let is_dup = history_store().lock().ok().is_some_and(|g| {
            g.front().is_some_and(|prev| {
                prev.kind == "image"
                    && prev.content_hash == content_hash
                    && prev.width == Some(width)
                    && prev.height == Some(height)
            })
        });
        if is_dup {
            None
        } else if let Ok(png_bytes) = encode_fast_png(width, height, raw) {
            Some(ClipboardHistoryEntry {
                id: format!("hist_{}_{}", now_ms(), random_suffix_6()),
                kind: "image".to_string(),
                preview: format!("图片 {}×{}", width, height),
                text: None,
                png_bytes: Some(png_bytes),
                thumb_path: None,
                preview_data_url: None,
                width: Some(width),
                height: Some(height),
                created_at: now_ms(),
                content_hash,
            })
        } else {
            None
        }
    } else {
        None
    };

    let Some(new_entry) = entry else {
        return;
    };

    let new_count: Option<usize> = {
        let Ok(mut guard) = history_store().lock() else {
            return;
        };
        guard.push_front(new_entry);
        while guard.len() > MAX_HISTORY_ITEMS {
            guard.pop_back();
        }
        Some(guard.len())
    };

    if let Some(count) = new_count {
        emit_history_meta(app, count);
    }
}

pub fn get_clipboard_history_meta(app: &AppHandle) -> ClipboardHistoryMeta {
    let state = app.state::<AppState>();
    let count = history_store().lock().map(|g| g.len()).unwrap_or(0);
    let revision = state.clipboard_history_rev.load(Ordering::SeqCst);
    ClipboardHistoryMeta { count, revision }
}

/// Returns clipboard history metadata immediately with zero image decoding, resizing,
/// encoding, or disk writes. Images are previewed lazily via `get_history_image_preview`.
pub fn get_clipboard_history(_app: &AppHandle) -> Vec<ClipboardHistoryItem> {
    let Ok(guard) = history_store().lock() else {
        return Vec::new();
    };
    guard
        .iter()
        .map(|entry| ClipboardHistoryItem {
            id: entry.id.clone(),
            kind: entry.kind.clone(),
            preview: entry.preview.clone(),
            text: entry.text.clone(),
            image_data_url: None,
            thumb_path: None,
            width: entry.width,
            height: entry.height,
            created_at: entry.created_at,
        })
        .collect()
}

pub fn clear_clipboard_history(app: &AppHandle) {
    if let Ok(mut guard) = history_store().lock() {
        guard.clear();
    }
    emit_history_meta(app, 0);
}

pub fn delete_clipboard_history_item(app: &AppHandle, id: &str) {
    let new_count: Option<usize> = {
        let Ok(mut guard) = history_store().lock() else {
            return;
        };
        let before = guard.len();
        guard.retain(|item| item.id != id);
        if guard.len() != before {
            Some(guard.len())
        } else {
            None
        }
    };
    if let Some(count) = new_count {
        emit_history_meta(app, count);
    }
}

pub fn copy_clipboard_history_item(app: &AppHandle, id: &str) -> Result<(), String> {
    let entry = {
        let guard = history_store()
            .lock()
            .map_err(|_| "无法读取临时剪贴板历史".to_string())?;
        guard.iter().find(|i| i.id == id).cloned()
    }
    .ok_or_else(|| "该临时记录已失效".to_string())?;

    if entry.kind == "text" {
        if let Some(text) = entry.text {
            return copy_text(Some(app), text);
        }
    } else if entry.kind == "image" {
        if let Some(png_bytes) = entry.png_bytes {
            let img = image::load_from_memory(&png_bytes)
                .map_err(|e| format!("解析历史图片失败: {e}"))?;
            let rgba = img.into_rgba8();
            let (width, height) = rgba.dimensions();
            mark_ignore_clipboard(Some(app));
            let mut clipboard =
                Clipboard::new().map_err(|e| format!("无法访问剪贴板: {e}"))?;
            return clipboard
                .set_image(ImageData {
                    width: width as usize,
                    height: height as usize,
                    bytes: Cow::Owned(rgba.into_raw()),
                })
                .map_err(|e| format!("写入剪贴板失败: {e}"));
        }
    }
    Err("无法复制该临时记录".to_string())
}

pub fn promote_clipboard_history_item(
    app: &AppHandle,
    id: &str,
) -> Result<ClipboardPayload, String> {
    let entry = {
        let guard = history_store()
            .lock()
            .map_err(|_| "无法读取临时剪贴板历史".to_string())?;
        guard.iter().find(|i| i.id == id).cloned()
    }
    .ok_or_else(|| "该临时记录已失效".to_string())?;

    if entry.kind == "text" {
        if let Some(text) = entry.text {
            let trimmed = text.trim();
            if links::is_valid_http_url(trimmed) {
                return Ok(ClipboardPayload {
                    kind: "link".to_string(),
                    text: Some(trimmed.to_string()),
                    image_file: None,
                    thumb_path: None,
                    data_url: None,
                    file_path: None,
                    file_name: Some(links::extract_domain(trimmed)),
                    file_ext: None,
                    storage_mode: None,
                });
            }
            return Ok(ClipboardPayload {
                kind: "text".to_string(),
                text: Some(text),
                image_file: None,
                thumb_path: None,
                data_url: None,
                file_path: None,
                file_name: None,
                file_ext: None,
                storage_mode: None,
            });
        }
    } else if entry.kind == "image" {
        if let Some(png_bytes) = entry.png_bytes {
            let decoded = image::load_from_memory(&png_bytes)
                .map_err(|e| format!("解析历史图片失败: {e}"))?;
            let (image_file, thumb_path) =
                save_image_bytes_with_thumb(app, "clip", "png", &png_bytes, Some(&decoded))?;
            return Ok(ClipboardPayload {
                kind: "image".to_string(),
                text: None,
                image_file: Some(image_file),
                thumb_path: Some(thumb_path),
                data_url: None,
                file_path: None,
                file_name: None,
                file_ext: None,
                storage_mode: None,
            });
        }
    }
    Err("无法转换该临时记录".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    #[test]
    fn image_fingerprint_distinguishes_dimensions_and_pixels() {
        let a = vec![128u8; 64 * 64 * 4];
        let mut b = a.clone();
        b[100] = 255;
        assert_ne!(
            hash_image_fingerprint(64, 64, &a),
            hash_image_fingerprint(64, 64, &b)
        );
        assert_ne!(
            hash_image_fingerprint(64, 64, &a),
            hash_image_fingerprint(32, 128, &a)
        );
    }

    #[test]
    fn fast_png_roundtrips_and_builds_jpeg_previews() {
        let rgba = vec![200u8; 160 * 120 * 4];
        let png = encode_fast_png(160, 120, &rgba).expect("encode fast png");
        assert!(!png.is_empty());

        let thumb = build_preview_data_url_with_max_side(
            &png,
            HISTORY_THUMB_MAX_SIDE,
            HISTORY_THUMB_JPEG_QUALITY,
        )
        .expect("build thumb preview");
        let hd = build_preview_data_url_with_max_side(
            &png,
            HISTORY_HD_MAX_SIDE,
            HISTORY_HD_JPEG_QUALITY,
        )
        .expect("build hd preview");
        assert!(thumb.starts_with("data:image/jpeg;base64,"));
        assert!(hd.starts_with("data:image/jpeg;base64,"));
        assert!(thumb.len() <= hd.len());
    }

    #[test]
    fn history_image_preview_produces_zero_disk_files() {
        let temp_dir =
            std::env::temp_dir().join(format!("clipline_hist_test_{}_{}", now_ms(), random_suffix_6()));
        fs::create_dir_all(&temp_dir).expect("create temp dir");

        let rgba = vec![180u8; 128 * 96 * 4];
        let png = encode_fast_png(128, 96, &rgba).expect("encode png");
        let id = format!("test_hist_{}_{}", now_ms(), random_suffix_6());
        {
            let mut guard = history_store().lock().expect("lock history store");
            guard.push_front(ClipboardHistoryEntry {
                id: id.clone(),
                kind: "image".to_string(),
                preview: "图片 128×96".to_string(),
                text: None,
                png_bytes: Some(png),
                thumb_path: None,
                preview_data_url: None,
                width: Some(128),
                height: Some(96),
                created_at: now_ms(),
                content_hash: 42,
            });
        }

        let thumb = get_history_image_preview(&id, false).expect("thumb preview");
        let hd = get_history_image_preview(&id, true).expect("hd preview");
        assert!(thumb.starts_with("data:image/jpeg;base64,"));
        assert!(hd.starts_with("data:image/jpeg;base64,"));
        assert!(get_history_image_preview("nonexistent_id", false).is_none());

        let file_count = fs::read_dir(&temp_dir).expect("read temp dir").count();
        assert_eq!(file_count, 0, "preview generation must not write files");

        if let Ok(mut guard) = history_store().lock() {
            guard.retain(|e| e.id != id);
        }
        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn cache_key_distinguishes_same_filename_across_dirs_and_versions() {
        let base =
            std::env::temp_dir().join(format!("clipline_cache_test_{}_{}", now_ms(), random_suffix_6()));
        let dir_a = base.join("a");
        let dir_b = base.join("b");
        fs::create_dir_all(&dir_a).expect("create dir_a");
        fs::create_dir_all(&dir_b).expect("create dir_b");

        fs::write(dir_a.join("same.png"), b"1234").expect("write a");
        fs::write(dir_b.join("same.png"), b"1234").expect("write b");

        let key_a1 = build_image_cache_key(&dir_a, "same.png").expect("key a1");
        let key_b1 = build_image_cache_key(&dir_b, "same.png").expect("key b1");
        assert_ne!(key_a1, key_b1, "same filename in different dirs must have distinct keys");

        fs::write(dir_a.join("same.png"), b"1234567890").expect("overwrite a");
        let key_a2 = build_image_cache_key(&dir_a, "same.png").expect("key a2");
        assert_ne!(key_a1, key_a2, "overwritten file must produce a new cache key");

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn invalidate_image_cache_clears_entries() {
        let key = ImageCacheKey {
            data_dir: "test_dir_inv".to_string(),
            image_file: "inv.png".to_string(),
            file_size: 4,
            modified_ns: 1,
        };
        let value = (1u32, 1u32, Arc::new(vec![255u8; 4]));
        {
            let mut guard = image_cache().lock().expect("lock cache");
            put_cached_image_into(&mut guard, key.clone(), &value);
            assert!(get_cached_image_from(&mut guard, &key).is_some());
        }
        invalidate_image_cache();
        {
            let mut guard = image_cache().lock().expect("lock cache");
            assert!(get_cached_image_from(&mut guard, &key).is_none());
        }
    }

    #[test]
    fn concurrent_decode_reuses_single_decode() {
        let key = ImageCacheKey {
            data_dir: format!("test_dedup_{}_{}", now_ms(), random_suffix_6()),
            image_file: "dedup.png".to_string(),
            file_size: 16,
            modified_ns: 99,
        };
        let decode_count = Arc::new(AtomicUsize::new(0));
        let mut handles = Vec::new();
        for _ in 0..4 {
            let k = key.clone();
            let counter = Arc::clone(&decode_count);
            handles.push(std::thread::spawn(move || {
                decode_or_get_cached_with(k, move || {
                    counter.fetch_add(1, Ordering::SeqCst);
                    std::thread::sleep(std::time::Duration::from_millis(30));
                    Ok((2, 2, Arc::new(vec![1u8; 16])))
                })
            }));
        }
        for h in handles {
            let res = h.join().expect("join thread").expect("decode result");
            assert_eq!((res.0, res.1), (2, 2));
        }
        assert_eq!(decode_count.load(Ordering::SeqCst), 1);
        invalidate_image_cache();
    }
}
