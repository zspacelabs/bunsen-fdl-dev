# Notes

Working notes for this repository: where its parts came from, what was left
behind on purpose, and what is still open. Earlier drafts of fdl and of the
crates here live in a private exploration repository; they are referred to,
never moved or changed, until fdl is settled.

## Where things came from

- **`bunsen-dyn-values`**: from the exploration repository, unchanged except
  for its error builders. It used three builders (`duplicate`, `not_found`,
  `decode_failure`) from a shared error crate there; they are folded into
  `src/errors.rs`, with their tests. It builds against bunsen 0.46 from
  crates.io.
- **The fdl book**, its annotated examples and JSON Schema (`fdl-book/`,
  `crates/dev/fdl-book-snippets`): from the same repository, where the
  specification was redesigned from first principles.
- **The TypeScript implementation**: grown from a JavaScript demo model of the
  specification, which checked every annotated example.
- **Layout, licenses, style**: from bunsen, so that crates drafted here can
  move into bunsen unchanged.

## Left behind, on purpose

- **The earlier fdl crate** (`bunsen-fdl`): a full implementation of an
  earlier design. The book is its redesign; the crate is not ported, and
  will be rewritten against the book.
- **Flow and probe crates** (`bunsen-flow`, the probe harness, driver,
  database and comparisons): built on the earlier design.
- Only work that is complete is ported: up through `bunsen-dyn-values`.

## Open in the specification

The book's Beyond the Spec chapter is the list (Future Work, Drafts,
Deferred, Excluded); the larger items:

- **Run semantics**: what a run checks and exposes, monitors, early exit,
  run failure records, ports. Drafts are in the book.
- **Weak sigs**: wildcards in sigs, which would make a definition's `bound`
  useful for tensors and external types.
- **Edits inside open namespaces**, composing selects. Guard keywords are
  excluded; namespace creation and writes into open namespaces are
  deferred.
- **Reference libraries**: definitions shared across documents.
- **YAML shorthands** and **document versions**.

## Plan

Delivered as a stack on `main`:

1. The workspace, and `bunsen-dyn-values`.
2. The fdl book, its snippets crate and checks, published to GitHub Pages on
   every push to `main`.
3. The TypeScript packages: the fdl model, its judgements and templates,
   tested against the same snippets and schema as the Rust crate. Done:
   `packages/`; the demo model and every one of its tests are ported, and
   its five example flows are in the snippets crate (`snippets/flows/`).
4. Single-page web apps for exploring the semantics, published beside the
   book and linked from it.
