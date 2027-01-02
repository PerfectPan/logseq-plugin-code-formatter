import { describe, expect, it } from "vite-plus/test";
import { holdsSameData } from "./canonical-data";

/** Whether each value equals itself and no other, in any argument order. */
function allPairsDistinct(values: unknown[]): boolean {
  return values.every(
    (left, i) =>
      holdsSameData(left, left) &&
      values.every((right, j) => i === j || (!holdsSameData(left, right) && !holdsSameData(right, left)))
  );
}

describe("holdsSameData", () => {
  it("ignores spelling that is not data: key order and number spelling", () => {
    const left = new Map<string, unknown>([
      ["b", [1, 2]],
      ["a", "x"]
    ]);
    const right = new Map<string, unknown>([
      ["a", "x"],
      ["b", [1.0, 2.0]]
    ]);
    expect(holdsSameData(left, right)).toBe(true);
    const otherValue = new Map<string, unknown>([
      ["a", "y"],
      ["b", [1, 2]]
    ]);
    expect(holdsSameData([left], [otherValue])).toBe(false);
  });

  it("keeps every value kind apart, including an integer and a float of the same value", () => {
    const table = new Map<string, unknown>([["a", 1]]);
    expect(allPairsDistinct([1, 1n, "1", true, null, undefined, new Date(0), [1], table])).toBe(true);
  });

  it("tells non-finite numbers and signed zeroes apart", () => {
    expect(allPairsDistinct([Infinity, -Infinity, NaN, 0, -0])).toBe(true);
  });

  it("never treats a value of an unknown kind as equal", () => {
    const functionValue = new Map<string, unknown>([["a", () => 1]]);
    const collectionKey = new Map<unknown, unknown>([[["complex", "key"], 1]]);
    expect(holdsSameData(functionValue, functionValue)).toBe(false);
    expect(holdsSameData(collectionKey, collectionKey)).toBe(false);
    expect(holdsSameData({ a: 1 }, { a: 1 })).toBe(false);
  });

  it("reads the binary and set types of YAML as their own kinds", () => {
    expect(holdsSameData(Uint8Array.from([2, 1]), new Uint8Array([2, 1]))).toBe(true);
    expect(holdsSameData(new Set(["b", "a"]), new Set(["a", "b"]))).toBe(true);
    expect(allPairsDistinct([Uint8Array.from([1, 2]), [1, 2], new Set(["a"]), ["a"]])).toBe(true);
  });

  it("treats data that refers to itself as not comparable instead of failing", () => {
    const list: unknown[] = [];
    list.push(list);
    const table = new Map<string, unknown>();
    table.set("self", table);
    expect(holdsSameData(list, list)).toBe(false);
    expect(holdsSameData(table, table)).toBe(false);
  });

  it("keeps a key named like an Object.prototype member in the comparison", () => {
    const proto = new Map<string, unknown>([
      ["__proto__", 1],
      ["constructor", 2]
    ]);
    expect(
      holdsSameData(
        proto,
        new Map([
          ["constructor", 2],
          ["__proto__", 1]
        ])
      )
    ).toBe(true);
    expect(
      holdsSameData(
        proto,
        new Map([
          ["x", 1],
          ["constructor", 2]
        ])
      )
    ).toBe(false);
  });
});
