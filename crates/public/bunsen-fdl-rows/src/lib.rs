#![warn(missing_docs)]

//! # fdl's Rows
//!
//! A [`Row`] is an owned tree: row names bound to [`RowNode`]s, each a value
//! or a namespace. Every value is an immutable, shared handle in one closed
//! enum, [`RowValue`]: copying a value is a refcount bump, and a move is a
//! [`Row::remove`]. An op body is a [`RowProcess`]: a row in, a row out.
//!
//! - The row and its nodes ([`Row`], [`RowNode`]); point reads and edits; the
//!   typed reads ([`Row::try_read`], [`Row::try_remove`]).
//! - Values ([`RowValue`], [`RowValueKind`], [`RowList`]), host tensor data
//!   ([`RowTensorData`], never rank 0), and the typed conversions
//!   ([`FromRowValue`]).
//! - The batch edits of a transaction: pick ([`RowPick`]), the one placing edit
//!   ([`Row::try_place`], with a [`RowPlacePolicy`]) and its wrappers, keep
//!   ([`RowKeepShape`]) and release.
//! - Walking a row, its leaves, mapping its values ([`Row::try_walk`]).
//! - The fluent unpackers an op body reads a tensor or tensor data through, by
//!   rank, kind, dtypes and shape ([`TensorUnpacker`], [`TensorDataUnpacker`]).
//! - Values, nodes and rows described in the base crate's terms
//!   ([`RowValue::try_describe`]), and burn's dtypes by their fdl names
//!   ([`try_tensor_dtype`]).
//! - What an op body implements ([`RowProcess`]), and a structural refusal by
//!   path ([`RowAccessError`]).
//!
//! Every item is at the crate root: `bunsen_fdl_rows::Row`.
//!
//! Names and paths ([`RowName`], [`RowPath`], [`IntoRowPath`]), free-form
//! data ([`ValueNode`]), descriptions and the refusal shape
//! ([`RowValueRefusal`]) are the base crate's, `bunsen_fdl_base`.
//!
//! The crate knows no contract. Every row-level action of fdl's
//! transactions reads only paths, so each takes plain path data that a
//! contracts crate builds:
//!
//! | Action | Here |
//! | ------ | ---- |
//! | `r(p)` | [`Row::get`], [`Row::try_read`], [`Row::read_tensor`] |
//! | `get_T` | [`Row::try_pick`] |
//! | `put_T` | [`Row::try_put_binds`]: [`Row::try_place`] under [`RowPlacePolicy::PUT`] |
//! | `Project(K)`, with or without carry | [`Row::try_project`]: [`Row::try_place`] under [`RowPlacePolicy::PROJECT`] |
//! | `exit`, `r ↾ R` | [`Row::keep`] with a [`RowKeepShape`] |
//! | release | [`Row::try_release_paths`] |
//! | the lens laws' `=` | [`Row::is_ident`] |
//!
//! A transaction at row level, `put_T(r, P(get_T(r)))`, for
//! `select: {v: seed}, drop: [seed], write: {run_seed: v}` around an op body
//! that passes its row on:
//!
//! ```
//! use bunsen_fdl_base::RowPath;
//! use bunsen_fdl_rows::{
//!     Row,
//!     RowBind,
//!     RowPick,
//!     RowProcess,
//! };
//!
//! let mut r = Row::new();
//! r.try_put("seed", 42u64)?;
//! let seed = r.try_value("seed")?.clone();
//!
//! let path = RowPath::parse;
//! let x = r.try_pick(&[RowPick::take(path("v"), path("seed"))])?;
//! let body = |row: Row| -> bunsen::errors::BunsenResult<Row> { Ok(row) };
//! let y = body.try_run(x)?;
//! r.try_put_binds(
//!     &[path("seed")],
//!     &[RowBind::new(path("run_seed"), path("v"))],
//!     y,
//! )?;
//!
//! assert!(!r.contains(&path("seed")));
//! assert!(r.try_value("run_seed")?.is_ident(&seed));
//! # Ok::<(), bunsen::errors::BunsenError>(())
//! ```
//!
//! ## Design Rules
//!
//! - **A namespace is a node, not a value.** It has no identity of its own; an
//!   empty one is present, and stays present when its last node leaves.
//! - **A list is one value**, whose elements are nodes: a value or a record.
//! - **Values have no equality.** Tests and runs compare by identity
//!   ([`RowValue::is_ident`], [`Row::is_ident`]).
//! - **Batch edits are simultaneous, and take `&mut self`.** Each validates
//!   every path first, then acts; a refused edit leaves the row unchanged, and
//!   an edit returns what left the row.
//! - **One placing edit.** `put_T` and `Project` differ only in where their
//!   sources are read and in a [`RowPlacePolicy`]: what to do with an absent
//!   namespace above a target, and with a node already at one.
//! - **A put of an absent output is silent.** The target is left absent; an
//!   update releases the old value. A missing output a contract requires is
//!   satisfaction's to report, not the row's.
//! - **Unpackers state the body's expectations, not the flow's contract.**
//!   Their refusals share satisfaction's shape, a [`RowValueRefusal`]: the
//!   path, what was expected, and a description of what was found.
//! - **Required or optional, chosen at the call site.** Every typed or fluent
//!   read has two terminals: a required one (`BunsenResult<T>`), for which
//!   nothing at the path is a `Lookup` refusal (found: none), and an optional
//!   one (`BunsenResult<Option<T>>`, the `_maybe` twin), for which nothing
//!   there is `Ok(None)` and only what is there and wrong is an error. A caller
//!   never switches on an error to read a value that may be absent.
//! - **No rank 0, for now.** This is burn's restriction: burn has no rank-0
//!   tensor, so a row holds none, and no rank-0 tensor data either, to keep the
//!   two alike. [`RowTensorData::try_new`] refuses rank 0, so no row ever holds
//!   such data, and an unpacker of rank 0 fails to build.
//! - **No device is conjured.** The only function that needs one,
//!   [`RowValue::try_upload`], takes it as an argument.
//! - **Paths in batch edits are typed**; point reads and edits also take text,
//!   parsed on the call ([`IntoRowPath`]).
//!
//! ## Errors
//!
//! Every fallible call returns bunsen 0.46's `BunsenResult`. A structural
//! refusal carries a [`RowAccessError`] cause; a refusal by what a value is
//! carries a [`RowValueRefusal`]; text that is no path carries the base
//! crate's [`RowNameError`]. bunsen's errors are being rebuilt upstream; the
//! port happens at the next bunsen release. Until then every `BunsenError`
//! this crate builds comes from one private module, so the port is local.
//!
//! Uploading host data to a device works around a bunsen 0.46 bug, in which
//! `DynTensor::from_data` drops the data's dtype. It is fixed on bunsen's main
//! branch, not yet released; the workaround and its canary test go at the next
//! bunsen release.
//!
//! [`RowName`]: bunsen_fdl_base::RowName
//! [`RowPath`]: bunsen_fdl_base::RowPath
//! [`IntoRowPath`]: bunsen_fdl_base::IntoRowPath
//! [`RowNameError`]: bunsen_fdl_base::RowNameError
//! [`ValueNode`]: bunsen_fdl_base::ValueNode
//! [`RowValueRefusal`]: bunsen_fdl_base::RowValueRefusal

mod errors;
mod row;
mod row_access_error;
mod row_edits;
mod row_process;
mod row_value;
mod row_walk;
mod tensor_unpacker;
mod value_descriptions;

pub use row::*;
pub use row_access_error::*;
pub use row_edits::*;
pub use row_process::*;
pub use row_value::*;
pub use row_walk::*;
pub use tensor_unpacker::*;
pub use value_descriptions::*;
