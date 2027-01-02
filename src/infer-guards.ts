// Why: JSX shares HTML's paired-tag shape, but formatting JSX as HTML turns `{expr}` attributes
// into literal strings and collapses whitespace inside `{...}` child expressions. Only an explicit
// `<!DOCTYPE html>` document allows all-uppercase HTML tags (`<HTML>`, `<BODY>`) and `<pre>`/`<code>`
// text braces without mistaking JSX components like `<A href="x">` for HTML.
const UPPERCASE_HTML_TAGS = new Set(
  "A ABBR ADDRESS AREA ARTICLE ASIDE AUDIO B BASE BDI BDO BLOCKQUOTE BODY BR BUTTON CANVAS CAPTION CITE CODE COL COLGROUP DATA DATALIST DD DEL DETAILS DFN DIALOG DIV DL DT EM EMBED FIELDSET FIGCAPTION FIGURE FOOTER FORM H1 H2 H3 H4 H5 H6 HEAD HEADER HGROUP HR HTML I IFRAME IMG INPUT INS KBD LABEL LEGEND LI LINK MAIN MAP MARK MENU META METER NAV NOSCRIPT OBJECT OL OPTGROUP OPTION OUTPUT P PICTURE PRE PROGRESS Q RP RT RUBY S SAMP SCRIPT SEARCH SECTION SELECT SLOT SMALL SOURCE SPAN STRONG STYLE SUB SUMMARY SUP TABLE TBODY TD TEMPLATE TEXTAREA TFOOT TH THEAD TIME TITLE TR TRACK U UL VAR VIDEO WBR".split(
    " "
  )
);

function skipRawHtmlElement(code: string, afterOpenTag: number, tagName: string): number {
  const closeRe = new RegExp(`</${tagName}\\s*>`, "i");
  const match = closeRe.exec(code.slice(afterOpenTag));
  return match ? afterOpenTag + match.index + match[0].length : code.length;
}

function isSelfClosingTagEnd(code: string, gtIndex: number): boolean {
  let j = gtIndex - 1;
  while (j >= 0 && (code[j] === " " || code[j] === "\t" || code[j] === "\n" || code[j] === "\r")) {
    j -= 1;
  }
  return code[j] === "/";
}

function resolveRawContainerTag(
  code: string,
  start: number,
  gtIndex: number,
  tagName: string | undefined,
  isHtmlDoc: boolean
): string | undefined {
  if (code.startsWith("</", start) || isSelfClosingTagEnd(code, gtIndex)) {
    return undefined;
  }
  const lower = tagName?.toLowerCase();
  if (lower === "script" || lower === "style") {
    return lower;
  }
  return isHtmlDoc && (lower === "pre" || lower === "code") ? lower : undefined;
}

function scanHtmlTag(
  code: string,
  start: number,
  isHtmlDoc: boolean
): { end: number; isJsx: boolean; rawTag: string | undefined } {
  if (code.startsWith("<!--", start)) {
    const close = code.indexOf("-->", start + 4);
    return { end: close < 0 ? code.length : close + 3, isJsx: false, rawTag: undefined };
  }
  const nameMatch = /^<\/?([A-Za-z][\w.-]*)/.exec(code.slice(start));
  const tagName = nameMatch?.[1];
  if (tagName && /^[A-Z]/.test(tagName) && !(isHtmlDoc && UPPERCASE_HTML_TAGS.has(tagName))) {
    return { end: code.length, isJsx: true, rawTag: undefined };
  }
  let i = start + (nameMatch?.[0].length ?? 1);
  let quote: string | undefined;
  while (i < code.length) {
    const ch = code[i];
    if (quote !== undefined) {
      quote = ch === quote ? undefined : quote;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "{") {
      return { end: code.length, isJsx: true, rawTag: undefined };
    } else if (ch === ">") {
      return { end: i + 1, isJsx: false, rawTag: resolveRawContainerTag(code, start, i, tagName, isHtmlDoc) };
    }
    i += 1;
  }
  return { end: code.length, isJsx: false, rawTag: undefined };
}

