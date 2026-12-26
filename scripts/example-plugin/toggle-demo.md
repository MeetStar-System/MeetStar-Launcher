# 插件启停示例

此插件只订阅 `appearance.changed` 并写运行日志，不联网，不读剪贴板，也不申请文件访问权限。示例源码在 [`build-example-plugin.mjs` 的 `writeToggleDemo`](../build-example-plugin.mjs)。该函数直接生成 WASM 和插件包，不需要 Rust 或额外依赖。

在仓库根目录打包：

```bash
node scripts/build-example-plugin.mjs --toggle-demo
```

产物：`out/toggle-demo.mslplugin`。

1. 在「设置 → 插件」安装此包，勾选「订阅事件」和「写入日志」。安装后开关默认打开。
2. 在「设置 → 外观」改变主题，再到「设置 → 运行日志」筛选 `toggle-demo: appearance.changed`。日志级别须允许 INFO。每次成功改变主题会收到一条新日志。
3. 回到插件页，点击「调用导出函数」，保留默认的 `on_command` 和 `{}`，执行后可看到返回码 `0`、`hostResult.ok: true`，日志中也会出现 `toggle-demo: on_command`。
4. 关闭插件开关。调用按钮不可用；再改变主题，运行日志不会新增此插件的事件记录。重启启动器，开关仍应关闭。
5. 重新启用，重复第 2、3 步，事件和手动调用均应恢复，无需重新授权。

`on_load` 不执行操作；停用不会删除文件、授权或既有日志。
