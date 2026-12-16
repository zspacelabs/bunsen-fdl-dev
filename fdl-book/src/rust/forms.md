# Four Forms per Concept

Each concept `X` of the contract spec has four Rust types:

| Type | What it is | Checked | Used by |
|----|----|----|----|
| `XTemplateDoc` | The written form ([Templates](../documents/templates.md)): `XDoc` with definitions and references. | shape, then template validity | [the template reader](templates.md): reading and writing text; template builders |
| `XDoc` | The document form ([Type Documents](../documents/type-documents.md)): no definitions or references. It may carry other document-only mechanics, such as shorthand (`take`). | shape only | `doc_to_ir`; doc builders |
| `XIr` | The data model: plain data, with every document mechanic resolved away and defaults filled in. It may hold an illegal state partway through an edit. It has no identity: two equal IRs are interchangeable. | by a validator, which makes no new value | editors, incremental tools, validation |
| `X` | The runtime form, made only by `init`, which validates first. It may be little more than a wrapper around the IR and its resolved bindings. | validated, then bound | runs |

- **Naming.** `X` is the contract spec's name. Use `X{Action|Purpose}` only where a bare `X` would be ambiguous.
- **No suffix on the IR.** An IR is a value. If editors later need addressable positions (cursors, diffs, comment anchors), an `XIrNode` or a path type is added beside it, not in place of it.
- **No checked-but-unbound type**. A flow under construction is a `RowProcessFlowContractIr` that validates in prefix mode; append is a step from one such IR to the next.
- **A flow under construction is held by a builder**, as a template or as an IR ([Builders](loading.md#builders)). The IR builder holds a `RowProcessFlowContractIr` and validates it with a prefix-mode `RowProcessFlowContractValidator`; `build_ir()` validates in complete mode, the semantics' `finalize`, and hands the IR back.
- **Free-form data follows CBOR's data model, in a type of its own.** `ciborium::value::Value` can't be `ValueNode` as it is: its `Float(NaN)` is unequal to itself, its maps are ordered pair lists that keep a duplicate key, and the orphan rule keeps [ValueNode Equality](../contracts/terms.md#valuenode-equality) off it. `ValueNode` is an enum of its own, in [the base crate](base.md), whose `PartialEq` is ValueNode Equality; the reader that makes one refuses byte strings, tags, non-text keys and duplicate keys. What the crates do, measured:
  - **YAML.** Documents are read by [the template reader](templates.md), from `serde-saphyr`'s YAML event parser, with YAML 1.2's core schema applied to each scalar's text ([YAML 1.2](../documents/reading-and-writing.md#yaml-12)). An integer literal within [the integer bound](../documents/reading-and-writing.md#the-integer-bound-an-implementation-gap) and a float literal stay distinct in its tree; an `i64` or `u64` field takes an integer or a float with no fraction, an `f64` field either, and a `ValueNode` holds either as its one number case. A quoted `'.inf'` or `'1'` is text, never a number, so `parse_template`'s refusals don't rest on serde's derives.
  - **Typed traversal.** ciborium's own deserializer is strict across number cases (`Float(3.0)` into a `u64` field fails), so turning a `ValueNode` into a typed config takes a traversal of its own that accepts an integral double for an integer field.
  - **JSON.** `serde_json` never fails on a non-finite number: it writes `null`. A conversion to `serde_json::Value` that fails on a non-finite number, with its path, is written by hand.
- **Serde types carry no contract rule**. Field rules, well-formedness and the fold are checked on the IR, never inside the deserializer.

## The Concepts

<table>
<thead>
<tr>
<th>Document form</th>
<th>IR</th>
<th>Runtime form</th>
</tr>
</thead>
<tbody>
<tr>
<td><code>RowContractDoc</code></td>
<td><code>RowContractIr</code></td>
<td><code>RowContract</code></td>
</tr>
<tr>
<td><code>UndeclaredDoc</code></td>
<td colspan="2"><code>Undeclared</code>: a closed enum, legal by construction, so the IR and the runtime form are one type</td>
</tr>
<tr>
<td><code>ColumnContractDoc</code></td>
<td><code>ColumnContractIr</code></td>
<td><code>ColumnContract</code></td>
</tr>
<tr>
<td><code>OccursDoc</code></td>
<td colspan="2"><code>Occurs</code>: one type, as for <code>Undeclared</code></td>
</tr>
<tr>
<td><code>SigDoc</code></td>
<td><code>SigIr</code></td>
<td><code>Sig</code></td>
</tr>
<tr>
<td><code>CheckRefDoc</code></td>
<td><code>CheckRefIr</code></td>
<td><code>CheckRef</code></td>
</tr>
<tr>
<td><code>RowProcessContractDoc</code></td>
<td><code>RowProcessContractIr</code></td>
<td><code>RowProcessContract</code></td>
</tr>
<tr>
<td><code>RowTransactionContractDoc</code></td>
<td><code>RowTransactionContractIr</code></td>
<td><code>RowTransactionContract</code></td>
</tr>
<tr>
<td><code>RowTransactionOpDoc</code></td>
<td><code>RowTransactionOpIr</code></td>
<td><code>RowTransactionOp</code></td>
</tr>
<tr>
<td><code>RowProcessFlowContractDoc</code></td>
<td><code>RowProcessFlowContractIr</code></td>
<td><code>RowProcessFlowContract</code></td>
</tr>
<tr>
<td><code>AssemblyRulesDoc</code></td>
<td colspan="2"><code>AssemblyRules</code>: one type</td>
</tr>
<tr>
<td><code>InputEditPolicyDoc</code></td>
<td colspan="2"><code>InputEditPolicy</code>: one type</td>
</tr>
</tbody>
</table>

A row with one IR and runtime type is one whose every value is legal by construction. That merge is not yet settled. `doc_to_ir` checks the Doc's field rules; validation, the contract rules ([Validation](../documents/validation.md)).
