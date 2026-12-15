// The same checks as the snippets crate's Rust tests, so the TypeScript and
// Rust validators agree: the schema is valid 2020-12, every annotated example
// validates against the definition the table names for it, every example flow
// validates against the root definition, and documents parse_template must
// refuse fail the schema.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type DefinitionName, FDL_SCHEMA, isValid, ROOT_DEFINITION, validate, validateSchema } from "@fdl/schema";
import { parseYaml } from "@fdl/yaml";
import { describe, expect, test } from "vitest";

const SNIPPETS = fileURLToPath(new URL("../../../crates/dev/fdl-book-snippets/snippets/", import.meta.url));

/**
 * What each example is. `doc`: the whole block is a `$defs` entry; `map` /
 * `list`: a map or list of them; `keys`: the block's keys, each with its own;
 * `values`: the examples' value form (rows with values), which is not an fdl
 * document and is not checked.
 */
type Shape =
  | { doc: DefinitionName }
  | { map: DefinitionName }
  | { list: DefinitionName }
  | { keys: Record<string, Shape> }
  | "values";

const FLOW: DefinitionName = "RowProcessFlowContractTemplateDoc";
const TX: DefinitionName = "RowTransactionContractTemplateDoc";
const ROW: DefinitionName = "RowContract";
const SIGNATURE: DefinitionName = "RowProcessSignatureTemplateDoc";

const EXAMPLES: Record<string, Shape> = {
  "c1-row-contract": { doc: ROW },
  "c2-row-process-contract": { doc: "RowProcessContract" },
  "c3-row-transaction-contract": { doc: TX },
  "c4-row-process-flow-contract": { doc: FLOW },
  "b1-contract": { doc: ROW },
  "b1-row": "values",
  "b2-contracts": { map: ROW },
  "b3-row-contract": { doc: ROW },
  "b3-transaction": { doc: TX },
  "b3-result": { doc: ROW },
  "b3-project": { doc: TX },
  "b4-transactions": { map: TX },
  "b5-template": { doc: FLOW },
  "intro-flow-template": { doc: FLOW },
  "intro-row": "values",
  "b5-signature-template": { doc: SIGNATURE },
  "sig-flow-template": { doc: FLOW },
  "sig-signature-template": { doc: SIGNATURE },
  "b5-flow": { doc: FLOW },
  "b6-flow": { doc: FLOW },
  "b6-appends": { map: TX },
  "b6-project-stage": { doc: TX },
  "b6-records": { list: "AppendRefusal" },
  "b6-edit-failed": { list: "AppendRefusal" },
  "b6-extend-open": { keys: { flow: { doc: FLOW }, read_bias: { doc: TX } } },
  "b7-rows": "values",
  "b7-open-out": { doc: FLOW },
  "b8-scalars": { keys: { contract: { doc: ROW }, row: "values", sigs: { map: "Sig" } } },
  "b9-meet": { keys: { needs: { map: "Column" }, contract: { doc: ROW }, row: "values" } },
  "b10-renames": { doc: FLOW },
  "b11-lists": { keys: { contract: { doc: ROW }, wider: { doc: ROW }, row: "values" } },
  "b12-template": { doc: FLOW },
  "b12-flow": { doc: FLOW },
  "b12-refused": { map: TX },
  "b12-op-paths": { map: TX },
  "b13-shapes": { keys: { contract: { doc: ROW }, row: "values", sigs: { map: "Sig" }, flow: { doc: FLOW } } },
};

function yamlFiles(dir: string): string[] {
  return readdirSync(join(SNIPPETS, dir))
    .filter((f) => f.endsWith(".yaml"))
    .sort();
}

function readYaml(dir: string, file: string): unknown {
  return parseYaml(readFileSync(join(SNIPPETS, dir, file), "utf8"));
}

const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);

/** Checks `value` against `shape`, pushing each problem; returns the number of documents checked. */
function check(value: unknown, shape: Shape, at: string, problems: string[]): number {
  if (shape === "values") return 0;
  if ("doc" in shape) {
    for (const e of validate(shape.doc, value)) problems.push(`${at}${e.instancePath}: ${e.message}`);
    return 1;
  }
  if ("map" in shape) {
    if (!isObject(value)) {
      problems.push(`${at}: expected a map`);
      return 0;
    }
    return Object.entries(value).reduce((n, [k, v]) => n + check(v, { doc: shape.map }, `${at}.${k}`, problems), 0);
  }
  if ("list" in shape) {
    if (!Array.isArray(value)) {
      problems.push(`${at}: expected a list`);
      return 0;
    }
    return value.reduce((n: number, v, i) => n + check(v, { doc: shape.list }, `${at}[${i}]`, problems), 0);
  }
  const got = isObject(value) ? Object.keys(value).sort() : [];
  const want = Object.keys(shape.keys).sort();
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    problems.push(`${at}: keys ${got}, but the table says ${want}`);
    return 0;
  }
  return Object.entries(shape.keys).reduce(
    (n, [k, s]) => n + check((value as Record<string, unknown>)[k], s, `${at}.${k}`, problems),
    0,
  );
}

