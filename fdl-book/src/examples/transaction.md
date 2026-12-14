# One Transaction, Start to Finish

Exercises [RowTransactionContract](../contracts/row-transaction-contract.md): every field of an `Open` action, well-formedness, applicability, the result contract, a filled transaction, and `Project`. The row state is R:

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b3-row-contract.yaml}}
```

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b3-transaction.yaml}}
```

- ① `label` and `description` are for readers; no rule reads them. The keys are in the order the Doc type lists them: `label, description, select, take, drop, write, update, op` ([RowTransactionContractDoc](../documents/type-documents.md#rowtransactioncontractdoc)).
- ② `select` maps op path ← outer path. `T wf` needs the op paths to be what `op.accepts` declares: here `{img, g}` both times. `T applies at R` needs each `R(o) ≤ op.accepts(h)`: `R(image) ≤ op.accepts(img)` and `R(gain) ≤ op.accepts(g)`.
- ③ `take` selects `gain` as `g`, and drops it: it moves into the op, and leaves the row. It is shorthand for `select: {g: gain}, drop: [gain]`, so ②'s rules read `g` as one of `select`'s op paths ([`take`](../documents/type-documents.md#take)). Written back, the transaction has `select: {img: image, g: gain}` and `drop: [gain]`.
- ④ `histogram` isn't in R, so it is written. A write to a declared name is refused (`WriteDeclared`, [Refused Transactions](refused-transactions.md)).
- ⑤ `image` is in R, so it is updated. The old value is released before the new one is bound.
- ⑥ The binding: the process that fills the op, and its config. No rule reads it. Without `process` the op is unbound: T checks and folds the same, and refuses to run. A `config` without a `process` is refused by `doc_to_ir`.
- ⑦ `peak` is neither written nor updated: the op yields it, and it is discarded.

So `reads(T) = {image, gain}`, `writes(T) = {histogram}`, `updates(T) = {image}` and `drops(T) = {gain}`. `seed` and `note` aren't named, so they are carried unchanged, `note` still Maybe. `T(R) = (R − {gain} − {image}) ⊎ {image ↦ op.yields(img), histogram ↦ op.yields(hist)}`:

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b3-result.yaml}}
```

Open in the explorer: [Rows](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/rows?example=b3-row-contract).

**Filling the op.** A process P whose `accepts` is `op.accepts` plus an optional `mask`, and whose `yields` is `op.yields`, fits: `op.accepts ≤ P.accepts`, since `mask` is Maybe and `op.accepts` is closed. T\[P\] never hands P a `mask`: the op row holds only what `select` and `take` put in it, `img` and `g`.

**Project.** A stage that keeps two columns of `T(R)`, renaming one:

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b3-project.yaml}}
```

It applies at `T(R)`, since `cod(K) = {image, histogram} ⊆ names(T(R))`. Its result is closed, with `picture` (the image's contract) and `histogram`. It drops `names(T(R)) − cod(K) = {seed, note}`. Beside `project` only `label` and `description` may stand; `project` with a `drop` is refused by `doc_to_ir`.
