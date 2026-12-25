//! Native Win32 custom-drawn tray context menu for ClipLine.
//! Zero WebView2 process: lazily creates a single reusable native HWND on first right-click,
//! caches GDI fonts & offscreen backbuffer, and hides via SW_HIDE on dismiss for instant open.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex, OnceLock};
use tauri::AppHandle;
use windows_sys::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows_sys::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWCP_ROUND, DWMWA_BORDER_COLOR, DWMWA_USE_IMMERSIVE_DARK_MODE,
    DWMWA_WINDOW_CORNER_PREFERENCE,
};
use windows_sys::Win32::Graphics::Gdi::{
    BeginPaint, BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, CreateFontW, CreatePen,
    CreateRoundRectRgn, CreateSolidBrush, DeleteDC, DeleteObject, DrawTextW, Ellipse, EndPaint,
    FillRect, GetDC, GetMonitorInfoW, GetStockObject, InvalidateRect, LineTo, MonitorFromPoint,
    MoveToEx, ReleaseDC, RoundRect, SelectObject, SetBkMode, SetTextColor, SetWindowRgn,
    CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_CHARSET, DEFAULT_PITCH, DT_CENTER, DT_LEFT,
    DT_NOPREFIX, DT_SINGLELINE, DT_VCENTER, FF_DONTCARE, FW_MEDIUM, FW_NORMAL, FW_SEMIBOLD,
    HBITMAP, HDC, HFONT, HGDIOBJ, MONITORINFO, MONITOR_DEFAULTTONEAREST, NULL_BRUSH,
    OUT_DEFAULT_PRECIS, PAINTSTRUCT, PS_SOLID, SRCCOPY, TRANSPARENT,
};
use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
use windows_sys::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, TrackMouseEvent, TME_LEAVE, TRACKMOUSEEVENT, VK_DOWN, VK_ESCAPE, VK_LBUTTON,
    VK_RBUTTON, VK_RETURN, VK_UP,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetCursorPos, GetForegroundWindow,
    GetMessageW, GetWindowLongPtrW, GetWindowRect, IsWindowVisible, KillTimer, LoadCursorW,
    PostMessageW, RegisterClassW, SetCursor, SetTimer, SetWindowLongPtrW, SetWindowPos, ShowWindow,
    TranslateMessage, GWLP_USERDATA, HWND_TOPMOST, IDC_ARROW, IDC_HAND, MA_NOACTIVATE, MSG,
    SWP_NOACTIVATE, SW_HIDE, SW_SHOWNOACTIVATE, WM_APP, WM_CLOSE, WM_ERASEBKGND, WM_KEYDOWN,
    WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEACTIVATE, WM_MOUSEMOVE, WM_NCDESTROY, WM_PAINT,
    WM_SETCURSOR, WM_TIMER, WNDCLASSW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
};

const WM_MOUSELEAVE: u32 = 0x02A3;
const WM_APP_SHOW_MENU: u32 = WM_APP + 0x41;
const DISMISS_TIMER_ID: usize = 1;
const DISMISS_POLL_MS: u32 = 30;

const WINDOW_CLASS_NAME: &str = "ClipLineNativeTrayMenu";

// Logical layout dimensions (scaled by monitor DPI / 96.0)
const MENU_WIDTH_LOG: f32 = 208.0;
const PAD_X_LOG: f32 = 6.0;
const PAD_Y_LOG: f32 = 6.0;
const HEADER_H_LOG: f32 = 29.0;
const HEADER_GAP_LOG: f32 = 5.0;
const ITEM_H_LOG: f32 = 31.0;
const SEP_SLOT_H_LOG: f32 = 9.0;
const CORNER_R_LOG: f32 = 12.0;
const INNER_R_LOG: f32 = 7.0;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum TrayMenuAction {
    Toggle = 0,
    Settings = 1,
    Quit = 2,
}

struct ShowRequest {
    app: AppHandle,
    shortcut: String,
    theme: String,
    cursor: POINT,
    on_action: fn(&AppHandle, TrayMenuAction),
}

struct MenuHandle {
    hwnd: isize,
    pending: Mutex<Option<ShowRequest>>,
}

static MENU_HANDLE: OnceLock<MenuHandle> = OnceLock::new();
static MENU_VISIBLE: AtomicBool = AtomicBool::new(false);

const fn rgb(r: u8, g: u8, b: u8) -> COLORREF {
    (r as u32) | ((g as u32) << 8) | ((b as u32) << 16)
}

#[derive(Clone, Copy)]
struct Palette {
    is_dark: bool,
    paper: COLORREF,
    header_bg: COLORREF,
    ink: COLORREF,
    ink_secondary: COLORREF,
    ink_muted: COLORREF,
    hairline: COLORREF,
    hover_bg: COLORREF,
    accent: COLORREF,
    danger: COLORREF,
    danger_hover_bg: COLORREF,
    kbd_bg: COLORREF,
    kbd_border: COLORREF,
}

