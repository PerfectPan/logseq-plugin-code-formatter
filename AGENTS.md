# Agent guidelines

## Working rules

Keep changes focused on the requested behavior. This repository ships a single dual-host Logseq desktop plugin supporting both Logseq 2.0 (DB) and Logseq OG (file-based). The installed plugin loads `dist/index.html` from its own directory. Preserve the manifest identity (`supportsDB: true`, `./icon.svg`), relative asset paths, physical chunk isolation between `src/v1/` and `src/` (v2), and offline operation when changing the build.

## Architecture and tests

The entry point (`src/main.ts`) delegates host probing to `src/host.ts` and dynamically imports either `src/register.ts` or `src/v1/register.ts`. Keep Logseq SDK calls in the `register.ts` modules; keep block parsing, language normalization, sanitization, EDN formatting, and WASM loading independent of the editor. Check the [runtime overview](docs/architecture/overview.md) before changing the read, format, and write sequence.

- `icon.svg` — plugin icon bundled into the release ZIP.
- `scripts/optimize-wasm.mjs` — post-build lossless WASM custom-section stripper validated with `WebAssembly.validate`.
- `src/host.ts` — Logseq 2.0 vs OG probe (`getInfo(undefined)` workaround for `@logseq/libs` `_makeUserProxy`).
- `src/v1/` — isolated Logseq OG Prettier 2.7.1 path.
- `src/` — Logseq 2.0 lazy `@wasm-fmt/*` engines, pure-TS EDN lexer/formatter, sanitization, semantic guards, block codec, and DB commands.
- `test/browser-harness.ts` — headless Chrome `iframe` harness used by `test/build-artifact.test.ts`.

Place unit tests beside their source files. Put checks that cross the filesystem, build, browser, or release boundary in `test/`. Add a regression case for the specific behavior that could break.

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

For a targeted check, use `pnpm run format:check`, `pnpm run duplicates`, `pnpm run build`, `pnpm run lint`, `pnpm run knip`, `pnpm run knip:production`, `pnpm run typecheck`, `pnpm run test`, or `pnpm run docs:check`. The build-artifact suite exercises the release ZIP and headless Chrome iframe isolation locally.

## Documentation

Read the [documentation guide](docs/AGENTS.md) before editing either README or `docs/`. After translating an English README change, run `node scripts/check-doc-translations.mjs --write README.zh-CN.md`. Keep the [documentation index](docs/README.md) current.

## AI delivery and review evidence

1. Confirm the branch, current behavior, requested scope, and [Change Design Gate](CONTRIBUTING.md#change-design-gate).
2. Implement the smallest complete change and run the relevant checks. Record the exact commands, their results, and any checks that still need the desktop host.
3. Review `git status --short --branch`, the staged and unstaged diffs, and any new files. Check public-facing files for private paths, credentials, and generated output. Keep build artifacts out of Git.
4. Respect the requested handoff point. For PR delivery, target `master`, use the repository PR template, and report CI status for the head under review.

## Publish safety

Before a release, verify the built iframe entry and the release archive with `pnpm run check`. Check the archive's contents and manifest against the intended release. The release workflow runs semantic-release on `master` with npm publication disabled. A routine `chore(...)` has no release impact, whereas a breaking-change commit such as `feat(v2)!:` triggers a major release (`v2.0.0`). Let semantic-release update the version and changelog for qualifying changes. See the [release notes policy](CONTRIBUTING.md#release-notes).
