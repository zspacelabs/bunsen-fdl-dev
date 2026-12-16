// The snippets crate's files, as the schema tests read them: the examples'
// table (which `$defs` entry each document of each example is), the example
// flows, and the unstated rules. The Rust tests hold the same table.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ContractDefinitionName,
  isValid,
  type SchemaName,
  type TemplateDefinitionName,
  validate,
} from "@fdl/schema";
import { parseYaml } from "@fdl/yaml";

const SNIPPETS = fileURLToPath(new URL("../../../crates/dev/fdl-book-snippets/snippets/", import.meta.url));

/** A `$defs` entry of one schema. */
export type Def = readonly ["template", TemplateDefinitionName] | readonly ["contract", ContractDefinitionName];

/**
 * What each example is. `doc`: the whole block is a `$defs` entry; `map` /
 * `list`: a map or list of them; `keys`: the block's keys, each with its own;
 * `values`: the examples' value form (rows with values), which is not an fdl
 * document and is not checked. A template names a template schema entry, a
 * resolved document a contract schema entry.
 */
type Shape = { doc: Def } | { map: Def } | { list: Def } | { keys: Record<string, Shape> } | "values";

export const FLOW: Def = ["template", "RowProcessFlowContractTemplateDoc"];
export const TX: Def = ["template", "RowTransactionContractTemplateDoc"];
export const ROW: Def = ["template", "RowContractTemplateDoc"];
export const SIGNATURE: Def = ["template", "RowProcessSignatureTemplateDoc"];
export const SIG: Def = ["template", "SigTemplateDoc"];
export const FLOW_DOC: Def = ["contract", "RowProcessFlowContractDoc"];
export const TX_DOC: Def = ["contract", "RowTransactionContractDoc"];
export const ROW_DOC: Def = ["contract", "RowContractDoc"];
export const SIG_DOC: Def = ["contract", "SigDoc"];
const COLUMN_DOC: Def = ["contract", "ColumnContractDoc"];
const REFUSAL: Def = ["contract", "AppendRefusal"];

const EXAMPLES: Record<string, Shape> = {
  "c1-row-contract": { doc: ROW_DOC },
  "c2-row-process-contract": { doc: ["contract", "RowProcessContractDoc"] },
  "c3-row-transaction-contract": { doc: TX_DOC },
  "c4-row-process-flow-contract": { doc: FLOW_DOC },
  "b1-contract": { doc: ROW_DOC },
  "b1-row": "values",
  "b2-contracts": { map: ROW_DOC },
  "b3-row-contract": { doc: ROW_DOC },
  "b3-transaction": { doc: TX_DOC },
  "b3-result": { doc: ROW_DOC },
  "b3-project": { doc: TX_DOC },
  "b4-transactions": { map: TX_DOC },
  "b5-template": { doc: FLOW },
  "intro-flow-template": { doc: FLOW },
  "intro-row": "values",
  "b5-signature-template": { doc: SIGNATURE },
  "sig-flow-template": { doc: FLOW },
  "sig-signature-template": { doc: SIGNATURE },
  "b5-flow": { doc: FLOW_DOC },
  "b6-flow": { doc: FLOW_DOC },
  "b6-appends": { map: TX_DOC },
  "b6-project-stage": { doc: TX_DOC },
  "b6-records": { list: REFUSAL },
  "b6-edit-failed": { list: REFUSAL },
  "b6-extend-open": { keys: { flow: { doc: FLOW_DOC }, read_bias: { doc: TX_DOC } } },
  "b7-rows": "values",
  "b7-open-out": { doc: FLOW_DOC },
  "b8-scalars": { keys: { contract: { doc: ROW_DOC }, row: "values", sigs: { map: SIG_DOC } } },
  "b9-meet": { keys: { needs: { map: COLUMN_DOC }, contract: { doc: ROW_DOC }, row: "values" } },
  "b10-renames": { doc: FLOW_DOC },
  "b11-lists": { keys: { contract: { doc: ROW_DOC }, wider: { doc: ROW_DOC }, row: "values" } },
  "b12-template": { doc: FLOW },
  "b12-flow": { doc: FLOW_DOC },
  "b12-refused": { map: TX_DOC },
  "b12-op-paths": { map: TX_DOC },
  "b13-shapes": {
    keys: { contract: { doc: ROW_DOC }, row: "values", sigs: { map: SIG_DOC }, flow: { doc: FLOW_DOC } },
  },
};

