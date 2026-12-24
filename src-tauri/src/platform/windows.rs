use crate::clipboard;
use crate::models::{AppState, MonitorGeometry};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use windows_sys::Win32::Foundation::{
    CloseHandle, GlobalFree, HWND, INVALID_HANDLE_VALUE, LPARAM, LRESULT, POINT, RECT,
    WAIT_OBJECT_0, WPARAM,
};
use windows_sys::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromPoint, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    MONITOR_DEFAULTTOPRIMARY,
};
use windows_sys::Win32::Storage::FileSystem::{
    FindCloseChangeNotification, FindFirstChangeNotificationW, FILE_NOTIFY_CHANGE_FILE_NAME,
    FILE_NOTIFY_CHANGE_LAST_WRITE, FILE_NOTIFY_CHANGE_SIZE,
};
use windows_sys::Win32::System::DataExchange::{
    AddClipboardFormatListener, CloseClipboard, EmptyClipboard, GetClipboardData,
    IsClipboardFormatAvailable, OpenClipboard, SetClipboardData,
};
use windows_sys::Win32::System::Memory::{
    GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE, GMEM_ZEROINIT,
};
use windows_sys::Win32::System::Ole::CF_HDROP;
use windows_sys::Win32::System::Threading::{
    AttachThreadInput, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
    WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows_sys::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
use windows_sys::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
    VK_CONTROL, VK_ESCAPE, VK_LBUTTON, VK_RBUTTON, VK_SPACE, VK_V,
};
use windows_sys::Win32::UI::Shell::{
    DefSubclassProc, DragQueryFileW, SetWindowSubclass, ShellExecuteW, DROPFILES, HDROP,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetClassNameW, GetCursorPos,
    GetForegroundWindow, GetMessageW, GetWindowLongPtrW, GetWindowRect, GetWindowThreadProcessId,
    IsWindow, IsWindowVisible, RegisterClassW, SetForegroundWindow, SetTimer, SetWindowLongPtrW,
    SetWindowPos, TranslateMessage, EVENT_SYSTEM_FOREGROUND, GWL_EXSTYLE, HWND_MESSAGE, MSG,
    SC_KEYMENU, SWP_NOACTIVATE, SWP_NOZORDER, SW_SHOWNORMAL, WINEVENT_OUTOFCONTEXT,
    WM_CLIPBOARDUPDATE, WM_SYSCOMMAND, WM_SYSCHAR, WM_SYSKEYDOWN, WM_TIMER, WNDCLASSW,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
};

static LISTENER_APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static CLIPBOARD_APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static SYSKEY_APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();

// Subclass id of the system-key filter installed on the main window.
const SYSKEY_SUBCLASS_ID: usize = 0xC1;

pub fn read_clipboard_hdrop_paths() -> Vec<PathBuf> {
    let mut results = Vec::new();
    unsafe {
        if IsClipboardFormatAvailable(CF_HDROP as u32) == 0 {
            return results;
        }
        if OpenClipboard(std::ptr::null_mut()) == 0 {
            return results;
        }
        let handle = GetClipboardData(CF_HDROP as u32);
        if !handle.is_null() {
            let hdrop = handle as HDROP;
            let count = DragQueryFileW(hdrop, 0xFFFF_FFFF, std::ptr::null_mut(), 0);
            for i in 0..count {
                let len = DragQueryFileW(hdrop, i, std::ptr::null_mut(), 0);
                if len > 0 {
                    let mut buf = vec![0u16; (len + 1) as usize];
                    let copied = DragQueryFileW(hdrop, i, buf.as_mut_ptr(), buf.len() as u32);
                    if copied > 0 {
                        let s = String::from_utf16_lossy(&buf[..copied as usize]);
                        results.push(PathBuf::from(s));
                    }
                }
            }
        }
        CloseClipboard();
    }
    results
}

