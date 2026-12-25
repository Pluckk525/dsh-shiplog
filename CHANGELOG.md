# Changelog

## 0.2.0 - 2026-12-26

### Added

- Host-independent normalized core (`lib/core.js`) shared by the DSH adapter, CLI, MCP server, and GitHub Action.
- Supplemental read-only Git working-tree evidence and explicit committed ranges, with file provenance and clear separation of unattributed changes.
- Structured bilingual documents with concise deterministic highlights, goal context, file changes, validation tables, publishing checks, and handoff next steps.
- Release readiness statuses (`ready`, `review`, `needs-work`) with explicit evidence-gap issue codes in the API and localized dialog.
- `/shiplog`, `/shiplog pr`, `/shiplog release`, and `/shiplog handoff` commands in addition to the Session menu.
- Dependency-free cross-platform `shiplog` CLI with normalized JSON/stdin input, Git ranges, working-tree mode, recorded checks, Markdown/stdout output, output directories, JSON payloads, and readiness exit gates.
- Dependency-free MCP stdio server (`shiplog-mcp`) exposing `generate_shiplog` and `generate_shiplog_from_git` with structured results.
- Root GitHub JavaScript Action generating localized Markdown, a manifest, outputs, and a release-readiness job summary from real Git evidence.
- Input-format reference, cross-AI usage documentation, and unit/integration tests for core rules, Git evidence, CLI, MCP protocol, GitHub Action, Host commands, client command dispatch, and DSH Git fallback.

### Changed

- ShipLog payload schema is now v2; the native client requires the new payload with readiness data.
- PR and release summaries use concise extracted highlights instead of copying the entire final response.
- Validation is rendered as a Markdown table with passed, failed, and unknown states.
- Uncommitted Git files not present in the selected Session's records are labeled unattributed and trigger a review warning.

### Hardened

- Checks embedded in pipelines or other compound shell commands are reported as `unknown` rather than inheriting a possibly masked exit code.
- Session files and Git evidence are merged by canonical filesystem identity, including when the Session runs inside a repository subdirectory.
- Only the latest `workspace/changes` summary per Turn is read; superseded files no longer leak into the current report.
- An open final Turn is reported as `in-progress` and prevents `ready`; its partial reply is excluded from completed-work highlights.
- File retention is explicit: distinct supplied entries dropped by the 200-entry bound are reported as `stats.omittedFiles`; source-declared unlisted references are reported separately as `stats.sourceOmittedFiles`. They are never added because Git may recover source omissions and references may repeat across turns.
- Default Git ranges support SHA-256 object-format repositories and validate inferred tag refs.
- Quoted credential redaction counts replacements once, and quoted examples are excluded from derived PR highlights.

### Compatibility

- The native DSH bundle continues to target `^0.3.0-rc.5`.
- CLI, MCP, and GitHub Action require Node.js 20 or newer; MCP and CLI have no runtime npm dependencies.
- 0.2.0 does not automatically commit, push, update CHANGELOG, or publish releases.

## 0.1.0 - 2026-12-26

### Added

- Session-header action for generating PR descriptions, release notes, and handoff documents.
- English and Chinese drafts with independent editing, PR-title copying, and Markdown downloads.
- Local session and workspace-change collection with no additional model request.
- Basic credential redaction, validation-status reporting, incomplete-change warnings, and unsuccessful-turn disclosures.
- Loading, error, clipboard, download, and unsaved-change confirmation flows.
- Keyboard-accessible dialogs and template navigation.
- Bilingual documentation, plugin artwork, automated tests, and GitHub Actions CI.
