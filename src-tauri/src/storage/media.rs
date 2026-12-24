use super::settings::{files_dir, images_dir, thumbs_dir};
use super::{is_supported_image_ext, now_ms, path_display_name, random_suffix_6, safe_filename};
use crate::models::{ImportedDropItem, PickedPathResult, SavedImageResult};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType as PngFilterType, PngEncoder};
use image::imageops::FilterType;
use image::{DynamicImage, ExtendedColorType, ImageEncoder, ImageFormat, RgbaImage};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

const THUMB_MAX_WIDTH: u32 = 720;
const THUMB_JPEG_QUALITY: u8 = 92;
const DIRECT_LOOKUP_THRESHOLD: usize = 32;

pub(crate) fn thumb_filename_for(safe_name: &str) -> String {
    format!("{safe_name}.w{THUMB_MAX_WIDTH}.jpg")
}

fn generate_thumbnail(img: &DynamicImage, thumb_path: &Path) -> Result<(), String> {
    let resized = if img.width() > THUMB_MAX_WIDTH {
        img.resize(THUMB_MAX_WIDTH, u32::MAX, FilterType::CatmullRom)
    } else {
        img.clone()
    };
    let rgb = resized.to_rgb8();
    let mut file =
        fs::File::create(thumb_path).map_err(|e| format!("创建缩略图文件失败: {e}"))?;
    let mut encoder = JpegEncoder::new_with_quality(&mut file, THUMB_JPEG_QUALITY);
    encoder
        .encode_image(&rgb)
        .map_err(|e| format!("编码缩略图失败: {e}"))?;
    Ok(())
}

fn format_ext_str(fmt: ImageFormat) -> &'static str {
    match fmt {
        ImageFormat::Jpeg => "jpg",
        ImageFormat::WebP => "webp",
        ImageFormat::Bmp => "bmp",
        _ => "png",
    }
}

fn save_image_bytes_to_dirs(
    img_dir: &Path,
    t_dir: &Path,
    prefix: &str,
    ext: &str,
    raw_bytes: &[u8],
    decoded_opt: Option<&DynamicImage>,
) -> Result<(String, String), String> {
    let safe_ext = match ext.to_ascii_lowercase().as_str() {
        "jpg" | "jpeg" => "jpg",
        "webp" => "webp",
        "bmp" => "bmp",
        _ => "png",
    };
    let filename = format!("{}_{}_{}.{}", prefix, now_ms(), random_suffix_6(), safe_ext);
    let orig_path = img_dir.join(&filename);
    fs::write(&orig_path, raw_bytes).map_err(|e| format!("保存图片失败: {e}"))?;

    let thumb_path = t_dir.join(thumb_filename_for(&filename));
    let decoded_owned;
    let img_ref = match decoded_opt {
        Some(img) => img,
        None => {
            decoded_owned = image::load_from_memory(raw_bytes)
                .map_err(|e| format!("解码图片以生成缩略图失败: {e}"))?;
            &decoded_owned
        }
    };
    generate_thumbnail(img_ref, &thumb_path)?;

    Ok((filename, thumb_path.to_string_lossy().to_string()))
}

pub fn save_image_bytes_with_thumb(
    app: &AppHandle,
    prefix: &str,
    ext: &str,
    raw_bytes: &[u8],
    decoded_opt: Option<&DynamicImage>,
) -> Result<(String, String), String> {
    let img_dir = images_dir(app)?;
    let t_dir = thumbs_dir(app)?;
    save_image_bytes_to_dirs(&img_dir, &t_dir, prefix, ext, raw_bytes, decoded_opt)
}

