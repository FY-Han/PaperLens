# 研读 · PaperLens 0.1.17
FY-Han · Windows x64 · Zotero 10 · 第一阶段预览版，供个人非商业开发与实验使用。

在 PDF 中选中英文，在原生选区弹窗里翻译、复制、取消或重译。默认自动翻译，可在工具 → PaperLens → 划词翻译关闭。登录时选择“复制授权链接”，在本机指定浏览器或 Chrome 用户配置中粘贴授权。首次使用请阅读《安装与验收.md》，特别是用量设置。安装仅需 PaperLens-0.1.17.xpi。它内含独立运行的 Node.js 和官方本地开发套件，无需 API 密钥、Codex 进程或额外安装服务。

[下载 v0.1.17](https://github.com/FY-Han/PaperLens/releases/download/v0.1.17/PaperLens-0.1.17.xpi) · [更新清单](updates.json)

从 v0.1.0 或 v0.1.1 升级时，需手动覆盖安装一次 v0.1.17，无需卸载。之后在 Zotero 的“工具 → 插件”中保持“允许自动更新”开启，也可以通过齿轮菜单检查更新。

## 为所选文献添加 PDF
选中一个或多个文献条目，右键选择 **PaperLens · 为所选文献添加 PDF…**。添加正文时跳过已有 PDF 的条目。只读条目不允许添加附件。下载和附加操作不调用 ChatGPT。

- 自动查找会依次使用 Zotero 的 DOI、文献网址、开放获取来源，每篇最多等待约 12 秒。未找到时可以转到 NYU 馆藏或 OpenAthens。
- NYU OpenAthens 会尝试打开出版社文章页，也可选择 NYU 馆藏。浏览器有有效会话时通常无需再次登录。下载完成后点“识别新 PDF”，核对文件名和题名后确认。只检查系统默认下载目录中此次新增的 PDF 文件名。自定义路径、重名覆盖或未找到时请手动选择。
- 本地添加可逐篇选择文件。插件将 PDF 复制到对应条目下，遵循该文库的同步设置，不会移动原件。

在线查找会将文献标识或标题发送到相应检索服务。请核对匹配结果，尤其是仅有标题的文献。已有 PDF 附件即跳过，包括文件暂不可用的附件。详见 [NYU 馆藏查询说明](https://guides.nyu.edu/zotero/library-lookup)。

## 验证范围
在 Windows 上进行了 13 项测试。覆盖断词与符号、缓存键、DPAPI、限额分类、缓存落盘及清空、真实 SDK 未连接时的拒绝行为、联网生成官方授权链接及取消。隔离的 Zotero 10.0.11 测试配置加载了带测试入口的 XPI，打开测试 PDF，使用阅读器内部回调触发测试选区，确认原生颜色栏、插件登录入口和未连接状态。发布版不含测试入口。

尚未用个人账户完成授权，未验证实机鼠标划词、可用模型列表、真实译文与缓存复用、令牌轮换、真实额度耗尽或已有批注和笔记的回归。以上均须实测才能认定第一阶段完成。未实现第二、三阶段的解释、快捷键、术语表、笔记、侧栏、全文问答、摘要及导出。

## 从源码构建
将 PaperLens-source.zip 解压到独立目录，例如 project/src。Windows x64 需 Git、Node.js 22.12+、npm、PowerShell 和网络。检查同级 outputs 文件夹，构建会覆盖同名产物。在源码目录运行 `./build.ps1`。脚本获取固定提交的官方 SDK、安装锁定依赖、构建、核对 XPI 文件并执行测试。已有依赖时可运行 `node build.mjs --source` 和 `./node_modules/node-win-x64/bin/node.exe --test test.mjs`。OAuth 测试需要连接官方授权服务，不会打开浏览器或发送推理请求。

## 发布更新
构建脚本读取 manifest.json 中的版本并在输出目录生成 updates.json。先上传对应 GitHub Release 的 XPI，核对 SHA-256 后，再将同一次构建的更新清单提交至 main。仅发布 Release 不会改变客户端收到的版本。保持插件 ID 和更新地址不变。

## 参考与许可
官方 [DevKit 与 Paste Perfect](https://github.com/openai/sign-in-with-chatgpt-devkit/tree/0a36fefeb913055c8c7a1a29b63d82b96b2e841a) 适用非商业许可证。使用单位或商业项目请先核对许可。完整许可与运行时声明见 THIRD_PARTY_NOTICES.txt，也包含在 XPI 的 NOTICE.txt。
阅读器事件和扩展生命周期参考 [PDF Translate](https://github.com/windingwind/zotero-pdf-translate)、[Plugin Template](https://github.com/windingwind/zotero-plugin-template) 和 [Paper Chat](https://github.com/syt2/paper-chat-for-zotero)。未包含这三个插件的源码。

## 划词阅读窗口
按住「译文」左侧的六点手柄拖动整个选区弹窗，双击手柄回到原位。手柄获得键盘焦点后可用方向键移动，按回车复位。新选区会重新定位。

短句使用紧凑窗口，长段落自动加宽。点击「原文」或「译文」就地切换，保留各自的滚动位置。右侧双页图标复制当前文字，四角图标展开或收起，回转箭头重新请求翻译。长文下方显示阅读进度。切换、展开及复制均不会请求模型。

## 合并翻译
通过工具 → PaperLens → 独立翻译打开独立窗口，或划词后点「＋ 片段」。在窗口打开期间暂停自动翻译。可跨页追加、粘贴、编辑、上移、下移或删除片段。按加入顺序发送，超过 6000 字符会分批请求，最多 48000 字符。正文可能包含图注，请在提交前检查。关闭窗口后恢复原来的自动翻译设置，片段仅在本次 Zotero 会话内保留。点击清空移除草稿，译文缓存可在研读设置中清除。

默认优先使用 GPT-6 Luna，保留手动选择。模型列表以 GPT-6 Luna 为 1× 显示相对消耗。按标准积分费率估算同一篇论文（10,000 输入、15,000 输出 Token，无缓存）。

合并翻译默认保留段落。连续两页上疑似未完句可自动接续，也可在片段上选择「另起一段」或「接续上段」。粘贴文本时用空行标示段落。图注仍会保留。

已有正文 PDF 时，在「为所选文献添加 PDF」中选择「从本机添加补充材料 PDF」，可将 SI 作为单独附件加入同一条目。
