# 研读 · PaperLens 0.1.2
FY-Han · Windows x64 · Zotero 10 · 第一阶段预览版，供个人非商业开发与实验使用。

在 PDF 中选中英文，在原生选区弹窗里翻译、复制、取消或重译。默认手动，自动模式需在工具菜单开启。登录时可选“复制授权链接”，在本机指定浏览器或 Chrome 用户配置中粘贴授权。首次使用请阅读《安装与验收.md》，特别是用量设置。安装仅需 PaperLens-0.1.2.xpi。它内含独立运行的 Node.js 和官方本地开发套件，无需 API 密钥、Codex 进程或额外安装服务。

[下载 v0.1.2 安装包](https://github.com/FY-Han/PaperLens/releases/download/v0.1.2/PaperLens-0.1.2.xpi) · [更新清单](updates.json)

从 v0.1.0 或 v0.1.1 升级时，需手动覆盖安装一次 v0.1.2，无需卸载。之后在 Zotero 的“工具 → 插件”中保持“允许自动更新”开启，也可以通过齿轮菜单检查更新。

## 验证范围
在 Windows 上进行了 9 项测试。覆盖断词与符号、缓存键、DPAPI、限额分类、缓存落盘及清空、真实 SDK 未连接时的拒绝行为、联网生成官方授权链接及取消。隔离的 Zotero 10.0.11 测试配置加载了带测试入口的 XPI，打开测试 PDF，使用阅读器内部回调触发测试选区，确认原生颜色栏、插件登录入口和未连接状态。发布版不含测试入口。

尚未用个人账户完成授权，未验证实机鼠标划词、可用模型列表、真实译文与缓存复用、令牌轮换、真实额度耗尽或已有批注和笔记的回归。以上均须实测才能认定第一阶段完成。未实现第二、三阶段的解释、快捷键、术语表、笔记、侧栏、全文问答、摘要及导出。

## 从源码构建
将 PaperLens-source.zip 解压到独立目录，例如 project/src。Windows x64 需 Git、Node.js 22.12+、npm、PowerShell 和网络。检查同级 outputs 文件夹，构建会覆盖同名产物。在源码目录运行 `./build.ps1`。脚本获取固定提交的官方 SDK、安装锁定依赖、构建、核对 XPI 文件并执行测试。已有依赖时可运行 `node build.mjs --source` 和 `./node_modules/node-win-x64/bin/node.exe --test test.mjs`。最后一项测试需要连接官方授权服务，不会打开浏览器或发送推理请求。

## 发布更新
构建脚本读取 manifest.json 中的版本并在输出目录生成 updates.json。先上传对应 GitHub Release 的 XPI，核对 SHA-256 后，再将同一次构建的更新清单提交至 main。仅发布 Release 不会改变客户端收到的版本。保持插件 ID 和更新地址不变。

## 参考与许可
官方 [DevKit 与 Paste Perfect](https://github.com/openai/sign-in-with-chatgpt-devkit/tree/0a36fefeb913055c8c7a1a29b63d82b96b2e841a) 适用非商业许可证。使用单位或商业项目请先核对许可。完整许可与运行时声明见 THIRD_PARTY_NOTICES.txt，也包含在 XPI 的 NOTICE.txt。
阅读器事件和扩展生命周期参考 [PDF Translate](https://github.com/windingwind/zotero-pdf-translate)、[Plugin Template](https://github.com/windingwind/zotero-plugin-template) 和 [Paper Chat](https://github.com/syt2/paper-chat-for-zotero)。未包含这三个插件的源码。
