use std::{
    any::Any,
    fmt,
};

use bunsen::errors::{
    BunsenError,
    BunsenResult,
    ValueMismatch,
    WithOkOrPanic,
};
use ciborium::Value;

use crate::{
    DynValue,
    testing::{
        CompareMode,
        json,
    },
};

/// Test-only comparison, by wire form.
///
/// Two values compare through their own codecs: each body is serialized into
/// a value tree, maps are put into a canonical order, and the trees are walked
/// together. That makes comparison symmetric, needs no `PartialEq` on the
/// payload, and lets floats be compared with a tolerance. What it compares is
/// what crosses the wire, so fields a codec skips are invisible to it. For the
/// payload's own equality, see [`DynValue::assert_eq_as`].
impl DynValue {
    /// The canonical wire form of this value's body.
    pub fn wire_tree(&self) -> BunsenResult<Value> {
        let tree = Value::serialized(&self.body()?).map_err(BunsenError::other)?;
        Ok(json::canonicalize_value(tree))
    }

    /// Finds the first difference between two values' wire forms.
    ///
    /// # Returns
    /// `Ok(None)` if equal, `Ok(Some(description))` if not. `Err` if either
    /// value is opaque or fails to serialize.
    pub fn first_difference(
        &self,
        that: &DynValue,
        mode: CompareMode,
    ) -> BunsenResult<Option<String>> {
        if self.payload_type_id() != that.payload_type_id() {
            return Ok(Some(format!(
                "payload types differ: {:?} vs {:?}",
                self.type_name(),
                that.type_name()
            )));
        }
        let this = self.wire_tree()?;
        let that = that.wire_tree()?;
        Ok(json::first_difference("body", &this, &that, mode))
    }

    /// Compares two values by wire form.
    ///
    /// # Returns
    /// `Ok(false)` when the payload types differ, or when any leaf differs
    /// under `mode`. `Err` if either value is opaque, or a body fails to
    /// serialize.
    pub fn try_eq(
        &self,
        that: &DynValue,
        mode: CompareMode,
    ) -> BunsenResult<bool> {
        Ok(self.first_difference(that, mode)?.is_none())
    }

    /// [`try_eq`](Self::try_eq) under [`CompareMode::approx`].
    pub fn try_almost_eq(
        &self,
        that: &DynValue,
        rel: f64,
        abs: f64,
    ) -> BunsenResult<bool> {
        self.try_eq(that, CompareMode::approx(rel, abs))
    }

    /// Checks equality by wire form, reporting the first difference.
    ///
    /// # Returns
    /// `Policy`, with a [`ValueMismatch`] cause naming the differing path, if
    /// the values are unequal. Other errors as for [`try_eq`](Self::try_eq).
    pub fn try_check_eq(
        &self,
        that: &DynValue,
        mode: CompareMode,
    ) -> BunsenResult<()> {
        match self.first_difference(that, mode)? {
            None => Ok(()),
            Some(diff) => Err(ValueMismatch::Other {
                summary: format!("DynValue::assert_eq: {diff}"),
                details: None,
            }
            .into()),
        }
    }

    /// The panicking form of [`try_check_eq`](Self::try_check_eq).
    pub fn assert_eq(
        &self,
        that: &DynValue,
        mode: CompareMode,
    ) {
        self.try_check_eq(that, mode).ok_or_panic()
    }

    /// Asserts the payload is a `T` equal to `expected`, by `T`'s own
    /// equality.
    ///
    /// # Panics
    /// If the payload is not a `T`, or differs from `expected`.
    pub fn assert_eq_as<T>(
        &self,
        expected: &T,
    ) where
        T: Any + PartialEq + fmt::Debug,
    {
        match self.get::<T>() {
            Some(actual) => {
                assert_eq!(
                    actual,
                    expected,
                    "payload of {:?} differs",
                    self.type_name()
                )
            }
            None => panic!(
                "payload of {:?} is not a {}",
                self.type_name(),
                std::any::type_name::<T>()
            ),
        }
    }
}

#[cfg(test)]
mod tests {
    use bunsen::errors::{
        BunsenErrorKind,
        testing::ErrorMatcher,
    };

    use super::*;
    use crate::{
        serde_dyn_type,
        testing::*,
    };

