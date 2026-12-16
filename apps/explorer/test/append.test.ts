import {
  checkFlow,
  type Flow,
  flowDoc,
  fold,
  paths,
  type ReadError,
  type RowContract,
  readFlow,
  rowContractDoc,
} from "@fdl/model";
import { templateToDoc } from "@fdl/templates";
import { describe, expect, test } from "vitest";
import { EXAMPLES, FLOWS } from "../src/examples";
import {
  type AppendState,
  appendReducer,
  appendView,
  EMPTY_STATE,
  flowDocument,
  NEW_LAYER,
  partOf,
  policyNames,
  resolvedDocument,
  toRules,
} from "../src/logic/append";
import { APPEND_PRESETS, presetState } from "../src/logic/appendPresets";
import { parseText, toYaml } from "../src/logic/doc";

/** A state from YAML parts. */
function state(parts: Partial<AppendState> & { layers?: AppendState["layers"] }): AppendState {
  return { ...EMPTY_STATE, ...parts, nextKey: parts.layers?.length ?? 0 };
}
const layers = (...texts: string[]) => texts.map((text, key) => ({ key, text }));

/** The flow of every layer (appended or not), from the assembled input, with the state's definitions. */
function allLayers(s: AppendState, F: Flow): Flow {
  const defs = parseText(s.definitions);
  const doc = {
    ...(s.definitions.trim() && defs.ok ? { $definitions: defs.value } : {}),
    accepts: rowContractDoc(F.accepts),
    stages: s.layers.map((l) => {
      const p = parseText(l.text);
      return p.ok ? p.value : {};
    }),
  };
  return readTemplate(toYaml(doc));
}

/** The flow a flow document in template form stands for. */
function readTemplate(text: string): Flow {
  const p = parseText(text);
  if (!p.ok) throw new Error(p.error);
  const errs: ReadError[] = [];
  const F = readFlow(templateToDoc(p.value, {}, errs), "", errs);
  expect(errs).toEqual([]);
  return F as Flow;
}

describe("Append presets", () => {
  test("every preset is an example or an example flow, once, and every example flow is listed", () => {
    const ids = APPEND_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(EXAMPLES.has(id) || FLOWS.has(id), id).toBe(true);
    for (const id of FLOWS.keys()) expect(ids).toContain(id);
  });

  test.each(APPEND_PRESETS.map((p) => p.id))("%s loads cleanly, and its layers append as the flow folds", (id) => {
    const s = presetState(id);
    const v = appendView(s);
    expect([v.definitions.yamlError, v.definitions.problems, v.definitions.cards.flatMap((c) => c.problems)]).toEqual([
      null,
      [],
      [],
    ]);
    expect([v.input.yamlError, v.input.problems, v.yields?.problems ?? [], v.invalid, v.other]).toEqual([
      null,
      [],
      [],
      [],
      [],
    ]);
    for (const l of v.layers) expect(l.problems, `${id} layer ${l.index}`).toEqual([]);
    // Every layer, from the assembled input, folds as the layers appended: the same states, refused at the same stage.
    const F = v.flow as Flow;
    const G = allLayers(s, F);
    const f = fold(G.stages, G.accepts);
    const appended = v.layers.filter((l) => l.status === "appended").length;
    expect(f.states).toHaveLength(appended + 1);
    const stop = v.layers.findIndex((l) => l.status !== "appended");
    if (stop < 0) expect(f.refused).toBeNull();
    else {
      expect(v.layers[stop]?.status).toBe("refused");
      expect(f.refused?.stage).toBe(stop + 1);
      expect(v.layers[stop]?.records.map((r) => r.column)).toEqual(f.refused?.records.map((r) => r.column));
    }
    v.layers.forEach((l, i) => {
      if (l.status !== "appended") return;
      const after = l.summary.filter((r) => r.change !== "released").map((r) => r.path);
      expect(after, `${id} layer ${l.index}`).toEqual(paths(f.states[i + 1] as RowContract));
    });
    if (stop < 0 && s.yields !== null) expect(v.exit?.problems).toEqual(checkFlow(G).exit);
    // Where the rules are deny, the layers are the flow's stages, and assemble to the flow itself.
    if (s.extend.mode === "deny" && s.strengthen.mode === "deny") {
      expect(v.layers.map((l) => l.status)).toEqual(v.layers.map(() => "appended"));
      const source = readTemplate(EXAMPLES.get(id) ?? FLOWS.get(id) ?? "");
      expect(flowDoc(F)).toEqual(flowDoc(source));
      expect(v.exit?.problems ?? []).toEqual(checkFlow(source).exit);
    }
  });

  test("Example 6's candidates: three appended with input edits, read_b refused, read_a not reached", () => {
    const v = appendView(presetState("b6-appends"));
    expect(v.layers.map((l) => [l.label, l.status])).toEqual([
      ["spend_seed", "appended"],
      ["consume_tmp", "appended"],
      ["read_c", "appended"],
      ["read_hint", "appended"],
      ["read_a_unit", "appended"],
      ["read_b", "refused"],
      ["read_a", "not_reached"],
    ]);
    expect(v.edits.map((e) => `${e.layer}:${e.rule}:${e.column}`)).toEqual([
      "3:extend:c",
      "4:strengthen:hint",
      "5:strengthen:a",
    ]);
    expect(v.layers[5]?.records.map((r) => [r.case, r.column, r.origin])).toEqual([["weak_stage", "b", 1]]);
    // The input card shows each edit.
    expect(v.input.rows.filter((r) => r.change !== "unchanged").map((r) => `${r.path}:${r.change}`)).toEqual([
      "a:type_changed",
      "hint:strengthened",
      "c:added",
    ]);
    // No exit: a layer is refused.
    expect(v.exit).toBeNull();
    // The flow document has the edited input, and the appended layers only.
    const doc = flowDocument(presetState("b6-appends"), v) ?? "";
    const F = readTemplate(doc);
    expect(F.stages).toHaveLength(5);
    expect(rowContractDoc(F.accepts)).toEqual(rowContractDoc(v.flow?.accepts ?? F.accepts));
    expect(checkFlow(F).wellFormed).toBe(true);
  });

  test("Example 5 as a template: its definitions are cards, and every layer's references resolve", () => {
    const v = appendView(presetState("b5-template"));
    expect(v.definitions.cards.map((c) => [c.kind, c.name, c.public])).toEqual([
      ["sig", "image", false],
      ["column", "note", false],
      ["config", "smoothing", true],
    ]);
    expect(v.layers.map((l) => l.status)).toEqual(["appended", "appended"]);
    expect(v.exit?.problems).toEqual([]);
    expect(v.exit?.missing).toEqual([]);
    expect(resolvedDocument(v)).toContain("sigma: 1.5");
  });
});

