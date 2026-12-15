// The fdl book's template examples: template_to_doc gives each expanded
// document the book shows, the interface and bounds are enforced, and
// template_signature gives each signature.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkFlow, type ReadError, readFlow } from "@fdl/model";
import {
  type DefinitionEnv,
  type TemplateValues,
  templateInterface,
  templateSignature,
  templateToDoc,
} from "@fdl/templates";
import { parseYaml } from "@fdl/yaml";
import { describe, expect, test } from "vitest";

const EXAMPLES = fileURLToPath(new URL("../../../crates/dev/fdl-book-snippets/snippets/examples/", import.meta.url));

// biome-ignore lint/suspicious/noExplicitAny: tests take documents apart freely.
type Doc = any;

/** The parsed YAML of annotated example `id`. */
function example(id: string): Doc {
  const file = join(EXAMPLES, `${id}.yaml`);
  expect(existsSync(file), `no example ${id}`).toBe(true);
  return parseYaml(readFileSync(file, "utf8"));
}

/** template_to_doc, with the paths of its errors. */
function expand(
  doc: unknown,
  values: TemplateValues = {},
  env: DefinitionEnv | null = null,
): { out: Doc; paths: string[] } {
  const errs: ReadError[] = [];
  const out = templateToDoc(doc, values, errs, env);
  return { out, paths: errs.map((e) => e.path) };
}

describe("template_to_doc", () => {
  test.each([
    ["b5-template", "b5-flow"],
    ["intro-flow-template", "b5-flow"],
    ["b12-template", "b12-flow"],
  ])("%s expands to %s", (t, d) => {
    const { out, paths } = expand(example(t));
    expect(paths).toEqual([]);
    expect(out).toStrictEqual(example(d));
  });

  test("a value given by the caller replaces the default", () => {
    const { out, paths } = expand(example("b5-template"), { smoothing: { sigma: 3 } });
    expect(paths).toEqual([]);
    expect(out.stages[0].op.config).toEqual({ sigma: 3 });
  });

  test("a local definition is out of scope outside its stage", () => {
    const bad = example("b5-template");
    bad.yields.columns.mask = { type: { sig: { $ref: "mask" } } };
    expect(expand(bad).paths).toEqual(["yields.columns.mask.type.sig.$ref"]);
  });

  test("the interface, private definitions, and bounds", () => {
    const t = example("b5-template");
    const run = (values: TemplateValues, doc: Doc = t) => expand(doc, values).paths;
    // A public definition may be set.
    expect(run({ smoothing: { sigma: 3 } })).toEqual([]);
    // In example 12, setting the public image sig reaches every use, through the private bundle row too.
    const f16 = { tensor: { dkind: "float", dtype: "f16", rank: 3 } };
    const e12 = expand(example("b12-template"), { image: f16 });
    expect(e12.paths).toEqual([]);
    expect(e12.out.accepts.columns.bundle.type.row.columns.image.type.sig).toEqual(f16);
    expect(e12.out.stages[0].op.accepts.columns.x.type.sig).toEqual(f16);
    // A private definition, or a name not in the interface, may not be set.
    expect(run({ image: f16 })).toEqual(["image"]);
    expect(run({ note: { type: { sig: "string" } } })).toEqual(["note"]);
    expect(run({ nope: {} })).toEqual(["nope"]);
    // An unbound definition must be given a value.
    const unbound = structuredClone(t);
    delete unbound.$definitions.config.smoothing.value;
    expect(run({}, unbound)).toContain("$definitions.config.smoothing");
    expect(run({ smoothing: { sigma: 2 } }, unbound)).toEqual([]);
    // A value must fit the bound: by default and when set.
    const bounded = structuredClone(t);
    bounded.$definitions.sig.gain = {
      public: true,
      bound: { f64: { min: 0, max: 10 } },
      value: { f64: { min: 0, max: 4 } },
    };
    expect(run({}, bounded)).toEqual([]);
    expect(run({ gain: { f64: { max: 20 } } }, bounded)).toEqual(["$definitions.sig.gain"]);
    // A private definition (not marked public) needs a value.
    const bad = structuredClone(t);
    delete bad.$definitions.column.note.value;
    expect(run({}, bad)).toContain("$definitions.column.note");
    // A nested definition can't be public.
    const nested = structuredClone(t);
    nested.stages[1].$definitions.sig.mask.public = true;
    expect(run({}, nested)).toContain("stages[1].$definitions.sig.mask.public");
  });
});

