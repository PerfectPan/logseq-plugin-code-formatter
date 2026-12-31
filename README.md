# Logseq Plugin Code Formatter

English | [简体中文](README.zh-CN.md)

Format a fenced code block in Logseq Desktop from its block context menu. Version 1.1.1 bundles Prettier 2.7.1 and its parsers, so formatting works offline.

## Features

- Format JavaScript, JSON, TypeScript, HTML, CSS, Less, SCSS, and Markdown in place.
- Select the parser from the opening fence. Both short and long JavaScript and TypeScript tags work.

## Installation

Download and extract the plugin ZIP from [GitHub Releases](https://github.com/PerfectPan/logseq-plugin-code-formatter/releases). Enable developer mode in Logseq Desktop, open **Plugins → Load unpacked plugin**, and select the extracted folder containing `package.json`.

## Quick start

Paste the following into a single block, then right-click the block bullet and choose **Format Code**.

````markdown
```js
const add=(a,b)=>a+b
```
````

## Usage

Tag the fence with `js`, `javascript`, `json`, `ts`, `typescript`, `html`, `css`, `less`, `scss`, or `markdown`. Tags are case-insensitive. **Format Code** skips ordinary text and unsupported languages.

![Formatting a fenced code block from its context menu](./assets/usage.gif)

## Contributing

See the [contribution guide](CONTRIBUTING.md) for setup, checks, and pull requests.

## License

[MIT](LICENSE)
