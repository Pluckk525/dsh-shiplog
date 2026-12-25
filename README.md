# ShipLog

[English](README.md) | [简体中文](README.zh-CN.md)

**Turn AI coding evidence into delivery documents you can actually trust.**

ShipLog turns a session, a real Git range, validation records, and supporting notes into editable **PR descriptions**, **release notes**, **handoff documents**, and a **release-readiness report**. It runs locally, never calls an extra model, and never commits, pushes, uploads, or publishes on its own.

![ShipLog editor showing structured documents, language controls, and release readiness](docs/preview.png)

## What is new in 0.2.0

- **Real Git evidence:** supplements session history with `git status` or an explicit committed range.
- **Source-aware files:** clearly separates files recorded by the session from unattributed working-tree changes that may predate it.
- **Structured documents:** concise highlights, why/goal context, files, validation table, publishing checks, and actionable handoff steps.
- **Release readiness:** `ready`, `review`, or `needs-work`, with explicit issues such as failed checks, unknown results, unavailable changes, or unsuccessful turns.
- **Four entry points over one core:** the native DeepSeek Harness plugin, a cross-platform CLI, an MCP server, and a GitHub Action.

See [CHANGELOG.md](CHANGELOG.md) for the release history.

## Entry points

| Surface | Use it when |
|---|---|
| **DeepSeek Harness plugin** | You want `/shiplog` and an editable bilingual dialog inside DSH. |
| **CLI** | You want local drafts or a readiness gate from a terminal or another AI agent. |
| **MCP server** | An MCP-capable AI client should call ShipLog tools directly. |
| **GitHub Action** | Changes or pull requests should produce an evidence-aware draft and job summary in CI. |

The native DSH bundle is version `0.2.0` and supports DSH `^0.3.0-rc.5`. The CLI, MCP server, and Action require Node.js 20 or newer. Native adapters for other hosts are not claimed; MCP-capable clients use the MCP server.

## DeepSeek Harness

### Install from GitHub

```sh
git clone https://github.com/Pluckk525/dsh-shiplog.git
```

Open **Plugins → Add plugin** in DeepSeek Harness and select the cloned `dsh-shiplog` directory containing `package.json`.

### Use

- Open the Session header's **More actions** menu and choose **Generate ShipLog / 生成 ShipLog**.
- Or enter `/shiplog`, `/shiplog pr`, `/shiplog release`, or `/shiplog handoff` in the composer.
- Review the readiness panel and edit the draft.
- Copy the PR title separately, copy Markdown, or download a `.md` file.
- If you edited a draft, closing asks whether to keep editing or discard the changes.

The plugin reads committed session history, available `workspaceChanges` summaries, and supplemental working-tree Git evidence. It creates no extra model turn. Closing or disabling ShipLog does not change exported files.

## CLI

From a clone, use `node bin/shiplog.js`; after `npm link`, the command is `shiplog`.

```sh
# Draft a Chinese PR description from an actual committed range
shiplog pr --repo . --from v0.1.0 --to HEAD --locale zh

# Use uncommitted changes, a summary file, and recorded checks
shiplog release --working-tree \
  --summary-file notes.txt \
  --check "npm test=passed" \
  --check "npm run build=failed" \
  --locale both --output-dir shiplog-output

# Gate automation on evidence gaps (exit 2 when review or worse)
shiplog readiness --input session.json --fail-on review --json

# Generate all three templates from normalized JSON
shiplog generate --input session.json --output-dir shiplog-output --locale both
```

When no `--from` ref is supplied, the range defaults to the last reachable tag through `HEAD`; if there is no tag, ShipLog compares from the empty tree. `--working-tree` never attributes uncommitted files to the session. Use `shiplog --help` for all options.

With `--output-dir`, both locales are written beneath `en/` and `zh/` plus a `shiplog.json` manifest. Without it, Markdown is written to stdout. ShipLog reads stdin when `--input -` is used.

## MCP server

`bin/shiplog-mcp.js` serves newline-delimited MCP JSON-RPC over stdio. It advertises two read-only tools:

