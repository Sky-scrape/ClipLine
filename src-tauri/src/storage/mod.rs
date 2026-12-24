mod backup;
mod media;
mod settings;
mod store;

pub use backup::{export_backup_zip, export_rack_zip, import_backup_zip, import_rack_zip};
pub use media::{
    check_paths_exist, convert_to_managed_file, delete_image, delete_stored_file,
    get_image_original_path, import_dropped_paths, resolve_existing_image_thumb_paths,
    resolve_image_original_paths, resolve_image_thumb_paths, save_document_base64,
    save_image_base64, save_image_bytes_with_thumb, save_rgba_image_with_thumb,
};
pub use settings::{
    allow_images_asset_scope, change_data_dir, images_dir, load_settings, save_settings_file,
};
pub use store::{
    cleanup_orphaned_files, flush_pending_saves, load_store, patch_active_rack, save_store,
    start_store_saver, start_store_watcher,
};

use std::collections::hash_map::RandomState;
use std::fs;
use std::hash::{BuildHasher, Hasher};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

pub(crate) const STORE_FILENAME: &str = "rack_data.json";
pub(crate) const STORE_TMP_FILENAME: &str = "rack_data.json.tmp";
pub(crate) const UI_STATE_FILENAME: &str = "ui_state.json";
pub(crate) const UI_STATE_TMP_FILENAME: &str = "ui_state.json.tmp";
pub(crate) const SETTINGS_FILENAME: &str = "settings.json";
pub(crate) const SETTINGS_TMP_FILENAME: &str = "settings.json.tmp";

static SEQ_COUNTER: AtomicU64 = AtomicU64::new(0);

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn random_suffix_6() -> String {
    const CHARS: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let seq = SEQ_COUNTER.fetch_add(1, Ordering::Relaxed);
    let mut hasher = RandomState::new().build_hasher();
    hasher.write_u64(now_ms());
    hasher.write_u64(seq);
    let mut val = hasher.finish();
    let mut out = String::with_capacity(6);
    for _ in 0..6 {
        let idx = (val % CHARS.len() as u64) as usize;
        out.push(CHARS[idx] as char);
        val /= CHARS.len() as u64;
        if val == 0 {
            val = hasher.finish().wrapping_add(seq.wrapping_mul(2654435761));
        }
    }
    out
}

pub fn safe_filename(name: &str) -> Result<String, String> {
    Path::new(name)
        .file_name()
        .and_then(|s| s.to_str())
        .map(|s| s.to_string())
        .ok_or_else(|| "无效的文件名".to_string())
}

pub fn is_supported_image_ext(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "bmp"
    )
}

pub fn path_display_name(path: &Path) -> String {
    path.file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string())
}

pub(crate) fn write_atomic(target: &Path, tmp_path: &Path, contents: &[u8]) -> Result<(), String> {
    {
        let mut file =
            fs::File::create(tmp_path).map_err(|e| format!("创建临时数据文件失败: {e}"))?;
        file.write_all(contents)
            .map_err(|e| format!("写入临时数据文件失败: {e}"))?;
        file.flush()
            .map_err(|e| format!("刷新临时数据文件失败: {e}"))?;
        let _ = file.sync_all();
    }
    fs::rename(tmp_path, target).map_err(|e| format!("原子替换数据文件失败: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    #[test]
    fn atomic_write_creates_and_replaces_target_without_leaving_tmp() {
        let test_dir = env::temp_dir().join(format!("clipline_atomic_test_{}", random_suffix_6()));
        fs::create_dir_all(&test_dir).unwrap();
        let target = test_dir.join("rack_data.json");
        let tmp = test_dir.join("rack_data.json.tmp");

        write_atomic(&target, &tmp, br#"{"v":1}"#).unwrap();
        assert!(target.exists());
        assert!(!tmp.exists());
        assert_eq!(fs::read_to_string(&target).unwrap(), r#"{"v":1}"#);

        write_atomic(&target, &tmp, br#"{"v":2}"#).unwrap();
        assert!(!tmp.exists());
        assert_eq!(fs::read_to_string(&target).unwrap(), r#"{"v":2}"#);

        let _ = fs::remove_dir_all(&test_dir);
    }

    #[test]
    fn random_suffix_6_generates_distinct_alphanumeric_tokens() {
        let a = random_suffix_6();
        let b = random_suffix_6();
        assert_eq!(a.len(), 6);
        assert_eq!(b.len(), 6);
        assert_ne!(a, b);
        assert!(a.chars().all(|c| c.is_ascii_alphanumeric()));
    }
}
