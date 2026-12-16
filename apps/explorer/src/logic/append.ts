/**
 * The Append view's state and results: a flow's definitions and input
 * contract, then transaction layers appended one by one with the book's
 * assembly (`append`), each with its status, refusal records, the input
 * edits it caused, and what changed at its stage.
 *
 * The parts are resolved together as one flow template, so a `$ref`
 * anywhere resolves against the definitions; each problem is shown on the
 * part it is in.
 */
import {
  type AppendRefusal,
  type AssemblyRules,
  append,
  type Column,
  columnDoc,
  emptyRow,
  exitFits,
  type FitProblem,
  type Flow,
  flowDoc,
  fold,
  type InputEditPolicy,
  type InputEditRecord,
  inputDiff,
  isMap,
  missing,
  prefixProblems,
  type ReadError,
  type RowContract,
  readRowContract,
  readTransaction,
  rowContractDoc,
  rowDiff,
  type Shortfall,
  type ValueId,
  valueIds,
  valueIdText,
} from "@fdl/model";
import { ROOT_DEFINITIONS } from "@fdl/schema";
import { DEFINITION_KINDS, type DefinitionKind, templateToDoc } from "@fdl/templates";
import { type Parsed, type Problem, parseText, schemaProblems, toYaml } from "./doc";
import { type StageActions, stageActions } from "./flows";
import { contractRows, type TreeRow, treeRows } from "./keyTree";

// ── state ────────────────────────────────────────────────────────────────────

/** A coercion rule's policy as the controls hold it: `named` with its names as typed. */
export interface PolicyState {
  readonly mode: "deny" | "allow" | "named";
  /** Column paths, separated by commas or spaces; read only when `mode` is `named`. */
  readonly names: string;
}

/** One transaction layer: a key that stays with it as it moves, and its YAML. */
export interface LayerState {
  readonly key: number;
  readonly text: string;
}

export interface AppendState {
  /** The flow's doc fields, kept for the flow document. */
  readonly label: string | null;
  readonly description: string | null;
  /** The `$definitions` block's YAML: `{sig: {…}, type: {…}, …}`; empty for none. */
  readonly definitions: string;
  /** The input contract's YAML: `accepts`. */
  readonly input: string;
  /** The output contract's YAML, or null when the flow states none. */
  readonly yields: string | null;
  /** Top first: each layer is appended after those above it. */
  readonly layers: readonly LayerState[];
  readonly extend: PolicyState;
  readonly strengthen: PolicyState;
  readonly nextKey: number;
}

export type AppendAction =
  | { readonly type: "load"; readonly state: AppendState }
  | { readonly type: "definitions"; readonly text: string }
  | { readonly type: "input"; readonly text: string }
  | { readonly type: "yields"; readonly text: string | null }
  | { readonly type: "add"; readonly text?: string }
  | { readonly type: "remove"; readonly key: number }
  | { readonly type: "move"; readonly key: number; readonly by: -1 | 1 }
  | { readonly type: "edit"; readonly key: number; readonly text: string }
  | { readonly type: "policy"; readonly rule: "extend" | "strengthen"; readonly policy: PolicyState };

/** The text a new layer starts from: a transaction that reads nothing and changes nothing, with its shape in comments. */
export const NEW_LAYER = `# A transaction, appended after every layer above it.
# select: {x: column}        op path ← outer path
# take: {x: column}          select it and drop it: it moves into the op
# drop: [column]
# write: {new_column: y}     outer path ← op path
# update: {column: y}
label: new_layer
op:
  accepts: {columns: {}}
  yields: {columns: {}}
`;

/** The state with no definitions, an empty input, and no layers. */
export const EMPTY_STATE: AppendState = {
  label: null,
  description: null,
  definitions: "",
  input: "columns: {}\n",
  yields: null,
  layers: [],
  extend: { mode: "deny", names: "" },
  strengthen: { mode: "deny", names: "" },
  nextKey: 0,
};