pub fn save_rgba_image_with_thumb(
    app: &AppHandle,
    prefix: &str,
    rgba: RgbaImage,
) -> Result<(String, String), String> {
    let (width, height) = rgba.dimensions();
    let mut png_bytes = Vec::with_capacity((rgba.as_raw().len() / 8).max(4096));
    let encoder =
        PngEncoder::new_with_quality(&mut png_bytes, CompressionType::Fast, PngFilterType::Sub);
    encoder
        .write_image(rgba.as_raw(), width, height, ExtendedColorType::Rgba8)
        .map_err(|e| format!("编码图片失败: {e}"))?;
    let dyn_img = DynamicImage::ImageRgba8(rgba);
    save_image_bytes_with_thumb(app, prefix, "png", &png_bytes, Some(&dyn_img))
}

pub fn save_image_base64(app: &AppHandle, data_url: String) -> Result<SavedImageResult, String> {
    let raw_b64 = data_url
        .split_once(',')
        .map(|(_, b)| b)
        .unwrap_or(&data_url);
    let bytes = BASE64
        .decode(raw_b64)
        .map_err(|e| format!("图片解码失败: {e}"))?;

    let fmt = image::guess_format(&bytes).unwrap_or(ImageFormat::Png);
    let img = image::load_from_memory(&bytes).map_err(|e| format!("不支持的图片格式: {e}"))?;
    let ext = format_ext_str(fmt);

    let (image_file, thumb_path) =
        save_image_bytes_with_thumb(app, "img", ext, &bytes, Some(&img))?;
    Ok(SavedImageResult {
        image_file,
        thumb_path,
    })
}

fn worker_count(item_count: usize) -> usize {
    let cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(1, 8);
    cores.min(item_count.max(1))
}

fn resolve_existing_thumbs_in_dir(
    t_dir: &Path,
    image_files: &[String],
) -> HashMap<String, String> {
    let mut result = HashMap::with_capacity(image_files.len());
    if image_files.len() <= DIRECT_LOOKUP_THRESHOLD {
        for raw_name in image_files {
            let Ok(safe_name) = safe_filename(raw_name) else {
                continue;
            };
            let thumb_path = t_dir.join(thumb_filename_for(&safe_name));
            if thumb_path.is_file() {
                result.insert(raw_name.clone(), thumb_path.to_string_lossy().to_string());
            }
        }
        return result;
    }

    let existing_thumbs: HashSet<String> = fs::read_dir(t_dir)
        .ok()
        .map(|rd| {
            rd.flatten()
                .filter_map(|e| e.file_name().into_string().ok())
                .collect()
        })
        .unwrap_or_default();

    for raw_name in image_files {
        let Ok(safe_name) = safe_filename(raw_name) else {
            continue;
        };
        let thumb_name = thumb_filename_for(&safe_name);
        if existing_thumbs.contains(&thumb_name) {
            result.insert(
                raw_name.clone(),
                t_dir.join(&thumb_name).to_string_lossy().to_string(),
            );
        }
    }
    result
}

/// Fast startup lookup: returns ONLY already-existing thumbnail paths without
/// scanning the whole directory for small batches and without encoding missing thumbs.
pub fn resolve_existing_image_thumb_paths(
    app: &AppHandle,
    image_files: Vec<String>,
) -> Result<HashMap<String, String>, String> {
    if image_files.is_empty() {
        return Ok(HashMap::new());
    }
    let t_dir = thumbs_dir(app)?;
    Ok(resolve_existing_thumbs_in_dir(&t_dir, &image_files))
}

