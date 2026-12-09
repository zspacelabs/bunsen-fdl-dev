# Meet, Restriction and Descriptions

Exercises column meet, row restriction, and row descriptions with their exact contracts ([RowContract](../contracts/row-contract.md)), and the meet behind rules Extend and Strengthen ([Building a Flow](../semantics/building-a-flow.md)).

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b9-meet.yaml}}
```

- ① Four needs of one column, as several readers might have.
- ② A row holding more than `contract` declares.

Open in the explorer: [Rows](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/rows?example=b9-meet).

**Meet.**

- `a ∧ b` is `{type: {sig: {f64: {min: 0, max: 4}}, checks: [{check: finite}]}}`: required, because `b` is; the ranges intersect; `a`'s check is kept. It fits both `a` and `b`.
- `b ∧ c` has no meet: `b` allows at most 4, `c` at least 6.
- `a ∧ d` has no meet: an `f64` and an `i64` are different kinds.
- In a flow whose input declares `gain` as `a`, a later stage that reads `gain` with need `b` is a `WrongType`, and rule Strengthen's edit makes the input `a ∧ b`. A stage that reads it with need `d` stays refused: there is no meet.

**Restriction.**

- `row ⊨ contract` fails: `contract` is closed, and `row` holds `host`.
- `row ↾ contract` is `row` without `host`, and `row ↾ contract ⊨ contract to Checks` holds.

**Descriptions.**

- `exact(desc(row))` is closed, every column Always: `image` a tensor of shape `[3, 64, 64]` (every size fixed), `gain` an `f64` with no limits, `host` a `string`. `row ⊨ exact(desc(row)) to Sig` holds.
