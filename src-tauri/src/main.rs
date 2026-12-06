//! 应用入口：调用 `lib::run()` 启动 Tauri 宿主。
//!
//! 平台范围仅 Windows 与 macOS（见 `docs/development.md`「架构与边界」）。
//! 其他目标在 `domain/config.rs` / `domain/steam.rs` / `commands/appearance.rs`
//! 直接 `compile_error!`。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    meetstar_launcher_lib::run();
}
