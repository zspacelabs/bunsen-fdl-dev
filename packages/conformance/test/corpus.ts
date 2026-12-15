// The conformance corpus, read and run by TypeScript: its case files, their
// inputs, each operation on @fdl/model and @fdl/templates, and each result in
// the corpus's language-neutral form. The format is conformance/README.md's;
// this file follows it, and refuses anything it doesn't describe.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type AppendRefusal,
  type AppendResult,
  type AssemblyRules,
  append,
  apply,
  assemble,
  columnDoc,
  type Flow,
  flowDoc,
  formProblems,
  type InputEditRecord,
  isMap,
  type ReadError,
  type RefusalRecord,
  type RowContract,
  readAssemblyRules,
  readFlow,
  readRowContract,
  readTransaction,
  rowContractDoc,
  type Transaction,
  transactionDoc,
  VALIDATION_MODES,
  type ValidationMode,
  validate,
  validationReportDoc,
} from "@fdl/model";
import {
  type DefinitionEnv,
  type InterfaceEntry,
  templateInterface,
  templateSignature,
  templateToDoc,
  templateUnbound,
  templateValidity,
} from "@fdl/templates";
import { parseYaml, stringifyYaml, YamlError } from "@fdl/yaml";

/** The repository root: every `file` input is a path from it. */
export const REPO = fileURLToPath(new URL("../../../", import.meta.url));

/** The corpus: `cases/`, `documents/` and `expected/`. */
export const CORPUS = join(REPO, "conformance");

// biome-ignore lint/suspicious/noExplicitAny: case files and documents are plain data, taken apart freely.
export type Doc = any;

// ── operations ───────────────────────────────────────────────────────────────

/** Each operation, and the keys its case takes beside `id`, `why`, `operation` and `result_equals`. */
const OPERATION_KEYS = {
  parse_template: { required: ["input"], optional: ["concept"] },
  template_validity: { required: ["template"], optional: ["env"] },
  template_to_doc: { required: ["template"], optional: ["values", "env"] },
  interface: { required: ["template"], optional: [] },
  unbound: { required: ["template"], optional: [] },
  template_signature: { required: ["template"], optional: [] },
  doc_to_ir: { required: ["document"], optional: ["concept"] },
  apply: { required: ["row", "transaction"], optional: [] },
  append: { required: ["flow", "transaction"], optional: ["rules"] },
  assemble: { required: ["flow"], optional: ["rules"] },
  validate: { required: ["flow", "mode"], optional: [] },
} as const;

export type Operation = keyof typeof OPERATION_KEYS;

export const OPERATIONS = Object.keys(OPERATION_KEYS) as Operation[];

/** The documents `parse_template` and `doc_to_ir` read: the concept's document form. */
const CONCEPTS = ["row_process_flow_contract", "row_transaction_contract", "row_contract"] as const;

type Concept = (typeof CONCEPTS)[number];

const CASE_KEYS = ["id", "why", "operation", "result_equals"];

/** A case id: snake_case, also its expected file's name. */
const CASE_ID = /^[a-z][a-z0-9_]*$/;

export interface Case {
  /** Its case file's name, without `.yaml`. */
  readonly file: string;
  readonly id: string;
  readonly operation: Operation;
  /** The whole case, as written. */
  readonly body: Doc;
}

export interface CaseFile {
  readonly name: string;
  readonly label: string;
  readonly cases: readonly Case[];
}

/** A case file's problem: the corpus is malformed, not the implementation. */
export class CorpusError extends Error {
  override name = "CorpusError";
}

function onlyKeys(x: unknown, allowed: readonly string[], what: string): asserts x is Record<string, unknown> {
  if (!isMap(x)) throw new CorpusError(`${what} is not a map`);
  for (const k of Object.keys(x)) {
    if (!allowed.includes(k))
      throw new CorpusError(`${what}: unknown key '${k}'; expected one of ${allowed.join(", ")}`);
  }
}

