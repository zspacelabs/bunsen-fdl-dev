# Namespaces

Exercises namespaces as scopes: paths in transactions, a namespace selected whole, per-leaf value ids, empty namespaces, and the refusals paths add ([RowContract](../contracts/row-contract.md), [RowTransactionContract](../contracts/row-transaction-contract.md), [Value IDs and Liveness](../semantics/runs.md)).

As written, it is a template ([Templates](../documents/templates.md)):

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b12-template.yaml}}
```

- ⓐ Two sigs, a row and a column, in one namespace of names.
- ⓑ A definition may refer to others: `bundle`'s columns use the sigs. It isn't marked `public`: the user may set `image` and `mask`, which are, and `bundle` follows them, but `bundle` itself is not part of the interface.
- ⓒ A `row` reference stands where a row contract goes: here a namespace's contract.
- ⓓ The same row, as the op's view of the namespace it selects whole.

Open in the explorer: [Templates](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/templates?example=b12-template).

`template_to_doc` gives:

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b12-flow.yaml}}
```

- ① A namespace: a scope of two leaves, each its own value.
- ② A Maybe namespace whose only column is Maybe: it may be absent, or present and empty.
- ③ Reaches inside `bundle`: updates `bundle.image` and leaves `bundle.mask` alone. Only `bundle.image` gets a new value id.
- ④ Selects `bundle` whole, as a namespace in the op's row, which reads both its leaves. Then it writes a new leaf into `bundle`, which is Always and closed.

Open in the explorer: [Flows](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/flows?example=b12-flow), [Append](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/append?example=b12-flow).

`Σ₂`, the value each leaf holds at the end:

| Path | Value id |
|----|----|
| `bundle.image` | Stage(1)/`bundle.image` |
| `bundle.mask` | Entry/`bundle.mask` |
| `bundle.score` | Stage(2)/`bundle.score` |
| `meta.host` | Entry/`meta.host`, when the input has it |

`bundle.mask` is read by stages 1 and 2. `yields`' `bundle` has no `mask`, so the exit releases it: no stage needs to drop it. `exit(R₂)` fits `yields`.

Rows of `accepts`, on `meta`:

- `meta` absent: satisfies.
- `meta` present and empty (`meta: {row: {}}`): satisfies. Presence is its own fact.

Transactions refused at `R₀`:

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b12-refused.yaml}}
```

- ⑤ `TargetConflict`: `bundle` is updated and `bundle.mask` dropped, and the two overlap. Paths in one transaction's edits may not overlap.
- ⑥ `ParentWeak`: `meta` may be absent, so there may be nowhere to put `meta.note`. A namespace is created only by writing it whole.

Op paths, at `R₀` ([Op Paths](../contracts/row-transaction-contract.md#op-paths)):

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b12-op-paths.yaml}}
```

- ⑦ With no op, select constructs the namespace `pair` in its row, Always and closed, and the identity writes it whole: `copy` holds `image`, Always, and `host`, Maybe, as each was read. `pair` takes no `?`; `host` takes one, as `meta` and `host` do in R₀. Each leaf keeps its value id: `copy.image` is Entry/`bundle.image`.
- ⑧ The same transaction, nested: a map value constructs the namespace its key names. It reads as ⑦, and is written as ⑦.
- ⑨ Op paths on both sides: select builds the namespace `in`, as `op.accepts` declares it, and the update reads `out.image` out of `op.yields`.
- ⑩ `TargetConflict`: `pair` and `pair.image` overlap. Each op path names one column of the op row.
