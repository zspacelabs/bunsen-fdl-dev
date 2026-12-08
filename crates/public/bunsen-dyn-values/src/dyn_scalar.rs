//! The stock scalars: `String`, `bool`, `i64`, `u64` and `f64` as dyn
//! types, under fixed wire names, with value equality.

use std::{
    any::Any,
    fmt,
    marker::PhantomData,
    sync::Arc,
};

use serde::{
    Serialize,
    de::DeserializeOwned,
};

use crate::{
    DynTypeHandle,
    DynValue,
    dyn_type_kinds::SerdeDynType,
};

/// A stock scalar: a host value common enough that every crate should name
/// it the same way.
///
/// Each one is a [`serde_dyn_type`](crate::serde_dyn_type()) under a fixed,
/// `snake_case` wire name, [`DYN_TYPE_NAME`](Self::DYN_TYPE_NAME), with value
/// equality ([`DynValue::value_eq`]) by its own `PartialEq`:
///
/// | Rust     | wire name  |
/// | -------- | ---------- |
/// | `String` | `"string"` |
/// | `bool`   | `"bool"`   |
/// | `i64`    | `"i64"`    |
/// | `u64`    | `"u64"`    |
/// | `f64`    | `"f64"`    |
///
/// `f64` equality is IEEE's: `NaN` equals nothing, and `-0.0` equals `0.0`.
///
/// The set is sealed: a crate's own scalar types are dyn types it binds
/// under its own names.
///
/// # Example
///
/// ```
/// use bunsen_dyn_values::{
///     DynTypeLookup,
///     DynTypeRegistry,
///     DynValue,
///     dyn_scalar_types,
/// };
/// use serde::de::DeserializeSeed;
///
/// let seed = DynValue::from_scalar(42u64);
/// assert_eq!(seed.type_name(), "u64");
/// assert_eq!(seed.get::<u64>(), Some(&42));
///
/// // On the wire, a scalar is tagged with its fixed name.
/// let json = serde_json::to_string(&seed)?;
/// assert_eq!(json, r#"{"u64":42}"#);
///
/// // A registry of the stock scalars reads it back, equal by value.
/// let registry = DynTypeRegistry::from_dyn_types(dyn_scalar_types())?;
/// let mut de = serde_json::Deserializer::from_str(&json);
/// let restored = registry.dyn_value_seed().deserialize(&mut de)?;
/// assert_eq!(restored.value_eq(&seed), Some(true));
/// # Ok::<(), Box<dyn std::error::Error>>(())
/// ```
pub trait DynScalar:
    Any + Send + Sync + Clone + PartialEq + fmt::Debug + Serialize + DeserializeOwned + sealed::Sealed
{
    /// The scalar's fixed wire name.
    const DYN_TYPE_NAME: &'static str;
}

mod sealed {
    pub trait Sealed {}
}

macro_rules! dyn_scalar {
    ($($ty:ty => $name:literal),* $(,)?) => {
        $(
            impl sealed::Sealed for $ty {}

            impl DynScalar for $ty {
                const DYN_TYPE_NAME: &'static str = $name;
            }
        )*

        /// The dyn types of every stock scalar, to register in a
        /// [`DynTypeRegistry`](crate::DynTypeRegistry).
        pub fn dyn_scalar_types() -> Vec<DynTypeHandle> {
            vec![$(dyn_scalar_type::<$ty>()),*]
        }
    };
}

dyn_scalar! {
    String => "string",
    bool => "bool",
    i64 => "i64",
    u64 => "u64",
    f64 => "f64",
}

/// The dyn type of the stock scalar `T`: under its fixed wire name, with
/// value equality.
pub fn dyn_scalar_type<T: DynScalar>() -> DynTypeHandle {
    Arc::new(SerdeDynType::<T> {
        type_name: T::DYN_TYPE_NAME.to_string(),
        payload_eq: Some(T::eq),
        payload: PhantomData,
    })
}

