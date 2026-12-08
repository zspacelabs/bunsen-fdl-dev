use std::{
    collections::HashMap,
    fmt,
    sync::atomic::{
        AtomicU64,
        Ordering as AtomicOrdering,
    },
};

use serde::{
    Deserialize,
    Serialize,
};

use crate::{
    DynTypeHandle,
    DynTypeRegistry,
    DynValue,
    opaque_dyn_type,
    proxy_dyn_type,
    serde_dyn_type,
};

/// The wire name of [`Probe`].
pub const PROBE_NAME: &str = "bunsen.test.Probe";
/// The wire name of [`Marker`].
pub const MARKER_NAME: &str = "bunsen.test.Marker";
/// The wire name of [`Handle`].
pub const HANDLE_NAME: &str = "bunsen.test.Handle";
/// The wire name of [`Celsius`].
pub const CELSIUS_NAME: &str = "bunsen.test.Celsius";
/// The wire name of [`Sample`].
pub const SAMPLE_NAME: &str = "bunsen.test.Sample";
/// The wire name of [`Bag`].
pub const BAG_NAME: &str = "bunsen.test.Bag";

/// A serde-capable payload.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Probe {
    /// A label.
    pub name: String,
    /// A count.
    pub count: u32,
}

/// A second serde-capable payload, to test type mismatches.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Marker {
    /// A flag.
    pub flag: bool,
}

/// A serde-capable payload carrying a float, for tolerance comparisons.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Sample {
    /// A measurement.
    pub value: f64,
}

/// A serde-capable payload carrying an unordered map.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Bag {
    /// Named counts, in no particular order.
    pub items: HashMap<String, u32>,
}

/// A payload that cannot leave the process.
#[derive(Debug)]
pub struct Handle {
    slot: AtomicU64,
}

impl Handle {
    /// A handle on `slot`.
    pub fn new(slot: u64) -> Self {
        Handle {
            slot: AtomicU64::new(slot),
        }
    }

    /// The current slot.
    pub fn load(&self) -> u64 {
        self.slot.load(AtomicOrdering::Relaxed)
    }
}

/// A payload that is deliberately *not* serde-capable.
#[derive(Debug, Clone, PartialEq)]
pub struct Celsius(pub f64);

/// The wire proxy for [`Celsius`].
#[derive(Debug, Serialize, Deserialize)]
pub struct CelsiusWire {
    /// Thousandths of a degree.
    pub millidegrees: i64,
}

/// The decode failure for a [`CelsiusWire`] below absolute zero.
#[derive(Debug)]
pub struct BelowAbsoluteZero(pub i64);

impl fmt::Display for BelowAbsoluteZero {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        write!(f, "{} is below absolute zero", self.0)
    }
}

impl From<&Celsius> for CelsiusWire {
    fn from(value: &Celsius) -> Self {
        CelsiusWire {
            millidegrees: (value.0 * 1000.0).round() as i64,
        }
    }
}

impl TryFrom<CelsiusWire> for Celsius {
    type Error = BelowAbsoluteZero;

    fn try_from(value: CelsiusWire) -> Result<Self, Self::Error> {
        if value.millidegrees < -273_150 {
            return Err(BelowAbsoluteZero(value.millidegrees));
        }
        Ok(Celsius(value.millidegrees as f64 / 1000.0))
    }
}

/// The canonical [`Probe`].
pub fn probe() -> Probe {
    Probe {
        name: "probe".to_string(),
        count: 3,
    }
}

/// A dyn type for [`Probe`] under [`PROBE_NAME`].
pub fn probe_dyn_type() -> DynTypeHandle {
    serde_dyn_type::<Probe>(PROBE_NAME)
}

/// The canonical [`Probe`], as a dyn value.
pub fn dyn_probe() -> DynValue {
    DynValue::new(probe_dyn_type(), probe()).expect("bind")
}

/// A dyn type for [`Marker`] under [`MARKER_NAME`].
pub fn marker_dyn_type() -> DynTypeHandle {
    serde_dyn_type::<Marker>(MARKER_NAME)
}

/// A [`Marker`] dyn value.
pub fn dyn_marker(flag: bool) -> DynValue {
    DynValue::new(marker_dyn_type(), Marker { flag }).expect("bind")
}

/// A dyn type for [`Celsius`] under [`CELSIUS_NAME`], proxied through
/// [`CelsiusWire`].
pub fn celsius_dyn_type() -> DynTypeHandle {
    proxy_dyn_type::<Celsius, CelsiusWire>(CELSIUS_NAME)
}

/// A [`Celsius`] dyn value.
pub fn dyn_celsius(degrees: f64) -> DynValue {
    DynValue::new(celsius_dyn_type(), Celsius(degrees)).expect("bind")
}

/// A dyn type for [`Sample`] under [`SAMPLE_NAME`].
pub fn sample_dyn_type() -> DynTypeHandle {
    serde_dyn_type::<Sample>(SAMPLE_NAME)
}

/// A [`Sample`] dyn value.
pub fn dyn_sample(value: f64) -> DynValue {
    DynValue::new(sample_dyn_type(), Sample { value }).expect("bind")
}

/// A dyn type for [`Bag`] under [`BAG_NAME`].
pub fn bag_dyn_type() -> DynTypeHandle {
    serde_dyn_type::<Bag>(BAG_NAME)
}

/// A [`Bag`] dyn value, with `items` inserted in the order given.
pub fn dyn_bag(items: &[(&str, u32)]) -> DynValue {
    let items = items
        .iter()
        .map(|(name, count)| (name.to_string(), *count))
        .collect();
    DynValue::new(bag_dyn_type(), Bag { items }).expect("bind")
}

/// An opaque dyn type for [`Handle`] under [`HANDLE_NAME`].
pub fn handle_dyn_type() -> DynTypeHandle {
    opaque_dyn_type::<Handle>(HANDLE_NAME)
}

/// A [`Handle`] dyn value.
pub fn dyn_handle(slot: u64) -> DynValue {
    DynValue::new(handle_dyn_type(), Handle::new(slot)).expect("bind")
}

/// Every dyn type above, registered by wire name.
pub fn registry() -> DynTypeRegistry {
    DynTypeRegistry::from_dyn_types([
        probe_dyn_type(),
        marker_dyn_type(),
        celsius_dyn_type(),
        sample_dyn_type(),
        bag_dyn_type(),
        handle_dyn_type(),
    ])
    .expect("registry")
}
