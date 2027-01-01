import { describe, expect, it } from "vite-plus/test";
import { collectCodeBlocksFromTree, parseCodeBlock, serializeFormattedBlock } from "./block";

describe("parseCodeBlock", () => {
  it("parses Logseq 2.0 DB native code blocks without fences", () => {
    const block = {
      uuid: "u-1",
      title: "const x=1",
      content: "const x=1",
      ":logseq.property.node/display-type": ":code",
      ":logseq.property.code/lang": "JavaScript"
    };

    const parsed = parseCodeBlock(block);
    expect(parsed).toEqual({
      uuid: "u-1",
      storage: "db-code",
      rawText: "const x=1",
      rawLanguage: "JavaScript",
      code: "const x=1"
    });

    expect(serializeFormattedBlock(parsed!, "const x = 1;", "js")).toBe("const x = 1;");
  });

  it("parses DB code blocks when properties live under block.properties", () => {
    const block = {
      uuid: "u-2",
      title: "select * from t",
      properties: {
        ":logseq.property.node/display-type": "code",
        ":logseq.property.code/lang": "SQL"
      }
    };
    expect(parseCodeBlock(block)).toEqual({
      uuid: "u-2",
      storage: "db-code",
      rawText: "select * from t",
      rawLanguage: "SQL",
      code: "select * from t"
    });
  });

  it("falls back to fenced Markdown code blocks and preserves fences on serialize", () => {
    const block = {
      uuid: "u-3",
      title: "```py\ndef foo(x):return x\n```"
    };
    const parsed = parseCodeBlock(block);
    expect(parsed).toEqual({
      uuid: "u-3",
      storage: "fenced",
      rawText: "```py\ndef foo(x):return x\n```",
      rawLanguage: "py",
      code: "def foo(x):return x"
    });
    expect(serializeFormattedBlock(parsed!, "def foo(x):\n    return x", "python")).toBe(
      "```py\ndef foo(x):\n    return x\n```"
    );
  });

  it("uses inferred language when serializing an untagged fenced block", () => {
    const parsed = parseCodeBlock({
      uuid: "u-4",
      title: '```\n{"a":1}\n```'
    });
    expect(parsed?.rawLanguage).toBeUndefined();
    expect(serializeFormattedBlock(parsed!, '{\n  "a": 1\n}', "json")).toBe('```json\n{\n  "a": 1\n}\n```');
  });

  it("returns undefined for non-code blocks", () => {
    expect(parseCodeBlock({ uuid: "u-5", title: "regular note" })).toBeUndefined();
    expect(parseCodeBlock(null)).toBeUndefined();
  });

  it("falls back to content when title is a non-string array or content/children are null", () => {
    const parsed = parseCodeBlock({
      uuid: "u-6",
      title: [["Plain", "heading"]],
      content: "```js\nconst x=1\n```",
      children: null
    });
    expect(parsed).toEqual({
      uuid: "u-6",
      storage: "fenced",
      rawText: "```js\nconst x=1\n```",
      rawLanguage: "js",
      code: "const x=1"
    });

    const collected = collectCodeBlocksFromTree([
      {
        uuid: "p-nonstring",
        title: [["Heading"]],
        content: null,
        children: [
          {
            uuid: "c-nested",
            title: "const y=2",
            ":logseq.property.node/display-type": ":code",
            ":logseq.property.code/lang": "JavaScript"
          }
        ]
      }
    ]);
    expect(collected.map((item) => item.uuid)).toEqual(["c-nested"]);
  });
});

describe("collectCodeBlocksFromTree", () => {
  it("recursively collects code blocks across nested children without duplicates", () => {
    const rootA = {
      uuid: "p-1",
      title: "heading",
      children: [
        {
          uuid: "c-1",
          title: "const a=1",
          ":logseq.property.node/display-type": ":code",
          ":logseq.property.code/lang": "JavaScript"
        },
        {
          uuid: "c-2",
          title: "nested parent",
          children: [
            {
              uuid: "c-3",
              title: "```sql\nselect 1\n```"
            }
          ]
        }
      ]
    };

    const collected = collectCodeBlocksFromTree([rootA, rootA]);
    expect(collected.map((item) => item.uuid)).toEqual(["c-1", "c-3"]);
  });
});
