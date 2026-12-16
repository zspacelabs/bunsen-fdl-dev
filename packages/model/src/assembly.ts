/**
 * Assembly: appending a transaction to a flow under construction, with the
 * coercion rules Extend and Strengthen. The fdl book's Semantics › Building
 * a Flow.
 */
import { fold } from "./flow.js";
import { columnFits, columnMeet, typeFits } from "./lattice.js";
import { columnAt, contains, parentOf, readColumnAt, weakNamespace, withColumn } from "./paths.js";
import { isMap, isName, joinPath } from "./read.js";
import { type ValueId, valueIds } from "./runs.js";
import { typeText } from "./text.js";
import { apply } from "./transaction.js";
import type {
  Column,
  Flow,
  OpenTransaction,
  ReadError,
  RefusalCase,
  RefusalRecord,
  RowContract,
  Transaction,
} from "./types.js";
import { columnDoc, type Doc } from "./write.js";

// ── rules ────────────────────────────────────────────────────────────────────

/** Which input columns a coercion rule may edit: none, any, or only the columns named. */
export type InputEditPolicy = "deny" | "allow" | { readonly named: ReadonlySet<string> };

/** The coercion rules an assembly may use, each by its own policy. A parameter of assembly, not of any contract. */
export interface AssemblyRules {
  /** Where rule Extend may add a column to the flow's input. */
  readonly extend: InputEditPolicy;
  /** Where rule Strengthen may narrow an input column. */
  readonly strengthen: InputEditPolicy;
}

/** Both policies `deny`: the flow's input is fixed. */
export const FIXED_INPUT: AssemblyRules = { extend: "deny", strengthen: "deny" };

/**
 * `permits(policy, c)`. A `named` policy compares the column's whole path
 * with each name, so a nested column is permitted by its path (`cfg.bias`).
 */
export function permits(policy: InputEditPolicy, c: string): boolean {
  if (policy === "deny") return false;
  if (policy === "allow") return true;
  return policy.named.has(c);
}

function readPolicy(x: unknown, path: string, errs: ReadError[]): InputEditPolicy | null {
  if (x === undefined) return "deny";
  if (x === "deny" || x === "allow") return x;
  if (isMap(x) && Object.keys(x).length === 1 && Array.isArray(x.named)) {
    const names = new Map<string, string>();
    x.named.forEach((n: unknown, i) => {
      const at = `${joinPath(path, "named")}[${i}]`;
      const first = isName(n) ? names.get(n) : undefined;
      if (!isName(n)) {
        errs.push({ path: at, code: typeof n === "string" ? "bad_name" : "wrong_kind", message: "expected a name" });
      } else if (first !== undefined) {
        errs.push({ path: at, code: "duplicate_name", message: `'${n}' is named twice`, related: [first] });
      } else names.set(n, at);
    });
    return { named: new Set(names.keys()) };
  }
  errs.push({
    path: path || "(root)",
    code: typeof x === "string" ? "unknown_variant" : "wrong_kind",
    message: "a policy is deny, allow, or {named: [names]}",
  });
  return null;
}

/** `AssemblyRulesDoc = {extend?, strengthen?}`, each `deny` (omitted), `allow` or `{named: [Name]}`. */
export function readAssemblyRules(x: unknown, path: string, errs: ReadError[]): AssemblyRules | null {
  if (x === undefined || x === null) return FIXED_INPUT;
  if (!isMap(x)) {
    errs.push({ path: path || "(root)", code: "wrong_kind", message: "assembly rules are {extend?, strengthen?}" });
    return null;
  }
  for (const k of Object.keys(x)) {
    if (k !== "extend" && k !== "strengthen") {
      errs.push({
        path: joinPath(path, k),
        code: "unknown_key",
        message: `unknown key '${k}'; expected one of: extend, strengthen`,
      });
    }
  }
  const extend = readPolicy(x.extend, joinPath(path, "extend"), errs);
  const strengthen = readPolicy(x.strengthen, joinPath(path, "strengthen"), errs);
  return extend && strengthen ? { extend, strengthen } : null;
}