/** Checks a case's form, and gives it as a `Case`. */
export function readCase(file: string, body: unknown): Case {
  if (!isMap(body) || typeof body.id !== "string" || !CASE_ID.test(body.id)) {
    throw new CorpusError(`${file}: a case has an id, in snake_case`);
  }
  const what = `${file}: case ${body.id}`;
  const operation = body.operation;
  if (typeof operation !== "string" || !Object.hasOwn(OPERATION_KEYS, operation)) {
    throw new CorpusError(
      `${what}: unknown operation '${String(operation)}'; expected one of ${OPERATIONS.join(", ")}`,
    );
  }
  const keys = OPERATION_KEYS[operation as Operation];
  onlyKeys(body, [...CASE_KEYS, ...keys.required, ...keys.optional], what);
  for (const k of keys.required) if (!(k in body)) throw new CorpusError(`${what}: ${operation} needs '${k}'`);
  return { file, id: body.id, operation: operation as Operation, body };
}

/** Every case file under `conformance/cases/`, by name, each case's form checked. */
export function caseFiles(): CaseFile[] {
  const dir = join(CORPUS, "cases");
  return readdirSync(dir)
    .filter((f) => f.endsWith(".yaml"))
    .sort()
    .map((f) => {
      const name = f.slice(0, -".yaml".length);
      const doc = parseYaml(readFileSync(join(dir, f), "utf8"));
      onlyKeys(doc, ["label", "cases"], f);
      if (typeof doc.label !== "string" || !Array.isArray(doc.cases)) {
        throw new CorpusError(`${f}: a case file is {label, cases: [case]}`);
      }
      const cases = doc.cases.map((c: unknown) => readCase(name, c));
      const ids = new Set<string>();
      for (const c of cases) {
        if (ids.has(c.id)) throw new CorpusError(`${f}: the id ${c.id} is used twice`);
        ids.add(c.id);
      }
      return { name, label: doc.label, cases };
    });
}

/** Where a case's expected result is: `expected/<case file>/<id>.yaml`, from the corpus. */
export function expectedFile(c: Case): string {
  return join("expected", c.file, `${c.id}.yaml`);
}

// ── inputs ───────────────────────────────────────────────────────────────────

/** The result of an earlier, accepted case of the same file, by id. */
export type ResultOf = (id: string) => unknown;

