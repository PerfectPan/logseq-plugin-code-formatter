import { describe, expect, it } from "vite-plus/test";
import { getLegacyBlockInfo } from "./block";

describe("getLegacyBlockInfo", () => {
  it("parses supported fenced code blocks", () => {
    expect(getLegacyBlockInfo("```js\nconst a=1\n```")).toEqual({
      isCodeBlock: true,
      meta: {
        language: "js",
        code: "const a=1"
      }
    });
  });

  it("marks unknown fenced languages as unsupported", () => {
    expect(getLegacyBlockInfo("```python\nprint(1)\n```")).toEqual({
      isCodeBlock: true,
      meta: {
        language: "unsupported",
        code: "print(1)"
      }
    });
  });

  it("returns false for non-fenced blocks", () => {
    expect(getLegacyBlockInfo("plain text")).toEqual({ isCodeBlock: false });
  });
});
