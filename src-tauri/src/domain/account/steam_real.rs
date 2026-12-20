//! Steam 绑定的实机验证入口，显式传入 `--ignored` 时执行。
//!
//! 验证的是「外部提供的 steam_api64.dll 能加载、Steamworks 能初始化、票据能签发」
//! 这条链（断言口径：票据非空、appId 与请求一致、十六进制小写）。
//! 环境不具备（无 Steam 客户端 / 无 DLL）时按不可用失败并写明缺什么；
//! 本机跑通才有意义，CI 上跳过。

use super::steam;

/// 480 = Spacewar，Steam 上所有人都可用的测试 AppId。
#[test]
#[ignore = "实机测试：需要 Steam 客户端运行与外部 steam_api64.dll"]
fn acquire_ticket_returns_hex_when_steam_is_running() {
    let Some(library) = steam::resolve_library_path() else {
        panic!("未解析到 steam_api64.dll：设置 MEETSTAR_STEAM_DLL 后重跑");
    };

    match steam::acquire_ticket(480) {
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
