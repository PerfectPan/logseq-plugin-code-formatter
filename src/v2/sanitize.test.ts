import { describe, expect, it } from "vite-plus/test";
import { inferLanguage, normalizeLanguageTag, preprocessDirtySnippet } from "./sanitize";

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
});

describe("preprocessDirtySnippet", () => {
  it("strips leading terminal prompts from pasted shell commands", () => {
    const input = "$ curl -s https://api.example.com \\\n>   -H 'Accept: application/json'\n$ jq .data";
    expect(preprocessDirtySnippet(input, "shell")).toBe(
      "curl -s https://api.example.com \\\n  -H 'Accept: application/json'\njq .data"
    );
  });

  it("does not strip variables or mixed shell script output", () => {
    const script = 'NAME="world"\necho "$NAME"';
    expect(preprocessDirtySnippet(script, "shell")).toBe(script);

    const mixed = "$ ls\nfile1.txt\nfile2.txt";
    expect(preprocessDirtySnippet(mixed, "shell")).toBe(mixed);
  });

  it("unwraps escaped JSON strings containing JSON objects or arrays", () => {
    const input = '"{\\"name\\":\\"logseq\\",\\"version\\":2}"';
    expect(preprocessDirtySnippet(input, "json")).toBe('{"name":"logseq","version":2}');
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
