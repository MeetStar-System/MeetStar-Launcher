# 开发文档

本文是项目结构、架构边界与行为契约的权威说明。面向仓库开发者；用户侧的安装与构建看 `README.md`。
变更工作流、代码风格、注释规范见根 `AGENTS.md`；分阶段实施步骤见 `docs/plugin-system-plan.md`。

## 架构与边界

游戏版本来自实例安装目录。宿主按描述文件的数字段和末尾通配符判断声明兼容性，模组清单返回 gameVersion 和 compatibility（match、mismatch、unknown）。启动检查的 incompatible 记录当前启用配置中的声明冲突数量，由用户决定是否继续。工坊提交由宿主统一排队，Steam 负责传输。模组密度由外观配置管理，主题预设复用已有外观字段。

诊断和实例管理由宿主维护。domain/diagnostics.rs 按实例合并只读请求，commands/diagnostics.rs 负责授权目录和报告保存。调试浮窗和错误通知共用诊断视图。默认不扫描深层依赖，不执行内存优化。domain/instances.rs 管理实例 ID、分组和迁移，复用 Library 锁，游戏配置、模组和存档在未验证独立路径时保持共享。

Windows 的 domain/memory.rs 负责采样和互斥。主进程通过系统授权启动同一程序的独立入口，入口只接受单个固定参数 --msl-optimize-memory，在窗口和插件初始化前依次请求收缩工作集、回写修改页和清空待机列表，首个失败即退出。

启动统一经过只读轻量检查。宿主在库锁内确认条目与共用设置，释放锁后检查可执行文件、进程和当前启用配置。指定模组包沿用启动命令的依赖、快照及写入守卫，避免二次扫描。深度文件冲突分析由用户在模组页发起。

调试模式由 App 控制。DebugPanel 与主内容并列挂载，停靠入口通过 Portal 放入侧栏。最大化隔离底页交互，保留路由和组件状态。浮窗位置限当前会话。调试页复用日志订阅和游戏设置接口，设置页保留总开关与日志文件管理。

模组批量操作复用单项命令。每次写入后重新读取启用顺序，遇到失败停止队列，保留未完成项。删除与退订分别确认，清单按模组 ID 去重。

Windows 启用 accounts 时，主进程串行派发工坊查询、订阅变更、成就查询和绑定取票。每次请求启动当前 EXE 的独立工作进程，进入 Tauri 单实例逻辑前通过匿名管道接收一项操作，释放 Steamworks 后退出。绑定票据仅通过管道返回。超时只结束本次工作进程。游戏启动、进程跟踪和本地清单读取仍由主进程处理。

首次使用时前端先调用 `startup_preview`，宿主只显示主窗口。加载动画结束后显示首页骨架并询问是否同意《启动器使用协议》。用户可在确认弹窗或「设置 → 关于」打开全文。关闭全文返回原页面，关闭确认弹窗或拒绝会退出桌面应用。用户同意后才调用 `startup_begin` 初始化游戏库、下载器和插件，随后读取首页数据、恢复登录并显示渠道提示。阅读不占用初始化超时。登录与注册分别勾选 MSL 登录与账号使用协议和 Paradox 用户协议。账户抽屉打开时预读平台协议，同一次打开复用请求。文档列表仅选取 EULA，缺少正文或读取失败时可重试，提交保持禁用。阅读协议不会自动勾选。表单提交时在本机记录两项确认，缺少任一记录时跳过账号缓存和自动登录。前端在 localStorage 中使用 `msl.consent.launcher`、`msl.consent.account` 和 `msl.consent.paradox`。平台接口未提供文档版本，最后一项记录本地确认流程版本。更新正文时同步更新 `src/app/consent.ts` 对应版本。两种语言共享版本，写入失败时仅当前会话生效。

游戏主页的「设置」打开 `pages/home/GamePreferencesView.tsx`，与主页和模组管理互斥。返回键或 Esc 回到该游戏主页，菜单展开时 Esc 先关闭菜单。全局「设置 → 游戏」仅管理扫描。选择后自动保存，文本在失焦或回车时提交。宿主按游戏读取安装目录的 settings-layout.json 和当前来源的 pdx_settings.txt，仅修改双方已有字段。共用模式在游戏停止时核对快照、备份并原子替换。
「设置 → 启动器」统一选择游戏设置、模组顺序与 DLC 来源。Library 串行处理切换、配置写入和启动。独立模式读取 MSL 副本，模组内容仍从安装位置读取。当前所有游戏均未验证独立启动，副本只读，普通启动、按包启动和应用配置均返回 `GAME_CONFIG_UNVERIFIED:`。切回共用恢复官方目录，保留副本。

主窗口交接后，前端通过 `window_tray_setup` 传入本地化菜单文案并监听 Tauri 的 `tauri://close-requested`。询问关闭方式时，前端调用 `window_show_for_close` 恢复并激活主窗口，重复请求时保留选择并再次晃动弹窗。宿主 `tray.rs` 管理托盘和恢复入口，`window_finish_close` 仅在托盘存在时允许隐藏，退出时结束进程。托盘不可用时前端提供取消和退出。

主窗口创建后、显示前由 `domain/window_placement.rs` 恢复 `window-placement.json` 记录的位置、大小与最大化状态。移动和缩放事件只更新内存记录，最小化与隐藏时跳过；退出时原子落盘。坐标与尺寸按物理像素保存并附带保存时的缩放因子，恢复时按当前缩放换算。记录与所有显示器都没有至少 64 逻辑像素的重叠时，尺寸夹到主屏范围并居中。文件缺席、损坏或数值越界回落 `tauri.conf.json` 的默认摆放，不阻止启动。

Steam 横幅缓存最多保留 32 项和 32 MiB 图片数据，优先淘汰最久未访问的条目。缺图记录 60 秒后重查。Windows 进入后台时尝试将已有横幅缩至 8 MiB，锁忙时跳过。

Windows 主窗口隐藏或最小化时请求 WebView2 降低内存目标，恢复后切回正常目标，后台任务继续运行。

品牌首页和游戏主页的 Steam 公告首次打开时收起，显示游戏图标和最新标题。两处共用 localStorage 的 `meetstar.newsExpanded`，切换页面和重启后恢复上次的展开或收起状态。点击右侧加号展开，点击减号收起，展开后点击配图或公告标题打开原文。品牌首页按游戏汇总 Steam 官方公告，按最新公告时间排序，默认显示最近成功启动且仍在库中的游戏。该游戏无公告或没有启动记录时显示最新公告。收起和展开时均可用滚轮切换游戏，展开后还支持横滑、左右按钮、底部分页和方向键翻阅。最新公告在七天内发布且未打开时显示圆点。打开原文成功后，前端在 localStorage 的 meetstar.readNews 中保留最近 100 条不同公告的 gid。游戏主页只展示当前游戏的公告。宿主从游戏库匹配可执行路径，在库锁外解析 Steam 清单、请求公告和下载图片。按 AppID 在内存缓存 30 分钟，刷新失败时沿用旧内容。前端切换游戏后丢弃旧响应，资讯加载独立于游戏启动。品牌首页的最近游玩卡片从成功启动记录中筛选仍在游戏库的条目，在启动记录中选择游戏会切换卡片和续玩目标，点击卡片才会启动游戏。切换选择保留原有记录顺序。

游戏主页的「游戏」采用设置页的左侧菜单，默认展示游戏信息，按支持情况列出存档、DLC 和模组。侧栏切换游戏时保留当前管理分组或游戏设置，目标游戏不支持时回到游戏信息，未保存的编辑仍需确认离开。游戏信息按 MSL 会话汇总时长与启动次数，按当前配置引用统计启用模组，游玩记录默认收起。「设置」直接进入当前游戏的设置页。启动交接后，前端订阅运行状态再读取快照。Rust 的 `domain/runtime.rs` 每两秒检测 Steam，定时匹配外部游戏并响应进程登记、退出与游戏库变化。订阅者只发送唤醒信号，后台线程在库锁外发布变化，宿主退出时停止。前端负责翻译、显示和撤销提醒。

`domain/sessions.rs` 记录 MSL 直接启动的进程，按游戏条目名称归档。启动两秒后仍在运行时可自动隐藏到托盘，最后一个进程退出时只恢复自动隐藏的窗口。Windows 启用 accounts 时，退出后由独立 Steam 工作进程按游戏、登录用户和解锁时间读取本次成就。其他平台保留本地计时。

domain/launch_tasks.rs 按规范路径排重并串行准备启动，commands/app.rs 复用检查、内存优化和启动服务。游戏进程创建后释放队列，等待线程按任务 ID 结算。关闭启动器保留游戏进程。domain/processes.rs 每两秒在库锁外匹配进程完整路径。外部游戏只参与运行状态和重复启动保护，不写会话或退出诊断。

宿主是单 crate（`src-tauri/`）。分层自上而下：

| 层 | 目录 | 职责 |
|---|---|---|
| 入口 | `src/main.rs`、`src/lib.rs` | `main.rs` 调 `lib::run()`；`lib.rs` 装配 Builder、插件、托管状态、command 注册表、初始状态 |
| 命令 | `src/commands/` | 前端唯一调用面，Tauri command 按业务域分文件；外观归一化守卫在 `normalize.rs` |
| 领域 | `src/domain/` | 业务状态与操作，按业务域分文件；库状态权威在 `domain/library.rs` 的 `Library`（`Mutex` 保护） |
| 基础设施 | `src/bus/`、`src/logging/`、`src/plugins/`、`src/second_instance.rs` | 事件总线、日志、WASM 插件运行时、单实例与外部打开队列 |
| 数据形状 | `src/models.rs` | serde camelCase 结构，被各层共享 |

依赖方向单向向下：`commands/` → `domain/` → `bus/` `logging/`；`bus/` 通过 `bridge.rs` 把事件推给前端，`plugins/` 经 `bus/` 订阅与发布事件并经 `logging/` 写日志。领域服务改状态后调用 `bus::publish`，总线先在锁内取订阅者快照、锁外分发到 Rust 订阅者（含插件订阅者），再推给前端。前端只做布局与渲染，经 command 拉取初始数据、经事件订阅刷新。

主窗口由 `startup.rs` 在后台线程发起创建。已同意使用说明时，主 WebView 绘制加载页后直接调用 `startup_begin` 显示窗口，宿主初始化游戏库、下载器和插件。服务就绪后才挂载应用内容，首屏提交后调用 `startup_ready`，同一窗口撤下加载页并显示渠道提示。普通启动只恢复所选游戏，未选择游戏时显示欢迎首页。分区与返回栈只保留到本次会话结束。文件关联请求在交接后由插件分区接管。冷启动参数 `--splash-duration-ms 3000` 从网页加载页显示起算最短展示时间，支持空格或等号赋值，默认 500 毫秒，传入 0 可取消最短展示时间。首屏超时为 30 秒，首屏就绪后的额外等待不计入超时。启动失败时宿主使用系统对话框提示并退出。

在 Windows 和 macOS 分别验证网页加载页、加载中关闭、首屏超时、文件关联与首页入场。

