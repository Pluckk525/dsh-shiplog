# ShipLog

[English](README.md) | [简体中文](README.zh-CN.md)

**把 AI 编程过程整理成值得信任、可以继续编辑的交付文档。**

ShipLog 可以结合会话记录、真实 Git 变更、验证结果与补充说明，生成可编辑的 **PR 描述**、**发布说明**、**交接文档**以及一份**发布就绪度报告**。它全程在本地生成，不额外请求模型，也不会自动 commit、push、上传或发布。

![ShipLog 编辑器：结构化文档、语言切换与发布就绪度](docs/preview.png)

## 0.2.0 更新了什么

- **真实 Git 证据补全**：除会话记录外，读取 `git status` 或用户明确指定的提交范围。
- **来源清楚的变更文件**：区分会话记录过的文件与当前工作区中未被归因、可能早于本次会话的改动。
- **结构化文档**：提炼简洁的变更亮点，并包含目标、文件、验证表和继续工作的建议。
- **发布就绪度**：给出 `ready`、`review` 或 `needs-work`，明确列出失败检查、未知结果、不可用变更记录、非成功 Turn 等问题。
- **一套核心、四个入口**：DSH 原生插件、跨平台 CLI、MCP Server、GitHub Action。

历史版本见 [CHANGELOG.md](CHANGELOG.md)。

## 四种使用方式

| 入口 | 适合什么时候用 |
|---|---|
| **DeepSeek Harness 插件** | 想在 DSH 里用 `/shiplog`，在可视化编辑器里修改中英文草稿。 |
| **CLI** | 想在终端、脚本或其他 AI Agent 中本地生成文档，或者用就绪度做自动化门禁。 |
| **MCP Server** | 支持 MCP 的 AI 客户端可以直接调用 ShipLog 工具。 |
| **GitHub Action** | CI 针对变更或 PR 自动生成带证据的草稿与任务摘要。 |

DSH 原生版本为 `0.2.0`，支持 DSH `^0.3.0-rc.5`。CLI、MCP Server 和 GitHub Action 需要 Node.js 20 或更高版本。其他 AI 宿主目前通过 MCP 接入，不宣称已经有分别适配各客户端的原生插件。

## DeepSeek Harness 插件

### 从 GitHub 安装

```sh
git clone https://github.com/Pluckk525/dsh-shiplog.git
```

在 DeepSeek Harness 中打开 **插件 → 添加插件**，选择克隆下来的 `dsh-shiplog` 目录（含 `package.json`）。

### 使用

- 点击 Session 标题栏的 **更多操作**，选择 **生成 ShipLog / Generate ShipLog**。
- 或者在输入框输入 `/shiplog`、`/shiplog pr`、`/shiplog release`、`/shiplog handoff`。
- 先查看发布就绪度，再检查并编辑草稿。
- 可以单独复制 PR 标题、复制 Markdown，或下载 `.md` 文件。
- 修改过草稿再关闭时，会询问继续编辑还是放弃修改。

插件读取 DSH 已提交的会话记录、可用的 `workspaceChanges` 摘要，以及补充的工作区 Git 证据。它不会新增模型 Turn。关闭或禁用 ShipLog 不会修改已导出的文件。

## CLI

在克隆目录中运行 `node bin/shiplog.js`；执行 `npm link` 后可以直接用 `shiplog`。

```sh
# 从一个真实提交范围生成中文 PR 描述
shiplog pr --repo . --from v0.1.0 --to HEAD --locale zh

# 使用未提交改动、总结文件和已记录的检查
shiplog release --working-tree \
  --summary-file notes.txt \
  --check "npm test=passed" \
  --check "npm run build=failed" \
  --locale both --output-dir shiplog-output

# 用于自动化门禁：review 或更严重时退出码为 2
shiplog readiness --input session.json --fail-on review --json

# 从规范化 JSON 生成三种文档
shiplog generate --input session.json --output-dir shiplog-output --locale both
```

不指定 `--from` 时，默认读取最近可达标签到 `HEAD`；没有标签时从空树开始比较。`--working-tree` 不会把未提交文件错误归因给会话。完整选项见 `shiplog --help`。

指定 `--output-dir` 时，中英文会分别写入 `en/`、`zh/`，并生成 `shiplog.json`。不指定时将 Markdown 输出到标准输出。`--input -` 可以从 stdin 读取输入。

## MCP Server

`bin/shiplog-mcp.js` 通过 stdio 提供换行分隔的 MCP JSON-RPC 服务，只暴露两个生成工具：

- `generate_shiplog`：接收标题、目标、总结或亮点、文件、检查结果以及可选的非成功 Turn 信息。
- `generate_shiplog_from_git`：读取本地仓库的真实提交范围或工作区改动。

