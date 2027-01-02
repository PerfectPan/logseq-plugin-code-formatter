# Plugin runtime and packaging

Logseq Desktop reads the plugin manifest and opens `dist/index.html` in an iframe. The HTML loads its JavaScript relative to the extracted plugin directory. The bundle includes the SDK, Prettier standalone 2.7.1, and the parsers needed for the supported fence tags. Formatting requires no network access.

The [entry point](../../src/main.ts) waits for SDK readiness, dynamically loads [`src/v1/register.ts`](../../src/v1/register.ts), registers **Format Code** on the block context menu, and reads the selected block by UUID. The [fence parser](../../src/v1/block.ts) examines the first and last lines and resolves the lowercased tag against the [language map](../../src/v1/languages.ts). Missing content, ordinary text, and unsupported tags produce no editor writes.

For supported fences the entry point runs Prettier, rebuilds the fence, and waits for two SDK writes to the same block. The first carries a transient `\u200B` prefix so CodeMirror redraws the fence. The second stores the clean formatted block. The [menu handler tests](../../src/v1/register.test.ts) cover the write order and final text. Reloading an unpacked build in Logseq Desktop also exercises the host renderer.
