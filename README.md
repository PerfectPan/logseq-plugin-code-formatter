# Logseq Plugin Code Formatter

English | [简体中文](README.zh-CN.md)

Format code blocks offline in both Logseq 2.0 (DB) and Logseq OG (file-based). The plugin probes the host at startup and isolates the Logseq 2.0 lazy WebAssembly + EDN engine from the Logseq OG Prettier 2.7.1 bundle, with zero configuration required.

## Features

- Support both Logseq 2.0 (DB `:code` blocks and fenced blocks) and Logseq OG (fenced blocks) from a single plugin package.
- Format 23 canonical languages on Logseq 2.0 using lazy-loaded WebAssembly formatters (`@wasm-fmt/*`) plus a built-in pure TypeScript Clojure/EDN/Datalog formatter.
- Keep Logseq OG startup and formatting unchanged with an isolated Prettier 2.7.1 chunk that never downloads WASM assets.
- Clean common dirty pastes before formatting on Logseq 2.0, including shell `$` prompts, wrapped JSON strings, single-quoted keys, and trailing commas.
- Report missing language tags, unsupported languages, syntax errors (with line/column when available), and engine load failures as toast notifications without overwriting your block.
- Leave a block untouched when JSON, TOML, YAML, or SQL checks fail, when output guards detect altered TOML/YAML data, SQL tokens, or JSX text spacing, or when saving a native DB block would strip significant leading or trailing whitespace (single-block runs explain why; page-wide runs report the skipped count).

## Installation

Download and extract the plugin ZIP from [GitHub Releases](https://github.com/PerfectPan/logseq-plugin-code-formatter/releases). Enable developer mode in Logseq Desktop, open **Plugins → Load unpacked plugin**, and select the extracted folder containing `package.json`.

### Build from source

```sh
pnpm install --frozen-lockfile
pnpm run build
```

## Quick start

On Logseq 2.0, create a code block, choose a language (for example **JavaScript**), paste unformatted code, and press `Alt+Shift+F` or run `/Format Code`.

On Logseq OG, paste the following into a single block, then right-click the block bullet and choose **Format Code**.

````markdown
```js
const add=(a,b)=>a+b
```
````

## Usage

### Commands

| Command | Logseq 2.0 (DB) | Logseq OG |
| --- | --- | --- |
| Block context menu **Format Code** | Yes | Yes |
| Slash command `/Format Code` | Yes | No |
| Global shortcut `Alt+Shift+F` / Command Palette **Format Code: Format current code block** | Yes | No |
| Page menu **Format All Code Blocks** / Command Palette **Format Code: Format all code blocks on current page** | Yes | No |

### Supported languages

- **Logseq 2.0 (DB):** JavaScript (`js`, `mjs`, `cjs`, `node`), JSX, TypeScript (`ts`, `mts`, `cts`), TSX, JSON, JSONC (`json5`), HTML (`htm`), Vue, Svelte, Astro, CSS, SCSS, Sass, Less, GraphQL (`gql`), Markdown (`md`), YAML (`yml`), SQL (`postgres`, `postgresql`, `mysql`, `sqlite`, `MS SQL`, `MariaDB SQL`), TOML, Shell (`sh`, `bash`, `zsh`, `console`, `terminal`), Python (`py`, `python3`), Go (`golang`), and Clojure/EDN/Datalog (`clj`, `cljs`, `cljc`, `clojurescript`, `edn`, `datalog`, `query`).
- **Logseq OG:** `js`, `javascript`, `json`, `ts`, `typescript`, `html`, `css`, `less`, `scss`, and `markdown` (case-insensitive).

When a Logseq 2.0 block has no language tag, the plugin applies conservative heuristics for unambiguous snippets (Datalog queries, JSON, HTML, SQL, shell shebangs or `$` prompts, Go, Python, TOML, and YAML) and otherwise leaves the block untouched with a warning toast. Common JSX expressions and Markdown documents with YAML front matter are rejected by these heuristics so they require an explicit language tag.

TOML and YAML are parsed before and after formatting to check data equivalence, strict JSON is validated before formatting, and SQL output is checked against its scanned token stream (with known parser/engine limits documented in `docs/architecture/overview.md`). Shell blocks tagged `zsh` are parsed as zsh.

## Contributing

See the [contribution guide](CONTRIBUTING.md) for setup, checks, and pull requests.

## License

[MIT](LICENSE)