// ── records ──────────────────────────────────────────────────────────────────

/** Where a value was born: the flow's input, or the stage (from 1) that wrote or updated it. */
export type Origin = ValueId["birth"];

export type CoercionRule = "extend" | "strengthen";

/** An edit a coercion rule makes to the flow's input: Extend adds the column, Strengthen narrows it to this. */
export interface InputEdit {
  readonly rule: CoercionRule;
  readonly column: Column;
}

/** An earlier stage that stops a coercion edit. */
export interface Blocked {
  readonly stage: number;
  /** How it stops the edit. */
  readonly why: string;
}

/** A coercion rule tried for a column, permitted or not. */
export interface RuleAttempt {
  readonly edit: InputEdit;
  /** Whether the rule's policy permits it for this column. */
  readonly permitted: boolean;
  /** Each earlier stage that stops the edit; empty when the edit reaches Rₙ. */
  readonly blocked: readonly Blocked[];
}

/** One reason an append was refused. */
export interface AppendRefusal extends RefusalRecord {
  /** The stage being appended, n + 1. */
  readonly stage: number;
  /** Where the value at `column` was born, if it exists (for `gone`, the dropped value's birth). */
  readonly origin: Origin | null;
  /** The coercion rule tried for this column, if one applies, and how it went. */
  readonly rule: RuleAttempt | null;
}

/** An edit an append made to the flow's input: which rule, which column, before and after. */
export interface InputEditRecord {
  readonly rule: CoercionRule;
  readonly column: string;
  /** Null for Extend: the column is new. */
  readonly before: Column | null;
  readonly after: Column;
  /** The stage whose append made it. */
  readonly stage: number;
}

export interface AppendAccepted {
  readonly outcome: "appended";
  /** F′: the input `R₀′`, the stages T₁ … Tₙ₊₁, and F's own `yields`. */
  readonly flow: Flow;
  readonly edits: readonly InputEditRecord[];
  /** `fold(R₀′) = R₀′ … Rₙ₊₁′`. */
  readonly states: readonly RowContract[];
}

export interface AppendRefused {
  readonly outcome: "refused";
  /** Every problem: F is unchanged. */
  readonly records: readonly AppendRefusal[];
}

/** F isn't prefix well formed, so nothing can be appended to it. */
export interface AppendInvalid {
  readonly outcome: "invalid";
  readonly problems: readonly string[];
}

export type AppendResult = AppendAccepted | AppendRefused | AppendInvalid;

/** The serde form of an origin: `entry`, or `{stage: k}`. */
export function originDoc(o: Origin): Doc | string {
  return o === "entry" ? "entry" : { stage: o };
}

/** `the flow's input`, `stage 2`: an origin in a message. */
export function originText(o: Origin): string {
  return o === "entry" ? "the flow's input" : `stage ${o}`;
}

/** A refusal record's serde form, as the book writes it: `{stage, column, case, origin?, rule?, fix?}`. */
export function appendRefusalDoc(r: AppendRefusal): Doc {
  const o: Doc = { stage: r.stage, column: r.column, case: r.case };
  if (r.origin !== null) o.origin = originDoc(r.origin);
  if (r.rule) {
    o.rule = {
      edit: { [r.rule.edit.rule]: columnDoc(r.rule.edit.column) },
      permitted: r.rule.permitted,
      blocked: r.rule.blocked.map((b) => ({ stage: b.stage, why: b.why })),
    };
  }
  if (r.fix) o.fix = r.fix;
  return o;
}

// ── prefix well-formedness ───────────────────────────────────────────────────

/**
 * Why F isn't prefix well formed: its input or output is open, or a stage
 * doesn't apply at the row state before it. Empty when it is.
 */
