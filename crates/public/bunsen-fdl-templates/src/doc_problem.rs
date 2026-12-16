//! `DocProblem`, its codes and categories, and `DocProblems`.

use std::fmt;

use crate::{
    DocPath,
    NodeSource,
};

/// What happened, in the small set every implementation maps onto its own
/// error types: the book's Document Problems categories.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum DocProblemCategory {
    /// Something in the document is present, but not what its form or its
    /// field rules expect.
    Malformed,
    /// A name doesn't resolve.
    Absent,
    /// A stated rule between values broke.
    Constraint,
    /// A valid request fdl doesn't do yet.
    Unsupported,
}

impl DocProblemCategory {
    /// The category's `snake_case` name.
    pub fn name(self) -> &'static str {
        match self {
            Self::Malformed => "malformed",
            Self::Absent => "absent",
            Self::Constraint => "constraint",
            Self::Unsupported => "unsupported",
        }
    }
}

macro_rules! problem_codes {
    ($($(#[$doc:meta])* $variant:ident = $name:literal, $category:ident;)*) => {
        /// What case of problem a [`DocProblem`] is: the book's list of
        /// document problem codes, stable and the same in every
        /// implementation.
        ///
        /// The list is the book's whole list, so the codes a contracts crate
        /// raises (`doc_to_ir`'s field rules, validation) are here too;
        /// this crate raises those of `parse_template` and of templates, and
        /// a [`DefinitionJudge`](crate::DefinitionJudge) those of the field
        /// rules it applies.
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
        pub enum DocProblemCode {
            $($(#[$doc])* $variant,)*
        }

        impl DocProblemCode {
            /// Every code, in the book's order.
            pub const ALL: &'static [DocProblemCode] = &[$(Self::$variant,)*];

            /// The code's `snake_case` name, as documents and the corpus
            /// write it.
            pub fn name(self) -> &'static str {
                match self {
                    $(Self::$variant => $name,)*
                }
            }

            /// The code's category.
            pub fn category(self) -> DocProblemCategory {
                match self {
                    $(Self::$variant => DocProblemCategory::$category,)*
                }
            }
        }
    };
}

problem_codes! {
    /// The text isn't YAML, or an alias names no anchor.
    YamlSyntax = "yaml_syntax", Malformed;
    /// A key is written twice in one map.
    DuplicateKey = "duplicate_key", Malformed;
    /// A key is a list or a map.
    KeyNotText = "key_not_text", Malformed;
    /// A tag other than YAML 1.2's core ones.
    UnknownTag = "unknown_tag", Malformed;
    /// A core tag on a text or a node it doesn't read.
    TagMismatch = "tag_mismatch", Malformed;
    /// An alias inside the node its anchor marks.
    RecursiveAlias = "recursive_alias", Malformed;
    /// Aliases expand past the reader's limit.
    AliasLimit = "alias_limit", Constraint;
    /// An integer beyond ±(2⁵³ − 1).
    IntegerOutOfRange = "integer_out_of_range", Unsupported;
    /// A key the form doesn't have.
    UnknownKey = "unknown_key", Malformed;
    /// A key the form has, where it can't stand.
    MisplacedKey = "misplaced_key", Malformed;
    /// A value of the wrong kind for its field.
    WrongKind = "wrong_kind", Malformed;
    /// A closed choice written as a map with no key, or with more than one.
    NotOneVariant = "not_one_variant", Malformed;
    /// A variant tag, or a word of a closed list, that names no case.
    UnknownVariant = "unknown_variant", Malformed;
    /// A dtype that isn't on fdl's list.
    UnknownDtype = "unknown_dtype", Malformed;
    /// A required field is absent.
    MissingField = "missing_field", Malformed;
    /// Fields of which only one may stand, together.
    FieldConflict = "field_conflict", Malformed;
    /// A name that isn't spelled as its rule says.
    BadName = "bad_name", Malformed;
    /// A path that isn't `Name`s joined by `.`.
    BadPath = "bad_path", Malformed;
    /// A `?` where the path takes none.
    MisplacedMark = "misplaced_mark", Malformed;
    /// A namespace an out path constructs, with no entry.
    EmptyNamespace = "empty_namespace", Malformed;
    /// A label that is empty, or more than one line.
    NotOneLine = "not_one_line", Malformed;
    /// A `dkind` that isn't its dtype's kind.
    DkindMismatch = "dkind_mismatch", Constraint;
    /// A limit above its other end.
    MinAboveMax = "min_above_max", Constraint;
    /// An `f64` limit that is NaN.
    NanLimit = "nan_limit", Constraint;
    /// A tensor value's data doesn't have the shape its description states.
    ShapeMismatch = "shape_mismatch", Constraint;
    /// One path written twice.
    DuplicatePath = "duplicate_path", Constraint;
    /// `take` drops a path also dropped with other marks.
    MarkConflict = "mark_conflict", Constraint;
    /// A name listed twice in a `named` policy.
    DuplicateName = "duplicate_name", Constraint;
    /// A `tensor` or `tensor_data` of rank 0.
    RankZero = "rank_zero", Unsupported;
    /// An axis written as a name.
    NamedAxis = "named_axis", Unsupported;
    /// A reference with no definition of its name in scope.
    UnresolvedReference = "unresolved_reference", Absent;
    /// A reference whose nearest definition is of another kind than its slot
    /// takes.
    ReferenceKindMismatch = "reference_kind_mismatch", Malformed;
    /// A name defined in several groups of one block.
    DuplicateDefinition = "duplicate_definition", Constraint;
    /// A definition whose value reaches itself.
    DependsOnItself = "depends_on_itself", Constraint;
    /// A definition written as a bare value, none of its keys a record key.
    BareDefinition = "bare_definition", Malformed;
    /// A value that doesn't fit its definition's bound.
    OutsideBound = "outside_bound", Constraint;
    /// A public definition with no value, given none.
    Unbound = "unbound", Absent;
    /// A caller's value for a name that is no root definition.
    NotInInterface = "not_in_interface", Absent;
    /// A caller's value for a root definition that isn't public.
    NotPublic = "not_public", Absent;
    /// A reference inside a caller's value.
    ReferenceInCallerValue = "reference_in_caller_value", Malformed;
    /// A `$definitions` block inside a caller's value.
    DefinitionsInCallerValue = "definitions_in_caller_value", Malformed;
    /// A flow's input or output allows undeclared columns.
    OpenFlowRow = "open_flow_row", Constraint;
    /// A column the flow's output requires, which the last stage's row
    /// doesn't declare.
    OutputAbsent = "output_absent", Absent;
    /// A column the last stage's row declares, which doesn't fit the flow's
    /// output.
    OutputUnfit = "output_unfit", Constraint;
}

impl DocProblemCode {
    /// The code named `name`.
    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.iter().copied().find(|c| c.name() == name)
    }
}

impl fmt::Display for DocProblemCode {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        f.write_str(self.name())
    }
}

/// One way a document, a template or a caller's value is not one the
/// operation reads: the book's `DocumentProblem`.
///
/// What is compared across implementations is `path`, `code` and `related`;
/// `message` is this crate's own words, and `source` where the node was
/// written, when it was read from text.
#[derive(Debug, Clone, PartialEq)]
pub struct DocProblem {
    /// The node it is about.
    pub path: DocPath,
    /// What case of problem it is.
    pub code: DocProblemCode,
    /// The other places it involves, in the book's order; empty for most.
    pub related: Vec<DocPath>,
    /// What is wrong, for a reader.
    pub message: String,
    /// Where the node was written, when it was read from text.
    pub source: Option<NodeSource>,
}

impl DocProblem {
    /// A problem at `path`, with no related paths and no source.
    pub fn new(
        path: DocPath,
        code: DocProblemCode,
        message: impl Into<String>,
    ) -> Self {
        Self {
            path,
            code,
            related: vec![],
            message: message.into(),
            source: None,
        }
    }

    /// This problem, with its related paths.
    pub fn with_related(
        mut self,
        related: Vec<DocPath>,
    ) -> Self {
        self.related = related;
        self
    }

    /// This problem, located at `source`.
    pub fn with_source(
        mut self,
        source: Option<NodeSource>,
    ) -> Self {
        self.source = source;
        self
    }
}

impl fmt::Display for DocProblem {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        write!(f, "{}", self.path)?;
        if let Some(s) = self.source {
            write!(f, " ({})", s.referenced)?;
        }
        write!(f, ": {} [{}]", self.message, self.code)?;
        if !self.related.is_empty() {
            let related: Vec<String> = self.related.iter().map(|p| p.to_string()).collect();
            write!(f, " (see {})", related.join(", "))?;
        }
        Ok(())
    }
}