export function looksLikeJsx(code: string): boolean {
  const isHtmlDoc = /^<!doctype html>/i.test(code.trimStart());
  for (let i = 0; i < code.length;) {
    const ch = code[i];
    if (ch === "<") {
      const tag = scanHtmlTag(code, i, isHtmlDoc);
      if (tag.isJsx) {
        return true;
      }
      i = tag.rawTag ? skipRawHtmlElement(code, tag.end, tag.rawTag) : tag.end;
      continue;
    }
    if (!isHtmlDoc && ch === "{" && code.indexOf("}", i + 1) > i) {
      return true;
    }
    i += 1;
  }
  return false;
}

// Why: Markdown with YAML front matter starts like a YAML document, but formatting it as YAML
// strips the indentation of code paragraphs and headings (`# ...`). Any non-blank line after a
// closing `---` or `...` (including `#` headings or indented `#` lines) is treated as Markdown
// body; a multi-document or trailing-comment YAML file needs an explicit language tag.
export function hasFrontMatterBody(trimmed: string): boolean {
  const lines = trimmed.split(/\r?\n/);
  const closing = lines.findIndex((line, index) => index > 0 && /^(?:---|\.\.\.)\s*$/.test(line));
  return closing >= 0 && lines.slice(closing + 1).some((line) => line.trim() !== "");
}

type ShellQuote = "'" | '"' | undefined;

interface ShellLineScan {
  nextQuote: ShellQuote;
  continues: boolean;
}

// Why: POSIX shells start `#` comments after whitespace or control operators (`;`, `|`, `&`,
// `(`, `)`), preserve quotes across continuation lines, and treat trailing `\ ` as an escaped
// space rather than a line continuation.
function scanShellLine(line: string, openQuote: ShellQuote): ShellLineScan {
  let quote: ShellQuote = openQuote;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote === "'") {
      if (ch === "'") {
        quote = undefined;
      }
      continue;
    }
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') {
        quote = undefined;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "#" && (i === 0 || /[\s;|&()]/.test(line[i - 1] ?? ""))) {
      return { nextQuote: undefined, continues: false };
    }
  }
  if (quote !== undefined) {
    return { nextQuote: quote, continues: true };
  }
  const effective = line.replace(/\r$/, "");
  let slashes = 0;
  for (let i = effective.length - 1; i >= 0 && effective[i] === "\\"; i--) {
    slashes += 1;
  }
  return { nextQuote: undefined, continues: slashes % 2 === 1 };
}

function stripShellSecondaryPrompt(line: string): string {
  return /^\s*>(?:\s|$)/.test(line) ? line.replace(/^\s*> ?/, "") : line;
}

/**
 * Strips leading `$` and secondary `>` prompts from a prompt-only shell transcript.
 * Returns `undefined` when any non-blank, non-comment, non-continuation line lacks a `$` prompt.
 */
export function stripPromptOnlyShellLines(lines: readonly string[]): string[] | undefined {
  let sawPrompt = false;
  let inContinuation = false;
  let openQuote: ShellQuote;
  const output: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      // Why: a blank line after a trailing `\` consumes the line continuation, so a subsequent
      // non-prompt line is stdout rather than part of the command.
      if (openQuote === undefined) {
        inContinuation = false;
      }
      output.push(line);
      continue;
    }
    if (openQuote === undefined && !inContinuation && trimmed.startsWith("#")) {
      output.push(line);
      continue;
    }
    if (inContinuation || openQuote !== undefined) {
      const body = stripShellSecondaryPrompt(line);
      const scanned = scanShellLine(body, openQuote);
      openQuote = scanned.nextQuote;
      inContinuation = scanned.continues;
      output.push(body);
      continue;
    }
    if (!/^\$\s+\S/.test(trimmed)) {
      return undefined;
    }
    sawPrompt = true;
    const body = line.replace(/^\s*\$\s+/, "");
    const scanned = scanShellLine(body, undefined);
    openQuote = scanned.nextQuote;
    inContinuation = scanned.continues;
    output.push(body);
  }

  return sawPrompt ? output : undefined;
}

export function isPromptOnlyShell(lines: readonly string[]): boolean {
  return stripPromptOnlyShellLines(lines) !== undefined;
}

