/** Flows: folding the stages from `accepts`, and the exit to `yields`. */
import { exitFits } from "./lattice.js";
import { apply } from "./transaction.js";
import type { FitProblem, Flow, RefusalRecord, RowContract, Transaction } from "./types.js";

/** The stage that refused, numbered from 1, and its records. */
export interface RefusedStage {
  readonly stage: number;
  readonly records: readonly RefusalRecord[];
}

export interface Fold {
  /** `R₀ = R`, then the row state after each stage that applied. */
  readonly states: readonly RowContract[];
  /** The first stage that was refused, or null if every stage applied. */
  readonly refused: RefusedStage | null;
}

/** Folds `stages` from `R`, stopping at the first refused stage. */
export function fold(stages: readonly Transaction[], R: RowContract): Fold {
  const states = [R];
  for (const [i, T] of stages.entries()) {
    const res = apply(T, states[states.length - 1] as RowContract);
    if (!res.result) return { states, refused: { stage: i + 1, records: res.records } };
    states.push(res.result);
  }
  return { states, refused: null };
}

export interface FlowCheck extends Fold {
  /** Why the exit doesn't fit `yields`; empty if it does, or if a stage was refused. */
  readonly exit: readonly FitProblem[];
  /** Every stage applies, and the exit fits `yields`. */
  readonly wellFormed: boolean;
}

/** `F wf`: every stage applies at the row state before it, and the exit fits `yields`. */
export function checkFlow(F: Flow): FlowCheck {
  const f = fold(F.stages, F.accepts);
  const exit = f.refused ? [] : exitFits(f.states[f.states.length - 1] as RowContract, F.yields);
  return { ...f, exit, wellFormed: !f.refused && exit.length === 0 };
}
