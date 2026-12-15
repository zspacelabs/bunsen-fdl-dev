// ValueNode equality and its uses: CheckRef equality in meet and join, and the
// NaN-limit refusal.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Column,
  columnJoin,
  columnMeet,
  type ReadError,
  readSig,
  readValue,
  type Sig,
  sigFits,
  type ValueNode,
  valueNodeEquals,
  valueNodeKey,
} from "@fdl/model";
import { parseYaml, YamlError } from "@fdl/yaml";
import { describe, expect, test } from "vitest";
import { col, contract, SNIPPETS } from "./support.js";

const { POSITIVE_INFINITY: INF, NEGATIVE_INFINITY: NINF } = Number;

/** Equality, and the key agreeing with it, both ways round. */
function same(a: ValueNode, b: ValueNode): boolean {
  const eq = valueNodeEquals(a, b);
  expect(valueNodeEquals(b, a)).toBe(eq);
  expect(valueNodeKey(a) === valueNodeKey(b)).toBe(eq);
  return eq;
}

describe("ValueNode equality", () => {
  test("NaN equals NaN: there is one NaN", () => {
    expect(same(Number.NaN, Number.NaN)).toBe(true);
    expect(same({ fill: Number.NaN }, { fill: Number.NaN })).toBe(true);
    expect(same(Number.NaN, 0)).toBe(false);
  });

  test("zero equals negative zero", () => {
    expect(same(0, -0)).toBe(true);
    expect(same([0], [-0])).toBe(true);
  });

  test("map order plays no part", () => {
    expect(same({ lo: 0, hi: 1 }, { hi: 1, lo: 0 })).toBe(true);
    expect(same({ a: { x: 1, y: 2 } }, { a: { y: 2, x: 1 } })).toBe(true);
    expect(same({ lo: 0 }, { lo: 0, hi: 1 })).toBe(false);
    expect(same({ lo: 0, hi: 1 }, { lo: 0, high: 1 })).toBe(false);
  });

  test("list order does", () => {
    expect(same([0, 1], [1, 0])).toBe(false);
    expect(same([0, 1], [0, 1, 2])).toBe(false);
  });

  test("an infinity is not null, nor the other infinity", () => {
    expect(same(INF, null)).toBe(false);
    expect(same(INF, NINF)).toBe(false);
    expect(same(INF, INF)).toBe(true);
  });

  test("a number is not its text, and cases never meet", () => {
    expect(same(INF, ".inf")).toBe(false);
    expect(same(Number.NaN, ".nan")).toBe(false);
    expect(same(1, "1")).toBe(false);
    expect(same(true, 1)).toBe(false);
    expect(same([], {})).toBe(false);
    expect(same(null, {})).toBe(false);
    expect(same("[]", [])).toBe(false);
  });
});

describe("checks in meet and join compare configs by ValueNode equality", () => {
  const column = (config: string) =>
    col(contract(`{columns: {x: {type: {sig: f64, checks: [{check: in_range, config: ${config}}]}}}}`), "x");
  const checks = (c: Column | null) => (c?.type.kind === "leaf" ? c.type.checks.map((k) => k.config) : null);

  test("meet keeps checks that differ only in an infinity (the old JSON key dropped one)", () => {
    expect(checks(columnMeet(column("{hi: .inf}"), column("{hi: -.inf}")))).toEqual([{ hi: INF }, { hi: NINF }]);
    expect(checks(columnMeet(column("{hi: .inf}"), column("{hi: null}")))).toEqual([{ hi: INF }, { hi: null }]);
  });

  test("meet merges checks whose configs differ only in key order", () => {
    expect(checks(columnMeet(column("{lo: 0, hi: 1}"), column("{hi: 1, lo: 0}")))).toEqual([{ lo: 0, hi: 1 }]);
  });

  test("meet is idempotent with a NaN config", () => {
    const a = column("{lo: .nan}");
    expect(checks(columnMeet(a, a))).toHaveLength(1);
    expect(checks(columnMeet(a, column("{lo: .NaN}")))).toHaveLength(1);
  });

  test("join keeps only equal checks", () => {
    expect(checks(columnJoin(column("{hi: .inf}"), column("{hi: -.inf}")))).toEqual([]);
    expect(checks(columnJoin(column("{hi: .inf}"), column("{hi: null}")))).toEqual([]);
    expect(checks(columnJoin(column("{lo: 0, hi: 1}"), column("{hi: 1, lo: -0}")))).toEqual([{ lo: 0, hi: 1 }]);
    expect(checks(columnJoin(column("{lo: .nan}"), column("{lo: .nan}")))).toHaveLength(1);
  });
});

