use crate::models::{AppState, RackExpandResult};
use crate::platform;
use crate::storage;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Position, Size, WebviewWindow};

static AUTO_PASTE_SEQ: AtomicU64 = AtomicU64::new(0);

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

fn window_already_at(window: &WebviewWindow, x: i32, y: i32, phys_w: i32, phys_h: i32) -> bool {
    let Ok(pos) = window.outer_position() else {
        return false;
    };
    let Ok(size) = window.inner_size() else {
        return false;
    };
    (pos.x - x).abs() <= 2
        && (pos.y - y).abs() <= 2
        && (size.width as i32 - phys_w).abs() <= 2
        && (size.height as i32 - phys_h).abs() <= 2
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

        // Zero-resize fast path: if window is already at target rect (e.g. hidden handle mode),
        // skip SetWindowPos / WebView2 surface reallocation completely.
        if !window_already_at(window, x, y, phys_w, phys_h) {
            if !platform::position_window_physical(window, x, y, phys_w, phys_h) {
                window
                    .set_size(Size::Logical(LogicalSize::new(actual_logical_w, logical_h)))
                    .map_err(|e| e.to_string())?;
                window
                    .set_position(Position::Physical(PhysicalPosition::new(x, y)))
                    .map_err(|e| e.to_string())?;
            }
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
        // Keep current expanded geometry while hidden so the next expand is a pure ShowWindow (zero resize).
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

            if !window_already_at(window, x, y, phys_w, phys_h) {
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

pub fn restore_prev_foreground(app: &AppHandle) -> Option<isize> {
    let state = app.state::<AppState>();
    let prev = state
        .prev_foreground_hwnd
        .lock()
        .ok()
        .and_then(|mut guard| guard.take());
    if let Some(hwnd) = prev {
        platform::restore_foreground_window(hwnd);
    }
    prev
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

fn run_auto_paste_sequence<FCheck, FPaste>(
    target_hwnd: Option<isize>,
    my_seq: u64,
    current_seq: &AtomicU64,
    timeout: Duration,
    poll_interval: Duration,
    mut is_focused: FCheck,
    mut simulate_paste: FPaste,
) -> bool
where
    FCheck: FnMut(isize) -> bool,
    FPaste: FnMut(),
{
    let Some(hwnd) = target_hwnd.filter(|&h| h > 0) else {
        return false;
    };
    let deadline = Instant::now() + timeout;
    loop {
        if current_seq.load(Ordering::SeqCst) != my_seq {
            return false;
        }
        if is_focused(hwnd) {
            if !poll_interval.is_zero() {
                std::thread::sleep(Duration::from_millis(6));
            }
            if current_seq.load(Ordering::SeqCst) != my_seq || !is_focused(hwnd) {
                return false;
            }
            simulate_paste();
            return true;
        }
        let now = Instant::now();
        if now >= deadline {
            return false;
        }
        let sleep_for = (deadline - now).min(poll_interval);
        if !sleep_for.is_zero() {
            std::thread::sleep(sleep_for);
        }
    }
}

/// Safe auto-paste: restores previous foreground window, polls until the OS confirms
/// focus has returned (capped at 120ms), and NEVER simulates Ctrl+V / Cmd+V if the
/// target window is missing, invalid, superseded, or focus recovery times out.
pub fn trigger_auto_paste(app: &AppHandle, window: &WebviewWindow) {
    let my_seq = AUTO_PASTE_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let state = app.state::<AppState>();
    state.is_expanded.store(false, Ordering::SeqCst);
    let _ = platform::set_window_focusable(window, false);
    let target_hwnd = restore_prev_foreground(app);
    std::thread::spawn(move || {
        let pasted = run_auto_paste_sequence(
            target_hwnd,
            my_seq,
            &AUTO_PASTE_SEQ,
            Duration::from_millis(120),
            Duration::from_millis(4),
            platform::is_foreground_window,
            platform::simulate_ctrl_v,
        );
        if !pasted {
            eprintln!(
                "[ClipLine] 未能确认目标窗口焦点，已跳过自动粘贴，内容仍保留在剪贴板。"
            );
        }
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;

    #[test]
    fn auto_paste_skips_when_target_missing_or_invalid() {
        let seq = AtomicU64::new(1);
        let pasted = AtomicBool::new(false);
        assert!(!run_auto_paste_sequence(
            None,
            1,
            &seq,
            Duration::from_millis(10),
            Duration::ZERO,
            |_| true,
            || pasted.store(true, Ordering::SeqCst),
        ));
        assert!(!run_auto_paste_sequence(
            Some(0),
            1,
            &seq,
            Duration::from_millis(10),
            Duration::ZERO,
            |_| true,
            || pasted.store(true, Ordering::SeqCst),
        ));
        assert!(!run_auto_paste_sequence(
            Some(-1),
            1,
            &seq,
            Duration::from_millis(10),
            Duration::ZERO,
            |_| true,
            || pasted.store(true, Ordering::SeqCst),
        ));
        assert!(!pasted.load(Ordering::SeqCst));
    }

    #[test]
    fn auto_paste_skips_when_focus_times_out() {
        let seq = AtomicU64::new(1);
        let pasted = AtomicBool::new(false);
        let ok = run_auto_paste_sequence(
            Some(42),
            1,
            &seq,
            Duration::from_millis(10),
            Duration::from_millis(2),
            |_| false,
            || pasted.store(true, Ordering::SeqCst),
        );
        assert!(!ok);
        assert!(!pasted.load(Ordering::SeqCst));
    }

    #[test]
    fn auto_paste_skips_when_superseded_by_newer_seq() {
        let seq = AtomicU64::new(2);
        let pasted = AtomicBool::new(false);
        let ok = run_auto_paste_sequence(
            Some(42),
            1,
            &seq,
            Duration::from_millis(10),
            Duration::ZERO,
            |_| true,
            || pasted.store(true, Ordering::SeqCst),
        );
        assert!(!ok);
        assert!(!pasted.load(Ordering::SeqCst));
    }

    #[test]
    fn auto_paste_pastes_when_focus_returns() {
        let seq = AtomicU64::new(1);
        let pasted = AtomicBool::new(false);
        let mut checks = 0;
        let ok = run_auto_paste_sequence(
            Some(42),
            1,
            &seq,
            Duration::from_millis(50),
            Duration::ZERO,
            |hwnd| {
                checks += 1;
                hwnd == 42 && checks >= 2
            },
            || pasted.store(true, Ordering::SeqCst),
        );
        assert!(ok);
        assert!(pasted.load(Ordering::SeqCst));
    }
}
