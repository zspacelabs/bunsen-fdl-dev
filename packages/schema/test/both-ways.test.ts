// Each schema against its reading stage, both ways: the template schema
// accepts a document exactly when parse_template does, the contract schema
// exactly when doc_to_ir does, but for the documents whose every problem is
// of a rule the schema can't state (unstated-rules.yaml, by code, or by name
// with the corpus cases that show it), which are counted and printed. The Rust tests (the snippets crate) run the template schema
// against Rust's parse_template on every input; here the contract schema runs
// against TypeScript's doc_to_ir on every input of the corpus and every
// example, and the template schema against the corpus's parse_template cases,
// whose expected files both runners check.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  PROBLEM_CODES,
  type ReadError,
  readColumn,
  readFlow,
  readProcessContract,
  readRowContract,
  readSig,
  readTransaction,
} from "@fdl/model";
import type { SchemaName } from "@fdl/schema";
import { parseYaml, YAML_PROBLEM_CODES, YamlError } from "@fdl/yaml";
import { describe, expect, test } from "vitest";
import { type Case, CORPUS, caseFiles, expectedFile, readInput } from "../../conformance/test/corpus.js";
import {
  type Def,
  exampleDocuments,
  FLOW,
  FLOW_DOC,
  ROW,
  ROW_DOC,
  readSnippet,
  TX,
  TX_DOC,
  type Unstated,
  unstatedRules,
  valid,
  yamlFiles,
} from "./snippets.js";

/** One document, its stage's answer, and where it came from. */
interface Probe {
  readonly origin: string;
  /** The corpus case it is an argument of (`<case file>/<case id>`). */
  readonly case?: string;
  readonly def: Def;
  /** The document as the YAML reader gave it; undefined when the reader refused it. */
  readonly doc: unknown;
  /** The codes of the stage's problems: none when it accepts. */
  readonly stage: readonly string[];
}

interface BothWays {
  readonly accepted: number;
  readonly refused: number;
  readonly excluded: string[];
  readonly disagreements: string[];
}

function bothWays(unstated: Unstated, probes: readonly Probe[]): BothWays {
  const out = { accepted: 0, refused: 0, excluded: [] as string[], disagreements: [] as string[] };
  const seen = new Set<string>();
  for (const p of probes) {
    const key = `${p.def.join(" ")} ${p.doc === undefined ? p.origin : JSON.stringify(p.doc)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const named = p.case === undefined ? undefined : unstated.cases.get(p.case);
    if (named !== undefined) {
      // A named rule: the schema and the stage disagree on it, or the schema states it after all.
      if (p.doc !== undefined && valid(p.def, p.doc) === (p.stage.length === 0)) {
        out.disagreements.push(
          `${p.origin}: listed under ${named}, but the schema and the stage agree; take it off the list`,
        );
      }
      out.excluded.push(`${p.origin} [${p.stage.join(", ")}] (${named})`);
      continue;
    }
    if (p.stage.length && p.stage.every((c) => unstated.codes.has(c))) {
      out.excluded.push(`${p.origin} [${p.stage.join(", ")}]`);
      continue;
    }
    if (p.doc === undefined) {
      out.disagreements.push(`${p.origin}: the YAML reader refused it with a code the list doesn't give: ${p.stage}`);
      continue;
    }
    const bySchema = valid(p.def, p.doc);
    const byStage = p.stage.length === 0;
    if (bySchema !== byStage) {
      out.disagreements.push(
        `${p.origin} (${p.def[1]}): the stage ${byStage ? "accepts" : "refuses"} [${p.stage}], the schema ${bySchema ? "accepts" : "refuses"}`,
      );
    } else if (byStage) out.accepted++;
    else out.refused++;
  }
  return out;
}

function report(schema: SchemaName, stage: string, r: BothWays): string {
  const head =
    `${schema} schema ⇔ ${stage}: ${r.accepted + r.refused} documents agree (${r.accepted} accepted, ` +
    `${r.refused} refused), ${r.excluded.length} excluded by the unstated rules, ${r.disagreements.length} disagree`;
  return [head, ...r.excluded.map((e) => `  excluded: ${e}`)].join("\n");
}

const codes = (errs: readonly { readonly code: string }[]): string[] => [...new Set(errs.map((e) => e.code))].sort();

/** The document arguments of a corpus case, each with the template schema's entry for its concept. */
function caseDocuments(c: Case): [string, Def][] {
  const concept = (): Def => {
    const k = c.body.concept ?? "row_process_flow_contract";
    return k === "row_transaction_contract" ? TX : k === "row_contract" ? ROW : FLOW;
  };
  switch (c.operation) {
    case "parse_template":
      return [["input", concept()]];
    case "doc_to_ir":
      return [["document", concept()]];
    case "apply":
      return [
        ["row", ROW],
        ["transaction", TX],
      ];
    case "append":
      return [
        ["flow", FLOW],
        ["transaction", TX],
      ];
    default:
      return c.operation === "assemble" || c.operation === "validate" ? [["flow", FLOW]] : [["template", FLOW]];
  }
}

/** Every document argument of every corpus case, read: its origin, case, template entry, and document or YAML problems. */
const caseName = (c: Case): string => `${c.file}/${c.id}`;