- `generate_shiplog` — accepts a title, goal, summary/highlights, files, checks, and optional turn gaps.
- `generate_shiplog_from_git` — reads an actual Git range or working tree from a local repository.

Both return structured JSON containing localized documents, source-aware stats, and release readiness. A typical MCP client configuration is:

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

The server reads the local repository path supplied to its tool and writes JSON-RPC only to stdout. It does not modify files, commit, push, or call a model. Tool names and arguments may differ by client UI; use the generic stdio server settings.

## GitHub Action

The repository root is also a JavaScript Action. It checks out nothing and calls no model; your workflow supplies the checkout.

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

For pull requests, the Action infers base/head from the event and uses the PR title/body as goal/summary context. For pushes it uses the event's `before`/`after`; for manual runs you can set `base` and `head`. Fetch full history so the base commit is available. `summary_file` can point to a generated agent summary. `checks` is a JSON array with `passed`, `failed`, or `unknown` results.

Outputs include `readiness`, `output_dir`, `manifest`, and per-document paths such as `en_pr_path`. Markdown documents and `shiplog.json` are written to `shiplog-output` by default, and a readiness summary is appended to the job summary. Pin a reviewed commit or release tag instead of `@main` for production workflows.

## Evidence and readiness

ShipLog reports three readiness states:

- **ready** — recorded checks passed, at least one attributable file change exists, no file entries were omitted, and no other evidence gaps were detected.
- **review** — warnings such as unknown checks, missing/old change records, unattributed working-tree files, omitted file entries, no recognizable checks, or unfinished/unsuccessful turns.
- **needs-work** — at least one check failed.

These states summarize only recorded inputs. They are not a security audit or proof that software is correct.

Files have provenance:

- `session` — recorded by DSH workspace changes in the selected session.
- `git` — also observed in the current Git working tree.
- `git-diff` — belongs to the explicitly selected committed range.
- `git-working-tree` without attribution — exists now but is not proven to belong to the selected session; it may predate the session.

The CLI accepts normalized JSON; see [docs/INPUT_FORMAT.md](docs/INPUT_FORMAT.md) for the input contract and status meanings.

## Privacy and limitations

- Generation is local and adds no model request. The CLI, MCP server, and Action add no third-party upload.
- Basic redaction masks common token forms and counts replacements; it is not exhaustive. Review drafts for credentials, private paths, personal data, and confidential content.
- A missing change record or empty file list does not prove that nothing changed.
- Background or promoted jobs, timeouts, cancellations, and missing exit outcomes are reported as `unknown`, never `passed`.
- A recognized check inside compound shell syntax (for example `npm test | tail` or `npm test; echo done`) is reported as `unknown`, because a pipeline or later command can mask the test's exit code. Only a single foreground command has an inferred pass/fail result.
- File evidence retains at most 200 distinct entries per report. `stats.omittedFiles` counts distinct supplied entries dropped by that retention bound; `stats.sourceOmittedFiles` separately counts unlisted changed-file references declared by the source. The counts are not added because Git or another source may recover omitted references, and references may repeat across turns. Both, plus unavailable records, produce readiness warnings rather than silently allowing `ready`.
- Replies from an open final turn and from failed/aborted/interrupted turns are excluded from completed-work summaries and disclosed as readiness issues.
- Markdown is editable text. ShipLog does not automatically edit your repository, update CHANGELOG, create a PR, or publish a release in 0.2.0.
- MCP compatibility is based on the documented stdio JSON-RPC subset; this repository does not claim every MCP client has been individually tested.

## Development

No runtime npm dependencies are required.

```sh
npm run check
npm test
npm run pack:inspect
```

`lib/core.js` is host-independent and performs no I/O. `lib/generate.js` adapts DSH events, `lib/git.js` reads local Git evidence, and `lib/adapters.js`, `bin/`, `lib/mcp.js`, and `lib/github-action.js` expose the cross-AI entry points.

See [CONTRIBUTING.md](CONTRIBUTING.md) and [ROADMAP.md](ROADMAP.md).

## License

[MIT](LICENSE) © 2026 ShipLog contributors
