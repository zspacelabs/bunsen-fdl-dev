use std::{
    any::{
        Any,
        TypeId,
    },
    fmt,
    sync::Arc,
};

use bunsen::errors::BunsenResult;
use serde::{
    Serialize,
    Serializer,
    ser::SerializeMap,
};

use crate::{
    DynTypeCodec,
    DynTypeHandle,
    DynValueBody,
    errors,
};

/// A type-erased immutable value payload.
///
/// The value is intended to live in a shared thread-safe handle,
/// hence `Arc<dyn Any + Send + Sync>`.
///
/// All other specifics are deferred to the [`DynType`](`super::DynType`) apis.
pub type DynPayloadHandle = Arc<dyn Any + Send + Sync>;

/// A payload paired with the [`DynTypeHandle`] that gives it meaning.
///
/// The dyn type is carried by the value even though a slot signature also knows
/// it. That redundancy costs one pointer and buys a working
/// [`Debug`](fmt::Debug), a self-describing value with no ambient environment,
/// and a cheap assert at plugin boundaries.
#[derive(Clone)]
pub struct DynValue {
    dyn_type: DynTypeHandle,
    payload: DynPayloadHandle,
}

impl DynValue {
    /// Binds `value` with `dyn_type`.
    ///
    /// # Returns
    /// `Illegal` if `T` is not the dyn type's payload type.
    pub fn new<T>(
        dyn_type: DynTypeHandle,
        value: T,
    ) -> BunsenResult<Self>
    where
        T: Any + Send + Sync,
    {
        Self::from_payload(dyn_type, Arc::new(value))
    }

    /// Does this value point to the same memory payload?
    pub fn is_ident(
        &self,
        other: &DynValue,
    ) -> bool {
        Arc::ptr_eq(&self.payload, &other.payload)
    }

    /// Whether the two values are equal, by their dyn type's value equality
    /// ([`DynType::payload_eq`](crate::DynType::payload_eq)).
    ///
    /// # Returns
    /// `Some(false)` if the payload types differ; otherwise the dyn type's
    /// answer, `None` when it has no value equality.
    pub fn value_eq(
        &self,
        other: &DynValue,
    ) -> Option<bool> {
        if self.payload_type_id() != other.payload_type_id() {
            return Some(false);
        }
        self.dyn_type.payload_eq(&*self.payload, &*other.payload)
    }

    /// Binds an already-erased `payload` with `dyn_type`.
    ///
    /// # Returns
    /// `Illegal` if `payload` is not of the dyn type's
    /// payload type.
    pub fn from_payload(
        dyn_type: DynTypeHandle,
        payload: DynPayloadHandle,
    ) -> BunsenResult<Self> {
        if (*payload).type_id() != dyn_type.payload_type_id() {
            return Err(errors::payload_type_mismatch(&*dyn_type));
        }
        Ok(DynValue { dyn_type, payload })
    }

    /// The wire-stable name of the dyn type.
    pub fn type_name(&self) -> &str {
        self.dyn_type.type_name()
    }

    /// The in-process identity of the dyn type.
    pub fn payload_type_id(&self) -> TypeId {
        self.dyn_type.payload_type_id()
    }

    /// The dyn type that gives this value meaning.
    pub fn dyn_type(&self) -> &DynTypeHandle {
        &self.dyn_type
    }

    /// The erased payload.
    pub fn payload(&self) -> &DynPayloadHandle {
        &self.payload
    }

    /// The codec for this value, if the dyn type has one.
    pub fn codec(&self) -> Option<&dyn DynTypeCodec> {
        self.dyn_type.codec()
    }

    /// The approximate number of bytes the payload references, if the dyn type
    /// knows it.
    ///
    /// See [`DynType::approx_bytes`](crate::DynType::approx_bytes).
    pub fn approx_bytes(&self) -> Option<u64> {
        self.dyn_type.approx_bytes(&*self.payload)
    }

    /// Views the payload as the body of a serialized value, with no envelope.
    ///
    /// Use this when the dyn type is recorded elsewhere, such as in a slot
    /// signature. The [`Serialize`](serde::Serialize) impl on [`DynValue`]
    /// writes the enveloped form instead.
    ///
    /// # Returns
    /// `Unsupported` if the dyn type has no codec.
    pub fn body(&self) -> BunsenResult<DynValueBody<'_>> {
        let codec = self
            .codec()
            .ok_or_else(|| errors::opaque_dyn_type(&*self.dyn_type))?;
        codec.as_serialize(&*self.payload)
    }

    /// Borrows the payload as `T`.
    ///
    /// # Returns
    /// `None` if the payload is not a `T`.
    pub fn get<T>(&self) -> Option<&T>
    where
        T: Any,
    {
        (*self.payload).downcast_ref::<T>()
    }

    /// Clones out the payload handle as `Arc<T>`, sharing the payload.
    ///
    /// # Returns
    /// `None` if the payload is not a `T`.
    pub fn get_arc<T>(&self) -> Option<Arc<T>>
    where
        T: Any + Send + Sync,
    {
        Arc::downcast::<T>(self.payload.clone()).ok()
    }
}

impl fmt::Debug for DynValue {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        self.dyn_type.debug_fmt(&*self.payload, f)
    }
}

