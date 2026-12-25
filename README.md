# ShipLog

[English](README.md) | [简体中文](README.zh-CN.md)

ShipLog is a local DeepSeek Harness plugin that turns committed session history and available workspace changes into editable English and Chinese drafts for **PR descriptions**, **release notes**, and **handoffs**—without an additional model request.

![ShipLog editor showing PR templates, language controls, and an editable Markdown draft](docs/preview.png)

## Features

- **Three document templates:** PR description, release notes, and handoff.
- **Bilingual drafts:** switch between English and Chinese in the editor.
- **Session-based context:** uses the selected session's committed history and available `workspaceChanges` summaries.
- **Editable Markdown:** revise the draft, copy it, or download it as a `.md` file.
- **Separate PR title copying:** copy the title without copying the full PR description.
- **Local generation:** no extra model request, automatic commit or push, or third-party upload by ShipLog.
- **Basic redaction:** common credential forms are masked before drafting; review remains necessary.

## Requirements

- DeepSeek Harness with a version matching `engines.dsh`: `^0.3.0-rc.5`
- Node.js `>=20` for development and repository checks

Current package version: `0.1.0`. Package name: `dsh-shiplog`.

## Install from GitHub

1. Clone the public repository:

   ```sh
   git clone https://github.com/Pluckk525/dsh-shiplog.git
   ```

2. In DeepSeek Harness, open **Plugins** and choose **Add plugin**.
3. Select the cloned `dsh-shiplog` directory containing `package.json`.
4. Open a committed session and use the title-bar menu as described below.

ShipLog is currently installed from its checked-out source as a local directory plugin. It is not yet published to npm.

## Usage

1. Open a session with committed history in DeepSeek Harness.
2. In the session title bar, open **More** (`…`) and select **Generate ShipLog / 生成 ShipLog**.
3. Choose **PR description**, **Release notes**, or **Handoff**, then select the draft language.
4. Review and edit the Markdown in the dialog.
5. Use **Copy Markdown** or **Download .md**. For a PR description, **Copy title** copies the PR title separately.
6. Check the content and any validation statements before sharing or publishing it.

## Data and limitations

- ShipLog reads committed session history and whatever workspace-change summaries are available to the Host. Missing or expired change records can make a draft incomplete; an empty file list does not prove that the workspace is unchanged.
- Recognized test, build, and static-check commands are summarized from session records. Confirm unrecorded or uncertain results independently.
- Generation does not make another model request. ShipLog does not automatically commit or push, and it does not upload drafts to third-party services.
- Redaction covers only a basic set of common sensitive values and is not exhaustive. Review every draft for credentials, personal data, private paths, and confidential content before sharing it.

## Roadmap

Version `0.1.0` is the DeepSeek Harness implementation. The planned `0.2.0` release will extract the host-independent core and add cross-AI entry points so the same templates can be used beyond DSH. See [ROADMAP.md](ROADMAP.md).

## Development

ShipLog has no runtime npm dependencies. The current checks use Node.js directly, so no dependency installation step is required.

```sh
npm run check
npm test
npm run pack:inspect
```

- `npm run check` checks JavaScript syntax.
- `npm test` runs the Node.js test suite.
- `npm run pack:inspect` previews the package contents with `npm pack --dry-run`.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the contribution workflow.

## License

[MIT](LICENSE) © 2026 ShipLog contributors