pub fn write_clipboard_hdrop_path(path: &str) -> Result<(), String> {
    let mut wide: Vec<u16> = path.encode_utf16().collect();
    wide.push(0);
    wide.push(0);

    let header_size = std::mem::size_of::<DROPFILES>();
    let total_bytes = header_size + wide.len() * std::mem::size_of::<u16>();

    unsafe {
        let hmem = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, total_bytes);
        if hmem.is_null() {
            return Err("分配剪贴板内存失败".to_string());
        }
        let ptr = GlobalLock(hmem) as *mut u8;
        if ptr.is_null() {
            GlobalFree(hmem);
            return Err("锁定剪贴板内存失败".to_string());
        }

        let dropfiles = DROPFILES {
            pFiles: header_size as u32,
            pt: POINT { x: 0, y: 0 },
            fNC: 0,
            fWide: 1,
        };
        std::ptr::copy_nonoverlapping(
            &dropfiles as *const DROPFILES as *const u8,
            ptr,
            header_size,
        );
        std::ptr::copy_nonoverlapping(
            wide.as_ptr() as *const u8,
            ptr.add(header_size),
            wide.len() * std::mem::size_of::<u16>(),
        );
        GlobalUnlock(hmem);

        if OpenClipboard(std::ptr::null_mut()) == 0 {
            GlobalFree(hmem);
            return Err("无法打开系统剪贴板".to_string());
        }
        EmptyClipboard();
        let set_res = SetClipboardData(CF_HDROP as u32, hmem);
        CloseClipboard();
        if set_res.is_null() {
            GlobalFree(hmem);
            return Err("写入文件到剪贴板失败".to_string());
        }
    }
    Ok(())
}

pub fn open_path(path: &str) -> Result<(), String> {
    let p = Path::new(path);
    if !p.exists() {
        return Err("目标路径不存在或已被移动".to_string());
    }
    let op: Vec<u16> = "open\0".encode_utf16().collect();
    let file: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
    let res = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            op.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        ) as isize
    };
    if res <= 32 {
        return Err("打开失败，请确认关联程序或路径权限".to_string());
    }
    Ok(())
}

pub fn reveal_in_explorer(path: &str) -> Result<(), String> {
    let p = Path::new(path);
    if !p.exists() {
        return Err("目标路径不存在或已被移动".to_string());
    }
    if p.is_dir() {
        std::process::Command::new("explorer")
            .arg(path)
            .spawn()
            .map_err(|e| format!("打开资源管理器失败: {e}"))?;
    } else {
        std::process::Command::new("explorer")
            .arg(format!("/select,{}", path))
            .spawn()
            .map_err(|e| format!("打开资源管理器失败: {e}"))?;
    }
    Ok(())
}

pub fn get_foreground_window_excluding(own_hwnd: Option<isize>) -> Option<isize> {
    unsafe {
        let fg = GetForegroundWindow();
        if fg.is_null() {
            return None;
        }
        let fg_val = fg as isize;
        if let Some(own) = own_hwnd {
            if fg_val == own {
                return None;
            }
        }
        Some(fg_val)
    }
}

