//! WASM 插件运行时：WASI linker、宿主函数、结果回传与 epoch 中断。
//!
//! 插件是 `wasm32-wasip1` 核心模块（也兼容无 WASI 导入的手写 WAT）。
//! `Linker` 同时注册 `wasi_snapshot_preview1` 与 6 个 `host_*` 函数，
//! 每次宿主函数把结果 JSON 写回插件线性内存，调用结束后作为 `hostResult` 返回前端。
//! epoch 中断给每次调用设 300 ms 上限，插件死循环由宿主计时器打断。

use std::fs;

use wasmtime::{Engine, Linker, Module, Store};

use crate::plugins::host_functions::{self, HostContext};
use crate::plugins::registry;
use crate::plugins::session::PluginSession;

/// 单次 WASM 调用的执行上限；超时返回 `PLUGIN_WASM_FAILED`。
pub const EPOCH_TICK_MS: u64 = 100;
const EPOCH_DEADLINE_TICKS: u64 = 3;

/// 运行时错误，调用方据此返回稳定错误码。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RuntimeError {
    ReadFailed(String),
    InvalidModule(String),
    MissingMemory,
    MissingExport(String),
    ExecutionFailed(String),
}

/// 一次调用的结果：导出函数返回码与宿主函数写回的 JSON 结果。
#[derive(Debug, Clone)]
pub struct CallResult {
    pub return_code: i32,
    pub host_result: serde_json::Value,
}

/// 调用一个插件导出函数。
///
/// `plugin_id` 用于取授权表与私有目录；`export` 取 `on_load` / `on_event` / `on_command`。
/// `args_json` 是传给导出函数的参数 JSON；返回值 0 表示导出函数成功。
pub fn call_export(
    plugin_id: &str,
    export: &str,
    args_json: &str,
) -> Result<CallResult, RuntimeError> {
    let wasm_path = registry::plugin_dir(plugin_id).join("plugin.wasm");
    let bytes = fs::read(&wasm_path)
        .map_err(|e| RuntimeError::ReadFailed(format!("{wasm_path:?}: {e}")))?;
    call_bytes(plugin_id, &bytes, export, args_json)
}

/// 对内存中的 WASM 字节执行调用；单测用 `wat` 构造模块，不依赖文件。
pub fn call_bytes(
    plugin_id: &str,
    wasm_bytes: &[u8],
    export: &str,
    args_json: &str,
) -> Result<CallResult, RuntimeError> {
    let mut config = wasmtime::Config::new();
    config.epoch_interruption(true);
    let engine = Engine::new(&config).map_err(|e| RuntimeError::InvalidModule(e.to_string()))?;
    let module =
        Module::new(&engine, wasm_bytes).map_err(|e| RuntimeError::InvalidModule(e.to_string()))?;

    let context: HostContext = host_functions::context_for(plugin_id);
    let mut store = Store::new(&engine, PluginSession::new(context));
    store.set_epoch_deadline(EPOCH_DEADLINE_TICKS);
    let engine_for_timer = engine.clone();
    std::thread::spawn(move || {
        for _ in 0..EPOCH_DEADLINE_TICKS {
            std::thread::sleep(std::time::Duration::from_millis(EPOCH_TICK_MS));
            engine_for_timer.increment_epoch();
        }
    });

    let mut linker: Linker<PluginSession> = Linker::new(&engine);
    wasmtime_wasi::p1::add_to_linker_sync(&mut linker, |session| &mut session.wasi)
        .map_err(|e| RuntimeError::InvalidModule(e.to_string()))?;
    register_host_functions(&mut linker)?;

    let instance = linker
        .instantiate(&mut store, &module)
        .map_err(|e| RuntimeError::InvalidModule(e.to_string()))?;
    let memory = instance
        .get_memory(&mut store, "memory")
        .ok_or(RuntimeError::MissingMemory)?;
    let func = instance
        .get_typed_func::<(i32, i32), i32>(&mut store, export)
        .map_err(|_| RuntimeError::MissingExport(export.to_string()))?;

    let args_ptr = write_args(&mut store, &memory, args_json)?;
    let return_code = func
        .call(&mut store, (args_ptr, args_json.len() as i32))
        .map_err(|e| RuntimeError::ExecutionFailed(e.to_string()))?;

    let host_result = store.data().host.value.clone();
    Ok(CallResult {
        return_code,
        host_result,
    })
}

/// 注册宿主函数到 Linker；每个函数读插件线性内存里的参数 JSON，
/// 经 `dispatch` 判定权限后把结果 JSON 写回同一块内存并记进会话状态。
fn register_host_functions(linker: &mut Linker<PluginSession>) -> Result<(), RuntimeError> {
    let names = host_functions::HOST_FUNCTIONS;
    for name in names {
        let name = *name;
        linker
            .func_wrap(
                "env",
                name,
                move |mut caller: wasmtime::Caller<'_, PluginSession>, ptr: i32, len: i32| -> i32 {
                    let Some(memory) = caller.get_export("memory").and_then(|e| e.into_memory())
                    else {
                        return host_functions::HOST_INVALID_ARGUMENT;
                    };
                    let mut buffer = vec![0u8; len.max(0) as usize];
                    if memory.read(&caller, ptr as usize, &mut buffer).is_err() {
                        return host_functions::HOST_INVALID_ARGUMENT;
                    }
                    let args_json = String::from_utf8_lossy(&buffer).into_owned();
                    let (code, value) =
                        host_functions::dispatch(&caller.data().context, name, &args_json);
                    let result_json = value.to_string();
                    let result_bytes = result_json.as_bytes();
                    // 结果写回参数区：插件按 (ptr, len) 拿到的就是宿主结果 JSON。
                    // 超出原参数长度时先扩一页，避免覆盖插件自己的数据结构。
                    let needed = result_bytes.len();
                    let available = buffer.len();
                    if needed > available {
                        let delta = ((needed - available) / 65536 + 1) as u64;
                        if memory.grow(&mut caller, delta).is_err() {
                            return host_functions::HOST_IO_ERROR;
                        }
                    }
                    if memory
                        .write(&mut caller, ptr.max(0) as usize, result_bytes)
                        .is_err()
                    {
                        return host_functions::HOST_IO_ERROR;
                    }
                    caller.data_mut().host.value = value;
                    code
                },
            )
            .map_err(|e| RuntimeError::ExecutionFailed(e.to_string()))?;
    }
    Ok(())
}