pub fn resolve_image_thumb_paths(
    app: &AppHandle,
    image_files: Vec<String>,
) -> Result<HashMap<String, String>, String> {
    let img_dir = images_dir(app)?;
    let t_dir = thumbs_dir(app)?;
    let mut result = resolve_existing_thumbs_in_dir(&t_dir, &image_files);

    let mut missing: Vec<(String, PathBuf, PathBuf)> = Vec::new();
    for raw_name in image_files {
        if result.contains_key(&raw_name) {
            continue;
        }
        let Ok(safe_name) = safe_filename(&raw_name) else {
            continue;
        };
        let thumb_name = thumb_filename_for(&safe_name);
        let thumb_path = t_dir.join(&thumb_name);
        let orig_path = img_dir.join(&safe_name);
        missing.push((raw_name, orig_path, thumb_path));
    }

    if missing.is_empty() {
        return Ok(result);
    }

    if missing.len() == 1 {
        let (raw_name, orig_path, thumb_path) = missing.pop().unwrap();
        if orig_path.exists() {
            if let Ok(img) = image::open(&orig_path) {
                if generate_thumbnail(&img, &thumb_path).is_ok() {
                    result.insert(raw_name, thumb_path.to_string_lossy().to_string());
                    return Ok(result);
                }
            }
            result.insert(raw_name, orig_path.to_string_lossy().to_string());
        }
        return Ok(result);
    }

    let threads = worker_count(missing.len());
    let chunk_size = (missing.len() + threads - 1) / threads;
    let generated: Vec<(String, String)> = std::thread::scope(|s| {
        let mut handles = Vec::with_capacity(threads);
        for chunk in missing.chunks(chunk_size) {
            handles.push(s.spawn(move || {
                let mut local = Vec::with_capacity(chunk.len());
                for (raw_name, orig_path, thumb_path) in chunk {
                    if !orig_path.exists() {
                        continue;
                    }
                    if let Ok(img) = image::open(orig_path) {
                        if generate_thumbnail(&img, thumb_path).is_ok() {
                            local.push((raw_name.clone(), thumb_path.to_string_lossy().to_string()));
                            continue;
                        }
                    }
                    local.push((raw_name.clone(), orig_path.to_string_lossy().to_string()));
                }
                local
            }));
        }
        let mut all = Vec::with_capacity(missing.len());
        for h in handles {
            if let Ok(part) = h.join() {
                all.extend(part);
            }
        }
        all
    });

    for (k, v) in generated {
        result.insert(k, v);
    }
    Ok(result)
}

fn resolve_original_paths_in_dir(
    img_dir: &Path,
    image_files: &[String],
) -> HashMap<String, String> {
    let mut result = HashMap::with_capacity(image_files.len());
    if image_files.len() <= DIRECT_LOOKUP_THRESHOLD {
        for raw_name in image_files {
            let Ok(safe_name) = safe_filename(raw_name) else {
                continue;
            };
            let orig_path = img_dir.join(&safe_name);
            if orig_path.is_file() {
                result.insert(raw_name.clone(), orig_path.to_string_lossy().to_string());
            }
        }
        return result;
    }

    let existing: HashSet<String> = fs::read_dir(img_dir)
        .ok()
        .map(|rd| {
            rd.flatten()
                .filter_map(|e| e.file_name().into_string().ok())
                .collect()
        })
        .unwrap_or_default();

    for raw_name in image_files {
        let Ok(safe_name) = safe_filename(raw_name) else {
            continue;
        };
        if existing.contains(&safe_name) {
            result.insert(
                raw_name.clone(),
                img_dir.join(&safe_name).to_string_lossy().to_string(),
            );
        }
    }
    result
}

pub fn resolve_image_original_paths(
    app: &AppHandle,
    image_files: Vec<String>,
) -> Result<HashMap<String, String>, String> {
    if image_files.is_empty() {
        return Ok(HashMap::new());
    }
    let img_dir = images_dir(app)?;
    Ok(resolve_original_paths_in_dir(&img_dir, &image_files))
}

pub fn get_image_original_path(app: &AppHandle, image_file: String) -> Result<String, String> {
    let safe_name = safe_filename(&image_file)?;
    let orig_path = images_dir(app)?.join(safe_name);
    if !orig_path.exists() {
        return Err("原图文件不存在".to_string());
    }
    Ok(orig_path.to_string_lossy().to_string())
}

pub fn delete_image(app: &AppHandle, image_file: String) -> Result<(), String> {
    let safe_name = safe_filename(&image_file)?;
    let path = images_dir(app)?.join(&safe_name);
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    let t_dir = thumbs_dir(app)?;
    for thumb_name in [thumb_filename_for(&safe_name), format!("{safe_name}.jpg")] {
        let thumb_path = t_dir.join(thumb_name);
        if thumb_path.exists() {
            let _ = fs::remove_file(thumb_path);
        }
    }
    Ok(())
}

