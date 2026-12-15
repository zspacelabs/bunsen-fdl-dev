//! Row names and row paths.

use std::{
    error::Error,
    fmt,
    sync::Arc,
};

/// One name in a row: an ASCII identifier, `[A-Za-z_][A-Za-z0-9_]*`.
///
/// The spelling is the book's `Name` (Terms, Types and Judgements), which
/// every column, namespace and definition name follows: a letter or `_`,
/// then letters, digits and `_`. So `.`, which joins names into a
/// [`RowPath`], and `?`, a document's presence mark (`meta?.host`), are never
/// part of one; nor is `$`, which marks a template's keys (`$ref`). Text that
/// breaks the spelling is a [`RowNameError`], naming the input and the rule
/// ([`RowNameProblem`]).
///
/// Names order as strings. Cloning is a refcount bump.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct RowName(Arc<str>);

impl RowName {
    /// Checks `text` as one name.
    ///
    /// # Errors
    /// A [`RowNameError`] when `text` is empty
    /// ([`EmptyName`](RowNameProblem::EmptyName)), holds `.`
    /// ([`DotInName`](RowNameProblem::DotInName)) or `?`
    /// ([`MarkInName`](RowNameProblem::MarkInName)), or is otherwise no ASCII
    /// identifier ([`NotIdentifier`](RowNameProblem::NotIdentifier)).
    pub fn try_new(text: &str) -> Result<Self, RowNameError> {
        let problem = if text.is_empty() {
            RowNameProblem::EmptyName
        } else if text.contains('.') {
            RowNameProblem::DotInName
        } else if text.contains('?') {
            RowNameProblem::MarkInName
        } else if !Self::is_identifier(text) {
            RowNameProblem::NotIdentifier
        } else {
            return Ok(Self(Arc::from(text)));
        };
        Err(RowNameError::new(text, problem))
    }

    /// Whether `text` is an ASCII identifier, `[A-Za-z_][A-Za-z0-9_]*`: the
    /// spelling of a name.
    pub fn is_identifier(text: &str) -> bool {
        let mut chars = text.chars();
        chars
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
            && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
    }

    /// The panicking twin of [`try_new`](Self::try_new).
    ///
    /// # Panics
    /// With `try_new`'s error.
    #[track_caller]
    pub fn new(text: &str) -> Self {
        Self::try_new(text).unwrap_or_else(|e| panic!("{e}"))
    }

    /// The name's text.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for RowName {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl fmt::Debug for RowName {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        write!(f, "{:?}", &*self.0)
    }
}

/// [`RowName`]s joined by `.`, from the root of a row: never empty.
///
/// The spelling is the book's `Path`. A row path is unmarked: the `?` a
/// transaction's text may put on a link states presence in the text, and a
/// row has no use for it.
///
/// Paths order name by name, so all the paths under one prefix are
/// contiguous. The two relations the book's rules use are
/// [`contains`](Self::contains) (`p ⊑ q`) and [`overlaps`](Self::overlaps).
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct RowPath(Vec<RowName>);

