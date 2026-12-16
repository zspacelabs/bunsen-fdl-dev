// The same checks as the snippets crate's Rust tests, so the TypeScript and
// Rust validators agree: both schemas are valid 2020-12, every annotated
// example validates against the definition the table names for it, every
// example flow validates against the contract schema's root, and documents a
// stage must refuse fail its schema.
import {
  CONTRACT_SCHEMA,
  isValid,
  ROOT_DEFINITIONS,
  type SchemaName,
  TEMPLATE_SCHEMA,
  validate,
  validateSchema,
} from "@fdl/schema";
import { parseYaml } from "@fdl/yaml";
import { describe, expect, test } from "vitest";
import {
  check,
  type Def,
  exampleDocuments,
  FLOW,
  FLOW_DOC,
  ROW,
  ROW_DOC,
  readSnippet,
  SIG,
  SIG_DOC,
  SIGNATURE,
  TX,
  TX_DOC,
  valid,
  yamlFiles,
} from "./snippets.js";

const COLUMN: Def = ["template", "ColumnContractTemplateDoc"];
const OP: Def = ["template", "RowTransactionOpTemplateDoc"];
const VALUE_TYPE: Def = ["template", "ValueTypeTemplateDoc"];
const COLUMN_DOC: Def = ["contract", "ColumnContractDoc"];
const OP_DOC: Def = ["contract", "RowTransactionOpDoc"];
const VALUE_TYPE_DOC: Def = ["contract", "ValueTypeDoc"];
const SIGNATURE_DOC: Def = ["contract", "RowProcessSignatureDoc"];