impl Palette {
    fn light() -> Self {
        Self {
            is_dark: false,
            paper: rgb(0xfd, 0xfc, 0xfa),
            header_bg: rgb(0xef, 0xee, 0xe9),
            ink: rgb(0x1c, 0x1b, 0x18),
            ink_secondary: rgb(0x5c, 0x59, 0x52),
            ink_muted: rgb(0x8c, 0x88, 0x7f),
            hairline: rgb(0xe4, 0xe2, 0xdc),
            hover_bg: rgb(0xf1, 0xf0, 0xeb),
            accent: rgb(0x2c, 0x4a, 0x63),
            danger: rgb(0xa6, 0x3d, 0x33),
            danger_hover_bg: rgb(0xf4, 0xe9, 0xe7),
            kbd_bg: rgb(0xfd, 0xfc, 0xfa),
            kbd_border: rgb(0xd9, 0xd7, 0xd0),
        }
    }

    fn dark() -> Self {
        Self {
            is_dark: true,
            paper: rgb(0x27, 0x25, 0x22),
            header_bg: rgb(0x31, 0x2e, 0x2a),
            ink: rgb(0xeb, 0xe8, 0xe1),
            ink_secondary: rgb(0xb5, 0xb0, 0xa6),
            ink_muted: rgb(0x9c, 0x96, 0x8c),
            hairline: rgb(0x3d, 0x3a, 0x35),
            hover_bg: rgb(0x36, 0x33, 0x2f),
            accent: rgb(0x7f, 0xb0, 0xda),
            danger: rgb(0xe0, 0x6c, 0x61),
            danger_hover_bg: rgb(0x3c, 0x2c, 0x28),
            kbd_bg: rgb(0x27, 0x25, 0x22),
            kbd_border: rgb(0x45, 0x41, 0x3c),
        }
    }
}

fn is_windows_dark_mode() -> bool {
    let subkey: Vec<u16> =
        "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize\0"
            .encode_utf16()
            .collect();
    let value_name: Vec<u16> = "AppsUseLightTheme\0".encode_utf16().collect();
    let mut data: u32 = 1;
    let mut size: u32 = std::mem::size_of::<u32>() as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            value_name.as_ptr(),
            RRF_RT_REG_DWORD,
            std::ptr::null_mut(),
            &mut data as *mut u32 as *mut _,
            &mut size,
        )
    };
    status == 0 && data == 0
}

fn resolve_palette(theme: &str) -> Palette {
    match theme {
        "dark" => Palette::dark(),
        "light" => Palette::light(),
        _ => {
            if is_windows_dark_mode() {
                Palette::dark()
            } else {
                Palette::light()
            }
        }
    }
}

struct MenuLayout {
    scale: f32,
    width: i32,
    height: i32,
    pad_x: i32,
    header_rect: RECT,
    item_rects: [RECT; 3],
    sep_y: i32,
    inner_r: i32,
    corner_r: i32,
}

impl MenuLayout {
    fn new(scale: f32) -> Self {
        let px = |v: f32| (v * scale).round() as i32;
        let width = px(MENU_WIDTH_LOG);
        let pad_x = px(PAD_X_LOG);
        let pad_y = px(PAD_Y_LOG);
        let header_h = px(HEADER_H_LOG);
        let header_gap = px(HEADER_GAP_LOG);
        let item_h = px(ITEM_H_LOG);
        let sep_slot_h = px(SEP_SLOT_H_LOG);

        let left = pad_x;
        let right = width - pad_x;
        let mut y = pad_y;

        let header_rect = RECT {
            left,
            top: y,
            right,
            bottom: y + header_h,
        };
        y += header_h + header_gap;

        let item0 = RECT {
            left,
            top: y,
            right,
            bottom: y + item_h,
        };
        y += item_h;

        let item1 = RECT {
            left,
            top: y,
            right,
            bottom: y + item_h,
        };
        y += item_h;

        let sep_y = y + sep_slot_h / 2;
        y += sep_slot_h;

        let item2 = RECT {
            left,
            top: y,
            right,
            bottom: y + item_h,
        };
        y += item_h + pad_y;

        Self {
            scale,
            width,
            height: y,
            pad_x,
            header_rect,
            item_rects: [item0, item1, item2],
            sep_y,
            inner_r: px(INNER_R_LOG) * 2,
            corner_r: px(CORNER_R_LOG) * 2,
        }
    }

    fn hit_test(&self, x: i32, y: i32) -> Option<usize> {
        for (i, r) in self.item_rects.iter().enumerate() {
            if x >= r.left && x < r.right && y >= r.top && y < r.bottom {
                return Some(i);
            }
        }
        None
    }
}

struct CachedFonts {
    dpi: u32,
    title: HFONT,
    kbd: HFONT,
    label: HFONT,
    icon: HFONT,
}