pub fn save_document_base64(
    app: &AppHandle,
    file_name: String,
    data_base64: String,
) -> Result<PickedPathResult, String> {
    let safe_name = safe_filename(&file_name)?;
    let path_obj = Path::new(&safe_name);
    let ext = path_obj
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .filter(|s| !s.is_empty());

    let raw_b64 = data_base64
        .split_once(',')
        .map(|(_, b)| b)
        .unwrap_or(&data_base64);
    let bytes = BASE64
        .decode(raw_b64)
        .map_err(|e| format!("文件解码失败: {e}"))?;

    let stored_name = format!("{}_{}_{}", now_ms(), random_suffix_6(), safe_name);
    let dest = files_dir(app)?.join(&stored_name);
    fs::write(&dest, &bytes).map_err(|e| format!("保存文件失败: {e}"))?;

    let stem = path_obj
        .file_stem()
        .and_then(|s| s.to_str())
        .map(|s| s.to_string())
        .unwrap_or(safe_name);

    Ok(PickedPathResult {
        path: dest.to_string_lossy().to_string(),
        name: stem,
        ext,
    })
}

pub fn convert_to_managed_file(
    app: &AppHandle,
    file_path: String,
) -> Result<PickedPathResult, String> {
    let src = Path::new(&file_path);
    if !src.exists() || !src.is_file() {
        return Err("原文件不存在或已被移动".to_string());
    }
    let safe_name = path_display_name(src);
    let stored_name = format!("{}_{}_{}", now_ms(), random_suffix_6(), safe_name);
    let dest = files_dir(app)?.join(&stored_name);
    fs::copy(src, &dest).map_err(|e| format!("复制托管副本失败: {e}"))?;

    let ext = src
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .filter(|s| !s.is_empty());
    let name = src
        .file_stem()
        .and_then(|s| s.to_str())
        .map(|s| s.to_string())
        .unwrap_or(safe_name);

    Ok(PickedPathResult {
        path: dest.to_string_lossy().to_string(),
        name,
        ext,
    })
}

pub fn delete_stored_file(app: &AppHandle, file_path: String) -> Result<(), String> {
    let managed_dir = files_dir(app)?;
    let target = PathBuf::from(&file_path);
    if target.starts_with(&managed_dir) && target.exists() && target.is_file() {
        let _ = fs::remove_file(target);
    }
    Ok(())
}

fn import_single_dropped_path(
    raw: &str,
    img_dir: &Path,
    t_dir: &Path,
) -> Option<ImportedDropItem> {
    let p = PathBuf::from(raw);
    if !p.exists() {
        return None;
    }
    if p.is_dir() {
        return Some(ImportedDropItem {
            kind: "folder".to_string(),
            name: path_display_name(&p),
            image_file: None,
            thumb_path: None,
            file_path: Some(raw.to_string()),
            file_ext: None,
            storage_mode: Some("reference".to_string()),
        });
    }
    if p.is_file() {
        let ext = p
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        let stem = p
            .file_stem()
            .and_then(|s| s.to_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| path_display_name(&p));

        if is_supported_image_ext(&ext) {
            if let Ok(bytes) = fs::read(&p) {
                if let Ok((image_file, thumb_path)) =
                    save_image_bytes_to_dirs(img_dir, t_dir, "img", &ext, &bytes, None)
                {
                    return Some(ImportedDropItem {
                        kind: "image".to_string(),
                        name: stem,
                        image_file: Some(image_file),
                        thumb_path: Some(thumb_path),
                        file_path: None,
                        file_ext: None,
                        storage_mode: None,
                    });
                }
            }
        }

        return Some(ImportedDropItem {
            kind: "file".to_string(),
            name: stem,
            image_file: None,
            thumb_path: None,
            file_path: Some(raw.to_string()),
            file_ext: if ext.is_empty() { None } else { Some(ext) },
            storage_mode: Some("reference".to_string()),
        });
    }
    None
}

