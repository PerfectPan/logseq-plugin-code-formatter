import type { Plugin } from "prettier";
import parserBabel from "prettier/parser-babel";
import parserHTML from "prettier/parser-html";
import parserMarkdown from "prettier/parser-markdown";
import parserCSS from "prettier/parser-postcss";
import parserTypeScript from "prettier/parser-typescript";

const javascript = { parser: "babel", plugins: [parserBabel] };
const typescript = { parser: "typescript", plugins: [parserTypeScript] };
const css = { parser: "css", plugins: [parserCSS] };

export const languageMap = {
  js: javascript,
  javascript,
  json: { parser: "json", plugins: [parserBabel] },
  ts: typescript,
  typescript,
  html: { parser: "html", plugins: [parserHTML] },
  css,
  less: css,
  scss: css,
  markdown: { parser: "markdown", plugins: [parserMarkdown] }
} satisfies Record<string, { parser: string; plugins: Plugin[] }>;
