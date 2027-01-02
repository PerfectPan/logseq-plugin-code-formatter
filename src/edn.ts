import { EdnSyntaxError, type Token, tokenizeEdn } from "./edn-lexer";

type Node =
  | { kind: "atom"; text: string; isKeyword: boolean }
  | { kind: "comment"; text: string }
  | { kind: "prefix"; prefix: string; target: Node }
  | {
      kind: "seq";
      open: "(" | "[" | "{" | "#{" | "#(";
      close: ")" | "]" | "}";
      items: Node[];
    };

const DATALOG_SECTIONS = new Set([":find", ":keys", ":syms", ":strs", ":in", ":with", ":where", ":rules"]);

const SPECIAL_LIST_FORMS = new Set([
  "def",
  "defn",
  "defn-",
  "defmacro",
  "defonce",
  "fn",
  "let",
  "loop",
  "binding",
  "when",
  "when-let",
  "when-not",
  "if",
  "if-let",
  "if-not",
  "do",
  "cond",
  "case",
  "ns",
  "try",
  "catch",
  "finally",
  "d/q",
  "query",
  "and",
  "or",
  "not",
  "not-join",
  "or-join"
]);

const MAX_WIDTH = 80;

function matchingClose(open: "(" | "[" | "{" | "#{" | "#("): ")" | "]" | "}" {
  switch (open) {
    case "(":
    case "#(":
      return ")";
    case "[":
      return "]";
    case "{":
    case "#{":
      return "}";
  }
}

function parse(tokens: Token[]): Node[] {
  let index = 0;

  function parseInto(target: Node[]): void {
    const token = tokens[index++];
    if (!token) {
      throw new EdnSyntaxError("Unexpected end of input", 1, 1);
    }
    if (token.kind === "comment") {
      target.push({ kind: "comment", text: token.value });
      return;
    }
    if (token.kind === "atom") {
      target.push({ kind: "atom", text: token.value, isKeyword: token.value.startsWith(":") });
      return;
    }
    if (token.kind === "prefix") {
      // Comments between a reader prefix and its target must stay as siblings so
      // formatting never places the target form inside a line comment.
      while (index < tokens.length) {
        const maybeComment = tokens[index];
        if (maybeComment?.kind !== "comment") {
          break;
        }
        target.push({ kind: "comment", text: maybeComment.value });
        index += 1;
      }
      if (index >= tokens.length) {
        throw new EdnSyntaxError(`Expected form after '${token.value}'`, token.line, token.column);
      }
      const inner: Node[] = [];
      parseInto(inner);
      const targetNode = inner.pop();
      if (!targetNode) {
        throw new EdnSyntaxError(`Expected form after '${token.value}'`, token.line, token.column);
      }
      for (const comment of inner) {
        target.push(comment);
      }
      target.push({ kind: "prefix", prefix: token.value, target: targetNode });
      return;
    }
    if (token.kind === "open") {
      const expected = matchingClose(token.value);
      const items: Node[] = [];
      while (index < tokens.length) {
        const next = tokens[index];
        if (next?.kind === "close") {
          index += 1;
          if (next.value !== expected) {
            throw new EdnSyntaxError(
              `Mismatched delimiter: expected '${expected}' but found '${next.value}'`,
              next.line,
              next.column
            );
          }
          target.push({ kind: "seq", open: token.value, close: expected, items });
          return;
        }
        parseInto(items);
      }
      throw new EdnSyntaxError(`Unclosed delimiter '${token.value}'`, token.line, token.column);
    }

    throw new EdnSyntaxError(`Unexpected closing delimiter '${token.value}'`, token.line, token.column);
  }

  const nodes: Node[] = [];
  while (index < tokens.length) {
    parseInto(nodes);
  }
  return nodes;
}

function containsComment(node: Node): boolean {
  switch (node.kind) {
    case "comment":
      return true;
    case "atom":
      return false;
    case "prefix":
      return containsComment(node.target);
    case "seq":
      return node.items.some(containsComment);
  }
}

function formatInline(node: Node): string {
  switch (node.kind) {
    case "comment":
      return node.text;
    case "atom":
      return node.text;
    case "prefix":
      return `${node.prefix}${formatInline(node.target)}`;
    case "seq":
      return `${node.open}${node.items.map(formatInline).join(" ")}${node.close}`;
  }
}

