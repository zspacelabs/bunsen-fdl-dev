/**
 * The document problem codes: the stable, snake_case code each problem a
 * document reader, a template operation or a flow's validation reports
 * carries beside its path, and the category of each (the book's Document
 * Problems lists them). And the category of each refusal record's case (the
 * book's Building a Flow lists them).
 *
 * The YAML reader's own codes are `@fdl/yaml`'s; `integer_out_of_range` is
 * raised by both, with one meaning and one category.
 */

import type { RefusalCase } from "./types.js";

/**
 * What happened, for any document problem or refusal record: a small, language-neutral set
 * that each implementation maps onto its own error categories.
 *
 * - `malformed`: present, but not what the document's form or field rules expect;
 * - `absent`: a name that doesn't resolve: a reference, a caller's value for no public definition, an unbound definition,
 *   an output column the stages don't give;
 * - `constraint`: a stated rule between values broke: out of range, defined twice, outside a bound;
 * - `unsupported`: a valid request fdl doesn't do yet (Future Work).
 */
export type ProblemCategory = "malformed" | "absent" | "constraint" | "unsupported";

/** The categories, in the book's order. */
export const PROBLEM_CATEGORIES: readonly ProblemCategory[] = ["malformed", "absent", "constraint", "unsupported"];

/** Every code `@fdl/model`'s readers and validation and `@fdl/templates` report, with its category. */
export const PROBLEM_CODES = {
  // Form: the document's keys, kinds and spellings.
  unknown_key: "malformed",
  misplaced_key: "malformed",
  wrong_kind: "malformed",
  not_one_variant: "malformed",
  unknown_variant: "malformed",
  unknown_dtype: "malformed",
  missing_field: "malformed",
  field_conflict: "malformed",
  bad_name: "malformed",
  bad_path: "malformed",
  misplaced_mark: "malformed",
  empty_namespace: "malformed",
  not_one_line: "malformed",
  // Rules between values.
  integer_out_of_range: "unsupported",
  dkind_mismatch: "constraint",
  min_above_max: "constraint",
  nan_limit: "constraint",
  shape_mismatch: "constraint",
  duplicate_path: "constraint",
  mark_conflict: "constraint",
  duplicate_name: "constraint",
  // Not yet part of fdl.
  rank_zero: "unsupported",
  named_axis: "unsupported",
  // Templates.
  bare_definition: "malformed",
  reference_kind_mismatch: "malformed",
  reference_in_caller_value: "malformed",
  definitions_in_caller_value: "malformed",
  unresolved_reference: "absent",
  not_in_interface: "absent",
  not_public: "absent",
  unbound: "absent",
  duplicate_definition: "constraint",
  depends_on_itself: "constraint",
  outside_bound: "constraint",
  // Validating a flow.
  open_flow_row: "constraint",
  output_absent: "absent",
  output_unfit: "constraint",
} as const satisfies Readonly<Record<string, ProblemCategory>>;

/** A code of a problem `@fdl/model`'s readers or `@fdl/templates` report. */
export type ProblemCode = keyof typeof PROBLEM_CODES;

/**
 * The codes of the Doc types' field rules: what `doc_to_ir` checks beyond a
 * document's form, and `parse_template` doesn't. The model's readers check
 * form and field rules in one pass; a reading stage that is form alone
 * (`parse_template`, and `template_to_doc`'s check of the document it gives)
 * leaves these out of what they report. Each is raised only for a field rule.
 */
export const FIELD_RULE_CODES: ReadonlySet<ProblemCode> = new Set<ProblemCode>([
  "misplaced_key",
  "field_conflict",
  "misplaced_mark",
  "empty_namespace",
  "not_one_line",
  "dkind_mismatch",
  "min_above_max",
  "nan_limit",
  "shape_mismatch",
  "duplicate_path",
  "mark_conflict",
  "duplicate_name",
]);

/** The problems of `errs` a form-only reading reports: those not of a field rule ({@link FIELD_RULE_CODES}). */
export function formProblems<P extends { readonly code: string }>(errs: readonly P[]): P[] {
  return errs.filter((e) => !FIELD_RULE_CODES.has(e.code as ProblemCode));
}

/**
 * The category of each case of a refusal record (`apply`, `append`, assembly
 * and validation). A record doesn't carry it: it is a function of the case,
 * looked up here.
 *
 * A read or an edit of a column that isn't there is `absent`; every other
 * case is a rule of assembly broken, a `constraint`, an op row left open
 * included, as an open flow row is.
 */
export const REFUSAL_CASES = {
  new: "absent",
  gone: "absent",
  weak_input: "constraint",
  weak_stage: "constraint",
  wrong_type: "constraint",
  write_declared: "constraint",
  update_undeclared: "absent",
  drop_undeclared: "absent",
  parent_weak: "constraint",
  parent_open: "constraint",
  op_mismatch: "constraint",
  target_conflict: "constraint",
  open_row: "constraint",
  unmarked: "constraint",
} as const satisfies Readonly<Record<RefusalCase, ProblemCategory>>;