pub fn get_hwnd_process_name(hwnd_val: isize) -> Option<String> {
    let hwnd = hwnd_val as HWND;
    unsafe {
        if hwnd.is_null() || IsWindow(hwnd) == 0 {
            return None;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == 0 {
            return None;
        }
        let proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if proc.is_null() {
            return None;
        }
        let mut buf = vec![0u16; 512];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(proc, 0, buf.as_mut_ptr(), &mut len);
        CloseHandle(proc);
        if ok == 0 || len == 0 {
            return None;
        }
        let full = String::from_utf16_lossy(&buf[..len as usize]);
        Path::new(&full)
            .file_name()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
    }
}

pub fn restore_foreground_window(hwnd_val: isize) {
    let hwnd = hwnd_val as HWND;
    unsafe {
        if hwnd.is_null() || IsWindow(hwnd) == 0 {
            return;
        }
        let fg = GetForegroundWindow();
        if fg == hwnd {
            return;
        }
        let fg_thread = if !fg.is_null() {
            GetWindowThreadProcessId(fg, std::ptr::null_mut())
        } else {
            0
        };
        let cur_thread = GetCurrentThreadId();
        let attached = fg_thread != 0
            && fg_thread != cur_thread
            && AttachThreadInput(cur_thread, fg_thread, 1) != 0;
        SetForegroundWindow(hwnd);
        if attached {
            AttachThreadInput(cur_thread, fg_thread, 0);
        }
    }
}

pub fn simulate_ctrl_v() {
    let make_key = |vk: u16, flags: u32| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: 0,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    let inputs = [
        make_key(VK_CONTROL, 0),
        make_key(VK_V, 0),
        make_key(VK_V, KEYEVENTF_KEYUP),
        make_key(VK_CONTROL, KEYEVENTF_KEYUP),
    ];
    unsafe {
        SendInput(
            inputs.len() as u32,
            inputs.as_ptr(),
            std::mem::size_of::<INPUT>() as i32,
        );
    }
}

pub fn set_window_focusable(window: &WebviewWindow, focusable: bool) -> Result<(), String> {
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let raw = hwnd.0 as HWND;
            let mut style = GetWindowLongPtrW(raw, GWL_EXSTYLE);
            style |= WS_EX_TOOLWINDOW as isize;
            if focusable {
                style &= !(WS_EX_NOACTIVATE as isize);
            } else {
                style |= WS_EX_NOACTIVATE as isize;
            }
            SetWindowLongPtrW(raw, GWL_EXSTYLE, style);
        }
    }
    if focusable {
        let _ = window.set_focus();
        if let Ok(hwnd) = window.hwnd() {
            unsafe {
                let raw = hwnd.0 as HWND;
                let fg = GetForegroundWindow();
                let fg_thread = if !fg.is_null() {
                    GetWindowThreadProcessId(fg, std::ptr::null_mut())
                } else {
                    0
                };
                let cur_thread = GetCurrentThreadId();
                let attached = fg_thread != 0
                    && fg_thread != cur_thread
                    && AttachThreadInput(cur_thread, fg_thread, 1) != 0;
                SetForegroundWindow(raw);
                if attached {
                    AttachThreadInput(cur_thread, fg_thread, 0);
                }
            }
        }
    }
    Ok(())
}

/// The frameless main window still carries `WS_SYSMENU`, so `Alt+Space` pressed inside the WebView
/// is forwarded to this window and `DefWindowProc` pops the window menu instead of letting the page
/// record the combo. Swallow it here, and while the shortcut recorder is armed report it to the
/// frontend.
pub fn install_syskey_filter(app: AppHandle, window: &WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let _ = SYSKEY_APP_HANDLE.set(app);
    unsafe {
        SetWindowSubclass(
            hwnd.0 as HWND,
            Some(syskey_subclass_proc),
            SYSKEY_SUBCLASS_ID,
            0,
        );
    }
}

unsafe extern "system" fn syskey_subclass_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _subclass_id: usize,
    _ref_data: usize,
) -> LRESULT {
    match msg {
        // Alt+Space shows up as the raw system key, its translated char, or the menu command it
        // would otherwise turn into.
        WM_SYSKEYDOWN | WM_SYSCHAR if wparam == VK_SPACE as usize => {
            report_alt_space();
            0
        }
        // No keyboard-invoked window menu on a frameless rack (a bare Alt press lands here too).
        WM_SYSCOMMAND if (wparam & 0xFFF0) == SC_KEYMENU as usize => 0,
        _ => DefSubclassProc(hwnd, msg, wparam, lparam),
    }
}

fn report_alt_space() {
    let Some(app) = SYSKEY_APP_HANDLE.get() else {
        return;
    };
    if app
        .state::<AppState>()
        .shortcut_recording
        .load(Ordering::SeqCst)
    {
        let _ = app.emit("shortcut-capture", "Alt+Space");
    }
}