function isDatalogQueryVec(node: Node): boolean {
  if (node.kind !== "seq" || node.open !== "[") {
    return false;
  }
  const nonComments = node.items.filter((item) => item.kind !== "comment");
  const first = nonComments[0];
  if (nonComments.length < 2 || first?.kind !== "atom" || first.text !== ":find") {
    return false;
  }
  return nonComments.some((item) => item.kind === "atom" && DATALOG_SECTIONS.has(item.text) && item.text !== ":find");
}

function isSectionKeyword(node: Node): node is { kind: "atom"; text: string; isKeyword: true } {
  return node.kind === "atom" && node.isKeyword && DATALOG_SECTIONS.has(node.text);
}

function endsWithLineComment(text: string): boolean {
  const lastLine = text.slice(text.lastIndexOf("\n") + 1);
  let inString = false;
  for (let i = 0; i < lastLine.length; i++) {
    const ch = lastLine[i];
    if (ch === "\\") {
      // Why: skip escaped chars in strings and character literals (`\;`, `\"`) outside strings.
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (!inString && (ch === ";" || (ch === "#" && lastLine[i + 1] === "!"))) {
      return true;
    }
  }
  return false;
}

function appendClosingDelimiter(
  rendered: string,
  close: ")" | "]" | "}",
  lastItem: Node | undefined,
  indent: number
): string {
  if (lastItem?.kind === "comment" || endsWithLineComment(rendered)) {
    return `${rendered}\n${" ".repeat(indent)}${close}`;
  }
  return `${rendered}${close}`;
}

type NodeRenderer = (node: Node, indent: number, width: number) => string;

function formatDatalogQuery(items: Node[], indent: number, width: number, renderNode: NodeRenderer): string {
  const pad = " ".repeat(indent + 1);
  const clausePad = " ".repeat(indent + 3);
  const sections: Array<{ keyword: string; items: Node[] }> = [];
  const leadingComments: string[] = [];

  for (const item of items) {
    if (isSectionKeyword(item)) {
      sections.push({ keyword: item.text, items: [] });
    } else if (sections.length === 0) {
      leadingComments.push(renderNode(item, indent + 1, width));
    } else {
      sections.at(-1)?.items.push(item);
    }
  }

  const lines: string[] = [];
  for (let cIdx = 0; cIdx < leadingComments.length; cIdx++) {
    lines.push(cIdx === 0 ? `[${leadingComments[cIdx]}` : `${pad}${leadingComments[cIdx]}`);
  }

  for (let sIdx = 0; sIdx < sections.length; sIdx++) {
    const sec = sections[sIdx];
    if (!sec) {
      continue;
    }
    const prefix = sIdx === 0 && lines.length === 0 ? `[${sec.keyword}` : `${pad}${sec.keyword}`;
    if (sec.keyword === ":where" || sec.keyword === ":rules") {
      lines.push(prefix);
      for (const clause of sec.items) {
        lines.push(`${clausePad}${renderNode(clause, indent + 3, width)}`);
      }
      continue;
    }

    const hasComments = sec.items.some(containsComment);
    const inlineArgs = sec.items.map(formatInline).join(" ");
    const candidate = inlineArgs ? `${prefix} ${inlineArgs}` : prefix;
    if (!hasComments && candidate.length <= width) {
      lines.push(candidate);
    } else {
      lines.push(prefix);
      for (const arg of sec.items) {
        lines.push(`${clausePad}${renderNode(arg, indent + 3, width)}`);
      }
    }
  }

  return appendClosingDelimiter(lines.join("\n"), "]", items.at(-1), indent);
}

function tryFormatInlineSeq(
  open: "(" | "[" | "{" | "#{" | "#(",
  close: ")" | "]" | "}",
  items: Node[],
  indent: number,
  width: number,
  alwaysInlineCount = 0
): string | undefined {
  if (items.some(containsComment)) {
    return undefined;
  }
  const inline = `${open}${items.map(formatInline).join(" ")}${close}`;
  if (items.length <= alwaysInlineCount || inline.length + indent <= width) {
    return inline;
  }
  return undefined;
}

function formatMap(
  open: "{" | "#{",
  close: "}",
  items: Node[],
  indent: number,
  width: number,
  renderNode: NodeRenderer
): string {
  const inline = tryFormatInlineSeq(open, close, items, indent, width, 2);
  if (inline !== undefined) {
    return inline;
  }

  const itemIndent = indent + open.length;
  const pad = " ".repeat(itemIndent);
  const lines: string[] = [];
  let i = 0;

  while (i < items.length) {
    const current = items[i];
    if (!current) {
      break;
    }
    if (current.kind === "comment") {
      lines.push(current.text);
      i += 1;
      continue;
    }

    const next = items[i + 1];
    if (open === "{" && next !== undefined && next.kind !== "comment") {
      const key = renderNode(current, itemIndent, width);
      const val = renderNode(next, itemIndent + key.length + 1, width);
      const pair = `${key} ${val}`;
      if (!key.includes("\n") && !endsWithLineComment(key) && itemIndent + pair.length <= width) {
        lines.push(pair);
      } else {
        const valIndented = renderNode(next, itemIndent + 2, width);
        lines.push(`${key}\n${" ".repeat(itemIndent + 2)}${valIndented}`);
      }
      i += 2;
      continue;
    }

    lines.push(renderNode(current, itemIndent, width));
    i += 1;
  }

  return appendClosingDelimiter(`${open}${lines.join(`\n${pad}`)}`, close, items.at(-1), indent);
}

function formatList(
  open: "(" | "#(",
  close: ")",
  items: Node[],
  indent: number,
  width: number,
  renderNode: NodeRenderer
): string {
  const inline = tryFormatInlineSeq(open, close, items, indent, width);
  if (inline !== undefined) {
    return inline;
  }
  const first = items[0];
  if (!first) {
    return `${open}${close}`;
  }

  const isSpecial = open === "(" && first.kind === "atom" && SPECIAL_LIST_FORMS.has(first.text);
  const bodyIndent = isSpecial ? indent + 2 : indent + open.length;
  const pad = " ".repeat(bodyIndent);

  if (first.kind === "comment") {
    return appendClosingDelimiter(
      `${open}${items.map((it) => renderNode(it, bodyIndent, width)).join(`\n${pad}`)}`,
      close,
      items.at(-1),
      indent
    );
  }

  const head = renderNode(first, indent + open.length, width);
  const secondNode = items[1];
  if (!secondNode) {
    return appendClosingDelimiter(`${open}${head}`, close, first, indent);
  }

  if (isSpecial && secondNode.kind !== "comment") {
    const second = renderNode(secondNode, indent + open.length + head.length + 1, width);
    const firstLine = `${open}${head} ${second}`;
    const rest = items.slice(2);
    if (!firstLine.includes("\n") && firstLine.length + indent <= width) {
      if (rest.length === 0) {
        return appendClosingDelimiter(firstLine, close, secondNode, indent);
      }
      return appendClosingDelimiter(
        `${firstLine}\n${rest.map((it) => `${pad}${renderNode(it, bodyIndent, width)}`).join("\n")}`,
        close,
        items.at(-1),
        indent
      );
    }
  }

  const restLines = items.slice(1).map((it) => `${pad}${renderNode(it, bodyIndent, width)}`);
  return appendClosingDelimiter(`${open}${head}\n${restLines.join("\n")}`, close, items.at(-1), indent);
}

function formatNode(node: Node, indent: number, width: number): string {
  switch (node.kind) {
    case "comment":
      return node.text;
    case "atom":
      return node.text;
    case "prefix":
      return `${node.prefix}${formatNode(node.target, indent + node.prefix.length, width)}`;
    case "seq": {
      if (node.items.length === 0) {
        return `${node.open}${node.close}`;
      }
      if (isDatalogQueryVec(node)) {
        return formatDatalogQuery(node.items, indent, width, formatNode);
      }
      if (node.open === "{" || node.open === "#{") {
        return formatMap(node.open, "}", node.items, indent, width, formatNode);
      }
      if (node.open === "(" || node.open === "#(") {
        return formatList(node.open, ")", node.items, indent, width, formatNode);
      }
      const inline = formatInline(node);
      if (!node.items.some(containsComment) && inline.length + indent <= width) {
        return inline;
      }
      const itemIndent = indent + node.open.length;
      const pad = " ".repeat(itemIndent);
      return appendClosingDelimiter(
        `${node.open}${node.items.map((it) => formatNode(it, itemIndent, width)).join(`\n${pad}`)}`,
        node.close,
        node.items.at(-1),
        indent
      );
    }
  }
}

export function formatEdn(source: string): string {
  // Why: do not normalize `\r\n` globally before lexing, because string literals (`["a\r\nb"]`)
  // preserve carriage returns in Clojure; the lexer skips `\r` outside literals as whitespace.
  const tokens = tokenizeEdn(source);
  if (tokens.length === 0) {
    return source.trim();
  }
  const ast = parse(tokens);
  return ast.map((node) => formatNode(node, 0, MAX_WIDTH)).join("\n\n");
}
