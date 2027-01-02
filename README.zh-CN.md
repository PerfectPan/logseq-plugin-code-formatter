> 中文阅读版。以英文原文 README.md 为准。

<!-- source-blob: e34552315260337e40e256c4b69a5853a67fc587 -->

# Logseq 代码格式化插件

[English](README.md) | 简体中文

在 Logseq 2.0（DB 架构）与 Logseq OG（文件架构）中离线格式化代码块。插件在启动时探测宿主版本，并将 Logseq 2.0 的按需加载 WebAssembly + EDN 引擎与 Logseq OG 的 Prettier 2.7.1 bundle 物理隔离，无需任何配置。

## 功能

- 在同一个插件包内同时支持 Logseq 2.0（DB `:code` 节点与围栏代码块）和 Logseq OG（围栏代码块）。
- 在 Logseq 2.0 上通过按需加载的 WebAssembly 格式化器（`@wasm-fmt/*`）和内置纯 TypeScript Clojure/EDN/Datalog 格式化器支持 23 种规范语言。
- 保持 Logseq OG 的行为不变：仅加载独立的 Prettier 2.7.1 chunk，不拉取任何 WASM 资源。
- 在 Logseq 2.0 上格式化前自动清理常见脏粘贴，包括 shell `$` 提示符、被转义包裹的 JSON 字符串、单引号/未加引号的键名以及尾随逗号。
- 对缺失语言标签、不支持的语言、语法错误（尽可能含行列号）以及引擎加载失败弹出提示消息，不会覆盖原有代码块内容。
- JSON、TOML、YAML 或 SQL 校验失败、输出守卫检测到 TOML/YAML 数据、SQL token 或 JSX 文本空格变化，或保存原生 DB 代码块会剥离有意义的首尾空白时保持代码块不变（单块操作会提示原因，整页批量操作汇总跳过数量）。

## 安装

从 [GitHub Releases](https://github.com/PerfectPan/logseq-plugin-code-formatter/releases) 下载并解压插件 ZIP。在 Logseq 桌面端启用开发者模式，打开**插件 → 加载未打包的插件**，选择解压后包含 `package.json` 的文件夹。

### 从源码构建

```sh
pnpm install --frozen-lockfile
pnpm run build
```

## 快速开始

在 Logseq 2.0 中创建代码块并选择语言（例如 **JavaScript**），粘贴未格式化的代码后按下 `Alt+Shift+F` 或执行 `/Format Code`。

在 Logseq OG 中把下面的内容粘贴到同一个块中，右键点击块前的圆点，选择 **Format Code**。

````markdown
```js
const add=(a,b)=>a+b
```
````

## 用法

### 命令

| 命令 | Logseq 2.0 (DB) | Logseq OG |
| --- | --- | --- |
| 块右键菜单 **Format Code** | 支持 | 支持 |
| 斜杠命令 `/Format Code` | 支持 | 不支持 |
| 全局快捷键 `Alt+Shift+F` / 命令面板 **Format Code: Format current code block** | 支持 | 不支持 |
| 页面菜单 **Format All Code Blocks** / 命令面板 **Format Code: Format all code blocks on current page** | 支持 | 不支持 |

### 支持的语言

- **Logseq 2.0 (DB)：** JavaScript（`js`、`mjs`、`cjs`、`node`）、JSX、TypeScript（`ts`、`mts`、`cts`）、TSX、JSON、JSONC（`json5`）、HTML（`htm`）、Vue、Svelte、Astro、CSS、SCSS、Sass、Less、GraphQL（`gql`）、Markdown（`md`）、YAML（`yml`）、SQL（`postgres`、`postgresql`、`mysql`、`sqlite`、`MS SQL`、`MariaDB SQL`）、TOML、Shell（`sh`、`bash`、`zsh`、`console`、`terminal`）、Python（`py`、`python3`）、Go（`golang`），以及 Clojure/EDN/Datalog（`clj`、`cljs`、`cljc`、`clojurescript`、`edn`、`datalog`、`query`）。
- **Logseq OG：** `js`、`javascript`、`json`、`ts`、`typescript`、`html`、`css`、`less`、`scss` 和 `markdown`（不区分大小写）。

当 Logseq 2.0 代码块没有语言标签时，插件会对特征明确的片段（Datalog 查询、JSON、HTML、SQL、shell shebang 或 `$` 提示符、Go、Python、TOML、YAML）做保守启发式推断；信号模糊时跳过写入并给出警告提示。常见的 JSX 表达式与带 YAML front matter 正文的 Markdown 会被启发式规则拒绝，需要显式标注语言标签。

TOML 和 YAML 在格式化前后都会解析并校验数据等价性，严格 JSON 在格式化前先校验语法，SQL 输出会比对词法 token 序列（已知的解析器与引擎边界见 `docs/architecture/overview.md`）。标签为 `zsh` 的 shell 代码块按 zsh 解析。

## 参与贡献

开发环境、检查命令和提交 PR 的步骤见[贡献指南](CONTRIBUTING.md)。

## 许可证

[MIT](LICENSE)
