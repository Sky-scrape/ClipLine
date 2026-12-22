use super::settings::{
    allow_images_asset_scope, base_app_data_dir, data_dir, load_settings, save_settings_file,
};
use super::store::{rotate_backup, save_store};
use super::{SETTINGS_FILENAME, STORE_FILENAME};
use crate::models::{AppSettings, ImportBackupResult, RackStore, CURRENT_SCHEMA_VERSION};
use std::fs;
use std::io::{Read, Seek, Write};
use std::path::Path;
use tauri::AppHandle;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

fn zip_add_dir_recursive<W: Write + Seek>(
    zip: &mut ZipWriter<W>,
    src_dir: &Path,
    prefix: &str,
    options: SimpleFileOptions,
) -> Result<(), String> {
    if !src_dir.exists() {
        return Ok(());
    }
    let entries = fs::read_dir(src_dir).map_err(|e| format!("读取目录失败: {e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let zip_name = format!("{prefix}/{name}");
        if path.is_dir() {
            zip_add_dir_recursive(zip, &path, &zip_name, options)?;
        } else if path.is_file() {
            let bytes = fs::read(&path).map_err(|e| format!("读取文件失败: {e}"))?;
            zip.start_file(&zip_name, options)
                .map_err(|e| format!("写入压缩包条目失败: {e}"))?;
            zip.write_all(&bytes)
                .map_err(|e| format!("写入压缩包内容失败: {e}"))?;
        }
    }
    Ok(())
}

pub fn export_backup_zip(app: &AppHandle, dest_zip_path: &Path) -> Result<(), String> {
    let dir = data_dir(app)?;
    let base_dir = base_app_data_dir(app)?;

    let file = fs::File::create(dest_zip_path).map_err(|e| format!("创建备份包失败: {e}"))?;
    let mut zip = ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let store_path = dir.join(STORE_FILENAME);
    if store_path.exists() {
        let bytes = fs::read(&store_path).map_err(|e| format!("读取数据文件失败: {e}"))?;
        zip.start_file(STORE_FILENAME, options)
            .map_err(|e| format!("写入数据文件到备份包失败: {e}"))?;
        zip.write_all(&bytes)
            .map_err(|e| format!("写入数据内容失败: {e}"))?;
    }

    let settings_path = base_dir.join(SETTINGS_FILENAME);
    if settings_path.exists() {
        let bytes = fs::read(&settings_path).map_err(|e| format!("读取设置文件失败: {e}"))?;
        zip.start_file(SETTINGS_FILENAME, options)
            .map_err(|e| format!("写入设置文件到备份包失败: {e}"))?;
        zip.write_all(&bytes)
            .map_err(|e| format!("写入设置内容失败: {e}"))?;
    }

    zip_add_dir_recursive(&mut zip, &dir.join("images"), "images", options)?;
    zip_add_dir_recursive(&mut zip, &dir.join("files"), "files", options)?;

    zip.finish().map_err(|e| format!("完成备份包写入失败: {e}"))?;
    Ok(())
}

pub fn import_backup_zip(
    app: &AppHandle,
    src_zip_path: &Path,
) -> Result<ImportBackupResult, String> {
    let file = fs::File::open(src_zip_path).map_err(|e| format!("打开备份包失败: {e}"))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("无效的备份包格式: {e}"))?;

    // 1. Validate rack_data.json inside zip before modifying local files
    let mut imported_store: RackStore = {
        let mut store_entry = archive
            .by_name(STORE_FILENAME)
            .map_err(|_| "备份包中缺少 rack_data.json".to_string())?;
        let mut raw = String::new();
        store_entry
            .read_to_string(&mut raw)
            .map_err(|e| format!("读取备份包数据失败: {e}"))?;
        serde_json::from_str::<RackStore>(&raw)
            .map_err(|e| format!("备份包中 rack_data.json 格式无效: {e}"))?
    };
    if imported_store.schema_version == 0 {
        imported_store.schema_version = CURRENT_SCHEMA_VERSION;
    }

    // 2. Read optional settings.json from zip (keep current custom_data_dir)
    let current_settings = load_settings(app).unwrap_or_default();
    let imported_settings: Option<AppSettings> = match archive.by_name(SETTINGS_FILENAME) {
        Ok(mut entry) => {
            let mut raw = String::new();
            if entry.read_to_string(&mut raw).is_ok() {
                serde_json::from_str::<AppSettings>(&raw).ok()
            } else {
                None
            }
        }
        Err(_) => None,
    };

    let dir = data_dir(app)?;
    let existing_store_file = dir.join(STORE_FILENAME);
    rotate_backup(app, &existing_store_file)?;

    // 3. Extract images/ and files/ safely
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("读取备份包条目失败: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        let Some(enclosed) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let is_managed_asset = enclosed.starts_with("images") || enclosed.starts_with("files");
        if !is_managed_asset {
            continue;
        }
        let out_path = dir.join(&enclosed);
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建资源目录失败: {e}"))?;
        }
        let mut out_file =
            fs::File::create(&out_path).map_err(|e| format!("写入资源文件失败: {e}"))?;
        std::io::copy(&mut entry, &mut out_file)
            .map_err(|e| format!("解压资源文件失败: {e}"))?;
    }

    // 4. Save store and settings atomically
    save_store(app, &imported_store)?;
    let next_settings = match imported_settings {
        Some(mut s) => {
            s.custom_data_dir = current_settings.custom_data_dir;
            save_settings_file(app, &s)?
        }
        None => current_settings,
    };
    allow_images_asset_scope(app);

    Ok(ImportBackupResult {
        store: imported_store,
        settings: next_settings,
    })
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SingleRackExport {
    rack: crate::models::Rack,
    cards: Vec<crate::models::CardItem>,
}

