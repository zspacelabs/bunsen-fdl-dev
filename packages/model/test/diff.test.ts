// What changed at each stage, path by path, and the input before and after
// an append's edits.
import {
  append,
  fold,
  inputDiff,
  isChange,
  type PathChange,
  paths,
  type RowContract,
  rowDiff,
  stageDiffs,
  valueIdText,
} from "@fdl/model";
import { describe, expect, test } from "vitest";
import { example, flow, flowFile, flowFiles, transaction, y } from "./support.js";

/** `path:kind`, with `<from` / `>to` where set, for every change of a diff. */
function changes(d: readonly PathChange[]): string[] {
  return d
    .filter(isChange)
    .map((c) => `${c.path}:${c.kind}${c.from !== null ? `<${c.from}` : ""}${c.to !== null ? `>${c.to}` : ""}`);
}

/** The diff of each stage of a flow written as YAML. */
function diffs(doc: string): PathChange[][] {
  const F = flow(y(doc));
  return stageDiffs(F.stages, F.accepts);
}

const ACCEPTS = `
accepts:
  columns:
    a: {type: {sig: f64}}
    b: {occurs: maybe, type: {sig: f64}}
    ns:
      type:
        row:
          columns:
            p: {type: {sig: f64}}
            q: {type: {sig: string}}
`;

describe("one stage, by hand", () => {
  test("a write is added; a drop is released; the rest is carried unchanged", () => {
    const [d] = diffs(`${ACCEPTS}
stages:
  - select: {x: a}
    drop: [b?]
    write: {c: y}
    op:
      accepts: {columns: {x: {type: {sig: f64}}}}
      yields: {columns: {y: {type: {sig: i64}}}}
`);
    expect(changes(d ?? [])).toEqual(["c:added", "b:released"]);
    expect(d?.filter((c) => c.kind === "unchanged").map((c) => c.path)).toEqual(["a", "ns", "ns.p", "ns.q"]);
    const c = d?.find((x) => x.path === "c");
    expect([c?.afterType, c?.idAfter && valueIdText(c.idAfter)]).toEqual(["i64", "1/c"]);
  });

  test("an update: the same path, a new value; with a new type and a Maybe output, those too", () => {
    const [u] = diffs(`${ACCEPTS}
stages:
  - select: {x: a}
    update: {a?: y?}
    op:
      accepts: {columns: {x: {type: {sig: f64}}}}
      yields: {columns: {y: {occurs: maybe, type: {sig: {f64: {min: 0}}}}}}
`);
    const a = u?.find((x) => x.path === "a");
    expect([a?.kind, a?.typeChanged, a?.occurs, a?.beforeType, a?.afterType]).toEqual([
      "updated",
      true,
      "weakened",
      "f64",
      "f64{min 0}",
    ]);
  });

  test("an edit inside a namespace: the namespace is edited inside, the leaf updated", () => {
    const [d] = diffs(`${ACCEPTS}
stages:
  - select: {x: ns.p}
    update: {ns.p: y}
    write: {ns.r: y}
    op:
      accepts: {columns: {x: {type: {sig: f64}}}}
      yields: {columns: {y: {type: {sig: f64}}}}
`);
    expect(changes(d ?? [])).toEqual(["ns:edited_inside", "ns.p:updated", "ns.r:added"]);
    expect(d?.map((c) => [c.path, c.depth])).toContainEqual(["ns.r", 1]);
  });

  test("a rename by the identity, a copy, and a project that moves a namespace", () => {
    const [rename, copy, move] = diffs(`${ACCEPTS}
stages:
  - {select: {v: a}, drop: [a], write: {z: v}}
  - {select: {v: z}, write: {z2: v}}
  - {project: {moved: ns}, carry: true}
`);
    expect(changes(rename ?? [])).toEqual(["z:renamed<a", "a:released>z"]);
    expect(changes(copy ?? [])).toEqual(["z2:added<z"]);
    expect(changes(move ?? [])).toEqual([
      "moved:renamed<ns",
      "moved.p:renamed<ns.p",
      "moved.q:renamed<ns.q",
      "ns:released>moved",
      "ns.p:released>moved.p",
      "ns.q:released>moved.q",
    ]);
  });

  test("a swap: each path renamed from the other", () => {
    const [d] = diffs(`
accepts: {columns: {a: {type: {sig: f64}}, b: {type: {sig: f64}}}}
stages: [{project: {a: b, b: a}}]
`);
    expect(changes(d ?? [])).toEqual(["a:renamed<b", "b:renamed<a"]);
  });

  test("a project that keeps only some paths releases the rest", () => {
    const [d] = diffs(`${ACCEPTS}
stages: [{project: {a: a, b?: b?}}]
`);
    expect(changes(d ?? [])).toEqual(["ns:released", "ns.p:released", "ns.q:released"]);
  });

  test("a namespace opened or closed is a type change; its occurs alone, strengthened or weakened", () => {
    const R = (open: string, occurs: string) =>
      ({
        ...flow(y(`accepts: {columns: {n: {occurs: ${occurs}, type: {row: {undeclared: ${open}, columns: {}}}}}}`))
          .accepts,
      }) as RowContract;
    expect(changes(rowDiff(R("deny", "always"), R("allow", "always")))).toEqual(["n:type_changed"]);
    expect(changes(rowDiff(R("deny", "maybe"), R("deny", "always")))).toEqual(["n:strengthened"]);
    expect(changes(rowDiff(R("deny", "always"), R("deny", "maybe")))).toEqual(["n:weakened"]);
  });
});

