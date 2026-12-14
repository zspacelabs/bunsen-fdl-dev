import { rowDiff } from "@fdl/model";
import { describe, expect, test } from "vitest";
import { parseText } from "../src/logic/doc";
import {
  CHANGE_LEGEND,
  contractRows,
  expandedRows,
  inside,
  treeRows,
  valueRows,
  visibleRows,
} from "../src/logic/keyTree";
import { checkContract } from "../src/logic/rows";

const contract = (text: string) => {
  const c = checkContract(text);
  if (!c.value) throw new Error(JSON.stringify(c));
  return c.value;
};

const A = contract(`
columns:
  a: {type: {sig: f64}}
  ns:
    type:
      row:
        undeclared: allow
        columns:
          p: {type: {sig: f64}}
          q: {occurs: maybe, type: {sig: string}}
`);
const B = contract(`
columns:
  a: {type: {sig: f64}}
  ns:
    type:
      row:
        undeclared: allow
        columns:
          p: {type: {sig: i64}}
          q: {occurs: maybe, type: {sig: string}}
          r: {type: {sig: f64}}
`);

describe("key trees", () => {
  test("a contract's rows: one per path, namespaces before what they hold, with depth and open", () => {
    const rows = contractRows(A);
    expect(rows.map((r) => [r.path, r.depth, r.namespace, r.open, r.hasChildren, r.change])).toEqual([
      ["a", 0, false, false, false, "unchanged"],
      ["ns", 0, true, true, true, "unchanged"],
      ["ns.p", 1, false, false, false, "unchanged"],
      ["ns.q", 1, false, false, false, "unchanged"],
    ]);
    expect(rows[3]?.occurs).toBe("maybe");
  });

  test("changes only: the changed paths and the namespaces above them; collapsing hides what a namespace holds", () => {
    const rows = treeRows(rowDiff(A, B));
    expect(rows.map((r) => `${r.path}:${r.change}`)).toEqual([
      "a:unchanged",
      "ns:edited_inside",
      "ns.p:type_changed",
      "ns.q:unchanged",
      "ns.r:added",
    ]);
    expect(rows.find((r) => r.path === "ns.p")?.beforeType).toBe("f64");
    expect(visibleRows(rows, { changesOnly: true, collapsed: new Set() }).map((r) => r.path)).toEqual([
      "ns",
      "ns.p",
      "ns.r",
    ]);
    expect(visibleRows(rows, { changesOnly: false, collapsed: new Set(["ns"]) }).map((r) => r.path)).toEqual([
      "a",
      "ns",
    ]);
  });

  test("every change kind has its own symbol and label", () => {
    expect(new Set(CHANGE_LEGEND.map((l) => l.symbol)).size).toBe(CHANGE_LEGEND.length);
    expect(new Set(CHANGE_LEGEND.map((l) => l.kind)).size).toBe(CHANGE_LEGEND.length);
  });

  test("plain data: maps and lists as keys, scalars as YAML text", () => {
    const p = parseText("{f64: {min: 0, max: .inf}, checks: [{check: finite}], s: 'a b', e: {}}");
    if (!p.ok) throw new Error(p.error);
    const rows = valueRows(p.value);
    expect(rows.map((r) => [r.path, r.depth, r.container, r.text])).toEqual([
      ["f64", 0, "map", null],
      ["f64.min", 1, null, "0"],
      ["f64.max", 1, null, ".inf"],
      ["checks", 0, "list", null],
      ["checks[0]", 1, "map", null],
      ["checks[0].check", 2, null, "finite"],
      ["s", 0, null, '"a b"'],
      ["e", 0, "map", "{}"],
    ]);
    expect(valueRows("f64").map((r) => r.text)).toEqual(["f64"]);
    expect(inside("checks", "checks[0].check")).toBe(true);
    expect(expandedRows(rows, new Set(["checks"])).map((r) => r.path)).toEqual([
      "f64",
      "f64.min",
      "f64.max",
      "checks",
      "s",
      "e",
    ]);
  });
});
