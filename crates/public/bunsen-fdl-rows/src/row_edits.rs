//! Batch edits: pick, place (put and project), keep and release.

use std::collections::BTreeMap;

use bunsen::errors::BunsenResult;
use bunsen_fdl_base::{
    RowName,
    RowPath,
};

use crate::{
    errors,
    row::{
        Row,
        RowNode,
    },
    row_access_error::RowAccessProblem,
};

/// How a [`RowPick`] takes its source.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RowPickMode {
    /// The source stays: the picked row holds another handle on its value.
    Share,
    /// The source leaves the row.
    Move,
}

/// `target ← source`, with how the source is taken: one pair of
/// [`Row::try_pick`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RowPick {
    /// The path in the picked row.
    pub target: RowPath,
    /// The path read.
    pub source: RowPath,
    /// Whether the source stays.
    pub mode: RowPickMode,
}

impl RowPick {
    /// `target ← source`, shared.
    pub fn share(
        target: RowPath,
        source: RowPath,
    ) -> Self {
        Self {
            target,
            source,
            mode: RowPickMode::Share,
        }
    }

    /// `target ← source`, moved.
    pub fn take(
        target: RowPath,
        source: RowPath,
    ) -> Self {
        Self {
            target,
            source,
            mode: RowPickMode::Move,
        }
    }
}

/// `target ← source`, where the source moves: one pair of [`Row::try_place`]
/// and its wrappers.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RowBind {
    /// The path bound.
    pub target: RowPath,
    /// The path read.
    pub source: RowPath,
}

impl RowBind {
    /// `target ← source`.
    pub fn new(
        target: RowPath,
        source: RowPath,
    ) -> Self {
        Self { target, source }
    }
}

/// Where [`Row::try_place`] reads its binds' sources.
#[derive(Debug)]
pub enum RowPlaceSource {
    /// From another row, consumed: an op's output row (`put_T`). What no
    /// bind reads is returned as [`RowPlaceOutcome::discarded`].
    Row(Row),
    /// From the row placed into: every source moves out of it before any
    /// target is bound (`Project`).
    Moved,
}

/// What [`Row::try_place`] does where a target's namespace is absent: absent
/// from the row, or removed by the same edit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RowAbsentParentPolicy {
    /// Refuse the edit (`ParentAbsent`): a namespace is created only by
    /// putting it whole.
    Refuse,
    /// Create each absent namespace above the target, empty: the namespace a
    /// contract states as present (`Always`) and closed. It is created even
    /// where the source is absent.
    Create,
}

/// What [`Row::try_place`] does with a node already at a target that no
/// remove of the edit removes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RowOccupiedTargetPolicy {
    /// Refuse the edit (`Occupied`).
    Refuse,
    /// Release the node: it leaves the row, and is returned in
    /// [`RowPlaceOutcome::released`] under its path.
    Release,
}

/// The policy of one [`Row::try_place`]: what to do at the places where the
/// edits differ.
///
/// Whatever the policy, a target below a value that stays in the row is
/// refused (`BelowValue`), two targets or two removes that overlap are
/// refused (`Overlap`), and a target whose source is absent is left absent:
/// what it held, if a remove or [`Release`](RowOccupiedTargetPolicy::Release)
/// took it, is released and nothing takes its place.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RowPlacePolicy {
    /// Where a target's namespace is absent.
    pub absent_parent: RowAbsentParentPolicy,
    /// Where a target holds a node no remove removes.
    pub occupied_target: RowOccupiedTargetPolicy,
}

impl RowPlacePolicy {
    /// `Project`'s ([`Row::try_project`]): create absent namespaces, and
    /// release what a target held.
    pub const PROJECT: Self = Self {
        absent_parent: RowAbsentParentPolicy::Create,
        occupied_target: RowOccupiedTargetPolicy::Release,
    };
    /// `put_T`'s ([`Row::try_put_binds`]): refuse an absent namespace, and
    /// refuse an occupied target.
    pub const PUT: Self = Self {
        absent_parent: RowAbsentParentPolicy::Refuse,
        occupied_target: RowOccupiedTargetPolicy::Refuse,
    };
}

/// What [`Row::try_place`] took out of play.
#[derive(Debug, Default)]
pub struct RowPlaceOutcome {
    /// What the removes held, and what released targets held, under their
    /// paths.
    pub released: Row,
    /// What is left of a [`RowPlaceSource::Row`]: outputs no bind read.
    /// Empty for [`RowPlaceSource::Moved`].
    pub discarded: Row,
}

/// What a [`RowKeepShape`] keeps of one name.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RowKeep {
    /// The node, whole: for an open namespace, every name in it, declared or
    /// not.
    Whole,
    /// A namespace kept to the names of the shape (a closed namespace); a
    /// value, whole.
    Only(RowKeepShape),
}

/// A tree of names to keep: the argument of [`Row::keep`].
///
/// Built node by node, as a contracts crate translates a yields contract
/// (`exit`): each name kept [`whole`](Self::whole) (a value, or an open
/// namespace) or kept [`only`](Self::only) to a shape of its own (a closed
/// namespace). [`from_paths`](Self::from_paths) is a shortcut for a shape
/// with no open namespace. A restriction to names is one level of
/// [`RowKeep::Whole`].
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RowKeepShape {
    names: BTreeMap<RowName, RowKeep>,
}

