//! `TemplateRoot`, `template_validity` and `template_to_doc`.

use std::collections::{
    HashMap,
    HashSet,
};

use indexmap::IndexMap;

use crate::{
    ColumnContractDoc,
    DefinitionEnvironment,
    DefinitionJudge,
    DefinitionKind,
    DocKey,
    DocNode,
    DocNodeValue,
    DocPart,
    DocPath,
    DocProblem,
    DocProblemCode,
    DocProblems,
    DocReader,
    ReadDoc,
    ResolvedDefinitionValue,
    RowContractDoc,
    RowContractTemplateDoc,
    RowProcessFlowContractDoc,
    RowProcessFlowContractTemplateDoc,
    RowProcessSignatureDoc,
    RowProcessSignatureTemplateDoc,
    RowTransactionContractDoc,
    RowTransactionContractTemplateDoc,
    SigDoc,
    TemplateValues,
    ValueTypeDoc,
    definition_environment::entry_path,
    template_form::{
        WrittenDefinition,
        definition_record,
        is_ref,
        written_definitions,
    },
};

/// A template an operation can start from: a flow, a signature, a
/// transaction or a row contract, in the template form.
///
/// Sealed: these four are the roots. Template operations read the
/// template's located tree (pass 1), so that one with a broken part is still
/// checked for every independent problem; a typed template built in code is
/// written to its tree with [`WriteDoc`](crate::WriteDoc).
pub trait TemplateRoot: DocPart + walk::RootWalk {
    /// The document it stands for.
    type Doc: DocPart;
}

impl TemplateRoot for RowProcessFlowContractTemplateDoc {
    type Doc = RowProcessFlowContractDoc;
}

impl TemplateRoot for RowProcessSignatureTemplateDoc {
    type Doc = RowProcessSignatureDoc;
}

impl TemplateRoot for RowTransactionContractTemplateDoc {
    type Doc = RowTransactionContractDoc;
}

impl TemplateRoot for RowContractTemplateDoc {
    type Doc = RowContractDoc;
}

/// `template_to_doc(t, values, env)`: the document a template stands for,
/// every reference replaced by what it names and every `$definitions` block
/// removed, read as `T::Doc`.
///
/// The caller's values are read first, each as a plain document of its
/// definition's kind (no reference, no `$definitions` in it), and replace
/// the defaults of the public root definitions they name. Every definition
/// is checked, used or not ([`template_validity`]), and each public one
/// must have a value.
///
/// # Errors
///
/// Every problem, each once: the template's (at their paths in it), a
/// caller's value's (under `$values.<name>`), an environment entry's (at
/// `$env[d].<name>`), and the result's, read as `T::Doc`.
pub fn template_to_doc<T: TemplateRoot>(
    template: &DocNode,
    values: &TemplateValues,
    env: Option<&DefinitionEnvironment>,
    judge: &dyn DefinitionJudge,
) -> Result<T::Doc, DocProblems> {
    let mut reading = walk::Expansion::new(judge, walk::GivenValues::default());
    let given = reading.read_values(template, values);
    let mut expansion = walk::Expansion::new(judge, given);
    expansion.problems = reading.problems;
    let scope = expansion.environment(env);
    let out = T::expand_root(&mut expansion, template, scope);
    DocProblems::check(expansion.problems, ())?;
    let mut reader = DocReader::new();
    let doc = T::Doc::read_doc(&out, &DocPath::root(), &mut reader);
    reader.finish(doc)
}

/// Template validity: whether `template` is valid, with its environment.
///
/// Validity is about names: every reference resolves, in every definition,
/// used or not; no name is defined twice in a block; no definition depends
/// on itself; every value and bound is of its group's kind, as `judge`
/// judges it; private definitions have values; and each value fits its
/// bound. A public definition with no value is not a problem: a template
/// with unbound definitions is valid, though it can't yet become a
/// document. A reference to a value that failed (unbound, refused, defined
/// twice, not resolved) adds no problem of its own: its slot is poisoned,
/// and the rest of the value that holds it is still checked.
///
/// # Errors
///
/// Every validity problem, each once, at its path in the template (an
/// environment entry's at `$env[d].<name>`).
pub fn template_validity<T: TemplateRoot>(
    template: &DocNode,
    env: Option<&DefinitionEnvironment>,
    judge: &dyn DefinitionJudge,
) -> Result<(), DocProblems> {
    let given = walk::GivenValues::unbound_allowed();
    let mut expansion = walk::Expansion::new(judge, given);
    let scope = expansion.environment(env);
    T::expand_root(&mut expansion, template, scope);
    DocProblems::check(expansion.problems, ())
}

mod walk {
    use super::*;

    /// How each root is walked; unnameable outside the crate.
    pub trait RootWalk {
        /// The root's tree, expanded in `scope`.
        fn expand_root(
            expansion: &mut Expansion<'_>,
            node: &DocNode,
            scope: ScopeId,
        ) -> DocNode;
    }

    impl RootWalk for RowProcessFlowContractTemplateDoc {
        fn expand_root(
            expansion: &mut Expansion<'_>,
            node: &DocNode,
            scope: ScopeId,
        ) -> DocNode {
            expansion.flow(node, scope)
        }
    }

    impl RootWalk for RowProcessSignatureTemplateDoc {
        fn expand_root(
            expansion: &mut Expansion<'_>,
            node: &DocNode,
            scope: ScopeId,
        ) -> DocNode {
            expansion.flow(node, scope)
        }
    }

