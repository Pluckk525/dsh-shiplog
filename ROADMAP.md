# ShipLog roadmap

## 0.1.0 — DeepSeek Harness

The first release is a native DeepSeek Harness plugin with an editable bilingual UI, three Markdown templates, local generation, validation reporting, incomplete-change warnings, and safe handling of unsaved edits.

## 0.2.0 — Evidence-aware core and entry points

Version 0.2.0 broadens ShipLog from a DSH-only exporter into a local, evidence-aware delivery-document toolkit. The source for this version includes the following work; publication status is tracked in GitHub Releases and npm.

- [x] Versioned, host-independent core with normalized inputs for goals, summaries, files, checks, and turn gaps.
- [x] DSH remains a first-class adapter over the shared core.
- [x] Structured PR, release, and handoff documents with deterministic concise highlights and validation tables.
- [x] Supplemental Git working-tree evidence and explicit committed ranges; source-aware attribution and unattributed-change warnings.
- [x] Release readiness (`ready`, `review`, `needs-work`) with failed/unknown check distinctions and automation exit gates.
- [x] `/shiplog` command entry points alongside the Session menu.
- [x] Cross-platform CLI, MCP stdio server, and GitHub JavaScript Action.
- [x] Automated tests for core rules, adapters, Git evidence, CLI, MCP protocol, Action outputs, Host commands, and client behavior.
- [x] English and Chinese usage documentation plus the normalized input contract.

### Compatibility boundaries

- Native DSH support is verified against the declared DSH prerelease range.
- MCP-capable clients use the documented stdio JSON-RPC tools; native plugins for individual clients and exhaustive client-by-client certification are not claimed.
- Release readiness reflects recorded evidence only. It is not a correctness or security certification.
- Redaction is basic and requires human review.

## Next: toward verifiable delivery

These are candidate directions after 0.2.0, not commitments in the current version:

- Optional, explicitly triggered AI polish that stays separate from recorded evidence.
- Apply-with-preview helpers for writing CHANGELOG or handoff files, with backups and no automatic push.
- Stronger evidence links from document claims to exact events, files, and commands.
- Repository-style profiles, team templates, and broader real-client compatibility testing.
- Opt-in adoption metrics that preserve local-first defaults and do not inspect session contents.

Track design discussion and progress in [GitHub Issues](https://github.com/Pluckk525/dsh-shiplog/issues).