账户协议、数据形状、处理器与业务错误码位于宿主的 `src-tauri/src/domain/account/`。命令层的 `commands/account.rs` 负责方法名校验与 IPC 转发。真实端点、客户端参数和响应字段映射由宿主构建脚本读取。禁用 `accounts` 时返回 `ACCOUNT_UNAVAILABLE`。启用 `accounts` 的开发构建缺少全部配置时返回 `ACCOUNT_NOT_CONFIGURED`，账户入口按错误码区分未包含模块与缺少账户协议配置。启用 `accounts` 的发布构建需要完整配置。

任务中心先订阅下载器和模组事件，再读取两类快照。进度按任务 ID 合并，250 毫秒内最多刷新一次，终态立即校准。Rust 根据页面关注的游戏解析目录，使用系统文件事件和缺失目录探测，监听失败时降级为元数据检查。前端不传目录，离开页面或重新加载时释放监听。

下载器边界：异步分段下载内核在子模块仓 `MeetStar-Launcher.Downloader/`（顶层 `Cargo.toml` + `src/*.rs`）。主仓只保留 `commands/downloader.rs` 的 `downloader_invoke` 装配位与 `src-tauri/downloader-bridge/` 装配壳（path 依赖），受 `downloader` feature 门（默认开启）保护。子模块缺席时 `cargo build --no-default-features` 照常构建，`downloader_invoke` 返回 `DOWNLOADER_UNAVAILABLE`，界面按「下载器不可用」降级。下载器事件经装配壳的 `AppHandle::emit` 直发，载荷是 camelCase 业务对象，不经 `bus/` 的 `Event` 包装。

平台边界：仅 Windows 与 macOS。`domain/config.rs`、`domain/steam.rs`、`commands/appearance.rs` 的其他目标直接 `compile_error!`。用户输入视为不可信，路径与参数在进入领域服务前校验绝对路径、存在性与上限。

游戏设置边界：domain/mods/game_options.rs 按适配器读取安装目录中的 DLC 描述文件或都市天际线内置项。宿主在游戏库锁内复核修订，仅更新 disabled_dlcs 或内置 CGSF 键，保留模组和其他字段。DLC 开关即时保存，下次启动生效。连续操作按宿主返回的修订串行写入，同一项只保留最后选择。写入失败时恢复到最近一次确认的状态并显示错误。都市天际线内置选项仍在点击应用后写入。

存档服务支持 HOI4、EU4、Stellaris 和都市天际线一代。游戏级存档库可指定独立扫描目录，备份存放于 MSL 数据目录。导入和恢复创建新文件，目录内操作接受文件名和扫描修订。群星另接受一层战役目录下的相对名称，备份和恢复保留战役目录，拒绝链接和越界路径。EU4 文本和压缩档及群星压缩档按可识别的元数据展示详情。Windows Steam 版 HOI4 1.20.2.1 支持续玩游戏记录的本地档。目标来自游戏生成的 `continue_game.json`，宿主启动前复核目标并附加 `--continuelastsave`。自定义扫描目录或自定义启动参数启用时隐藏续玩入口。Steam 云端内容由 Steam 提供。

都市天际线一代默认扫描 Windows 的 `%LOCALAPPDATA%\Colossal Order\Cities_Skylines\Saves` 或 macOS 的 `~/Library/Application Support/Colossal Order/Cities_Skylines/Saves`。宿主检查 `.crp` 包目录中是否存在有效范围内的存档条目，列表展示文件名、修改时间和大小。Windows 从 Steam 当前账户的 `userdata/<accountId>/255710/remote` 读取云缓存，支持复制到本地和导出。Steam 负责同步，MSL 对缓存只读。macOS 提供本地存档管理。

外观边界：`Library.appearance` 是外观唯一权威，`commands/normalize.rs` 是写入唯一归一化入口，持久化到 `appearance.json`。前端经 `get_appearance` / `save_appearance` 与 `appearance.changed` 订阅取得外观，不另建设置语义缓存。

背景档位使用 `none`、`grid` 和 `image`，分别对应「透明」、「无」和「图片」。为兼容已保存的配置，「无」继续使用 `grid`，显示主题底色。前端壁纸文件存入本机 IndexedDB，`wallpaperPath` 为空也可使用图片档。材质仅作用于应用内背景和界面面板，壁纸模糊滑块在材质自带的模糊量上累加。图片档的自定义壁纸在应用页面间持续显示。

设置、游戏库和任务中心的标题栏与侧栏底色默认 60%。「无」档固定使用该浓度，其他背景档读取 `backgroundOpacity`。「透明」档下，设置、游戏库和任务中心的主内容区画布底色也读取该值，模组页不叠加固定遮罩。「无」和「图片」档下，这三个页面叠加 80% 的画布底色，模组页叠加 70% 的面板底色。游戏库封面使用 90% 不透明度。亚克力和毛玻璃材质下，设置卡片底色不透明度分别为 12% 和 18%，背景模糊半径取材质默认值的四分之一。账户抽屉底色使用不透明的 `--pane-solid`，不随材质或背景浓度变化。实体材质保留不透明卡片。任务中心使用分隔线区分任务行。窗口顶部保留透明拖动区和右上角按钮，首页一言位于按钮区下方。

从「透明」切换到「无」或「图片」时，窗口先绘制不透明画布，再保存设置并由宿主清除系统模糊。

透明档的 `showGameArtworkInTransparent` 默认关闭。开启后，选中游戏时用 `backgroundOpacity` 控制背景图与黑色遮罩所在图层的不透明度。图片范围限于主内容区，随侧栏宽度裁切。欢迎页或缺图时仍由该数值控制画布底色。旧配置缺少此字段时按关闭处理。

「无」档的 `showGameArtworkInGrid` 默认关闭。开启后，选中游戏时游戏页在主内容区显示游戏背景图，标题栏和侧栏区域保留主题底色，游戏图使用固定遮罩。「无」档隐藏底色浓度滑杆，保留透明档已保存的设置值。设置、游戏库和任务中心三页只显示主题底色。

侧栏常驻首页入口，点击后清除当前游戏选择并回到启动器欢迎页。最近游戏从宿主的成功启动记录派生。游戏背景图只在对应游戏主页显示。模组管理保留当前游戏选择和自定义壁纸，顶部栏与侧栏沿用普通页面的透明度，内容区使用半透明主题底色和轻度模糊。Esc 返回上一个页面并恢复该历史条目的滚动位置；新页面从顶部开始，进入首页重置导航历史。整合包只管理模组选择和加载顺序。「全部模组」合并游戏引用、本机模组与 Steam 订阅。「已启用」按游戏加载顺序列出当前条目。标题旁的组合菜单可直接应用整合包、保存当前组合或停用全部。详情抽屉提供来源、目录、添加到整合包和移除操作。添加到已有整合包先打开编辑草稿，由用户保存。「添加模组」在主页与编辑器内打开同一个对话框，只保留创意工坊订阅与本地导入两条路径：工坊路径可浏览页签、按链接或编号查询订阅，编辑器内还可把查询结果或编号加入草稿；本地导入经原生选择器安装目录或 ZIP，可填本地标识或 Paradox Mods 编号。对话框不展示数据目录路径，目录配置在游戏设置页的模组目录中管理。「已启用」页签拖动排序或详情抽屉内调整顺序直接更新游戏配置，筛选期间和都市天际线禁用排序。保存当前组合生成独立草稿，启停与排序保留已保存的整合包。整合包页签按卡片列出方案，应用立即更新游戏配置，编辑器分栏显示可用模组和已选项。离开未保存的整合包编辑器前需确认。

设置页承载外观、启动器、游戏、插件、运行日志和关于分区。右侧内容独立滚动，页标题和左侧导航不随内容移动；窗口高度不足时，左侧导航可独立滚动以访问全部分区。窄窗口下设置控件换行，插件和运行日志可使用内容区的完整宽度。切换分区时，左侧选中底色滑到新选项，右侧在新内容入场前滚回顶部。选择下方分区时，旧内容向上滑出，新内容从下方滑入。选择上方分区时，滑动方向相反。系统启用减少动效时直接显示。设置页恢复上次手动选择的分区。外部插件包打开事件由应用导航层引导至插件分区，插件组件负责安装队列与确认流程。

设置页按功能分组，组内使用分隔线。外观分区通过预览图选择主题和窗口材质，下方依次是强调色、背景和首页文字。背景区直接提供图片操作和对应档位的控件。分区导航底色透明，当前选项使用强调色。验证时切换六个分区，检查深浅主题、窄窗口换行、图片与「无」切换和滚动复位。

钢铁雄心 IV、欧陆风云 IV 和群星共用 `domain/mods/paths.rs`。游戏设置页管理额外扫描目录和安装位置。默认 mod 目录保留注册文件。迁移仅处理当前安装位置直属、具有本地注册文件的模组内容，排除工坊、外部扫描条目、链接与共享引用。移动前显示清单并核对空间。目标卷暂存并校验完成后更新描述文件，最后提交路径配置。失败时撤销已发布的更改。Steam 订阅、整合包和 dlc_load.json 保持原样。

Mod 管理由 `domain/mods/` 负责本地模组扫描、安装、整合包持久化与启动配置，adapters.rs 按可执行文件注册游戏标识、Steam 应用、用户目录和分析能力。cs.rs 负责都市天际线一代的 IUserMod 扫描和 CGSF 配置。启用状态取自 userGameState.cgs，工坊插件与用户插件按集合匹配。内置选项由游戏设置单独管理，切换整合包和停用全部保留内置状态。游戏运行时禁止写入，备份为 userGameState.cgs.msl.bak。仅显示已识别的工坊插件，以免将资产当成模组。paradox.rs 负责 HOI4、EU4 与 Stellaris 的描述文件和加载配置。游戏库入口按宿主返回的能力显示，宿主对每次操作重新识别游戏。游戏库锁串行化模组安装、整合包写入和启动配置应用，前端经 command 获取列表并提交整合包编辑。社区清单交换与内部持久化分离；在线详情查询独立于游戏库锁，Windows accounts 构建通过账户模块的 Steamworks 会话查询和订阅条目，下载由 Steam 负责。模组页按游戏将搜索、来源和工坊查询条件存入前端 localStorage。待安装清单只在前端会话内保留选择，整合包编辑器只提取明确缺失的 Steam 引用。确认批量操作后先同步账号订阅，再逐项调用现有订阅命令。停止操作保留未处理项，用户显式订阅后更新订阅状态，本机可用性仍取自扫描。依赖图与文件冲突分析由宿主根据当前草稿及扫描内容计算，长时间文件读取在游戏库锁之外进行；前端只显示报告及提交用户选择的顺序。

整合包预检由 domain/mods 在库锁外读取已保存修订、任务及本机内容，返回前核对记录 ID 与修订号。预检只读，启动仍由游戏适配器复核。锁定包缺少快照时，锁定操作保留已校验的目标快照，只从本机补齐摘要匹配的缺失内容，整包目标哈希保持不变。模组首页按 HOI4 的 dlc_load.json 中 enabled_mods 展示当前顺序，窗口聚焦与页面可见时定时复查官启修改。选择整合包立即应用，停用全部须确认。二级整合包编辑器的切换和保存只影响草稿与修订，显式按包启动时仍应用所选顺序；HOI4 普通包共享本机内容，锁定包使用独立校验的快照，游戏设置与存档仍共享。

