use super::media::thumb_filename_for;
use super::settings::{base_app_data_dir, data_dir};
use super::{
    now_ms, random_suffix_6, safe_filename, write_atomic, STORE_FILENAME, STORE_TMP_FILENAME,
    UI_STATE_FILENAME, UI_STATE_TMP_FILENAME,
};
use crate::models::{AppState, CardItem, Rack, RackStore, CURRENT_SCHEMA_VERSION};
use crate::platform;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

const MAX_BACKUPS: usize = 5;
const BACKUP_THROTTLE_MS: u64 = 60_000;
const ORPHAN_GRACE_MS: u64 = 60_000;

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

pub(crate) fn rotate_backup_in_dir(target_dir: &Path, source_file: &Path) -> Result<(), String> {
    if !source_file.exists() {
        return Ok(());
    }
    let dir = target_dir.join("backups");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建备份目录: {e}"))?;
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

pub(crate) fn rotate_backup(app: &AppHandle, source_file: &Path) -> Result<(), String> {
    let target_dir = data_dir(app)?;
    rotate_backup_in_dir(&target_dir, source_file)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct UiState {
    #[serde(default)]
    active_rack_id: String,
}

fn load_ui_state(app: &AppHandle) -> Option<UiState> {
    let dir = base_app_data_dir(app).ok()?;
    let file = dir.join(UI_STATE_FILENAME);
    let content = fs::read_to_string(&file).ok()?;
    serde_json::from_str::<UiState>(&content).ok()
}

fn save_ui_state(app: &AppHandle, active_rack_id: &str) -> Result<(), String> {
    let dir = base_app_data_dir(app)?;
    let file = dir.join(UI_STATE_FILENAME);
    let tmp = dir.join(UI_STATE_TMP_FILENAME);
    let state = UiState {
        active_rack_id: active_rack_id.to_string(),
    };
    let json = serde_json::to_vec(&state).map_err(|e| e.to_string())?;
    write_atomic(&file, &tmp, &json)
}

pub fn invalidate_store_cache(app: &AppHandle) {
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut guard) = state.store_cache.write() {
            *guard = None;
        }
    }
}

pub fn load_store(app: &AppHandle) -> Result<RackStore, String> {
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(guard) = state.store_cache.read() {
            if let Some(ref cached) = *guard {
                return Ok(cached.clone());
            }
        }
    }

    let dir = data_dir(app)?;
    let file = dir.join(STORE_FILENAME);
    let mut store = if !file.exists() {
        let store = default_store();
        let json = serde_json::to_vec(&store).map_err(|e| e.to_string())?;
        let tmp = dir.join(STORE_TMP_FILENAME);
        write_atomic(&file, &tmp, &json)?;
        store
    } else {
        let content = fs::read_to_string(&file).map_err(|e| format!("读取数据失败: {e}"))?;
        match serde_json::from_str::<RackStore>(&content) {
            Ok(mut store) => {
                if store.schema_version == 0 {
                    store.schema_version = CURRENT_SCHEMA_VERSION;
                }
                store
            }
            Err(parse_err) => {
                let corrupted_name = format!("rack_data.corrupted.{}.json", now_ms());
                let corrupted_path = dir.join(&corrupted_name);
                let rename_msg = match fs::rename(&file, &corrupted_path) {
                    Ok(_) => format!("已将损坏文件隔离为 {corrupted_name}"),
                    Err(re) => format!("尝试隔离损坏文件失败: {re}"),
                };
                return Err(format!(
                    "数据文件 rack_data.json 解析失败（{parse_err}），{rename_msg}"
                ));
            }
        }
    };

    // Overlay machine-local active_rack_id if valid
    if let Some(ui) = load_ui_state(app) {
        if !ui.active_rack_id.is_empty() && store.racks.iter().any(|r| r.id == ui.active_rack_id) {
            store.active_rack_id = ui.active_rack_id;
        }
    }

    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut guard) = state.store_cache.write() {
            *guard = Some(store.clone());
        }
    }

    Ok(store)
}

