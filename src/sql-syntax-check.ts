export type SqlDialect = "generic" | "postgresql" | "mysql" | "sqlserver" | "sqlite";

export type SqlLexicalIssue =
  | { kind: "dollar_quoted_string"; line: number; column: number }
  | {
      kind: "unterminated_string" | "unterminated_identifier" | "unterminated_comment" | "unbalanced_parentheses";
      line: number;
      column: number;
    };

type UnterminatedKind = "unterminated_string" | "unterminated_identifier" | "unterminated_comment";
type SqlTokenKind = "string" | "word" | "number" | "comment" | "punct";

interface SqlToken {
  kind: SqlTokenKind;
  text: string;
  sawNewlineBefore: boolean;
  adjacentToPrev: boolean;
}

interface ScanStep {
  next: number;
  token: { kind: SqlTokenKind; text: string } | undefined;
  issue: SqlLexicalIssue | undefined;
}

function positionOf(source: string, index: number): { line: number; column: number } {
  return { line: source.slice(0, index).split("\n").length, column: index - source.lastIndexOf("\n", index - 1) };
}

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isIdentStart(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code >= 0x80;
}

function isIdentPart(code: number): boolean {
  return isIdentStart(code) || isAsciiDigit(code) || code === 36;
}

function isDollarTagPart(code: number): boolean {
  return isIdentStart(code) || isAsciiDigit(code);
}

/** Returns the index just past the closing quote, or -1 when the literal never closes. */
function skipQuoted(source: string, start: number, quote: string, backslashEscapes: boolean): number {
  for (let i = start + 1; i < source.length; i++) {
    const ch = source[i];
    if (backslashEscapes && ch === "\\") {
      i += 1;
    } else if (ch === quote) {
      if (source[i + 1] !== quote) {
        return i + 1;
      }
      i += 1;
    }
  }
  return -1;
}

/** Returns the index just past the closing `]` of a bracketed identifier, or -1. */
function skipBracketIdentifier(source: string, start: number, dialect: SqlDialect): number {
  for (let i = start + 1; i < source.length; i++) {
    if (source[i] === "]") {
      if (dialect === "sqlserver" && source[i + 1] === "]") {
        i += 1;
        continue;
      }
      return i + 1;
    }
  }
  return -1;
}

/** Returns the index just past the closing delimiter of a block comment, or -1. */
function skipBlockComment(source: string, start: number, nested: boolean): number {
  let depth = 1;
  for (let i = start + 2; i < source.length; i++) {
    const pair = source.slice(i, i + 2);
    if (nested && pair === "/*") {
      depth += 1;
      i += 1;
    } else if (pair === "*/") {
      depth -= 1;
      i += 1;
      if (depth === 0) {
        return i + 1;
      }
    }
  }
  return -1;
}

// Why: PostgreSQL dollar-quote tags allow any non-ASCII identifier character and have no
// fixed length cap; scanning linearly from `$` avoids lookahead truncation and regex limits.
function isDollarQuoteStart(source: string, start: number): boolean {
  const next = source.charCodeAt(start + 1);
  if (next === 36) {
    return true;
  }
  if (!isIdentStart(next)) {
    return false;
  }
  let i = start + 2;
  while (i < source.length && isDollarTagPart(source.charCodeAt(i))) {
    i += 1;
  }
  return source.charCodeAt(i) === 36;
}

function isLineCommentStart(source: string, start: number, dialect: SqlDialect): boolean {
  const ch = source[start];
  if (ch === "#" && dialect === "mysql") {
    return true;
  }
  if (ch !== "-" || source[start + 1] !== "-") {
    return false;
  }
  if (dialect !== "mysql") {
    return true;
  }
  // Why: MySQL requires whitespace or a control character (or EOF) immediately after `--`.
  const after = source.charCodeAt(start + 2);
  return Number.isNaN(after) || after <= 0x20;
}

function scanRadixDigits(source: string, start: number, hex: boolean): number {
  let i = start;
  const re = hex ? /[0-9a-fA-F_]/ : /[0-9_]/;
  while (i < source.length && re.test(source[i] ?? "")) {
    i += 1;
  }
  return i;
}