function isHeredocStart(code: string, index: number): boolean {
  return (
    code[index - 1] !== "<" &&
    code[index] === "<" &&
    code[index + 1] === "<" &&
    code[index + 2] !== "<" &&
    /^<<-?[ \t]*(?:\\|['"]|[^\s<)&|;])/.test(code.slice(index))
  );
}

function scanQuotedShellCr(code: string, start: number, quote: "'" | '"'): { next: number; hasCr: boolean } {
  for (let i = start + 1; i < code.length; i++) {
    const ch = code[i];
    if (ch === "\r") {
      return { next: i, hasCr: true };
    }
    if (quote === '"' && ch === "\\") {
      if (code[i + 1] === "\r") {
        return { next: i, hasCr: true };
      }
      i += 1;
    } else if (ch === quote) {
      return { next: i, hasCr: false };
    }
  }
  return { next: code.length, hasCr: false };
}

// Why: `shfmt` converts `\r\n` inside quoted shell strings and heredocs to `\n`, altering
// runtime output bytes. Scanning inside one quote/comment-aware loop skips `#` comments (so
// apostrophes or `<<EOF` in comments are ignored), skips `$((...))` bitshifts, catches `\\\r`
// in double quotes, and detects POSIX heredocs (`<<EOF`, `<<\EOF`, `<<1`).
export function hasCarriageReturnInShellQuotes(code: string): boolean {
  if (!code.includes("\r")) {
    return false;
  }
  let arithDepth = 0;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (ch === "\\") {
      i += 1;
    } else if (ch === "#" && (i === 0 || /[\s;|&()]/.test(code[i - 1] ?? ""))) {
      const nl = code.indexOf("\n", i);
      i = nl < 0 ? code.length : nl;
    } else if (ch === "'" || ch === '"') {
      const res = scanQuotedShellCr(code, i, ch);
      if (res.hasCr) {
        return true;
      }
      i = res.next;
    } else if (ch === "(" && code[i + 1] === "(") {
      arithDepth += 1;
      i += 1;
    } else if (ch === ")" && code[i + 1] === ")" && arithDepth > 0) {
      arithDepth -= 1;
      i += 1;
    } else if (arithDepth === 0 && isHeredocStart(code, i)) {
      return true;
    }
  }
  return false;
}

function skipJsStringOrComment(code: string, start: number): number | undefined {
  const ch = code[start];
  if (ch === "/" && code[start + 1] === "/") {
    const nl = code.indexOf("\n", start + 2);
    return nl < 0 ? code.length : nl + 1;
  }
  if (ch === "/" && code[start + 1] === "*") {
    const close = code.indexOf("*/", start + 2);
    return close < 0 ? code.length : close + 2;
  }
  if (ch === "'" || ch === '"' || ch === "`") {
    let i = start + 1;
    while (i < code.length) {
      if (code[i] === "\\") {
        i += 2;
        continue;
      }
      if (code[i] === ch) {
        return i + 1;
      }
      i += 1;
    }
    return code.length;
  }
  return undefined;
}

function collectJsxMultiSpaceRuns(text: string, out: string[]): void {
  const lines = text.split("\n");
  if (lines.length === 1) {
    if (/[ ]{2,}/.test(text) && text.trim() !== "") {
      out.push(text);
    }
    return;
  }
  // Why: in multi-line JSX text, the first line keeps leading spaces (trimmed at EOL), the last
  // line strips leading indentation (keeps trailing spaces), and middle lines trim both ends.
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    const trimmed = i === 0 ? raw.trimEnd() : i === lines.length - 1 ? raw.trimStart() : raw.trim();
    if (trimmed !== "" && /[ ]{2,}/.test(trimmed)) {
      out.push(trimmed);
    }
  }
}

const JSX_PRECEDING_KEYWORDS = new Set(["return", "yield", "await", "throw", "case", "else", "do", "void", "typeof"]);

function isJsxTagStart(code: string, index: number): boolean {
  const next = code[index + 1] ?? "";
  if (next === "/" || next === ">") {
    return true;
  }
  if (!/[A-Za-z]/.test(next)) {
    return false;
  }
  let prev = index - 1;
  while (prev >= 0 && /[ \t\r\n]/.test(code[prev] ?? "")) {
    prev -= 1;
  }
  const prevCh = code[prev];
  if (prevCh === undefined || !/[A-Za-z0-9_$)\]]/.test(prevCh)) {
    return true;
  }
  // Why: `return <pre>...</pre>`, `yield <div>...</div>`, etc. end with a word char before `<`.
  let wordStart = prev;
  while (wordStart > 0 && /[A-Za-z0-9_$]/.test(code[wordStart - 1] ?? "")) {
    wordStart -= 1;
  }
  return code[wordStart - 1] !== "." && JSX_PRECEDING_KEYWORDS.has(code.slice(wordStart, prev + 1));
}

