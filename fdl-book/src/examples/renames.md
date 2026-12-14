# Renames, the Identity and Carry

Exercises a transaction with no op, a Project that carries, and the value ids both keep ([RowTransactionContract](../contracts/row-transaction-contract.md), [Value IDs and Liveness](../semantics/runs.md)).

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b10-renames.yaml}}
```

- ① No op: the identity on what it selects. `take` selects `seed` as `v` and drops it. `run_seed` is written from `v`, which holds `seed`'s value, so `run_seed` keeps `seed`'s value id: `Σ₁(run_seed) = {birth: Entry, name: seed}`. `seed` leaves the row.
- ② A duplicate: `level0` gets `level`'s value, and its id. `level` stays.
- ③ A Project with `carry`: `frame` is `image`, renamed, and every column it neither reads nor names is carried. `R₃ = {frame, run_seed, level, level0}`, which is the flow's `yields`.

Open in the explorer: [Flows](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/flows?example=b10-renames).

`Σ₃`, the value each name holds at the end:

| Name | Value id |
|----|----|
| `frame` | Entry/`image` |
| `run_seed` | Entry/`seed` |
| `level` | Entry/`level` |
| `level0` | Entry/`level` |

No stage made a value: every name at the end holds a value from the input, and `level` and `level0` hold the same one.
