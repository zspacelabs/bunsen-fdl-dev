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
  - `value_ids`: `Σ₀ … Σₙ`, the value each name holds after each stage ([Value IDs and Liveness](../semantics/runs.md)).
  - `missing`: `missing(F)`: what still stands between the stages and `F.yields`. Empty exactly when `exit(Rₙ) ≤ F.yields`.
- `Shortfall`: One output column the stages don't yet give.
  - `column`: The column of `F.yields`.
  - `case`: How it falls short.
  - `have`: `Rₙ(c)`, when `Rₙ` declares it.
  - `want`: `F.yields(c)`.
- `ShortfallCase`: How an output column falls short.
  - `Absent`: Required by `F.yields`, and not in `Rₙ`.
  - `Unfit`: In `Rₙ`, but `Rₙ(c) ≰ F.yields(c)`.

### `missing(F)` (Shortfall: The Output Columns the Stages Don't Yet Give)

```text
missing(F)   holds, for each c ∈ names(F.yields), in name order (a namespace is one column here, judged by its contract):
    { column: c,  case: Absent,  want: F.yields(c) }                where  c ∉ names(Rₙ),  F.yields(c).occurs = Always
    { column: c,  case: Unfit,   have: Rₙ(c),  want: F.yields(c) }  where  c ∈ names(Rₙ),  Rₙ(c) ≰ F.yields(c)
```

- **By mode.** In prefix mode, a non-empty `missing` is not a problem: it is the list of what is left to do. In complete mode, each shortfall is a problem, and the report says so.
- **When validation fails,** it returns its problems ([Reports](../semantics/reports.md)) and the report as far as the fold got: `stages` and `value_ids` up to the last stage that applied, and no `missing`.
- The coercions an append would apply are in the append's result ([Building a Flow](../semantics/building-a-flow.md)), not here.

## Open {#validation-open}

- **What other settings a validator holds.**
