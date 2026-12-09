# Lists

Exercises a list of records: its contract, satisfaction and fit, and the exact type found from its elements by join ([RowContract](../contracts/row-contract.md)).

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b11-lists.yaml}}
```

- ① A list of records: each element a row of three columns, at most three elements. The list is one value; its elements and their columns have no value ids of their own, and no transaction reaches them.
- ② A contract that asks only for each element's `label`, and admits more.
- ③ The second record has a column the first doesn't.

Open in the explorer: [Rows](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/rows?example=b11-lists).

`row ⊨ contract`:

- It fails at every depth: the second record holds `note`, and the element row is closed. Structure is checked inside a list as anywhere.
- Without `note`, it holds at every depth. With four records, it fails at `Sig`: the length is above `max_len`. With a `score` of 1.5, it fails at `Checks`: the element's limit.

Fit:

- `contract ≤ wider` holds: each record of `contract` is a record of `wider` (closed rows declaring `label` fit an open row asking only for it), and `wider` has no length bound.
- `wider ≤ contract` fails: `wider`'s records are open, and `contract`'s are closed.

The exact type, `exact(desc(row))`:

- Each record's exact type is a closed row of its own columns, every one Always. The second has `note`; the first doesn't.
- The list's element type is their join: closed, with `mask`, `label` and `score` Always, and `note` Maybe, since only one record declares it. Its length is exactly 2. `row` satisfies it to `Sig`.
