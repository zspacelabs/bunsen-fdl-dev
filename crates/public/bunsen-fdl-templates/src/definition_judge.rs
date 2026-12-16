//! `DefinitionJudge` and `ResolvedDefinitionValue`.

use crate::{
    ColumnContractDoc,
    ConfigValue,
    DefinitionKind,
    DocPath,
    DocProblem,
    RowContractDoc,
    SigDoc,
    ValueTypeDoc,
};

/// A definition's value or bound with its references resolved: a document
/// of one kind, as the template checks read it.
#[derive(Debug, Clone, PartialEq)]
pub enum ResolvedDefinitionValue {
    /// A sig.
    Sig(SigDoc),
    /// A value type.
    Type(ValueTypeDoc),
    /// A column contract.
    Column(ColumnContractDoc),
    /// A row contract.
    Row(RowContractDoc),
    /// A config.
    Config(ConfigValue),
}

impl ResolvedDefinitionValue {
    /// Its kind.
    pub fn kind(&self) -> DefinitionKind {
        match self {
            Self::Sig(_) => DefinitionKind::Sig,
            Self::Type(_) => DefinitionKind::Type,
            Self::Column(_) => DefinitionKind::Column,
            Self::Row(_) => DefinitionKind::Row,
            Self::Config(_) => DefinitionKind::Config,
        }
    }
}

/// The contract judgements template validity borrows: whether a value is of
/// its kind beyond its form (`doc_to_ir`'s field rules), and fit.
///
/// The contract layer implements it, so this crate names no IR type and
/// needs no contract crate. A template operation reads each value as its
/// kind first, with this crate's readers; the judge is asked only about a
/// value that read.
pub trait DefinitionJudge {
    /// The field rules `value` breaks, each a problem at or under `path`
    /// (where the value stands) with its code: `field_conflict`,
    /// `misplaced_key`, `min_above_max`, `nan_limit`, ….
    ///
    /// A value may come from a template with a slot that couldn't be filled:
    /// that part of it is missing, and a problem the judge finds at or under
    /// it is left out.
    fn check_kind(
        &self,
        value: &ResolvedDefinitionValue,
        path: &DocPath,
    ) -> Vec<DocProblem>;

    /// `value ≤ bound`: both of one kind (never a config), each of which
    /// passed [`check_kind`](Self::check_kind).
    fn fits(
        &self,
        value: &ResolvedDefinitionValue,
        bound: &ResolvedDefinitionValue,
    ) -> bool;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_resolved_value_has_its_kind() {
        assert_eq!(
            ResolvedDefinitionValue::Sig(SigDoc::Bool).kind(),
            DefinitionKind::Sig
        );
        assert_eq!(
            ResolvedDefinitionValue::Config(ConfigValue::default()).kind(),
            DefinitionKind::Config
        );
        let row = RowContractDoc {
            definitions: crate::NoDefinitions,
            undeclared: None,
            columns: None,
        };
        assert_eq!(
            ResolvedDefinitionValue::Row(row).kind(),
            DefinitionKind::Row
        );
    }
}
