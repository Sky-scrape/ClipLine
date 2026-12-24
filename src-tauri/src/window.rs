use crate::models::{AppState, RackExpandResult};
use crate::platform;
use crate::storage;
use std::sync::atomic::Ordering;
use std::time::Duration;
use tauri::utils::config::WebviewUrl;
use tauri::webview::WebviewWindowBuilder;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Position, Rect, Size, WebviewWindow};

const COLLAPSED_WIDTH: f64 = 210.0;
const COLLAPSED_HEIGHT: f64 = 26.0;
const SIDE_HANDLE_WIDTH: f64 = 26.0;
const SIDE_HANDLE_HEIGHT: f64 = 128.0;
const SIDE_HANDLE_TOP_OFFSET: f64 = 160.0;
const MACOS_TOP_BREATHING_GAP: f64 = 32.0;
const EXPANDED_MAX_WIDTH: f64 = 1020.0;
const EXPANDED_HEIGHT: f64 = 580.0;
const MIN_EXPANDED_WIDTH: f64 = 320.0;
const MONITOR_HORIZONTAL_MARGIN: f64 = 32.0;

pub fn position_window_top_center(
    window: &WebviewWindow,
    desired_logical_w: f64,
    logical_h: f64,
    clamp_to_monitor: bool,
) -> Result<RackExpandResult, String> {
    position_window_top_with_align(window, desired_logical_w, logical_h, clamp_to_monitor, "center")
}

pub fn position_window_top_with_align(
    window: &WebviewWindow,
    desired_logical_w: f64,
    logical_h: f64,
    clamp_to_monitor: bool,
    align: &str,
) -> Result<RackExpandResult, String> {
    if let Some(mon) = platform::get_monitor_rect_at_cursor(window) {
        let scale = if mon.scale_factor > 0.0 {
            mon.scale_factor
        } else {
            1.0
        };
        let monitor_logical_w = mon.width as f64 / scale;
        let actual_logical_w = if clamp_to_monitor {
            let max_fit = (monitor_logical_w - MONITOR_HORIZONTAL_MARGIN).max(MIN_EXPANDED_WIDTH);
            desired_logical_w.min(max_fit)
        } else {
            desired_logical_w
        };

        let phys_w = (actual_logical_w * scale).round() as i32;
        let phys_h = (logical_h * scale).round() as i32;
        let edge_pad = (24.0 * scale).round() as i32;
        let x = match align {
            "edge-left" => mon.x,
            "edge-right" => mon.x + mon.width - phys_w,
            "left" => mon.x + edge_pad,
            "right" => mon.x + mon.width - phys_w - edge_pad,
            _ => mon.x + (mon.width - phys_w) / 2,
        };
        // macOS 展开态比 visibleFrame.top 额外下移 32px，防止操作挂杆标签时过冲触发系统上栏
        let top_gap = if cfg!(target_os = "macos") && clamp_to_monitor {
            (MACOS_TOP_BREATHING_GAP * scale).round() as i32
        } else {
            0
        };
        let y = mon.y + top_gap;

        if !platform::position_window_physical(window, x, y, phys_w, phys_h) {
            window
                .set_size(Size::Logical(LogicalSize::new(actual_logical_w, logical_h)))
                .map_err(|e| e.to_string())?;
            window
                .set_position(Position::Physical(PhysicalPosition::new(x, y)))
                .map_err(|e| e.to_string())?;
        }

        return Ok(RackExpandResult {
            width: actual_logical_w,
            height: logical_h,
            foreground_process: None,
        });
    }

    window
        .set_size(Size::Logical(LogicalSize::new(desired_logical_w, logical_h)))
        .map_err(|e| e.to_string())?;

    Ok(RackExpandResult {
        width: desired_logical_w,
        height: logical_h,
        foreground_process: None,
    })
}