impl CachedFonts {
    unsafe fn new(dpi: u32) -> Self {
        let scale = dpi as f32 / 96.0;
        let px = |v: f32| (v * scale).round() as i32;
        Self {
            dpi,
            title: make_font("Microsoft YaHei UI", px(11.5), FW_SEMIBOLD as i32),
            kbd: make_font("Consolas", px(9.5), FW_NORMAL as i32),
            label: make_font("Microsoft YaHei UI", px(12.0), FW_MEDIUM as i32),
            icon: try_make_icon_font(px(13.0)),
        }
    }
}

impl Drop for CachedFonts {
    fn drop(&mut self) {
        unsafe {
            if !self.title.is_null() {
                DeleteObject(self.title as HGDIOBJ);
            }
            if !self.kbd.is_null() {
                DeleteObject(self.kbd as HGDIOBJ);
            }
            if !self.label.is_null() {
                DeleteObject(self.label as HGDIOBJ);
            }
            if !self.icon.is_null() {
                DeleteObject(self.icon as HGDIOBJ);
            }
        }
    }
}

struct BackBuffer {
    hdc: HDC,
    bmp: HBITMAP,
    old_bmp: HGDIOBJ,
    w: i32,
    h: i32,
}

impl BackBuffer {
    unsafe fn ensure(&mut self, hwnd: HWND, w: i32, h: i32) {
        if !self.hdc.is_null() && self.w == w && self.h == h {
            return;
        }
        self.clear();
        let screen_dc = GetDC(hwnd);
        let hdc = CreateCompatibleDC(screen_dc);
        let bmp = CreateCompatibleBitmap(screen_dc, w, h);
        let old_bmp = SelectObject(hdc, bmp as HGDIOBJ);
        ReleaseDC(hwnd, screen_dc);
        self.hdc = hdc;
        self.bmp = bmp;
        self.old_bmp = old_bmp;
        self.w = w;
        self.h = h;
    }

    unsafe fn clear(&mut self) {
        if !self.hdc.is_null() {
            if !self.old_bmp.is_null() {
                SelectObject(self.hdc, self.old_bmp);
                self.old_bmp = std::ptr::null_mut();
            }
            if !self.bmp.is_null() {
                DeleteObject(self.bmp as HGDIOBJ);
                self.bmp = std::ptr::null_mut();
            }
            DeleteDC(self.hdc);
            self.hdc = std::ptr::null_mut();
        }
        self.w = 0;
        self.h = 0;
    }
}

impl Drop for BackBuffer {
    fn drop(&mut self) {
        unsafe {
            self.clear();
        }
    }
}

struct MenuState {
    app: Option<AppHandle>,
    shortcut: String,
    shortcut_wide: Vec<u16>,
    badge_rect: Option<RECT>,
    palette: Palette,
    layout: MenuLayout,
    fonts: CachedFonts,
    backbuffer: BackBuffer,
    brand_wide: Vec<u16>,
    item_labels_wide: [Vec<u16>; 3],
    icon_glyphs_wide: [Option<Vec<u16>>; 3],
    hovered: Option<usize>,
    pressed: Option<usize>,
    tracking_leave: bool,
    dwm_rounded: bool,
    opener_hwnd: isize,
    prev_lbtn_down: bool,
    prev_rbtn_down: bool,
    on_action: Option<fn(&AppHandle, TrayMenuAction)>,
}

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

unsafe fn make_font(face: &str, px_height: i32, weight: i32) -> HFONT {
    let face_w = to_wide(face);
    CreateFontW(
        -px_height,
        0,
        0,
        0,
        weight,
        0,
        0,
        0,
        DEFAULT_CHARSET as u32,
        OUT_DEFAULT_PRECIS as u32,
        CLIP_DEFAULT_PRECIS as u32,
        CLEARTYPE_QUALITY as u32,
        (DEFAULT_PITCH | FF_DONTCARE) as u32,
        face_w.as_ptr(),
    )
}

unsafe fn try_make_icon_font(px_height: i32) -> HFONT {
    let font = make_font("Segoe Fluent Icons", px_height, FW_NORMAL as i32);
    if !font.is_null() {
        return font;
    }
    make_font("Segoe MDL2 Assets", px_height, FW_NORMAL as i32)
}

unsafe fn fill_round_rect(
    hdc: HDC,
    r: &RECT,
    ellipse_d: i32,
    fill_color: COLORREF,
    border_color: Option<COLORREF>,
) {
    let brush = CreateSolidBrush(fill_color);
    let old_brush: HGDIOBJ = SelectObject(hdc, brush as HGDIOBJ);
    let pen = CreatePen(PS_SOLID, 1, border_color.unwrap_or(fill_color));
    let old_pen = SelectObject(hdc, pen as HGDIOBJ);
    RoundRect(hdc, r.left, r.top, r.right, r.bottom, ellipse_d, ellipse_d);
    SelectObject(hdc, old_pen);
    SelectObject(hdc, old_brush);
    DeleteObject(pen as HGDIOBJ);
    DeleteObject(brush as HGDIOBJ);
}