function scanDecimalDigits(source: string, start: number): number {
  let i = start;
  while (i < source.length && (isAsciiDigit(source.charCodeAt(i)) || source[i] === "_")) {
    i += 1;
  }
  return i;
}

function scanNumberEnd(source: string, start: number): number {
  if (source[start] === "0") {
    const prefix = source[start + 1]?.toLowerCase();
    if (prefix === "x") {
      return scanRadixDigits(source, start + 2, true);
    }
    if (prefix === "b" || prefix === "o") {
      return scanRadixDigits(source, start + 2, false);
    }
  }
  let i = scanDecimalDigits(source, start);
  if (source[i] === ".") {
    const afterDot = source[i + 1];
    if (isAsciiDigit(source.charCodeAt(i + 1))) {
      i = scanDecimalDigits(source, i + 1);
    } else if (afterDot === "e" || afterDot === "E") {
      i += 1;
    }
  }
  if (source[i] === "e" || source[i] === "E") {
    const expStart = source[i + 1] === "+" || source[i + 1] === "-" ? i + 2 : i + 1;
    if (isAsciiDigit(source.charCodeAt(expStart))) {
      i = scanDecimalDigits(source, expStart + 1);
    }
  }
  return i;
}

function scanDelimited(
  source: string,
  start: number,
  end: number,
  tokenKind: SqlTokenKind,
  issueKind: UnterminatedKind
): ScanStep {
  if (end < 0) {
    return { next: source.length, token: undefined, issue: { kind: issueKind, ...positionOf(source, start) } };
  }
  return { next: end, token: { kind: tokenKind, text: source.slice(start, end) }, issue: undefined };
}

function scanIdentifierEnd(source: string, start: number): number {
  let end = start + 1;
  while (end < source.length && isIdentPart(source.charCodeAt(end))) {
    end += 1;
  }
  return end;
}

function scanQuotedOrDelimited(source: string, start: number, ch: string, dialect: SqlDialect): ScanStep | undefined {
  const isMySql = dialect === "mysql";
  if (ch === "'") {
    return scanDelimited(source, start, skipQuoted(source, start, ch, isMySql), "string", "unterminated_string");
  }
  if (ch === '"' || ch === "`") {
    return scanDelimited(source, start, skipQuoted(source, start, ch, isMySql), "word", "unterminated_identifier");
  }
  if (ch === "[" && (dialect === "sqlserver" || dialect === "sqlite")) {
    return scanDelimited(
      source,
      start,
      skipBracketIdentifier(source, start, dialect),
      "word",
      "unterminated_identifier"
    );
  }
  return undefined;
}

function scanPrefixedString(source: string, start: number, dialect: SqlDialect): ScanStep | undefined {
  const ch = source[start] ?? "";
  if (/^[eEbBxXnN]$/.test(ch) && source[start + 1] === "'") {
    const isEscape = ch === "e" || ch === "E";
    const end = skipQuoted(source, start + 1, "'", dialect === "mysql" || isEscape);
    return scanDelimited(source, start, end, "string", "unterminated_string");
  }
  if ((ch === "u" || ch === "U") && source[start + 1] === "&") {
    const quote = source[start + 2];
    if (quote === "'" || quote === '"') {
      const end = skipQuoted(source, start + 2, quote, dialect === "mysql");
      return scanDelimited(
        source,
        start,
        end,
        quote === "'" ? "string" : "word",
        quote === "'" ? "unterminated_string" : "unterminated_identifier"
      );
    }
  }
  return undefined;
}