/** The YAML files of a snippets directory, sorted. */
export function yamlFiles(dir: string): string[] {
  return readdirSync(join(SNIPPETS, dir))
    .filter((f) => f.endsWith(".yaml"))
    .sort();
}

/** A snippets file, read. */
export function readSnippet(dir: string, file: string): unknown {
  return parseYaml(readFileSync(join(SNIPPETS, dir, file), "utf8"));
}

const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);

/** Each document of an example, with the entry the table names for it; the table's problems pushed. */
function documents(value: unknown, shape: Shape, at: string, out: [string, Def, unknown][], problems: string[]): void {
  if (shape === "values") return;
  if ("doc" in shape) out.push([at, shape.doc, value]);
  else if ("map" in shape) {
    if (!isObject(value)) problems.push(`${at}: expected a map`);
    else for (const [k, v] of Object.entries(value)) out.push([`${at}.${k}`, shape.map, v]);
  } else if ("list" in shape) {
    if (!Array.isArray(value)) problems.push(`${at}: expected a list`);
    else value.forEach((v, i) => void out.push([`${at}[${i}]`, shape.list, v]));
  } else {
    const got = isObject(value) ? Object.keys(value).sort() : [];
    const want = Object.keys(shape.keys).sort();
    if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`${at}: keys ${got}, but the table says ${want}`);
    else {
      for (const [k, s] of Object.entries(shape.keys)) {
        documents((value as Record<string, unknown>)[k], s, `${at}.${k}`, out, problems);
      }
    }
  }
}

/** Every example's documents, each with its entry, and the table's problems. */
export function exampleDocuments(): { docs: [string, Def, unknown][]; problems: string[] } {
  const files = new Set(yamlFiles("examples").map((f) => f.replace(/\.yaml$/, "")));
  const table = new Set(Object.keys(EXAMPLES));
  const problems: string[] = [];
  for (const id of files) if (!table.has(id)) problems.push(`examples/${id}.yaml is not in the table`);
  for (const id of table) if (!files.has(id)) problems.push(`the table names ${id}, which has no file`);
  const docs: [string, Def, unknown][] = [];
  for (const [id, shape] of Object.entries(EXAMPLES)) {
    if (files.has(id)) documents(readSnippet("examples", `${id}.yaml`), shape, id, docs, problems);
  }
  return { docs, problems };
}

/** `validate` on a `Def`. */
export function check(def: Def, value: unknown) {
  return def[0] === "template" ? validate("template", def[1], value) : validate("contract", def[1], value);
}

/** `isValid` on a `Def`. */
export function valid(def: Def, value: unknown): boolean {
  return def[0] === "template" ? isValid("template", def[1], value) : isValid("contract", def[1], value);
}

/**
 * `unstated-rules.yaml`, for one schema: the codes of the rules it can't
 * state, and the corpus cases (`<case file>/<case id>`) of the named rules,
 * each with its rule's name.
 */
export interface Unstated {
  readonly codes: Set<string>;
  readonly cases: Map<string, string>;
}

/** `unstated-rules.yaml`, by schema. */
export function unstatedRules(): Record<SchemaName, Unstated> {
  const rules = readSnippet("schema", "unstated-rules.yaml");
  if (!Array.isArray(rules)) throw new Error("unstated-rules.yaml is a list");
  const out: Record<SchemaName, Unstated> = {
    template: { codes: new Set(), cases: new Map() },
    contract: { codes: new Set(), cases: new Map() },
  };
  for (const r of rules) {
    const keys = isObject(r) ? JSON.stringify(Object.keys(r).sort()) : "";
    if (keys !== '["codes","schemas","why"]' && keys !== '["cases","rule","schemas","why"]') {
      throw new Error(`a rule is {codes, schemas, why} or {rule, cases, schemas, why}: ${JSON.stringify(r)}`);
    }
    const rule = r as { codes?: string[]; rule?: string; cases?: string[]; schemas: SchemaName[] };
    for (const s of rule.schemas) {
      if (!(s in out)) throw new Error(`no schema ${s}`);
      for (const c of rule.codes ?? []) out[s].codes.add(c);
      for (const c of rule.cases ?? []) out[s].cases.set(c, rule.rule as string);
    }
  }
  return out;
}
