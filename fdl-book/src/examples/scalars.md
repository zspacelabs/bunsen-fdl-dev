# Scalar Kinds and Limits

Exercises the scalar kinds, `value_node`, `ext`, limits in satisfaction, and sig fit by inclusion ([RowContract](../contracts/row-contract.md)).

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b8-scalars.yaml}}
```

- ① An `f64` between 0 and 4, NaN and the infinities refused.
- ② A kind with no limits is written as its bare tag.
- ③ An external type: fdl judges its type name, never its contents.
- ④ Free-form data: any tree of `ValueNode`s, the infinities included.

Open in the explorer: [Rows](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/rows?example=b8-scalars).

Each other row is `row` with one change. `r ⊨ contract to d` at each depth:

| Row | Change | Variant | Sig | Checks | Why |
|----|----|----|----|----|----|
| s₁ | none | holds | holds | holds |  |
| s₂ | `gain` is 9 | holds | holds | fails | above `max`: limits are checked at Checks |
| s₃ | `gain` is `.inf` | holds | holds | fails | not finite |
| s₄ | `name` is `gaussian_blur` | holds | holds | fails | longer than `max_len` |
| s₅ | `gain` is an `i64` | fails | fails | fails | wrong kind |
| s₆ | `model` is an `ext` named `other` | fails | fails | fails | an Ext's type name is checked with its kind |
| s₇ | `gain` given as a bare `f64`, no value | holds | holds | unknown | limits need the value |
| s₈ | `stats` is a `string` | fails | fails | fails | a `value_node` column holds a tree, not a string |
| s₉ | `name` is eight `𝄞` | holds | holds | holds | length counts code points: 8, though UTF-16 writes it as 16 units |

Sig fit, with each as the sig of a one-column contract:

- `narrow ≤ gain's sig` holds: 0..1 lies within 0..4, and both are finite.
- `gain's sig ≤ narrow` fails: 0..4 does not lie within 0..1.
- `unfenced ≤ gain's sig` fails: gain's sig requires `finite`, and `unfenced` doesn't promise it.
- `gain's sig ≤ wide` holds, and so does `unfenced ≤ wide`: `wide` asks for no `finite`.

Limits and configs, by the F64 limits ([RowContract](../contracts/row-contract.md)) and the [ValueNode Equality](../contracts/terms.md#valuenode-equality) rule:

- `.nan` fails `unfenced` at Checks, though `unfenced` asks for no `finite`: NaN lies within no range, so any limit refuses it. A bare `f64` holds it, and `.inf` holds `{f64: {min: 0}}`.
- `{f64: {min: .nan}}` is refused, by the contract schema and by `doc_to_ir` (a field rule: `parse_template` and the template schema take it): limits must be orderable, and a NaN limit would make a sig that doesn't even fit itself. `{f64: {min: -.inf}}` is a limit.
- `{check: in_range, config: {hi: .inf}}` and `{check: in_range, config: {hi: -.inf}}` are two checks, and the meet of two leaves carrying one each keeps both. `{lo: 0, hi: 1}` and `{hi: 1, lo: 0}` are one config, so the meet keeps one check.
