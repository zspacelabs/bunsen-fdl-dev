//! `DocReader`, `MapFields` and `ReadDoc`.

use bunsen_fdl_base::ValueNode;
use indexmap::IndexMap;

use crate::{
    ConfigValue,
    DocKey,
    DocNode,
    DocNodeValue,
    DocPath,
    DocProblem,
    DocProblemCode,
    DocProblems,
    MAX_DOCUMENT_INTEGER,
};

/// A document type read from a [`DocNode`] tree: pass 2 of reading.
///
/// `read_doc` pushes every problem it finds onto `reader`, each with its
/// path and code, and goes on where it can. It returns `None` when a part
/// the type can't do without is missing or malformed; a `Some` is a
/// well-formed value only if `reader` holds no problem
/// ([`DocReader::finish`]).
pub trait ReadDoc: Sized {
    /// Reads `node`, found at `path`.
    fn read_doc(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Self>;
}

/// Collects the problems of one read, and reads the scalars and containers
/// every document type is built from.
///
/// Every number and boolean of a document is read here, so the rules live
/// in one place: a quoted `'1'` is text and is refused where a number
/// stands; an integer field takes an integer, or a float with no fraction
/// within ±(2⁵³ − 1); a float field takes either literal.
#[derive(Debug, Default)]
pub struct DocReader {
    problems: Vec<DocProblem>,
}

/// The entries of a map node, after [`DocReader::map`] has refused its
/// unknown keys.
#[derive(Debug, Clone, Copy)]
pub struct MapFields<'n> {
    entries: &'n [(DocKey, DocNode)],
}

impl<'n> MapFields<'n> {
    /// The entry `key`, if the map has it.
    pub fn get(
        &self,
        key: &str,
    ) -> Option<&'n DocNode> {
        self.entries
            .iter()
            .find(|(k, _)| k.name == key)
            .map(|(_, v)| v)
    }

    /// The entry `key`, if the map has it and it isn't `null`: an optional
    /// field written as `null` is absent.
    pub fn given(
        &self,
        key: &str,
    ) -> Option<&'n DocNode> {
        self.get(key).filter(|n| !n.is_null())
    }

    /// Whether the map has the entry `key`.
    pub fn has(
        &self,
        key: &str,
    ) -> bool {
        self.get(key).is_some()
    }

    /// Every entry, in written order.
    pub fn entries(&self) -> &'n [(DocKey, DocNode)] {
        self.entries
    }
}

impl DocReader {
    /// A reader with no problems yet.
    pub fn new() -> Self {
        Self::default()
    }

    /// Records a problem at `path`, located at `node` when it has a source.
    pub fn refuse(
        &mut self,
        node: Option<&DocNode>,
        path: &DocPath,
        code: DocProblemCode,
        message: impl Into<String>,
    ) {
        self.problems.push(
            DocProblem::new(path.clone(), code, message).with_source(node.and_then(|n| n.source)),
        );
    }

    /// Records a problem found by other means: a field rule, say.
    pub fn push(
        &mut self,
        problem: DocProblem,
    ) {
        self.problems.push(problem);
    }

    /// The problems found so far.
    pub fn problems(&self) -> &[DocProblem] {
        &self.problems
    }

    /// The problems found.
    pub fn into_problems(self) -> Vec<DocProblem> {
        self.problems
    }

    /// The read's outcome: `value`, if no problem was found.
    ///
    /// # Errors
    ///
    /// Every problem found, if there is one, or a problem at the root if
    /// `value` is `None` with none recorded.
    pub fn finish<T>(
        self,
        value: Option<T>,
    ) -> Result<T, DocProblems> {
        match value {
            Some(v) if self.problems.is_empty() => Ok(v),
            _ if !self.problems.is_empty() => Err(DocProblems::new(self.problems)),
            _ => Err(DocProblems::new(vec![DocProblem::new(
                DocPath::root(),
                DocProblemCode::WrongKind,
                "the document could not be read",
            )])),
        }
    }

