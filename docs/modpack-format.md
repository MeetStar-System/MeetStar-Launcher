# MeetStar 社区整合包规范 v1 / v2

扩展名 `.mslmodpack`，UTF-8 JSON 文件。交换格式独立于启动器内部配置，第三方工具可生成和读取。

```json
{
  "format": "meetstar.modpack",
  "formatVersion": 1,
  "gameId": "hoi4",
  "name": "示例整合包",
  "mods": [
    { "source": "steam", "id": "123456789" },
    { "source": "paradox", "id": "12345" },
    { "source": "local", "id": "msl_local_example.mod" }
  ]
}
```

`mods` 数组顺序即启用顺序。`steam` 为 Steam Workshop 发布文件 ID，`paradox` 为 Paradox Mods 条目 ID（无前导零的正十进制字符串，范围为 1 至 18446744073709551615）。`local` 为游戏用户目录 `mod/` 下的描述文件名，扩展名 `.mod`，最多 255 个 UTF-8 字节，禁止路径分隔符、控制字符、Windows 保留文件名与尾部空白或点。名称为 1–100 个 Unicode 字符，首尾无空白、无控制字符；最多 2000 个互异条目（来源与 ID 组合），文件上限 2 MiB。未知版本、游戏、来源或重复条目拒绝导入。同名整合包拒绝覆盖（ASCII 大小写不敏感）。读取器忽略未知字段，新增具有行为影响的字段需提升格式版本。

v1 为引用清单：不包含模组内容、账号信息、绝对路径或 DLC。接收者通过平台安装模组；本地引用需安装具有相同描述文件名的模组。启动器保留未安装的引用，并在启动前阻止缺失模组。平台内容更新由平台管理，v1 不锁定具体内容版本。

## v2：内容锁定清单

锁定整合包导出时使用 `formatVersion: 2`，保留 v1 的全部基础字段，增加顶层 `lockAlgorithm: "meetstar-content-sha256-v1"`，每个 `mods` 条目新增必填 `sha256`（64 位小写十六进制）。例如：

```json
{
  "format": "meetstar.modpack",
  "formatVersion": 2,
  "gameId": "hoi4",
  "name": "锁定示例",
  "mods": [
    { "source": "steam", "id": "123456789", "sha256": "0000000000000000000000000000000000000000000000000000000000000000" }
  ],
  "lockAlgorithm": "meetstar-content-sha256-v1"
}
```

示例哈希为占位值。算法对每个模组构建两元素 JSON 数组 `[effectiveDescriptor, inventory]`：`effectiveDescriptor` 为有效描述文件 UTF-8 文本，去除开头 BOM 和顶层 `path`、`archive`、`remote_file_id` 标量赋值的原文区段；其余字符保留。`inventory` 为游戏内容根下普通文件的对象映射，键为 `/` 分隔的原始相对路径，按 UTF-8 字节字典序排列，值为 `{ "bytes": <字节长度>, "sha256": "<文件SHA-256>" }`，字段顺序固定为 bytes 后 sha256。JSON 使用 UTF-8、最小转义、无缩进与换行；整个数组字节执行 SHA-256。目录项自身不参与哈希，ZIP 按解压后的文件内容计算。

v2 导入保存锁定要求。对应快照缺失或内容校验失败时拒绝启动；用户取得对应模组内容后可执行「锁定当前内容」恢复匹配的快照。普通未锁定整合包继续导出 v1。v2 仍不携带模组文件、账号或绝对路径。

## 安装约定

本地目录或 ZIP 需要根目录的 `descriptor.mod`，ZIP 也支持单层包装目录。安装使用 `msl_local_<名称>.mod` 与 `mod/msl_local_<名称>/`；名称由用户指定或采用所选目录/ZIP 的名称。Paradox 模组使用 ID 关联，生成 `msl_paradox_<ID>.mod`，扫描时识别为 `paradox:<ID>`。安装拒绝覆盖、符号链接、非法文件名、ZIP 路径穿越及超出上限的内容（4 GiB、100000 文件与目录、64 层）。


HOI4 与 EU4 的 gameId 分别为 `hoi4` 与 `eu4`。两者均支持本地 .mod 引用。导入时校验目标游戏，拒绝跨游戏导入。

都市天际线一代使用 cities_skylines。builtin 为内置插件目录标识，local 为用户插件目录名，steam 为工坊条目 ID。切换时按集合启停，包括内置插件，列表顺序仅用于展示。游戏按已安装目录加载插件。

群星的 gameId 为 `stellaris`，使用与 HOI4 相同的来源和描述文件引用约定。界面译名不写入清单。
