use std::{
    any::Any,
    fmt,
};

use bunsen::errors::BunsenResult;
use serde::{
    Serialize,
    Serializer,
};

use crate::DynPayloadHandle;

/// The serialization half of a [`DynType`].
///
/// A codec reads and writes the *body* only. The envelope that tags a body
/// with the `type_name` selecting this codec again
/// on the way back in belongs to [`DynValue`]'s [`Serialize`] impl and to
/// [`DynValueSeed`].
///
/// Both halves are format-agnostic. The body is handed straight to whatever
/// serde serializer or deserializer the caller is driving, with no
/// intermediate representation, so binary and non-self-describing formats
/// cost no more than text ones.
///
/// [`DynValue`]: crate::DynValue
/// [`DynValueSeed`]: crate::DynValueSeed
/// [`DynType`]: crate::DynType
pub trait DynTypeCodec: Send + Sync {
    /// Views `payload` as the body of a serialized value.
    ///
    /// # Returns
    /// `Illegal` if `payload` is not of the dyn type.
    fn as_serialize<'a>(
        &self,
        payload: &'a dyn Any,
    ) -> BunsenResult<DynValueBody<'a>>;

    /// Reads a body back into a payload of the dyn type.
    fn deserialize(
        &self,
        deserializer: &mut dyn erased_serde::Deserializer<'_>,
    ) -> BunsenResult<DynPayloadHandle>;
}

/// The body of a serialized value, as produced by
/// [`DynTypeCodec::as_serialize`].
///
/// This is a serde [`Serialize`] that borrows the payload for `'a`, so it can
/// be written into any serializer, or nested inside any other `Serialize`.
pub enum DynValueBody<'a> {
    /// The payload serializes as itself.
    Borrowed(&'a dyn erased_serde::Serialize),
    /// The payload serializes through a wire form built on demand.
    Owned(Box<dyn erased_serde::Serialize + 'a>),
}

impl fmt::Debug for DynValueBody<'_> {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        match self {
            DynValueBody::Borrowed(_) => f.write_str("DynValueBody::Borrowed(..)"),
            DynValueBody::Owned(_) => f.write_str("DynValueBody::Owned(..)"),
        }
    }
}

impl Serialize for DynValueBody<'_> {
    fn serialize<S>(
        &self,
        serializer: S,
    ) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        match self {
            DynValueBody::Borrowed(body) => Serialize::serialize(*body, serializer),
            DynValueBody::Owned(body) => Serialize::serialize(&**body, serializer),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::*;

    #[test]
    fn test_serialize_body_writes_either_variant() {
        let value = probe();
        let expected = serde_json::to_string(&value).expect("serialize");

        let borrowed = DynValueBody::Borrowed(&value);
        assert_eq!(
            serde_json::to_string(&borrowed).expect("serialize"),
            expected
        );

        let owned = DynValueBody::Owned(Box::new(probe()));
        assert_eq!(serde_json::to_string(&owned).expect("serialize"), expected);
    }

    #[test]
    fn test_serialize_body_debug_names_the_variant() {
        let value = probe();
        assert_eq!(
            format!("{:?}", DynValueBody::Borrowed(&value)),
            "DynValueBody::Borrowed(..)"
        );
        assert_eq!(
            format!("{:?}", DynValueBody::Owned(Box::new(probe()))),
            "DynValueBody::Owned(..)"
        );
    }
}
