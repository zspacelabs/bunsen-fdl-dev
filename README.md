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
| `crates/dev/` | Development crates, never published: `fdl-book-snippets` holds the book's annotated examples and JSON Schema, and tests every example against the schema. |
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

## License

Licensed under either of [Apache License, Version 2.0](LICENSE-APACHE) or
[MIT license](LICENSE-MIT) at your option.
