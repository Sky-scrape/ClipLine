mod clipboard;
mod commands;
mod links;
mod models;
mod platform;
mod storage;
mod window;

use models::AppState;
#[cfg(all(not(target_os = "macos"), not(windows)))]
use tauri::menu::{Menu, MenuItem};
#[cfg(not(target_os = "macos"))]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
#[cfg(target_os = "macos")]
use tauri::Listener;
use tauri::{Emitter, Manager};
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
    let builder = tauri::Builder::default()
        .manage(AppState::new(DEFAULT_SHORTCUT_LABEL))
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            window::trigger_toggle_rack(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build());

    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_plugin_menubar_dnd::init());

    builder
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let app_handle = app.handle().clone();
            let settings = storage::load_settings(&app_handle).unwrap_or_default();
            storage::allow_images_asset_scope(&app_handle);

            // Start coalescing background workers before listeners
            storage::start_store_saver(app_handle.clone());
            clipboard::start_clipboard_worker(app_handle.clone());

            // Defer orphan cleanup by 5s on a background thread so cold start is zero-disk-scan
            let cleanup_app = app_handle.clone();
            std::thread::Builder::new()
                .name("clipline-orphan-cleanup".to_string())
                .spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(5));
                    let _ = storage::cleanup_orphaned_files(&cleanup_app);
                })
                .ok();

            if let Some(win) = app.get_webview_window("main") {
                let _ = window::apply_collapsed_window_state(&win, &settings.handle_position);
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

            // Windows: custom-drawn native Win32 popup menu (zero WebView2 process, zero idle threads).
            #[cfg(windows)]
            {
                let mut tray_builder = TrayIconBuilder::new()
                    .tooltip(format!("{APP_DISPLAY_NAME} · {shortcut_label} 呼出"))
                    .show_menu_on_left_click(false)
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
                            ..
                        } => {
                            let app = tray.app_handle().clone();
                            let settings = storage::load_settings(&app).unwrap_or_default();
                            platform::show_native_tray_menu(
                                app,
                                settings.shortcut,
                                settings.theme,
                                |app, action| match action {
                                    platform::TrayMenuAction::Toggle => {
                                        window::trigger_toggle_rack(app);
                                    }
                                    platform::TrayMenuAction::Settings => {
                                        let _ = app.emit("open-settings", ());
                                    }
                                    platform::TrayMenuAction::Quit => app.exit(0),
                                },
                            );
                        }
                        _ => {}
                    });

                if let Some(icon) = app.default_window_icon() {
                    tray_builder = tray_builder.icon(icon.clone());
                }

                let _ = tray_builder.build(app);
            }

            // Linux: native OS tray menu (zero extra WebView process, zero polling thread).
            #[cfg(all(not(target_os = "macos"), not(windows)))]
            {
                let toggle_item =
                    MenuItem::with_id(app, "toggle", "展开 / 收起挂架", true, None::<&str>)?;
                let settings_item =
                    MenuItem::with_id(app, "settings", "设置…", true, None::<&str>)?;
                let quit_item =
                    MenuItem::with_id(app, "quit", "退出 ClipLine", true, None::<&str>)?;
                let tray_menu = Menu::with_items(app, &[&toggle_item, &settings_item, &quit_item])?;

                let mut tray_builder = TrayIconBuilder::new()
                    .tooltip(format!("{APP_DISPLAY_NAME} · {shortcut_label} 呼出"))
                    .menu(&tray_menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| match event.id().as_ref() {
                        "toggle" => window::trigger_toggle_rack(app),
                        "settings" => {
                            let _ = app.emit("open-settings", ());
                        }
                        "quit" => app.exit(0),
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            window::trigger_toggle_rack(tray.app_handle());
                        }
                    });

                if let Some(icon) = app.default_window_icon() {
                    tray_builder = tray_builder.icon(icon.clone());
                }

                let _ = tray_builder.build(app);
            }

            // macOS: use tauri-plugin-menubar-dnd for a single native NSStatusItem supporting drag & drop.
            #[cfg(target_os = "macos")]
            {
                use tauri_plugin_menubar_dnd as menubar_dnd;

                let icon_bytes = include_bytes!("../icons/32x32.png").to_vec();
                let _ = menubar_dnd::set_icon(icon_bytes, false);
                let _ = menubar_dnd::set_icon_size(18.0, 18.0);
                let _ = menubar_dnd::set_tooltip(format!(
                    "{APP_DISPLAY_NAME} · {shortcut_label} 呼出（支持直接拖入文件）"
                ));
                let _ = menubar_dnd::set_show_menu_on_left_click(false);
                let _ = menubar_dnd::set_menu(vec![
                    menubar_dnd::MenuItemDef::leaf("toggle", "展开 / 收起挂架"),
                    menubar_dnd::MenuItemDef::leaf("settings", "设置…"),
                    menubar_dnd::MenuItemDef::leaf("quit", "退出 ClipLine"),
                ]);

                let click_app = app_handle.clone();
                app.listen("menubar-dnd://click", move |event| {
                    if let Ok(btn) = serde_json::from_str::<String>(event.payload()) {
                        if btn == "left" {
                            window::trigger_toggle_rack(&click_app);
                        }
                    }
                });

                let menu_app = app_handle.clone();
                app.listen("menubar-dnd://menu-item", move |event| {
                    if let Ok(id) = serde_json::from_str::<String>(event.payload()) {
                        match id.as_str() {
                            "toggle" => window::trigger_toggle_rack(&menu_app),
                            "settings" => {
                                let _ = menu_app.emit("open-settings", ());
                            }
                            "quit" => menu_app.exit(0),
                            _ => {}
                        }
                    }
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::bootstrap_app,
            commands::load_store,
            commands::save_store,
            commands::patch_active_rack,
            commands::prefetch_image_copy,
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
            commands::get_clipboard_history_preview,
            commands::clear_clipboard_history,
            commands::delete_clipboard_history_item,
            commands::copy_clipboard_history_item,
            commands::promote_clipboard_history_item,
            commands::fetch_link_metadata,
            commands::check_for_updates,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if matches!(
                event,
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
            ) {
                let _ = storage::flush_pending_saves(app_handle);
            }
        });
}
