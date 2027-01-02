import { type BlockStorage } from "./block";
import type { EngineLanguage } from "./parse-source";
import { holdsSameData, isComparable } from "./canonical-data";
import { formatEdn } from "./edn";
import { EdnSyntaxError } from "./edn-lexer";
import { hasCarriageReturnInShellQuotes, hasCollapsedJsxTextSpaces } from "./infer-guards";
import {
  type CanonicalLanguage,
  inferLanguage,
  normalizeLanguageTag,
  preprocessDirtySnippet,
  shellDialectPath,
  sqlDialect
} from "./sanitize";
import {
  type SqlDialect,
  type SqlLexicalIssue,
  findSqlLexicalIssue,
  sqlOutputPreservesTokens
} from "./sql-syntax-check";
import { type ParsedSource, parseSource, yamlLosesTrailingScalarNewline } from "./parse-source";
import { loadWasmBytes } from "./wasm";

export type FormatError =
  | { kind: "missing_language" }
  | { kind: "unsupported_language"; language: string }
  | {
      kind: "syntax_error";
      language: CanonicalLanguage;
      message: string;
      line: number | undefined;
      column: number | undefined;
    }
  | { kind: "engine_load_failed"; language: CanonicalLanguage; message: string }
  | { kind: "unsupported_construct"; language: CanonicalLanguage; message: string }
  // Why: Logseq DB trims both ends of a code block when saving, so text with leading or trailing
  // whitespace cannot be stored as formatted.
  | { kind: "unsafe_write" };

export type FormatResult =
  | {
      ok: true;
      code: string;
      language: CanonicalLanguage;
      inferredLanguage: boolean;
    }
  | {
      ok: false;
      error: FormatError;
    };

type EngineKey = "web" | "python" | "markdown" | "sql" | "yaml" | "toml" | "shell" | "go";

interface EngineContext {
  language: EngineLanguage;
  storage: BlockStorage;
  shellPath: string | undefined;
  sqlDialect: SqlDialect;
}

type FormatterFn = (code: string, context: EngineContext) => string;

const WEB_FILENAMES: Partial<Record<CanonicalLanguage, string>> = {
  js: "index.js",
  jsx: "index.jsx",
  ts: "index.ts",
  tsx: "index.tsx",
  json: "data.json",
  jsonc: "data.jsonc",
  html: "index.html",
  vue: "App.vue",
  svelte: "App.svelte",
  astro: "Page.astro",
  css: "style.css",
  scss: "style.scss",
  sass: "style.sass",
  less: "style.less",
  graphql: "schema.graphql"
};

function engineKeyFor(language: EngineLanguage): EngineKey {
  if (WEB_FILENAMES[language]) {
    return "web";
  }
  return language === "python" ||
    language === "markdown" ||
    language === "sql" ||
    language === "yaml" ||
    language === "toml" ||
    language === "shell" ||
    language === "go"
    ? language
    : "web";
}

const engineCache = new Map<EngineKey, Promise<FormatterFn>>();

function extractErrorLocation(message: string): {
  line: number | undefined;
  column: number | undefined;
} {
  const match = message.match(/\bline\s+(\d+)(?:[,\s]+(?:col(?:umn)?\s+)?(\d+))?/i) ?? message.match(/(\d+):(\d+)/);
  if (!match?.[1]) {
    return { line: undefined, column: undefined };
  }
  return {
    line: Number.parseInt(match[1], 10),
    column: match[2] ? Number.parseInt(match[2], 10) : undefined
  };
}

function normalizeErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return String(err);
}