任务中心按任务 ID 合并模组任务与引擎快照，并按进行中、待处理和已完成展示。任务跨组时按任务 ID 衔接行位置。进行中的直链传输显示已下载字节、已知总量、百分比和传输速度。已完成记录收起进度条，保留任务操作。等待安装的模组列在待处理区，Steam 和 Paradox Mods 平台任务显示等待状态。

## 仓库结构

```
MeetStar-Launcher/
├─ README.md                        用户侧入口：安装、构建、发布、配置存储
├─ package.json                     根目录桌面与浏览器开发入口
├─ CONTRIBUTING.md                  贡献流程和本地检查
├─ CHANGELOG.md                     版本变更记录
├─ AGENTS.md                        项目规范与协作约束
├─ LICENSE                          主仓许可证（GPL-3.0-only）
├─ docs/                            开发文档，索引 docs/README.md
├─ scripts/                         封面烘焙、图标、文案辅助、示例插件与验证脚本
│  ├─ build-example-plugin.mjs      生成示例 WASM、测试夹具与启停演示包
│  └─ example-plugin/               wasm32-wasip1 示例插件源码
├─ MeetStar-Launcher.Frontend/      WebView 前端（React 19 + radix-ui）
│  ├─ browser-tests/                Playwright 浏览器回归测试
│  └─ src/
│     ├─ app/                       启动、窗口与首页窗口外观
│     ├─ account/                   头像地址与摘要计算
│     ├─ appearance/                主题、强调色与壁纸
│     ├─ games/                     封面、标题图、版本与选中游戏
│     ├─ api/                       IPC 桥接与数据获取
│     ├─ components/                跨页面组件与 ui/ 公共控件
│     ├─ pages/                     按业务域组织的视图
│     ├─ i18n/                      语言包与内容语言选择
│     ├─ assets/                    图片与图标资源
│     └─ styles/                    全局样式、令牌与公共控件样式
├─ MeetStar-Launcher.Downloader/    下载器子模块
└─ src-tauri/
   ├─ Cargo.toml
   ├─ tauri.conf.json
   ├─ tauri.windows.conf.json       Windows 打包覆盖：steam_api64.dll 资源映射到 exe 旁
   ├─ build.rs                      Tauri 构建、账户协议配置注入与 Steamworks DLL 内嵌
   ├─ native/steam_api64.dll        Steamworks redistributable（进版本库；内嵌与安装器共用的唯一来源）
   ├─ downloader-bridge/            下载器装配壳 crate（path 依赖）
   ├─ capabilities/default.json     主窗口权限清单
   ├─ covers/                       开发模式用 rust-embed 读取脚本生成的封面，发布版与网页共用 assets/covers/*.jpg
   ├─ tests/fixtures/               sample.mslplugin 插件端到端夹具
   └─ src/
      ├─ main.rs                    入口
      ├─ lib.rs                     装配
      ├─ startup.rs                 主窗口创建与网页加载阶段
      ├─ models.rs                  数据形状
      ├─ commands/                  命令层（目录=技术层，文件=业务域）
      │  ├─ mod.rs
      │  ├─ saves.rs                 game_saves / game_saves_batch / game_resume_target
      │  ├─ app.rs                   list_apps / save_app / remove_app / scan_games / launch_app / running_apps / app_version / game_preferences
      │  ├─ appearance.rs            get_appearance / save_appearance / toggle_theme / set_locale / set_selected_game / record_launch / config_path / open_config_folder
      │  ├─ media.rs                 artwork_get / cover_get / avatar_resolve / image_read / steam_news / steam_news_open / project_open / paradox_agreement
      │  ├─ dialogs.rs               dialog_pick_executable / dialog_pick_folder / dialog_pick_image / dialog_pick_wallpaper / dialog_pick_plugin
      │  ├─ modules.rs               modules_list
      │  ├─ mods.rs                  模组扫描、导入、在线来源与整合包命令
      │  ├─ workshop.rs              工坊依赖预览、订阅批次和中断核对
      │  ├─ account.rs               account_invoke 装配位 + ACCOUNT_METHODS 表
      │  ├─ downloader.rs            downloader_invoke 装配位 + DOWNLOAD_METHODS 表
      │  ├─ logs.rs                  log_read
      │  ├─ plugins.rs               plugin_install_prepare / plugin_install_confirm / plugin_install_reject / plugin_list / plugin_uninstall / plugin_invoke
      │  └─ normalize.rs             外观归一化守卫与单测
      ├─ domain/                     领域服务（目录=技术层，文件=业务域）
      │  ├─ mod.rs
      │  ├─ account/                 账户服务、协议与会话存储，workshop.rs 封装 Windows SteamUGC 查询，steam_worker.rs 隔离 Steamworks 进程
      │  ├─ diagnostics.rs           本地只读检查与报告
      │  ├─ instances.rs             实例标识和迁移
      │  ├─ launch_tasks.rs          启动队列、阶段快照和退出诊断
      │  ├─ processes.rs             外部进程路径探测
      │  ├─ memory.rs                Windows 内存采样、授权和三步优化
      │  ├─ library.rs               库状态权威
      │  ├─ config.rs                配置持久化
      │  ├─ sessions.rs              游戏会话计时与成就归档
      │  ├─ runtime.rs               Steam 检测、游戏运行快照与提醒去重
      │  ├─ launcher.rs              进程启动
      │  ├─ detection.rs             Paradox 探测
      │  ├─ steam.rs                 Steam 库读取
      │  ├─ mods/                    Mod 管理与整合包服务
      │  │  ├─ update.rs             清单更新预览和修订校验
      │  │  ├─ events.rs             HOI4、EU4 事件及任务定义索引与重复定位
      │  │  ├─ preflight.rs          已保存整合包的只读内容预检
      │  │  ├─ mod.rs                整合包持久化、扫描和启动编排
      │  │  ├─ descriptor.rs         模组描述文件解析
      │  │  ├─ import.rs             本地目录与 ZIP 模组安装
      │  │  ├─ manifest.rs           社区整合包交换格式
      │  │  ├─ analysis.rs           依赖图和覆盖风险报告
      │  │  ├─ content.rs            有界目录/ZIP 内容读取与 SHA-256
      │  │  ├─ revisions.rs          整合包修订与内容快照
      │  │  ├─ tasks.rs              下载任务与模组安装关联
      │  │  ├─ online.rs             在线平台详情与页面入口
      │  │  ├─ cs.rs                 都市天际线插件扫描与启停
      │  │  ├─ cgsf.rs               游戏设置文件读写
      │  │  ├─ dotnet.rs             IUserMod 元数据识别
      │  │  ├─ files.rs              模组文件定位与本地操作
      │  │  ├─ adapters.rs           游戏识别、存储标识与功能范围
      │  │  └─ paradox.rs            HOI4、EU4、Stellaris 本地与创意工坊适配、加载配置
      │  ├─ covers.rs                封面
      │  ├─ mods/paths.rs 和 mods/paths/migration.rs   额外扫描来源、安装位置和本地模组迁移
      │  ├─ mods/game_config.rs      游戏配置来源切换、快照和独立模式守卫
      │  ├─ saves.rs                 存档目录、备份与继续目标
      │  ├─ preferences.rs           官启游戏设置读取、校验和写入
      │  ├─ news.rs                  Steam 公告、配图缓存与原文跳转
      │  ├─ artwork.rs               hero 图
      │  ├─ avatar.rs                头像
      │  ├─ dialogs.rs               原生对话框
      │  ├─ window_effects.rs        透明档系统模糊材质
      │  └─ window_placement.rs      主窗口位置、大小与最大化记忆
      ├─ bus/                        事件总线
      │  ├─ mod.rs                   EventBus + publish + 单测
      │  ├─ event.rs                 Event 类型与主题常量
      │  ├─ subscriber.rs            Subscriber trait 与注册表
      │  └─ bridge.rs                前端 emit 桥接
      ├─ logging/                    日志
      │  ├─ mod.rs                   初始化、宏、flush、单测
      │  ├─ archive.rs               跨日归档、保留策略与日志文件管理
      │  ├─ appender.rs              落盘与轮转
      │  └─ bridge.rs                log crate 全局 backend
      └─ plugins/                    WASM 插件系统
         ├─ mod.rs                   预览与已安装形状
         ├─ service.rs               两段式安装编排与稳定错误码
         ├─ manifest.rs              清单解析与校验
         ├─ package.rs               .mslplugin 容器解包
         ├─ permission.rs            权限常量、授权表、判定
         ├─ dependency.rs            semver 区间、DAG 拓扑序、环与冲突检测
         ├─ registry.rs              已安装插件与授权表持久化
         ├─ fs_path.rs               文件访问请求的路径解析
         ├─ fs_access.rs             私有目录外读写的授权判定
         ├─ session.rs               WASM 调用会话：宿主上下文与 WASI 状态
         ├─ runtime.rs               WASI linker、宿主函数结果回传与 epoch 中断
         ├─ host_functions.rs        受控宿主能力（联网、粘贴板、文件、总线、日志）
         └─ subscription.rs          插件总线订阅者与 on_event 分发
   ├─ tray.rs                     托盘菜单、隐藏与退出
   └─ second_instance.rs          单实例接管、外部打开插件包的路径队列
```

前端由 `src/main.tsx` 挂载。`App.tsx` 管理导航、宿主事件订阅和跨页面状态，`app/` 放启动与窗口行为。`api/` 负责 IPC 桥接与数据获取。`account/`、`appearance/` 和 `games/` 提供跨视图使用的领域函数。

`pages/` 按 `home/`、`library/`、`mods/`、`downloads/`、`settings/`、`account/` 划分。首页展示组件及专用文案逻辑归 `pages/home/`。设置页的日志视图和关于页吉祥物分别归 `pages/settings/logs/` 和 `pages/settings/about/`。跨页面组件放在 `components/`，公共控件放在 `components/ui/`。专用样式和测试紧邻实现，公共控件样式与全局令牌归 `styles/`。动效统一经 `motion.ts` 调用。结构与文件的同步义务见 `AGENTS.md` 第 5 节。

重复启动时，已有实例弹出激活确认框。确认后恢复最小化的主窗口并请求焦点，取消时保持原窗口状态。连续请求共用同一个确认框，插件包路径独立入队。

## 配置存储

外观字段 modListDensity 取 standard 或 compact，缺省与非法值回落 standard。theme 支持 light、dark、system，system 跟随系统配色变化。预设一次写入 theme、accent、material，手动选择主题结束系统跟随。

config.json 的条目增加 instanceId、gameId、preferredPack。缺少 ID 时先备份原件，再原子写入。旧配置按适配器或程序名分组，实例名称全库唯一。首次备份路径为 `config.before-instances.json`。备份或迁移失败时拒绝覆盖。扫描只添加新条目，移除只解除登记。新会话按 instanceId 匹配，旧记录按名称读取。普通启动优先使用显式模组包，其次使用实例默认包，继续存档跳过默认包。启动参数、调试覆盖、内存覆盖和默认包按实例保存。

