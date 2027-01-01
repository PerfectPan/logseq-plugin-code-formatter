import { createRequire } from "node:module";
import process from "node:process";
import { defineLint, fmt } from "@perfectpan/lint-config/vite-plus";
import { defineConfig } from "vite-plus";

// Why: This CommonJS package exposes its plugin factory on exports.default.
const { default: logseqDevPlugin }: typeof import("vite-plugin-logseq") = createRequire(import.meta.url)(
  "vite-plugin-logseq"
);

export default defineConfig({
  base: "./",
  // Why: The development plugin needs a listening HTTP server. Vitest uses middleware mode.
  plugins: process.env.VITEST ? [] : [logseqDevPlugin()],
  build: { target: "chrome108", assetsInlineLimit: 0 },
  fmt: { ...fmt, ignorePatterns: [...fmt.ignorePatterns, "dist/**", "coverage/**", "**/*.md", "assets/**"] },
  lint: defineLint({ ignorePatterns: ["dist/**", "coverage/**"] })
});
