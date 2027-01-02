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

  it("keeps apostrophes inside symbols while a leading quote still reads as a quote prefix", () => {
    expect(formatEdn("(inc' x)")).toBe("(inc' x)");
    expect(formatEdn("(map inc' xs)")).toBe("(map inc' xs)");
    expect(formatEdn("@foo'")).toBe("@foo'");
    expect(formatEdn("#'inc'")).toBe("#'inc'");
    expect(formatEdn("{:k' v}")).toBe("{:k' v}");
    expect(formatEdn("'foo")).toBe("'foo");
    expect(formatEdn("'(a b)")).toBe("'(a b)");
    expect(formatEdn("'{:a 1}")).toBe("'{:a 1}");
  });

  it("treats #! as a line comment and preserves character literals adjacent to atoms", () => {
    expect(formatEdn('#!/usr/bin/env -S bb\n(println "hi")')).toBe('#!/usr/bin/env -S bb\n\n(println "hi")');
    expect(formatEdn("{a 1 #! inline note\n b 2}")).toContain("#! inline note");
    expect(formatEdn("#!^private")).toBe("#!^private");
    expect(formatEdn('#inst "2020-01-01"')).toBe('#inst "2020-01-01"');
    // `#!` after a number starts a line comment, whereas inside a symbol (`a#!b`) it stays part of the symbol.
    expect(formatEdn("(foo 1#!ignored\n 2)")).toBe("(foo\n 1\n #!ignored\n 2)");
    expect(formatEdn("(foo a#!b\n c)")).toBe("(foo a#!b c)");
    expect(formatEdn("(foo a#!b c)")).toBe("(foo a#!b c)");
    // Other reader dispatch forms right after numbers (`1#"a"`, `1#{:a :b}`) also split cleanly.
    expect(formatEdn('[1#"a" 2]')).toBe('[1 #"a" 2]');
    expect(formatEdn("[1#{:a :b}]")).toBe("[1 #{:a :b}]");
    // CRLF inside string literals and trailing space character literals (`\ `) stay intact.
    expect(formatEdn('["a\r\nb"]')).toBe('["a\r\nb"]');
    expect(formatEdn("#_0 \\ ")).toBe("#_0\n\n\\ ");
    // `\;` is a semicolon character literal, not a line comment.
    expect(formatEdn("[x\\; y\n z]")).toBe("[x \\; y z]");
    expect(formatEdn("[x \\;]")).toBe("[x \\;]");
    // Trailing `#!` comment must not swallow the closing delimiter.
    expect(formatEdn("(foo #!end\n)")).toBe("(foo\n #!end\n)");
  });
});
