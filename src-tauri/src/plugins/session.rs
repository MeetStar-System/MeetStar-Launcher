//! 一次 WASM 调用的会话状态：宿主能力与 WASI 上下文共存于 `Store` 的数据里。
//!
//! `HostCallResult` 让 `host_*` 函数把结果 JSON 写回插件线性内存后，
//! 再由 `runtime.rs` 取出作为 `plugin_invoke` 的 `hostResult`。
//! WASI 用 `WasiCtxBuilder::new().build_p1()` 构造，标准输入输出默认丢弃，
//! 不预开目录、不继承环境变量，插件只经宿主函数访问外部资源。

use wasmtime_wasi::preview1::WasiP1Ctx;
use wasmtime_wasi::WasiCtxBuilder;

use crate::plugins::host_functions::HostContext;

/// 一次调用里宿主函数写回的结果；`dispatch` 每次覆盖它。
#[derive(Debug, Clone)]
pub struct HostCallResult {
    pub value: serde_json::Value,
}

impl HostCallResult {
    pub fn new() -> Self {
        Self {
            value: serde_json::Value::Null,
        }
    }
}

impl Default for HostCallResult {
    fn default() -> Self {
        Self::new()
    }
}

/// `Store<PluginSession>` 的状态：宿主上下文、WASI 状态与最近一次宿主结果。
pub struct PluginSession {
    pub host: HostCallResult,
    pub wasi: WasiP1Ctx,
    pub context: HostContext,
}

impl PluginSession {
    pub fn new(context: HostContext) -> Self {
        Self {
            host: HostCallResult::new(),
            wasi: WasiCtxBuilder::new().build_p1(),
            context,
        }
    }
}

impl wasmtime_wasi::WasiView for PluginSession {
    fn table(&mut self) -> &mut wasmtime_wasi::ResourceTable {
        self.wasi.table()
    }

    fn ctx(&mut self) -> &mut wasmtime_wasi::WasiCtx {
        self.wasi.ctx()
    }
}