    /// Refuses `node` as a value of the wrong kind for its field: it wants
    /// `wanted`.
    pub fn wrong_kind(
        &mut self,
        node: &DocNode,
        path: &DocPath,
        wanted: &str,
    ) {
        let hint = match node.value {
            DocNodeValue::Text(_) if wanted.contains("number") || wanted.contains("integer") => {
                " (a quoted number is text)"
            }
            _ => "",
        };
        self.refuse(
            Some(node),
            path,
            DocProblemCode::WrongKind,
            format!("expected {wanted}, found {}{hint}", node.kind_name()),
        );
    }

    /// A map whose keys are all in `keys`: each unknown key is refused at its
    /// own path, all of them, and the entries are returned. `None`, refused
    /// as `wanted`, if `node` is not a map.
    pub fn map<'n>(
        &mut self,
        node: &'n DocNode,
        path: &DocPath,
        keys: &[&str],
        wanted: &str,
    ) -> Option<MapFields<'n>> {
        let DocNodeValue::Map(entries) = &node.value else {
            self.wrong_kind(node, path, wanted);
            return None;
        };
        for (k, v) in entries {
            if !keys.contains(&k.name.as_str()) {
                let what = if k.name.starts_with('$') {
                    "template syntax this position doesn't take"
                } else {
                    "unknown key"
                };
                self.problems.push(
                    DocProblem::new(
                        path.key(&k.name),
                        DocProblemCode::UnknownKey,
                        format!("{what} '{}'; expected one of: {}", k.name, keys.join(", ")),
                    )
                    .with_source(k.source.or(v.source)),
                );
            }
        }
        Some(MapFields { entries })
    }

    /// The entries of a map of any keys, in written order. `None`, refused
    /// as `wanted`, if `node` is not a map.
    pub fn entries<'n>(
        &mut self,
        node: &'n DocNode,
        path: &DocPath,
        wanted: &str,
    ) -> Option<&'n [(DocKey, DocNode)]> {
        match &node.value {
            DocNodeValue::Map(entries) => Some(entries),
            _ => {
                self.wrong_kind(node, path, wanted);
                None
            }
        }
    }

    /// A list. `None`, refused as `wanted`, if `node` is not one.
    pub fn list<'n>(
        &mut self,
        node: &'n DocNode,
        path: &DocPath,
        wanted: &str,
    ) -> Option<&'n [DocNode]> {
        match &node.value {
            DocNodeValue::List(items) => Some(items),
            _ => {
                self.wrong_kind(node, path, wanted);
                None
            }
        }
    }

    /// Text.
    pub fn text(
        &mut self,
        node: &DocNode,
        path: &DocPath,
    ) -> Option<String> {
        match &node.value {
            DocNodeValue::Text(s) => Some(s.clone()),
            _ => {
                self.wrong_kind(node, path, "text");
                None
            }
        }
    }

    /// `true` or `false`.
    pub fn bool(
        &mut self,
        node: &DocNode,
        path: &DocPath,
    ) -> Option<bool> {
        match node.value {
            DocNodeValue::Bool(b) => Some(b),
            _ => {
                self.wrong_kind(node, path, "true or false");
                None
            }
        }
    }

    /// One word of a closed list: `cases` names each word's value. A word
    /// not on the list is refused as `unknown_variant`, anything but text as
    /// `wrong_kind`.
    pub fn word<T: Copy>(
        &mut self,
        node: &DocNode,
        path: &DocPath,
        cases: &[(&str, T)],
    ) -> Option<T> {
        let names: Vec<&str> = cases.iter().map(|(n, _)| *n).collect();
        match &node.value {
            DocNodeValue::Text(t) => match cases.iter().find(|(n, _)| n == t) {
                Some((_, v)) => Some(*v),
                None => {
                    self.refuse(
                        Some(node),
                        path,
                        DocProblemCode::UnknownVariant,
                        format!("unknown word '{t}'; expected one of: {}", names.join(", ")),
                    );
                    None
                }
            },
            _ => {
                self.wrong_kind(node, path, &format!("one of: {}", names.join(", ")));
                None
            }
        }
    }

    /// An integer within `lo..=hi`: an integer literal, or a float with no
    /// fraction within ±(2⁵³ − 1) (`3.0`), as a reader of JSON's data model
    /// takes it. A float with no fraction beyond that bound is refused as
    /// `integer_out_of_range`; anything else outside `lo..=hi` as
    /// `wrong_kind`, wanting `wanted`.
    pub fn integer_in(
        &mut self,
        node: &DocNode,
        path: &DocPath,
        lo: i64,
        hi: i64,
        wanted: &str,
    ) -> Option<i64> {
        let value = match node.value {
            DocNodeValue::Integer(i) => i,
            DocNodeValue::Float(x) if x.is_finite() && x.fract() == 0.0 => {
                if x.abs() > MAX_DOCUMENT_INTEGER as f64 {
                    if x < lo as f64 {
                        self.wrong_kind(node, path, wanted);
                    } else {
                        self.refuse(
                            Some(node),
                            path,
                            DocProblemCode::IntegerOutOfRange,
                            format!(
                                "{x} is outside ±(2⁵³ − 1), the integers a document may hold for now"
                            ),
                        );
                    }
                    return None;
                }
                x as i64
            }
            _ => {
                self.wrong_kind(node, path, wanted);
                return None;
            }
        };
        if value < lo || value > hi {
            self.wrong_kind(node, path, wanted);
            return None;
        }
        Some(value)
    }

    /// A non-negative integer.
    pub fn natural(
        &mut self,
        node: &DocNode,
        path: &DocPath,
    ) -> Option<u64> {
        self.integer_in(node, path, 0, i64::MAX, "a non-negative integer")
            .map(|i| i as u64)
    }

    /// An integer.
    pub fn integer(
        &mut self,
        node: &DocNode,
        path: &DocPath,
    ) -> Option<i64> {
        self.integer_in(node, path, i64::MIN, i64::MAX, "an integer")
    }

    /// A double: a float literal (`.inf`, `-.inf`, `.nan` included), or an
    /// integer literal, which a double holds exactly.
    pub fn float(
        &mut self,
        node: &DocNode,
        path: &DocPath,
    ) -> Option<f64> {
        match node.value {
            DocNodeValue::Float(x) => Some(x),
            DocNodeValue::Integer(i) => Some(i as f64),
            _ => {
                self.wrong_kind(node, path, "a number");
                None
            }
        }
    }

    /// Free-form data: a [`ValueNode`]. Every tree is one.
    pub fn value_node(
        &mut self,
        node: &DocNode,
    ) -> ValueNode {
        node.to_value_node()
    }

    /// A `ConfigValue`: a map of [`ValueNode`]s. `null` is the empty config;
    /// `config: 2` and `config: [1, 2]` are refused.
    pub fn config(
        &mut self,
        node: &DocNode,
        path: &DocPath,
    ) -> Option<ConfigValue> {
        match &node.value {
            DocNodeValue::Null => Some(ConfigValue::default()),
            DocNodeValue::Map(entries) => Some(ConfigValue(
                entries
                    .iter()
                    .map(|(k, v)| (k.name.clone(), v.to_value_node()))
                    .collect::<IndexMap<_, _>>(),
            )),
            _ => {
                self.wrong_kind(node, path, "a config, a map {key: value, …}");
                None
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::read_yaml_tree;

    fn codes(reader: &DocReader) -> Vec<(String, DocProblemCode)> {
        reader
            .problems()
            .iter()
            .map(|p| (p.path.to_string(), p.code))
            .collect()
    }

    #[test]
    fn every_unknown_key_is_refused_at_its_own_path() {
        let doc = read_yaml_tree("{a: 1, b: 2, c: 3, $x: 4}").unwrap();
        let mut r = DocReader::new();
        let fields = r
            .map(&doc, &DocPath::root().key("m"), &["a"], "a map")
            .unwrap();
        assert!(fields.has("a"));
        assert_eq!(
            codes(&r),
            vec![
                ("m.b".to_string(), DocProblemCode::UnknownKey),
                ("m.c".to_string(), DocProblemCode::UnknownKey),
                ("m.$x".to_string(), DocProblemCode::UnknownKey),
            ]
        );
        assert!(r.problems()[2].message.contains("template syntax"));
        assert!(r.problems()[0].source.is_some());
    }

    #[test]
    fn a_quoted_number_is_refused_where_a_number_stands() {
        let doc = read_yaml_tree("{n: '3', f: '.inf', b: 'true'}").unwrap();
        let mut r = DocReader::new();
        let root = DocPath::root();
        assert_eq!(r.natural(doc.get("n").unwrap(), &root.key("n")), None);
        assert_eq!(r.float(doc.get("f").unwrap(), &root.key("f")), None);
        assert_eq!(r.bool(doc.get("b").unwrap(), &root.key("b")), None);
        assert_eq!(r.problems().len(), 3);
        assert!(r.problems()[0].message.contains("a quoted number is text"));
        assert!(
            r.problems()
                .iter()
                .all(|p| p.code == DocProblemCode::WrongKind)
        );
    }

    #[test]
    fn integers_take_integral_values_within_the_document_bound() {
        let doc = read_yaml_tree("[3, 3.0, 3.5, -1, 1.0e19, 1e400]").unwrap();
        let DocNodeValue::List(xs) = &doc.value else {
            panic!()
        };
        let mut r = DocReader::new();
        let p = DocPath::root();
        assert_eq!(r.natural(&xs[0], &p), Some(3));
        assert_eq!(r.natural(&xs[1], &p), Some(3));
        assert_eq!(r.natural(&xs[2], &p), None);
        assert_eq!(r.natural(&xs[3], &p), None);
        assert_eq!(r.integer(&xs[3], &p), Some(-1));
        assert_eq!(r.integer(&xs[4], &p), None);
        assert_eq!(r.integer(&xs[5], &p), None);
        assert_eq!(
            r.problems().iter().map(|p| p.code).collect::<Vec<_>>(),
            [
                DocProblemCode::WrongKind,
                DocProblemCode::WrongKind,
                DocProblemCode::IntegerOutOfRange,
                DocProblemCode::WrongKind,
            ]
        );
        assert_eq!(r.float(&xs[0], &p), Some(3.0));
    }

    #[test]
    fn a_word_is_one_of_its_list() {
        let doc = read_yaml_tree("[maybe, sometimes, 3]").unwrap();
        let DocNodeValue::List(xs) = &doc.value else {
            panic!()
        };
        let mut r = DocReader::new();
        let cases = [("always", 1), ("maybe", 2)];
        assert_eq!(r.word(&xs[0], &DocPath::root(), &cases), Some(2));
        assert_eq!(r.word(&xs[1], &DocPath::root(), &cases), None);
        assert_eq!(r.word(&xs[2], &DocPath::root(), &cases), None);
        assert_eq!(
            r.problems().iter().map(|p| p.code).collect::<Vec<_>>(),
            [DocProblemCode::UnknownVariant, DocProblemCode::WrongKind]
        );
    }

    #[test]
    fn a_config_is_a_map_or_null() {
        for text in ["2", "[1, 2]", "x"] {
            let doc = read_yaml_tree(text).unwrap();
            let mut r = DocReader::new();
            assert_eq!(r.config(&doc, &DocPath::root().key("config")), None);
            assert_eq!(
                codes(&r),
                vec![("config".to_string(), DocProblemCode::WrongKind)],
                "{text}"
            );
        }
        let mut r = DocReader::new();
        let empty = r.config(&DocNode::null(), &DocPath::root());
        assert_eq!(empty, Some(ConfigValue::default()));
        let doc = read_yaml_tree("{x: .nan, y: [.inf, null, text, {z: true}], n: 2}").unwrap();
        let c = r.config(&doc, &DocPath::root()).unwrap();
        assert_eq!(c.0["n"], ValueNode::Number(2.0));
        assert!(r.problems().is_empty());
        assert!(r.finish(Some(())).is_ok());
    }

    #[test]
    fn a_read_with_a_problem_or_no_value_is_refused() {
        let mut r = DocReader::new();
        r.wrong_kind(&DocNode::null(), &DocPath::root(), "text");
        assert!(r.finish(Some(1)).is_err());
        assert!(DocReader::new().finish::<i32>(None).is_err());
    }
}
