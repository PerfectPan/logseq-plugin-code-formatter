import { afterAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { registerV2Plugin } from "./register";

function createMockLogseq() {
  return {
    Editor: {
      getBlock: vi.fn<() => Promise<unknown>>(),
      updateBlock: vi.fn<(uuid: string, content: string) => Promise<void>>(),
      getCurrentBlock: vi.fn<() => Promise<unknown>>(),
      getCurrentPage: vi.fn<() => Promise<unknown>>(),
      getPageBlocksTree: vi.fn<() => Promise<unknown>>(),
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

  function getPageMenuAction() {
    registerV2Plugin();
    const call = mockLogseq.App.registerPageMenuItem.mock.calls[0];
    if (!call) {
      throw new Error("Expected page menu item");
    }
    return call[1];
  }

  it("maps missing, unsupported, and syntax errors to toast notifications", async () => {
    const formatSelected = getBlockMenuAction();

    mockLogseq.Editor.getBlock.mockResolvedValueOnce({
      uuid: "b-missing",
      title: "just ambiguous words",
      ":logseq.property.node/display-type": ":code"
    });
    await formatSelected({ uuid: "b-missing" });
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith(expect.stringContaining("set a language"), "warning");

    mockLogseq.Editor.getBlock.mockResolvedValueOnce({
      uuid: "b-zig",
      title: "pub fn main() void {}",
      ":logseq.property.node/display-type": ":code",
      ":logseq.property.code/lang": "zig"
    });
    await formatSelected({ uuid: "b-zig" });
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith(expect.stringContaining("zig"), "warning");

    mockLogseq.Editor.getBlock.mockResolvedValueOnce({
      uuid: "b-syn",
      title: "[:find ?b :where [?b",
      ":logseq.property.node/display-type": ":code",
      ":logseq.property.code/lang": "Clojure"
    });
    await formatSelected({ uuid: "b-syn" });
    expect(mockLogseq.UI.showMsg).toHaveBeenLastCalledWith(expect.stringMatching(/invalid clojure.*line 1/i), "error");
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();
  });

  it("updates DB code blocks with raw code and skips unchanged or invalid blocks", async () => {
    const formatSelected = getBlockMenuAction();

    mockLogseq.Editor.getBlock.mockResolvedValueOnce({
      uuid: "b-1",
      title: "const a=1",
      ":logseq.property.node/display-type": ":code",
      ":logseq.property.code/lang": "JavaScript"
    });
    await formatSelected({ uuid: "b-1" });
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledWith("b-1", "const a = 1;");

    mockLogseq.Editor.updateBlock.mockClear();
    mockLogseq.Editor.getBlock.mockResolvedValueOnce({
      uuid: "b-2",
      title: "const a = 1;",
      ":logseq.property.node/display-type": ":code",
      ":logseq.property.code/lang": "JavaScript"
    });
    await formatSelected({ uuid: "b-2" });
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();

    mockLogseq.Editor.getBlock.mockResolvedValueOnce({
      uuid: "b-3",
      title: "[:find ?b :where [?b",
      ":logseq.property.node/display-type": ":code",
      ":logseq.property.code/lang": "Clojure"
    });
    await formatSelected({ uuid: "b-3" });
    expect(mockLogseq.Editor.updateBlock).not.toHaveBeenCalled();
    expect(mockLogseq.UI.showMsg).toHaveBeenCalledWith(expect.stringContaining("invalid clojure"), "error");
  });

  it("batch formats all code blocks on a page and summarizes results", async () => {
    const formatPage = getPageMenuAction();
    mockLogseq.Editor.getPageBlocksTree.mockResolvedValue([
      {
        uuid: "p-1",
        title: "const x=1",
        ":logseq.property.node/display-type": ":code",
        ":logseq.property.code/lang": "JavaScript"
      },
      {
        uuid: "p-2",
        title: "const y = 2;",
        ":logseq.property.node/display-type": ":code",
        ":logseq.property.code/lang": "JavaScript"
      },
      {
        uuid: "p-3",
        title: "broken",
        ":logseq.property.node/display-type": ":code",
        ":logseq.property.code/lang": "unknownlang"
      }
    ]);

    await formatPage({ page: "Demo" });

    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledTimes(1);
    expect(mockLogseq.Editor.updateBlock).toHaveBeenCalledWith("p-1", "const x = 1;");
    expect(mockLogseq.UI.showMsg).toHaveBeenCalledWith(
      "Code Formatter: formatted 1, 1 unchanged, 1 skipped.",
      "warning"
    );
  });

  it("falls back to page uuid when currentPage.name is null", async () => {
    registerV2Plugin();
    const paletteCall = mockLogseq.App.registerCommandPalette.mock.calls[1];
    if (!paletteCall) {
      throw new Error("Expected batch command palette entry");
    }
    const formatCurrentPage = paletteCall[1];
    mockLogseq.Editor.getCurrentPage.mockResolvedValue({ name: null, uuid: "page-uuid" });
    mockLogseq.Editor.getPageBlocksTree.mockResolvedValue([]);

    await formatCurrentPage();

    expect(mockLogseq.Editor.getPageBlocksTree).toHaveBeenCalledWith("page-uuid");
    expect(mockLogseq.UI.showMsg).toHaveBeenCalledWith("Code Formatter: no code blocks found on this page.", "info");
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