/// 根据 handle_position 应用收起态窗口状态：隐藏、左右侧边竖向拉耳或顶部横条。
pub fn apply_collapsed_window_state(
    window: &WebviewWindow,
    handle_position: &str,
) -> Result<RackExpandResult, String> {
    if handle_position == "hidden" {
        let _ = window.hide();
        return Ok(RackExpandResult {
            width: 0.0,
            height: 0.0,
            foreground_process: None,
        });
    }

    if handle_position == "side-left" || handle_position == "side-right" {
        if let Some(mon) = platform::get_monitor_rect_at_cursor(window) {
            let scale = if mon.scale_factor > 0.0 {
                mon.scale_factor
            } else {
                1.0
            };
            let phys_w = (SIDE_HANDLE_WIDTH * scale).round() as i32;
            let phys_h = (SIDE_HANDLE_HEIGHT * scale).round() as i32;
            let x = if handle_position == "side-right" {
                mon.x + mon.width - phys_w
            } else {
                mon.x
            };
            let desired_offset = (SIDE_HANDLE_TOP_OFFSET * scale).round() as i32;
            let max_offset = (mon.height - phys_h - (24.0 * scale).round() as i32).max(0);
            let y = mon.y + desired_offset.min(max_offset);

            if !platform::position_window_physical(window, x, y, phys_w, phys_h) {
                window
                    .set_size(Size::Logical(LogicalSize::new(
                        SIDE_HANDLE_WIDTH,
                        SIDE_HANDLE_HEIGHT,
                    )))
                    .map_err(|e| e.to_string())?;
                window
                    .set_position(Position::Physical(PhysicalPosition::new(x, y)))
                    .map_err(|e| e.to_string())?;
            }
        }
        let _ = window.show();
        return Ok(RackExpandResult {
            width: SIDE_HANDLE_WIDTH,
            height: SIDE_HANDLE_HEIGHT,
            foreground_process: None,
        });
    }

    let res = position_window_top_with_align(
        window,
        COLLAPSED_WIDTH,
        COLLAPSED_HEIGHT,
        false,
        handle_position,
    )?;
    let _ = window.show();
    Ok(res)
}

#[cfg(windows)]
fn own_hwnd(window: &WebviewWindow) -> Option<isize> {
    window.hwnd().ok().map(|h| h.0 as isize)
}

#[cfg(not(windows))]
fn own_hwnd(_window: &WebviewWindow) -> Option<isize> {
    None
}

pub fn capture_prev_foreground(app: &AppHandle, window: &WebviewWindow) {
    let state = app.state::<AppState>();
    if let Some(fg) = platform::get_foreground_window_excluding(own_hwnd(window)) {
        if let Ok(mut guard) = state.prev_foreground_hwnd.lock() {
            if guard.is_none() {
                *guard = Some(fg);
            }
        }
    }
}

pub fn restore_prev_foreground(app: &AppHandle) {
    let state = app.state::<AppState>();
    let prev = state
        .prev_foreground_hwnd
        .lock()
        .ok()
        .and_then(|mut guard| guard.take());
    if let Some(hwnd) = prev {
        platform::restore_foreground_window(hwnd);
    }
}

pub fn set_rack_expanded(
    app: &AppHandle,
    window: &WebviewWindow,
    expanded: bool,
) -> Result<RackExpandResult, String> {
    let state = app.state::<AppState>();
    state.is_expanded.store(expanded, Ordering::SeqCst);
    let settings = storage::load_settings(app).unwrap_or_default();

    if expanded {
        state.hidden_by_fullscreen.store(false, Ordering::SeqCst);
        capture_prev_foreground(app, window);
        let fg_proc = state
            .prev_foreground_hwnd
            .lock()
            .ok()
            .and_then(|g| *g)
            .and_then(platform::get_hwnd_process_name);

        let expand_align = match settings.handle_position.as_str() {
            "side-left" => "edge-left",
            "side-right" => "edge-right",
            _ => "center",
        };
        let mut res = position_window_top_with_align(
            window,
            EXPANDED_MAX_WIDTH,
            EXPANDED_HEIGHT,
            true,
            expand_align,
        )?;
        let _ = window.show();
        #[cfg(target_os = "macos")]
        let _ = window.set_focus();

        res.foreground_process = fg_proc;
        let _ = app.emit("rack-width-changed", res.width);
        Ok(res)
    } else {
        state.shortcut_recording.store(false, Ordering::SeqCst);
        let res = apply_collapsed_window_state(window, &settings.handle_position)?;
        let _ = set_window_focusable(app, window, false);
        Ok(res)
    }
}

pub fn trigger_auto_paste(app: &AppHandle, window: &WebviewWindow) {
    let state = app.state::<AppState>();
    state.is_expanded.store(false, Ordering::SeqCst);
    let _ = platform::set_window_focusable(window, false);
    restore_prev_foreground(app);
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_millis(75));
        platform::simulate_ctrl_v();
    });
}

pub fn set_window_focusable(
    app: &AppHandle,
    window: &WebviewWindow,
    focusable: bool,
) -> Result<(), String> {
    if focusable {
        capture_prev_foreground(app, window);
        platform::set_window_focusable(window, true)
    } else {
        platform::set_window_focusable(window, false)?;
        let state = app.state::<AppState>();
        if !state.is_expanded.load(Ordering::SeqCst) {
            restore_prev_foreground(app);
        }
        Ok(())
    }
}

pub fn trigger_toggle_rack(app: &AppHandle) {
    hide_tray_menu(app);
    let state = app.state::<AppState>();
    let currently_expanded = state.is_expanded.load(Ordering::SeqCst);

    if let Some(window) = app.get_webview_window("main") {
        if !currently_expanded {
            capture_prev_foreground(app, &window);
            if state.hidden_by_fullscreen.swap(false, Ordering::SeqCst) {
                let _ = window.show();
            }
            let _ = platform::set_window_focusable(&window, true);
        }
    }

    let _ = app.emit("toggle-rack", ());
}

