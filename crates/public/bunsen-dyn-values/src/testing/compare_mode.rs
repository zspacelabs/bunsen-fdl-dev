/// How two wire forms are compared by [`DynValue::try_eq`].
///
/// [`DynValue::try_eq`]: crate::DynValue::try_eq
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum CompareMode {
    /// Structural equality. Floats compare as values, so `NaN` is unequal to
    /// itself.
    Exact,
    /// Structural equality with a tolerance at every float leaf. Integers,
    /// text, and everything else stay exact.
    Approx {
        /// Relative tolerance, scaled by the larger magnitude.
        rel: f64,
        /// Absolute tolerance.
        abs: f64,
        /// Whether two `NaN`s count as equal.
        nan_equal: bool,
    },
}

impl CompareMode {
    /// An approximate mode with the given tolerances, treating `NaN`s as
    /// equal to each other.
    pub fn approx(
        rel: f64,
        abs: f64,
    ) -> Self {
        CompareMode::Approx {
            rel,
            abs,
            nan_equal: true,
        }
    }

    /// Compares two floats under `mode`.
    pub fn floats_equal(
        &self,
        a: f64,
        b: f64,
    ) -> bool {
        match *self {
            CompareMode::Exact => a == b,
            CompareMode::Approx {
                rel,
                abs,
                nan_equal,
            } => {
                if a.is_nan() || b.is_nan() {
                    return nan_equal && a.is_nan() && b.is_nan();
                }
                if a == b {
                    return true;
                }
                if a.is_infinite() || b.is_infinite() {
                    // An infinity matches only itself. The relative bound would
                    // otherwise be infinite, and match everything.
                    return false;
                }
                let diff = (a - b).abs();
                diff <= abs || diff <= rel * a.abs().max(b.abs())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_floats_equal_exact() {
        let exact = CompareMode::Exact;
        assert!(exact.floats_equal(1.0, 1.0));
        assert!(exact.floats_equal(0.0, -0.0));
        let a = f64::INFINITY;
        let b = f64::INFINITY;
        assert!(exact.floats_equal(a, b));
        let b = 1.0 + f64::EPSILON;
        assert!(!exact.floats_equal(1.0, b));
        let a = f64::NAN;
        let b = f64::NAN;
        assert!(!exact.floats_equal(a, b));
    }

    #[test]
    fn test_floats_equal_within_tolerance() {
        // Either tolerance is sufficient on its own.
        let mode = CompareMode::approx(0.0, 1e-6);
        assert!(mode.floats_equal(1.0, 1.0 + 1e-9));
        let mode = CompareMode::approx(1e-6, 0.0);
        assert!(mode.floats_equal(1.0, 1.0 + 1e-9));
        let mode = CompareMode::approx(1e-6, 1e-6);
        assert!(!mode.floats_equal(1.0, 1.0 + 1e-3));

        // Relative tolerance scales with magnitude; absolute does not.
        let mode = CompareMode::approx(1e-9, 0.0);
        assert!(mode.floats_equal(1e12, 1e12 + 1.0));
        let mode = CompareMode::approx(0.0, 0.5);
        assert!(!mode.floats_equal(1e12, 1e12 + 1.0));
    }

    #[test]
    fn test_floats_equal_nan_policy() {
        let a = f64::NAN;
        let b = f64::NAN;
        let mode = CompareMode::approx(0.0, 0.0);
        assert!(mode.floats_equal(a, b));

        let strict = CompareMode::Approx {
            rel: 0.0,
            abs: 0.0,
            nan_equal: false,
        };
        let a = f64::NAN;
        let b = f64::NAN;
        assert!(!strict.floats_equal(a, b));

        // A NaN never matches a number, however loose the tolerance.
        let a = f64::NAN;
        let mode = CompareMode::approx(1.0, 1e300);
        assert!(!mode.floats_equal(a, 0.0));
    }

    #[test]
    fn test_floats_equal_infinities() {
        let loose = CompareMode::approx(1.0, 1.0);
        let a = f64::INFINITY;
        let b = f64::INFINITY;
        assert!(loose.floats_equal(a, b));

        // An infinity matches only itself: the relative bound is infinite
        // there, and must not swallow everything.
        let a = f64::INFINITY;
        let b = f64::NEG_INFINITY;
        assert!(!loose.floats_equal(a, b));
        let a = f64::INFINITY;
        assert!(!loose.floats_equal(a, 1.0));
        let b = f64::NEG_INFINITY;
        assert!(!loose.floats_equal(1.0, b));
    }
}
