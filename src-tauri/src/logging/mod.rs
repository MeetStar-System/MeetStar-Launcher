//! 日志系统：分级落盘、轮转、`log` crate 桥接与前端读取入口。
//!
//! 统一写入 `{数据目录}/logs/host.log`，格式 `时间 [级别] [标签] 消息`。
//! 单文件达 5 MiB 轮转为 `host.<时间戳>.log`，次日压缩为 ZIP。
//! `log` crate 的全局 backend 在 `init()` 注册，让依赖库错误一并入盘。
//!
//! 落盘阈值由用户设置（`appearance.json` 的 `logLevel`）决定，默认 `info`：
//! release 构建也写 info 及以上，`debug` 只在用户显式打开时出现。
//! 阈值在 `appender` 里判一次，低于阈值的行既不落盘、也不推 `log.written`。

pub mod appender;
pub(crate) mod archive;
pub mod bridge;

pub use appender::LogLevel;

/// 注册 `log` crate backend；进程早期调用一次，已有 backend 时静默跳过。
///
/// 此时阈值还是默认的 `info`：用户设置要等 `library::init_library` 读盘后才生效，
/// 而这行日志必须先把「日志系统能写」这件事本身证明一次。
pub fn init() {
    bridge::init_log_backend();
    info("logging", "日志系统已初始化");
}

/// 设置落盘阈值；高于阈值的行立即被丢弃，无需重启。
///
/// 切换本身要留一行痕迹，否则「明明打开了 DEBUG 却什么都没有」无从排查。
/// 这一行按「新旧阈值中更宽松的那个」写：无论往上调还是往下调，它都能过双方的判据。
pub fn set_level(level: LogLevel) {
    let previous = appender::min_level();
    if level == previous {
        return;
    }
    appender::set_min_level(level);
    let notice = if level > previous { level } else { previous };
    appender::append_line(
        notice,
        "logging",
        &format!("日志级别 {} → {}", previous.as_str(), level.as_str()),
    );
}

/// 写一行并发布 `log.written`，供前端查看器实时追加。
pub fn info(tag: &str, message: &str) {
    log_line(LogLevel::Info, tag, message);
}

/// 写一行警告并发布 `log.written`。
pub fn warn(tag: &str, message: &str) {
    log_line(LogLevel::Warn, tag, message);
}

/// 写一行错误并发布 `log.written`。
pub fn error(tag: &str, message: &str) {
    log_line(LogLevel::Error, tag, message);
}

/// 写一条调试行；阈值高于 DEBUG 时整条丢弃（含事件推送）。
pub fn debug(tag: &str, message: &str) {
    log_line(LogLevel::Debug, tag, message);
}

/// 只写文件、不发布事件：供总线自身与桥接失败路径使用，避免「写日志 → 发事件 → 推送失败 → 再写日志」的递归。
pub fn write_raw(level: LogLevel, tag: &str, message: &str) {
    appender::append_line(level, tag, message);
}

fn log_line(level: LogLevel, tag: &str, message: &str) {
    // 阈值不达就不写盘也不推事件：否则关掉 DEBUG 之后总线审计仍会往界面推一份
    if !appender::is_enabled(level) {
        return;
    }
    appender::append_line(level, tag, message);
    let event = crate::bus::event::Event::host(
        crate::bus::event::LOG_WRITTEN,
        &serde_json::json!({
            "level": level.as_str(),
            "tag": tag,
            "message": message,
        }),
    );
    crate::bus::publish(event);
}

/// 进程退出前 flush，保证退出路径上的日志已落盘。
pub fn flush() {
    appender::flush();
}

/// 便捷宏：`log_info!("dialogs", "picked {}", path)`。
#[macro_export]
macro_rules! log_info {
    ($tag:expr, $($arg:tt)*) => {
        $crate::logging::info($tag, &format!($($arg)*))
    };
}

/// 便捷宏：`log_warn!("library", "fallback: {e}")`。
#[macro_export]
macro_rules! log_warn {
    ($tag:expr, $($arg:tt)*) => {
        $crate::logging::warn($tag, &format!($($arg)*))
    };
}

/// 便捷宏：`log_error!("launcher", "spawn failed: {e}")`。
#[macro_export]
macro_rules! log_error {
    ($tag:expr, $($arg:tt)*) => {
        $crate::logging::error($tag, &format!($($arg)*))
    };
}