async function createEngine(engine: EngineKey): Promise<FormatterFn> {
  switch (engine) {
    case "web": {
      // Why: this engine's parser recovers from syntax errors and reports none (e.g. inserting
      // semicolons in JS/TS); JSON is pre-checked by `JSON.parse` in `parse-source.ts`.
      const [mod, wasmAsset] = await Promise.all([
        import("@wasm-fmt/web_fmt/web"),
        import("@wasm-fmt/web_fmt/wasm?url")
      ]);
      await mod.default(await loadWasmBytes(wasmAsset.default));
      return (code, { language }) => mod.format(code, WEB_FILENAMES[language] ?? "index.js");
    }
    case "python": {
      const [mod, wasmAsset] = await Promise.all([
        import("@wasm-fmt/ruff_fmt/web"),
        import("@wasm-fmt/ruff_fmt/wasm?url")
      ]);
      await mod.default(await loadWasmBytes(wasmAsset.default));
      return (code) => mod.format(code);
    }
    case "markdown": {
      const [mod, wasmAsset] = await Promise.all([
        import("@wasm-fmt/markdown/web"),
        import("@wasm-fmt/markdown/wasm?url")
      ]);
      await mod.default(await loadWasmBytes(wasmAsset.default));
      return (code) => mod.format(code);
    }
    case "sql": {
      const [mod, wasmAsset] = await Promise.all([
        import("@wasm-fmt/sql_fmt/web"),
        import("@wasm-fmt/sql_fmt/wasm?url")
      ]);
      await mod.default(await loadWasmBytes(wasmAsset.default));
      return (code, { sqlDialect: dialect }) => {
        const engineDialect = dialect === "sqlserver" || dialect === "postgresql" ? dialect : "generic";
        return mod.format(code, { dialect: engineDialect });
      };
    }
    case "yaml": {
      const [mod, wasmAsset] = await Promise.all([
        import("@wasm-fmt/yamlfmt/web"),
        import("@wasm-fmt/yamlfmt/wasm?url")
      ]);
      await mod.default(await loadWasmBytes(wasmAsset.default));
      return (code) => mod.format(code);
    }
    case "toml": {
      const [mod, wasmAsset] = await Promise.all([
        import("@wasm-fmt/taplo_fmt/web"),
        import("@wasm-fmt/taplo_fmt/wasm?url")
      ]);
      await mod.default(await loadWasmBytes(wasmAsset.default));
      return (code) => mod.format(code);
    }
    case "shell": {
      const [mod, wasmAsset] = await Promise.all([import("@wasm-fmt/shfmt/web"), import("@wasm-fmt/shfmt/wasm?url")]);
      await mod.default(await loadWasmBytes(wasmAsset.default));
      // Why: without a file hint shfmt parses as bash and rejects valid zsh syntax.
      return (code, { shellPath }) => mod.format(code, shellPath);
    }
    case "go": {
      const [mod, wasmAsset] = await Promise.all([import("@wasm-fmt/gofmt/web"), import("@wasm-fmt/gofmt/wasm?url")]);
      await mod.default(await loadWasmBytes(wasmAsset.default));
      return (code) => mod.format(code);
    }
  }
}

function getEngine(engine: EngineKey): Promise<FormatterFn> {
  const existing = engineCache.get(engine);
  if (existing) {
    return existing;
  }

  const pending = createEngine(engine).catch((err) => {
    engineCache.delete(engine);
    throw err;
  });
  engineCache.set(engine, pending);
  return pending;
}

function toSyntaxError(language: CanonicalLanguage, err: unknown): FormatError {
  if (err instanceof EdnSyntaxError) {
    return { kind: "syntax_error", language, message: err.message, line: err.line, column: err.column };
  }
  const message = normalizeErrorMessage(err);
  const { line, column } = extractErrorLocation(message);
  return { kind: "syntax_error", language, message, line, column };
}

const SQL_ISSUE_MESSAGES: Record<Exclude<SqlLexicalIssue["kind"], "dollar_quoted_string">, string> = {
  unterminated_string: "unterminated string literal",
  unterminated_identifier: "unterminated quoted identifier",
  unterminated_comment: "unterminated block comment",
  unbalanced_parentheses: "unbalanced parentheses"
};

