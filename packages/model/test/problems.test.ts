// Every problem a reader reports carries its code, from the book's list:
// one case of each code the model's readers raise, at its path, with the
// other paths it involves where it has some.
import {
  apply,
  FIELD_RULE_CODES,
  formProblems,
  PROBLEM_CATEGORIES,
  PROBLEM_CODES,
  REFUSAL_CASES,
  type ReadError,
  readAssemblyRules,
  readFlow,
  readRow,
  readRowContract,
  readTransaction,
} from "@fdl/model";
import { parseYaml } from "@fdl/yaml";
import { describe, expect, test } from "vitest";
import { contract, transaction } from "./support.js";

type Reader = (x: unknown, path: string, errs: ReadError[]) => unknown;

/** A reader's problems on a YAML text: `path code`, and ` <- related` when it names other paths. */
function problems(reader: Reader, text: string): string[] {
  const errs: ReadError[] = [];
  reader(parseYaml(text), "", errs);
  return errs.map((e) => `${e.path} ${e.code}${e.related ? ` <- ${e.related.join(", ")}` : ""}`);
}

const sig = (s: string) => `{columns: {x: {type: {sig: ${s}}}}}`;

/** One case per code: the reader, the text, and every problem it gives. */
const CASES: [string, Reader, string, string[]][] = [
  ["unknown_key", readRowContract, "{columns: {}, colums: {}}", ["colums unknown_key"]],
  [
    "misplaced_key",
    readTransaction,
    "{project: {a: a}, select: {b: b}, op: {config: {k: 1}}}",
    ["select misplaced_key", "op misplaced_key"],
  ],
  ["misplaced_key (config without process)", readTransaction, "{op: {config: {k: 1}}}", ["op.config misplaced_key"]],
  [
    "misplaced_key (checks on a row)",
    readRowContract,
    "{columns: {x: {type: {row: {}, checks: []}}}}",
    ["columns.x.type.checks misplaced_key"],
  ],
  ["wrong_kind", readRowContract, "{columns: [x]}", ["columns wrong_kind"]],
  ["wrong_kind (a sig that is no map)", readRowContract, sig("3"), ["columns.x.type.sig wrong_kind"]],
  ["not_one_variant", readRowContract, sig("{f64: {}, bool: {}}"), ["columns.x.type.sig not_one_variant"]],
  [
    "unknown_variant",
    readRowContract,
    "{columns: {x: {occurs: sometimes, type: {sig: f64}}}}",
    ["columns.x.occurs unknown_variant"],
  ],
  ["unknown_variant (a sig's tag)", readRowContract, sig("{tensr: {}}"), ["columns.x.type.sig.tensr unknown_variant"]],
  [
    "unknown_dtype",
    readRowContract,
    sig("{tensor: {dkind: int, dtype: q8, rank: 1}}"),
    ["columns.x.type.sig.tensor.dtype unknown_dtype"],
  ],
  ["missing_field", readRowContract, "{columns: {x: {occurs: maybe}}}", ["columns.x missing_field"]],
  [
    "field_conflict",
    readRowContract,
    sig("{tensor: {dkind: int, dtype: i32, rank: 1, shape: [2]}}"),
    ["columns.x.type.sig.tensor field_conflict"],
  ],
  ["bad_name", readRowContract, "{columns: {1st: {type: {sig: f64}}}}", ["columns.1st bad_name"]],
  ["bad_name (a process)", readTransaction, "{op: {process: Blur}}", ["op.process bad_name"]],
  ["bad_path", readTransaction, "{drop: [a..b]}", ["drop[0] bad_path"]],
  ["misplaced_mark", readTransaction, "{select: {a?.b: x}}", ["select.a?.b misplaced_mark"]],
  ["empty_namespace", readTransaction, "{select: {ns: {}}}", ["select.ns empty_namespace"]],
  ["not_one_line", readFlow, '{label: "two\\nlines"}', ["label not_one_line"]],
  [
    "integer_out_of_range",
    readRowContract,
    sig("{i64: {max: 1.0e20}}"),
    ["columns.x.type.sig.i64.max integer_out_of_range"],
  ],
  [
    "dkind_mismatch",
    readRowContract,
    sig("{tensor: {dkind: float, dtype: i32, rank: 1}}"),
    ["columns.x.type.sig.tensor.dkind dkind_mismatch <- columns.x.type.sig.tensor.dtype"],
  ],
  ["min_above_max", readRowContract, sig("{i64: {min: 3, max: 1}}"), ["columns.x.type.sig.i64 min_above_max"]],
  ["nan_limit", readRowContract, sig("{f64: {min: .nan}}"), ["columns.x.type.sig.f64.min nan_limit"]],
  [
    "shape_mismatch",
    readRow,
    "{x: {tensor: {dkind: int, dtype: i32, shape: [2], value: [1, 2, 3]}}}",
    ["x.tensor.value shape_mismatch"],
  ],
  [
    "wrong_kind (a tensor's element)",
    readRow,
    "{x: {tensor: {dkind: int, dtype: i32, shape: [2], value: [1, a]}}}",
    ["x.tensor.value wrong_kind"],
  ],
  ["duplicate_path", readTransaction, "{select: {a.b: x, a: {b: y}}}", ["select.a.b duplicate_path <- select.a.b"]],
  [
    "duplicate_path (select and take)",
    readTransaction,
    "{select: {a: x}, take: {a: y}}",
    ["take.a duplicate_path <- select.a"],
  ],
  ["duplicate_path (dropped twice)", readTransaction, "{drop: [a, b, a]}", ["drop[2] duplicate_path <- drop[0]"]],
  ["mark_conflict", readTransaction, "{drop: [a?], take: {x: a}}", ["take.x mark_conflict <- drop[0]"]],
  [
    "duplicate_name",
    readAssemblyRules,
    "{extend: {named: [a, a]}}",
    ["extend.named[1] duplicate_name <- extend.named[0]"],
  ],
  ["unknown_variant (a policy)", readAssemblyRules, "{extend: some}", ["extend unknown_variant"]],
  [
    "rank_zero",
    readRowContract,
    sig("{tensor: {dkind: int, dtype: i32, rank: 0}}"),
    ["columns.x.type.sig.tensor.rank rank_zero"],
  ],
  [
    "named_axis",
    readRowContract,
    sig("{tensor: {dkind: int, dtype: i32, shape: [batch]}}"),
    ["columns.x.type.sig.tensor.shape[0] named_axis"],
  ],
];

