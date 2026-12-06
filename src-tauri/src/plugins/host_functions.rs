//! 受控宿主能力：插件经 WASM host function 调用的联网、粘贴板、文件与总线接口。
//!
//! 每个函数先过 `permission::check`，越权返回 `PLUGIN_PERMISSION_DENIED`。
//! 本模块封装纯函数 `dispatch`：`runtime.rs` 把 WASM 调用的参数反序列化后
//! 交给它，便于在不启动 WASM 引擎的单测里验证权限判定与错误码。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Duration;

use crate::plugins::permission::{self, DeniedReason};
use crate::plugins::registry;

/// 外部系统能力的执行后端。抽出 trait 让单测用桩后端替换真实联网与粘贴板，
/// 避免测试依赖网络或系统剪贴板状态。
pub trait HostBackend: Send + Sync {
    fn fetch(&self, url: &str) -> Result<serde_json::Value, String>;
    fn read_clipboard(&self) -> Result<String, String>;
}

/// 真实系统后端：联网走 reqwest 同步客户端，粘贴板走 arboard。
pub struct SystemBackend;

impl HostBackend for SystemBackend {
    fn fetch(&self, url: &str) -> Result<serde_json::Value, String> {
        fetch_url(url)
    }

    fn read_clipboard(&self) -> Result<String, String> {
        read_clipboard_text()
    }
}

/// 宿主函数返回给 WASM 的结果码：0 成功，非 0 由插件按错误码处理。
pub const HOST_OK: i32 = 0;
pub const HOST_DENIED: i32 = 1;
pub const HOST_IO_ERROR: i32 = 2;
pub const HOST_INVALID_ARGUMENT: i32 = 3;

/// 一次宿主调用的上下文：插件 id、授权表、私有目录与对外路径上界。
#[derive(Clone)]
pub struct HostContext {
    pub plugin_id: String,
    pub granted: Vec<String>,
    pub private_dir: PathBuf,
    pub external_root: PathBuf,
    /// 外部系统能力的执行后端；`context_for` 填 `SystemBackend`。
    pub backend: std::sync::Arc<dyn HostBackend>,
}

/// 宿主函数名称白名单。
pub const HOST_FUNCTIONS: &[&str] = &[
    "host_log",
    "host_file_read",
    "host_file_write",
    "host_bus_publish",
    "host_network_fetch",
    "host_clipboard_read",
];

/// 分发一次宿主能力调用。
///
/// `args_json` 是插件传入的 JSON 参数对象；返回值是写回插件 JSON 结果，
/// 含 `code`（数字）与 `error`（稳定错误码前缀）或 `data`。
/// 权限判定失败一律返回 `PLUGIN_PERMISSION_DENIED`。
pub fn dispatch(
    context: &HostContext,
    function: &str,
    args_json: &str,
) -> (i32, serde_json::Value) {
    let args: serde_json::Value = match serde_json::from_str(args_json) {
        Ok(value) => value,
        Err(e) => {
            return (
                HOST_INVALID_ARGUMENT,
                serde_json::json!({ "error": format!("PLUGIN_MANIFEST_INVALID: 参数不是 JSON: {e}") }),
            );
        }
    };
    match function {
        "host_log" => host_log(context, &args),
        "host_file_read" => host_file_read(context, &args),
        "host_file_write" => host_file_write(context, &args),
        "host_bus_publish" => host_bus_publish(context, &args),
        "host_network_fetch" => host_network_fetch(context, &args),
        "host_clipboard_read" => host_clipboard_read(context, &args),
        _ => (
            HOST_INVALID_ARGUMENT,
            serde_json::json!({ "error": "PLUGIN_MANIFEST_INVALID: 未知宿主函数" }),
        ),
    }
}

/// 权限判定失败时发布 `plugin.failed`，前端与日志查看器据此定位越权调用。
fn denied(context: &HostContext, reason: DeniedReason) -> (i32, serde_json::Value) {
    let detail = match reason {
        DeniedReason::NotGranted => "权限未授予",
        DeniedReason::PathEscape => "路径越界",
    };
    crate::bus::publish(crate::bus::event::Event::host(
        crate::bus::event::PLUGIN_FAILED,
        &serde_json::json!({
            "id": context.plugin_id,
            "code": "PLUGIN_PERMISSION_DENIED",
            "detail": detail,
        }),
    ));
    (
        HOST_DENIED,
        serde_json::json!({ "error": format!("PLUGIN_PERMISSION_DENIED: {detail}") }),
    )
}

