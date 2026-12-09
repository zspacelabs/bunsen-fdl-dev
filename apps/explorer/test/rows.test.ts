import { describe, expect, test } from "vitest";
import { comparison, satisfaction } from "../src/logic/rows";
import { sourceText } from "../src/logic/source";

const C1 = sourceText({ example: "c1-row-contract" });

describe("satisfaction", () => {
  test("the Introduction's row satisfies its contract at every depth", () => {
    const s = satisfaction(C1, sourceText({ example: "intro-row" }));
    expect(s.verdicts).toEqual({ variant: "pass", sig: "pass", checks: "pass" });
    expect(s.findings).toEqual([]);
  });

  test("a limit with no value to read is unknown, not failed", () => {
    const s = satisfaction(C1, sourceText({ example: "intro-row" }).replace("{f64: 1.5}", "f64"));
    expect(s.verdicts).toEqual({ variant: "pass", sig: "pass", checks: "unknown" });
    expect(s.findings.every((f) => f.depth === "checks" && f.outcome === "unknown")).toBe(true);
  });

  test("a finding names its path and depth", () => {
    const s = satisfaction(C1, "gain: {f64: 9}\nimage: {i64: 1}\n");
    expect(s.verdicts?.variant).toBe("fail");
    const at = (p: string) => s.findings.filter((f) => f.path === p).map((f) => f.depth);
    expect(at("image")).toEqual(["variant"]);
    expect(at("gain")).toContain("checks");
    expect(at("meta")).toEqual(["structure"]);
  });

  test("YAML, schema and reader problems, and no verdicts", () => {
    const bad = satisfaction("columns: [", "{}");
    expect(bad.contract.yamlError).not.toBeNull();
    expect(bad.verdicts).toBeNull();
    const unread = satisfaction("columns: {x: {type: {sig: f65}}}", "{}");
    expect(unread.contract.schema.length).toBeGreaterThan(0);
    expect(unread.contract.read.map((p) => p.path)).toEqual(["columns.x.type.sig"]);
    expect(unread.verdicts).toBeNull();
    const row = satisfaction(C1, "image: {tensor: {dkind: float}}");
    expect(row.row.read[0]?.path).toMatch(/^image/);
  });
});

describe("comparison", () => {
  const b2 = (k: string) => sourceText({ example: "b2-contracts", key: k });

  test("Example 2: A ≤ B holds, B ≤ A fails twice over", () => {
    const c = comparison(b2("A"), b2("B"));
    expect(c.aFitsB).toEqual([]);
    expect(c.bFitsA?.map((p) => p.path).sort()).toEqual(["x", "z"]);
  });

  test("Example 9: the meet of a and b, and of b and c (none)", () => {
    const need = (k: string) => sourceText({ example: "b9-meet", key: `needs.${k}`, wrap: "column" });
    const ab = comparison(need("a"), need("b"));
    expect(ab.meet).toHaveLength(1);
    expect(ab.meet?.[0]?.yaml).toContain("max: 4");
    expect(ab.meet?.[0]?.yaml).toContain("min: 0");
    expect(comparison(need("b"), need("c")).meet?.[0]?.yaml).toBeNull();
  });

  test("join: written back as YAML, or the columns with no join", () => {
    const j = comparison(b2("A"), b2("B"));
    expect(j.join).toContain("occurs: maybe");
    const none = comparison("columns: {x: {type: {sig: f64}}}", "columns: {x: {type: {sig: i64}}}");
    expect(none.join).toBeNull();
    expect(none.joinMisses).toEqual(["x"]);
  });

  test("nothing is compared until both read", () => {
    const c = comparison("columns: {x: 1}", b2("A"));
    expect(c.aFitsB).toBeNull();
    expect(c.a.read.length).toBeGreaterThan(0);
  });
});
