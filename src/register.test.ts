import { afterAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { registerV2Plugin } from "./register";

interface FakeCodeBlock {
  uuid: string;
  title: string;
  page?: { uuid?: string; id?: number };
  ":logseq.property.node/display-type": string;
  ":logseq.property.code/lang": string;
}

function dbCodeBlock(
  uuid: string,
  title: string,
  lang = "JavaScript",
  page?: { uuid?: string; id?: number }
): FakeCodeBlock {
  return {
    uuid,
    title,
    ...(page ? { page } : {}),
    ":logseq.property.node/display-type": ":code",
    ":logseq.property.code/lang": lang
  };
}

function createMockLogseq() {
  return {
    Editor: {
      getBlock: vi.fn<(uuid: string) => Promise<unknown>>(),
      updateBlock: vi.fn<(uuid: string, content: string) => Promise<void>>(),
      getCurrentBlock: vi.fn<() => Promise<unknown>>(),
      getCurrentPage: vi.fn<() => Promise<unknown>>(),
      getAllPages: vi.fn<() => Promise<unknown>>(),
      getPageBlocksTree: vi.fn<(page: string) => Promise<unknown>>(),
      checkEditing: vi.fn<() => Promise<unknown>>(),
      getEditingBlockContent: vi.fn<() => Promise<unknown>>(),
      registerBlockContextMenuItem: vi.fn<(label: string, action: (e: { uuid: string }) => Promise<void>) => void>(),
      registerSlashCommand: vi.fn<(label: string, action: (e: unknown) => Promise<void>) => void>()
    },
    App: {
      registerCommandPalette: vi.fn<(opts: unknown, action: () => Promise<void>) => void>(),
      registerPageMenuItem: vi.fn<(label: string, action: (e: { page: string }) => Promise<void>) => void>()
    },
    UI: {
      showMsg: vi.fn<(message: string, status: string) => Promise<void>>()
    }
  };
}

describe("v2 register and command handlers", () => {
  let mockLogseq: ReturnType<typeof createMockLogseq>;

  beforeEach(() => {
    mockLogseq = createMockLogseq();
    vi.stubGlobal("logseq", mockLogseq);
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  function getBlockMenuAction() {
    registerV2Plugin();
    const call = mockLogseq.Editor.registerBlockContextMenuItem.mock.calls[0];
    if (!call) {
      throw new Error("Expected block context menu item");
    }
    return call[1];
  }

  function getSlashCommandAction() {
    registerV2Plugin();
    const call = mockLogseq.Editor.registerSlashCommand.mock.calls[0];
    if (!call) {
      throw new Error("Expected slash command");
    }
    return call[1];
  }

  function getPageMenuAction() {
    registerV2Plugin();
    const call = mockLogseq.App.registerPageMenuItem.mock.calls[0];
    if (!call) {
      throw new Error("Expected page menu item");
    }
    return call[1];
  }

  function getFormatCurrentBlockPaletteAction() {
    registerV2Plugin();
    const call = mockLogseq.App.registerCommandPalette.mock.calls[0];
    if (!call) {
      throw new Error("Expected current-block command palette entry");
    }
    return call[1];
  }

  function getFormatCurrentPageAction() {
    registerV2Plugin();
    const call = mockLogseq.App.registerCommandPalette.mock.calls[1];
    if (!call) {
      throw new Error("Expected batch command palette entry");
    }
    return call[1];
  }

  /** Serves `getBlock` from the same list the page tree was built from, like the host does. */
  function stubPage(pageName: string, pageUuid: string, blocks: FakeCodeBlock[]) {
    mockLogseq.Editor.getCurrentPage.mockResolvedValue({ name: pageName, uuid: pageUuid });
    mockLogseq.Editor.getPageBlocksTree.mockResolvedValue(blocks);
    mockLogseq.Editor.getBlock.mockImplementation(async (uuid) => blocks.find((block) => block.uuid === uuid));
  }

  it("maps missing, unsupported, and syntax errors to toast notifications", async () => {
    const formatSelected = getBlockMenuAction();

    mockLogseq.Editor.getBlock.mockResolvedValue({
      uuid: "b-missing",
      title: "just ambiguous words",
      ":logseq.property.node/display-type": ":code"
    });
    await formatSelected({ uuid: "b-missing" });
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith(expect.stringContaining("set a language"), "warning");

    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-zig", "pub fn main() void {}", "zig"));
    await formatSelected({ uuid: "b-zig" });
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith(expect.stringContaining("zig"), "warning");

    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-syn", "[:find ?b :where [?b", "Clojure"));
    await formatSelected({ uuid: "b-syn" });
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith(expect.stringMatching(/invalid clojure.*line 1/i), "error");
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();
  });

  it("does not write over text that changed while the block was being formatted", async () => {
    const formatSelected = getBlockMenuAction();
    mockLogseq.Editor.getBlock
      .mockResolvedValueOnce(dbCodeBlock("b-race", "const a=1"))
      .mockResolvedValueOnce(dbCodeBlock("b-race", "const a = 1; // typed meanwhile"));

    await formatSelected({ uuid: "b-race" });

    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith(
      expect.stringContaining("changed while it was being formatted"),
      "info"
    );
  });

  it("updates DB code blocks with raw code and skips unchanged or invalid blocks", async () => {
    const formatSelected = getBlockMenuAction();

    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-1", "const a=1"));
    await formatSelected({ uuid: "b-1" });
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledWith("b-1", "const a = 1;");

    mockLogseq.Editor.updateBlock.mockClear();
    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-2", "const a = 1;"));
    await formatSelected({ uuid: "b-2" });
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();

    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-3", "[:find ?b :where [?b", "Clojure"));
    await formatSelected({ uuid: "b-3" });
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();
    expect(mockLogseq.UI.showMsg).toHaveBeenCalledWith(expect.stringContaining("invalid clojure"), "error");
  });

  it("explains why a block the engine would rewrite is left alone", async () => {
    const formatSelected = getBlockMenuAction();

    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-pg", "SELECT $$hi  there$$;", "PostgreSQL"));
    await formatSelected({ uuid: "b-pg" });
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith(
      "Code Formatter: left the sql block unchanged: the formatter rewrites the contents of dollar-quoted strings ($$...$$) (line 1, column 8).",
      "warning"
    );

    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-toml", "[a]\nx=1\ny=", "TOML"));
    await formatSelected({ uuid: "b-toml" });
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith(
      "Code Formatter: invalid toml syntax (line 3, col 3). invalid value",
      "error"
    );
  });

  it("leaves a DB code block untouched when saving would strip its indentation", async () => {
    const formatSelected = getBlockMenuAction();

    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-indent", "    hello\n\n-   a", "Markdown"));
    await formatSelected({ uuid: "b-indent" });

    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith(
      expect.stringContaining("leading and trailing whitespace"),
      "warning"
    );
  });

  it("formats the text in the editor even when it is not saved yet", async () => {
    const formatViaSlash = getSlashCommandAction();
    mockLogseq.Editor.getCurrentBlock.mockResolvedValue({ uuid: "b-buffer" });
    // The saved text is already formatted; the editor holds a newer, unformatted edit.
    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-buffer", "const a = 1;"));
    mockLogseq.Editor.checkEditing.mockResolvedValue("b-buffer");
    mockLogseq.Editor.getEditingBlockContent.mockResolvedValue("const b=2");

    await formatViaSlash({});

    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledWith("b-buffer", "const b = 2;");
    expect(mockLogseq.UI.showMsg).not.toHaveBeenCalled();
  });

  it("does not write over the block when the editor text changed while it was being formatted", async () => {
    const formatViaSlash = getSlashCommandAction();
    mockLogseq.Editor.getCurrentBlock.mockResolvedValue({ uuid: "b-buffer" });
    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-buffer", "const a = 1;"));
    mockLogseq.Editor.checkEditing.mockResolvedValue("b-buffer");
    mockLogseq.Editor.getEditingBlockContent
      .mockResolvedValueOnce("const b=2")
      .mockResolvedValueOnce("const b = 2; // typed meanwhile");

    await formatViaSlash({});

    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith(
      expect.stringContaining("changed while it was being formatted"),
      "info"
    );
  });

  it("formats the saved text when the block is not open in the editor", async () => {
    const formatViaSlash = getSlashCommandAction();
    mockLogseq.Editor.getCurrentBlock.mockResolvedValue({ uuid: "b-saved" });
    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-saved", "const a=1"));
    mockLogseq.Editor.checkEditing.mockResolvedValue(false);

    await formatViaSlash({});

    expect(mockLogseq.Editor.getEditingBlockContent).not.toHaveBeenCalled();
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledWith("b-saved", "const a = 1;");
  });

  it("leaves a block alone that is open in the editor while the rest of the page is formatted", async () => {
    const formatPage = getPageMenuAction();
    stubPage("demo", "page-demo", [dbCodeBlock("c-1", "const x=1"), dbCodeBlock("c-2", "const y=2")]);
    mockLogseq.Editor.checkEditing.mockResolvedValue("c-1");

    await formatPage({ page: "demo" });

    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledTimes(1);
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledWith("c-2", "const y = 2;");
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith("Code Formatter: formatted 1, 1 skipped.", "warning");
  });

  it("refuses DB YAML writes when trimming the trailing newline would alter a block scalar", async () => {
    const formatSelected = getBlockMenuAction();

    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-y1", "name:    |\n  hello\n", "YAML"));
    await formatSelected({ uuid: "b-y1" });
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith(
      expect.stringContaining("leading and trailing whitespace"),
      "warning"
    );

    mockLogseq.UI.showMsg.mockClear();
    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-y-strip", "name:    |-\n  hello\n", "YAML"));
    await formatSelected({ uuid: "b-y-strip" });
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledWith("b-y-strip", "name: |-\n  hello");

    mockLogseq.Editor.updateBlock.mockClear();
    // With an explicit indentation the formatter keeps trailing whitespace inside the scalar, which Logseq strips when saving.
    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-y2", "a: |2\n    hi  \n", "YAML"));
    await formatSelected({ uuid: "b-y2" });
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith(
      expect.stringContaining("leading and trailing whitespace"),
      "warning"
    );
  });

  it("refuses to write when DB content, language, storage, or line endings change during formatting", async () => {
    const formatSelected = getBlockMenuAction();

    // Editor buffer unchanged, but DB content changed concurrently (e.g. collaborator sync).
    mockLogseq.Editor.getBlock
      .mockResolvedValueOnce(dbCodeBlock("b-collab", "const saved=0"))
      .mockResolvedValueOnce(dbCodeBlock("b-collab", "const remote=9"));
    mockLogseq.Editor.checkEditing.mockResolvedValue("b-collab");
    mockLogseq.Editor.getEditingBlockContent.mockResolvedValue("const mine=2");
    await formatSelected({ uuid: "b-collab" });
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();

    // Only language changed in DB while formatting.
    mockLogseq.Editor.checkEditing.mockResolvedValue(false);
    mockLogseq.Editor.getBlock
      .mockResolvedValueOnce(dbCodeBlock("b-lang", "const a=1", "JavaScript"))
      .mockResolvedValueOnce(dbCodeBlock("b-lang", "const a=1", "Markdown"));
    await formatSelected({ uuid: "b-lang" });
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();

    // Only storage type changed (db-code -> fenced) with identical rawText and identical rawLanguage.
    mockLogseq.Editor.getBlock
      .mockResolvedValueOnce(dbCodeBlock("b-store", "```js\nconst a=1\n```", "js"))
      .mockResolvedValueOnce({ uuid: "b-store", title: "```js\nconst a=1\n```" });
    await formatSelected({ uuid: "b-store" });
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();

    // Only DB language changed while block remained open in editor with unchanged buffer & DB text.
    mockLogseq.Editor.checkEditing.mockResolvedValue("b-ed-lang");
    mockLogseq.Editor.getEditingBlockContent.mockResolvedValue("const mine=2");
    mockLogseq.Editor.getBlock
      .mockResolvedValueOnce(dbCodeBlock("b-ed-lang", "const saved=0", "JavaScript"))
      .mockResolvedValueOnce(dbCodeBlock("b-ed-lang", "const saved=0", "Markdown"));
    await formatSelected({ uuid: "b-ed-lang" });
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();

    // Block transitioned from not-editing to editing during formatting.
    mockLogseq.Editor.checkEditing.mockResolvedValueOnce(false).mockResolvedValueOnce("b-enter-ed");
    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-enter-ed", "const a=1"));
    await formatSelected({ uuid: "b-enter-ed" });
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();

    // Significant CRLF change inside SQL string literal must not be ignored by snapshot comparison.
    mockLogseq.Editor.checkEditing.mockResolvedValue(false);
    mockLogseq.Editor.getBlock
      .mockResolvedValueOnce(dbCodeBlock("b-crlf", "SELECT 'a\nb'", "SQL"))
      .mockResolvedValueOnce(dbCodeBlock("b-crlf", "SELECT 'a\r\nb'", "SQL"));
    await formatSelected({ uuid: "b-crlf" });
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();

    // Native DB shell block ending in an escaped space must be refused by trailing-whitespace guard.
    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-sh-space", "echo   hello\\ ", "bash"));
    await formatSelected({ uuid: "b-sh-space" });
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith(
      expect.stringContaining("leading and trailing whitespace"),
      "warning"
    );
  });

  it("executes slash command with event uuid and alt+shift+f palette shortcut", async () => {
    const formatViaSlash = getSlashCommandAction();
    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-evt", "const x=1"));
    mockLogseq.Editor.checkEditing.mockResolvedValue(false);
    await formatViaSlash({ uuid: "b-evt" });
    expect(mockLogseq.Editor.getCurrentBlock).not.toHaveBeenCalled();
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledWith("b-evt", "const x = 1;");

    mockLogseq.Editor.updateBlock.mockClear();
    const formatShortcut = getFormatCurrentBlockPaletteAction();
    mockLogseq.Editor.getCurrentBlock.mockResolvedValue({ uuid: "b-key" });
    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("b-key", "const y=2"));
    await formatShortcut();
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledWith("b-key", "const y = 2;");
  });

  it("skips a block moved to another page or being edited even when stored text is already formatted", async () => {
    const formatPage = getPageMenuAction();
    const blocks = [
      dbCodeBlock("m-1", "const x=1", "JavaScript", { uuid: "page-a" }),
      dbCodeBlock("m-2", "const y=2", "JavaScript", { uuid: "page-a" })
    ];
    stubPage("demo", "page-a", blocks);
    mockLogseq.Editor.updateBlock.mockImplementation(async (uuid) => {
      if (uuid === "m-1") {
        blocks[1]!.page = { uuid: "page-b" };
      }
    });
    await formatPage({ page: "demo" });
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledTimes(1);
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledWith("m-1", "const x = 1;");
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith("Code Formatter: formatted 1, 1 skipped.", "warning");

    // Host shape: `getPageBlocksTree` returns `{ page: { id } }` while `getBlock` returns `{ page: { id, uuid } }`.
    mockLogseq.Editor.updateBlock.mockClear();
    mockLogseq.Editor.getCurrentPage.mockResolvedValue({ name: "demo", uuid: "page-a" });
    mockLogseq.Editor.getPageBlocksTree.mockResolvedValue([dbCodeBlock("h-1", "const z=3", "JavaScript", { id: 42 })]);
    mockLogseq.Editor.getBlock.mockResolvedValue(
      dbCodeBlock("h-1", "const z=3", "JavaScript", { id: 42, uuid: "page-a" })
    );
    mockLogseq.Editor.checkEditing.mockResolvedValue(false);
    await formatPage({ page: "demo" });
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledWith("h-1", "const z = 3;");

    // Tree node without page metadata, but `getBlock` reveals block moved to another page uuid.
    mockLogseq.Editor.updateBlock.mockClear();
    mockLogseq.Editor.getPageBlocksTree.mockResolvedValue([dbCodeBlock("h-2", "const z=3", "JavaScript")]);
    mockLogseq.Editor.getBlock.mockResolvedValue(dbCodeBlock("h-2", "const z=3", "JavaScript", { uuid: "page-b" }));
    await formatPage({ page: "demo" });
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();

    // Stored text is already formatted, but block is open in editor -> must report skipped, not all formatted.
    mockLogseq.Editor.updateBlock.mockClear();
    stubPage("demo", "page-a", [dbCodeBlock("e-1", "const a = 1;")]);
    mockLogseq.Editor.checkEditing.mockResolvedValue("e-1");
    await formatPage({ page: "demo" });
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith("Code Formatter: formatted 0, 1 skipped.", "warning");
  });

  it("resolves unique page-menu targets on home view (null currentPage) and supports nameless current pages", async () => {
    const formatPage = getPageMenuAction();
    mockLogseq.Editor.getCurrentPage.mockResolvedValue(null);
    mockLogseq.Editor.getAllPages.mockResolvedValue([{ name: "Jan 2nd, 2027", uuid: "journal-uuid" }]);
    const journalBlock = dbCodeBlock("j-1", "const a=1");
    mockLogseq.Editor.getPageBlocksTree.mockResolvedValue([journalBlock]);
    mockLogseq.Editor.getBlock.mockResolvedValue(journalBlock);
    mockLogseq.Editor.checkEditing.mockResolvedValue(false);

    await formatPage({ page: "Jan 2nd, 2027" });
    expect(mockLogseq.Editor.getPageBlocksTree).toHaveBeenCalledWith("journal-uuid");
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledWith("j-1", "const a = 1;");

    // Duplicate names in getAllPages must still be refused.
    mockLogseq.Editor.getPageBlocksTree.mockClear();
    mockLogseq.Editor.getAllPages.mockResolvedValue([
      { name: "keys", uuid: "u-vim" },
      { name: "keys", uuid: "u-emacs" }
    ]);
    await formatPage({ page: "keys" });
    expect(mockLogseq.Editor.getPageBlocksTree).not.toHaveBeenCalled();

    // Command palette works even when currentPage.name is null.
    const formatCurrentPage = getFormatCurrentPageAction();
    mockLogseq.Editor.getCurrentPage.mockResolvedValue({ name: null, uuid: "nameless-uuid" });
    mockLogseq.Editor.getPageBlocksTree.mockResolvedValue([]);
    await formatCurrentPage();
    expect(mockLogseq.Editor.getPageBlocksTree).toHaveBeenCalledWith("nameless-uuid");
  });

  it("widens the outer fence when Markdown formatting turns tilde fences into backticks", async () => {
    const formatSelected = getBlockMenuAction();
    mockLogseq.Editor.checkEditing.mockResolvedValue(false);
    mockLogseq.Editor.getBlock.mockResolvedValue({
      uuid: "b-md-fence",
      title: "```markdown\n~~~js\nconst x=1\n~~~\n\nHello\n```"
    });
    await formatSelected({ uuid: "b-md-fence" });
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledTimes(1);
    const written = mockLogseq.Editor.updateBlock.mock.calls[0]?.[1];
    expect(written?.startsWith("````markdown\n")).toBe(true);
    expect(written?.endsWith("\n````")).toBe(true);
  });

  it("preserves CRLF inside fenced SQL string literals and treats already-formatted blocks as unchanged", async () => {
    const formatSelected = getBlockMenuAction();
    mockLogseq.Editor.checkEditing.mockResolvedValue(false);
    mockLogseq.Editor.getBlock.mockResolvedValue({
      uuid: "b-sql-crlf",
      title: "```sql\nSELECT 'a\r\nb'\n```"
    });
    await formatSelected({ uuid: "b-sql-crlf" });
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledWith("b-sql-crlf", "```sql\nSELECT\n  'a\r\nb'\n```");

    mockLogseq.Editor.updateBlock.mockClear();
    mockLogseq.Editor.getBlock.mockResolvedValue({
      uuid: "b-sql-crlf-done",
      title: "```sql\nSELECT\n  'a\r\nb'\n```"
    });
    await formatSelected({ uuid: "b-sql-crlf-done" });
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();

    // CRLF fenced TOML and YAML blocks must still format cleanly.
    mockLogseq.Editor.getBlock.mockResolvedValue({
      uuid: "b-toml-crlf",
      title: "```toml\r\na=1\r\nb=2\r\n```"
    });
    await formatSelected({ uuid: "b-toml-crlf" });
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledWith("b-toml-crlf", "```toml\na = 1\nb = 2\n```");
  });

  it("skips a block that was deleted while the page was being formatted", async () => {
    const formatPage = getPageMenuAction();
    stubPage("demo", "page-demo", [dbCodeBlock("d-1", "const x=1")]);
    mockLogseq.Editor.getBlock.mockResolvedValue(undefined);

    await formatPage({ page: "demo" });

    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith("Code Formatter: formatted 0, 1 skipped.", "warning");
  });

  it("batch formats all code blocks on a page and summarizes results", async () => {
    const formatPage = getPageMenuAction();
    stubPage("demo", "page-demo", [
      dbCodeBlock("p-1", "const x=1"),
      dbCodeBlock("p-2", "const y = 2;"),
      dbCodeBlock("p-3", "broken", "unknownlang")
    ]);

    await formatPage({ page: "demo" });

    expect(mockLogseq.Editor.getPageBlocksTree).toHaveBeenCalledWith("page-demo");
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledTimes(1);
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledWith("p-1", "const x = 1;");
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith(
      "Code Formatter: formatted 1, 1 unchanged, 1 skipped.",
      "warning"
    );
  });

  it("does not overwrite a block edited while the page was being formatted", async () => {
    const formatPage = getPageMenuAction();
    const blocks = [dbCodeBlock("c-1", "const x=1"), dbCodeBlock("c-2", "const y=2")];
    stubPage("demo", "page-demo", blocks);
    mockLogseq.Editor.updateBlock.mockImplementation(async (uuid) => {
      if (uuid === "c-1") {
        // Someone edits the second block while the first one is being written.
        blocks[1]!.title = "const y = 2; // edited";
      }
    });

    await formatPage({ page: "demo" });

    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledTimes(1);
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledWith("c-1", "const x = 1;");
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith("Code Formatter: formatted 1, 1 skipped.", "warning");
  });

  it("resolves the current page by uuid instead of its name", async () => {
    const formatCurrentPage = getFormatCurrentPageAction();
    stubPage("keys", "page-uuid", []);

    await formatCurrentPage();

    expect(mockLogseq.Editor.getPageBlocksTree).toHaveBeenCalledWith("page-uuid");
    expect(mockLogseq.Editor.getPageBlocksTree).not.toHaveBeenCalledWith("keys");
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith(
      "Code Formatter: no code blocks found on this page.",
      "info"
    );
  });

  it("refuses a page-menu run when the clicked name is not the open page and is ambiguous", async () => {
    const formatPage = getPageMenuAction();
    stubPage("other", "page-other", []);
    mockLogseq.Editor.getAllPages.mockResolvedValue([
      { name: "keys", uuid: "u-vim" },
      { name: "keys", uuid: "u-emacs" }
    ]);

    await formatPage({ page: "keys" });

    expect(mockLogseq.Editor.getPageBlocksTree).not.toHaveBeenCalled();
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith(expect.stringContaining('page named "keys"'), "warning");
  });

  it("registers context menu, slash command, palette shortcuts, and page menu", () => {
    registerV2Plugin();
    expect(mockLogseq.Editor.registerBlockContextMenuItem).toHaveBeenCalledTimes(1);
    expect(mockLogseq.Editor.registerSlashCommand).toHaveBeenCalledTimes(1);
    expect(mockLogseq.App.registerCommandPalette).toHaveBeenCalledTimes(2);
    expect(mockLogseq.App.registerCommandPalette).toHaveBeenCalledWith(
      expect.objectContaining({ keybinding: { mode: "global", binding: "alt+shift+f" } }),
      expect.any(Function)
    );
    expect(mockLogseq.App.registerPageMenuItem).toHaveBeenCalledTimes(1);
  });
});