describe("each code at its path", () => {
  test.each(CASES)("%s", (_, reader, text, want) => {
    expect(problems(reader, text)).toEqual(want);
  });

  test("every code the readers raise has a case; the rest are the templates' and validation's", () => {
    const covered = new Set(CASES.map(([name]) => name.split(" ")[0]));
    const templates = [
      "bare_definition",
      "reference_kind_mismatch",
      "reference_in_caller_value",
      "definitions_in_caller_value",
      "unresolved_reference",
      "not_in_interface",
      "not_public",
      "unbound",
      "duplicate_definition",
      "depends_on_itself",
      "outside_bound",
    ];
    // validate.test.ts has a case of each.
    const validation = ["open_flow_row", "output_absent", "output_unfit"];
    expect([...covered, ...templates, ...validation].sort()).toEqual(Object.keys(PROBLEM_CODES).sort());
  });

  test("every code has one of the categories", () => {
    for (const category of Object.values(PROBLEM_CODES)) expect(PROBLEM_CATEGORIES).toContain(category);
  });
});

describe("the stage split: form is parse_template's, field rules doc_to_ir's", () => {
  test("the field rules' codes are the codes doc_to_ir alone raises", () => {
    expect([...FIELD_RULE_CODES].sort()).toEqual([
      "dkind_mismatch",
      "duplicate_name",
      "duplicate_path",
      "empty_namespace",
      "field_conflict",
      "mark_conflict",
      "min_above_max",
      "misplaced_key",
      "misplaced_mark",
      "nan_limit",
      "not_one_line",
      "shape_mismatch",
    ]);
    for (const c of FIELD_RULE_CODES) expect(Object.keys(PROBLEM_CODES)).toContain(c);
  });

  test("a form-only reading keeps the form's problems and leaves the field rules out", () => {
    const errs: ReadError[] = [];
    readRowContract(
      parseYaml("{columns: {x: {type: {sig: {tensor: {dkind: int, dtype: f32, rank: 1}}}}, 1st: {type: {sig: f64}}}}"),
      "",
      errs,
    );
    expect(errs.map((e) => e.code).sort()).toEqual(["bad_name", "dkind_mismatch"]);
    expect(formProblems(errs).map((e) => `${e.path} ${e.code}`)).toEqual(["columns.1st bad_name"]);
  });

  test("past a field rule, every part is still read, so the form's problems are found", () => {
    expect(problems(readRowContract, "{columns: {x: {type: {sig: {f64: {min: x}}, row: {colums: {}}}}}}")).toEqual([
      "columns.x.type field_conflict",
      "columns.x.type.sig.f64.min wrong_kind",
      "columns.x.type.row.colums unknown_key",
    ]);
    expect(problems(readRowContract, sig("{tensor: {dkind: int, dtype: i32, rank: 0, shape: [x]}}"))).toEqual([
      "columns.x.type.sig.tensor field_conflict",
      "columns.x.type.sig.tensor.shape[0] named_axis",
      "columns.x.type.sig.tensor.rank rank_zero",
    ]);
  });

  test("carry beside no project is misplaced, a field rule; a key no transaction has is unknown, beside project too", () => {
    expect(problems(readTransaction, "{carry: true, drop: [a]}")).toEqual(["carry misplaced_key"]);
    expect(problems(readTransaction, "{carry: 1}")).toEqual(["carry wrong_kind"]);
    expect(problems(readTransaction, "{project: {a: a}, steps: 1, drop: [b]}")).toEqual([
      "steps unknown_key",
      "drop misplaced_key",
    ]);
  });

  test("every integer of the form is within ±(2⁵³ − 1): a rank, an axis, a length, a limit", () => {
    const past = "1.0e20";
    for (const [s, at] of [
      [`{tensor: {dkind: int, dtype: i32, rank: ${past}}}`, "tensor.rank"],
      [`{tensor: {dkind: int, dtype: i32, shape: [2, ${past}]}}`, "tensor.shape[1]"],
      [`{string: {max_len: ${past}}}`, "string.max_len"],
      [`{u64: {min: ${past}}}`, "u64.min"],
    ] as const) {
      expect(problems(readRowContract, sig(s))).toEqual([`columns.x.type.sig.${at} integer_out_of_range`]);
    }
    expect(problems(readRowContract, "{columns: {x: {type: {list: {of: {sig: f64}, min_len: 1.0e20}}}}}")).toEqual([
      "columns.x.type.list.min_len integer_out_of_range",
    ]);
    expect(problems(readRowContract, sig("{tensor: {dkind: int, dtype: i32, rank: -1.0e20}}"))).toEqual([
      "columns.x.type.sig.tensor.rank wrong_kind",
    ]);
  });
});

