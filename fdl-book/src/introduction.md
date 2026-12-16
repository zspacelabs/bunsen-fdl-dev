# Introduction

fdl describes flows of rows: a row is static data, a map from names to values; a row process turns an input row into an output row; and a row process flow is a row process built from a series of transactions, each acting on the flow's row state. This book specifies the contracts that describe them.

## Project

fdl is developed in the open, as a draft, at [zspacelabs/bunsen-fdl-dev](https://github.com/zspacelabs/bunsen-fdl-dev): this book, the Rust crates fdl is built on, and a TypeScript implementation of its semantics. Questions, problems and proposals go in its [issues](https://github.com/zspacelabs/bunsen-fdl-dev/issues). Crates there are drafted for inclusion in [bunsen](https://github.com/zspacelabs/bunsen).

### Status

fdl is a draft: the semantics are still being settled, and anything here may change.

| Part | Status |
| --- | --- |
| The contracts, documents and templates | Specified in this book; the larger open problems are tensor bounds ([#7](https://github.com/zspacelabs/bunsen-fdl-dev/issues/7)), tensor shapes ([#8](https://github.com/zspacelabs/bunsen-fdl-dev/issues/8)) and dependent patterns ([#9](https://github.com/zspacelabs/bunsen-fdl-dev/issues/9)). Every annotated example is checked against the JSON Schemas, in Rust and in TypeScript, each schema against its reading stage both ways, and every outcome its notes state is checked by the TypeScript implementation, and pinned as a file in the conformance corpus, beside larger examples and the YAML and template rules ([Conformance](documents/conformance.md)). |
| Run semantics | Drafted only, in [Drafts](beyond/drafts.md#run-semantics) ([#10](https://github.com/zspacelabs/bunsen-fdl-dev/issues/10)): what a run checks, its failure records, monitors, ports. |
| The Rust implementation | Its foundation, `bunsen-dyn-values` (type-erased values with codecs and a registry), is in the repository, with `bunsen-fdl-base` (names, paths, `ValueNode` and value descriptions, which the other fdl crates share; [The Base Crate](rust/base.md)) `bunsen-fdl-rows` (the row a run holds its values in, its row-level edits, and the unpackers op bodies read through; [Rows at Run Time](rust/rows.md)), and `bunsen-fdl-templates` (reading templates and documents, template validity and `template_to_doc`; [The Template Reader](rust/templates.md)), which runs the conformance corpus's template cases. The fdl crate itself is yet to be written against this book; [Rust Implementation](rust/index.md) is its plan ([#14](https://github.com/zspacelabs/bunsen-fdl-dev/issues/14)). |
| The TypeScript implementation | The `@fdl/*` packages: reading and writing, every judgement, transactions and flows, templates and signatures. |
| Web demos | Published: the [fdl explorer](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/), with views of rows, flows and templates ([Web Demos](web-demos.md), [#15](https://github.com/zspacelabs/bunsen-fdl-dev/issues/15)). |

## Rows

A **row** is static data: a map from names to values. Each value is one thing: a tensor, a scalar, a string, a list, or a value of a type defined outside fdl. A row can also hold a **namespace**: a group of named values inside it, reached by path (`meta.run_id`).

A **row contract** is a row's type: the columns it declares, what each holds, and whether a row may hold anything else ([RowContract](contracts/row-contract.md)):

```yaml
{{#include ../../crates/dev/fdl-book-snippets/snippets/examples/c1-row-contract.yaml}}
```

- ① The contract is closed: a row of it holds no column it doesn't declare.
- ② A tensor, by kind, element kind, dtype and rank. A sig may also fix axis sizes (`shape: [3, _, _]`): see [Tensor Shapes](examples/shapes.md).
- ③ A scalar with limits, which are part of its type, and a named check, which is run on the value.
- ④ An optional column: a row may lack `note`. Every other column is required.
- ⑤ A namespace, with its own columns.
- ⑥ A list: one value, holding up to 16 elements of one type.

A row of it, written by description, with the values its limits and checks read:

```yaml
{{#include ../../crates/dev/fdl-book-snippets/snippets/examples/intro-row.yaml}}
```

It has no `note`, which is optional; everything else is there, of the right kind, within its limits. A row is judged against a contract to a chosen depth: its kinds, its metadata, or also its values. Contracts are compared by **fit**: one fits another when every row of the first is a row of the second.

## Flows

A flow is a **row process**: a function from a row to a row, with a contract. It smooths an image, then thresholds it into a mask.

From outside, a flow is its **signature** ([RowProcessSignature](contracts/row-process-signature.md)): what it is called, what it takes, what it gives, and what may be set when it is used. Nothing of how it works:

```yaml
{{#include ../../crates/dev/fdl-book-snippets/snippets/examples/b5-signature-template.yaml}}
```

- **`label`** and **`description`**: the function's name, and prose for whoever calls it. No rule reads either.
- **`accepts`**: the type of its argument, a row. A float image, a `level` between 0 and 1, and an optional `note`. The row is closed: a caller passes exactly these columns.
- **`yields`**: the type of its result: the image, a mask, and the `note` if it was given. `level` is not returned.
- **`$definitions`**: the names the signature is written with. `image` and `note` are private: they only name types the rows use. `smoothing` is `public`: a setting of the function, given when the flow is put to use rather than with each row, with a default if it isn't.

A flow is called like any process: it fills an op when the op's row fits its `accepts`, and its `yields` fits what the op passes on (`P ≤ op`, [RowProcessContract](contracts/row-process-contract.md)). Each call takes one row of `accepts` and gives one row of `yields`. Whoever calls it needs nothing more than this.

Inside, the flow is its stages. Written out in full, as a template ([Templates](documents/templates.md)):

```yaml
{{#include ../../crates/dev/fdl-book-snippets/snippets/examples/intro-flow-template.yaml}}
```

- ① The same definitions as the signature's. Every document is a template: it names things once, and refers to them as `{$ref: name}`.
- ② A **stage**: a transaction that selects `image` into its op as `x`, and updates `image` with the op's output. The op names the process that does the work, `gaussian_blur`, and takes its config from the `smoothing` setting.
- ③ A second stage, with a definition of its own, in scope only here. It reads `image` and `level`, and writes `mask`. Its op names no process yet: it is unbound. The flow is still checked and well formed; only running it needs the op bound.

Reading the template resolves it into a plain document: every reference replaced by what it names, the settings filled, and the definitions gone. The stages are then checked against the signature: each stage acts on the row the one before it left, so the flow is **folded** from `accepts`, checked at every step, and its last row must fit `yields`, all before anything runs. `level` is released at the exit, since `yields` keeps only what it names. [A Flow](examples/flow.md) goes through it rule by rule.

## Parts

| Part | What it answers |
| --- | --- |
| [Web Demos](web-demos.md) | The fdl explorer: a web app that checks rows, flows and templates as you edit them, and builds a flow one transaction at a time, opening on the examples of this book. |
| [Beyond the Spec](beyond/index.md) | What lies outside the spec's current rules: future work by area, drafts of decisions already taken, and variants deferred or excluded. |
| [Annotated Examples](examples/index.md) | Worked examples that exercise every rule, each checked by a test. |
| [Contracts](contracts/index.md) | What a contract means: row, process, transaction and flow contracts, the judgements over them, and the [notation](contracts/notation.md): every formal symbol, with how to read it aloud. |
| [Semantics](semantics/index.md) | What can be done with a contract, independent of any language or runtime: building a flow, binding, value ids and liveness, and reports. |
| [Documents](documents/index.md) | How a contract is written and read: the `{TYPE}Doc` types that YAML renders, templates, a JSON Schema for each reading stage, reading and writing, and validation. |
| [Rust Implementation](rust/index.md) | How Rust carries the contracts and their semantics: the types of each concept, loading, and the error types. |
