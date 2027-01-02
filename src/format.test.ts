import { describe, expect, it } from "vite-plus/test";
import { holdsSameData } from "./canonical-data";
import { formatCode } from "./format";
import { parseSource } from "./parse-source";

describe("formatCode (WASM + EDN integration)", () => {
  it("formats JavaScript, TypeScript, CSS, SCSS, Less, HTML, JSON, and GraphQL via web_fmt", async () => {
    const js = await formatCode("const a=1;function f(x){return x+a}", "JavaScript");
    expect(js.ok ? "ok" : js.error).toBe("ok");
    if (js.ok) {
      expect(js.code).toContain("const a = 1;");
    }

    const ts = await formatCode("interface   User{name:string;age:number}", "ts");
    expect(ts.ok).toBe(true);
    if (ts.ok) {
      expect(ts.code).toContain("interface User {");
    }

    const scss = await formatCode("// comment\n$c:red;.a{color:$c;&:hover{opacity:.5}}", "scss");
    expect(scss.ok).toBe(true);
    if (scss.ok) {
      expect(scss.code).toContain("// comment");
      expect(scss.code).toContain("color: $c;");
    }

    const less = await formatCode("// less comment\n@c:#fff;.a{color:@c;}", "less");
    expect(less.ok).toBe(true);
    if (less.ok) {
      expect(less.code).toContain("// less comment");
    }

    const html = await formatCode("<div>   <span>hi</span>   </div>", "html");
    expect(html.ok).toBe(true);
    if (html.ok) {
      expect(html.code).toContain("<span>hi</span>");
    }

    const gql = await formatCode("query{user(id:1){id name}}", "graphql");
    expect(gql.ok).toBe(true);
    if (gql.ok) {
      expect(gql.code).toContain("query {");
    }
  });

  it("formats Python via ruff_fmt with PEP 8 defaults", async () => {
    const res = await formatCode("def add( a,b ):\n  return a+b", "Python");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.code).toBe("def add(a, b):\n    return a + b");
    }
  });

  it("formats Markdown, SQL, YAML, TOML, Shell, Go, and Clojure/EDN", async () => {
    const md = await formatCode("#   Heading\n\n-  item 1\n-   item 2", "markdown");
    expect(md.ok).toBe(true);
    if (md.ok) {
      expect(md.code).toBe("# Heading\n\n- item 1\n- item 2");
    }

    const sql = await formatCode("select a,b from users where id=1", "SQL");
    expect(sql.ok).toBe(true);
    if (sql.ok) {
      expect(sql.code).toBe("select\n  a,\n  b\nfrom\n  users\nwhere\n  id = 1");
    }

    const yaml = await formatCode("name:   logseq\nitems:\n-  one\n-  two", "yaml");
    expect(yaml.ok).toBe(true);
    if (yaml.ok) {
      expect(yaml.code).toContain("name: logseq");
    }

    const toml = await formatCode("[package]\nname='demo'\nversion =  '1.0.0'", "toml");
    expect(toml.ok).toBe(true);
    if (toml.ok) {
      expect(toml.code).toBe("[package]\nname = 'demo'\nversion = '1.0.0'");
    }

    const sh = await formatCode("$ if [ $a -eq 1 ];then echo hi;fi", "bash");
    expect(sh.ok).toBe(true);
    if (sh.ok) {
      expect(sh.code).toBe("if [ $a -eq 1 ]; then echo hi; fi");
    }

    const go = await formatCode("package main\nfunc main(){\nprintln(1)\n}", "go");
    expect(go.ok).toBe(true);
    if (go.ok) {
      expect(go.code).toBe("package main\n\nfunc main() {\n\tprintln(1)\n}");
    }

    const clj = await formatCode("[:find ?b :where [?b :block/title ?t]]", "Clojure");
    expect(clj.ok).toBe(true);
    if (clj.ok) {
      expect(clj.code).toContain("\n :where\n");
    }
  });

  it("infers language and cleans dirty JSON when language tag is missing", async () => {
    const res = await formatCode("{name:'logseq',items:[1,2,],}", undefined);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.language).toBe("json");
      expect(res.inferredLanguage).toBe(true);
      expect(res.code).toBe('{ "name": "logseq", "items": [1, 2] }');
    }
  });

  it("returns structured errors without throwing on unsupported, missing, or broken code", async () => {
    expect(await formatCode("some text", "unknownlang")).toEqual({
      ok: false,
      error: { kind: "unsupported_language", language: "unknownlang" }
    });

    expect(await formatCode("just ambiguous words", undefined)).toEqual({
      ok: false,
      error: { kind: "missing_language" }
    });

    const broken = await formatCode("[:find ?b :where [?b :a", "clojure");
    expect(broken.ok).toBe(false);
    if (!broken.ok) {
      expect(broken.error.kind).toBe("syntax_error");
      if (broken.error.kind === "syntax_error") {
        expect(broken.error.line).toBe(1);
      }
    }
  });

  it("rejects TOML that taplo would rearrange instead of reporting", async () => {
    expect(await formatCode("[a]\nx=1\ny=", "toml")).toEqual({
      ok: false,
      error: { kind: "syntax_error", language: "toml", message: "invalid value", line: 3, column: 3 }
    });

    const merged = await formatCode("[a]\nx=1 [u]\ny=2", "toml");
    expect(merged).toMatchObject({ ok: false, error: { kind: "syntax_error", line: 2 } });

    // Invalid calendar date must not be silently rolled over to March 1.
    const badDate = await formatCode("n=3\nx=2023-02-29\ny=2", "toml");
    expect(badDate).toMatchObject({ ok: false, error: { kind: "syntax_error", language: "toml", line: 2 } });
    // Valid leap year in 0000-0099 and date-like bare keys/table headers must be accepted.
    expect(await formatCode("d=0096-02-29\nx=3", "toml")).toMatchObject({ ok: true });
    expect(await formatCode("2023-02-29 = 1", "toml")).toMatchObject({ ok: true });
    expect(await formatCode("2023-02-29-log = 1\n2023-02-29foo = 2", "toml")).toMatchObject({ ok: true });
    expect(await formatCode("[2023-02-29]\na = 1\n[2023-02-29log]\nb = 2", "toml")).toMatchObject({ ok: true });
    expect(await formatCode("dates = [2023-02-29]", "toml")).toMatchObject({
      ok: false,
      error: { kind: "syntax_error", language: "toml" }
    });
    expect(await formatCode('a = """hello""""\nbad = 2023-02-29\n', "toml")).toMatchObject({
      ok: false,
      error: { kind: "syntax_error", language: "toml" }
    });

    expect(await formatCode("[server]\nport = 8080\n# comment", "toml")).toMatchObject({ ok: true });
    // `__proto__` key survives `tablesAsMaps` and distinguishes different values under it.
    expect(await formatCode("[__proto__]\na=1", "toml")).toMatchObject({ ok: true });
    const protoA = await parseSource("toml", "[__proto__]\na = 1");
    const protoB = await parseSource("toml", "[__proto__]\na = 2");
    expect(holdsSameData(protoA?.data, protoB?.data)).toBe(false);
  });

  it("distinguishes TOML integers vs floats, signed zero, per-field sub-millisecond timestamps, and YAML bigints/nulls", async () => {
    const intDoc = await parseSource("toml", "x = 1");
    const floatDoc = await parseSource("toml", "x = 1.0");
    expect(holdsSameData(intDoc?.data, floatDoc?.data)).toBe(false);

    const posZero = await parseSource("toml", "x = 0.0");
    const negZero = await parseSource("toml", "x = -0.0");
    expect(holdsSameData(posZero?.data, negZero?.data)).toBe(false);

    const tsA = await parseSource("toml", "t = 1979-05-27T07:32:00.123456Z");
    const tsB = await parseSource("toml", "t = 1979-05-27T07:32:00.123789Z");
    expect(holdsSameData(tsA?.data, tsB?.data)).toBe(false);
    // Swapping sub-millisecond precision between two fields must compare unequal; reordering fields compares equal.
    const pair1 = await parseSource("toml", "a = 1979-05-27T07:32:00.123456Z\nb = 1979-05-27T07:32:00.123Z");
    const pairSwapped = await parseSource("toml", "a = 1979-05-27T07:32:00.123Z\nb = 1979-05-27T07:32:00.123456Z");
    const pairReordered = await parseSource("toml", "b = 1979-05-27T07:32:00.123Z\na = 1979-05-27T07:32:00.123456Z");
    expect(holdsSameData(pair1?.data, pairSwapped?.data)).toBe(false);
    expect(holdsSameData(pair1?.data, pairReordered?.data)).toBe(true);
    // Formatting spaces around dotted keys, headers, and inline tables must keep sub-millisecond timestamps valid.
    expect(await formatCode("[a . b]\nt = 1979-05-27T07:32:00.123456Z\n", "toml")).toMatchObject({ ok: true });
    expect(await formatCode("a . b = 1979-05-27T07:32:00.123456Z\n", "toml")).toMatchObject({ ok: true });
    expect(await formatCode("x = {a=1979-05-27T07:32:00.123456Z}\n", "toml")).toMatchObject({ ok: true });
    // Array-nested inline tables track each key separately.
    const arrA = await parseSource("toml", "arr = [{ a = 1979-05-27T07:32:00.123456Z, b = 1979-05-27T07:32:00.123Z }]");
    const arrB = await parseSource("toml", "arr = [{ a = 1979-05-27T07:32:00.123Z, b = 1979-05-27T07:32:00.123456Z }]");
    expect(holdsSameData(arrA?.data, arrB?.data)).toBe(false);

    const localTimeA = await parseSource("toml", "t = 07:32:00.123456");
    const localTimeB = await parseSource("toml", "t = 07:32:00.123789");
    expect(holdsSameData(localTimeA?.data, localTimeB?.data)).toBe(false);

    const bigA = await parseSource("yaml", "a: 9007199254740992\n");
    const bigB = await parseSource("yaml", "a: 9007199254740993\n");
    expect(holdsSameData(bigA?.data, bigB?.data)).toBe(false);

    const explicitNull = await parseSource("yaml", "---\nnull\n");
    const emptyDoc = await parseSource("yaml", "");
    expect(holdsSameData(explicitNull?.data, emptyDoc?.data)).toBe(false);
  });

  it("refuses TOML output that no longer holds the same data", async () => {
    const multiLineInlineTable = '[srv]\nopts = {\n  host = "h",\n  port = 1\n}\nname = "n"\n';
    expect(await formatCode(multiLineInlineTable, "toml")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "toml" }
    });

    const spelledDifferently = [
      "a = 1979-05-27T07:32:00Z",
      "b = 0xFF",
      "c = 1_000",
      "d = +inf",
      "e = -9223372036854775808",
      "[srv]",
      'opts = { host = "h", port = 1 }'
    ].join("\n");
    const formatted = await formatCode(spelledDifferently, "toml");
    expect(formatted.ok).toBe(true);
    if (formatted.ok) {
      expect(formatted.code).toContain('opts = { host = "h", port = 1 }');
      expect(formatted.code).toContain("e = -9223372036854775808");
    }
  });

  it("scans MySQL-tagged SQL with MySQL rules", async () => {
    expect(await formatCode("SELECT 'a\\'', b FROM t", "mysql")).toMatchObject({ ok: true });
    expect(await formatCode("SELECT 'a\\'', b FROM t", "postgres")).toMatchObject({
      ok: false,
      error: { kind: "syntax_error", message: "unterminated string literal" }
    });
  });

  it("keeps the trailing line break of YAML block scalars", async () => {
    expect(await formatCode("name:    |\n  hello\n", "yaml")).toEqual({
      ok: true,
      code: "name: |\n  hello\n",
      language: "yaml",
      inferredLanguage: false
    });
    // Fenced blocks without a trailing `\n` in `code` still represent a line-terminated YAML block.
    const fencedNoTrailingNl = await formatCode("name:    |\n  hello", "yaml", "fenced");
    expect(fencedNoTrailingNl).toEqual({
      ok: true,
      code: "name: |\n  hello\n",
      language: "yaml",
      inferredLanguage: false
    });
    if (fencedNoTrailingNl.ok) {
      const parsedOut = await parseSource("yaml", fencedNoTrailingNl.code);
      const map = parsedOut?.data[0] as Map<string, unknown> | undefined;
      expect(map?.get("name")).toBe("hello\n");
    }
  });

  const YAML_DATA_CHANGED = {
    ok: false,
    error: {
      kind: "unsupported_construct",
      language: "yaml",
      message: "the formatter would change the data in this document"
    }
  };

  // Why: yamlfmt returns each of these as "formatted" without any error. Only parsing the output
  // shows that its data differs from the input's.
  it.each([
    // Trailing whitespace inside the scalar is stripped.
    "a: |\n  hi  \n",
    "a: 1\r\nb: |\r\n  hi  \r\n",
    // Blank lines after `|+` are collapsed, or dropped at the end of the document.
    "a: |+\n  hi\n\n\nb: 2\n",
    "a: |+\n  hi\n\n",
    "commands:\n  - run: |\n      echo hi\n    shell: |+\n      bash\n\n",
    // The same strips behind an anchor, a tag, a quoted key, or on a line of their own.
    "a: !!str |\n  hi  \n",
    "a: &x |\n  hi  \n",
    '"a: b": |\n  hi  \n',
    "a:\n  |\n  hi  \n",
    "x:\n  a:\n    |\n    hi  \n"
  ])("refuses YAML whose data the formatter would change: %j", async (source) => {
    expect(await formatCode(source, "yaml")).toEqual(YAML_DATA_CHANGED);
  });

  it.each([
    "a: |+\n  hi\n\nb: 2\n",
    "a: |2\n    hi\n",
    "- run: |\n    echo\n  shell: bash  \n",
    "a: 1\n# note: |+\n\n",
    'a: "x\n  |\n  y"\n',
    "a: &x 1\nb: *x\n",
    "base: &b\n  x: 1\nuse:\n  <<: *b\n  y: 2\n",
    "---\na: 1\n---\nb: 2\n",
    "a: 0x1F\nb: 1e3\nc: .inf\nd: .nan\ne: 9223372036854775807\n",
    "%YAML 1.2\n---\na: 1\n",
    "a: !!binary aGVsbG8=\nb: !!set {c, d}\n",
    "a: 9007199254740993\n",
    ""
  ])("formats YAML whose data survives formatting: %j", async (source) => {
    expect(await formatCode(source, "yaml")).toMatchObject({ ok: true });
  });

  it("refuses YAML output that no longer parses", async () => {
    // yamlfmt indents the sequence item and moves the `|2` header, but not its content.
    expect(await formatCode("a:\n- b: |2\n    hi\n", "yaml")).toEqual({
      ok: false,
      error: {
        kind: "unsupported_construct",
        language: "yaml",
        message: "the formatter would produce YAML that does not parse"
      }
    });
  });

  it("refuses YAML whose values cannot be compared before and after formatting", async () => {
    // An alias to the sequence it sits in makes the data refer to itself.
    expect(await formatCode("a: &x [*x]\n", "yaml")).toEqual({
      ok: false,
      error: {
        kind: "unsupported_construct",
        language: "yaml",
        message: "it holds values that cannot be compared before and after formatting"
      }
    });
  });

  it("rejects YAML that does not parse, including duplicate keys, with a location", async () => {
    expect(await formatCode("a: b: c\n", "yaml")).toMatchObject({
      ok: false,
      error: { kind: "syntax_error", language: "yaml", line: 1, column: 4 }
    });
    expect(await formatCode("a:\n\tb: 1\n", "yaml")).toMatchObject({
      ok: false,
      error: { kind: "syntax_error", line: 2, column: 1 }
    });
    expect(await formatCode("a: |\n  hi  \na: safe\n", "yaml")).toMatchObject({
      ok: false,
      error: { kind: "syntax_error", language: "yaml" }
    });
    // Alias keys, `.nan`, core-tagged duplicates (`!!str`, `!!int`), and `0.0`/`-0.0` are rejected.
    expect(await formatCode("&k a: |\n  hi  \n*k : safe\n", "yaml")).toMatchObject({
      ok: false,
      error: { kind: "syntax_error", language: "yaml" }
    });
    expect(await formatCode(".nan: |\n  hi  \n.nan: safe\n", "yaml")).toMatchObject({
      ok: false,
      error: { kind: "syntax_error", language: "yaml" }
    });
    expect(await formatCode("!!str a: |\n  hi  \na: safe\n", "yaml")).toMatchObject({
      ok: false,
      error: { kind: "syntax_error", language: "yaml" }
    });
    expect(await formatCode("!!int 1: |\n  hi  \n1: safe\n", "yaml")).toMatchObject({
      ok: false,
      error: { kind: "syntax_error", language: "yaml" }
    });
    expect(await formatCode("0.0: |\n  hi  \n-0.0: safe\n", "yaml")).toMatchObject({
      ok: false,
      error: { kind: "syntax_error", language: "yaml" }
    });
    // Distinct custom tags are allowed, and altered values under them are still caught;
    // non-scalar custom-tagged keys (`!one {a: 1}`) remain uncomparable rather than stringifying to `[object Map]`.
    expect(await formatCode("!one abc:  1\n!two abc:  2\n", "yaml")).toMatchObject({ ok: true });
    expect(await formatCode("!one abc: |\n  hi  \n!two abc: safe\n", "yaml")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "yaml" }
    });
    expect(await formatCode("!one {a: 1}: |\n  hi  \n!one {b: 2}: safe\n", "yaml")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "yaml" }
    });
    // Explicit-indentation scalars with whitespace-only content lines (including newline/root/seq forms) are refused,
    // while `- x: |2` with 3 spaces (<= 2 + 2) is not falsely rejected.
    expect(await formatCode("x: |2\n   \ny: 1\n", "yaml")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "yaml" }
    });
    expect(await formatCode("x: |2-\n   \ny: 1\n", "yaml")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "yaml" }
    });
    expect(await formatCode("x:\n  |2\n   \ny: 1\n", "yaml")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "yaml" }
    });
    expect(await formatCode("--- |2\n   \n", "yaml")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "yaml" }
    });
    expect(await formatCode("- |2\n   \n- b\n", "yaml")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "yaml" }
    });
    expect(await formatCode("a:\n  - |2\n     \n  - b\n", "yaml")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "yaml" }
    });
    expect(await formatCode("- x: |2\n   \n  y: 1\n", "yaml")).toMatchObject({ ok: true });
  });

  it("refuses DB YAML writes when stripping the trailing newline would alter a block scalar", async () => {
    expect(await formatCode("name:    |\n  hello\n", "yaml", "db-code")).toEqual({
      ok: false,
      error: { kind: "unsafe_write" }
    });
    // When original DB input already lacked a trailing newline, saving without it preserves the scalar.
    expect(await formatCode("name:    |\n  hello", "yaml", "db-code")).toEqual({
      ok: true,
      code: "name: |\n  hello",
      language: "yaml",
      inferredLanguage: false
    });
    expect(await formatCode("name:    >\n  hello\n", "yaml", "db-code")).toEqual({
      ok: false,
      error: { kind: "unsafe_write" }
    });
    expect(await formatCode("a: |+\n  hi\n", "yaml", "db-code")).toEqual({
      ok: false,
      error: { kind: "unsafe_write" }
    });
    // Strip chomping (`|-`) has no trailing newline in its scalar value, so trimming EOF is safe.
    expect(await formatCode("name:    |-\n  hello\n", "yaml", "db-code")).toEqual({
      ok: true,
      code: "name: |-\n  hello",
      language: "yaml",
      inferredLanguage: false
    });
    expect(await formatCode("a:   1\n", "yaml", "db-code")).toMatchObject({ ok: true, code: "a: 1" });
    expect(await formatCode("a: |+\n  hi\n\nb: 2\n", "yaml", "db-code")).toMatchObject({
      ok: true,
      code: "a: |+\n  hi\n\nb: 2"
    });
    // yamlfmt itself drops a trailing blank line after `|+`, so that is an engine rewrite.
    expect(await formatCode("a: |+\n  hi\n\n", "yaml", "db-code")).toEqual(YAML_DATA_CHANGED);
    // With an explicit indentation the engine keeps trailing whitespace inside the scalar, which Logseq would strip.
    expect(await formatCode("a: |2\n    hi  \n", "yaml", "db-code")).toEqual({
      ok: false,
      error: { kind: "unsafe_write" }
    });
  });

  it("leaves SQL containing dollar-quoted strings untouched, including non-ASCII and long tags", async () => {
    expect(await formatCode("SELECT $$hi  there$$;", "postgres")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "sql" }
    });
    expect(await formatCode("SELECT $tag$hello   world$tag$;", "postgresql")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct" }
    });
    expect(await formatCode("SELECT $标签$hi  there$标签$;", "postgresql")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct" }
    });
    const longTag = `$${"a".repeat(127)}$`;
    expect(await formatCode(`SELECT ${longTag}hi  there${longTag};`, "postgresql")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct" }
    });
    expect(await formatCode("SELECT 'a$$b', c FROM t", "sql")).toMatchObject({ ok: true });
  });

  it("uses SQL dialect options and refuses SQL outputs that alter tokens or string literals", async () => {
    const mssql = await formatCode("SELECT [a+b] FROM [Order Items]", "MS SQL");
    expect(mssql.ok).toBe(true);
    if (mssql.ok) {
      expect(mssql.code).toContain("[a+b]");
      expect(mssql.code).toContain("[Order Items]");
    }
    expect(await formatCode("SELECT [O'Brien] FROM t", "MS SQL")).toMatchObject({ ok: true });
    expect(await formatCode("SELECT q'[hi]' FROM dual", "PLSQL")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_language", language: "PLSQL" }
    });

    for (const altered of [
      "SELECT 1E3",
      "SELECT 0xff",
      "SELECT 1_000",
      "SELECT 1E+3",
      "SELECT 1.E+3 FROM t",
      "SELECT 'abc\\', 'xyz  1'",
      "SELECT e'hello\\nworld' FROM t",
      "SELECT B'1010' FROM t",
      "SELECT U&'d\\0061t' FROM t",
      'SELECT U&"d\\0061t" FROM t'
    ]) {
      expect(await formatCode(altered, "postgresql")).toMatchObject({
        ok: false,
        error: { kind: "unsupported_construct", language: "sql" }
      });
    }
    expect(await formatCode("UPDATE t SET a += 1 WHERE id = 1", "MS SQL")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "sql" }
    });
    // MS SQL variables, MariaDB digit-leading identifiers, SQLite brackets/params, and PG bare CR newlines.
    expect(await formatCode("SELECT @@ROWCOUNT", "MS SQL")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "sql" }
    });
    expect(await formatCode("SELECT x FROM t WHERE id=@id", "MS SQL")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "sql" }
    });
    expect(await formatCode("SELECT 123abc FROM t", "MariaDB SQL")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "sql" }
    });
    expect(await formatCode("SELECT 123$a FROM t", "MariaDB SQL")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "sql" }
    });
    for (const sqliteUnsafe of ["SELECT [a+b] FROM t", "SELECT 1=:x", "SELECT 1=?1", "SELECT 1=:1", "SELECT 1=@1"]) {
      expect(await formatCode(sqliteUnsafe, "sqlite")).toMatchObject({
        ok: false,
        error: { kind: "unsupported_construct", language: "sql" }
      });
    }
    expect(await formatCode("SELECT 'a'\r'b'", "postgresql")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "sql" }
    });
    // Valid SQLite queries (unary minus, params, non-nested block comments, multiline strings) succeed.
    expect(await formatCode("SELECT 1+-2", "sqlite")).toMatchObject({ ok: true });
    expect(await formatCode("SELECT ?1+?2", "sqlite")).toMatchObject({ ok: true });
    expect(await formatCode("SELECT /* a /* b */ 1", "sqlite")).toMatchObject({ ok: true });
    expect(await formatCode("SELECT 'a'\n'b'", "sqlite")).toMatchObject({ ok: true });
    // MySQL block comments do not nest.
    expect(await formatCode("SELECT /* a /* b */ 1 FROM t", "mysql")).toMatchObject({ ok: true });
    expect(await formatCode("SELECT 'a'\n'b'", "postgresql")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "sql" }
    });
    // CRLF inside SQL string literals must be preserved rather than normalized to LF.
    const crlfSql = await formatCode("SELECT 'a\r\nb'", "sql");
    expect(crlfSql.ok).toBe(true);
    if (crlfSql.ok) {
      expect(crlfSql.code).toContain("'a\r\nb'");
    }
  });

  it("preserves shell escaped trailing spaces, refuses shell CRLF strings, and handles JSON/JSON5 safely", async () => {
    const sh = await formatCode("echo   hello\\ ", "bash");
    expect(sh).toEqual({
      ok: true,
      code: "echo hello\\ ",
      language: "shell",
      inferredLanguage: false
    });
    expect(await formatCode('printf "%s" "a\r\nb"', "bash")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "shell" }
    });
    expect(await formatCode('printf "%s" "a\\\r\nb"\n', "bash")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "shell" }
    });
    expect(await formatCode("cat <<EOF\nhello\r\nEOF\n", "bash")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "shell" }
    });
    expect(await formatCode("cat <<\\EOF\nhello\r\nEOF\n", "bash")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "shell" }
    });
    expect(await formatCode("cat <<1\nhello\r\n1\n", "bash")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "shell" }
    });
    // CRLF shell scripts with comments, arithmetic bitshifts, or here-strings must still format cleanly.
    expect(await formatCode("# don't fail\r\necho   hi\r\n", "bash")).toMatchObject({ ok: true });
    expect(await formatCode("echo $((1 << y))\r\n", "bash")).toMatchObject({ ok: true });
    expect(await formatCode("((x = 1 << 2))\r\n", "bash")).toMatchObject({ ok: true });
    expect(await formatCode("cat <<< hi\r\n", "bash")).toMatchObject({ ok: true });
    expect(await formatCode("# <<EOF\r\necho   hi\r\n", "bash")).toMatchObject({ ok: true });
    expect(await formatCode('{"a": 1, "b": }', "json")).toMatchObject({
      ok: false,
      error: { kind: "syntax_error", language: "json" }
    });
    // Explicit JSON strings must never be unwrapped into arrays/objects.
    expect(await formatCode('"[]"', "json")).toMatchObject({ ok: true, code: '"[]"' });
    expect(await formatCode('"{\\"name\\":\\"demo\\"}"', "json")).toMatchObject({
      ok: true,
      code: '"{\\"name\\":\\"demo\\"}"'
    });
    // JSON5 comments must be formatted via jsonc rather than rejected by strict JSON.parse.
    expect(await formatCode('{"a":1, // hi\n"b":2}', "json5")).toMatchObject({ ok: true });
  });

  it("dispatches TypeScript-JSX and Vue.js Component and refuses JSX text whitespace collapse", async () => {
    const tsx = await formatCode("const f = <T,>(x: T) => <div>{x}</div>", "TypeScript-JSX");
    expect(tsx.ok).toBe(true);
    if (tsx.ok) {
      expect(tsx.language).toBe("tsx");
      expect(tsx.code).toContain("<div>{x}</div>");
    }
    expect(await formatCode("const v=<pre>a   b</pre>", "TypeScript-JSX")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "tsx" }
    });
    expect(await formatCode("const v=<div>a   b{x}</div>", "TypeScript-JSX")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "tsx" }
    });
    expect(await formatCode("const v=<div>{x}a   b</div>", "TypeScript-JSX")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "tsx" }
    });
    expect(await formatCode("const v=<pre>hello   {name}   world</pre>", "TypeScript-JSX")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "tsx" }
    });
    expect(await formatCode("const v = <div>{ok && <pre>a   b</pre>}</div>", "tsx")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "tsx" }
    });
    expect(await formatCode("function App() { return <pre>a   b</pre>; }", "tsx")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "tsx" }
    });
    expect(
      await formatCode("const v = <div>{items.map((x) => { return <pre>a   b</pre>; })}</div>", "tsx")
    ).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "tsx" }
    });
    expect(await formatCode("const v = <div>   hello\nworld</div>", "tsx")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "tsx" }
    });
    expect(await formatCode("const v = <div>\nhello   </div>", "tsx")).toMatchObject({
      ok: false,
      error: { kind: "unsupported_construct", language: "tsx" }
    });
    // Multi-line indented JSX, TSX generics (`<T,>`, `<T extends object>`), and non-JSX comparisons must pass.
    expect(await formatCode("const v = <div>\n    hello</div>", "tsx")).toMatchObject({ ok: true });
    expect(await formatCode("const f = <T,>(x: T) =>   x;", "tsx")).toMatchObject({ ok: true });
    expect(await formatCode("const f = <T extends object>(x: T) =>   x;", "tsx")).toMatchObject({ ok: true });
    expect(await formatCode("const v = (\n  <div>\n      hello\n      world\n  </div>\n)", "tsx")).toMatchObject({
      ok: true
    });
    expect(await formatCode("const ok = a > 0 && b   < 1;", "tsx")).toMatchObject({ ok: true });
    expect(await formatCode("const f = (x: Array<number>) => x.length > 0 && y   < 2;", "tsx")).toMatchObject({
      ok: true
    });
    const vue = await formatCode(
      '<template><div  >{{msg}}</div></template><script setup lang="ts">const msg:string="hi"</script>',
      "Vue.js Component"
    );
    expect(vue.ok).toBe(true);
    if (vue.ok) {
      expect(vue.language).toBe("vue");
      // `.vue` spaces mustache interpolation (`{{ msg }}`), whereas `.html` leaves `{{msg}}`.
      expect(vue.code).toContain("{{ msg }}");
      expect(vue.code).toContain('const msg: string = "hi"');
    }
  });

  it("rejects SQL with unterminated literals instead of writing the engine's repair", async () => {
    expect(await formatCode("SELECT 'abc", "sql")).toEqual({
      ok: false,
      error: {
        kind: "syntax_error",
        language: "sql",
        message: "unterminated string literal",
        line: 1,
        column: 8
      }
    });

    const unclosed = await formatCode("SELECT a FROM t\nWHERE x IN (1, 2", "mysql");
    expect(unclosed).toMatchObject({
      ok: false,
      error: { kind: "syntax_error", message: "unbalanced parentheses", line: 2 }
    });

    expect(await formatCode("SELECT 'it''s', \"quoted col\" FROM t WHERE a IN (1, 2); -- ok", "sql")).toMatchObject({
      ok: true
    });
  });

  it("formats zsh as zsh instead of reporting it as broken bash", async () => {
    expect(await formatCode("print -l -- ${items[@]:#foo}", "zsh")).toEqual({
      ok: true,
      code: "print -l -- ${items[@]:#foo}",
      language: "shell",
      inferredLanguage: false
    });
    expect(await formatCode("print -l -- ${items[@]:#foo}", "bash")).toMatchObject({
      ok: false,
      error: { kind: "syntax_error" }
    });
  });
});
