// Value ids: Σᵢ and read_ids, as the book's Value IDs and Liveness defines them.
import { valueIds, valueIdText } from "@fdl/model";
import { describe, expect, test } from "vitest";
import { flow, y } from "./support.js";

function ids(doc: string) {
  const F = flow(y(doc));
  const v = valueIds(F.stages, F.accepts);
  return {
    sigma: v.sigma.map((m) => Object.fromEntries([...m].map(([p, id]) => [p, valueIdText(id)]))),
    reads: v.readIds.map((xs) => xs.map(valueIdText)),
  };
}

describe("value ids", () => {
  test("an op's writes and updates are born at their stage; reads are the selected leaves' ids", () => {
    const v = ids(`
accepts: {columns: {a: {type: {sig: f64}}, b: {type: {sig: f64}}}}
stages:
  - select: {x: a}
    update: {a: y}
    write: {c: z}
    op:
      accepts: {columns: {x: {type: {sig: f64}}}}
      yields: {columns: {y: {type: {sig: f64}}, z: {type: {sig: f64}}}}
`);
    expect(v.sigma).toEqual([
      { a: "entry/a", b: "entry/b" },
      { a: "1/a", b: "entry/b", c: "1/c" },
    ]);
    expect(v.reads).toEqual([["entry/a"]]);
  });

  test("the identity keeps ids; a drop removes them", () => {
    const v = ids(`
accepts: {columns: {a: {type: {sig: f64}}}}
stages:
  - {select: {v: a}, drop: [a], write: {b: v}}
`);
    expect(v.sigma[1]).toEqual({ b: "entry/a" });
  });

  test("a project moves each leaf with its id, and carry keeps the rest", () => {
    const v = ids(`
accepts:
  columns:
    ns: {type: {row: {columns: {p: {type: {sig: f64}}, q: {type: {sig: f64}}}}}}
    r: {type: {sig: f64}}
stages:
  - {project: {moved: ns}, carry: true}
`);
    expect(v.sigma[1]).toEqual({ "moved.p": "entry/ns.p", "moved.q": "entry/ns.q", r: "entry/r" });
    expect(v.reads).toEqual([[]]);
  });

  test("ids stop at the first stage refused", () => {
    const v = ids(`
accepts: {columns: {a: {type: {sig: f64}}}}
stages:
  - {select: {v: a}, write: {b: v}}
  - {select: {v: missing}, write: {c: v}}
  - {select: {v: a}, write: {d: v}}
`);
    expect(v.sigma).toHaveLength(2);
    expect(v.reads).toHaveLength(1);
  });
});
