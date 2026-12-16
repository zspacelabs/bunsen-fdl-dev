//! The row: an owned tree of names to namespaces and values.

use std::collections::BTreeMap;

use bunsen::errors::{
    BunsenError,
    BunsenResult,
};
use bunsen_fdl_base::{
    IntoRowPath,
    RowName,
    RowPath,
    RowValueRefusal,
    ValueDescription,
};

use crate::{
    errors,
    row_access_error::RowAccessProblem,
    row_value::{
        FromRowValue,
        RowValue,
    },
};

/// A row: [`RowName`]s, each bound to a [`RowNode`], a value or a namespace.
///
/// Presence is membership: a name is in the row or not. An empty namespace
/// is a present node, distinct from an absent one, and removing its last
/// node leaves it present.
///
/// A row owns its nodes, and every value is a shared handle
/// ([`RowValue`]): copying a value is a refcount bump, and a move is a
/// [`remove`](Self::remove). Cloning a row copies its maps, `O(nodes)`, and
/// never a payload. Names iterate in order, whatever the order of edits.
///
/// There is no `PartialEq`: [`is_ident`](Self::is_ident) compares by
/// identity of values.
#[derive(Clone, Default)]
pub struct Row {
    nodes: BTreeMap<RowName, RowNode>,
}

/// One node of a [`Row`]: a value, or a namespace, which is a row inside the
/// row.
///
/// A namespace is a scope, not a value: it has no identity of its own, and
/// it can be read, removed and put whole. In a [`RowList`](crate::RowList),
/// a `Namespace` element is a record.
#[derive(Clone, Debug)]
pub enum RowNode {
    /// A value.
    Value(RowValue),
    /// A namespace.
    Namespace(Row),
}

impl RowNode {
    /// Whether `other` is the same node: the same value, or namespaces that
    /// are the same rows ([`Row::is_ident`]).
    pub fn is_ident(
        &self,
        other: &RowNode,
    ) -> bool {
        match (self, other) {
            (Self::Value(a), Self::Value(b)) => a.is_ident(b),
            (Self::Namespace(a), Self::Namespace(b)) => a.is_ident(b),
            _ => false,
        }
    }
}

impl<T: Into<RowValue>> From<T> for RowNode {
    fn from(value: T) -> Self {
        Self::Value(value.into())
    }
}

impl From<Row> for RowNode {
    fn from(row: Row) -> Self {
        Self::Namespace(row)
    }
}

impl std::fmt::Debug for Row {
    fn fmt(
        &self,
        f: &mut std::fmt::Formatter<'_>,
    ) -> std::fmt::Result {
        f.debug_map().entries(self.nodes.iter()).finish()
    }
}

impl Row {
    /// An empty row.
    pub fn new() -> Self {
        Self::default()
    }

    /// The number of names at this level.
    pub fn len(&self) -> usize {
        self.nodes.len()
    }

    /// Whether this level has no name.
    pub fn is_empty(&self) -> bool {
        self.nodes.is_empty()
    }

    /// The names at this level, in order.
    pub fn names(&self) -> impl Iterator<Item = &RowName> {
        self.nodes.keys()
    }

    /// The names and nodes at this level, in order.
    pub fn iter(&self) -> impl Iterator<Item = (&RowName, &RowNode)> {
        self.nodes.iter()
    }

    /// The names and nodes at this level, owned, in order.
    pub(crate) fn into_nodes(self) -> impl Iterator<Item = (RowName, RowNode)> {
        self.nodes.into_iter()
    }

    /// The node bound to `name` at this level.
    pub fn node(
        &self,
        name: &RowName,
    ) -> Option<&RowNode> {
        self.nodes.get(name)
    }

    /// `r(p)`: the node at `path`; `None` where a name on the way is absent
    /// or holds a value.
    pub fn get(
        &self,
        path: &RowPath,
    ) -> Option<&RowNode> {
        self.resolve(path).ok()
    }

    /// Whether a node is at `path`.
    pub fn contains(
        &self,
        path: &RowPath,
    ) -> bool {
        self.get(path).is_some()
    }

