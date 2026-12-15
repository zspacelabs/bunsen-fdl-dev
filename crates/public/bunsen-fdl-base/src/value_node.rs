//! Free-form data, whose equality is the book's `ValueNode` Equality.

use indexmap::IndexMap;

/// A node of free-form data: a check's or a process's parameters, or a
/// `value_node` column's value.
///
/// A restriction of CBOR's data model: null, booleans, floating-point
/// numbers, text, lists, and maps with text keys. There is no integer case:
/// a number is a double, NaN and the infinities included.
///
/// A map keeps its keys in the order they were written, for writing a
/// document back as it was read; the order plays no part in equality.
///
/// This type holds the data and its equality only: reading one from a
/// document, and writing one, belong to the crates that read and write
/// documents.
///
/// Its [`PartialEq`] is the book's `ValueNode` Equality: the same case, and
/// for a number, equal doubles or both NaN (one NaN; `0 = -0`); lists equal
/// element by element; maps with the same keys, equal value by value. It is
/// an equivalence, NaN included, so it is also [`Eq`]. It compares
/// contracts' parts (a check's config); a row never compares its values,
/// even a `value_node` column's.
#[derive(Debug, Clone)]
pub enum ValueNode {
    /// No value.
    Null,
    /// True or false.
    Bool(bool),
    /// Any IEEE-754 double, NaN and the infinities included.
    Number(f64),
    /// A string.
    Text(String),
    /// An ordered list of nodes.
    List(Vec<ValueNode>),
    /// Nodes by text key, in the order written.
    Map(IndexMap<String, ValueNode>),
}

impl ValueNode {
    /// The name of the node's case, as fdl's terms name it: `null`, `bool`,
    /// `number`, `text`, `list` or `map`.
    pub fn case_name(&self) -> &'static str {
        match self {
            Self::Null => "null",
            Self::Bool(_) => "bool",
            Self::Number(_) => "number",
            Self::Text(_) => "text",
            Self::List(_) => "list",
            Self::Map(_) => "map",
        }
    }
}

impl PartialEq for ValueNode {
    fn eq(
        &self,
        other: &Self,
    ) -> bool {
        match (self, other) {
            (Self::Null, Self::Null) => true,
            (Self::Bool(a), Self::Bool(b)) => a == b,
            (Self::Number(a), Self::Number(b)) => a == b || (a.is_nan() && b.is_nan()),
            (Self::Text(a), Self::Text(b)) => a == b,
            (Self::List(a), Self::List(b)) => a == b,
            (Self::Map(a), Self::Map(b)) => {
                a.len() == b.len() && a.iter().all(|(k, v)| b.get(k).is_some_and(|w| v == w))
            }
            _ => false,
        }
    }
}

impl Eq for ValueNode {}

#[cfg(test)]
mod tests {
    use super::*;

    fn number(x: f64) -> ValueNode {
        ValueNode::Number(x)
    }

    fn map(entries: &[(&str, ValueNode)]) -> ValueNode {
        ValueNode::Map(
            entries
                .iter()
                .map(|(k, v)| (k.to_string(), v.clone()))
                .collect(),
        )
    }

    #[test]
    fn test_one_nan_and_zero_equals_negative_zero() {
        assert_eq!(number(f64::NAN), number(f64::NAN));
        // Any NaN payload or sign is the one NaN.
        assert_eq!(number(f64::NAN), number(-f64::NAN));
        assert_eq!(
            number(f64::NAN),
            number(f64::from_bits(0x7ff8_0000_0000_0001))
        );
        assert_eq!(number(0.0), number(-0.0));
        assert_ne!(number(1.0), number(f64::NAN));
        assert_ne!(number(f64::INFINITY), number(f64::NEG_INFINITY));
        assert_eq!(number(f64::INFINITY), number(f64::INFINITY));
    }

    #[test]
    fn test_key_order_plays_no_part() {
        let a = map(&[("x", number(1.0)), ("y", ValueNode::Null)]);
        let b = map(&[("y", ValueNode::Null), ("x", number(1.0))]);
        assert_eq!(a, b);
        assert_ne!(a, map(&[("x", number(1.0))]));
        assert_ne!(a, map(&[("x", number(1.0)), ("z", ValueNode::Null)]));
        assert_ne!(a, map(&[("x", number(2.0)), ("y", ValueNode::Null)]));
    }

    #[test]
    fn test_maps_keep_the_order_written() {
        let ValueNode::Map(m) = map(&[("b", ValueNode::Null), ("a", ValueNode::Null)]) else {
            unreachable!()
        };
        assert_eq!(m.keys().collect::<Vec<_>>(), ["b", "a"]);
    }

    #[test]
    fn test_lists_compare_element_by_element() {
        let list = |xs: &[ValueNode]| ValueNode::List(xs.to_vec());
        assert_eq!(list(&[number(f64::NAN)]), list(&[number(f64::NAN)]));
        assert_ne!(list(&[ValueNode::Null]), list(&[]));
        assert_ne!(
            list(&[number(1.0), number(2.0)]),
            list(&[number(2.0), number(1.0)])
        );
        // Nested: NaN, -0 and key order, all the way down.
        assert_eq!(
            list(&[map(&[("a", number(-0.0)), ("b", number(f64::NAN))])]),
            list(&[map(&[("b", number(f64::NAN)), ("a", number(0.0))])])
        );
    }

    #[test]
    fn test_different_cases_are_different_values() {
        // `.inf` and `".inf"`; `.inf` and `null`, which JSON would write alike.
        assert_ne!(number(f64::INFINITY), ValueNode::Text(".inf".into()));
        assert_ne!(ValueNode::Null, number(f64::INFINITY));
        assert_ne!(ValueNode::Null, ValueNode::Bool(false));
        assert_ne!(number(1.0), ValueNode::Bool(true));
        assert_ne!(ValueNode::List(vec![]), ValueNode::Map(IndexMap::new()));
    }

    #[test]
    fn test_case_names() {
        let cases = [
            (ValueNode::Null, "null"),
            (ValueNode::Bool(true), "bool"),
            (number(1.0), "number"),
            (ValueNode::Text(String::new()), "text"),
            (ValueNode::List(vec![]), "list"),
            (ValueNode::Map(IndexMap::new()), "map"),
        ];
        for (node, name) in cases {
            assert_eq!(node.case_name(), name);
        }
    }
}
