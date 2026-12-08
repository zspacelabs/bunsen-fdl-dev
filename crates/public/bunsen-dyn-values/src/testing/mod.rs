//! Fixtures and comparison helpers for exercising [`DynValue`] and its
//! dyn types.
//!
//! The payload shapes cover the three dyn type kinds:
//! * [`Probe`], [`Marker`], [`Sample`], and [`Bag`] are serde-capable, for
//!   [`serde_dyn_type`].
//! * [`Celsius`] is not, and crosses the wire as [`CelsiusWire`], for
//!   [`proxy_dyn_type`].
//! * [`Handle`] cannot leave the process at all, for [`opaque_dyn_type`].
//!
//! [`DynValue`]: crate::DynValue
//! [`serde_dyn_type`]: crate::serde_dyn_type()
//! [`proxy_dyn_type`]: crate::proxy_dyn_type()
//! [`opaque_dyn_type`]: crate::opaque_dyn_type()

mod compare_mode;
mod comparison;
mod fixtures;
pub mod json;

pub use compare_mode::*;
pub use fixtures::*;
