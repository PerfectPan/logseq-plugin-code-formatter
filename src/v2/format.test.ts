import { describe, expect, it } from "vite-plus/test";
import { formatCode } from "./format";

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
});
