# bunsen-fdl-dev

The draft development home of **fdl**, the Flow Description Language: typed
rows, row processes, and flows of row processes, described by contracts that
are checked before anything runs. It holds the fdl book (the specification),
the Rust crates fdl is built on, and a TypeScript implementation with web apps
for exploring the semantics.

This is a draft: the semantics are still being settled, and crates here are
drafted for eventual inclusion in [bunsen](https://github.com/zspacelabs/bunsen).

## Layout

| Path | What |
| --- | --- |
| `fdl-book/` | The fdl book: contracts, semantics, documents, and annotated examples. |
| `crates/public/` | Library crates fdl is built on, such as `bunsen-dyn-values`. |
| `crates/dev/` | Development crates, never published: `fdl-book-snippets` holds the book's annotated examples, its example flows and its JSON Schema, and tests every one against the schema. |
| `packages/` | The TypeScript implementation, a pnpm workspace: `@fdl/model` (contracts, reading and writing, and every judgement), `@fdl/templates` (`template_to_doc`, `template_signature`), `@fdl/schema` (the JSON Schema, validated with Ajv), `@fdl/yaml` (YAML 1.2 as fdl reads it). Tested against the snippets crate's files. |
| `tools/books/` | The book's checks: build, pages against sources, links, mermaid. |
| `scratch/` | Working notes: what is in progress and why. |

## Building

The book is published to GitHub Pages on every push to `main`. To check it locally (needs `mdbook` and `mdbook-mermaid` at the versions in `tools/books/tool-versions.env`):

```sh
tools/books/check-books.sh
```

The Rust workspace:

```sh
cargo test --workspace
cargo clippy --workspace --all-targets --all-features
cargo +nightly fmt --check
```

The TypeScript packages (needs Node 22 or later, and pnpm at the version in
`package.json`'s `packageManager`, for example through `corepack`):

```sh
pnpm install
pnpm check       # biome: format and lint
pnpm typecheck
pnpm build
pnpm test        # vitest
```

The packages run in browsers as well as Node: library code uses no Node
APIs, and only the tests read files. `@fdl/schema` has no copy of the
schema: its build generates one from
`crates/dev/fdl-book-snippets/snippets/schema/fdl.schema.yaml`.

## License

Licensed under either of [Apache License, Version 2.0](LICENSE-APACHE) or
[MIT license](LICENSE-MIT) at your option.
