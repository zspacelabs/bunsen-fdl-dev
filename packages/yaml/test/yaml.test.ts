// YAML 1.2's core schema, as the Rust crates read fdl documents.
import { MAX_DOCUMENT_INTEGER, parseYaml, stringifyYaml, YAML_PROBLEM_CODES, YamlError } from "@fdl/yaml";
import { describe, expect, test } from "vitest";

/** The paths `parseYaml` refuses `text` at; empty if it reads. */
function refusedAt(text: string): string[] {
  try {
    parseYaml(text);
    return [];
  } catch (e) {
    expect(e).toBeInstanceOf(YamlError);
    return (e as YamlError).problems.map((p) => p.path);
  }
}

test("only true and false are booleans; y, yes and on are strings", () => {
  expect(parseYaml("[true, false, y, yes, on, no]")).toEqual([true, false, "y", "yes", "on", "no"]);
});

test("non-finite floats are numbers", () => {
  const x = parseYaml("{a: .inf, b: -.inf, c: .nan, d: -.Inf, e: .NaN}") as Record<string, number>;
  expect(x.a).toBe(Number.POSITIVE_INFINITY);
  expect(x.b).toBe(Number.NEGATIVE_INFINITY);
  expect(Number.isNaN(x.c)).toBe(true);
  expect(x.d).toBe(Number.NEGATIVE_INFINITY);
  expect(Number.isNaN(x.e)).toBe(true);
});

test("a key written twice, or bad syntax, is a YamlError", () => {
  expect(() => parseYaml("a: 1\na: 2\n")).toThrow(YamlError);
  expect(() => parseYaml("a: [1, 2\n")).toThrow(YamlError);
  expect(() => parseYaml("--- 1\n--- 2\n")).toThrow(YamlError);
  // Keys are text as written: a quoted and a plain `1` are one key.
  expect(refusedAt("{1: a, '1': b}")).toEqual(["1"]);
});

test("writing keeps non-finite numbers, and reads back the same", () => {
  const x = { lo: Number.NEGATIVE_INFINITY, hi: Number.POSITIVE_INFINITY, name: "y", list: [1, 2.5] };
  const text = stringifyYaml(x);
  expect(text).toContain("-.inf");
  expect(parseYaml(text)).toEqual(x);
});

test("writing a float beyond ±(2⁵³ − 1) with no fraction uses exponent form, and reads back the same", () => {
  const x = { a: 2 ** 64, b: [-(2 ** 53) - 2, 1e300], c: MAX_DOCUMENT_INTEGER, d: 1.5 };
  const text = stringifyYaml(x);
  expect(text).toContain("a: 1.8446744073709552e+19");
  expect(text).toContain("c: 9007199254740991");
  expect(parseYaml(text)).toEqual(x);
});

describe("dates are text", () => {
  test("a date-like scalar is text, in a config as anywhere", () => {
    expect(parseYaml("{at: 2026-12-07, ts: 2026-12-07T10:00:00Z, n: null, t: ~}")).toEqual({
      at: "2026-12-07",
      ts: "2026-12-07T10:00:00Z",
      n: null,
      t: null,
    });
  });

  test("only an explicit !!timestamp is refused, at its path", () => {
    expect(refusedAt("config: {when: !!timestamp 2026-12-07}")).toEqual(["config.when"]);
  });
});

describe("integers: the core schema's spellings, within ±(2⁵³ − 1)", () => {
  test("017 is decimal 17; 0o17 is octal and 0x1f hex", () => {
    expect(parseYaml("[017, 0o17, 0x1f, +12, -0]")).toEqual([17, 15, 31, 12, 0]);
    expect(Object.is(parseYaml("-0"), 0)).toBe(true);
  });

  test("1_000 is text, and so are spellings the core schema has no integer for", () => {
    expect(parseYaml("[1_000, 0X1F, -0x1f, 0o8, 0b101]")).toEqual(["1_000", "0X1F", "-0x1f", "0o8", "0b101"]);
  });

  test("2⁵³ − 1 is held exactly; 2⁵³ + 1 is refused at its path, never rounded", () => {
    expect(parseYaml("[9007199254740991, -9007199254740991]")).toEqual([MAX_DOCUMENT_INTEGER, -MAX_DOCUMENT_INTEGER]);
    expect(refusedAt("n: 9007199254740993")).toEqual(["n"]);
    expect(refusedAt("n: -9007199254740993")).toEqual(["n"]);
    // 2⁵³ and 2⁶⁴ are doubles exactly, but still integer literals past the bound.
    expect(refusedAt("n: 9007199254740992")).toEqual(["n"]);
    expect(refusedAt("n: 18446744073709551616")).toEqual(["n"]);
    expect(refusedAt("n: 0x20000000000001")).toEqual(["n"]);
  });

  test("anywhere in a document: free-form data, lists and keys' values, every one reported", () => {
    expect(
      refusedAt("stages: [{op: {process: p, config: {n: 9007199254740993, xs: [1, 18446744073709551617]}}}]"),
    ).toEqual(["stages[0].op.config.n", "stages[0].op.config.xs[1]"]);
  });

  test("a float literal is never refused for its size", () => {
    expect(parseYaml("[9007199254740993.0, 1e300, 1e400]")).toEqual([2 ** 53, 1e300, Number.POSITIVE_INFINITY]);
  });
});

