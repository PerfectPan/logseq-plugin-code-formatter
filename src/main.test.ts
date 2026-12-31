import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vite-plus/test";

vi.mock("@logseq/libs", () => ({}));
const getBlock = vi.fn<() => Promise<{ content: string | null } | null>>();
const updateBlock = vi.fn<(uuid: string, content: string) => Promise<void>>();
type Action = (event: { uuid: string }) => Promise<void>;
const menu = new Map<string, Action>();

beforeAll(async () => {
  vi.stubGlobal("logseq", {
    ready: async (main: () => void) => main(),
    Editor: {
      getBlock,
      updateBlock,
      registerBlockContextMenuItem: (label: string, action: Action) => menu.set(label, action)
    }
  });
  await import("./main");
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  updateBlock.mockReset();
  getBlock.mockReset();
});

function formatSelectedBlock() {
  const action = menu.get("Format Code");
  if (!action) {
    throw new Error("Expected a registered block context menu item");
  }
  return action({ uuid: "selected" });
}

it("waits for the transient fence write before storing the formatted block", async () => {
  expect([...menu.keys()]).toEqual(["Format Code"]);
  getBlock.mockResolvedValue({ content: "```JS\nconst x=1\n```" });
  const started = Promise.withResolvers<void>();
  const firstWrite = Promise.withResolvers<void>();
  updateBlock.mockImplementationOnce(() => {
    started.resolve();
    return firstWrite.promise;
  });
  const action = formatSelectedBlock();
  await started.promise;
  const clean = "```js\nconst x = 1;\n\n```";
  expect(updateBlock.mock.calls).toEqual([["selected", `\u200B${clean}`]]);
  firstWrite.resolve();
  await action;
  expect(getBlock).toHaveBeenCalledWith("selected");
  expect(updateBlock.mock.calls).toEqual([
    ["selected", `\u200B${clean}`],
    ["selected", clean]
  ]);
});

it.each([
  ["js", "const x=1", "const x = 1;\n"],
  ["javascript", "const x=1", "const x = 1;\n"],
  ["json", '{"a":1,"b":2}', '{ "a": 1, "b": 2 }\n'],
  ["ts", "const x:number=1", "const x: number = 1;\n"],
  ["typescript", "const x:number=1", "const x: number = 1;\n"],
  ["html", "<div><span>hi</span></div>", "<div><span>hi</span></div>\n"],
  ["css", "a{color:red}", "a {\n  color: red;\n}\n"],
  ["less", "a{color:red}", "a {\n  color: red;\n}\n"],
  ["scss", "a{color:red}", "a {\n  color: red;\n}\n"],
  ["markdown", "#   Hello", "# Hello\n"]
])("formats a %s fence through its configured parser", async (language, input, output) => {
  getBlock.mockResolvedValue({ content: `\`\`\`${language}\n${input}\n\`\`\`` });
  await formatSelectedBlock();
  const fenced = `\`\`\`${language}\n${output}\n\`\`\``;
  expect(updateBlock.mock.calls).toEqual([
    ["selected", `\u200B${fenced}`],
    ["selected", fenced]
  ]);
});

it.each([null, { content: null }, { content: "a paragraph" }, { content: "```python\npass\n```" }])(
  "skips an unformattable block (%j)",
  async (block) => {
    getBlock.mockResolvedValue(block);
    await formatSelectedBlock();
    expect(updateBlock).not.toHaveBeenCalled();
  }
);