/// Writes the enveloped form: a single-entry map from the dyn type's
/// `type_name` to the body.
///
/// The tag precedes the body by construction, so the envelope reads back in
/// one pass under any format, self-describing or not.
///
/// # Errors
/// If the dyn type has no codec, or the payload is not of the dyn type.
impl Serialize for DynValue {
    fn serialize<S>(
        &self,
        serializer: S,
    ) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        // `ser::Error::custom` keeps only the error's `Display`.
        let body = self.body().map_err(serde::ser::Error::custom)?;
        let mut map = serializer.serialize_map(Some(1))?;
        map.serialize_entry(self.type_name(), &body)?;
        map.end()
    }
}

#[cfg(test)]
mod tests {
    use bunsen::errors::{
        BunsenErrorKind,
        testing::ErrorMatcher,
    };

    use super::*;
    use crate::testing::*;

    #[test]
    fn test_dyn_value_is_send_sync() {
        fn assert_send_sync<T: Send + Sync>() {}
        assert_send_sync::<DynValue>();
        assert_send_sync::<DynTypeHandle>();
    }

    #[test]
    fn test_identity_comes_from_the_dyn_type() {
        let value = dyn_probe();
        assert_eq!(value.type_name(), PROBE_NAME);
        assert_eq!(value.payload_type_id(), TypeId::of::<Probe>());
        assert_ne!(value.payload_type_id(), TypeId::of::<Marker>());
    }

    #[test]
    fn test_ident() {
        let foo = dyn_probe();
        let bar = dyn_probe();

        assert!(foo.is_ident(&foo));
        assert!(bar.is_ident(&bar));

        assert!(!foo.is_ident(&bar));
        assert!(!bar.is_ident(&foo));
    }

    #[test]
    fn test_value_eq() {
        // Different payload types are unequal, whatever the dyn types say.
        assert_eq!(dyn_probe().value_eq(&dyn_marker(true)), Some(false));

        // A dyn type without value equality (the default) cannot say, even of
        // one value and itself.
        let value = dyn_probe();
        assert_eq!(value.value_eq(&value), None);
        assert_eq!(probe_dyn_type().payload_eq(&probe(), &probe()), None);

        // One with value equality answers.
        let seven = DynValue::from_scalar(7i64);
        assert_eq!(seven.value_eq(&DynValue::from_scalar(7i64)), Some(true));
    }

    #[test]
    fn test_downcast() {
        let value = dyn_probe();

        assert_eq!(value.get::<Probe>(), Some(&probe()));
        assert_eq!(value.get::<Marker>(), None);

        let recovered = value.get_arc::<Probe>().expect("downcast");
        assert_eq!(*recovered, probe());
        assert!(value.get_arc::<Marker>().is_none());

        // The owned downcast shares the payload rather than copying it.
        assert!(Arc::ptr_eq(
            &recovered,
            &value.get_arc::<Probe>().expect("downcast")
        ));
    }

    #[test]
    fn test_new_rejects_a_mismatched_payload() {
        let err = DynValue::new(probe_dyn_type(), Marker { flag: true }).expect_err("mismatch");
        ErrorMatcher::kind(BunsenErrorKind::Illegal)
            .display_contains(PROBE_NAME)
            .assert(&err);

        // The erased constructor checks too.
        let payload: DynPayloadHandle = Arc::new(Marker { flag: true });
        assert!(DynValue::from_payload(probe_dyn_type(), payload).is_err());
    }

    #[test]
    fn test_clone_shares_the_payload() {
        let value = dyn_probe();
        let clone = value.clone();

        assert!(Arc::ptr_eq(value.payload(), clone.payload()));
        assert!(Arc::ptr_eq(value.dyn_type(), clone.dyn_type()));
    }

    #[test]
    fn test_debug_delegates_to_the_dyn_type() {
        // A bare payload has no useful `Debug`; the dyn type supplies one.
        assert_eq!(format!("{:?}", dyn_probe()), format!("{:?}", probe()));
        assert_eq!(format!("{:?}", dyn_handle(7)), "Handle { slot: 7 }");
    }

    #[test]
    fn test_codec_reflects_the_dyn_type() {
        assert!(dyn_probe().codec().is_some());
        assert!(dyn_handle(1).codec().is_none());
    }

    #[test]
    fn test_body_omits_the_envelope() {
        // For callers that record the type elsewhere, the body stands alone.
        let value = dyn_probe();
        assert_eq!(
            serde_json::to_string(&value.body().expect("body")).expect("serialize"),
            r#"{"name":"probe","count":3}"#
        );
    }

    #[test]
    fn test_body_of_an_opaque_value_is_an_error() {
        let err = dyn_handle(7).body().expect_err("opaque");
        ErrorMatcher::kind(BunsenErrorKind::Unsupported)
            .display_contains(HANDLE_NAME)
            .assert(&err);
    }

    #[test]
    fn test_serialize_writes_a_single_entry_map() {
        // The tag is the key, so it always precedes the body.
        assert_eq!(
            serde_json::to_string(&dyn_probe()).expect("serialize"),
            r#"{"bunsen.test.Probe":{"name":"probe","count":3}}"#
        );
    }

    #[test]
    fn test_serialize_rejects_opaque_values() {
        let err = serde_json::to_string(&dyn_handle(7)).expect_err("opaque");
        assert!(err.to_string().contains(HANDLE_NAME), "{err}");
    }

    #[test]
    fn test_values_nest_in_serde_containers() {
        // `DynValue: Serialize`, so it composes into ordinary serde structure
        // without any hand-driven erased serializer.
        let values = vec![dyn_probe(), dyn_celsius(21.5)];
        assert_eq!(
            serde_json::to_string(&values).expect("serialize"),
            r#"[{"bunsen.test.Probe":{"name":"probe","count":3}},{"bunsen.test.Celsius":{"millidegrees":21500}}]"#
        );
    }
}