impl RowPath {
    /// Parses `a.b.c`.
    ///
    /// # Errors
    /// A [`RowNameError`] for the whole of `text` when it is empty
    /// ([`EmptyPath`](RowNameProblem::EmptyPath)), has an empty link
    /// ([`EmptyLink`](RowNameProblem::EmptyLink): `a..b`, `.a`, `a.`), or a
    /// marked one ([`MarkedLink`](RowNameProblem::MarkedLink): `meta?.host`).
    pub fn try_parse(text: &str) -> Result<Self, RowNameError> {
        if text.is_empty() {
            return Err(RowNameError::new(text, RowNameProblem::EmptyPath));
        }
        let names = text
            .split('.')
            .map(|name| {
                if name.contains('?') {
                    Err(RowNameError::new(text, RowNameProblem::MarkedLink))
                } else if name.is_empty() {
                    Err(RowNameError::new(text, RowNameProblem::EmptyLink))
                } else {
                    RowName::try_new(name)
                }
            })
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Self(names))
    }

    /// The panicking twin of [`try_parse`](Self::try_parse).
    ///
    /// # Panics
    /// With `try_parse`'s error.
    #[track_caller]
    pub fn parse(text: &str) -> Self {
        Self::try_parse(text).unwrap_or_else(|e| panic!("{e}"))
    }

    /// The path of one name.
    pub fn from_name(name: RowName) -> Self {
        Self(vec![name])
    }

    /// The path of `names`, root first.
    ///
    /// # Errors
    /// A [`RowNameError`] ([`EmptyPath`](RowNameProblem::EmptyPath)) when
    /// `names` is empty.
    pub fn try_from_names(names: Vec<RowName>) -> Result<Self, RowNameError> {
        if names.is_empty() {
            return Err(RowNameError::new("", RowNameProblem::EmptyPath));
        }
        Ok(Self(names))
    }

    /// The names, root first.
    pub fn names(&self) -> &[RowName] {
        &self.0
    }

    /// The last name.
    pub fn last(&self) -> &RowName {
        self.0.last().expect("a path is never empty")
    }

    /// The path above this one: `None` for a name at the root.
    pub fn parent(&self) -> Option<RowPath> {
        (self.0.len() > 1).then(|| Self(self.0[..self.0.len() - 1].to_vec()))
    }

    /// This path, with `name` below it.
    pub fn child(
        &self,
        name: &RowName,
    ) -> Self {
        let mut names = self.0.clone();
        names.push(name.clone());
        Self(names)
    }

    /// `self ⊑ other`: `other` is this path or below it.
    pub fn contains(
        &self,
        other: &RowPath,
    ) -> bool {
        other.0.starts_with(&self.0)
    }

    /// `overlap(self, other)`: one contains the other.
    pub fn overlaps(
        &self,
        other: &RowPath,
    ) -> bool {
        self.contains(other) || other.contains(self)
    }
}

impl From<RowName> for RowPath {
    fn from(name: RowName) -> Self {
        Self::from_name(name)
    }
}

impl fmt::Display for RowPath {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        for (i, name) in self.0.iter().enumerate() {
            if i > 0 {
                f.write_str(".")?;
            }
            f.write_str(name.as_str())?;
        }
        Ok(())
    }
}

impl fmt::Debug for RowPath {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        write!(f, "{:?}", self.to_string())
    }
}

/// What a point read or edit of a row takes as a path: a [`RowPath`], a
/// [`RowName`], or text parsed on the call.
///
/// A batch edit should hold typed paths, and never parse.
pub trait IntoRowPath {
    /// The path.
    ///
    /// # Errors
    /// A [`RowNameError`] for text that is no [`RowPath`].
    fn try_into_row_path(self) -> Result<RowPath, RowNameError>;
}

impl IntoRowPath for RowPath {
    fn try_into_row_path(self) -> Result<RowPath, RowNameError> {
        Ok(self)
    }
}

impl IntoRowPath for &RowPath {
    fn try_into_row_path(self) -> Result<RowPath, RowNameError> {
        Ok(self.clone())
    }
}

impl IntoRowPath for RowName {
    fn try_into_row_path(self) -> Result<RowPath, RowNameError> {
        Ok(RowPath::from_name(self))
    }
}

impl IntoRowPath for &RowName {
    fn try_into_row_path(self) -> Result<RowPath, RowNameError> {
        Ok(RowPath::from_name(self.clone()))
    }
}

impl IntoRowPath for &str {
    fn try_into_row_path(self) -> Result<RowPath, RowNameError> {
        RowPath::try_parse(self)
    }
}

impl IntoRowPath for &String {
    fn try_into_row_path(self) -> Result<RowPath, RowNameError> {
        RowPath::try_parse(self)
    }
}

/// Text that is no [`RowName`], or no [`RowPath`]: the input, and the rule it
/// broke.
///
/// `Display` is one line: `not a row path: "a..b": a path has no empty
/// link`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RowNameError {
    /// The text read: one name, or a whole path.
    pub input: String,
    /// The rule the text broke.
    pub problem: RowNameProblem,
}

impl RowNameError {
    /// `input` broke `problem`'s rule.
    pub fn new(
        input: &str,
        problem: RowNameProblem,
    ) -> Self {
        Self {
            input: input.to_string(),
            problem,
        }
    }
}