export function appendReducer(s: AppendState, a: AppendAction): AppendState {
  switch (a.type) {
    case "load":
      return a.state;
    case "definitions":
      return { ...s, definitions: a.text };
    case "input":
      return { ...s, input: a.text };
    case "yields":
      return { ...s, yields: a.text };
    case "add":
      return { ...s, layers: [...s.layers, { key: s.nextKey, text: a.text ?? NEW_LAYER }], nextKey: s.nextKey + 1 };
    case "remove":
      return { ...s, layers: s.layers.filter((l) => l.key !== a.key) };
    case "move": {
      const i = s.layers.findIndex((l) => l.key === a.key);
      const j = i + a.by;
      if (i < 0 || j < 0 || j >= s.layers.length) return s;
      const layers = [...s.layers];
      [layers[i], layers[j]] = [layers[j] as LayerState, layers[i] as LayerState];
      return { ...s, layers };
    }
    case "edit":
      return { ...s, layers: s.layers.map((l) => (l.key === a.key ? { ...l, text: a.text } : l)) };
    case "policy":
      return { ...s, [a.rule]: a.policy };
  }
}

/** A policy's names, as typed: split on commas and whitespace. */
export function policyNames(text: string): string[] {
  return text.split(/[\s,]+/).filter((n) => n !== "");
}

export function toPolicy(p: PolicyState): InputEditPolicy {
  return p.mode === "named" ? { named: new Set(policyNames(p.names)) } : p.mode;
}

export function toRules(s: AppendState): AssemblyRules {
  return { extend: toPolicy(s.extend), strengthen: toPolicy(s.strengthen) };
}

// ── results ──────────────────────────────────────────────────────────────────

/** One definition, as a card: what it is, and its value and bound as written. */
export interface DefinitionCard {
  readonly kind: DefinitionKind;
  readonly name: string;
  readonly public: boolean;
  readonly description: string | null;
  /** As written; undefined when it has none. */
  readonly value: unknown;
  readonly bound: unknown;
  /** Problems found in it, paths relative to it. */
  readonly problems: readonly Problem[];
}

export interface DefinitionsView {
  readonly yamlError: string | null;
  /** Problems in the block that belong to no one definition. */
  readonly problems: readonly Problem[];
  /** Grouped by kind, in the book's kind order; each group in the order written. */
  readonly cards: readonly DefinitionCard[];
}

export interface ContractView {
  readonly yamlError: string | null;
  readonly problems: readonly Problem[];
  /** The contract as read (the input: with every input edit), as a key tree; empty if it doesn't read. */
  readonly rows: readonly TreeRow[];
}

/** An input edit, with the layer (from 1) whose append made it. */
export interface InputEditView extends InputEditRecord {
  readonly layer: number;
}

export type LayerStatus = "appended" | "refused" | "unread" | "not_reached";

export interface LayerView {
  readonly key: number;
  /** From 1: its stage, once appended. */
  readonly index: number;
  readonly label: string | null;
  /** `appended`; `refused` by assembly; `unread` (its YAML, the schema, a reference or the reader refuse it); or `not_reached`, below one that isn't appended. */
  readonly status: LayerStatus;
  /** YAML, schema, template and reader problems, paths relative to the layer. */
  readonly problems: readonly Problem[];
  /** What it names; null unless it reads. */
  readonly actions: StageActions | null;
  readonly records: readonly AppendRefusal[];
  readonly edits: readonly InputEditView[];
  /** The row state after it, with each path's change from the state before it; empty unless appended. */
  readonly summary: readonly TreeRow[];
}

export interface ExitView {
  /** Why `exit(Rₙ) ≤ yields` fails; empty if it holds. */
  readonly problems: readonly FitProblem[];
  /** The top-level columns of Rₙ that `yields` doesn't name. */
  readonly released: readonly string[];
  /** `missing(F)`: the output columns the layers don't yet give, what is left to do; empty if the exit fits. */
  readonly missing: readonly Shortfall[];
}

export interface AppendView {
  readonly definitions: DefinitionsView;
  readonly input: ContractView;
  /** Null when the flow states no output. */
  readonly yields: ContractView | null;
  /** Why the flow with no layers isn't prefix well formed (an open input or output). */
  readonly invalid: readonly string[];
  readonly layers: readonly LayerView[];
  /** Every input edit, in order. */
  readonly edits: readonly InputEditView[];
  /** After the last layer appended, when the flow states an output and every layer is appended. */
  readonly exit: ExitView | null;
  /** The assembled flow: the input with its edits, and the layers appended. Null if the input doesn't read. */
  readonly flow: Flow | null;
  /** Problems that belong to no part. */
  readonly other: readonly Problem[];
}

