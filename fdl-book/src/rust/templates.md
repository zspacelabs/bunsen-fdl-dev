# The Template Reader

The Rust template reader is the `bunsen-fdl-templates` crate (every item at its root, `bunsen_fdl_templates::DocNode`, as in [the base crate](base.md)): YAML text to typed documents and templates, [template validity](../documents/templates.md#template-validity), `template_to_doc` with a caller's values and a definition environment, `interface`, `unbound`, `template_signature` and `doc_to_template` ([Templates](../documents/templates.md), [Reading and Writing](../documents/reading-and-writing.md)). It depends on [the base crate](base.md) for names, `ValueNode` and fdl's dtype list, and on `serde-saphyr` for YAML; never on the rows crate, a contracts crate or bunsen, so a document tool builds without a tensor library.

```text
text ──read_yaml_tree──▶ DocNode ──read_template──▶ XTemplateDoc
                           │
                           └──template_to_doc(values, env)──▶ XDoc ──doc_to_ir──▶ …
```

## Two Passes

- **Pass 1, YAML to a located tree.** `read_yaml_tree` reads the text into a `DocNode` tree in which every node and key has a line and a column. It is the only place YAML's scalar rules are applied: [YAML 1.2](../documents/reading-and-writing.md#yaml-12)'s core schema, the seven core tags, and integers within [the integer bound](../documents/reading-and-writing.md#the-integer-bound-an-implementation-gap). An integer literal and a float literal stay distinct in the tree (`Integer(i64)`, `Float(f64)`), so a later reader knows the literal's kind; no tag reaches the tree. Text that isn't YAML, a key written twice, and aliases that expand past the reader's limit stop the read, with one problem at `(root)`; every other problem (a tag, an integer out of range, a key that isn't text, an alias inside its own anchor) is reported at its path, all of them.
- **Pass 2, the tree to a typed document.** Each document type reads itself from the tree (`ReadDoc`), through a `DocReader` that collects every problem with its path and code and goes on past it. Every number is read in one place: an `i64` or `u64` field takes an integer, or a float with no fraction within [the integer bound](../documents/reading-and-writing.md#the-integer-bound-an-implementation-gap); an `f64` field takes either; text is never a number, so a quoted `'1'` is refused wherever a number stands. A `ValueNode` holds either literal as its one number case.
- **What pass 2 checks.** The form of [`parse_template`](../documents/reading-and-writing.md#parse_template), spellings included: a name is an [identifier](../contracts/terms.md#why-names-are-identifiers), a path is names joined by `.`, a process or check name is `snake_case` segments, a dtype and a dkind are [on fdl's lists](../contracts/terms.md#why-fdl-owns-its-dtypes), a tensor has an axis, an axis is a size or `_`. No field rule: a dkind that isn't its dtype's kind, `rank` beside `shape`, limits out of order are [`doc_to_ir`'s](../documents/reading-and-writing.md#form-and-field-rules), a contracts crate's, and the [template schema](../documents/schema.md) accepts exactly what pass 2 does, a test checks.

### Why the Event Parser

- **Weighed:** reading the text with serde-saphyr's deserializer (YAML 1.2 booleans, underscored numbers as text, unsupported tags refused, a wrapper that captures each node's tag, and each scalar's source text to correct the readings that differ from the core schema), or reading it from serde-saphyr's YAML event parser, the one its deserializer runs on, and resolving each scalar here.
- **Chosen:** the event parser. The deserializer stops at its first problem, with a position but no path, so every tag and every integer out of range can't each be reported at its path; a core tag on text it doesn't read (`!!int 1.5`) stops it; it decodes `!!binary`, and reads `0b11` as 3, readings the core schema doesn't make. The events give each scalar's text, its quoting and its tag, so the core schema is one function of the text, and pass 1 is the only place a scalar rule lives.
- **What it costs:** anchors, aliases, their limit and duplicate keys are this crate's code, beside the core schema's resolution; each is tested spelling by spelling against [YAML 1.2](../documents/reading-and-writing.md#yaml-12)'s table, and the corpus pins the same spellings for TypeScript. No dependency is added: the event parser comes with serde-saphyr.

## One Family of Document Types per Form

Each Doc type is written once, generic over a form: `RowContractDocOf<F: DocForm>`, where `RowContractDoc = RowContractDocOf<PlainForm>` and `RowContractTemplateDoc = RowContractDocOf<TemplateForm>`. The form says what a slot holds (`T`, or `Slot<T>`, a value or a reference) and what `$definitions` is (nothing, or a `DefinitionsDoc`), so each type has one reader and one writer. `#[derive]` can't bound these recursive types (a row holds columns, a column a type, a type a row): proving its bounds overflows. `Debug`, `Clone` and `PartialEq` come from the `derive-where` crate, bounded by `F: DocForm` alone, since the form's `Slot` already promises them.

A typed document keeps what was written, not what it means: `take` stays `take`, an omitted field stays omitted, and its writer emits the fields in the type's order. `doc_to_template` makes a document a template, escaping a config's `$ref` key as `$$ref`; `template_to_doc` gives it back.

## Template Operations Read the Tree

`template_validity`, `template_to_doc`, `interface`, `unbound` and `template_signature` take the template's located tree, and one of its four roots as a type: a flow, a signature, a transaction or a row contract (`TemplateRoot`, sealed: these four are the roots, and the walk each takes is the crate's own). The walk replaces each reference by what it names, reading every definition's value as its kind with the document readers of pass 2, then asks the judge (below) for the field rules. `template_to_doc` reads its result as the root's document type, so what it gives is a typed document.

- **Weighed:** walking the typed template, `XTemplateDoc`, from one form to the other; or walking the tree, and reading each value as its kind as it is reached.
- **Chosen:** the tree. A template with a broken part has no typed form, but the rest of it still has problems to report: a typo in one definition and a reference to a missing name in another are two problems of one run ([Every Problem, Once](../documents/problems.md#every-problem-once)). The walk reads each value once, goes around a value that failed ([Checking Around a Failed Value](../documents/templates.md#checking-around-a-failed-value)), and reports each problem at the node it is about, through `value`, under `$values.<name>` or at `$env[d].<name>`. The typed template stays `parse_template`'s result, and `template_signature`'s.
- **What it costs:** the walk knows the slot positions of the grammar by key, beside the readers that know them by type; a template built in code is written to its tree (`WriteDoc`) before an operation reads it. Reading the result as a typed document, `template_to_doc` refuses a template whose body's form is broken outside any definition: such a template is invalid ([Templates](../documents/templates.md)), and TypeScript's checks the same form before it returns.

## The Injected Judge

Template validity borrows two contract judgements: whether a definition's value is of its kind beyond its form (`doc_to_ir`'s field rules), and whether it fits its bound. Both are asked of a `DefinitionJudge`, which a contracts crate implements, so this crate names no IR type. Until one exists, the `testing` feature's stand-in judges the field rules of the definition kinds' documents (no more than one of `sig`, `row` and `list`, `checks` only on a leaf, a dkind its dtype's kind, one of `rank` and `shape`, limits in order and never NaN) and the book's fit ([Building a Flow](../semantics/building-a-flow.md)); the conformance runner uses it.

## Problems

Every refusal is a `DocProblems`, each problem a `DocProblem` with its path, its code (`DocProblemCode`: the list of [Document Problems](../documents/problems.md), whose categories it also carries; a test holds it to that page's tables), its related paths, a message, and, when read from text, its position. A `SourceMap` keeps a document's positions by path, to locate a problem found later. These are the crate's own types until a bunsen release brings the error model the categories come from; then each problem becomes a bunsen error of its category, as the book's problems page plans.

## Conformance

`crates/dev/fdl-conformance` runs the [conformance corpus](../documents/conformance.md) under `cargo test`, reading it with this crate's own reader: every case of `parse_template`, `template_validity`, `template_to_doc`, `interface`, `unbound` and `template_signature`, each checked against its expected file and its `result_equals` claim, with the stand-in judge. The cases of `doc_to_ir`, `apply`, `append`, `assemble` and `validate` are skipped, each counted by operation with its reason, until a Rust contracts crate implements them.
