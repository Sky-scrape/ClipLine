use super::media::thumb_filename_for;
use super::settings::{backups_dir, data_dir, files_dir, images_dir, thumbs_dir};
use super::{now_ms, random_suffix_6, safe_filename, write_atomic, STORE_FILENAME, STORE_TMP_FILENAME};
use crate::models::{AppState, CardItem, Rack, RackStore, CURRENT_SCHEMA_VERSION};
use crate::platform;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

const MAX_BACKUPS: usize = 5;
const BACKUP_THROTTLE_MS: u64 = 60_000;

pub fn default_store() -> RackStore {
    let ts = now_ms();
    RackStore {
        schema_version: CURRENT_SCHEMA_VERSION,
        racks: vec![
            Rack {
                id: "common".to_string(),
                name: "常用".to_string(),
                color: "#C97A4A".to_string(),
                bound_apps: Vec::new(),
            },
            Rack {
                id: "work".to_string(),
                name: "工作".to_string(),
                color: "#5D7A68".to_string(),
                bound_apps: Vec::new(),
            },
            Rack {
                id: "images".to_string(),
                name: "图片".to_string(),
                color: "#6E7F96".to_string(),
                bound_apps: Vec::new(),
            },
        ],
        cards: vec![
            CardItem {
                id: "seed-1".to_string(),
                rack_id: "common".to_string(),
                kind: "text".to_string(),
                title: "收货地址".to_string(),
                content: "上海市静安区南京西路 1266 号恒隆广场 1 座 1802 室（放前台即可，谢谢）".to_string(),
                image_file: None,
                file_path: None,
                file_ext: None,
                storage_mode: None,
                url: None,
                clip_style: Some("wood".to_string()),
                tilt: Some(-0.8),
                pinned: Some(true),
                masked: None,
                expires_at: None,
                created_at: ts,
            },
            CardItem {
                id: "seed-2".to_string(),
                rack_id: "common".to_string(),
                kind: "text".to_string(),
                title: "常用邮箱".to_string(),
                content: "hello@studio-paper.cn".to_string(),
                image_file: None,
                file_path: None,
                file_ext: None,
                storage_mode: None,
                url: None,
                clip_style: Some("brass".to_string()),
                tilt: Some(0.6),
                pinned: Some(false),
                masked: None,
                expires_at: None,
                created_at: ts + 1,
            },
            CardItem {
                id: "seed-3".to_string(),
                rack_id: "work".to_string(),
                kind: "text".to_string(),
                title: "开票抬头".to_string(),
                content: "名称：轻纸创意设计工作室\n税号：91310106MA1FY88K2X\n开户行：招商银行上海静安支行".to_string(),
                image_file: None,
                file_path: None,
                file_ext: None,
                storage_mode: None,
                url: None,
                clip_style: Some("wood".to_string()),
                tilt: Some(-0.4),
                pinned: Some(true),
                masked: None,
                expires_at: None,
                created_at: ts + 2,
            },
        ],
        active_rack_id: "common".to_string(),
    }
}

pub(crate) fn rotate_backup(app: &AppHandle, source_file: &Path) -> Result<(), String> {
    if !source_file.exists() {
        return Ok(());
    }
    let dir = backups_dir(app)?;
    let backup_name = format!("rack_data.{}_{}.json", now_ms(), random_suffix_6());
    let backup_path = dir.join(backup_name);
    fs::copy(source_file, &backup_path).map_err(|e| format!("创建数据备份失败: {e}"))?;

    let mut entries: Vec<(std::time::SystemTime, PathBuf)> = Vec::new();
    if let Ok(read_dir) = fs::read_dir(&dir) {
        for entry in read_dir.flatten() {
            let path = entry.path();
            if path.is_file() {
                let mtime = entry
                    .metadata()
                    .and_then(|m| m.modified())
                    .unwrap_or(UNIX_EPOCH);
                entries.push((mtime, path));
            }
        }
    }
    entries.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    for (_, old_path) in entries.into_iter().skip(MAX_BACKUPS) {
        let _ = fs::remove_file(old_path);
    }
    Ok(())
}

pub fn load_store(app: &AppHandle) -> Result<RackStore, String> {
    let dir = data_dir(app)?;
    let file = dir.join(STORE_FILENAME);
    if !file.exists() {
        let store = default_store();
        let json = serde_json::to_string_pretty(&store).map_err(|e| e.to_string())?;
        let tmp = dir.join(STORE_TMP_FILENAME);
        write_atomic(&file, &tmp, json.as_bytes())?;
        return Ok(store);
    }

    let content = fs::read_to_string(&file).map_err(|e| format!("读取数据失败: {e}"))?;
    match serde_json::from_str::<RackStore>(&content) {
        Ok(mut store) => {
            if store.schema_version == 0 {
                store.schema_version = CURRENT_SCHEMA_VERSION;
            }
            Ok(store)
        }
        Err(parse_err) => {
            let corrupted_name = format!("rack_data.corrupted.{}.json", now_ms());
            let corrupted_path = dir.join(&corrupted_name);
            let rename_msg = match fs::rename(&file, &corrupted_path) {
                Ok(_) => format!("已将损坏文件隔离为 {corrupted_name}"),
                Err(re) => format!("尝试隔离损坏文件失败: {re}"),
            };
            Err(format!(
                "数据文件 rack_data.json 解析失败（{parse_err}），{rename_msg}"
            ))
        }
    }
}