describe("tensor bounds and shapes", () => {
  const f32 = (shape: unknown[]) => ({ tensor: { dkind: "float", dtype: "f32", shape } });
  // Use case 4 of tensor shapes: [b, n_heads, d], n_heads set when the
  // template is used, by setting a public sig whose bound is rank 3.
  const attention = (): Doc =>
    parseYaml(`
$definitions:
  sig:
    heads:
      public: true
      description: "[batch, heads, features]: set the head count."
      bound: {tensor: {dkind: float, dtype: f32, rank: 3}}
      value: {tensor: {dkind: float, dtype: f32, rank: 3}}
accepts: {columns: {x: {type: {sig: {$ref: heads}}}}}
yields: {columns: {y: {type: {sig: {$ref: heads}}}}}
stages:
  - select: {x: x}
    drop: [x]
    write: {y: y}
    op:
      process: attention
      accepts: {columns: {x: {type: {sig: {$ref: heads}}}}}
      yields: {columns: {y: {type: {sig: {$ref: heads}}}}}
`);

  test("tensor_bound_admits_narrower_shape: one setting fixes one axis at every use", () => {
    const { out, paths } = expand(attention(), { heads: f32(["_", 8, "_"]) });
    expect(paths).toEqual([]);
    expect(out.yields.columns.y.type.sig).toEqual(f32(["_", 8, "_"]));
    expect(out.stages[0].op.yields.columns.y.type.sig).toEqual(f32(["_", 8, "_"]));
    const errs: ReadError[] = [];
    const F = readFlow(out, "", errs);
    expect(errs).toEqual([]);
    expect(F && checkFlow(F).wellFormed).toBe(true);
  });

  test("tensor_bound_refuses_other_rank, and another dtype", () => {
    expect(expand(attention(), { heads: f32(["_", 8]) }).paths).toEqual(["$definitions.sig.heads"]);
    expect(expand(attention(), { heads: { tensor: { dkind: "float", dtype: "f16", rank: 3 } } }).paths).toEqual([
      "$definitions.sig.heads",
    ]);
  });

  test("a bound with a fixed axis refuses a value that leaves it open", () => {
    const t = attention();
    t.$definitions.sig.heads.bound = f32(["_", 8, "_"]);
    t.$definitions.sig.heads.value = f32(["_", 8, 64]);
    expect(expand(t).paths).toEqual([]);
    expect(expand(t, { heads: f32(["_", "_", 64]) }).paths).toEqual(["$definitions.sig.heads"]);
  });
});