function toSqlBlockedFormatting(
  language: CanonicalLanguage,
  code: string,
  dialect: SqlDialect
): FormatError | undefined {
  const issue = findSqlLexicalIssue(code, dialect);
  if (!issue) {
    return undefined;
  }
  if (issue.kind === "dollar_quoted_string") {
    return {
      kind: "unsupported_construct",
      language,
      message: `the formatter rewrites the contents of dollar-quoted strings ($$...$$) (line ${issue.line}, column ${issue.column})`
    };
  }
  return {
    kind: "syntax_error",
    language,
    message: SQL_ISSUE_MESSAGES[issue.kind],
    line: issue.line,
    column: issue.column
  };
}

// Why an output text is not written back: it does not parse, or it holds other data than the
// input. Returns the reason, or undefined when the text may be written.
async function findChangedOutput(
  language: EngineLanguage,
  source: ParsedSource,
  output: string
): Promise<string | undefined> {
  const outputSource = await parseSource(language, output);
  if (!outputSource || outputSource.error) {
    return `the formatter would produce ${language.toUpperCase()} that does not parse`;
  }
  return holdsSameData(source.data, outputSource.data)
    ? undefined
    : "the formatter would change the data in this document";
}

// Why: engines can turn valid input into different data without any error (taplo for multi-line
// inline tables, yamlfmt for the block scalar cases above), and sql_fmt returns "formatted" text
// for input it cannot preserve. TOML and YAML output is therefore parsed back and compared with
// its input; SQL input is scanned for the shapes the engine rewrites.
async function findAlteredOutput(
  context: EngineContext,
  input: string,
  source: ParsedSource,
  formatted: string,
  storable: string
): Promise<FormatError | undefined> {
  const { language } = context;
  if (!isComparable(source.data)) {
    return {
      kind: "unsupported_construct",
      language,
      message: "it holds values that cannot be compared before and after formatting"
    };
  }
  const changed = await findChangedOutput(language, source, formatted);
  if (changed) {
    return { kind: "unsupported_construct", language, message: changed };
  }
  if (language !== "yaml" || storable === formatted) {
    return undefined;
  }
  if (await yamlLosesTrailingScalarNewline(input, formatted, storable)) {
    return { kind: "unsafe_write" };
  }
  return (await findChangedOutput(language, source, storable)) ? { kind: "unsafe_write" } : undefined;
}

function toStorableCode(context: EngineContext, formatted: string): string {
  // Why: YAML trailing line breaks can belong to a block scalar value and must reach the fenced
  // serializer intact; shell trailing escaped spaces (`echo hello\ `) are semantically significant,
  // so only trailing line breaks are stripped there (DB `:code` blocks ending in whitespace are
  // then refused as `unsafe_write` because Logseq trims both ends on save).
  if (context.language === "yaml" && context.storage === "fenced") {
    return formatted;
  }
  if (context.language === "shell") {
    return formatted.replace(/\n+$/, "");
  }
  return formatted.replace(/\s+$/, "");
}

// Why: a closing fence ends the last code line, so the YAML in a fenced block ends with a line
// break even though the block text does not.
function toSourceText(context: EngineContext, input: string): string {
  const needsFinalLineBreak = context.language === "yaml" && context.storage === "fenced";
  return needsFinalLineBreak && input !== "" && !input.endsWith("\n") ? `${input}\n` : input;
}

type EngineOutcome = { code: string } | { error: FormatError };

async function verifyFormattedOutput(
  context: EngineContext,
  input: string,
  source: ParsedSource | undefined,
  formatted: string,
  storable: string
): Promise<FormatError | undefined> {
  const { language } = context;
  if (language === "sql" && !sqlOutputPreservesTokens(input, storable, context.sqlDialect)) {
    return {
      kind: "unsupported_construct",
      language: "sql",
      message: "the formatter would alter SQL tokens or string literals"
    };
  }
  if ((language === "jsx" || language === "tsx") && hasCollapsedJsxTextSpaces(input, storable)) {
    return { kind: "unsupported_construct", language, message: "the formatter would collapse whitespace in JSX text" };
  }
  if (source && (language === "toml" || language === "yaml")) {
    return findAlteredOutput(context, input, source, formatted, storable);
  }
  return undefined;
}

