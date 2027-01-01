import { formatEdn } from "./edn";
import { EdnSyntaxError } from "./edn-lexer";
import { type CanonicalLanguage, inferLanguage, normalizeLanguageTag, preprocessDirtySnippet } from "./sanitize";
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
  | { kind: "engine_load_failed"; language: CanonicalLanguage; message: string };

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

type FormatterFn = (code: string, language: CanonicalLanguage) => string;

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

const LANGUAGE_TO_ENGINE: Record<Exclude<CanonicalLanguage, "clojure">, EngineKey> = {
  js: "web",
  jsx: "web",
  ts: "web",
  tsx: "web",
  json: "web",
  jsonc: "web",
  html: "web",
  vue: "web",
  svelte: "web",
  astro: "web",
  css: "web",
  scss: "web",
  sass: "web",
  less: "web",
  graphql: "web",
  python: "python",
  markdown: "markdown",
  sql: "sql",
  yaml: "yaml",
  toml: "toml",
  shell: "shell",
  go: "go"
};

const engineCache = new Map<EngineKey, Promise<FormatterFn>>();

async function createEngine(engine: EngineKey): Promise<FormatterFn> {
  switch (engine) {
    case "web": {
      const [mod, wasmAsset] = await Promise.all([
        import("@wasm-fmt/web_fmt/web"),
        import("@wasm-fmt/web_fmt/wasm?url")
      ]);
      await mod.default(await loadWasmBytes(wasmAsset.default));
      return (code, language) => mod.format(code, WEB_FILENAMES[language] ?? "index.js");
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
      return (code) => mod.format(code);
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
      return (code) => mod.format(code);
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

export async function formatCode(rawCode: string, rawLanguage: string | undefined): Promise<FormatResult> {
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

  const sanitizedInput = preprocessDirtySnippet(rawCode, language);

  if (language === "clojure") {
    try {
      const formatted = formatEdn(sanitizedInput).replace(/\r\n?/g, "\n").replace(/\s+$/, "");
      return { ok: true, code: formatted, language, inferredLanguage };
    } catch (err) {
      if (err instanceof EdnSyntaxError) {
        return {
          ok: false,
          error: {
            kind: "syntax_error",
            language,
            message: err.message,
            line: err.line,
            column: err.column
          }
        };
      }
      const message = normalizeErrorMessage(err);
      return {
        ok: false,
        error: { kind: "syntax_error", language, message, line: undefined, column: undefined }
      };
    }
  }

  const engineKey = LANGUAGE_TO_ENGINE[language];
  let formatter: FormatterFn;
  try {
    formatter = await getEngine(engineKey);
  } catch (err) {
    return {
      ok: false,
      error: {
        kind: "engine_load_failed",
        language,
        message: normalizeErrorMessage(err)
      }
    };
  }

  try {
    const formatted = formatter(sanitizedInput, language).replace(/\r\n?/g, "\n").replace(/\s+$/, "");
    return { ok: true, code: formatted, language, inferredLanguage };
  } catch (err) {
    const message = normalizeErrorMessage(err);
    const { line, column } = extractErrorLocation(message);
    return {
      ok: false,
      error: {
        kind: "syntax_error",
        language,
        message,
        line,
        column
      }
    };
  }
}
