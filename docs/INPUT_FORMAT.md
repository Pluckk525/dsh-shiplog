# ShipLog input format

The host-independent core (`lib/core.js`) consumes plain JSON with `schemaVersion: 1` and returns a v2 payload containing bilingual documents, stats, and readiness. CLI `--input`, MCP `generate_shiplog`, and programmatic callers can use this format. The MCP server also accepts the simpler field set documented in its tool schema and converts it with `createSimpleInput`.

## Minimal example

```json
{
  "schemaVersion": 1,
  "sessionId": "example-session",
  "title": "Improve release notes",
  "goal": "Make delivery documents reflect actual evidence.",
  "response": "## Completed\n\n- Added source-aware file evidence\n- Added release readiness",
  "files": [
    {
      "path": "src/release.js",
      "display": "src/release.js",
      "status": "modified",
      "sources": ["session", "git"],
      "attributed": true,
      "added": 24,
      "deleted": 3
    }
  ],
  "checks": [
    { "command": "npm test", "status": "passed" }
  ],
  "changeSummary": {
    "events": 1,
    "records": 1,
    "unavailable": 0
  }
}
```

## Fields

| Field | Type | Meaning |
|---|---|---|
| `schemaVersion` | `1` | Required input contract version. |
| `sessionId` | string | Stable source identifier; also used in the untitled filename fallback. |
| `title` | string | Document title. Untitled drafts use a localized fallback. |
| `generatedAt` | ISO date string | Optional. Invalid values are replaced with the current time. |
| `goal` | string | Original user objective, shown in Why/Goal sections. |
| `response` | string | Final completed response or supplied summary. ShipLog derives up to five concise highlights deterministically. |
| `highlights` | string[] | Optional explicit highlights; overrides extraction from `response`. |
| `files` | file[] | File evidence. Entries with the same canonical `key` (or path when no key is given) merge sources, attribution, status, and counts. |
| `checks` | check[] | Validation records. Unknown status strings normalize to `unknown`. |
| `changeSummary` | object | Counts of effective recorded change events, successfully read records, unavailable records, and optional `omittedFiles` reported by the source. |
| `turns` | object | Optional `{ total, unsuccessful: string[], interruptedReplyExcluded: boolean }` evidence gaps. DSH adapters use `in-progress` for an open final turn. |

### File entries

- `path` is required; `display` defaults to the path. Optional `key` is an internal canonical identity used only to merge duplicate evidence; it is not emitted in the v2 file list.
- `status`: `added`, `modified`, `deleted`, `renamed`, `conflict`, or `changed`.
- `attributed: false` means the file exists as evidence but is **not** attributed to the selected work. Working-tree fallback from DSH sets this on Git-only files.
- `sources`: free-form provenance labels. Built-in adapters use `session`, `git`, `git-diff`, `git-working-tree`, or `input`.
- Optional `added`, `deleted` non-negative line counts are shown when both exist and `binary`/`oversized` is not true.
- The core keeps at most 200 distinct files and renders at most 60 attributed plus 60 unattributed files. Unique supplied entries beyond the retention bound increase `stats.omittedFiles`. `changeSummary.omittedFiles` is a separate count of references the source declared as omitted; it is exported as `stats.sourceOmittedFiles`. Do not add the two counts: another source such as Git may recover source-omitted entries, and the source count can repeat across turns. Documents disclose each count with its meaning.

### Check entries

- `command` is required and rendered as an inline code cell in a Markdown validation table.
- `status`: `passed`, `failed`, or `unknown`.
- Optional short `detail` follows the status. Pipes are escaped in the table.
- The core keeps at most 30 distinct command/status pairs.

Normalized callers supply the status they observed. The DSH adapter only infers a status for a single foreground shell command. If a command uses compound syntax such as a pipe, `||`, `&&`, `;`, a newline, background `&`, parentheses, or command substitution, it is retained as a recognized check with status `unknown`: a pipeline or trailing command can otherwise hide a failed test's exit code.

Titles, goals, responses, commands, and details pass through basic redaction. The output reports how many replacements occurred. Redaction is deliberately narrow and does not replace human review.

## Readiness rules

| Issue code | Severity | Trigger |
|---|---|---|
| `failed-checks` | error | At least one recorded check has status `failed`. |
| `unknown-checks` | warning | At least one recorded check has status `unknown`. |
| `unsuccessful-turns` | warning | `turns.unsuccessful` is non-empty. |
| `interrupted-replies` | warning | `turns.interruptedReplyExcluded` is true and no unsuccessful statuses were supplied. |
| `unavailable-changes` | warning | `max(changeSummary.unavailable, changeSummary.events - changeSummary.records)` is positive. |
| `unattributed-changes` | warning | One or more files have `attributed: false`. |
| `omitted-files` | warning | Distinct supplied file entries beyond the 200-entry retention limit (`stats.omittedFiles`) are positive. |
| `source-omitted-files` | warning | The input's separate source-reported omission count (`stats.sourceOmittedFiles`) is positive. |
| `no-recorded-changes` | warning | No files were supplied. |
| `no-checks` | warning | No recognizable validation records were supplied. |

`needs-work` means there is an error. Otherwise, any warning produces `review`; no issues produce `ready`. `ready` is a statement about the recorded inputs only.

## Output shape

The v2 payload includes:

- `schemaVersion: 2`, `coreSchemaVersion: 1`, `sessionId`, `title`, `generatedAt`.
- `readiness: { status, passed, failed, unknown, issues }`.
- `stats`: retained file attribution counts, `omittedFiles` (retention limit), `sourceOmittedFiles` (separate source-reported count), check counts, change evidence counts, turn count, and redaction count.
- `summary`: bounded goal/response, derived highlights, and suggested next steps.
- `documents.en` and `documents.zh`: each with `pr`, `release`, and `handoff` objects containing `title`, `filename`, and `markdown`.

Only the normalized v1 input is accepted by `buildShipLogFromInput`. The DSH adapter `buildShipLog` converts durable Session events and workspace summaries to this format internally.