describe("interface", () => {
  test("the public root definitions, with their kind, description, bound and value", () => {
    expect(templateInterface(example("b5-template"))).toEqual([
      {
        name: "smoothing",
        kind: "config",
        description: "Gaussian blur settings for the smooth stage.",
        bound: undefined,
        value: { sigma: 1.5 },
        path: "$definitions.config.smoothing",
      },
    ]);
    expect(templateInterface(example("b12-template")).map((e) => [e.kind, e.name])).toEqual([
      ["sig", "image"],
      ["sig", "mask"],
    ]);
    // A default may refer to another definition; it is listed as written.
    expect(templateInterface(example("sig-flow-template"))[0]?.value).toEqual({ $ref: "scoring_default" });
  });

  test("an unbound definition has no value; nested and private definitions aren't listed", () => {
    const t = parseYaml(`
$definitions:
  sig:
    feature: {public: true, description: "The sig of the features."}
    gain: {public: true, bound: {f64: {min: 0}}, value: {f64: {min: 1}}}
    hidden: {value: f64}
stages:
  - $definitions: {sig: {local: {value: f64}}}
`);
    const i = templateInterface(t);
    expect(i.map((e) => e.name)).toEqual(["feature", "gain"]);
    expect(i[0]?.value).toBeUndefined();
    expect(i[1]?.bound).toEqual({ f64: { min: 0 } });
    expect(templateInterface("not a template")).toEqual([]);
  });

  test("a signature has the template's interface", () => {
    for (const id of ["b5-template", "sig-flow-template", "b12-template"]) {
      const t = example(id);
      expect(templateInterface(templateSignature(t))).toEqual(templateInterface(t));
    }
  });
});

describe("template_signature", () => {
  test("strips stages and unreached private definitions", () => {
    const t = example("sig-flow-template");
    const sig = templateSignature(t);
    expect(sig).toStrictEqual(example("sig-signature-template"));
    // Example 5 and the introduction: one flow, one signature.
    expect(templateSignature(example("b5-template"))).toStrictEqual(example("b5-signature-template"));
    expect(templateSignature(example("intro-flow-template"))).toStrictEqual(example("b5-signature-template"));
    // The signature of the resolved flow is the resolved signature.
    const doc = expand(t);
    const sdoc = expand(sig);
    expect([...doc.paths, ...sdoc.paths]).toEqual([]);
    expect(sdoc.out).toStrictEqual({
      label: doc.out.label,
      description: doc.out.description,
      accepts: doc.out.accepts,
      yields: doc.out.yields,
    });
    // Setting the public definition works the same on both.
    const v = { scoring: { method: "max" } };
    expect(expand(sig, v).out.accepts).toStrictEqual(expand(t, v).out.accepts);
  });

  test("keeps non-finite numbers", () => {
    const sig = templateSignature(
      parseYaml("accepts: {columns: {x: {type: {sig: {f64: {min: -.inf, max: .inf}}}}}}\nstages: []"),
    ) as Doc;
    expect(sig.accepts.columns.x.type.sig.f64).toEqual({
      min: Number.NEGATIVE_INFINITY,
      max: Number.POSITIVE_INFINITY,
    });
    expect(sig.stages).toBeUndefined();
  });
});

describe("template_to_doc, definitions and their scopes", () => {
  test("a definition that depends on itself through a row is refused, not a stack overflow", () => {
    const t = parseYaml(
      "$definitions: {row: {r: {value: {columns: {a: {type: {row: {$ref: r}}}}}}}}\naccepts: {$ref: r}",
    );
    expect(expand(t).paths).toEqual(["$definitions.row.r"]);
  });

  test("an unused definition is still checked: its references must resolve", () => {
    const t = parseYaml("$definitions: {sig: {spare: {value: {$ref: nowhere}}}}\naccepts: {columns: {}}");
    expect(expand(t).paths).toEqual(["$definitions.sig.spare.$ref"]);
  });

  test("a config definition's value takes the $$ref escape, as an inline config does", () => {
    const t = parseYaml(
      "$definitions: {config: {k: {value: {$$ref: data, n: 1}}}}\nstages: [{op: {config: {$ref: k}}}]",
    );
    const { out, paths } = expand(t);
    expect(paths).toEqual([]);
    expect(out.stages[0].op.config).toEqual({ $ref: "data", n: 1 });
  });

  test("a definition name is a Name, an ASCII identifier; a refused name is reported once, where it is defined", () => {
    const t = parseYaml(
      "$definitions: {sig: {'my-sig': {value: f64}, ok_1: {value: f64}}}\naccepts: {columns: {x: {type: {sig: {$ref: 'my-sig'}}}}}",
    );
    const { out, paths } = expand(t);
    expect(paths).toEqual(["$definitions.sig.my-sig"]);
    expect(out.accepts.columns.x.type.sig).toEqual("f64");
    expect(expand(parseYaml("stages: [{$definitions: {row: {1r: {value: {columns: {}}}}}}]")).paths).toEqual([
      "stages[0].$definitions.row.1r",
    ]);
  });

  test("with no root block, a nested definition still can't be public, and values are still checked", () => {
    const t = parseYaml("stages: [{$definitions: {sig: {s: {public: true, value: f64}}}}]");
    expect(expand(t).paths).toEqual(["stages[0].$definitions.sig.s.public"]);
    expect(expand(parseYaml("accepts: {columns: {}}"), { nope: 1 }).paths).toEqual(["nope"]);
  });
});