impl RowKeepShape {
    /// A shape that keeps nothing.
    pub fn new() -> Self {
        Self::default()
    }

    /// This shape, keeping `name` whole.
    pub fn whole(
        mut self,
        name: RowName,
    ) -> Self {
        self.insert(name, RowKeep::Whole);
        self
    }

    /// This shape, keeping `name` only to `shape`: a closed namespace.
    pub fn only(
        mut self,
        name: RowName,
        shape: RowKeepShape,
    ) -> Self {
        self.insert(name, RowKeep::Only(shape));
        self
    }

    /// A shape that keeps each of `names` whole.
    pub fn whole_names(names: impl IntoIterator<Item = RowName>) -> Self {
        Self {
            names: names.into_iter().map(|n| (n, RowKeep::Whole)).collect(),
        }
    }

    /// A shape that keeps each of `paths` whole, and the namespaces above
    /// them only to what is kept below: a shortcut for a shape with no open
    /// namespace.
    ///
    /// A path under one kept whole adds nothing, in any order.
    pub fn from_paths<'a>(paths: impl IntoIterator<Item = &'a RowPath>) -> Self {
        let mut shape = Self::new();
        for path in paths {
            shape.insert_path(path.names());
        }
        shape
    }

    fn insert_path(
        &mut self,
        names: &[RowName],
    ) {
        let (first, rest) = names.split_first().expect("never empty");
        if rest.is_empty() {
            self.names.insert(first.clone(), RowKeep::Whole);
            return;
        }
        let entry = self
            .names
            .entry(first.clone())
            .or_insert_with(|| RowKeep::Only(RowKeepShape::new()));
        if let RowKeep::Only(inner) = entry {
            inner.insert_path(rest);
        }
    }

    /// Keeps `name` as `keep`, replacing what the shape held for it.
    pub fn insert(
        &mut self,
        name: RowName,
        keep: RowKeep,
    ) {
        self.names.insert(name, keep);
    }

    /// What the shape keeps of `name`.
    pub fn get(
        &self,
        name: &RowName,
    ) -> Option<&RowKeep> {
        self.names.get(name)
    }

    /// The names kept, and how, in order.
    pub fn iter(&self) -> impl Iterator<Item = (&RowName, &RowKeep)> {
        self.names.iter()
    }
}

impl Row {
    /// `{ target ↦ self(source) }`: a new row, by pairs (`get_T`), from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// The namespaces above each target are constructed, present even where
    /// the source is absent; a target whose source is absent is left absent.
    /// Every source is read from `self` as it was: a `Move` source leaves
    /// `self` after all reads, so one source under two targets is one value.
    ///
    /// # Errors
    /// `Illegal` (`Overlap`, with a
    /// [`RowAccessError`](crate::RowAccessError) cause)
    /// when two targets overlap. On an error, `self` is unchanged.
    pub fn try_pick(
        &mut self,
        picks: &[RowPick],
    ) -> BunsenResult<Row> {
        check_disjoint(picks.iter().map(|p| &p.target))?;
        let sources: Vec<(&RowPath, RowPickMode)> =
            picks.iter().map(|p| (&p.source, p.mode)).collect();
        let nodes = take_sources(self, &sources);
        let mut picked = Row::new();
        for (pick, node) in picks.iter().zip(nodes) {
            construct_above(&mut picked, &pick.target);
            if let Some(node) = node {
                picked.bind(&pick.target, node);
            }
        }
        Ok(picked)
    }

    /// The one placing edit: removes `removes`, and binds each target to its
    /// source, read from `source`; one simultaneous function, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// Sources are read first ([`RowPlaceSource::Moved`] moves them out of
    /// `self`), then the removes act, then each target is bound, where
    /// `policy` says what to do with an absent namespace above a target and
    /// with a node already at a target. No edit sees another's: any order of
    /// the same removes and binds gives the same row. A remove of an absent
    /// path removes nothing. A target whose source is absent is left absent
    /// (an update from an absent output only releases the old value).
    /// [`try_put_binds`](Self::try_put_binds) and
    /// [`try_project`](Self::try_project) are this edit with fixed
    /// policies.
    ///
    /// # Returns
    /// What left `self`, and what is left of a source row.
    ///
    /// # Errors
    /// `Illegal`, with a
    /// [`RowAccessError`](crate::RowAccessError) cause, and
    /// `self` unchanged (a source row is consumed):
    /// - `Overlap`: two targets overlap, or two removes do;
    /// - `BelowValue`: a name above a target holds a value that stays;
    /// - `ParentAbsent`: under [`RowAbsentParentPolicy::Refuse`], a target's
    ///   namespace is absent, or removed or moved by this edit;
    /// - `Occupied`: under [`RowOccupiedTargetPolicy::Refuse`], a target holds
    ///   a node that no remove removes.
    pub fn try_place(
        &mut self,
        removes: &[RowPath],
        binds: &[RowBind],
        source: RowPlaceSource,
        policy: &RowPlacePolicy,
    ) -> BunsenResult<RowPlaceOutcome> {
        check_disjoint(binds.iter().map(|b| &b.target))?;
        check_disjoint(removes.iter())?;
        let moved = matches!(source, RowPlaceSource::Moved);
        let gone = |q: &RowPath| {
            removes.iter().any(|r| r.contains(q))
                || (moved && binds.iter().any(|b| b.source.contains(q)))
        };
        for bind in binds {
            self.check_place(&bind.target, &gone, policy)?;
        }

        let sources: Vec<(&RowPath, RowPickMode)> = binds
            .iter()
            .map(|b| (&b.source, RowPickMode::Move))
            .collect();
        let (nodes, discarded) = match source {
            RowPlaceSource::Row(mut from) => (take_sources(&mut from, &sources), from),
            RowPlaceSource::Moved => (take_sources(self, &sources), Row::new()),
        };
        let mut released = Row::new();
        for path in removes {
            if let Some(node) = self.remove(path) {
                released.bind(path, node);
            }
        }
        for (bind, node) in binds.iter().zip(nodes) {
            let target = &bind.target;
            if policy.occupied_target == RowOccupiedTargetPolicy::Release
                && let Some(old) = self.remove(target)
            {
                released.bind(target, old);
            }
            if policy.absent_parent == RowAbsentParentPolicy::Create {
                construct_above(self, target);
            }
            if let Some(node) = node {
                self.bind(target, node);
            }
        }
        Ok(RowPlaceOutcome {
            released,
            discarded,
        })
    }

