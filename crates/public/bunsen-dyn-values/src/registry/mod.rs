//! Dyn type registries.
//!
//! A [`DynTypeRegistry`] is the mutable set of dyn types, keyed by type name;
//! a [`DynTypeEnv`] is a read-only view of one. Both resolve wire type names
//! through [`DynTypeLookup`].

mod dyn_type_env;
mod dyn_type_lookup;
mod dyn_type_map;
mod dyn_type_registry;

pub use dyn_type_env::*;
pub use dyn_type_lookup::*;
pub use dyn_type_registry::*;
