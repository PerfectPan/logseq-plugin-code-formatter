import prettier from "prettier/standalone";
import { getLegacyBlockInfo } from "./block";
import { legacyLanguageMap } from "./languages";

export function registerLegacyPlugin(): void {
  logseq.Editor.registerBlockContextMenuItem("Format Code", async ({ uuid }) => {
    const block = await logseq.Editor.getBlock(uuid);
    if (!block || typeof block.content !== "string") {
      return;
    }

    const { isCodeBlock, meta } = getLegacyBlockInfo(block.content);
    if (!isCodeBlock || !meta) {
      return;
    }

    const { language, code } = meta;
    if (language === "unsupported") {
      return;
    }

    const formattedCode = prettier.format(code, legacyLanguageMap[language]);

    // Why: Legacy Logseq OG requires a transient text change to force CodeMirror re-render.
    await logseq.Editor.updateBlock(uuid, `\u200B\`\`\`${language}\n${formattedCode}\n\`\`\``);
    await logseq.Editor.updateBlock(uuid, `\`\`\`${language}\n${formattedCode}\n\`\`\``);
  });
}