export function prefixProblems(F: Flow): string[] {
  const out: string[] = [];
  if (F.accepts.undeclared === "allow") out.push("the flow's input, accepts, allows undeclared columns");
  if (F.yields.undeclared === "allow") out.push("the flow's output, yields, allows undeclared columns");
  const { refused } = fold(F.stages, F.accepts);
  if (refused) {
    const cases = refused.records.map((r) => `${r.case} ${r.column}`).join(", ");
    out.push(`stage ${refused.stage} doesn't apply: ${cases}`);
  }
  return out;
}

// ── the append ───────────────────────────────────────────────────────────────

/** `a ≤ b` for one column. */
function fitsColumn(a: Column, b: Column): boolean {
  return columnFits(a, b, "").length === 0;
}

function columnsEqual(a: Column, b: Column): boolean {
  return fitsColumn(a, b) && fitsColumn(b, a);
}

/** The flow under construction, folded: what every judgement of an append reads. */
interface Context {
  readonly F: Flow;
  readonly T: Transaction;
  /** n: the number of stages; T is stage n + 1. */
  readonly n: number;
  readonly states: readonly RowContract[];
  readonly sigma: readonly ReadonlyMap<string, ValueId>[];
}

function last<T>(xs: readonly T[]): T {
  return xs[xs.length - 1] as T;
}

/** `at stage 2`, or `on the flow's input` for n = 0: where Rₙ is. */
function atStage(n: number): string {
  return n === 0 ? "on the flow's input" : `at stage ${n}`;
}

/** The birth of the value at c in Σ: its own, or, for a namespace, the one every leaf under it shares. */
function birthAt(sigma: ReadonlyMap<string, ValueId> | undefined, c: string): Origin | null {
  if (!sigma) return null;
  const own = sigma.get(c);
  if (own) return own.birth;
  const births = new Set([...sigma].filter(([p]) => contains(c, p)).map(([, id]) => id.birth));
  return births.size === 1 ? ([...births][0] as Origin) : null;
}

/**
 * `Rₙ(c)` carried unchanged from R₀: R₀ declares c with the same column, and
 * every leaf at or under c holds the value the input gave it there.
 */
function carriedFromEntry(ctx: Context, c: string): boolean {
  const R0 = ctx.states[0] as RowContract;
  const Rn = last(ctx.states);
  const a = columnAt(R0, c);
  const b = columnAt(Rn, c);
  if (!a || !b || !columnsEqual(a, b)) return false;
  const sigma = last(ctx.sigma);
  const under = (S: ReadonlyMap<string, ValueId>) => [...S.keys()].filter((p) => contains(c, p)).sort();
  const atEntry = under(ctx.sigma[0] as ReadonlyMap<string, ValueId>);
  const now = under(sigma);
  return (
    atEntry.length === now.length &&
    now.every((p, i) => p === atEntry[i] && sigma.get(p)?.birth === "entry" && sigma.get(p)?.name === p)
  );
}

/** `Gone`: the last stage k that removed c (c in R_{k-1}, not in R_k), and the removed value's birth. */
function goneAt(ctx: Context, c: string): { stage: number; origin: Origin | null } | null {
  for (let k = ctx.n; k >= 1; k--) {
    if (columnAt(ctx.states[k - 1] as RowContract, c) && !columnAt(ctx.states[k] as RowContract, c)) {
      return { stage: k, origin: birthAt(ctx.sigma[k - 1], c) };
    }
  }
  return null;
}

