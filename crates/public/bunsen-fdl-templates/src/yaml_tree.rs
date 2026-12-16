//! `read_yaml_tree`: YAML text to a located tree, pass 1 of reading.

use std::collections::{
    HashMap,
    HashSet,
};

use serde_saphyr::granit_parser::{
    Event,
    Parser,
    ScalarStyle,
    ScanError,
    Span,
    Tag,
};

use crate::{
    DocKey,
    DocNode,
    DocNodeValue,
    DocPath,
    DocProblem,
    DocProblemCode,
    DocProblems,
    MAX_DOCUMENT_INTEGER,
    NodeSource,
    SourcePosition,
};

/// How many nodes aliases may copy in one document: past it, the text is
/// refused (`alias_limit`), so a few lines can't expand without bound.
pub const ALIAS_EXPANSION_LIMIT: usize = 100_000;

/// The prefix of YAML's core tags: `!!int` is `tag:yaml.org,2002:int`.
const CORE_TAG_PREFIX: &str = "tag:yaml.org,2002:";

/// YAML text to a [`DocNode`] tree: pass 1 of reading, and the only place
/// YAML's scalar rules are applied.
///
/// The text is read as YAML 1.2's core schema, from the YAML event parser
/// serde-saphyr exposes, each plain scalar resolved from its own text:
///
/// - Only `true` and `false` (and `True`, `TRUE`, `False`, `FALSE`) are
///   booleans: `y`, `yes` and `on` are text. `null`, `~` and nothing are null.
/// - Integers are decimal (`017` is 17), `0o17` octal and `0x1f` hex; `1_000`
///   and `0b11` are text. A float is a decimal with a fraction or an exponent,
///   `.inf`, `-.inf` or `.nan`. A date such as `2026-12-07` is text. A quoted
///   or block scalar is text.
/// - An integer literal beyond ±(2⁵³ − 1) is refused at its path
///   (`integer_out_of_range`), never rounded; a float literal never is.
/// - The seven core tags are honored, and set the kind: `!!float 1` is the
///   float 1, `!!str 1` the text `1`. A core tag on text it doesn't read
///   (`!!int 1.5`), or on a node of another kind (`!!map` on a list), is
///   refused (`tag_mismatch`); any other tag (`!!binary`, `!!timestamp`,
///   `!mine`, the bare `!`) is refused (`unknown_tag`). No tag reaches the
///   tree.
/// - A key is its text as written (`0x1f: a` has the key `0x1f`); a key that is
///   a list or a map is refused (`key_not_text`). `<<` is an ordinary key.
/// - Anchors and aliases are expanded, each copied node keeping its anchor's
///   position as its `defined` source; an alias inside the node its anchor
///   marks is refused (`recursive_alias`).
///
/// # Errors
///
/// Text that isn't one YAML document (`yaml_syntax`, an alias to no anchor
/// included), a key written twice (`duplicate_key`), or aliases copying more
/// than [`ALIAS_EXPANSION_LIMIT`] nodes (`alias_limit`) stop the read: one
/// problem, at `(root)`. Otherwise every tag, integer, key and alias problem,
/// each at its path.
pub fn read_yaml_tree(text: &str) -> Result<DocNode, DocProblems> {
    let mut builder = TreeBuilder {
        events: Parser::new_from_str(text),
        anchors: HashMap::new(),
        open: HashSet::new(),
        problems: vec![],
        copied: 0,
    };
    match builder.document() {
        Err(stop) => Err(DocProblems::new(vec![stop])),
        Ok(root) => DocProblems::check(builder.problems, root),
    }
}

/// What an anchor marks: the node, and a scalar's text, for an alias used
/// as a key.
struct Anchored {
    node: DocNode,
    text: Option<String>,
}

struct TreeBuilder<I> {
    events: I,
    anchors: HashMap<usize, Anchored>,
    /// The anchors of the collections being read: an alias to one of them
    /// would make the data contain itself.
    open: HashSet<usize>,
    problems: Vec<DocProblem>,
    copied: usize,
}

fn position(span: &Span) -> SourcePosition {
    SourcePosition {
        line: span.start.line() as u64,
        column: span.start.col() as u64 + 1,
    }
}

fn syntax(e: &ScanError) -> DocProblem {
    let m = e.marker();
    DocProblem::new(DocPath::root(), DocProblemCode::YamlSyntax, e.to_string()).with_source(Some(
        NodeSource::at(SourcePosition {
            line: m.line() as u64,
            column: m.col() as u64 + 1,
        }),
    ))
}