describe("the layers", () => {
  const INPUT = "columns: {a: {type: {sig: f64}}}";
  const read = (col: string, sig = "f64") =>
    `{select: {v: ${col}}, op: {accepts: {columns: {v: {type: {sig: ${sig}}}}}}}`;

  test("a refused layer shows its records; the layers below it aren't reached", () => {
    const v = appendView(state({ input: INPUT, layers: layers(read("a"), read("b"), read("a")) }));
    expect(v.layers.map((l) => l.status)).toEqual(["appended", "refused", "not_reached"]);
    expect(v.layers[1]?.records.map((r) => `${r.case}:${r.column}:${r.stage}`)).toEqual(["new:b:2"]);
    expect(v.layers[2]?.summary).toEqual([]);
  });

  test("Extend allowed: the refused layer appends, and the input gains its column, from layer 2", () => {
    const s = state({ input: INPUT, layers: layers(read("a"), read("b")), extend: { mode: "named", names: "b, c" } });
    const v = appendView(s);
    expect(v.layers.map((l) => l.status)).toEqual(["appended", "appended"]);
    expect(v.edits.map((e) => [e.layer, e.rule, e.column])).toEqual([[2, "extend", "b"]]);
    expect(v.input.rows.map((r) => [r.path, r.change, r.id])).toEqual([
      ["a", "unchanged", "entry/a"],
      ["b", "added", "entry/b"],
    ]);
    // Every layer's summary is of the assembled flow: b is carried by layer 1 too.
    expect(v.layers[0]?.summary.map((r) => [r.path, r.change])).toEqual([
      ["a", "unchanged"],
      ["b", "unchanged"],
    ]);
    expect(toRules(s).extend).toEqual({ named: new Set(["b", "c"]) });
  });

  test("a layer that doesn't read: its problems with paths relative to it, and the layers below not reached", () => {
    const v = appendView(
      state({ input: INPUT, layers: layers("{select: [", read("a"), "{select: {v: a}, frob: 1}", read("a")) }),
    );
    expect(v.layers.map((l) => l.status)).toEqual(["unread", "not_reached", "not_reached", "not_reached"]);
    expect(v.layers[0]?.problems[0]?.path).toBe("(text)");
    const w = appendView(state({ input: INPUT, layers: layers(read("a"), "{select: {v: a}, frob: 1}") }));
    expect(w.layers.map((l) => l.status)).toEqual(["appended", "unread"]);
    expect(w.layers[1]?.problems.map((p) => p.path)).toContain("frob");
  });

  test("a $ref in a layer resolves against the definitions; an unknown one is refused on the layer", () => {
    const definitions = "sig: {num: {value: f64}}\nconfig: {k: {public: true, value: {n: 1}}}";
    const ok = appendView(
      state({
        definitions,
        input: "columns: {a: {type: {sig: {$ref: num}}}}",
        layers: layers(read("a", "{$ref: num}")),
      }),
    );
    expect(ok.layers.map((l) => l.status)).toEqual(["appended"]);
    expect(ok.definitions.cards.map((c) => c.name)).toEqual(["num", "k"]);
    const bad = appendView(state({ definitions, input: INPUT, layers: layers(read("a", "{$ref: nope}")) }));
    expect(bad.layers[0]?.status).toBe("unread");
    expect(bad.layers[0]?.problems.map((p) => p.path)).toContain("op.accepts.columns.v.type.sig.$ref");
    const unbound = appendView(state({ definitions: "sig: {num: {public: true}}", input: INPUT }));
    expect(unbound.definitions.cards[0]?.problems.map((p) => p.path)).toEqual(["(root)"]);
  });

  test("an open input makes every layer unreachable; yields gives the exit check after the last layer", () => {
    const open = appendView(state({ input: "{undeclared: allow, columns: {}}", layers: layers(NEW_LAYER) }));
    expect(open.invalid).toEqual(["the flow's input, accepts, allows undeclared columns"]);
    expect(open.layers.map((l) => l.status)).toEqual(["not_reached"]);
    const exit = appendView(
      state({ input: INPUT, yields: "columns: {b: {type: {sig: f64}}}", layers: layers(NEW_LAYER) }),
    );
    expect(exit.exit?.problems.map((p) => p.path)).toEqual(["b"]);
    expect(exit.exit?.released).toEqual(["a"]);
    expect(exit.exit?.missing.map((m) => `${m.case}:${m.column}`)).toEqual(["absent:b"]);
    expect(appendView(state({ input: INPUT, layers: layers(NEW_LAYER) })).exit).toBeNull();
  });

  test("the new layer's template appends, and changes nothing", () => {
    const v = appendView(state({ input: INPUT, layers: layers(NEW_LAYER) }));
    expect(v.layers[0]?.status).toBe("appended");
    expect(v.layers[0]?.summary.map((r) => r.change)).toEqual(["unchanged"]);
  });

  test("problems are filed on the part their path is in", () => {
    expect(partOf("stages[3].select.v")).toEqual({ part: "layer", index: 3, path: "select.v" });
    expect(partOf("stages[0]")).toEqual({ part: "layer", index: 0, path: "(root)" });
    expect(partOf("accepts.columns.a")).toEqual({ part: "input", path: "columns.a" });
    expect(partOf("$definitions.sig.x.value")).toEqual({ part: "definitions", kind: "sig", name: "x", path: "value" });
    expect(partOf("$definitions.frob")).toEqual({ part: "definitions", path: "frob" });
    expect(partOf("label")).toEqual({ part: "other", path: "label" });
  });
});

