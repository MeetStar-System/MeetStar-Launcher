//! 管理冷启动时的原生窗口及主 WebView 交接。
//!
//! 原生控件与窗体切换在主线程执行。库初始化及 WebView 创建从工作线程发起，
//! 让原生窗口能处理绘制和关闭消息，也避开 WebView2 同步创建的死锁限制。

use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewWindow, WebviewWindowBuilder, Window};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

const SPLASH_LABEL: &str = "startup";
pub const MAIN_LABEL: &str = "main";
const BRAND_NAME: &str = "MeetStar Launcher";
// 与前端 tokens.css 的 --stagger 同步。启动窗不等 WebView 加载，也不延迟交接。
const TITLE_STEP: Duration = Duration::from_millis(26);

fn visible_title(elapsed: Duration, animate: bool) -> &'static str {
    if !animate {
        return BRAND_NAME;
    }
    let steps = elapsed.as_millis() / TITLE_STEP.as_millis();
    let count = steps.min(BRAND_NAME.chars().count() as u128) as usize + 1;
    match BRAND_NAME.char_indices().nth(count) {
        Some((end, _)) => &BRAND_NAME[..end],
        None => BRAND_NAME,
    }
}

const STARTUP_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone, Copy, PartialEq, Eq)]
enum Phase {
    Loading,
    Waiting,
    Ready,
    Failed,
}

struct Startup {
    phase: Mutex<Phase>,
    is_chinese: bool,
    shown_at: OnceLock<Instant>,
    minimum_duration: Duration,
}

fn splash_duration(mut args: impl Iterator<Item = String>) -> Duration {
    while let Some(arg) = args.next() {
        if arg == "--" {
            break;
        }
        let value = if arg == "--splash-duration-ms" {
            args.next()
        } else if let Some(value) = arg.strip_prefix("--splash-duration-ms=") {
            Some(value.to_owned())
        } else {
            continue;
        };
        if let Some(ms) = value.and_then(|v| v.parse::<u32>().ok()) {
            return Duration::from_millis(ms.into());
        }
        crate::logging::warn("startup", "启动窗展示时间无效，使用默认时间");
        break;
    }
    Duration::ZERO
}

fn report_stage(app: &AppHandle, zh: &'static str, en: &'static str) {
    let handle = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        if is_loading(&handle) {
            set_status(
                &handle,
                if handle.state::<Startup>().is_chinese {
                    zh
                } else {
                    en
                },
            );
        }
    }) {
        crate::logging::warn("startup", &format!("更新启动阶段失败：{error}"));
    }
}

/// 创建原生加载窗口。创建失败时由调用方显示原生错误并结束启动。
pub fn prepare(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let appearance = crate::domain::config::load_appearance();
    let is_chinese = appearance.locale != "en-US";
    let theme = if appearance.theme == "dark" {
        tauri::Theme::Dark
    } else {
        tauri::Theme::Light
    };
    app.manage(Startup {
        phase: Mutex::new(Phase::Loading),
        is_chinese,
        shown_at: OnceLock::new(),
        minimum_duration: splash_duration(std::env::args().skip(1)),
    });
    let splash = tauri::window::WindowBuilder::new(app, SPLASH_LABEL)
        .title(BRAND_NAME)
        .inner_size(416.0, 248.0)
        .theme(Some(theme))
        .center()
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .visible(false);
    #[cfg(target_os = "windows")]
    let splash = splash.decorations(false);
    #[cfg(target_os = "macos")]
    let splash = splash
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);
    let splash = splash.build()?;
    install_progress(
        &splash,
        if is_chinese {
            "正在启动…"
        } else {
            "Starting…"
        },
        if is_chinese { "关闭" } else { "Close" },
        theme == tauri::Theme::Dark,
    )?;
    splash.show()?;
    app.state::<Startup>().shown_at.get_or_init(Instant::now);
    Ok(())
}

/// 事件循环就绪后，在后台初始化宿主并创建隐藏的主 WebView。
pub fn start(app: &AppHandle) {
    if !is_loading(app) {
        return;
    }

    let timeout_app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(STARTUP_TIMEOUT);
        report_failure(&timeout_app, "主 WebView 在等待期限内未确认首屏就绪");
    });

    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        report_stage(
            &app,
            "正在读取游戏库与版本信息…",
            "Loading games and versions…",
        );
        app.manage(crate::domain::library::init_library());
        report_stage(
            &app,
            "正在初始化下载与插件…",
            "Loading downloads and plugins…",
        );
        crate::bus::bridge::attach(&app);
        downloader_bridge::attach(&app);
        crate::commands::mods::attach_download_install(&app);
        crate::plugins::subscription::refresh();
        if !is_loading(&app) {
            return;
        }
        report_stage(&app, "正在加载主界面…", "Loading main interface…");
        let Some(config) = app
            .config()
            .app
            .windows
            .iter()
            .find(|window| window.label == MAIN_LABEL)
        else {
            report_failure(&app, "缺少主窗口配置");
            return;
        };
        if let Err(error) =
            WebviewWindowBuilder::from_config(&app, config).and_then(|builder| builder.build())
        {
            report_failure(&app, &format!("创建主 WebView 失败：{error}"));
            return;
        }
        let appearance = app
            .try_state::<crate::domain::library::SharedLibrary>()
            .and_then(|lib| lib.lock().ok().map(|guard| guard.appearance.clone()))
            .unwrap_or_default();
        if let Err(error) = crate::domain::window_effects::apply_frame(&app, &appearance, true) {
            crate::logging::warn("appearance", &error);
        }
        crate::domain::window_effects::apply(&app, &appearance.background_kind);
    });
}

