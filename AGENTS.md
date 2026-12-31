# Agent guidelines

## Working rules

Keep changes focused on the requested behavior. This repository ships a single Logseq desktop plugin. The installed plugin loads `dist/index.html` from its own directory. Preserve the manifest identity, relative asset paths, and offline operation when changing the build.

## Architecture and tests

The Logseq SDK belongs at the entry point. Keep fence recognition independent of the editor and keep parser selection in the language map. Check the [runtime overview](docs/architecture/overview.md) before changing the read, format, and write sequence.

Place unit tests beside their source files. Put checks that cross the filesystem, build, or release boundary in `test/`. Add a regression case for the specific behavior that could break.

## Commands

Use the declared Node and pnpm versions. Install dependencies from the official npm registry configured in `pnpm-workspace.yaml`.

```sh
pnpm install --frozen-lockfile
pnpm peers check
pnpm run dev
pnpm run format
pnpm run check
gh repo-checks repository
```

For a targeted check, use `pnpm run format:check`, `pnpm run duplicates`, `pnpm run build`, `pnpm run lint`, `pnpm run knip`, `pnpm run knip:production`, `pnpm run typecheck`, `pnpm run test`, or `pnpm run docs:check`. The build-artifact suite exercises the release ZIP locally.

## Documentation

Read the [documentation guide](docs/AGENTS.md) before editing either README or `docs/`. After translating an English README change, run `node scripts/check-doc-translations.mjs --write README.zh-CN.md`. Keep the [documentation index](docs/README.md) current.

## AI delivery and review evidence

1. Confirm the branch, current behavior, requested scope, and [Change Design Gate](CONTRIBUTING.md#change-design-gate).
2. Implement the smallest complete change and run the relevant checks. Record the exact commands, their results, and any checks that still need the desktop host.
3. Review `git status --short --branch`, the staged and unstaged diffs, and any new files. Check public-facing files for private paths, credentials, and generated output. Keep build artifacts out of Git.
4. Respect the requested handoff point. For PR delivery, target `master`, use the repository PR template, and report CI status for the head under review.

## Publish safety

Before a release, verify the built iframe entry and the release archive with `pnpm run check`. Check the archive's contents and manifest against the intended release. The release workflow runs semantic-release on `master` with npm publication disabled. A routine `chore(...)` has no release impact. Let semantic-release update the version and changelog for qualifying changes. See the [release notes policy](CONTRIBUTING.md#release-notes).
