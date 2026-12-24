use crate::clipboard;
use crate::links;
use crate::models::{
    AppSettings, AppState, BootstrapPayload, ClipboardHistoryItem, ClipboardHistoryMeta,
    ClipboardPayload, ImportBackupResult, ImportedDropItem, LinkMetadata, PickedPathResult,
    RackExpandResult, RackStore, SavedImageResult, ShortcutStatus, UpdateCheckResult,
};
use crate::platform;
use crate::storage::{self, path_display_name};
use crate::window as win_mgr;
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

/// Single-IPC startup bootstrap: fetches settings, store, shortcut status, clipboard meta,
/// and thumbnail paths for only the active rack in one background call.
#[tauri::command]
pub async fn bootstrap_app(app: AppHandle) -> Result<BootstrapPayload, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let settings = storage::load_settings(&app)?;
        let store = storage::load_store(&app)?;
        let shortcut_status = app
            .try_state::<AppState>()
            .and_then(|s| s.shortcut_status.lock().ok().map(|g| g.clone()))
            .unwrap_or(ShortcutStatus {
                shortcut: settings.shortcut.clone(),
                registered: false,
                error: Some("无法读取快捷键状态".to_string()),
            });
        let clipboard_meta = clipboard::get_clipboard_history_meta(&app);
        let active_images: Vec<String> = store
            .cards
            .iter()
            .filter(|c| c.rack_id == store.active_rack_id && c.kind == "image")
            .filter_map(|c| c.image_file.clone())
            .collect();
        let active_thumb_paths = if active_images.is_empty() {
            HashMap::new()
        } else {
            storage::resolve_existing_image_thumb_paths(&app, active_images).unwrap_or_default()
        };

        Ok(BootstrapPayload {
            settings,
            store,
            shortcut_status,
            clipboard_meta,
            active_thumb_paths,
        })
    })
    .await
    .map_err(|e| format!("初始化数据失败: {e}"))?
}

#[tauri::command]
pub async fn load_store(app: AppHandle) -> Result<RackStore, String> {
    tauri::async_runtime::spawn_blocking(move || storage::load_store(&app))
        .await
        .map_err(|e| format!("读取数据失败: {e}"))?
}

#[tauri::command]
pub async fn save_store(app: AppHandle, store: RackStore) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || storage::save_store(&app, &store))
        .await
        .map_err(|e| format!("保存数据失败: {e}"))?
}

#[tauri::command]
pub async fn patch_active_rack(app: AppHandle, rack_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || storage::patch_active_rack(&app, &rack_id))
        .await
        .map_err(|e| format!("更新当前挂绳失败: {e}"))?
}

#[tauri::command]
pub async fn prefetch_image_copy(app: AppHandle, image_file: String) {
    let _ = tauri::async_runtime::spawn_blocking(move || {
        clipboard::prefetch_image_copy(&app, image_file);
    })
    .await;
}

#[tauri::command]
pub async fn copy_text(app: AppHandle, text: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || clipboard::copy_text(Some(&app), text))
        .await
        .map_err(|e| format!("复制文本失败: {e}"))?
}

#[tauri::command]
pub async fn copy_image(app: AppHandle, image_file: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || clipboard::copy_image(&app, image_file))
        .await
        .map_err(|e| format!("复制图片失败: {e}"))?
}

#[tauri::command]
pub async fn copy_file(app: AppHandle, file_path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || clipboard::copy_file(Some(&app), file_path))
        .await
        .map_err(|e| format!("复制文件失败: {e}"))?
}

#[tauri::command]
pub async fn read_clipboard(app: AppHandle) -> Result<ClipboardPayload, String> {
    tauri::async_runtime::spawn_blocking(move || clipboard::read_clipboard(&app))
        .await
        .map_err(|e| format!("读取剪贴板失败: {e}"))?
}

#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    platform::open_path(&path)
}

#[tauri::command]
pub fn reveal_in_explorer(path: String) -> Result<(), String> {
    platform::reveal_in_explorer(&path)
}