fn persist_store_to_dir(
    target_dir: &Path,
    store: &RackStore,
    should_backup: bool,
) -> Result<(), String> {
    let file = target_dir.join(STORE_FILENAME);
    let tmp = target_dir.join(STORE_TMP_FILENAME);

    let json = serde_json::to_vec(store).map_err(|e| e.to_string())?;

    if should_backup {
        rotate_backup_in_dir(target_dir, &file)?;
    }

    write_atomic(&file, &tmp, &json)?;
    Ok(())
}

/// Kept for startup compatibility; persistence is now strictly serialized and
/// synchronous inside `save_store` so write errors are never silently dropped.
pub fn start_store_saver(_app: AppHandle) {}

struct InFlightGuard<'a>(&'a std::sync::atomic::AtomicUsize);

impl<'a> Drop for InFlightGuard<'a> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

/// Waits for any in-flight store persistence to finish and reports if a previous
/// save failed and left the store dirty.
pub fn flush_pending_saves(app: &AppHandle) -> Result<(), String> {
    if let Some(state) = app.try_state::<AppState>() {
        let _guard = state
            .store_save_lock
            .lock()
            .map_err(|_| "获取保存锁失败".to_string())?;
        if state.store_dirty.load(Ordering::SeqCst) {
            return Err("存在尚未成功保存的数据更改，请先重试保存".to_string());
        }
    }
    Ok(())
}

pub fn save_store(app: &AppHandle, store: &RackStore) -> Result<u64, String> {
    let mut normalized = store.clone();
    if normalized.schema_version == 0 {
        normalized.schema_version = CURRENT_SCHEMA_VERSION;
    }

    let state = app.try_state::<AppState>();
    let (epoch, version) = if let Some(ref st) = state {
        let epoch = st.data_dir_epoch.load(Ordering::SeqCst);
        let version = st.store_save_version.fetch_add(1, Ordering::SeqCst) + 1;
        st.store_dirty.store(true, Ordering::SeqCst);
        (epoch, version)
    } else {
        (0, 1)
    };
    let _in_flight_guard = state.as_ref().map(|st| {
        st.store_save_in_flight.fetch_add(1, Ordering::SeqCst);
        InFlightGuard(&st.store_save_in_flight)
    });

    // Bind the target directory before acquiring the lock so a concurrent
    // data-dir switch can never redirect an older snapshot into the new folder.
    let target_dir = data_dir(app)?;

    let lock_guard = if let Some(ref st) = state {
        Some(
            st.store_save_lock
                .lock()
                .map_err(|_| "获取保存锁失败".to_string())?,
        )
    } else {
        None
    };

    if let Some(ref st) = state {
        if st.data_dir_epoch.load(Ordering::SeqCst) != epoch {
            return Err("数据目录已切换，请重试保存".to_string());
        }
    }

    let now = now_ms();
    let should_backup = state
        .as_ref()
        .map(|st| {
            let last = st.last_backup_ms.load(Ordering::Relaxed);
            now.saturating_sub(last) >= BACKUP_THROTTLE_MS
        })
        .unwrap_or(true);

    persist_store_to_dir(&target_dir, &normalized, should_backup)?;

    if let Some(ref st) = state {
        if should_backup {
            st.last_backup_ms.store(now, Ordering::Relaxed);
        }
        st.last_self_save_ms.store(now_ms(), Ordering::SeqCst);
        let committed = st.store_committed_version.load(Ordering::SeqCst);
        if version >= committed {
            if let Ok(mut cache) = st.store_cache.write() {
                *cache = Some(normalized.clone());
            }
            st.store_committed_version.store(version, Ordering::SeqCst);
        }
        if st.store_save_version.load(Ordering::SeqCst) == version {
            st.store_dirty.store(false, Ordering::SeqCst);
        }
    }
    drop(lock_guard);

    let _ = save_ui_state(app, &normalized.active_rack_id);
    Ok(version)
}