    /// `Ok` when `target` can be bound under `policy`, once the paths `gone`
    /// holds have left.
    fn check_place(
        &self,
        target: &RowPath,
        gone: &impl Fn(&RowPath) -> bool,
        policy: &RowPlacePolicy,
    ) -> BunsenResult<()> {
        let names = target.names();
        for i in 1..names.len() {
            let above = RowPath::try_from_names(names[..i].to_vec()).expect("never empty");
            match self.get(&above) {
                Some(RowNode::Namespace(_)) if !gone(&above) => continue,
                Some(RowNode::Value(_)) if !gone(&above) => {
                    return Err(errors::access(
                        target,
                        RowAccessProblem::BelowValue { at: above },
                    ));
                }
                // Absent, or leaving: every namespace from here down is absent.
                _ => match policy.absent_parent {
                    RowAbsentParentPolicy::Refuse => {
                        return Err(errors::access(target, RowAccessProblem::ParentAbsent));
                    }
                    RowAbsentParentPolicy::Create => return Ok(()),
                },
            }
        }
        if policy.occupied_target == RowOccupiedTargetPolicy::Refuse
            && self.contains(target)
            && !gone(target)
        {
            return Err(errors::access(target, RowAccessProblem::Occupied));
        }
        Ok(())
    }

    /// `(self − removes) ⊎ { target ↦ from(source) }`: `put_T`, with
    /// `removes = drop ∪ dom(update)` and `binds = write ∪ update`; from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// [`try_place`](Self::try_place) from `from` under
    /// [`RowPlacePolicy::PUT`]: a target's namespace must be present after
    /// the removes, and a target vacant or removed.
    ///
    /// # Returns
    /// What the removes held, and what is left of `from`.
    ///
    /// # Errors
    /// As `try_place`.
    pub fn try_put_binds(
        &mut self,
        removes: &[RowPath],
        binds: &[RowBind],
        from: Row,
    ) -> BunsenResult<RowPlaceOutcome> {
        self.try_place(
            removes,
            binds,
            RowPlaceSource::Row(from),
            &RowPlacePolicy::PUT,
        )
    }

    /// `Project(K)`, in place, by pairs `out ← outer`, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// [`try_place`](Self::try_place) with every source moved out of `self`,
    /// under [`RowPlacePolicy::PROJECT`]: the namespaces above an out path
    /// are constructed where absent (even where its source is absent), and
    /// what an out path held is released. Without `carry`, everything else
    /// is released too (every name of `self` is a remove); with `carry`, it
    /// is carried.
    ///
    /// # Returns
    /// What was released.
    ///
    /// # Errors
    /// As `try_place`: `Overlap` when two targets overlap; `BelowValue`, with
    /// `carry`, when a name above a target holds a value that is not moved
    /// out.
    pub fn try_project(
        &mut self,
        binds: &[RowBind],
        carry: bool,
    ) -> BunsenResult<Row> {
        let removes: Vec<RowPath> = if carry {
            Vec::new()
        } else {
            self.names().cloned().map(RowPath::from_name).collect()
        };
        let outcome = self.try_place(
            &removes,
            binds,
            RowPlaceSource::Moved,
            &RowPlacePolicy::PROJECT,
        )?;
        Ok(outcome.released)
    }

    /// `keep(self, shape)`, in place: the names `shape` names, each kept
    /// whole or kept to the names below it (`exit`; with a one-level shape,
    /// the restriction `r ↾ R`).
    ///
    /// # Returns
    /// What was released, under its paths: every node the shape does not
    /// keep, empty namespaces too.
    pub fn keep(
        &mut self,
        shape: &RowKeepShape,
    ) -> Row {
        let mut released = Row::new();
        for (name, node) in std::mem::take(self).into_nodes() {
            let path = RowPath::from_name(name.clone());
            match (shape.get(&name), node) {
                (None, node) => {
                    released.bind(&path, node);
                }
                (Some(RowKeep::Only(inner)), RowNode::Namespace(mut row)) => {
                    let gone = row.keep(inner);
                    if !gone.is_empty() {
                        released.bind(&path, RowNode::Namespace(gone));
                    }
                    self.bind(&path, RowNode::Namespace(row));
                }
                (Some(_), node) => {
                    self.bind(&path, node);
                }
            }
        }
        released
    }

