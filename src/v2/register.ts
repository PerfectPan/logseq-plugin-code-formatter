import * as z from "zod/mini";
import { type ParsedCodeBlock, collectCodeBlocksFromTree, parseCodeBlock, serializeFormattedBlock } from "./block";
import { type FormatError, formatCode } from "./format";

type ToastStatus = "success" | "warning" | "error" | "info";

interface ToastPayload {
  message: string;
  status: ToastStatus;
}

const slashEventSchema = z.object({
  uuid: z.catch(z.optional(z.string()), undefined)
});

const treeArraySchema = z.array(z.unknown());

const currentPageSchema = z.object({
  name: z.catch(z.optional(z.string()), undefined),
  uuid: z.catch(z.optional(z.string()), undefined)
});

const FORMAT_ERROR_MESSAGES: {
  [K in FormatError["kind"]]: (error: Extract<FormatError, { kind: K }>) => ToastPayload;
} = {
  missing_language: () => ({
    message: "Code Formatter: please set a language for this code block.",
    status: "warning"
  }),
  unsupported_language: (error) => ({
    message: `Code Formatter: language "${error.language}" is not supported yet.`,
    status: "warning"
  }),
  syntax_error: (error) => {
    const location =
      error.line !== undefined
        ? error.column !== undefined
          ? ` (line ${error.line}, col ${error.column})`
          : ` (line ${error.line})`
        : "";
    return {
      message: `Code Formatter: invalid ${error.language} syntax${location}. ${error.message}`,
      status: "error"
    };
  },
  engine_load_failed: (error) => ({
    message: `Code Formatter: failed to load ${error.language} formatter (${error.message}).`,
    status: "error"
  })
};

function mapFormatErrorToToast(error: FormatError): ToastPayload {
  switch (error.kind) {
    case "missing_language":
      return FORMAT_ERROR_MESSAGES.missing_language(error);
    case "unsupported_language":
      return FORMAT_ERROR_MESSAGES.unsupported_language(error);
    case "syntax_error":
      return FORMAT_ERROR_MESSAGES.syntax_error(error);
    case "engine_load_failed":
      return FORMAT_ERROR_MESSAGES.engine_load_failed(error);
    default: {
      const exhaustive: never = error;
      throw new Error(`Unhandled format error: ${JSON.stringify(exhaustive)}`);
    }
  }
}

async function notify(payload: ToastPayload): Promise<void> {
  if (typeof logseq.UI.showMsg === "function") {
    await logseq.UI.showMsg(payload.message, payload.status);
  }
}

async function formatParsedBlock(
  parsed: ParsedCodeBlock
): Promise<
  { status: "formatted"; nextText: string } | { status: "unchanged" } | { status: "skipped"; error: FormatError }
> {
  const result = await formatCode(parsed.code, parsed.rawLanguage);
  if (!result.ok) {
    return { status: "skipped", error: result.error };
  }

  const nextText = serializeFormattedBlock(parsed, result.code, result.language);
  const normalizedExisting = parsed.rawText.replace(/\r\n?/g, "\n").replace(/\s+$/, "");
  if (nextText === normalizedExisting) {
    return { status: "unchanged" };
  }

  return { status: "formatted", nextText };
}

async function formatBlockByUuid(uuid: string): Promise<"formatted" | "unchanged" | "skipped"> {
  const block = await logseq.Editor.getBlock(uuid);
  const parsed = parseCodeBlock(block);
  if (!parsed) {
    await notify({
      message: "Code Formatter: selected block is not a code block.",
      status: "info"
    });
    return "skipped";
  }

  const outcome = await formatParsedBlock(parsed);
  if (outcome.status === "skipped") {
    await notify(mapFormatErrorToToast(outcome.error));
    return "skipped";
  }
  if (outcome.status === "unchanged") {
    return "unchanged";
  }

  await logseq.Editor.updateBlock(uuid, outcome.nextText);
  return "formatted";
}

async function formatCurrentBlock(): Promise<void> {
  const block = await logseq.Editor.getCurrentBlock();
  if (!block?.uuid) {
    await notify({
      message: "Code Formatter: no active block selected.",
      status: "info"
    });
    return;
  }
  await formatBlockByUuid(block.uuid);
}

async function formatPageCodeBlocks(pageName?: string): Promise<void> {
  const rawCurrentPage: unknown = pageName ? undefined : await logseq.Editor.getCurrentPage();
  const parsedPage = currentPageSchema.safeParse(rawCurrentPage);
  const targetPage = pageName ?? (parsedPage.success ? (parsedPage.data.name ?? parsedPage.data.uuid) : undefined);
  if (!targetPage) {
    await notify({
      message: "Code Formatter: open a page first to format all code blocks.",
      status: "info"
    });
    return;
  }

  const rawTree: unknown = await logseq.Editor.getPageBlocksTree(targetPage);
  const parsedTree = treeArraySchema.safeParse(rawTree);
  const codeBlocks = collectCodeBlocksFromTree(parsedTree.success ? parsedTree.data : []);
  if (codeBlocks.length === 0) {
    await notify({
      message: "Code Formatter: no code blocks found on this page.",
      status: "info"
    });
    return;
  }

  let formattedCount = 0;
  let unchangedCount = 0;
  let skippedCount = 0;

  for (const parsed of codeBlocks) {
    const outcome = await formatParsedBlock(parsed);
    if (outcome.status === "skipped") {
      skippedCount += 1;
      continue;
    }
    if (outcome.status === "unchanged") {
      unchangedCount += 1;
      continue;
    }

    await logseq.Editor.updateBlock(parsed.uuid, outcome.nextText);
    formattedCount += 1;
  }

  if (formattedCount === 0 && skippedCount === 0) {
    await notify({
      message: `Code Formatter: all ${unchangedCount} code block(s) are already formatted.`,
      status: "success"
    });
    return;
  }

  const parts = [`formatted ${formattedCount}`];
  if (unchangedCount > 0) {
    parts.push(`${unchangedCount} unchanged`);
  }
  if (skippedCount > 0) {
    parts.push(`${skippedCount} skipped`);
  }

  await notify({
    message: `Code Formatter: ${parts.join(", ")}.`,
    status: skippedCount > 0 ? "warning" : "success"
  });
}

export function registerV2Plugin(): void {
  logseq.Editor.registerBlockContextMenuItem("Format Code", async ({ uuid }) => {
    await formatBlockByUuid(uuid);
  });

  logseq.Editor.registerSlashCommand("Format Code", async (event: unknown) => {
    const parsedEvent = slashEventSchema.safeParse(event);
    const uuid = parsedEvent.success ? parsedEvent.data.uuid : undefined;
    if (uuid) {
      await formatBlockByUuid(uuid);
    } else {
      await formatCurrentBlock();
    }
  });

  logseq.App.registerCommandPalette(
    {
      key: "format-current-code-block",
      label: "Format Code: Format current code block",
      keybinding: { mode: "global", binding: "alt+shift+f" }
    },
    async () => {
      await formatCurrentBlock();
    }
  );

  logseq.App.registerCommandPalette(
    {
      key: "format-page-code-blocks",
      label: "Format Code: Format all code blocks on current page"
    },
    async () => {
      await formatPageCodeBlocks();
    }
  );

  logseq.App.registerPageMenuItem("Format All Code Blocks", async ({ page }) => {
    await formatPageCodeBlocks(page);
  });
}
