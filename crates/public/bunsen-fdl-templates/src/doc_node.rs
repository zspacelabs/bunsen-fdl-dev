//! The located tree: `DocNode` and its parts.

use std::fmt;

use bunsen_fdl_base::ValueNode;
use indexmap::IndexMap;

/// A line and a column in a document's text, both counted from 1.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct SourcePosition {
    /// The line, from 1.
    pub line: u64,
    /// The column, from 1.
    pub column: u64,
}

impl fmt::Display for SourcePosition {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        write!(f, "{}:{}", self.line, self.column)
    }
}

/// Where a node of a [`DocNode`] tree was written.
///
/// For a node reached through a YAML alias, `referenced` is the alias and
/// `defined` the node its anchor marks; otherwise they are the same.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct NodeSource {
    /// Where the node is used.
    pub referenced: SourcePosition,
    /// Where the node is written.
    pub defined: SourcePosition,
}

impl NodeSource {
    /// A node used where it is written.
    pub fn at(position: SourcePosition) -> Self {
        Self {
            referenced: position,
            defined: position,
        }
    }
}

/// A node of a document as YAML wrote it, before any document type reads it:
/// pass 1 of reading ([`read_yaml_tree`](crate::read_yaml_tree)).
///
/// The tree holds YAML 1.2's core schema as read, and nothing else: no tag
/// reaches it, every key is text, and an integer is one a document may hold.
/// A tree built in code has no `source`.
///
/// Its [`PartialEq`] compares sources too; [`DocNode::without_sources`]
/// compares content alone.
#[derive(Debug, Clone, PartialEq)]
pub struct DocNode {
    /// The node.
    pub value: DocNodeValue,
    /// Where it was written; `None` for a node built in code.
    pub source: Option<NodeSource>,
}

/// The value of a [`DocNode`]: YAML 1.2's core schema, as read.
#[derive(Debug, Clone, PartialEq)]
pub enum DocNodeValue {
    /// `null`, `~`, or nothing.
    Null,
    /// `true` or `false` (and their `True`, `TRUE` spellings); `y`, `yes`
    /// and `on` are text.
    Bool(bool),
    /// An integer literal (`17`, `017`, `0o17`, `0x1f`, `!!int 3`), within
    /// ±(2⁵³ − 1): pass 1 refuses one beyond, so every reader holds it
    /// exactly.
    Integer(i64),
    /// A float literal, `.inf`, `-.inf` and `.nan` included, and a `!!float`
    /// scalar. Kept apart from [`Integer`](Self::Integer): the literal's kind
    /// as written.
    Float(f64),
    /// Text: a quoted or block scalar, a `!!str` one, or a plain one no
    /// other case takes (`1_000`, `2026-12-07`).
    Text(String),
    /// A sequence.
    List(Vec<DocNode>),
    /// A mapping, in written order. Its keys are distinct: pass 1 refuses a
    /// key written twice.
    Map(Vec<(DocKey, DocNode)>),
}

/// A key of a [`DocNodeValue::Map`]: always text, as written. YAML's `1:`,
/// `0x1f:` and `~:` are the texts `1`, `0x1f` and `~`.
#[derive(Debug, Clone, PartialEq)]
pub struct DocKey {
    /// The key.
    pub name: String,
    /// Where it was written; `None` for a key built in code.
    pub source: Option<NodeSource>,
}

/// The largest integer a document may hold, 2⁵³ − 1, and its negation the
/// smallest: every reader holds an integer in this range exactly.
pub const MAX_DOCUMENT_INTEGER: i64 = (1 << 53) - 1;

impl DocNode {
    /// A node built in code: no source.
    pub fn new(value: DocNodeValue) -> Self {
        Self {
            value,
            source: None,
        }
    }

    /// `null`, built in code.
    pub fn null() -> Self {
        Self::new(DocNodeValue::Null)
    }

    /// A text node built in code.
    pub fn text(text: impl Into<String>) -> Self {
        Self::new(DocNodeValue::Text(text.into()))
    }

    /// A boolean built in code.
    pub fn bool(value: bool) -> Self {
        Self::new(DocNodeValue::Bool(value))
    }

    /// An integer built in code.
    pub fn integer(value: i64) -> Self {
        Self::new(DocNodeValue::Integer(value))
    }

    /// A float built in code.
    pub fn float(value: f64) -> Self {
        Self::new(DocNodeValue::Float(value))
    }

    /// A list built in code.
    pub fn list(items: impl IntoIterator<Item = DocNode>) -> Self {
        Self::new(DocNodeValue::List(items.into_iter().collect()))
    }

    /// A map node built in code, from its entries in order.
    pub fn map(entries: impl IntoIterator<Item = (String, DocNode)>) -> Self {
        Self::new(DocNodeValue::Map(
            entries
                .into_iter()
                .map(|(name, node)| (DocKey { name, source: None }, node))
                .collect(),
        ))
    }

    /// The entry `key` of a map node.
    pub fn get(
        &self,
        key: &str,
    ) -> Option<&DocNode> {
        self.entries()?
            .iter()
            .find(|(k, _)| k.name == key)
            .map(|(_, v)| v)
    }

