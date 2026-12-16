# Schema

fdl's documents are described by two JSON Schemas (2020-12, written in YAML and evaluated on YAML), one for each reading stage ([Reading and Writing](reading-and-writing.md)):

| Schema | `$id` | Root | Accepts exactly what |
|----|----|----|----|
| The template schema | `urn:fdl:schema:fdl-template.schema.yaml` | `RowProcessFlowContractTemplateDoc` | `parse_template` accepts: a template's form, `$definitions` blocks and `{$ref}` slots where [Templates](templates.md) allows them; every document is a template, so every document's form too. |
| The contract schema | `urn:fdl:schema:fdl-contract.schema.yaml` | `RowProcessFlowContractDoc` | `doc_to_ir` accepts: a resolved document, with no definitions and no slots, whose Doc types' field rules hold ([Type Documents](type-documents.md)). |

- **What the template schema pins.** Every key known, every variant a case, every value of its field's kind; names, paths and process names spelled as their rules say; a dtype and a dkind on [fdl's lists](../contracts/terms.md#why-fdl-owns-its-dtypes); a tensor with an axis; an integer of the form within [the integer bound](reading-and-writing.md#the-integer-bound-an-implementation-gap); a definition a record `{description?, value?, bound?, public?}`. Nothing more: no field rule, and no name resolved, since [template validity](templates.md#template-validity) (every reference resolves, private definitions have values, a config has no bound, each value is of its kind and fits its bound) belongs to neither stage.
- **What the contract schema adds.** No `$definitions` and no `{$ref}` anywhere; and the field rules JSON Schema can state: a type is exactly one of `sig`, `row` and `list`, with `checks` only beside `sig`; a tensor has exactly one of `rank` and `shape`, and its dkind is its dtype's kind; no `f64` limit is NaN; a label is one non-empty line; a `config` stands with a `process`; `project` stands alone, `carry` only beside it; an out path is marked on its last link only, a namespace key not at all, and a namespace it constructs holds an entry; `drop` names no path twice as written. It also holds the written forms fdl reads and writes beside documents: descriptions (`RowDescriptionDoc`, `ValueDescriptionDoc`), assembly rules (`AssemblyRulesDoc`) and refusal records (`AppendRefusal`).
- **How they share.** Each Doc type of the contract schema is its template form, `$ref`'d from the template schema by its `$id`, narrowed: its slots to the Doc types (a `{$ref}` map is none of them), `$definitions` refused, its field rules added. The names, the dtype lists, the numbers and free-form data are the template schema's alone. So the two can't disagree on form, every document the contract schema accepts the template schema accepts too, and a validator loads both.

The schemas and every annotated example live in the crate `fdl-book-snippets` (`crates/dev/fdl-book-snippets/snippets/schema/`), and this book includes them from there. Their tests, in Rust (`cargo test -p fdl-book-snippets`) and in TypeScript (`@fdl/schema`), check that each schema is a valid 2020-12 schema, that every example validates against the definition it is an instance of, and that each schema agrees with its stage **both ways**: over every input of the [conformance corpus](conformance.md) and every example, a document the stage accepts the schema accepts, and a document the stage refuses the schema refuses. The template schema is checked against Rust's `parse_template` on every input, and against the corpus's `parse_template` cases in TypeScript; the contract schema against TypeScript's `doc_to_ir` on every input, and against the corpus's `doc_to_ir` cases in Rust, until a Rust `doc_to_ir` exists. A case the schema and its stage disagree on is a failure, of the schema or, where the stage is wrong against this book, of the stage.

## What the Schemas Can't State

A schema checks data, one node against constants; some rules of each stage are not of that kind. They are listed here, and the both-ways tests read this same list. Most are listed by problem code: a document whose every problem carries a code listed for a schema is left out of that schema's comparison. A rule whose code is also raised for rules the schemas do state is listed by a name, with the corpus cases that show it: those cases' documents are left out, and a test fails if the schema and the stage come to agree on one, since the schema then states the rule. Either way the tests count and print what they leave out.

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/schema/unstated-rules.yaml}}
```

A rule not on the list is stated by its schema, and the tests hold it there. The named rule, `quoted_non_finite_float`, is one case of what no schema can see, how a scalar was written: JSON has no non-finite numbers, so a non-finite float reaches a schema as its YAML spelling (`.inf`, `-.inf`, `.nan`), as `ExtendedNumber` and `FloatNumber` expect, and a quoted `'.inf'`, text to fdl's readers, reaches it as the same string. Which written scalars are refused is the YAML reader's ([YAML 1.2](reading-and-writing.md#yaml-12)); the integers past [the integer bound](reading-and-writing.md#the-integer-bound-an-implementation-gap) are another case of it, listed by their code.

## Why Two Schemas

- **Weighed:** one schema of the template form, with the field rules it could state folded in (what fdl had: it refused some templates `parse_template` reads, accepted some documents `doc_to_ir` refuses, and so matched neither stage); one schema per stage, each written out in full; one per stage, the contract schema built on the template schema's definitions.
- **Chosen:** one per stage, sharing by `$ref`. Each schema then means one thing, a stage's acceptance, and a test holds it to that stage both ways; a tool that checks a template as it is written uses the template schema, and one that checks a document about to be read uses the contract schema. Building the contract schema on the template schema's definitions keeps form in one place.
- **What it costs:** the contract schema read alone resolves none of its references: a validator needs both. The narrowing style (`properties` beside a `$ref`) trips validators' strict modes that want a type declared beside its properties (Ajv's `strictTypes`), which `@fdl/schema` turns off. Some rules can't be stated at all (above), so neither schema stands in for its stage; each checks the same answer where the rule is about data.
- **What is planned:** nothing for the schemas themselves. A rule that moves between stages, or a new field rule, changes its schema with its stage and the list above, and the both-ways tests say where they differ.

## The Template Schema

The root is `RowProcessFlowContractTemplateDoc`; other definitions are reached as `urn:fdl:schema:fdl-template.schema.yaml#/$defs/<name>`, such as `RowContractTemplateDoc`, `RowTransactionContractTemplateDoc`, `SigTemplateDoc` or `Name`. Both schemas follow one rule: an entry for a type of this book is named as the book names it, `XTemplateDoc` in the template schema ([Templates](templates.md)) and `XDoc` in the contract schema, so each contract entry narrows the template entry of the same `X`; the other entries (names, numbers, slots, limits) are the schemas' own parts.

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/schema/fdl-template.schema.yaml}}
```

## The Contract Schema

The root is `RowProcessFlowContractDoc`; other definitions are reached as `urn:fdl:schema:fdl-contract.schema.yaml#/$defs/<name>`, named as [Type Documents](type-documents.md) names them, such as `RowContractDoc`, `RowTransactionContractDoc`, `SigDoc` or `AppendRefusal`.

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/schema/fdl-contract.schema.yaml}}
```