/// A tag as written: `!!float` for a core one, others as they are.
fn written(tag: &Tag) -> String {
    match core_suffix(tag) {
        Some(s) => format!("!!{s}"),
        None => format!("{}{}", tag.original_handle(), tag.suffix()),
    }
}

fn core_suffix(tag: &Tag) -> Option<&str> {
    (tag.handle() == CORE_TAG_PREFIX).then(|| tag.suffix())
}

/// The core tags, each with the kind of node it stands on.
fn is_core_kind(suffix: &str) -> bool {
    matches!(
        suffix,
        "null" | "bool" | "int" | "float" | "str" | "seq" | "map"
    )
}

impl<'t, I> TreeBuilder<I>
where
    I: Iterator<Item = Result<(Event<'t>, Span), ScanError>>,
{
    /// The next event, comments skipped.
    fn next(&mut self) -> Result<(Event<'t>, Span), DocProblem> {
        match self.events.next() {
            Some(Ok((Event::Comment(..), _))) => self.next(),
            Some(Ok(e)) => Ok(e),
            Some(Err(e)) => Err(syntax(&e)),
            None => Err(DocProblem::new(
                DocPath::root(),
                DocProblemCode::YamlSyntax,
                "the text ends inside a node",
            )),
        }
    }

    fn refuse(
        &mut self,
        path: &DocPath,
        span: &Span,
        code: DocProblemCode,
        message: String,
    ) {
        self.problems.push(
            DocProblem::new(path.clone(), code, message)
                .with_source(Some(NodeSource::at(position(span)))),
        );
    }

    /// The stream: nothing (null), or one document.
    fn document(&mut self) -> Result<DocNode, DocProblem> {
        let mut root = None;
        loop {
            let (event, span) = self.next()?;
            match event {
                Event::StreamStart | Event::DocumentEnd => {}
                Event::StreamEnd => return Ok(root.unwrap_or_else(DocNode::null)),
                Event::DocumentStart(..) if root.is_some() => {
                    return Err(DocProblem::new(
                        DocPath::root(),
                        DocProblemCode::YamlSyntax,
                        "a second document: a document's text holds one",
                    )
                    .with_source(Some(NodeSource::at(position(&span)))));
                }
                Event::DocumentStart(..) => {
                    let (event, span) = self.next()?;
                    root = Some(self.node(event, span, &DocPath::root())?);
                }
                _ => {
                    return Err(DocProblem::new(
                        DocPath::root(),
                        DocProblemCode::YamlSyntax,
                        "an event outside a document",
                    ));
                }
            }
        }
    }

    fn node(
        &mut self,
        event: Event<'t>,
        span: Span,
        path: &DocPath,
    ) -> Result<DocNode, DocProblem> {
        let source = Some(NodeSource::at(position(&span)));
        match event {
            Event::Scalar(value, style, anchor, tag) => {
                let resolved = self.scalar(&value, style, tag.as_deref(), path, &span);
                let node = DocNode {
                    value: resolved,
                    source,
                };
                if anchor != 0 {
                    self.anchors.insert(
                        anchor,
                        Anchored {
                            node: node.clone(),
                            text: Some(value.into_owned()),
                        },
                    );
                }
                Ok(node)
            }
            Event::SequenceStart(_, anchor, tag) => {
                self.collection_tag(tag.as_deref(), "seq", path, &span);
                self.open.insert(anchor);
                let mut items = vec![];
                loop {
                    let (event, span) = self.next()?;
                    if matches!(event, Event::SequenceEnd) {
                        break;
                    }
                    items.push(self.node(event, span, &path.index(items.len()))?);
                }
                self.open.remove(&anchor);
                Ok(self.anchored(
                    anchor,
                    DocNode {
                        value: DocNodeValue::List(items),
                        source,
                    },
                ))
            }
            Event::MappingStart(_, anchor, tag) => {
                self.collection_tag(tag.as_deref(), "map", path, &span);
                self.open.insert(anchor);
                let mut entries: Vec<(DocKey, DocNode)> = vec![];
                loop {
                    let (event, span) = self.next()?;
                    if matches!(event, Event::MappingEnd) {
                        break;
                    }
                    let key = self.key(event, span, path)?;
                    let (event, span) = self.next()?;
                    let Some(key) = key else {
                        // A key that isn't text is refused, and its value
                        // not read: what it holds stands under no path.
                        let kept = self.problems.len();
                        self.node(event, span, path)?;
                        self.problems.truncate(kept);
                        continue;
                    };
                    if entries.iter().any(|(k, _)| k.name == key.name) {
                        return Err(DocProblem::new(
                            DocPath::root(),
                            DocProblemCode::DuplicateKey,
                            format!("the key '{}' is written twice", key.name),
                        )
                        .with_source(key.source));
                    }
                    let value = self.node(event, span, &path.key(&key.name))?;
                    entries.push((key, value));
                }
                self.open.remove(&anchor);
                Ok(self.anchored(
                    anchor,
                    DocNode {
                        value: DocNodeValue::Map(entries),
                        source,
                    },
                ))
            }
            Event::Alias(id) => self.alias(id, path, &span),
            _ => Err(DocProblem::new(
                DocPath::root(),
                DocProblemCode::YamlSyntax,
                "an event where a node stands",
            )
            .with_source(source)),
        }
    }

    fn anchored(
        &mut self,
        anchor: usize,
        node: DocNode,
    ) -> DocNode {
        if anchor != 0 {
            self.anchors.insert(
                anchor,
                Anchored {
                    node: node.clone(),
                    text: None,
                },
            );
        }
        node
    }

    fn alias(
        &mut self,
        id: usize,
        path: &DocPath,
        span: &Span,
    ) -> Result<DocNode, DocProblem> {
        if self.open.contains(&id) {
            self.refuse(
                path,
                span,
                DocProblemCode::RecursiveAlias,
                "an alias stands inside the node its anchor marks".into(),
            );
            return Ok(DocNode {
                value: DocNodeValue::Null,
                source: Some(NodeSource::at(position(span))),
            });
        }
        let Some(anchored) = self.anchors.get(&id) else {
            return Err(DocProblem::new(
                DocPath::root(),
                DocProblemCode::YamlSyntax,
                "an alias names no anchor",
            ));
        };
        let mut node = anchored.node.clone();
        self.copied += count_nodes(&node);
        if self.copied > ALIAS_EXPANSION_LIMIT {
            return Err(DocProblem::new(
                DocPath::root(),
                DocProblemCode::AliasLimit,
                format!("aliases copy more than {ALIAS_EXPANSION_LIMIT} nodes"),
            ));
        }
        if let Some(s) = &mut node.source {
            s.referenced = position(span);
        }
        Ok(node)
    }

    /// A key: a scalar's text as written; a tag on it is checked as on a
    /// value. `None` for a key that is a list or a map, refused.
    fn key(
        &mut self,
        event: Event<'t>,
        span: Span,
        map: &DocPath,
    ) -> Result<Option<DocKey>, DocProblem> {
        let source = Some(NodeSource::at(position(&span)));
        let name = match event {
            Event::Scalar(value, style, anchor, tag) => {
                if tag.is_some() {
                    self.scalar(&value, style, tag.as_deref(), &map.key(&value), &span);
                }
                if anchor != 0 {
                    let node = DocNode {
                        value: DocNodeValue::Text(value.to_string()),
                        source,
                    };
                    self.anchors.insert(
                        anchor,
                        Anchored {
                            node,
                            text: Some(value.to_string()),
                        },
                    );
                }
                value.into_owned()
            }
            Event::Alias(id) if self.anchors.get(&id).is_some_and(|a| a.text.is_some()) => self
                .anchors
                .get(&id)
                .and_then(|a| a.text.clone())
                .unwrap_or_default(),
            event => {
                self.node(event, span, map)?;
                self.refuse(
                    map,
                    &span,
                    DocProblemCode::KeyNotText,
                    "a key is text; this one is a list or a map".into(),
                );
                return Ok(None);
            }
        };
        Ok(Some(DocKey { name, source }))
    }

    /// A tag on a collection: none, or the core tag of its kind.
    fn collection_tag(
        &mut self,
        tag: Option<&Tag>,
        own: &str,
        path: &DocPath,
        span: &Span,
    ) {
        let Some(tag) = tag else { return };
        if core_suffix(tag) == Some(own) {
            return;
        }
        let code = match core_suffix(tag) {
            Some(s) if is_core_kind(s) => DocProblemCode::TagMismatch,
            _ => DocProblemCode::UnknownTag,
        };
        self.refuse(
            path,
            span,
            code,
            format!(
                "the tag {} is not one fdl reads here: a {own} takes no tag, or !!{own}",
                written(tag)
            ),
        );
    }

    fn scalar(
        &mut self,
        value: &str,
        style: ScalarStyle,
        tag: Option<&Tag>,
        path: &DocPath,
        span: &Span,
    ) -> DocNodeValue {
        let resolved = match tag {
            None if style == ScalarStyle::Plain => plain_scalar(value),
            None => return DocNodeValue::Text(value.to_string()),
            Some(tag) => {
                let read = match core_suffix(tag) {
                    Some("str") => Some(Ok(DocNodeValue::Text(value.to_string()))),
                    Some("null") => is_null(value).then_some(Ok(DocNodeValue::Null)),
                    Some("bool") => core_bool(value).map(|b| Ok(DocNodeValue::Bool(b))),
                    Some("int") => core_integer(value),
                    Some("float") => core_float(value)
                        .or_else(|| decimal_integer_text(value).and_then(|s| s.parse().ok()))
                        .map(|x| Ok(DocNodeValue::Float(x))),
                    Some(s) if is_core_kind(s) => {
                        self.refuse(
                            path,
                            span,
                            DocProblemCode::TagMismatch,
                            format!(
                                "the tag {} stands on a collection, not on text",
                                written(tag)
                            ),
                        );
                        return DocNodeValue::Null;
                    }
                    _ => {
                        self.refuse(
                            path,
                            span,
                            DocProblemCode::UnknownTag,
                            format!(
                                "the tag {} is not one fdl reads: only YAML 1.2's core tags (!!null, !!bool, !!int, !!float, !!str, and !!seq and !!map on collections)",
                                written(tag)
                            ),
                        );
                        return DocNodeValue::Null;
                    }
                };
                match read {
                    Some(r) => r,
                    None => {
                        self.refuse(
                            path,
                            span,
                            DocProblemCode::TagMismatch,
                            format!("'{value}' is not a {}", written(tag)),
                        );
                        return DocNodeValue::Null;
                    }
                }
            }
        };
        match resolved {
            Ok(v) => v,
            Err(literal) => {
                self.refuse(
                    path,
                    span,
                    DocProblemCode::IntegerOutOfRange,
                    format!(
                        "the integer {literal} is outside ±(2⁵³ − 1), the integers a document may hold for now: it is refused, never rounded"
                    ),
                );
                DocNodeValue::Null
            }
        }
    }
}

fn count_nodes(node: &DocNode) -> usize {
    1 + match &node.value {
        DocNodeValue::List(items) => items.iter().map(count_nodes).sum(),
        DocNodeValue::Map(entries) => entries.iter().map(|(_, v)| count_nodes(v)).sum(),
        _ => 0,
    }
}

/// A plain scalar, by YAML 1.2's core schema. `Err` holds an integer literal
/// beyond the document bound.
fn plain_scalar(s: &str) -> Result<DocNodeValue, String> {
    if is_null(s) {
        return Ok(DocNodeValue::Null);
    }
    if let Some(b) = core_bool(s) {
        return Ok(DocNodeValue::Bool(b));
    }
    if let Some(i) = core_integer(s) {
        return i;
    }
    if let Some(x) = core_float(s) {
        return Ok(DocNodeValue::Float(x));
    }
    Ok(DocNodeValue::Text(s.to_string()))
}

fn is_null(s: &str) -> bool {
    matches!(s, "" | "~" | "null" | "Null" | "NULL")
}

fn core_bool(s: &str) -> Option<bool> {
    match s {
        "true" | "True" | "TRUE" => Some(true),
        "false" | "False" | "FALSE" => Some(false),
        _ => None,
    }
}

/// `[-+]?[0-9]+`: the digits, sign included, if `s` is one.
fn decimal_integer_text(s: &str) -> Option<&str> {
    let digits = s.strip_prefix(['-', '+']).unwrap_or(s);
    (!digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit())).then_some(s)
}

