# ShipLog

[English](README.md) | [简体中文](README.zh-CN.md)

ShipLog 是 DeepSeek Harness 的本地插件，可根据已提交的会话记录和可用的工作区变更，生成可编辑的中英文 **PR 描述**、**发布说明**与**交接文档**草稿，全程无需额外模型请求。

![ShipLog 编辑器展示 PR 模板、语言切换和可编辑的 Markdown 草稿](docs/preview.png)

## 功能

- **三种文档模板：** PR 描述、发布说明和交接文档。
- **中英文草稿：** 可在编辑器中切换中文和英文。
- **基于会话上下文：** 使用所选会话的已提交记录及可用的 `workspaceChanges` 摘要。
- **可编辑 Markdown：** 修改草稿后可复制 Markdown，或下载为 `.md` 文件。
- **单独复制 PR 标题：** 无需复制整段 PR 描述即可复制标题。
- **本地生成：** 无额外模型请求；ShipLog 不自动 commit/push，也不向第三方上传草稿。
- **基础脱敏：** 常见凭证形式会在生成草稿前遮罩，但仍需人工复核。

## 环境要求

- 符合 `engines.dsh` 声明的 DeepSeek Harness 版本：`^0.3.0-rc.5`
- 运行开发与仓库检查需要 Node.js `>=20`

当前包版本：`0.1.0`。包名：`dsh-shiplog`。

## 从 GitHub 安装

1. 克隆公开仓库：

   ```sh
   git clone https://github.com/Pluckk525/dsh-shiplog.git
   ```

2. 在 DeepSeek Harness 中打开 **Plugins（插件）**，点击 **Add plugin（添加插件）**。
3. 选择克隆得到的、包含 `package.json` 的 `dsh-shiplog` 目录。
4. 打开一个具有已提交记录的会话，然后按下文使用标题栏菜单。

ShipLog 目前通过检出的源码以本地目录插件方式安装，尚未发布到 npm。

## 使用方法

1. 在 DeepSeek Harness 中打开具有已提交记录的会话。
2. 在会话标题栏中打开“更多”（`…`），选择“生成 ShipLog / Generate ShipLog”。
3. 选择“PR 描述”“发布说明”或“交接文档”，再选择草稿语言。
4. 在对话框中检查并编辑 Markdown。
5. 点击“复制 Markdown”或“下载 .md”。对于 PR 描述，可点击“复制标题”单独复制 PR 标题。
6. 分享或发布前，核对内容以及其中列出的验证结果。

## 数据与限制

- ShipLog 读取已提交的会话记录以及 Host 当前可用的工作区变更摘要。变更记录缺失或过期会导致草稿不完整；文件列表为空不代表工作区没有变化。
- 测试、构建和静态检查记录来自会话中可识别的命令。未记录或结果不确定的验证应独立复核。
- 生成过程不会发起额外模型请求。ShipLog 不自动 commit 或 push，也不向第三方服务上传草稿。
- 脱敏仅覆盖一小组常见敏感值形式，不能保证完整。分享前应检查每份草稿中的凭证、个人数据、私有路径和保密内容。

## 路线图

`0.1.0` 是面向 DeepSeek Harness 的首个实现。计划中的 `0.2.0` 将提取不依赖具体宿主的生成核心，并增加跨 AI 工具入口，让同一套模板可以在 DSH 之外使用。详见 [ROADMAP.md](ROADMAP.md)。

## 开发

ShipLog 没有运行时 npm dependencies。当前检查直接使用 Node.js，因此无需安装依赖。

```sh
npm run check
npm test
npm run pack:inspect
```

- `npm run check` 检查 JavaScript 语法。
- `npm test` 运行 Node.js 测试。
- `npm run pack:inspect` 通过 `npm pack --dry-run` 预览打包内容。

贡献流程请参阅 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证

[MIT](LICENSE) © 2026 ShipLog contributors
