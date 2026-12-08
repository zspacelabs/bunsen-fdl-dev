use crate::{
    DynTypeHandle,
    DynValueSeed,
};

pub(super) mod sealed {
    pub trait Sealed {}
}

/// Resolves wire type names to dyn types.
///
/// This trait only unifies the lookup API of [`DynTypeRegistry`] and
/// [`DynTypeEnv`]; it is sealed, and they are its only implementations.
///
/// [`DynTypeRegistry`]: crate::DynTypeRegistry
/// [`DynTypeEnv`]: crate::DynTypeEnv
pub trait DynTypeLookup: sealed::Sealed {
    /// # Returns
    /// The dyn type registered under `type_name`, or `None`.
    fn lookup(
        &self,
        type_name: &str,
    ) -> Option<DynTypeHandle>;

    /// Constructs a serde deserialization seed over this lookup.
    ///
    /// See [`DynValueSeed`] for what a seed is, why reading a `DynValue`
    /// needs one, and how to read `DynValue`s nested in other structures.
    ///
    /// # Example
    ///
    /// ```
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
    /// struct Reading(f64);
    ///
    /// #[derive(Debug, PartialEq, Serialize, Deserialize)]
    /// struct Label(String);
    ///
    /// let registry = DynTypeRegistry::from_dyn_types([
    ///     serde_dyn_type::<Reading>("example.Reading"),
    ///     serde_dyn_type::<Label>("example.Label"),
    /// ])?;
    ///
    /// // Readers get a read-only env, not the registry.
    /// let env = registry.env();
    ///
    /// // The seed is `Copy`; one serves for every value read through it.
    /// let seed = env.dyn_value_seed();
    ///
    /// let dyn_type = env.lookup("example.Reading").expect("registered");
    /// let reading = DynValue::new(dyn_type, Reading(21.5))?;
    /// let json = serde_json::to_string(&reading)?;
    /// let mut de = serde_json::Deserializer::from_str(&json);
    /// let restored = seed.deserialize(&mut de)?;
    /// assert_eq!(restored.get::<Reading>(), Some(&Reading(21.5)));
    ///
    /// // A tag the env does not know is an error, not a guess.
    /// let json = r#"{"example.Unknown":{}}"#;
    /// let mut de = serde_json::Deserializer::from_str(json);
    /// assert!(seed.deserialize(&mut de).is_err());
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    fn dyn_value_seed(&self) -> DynValueSeed<'_>;
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use serde::de::DeserializeSeed;

    use super::*;
    use crate::testing::*;

    /// Both implementations answer the same lookups through a trait object.
    #[test]
    fn test_lookup_through_a_trait_object() {
        let registry = registry();
        let env = registry.env();
        let lookups: [&dyn DynTypeLookup; 2] = [&registry, &env];

        let expected = registry.lookup(PROBE_NAME).expect("known");
        for lookup in lookups {
            let found = lookup.lookup(PROBE_NAME).expect("known");
            assert!(Arc::ptr_eq(&found, &expected));
            assert!(lookup.lookup("bunsen.test.Unknown").is_none());
        }
    }

    #[test]
    fn test_seed_through_a_trait_object() {
        let registry = registry();
        let env = registry.env();
        let lookups: [&dyn DynTypeLookup; 2] = [&registry, &env];

        let json = serde_json::to_string(&dyn_probe()).expect("serialize");
        for lookup in lookups {
            let mut de = serde_json::Deserializer::from_str(&json);
            let restored = lookup
                .dyn_value_seed()
                .deserialize(&mut de)
                .expect("deserialize");
            assert_eq!(restored.get::<Probe>(), Some(&probe()));
        }
    }
}
