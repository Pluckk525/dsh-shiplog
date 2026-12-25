# ShipLog roadmap

## 0.1.0 — DeepSeek Harness

The first release is a native DeepSeek Harness plugin with an editable bilingual UI, three Markdown templates, local generation, validation reporting, incomplete-change warnings, and safe handling of unsaved edits.

## 0.2.0 — Cross-AI core and entry points

The next release will make ShipLog's document generation usable across AI development tools, not only DSH.

### Goals

- Extract a versioned, host-independent core with explicit inputs for session summaries, user goals, changed files, and validation records.
- Add a cross-platform CLI that reads a JSON input or text from standard input and writes PR descriptions, release notes, and handoff documents.
- Add an MCP server exposing the same core as tools so MCP-capable AI clients can generate and edit ShipLog drafts.
- Keep the DSH plugin as a first-class adapter over the shared core rather than maintaining separate template logic.
- Add adapter contract tests and a compatibility matrix. A client is listed as supported only after its adapter and main flow are verified.
- Document data flow, redaction limits, and installation for every supported entry point.

### Compatibility boundaries

The `0.1.0` package is a DSH bundle and should not be installed into other tools. Cross-AI capability will ship incrementally through tested adapters; a universal plugin format shared by every AI tool is not assumed.

Track design discussion and progress in [GitHub Issues](https://github.com/Pluckk525/dsh-shiplog/issues).