describe("tags: the seven core tags are honored, any other is refused at its path", () => {
  test("!!float 1 is the float 1; !!str 1 the text '1'", () => {
    expect(parseYaml("{f: !!float 1, s: !!str 1, i: !!int '3', h: !!int 0x1f}")).toEqual({ f: 1, s: "1", i: 3, h: 31 });
    expect(parseYaml("{n: !!null '', b: !!bool True, x: !!float .inf}")).toEqual({
      n: null,
      b: true,
      x: Number.POSITIVE_INFINITY,
    });
    expect(parseYaml("{l: !!seq [1], m: !!map {a: 1}}")).toEqual({ l: [1], m: { a: 1 } });
  });

  test("an integer under !!int is bounded as an untagged one; under !!float it is a float", () => {
    expect(refusedAt("n: !!int 9007199254740993")).toEqual(["n"]);
    expect(parseYaml("!!float 9007199254740993")).toBe(2 ** 53);
  });

  test("a core tag on a text it doesn't read, or on the wrong kind of node, is refused", () => {
    expect(refusedAt("{a: !!int 1.5, b: !!bool yes, c: !!null 0, d: !!float 0x1f}")).toEqual(["a", "b", "c", "d"]);
    expect(refusedAt("{l: !!map [1], m: !!seq {a: 1}, s: !!str [1]}")).toEqual(["l", "m", "s"]);
  });

  test("!mine, !!binary, !!timestamp and the non-specific ! are refused, each at its path", () => {
    expect(refusedAt("stages: [{op: {process: p, config: {n: !mine 1}}}]")).toEqual(["stages[0].op.config.n"]);
    expect(refusedAt("{a: !!binary aGVsbG8=, b: !!timestamp 2026-12-07, c: ! 1, d: !mine {x: 1}}")).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
  });
});

describe("keys, aliases", () => {
  test("a key is its text as written", () => {
    expect(Object.keys(parseYaml("{1: a, true: b, 0x1f: c, ~: d}") as object)).toEqual(["1", "true", "0x1f", "~"]);
    expect(refusedAt("? [x]\n: 1\n")).toEqual(["(root)"]);
    expect(parseYaml("__proto__: 1")).toEqual(JSON.parse('{"__proto__": 1}'));
  });

  test("an alias is a copy of its anchor's node; one inside its own node is refused", () => {
    expect(parseYaml("{a: &x {n: 1}, b: *x}")).toEqual({ a: { n: 1 }, b: { n: 1 } });
    expect(refusedAt("a: &x [*x]")).toEqual(["a[0]"]);
  });
});

describe("problem codes", () => {
  /** `path code` for each problem `parseYaml` refuses `text` with. */
  function coded(text: string): string[] {
    try {
      parseYaml(text);
      return [];
    } catch (e) {
      expect(e).toBeInstanceOf(YamlError);
      return (e as YamlError).problems.map((p) => `${p.path} ${p.code}`);
    }
  }

  test.each([
    ["{a: [}", ["(root) yaml_syntax"]],
    ["a: *nope", ["(root) yaml_syntax"]],
    ["a: 1\na: 2", ["(root) duplicate_key"]],
    ["? [x]\n: 1", ["(root) key_not_text"]],
    ["{a: !mine 1, b: !!binary aGk=, c: !mine [1]}", ["a unknown_tag", "b unknown_tag", "c unknown_tag"]],
    ["{a: !!int 1.5, b: !!map [1], c: !!seq 1}", ["a tag_mismatch", "b tag_mismatch", "c tag_mismatch"]],
    ["a: &x [*x]", ["a[0] recursive_alias"]],
    ["a: 9007199254740992", ["a integer_out_of_range"]],
  ])("%s", (text, want) => {
    expect(coded(text)).toEqual(want);
  });

  test("aliases that expand past the reader's limit", () => {
    const levels = ["a: &a [x, x, x, x, x, x, x, x, x, x]"];
    for (let i = 1; i < 6; i++) {
      const prev = String.fromCharCode(96 + i);
      const name = String.fromCharCode(97 + i);
      levels.push(`${name}: &${name} [${Array(10).fill(`*${prev}`).join(", ")}]`);
    }
    expect(coded(levels.join("\n"))).toEqual(["(root) alias_limit"]);
  });

  test("every code is one of the categories", () => {
    for (const c of Object.values(YAML_PROBLEM_CODES)) expect(["malformed", "constraint", "unsupported"]).toContain(c);
  });
});
