//! `log` crate 全局 backend：把依赖库与 `log::*` 宏输出桥接到 `appender`。
//!
//! 未注册 backend 时 `log` crate 静默丢弃所有日志，wasmtime、reqwest 等库的
//! 失败原因会消失；这里在进程早期注册一次，已有 backend 时跳过。
//! 阈值与落盘同一判据（`appender::is_enabled`）：设置里关到 WARN 之后，
//! `log::debug!` 在 crate 内部就被 `enabled` 挡掉，不再产生格式化的开销。

use log::{Level, LevelFilter, Log, Metadata, Record};

use crate::logging::appender;

struct HostLogger;

impl Log for HostLogger {
    fn enabled(&self, metadata: &Metadata) -> bool {
        appender::is_enabled(level_of(metadata.level()))
    }

    fn log(&self, record: &Record) {
        if !self.enabled(record.metadata()) {
            return;
        }
        let tag = record.target().split("::").next().unwrap_or("log");
        appender::append_line(
            level_of(record.level()),
            tag,
            &format!("{} {}", record.level(), record.args()),
        );
    }

    fn flush(&self) {
        crate::logging::flush();
    }
}

/// `log` crate 级别 → 本项目的落盘级别；trace 并入 debug。
fn level_of(level: Level) -> appender::LogLevel {
    match level {
        Level::Error => appender::LogLevel::Error,
        Level::Warn => appender::LogLevel::Warn,
        Level::Info => appender::LogLevel::Info,
        Level::Debug | Level::Trace => appender::LogLevel::Debug,
    }
}

/// 注册全局 backend；重复调用由 `set_boxed_logger` 的 Err 静默跳过。
///
/// `max_level` 取 Debug 是 `log` crate 的静态上限，真正的过滤在 `enabled` 里按
/// 用户设置动态判定——设成 Debug 才能让设置页把阈值调低时无需重启。
pub fn init_log_backend() {
    let _ = log::set_boxed_logger(Box::new(HostLogger));
    log::set_max_level(LevelFilter::Debug);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn level_mapping_collapses_trace_into_debug() {
        assert_eq!(level_of(Level::Trace), appender::LogLevel::Debug);
        assert_eq!(level_of(Level::Debug), appender::LogLevel::Debug);
        assert_eq!(level_of(Level::Info), appender::LogLevel::Info);
        assert_eq!(level_of(Level::Warn), appender::LogLevel::Warn);
        assert_eq!(level_of(Level::Error), appender::LogLevel::Error);
    }

    #[test]
    fn enabled_follows_current_threshold() {
        let previous = appender::min_level();
        appender::set_min_level(appender::LogLevel::Warn);
        let logger = HostLogger;
        let debug = Metadata::builder()
            .level(Level::Debug)
            .target("dep::test")
            .build();
        let warn = Metadata::builder()
            .level(Level::Warn)
            .target("dep::test")
            .build();
        assert!(!logger.enabled(&debug));
        assert!(logger.enabled(&warn));
        appender::set_min_level(previous);
    }
}
