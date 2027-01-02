import type { Plugin } from "prettier";
import parserBabel from "prettier/parser-babel";
import parserTypeScript from "prettier/parser-typescript";
import parserHTML from "prettier/parser-html";
import parserMarkdown from "prettier/parser-markdown";
import parserCSS from "prettier/parser-postcss";

export type LegacyLanguage =
  | "js"
  | "json"
  | "javascript"
  | "ts"
  | "typescript"
  | "html"
  | "css"
  | "less"
  | "scss"
  | "markdown";

interface LegacyPrettierOption {
  parser: string;
  plugins: Plugin[];
}

export const legacyLanguageMap: Record<LegacyLanguage, LegacyPrettierOption> = {
  js: {
    parser: "babel",
    plugins: [parserBabel]
  },
  json: {
    parser: "json",
    plugins: [parserBabel]
  },
  javascript: {
    parser: "babel",
    plugins: [parserBabel]
  },
  typescript: {
    parser: "typescript",
    plugins: [parserTypeScript]
  },
  ts: {
    parser: "typescript",
    plugins: [parserTypeScript]
  },
  html: {
    parser: "html",
    plugins: [parserHTML]
  },
  css: {
    parser: "css",
    plugins: [parserCSS]
  },
  less: {
    parser: "css",
    plugins: [parserCSS]
  },
  scss: {
    parser: "css",
    plugins: [parserCSS]
  },
  markdown: {
    parser: "markdown",
    plugins: [parserMarkdown]
  }
};
