// YAML 1.2's core schema, as the Rust crates read fdl documents.
import { parseYaml, stringifyYaml, YamlError } from "@fdl/yaml";
import { expect, test } from "vitest";

test("only true and false are booleans; y, yes and on are strings", () => {
  expect(parseYaml("[true, false, y, yes, on, no]")).toEqual([true, false, "y", "yes", "on", "no"]);
});

test("non-finite floats are numbers", () => {
  const x = parseYaml("{a: .inf, b: -.inf, c: .nan}") as Record<string, number>;
  expect(x.a).toBe(Number.POSITIVE_INFINITY);
  expect(x.b).toBe(Number.NEGATIVE_INFINITY);
  expect(Number.isNaN(x.c)).toBe(true);
});

test("a date is a string, and null is null", () => {
  expect(parseYaml("{at: 2026-12-07, n: null, t: ~}")).toEqual({ at: "2026-12-07", n: null, t: null });
});

test("a key written twice, or bad syntax, is a YamlError", () => {
  expect(() => parseYaml("a: 1\na: 2\n")).toThrow(YamlError);
  expect(() => parseYaml("a: [1, 2\n")).toThrow(YamlError);
});

test("writing keeps non-finite numbers, and reads back the same", () => {
  const x = { lo: Number.NEGATIVE_INFINITY, hi: Number.POSITIVE_INFINITY, name: "y", list: [1, 2.5] };
  const text = stringifyYaml(x);
  expect(text).toContain("-.inf");
  expect(parseYaml(text)).toEqual(x);
});
