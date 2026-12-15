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
  templateUnbound,
  templateValidity,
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

/** template_to_doc, with the paths of its errors, and each as `path code`. */
function expand(
  doc: unknown,
  values: TemplateValues = {},
  env: DefinitionEnv | null = null,
): { out: Doc; paths: string[]; coded: string[]; errs: ReadError[] } {
  const errs: ReadError[] = [];
  const out = templateToDoc(doc, values, errs, env);
  return { out, paths: errs.map((e) => e.path), coded: errs.map((e) => `${e.path} ${e.code}`), errs };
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
    // A private definition, or a name not in the interface, may not be set:
    // refused at the caller's value, `$values.<name>`.
    expect(run({ image: f16 })).toEqual(["$values.image"]);
    expect(run({ note: { type: { sig: "string" } } })).toEqual(["$values.note"]);
    expect(run({ nope: {} })).toEqual(["$values.nope"]);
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
    // A caller's value that misses the bound is refused at the value, naming the bound.
    const misfit = expand(bounded, { gain: { f64: { max: 20 } } });
    expect(misfit.coded).toEqual(["$values.gain outside_bound"]);
    expect(misfit.errs[0]?.related).toEqual(["$definitions.sig.gain.bound"]);
    // The default that misses it is refused at its definition.
    bounded.$definitions.sig.gain.value = { f64: { max: 20 } };
    expect(expand(bounded).coded).toEqual(["$definitions.sig.gain outside_bound"]);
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
    expect(expand(attention(), { heads: f32(["_", 8]) }).paths).toEqual(["$values.heads"]);
    expect(expand(attention(), { heads: { tensor: { dkind: "float", dtype: "f16", rank: 3 } } }).paths).toEqual([
      "$values.heads",
    ]);
  });

  test("a bound with a fixed axis refuses a value that leaves it open", () => {
    const t = attention();
    t.$definitions.sig.heads.bound = f32(["_", 8, "_"]);
    t.$definitions.sig.heads.value = f32(["_", 8, 64]);
    expect(expand(t).paths).toEqual([]);
    expect(expand(t, { heads: f32(["_", "_", 64]) }).paths).toEqual(["$values.heads"]);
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
    expect(templateInterface(example("b12-template"))?.map((e) => [e.kind, e.name])).toEqual([
      ["sig", "image"],
      ["sig", "mask"],
    ]);
    // A default may refer to another definition; it is listed as written.
    expect(templateInterface(example("sig-flow-template"))?.[0]?.value).toEqual({ $ref: "scoring_default" });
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
    expect(i?.map((e) => e.name)).toEqual(["feature", "gain"]);
    expect(i?.[0]?.value).toBeUndefined();
    expect(i?.[1]?.bound).toEqual({ f64: { min: 0 } });
    expect(templateUnbound(t)?.map((e) => e.name)).toEqual(["feature"]);
    expect(templateInterface("not a template")).toEqual([]);
  });

  test("interface, unbound and template_signature refuse an invalid template, with its validity problems", () => {
    // A public name defined in two groups: the template is invalid, so it has no interface to list.
    const t = parseYaml("$definitions: {sig: {x: {public: true}}, config: {x: {public: true, value: {}}}}");
    for (const query of [templateInterface, templateUnbound, templateSignature]) {
      const errs: ReadError[] = [];
      expect(query(t, errs)).toBeNull();
      expect(errs.map((e) => `${e.path} ${e.code}`)).toEqual(["$definitions duplicate_definition"]);
      expect(errs).toEqual(templateValidity(t));
    }
    // A template valid only with its environment is valid with it.
    const free = parseYaml("$definitions: {sig: {s: {public: true, value: {$ref: img}}}}");
    expect(templateInterface(free)).toBeNull();
    expect(templateInterface(free, [], { defs: { img: { kind: "sig", value: "f64" } } })?.map((e) => e.name)).toEqual([
      "s",
    ]);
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
    expect(expand(t).paths).toEqual(["$definitions.sig.spare.value.$ref"]);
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
    expect(expand(parseYaml("accepts: {columns: {}}"), { nope: 1 }).paths).toEqual(["$values.nope"]);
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

  test("a caller's value of the wrong kind is refused at the value", () => {
    expect(oneDef("sig", {}, { x: 7 })).toEqual(["$values.x"]);
    expect(oneDef("sig", {}, { x: tensor("float", "f32", 3) })).toEqual([]);
  });

  test("a config definition's value must be a config", () => {
    expect(oneDef("config", { value: 2 })).toEqual(["$definitions.config.x.value"]);
    expect(oneDef("config", { value: { a: [1, "b"] } })).toEqual([]);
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

describe("templateValidity: template validity alone, an unbound definition no problem", () => {
  const paths = (t: unknown, env: DefinitionEnv | null = null) => templateValidity(t, env).map((e) => e.path);

  test("a template with unbound definitions is valid, though it can't yet become a document", () => {
    const t = parseYaml(
      "{$definitions: {sig: {s: {public: true}}}, accepts: {columns: {x: {type: {sig: {$ref: s}}}}}}",
    );
    expect(paths(t)).toEqual([]);
    expect(expand(t).paths).toEqual(["$definitions.sig.s"]);
  });

  test("every other problem of template_to_doc's is a validity problem, at the same path", () => {
    const t = parseYaml(
      "{$definitions: {sig: {a: {value: {$ref: b}}, b: {value: {$ref: a}}, u: {public: true}}, type: {t: {value: {sig: {$ref: missing}}}}}}",
    );
    expect(paths(t).sort()).toEqual(["$definitions.sig.a", "$definitions.sig.b", "$definitions.type.t.value.sig.$ref"]);
    expect(paths(example("b5-template"))).toEqual([]);
  });

  test("an environment makes a free reference valid, and its entries are reported at $env[d]", () => {
    const t = parseYaml("{accepts: {columns: {x: {type: {sig: {$ref: img}}}}}}");
    expect(paths(t)).toEqual(["accepts.columns.x.type.sig.$ref"]);
    expect(paths(t, { defs: { img: { kind: "sig", value: "f64" } } })).toEqual([]);
    expect(paths(t, { defs: { img: { kind: "sig", value: { $ref: "img" } } } })).toEqual(["$env[0].img"]);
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
    expect(expand(uses("image"), { image: f16 }, env({ image: { kind: "sig", value: f32 } })).paths).toEqual([
      "$values.image",
    ]);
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

  test("a config entry is checked as a config", () => {
    const t = parseYaml("stages: [{op: {process: p, config: {$ref: k}}}]");
    expect(expand(t, {}, env({ k: { kind: "config", value: 2 } })).paths).toEqual(["$env[0].k"]);
    expect(expand(t, {}, env({ k: { kind: "config", value: { n: 1 } } })).paths).toEqual([]);
  });

  test("an entry of no definition kind is refused, at its level", () => {
    const outer = env({ odd: { kind: "process" as never, value: 1 } });
    expect(expand(parseYaml("accepts: {columns: {}}"), {}, env({}, outer)).paths).toEqual(["$env[1].odd"]);
  });
});

describe("a caller's values: plain documents of their kind, read before substitution", () => {
  test("a value of the wrong kind is refused at the value, and not substituted", () => {
    // b5's smoothing is a config: a config is a map.
    const { out, paths } = expand(example("b5-template"), { smoothing: 2 });
    expect(paths).toEqual(["$values.smoothing"]);
    expect(out.stages[0].op.config).toBeNull();
    const sig = expand(
      parseYaml("$definitions: {sig: {s: {public: true}}}\naccepts: {columns: {x: {type: {sig: {$ref: s}}}}}"),
      {
        s: { tensor: { dkind: "float", rank: 3 } },
      },
    );
    expect(sig.paths).toEqual(["$values.s.tensor.dtype"]);
    // Refused, not unbound: one problem.
    expect(sig.out.accepts.columns.x.type.sig).toBeNull();
  });

  test("a reference in a caller's value is refused at the value; the template's names are not the caller's", () => {
    // sig-flow-template's scoring is public, and norm a private config beside it.
    const t = example("sig-flow-template");
    expect(expand(t, { scoring: { $ref: "norm" } }).paths).toEqual(["$values.scoring.$ref"]);
    expect(expand(t, { scoring: { $ref: "scoring_default" } }).paths).toEqual(["$values.scoring.$ref"]);
    expect(expand(t, { scoring: { method: "max" } }).paths).toEqual([]);
    // Wherever a slot stands in the value.
    const typed = parseYaml("$definitions: {sig: {s: {value: f64}}, type: {t: {public: true}}}");
    expect(expand(typed, { t: { sig: { $ref: "s" } } }).paths).toEqual(["$values.t.sig.$ref"]);
    expect(expand(typed, { t: { list: { of: { $ref: "s" } } } }).paths).toEqual(["$values.t.list.of.$ref"]);
  });

  test("a caller's value holds no definitions", () => {
    const t = parseYaml("$definitions: {row: {r: {public: true}}}\naccepts: {$ref: r}");
    const r = { $definitions: { sig: { s: { value: "f64" } } }, columns: { x: { type: { sig: "f64" } } } };
    expect(expand(t, { r }).paths).toEqual(["$values.r.$definitions"]);
  });

  test("a refused value is reported once, where the caller wrote it, not where a definition uses it", () => {
    // b12's private row bundle refers to image: it gives nothing there, and bundle is not read again.
    const { paths } = expand(example("b12-template"), { image: { tensor: { dkind: "float", rank: 3 } } });
    expect(paths).toEqual(["$values.image.tensor.dtype"]);
    // So does a reference to a definition that is unbound, or defined twice.
    const unbound = parseYaml(
      "$definitions: {sig: {s: {public: true}}, row: {r: {value: {columns: {x: {type: {sig: {$ref: s}}}}}}}}",
    );
    expect(expand(unbound).paths).toEqual(["$definitions.sig.s"]);
    expect(templateValidity(unbound)).toEqual([]);
    const twice = parseYaml(
      "$definitions: {sig: {s: {value: f64}}, config: {s: {value: {}}}, row: {r: {value: {columns: {x: {type: {sig: {$ref: s}}}}}}}}",
    );
    expect(expand(twice).paths).toEqual(["$definitions"]);
  });

  test("a caller's config keeps the documents' escape: $$ref is a literal $ref key", () => {
    const { out, paths } = expand(example("b5-template"), { smoothing: { $$ref: "kernel", sigma: 2 } });
    expect(paths).toEqual([]);
    expect(out.stages[0].op.config).toEqual({ $ref: "kernel", sigma: 2 });
  });
});

describe("a name defined in several groups of one block", () => {
  test("one problem, at the block, listing every definition in the canonical group order", () => {
    const t = parseYaml("$definitions: {config: {x: {value: {}}}, sig: {x: {value: f64}}, row: {x: {value: {}}}}");
    const errs: ReadError[] = [];
    templateToDoc(t, {}, errs);
    expect(errs.map((e) => e.path)).toEqual(["$definitions"]);
    expect(errs[0]?.message).toContain("$definitions.sig.x, $definitions.row.x, $definitions.config.x");
  });

  test("in a nested block too; a reference to the name gives nothing more, and other names are unharmed", () => {
    const t: Doc = parseYaml(`
stages:
  - $definitions: {sig: {x: {value: f64}, y: {value: bool}}, type: {x: {value: {sig: f64}}}}
    op: {accepts: {columns: {a: {type: {sig: {$ref: x}}}, b: {type: {sig: {$ref: y}}}}}}
`);
    const { out, paths } = expand(t);
    expect(paths).toEqual(["stages[0].$definitions"]);
    expect(out.stages[0].op.accepts.columns.b.type.sig).toBe("bool");
    // From a slot of either kind, or of neither.
    t.stages[0].op.accepts.columns.c = { type: { $ref: "x" } };
    t.stages[0].op.config = { $ref: "x" };
    expect(expand(t).paths).toEqual(["stages[0].$definitions"]);
  });

  test("each definition is still checked as its own kind", () => {
    const t = parseYaml("$definitions: {sig: {x: {value: 7}}, config: {x: {value: {}}}}");
    expect(expand(t).paths).toEqual(["$definitions", "$definitions.sig.x.value"]);
  });

  test("the interface lists in the canonical group order, not the written one", () => {
    const t = parseYaml(`
$definitions:
  config: {c: {public: true, value: {}}}
  row: {r: {public: true, value: {columns: {}}}}
  sig: {s: {public: true, value: f64}, s2: {public: true, value: bool}}
`);
    expect(templateInterface(t)?.map((e) => e.name)).toEqual(["s", "s2", "r", "c"]);
  });
});

describe("where a problem is reported", () => {
  test("a problem inside a definition's value is at its real path, through the value", () => {
    const t = parseYaml(
      "$definitions: {type: {t: {value: {sig: {$ref: missing}}}}}\naccepts: {columns: {x: {type: {$ref: t}}}}",
    );
    // Reached from accepts and checked where it is defined: one problem, at the node.
    expect(expand(t).paths).toEqual(["$definitions.type.t.value.sig.$ref"]);
    const bad = parseYaml("$definitions: {row: {r: {value: {columns: {a: {occurs: sometimes, type: {sig: f64}}}}}}}");
    expect(expand(bad).paths).toEqual(["$definitions.row.r.value.columns.a.occurs"]);
  });

  test("{$ref: 3} is a reference with a bad name: one problem, at its $ref", () => {
    const t = parseYaml("accepts: {columns: {x: {$ref: 3}}}");
    expect(expand(t).paths).toEqual(["accepts.columns.x.$ref"]);
    expect(expand(parseYaml("$definitions: {sig: {s: {value: {$ref: [s]}}}}")).paths).toEqual([
      "$definitions.sig.s.value.$ref",
    ]);
    // A map with $ref and another key is no reference: $ref is an unknown key of the value.
    // An invalid template has no signature: its problems instead.
    const errs: ReadError[] = [];
    expect(templateSignature(parseYaml("accepts: {$ref: 3}\nstages: []"), errs)).toBeNull();
    expect(errs.map((e) => `${e.path} ${e.code}`)).toEqual(["accepts.$ref wrong_kind"]);
  });

  test("a definition written as a bare value: one problem, at the definition, with the fix", () => {
    const t = parseYaml("$definitions: {sig: {x: {tensor: {dkind: float, dtype: f32, rank: 1}}}}");
    const errs: ReadError[] = [];
    templateToDoc(t, {}, errs);
    expect(errs.map((e) => e.path)).toEqual(["$definitions.sig.x"]);
    expect(errs[0]?.message).toContain("a definition is a record; to give it a value, write `x: {value: …}`");
    // A bare sig, and a bare value used by a reference: still one problem.
    const used = parseYaml("$definitions: {sig: {x: f64}}\naccepts: {columns: {a: {type: {sig: {$ref: x}}}}}");
    expect(expand(used).paths).toEqual(["$definitions.sig.x"]);
  });

  test("a record with an unknown key beside its own: each unknown key at its path", () => {
    const t = parseYaml("$definitions: {sig: {x: {value: f64, tensor: {}, kind: 1}}}");
    expect(expand(t).paths).toEqual(["$definitions.sig.x.tensor", "$definitions.sig.x.kind"]);
    // An empty record is a record: a private one with no value.
    expect(expand(parseYaml("$definitions: {sig: {x: {}}}")).paths).toEqual(["$definitions.sig.x"]);
  });
});

describe("checking around a failed value", () => {
  test("a reference to a refused caller's value adds no problem; the rest of the definition is still checked", () => {
    // b12's private row bundle refers to image: a bad image and a typo in bundle are two problems, one each.
    const t = example("b12-template");
    t.$definitions.row.bundle.value.columns.mask.tpye = t.$definitions.row.bundle.value.columns.mask.type;
    delete t.$definitions.row.bundle.value.columns.mask.type;
    const { coded } = expand(t, { image: { tensor: { dkind: "float", rank: 3 } } });
    expect(coded.sort()).toEqual([
      "$definitions.row.bundle.value.columns.mask missing_field",
      "$definitions.row.bundle.value.columns.mask.tpye unknown_key",
      "$values.image.tensor.dtype missing_field",
    ]);
  });

  test("so does one to an unbound, unresolved or doubly defined name, beside an independent problem", () => {
    // u is unbound, d defined twice (only when it is the one used), and y's occurs a typo.
    const row = (sig: string) =>
      parseYaml(`
$definitions:
  sig: {u: {public: true}, d: {value: f64}}
  config: {${sig === "d" ? "d" : "c"}: {value: {}}}
  row: {r: {value: {columns: {x: {type: {sig: {$ref: ${sig}}}}, y: {occurs: sometimes, type: {sig: f64}}}}}}
`);
    const occurs = "$definitions.row.r.value.columns.y.occurs unknown_variant";
    expect(templateValidity(row("u")).map((e) => `${e.path} ${e.code}`)).toEqual([occurs]);
    expect(expand(row("u")).coded.sort()).toEqual([occurs, "$definitions.sig.u unbound"]);
    const validity = (t: unknown) =>
      templateValidity(t)
        .map((e) => `${e.path} ${e.code}`)
        .sort();
    expect(validity(row("nowhere"))).toEqual([
      "$definitions.row.r.value.columns.x.type.sig.$ref unresolved_reference",
      occurs,
    ]);
    expect(validity(row("d"))).toEqual(["$definitions duplicate_definition", occurs]);
  });

  test("a definition whose own value is refused is a failed value: a reference to it reports nothing more", () => {
    const t = parseYaml(`
$definitions:
  sig: {s: {value: {tensor: {dkind: float, dtype: zz, rank: 1}}}}
  type: {t: {value: {sig: {$ref: s}, checks: 3}}}
accepts: {columns: {a: {type: {$ref: t}}}}
`);
    expect(expand(t).coded).toEqual([
      "$definitions.sig.s.value.tensor.dtype unknown_dtype",
      "$definitions.type.t.value.checks wrong_kind",
    ]);
  });
});

describe("definition records", () => {
  test("a record's description is text and its public mark a boolean; the definition still stands", () => {
    const t = parseYaml(
      "$definitions: {sig: {s: {value: f64, description: 3, public: yes}}}\naccepts: {columns: {x: {type: {sig: {$ref: s}}}}}",
    );
    expect(templateValidity(t).map((e) => `${e.path} ${e.code}`)).toEqual([
      "$definitions.sig.s.description wrong_kind",
      "$definitions.sig.s.public wrong_kind",
    ]);
  });
});

describe("check configs", () => {
  test("a check's config is a config slot, a leaf's and a list's alike", () => {
    const t = parseYaml(`
$definitions:
  config: {lim: {value: {lo: 0}}}
accepts:
  columns:
    x: {type: {sig: f64, checks: [{check: in_range, config: {$ref: lim}}]}}
    l: {type: {list: {of: {sig: f64}, checks: [{check: sorted, config: {$ref: lim}}]}}}
`);
    const { out, coded } = expand(t);
    expect(coded).toEqual([]);
    expect(out.accepts.columns.x.type.checks[0].config).toEqual({ lo: 0 });
    expect(out.accepts.columns.l.type.list.checks[0].config).toEqual({ lo: 0 });
    const bad = parseYaml(
      "accepts: {columns: {l: {type: {list: {of: {sig: f64}, checks: [{check: c, config: {$ref: nope}}]}}}}}",
    );
    expect(expand(bad).coded).toEqual(["accepts.columns.l.type.list.checks[0].config.$ref unresolved_reference"]);
  });
});

describe("problem codes and related paths", () => {
  const coded = (t: string, values: TemplateValues = {}) => expand(parseYaml(t), values).coded;

  test("names: unresolved, of another kind, not in the interface, private", () => {
    expect(coded("accepts: {columns: {x: {type: {sig: {$ref: s}}}}}")).toEqual([
      "accepts.columns.x.type.sig.$ref unresolved_reference",
    ]);
    expect(coded("$definitions: {row: {s: {value: {}}}}\naccepts: {columns: {x: {type: {sig: {$ref: s}}}}}")).toEqual([
      "accepts.columns.x.type.sig.$ref reference_kind_mismatch",
    ]);
    const t = "$definitions: {sig: {p: {public: true, value: f64}, q: {value: f64}}}";
    expect(coded(t, { nope: "f64", q: "f64" })).toEqual(["$values.nope not_in_interface", "$values.q not_public"]);
  });

  test("definitions: bare, unknown key, misplaced key, missing value, unbound, bad name", () => {
    expect(coded("$definitions: {sig: {x: f64}}")).toEqual(["$definitions.sig.x bare_definition"]);
    expect(coded("$definitions: {sig: {x: {value: f64, kind: 1}}}")).toEqual(["$definitions.sig.x.kind unknown_key"]);
    expect(coded("$definitions: {config: {x: {value: {}, bound: {}}}}")).toEqual([
      "$definitions.config.x.bound misplaced_key",
    ]);
    expect(coded("$definitions: {sig: {x: {}}}")).toEqual(["$definitions.sig.x missing_field"]);
    expect(coded("$definitions: {sig: {x: {public: true}}}")).toEqual(["$definitions.sig.x unbound"]);
    expect(coded("$definitions: {sig: {1x: {value: f64}}}")).toEqual(["$definitions.sig.1x bad_name"]);
    expect(coded("$definitions: {flow: {}}")).toEqual(["$definitions.flow unknown_key"]);
  });

  test("a block or a group that isn't a map is refused, as the schema refuses it", () => {
    expect(coded("$definitions: 3")).toEqual(["$definitions wrong_kind"]);
    expect(coded("$definitions:\naccepts: {columns: {}}")).toEqual(["$definitions wrong_kind"]);
    expect(coded("$definitions: {sig: [x]}")).toEqual(["$definitions.sig wrong_kind"]);
  });

  test("a bound is checked whether its definition has a value or not", () => {
    expect(templateValidity(parseYaml("$definitions: {sig: {x: {public: true, bound: 7}}}"))).toMatchObject([
      { path: "$definitions.sig.x.bound", code: "wrong_kind" },
    ]);
  });

  test("a name defined twice lists every definition; a cycle names its other definitions", () => {
    const twice = expand(parseYaml("$definitions: {config: {x: {value: {}}}, sig: {x: {value: f64}}}"));
    expect(twice.errs).toMatchObject([
      { path: "$definitions", code: "duplicate_definition", related: ["$definitions.sig.x", "$definitions.config.x"] },
    ]);
    const cycle = expand(
      parseYaml("$definitions: {sig: {a: {value: {$ref: b}}, b: {value: {$ref: c}}, c: {value: {$ref: a}}}}"),
    );
    expect(cycle.errs.map((e) => [e.path, e.code, e.related])).toEqual([
      ["$definitions.sig.a", "depends_on_itself", ["$definitions.sig.b", "$definitions.sig.c"]],
      ["$definitions.sig.b", "depends_on_itself", ["$definitions.sig.c", "$definitions.sig.a"]],
      ["$definitions.sig.c", "depends_on_itself", ["$definitions.sig.a", "$definitions.sig.b"]],
    ]);
    // A definition that only uses a cycle is not on it: it reports nothing.
    const user = expand(parseYaml("$definitions: {sig: {a: {value: {$ref: a}}, u: {value: {$ref: a}}}}"));
    expect(user.errs.map((e) => [e.path, e.code, e.related])).toEqual([
      ["$definitions.sig.a", "depends_on_itself", undefined],
    ]);
  });

  test("a caller's value holds no definitions, whatever its kind: refused at the key, the rest still read", () => {
    const t = parseYaml(
      "$definitions: {sig: {s: {public: true}}, config: {c: {public: true}}}\naccepts: {columns: {x: {type: {sig: {$ref: s}}}}}",
    );
    const block = { sig: { y: { value: "f64" } } };
    expect(
      expand(t, { s: { $definitions: block, tensor: { dkind: "float", dtype: "f32", rank: 1 } }, c: {} }).coded,
    ).toEqual(["$values.s.$definitions definitions_in_caller_value"]);
    expect(
      expand(t, { s: { $definitions: block, tensor: { dkind: "float", rank: 1 } }, c: { $definitions: {} } }).coded,
    ).toEqual([
      "$values.s.$definitions definitions_in_caller_value",
      "$values.s.tensor.dtype missing_field",
      "$values.c.$definitions definitions_in_caller_value",
    ]);
    expect(expand(t, { s: { $ref: "s" }, c: {} }).coded).toEqual(["$values.s.$ref reference_in_caller_value"]);
  });

  test("an environment entry that isn't {kind, value}", () => {
    const t = parseYaml("accepts: {columns: {}}");
    const env = (entry: unknown): DefinitionEnv => ({ defs: { e: entry as never } });
    expect(expand(t, {}, env(3)).coded).toEqual(["$env[0].e wrong_kind"]);
    expect(expand(t, {}, env({ kind: "sig" })).coded).toEqual(["$env[0].e missing_field"]);
    expect(expand(t, {}, env({ kind: "flow", value: 1 })).coded).toEqual(["$env[0].e unknown_variant"]);
  });
});

describe("template_to_doc gives a document", () => {
  test("a body malformed outside any definition makes the template invalid: its form's problems, at their paths", () => {
    const errs: ReadError[] = [];
    templateToDoc(
      parseYaml("{accepts: {columns: {x: {type: {sig: f64}}}}, stagse: [], stages: [{op: {proc: p}}]}"),
      {},
      errs,
    );
    expect(errs.map((e) => `${e.path} ${e.code}`)).toEqual(["stagse unknown_key", "stages[0].op.proc unknown_key"]);
  });

  test("a field rule the body breaks is doc_to_ir's: the document is given, and doc_to_ir refuses it", () => {
    const errs: ReadError[] = [];
    const out = templateToDoc(parseYaml('{label: "two\\nlines", stages: [{op: {config: {k: 1}}}]}'), {}, errs);
    expect(errs).toEqual([]);
    const read: ReadError[] = [];
    readFlow(out, "", read);
    expect(read.map((e) => `${e.path} ${e.code}`)).toEqual(["label not_one_line", "stages[0].op.config misplaced_key"]);
  });

  test("a body is checked only when the template is otherwise valid: its problems are the template's", () => {
    const errs: ReadError[] = [];
    templateToDoc(parseYaml("{accepts: {$ref: nope}, stagse: []}"), {}, errs);
    expect(errs.map((e) => `${e.path} ${e.code}`)).toEqual(["accepts.$ref unresolved_reference"]);
  });
});