describe("refusal case categories", () => {
  test("every case has one of the categories", () => {
    for (const category of Object.values(REFUSAL_CASES)) expect(PROBLEM_CATEGORIES).toContain(category);
  });

  // A refused transaction's records, `case category`, sorted.
  const R = contract("{columns: {a: {type: {sig: f64}}, b: {occurs: maybe, type: {sig: f64}}}}");
  const categories = (text: string) =>
    apply(transaction(text), R)
      .records.map((r) => `${r.case} ${REFUSAL_CASES[r.case]}`)
      .sort();

  test("a read or an edit of a column that isn't there is absent", () => {
    expect(categories("{select: {v: nope}, write: {w: v}}")).toEqual(["new absent"]);
    expect(categories("{select: {v: a}, update: {nope: v}}")).toEqual(["update_undeclared absent"]);
    expect(categories("drop: [nope]")).toEqual(["drop_undeclared absent"]);
  });

  test("an open op row is a constraint, as every rule of assembly broken is", () => {
    expect(
      categories(
        "{select: {v: a}, write: {w: v}, op: {accepts: {undeclared: allow, columns: {v: {type: {sig: f64}}}}}}",
      ),
    ).toContain("open_row constraint");
    expect(categories("{select: {v: a}, write: {a: v}}")).toEqual(["write_declared constraint"]);
    expect(categories("{select: {v: a}, update: {a: v}, drop: [a]}")).toEqual(["target_conflict constraint"]);
  });
});
