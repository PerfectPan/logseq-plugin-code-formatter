import * as z from "zod/mini";

export type CanonicalLanguage =
  | "js"
  | "jsx"
  | "ts"
  | "tsx"
  | "json"
  | "jsonc"
  | "html"
  | "vue"
  | "svelte"
  | "astro"
  | "css"
  | "scss"
  | "sass"
  | "less"
  | "graphql"
  | "markdown"
  | "yaml"
  | "sql"
  | "toml"
  | "shell"
  | "python"
  | "go"
  | "clojure";

const LANGUAGE_ALIASES: Record<string, CanonicalLanguage> = {
  js: "js",
  javascript: "js",
  mjs: "js",
  cjs: "js",
  node: "js",
  jsx: "jsx",
  ts: "ts",
  typescript: "ts",
  mts: "ts",
  cts: "ts",
  tsx: "tsx",
  json: "json",
  json5: "json",
  jsonc: "jsonc",
  html: "html",
  htm: "html",
  vue: "vue",
  svelte: "svelte",
  astro: "astro",
  css: "css",
  scss: "scss",
  sass: "sass",
  less: "less",
  graphql: "graphql",
  gql: "graphql",
  markdown: "markdown",
  md: "markdown",
  yaml: "yaml",
  yml: "yaml",
  sql: "sql",
  postgres: "sql",
  postgresql: "sql",
  mysql: "sql",
  sqlite: "sql",
  toml: "toml",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  shell: "shell",
  console: "shell",
  terminal: "shell",
  py: "python",
  python: "python",
  python3: "python",
  go: "go",
  golang: "go",
  clj: "clojure",
  cljs: "clojure",
  cljc: "clojure",
  clojure: "clojure",
  clojurescript: "clojure",
  edn: "clojure",
  datalog: "clojure",
  query: "clojure"
};

export function normalizeLanguageTag(raw: string | undefined): CanonicalLanguage | "unsupported" | undefined {
  if (!raw) {
    return undefined;
  }
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) {
    return undefined;
  }
  return Object.hasOwn(LANGUAGE_ALIASES, cleaned) ? LANGUAGE_ALIASES[cleaned] : "unsupported";
}

function isParsableJson(value: string): boolean {
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

function escapeDoubleQuotedContent(content: string): string {
  let out = "";
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (ch === "\\") {
      const next = content[i + 1];
      if (next === "'") {
        out += "'";
        i += 1;
        continue;
      }
      if (next !== undefined) {
        out += `\\${next}`;
        i += 1;
        continue;
      }
    }
    if (ch === '"') {
      out += '\\"';
      continue;
    }
    out += ch;
  }
  return out;
}

function scanQuoted(source: string, start: number, quote: '"' | "'"): { end: number; closed: boolean } {
  let j = start + 1;
  while (j < source.length) {
    const cur = source[j];
    if (cur === "\\") {
      j += 2;
      continue;
    }
    if (cur === quote) {
      return { end: j, closed: true };
    }
    j += 1;
  }
  return { end: j, closed: false };
}

function skipWhitespace(source: string, start: number): number {
  let j = start;
  while (j < source.length && /\s/.test(source[j] ?? "")) {
    j += 1;
  }
  return j;
}

/**
 * Token-aware repair for common dirty JSON snippets copied from logs or AI output:
 * - single-quoted strings -> double-quoted strings
 * - unquoted identifier keys ({ foo: 1 }) -> quoted keys ({ "foo": 1 })
 * - trailing commas before } or ]
 */
function repairRelaxedJson(source: string): string | undefined {
  let out = "";
  let i = 0;

  while (i < source.length) {
    const ch = source[i] ?? "";

    if (ch === '"') {
      const { end, closed } = scanQuoted(source, i, '"');
      const next = closed ? end + 1 : end;
      out += source.slice(i, next);
      i = next;
      continue;
    }

    if (ch === "'") {
      const { end, closed } = scanQuoted(source, i, "'");
      if (!closed) {
        return undefined;
      }
      out += `"${escapeDoubleQuotedContent(source.slice(i + 1, end))}"`;
      i = end + 1;
      continue;
    }

    if (ch === ",") {
      const j = skipWhitespace(source, i + 1);
      const nextChar = source[j];
      if (nextChar === "}" || nextChar === "]") {
        i += 1;
        continue;
      }
      out += ch;
      i += 1;
      continue;
    }

    if (/[a-zA-Z_$]/.test(ch)) {
      let j = i + 1;
      while (j < source.length && /[a-zA-Z0-9_$-]/.test(source[j] ?? "")) {
        j += 1;
      }
      const word = source.slice(i, j);
      const k = skipWhitespace(source, j);
      const prevNonSpace = out.trimEnd().at(-1);
      out += source[k] === ":" && (prevNonSpace === "{" || prevNonSpace === ",") ? `"${word}"` : word;
      i = j;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function isLikelyObjectOrArrayJson(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return false;
  }
  if (isParsableJson(trimmed)) {
    return true;
  }
  const repaired = repairRelaxedJson(trimmed);
  return repaired !== undefined && isParsableJson(repaired);
}

const jsonContainerSchema = z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]);

