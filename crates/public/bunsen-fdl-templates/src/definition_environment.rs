//! Values and environments: definitions given from outside a template.

use std::sync::Arc;

use bunsen_fdl_base::RowName;
use indexmap::IndexMap;

use crate::{
    DefinitionKind,
    DocNode,
    DocPath,
    DocProblem,
    DocProblemCode,
};

/// A caller's values for a template's public root definitions, by name, each
/// as written: a plain document of its definition's kind, read as that kind
/// when the operation starts. A value holds no reference and no
/// `$definitions`; its problems are reported under `$values.<name>`.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct TemplateValues(pub IndexMap<String, DocNode>);

impl TemplateValues {
    /// No values.
    pub fn new() -> Self {
        Self::default()
    }

    /// These values, and `value` for `name`.
    pub fn with(
        mut self,
        name: impl Into<String>,
        value: DocNode,
    ) -> Self {
        self.0.insert(name.into(), value);
        self
    }
}

/// One definition given by a template's user: its kind and its value, as
/// written. The value is read as its kind when a reference reaches it, and
/// only then; its references resolve in its own environment.
#[derive(Debug, Clone, PartialEq)]
pub struct EnvironmentEntry {
    /// The definition's kind.
    pub kind: DefinitionKind,
    /// Its value.
    pub value: DocNode,
}

/// A map of definitions by name, falling through to its parent: the outer
/// links of the lexical chain a template's references resolve through.
///
/// A template's nested blocks are the inner links, its root block the next,
/// and the environment its user gives the outer ones. Level d, 0 the
/// innermost, reports its entries at `$env[d].<name>`.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct DefinitionEnvironment {
    /// This level's definitions.
    pub definitions: IndexMap<String, EnvironmentEntry>,
    /// The next level out.
    pub parent: Option<Arc<DefinitionEnvironment>>,
}

/// The path of an environment entry: `$env[d].<name>`.
pub(crate) fn entry_path(
    depth: usize,
    name: &str,
) -> DocPath {
    DocPath::root().key(&format!("$env[{depth}]")).key(name)
}

impl DefinitionEnvironment {
    /// The levels, innermost first: level d is reported as `$env[d]`.
    pub fn levels(&self) -> Vec<&DefinitionEnvironment> {
        let mut out = vec![self];
        let mut at = self;
        while let Some(p) = &at.parent {
            out.push(p);
            at = p;
        }
        out
    }

    /// Reads an environment written as `{defs: {name: {kind, value}},
    /// parent?}`. An entry whose name isn't a `Name` is refused
    /// (`bad_name`) and kept; one that isn't `{kind, value}` with a
    /// definition kind is refused (`wrong_kind`, `missing_field`,
    /// `unknown_variant`) and left out. Each at `$env[d].<name>`.
    pub fn read(node: &DocNode) -> (DefinitionEnvironment, Vec<DocProblem>) {
        let mut problems = vec![];
        let env = read_level(node, 0, &mut problems);
        (env, problems)
    }
}

fn read_level(
    node: &DocNode,
    depth: usize,
    problems: &mut Vec<DocProblem>,
) -> DefinitionEnvironment {
    let mut env = DefinitionEnvironment::default();
    let level = DocPath::root().key(&format!("$env[{depth}]"));
    let why = "an environment is {defs: {name: {kind, value}}, parent?}";
    let Some(entries) = node.entries() else {
        problems
            .push(DocProblem::new(level, DocProblemCode::WrongKind, why).with_source(node.source));
        return env;
    };
    for (k, v) in entries {
        match k.name.as_str() {
            "defs" => {}
            "parent" => env.parent = Some(Arc::new(read_level(v, depth + 1, problems))),
            _ => problems.push(
                DocProblem::new(level.key(&k.name), DocProblemCode::UnknownKey, why)
                    .with_source(v.source),
            ),
        }
    }
    let defs = node.get("defs").and_then(DocNode::entries).unwrap_or(&[]);
    for (name, entry) in defs {
        let path = entry_path(depth, &name.name);
        let refuse = |code, message: &str| {
            DocProblem::new(path.clone(), code, message).with_source(entry.source)
        };
        let why = "an environment entry is {kind, value}, with a definition kind";
        if !RowName::is_identifier(&name.name) {
            problems.push(refuse(
                DocProblemCode::BadName,
                "an entry's name is a Name, an ASCII identifier",
            ));
        }
        let (Some(kind), Some(value)) = (entry.get("kind"), entry.get("value")) else {
            let code = if entry.entries().is_some() {
                DocProblemCode::MissingField
            } else {
                DocProblemCode::WrongKind
            };
            problems.push(refuse(code, why));
            continue;
        };
        let Some(kind) = kind.as_text().and_then(DefinitionKind::from_name) else {
            problems.push(refuse(DocProblemCode::UnknownVariant, why));
            continue;
        };
        env.definitions.insert(
            name.name.clone(),
            EnvironmentEntry {
                kind,
                value: value.clone(),
            },
        );
    }
    env
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::read_yaml_tree;

    #[test]
    fn an_environment_is_read_level_by_level() {
        let node = read_yaml_tree(
            "{defs: {a: {kind: sig, value: f64}, b: {kind: flow, value: 1}, c: 3, d: {kind: sig}, e-f: {kind: sig, value: bool}}, parent: {defs: {a: {kind: config, value: {k: 1}}}}}",
        )
        .unwrap();
        let (env, problems) = DefinitionEnvironment::read(&node);
        let problems: Vec<(String, DocProblemCode)> = problems
            .iter()
            .map(|p| (p.path.to_string(), p.code))
            .collect();
        assert_eq!(
            problems,
            [
                ("$env[0].b".to_string(), DocProblemCode::UnknownVariant),
                ("$env[0].c".to_string(), DocProblemCode::WrongKind),
                ("$env[0].d".to_string(), DocProblemCode::MissingField),
                ("$env[0].e-f".to_string(), DocProblemCode::BadName),
            ]
        );
        assert_eq!(env.definitions.keys().collect::<Vec<_>>(), ["a", "e-f"]);
        let levels = env.levels();
        assert_eq!(levels.len(), 2);
        assert_eq!(levels[1].definitions["a"].kind, DefinitionKind::Config);
        let (_, problems) = DefinitionEnvironment::read(&DocNode::text("x"));
        assert_eq!(problems[0].code, DocProblemCode::WrongKind);
    }

    #[test]
    fn values_are_written_documents_by_name() {
        let values = TemplateValues::new().with("gain", DocNode::text("f64"));
        assert_eq!(values.0["gain"], DocNode::text("f64"));
    }
}
