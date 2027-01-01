# Logseq 2.0 upgrade handoff plan

- Status: active
- Owner: unconfirmed
- Last updated: 2027-01-01
- Issue / PR: pending (branch `feat/v2`; prerequisite PR #4 merged at `c6c1f45`)

## 1. Background and goals

### 1.1 Completed stage and verified baseline

PR #4 (`c6c1f45`) migrated `master` (still published at `v1.1.1`) to the AI-native repository harness (`vite-plus`, Rolldown, `oxlint`, `jscpd`, `knip`, `typescript` 7.x, and `@perfectpan/lint-config#v0.16.0`). On branch `feat/v2`, the verified dual-engine prototype from local commit `14da2430df3e2e679c09cc13b684e949aa8c3c7b` has been cleanly ported onto `c6c1f45` with:

- Dual-host probing in [`src/host.ts`](../../src/host.ts) (`supportsDB: true`, `icon: ./icon.svg`, zero settings schema).
- Physical chunk isolation between Logseq 2.0 ([`src/v2/`](../../src/v2/)) and Logseq OG ([`src/legacy/`](../../src/legacy/)).
- Lazy loading for 8 `@wasm-fmt/*` engines across 22 canonical languages plus a pure TypeScript Clojure/EDN/Datalog formatter split across [`src/v2/edn.ts`](../../src/v2/edn.ts) and [`src/v2/edn-lexer.ts`](../../src/v2/edn-lexer.ts).
- Lossless post-build WebAssembly custom-section stripping in [`scripts/optimize-wasm.mjs`](../../scripts/optimize-wasm.mjs) validated with `WebAssembly.validate`.
- End-to-end build and headless Chrome `iframe` isolation tests in [`test/build-artifact.test.ts`](../../test/build-artifact.test.ts) and [`test/browser-harness.ts`](../../test/browser-harness.ts).
- Real desktop host smoke tests already executed against both **Logseq 2.0.4 Beta** (DB graph) and **Logseq 0.10.15** (OG).
- Zero-exemption compliance with `vp fmt`, `vp lint`, `jscpd`, `knip`, `knip --production`, `tsc --noEmit`, `checkUnknownData`, and `docs:check`. (Minimal structural edits were made during the port solely to satisfy `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `max-lines`, `complexity`, `jscpd`, `knip`, and `checkUnknownData`; none of the 16 Codex review findings below have been modified yet.)

### 1.2 Key host constraints and real-app testing notes

1. **`@logseq/libs` `_makeUserProxy` 0-argument bug:** calling `logseq.App.getInfo()` with no arguments appends the namespace string (`"app"`) as `key` and returns `info["app"]`. Always call `app.getInfo(undefined)` (see [`src/host.ts`](../../src/host.ts)).
2. **Logseq 2.0 DB `:code` block storage:** native code nodes store raw source text in `:block/title` with read-only `:logseq.property.node/display-type = :code` and `:logseq.property.code/lang`. Attempting to write those properties via `upsertBlockProperty` throws `"$APP.uf"`.
3. **Logseq 2.0 DB `updateBlock` trimming:** `Editor.updateBlock` goes through `save-block-aux!`, which trims leading whitespace (tracked in Task 10).
4. **Logseq 2.0 `lsp://` resource timing:** requests served over `lsp://` do not populate `performance.getEntriesByType("resource")`, so `loadedWasmsAfterDemoAndSql` reads `[]` inside the real desktop app even though formatting executes through WASM. Verify network/WASM fetching inside the headless Chrome HTTP `iframe` harness.
5. **macOS real-Electron test hygiene:** Electron's `app.getPath("home")` ignores `HOME=/tmp/...`. When running real desktop tests in a scratch directory (for example `/tmp/logseq-real-e2e`), back up the real user home config directory (placeholder: `/fake-home/.logseq`) beforehand, clean up `/fake-home/logseq` and `/fake-home/.local/bin/logseq` afterward, and extract macOS `.app` ZIP archives with `ditto -x -k` to preserve symlinks and code signatures.

### 1.3 Goals and acceptance criteria

- Resolve all 16 Codex review findings (`8 P1`, `7 P2`, `1 P3`) listed in Section 3 with targeted regression tests.
- Keep `"version": "1.1.1"` in `package.json` (let `semantic-release` publish `v2.0.0` from `feat(v2)!:` on merge to `master`).
- Keep physical chunk isolation intact (OG loads zero `.wasm`; v2 loads zero legacy Prettier chunk).
- Pass `pnpm install --frozen-lockfile && pnpm peers check && pnpm run check && gh repo-checks repository`, re-review with `reviewer` and Codex CLI, retire this plan, and open PR #2 against `master`.

### 1.4 Non-goals

- Adding a user-facing plugin settings schema.
- Changing Logseq OG formatting behavior or replacing Prettier 2.7.1 on OG.
- Modifying `@perfectpan/lint-config` shared policies or adding `unknown-data-allow` exemptions.

## 2. Measured performance and bundle baseline

### 2.1 Bundle and memory metrics

| Metric | Prior Vite 5 build (`14da243`) | Current `vp build` (Rolldown) | Notes |
| --- | ---: | ---: | --- |
| Startup JS (`v2`: `index` + `host` + `v2/register`) | `140,862 B` raw (`48,959 B` gzip) | `137,078 B` raw | `index`: `109,418 B`, `host`: `5,479 B`, `v2/register`: `22,181 B` |
| Legacy Prettier chunk (`legacy/register`) | `4,847,336 B` raw (`1,324,073 B` gzip) | `4,568,053 B` raw | ~`33.3×` raw reduction on `vp build` (`34.4×` on Vite 5) |
| 8 stripped `.wasm` modules total | `9,593,239 B` (`9.15 MiB`) raw / `3,513,172 B` (`3.35 MiB`) gzip | `9.15 MiB` raw (`-91.9 KB` stripped) | Loaded lazily per language on first format |
| Release `.zip` (`dist`, `icon.svg`, `README.md`, `LICENSE`, `package.json`) | `4,800,186 B` (`4.58 MiB`) | `4,687,404 B` (`4.47 MiB`) | Limit enforced in [`test/build-artifact.test.ts`](../../test/build-artifact.test.ts): `< 4.8 MiB` |
| Real-app iframe V8 heap (`v2` idle, 0 WASM) | `1,538,891 B` (`1.47 MiB`) | — | Measured on Logseq 2.0.4 Beta |
| Real-app iframe V8 heap (`v2` active, 6 langs) | `9,991,634 B` (`9.53 MiB`) | — | Measured on Logseq 2.0.4 Beta |
| Real-app iframe V8 heap (OG) | `14,702,600 B` (`14.02 MiB`) | — | Measured on Logseq 0.10.15 (`9.6×` idle reduction on v2) |

### 2.2 Warm formatting head-to-head (`@wasm-fmt/*` vs `prettier@2.7.1`)

Measured on Node `v26.13.1` (`darwin`/`arm64`):

| Language | v2 cold median (ms) | v1 cold median (ms) | Small p50 v2 / v1 (ms) | Small speedup | Large p50 v2 / v1 (ms) | Large speedup |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `js` | 33.73 | 50.00 | 0.440 / 1.100 | `2.50×` | 4.660 / 10.784 | `2.31×` |
| `ts` | 32.86 | 178.13 | 0.392 / 1.239 | `3.16×` | 4.110 / 12.880 | `3.13×` |
| `json` | 17.66 | 41.55 | 0.142 / 0.398 | `2.80×` | 1.471 / 2.944 | `2.00×` |
| `html` | 17.55 | 38.52 | 0.059 / 0.737 | `12.49×` | 0.464 / 5.696 | `12.28×` |
| `css` | 20.45 | 41.51 | 0.091 / 1.160 | `12.75×` | 0.541 / 12.923 | `23.89×` |
| `markdown` | 16.57 | 42.43 | 0.032 / 0.889 | `27.78×` | 0.374 / 9.959 | `26.63×` |

### 2.3 New v2-only engines (Node `v26.13.1`)

| Language | Cold median (ms) | Small p50 (ms) | Small p95 (ms) | Large p50 (ms) | Large p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `clojure` | 24.54 | 0.014 | 0.018 | 0.156 | 0.321 |
| `python` | 20.79 | 0.097 | 0.104 | 0.533 | 0.586 |
| `sql` | 13.63 | 0.162 | 0.181 | 1.833 | 1.928 |
| `yaml` | 13.77 | 0.046 | 0.054 | 0.560 | 0.613 |
| `toml` | 13.10 | 0.034 | 0.042 | 0.309 | 0.357 |
| `shell` | 14.83 | 0.093 | 0.109 | 0.979 | 3.007 |
| `go` | 14.70 | 0.107 | 0.123 | 1.321 | 1.545 |

### 2.4 Real desktop E2E observations and caveats

- **Logseq 2.0.4 Beta (DB graph):** warm single-block JS median `31.5 ms` (`getBlock` IPC `10.4 ms`, SQLite `updateBlock` IPC `22.5 ms`); cold SQL first format `101.9 ms` (second run `53.5 ms`). Broken Clojure showed toast `"Code Formatter: invalid clojure syntax (line 1, col 18). Unclosed delimiter '['"` without mutating the block.
- **Logseq 0.10.15 (OG):** first click to formatted `408 ms`, double `updateBlock` IPC median `16.7 ms`, `0` WASM loaded.
- **Honest caveats:**
  - `web_fmt` output differs slightly from Prettier 2.7.1 on JS/TS/JSON (for example tabs vs spaces, single-line object formatting), so `smallOutBytes`/`largeOutBytes` differ between v2 and v1.
  - The `clojure` cold median (`24.54 ms`) reflects Node 26 TypeScript stripping when running the benchmark script against raw `.ts`; in production it is bundled directly inside `register-*.js`.
  - Logseq 2.0.4 `lsp://` does not populate `performance.getEntriesByType("resource")`.

## 3. Execution plan — 16 Codex review findings

All findings below came from the Codex review of `14da243` (`8 P1`, `7 P2`, `1 P3`). Source links point to the ported files on `feat/v2` (note that the tokenizer from `14da243:src/v2/edn.ts` now lives in [`src/v2/edn-lexer.ts`](../../src/v2/edn-lexer.ts)).

### 3.1 Preconditions

- Branch `feat/v2` contains the clean `vite-plus` port of `14da243` with `pnpm run check` passing.
- Each task below should be implemented minimally with a dedicated regression test covering the exact failure mode.

### 3.2 Tasks (P1 correctness and data-loss prevention)

#### Task 1 (P1): Resolve the batch target by page UUID, not name

- **File:** [`src/v2/register.ts`](../../src/v2/register.ts) (`formatPageCodeBlocks`)
- **Problem:** Logseq DB allows distinct pages such as `vim/keys` and `emacs/keys` to share the name `keys`. Calling `getPageBlocksTree("keys")` resolves the first match, so running **Format All Code Blocks** on the other page can overwrite blocks on a page the user never selected.
- **Fix:** For the command palette action, prefer `getCurrentPageBlocksTree()` or pass `currentPage.uuid`. For the page menu callback (which provides `{ page }`), resolve unambiguously by UUID or verify there is no duplicate page name; abort with a clear warning toast when the target is ambiguous.
- **Tests / Exit condition:** Add unit tests in [`src/v2/register.test.ts`](../../src/v2/register.test.ts) covering (a) palette command resolving by UUID / `getCurrentPageBlocksTree()`, and (b) page menu refusing to write on an ambiguous page name.

#### Task 2 (P1): Reject recovered syntax errors before writing formatter output

- **File:** [`src/v2/format.ts`](../../src/v2/format.ts) (`formatCode`)
- **Problem:** A non-throwing formatter return does not prove parsing succeeded. For example, `formatCode("[a]\nx=1\ny=", "toml")` returns `ok: true` with `[a]\ny=x = 1`, overwriting malformed source instead of reporting a syntax error.
- **Fix:** After any intentional dirty-paste repair and before accepting output, check parser diagnostics or run syntax verification for engines that perform error recovery (audit `@wasm-fmt/taplo_fmt` and sibling WASM engines for recovery behavior). Return `{ ok: false, error: { kind: "syntax_error", ... } }` whenever syntax errors are present.
- **Tests / Exit condition:** Add a regression test in [`src/v2/format.test.ts`](../../src/v2/format.test.ts) asserting `formatCode("[a]\nx=1\ny=", "toml")` returns `ok: false` with `error.kind === "syntax_error"`.

#### Task 3 (P1): Preserve significant trailing newlines in YAML scalars

- **File:** [`src/v2/format.ts`](../../src/v2/format.ts) (`formatCode`)
- **Problem:** Formatting `name:    |\n  hello\n` produces `name: |\n  hello` because `.replace(/\s+$/, "")` strips the final newline unconditionally, changing the parsed YAML scalar from `"hello\n"` to `"hello"`.
- **Fix:** Preserve language-significant trailing whitespace (at minimum for YAML block scalars such as literal `|` and folded `>` with default clip chomping) instead of applying a uniform trailing trim across all engines.
- **Tests / Exit condition:** Add a regression test in [`src/v2/format.test.ts`](../../src/v2/format.test.ts) verifying `name:    |\n  hello\n` preserves the trailing newline so the parsed scalar stays `"hello\n"`.

#### Task 4 (P1): Keep apostrophes inside Clojure symbols

- **File:** [`src/v2/edn-lexer.ts`](../../src/v2/edn-lexer.ts) (`isMacroBoundary`, split from `14da243:src/v2/edn.ts:90`)
- **Problem:** `'` starts a quote reader macro only at the beginning of a form, but is valid inside a symbol name. Because `isMacroBoundary` includes `'`, `tokenizeEdn` splits `(inc' x)` into `inc` + `'x`, so formatting rewrites it to `(inc 'x)`.
- **Fix:** Keep leading `'` quote dispatch in `scanPrefixOrAtom`, but remove `'` from `isMacroBoundary` so embedded apostrophes stay part of the symbol atom.
- **Tests / Exit condition:** Add tests in [`src/v2/edn.test.ts`](../../src/v2/edn.test.ts) verifying `(inc' x)` stays `(inc' x)` while `'(a b)` and `'foo` still parse as quote prefixes.

#### Task 5 (P1): Preserve PostgreSQL dollar-quoted strings

- **File:** [`src/v2/format.ts`](../../src/v2/format.ts) (`formatCode` / SQL dispatch)
- **Problem:** For a block tagged `postgres`, `SELECT $$hi  there$$;` formats to `SELECT\n  $$hi there\n$$;`, altering whitespace and injecting a newline inside the literal (and exposing dollar-quoted function bodies to corruption).
- **Fix:** Either switch/guard PostgreSQL handling so dollar-quoted literals are preserved verbatim or skip formatting blocks containing dollar-quoted strings (`$$...$$` / `$tag$...$tag$`) without writing them.
- **Tests / Exit condition:** Add a regression test in [`src/v2/format.test.ts`](../../src/v2/format.test.ts) ensuring `postgres`-tagged `SELECT $$hi  there$$;` never alters the literal contents.

#### Task 6 (P1): Format the focused editor buffer rather than stale block text

- **File:** [`src/v2/register.ts`](../../src/v2/register.ts) (`formatCurrentBlock` / `formatBlockByUuid`)
- **Problem:** When `Alt+Shift+F` runs while a CodeMirror editor still has focus, `getCurrentBlock()` and `getBlock()` read persisted text rather than the unsaved buffer edits visible in the editor, so a previously formatted block can report no change.
- **Fix:** Flush the focused editor buffer via `logseq.Editor.saveFocusedCodeEditorContent()` (when available) before reading the block, and ensure the formatted result updates the editor cleanly.
- **Tests / Exit condition:** Add a test in [`src/v2/register.test.ts`](../../src/v2/register.test.ts) verifying `saveFocusedCodeEditorContent` is awaited before `getBlock` when formatting the current block.

#### Task 7 (P1): Do not infer HTML for untagged JSX expressions

- **File:** [`src/v2/sanitize.ts`](../../src/v2/sanitize.ts) (`inferLanguage`)
- **Problem:** The paired-tag regex matches untagged JSX such as `<Item name={props.name}>Hello {props.name}</Item>`, inferring `html` and rewriting `name="{props.name}"` (turning a dynamic prop into a literal string).
- **Fix:** Reject HTML inference when the snippet contains PascalCase component tags or expression-valued attributes (`attr={...}`), returning `undefined` so the user is asked to set a language.
- **Tests / Exit condition:** Add tests in [`src/v2/sanitize.test.ts`](../../src/v2/sanitize.test.ts) verifying `<Item name={props.name}>Hello {props.name}</Item>` returns `undefined` while plain HTML like `<div><span>hi</span></div>` still infers `"html"`.

#### Task 8 (P1): Require one fenced region before replacing a Markdown block

- **File:** [`src/v2/block.ts`](../../src/v2/block.ts) (`parseCodeBlock`)
- **Problem:** Checking only the first and last lines treats two fenced blocks separated by prose as a single code block. With two JavaScript examples, the formatter treats the intervening backticks as template syntax and corrupts the note.
- **Fix:** Scan from line 1 to locate the first closing fence matching the opening fence length/character, and reject whole-block replacement if any nonblank content appears after that closing fence.
- **Tests / Exit condition:** Add a regression test in [`src/v2/block.test.ts`](../../src/v2/block.test.ts) confirming two fenced blocks separated by prose return `undefined`.

### 3.3 Tasks (P2 safety, fidelity, and compatibility)

#### Task 9 (P2): Recheck block contents before committing a batch update

- **File:** [`src/v2/register.ts`](../../src/v2/register.ts) (`formatPageCodeBlocks`)
- **Problem:** Batch formatting snapshots every block up front before loading WASM engines and awaiting earlier writes. If a user or collaborator edits a later block during that window, `updateBlock` overwrites the newer edit with stale formatted output.
- **Fix:** Re-read each block immediately before calling `updateBlock`; skip it (incrementing `skippedCount`) if its raw text, language, or block type changed since the snapshot.
- **Tests / Exit condition:** Add a test in [`src/v2/register.test.ts`](../../src/v2/register.test.ts) simulating a concurrent edit between snapshot and commit and verifying the modified block is not overwritten.

#### Task 10 (P2): Preserve leading indentation when saving native DB code blocks

- **File:** [`src/v2/register.ts`](../../src/v2/register.ts) (`formatBlockByUuid`, `formatPageCodeBlocks`)
- **Problem:** Logseq DB's `Editor.updateBlock` delegates to `save-block-aux!`, which trims the supplied string. A native Markdown code block starting with `    hello\n\n-   a` keeps its 4-space indent through the formatter, but saving strips it and turns indented code into prose.
- **Fix:** Use a whitespace-preserving write path if the Logseq DB SDK provides one; otherwise detect when leading whitespace would be lost on round-trip and skip the write (both single-block and batch).
- **Tests / Exit condition:** Add unit tests covering leading-indent preservation/skip in [`src/v2/register.test.ts`](../../src/v2/register.test.ts) and re-check against Logseq 2.0 Desktop if available.

#### Task 11 (P2): Distinguish Markdown front matter from a YAML document

- **File:** [`src/v2/sanitize.ts`](../../src/v2/sanitize.ts) (`inferLanguage`)
- **Problem:** An untagged Markdown block starting with `---\ntitle: Demo\n---` matches the YAML check regardless of its body. Formatting as YAML strips leading 4-space indentation from Markdown code paragraphs and relabels fenced blocks as `yaml`.
- **Fix:** Require stronger YAML evidence when a closing `---` front-matter delimiter is present followed by non-YAML/ambiguous content; return `undefined` in that case.
- **Tests / Exit condition:** Add regression tests in [`src/v2/sanitize.test.ts`](../../src/v2/sanitize.test.ts) verifying Markdown with YAML front matter returns `undefined` while pure YAML documents starting with `---` still infer `"yaml"`.

#### Task 12 (P2): Treat Clojure shebangs as line comments

- **File:** [`src/v2/edn-lexer.ts`](../../src/v2/edn-lexer.ts) (`scanDispatchToken`, split from `14da243:src/v2/edn.ts:275-281`)
- **Problem:** The fallback dispatch-tag branch consumes `#!` as a reader prefix, splitting `#!/usr/bin/env -S bb` so `bb` moves onto a new line and breaks the interpreter directive.
- **Fix:** Check `next === "!"` in `scanDispatchToken` and delegate to `scanCommentToken` (reading through end of line) before falling back to tagged literals.
- **Tests / Exit condition:** Add a test in [`src/v2/edn.test.ts`](../../src/v2/edn.test.ts) verifying `#!/usr/bin/env -S bb\n(println "hi")` preserves the shebang line intact.

#### Task 13 (P2): Pass the Zsh dialect to the shell formatter

- **File:** [`src/v2/format.ts`](../../src/v2/format.ts) (and [`src/v2/sanitize.ts`](../../src/v2/sanitize.ts) if tracking dialect)
- **Problem:** `zsh` is collapsed into `shell` and `shfmt` is invoked without a filename, so it parses as Bash and rejects valid Zsh syntax such as `print -l -- ${items[@]:#foo}`.
- **Fix:** Preserve the shell dialect (or raw normalized tag) through dispatch and pass a `.zsh` filename (or appropriate language option) to `@wasm-fmt/shfmt`.
- **Tests / Exit condition:** Add a test in [`src/v2/format.test.ts`](../../src/v2/format.test.ts) verifying `formatCode("print -l -- ${items[@]:#foo}", "zsh")` returns `ok: true`.

#### Task 14 (P2): Accept the language names stored by Logseq's DB picker

- **File:** [`src/v2/sanitize.ts`](../../src/v2/sanitize.ts) (`LANGUAGE_ALIASES`)
- **Problem:** Logseq's native language picker writes CodeMirror mode names verbatim, including `TypeScript-JSX` and `Vue.js Component`. Neither lowercased label exists in `LANGUAGE_ALIASES`, causing `unsupported_language`.
- **Fix:** Add the native picker labels (audit CodeMirror mode display names shipped in Logseq DB, including `"typescript-jsx": "tsx"` and `"vue.js component": "vue"`).
- **Tests / Exit condition:** Add unit tests in [`src/v2/sanitize.test.ts`](../../src/v2/sanitize.test.ts) and [`src/v2/block.test.ts`](../../src/v2/block.test.ts) covering native DB metadata with `TypeScript-JSX` and `Vue.js Component`.

#### Task 15 (P2): Resolve development WASM URLs against Vite's base URL

- **File:** [`src/v2/wasm.ts`](../../src/v2/wasm.ts) (`loadWasmBytes`)
- **Problem:** In `pnpm run dev`, Vite emits root-relative WASM URLs while `vite-plugin-logseq` injects an HTTP `<base>` tag. Resolving with `new URL(assetUrl, window.location.href)` ignores `<base>` and requests `/node_modules/...` from `file://` or `lsp://` instead of the Vite dev server.
- **Fix:** Resolve relative URLs against `document.baseURI` (falling back to `window.location.href` when `document` is unavailable).
- **Tests / Exit condition:** Add a focused test (for example `src/v2/wasm.test.ts`) verifying relative WASM URLs resolve against `document.baseURI` rather than `location.href` when a `<base>` element is set.

### 3.4 Task (P3 ergonomics)

#### Task 16 (P3): Recognize continued shell prompts during language inference

- **File:** [`src/v2/sanitize.ts`](../../src/v2/sanitize.ts) (`inferLanguage`, `stripShellPrompts`)
- **Problem:** `stripShellPrompts` accepts a `$` command ending in `\` followed by a `>` continuation line, but `inferLanguage` requires every non-empty non-comment line to start with `$`. The same pasted snippet formats when tagged `bash` but returns `missing_language` when untagged.
- **Fix:** Share a continuation-aware prompt predicate between `inferLanguage` and `stripShellPrompts` while still rejecting mixed command output.
- **Tests / Exit condition:** Add tests in [`src/v2/sanitize.test.ts`](../../src/v2/sanitize.test.ts) verifying continued `$ ... \\\n> ...` commands infer `"shell"` while commands followed by plain stdout still return `undefined`.

### 3.5 Task 17: Final verification, plan retirement, and PR #2 delivery

1. Keep `"version": "1.1.1"` in `package.json`.
2. Run:
   ```sh
   pnpm install --frozen-lockfile
   pnpm peers check
   pnpm run check
   gh repo-checks repository
   ```
3. Re-run `reviewer` and Codex CLI review against the full diff (note: a prior `codex exec` run hit a transient HTTP `429 Too Many Requests` when starting PR #2 implementation; retry when quota clears).
4. Retire this plan following [`docs/AGENTS.md` §4](../AGENTS.md#4-retiring-a-plan):
   - Add a `Plan retirement` table under `## Summary` in the PR description mapping every lasting section to its destination (`docs/architecture/overview.md`, `Why:` comments, tests, or follow-up issues).
   - Migrate any lasting constraints not yet documented.
   - Delete `docs/plans/0001-logseq-v2-handoff.md` and remove its entry from [`docs/README.md`](../README.md).
5. Open PR #2 against `master` titled:
   `feat(v2)!: add Logseq 2.0 WASM formatters with OG isolation`
   Validate with `gh repo-checks pr-title` and `gh repo-checks pr-body` (no agent attribution lines).
6. **Release impact:** squash-merging `feat(v2)!:` into `master` triggers `semantic-release` to bump `1.1.1` → `v2.0.0`, update `CHANGELOG.md`, and attach the plugin ZIP to a GitHub Release (`npmPublish: false`).

## 4. Risks and open questions

| Item | Type | Impact | Owner | Next step |
| --- | --- | --- | --- | --- |
| Logseq 2.0 DB `updateBlock` trims leading whitespace (`save-block-aux!`) | risk | Indented native code blocks lose leading spaces if written via `updateBlock` | unconfirmed | Address in Task 10; verify whether a whitespace-preserving write API exists in `@logseq/libs` `0.0.17` |
| `@wasm-fmt/*` error-recovery behavior outside TOML | risk | Other WASM engines might also return rewritten malformed output without throwing | unconfirmed | Audit engines during Task 2 |
| `web_fmt` vs Prettier formatting delta on JS/TS/JSON | follow-up | Output whitespace differs slightly from v1.1.1 Prettier defaults | unconfirmed | Document in release notes when shipping `v2.0.0` |
| Real desktop verification of all 16 fixes | follow-up | Headless Chrome validates iframe isolation and WASM loading, not Logseq CodeMirror internals | unconfirmed | Re-test on Logseq 2.0.4+ (and OG 0.10.15 if changed) before marking PR #2 ready |

## 5. Retirement

Retire this plan in its final delivery PR following [`docs/AGENTS.md` §4](../AGENTS.md#4-retiring-a-plan) (add the `Plan retirement` table under `## Summary` in the PR description, migrate lasting non-code knowledge, open follow-up issues, and delete this file).
