use super::{write_atomic, SETTINGS_FILENAME, SETTINGS_TMP_FILENAME, STORE_FILENAME};
use crate::models::{AppSettings, AppState};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

fn normalize_settings(mut settings: AppSettings) -> AppSettings {
    settings.hover_delay_ms = settings.hover_delay_ms.clamp(150, 600);
    settings.collapse_delay_ms = settings.collapse_delay_ms.min(800);
    if !matches!(
        settings.handle_position.as_str(),
        "hidden" | "side-left" | "side-right" | "left" | "center" | "right"
    ) {
        settings.handle_position = crate::models::default_handle_position();
    }
    if !matches!(settings.theme.as_str(), "light" | "dark" | "system") {
        settings.theme = "light".to_string();
    }
    settings.custom_data_dir = settings
        .custom_data_dir
        .as_ref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    settings
}

pub fn base_app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let mut dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取应用数据目录: {e}"))?;
    // A debug build (`tauri dev`) must never touch the released app's data store.
    // When launched with `tauri.dev.conf.json`, the identifier already ends with `.dev`.
    if cfg!(debug_assertions) {
        let name = dir
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "clipline".to_string());
        if !name.ends_with("-dev") && !name.ends_with(".dev") {
            dir.set_file_name(format!("{name}-dev"));
        }
    }
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建数据目录: {e}"))?;
    Ok(dir)
}

pub fn load_settings(app: &AppHandle) -> Result<AppSettings, String> {
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(guard) = state.settings_cache.lock() {
            if let Some(ref cached) = *guard {
                return Ok(cached.clone());
            }
        }
    }

    let dir = base_app_data_dir(app)?;
    let file = dir.join(SETTINGS_FILENAME);
    let settings = if !file.exists() {
        let defaults = AppSettings::default();
        let json = serde_json::to_string_pretty(&defaults).map_err(|e| e.to_string())?;
        let tmp = dir.join(SETTINGS_TMP_FILENAME);
        let _ = write_atomic(&file, &tmp, json.as_bytes());
        defaults
    } else {
        let content = fs::read_to_string(&file).map_err(|e| format!("读取设置失败: {e}"))?;
        let parsed = serde_json::from_str::<AppSettings>(&content)
            .map_err(|e| format!("解析设置失败: {e}"))?;
        normalize_settings(parsed)
    };

    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut guard) = state.settings_cache.lock() {
            *guard = Some(settings.clone());
        }
    }
    Ok(settings)
}

pub fn save_settings_file(app: &AppHandle, settings: &AppSettings) -> Result<AppSettings, String> {
    let dir = base_app_data_dir(app)?;
    let file = dir.join(SETTINGS_FILENAME);
    let tmp = dir.join(SETTINGS_TMP_FILENAME);

    let normalized = normalize_settings(settings.clone());
    let json = serde_json::to_string_pretty(&normalized).map_err(|e| e.to_string())?;
    write_atomic(&file, &tmp, json.as_bytes())?;

    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut guard) = state.settings_cache.lock() {
            *guard = Some(normalized.clone());
        }
    }
    Ok(normalized)
}

pub fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(settings) = load_settings(app) {
        if let Some(custom) = settings.custom_data_dir {
            let p = PathBuf::from(custom);
            fs::create_dir_all(&p).map_err(|e| format!("无法创建自定义数据目录: {e}"))?;
            return Ok(p);
        }
    }
    base_app_data_dir(app)
}

pub fn allow_images_asset_scope(app: &AppHandle) {
    if let Ok(img_dir) = images_dir(app) {
        let _ = app.asset_protocol_scope().allow_directory(&img_dir, true);
    }
}

pub fn images_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = data_dir(app)?.join("images");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建图片目录: {e}"))?;
    Ok(dir)
}

pub fn thumbs_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = images_dir(app)?.join("thumbs");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建缩略图目录: {e}"))?;
    Ok(dir)
}

pub fn files_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = data_dir(app)?.join("files");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建文件目录: {e}"))?;
    Ok(dir)
}

pub(crate) fn backups_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = data_dir(app)?.join("backups");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建备份目录: {e}"))?;
    Ok(dir)
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    if !src.exists() {
        return Ok(());
    }
    fs::create_dir_all(dst).map_err(|e| format!("创建目录失败: {e}"))?;
    let entries = fs::read_dir(src).map_err(|e| format!("读取目录失败: {e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        let target = dst.join(entry.file_name());
        if path.is_dir() {
            copy_dir_recursive(&path, &target)?;
        } else if path.is_file() {
            fs::copy(&path, &target).map_err(|e| format!("复制文件失败: {e}"))?;
        }
    }
    Ok(())
}

pub fn change_data_dir(
    app: &AppHandle,
    new_dir: Option<String>,
    migrate: bool,
) -> Result<AppSettings, String> {
    let old_dir = data_dir(app)?;
    let mut settings = load_settings(app)?;

    let cleaned_new = new_dir
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let target_dir = match cleaned_new {
        Some(ref p) => {
            let pb = PathBuf::from(p);
            fs::create_dir_all(&pb).map_err(|e| format!("无法访问或创建目标目录: {e}"))?;
            pb
        }
        None => base_app_data_dir(app)?,
    };

    if migrate && old_dir != target_dir {
        let old_store = old_dir.join(STORE_FILENAME);
        if old_store.exists() {
            let new_store = target_dir.join(STORE_FILENAME);
            fs::copy(&old_store, &new_store).map_err(|e| format!("迁移数据文件失败: {e}"))?;
        }
        copy_dir_recursive(&old_dir.join("images"), &target_dir.join("images"))?;
        copy_dir_recursive(&old_dir.join("files"), &target_dir.join("files"))?;
    }

    settings.custom_data_dir = cleaned_new;
    let saved = save_settings_file(app, &settings)?;
    allow_images_asset_scope(app);
    super::store::invalidate_store_cache(app);
    Ok(saved)
}