/** The part a problem's path is in, and its path there. */
type Part =
  | { readonly part: "definitions"; readonly kind?: string; readonly name?: string; readonly path: string }
  | { readonly part: "input" | "yields" | "other"; readonly path: string }
  | { readonly part: "layer"; readonly index: number; readonly path: string };

const rest = (p: string, prefix: string) => (p === prefix ? "(root)" : p.slice(prefix.length).replace(/^\./, ""));

/** Where a problem's path (in the template the parts make) belongs. */
export function partOf(path: string): Part {
  const stage = /^stages\[(\d+)\]/.exec(path);
  if (stage) return { part: "layer", index: Number(stage[1]), path: rest(path, stage[0]) };
  for (const [prefix, part] of [
    ["accepts", "input"],
    ["yields", "yields"],
  ] as const) {
    if (path === prefix || path.startsWith(`${prefix}.`)) return { part, path: rest(path, prefix) };
  }
  if (path === "$definitions" || path.startsWith("$definitions.")) {
    const [, kind, name] = path.split(".");
    if (kind !== undefined && name !== undefined) {
      return { part: "definitions", kind, name, path: rest(path, `$definitions.${kind}.${name}`) };
    }
    return { part: "definitions", path: rest(path, "$definitions") };
  }
  return { part: "other", path };
}

type DocMap = Record<string, unknown>;

/** The parts' YAML, parsed; a part that isn't YAML stands in as `undefined`. */
interface Parts {
  readonly definitions: Parsed;
  readonly input: Parsed;
  readonly yields: Parsed | null;
  readonly layers: readonly Parsed[];
}

function parseParts(s: AppendState): Parts {
  return {
    definitions: s.definitions.trim() === "" ? { ok: true, value: undefined } : parseText(s.definitions),
    input: parseText(s.input),
    yields: s.yields === null ? null : parseText(s.yields),
    layers: s.layers.map((l) => parseText(l.text)),
  };
}

/** The flow template the parts make: what the schema checks and `template_to_doc` resolves. */
function template(s: AppendState, p: Parts): DocMap {
  const doc: DocMap = {};
  if (s.label !== null) doc.label = s.label;
  if (s.description !== null) doc.description = s.description;
  if (p.definitions.ok && p.definitions.value !== undefined && p.definitions.value !== null) {
    doc.$definitions = p.definitions.value;
  }
  doc.accepts = p.input.ok ? p.input.value : { columns: {} };
  if (p.yields?.ok) doc.yields = p.yields.value;
  doc.stages = p.layers.map((l) => (l.ok ? l.value : {}));
  return doc;
}

function definitionCards(defs: unknown, problems: Map<string, Problem[]>): DefinitionCard[] {
  if (!isMap(defs)) return [];
  const out: DefinitionCard[] = [];
  for (const kind of DEFINITION_KINDS) {
    const group = defs[kind];
    if (!isMap(group)) continue;
    for (const [name, d] of Object.entries(group)) {
      const m = isMap(d) ? d : {};
      out.push({
        kind,
        name,
        public: m.public === true,
        description: typeof m.description === "string" ? m.description : null,
        value: m.value,
        bound: m.bound,
        problems: problems.get(`${kind}.${name}`) ?? [],
      });
    }
  }
  return out;
}

function last<T>(xs: readonly T[]): T {
  return xs[xs.length - 1] as T;
}

