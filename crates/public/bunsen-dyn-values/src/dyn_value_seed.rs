use std::fmt;

use serde::{
    Deserializer,
    de,
    de::{
        DeserializeSeed,
        IgnoredAny,
        MapAccess,
        Visitor,
    },
};

use crate::{
    DynPayloadHandle,
    DynTypeCodec,
    DynTypeLookup,
    DynValue,
    errors,
};

/// Reads a [`DynValue`] back from its serialized form, resolving its type
/// name through a [`DynTypeLookup`].
///
/// This is the counterpart of `DynValue`'s [`Serialize`] impl: whatever that
/// writes, this reads.
///
/// # Why a seed, and not `Deserialize`
///
/// serde's ordinary [`Deserialize`] trait is
/// `fn deserialize(deserializer) -> Result<Self, _>`: it gets the input and
/// nothing else. That is enough for a type whose shape is fixed at compile
/// time, but not for a `DynValue`. Its serialized form names its type with a
/// string, and only a registry knows which [`DynType`] (and which codec)
/// that string means. `Deserialize` has nowhere to pass the registry in.
///
/// [`DeserializeSeed`] is serde's answer. A *seed* is a value that carries
/// whatever context reading needs, and its
/// `fn deserialize(self, deserializer) -> Result<Self::Value, _>` does the
/// reading with that context at hand. `DynValueSeed` is such a value: it
/// borrows a lookup, and its `Value` is `DynValue`. Wherever code would call
/// `DynValue::deserialize(deserializer)`, it calls
/// `seed.deserialize(deserializer)` instead.
///
/// Calling the method needs `serde::de::DeserializeSeed` in scope, since it is
/// a trait method.
///
/// # The parts, and who supplies each
///
/// - **Type authors** write a [`DynType`] with a [`DynTypeCodec`], usually
///   through [`serde_dyn_type`], and register it in a [`DynTypeRegistry`] under
///   its wire `type_name`. They never touch the seed: the codec reads only the
///   body, and has no idea the seed or the envelope exist.
/// - **Lookups** turn wire names into dyn types. [`DynTypeRegistry`] and its
///   read-only view [`DynTypeEnv`] are the only ones; [`DynTypeLookup`] is
///   sealed and only unifies their API. Each hands out a seed over itself
///   through [`DynTypeLookup::dyn_value_seed`].
/// - **Readers** take a seed from a lookup and feed it a serde deserializer: a
///   `serde_json::Deserializer`, a CBOR reader, or the deserializer serde
///   passes them while reading a larger structure (see the second example).
///
/// # What it reads
///
/// The enveloped form is a map with exactly one entry, from the dyn type's
/// `type_name` (the *tag*) to the type's own serialized form (the *body*):
///
/// ```text
/// {"example.Reading": {"sensor": "t1", "value": 21.5}}
///  ^ tag              ^ body
/// ```
///
/// Reading it goes:
///
/// 1. tag → [`DynTypeLookup::lookup`] → a [`DynType`];
/// 2. that dyn type → [`DynType::codec`] → a [`DynTypeCodec`];
/// 3. body → [`DynTypeCodec::deserialize`] → a payload;
/// 4. dyn type + payload → [`DynValue::from_payload`] → the `DynValue`.
///
/// The body goes straight from the input to the codec, with no
/// intermediate value, so the seed works with binary and
/// non-self-describing formats as well as text ones.
///
/// # Errors
///
/// It is an error, reported as the deserializer's own error type, if:
/// - the input is not a single-entry map;
/// - the lookup does not know the tag (a tag is never guessed at);
/// - the dyn type is opaque (it has no codec);
/// - the codec rejects the body.
///
/// serde errors keep only a message. The kind and typed cause of an
/// underlying `BunsenError` are lost on the way out.
///
/// # Reuse
///
/// `deserialize` takes the seed by value, but the seed is `Copy` (it is only
/// a borrowed lookup), so one seed serves for any number of values.
///
/// # Example: reading one value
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
/// // The type author's part: a dyn type, registered under its wire name.
/// let dyn_type = serde_dyn_type::<Reading>("example.Reading");
/// let registry = DynTypeRegistry::from_dyn_types([dyn_type.clone()])?;
///
/// // Writing needs no lookup: the value carries its own dyn type.
/// let value = DynValue::new(dyn_type, Reading(21.5))?;
/// let json = serde_json::to_string(&value)?;
/// assert_eq!(json, r#"{"example.Reading":21.5}"#);
///
/// // Reading does: the reader takes a seed from the lookup, and calls it
/// // where it would otherwise call `DynValue::deserialize`.
/// let seed = registry.dyn_value_seed();
/// let mut de = serde_json::Deserializer::from_str(&json);
/// let restored: DynValue = seed.deserialize(&mut de)?;
/// assert_eq!(restored.get::<Reading>(), Some(&Reading(21.5)));
/// # Ok::<(), Box<dyn std::error::Error>>(())
/// ```
///
/// # Example: a `DynValue` inside a larger structure
///
/// A type that holds `DynValue`s cannot derive [`Deserialize`] either, since
/// its fields need the lookup too. It gets a seed of its own, which carries a
/// `DynValueSeed` and hands it down at each place a `DynValue` is read. serde
/// has a `_seed` form of each reading call for this:
/// [`SeqAccess::next_element_seed`] for elements, as below, and
/// [`MapAccess::next_value_seed`] for struct fields and map values.
///
/// ```
/// use std::fmt;
///
/// use bunsen_dyn_values::{
///     DynTypeLookup,
///     DynTypeRegistry,
///     DynValue,
///     DynValueSeed,
///     serde_dyn_type,
/// };
/// use serde::{
///     Deserializer,
///     de::{
///         DeserializeSeed,
///         SeqAccess,
///         Visitor,
///     },
/// };
///
/// /// Reads a list of enveloped values.
/// #[derive(Clone, Copy)]
/// struct DynValueListSeed<'a>(DynValueSeed<'a>);
///
/// impl<'de> DeserializeSeed<'de> for DynValueListSeed<'_> {
///     type Value = Vec<DynValue>;
///
///     fn deserialize<D>(
///         self,
///         deserializer: D,
///     ) -> Result<Vec<DynValue>, D::Error>
///     where
///         D: Deserializer<'de>,
///     {
///         // Tell the deserializer to expect a sequence; it calls back into
///         // the visitor below with each element in turn.
///         deserializer.deserialize_seq(self)
///     }
/// }
///
/// impl<'de> Visitor<'de> for DynValueListSeed<'_> {
///     type Value = Vec<DynValue>;
///
///     fn expecting(
///         &self,
///         f: &mut fmt::Formatter<'_>,
///     ) -> fmt::Result {
///         f.write_str("a list of dyn values")
///     }
///
///     fn visit_seq<A>(
///         self,
///         mut seq: A,
///     ) -> Result<Vec<DynValue>, A::Error>
///     where
///         A: SeqAccess<'de>,
///     {
///         let mut values = Vec::new();
///         // `next_element_seed` where a derived impl would call
///         // `next_element`; the seed is `Copy`, so each element gets it.
///         while let Some(value) = seq.next_element_seed(self.0)? {
///             values.push(value);
///         }
///         Ok(values)
///     }
/// }
///
/// let registry = DynTypeRegistry::from_dyn_types([
///     serde_dyn_type::<f64>("example.Reading"),
///     serde_dyn_type::<String>("example.Label"),
/// ])?;
///
/// let json = r#"[{"example.Label":"t1"},{"example.Reading":21.5}]"#;
/// let mut de = serde_json::Deserializer::from_str(json);
/// let values =
///     DynValueListSeed(registry.dyn_value_seed()).deserialize(&mut de)?;
///
/// assert_eq!(values[0].get::<String>().map(String::as_str), Some("t1"));
/// assert_eq!(values[1].get::<f64>(), Some(&21.5));
/// # Ok::<(), Box<dyn std::error::Error>>(())
/// ```
///
/// [`Serialize`]: serde::Serialize
/// [`Deserialize`]: serde::Deserialize
/// [`DynType`]: crate::DynType
/// [`DynType::codec`]: crate::DynType::codec
/// [`DynTypeRegistry`]: crate::DynTypeRegistry
/// [`DynTypeEnv`]: crate::DynTypeEnv
/// [`serde_dyn_type`]: crate::serde_dyn_type
/// [`SeqAccess::next_element_seed`]: serde::de::SeqAccess::next_element_seed
#[derive(Clone, Copy)]
pub struct DynValueSeed<'a> {
    lookup: &'a dyn DynTypeLookup,
}

