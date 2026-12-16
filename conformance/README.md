# The fdl Conformance Corpus

Example contracts, flows and templates, the operations of the fdl book run on them, and the result of each, stored
as files. Every implementation of fdl runs the same cases and checks its results against the same files, so two
implementations agree exactly when both pass, and a new implementation needs only a runner. The corpus belongs to no
one language: this page is all a runner's author needs.

What each operation means is the book's ([Reading and Writing](../fdl-book/src/documents/reading-and-writing.md),
[Templates](../fdl-book/src/documents/templates.md), [Building a Flow](../fdl-book/src/semantics/building-a-flow.md),
[Validation](../fdl-book/src/documents/validation.md));
the corpus only pins what it gives on these inputs.

## Layout

| Path | What |
|----|----|
| `cases/<name>.yaml` | Case files: each a list of cases, one operation each. |
| `documents/` | The corpus's own example documents, larger than the book's. Each starts with a one-line comment saying what it exercises. |
| `expected/<case file>/<case id>.yaml` | One expected result per case, written by a runner's bless mode and reviewed as a diff. |

Cases also read the book's own examples where they are, in `crates/dev/fdl-book-snippets/snippets/examples/` and
`snippets/flows/` (the book includes those files, so they stay there): every outcome the book's examples state is
pinned here too.

| Case file | What it pins |
|----|----|
| `parse-template.yaml` | `parse_template`: form problems; names, dtypes and rank; and YAML 1.2 as fdl reads it (scalars, tags, integers, keys, anchors). |
| `doc-to-ir.yaml` | `doc_to_ir`'s field rules, each broken alone in a document whose form `parse_template` reads. |
| `templates.yaml` | Template validity, `template_to_doc` with caller values, `interface`, `unbound`, `template_signature`, on the book's templates and small inline ones. |
| `templates-environments.yaml` | `template_to_doc` and validity with a definition environment. |
| `book-examples.yaml` | `doc_to_ir` of the book's documents, `apply` of its transactions, `append` of Assembly's candidates under each rule set, and `assemble` and `validate` (both modes) of every example flow. |
| `examples.yaml` | The documents in `documents/`: templates checked, listed and expanded, their expansions read, assembled and validated, and refused documents. |
| `validate.yaml` | `validate` on small variations of the book's flows: each case of a shortfall, a namespace judged whole, one flow in both modes, a fold that stops, an open input or output. |

## Reading YAML