const SINGLE_RACK_FILENAME: &str = "rack_export.json";

pub fn export_rack_zip(
    app: &AppHandle,
    rack_id: &str,
    dest_zip_path: &Path,
) -> Result<(), String> {
    let store = super::store::load_store(app)?;
    let rack = store
        .racks
        .iter()
        .find(|r| r.id == rack_id)
        .cloned()
        .ok_or_else(|| "未找到指定的挂绳".to_string())?;
    let cards: Vec<crate::models::CardItem> = store
        .cards
        .into_iter()
        .filter(|c| c.rack_id == rack_id)
        .collect();

    let payload = SingleRackExport { rack, cards };
    let json = serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?;

    let file = fs::File::create(dest_zip_path).map_err(|e| format!("创建导出包失败: {e}"))?;
    let mut zip = ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    zip.start_file(SINGLE_RACK_FILENAME, options)
        .map_err(|e| format!("写入挂绳数据失败: {e}"))?;
    zip.write_all(json.as_bytes())
        .map_err(|e| format!("写入挂绳内容失败: {e}"))?;

    let img_dir = super::settings::images_dir(app)?;
    let files_dir = super::settings::files_dir(app)?;
    let mut added_entries = std::collections::HashSet::new();

    for card in &payload.cards {
        if let Some(ref img_name) = card.image_file {
            if let Ok(safe) = super::safe_filename(img_name) {
                let entry_name = format!("images/{safe}");
                let src = img_dir.join(&safe);
                if src.is_file() && added_entries.insert(entry_name.clone()) {
                    if let Ok(bytes) = fs::read(&src) {
                        zip.start_file(&entry_name, options)
                            .map_err(|e| format!("写入图片条目失败: {e}"))?;
                        zip.write_all(&bytes)
                            .map_err(|e| format!("写入图片内容失败: {e}"))?;
                    }
                }
            }
        }
        if card.storage_mode.as_deref() == Some("managed") {
            if let Some(ref fp) = card.file_path {
                let src = Path::new(fp);
                if src.starts_with(&files_dir) && src.is_file() {
                    if let Some(name) = src.file_name().and_then(|s| s.to_str()) {
                        let entry_name = format!("files/{name}");
                        if added_entries.insert(entry_name.clone()) {
                            if let Ok(bytes) = fs::read(src) {
                                zip.start_file(&entry_name, options)
                                    .map_err(|e| format!("写入托管文件条目失败: {e}"))?;
                                zip.write_all(&bytes)
                                    .map_err(|e| format!("写入托管文件内容失败: {e}"))?;
                            }
                        }
                    }
                }
            }
        }
    }

    zip.finish().map_err(|e| format!("完成导出包写入失败: {e}"))?;
    Ok(())
}

pub fn import_rack_zip(app: &AppHandle, src_zip_path: &Path) -> Result<RackStore, String> {
    let file = fs::File::open(src_zip_path).map_err(|e| format!("打开挂绳包失败: {e}"))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("无效的挂绳包格式: {e}"))?;

    let mut exported: SingleRackExport = {
        let mut entry = archive
            .by_name(SINGLE_RACK_FILENAME)
            .map_err(|_| "该压缩包不是单挂绳导出包（缺少 rack_export.json）".to_string())?;
        let mut raw = String::new();
        entry
            .read_to_string(&mut raw)
            .map_err(|e| format!("读取挂绳数据失败: {e}"))?;
        serde_json::from_str::<SingleRackExport>(&raw)
            .map_err(|e| format!("挂绳数据格式无效: {e}"))?
    };

    let dir = data_dir(app)?;
    let files_dir = super::settings::files_dir(app)?;

    // Extract images/ and files/ safely without clobbering existing files
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("读取压缩包条目失败: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        let Some(enclosed) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        if !(enclosed.starts_with("images") || enclosed.starts_with("files")) {
            continue;
        }
        let out_path = dir.join(&enclosed);
        if out_path.exists() {
            continue;
        }
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建资源目录失败: {e}"))?;
        }
        let mut out_file =
            fs::File::create(&out_path).map_err(|e| format!("写入资源文件失败: {e}"))?;
        std::io::copy(&mut entry, &mut out_file)
            .map_err(|e| format!("解压资源文件失败: {e}"))?;
    }

    let mut store = super::store::load_store(app)?;
    let new_rack_id = if store.racks.iter().any(|r| r.id == exported.rack.id) {
        format!("rack_{}_{}", super::now_ms(), super::random_suffix_6())
    } else {
        exported.rack.id.clone()
    };
    exported.rack.id = new_rack_id.clone();

    let existing_card_ids: std::collections::HashSet<String> =
        store.cards.iter().map(|c| c.id.clone()).collect();
    for card in &mut exported.cards {
        card.rack_id = new_rack_id.clone();
        if existing_card_ids.contains(&card.id) {
            card.id = format!("card_{}_{}", super::now_ms(), super::random_suffix_6());
        }
        if card.storage_mode.as_deref() == Some("managed") {
            if let Some(ref fp) = card.file_path {
                if let Ok(name) = super::safe_filename(fp) {
                    let local_file = files_dir.join(name);
                    if local_file.exists() {
                        card.file_path = Some(local_file.to_string_lossy().to_string());
                    }
                }
            }
        }
    }

    store.racks.push(exported.rack);
    store.cards.extend(exported.cards);
    store.active_rack_id = new_rack_id;

    save_store(app, &store)?;
    allow_images_asset_scope(app);
    Ok(store)
}