    /// Removes the nodes at `paths`, all at once: the release of a run's
    /// plan, from a [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    /// An absent path removes nothing.
    ///
    /// # Returns
    /// What was removed, under its paths.
    ///
    /// # Errors
    /// `Illegal` (`Overlap`) when two paths overlap; `self` is unchanged.
    pub fn try_release_paths(
        &mut self,
        paths: &[RowPath],
    ) -> BunsenResult<Row> {
        check_disjoint(paths.iter())?;
        let mut released = Row::new();
        for path in paths {
            if let Some(node) = self.remove(path) {
                released.bind(path, node);
            }
        }
        Ok(released)
    }
}

/// `Ok` when no two of `paths` overlap.
fn check_disjoint<'a>(paths: impl Iterator<Item = &'a RowPath>) -> BunsenResult<()> {
    let mut sorted: Vec<&RowPath> = paths.collect();
    sorted.sort();
    // Sorted, a path is followed by the paths it contains, so an overlap is
    // between neighbours.
    for pair in sorted.windows(2) {
        if pair[0].overlaps(pair[1]) {
            return Err(errors::access(
                pair[1],
                RowAccessProblem::Overlap {
                    other: pair[0].clone(),
                },
            ));
        }
    }
    Ok(())
}

/// Constructs the absent namespaces above `path` in `row`.
fn construct_above(
    row: &mut Row,
    path: &RowPath,
) {
    let names = path.names();
    for i in 1..names.len() {
        let above = RowPath::try_from_names(names[..i].to_vec()).expect("never empty");
        if !row.contains(&above) {
            row.bind(&above, RowNode::Namespace(Row::new()));
        }
    }
}

