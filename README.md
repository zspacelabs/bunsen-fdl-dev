# bunsen-fdl-dev: fdl, the Flow Description Language

*by [ZSpaceLabs](https://zspacelabs.ai)*

[![CI](https://github.com/zspacelabs/bunsen-fdl-dev/actions/workflows/ci.yml/badge.svg)](https://github.com/zspacelabs/bunsen-fdl-dev/actions/workflows/ci.yml)
[![The fdl book](https://img.shields.io/badge/book-fdl-blue)](https://zspacelabs.ai/bunsen-fdl-dev/)
[![license](https://shields.io/badge/license-MIT%2FApache--2.0-blue)](#license)
[![Discord](https://img.shields.io/discord/1475229838754316502?label=discord)](https://discord.gg/vBgXHWCeah)

- [The fdl book](https://zspacelabs.ai/bunsen-fdl-dev/) is the specification: what row, process, transaction and flow
  contracts mean, how they are written, what can be done with them, and worked examples of every rule.
- [The fdl explorer](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/) checks rows, flows and templates in the
  browser as you edit them, and builds a flow one transaction at a time, opening on the book's examples ([Web Demos](https://zspacelabs.ai/bunsen-fdl-dev/web-demos.html)).
- [bunsen](https://github.com/zspacelabs/bunsen) ([crates.io](https://crates.io/crates/bunsen),
  [book](https://zspacelabs.ai/bunsen/book/)) is the burn standard library this work is drafted for: crates here are
  candidates for inclusion in it.
- [Discord](https://discord.gg/vBgXHWCeah): bunsen's community.

This repository is the draft development home of **fdl**: typed rows, row processes, and flows of row processes,
described by contracts that are checked before anything runs. It holds the fdl book, the Rust crates fdl is built on,
and a TypeScript implementation of the semantics. It is a draft: the semantics are still being settled.

The rest of this page is from the book's introduction: its Rows, Flows and Parts. Its YAML is the book's own, from the files the book includes, and
tests keep the copies here in step with them.

## Rows

A **row** is static data: a map from names to values. Each value is one thing: a tensor, a scalar, a string, a list, or a value of a type defined outside fdl. A row can also hold a **namespace**: a group of named values inside it, reached by path (`meta.run_id`).

A **row contract** is a row's type: the columns it declares, what each holds, and whether a row may hold anything else ([RowContract](https://zspacelabs.ai/bunsen-fdl-dev/contracts/row-contract.html)):

<!-- snippet: crates/dev/fdl-book-snippets/snippets/examples/c1-row-contract.yaml -->
```yaml
columns:                                                         # ①
  image: {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}   # ②
  gain:                                                          # ③
    type:
      sig: {f64: {min: 0, max: 4}}
      checks: [{check: finite}]
  note: {occurs: maybe, type: {sig: string}}                     # ④
  meta:                                                          # ⑤
    type:
      row:
        columns:
          run_id: {type: {sig: string}}
  boxes:                                                         # ⑥
    type:
      list:
        of: {sig: {tensor_data: {dkind: float, dtype: f32, rank: 1}}}
        max_len: 16
```

- ① The contract is closed: a row of it holds no column it doesn't declare.
- ② A tensor, by kind, element kind, dtype and rank; never its shape.
- ③ A scalar with limits, which are part of its type, and a named check, which is run on the value.
- ④ An optional column: a row may lack `note`. Every other column is required.
- ⑤ A namespace, with its own columns.
- ⑥ A list: one value, holding up to 16 elements of one type.

A row of it, written by description, with the values its limits and checks read:

<!-- snippet: crates/dev/fdl-book-snippets/snippets/examples/intro-row.yaml -->
```yaml
image: {tensor: {dkind: float, dtype: f32, shape: [3, 64, 64]}}
gain:  {f64: 1.5}
meta:  {row: {run_id: {string: run_0042}}}
boxes:
  list:
    - {tensor_data: {dkind: float, dtype: f32, shape: [4]}}
    - {tensor_data: {dkind: float, dtype: f32, shape: [4]}}
```

It has no `note`, which is optional; everything else is there, of the right kind, within its limits. A row is judged against a contract to a chosen depth: its kinds, its metadata, or also its values. Contracts are compared by **fit**: one fits another when every row of the first is a row of the second.

## Flows

A flow is a **row process**: a function from a row to a row, with a contract. It smooths an image, then thresholds it into a mask.

From outside, a flow is its **signature** ([RowProcessSignature](https://zspacelabs.ai/bunsen-fdl-dev/contracts/row-process-signature.html)): what it is called, what it takes, what it gives, and what may be set when it is used. Nothing of how it works:

<!-- snippet: crates/dev/fdl-book-snippets/snippets/examples/b5-signature-template.yaml -->
```yaml
label: denoise_threshold
description: |
  Smooths **image**, then thresholds it at **level**.
  `level` is a parameter: read once, then released.
$definitions:
  sig:
    image:
      description: The sig of the image the flow smooths and thresholds.
      value: {tensor: {dkind: float, dtype: f32, rank: 3}}
  column:
    note: {value: {occurs: maybe, type: {sig: string}}}
  config:
    smoothing:
      public: true
      description: Gaussian blur settings for the smooth stage.
      value: {sigma: 1.5}
accepts:
  columns:
    image: {type: {sig: {$ref: image}}}
    level: {type: {sig: {f64: {min: 0, max: 1}}}}
    note:  {$ref: note}
yields:
  columns:
    image: {type: {sig: {$ref: image}}}
    mask:  {type: {sig: {tensor: {dkind: bool, dtype: bool, rank: 3}}}}
    note:  {$ref: note}
```

- **`label`** and **`description`**: the function's name, and prose for whoever calls it. No rule reads either.
- **`accepts`**: the type of its argument, a row. A float image, a `level` between 0 and 1, and an optional `note`. The row is closed: a caller passes exactly these columns.
- **`yields`**: the type of its result: the image, a mask, and the `note` if it was given. `level` is not returned.
- **`$definitions`**: the names the signature is written with. `image` and `note` are private: they only name types the rows use. `smoothing` is `public`: a setting of the function, given when the flow is put to use rather than with each row, with a default if it isn't.

A flow is called like any process: it fills an op when the op's row fits its `accepts`, and its `yields` fits what the op passes on (`P ≤ op`, [RowProcessContract](https://zspacelabs.ai/bunsen-fdl-dev/contracts/row-process-contract.html)). Each call takes one row of `accepts` and gives one row of `yields`. Whoever calls it needs nothing more than this.

Inside, the flow is its stages. Written out in full, as a template ([Templates](https://zspacelabs.ai/bunsen-fdl-dev/documents/templates.html)):

<!-- snippet: crates/dev/fdl-book-snippets/snippets/examples/intro-flow-template.yaml -->
```yaml
label: denoise_threshold
description: |
  Smooths **image**, then thresholds it at **level**.
  `level` is a parameter: read once, then released.
$definitions:                                                    # ①
  sig:
    image:
      description: The sig of the image the flow smooths and thresholds.
      value: {tensor: {dkind: float, dtype: f32, rank: 3}}
  column:
    note: {value: {occurs: maybe, type: {sig: string}}}
  config:
    smoothing:
      public: true
      description: Gaussian blur settings for the smooth stage.
      value: {sigma: 1.5}
accepts:
  columns:
    image: {type: {sig: {$ref: image}}}
    level: {type: {sig: {f64: {min: 0, max: 1}}}}
    note:  {$ref: note}
yields:
  columns:
    image: {type: {sig: {$ref: image}}}
    mask:  {type: {sig: {tensor: {dkind: bool, dtype: bool, rank: 3}}}}
    note:  {$ref: note}
stages:
  - label: smooth                                                # ②
    select: {x: image}
    update: {image: x}
    op:
      process: gaussian_blur
      config: {$ref: smoothing}
      accepts: {columns: {x: {type: {sig: {$ref: image}}}}}
      yields:  {columns: {x: {type: {sig: {$ref: image}}}}}
  - label: threshold                                             # ③
    $definitions:
      sig: {mask: {value: {tensor: {dkind: bool, dtype: bool, rank: 3}}}}
    select: {x: image, t: level}
    write: {mask: m}
    op:
      accepts:
        columns:
          x: {type: {sig: {$ref: image}}}
          t: {type: {sig: f64}}
      yields:
        columns:
          m: {type: {sig: {$ref: mask}}}
```

- ① The same definitions as the signature's. Every document is a template: it names things once, and refers to them as `{$ref: name}`.
- ② A **stage**: a transaction that selects `image` into its op as `x`, and updates `image` with the op's output. The op names the process that does the work, `gaussian_blur`, and takes its config from the `smoothing` setting.
- ③ A second stage, with a definition of its own, in scope only here. It reads `image` and `level`, and writes `mask`. Its op names no process yet: it is unbound. The flow is still checked and well formed; only running it needs the op bound.

Reading the template resolves it into a plain document: every reference replaced by what it names, the settings filled, and the definitions gone. The stages are then checked against the signature: each stage acts on the row the one before it left, so the flow is **folded** from `accepts`, checked at every step, and its last row must fit `yields`, all before anything runs. `level` is released at the exit, since `yields` keeps only what it names. [A Flow](https://zspacelabs.ai/bunsen-fdl-dev/examples/flow.html) goes through it rule by rule.

## The Book's Parts

| Part | What it answers |
| --- | --- |
| [Web Demos](https://zspacelabs.ai/bunsen-fdl-dev/web-demos.html) | The fdl explorer: a web app that checks rows, flows and templates as you edit them, and builds a flow one transaction at a time, opening on the examples of this book. |
| [Beyond the Spec](https://zspacelabs.ai/bunsen-fdl-dev/beyond/) | What lies outside the spec's current rules: future work by area, drafts of decisions already taken, and variants deferred or excluded. |
| [Annotated Examples](https://zspacelabs.ai/bunsen-fdl-dev/examples/) | Worked examples that exercise every rule, each checked by a test. |
| [Contracts](https://zspacelabs.ai/bunsen-fdl-dev/contracts/) | What a contract means: row, process, transaction and flow contracts, the judgements over them, and the [notation](https://zspacelabs.ai/bunsen-fdl-dev/contracts/notation.html): every formal symbol, with how to read it aloud. |
| [Semantics](https://zspacelabs.ai/bunsen-fdl-dev/semantics/) | What can be done with a contract, independent of any language or runtime: building a flow, binding, value ids and liveness, and reports. |
| [Documents](https://zspacelabs.ai/bunsen-fdl-dev/documents/) | How a contract is written and read: the `{TYPE}Doc` types that YAML renders, templates, the JSON Schema of both, reading and writing, and validation. |
| [Rust Implementation](https://zspacelabs.ai/bunsen-fdl-dev/rust/) | How Rust carries the contracts and their semantics: the types of each concept, loading, and the error types. |

## Layout

| Path | What |
| --- | --- |
| `fdl-book/` | The fdl book: contracts, semantics, documents, and annotated examples. |
| `crates/public/` | Library crates fdl is built on, such as `bunsen-dyn-values`, `bunsen-fdl-base`, `bunsen-fdl-rows` and `bunsen-fdl-templates`. |
| `crates/dev/` | Development crates, never published: `fdl-book-snippets` holds the book's annotated examples, its example flows and its two JSON Schemas, and tests every one against them, and each schema against its reading stage both ways; `fdl-conformance` is the conformance corpus's Rust runner. |
| `conformance/` | The conformance corpus, owned by no one implementation: example contracts, flows and templates, the book's operations run on them, and each result as a file that every implementation's runner checks against. Its `README.md` is the format, for writing a runner. |
| `packages/` | The TypeScript implementation, a pnpm workspace: `@fdl/model` (contracts, reading and writing, and every judgement), `@fdl/templates` (`interface`, `template_to_doc`, `template_signature`), `@fdl/schema` (the two JSON Schemas, templates and contracts, validated with Ajv), `@fdl/yaml` (YAML 1.2 as fdl reads it), `@fdl/conformance` (the corpus's TypeScript runner; `pnpm run conformance:bless` rewrites its expected files). Tested against the snippets crate's files and the corpus. |
| `apps/` | Apps built on the packages, part of the same pnpm workspace: `apps/explorer` (`@fdl/explorer`), a single-page app that reads fdl documents and shows what the model makes of them, published beside the book. |
| `tools/books/` | The book's checks: build, pages against sources, links, mermaid. |
| `scratch/` | Working notes: what is in progress and why. |

## Building

The book, and the explorer at its `apps/explorer/`, are published to GitHub Pages on every push to `main`. To check it locally (needs `mdbook` and `mdbook-mermaid` at the versions in `tools/books/tool-versions.env`):

```sh
tools/books/check-books.sh
```

The Rust workspace:

```sh
cargo test --workspace
cargo clippy --workspace --all-targets --all-features
cargo +nightly fmt --check
```

The TypeScript packages and apps (needs Node 22 or later, and pnpm at the version in
`package.json`'s `packageManager`, for example through `corepack`):

```sh
pnpm install
pnpm check       # biome: format and lint
pnpm typecheck
pnpm build
pnpm test        # vitest, the conformance corpus included
pnpm run conformance:bless   # rewrite the corpus's expected files from TypeScript, to review as a diff
```

The packages run in browsers as well as Node: library code uses no Node
APIs, and only the tests read files. `@fdl/schema` has no copy of the
schemas: its build generates them from
`crates/dev/fdl-book-snippets/snippets/schema/fdl-template.schema.yaml` and
`fdl-contract.schema.yaml`.

The explorer app, served locally with live reload (`pnpm build` builds it into `apps/explorer/dist/`):

```sh
pnpm --filter @fdl/explorer dev
```

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) has the checks a pull request must pass and how changes land (as stacks of small
pull requests); [STYLE.md](STYLE.md) has the code and documentation conventions, which follow bunsen's.

## License

fdl and this repository's crates and packages are distributed under the terms of both the MIT license and the Apache
License (Version 2.0). See [LICENSE-APACHE](LICENSE-APACHE) and [LICENSE-MIT](LICENSE-MIT) for details. Opening a pull
request is assumed to signal agreement with these licensing terms.