describe("fdl's two schemas", () => {
  test.each(["template", "contract"] as SchemaName[])("the %s schema is a valid JSON Schema 2020-12", (s) => {
    const schema = s === "template" ? TEMPLATE_SCHEMA : CONTRACT_SCHEMA;
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.$id).toBe(`urn:fdl:schema:fdl-${s}.schema.yaml`);
    expect(validateSchema(s)).toEqual([]);
  });

  test("every example is in the table, and validates", () => {
    const { docs, problems } = exampleDocuments();
    for (const [at, def, value] of docs) {
      for (const e of check(def, value)) problems.push(`${at}${e.instancePath}: ${e.message}`);
    }
    expect(problems).toEqual([]);
    expect(docs.length).toBeGreaterThanOrEqual(50);
  });

  test.each(yamlFiles("flows"))("example flow %s validates against the contract schema's root", (file) => {
    expect(validate("contract", ROOT_DEFINITIONS.contract, readSnippet("flows", file))).toEqual([]);
  });

  test("an f64 limit is an ExtendedNumber, by a field rule: NaN is a form's FloatNumber, no contract's limit", () => {
    for (const doc of ["{f64: {min: -.inf, max: .inf}}", "{f64: {max: 4}}"]) {
      expect(valid(SIG, parseYaml(doc)), doc).toBe(true);
      expect(valid(SIG_DOC, parseYaml(doc)), doc).toBe(true);
    }
    for (const doc of ["{f64: {min: .nan}}", "{f64: {min: 0, max: .nan}}"]) {
      expect(valid(SIG, parseYaml(doc)), doc).toBe(true);
      expect(valid(SIG_DOC, parseYaml(doc)), doc).toBe(false);
    }
  });

  test("no rank 0, for now (burn has no rank-0 tensor): a tensor or tensor_data sig or description has an axis", () => {
    const description: Def = ["contract", "ValueDescriptionDoc"];
    const cases: [Def, string, boolean][] = [
      [description, "{tensor_data: {dkind: float, dtype: f32, shape: [1]}}", true],
      [description, "{tensor_data: {dkind: float, dtype: f32, shape: []}}", false],
      [description, "{tensor_data: {dkind: float, dtype: f32, shape: [1], x: 1}}", false],
      [description, "{tensor: {dkind: float, dtype: f32, shape: [3, 64]}}", true],
      [description, "{tensor: {dkind: float, dtype: f32, shape: []}}", false],
      [description, "{tensor: {dkind: int, dtype: f32, shape: [3]}}", false],
      [SIG, "{tensor: {dkind: float, dtype: f32, rank: 1}}", true],
      [SIG, "{tensor: {dkind: float, dtype: f32, rank: 0}}", false],
      [SIG, "{tensor: {dkind: float, dtype: f32, shape: []}}", false],
      [SIG, "{tensor_data: {dkind: int, dtype: u8, rank: 0}}", false],
      [SIG, "{tensor_data: {dkind: int, dtype: u8, shape: []}}", false],
      [SIG, "{tensor_data: {dkind: int, dtype: u8, shape: [_]}}", true],
    ];
    for (const [def, doc, ok] of cases) {
      expect(valid(def, parseYaml(doc)), `${def[1]}: ${doc}`).toBe(ok);
      if (def === SIG) expect(valid(SIG_DOC, parseYaml(doc)), `SigDoc: ${doc}`).toBe(ok);
    }
  });

  test("free-form data may hold any FloatNumber, NaN included", () => {
    for (const doc of [".nan", "[.inf, -.inf, .nan]", "{fill: .nan}"]) {
      expect(isValid("template", "ValueNode", parseYaml(doc)), doc).toBe(true);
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
      expect(check(TX_DOC, parseYaml(doc)), doc).toEqual([]);
    }
  });

  test("a template, valid in form, is no resolved document: the contract schema refuses its slots and definitions", () => {
    for (const doc of [
      "{accepts: {columns: {x: {$ref: x}}}}",
      "{accepts: {columns: {x: {type: {$ref: t}}}}}",
      "{accepts: {columns: {x: {type: {sig: {$ref: s}}}}}}",
      "{accepts: {$ref: r}}",
      "{$definitions: {sig: {s: {value: unit}}}}",
      "{stages: [{$definitions: {sig: {s: {value: unit}}}}]}",
      "{accepts: {$definitions: {sig: {s: {value: unit}}}}}",
    ]) {
      expect(valid(FLOW, parseYaml(doc)), doc).toBe(true);
      expect(valid(FLOW_DOC, parseYaml(doc)), doc).toBe(false);
    }
  });

  test("documents a stage refuses fail its schema: form both schemas, a field rule the contract schema alone", () => {
    // [label, template entry, contract entry, document, refused by]
    const cases: [string, Def, Def, string, "form" | "field rule"][] = [
      ["column with sig and row", COLUMN, COLUMN_DOC, "{type: {sig: unit, row: {columns: {}}}}", "field rule"],
      ["checks on a row", VALUE_TYPE, VALUE_TYPE_DOC, "{row: {columns: {}}, checks: [{check: finite}]}", "field rule"],
      ["a type with none of sig, row and list", VALUE_TYPE, VALUE_TYPE_DOC, "{checks: []}", "form"],
      ["dotted column name", ROW, ROW_DOC, "{columns: {a.b: {type: {sig: unit}}}}", "form"],
      ["bad process name", OP, OP_DOC, "{process: Vision.Denoise}", "form"],
      ["config without process", OP, OP_DOC, "{config: {a: 1}}", "field rule"],
      // Integral floats: an integer literal past the bound is refused earlier, by the YAML reader.
      ["u64 limit above 2^53 - 1", SIG, SIG_DOC, "{u64: {max: !!float 9007199254740992}}", "form"],
      ["i64 limit below -(2^53 - 1)", SIG, SIG_DOC, "{i64: {min: -9007199254740993.0}}", "form"],
      ["a rank past 2^53 - 1", SIG, SIG_DOC, "{tensor: {dkind: float, dtype: f32, rank: 1e20}}", "form"],
      ["carry without project", TX, TX_DOC, "{carry: true, drop: [a]}", "field rule"],
      ["project beside op", TX, TX_DOC, "{project: {a: a}, op: {}}", "field rule"],
      ["project beside take", TX, TX_DOC, "{project: {a: a}, take: {x: a}}", "field rule"],
      ["carry beside take", TX, TX_DOC, "{take: {x: a}, carry: true}", "field rule"],
      ["a path dropped twice", TX, TX_DOC, "{drop: [a, a]}", "field rule"],
      ["a mark above a take op path's leaf", TX, TX_DOC, "{take: {x?.a: w}}", "field rule"],
      ["a label on two lines", FLOW, FLOW_DOC, '{label: "a\\nb"}', "field rule"],
      ["unknown occurs", COLUMN, COLUMN_DOC, "{occurs: sometimes, type: {sig: unit}}", "form"],
      ["unknown key", FLOW, FLOW_DOC, "{stages: [], steps: []}", "form"],
      ["config not a map", OP, OP_DOC, "{process: p, config: 2}", "form"],
      ["unknown definition kind", FLOW, FLOW_DOC, "{$definitions: {flow: {}}}", "form"],
      ["u64 below zero", SIG, SIG_DOC, "{u64: {min: -1}}", "form"],
      ["a reference whose name isn't text", FLOW, FLOW_DOC, "{accepts: {$ref: 3}}", "form"],
      [
        "bare value as a definition",
        FLOW,
        FLOW_DOC,
        "{$definitions: {sig: {x: {tensor: {dkind: float, dtype: f32, rank: 1}}}}}",
        "form",
      ],
      ["old $param form", FLOW, FLOW_DOC, "{$definitions: {sig: {x: {$param: {description: d}}}}}", "form"],
      ["a signature with stages", SIGNATURE, SIGNATURE_DOC, "{stages: []}", "form"],
      ["f64 limit spelled as text", SIG, SIG_DOC, "{f64: {max: inf}}", "form"],
      ["f64 limit a string", SIG, SIG_DOC, "{f64: {min: '0'}}", "form"],
      ["a NaN limit", SIG, SIG_DOC, "{f64: {min: .nan}}", "field rule"],
      [
        "tensor with rank and shape",
        SIG,
        SIG_DOC,
        "{tensor: {dkind: float, dtype: f32, rank: 2, shape: [_, _]}}",
        "field rule",
      ],
      ["tensor with neither rank nor shape", SIG, SIG_DOC, "{tensor: {dkind: float, dtype: f32}}", "form"],
      ["negative axis size", SIG, SIG_DOC, "{tensor: {dkind: float, dtype: f32, shape: [3, -1]}}", "form"],
      ["named axis", SIG, SIG_DOC, "{tensor: {dkind: float, dtype: f32, shape: [3, h, w]}}", "form"],
      ["shape not a list", SIG, SIG_DOC, "{tensor_data: {dkind: float, dtype: f32, shape: 3}}", "form"],
      ["a ? in a column name", ROW, ROW_DOC, "{columns: {a?: {type: {sig: unit}}}}", "form"],
      ["a doubled mark", TX, TX_DOC, "{select: {a: b??}}", "form"],
      ["a mark alone", TX, TX_DOC, "{drop: [a.?]}", "form"],
      ["a doubled mark on a write target", TX, TX_DOC, "{write: {a??: b}}", "form"],
      ["a mark above a project's out leaf", TX, TX_DOC, "{project: {a?.b: c}}", "field rule"],
      ["a mark above an op path's leaf", TX, TX_DOC, "{select: {x?.a: w}}", "field rule"],
      ["a marked namespace key", TX, TX_DOC, "{select: {x?: {a: w}}}", "field rule"],
      ["a nested entry that is no path", TX, TX_DOC, "{project: {x: {a: 1}}}", "form"],
      ["an empty constructed namespace", TX, TX_DOC, "{select: {x: {}}}", "field rule"],
      ["a column name that is no identifier", ROW, ROW_DOC, "{columns: {a-b: {type: {sig: unit}}}}", "form"],
      [
        "a column named $ref beside another",
        ROW,
        ROW_DOC,
        "{columns: {$ref: {type: {sig: unit}}, a: {type: {sig: unit}}}}",
        "form",
      ],
      ["a column name starting with a digit", ROW, ROW_DOC, "{columns: {1a: {type: {sig: unit}}}}", "form"],
      ["a path link that is no identifier", TX, TX_DOC, "{drop: [a.b-c]}", "form"],
      [
        "a definition name that is no identifier",
        FLOW,
        FLOW_DOC,
        "{$definitions: {sig: {my sig: {value: unit}}}}",
        "form",
      ],
      ["a reference to no identifier", ["template", "ColumnSlot"], COLUMN_DOC, "{$ref: a b}", "form"],
      ["an unknown dtype", SIG, SIG_DOC, "{tensor: {dkind: float, dtype: f23, rank: 1}}", "form"],
      ["a quantized dtype", SIG, SIG_DOC, "{tensor_data: {dkind: int, dtype: q8, rank: 1}}", "form"],
      ["an unknown dkind", SIG, SIG_DOC, "{tensor: {dkind: uint, dtype: u8, rank: 1}}", "form"],
      [
        "a dkind that isn't its dtype's kind",
        SIG,
        SIG_DOC,
        "{tensor: {dkind: int, dtype: f32, rank: 1}}",
        "field rule",
      ],
    ];
    const wrong: string[] = [];
    for (const [label, template, contract, doc, by] of cases) {
      const value = parseYaml(doc);
      if (valid(template, value) !== (by === "field rule")) wrong.push(`${label}: the template schema`);
      if (valid(contract, value)) wrong.push(`${label}: the contract schema accepts it`);
    }
    expect(wrong).toEqual([]);
  });
});
