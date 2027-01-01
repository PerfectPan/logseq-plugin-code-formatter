# Plugin runtime and packaging

Logseq Desktop reads the plugin manifest (`package.json`, with `icon.svg` and `supportsDB: true`) and opens `dist/index.html` in an iframe using relative `./assets/` URLs. All formatting runs offline inside the iframe with no external network requests.

## Dual-host entry and chunk isolation

The [entry point](../../src/main.ts) calls [`detectHost`](../../src/host.ts) once after `logseq.ready`. Because `@logseq/libs` `_makeUserProxy` appends the namespace string (`"app"`) when no arguments are provided, `detectHost` passes an explicit `undefined` (`app.getInfo(undefined)`) and validates the result with `zod/mini`. Any missing API, error, or unrecognized shape fails closed to the legacy path.

Dynamic `import()` boundaries isolate the two runtimes into separate Vite/Rolldown chunks:

- **Logseq 2.0 (DB):** loads [`src/v2/register.ts`](../../src/v2/register.ts) without loading the legacy Prettier bundle.
- **Logseq OG (file-based):** loads [`src/legacy/register.ts`](../../src/legacy/register.ts) with Prettier standalone 2.7.1 and zero WebAssembly fetches.

## Logseq 2.0 formatting pipeline

- **Block reading & writing:** [`src/v2/block.ts`](../../src/v2/block.ts) parses both native DB `:code` nodes (raw code in `:block/title`, `:logseq.property.node/display-type = :code`, `:logseq.property.code/lang`) and fenced Markdown blocks. Formatted DB `:code` nodes are written back as raw text because Logseq owns the read-only node properties.
- **Tag normalization, inference & dirty-paste cleanup:** [`src/v2/sanitize.ts`](../../src/v2/sanitize.ts) normalizes aliases, runs conservative inference when no tag is set, and cleans shell prompts and relaxed or escaped JSON snippets before formatting.
- **Engine dispatch & lazy WASM loading:** [`src/v2/format.ts`](../../src/v2/format.ts) maps 22 canonical languages to 8 `@wasm-fmt/*` engines loaded on first use via [`src/v2/wasm.ts`](../../src/v2/wasm.ts) (Node filesystem read in Vitest, `fetch` under `http(s)://`/`lsp://`, and `XMLHttpRequest` fallback under `file://`).
- **Pure-TS EDN formatter:** Clojure, ClojureScript, EDN, and Logseq Datalog queries run in-process through [`src/v2/edn.ts`](../../src/v2/edn.ts) and [`src/v2/edn-lexer.ts`](../../src/v2/edn-lexer.ts) with zero WASM overhead and line/column syntax errors.
- **Commands & feedback:** [`src/v2/register.ts`](../../src/v2/register.ts) registers the block context menu (**Format Code**), slash command (`/Format Code`), command palette entries (including global `alt+shift+f`), and page menu (**Format All Code Blocks**). Structured `FormatError` values map exhaustively to toast messages without mutating blocks on failure.

## Logseq OG legacy pipeline

[`src/legacy/block.ts`](../../src/legacy/block.ts) recognizes fenced blocks and resolves the lowercased tag against [`src/legacy/languages.ts`](../../src/legacy/languages.ts). [`src/legacy/register.ts`](../../src/legacy/register.ts) formats with Prettier standalone 2.7.1 and performs the two sequential `updateBlock` writes (the first prefixed with `\u200B`) so Logseq OG's CodeMirror instance redraws the fence.

## Packaging and verification

`pnpm run build` runs `vp build` (Rolldown, `target: "chrome108"`, `assetsInlineLimit: 0`) followed by [`scripts/optimize-wasm.mjs`](../../scripts/optimize-wasm.mjs), which losslessly strips WebAssembly custom sections (`id === 0`) and validates every output module with `WebAssembly.validate`.

The [build-artifact test](../../test/build-artifact.test.ts) verifies the release ZIP composition (`dist`, `icon.svg`, `README.md`, `LICENSE`, `package.json`, `< 4.8 MiB`, 8 non-component `.wasm` modules) and drives [`test/browser-harness.ts`](../../test/browser-harness.ts) in headless Chrome (when available) to confirm physical chunk isolation, real WASM fetching on v2, and double-write behavior on OG.
