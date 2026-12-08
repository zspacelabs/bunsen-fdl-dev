//! JSON helpers for dyn value serde tests: encoding and decoding value
//! bodies and envelopes, and ordering and diffing decoded value trees.

use std::cmp::Ordering;

use bunsen::errors::{
    BunsenError,
    BunsenResult,
};
use ciborium::Value;
use serde::de::DeserializeSeed;

use crate::{
    DynTypeHandle,
    DynTypeLookup,
    DynValue,
    testing::CompareMode,
};

/// Writes a value's body, without the envelope, as JSON.
pub fn dyn_value_to_json_string(value: &DynValue) -> BunsenResult<String> {
    serde_json::to_string(&value.body()?).map_err(BunsenError::other)
}

/// Reads a JSON body back through a dyn type's codec.
pub fn parse_dyn_type_json_body(
    dyn_type: &DynTypeHandle,
    body: &str,
) -> BunsenResult<DynValue> {
    let codec = dyn_type.codec().expect("codec");
    let mut json = serde_json::Deserializer::from_str(body);
    let mut erased = <dyn erased_serde::Deserializer>::erase(&mut json);
    let payload = codec.deserialize(&mut erased)?;
    DynValue::from_payload(dyn_type.clone(), payload)
}

/// Reads one enveloped value from JSON, resolving its tag through `lookup`.
pub fn parse_dyn_type_json_envelope(
    lookup: &dyn DynTypeLookup,
    json: impl AsRef<str>,
) -> Result<DynValue, serde_json::Error> {
    let mut de = serde_json::Deserializer::from_str(json.as_ref());
    lookup.dyn_value_seed().deserialize(&mut de)
}

/// Puts map entries into a total order, recursively.
pub fn canonicalize_value(value: Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.into_iter().map(canonicalize_value).collect()),
        Value::Map(entries) => {
            let mut entries: Vec<(Value, Value)> = entries
                .into_iter()
                .map(|(key, value)| (canonicalize_value(key), canonicalize_value(value)))
                .collect();
            entries.sort_by(|(a, _), (b, _)| cmp_value(a, b));
            Value::Map(entries)
        }
        Value::Tag(tag, inner) => Value::Tag(tag, Box::new(canonicalize_value(*inner))),
        other => other,
    }
}

/// A total order over value trees, used only to canonicalize map order.
pub fn cmp_value(
    a: &Value,
    b: &Value,
) -> Ordering {
    fn rank(value: &Value) -> u8 {
        match value {
            Value::Null => 0,
            Value::Bool(_) => 1,
            Value::Integer(_) => 2,
            Value::Float(_) => 3,
            Value::Text(_) => 4,
            Value::Bytes(_) => 5,
            Value::Array(_) => 6,
            Value::Map(_) => 7,
            Value::Tag(..) => 8,
            _ => 9,
        }
    }

    fn cmp_seq<'a>(
        mut a: impl Iterator<Item = &'a Value>,
        mut b: impl Iterator<Item = &'a Value>,
    ) -> Ordering {
        loop {
            match (a.next(), b.next()) {
                (Some(a), Some(b)) => match cmp_value(a, b) {
                    Ordering::Equal => continue,
                    unequal => return unequal,
                },
                (None, Some(_)) => return Ordering::Less,
                (Some(_), None) => return Ordering::Greater,
                (None, None) => return Ordering::Equal,
            }
        }
    }

    match (a, b) {
        (Value::Bool(a), Value::Bool(b)) => a.cmp(b),
        (Value::Integer(a), Value::Integer(b)) => i128::from(*a).cmp(&i128::from(*b)),
        (Value::Float(a), Value::Float(b)) => a.total_cmp(b),
        (Value::Text(a), Value::Text(b)) => a.cmp(b),
        (Value::Bytes(a), Value::Bytes(b)) => a.cmp(b),
        (Value::Array(a), Value::Array(b)) => cmp_seq(a.iter(), b.iter()),
        (Value::Map(a), Value::Map(b)) => cmp_seq(
            a.iter().flat_map(|(k, v)| [k, v]),
            b.iter().flat_map(|(k, v)| [k, v]),
        ),
        (Value::Tag(ta, a), Value::Tag(tb, b)) => ta.cmp(tb).then_with(|| cmp_value(a, b)),
        _ => rank(a).cmp(&rank(b)),
    }
}