/// Lightweight active-rack persistence: updates memory cache + tiny local `ui_state.json`
/// without rewriting `rack_data.json` or triggering backup rotation.
pub fn patch_active_rack(app: &AppHandle, rack_id: &str) -> Result<(), String> {
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut guard) = state.store_cache.write() {
            if let Some(ref mut cached) = *guard {
                if cached.racks.iter().any(|r| r.id == rack_id) {
                    cached.active_rack_id = rack_id.to_string();
                }
            }
        }
    }
    save_ui_state(app, rack_id)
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
                        invalidate_store_cache(&app);
                        crate::clipboard::invalidate_image_cache();
                        let _ = app.emit("store-external-changed", ());
                    }
                }
            }
        })
        .ok();
}

fn collect_store_references(
    store: &RackStore,
    referenced_images: &mut HashSet<String>,
    referenced_thumbs: &mut HashSet<String>,
    referenced_files: &mut HashSet<String>,
) {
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
}

fn file_mtime_ms(path: &Path) -> Option<u64> {
    let mtime = fs::metadata(path).ok()?.modified().ok()?;
    mtime
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_millis() as u64)
}

pub(crate) fn cleanup_orphaned_files_in_dir<F>(
    target_dir: &Path,
    in_memory_store: Option<&RackStore>,
    extra_thumbs: &HashSet<String>,
    protect_since_ms: u64,
    is_busy: F,
) -> Result<usize, String>
where
    F: Fn() -> bool,
{
    if is_busy() {
        return Ok(0);
    }
    let store_path = target_dir.join(STORE_FILENAME);
    if !store_path.exists() {
        return Ok(0);
    }
    let content = fs::read_to_string(&store_path).map_err(|e| format!("读取数据失败: {e}"))?;
    let disk_store: RackStore =
        serde_json::from_str(&content).map_err(|e| format!("解析数据失败，跳过清理: {e}"))?;

    let mut referenced_images = HashSet::new();
    let mut referenced_thumbs = extra_thumbs.clone();
    let mut referenced_files = HashSet::new();

    collect_store_references(
        &disk_store,
        &mut referenced_images,
        &mut referenced_thumbs,
        &mut referenced_files,
    );
    if let Some(mem_store) = in_memory_store {
        collect_store_references(
            mem_store,
            &mut referenced_images,
            &mut referenced_thumbs,
            &mut referenced_files,
        );
    }

    let img_dir = target_dir.join("images");
    let t_dir = img_dir.join("thumbs");
    let f_dir = target_dir.join("files");

    let mut removed = 0usize;
    for (dir, referenced) in [
        (&img_dir, &referenced_images),
        (&t_dir, &referenced_thumbs),
        (&f_dir, &referenced_files),
    ] {
        if !dir.exists() {
            continue;
        }
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.flatten() {
                if is_busy() {
                    return Ok(removed);
                }
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
                    continue;
                };
                if referenced.contains(name) {
                    continue;
                }
                // Never delete files created during this session or inside the safety grace window.
                if let Some(mtime_ms) = file_mtime_ms(&path) {
                    if mtime_ms >= protect_since_ms {
                        continue;
                    }
                }
                if fs::remove_file(&path).is_ok() {
                    removed += 1;
                }
            }
        }
    }

    Ok(removed)
}