`appearance.json` 的 `memoryOptimization` 缺省为 `{"enabled":false,"games":{}}`。games 按 instanceId 保存布尔覆盖，首次加载迁移旧名称键，移除键后跟随全局。

存档按游戏标识保存于 `saves/<gameId>/`。其中 `library.json` 的 `directory` 为可选扫描目录，`backups/` 保存副本。

`mod-paths/<游戏用户目录摘要>.json` 由宿主管理。roots 为通过文件夹选择器登记的额外目录，install 为选中目录或 null（默认 mod）。首次缺文件使用默认位置。自定义安装在所选目录下按游戏建立 MSL 专用子目录。移除额外来源保留文件和已注册引用，当前安装目录需先切回默认或其他位置。

`appearance.json` 的 `independentGameConfig` 默认 false，`gameConfigCopies` 默认空，记录已初始化适配器及文件摘要。仅 `set_game_config_shared(shared)` 切换来源，普通外观保存保留宿主值。成功后发布 `appearance.changed`。首次关闭共用时将已登记游戏的 pdx_settings.txt、dlc_load.json 或都市天际线的 userGameState.cgs 复制到配置目录 game-config/<适配器标识>/。首次缺文件保留缺省状态，新增游戏首次读取时初始化。副本丢失或损坏返回 `GAME_SETTINGS_INVALID:`，源文件变化返回 `GAME_SETTINGS_CHANGED:`。

启动时按 `AppearanceSettings::default()` 补齐 `appearance.json` 缺少的顶层字段。字段齐全时跳过写入。用户修改设置时保留未知顶层字段。文件读取或解析失败时记录日志并使用默认设置启动。

数据目录：Windows 为 `%LOCALAPPDATA%\MeetStar-Launcher\`，macOS 为 `~/Library/Application Support/MeetStar-Launcher/`。

| 文件 | 内容 |
|---|---|
| `config.json` | 应用列表 `LauncherApp[]`，字段 camelCase：`name`、`instanceId`、`gameId`、`preferredPack?`、`executablePath`、`arguments?`、`workingDirectory?`、`iconPath?`、`gameOverrides?`（字段到独立值的映射，debugMode 为 on 或 off，省略时跟随 MSL 调试模式，缺省为空，改绑程序清空，普通条目编辑不得注入）；首次运行缺文件时允许空库 |
| `sessions.json` | 游玩记录，包含游戏名、起止时间、时长、退出状态和本次成就。每 30 秒保存检查点，进程中断后保留最近一次时长。 |
| `window-placement.json` | 主窗口摆放：`x`、`y`、`width`、`height`（物理像素）、`scale`（保存时缩放因子）、`maximized`。最大化时前四项为还原后的摆放。退出时原子写入；缺席、损坏或越界回落默认摆放 |
| `appearance.json` | `AppearanceSettings`：游戏启动后隐藏（`hideOnLaunch`，默认开启）、通知位置（`toastPosition`，`center` 底部居中，`right` 右下角，旧值 `left` 加载时迁移为 `right`，默认居中）、关闭行为（`closeBehavior`，`ask` 每次询问、`tray` 隐藏到托盘、`exit` 退出，缺失或非法回退到 `ask`）、日志保留天数（`logRetentionDays`，7、14、30、90 或 0 永久，默认 30）、窗体类型（`windowFrame`，`custom` 纯自绘、`customShadow` 自绘带系统阴影、`system` 系统标题栏，缺省时 Windows 10 选纯自绘，其余支持平台选自绘带阴影）、纯自绘圆角（`windowRadius`，0–32 逻辑像素，默认 8）、主题、材质、表面、强调色、背景档位、透明档不透明度（`backgroundOpacity`，0–100，默认 60）与底图浓度、模糊、壁纸路径、首页文案、启动时扫描开关、语言、选中游戏、侧栏状态、启动记录（≤40 条）；新增字段带 `#[serde(default)]`。背景档位切到透明档时宿主对主窗口套系统模糊材质（Windows Acrylic / macOS UnderWindowBackground，Windows 纯自绘且圆角大于 0 时仅使用网页叠色），切离时清除；材质应用失败只记日志，档位设置本身照常落盘 |
| `modpacks/<gameId>.workshop.json` | 本机按游戏保留主动订阅和退订的工坊编号、标题，供文件移除后再次订阅。当前账号订阅状态以 Steam 为准。 |
| `modpacks/cities_skylines.json` | 都市天际线整合包，引用 local 和 steam，读取旧修订时排除 builtin，快照保留历史，游戏读取本机插件 |
| `modpacks/hoi4.json`、`modpacks/eu4.json`、`modpacks/stellaris.json` | HOI4、EU4 与 Stellaris 整合包数组，每项 `{ name, modIds, id, history }`，旧 `{ name, modIds }` 读入时生成初始修订，首次持久化保留 `hoi4.v1.bak`；模组 ID 使用 `local:<描述文件名>`、`steam:<创意工坊ID>` 或 `paradox:<平台ID>`，数组对应启用顺序，历史修订包含 `number, timestamp, pack, locks`（哈希映射或 null） |
| `modpacks/objects/<sha256>/` | 独立锁定模组的 `effective.mod` 与 `content/`；同哈希复用，启动前校验。删除整合包不删除内容快照 |
| `mod-tasks/tasks.json`、`mod-tasks/<id>.zip` | 模组任务关联及下载完成的暂存 ZIP。下载进度由下载器内核提供，业务任务保留安装结果 |
| `plugins.json` | 已安装插件与授权表：`{ installed: [{ id, name, version, grantedPermissions, enabled }], grants: [{ pluginId, permissions }] }` |
| `appearance.json` 的 `logLevel` | 日志落盘阈值 `"debug"` / `"info"` / `"warn"` / `"error"`，默认 `"info"`；低于阈值的行既不落盘也不推 `log.written`，保存后立即生效 |
| `appearance.json` 的 `showGameArtworkInTransparent` | 透明档游戏页是否显示游戏背景图，缺省为关闭 |
| `appearance.json` 的 `showGameArtworkInGrid` | 「无」档游戏页是否显示游戏背景图，缺省为关闭 |
| `logs/host.log` | 运行日志，格式 `时间 [级别] [标签] 消息`；单片 5 MiB，按本地日期封存。logging 在后台校验并发布 host-YYYY-MM-DD.zip，迟到分片使用序号补包。命令层仅按清单标识操作文件 |
| `plugins/{id}/` | 插件私有目录，含 `manifest.json`、`plugin.wasm`（入口）与可选 `assets/` |
| `downloads/` | 下载任务数据：`<taskId>.part`（部分文件）与 `<taskId>.meta.json`（断点元数据）；完成时同盘原子改名到目标路径 |

`config.json` 解析、校验或备份失败时，列表命令报告 CONFIG_IO 并禁止扫描或编辑覆盖原件。修复后重启重新加载。`appearance.json` 解析失败时按默认外观启动，保存失败向上抛错。`plugins.json` 缺文件按空表处理。

## 契约

### command 名

Tauri `generate_handler!` 显式登记，登记点唯一，位于 `src/lib.rs`。

