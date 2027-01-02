//! 主窗口位置、大小与最大化状态的持久化：`window-placement.json`。
//!
//! 坐标与尺寸以物理像素保存，同时记录保存时的缩放因子；恢复时按当前缩放
//! 换算成逻辑像素，跨 DPI 与显示器变化保持观感尺寸。记录与所有显示器都没有
//! 足够重叠（副屏已断开）时，尺寸夹到主屏范围并居中，避免窗口留在屏幕外。
//! 文件缺席、损坏或数值越界一律回落默认，不阻止启动；写入失败只记日志，
//! 下次退出重试。最大化时记录的是还原后的尺寸与位置，最大化状态单独保存。

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{Manager, PhysicalPosition, PhysicalSize};

use crate::startup::MAIN_LABEL;

const PLACEMENT_FILE: &str = "window-placement.json";
/// 恢复尺寸下限（物理像素）。窗口没有系统级最小尺寸约束，这里只拦截
/// 损坏或异常小的记录；正常记录原样恢复，不改变用户缩到的尺寸。
const MIN_WIDTH: u32 = 200;
const MIN_HEIGHT: u32 = 150;
/// 坐标与尺寸上限（物理像素），拦截损坏数据。
const MAX_EDGE: i64 = 100_000;
/// 缩放因子合法区间，超出视为损坏记录。
const MIN_SCALE: f64 = 0.5;
const MAX_SCALE: f64 = 8.0;
/// 判定「仍压在显示器上」的最小可见边长（逻辑像素）。
const MIN_VISIBLE: f64 = 64.0;

/// 主窗口摆放记录。`x`/`y`/`width`/`height` 为物理像素，`scale` 为保存时
/// 的窗口缩放因子；最大化时前三者取还原后的摆放。字段缺失按 serde 默认回落，
/// 数值合法性由 `load` 统一校验。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WindowPlacement {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale: f64,
    pub maximized: bool,
}

impl Default for WindowPlacement {
    fn default() -> Self {
        Self {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            scale: 1.0,
            maximized: false,
        }
    }
}

/// 读取摆放记录。文件不存在返回 None（首次运行）；损坏或越界记日志后返回
/// None，由调用方保留窗口默认摆放。
pub fn load() -> Option<WindowPlacement> {
    parse_placement(&placement_path())
}

fn parse_placement(path: &Path) -> Option<WindowPlacement> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return None,
        Err(error) => {
            crate::logging::warn("window", &format!("读取窗口摆放失败：{error}"));
            return None;
        }
    };
    let placement: WindowPlacement = match serde_json::from_slice(&bytes) {
        Ok(placement) => placement,
        Err(error) => {
            crate::logging::warn("window", &format!("解析窗口摆放失败：{error}"));
            return None;
        }
    };
    if !is_valid(&placement) {
        crate::logging::warn("window", "窗口摆放记录越界，使用默认摆放");
        return None;
    }
    Some(placement)
}

fn is_valid(placement: &WindowPlacement) -> bool {
    placement.scale.is_finite()
        && (MIN_SCALE..=MAX_SCALE).contains(&placement.scale)
        && placement.width >= MIN_WIDTH
        && placement.height >= MIN_HEIGHT
        && i64::from(placement.width) <= MAX_EDGE
        && i64::from(placement.height) <= MAX_EDGE
        && i64::from(placement.x).abs() <= MAX_EDGE
        && i64::from(placement.y).abs() <= MAX_EDGE
}

/// 把记录套用到主窗口：先还原尺寸与位置，再按记录恢复最大化。
/// 记录与任一显示器都没有足够重叠（副屏已断开）时，尺寸沿用记录并夹到
/// 主屏范围内，位置回到主屏中央。枚举显示器失败时按记录原样恢复。
/// 任一步失败记日志并继续，窗口保持当前摆放，不阻断启动。
pub fn restore(window: &tauri::Window) {
    let Some(saved) = load() else { return };
    let scale = window.scale_factor().unwrap_or(saved.scale);
    let mut width = f64::from(saved.width) / saved.scale;
    let mut height = f64::from(saved.height) / saved.scale;
    let mut x = f64::from(saved.x) / scale;
    let mut y = f64::from(saved.y) / scale;
    if let Ok(monitors) = window.available_monitors() {
        let on_screen = monitors.iter().any(|monitor| {
            overlaps(
                (
                    PhysicalPosition::new(saved.x, saved.y),
                    PhysicalSize::new(saved.width, saved.height),
                ),
                (*monitor.position(), *monitor.size()),
                monitor.scale_factor(),
            )
        });
        if !on_screen {
            let primary_name = window
                .primary_monitor()
                .ok()
                .flatten()
                .and_then(|monitor| monitor.name().cloned());
            if let Some(monitor) = monitors
                .iter()
                .find(|monitor| monitor.name() == primary_name.as_ref())
                .or_else(|| monitors.first())
            {
                let monitor_scale = monitor.scale_factor();
                let screen_width = f64::from(monitor.size().width) / monitor_scale;
                let screen_height = f64::from(monitor.size().height) / monitor_scale;
                width = width.min(screen_width);
                height = height.min(screen_height);
                x = f64::from(monitor.position().x) / monitor_scale + (screen_width - width) / 2.0;
                y = f64::from(monitor.position().y) / monitor_scale
                    + (screen_height - height) / 2.0;
            }
        }
    }
    let size = tauri::LogicalSize::new(
        width.max(f64::from(MIN_WIDTH)),
        height.max(f64::from(MIN_HEIGHT)),
    );
    if let Err(error) = window.set_size(size) {
        crate::logging::warn("window", &format!("恢复窗口尺寸失败：{error}"));
    }
    if let Err(error) = window.set_position(tauri::LogicalPosition::new(x, y)) {
        crate::logging::warn("window", &format!("恢复窗口位置失败：{error}"));
    }
    if saved.maximized {
        if let Err(error) = window.maximize() {
            crate::logging::warn("window", &format!("恢复窗口最大化失败：{error}"));
        }
    }
}

