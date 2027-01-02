import type { TomlValue } from "smol-toml";
import { parseYaml, yamlLosesTrailingScalarNewline } from "./parse-yaml";
import { type CanonicalLanguage } from "./sanitize";

export { yamlLosesTrailingScalarNewline };

export type EngineLanguage = Exclude<CanonicalLanguage, "clojure">;

interface SyntaxIssue {
  message: string;
  line: number | undefined;
  column: number | undefined;
}

/** A parsed source: the data of each document, or the first syntax error. */
export interface ParsedSource {
  data: unknown[];
  error: SyntaxIssue | undefined;
  unverifiableReason: string | undefined;
}

// Why: `integersAsBigInt: true` keeps TOML integers (`bigint`) distinct from floats (`number`),
// and omitting `useLegacyDate` preserves `TomlDate` kind distinctions (local date vs offset datetime).
const TOML_PARSE_OPTIONS = { integersAsBigInt: true } as const;

// Why: a table has to become a map before its data is compared. Rebuilding a record would drop a
// key named `__proto__`, and TOML allows that key.
function tablesAsMaps(value: TomlValue): unknown {
  if (Array.isArray(value)) {
    return value.map(tablesAsMaps);
  }
  if (typeof value === "object" && !(value instanceof Date)) {
    return new Map(Object.entries(value).map(([key, inner]) => [key, tablesAsMaps(inner)]));
  }
  return value;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) {
    return false;
  }
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const maxDay = month === 2 ? (leap ? 29 : 28) : ([0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month] ?? 0);
  return day <= maxDay;
}

function skipTomlString(code: string, start: number): number {
  const quote = code[start];
  const isMultiline = code[start + 1] === quote && code[start + 2] === quote;
  const delim = isMultiline ? `${quote}${quote}${quote}` : `${quote}`;
  let i = start + delim.length;
  while (i < code.length) {
    if (quote === '"' && code[i] === "\\") {
      i += 2;
      continue;
    }
    if (code.startsWith(delim, i)) {
      let end = i + delim.length;
      // Why: TOML allows 1-2 extra quotes immediately before a multiline closing delimiter
      // (`"""hello""""` ends at the last 3 quotes, not the first 3).
      if (isMultiline) {
        let extra = 0;
        while (extra < 2 && code[end] === quote) {
          end += 1;
          extra += 1;
        }
      }
      return end;
    }
    i += 1;
  }
  return code.length;
}

// Why: normalize whitespace around unquoted dots (`a . b` -> `a.b`) so taplo formatting spaces
// around dotted keys or table headers never causes false mismatches in sub-millisecond tracking.
function normalizeTomlKeyPath(raw: string): string {
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"' || ch === "'") {
      i = skipTomlString(raw, i) - 1;
    } else if (ch === ".") {
      parts.push(raw.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(raw.slice(start).trim());
  return parts.filter(Boolean).join(".");
}

const TOML_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T t]\d{2}:\d{2}:\d{2}(\.\d+)?)?/;
const TOML_TIME_RE = /^\d{2}:\d{2}:\d{2}(\.\d+)/;

function isTomlKeyPosition(
  code: string,
  afterToken: number,
  hasTime: boolean,
  inValue: boolean,
  arrayDepth: number
): boolean {
  if (!hasTime && /[A-Za-z0-9_-]/.test(code[afterToken] ?? "")) {
    return true;
  }
  let j = afterToken;
  while (j < code.length && (code[j] === " " || code[j] === "\t")) {
    j += 1;
  }
  const next = code[j];
  return next === "=" || next === "." || (!inValue && arrayDepth === 0 && next === "]");
}

function recordSubMillis(byField: Map<string, string[]>, fieldKey: string, fraction: string | undefined): void {
  if (!fraction) {
    return;
  }
  const normalized = fraction.replace(/0+$/, "");
  if (normalized.length > 4) {
    const existing = byField.get(fieldKey) ?? [];
    existing.push(normalized);
    byField.set(fieldKey, existing);
  }
}

interface TomlScanState {
  section: string;
  key: string;
  inlineKeys: string[];
  inValue: boolean;
  arrayDepth: number;
  subMillisByField: Map<string, string[]>;
}

function currentFieldPath(state: TomlScanState): string {
  return [state.section, ...state.inlineKeys, state.key].filter(Boolean).join(".");
}

function checkTomlDateAt(
  code: string,
  index: number,
  state: TomlScanState
): { next: number; error: SyntaxIssue | undefined } | undefined {
  const slice = code.slice(index);
  const fieldKey = currentFieldPath(state);
  const dateMatch = TOML_DATE_RE.exec(slice);
  if (dateMatch?.[1] && dateMatch[2] && dateMatch[3]) {
    const end = index + dateMatch[0].length;
    const hasTime = dateMatch[0].length > 10;
    if (!isTomlKeyPosition(code, end, hasTime, state.inValue, state.arrayDepth)) {
      const [y, m, d] = [dateMatch[1], dateMatch[2], dateMatch[3]].map((s) => Number.parseInt(s, 10));
      if (!isValidCalendarDate(y ?? 0, m ?? 0, d ?? 0)) {
        const line = code.slice(0, index).split("\n").length;
        const column = index - code.lastIndexOf("\n", index - 1);
        return {
          next: end,
          error: { message: `invalid date ${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`, line, column }
        };
      }
      recordSubMillis(state.subMillisByField, fieldKey, dateMatch[4]);
    }
    return { next: end, error: undefined };
  }
  const timeMatch = TOML_TIME_RE.exec(slice);
  if (timeMatch?.[1]) {
    recordSubMillis(state.subMillisByField, fieldKey, timeMatch[1]);
    return { next: index + timeMatch[0].length, error: undefined };
  }
  return undefined;
}