/** Every value under a `sig` key, and every value of a `sigs` map, in a parsed document. */
function sigsIn(x: unknown, out: unknown[] = []): unknown[] {
  if (Array.isArray(x)) for (const e of x) sigsIn(e, out);
  else if (x !== null && typeof x === "object") {
    for (const [k, v] of Object.entries(x)) {
      if (k === "sig") out.push(v);
      if (k === "sigs" && v !== null && typeof v === "object") out.push(...Object.values(v));
      sigsIn(v, out);
    }
  }
  return out;
}

const yamlFiles = (dir: string) =>
  readdirSync(join(SNIPPETS, dir))
    .filter((f) => f.endsWith(".yaml"))
    .sort()
    .map((f) => [`${dir}/${f}`, parseYaml(readFileSync(join(SNIPPETS, dir, f), "utf8"))] as const);

const DOCUMENTS = [...yamlFiles("examples"), ...yamlFiles("flows")];

describe("i64 and u64 limits and values lie within ±(2⁵³ − 1), for now", () => {
  const sig = (text: string) => {
    const errs: ReadError[] = [];
    return [readSig(parseYaml(text), "", errs) !== null, errs.map((e) => e.path)] as const;
  };
  const value = (text: string) => {
    const errs: ReadError[] = [];
    return [readValue(parseYaml(text), "", errs) !== null, errs.map((e) => e.path)] as const;
  };

  test("an integer literal past the range is refused by the YAML reader, at its path, never rounded", () => {
    expect(sig("{u64: {max: 9007199254740991}}")).toEqual([true, []]);
    expect(sig("{i64: {min: -9007199254740991, max: 9007199254740991}}")).toEqual([true, []]);
    expect(() => parseYaml("{u64: {max: 9007199254740993}}")).toThrow(YamlError);
    expect(() => parseYaml("{u64: 9007199254740993}")).toThrow(YamlError);
  });

  // Data that reaches the reader by another way than an integer literal: a
  // float literal, which the YAML reader keeps, or data built in code.
  test("a limit outside the range is refused, never rounded", () => {
    // 2⁵³ itself, and 2⁵³ + 1, which a double rounds to 2⁵³.
    expect(sig("{u64: {max: !!float 9007199254740992}}")).toEqual([false, ["u64.max"]]);
    expect(sig("{u64: {max: 9007199254740993.0}}")).toEqual([false, ["u64.max"]]);
    expect(sig("{i64: {min: -9007199254740993.0}}")).toEqual([false, ["i64.min"]]);
    // An integral float within the range is an integer limit.
    expect(sig("{u64: {max: !!float 3}}")).toEqual([true, []]);
  });

  test("a value written in a document is refused the same way", () => {
    expect(value("{u64: 9007199254740991}")).toEqual([true, []]);
    expect(value("{u64: 9007199254740993.0}")).toEqual([false, ["u64"]]);
    expect(value("{i64: -9007199254740993.0}")).toEqual([false, ["i64"]]);
    // f64 values are doubles: no such limit.
    expect(value("{f64: 9007199254740993.0}")).toEqual([true, []]);
  });
});

describe("f64 limits", () => {
  const sig = (text: string): [Sig | null, string[]] => {
    const errs: ReadError[] = [];
    const s = readSig(parseYaml(text), "", errs);
    return [s, errs.map((e) => e.path)];
  };

  test("a NaN limit is refused by doc_to_ir; the infinities are legal limits", () => {
    expect(sig("{f64: {min: .nan}}")).toEqual([null, ["f64.min"]]);
    expect(sig("{f64: {min: 0, max: .NaN}}")).toEqual([null, ["f64.max"]]);
    // The schema can't tell a quoted '.inf' from the number (json_view); doc_to_ir can.
    expect(sig("{f64: {max: '.inf'}}")).toEqual([null, ["f64.max"]]);
    const [s, errs] = sig("{f64: {min: -.inf, max: .inf}}");
    expect(errs).toEqual([]);
    expect(s && sigFits(s, s)).toBe(true);
  });

  test("fit is reflexive for every sig in the examples and flows", () => {
    let n = 0;
    for (const [file, doc] of DOCUMENTS) {
      for (const x of sigsIn(doc)) {
        const errs: ReadError[] = [];
        const s = readSig(x, "", errs);
        if (!s) continue; // a reference to a definition, read elsewhere
        expect(sigFits(s, s), `${file}: ${JSON.stringify(x)}`).toBe(true);
        n++;
      }
    }
    expect(n).toBeGreaterThan(50);
  });
});