    /// Whether `other` is the same row: the same names, the same structure,
    /// and the same values ([`RowValue::is_ident`]) under the same paths.
    ///
    /// This is the lens laws' `=`, which compares no two values.
    pub fn is_ident(
        &self,
        other: &Row,
    ) -> bool {
        self.nodes.len() == other.nodes.len()
            && self
                .nodes
                .iter()
                .zip(other.nodes.iter())
                .all(|((na, a), (nb, b))| na == nb && a.is_ident(b))
    }

    /// The node at `path`, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// # Errors
    /// With a [`RowAccessError`](crate::RowAccessError) cause:
    /// - `Lookup` (`Absent`) when no node is there;
    /// - `Illegal` (`BelowValue`) when a name on the way holds a value;
    /// - `Illegal` for text that is no path.
    pub fn try_node(
        &self,
        path: impl IntoRowPath,
    ) -> BunsenResult<&RowNode> {
        let path = errors::path(path)?;
        self.resolve(&path)
            .map_err(|problem| errors::access(&path, problem))
    }

    /// The value at `path`, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// # Errors
    /// As [`try_node`](Self::try_node), and `Illegal` (`IsNamespace`) when
    /// a namespace is there.
    pub fn try_value(
        &self,
        path: impl IntoRowPath,
    ) -> BunsenResult<&RowValue> {
        let path = errors::path(path)?;
        match self.resolve(&path) {
            Ok(RowNode::Value(value)) => Ok(value),
            Ok(RowNode::Namespace(_)) => Err(errors::access(&path, RowAccessProblem::IsNamespace)),
            Err(problem) => Err(errors::access(&path, problem)),
        }
    }

    /// The namespace at `path`, lent as a row in its own names, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// # Errors
    /// As [`try_node`](Self::try_node), and `Illegal` (`IsValue`) when a
    /// value is there.
    pub fn try_namespace(
        &self,
        path: impl IntoRowPath,
    ) -> BunsenResult<&Row> {
        let path = errors::path(path)?;
        match self.resolve(&path) {
            Ok(RowNode::Namespace(row)) => Ok(row),
            Ok(RowNode::Value(_)) => Err(errors::access(&path, RowAccessProblem::IsValue)),
            Err(problem) => Err(errors::access(&path, problem)),
        }
    }

    /// The value at `path` as a `T`, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x): the
    /// unpacker for a value of one kind ([`FromRowValue`]).
    ///
    /// The row keeps its value: a handle is cloned (a tensor's too, so burn
    /// copies on write). To move a value out, use
    /// [`try_remove`](Self::try_remove). For a tensor's dtype and shape, use
    /// [`read_tensor`](Self::read_tensor).
    ///
    /// # Errors
    /// - With a [`RowValueRefusal`] cause (`expected` is
    ///   [`T::expected`](FromRowValue::expected)): `Lookup` when nothing is at
    ///   `path`; `Illegal` when a namespace, or a value of another kind, is.
    /// - `Unsupported` when the value found has no description (a tensor of a
    ///   quantized dtype).
    /// - With a [`RowAccessError`](crate::RowAccessError) cause, `Illegal`
    ///   (`BelowValue`) when a name on the way holds a value.
    /// - `Illegal` for text that is no path.
    pub fn try_read<T: FromRowValue>(
        &self,
        path: impl IntoRowPath,
    ) -> BunsenResult<T> {
        let path = errors::path(path)?;
        let value = self.try_expected_value(&path, T::expected)?.clone();
        T::try_from_row_value(value).map_err(|value| refuse_value(&path, T::expected(), &value))
    }

    /// As [`try_read`](Self::try_read), with `None` where the value is
    /// absent: the optional twin, for a column that may be absent (Maybe).
    ///
    /// # Errors
    /// As `try_read`, except for absence: only what is there and wrong.
    pub fn try_read_maybe<T: FromRowValue>(
        &self,
        path: impl IntoRowPath,
    ) -> BunsenResult<Option<T>> {
        let path = errors::path(path)?;
        match self.resolve(&path) {
            Err(RowAccessProblem::Absent) => Ok(None),
            _ => self.try_read(&path).map(Some),
        }
    }

