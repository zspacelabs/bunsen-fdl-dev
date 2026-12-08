# Contributing

## Checks

Every change passes, locally and in CI:

```sh
cargo +nightly fmt --check                                 # rustfmt.toml needs nightly
cargo clippy --workspace --all-targets --all-features
cargo test --workspace
RUSTDOCFLAGS="-D warnings" cargo doc --no-deps --workspace
```

## Changes land as stacks

A change of more than one step lands as a stack of small pull requests (the
`gh stack` extension), each passing on its own and built on the one below.
Layers are reviewed and merged bottom-up.

## Style

[STYLE.md](STYLE.md): rustdoc, module design, tests, and cargo features.
