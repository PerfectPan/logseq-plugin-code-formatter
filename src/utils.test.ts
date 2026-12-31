import { expect, it } from "vite-plus/test";
import { getBlockInfo } from "./utils";

it.each(["js", "javascript", "json", "ts", "typescript", "html", "css", "less", "scss", "markdown", "JS"])(
  "recognizes a %s fence and retains its body",
  (tag) => {
    expect(getBlockInfo(`\`\`\`${tag}\nfirst\nsecond\n\`\`\``)).toEqual({
      isCodeBlock: true,
      meta: { language: tag.toLowerCase(), code: "first\nsecond" }
    });
  }
);

it.each(["python", "constructor", "toString", ""])("treats the tag '%s' as unsupported", (tag) => {
  expect(getBlockInfo(`\`\`\`${tag}\nbody\n\`\`\``)).toEqual({
    isCodeBlock: true,
    meta: { language: "unsupported", code: "body" }
  });
});

it.each(["ordinary text", "```js\n```", "```js\ncode\nunterminated"])(
  "rejects an incomplete or absent fence",
  (content) => {
    expect(getBlockInfo(content)).toEqual({ isCodeBlock: false });
  }
);
