import { describe, expect, test } from "vitest";
import { at, parseText, pointerToPath, schemaProblems } from "../src/logic/doc";

describe("documents", () => {
  test("YAML errors are returned, not thrown", () => {
    const p = parseText("a: [1, 2");
    expect(p.ok).toBe(false);
    const twice = parseText("a: 1\na: 2\n");
    expect(twice.ok).toBe(false);
  });

  test("JSON Pointers read as dotted paths", () => {
    expect(pointerToPath("")).toBe("(root)");
    expect(pointerToPath("/columns/gain/type")).toBe("columns.gain.type");
    expect(pointerToPath("/stages/0/op")).toBe("stages[0].op");
    expect(pointerToPath("/a~1b/c~0d")).toBe("a/b.c~d");
  });

  test("schema problems carry their paths", () => {
    expect(schemaProblems("contract", "RowContractDoc", { columns: { x: { type: { sig: "f64" } } } })).toEqual([]);
    const ps = schemaProblems("contract", "RowContractDoc", {
      columns: { x: { occurs: "often", type: { sig: "f64" } } },
    });
    expect(ps.length).toBeGreaterThan(0);
    expect(ps.map((p) => p.path)).toContain("columns.x.occurs");
  });

  test("a value at a key path", () => {
    expect(at({ a: { b: 1 } }, "a.b")).toBe(1);
    expect(at({ a: [1] }, "a.b")).toBeUndefined();
  });
});