/// 主窗口已显示时返回 true，外部打开文件可以显式拉回主窗口。
pub fn is_ready<R: Runtime>(app: &AppHandle<R>) -> bool {
    has_phase(app, Phase::Ready)
}

fn is_loading<R: Runtime>(app: &AppHandle<R>) -> bool {
    has_phase(app, Phase::Loading)
}

fn has_phase<R: Runtime>(app: &AppHandle<R>, phase: Phase) -> bool {
    let Some(startup) = app.try_state::<Startup>() else {
        return false;
    };
    let current = *startup.phase.lock().expect("启动状态锁被毒化");
    current == phase
}

/// 主 WebView 提交首屏后请求显示主窗体；重复调用不会再次切换窗口。
#[tauri::command]
pub fn startup_ready(window: WebviewWindow) {
    if window.label() != MAIN_LABEL {
        return;
    }
    let app = window.app_handle().clone();
    let callback_app = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        let startup = callback_app.state::<Startup>();
        {
            let mut phase = startup.phase.lock().expect("启动状态锁被毒化");
            if *phase != Phase::Loading {
                return;
            }
            *phase = Phase::Waiting;
        }
        let remaining = startup.minimum_duration.saturating_sub(
            startup
                .shown_at
                .get()
                .map(Instant::elapsed)
                .unwrap_or_default(),
        );
        if remaining.is_zero() {
            show_main(window);
            return;
        }
        let count = callback_app
            .try_state::<crate::domain::library::SharedLibrary>()
            .and_then(|library| library.try_lock().ok().map(|lib| lib.items.len()));
        let message = match (startup.is_chinese, count) {
            (true, Some(n)) => format!("准备就绪 · 已加载 {n} 款游戏"),
            (false, Some(1)) => "Ready · 1 game loaded".to_owned(),
            (false, Some(n)) => format!("Ready · {n} games loaded"),
            (true, None) => "准备就绪".to_owned(),
            (false, None) => "Ready".to_owned(),
        };
        set_status(&callback_app, &message);
        // 等待期间保持消息循环畅通，关闭按钮仍可退出。
        std::thread::spawn(move || {
            std::thread::sleep(remaining);
            if let Err(error) = callback_app.run_on_main_thread(move || show_main(window)) {
                crate::logging::error("startup", &format!("提交延迟交接失败：{error}"));
            }
        });
    }) {
        crate::logging::error("startup", &format!("提交窗口交接失败：{error}"));
    }
}

fn show_main(window: WebviewWindow) {
    let callback_app = window.app_handle();
    if !has_phase(callback_app, Phase::Waiting) {
        return;
    }
    if let Err(error) = window.show() {
        fail(callback_app, &format!("显示主窗口失败：{error}"));
        return;
    }
    let startup = callback_app.state::<Startup>();
    *startup.phase.lock().expect("启动状态锁被毒化") = Phase::Ready;

    if let Some(splash) = callback_app.get_window(SPLASH_LABEL) {
        let _ = splash.hide();
        if let Err(error) = splash.destroy() {
            crate::logging::warn("startup", &format!("关闭加载窗口失败：{error}"));
        }
    }
    let _ = window.set_focus();
    if let Err(error) = window.emit("startup-mainShown", ()) {
        crate::logging::warn("startup", &format!("发送主窗口交接事件失败：{error}"));
    }
}

/// 用户关闭加载窗口时退出整个应用，避免后台留下隐藏的主窗口。
pub fn on_window_event(window: &Window, event: &tauri::WindowEvent) {
    if window.label() == SPLASH_LABEL {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            if !is_ready(window.app_handle()) {
                window.app_handle().exit(0);
            }
        }
    }
}

fn report_failure(app: &AppHandle, reason: &str) {
    let callback_app = app.clone();
    let reason = reason.to_owned();
    let _ = app.run_on_main_thread(move || {
        if is_loading(&callback_app) {
            fail(&callback_app, &reason);
        }
    });
}

/// 记录启动错误并用系统对话框告知用户。关闭对话框后以失败状态退出。
pub fn fail(app: &AppHandle, reason: &str) {
    let startup = app.state::<Startup>();
    {
        let mut phase = startup.phase.lock().expect("启动状态锁被毒化");
        if !matches!(*phase, Phase::Loading | Phase::Waiting) {
            return;
        }
        *phase = Phase::Failed;
    }
    crate::logging::error("startup", reason);
    let message = if startup.is_chinese {
        "启动失败。请关闭程序后重试，详情见运行日志。"
    } else {
        "Startup failed. Close the app and try again. See the log for details."
    };
    let mut dialog = app
        .dialog()
        .message(message)
        .title(BRAND_NAME)
        .kind(MessageDialogKind::Error);
    if let Some(splash) = app.get_window(SPLASH_LABEL) {
        dialog = dialog.parent(&splash);
    }
    let app = app.clone();
    dialog.show(move |_| app.exit(1));
}