- `mods_watch(games)` 用游戏名称列表替换主窗口关注范围，空数组释放。只接受库内适配的游戏，失败沿用 `MOD_IO:` 或现有模组错误码。
- `optimize_memory(game?)` 省略游戏时手动执行，指定游戏时按宿主设置决定，关闭返回 null。结果含 status（completed、denied、failed、busy、unsupported）、completedSteps、beforeBytes、afterBytes（采样失败为 null）及 elapsedMs。启动检查通过后调用，优化失败仍继续启动，页面切换撤销启动。
- `PROCESS_QUERY_FAILED:` 进程枚举失败或 Windows 同名候选路径不可读，停止启动并提示检查权限。
- `diagnostics_run(name,instanceId?)`、`diagnostics_snapshot(name,instanceId?)` 与 `diagnostics.changed` 使用 {name,instanceId,revision,state,checks}，每项含 kind、state、reason、value。diagnostics_open(name,target,instanceId?) 限定 game、config，diagnostics_export(name,instanceId?) 只导出检查项。diagnostics_reset 清空内存图像缓存。MOD_IO 的可选分类标记区分 denied、busy、missing、full、invalid。旧错误回退通用提示。
- `list_instances(gameId)`、`save_instance(instance)`、`select_instance(instanceId)`、`remove_instance(instanceId)` 管理库条目。修改后发 apps.changed，选择后发 appearance.changed。名称或路径冲突返回 INVALID_PARAMS，存储错误返回 CONFIG_IO，准备中或运行中返回 APP_ALREADY_RUNNING。
- `launch_task_start(name, modpack?, developerMode?, resume?, instanceId?)` 排队并等待启动，创建成功返回 true，取消返回 false，错误沿用 launch_app。检查警告由 `launch_task_decide(id, proceed, revision)` 确认，revision 为该次提示的版本。过期决定返回 false。`launch_task_cancel(id)` 在应用模组或创建进程前可取消，重复取消返回 true。准备期间释放库锁，配置提示变化时重新确认。
- `launch_tasks()` 与 `launch.tasks.changed` 均返回 {revision, tasks}，活动任务和最近 30 个终态按 id 排列。字段见 [启动任务方案](launch-tasks-plan.md)，warning 只传不可用数量、读取状态和确认版本。时间单位毫秒。外部进程共享 runningApps，externalGames 标记外部来源。权限不足保留上次观测，启动时重新检查。异常退出只推送退出码和诊断分类。
- `launch_health(name, modpack?)` 返回 `{ unavailable, unchecked }`，前者为无法加载的启用引用，后者标记配置读取失败。Paradox 适配器只读已启用描述文件，都市天际线检查配置可读性。指定包和无适配器游戏跳过当前配置。重复运行、缺失程序和独立配置沿用启动错误码。启动前弹窗可取消或继续，实际启动仍执行最终校验。
- `runtime_snapshot()` 首次调用启动监测并返回最新快照，首轮检测完成前 Steam 为 unknown。重复调用复用任务。前端恢复可见时重新读取，同一宿主内仅接受更新的 revision。
- `steam_running()` 返回 Steam 进程是否存在，枚举失败返回错误。`game_sessions(name)` 返回该条目的会话数组，时间戳和时长使用毫秒，读取失败保留原文件并返回错误。
- 应用：`list_apps`、`save_app`、`remove_app`、`scan_games`、`launch_app`、`running_apps`、`app_version`。`running_apps()` 返回当前会话运行中的游戏库条目名称数组，指向同一路径的多个条目一同禁用启动
- 当前排序：`mods_reorder(game, known, order)` 接受当前引用及完整零基索引排列（2 至 2000 项）。宿主在库锁内复查引用，保留重复及缺失引用、DLC 和未知字段。排列无效或引用变化返回 MOD_INVALID，前端重读配置。都市天际线返回 MOD_UNSUPPORTED。
- 单项开关：`mods_toggle(game, known, enableId?, disableIndex?)` 互斥传入要追加的本机模组 ID 或要移除的零基序号。宿主比对已读引用 known，配置变化返回 MOD_INVALID 并刷新。保留其他引用、DLC 与未知字段，不更新整合包。整包应用后重新按配置派生开关。
- 账号订阅：`mods_subscriptions(game)` 只读查询 Windows 当前 Steam 登录账号的当前游戏工坊 ID，使用 accounts 的 Steamworks v016，在同一 Steam 锁中初始化、核对 AppID、查询并释放。不可用时返回 MOD_UNSUPPORTED 或 MOD_IO，保留本机扫描。首页使用当前 Steam 用户的订阅缓存，手动同步用接口结果；账号标识不发送到前端。订阅、下载安装、游戏启用分别表示。删除和退订会同步移除或替换对应的启用引用。
- Steam 安装刷新：宿主 `domain/mods/watch.rs` 监听当前游戏的默认和额外模组目录、工坊内容、订阅缓存、模组包和启用配置。按 300 毫秒窗口合并同一游戏的失效事件，注册后校准一次，每 3 秒检查监听根目录的增删。原生监听不可用时每 5 秒检查元数据。目录内容变化时跳过 known 重新读取安装内容，窗口恢复焦点时立即复查。列表或扫描警告变化会使旧报告过期并重新执行已打开的预检，保留当前草稿和游戏启用状态。
- `mods_paths(game, action, progress?)` 由宿主解析游戏和路径。action 的 kind 为 list、add、open、remove、preview 或 migrate。add 打开原生选择器，取消不写入。open 使用已列出的路径，remove、preview、migrate 仅接收登记目录或默认值。preview 返回源、目标、模组名、字节数和确认摘要。migrate 重查摘要，按请求通过 Channel 发送已复制字节数。返回路径列表、当前安装位置、扫描警告和可选预览。目录冲突、空间不足、清单变化和回滚失败分别返回 `MOD_PATH_INVALID:`、`MOD_PATH_SPACE:`、`MOD_PATH_CHANGED:` 和 `MOD_PATH_RECOVERY:`。
- 当前配置：`mods_active(game, known?)` 返回 `{ revision, configured, entries, packs, mods, warnings, subscriptions, canUnsubscribe, canSubscribe }`。canSubscribe 和 canUnsubscribe 分别表示当前构建支持 Steam 订阅和退订。都市天际线的 entries 按显示名排列，reference 为插件 ID，revision 包含 CGSF 内容、插件根目录修改时间和订阅缓存。其余游戏的 entries 按游戏配置顺序提供 reference、id、name 和 available，mods 为本机列表，subscriptions 为当前账号缓存的工坊 ID（不可用时为 null），packs 提供 name、count、locked、matches 及用于卡片封面的前四个模组 ID（coverIds）。known 为上次的 revision，配置文件存在状态、启用顺序和账号订阅缓存均未变化时返回 null。文件缺失返回 configured=false，损坏、配置超过 2 MiB 或启用超过 2000 项返回 MOD_IO。仅从 mod 子目录读取安全的单层描述文件名，未知引用保留原文。只提取描述中的名称、图片、版本、支持版本、路径、归档、平台 ID、依赖和替换目录，扩展字段不参与业务解析。
- 应用配置：`mods_apply(game, name)` 按已保存整合包立即写入当前游戏配置，显式传入空字符串表示停用全部。按包启动与切包共用校验、写入和备份逻辑。
- `mods_adapters()` 返回支持启停的游戏列表，每项含 executable（不含 .exe）、gameId、steamAppId、directory（游戏数据子目录名）、deepAnalysis（游戏专属分析）。
- 工坊浏览：`mods_workshop_search(game, query, sort, page, tag)` 由库内游戏确定 App ID，关键词和单个标签分别限制为 128 和 64 字节。sort 为 popular、recent 或 relevant，页码从 1 开始，每页最多 50 条。返回 total 和 items，条目包含字符串 id、title、description、tags、preview、updated、subscribed。Steam 会话不可用或查询失败时保留链接查询与官方页面。禁用 accounts 或非 Windows 返回 MOD_UNSUPPORTED。搜索不持有游戏库锁。数字 query 直接按工坊编号查询。详情页先展示列表快照，再按编号读取同一游戏的完整条目。数字查询结果可附带 details，包含 ownerId（字符串 Steam ID）、created（Unix 秒）、size（字节）、votesUp、votesDown、subscribers、favorites、visitors、previews（最多 16 张附图）与 children（关联条目编号字符串，最多 100 项）。可选统计缺失时隐藏，附图仍经预览地址校验。前端在模组管理内容区展示详情，返回列表恢复焦点和滚动。社区互动与更改记录由 Steam 官方条目页提供。前端按游戏、客户端能力、关键词、排序、标签、页码和订阅快照缓存最近访问的 20 页，手动刷新跳过当前页缓存。
- 工坊预览：`mods_workshop_preview(url)` 仅接受 Steam 图片域的 HTTPS /ugc/ 资源，禁止重定向，单图上限 4 MiB，返回二进制图片。失败时显示首字。前端按 URL 缓存图片二进制，预算 32 MiB。查询和图片缓存仅保留在会话内，成功读取后 5 分钟过期，相同的在途请求合并，失败后可重试。
- `mods_workshop_plan(game, instanceId?, ids)` 校验工坊归属，返回 planId、依赖优先的 ids 与 unresolved。循环、查询失败或 childrenComplete 为 false 时保留待核对编号，禁止提交该批次。确认后 `mods_workshop_enqueue(planId)` 消费一次性计划，按应用串行核对并提交。通过 `mods_workshop_tasks` 查询、`mods_workshop_cancel(taskId)` 停止后续请求。`mods.workshop.changed` 发布 taskId、revision、game、ids、completed、state。workshop-tasks.json 存放批次记录，中断后重新核对订阅，不自动重发。
- `mods_subscribe(game, id)` 接受数字工坊 ID 字符串，验证条目属于所选游戏后通过 Steamworks 订阅，返回当前订阅 ID 列表。已订阅项不重复发送请求。订阅不修改本地副本、当前启用列表或已保存整合包。仅 Windows accounts 构建支持。mods_state.canSubscribe 控制编辑页入口，mods_active.workshopNames 按工坊 ID 提供已操作条目的标题，下载结果由本机扫描判定。
- `mods_remove(game, id, known, keepLocal)` 校验当前启用引用，返回剩余 Steam 订阅 ID 或本地删除的 null。仅本地及 Paradox 导入项可移入回收站，限制为用户模组根的直接子项。禁止删除链接、共享内容、内置插件和快照。Steam 退订仅支持 Windows accounts，keepLocal 为 true 时先从对应工坊目录复制独立副本，随后替换已启用引用并等待 Steam 回执。失败时保留已复制的副本，启用配置未被外部修改时恢复。整合包始终保留原引用。
- `mods_open_folder(game, id)` 按游戏与已安装条目重新扫描，在文件管理器打开内容目录或压缩包所在目录。前端不传文件系统路径。
- 模组头像：扫描结果中的 iconPath 为可选本机图片路径。优先读取模组目录内 picture 指向的图片，其次查找 thumbnail 和 icon，支持 PNG、JPEG 和 WebP，单图上限 4 MiB。列表通过 image_read 按需读取，缺图回退首字。
- Mod：`mods_state(game)` 返回 `{ mods, packs, dataDirectory, warnings, lockedPacks }`；`modpack_save(game, pack, originalName?)` 与 `modpack_delete(game, name)` 返回整合包列表。`launch_app(name, modpack?, developerMode?)` 缺省调试模式为关闭。普通启动与整合包启动共用调试规则。仅当安装目录的 alternativeExecutables 为当前程序提供保留默认参数且只追加 -debug_mode 或 -debug 的启动项时，按条目设置选用该项，保留手填参数且避免重复。 指定整合包时检查已声明依赖，重新扫描或校验锁定快照，按顺序写入 HOI4 的 `dlc_load.json`，备份至同目录 `dlc_load.json.msl.bak`，保留 DLC 与其他字段。未指定整合包时使用游戏现有配置。
- 整合包更新：编辑器「与清单比较」通过 `modpack_preview(game, pack)` 打开原生选择器，取消返回 null。宿主在库锁外预检，返回 token、当前修订、候选清单、锁及逐项状态。宿主只保留最近一次预览的路径、文件摘要和目标修订标识。前端按共同项的最长递增子序列标出移动项。`modpack_update(game, token, unlock)` 在库锁内复核游戏、记录、修订与文件摘要，过期或解除锁定未确认时报 MOD_INVALID，写入失败报 MOD_IO。保留本地包名，内容有变化时追加修订，游戏当前配置由显式切包或启动时应用。
- 整合包补装跟踪由宿主预检与任务存储负责。modpack_check 条目增加 revision（记录与修订标识）、subscribed（当前 Steam 缓存状态，未知为 null）及 subscriptionError。modpack_track_missing(game, pack, revision, ids) 在库锁外重查缺失项，提交前核对记录与修订，在任务锁内一次写入，返回 { added, reused, skipped }。仅登记 Steam 和 Paradox 跟踪，不改变订阅。过期或超限返回 MOD_INVALID，读写失败返回 MOD_IO。
- 整合包预检：`modpack_check(game, pack)` 仅接受匹配已保存内容的整合包，返回按顺序排列的 `{ id, status, expected, actual, taskId, detail }` 数组。状态为 installed（引用可用）、verified（快照有效）、recoverable（可重新锁定）、mismatch（本机内容不同）、damaged（快照校验失败）、unknown（读取异常）、missing（缺失）。修订变化返回 MOD_INVALID。平台任务可带 scanError，表示扫描异常或未适配，未找到项需重新核实。
- 目录分析分批并行读取普通资源，最多四线程，脚本和快照串行。深入分析的 localisation 报告按语言和键分组，沿用 events 结构。localisation 下的 UTF-8 .yml 每文件最多 8 MiB，最多索引 50 万个定义、展示 2000 个重复位置，超限标记截断。文件冲突与定义组的 severity 为 info、review 或 high，等级不改变启动规则。suggestedOrder 在满足声明依赖的前提下尽量保持不同内容的同路径覆盖顺序，orderChanges 列出因依赖调整的覆盖对。应用建议只改草稿。
- 只读分析由 domain/mods 管理进程内摘要缓存，最多保留最近一次成功分析的 10 万项普通资源。脚本、ZIP、锁定快照及启动校验独立完整读取。force 跳过缓存。普通分析传 scanRequest，深入分析传 eventRequest，二者互斥，共用 mods_cancel_analysis。可选 progress 为请求专属 Tauri Channel，发送 { modId, files, reused } 累计计数。深入分析额外返回 focuses，按事件报告结构独立统计 common/national_focus 下 focus_tree 内直属 focus 和顶层 shared_focus 定义。
- Stellaris 使用 Steam 281990 和文档目录 Paradox Interactive/Stellaris。深入分析返回事件和本地化报告，识别 namespace 与顶层事件，忽略嵌套引用。工坊及目录导入生成注册文件时去掉源描述里的 path、archive 和 remote_file_id，工坊 ID 取自安装目录。界面按模组 ID 映射显示名，依赖解析使用原始名称。
- EU4 深入分析复用 events、focuses 与 localisation 报告。events 读取顶层 country_event、province_event，接受数字 ID 或文件内 namespace 声明的 ID。focuses 记录 missions 目录下任务系列内的任务键，按直属 trigger 或 effect 识别，忽略前置引用。EU4 脚本按 UTF-8 优先、Windows-1252 回退解码。
- HOI4 深入分析：普通分析与深入分析均可检查未命名草稿，持久化仍要求名称。传入非零 eventRequest 时，在现有目录或 ZIP 文件扫描中解析 events 下的 UTF-8 文本。events 报告含文件数、定义数、重复组和解析警告。只识别顶层 country_event、news_event 的直接 id，要求文件内声明 add_namespace，ID 后缀支持字母、数字和下划线。重复 ID 按同模组和跨模组展示，摘要一致、跨类型、路径覆盖和目录替换另作标记。单文件上限 4 MiB 和 30 万词元，每次最多 5 万定义，报告最多 2000 个位置，超限或解析失败时保留文件分析结果。结果只供排查，不调整顺序或阻止启动。`mods_cancel_analysis(eventRequest)` 取消对应深入分析，新深入分析替代上一请求。
- Mod 分析：`mods_analyze(game, pack, eventRequest?, scanRequest?, force?, progress?)` 返回 `{ issues, suggestedOrder, conflicts, warnings, orderChanges, events?, focuses?, localisation? }`；未知依赖信息、缺失、歧义、循环、未启用及顺序异常分别报告。冲突为同路径重复/覆盖、大小写及目录替换风险，扫描不足写入 `warnings`。
- 修订：`modpack_history(game, name)` 返回修订列表；`modpack_lock(game, name)` 创建内容快照并追加修订；`modpack_rollback_preview(game, name, number)` 返回目标预检及绑定当前和目标修订的 token，`modpack_rollback(game, name, number, token)` 恢复历史修订并追加新记录，锁定和回退返回整合包列表。锁定或回退期间修订变化则以 MOD_INVALID 拒绝提交。
- Mod 导入与在线来源：`mods_import(game, sourceType, localName?, paradoxId?)` 通过原生对话框选择目录（`folder`）或 ZIP（`zip`），安装成功返回模组 ID，取消返回 `null`；前端从数字编号或 Steam 社区详情链接中提取编号，`mods_workshop_lookup(game, id)` 返回当前游戏公开 Steam 条目的 `{ id, title }`；`mods_open_page(game, source, id?)` 打开指定平台的官方页面。Steam 订阅及下载由 Steam 执行，Paradox 下载由官方页面执行。
- 分享与同名导入：modpack_import(game, compareExisting?) 在 compareExisting 为 true 且同名时返回更新预览，保留原包。modpack_update(game, token, unlock, copyName?) 提供新名称时重新核对文件、修订及名称，另存候选清单并保留锁。modpack_export 可传 expectedRevision，导出前在库锁内复核预览修订。过期或重名返回 MOD_INVALID。
- 整合包交换：`modpack_import(game)` 返回已保存的新整合包（取消为 `null`）；`modpack_export(game, name, referencesOnly?)` 导出已保存的整合包（取消为 `false`），显式 `referencesOnly: true` 导出 v1 引用清单。文件格式见 [社区整合包规范](modpack-format.md)。
- Mod 下载任务：`mods_task_add(game, source, itemId, localName?, url?)` 注册直链（`direct`，需本地标识和 URL）或 Steam/Paradox 外部任务；`mods_tasks()` 返回业务关联，包含 `hasArchive`、`installedId` 和 `error`；下载器完成事件触发 `mods_task_install(id)` 同款 ZIP 验证与安装流程，该命令也可手动重试安装。`mods_task_retry(id)` 恢复引擎任务或在重启后重新入队；`mods_task_forget(id)` 移除跟踪记录。传输控制继续通过下载器接口，平台任务以本地扫描检查安装结果，外部平台进度未知时显示等待状态。下载器禁用时直链入队返回 `DOWNLOADER_UNAVAILABLE`。
- 首次使用时 `startup_preview` 只显示窗口。正常启动使用 `startup_begin` 显示主窗口并启动一次初始化，`startup_stage` 返回当前阶段，`startup_ready` 在首屏提交后完成交接。重复调用不会重新初始化。
- 外观与配置：`set_game_config_shared(shared)`、`get_appearance`、`save_appearance`、`window_radius_preview`、`toggle_theme`、`set_locale`、`set_selected_game`、`record_launch`、`config_path`、`open_config_folder`。`window_radius_preview(radius)` 仅供主窗口在纯自绘下预览 0–32 逻辑像素的圆角，不写入配置。`save_appearance` 在背景档位变化时同步主窗口的系统模糊材质（透明档按窗体类型和圆角决定是否启用，其他档位清除）
- 游戏设置：`game_options(game, change)` 传 null 读取，传 {revision, enabled} 批量保存可编辑项，返回 {revision, items}。DLC 项可含 category，取自描述文件的同名字段，缺失时归入未分类。source 决定开关与只读状态。DLC 项可含 iconPath，由宿主限定在条目目录内，前端按需通过 image_read 加载。内置与整合 DLC 只读，授权由平台判定。沿用 MOD_IO、MOD_INVALID、APP_ALREADY_RUNNING、GAME_SETTINGS_CHANGED 和 GAME_CONFIG_UNVERIFIED。
- 批量存档：`game_saves_batch(name, operation, files)` 接收非空且文件名唯一的文件名与修订列表（file、revision）。本地用 backup、delete、exportLocal，备份用 restore、recycle、exportBackup，云缓存用 copyCloud、exportCloud。导出选一次目录，取消返回 null，同名追加序号。delete 先备份，recycle 只将备份移入系统回收站。返回 succeeded 和 failures（file、code），逐项复核并报告失败。
- 存档：`game_saves(name, action)` 按游戏条目列出存档和备份，支持打开目录、选择目录、导入、导出、备份和恢复。写入以独立文件原子发布，重名保留副本。游戏页通过 `game_resume_target(name)` 读取当前续玩目标。通过 `launch_app` 的可选 `resume` 参数传入该目标的 name 与 revision。读取与文件操作失败返回 `SAVE_IO:`，目标变化返回 `SAVE_CHANGED:`。游戏运行中拒绝导入、恢复、复制、重命名和删除。rename、duplicate、delete、copyCloud 接收 file 和 revision，rename 与 duplicate 另传不含扩展名的 stem。delete 先备份再复核原档。重名返回 SAVE_EXISTS:。export 可传 cloud 标记选择云缓存。列表返回 cloud、cloudStatus（ready、unknown、error）及条目的 saveType（auto、manual、unknown）。Windows 按 Steam ActiveUser 读取本机缓存，账户未知时禁用云操作。
- 游戏设置：`game_preferences(name, edit?, instanceId?)` 传入实例 ID 时按 ID 读写，实例已删除时返回 APP_NOT_FOUND，省略 ID 时按名称查找。缺省 edit 时读取，保存时提交原始 revision 和 values。返回 revision、可用字段及其候选值。debugSupported 表示当前程序具有匹配的官启调试项。通过 expectedOverrides 和 overrideChanges.debugMode 保存调试选择，null 恢复跟随。缺少适配返回 null，缺少显示设置文件时仍可返回调试项。配置读取或写入失败返回 `GAME_SETTINGS_IO:`，结构或选项错误返回 `GAME_SETTINGS_INVALID:`，外部修改返回 `GAME_SETTINGS_CHANGED:`，前端提示重新读取。游戏运行中返回 `APP_ALREADY_RUNNING:`。设置文件上限 256 KiB，备份为 pdx_settings.txt.msl.bak。
  返回的 `overrides` 是当前条目的独立值快照，字段的 `independentOptions` 是经宿主验证的候选，空表表示该游戏与平台未验证。编辑可附带 `expectedOverrides` 和 `overrideChanges`（值为 null 切回共用，同一键禁止同时提交共用值和独立值）。独立值不写入官启文件。混合提交若共用字段已保存但条目持久化失败，返回 `GAME_SETTINGS_PARTIAL:`，界面重读并提示重试独立项。未验证覆盖或启动参数冲突返回 `GAME_SETTINGS_ARGUMENT:`，界面提示检查独立项和手动参数。
