import { describe, expect, it } from "vite-plus/test";
import { formatEdn } from "./edn";
import { EdnSyntaxError } from "./edn-lexer";

describe("formatEdn", () => {
  it("formats Logseq Datalog queries with aligned sections and clauses", () => {
    const input = `[:find (pull ?b [*]) :in $ ?tag :where [?b :block/tags ?t] [?t :block/title ?tag]]`;
    const formatted = formatEdn(input);
    expect(formatted).toBe(
      ["[:find (pull ?b [*])", " :in $ ?tag", " :where", "   [?b :block/tags ?t]", "   [?t :block/title ?tag]]"].join(
        "\n"
      )
    );
    expect(formatEdn(formatted)).toBe(formatted);
  });

  it("formats multi-entry maps cleanly across lines when exceeding width", () => {
    const input = `{:title "My Logseq Graph Query Configuration" :view :table :limit 25 :sort-by :updated-at}`;
    const formatted = formatEdn(input);
    expect(formatted).toBe(
      ['{:title "My Logseq Graph Query Configuration"', " :view :table", " :limit 25", " :sort-by :updated-at}"].join(
        "\n"
      )
    );
    expect(formatEdn(formatted)).toBe(formatted);
  });

  it("preserves comments, strings, regexes, sets, and reader macros", () => {
    const input = [
      "; header comment",
      '{:pattern #"a\\s+b"',
      ' :text "line with ] and ) and ;"',
      " :tags #{:alpha :beta}",
      ' :id #uuid "550e8400-e29b-41d4-a716-446655440000"}'
    ].join("\n");
    const formatted = formatEdn(input);
    expect(formatted).toContain("; header comment");
    expect(formatted).toContain('#"a\\s+b"');
    expect(formatted).toContain('"line with ] and ) and ;"');
    expect(formatted).toContain("#{");
    expect(formatted).toContain('#uuid "550e8400-e29b-41d4-a716-446655440000"');
    expect(formatEdn(formatted)).toBe(formatted);
  });

  it("throws EdnSyntaxError with line and column on mismatched delimiters", () => {
    try {
      formatEdn("[:find ?b\n :where [?b :block/title ?t)]");
      expect.unreachable("should throw EdnSyntaxError");
    } catch (err) {
      expect(err).toBeInstanceOf(EdnSyntaxError);
      const syntaxErr = err as EdnSyntaxError;
      expect(syntaxErr.line).toBe(2);
      expect(syntaxErr.column).toBeGreaterThan(1);
    }
  });

  it("throws EdnSyntaxError on unterminated strings", () => {
    expect(() => formatEdn('{:a "unterminated}')).toThrow(EdnSyntaxError);
  });

  it("handles trailing comments, leading Datalog comments, #', ##Inf, and prefix-separated comments", () => {
    const trailingQuery = "[:find ?b\n :where\n [?b :block/title ?t]\n ; filter later\n]";
    const formattedTrailing = formatEdn(trailingQuery);
    expect(formattedTrailing).toContain("; filter later\n]");
    expect(() => formatEdn(formattedTrailing)).not.toThrow();

    const leadingQuery = "[; header\n :find ?b :where [?b :a ?t]]";
    const formattedLeading = formatEdn(leadingQuery);
    expect(formattedLeading.startsWith("[; header")).toBe(true);
    expect(() => formatEdn(formattedLeading)).not.toThrow();

    expect(formatEdn("(def f #'inc)")).toBe("(def f #'inc)");
    expect(formatEdn("(def x ##Inf)")).toBe("(def x ##Inf)");

    const discardWithComment = "{#_ ; ignore\n :a 1 :b 2}";
    const formattedDiscard = formatEdn(discardWithComment);
    expect(formattedDiscard).toContain("; ignore");
    expect(() => formatEdn(formattedDiscard)).not.toThrow();
  });
});