    /// The value at `path`, or the refusal of a reader that expected one
    /// there.
    ///
    /// # Errors
    /// As [`try_read`](Self::try_read), but for the value's kind.
    pub(crate) fn try_expected_value(
        &self,
        path: &RowPath,
        expected: impl FnOnce() -> String,
    ) -> BunsenResult<&RowValue> {
        match self.resolve(path) {
            Ok(RowNode::Value(value)) => Ok(value),
            Ok(RowNode::Namespace(namespace)) => {
                let found = ValueDescription::Row(namespace.try_describe()?);
                Err(errors::refused(RowValueRefusal::new(
                    path.clone(),
                    expected(),
                    Some(found),
                )))
            }
            Err(RowAccessProblem::Absent) => Err(errors::refused(RowValueRefusal::new(
                path.clone(),
                expected(),
                None,
            ))),
            Err(problem) => Err(errors::access(path, problem)),
        }
    }

    /// Removes and returns the node at `path`: the move. The namespace above
    /// stays, even when emptied. `None` when no node is there.
    pub fn remove(
        &mut self,
        path: &RowPath,
    ) -> Option<RowNode> {
        let level = match path.parent() {
            None => self,
            Some(parent) => match self.resolve_mut(&parent) {
                Some(RowNode::Namespace(row)) => row,
                _ => return None,
            },
        };
        level.nodes.remove(path.last())
    }

    /// Removes the value at `path` as a `T`, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// When the row held the value's only handle, the `T` has one owner: a
    /// tensor so removed may be updated in place.
    ///
    /// # Errors
    /// As [`try_read`](Self::try_read). On an error, the row is unchanged.
    pub fn try_remove<T: FromRowValue>(
        &mut self,
        path: impl IntoRowPath,
    ) -> BunsenResult<T> {
        let path = errors::path(path)?;
        self.try_expected_value(&path, T::expected)?;
        let value = self.try_remove_value(&path)?;
        T::try_from_row_value(value).map_err(|value| {
            let error = refuse_value(&path, T::expected(), &value);
            self.bind(&path, RowNode::Value(value));
            error
        })
    }

    /// As [`try_remove`](Self::try_remove), with `None` where the value is
    /// absent: the optional twin, for a column that may be absent (Maybe).
    ///
    /// # Errors
    /// As `try_remove`, except for absence: only what is there and wrong. On
    /// an error, the row is unchanged.
    pub fn try_remove_maybe<T: FromRowValue>(
        &mut self,
        path: impl IntoRowPath,
    ) -> BunsenResult<Option<T>> {
        let path = errors::path(path)?;
        match self.resolve(&path) {
            Err(RowAccessProblem::Absent) => Ok(None),
            _ => self.try_remove(&path).map(Some),
        }
    }

    /// Removes the value at `path`, of whatever kind, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// # Errors
    /// As [`try_value`](Self::try_value). On an error, the row is unchanged.
    pub fn try_remove_value(
        &mut self,
        path: impl IntoRowPath,
    ) -> BunsenResult<RowValue> {
        let path = errors::path(path)?;
        self.try_value(&path)?;
        match self.remove(&path) {
            Some(RowNode::Value(value)) => Ok(value),
            _ => unreachable!("checked as a value"),
        }
    }

    /// Removes the namespace at `path`, whole, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// # Errors
    /// As [`try_namespace`](Self::try_namespace). On an error, the row is
    /// unchanged.
    pub fn try_remove_namespace(
        &mut self,
        path: impl IntoRowPath,
    ) -> BunsenResult<Row> {
        let path = errors::path(path)?;
        self.try_namespace(&path)?;
        match self.remove(&path) {
            Some(RowNode::Namespace(row)) => Ok(row),
            _ => unreachable!("checked as a namespace"),
        }
    }

    /// Binds a vacant `path` to `node`, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// The namespace above must be present: a namespace is created only by
    /// putting it whole.
    ///
    /// # Errors
    /// With a [`RowAccessError`](crate::RowAccessError) cause, the row
    /// unchanged:
    /// - `Illegal` (`ParentAbsent`) when the namespace above is absent;
    /// - `Illegal` (`BelowValue`) when a name on the way holds a value;
    /// - `Illegal` (`Occupied`) when `path` holds a node;
    /// - `Illegal` for text that is no path.
    pub fn try_put(
        &mut self,
        path: impl IntoRowPath,
        node: impl Into<RowNode>,
    ) -> BunsenResult<()> {
        let path = errors::path(path)?;
        self.check_parent(&path)?;
        if self.contains(&path) {
            return Err(errors::access(&path, RowAccessProblem::Occupied));
        }
        self.bind(&path, node.into());
        Ok(())
    }