- 平台协议由资源命令 `paradox_agreement(action)` 独立读取，不经过账户服务。宿主固定访问 https://legal.paradoxplaza.com/eula 。`read` 返回公开页面 HTML，禁止重定向，超时 10 秒，上限 512 KiB。前端只展示正文纯文本。读取失败返回 `AGREEMENT_READ_FAILED`，保留重试与外链。`open` 调用系统浏览器，成功返回 null，失败返回 `PROJECT_OPEN_FAILED:`。未知操作返回 `AGREEMENT_INVALID_ACTION`。
- 项目链接：`project_open(issues, bilibili?, member?, organization?)` 只允许打开本仓库主页、问题列表、组织主页、团队固定的哔哩哔哩链接或成员主页。提供 `member` 时只接受 kojo-joly 和 Wuchang325，其他值返回错误。未提供成员且 organization 为真时打开 GitHub 组织主页 https://github.com/MeetStar-Team 。其余情况下，`bilibili` 为真时优先打开团队链接，省略时沿用原有逻辑，失败返回 `PROJECT_OPEN_FAILED:`，页面显示错误提示。
- 游戏资讯：`steam_news(name, locale?)` 按界面语言返回最多两条官方公告（`gid` 字符串、`title`、`date` Unix 秒、可选 `image` 数据地址）。未匹配 Steam 清单或公告为空时返回空列表。图片不可用时保留标题。中文请求优先使用 Steam 商店提供的简体中文，单条缺译时由 Steam 回退英文。缓存按游戏和语言隔离。商店请求失败时回退 Steamworks 资讯接口。宿主在应用缓存目录的 `news/` 下按 AppID 和语言原子写入公告标题、时间、ID 和来源，配图仅保留在内存中。两个接口均失败时可跨重启读取上次的摘要，成功返回空列表时清除对应文件。`steam_news_open(gid, locale?)` 仅打开对应语言缓存中的公告。首页与游戏页记住资讯展开状态。收起时显示游戏名称与首条公告标题，展开时标题栏只显示游戏名称。条目消失返回 `APP_NOT_FOUND:`，请求失败且没有缓存返回 `STEAM_NEWS_UNAVAILABLE:`，首页与游戏页在没有可展示的公告时显示失败提示和重试按钮。查询成功但列表为空时显示「暂无资讯」，空游戏库隐藏资讯。打开失败返回 `STEAM_NEWS_OPEN_FAILED:`，前端显示提示。
- 资源：`artwork_get`、`cover_get`、`avatar_resolve`、`image_read`。`artwork_get` 传 `icon: true` 时优先按库内游戏的可执行路径解析 Steam AppID，读取本机 `appcache/librarycache/<AppID>/` 中以 40 位十六进制字符命名的 JPEG 小图标，上限 64 KiB。侧栏、最近游玩和公告共享图标，缺图或解码失败时沿用游戏封面。未请求小图标时可传 `logo: true`，中文界面优先读取 Steam 库缓存的 `logo_schinese.png`，然后尝试 `logo.png` 和官方启动器标题图。缺图或解码失败时，游戏页显示文字标题。省略 `icon` 和 `logo` 时优先取官方启动器背景，缺图时回落 Steam 横幅，再回落游戏封面。官方启动器素材先按安装目录中 `launcher-settings.json` 引用的主题文件查找，图片路径相对主题文件解析，且文件必须位于游戏安装目录内。主题缺失或图片无效时尝试 `LauncherAssets`、`assets`、`launcher-assets` 内的标准 PNG 文件名。自定义壁纸和透明背景遵循背景档位设置。
- 对话框：`dialog_pick_executable`、`dialog_pick_folder`、`dialog_pick_image`、`dialog_pick_wallpaper`、`dialog_pick_plugin`
- 模块与账户：`modules_list`、`account_invoke`
- 下载器：`downloader_invoke`
- 日志：`log_list`、`log_read` 保留原始文本读取。`log_inventory` 返回本地日期、文件标识、大小、状态与归档失败标志，`log_export` 按标识导出副本（取消返回 false），`log_delete` 批量删除已归档文件，`log_open_folder` 打开日志目录。管理失败返回 `LOG_MANAGEMENT_FAILED:`。
- 插件：`plugin_install_prepare`、`plugin_install_confirm`、`plugin_install_reject`、`plugin_list`、`plugin_set_enabled`、`plugin_uninstall`、`plugin_invoke`、`plugin_take_pending_path`、`plugin_take_complete`

