/**
 * Validating a flow: `validate(F, mode)`, its report, and `missing(F)`, the
 * output columns the stages don't yet give. The fdl book's Documents ›
 * Validation.
 */
import { type AppendRefusal, originDoc, stageRefusals } from "./assembly.js";
import { fold } from "./flow.js";
import { columnFits, exit } from "./lattice.js";
import { type ValueId, valueIds } from "./runs.js";
import { columnText } from "./text.js";
import type { Column, Flow, ReadError, RowContract } from "./types.js";
import { columnDoc, type Doc, rowContractDoc } from "./write.js";

/**
 * What a flow validator checks beyond the fold: `complete` (`F wf`, the exit
 * fits `yields`; a flow to initialize and run), or `prefix` (`F prefix-wf`;
 * `yields` is a target not yet reached, a flow under construction).
 */
export type ValidationMode = "complete" | "prefix";

/** The modes, in the book's order. */
export const VALIDATION_MODES: readonly ValidationMode[] = ["complete", "prefix"];

/** How an output column falls short: required and not in `Rₙ`, or in it and not fitting. */
export type ShortfallCase = "absent" | "unfit";

/** One output column the stages don't yet give. */
export interface Shortfall {
  /** The column of `F.yields`: a top-level name, a namespace judged whole. */
  readonly column: string;
  readonly case: ShortfallCase;
  /** `exit(Rₙ)(c)`, `Rₙ(c)` kept to the paths `yields` declares: what is judged. Null when `Rₙ` doesn't declare c. */
  readonly have: Column | null;
  /** `F.yields(c)`. */
  readonly want: Column;
}

/** What a validation derived, so a caller need not fold again. */
export interface ValidationReport {
  /** `R₀ … Rₙ`, up to the last stage that applied. */
  readonly stages: readonly RowContract[];
  /** `Σ₀ … Σₙ`, leaf path → value id, one per entry of `stages`. */
  readonly valueIds: readonly ReadonlyMap<string, ValueId>[];
  /** `missing(F)`; null unless F is prefix well formed. */
  readonly missing: readonly Shortfall[] | null;
}

/** A validation: its report, and every problem it found. */
export interface Validation {
  readonly report: ValidationReport;
  /**
   * The flow's document problems: an open input or output (`open_flow_row`),
   * and in complete mode one per shortfall (`output_absent`, `output_unfit`).
   */
  readonly problems: readonly ReadError[];
  /** The refusal records of the first stage that doesn't apply ([`stageRefusals`]); empty if every stage applies. */
  readonly records: readonly AppendRefusal[];
  /** No problem and no record: F passes in this mode. */
  readonly ok: boolean;
}

/** The shortfalls of `Rₙ` against `Y`: each top-level column of Y, in name order, judged at the exit. */
function shortfalls(Rn: RowContract, Y: RowContract): Shortfall[] {
  const E = exit(Rn, Y);
  const out: Shortfall[] = [];
  for (const c of [...Y.columns.keys()].sort()) {
    const want = Y.columns.get(c) as Column;
    const have = E.columns.get(c);
    if (!have) {
      if (want.occurs === "always") out.push({ column: c, case: "absent", have: null, want });
    } else if (columnFits(have, want, c).length) out.push({ column: c, case: "unfit", have, want });
  }
  return out;
}

/**
 * `missing(F)`: the output columns F's stages don't yet give, in name order.
 * A column of `yields` is `absent` when it is required and `Rₙ` doesn't
 * declare it, `unfit` when `exit(Rₙ)(c) ≰ yields(c)`; a namespace is one
 * column, judged by its contract. Empty exactly when `exit(Rₙ) ≤ yields`.
 * Null when a stage doesn't apply, so there is no `Rₙ`.
 */
export function missing(F: Flow): readonly Shortfall[] | null {
  const { states, refused } = fold(F.stages, F.accepts);
  return refused ? null : shortfalls(states[states.length - 1] as RowContract, F.yields);
}

/** The document problem a shortfall is in complete mode: at `yields.columns.<c>`. */
function shortfallProblem(s: Shortfall): ReadError {
  const path = `yields.columns.${s.column}`;
  if (s.case === "absent") {
    return {
      path,
      code: "output_absent",
      message: `yields requires ${s.column}, and the last stage's row doesn't have it`,
    };
  }
  const why = columnFits(s.have as Column, s.want, s.column, [], ["exit(Rₙ)", "yields"]).map((p) => p.message);
  return {
    path,
    code: "output_unfit",
    message: `${s.column} at the exit is ${columnText(s.have as Column)}; yields wants ${columnText(s.want)}: ${why.join("; ")}`,
  };
}

/**
 * `validate(F, mode)`: F's input and output closed, its stages folded from
 * its input, and in complete mode its exit judged against `yields`.
 *
 * - The fold stops at the first stage that doesn't apply; its records are
 *   those an append of it would give ([`stageRefusals`]).
 * - An open input or output is `open_flow_row` at its `undeclared` key. No
 *   stage is folded from an open input: each would be judged at a row state
 *   no flow has (stage 1 refused `open_row`, its edits `parent_open`), so
 *   the input's openness is reported once, and the report holds `R₀` alone.
 * - The report holds the fold as far as it got. `missing` is given when F is
 *   prefix well formed: in prefix mode it is what is left to do, in complete
 *   mode each shortfall is also a problem.
 */
export function validate(F: Flow, mode: ValidationMode): Validation {
  const problems: ReadError[] = [];
  for (const side of ["accepts", "yields"] as const) {
    if (F[side].undeclared === "allow") {
      problems.push({
        path: `${side}.undeclared`,
        code: "open_flow_row",
        message: `the flow's ${side === "accepts" ? "input" : "output"}, ${side}, allows undeclared columns; a flow's rows are closed`,
      });
    }
  }
  // From an open input, every stage would be judged at a row state no flow has: fold none.
  const stages = F.accepts.undeclared === "allow" ? [] : F.stages;
  const { states, refused } = fold(stages, F.accepts);
  const records = refused ? stageRefusals(F, refused.stage) : [];
  const prefixWf = problems.length === 0 && refused === null;
  const Rn = states[states.length - 1] as RowContract;
  const short = prefixWf ? shortfalls(Rn, F.yields) : null;
  if (mode === "complete" && short) problems.push(...short.map(shortfallProblem));
  return {
    report: { stages: states, valueIds: valueIds(stages, F.accepts).sigma, missing: short },
    problems,
    records,
    ok: problems.length === 0 && records.length === 0,
  };
}

/** A value id's serde form: `{birth: entry | {stage: k}, name}`. */
export function valueIdDoc(id: ValueId): Doc {
  return { birth: originDoc(id.birth), name: id.name };
}

/** A shortfall's serde form: `{column, case, have?, want}`, the columns canonical. */
export function shortfallDoc(s: Shortfall): Doc {
  const o: Doc = { column: s.column, case: s.case };
  if (s.have) o.have = columnDoc(s.have);
  o.want = columnDoc(s.want);
  return o;
}

/**
 * A report's serde form, as the book writes it: `{stages, value_ids,
 * missing?}`, each stage a canonical row contract, each `Σᵢ` a map from leaf
 * path to value id; `missing` left out when it isn't given.
 */
export function validationReportDoc(r: ValidationReport): Doc {
  const o: Doc = {
    stages: r.stages.map(rowContractDoc),
    value_ids: r.valueIds.map((sigma) => Object.fromEntries([...sigma].map(([p, id]) => [p, valueIdDoc(id)]))),
  };
  if (r.missing) o.missing = r.missing.map(shortfallDoc);
  return o;
}
