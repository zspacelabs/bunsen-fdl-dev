/**
 * The intermediate representation (IR) of fdl contracts: what the readers
 * build from documents, and what every judgement takes.
 *
 * Maps are `ReadonlyMap`s in document order; nothing here is mutated after
 * it is read.
 */

import type { ProblemCode } from "./problems.js";

// ── data ─────────────────────────────────────────────────────────────────────

/**
 * A ValueNode: free-form data. Null, a boolean, a number (NaN and ±Infinity
 * included), a string, a list of them, or a map of them with string keys.
 */
export type ValueNode = null | boolean | number | string | readonly ValueNode[] | { readonly [key: string]: ValueNode };

/** A ConfigValue: a map of ValueNodes. An omitted config is `{}`. */
export type ConfigValue = { readonly [key: string]: ValueNode };

/**
 * A problem found reading a document: where, what case of problem it is
 * (its stable code), and a message for a person.
 */
export interface ReadError {
  /** The path into the document, keys joined by `.`, list items as `[i]`; `(root)` for the document. */
  readonly path: string;
  /** The problem's code, from the book's list (`PROBLEM_CODES`): what a tool or a test compares. */
  readonly code: ProblemCode;
  readonly message: string;
  /** The other places the problem involves, where there are some: every definition of a name defined twice, say. */
  readonly related?: readonly string[];
}

// ── sigs ─────────────────────────────────────────────────────────────────────

/** A tensor's element kind: one of fdl's, `float`, `int` or `bool`. */
export type DKind = string;

/** The row's own scalar kinds. */
export type ScalarKind = "bool" | "i64" | "u64" | "f64" | "string" | "value_node";

/** Every limit a scalar sig may carry; each kind allows only some (see {@link LIMITS}). */
export interface Limits {
  readonly min?: number;
  readonly max?: number;
  readonly finite?: boolean;
  readonly min_len?: number;
  readonly max_len?: number;
}

export type LimitName = keyof Limits;

export interface UnitSig {
  readonly variant: "unit";
}
export interface BoolSig {
  readonly variant: "bool";
}
export interface ValueNodeSig {
  readonly variant: "value_node";
}
export interface IntSig {
  readonly variant: "i64" | "u64";
  readonly min?: number;
  readonly max?: number;
}
export interface F64Sig {
  readonly variant: "f64";
  readonly min?: number;
  readonly max?: number;
  readonly finite?: boolean;
}
export interface StringSig {
  readonly variant: "string";
  readonly min_len?: number;
  readonly max_len?: number;
}
/** A scalar sig: a kind, and the limits that kind allows. */
export type ScalarSig = BoolSig | ValueNodeSig | IntSig | F64Sig | StringSig;

/** One axis of a tensor sig: a fixed size, or `_`, any size. */
export type AxisSize = number | "_";

/**
 * A tensor (`tensor`) or tensor data (`tensor_data`) sig: one size or `_` per
 * axis. Its rank is the length of `shape`.
 */
export interface TensorSig {
  readonly variant: "tensor" | "tensor_data";
  readonly dkind: DKind;
  readonly dtype: string;
  readonly shape: readonly AxisSize[];
}

/** An external type, by name. */
export interface ExtSig {
  readonly variant: "ext";
  readonly type_name: string;
}

export type Sig = UnitSig | ScalarSig | TensorSig | ExtSig;

// ── types, columns, rows ─────────────────────────────────────────────────────

/** A check, bound by name: `{check, config?}`. */
export interface CheckRef {
  readonly check: string;
  readonly config: ConfigValue;
}

/** A leaf: a sig, and the checks on its value. */
export interface LeafType {
  readonly kind: "leaf";
  readonly sig: Sig;
  readonly checks: readonly CheckRef[];
}

/** A namespace: a row inside the row. */
export interface RowType {
  readonly kind: "row";
  readonly row: RowContract;
}

/** A list: its element type, its length limits, and checks on the element values. */
export interface ListType {
  readonly kind: "list";
  readonly of: ValueType;
  readonly min_len?: number;
  readonly max_len?: number;
  readonly checks: readonly CheckRef[];
}

export type ValueType = LeafType | RowType | ListType;

export type Occurs = "always" | "maybe";

export interface Column {
  readonly occurs: Occurs;
  readonly type: ValueType;
}

export type Undeclared = "allow" | "deny";

export interface RowContract {
  readonly undeclared: Undeclared;
  readonly columns: ReadonlyMap<string, Column>;
}

export interface RowProcessContract {
  readonly accepts: RowContract;
  readonly yields: RowContract;
}

// ── transactions and flows ───────────────────────────────────────────────────

/** The doc fields of a flow or a transaction. No rule reads them. */
export interface DocFields {
  /** One line of text, not an identifier. */
  readonly label: string | null;
  /** Markdown. */
  readonly description: string | null;
}

