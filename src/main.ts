import "@logseq/libs";
import { logseq as pluginMeta } from "../package.json";
import { detectHost } from "./host";

const pluginId = pluginMeta.id;

async function main() {
  const host = await detectHost(logseq.App);
  console.info(`#${pluginId}: MAIN (${host.isV2 ? "v2" : "legacy"}, host=${host.version ?? "unknown"})`);

  if (host.isV2) {
    const { registerV2Plugin } = await import("./v2/register");
    registerV2Plugin();
  } else {
    const { registerLegacyPlugin } = await import("./legacy/register");
    registerLegacyPlugin();
  }
}

logseq.ready(main).catch(console.error);