/// An integer in a core spelling (`[-+]?[0-9]+`, `0o[0-7]+`, `0x[0-9a-fA-F]+`),
/// or `None` if `s` isn't one. `Err` holds a literal beyond the document
/// bound.
fn core_integer(s: &str) -> Option<Result<DocNodeValue, String>> {
    let value: Option<i128> = if let Some(d) = decimal_integer_text(s) {
        Some(
            d.strip_prefix('+')
                .unwrap_or(d)
                .parse()
                .unwrap_or(i128::MAX),
        )
    } else if let Some(o) = s.strip_prefix("0o") {
        if o.is_empty() || !o.bytes().all(|b| (b'0'..=b'7').contains(&b)) {
            return None;
        }
        Some(i128::from_str_radix(o, 8).unwrap_or(i128::MAX))
    } else if let Some(h) = s.strip_prefix("0x") {
        if h.is_empty() || !h.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        Some(i128::from_str_radix(h, 16).unwrap_or(i128::MAX))
    } else {
        None
    };
    let v = value?;
    let max = i128::from(MAX_DOCUMENT_INTEGER);
    Some(if (-max..=max).contains(&v) {
        Ok(DocNodeValue::Integer(v as i64))
    } else {
        Err(s.to_string())
    })
}

/// A float in a core spelling: a decimal with a fraction or an exponent
/// (`1.5`, `1.`, `.5`, `1e3`), `.inf`, `-.inf` or `.nan`.
fn core_float(s: &str) -> Option<f64> {
    match s {
        ".inf" | ".Inf" | ".INF" | "+.inf" | "+.Inf" | "+.INF" => return Some(f64::INFINITY),
        "-.inf" | "-.Inf" | "-.INF" => return Some(f64::NEG_INFINITY),
        ".nan" | ".NaN" | ".NAN" => return Some(f64::NAN),
        _ => {}
    }
    let body = s.strip_prefix(['-', '+']).unwrap_or(s);
    let (mantissa, exponent) = match body.find(['e', 'E']) {
        Some(i) => (&body[..i], Some(&body[i + 1..])),
        None => (body, None),
    };
    let (int, frac) = match mantissa.find('.') {
        Some(i) => (&mantissa[..i], Some(&mantissa[i + 1..])),
        None => (mantissa, None),
    };
    let digits = |t: &str| t.bytes().all(|b| b.is_ascii_digit());
    let mantissa_ok = match frac {
        // `.5` or `1.` or `1.5`
        Some(f) => digits(int) && digits(f) && !(int.is_empty() && f.is_empty()),
        None => !int.is_empty() && digits(int),
    };
    let exponent_ok = match exponent {
        Some(e) => {
            let e = e.strip_prefix(['-', '+']).unwrap_or(e);
            !e.is_empty() && digits(e)
        }
        None => true,
    };
    // A plain integer is an integer, not a float.
    if !mantissa_ok || !exponent_ok || (frac.is_none() && exponent.is_none()) {
        return None;
    }
    s.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(text: &str) -> DocNode {
        read_yaml_tree(text).unwrap_or_else(|e| panic!("{text:?}: {e}"))
    }

    fn value_at<'n>(
        node: &'n DocNode,
        key: &str,
    ) -> &'n DocNodeValue {
        &node.get(key).unwrap_or_else(|| panic!("no {key}")).value
    }

    fn refused(text: &str) -> Vec<(String, DocProblemCode)> {
        read_yaml_tree(text)
            .unwrap_err()
            .problems()
            .iter()
            .map(|p| (p.path.to_string(), p.code))
            .collect()
    }

    fn pos(
        line: u64,
        column: u64,
    ) -> SourcePosition {
        SourcePosition { line, column }
    }

    #[test]
    fn every_node_and_key_has_a_line_and_column() {
        let doc = read("a:\n  b: [1, x]\n  c: {d: 2}\n");
        let DocNodeValue::Map(top) = &doc.value else {
            panic!("not a map")
        };
        assert_eq!(top[0].0.source.unwrap().referenced, pos(1, 1));
        let a = doc.get("a").unwrap();
        assert_eq!(a.source.unwrap().referenced.line, 2);
        let b = a.get("b").unwrap();
        assert_eq!(b.source.unwrap().referenced, pos(2, 6));
        let DocNodeValue::List(items) = &b.value else {
            panic!("not a list")
        };
        assert_eq!(items[1].source.unwrap().referenced, pos(2, 10));
        let d = a.get("c").unwrap().get("d").unwrap();
        assert_eq!(d.source.unwrap().referenced, pos(3, 10));
    }

    #[test]
    fn an_alias_is_expanded_and_points_at_its_anchor() {
        let doc = read("a: &x {b: 1}\nc: *x\nk: &n 2\nl: *n\n");
        let c = doc.get("c").unwrap();
        assert_eq!(c.without_sources(), doc.get("a").unwrap().without_sources());
        let source = c.source.unwrap();
        assert_eq!(source.referenced.line, 2);
        assert_eq!(source.defined.line, 1);
        assert_eq!(c.get("b").unwrap().source.unwrap().defined.line, 1);
        assert_eq!(value_at(&doc, "l"), &DocNodeValue::Integer(2));
    }

    #[test]
    fn the_core_schema_resolves_plain_scalars() {
        let doc = read(
            "a: y\nb: yes\nc: on\nd: true\ne: False\nf: ~\ng:\nh: Null\ni: '1'\nj: \"2.5\"\nk: '.inf'\nl: |\n  1\n",
        );
        for k in ["a", "b", "c"] {
            assert!(matches!(value_at(&doc, k), DocNodeValue::Text(_)), "{k}");
        }
        assert_eq!(value_at(&doc, "d"), &DocNodeValue::Bool(true));
        assert_eq!(value_at(&doc, "e"), &DocNodeValue::Bool(false));
        for k in ["f", "g", "h"] {
            assert_eq!(value_at(&doc, k), &DocNodeValue::Null, "{k}");
        }
        assert_eq!(value_at(&doc, "i"), &DocNodeValue::Text("1".into()));
        assert_eq!(value_at(&doc, "j"), &DocNodeValue::Text("2.5".into()));
        assert_eq!(value_at(&doc, "k"), &DocNodeValue::Text(".inf".into()));
        assert_eq!(value_at(&doc, "l"), &DocNodeValue::Text("1\n".into()));
    }

    /// The spellings where YAML readers diverge, each as YAML 1.2's core
    /// schema reads it.
    #[test]
    fn numbers_are_the_core_schemas() {
        let doc = read(
            "o: 017\nh: 0x1f\nq: 0o17\nu: 1_000\nb: 0b11\nz: -0\np: +1\nf: 1.0\ng: 1.\nd: .5\ne: 1e3\ni: .inf\nm: -.inf\nn: .nan\nbig: 1e400\ndate: 2026-12-07\nx: 0x\n",
        );
        let int = |k: &str| value_at(&doc, k).clone();
        assert_eq!(int("o"), DocNodeValue::Integer(17));
        assert_eq!(int("h"), DocNodeValue::Integer(31));
        assert_eq!(int("q"), DocNodeValue::Integer(15));
        assert_eq!(int("z"), DocNodeValue::Integer(0));
        assert_eq!(int("p"), DocNodeValue::Integer(1));
        for k in ["u", "b", "date", "x"] {
            assert!(matches!(value_at(&doc, k), DocNodeValue::Text(_)), "{k}");
        }
        assert_eq!(int("f"), DocNodeValue::Float(1.0));
        assert_eq!(int("g"), DocNodeValue::Float(1.0));
        assert_eq!(int("d"), DocNodeValue::Float(0.5));
        assert_eq!(int("e"), DocNodeValue::Float(1000.0));
        assert_eq!(int("i"), DocNodeValue::Float(f64::INFINITY));
        assert_eq!(int("m"), DocNodeValue::Float(f64::NEG_INFINITY));
        assert!(matches!(int("n"), DocNodeValue::Float(x) if x.is_nan()));
        assert_eq!(int("big"), DocNodeValue::Float(f64::INFINITY));
    }

    #[test]
    fn an_integer_beyond_the_document_bound_is_refused_at_its_path() {
        let doc = read("a: 9007199254740991\nb: -9007199254740991\n");
        assert_eq!(
            value_at(&doc, "a"),
            &DocNodeValue::Integer(MAX_DOCUMENT_INTEGER)
        );
        assert_eq!(
            refused(
                "a: 9007199254740992\nb: [18446744073709551617]\nc: 0x20000000000000\nd: 1e300\n"
            ),
            [
                ("a".to_string(), DocProblemCode::IntegerOutOfRange),
                ("b[0]".to_string(), DocProblemCode::IntegerOutOfRange),
                ("c".to_string(), DocProblemCode::IntegerOutOfRange),
            ]
        );
    }

    #[test]
    fn the_core_tags_set_the_kind() {
        let doc = read(
            "f: !!float 1\ns: !!str 1\ni: !!int 0x1f\nn: !!null ~\nb: !!bool True\nq: !!str\nl: !!seq [1]\nm: !!map {a: 1}\nv: !!float .nan\n",
        );
        assert_eq!(value_at(&doc, "f"), &DocNodeValue::Float(1.0));
        assert_eq!(value_at(&doc, "s"), &DocNodeValue::Text("1".into()));
        assert_eq!(value_at(&doc, "i"), &DocNodeValue::Integer(31));
        assert_eq!(value_at(&doc, "n"), &DocNodeValue::Null);
        assert_eq!(value_at(&doc, "b"), &DocNodeValue::Bool(true));
        assert_eq!(value_at(&doc, "q"), &DocNodeValue::Text(String::new()));
        assert!(matches!(value_at(&doc, "l"), DocNodeValue::List(_)));
        assert!(matches!(value_at(&doc, "m"), DocNodeValue::Map(_)));
        assert!(matches!(value_at(&doc, "v"), DocNodeValue::Float(x) if x.is_nan()));
    }

    #[test]
    fn every_other_tag_is_refused_at_its_path() {
        assert_eq!(
            refused(
                "a: !mine 1\nb: !!binary aGVsbG8=\nc: !!timestamp 2026-12-07\nd: ! 1\ne: !!int 1.5\nf: !!bool yes\ng: !!seq {a: 1}\nh: !!map [1]\ni: !foo {a: 1}\nj: !!int 9007199254740992\nk: !!map x\n"
            ),
            [
                ("a".to_string(), DocProblemCode::UnknownTag),
                ("b".to_string(), DocProblemCode::UnknownTag),
                ("c".to_string(), DocProblemCode::UnknownTag),
                ("d".to_string(), DocProblemCode::UnknownTag),
                ("e".to_string(), DocProblemCode::TagMismatch),
                ("f".to_string(), DocProblemCode::TagMismatch),
                ("g".to_string(), DocProblemCode::TagMismatch),
                ("h".to_string(), DocProblemCode::TagMismatch),
                ("i".to_string(), DocProblemCode::UnknownTag),
                ("j".to_string(), DocProblemCode::IntegerOutOfRange),
                ("k".to_string(), DocProblemCode::TagMismatch),
            ]
        );
        assert_eq!(
            refused("{!mine a: 1}"),
            [("a".to_string(), DocProblemCode::UnknownTag)]
        );
    }

    #[test]
    fn keys_are_their_text_as_written() {
        let doc = read("0x1f: a\n~: b\n1: c\ntrue: d\n<<: {e: 1}\n'q': f\n");
        for k in ["0x1f", "~", "1", "true", "<<", "q"] {
            assert!(doc.get(k).is_some(), "{k}");
        }
        assert_eq!(
            refused("a: 1\n[x]: {y: !mine 1}\n"),
            [("(root)".to_string(), DocProblemCode::KeyNotText)]
        );
    }

    #[test]
    fn the_read_stops_at_syntax_a_key_written_twice_and_too_many_aliases() {
        assert_eq!(
            refused("a: 1\na: 2\nb: !mine 1\n"),
            [("(root)".to_string(), DocProblemCode::DuplicateKey)]
        );
        for text in ["a: [1\n", "--- 1\n--- 2\n", "a: *nope\n", "a: {b: 1\n"] {
            assert_eq!(
                refused(text),
                [("(root)".to_string(), DocProblemCode::YamlSyntax)],
                "{text}"
            );
        }
        let e = read_yaml_tree("a: [1\n").unwrap_err();
        assert!(e.problems()[0].source.is_some());
        let mut bomb = String::from("a: &a [x, x, x, x, x, x, x, x, x, x]\n");
        for (i, n) in ["b", "c", "d", "e", "f", "g"].iter().enumerate() {
            let prev = ["a", "b", "c", "d", "e", "f"][i];
            bomb.push_str(&format!(
                "{n}: &{n} [*{prev}, *{prev}, *{prev}, *{prev}, *{prev}, *{prev}, *{prev}, *{prev}, *{prev}, *{prev}]\n"
            ));
        }
        assert_eq!(
            refused(&bomb),
            [("(root)".to_string(), DocProblemCode::AliasLimit)]
        );
    }

    #[test]
    fn an_alias_inside_its_own_anchor_is_refused() {
        assert_eq!(
            refused("a: &x [1, *x]\n"),
            [("a[1]".to_string(), DocProblemCode::RecursiveAlias)]
        );
    }

    #[test]
    fn an_empty_text_is_null() {
        assert_eq!(read("").value, DocNodeValue::Null);
        assert_eq!(read("# only a comment\n").value, DocNodeValue::Null);
    }
}