#[cfg(target_os = "windows")]
use windows_splash::{install_progress, set_status};

#[cfg(target_os = "windows")]
mod windows_splash {
    use std::{io, mem, ptr, time::Instant};

    use tauri::{Manager, Window};
    use windows_sys::{
        core::w,
        Win32::{
            Foundation::{HWND, LPARAM, LRESULT, RECT, SIZE, WPARAM},
            Graphics::{
                Dwm::{
                    DwmExtendFrameIntoClientArea, DwmSetWindowAttribute, DWMSBT_TRANSIENTWINDOW,
                    DWMWA_SYSTEMBACKDROP_TYPE, DWMWA_USE_IMMERSIVE_DARK_MODE,
                    DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
                },
                Gdi::{
                    BeginPaint, CreateFontW, DeleteObject, DrawFocusRect, DrawTextW, EndPaint,
                    FillRect, GdiFlush, GetStockObject, GetTextExtentExPointW, InvalidateRect,
                    RoundRect, SelectObject, SetBkMode, SetDCBrushColor, SetStretchBltMode,
                    SetTextColor, StretchDIBits, ANTIALIASED_QUALITY, BITMAPINFO, BITMAPINFOHEADER,
                    DC_BRUSH, DEFAULT_CHARSET, DIB_RGB_COLORS, DT_CENTER, DT_END_ELLIPSIS,
                    DT_NOPREFIX, DT_SINGLELINE, DT_VCENTER, HALFTONE, HDC, NULL_PEN, PAINTSTRUCT,
                    SRCCOPY, TRANSPARENT,
                },
            },
            UI::{
                Controls::{
                    BeginBufferedPaint, EndBufferedPaint, GetBufferedPaintBits, BPBF_TOPDOWNDIB,
                    DRAWITEMSTRUCT, MARGINS, ODS_FOCUS, ODS_SELECTED,
                },
                HiDpi::GetDpiForWindow,
                Shell::{
                    DefSubclassProc, GetWindowSubclass, RemoveWindowSubclass, SetWindowSubclass,
                },
                WindowsAndMessaging::{
                    CreateWindowExW, GetClientRect, GetDlgItem, KillTimer, MoveWindow,
                    PostMessageW, SetTimer, SystemParametersInfoW, BS_OWNERDRAW,
                    SPI_GETCLIENTAREAANIMATION, WM_CLOSE, WM_COMMAND, WM_DRAWITEM, WM_NCDESTROY,
                    WM_PAINT, WM_SIZE, WM_TIMER, WS_CHILD, WS_TABSTOP, WS_VISIBLE,
                },
            },
        },
    };

    const SUBCLASS_ID: usize = 1;
    const PROGRESS_TIMER: usize = 0x4d53;
    const CLOSE_BUTTON_ID: i32 = 101;

    struct SplashPaint {
        message: Vec<u16>,
        mark: BrandMark,
        is_complete: bool,
        started: Instant,
        title_settled: bool,
        animate: bool,
        colors: Palette,
    }

    struct Palette {
        background: u32,
        has_backdrop: bool,
        title: u32,
        status: u32,
        pressed: u32,
        track: u32,
        accent: u32,
    }

    impl Palette {
        fn new(dark: bool, has_backdrop: bool) -> Self {
            if dark {
                Self {
                    background: rgb(22, 25, 34),
                    has_backdrop,
                    title: rgb(246, 246, 251),
                    status: rgb(179, 183, 200),
                    pressed: rgb(41, 41, 63),
                    track: rgb(52, 55, 73),
                    accent: rgb(165, 163, 232),
                }
            } else {
                Self {
                    background: rgb(247, 248, 252),
                    has_backdrop,
                    title: rgb(26, 30, 44),
                    status: rgb(79, 86, 108),
                    pressed: rgb(236, 234, 252),
                    track: rgb(224, 226, 237),
                    accent: rgb(97, 90, 192),
                }
            }
        }
    }

    const fn rgb(red: u32, green: u32, blue: u32) -> u32 {
        red | (green << 8) | (blue << 16)
    }

