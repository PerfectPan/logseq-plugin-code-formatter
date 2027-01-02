import { describe, expect, it } from "vite-plus/test";
import { findSqlLexicalIssue, sqlOutputPreservesTokens } from "./sql-syntax-check";

const VALID = [
  "SELECT 'it''s', \"quoted col\" FROM t WHERE a IN (1, 2) -- done (not counted",
  "SELECT E'\\'' , x'  (' , \"a)\" , `b(`",
  "/* outer /* inner */ still comment */ SELECT 1",
  "SELECT $1, price$dollar, price$usd$val, a #>> '{k}'",
  "SELECT ')' , '('",
  "insert into t (a, b) values (1, 'x('), (2, ')')"
];

const scanPostgres = (source: string) => findSqlLexicalIssue(source, "postgresql");
const scanMySql = (source: string) => findSqlLexicalIssue(source, "mysql");
const scanSqlServer = (source: string) => findSqlLexicalIssue(source, "sqlserver");

describe("findSqlLexicalIssue", () => {
  it.each(VALID)("accepts %j", (source) => {
    expect(scanPostgres(source)).toBeUndefined();
  });

  it("reports unterminated strings, identifiers, and comments with their position", () => {
    expect(scanPostgres("SELECT a\nFROM t\nWHERE name = 'abc")).toEqual({
      kind: "unterminated_string",
      line: 3,
      column: 14
    });
    expect(scanPostgres('SELECT "abc')).toEqual({ kind: "unterminated_identifier", line: 1, column: 8 });
    expect(scanPostgres("SELECT `a")).toEqual({ kind: "unterminated_identifier", line: 1, column: 8 });
    expect(scanPostgres("SELECT 1 /* never closed")).toEqual({
      kind: "unterminated_comment",
      line: 1,
      column: 10
    });
    expect(scanPostgres("SELECT E'unterminated\\")).toEqual({ kind: "unterminated_string", line: 1, column: 8 });
  });

  it("reports unbalanced parentheses outside literals and comments", () => {
    expect(scanPostgres("SELECT (a, (b")).toEqual({ kind: "unbalanced_parentheses", line: 1, column: 12 });
    expect(scanPostgres("SELECT a)")).toEqual({ kind: "unbalanced_parentheses", line: 1, column: 9 });
    expect(scanPostgres("SELECT '))' -- ((\n/* ( */ (a")).toEqual({
      kind: "unbalanced_parentheses",
      line: 2,
      column: 9
    });
  });

  it("reports dollar-quoted strings including non-ASCII and long tags, without misreading identifiers", () => {
    expect(scanPostgres("SELECT $$hi$$")).toEqual({ kind: "dollar_quoted_string", line: 1, column: 8 });
    expect(scanPostgres("DO $body$\nBEGIN\nEND\n$body$;")).toEqual({
      kind: "dollar_quoted_string",
      line: 1,
      column: 4
    });
    expect(scanPostgres("SELECT $标签$hi  there$标签$;")).toEqual({
      kind: "dollar_quoted_string",
      line: 1,
      column: 8
    });
    const longTag = `$${"a".repeat(127)}$`;
    expect(scanPostgres(`SELECT ${longTag}hi  there${longTag};`)).toEqual({
      kind: "dollar_quoted_string",
      line: 1,
      column: 8
    });
    expect(scanPostgres("SELECT price$usd$val FROM t")).toBeUndefined();
    expect(scanPostgres("SELECT 'a$$b', c FROM t")).toBeUndefined();
  });

  it("reports the unclosed outer parenthesis location rather than an inner closed one", () => {
    expect(scanPostgres("SELECT count(\n  coalesce(x, 0)")).toEqual({
      kind: "unbalanced_parentheses",
      line: 1,
      column: 13
    });
  });

  it("enforces MySQL comment rules and SQL Server bracketed identifiers", () => {
    expect(scanMySql("# user's list\nSELECT 1")).toBeUndefined();
    expect(scanPostgres("# user's list\nSELECT 1")).toEqual({
      kind: "unterminated_string",
      line: 1,
      column: 7
    });
    expect(scanMySql("SELECT 'a\\'', b FROM t")).toBeUndefined();
    expect(scanPostgres("SELECT 'a\\'', b FROM t")).toEqual({
      kind: "unterminated_string",
      line: 1,
      column: 8
    });
    // MySQL requires whitespace/control after `--` for a line comment.
    expect(scanMySql("SELECT 1--2, 'abc")).toEqual({
      kind: "unterminated_string",
      line: 1,
      column: 14
    });
    // SQL Server `[...]` identifiers can contain apostrophes.
    expect(scanSqlServer("SELECT [O'Brien] FROM [Order Items]")).toBeUndefined();
    expect(scanSqlServer("SELECT [unclosed FROM t")).toEqual({
      kind: "unterminated_identifier",
      line: 1,
      column: 8
    });
  });

  it("verifies token stream preservation and significant string newlines", () => {
    expect(sqlOutputPreservesTokens("SELECT 1E3", "SELECT\n  1 E3", "generic")).toBe(false);
    expect(sqlOutputPreservesTokens("SELECT 0xff", "SELECT\n  0 xff", "generic")).toBe(false);
    expect(sqlOutputPreservesTokens("SELECT 1_000", "SELECT\n  1 _000", "generic")).toBe(false);
    expect(sqlOutputPreservesTokens("SELECT 'a'\n'b'", "SELECT\n  'a' 'b'", "postgresql")).toBe(false);
    expect(sqlOutputPreservesTokens("SELECT 'a'\n'b'", "SELECT\n  'a'\n  'b'", "postgresql")).toBe(true);
    expect(sqlOutputPreservesTokens("SELECT 'a\r\nb'", "SELECT\n  'a\nb'", "generic")).toBe(false);
    expect(sqlOutputPreservesTokens("SELECT 'a\r\nb'", "SELECT\n  'a\r\nb'", "generic")).toBe(true);
  });
});