unsafe fn draw_panel_top_icon(hdc: HDC, cx: i32, cy: i32, scale: f32, color: COLORREF) {
    let half = (6.0 * scale).round() as i32;
    let r = (2.5 * scale).round() as i32;
    let bar_h = ((3.5 * scale).round() as i32).max(2);
    let pen_w = ((1.3 * scale).round() as i32).max(1);

    let pen = CreatePen(PS_SOLID, pen_w, color);
    let old_pen = SelectObject(hdc, pen as HGDIOBJ);
    let old_brush = SelectObject(hdc, GetStockObject(NULL_BRUSH));
    RoundRect(
        hdc,
        cx - half,
        cy - half + 1,
        cx + half,
        cy + half - 1,
        r * 2,
        r * 2,
    );
    SelectObject(hdc, old_brush);
    SelectObject(hdc, old_pen);
    DeleteObject(pen as HGDIOBJ);

    let bar_rect = RECT {
        left: cx - half + pen_w,
        top: cy - half + 1 + pen_w,
        right: cx + half - pen_w,
        bottom: cy - half + 1 + bar_h,
    };
    let bar_brush = CreateSolidBrush(color);
    FillRect(hdc, &bar_rect, bar_brush);
    DeleteObject(bar_brush as HGDIOBJ);
}

unsafe fn update_badge_rect(state: &mut MenuState) {
    if state.shortcut.is_empty() {
        state.badge_rect = None;
        return;
    }
    let scale = state.layout.scale;
    let px = |v: f32| (v * scale).round() as i32;
    let hdc = state.backbuffer.hdc;
    if hdc.is_null() {
        state.badge_rect = None;
        return;
    }
    let old_kf = SelectObject(hdc, state.fonts.kbd as HGDIOBJ);
    let mut measure = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    DrawTextW(
        hdc,
        state.shortcut_wide.as_ptr(),
        (state.shortcut_wide.len().saturating_sub(1)) as i32,
        &mut measure,
        0x0400 | DT_SINGLELINE | DT_NOPREFIX,
    );
    SelectObject(hdc, old_kf);

    let badge_w = (measure.right - measure.left + px(10.0)).min(px(96.0));
    let badge_h = px(17.0);
    let badge_right = state.layout.header_rect.right - px(7.0);
    let badge_top = (state.layout.header_rect.top + state.layout.header_rect.bottom - badge_h) / 2;
    state.badge_rect = Some(RECT {
        left: badge_right - badge_w,
        top: badge_top,
        right: badge_right,
        bottom: badge_top + badge_h,
    });
}

