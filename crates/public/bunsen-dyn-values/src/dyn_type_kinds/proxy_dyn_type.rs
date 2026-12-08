use std::{
    any::{
        Any,
        TypeId,
    },
    fmt,
    marker::PhantomData,
    sync::Arc,
};

use bunsen::errors::{
    BunsenError,
    BunsenResult,
};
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

/// Builds a dyn type for a type that is not itself serde-capable,
/// round-tripping it through the wire proxy `W`.
///
/// Use this when `T` cannot or should not carry serde impls of its own. The
/// dyn type converts through `W` on the way out and validates on the way back
/// in, so any invariant `T` enforces also holds for values that arrived over
/// the wire. A failed conversion surfaces as a decode error carrying the
/// error's `Display`.
///
/// # Example
///
/// ```
/// use bunsen_dyn_values::{
///     DynTypeLookup,
///     DynTypeRegistry,
///     DynValue,
///     proxy_dyn_type,
/// };
/// use serde::{
///     Deserialize,
///     Serialize,
///     de::DeserializeSeed,
/// };
///
/// // The payload has no serde impls, and enforces an invariant.
/// #[derive(Debug, PartialEq)]
/// struct Percent(u8);
///
/// // Its wire form is a plain serde type.
/// #[derive(Serialize, Deserialize)]
/// struct PercentWire {
///     value: u8,
/// }
///
/// impl From<&Percent> for PercentWire {
///     fn from(percent: &Percent) -> Self {
///         PercentWire { value: percent.0 }
///     }
/// }
///
/// impl TryFrom<PercentWire> for Percent {
///     type Error = String;
///
///     fn try_from(wire: PercentWire) -> Result<Self, String> {
///         if wire.value > 100 {
///             return Err(format!("{} is over 100", wire.value));
///         }
///         Ok(Percent(wire.value))
///     }
/// }
///
/// let dyn_type = proxy_dyn_type::<Percent, PercentWire>("example.Percent");
/// let value = DynValue::new(dyn_type.clone(), Percent(42))?;
///
/// // On the wire, the body is the proxy's serde form.
/// let json = serde_json::to_string(&value)?;
/// assert_eq!(json, r#"{"example.Percent":{"value":42}}"#);
///
/// let registry = DynTypeRegistry::from_dyn_types([dyn_type])?;
/// let mut de = serde_json::Deserializer::from_str(&json);
/// let restored = registry.dyn_value_seed().deserialize(&mut de)?;
/// assert_eq!(restored.get::<Percent>(), Some(&Percent(42)));
///
/// // A wire form the type rejects is a decode error, not a bad value.
/// let json = r#"{"example.Percent":{"value":250}}"#;
/// let mut de = serde_json::Deserializer::from_str(json);
/// let err = registry.dyn_value_seed().deserialize(&mut de).unwrap_err();
/// assert!(err.to_string().contains("over 100"));
/// # Ok::<(), Box<dyn std::error::Error>>(())
/// ```
pub fn proxy_dyn_type<T, W>(type_name: impl Into<String>) -> DynTypeHandle
where
    T: Any + Send + Sync + fmt::Debug + TryFrom<W>,
    <T as TryFrom<W>>::Error: fmt::Display,
    W: Send + Sync + 'static + Serialize + DeserializeOwned + for<'a> From<&'a T>,
{
    Arc::new(ProxyDynType::<T, W> {
        type_name: type_name.into(),
        payload: PhantomData,
    })
}

/// A dyn type that round-trips `T` through the wire proxy `W`.
struct ProxyDynType<T, W> {
    type_name: String,
    payload: PhantomData<fn() -> (T, W)>,
}

impl<T, W> DynType for ProxyDynType<T, W>
where
    T: Any + Send + Sync + fmt::Debug + TryFrom<W>,
    <T as TryFrom<W>>::Error: fmt::Display,
    W: Send + Sync + 'static + Serialize + DeserializeOwned + for<'a> From<&'a T>,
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
}

impl<T, W> DynTypeCodec for ProxyDynType<T, W>
where
    T: Any + Send + Sync + fmt::Debug + TryFrom<W>,
    <T as TryFrom<W>>::Error: fmt::Display,
    W: Send + Sync + 'static + Serialize + DeserializeOwned + for<'a> From<&'a T>,
{
    fn as_serialize<'a>(
        &self,
        payload: &'a dyn Any,
    ) -> BunsenResult<DynValueBody<'a>> {
        let value = payload
            .downcast_ref::<T>()
            .ok_or_else(|| errors::payload_type_mismatch(self))?;
        Ok(DynValueBody::Owned(Box::new(W::from(value))))
    }

    fn deserialize(
        &self,
        deserializer: &mut dyn erased_serde::Deserializer<'_>,
    ) -> BunsenResult<DynPayloadHandle> {
        let wire: W = erased_serde::deserialize(deserializer)
            .map_err(|err| errors::decode_failure(&self.type_name, err))?;
        // The wire parsed, and the value broke a rule of `T`. The conversion
        // error is only `Display`, so it travels as text.
        let value = T::try_from(wire).map_err(|err| {
            BunsenError::invalid_resource(format!("decoding {:?}: {err}", self.type_name))
        })?;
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
        let dyn_type = celsius_dyn_type();
        assert_eq!(dyn_type.type_name(), CELSIUS_NAME);

        // The identity is the payload's, not the proxy's.
        assert_eq!(dyn_type.payload_type_id(), TypeId::of::<Celsius>());
    }

    #[test]
    fn test_codec_builds_the_wire_form() {
        // `Celsius` is not `Serialize`; the body is the proxy, built on demand.
        let dyn_type = celsius_dyn_type();
        let codec = dyn_type.codec().expect("codec");
        let value = Celsius(21.5);

        let body = codec.as_serialize(&value).expect("body");
        assert!(matches!(body, DynValueBody::Owned(_)));
        assert_eq!(
            serde_json::to_string(&body).expect("serialize"),
            r#"{"millidegrees":21500}"#
        );
    }

    #[test]
    fn test_codec_rejects_a_foreign_payload() {
        let dyn_type = celsius_dyn_type();
        let codec = dyn_type.codec().expect("codec");

        let err = codec.as_serialize(&probe()).expect_err("mismatch");
        ErrorMatcher::kind(BunsenErrorKind::Illegal)
            .display_contains(CELSIUS_NAME)
            .assert(&err);
    }

    #[test]
    fn test_body_round_trip() {
        let value = dyn_celsius(21.5);

        let body = dyn_value_to_json_string(&value).expect("encode");
        assert_eq!(body, r#"{"millidegrees":21500}"#);

        let restored = parse_dyn_type_json_body(&celsius_dyn_type(), &body).expect("decode");
        assert_eq!(restored.get::<Celsius>(), Some(&Celsius(21.5)));
    }

    #[test]
    fn test_decode_failure_is_reported() {
        let err = parse_dyn_type_json_body(&celsius_dyn_type(), r#"{"millidegrees":-300000}"#)
            .expect_err("out of range");
        ErrorMatcher::kind(BunsenErrorKind::InvalidResource)
            .message_contains("below absolute zero")
            .assert(&err);
    }
}
