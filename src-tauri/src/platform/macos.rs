use crate::clipboard;
use crate::models::MonitorGeometry;
use core_graphics::event::{CGEvent, CGEventFlags, CGEventTapLocation, CGKeyCode};
use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
use objc2::runtime::AnyObject;
use objc2::{msg_send, MainThreadMarker};
use objc2_app_kit::{
    NSApplicationActivationOptions, NSEvent, NSPasteboard, NSRunningApplication, NSScreen,
    NSWorkspace,
};
use objc2_foundation::{NSArray, NSString, NSURL};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use std::time::Duration;
use tauri::{AppHandle, PhysicalPosition, PhysicalSize, Position, Size, WebviewWindow};

static CLIPBOARD_APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();

/// Virtual key code for `V` on macOS ANSI/ISO layouts (`kVK_ANSI_V`).
const KVK_ANSI_V: CGKeyCode = 9;
const CLIPBOARD_POLL_INTERVAL: Duration = Duration::from_millis(450);

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrusted() -> bool;
}

fn is_http_url(value: &str) -> bool {
    value.starts_with("http://") || value.starts_with("https://")
}

/// Reads file paths from the macOS pasteboard (`NSFilenamesPboardType` first, then
/// `public.file-url` fallback for single-file copies).
pub fn read_clipboard_hdrop_paths() -> Vec<PathBuf> {
    let mut results = Vec::new();
    let pb = NSPasteboard::generalPasteboard();

    let filenames_type = NSString::from_str("NSFilenamesPboardType");
    if let Some(plist) = pb.propertyListForType(&filenames_type) {
        let obj: &AnyObject = &plist;
        let is_array: bool = unsafe { msg_send![obj, isKindOfClass: objc2::class!(NSArray)] };
        if is_array {
            let count: usize = unsafe { msg_send![obj, count] };
            for i in 0..count {
                let item: *mut AnyObject = unsafe { msg_send![obj, objectAtIndex: i] };
                if item.is_null() {
                    continue;
                }
                let is_str: bool = unsafe { msg_send![item, isKindOfClass: objc2::class!(NSString)] };
                if is_str {
                    let s: &NSString = unsafe { &*(item as *const NSString) };
                    let path_str = s.to_string();
                    if !path_str.is_empty() {
                        results.push(PathBuf::from(path_str));
                    }
                }
            }
        }
    }

    if !results.is_empty() {
        return results;
    }

    let file_url_type = NSString::from_str("public.file-url");
    if let Some(url_str) = pb.stringForType(&file_url_type) {
        if let Some(url) = NSURL::URLWithString(&url_str) {
            if let Some(path_ns) = url.path() {
                let path_str = path_ns.to_string();
                if !path_str.is_empty() {
                    results.push(PathBuf::from(path_str));
                }
            }
        }
    }

    results
}

/// Writes a file path to the macOS pasteboard as both `public.file-url` and
/// `NSFilenamesPboardType` so Finder and legacy apps both accept the paste.
pub fn write_clipboard_hdrop_path(path: &str) -> Result<(), String> {
    if !Path::new(path).exists() {
        return Err("文件不存在或已被移动".to_string());
    }

    let pb = NSPasteboard::generalPasteboard();
    pb.clearContents();

    let ns_path = NSString::from_str(path);
    let url = NSURL::fileURLWithPath(&ns_path);
    let file_url_type = NSString::from_str("public.file-url");
    let mut wrote_any = false;

    if let Some(abs_url) = url.absoluteString() {
        if pb.setString_forType(&abs_url, &file_url_type) {
            wrote_any = true;
        }
    }

    let filenames_type = NSString::from_str("NSFilenamesPboardType");
    let array = NSArray::from_retained_slice(&[ns_path]);
    let wrote_list = unsafe { pb.setPropertyList_forType(&array, &filenames_type) };
    if wrote_list {
        wrote_any = true;
    }

    if wrote_any {
        Ok(())
    } else {
        Err("写入文件到剪贴板失败".to_string())
    }
}

