#![warn(missing_docs)]
#![cfg_attr(docsrs, feature(doc_auto_cfg))]

//! # Dyn values
//!
//! This crate provides a mechanism for working with encapsulated values.
//!
//! [`DynValue`] is a pair of:
//! * [`DynPayloadHandle`] - an opaque payload handle.
//! * [`DynType`] - the per-type reflection that supplies its operators.
//!
//! Tightly coupled clients can unpack via type downcasting, and work with
//! the direct encapsulated value.
//!
//! Loosely coupled clients (logging, comms channels, debugging statements)
//! can work through the [`DynType`] apis.
//!
//! Two identities are kept deliberately separate:
//! * [`DynType::payload_type_id`] is the in-process identity, and is what the
//!   hot path keys on.
//! * [`DynType::type_name`] is the wire identity, and is only for IO.
//!
//! [`Any`]: std::any::Any

mod dyn_scalar;
mod dyn_type;
mod dyn_type_codec;
mod dyn_type_kinds;
mod dyn_value;
mod dyn_value_seed;
mod errors;
mod registry;

#[cfg(feature = "testing")]
pub mod testing;

pub use dyn_scalar::*;
pub use dyn_type::*;
pub use dyn_type_codec::*;
pub use dyn_type_kinds::*;
pub use dyn_value::*;
pub use dyn_value_seed::*;
pub use registry::*;
