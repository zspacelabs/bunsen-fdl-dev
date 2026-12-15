/**
 * The Flows view's judgements, as display data: a flow document read, then
 * folded from `accepts` stage by stage, with each row state, what each
 * stage reads and edits, the refusal records of a stage that doesn't apply,
 * the exit against `yields`, and the value ids.
 */
import {
  type Binding,
  checkFlow,
  columnAt,
  type FitProblem,
  type Flow,
  leaves,
  markedText,
  type Occurs,
  paths,
  type RefusalRecord,
  type RowContract,
  read,
  readFlow,
  type Transaction,
  typeText,
  type ValueId,
  valueIds,
  valueIdText,
} from "@fdl/model";
import { ROOT_DEFINITIONS } from "@fdl/schema";
import { parseText, readProblems, schemaProblems } from "./doc";
import type { DocumentCheck } from "./rows";

/** A flow document's text, checked against the contract schema's root definition and read. */
export function checkFlowDocument(text: string): DocumentCheck<Flow> {
  const parsed = parseText(text);
  if (!parsed.ok) return { yamlError: parsed.error, schema: [], read: [], value: null };
  return checkFlowValue(parsed.value);
}

/** A parsed flow document, checked against the contract schema's root definition and read. */
export function checkFlowValue(value: unknown): DocumentCheck<Flow> {
  const r = read(readFlow, value);
  return {
    yamlError: null,
    schema: schemaProblems("contract", ROOT_DEFINITIONS.contract, value),
    read: readProblems(r.errors),
    value: r.value,
  };
}

/** One path of a row contract: how deep it is, whether it must occur, and its type, as text. */
export interface ColumnLine {
  readonly path: string;
  readonly depth: number;
  readonly occurs: Occurs;
  readonly type: string;
}

/** Every path a row contract declares, namespaces before what they hold. */
export function columnLines(R: RowContract): ColumnLine[] {
  return paths(R).flatMap((p) => {
    const c = columnAt(R, p);
    return c ? [{ path: p, depth: p.split(".").length - 1, occurs: c.occurs, type: typeText(c.type) }] : [];
  });
}

/** What a stage names: the paths it reads, writes, updates and drops, or what it projects, each with its marks. */
export interface StageActions {
  readonly reads: readonly string[];
  /** `out ← op name` */
  readonly writes: readonly string[];
  /** `out ← op name` */
  readonly updates: readonly string[];
  readonly drops: readonly string[];
  /** `out ← path read`, for a project. */
  readonly projects: readonly string[];
  readonly carry: boolean;
  /** The process the op names; null for none, or no op. */
  readonly process: string | null;
  /** Whether the stage has no op: the identity on what it selects. */
  readonly identity: boolean;
}

/** `target ← source`, each with its marks, as written. */
function arrow(b: Binding): string {
  return `${markedText(b.target)} ← ${markedText(b.source)}`;
}

export function stageActions(T: Transaction): StageActions {
  if (T.form === "project") {
    return {
      reads: [],
      writes: [],
      updates: [],
      drops: [],
      projects: [...T.project.values()].map(arrow),
      carry: T.carry,
      process: null,
      identity: false,
    };
  }
  return {
    reads: [...T.select.values()].map((b) => markedText(b.source)),
    writes: [...T.write.values()].map(arrow),
    updates: [...T.update.values()].map(arrow),
    drops: T.drop.map(markedText),
    projects: [],
    carry: false,
    process: T.op?.process ?? null,
    identity: T.op === null,
  };
}

/** A value id held at a leaf path. */
export interface IdLine {
  readonly path: string;
  readonly id: string;
}

export type StageStatus = "applied" | "refused" | "not_reached";

export interface StageView {
  /** From 1. */
  readonly index: number;
  readonly label: string | null;
  readonly status: StageStatus;
  readonly actions: StageActions;
  /** The row state after it; empty unless it applied. */
  readonly after: readonly ColumnLine[];
  /** `Σᵢ`; empty unless it applied. */
  readonly ids: readonly IdLine[];
  /** `read_ids(i)`; empty unless it applied. */
  readonly readIds: readonly string[];
  /** Why it doesn't apply; empty unless refused. */
  readonly records: readonly RefusalRecord[];
}

export interface ExitView {
  /** Why `exit(Rₙ) ≤ yields` fails; empty if it holds. */
  readonly problems: readonly FitProblem[];
  /** The top-level columns of Rₙ that `yields` doesn't name: released at the exit. */
  readonly released: readonly string[];
  readonly yields: readonly ColumnLine[];
  /** `out`: the ids `yields` keeps. */
  readonly out: readonly IdLine[];
}

export interface FlowView {
  readonly document: DocumentCheck<Flow>;
  /** `R₀` (accepts) and `Σ₀`; empty if the flow wasn't read. */
  readonly entry: readonly ColumnLine[];
  readonly entryIds: readonly IdLine[];
  readonly stages: readonly StageView[];
  /** Null when a stage was refused, or the flow wasn't read. */
  readonly exit: ExitView | null;
  readonly wellFormed: boolean;
}

function idLines(m: ReadonlyMap<string, ValueId> | undefined): IdLine[] {
  return [...(m ?? [])].map(([path, id]) => ({ path, id: valueIdText(id) }));
}

/** The fold of a read flow, for display. */
export function flowView(document: DocumentCheck<Flow>): FlowView {
  const F = document.value;
  if (!F) return { document, entry: [], entryIds: [], stages: [], exit: null, wellFormed: false };
  const check = checkFlow(F);
  const ids = valueIds(F.stages, F.accepts);
  const stages = F.stages.map((T, n): StageView => {
    const i = n + 1;
    const applied = i < check.states.length;
    const refused = check.refused?.stage === i;
    return {
      index: i,
      label: T.label,
      status: applied ? "applied" : refused ? "refused" : "not_reached",
      actions: stageActions(T),
      after: applied ? columnLines(check.states[i] as RowContract) : [],
      ids: applied ? idLines(ids.sigma[i]) : [],
      readIds: applied ? (ids.readIds[n] ?? []).map(valueIdText) : [],
      records: refused ? (check.refused?.records ?? []) : [],
    };
  });
  let exit: ExitView | null = null;
  if (!check.refused) {
    const last = check.states[check.states.length - 1] as RowContract;
    const sigma = ids.sigma[ids.sigma.length - 1];
    const yieldsLeaves = new Set(leaves(F.yields));
    exit = {
      problems: check.exit,
      released: [...last.columns.keys()].filter((c) => !F.yields.columns.has(c)),
      yields: columnLines(F.yields),
      out: idLines(sigma).filter((l) => yieldsLeaves.has(l.path)),
    };
  }
  return {
    document,
    entry: columnLines(F.accepts),
    entryIds: idLines(ids.sigma[0]),
    stages,
    exit,
    wellFormed: check.wellFormed,
  };
}