describe("the state", () => {
  const s0 = state({ layers: layers("a: 1", "b: 2") });

  test("append adds a layer at the bottom; remove and move by key", () => {
    const s1 = appendReducer(s0, { type: "add" });
    expect(s1.layers.map((l) => [l.key, l.text])).toEqual([
      [0, "a: 1"],
      [1, "b: 2"],
      [2, NEW_LAYER],
    ]);
    const s2 = appendReducer(s1, { type: "move", key: 2, by: -1 });
    expect(s2.layers.map((l) => l.key)).toEqual([0, 2, 1]);
    expect(appendReducer(s2, { type: "move", key: 0, by: -1 })).toBe(s2);
    const s3 = appendReducer(s2, { type: "remove", key: 0 });
    expect(s3.layers.map((l) => l.key)).toEqual([2, 1]);
    expect(appendReducer(s3, { type: "add", text: "c: 3" }).layers.map((l) => l.key)).toEqual([2, 1, 3]);
    expect(appendReducer(s3, { type: "edit", key: 1, text: "x" }).layers.map((l) => l.text)).toEqual([NEW_LAYER, "x"]);
  });

  test("editing a layer recomputes it and every layer below", () => {
    const INPUT = "columns: {a: {type: {sig: f64}}}";
    const s = state({
      input: INPUT,
      layers: layers("{select: {v: a}, drop: [a], write: {b: v}}", "{select: {v: b}, drop: [b], write: {c: v}}"),
    });
    expect(appendView(s).layers.map((l) => l.status)).toEqual(["appended", "appended"]);
    const t = appendReducer(s, { type: "edit", key: 0, text: "{select: {v: a}, drop: [a], write: {z: v}}" });
    expect(appendView(t).layers.map((l) => l.status)).toEqual(["appended", "refused"]);
  });

  test("a take layer appends with its reads and drops; the flow document keeps it as written", () => {
    const s = state({ input: "columns: {a: {type: {sig: f64}}}", layers: layers("{take: {v: a}, write: {b: v}}") });
    const v = appendView(s);
    expect(v.layers.map((l) => l.status)).toEqual(["appended"]);
    expect([v.layers[0]?.actions?.reads, v.layers[0]?.actions?.drops]).toEqual([["a"], ["a"]]);
    expect(flowDocument(s, v)).toContain("take:");
    // Resolved, it is the canonical form: select and drop.
    const resolved = resolvedDocument(v) ?? "";
    expect(resolved).not.toContain("take");
    expect(readTemplate(resolved).stages).toEqual(v.flow?.stages);
  });

  test("policy names split on commas and spaces", () => {
    expect(policyNames(" a, b c,,d ")).toEqual(["a", "b", "c", "d"]);
    expect(
      toRules(appendReducer(EMPTY_STATE, { type: "policy", rule: "strengthen", policy: { mode: "allow", names: "" } })),
    ).toEqual({
      extend: "deny",
      strengthen: "allow",
    });
  });
});