fn file_dialog_for_main(app: &AppHandle) -> tauri_plugin_dialog::FileDialogBuilder<tauri::Wry> {
    let dialog = app.dialog().file();
    if let Some(win) = app.get_webview_window("main") {
        dialog.set_parent(&win)
    } else {
        dialog
    }
}

fn focus_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_focus();
    }
}

#[tauri::command]
pub async fn pick_document_file(app: AppHandle) -> Result<Option<PickedPathResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let picked = file_dialog_for_main(&app)
            .set_title("选择要挂起的文件")
            .blocking_pick_file();
        focus_main_window(&app);

        let Some(file_path) = picked else {
            return Ok(None);
        };

        let path = file_path
            .into_path()
            .map_err(|e| format!("无法解析所选文件路径: {e}"))?;
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .filter(|s| !s.is_empty());

        let name = path
            .file_stem()
            .and_then(|s| s.to_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| path_display_name(&path));

        Ok(Some(PickedPathResult {
            path: path.to_string_lossy().to_string(),
            name,
            ext,
        }))
    })
    .await
    .map_err(|e| format!("打开文件选择器失败: {e}"))?
}

#[tauri::command]
pub async fn pick_folder(app: AppHandle) -> Result<Option<PickedPathResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let picked = file_dialog_for_main(&app)
            .set_title("选择要指向的文件夹")
            .blocking_pick_folder();
        focus_main_window(&app);

        let Some(folder_path) = picked else {
            return Ok(None);
        };

        let path = folder_path
            .into_path()
            .map_err(|e| format!("无法解析所选文件夹路径: {e}"))?;
        let name = path_display_name(&path);

        Ok(Some(PickedPathResult {
            path: path.to_string_lossy().to_string(),
            name,
            ext: None,
        }))
    })
    .await
    .map_err(|e| format!("打开文件夹选择器失败: {e}"))?
}

#[tauri::command]
pub async fn save_document_base64(
    app: AppHandle,
    file_name: String,
    data_base64: String,
) -> Result<PickedPathResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        storage::save_document_base64(&app, file_name, data_base64)
    })
    .await
    .map_err(|e| format!("保存文件失败: {e}"))?
}

#[tauri::command]
pub async fn convert_to_managed_file(
    app: AppHandle,
    file_path: String,
) -> Result<PickedPathResult, String> {
    tauri::async_runtime::spawn_blocking(move || storage::convert_to_managed_file(&app, file_path))
        .await
        .map_err(|e| format!("托管文件失败: {e}"))?
}

#[tauri::command]
pub async fn delete_stored_file(app: AppHandle, file_path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || storage::delete_stored_file(&app, file_path))
        .await
        .map_err(|e| format!("删除文件失败: {e}"))?
}

#[tauri::command]
pub async fn save_image_base64(
    app: AppHandle,
    data_url: String,
) -> Result<SavedImageResult, String> {
    tauri::async_runtime::spawn_blocking(move || storage::save_image_base64(&app, data_url))
        .await
        .map_err(|e| format!("保存图片失败: {e}"))?
}

#[tauri::command]
pub async fn resolve_image_thumb_paths(
    app: AppHandle,
    image_files: Vec<String>,
) -> Result<HashMap<String, String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        storage::resolve_image_thumb_paths(&app, image_files)
    })
    .await
    .map_err(|e| format!("解析缩略图路径失败: {e}"))?
}

#[tauri::command]
pub async fn delete_image(app: AppHandle, image_file: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        clipboard::invalidate_image_cache();
        storage::delete_image(&app, image_file)
    })
    .await
    .map_err(|e| format!("删除图片失败: {e}"))?
}

#[tauri::command]
pub async fn import_dropped_paths(
    app: AppHandle,
    paths: Vec<String>,
) -> Result<Vec<ImportedDropItem>, String> {
    tauri::async_runtime::spawn_blocking(move || storage::import_dropped_paths(&app, paths))
        .await
        .map_err(|e| format!("导入拖入文件失败: {e}"))?
}

