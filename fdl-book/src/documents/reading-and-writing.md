# Reading and Writing

Reading takes text to a runtime flow; running it is [Future Work](../beyond/future/run-semantics.md); writing takes a semantic value back to a document and its text ([`ir_to_doc` and `write_template`](#ir_to_doc-and-write_template)). Text is read as a template, which may define names and declare parameters ([Templates](templates.md)); `template_to_doc` resolves them away before `doc_to_ir`. Each operation returns every problem it finds, each with its path and its code ([Document Problems](problems.md), [Reports](../semantics/reports.md)).

```text
text ──parse_template──▶ template ──template_to_doc──▶ document ──doc_to_ir──▶ semantic value ──init──▶ runtime form
                                                                                    │              (validates first)
                                                                                    └──validate──▶ report (no new value)       for tools
```

- **The usual path**, text to a runtime form, is `parse_template`, `template_to_doc`, `doc_to_ir`, `init`. It never calls `validate` on its own: `init` validates internally, so its refusals are validation's problems, with their paths and records.
- **`validate` on its own is for tools:** incremental building (`append`, `finalize`) and editors, which validate a semantic value as often as they like, with or without a document, and construct nothing.

| Operation | Takes | Gives | Refuses |
|----|----|----|----|
| `parse_template` | text | a template: a tree of the `{TYPE}TemplateDoc` types ([Templates](templates.md)) | YAML it doesn't read ([YAML 1.2](#yaml-12)): a tag other than the core ones, an integer past [the integer bound](#the-integer-bound-an-implementation-gap); a break of the form: an unknown key, a value of the wrong shape, a misspelled name or path, a dtype off fdl's list, a `config` that isn't a `ConfigValue`; never a field rule ([Form and Field Rules](#form-and-field-rules)) |
| `template_to_doc` | a template, values for its interface, a scope | a document, with no references or definitions ([Templates](templates.md)) | an invalid template, a body malformed outside any definition included (its form, not its field rules); an unfilled parameter; a value of the wrong kind, or one holding a reference or a `$definitions` block, each reported under `$values.<name>` |
| `doc_to_template` | a document | the document as a template | nothing |
| `doc_to_ir` | a document | its semantic value | a break of the form; a Doc type's field rule |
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
- every `config` is a `ConfigValue` ([Terms, Types and Judgements](../contracts/terms.md)): `config: 2` and `config: [1, 2]` are refused; `.nan` and `.inf` are accepted, and so is a date-like scalar such as `2026-12-07`, which is text ([YAML 1.2](#yaml-12)).

- every name, path and process or check name is spelled as its rule says, every dtype and dkind is on [fdl's lists](../contracts/terms.md#why-fdl-owns-its-dtypes), every tensor has an axis, and every integer of the form (a limit, a rank, an axis, a length) lies within [the integer bound](#the-integer-bound-an-implementation-gap), whether written as an integer or as a float with no fraction.

What `parse_template` accepts is given as a JSON Schema, the template schema, in [Schema](schema.md); what `doc_to_ir` accepts, as the contract schema. A schema sees the data the YAML reader gives; how a scalar is written, and which written scalars are refused, is the reader's ([YAML 1.2](#yaml-12)).

It applies no field rule and no contract rule. It doesn't check a label's single line, a `config` without a `process`, a repeated name in `drop`, a dkind against its dtype, well-formedness, applicability or the fold, and it resolves no name.

### Form and Field Rules

A document's rules are split between two stages, and each [problem code](problems.md#the-codes) is raised at one of them:

| Stage | Checks | Codes |
|----|----|----|
| `parse_template` | **Form**: what each node is, read off the node alone: known keys, the kind of each value, variants and words of closed lists, required fields, spellings (names, paths, bound names, dtypes and dkinds on fdl's lists, axes), no rank 0, integers within [the integer bound](#the-integer-bound-an-implementation-gap); a template's `$definitions` blocks, definition records and `{$ref}` slots | `unknown_key`, `wrong_kind`, `not_one_variant`, `unknown_variant`, `unknown_dtype`, `missing_field`, `bad_name`, `bad_path`, `rank_zero`, `named_axis`, `integer_out_of_range`, `bare_definition`, and the YAML codes |
| `doc_to_ir` | The form again, then the **field rules** of [Type Documents](type-documents.md): rules between fields of one node, or between nodes: a dkind is its dtype's kind, exactly one of `rank` and `shape`, exactly one of `sig`, `row` and `list`, `checks` only beside `sig`, a `config` with a `process`, `project` alone and `carry` beside it, limits in order and never NaN, a label on one line, marks where a path takes them, a constructed namespace with an entry, a path or a name written once | `field_conflict`, `misplaced_key`, `misplaced_mark`, `empty_namespace`, `not_one_line`, `dkind_mismatch`, `min_above_max`, `nan_limit`, `shape_mismatch`, `duplicate_path`, `mark_conflict`, `duplicate_name`; for a row's values, `integer_out_of_range` |

Template validity and `template_to_doc` read definitions' values as their kind, field rules included, so a definition's value whose field rule breaks makes the template invalid; a template's body outside any definition is read for its form only, and its field rules are left to `doc_to_ir`. An implementation whose reader checks form and field rules in one pass reports only the form's problems at `parse_template`, as the TypeScript one does.

- **Weighed:** checking everything that can be read off one node at `parse_template`, a dkind against its dtype, say (what the Rust reader first did); or the form alone there, every field rule at `doc_to_ir`.
- **Chosen:** the form alone. A template is read before its names resolve, and its field rules may need the values a caller gives; and one line between the stages lets each have one schema that accepts exactly what it accepts ([Schema](schema.md)).
- **What it costs:** a document whose dkind and dtype disagree passes `parse_template` and `template_to_doc`, and is refused only by `doc_to_ir`; an editor that wants to say so as the document is written calls `doc_to_ir`, or checks the contract schema.

### YAML 1.2

Documents are read with YAML 1.2's core schema. YAML 1.1 and the libraries that follow it read many plain scalars as something else (`yes` as a boolean, `017` as octal, `1_000` as a thousand, `2026-12-07` as a timestamp); the core schema gives every plain scalar one reading, so every implementation reads a text to the same tree.

| Written | Read as | Note |
|----|----|----|
| `true`, `false` (also `True`, `TRUE`, …) | a boolean | `y`, `yes`, `on` and `no` are text, so they are names |
| `~`, `null`, nothing | null | |
| `17`, `-3`, `017` | an integer | decimal: a leading `0` doesn't make it octal, so `017` is 17 |
| `0o17`, `0x1f` | an integer | octal 15 and hex 31; the core schema has no other bases, and no sign on them |
| `1.5`, `1e3`, `.inf`, `-.inf`, `.nan` | a float | |
| `1_000`, `2026-12-07`, `0X1F` | text | no core form matches them |
| `'.inf'`, `'1'` | text | quoted: a number field refuses it, though a schema sees `'.inf'` as the infinity's spelling ([Schema](schema.md#what-the-schemas-cant-state)) |
| `9007199254740993` | refused, at its path | an integer past [the integer bound](#the-integer-bound-an-implementation-gap) |
| `!!float 1`, `!!str 1` | the float 1, the text `"1"` | a core tag sets the kind |
| `!!binary …`, `!!timestamp …`, `!mine …` | refused, at its path | any tag but the core ones |

- **Tags.** The seven tags of the core schema are honored: `!!null`, `!!bool`, `!!int`, `!!float` and `!!str` on scalars, `!!seq` and `!!map` on lists and maps. A tag sets the scalar's kind: `!!float 1` is the float 1, `!!str 1` the text `"1"`; a text its tag doesn't read (`!!int 1.5`, `!!bool yes`) is refused. Any other tag (`!!binary`, `!!timestamp`, a custom `!mine`, the bare `!`) is refused at its path. The core tags name exactly the kinds of the data model; another tag brings a type it has no case for (bytes, a timestamp), or one only its own reader knows.
- **Dates are text.** A date-like scalar is text, in a config as anywhere: the core schema has no timestamp type. Only an explicit `!!timestamp` is refused, as any other tag is.
- **The integer bound.** An integer literal beyond ±(2⁵³ − 1) is refused at its path (`integer_out_of_range`), wherever it stands, free-form data (a `config`, a `value_node`) included; it is never rounded. A float literal is never refused for its size. The bound is an implementation gap, not a rule of fdl's: [the integer bound](#the-integer-bound-an-implementation-gap).
- **A literal's kind is kept.** The reader keeps whether a number was written as an integer or a float. An `i64` or `u64` field takes an integer, or a float with no fraction (`3.0`); it refuses one with a fraction, and text (a quoted `'3'`). An `f64` field takes either. A `ValueNode` holds either as its one number case.
- **Keys are text.** A key is its scalar's text as written (`0x1f: a` has the key `0x1f`, `1: a` the key `1`); a list or a map as a key is refused, and so is a key written twice.

**YAML anchors and aliases.** A compliant parser supports standard YAML anchor and alias expansion (`&name`, `*name`): an alias stands for a copy of the node its anchor marks, and the document holds the expanded tree. The expansion is one-directional. The document doesn't record what was shared, and `write_template` never emits an anchor or an alias, so text written with them reads back as the same document but is written out expanded. A parser may limit how far aliases expand, and refuses a document past that limit.

### The Integer Bound, an Implementation Gap

Every integer a document holds lies within ±(2⁵³ − 1), for now. This is a gap in what fdl's readers can carry, not a rule of fdl's: nothing in the contracts or their judgements needs it, and a later data model would lift it. Until then it holds alike in every implementation, wherever an integer is read:

- an integer literal, wherever it stands, free-form data (a `config`, a `value_node`) included, refused by the YAML reader;
- an integer of the form (a limit, a rank, an axis, a length), written as an integer or as a float with no fraction (`{u64: {max: 1e20}}`), refused by `parse_template`;
- an `i64` or `u64` value of a row written in a document as a float with no fraction, refused by `doc_to_ir`.

Each is `integer_out_of_range` at its path ([Document Problems](problems.md)); none is rounded. A float literal is never refused for its size: it is a float, and a float field or free-form data takes it as one. A row built by a program holds any `i64` or `u64`; only what a document writes is bounded.

- **The cause.** Documents are read into the JSON data model, as JSON and YAML parsers give it, and its Number is a double. Past 2⁵³ a double holds only some integers: read as a double, `9007199254740993` is `9007199254740992`. The parsers fdl's readers stand on share that model (a JavaScript parser gives every number as a double), and so do the [JSON Schemas](schema.md), which see one number for `9007199254740993` and `9007199254740993.0`. Within ±(2⁵³ − 1) every reader holds an integer exactly, so every implementation reads the same number from the same text, and compares limits alike.
- **Why not carry them.** Keeping such integers exact would need a second number pathway through every reader: a parser mode that hands big literals over as text or as big integers, an integer case of `ValueNode` beside its one number case, and the schemas and both-ways tests checking around them, all for values that don't fit the data model the documents are read into in the first place. Refusing them keeps one parse pathway; refusing rather than rounding keeps every implementation's answer the same, where rounding would make the answer depend on the parser.
- **What it costs.** A document can't state an `I64` or `U64` limit, or write a row's `i64` or `u64` value, past ±(2⁵³ − 1): `{u64: {max: 18446744073709551615}}` is refused. Free-form data can carry a larger integer only as a float, which rounds it, or as text.
- **What is planned.** fdl's own data model for numbers, with exact integers past 2⁵³ ([Future Work](../beyond/future/documents.md)), which would lift the bound.

## `doc_to_ir`

`doc_to_ir(d)` maps a document to its semantic value. It resolves document-only mechanics, such as `take`, which it expands into the `select` and `drop` it stands for ([RowTransactionContractDoc](type-documents.md#take)), applies the defaults, and checks each Doc type's field rules ([Type Documents](type-documents.md)): for example, a label is one non-empty line, a `config` needs a `process`, and a column's type has exactly one of `sig` and `row`. It checks no contract rule. The semantic value may be illegal; it is what an editor works on. A flow under construction and a finished flow share one document form, `RowProcessFlowContractDoc`, and one semantic value.

## `ir_to_doc` and `write_template`

The way back, for editors and tools that save their work. `ir_to_doc(x)` writes a semantic value as a document in canonical form: defaults omitted, keys in the order the Doc types list them, no shorthand. A transaction is written with `select` and `drop`, never `take`. `write_template` renders a template as text; a document is written as `doc_to_template` of it. Neither refuses: an illegal value is written as it is.

```text
doc_to_ir(ir_to_doc(x))     = x        for every semantic value x, legal or not
parse_template(write_template(t)) = t   for every template t
```

- **Lossless for what the value holds.** YAML syntax (comments, anchors and aliases) is gone after `parse_template`, and document-only mechanics (a reference by name, shorthand such as `take`, key order) are resolved away by `doc_to_ir`; neither is recovered: `ir_to_doc(doc_to_ir(d))` is `d`'s canonical form, not `d`.