pub fn open_path(path: &str) -> Result<(), String> {
    if !is_http_url(path) && !Path::new(path).exists() {
        return Err("目标路径不存在或已被移动".to_string());
    }
    Command::new("open")
        .arg(path)
        .spawn()
        .map_err(|e| format!("打开失败，请确认关联程序或路径权限: {e}"))?;
    Ok(())
}

pub fn reveal_in_explorer(path: &str) -> Result<(), String> {
    if !Path::new(path).exists() {
        return Err("目标路径不存在或已被移动".to_string());
    }
    Command::new("open")
        .args(["-R", path])
        .spawn()
        .map_err(|e| format!("在 Finder 中显示失败: {e}"))?;
    Ok(())
}

/// On macOS we store the frontmost application's PID as `isize`.
pub fn get_foreground_window_excluding(own_hwnd: Option<isize>) -> Option<isize> {
    let workspace = NSWorkspace::sharedWorkspace();
    let app = workspace.frontmostApplication()?;
    let pid = app.processIdentifier();
    if pid <= 0 || pid == std::process::id() as i32 {
        return None;
    }
    if let Some(own) = own_hwnd {
        if pid as isize == own {
            return None;
        }
    }
    Some(pid as isize)
}

pub fn get_hwnd_process_name(hwnd_val: isize) -> Option<String> {
    if hwnd_val <= 0 {
        return None;
    }
    let app = NSRunningApplication::runningApplicationWithProcessIdentifier(hwnd_val as i32)?;
    app.localizedName()
        .or_else(|| app.bundleIdentifier())
        .map(|s| s.to_string().to_ascii_lowercase())
}

pub fn restore_foreground_window(hwnd_val: isize) {
    if hwnd_val <= 0 {
        return;
    }
    let Some(app) = NSRunningApplication::runningApplicationWithProcessIdentifier(hwnd_val as i32)
    else {
        return;
    };
    #[allow(deprecated)]
    let _ = app.activateWithOptions(NSApplicationActivationOptions::ActivateIgnoringOtherApps);
}

pub fn is_foreground_window(hwnd_val: isize) -> bool {
    if hwnd_val <= 0 {
        return false;
    }
    NSWorkspace::sharedWorkspace()
        .frontmostApplication()
        .map(|app| app.processIdentifier() == hwnd_val as i32)
        .unwrap_or(false)
}

/// Simulates `Cmd+V` on macOS using Core Graphics events.
/// Safely degrades with a stderr warning if Accessibility permission has not been granted.
pub fn simulate_ctrl_v() {
    let trusted = unsafe { AXIsProcessTrusted() };
    if !trusted {
        eprintln!(
            "[ClipLine] 未授予「辅助功能」权限，已跳过自动粘贴 (Cmd+V)。\
             请前往 系统设置 → 隐私与安全性 → 辅助功能 中允许 ClipLine。"
        );
        return;
    }

    let Ok(source) = CGEventSource::new(CGEventSourceStateID::HIDSystemState) else {
        eprintln!("[ClipLine] 创建 CGEventSource 失败，已跳过自动粘贴。");
        return;
    };

    if let (Ok(key_down), Ok(key_up)) = (
        CGEvent::new_keyboard_event(source.clone(), KVK_ANSI_V, true),
        CGEvent::new_keyboard_event(source, KVK_ANSI_V, false),
    ) {
        key_down.set_flags(CGEventFlags::CGEventFlagCommand);
        key_up.set_flags(CGEventFlags::CGEventFlagCommand);
        key_down.post(CGEventTapLocation::HID);
        key_up.post(CGEventTapLocation::HID);
    }
}

pub fn set_window_focusable(window: &WebviewWindow, focusable: bool) -> Result<(), String> {
    if focusable {
        let _ = window.set_focus();
    }
    Ok(())
}

pub fn install_syskey_filter(_app: AppHandle, _window: &WebviewWindow) {}