    impl RootWalk for RowTransactionContractTemplateDoc {
        fn expand_root(
            expansion: &mut Expansion<'_>,
            node: &DocNode,
            scope: ScopeId,
        ) -> DocNode {
            expansion.transaction(node, scope, &DocPath::root())
        }
    }

    impl RootWalk for RowContractTemplateDoc {
        fn expand_root(
            expansion: &mut Expansion<'_>,
            node: &DocNode,
            scope: ScopeId,
        ) -> DocNode {
            expansion.row(node, scope, &DocPath::root(), &mut vec![])
        }
    }

    pub type ScopeId = usize;
    type DefinitionId = usize;

    /// One definition, of a block or an environment.
    #[derive(Debug, Clone)]
    struct Definition {
        kind: DefinitionKind,
        name: String,
        /// Its value; `None` when it gives nothing (unbound, refused, or
        /// malformed: already reported, or allowed).
        body: Option<DocNode>,
        scope: ScopeId,
        path: DocPath,
        /// Where its value was given: `<path>.value`, `$values.<name>`, or
        /// the entry's path.
        value_path: DocPath,
        /// Its value is the caller's: a bound it misses is reported at
        /// `$values.<name>`.
        caller_value: bool,
        /// Defined in several groups of one block: already reported, so a
        /// reference to it gives nothing.
        ambiguous: bool,
    }

    #[derive(Debug, Default)]
    struct Scope {
        parent: Option<ScopeId>,
        defs: HashMap<String, DefinitionId>,
        /// The outermost scope of a caller's value: it is a plain document,
        /// so a reference or a block in it is refused.
        caller_value: bool,
    }

    /// A definition, checked: its value expanded, and read as its kind.
    #[derive(Debug, Clone)]
    struct Checked {
        value: DocNode,
        read: Option<ResolvedDefinitionValue>,
    }

    /// The caller's values for the interface, read before any is
    /// substituted.
    #[derive(Debug, Default)]
    pub struct GivenValues {
        /// The values read as their kind, as the caller wrote them.
        accepted: IndexMap<String, DocNode>,
        /// The names whose values were refused: their definitions give
        /// nothing.
        refused: HashSet<String>,
        /// Template validity alone: a public definition with no value is not
        /// a problem.
        unbound_allowed: bool,
    }

    impl GivenValues {
        /// No values, and template validity alone: a public definition with
        /// no value is not a problem.
        pub fn unbound_allowed() -> Self {
            Self {
                unbound_allowed: true,
                ..Self::default()
            }
        }
    }

    /// A value read as its kind: expanded, read, and whether it failed.
    struct ReadOutcome {
        value: DocNode,
        read: Option<ResolvedDefinitionValue>,
        failed: bool,
    }

    const PLAIN_VALUE: &str = "a caller's value is a plain document of its kind: it holds no references and no definitions";

