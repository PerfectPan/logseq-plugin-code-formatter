import { describe, expect, it } from "vite-plus/test";
import { collectCodeBlocksFromTree, parseCodeBlock, serializeFormattedBlock } from "./block";
import { normalizeLanguageTag } from "./sanitize";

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

  it("returns undefined when the block holds more than one fenced region or prose after the fence", () => {
    const twoRegions = "```js\nconst a=1\n```\n\nSome prose\n\n```js\nconst b=2\n```";
    expect(parseCodeBlock({ uuid: "u-7", title: twoRegions })).toBeUndefined();
    // CommonMark allows 0-3 leading spaces and 4+ backticks on a closing fence.
    const indentedClose = "```js\nconst a=1\n  ```\n\nSome prose\n\n```js\nconst b=2\n```";
    expect(parseCodeBlock({ uuid: "u-7b", title: indentedClose })).toBeUndefined();
    const longerClose = "```js\nconst a=1\n````\n\nSome prose\n\n```js\nconst b=2\n```";
    expect(parseCodeBlock({ uuid: "u-7c", title: longerClose })).toBeUndefined();
    // Standalone CR is also a CommonMark line ending, so mixed CR/LF multi-fence blocks must not merge.
    const crClose = "```js\nconst a=1\r```\nSome prose\n```js\nconst b=2\n```";
    expect(parseCodeBlock({ uuid: "u-7d", title: crClose })).toBeUndefined();
    expect(parseCodeBlock({ uuid: "u-8", title: "```js\nconst a=1\n```\ntrailing prose" })).toBeUndefined();
    expect(parseCodeBlock({ uuid: "u-9", title: "prose before\n```js\nconst a=1\n```" })).toBeUndefined();
  });

  it("accepts blank lines after the closing fence", () => {
    expect(parseCodeBlock({ uuid: "u-10", title: "```js\nconst a=1\n```\n\n  \n" })).toEqual({
      uuid: "u-10",
      storage: "fenced",
      rawText: "```js\nconst a=1\n```\n\n  \n",
      rawLanguage: "js",
      code: "const a=1"
    });
  });

  it("keeps an empty line right before the closing fence as part of the code", () => {
    // The fence ends that line, so in YAML it is part of a block scalar's value.
    expect(parseCodeBlock({ uuid: "u-10b", title: "```yaml\na: |+\n  hi\n\n```" })?.code).toBe("a: |+\n  hi\n\n");
    expect(parseCodeBlock({ uuid: "u-10c", title: "```js\nconst a=1\n```" })?.code).toBe("const a=1");
    // CRLF fenced blocks strip the closing fence's `\r` while keeping internal CRLF intact.
    expect(parseCodeBlock({ uuid: "u-10d", title: "```toml\r\na=1\r\nb=2\r\n```" })?.code).toBe("a=1\r\nb=2");
    expect(parseCodeBlock({ uuid: "u-10e", title: "```yaml\r\nname: |\r\n  hello\r\n```" })?.code).toBe(
      "name: |\r\n  hello"
    );
    // Standalone CR single fenced block parses cleanly, and NBSP after backticks is not a closing fence.
    expect(parseCodeBlock({ uuid: "u-10f", title: "```js\rconst a=1\r```" })?.code).toBe("const a=1");
    expect(parseCodeBlock({ uuid: "u-10g", title: "```sql\nSELECT '\n```\u00A0\n'\n```" })?.code).toBe(
      "SELECT '\n```\u00A0\n'"
    );
  });

  it("strips and restores CommonMark opening fence indentation", () => {
    const indented = parseCodeBlock({
      uuid: "u-indent-fence",
      title: "  ```sqlite\n  SELECT 'a\n  b'\n  ```"
    });
    expect(indented?.code).toBe("SELECT 'a\nb'");
    expect(serializeFormattedBlock(indented!, "SELECT\n  'a\nb'", "sql")).toBe(
      "  ```sqlite\n  SELECT\n    'a\n  b'\n  ```"
    );
    const indentedPy = parseCodeBlock({
      uuid: "u-indent-py",
      title: "  ```py\n  def f(x):return x\n  ```"
    });
    expect(indentedPy?.code).toBe("def f(x):return x");
  });

  it("resolves the language names Logseq DB's picker stores", () => {
    const pickerBlock = (uuid: string, lang: string) => ({
      uuid,
      title: "const a = <Item />",
      ":logseq.property.node/display-type": ":code",
      ":logseq.property.code/lang": lang
    });
    expect(normalizeLanguageTag(parseCodeBlock(pickerBlock("u-11", "TypeScript-JSX"))?.rawLanguage)).toBe("tsx");
    expect(normalizeLanguageTag(parseCodeBlock(pickerBlock("u-12", "Vue.js Component"))?.rawLanguage)).toBe("vue");
  });
});

describe("serializeFormattedBlock", () => {
  it("writes DB code blocks back as the raw code", () => {
    const stored = parseCodeBlock({
      uuid: "u-14",
      title: "const a=1",
      ":logseq.property.node/display-type": ":code",
      ":logseq.property.code/lang": "JavaScript"
    });
    expect(serializeFormattedBlock(stored!, "const a = 1;", "js")).toBe("const a = 1;");
  });

  it("lets the closing fence supply the final line break of YAML block scalars", () => {
    const fenced = parseCodeBlock({ uuid: "u-13", title: "```yaml\nname: |\n  hello\n```" });
    expect(serializeFormattedBlock(fenced!, "name: |\n  hello\n", "yaml")).toBe("```yaml\nname: |\n  hello\n```");
    // Both trailing line breaks belong to the `|+` value; the fence supplies the last one.
    expect(serializeFormattedBlock(fenced!, "a: |+\n  hi\n\n", "yaml")).toBe("```yaml\na: |+\n  hi\n\n```");
  });

  it("increases outer fence length when formatted output introduces inner backtick fences", () => {
    const parsed = parseCodeBlock({
      uuid: "u-15",
      title: "```markdown\n~~~js\nconst x=1\n~~~\n\nHello\n```"
    });
    expect(parsed).toBeDefined();
    const serialized = serializeFormattedBlock(parsed!, "```js\nconst x=1\n```\n\nHello", "markdown");
    expect(serialized).toBe("````markdown\n```js\nconst x=1\n```\n\nHello\n````");
    // Serialized output must still parse back as a single fenced block.
    const roundTripped = parseCodeBlock({ uuid: "u-15", title: serialized });
    expect(roundTripped?.code).toBe("```js\nconst x=1\n```\n\nHello");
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