/// Every problem an operation found, each once. Never empty.
#[derive(Debug, Clone, PartialEq)]
pub struct DocProblems(Vec<DocProblem>);

impl DocProblems {
    /// The problems `problems`, each kept once (by path, code, related
    /// paths and message), in the order first found.
    ///
    /// # Panics
    ///
    /// If `problems` is empty: a refusal has a reason.
    pub fn new(problems: Vec<DocProblem>) -> Self {
        assert!(!problems.is_empty(), "DocProblems is never empty");
        let mut kept: Vec<DocProblem> = Vec::with_capacity(problems.len());
        for p in problems {
            let seen = kept.iter().any(|q| {
                q.path == p.path
                    && q.code == p.code
                    && q.related == p.related
                    && q.message == p.message
            });
            if !seen {
                kept.push(p);
            }
        }
        Self(kept)
    }

    /// `Ok(value)` when `problems` is empty, else every problem.
    ///
    /// # Errors
    ///
    /// `problems`, when there is one.
    pub fn check<T>(
        problems: Vec<DocProblem>,
        value: T,
    ) -> Result<T, DocProblems> {
        if problems.is_empty() {
            Ok(value)
        } else {
            Err(Self::new(problems))
        }
    }

    /// The problems, in the order found.
    pub fn problems(&self) -> &[DocProblem] {
        &self.0
    }

