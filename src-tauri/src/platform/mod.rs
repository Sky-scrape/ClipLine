#[cfg(windows)]
mod tray_menu;
#[cfg(windows)]
mod windows;

#[cfg(windows)]
pub use tray_menu::{show_native_tray_menu, TrayMenuAction};
#[cfg(windows)]
pub use windows::*;

#[cfg(target_os = "macos")]
mod macos;

#[cfg(target_os = "macos")]
pub use macos::*;

#[cfg(not(any(windows, target_os = "macos")))]
mod fallback {
    use crate::models::MonitorGeometry;
    use std::path::PathBuf;
    use tauri::{AppHandle, WebviewWindow};

    pub fn read_clipboard_hdrop_paths() -> Vec<PathBuf> {
        Vec::new()
    }

    pub fn write_clipboard_hdrop_path(_path: &str) -> Result<(), String> {
        Err("当前系统暂不支持复制文件到剪贴板".to_string())
    }

    pub fn open_path(_path: &str) -> Result<(), String> {
        Err("当前系统暂不支持直接打开路径".to_string())
    }

    pub fn reveal_in_explorer(_path: &str) -> Result<(), String> {
        Err("当前系统暂不支持在资源管理器中显示".to_string())
    }

    pub fn get_foreground_window_excluding(_own_hwnd: Option<isize>) -> Option<isize> {
        None
    }

    pub fn get_hwnd_process_name(_hwnd_val: isize) -> Option<String> {
        None
    }

    pub fn restore_foreground_window(_hwnd_val: isize) {}

    pub fn is_foreground_window(_hwnd_val: isize) -> bool {
        true
    }

    pub fn simulate_ctrl_v() {}

    pub fn set_window_focusable(window: &WebviewWindow, focusable: bool) -> Result<(), String> {
        if focusable {
            let _ = window.set_focus();
        }
        Ok(())
    }

    pub fn install_syskey_filter(_app: AppHandle, _window: &WebviewWindow) {}

    pub fn get_monitor_rect_at_cursor(window: &WebviewWindow) -> Option<MonitorGeometry> {
        let monitor = window
            .current_monitor()
            .ok()
            .flatten()
            .or_else(|| window.primary_monitor().ok().flatten())?;
        let pos = monitor.position();
        let size = monitor.size();
        Some(MonitorGeometry {
            x: pos.x,
            y: pos.y,
            width: size.width as i32,
            height: size.height as i32,
            scale_factor: monitor.scale_factor(),
        })
    }

    pub fn position_window_physical(
        _window: &WebviewWindow,
        _x: i32,
        _y: i32,
        _phys_w: i32,
        _phys_h: i32,
    ) -> bool {
        false
    }

    pub fn is_fullscreen_app_active(_window: &WebviewWindow) -> bool {
        false
    }

    pub fn start_fullscreen_listener(_app: AppHandle) {}

    pub fn start_clipboard_listener(_app: AppHandle) {}

    pub fn wait_dir_change(_dir: &std::path::Path, timeout_ms: u32) -> bool {
        std::thread::sleep(std::time::Duration::from_millis(timeout_ms as u64));
        false
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub use fallback::*;
