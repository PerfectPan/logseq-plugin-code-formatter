import { describe, expect, it } from "vite-plus/test";
import { inferLanguage, normalizeLanguageTag, preprocessDirtySnippet, shellDialectPath, sqlDialect } from "./sanitize";

describe("normalizeLanguageTag", () => {
  it("normalizes case-insensitive Logseq DB language names and aliases", () => {
    expect(normalizeLanguageTag("JavaScript")).toBe("js");
    expect(normalizeLanguageTag("TypeScript")).toBe("ts");
    expect(normalizeLanguageTag("Python")).toBe("python");
    expect(normalizeLanguageTag("PostgreSQL")).toBe("sql");
    expect(normalizeLanguageTag("bash")).toBe("shell");
    expect(normalizeLanguageTag("Clojure")).toBe("clojure");
    expect(normalizeLanguageTag("EDN")).toBe("clojure");
    expect(normalizeLanguageTag("Datalog")).toBe("clojure");
    expect(normalizeLanguageTag("yml")).toBe("yaml");
    expect(normalizeLanguageTag("gql")).toBe("graphql");
  });

  it("resolves the CodeMirror mode names Logseq DB's picker stores", () => {
    expect(normalizeLanguageTag("TypeScript-JSX")).toBe("tsx");
    expect(normalizeLanguageTag("Vue.js Component")).toBe("vue");
    expect(normalizeLanguageTag("GitHub Flavored Markdown")).toBe("markdown");
    expect(normalizeLanguageTag("JSON-LD")).toBe("json");
    expect(normalizeLanguageTag("MariaDB SQL")).toBe("sql");
    expect(normalizeLanguageTag("MS SQL")).toBe("sql");
    expect(normalizeLanguageTag("PLSQL")).toBe("unsupported");
    expect(normalizeLanguageTag("PowerShell")).toBe("unsupported");
  });

  it("distinguishes missing from unsupported languages", () => {
    expect(normalizeLanguageTag(undefined)).toBeUndefined();
    expect(normalizeLanguageTag("   ")).toBeUndefined();
    expect(normalizeLanguageTag("brainfuck")).toBe("unsupported");
    expect(normalizeLanguageTag("constructor")).toBe("unsupported");
    expect(normalizeLanguageTag("toString")).toBe("unsupported");
  });
});

describe("inferLanguage", () => {
  it("detects unambiguous common languages", () => {
    expect(inferLanguage('{"a": 1, "b": 2}')).toBe("json");
    expect(inferLanguage('"{ \\"a\\": 1 }"')).toBe("json");
    expect(inferLanguage("[:find ?b :where [?b :block/title ?t]]")).toBe("clojure");
    expect(inferLanguage("select id, name from users where active = true")).toBe("sql");
    expect(inferLanguage("$ curl https://example.com\n$ jq .")).toBe("shell");
    expect(inferLanguage("def hello(name):\n  return name")).toBe("python");
    expect(inferLanguage("package main\nfunc main() {}")).toBe("go");
    expect(inferLanguage("<!DOCTYPE html><html><body></body></html>")).toBe("html");
    expect(inferLanguage("[server]\nport = 8080")).toBe("toml");
    expect(inferLanguage("---\nname: demo")).toBe("yaml");
  });

  it("returns undefined for ambiguous snippets", () => {
    expect(inferLanguage("hello world")).toBeUndefined();
    expect(inferLanguage("Select an item from the menu")).toBeUndefined();
    expect(inferLanguage("")).toBeUndefined();
  });

  it("does not infer HTML for JSX, while allowing uppercase HTML tags", () => {
    expect(inferLanguage("<Item name={props.name}>Hello {props.name}</Item>")).toBeUndefined();
    expect(inferLanguage('<Item label="x"></Item>')).toBeUndefined();
    expect(inferLanguage("<div onClick={handler}>hi</div>")).toBeUndefined();
    expect(inferLanguage('<div title=">" hidden={isHidden}>hi</div>')).toBeUndefined();
    expect(inferLanguage("<div>{'a   b'}</div>")).toBeUndefined();
    expect(inferLanguage("<div><script /> <span title={name}>ok</span></div>")).toBeUndefined();
    expect(inferLanguage('<A href="x">hi</A>')).toBeUndefined();
    expect(inferLanguage("<div><span>hi</span></div>")).toBe("html");
    expect(inferLanguage("<!DOCTYPE html><html><body></body></html>")).toBe("html");
    expect(inferLanguage("<!DOCTYPE html><HTML><BODY>ok</BODY></HTML>")).toBe("html");
    expect(inferLanguage('<!DOCTYPE html><html><body><pre>{"k":1}</pre></body></html>')).toBe("html");
    expect(inferLanguage("<html><body><script>var x = {a:1};</script></body></html>")).toBe("html");
  });

  it("tells Markdown with front matter apart from a YAML document", () => {
    expect(inferLanguage("---\ntitle: Demo\n---\n# Heading\n\nSome paragraph")).toBeUndefined();
    expect(inferLanguage("---\ntitle: Demo\n---\n    # hello")).toBeUndefined();
    expect(inferLanguage("---\ntitle: Demo\n...\n    # hello")).toBeUndefined();
    expect(inferLanguage("---\ntitle: Demo\n---\n```js\nconst a = 1\n```")).toBeUndefined();
    expect(inferLanguage("---\ntitle: Demo\n---\n- item one\n- item two")).toBeUndefined();
    expect(inferLanguage("---\ntitle: Demo\n---\nNote: this is prose")).toBeUndefined();
    expect(inferLanguage("---\nname: demo")).toBe("yaml");
    expect(inferLanguage("---\ntitle: Demo\nauthor: someone\n")).toBe("yaml");
    expect(inferLanguage("---\ntitle: Demo\n---")).toBe("yaml");
    // A multi-document YAML file needs a language tag.
    expect(inferLanguage("---\na: 1\n---\nb: 2")).toBeUndefined();
  });

  it("infers shell for pasted transcripts that contain continuation lines", () => {
    expect(inferLanguage("$ echo a \\\n> echo b\n$ echo c")).toBe("shell");
    expect(inferLanguage("$ ls\nfile1.txt")).toBeUndefined();
    // Backslash inside a `#` comment (after space or `;`), followed by space, or followed by a blank line is not a continuation.
    expect(inferLanguage("$ echo hello # comment \\\nhello")).toBeUndefined();
    expect(inferLanguage("$ echo hello;# comment \\\nhello")).toBeUndefined();
    expect(inferLanguage("$ echo hello\\ \nhello")).toBeUndefined();
    expect(inferLanguage("$ echo hello \\ # comment\nhello")).toBeUndefined();
    expect(inferLanguage("$ echo hello \\\n\nhello")).toBeUndefined();
    // Multiline double-quoted shell strings preserve quote state across `>` continuation prompts.
    expect(inferLanguage('$ echo "first\n> # x\n> second"')).toBe("shell");
  });
});