    /// Binds `path` to `node`, returning what it held, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// # Errors
    /// As [`try_put`](Self::try_put), but for `Occupied`.
    pub fn try_replace(
        &mut self,
        path: impl IntoRowPath,
        node: impl Into<RowNode>,
    ) -> BunsenResult<Option<RowNode>> {
        let path = errors::path(path)?;
        self.check_parent(&path)?;
        Ok(self.bind(&path, node.into()))
    }

    /// The node at `path`, or why there is none.
    pub(crate) fn resolve(
        &self,
        path: &RowPath,
    ) -> Result<&RowNode, RowAccessProblem> {
        let names = path.names();
        let mut row = self;
        for (i, name) in names.iter().enumerate() {
            let node = row.nodes.get(name).ok_or(RowAccessProblem::Absent)?;
            if i + 1 == names.len() {
                return Ok(node);
            }
            match node {
                RowNode::Namespace(inner) => row = inner,
                RowNode::Value(_) => {
                    return Err(RowAccessProblem::BelowValue {
                        at: RowPath::try_from_names(names[..=i].to_vec()).expect("never empty"),
                    });
                }
            }
        }
        unreachable!("a path is never empty")
    }

    fn resolve_mut(
        &mut self,
        path: &RowPath,
    ) -> Option<&mut RowNode> {
        let (last, above) = path.names().split_last().expect("never empty");
        let mut row = self;
        for name in above {
            match row.nodes.get_mut(name) {
                Some(RowNode::Namespace(inner)) => row = inner,
                _ => return None,
            }
        }
        row.nodes.get_mut(last)
    }

    /// `Ok` when the namespace above `path` is present.
    pub(crate) fn check_parent(
        &self,
        path: &RowPath,
    ) -> BunsenResult<()> {
        let Some(parent) = path.parent() else {
            return Ok(());
        };
        match self.resolve(&parent) {
            Ok(RowNode::Namespace(_)) => Ok(()),
            Ok(RowNode::Value(_)) => Err(errors::access(
                path,
                RowAccessProblem::BelowValue { at: parent },
            )),
            Err(RowAccessProblem::Absent) => {
                Err(errors::access(path, RowAccessProblem::ParentAbsent))
            }
            Err(problem) => Err(errors::access(path, problem)),
        }
    }

    /// Binds `path`, constructing absent namespaces above it, and returns
    /// what it held. The one place a node is bound.
    ///
    /// # Panics
    /// When a name above `path` holds a value: callers check first.
    pub(crate) fn bind(
        &mut self,
        path: &RowPath,
        node: RowNode,
    ) -> Option<RowNode> {
        let (last, above) = path.names().split_last().expect("never empty");
        let mut row = self;
        for name in above {
            let entry = row
                .nodes
                .entry(name.clone())
                .or_insert_with(|| RowNode::Namespace(Row::new()));
            match entry {
                RowNode::Namespace(inner) => row = inner,
                RowNode::Value(_) => panic!("bind below a value at {path}"),
            }
        }
        row.nodes.insert(last.clone(), node)
    }
}