unsafe fn render_to_backbuffer(hwnd: HWND, state: &mut MenuState) {
    let w = state.layout.width;
    let h = state.layout.height;
    state.backbuffer.ensure(hwnd, w, h);

    if state.shortcut_wide.is_empty() && !state.shortcut.is_empty() {
        state.shortcut_wide = to_wide(&state.shortcut);
    }
    if state.badge_rect.is_none() && !state.shortcut.is_empty() {
        update_badge_rect(state);
    }

    let hdc = state.backbuffer.hdc;
    let pal = state.palette;
    let lay = &state.layout;
    let scale = lay.scale;
    let px = |v: f32| (v * scale).round() as i32;

    let full_rect = RECT {
        left: 0,
        top: 0,
        right: w,
        bottom: h,
    };
    let bg_brush = CreateSolidBrush(pal.paper);
    FillRect(hdc, &full_rect, bg_brush);
    DeleteObject(bg_brush as HGDIOBJ);

    // Win10 fallback rounded border
    if !state.dwm_rounded {
        let border_pen = CreatePen(PS_SOLID, 1, pal.hairline);
        let old_pen = SelectObject(hdc, border_pen as HGDIOBJ);
        let old_brush = SelectObject(hdc, GetStockObject(NULL_BRUSH));
        RoundRect(hdc, 0, 0, w, h, lay.corner_r, lay.corner_r);
        SelectObject(hdc, old_brush);
        SelectObject(hdc, old_pen);
        DeleteObject(border_pen as HGDIOBJ);
    }

    SetBkMode(hdc, TRANSPARENT as i32);

    // Header pill
    fill_round_rect(hdc, &lay.header_rect, lay.inner_r, pal.header_bg, None);

    // Accent dot inside header
    let dot_d = px(6.0).max(4);
    let dot_x = lay.header_rect.left + px(10.0);
    let dot_y = (lay.header_rect.top + lay.header_rect.bottom - dot_d) / 2;
    let dot_brush = CreateSolidBrush(pal.accent);
    let dot_pen = CreatePen(PS_SOLID, 1, pal.accent);
    let old_db = SelectObject(hdc, dot_brush as HGDIOBJ);
    let old_dp = SelectObject(hdc, dot_pen as HGDIOBJ);
    Ellipse(hdc, dot_x, dot_y, dot_x + dot_d, dot_y + dot_d);
    SelectObject(hdc, old_dp);
    SelectObject(hdc, old_db);
    DeleteObject(dot_pen as HGDIOBJ);
    DeleteObject(dot_brush as HGDIOBJ);

    // "ClipLine" brand title
    let old_font = SelectObject(hdc, state.fonts.title as HGDIOBJ);
    SetTextColor(hdc, pal.ink);
    let mut brand_rect = RECT {
        left: dot_x + dot_d + px(6.0),
        top: lay.header_rect.top,
        right: lay.header_rect.right - px(8.0),
        bottom: lay.header_rect.bottom,
    };
    DrawTextW(
        hdc,
        state.brand_wide.as_ptr(),
        (state.brand_wide.len() - 1) as i32,
        &mut brand_rect,
        DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
    );
    SelectObject(hdc, old_font);

    // Pre-measured shortcut badge
    if let Some(mut badge_rect) = state.badge_rect {
        fill_round_rect(hdc, &badge_rect, px(8.0), pal.kbd_bg, Some(pal.kbd_border));
        let old_kf = SelectObject(hdc, state.fonts.kbd as HGDIOBJ);
        SetTextColor(hdc, pal.ink_secondary);
        DrawTextW(
            hdc,
            state.shortcut_wide.as_ptr(),
            (state.shortcut_wide.len().saturating_sub(1)) as i32,
            &mut badge_rect,
            DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
        );
        SelectObject(hdc, old_kf);
    }

    // Hairline separator before Quit
    let sep_pen = CreatePen(PS_SOLID, 1, pal.hairline);
    let old_sp = SelectObject(hdc, sep_pen as HGDIOBJ);
    MoveToEx(hdc, lay.pad_x + px(8.0), lay.sep_y, std::ptr::null_mut());
    LineTo(hdc, lay.width - lay.pad_x - px(8.0), lay.sep_y);
    SelectObject(hdc, old_sp);
    DeleteObject(sep_pen as HGDIOBJ);

    // Menu items
    let old_label_font = SelectObject(hdc, state.fonts.label as HGDIOBJ);
    for idx in 0..3 {
        let is_danger = idx == 2;
        let r = &lay.item_rects[idx];
        let is_hovered = state.hovered == Some(idx);
        let is_pressed = state.pressed == Some(idx);

        if is_hovered || is_pressed {
            let hover_fill = if is_danger {
                pal.danger_hover_bg
            } else {
                pal.hover_bg
            };
            fill_round_rect(hdc, r, lay.inner_r, hover_fill, None);
        }

        let icon_color = if is_danger {
            if is_hovered {
                pal.danger
            } else {
                pal.ink_muted
            }
        } else if is_hovered {
            pal.accent
        } else {
            pal.ink_muted
        };

        let text_color = if is_danger {
            if is_hovered {
                pal.danger
            } else {
                pal.ink_secondary
            }
        } else {
            pal.ink
        };

        if let Some(ref g_w) = state.icon_glyphs_wide[idx] {
            let old_if = SelectObject(hdc, state.fonts.icon as HGDIOBJ);
            SetTextColor(hdc, icon_color);
            let mut icon_rect = RECT {
                left: r.left + px(8.0),
                top: r.top,
                right: r.left + px(26.0),
                bottom: r.bottom,
            };
            DrawTextW(
                hdc,
                g_w.as_ptr(),
                (g_w.len() - 1) as i32,
                &mut icon_rect,
                DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
            );
            SelectObject(hdc, old_if);
        } else {
            draw_panel_top_icon(
                hdc,
                r.left + px(17.0),
                (r.top + r.bottom) / 2,
                scale,
                icon_color,
            );
        }

        SetTextColor(hdc, text_color);
        let mut text_rect = RECT {
            left: r.left + px(33.0),
            top: r.top,
            right: r.right - px(8.0),
            bottom: r.bottom,
        };
        let label_w = &state.item_labels_wide[idx];
        DrawTextW(
            hdc,
            label_w.as_ptr(),
            (label_w.len() - 1) as i32,
            &mut text_rect,
            DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
        );
    }
    SelectObject(hdc, old_label_font);
}

unsafe fn apply_dwm_attributes(hwnd: HWND, palette: Palette, layout: &MenuLayout) -> bool {
    let corner_pref: u32 = DWMWCP_ROUND as u32;
    let dwm_round_ok = DwmSetWindowAttribute(
        hwnd,
        DWMWA_WINDOW_CORNER_PREFERENCE as u32,
        &corner_pref as *const u32 as *const _,
        std::mem::size_of::<u32>() as u32,
    ) == 0;

    let dark_val: i32 = if palette.is_dark { 1 } else { 0 };
    let _ = DwmSetWindowAttribute(
        hwnd,
        DWMWA_USE_IMMERSIVE_DARK_MODE as u32,
        &dark_val as *const i32 as *const _,
        std::mem::size_of::<i32>() as u32,
    );

    if dwm_round_ok {
        let border_col: COLORREF = palette.hairline;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR as u32,
            &border_col as *const COLORREF as *const _,
            std::mem::size_of::<COLORREF>() as u32,
        );
    } else {
        let rgn = CreateRoundRectRgn(
            0,
            0,
            layout.width + 1,
            layout.height + 1,
            layout.corner_r,
            layout.corner_r,
        );
        if !rgn.is_null() {
            SetWindowRgn(hwnd, rgn, 1);
        }
    }
    dwm_round_ok
}

