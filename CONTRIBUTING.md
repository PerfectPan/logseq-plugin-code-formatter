# Contributing

## Development setup

Use Node.js `^26.13.1`, pnpm `12.21.0`, and the `zip` and `unzip` utilities. Start a focused branch from `master` and install from the lockfile.

```sh
pnpm install --frozen-lockfile
pnpm peers check
pnpm run check
```

Run `pnpm run dev` and load the repository directory as an unpacked plugin in Logseq Desktop. Keep the dev server running while testing. For a production smoke test, stop the server, run `pnpm run build` (which runs `vp build && node scripts/optimize-wasm.mjs`), reload the plugin in Logseq, and exercise **Format Code** on both Logseq 2.0 (DB) and Logseq OG if available. Check both block text and rendered view.

The `test/build-artifact.test.ts` suite builds the release ZIP (`dist`, `icon.svg`, `README.md`, `LICENSE`, `package.json`) and runs headless Chrome `iframe` isolation tests via `test/browser-harness.ts` when a local Chrome/Chromium binary is present.

## Change Design Gate

For a localized fix, dependency update, or documentation change, describe the problem, scope, and verification in the PR. Agree on a plan with the maintainer before implementing a new subsystem, a public interface change, or a migration with unresolved choices across PRs.

## Plan lifecycle and retirement

Start from the [plan template](docs/plans/0000-template.md). Keep the plan blocked while a decision affecting scope, compatibility, or rollout is open. Update the plan as decisions are made. In the final delivery PR, move lasting guidance to its owner, link deferred work to issues, record the retirement table, then delete the plan. Follow the [retirement procedure](docs/AGENTS.md#4-retiring-a-plan).

## CI execution policy

The Review workflow checks repository hygiene on pushes to `master` and on PRs, including drafts and description edits. It checks conventional PR titles and checks descriptions for human-authored PRs. Full CI skips draft PRs. Mark the PR ready after local validation and confirm that **Verify** ran and passed against the current revision before merging. Pushes to `master` also run full verification.

## Pull request expectations

Target `master` with an English Conventional Commit title. Fill in `## Summary` and `## Validation` in the [PR template](.github/pull_request_template.md). Explain what changed and why, list the exact commands and results, and identify any skipped checks. Include `## Risks` when compatibility or release details need attention. For editor changes, distinguish handler tests and headless Chrome harness checks from an observed result in Logseq Desktop.

Install the GitHub CLI extension and use it to check the repository, proposed title, and PR body. Supply the actual body file to the last command.

```sh
gh extension install PerfectPan/gh-repo-checks --pin v1
gh repo-checks repository
gh repo-checks pr-title "chore(tooling): migrate the plugin checks"
gh repo-checks pr-body pr-body.md
```

## Local Git hooks

Run `./scripts/install-git-hooks.sh` to select `.githooks` for this checkout. The installer reports an existing hooks path before replacing it. Pre-commit checks staged whitespace and runs repository checks when the extension is installed. Pre-push blocks direct pushes to `master`. Send changes through a feature branch and PR.

## Release notes

The [release workflow](.github/workflows/main.yml) verifies `master` and runs semantic-release. Its commit analyzer uses Conventional Commits. For example, a `fix` triggers a patch, a `feat` triggers a minor, a `feat(v2)!:` breaking change triggers a major release (`v2.0.0` from `1.1.1`), and a routine `chore(tooling)` triggers no publication. Use the squash title or merged commit messages to convey the intended impact. Semantic-release maintains `CHANGELOG.md`, prepares the package version, and attaches the plugin ZIP to a GitHub Release. The [release configuration](release.config.cjs) disables npm publication.

Report security concerns using the [security policy](SECURITY.md).
