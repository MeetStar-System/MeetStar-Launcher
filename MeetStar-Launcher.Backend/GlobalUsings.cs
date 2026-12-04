// WPF SDK 的隐式 using 集合与普通 SDK 不同：不含 System.IO（WPF 自己的那条 using 列表
// 覆盖了默认那份）。本项目的服务层大量读写文件，逐个文件手写 using 只会反复漏掉，
// 这里统一补一份，并在项目里保持唯一的全局 using 出口。
global using System.IO;
