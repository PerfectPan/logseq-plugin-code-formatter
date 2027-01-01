import * as z from "zod/mini";
import type { CanonicalLanguage } from "./sanitize";

export interface ParsedCodeBlock {
  readonly uuid: string;
  readonly storage: "db-code" | "fenced";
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

const rawRecordSchema = z.record(z.string(), z.unknown());

const rawBlockSchema = z.object({
  uuid: z.string(),
  title: z.catch(z.optional(z.string()), undefined),
  content: z.catch(z.optional(z.string()), undefined),
  properties: z.optional(z.unknown()),
  children: z.catch(z.optional(z.array(z.unknown())), undefined)
});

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

  const normalized = rawText.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const firstLine = lines[0];
  const lastLine = lines.at(-1);
  if (lines.length >= 2 && firstLine !== undefined && lastLine !== undefined) {
    const match = firstLine.match(/^```([a-zA-Z0-9_+-]*)\s*$/);
    if (match?.[1] !== undefined && /^```\s*$/.test(lastLine)) {
      const lang = match[1].trim() || undefined;
      return {
        uuid,
        storage: "fenced",
        rawText,
        rawLanguage: lang,
        code: lines.slice(1, -1).join("\n")
      };
    }
  }

  return undefined;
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
  return `\`\`\`${fenceLang}\n${formattedCode}\n\`\`\``;
}

export function collectCodeBlocksFromTree(nodes: unknown[]): ParsedCodeBlock[] {
  const results: ParsedCodeBlock[] = [];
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

      const parsed = parseCodeBlock(node);
      if (parsed) {
        results.push(parsed);
      }

      if (children) {
        visit(children);
      }
    }
  }

  visit(nodes);
  return results;
}