impl<'a> DynValueSeed<'a> {
    /// Reads values whose tags resolve through `lookup`.
    ///
    /// Callers get one from [`DynTypeLookup::dyn_value_seed`].
    pub(super) fn new(lookup: &'a dyn DynTypeLookup) -> Self {
        DynValueSeed { lookup }
    }
}

impl<'de> DeserializeSeed<'de> for DynValueSeed<'_> {
    type Value = DynValue;

    fn deserialize<D>(
        self,
        deserializer: D,
    ) -> Result<DynValue, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_map(EnvelopeVisitor {
            lookup: self.lookup,
        })
    }
}

/// Reads the `{ type_name: body }` envelope.
struct EnvelopeVisitor<'a> {
    lookup: &'a dyn DynTypeLookup,
}

impl<'de> Visitor<'de> for EnvelopeVisitor<'_> {
    type Value = DynValue;

    fn expecting(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        f.write_str("a single-entry map from a type name to a value body")
    }

    fn visit_map<A>(
        self,
        mut map: A,
    ) -> Result<DynValue, A::Error>
    where
        A: MapAccess<'de>,
    {
        let type_name: String = map
            .next_key()?
            .ok_or_else(|| de::Error::invalid_length(0, &self))?;
        // serde's `de::Error::custom` keeps only an error's `Display`: the
        // kind and typed cause of a `BunsenError` raised here do not survive
        // to the caller, and `find` cannot see through it.
        let dyn_type = self
            .lookup
            .lookup(&type_name)
            .ok_or_else(|| de::Error::custom(errors::not_found("dyn type", &type_name)))?;
        let codec = dyn_type
            .codec()
            .ok_or_else(|| de::Error::custom(errors::opaque_dyn_type(&*dyn_type)))?;
        let payload = map.next_value_seed(BodySeed { codec })?;
        if map.next_key::<IgnoredAny>()?.is_some() {
            return Err(de::Error::invalid_length(2, &self));
        }
        DynValue::from_payload(dyn_type, payload).map_err(de::Error::custom)
    }
}

