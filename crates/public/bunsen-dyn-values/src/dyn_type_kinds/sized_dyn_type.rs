use std::{
    any::{
        Any,
        TypeId,
    },
    fmt,
    marker::PhantomData,
    sync::Arc,
};

use bunsen::errors::BunsenResult;

use crate::{
    DynType,
    DynTypeCodec,
    DynTypeHandle,
    errors,
};

/// A dyn type that delegates to `inner`, adding a payload size.
struct SizedDynType<T, F> {
    inner: DynTypeHandle,
    approx_bytes: F,
    payload: PhantomData<fn() -> T>,
}

impl<T, F> DynType for SizedDynType<T, F>
where
    T: Any + Send + Sync,
    F: Fn(&T) -> u64 + Send + Sync + 'static,
{
    fn type_name(&self) -> &str {
        self.inner.type_name()
    }

    fn payload_type_id(&self) -> TypeId {
        self.inner.payload_type_id()
    }

    fn debug_fmt(
        &self,
        payload: &dyn Any,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        self.inner.debug_fmt(payload, f)
    }

    fn codec(&self) -> Option<&dyn DynTypeCodec> {
        self.inner.codec()
    }

    fn approx_bytes(
        &self,
        payload: &dyn Any,
    ) -> Option<u64> {
        payload.downcast_ref::<T>().map(&self.approx_bytes)
    }

    fn payload_eq(
        &self,
        this: &dyn Any,
        that: &dyn Any,
    ) -> Option<bool> {
        self.inner.payload_eq(this, that)
    }
}

/// Wraps `dyn_type` so that its payloads report
/// [`approx_bytes`](DynType::approx_bytes).
///
/// Everything else (name, identity, `Debug`, codec) is delegated to
/// `dyn_type`, so the wrapper can stand in for it anywhere, including in a
/// registry. `approx_bytes` must be cheap, because it runs on hot paths such as
/// channel byte accounting.
///
/// # Returns
/// `Illegal` if `T` is not the payload type of `dyn_type`.
///
/// # Example
///
/// ```
/// use bunsen_dyn_values::{
///     DynValue,
///     serde_dyn_type,
///     sized_dyn_type,
/// };
///
/// let dyn_type = sized_dyn_type::<Vec<f32>>(
///     serde_dyn_type::<Vec<f32>>("example.Samples"),
///     |v| (v.len() * size_of::<f32>()) as u64,
/// )?;
///
/// let value = DynValue::new(dyn_type, vec![1.0f32, 2.0, 3.0])?;
/// assert_eq!(value.approx_bytes(), Some(12));
/// # Ok::<(), Box<dyn std::error::Error>>(())
/// ```
pub fn sized_dyn_type<T>(
    dyn_type: DynTypeHandle,
    approx_bytes: impl Fn(&T) -> u64 + Send + Sync + 'static,
) -> BunsenResult<DynTypeHandle>
where
    T: Any + Send + Sync,
{
    if dyn_type.payload_type_id() != TypeId::of::<T>() {
        return Err(errors::payload_type_mismatch(&*dyn_type));
    }
    Ok(Arc::new(SizedDynType::<T, _> {
        inner: dyn_type,
        approx_bytes,
        payload: PhantomData,
    }))
}

#[cfg(test)]
mod tests {
    use bunsen::errors::{
        BunsenErrorKind,
        testing::ErrorMatcher,
    };

    use super::*;
    use crate::{
        DynValue,
        testing::*,
    };

    fn sized_probe_dyn_type() -> DynTypeHandle {
        sized_dyn_type::<Probe>(probe_dyn_type(), |p| p.name.len() as u64 + 4).expect("sized")
    }

    #[test]
    fn test_unsized_is_unknown() {
        assert_eq!(dyn_probe().approx_bytes(), None);
        assert_eq!(dyn_handle(1).approx_bytes(), None);
    }

    #[test]
    fn test_reports_the_size() {
        let value = DynValue::new(sized_probe_dyn_type(), probe()).expect("bind");
        assert_eq!(value.approx_bytes(), Some("probe".len() as u64 + 4));
    }

    #[test]
    fn test_delegates_everything_else() {
        let inner = probe_dyn_type();
        let sized = sized_probe_dyn_type();
        assert_eq!(sized.type_name(), inner.type_name());
        assert_eq!(sized.payload_type_id(), inner.payload_type_id());
        assert!(sized.codec().is_some());

        let value = DynValue::new(sized, probe()).expect("bind");
        assert_eq!(format!("{value:?}"), format!("{:?}", probe()));
        value.assert_eq(&dyn_probe(), CompareMode::Exact);

        // Value equality is the inner dyn type's: none for a probe, the
        // scalar's own for a stock scalar.
        assert_eq!(value.value_eq(&dyn_probe()), None);
        let sized = sized_dyn_type::<i64>(crate::dyn_scalar_type::<i64>(), |_| 8).expect("sized");
        let seven = DynValue::new(sized, 7i64).expect("bind");
        assert_eq!(seven.value_eq(&DynValue::from_scalar(7i64)), Some(true));
        assert_eq!(seven.value_eq(&DynValue::from_scalar(8i64)), Some(false));
    }

    #[test]
    fn test_opaque_stays_opaque() {
        let sized = sized_dyn_type::<Handle>(handle_dyn_type(), |_| 8).expect("sized");
        assert!(sized.codec().is_none());
        let value = DynValue::new(sized, Handle::new(3)).expect("bind");
        assert_eq!(value.approx_bytes(), Some(8));
    }

    #[test]
    fn test_rejects_a_foreign_payload_type() {
        let err = sized_dyn_type::<Marker>(probe_dyn_type(), |_| 0)
            .err()
            .expect("mismatch");
        ErrorMatcher::kind(BunsenErrorKind::Illegal)
            .display_contains(PROBE_NAME)
            .assert(&err);
    }
}