#[tauri::command]
pub async fn check_paths_exist(paths: Vec<String>) -> Result<HashMap<String, bool>, String> {
    tauri::async_runtime::spawn_blocking(move || storage::check_paths_exist(paths))
        .await
        .map_err(|e| format!("检查路径状态失败: {e}"))
}

#[tauri::command]
pub fn set_rack_expanded(
    app: AppHandle,
    window: WebviewWindow,
    expanded: bool,
) -> Result<RackExpandResult, String> {
    win_mgr::set_rack_expanded(&app, &window, expanded)
}

#[tauri::command]
pub fn set_window_focusable(
    app: AppHandle,
    window: WebviewWindow,
    focusable: bool,
) -> Result<(), String> {
    win_mgr::set_window_focusable(&app, &window, focusable)
}

#[tauri::command]
pub fn set_shortcut_recording(state: State<AppState>, recording: bool) {
    state.shortcut_recording.store(recording, Ordering::SeqCst);
}

#[tauri::command]
pub fn is_fullscreen_app_active(window: WebviewWindow) -> bool {
    platform::is_fullscreen_app_active(&window)
}

#[tauri::command]
pub fn get_shortcut_status(state: State<AppState>) -> ShortcutStatus {
    state
        .shortcut_status
        .lock()
        .map(|s| s.clone())
        .unwrap_or(ShortcutStatus {
            shortcut: "Alt+Space".to_string(),
            registered: false,
            error: Some("无法读取快捷键状态".to_string()),
        })
}

pub fn register_global_shortcut(app: &AppHandle, shortcut_str: &str) -> Result<(), String> {
    let parsed: Shortcut = shortcut_str
        .parse()
        .map_err(|_| format!("无效的快捷键格式: {shortcut_str}"))?;
    let handle = app.clone();
    app.global_shortcut()
        .on_shortcut(parsed, move |_app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                win_mgr::trigger_toggle_rack(&handle);
            }
        })
        .map_err(|e| format!("快捷键 {shortcut_str} 注册失败（可能已被其他程序占用）: {e}"))
}

#[tauri::command]
pub fn get_settings(app: AppHandle) -> Result<AppSettings, String> {
    storage::load_settings(&app)
}

#[tauri::command]
pub fn save_settings(
    app: AppHandle,
    state: State<AppState>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    let prev = storage::load_settings(&app).unwrap_or_default();
    let mut next = settings;

    if next.shortcut != prev.shortcut {
        let new_parsed: Shortcut = next
            .shortcut
            .parse()
            .map_err(|_| format!("无效的快捷键格式: {}", next.shortcut))?;

        let old_parsed = prev.shortcut.parse::<Shortcut>().ok();
        if let Some(old_sc) = old_parsed {
            let _ = app.global_shortcut().unregister(old_sc);
        }

        if let Err(err) = register_global_shortcut(&app, &next.shortcut) {
            if let Some(old_sc) = old_parsed {
                let _ = register_global_shortcut(&app, &prev.shortcut);
                let _ = old_sc;
            }
            return Err(format!("{err}，已回滚为 {}", prev.shortcut));
        }
        let _ = new_parsed;

        if let Ok(mut st) = state.shortcut_status.lock() {
            st.shortcut = next.shortcut.clone();
            st.registered = true;
            st.error = None;
        }
    }

    if next.autostart != prev.autostart {
        let autolaunch = app.autolaunch();
        if next.autostart {
            autolaunch
                .enable()
                .map_err(|e| format!("开启开机自启失败: {e}"))?;
        } else {
            autolaunch
                .disable()
                .map_err(|e| format!("关闭开机自启失败: {e}"))?;
        }
        next.autostart = autolaunch.is_enabled().unwrap_or(next.autostart);
    }

    let saved = storage::save_settings_file(&app, &next)?;
    storage::allow_images_asset_scope(&app);

    if !state.is_expanded.load(Ordering::SeqCst) && saved.handle_position != prev.handle_position {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win_mgr::apply_collapsed_window_state(&win, &saved.handle_position);
        }
    }

    Ok(saved)
}

