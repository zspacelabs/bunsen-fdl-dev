//! Walking a row: every node, pre-order, with descent skips.

use std::convert::Infallible;

use bunsen_fdl_base::RowPath;

use crate::{
    row::{
        Row,
        RowNode,
    },
    row_value::RowValue,
};

/// What a [`RowVisitor`] tells the walk to do next.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RowWalk {
    /// Go on.
    Continue,
    /// From [`RowVisitor::enter`]: don't descend into this namespace (its
    /// `leave` is still called). Elsewhere, the same as `Continue`.
    Skip,
    /// End the walk now.
    Stop,
}

/// A visitor for [`Row::try_walk`]: called for every node of a row,
/// namespaces (empty ones too) and values, pre-order, names in order.
///
/// A list is one value: its elements are not visited. Nodes are lent for
/// the row's lifetime `'r`, so a visitor may keep them.
pub trait RowVisitor<'r> {
    /// The error a callback may end the walk with.
    type Error;

    /// Called for a namespace before its nodes.
    ///
    /// # Errors
    /// The visitor's own, which ends the walk.
    fn enter(
        &mut self,
        path: &RowPath,
        namespace: &'r Row,
    ) -> Result<RowWalk, Self::Error> {
        let _ = (path, namespace);
        Ok(RowWalk::Continue)
    }

    /// Called for a namespace after its nodes, or after `enter` skipped it.
    ///
    /// # Errors
    /// The visitor's own, which ends the walk.
    fn leave(
        &mut self,
        path: &RowPath,
        namespace: &'r Row,
    ) -> Result<RowWalk, Self::Error> {
        let _ = (path, namespace);
        Ok(RowWalk::Continue)
    }

    /// Called for a value.
    ///
    /// # Errors
    /// The visitor's own, which ends the walk.
    fn value(
        &mut self,
        path: &RowPath,
        value: &'r RowValue,
    ) -> Result<RowWalk, Self::Error>;
}

impl Row {
    /// Walks every node with `visitor`: pre-order, names in order,
    /// namespaces (empty ones too) and values.
    ///
    /// # Returns
    /// `Stop` if a callback stopped the walk, otherwise `Continue`.
    ///
    /// # Errors
    /// The first error a callback returns.
    pub fn try_walk<'r, V: RowVisitor<'r>>(
        &'r self,
        visitor: &mut V,
    ) -> Result<RowWalk, V::Error> {
        walk_level(self, None, visitor)
    }

    /// The leaf view, built on the walk: every value, with its path, in walk
    /// order.
    pub fn leaves(&self) -> Vec<(RowPath, &RowValue)> {
        struct Leaves<'r>(Vec<(RowPath, &'r RowValue)>);
        impl<'r> RowVisitor<'r> for Leaves<'r> {
            type Error = Infallible;

            fn value(
                &mut self,
                path: &RowPath,
                value: &'r RowValue,
            ) -> Result<RowWalk, Infallible> {
                self.0.push((path.clone(), value));
                Ok(RowWalk::Continue)
            }
        }
        let mut leaves = Leaves(Vec::new());
        let Ok(_) = self.try_walk(&mut leaves);
        leaves.0
    }

    /// One value for each value, by path; namespaces kept as they are, empty
    /// ones too. This is the walk that edits: moving every tensor to a
    /// device, say.
    ///
    /// # Errors
    /// The first error `f` returns; the row is consumed.
    pub fn try_map_values<E>(
        self,
        mut f: impl FnMut(&RowPath, RowValue) -> Result<RowValue, E>,
    ) -> Result<Row, E> {
        map_level(self, None, &mut f)
    }
}

fn walk_level<'r, V: RowVisitor<'r>>(
    row: &'r Row,
    prefix: Option<&RowPath>,
    visitor: &mut V,
) -> Result<RowWalk, V::Error> {
    for (name, node) in row.iter() {
        let path = match prefix {
            None => RowPath::from_name(name.clone()),
            Some(prefix) => prefix.child(name),
        };
        match node {
            RowNode::Value(value) => {
                if visitor.value(&path, value)? == RowWalk::Stop {
                    return Ok(RowWalk::Stop);
                }
            }
            RowNode::Namespace(inner) => {
                match visitor.enter(&path, inner)? {
                    RowWalk::Stop => return Ok(RowWalk::Stop),
                    RowWalk::Skip => {}
                    RowWalk::Continue => {
                        if walk_level(inner, Some(&path), visitor)? == RowWalk::Stop {
                            return Ok(RowWalk::Stop);
                        }
                    }
                }
                if visitor.leave(&path, inner)? == RowWalk::Stop {
                    return Ok(RowWalk::Stop);
                }
            }
        }
    }
    Ok(RowWalk::Continue)
}