`plugin_take_pending_path` 与 `plugin_take_complete` 是「外部打开插件包」的交接对：前者返回待处理路径的**全量快照而不清空**，前端逐条处理完调后者回执，宿主核对一致才移除。取出即清空会在界面尚未就绪时丢路径；只推事件不清理会重复安装同一个包。

`account_invoke` 的 `method` 参数不带 `account.` 前缀；方法名全集在 `commands/account.rs` 的 `ACCOUNT_METHODS`。前端订阅走 `@tauri-apps/api/event` 的 `listen`，宿主不设 `bus_subscribe` / `bus_unsubscribe` command。

`downloader_invoke` 的 `method` 参数为裸方法名；方法名全集在 `commands/downloader.rs` 的 `DOWNLOAD_METHODS`，子模块分发表在 `MeetStar-Launcher.Downloader/src/api.rs` 的 `METHODS`。

### 事件名

领域服务 `bus::publish`，`bus/bridge.rs` 用 `AppHandle::emit` 推给前端；前端用 `@tauri-apps/api/event` 的 `listen` 订阅。Tauri 事件载荷是 `Event { topic, source, payload }`，真实业务数据在 `payload.payload`；`source` 为 `host` 或 `plugin`，前端按此区分宿主事件与插件发布的事件。

**主题名与 Tauri 传输名分两层**：契约里的主题是点分名（`apps.changed`），Tauri 的 `emit` 只接受字母数字与 `-` `/` `:` `_`，带点的名字被 `EventName::new` 直接拒绝（`IllegalEventName`）。宿主 `bus/bridge.rs::wire_name` 与前端 `api/bus.ts::wireName` 都把点换成连字符，两侧规则一致；事件名大小写敏感，直发事件（如 `plugin-open-requested`）的常量必须与订阅侧一字不差。

| 事件名 | 载荷 | 发布方 |
|---|---|---|
| `modtasks.changed` | `{ taskId }` | 模组任务写入成功后，批量登记使用 null 合并刷新 |
| `mods.files` | `{ game, catalog, active }` | 目录或启用配置变化，仅通知关注游戏。目录变化同时影响已启用列表 |
| `collections.progress` | `{ hash, received }` | 整合包 SHA-256 和累计字节，取消和完成仍以命令结果为准 |
| `launch.tasks.changed` | `{ revision, tasks }` | 启动任务阶段变更，订阅后读取快照，丢弃旧版本 |
| `diagnostics.changed` | `{ name, instanceId, revision, state, checks }` | 每个实例独立递增，running 开始，done 完成。检查结果只保存在当前进程中。 |
| `runtime.changed` | `{ revision, steam, runningApps, externalGames, notice }` | 仅状态变化时推送。steam 为 unknown、running 或 stopped，runningApps 为本次会话的条目名称数组。notice 为 null 或 `{ id, kind: "offline", tone: "warning" }`。检测失败保留上次确认结果用于去重，不发送新提醒。 |
| `sessions.changed` | `{ name, startedAt, finished }` | 宿主开始、结束或补全成就后通知刷新，finished 仅在本局结束且成就查询完成或跳过时为真 |
| `apps.changed` | `GameItem[]` | `domain/library.rs` 库变更后 |
| `appearance.changed` | `AppearanceSettings` | `domain/library.rs` 外观写入后 |
| `modpacks.changed` | `Modpack[]` | `domain/mods/mod.rs` 整合包保存后 |
| `plugin.installed` | `{ id, version }` | `plugins/service.rs` 安装确认后 |
| `plugin.uninstalled` | `{ id }` | `plugins/service.rs` 卸载后 |
| `plugin.failed` | `{ id, code, detail? }` | `plugins/host_functions.rs` 越权调用、`plugins/subscription.rs` 的 `on_event` 执行失败、`plugins/service.rs` 的 `on_load` 失败 |
| `log.written` | `{ level, tag, message }` | `logging/mod.rs` |
| `plugin-open-requested` | `{ paths: string[] }` | `second_instance.rs`：第二个实例转交 argv、macOS `RunEvent::Opened`、冷启动 argv 三处 |
| `downloader.progress` | `ProgressEvent`（camelCase：`taskId`、`downloadedBytes`、`totalBytes`、`speedBps`、`percent`、`state`） | `downloader-bridge` 转发子模块进度事件 |
| `downloader.state` | `StateEvent`（camelCase：`taskId`、`state`、`reason`） | `downloader-bridge` 转发子模块状态事件 |
| `downloader.completed` | `CompletedEvent`（camelCase：`taskId`、`targetPath`、`totalBytes`、`sha256`） | `downloader-bridge` 转发子模块完成事件 |
| `downloader.failed` | `FailedEvent`（camelCase：`taskId`、`code`、`message`） | `downloader-bridge` 转发子模块失败事件 |

`apps.changed` / `appearance.changed` 是既有契约，名称保持不变。

下载器事件由 `downloader-bridge` 经 `AppHandle::emit` 转发子模块事件，载荷是 camelCase 业务对象。

主 WebView 先订阅 `startup-stage` 再调用 `startup_begin`。阶段值依次为 `starting`、`library`、`plugins`、`interface`、`waiting`、`ready`，失败时为 `failed`。前端可用 `startup_stage` 补读阶段。宿主完成交接后发送 `startup-mainShown`，载荷为 `null`。

### 错误码前缀

command 返回带稳定码前缀的错误串，前端按码分支，不依赖文案。

| 前缀 | 含义 |
|---|---|
| `APP_ALREADY_RUNNING:` | 当前会话已启动同一可执行文件，等待游戏退出后重试 |
| `APP_NOT_FOUND:` | 应用名不在库里 |
| `EXECUTABLE_NOT_FOUND:` | 可执行文件缺失或启动失败 |
| `MOD_PROTECTED:` | 文件不属于可删除的独立本地模组 |
| `MOD_COPY_FAILED:` | 无法创建工坊独立副本，未发送退订请求 |
| `MOD_SUBSCRIBE_FAILED:` | 工坊条目归属校验失败或 Steam 订阅未成功，保留本地状态 |
| `MOD_UNSUBSCRIBE_FAILED:` | 未收到成功的退订回执，重新同步订阅 |
| `MOD_GAME_RUNNING:` | 游戏运行中禁止修改模组配置 |
| `MOD_IO:` | 模组、整合包或游戏配置读写失败 |
| `MOD_INVALID:` | 整合包不存在、名称冲突或配置非法 |
| `MOD_MISSING:` | 整合包引用的模组已缺失或不可用 |
| `MOD_UNSUPPORTED:` | 游戏尚无 Mod 适配 |
| `ACCOUNT_UNAVAILABLE` | 当前构建未包含账户模块 |
| `ACCOUNT_NOT_CONFIGURED` | 当前开发构建启用了账户模块，构建期未提供协议配置 |
| `METHOD_NOT_FOUND` | 未知账户方法 |
| `PLUGIN_PACKAGE_INVALID` | `.mslplugin` 容器结构不合法 |
| `PLUGIN_MANIFEST_INVALID` | 清单字段缺失或非法 |
| `PLUGIN_ALREADY_INSTALLED` | 同 id 同版本已安装 |
| `PLUGIN_NOT_FOUND` | 插件未安装 |
| `PLUGIN_DISABLED` | 已停用的插件不能手动调用导出函数 |
| `PLUGIN_USER_REJECTED` | 用户在安装对话框点拒绝 |
| `PLUGIN_PERMISSION_DENIED` | 运行时调用超出授权表 |
| `PLUGIN_DEPENDENCY_MISSING` | 必选依赖缺失 |
| `PLUGIN_DEPENDENCY_CONFLICT` | 依赖版本区间无交集 |
| `PLUGIN_DEPENDENCY_CYCLE` | 依赖图成环 |
| `PLUGIN_LAUNCHER_VERSION` | 插件要求的宿主版本高于当前版本 |
| `PLUGIN_WASM_FAILED` | WASM 实例化或导出调用失败 |
| `LOG_MANAGEMENT_FAILED:` | 日志清单、导出、删除或打开目录失败，刷新清单后重试 |
| `LOG_READ_DENIED` | 日志读取路径越出 `logs/` 目录 |
| `DOWNLOADER_UNAVAILABLE` | 当前构建未包含下载器模块 |
| `DOWNLOADER_INVALID_URL` | 下载 URL 格式非法 |
| `DOWNLOADER_INVALID_PATH` | 目标路径缺失或越界 |
| `DOWNLOADER_INVALID_PARAMS` | 参数缺失或取值非法 |
| `DOWNLOADER_NETWORK` | 网络请求或连接超时失败 |
| `DOWNLOADER_SERVER` | 服务端返回错误状态 |
| `DOWNLOADER_IO` | 下载文件读写失败 |
| `DOWNLOADER_TASK_NOT_FOUND` | 任务 id 不存在 |
| `DOWNLOADER_TARGET_EXISTS` | 目标文件已存在 |
| `DOWNLOADER_CHECKSUM_MISMATCH` | 校验值与文件内容不匹配 |
| `DOWNLOADER_CANCELLED` | 任务被取消 |
| `DOWNLOADER_INTERNAL` | 下载器内部错误 |

前端按码分支常量在 `MeetStar-Launcher.Frontend/src/api/ipc.ts` 的 `IpcErrorCode`。