    /// The problems, owned.
    pub fn into_problems(self) -> Vec<DocProblem> {
        self.0
    }
}

impl fmt::Display for DocProblems {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        write!(f, "{} document problem(s)", self.0.len())?;
        for p in &self.0 {
            write!(f, "\n  {p}")?;
        }
        Ok(())
    }
}

impl std::error::Error for DocProblems {}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    #[test]
    fn a_problem_shows_its_path_code_and_related_paths() {
        let p = DocProblem::new(
            DocPath::parse("$definitions"),
            DocProblemCode::DuplicateDefinition,
            "defined twice",
        )
        .with_related(vec![DocPath::parse("$definitions.sig.a")]);
        assert_eq!(
            p.to_string(),
            "$definitions: defined twice [duplicate_definition] (see $definitions.sig.a)"
        );
        let all = DocProblems::new(vec![p.clone(), p]);
        assert_eq!(all.problems().len(), 1);
        assert!(all.to_string().starts_with("1 document problem(s)"));
        assert_eq!(DocProblems::check(vec![], 3), Ok(3));
    }

    #[test]
    #[should_panic(expected = "never empty")]
    fn doc_problems_is_never_empty() {
        let _ = DocProblems::new(vec![]);
    }

    #[test]
    fn codes_round_trip_through_their_names() {
        for c in DocProblemCode::ALL {
            assert_eq!(DocProblemCode::from_name(c.name()), Some(*c));
        }
        assert_eq!(DocProblemCode::from_name("no_such_code"), None);
        assert_eq!(DocProblemCategory::Unsupported.name(), "unsupported");
    }

    /// The codes and categories are the book's Document Problems tables,
    /// exactly: every row a code here with its category, and every code here
    /// a row.
    #[test]
    fn the_codes_are_the_books_list() {
        let page = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../../fdl-book/src/documents/problems.md");
        let text = std::fs::read_to_string(&page).unwrap();
        let mut book = vec![];
        let mut in_codes = false;
        for line in text.lines() {
            if line.starts_with("## The Codes") {
                in_codes = true;
            } else if line.starts_with("## ") {
                in_codes = false;
            }
            let cells: Vec<&str> = line.split('|').map(str::trim).collect();
            if in_codes && cells.len() > 3 && cells[1].starts_with('`') {
                book.push((cells[1].trim_matches('`').to_string(), cells[2].to_string()));
            }
        }
        let ours: Vec<(String, String)> = DocProblemCode::ALL
            .iter()
            .map(|c| (c.name().to_string(), c.category().name().to_string()))
            .collect();
        assert_eq!(ours, book);
    }
}
