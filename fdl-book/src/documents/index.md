# Documents

How a contract is written and read, independent of any language or runtime:

| Chapter | What it answers |
| --- | --- |
| [Type Documents](type-documents.md) | The `{TYPE}Doc` types: the written form of each contract type, rendered as YAML. |
| [Templates](templates.md) | Definitions and references, and a template's interface: the form every document is written in. |
| [Schema](schema.md) | Two JSON Schemas written in YAML: the template schema, what `parse_template` accepts, and the contract schema, what `doc_to_ir` accepts; each checked against its stage both ways, and against every annotated example. |
| [Reading and Writing](reading-and-writing.md) | The operations from text to a runtime flow and back: `parse_template`, `template_to_doc`, `doc_to_ir`, `init`, and their inverses. |
| [Document Problems](problems.md) | What reading a document reports: each problem's path, its stable code and category, and the other places it involves; the list of codes. |
| [Validation](validation.md) | Judging a semantic value against the contract rules: validators, prefix and complete modes, and the report. |
| [Conformance](conformance.md) | The corpus every implementation is checked against: example documents, the operations run on them, and each result as a file. |