pub fn cleanup_orphaned_files(app: &AppHandle) -> Result<usize, String> {
    let state = app.try_state::<AppState>();
    let epoch = state
        .as_ref()
        .map(|s| s.data_dir_epoch.load(Ordering::SeqCst))
        .unwrap_or(0);
    let target_dir = data_dir(app)?;

    let is_busy = || {
        if let Some(ref st) = state {
            if st.data_dir_epoch.load(Ordering::SeqCst) != epoch {
                return true;
            }
            if st.store_save_in_flight.load(Ordering::SeqCst) > 0 {
                return true;
            }
            if st.store_dirty.load(Ordering::SeqCst) {
                return true;
            }
        }
        false
    };

    if is_busy() {
        return Ok(0);
    }

    let in_memory_store = state
        .as_ref()
        .and_then(|s| s.store_cache.read().ok().and_then(|g| g.clone()));

    let mut extra_thumbs = HashSet::new();
    if let Some(ref st) = state {
        if let Ok(hist) = st.clipboard_history.lock() {
            for entry in hist.iter() {
                if let Some(ref tp) = entry.thumb_path {
                    if let Some(name) = Path::new(tp).file_name().and_then(|s| s.to_str()) {
                        extra_thumbs.insert(name.to_string());
                    }
                }
            }
        }
    }

    let session_start = state
        .as_ref()
        .map(|s| s.session_started_at_ms)
        .unwrap_or_else(now_ms);
    let grace_cutoff = now_ms().saturating_sub(ORPHAN_GRACE_MS);
    let protect_since_ms = session_start.min(grace_cutoff);

    cleanup_orphaned_files_in_dir(
        &target_dir,
        in_memory_store.as_ref(),
        &extra_thumbs,
        protect_since_ms,
        is_busy,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    fn make_temp_dir(tag: &str) -> PathBuf {
        let dir = env::temp_dir().join(format!("clipline_store_{tag}_{}", random_suffix_6()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn persist_store_to_dir_returns_err_when_target_is_file() {
        let temp = make_temp_dir("save_err");
        let not_a_dir = temp.join("blocker");
        fs::write(&not_a_dir, b"x").unwrap();

        let store = default_store();
        let res = persist_store_to_dir(&not_a_dir, &store, false);
        assert!(res.is_err(), "save to non-directory path must fail");

        let _ = fs::remove_dir_all(&temp);
    }

    #[test]
    fn cleanup_orphaned_files_preserves_in_memory_and_session_new_images() {
        let temp = make_temp_dir("orphan");
        let img_dir = temp.join("images");
        fs::create_dir_all(&img_dir).unwrap();

        let mut disk_store = default_store();
        disk_store.cards.push(CardItem {
            id: "disk-img".to_string(),
            rack_id: "images".to_string(),
            kind: "image".to_string(),
            title: "disk".to_string(),
            content: String::new(),
            image_file: Some("disk.png".to_string()),
            file_path: None,
            file_ext: None,
            storage_mode: None,
            url: None,
            clip_style: None,
            tilt: None,
            pinned: None,
            masked: None,
            expires_at: None,
            created_at: 1,
        });
        fs::write(
            temp.join(STORE_FILENAME),
            serde_json::to_vec(&disk_store).unwrap(),
        )
        .unwrap();

        let mut mem_store = disk_store.clone();
        mem_store.cards.push(CardItem {
            id: "mem-img".to_string(),
            rack_id: "images".to_string(),
            kind: "image".to_string(),
            title: "mem".to_string(),
            content: String::new(),
            image_file: Some("mem.png".to_string()),
            file_path: None,
            file_ext: None,
            storage_mode: None,
            url: None,
            clip_style: None,
            tilt: None,
            pinned: None,
            masked: None,
            expires_at: None,
            created_at: 2,
        });

        fs::write(img_dir.join("disk.png"), b"d").unwrap();
        fs::write(img_dir.join("mem.png"), b"m").unwrap();
        fs::write(img_dir.join("session_new.png"), b"s").unwrap();

        // Busy state skips cleanup completely
        let removed_busy = cleanup_orphaned_files_in_dir(
            &temp,
            Some(&mem_store),
            &HashSet::new(),
            now_ms().saturating_sub(60_000),
            || true,
        )
        .unwrap();
        assert_eq!(removed_busy, 0);

        // Not busy, but session_new.png was created after protect_since_ms
        let removed = cleanup_orphaned_files_in_dir(
            &temp,
            Some(&mem_store),
            &HashSet::new(),
            now_ms().saturating_sub(60_000),
            || false,
        )
        .unwrap();
        assert_eq!(removed, 0);
        assert!(img_dir.join("disk.png").exists());
        assert!(img_dir.join("mem.png").exists());
        assert!(img_dir.join("session_new.png").exists());

        // When protect_since_ms is in the future, only unreferenced session_new.png is removed
        let removed_old = cleanup_orphaned_files_in_dir(
            &temp,
            Some(&mem_store),
            &HashSet::new(),
            now_ms() + 60_000,
            || false,
        )
        .unwrap();
        assert_eq!(removed_old, 1);
        assert!(img_dir.join("disk.png").exists());
        assert!(img_dir.join("mem.png").exists());
        assert!(!img_dir.join("session_new.png").exists());

        let _ = fs::remove_dir_all(&temp);
    }
}