pub fn get_monitor_rect_at_cursor(window: &WebviewWindow) -> Option<MonitorGeometry> {
    unsafe {
        let mut pt = POINT { x: 0, y: 0 };
        if GetCursorPos(&mut pt) != 0 {
            let hmon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
            if !hmon.is_null() {
                let mut mi = MONITORINFO {
                    cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                    rcMonitor: RECT {
                        left: 0,
                        top: 0,
                        right: 0,
                        bottom: 0,
                    },
                    rcWork: RECT {
                        left: 0,
                        top: 0,
                        right: 0,
                        bottom: 0,
                    },
                    dwFlags: 0,
                };
                if GetMonitorInfoW(hmon, &mut mi) != 0 {
                    let x = mi.rcMonitor.left;
                    let y = mi.rcMonitor.top;
                    let width = mi.rcMonitor.right - mi.rcMonitor.left;
                    let height = mi.rcMonitor.bottom - mi.rcMonitor.top;
                    let mut dpi_x: u32 = 96;
                    let mut dpi_y: u32 = 96;
                    let scale_factor = if GetDpiForMonitor(hmon, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y) == 0 && dpi_x > 0 {
                        dpi_x as f64 / 96.0
                    } else {
                        window.scale_factor().unwrap_or(1.0)
                    };

                    return Some(MonitorGeometry {
                        x,
                        y,
                        width,
                        height,
                        scale_factor,
                    });
                }
            }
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

pub fn position_window_physical(
    window: &WebviewWindow,
    x: i32,
    y: i32,
    phys_w: i32,
    phys_h: i32,
) -> bool {
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let raw = hwnd.0 as HWND;
            let ok = SetWindowPos(
                raw,
                std::ptr::null_mut(),
                x,
                y,
                phys_w,
                phys_h,
                SWP_NOZORDER | SWP_NOACTIVATE,
            );
            return ok != 0;
        }
    }
    false
}

pub fn is_fullscreen_app_active(window: &WebviewWindow) -> bool {
    unsafe {
        let fg = GetForegroundWindow();
        if fg.is_null() {
            return false;
        }
        if let Ok(own) = window.hwnd() {
            if fg == own.0 as HWND {
                return false;
            }
        }

        let mut class_buf = [0u16; 128];
        let len = GetClassNameW(fg, class_buf.as_mut_ptr(), class_buf.len() as i32);
        if len > 0 {
            let class_name = String::from_utf16_lossy(&class_buf[..len as usize]);
            if matches!(
                class_name.as_str(),
                "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
            ) {
                return false;
            }
        }

        let mut win_rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if GetWindowRect(fg, &mut win_rect) == 0 {
            return false;
        }

        let monitor = MonitorFromWindow(fg, MONITOR_DEFAULTTOPRIMARY);
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            rcMonitor: RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            },
            rcWork: RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            },
            dwFlags: 0,
        };
        if GetMonitorInfoW(monitor, &mut mi) == 0 {
            return false;
        }

        win_rect.left <= mi.rcMonitor.left
            && win_rect.top <= mi.rcMonitor.top
            && win_rect.right >= mi.rcMonitor.right
            && win_rect.bottom >= mi.rcMonitor.bottom
    }
}

fn sync_fullscreen_visibility(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let state = app.state::<AppState>();
    let fullscreen = is_fullscreen_app_active(&window);
    if fullscreen {
        if !state.is_expanded.load(Ordering::Relaxed)
            && !state.hidden_by_fullscreen.swap(true, Ordering::SeqCst)
        {
            let _ = window.hide();
        }
    } else if state.hidden_by_fullscreen.swap(false, Ordering::SeqCst) {
        let _ = window.show();
    }
}

unsafe extern "system" fn win_event_proc(
    _hook: HWINEVENTHOOK,
    event: u32,
    _hwnd: HWND,
    _id_object: i32,
    _id_child: i32,
    _id_event_thread: u32,
    _dwms_event_time: u32,
) {
    if event == EVENT_SYSTEM_FOREGROUND {
        if let Some(app) = LISTENER_APP_HANDLE.get() {
            sync_fullscreen_visibility(app);
        }
    }
}

pub fn start_fullscreen_listener(app: AppHandle) {
    if LISTENER_APP_HANDLE.set(app).is_err() {
        return;
    }
    std::thread::Builder::new()
        .name("clipline-fullscreen-hook".to_string())
        .spawn(|| unsafe {
            let hook = SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                std::ptr::null_mut(),
                Some(win_event_proc),
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            );
            // Low-frequency fallback timer (2s) catches in-place F11 fullscreen toggles
            // that do not trigger EVENT_SYSTEM_FOREGROUND.
            SetTimer(std::ptr::null_mut(), 1, 2000, None);

            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                if msg.message == WM_TIMER {
                    if let Some(app) = LISTENER_APP_HANDLE.get() {
                        sync_fullscreen_visibility(app);
                    }
                }
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            if !hook.is_null() {
                windows_sys::Win32::UI::Accessibility::UnhookWinEvent(hook);
            }
        })
        .ok();
}

