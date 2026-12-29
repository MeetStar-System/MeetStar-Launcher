# 关于页团队卡片

在产品信息与技术栈之间展示独立团队卡片，包含简介、成员显示名、头像和哔哩哔哩入口。成员名和头像取自 GitHub，头像加载中或缺图时保留圆形骨架。

桌面端沿用 `project_open(issues, bilibili?)`，新增可选布尔值。省略时保留 GitHub 主页及问题列表行为，为真时只打开固定的 https://b23.tv/syUbsyQ 。前端不向宿主传入 URL。浏览器预览使用相同的目标，打开失败时在卡片内提示。

成员按 GitHub 用户名的英文字母顺序排列，头像和名称共用一个按钮。给 project_open 增加可选 member 参数，宿主仅识别 kojo-joly 和 Wuchang325，其他值返回 PROJECT_OPEN_FAILED。省略时保留团队 B 站及原有 GitHub 行为。

团队标题右侧并排展示 GitHub 和哔哩哔哩。project_open 增加可选 organization 参数，启用时打开 https://github.com/MeetStar-System 。验证浏览器和宿主链接分发及旧调用兼容性。

验证中英文显示、链接分发、旧调用兼容和错误提示，运行前端测试及宿主检查。
