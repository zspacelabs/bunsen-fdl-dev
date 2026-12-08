# bunsen-dyn-values

Dyn values: registered, type-erased payloads. A `DynValue` is a payload
behind a shared handle, paired with the `DynType` that gives it meaning:
its wire name, its in-process identity, its `Debug`, an optional codec, and
an optional size estimate.

Tightly coupled code downcasts a value and works with the payload itself.
Loosely coupled code (logging, channels, debugging, files) works through the
`DynType` alone, without knowing the payload's Rust type.

The crate is flow-agnostic. A flow crate carries dyn values in its rows, and
reads them back from row files through a registry, but nothing here knows
about flows, so a crate that only binds a new dyn type depends on this crate
alone. Keep it that way: no flow or domain dependency.

## The parts

| What                               | Items                                                                       |
| ---------------------------------- | --------------------------------------------------------------------------- |
| A value                            | `DynValue`, its payload handle `DynPayloadHandle`                           |
| A value's type                     | the `DynType` trait, its handle `DynTypeHandle`                             |
| Building a dyn type                | `serde_dyn_type`, `proxy_dyn_type`, `opaque_dyn_type`, `sized_dyn_type`     |
| Finding a dyn type by wire name    | `DynTypeRegistry`, its read-only view `DynTypeEnv`, both a `DynTypeLookup`  |
| Writing and reading a value's body | `DynTypeCodec`, `DynValueBody`                                              |
| Reading a value back               | `DynValueSeed`, from `DynTypeLookup::dyn_value_seed`                        |
| The stock scalars                  | `DynScalar`, `dyn_scalar_type`, `dyn_scalar_types`, `DynValue::from_scalar` |
| Value equality                     | `DynValue::value_eq`, by `DynType::payload_eq`                              |

The four ways to build a dyn type:

- `serde_dyn_type::<T>(name)`: `T` is serde-capable, and crosses the wire as
  itself.
- `proxy_dyn_type::<T, W>(name)`: `T` is not, and crosses the wire as the
  proxy `W`, converted on the way out and validated on the way back in.
- `opaque_dyn_type::<T>(name)`: `T` cannot leave the process. It has no
  codec, so writing or reading one is an error.
- `sized_dyn_type::<T>(dyn_type, approx_bytes)`: wraps any of the above so
  its values report a size estimate (used for channel byte accounting).

## The stock scalars

`String`, `bool`, `i64`, `u64` and `f64` are dyn types every crate names
the same way: `serde_dyn_type`s under fixed snake_case wire names,
`"string"`, `"bool"`, `"i64"`, `"u64"` and `"f64"` (`DynScalar::DYN_TYPE_NAME`).
`DynValue::from_scalar(42u64)` builds one, `get::<u64>()` reads it back,
and `dyn_scalar_types()` registers all five.

They are dyn types, not a new kind of value: a crate that carries dyn
values carries them with no change, and a
host scalar such as a path, a label or a seed is no longer a type each
crate binds under a name of its own.

A stock scalar has **value equality**, its own `PartialEq`:
`DynValue::value_eq` answers `Some(true)` or `Some(false)` for two of
them (`f64` by IEEE, so `NaN` equals nothing). It asks the dyn type
(`DynType::payload_eq`), which by default has no equality, so for most dyn
types the answer is `None`: a payload compares by identity (`is_ident`),
or by wire form in tests. Two values of different payload types are
always unequal.

## Two identities

A dyn type has two identities, kept apart on purpose:

- `DynType::payload_type_id` is the in-process identity, and is what the
  hot path keys on.
- `DynType::type_name` is the wire identity, chosen by whoever registers
  the type (not derived from the Rust type), and is only for IO.

## On the wire

A `DynValue` serializes as a single-entry map from its type name to its
body, the type's own serialized form:

```text
{"example.Reading": {"sensor": "t1", "value": 21.5}}
```

Writing needs no registry, since a value carries its dyn type. Reading does:
only a lookup knows what a type name means, so a value is read back through
a `DynValueSeed` (a serde `DeserializeSeed`) taken from a registry or env.
The body goes straight between the format and the codec, with no
intermediate value, so binary and non-self-describing formats work as well
as text ones.

```rust
use bunsen_dyn_values::{
    DynTypeLookup,
    DynTypeRegistry,
    DynValue,
    serde_dyn_type,
};
use serde::{
    Deserialize,
    Serialize,
    de::DeserializeSeed,
};

#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct Reading {
    sensor: String,
    value: f64,
}

// Bind the type under a wire name, and register it.
let dyn_type = serde_dyn_type::<Reading>("example.Reading");
let registry = DynTypeRegistry::from_dyn_types([dyn_type.clone()]).expect("registry");

// A value, and its payload back by downcast.
let value = DynValue::new(
    dyn_type,
    Reading {
        sensor: "t1".to_string(),
        value: 21.5,
    },
)
.expect("value");
assert_eq!(value.get::<Reading>().map(|r| r.value), Some(21.5));

// Written as an envelope; read back through the registry's seed.
let json = serde_json::to_string(&value).expect("serialize");
let mut de = serde_json::Deserializer::from_str(&json);
let restored = registry.dyn_value_seed().deserialize(&mut de).expect("deserialize");
assert_eq!(restored.get::<Reading>(), value.get::<Reading>());
```

`DynValueSeed`'s rustdoc says more: why a seed and not `Deserialize`, who
supplies each part, its errors, and how to read dyn values nested in a
structure of your own.

## Features

- `testing`: fixtures (payload types and dyn types of each kind, a
  registry), value comparison (`CompareMode`), and JSON helpers
  (`testing::json`), for this crate's tests and its dependents'.
