use std::{
    any::{
        Any,
        TypeId,
    },
    fmt,
    marker::PhantomData,
    sync::Arc,
};

use crate::{
    DynType,
    DynTypeHandle,
    dyn_type_kinds::debug_payload,
};

/// A dyn type for a payload that cannot leave the process.
struct OpaqueDynType<T> {
    type_name: String,
    payload: PhantomData<fn() -> T>,
}

impl<T> DynType for OpaqueDynType<T>
where
    T: Any + Send + Sync + fmt::Debug,
{
    fn type_name(&self) -> &str {
        &self.type_name
    }

    fn payload_type_id(&self) -> TypeId {
        TypeId::of::<T>()
    }

    fn debug_fmt(
        &self,
        payload: &dyn Any,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        debug_payload::<T>(payload, f)
    }
}

/// Builds a dyn type for an in-process-only payload; it has no
/// [`codec`](DynType::codec) and no equality.
///
/// The dyn type supplies identity and `Debug` only. A dyn value of this type
/// can be inspected and downcast in-process, and it reports up front that it
/// cannot cross a process boundary, rather than failing when someone tries.
///
/// # Example
///
/// ```
/// use std::sync::Mutex;
///
/// use bunsen_dyn_values::{
///     DynValue,
///     opaque_dyn_type,
/// };
///
/// // A live handle that means nothing outside this process.
/// #[derive(Debug)]
/// struct Counter(Mutex<u32>);
///
/// let dyn_type = opaque_dyn_type::<Counter>("example.Counter");
/// let value = DynValue::new(dyn_type, Counter(Mutex::new(0)))?;
///
/// // In-process it is an ordinary payload, recovered by downcast.
/// let counter = value.get::<Counter>().expect("counter");
/// *counter.0.lock().unwrap() += 1;
/// assert_eq!(*counter.0.lock().unwrap(), 1);
///
/// // It says so before anyone tries to send it...
/// assert!(value.codec().is_none());
///
/// // ...and refuses if they do.
/// assert!(serde_json::to_string(&value).is_err());
/// # Ok::<(), Box<dyn std::error::Error>>(())
/// ```
pub fn opaque_dyn_type<T>(type_name: impl Into<String>) -> DynTypeHandle
where
    T: Any + Send + Sync + fmt::Debug,
{
    Arc::new(OpaqueDynType::<T> {
        type_name: type_name.into(),
        payload: PhantomData,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::*;

    #[test]
    fn test_identity() {
        let dyn_type = handle_dyn_type();
        assert_eq!(dyn_type.type_name(), HANDLE_NAME);
        assert_eq!(dyn_type.payload_type_id(), TypeId::of::<Handle>());
    }

    #[test]
    fn test_has_no_codec() {
        // Opaque payloads say so up front, rather than failing at write time.
        assert!(handle_dyn_type().codec().is_none());
    }

    #[test]
    fn test_payload_is_usable_in_process() {
        // Opaque only means "cannot leave the process"; in-process the payload
        // is recovered and used exactly like any other.
        let value = dyn_handle(9);
        assert_eq!(value.get::<Handle>().expect("downcast").load(), 9);
    }

    #[test]
    fn test_debug_fmt_shows_the_payload() {
        assert_eq!(format!("{:?}", dyn_handle(7)), "Handle { slot: 7 }");
    }
}