/** How stage i removes c, which R_{i-1} holds and R_i doesn't, with the fix that keeps it. */
function removal(T: Transaction, i: number, c: string): { why: string; fix: string } {
  if (T.form === "project") {
    for (const [o, b] of T.project) {
      const k = b.source.path;
      if (contains(k, c))
        return {
          why: `stage ${i}'s project moves ${c} to ${o}${c.slice(k.length)}`,
          fix: `keep ${c} through stage ${i}`,
        };
    }
    return { why: `stage ${i}'s project doesn't keep ${c}`, fix: `add ${c} to stage ${i}'s project` };
  }
  const dropped = T.drop.find((d) => contains(d.path, c));
  if (dropped) {
    const why = dropped.path === c ? `stage ${i} drops ${c}` : `stage ${i} drops ${dropped.path}, and ${c} with it`;
    return { why, fix: `keep ${c} through stage ${i}` };
  }
  const updated = [...T.update.keys()].find((o) => contains(o, c));
  if (updated !== undefined) {
    return { why: `stage ${i} updates ${updated}, which replaces ${c}`, fix: `keep ${c} through stage ${i}` };
  }
  return { why: `stage ${i} removes ${c}`, fix: `keep ${c} through stage ${i}` };
}

/** A coercion rule tried for one column: its attempt, and the fixes each blocking stage calls for. */
interface Attempt extends RuleAttempt {
  readonly column: string;
  readonly before: Column | null;
  readonly fixes: readonly string[];
  /** Permitted, and the edit reaches Rₙ. */
  readonly accepted: boolean;
}

/**
 * Tries an edit to R₀ at c: `ok(R₀′)`, then whether c reaches Rₙ′ (and, for
 * Strengthen, fits every need there).
 */
function tryEdit(ctx: Context, rule: CoercionRule, c: string, edit: Column, q: Column, permitted: boolean): Attempt {
  const R0 = ctx.states[0] as RowContract;
  const before = columnAt(R0, c) ?? null;
  const f = fold(ctx.F.stages, withColumn(R0, c, edit));
  const blocked: Blocked[] = [];
  const fixes: string[] = [];
  if (f.refused) {
    const { stage, records } = f.refused;
    const cases = records.map((r) => `${r.case} ${r.column}`).join(", ");
    blocked.push({ stage, why: `stage ${stage} would no longer apply: ${cases}` });
    fixes.push(`change stage ${stage} so it applies with the edit to ${c}`);
  } else {
    for (let i = 1; i <= ctx.n; i++) {
      if (columnAt(f.states[i - 1] as RowContract, c) && !columnAt(f.states[i] as RowContract, c)) {
        const { why, fix } = removal(ctx.F.stages[i - 1] as Transaction, i, c);
        blocked.push({ stage: i, why });
        fixes.push(fix);
      }
    }
  }
  const at = f.refused ? undefined : readColumnAt(last(f.states), c);
  const reaches = blocked.length === 0 && at !== undefined && (rule === "extend" || fitsColumn(at, q));
  return {
    column: c,
    edit: { rule, column: edit },
    permitted,
    blocked,
    before,
    fixes,
    accepted: reaches && permitted,
  };
}

/** The columns an open transaction with an op selects, each with `q`, the meet of its needs (null if they have none). */
function needs(T: OpenTransaction): Map<string, Column | null> {
  const out = new Map<string, Column | null>();
  if (!T.op) return out;
  for (const [h, b] of T.select) {
    const c = b.source.path;
    const need = columnAt(T.op.accepts, h);
    const prev = out.has(c) ? out.get(c) : undefined;
    if (!need || prev === null) out.set(c, null);
    else out.set(c, prev === undefined ? need : columnMeet(prev, need));
  }
  return out;
}

/** Why Extend's Given fails for a new column c, or null if it holds. */
function extendGivenFails(R0: RowContract, c: string, q: Column | null): string | null {
  const parent = parentOf(R0, c);
  const ns = c.includes(".") ? c.slice(0, c.lastIndexOf(".")) : null;
  if (!parent) return `its namespace ${ns} isn't declared on the flow's input`;
  if (!parent.always) return `a namespace above it, on the flow's input, may be absent`;
  if (!q) return "its readers' needs of it have no meet";
  return null;
}

