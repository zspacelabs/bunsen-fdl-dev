# Style Guide

Conventions for code and documentation in this workspace, adopted from
bunsen's style guide, so that crates drafted here can move into bunsen
unchanged.

## rustdoc

### Base Style

The base style for rustdoc is [rfc1574].

[rfc1574]: https://github.com/rust-lang/rfcs/blob/master/text/1574-more-api-documentation-conventions.md

### Coverage

* Every public interface requires rustdoc.
* Objects in a lifecycle ('Config'>'Module') require a short situational relationship description with cross-links.

Every public item needs rustdoc. This chapter defines the structure we expect,
the cross-links between paired types, and how tensor shapes are written.

### rustdoc is the reference

rustdoc is the primary documentation for every interface and lifecycle: the
compiler checks its links, its examples run as doctests, and it moves with
the code. The book (`book/`) explains how the workspace and the crate are
organized, the systems that cut across modules and why they are built that
way, and how the project is developed, and links into the API; it never
restates signatures, method or field lists, feature tables, or module maps.
A fact that lives only in the book is a rustdoc gap, and nothing checks it:
add it to rustdoc, then link to it.

* The module map lives once: the crate root (`lib.rs`) for top-level
  modules, and each area's `mod.rs` for its submodules.
* The book links to items by intra-doc path,
  ``[`ShapeContract`](bunsen::contracts::ShapeContract)``, and the book build
  resolves every such link with rustdoc. A rename that breaks a book link
  fails CI in the PR that made it. The book's
  [Linking into the API](https://github.com/zspacelabs/bunsen/blob/main/book/src/development/docs.md#linking-into-the-api)
  has the link forms.

### Module docs must render

A private module's `//!` is never rendered: `mod x; pub use x::*;` shows the
items, not the file. Prose written there is invisible, and it rots unchecked.

* What a type is and how it relates to its neighbours goes on the type's
  `///`.
* Why an area exists, and the lifecycle across its files, goes in the
  public parent's `//!`.
* A private file keeps at most a one-line `//!` title.

CI enforces this with `tools/check_hidden_module_docs.py`, which fails when a
non-public, non-test module has more than one `//!` line.

`#[doc(inline)]` on a re-export of a private module is a no-op (rustdoc
inlines items that are not publicly reachable anyway); don't write it. Use
it only on a re-export from a *public* module, where it changes the output.

### Timeless docs and comments

A doc or comment describes the code as it is, and any contract for how it
may evolve. It never narrates a refactor, a fixed bug, a plan, a phase or
a decision: those belong in commit messages and the CHANGELOG.

### Errors: `try_x` and `x`

The [`bunsen::errors`](https://docs.rs/bunsen/latest/bunsen/errors/index.html#convention-try_x-and-x)
docs define the convention: a fallible `try_x` returning `BunsenResult`, its
panicking twin `x` (or `expect_x`), which `BunsenErrorKind` fits which
failure, and how to build, add context to, and handle an error. A pair's docs
add two rules on top of it:

* `try_x` carries an `# Errors` section: each kind it returns, and when, and
  the cause type where a caller may want to read it (`LookupError`,
  `ConstraintError`, a subsystem's own cause). Its summary links the
  convention.
* `x` names `try_x` as its fallible half and carries a `# Panics` section:
  it panics with the `try_x` error's report, plus anything it checks on its
  own.

Building errors:

* Context goes on with `.context(..)` / `.with_context(..)`, never by
  formatting an error into a new message: that loses its kind and cause.
* A message is one line. Evidence (a diff, a dump, a list) goes in
  `.with_details(..)` or a frame's details.
* An `io::Error` goes through `sys_at` (naming its path) or `sys_op`. A
  foreign error is kept as the cause, not formatted into the message.
* A rule on a config's field or a function's argument is a
  `ConstraintError` (its owner, its field, the `Rule` it broke), not free
  text, so a caller and a test can read which rule broke; the
  [`burner::module` Design Rules](https://docs.rs/bunsen/latest/bunsen/burner/module/index.html#design-rules)
  say which `Rule` and when free text is right.
* A value that came from outside the program (a file, a flag) and broke a
  rule is re-marked `as_policy` where it was read, under a frame naming the
  source.

Tests check errors with `bunsen::errors::testing::ErrorMatcher`, naming the
kind and only the parts of the message or cause the test is about.

## Module design

The rules for how a bunsen module, its config and its metadata fit together
are invariants of the code, so they live with it, in the rustdoc's
**Design Rules** sections:

* [`bunsen::burner::module`](https://docs.rs/bunsen/latest/bunsen/burner/module/index.html#design-rules):
  the config lifecycle (`ModuleInit`, the Simple and Stacked shapes, `FooMeta`
  traits, modules over bare tensors, dtypes and precision);
* [the crate root](https://docs.rs/bunsen/latest/bunsen/index.html#design-rules):
  layering, names and placement;
* [`bunsen::blocks`](https://docs.rs/bunsen/latest/bunsen/blocks/index.html#design-rules),
  [`bunsen::ops`](https://docs.rs/bunsen/latest/bunsen/ops/index.html#design-rules)
  and [`bunsen::kits`](https://docs.rs/bunsen/latest/bunsen/kits/index.html#design-rules):
  each layer's own.

The `bunsen` crate's [test-fixture guide](https://github.com/zspacelabs/bunsen/blob/main/crates/public/bunsen/STYLE.md)
covers where its test support lives.

### Test modules

Every `#[cfg(test)] mod tests` opens with `use super::*;`, so the preamble
tracks the parent's imports. After it, import only what the parent does
not: dev-dependencies and crate-private test helpers.

## cargo features

### Conventional names

* `wgpu`, `cuda`, `metal` — select an accelerator backend.
* `gpu-tests` — compile the tests that need one.
* `checkpoints` — compile a validation crate's tests against its checkpoints,
  which they fetch at run time, through bunsen's pinned rows, into the
  weights cache.
* `reference` — a validation crate's ONNX reference: the build fetches the
  export, and the bundle the conversion is cross-checked with, and generates
  the reference models.
* `fetch` — the program may reach the network at run time (`cache` alone is local).
* `onnx_gen` — generate reference models from an ONNX graph.
* `checkpoint` — fetch pretrained weights at build time, into a bundle: a bind
  crate's, for verification alone, under its validation crate's `reference`.
* `tui` — burn's terminal training dashboard; on by default in the training
  examples.
* `testing` — a library's test support, for its own tests and its dependents'
  (see [Test support features](#test-support-features)).

These names are **reserved** across the workspace. No crate is obliged to
offer one; a crate that offers one means this, and nothing else. Most crates
predate the list, so this is an interim expectation — new features are named
*to* it rather than around it.

### Test support features

A library in this repository that depends on bunsen, directly or through
another of the repository's libraries, takes bunsen's test support as a
**dev-dependency**, never as a normal one:

```toml
[dev-dependencies]
bunsen = { workspace = true, features = ["testing"] }
```

A library that exports test support of its own does it the way bunsen does:

- a `testing` feature, which turns on `testing` in every library of the
  repository it depends on (`testing = ["dep:image-compare", "bunsen/testing"]`;
  `"crate?/testing"` for an optional one), so test support chains through
  the whole local dependency line;
- a dev-dependency on itself with that feature, path only (an unpublished
  dev-dependency is dropped from the published manifest), so its own tests
  build with it:

```toml
[dev-dependencies]
bunsen-firehose-image = { path = ".", features = ["testing"] }
```

`testing` is never a default feature.

The exception is a crate that picks its device at run time through
`support::testing` (`cpu_device()`, `performance_device()`): the benches, the
book's snippets, `burn_bug_repro` and the validation crates' libraries. They
take `bunsen[testing]` as a normal dependency.
