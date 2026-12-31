> 中文阅读版。以英文原文 README.md 为准。

<!-- source-blob: 49f5e5446cb64bdd11d77bcdaf655972800dd906 -->

# Logseq 代码格式化插件

[English](README.md) | 简体中文

在 Logseq 桌面端，通过块的右键菜单格式化围栏代码块。1.1.1 版内置 Prettier 2.7.1 和解析器，断网也能使用。

## 功能

- 在原块中格式化 JavaScript、JSON、TypeScript、HTML、CSS、Less、SCSS 和 Markdown。
- 根据起始围栏的语言标签选择解析器。JavaScript 和 TypeScript 都支持全称和缩写。

## 安装

从 [GitHub Releases](https://github.com/PerfectPan/logseq-plugin-code-formatter/releases) 下载并解压插件 ZIP。在 Logseq 桌面端启用开发者模式，打开**插件 → 加载未打包的插件**，选择解压后包含 `package.json` 的文件夹。

## 快速开始

把下面的内容粘贴到同一个块中，右键点击块前的圆点，选择 **Format Code**。

````markdown
```js
const add=(a,b)=>a+b
```
````

## 用法

围栏支持 `js`、`javascript`、`json`、`ts`、`typescript`、`html`、`css`、`less`、`scss` 和 `markdown` 标签，大小写均可。**Format Code** 会跳过普通文本和不支持的语言。

![通过块的右键菜单格式化围栏代码块](./assets/usage.gif)

## 参与贡献

开发环境、检查命令和提交 PR 的步骤见[贡献指南](CONTRIBUTING.md)。

## 许可证

[MIT](LICENSE)