/** Everything the view shows, from its state. */
export function appendView(s: AppendState): AppendView {
  const parts = parseParts(s);
  const doc = template(s, parts);
  const errs: ReadError[] = [];
  const resolved = templateToDoc(doc, {}, errs);
  const res: DocMap = isMap(resolved) ? resolved : {};
  const R0 = "accepts" in res ? readRowContract(res.accepts, "accepts", errs) : emptyRow();
  const Y = s.yields === null ? emptyRow() : "yields" in res ? readRowContract(res.yields, "yields", errs) : emptyRow();
  const stages = Array.isArray(res.stages) ? res.stages : [];
  const read = parts.layers.map((l, i) => (l.ok ? readTransaction(stages[i], `stages[${i}]`, errs) : null));

  // Every problem, on its part.
  const definitionProblems = new Map<string, Problem[]>();
  const blockProblems: Problem[] = [];
  const inputProblems: Problem[] = [];
  const yieldsProblems: Problem[] = [];
  const layerProblems = parts.layers.map((): Problem[] => []);
  const other: Problem[] = [];
  const file = (path: string, message: string) => {
    const at = partOf(path);
    const problem = { path: at.path, message };
    if (at.part === "layer") {
      if (parts.layers[at.index]?.ok) layerProblems[at.index]?.push(problem);
    } else if (at.part === "definitions") {
      if (at.kind !== undefined && at.name !== undefined) {
        const k = `${at.kind}.${at.name}`;
        definitionProblems.set(k, [...(definitionProblems.get(k) ?? []), problem]);
      } else blockProblems.push(problem);
    } else if (at.part === "input") inputProblems.push(problem);
    else if (at.part === "yields") yieldsProblems.push(problem);
    else other.push(problem);
  };
  for (const p of schemaProblems("template", ROOT_DEFINITIONS.template, doc))
    file(p.path === "(root)" ? "" : p.path, p.message);
  for (const e of errs) file(e.path === "(root)" ? "" : e.path, e.message);
  parts.layers.forEach((l, i) => {
    if (!l.ok) layerProblems[i]?.unshift({ path: "(text)", message: l.error });
  });

  // The definitions' cards, and any problem on a definition the block doesn't hold (one of an unknown kind).
  const cards = definitionCards(parts.definitions.ok ? parts.definitions.value : undefined, definitionProblems);
  for (const [k, ps] of definitionProblems) {
    if (!cards.some((c) => `${c.kind}.${c.name}` === k))
      blockProblems.push(...ps.map((p) => ({ ...p, path: `${k}${p.path === "(root)" ? "" : `.${p.path}`}` })));
  }
  const definitions: DefinitionsView = {
    yamlError: parts.definitions.ok ? null : parts.definitions.error,
    problems: blockProblems,
    cards,
  };

  // The chain of appends.
  const rules = toRules(s);
  const inputOk = parts.input.ok && R0 !== null && inputProblems.length === 0;
  const yieldsOk = s.yields === null || (parts.yields?.ok === true && Y !== null && yieldsProblems.length === 0);
  let F: Flow | null =
    inputOk && yieldsOk
      ? { label: s.label, description: s.description, accepts: R0 as RowContract, yields: Y as RowContract, stages: [] }
      : null;
  const invalid = F ? prefixProblems(F) : [];
  const edits: InputEditView[] = [];
  const statuses: { status: LayerStatus; records: AppendRefusal[]; edits: InputEditView[] }[] = [];
  let going = F !== null && invalid.length === 0;
  parts.layers.forEach((l, i) => {
    const T = read[i] ?? null;
    if (!going || !F) {
      statuses.push({ status: "not_reached", records: [], edits: [] });
      return;
    }
    if (!l.ok || !T || layerProblems[i]?.length) {
      statuses.push({ status: "unread", records: [], edits: [] });
      going = false;
      return;
    }
    const r = append(F, T, rules);
    if (r.outcome === "appended") {
      const mine = r.edits.map((e) => ({ ...e, layer: i + 1 }));
      edits.push(...mine);
      statuses.push({ status: "appended", records: [], edits: mine });
      F = r.flow;
    } else {
      statuses.push({ status: "refused", records: r.outcome === "refused" ? [...r.records] : [], edits: [] });
      going = false;
    }
  });

  // The assembled flow, folded: each appended layer's summary, and the input with its edits.
  const assembled = F as Flow | null;
  const states = assembled ? fold(assembled.stages, assembled.accepts).states : [];
  const sigma = assembled ? valueIds(assembled.stages, assembled.accepts).sigma : [];
  const layers = s.layers.map((l, i): LayerView => {
    const st = statuses[i] as (typeof statuses)[number];
    const T = read[i] ?? null;
    const appended = st.status === "appended" && i + 1 < states.length;
    return {
      key: l.key,
      index: i + 1,
      label: T?.label ?? labelOf(parts.layers[i]),
      status: st.status,
      problems: layerProblems[i] ?? [],
      actions: T ? stageActions(T) : null,
      records: st.records,
      edits: st.edits,
      summary: appended
        ? treeRows(
            rowDiff(states[i] as RowContract, states[i + 1] as RowContract, {
              before: sigma[i] as ReadonlyMap<string, ValueId>,
              after: sigma[i + 1] as ReadonlyMap<string, ValueId>,
            }),
          )
        : [],
    };
  });

  const inputRows =
    assembled && R0
      ? treeRows(inputDiff(R0, assembled.accepts)).map((r) => {
          const id = sigma[0]?.get(r.path);
          return { ...r, id: id ? valueIdText(id) : null };
        })
      : [];
  const allAppended = layers.every((l) => l.status === "appended");
  const exit =
    assembled && s.yields !== null && allAppended
      ? {
          problems: exitFits(last(states), assembled.yields),
          released: [...last(states).columns.keys()].filter((c) => !assembled.yields.columns.has(c)),
          missing: missing(assembled) ?? [],
        }
      : null;
  return {
    definitions,
    input: { yamlError: parts.input.ok ? null : parts.input.error, problems: inputProblems, rows: inputRows },
    yields:
      s.yields === null
        ? null
        : {
            yamlError: parts.yields?.ok ? null : ((parts.yields as { error: string } | null)?.error ?? null),
            problems: yieldsProblems,
            rows: Y && yieldsOk ? contractRows(Y) : [],
          },
    invalid,
    layers,
    edits,
    exit,
    flow: assembled,
    other,
  };
}

