import * as z from "zod/mini";
import {
  type ParsedCodeBlock,
  type StoredBlockState,
  collectCodeBlocksFromTree,
  collectStoredStatesFromTree,
  parseCodeBlock,
  readStoredBlockState,
  serializeFormattedBlock
} from "./block";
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

const allPagesSchema = z.array(currentPageSchema);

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
  }),
  unsupported_construct: (error) => ({
    message: `Code Formatter: left the ${error.language} block unchanged: ${error.message}.`,
    status: "warning"
  }),
  unsafe_write: () => ({
    message:
      "Code Formatter: left this code block unchanged: Logseq removes leading and trailing whitespace when saving it.",
    status: "warning"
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
    case "unsupported_construct":
      return FORMAT_ERROR_MESSAGES.unsupported_construct(error);
    case "unsafe_write":
      return FORMAT_ERROR_MESSAGES.unsafe_write(error);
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
  const result = await formatCode(parsed.code, parsed.rawLanguage, parsed.storage);
  if (!result.ok) {
    return { status: "skipped", error: result.error };
  }

  const nextText = serializeFormattedBlock(parsed, result.code, result.language);
  const unchanged =
    parsed.storage === "db-code" ? nextText === parsed.rawText : nextText === parsed.rawText.replace(/[ \t\n]+$/, "");
  if (unchanged) {
    return { status: "unchanged" };
  }
  // Why: `Editor.updateBlock` goes through `save-block-aux!`, which trims both ends of the text.
  // A fenced block always starts with its fence, so this can only hit native DB code blocks.
  if (parsed.storage === "db-code" && /^\s|\s$/.test(nextText)) {
    return { status: "skipped", error: { kind: "unsafe_write" } };
  }
  // Why: if the formatted body contains a closing fence of the same or greater length, the
  // serialized block would split on reload.
  if (parsed.storage === "fenced" && parseCodeBlock({ uuid: parsed.uuid, title: nextText }) === undefined) {
    return { status: "skipped", error: { kind: "unsafe_write" } };
  }

  return { status: "formatted", nextText };
}

interface BlockSnapshot {
  parsed: ParsedCodeBlock;
  stored: StoredBlockState;
  /** The text came from the main editor's buffer rather than from the saved block. */
  fromEditor: boolean;
  targetPageUuid: string | undefined;
}

// Why: `getPageBlocksTree` returns `{ page: { id } }` (DataScript pull `[*]`), whereas `getBlock`
// returns `{ page: { id, uuid } }`. Comparing structured fields avoids rejecting unchanged blocks
// when one read has only `id` and the other has both `id` and `uuid`, while still catching moves.
function hasSameBlockLocation(snapshot: BlockSnapshot, current: StoredBlockState): boolean {
  const prev = snapshot.stored.pageRef;
  const next = current.pageRef;
  const targetUuid = snapshot.targetPageUuid;
  if (targetUuid !== undefined && next?.uuid !== undefined && next.uuid !== targetUuid) {
    return false;
  }
  if (!prev || !next) {
    return prev === next || (prev === undefined && targetUuid !== undefined);
  }
  let matched = targetUuid !== undefined && next.uuid === targetUuid;
  for (const field of ["uuid", "id", "raw"] as const) {
    if (prev[field] !== undefined && next[field] !== undefined) {
      if (prev[field] !== next[field]) {
        return false;
      }
      matched = true;
    }
  }
  return matched;
}

// Why: Logseq saves the block being edited only after its input has been idle for a few hundred
// milliseconds, so the saved text can lag behind the editor. Formatting the saved text reports
// "unchanged" for a block that still needs it, and writing it replaces the editor content with
// older text. While the block is open in the main editor, its buffer is the text to format.
async function readBlockToFormat(uuid: string): Promise<BlockSnapshot | undefined> {
  const block = await logseq.Editor.getBlock(uuid);
  const stored = readStoredBlockState(block);
  if (!block || !stored) {
    return undefined;
  }
  if ((await logseq.Editor.checkEditing()) !== uuid) {
    const parsed = parseCodeBlock(block);
    return parsed ? { parsed, stored, fromEditor: false, targetPageUuid: undefined } : undefined;
  }
  const buffer = await logseq.Editor.getEditingBlockContent();
  const fromEditor = typeof buffer === "string";
  const parsed = fromEditor ? parseCodeBlock({ ...block, title: buffer, content: buffer }) : parseCodeBlock(block);
  return parsed ? { parsed, stored, fromEditor, targetPageUuid: undefined } : undefined;
}

// Why: the write is safe only when both the DB record (storage, language, page, and saved text)
// and any active editor buffer still match the snapshot verbatim (including line endings).
async function isSnapshotCurrent(snapshot: BlockSnapshot): Promise<boolean> {
  const currentBlock = await logseq.Editor.getBlock(snapshot.parsed.uuid);
  const currentStored = readStoredBlockState(currentBlock);
  if (
    !currentStored ||
    currentStored.storage !== snapshot.stored.storage ||
    currentStored.rawLanguage !== snapshot.stored.rawLanguage ||
    !hasSameBlockLocation(snapshot, currentStored)
  ) {
    return false;
  }
  if ((await logseq.Editor.checkEditing()) === snapshot.parsed.uuid) {
    return (
      snapshot.fromEditor &&
      currentStored.rawText === snapshot.stored.rawText &&
      (await logseq.Editor.getEditingBlockContent()) === snapshot.parsed.rawText
    );
  }
  const currentParsed = parseCodeBlock(currentBlock);
  return (
    currentParsed !== undefined &&
    currentParsed.storage === snapshot.parsed.storage &&
    currentParsed.rawLanguage === snapshot.parsed.rawLanguage &&
    currentStored.rawText === snapshot.parsed.rawText
  );
}

async function writeIfUnchanged(snapshot: BlockSnapshot, nextText: string): Promise<boolean> {
  if (!(await isSnapshotCurrent(snapshot))) {
    return false;
  }
  await logseq.Editor.updateBlock(snapshot.parsed.uuid, nextText);
  return true;
}

async function formatBlockByUuid(uuid: string): Promise<"formatted" | "unchanged" | "skipped"> {
  const snapshot = await readBlockToFormat(uuid);
  if (!snapshot) {
    await notify({
      message: "Code Formatter: selected block is not a code block.",
      status: "info"
    });
    return "skipped";
  }

  const outcome = await formatParsedBlock(snapshot.parsed);
  if (outcome.status === "skipped") {
    await notify(mapFormatErrorToToast(outcome.error));
    return "skipped";
  }
  if (outcome.status === "unchanged") {
    return "unchanged";
  }

  if (!(await writeIfUnchanged(snapshot, outcome.nextText))) {
    await notify({
      message:
        "Code Formatter: this block changed while it was being formatted. Run it again to format the latest text.",
      status: "info"
    });
    return "skipped";
  }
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

// Why: Logseq DB resolves a page name to the first page that has it as `:block/name`, so
// namespaced pages sharing a name (`vim/keys`, `emacs/keys`) can send the batch to the wrong
// page. Only a UUID is unambiguous: prefer the open page when its name matches, or resolve via
// `getAllPages` (e.g. today's journal on the home view) only when the name is unique graph-wide.
async function resolvePageTree(
  pageName: string | undefined
): Promise<{ status: "resolved"; tree: unknown; pageUuid: string } | { status: "unresolved" }> {
  const rawCurrentPage: unknown = await logseq.Editor.getCurrentPage();
  const parsedPage = currentPageSchema.safeParse(rawCurrentPage);
  const currentPage = parsedPage.success ? parsedPage.data : undefined;
  if (pageName === undefined) {
    if (!currentPage?.uuid) {
      return { status: "unresolved" };
    }
    return {
      status: "resolved",
      tree: await logseq.Editor.getPageBlocksTree(currentPage.uuid),
      pageUuid: currentPage.uuid
    };
  }
  const lowerTarget = pageName.toLowerCase();
  if (currentPage?.uuid && currentPage.name?.toLowerCase() === lowerTarget) {
    return {
      status: "resolved",
      tree: await logseq.Editor.getPageBlocksTree(currentPage.uuid),
      pageUuid: currentPage.uuid
    };
  }
  if (typeof logseq.Editor.getAllPages === "function") {
    const parsedAll = allPagesSchema.safeParse(await logseq.Editor.getAllPages());
    if (parsedAll.success) {
      const matches = parsedAll.data.filter((p) => p.uuid && p.name?.toLowerCase() === lowerTarget);
      const uniqueUuid = matches.length === 1 ? matches[0]?.uuid : undefined;
      if (uniqueUuid) {
        return { status: "resolved", tree: await logseq.Editor.getPageBlocksTree(uniqueUuid), pageUuid: uniqueUuid };
      }
    }
  }
  return { status: "unresolved" };
}

async function formatPageCodeBlocks(pageName?: string): Promise<void> {
  const resolved = await resolvePageTree(pageName);
  if (resolved.status === "unresolved") {
    await notify(
      pageName === undefined
        ? { message: "Code Formatter: open a page first to format all code blocks.", status: "info" }
        : {
            message: `Code Formatter: could not tell which page named "${pageName}" you meant, so no code block was formatted.`,
            status: "warning"
          }
    );
    return;
  }

  const parsedTree = treeArraySchema.safeParse(resolved.tree);
  const treeNodes = parsedTree.success ? parsedTree.data : [];
  const codeBlocks = collectCodeBlocksFromTree(treeNodes);
  if (codeBlocks.length === 0) {
    await notify({
      message: "Code Formatter: no code blocks found on this page.",
      status: "info"
    });
    return;
  }
  const storedStates = collectStoredStatesFromTree(treeNodes);

  let formattedCount = 0;
  let unchangedCount = 0;
  let skippedCount = 0;

  for (const parsed of codeBlocks) {
    // Why: check editing status before deciding `unchanged`, because an edited block may hold
    // unsaved changes even when its stored text is already formatted.
    if ((await logseq.Editor.checkEditing()) === parsed.uuid) {
      skippedCount += 1;
      continue;
    }
    const outcome = await formatParsedBlock(parsed);
    if (outcome.status === "skipped") {
      skippedCount += 1;
      continue;
    }
    if (outcome.status === "unchanged") {
      unchangedCount += 1;
      continue;
    }
    const stored = storedStates.get(parsed.uuid) ?? {
      rawText: parsed.rawText,
      storage: parsed.storage,
      rawLanguage: parsed.rawLanguage,
      pageRef: undefined
    };
    const snapshot: BlockSnapshot = { parsed, stored, fromEditor: false, targetPageUuid: resolved.pageUuid };
    if (!(await writeIfUnchanged(snapshot, outcome.nextText))) {
      skippedCount += 1;
      continue;
    }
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