describe("template validity: every value and bound is of its group's kind", () => {
  const tensor = (dkind: string, dtype: string, rank: number) => ({ tensor: { dkind, dtype, rank } });

  /** A one-definition template, `$definitions.<kind>.x` = `def`, public; the paths of its errors. */
  function oneDef(kind: string, def: Doc, values: TemplateValues = {}): string[] {
    return expand({ $definitions: { [kind]: { x: { public: true, ...def } } } }, values).paths;
  }

  test("a value that isn't of its kind is refused at its path, used or not", () => {
    expect(oneDef("sig", { value: { tensor: { dkind: "float", rank: 3 } } })).toEqual([
      "$definitions.sig.x.value.tensor.dtype",
    ]);
    expect(oneDef("type", { value: { sig: { ext: {} } } })).toEqual(["$definitions.type.x.value.sig.ext.type_name"]);
    expect(oneDef("column", { value: { occurs: "maybe" } })).toEqual(["$definitions.column.x.value"]);
    expect(oneDef("row", { value: { columns: { a: 7 } } })).toEqual(["$definitions.row.x.value.columns.a"]);
    expect(oneDef("sig", { value: tensor("float", "f32", 3) })).toEqual([]);
  });

  test("a caller's value of the wrong kind is refused at its name", () => {
    expect(oneDef("sig", {}, { x: 7 })).toEqual(["x"]);
    expect(oneDef("sig", {}, { x: tensor("float", "f32", 3) })).toEqual([]);
  });

  test("a value that is a reference is checked once, where its definition is", () => {
    const t = parseYaml("$definitions: {sig: {a: {value: 7}, b: {value: {$ref: a}}}}");
    expect(expand(t).paths).toEqual(["$definitions.sig.a.value"]);
  });

  test("a malformed bound is refused, not skipped", () => {
    const value = tensor("float", "f32", 3);
    expect(oneDef("sig", { bound: { tensor: { dkind: "float" } }, value })).toEqual([
      "$definitions.sig.x.bound.tensor.dtype",
      "$definitions.sig.x.bound.tensor",
    ]);
    expect(oneDef("type", { bound: 7, value: { sig: value } })).toEqual(["$definitions.type.x.bound"]);
    expect(oneDef("sig", { bound: value, value })).toEqual([]);
  });
});