/// Renders a leaf for a difference report.
pub fn render_leaf_value(value: &Value) -> String {
    match value {
        Value::Null => "null".to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Integer(i) => i128::from(*i).to_string(),
        Value::Float(f) => format!("{f:?}"),
        Value::Text(s) => format!("{s:?}"),
        other => format!("{other:?}"),
    }
}

/// Walks two canonical trees together, describing the first difference.
pub fn first_difference(
    path: &str,
    this: &Value,
    that: &Value,
    mode: CompareMode,
) -> Option<String> {
    match (this, that) {
        (Value::Float(a), Value::Float(b)) => {
            let a1 = *a;
            let b1 = *b;
            (!mode.floats_equal(a1, b1)).then(|| {
                format!(
                    "{path}: {} != {}",
                    render_leaf_value(this),
                    render_leaf_value(that)
                )
            })
        }
        (Value::Array(a), Value::Array(b)) => {
            if a.len() != b.len() {
                return Some(format!("{path}: length {} != {}", a.len(), b.len()));
            }
            a.iter().zip(b).enumerate().find_map(|(index, (a, b))| {
                first_difference(&format!("{path}[{index}]"), a, b, mode)
            })
        }
        (Value::Map(a), Value::Map(b)) => {
            if a.len() != b.len() {
                return Some(format!(
                    "{path}: {} entries != {} entries",
                    a.len(),
                    b.len()
                ));
            }
            a.iter().zip(b).find_map(|((ka, va), (kb, vb))| {
                if ka != kb {
                    return Some(format!(
                        "{path}: key {} != {}",
                        render_leaf_value(ka),
                        render_leaf_value(kb)
                    ));
                }
                let key = match ka {
                    Value::Text(text) => text.clone(),
                    other => render_leaf_value(other),
                };
                first_difference(&format!("{path}.{key}"), va, vb, mode)
            })
        }
        (Value::Tag(ta, a), Value::Tag(tb, b)) => {
            if ta != tb {
                return Some(format!("{path}: tag {ta} != {tb}"));
            }
            first_difference(path, a, b, mode)
        }
        _ => (this != that).then(|| {
            format!(
                "{path}: {} != {}",
                render_leaf_value(this),
                render_leaf_value(that)
            )
        }),
    }
}

#[cfg(test)]
mod tests {
    use bunsen::errors::{
        BunsenErrorKind,
        testing::ErrorMatcher,
    };

    use super::*;
    use crate::testing::*;

    fn int(i: i64) -> Value {
        Value::Integer(i.into())
    }

    fn text(s: &str) -> Value {
        Value::Text(s.to_string())
    }

    fn map(entries: &[(&str, Value)]) -> Value {
        Value::Map(
            entries
                .iter()
                .map(|(key, value)| (text(key), value.clone()))
                .collect(),
        )
    }

    fn tag(
        tag: u64,
        inner: Value,
    ) -> Value {
        Value::Tag(tag, Box::new(inner))
    }

    #[test]
    fn test_encode_body_writes_the_bare_body() {
        assert_eq!(
            dyn_value_to_json_string(&dyn_probe()).expect("encode"),
            r#"{"name":"probe","count":3}"#
        );

        // A proxy-typed payload writes its wire form.
        assert_eq!(
            dyn_value_to_json_string(&dyn_celsius(21.5)).expect("encode"),
            r#"{"millidegrees":21500}"#
        );
    }