两个工具返回结构化 JSON，包含中英文文档、带来源的统计和发布就绪度。常见 MCP 客户端配置示例：

```json
{
  "mcpServers": {
    "shiplog": {
      "command": "node",
      "args": ["C:/absolute/path/to/dsh-shiplog/bin/shiplog-mcp.js"]
    }
  }
}
```

工具读取调用时传入的本地仓库路径，stdout 只输出 JSON-RPC，不修改文件、不 commit、不 push，也不调用模型。不同客户端的设置界面和字段名称可能不同，选择通用的 stdio 服务配置即可。

## GitHub Action

仓库根目录同时是 JavaScript Action。它不会自行 checkout，也不会调用模型，工作流只需要提供仓库副本。

```yaml
name: Generate ShipLog drafts
on: pull_request
permissions:
  contents: read
jobs:
  shiplog:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: Pluckk525/dsh-shiplog@main
        with:
          mode: all
          locale: both
          checks: '[{"command":"npm test","status":"passed"}]'
```

PR 事件会自动推断 base/head，并使用 PR 标题、正文作为目标与总结上下文。push 事件使用 `before`/`after`；手动运行可以指定 `base`、`head`。需要完整 Git 历史才拿得到 base 提交。`summary_file` 可以指向另一段生成的 Agent 总结；`checks` 是带 `passed`、`failed` 或 `unknown` 状态的 JSON 数组。

Action 输出 `readiness`、`output_dir`、`manifest`，以及 `en_pr_path` 这类文档路径。文档和 `shiplog.json` 默认写入 `shiplog-output`，发布就绪度摘要追加到任务摘要。正式项目建议固定到审核过的提交或版本标签，而不是长期使用 `@main`。

## 证据与发布就绪度

- **ready**：已记录的检查通过，至少有一个可归因的文件变更，文件条目没有被省略，而且没有发现其他证据缺口。
- **review**：存在未知检查结果、缺失或不可用的旧变更记录、未归因的工作区文件、被省略的文件条目、未识别到检查、未完成或非成功 Turn 等警告。
- **needs-work**：至少一项检查未通过。

这只是对输入证据的总结，不是安全审计，也不能证明软件正确。

文件来源含义：

- `session`：由所选会话中的 DSH `workspaceChanges` 记录。
- `git`：会话记录中也有，并且当前 Git 工作区仍能看到。
- `git-diff`：属于用户明确指定的已提交范围。
- 只有 `git-working-tree` 且未归因：文件当前存在，但没有证据证明属于所选会话，可能早于本次工作。

CLI 接受规范化 JSON，完整字段见 [docs/INPUT_FORMAT.md](docs/INPUT_FORMAT.md)。

## 隐私与边界

- 文档在本地生成，不额外调用模型；CLI、MCP 与 Action 不上传输入到第三方。
- 基础脱敏会遮罩常见凭证格式并统计替换次数，但不能覆盖所有秘密。发布前仍需检查凭证、私有路径、个人数据和保密内容。
- 缺少变更记录或文件列表为空，不代表工作区没有改动。
- 后台或转入后台的任务、超时、取消以及没有退出结果的命令统一标为 `unknown`，不会写成通过。
- 如果测试、构建等检查出现在复合 shell 语法中（例如 `npm test | tail` 或 `npm test; echo done`），结果统一标为 `unknown`，因为管道或后续命令可能掩盖测试失败的退出码。只有单个前台命令才会推断通过或失败。
- 每份报告最多保留 200 个不同文件条目。`stats.omittedFiles` 统计已提供但因保留上限被舍弃的不同条目；`stats.sourceOmittedFiles` 单独统计证据来源声明未列出的变更文件记录。两者不相加，因为 Git 等来源可能补回这些记录，而且同一路径可能跨 Turn 重复。两项计数和不可用记录都会触发就绪度警告，不会悄悄给出 `ready`。
- 尚未闭合的最终 Turn，以及失败、中止或中断 Turn 的回复，不会作为已完成成果摘要，并会出现在就绪度提示中。
- Markdown 草稿由用户检查和修改。0.2.0 不会自动改仓库、写 CHANGELOG、创建 PR 或发布版本。
- MCP 兼容性以这里实现的 stdio JSON-RPC 子集为准，未声称逐一实测所有客户端。

## 开发

没有运行时 npm 依赖。

```sh
npm run check
npm test
npm run pack:inspect
```

`lib/core.js` 与宿主无关，不进行任何 I/O；`lib/generate.js` 适配 DSH 事件；`lib/git.js` 读取本地 Git 证据；`lib/adapters.js`、`bin/`、`lib/mcp.js`、`lib/github-action.js` 暴露跨 AI 入口。

参见 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [ROADMAP.md](ROADMAP.md)。

## 许可证

[MIT](LICENSE) © 2026 ShipLog contributors