unsafe extern "system" fn clipboard_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if msg == WM_CLIPBOARDUPDATE {
        if let Some(app) = CLIPBOARD_APP_HANDLE.get() {
            clipboard::record_clipboard_snapshot(app);
        }
        return 0;
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

pub fn start_clipboard_listener(app: AppHandle) {
    if CLIPBOARD_APP_HANDLE.set(app).is_err() {
        return;
    }
    std::thread::Builder::new()
        .name("clipline-clipboard-listener".to_string())
        .spawn(|| unsafe {
            let class_name: Vec<u16> = "ClipLineClipboardMsgWindow\0".encode_utf16().collect();
            let mut wc: WNDCLASSW = std::mem::zeroed();
            wc.lpfnWndProc = Some(clipboard_wnd_proc);
            wc.lpszClassName = class_name.as_ptr();
            RegisterClassW(&wc);

            let hwnd = CreateWindowExW(
                0,
                class_name.as_ptr(),
                class_name.as_ptr(),
                0,
                0,
                0,
                0,
                0,
                HWND_MESSAGE,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null(),
            );
            if hwnd.is_null() {
                return;
            }
            AddClipboardFormatListener(hwnd);

            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        })
        .ok();
}

/// Blocks efficiently on the OS kernel until a file in `dir` is created, renamed, or modified,
/// or until `timeout_ms` elapses (zero CPU / zero disk polling while idle).
pub fn wait_dir_change(dir: &Path, timeout_ms: u32) -> bool {
    let wide: Vec<u16> = dir
        .as_os_str()
        .to_string_lossy()
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        let handle = FindFirstChangeNotificationW(
            wide.as_ptr(),
            0,
            FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_SIZE | FILE_NOTIFY_CHANGE_LAST_WRITE,
        );
        if handle.is_null() || handle == INVALID_HANDLE_VALUE {
            std::thread::sleep(std::time::Duration::from_millis(timeout_ms as u64));
            return false;
        }
        let wait_res = WaitForSingleObject(handle, timeout_ms);
        FindCloseChangeNotification(handle);
        wait_res == WAIT_OBJECT_0
    }
}

/// Detects whether the non-focusable tray menu should dismiss: Esc pressed, mouse click outside
/// the menu bounds, the opener window (e.g. Windows hidden-tray overflow) closed, or foreground
/// switched to another application.
pub fn should_dismiss_tray_menu(menu_hwnd: isize, opener_hwnd: Option<isize>) -> bool {
    unsafe {
        if (GetAsyncKeyState(VK_ESCAPE as i32) as u16 & 0x8000) != 0 {
            return true;
        }

        let mouse_down = (GetAsyncKeyState(VK_LBUTTON as i32) as u16 & 0x8000) != 0
            || (GetAsyncKeyState(VK_RBUTTON as i32) as u16 & 0x8000) != 0;
        if mouse_down {
            let mut pt = POINT { x: 0, y: 0 };
            let mut rect = RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            if GetCursorPos(&mut pt) != 0 && GetWindowRect(menu_hwnd as HWND, &mut rect) != 0 {
                let inside = pt.x >= rect.left
                    && pt.x <= rect.right
                    && pt.y >= rect.top
                    && pt.y <= rect.bottom;
                if !inside {
                    return true;
                }
            }
        }

        if let Some(opener) = opener_hwnd {
            let opener_ptr = opener as HWND;
            if IsWindow(opener_ptr) == 0 || IsWindowVisible(opener_ptr) == 0 {
                return true;
            }
            let fg = GetForegroundWindow();
            if !fg.is_null() && fg as isize != opener && fg as isize != menu_hwnd {
                return true;
            }
        }

        false
    }
}
