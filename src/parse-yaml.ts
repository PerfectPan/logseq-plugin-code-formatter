import * as z from "zod/mini";
import type { Document, ParsedNode } from "yaml";
import type { ParsedSource } from "./parse-source";

type YamlModule = typeof import("yaml");

const CORE_YAML_TAGS = new Set([
  "tag:yaml.org,2002:str",
  "tag:yaml.org,2002:int",
  "tag:yaml.org,2002:float",
  "tag:yaml.org,2002:bool",
  "tag:yaml.org,2002:null"
]);

function customTagOf(tag: string | undefined): string {
  return tag && !CORE_YAML_TAGS.has(tag) ? tag : "";
}

function keySignature(node: unknown, doc: Document.Parsed<ParsedNode>, yaml: YamlModule): string | undefined {
  const resolved = yaml.isAlias(node) ? node.resolve(doc) : node;
  if (!yaml.isScalar(resolved)) {
    return undefined;
  }
  const tag = customTagOf(resolved.tag);
  const val = resolved.value;
  if (val === null) {
    return `${tag}\0null`;
  }
  const scalar = z
    .union([z.number(), z.nan(), z.literal(Infinity), z.literal(-Infinity), z.bigint(), z.string(), z.boolean()])
    .safeParse(val);
  if (!scalar.success) {
    return undefined;
  }
  const v = scalar.data;
  if (typeof v === "number") {
    // Why: treat `0` and `-0` as the same mapping key (SameValueZero) so `0.0:` and `-0.0:`
    // cannot collide inside JS `Map` and silently hide edits to the earlier entry.
    return Number.isNaN(v) ? `${tag}\0nan` : `${tag}\0number:${v === 0 ? "0" : String(v)}`;
  }
  return `${tag}\0${typeof v}:${String(v)}`;
}

function findDuplicateYamlKey(node: unknown, doc: Document.Parsed<ParsedNode>, yaml: YamlModule): string | undefined {
  if (yaml.isMap(node)) {
    const seen = new Set<string>();
    for (const pair of node.items) {
      const sig = keySignature(pair.key, doc, yaml);
      if (sig !== undefined) {
        if (seen.has(sig)) {
          return "Map keys must be unique";
        }
        seen.add(sig);
      }
      const nested = findDuplicateYamlKey(pair.key, doc, yaml) ?? findDuplicateYamlKey(pair.value, doc, yaml);
      if (nested) {
        return nested;
      }
    }
  } else if (yaml.isSeq(node)) {
    for (const item of node.items) {
      const nested = findDuplicateYamlKey(item, doc, yaml);
      if (nested) {
        return nested;
      }
    }
  }
  return undefined;
}

function columnAt(code: string, offset: number): number {
  const nl = code.lastIndexOf("\n", offset - 1);
  return offset - nl - 1;
}

