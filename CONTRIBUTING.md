# Contributing to ShipLog

Thank you for helping improve ShipLog. Keep changes focused, document user-visible behavior, and include the relevant checks with every contribution.

## Set up a local checkout

1. Clone your copy of the repository and create a topic branch.
2. Use Node.js 20 or newer.
3. Make changes in the local checkout. The current project has no runtime npm dependencies and its checks require no install step.

To try the plugin, open **Plugins > Add plugin** in a compatible DeepSeek Harness installation and select the local project directory.

## Development checks

Run all repository checks before opening a pull request:

```sh
npm run check
npm test
npm run pack:inspect
```

Add or update tests for behavior changes. Keep `README.md` and `README.zh-CN.md` synchronized when features, requirements, installation, or usage change. Inspect the dry-run package list when adding or renaming distributed files.

## Report a bug or propose a feature

Use the appropriate issue template in the [public repository](https://github.com/Pluckk525/dsh-shiplog/issues/new/choose). Include:

- ShipLog, DeepSeek Harness, Node.js, and operating-system versions where relevant.
- Minimal reproduction steps, expected behavior, and actual behavior.
- Sanitized error messages or logs that help explain the problem.

Do not include access tokens, private session contents, unpublished code, or other sensitive material. Generated drafts require the same review as the original session because basic redaction is not exhaustive.

## Pull request checklist

- Describe the change and its user-visible effect.
- Link the related issue when one exists.
- Add or update tests and both README language versions where applicable.
- Run the three checks above and report any remaining unverified behavior.
- Use only real screenshots captured from the working plugin, with sensitive content removed.
- Keep generated ShipLog exports, credentials, and local environment files out of the change.

By contributing, you agree that your contributions are licensed under the project's [MIT License](LICENSE).