// Why: bind parameters (`:x`, `:1`, `?1`, `@id`, `@1`, `@@ROWCOUNT`, SQLite `$a$b`) must be
// scanned as single tokens so `sql_fmt` splitting them is caught by output comparison.
function scanBindOrVarToken(source: string, start: number, dialect: SqlDialect): ScanStep | undefined {
  const ch = source[start] ?? "";
  const isParamStart = (code: number) => (dialect === "sqlite" ? isIdentPart(code) : isIdentStart(code));
  if (ch === "@") {
    const bodyStart = source[start + 1] === "@" ? start + 2 : start + 1;
    if (isParamStart(source.charCodeAt(bodyStart))) {
      const end = scanIdentifierEnd(source, bodyStart);
      return { next: end, token: { kind: "word", text: source.slice(start, end) }, issue: undefined };
    }
  }
  if (ch === "?" && isAsciiDigit(source.charCodeAt(start + 1))) {
    const end = scanDecimalDigits(source, start + 1);
    return { next: end, token: { kind: "word", text: source.slice(start, end) }, issue: undefined };
  }
  if (ch === ":" && source[start - 1] !== ":" && isParamStart(source.charCodeAt(start + 1))) {
    const end = scanIdentifierEnd(source, start + 1);
    return { next: end, token: { kind: "word", text: source.slice(start, end) }, issue: undefined };
  }
  if (ch === "$" && dialect === "sqlite" && isIdentPart(source.charCodeAt(start + 1))) {
    const end = scanIdentifierEnd(source, start + 1);
    return { next: end, token: { kind: "word", text: source.slice(start, end) }, issue: undefined };
  }
  return undefined;
}

function scanNumberOrDigitIdent(source: string, start: number, dialect: SqlDialect): ScanStep {
  const end = scanNumberEnd(source, start);
  const nextCode = source.charCodeAt(end);
  // Why: MariaDB/MySQL allow unquoted identifiers starting with digits (e.g. `123abc`, `123$a`);
  // scanning them as one word catches `sql_fmt` splitting them into a number + alias.
  if (dialect === "mysql" && !source.slice(start, end).includes(".") && (isIdentStart(nextCode) || nextCode === 36)) {
    const identEnd = scanIdentifierEnd(source, end);
    return { next: identEnd, token: { kind: "word", text: source.slice(start, identEnd) }, issue: undefined };
  }
  return { next: end, token: { kind: "number", text: source.slice(start, end) }, issue: undefined };
}

function scanSqlToken(source: string, start: number, dialect: SqlDialect): ScanStep {
  const ch = source[start] ?? "";
  const code = source.charCodeAt(start);

  if (isLineCommentStart(source, start, dialect)) {
    const lineEnd = source.indexOf("\n", start);
    const end = lineEnd < 0 ? source.length : lineEnd;
    return { next: end, token: { kind: "comment", text: source.slice(start, end) }, issue: undefined };
  }
  if (ch === "/" && source[start + 1] === "*") {
    const nested = dialect !== "mysql" && dialect !== "sqlite";
    return scanDelimited(source, start, skipBlockComment(source, start, nested), "comment", "unterminated_comment");
  }
  const special =
    scanPrefixedString(source, start, dialect) ??
    scanQuotedOrDelimited(source, start, ch, dialect) ??
    scanBindOrVarToken(source, start, dialect);
  if (special) {
    return special;
  }
  if (ch === "$" && (dialect === "postgresql" || dialect === "generic") && isDollarQuoteStart(source, start)) {
    return {
      next: source.length,
      token: undefined,
      issue: { kind: "dollar_quoted_string", ...positionOf(source, start) }
    };
  }
  if (isAsciiDigit(code) || (ch === "." && isAsciiDigit(source.charCodeAt(start + 1)))) {
    return scanNumberOrDigitIdent(source, start, dialect);
  }
  if (isIdentStart(code)) {
    const end = scanIdentifierEnd(source, start);
    return { next: end, token: { kind: "word", text: source.slice(start, end) }, issue: undefined };
  }
  return { next: start + 1, token: { kind: "punct", text: ch }, issue: undefined };
}

