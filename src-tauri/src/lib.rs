mod clipboard;
mod commands;
mod links;
mod models;
mod platform;
mod storage;
mod window;

use models::AppState;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::Manager;
use tauri_plugin_autostart::MacosLauncher;

#[cfg(debug_assertions)]
const DEFAULT_SHORTCUT_LABEL: &str = "Ctrl+Alt+Space";
#[cfg(not(debug_assertions))]
const DEFAULT_SHORTCUT_LABEL: &str = "Alt+Space";

#[cfg(debug_assertions)]
const APP_DISPLAY_NAME: &str = "ClipLine Dev";
#[cfg(not(debug_assertions))]
const APP_DISPLAY_NAME: &str = "ClipLine";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::new(DEFAULT_SHORTCUT_LABEL))
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            window::trigger_toggle_rack(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let app_handle = app.handle().clone();
            let settings = storage::load_settings(&app_handle).unwrap_or_default();
            storage::allow_images_asset_scope(&app_handle);

            // Cleanup unreferenced images/files on startup (skips safely if store is corrupted)
            let _ = storage::cleanup_orphaned_files(&app_handle);

            if let Some(win) = app.get_webview_window("main") {
                let _ = window::position_window_top_with_align(
                    &win,
                    210.0,
                    26.0,
                    false,
                    &settings.handle_position,
                );
                let _ = window::set_window_focusable(&app_handle, &win, false);
                platform::install_syskey_filter(app_handle.clone(), &win);
            }


            // Start OS-level fullscreen, clipboard & external store-file listeners
            platform::start_fullscreen_listener(app_handle.clone());
            platform::start_clipboard_listener(app_handle.clone());
            storage::start_store_watcher(app_handle.clone());

            // Global shortcut from settings (record registration status instead of swallowing errors)
            let shortcut_label = settings.shortcut.clone();
            let reg_res = commands::register_global_shortcut(&app_handle, &shortcut_label);

            let state = app.state::<AppState>();
            if let Ok(mut status) = state.shortcut_status.lock() {
                status.shortcut = shortcut_label.clone();
                match reg_res {
                    Ok(()) => {
                        status.registered = true;
                        status.error = None;
                    }
                    Err(e) => {
                        status.registered = false;
                        status.error = Some(e);
                    }
                }
            }

            // System tray: left click toggles the rack, right click opens the styled menu window.
            let mut tray_builder = TrayIconBuilder::new()
                .tooltip(format!("{APP_DISPLAY_NAME} · {shortcut_label} 呼出"))
                .on_tray_icon_event(|tray, event| match event {
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } => {
                        window::trigger_toggle_rack(tray.app_handle());
                    }
                    TrayIconEvent::Click {
                        button: MouseButton::Right,
                        button_state: MouseButtonState::Up,
                        rect,
                        ..
                    } => {
                        let _ = window::show_tray_menu(tray.app_handle(), &rect);
                    }
                    _ => {}
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            let _ = tray_builder.build(app);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::load_store,
            commands::save_store,
            commands::copy_text,
            commands::copy_image,
            commands::copy_file,
            commands::open_path,
            commands::reveal_in_explorer,
            commands::pick_document_file,
            commands::pick_folder,
            commands::save_document_base64,
            commands::convert_to_managed_file,
            commands::delete_stored_file,
            commands::read_clipboard,
            commands::save_image_base64,
            commands::resolve_image_thumb_paths,
            commands::resolve_image_original_paths,
            commands::get_image_original_path,
            commands::delete_image,
            commands::import_dropped_paths,
            commands::check_paths_exist,
            commands::set_rack_expanded,
            commands::set_window_focusable,
            commands::set_shortcut_recording,
            commands::tray_menu_action,
            commands::hide_tray_menu,
            commands::is_fullscreen_app_active,
            commands::get_shortcut_status,
            commands::get_settings,
            commands::save_settings,
            commands::auto_paste_after_copy,
            commands::pick_data_dir,
            commands::change_data_dir,
            commands::export_backup_zip,
            commands::import_backup_zip,
            commands::export_rack_zip,
            commands::import_rack_zip,
            commands::get_clipboard_history_meta,
            commands::get_clipboard_history,
            commands::clear_clipboard_history,
            commands::delete_clipboard_history_item,
            commands::copy_clipboard_history_item,
            commands::promote_clipboard_history_item,
            commands::fetch_link_metadata,
            commands::check_for_updates,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