function corpusDocuments(): { origin: string; c: Case; def: Def; doc: unknown; yaml: string[] }[] {
  const out: { origin: string; c: Case; def: Def; doc: unknown; yaml: string[] }[] = [];
  for (const file of caseFiles()) {
    const resultOf = (id: string) => {
      const c = file.cases.find((x) => x.id === id) as Case;
      return (parseYaml(readFileSync(join(CORPUS, expectedFile(c)), "utf8")) as { result: unknown }).result;
    };
    for (const c of file.cases) {
      for (const [key, def] of caseDocuments(c)) {
        const origin = `${caseName(c)}.${key}`;
        try {
          out.push({ origin, c, def, doc: readInput(c.body[key], resultOf).doc(), yaml: [] });
        } catch (e) {
          if (!(e instanceof YamlError)) throw e;
          out.push({ origin, c, def, doc: undefined, yaml: codes(e.problems) });
        }
      }
    }
  }
  return out;
}

/** The contract schema's entry for a template entry's concept. */
function contractDef(def: Def): Def {
  return def === FLOW ? FLOW_DOC : def === TX ? TX_DOC : def === ROW ? ROW_DOC : def;
}

/** `doc_to_ir` of a document as the concept a contract entry names: its problems' codes; null for one TypeScript doesn't read. */
function docToIr(def: Def, doc: unknown): string[] | null {
  const errs: ReadError[] = [];
  const readers: Record<string, (x: unknown, path: string, errs: ReadError[]) => unknown> = {
    RowProcessFlowContractDoc: readFlow,
    RowTransactionContractDoc: readTransaction,
    RowContractDoc: readRowContract,
    RowProcessContractDoc: readProcessContract,
    ColumnContractDoc: readColumn,
    SigDoc: readSig,
  };
  const reader = readers[def[1]];
  if (!reader) return null;
  reader(doc, "", errs);
  return codes(errs);
}

describe("each schema accepts what its stage accepts", () => {
  test("the unstated rules are the book's codes and the corpus's cases, and the contract schema's include the template schema's", () => {
    const known = new Set([...Object.keys(PROBLEM_CODES), ...Object.keys(YAML_PROBLEM_CODES)]);
    const corpus = new Set(caseFiles().flatMap((f) => f.cases.map(caseName)));
    const unstated = unstatedRules();
    for (const s of ["template", "contract"] as SchemaName[]) {
      for (const c of unstated[s].codes) expect(known.has(c), `${c} (${s})`).toBe(true);
      for (const [c, name] of unstated[s].cases) {
        expect(corpus.has(c), `${name} (${s}): no corpus case ${c}`).toBe(true);
        expect(/^[a-z_]+$/.test(name) && !known.has(name), `${name}: snake_case, and no problem code`).toBe(true);
      }
    }
    for (const c of unstated.template.codes) expect(unstated.contract.codes.has(c), c).toBe(true);
    for (const [c, name] of unstated.template.cases) expect(unstated.contract.cases.get(c), c).toBe(name);
  });

  test("a named rule's case the schema states is a disagreement", () => {
    const probe = (c: string, text: string): Probe => ({
      origin: `${c}.input`,
      case: c,
      def: ROW,
      doc: parseYaml(text),
      stage: ["wrong_kind"],
    });
    const unstated: Unstated = {
      codes: new Set(),
      cases: new Map([
        ["f/quoted", "a_rule"],
        ["f/stated", "a_rule"],
      ]),
    };
    const r = bothWays(unstated, [
      probe("f/quoted", "{columns: {x: {type: {sig: {f64: {max: '.inf'}}}}}}"),
      probe("f/stated", "{columns: {x: {type: {sig: {f64: {max: '1'}}}}}}"),
    ]);
    expect(r.excluded).toHaveLength(2);
    expect(r.disagreements).toHaveLength(1);
    expect(r.disagreements[0]).toMatch(/^f\/stated\.input/);
  });

  test("the template schema accepts what parse_template accepts, on the corpus's parse_template cases", () => {
    const probes: Probe[] = [];
    for (const { origin, c, def, doc, yaml } of corpusDocuments()) {
      if (c.operation !== "parse_template") continue;
      const want = parseYaml(readFileSync(join(CORPUS, expectedFile(c)), "utf8")) as {
        problems?: { code: string }[];
      };
      probes.push({
        origin,
        case: caseName(c),
        def,
        doc,
        stage: doc === undefined ? yaml : codes(want.problems ?? []),
      });
    }
    const r = bothWays(unstatedRules().template, probes);
    console.log(report("template", "parse_template", r));
    expect(r.disagreements).toEqual([]);
    expect(r.accepted).toBeGreaterThanOrEqual(15);
    expect(r.refused).toBeGreaterThanOrEqual(15);
  });

  test("the contract schema accepts what doc_to_ir accepts, on every corpus input and every example", () => {
    const probes: Probe[] = [];
    for (const { origin, c, def, doc, yaml } of corpusDocuments()) {
      const d = contractDef(def);
      probes.push({
        origin,
        case: caseName(c),
        def: d,
        doc,
        stage: doc === undefined ? yaml : (docToIr(d, doc) as string[]),
      });
    }
    const { docs, problems } = exampleDocuments();
    expect(problems).toEqual([]);
    let noReader = 0;
    for (const [at, def, value] of docs) {
      const d = contractDef(def);
      const stage = docToIr(d, value);
      if (stage === null) noReader++;
      else probes.push({ origin: `examples/${at}`, def: d, doc: value, stage });
    }
    for (const file of yamlFiles("flows")) {
      const doc = readSnippet("flows", file);
      probes.push({ origin: `flows/${file}`, def: FLOW_DOC, doc, stage: docToIr(FLOW_DOC, doc) as string[] });
    }
    const r = bothWays(unstatedRules().contract, probes);
    console.log(
      `${report("contract", "doc_to_ir", r)}\n  (examples TypeScript has no reader for, left out: ${noReader})`,
    );
    expect(r.disagreements).toEqual([]);
    expect(r.accepted).toBeGreaterThanOrEqual(100);
    expect(r.refused).toBeGreaterThanOrEqual(50);
  });
});