function tokenizeSql(source: string, dialect: SqlDialect): { tokens: SqlToken[]; issue: SqlLexicalIssue | undefined } {
  const tokens: SqlToken[] = [];
  const openParens: number[] = [];
  let sawNewline = false;
  let sawSpace = false;

  const pushToken = (kind: SqlTokenKind, text: string) => {
    tokens.push({ kind, text, sawNewlineBefore: sawNewline, adjacentToPrev: !sawSpace });
    sawNewline = false;
    sawSpace = false;
  };

  for (let i = 0; i < source.length;) {
    const ch = source[i] ?? "";
    if (ch === " " || ch === "\t" || ch === "\f" || ch === "\v") {
      sawSpace = true;
      i += 1;
      continue;
    }
    // Why: PostgreSQL treats both `\n` and bare `\r` as line breaks between adjacent string literals.
    if (ch === "\n" || ch === "\r") {
      sawNewline = true;
      sawSpace = true;
      i += 1;
      continue;
    }
    if (ch === "(" || ch === ")") {
      if (ch === "(") {
        openParens.push(i);
      } else {
        if (openParens.length === 0) {
          return { tokens, issue: { kind: "unbalanced_parentheses", ...positionOf(source, i) } };
        }
        openParens.pop();
      }
      pushToken("punct", ch);
      i += 1;
      continue;
    }
    const step = scanSqlToken(source, i, dialect);
    if (step.issue) {
      return { tokens, issue: step.issue };
    }
    if (step.token) {
      pushToken(step.token.kind, step.token.text);
    }
    i = step.next;
  }

  const unclosed = openParens.at(-1);
  if (unclosed !== undefined) {
    return { tokens, issue: { kind: "unbalanced_parentheses", ...positionOf(source, unclosed) } };
  }
  return { tokens, issue: undefined };
}

// Why: only true multi-character SQL operators break when whitespace is inserted between their
// characters; separate unary/binary operators such as `1+-2` (`1 + -2`) remain equivalent.
const COMPOUND_OPERATORS = new Set(
  "+= -= *= /= %= &= |= ^= <> != <= >= || && :: := => -> #> @> <@ ?& ?| << >> !< !> ~* !~ @@".split(" ")
);

function isSplitCompoundOperator(prevLeft: SqlToken | undefined, left: SqlToken, right: SqlToken): boolean {
  if (!left.adjacentToPrev || right.adjacentToPrev || prevLeft?.kind !== "punct" || left.kind !== "punct") {
    return false;
  }
  return COMPOUND_OPERATORS.has(`${prevLeft.text}${left.text}`);
}

/**
 * Finds the lexical faults that sql_fmt silently rewrites instead of rejecting: unterminated
 * strings, quoted identifiers and block comments, unbalanced parentheses, and dollar-quoted
 * strings (reported so the caller can skip them, because the engine reformats their contents).
 */
export function findSqlLexicalIssue(source: string, dialect: SqlDialect): SqlLexicalIssue | undefined {
  return tokenizeSql(source, dialect).issue;
}

/**
 * Verifies that formatted SQL preserves the scanned lexical token stream of the input, plus
 * PostgreSQL-significant newlines between adjacent string literals and unbroken compound operators.
 */
export function sqlOutputPreservesTokens(input: string, output: string, dialect: SqlDialect): boolean {
  const before = tokenizeSql(input, dialect);
  const after = tokenizeSql(output, dialect);
  if (before.issue || after.issue || before.tokens.length !== after.tokens.length) {
    return false;
  }
  const requiresStringNewline = dialect === "postgresql" || dialect === "generic";
  for (let i = 0; i < before.tokens.length; i++) {
    const left = before.tokens[i];
    const right = after.tokens[i];
    if (!left || !right || left.kind !== right.kind) {
      return false;
    }
    const textMatches =
      left.kind === "comment" ? left.text.trimEnd() === right.text.trimEnd() : left.text === right.text;
    if (!textMatches) {
      return false;
    }
    const prevLeft = before.tokens[i - 1];
    if (
      requiresStringNewline &&
      prevLeft?.kind === "string" &&
      left.kind === "string" &&
      left.sawNewlineBefore &&
      !right.sawNewlineBefore
    ) {
      return false;
    }
    if (isSplitCompoundOperator(prevLeft, left, right)) {
      return false;
    }
  }
  return true;
}
