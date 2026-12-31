import process from "node:process";
import { runDocTranslations } from "@perfectpan/lint-config/doc-translations";

process.exitCode = runDocTranslations({
  sources: ["README.md"],
  translations: ["README.zh-CN.md"],
  translationOf: () => "README.zh-CN.md",
  header: (source) => `> 中文阅读版。以英文原文 ${source} 为准。`,
  stamp: true
});