impl fmt::Display for RowNameError {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        let what = if self.problem.is_path_problem() {
            "row path"
        } else {
            "row name"
        };
        write!(f, "not a {what}: {:?}: {}", self.input, self.problem)
    }
}

impl Error for RowNameError {}

/// Which rule of a [`RowName`]'s or a [`RowPath`]'s spelling a
/// [`RowNameError`] broke.
///
/// `Display` states the rule: `a name holds no "."`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum RowNameProblem {
    /// A name is empty.
    EmptyName,
    /// A name holds `.`, which joins names into a path.
    DotInName,
    /// A name holds `?`, a document's presence mark.
    MarkInName,
    /// A name is no ASCII identifier, `[A-Za-z_][A-Za-z0-9_]*`: it starts
    /// with a digit, or holds a character other than a letter, a digit or
    /// `_`.
    NotIdentifier,
    /// A path is empty.
    EmptyPath,
    /// A path has an empty link: `a..b`, `.a`, `a.`.
    EmptyLink,
    /// A link of a path is marked (`meta?.host`): a row path is unmarked.
    MarkedLink,
}

impl RowNameProblem {
    /// Whether the rule is a path's ([`EmptyPath`](Self::EmptyPath),
    /// [`EmptyLink`](Self::EmptyLink), [`MarkedLink`](Self::MarkedLink)),
    /// not a single name's.
    pub fn is_path_problem(&self) -> bool {
        matches!(self, Self::EmptyPath | Self::EmptyLink | Self::MarkedLink)
    }
}