/** The coercion rules' attempts for Tₙ₊₁: one per column a select of it reads that is New, or weak or of the wrong type and carried from R₀. */
function attempts(ctx: Context, rules: AssemblyRules): Map<string, Attempt> {
  const out = new Map<string, Attempt>();
  const { T } = ctx;
  if (T.form !== "open") return out;
  const R0 = ctx.states[0] as RowContract;
  const Rn = last(ctx.states);
  for (const [c, q] of needs(T)) {
    if (!columnAt(Rn, c)) {
      if (goneAt(ctx, c) || !q || extendGivenFails(R0, c, q) !== null) continue;
      out.set(c, tryEdit(ctx, "extend", c, q, q, permits(rules.extend, c)));
      continue;
    }
    const have = readColumnAt(Rn, c) as Column;
    if (!q || fitsColumn(have, q) || !carriedFromEntry(ctx, c)) continue;
    // Strengthen narrows the column, never a namespace above it.
    if (q.occurs === "always" && weakNamespace(Rn, c) !== null) continue;
    const edit = columnMeet(columnAt(R0, c) as Column, q);
    if (edit) out.set(c, tryEdit(ctx, "strengthen", c, edit, q, permits(rules.strengthen, c)));
  }
  return out;
}

/** The source a project record's out path reads. */
function projectSource(T: Transaction, o: string): string | null {
  return T.form === "project" ? (T.project.get(o)?.source.path ?? null) : null;
}

/** The select bindings of T reading c, in order. */
function readers(T: Transaction, c: string): { h: string; need: Column | undefined }[] {
  if (T.form !== "open") return [];
  return [...T.select]
    .filter(([, b]) => b.source.path === c)
    .map(([h]) => ({ h, need: T.op ? columnAt(T.op.accepts, h) : undefined }));
}

const SELECT_CASES: readonly RefusalCase[] = ["new", "weak_input", "wrong_type"];