describe("definition environments: a lexical chain of maps, falling through to the parent", () => {
  const f32 = { tensor: { dkind: "float", dtype: "f32", rank: 3 } };
  const f16 = { tensor: { dkind: "float", dtype: "f16", rank: 3 } };
  const env = (defs: DefinitionEnv["defs"], parent: DefinitionEnv | null = null): DefinitionEnv => ({ defs, parent });
  const uses = (name: string) => parseYaml(`accepts: {columns: {x: {type: {sig: {$ref: ${name}}}}}}`);
  const sigOf = (out: Doc) => out?.accepts?.columns?.x?.type?.sig;

  test("a reference the template doesn't resolve is looked up in the environment", () => {
    const { out, paths } = expand(uses("image"), {}, env({ image: { kind: "sig", value: f32 } }));
    expect(paths).toEqual([]);
    expect(sigOf(out)).toEqual(f32);
  });

  test("lookup falls through to the parent; an inner environment shadows an outer one", () => {
    const outer = env({ image: { kind: "sig", value: f32 }, mask: { kind: "sig", value: "bool" } });
    const inner = env({ image: { kind: "sig", value: f16 } }, outer);
    expect(sigOf(expand(uses("image"), {}, inner).out)).toEqual(f16);
    expect(sigOf(expand(uses("mask"), {}, inner).out)).toBe("bool");
  });

  test("the template's own definitions shadow the environment, nested ones in their subtree only", () => {
    const e = env({ image: { kind: "sig", value: f32 } });
    const root = parseYaml(
      "$definitions: {sig: {image: {value: unit}}}\naccepts: {columns: {x: {type: {sig: {$ref: image}}}}}",
    );
    expect(sigOf(expand(root, {}, e).out)).toBe("unit");
    const nested = parseYaml(`
accepts: {columns: {x: {type: {sig: {$ref: image}}}}}
stages:
  - $definitions: {sig: {image: {value: unit}}}
    op: {accepts: {columns: {y: {type: {sig: {$ref: image}}}}}}
`);
    const { out, paths } = expand(nested, {}, e);
    expect(paths).toEqual([]);
    expect(sigOf(out)).toEqual(f32);
    expect(out.stages[0].op.accepts.columns.y.type.sig).toBe("unit");
  });

  test("an entry's references resolve in its own environment, never in the template's", () => {
    const outer = env({ elem: { kind: "sig", value: f32 } });
    const inner = env({ image: { kind: "type", value: { sig: { $ref: "elem" } } } }, outer);
    const t = parseYaml("$definitions: {sig: {elem: {value: unit}}}\naccepts: {columns: {x: {type: {$ref: image}}}}");
    const { out, paths } = expand(t, {}, inner);
    expect(paths).toEqual([]);
    expect(out.accepts.columns.x.type).toEqual({ sig: f32 });
  });

  test("an entry of the wrong kind refuses the reference; lookup doesn't pass over it", () => {
    const outer = env({ image: { kind: "sig", value: f32 } });
    const inner = env({ image: { kind: "row", value: { columns: {} } } }, outer);
    expect(expand(uses("image"), {}, inner).paths).toEqual(["accepts.columns.x.type.sig.$ref"]);
  });

  test("values can't set an environment entry: it isn't in the interface", () => {
    expect(expand(uses("image"), { image: f16 }, env({ image: { kind: "sig", value: f32 } })).paths).toEqual(["image"]);
  });

  test("an entry is checked when a reference reaches it, and only then", () => {
    const e = env({ image: { kind: "sig", value: f32 }, broken: { kind: "sig", value: 7 } });
    expect(expand(uses("image"), {}, e).paths).toEqual([]);
    expect(expand(uses("broken"), {}, e).paths).toEqual(["$env[0].broken"]);
  });

  test("an entry that depends on itself is refused", () => {
    const e = env({ a: { kind: "type", value: { list: { of: { $ref: "a" } } } } });
    const t = parseYaml("accepts: {columns: {x: {type: {$ref: a}}}}");
    expect(expand(t, {}, e).paths).toEqual(["$env[0].a"]);
  });

  test("an entry's name is a Name, an ASCII identifier", () => {
    expect(
      expand(uses("ok"), {}, env({ ok: { kind: "sig", value: f32 }, "a b": { kind: "sig", value: f16 } })).paths,
    ).toEqual(["$env[0].a b"]);
  });

  test("an entry of no definition kind is refused, at its level", () => {
    const outer = env({ odd: { kind: "process" as never, value: 1 } });
    expect(expand(parseYaml("accepts: {columns: {}}"), {}, env({}, outer)).paths).toEqual(["$env[1].odd"]);
  });
});
