import "@logseq/libs";
import prettier from "prettier/standalone";
import { logseq as plugin } from "../package.json";
import { languageMap } from "./language-map";
import { getBlockInfo } from "./utils";

function main() {
  console.info(`#${plugin.id}: MAIN`);
  logseq.Editor.registerBlockContextMenuItem("Format Code", async ({ uuid }) => {
    const block = await logseq.Editor.getBlock(uuid);
    if (typeof block?.content !== "string") {
      return;
    }
    const info = getBlockInfo(block.content);
    if (!info.isCodeBlock || info.meta.language === "unsupported") {
      return;
    }
    const { language, code } = info.meta;
    const formatted = prettier.format(code, languageMap[language]);
    const fenced = `\`\`\`${language}\n${formatted}\n\`\`\``;
    // Why: CodeMirror redraws the block when the temporary prefix breaks the opening fence.
    await logseq.Editor.updateBlock(uuid, `\u200B${fenced}`);
    await logseq.Editor.updateBlock(uuid, fenced);
  });
}

logseq.ready(main).catch(console.error);
