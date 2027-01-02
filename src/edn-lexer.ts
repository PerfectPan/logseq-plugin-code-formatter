export class EdnSyntaxError extends Error {
  readonly line: number;
  readonly column: number;

  constructor(message: string, line: number, column: number) {
    super(message);
    this.name = "EdnSyntaxError";
    this.line = line;
    this.column = column;
  }
}

export type Token =
  | { kind: "open"; value: "(" | "[" | "{" | "#{" | "#("; line: number; column: number }
  | { kind: "close"; value: ")" | "]" | "}"; line: number; column: number }
  | { kind: "prefix"; value: string; line: number; column: number }
  | { kind: "comment"; value: string; line: number; column: number }
  | { kind: "atom"; value: string; line: number; column: number };

interface LexerState {
  readonly source: string;
  index: number;
  line: number;
  column: number;
}

function isWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === ",";
}

function isDelimiter(ch: string): boolean {
  return ch === "(" || ch === ")" || ch === "[" || ch === "]" || ch === "{" || ch === "}";
}

// Why: `'` is a quote prefix only where a form starts. Inside a symbol it is part of the name
// (`inc'`), so it is not a boundary here; `scanPrefixOrAtom` handles the leading quote.
// `\` starts a character literal (`\;`, `\a`) even immediately after an atom (`[x\; y]`).
function isMacroBoundary(ch: string): boolean {
  return (
    isWhitespace(ch) ||
    isDelimiter(ch) ||
    ch === '"' ||
    ch === ";" ||
    ch === "\\" ||
    ch === "`" ||
    ch === "~" ||
    ch === "@" ||
    ch === "^"
  );
}

function advance(state: LexerState, count = 1): void {
  for (let k = 0; k < count; k++) {
    if (state.source[state.index] === "\n") {
      state.line += 1;
      state.column = 1;
    } else {
      state.column += 1;
    }
    state.index += 1;
  }
}

function scanWhileAtom(state: LexerState, stopAtDispatch = false): void {
  while (state.index < state.source.length) {
    const ch = state.source[state.index] ?? "";
    // Why: in Clojure, `#` is a non-terminating macro character inside symbols (`a#!b`, `foo#`),
    // whereas the number reader stops at `#` so `1#!ignored`, `1#"a"`, and `1#{:a}` start dispatch.
    if (isMacroBoundary(ch) || (stopAtDispatch && ch === "#")) {
      break;
    }
    advance(state);
  }
}

function scanQuotedLiteral(
  state: LexerState,
  startIdx: number,
  startLine: number,
  startCol: number,
  errorMessage: string
): Token {
  let closed = false;
  while (state.index < state.source.length) {
    const cur = state.source[state.index];
    if (cur === "\\") {
      advance(state);
      if (state.index >= state.source.length) {
        break;
      }
      advance(state);
      continue;
    }
    if (cur === '"') {
      advance(state);
      closed = true;
      break;
    }
    advance(state);
  }
  if (!closed) {
    throw new EdnSyntaxError(errorMessage, startLine, startCol);
  }
  return {
    kind: "atom",
    value: state.source.slice(startIdx, state.index),
    line: startLine,
    column: startCol
  };
}

function scanCommentToken(state: LexerState, startLine: number, startCol: number): Token {
  let end = state.index;
  while (end < state.source.length && state.source[end] !== "\n" && state.source[end] !== "\r") {
    end += 1;
  }
  const value = state.source.slice(state.index, end);
  advance(state, end - state.index);
  return { kind: "comment", value, line: startLine, column: startCol };
}

function scanDispatchToken(state: LexerState, startLine: number, startCol: number): Token {
  const startIdx = state.index;
  const next = state.source[state.index + 1];

  if (next === "{" || next === "(") {
    advance(state, 2);
    return { kind: "open", value: `#${next}`, line: startLine, column: startCol };
  }
  if (next === '"') {
    advance(state, 2);
    return scanQuotedLiteral(state, startIdx, startLine, startCol, "Unterminated regex literal");
  }
  // Why: the Clojure reader treats `#!` as a line comment (script shebangs). Without this it
  // falls through to tagged literals and the interpreter path is split across lines.
  if (next === "!") {
    return scanCommentToken(state, startLine, startCol);
  }
  if (next === "_" || next === "'") {
    advance(state, 2);
    return { kind: "prefix", value: `#${next}`, line: startLine, column: startCol };
  }
  if (next === "?") {
    const isSplicing = state.source[state.index + 2] === "@";
    advance(state, isSplicing ? 3 : 2);
    return { kind: "prefix", value: isSplicing ? "#?@" : "#?", line: startLine, column: startCol };
  }
  if (next === "#") {
    advance(state, 2);
    scanWhileAtom(state);
    return { kind: "atom", value: state.source.slice(startIdx, state.index), line: startLine, column: startCol };
  }

  advance(state);
  scanWhileAtom(state);
  const tag = state.source.slice(startIdx, state.index);
  return { kind: "prefix", value: `${tag} `, line: startLine, column: startCol };
}

function scanCharacterToken(state: LexerState, startLine: number, startCol: number): Token {
  const startIdx = state.index;
  advance(state);
  if (state.index >= state.source.length) {
    throw new EdnSyntaxError("Incomplete character literal", startLine, startCol);
  }
  advance(state);
  scanWhileAtom(state);
  return { kind: "atom", value: state.source.slice(startIdx, state.index), line: startLine, column: startCol };
}

function scanPrefixOrAtom(state: LexerState, ch: string, startLine: number, startCol: number): Token {
  if (ch === "~" && state.source[state.index + 1] === "@") {
    advance(state, 2);
    return { kind: "prefix", value: "~@", line: startLine, column: startCol };
  }
  if (ch === "'" || ch === "`" || ch === "~" || ch === "@" || ch === "^") {
    advance(state);
    return { kind: "prefix", value: ch, line: startLine, column: startCol };
  }
  const startIdx = state.index;
  const next = state.source[state.index + 1] ?? "";
  const isNumberStart = (ch >= "0" && ch <= "9") || ((ch === "+" || ch === "-") && next >= "0" && next <= "9");
  scanWhileAtom(state, isNumberStart);
  return { kind: "atom", value: state.source.slice(startIdx, state.index), line: startLine, column: startCol };
}

export function tokenizeEdn(source: string): Token[] {
  const tokens: Token[] = [];
  const state: LexerState = { source, index: 0, line: 1, column: 1 };

  while (state.index < source.length) {
    const ch = source[state.index] ?? "";
    if (isWhitespace(ch)) {
      advance(state);
      continue;
    }

    const startLine = state.line;
    const startCol = state.column;

    if (ch === ";") {
      tokens.push(scanCommentToken(state, startLine, startCol));
    } else if (ch === "(" || ch === "[" || ch === "{") {
      tokens.push({ kind: "open", value: ch, line: startLine, column: startCol });
      advance(state);
    } else if (ch === ")" || ch === "]" || ch === "}") {
      tokens.push({ kind: "close", value: ch, line: startLine, column: startCol });
      advance(state);
    } else if (ch === '"') {
      const startIdx = state.index;
      advance(state);
      tokens.push(scanQuotedLiteral(state, startIdx, startLine, startCol, "Unterminated string literal"));
    } else if (ch === "\\") {
      tokens.push(scanCharacterToken(state, startLine, startCol));
    } else if (ch === "#") {
      tokens.push(scanDispatchToken(state, startLine, startCol));
    } else {
      tokens.push(scanPrefixOrAtom(state, ch, startLine, startCol));
    }
  }

  return tokens;
}
