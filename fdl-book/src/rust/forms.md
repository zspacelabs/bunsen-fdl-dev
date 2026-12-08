# Four Forms per Concept

Each concept `X` of the contract spec has four Rust types:

| Type | What it is | Checked | Used by |
|----|----|----|----|
| `XTemplateDoc` | The written form ([Templates](../documents/templates.md)): `XDoc` with definitions and references. | shape, then template validity | serde: reading and writing text; template builders |
| `XDoc` | The document form ([Type Documents](../documents/type-documents.md)): no definitions or references. It may carry other document-only mechanics, such as shorthand. | shape only | `doc_to_ir`; doc builders |
| `XIr` | The data model: plain data, with every document mechanic resolved away and defaults filled in. It may hold an illegal state partway through an edit. It has no identity: two equal IRs are interchangeable. | by a validator, which makes no new value | editors, incremental tools, validation |
| `X` | The runtime form, made only by `init`, which validates first. It may be little more than a wrapper around the IR and its resolved bindings. | validated, then bound | runs |

- **Naming.** `X` is the contract spec's name. Use `X{Action|Purpose}` only where a bare `X` would be ambiguous.
- **No suffix on the IR.** An IR is a value. If editors later need addressable positions (cursors, diffs, comment anchors), an `XIrNode` or a path type is added beside it, not in place of it.
- **No checked-but-unbound type**. A flow under construction is a `RowProcessFlowContractIr` that validates in prefix mode; append is a step from one such IR to the next.
- **A flow under construction is held by a builder**, as a template or as an IR ([Builders](loading.md#builders)). The IR builder holds a `RowProcessFlowContractIr` and validates it with a prefix-mode `RowProcessFlowContractValidator`; `build_ir()` validates in complete mode, the semantics' `finalize`, and hands the IR back.
- **Free-form data is CBOR's value type.** A `ValueNode` is a `ciborium::value::Value` holding only what `ValueNode` allows, checked where one is read: no integers as such, byte strings, tags or non-text keys. Documents are read with `serde-saphyr`, with YAML 1.2 booleans (`strict_booleans`) and non-finite floats passed through, so YAML deserializes straight into it with NaN and the infinities intact. `serde_json::Value` is a conversion at the edges, which fails on a non-finite number.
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
