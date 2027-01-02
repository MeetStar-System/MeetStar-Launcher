//! 命令层装配：前端唯一调用面的模块清单与共享状态访问。
//!
//! 各业务域 command 分布在同目录文件里，文件名即业务域；`generate_handler!`
//! 的登记点在 `lib.rs`，新增 command 时同步登记。
//! 业务失败返回 `Result<T, String>`，错误串用稳定码前缀（`APP_NOT_FOUND:`、
//! `EXECUTABLE_NOT_FOUND:` 等），前端按前缀分支，不依赖错误文案。

pub mod account;
pub mod app;
pub mod appearance;
pub(crate) mod diagnostics;
pub mod dialogs;
pub mod downloader;
pub mod logs;
pub mod media;
pub mod mods;
pub mod modules;
pub mod normalize;
pub mod plugins;
pub(crate) mod saves;
pub(crate) mod workshop;

use tauri::State;

use crate::domain::library::{self, SharedLibrary};

/// 命令层共用的库状态句柄。
pub type LibState<'a> = State<'a, SharedLibrary>;

/// 在库状态锁内执行闭包；锁被毒化时返回错误串，由调用方提示。
pub fn with_library<T>(
    state: &LibState<'_>,
    f: impl FnOnce(&mut library::Library) -> Result<T, String>,
) -> Result<T, String> {
    let mut guard = state
        .lock()
        .map_err(|_| "库状态锁被占用（panic 中毒）".to_string())?;
    f(&mut guard)
}