fn map_level<E>(
    row: Row,
    prefix: Option<&RowPath>,
    f: &mut impl FnMut(&RowPath, RowValue) -> Result<RowValue, E>,
) -> Result<Row, E> {
    let mut out = Row::new();
    for (name, node) in row.into_nodes() {
        let path = match prefix {
            None => RowPath::from_name(name.clone()),
            Some(prefix) => prefix.child(&name),
        };
        let node = match node {
            RowNode::Value(value) => RowNode::Value(f(&path, value)?),
            RowNode::Namespace(inner) => RowNode::Namespace(map_level(inner, Some(&path), f)?),
        };
        out.bind(&RowPath::from_name(name), node);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        row::tests::sample_row,
        row_value::RowList,
    };

    /// Records every callback as text.
    struct Trace {
        events: Vec<String>,
        skip: Option<&'static str>,
        stop: Option<&'static str>,
    }

    impl Trace {
        fn new() -> Self {
            Self {
                events: vec![],
                skip: None,
                stop: None,
            }
        }

        fn control(
            &self,
            path: &RowPath,
        ) -> RowWalk {
            let path = path.to_string();
            if self.stop == Some(path.as_str()) {
                RowWalk::Stop
            } else if self.skip == Some(path.as_str()) {
                RowWalk::Skip
            } else {
                RowWalk::Continue
            }
        }
    }

    impl RowVisitor<'_> for Trace {
        type Error = String;

        fn enter(
            &mut self,
            path: &RowPath,
            _: &Row,
        ) -> Result<RowWalk, String> {
            self.events.push(format!("enter {path}"));
            Ok(self.control(path))
        }

        fn leave(
            &mut self,
            path: &RowPath,
            _: &Row,
        ) -> Result<RowWalk, String> {
            self.events.push(format!("leave {path}"));
            Ok(RowWalk::Continue)
        }

        fn value(
            &mut self,
            path: &RowPath,
            _: &RowValue,
        ) -> Result<RowWalk, String> {
            self.events.push(format!("value {path}"));
            if path.to_string() == "fail" {
                return Err("failed".into());
            }
            Ok(self.control(path))
        }
    }

    #[test]
    fn test_walk_visits_empty_namespaces() {
        let mut trace = Trace::new();
        assert_eq!(sample_row().try_walk(&mut trace), Ok(RowWalk::Continue));
        assert_eq!(
            trace.events,
            [
                "value level",
                "enter meta",
                "enter meta.empty",
                "leave meta.empty",
                "value meta.host",
                "value meta.run_id",
                "leave meta",
                "value seed",
            ]
        );
    }

    #[test]
    fn test_walk_skip_does_not_descend() {
        let mut trace = Trace::new();
        trace.skip = Some("meta");
        sample_row().try_walk(&mut trace).unwrap();
        assert_eq!(
            trace.events,
            ["value level", "enter meta", "leave meta", "value seed"]
        );
    }

    #[test]
    fn test_walk_stop_ends_early() {
        let mut trace = Trace::new();
        trace.stop = Some("meta.host");
        assert_eq!(sample_row().try_walk(&mut trace), Ok(RowWalk::Stop));
        assert_eq!(trace.events.last().unwrap(), "value meta.host");
        assert_eq!(trace.events.len(), 5);

        let mut row = sample_row();
        row.try_put("fail", 1u64).unwrap();
        assert_eq!(row.try_walk(&mut Trace::new()), Err("failed".to_string()));
    }

    #[test]
    fn test_leaves_treats_a_list_as_one_value() {
        let mut row = sample_row();
        let mut record = Row::new();
        record.try_put("x", 1u64).unwrap();
        row.try_put(
            "items",
            RowValue::List(RowList::new(vec![
                RowNode::Value(RowValue::U64(1)),
                RowNode::Namespace(record),
            ])),
        )
        .unwrap();
        let leaves: Vec<String> = row.leaves().iter().map(|(p, _)| p.to_string()).collect();
        assert_eq!(
            leaves,
            ["items", "level", "meta.host", "meta.run_id", "seed"]
        );
        let (_, items) = &row.leaves()[0];
        assert!(items.is_ident(row.try_value("items").unwrap()));
    }

    #[test]
    fn test_map_values_keeps_namespaces() {
        let row = sample_row();
        let mapped = row
            .clone()
            .try_map_values(|path, value| -> Result<RowValue, ()> {
                Ok(match value {
                    RowValue::U64(v) => RowValue::U64(v + 1),
                    _ if path.to_string() == "meta.host" => RowValue::from("mapped"),
                    other => other,
                })
            })
            .unwrap();
        assert_eq!(mapped.try_read::<u64>("seed").unwrap(), 8);
        assert_eq!(mapped.try_read::<String>("meta.host").unwrap(), "mapped");
        assert!(
            mapped
                .try_value("meta.run_id")
                .unwrap()
                .is_ident(row.try_value("meta.run_id").unwrap())
        );
        assert!(mapped.try_namespace("meta.empty").unwrap().is_empty());

        let failed = row.try_map_values(|path, value| {
            if path.to_string() == "seed" {
                Err(path.clone())
            } else {
                Ok(value)
            }
        });
        assert_eq!(failed.unwrap_err(), RowPath::parse("seed"));
    }
}