    /// A map node's entries; `None` for any other node.
    pub fn entries(&self) -> Option<&[(DocKey, DocNode)]> {
        match &self.value {
            DocNodeValue::Map(entries) => Some(entries),
            _ => None,
        }
    }

    /// A text node's text; `None` for any other node.
    pub fn as_text(&self) -> Option<&str> {
        match &self.value {
            DocNodeValue::Text(t) => Some(t),
            _ => None,
        }
    }

    /// Whether the node is `null`.
    pub fn is_null(&self) -> bool {
        self.value == DocNodeValue::Null
    }

    /// The node with every `source` removed, so two trees compare by content
    /// alone.
    pub fn without_sources(&self) -> DocNode {
        let value = match &self.value {
            DocNodeValue::List(items) => {
                DocNodeValue::List(items.iter().map(DocNode::without_sources).collect())
            }
            DocNodeValue::Map(entries) => DocNodeValue::Map(
                entries
                    .iter()
                    .map(|(k, v)| {
                        (
                            DocKey {
                                name: k.name.clone(),
                                source: None,
                            },
                            v.without_sources(),
                        )
                    })
                    .collect(),
            ),
            other => other.clone(),
        };
        DocNode::new(value)
    }

    /// The node as free-form data: every number a double (an integer within
    /// ±(2⁵³ − 1) is one exactly), maps in written order.
    pub fn to_value_node(&self) -> ValueNode {
        match &self.value {
            DocNodeValue::Null => ValueNode::Null,
            DocNodeValue::Bool(b) => ValueNode::Bool(*b),
            DocNodeValue::Integer(i) => ValueNode::Number(*i as f64),
            DocNodeValue::Float(x) => ValueNode::Number(*x),
            DocNodeValue::Text(s) => ValueNode::Text(s.clone()),
            DocNodeValue::List(items) => {
                ValueNode::List(items.iter().map(DocNode::to_value_node).collect())
            }
            DocNodeValue::Map(entries) => ValueNode::Map(
                entries
                    .iter()
                    .map(|(k, v)| (k.name.clone(), v.to_value_node()))
                    .collect::<IndexMap<_, _>>(),
            ),
        }
    }

    /// Free-form data as a tree built in code: every number a float.
    pub fn from_value_node(value: &ValueNode) -> DocNode {
        match value {
            ValueNode::Null => Self::null(),
            ValueNode::Bool(b) => Self::bool(*b),
            ValueNode::Number(x) => Self::float(*x),
            ValueNode::Text(s) => Self::text(s.clone()),
            ValueNode::List(items) => Self::list(items.iter().map(Self::from_value_node)),
            ValueNode::Map(m) => {
                Self::map(m.iter().map(|(k, v)| (k.clone(), Self::from_value_node(v))))
            }
        }
    }

    /// What the node is, for a problem's message: `null`, `a boolean`, `an
    /// integer`, `a number`, `text`, `a list` or `a map`.
    pub fn kind_name(&self) -> &'static str {
        match &self.value {
            DocNodeValue::Null => "null",
            DocNodeValue::Bool(_) => "a boolean",
            DocNodeValue::Integer(_) => "an integer",
            DocNodeValue::Float(_) => "a number",
            DocNodeValue::Text(_) => "text",
            DocNodeValue::List(_) => "a list",
            DocNodeValue::Map(_) => "a map",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tree_built_in_code_has_no_source() {
        let node = DocNode::map([
            ("a".to_string(), DocNode::integer(1)),
            ("b".to_string(), DocNode::list([DocNode::text("x")])),
        ]);
        assert_eq!(node.source, None);
        assert_eq!(node.get("a"), Some(&DocNode::integer(1)));
        assert_eq!(node.get("z"), None);
        assert_eq!(node.get("b").unwrap().kind_name(), "a list");
        assert_eq!(node.without_sources(), node);
        assert_eq!(DocNode::text("t").as_text(), Some("t"));
        assert!(DocNode::null().is_null());
    }

    #[test]
    fn a_tree_is_free_form_data_with_every_number_a_double() {
        let node = DocNode::map([
            ("i".to_string(), DocNode::integer(3)),
            ("f".to_string(), DocNode::float(3.0)),
            ("n".to_string(), DocNode::null()),
            ("l".to_string(), DocNode::list([DocNode::bool(true)])),
        ]);
        let v = node.to_value_node();
        let ValueNode::Map(m) = &v else {
            panic!("not a map")
        };
        assert_eq!(m["i"], ValueNode::Number(3.0));
        assert_eq!(m["i"], m["f"]);
        assert_eq!(DocNode::from_value_node(&v).to_value_node(), v);
    }

    #[test]
    fn the_document_integer_bound_is_two_to_the_53_less_one() {
        assert_eq!(MAX_DOCUMENT_INTEGER, 9_007_199_254_740_991);
        assert_eq!(MAX_DOCUMENT_INTEGER as f64 as i64, MAX_DOCUMENT_INTEGER);
    }
}