/** An op: its contract, and the process that fills it, by name. No rule reads `process` or `config`. */
export interface Op extends RowProcessContract {
  readonly process: string | null;
  readonly config: ConfigValue;
  /** Set on the op an absent op stands for: the identity on what it selects. */
  readonly identity?: true;
}

/** One link of a path: a Name, and whether it is marked `?` (written `name?`). */
export interface Link {
  readonly name: string;
  /** Marked `?`: the column may be absent, on the path's own side of the arrow. */
  readonly maybe: boolean;
}

/**
 * A path as a transaction writes it: its links, each with its mark. `path` is
 * the unmarked path, the names joined by `.`: what the path is keyed and
 * judged by, so `a.b` and `a?.b` are one path.
 */
export interface MarkedPath {
  readonly path: string;
  readonly links: readonly Link[];
}

/** One entry of `select`, `write`, `update` or `project`: `target ← source`, each a marked path. */
export interface Binding {
  readonly target: MarkedPath;
  readonly source: MarkedPath;
}

/** `{select?, drop?, write?, update?, op?}`: edits the row through an op (absent: the identity). */
export interface OpenTransaction extends DocFields {
  readonly form: "open";
  /** op path → outer path, keyed by the unmarked op path. */
  readonly select: ReadonlyMap<string, Binding>;
  /** Outer paths, each once by its unmarked path. */
  readonly drop: readonly MarkedPath[];
  /** outer path → op path, keyed by the unmarked outer path. */
  readonly write: ReadonlyMap<string, Binding>;
  /** outer path → op path, keyed by the unmarked outer path. */
  readonly update: ReadonlyMap<string, Binding>;
  readonly op: Op | null;
}

/** `{project, carry?}`: out path → path read, keyed by the unmarked out path; without carry, everything else is dropped. */
export interface ProjectTransaction extends DocFields {
  readonly form: "project";
  readonly project: ReadonlyMap<string, Binding>;
  readonly carry: boolean;
}

export type Transaction = OpenTransaction | ProjectTransaction;

export interface Flow extends DocFields, RowProcessContract {
  readonly stages: readonly Transaction[];
}

// ── row values ───────────────────────────────────────────────────────────────

/** A value of a row, written by its description, with an optional `value` for checks and limits to read. */
export type Value =
  | { readonly variant: "unit" }
  | { readonly variant: ScalarKind; readonly value?: ValueNode }
  | {
      readonly variant: "tensor" | "tensor_data";
      readonly dkind: DKind;
      readonly dtype: string;
      readonly shape: readonly number[];
      readonly value?: ValueNode;
    }
  | { readonly variant: "ext"; readonly type_name: string; readonly value?: ValueNode }
  | { readonly variant: "row"; readonly row: Row }
  | { readonly variant: "list"; readonly items: readonly Value[] };

export type Row = ReadonlyMap<string, Value>;

// ── judgements ───────────────────────────────────────────────────────────────

/** The validation depths, weakest first. */
export type Depth = "variant" | "sig" | "checks";

/** A finding of `r ⊨ R`, tagged with the depth at which it matters (`structure`: any depth). */
export interface Finding {
  readonly path: string;
  readonly depth: "structure" | Depth;
  /** `unknown`: a check or limit that can't run, because the row gives no value. */
  readonly outcome: "fail" | "unknown";
  readonly message: string;
}

export type Verdict = "pass" | "fail" | "unknown";

export type Verdicts = Readonly<Record<Depth, Verdict>>;

/** A reason `R₁ ≤ R₂` doesn't hold. */
export interface FitProblem {
  readonly path: string;
  readonly message: string;
}

/** The cases of a refusal record. */
export type RefusalCase =
  | "new"
  | "gone"
  | "weak_input"
  | "weak_stage"
  | "wrong_type"
  | "write_declared"
  | "update_undeclared"
  | "drop_undeclared"
  | "parent_weak"
  | "parent_open"
  | "op_mismatch"
  | "target_conflict"
  | "open_row"
  | "unmarked";

/** A refusal record for one transaction: the column, the case, why, and a fix. */
export interface RefusalRecord {
  readonly column: string;
  readonly case: RefusalCase;
  readonly message: string;
  readonly fix: string;
}

/** What a transaction did to one column (or one path inside a namespace). */
export interface ColumnMark {
  readonly name: string;
  readonly before: Column | null;
  readonly after: Column | null;
  readonly mark: string;
  /** Whether the transaction reads it (open transactions only). */
  readonly read?: boolean;
}

/** `T[op](R)`: the records, the result (null if refused), and the marks. */
export interface ApplyResult {
  readonly records: readonly RefusalRecord[];
  readonly result: RowContract | null;
  readonly marks: readonly ColumnMark[];
}