fn check(context: &HostContext, permission: &str, path: Option<&Path>) -> Result<(), DeniedReason> {
    permission::check(&context.granted, permission, path, &context.private_dir)
}

/// 判定一次文件读写并给出落点：私有目录相对路径默认放行，绝对路径需授权。
fn check_file(
    context: &HostContext,
    permission: &str,
    requested: &Path,
) -> Result<PathBuf, DeniedReason> {
    match crate::plugins::fs_access::check_file_access(
        &context.granted,
        permission,
        requested,
        &context.private_dir,
        &context.external_root,
    ) {
        crate::plugins::fs_access::FileAccess::Allowed(path) => Ok(path),
        crate::plugins::fs_access::FileAccess::Denied(reason) => Err(reason),
    }
}

fn host_log(context: &HostContext, args: &serde_json::Value) -> (i32, serde_json::Value) {
    if let Err(reason) = check(context, permission::perm::LOG_WRITE, None) {
        return denied(context, reason);
    }
    let message = args.get("message").and_then(|v| v.as_str()).unwrap_or("");
    crate::logging::info(&context.plugin_id, message);
    (HOST_OK, serde_json::json!({ "ok": true }))
}

fn host_file_read(context: &HostContext, args: &serde_json::Value) -> (i32, serde_json::Value) {
    let relative = Path::new(args.get("path").and_then(|v| v.as_str()).unwrap_or(""));
    let resolved = match check_file(context, permission::perm::FILESYSTEM_READ, relative) {
        Ok(path) => path,
        Err(reason) => return denied(context, reason),
    };
    match fs::read(&resolved) {
        Ok(bytes) => (HOST_OK, serde_json::json!({ "data": bytes })),
        Err(e) => (
            HOST_IO_ERROR,
            serde_json::json!({ "error": format!("PLUGIN_WASM_FAILED: 读取失败: {e}") }),
        ),
    }
}

fn host_file_write(context: &HostContext, args: &serde_json::Value) -> (i32, serde_json::Value) {
    let relative = Path::new(args.get("path").and_then(|v| v.as_str()).unwrap_or(""));
    let resolved = match check_file(context, permission::perm::FILESYSTEM_WRITE, relative) {
        Ok(path) => path,
        Err(reason) => return denied(context, reason),
    };
    let bytes = match args.get("data").and_then(|v| v.as_array()) {
        Some(items) => items
            .iter()
            .filter_map(|item| item.as_u64().map(|n| n as u8))
            .collect::<Vec<u8>>(),
        None => Vec::new(),
    };
    if let Some(parent) = resolved.parent() {
        if let Err(e) = fs::create_dir_all(parent) {
            return (
                HOST_IO_ERROR,
                serde_json::json!({ "error": format!("PLUGIN_WASM_FAILED: 建目录失败: {e}") }),
            );
        }
    }
    match fs::write(&resolved, &bytes) {
        Ok(()) => (HOST_OK, serde_json::json!({ "ok": true })),
        Err(e) => (
            HOST_IO_ERROR,
            serde_json::json!({ "error": format!("PLUGIN_WASM_FAILED: 写入失败: {e}") }),
        ),
    }
}

fn host_bus_publish(context: &HostContext, args: &serde_json::Value) -> (i32, serde_json::Value) {
    if let Err(reason) = check(context, permission::perm::BUS_PUBLISH, None) {
        return denied(context, reason);
    }
    let topic = args.get("topic").and_then(|v| v.as_str()).unwrap_or("");
    if !crate::bus::event::ALL_TOPICS.contains(&topic) {
        return (
            HOST_INVALID_ARGUMENT,
            serde_json::json!({ "error": "PLUGIN_MANIFEST_INVALID: 未知事件主题" }),
        );
    }
    let payload = args
        .get("payload")
        .cloned()
        .unwrap_or(serde_json::Value::Null);
    let event = crate::bus::event::Event::plugin(topic_of(topic), payload);
    crate::bus::publish(event);
    (HOST_OK, serde_json::json!({ "ok": true }))
}

