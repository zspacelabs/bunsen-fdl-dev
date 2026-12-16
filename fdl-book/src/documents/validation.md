# Validation

Validation applies the contract rules of [Contracts](../contracts/index.md) to a semantic value. It makes no new value: it is a prediction that a later `init`, with the same validator, won't fail on a contract rule.

- **Validation is parameterized by a validator:** a configuration chosen before use and applied to any number of values. Its settings are part of the validator, not of each validation, so a validation environment can grow without changing what validating means.
- **One rule set.** `init` validates with its validator before it builds anything. The rules exist once, so the prediction holds by construction: if `validate` passes with a validator and the same binding interfaces, `init` can fail only in construction ([Binding](../semantics/binding.md)).
- **Binding validation.** A validator may hold binding interfaces ([Binding](../semantics/binding.md)). With them, it also validates each binding through the interface's validation operation, constructing nothing: each `CheckRef` against its column's value type, and each op's `process` by asking the process library for its contract `P` and judging `P ≤ op`. Without them, bindings go unchecked until `init`.
- **What it checks**, by kind of value: a row contract, every column's value type; a transaction, `T wf` ([RowTransactionContract](../contracts/row-transaction-contract.md)); a flow, its closed roots and op rows and its fold ([RowProcessFlowContract](../contracts/row-process-flow-contract.md)), and then, by mode, its exit.

## The Flow Validator's Mode

| Mode | Checks | For |
|----|----|----|
| complete | `F wf`: the fold, and `exit(Rₙ) ≤ F.yields` | a flow to initialize and run |
| prefix | `F prefix-wf`: the fold only; `yields` is a target not yet reached | a flow under construction ([Building a Flow](../semantics/building-a-flow.md)) |

`init` needs a flow that passes in complete mode.

## The Report

Validation makes no new value, but it returns what it derived, so a caller need not fold again.

```text
ValidationReport = {
  stages: [RowContract],
  value_ids: [ValueIds],
  missing: [Shortfall],
}

Shortfall = {
  column: Name,
  case: ShortfallCase,
  have: ColumnContract?,
  want: ColumnContract,
}

ShortfallCase
  = Absent
  | Unfit
```

- `ValidationReport`: What a validation derived. For a value that isn't a flow, every field is empty.
  - `stages`: The stage contracts `R₀ … Rₙ` of `fold(F.accepts)` ([RowProcessFlowContract](../contracts/row-process-flow-contract.md)).
  - `value_ids`: `Σ₀ … Σₙ`, the value each name holds after each stage ([Value IDs and Liveness](../semantics/runs.md)): one map per entry of `stages`, from each leaf path to its `ValueId`.
  - `missing`: `missing(F)`: what still stands between the stages and `F.yields`. Empty exactly when `exit(Rₙ) ≤ F.yields`. Given exactly when F is prefix well formed.
- `Shortfall`: One output column the stages don't yet give.
  - `column`: The column of `F.yields`: a top-level name.
  - `case`: How it falls short.
  - `have`: `exit(Rₙ)(c)`, when `Rₙ` declares c: `Rₙ(c)` kept to the paths `F.yields` declares, which is what is judged.
  - `want`: `F.yields(c)`.
- `ShortfallCase`: How an output column falls short.
  - `Absent`: Required by `F.yields`, and not in `Rₙ`.
  - `Unfit`: In `Rₙ`, but `Rₙ(c) ≰ F.yields(c)`.

### `missing(F)` (Shortfall: The Output Columns the Stages Don't Yet Give)

```text
missing(F)   holds, for each c ∈ names(F.yields), in name order (a namespace is one column here, judged by its contract):
    { column: c,  case: Absent,  want: F.yields(c) }                      where  c ∉ names(Rₙ),  F.yields(c).occurs = Always
    { column: c,  case: Unfit,   have: E(c),  want: F.yields(c) }         where  c ∈ names(Rₙ),  E(c) ≰ F.yields(c)

E = exit(Rₙ)
```

- **Name order** is the order of the names' text, character by character: a name is an ASCII identifier, so it is the same in every implementation.
- **Judged at the exit.** `E(c)` is `Rₙ(c)` kept to the paths `F.yields` declares: a column a closed namespace of `F.yields` leaves out is released at the exit, so it is no shortfall. This is what makes `missing(F)` empty exactly when `exit(Rₙ) ≤ F.yields`. Unfit covers both ways a column can miss: Maybe where `F.yields` needs Always, and a type that doesn't fit; a namespace with a column too few, or one of the wrong type, is one Unfit shortfall at the namespace.
- **A Maybe output column** that `Rₙ` doesn't declare falls short of nothing: the exit gives a row without it, which `F.yields` allows.

## Problems

Validation reports every problem it finds ([Reports](../semantics/reports.md)), each as a record of one of two kinds:

- **A refused stage.** The fold stops at the first stage that doesn't apply, and reports that stage's refusal records, the same records an append of it to the stages before it would give with neither coercion rule permitted: its `stage`, `column` and `case`, the value's `origin`, and the coercion rule tried for the column, under `rule`, with `permitted` false ([Building a Flow](../semantics/building-a-flow.md#refusal-records)). So a refused stage says whether permitting a rule would help, as it does when the flow is assembled.
- **A document problem** ([Document Problems](problems.md#validation)), at a path into the flow's document:
  - `open_flow_row`, at `accepts.undeclared` or `yields.undeclared`: the flow's input or output is open. No stage is folded from an open input: every stage would be judged at a row state no flow has (stage 1 refused `OpenRow`, each of its edits `ParentOpen`), so the input's openness is reported once, and the report holds `R₀` alone. An open output doesn't stop the fold.
  - In complete mode, one per shortfall, at `yields.columns.<c>`: `output_absent` for Absent, `output_unfit` for Unfit.

- **By mode.** In prefix mode, a non-empty `missing` is not a problem: it is the list of what is left to do. In complete mode, each shortfall is a problem, and the report says so: it holds `missing` beside the problems.
- **When validation fails** short of the exit (a stage refused, or an open input or output), it returns its problems and the report as far as the fold got: `stages` and `value_ids` up to the last stage that applied, and no `missing`. So `missing` is given exactly when F is prefix well formed, in either mode.
- The coercions an append would apply are in the append's result ([Building a Flow](../semantics/building-a-flow.md)), not here.

### Why Report a Refused Stage as Its Append Would

- **Weighed:** the bare records of `T(Rᵢ₋₁)` (column and case alone); the records an append gives, with the value's origin and each coercion rule tried; and a vocabulary of validation's own.
- **Chosen:** the append's records. Checking a flow and assembling it judge the same stage at the same row state, so they say the same thing about it, and a tool that shows one shows the other; the rule tried says whether an assembly that permitted it would have taken the stage.
- **What it costs:** validating a refused stage tries the coercion rules for it, which the bare fold doesn't need. Only the first refused stage is judged: the stages after it have no row state to be judged at.

## Open {#validation-open}

- **What other settings a validator holds.**