function scanJsxTagEnd(code: string, start: number): { end: number; isTag: boolean; selfClosing: boolean } {
  let braceDepth = 0;
  for (let i = start + 1; i < code.length; i++) {
    const skipped = skipJsStringOrComment(code, i);
    if (skipped !== undefined) {
      i = skipped - 1;
      continue;
    }
    const ch = code[i];
    if (ch === "{") {
      braceDepth += 1;
    } else if (ch === "}" && braceDepth > 0) {
      braceDepth -= 1;
    } else if (
      braceDepth === 0 &&
      (ch === "," || (ch === "e" && /^extends\b/.test(code.slice(i)) && /\s/.test(code[i - 1] ?? "")))
    ) {
      // Why: TSX generic parameter lists like `<T,>` or `<T extends object>` are not JSX tags.
      return { end: i + 1, isTag: false, selfClosing: true };
    } else if (ch === ">" && braceDepth === 0) {
      return { end: i + 1, isTag: true, selfClosing: isSelfClosingTagEnd(code, i) };
    }
  }
  return { end: code.length, isTag: false, selfClosing: true };
}

type JsxScanMode = { kind: "jsx" } | { kind: "expr"; braces: number };

function stepExprMode(stack: JsxScanMode[], ch: string): void {
  const top = stack.at(-1);
  if (top?.kind !== "expr") {
    return;
  }
  if (ch === "{") {
    top.braces += 1;
  } else if (top.braces <= 1) {
    stack.pop();
  } else {
    top.braces -= 1;
  }
}

function applyJsxTag(stack: JsxScanMode[], code: string, index: number): number {
  const tag = scanJsxTagEnd(code, index);
  if (tag.isTag) {
    if (code[index + 1] === "/") {
      if (stack.at(-1)?.kind === "jsx") {
        stack.pop();
      }
    } else if (!tag.selfClosing) {
      stack.push({ kind: "jsx" });
    }
  }
  return tag.end;
}

function extractJsxInlineMultiSpaces(code: string): string[] {
  const runs: string[] = [];
  const stack: JsxScanMode[] = [];

  for (let i = 0; i < code.length;) {
    const inJsxText = stack.at(-1)?.kind === "jsx";
    if (inJsxText) {
      let end = i;
      while (end < code.length && code[end] !== "<" && code[end] !== "{") {
        end += 1;
      }
      if (end > i) {
        collectJsxMultiSpaceRuns(code.slice(i, end), runs);
        i = end;
        continue;
      }
      if (code[i] === "{") {
        stack.push({ kind: "expr", braces: 1 });
        i += 1;
        continue;
      }
    }
    const skipped = skipJsStringOrComment(code, i);
    if (skipped !== undefined) {
      i = skipped;
      continue;
    }
    const ch = code[i] ?? "";
    if (stack.at(-1)?.kind === "expr" && (ch === "{" || ch === "}")) {
      stepExprMode(stack, ch);
      i += 1;
      continue;
    }
    i = ch === "<" && (inJsxText || isJsxTagStart(code, i)) ? applyJsxTag(stack, code, i) : i + 1;
  }
  return runs;
}

// Why: `@wasm-fmt/web_fmt` collapses runs of spaces inside JSX text (`<pre>a   b</pre>` ->
// `<pre>a b</pre>`, `<div>a   b{x}</div>` -> `<div>a b{x}</div>`), changing compiled JSX strings.
// Scanning JSX text nodes directly avoids false positives on indentation or `<`/`>` comparisons.
export function hasCollapsedJsxTextSpaces(input: string, output: string): boolean {
  const before = extractJsxInlineMultiSpaces(input);
  if (before.length === 0) {
    return false;
  }
  const after = extractJsxInlineMultiSpaces(output);
  return before.some((run) => !after.includes(run));
}