/** An `apply` record at Rₙ′ as an append refusal: its case refined, its origin, its rule, and the book's message and fix. */
function refusal(
  ctx: Context,
  r: RefusalRecord,
  tried: ReadonlyMap<string, Attempt>,
  nth: (kase: RefusalCase, c: string) => number,
): AppendRefusal {
  const { n, T } = ctx;
  const stage = n + 1;
  const Rn = last(ctx.states);
  const sigma = last(ctx.sigma);
  const base = { stage, origin: null, rule: null, column: r.column, case: r.case, message: r.message, fix: r.fix };
  if (!SELECT_CASES.includes(r.case)) {
    const exists = r.case !== "unmarked" && r.case !== "op_mismatch" && r.case !== "target_conflict";
    return { ...base, origin: exists && columnAt(Rn, r.column) ? birthAt(sigma, r.column) : null };
  }
  const c = (r.case === "new" && projectSource(T, r.column)) || r.column;
  const a = tried.get(c);
  const rule: RuleAttempt | null = a ? { edit: a.edit, permitted: a.permitted, blocked: a.blocked } : null;
  const blockedText = a?.blocked.length
    ? `: ${a.blocked.map((b) => `stage ${b.stage}`).join(", ")} ${a.blocked.length === 1 ? "stops" : "stop"} it`
    : "";
  const helpless =
    a && !a.permitted
      ? ` (and, as ${a.edit.rule === "extend" ? "Extend" : "Strengthen"} isn't permitted for ${c}, permitting it wouldn't help)`
      : "";
  const perBlocked = a?.fixes.join("; ") ?? "";

  if (r.case === "new") {
    const gone = goneAt(ctx, c);
    if (gone) {
      return {
        ...base,
        column: c,
        case: "gone",
        origin: gone.origin,
        message: `${c} was dropped at stage ${gone.stage}`,
        fix: `read ${c} before stage ${gone.stage}, or stop dropping it there`,
      };
    }
    const where = `${c} isn't in the flow's row ${atStage(n)}`;
    if (a?.blocked.length) {
      return {
        ...base,
        column: c,
        rule,
        message: `${where}; Extend's edit wouldn't reach it${blockedText}${helpless}`,
        fix: perBlocked,
      };
    }
    if (a) {
      return {
        ...base,
        column: c,
        rule,
        message: `${where}; Extend would add it, but isn't permitted for ${c}`,
        fix: `permit ${c} in the extend policy, or declare ${c} on F.accepts`,
      };
    }
    const q = T.form === "open" ? needs(T).get(c) : undefined;
    const why =
      T.form === "project"
        ? "a project reads it, and needs nothing of it Extend could add"
        : q === undefined || (T.form === "open" && !T.op)
          ? "no op needs anything of it Extend could add"
          : (extendGivenFails(ctx.states[0] as RowContract, c, q) ?? "");
    return {
      ...base,
      column: c,
      message: `${where}, and no earlier stage held it; Extend doesn't apply: ${why}`,
      fix: `declare ${c} on F.accepts`,
    };
  }

  const have = readColumnAt(Rn, c) as Column;
  const origin = birthAt(sigma, c);
  const carried = carriedFromEntry(ctx, c);
  // The reader this record is for: the i-th of c's readers with this problem.
  const bad = readers(T, c).filter(({ need }) =>
    need === undefined
      ? false
      : r.case === "weak_input"
        ? need.occurs === "always" && have.occurs !== "always"
        : typeFits(have.type, need.type, "", []).length > 0,
  );
  const need = bad[nth(r.case, c)]?.need ?? bad[0]?.need;

  if (r.case === "weak_input") {
    if (!carried) {
      const message =
        typeof origin === "number"
          ? `${c} is optional as written by stage ${origin}'s process`
          : `${c} may be absent ${atStage(n)}, and isn't carried unchanged from the flow's input`;
      return {
        ...base,
        case: "weak_stage",
        origin,
        message,
        fix:
          typeof origin === "number"
            ? `make stage ${origin}'s op output required, or accept optional here`
            : `make ${c} required where it is moved, or accept optional here`,
      };
    }
    const reqd = `stage ${stage} requires ${c}; the flow's input has it as optional`;
    const ns = weakNamespace(Rn, c);
    if (ns !== null && !a) {
      return {
        ...base,
        origin,
        message: `stage ${stage} requires ${c}; it may be absent, as ${ns} may be absent on the flow's input`,
        fix: `make ${ns} Always on F.accepts: Strengthen narrows the column, not the namespace`,
      };
    }
    if (a?.blocked.length)
      return {
        ...base,
        origin,
        rule,
        message: `${reqd}; Strengthen's edit wouldn't reach it${blockedText}${helpless}`,
        fix: perBlocked,
      };
    if (a) {
      return {
        ...base,
        origin,
        rule,
        message: reqd,
        fix: `permit ${c} in the strengthen policy, or make ${c} required on F.accepts`,
      };
    }
    return {
      ...base,
      origin,
      message: `${reqd}, and its readers' needs have no meet with it`,
      fix: `make ${c} required on F.accepts`,
    };
  }

  // wrong_type
  if (a?.blocked.length) {
    return {
      ...base,
      origin,
      rule,
      message: `stage ${stage} needs ${c} narrower than the flow's input declares it; Strengthen's edit wouldn't reach it${blockedText}${helpless}`,
      fix: perBlocked,
    };
  }
  if (a) {
    return {
      ...base,
      origin,
      rule,
      message: `stage ${stage} needs ${c} narrower than the flow's input declares it`,
      fix: `permit ${c} in the strengthen policy, or narrow ${c} on F.accepts`,
    };
  }
  const from = origin === null ? "" : ` (from ${originText(origin)})`;
  const s2 = need ? typeText(need.type) : "another type";
  const reason = carried ? "and they have no meet" : `and ${c} isn't carried unchanged from the flow's input`;
  return {
    ...base,
    origin,
    message: `${c}'s type is ${typeText(have.type)}${from}; stage ${stage} needs ${s2}, ${reason}`,
    fix: "none: change the reader or the writer",
  };
}