    /// One expansion of a template: its blocks read, every definition
    /// checked once, and its references replaced.
    ///
    /// A slot that can't be filled (a reference that doesn't resolve, or
    /// that names a value that failed) is poisoned: it gives `null`, and its
    /// path is recorded for the value being expanded. Reading that value as
    /// its kind leaves out every problem at or under a poisoned slot: each
    /// would repeat one already reported.
    pub struct Expansion<'j> {
        pub problems: Vec<DocProblem>,
        given: GivenValues,
        judge: &'j dyn DefinitionJudge,
        scopes: Vec<Scope>,
        defs: Vec<Definition>,
        checked: HashMap<DefinitionId, Option<Checked>>,
        active: Vec<DefinitionId>,
        cyclic: HashSet<DefinitionId>,
    }

    fn values_path(name: &str) -> DocPath {
        DocPath::root().key("$values").key(name)
    }

    fn without(
        node: &DocNode,
        key: &str,
    ) -> DocNode {
        match &node.value {
            DocNodeValue::Map(entries) => DocNode {
                value: DocNodeValue::Map(
                    entries
                        .iter()
                        .filter(|(k, _)| k.name != key)
                        .cloned()
                        .collect(),
                ),
                source: node.source,
            },
            _ => node.clone(),
        }
    }

    /// `node` with the entry `key` replaced by `f` of it, if it has one.
    fn with_entry(
        node: &DocNode,
        key: &str,
        f: impl FnOnce(&DocNode) -> DocNode,
    ) -> DocNode {
        let DocNodeValue::Map(entries) = &node.value else {
            return node.clone();
        };
        let mut f = Some(f);
        let mut out = Vec::with_capacity(entries.len());
        for (k, v) in entries {
            let v = match f.take_if(|_| k.name == key) {
                Some(f) => f(v),
                None => v.clone(),
            };
            out.push((k.clone(), v));
        }
        DocNode {
            value: DocNodeValue::Map(out),
            source: node.source,
        }
    }

    impl<'j> Expansion<'j> {
        pub fn new(
            judge: &'j dyn DefinitionJudge,
            given: GivenValues,
        ) -> Self {
            Self {
                problems: vec![],
                given,
                judge,
                scopes: vec![],
                defs: vec![],
                checked: HashMap::new(),
                active: vec![],
                cyclic: HashSet::new(),
            }
        }

        fn problem(
            &mut self,
            path: DocPath,
            code: DocProblemCode,
            message: impl Into<String>,
            related: Vec<DocPath>,
        ) {
            self.problems
                .push(DocProblem::new(path, code, message).with_related(related));
        }

        fn scope(
            &mut self,
            parent: Option<ScopeId>,
            caller_value: bool,
        ) -> ScopeId {
            self.scopes.push(Scope {
                parent,
                defs: HashMap::new(),
                caller_value,
            });
            self.scopes.len() - 1
        }

        fn outermost(
            &self,
            scope: ScopeId,
        ) -> &Scope {
            let mut s = scope;
            while let Some(p) = self.scopes[s].parent {
                s = p;
            }
            &self.scopes[s]
        }

        fn lookup(
            &self,
            scope: ScopeId,
            name: &str,
        ) -> Option<DefinitionId> {
            let mut s = Some(scope);
            while let Some(id) = s {
                if let Some(d) = self.scopes[id].defs.get(name) {
                    return Some(*d);
                }
                s = self.scopes[id].parent;
            }
            None
        }

        fn define(
            &mut self,
            def: Definition,
        ) -> DefinitionId {
            self.defs.push(def);
            self.defs.len() - 1
        }

        /// The scope chain an environment makes, outermost first, above an
        /// empty root. An entry's value is checked only when a reference
        /// reaches it.
        pub fn environment(
            &mut self,
            env: Option<&DefinitionEnvironment>,
        ) -> ScopeId {
            let mut scope = self.scope(None, false);
            let Some(env) = env else { return scope };
            let levels = env.levels();
            for d in (0..levels.len()).rev() {
                let level = self.scope(Some(scope), false);
                for (name, entry) in &levels[d].definitions {
                    let path = entry_path(d, name);
                    let id = self.define(Definition {
                        kind: entry.kind,
                        name: name.clone(),
                        body: Some(entry.value.clone()),
                        scope: level,
                        path: path.clone(),
                        value_path: path,
                        caller_value: false,
                        ambiguous: false,
                    });
                    self.scopes[level].defs.insert(name.clone(), id);
                }
                scope = level;
            }
            scope
        }

        /// Reads the caller's values, before any is substituted. Each must
        /// name a public root definition of `template`, and be a plain
        /// document of its kind, read as that kind. A refused value is not
        /// substituted.
        pub fn read_values(
            &mut self,
            template: &DocNode,
            values: &TemplateValues,
        ) -> GivenValues {
            let block = template
                .get("$definitions")
                .filter(|b| b.entries().is_some());
            let mut given = GivenValues::default();
            for (name, value) in &values.0 {
                let path = values_path(name);
                let found: Vec<(DefinitionKind, &DocNode)> = DefinitionKind::ALL
                    .into_iter()
                    .filter_map(|k| {
                        block
                            .and_then(|b| b.get(k.name()))
                            .and_then(|g| g.get(name))
                            .map(|d| (k, d))
                    })
                    .collect();
                let Some((kind, def)) = found.first().copied() else {
                    self.problem(
                        path,
                        DocProblemCode::NotInInterface,
                        format!("'{name}' is not in the template's interface"),
                        vec![],
                    );
                    continue;
                };
                let public = def
                    .get("public")
                    .is_some_and(|p| p.value == DocNodeValue::Bool(true));
                if !public {
                    self.problem(
                        path,
                        DocProblemCode::NotPublic,
                        format!("'{name}' is private: not in the template's interface"),
                        vec![],
                    );
                    continue;
                }
                if found.len() > 1 {
                    continue;
                }
                let before = self.problems.len();
                let mut v = value.clone();
                if value.get("$definitions").is_some() {
                    self.problem(
                        path.key("$definitions"),
                        DocProblemCode::DefinitionsInCallerValue,
                        PLAIN_VALUE,
                        vec![],
                    );
                    v = without(value, "$definitions");
                }
                let scope = self.scope(None, true);
                self.read(kind, &v, scope, &path);
                if self.problems.len() > before {
                    given.refused.insert(name.clone());
                } else {
                    given.accepted.insert(name.clone(), value.clone());
                }
            }
            given
        }

        /// A flow (or a signature): its root block, its rows and its stages.
        pub fn flow(
            &mut self,
            node: &DocNode,
            scope: ScopeId,
        ) -> DocNode {
            if node.entries().is_none() {
                return node.clone();
            }
            let sc = self.scope_of(node, scope, &DocPath::root());
            let mut out = without(node, "$definitions");
            let mut poisoned = vec![];
            for k in ["accepts", "yields"] {
                out = with_entry(&out, k, |x| {
                    self.slot(
                        DefinitionKind::Row,
                        x,
                        sc,
                        &DocPath::root().key(k),
                        &mut poisoned,
                    )
                });
            }
            with_entry(&out, "stages", |stages| match &stages.value {
                DocNodeValue::List(items) => DocNode {
                    value: DocNodeValue::List(
                        items
                            .iter()
                            .enumerate()
                            .map(|(i, t)| {
                                self.transaction(t, sc, &DocPath::root().key("stages").index(i))
                            })
                            .collect(),
                    ),
                    source: stages.source,
                },
                _ => stages.clone(),
            })
        }

        /// A transaction: its block, and its op's rows and config.
        pub fn transaction(
            &mut self,
            node: &DocNode,
            scope: ScopeId,
            path: &DocPath,
        ) -> DocNode {
            if node.entries().is_none() {
                return node.clone();
            }
            let sc = self.scope_of(node, scope, path);
            let out = without(node, "$definitions");
            let mut poisoned = vec![];
            let op_path = path.key("op");
            with_entry(&out, "op", |op| {
                if op.entries().is_none() {
                    return op.clone();
                }
                let mut op = op.clone();
                for (k, kind) in [
                    ("accepts", DefinitionKind::Row),
                    ("yields", DefinitionKind::Row),
                    ("config", DefinitionKind::Config),
                ] {
                    op = with_entry(&op, k, |x| {
                        self.slot(kind, x, sc, &op_path.key(k), &mut poisoned)
                    });
                }
                op
            })
        }

        pub fn row(
            &mut self,
            node: &DocNode,
            scope: ScopeId,
            path: &DocPath,
            poisoned: &mut Vec<DocPath>,
        ) -> DocNode {
            if node.entries().is_none() {
                return node.clone();
            }
            let sc = self.scope_of(node, scope, path);
            let out = without(node, "$definitions");
            let cp = path.key("columns");
            with_entry(&out, "columns", |cols| {
                let Some(entries) = cols.entries() else {
                    return cols.clone();
                };
                let entries: Vec<(DocKey, DocNode)> = entries
                    .iter()
                    .map(|(k, c)| {
                        let v =
                            self.slot(DefinitionKind::Column, c, sc, &cp.key(&k.name), poisoned);
                        (k.clone(), v)
                    })
                    .collect();
                DocNode {
                    value: DocNodeValue::Map(entries),
                    source: cols.source,
                }
            })
        }

        fn column(
            &mut self,
            node: &DocNode,
            scope: ScopeId,
            path: &DocPath,
            poisoned: &mut Vec<DocPath>,
        ) -> DocNode {
            with_entry(node, "type", |t| {
                self.slot(DefinitionKind::Type, t, scope, &path.key("type"), poisoned)
            })
        }

        fn value_type(
            &mut self,
            node: &DocNode,
            scope: ScopeId,
            path: &DocPath,
            poisoned: &mut Vec<DocPath>,
        ) -> DocNode {
            let mut out = with_entry(node, "sig", |s| {
                self.slot(DefinitionKind::Sig, s, scope, &path.key("sig"), poisoned)
            });
            out = with_entry(&out, "row", |r| {
                self.slot(DefinitionKind::Row, r, scope, &path.key("row"), poisoned)
            });
            out = self.checks(&out, scope, path, poisoned);
            let lp = path.key("list");
            with_entry(&out, "list", |l| {
                let l = with_entry(l, "of", |of| {
                    self.slot(DefinitionKind::Type, of, scope, &lp.key("of"), poisoned)
                });
                self.checks(&l, scope, &lp, poisoned)
            })
        }

        /// The configs of a node's `checks`, each a slot.
        fn checks(
            &mut self,
            node: &DocNode,
            scope: ScopeId,
            path: &DocPath,
            poisoned: &mut Vec<DocPath>,
        ) -> DocNode {
            let cp = path.key("checks");
            with_entry(node, "checks", |checks| {
                let DocNodeValue::List(items) = &checks.value else {
                    return checks.clone();
                };
                let items = items
                    .iter()
                    .enumerate()
                    .map(|(i, c)| {
                        with_entry(c, "config", |config| {
                            self.slot(
                                DefinitionKind::Config,
                                config,
                                scope,
                                &cp.index(i).key("config"),
                                poisoned,
                            )
                        })
                    })
                    .collect();
                DocNode {
                    value: DocNodeValue::List(items),
                    source: checks.source,
                }
            })
        }

        fn expand(
            &mut self,
            kind: DefinitionKind,
            node: &DocNode,
            scope: ScopeId,
            path: &DocPath,
            poisoned: &mut Vec<DocPath>,
        ) -> DocNode {
            if node.entries().is_none() {
                return node.clone();
            }
            match kind {
                DefinitionKind::Sig | DefinitionKind::Config => node.clone(),
                DefinitionKind::Type => self.value_type(node, scope, path, poisoned),
                DefinitionKind::Column => self.column(node, scope, path, poisoned),
                DefinitionKind::Row => self.row(node, scope, path, poisoned),
            }
        }

        /// A slot of `kind`: a reference, or a value written in place. In a
        /// config, a map with the key `$$ref` is the escape for a literal
        /// `$ref` key. A slot that can't be filled is recorded in
        /// `poisoned`, and gives `null`.
        fn slot(
            &mut self,
            kind: DefinitionKind,
            node: &DocNode,
            scope: ScopeId,
            path: &DocPath,
            poisoned: &mut Vec<DocPath>,
        ) -> DocNode {
            if kind == DefinitionKind::Config && node.get("$$ref").is_some() {
                let DocNodeValue::Map(entries) = &node.value else {
                    return node.clone();
                };
                let mut entries: Vec<(DocKey, DocNode)> = entries.clone();
                for (k, _) in &mut entries {
                    if k.name == "$$ref" {
                        k.name = "$ref".to_string();
                    }
                }
                return DocNode {
                    value: DocNodeValue::Map(entries),
                    source: node.source,
                };
            }
            if !is_ref(node) {
                return self.expand(kind, node, scope, path, poisoned);
            }
            let ref_path = path.key("$ref");
            let mut poison = |this: &mut Self, problem: Option<(DocProblemCode, String)>| {
                if let Some((code, message)) = problem {
                    this.problem(ref_path.clone(), code, message, vec![]);
                }
                poisoned.push(path.clone());
                DocNode {
                    value: DocNodeValue::Null,
                    source: node.source,
                }
            };
            if self.outermost(scope).caller_value {
                return poison(
                    self,
                    Some((DocProblemCode::ReferenceInCallerValue, PLAIN_VALUE.into())),
                );
            }
            let Some(name) = node.get("$ref").and_then(DocNode::as_text) else {
                return poison(
                    self,
                    Some((
                        DocProblemCode::WrongKind,
                        "a reference's name is text".into(),
                    )),
                );
            };
            let Some(id) = self.lookup(scope, name) else {
                return poison(
                    self,
                    Some((
                        DocProblemCode::UnresolvedReference,
                        format!("no definition '{name}' in scope"),
                    )),
                );
            };
            let (ambiguous, found) = (self.defs[id].ambiguous, self.defs[id].kind);
            if ambiguous {
                return poison(self, None);
            }
            if found != kind {
                let message = format!(
                    "'{name}' is a {}; this slot takes a {}",
                    found.name(),
                    kind.name()
                );
                return poison(self, Some((DocProblemCode::ReferenceKindMismatch, message)));
            }
            // A value that failed is already reported (or, unbound,
            // allowed): its uses give nothing more.
            match self.check(id) {
                Some(c) => c.value,
                None => poison(self, None),
            }
        }

        /// A value of `kind` at `path`, expanded in `scope` and read as its
        /// kind, leaving out the problems at or under a poisoned slot.
        fn read(
            &mut self,
            kind: DefinitionKind,
            node: &DocNode,
            scope: ScopeId,
            path: &DocPath,
        ) -> ReadOutcome {
            let mut poisoned = vec![];
            let value = self.slot(kind, node, scope, path, &mut poisoned);
            let mut reader = DocReader::new();
            let read = read_as_kind(kind, &value, path, &mut reader);
            let mut found = reader.into_problems();
            if let Some(r) = &read {
                found.extend(self.judge.check_kind(r, path));
            }
            // A value that is a reference was read where its definition is:
            // reading it again would repeat that.
            let own: Vec<DocProblem> = if is_ref(node) {
                vec![]
            } else {
                found
                    .into_iter()
                    .filter(|p| !poisoned.iter().any(|at| p.path.is_within(at)))
                    .collect()
            };
            let failed = !poisoned.is_empty() || !own.is_empty();
            self.problems.extend(own);
            ReadOutcome {
                value,
                read,
                failed,
            }
        }

        /// A definition's value, expanded and read as its kind, once; `None`
        /// when it gives nothing or failed.
        fn check(
            &mut self,
            id: DefinitionId,
        ) -> Option<Checked> {
            if let Some(c) = self.checked.get(&id) {
                return c.clone();
            }
            let Some(body) = self.defs[id].body.clone() else {
                self.checked.insert(id, None);
                return None;
            };
            if let Some(at) = self.active.iter().position(|d| *d == id) {
                let cycle = self.active[at..].to_vec();
                self.depends_on_itself(&cycle);
                return None;
            }
            self.active.push(id);
            let def = self.defs[id].clone();
            let r = self.read(def.kind, &body, def.scope, &def.value_path);
            self.active.pop();
            let out = (!r.failed).then_some(Checked {
                value: r.value,
                read: r.read,
            });
            self.checked.insert(id, out.clone());
            out
        }

        /// Each definition of a cycle depends on itself: one problem at
        /// each, naming the others in the cycle's order from it.
        fn depends_on_itself(
            &mut self,
            cycle: &[DefinitionId],
        ) {
            for (i, id) in cycle.iter().enumerate() {
                if !self.cyclic.insert(*id) {
                    continue;
                }
                let others = cycle[i + 1..]
                    .iter()
                    .chain(&cycle[..i])
                    .map(|d| self.defs[*d].path.clone())
                    .collect();
                let def = &self.defs[*id];
                let (path, message) = (
                    def.path.clone(),
                    format!("'{}' depends on itself", def.name),
                );
                self.problem(path, DocProblemCode::DependsOnItself, message, others);
            }
        }

        /// Reads a node's `$definitions` block into a scope, and checks it;
        /// or gives `parent` if it has none.
        fn scope_of(
            &mut self,
            node: &DocNode,
            parent: ScopeId,
            path: &DocPath,
        ) -> ScopeId {
            let Some(block) = node.get("$definitions") else {
                return parent;
            };
            let block_path = path.key("$definitions");
            if self.outermost(parent).caller_value {
                self.problem(
                    block_path,
                    DocProblemCode::DefinitionsInCallerValue,
                    PLAIN_VALUE,
                    vec![],
                );
                return parent;
            }
            // The document's root block is the one at the root: every other
            // block is nested.
            let is_root = path.is_root();
            let scope = self.scope(Some(parent), false);
            let mut reader = DocReader::new();
            let written = written_definitions(block, &block_path, &mut reader);
            let mut all: Vec<DefinitionId> = vec![];
            let mut bounded: Vec<(DefinitionId, DocNode)> = vec![];
            for def in &written {
                let (definition, bound) = self.definition(def, scope, is_root, &mut reader);
                let id = self.define(definition);
                all.push(id);
                if let Some(b) = bound {
                    bounded.push((id, b));
                }
            }
            self.problems.extend(reader.into_problems());
            // A name is defined once in a block, whatever its group. One
            // defined in several groups is one problem, listing every
            // definition of it in the canonical group order, none singled
            // out; a reference to it gives nothing.
            let mut by_name: IndexMap<String, Vec<DefinitionId>> = IndexMap::new();
            for id in &all {
                by_name
                    .entry(self.defs[*id].name.clone())
                    .or_default()
                    .push(*id);
            }
            for (name, ids) in by_name {
                if ids.len() == 1 {
                    self.scopes[scope].defs.insert(name, ids[0]);
                    continue;
                }
                let where_: Vec<DocPath> = ids.iter().map(|d| self.defs[*d].path.clone()).collect();
                let listed: Vec<String> = where_.iter().map(|p| p.to_string()).collect();
                self.problem(
                    block_path.clone(),
                    DocProblemCode::DuplicateDefinition,
                    format!(
                        "'{name}' is defined in {} groups of one block: {}; a name is defined once",
                        ids.len(),
                        listed.join(", ")
                    ),
                    where_,
                );
                let mut first = self.defs[ids[0]].clone();
                first.body = None;
                first.ambiguous = true;
                let id = self.define(first);
                self.scopes[scope].defs.insert(name, id);
            }
            // Every definition is checked, used or not.
            for id in &all {
                self.check(*id);
            }
            // value ≤ bound, on the two with their references resolved. A
            // bound that isn't of its group's kind is refused, whether its
            // definition has a value or not.
            for (id, bound) in bounded {
                let def = self.defs[id].clone();
                let bound_path = def.path.key("bound");
                let b = self.read(def.kind, &bound, scope, &bound_path);
                let v = self.check(id);
                if let (false, Some(b), Some(Checked { read: Some(v), .. })) = (b.failed, b.read, v)
                    && !self.judge.fits(&v, &b)
                {
                    let at = if def.caller_value {
                        def.value_path.clone()
                    } else {
                        def.path.clone()
                    };
                    self.problem(
                        at,
                        DocProblemCode::OutsideBound,
                        "its value doesn't fit its bound",
                        vec![bound_path],
                    );
                }
            }
            scope
        }

        /// One definition of a block, a record `{description?, value?,
        /// bound?, public?}`, and its bound, if it has one and may. A public
        /// root definition takes the caller's value, if given. A definition
        /// that isn't a well-formed record is refused, and gives nothing.
        fn definition(
            &mut self,
            def: &WrittenDefinition<'_>,
            scope: ScopeId,
            is_root: bool,
            reader: &mut DocReader,
        ) -> (Definition, Option<DocNode>) {
            let p = def.path.clone();
            let broken = Definition {
                kind: def.kind,
                name: def.name.to_string(),
                body: None,
                scope,
                path: p.clone(),
                value_path: p.key("value"),
                caller_value: false,
                ambiguous: false,
            };
            let Some(fields) = definition_record(def, reader) else {
                return (broken, None);
            };
            // A record's own fields are of their kinds; a wrong one is
            // refused, and the definition still stands.
            if let Some(n) = fields.get("description") {
                reader.text(n, &p.key("description"));
            }
            if let Some(n) = fields.get("public") {
                reader.bool(n, &p.key("public"));
            }
            if def.kind == DefinitionKind::Config && fields.has("bound") {
                reader.refuse(
                    fields.get("bound"),
                    &p.key("bound"),
                    DocProblemCode::MisplacedKey,
                    "a config has no fit, so no bound",
                );
            }
            let bound = (def.kind != DefinitionKind::Config)
                .then(|| fields.get("bound").cloned())
                .flatten();
            let marked_public = fields
                .get("public")
                .is_some_and(|n| n.value == DocNodeValue::Bool(true));
            if !is_root && marked_public {
                reader.refuse(
                    fields.get("public"),
                    &p.key("public"),
                    DocProblemCode::MisplacedKey,
                    "a nested definition is always private",
                );
            }
            let public = is_root && marked_public;
            if !public && !fields.has("value") {
                reader.refuse(
                    Some(def.node),
                    &p,
                    DocProblemCode::MissingField,
                    "a private definition needs a value: mark it public, or give it one",
                );
            }
            // A caller's value replaces the default; one that was refused
            // gives nothing.
            if public && self.given.refused.contains(def.name) {
                let mut d = broken;
                d.value_path = values_path(def.name);
                return (d, bound);
            }
            if public && let Some(value) = self.given.accepted.get(def.name).cloned() {
                let caller = self.scope(None, true);
                return (
                    Definition {
                        body: Some(value),
                        scope: caller,
                        value_path: values_path(def.name),
                        caller_value: true,
                        ..broken
                    },
                    bound,
                );
            }
            if public && !fields.has("value") && !self.given.unbound_allowed {
                reader.refuse(
                    Some(def.node),
                    &p,
                    DocProblemCode::Unbound,
                    format!("'{}' is unbound: give it a value", def.name),
                );
            }
            // An unbound definition still shadows: its uses resolve to it,
            // and give nothing.
            (
                Definition {
                    body: fields.get("value").cloned(),
                    ..broken
                },
                bound,
            )
        }
    }

    /// `value` read as a document of `kind`, its problems pushed onto
    /// `reader`.
    fn read_as_kind(
        kind: DefinitionKind,
        value: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<ResolvedDefinitionValue> {
        match kind {
            DefinitionKind::Sig => {
                SigDoc::read_doc(value, path, reader).map(ResolvedDefinitionValue::Sig)
            }
            DefinitionKind::Type => {
                ValueTypeDoc::read_doc(value, path, reader).map(ResolvedDefinitionValue::Type)
            }
            DefinitionKind::Column => ColumnContractDoc::read_doc(value, path, reader)
                .map(ResolvedDefinitionValue::Column),
            DefinitionKind::Row => {
                RowContractDoc::read_doc(value, path, reader).map(ResolvedDefinitionValue::Row)
            }
            DefinitionKind::Config => reader
                .config(value, path)
                .map(ResolvedDefinitionValue::Config),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        read_yaml_tree,
        testing::StandInDefinitionJudge,
    };

    type Flow = RowProcessFlowContractTemplateDoc;

    fn tree(text: &str) -> DocNode {
        read_yaml_tree(text).unwrap()
    }

    fn codes(r: Result<impl Sized, DocProblems>) -> Vec<(String, DocProblemCode)> {
        let mut out: Vec<(String, DocProblemCode)> = match r {
            Ok(_) => vec![],
            Err(e) => e
                .problems()
                .iter()
                .map(|p| (p.path.to_string(), p.code))
                .collect(),
        };
        out.sort_by(|a, b| a.0.cmp(&b.0));
        out
    }

    fn validity(text: &str) -> Vec<(String, DocProblemCode)> {
        codes(template_validity::<Flow>(
            &tree(text),
            None,
            &StandInDefinitionJudge,
        ))
    }

    fn expand(
        text: &str,
        values: TemplateValues,
    ) -> Result<RowProcessFlowContractDoc, DocProblems> {
        template_to_doc::<Flow>(&tree(text), &values, None, &StandInDefinitionJudge)
    }

    fn at(
        path: &str,
        code: DocProblemCode,
    ) -> (String, DocProblemCode) {
        (path.to_string(), code)
    }

    fn written(doc: &impl crate::WriteDoc) -> String {
        format!("{:?}", doc.write_doc().to_value_node())
    }

    #[test]
    fn a_reference_is_replaced_by_its_definitions_value() {
        let doc = expand(
            "{$definitions: {sig: {s: {value: f64}}, column: {c: {value: {type: {sig: {$ref: s}}}}}}, accepts: {columns: {x: {$ref: c}}}}",
            TemplateValues::new(),
        )
        .unwrap();
        let want = expand(
            "{accepts: {columns: {x: {type: {sig: f64}}}}}",
            TemplateValues::new(),
        )
        .unwrap();
        assert_eq!(written(&doc), written(&want));
    }

    #[test]
    fn a_callers_value_replaces_the_default_and_is_read_first() {
        use DocProblemCode::*;
        let t = "{$definitions: {sig: {g: {public: true, value: f64}}, config: {k: {public: true, value: {a: 1}}}}, accepts: {columns: {x: {type: {sig: {$ref: g}}}}}, stages: [{op: {process: p, config: {$ref: k}}}]}";
        let doc = expand(t, TemplateValues::new().with("g", DocNode::text("bool"))).unwrap();
        assert!(written(&doc).contains("\"bool\""));
        assert_eq!(
            codes(expand(
                t,
                TemplateValues::new().with("g", DocNode::text("f32"))
            )),
            [at("$values.g", WrongKind)]
        );
        assert_eq!(
            codes(expand(
                t,
                TemplateValues::new().with("k", DocNode::integer(2))
            )),
            [at("$values.k", WrongKind)]
        );
        let with_ref = tree("{$ref: g}");
        assert_eq!(
            codes(expand(t, TemplateValues::new().with("g", with_ref))),
            [at("$values.g.$ref", ReferenceInCallerValue)]
        );
        let with_block = tree("{$definitions: {}, a: 1}");
        assert_eq!(
            codes(expand(t, TemplateValues::new().with("k", with_block))),
            [at("$values.k.$definitions", DefinitionsInCallerValue)]
        );
        assert_eq!(
            codes(expand(
                t,
                TemplateValues::new().with("nope", DocNode::text("f64"))
            )),
            [at("$values.nope", NotInInterface)]
        );
    }

    #[test]
    fn validity_is_about_names() {
        use DocProblemCode::*;
        assert_eq!(validity("{$definitions: {sig: {s: {public: true}}}}"), []);
        assert_eq!(
            validity("{accepts: {columns: {x: {type: {sig: {$ref: s}}}}}}"),
            [at("accepts.columns.x.type.sig.$ref", UnresolvedReference)]
        );
        assert_eq!(
            validity(
                "{$definitions: {sig: {s: {value: f64}}}, accepts: {columns: {x: {$ref: s}}}}"
            ),
            [at("accepts.columns.x.$ref", ReferenceKindMismatch)]
        );
        assert_eq!(
            validity("{$definitions: {sig: {a: {value: {$ref: b}}, b: {value: {$ref: a}}}}}"),
            [
                at("$definitions.sig.a", DependsOnItself),
                at("$definitions.sig.b", DependsOnItself)
            ]
        );
        assert_eq!(
            validity("{$definitions: {sig: {x: {value: f64}}, config: {x: {value: {}}}}}"),
            [at("$definitions", DuplicateDefinition)]
        );
        assert_eq!(
            validity(
                "{$definitions: {sig: {x: {}}, config: {k: {value: {}, bound: {}}}}, stages: [{$definitions: {sig: {y: {public: true, value: f64}}}}]}"
            ),
            [
                at("$definitions.config.k.bound", MisplacedKey),
                at("$definitions.sig.x", MissingField),
                at("stages[0].$definitions.sig.y.public", MisplacedKey),
            ]
        );
    }

    #[test]
    fn a_records_own_fields_are_of_their_kinds() {
        use DocProblemCode::*;
        assert_eq!(
            validity(
                "{$definitions: {sig: {s: {value: f64, description: 3, public: yes}}}, accepts: {columns: {x: {type: {sig: {$ref: s}}}}}}"
            ),
            [
                at("$definitions.sig.s.description", WrongKind),
                at("$definitions.sig.s.public", WrongKind)
            ]
        );
    }

    #[test]
    fn every_checks_config_is_a_slot() {
        let doc = expand(
            "{$definitions: {config: {lim: {value: {lo: 0}}}}, accepts: {columns: {x: {type: {sig: f64, checks: [{check: c, config: {$ref: lim}}]}}, l: {type: {list: {of: {sig: f64}, checks: [{check: c, config: {$ref: lim}}]}}}}}}",
            TemplateValues::new(),
        )
        .unwrap();
        let want = expand(
            "{accepts: {columns: {x: {type: {sig: f64, checks: [{check: c, config: {lo: 0}}]}}, l: {type: {list: {of: {sig: f64}, checks: [{check: c, config: {lo: 0}}]}}}}}}",
            TemplateValues::new(),
        )
        .unwrap();
        assert_eq!(written(&doc), written(&want));
    }

    #[test]
    fn a_failed_value_poisons_its_uses_and_nothing_more() {
        use DocProblemCode::*;
        assert_eq!(
            validity(
                "{$definitions: {sig: {bad: {value: f32}}, row: {r: {value: {columns: {x: {type: {sig: {$ref: bad}}}, y: {tpye: 1, type: {sig: f64}}}}}}}}"
            ),
            [
                at("$definitions.row.r.value.columns.y.tpye", UnknownKey),
                at("$definitions.sig.bad.value", WrongKind),
            ]
        );
        let err = expand(
            "{$definitions: {sig: {a: {value: {$ref: b}}, b: {value: {$ref: c}}, c: {value: {$ref: a}}}}}",
            TemplateValues::new(),
        )
        .unwrap_err();
        let a = &err.problems()[0];
        assert_eq!(a.path, DocPath::parse("$definitions.sig.a"));
        assert_eq!(
            a.related,
            [
                DocPath::parse("$definitions.sig.b"),
                DocPath::parse("$definitions.sig.c")
            ]
        );
    }

    #[test]
    fn a_value_must_fit_its_bound() {
        use DocProblemCode::*;
        let t = "{$definitions: {sig: {g: {public: true, bound: {f64: {min: 0, max: 1}}, value: {f64: {min: 0, max: 4}}}}}}";
        assert_eq!(validity(t), [at("$definitions.sig.g", OutsideBound)]);
        let ok = tree("{f64: {min: 0, max: 1}}");
        assert_eq!(codes(expand(t, TemplateValues::new().with("g", ok))), []);
        let wide = tree("{f64: {min: 0, max: 2}}");
        assert_eq!(
            codes(expand(t, TemplateValues::new().with("g", wide))),
            [at("$values.g", OutsideBound)]
        );
    }

    #[test]
    fn an_unbound_definition_is_valid_but_cant_become_a_document() {
        let t = "{$definitions: {sig: {s: {public: true}}}, accepts: {columns: {x: {type: {sig: {$ref: s}}}}}}";
        assert_eq!(validity(t), []);
        assert_eq!(
            codes(expand(t, TemplateValues::new())),
            [at("$definitions.sig.s", DocProblemCode::Unbound)]
        );
    }

    #[test]
    fn environments_are_the_outer_scopes() {
        use DocProblemCode::*;
        let (env, problems) = DefinitionEnvironment::read(&tree(
            "{defs: {inner: {kind: sig, value: {$ref: s}}, bad: {kind: type, value: {sig: f64, row: {}}}}, parent: {defs: {s: {kind: sig, value: f64}}}}",
        ));
        assert!(problems.is_empty());
        let t = tree(
            "{$definitions: {sig: {s: {value: bool}}}, accepts: {columns: {x: {type: {sig: {$ref: inner}}}}}}",
        );
        let doc = template_to_doc::<Flow>(
            &t,
            &TemplateValues::new(),
            Some(&env),
            &StandInDefinitionJudge,
        )
        .unwrap();
        assert!(written(&doc).contains("\"f64\""));
        let t = tree("{accepts: {columns: {x: {type: {$ref: bad}}}}}");
        assert_eq!(
            codes(template_validity::<Flow>(
                &t,
                Some(&env),
                &StandInDefinitionJudge
            )),
            [at("$env[0].bad", FieldConflict)]
        );
    }

    #[test]
    fn every_root_expands() {
        let judge = &StandInDefinitionJudge;
        let none = &TemplateValues::new();
        let row = tree(
            "{$definitions: {column: {c: {value: {type: {sig: f64}}}}}, columns: {x: {$ref: c}}}",
        );
        assert!(template_to_doc::<RowContractTemplateDoc>(&row, none, None, judge).is_ok());
        let t = tree(
            "{$definitions: {config: {k: {value: {a: 1}}}}, op: {process: p, config: {$ref: k}}}",
        );
        assert!(
            template_to_doc::<RowTransactionContractTemplateDoc>(&t, none, None, judge).is_ok()
        );
        let s = tree("{$definitions: {row: {r: {value: {}}}}, accepts: {$ref: r}}");
        assert!(template_to_doc::<RowProcessSignatureTemplateDoc>(&s, none, None, judge).is_ok());
        let escaped = tree("{stages: [{op: {process: p, config: {$$ref: x}}}]}");
        let doc = template_to_doc::<Flow>(&escaped, none, None, judge).unwrap();
        assert!(written(&doc).contains("\"$ref\""));
    }
}
