# Documents

Discussed in [#13](https://github.com/zspacelabs/bunsen-fdl-dev/issues/13).

- **YAML shorthands**: shorter written forms for common cases, such as a column written as its bare sig, beside the one there is, `take` ([RowTransactionContractDoc](../../documents/type-documents.md#take)). `write_template` would still emit the canonical form ([Reading and Writing](../../documents/reading-and-writing.md)).
- **The full 64-bit integer range**: `I64` and `U64` limits and written values, and every integer literal in a document, free-form data included, lie within ±(2⁵³ − 1) for now, since a JavaScript reader holds numbers as doubles ([YAML 1.2](../../documents/reading-and-writing.md#yaml-12)). Lifting it needs readers that keep integers exact (`bigint` in TypeScript), and writers that write them back exactly.
- **Document versions**: a version or schema tag on a document, and whether one document may hold several flows.
- **Problem codes**: a stable, snake_case code on every problem `parse_template`, `template_to_doc` and `doc_to_ir` report, beside its path, as refusal records have their case ([Reports](../../semantics/reports.md)). The conformance corpus compares document problems by path alone until they have one ([Conformance](../../documents/conformance.md)).
- **More of the corpus**: conformance cases for `validate` and its report, satisfaction and fit, so every judgement of the book is pinned in files ([Conformance](../../documents/conformance.md)).