describe("an append's input edits", () => {
  test("Extend adds a column; Strengthen strengthens or narrows one", () => {
    const F = flow(example("b6-flow"));
    const cands = example("b6-appends");
    const rules = { extend: "allow", strengthen: "allow" } as const;
    const diff = (k: string) => {
      const r = append(F, transaction(cands[k]), rules);
      if (r.outcome !== "appended") throw new Error(k);
      return changes(inputDiff(F.accepts, r.flow.accepts));
    };
    expect(diff("read_a")).toEqual([]);
    expect(diff("read_c")).toEqual(["c:added"]);
    expect(diff("read_hint")).toEqual(["hint:strengthened"]);
    expect(diff("read_a_unit")).toEqual(["a:type_changed"]);
    const open = example("b6-extend-open");
    const Fo = flow(open.flow);
    const r = append(Fo, transaction(open.read_bias), rules);
    if (r.outcome !== "appended") throw new Error("read_bias");
    expect(changes(inputDiff(Fo.accepts, r.flow.accepts))).toEqual(["cfg:edited_inside", "cfg.bias:added"]);
  });
});

describe("the example flows", () => {
  test("Example 5: image updated, then mask written", () => {
    const F = flow(example("b5-flow"));
    expect(stageDiffs(F.stages, F.accepts).map(changes)).toEqual([["image:updated"], ["mask:added"]]);
  });

  test("Example 6: seed released into the op, b and tmp written; then tmp released", () => {
    const F = flow(example("b6-flow"));
    expect(stageDiffs(F.stages, F.accepts).map(changes)).toEqual([
      ["b:added", "tmp:added", "seed:released"],
      ["tmp:released"],
    ]);
  });

  test("Example 10: a rename, a copy, and a rename by a project", () => {
    const F = flow(example("b10-renames"));
    expect(stageDiffs(F.stages, F.accepts).map(changes)).toEqual([
      ["run_seed:renamed<seed", "seed:released>run_seed"],
      ["level0:added<level"],
      ["frame:renamed<image", "image:released>frame"],
    ]);
  });

  test("Example 12: an update inside a namespace, then a write into it", () => {
    const F = flow(example("b12-flow"));
    expect(stageDiffs(F.stages, F.accepts).map(changes)).toEqual([
      ["bundle:edited_inside", "bundle.image:updated"],
      ["bundle:edited_inside", "bundle.score:added"],
    ]);
  });

  const FILES = flowFiles();
  test.each(FILES)("%s: each diff covers both states, every path once", (file) => {
    const F = flow(flowFile(file));
    const { states } = fold(F.stages, F.accepts);
    stageDiffs(F.stages, F.accepts).forEach((d, i) => {
      const prev = paths(states[i] as RowContract);
      const next = paths(states[i + 1] as RowContract);
      expect(d.filter((c) => c.after).map((c) => c.path)).toEqual(next);
      expect(
        d
          .filter((c) => c.before)
          .map((c) => c.path)
          .sort(),
      ).toEqual([...prev].sort());
      expect(new Set(d.map((c) => c.path)).size).toBe(d.length);
      // A leaf's ids are the fold's: the kind agrees with them.
      for (const c of d) {
        if (c.kind === "updated")
          expect(c.idBefore && c.idAfter && valueIdText(c.idBefore) !== valueIdText(c.idAfter)).toBe(true);
        if (c.kind === "unchanged" && !c.namespace) expect(c.idBefore).toEqual(c.idAfter);
      }
    });
  });
});
