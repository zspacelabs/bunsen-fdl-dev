//! `SourceMap`.

use std::collections::HashMap;

use crate::{
    DocNode,
    DocNodeValue,
    DocPath,
    NodeSource,
};

/// Where each node of a document was written, by its [`DocPath`].
///
/// Typed documents carry no positions, so their equality stays plain; a
/// problem found by path is located through the source map of the text it
/// was read from.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SourceMap(HashMap<DocPath, NodeSource>);

impl SourceMap {
    /// The positions of every node of `root` that has one.
    pub fn of(root: &DocNode) -> Self {
        fn walk(
            node: &DocNode,
            path: DocPath,
            map: &mut HashMap<DocPath, NodeSource>,
        ) {
            if let Some(s) = node.source {
                map.insert(path.clone(), s);
            }
            match &node.value {
                DocNodeValue::List(items) => {
                    for (i, x) in items.iter().enumerate() {
                        walk(x, path.index(i), map);
                    }
                }
                DocNodeValue::Map(entries) => {
                    for (k, v) in entries {
                        walk(v, path.key(&k.name), map);
                    }
                }
                _ => {}
            }
        }
        let mut map = HashMap::new();
        walk(root, DocPath::root(), &mut map);
        Self(map)
    }

    /// Where the node at `path` was written, if it was.
    pub fn get(
        &self,
        path: &DocPath,
    ) -> Option<NodeSource> {
        self.0.get(path).copied()
    }

    /// Where the node at `path`, or else its nearest written ancestor, was
    /// written. A path through a reference's name (`….$ref`) or a caller's
    /// value names no node of the text; its ancestor is the nearest place.
    pub fn nearest(
        &self,
        path: &DocPath,
    ) -> Option<NodeSource> {
        let mut text = path.as_str();
        loop {
            if let Some(s) = self.0.get(&DocPath::parse(text)) {
                return Some(*s);
            }
            if text.is_empty() {
                return None;
            }
            let cut = text.rfind(['.', '[']).unwrap_or(0);
            text = &text[..cut];
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::read_yaml_tree;

    #[test]
    fn a_path_finds_its_node_or_its_nearest_ancestor() {
        let doc = read_yaml_tree("a:\n  - {b: 1}\n").unwrap();
        let map = SourceMap::of(&doc);
        let b = DocPath::root().key("a").index(0).key("b");
        assert_eq!(map.get(&b).unwrap().referenced.line, 2);
        let below = b.key("c").key("$ref");
        assert_eq!(map.get(&below), None);
        assert_eq!(map.nearest(&below), map.get(&b));
        assert!(map.nearest(&DocPath::root().key("zzz")).is_some());
        assert_eq!(SourceMap::of(&DocNode::null()).nearest(&b), None);
    }
}
