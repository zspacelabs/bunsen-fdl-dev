use std::{
    any::{
        Any,
        TypeId,
    },
    fmt,
    sync::Arc,
};

use crate::DynTypeCodec;

/// A shared handle to a [`DynType`].
pub type DynTypeHandle = Arc<dyn DynType>;

/// The per-type behavior of a [`DynValue`], supplied externally.
///
/// Implementing this is the job of whoever registers a type, not of the type
/// itself; see [`serde_dyn_type`], [`proxy_dyn_type`], and [`opaque_dyn_type`].
///
/// [`DynValue`]: crate::DynValue
/// [`serde_dyn_type`]: crate::serde_dyn_type()
/// [`proxy_dyn_type`]: crate::proxy_dyn_type()
/// [`opaque_dyn_type`]: crate::opaque_dyn_type()
pub trait DynType: Send + Sync + 'static {
    /// The wire-stable name of the dyn type.
    ///
    /// Borrowed rather than `&'static str` so that dyn types configured at
    /// runtime can own their name.
    fn type_name(&self) -> &str;

    /// The in-process identity of the dyn type.
    ///
    /// This is the cheap, exact check; prefer it over [`Self::type_name`]
    /// everywhere except IO.
    fn payload_type_id(&self) -> TypeId;

    /// Formats a payload of the dyn type.
    ///
    /// A bare [`DynPayloadHandle`](crate::DynPayloadHandle)
    /// has no useful [`Debug`](fmt::Debug) of its own, so the dyn type
    /// supplies one.
    fn debug_fmt(
        &self,
        payload: &dyn Any,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result;

    /// The codec for the dyn type, if it has one.
    ///
    /// `None` marks a genuinely opaque, in-process-only payload, which lets
    /// callers ask whether a value can cross a process boundary before trying.
    fn codec(&self) -> Option<&dyn DynTypeCodec> {
        None
    }

    /// The approximate number of bytes a payload of the dyn type references.
    ///
    /// Must be cheap: it runs on hot paths such as channel byte accounting.
    /// `None`, the default, means the size is unknown. To add a size to an
    /// existing dyn type, see [`sized_dyn_type`].
    ///
    /// [`sized_dyn_type`]: crate::sized_dyn_type()
    fn approx_bytes(
        &self,
        payload: &dyn Any,
    ) -> Option<u64> {
        let _ = payload;
        None
    }

    /// Whether two payloads of the dyn type are equal values.
    ///
    /// `None`, the default, means the dyn type has no value equality: most
    /// payloads compare only by identity, or by wire form in tests. The stock
    /// scalars ([`dyn_scalar_type`]) have one, their own `PartialEq`.
    ///
    /// [`dyn_scalar_type`]: crate::dyn_scalar_type()
    fn payload_eq(
        &self,
        this: &dyn Any,
        that: &dyn Any,
    ) -> Option<bool> {
        let _ = (this, that);
        None
    }
}