describe("the fdl schema", () => {
  test("is a valid JSON Schema 2020-12", () => {
    expect(FDL_SCHEMA.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(validateSchema()).toEqual([]);
  });

  test("every example is in the table, and validates", () => {
    const files = new Set(yamlFiles("examples").map((f) => f.replace(/\.yaml$/, "")));
    const table = new Set(Object.keys(EXAMPLES));
    const problems: string[] = [];
    for (const id of files) if (!table.has(id)) problems.push(`examples/${id}.yaml is not in the table`);
    for (const id of table) if (!files.has(id)) problems.push(`the table names ${id}, which has no file`);
    let n = 0;
    for (const [id, shape] of Object.entries(EXAMPLES)) {
      if (files.has(id)) n += check(readYaml("examples", `${id}.yaml`), shape, id, problems);
    }
    expect(problems).toEqual([]);
    expect(n).toBeGreaterThanOrEqual(50);
  });

  test.each(yamlFiles("flows"))("example flow %s validates against the root definition", (file) => {
    expect(validate(ROOT_DEFINITION, readYaml("flows", file))).toEqual([]);
  });

  test("an f64 limit is an ExtendedNumber: an infinity is one, NaN isn't", () => {
    for (const doc of ["{f64: {min: -.inf, max: .inf}}", "{f64: {max: 4}}"]) {
      expect(isValid("Sig", parseYaml(doc)), doc).toBe(true);
    }
    for (const doc of ["{f64: {min: .nan}}", "{f64: {min: 0, max: .nan}}"]) {
      expect(isValid("Sig", parseYaml(doc)), doc).toBe(false);
    }
  });

  test("no rank 0, for now (burn has no rank-0 tensor): a tensor or tensor_data sig or description has an axis", () => {
    const cases: [DefinitionName, string, boolean][] = [
      ["ValueDescription", "{tensor_data: {dkind: float, dtype: f32, shape: [1]}}", true],
      ["ValueDescription", "{tensor_data: {dkind: float, dtype: f32, shape: []}}", false],
      ["ValueDescription", "{tensor_data: {dkind: float, dtype: f32, shape: [1], x: 1}}", false],
      ["ValueDescription", "{tensor: {dkind: float, dtype: f32, shape: [3, 64]}}", true],
      ["ValueDescription", "{tensor: {dkind: float, dtype: f32, shape: []}}", false],
      ["Sig", "{tensor: {dkind: float, dtype: f32, rank: 1}}", true],
      ["Sig", "{tensor: {dkind: float, dtype: f32, rank: 0}}", false],
      ["Sig", "{tensor: {dkind: float, dtype: f32, shape: []}}", false],
      ["Sig", "{tensor_data: {dkind: int, dtype: u8, rank: 0}}", false],
      ["Sig", "{tensor_data: {dkind: int, dtype: u8, shape: []}}", false],
      ["Sig", "{tensor_data: {dkind: int, dtype: u8, shape: [_]}}", true],
    ];
    for (const [definition, doc, valid] of cases) {
      expect(isValid(definition, parseYaml(doc)), `${definition}: ${doc}`).toBe(valid);
    }
  });

  test("free-form data may hold any FloatNumber, NaN included", () => {
    for (const doc of [".nan", "[.inf, -.inf, .nan]", "{fill: .nan}"]) {
      expect(isValid("ValueNode", parseYaml(doc)), doc).toBe(true);
    }
  });

  test("a path link may be marked ?, a plain scalar in keys and values; out paths in either spelling, in select, take and project", () => {
    for (const doc of [
      "{select: {n?: meta?.note?}, drop: [meta?.scratch?]}",
      "{project: {out.h?: meta?.host}}",
      "select:\n  n?: note?\ndrop:\n  - note?\n",
      "{select: {x.a: w, x.b?: z?}, update: {w: out.y}}",
      "{write: {mask?: m?, meta.seen: t}, update: {image?: out?.y?}}",
      "{select: {x: {a: w, b?: z?}}}",
      "{project: {o: {p: {q?: r?}}}}",
      "{select: {s: sigma}, take: {x: image, h.k?: meta?.k?}, drop: [tmp]}",
      "{take: {h: {k: a.b}}, update: {image: out}}",
    ]) {
      expect(validate(TX, parseYaml(doc)), doc).toEqual([]);
    }
  });

  test("documents parse_template refuses fail the schema", () => {
    const cases: [string, DefinitionName, string][] = [
      ["column with sig and row", "Column", "{type: {sig: unit, row: {columns: {}}}}"],
      ["checks on a row", "ValueType", "{row: {columns: {}}, checks: [{check: finite}]}"],
      ["dotted column name", ROW, "{columns: {a.b: {type: {sig: unit}}}}"],
      ["bad process name", "Op", "{process: Vision.Denoise}"],
      // Integral floats: an integer literal past the bound is refused earlier, by the YAML reader.
      ["u64 limit above 2^53 - 1", "Sig", "{u64: {max: !!float 9007199254740992}}"],
      ["i64 limit below -(2^53 - 1)", "Sig", "{i64: {min: -9007199254740993.0}}"],
      ["carry without project", TX, "{carry: true, drop: [a]}"],
      ["project beside op", TX, "{project: {a: a}, op: {}}"],
      ["project beside take", TX, "{project: {a: a}, take: {x: a}}"],
      ["carry beside take", TX, "{take: {x: a}, carry: true}"],
      ["a mark above a take op path's leaf", TX, "{take: {x?.a: w}}"],
      ["unknown occurs", "Column", "{occurs: sometimes, type: {sig: unit}}"],
      ["unknown key", FLOW, "{stages: [], steps: []}"],
      ["config not a map", "Op", "{process: p, config: 2}"],
      ["unknown definition kind", FLOW, "{$definitions: {flow: {}}}"],
      ["u64 below zero", "Sig", "{u64: {min: -1}}"],
      ["private (unmarked) definition with no value", FLOW, "{$definitions: {sig: {x: {description: d}}}}"],
      ["bound on a config", FLOW, "{$definitions: {config: {k: {value: {a: 1}, bound: {a: 1}}}}}"],
      ["a reference whose name isn't text", FLOW, "{accepts: {$ref: 3}}"],
      ["bare value as a definition", FLOW, "{$definitions: {sig: {x: {tensor: {dkind: float, dtype: f32, rank: 1}}}}}"],
      ["old $param form", FLOW, "{$definitions: {sig: {x: {$param: {description: d}}}}}"],
      ["a signature with stages", SIGNATURE, "{stages: []}"],
      ["f64 limit spelled as text", "Sig", "{f64: {max: inf}}"],
      ["f64 limit a string", "Sig", "{f64: {min: '0'}}"],
      ["tensor with rank and shape", "Sig", "{tensor: {dkind: float, dtype: f32, rank: 2, shape: [_, _]}}"],
      ["tensor with neither rank nor shape", "Sig", "{tensor: {dkind: float, dtype: f32}}"],
      ["negative axis size", "Sig", "{tensor: {dkind: float, dtype: f32, shape: [3, -1]}}"],
      ["named axis", "Sig", "{tensor: {dkind: float, dtype: f32, shape: [3, h, w]}}"],
      ["shape not a list", "Sig", "{tensor_data: {dkind: float, dtype: f32, shape: 3}}"],
      ["a ? in a column name", ROW, "{columns: {a?: {type: {sig: unit}}}}"],
      ["a doubled mark", TX, "{select: {a: b??}}"],
      ["a mark alone", TX, "{drop: [a.?]}"],
      ["a doubled mark on a write target", TX, "{write: {a??: b}}"],
      ["a mark above a project's out leaf", TX, "{project: {a?.b: c}}"],
      ["a mark above an op path's leaf", TX, "{select: {x?.a: w}}"],
      ["a marked namespace key", TX, "{select: {x?: {a: w}}}"],
      ["a nested entry that is no path", TX, "{project: {x: {a: 1}}}"],
      ["an empty constructed namespace", TX, "{select: {x: {}}}"],
      ["a column name that is no identifier", ROW, "{columns: {a-b: {type: {sig: unit}}}}"],
      ["a column named $ref beside another", ROW, "{columns: {$ref: {type: {sig: unit}}, a: {type: {sig: unit}}}}"],
      ["a column name starting with a digit", ROW, "{columns: {1a: {type: {sig: unit}}}}"],
      ["a path link that is no identifier", TX, "{drop: [a.b-c]}"],
      ["a definition name that is no identifier", FLOW, "{$definitions: {sig: {my sig: {value: unit}}}}"],
      ["a reference to no identifier", "ColumnSlot", "{$ref: a b}"],
      ["an unknown dtype", "Sig", "{tensor: {dkind: float, dtype: f23, rank: 1}}"],
      ["a quantized dtype", "Sig", "{tensor_data: {dkind: int, dtype: q8, rank: 1}}"],
      ["an unknown dkind", "Sig", "{tensor: {dkind: uint, dtype: u8, rank: 1}}"],
    ];
    const accepted = cases.filter(([, d, doc]) => isValid(d, parseYaml(doc))).map(([label]) => label);
    expect(accepted).toEqual([]);
  });
});