const TRAY_MENU_IDLE_DESTROY_SECS: u64 = 30;
const TRAY_MENU_WIDTH: f64 = 188.0;
const TRAY_MENU_HEIGHT: f64 = 154.0;

fn ensure_tray_menu_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(existing) = app.get_webview_window("tray-menu") {
        return Ok(existing);
    }
    WebviewWindowBuilder::new(
        app,
        "tray-menu",
        WebviewUrl::App("index.html?view=tray-menu".into()),
    )
    .title("")
    .inner_size(TRAY_MENU_WIDTH, TRAY_MENU_HEIGHT)
    .resizable(false)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .focusable(false)
    .visible(false)
    .focused(false)
    .build()
    .map_err(|e| format!("创建托盘菜单窗口失败: {e}"))
}

/// Lazily creates and shows the custom tray menu near the tray icon, or hides it when already up.
pub fn show_tray_menu(app: &AppHandle, icon_rect: &Rect) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("tray-menu") {
        if existing.is_visible().unwrap_or(false) {
            hide_tray_menu(app);
            return Ok(());
        }
    }

    let state = app.state::<AppState>();
    let gen = state.tray_menu_generation.fetch_add(1, Ordering::SeqCst) + 1;

    let window = ensure_tray_menu_window(app)?;
    let opener_hwnd = platform::get_foreground_window_excluding(own_hwnd(&window));
    let size = window.inner_size().map_err(|e| e.to_string())?;
    let scale = window.scale_factor().unwrap_or(1.0);
    let (icon_x, icon_y) = match icon_rect.position {
        Position::Physical(p) => (p.x as f64, p.y as f64),
        Position::Logical(p) => (p.x as f64 * scale, p.y as f64 * scale),
    };
    let (icon_width, icon_height) = match icon_rect.size {
        Size::Physical(s) => (s.width as f64, s.height as f64),
        Size::Logical(s) => (s.width as f64 * scale, s.height as f64 * scale),
    };
    let mut x = icon_x + icon_width / 2.0 - size.width as f64 / 2.0;
    let mut y = icon_y - size.height as f64 + 6.0 * scale;

    // Keep the menu fully within the monitor that owns the tray icon.
    if let Some(monitor) = platform::get_monitor_rect_at_cursor(&window) {
        let margin = 6.0 * scale;
        let min_x = monitor.x as f64 + margin;
        let max_x = monitor.x as f64 + monitor.width as f64 - size.width as f64 - margin;
        if max_x >= min_x {
            x = x.clamp(min_x, max_x);
        }
        let min_y = monitor.y as f64 + margin;
        if y < min_y {
            y = icon_y + icon_height + 2.0 * scale;
        }
        y = y.max(min_y);
    }

    window
        .set_position(Position::Physical(PhysicalPosition::new(
            x.round() as i32,
            y.round() as i32,
        )))
        .map_err(|e| e.to_string())?;
    window.show().map_err(|e| e.to_string())?;
    let _ = app.emit("tray-menu-shown", ());

    if let Some(menu_hwnd) = own_hwnd(&window) {
        let app_clone = app.clone();
        std::thread::spawn(move || {
            // Brief grace period so the opening right-click release doesn't immediately dismiss.
            std::thread::sleep(Duration::from_millis(120));
            loop {
                let st = app_clone.state::<AppState>();
                if st.tray_menu_generation.load(Ordering::SeqCst) != gen {
                    break;
                }
                let visible = app_clone
                    .get_webview_window("tray-menu")
                    .and_then(|w| w.is_visible().ok())
                    .unwrap_or(false);
                if !visible {
                    break;
                }
                if platform::should_dismiss_tray_menu(menu_hwnd, opener_hwnd) {
                    hide_tray_menu(&app_clone);
                    break;
                }
                std::thread::sleep(Duration::from_millis(35));
            }
        });
    }

    Ok(())
}

pub fn hide_tray_menu(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("tray-menu") {
        let _ = window.hide();
    }
    let state = app.state::<AppState>();
    let gen = state.tray_menu_generation.fetch_add(1, Ordering::SeqCst) + 1;
    let app_clone = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(TRAY_MENU_IDLE_DESTROY_SECS));
        let st = app_clone.state::<AppState>();
        if st.tray_menu_generation.load(Ordering::SeqCst) == gen {
            if let Some(win) = app_clone.get_webview_window("tray-menu") {
                if !win.is_visible().unwrap_or(false) {
                    let _ = win.destroy();
                }
            }
        }
    });
}