    #[test]
    fn test_encode_body_rejects_opaque_values() {
        let err = dyn_value_to_json_string(&dyn_handle(7)).expect_err("opaque");
        ErrorMatcher::kind(BunsenErrorKind::Unsupported)
            .display_contains(HANDLE_NAME)
            .assert(&err);
    }

    #[test]
    fn test_decode_body_reads_through_the_codec() {
        let restored = parse_dyn_type_json_body(&probe_dyn_type(), r#"{"name":"probe","count":3}"#)
            .expect("decode");
        assert_eq!(restored.type_name(), PROBE_NAME);
        assert_eq!(restored.get::<Probe>(), Some(&probe()));

        let restored = parse_dyn_type_json_body(&celsius_dyn_type(), r#"{"millidegrees":21500}"#)
            .expect("decode");
        assert_eq!(restored.get::<Celsius>(), Some(&Celsius(21.5)));
    }

    #[test]
    fn test_decode_body_reports_a_malformed_body() {
        let err = parse_dyn_type_json_body(&probe_dyn_type(), r#"{"name":"probe"}"#)
            .expect_err("malformed");
        ErrorMatcher::kind(BunsenErrorKind::InvalidResource)
            .display_contains("missing field")
            .assert(&err);
    }

    #[test]
    #[should_panic(expected = "codec")]
    fn test_decode_body_panics_on_an_opaque_dyn_type() {
        let _ = parse_dyn_type_json_body(&handle_dyn_type(), "{}");
    }

    #[test]
    fn test_read_json_resolves_the_tag() {
        let json = serde_json::to_string(&dyn_probe()).expect("serialize");

        let restored = parse_dyn_type_json_envelope(&registry(), &json).expect("read");
        assert_eq!(restored.get::<Probe>(), Some(&probe()));

        // A read-only env resolves the same tags.
        let restored = parse_dyn_type_json_envelope(&registry().env(), &json).expect("read");
        assert_eq!(restored.get::<Probe>(), Some(&probe()));
    }

    #[test]
    fn test_read_json_rejects_an_unknown_tag() {
        let err = parse_dyn_type_json_envelope(&registry(), r#"{"bunsen.test.Unknown":{}}"#)
            .expect_err("unknown");
        assert!(err.to_string().contains("bunsen.test.Unknown"), "{err}");
    }

    #[test]
    fn test_canonical_sorts_map_entries() {
        let value = map(&[("b", int(1)), ("a", int(2))]);
        assert_eq!(
            canonicalize_value(value),
            map(&[("a", int(2)), ("b", int(1))])
        );
    }

    #[test]
    fn test_canonical_recurses() {
        // Through map values, arrays, and tags.
        let inner = map(&[("z", int(1)), ("y", int(2))]);
        let value = map(&[("outer", Value::Array(vec![tag(7, inner)]))]);

        let sorted = map(&[("y", int(2)), ("z", int(1))]);
        let expected = map(&[("outer", Value::Array(vec![tag(7, sorted)]))]);
        assert_eq!(canonicalize_value(value), expected);
    }

    #[test]
    fn test_canonical_leaves_scalars_alone() {
        let scalars = [
            Value::Null,
            Value::Bool(true),
            int(-3),
            Value::Float(1.5),
            text("x"),
            Value::Bytes(vec![1, 2]),
        ];
        for value in scalars {
            assert_eq!(canonicalize_value(value.clone()), value);
        }
    }

    #[test]
    fn test_cmp_value_orders_within_a_variant() {
        assert_eq!(
            cmp_value(&Value::Bool(false), &Value::Bool(true)),
            Ordering::Less
        );
        assert_eq!(cmp_value(&int(-1), &int(1)), Ordering::Less);
        assert_eq!(
            cmp_value(&Value::Float(-0.0), &Value::Float(0.0)),
            Ordering::Less
        );
        assert_eq!(
            cmp_value(&Value::Float(1.0), &Value::Float(f64::NAN)),
            Ordering::Less
        );
        assert_eq!(cmp_value(&text("a"), &text("b")), Ordering::Less);
        assert_eq!(
            cmp_value(&Value::Bytes(vec![1]), &Value::Bytes(vec![1, 0])),
            Ordering::Less
        );

        // Tags order by tag, then by content.
        assert_eq!(cmp_value(&tag(1, int(9)), &tag(2, int(0))), Ordering::Less);
        assert_eq!(cmp_value(&tag(1, int(0)), &tag(1, int(9))), Ordering::Less);
    }

    #[test]
    fn test_cmp_value_orders_sequences_lexicographically() {
        let short = Value::Array(vec![int(1)]);
        let long = Value::Array(vec![int(1), int(0)]);
        assert_eq!(cmp_value(&short, &long), Ordering::Less);
        assert_eq!(
            cmp_value(&Value::Array(vec![int(2)]), &long),
            Ordering::Greater
        );
        assert_eq!(
            cmp_value(&Value::Array(vec![]), &Value::Array(vec![])),
            Ordering::Equal
        );

        // Maps compare over their flattened entries.
        assert_eq!(
            cmp_value(&map(&[("a", int(1))]), &map(&[("a", int(2))])),
            Ordering::Less
        );
        assert_eq!(
            cmp_value(&map(&[("a", int(1))]), &map(&[("b", int(0))])),
            Ordering::Less
        );
    }

    #[test]
    fn test_cmp_value_orders_variants_by_rank() {
        let ladder = [
            Value::Null,
            Value::Bool(false),
            int(0),
            Value::Float(0.0),
            text(""),
            Value::Bytes(vec![]),
            Value::Array(vec![]),
            Value::Map(vec![]),
            tag(0, Value::Null),
        ];
        for (i, a) in ladder.iter().enumerate() {
            for (j, b) in ladder.iter().enumerate() {
                assert_eq!(cmp_value(a, b), i.cmp(&j), "{a:?} vs {b:?}");
            }
        }
    }

    #[test]
    fn test_cmp_value_is_a_total_order() {
        let values = vec![
            Value::Null,
            Value::Bool(true),
            int(-5),
            int(3),
            Value::Float(f64::NEG_INFINITY),
            Value::Float(2.5),
            Value::Float(f64::NAN),
            text("a"),
            text("ab"),
            Value::Bytes(vec![0]),
            Value::Array(vec![int(1)]),
            Value::Array(vec![int(1), int(2)]),
            map(&[("k", int(1))]),
            tag(3, text("t")),
        ];

        // Antisymmetric, including for NaN, which `total_cmp` places.
        for a in &values {
            for b in &values {
                assert_eq!(cmp_value(a, b), cmp_value(b, a).reverse(), "{a:?} vs {b:?}");
            }
        }

        // Sorting from either end lands on the same chain.
        let mut forward = values.clone();
        forward.sort_by(cmp_value);
        let mut backward: Vec<Value> = values.iter().rev().cloned().collect();
        backward.sort_by(cmp_value);
        assert!(
            forward
                .iter()
                .zip(&backward)
                .all(|(a, b)| cmp_value(a, b) == Ordering::Equal)
        );
        for pair in forward.windows(2) {
            assert_ne!(cmp_value(&pair[0], &pair[1]), Ordering::Greater);
        }
    }

    #[test]
    fn test_leaf_renders_scalars_plainly() {
        assert_eq!(render_leaf_value(&Value::Null), "null");
        assert_eq!(render_leaf_value(&Value::Bool(true)), "true");
        assert_eq!(render_leaf_value(&int(42)), "42");
        assert_eq!(render_leaf_value(&int(-7)), "-7");
        assert_eq!(render_leaf_value(&Value::Float(1.5)), "1.5");
        assert_eq!(render_leaf_value(&Value::Float(2.0)), "2.0");
        assert_eq!(render_leaf_value(&text("hi")), "\"hi\"");

        // Composites fall back to their debug form.
        assert!(render_leaf_value(&Value::Array(vec![])).starts_with("Array("));
    }

    #[test]
    fn test_first_difference_is_none_for_equal_trees() {
        let value = map(&[
            ("a", Value::Array(vec![int(1), Value::Float(2.0)])),
            ("t", tag(1, text("x"))),
        ]);
        assert_eq!(
            first_difference("body", &value, &value.clone(), CompareMode::Exact),
            None
        );
    }

    #[test]
    fn test_first_difference_names_the_path() {
        let a = map(&[("items", Value::Array(vec![int(1), int(2)]))]);
        let b = map(&[("items", Value::Array(vec![int(1), int(3)]))]);
        assert_eq!(
            first_difference("body", &a, &b, CompareMode::Exact).as_deref(),
            Some("body.items[1]: 2 != 3")
        );

        // Tags are transparent in the path.
        assert_eq!(
            first_difference("body", &tag(1, int(1)), &tag(1, int(2)), CompareMode::Exact)
                .as_deref(),
            Some("body: 1 != 2")
        );
    }

    #[test]
    fn test_first_difference_reports_shape_mismatches() {
        let exact = CompareMode::Exact;

        let one = Value::Array(vec![int(1)]);
        let two = Value::Array(vec![int(1), int(2)]);
        assert_eq!(
            first_difference("p", &one, &two, exact).as_deref(),
            Some("p: length 1 != 2")
        );

        assert_eq!(
            first_difference("p", &map(&[("a", int(1))]), &map(&[]), exact).as_deref(),
            Some("p: 1 entries != 0 entries")
        );
        assert_eq!(
            first_difference("p", &map(&[("a", int(1))]), &map(&[("b", int(1))]), exact).as_deref(),
            Some("p: key \"a\" != \"b\"")
        );
        assert_eq!(
            first_difference("p", &tag(1, int(0)), &tag(2, int(0)), exact).as_deref(),
            Some("p: tag 1 != 2")
        );

        // Different variants fall through to a plain leaf report.
        assert_eq!(
            first_difference("p", &int(3), &text("x"), exact).as_deref(),
            Some("p: 3 != \"x\"")
        );
    }

    #[test]
    fn test_first_difference_applies_the_float_mode() {
        let a = map(&[("v", Value::Float(1.0))]);
        let b = map(&[("v", Value::Float(1.0 + 1e-9))]);
        assert_eq!(
            first_difference("body", &a, &b, CompareMode::Exact).as_deref(),
            Some("body.v: 1.0 != 1.000000001")
        );
        assert_eq!(
            first_difference("body", &a, &b, CompareMode::approx(1e-6, 0.0)),
            None
        );

        // Integers are never approximate.
        assert_eq!(
            first_difference("body", &int(3), &int(4), CompareMode::approx(1.0, 1e9)).as_deref(),
            Some("body: 3 != 4")
        );
    }

    #[test]
    fn test_first_difference_expects_canonical_maps() {
        // The walk zips entries in order, so callers canonicalize first.
        let a = map(&[("x", int(1)), ("y", int(2))]);
        let b = map(&[("y", int(2)), ("x", int(1))]);
        assert!(first_difference("p", &a, &b, CompareMode::Exact).is_some());
        assert_eq!(
            first_difference(
                "p",
                &canonicalize_value(a),
                &canonicalize_value(b),
                CompareMode::Exact
            ),
            None
        );
    }

    #[test]
    fn test_first_difference_labels_non_text_keys() {
        let a = Value::Map(vec![(int(1), int(10))]);
        let b = Value::Map(vec![(int(1), int(11))]);
        assert_eq!(
            first_difference("p", &a, &b, CompareMode::Exact).as_deref(),
            Some("p.1: 10 != 11")
        );
    }
}
