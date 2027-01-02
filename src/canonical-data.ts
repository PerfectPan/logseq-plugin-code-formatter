import * as z from "zod/mini";

type ParsedKey = null | boolean | number | bigint | string;

/**
 * What the TOML and YAML parsers return for a document once tables and mappings are maps: plain
 * data, `Date` for TOML dates, `Uint8Array` for `!!binary`, and `Set` for `!!set`.
 */
type ParsedData =
  | ParsedKey
  | undefined
  | Date
  | Uint8Array
  | ParsedData[]
  | Map<ParsedKey, ParsedData>
  | Set<ParsedData>;

// Why: `z.number()` rejects infinities, which YAML (`.inf`) and TOML (`inf`) both produce.
const NUMERIC_SCHEMA = z.union([z.number(), z.nan(), z.literal(Infinity), z.literal(-Infinity)]);

const KEY_SCHEMA: z.ZodMiniType<ParsedKey> = z.union([z.null(), z.boolean(), NUMERIC_SCHEMA, z.bigint(), z.string()]);

const PARSED_DATA_SCHEMA: z.ZodMiniType<ParsedData> = z.lazy(() =>
  z.union([
    KEY_SCHEMA,
    z.undefined(),
    z.date(),
    z.instanceof(Uint8Array),
    z.array(PARSED_DATA_SCHEMA),
    z.map(KEY_SCHEMA, PARSED_DATA_SCHEMA),
    z.set(PARSED_DATA_SCHEMA)
  ])
);

function render(data: ParsedData): string {
  if (data === null || data === undefined || typeof data === "boolean") {
    return String(data);
  }
  if (typeof data === "string") {
    return JSON.stringify(data);
  }
  if (typeof data === "bigint") {
    return `bigint ${data}`;
  }
  if (typeof data === "number") {
    return Object.is(data, -0) ? "number -0" : `number ${String(data)}`;
  }
  if (data instanceof Date) {
    return `date ${data.toISOString()}`;
  }
  if (data instanceof Uint8Array) {
    return `bytes ${Array.from(data).join(",")}`;
  }
  if (Array.isArray(data)) {
    return `[${data.map(render).join(",")}]`;
  }
  if (data instanceof Set) {
    return `set {${[...data].map(render).sort().join(",")}}`;
  }
  const entries = [...data.entries()].map(([key, value]) => `${render(key)}=>${render(value)}`).sort();
  return `{${entries.join(",")}}`;
}

// One text for every set of parsed documents that hold the same data: key order is ignored,
// while each value kind keeps its own tag so `1`, `1n`, `"1"`, `true`, `0`, and `-0` never
// compare equal. Undefined when a value is of a kind this function does not know, or when an
// alias makes the data refer to itself.
function canonicalData(value: unknown): string | undefined {
  try {
    const parsed = z.safeParse(PARSED_DATA_SCHEMA, value);
    return parsed.success ? render(parsed.data) : undefined;
  } catch (err) {
    // Why: a YAML alias can point at the container it sits in. The data then refers to itself,
    // and the recursive schema overflows the stack instead of returning.
    if (err instanceof RangeError) {
      return undefined;
    }
    throw err;
  }
}

/** Whether the plugin can compare this data. Data it cannot read is refused rather than guessed about. */
export function isComparable(value: unknown): boolean {
  return canonicalData(value) !== undefined;
}

/**
 * Whether two parsed documents hold the same data. A value of an unknown kind never counts as
 * equal, so callers refuse instead of writing back something they could not compare.
 *
 * Why: formatter output is only written back when it parses to the same data as the input, and
 * some engines change data without reporting an error.
 */
export function holdsSameData(left: unknown, right: unknown): boolean {
  const canonical = canonicalData(left);
  return canonical !== undefined && canonical === canonicalData(right);
}