/// 窗口移动或缩放后记录当前摆放。最小化与隐藏时跳过：系统报告的坐标
/// 是哨兵值，写进去会污染记录。读窗口状态失败时跳过本次记录。
pub fn track(window: &tauri::Window, event: &tauri::WindowEvent) {
    if window.label() != MAIN_LABEL
        || !matches!(
            event,
            tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)
        )
    {
        return;
    }
    let Ok(minimized) = window.is_minimized() else {
        return;
    };
    let Ok(visible) = window.is_visible() else {
        return;
    };
    if minimized || !visible {
        return;
    }
    let Some(placement) = capture(window) else {
        return;
    };
    let state = window.state::<PlacementState>();
    let mut guard = state.0.lock().expect("窗口摆放锁被毒化");
    *guard = Some(placement);
}

/// 退出时把内存中的最新摆放落盘。没有记录过有效摆放（从未显示或一直
/// 最小化）时不写文件，保留上次记录。写入失败只记日志。
pub fn save(app: &tauri::AppHandle) {
    let Some(state) = app.try_state::<PlacementState>() else {
        return;
    };
    let placement = *state.0.lock().expect("窗口摆放锁被毒化");
    let Some(placement) = placement else { return };
    if !is_valid(&placement) {
        return;
    }
    let json = match serde_json::to_string_pretty(&placement) {
        Ok(json) => json,
        Err(error) => {
            crate::logging::warn("window", &format!("序列化窗口摆放失败：{error}"));
            return;
        }
    };
    if let Err(error) = crate::domain::mods::atomic_write(&placement_path(), json.as_bytes()) {
        crate::logging::warn("window", &format!("保存窗口摆放失败：{error}"));
    }
}

/// 登记内存摆放状态，随 `startup::prepare` 一起初始化。
pub fn prepare(app: &tauri::AppHandle) {
    app.manage(PlacementState(std::sync::Mutex::new(None)));
}

struct PlacementState(std::sync::Mutex<Option<WindowPlacement>>);

/// 读取窗口当前摆放；最大化时取还原后的尺寸与位置。任一读取失败返回 None。
fn capture(window: &tauri::Window) -> Option<WindowPlacement> {
    let maximized = window.is_maximized().ok()?;
    // 最大化时 outer_position/inner_size 报告的是最大化后的摆放，
    // 还原摆放要从系统的 WINDOWPLACEMENT 取（Windows）；其他平台沿用当前值。
    let (position, size) = if maximized {
        restored_bounds(window)?
    } else {
        (window.outer_position().ok()?, window.inner_size().ok()?)
    };
    let scale = window.scale_factor().ok()?;
    Some(WindowPlacement {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        scale,
        maximized,
    })
}

#[cfg(windows)]
fn restored_bounds(window: &tauri::Window) -> Option<(PhysicalPosition<i32>, PhysicalSize<u32>)> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowPlacement, WINDOWPLACEMENT};
    let hwnd = window.hwnd().ok()?.0;
    let mut placement: WINDOWPLACEMENT = unsafe { std::mem::zeroed() };
    placement.length = std::mem::size_of::<WINDOWPLACEMENT>() as u32;
    if unsafe { GetWindowPlacement(hwnd, &mut placement) } == 0 {
        return None;
    }
    let rect = placement.rcNormalPosition;
    let width = (rect.right - rect.left).max(0) as u32;
    let height = (rect.bottom - rect.top).max(0) as u32;
    Some((
        PhysicalPosition::new(rect.left, rect.top),
        PhysicalSize::new(width, height),
    ))
}

#[cfg(not(windows))]
fn restored_bounds(window: &tauri::Window) -> Option<(PhysicalPosition<i32>, PhysicalSize<u32>)> {
    Some((window.outer_position().ok()?, window.inner_size().ok()?))
}