#[tauri::command]
pub fn auto_paste_after_copy(app: AppHandle, window: WebviewWindow) {
    win_mgr::trigger_auto_paste(&app, &window);
}

#[tauri::command]
pub async fn pick_data_dir(app: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let picked = file_dialog_for_main(&app)
            .set_title("选择 ClipLine 数据存储目录（可用于网盘同步）")
            .blocking_pick_folder();
        focus_main_window(&app);
        let Some(folder_path) = picked else {
            return Ok(None);
        };
        let path = folder_path
            .into_path()
            .map_err(|e| format!("无法解析所选目录路径: {e}"))?;
        Ok(Some(path.to_string_lossy().to_string()))
    })
    .await
    .map_err(|e| format!("打开目录选择器失败: {e}"))?
}

#[tauri::command]
pub async fn change_data_dir(
    app: AppHandle,
    new_dir: Option<String>,
    migrate: bool,
) -> Result<AppSettings, String> {
    tauri::async_runtime::spawn_blocking(move || storage::change_data_dir(&app, new_dir, migrate))
        .await
        .map_err(|e| format!("切换数据目录失败: {e}"))?
}

#[tauri::command]
pub async fn export_backup_zip(app: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let default_name = format!("ClipLine_backup_{}.clipline.zip", storage::now_ms());
        let picked = file_dialog_for_main(&app)
            .set_title("导出 ClipLine 备份包")
            .set_file_name(&default_name)
            .add_filter("ClipLine 备份包", &["clipline.zip", "zip"])
            .blocking_save_file();
        focus_main_window(&app);

        let Some(file_path) = picked else {
            return Ok(None);
        };
        let path = file_path
            .into_path()
            .map_err(|e| format!("无法解析保存路径: {e}"))?;
        storage::export_backup_zip(&app, &path)?;
        Ok(Some(path.to_string_lossy().to_string()))
    })
    .await
    .map_err(|e| format!("导出备份包失败: {e}"))?
}

#[tauri::command]
pub async fn import_backup_zip(app: AppHandle) -> Result<Option<ImportBackupResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let picked = file_dialog_for_main(&app)
            .set_title("导入 ClipLine 备份包")
            .add_filter("ClipLine 备份包", &["clipline.zip", "zip"])
            .blocking_pick_file();
        focus_main_window(&app);

        let Some(file_path) = picked else {
            return Ok(None);
        };
        let path = file_path
            .into_path()
            .map_err(|e| format!("无法解析备份包路径: {e}"))?;
        let res = storage::import_backup_zip(&app, &path)?;
        Ok(Some(res))
    })
    .await
    .map_err(|e| format!("导入备份包失败: {e}"))?
}

#[tauri::command]
pub async fn get_image_original_path(
    app: AppHandle,
    image_file: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || storage::get_image_original_path(&app, image_file))
        .await
        .map_err(|e| format!("获取原图路径失败: {e}"))?
}

#[tauri::command]
pub async fn resolve_image_original_paths(
    app: AppHandle,
    image_files: Vec<String>,
) -> Result<HashMap<String, String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        storage::resolve_image_original_paths(&app, image_files)
    })
    .await
    .map_err(|e| format!("解析原图路径失败: {e}"))?
}