/// 把主题字符串映射回 `&'static str` 常量；`ALL_TOPICS` 已过滤未知值。
fn topic_of(topic: &str) -> crate::bus::event::Topic {
    crate::bus::event::ALL_TOPICS
        .iter()
        .copied()
        .find(|candidate| *candidate == topic)
        .unwrap_or(crate::bus::event::LOG_WRITTEN)
}

/// 联网超时；`reqwest::blocking` 的 Client 在 Tauri 的非 async 线程里创建，
/// 它自带独立 runtime，不与宿主的 tokio 冲突。
const FETCH_TIMEOUT: Duration = Duration::from_secs(10);
/// 响应体上限 1 MiB，避免插件把大文件灌进 WASM 线性内存。
const MAX_FETCH_BYTES: usize = 1024 * 1024;

fn fetch_url(url: &str) -> Result<serde_json::Value, String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(FETCH_TIMEOUT)
        .build()
        .map_err(|e| e.to_string())?;
    let response = client
        .get(url)
        .send()
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?;
    let status = response.status().as_u16();
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_string();
    let bytes = response.bytes().map_err(|e| e.to_string())?;
    if bytes.len() > MAX_FETCH_BYTES {
        return Err(format!("响应体超过 {MAX_FETCH_BYTES} 字节"));
    }
    let body = String::from_utf8_lossy(&bytes).into_owned();
    Ok(serde_json::json!({
        "ok": true,
        "url": url,
        "status": status,
        "contentType": content_type,
        "body": body,
    }))
}

/// arboard 的 Clipboard 必须在非主线程创建与释放：Windows 的剪贴板需要
/// 消息循环，同一线程里同步读可能死锁；这里整段在独立线程里跑完。
fn read_clipboard_text() -> Result<String, String> {
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let result = arboard::Clipboard::new()
            .map_err(|e| e.to_string())
            .and_then(|mut clipboard| clipboard.get_text().map_err(|e| e.to_string()));
        let _ = sender.send(result);
    });
    receiver
        .recv_timeout(Duration::from_secs(5))
        .map_err(|_| "读取粘贴板超时".to_string())?
}

fn host_network_fetch(context: &HostContext, args: &serde_json::Value) -> (i32, serde_json::Value) {
    if let Err(reason) = check(context, permission::perm::NETWORK_FETCH, None) {
        return denied(context, reason);
    }
    let url = args.get("url").and_then(|v| v.as_str()).unwrap_or("");
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return (
            HOST_INVALID_ARGUMENT,
            serde_json::json!({ "error": "PLUGIN_MANIFEST_INVALID: 仅支持 http(s) URL" }),
        );
    }
    crate::logging::info(&context.plugin_id, &format!("network:fetch {url}"));
    match context.backend.fetch(url) {
        Ok(value) => (HOST_OK, value),
        Err(e) => (
            HOST_IO_ERROR,
            serde_json::json!({ "error": format!("PLUGIN_WASM_FAILED: 联网失败: {e}") }),
        ),
    }
}

fn host_clipboard_read(
    context: &HostContext,
    _args: &serde_json::Value,
) -> (i32, serde_json::Value) {
    if let Err(reason) = check(context, permission::perm::CLIPBOARD_READ, None) {
        return denied(context, reason);
    }
    match context.backend.read_clipboard() {
        Ok(text) => (
            HOST_OK,
            serde_json::json!({ "ok": true, "clipboard": text }),
        ),
        Err(e) => (
            HOST_IO_ERROR,
            serde_json::json!({ "error": format!("PLUGIN_WASM_FAILED: 读取粘贴板失败: {e}") }),
        ),
    }
}