impl fmt::Display for RowNameProblem {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        f.write_str(match self {
            Self::EmptyName => "a name is never empty",
            Self::DotInName => "a name holds no \".\"",
            Self::MarkInName => "a name holds no \"?\"",
            Self::NotIdentifier => {
                "a name is an ASCII identifier: a letter or \"_\", then letters, digits and \"_\""
            }
            Self::EmptyPath => "a path is never empty",
            Self::EmptyLink => "a path has no empty link",
            Self::MarkedLink => "a row path is unmarked: it holds no \"?\"",
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn problem_of<T: fmt::Debug>(result: Result<T, RowNameError>) -> RowNameProblem {
        result.expect_err("refused").problem
    }

    #[test]
    fn test_name_refuses_empty_dot_and_mark() {
        assert_eq!(problem_of(RowName::try_new("")), RowNameProblem::EmptyName);
        assert_eq!(
            problem_of(RowName::try_new("a.b")),
            RowNameProblem::DotInName
        );
        assert_eq!(
            problem_of(RowName::try_new("a?")),
            RowNameProblem::MarkInName
        );
        assert_eq!(RowName::new("run_id").as_str(), "run_id");
    }

    #[test]
    fn test_name_is_an_ascii_identifier() {
        for text in ["a", "_", "_a1", "run_id", "Image", "x2y", "A_B_9"] {
            assert_eq!(RowName::new(text).as_str(), text);
            assert!(RowName::is_identifier(text), "{text}");
        }
        for text in [
            "a b", "$ref", "$env", "x:y", "é", "-", "0", "1a", "a/b", "a-b", "a\n", " a", "a\u{0}",
        ] {
            assert_eq!(
                problem_of(RowName::try_new(text)),
                RowNameProblem::NotIdentifier,
                "{text:?}"
            );
            assert!(!RowName::is_identifier(text), "{text:?}");
        }
        assert!(!RowName::is_identifier(""));
        assert_eq!(
            RowName::try_new("$ref").unwrap_err().to_string(),
            r#"not a row name: "$ref": a name is an ASCII identifier: a letter or "_", then letters, digits and "_""#
        );
    }

    #[test]
    #[should_panic(expected = r#"not a row name: "a.b": a name holds no ".""#)]
    fn test_new_panics_with_the_error() {
        RowName::new("a.b");
    }

    #[test]
    fn test_path_parse_round_trips() {
        for text in ["a", "meta.run_id", "x.y.z"] {
            assert_eq!(RowPath::parse(text).to_string(), text);
        }
        for (text, problem) in [
            ("", RowNameProblem::EmptyPath),
            (".", RowNameProblem::EmptyLink),
            ("a.", RowNameProblem::EmptyLink),
            (".a", RowNameProblem::EmptyLink),
            ("a..b", RowNameProblem::EmptyLink),
            ("meta?.host", RowNameProblem::MarkedLink),
            ("a.b?", RowNameProblem::MarkedLink),
        ] {
            let error = RowPath::try_parse(text).expect_err(text);
            assert_eq!(error, RowNameError::new(text, problem), "{text}");
        }
        // A link that is no name is refused as that name.
        for (text, link) in [("a.1b", "1b"), ("meta.$ref", "$ref"), ("a b.c", "a b")] {
            let error = RowPath::try_parse(text).expect_err(text);
            assert_eq!(
                error,
                RowNameError::new(link, RowNameProblem::NotIdentifier),
                "{text}"
            );
        }
        assert_eq!(
            problem_of(RowPath::try_from_names(vec![])),
            RowNameProblem::EmptyPath
        );
    }

    #[test]
    fn test_errors_name_the_input_and_the_rule() {
        assert_eq!(
            RowPath::try_parse("a..b").unwrap_err().to_string(),
            r#"not a row path: "a..b": a path has no empty link"#
        );
        assert_eq!(
            RowName::try_new("").unwrap_err().to_string(),
            r#"not a row name: "": a name is never empty"#
        );
        assert!(RowNameProblem::MarkedLink.is_path_problem());
        assert!(!RowNameProblem::MarkInName.is_path_problem());
    }

    #[test]
    fn test_parent_child_and_last() {
        let p = RowPath::parse("meta.run_id");
        assert_eq!(p.parent(), Some(RowPath::parse("meta")));
        assert_eq!(p.last().as_str(), "run_id");
        assert_eq!(RowPath::parse("meta").parent(), None);
        assert_eq!(
            RowPath::parse("meta").child(&RowName::new("host")),
            RowPath::parse("meta.host")
        );
        assert_eq!(
            RowPath::try_from_names(vec![RowName::new("a"), RowName::new("b")]).unwrap(),
            RowPath::parse("a.b")
        );
        assert_eq!(
            RowPath::from(RowName::new("a")).names(),
            &[RowName::new("a")]
        );
    }

    #[test]
    fn test_contains_and_overlaps() {
        let a = RowPath::parse("a");
        let ab = RowPath::parse("a.b");
        let ac = RowPath::parse("a.c");
        let abc = RowPath::parse("a.bc");
        assert!(a.contains(&a));
        assert!(a.contains(&ab));
        assert!(!ab.contains(&a));
        assert!(a.overlaps(&ab) && ab.overlaps(&a));
        assert!(!ab.overlaps(&ac));
        // By names, not by text: `a.b` is no prefix of `a.bc`.
        assert!(!ab.overlaps(&abc));
    }

    #[test]
    fn test_paths_under_a_prefix_are_contiguous() {
        let mut paths: Vec<RowPath> = ["a.b", "ab", "a", "a.a", "a.b.c", "b"]
            .into_iter()
            .map(RowPath::parse)
            .collect();
        paths.sort();
        let text: Vec<String> = paths.iter().map(ToString::to_string).collect();
        assert_eq!(text, ["a", "a.a", "a.b", "a.b.c", "ab", "b"]);
    }

    #[test]
    fn test_debug_is_the_quoted_text() {
        assert_eq!(format!("{:?}", RowName::new("a")), r#""a""#);
        assert_eq!(format!("{:?}", RowPath::parse("a.b")), r#""a.b""#);
    }

    #[test]
    fn test_into_row_path_forms() {
        let p = RowPath::parse("a.b");
        assert_eq!(p.clone().try_into_row_path().unwrap(), p);
        assert_eq!((&p).try_into_row_path().unwrap(), p);
        assert_eq!("a.b".try_into_row_path().unwrap(), p);
        assert_eq!((&"a.b".to_string()).try_into_row_path().unwrap(), p);
        assert_eq!(
            RowName::new("a").try_into_row_path().unwrap(),
            RowPath::parse("a")
        );
        assert_eq!(
            (&RowName::new("a")).try_into_row_path().unwrap(),
            RowPath::parse("a")
        );
        assert_eq!(
            problem_of("a?".try_into_row_path()),
            RowNameProblem::MarkedLink
        );
    }
}