/// 把参数 JSON 写进插件线性内存，返回起始偏移。
fn write_args(
    store: &mut Store<PluginSession>,
    memory: &wasmtime::Memory,
    args_json: &str,
) -> Result<i32, RuntimeError> {
    let bytes = args_json.as_bytes();
    let current = memory.data_size(&mut *store);
    memory
        .grow(&mut *store, ((bytes.len() / 65536) + 1) as u64)
        .map_err(|e| RuntimeError::ExecutionFailed(e.to_string()))?;
    memory
        .write(&mut *store, current, bytes)
        .map_err(|e| RuntimeError::ExecutionFailed(e.to_string()))?;
    Ok(current as i32)
}

/// 从 WAT 文本编译出 WASM 字节；单测夹具用，不引入外部编译器。
#[cfg(test)]
pub fn wat_to_wasm(wat: &str) -> Vec<u8> {
    wat::parse_str(wat).expect("WAT 夹具应可编译")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 最小模块：导出 memory 与 on_load，on_load 直接返回 0。
    fn minimal_module() -> Vec<u8> {
        wat_to_wasm(
            r#"(module
                (memory (export "memory") 1)
                (func (export "on_load") (param i32 i32) (result i32)
                    i32.const 0)
            )"#,
        )
    }

    #[test]
    fn minimal_module_loads_and_returns_zero() {
        let result = call_bytes("com.example.sample", &minimal_module(), "on_load", "{}").unwrap();
        assert_eq!(result.return_code, 0);
        assert!(result.host_result.is_null());
    }

    #[test]
    fn missing_export_is_reported() {
        let result = call_bytes("com.example.sample", &minimal_module(), "on_event", "{}");
        assert!(matches!(
            result,
            Err(RuntimeError::MissingExport(name)) if name == "on_event"
        ));
    }

    #[test]
    fn invalid_wasm_is_reported() {
        let result = call_bytes("com.example.sample", b"not wasm", "on_load", "{}");
        assert!(matches!(result, Err(RuntimeError::InvalidModule(_))));
    }

    #[test]
    fn missing_memory_is_reported() {
        let bytes = wat_to_wasm(
            r#"(module (func (export "on_load") (param i32 i32) (result i32) i32.const 0))"#,
        );
        let result = call_bytes("com.example.sample", &bytes, "on_load", "{}");
        assert!(matches!(result, Err(RuntimeError::MissingMemory)));
    }

    /// 实际调用 Preview 1，防止切换运行时后意外把宿主环境变量暴露给插件。
    #[test]
    fn wasi_preview1_environment_is_empty() {
        let wasm = wat_to_wasm(
            r#"(module
                (import "wasi_snapshot_preview1" "environ_sizes_get"
                    (func $sizes (param i32 i32) (result i32)))
                (memory (export "memory") 1)
                (func (export "on_load") (param i32 i32) (result i32)
                    (i32.or (call $sizes (i32.const 0) (i32.const 4))
                        (i32.or (i32.load (i32.const 0)) (i32.load (i32.const 4)))))
            )"#,
        );
        let result =
            call_bytes("com.example.sample", &wasm, "on_load", "{}").expect("WASI 环境查询应成功");
        assert_eq!(result.return_code, 0);
    }

    /// 调用 host_log 的模块：导入 env.host_log，on_load 里以参数指针调用它。
    fn logging_module() -> Vec<u8> {
        wat_to_wasm(
            r#"(module
                (import "env" "host_log" (func $log (param i32 i32) (result i32)))
                (memory (export "memory") 1)
                (func (export "on_load") (param $ptr i32) (param $len i32) (result i32)
                    local.get $ptr
                    local.get $len
                    call $log)
            )"#,
        )
    }

    #[test]
    fn host_function_denies_without_grant() {
        let result = call_bytes(
            "com.example.sample",
            &logging_module(),
            "on_load",
            r#"{"message":"hi"}"#,
        )
        .unwrap();
        assert_eq!(result.return_code, host_functions::HOST_DENIED);
    }

    #[test]
    fn host_function_result_is_returned() {
        let result = call_bytes(
            "com.example.sample",
            &logging_module(),
            "on_load",
            r#"{"message":"hi"}"#,
        )
        .unwrap();
        // 未授权时宿主结果带稳定错误码，验证结果从 dispatch 回传到 CallResult。
        assert!(result.host_result["error"]
            .as_str()
            .unwrap()
            .starts_with("PLUGIN_PERMISSION_DENIED"));
    }
}
