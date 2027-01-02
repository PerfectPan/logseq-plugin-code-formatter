import "@logseq/libs";
import { logseq as pluginMeta } from "../package.json";

async function main() {
  console.info(`#${pluginMeta.id}: MAIN (v1)`);
  const { registerLegacyPlugin } = await import("./v1/register");
  registerLegacyPlugin();
}

logseq.ready(main).catch(console.error);