function checkPreFormatBlockers(
  context: EngineContext,
  input: string,
  source: ParsedSource | undefined
): FormatError | undefined {
  const { language } = context;
  if (source?.error) {
    return {
      kind: "syntax_error",
      language,
      message: source.error.message,
      line: source.error.line,
      column: source.error.column
    };
  }
  if (source?.unverifiableReason) {
    return { kind: "unsupported_construct", language, message: source.unverifiableReason };
  }
  if (language === "shell" && hasCarriageReturnInShellQuotes(input)) {
    return {
      kind: "unsupported_construct",
      language: "shell",
      message: "the formatter would alter carriage returns inside shell strings"
    };
  }
  return language === "sql" ? toSqlBlockedFormatting(language, input, context.sqlDialect) : undefined;
}

// Why: the guards load code too (the TOML and YAML parsers), so a failure while they or the
// engine load is reported as an engine load failure.
async function runEngine(context: EngineContext, input: string): Promise<EngineOutcome> {
  const { language } = context;
  let formatter: FormatterFn;
  let source: ParsedSource | undefined;
  try {
    source = await parseSource(language, toSourceText(context, input));
    const blocked = checkPreFormatBlockers(context, input, source);
    if (blocked) {
      return { error: blocked };
    }
    formatter = await getEngine(engineKeyFor(language));
  } catch (err) {
    return { error: { kind: "engine_load_failed", language, message: normalizeErrorMessage(err) } };
  }

  try {
    const rawFormatted = formatter(input, context);
    // Why: SQL string literals can contain significant `\r\n` sequences; normalizing line endings
    // globally would silently alter those strings.
    const formatted = language === "sql" ? rawFormatted : rawFormatted.replace(/\r\n?/g, "\n");
    const storable = toStorableCode(context, formatted);
    const altered = await verifyFormattedOutput(context, input, source, formatted, storable);
    return altered ? { error: altered } : { code: storable };
  } catch (err) {
    return { error: toSyntaxError(language, err) };
  }
}

export async function formatCode(
  rawCode: string,
  rawLanguage: string | undefined,
  storage: BlockStorage = "fenced"
): Promise<FormatResult> {
  const normalizedTag = normalizeLanguageTag(rawLanguage);
  if (normalizedTag === "unsupported") {
    return {
      ok: false,
      error: {
        kind: "unsupported_language",
        language: rawLanguage?.trim() ?? ""
      }
    };
  }

  let language: CanonicalLanguage;
  let inferredLanguage = false;
  if (normalizedTag !== undefined) {
    language = normalizedTag;
  } else {
    const inferred = inferLanguage(rawCode);
    if (!inferred) {
      return { ok: false, error: { kind: "missing_language" } };
    }
    language = inferred;
    inferredLanguage = true;
  }

  const sanitizedInput = preprocessDirtySnippet(rawCode, language, inferredLanguage);

  if (language === "clojure") {
    try {
      return {
        ok: true,
        // Why: keep trailing spaces so character literals like `\ ` survive formatting; DB `:code`
        // blocks ending in whitespace are still refused by `register.ts` (`unsafe_write`).
        code: formatEdn(sanitizedInput).replace(/\n+$/, ""),
        language,
        inferredLanguage
      };
    } catch (err) {
      return { ok: false, error: toSyntaxError(language, err) };
    }
  }

  const context: EngineContext = {
    language,
    storage,
    shellPath: shellDialectPath(rawLanguage),
    sqlDialect: sqlDialect(rawLanguage)
  };
  const outcome = await runEngine(context, sanitizedInput);
  return "error" in outcome
    ? { ok: false, error: outcome.error }
    : { ok: true, code: outcome.code, language, inferredLanguage };
}