describe("shellDialectPath", () => {
  it("maps only the zsh tag to shfmt's zsh file hint", () => {
    expect(shellDialectPath("zsh")).toBe(".zsh");
    expect(shellDialectPath(" Zsh ")).toBe(".zsh");
    expect(shellDialectPath("bash")).toBeUndefined();
    expect(shellDialectPath(undefined)).toBeUndefined();
  });
});

describe("sqlDialect", () => {
  it("maps SQL tags to their respective dialects", () => {
    expect(sqlDialect("MySQL")).toBe("mysql");
    expect(sqlDialect("MariaDB SQL")).toBe("mysql");
    expect(sqlDialect("MS SQL")).toBe("sqlserver");
    expect(sqlDialect("postgres")).toBe("postgresql");
    expect(sqlDialect("PostgreSQL")).toBe("postgresql");
    expect(sqlDialect("sqlite")).toBe("sqlite");
    expect(sqlDialect("sql")).toBe("generic");
    expect(sqlDialect(undefined)).toBe("generic");
  });
});

describe("preprocessDirtySnippet", () => {
  it("strips leading terminal prompts without eating shell redirections", () => {
    const input = "$ curl -s https://api.example.com \\\n>   -H 'Accept: application/json'\n$ jq .data";
    expect(preprocessDirtySnippet(input, "shell")).toBe(
      "curl -s https://api.example.com \\\n  -H 'Accept: application/json'\njq .data"
    );
    expect(preprocessDirtySnippet("$ echo hello \\\n>> file.txt", "shell")).toBe("echo hello \\\n>> file.txt");
  });

  it("does not strip variables or mixed shell script output", () => {
    const script = 'NAME="world"\necho "$NAME"';
    expect(preprocessDirtySnippet(script, "shell")).toBe(script);

    const mixed = "$ ls\nfile1.txt\nfile2.txt";
    expect(preprocessDirtySnippet(mixed, "shell")).toBe(mixed);
  });

  it("unwraps escaped JSON strings only when inferred, leaving explicit JSON strings intact", () => {
    const input = '"{\\"name\\":\\"logseq\\",\\"version\\":2}"';
    expect(preprocessDirtySnippet(input, "json", true)).toBe('{"name":"logseq","version":2}');
    expect(preprocessDirtySnippet(input, "json", false)).toBe(input);
    expect(preprocessDirtySnippet('"[]"', "json", true)).toBe('"[]"');
    expect(preprocessDirtySnippet('"[]"', "json", false)).toBe('"[]"');
  });

  it("repairs relaxed JSON with single quotes, unquoted keys, and trailing commas", () => {
    const input = "{ name: 'logseq', tags: ['pkm', 'db',], }";
    expect(preprocessDirtySnippet(input, "json")).toBe('{ "name": "logseq", "tags": ["pkm", "db"] }');
  });

  it("returns original input when relaxed JSON repair still fails validation", () => {
    const broken = "{ name: 'logseq', broken: [1, 2 }";
    expect(preprocessDirtySnippet(broken, "json")).toBe(broken);
  });
});