/// The refusal of `value` at `path` by a reader that expected `expected`; or,
/// when the value has no description, why not.
pub(crate) fn refuse_value(
    path: &RowPath,
    expected: String,
    value: &RowValue,
) -> BunsenError {
    match value.try_describe() {
        Ok(found) => errors::refused(RowValueRefusal::new(path.clone(), expected, Some(found))),
        Err(error) => error,
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use std::sync::Arc;

    use bunsen::errors::testing::{
        ErrorMatcher,
        predicate,
    };

    use super::*;
    use crate::row_access_error::RowAccessError;

    /// `ErrorMatcher` for a structural refusal at `path` with `problem`.
    pub(crate) fn refused(
        path: &str,
        problem: RowAccessProblem,
    ) -> ErrorMatcher {
        let path = RowPath::parse(path);
        let described = format!("{problem:?} at {path}");
        let kind = if problem == RowAccessProblem::Absent {
            ErrorMatcher::lookup()
        } else {
            ErrorMatcher::illegal()
        };
        kind.cause(predicate(described, move |e: &RowAccessError| {
            e.path == path && e.problem == problem
        }))
    }

    /// `ErrorMatcher` for a refusal by value at `path`: `expected`, and
    /// `found` as text (`None` for nothing).
    pub(crate) fn refused_value(
        path: &str,
        expected: &str,
        found: Option<&str>,
    ) -> ErrorMatcher {
        let path = RowPath::parse(path);
        let expected = expected.to_string();
        let found = found.map(str::to_string);
        let described = format!("at {path}, expected {expected}, found {found:?}");
        let kind = if found.is_none() {
            ErrorMatcher::lookup()
        } else {
            ErrorMatcher::illegal()
        };
        kind.cause(predicate(described, move |e: &RowValueRefusal| {
            e.path == path
                && e.expected == expected
                && e.found.as_ref().map(ToString::to_string) == found
        }))
    }

    /// `{meta: {run_id: "r1", host: "h", empty: {}}, seed: 7, level: 0.5}`.
    pub(crate) fn sample_row() -> Row {
        let mut row = Row::new();
        row.try_put("meta", Row::new()).unwrap();
        row.try_put("meta.run_id", "r1").unwrap();
        row.try_put("meta.host", "h").unwrap();
        row.try_put("meta.empty", Row::new()).unwrap();
        row.try_put("seed", 7u64).unwrap();
        row.try_put("level", 0.5f64).unwrap();
        row
    }

    #[test]
    fn test_get_through_nested_namespaces() {
        let row = sample_row();
        let run_id: Arc<str> = row.try_read("meta.run_id").unwrap();
        assert_eq!(&*run_id, "r1");
        assert!(matches!(
            row.get(&RowPath::parse("meta.empty")),
            Some(RowNode::Namespace(ns)) if ns.is_empty()
        ));
        let meta = row.try_namespace("meta").unwrap();
        assert_eq!(meta.try_read::<String>("host").unwrap(), "h");
        let names: Vec<&str> = row.names().map(RowName::as_str).collect();
        assert_eq!(names, ["level", "meta", "seed"]);
    }

    #[test]
    fn test_get_is_none_below_a_value() {
        let row = sample_row();
        assert!(row.get(&RowPath::parse("seed.x")).is_none());
        assert!(row.get(&RowPath::parse("nope.x")).is_none());
        refused(
            "seed.x",
            RowAccessProblem::BelowValue {
                at: RowPath::parse("seed"),
            },
        )
        .assert_err(&row.try_node("seed.x"));
        refused("nope.x", RowAccessProblem::Absent).assert_err(&row.try_node("nope.x"));
    }

    #[test]
    fn test_value_and_namespace_reads_refuse_the_other_case() {
        let row = sample_row();
        refused("meta", RowAccessProblem::IsNamespace).assert_err(&row.try_value("meta"));
        refused("seed", RowAccessProblem::IsValue).assert_err(&row.try_namespace("seed"));
        ErrorMatcher::illegal().assert_err(&row.try_value("meta?.host"));
    }

    #[test]
    fn test_remove_leaves_an_emptied_namespace_present() {
        let mut row = sample_row();
        let host = row.remove(&RowPath::parse("meta.host"));
        assert!(matches!(host, Some(RowNode::Value(RowValue::String(_)))));
        row.try_remove_value("meta.run_id").unwrap();
        assert!(matches!(
            row.get(&RowPath::parse("meta")),
            Some(RowNode::Namespace(ns)) if ns.len() == 1
        ));
        row.try_remove_namespace("meta.empty").unwrap();
        assert!(row.try_namespace("meta").unwrap().is_empty());
        assert!(row.remove(&RowPath::parse("meta.gone")).is_none());
        assert!(row.remove(&RowPath::parse("seed.x")).is_none());
    }

    #[test]
    fn test_put_below_an_absent_namespace_is_refused() {
        let mut row = sample_row();
        refused("other.x", RowAccessProblem::ParentAbsent)
            .assert_err(&row.try_put("other.x", 1u64));
        refused(
            "seed.x",
            RowAccessProblem::BelowValue {
                at: RowPath::parse("seed"),
            },
        )
        .assert_err(&row.try_put("seed.x", 1u64));
        assert!(!row.contains(&RowPath::parse("other")));
    }

    #[test]
    fn test_put_on_an_occupied_path_is_refused() {
        let mut row = sample_row();
        refused("seed", RowAccessProblem::Occupied).assert_err(&row.try_put("seed", 8u64));
        refused("meta", RowAccessProblem::Occupied).assert_err(&row.try_put("meta", 8u64));
        assert_eq!(row.try_read::<u64>("seed").unwrap(), 7);
    }

    #[test]
    fn test_replace_returns_the_old_node() {
        let mut row = sample_row();
        let old = row.try_replace("seed", 8u64).unwrap();
        assert!(matches!(old, Some(RowNode::Value(RowValue::U64(7)))));
        assert_eq!(row.try_read::<u64>("seed").unwrap(), 8);
        assert!(row.try_replace("fresh", 1u64).unwrap().is_none());
        let meta = row.try_replace("meta", Row::new()).unwrap();
        assert!(matches!(meta, Some(RowNode::Namespace(ns)) if ns.len() == 3));
    }

    #[test]
    fn test_read_wrong_kind_names_path_expected_and_found() {
        let mut row = sample_row();
        refused_value("seed", "f64", Some("u64"))
            .message_eq("seed: expected f64, found u64")
            .assert_err(&row.try_read::<f64>("seed"));
        // A refused remove leaves the value where it was.
        refused_value("seed", "f64", Some("u64")).assert_err(&row.try_remove::<f64>("seed"));
        assert_eq!(row.try_read::<u64>("seed").unwrap(), 7);
    }

    #[test]
    fn test_read_refuses_nothing_and_a_namespace_by_what_is_there() {
        let mut row = sample_row();
        refused_value("meta.note", "string", None)
            .message_eq("meta.note: expected string, found nothing")
            .assert_err(&row.try_read::<String>("meta.note"));
        refused_value(
            "meta",
            "u64",
            Some("{row: {empty: {row: {}}, host: string, run_id: string}}"),
        )
        .assert_err(&row.try_read::<u64>("meta"));
        refused_value(
            "meta",
            "u64",
            Some("{row: {empty: {row: {}}, host: string, run_id: string}}"),
        )
        .assert_err(&row.try_remove::<u64>("meta"));
        assert!(row.contains(&RowPath::parse("meta.host")));
        // Below a value is the row's structure, not a value's kind.
        refused(
            "seed.x",
            RowAccessProblem::BelowValue {
                at: RowPath::parse("seed"),
            },
        )
        .assert_err(&row.try_read::<u64>("seed.x"));
    }

    #[test]
    fn test_read_maybe_is_none_when_absent() {
        let row = sample_row();
        assert_eq!(row.try_read_maybe::<String>("meta.note").unwrap(), None);
        assert_eq!(row.try_read_maybe::<String>("absent.note").unwrap(), None);
        assert_eq!(
            row.try_read_maybe::<String>("meta.host")
                .unwrap()
                .as_deref(),
            Some("h")
        );
        ErrorMatcher::illegal().assert_err(&row.try_read_maybe::<u64>("meta.host"));
        ErrorMatcher::illegal().assert_err(&row.try_read_maybe::<u64>("seed.x"));
    }

    #[test]
    fn test_remove_maybe_is_none_when_absent_and_refuses_only_what_is_there() {
        let mut row = sample_row();
        let before = row.clone();
        assert_eq!(row.try_remove_maybe::<String>("meta.note").unwrap(), None);
        assert_eq!(row.try_remove_maybe::<String>("absent.note").unwrap(), None);
        refused_value("seed", "f64", Some("u64")).assert_err(&row.try_remove_maybe::<f64>("seed"));
        ErrorMatcher::illegal().assert_err(&row.try_remove_maybe::<u64>("seed.x"));
        assert!(row.is_ident(&before));
        assert_eq!(row.try_remove_maybe::<u64>("seed").unwrap(), Some(7));
        assert!(!row.contains(&RowPath::parse("seed")));
        // The required twin refuses the same absence as a Lookup, found: none.
        refused_value("seed", "u64", None).assert_err(&row.try_remove::<u64>("seed"));
    }

    #[test]
    fn test_is_ident_compares_handles_under_names() {
        let row = sample_row();
        let copy = row.clone();
        assert!(row.is_ident(&copy));
        let mut other = row.clone();
        other.try_replace("meta.run_id", "r1").unwrap();
        assert!(!row.is_ident(&other));
        let mut fewer = row.clone();
        fewer.try_remove_namespace("meta.empty").unwrap();
        assert!(!row.is_ident(&fewer));
    }
}
