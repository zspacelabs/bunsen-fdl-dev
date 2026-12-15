/**
 * The Rows view's judgements, as display data: a row against a contract
 * (satisfaction to each depth), and two contracts against each other (fit
 * both ways, column meet, and join).
 */
import {
  type Column,
  columnJoin,
  columnMeet,
  DEPTHS,
  type Depth,
  type FitProblem,
  fits,
  type RowContract,
  read,
  readRow,
  readRowContract,
  rowContractDoc,
  rowJoin,
  satisfies,
  type Verdicts,
  verdicts,
} from "@fdl/model";
import { type Problem, parseText, readProblems, schemaProblems, toYaml } from "./doc";

/** One editor's document: its YAML problem, schema problems, and reader problems, in that order. */
export interface DocumentCheck<T> {
  /** Why the text isn't YAML; null if it is. */
  readonly yamlError: string | null;
  /** Schema problems (contracts only). */
  readonly schema: readonly Problem[];
  /** The reader's problems. */
  readonly read: readonly Problem[];
  /** What the reader built; null if the text isn't YAML or the reader couldn't build it. */
  readonly value: T | null;
}

/** A row contract's text, checked against the contract schema's `RowContractDoc` and read. */
export function checkContract(text: string): DocumentCheck<RowContract> {
  const parsed = parseText(text);
  if (!parsed.ok) return { yamlError: parsed.error, schema: [], read: [], value: null };
  const r = read(readRowContract, parsed.value);
  return {
    yamlError: null,
    schema: schemaProblems("contract", "RowContractDoc", parsed.value),
    read: readProblems(r.errors),
    value: r.value,
  };
}

/** A row's text (written by description), read. */
export function checkRow(text: string): DocumentCheck<ReturnType<typeof readRow>> {
  const parsed = parseText(text);
  if (!parsed.ok) return { yamlError: parsed.error, schema: [], read: [], value: null };
  const r = read(readRow, parsed.value);
  return { yamlError: null, schema: [], read: readProblems(r.errors), value: r.value };
}

/** A finding of `r ⊨ R`, as shown: where, the depth it matters at, and whether it failed or can't be told. */
export interface FindingView {
  readonly path: string;
  readonly depth: "structure" | Depth;
  readonly outcome: "fail" | "unknown";
  readonly message: string;
}

export interface Satisfaction {
  readonly contract: DocumentCheck<RowContract>;
  readonly row: DocumentCheck<ReturnType<typeof readRow>>;
  /** The verdict at each depth; null unless both documents were read. */
  readonly verdicts: Verdicts | null;
  readonly findings: readonly FindingView[];
}

/** `r ⊨ R` to every depth, from the two editors' texts. */
export function satisfaction(contractText: string, rowText: string): Satisfaction {
  const contract = checkContract(contractText);
  const row = checkRow(rowText);
  if (!contract.value || !row.value) return { contract, row, verdicts: null, findings: [] };
  const findings = satisfies(row.value, contract.value);
  return { contract, row, verdicts: verdicts(findings), findings };
}

/** The depths a verdict is given at, weakest first. */
export const VERDICT_DEPTHS: readonly Depth[] = DEPTHS;

/** One column's meet or join, written as YAML; or why there is none. */
export interface ColumnResult {
  readonly name: string;
  /** The column, as its document; null when there is none. */
  readonly yaml: string | null;
}

export interface Comparison {
  readonly a: DocumentCheck<RowContract>;
  readonly b: DocumentCheck<RowContract>;
  /** Why `A ≤ B` fails; empty if it holds. Null unless both were read. */
  readonly aFitsB: readonly FitProblem[] | null;
  /** Why `B ≤ A` fails; empty if it holds. */
  readonly bFitsA: readonly FitProblem[] | null;
  /** `A(c) ∧ B(c)` for each column c both declare, in A's order. */
  readonly meet: readonly ColumnResult[] | null;
  /** `A ∨ B`, as YAML; null when there is none (see `joinMisses`). */
  readonly join: string | null;
  /** The columns both declare whose join is undefined. */
  readonly joinMisses: readonly string[];
}

function columnYaml(c: Column): string {
  const doc = rowContractDoc({ undeclared: "deny", columns: new Map([["x", c]]) });
  return toYaml((doc.columns as Record<string, unknown>).x);
}

/** Fit both ways, column meet and join of two contracts' texts. */
export function comparison(aText: string, bText: string): Comparison {
  const a = checkContract(aText);
  const b = checkContract(bText);
  const A = a.value;
  const B = b.value;
  if (!A || !B) return { a, b, aFitsB: null, bFitsA: null, meet: null, join: null, joinMisses: [] };
  const common = [...A.columns].flatMap(([name, ca]) => {
    const cb = B.columns.get(name);
    return cb ? [[name, ca, cb] as const] : [];
  });
  const meet = common.map(([name, ca, cb]) => {
    const m = columnMeet(ca, cb);
    return { name, yaml: m ? columnYaml(m) : null };
  });
  const J = rowJoin(A, B);
  return {
    a,
    b,
    aFitsB: fits(A, B, "", [], ["A", "B"]),
    bFitsA: fits(B, A, "", [], ["B", "A"]),
    meet,
    join: J ? toYaml(rowContractDoc(J)) : null,
    joinMisses: common.filter(([, ca, cb]) => !columnJoin(ca, cb)).map(([name]) => name),
  };
}
