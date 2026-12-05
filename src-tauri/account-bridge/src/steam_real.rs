//! 装配壳的实机验证入口：`#[ignore]` 测试，显式 `cargo test -- --ignored` 时执行。
//!
//! 验证的是「随包分发的 steam_api64.dll 能加载、Steamworks 能初始化、票据能签发」
//! 这条链（与 C# 版 SteamTicketProviderTests.Acquire_ReturnsHexTicket 同语义）。
//! 环境不具备（无 Steam 客户端 / 无 DLL）时按不可用失败并写明缺什么；
//! 本机跑通才有意义，CI 上跳过。

#[cfg(all(test, feature = "accounts", target_os = "windows"))]
mod steam_real {
    use crate::bridge;

    /// 480 = Spacewar，Steam 上所有人都可用的测试 AppId。
    #[test]
    #[ignore = "实机测试：需要 Steam 客户端运行与随包 steam_api64.dll"]
    fn acquire_ticket_returns_hex_when_steam_is_running() {
        // 走 MEETSTAR_STEAM_DLL 显式指定（子模块仓里的随包副本）
        let Some(library) = bridge::steam::resolve_library_path() else {
            panic!("未解析到 steam_api64.dll：设置 MEETSTAR_STEAM_DLL 后重跑");
        };

        match bridge::steam::acquire_ticket(480) {
            Ok(ticket) => {
                assert_eq!(ticket.app_id, 480);
                assert!(!ticket.ticket_hex.is_empty());
                assert_eq!(ticket.ticket_hex.to_lowercase(), ticket.ticket_hex);
            }
            // Steam 客户端未运行是环境缺失，跳过方式：提示而非静默通过
            Err(error) if error.message.contains("未运行") => {
                panic!("实机环境不具备：{}", error.message);
            }
            Err(error) => panic!("取票失败：{}", error.render()),
        }
        let _ = library;
    }
}
