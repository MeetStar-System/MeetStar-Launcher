# 示例插件

本目录的 Rust 源码是 `wasm32-wasip1` 插件的写法示例，导出 `on_load` /
`on_event` / `on_command`，经 `env.host_*` 调用宿主能力。

构建：

```bash
rustup target add wasm32-wasip1   # 本机未安装时；该命令需联网
cargo build --target wasm32-wasip1 --release --manifest-path scripts/example-plugin/Cargo.toml
node scripts/build-example-plugin.mjs   # 不依赖目标平台，直接产出同名二进制与 .mslplugin
```

产物 `plugin.wasm` 与 `manifest.json` 打包为 zip 即 `.mslplugin`。