unsafe fn hide_menu(hwnd: HWND, state: &mut MenuState) {
    KillTimer(hwnd, DISMISS_TIMER_ID);
    state.hovered = None;
    state.pressed = None;
    state.tracking_leave = false;
    state.opener_hwnd = 0;
    MENU_VISIBLE.store(false, Ordering::SeqCst);
    ShowWindow(hwnd, SW_HIDE);
}

unsafe fn handle_show_request(hwnd: HWND, state: &mut MenuState, req: ShowRequest) {
    let hmon = MonitorFromPoint(req.cursor, MONITOR_DEFAULTTONEAREST);
    let mut mi: MONITORINFO = std::mem::zeroed();
    mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
    let has_mi = GetMonitorInfoW(hmon, &mut mi) != 0;

    let mut dpi_x: u32 = 96;
    let mut dpi_y: u32 = 96;
    if GetDpiForMonitor(hmon, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y) != 0 || dpi_x == 0 {
        dpi_x = 96;
    }

    let dpi_changed = state.fonts.dpi != dpi_x;
    if dpi_changed {
        state.fonts = CachedFonts::new(dpi_x);
        state.layout = MenuLayout::new(dpi_x as f32 / 96.0);
        state.badge_rect = None;
    }

    let new_palette = resolve_palette(&req.theme);
    let theme_changed = new_palette.is_dark != state.palette.is_dark;
    state.palette = new_palette;

    if state.shortcut != req.shortcut {
        state.shortcut = req.shortcut;
        state.shortcut_wide = if state.shortcut.is_empty() {
            Vec::new()
        } else {
            to_wide(&state.shortcut)
        };
        state.badge_rect = None;
    }

    state.app = Some(req.app);
    state.on_action = Some(req.on_action);
    state.hovered = None;
    state.pressed = None;
    state.tracking_leave = false;

    if theme_changed || dpi_changed {
        state.dwm_rounded = apply_dwm_attributes(hwnd, state.palette, &state.layout);
    }

    // Position centered horizontally at cursor, directly above it
    let scale = state.layout.scale;
    let margin = (8.0 * scale).round() as i32;
    let mut x = req.cursor.x - state.layout.width / 2;
    let mut y = req.cursor.y - state.layout.height - (10.0 * scale).round() as i32;

    if has_mi {
        let mon = mi.rcMonitor;
        if y < mon.top + margin {
            y = req.cursor.y + (10.0 * scale).round() as i32;
        }
        x = x.clamp(
            mon.left + margin,
            (mon.right - state.layout.width - margin).max(mon.left),
        );
        y = y.clamp(
            mon.top + margin,
            (mon.bottom - state.layout.height - margin).max(mon.top),
        );
    }

    // Remember whichever window owned focus (e.g. Win11 hidden-tray overflow) so we NEVER
    // steal its focus and we close automatically if it disappears.
    let fg = GetForegroundWindow();
    state.opener_hwnd = if !fg.is_null() && fg != hwnd {
        fg as isize
    } else {
        0
    };
    state.prev_lbtn_down = (GetAsyncKeyState(VK_LBUTTON as i32) as u16 & 0x8000) != 0;
    state.prev_rbtn_down = (GetAsyncKeyState(VK_RBUTTON as i32) as u16 & 0x8000) != 0;

    // Pre-render the complete frame BEFORE showing so the very first visible frame is crisp
    render_to_backbuffer(hwnd, state);

    SetWindowPos(
        hwnd,
        HWND_TOPMOST,
        x,
        y,
        state.layout.width,
        state.layout.height,
        SWP_NOACTIVATE,
    );
    MENU_VISIBLE.store(true, Ordering::SeqCst);
    ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    SetTimer(hwnd, DISMISS_TIMER_ID, DISMISS_POLL_MS, None);
}

fn action_from_index(idx: usize) -> Option<TrayMenuAction> {
    match idx {
        0 => Some(TrayMenuAction::Toggle),
        1 => Some(TrayMenuAction::Settings),
        2 => Some(TrayMenuAction::Quit),
        _ => None,
    }
}

unsafe fn trigger_item_action(hwnd: HWND, state: &mut MenuState, idx: usize) {
    let Some(action) = action_from_index(idx) else {
        return;
    };
    let app = state.app.clone();
    let cb = state.on_action;
    hide_menu(hwnd, state);
    if let (Some(app), Some(cb)) = (app, cb) {
        cb(&app, action);
    }
}