    unsafe fn apply_backdrop(hwnd: HWND, dark: bool) -> bool {
        let dark = i32::from(dark);
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_USE_IMMERSIVE_DARK_MODE as u32,
            (&dark as *const i32).cast(),
            mem::size_of_val(&dark) as u32,
        );
        let backdrop = DWMSBT_TRANSIENTWINDOW;
        if DwmSetWindowAttribute(
            hwnd,
            DWMWA_SYSTEMBACKDROP_TYPE as u32,
            (&backdrop as *const i32).cast(),
            mem::size_of_val(&backdrop) as u32,
        ) < 0
        {
            return false;
        }
        let margins = MARGINS {
            cxLeftWidth: -1,
            cxRightWidth: -1,
            cyTopHeight: -1,
            cyBottomHeight: -1,
        };
        DwmExtendFrameIntoClientArea(hwnd, &margins) >= 0
    }

    /// 安装启动窗的绘制与动画；窗口销毁时由子类回收状态。
    pub(super) fn install_progress(
        window: &Window,
        message: &str,
        close_label: &str,
        dark: bool,
    ) -> Result<(), Box<dyn std::error::Error>> {
        let hwnd = window.hwnd()?.0;
        let mut animate = 1i32;
        // Tao 在当前线程创建 HWND。子类和计时器也必须由当前线程安装。
        unsafe {
            let corner = DWMWCP_ROUND;
            DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE as u32,
                (&corner as *const i32).cast(),
                mem::size_of_val(&corner) as u32,
            );
            SystemParametersInfoW(
                SPI_GETCLIENTAREAANIMATION,
                0,
                (&mut animate as *mut i32).cast(),
                0,
            );
            let colors = Palette::new(dark, apply_backdrop(hwnd, dark));
            let state = Box::new(SplashPaint {
                mark: BrandMark::new(&tauri::include_image!("icons/icon.png"), &colors),
                is_complete: false,
                message: message.encode_utf16().chain([0]).collect(),
                started: Instant::now(),
                title_settled: false,
                animate: animate != 0,
                colors,
            });
            let state = Box::into_raw(state);
            if SetWindowSubclass(hwnd, Some(splash_proc), SUBCLASS_ID, state as usize) == 0 {
                drop(Box::from_raw(state));
                return Err(io::Error::last_os_error().into());
            }
            let label: Vec<u16> = close_label.encode_utf16().chain([0]).collect();
            let button = CreateWindowExW(
                0,
                w!("BUTTON"),
                label.as_ptr(),
                WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_OWNERDRAW as u32,
                0,
                0,
                0,
                0,
                hwnd,
                CLOSE_BUTTON_ID as usize as _,
                ptr::null_mut(),
                ptr::null(),
            );
            if button.is_null() {
                return Err(io::Error::last_os_error().into());
            }
            position_close_button(hwnd, button);
            if (*state).animate {
                (*state).animate = SetTimer(hwnd, PROGRESS_TIMER, 24, None) != 0;
            }
            (*state).title_settled = !(*state).animate;
        }
        Ok(())
    }

    // 只在主线程读取子类状态，窗口销毁后不保留状态指针。
    pub(super) fn set_status(app: &tauri::AppHandle, message: &str) {
        let Some(window) = app.get_window(super::SPLASH_LABEL) else {
            return;
        };
        let Ok(hwnd) = window.hwnd() else { return };
        let mut reference = 0;
        unsafe {
            if GetWindowSubclass(hwnd.0, Some(splash_proc), SUBCLASS_ID, &mut reference) == 0
                || reference == 0
            {
                return;
            }
            (*(reference as *mut SplashPaint)).message =
                message.encode_utf16().chain([0]).collect();
            let state = reference as *mut SplashPaint;
            (*state).is_complete = super::has_phase(app, super::Phase::Waiting);
            let mut rect = track_rect(hwnd.0);
            rect.left = control_pixels(hwnd.0, 16);
            rect.right = control_pixels(hwnd.0, 400);
            rect.top = control_pixels(hwnd.0, 153);
            InvalidateRect(hwnd.0, &rect, 0);
        }
    }

    unsafe extern "system" fn splash_proc(
        hwnd: HWND,
        message: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _: usize,
        reference: usize,
    ) -> LRESULT {
        let state = reference as *mut SplashPaint;
        match message {
            WM_PAINT => {
                paint(hwnd, &*state);
                0
            }
            WM_TIMER if wparam == PROGRESS_TIMER => {
                let mut rect = track_rect(hwnd);
                if !(*state).title_settled {
                    rect.left = control_pixels(hwnd, 16);
                    rect.right = control_pixels(hwnd, 400);
                    rect.top = control_pixels(hwnd, 108);
                    (*state).title_settled = (*state).started.elapsed()
                        >= super::TITLE_STEP * (super::BRAND_NAME.chars().count() as u32 - 1)
                            + LETTER_FADE;
                }
                if (*state).title_settled && (*state).is_complete {
                    KillTimer(hwnd, PROGRESS_TIMER);
                }
                InvalidateRect(hwnd, &rect, 0);
                0
            }
            WM_DRAWITEM if wparam == CLOSE_BUTTON_ID as usize && lparam != 0 => {
                paint_close_button(hwnd, &*(lparam as *const DRAWITEMSTRUCT), &(*state).colors);
                1
            }
            WM_COMMAND if wparam == CLOSE_BUTTON_ID as usize && lparam != 0 => {
                PostMessageW(hwnd, WM_CLOSE, 0, 0);
                0
            }
            WM_SIZE => {
                let button = GetDlgItem(hwnd, CLOSE_BUTTON_ID);
                if !button.is_null() {
                    position_close_button(hwnd, button);
                }
                DefSubclassProc(hwnd, message, wparam, lparam)
            }
            WM_NCDESTROY => {
                KillTimer(hwnd, PROGRESS_TIMER);
                RemoveWindowSubclass(hwnd, Some(splash_proc), SUBCLASS_ID);
                drop(Box::from_raw(state));
                DefSubclassProc(hwnd, message, wparam, lparam)
            }
            _ => DefSubclassProc(hwnd, message, wparam, lparam),
        }
    }

    fn control_pixels(hwnd: HWND, value: i32) -> i32 {
        let dpi = unsafe { GetDpiForWindow(hwnd) }.max(96) as i32;
        (value * dpi + 48) / 96
    }

    unsafe fn position_close_button(hwnd: HWND, button: HWND) {
        let mut bounds = mem::zeroed::<RECT>();
        GetClientRect(hwnd, &mut bounds);
        let padding = control_pixels(hwnd, 10);
        let size = control_pixels(hwnd, 28);
        MoveWindow(
            button,
            bounds.right - padding - size,
            padding,
            size,
            size,
            1,
        );
    }

    unsafe fn paint_surface(target: HDC, bounds: &RECT, colors: &Palette, draw: impl FnOnce(HDC)) {
        let mut surface = ptr::null_mut();
        let buffer = if colors.has_backdrop {
            BeginBufferedPaint(target, bounds, BPBF_TOPDOWNDIB, ptr::null(), &mut surface)
        } else {
            0
        };
        if buffer == 0 {
            draw(target);
            return;
        }
        draw(surface);
        GdiFlush();
        let mut pixels = ptr::null_mut();
        let mut stride = 0;
        if GetBufferedPaintBits(buffer, &mut pixels, &mut stride) >= 0 && !pixels.is_null() {
            // GDI 绘制不保留 Alpha。只给底色加半透明着色，控件和文字保持实色。
            let red = colors.background as u8;
            let green = (colors.background >> 8) as u8;
            let blue = (colors.background >> 16) as u8;
            let alpha = if red < 128 { 232u16 } else { 222u16 };
            for y in 0..(bounds.bottom - bounds.top) {
                let row = pixels.add((y * stride) as usize);
                for x in 0..(bounds.right - bounds.left) {
                    let pixel = &mut *row.add(x as usize);
                    if (pixel.rgbRed, pixel.rgbGreen, pixel.rgbBlue) == (red, green, blue) {
                        pixel.rgbRed = (u16::from(red) * alpha / 255) as u8;
                        pixel.rgbGreen = (u16::from(green) * alpha / 255) as u8;
                        pixel.rgbBlue = (u16::from(blue) * alpha / 255) as u8;
                        pixel.rgbReserved = alpha as u8;
                    } else {
                        pixel.rgbReserved = 255;
                    }
                }
            }
        }
        EndBufferedPaint(buffer, 1);
    }

    unsafe fn paint_close_button(hwnd: HWND, item: &DRAWITEMSTRUCT, colors: &Palette) {
        paint_surface(item.hDC, &item.rcItem, colors, |dc| {
            draw_close_button(hwnd, dc, item, colors);
        });
    }

    unsafe fn draw_close_button(hwnd: HWND, dc: HDC, item: &DRAWITEMSTRUCT, colors: &Palette) {
        let mut rect = item.rcItem;
        SetDCBrushColor(dc, colors.background);
        FillRect(dc, &rect, GetStockObject(DC_BRUSH));
        if item.itemState & ODS_SELECTED != 0 {
            SetDCBrushColor(dc, colors.pressed);
            FillRect(dc, &rect, GetStockObject(DC_BRUSH));
        }
        SetBkMode(dc, TRANSPARENT as i32);
        paint_text(
            dc,
            w!("×"),
            &mut rect,
            control_pixels(hwnd, 19),
            400,
            colors.status,
            DT_CENTER,
        );
        if item.itemState & ODS_FOCUS != 0 {
            let inset = control_pixels(hwnd, 2);
            rect.left += inset;
            rect.top += inset;
            rect.right -= inset;
            rect.bottom -= inset;
            DrawFocusRect(dc, &rect);
        }
    }

    fn track_rect(hwnd: HWND) -> RECT {
        let mut bounds = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        unsafe { GetClientRect(hwnd, &mut bounds) };
        RECT {
            left: control_pixels(hwnd, 88),
            right: bounds.right - control_pixels(hwnd, 88),
            top: bounds.bottom - control_pixels(hwnd, 43),
            bottom: bounds.bottom - control_pixels(hwnd, 39),
        }
    }

    unsafe fn paint(hwnd: HWND, state: &SplashPaint) {
        let mut paint = mem::zeroed::<PAINTSTRUCT>();
        let dc = BeginPaint(hwnd, &mut paint);
        if dc.is_null() {
            EndPaint(hwnd, &paint);
            return;
        }
        paint_surface(dc, &paint.rcPaint, &state.colors, |dc| {
            draw_splash(hwnd, dc, &paint.rcPaint, state);
        });
        EndPaint(hwnd, &paint);
    }

    unsafe fn draw_splash(hwnd: HWND, dc: HDC, bounds: &RECT, state: &SplashPaint) {
        let colors = &state.colors;
        let brush = GetStockObject(DC_BRUSH);
        SetDCBrushColor(dc, colors.background);
        FillRect(dc, bounds, brush);
        SelectObject(dc, brush);
        SelectObject(dc, GetStockObject(NULL_PEN));

        let px = |value| control_pixels(hwnd, value);
        let track = track_rect(hwnd);
        let center = (track.right + track.left) / 2;
        SetBkMode(dc, TRANSPARENT as i32);
        if bounds.top < px(108) {
            state.mark.draw(dc, center - px(44), px(19), px(88));
        }
        if bounds.top < px(153) {
            draw_title(dc, center, px(112), px(26), state);
        }
        if bounds.top < track.top {
            let mut status = RECT {
                left: px(16),
                right: 2 * center - px(16),
                top: px(153),
                bottom: px(177),
            };
            paint_text(
                dc,
                state.message.as_ptr(),
                &mut status,
                px(14),
                400,
                colors.status,
                DT_CENTER,
            );
        }

        if track.right > track.left && track.bottom > track.top {
            let radius = track.bottom - track.top;
            SetDCBrushColor(dc, colors.track);
            RoundRect(
                dc,
                track.left,
                track.top,
                track.right,
                track.bottom,
                radius,
                radius,
            );
            let width = track.right - track.left;
            let (offset, bar) = if state.is_complete {
                (0, width)
            } else if state.animate {
                // 中间展开、两端收拢，往返时保持端点在轨道内。
                let phase = state.started.elapsed().as_secs_f64() * std::f64::consts::TAU / 2.1;
                let bar = (width as f64 * (0.18 + 0.22 * phase.sin().powi(2))).round() as i32;
                let offset = ((width - bar) as f64 * (1.0 - phase.cos()) * 0.5).round() as i32;
                (offset, bar)
            } else {
                (width / 3, width / 3)
            };
            SetDCBrushColor(dc, colors.accent);
            RoundRect(
                dc,
                track.left + offset,
                track.top,
                track.left + offset + bar,
                track.bottom,
                radius,
                radius,
            );
        }
    }

    // 应用图标是单色透明星标。预先按主题合成 BGRA，避免深色下黑色图标消失。
    struct BrandMark {
        pixels: Vec<u32>,
        width: i32,
        height: i32,
    }

    fn blend(from: u32, to: u32, t: f64) -> u32 {
        let channel = |shift: u32| {
            let a = ((from >> shift) & 255) as f64;
            let b = ((to >> shift) & 255) as f64;
            (a + (b - a) * t).round() as u32
        };
        rgb(channel(0), channel(8), channel(16))
    }

    impl BrandMark {
        fn new(image: &tauri::image::Image<'_>, colors: &Palette) -> Self {
            let pixels = image
                .rgba()
                .chunks_exact(4)
                .map(|pixel| {
                    let color = blend(colors.background, colors.accent, pixel[3] as f64 / 255.0);
                    color.swap_bytes() >> 8
                })
                .collect();
            Self {
                pixels,
                width: image.width() as i32,
                height: image.height() as i32,
            }
        }

        unsafe fn draw(&self, dc: HDC, x: i32, y: i32, size: i32) {
            let mut info = mem::zeroed::<BITMAPINFO>();
            info.bmiHeader.biSize = mem::size_of::<BITMAPINFOHEADER>() as u32;
            info.bmiHeader.biWidth = self.width;
            info.bmiHeader.biHeight = -self.height;
            info.bmiHeader.biPlanes = 1;
            info.bmiHeader.biBitCount = 32;
            let previous = SetStretchBltMode(dc, HALFTONE);
            StretchDIBits(
                dc,
                x,
                y,
                size,
                size,
                0,
                0,
                self.width,
                self.height,
                self.pixels.as_ptr().cast(),
                &info,
                DIB_RGB_COLORS,
                SRCCOPY,
            );
            SetStretchBltMode(dc, previous);
        }
    }

    const LETTER_FADE: std::time::Duration = std::time::Duration::from_millis(144);

    unsafe fn draw_title(dc: HDC, center: i32, top: i32, size: i32, state: &SplashPaint) {
        let font = create_font(size, 600);
        let previous = SelectObject(dc, font);
        let text: Vec<_> = super::BRAND_NAME.encode_utf16().collect();
        let mut offsets = vec![0; text.len()];
        let mut extent = mem::zeroed::<SIZE>();
        // 按完整标题预留字宽，拼写时固定首字位置，避免逐帧重新居中。
        if state.title_settled
            || GetTextExtentExPointW(
                dc,
                text.as_ptr(),
                offsets.len() as i32,
                i32::MAX,
                ptr::null_mut(),
                offsets.as_mut_ptr(),
                &mut extent,
            ) == 0
        {
            let mut rect = RECT {
                left: 0,
                top,
                right: 2 * center,
                bottom: top + size * 2,
            };
            SetTextColor(dc, state.colors.title);
            DrawTextW(
                dc,
                text.as_ptr(),
                text.len() as i32,
                &mut rect,
                DT_SINGLELINE | DT_CENTER | DT_NOPREFIX,
            );
        } else {
            let left = center - extent.cx / 2;
            let elapsed = state.started.elapsed();
            let mut index = 0;
            for (step, ch) in super::visible_title(elapsed, state.animate)
                .chars()
                .enumerate()
            {
                let age = elapsed.saturating_sub(super::TITLE_STEP * step as u32);
                let t = (age.as_secs_f64() / LETTER_FADE.as_secs_f64()).min(1.0);
                let remaining = (1.0 - t).powi(3);
                let x = if index == 0 {
                    left
                } else {
                    left + offsets[index - 1]
                };
                let mut rect = RECT {
                    left: x,
                    top: top + (remaining * size as f64 * 0.22).round() as i32,
                    right: x + size * 2,
                    bottom: top + size * 2,
                };
                SetTextColor(
                    dc,
                    blend(state.colors.title, state.colors.background, remaining),
                );
                DrawTextW(
                    dc,
                    text.as_ptr().add(index),
                    ch.len_utf16() as i32,
                    &mut rect,
                    DT_SINGLELINE | DT_NOPREFIX,
                );
                index += ch.len_utf16();
            }
        }
        if !font.is_null() {
            SelectObject(dc, previous);
            DeleteObject(font);
        }
    }

    unsafe fn create_font(size: i32, weight: i32) -> windows_sys::Win32::Graphics::Gdi::HFONT {
        CreateFontW(
            -size,
            0,
            0,
            0,
            weight,
            0,
            0,
            0,
            DEFAULT_CHARSET as u32,
            0,
            0,
            ANTIALIASED_QUALITY as u32,
            0,
            w!("Segoe UI"),
        )
    }

    unsafe fn paint_text(
        dc: HDC,
        text: *const u16,
        bounds: &mut RECT,
        size: i32,
        weight: i32,
        color: u32,
        align: u32,
    ) {
        let font = create_font(size, weight);
        let previous = SelectObject(dc, font);
        SetTextColor(dc, color);
        DrawTextW(
            dc,
            text,
            -1,
            bounds,
            align | DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX | DT_END_ELLIPSIS,
        );
        if !font.is_null() {
            SelectObject(dc, previous);
            DeleteObject(font);
        }
    }
}