pub fn save_store(app: &AppHandle, store: &RackStore) -> Result<(), String> {
    let dir = data_dir(app)?;
    let file = dir.join(STORE_FILENAME);
    let tmp = dir.join(STORE_TMP_FILENAME);

    let json = if store.schema_version == 0 {
        let mut normalized = store.clone();
        normalized.schema_version = CURRENT_SCHEMA_VERSION;
        serde_json::to_string_pretty(&normalized).map_err(|e| e.to_string())?
    } else {
        serde_json::to_string_pretty(store).map_err(|e| e.to_string())?
    };

    let now = now_ms();
    let should_backup = app
        .try_state::<AppState>()
        .map(|state| {
            let last = state.last_backup_ms.load(Ordering::Relaxed);
            now.saturating_sub(last) >= BACKUP_THROTTLE_MS
        })
        .unwrap_or(true);
    if should_backup {
        rotate_backup(app, &file)?;
        if let Some(state) = app.try_state::<AppState>() {
            state.last_backup_ms.store(now, Ordering::Relaxed);
        }
    }

    write_atomic(&file, &tmp, json.as_bytes())?;
    if let Some(state) = app.try_state::<AppState>() {
        state.last_self_save_ms.store(now_ms(), Ordering::SeqCst);
    }
    Ok(())
}

fn read_file_stamp(path: &Path) -> Option<(SystemTime, u64)> {
    let meta = fs::metadata(path).ok()?;
    let mtime = meta.modified().ok()?;
    Some((mtime, meta.len()))
}

/// Watches the data directory using OS directory-change notifications (zero polling while idle)
/// to detect external modifications (e.g. cloud sync folders) and notify the frontend.
pub fn start_store_watcher(app: AppHandle) {
    std::thread::Builder::new()
        .name("clipline-store-watcher".to_string())
        .spawn(move || {
            let mut last_path: Option<PathBuf> = None;
            let mut last_stamp: Option<(SystemTime, u64)> = None;
            loop {
                let Ok(dir) = data_dir(&app) else {
                    std::thread::sleep(std::time::Duration::from_secs(5));
                    continue;
                };
                let store_path = dir.join(STORE_FILENAME);
                if last_path.as_ref() != Some(&store_path) {
                    last_path = Some(store_path.clone());
                    last_stamp = read_file_stamp(&store_path);
                }
                // Kernel-level blocking wait (10s timeout only to pick up custom_data_dir changes)
                let changed = platform::wait_dir_change(&dir, 10_000);
                if !changed {
                    continue;
                }
                let stamp = read_file_stamp(&store_path);
                if stamp != last_stamp && stamp.is_some() {
                    last_stamp = stamp;
                    let self_save_ms = app
                        .try_state::<AppState>()
                        .map(|s| s.last_self_save_ms.load(Ordering::SeqCst))
                        .unwrap_or(0);
                    if now_ms().saturating_sub(self_save_ms) > 1_800 {
                        let _ = app.emit("store-external-changed", ());
                    }
                }
            }
        })
        .ok();
}

pub fn cleanup_orphaned_files(app: &AppHandle) -> Result<usize, String> {
    let store_path = data_dir(app)?.join(STORE_FILENAME);
    if !store_path.exists() {
        return Ok(0);
    }
    let content = fs::read_to_string(&store_path).map_err(|e| format!("读取数据失败: {e}"))?;
    let store: RackStore =
        serde_json::from_str(&content).map_err(|e| format!("解析数据失败，跳过清理: {e}"))?;

    let mut referenced_images = HashSet::new();
    let mut referenced_thumbs = HashSet::new();
    let mut referenced_files = HashSet::new();

    for card in &store.cards {
        if let Some(ref img) = card.image_file {
            if let Ok(name) = safe_filename(img) {
                referenced_thumbs.insert(thumb_filename_for(&name));
                referenced_images.insert(name);
            }
        }
        if let Some(ref fp) = card.file_path {
            if let Ok(name) = safe_filename(fp) {
                referenced_files.insert(name);
            }
        }
    }

    let mut removed = 0usize;
    for (dir_res, referenced) in [
        (images_dir(app), &referenced_images),
        (thumbs_dir(app), &referenced_thumbs),
        (files_dir(app), &referenced_files),
    ] {
        if let Ok(dir) = dir_res {
            if let Ok(entries) = fs::read_dir(&dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.is_file() {
                        if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
                            if !referenced.contains(name) && fs::remove_file(&path).is_ok() {
                                removed += 1;
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(removed)
}