unsafe extern "system" fn menu_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    let state_ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut MenuState;

    match msg {
        WM_APP_SHOW_MENU => {
            if !state_ptr.is_null() {
                if let Some(handle) = MENU_HANDLE.get() {
                    let req_opt = handle.pending.lock().ok().and_then(|mut g| g.take());
                    if let Some(req) = req_opt {
                        handle_show_request(hwnd, &mut *state_ptr, req);
                    }
                }
            }
            0
        }
        WM_ERASEBKGND => 1,
        WM_PAINT => {
            if !state_ptr.is_null() {
                let state = &mut *state_ptr;
                let mut ps: PAINTSTRUCT = std::mem::zeroed();
                let hdc_screen = BeginPaint(hwnd, &mut ps);
                render_to_backbuffer(hwnd, state);
                BitBlt(
                    hdc_screen,
                    0,
                    0,
                    state.layout.width,
                    state.layout.height,
                    state.backbuffer.hdc,
                    0,
                    0,
                    SRCCOPY,
                );
                EndPaint(hwnd, &ps);
                return 0;
            }
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }
        WM_MOUSEMOVE => {
            if !state_ptr.is_null() {
                let state = &mut *state_ptr;
                if !state.tracking_leave {
                    let mut tme = TRACKMOUSEEVENT {
                        cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
                        dwFlags: TME_LEAVE,
                        hwndTrack: hwnd,
                        dwHoverTime: 0,
                    };
                    TrackMouseEvent(&mut tme);
                    state.tracking_leave = true;
                }
                let x = (lparam & 0xFFFF) as i16 as i32;
                let y = ((lparam >> 16) & 0xFFFF) as i16 as i32;
                let next = state.layout.hit_test(x, y);
                if next != state.hovered {
                    state.hovered = next;
                    InvalidateRect(hwnd, std::ptr::null(), 0);
                }
            }
            0
        }
        WM_MOUSELEAVE => {
            if !state_ptr.is_null() {
                let state = &mut *state_ptr;
                state.tracking_leave = false;
                if state.hovered.is_some() || state.pressed.is_some() {
                    state.hovered = None;
                    state.pressed = None;
                    InvalidateRect(hwnd, std::ptr::null(), 0);
                }
            }
            0
        }
        WM_SETCURSOR => {
            if !state_ptr.is_null() {
                let state = &*state_ptr;
                let cursor_id = if state.hovered.is_some() {
                    IDC_HAND
                } else {
                    IDC_ARROW
                };
                SetCursor(LoadCursorW(std::ptr::null_mut(), cursor_id));
                return 1;
            }
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }
        WM_LBUTTONDOWN => {
            if !state_ptr.is_null() {
                let state = &mut *state_ptr;
                let x = (lparam & 0xFFFF) as i16 as i32;
                let y = ((lparam >> 16) & 0xFFFF) as i16 as i32;
                state.pressed = state.layout.hit_test(x, y);
                InvalidateRect(hwnd, std::ptr::null(), 0);
            }
            0
        }
        WM_LBUTTONUP => {
            if !state_ptr.is_null() {
                let state = &mut *state_ptr;
                let x = (lparam & 0xFFFF) as i16 as i32;
                let y = ((lparam >> 16) & 0xFFFF) as i16 as i32;
                let hit = state.layout.hit_test(x, y);
                state.pressed = None;
                if let Some(idx) = hit {
                    trigger_item_action(hwnd, state, idx);
                }
            }
            0
        }
        WM_KEYDOWN => {
            if !state_ptr.is_null() {
                let state = &mut *state_ptr;
                let vk = wparam as u16;
                if vk == VK_ESCAPE {
                    hide_menu(hwnd, state);
                    return 0;
                } else if vk == VK_DOWN {
                    state.hovered = Some(match state.hovered {
                        None => 0,
                        Some(i) => (i + 1) % 3,
                    });
                    InvalidateRect(hwnd, std::ptr::null(), 0);
                    return 0;
                } else if vk == VK_UP {
                    state.hovered = Some(match state.hovered {
                        None => 2,
                        Some(0) => 2,
                        Some(i) => i - 1,
                    });
                    InvalidateRect(hwnd, std::ptr::null(), 0);
                    return 0;
                } else if vk == VK_RETURN {
                    if let Some(idx) = state.hovered {
                        trigger_item_action(hwnd, state, idx);
                        return 0;
                    }
                }
            }
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }
        WM_MOUSEACTIVATE => MA_NOACTIVATE as LRESULT,
        WM_TIMER => {
            if wparam == DISMISS_TIMER_ID && !state_ptr.is_null() {
                let state = &mut *state_ptr;
                if IsWindowVisible(hwnd) == 0 {
                    hide_menu(hwnd, state);
                    return 0;
                }

                // Dismiss on Escape
                if (GetAsyncKeyState(VK_ESCAPE as i32) as u16 & 0x8000) != 0 {
                    hide_menu(hwnd, state);
                    return 0;
                }

                // Dismiss when the opener (e.g. hidden-tray overflow) closes or loses foreground
                if state.opener_hwnd != 0 {
                    let opener = state.opener_hwnd as HWND;
                    let fg = GetForegroundWindow();
                    if IsWindowVisible(opener) == 0 || (fg != opener && fg != hwnd) {
                        hide_menu(hwnd, state);
                        return 0;
                    }
                }

                // Dismiss on mouse click outside the menu rect (edge-triggered)
                let lbtn = (GetAsyncKeyState(VK_LBUTTON as i32) as u16 & 0x8000) != 0;
                let rbtn = (GetAsyncKeyState(VK_RBUTTON as i32) as u16 & 0x8000) != 0;
                let clicked = (lbtn && !state.prev_lbtn_down) || (rbtn && !state.prev_rbtn_down);
                state.prev_lbtn_down = lbtn;
                state.prev_rbtn_down = rbtn;

                if clicked {
                    let mut pt = POINT { x: 0, y: 0 };
                    GetCursorPos(&mut pt);
                    let mut wr: RECT = std::mem::zeroed();
                    if GetWindowRect(hwnd, &mut wr) != 0 {
                        let inside = pt.x >= wr.left
                            && pt.x < wr.right
                            && pt.y >= wr.top
                            && pt.y < wr.bottom;
                        if !inside {
                            hide_menu(hwnd, state);
                            return 0;
                        }
                    }
                }
            }
            0
        }
        WM_CLOSE => {
            if !state_ptr.is_null() {
                hide_menu(hwnd, &mut *state_ptr);
            }
            0
        }
        WM_NCDESTROY => {
            if !state_ptr.is_null() {
                SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
                drop(Box::from_raw(state_ptr));
            }
            0
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

fn ensure_menu_handle() -> Option<&'static MenuHandle> {
    if let Some(h) = MENU_HANDLE.get() {
        return Some(h);
    }

    let (tx, rx) = mpsc::channel::<isize>();
    std::thread::Builder::new()
        .name("clipline-tray-menu".to_string())
        .spawn(move || unsafe {
            let class_w = to_wide(WINDOW_CLASS_NAME);
            let mut wc: WNDCLASSW = std::mem::zeroed();
            wc.lpfnWndProc = Some(menu_wnd_proc);
            wc.lpszClassName = class_w.as_ptr();
            wc.hCursor = LoadCursorW(std::ptr::null_mut(), IDC_ARROW);
            RegisterClassW(&wc);

            let layout = MenuLayout::new(1.0);
            let palette = Palette::light();
            let fonts = CachedFonts::new(96);

            let hwnd = CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                class_w.as_ptr(),
                class_w.as_ptr(),
                WS_POPUP,
                0,
                0,
                layout.width,
                layout.height,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null(),
            );
            if hwnd.is_null() {
                let _ = tx.send(0);
                return;
            }

            let dwm_rounded = apply_dwm_attributes(hwnd, palette, &layout);

            let state = Box::new(MenuState {
                app: None,
                shortcut: String::new(),
                shortcut_wide: Vec::new(),
                badge_rect: None,
                palette,
                layout,
                fonts,
                backbuffer: BackBuffer {
                    hdc: std::ptr::null_mut(),
                    bmp: std::ptr::null_mut(),
                    old_bmp: std::ptr::null_mut(),
                    w: 0,
                    h: 0,
                },
                brand_wide: to_wide("ClipLine"),
                item_labels_wide: [
                    to_wide("展开 / 收起挂架"),
                    to_wide("偏好设置"),
                    to_wide("退出 ClipLine"),
                ],
                icon_glyphs_wide: [None, Some(to_wide("\u{E713}")), Some(to_wide("\u{E7E8}"))],
                hovered: None,
                pressed: None,
                tracking_leave: false,
                dwm_rounded,
                opener_hwnd: 0,
                prev_lbtn_down: false,
                prev_rbtn_down: false,
                on_action: None,
            });
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, Box::into_raw(state) as isize);

            let _ = tx.send(hwnd as isize);

            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        })
        .ok()?;

    let hwnd = rx.recv().ok()?;
    if hwnd == 0 {
        return None;
    }

    let _ = MENU_HANDLE.set(MenuHandle {
        hwnd,
        pending: Mutex::new(None),
    });
    MENU_HANDLE.get()
}

pub fn show_native_tray_menu(
    app: AppHandle,
    shortcut_label: String,
    theme: String,
    on_action: fn(&AppHandle, TrayMenuAction),
) {
    let mut cursor = POINT { x: 0, y: 0 };
    unsafe {
        GetCursorPos(&mut cursor);
    }

    let Some(handle) = ensure_menu_handle() else {
        return;
    };

    if MENU_VISIBLE.load(Ordering::SeqCst) {
        unsafe {
            PostMessageW(handle.hwnd as HWND, WM_CLOSE, 0, 0);
        }
        return;
    }

    if let Ok(mut guard) = handle.pending.lock() {
        *guard = Some(ShowRequest {
            app,
            shortcut: shortcut_label,
            theme,
            cursor,
            on_action,
        });
    }

    unsafe {
        PostMessageW(handle.hwnd as HWND, WM_APP_SHOW_MENU, 0, 0);
    }
}
