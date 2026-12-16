#![warn(missing_docs)]

//! # fdl's Base Types
//!
//! The types fdl's other crates share, with no dependency on bunsen or on
//! any of them:
//!
//! - Row names and paths ([`RowName`], [`RowPath`], [`IntoRowPath`]), with the
//!   book's spelling (a name is an ASCII identifier), and the error for text
//!   that breaks it ([`RowNameError`], [`RowNameProblem`]).
//! - Free-form data ([`ValueNode`]), whose equality is the book's `ValueNode`
//!   Equality.
//! - Tensor element kinds and dtypes by their fdl names ([`TensorDKind`],
//!   [`TensorDType`]): fdl's closed list.
//! - A value's kind and metadata without the value ([`ValueDescription`],
//!   [`RowDescription`], [`TensorDescription`]).
//! - A node at a path that is not what a reader expected ([`RowValueRefusal`]),
//!   the one shape in which op bodies and contract satisfaction refuse a value
//!   by what it is.
//!
//! Every item is at the crate root: `bunsen_fdl_base::RowName`.
//!
//! ```
//! use bunsen_fdl_base::{
//!     RowPath,
//!     RowValueRefusal,
//!     TensorDType,
//!     TensorDescription,
//!     ValueDescription,
//! };
//!
//! let found = ValueDescription::Tensor(TensorDescription::new(TensorDType::U8, vec![64, 64]));
//! let refusal = RowValueRefusal::new(RowPath::parse("image"), "float tensor", Some(found));
//! assert_eq!(
//!     refusal.to_string(),
//!     "image: expected float tensor, found {tensor: {dkind: int, dtype: u8, shape: [64, 64]}}"
//! );
//! ```
//!
//! ## Design Rules
//!
//! - **Below the other crates.** The rows crate, the templates crate and the
//!   contracts crate all depend on this one, and it on none of them. Rows and
//!   templates never depend on each other: a library of op bodies needs rows
//!   without documents, and a document tool needs templates without rows. Both
//!   need names, paths and `ValueNode`, so those live here.
//! - **No bunsen.** Nothing here holds a tensor or names a bunsen type. A crate
//!   that holds values maps them onto these types: its dtypes onto
//!   [`TensorDType`], its values onto [`ValueDescription`], its errors around
//!   [`RowNameError`] and [`RowValueRefusal`].
//! - **Data and its rules, not documents.** Reading and writing these types
//!   from text belongs to the crates that read and write documents.

mod row_name;
mod row_value_refusal;
mod tensor_dtype;
mod value_description;
mod value_node;

pub use row_name::*;
pub use row_value_refusal::*;
pub use tensor_dtype::*;
pub use value_description::*;
pub use value_node::*;