/// The node at each source, read from `row` as it was; `Move` sources then
/// leave `row`. A source no other overlaps is moved out directly, so its
/// handle is never doubled; one that overlaps another is cloned, and
/// removed after every read.
fn take_sources(
    row: &mut Row,
    sources: &[(&RowPath, RowPickMode)],
) -> Vec<Option<RowNode>> {
    let contested: Vec<bool> = sources
        .iter()
        .enumerate()
        .map(|(i, (p, _))| {
            sources
                .iter()
                .enumerate()
                .any(|(j, (q, _))| i != j && p.overlaps(q))
        })
        .collect();
    let direct = |i: usize| sources[i].1 == RowPickMode::Move && !contested[i];
    let mut nodes: Vec<Option<RowNode>> = (0..sources.len())
        .map(|i| {
            if direct(i) {
                None
            } else {
                row.get(sources[i].0).cloned()
            }
        })
        .collect();
    for (i, (path, mode)) in sources.iter().enumerate() {
        if direct(i) {
            nodes[i] = row.remove(path);
        } else if *mode == RowPickMode::Move {
            row.remove(path);
        }
    }
    nodes
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use bunsen::{
        public::burn::{
            Tensor,
            tensor::Float,
        },
        support::testing::cpu_device,
    };

    use super::*;
    use crate::{
        row::tests::{
            refused,
            sample_row,
        },
        row_value::RowValue,
    };

    fn p(text: &str) -> RowPath {
        RowPath::parse(text)
    }

    fn share(
        target: &str,
        source: &str,
    ) -> RowPick {
        RowPick::share(p(target), p(source))
    }

    fn take(
        target: &str,
        source: &str,
    ) -> RowPick {
        RowPick::take(p(target), p(source))
    }

    fn bind(
        target: &str,
        source: &str,
    ) -> RowBind {
        RowBind::new(p(target), p(source))
    }

    fn paths(row: &Row) -> Vec<String> {
        row.leaves().iter().map(|(p, _)| p.to_string()).collect()
    }

    /// `{a: {b: {c: 1}, d: 2}, e: 3}`.
    fn deep_row() -> Row {
        let mut row = Row::new();
        row.try_put("a", Row::new()).unwrap();
        row.try_put("a.b", Row::new()).unwrap();
        row.try_put("a.b.c", 1u64).unwrap();
        row.try_put("a.d", 2u64).unwrap();
        row.try_put("e", 3u64).unwrap();
        row
    }

    /// `(select, removes, binds)` of a lens: `select` one-to-one,
    /// `update = select⁻¹`, no write, no drop.
    fn lens(pairs: &[(&str, &str)]) -> (Vec<RowPick>, Vec<RowPath>, Vec<RowBind>) {
        let select = pairs.iter().map(|(h, o)| share(h, o)).collect();
        let removes = pairs.iter().map(|(_, o)| p(o)).collect();
        let binds = pairs.iter().map(|(h, o)| bind(o, h)).collect();
        (select, removes, binds)
    }

    fn get_t(
        r: &Row,
        select: &[RowPick],
    ) -> Row {
        r.clone().try_pick(select).unwrap()
    }

    fn put_t(
        r: &Row,
        removes: &[RowPath],
        binds: &[RowBind],
        y: Row,
    ) -> Row {
        let mut r = r.clone();
        r.try_put_binds(removes, binds, y).unwrap();
        r
    }

    /// An op row of fresh values at `ops`' paths, namespaces constructed.
    fn fresh_op_row(ops: &[&str]) -> Row {
        let mut y = Row::new();
        for (i, h) in ops.iter().enumerate() {
            construct_above(&mut y, &p(h));
            y.try_put(*h, format!("fresh{i}")).unwrap();
        }
        y
    }

    const LENSES: [&[(&str, &str)]; 2] = [&[("v", "e")], &[("x.v", "a.b.c"), ("w", "a.d")]];

    #[test]
    fn test_get_put_restores_the_row() {
        for pairs in LENSES {
            let r = deep_row();
            let (select, removes, binds) = lens(pairs);
            let back = put_t(&r, &removes, &binds, get_t(&r, &select));
            assert!(back.is_ident(&r), "{pairs:?}: {back:?}");
        }
    }

    #[test]
    fn test_put_get_gives_back_the_op_row() {
        for pairs in LENSES {
            let r = deep_row();
            let (select, removes, binds) = lens(pairs);
            let ops: Vec<&str> = pairs.iter().map(|(h, _)| *h).collect();
            let mut y = fresh_op_row(&ops);
            y.try_put("extra", 9u64).unwrap();
            let got = get_t(&put_t(&r, &removes, &binds, y.clone()), &select);
            let op_paths: Vec<RowPath> = ops.iter().map(|h| p(h)).collect();
            let mut restricted = y;
            restricted.keep(&RowKeepShape::from_paths(&op_paths));
            assert!(got.is_ident(&restricted), "{pairs:?}: {got:?}");
        }
    }

    #[test]
    fn test_put_put_keeps_the_last() {
        for pairs in LENSES {
            let r = deep_row();
            let (_, removes, binds) = lens(pairs);
            let ops: Vec<&str> = pairs.iter().map(|(h, _)| *h).collect();
            let y = fresh_op_row(&ops);
            let y2 = fresh_op_row(&ops);
            let twice = put_t(
                &put_t(&r, &removes, &binds, y),
                &removes,
                &binds,
                y2.clone(),
            );
            let once = put_t(&r, &removes, &binds, y2);
            assert!(twice.is_ident(&once), "{pairs:?}");
        }
    }

    #[test]
    fn test_pick_constructs_namespaces_above_targets() {
        let mut r = deep_row();
        let x = r.try_pick(&[share("n.m.v", "e")]).unwrap();
        assert!(
            x.try_value("n.m.v")
                .unwrap()
                .is_ident(r.try_value("e").unwrap())
        );
    }

    #[test]
    fn test_pick_of_an_absent_source_leaves_the_target_absent() {
        let mut r = deep_row();
        let x = r
            .try_pick(&[share("n.v", "missing"), share("w", "e.below")])
            .unwrap();
        assert!(x.try_namespace("n").unwrap().is_empty());
        assert!(!x.contains(&p("n.v")));
        assert!(!x.contains(&p("w")));
    }

    #[test]
    fn test_pick_share_keeps_the_source_and_move_removes_it() {
        let mut r = deep_row();
        let e = r.try_value("e").unwrap().clone();
        let x = r.try_pick(&[share("s", "e"), take("t", "a.d")]).unwrap();
        assert!(x.try_value("s").unwrap().is_ident(&e));
        assert!(r.try_value("e").unwrap().is_ident(&e));
        assert_eq!(x.try_read::<u64>("t").unwrap(), 2);
        assert!(!r.contains(&p("a.d")));
        // The namespace a move empties stays.
        r.try_pick(&[take("t", "a.b.c")]).unwrap();
        assert!(r.try_namespace("a.b").unwrap().is_empty());
    }

    #[test]
    fn test_one_source_to_two_targets_is_one_value() {
        let device = cpu_device();
        let mut r = Row::new();
        r.try_put("image", Tensor::<1, Float>::from_floats([1.0], &device))
            .unwrap();
        let x = r
            .try_pick(&[take("a", "image"), take("b", "image")])
            .unwrap();
        assert!(!r.contains(&p("image")));
        let a = x.try_value("a").unwrap();
        assert!(a.is_ident(x.try_value("b").unwrap()));
        let RowValue::Tensor(handle) = a else {
            panic!("{a:?}")
        };
        assert_eq!(Arc::strong_count(handle), 2);
    }

    #[test]
    fn test_pick_overlapping_targets_is_refused() {
        let mut r = deep_row();
        refused("n.v", RowAccessProblem::Overlap { other: p("n") })
            .assert_err(&r.try_pick(&[take("n", "e"), take("n.v", "a.d")]));
        assert!(r.contains(&p("e")) && r.contains(&p("a.d")));
    }

    #[test]
    fn test_put_is_simultaneous() {
        // A drop, an update, two writes, one into a namespace a remove empties:
        // every order of the same removes and binds gives the same row.
        let r = deep_row();
        let y = fresh_op_row(&["u", "w1", "w2"]);
        let removes = [p("a.b.c"), p("e"), p("a.d")];
        let binds = [bind("e", "u"), bind("a.b.x", "w1"), bind("f", "w2")];
        let expected = put_t(&r, &removes, &binds, y.clone());
        assert_eq!(paths(&expected), ["a.b.x", "e", "f"]);
        for rotation in 0..3 {
            let mut removes = removes.clone();
            let mut binds = binds.clone();
            removes.rotate_left(rotation);
            binds.rotate_left(rotation);
            binds.reverse();
            let got = put_t(&r, &removes, &binds, y.clone());
            assert!(got.is_ident(&expected), "{rotation}");
        }
    }

    #[test]
    fn test_put_overlapping_targets_is_refused_and_changes_nothing() {
        let y = fresh_op_row(&["u", "w"]);
        let cases: [(&[RowPath], &[RowBind], ErrorMatcherCase); 5] = [
            (
                &[],
                &[bind("n", "u"), bind("n.x", "w")],
                ("n.x", RowAccessProblem::Overlap { other: p("n") }),
            ),
            (
                &[p("a"), p("a.d")],
                &[],
                ("a.d", RowAccessProblem::Overlap { other: p("a") }),
            ),
            (
                &[p("a")],
                &[bind("a.x", "u")],
                ("a.x", RowAccessProblem::ParentAbsent),
            ),
            (
                &[],
                &[bind("e.x", "u")],
                ("e.x", RowAccessProblem::BelowValue { at: p("e") }),
            ),
            (
                &[],
                &[bind("a.d", "u")],
                ("a.d", RowAccessProblem::Occupied),
            ),
        ];
        for (removes, binds, (path, problem)) in cases {
            let mut r = deep_row();
            let before = r.clone();
            refused(path, problem).assert_err(&r.try_put_binds(removes, binds, y.clone()));
            assert!(r.is_ident(&before), "unchanged");
        }
    }

    type ErrorMatcherCase = (&'static str, RowAccessProblem);

    #[test]
    fn test_put_releases_dropped_and_updated_values() {
        let mut r = deep_row();
        let d = r.try_value("a.d").unwrap().clone();
        let c = r.try_value("a.b.c").unwrap().clone();
        let y = fresh_op_row(&["u"]);
        let out = r
            .try_put_binds(&[p("a.d"), p("a.b.c")], &[bind("a.d", "u")], y)
            .unwrap();
        assert!(out.released.try_value("a.d").unwrap().is_ident(&d));
        assert!(out.released.try_value("a.b.c").unwrap().is_ident(&c));
        assert_eq!(r.try_read::<String>("a.d").unwrap(), "fresh0");
        assert!(r.try_namespace("a.b").unwrap().is_empty());
    }

    #[test]
    fn test_put_discards_unread_outputs() {
        let mut r = deep_row();
        let y = fresh_op_row(&["u", "n.unread"]);
        let out = r.try_put_binds(&[], &[bind("f", "u")], y).unwrap();
        assert_eq!(paths(&out.discarded), ["n.unread"]);
        assert!(out.released.is_empty());
    }

    #[test]
    fn test_put_of_an_absent_output_leaves_the_target_absent() {
        let mut r = deep_row();
        let out = r
            .try_put_binds(
                &[p("e")],
                &[bind("e", "maybe"), bind("f", "maybe2")],
                Row::new(),
            )
            .unwrap();
        assert!(!r.contains(&p("e")) && !r.contains(&p("f")));
        assert_eq!(paths(&out.released), ["e"]);
    }

    #[test]
    fn test_project_without_carry_releases_the_rest() {
        let mut r = deep_row();
        let c = r.try_value("a.b.c").unwrap().clone();
        let released = r
            .try_project(&[bind("out.c", "a.b.c"), bind("e2", "e")], false)
            .unwrap();
        assert_eq!(paths(&r), ["e2", "out.c"]);
        assert!(r.try_value("out.c").unwrap().is_ident(&c));
        assert_eq!(paths(&released), ["a.d"]);
        // The namespaces a move emptied are released too.
        assert!(released.try_namespace("a.b").unwrap().is_empty());
    }

    #[test]
    fn test_project_with_carry_keeps_the_rest_and_moves_the_renamed() {
        // b10's `rename_image`: `project: {frame: image}, carry: true`.
        let device = cpu_device();
        let mut r = Row::new();
        r.try_put("image", Tensor::<1, Float>::from_floats([1.0], &device))
            .unwrap();
        r.try_put("run_seed", 7u64).unwrap();
        r.try_put("level", 0.5f64).unwrap();
        let level = r.try_value("level").unwrap().clone();
        r.try_put("level0", level.clone()).unwrap();
        let image = r.try_value("image").unwrap().clone();
        let released = r.try_project(&[bind("frame", "image")], true).unwrap();
        assert!(released.is_empty());
        assert_eq!(paths(&r), ["frame", "level", "level0", "run_seed"]);
        assert!(r.try_value("frame").unwrap().is_ident(&image));
        assert!(r.try_value("level0").unwrap().is_ident(&level));
        drop(image);
        let RowValue::Tensor(handle) = r.try_value("frame").unwrap() else {
            unreachable!()
        };
        assert_eq!(Arc::strong_count(handle), 1, "moved, not copied");

        // Into a namespace the row holds, and over a value of a moved name.
        let mut r = deep_row();
        r.try_project(&[bind("a.x", "e"), bind("e.y", "a.d")], true)
            .unwrap();
        assert_eq!(paths(&r), ["a.b.c", "a.x", "e.y"]);
    }

    #[test]
    fn test_project_with_carry_below_a_kept_value_is_refused() {
        let mut r = deep_row();
        refused("e.y", RowAccessProblem::BelowValue { at: p("e") })
            .assert_err(&r.try_project(&[bind("e.y", "a.d")], true));
        assert_eq!(paths(&r), ["a.b.c", "a.d", "e"]);
    }

    #[test]
    fn test_project_to_a_nested_path_of_an_absent_source_still_creates_the_namespace() {
        for carry in [false, true] {
            let mut r = deep_row();
            r.try_project(&[bind("n.m.v", "missing")], carry).unwrap();
            assert!(r.try_namespace("n.m").unwrap().is_empty(), "{carry}");
            assert!(!r.contains(&p("n.m.v")));
        }
    }

    #[test]
    fn test_keep_descends_only_where_the_shape_does() {
        let mut r = sample_row();
        let mut shape = RowKeepShape::whole_names([RowName::new("seed")]);
        shape.insert(
            RowName::new("meta"),
            RowKeep::Only(RowKeepShape::whole_names([RowName::new("run_id")])),
        );
        let released = r.keep(&shape);
        assert_eq!(paths(&r), ["meta.run_id", "seed"]);
        assert_eq!(paths(&released), ["level", "meta.host"]);
        assert!(released.try_namespace("meta.empty").unwrap().is_empty());
    }

    #[test]
    fn test_keep_whole_keeps_undeclared_leaves() {
        let mut r = sample_row();
        let released = r.keep(&RowKeepShape::whole_names([RowName::new("meta")]));
        assert_eq!(paths(&r), ["meta.host", "meta.run_id"]);
        assert!(r.contains(&p("meta.empty")));
        assert_eq!(paths(&released), ["level", "seed"]);
        // `Only` on a value keeps it whole.
        let mut r = sample_row();
        let mut shape = RowKeepShape::new();
        shape.insert(RowName::new("seed"), RowKeep::Only(RowKeepShape::new()));
        r.keep(&shape);
        assert_eq!(paths(&r), ["seed"]);
    }

    #[test]
    fn test_keep_shape_from_paths() {
        let shape = RowKeepShape::from_paths(&[p("a.b"), p("a.b.c"), p("e")]);
        let mut r = deep_row();
        r.keep(&shape);
        assert_eq!(paths(&r), ["a.b.c", "e"]);
    }

    #[test]
    fn test_release_by_leaf_paths() {
        let mut r = deep_row();
        let released = r
            .try_release_paths(&[p("a.b.c"), p("e"), p("absent")])
            .unwrap();
        assert_eq!(paths(&r), ["a.d"]);
        assert!(r.try_namespace("a.b").unwrap().is_empty());
        assert_eq!(paths(&released), ["a.b.c", "e"]);
        refused("a.d", RowAccessProblem::Overlap { other: p("a") })
            .assert_err(&r.try_release_paths(&[p("a.d"), p("a")]));
        assert_eq!(paths(&r), ["a.d"]);
    }

    #[test]
    fn test_place_with_a_mixed_policy() {
        // Refuse an absent namespace, release an occupied target.
        let policy = RowPlacePolicy {
            absent_parent: RowAbsentParentPolicy::Refuse,
            occupied_target: RowOccupiedTargetPolicy::Release,
        };
        let mut r = deep_row();
        let d = r.try_value("a.d").unwrap().clone();
        let y = fresh_op_row(&["u"]);
        let out = r
            .try_place(&[], &[bind("a.d", "u")], RowPlaceSource::Row(y), &policy)
            .unwrap();
        assert!(out.released.try_value("a.d").unwrap().is_ident(&d));
        assert_eq!(r.try_read::<String>("a.d").unwrap(), "fresh0");
        refused("n.x", RowAccessProblem::ParentAbsent).assert_err(&r.try_place(
            &[],
            &[bind("n.x", "u")],
            RowPlaceSource::Row(fresh_op_row(&["u"])),
            &policy,
        ));

        // Create an absent namespace, refuse an occupied target.
        let policy = RowPlacePolicy {
            absent_parent: RowAbsentParentPolicy::Create,
            occupied_target: RowOccupiedTargetPolicy::Refuse,
        };
        let mut r = deep_row();
        let out = r
            .try_place(
                &[p("e")],
                &[bind("n.m.x", "u"), bind("e.y", "w")],
                RowPlaceSource::Row(fresh_op_row(&["u", "w"])),
                &policy,
            )
            .unwrap();
        assert_eq!(paths(&r), ["a.b.c", "a.d", "e.y", "n.m.x"]);
        assert_eq!(paths(&out.released), ["e"]);
        let before = r.clone();
        refused("a.d", RowAccessProblem::Occupied).assert_err(&r.try_place(
            &[],
            &[bind("a.d", "u")],
            RowPlaceSource::Row(fresh_op_row(&["u"])),
            &policy,
        ));
        assert!(r.is_ident(&before));
    }

    #[test]
    fn test_place_policies_of_put_and_project() {
        assert_eq!(
            RowPlacePolicy::PUT,
            RowPlacePolicy {
                absent_parent: RowAbsentParentPolicy::Refuse,
                occupied_target: RowOccupiedTargetPolicy::Refuse,
            }
        );
        assert_eq!(
            RowPlacePolicy::PROJECT,
            RowPlacePolicy {
                absent_parent: RowAbsentParentPolicy::Create,
                occupied_target: RowOccupiedTargetPolicy::Release,
            }
        );
        // Project with carry is a move-sourced place under PROJECT.
        let mut a = deep_row();
        let mut b = a.clone();
        let binds = [bind("a.x", "e"), bind("e.y", "a.d")];
        let released = a.try_project(&binds, true).unwrap();
        let outcome = b
            .try_place(&[], &binds, RowPlaceSource::Moved, &RowPlacePolicy::PROJECT)
            .unwrap();
        assert!(a.is_ident(&b));
        assert!(released.is_ident(&outcome.released));
        assert!(outcome.discarded.is_empty());
    }

    #[test]
    fn test_project_releases_what_an_out_path_held() {
        let mut r = deep_row();
        let c = r.try_value("a.b.c").unwrap().clone();
        let released = r.try_project(&[bind("a.b.c", "e")], true).unwrap();
        assert!(released.try_value("a.b.c").unwrap().is_ident(&c));
        assert_eq!(paths(&r), ["a.b.c", "a.d"]);
        assert_eq!(r.try_read::<u64>("a.b.c").unwrap(), 3);
    }

    #[test]
    fn test_keep_shape_built_node_by_node() {
        // An open `meta` kept whole, a closed `ns` kept to `x`.
        let shape = RowKeepShape::new().whole(RowName::new("meta")).only(
            RowName::new("ns"),
            RowKeepShape::new().whole(RowName::new("x")),
        );
        let mut r = sample_row();
        r.try_put("ns", Row::new()).unwrap();
        r.try_put("ns.x", 1u64).unwrap();
        r.try_put("ns.y", 2u64).unwrap();
        let released = r.keep(&shape);
        assert_eq!(paths(&r), ["meta.host", "meta.run_id", "ns.x"]);
        assert!(r.contains(&p("meta.empty")));
        assert_eq!(paths(&released), ["level", "ns.y", "seed"]);
        let names: Vec<(String, bool)> = shape
            .iter()
            .map(|(n, k)| (n.to_string(), *k == RowKeep::Whole))
            .collect();
        assert_eq!(
            names,
            [("meta".to_string(), true), ("ns".to_string(), false)]
        );
        // The shortcut gives the same shape where no namespace is open.
        assert_eq!(RowKeepShape::from_paths(&[p("ns.x"), p("meta")]), shape);
    }

    /// A small deterministic generator, so the property test needs no
    /// dependency.
    struct Lcg(u64);

    impl Lcg {
        fn below(
            &mut self,
            n: u64,
        ) -> u64 {
            self.0 = self
                .0
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            (self.0 >> 33) % n
        }
    }

    /// A row of up to three levels, names from a small alphabet so paths
    /// collide, with fresh string values and empty namespaces.
    fn random_row(
        rng: &mut Lcg,
        depth: u32,
    ) -> Row {
        let mut row = Row::new();
        for _ in 0..rng.below(4) + 1 {
            let name = RowName::new(["a", "b", "c", "d"][rng.below(4) as usize]);
            let path = RowPath::from_name(name);
            if row.contains(&path) {
                continue;
            }
            let node = if depth > 0 && rng.below(3) == 0 {
                RowNode::Namespace(random_row(rng, depth - 1))
            } else {
                RowNode::Value(RowValue::from(format!("v{}", rng.below(100))))
            };
            row.try_put(&path, node).unwrap();
        }
        row
    }

    #[test]
    fn test_lens_laws_on_generated_rows() {
        let mut rng = Lcg(7);
        for case in 0..300 {
            let r = random_row(&mut rng, 2);
            let leaves: Vec<RowPath> = r.leaves().into_iter().map(|(p, _)| p).collect();
            // A lens over a random subset of the leaves, each read into its
            // own op path, some nested.
            let chosen: Vec<&RowPath> = leaves.iter().filter(|_| rng.below(2) == 0).collect();
            let ops: Vec<String> = (0..chosen.len())
                .map(|i| {
                    if i % 2 == 0 {
                        format!("h{i}")
                    } else {
                        format!("ns.h{i}")
                    }
                })
                .collect();
            let select: Vec<RowPick> = chosen
                .iter()
                .zip(&ops)
                .map(|(o, h)| RowPick::share(p(h), (*o).clone()))
                .collect();
            let removes: Vec<RowPath> = chosen.iter().map(|o| (*o).clone()).collect();
            let binds: Vec<RowBind> = chosen
                .iter()
                .zip(&ops)
                .map(|(o, h)| RowBind::new((*o).clone(), p(h)))
                .collect();
            let op_refs: Vec<&str> = ops.iter().map(String::as_str).collect();

            // GetPut.
            let back = put_t(&r, &removes, &binds, get_t(&r, &select));
            assert!(back.is_ident(&r), "case {case}: GetPut on {r:?}");

            // PutGet.
            let y = fresh_op_row(&op_refs);
            let got = get_t(&put_t(&r, &removes, &binds, y.clone()), &select);
            let op_paths: Vec<RowPath> = ops.iter().map(|h| p(h)).collect();
            let mut restricted = y.clone();
            restricted.keep(&RowKeepShape::from_paths(&op_paths));
            assert!(got.is_ident(&restricted), "case {case}: PutGet on {r:?}");

            // PutPut.
            let y2 = fresh_op_row(&op_refs);
            let twice = put_t(
                &put_t(&r, &removes, &binds, y),
                &removes,
                &binds,
                y2.clone(),
            );
            assert!(
                twice.is_ident(&put_t(&r, &removes, &binds, y2)),
                "case {case}: PutPut on {r:?}"
            );
        }
    }
}
