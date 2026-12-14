# Tensor Shapes

Exercises axis sizes in a tensor sig: satisfaction at `Sig`, axis fit by inclusion, meet and join axis by axis, and a fixed size through a flow ([RowContract](../contracts/row-contract.md)).

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b13-shapes.yaml}}
```

- ① Three channels, of any height and width. A fixed size is an integer; `_` is any size.
- ② `rank: 2` is `shape: [_, _]`, and the writer writes it so.
- ③ Sigs to compare, each the sig of a one-column contract.
- ④ `dilate` reads and writes `mask` at rank 2: no size of `mask` is promised, and none is needed.
- ⑤ `classify` reads `image` as `[3, _, _]`, and yields `[10]`. Its process must promise `[10]` for the op's `yields`.

Open in the explorer: [Rows](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/rows?example=b13-shapes).

Each other row is `row` with one change. `r ⊨ contract to d` at each depth:

| Row | Change | Variant | Sig | Checks | Why |
|----|----|----|----|----|----|
| t₁ | none | holds | holds | holds |  |
| t₂ | `image` is `[4, 64, 64]` | holds | fails | fails | axis 0 is 4, where 3 is wanted |
| t₃ | `image` is `[3, 64]` | holds | fails | fails | rank 2, where 3 is wanted |
| t₄ | `mask` is `[32, 32]` | holds | holds | holds | `mask`'s sizes are `_` |
| t₅ | `mask` is `[64, 64, 1]` | holds | fails | fails | rank 3, where 2 is wanted |

Sizes are metadata: each verdict above is the same for the row's description alone, with no values given.

Sig fit, meet and join:

- `rgb ≤ any3` holds; `any3 ≤ rgb` fails: `_` promises no size. `rgba ≤ rgb` fails: 4 is not 3.
- `rgb ∧ square = [3, 64, 64]`; `rgb ∧ rgba` is undefined.
- `rgb ∨ rgba = any3`, and `rgb ∨ square = any3`: sizes that differ join to `_`.
- `exact(desc(row))` pins every size: `image` `[3, 64, 64]`, `mask` `[64, 64]`.

The flow is well formed: `image`'s 3 is carried from `accepts` past `dilate_mask`, which doesn't touch it, to `classify`. Changed:

- If `accepts` gave `image` as `rank: 3`, `classify`'s select would be refused (`WrongType`): `_` doesn't fit 3. Built with rule Strengthen, the input is narrowed to the meet, `[3, _, _]`.
- If a stage before `classify` updated `image` through an op yielding `rank: 3`, `classify` would be refused, and no rule narrows a stage's output: that op must yield `[3, _, _]`, and its process promise it.
- A generic classifier, `[_, _, _] → [_]`, doesn't fit `classify`'s op: its `yields` promises no 10. This is the cost of sizes without names ([Why Axis Sizes, and Not Names](../contracts/row-contract.md#why-axis-sizes-and-not-names)).