/// 按插件 id 从授权表构造上下文；未安装的插件返回空授权表。
pub fn context_for(plugin_id: &str) -> HostContext {
    let registry = registry::load();
    let granted = registry
        .grants
        .iter()
        .find(|grant| grant.plugin_id == plugin_id)
        .map(|grant| grant.permissions.clone())
        .unwrap_or_default();
    HostContext {
        plugin_id: plugin_id.to_string(),
        granted,
        private_dir: registry::plugin_dir(plugin_id),
        external_root: crate::domain::config::default_directory(),
        backend: std::sync::Arc::new(SystemBackend),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 桩后端：联网返回固定 JSON，粘贴板返回固定文本，单测不触网。
    struct StubBackend;

    impl HostBackend for StubBackend {
        fn fetch(&self, _url: &str) -> Result<serde_json::Value, String> {
            Ok(serde_json::json!({ "ok": true, "status": 200, "body": "stub" }))
        }

        fn read_clipboard(&self) -> Result<String, String> {
            Ok("clipboard-text".to_string())
        }
    }

    fn context(granted: &[&str], dir: &Path) -> HostContext {
        HostContext {
            plugin_id: "com.example.sample".into(),
            granted: granted.iter().map(|s| s.to_string()).collect(),
            private_dir: dir.to_path_buf(),
            external_root: dir.parent().unwrap_or(dir).to_path_buf(),
            backend: std::sync::Arc::new(StubBackend),
        }
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("msl-host-test-{name}"));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn log_without_grant_is_denied() {
        let dir = temp_dir("log-denied");
        let (code, value) = dispatch(&context(&[], &dir), "host_log", r#"{"message":"hi"}"#);
        assert_eq!(code, HOST_DENIED);
        assert!(value["error"]
            .as_str()
            .unwrap()
            .starts_with("PLUGIN_PERMISSION_DENIED"));
    }

    #[test]
    fn log_with_grant_succeeds() {
        let dir = temp_dir("log-ok");
        let (code, _) = dispatch(
            &context(&[permission::perm::LOG_WRITE], &dir),
            "host_log",
            r#"{"message":"hi"}"#,
        );
        assert_eq!(code, HOST_OK);
    }

    #[test]
    fn private_dir_write_without_grant_succeeds() {
        let dir = temp_dir("private-write");
        let (code, _) = dispatch(
            &context(&[], &dir),
            "host_file_write",
            r#"{"path":"a.txt","data":[104,105]}"#,
        );
        assert_eq!(code, HOST_OK);
        assert_eq!(fs::read(dir.join("a.txt")).unwrap(), b"hi");
    }

    #[test]
    fn external_read_without_grant_is_denied() {
        let dir = temp_dir("outside-read-no-grant");
        let external = dir.parent().unwrap().join("outside-read-no-grant.txt");
        fs::write(&external, b"secret").unwrap();
        let (code, value) = dispatch(
            &context(&[], &dir),
            "host_file_read",
            &format!(
                r#"{{"path":{}}}"#,
                serde_json::to_string(&external).unwrap()
            ),
        );
        assert_eq!(code, HOST_DENIED);
        assert!(value["error"]
            .as_str()
            .unwrap()
            .starts_with("PLUGIN_PERMISSION_DENIED"));
        let _ = fs::remove_file(&external);
    }

    #[test]
    fn external_read_with_grant_succeeds() {
        let dir = temp_dir("outside-read-granted");
        let external = dir.parent().unwrap().join("outside-read-granted.txt");
        fs::write(&external, b"hello").unwrap();
        let context = context(&[permission::perm::FILESYSTEM_READ], &dir);
        let (code, value) = dispatch(
            &context,
            "host_file_read",
            &format!(
                r#"{{"path":{}}}"#,
                serde_json::to_string(&external).unwrap()
            ),
        );
        assert_eq!(code, HOST_OK);
        assert_eq!(value["data"].as_array().unwrap().len(), 5);
        let _ = fs::remove_file(&external);
    }

    #[test]
    fn external_write_with_grant_succeeds() {
        let dir = temp_dir("outside-write-granted");
        let external = dir.parent().unwrap().join("outside-write-granted.txt");
        let context = context(&[permission::perm::FILESYSTEM_WRITE], &dir);
        let (code, _) = dispatch(
            &context,
            "host_file_write",
            &format!(
                r#"{{"path":{},"data":[104,105]}}"#,
                serde_json::to_string(&external).unwrap()
            ),
        );
        assert_eq!(code, HOST_OK);
        assert_eq!(fs::read(&external).unwrap(), b"hi");
        let _ = fs::remove_file(&external);
    }

    #[test]
    fn external_path_outside_root_is_denied() {
        let dir = temp_dir("outside-root");
        let outside = dir
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .join("outside-root.txt");
        let context = context(&[permission::perm::FILESYSTEM_READ], &dir);
        let (code, value) = dispatch(
            &context,
            "host_file_read",
            &format!(r#"{{"path":{}}}"#, serde_json::to_string(&outside).unwrap()),
        );
        assert_eq!(code, HOST_DENIED);
        assert!(value["error"]
            .as_str()
            .unwrap()
            .starts_with("PLUGIN_PERMISSION_DENIED"));
    }

    #[test]
    fn network_fetch_without_grant_is_denied() {
        let dir = temp_dir("net-denied");
        let (code, _) = dispatch(
            &context(&[], &dir),
            "host_network_fetch",
            r#"{"url":"https://example.com"}"#,
        );
        assert_eq!(code, HOST_DENIED);
    }

    #[test]
    fn network_fetch_with_grant_validates_url_and_returns_body() {
        let dir = temp_dir("net-ok");
        let (code, value) = dispatch(
            &context(&[permission::perm::NETWORK_FETCH], &dir),
            "host_network_fetch",
            r#"{"url":"https://example.com"}"#,
        );
        assert_eq!(code, HOST_OK);
        assert_eq!(value["body"], "stub");
        let (bad_code, _) = dispatch(
            &context(&[permission::perm::NETWORK_FETCH], &dir),
            "host_network_fetch",
            r#"{"url":"file:///etc/passwd"}"#,
        );
        assert_eq!(bad_code, HOST_INVALID_ARGUMENT);
    }

    #[test]
    fn clipboard_read_with_grant_returns_text() {
        let dir = temp_dir("clipboard-ok");
        let (code, value) = dispatch(
            &context(&[permission::perm::CLIPBOARD_READ], &dir),
            "host_clipboard_read",
            "{}",
        );
        assert_eq!(code, HOST_OK);
        assert_eq!(value["clipboard"], "clipboard-text");
    }

    #[test]
    fn clipboard_read_without_grant_is_denied() {
        let dir = temp_dir("clipboard-denied");
        let (code, _) = dispatch(&context(&[], &dir), "host_clipboard_read", "{}");
        assert_eq!(code, HOST_DENIED);
    }

    #[test]
    fn bus_publish_rejects_unknown_topic() {
        let dir = temp_dir("bus-topic");
        let (code, _) = dispatch(
            &context(&[permission::perm::BUS_PUBLISH], &dir),
            "host_bus_publish",
            r#"{"topic":"bogus","payload":{}}"#,
        );
        assert_eq!(code, HOST_INVALID_ARGUMENT);
    }

    #[test]
    fn bus_publish_marks_plugin_source() {
        let dir = temp_dir("bus-source");
        let (code, _) = dispatch(
            &context(&[permission::perm::BUS_PUBLISH], &dir),
            "host_bus_publish",
            r#"{"topic":"log.written","payload":{"level":"INFO"}}"#,
        );
        assert_eq!(code, HOST_OK);
        let event =
            crate::bus::event::Event::plugin(crate::bus::event::LOG_WRITTEN, serde_json::json!({}));
        assert_eq!(event.source, crate::bus::event::EventSource::Plugin);
    }

    #[test]
    fn unknown_function_is_rejected() {
        let dir = temp_dir("unknown");
        let (code, _) = dispatch(&context(&[], &dir), "host_exec", "{}");
        assert_eq!(code, HOST_INVALID_ARGUMENT);
    }

    #[test]
    fn non_json_args_are_rejected() {
        let dir = temp_dir("bad-json");
        let (code, _) = dispatch(&context(&[], &dir), "host_log", "not json");
        assert_eq!(code, HOST_INVALID_ARGUMENT);
    }
}
