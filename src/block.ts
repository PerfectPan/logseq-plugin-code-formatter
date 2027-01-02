import * as z from "zod/mini";
import type { CanonicalLanguage } from "./sanitize";

export type BlockStorage = "db-code" | "fenced";

export interface ParsedCodeBlock {
  readonly uuid: string;
  readonly storage: BlockStorage;
  readonly rawText: string;
  readonly rawLanguage: string | undefined;
  readonly code: string;
}

const DISPLAY_TYPE_KEYS = [
  ":logseq.property.node/display-type",
  "___kw___logseq.property.node/display-type",
  "logseq.property.node/display-type"
] as const;

const CODE_LANG_KEYS = [
  ":logseq.property.code/lang",
  "___kw___logseq.property.code/lang",
  "logseq.property.code/lang"
] as const;

const blockPageObjectSchema = z.object({
  uuid: z.catch(z.optional(z.string()), undefined),
  id: z.catch(z.optional(z.union([z.number(), z.string()])), undefined)
});

const blockPageFieldSchema = z.union([z.string(), z.number(), blockPageObjectSchema]);

const rawRecordSchema = z.record(z.string(), z.unknown());

const rawBlockSchema = z.object({
  uuid: z.string(),
  title: z.catch(z.optional(z.string()), undefined),
  content: z.catch(z.optional(z.string()), undefined),
  page: z.catch(z.optional(blockPageFieldSchema), undefined),
  properties: z.optional(z.unknown()),
  children: z.catch(z.optional(z.array(z.unknown())), undefined)
});

interface PageRef {
  readonly uuid: string | undefined;
  readonly id: string | number | undefined;
  readonly raw: string | number | undefined;
}

export interface StoredBlockState {
  readonly rawText: string;
  readonly storage: BlockStorage | "other";
  readonly rawLanguage: string | undefined;
  readonly pageRef: PageRef | undefined;
}

function extractPageRef(page: z.infer<typeof blockPageFieldSchema> | undefined): PageRef | undefined {
  if (page === undefined) {
    return undefined;
  }
  if (typeof page === "string" || typeof page === "number") {
    return { uuid: undefined, id: undefined, raw: page };
  }
  if (page.uuid === undefined && page.id === undefined) {
    return undefined;
  }
  return { uuid: page.uuid, id: page.id, raw: undefined };
}

function readFirstString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const parsed = z.string().safeParse(record[key]);
    if (parsed.success) {
      return parsed.data;
    }
  }
  return undefined;
}

function isDbCodeValue(value: string | undefined): boolean {
  return value === ":code" || value === "code" || value === "___kw___code";
}

function isDbCodeBlock(record: Record<string, unknown>, properties: Record<string, unknown> | undefined): boolean {
  if (isDbCodeValue(readFirstString(record, DISPLAY_TYPE_KEYS))) {
    return true;
  }
  return properties !== undefined && isDbCodeValue(readFirstString(properties, DISPLAY_TYPE_KEYS));
}

function readDbCodeLanguage(
  record: Record<string, unknown>,
  properties: Record<string, unknown> | undefined
): string | undefined {
  const direct = readFirstString(record, CODE_LANG_KEYS);
  if (direct !== undefined) {
    return direct;
  }
  return properties !== undefined ? readFirstString(properties, CODE_LANG_KEYS) : undefined;
}

// Why: CommonMark allows 0-3 leading spaces and 3+ backticks on opening and closing fences,
// only spaces/tabs after a closing fence (not NBSP), and strips up to the opening fence's
// indentation from each content line. Line endings include `\r\n`, `\n`, and standalone `\r`.
const FENCE_OPEN_PATTERN = /^([ ]{0,3})(`{3,})([^`]*)$/;

interface RawLine {
  text: string;
  ending: string;
}

function splitLinesPreservingEndings(source: string): RawLine[] {
  const lines: RawLine[] = [];
  const re = /\r\n|\n|\r/g;
  let last = 0;
  for (let match = re.exec(source); match !== null; match = re.exec(source)) {
    lines.push({ text: source.slice(last, match.index), ending: match[0] });
    last = match.index + match[0].length;
  }
  lines.push({ text: source.slice(last), ending: "" });
  return lines;
}