function unwrapEscapedJsonContainer(trimmed: string): string | undefined {
  if (!trimmed.startsWith('"') || !trimmed.endsWith('"')) {
    return undefined;
  }
  try {
    const strParsed = z.string().safeParse(JSON.parse(trimmed));
    if (!strParsed.success) {
      return undefined;
    }
    const inner = strParsed.data.trim();
    if (!inner.startsWith("{") && !inner.startsWith("[")) {
      return undefined;
    }
    return jsonContainerSchema.safeParse(JSON.parse(inner)).success ? inner : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Conservative language detector invoked only when a code block has no explicit
 * language annotation. Returns undefined when signals are weak or ambiguous.
 */
export function inferLanguage(code: string): CanonicalLanguage | undefined {
  const trimmed = code.trim();
  if (!trimmed) {
    return undefined;
  }

  if (unwrapEscapedJsonContainer(trimmed) !== undefined) {
    return "json";
  }

  if (/^\[\s*:find\b[\s\S]*:where\b[\s\S]*\]$/.test(trimmed)) {
    return "clojure";
  }

  if (isLikelyObjectOrArrayJson(trimmed)) {
    return "json";
  }

  if (/^<!doctype html>/i.test(trimmed) || /^<([a-z][a-z0-9-]*)\b[^>]*>[\s\S]*<\/\1>$/i.test(trimmed)) {
    return "html";
  }

  if (
    /^(?:select\s+(?:\*|[a-zA-Z0-9_."`(),\s]+)\s+from\s+[a-zA-Z0-9_."`]+(?:\s+(?:where|join|left|right|inner|group\s+by|order\s+by|limit|having|union)\b|;|$)|create\s+(?:table|view|index)\b|insert\s+into\b|update\s+\S+\s+set\b|delete\s+from\b|with\s+\S+\s+as\s*\()/i.test(
      trimmed
    ) &&
    (/[*,=();]/.test(trimmed) || /\b(?:where|join|group\s+by|order\s+by|limit|values|set)\b/i.test(trimmed))
  ) {
    return "sql";
  }

  if (/^#!\/(?:usr\/)?bin\/(?:env\s+)?(?:ba|z)?sh\b/.test(trimmed)) {
    return "shell";
  }

  const nonEmptyLines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  if (nonEmptyLines.length >= 1 && nonEmptyLines.every((line) => /^\$\s+\S/.test(line))) {
    return "shell";
  }

  if (/^package\s+[a-z_][a-z0-9_]*\b/m.test(trimmed) && /\bfunc\s+\w+\s*\(/.test(trimmed)) {
    return "go";
  }

  if (
    /^(?:from\s+\S+\s+import\s+|def\s+[a-zA-Z_]\w*\s*\([^)]*\)\s*:|class\s+[a-zA-Z_]\w*(?:\([^)]*\))?\s*:)/m.test(
      trimmed
    )
  ) {
    return "python";
  }

  if (/^\[[a-zA-Z0-9_.-]+\]\s*\n[a-zA-Z0-9_.-]+\s*=/.test(trimmed)) {
    return "toml";
  }

  if (/^---\s*\n[a-zA-Z0-9_.-]+\s*:/.test(trimmed)) {
    return "yaml";
  }

  return undefined;
}

function stripShellPrompts(code: string): string {
  const lines = code.replace(/\r\n?/g, "\n").split("\n");
  const candidateLines: Array<{ index: number; isPrompt: boolean }> = [];
  let inContinuation = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = (lines[i] ?? "").trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    if (inContinuation) {
      inContinuation = trimmed.endsWith("\\");
      continue;
    }
    const isPrompt = /^\$\s+\S/.test(trimmed);
    candidateLines.push({ index: i, isPrompt });
    if (isPrompt && trimmed.endsWith("\\")) {
      inContinuation = true;
    }
  }

  if (candidateLines.length === 0 || !candidateLines.every((line) => line.isPrompt)) {
    return code;
  }

  inContinuation = false;
  return lines
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) {
        return line;
      }
      if (inContinuation) {
        inContinuation = trimmed.endsWith("\\");
        return line.replace(/^\s*>\s?/, "");
      }
      const stripped = line.replace(/^\s*\$\s+/, "");
      if (trimmed.endsWith("\\")) {
        inContinuation = true;
      }
      return stripped;
    })
    .join("\n");
}

function sanitizeJson(code: string): string {
  const trimmed = code.trim();
  if (!trimmed) {
    return code;
  }

  const unwrapped = unwrapEscapedJsonContainer(trimmed);
  if (unwrapped !== undefined) {
    return unwrapped;
  }

  if (isParsableJson(trimmed)) {
    return code;
  }

  const repaired = repairRelaxedJson(trimmed);
  if (repaired !== undefined && isParsableJson(repaired)) {
    return repaired;
  }
  return code;
}

export function preprocessDirtySnippet(code: string, language: CanonicalLanguage): string {
  if (language === "shell") {
    return stripShellPrompts(code);
  }
  if (language === "json") {
    return sanitizeJson(code);
  }
  return code;
}
