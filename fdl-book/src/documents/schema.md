# Schema

The shape of fdl documents, as JSON Schema 2020-12, written in YAML and evaluated on YAML. It describes the template form ([Templates](templates.md)), since every document is a template: what `parse_template` accepts ([Reading and Writing](reading-and-writing.md)). Like `parse_template`, it checks shape only: no field rule beyond shape, no name resolution, no contract rule.

The schema and every annotated example live in the crate `fdl-book-snippets` (`crates/dev/fdl-book-snippets/`), and this book includes them from there. Its tests check that the schema is a valid 2020-12 schema, that every example validates against the definition it is an instance of, and that documents `parse_template` refuses are refused: `cargo test -p fdl-book-snippets`.

The root is `RowProcessFlowContractTemplateDoc`; other definitions are reached as `#/$defs/<name>`, such as `RowContract`, `RowTransactionContractTemplateDoc`, `Sig` or `AppendRefusal`.

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/schema/fdl.schema.yaml}}
```