pub fn import_dropped_paths(
    app: &AppHandle,
    paths: Vec<String>,
) -> Result<Vec<ImportedDropItem>, String> {
    if paths.is_empty() {
        return Ok(Vec::new());
    }
    let img_dir = images_dir(app)?;
    let t_dir = thumbs_dir(app)?;

    if paths.len() <= 2 {
        return Ok(paths
            .iter()
            .filter_map(|raw| import_single_dropped_path(raw, &img_dir, &t_dir))
            .collect());
    }

    let indexed: Vec<(usize, String)> = paths.into_iter().enumerate().collect();
    let threads = worker_count(indexed.len());
    let chunk_size = (indexed.len() + threads - 1) / threads;
    let mut results: Vec<(usize, ImportedDropItem)> = std::thread::scope(|s| {
        let mut handles = Vec::with_capacity(threads);
        for chunk in indexed.chunks(chunk_size) {
            let img_dir_ref = &img_dir;
            let t_dir_ref = &t_dir;
            handles.push(s.spawn(move || {
                let mut local = Vec::with_capacity(chunk.len());
                for (idx, raw) in chunk {
                    if let Some(item) = import_single_dropped_path(raw, img_dir_ref, t_dir_ref) {
                        local.push((*idx, item));
                    }
                }
                local
            }));
        }
        let mut all = Vec::with_capacity(indexed.len());
        for h in handles {
            if let Ok(part) = h.join() {
                all.extend(part);
            }
        }
        all
    });

    results.sort_by_key(|(idx, _)| *idx);
    Ok(results.into_iter().map(|(_, item)| item).collect())
}

pub fn check_paths_exist(paths: Vec<String>) -> HashMap<String, bool> {
    let mut unique: Vec<String> = Vec::with_capacity(paths.len());
    let mut seen: HashSet<String> = HashSet::with_capacity(paths.len());
    for p in paths {
        if seen.insert(p.clone()) {
            unique.push(p);
        }
    }

    if unique.len() <= 8 {
        return unique
            .into_iter()
            .map(|p| {
                let exists = Path::new(&p).exists();
                (p, exists)
            })
            .collect();
    }

    let threads = worker_count(unique.len());
    let chunk_size = (unique.len() + threads - 1) / threads;
    let checked: Vec<(String, bool)> = std::thread::scope(|s| {
        let mut handles = Vec::with_capacity(threads);
        for chunk in unique.chunks(chunk_size) {
            handles.push(s.spawn(move || {
                chunk
                    .iter()
                    .map(|p| (p.clone(), Path::new(p).exists()))
                    .collect::<Vec<_>>()
            }));
        }
        let mut all = Vec::with_capacity(unique.len());
        for h in handles {
            if let Ok(part) = h.join() {
                all.extend(part);
            }
        }
        all
    });

    checked.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    #[test]
    fn direct_lookup_resolves_small_batch_without_full_scan() {
        let temp = env::temp_dir().join(format!("clipline_media_lookup_{}", random_suffix_6()));
        let img_dir = temp.join("images");
        let t_dir = img_dir.join("thumbs");
        fs::create_dir_all(&t_dir).unwrap();

        fs::write(img_dir.join("a.png"), b"img").unwrap();
        fs::write(t_dir.join(thumb_filename_for("a.png")), b"thumb").unwrap();

        let requested = vec!["a.png".to_string(), "missing.png".to_string()];
        let orig = resolve_original_paths_in_dir(&img_dir, &requested);
        assert_eq!(orig.len(), 1);
        assert!(orig.contains_key("a.png"));
        assert!(!orig.contains_key("missing.png"));

        let thumbs = resolve_existing_thumbs_in_dir(&t_dir, &requested);
        assert_eq!(thumbs.len(), 1);
        assert!(thumbs.contains_key("a.png"));
        assert!(!thumbs.contains_key("missing.png"));

        let _ = fs::remove_dir_all(&temp);
    }
}