// Why: `yaml@2.9.1` drops whitespace-only content lines inside explicit-indentation block scalars
// (`x: |2\n   \ny: 1`, `x:\n  |2\n   \ny: 1`, `--- |2\n   \n`). Inspecting each parsed block
// scalar node's raw slice catches every form without false alarms on `- x: |2`.
function scalarHasUnverifiableSpaces(
  code: string,
  range: readonly [number, number, number] | null | undefined,
  parentIndent: number
): boolean {
  if (!range) {
    return false;
  }
  const raw = code.slice(range[0], range[2]);
  const lines = raw.split(/\r?\n/);
  const header = lines[0] ?? "";
  const match = /^[|>](?:[+-]?([1-9])|([1-9])[+-]?)(?:\s+#.*|\s*)$/.exec(header.trim());
  const digit = match?.[1] ?? match?.[2];
  if (!digit) {
    return false;
  }
  const minContentIndent = parentIndent + Number.parseInt(digit, 10);
  return lines.slice(1).some((line) => line.length > minContentIndent && /^ +$/.test(line));
}

function hasUnverifiableExplicitIndentScalar(
  code: string,
  node: unknown,
  yaml: YamlModule,
  parentIndent: number
): boolean {
  if (yaml.isScalar(node)) {
    const isBlock = node.type === "BLOCK_LITERAL" || node.type === "BLOCK_FOLDED";
    return isBlock && scalarHasUnverifiableSpaces(code, node.range, parentIndent);
  }
  if (yaml.isMap(node)) {
    for (const pair of node.items) {
      const keyRange = yaml.isNode(pair.key) ? pair.key.range : undefined;
      const entryIndent = keyRange ? columnAt(code, keyRange[0]) : parentIndent;
      if (
        hasUnverifiableExplicitIndentScalar(code, pair.key, yaml, entryIndent) ||
        hasUnverifiableExplicitIndentScalar(code, pair.value, yaml, entryIndent)
      ) {
        return true;
      }
    }
  } else if (yaml.isSeq(node)) {
    // Why: per YAML 1.2, explicit indentation on a direct block-sequence item (`- |2`) is
    // relative to the sequence indicator `-` (`node.range[0]`), not the scalar's own `|` column.
    const seqIndent = node.range ? columnAt(code, node.range[0]) : parentIndent;
    for (const item of node.items) {
      if (hasUnverifiableExplicitIndentScalar(code, item, yaml, seqIndent)) {
        return true;
      }
    }
  }
  return false;
}

function hasCustomTaggedMapKeys(node: unknown, doc: Document.Parsed<ParsedNode>, yaml: YamlModule): boolean {
  if (yaml.isMap(node)) {
    for (const pair of node.items) {
      const resolved = yaml.isAlias(pair.key) ? pair.key.resolve(doc) : pair.key;
      if (yaml.isNode(resolved) && customTagOf(resolved.tag) !== "") {
        return true;
      }
      if (hasCustomTaggedMapKeys(pair.key, doc, yaml) || hasCustomTaggedMapKeys(pair.value, doc, yaml)) {
        return true;
      }
    }
  } else if (yaml.isSeq(node)) {
    return node.items.some((item) => hasCustomTaggedMapKeys(item, doc, yaml));
  }
  return false;
}

// Why: `doc.toJS({ mapAsMap: true })` strips custom tags on mapping keys, so `!one abc` and
// `!two abc` would overwrite each other in the resulting JS `Map`. When a document has custom
// tagged keys, build the comparable tree directly from the AST with tags attached to keys.
function astToComparable(node: unknown, doc: Document.Parsed<ParsedNode>, yaml: YamlModule, depth = 0): unknown {
  if (depth > 64) {
    throw new RangeError("YAML nesting depth exceeded");
  }
  if (yaml.isAlias(node)) {
    const target = node.resolve(doc);
    if (!target) {
      throw new Error(`Unresolved alias *${node.source}`);
    }
    return astToComparable(target, doc, yaml, depth + 1);
  }
  if (yaml.isMap(node)) {
    const out = new Map<unknown, unknown>();
    for (const pair of node.items) {
      const resolvedKey = yaml.isAlias(pair.key) ? pair.key.resolve(doc) : pair.key;
      const rawKey = astToComparable(pair.key, doc, yaml, depth + 1);
      // Why: only attach custom tag prefixes to scalar keys; non-scalar keys (`!one {a: 1}`) must
      // stay non-scalar so `canonicalData` refuses them rather than stringifying to `[object Map]`.
      const tag = yaml.isScalar(resolvedKey) ? customTagOf(resolvedKey.tag) : "";
      const sig = tag ? keySignature(pair.key, doc, yaml) : undefined;
      const mapKey = sig !== undefined ? `\0tag:${sig}` : rawKey;
      out.set(mapKey, astToComparable(pair.value, doc, yaml, depth + 1));
    }
    return out;
  }
  if (yaml.isSeq(node)) {
    return node.items.map((item) => astToComparable(item, doc, yaml, depth + 1));
  }
  if (yaml.isScalar(node)) {
    return node.value;
  }
  return undefined;
}

// Why: yamlfmt rewrites some valid input without reporting it (trailing whitespace inside block
// scalars, blank lines after `|+`, a `|2` scalar inside an unindented sequence item) and formats
// invalid input such as `a: b: c` as if it were fine. Parsing is the only way to tell a rewrite
// from formatting.
export async function parseYaml(code: string): Promise<ParsedSource> {
  const yaml = await import("yaml");
  // Why: `uniqueKeys: false` allows distinct custom-tag keys (`!one abc` vs `!two abc`) per YAML
  // 1.2.2, while `findDuplicateYamlKey` catches same-tag duplicates including aliases and `.nan`.
  const documents = yaml.parseAllDocuments(code, { uniqueKeys: false, intAsBigInt: true });
  const failure = documents.flatMap((document) => document.errors)[0];
  const position = failure?.linePos?.[0];
  if (failure) {
    const message = failure.message.split("\n", 1)[0]?.replace(/ at line \d+, column \d+:?$/, "");
    return {
      data: [],
      error: { message: message ?? "invalid YAML", line: position?.line, column: position?.col },
      unverifiableReason: undefined
    };
  }
  for (const doc of documents) {
    const dup = findDuplicateYamlKey(doc.contents, doc, yaml);
    if (dup) {
      return { data: [], error: { message: dup, line: undefined, column: undefined }, unverifiableReason: undefined };
    }
    if (hasUnverifiableExplicitIndentScalar(code, doc.contents, yaml, 0)) {
      return {
        data: [],
        error: undefined,
        unverifiableReason: "explicit-indentation block scalars with whitespace-only lines cannot be safely verified"
      };
    }
  }
  try {
    const data = documents
      .filter((document) => document.contents !== null)
      .map((document) =>
        hasCustomTaggedMapKeys(document.contents, document, yaml)
          ? astToComparable(document.contents, document, yaml)
          : document.toJS({ mapAsMap: true })
      );
    return { data, error: undefined, unverifiableReason: undefined };
  } catch (err) {
    if (err instanceof RangeError) {
      return {
        data: [],
        error: undefined,
        unverifiableReason: "it holds values that cannot be compared before and after formatting"
      };
    }
    return {
      data: [],
      error: { message: err instanceof Error ? err.message : String(err), line: undefined, column: undefined },
      unverifiableReason: undefined
    };
  }
}

/**
 * Checks whether stripping trailing whitespace from `formatted` to produce `storable` truncates a
 * trailing line break belonging to a YAML block scalar (`|`, `>`, `|+`, `>+`) that was present in
 * `originalInput`.
 */
export async function yamlLosesTrailingScalarNewline(
  originalInput: string,
  formatted: string,
  storable: string
): Promise<boolean> {
  if (!originalInput.endsWith("\n") || storable.length >= formatted.length) {
    return false;
  }
  const { isMap, isScalar, isSeq, parseAllDocuments } = await import("yaml");
  const docs = parseAllDocuments(formatted, { uniqueKeys: false, intAsBigInt: true });
  const lastDoc = docs.at(-1);
  if (!lastDoc?.contents) {
    return false;
  }
  let node: unknown = lastDoc.contents;
  while (node) {
    if (isMap(node)) {
      const lastPair = node.items.at(-1);
      node = lastPair?.value ?? lastPair?.key;
    } else if (isSeq(node)) {
      node = node.items.at(-1);
    } else {
      break;
    }
  }
  if (!isScalar(node) || (node.type !== "BLOCK_LITERAL" && node.type !== "BLOCK_FOLDED")) {
    return false;
  }
  const valueResult = z.string().safeParse(node.value);
  return valueResult.success && valueResult.data.endsWith("\n") && (node.range?.[1] ?? 0) > storable.length;
}