/// Reads a body through the codec its tag selected.
struct BodySeed<'a> {
    codec: &'a dyn DynTypeCodec,
}

impl<'de> DeserializeSeed<'de> for BodySeed<'_> {
    type Value = DynPayloadHandle;

    fn deserialize<D>(
        self,
        deserializer: D,
    ) -> Result<DynPayloadHandle, D::Error>
    where
        D: Deserializer<'de>,
    {
        let mut erased = <dyn erased_serde::Deserializer>::erase(deserializer);
        self.codec
            .deserialize(&mut erased)
            .map_err(de::Error::custom)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        DynTypeRegistry,
        testing::{
            json::parse_dyn_type_json_envelope,
            *,
        },
    };

    #[test]
    fn test_seed_reads_through_this_lookup() {
        let json = serde_json::to_string(&dyn_probe()).expect("serialize");

        let registry = registry();
        let mut de = serde_json::Deserializer::from_str(&json);
        let restored = registry
            .dyn_value_seed()
            .deserialize(&mut de)
            .expect("deserialize");
        assert_eq!(restored.get::<Probe>(), Some(&probe()));

        let env = registry.env();
        let mut de = serde_json::Deserializer::from_str(&json);
        let restored = env
            .dyn_value_seed()
            .deserialize(&mut de)
            .expect("deserialize");
        assert_eq!(restored.get::<Probe>(), Some(&probe()));
    }

    #[test]
    fn test_seed_is_available_through_a_trait_object() {
        let registry = registry();
        let lookup: &dyn DynTypeLookup = &registry;

        let json = serde_json::to_string(&dyn_probe()).expect("serialize");
        let mut de = serde_json::Deserializer::from_str(&json);
        let restored = lookup
            .dyn_value_seed()
            .deserialize(&mut de)
            .expect("deserialize");
        assert_eq!(restored.get::<Probe>(), Some(&probe()));
    }

    #[test]
    fn test_seed_resolves_the_tag_through_the_lookup() {
        let lookup = DynTypeRegistry::from_dyn_types([probe_dyn_type()]).expect("registry");
        let json = serde_json::to_string(&dyn_probe()).expect("serialize");
        let restored = parse_dyn_type_json_envelope(&lookup, &json).expect("deserialize");
        assert_eq!(restored.get::<Probe>(), Some(&probe()));

        // A tag the lookup does not resolve is an error, not a guess.
        let json = serde_json::to_string(&dyn_marker(true)).expect("serialize");
        let err = parse_dyn_type_json_envelope(&lookup, &json).expect_err("unknown");
        assert!(err.to_string().contains(MARKER_NAME), "{err}");
    }

    #[test]
    fn test_seed_is_reusable() {
        let registry = registry();
        let seed = DynValueSeed::new(&registry);

        for value in [dyn_probe(), dyn_marker(true)] {
            let json = serde_json::to_string(&value).expect("serialize");
            let mut de = serde_json::Deserializer::from_str(&json);
            let restored = seed.deserialize(&mut de).expect("deserialize");
            restored.assert_eq(&value, CompareMode::Exact);
        }
    }

    #[test]
    fn test_seed_rejects_an_opaque_type() {
        // A known dyn type without a codec cannot be read either.
        let registry = registry();
        let err = parse_dyn_type_json_envelope(&registry, r#"{"bunsen.test.Handle":{}}"#)
            .expect_err("opaque");
        assert!(err.to_string().contains("opaque"), "{err}");
    }

    #[test]
    fn test_seed_rejects_a_malformed_shape() {
        let registry = registry();

        assert!(parse_dyn_type_json_envelope(&registry, r#"{}"#).is_err());
        assert!(parse_dyn_type_json_envelope(&registry, r#"["bunsen.test.Probe"]"#).is_err());
        assert!(
            parse_dyn_type_json_envelope(
                &registry,
                r#"{"bunsen.test.Probe":{"name":"probe","count":3},"bunsen.test.Marker":{"flag":true}}"#
            )
            .is_err()
        );
    }

    #[test]
    fn test_json_round_trip() {
        let registry = registry();

        // A serde-typed payload is written as itself.
        let value = dyn_probe();
        let json = serde_json::to_string(&value).expect("serialize");
        assert_eq!(json, r#"{"bunsen.test.Probe":{"name":"probe","count":3}}"#);
        let restored = parse_dyn_type_json_envelope(&registry, &json).expect("deserialize");
        assert_eq!(restored.type_name(), PROBE_NAME);
        restored.assert_eq(&value, CompareMode::Exact);

        // A proxy-typed payload is written through its wire form.
        let value = dyn_celsius(21.5);
        let json = serde_json::to_string(&value).expect("serialize");
        assert_eq!(json, r#"{"bunsen.test.Celsius":{"millidegrees":21500}}"#);
        let restored = parse_dyn_type_json_envelope(&registry, &json).expect("deserialize");
        assert_eq!(restored.get::<Celsius>(), Some(&Celsius(21.5)));
    }

    #[test]
    fn test_binary_round_trip() {
        // bincode is not self-describing: this only works because the body is
        // written directly, with no intermediate representation, and read back
        // by the concrete type's own `Deserialize`.
        let config = bincode::config::standard();
        let registry = registry();
        let seed = DynValueSeed::new(&registry);

        for value in [dyn_probe(), dyn_celsius(21.5)] {
            let bytes = bincode::serde::encode_to_vec(&value, config).expect("encode");
            let (restored, read) =
                bincode::serde::seed_decode_from_slice(seed, &bytes, config).expect("decode");
            assert_eq!(read, bytes.len());
            restored.assert_eq(&value, CompareMode::Exact);
        }
    }
}
