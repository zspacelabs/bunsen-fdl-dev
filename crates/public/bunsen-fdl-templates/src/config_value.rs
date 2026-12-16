//! `ConfigValue`.

use bunsen_fdl_base::ValueNode;
use indexmap::IndexMap;

use crate::DocNode;

/// A check's or a process's parameters: a map of [`ValueNode`]s, never a bare
/// value or a list.
///
/// Its equality is `ValueNode` Equality on the map: key order plays no part.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ConfigValue(pub IndexMap<String, ValueNode>);

impl ConfigValue {
    /// The config as a [`DocNode`] tree, in its keys' order, every number a
    /// float.
    pub fn to_doc_node(&self) -> DocNode {
        DocNode::map(
            self.0
                .iter()
                .map(|(k, v)| (k.clone(), DocNode::from_value_node(v))),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        DocPath,
        DocReader,
        read_yaml_tree,
    };

    #[test]
    fn a_config_round_trips_through_its_tree() {
        assert_eq!(ConfigValue::default().to_doc_node(), DocNode::map([]));
        let doc = read_yaml_tree("{sigma: 1.5, n: 2, k: [.nan, x], m: {a: null}}").unwrap();
        let mut r = DocReader::new();
        let c = r.config(&doc, &DocPath::root()).unwrap();
        let back = r.config(&c.to_doc_node(), &DocPath::root()).unwrap();
        assert_eq!(c, back);
        assert!(r.problems().is_empty());
    }
}
