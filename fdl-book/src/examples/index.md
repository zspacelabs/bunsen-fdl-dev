# Annotated Examples

Worked examples, chosen to exercise every rule. Each YAML block is followed by notes keyed to its circled numbers (`# ①`); the circles are YAML comments, not notation. Where an example is written as a template first ([A Flow](flow.md), [Namespaces](namespaces.md)), the template's notes are lettered (`# ⓐ`) and cover only the template features; the expanded document after it keeps the numbered notes, and is what `template_to_doc` gives for the template. Rows are written in the examples' value form: each value by its description, as a `RowDescriptionDoc` writes it, with a value where checks or limits need one: `{f64: 1.5}` for a scalar, `value` beside a tensor's `shape`, and a bare tag (`f64`) for a scalar whose value isn't given.

Every YAML block here is included from the crate `fdl-book-snippets` (`crates/dev/fdl-book-snippets/snippets/examples/<id>.yaml`), whose tests validate each against the [Schema](../documents/schema.md).
