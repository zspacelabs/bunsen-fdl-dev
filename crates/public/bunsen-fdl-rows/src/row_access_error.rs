//! Why a read or an edit of a row at a path was refused, by its structure.

use std::{
    error::Error,
    fmt,
};

use bunsen_fdl_base::RowPath;

/// Why a read or an edit of a [`Row`](crate::Row) at a path was
/// refused by the row's structure.
///
/// The typed cause of every structural refusal by path, so a caller and a
/// test can read which rule broke. A refusal by what a value is (a wrong
/// kind, dtype or shape, or nothing where a typed read expected a value) is a
/// [`RowValueRefusal`](bunsen_fdl_base::RowValueRefusal) instead, the shape
/// op bodies and contract satisfaction share.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RowAccessError {
    /// The path read or edited.
    pub path: RowPath,
    /// What was wrong there.
    pub problem: RowAccessProblem,
}

impl RowAccessError {
    /// A refusal at `path`.
    pub fn new(
        path: RowPath,
        problem: RowAccessProblem,
    ) -> Self {
        Self { path, problem }
    }
}

/// What a [`RowAccessError`] found at its path.
///
/// [`Absent`](Self::Absent) is a lookup's failure; every other case is a
/// rule of the row broken by the call.
#[non_exhaustive]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RowAccessProblem {
    /// No node is at the path.
    Absent,
    /// A name on the way, at `at`, holds a value, not a namespace.
    BelowValue {
        /// The path of the value on the way.
        at: RowPath,
    },
    /// A value was wanted, and a namespace is there.
    IsNamespace,
    /// A namespace was wanted, and a value is there.
    IsValue,
    /// A put onto a path that holds a node.
    Occupied,
    /// A put below a namespace that is absent.
    ParentAbsent,
    /// Two paths of one batch edit overlap.
    Overlap {
        /// The other path.
        other: RowPath,
    },
}

impl fmt::Display for RowAccessError {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        let path = &self.path;
        match &self.problem {
            RowAccessProblem::Absent => write!(f, "no node at {path}"),
            RowAccessProblem::BelowValue { at } => {
                write!(f, "no node at {path}: {at} is a value, not a namespace")
            }
            RowAccessProblem::IsNamespace => write!(f, "{path} is a namespace, not a value"),
            RowAccessProblem::IsValue => write!(f, "{path} is a value, not a namespace"),
            RowAccessProblem::Occupied => write!(f, "{path} already holds a node"),
            RowAccessProblem::ParentAbsent => {
                write!(f, "cannot put {path}: its namespace is absent")
            }
            RowAccessProblem::Overlap { other } => write!(f, "{path} overlaps {other}"),
        }
    }
}

impl Error for RowAccessError {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_display_names_the_path_and_the_rule() {
        let p = RowPath::parse("meta.host");
        let cases = [
            (RowAccessProblem::Absent, "no node at meta.host"),
            (
                RowAccessProblem::BelowValue {
                    at: RowPath::parse("meta"),
                },
                "no node at meta.host: meta is a value, not a namespace",
            ),
            (
                RowAccessProblem::IsNamespace,
                "meta.host is a namespace, not a value",
            ),
            (
                RowAccessProblem::IsValue,
                "meta.host is a value, not a namespace",
            ),
            (RowAccessProblem::Occupied, "meta.host already holds a node"),
            (
                RowAccessProblem::ParentAbsent,
                "cannot put meta.host: its namespace is absent",
            ),
            (
                RowAccessProblem::Overlap {
                    other: RowPath::parse("meta"),
                },
                "meta.host overlaps meta",
            ),
        ];
        for (problem, text) in cases {
            assert_eq!(RowAccessError::new(p.clone(), problem).to_string(), text);
        }
    }
}
