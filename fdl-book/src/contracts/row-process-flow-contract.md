# RowProcessFlowContract

## Overview

A row process flow contract is a row process built from transactions: each stage acts on the flow's row, in order, from what the flow accepts to what it yields.

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/c4-row-process-flow-contract.yaml}}
```

- ① A `label`, a short name for the flow, and a `description`, prose for the reader.
- ② What the flow **accepts**: its row at entry, R₀. Closed, as every flow row is.
- ③ What it **yields**: only `mask`. At the exit, everything else (`image`, `level`) is released: `yields` is an implicit final select, so no stage drops what the output leaves out.
- ④ The **stages**, folded from R₀: `blur` updates `image`, so R₁ has a new `image`; `threshold` reads `image` and `level` and writes `mask`, so R₂ is `{image, level, mask}`. Each stage must apply at the row before it.

A flow is well formed when its stages fold from `accepts` and the result, kept to `yields`' paths, fits `yields`. A flow is itself a row process, with contract `{accepts, yields}`, and can fill another transaction's op. A flow under construction relaxes the last condition: its stages fold, and its `yields` is a target it need not reach yet.

## Types

```text
RowProcessFlowContract = {
  label: Label?,
  description: Markdown?,
  accepts: RowContract,
  yields: RowContract,
  stages: [RowTransactionContract],
}
```

- `RowProcessFlowContract`: A flow: a process contract, and the transactions that build it.
  - `label`: A display name.
  - `description`: Notes for readers.
  - `accepts`: The flow's input, R₀.
  - `yields`: The flow's output, Rₙ.
  - `stages`: The stages, in order; each is its transaction alone.

### `fold(R₀)` (Stage Fold: The Stage Contracts of F from Input R₀)

```text
fold(R₀) = R₀ … Rₙ      where  Rᵢ = Tᵢ(Rᵢ₋₁),  Tᵢ = F.stages[i]
```

### `exit(R)` (Implicit Final Select: R Kept to the Paths F.yields Declares)

```text
exit(R)       = keep(R, F.yields)
keep(R, Y)    = { c ↦ keep(R(c), Y(c)) | c ∈ names(R) ∩ names(Y) }
keep(C, C′)   = C with its namespace's columns kept to C′'s:  keep(R′, Y′)
                                     when both are namespaces and Y′ is closed
              = C                    otherwise
```

- The exit releases everything `yields` doesn't declare, inside namespaces too: a leaf of a namespace that `yields` declares closed, but without that leaf, is released at the exit. So no stage needs to drop what the output leaves out.
- A namespace that `yields` declares open is kept whole: every value it holds at the end of the fold is output, whether `yields` names it or not, and no release mode drops it early ([Value IDs and Liveness](../semantics/runs.md)).

### `F wf` (Flow Well-Formedness: F's Stages Fold from Its Input, and the Result, Kept to F's Output Names, Fits Its Output)

```text
F wf   ⇔   closed(F.accepts),  closed(F.yields)
           every op row of every Tᵢ is closed
           Tᵢ applies at Rᵢ₋₁,  for every i,  in  fold(F.accepts) = R₀ … Rₙ
           exit(Rₙ) ≤ F.yields
```

- Stage i has the contract `{accepts: Rᵢ₋₁, yields: Rᵢ}`. Stage contracts are never authored; an assembled flow may cache them, and the cache must equal the fold.
- A flow ends with an implicit select of `F.yields`'s names, with no renaming. A column of Rₙ that `F.yields` doesn't name, such as a parameter or a scratch value, is released there; no stage needs to drop it. A stage may still drop it earlier, with an identity op or a `Project`.
- The check is fit, not equality: a column Always in Rₙ fits one Maybe in `F.yields`; a Maybe column of `F.yields` may be absent from Rₙ; sigs fit as [Fit](row-contract.md#fit) says, so a fixed axis size on `F.yields` must be promised by whatever wrote the column. At run time the output row is `exit(rₙ)`, and `exit(rₙ) ⊨ F.yields to d`, so checks written on `F.yields` run at the exit.
- With no stages, `F wf ⇔ exit(F.accepts) ≤ F.yields`.
- The flow presents `{accepts: F.accepts, yields: F.yields}`, so it can fill another transaction's op.

```mermaid
flowchart LR
  R0["R₀ = F.accepts"] -- "T₁" --> R1["R₁"] -- "T₂" --> R2["…"] -- "Tₙ" --> RN["Rₙ"] -- "exit" --> Y["F.yields"]
```

No rule reads `label` or `description`. Document form: [RowProcessFlowContractDoc](../documents/type-documents.md#rowprocessflowcontractdoc).
