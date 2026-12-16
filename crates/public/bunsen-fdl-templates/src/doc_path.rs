//! `DocPath`.

use std::fmt;

/// A path into a document, as the book writes one: its keys joined by `.`,
/// list items as `[i]` (`stages[0].op.config`).
///
/// The empty path is the document itself, and displays as `(root)`. A key is
/// joined as it is written, so a path is for reporting and for lookup by
/// equality, not for taking apart. Paths outside the template's text start
/// at a root of their own: `$values.<name>` for a caller's value,
/// `$env[d].<name>` for an environment's entry.
#[derive(Debug, Clone, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct DocPath(String);

impl DocPath {
    /// The document itself.
    pub fn root() -> Self {
        Self::default()
    }

    /// The path written as `text`, as its `Display` shows it; `(root)` and
    /// the empty text are the root.
    pub fn parse(text: &str) -> Self {
        if text == "(root)" {
            Self::root()
        } else {
            Self(text.to_string())
        }
    }

    /// This path, then `key`.
    pub fn key(
        &self,
        key: &str,
    ) -> Self {
        if self.0.is_empty() {
            Self(key.to_string())
        } else {
            Self(format!("{}.{key}", self.0))
        }
    }

    /// This path, then list item `i`.
    pub fn index(
        &self,
        i: usize,
    ) -> Self {
        Self(format!("{}[{i}]", self.0))
    }

    /// The path's text; empty for the root.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Whether this is the document itself.
    pub fn is_root(&self) -> bool {
        self.0.is_empty()
    }

    /// Whether this path is `at`, or a path below it.
    pub fn is_within(
        &self,
        at: &DocPath,
    ) -> bool {
        if at.is_root() {
            return true;
        }
        match self.0.strip_prefix(at.as_str()) {
            Some(rest) => rest.is_empty() || rest.starts_with('.') || rest.starts_with('['),
            None => false,
        }
    }
}

impl fmt::Display for DocPath {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        if self.0.is_empty() {
            f.write_str("(root)")
        } else {
            f.write_str(&self.0)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_join_with_dots_and_items_with_brackets() {
        let p = DocPath::root()
            .key("stages")
            .index(0)
            .key("op")
            .key("config");
        assert_eq!(p.to_string(), "stages[0].op.config");
        assert_eq!(DocPath::root().to_string(), "(root)");
        assert_eq!(DocPath::root().index(2).to_string(), "[2]");
        assert_eq!(DocPath::parse("(root)"), DocPath::root());
        assert_eq!(DocPath::parse("a.b"), DocPath::root().key("a").key("b"));
        assert!(DocPath::root().is_root());
    }

    #[test]
    fn a_path_is_within_itself_and_its_ancestors_only() {
        let at = DocPath::parse("a.b");
        assert!(DocPath::parse("a.b").is_within(&at));
        assert!(DocPath::parse("a.b.c").is_within(&at));
        assert!(DocPath::parse("a.b[0]").is_within(&at));
        assert!(!DocPath::parse("a.bc").is_within(&at));
        assert!(!DocPath::parse("a").is_within(&at));
        assert!(DocPath::parse("a").is_within(&DocPath::root()));
    }
}