function isClosingFence(line: string, openLength: number): boolean {
  const match = /^[ ]{0,3}(`{3,})[ \t]*$/.exec(line);
  return match?.[1] !== undefined && match[1].length >= openLength;
}

function stripFenceIndent(line: string, indent: number): string {
  if (indent === 0) {
    return line;
  }
  let stripped = 0;
  while (stripped < indent && line[stripped] === " ") {
    stripped += 1;
  }
  return line.slice(stripped);
}

// Why: a block can hold several fenced regions. The block is only safe to rewrite as one code
// block when the first closing fence is the last non-blank line; otherwise the prose or second
// region between the fences would be handed to the formatter.
function parseFencedCode(lines: readonly RawLine[]): { rawLanguage: string | undefined; code: string } | undefined {
  const openMatch = lines[0]?.text.match(FENCE_OPEN_PATTERN);
  if (!openMatch?.[2]) {
    return undefined;
  }
  const indent = openMatch[1]?.length ?? 0;
  const openLength = openMatch[2].length;
  const infoString = openMatch[3]?.trim() ?? "";
  if (infoString !== "" && !/^[a-zA-Z0-9_+.-]+(?:\s+[a-zA-Z0-9_+.-]+)*$/.test(infoString)) {
    return undefined;
  }
  const closing = lines.findIndex((line, index) => index > 0 && isClosingFence(line.text, openLength));
  if (closing < 0 || lines.slice(closing + 1).some((line) => line.text.trim() !== "")) {
    return undefined;
  }
  const content = lines.slice(1, closing);
  const endsWithEmptyLine = content.at(-1)?.text.trim() === "";
  let code = "";
  for (let i = 0; i < content.length; i++) {
    const item = content[i];
    if (!item) {
      continue;
    }
    code += stripFenceIndent(item.text, indent);
    if (i < content.length - 1) {
      code += item.ending;
    } else if (endsWithEmptyLine) {
      code += "\n";
    }
  }
  return {
    rawLanguage: infoString || undefined,
    code
  };
}

export function parseCodeBlock(rawBlock: unknown): ParsedCodeBlock | undefined {
  const recordResult = rawRecordSchema.safeParse(rawBlock);
  if (!recordResult.success) {
    return undefined;
  }

  const blockResult = rawBlockSchema.safeParse(rawBlock);
  if (!blockResult.success) {
    return undefined;
  }

  const { uuid, title, content, properties: rawProperties } = blockResult.data;
  const rawText = title ?? content;
  if (rawText === undefined) {
    return undefined;
  }

  const propsResult = rawRecordSchema.safeParse(rawProperties);
  const properties = propsResult.success ? propsResult.data : undefined;

  if (isDbCodeBlock(recordResult.data, properties)) {
    return {
      uuid,
      storage: "db-code",
      rawText,
      rawLanguage: readDbCodeLanguage(recordResult.data, properties),
      code: rawText
    };
  }

  // Why: preserve internal line endings (such as `\r\n` inside SQL strings) while recognizing
  // all CommonMark line endings (`\r\n`, `\n`, and standalone `\r`) for fence boundaries.
  const fenced = parseFencedCode(splitLinesPreservingEndings(rawText));
  if (!fenced) {
    return undefined;
  }
  return {
    uuid,
    storage: "fenced",
    rawText,
    rawLanguage: fenced.rawLanguage,
    code: fenced.code
  };
}

function chooseFenceLength(rawText: string, body: string): number {
  const originalMatch = /^[ ]{0,3}(`{3,})/.exec(rawText);
  let length = originalMatch?.[1]?.length ?? 3;
  // Why: if the formatter emits backtick fences inside the body (for example converting `~~~` to
  // ```` ``` ```` in Markdown), the outer fence must be longer so it cannot close early.
  for (const line of body.split(/\r\n|\n|\r/)) {
    const innerMatch = /^[ ]{0,3}(`{3,})/.exec(line);
    if (innerMatch?.[1] && innerMatch[1].length >= length) {
      length = innerMatch[1].length + 1;
    }
  }
  return length;
}

export function serializeFormattedBlock(
  parsed: ParsedCodeBlock,
  formattedCode: string,
  resolvedLanguage: CanonicalLanguage
): string {
  if (parsed.storage === "db-code") {
    return formattedCode;
  }
  const fenceLang = parsed.rawLanguage?.trim() || resolvedLanguage;
  // Why: for YAML the closing fence supplies the document's final line break; keeping it in the
  // body would add a blank line that changes block scalar values.
  const body = resolvedLanguage === "yaml" ? formattedCode.replace(/\n$/, "") : formattedCode;
  const indent = /^[ ]{0,3}/.exec(parsed.rawText)?.[0] ?? "";
  const fence = "`".repeat(chooseFenceLength(parsed.rawText, body));
  const indentedBody = indent
    ? body
        .split("\n")
        .map((line) => (line === "" ? line : `${indent}${line}`))
        .join("\n")
    : body;
  return `${indent}${fence}${fenceLang}\n${indentedBody}\n${indent}${fence}`;
}

function visitUniqueBlocks(nodes: unknown[], onBlock: (uuid: string, node: unknown) => void): void {
  const visited = new Set<string>();
  function visit(list: unknown[]) {
    for (const node of list) {
      const blockResult = rawBlockSchema.safeParse(node);
      if (!blockResult.success) {
        continue;
      }
      const { uuid, children } = blockResult.data;
      if (visited.has(uuid)) {
        continue;
      }
      visited.add(uuid);
      onBlock(uuid, node);
      if (children) {
        visit(children);
      }
    }
  }
  visit(nodes);
}

export function collectCodeBlocksFromTree(nodes: unknown[]): ParsedCodeBlock[] {
  const results: ParsedCodeBlock[] = [];
  visitUniqueBlocks(nodes, (_uuid, node) => {
    const parsed = parseCodeBlock(node);
    if (parsed) {
      results.push(parsed);
    }
  });
  return results;
}

export function readStoredBlockState(rawBlock: unknown): StoredBlockState | undefined {
  const blockResult = rawBlockSchema.safeParse(rawBlock);
  if (!blockResult.success) {
    return undefined;
  }
  const rawText = blockResult.data.title ?? blockResult.data.content;
  if (rawText === undefined) {
    return undefined;
  }
  const parsed = parseCodeBlock(rawBlock);
  return {
    rawText,
    storage: parsed?.storage ?? "other",
    rawLanguage: parsed?.rawLanguage,
    pageRef: extractPageRef(blockResult.data.page)
  };
}

export function collectStoredStatesFromTree(nodes: unknown[]): Map<string, StoredBlockState> {
  const states = new Map<string, StoredBlockState>();
  visitUniqueBlocks(nodes, (uuid, node) => {
    const state = readStoredBlockState(node);
    if (state) {
      states.set(uuid, state);
    }
  });
  return states;
}