/** A path into a document: keys joined by `.`, list items as `[i]`. */
function steps(path: string): (string | number)[] {
  const out: (string | number)[] = [];
  for (const part of path.split(".")) {
    const m = /^([^[]*)((?:\[\d+\])*)$/.exec(part);
    if (!m) throw new CorpusError(`bad path ${path}`);
    if (m[1]) out.push(m[1]);
    for (const i of (m[2] ?? "").matchAll(/\[(\d+)\]/g)) out.push(Number(i[1]));
  }
  return out;
}

function at(root: Doc, path: string): Doc {
  let x = root;
  for (const k of steps(path)) {
    x = x?.[k];
    if (x === undefined) throw new CorpusError(`no node at ${path}`);
  }
  return x;
}

/** An edit, `{set: path, to: value}` or `{remove: path}`, made in place. */
function applyEdit(root: Doc, edit: unknown): void {
  onlyKeys(edit, ["set", "to", "remove"], "an edit");
  const path = (edit.set ?? edit.remove) as string;
  if (typeof path !== "string" || "set" in edit === "remove" in edit || "set" in edit !== "to" in edit) {
    throw new CorpusError("an edit is {set: path, to: value} or {remove: path}");
  }
  const s = steps(path);
  const last = s.pop() as string | number;
  let p: Doc = root;
  for (const k of s) {
    p = p?.[k];
    if (p === undefined) throw new CorpusError(`no node at ${path}`);
  }
  const holder: Doc = p;
  if (!isMap(holder) && !Array.isArray(holder)) throw new CorpusError(`no map or list holds ${path}`);
  if ("set" in edit) (holder as Doc)[last] = structuredClone(edit.to);
  else if (!(last in holder)) throw new CorpusError(`no node at ${path}`);
  else if (Array.isArray(holder)) holder.splice(last as number, 1);
  else delete (holder as Doc)[last];
}

/** An input, read: its YAML text, when it is given as text (a `text`, or a whole `file`), and its document. */
export interface Input {
  readonly text: string | null;
  readonly doc: () => unknown;
}

/** An input: `{text}`, `{file, key?, edits?}`, `{inline, edits?}` or `{result_of, key?, edits?}`. */
export function readInput(x: unknown, resultOf: ResultOf): Input {
  onlyKeys(x, ["text", "file", "inline", "result_of", "key", "edits"], "an input");
  const sources = ["text", "file", "inline", "result_of"].filter((k) => k in x);
  if (sources.length !== 1) throw new CorpusError("an input has one of text, file, inline and result_of");
  if ("text" in x) {
    if (typeof x.text !== "string" || "key" in x || "edits" in x) throw new CorpusError("a text input is {text}");
    const text = x.text;
    return { text, doc: () => parseYaml(text) };
  }
  if ("inline" in x && "key" in x) throw new CorpusError("an inline input has no key");
  const edits = x.edits ?? [];
  if (!Array.isArray(edits)) throw new CorpusError("edits is a list");
  const whole = "file" in x && !("key" in x) && edits.length === 0;
  const text = "file" in x ? readFileSync(join(REPO, String(x.file)), "utf8") : null;
  const doc = () => {
    let d: Doc;
    if (text !== null) d = parseYaml(text);
    else if ("inline" in x) d = x.inline;
    else d = resultOf(String(x.result_of));
    if (typeof x.key === "string") d = at(d, x.key);
    d = structuredClone(d);
    for (const e of edits) applyEdit(d, e);
    return d;
  };
  return { text: whole ? text : null, doc };
}

// ── results ──────────────────────────────────────────────────────────────────

/** A case's result, in the corpus's form: what its expected file holds. */
export interface Outcome {
  readonly outcome: "accepted" | "refused" | "invalid";
  readonly result?: unknown;
  readonly problems?: readonly unknown[];
}

/** A document problem as an implementation reports it: its path, its code, and the other paths it involves. */
interface DocumentProblem {
  readonly path: string;
  readonly code: string;
  readonly related?: readonly string[];
}

/** Refused, with these document problems. */
function documentProblems(errs: readonly DocumentProblem[]): Outcome {
  return { outcome: "refused", problems: documentProblemDocs(errs) };
}

/**
 * Document problems: `{path, code, related?}` each, its message left out,
 * each once, sorted by path, then code, then related.
 */
function documentProblemDocs(errs: readonly DocumentProblem[]): Doc[] {
  const docs = new Map<string, Doc>();
  for (const e of errs) {
    const d: Doc = { path: e.path, code: e.code };
    if (e.related?.length) d.related = [...e.related];
    docs.set(JSON.stringify(d), d);
  }
  const key = (d: Doc) => [d.path, d.code, (d.related ?? []).join("\n")] as const;
  return [...docs.values()].sort((a, b) => {
    const [ka, kb] = [key(a), key(b)];
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return (ka[i] as string) < (kb[i] as string) ? -1 : 1;
    return 0;
  });
}

function compareRecords(a: Doc, b: Doc): number {
  const key = (r: Doc) => [r.stage ?? 0, r.column, r.case, JSON.stringify(r)] as const;
  const [ka, kb] = [key(a), key(b)];
  for (let i = 0; i < ka.length; i++) {
    const [x, y] = [ka[i] as string | number, kb[i] as string | number];
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** A refusal record of `apply`: `{column, case}`; its message and fix are text, and not compared. */
function applyRecord(r: RefusalRecord): Doc {
  return { column: r.column, case: r.case };
}

/** A refusal record of an append: `{stage, column, case, origin?, rule?}`, without its text (`fix`, `why`). */
function appendRecord(r: AppendRefusal): Doc {
  const o: Doc = { stage: r.stage, column: r.column, case: r.case };
  if (r.origin !== null) o.origin = r.origin === "entry" ? "entry" : { stage: r.origin };
  if (r.rule) {
    o.rule = {
      edit: { [r.rule.edit.rule]: columnDoc(r.rule.edit.column) },
      permitted: r.rule.permitted,
      blocked: r.rule.blocked.map((b) => ({ stage: b.stage })),
    };
  }
  return o;
}

/** An edit an append made to the flow's input: `{rule, column, before?, after}`. */
function inputEdit(e: InputEditRecord): Doc {
  const o: Doc = { rule: e.rule, column: e.column };
  if (e.before) o.before = columnDoc(e.before);
  o.after = columnDoc(e.after);
  return o;
}

/** An appended stage: the edits it made, and the row state after it. */
function appendedStage(r: AppendResult & { outcome: "appended" }): Doc {
  return { edits: r.edits.map(inputEdit), row: rowContractDoc(r.states[r.states.length - 1] as RowContract) };
}

function entryDoc(e: InterfaceEntry): Doc {
  const o: Doc = { name: e.name, kind: e.kind };
  if (e.description !== null) o.description = e.description;
  if (e.bound !== undefined) o.bound = e.bound;
  if (e.value !== undefined) o.value = e.value;
  return o;
}

function concept(x: unknown): Concept {
  const c = x ?? "row_process_flow_contract";
  if (!(CONCEPTS as readonly unknown[]).includes(c)) {
    throw new CorpusError(`unknown concept '${String(c)}'; expected one of ${CONCEPTS.join(", ")}`);
  }
  return c as Concept;
}

/** `doc_to_ir` of a concept, and `ir_to_doc` of what it gives. */
function docToIr(c: Concept, doc: unknown, errs: ReadError[]): unknown {
  switch (c) {
    case "row_contract": {
      const R = readRowContract(doc, "", errs);
      return R && rowContractDoc(R);
    }
    case "row_transaction_contract": {
      const T = readTransaction(doc, "", errs);
      return T && transactionDoc(T);
    }
    case "row_process_flow_contract": {
      const F = readFlow(doc, "", errs);
      return F && flowDoc(F);
    }
  }
}

/** Reads a document an operation takes as already sound (a flow to append to, say): a problem is the corpus's. */
function strict<T>(reader: (x: unknown, path: string, errs: ReadError[]) => T | null, doc: unknown, what: string): T {
  const errs: ReadError[] = [];
  const v = reader(doc, "", errs);
  if (v === null || errs.length) {
    throw new CorpusError(`${what} doesn't read: ${errs.map((e) => `${e.path}: ${e.message}`).join("; ")}`);
  }
  return v;
}

function rules(x: unknown): AssemblyRules {
  return strict(readAssemblyRules, x, "the assembly rules");
}

function mode(x: unknown): ValidationMode {
  if (!(VALIDATION_MODES as readonly unknown[]).includes(x)) {
    throw new CorpusError(`unknown mode '${String(x)}'; expected one of ${VALIDATION_MODES.join(", ")}`);
  }
  return x as ValidationMode;
}

function env(x: unknown): DefinitionEnv | null {
  return x === undefined ? null : (x as DefinitionEnv);
}

/** Runs a case's operation on @fdl/model and @fdl/templates, and gives its result in the corpus's form. */
export function run(c: Case, resultOf: ResultOf): Outcome {
  const b = c.body;
  const input = (k: string) => readInput(b[k], resultOf);
  const errs: ReadError[] = [];
  switch (c.operation) {
    case "parse_template": {
      const x = input("input");
      let doc: unknown;
      try {
        doc = x.text === null ? x.doc() : parseYaml(x.text);
      } catch (e) {
        if (e instanceof YamlError) return documentProblems(e.problems);
        throw e;
      }
      // TypeScript has no template reader of its own: it reads a flow
      // template through template_to_doc (which checks the document it gives
      // for its form), and the other concepts with their document readers,
      // keeping the form's problems: field rules are doc_to_ir's. The
      // corpus's parse_template cases are written so that this gives the
      // same problems (conformance/README.md).
      const k = concept(b.concept);
      if (k === "row_process_flow_contract") templateToDoc(doc, {}, errs);
      else {
        const read: ReadError[] = [];
        docToIr(k, doc, read);
        errs.push(...formProblems(read));
      }
      return errs.length ? documentProblems(errs) : { outcome: "accepted", result: doc };
    }
    case "template_validity": {
      const problems = templateValidity(input("template").doc(), env(b.env));
      return problems.length ? documentProblems(problems) : { outcome: "accepted" };
    }
    case "template_to_doc": {
      const values = b.values ?? {};
      if (!isMap(values)) throw new CorpusError("values is a map");
      const out = templateToDoc(input("template").doc(), values, errs, env(b.env));
      return errs.length ? documentProblems(errs) : { outcome: "accepted", result: out };
    }
    case "interface":
    case "unbound": {
      const query = c.operation === "unbound" ? templateUnbound : templateInterface;
      const entries = query(input("template").doc(), errs);
      return entries ? { outcome: "accepted", result: entries.map(entryDoc) } : documentProblems(errs);
    }
    case "template_signature": {
      const signature = templateSignature(input("template").doc(), errs);
      return signature ? { outcome: "accepted", result: signature } : documentProblems(errs);
    }
    case "doc_to_ir": {
      const out = docToIr(concept(b.concept), input("document").doc(), errs);
      return errs.length ? documentProblems(errs) : { outcome: "accepted", result: out };
    }
    case "apply": {
      const R = strict(readRowContract, input("row").doc(), "the row");
      const T = strict(readTransaction, input("transaction").doc(), "the transaction");
      const r = apply(T, R);
      if (r.result) return { outcome: "accepted", result: rowContractDoc(r.result) };
      return { outcome: "refused", problems: r.records.map(applyRecord).sort(compareRecords) };
    }
    case "append": {
      const F = strict(readFlow, input("flow").doc(), "the flow");
      const T: Transaction = strict(readTransaction, input("transaction").doc(), "the transaction");
      const r = append(F, T, rules(b.rules));
      if (r.outcome === "appended") return { outcome: "accepted", result: appendedStage(r) };
      if (r.outcome === "invalid") return { outcome: "invalid" };
      return { outcome: "refused", problems: r.records.map(appendRecord).sort(compareRecords) };
    }
    case "assemble": {
      const F: Flow = strict(readFlow, input("flow").doc(), "the flow");
      if (!F.stages.length) throw new CorpusError("assemble takes a flow with at least one stage");
      const { results, flow } = assemble(F, rules(b.rules));
      const appended = results.filter((r) => r.outcome === "appended");
      const result = { accepts: rowContractDoc(flow.accepts), stages: appended.map(appendedStage) };
      const last = results[results.length - 1] as AppendResult;
      if (last.outcome === "appended") return { outcome: "accepted", result };
      if (last.outcome === "invalid") return { outcome: "invalid", result };
      return { outcome: "refused", result, problems: last.records.map(appendRecord).sort(compareRecords) };
    }
    case "validate": {
      const F: Flow = strict(readFlow, input("flow").doc(), "the flow");
      const v = validate(F, mode(b.mode));
      const result = validationReportDoc(v.report);
      if (v.ok) return { outcome: "accepted", result };
      const problems = [...documentProblemDocs(v.problems), ...v.records.map(appendRecord).sort(compareRecords)];
      return { outcome: "refused", result, problems };
    }
  }
}

// ── comparing and writing ────────────────────────────────────────────────────

/**
 * The corpus's equality, ValueNode Equality: numbers by value (one NaN, 0 =
 * -0; an integer and a float of one value are equal), maps by their keys
 * whatever their order, lists in order.
 */
export function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return a === b || (Number.isNaN(a) && Number.isNaN(b));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (isMap(a) && isMap(b)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
  }
  return a === b;
}

/** An outcome as plain data: no undefined fields, in the key order an expected file has. */
export function outcomeDoc(o: Outcome): Doc {
  const plain = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(plain);
    if (isMap(x)) {
      return Object.fromEntries(
        Object.entries(x)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => [k, plain(v)]),
      );
    }
    return x;
  };
  const d: Doc = { outcome: o.outcome };
  if (o.result !== undefined) d.result = plain(o.result);
  if (o.problems !== undefined) d.problems = plain(o.problems);
  return d;
}

/** An expected file's text: a header naming its case, then the outcome. */
export function expectedText(c: Case, o: Outcome): string {
  const header = [
    `# conformance/cases/${c.file}.yaml, case ${c.id}: ${c.operation}.`,
    "# Written by a runner's bless mode (TypeScript: pnpm run conformance:bless). Change the case or the",
    "# implementation, then bless and review the diff; don't edit this file by hand.",
  ];
  return `${header.join("\n")}\n${stringifyYaml(outcomeDoc(o))}`;
}
