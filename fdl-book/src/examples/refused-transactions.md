# Refused Transactions

Exercises every refusal a transaction earns alone, against [One Transaction, Start to Finish](transaction.md)'s R, and the refusals before any contract rule. Each entry is one transaction:

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b4-transactions.yaml}}
```

| Transaction | Refused as | Column | Rule broken |
|----|----|----|----|
| `unfed_input` | `OpMismatch` | `g` | every path of `op.accepts` is fed by an op path |
| `missing_output` | `OpMismatch` | `histogram` | `cod(write) ∪ cod(update) ⊆ paths(op.yields)` |
| `update_and_drop` | `TargetConflict` | `seed` | `dom(update) ∩ drop = ∅` |
| `open_op_row` | `OpenRow` | `op.accepts` | every op row of a flow is closed |
| `write_declared` | `WriteDeclared` | `seed` | `o ∈ dom(write) ⇒ o ∉ paths(R)` |
| `update_undeclared` | `UpdateUndeclared` | `mask` | `o ∈ dom(update) ⇒ o ∈ paths(R)` |
| `drop_undeclared` | `DropUndeclared` | `mask` | `o ∈ drop ⇒ o ∈ paths(R)` |
| `wrong_type` | `WrongType` | `gain` | `R(o) ≤ op.accepts(h)`: `f64` is not `i64` |
| `not_in_row` | `New` or `Gone` | `mask` | `select(h) = o ⇒ o ∈ paths(R)` |
| `required_read_of_optional` | `WeakInput` or `WeakStage` | `note` | `R(o) ≤ op.accepts(h)`: Maybe where Always is needed |
| `unmarked_read` | `Unmarked`, twice | `note`, `n` | a link Maybe on its side is marked `?` |
| `optional_read_of_optional` | accepted |  |  |

- ① Not well formed: the op and the bindings disagree. These are refused before R is looked at.
- ② An update releases the old value itself, so dropping the same name is a conflict, not a redundancy. So is writing and updating one name. `update_and_drop` reads `seed` with `take: {s: seed}`, which is `select: {s: seed}, drop: [seed]`: the drop is the shorthand's own, and conflicts the same. The lens form, which reads `seed` and puts the op's `s` back, is `select: {s: seed}, update: {seed: s}` ([Lens Laws](../contracts/row-transaction-contract.md#lens-laws)).
- ③ An op with an open `accepts`. `F wf` needs every op row of every stage closed ([RowProcessFlowContract](../contracts/row-process-flow-contract.md)).
- ④ One transaction can't tell `New` from `Gone`, or `WeakInput` from `WeakStage`: the case depends on the flow's history ([Assembly](assembly.md)). `required_read_of_optional` is written unmarked, as the op needs `n`: the refusal is about the row, and the case's fix (Strengthen, or a required output upstream) makes `note` Always.
- ⑤ The op accepts `n` as optional, so the read is sound, but its text doesn't say so: `note` may be absent in R, and `n` in the op row. Each side's link needs its `?` ([Marks](../contracts/row-transaction-contract.md#marks)).
- ⑥ The same read, marked: fine. When `note` is absent, the op row lacks `n`.

**Refused before any contract rule**, each with its path. `parse_template` refuses an unknown key or tag; `doc_to_ir` refuses a field rule of its Doc type ([Type Documents](../documents/type-documents.md)):

- `label: "two\nlines"`: `doc_to_ir`; a label is one line.
- `op: {config: {by: 2}}`: `doc_to_ir`; a config configures a process, and there is none.
- `{project: {a: a}, drop: [b]}`: `doc_to_ir`; `project` stands alone, with only `label` and `description`.
- `{select: {x: image}, take: {x: gain}}`: `doc_to_ir`, at `take.x`; `take` is shorthand for `select` and `drop`, and `x` names one op path twice ([RowTransactionContractDoc](../documents/type-documents.md#take)).
- `{occurs: sometimes, type: {sig: unit}}`: `parse_template`; `Occurs` is `always` or `maybe`.
- `{presence: maybe, type: {sig: unit}}`: `parse_template`; an unknown key.
