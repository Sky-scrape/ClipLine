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
use std::fs;
use std::path::Path;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Manager};

const MAX_HISTORY_ITEMS: usize = 15;
const HISTORY_PREVIEW_MAX_SIDE: u32 = 960;
const HISTORY_PREVIEW_JPEG_QUALITY: u8 = 92;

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

fn build_preview_data_url(png_bytes: &[u8]) -> Option<String> {
    let img = image::load_from_memory(png_bytes).ok()?;
    let resized = if img.width() > HISTORY_PREVIEW_MAX_SIDE || img.height() > HISTORY_PREVIEW_MAX_SIDE
    {
        img.resize(
            HISTORY_PREVIEW_MAX_SIDE,
            HISTORY_PREVIEW_MAX_SIDE,
            FilterType::CatmullRom,
        )
    } else {
        img
    };
    let rgb = resized.to_rgb8();
    let mut jpeg_bytes = Vec::with_capacity(8192);
    let mut encoder = JpegEncoder::new_with_quality(&mut jpeg_bytes, HISTORY_PREVIEW_JPEG_QUALITY);
    encoder.encode_image(&rgb).ok()?;
    Some(format!("data:image/jpeg;base64,{}", BASE64.encode(&jpeg_bytes)))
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
    let safe_name = safe_filename(&image_file)?;
    let path = images_dir(app)?.join(safe_name);
    let img = image::open(&path).map_err(|e| format!("读取图片失败: {e}"))?;
    let rgba = img.to_rgba8();
    let (width, height) = rgba.dimensions();
    let mut clipboard = Clipboard::new().map_err(|e| format!("无法访问剪贴板: {e}"))?;
    clipboard
        .set_image(ImageData {
            width: width as usize,
            height: height as usize,
            bytes: Cow::Owned(rgba.into_raw()),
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
            let is_dup = state.clipboard_history.lock().ok().is_some_and(|g| {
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
        let is_dup = state.clipboard_history.lock().ok().is_some_and(|g| {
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
        let Ok(mut guard) = state.clipboard_history.lock() else {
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
    let count = state
        .clipboard_history
        .lock()
        .map(|g| g.len())
        .unwrap_or(0);
    let revision = state.clipboard_history_rev.load(Ordering::SeqCst);
    ClipboardHistoryMeta { count, revision }
}

pub fn get_clipboard_history(app: &AppHandle) -> Vec<ClipboardHistoryItem> {
    let state = app.state::<AppState>();
    let Ok(mut guard) = state.clipboard_history.lock() else {
        return Vec::new();
    };
    guard
        .iter_mut()
        .map(|entry| {
            if entry.kind == "image" && entry.preview_data_url.is_none() {
                if let Some(ref png) = entry.png_bytes {
                    entry.preview_data_url = build_preview_data_url(png);
                }
            }
            ClipboardHistoryItem {
                id: entry.id.clone(),
                kind: entry.kind.clone(),
                preview: entry.preview.clone(),
                text: entry.text.clone(),
                image_data_url: entry.preview_data_url.clone(),
                width: entry.width,
                height: entry.height,
                created_at: entry.created_at,
            }
        })
        .collect()
}

pub fn clear_clipboard_history(app: &AppHandle) {
    let state = app.state::<AppState>();
    if let Ok(mut guard) = state.clipboard_history.lock() {
        guard.clear();
    }
    emit_history_meta(app, 0);
}

pub fn delete_clipboard_history_item(app: &AppHandle, id: &str) {
    let state = app.state::<AppState>();
    let new_count: Option<usize> = {
        let Ok(mut guard) = state.clipboard_history.lock() else {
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
        let state = app.state::<AppState>();
        let guard = state
            .clipboard_history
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
            let rgba = img.to_rgba8();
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
        let state = app.state::<AppState>();
        let guard = state
            .clipboard_history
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
    fn fast_png_roundtrips_and_builds_jpeg_preview() {
        let rgba = vec![200u8; 32 * 24 * 4];
        let png = encode_fast_png(32, 24, &rgba).expect("encode fast png");
        assert!(!png.is_empty());
        let preview = build_preview_data_url(&png).expect("build preview");
        assert!(preview.starts_with("data:image/jpeg;base64,"));
    }
}
