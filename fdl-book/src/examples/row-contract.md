# A Row Contract, and the Rows That Satisfy It

Exercises [RowContract](../contracts/row-contract.md): `occurs`, closed and open rows, the four sigs, checks, namespace values, validation depth, and releasing.

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b1-contract.yaml}}
```

- ① No `undeclared` key: the default, `deny`. The root is closed, so a row holds no column it doesn't declare.
- ② No `occurs` key: the default, `always`. Every row has an `image`, a rank-3 f32 tensor on a device.
- ③ A check, bound by name. It runs only at depth `Checks`, and plays no part in fit.
- ④ `occurs: maybe`: a row may lack `bias`, host tensor data of rank 1 (no rank 0, for now, since burn has none: [RowContract](../contracts/row-contract.md#types)). If it has one, the value must satisfy the column.
- ⑤ A namespace value, `Row(R′)`. Its contract is open: a `meta` must have a `run_id`, and may hold any other names.

A row that satisfies it at every depth:

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b1-row.yaml}}
```

Open in the explorer: [Rows](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/rows?example=b1-contract).

Each other row is r₁ with one change. `r ⊨ R to d` at each depth:

| Row | Change from r₁ | Variant | Sig | Checks | Why |
|----|----|----|----|----|----|
| r₁ | none | holds | holds | holds |  |
| r₂ | no `bias` | holds | holds | holds | `bias` is Maybe |
| r₃ | no `image` | fails | fails | fails | a required column is missing: structure, at every depth |
| r₄ | adds `note` | fails | fails | fails | undeclared, and the root is closed |
| r₅ | `meta` without `run_id` | fails | fails | fails | structure, inside the namespace |
| r₆ | `image` is `tensor_data` | fails | fails | fails | wrong variant |
| r₇ | `image` has dtype `f16` | holds | fails | fails | right variant, wrong sig |
| r₈ | `gain` has value 9 | holds | holds | fails | the sig is right; `in_range` fails |
| r₉ | `gain` is an `i64` | fails | fails | fails | wrong kind: `gain` is an `f64` |

Releasing waives a name and forbids it at once. `r₃ ⊨ R releasing {image}, to Checks` holds: `R − {image}` no longer asks for `image`, and r₃ doesn't hold one. `r₁ ⊨ R releasing {image}, to Checks` fails: r₁ still holds `image`, so `M ∩ dom(r) ≠ ∅`. [Value IDs, Liveness and Releasing](value-ids.md) shows where releasing comes from.