/// Returns the `visibleFrame` (excluding the top Menu Bar, Notch area, and Dock) of the screen
/// containing the mouse cursor, converted from Cocoa bottom-left logical coordinates to Tauri
/// top-left physical coordinates.
pub fn get_monitor_rect_at_cursor(window: &WebviewWindow) -> Option<MonitorGeometry> {
    if let Some(mtm) = MainThreadMarker::new() {
        let mouse = NSEvent::mouseLocation();
        let screens = NSScreen::screens(mtm);
        if !screens.is_empty() {
            let primary_height = screens.objectAtIndex(0).frame().size.height;
            let mut target_screen = None;
            for i in 0..screens.len() {
                let s = screens.objectAtIndex(i);
                let frame = s.frame();
                let inside = mouse.x >= frame.origin.x
                    && mouse.x <= frame.origin.x + frame.size.width
                    && mouse.y >= frame.origin.y
                    && mouse.y <= frame.origin.y + frame.size.height;
                if inside {
                    target_screen = Some(s);
                    break;
                }
            }
            let screen = target_screen
                .or_else(|| NSScreen::mainScreen(mtm))
                .unwrap_or_else(|| screens.objectAtIndex(0));

            let visible = screen.visibleFrame();
            let scale = screen.backingScaleFactor().max(1.0);
            let top_logical_y = primary_height - (visible.origin.y + visible.size.height);

            return Some(MonitorGeometry {
                x: (visible.origin.x * scale).round() as i32,
                y: (top_logical_y * scale).round() as i32,
                width: (visible.size.width * scale).round() as i32,
                height: (visible.size.height * scale).round() as i32,
                scale_factor: scale,
            });
        }
    }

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

/// Positions and resizes using Tauri's physical-coordinate API so macOS bottom-left NSWindow
/// conversion and Retina `scale_factor` stay consistent with `tao`.
pub fn position_window_physical(
    window: &WebviewWindow,
    x: i32,
    y: i32,
    phys_w: i32,
    phys_h: i32,
) -> bool {
    let sized = window
        .set_size(Size::Physical(PhysicalSize::new(
            phys_w.max(1) as u32,
            phys_h.max(1) as u32,
        )))
        .is_ok();
    let moved = window
        .set_position(Position::Physical(PhysicalPosition::new(x, y)))
        .is_ok();
    sized && moved
}

/// Safe default on macOS: checking `visibleFrame == frame` false-positives when users enable
/// "Automatically hide and show the menu bar". Full Space-based fullscreen detection requires
/// real-Mac verification (e.g. via `CGWindowListCopyWindowInfo`).
pub fn is_fullscreen_app_active(_window: &WebviewWindow) -> bool {
    false
}

pub fn start_fullscreen_listener(_app: AppHandle) {}

/// Polls `NSPasteboard.generalPasteboard.changeCount` on a lightweight background thread.
/// Self-writes are filtered inside `clipboard::record_clipboard_snapshot`.
pub fn start_clipboard_listener(app: AppHandle) {
    if CLIPBOARD_APP_HANDLE.set(app).is_err() {
        return;
    }
    std::thread::Builder::new()
        .name("clipline-clipboard-listener".to_string())
        .spawn(|| {
            let mut last_count = NSPasteboard::generalPasteboard().changeCount();
            loop {
                std::thread::sleep(CLIPBOARD_POLL_INTERVAL);
                let current_count = NSPasteboard::generalPasteboard().changeCount();
                if current_count != last_count {
                    last_count = current_count;
                    if let Some(app) = CLIPBOARD_APP_HANDLE.get() {
                        clipboard::notify_clipboard_changed(app);
                    }
                }
            }
        })
        .ok();
}

fn rack_data_stamp(dir: &Path) -> Option<(u64, u128)> {
    let meta = std::fs::metadata(dir.join("rack_data.json")).ok()?;
    let modified_ns = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    Some((meta.len(), modified_ns))
}

/// Lightweight polling watcher for macOS sync directories: checks `rack_data.json`
/// size and modification timestamp until it changes or `timeout_ms` elapses.
pub fn wait_dir_change(dir: &Path, timeout_ms: u32) -> bool {
    const POLL_STEP: Duration = Duration::from_millis(250);
    let initial = rack_data_stamp(dir);
    let deadline = std::time::Instant::now() + Duration::from_millis(timeout_ms as u64);
    loop {
        let now = std::time::Instant::now();
        if now >= deadline {
            return false;
        }
        std::thread::sleep((deadline - now).min(POLL_STEP));
        if rack_data_stamp(dir) != initial {
            return true;
        }
    }
}