#[cfg(target_os = "macos")]
const STATUS_TAG: isize = 0x4d54;

#[cfg(target_os = "macos")]
fn set_status(app: &AppHandle, message: &str) {
    set_splash_label(app, STATUS_TAG, message);
}

#[cfg(target_os = "macos")]
fn set_splash_label(app: &AppHandle, tag: isize, message: &str) {
    use objc2_app_kit::{NSTextField, NSWindow};
    use objc2_foundation::NSString;
    let Some(window) = app.get_window(SPLASH_LABEL) else {
        return;
    };
    let Ok(ptr) = window.ns_window() else { return };
    // 仅在主线程访问仍由 Tauri 持有的窗口。
    let native = unsafe { &*ptr.cast::<NSWindow>() };
    let Some(content) = native.contentView() else {
        return;
    };
    if tag == STATUS_TAG && has_phase(app, Phase::Waiting) {
        let children = content.subviews();
        for index in 0..children.count() {
            let child = children.objectAtIndex(index);
            if let Some(progress) = child.downcast_ref::<objc2_app_kit::NSProgressIndicator>() {
                unsafe { progress.stopAnimation(None) };
                progress.setIndeterminate(false);
                progress.setDoubleValue(progress.maxValue());
            }
        }
    }
    let Some(view) = content.viewWithTag(tag) else {
        return;
    };
    if let Some(field) = view.downcast_ref::<NSTextField>() {
        field.setStringValue(&NSString::from_str(message));
    }
}