### 插件启停

在「设置 → 插件」切换启用状态。`plugin_set_enabled` 接收 `{ pluginId, enabled }`，成功返回已保存的 `InstalledPlugin`。新装插件默认启用，旧 `plugins.json` 未包含 `enabled` 的记录也视为启用。

停用后不再分发新事件，手动调用返回 `PLUGIN_DISABLED`；已开始的回调不会被中断。插件文件、依赖记录与授权均保留，重启后状态不变。重新启用会恢复已授权的订阅，不重跑安装时的 `on_load`。依赖解析仍以是否安装为准，启停不会级联改变其他插件的状态。

可用[启停示例插件](../scripts/example-plugin/toggle-demo.md)在运行日志中验证行为。

### 权限项

按 `资源:动作` 命名：`network:fetch`、`clipboard:read`、`filesystem:read`、`filesystem:write`、`bus:subscribe`、`bus:publish`、`log:write`。`wasm:execute` 为加载即隐含的能力，不列入用户授予清单。

文件访问的路径语义：相对路径按插件私有目录解析，读写默认放行；相对路径中的 `..` 越出私有目录基准时拒绝。绝对路径指向私有目录之外，需已授予对应的 `filesystem:read` / `filesystem:write`，且路径规范化后落在用户数据目录（对外根）内，越出该根或带越界 `..` 时返回 `PLUGIN_PERMISSION_DENIED`。包解包仍用 `permission::normalize_within` 防 zip slip。

### `.mslplugin` 容器格式

zip 容器，扩展名 `.mslplugin`，根目录固定 `manifest.json` + 入口 WASM（文件名取清单的 `entry.wasm`）+ 可选 `assets/`。根目录的 `plugin.wasm` 是默认入口名；清单写别的名字时按清单解包，安装后统一落盘为私有目录的 `plugin.wasm`，`assets/` 等附带文件原样复制。清单含 `id`（反向域名）、`name`、`version`、`minLauncherVersion`、`entry.wasm`、`permissions`（取权限白名单）、`dependencies`（`{ id, version, optional }`）、`subscribes`（事件主题白名单）。WASM 是 `wasm32-wasip1` 核心模块，导出 `on_load`、`on_event`、`on_command`，返回 0 表示成功；示例源码在 `scripts/example-plugin/`，用 `node scripts/build-example-plugin.mjs` 生成二进制与测试夹具。

安装走两段式：prepare 解包校验并返回权限、订阅主题与依赖解析结果，用户在对话框逐项同意后 confirm 落盘；缺失必选依赖写进 `missingRequired` 由对话框展示，confirm 阶段返回 `PLUGIN_DEPENDENCY_MISSING` 阻断。confirm 后按 `subscribes` 与 `bus:subscribe` 授权注册总线订阅者，事件到达时调用 `on_event`，卸载时按订阅者标识摘除。

运行时在 `runtime.rs` 用 `wasmtime_wasi::p1::add_to_linker_sync` 注册 `wasi_snapshot_preview1`，同时注册 6 个 `host_*` 函数。宿主函数把结果 JSON 写回插件线性内存的参数区，并作为 `plugin_invoke` 的 `hostResult` 返回前端。联网走 reqwest 同步客户端（10 秒超时、1 MiB 响应上限），读取粘贴板走 arboard；两者都先过授权表，单测用可替换的 `HostBackend` 桩隔离系统能力。

## 构建与验证

在根目录运行 `pnpm install` 安装 `lefthook` 并把 `pre-commit` 钩子写入 `.git/hooks`（提交前跑 `scripts/forbidden-words.txt` 自查与暂存前端文件的 `prettier --check`，`LEFTHOOK=0` 可跳过），再运行 `pnpm --dir MeetStar-Launcher.Frontend install --frozen-lockfile` 安装前端依赖，随后运行 `pnpm run dev` 启动桌面版或 `pnpm run dev:web` 启动浏览器前端。根目录的桌面命令直接执行前端的 `scripts/dev-desktop.mjs`，参数转交给 Tauri。脚本输出平台、Vite 地址、退出状态和运行时长。前端沿用独立锁文件。

在 `MeetStar-Launcher.Frontend/` 运行 `pnpm dev:desktop` 启动桌面开发版，`pnpm dev` 只启动浏览器前端。桌面命令从 5173 起逐个检查 IPv4 和 IPv6 回环地址，并把 Vite 的实际监听地址传给 Tauri。直接执行 `cargo tauri dev` 使用 `tauri.conf.json` 中固定的 5173 端口。

验证范围按 [项目规范第 8 节](../AGENTS.md#8-验证)选择。前端命令见 `MeetStar-Launcher.Frontend/package.json` 的 `scripts`。新增错误码、command 名、事件名、配置字段时，同一变更内更新本文对应章节与 `README.md`。

在前端目录运行 `pnpm test` 执行 Vitest 测试。浏览器回归首次运行前用 `pnpm exec playwright install chromium` 安装 Chromium，随后运行 `pnpm test:browser`。Playwright 启动 Vite，通过 `?mock=1` 加载模拟宿主，在正常和减少动效模式下检查键盘交互。原生窗口和 Tauri IPC 在桌面应用中验收。

在仓库根目录运行宿主检查。构建以零错误、零警告为合格线。

```bash
cargo build --no-default-features --manifest-path src-tauri/Cargo.toml
cargo test --no-default-features --manifest-path src-tauri/Cargo.toml
cargo fmt --check --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --no-default-features --all-targets --manifest-path src-tauri/Cargo.toml -- -D warnings -W clippy::dbg_macro
```

依赖许可证与来源白名单在 `src-tauri/deny.toml`，由 `.github/workflows/repo-check.yml` 调用 `cargo-deny` 检查；安全公告（advisories）只报告不阻断，`ignore` 列表里的条目写明原因与迁移任务。

单独验证账户服务时，在宿主构建和测试命令的 `--no-default-features` 后加上 `--features accounts`。测试可用 `domain::account::` 筛选账户用例。单独验证下载器时检出下载器子模块，并启用 `--features downloader`。

### 账户构建配置

官方构建启用 `accounts` 并提供三组配置。可在启动 Cargo 前设置环境变量，也可将变量写入仓库根目录的本地 `.env`。每个变量优先使用进程环境中的值，缺少时从 `.env` 读取。`.env` 已加入 Git 忽略规则。

每组的值都是一个 JSON 对象，键名见 [宿主构建脚本](../src-tauri/build.rs)。在 `.env` 中用单引号包住整段 JSON，例如下列虚构参数。

```dotenv
MSL_ACCOUNT_CLIENT_PARAMS_JSON='{"EPIC_CLIENT_ID":"example-id","EPIC_CLIENT_SECRET":"example-secret","HAWK_SALT":"example-salt"}'
```

| 变量 | 值 |
| --- | --- |
| `MSL_ACCOUNT_ENDPOINTS_JSON` | `ENDPOINT_KEYS` 对应的 HTTPS 地址与以 `/` 开头的相对路径。基础地址末尾省去斜杠。 |
| `MSL_ACCOUNT_RESPONSE_FIELDS_JSON` | `RESPONSE_KEYS` 对应的非空字符串数组。候选字段按数组顺序匹配。 |
| `MSL_ACCOUNT_CLIENT_PARAMS_JSON` | `CLIENT_KEYS` 对应的客户端参数字符串。 |

部分变量已设置时也执行完整校验。构建失败的诊断只显示变量名和仓库定义的业务键。生成的常量在 Cargo 构建目录，发行程序随包携带这些值，安装后直接使用。带私有输入的构建目录应留在受控构建环境，GitHub CI 的手动账户验证任务从同名 Secrets 读取，构建目录仅在当前 runner 使用。

发布构建走 `cargo tauri build`（或等价的 `cargo build --release --features tauri/custom-protocol`）。`tauri` 的 `custom-protocol` feature 决定资源是否嵌入二进制：不带它时 `cargo build --release` 仍按 dev 模式启动，WebView 指向 `devUrl`（`localhost:5173`），没有前端资源、也不受 `frontendDist` 影响。`src-tauri/Cargo.toml` 的依赖声明不带这个 feature，由构建命令补上。

前端打包时可以通过环境变量 `MSL_RELEASE_CHANNEL` 指定构建渠道。有效值为 `development`（开发版）、`beta`（测试版）、`preview`（预发布版）和 `stable`（正式版）。例如在 PowerShell 执行 `$env:MSL_RELEASE_CHANNEL = 'stable'` 后运行 `cargo tauri build`。未配置渠道的构建和 Vite 开发服务使用开发版标签。显式无效值会使前端构建报错。非正式渠道在冷启动入场后展示当前版本提示。开发版弹窗在同一窗口会话内只显示一次，刷新页面时跳过，重新启动后再次显示。关闭调试模式时，主窗口全局禁用浏览器默认右键菜单，保留启动器自定义菜单。

「设置 → 启动器」中的调试模式默认关闭，通过本地前端偏好 `meetstar.developer-mode` 记录。设置中的运行日志管理日志文件。游戏启动时默认跟随当前调试模式。开启后点击圆形终端按钮，在调试工具中调整写入级别、查看实时日志、复制构建信息、预览首页入场和公共组件。游戏调试页可为单个游戏选择跟随、开启或关闭。确认和撤销只操作预览。

「设置 → 启动器」中的动画速度保存在本地 `msl.motion-speed`，默认 1 倍，可选关闭、0.5、1、1.5 或 2 倍。前端在首帧前恢复时长令牌，系统减少动态效果优先。

### Steamworks DLL 供给

`src-tauri/native/steam_api64.dll` 是 Valve Steamworks redistributable，随仓库分发，是三种运行形态共用的唯一来源：

- **开发（`cargo tauri dev` / `cargo build`）**：构建脚本经 `tauri.windows.conf.json` 的资源映射把它拷到 target 目录（exe 旁），运行时直接命中。
- **安装器（`cargo tauri build`）**：同一资源映射把它打进 NSIS 包，安装后位于安装目录 exe 旁。
- **便携版（`cargo tauri build --no-bundle`）**：单 exe 无随包文件，构建脚本在 Windows + accounts 且 DLL 在场时把它内嵌进二进制；运行时按「`MEETSTAR_STEAM_DLL` 显式指定 → exe 旁已有文件 → 内嵌释放到 exe 目录 → 内嵌释放到数据目录」解析（`domain/account/steam.rs` 的 `resolve_library_path`）。

内嵌在 macOS、未启用 accounts 或 DLL 缺席时不发生（生成空常量），构建不失败；此时 Steam 绑定在可用性检查报「安装包不完整」。替换 DLL 后重新构建即全链路生效。

## 整合包与模组包

游戏级模组包记录保存可选的整合包归属、预设 ID 和作者基线。独立模组包沿用旧格式。宿主先解析 .mslpack，再预览并在库锁内核对记录摘要，整批原子写入。安装和卸载不触碰游戏启用配置。先验证归档边界、同名预设、更新与保留本地修改，再验证界面切换与旧格式兼容。详见 [整合包规范](collections.md)。