function isDateTokenStart(code: string, index: number): boolean {
  const ch = code[index];
  return ch !== undefined && ch >= "0" && ch <= "9" && (index === 0 || !/[A-Za-z0-9_-]/.test(code[index - 1] ?? ""));
}

function readTomlKeyBeforeEquals(code: string, eqIndex: number): string {
  let start = eqIndex - 1;
  while (start >= 0 && code[start] !== "\n" && code[start] !== "{" && code[start] !== ",") {
    start -= 1;
  }
  return normalizeTomlKeyPath(code.slice(start + 1, eqIndex));
}

function readTomlSectionHeader(code: string, openIndex: number): { section: string; end: number } | undefined {
  const nl = code.indexOf("\n", openIndex);
  const line = code.slice(openIndex, nl < 0 ? code.length : nl);
  const match = /^\[{1,2}\s*([^\]#]+?)\s*\]{1,2}/.exec(line);
  if (!match?.[1]) {
    return undefined;
  }
  return { section: normalizeTomlKeyPath(match[1]), end: openIndex + match[0].length };
}

function updateTomlBracketState(code: string, index: number, state: TomlScanState): number | undefined {
  const ch = code[index];
  if (ch === "[") {
    if (!state.inValue && state.arrayDepth === 0 && state.inlineKeys.length === 0) {
      const header = readTomlSectionHeader(code, index);
      if (header) {
        state.section = header.section;
        return header.end;
      }
    }
    if (state.inValue || state.arrayDepth > 0) {
      state.arrayDepth += 1;
      return index + 1;
    }
  }
  if (ch === "]" && state.arrayDepth > 0) {
    state.arrayDepth -= 1;
    return index + 1;
  }
  return undefined;
}

function updateTomlDelimiterState(code: string, index: number, state: TomlScanState): number | undefined {
  const ch = code[index];
  if (ch === "\n") {
    state.inValue = state.arrayDepth > 0 || state.inlineKeys.length > 0 ? state.inValue : false;
    return index + 1;
  }
  if (ch === "=" && (state.arrayDepth === 0 || state.inlineKeys.length > 0)) {
    state.key = readTomlKeyBeforeEquals(code, index);
    state.inValue = true;
    return index + 1;
  }
  if (ch === "{") {
    state.inlineKeys.push(state.key);
    state.key = "";
    state.inValue = false;
    return index + 1;
  }
  if (ch === "}" && state.inlineKeys.length > 0) {
    state.key = state.inlineKeys.pop() ?? "";
    return index + 1;
  }
  if (ch === "," && state.inlineKeys.length > 0 && state.arrayDepth === 0) {
    state.inValue = false;
    return index + 1;
  }
  return updateTomlBracketState(code, index, state);
}

// Why: `smol-toml` inherits JS `Date` overflow and truncates sub-millisecond fractional seconds.
// Scanning unquoted date/time values catches invalid calendar dates and binds sub-millisecond
// precision to each normalized field path for before/after comparison.
function inspectTomlDates(code: string): { subMillisByField: Map<string, string[]>; error: SyntaxIssue | undefined } {
  const state: TomlScanState = {
    section: "",
    key: "",
    inlineKeys: [],
    inValue: false,
    arrayDepth: 0,
    subMillisByField: new Map()
  };

  for (let i = 0; i < code.length;) {
    const ch = code[i];
    if (ch === "#") {
      const nl = code.indexOf("\n", i);
      i = nl < 0 ? code.length : nl;
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = skipTomlString(code, i);
      continue;
    }
    const nextFromDelim = updateTomlDelimiterState(code, i, state);
    if (nextFromDelim !== undefined) {
      i = nextFromDelim;
      continue;
    }
    if (isDateTokenStart(code, i)) {
      const checked = checkTomlDateAt(code, i, state);
      if (checked) {
        if (checked.error) {
          return { subMillisByField: state.subMillisByField, error: checked.error };
        }
        i = checked.next;
        continue;
      }
    }
    i += 1;
  }
  return { subMillisByField: state.subMillisByField, error: undefined };
}

const okSource = (data: unknown[]): ParsedSource => ({ data, error: undefined, unverifiableReason: undefined });
const errSource = (message: string, line?: number, column?: number): ParsedSource => ({
  data: [],
  error: { message, line, column },
  unverifiableReason: undefined
});

async function parseToml(code: string): Promise<ParsedSource> {
  const { parse, TomlError } = await import("smol-toml");
  try {
    const parsed = parse(code, TOML_PARSE_OPTIONS);
    const dates = inspectTomlDates(code);
    return dates.error
      ? { data: [], error: dates.error, unverifiableReason: undefined }
      : okSource([tablesAsMaps(parsed), dates.subMillisByField]);
  } catch (err) {
    if (err instanceof TomlError) {
      const message = err.message.split("\n", 1)[0]?.replace(/^Invalid TOML document: /, "");
      return errSource(message ?? "invalid TOML", err.line, err.column);
    }
    throw err;
  }
}

function parseJsonSource(code: string): ParsedSource {
  try {
    JSON.parse(code);
    return okSource([]);
  } catch (err) {
    return errSource(err instanceof Error ? err.message : String(err));
  }
}

export function parseSource(language: EngineLanguage, code: string): Promise<ParsedSource | undefined> {
  if (language === "toml") {
    return parseToml(code);
  }
  return language === "yaml"
    ? parseYaml(code)
    : language === "json"
      ? Promise.resolve(parseJsonSource(code))
      : Promise.resolve(undefined);
}
