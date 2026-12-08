//! The dyn type kinds: a [`DynType`] for a serde-capable type, for one that
//! crosses the wire as a proxy, for one that cannot leave the process, and a
//! wrapper that adds a size estimate to any of them.
//!
//! [`DynType`]: crate::DynType

mod opaque_dyn_type;
mod proxy_dyn_type;
mod serde_dyn_type;
mod sized_dyn_type;

use std::{
    any::Any,
    fmt,
};

pub use opaque_dyn_type::*;
pub use proxy_dyn_type::*;
pub(crate) use serde_dyn_type::SerdeDynType;
pub use serde_dyn_type::*;
pub use sized_dyn_type::*;

/// Shared [`DynType::debug_fmt`] body.
fn debug_payload<T>(
    payload: &dyn Any,
    f: &mut fmt::Formatter<'_>,
) -> fmt::Result
where
    T: Any + fmt::Debug,
{
    match payload.downcast_ref::<T>() {
        Some(value) => value.fmt(f),
        None => write!(f, "<payload is not {}>", std::any::type_name::<T>()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::*;

    #[test]
    fn test_debug_payload() {
        struct Shown<'a>(&'a dyn Any);

        impl fmt::Debug for Shown<'_> {
            fn fmt(
                &self,
                f: &mut fmt::Formatter<'_>,
            ) -> fmt::Result {
                debug_payload::<Probe>(self.0, f)
            }
        }

        let value = probe();
        assert_eq!(format!("{:?}", Shown(&value)), format!("{value:?}"));

        // A foreign payload is reported rather than panicked on.
        assert_eq!(
            format!("{:?}", Shown(&Marker { flag: true })),
            format!("<payload is not {}>", std::any::type_name::<Probe>())
        );
    }
}
