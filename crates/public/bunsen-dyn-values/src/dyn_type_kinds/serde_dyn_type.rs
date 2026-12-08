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
use serde::{
    Serialize,
    de::DeserializeOwned,
};

use crate::{
    DynPayloadHandle,
    DynType,
    DynTypeCodec,
    DynTypeHandle,
    DynValueBody,
    dyn_type_kinds::debug_payload,
    errors,
};

/// Builds a dyn type for a type that is already serde-capable.
///
/// The dyn type needs only its own `Serialize` and `Deserialize` impls. The
/// dyn type carries the serde bounds, and the payload crosses the wire as
/// itself, with no intermediate representation.
///
/// # Example
///
/// ```rust
/// use bunsen_dyn_values::{
///     DynTypeLookup,
///     DynTypeRegistry,
///     DynValue,
///     serde_dyn_type,
/// };
/// use serde::{
///     Deserialize,
///     Serialize,
///     de::DeserializeSeed,
/// };
///
/// #[derive(Debug, PartialEq, Serialize, Deserialize)]
/// struct Reading {
///     sensor: String,
///     value: f64,
/// }
///
/// // The wire name is chosen here, not derived from the Rust type.
/// let dyn_type = serde_dyn_type::<Reading>("example.Reading");
///
/// let value = DynValue::new(
///     dyn_type.clone(),
///     Reading {
///         sensor: "t1".to_string(),
///         value: 21.5,
///     },
/// )?;
///
/// // In-process, the payload comes back by downcast.
/// assert_eq!(value.get::<Reading>().map(|r| r.value), Some(21.5));
///
/// // On the wire, the value is tagged with its name and its body is the
/// // type's own serde form.
/// let json = serde_json::to_string(&value)?;
/// assert_eq!(json, r#"{"example.Reading":{"sensor":"t1","value":21.5}}"#);
///
/// // Reading back resolves the tag through a registry.
/// let registry = DynTypeRegistry::from_dyn_types([dyn_type])?;
/// let mut de = serde_json::Deserializer::from_str(&json);
/// let restored = registry.dyn_value_seed().deserialize(&mut de)?;
/// assert_eq!(restored.get::<Reading>(), value.get::<Reading>());
/// # Ok::<(), Box<dyn std::error::Error>>(())
/// ```
pub fn serde_dyn_type<T>(type_name: impl Into<String>) -> DynTypeHandle
where
    T: Any + Send + Sync + fmt::Debug + Serialize + DeserializeOwned,
{
    Arc::new(SerdeDynType::<T> {
        type_name: type_name.into(),
        payload_eq: None,
        payload: PhantomData,
    })
}

/// A dyn type for a type that is itself serde-capable, with the value
/// equality `payload_eq`, if it has one.
pub(crate) struct SerdeDynType<T> {
    pub(crate) type_name: String,
    pub(crate) payload_eq: Option<fn(&T, &T) -> bool>,
    pub(crate) payload: PhantomData<fn() -> T>,
}

impl<T> DynType for SerdeDynType<T>
where
    T: Any + Send + Sync + fmt::Debug + Serialize + DeserializeOwned,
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

    fn codec(&self) -> Option<&dyn DynTypeCodec> {
        Some(self)
    }

    fn payload_eq(
        &self,
        this: &dyn Any,
        that: &dyn Any,
    ) -> Option<bool> {
        let eq = self.payload_eq?;
        Some(eq(this.downcast_ref::<T>()?, that.downcast_ref::<T>()?))
    }
}

impl<T> DynTypeCodec for SerdeDynType<T>
where
    T: Any + Send + Sync + fmt::Debug + Serialize + DeserializeOwned,
{
    fn as_serialize<'a>(
        &self,
        payload: &'a dyn Any,
    ) -> BunsenResult<DynValueBody<'a>> {
        let value = payload
            .downcast_ref::<T>()
            .ok_or_else(|| errors::payload_type_mismatch(self))?;
        Ok(DynValueBody::Borrowed(value))
    }

    fn deserialize(
        &self,
        deserializer: &mut dyn erased_serde::Deserializer<'_>,
    ) -> BunsenResult<DynPayloadHandle> {
        let value: T = erased_serde::deserialize(deserializer)
            .map_err(|err| errors::decode_failure(&self.type_name, err))?;
        Ok(Arc::new(value))
    }
}

#[cfg(test)]
mod tests {
    use bunsen::errors::{
        BunsenErrorKind,
        testing::ErrorMatcher,
    };

    use super::*;
    use crate::testing::{
        json::{
            dyn_value_to_json_string,
            parse_dyn_type_json_body,
        },
        *,
    };

    #[test]
    fn test_identity() {
        let dyn_type = probe_dyn_type();

        // The wire identity is the declared name, not `std::any::type_name`.
        assert_eq!(dyn_type.type_name(), PROBE_NAME);

        // The in-process identity is the payload's `TypeId`.
        assert_eq!(dyn_type.payload_type_id(), TypeId::of::<Probe>());
    }

    #[test]
    fn test_codec_borrows_the_payload() {
        // A serde-capable payload is its own body: nothing is built or copied.
        let dyn_type = probe_dyn_type();
        let codec = dyn_type.codec().expect("codec");
        let value = probe();

        let body = codec.as_serialize(&value).expect("body");
        assert!(matches!(body, DynValueBody::Borrowed(_)));
        assert_eq!(
            serde_json::to_string(&body).expect("serialize"),
            r#"{"name":"probe","count":3}"#
        );
    }

    #[test]
    fn test_codec_rejects_a_foreign_payload() {
        let dyn_type = probe_dyn_type();
        let codec = dyn_type.codec().expect("codec");

        let err = codec
            .as_serialize(&Marker { flag: true })
            .expect_err("mismatch");
        ErrorMatcher::kind(BunsenErrorKind::Illegal)
            .display_contains(PROBE_NAME)
            .assert(&err);
    }

    #[test]
    fn test_body_round_trip() {
        let value = dyn_probe();

        // The codec writes the body only; the envelope is the framework's.
        let body = dyn_value_to_json_string(&value).expect("encode");
        assert_eq!(body, r#"{"name":"probe","count":3}"#);

        let restored = parse_dyn_type_json_body(&probe_dyn_type(), &body).expect("decode");
        assert_eq!(restored.get::<Probe>(), Some(&probe()));
        restored.assert_eq(&value, CompareMode::Exact);
    }

    #[test]
    fn test_debug_fmt_shows_the_payload() {
        assert_eq!(format!("{:?}", dyn_probe()), format!("{:?}", probe()));
    }
}