function labelOf(p: Parsed | undefined): string | null {
  if (!p?.ok || !isMap(p.value)) return null;
  return typeof p.value.label === "string" ? p.value.label : null;
}

// ── the flow document ────────────────────────────────────────────────────────

/** The input contract as written, with each edit made in place, or the whole contract where a reference stands in the way. */
function acceptsWithEdits(written: unknown, edits: readonly InputEditView[], R0: RowContract): unknown {
  if (!edits.length) return written;
  if (!isMap(written) || !isMap(written.columns)) return rowContractDoc(R0);
  const out = structuredClone(written) as DocMap;
  for (const e of edits) {
    const names = e.column.split(".");
    let row = out;
    let ok = true;
    for (const n of names.slice(0, -1)) {
      const col = (row.columns as DocMap)[n];
      const inner =
        isMap(col) && isMap(col.type) && isMap(col.type.row) && !("$ref" in col.type.row) ? col.type.row : null;
      if (!inner || !isMap(inner.columns)) {
        ok = false;
        break;
      }
      row = inner;
    }
    const top = names[0] as string;
    if (ok) (row.columns as DocMap)[last(names)] = columnDoc(e.after);
    else (out.columns as DocMap)[top] = columnDoc(R0.columns.get(top) as Column);
  }
  return out;
}

/**
 * The assembled flow as a flow document in template form: the doc fields,
 * the definitions, the input with its edits, the output, and the layers
 * appended, each as written. Null if nothing is assembled.
 */
export function flowDocument(s: AppendState, v: AppendView): string | null {
  if (!v.flow) return null;
  const parts = parseParts(s);
  const doc: DocMap = {};
  if (s.label !== null) doc.label = s.label;
  if (s.description !== null) doc.description = s.description;
  if (parts.definitions.ok && parts.definitions.value !== undefined && parts.definitions.value !== null) {
    doc.$definitions = parts.definitions.value;
  }
  doc.accepts = acceptsWithEdits(parts.input.ok ? parts.input.value : {}, v.edits, v.flow.accepts);
  if (parts.yields?.ok) doc.yields = parts.yields.value;
  const stages = v.layers.flatMap((l, i) =>
    l.status === "appended" ? [(parts.layers[i] as { value: unknown }).value] : [],
  );
  if (stages.length) doc.stages = stages;
  return toYaml(doc);
}

/** The assembled flow, every reference resolved: a plain flow document, as the Flows view reads it. */
export function resolvedDocument(v: AppendView): string | null {
  return v.flow ? toYaml(flowDoc(v.flow)) : null;
}