/**
 * Appends Tₙ₊₁ to F under `rules`. F must be prefix well formed (else
 * `invalid`). Either every problem, F unchanged (`refused`), or F′ with
 * stages T₁ … Tₙ₊₁ and a possibly edited input R₀′, with each edit
 * recorded (`appended`). T₁ … Tₙ and F.yields are never changed.
 *
 * Every coercion rule whose Given holds is tried, permitted or not; an
 * accepted edit (permitted, and reaching Rₙ) makes its column fine. Tₙ₊₁ is
 * then judged at Rₙ′, the fold of R₀ with every accepted edit, so its marks
 * are judged after the edits.
 */
export function append(F: Flow, T: Transaction, rules: AssemblyRules): AppendResult {
  const problems = prefixProblems(F);
  if (problems.length) return { outcome: "invalid", problems };
  return appendFolded(F, T, rules);
}

/**
 * The records refusing stage `stage` (from 1) of F at the row state before
 * it: those an append of it to F's earlier stages, under fixed input, gives,
 * each with its origin and the coercion rule tried for it (not permitted, so
 * a record says whether permitting it would help). Empty when it applies.
 * Checking a flow reports these for its first stage that doesn't apply.
 *
 * The stages before it must apply; F's input and output may be open (the
 * input's openness is then among the records, `open_row` at `R`).
 */
export function stageRefusals(F: Flow, stage: number): AppendRefusal[] {
  const T = F.stages[stage - 1];
  if (!Number.isInteger(stage) || T === undefined) throw new RangeError(`F has no stage ${stage}`);
  const earlier = F.stages.slice(0, stage - 1);
  if (fold(earlier, F.accepts).refused) throw new RangeError(`a stage before stage ${stage} doesn't apply`);
  const r = appendFolded({ ...F, stages: earlier }, T, FIXED_INPUT);
  return r.outcome === "refused" ? [...r.records] : [];
}

/** `append`, for an F whose stages fold (its input or output may be open). */
function appendFolded(F: Flow, T: Transaction, rules: AssemblyRules): AppendAccepted | AppendRefused {
  const { states } = fold(F.stages, F.accepts);
  const ctx: Context = { F, T, n: F.stages.length, states, sigma: valueIds(F.stages, F.accepts).sigma };
  const tried = apply(T, last(states)).records.length ? attempts(ctx, rules) : new Map<string, Attempt>();
  const accepted = [...tried.values()].filter((a) => a.accepted);
  let R0 = F.accepts;
  for (const a of accepted) R0 = withColumn(R0, a.column, a.edit.column);
  let f = fold(F.stages, R0);
  let edits = accepted;
  if (f.refused) {
    // Each edit reaches on its own; together they should too. If not, none is made.
    edits = [];
    R0 = F.accepts;
    f = fold(F.stages, R0);
  }
  const result = apply(T, last(f.states));
  if (result.result) {
    return {
      outcome: "appended",
      flow: { ...F, accepts: R0, stages: [...F.stages, T] },
      edits: edits.map((a) => ({
        rule: a.edit.rule,
        column: a.column,
        before: a.before,
        after: a.edit.column,
        stage: ctx.n + 1,
      })),
      states: [...f.states, result.result],
    };
  }
  const seen = new Map<string, number>();
  const nth = (kase: RefusalCase, c: string) => {
    const k = `${kase}\u0000${c}`;
    const i = seen.get(k) ?? 0;
    seen.set(k, i + 1);
    return i;
  };
  return { outcome: "refused", records: result.records.map((r) => refusal(ctx, r, tried, nth)) };
}

/** Appends each stage in turn to the flow with F's input and output and no stages: the assembly of F's stages. */
export function assemble(
  F: Flow,
  rules: AssemblyRules,
): { readonly results: readonly AppendResult[]; readonly flow: Flow } {
  let G: Flow = { ...F, stages: [] };
  const results: AppendResult[] = [];
  for (const T of F.stages) {
    const r = append(G, T, rules);
    results.push(r);
    if (r.outcome !== "appended") break;
    G = r.flow;
  }
  return { results, flow: G };
}
