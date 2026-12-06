//! 示例 WASI 插件：三个导出函数都返回 0，宿主函数以 ABI 约定声明。

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn host_log(ptr: i32, len: i32) -> i32;
    fn host_bus_publish(ptr: i32, len: i32) -> i32;
    fn host_file_read(ptr: i32, len: i32) -> i32;
}

/// 安装完成时调用；返回值 0 表示成功。
#[no_mangle]
pub extern "C" fn on_load(_ptr: i32, _len: i32) -> i32 { 0 }

/// 收到订阅事件时调用；参数 JSON 含 topic / source / payload。
#[no_mangle]
pub extern "C" fn on_event(_ptr: i32, _len: i32) -> i32 { 0 }

/// 前端 plugin_invoke 调用 on_command 时进入这里。
#[no_mangle]
pub extern "C" fn on_command(ptr: i32, len: i32) -> i32 {
    unsafe { host_bus_publish(ptr, len) }
}