impl DynValue {
    /// The stock scalar `value`, as a dyn value of
    /// [`dyn_scalar_type::<T>`](dyn_scalar_type).
    pub fn from_scalar<T: DynScalar>(value: T) -> DynValue {
        DynValue::new(dyn_scalar_type::<T>(), value).expect("the payload is the dyn type's")
    }
}

#[cfg(test)]
mod tests {
    use serde::de::DeserializeSeed;

    use super::*;
    use crate::{
        DynTypeLookup,
        DynTypeRegistry,
        testing::*,
    };

    fn round_trip_json(value: &DynValue) -> DynValue {
        let registry = DynTypeRegistry::from_dyn_types(dyn_scalar_types()).expect("registry");
        let json = serde_json::to_string(value).expect("serialize");
        let mut de = serde_json::Deserializer::from_str(&json);
        registry
            .dyn_value_seed()
            .deserialize(&mut de)
            .expect("deserialize")
    }

    #[test]
    fn test_wire_names() {
        let names: Vec<String> = dyn_scalar_types()
            .iter()
            .map(|t| t.type_name().to_string())
            .collect();
        assert_eq!(names, ["string", "bool", "i64", "u64", "f64"]);
        assert_eq!(<String as DynScalar>::DYN_TYPE_NAME, "string");
        assert_eq!(
            dyn_scalar_type::<f64>().payload_type_id(),
            std::any::TypeId::of::<f64>()
        );
    }

    #[test]
    fn test_serde_round_trips() {
        let values = [
            DynValue::from_scalar("t1".to_string()),
            DynValue::from_scalar(true),
            DynValue::from_scalar(-3i64),
            DynValue::from_scalar(u64::MAX),
            DynValue::from_scalar(21.5f64),
        ];
        let wire: Vec<String> = values
            .iter()
            .map(|v| serde_json::to_string(v).expect("serialize"))
            .collect();
        assert_eq!(
            wire,
            [
                r#"{"string":"t1"}"#,
                r#"{"bool":true}"#,
                r#"{"i64":-3}"#,
                r#"{"u64":18446744073709551615}"#,
                r#"{"f64":21.5}"#,
            ]
        );
        for value in &values {
            let restored = round_trip_json(value);
            assert_eq!(restored.type_name(), value.type_name());
            assert_eq!(restored.value_eq(value), Some(true), "{value:?}");
        }
    }

    #[test]
    fn test_value_eq() {
        let a = DynValue::from_scalar(7i64);
        assert_eq!(a.value_eq(&DynValue::from_scalar(7i64)), Some(true));
        assert_eq!(a.value_eq(&DynValue::from_scalar(8i64)), Some(false));

        // Another scalar type is unequal, even with the same number.
        assert_eq!(a.value_eq(&DynValue::from_scalar(7u64)), Some(false));
        assert_eq!(a.value_eq(&dyn_probe()), Some(false));

        // IEEE equality for floats.
        let nan = DynValue::from_scalar(f64::NAN);
        assert_eq!(nan.value_eq(&nan), Some(false));
        assert_eq!(
            DynValue::from_scalar(-0.0f64).value_eq(&DynValue::from_scalar(0.0f64)),
            Some(true)
        );

        // A dyn type without value equality cannot say.
        assert_eq!(dyn_probe().value_eq(&dyn_probe()), None);
        assert_eq!(dyn_handle(1).value_eq(&dyn_handle(1)), None);
    }

    #[test]
    fn test_payload_eq_of_a_foreign_payload_is_unknown() {
        let dyn_type = dyn_scalar_type::<i64>();
        assert_eq!(dyn_type.payload_eq(&1i64, &1i64), Some(true));
        assert_eq!(dyn_type.payload_eq(&1i64, &1u64), None);
    }

    #[test]
    fn test_debug_and_downcast() {
        let label = DynValue::from_scalar("t1".to_string());
        assert_eq!(format!("{label:?}"), r#""t1""#);
        assert_eq!(label.get::<String>().map(String::as_str), Some("t1"));
        assert!(label.get::<i64>().is_none());
    }
}
