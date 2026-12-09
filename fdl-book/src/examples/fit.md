# Fit

Exercises row fit, column fit and value-type fit ([RowContract](../contracts/row-contract.md)), and process fit ([RowProcessContract](../contracts/row-process-contract.md)).

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b2-contracts.yaml}}
```

- `A ≤ B` holds. `x` is Always in A and Maybe in B, and `Always ≤ Maybe`. `y` is the same in both. `z` is Maybe in B and absent from A, which is closed, so no row of A has a `z`.
- `B ≤ A` fails twice over: B's `x` is only Maybe where A needs Always, and B declares `z`, which closed A refuses.
- `A ≤ C` holds. A's `y` isn't declared by C, and C is open.
- `C ≤ A` fails. C is open and A is closed: a row of C may hold anything. A also requires `y`, which C doesn't declare.
- `C ≤ D` fails, though both are open. D declares `z` and C doesn't, so a row of C could hold a `z` of any value type. Fit is decided by the contracts, never by probing a row (`names(R₂) ⊆ names(R₁)`).
- `D ≤ C` holds. Both are open, C declares only `x`, and D's `x` fits it.
- A tensor's sig fits only an equal one. An `x` of rank 2 would fit none of these, and a check on A's `x` would change nothing: checks play no part in fit. Scalar limits fit by inclusion ([Scalar Kinds and Limits](scalars.md)).

Open in the explorer: [Rows](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/rows?example=b2-contracts).

Process fit turns the input side around. A process may accept more than the op gives it and yield more than the op passes on, but never less:

- `P = {accepts: B, yields: A}` fits `op = {accepts: A, yields: B}`. `P ≤ op ⇔ op.accepts ≤ P.accepts and P.yields ≤ op.yields`, that is, `A ≤ B` and `A ≤ B`; both hold.
- Swapped, `{accepts: A, yields: B} ≤ {accepts: B, yields: A}` needs `B ≤ A` on both sides, and fails.