Case files, documents and expected files are YAML read by the book's rules
([YAML 1.2](../fdl-book/src/documents/reading-and-writing.md#yaml-12)): the YAML 1.2 core schema, an integer literal
within ±(2⁵³ − 1), only the core tags, a key written twice refused. A YAML 1.1 reader gets some of them wrong: it reads
`2026-12-07` as a date, `yes` as a boolean, `017` as octal. A runner reads the corpus with its implementation's own
document reader, or one configured to these rules.

## Case Files

```yaml
label: Templates                       # a title
cases:
  - id: a_callers_value_replaces_the_default   # snake_case, unique in the file: the expected file's name
    why: optional, one line               # what the case shows, when the id doesn't say it
    operation: template_to_doc            # one of the operations below
    template: {file: crates/dev/fdl-book-snippets/snippets/examples/b5-template.yaml}
    values: {smoothing: {sigma: 3}}       # the operation's other arguments
    result_equals:                        # optional: a claim about the result, checked by every runner
      file: crates/dev/fdl-book-snippets/snippets/examples/b5-flow.yaml
      edits: [{set: "stages[0].op.config", to: {sigma: 3}}]
```

A runner refuses a case file, or a case, with a key this page doesn't describe, an unknown operation, a missing
argument or an id used twice: the corpus is then malformed, which is a different failure from a wrong result.

### Inputs

Every document argument is an input, one of:

| Input | The document |
|----|----|
| `{text: "…"}` | YAML text, read by the implementation. |
| `{file: path}` | A file, by its path from the repository root. |
| `{inline: …}` | The value written in the case file. |
| `{result_of: id}` | The `result` of an earlier, accepted case of the same file. A runner takes it from that case's expected file, so it can run this case without running that one's operation. |

`file`, `inline` and `result_of` may add `key`, a path into the document (a map of examples, say), and `edits`, made
in order to a copy: `{set: path, to: value}` replaces or adds the node at `path`; `{remove: path}` removes it, an
item of a list included. A path is keys joined by `.`, list items as `[i]` (`stages[0].op.config`); a key holding
`.` or `[` can't be reached. A whole `{file}` with no `key` or `edits` is also text, which `parse_template` reads as
such; every other operation reads it as a document.

### Operations

| Operation | Arguments | An accepted result |
|----|----|----|
| `parse_template` | `input`, `concept?` | the template, as read |
| `template_validity` | `template`, `env?` | none: the template is valid |
| `template_to_doc` | `template`, `values?`, `env?` | the document, references replaced and `$definitions` removed, everything else as written |
| `interface` | `template` | its entries, in order: `{name, kind, description?, bound?, value?}`, bound and value as written; refused for an invalid template, with its validity problems |
| `unbound` | `template` | the entries of `interface` with no value; refused as `interface` is |
| `template_signature` | `template` | the signature template; refused for an invalid template, with its validity problems |
| `doc_to_ir` | `document`, `concept?` | the semantic value, written by `ir_to_doc` in canonical form |
| `apply` | `row`, `transaction` | `T(R)`: the row contract after the transaction, in canonical form |
| `append` | `flow`, `transaction`, `rules?` | `{edits, row}`: the edits made to the flow's input, and the row state after the new stage |
| `assemble` | `flow`, `rules?` | `{accepts, stages}`: the flow's input after every edit, and `{edits, row}` for each stage appended, in order |
| `validate` | `flow`, `mode` | the report, `{stages, value_ids, missing?}`: each stage contract in canonical form, `R₀` first; each `Σᵢ` as a map from leaf path to `{birth, name}`; `missing` the Shortfall records `{column, case, have?, want}`, left out when the flow isn't prefix well formed |

- `concept` names the document's form: `row_process_flow_contract` (the default), `row_transaction_contract` or
  `row_contract`.
- `values` maps a public definition's name to the caller's value for it ([Templates](../fdl-book/src/documents/templates.md)).
  Every problem with one is under `$values.<name>`.
- `env` is a definition environment: `{defs: {name: {kind, value}}, parent?}`, `kind` a definition kind, `parent`
  another environment, the outer one. Level d, 0 the innermost, reports its entries at `$env[d].<name>`.
- `mode` is `complete` or `prefix`, the flow validator's mode. A `birth` is `entry` or `{stage: k}`; a shortfall's
  `case` is `absent` or `unfit`, its `have` and `want` canonical column documents.
- `rules` is an `AssemblyRulesDoc`: `{extend?, strengthen?}`, each `deny` (the default), `allow` or `{named: [names]}`.
- An edit to the flow's input is `{rule, column, before?, after}`: `rule` `extend` or `strengthen`, `column` its path,
  `before` the column it replaced (none for `extend`), `after` the column it made, each as a canonical column document.
- `apply`, `append`, `assemble` and `validate` take documents that read: a flow, a transaction or a row that `doc_to_ir` refuses is the
  corpus's mistake, not a result. `assemble` takes a flow with at least one stage. `assemble` appends the flow's stages
  one by one to the flow with its input and output and no stages, and stops at the first that isn't appended.

**`parse_template`'s inputs.** `parse_template` checks form alone; a field rule's code is `doc_to_ir`'s
([Form and Field Rules](../fdl-book/src/documents/reading-and-writing.md#form-and-field-rules)). A runner whose reader
checks form and field rules in one pass reports only the form's problems for this operation, and one without a template
reader of its own may read a flow template through `template_to_doc`, which checks the document it gives for its form:
the corpus's `parse_template` cases are written so that this gives the same answer. Each input is a valid template
apart from the problems it is about, with no unbound definition, and template syntax only in a flow.

## Expected Files

```yaml
outcome: accepted          # accepted, refused, or invalid (append and assemble: a flow that isn't prefix well formed)
result: …                  # accepted: the result above; assemble and validate: as far as it got, whatever the outcome
problems:                  # refused: every problem, in its canonical order
  - path: $values.smoothing
    code: wrong_kind
```

Each starts with a comment naming its case. Results compare by **ValueNode Equality**: numbers by value (one NaN; 0
equals -0; an integer and a float of the same value are equal, since not every implementation keeps a number's kind),
maps by their keys whatever their order, lists in order, everything else exactly.

**Problems compare by their structure, never their message.** Messages are each implementation's own; what is
compared is where a problem is and what case it is:

| Operations | A problem | Its order |
|----|----|----|
| `parse_template`, `template_validity`, `template_to_doc`, `interface`, `unbound`, `template_signature`, `doc_to_ir` | `{path, code, related?}`: the path into the document (`(root)` for the whole text), as the book writes paths, a caller's value's under `$values.<name>`, an environment entry's at `$env[d].<name>`; the problem's code; and its related paths, in the book's order, where it has some | by path, then code, then related; each entry once |
| `apply` | `{column, case}`: the refusal record's column and its case, snake_case (`op_mismatch`) | by column, then case |
| `append`, `assemble` | `{stage, column, case, origin?, rule?}`: `origin` `entry` or `{stage: k}`; `rule` `{edit: {extend or strengthen: column}, permitted, blocked: [{stage}]}` | by stage, column, then case |
| `validate` | its document problems, `{path, code, related?}` (`open_flow_row`; in complete mode `output_absent`, `output_unfit`), then the refused stage's records, `{stage, column, case, origin?, rule?}`, as `append`'s | each kind in its own order above |

A document problem's `code` is one of [Document Problems](../fdl-book/src/documents/problems.md)'s list, and
`related` lists the other places it involves as that page says (every definition of a name defined twice, in canonical
group order; the cycle's other definitions; the first of a path written twice; the bound a value misses). Two problems
at one path with different codes are two entries; the same problem reported twice is one.

## Runners

A runner reads every case file, runs each case, and compares its result with the expected file by the rules above.

- **Skips are explicit.** A runner that doesn't implement an operation, or a concept, reports each of its cases as
  skipped, with the reason, and the count; it never passes them quietly. A runner whose implementation does more
  than an operation needs, or less, says so in the reason, not by answering differently.
- **`result_equals`** is checked against the result too: the case states something the result must be, such as
  "b5's template expands to b5's flow", from the book.
- **Every expected file is a case's.** A runner fails on an expected file no case has.
- **Bless mode** writes each case's expected file from the implementation's result instead of comparing, and removes
  those no case has. A change of outcome then shows up as a diff in review. Bless from one implementation, review the
  diff against the book, and run every other runner on the result.

Runners today:

| Language | Runner | Check | Bless |
|----|----|----|----|
| TypeScript | `packages/conformance` (`@fdl/conformance`), a vitest suite over `@fdl/model` and `@fdl/templates` | `pnpm test` | `pnpm run conformance:bless` |
| Rust | `crates/dev/fdl-conformance`, over `bunsen-fdl-templates`: `parse_template`, `template_validity`, `template_to_doc`, `interface`, `unbound`, `template_signature`; it skips `doc_to_ir`, `apply`, `append`, `assemble` and `validate`, counted, with their reason | `cargo test -p fdl-conformance -- --nocapture` (the counts) | none: it checks only |

The expected files of the operations Rust skips are TypeScript's alone until a Rust contracts crate has them.

The [schemas](../fdl-book/src/documents/schema.md)' tests read every case's documents too (`fdl-book-snippets` in Rust,
`@fdl/schema` in TypeScript), and check each schema against its stage on them, both ways: a new case is a new probe for
them, and a disagreement is a schema's bug or a stage's, or a rule no schema can state: such a rule is listed in
`crates/dev/fdl-book-snippets/snippets/schema/unstated-rules.yaml`, by its problem code, or by name with the ids of
the cases that show it (`parse-template/a_quoted_inf_is_text_not_an_infinity`), and renaming such a case changes the
list too.

## Adding a Case

1. Add the case to a case file; a new document goes in `documents/`, with its one-line purpose comment.
2. Bless (`pnpm run conformance:bless`), and read the new expected file against the book. A result that disagrees
   with the book is an implementation's bug, or the book's: fix the one that is wrong, and bless again.
3. Run every runner.