    #[test]
    fn test_try_eq_compares_wire_forms() {
        let value = dyn_probe();
        assert!(
            value
                .try_eq(&dyn_probe(), CompareMode::Exact)
                .expect("comparable")
        );

        let other = DynValue::new(
            probe_dyn_type(),
            Probe {
                count: 4,
                ..probe()
            },
        )
        .expect("bind");
        assert!(
            !value
                .try_eq(&other, CompareMode::Exact)
                .expect("comparable")
        );

        // Different payload types are unequal, not undecidable.
        assert!(
            !value
                .try_eq(&dyn_marker(true), CompareMode::Exact)
                .expect("comparable")
        );

        // Same payload type under a differently-named dyn type still compares
        // by body: the tag is IO identity, not value identity.
        let aliased =
            DynValue::new(serde_dyn_type::<Probe>("bunsen.test.Probe.v2"), probe()).expect("bind");
        assert!(
            value
                .try_eq(&aliased, CompareMode::Exact)
                .expect("comparable")
        );
    }

    #[test]
    fn test_comparison_is_symmetric() {
        let a = dyn_probe();
        let b = dyn_marker(true);
        assert_eq!(
            a.try_eq(&b, CompareMode::Exact).expect("comparable"),
            b.try_eq(&a, CompareMode::Exact).expect("comparable")
        );
    }

    #[test]
    fn test_check_eq_names_the_differing_path() {
        let other = DynValue::new(
            probe_dyn_type(),
            Probe {
                count: 4,
                ..probe()
            },
        )
        .expect("bind");
        let err = dyn_probe()
            .try_check_eq(&other, CompareMode::Exact)
            .expect_err("differs");
        ErrorMatcher::kind(BunsenErrorKind::Policy)
            .display_contains("body.count: 3 != 4")
            .assert(&err);
    }

    #[test]
    fn test_approx_applies_only_to_float_leaves() {
        let a = dyn_sample(1.0);
        let b = dyn_sample(1.0 + 1e-9);
        assert!(!a.try_eq(&b, CompareMode::Exact).expect("comparable"));
        assert!(a.try_almost_eq(&b, 1e-6, 0.0).expect("comparable"));
        assert!(a.try_almost_eq(&b, 0.0, 1e-6).expect("comparable"));
        assert!(!a.try_almost_eq(&b, 1e-12, 1e-12).expect("comparable"));

        // Integers never get a tolerance.
        let other = DynValue::new(
            probe_dyn_type(),
            Probe {
                count: 4,
                ..probe()
            },
        )
        .expect("bind");
        assert!(
            !dyn_probe()
                .try_eq(&other, CompareMode::approx(1.0, 1e9))
                .expect("comparable")
        );
    }

    #[test]
    fn test_nan_policy() {
        let a = dyn_sample(f64::NAN);
        let b = dyn_sample(f64::NAN);
        assert!(!a.try_eq(&b, CompareMode::Exact).expect("comparable"));
        assert!(
            a.try_eq(&b, CompareMode::approx(0.0, 0.0))
                .expect("comparable")
        );
        let strict = CompareMode::Approx {
            rel: 0.0,
            abs: 0.0,
            nan_equal: false,
        };
        assert!(!a.try_eq(&b, strict).expect("comparable"));

        // A NaN never matches a number, under any policy.
        assert!(
            !a.try_eq(&dyn_sample(0.0), CompareMode::approx(1.0, 1.0))
                .expect("comparable")
        );
    }

    #[test]
    fn test_map_order_is_canonical() {
        // Each `HashMap` hashes with its own random state, so two bags built
        // from the same entries can serialize in different orders.
        let a = dyn_bag(&[("x", 1), ("y", 2), ("z", 3)]);
        let b = dyn_bag(&[("z", 3), ("y", 2), ("x", 1)]);
        a.assert_eq(&b, CompareMode::Exact);

        let c = dyn_bag(&[("x", 1), ("y", 2), ("z", 4)]);
        let err = a.try_check_eq(&c, CompareMode::Exact).expect_err("differs");
        ErrorMatcher::kind(BunsenErrorKind::Policy)
            .display_contains("body.items.z: 3 != 4")
            .assert(&err);
    }

    #[test]
    fn test_opaque_values_cannot_be_compared() {
        let err = dyn_handle(1)
            .try_eq(&dyn_handle(1), CompareMode::Exact)
            .expect_err("opaque");
        ErrorMatcher::kind(BunsenErrorKind::Unsupported)
            .display_contains(HANDLE_NAME)
            .assert(&err);
    }

    #[test]
    fn test_assert_eq_as_uses_the_payload_type() {
        dyn_probe().assert_eq_as(&probe());
    }

    #[test]
    #[should_panic(expected = "is not a")]
    fn test_assert_eq_as_rejects_a_foreign_type() {
        dyn_probe().assert_eq_as(&Marker { flag: true });
    }

    #[test]
    #[should_panic(expected = "differs")]
    fn test_assert_eq_as_rejects_a_different_value() {
        dyn_probe().assert_eq_as(&Probe {
            count: 4,
            ..probe()
        });
    }
}