#[tauri::command]
pub async fn export_rack_zip(
    app: AppHandle,
    rack_id: String,
    rack_name: String,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let safe_label: String = rack_name
            .chars()
            .filter(|c| !matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
            .collect();
        let default_name = format!(
            "ClipLine_rack_{}_{}.clipline.zip",
            if safe_label.is_empty() { "rack" } else { &safe_label },
            storage::now_ms()
        );
        let picked = file_dialog_for_main(&app)
            .set_title("导出当前挂绳")
            .set_file_name(&default_name)
            .add_filter("ClipLine 挂绳包", &["clipline.zip", "zip"])
            .blocking_save_file();
        focus_main_window(&app);

        let Some(file_path) = picked else {
            return Ok(None);
        };
        let path = file_path
            .into_path()
            .map_err(|e| format!("无法解析保存路径: {e}"))?;
        storage::export_rack_zip(&app, &rack_id, &path)?;
        Ok(Some(path.to_string_lossy().to_string()))
    })
    .await
    .map_err(|e| format!("导出挂绳失败: {e}"))?
}

#[tauri::command]
pub async fn import_rack_zip(app: AppHandle) -> Result<Option<RackStore>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let picked = file_dialog_for_main(&app)
            .set_title("导入挂绳包")
            .add_filter("ClipLine 挂绳包", &["clipline.zip", "zip"])
            .blocking_pick_file();
        focus_main_window(&app);

        let Some(file_path) = picked else {
            return Ok(None);
        };
        let path = file_path
            .into_path()
            .map_err(|e| format!("无法解析挂绳包路径: {e}"))?;
        let store = storage::import_rack_zip(&app, &path)?;
        Ok(Some(store))
    })
    .await
    .map_err(|e| format!("导入挂绳失败: {e}"))?
}

#[tauri::command]
pub fn get_clipboard_history_meta(app: AppHandle) -> ClipboardHistoryMeta {
    clipboard::get_clipboard_history_meta(&app)
}

#[tauri::command]
pub fn get_clipboard_history(app: AppHandle) -> Vec<ClipboardHistoryItem> {
    clipboard::get_clipboard_history(&app)
}

#[tauri::command]
pub async fn get_clipboard_history_preview(
    id: String,
    hd: bool,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || clipboard::get_history_image_preview(&id, hd))
        .await
        .map_err(|e| format!("获取剪贴板图片预览失败: {e}"))
}

#[tauri::command]
pub fn clear_clipboard_history(app: AppHandle) {
    clipboard::clear_clipboard_history(&app);
}

#[tauri::command]
pub fn delete_clipboard_history_item(app: AppHandle, id: String) {
    clipboard::delete_clipboard_history_item(&app, &id);
}

#[tauri::command]
pub async fn copy_clipboard_history_item(app: AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || clipboard::copy_clipboard_history_item(&app, &id))
        .await
        .map_err(|e| format!("复制历史记录失败: {e}"))?
}

#[tauri::command]
pub async fn promote_clipboard_history_item(
    app: AppHandle,
    id: String,
) -> Result<ClipboardPayload, String> {
    tauri::async_runtime::spawn_blocking(move || {
        clipboard::promote_clipboard_history_item(&app, &id)
    })
    .await
    .map_err(|e| format!("转存剪贴板历史失败: {e}"))?
}

#[tauri::command]
pub async fn fetch_link_metadata(url: String) -> Result<LinkMetadata, String> {
    tauri::async_runtime::spawn_blocking(move || links::fetch_link_metadata(&url))
        .await
        .map_err(|e| format!("获取网页标题失败: {e}"))?
}

#[tauri::command]
pub async fn check_for_updates(app: AppHandle) -> Result<UpdateCheckResult, String> {
    let current_version = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || links::check_for_updates(&current_version))
        .await
        .map_err(|e| format!("检查更新失败: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recorded_shortcut_strings_parse_cleanly() {
        let samples = [
            "Alt+Space",
            "Ctrl+Space",
            "Ctrl+Shift+Space",
            "Ctrl+Alt+K",
            "Ctrl+Shift+1",
            "Alt+F1",
            "Super+L",
            "Ctrl+Backquote",
            "Ctrl+Minus",
            "Ctrl+BracketLeft",
        ];
        for s in samples {
            assert!(
                s.parse::<Shortcut>().is_ok(),
                "Shortcut failed to parse: {s}"
            );
        }
    }
}
