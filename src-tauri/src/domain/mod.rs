//! 领域服务：业务状态与操作的唯一权威，按业务域一文件组织。
//!
//! 命令层经本目录读写状态；领域服务改状态后由 `crate::bus` 发布事件。
//! 界面不直接调用本目录之外的 config / detection / launcher 等模块。
//! 平台范围仅 Windows 与 macOS，`config.rs` / `steam.rs` 的其他目标 `compile_error!`。

pub mod account;
pub mod artwork;
pub mod avatar;
pub mod config;
pub mod covers;
pub mod detection;
pub(crate) mod diagnostics;
pub mod dialogs;
pub(crate) mod instances;
pub(crate) mod launch_tasks;
pub mod launcher;
pub mod library;
pub mod memory;
pub mod mods;
pub mod news;
pub mod preferences;
pub(crate) mod processes;
pub(crate) mod runtime;
pub(crate) mod saves;
pub(crate) mod sessions;
pub mod steam;
pub mod window_effects;
pub mod window_placement;