/// 记录矩形与显示器矩形是否有足够重叠（按显示器缩放换算成逻辑像素）。
/// 两个矩形都用 `(原点, 尺寸)` 的物理像素表达，缩放因子取显示器当前值。
fn overlaps(
    saved: (PhysicalPosition<i32>, PhysicalSize<u32>),
    monitor: (PhysicalPosition<i32>, PhysicalSize<u32>),
    monitor_scale: f64,
) -> bool {
    let (pos, size) = saved;
    let (monitor_pos, monitor_size) = monitor;
    let min_visible = (MIN_VISIBLE * monitor_scale) as i64;
    let left = i64::from(pos.x).max(i64::from(monitor_pos.x));
    let top = i64::from(pos.y).max(i64::from(monitor_pos.y));
    let right = (i64::from(pos.x) + i64::from(size.width))
        .min(i64::from(monitor_pos.x) + i64::from(monitor_size.width));
    let bottom = (i64::from(pos.y) + i64::from(size.height))
        .min(i64::from(monitor_pos.y) + i64::from(monitor_size.height));
    right - left >= min_visible && bottom - top >= min_visible
}

fn placement_path() -> PathBuf {
    super::config::default_directory().join(PLACEMENT_FILE)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn placement() -> WindowPlacement {
        WindowPlacement {
            x: 100,
            y: 80,
            width: 1280,
            height: 800,
            scale: 1.0,
            maximized: false,
        }
    }

    #[test]
    fn valid_record_passes() {
        assert!(is_valid(&placement()));
        let mut maximized = placement();
        maximized.maximized = true;
        assert!(is_valid(&maximized));
    }

    #[test]
    fn out_of_range_records_rejected() {
        for mutate in [
            |p: &mut WindowPlacement| p.width = 0,
            |p: &mut WindowPlacement| p.height = MIN_HEIGHT - 1,
            |p: &mut WindowPlacement| p.width = MAX_EDGE as u32 + 1,
            |p: &mut WindowPlacement| p.x = MAX_EDGE as i32 + 1,
            |p: &mut WindowPlacement| p.y = -(MAX_EDGE as i32) - 1,
            |p: &mut WindowPlacement| p.scale = 0.0,
            |p: &mut WindowPlacement| p.scale = f64::NAN,
            |p: &mut WindowPlacement| p.scale = 9.0,
        ] {
            let mut record = placement();
            mutate(&mut record);
            assert!(!is_valid(&record), "{record:?} 应被判为越界");
        }
    }

    #[test]
    fn serde_round_trip_uses_camel_case() {
        let json = serde_json::to_string(&placement()).unwrap();
        assert!(json.contains("\"maximized\""));
        let parsed: WindowPlacement = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed, placement());
    }

    #[test]
    fn missing_fields_fall_back_to_defaults() {
        let parsed: WindowPlacement = serde_json::from_str("{}").unwrap();
        assert_eq!(parsed, WindowPlacement::default());
        assert!(!is_valid(&parsed));
    }

    #[test]
    fn overlap_requires_visible_margin_on_monitor() {
        let screen = (
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(1920u32, 1080u32),
        );
        let rect = |x: i32| {
            (
                PhysicalPosition::new(x, 0),
                PhysicalSize::new(1280u32, 800u32),
            )
        };
        // 完全在屏内
        assert!(overlaps(rect(0), screen, 1.0));
        // 右侧只露 32px（小于 64px 阈值）
        assert!(!overlaps(rect(1888), screen, 1.0));
        // 完全在另一块屏上
        assert!(!overlaps(rect(3000), screen, 1.0));
        // 副屏在左侧（负坐标）
        let left_screen = (
            PhysicalPosition::new(-1920, 0),
            PhysicalSize::new(1920u32, 1080u32),
        );
        assert!(overlaps(rect(-1900), left_screen, 1.0));
        // 高 DPI 下阈值按缩放放大：露 64 逻辑像素 = 128 物理像素
        assert!(overlaps(rect(1792), screen, 2.0));
        assert!(!overlaps(rect(1856), screen, 2.0));
    }

    #[test]
    fn parse_accepts_valid_file_and_rejects_bad_content() {
        let dir = std::env::temp_dir().join(format!("meetstar-placement-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(PLACEMENT_FILE);
        // 缺席：首次运行，无日志回落
        assert_eq!(parse_placement(&path), None);
        // 合法记录
        fs::write(&path, serde_json::to_string(&placement()).unwrap()).unwrap();
        assert_eq!(parse_placement(&path), Some(placement()));
        // 损坏 JSON
        fs::write(&path, "{").unwrap();
        assert_eq!(parse_placement(&path), None);
        // 合法 JSON 但数值越界
        let mut bad = placement();
        bad.width = 0;
        fs::write(&path, serde_json::to_string(&bad).unwrap()).unwrap();
        assert_eq!(parse_placement(&path), None);
        // 未知字段保留兼容：多余键不影响解析
        fs::write(
            &path,
            r#"{"x":1,"y":2,"width":800,"height":600,"scale":1.0,"maximized":false,"future":1}"#,
        )
        .unwrap();
        assert!(parse_placement(&path).is_some());
        fs::remove_dir_all(&dir).unwrap();
    }
}