#[cfg(target_os = "macos")]
fn install_progress(
    window: &Window,
    message: &str,
    _: &str,
    dark: bool,
) -> Result<(), Box<dyn std::error::Error>> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{
        NSAutoresizingMaskOptions, NSColor, NSFont, NSImage, NSImageView, NSProgressIndicator,
        NSTextAlignment, NSTextField, NSVisualEffectBlendingMode, NSVisualEffectMaterial,
        NSVisualEffectState, NSVisualEffectView, NSWindow, NSWindowButton, NSWindowTitleVisibility,
        NSWorkspace,
    };
    use objc2_foundation::{NSData, NSPoint, NSRect, NSSize, NSString};

    let main_thread = MainThreadMarker::new().ok_or("AppKit 控件需要在主线程创建")?;
    // Tauri 在整个调用期间持有 NSWindow，AppKit 内容视图保留添加的子控件。
    let native = unsafe { &*window.ns_window()?.cast::<NSWindow>() };
    let content = native.contentView().ok_or("加载窗口缺少 AppKit 内容视图")?;
    let width = content.bounds().size.width;
    native.setTitleVisibility(NSWindowTitleVisibility::Hidden);
    for kind in [
        NSWindowButton::MiniaturizeButton,
        NSWindowButton::ZoomButton,
    ] {
        if let Some(button) = native.standardWindowButton(kind) {
            button.setHidden(true);
        }
    }
    native.setOpaque(false);
    native.setBackgroundColor(Some(&NSColor::clearColor()));
    let backdrop = NSVisualEffectView::initWithFrame(main_thread.alloc(), content.bounds());
    backdrop.setAutoresizingMask(
        NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable,
    );
    backdrop.setMaterial(NSVisualEffectMaterial::Popover);
    backdrop.setBlendingMode(NSVisualEffectBlendingMode::BehindWindow);
    backdrop.setState(NSVisualEffectState::Active);
    content.addSubview(&backdrop);

    let icon_data = NSData::with_bytes(include_bytes!("../icons/icon.png"));
    if let Some(icon) = NSImage::initWithData(main_thread.alloc(), &icon_data) {
        icon.setTemplate(true);
        let image = NSImageView::imageViewWithImage(&icon, main_thread);
        let tint = if dark {
            (0.65, 0.64, 0.91)
        } else {
            (0.38, 0.35, 0.75)
        };
        image.setContentTintColor(Some(&NSColor::colorWithSRGBRed_green_blue_alpha(
            tint.0, tint.1, tint.2, 1.0,
        )));
        image.setFrame(NSRect::new(
            NSPoint::new((width - 88.0) / 2.0, 141.0),
            NSSize::new(88.0, 88.0),
        ));
        content.addSubview(&image);
    }

    const TITLE_TAG: isize = 0x4d53;
    let animate = !NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceMotion();
    let title = NSTextField::labelWithString(&NSString::from_str(BRAND_NAME), main_thread);
    title.setTag(TITLE_TAG);
    title.setFont(Some(&NSFont::systemFontOfSize_weight(26.0, 0.3)));
    title.sizeToFit();
    title.setFrameOrigin(NSPoint::new(
        (width - title.frame().size.width) / 2.0,
        102.0,
    ));
    title.setStringValue(&NSString::from_str(visible_title(Duration::ZERO, animate)));
    content.addSubview(&title);

    let label = NSTextField::labelWithString(&NSString::from_str(message), main_thread);
    label.setTag(STATUS_TAG);
    label.setAlignment(NSTextAlignment::Center);
    label.setFont(Some(&NSFont::systemFontOfSize(14.0)));
    label.setTextColor(Some(&NSColor::secondaryLabelColor()));
    label.setFrame(NSRect::new(
        NSPoint::new(16.0, 71.0),
        NSSize::new(width - 32.0, 24.0),
    ));
    content.addSubview(&label);

    let progress = NSProgressIndicator::initWithFrame(
        main_thread.alloc(),
        NSRect::new(NSPoint::new(88.0, 35.0), NSSize::new(width - 176.0, 12.0)),
    );
    progress.setIndeterminate(animate);
    if !animate {
        progress.setDoubleValue(50.0);
    }
    content.addSubview(&progress);
    if animate {
        unsafe { progress.startAnimation(None) };
        // 只向主线程投递时间点，不跨线程持有 AppKit 控件。交接后窗口可能已经销毁。
        let app = window.app_handle().clone();
        let started = std::time::Instant::now();
        tauri::async_runtime::spawn_blocking(move || loop {
            std::thread::sleep(TITLE_STEP);
            if is_ready(&app) || has_phase(&app, Phase::Failed) {
                break;
            }
            let is_last_frame = visible_title(started.elapsed(), true) == BRAND_NAME;
            let handle = app.clone();
            if let Err(error) = app.run_on_main_thread(move || {
                set_splash_label(&handle, TITLE_TAG, visible_title(started.elapsed(), true));
            }) {
                crate::logging::warn("startup", &format!("更新启动标题失败：{error}"));
                break;
            }
            if is_last_frame {
                break;
            }
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn duration_accepts_both_forms_and_ignores_unrelated_args() {
        let parse = |args: &str| splash_duration(args.split_whitespace().map(str::to_owned));
        assert_eq!(
            parse("test.mslplugin --splash-duration-ms 3000"),
            Duration::from_secs(3)
        );
        assert_eq!(parse("--splash-duration-ms=45000"), Duration::from_secs(45));
        for args in [
            "",
            "--splash-duration-ms",
            "--splash-duration-ms -1",
            "--splash-duration-ms=abc",
            "-- --splash-duration-ms 1",
        ] {
            assert_eq!(parse(args), Duration::ZERO);
        }
    }

    #[test]
    fn title_reveals_once_and_skips_missed_frames() {
        assert_eq!(visible_title(Duration::ZERO, true), "M");
        assert_eq!(visible_title(TITLE_STEP * 7, true), "MeetStar");
        assert_eq!(visible_title(TITLE_STEP * 9, true), "MeetStar L");
        assert_eq!(visible_title(TITLE_STEP * 16, true), BRAND_NAME);
        assert_eq!(visible_title(STARTUP_TIMEOUT, true), BRAND_NAME);
        assert_eq!(visible_title(Duration::ZERO, false), BRAND_NAME);
    }
}
