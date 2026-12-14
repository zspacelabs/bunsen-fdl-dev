# Reading and Writing

Reading takes text to a runtime flow; running it is [Future Work](../beyond/future/run-semantics.md); writing takes a semantic value back to a document and its text ([`ir_to_doc` and `write_template`](#ir_to_doc-and-write_template)). Text is read as a template, which may define names and declare parameters ([Templates](templates.md)); `template_to_doc` resolves them away before `doc_to_ir`. Each operation returns every problem it finds, each with its path ([Reports](../semantics/reports.md)).

```text
text ──parse_template──▶ template ──template_to_doc──▶ document ──doc_to_ir──▶ semantic value ──init──▶ runtime form
                                                                                    │              (validates first)
                                                                                    └──validate──▶ report (no new value)       for tools
```

- **The usual path**, text to a runtime form, is `parse_template`, `template_to_doc`, `doc_to_ir`, `init`. It never calls `validate` on its own: `init` validates internally, so its refusals are validation's problems, with their paths and records.
- **`validate` on its own is for tools:** incremental building (`append`, `finalize`) and editors, which validate a semantic value as often as they like, with or without a document, and construct nothing.

| Operation | Takes | Gives | Refuses |
|----|----|----|----|
| `parse_template` | text | a template: a tree of the `{TYPE}TemplateDoc` types ([Templates](templates.md)) | an unknown key, an unknown tag, a value of the wrong shape, a `config` that isn't a `ConfigValue` |
| `template_to_doc` | a template, values for its interface, a scope | a document, with no references or definitions ([Templates](templates.md)) | an invalid template; an unfilled parameter; a value of the wrong kind |
| `doc_to_template` | a document | the document as a template | nothing |
| `doc_to_ir` | a document | its semantic value | a Doc type's field rule |
| `ir_to_doc` | a semantic value, legal or not | its document, in canonical form | nothing |
| `write_template` | a template | text | nothing |
| `validate` | a semantic value, a validator (which may hold binding interfaces) | a `ValidationReport` ([Validation](validation.md)) | a contract rule; with binding interfaces, a binding they refuse |
| `append` | a flow under construction, a transaction, assembly rules | the flow with the transaction as its next stage ([Building a Flow](../semantics/building-a-flow.md)) | a transaction that doesn't apply, with the refusal records of [Building a Flow](../semantics/building-a-flow.md) |
| `finalize` | a flow under construction | the flow, validated in complete mode ([Building a Flow](../semantics/building-a-flow.md)) | a flow whose stages don't reach its `yields` |
| `init` | a semantic value, a validator, a binding environment | its runtime form ([Binding](../semantics/binding.md)) | what `validate` refuses; a construction that fails |

## `parse_template`

Deserialization: text to a template. It checks form only:

- every key is known; an unknown key is refused; `$ref` and `$definitions` are known where [Templates](templates.md) allows them;
- every variant tag names a case: `occurs: sometimes` is refused;
- every value has the shape its field wants: a string, a number, a list or a map;
- every `config` is a `ConfigValue` ([Terms, Types and Judgements](../contracts/terms.md)): `config: 2`, `config: [1, 2]` and a date in a config are refused; `.nan` and `.inf` are accepted.

**YAML 1.2.** Documents are read with YAML 1.2's core schema: only `true` and `false` are booleans, so `y`, `yes` and `on` are names, not booleans, and a number with a leading `0` is decimal. The shape `parse_template` accepts is given as a JSON Schema in [Schema](schema.md).

**YAML anchors and aliases.** A compliant parser supports standard YAML anchor and alias expansion (`&name`, `*name`): an alias stands for a copy of the node its anchor marks, and the document holds the expanded tree. The expansion is one-directional. The document doesn't record what was shared, and `write_template` never emits an anchor or an alias, so text written with them reads back as the same document but is written out expanded. A parser may limit how far aliases expand, and refuses a document past that limit.

It applies no contract rule. It doesn't check a label's single line, a `config` without a `process`, a repeated name in `drop`, well-formedness, applicability or the fold, and it resolves no name.

## `doc_to_ir`

`doc_to_ir(d)` maps a document to its semantic value. It resolves document-only mechanics, such as `take`, which it expands into the `select` and `drop` it stands for ([RowTransactionContractDoc](type-documents.md#take)), applies the defaults, and checks each Doc type's field rules ([Type Documents](type-documents.md)): for example, a label is one non-empty line, a `config` needs a `process`, and a column's type has exactly one of `sig` and `row`. It checks no contract rule. The semantic value may be illegal; it is what an editor works on. A flow under construction and a finished flow share one document form, `RowProcessFlowContractDoc`, and one semantic value.

## `ir_to_doc` and `write_template`

The way back, for editors and tools that save their work. `ir_to_doc(x)` writes a semantic value as a document in canonical form: defaults omitted, keys in the order the Doc types list them, no shorthand. A transaction is written with `select` and `drop`, never `take`. `write_template` renders a template as text; a document is written as `doc_to_template` of it. Neither refuses: an illegal value is written as it is.

```text
doc_to_ir(ir_to_doc(x))     = x        for every semantic value x, legal or not
parse_template(write_template(t)) = t   for every template t
```

- **Lossless for what the value holds.** YAML syntax (comments, anchors and aliases) is gone after `parse_template`, and document-only mechanics (a reference by name, shorthand such as `take`, key order) are resolved away by `doc_to_ir`; neither is recovered: `ir_to_doc(doc_to_ir(d))` is `d`'s canonical form, not `d`.
