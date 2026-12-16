#![warn(missing_docs)]

//! # fdl's Template Reader
//!
//! The template layer of fdl, the Flow Description Language: YAML text to
//! typed templates, template validity, interfaces, environments,
//! signatures, and `template_to_doc`, from a template to the document it
//! stands for.
//!
//! ```text
//! text ──read_yaml_tree──▶ DocNode ──read_template──▶ XTemplateDoc
//!                            │
//!                            └──template_to_doc(values, env)──▶ XDoc ──doc_to_ir──▶ …
//! ```
//!
//! - **Pass 1**, YAML to a located tree: [`read_yaml_tree`] gives a [`DocNode`]
//!   tree in which every node and key has a line and column ([`NodeSource`]).
//!   It is the only place YAML's scalar rules are applied: YAML 1.2's core
//!   schema, the core tags, integers within ±(2⁵³ − 1)
//!   ([`MAX_DOCUMENT_INTEGER`]).
//! - **Pass 2**, the tree to a typed document: each document type reads itself
//!   ([`ReadDoc`]) through a [`DocReader`], which collects every problem with
//!   its [`DocPath`] and [`DocProblemCode`] ([`DocProblem`], [`DocProblems`]),
//!   and writes itself back ([`WriteDoc`]).
//! - **One family per form.** Each document type is written once, generic over
//!   a [`DocForm`]: [`PlainForm`] gives the document form (`RowContractDoc`, …)
//!   and [`TemplateForm`] the template form (`RowContractTemplateDoc`, …), with
//!   a [`Slot`] where a reference may stand and `$definitions` where a block
//!   may. [`parse_template`] reads a template; [`doc_to_template`] makes a
//!   document one.
//! - **Templates.** [`template_validity`], [`template_to_doc`], [`interface`],
//!   [`unbound`] and [`template_signature`] read a template's tree, from one of
//!   its roots ([`TemplateRoot`]), with a caller's [`TemplateValues`] and a
//!   [`DefinitionEnvironment`].
//! - **An injected judge.** The two contract judgements templates need, whether
//!   a value is of its kind beyond its form (`doc_to_ir`'s field rules) and
//!   fit, are asked of a [`DefinitionJudge`], which the contract layer
//!   implements; so this crate needs no contract crate, rows crate or bunsen.
//!   The `testing` feature has a stand-in, `StandInDefinitionJudge`.
//!
//! Every item is at the crate root: `bunsen_fdl_templates::DocNode`.
//!
//! ```
//! use bunsen_fdl_templates::{
//!     DocNode,
//!     DocProblemCode,
//!     RowProcessFlowContractTemplateDoc,
//!     parse_template,
//! };
//!
//! let parsed = parse_template::<RowProcessFlowContractTemplateDoc>(
//!     "accepts: {columns: {x: {type: {sig: f64}}}}\n",
//! )
//! .unwrap();
//! assert!(parsed.template.accepts.is_some());
//!
//! let refused = parse_template::<RowProcessFlowContractTemplateDoc>(
//!     "accepts: {columns: {x: {occurs: sometimes, type: {sig: f64}}}}\n",
//! )
//! .unwrap_err();
//! let problem = &refused.problems()[0];
//! assert_eq!(problem.path.to_string(), "accepts.columns.x.occurs");
//! assert_eq!(problem.code, DocProblemCode::UnknownVariant);
//! ```
//!
//! ## Design Rules
//!
//! - **Above the base crate, beside rows.** Names, `ValueNode` and the dtype
//!   list come from `bunsen-fdl-base`; this crate never depends on the rows
//!   crate, nor it on this one.
//! - **Problems are data.** Every refusal is a [`DocProblems`] of
//!   [`DocProblem`]s, each with a path, a code from the book's list and its
//!   related paths, so a tool and another implementation compare them without
//!   reading messages.
//! - **Every problem, once.** Readers go on past a problem, and a template
//!   check goes around a value that failed, so one run reports every
//!   independent problem.

mod config_value;
mod definition_environment;
mod definition_judge;
mod doc_form;
mod doc_node;
mod doc_path;
mod doc_problem;
mod doc_reader;
mod doc_to_template;
mod expansion;
mod flow_doc;
mod row_contract_doc;
mod sig_doc;
mod source_map;
mod template_form;
mod template_queries;
mod yaml_tree;

#[cfg(feature = "testing")]
pub mod testing;

pub use config_value::*;
pub use definition_environment::*;
pub use definition_judge::*;
pub use doc_form::*;
pub use doc_node::*;
pub use doc_path::*;
pub use doc_problem::*;
pub use doc_reader::*;
pub use doc_to_template::*;
pub use expansion::*;
pub use flow_doc::*;
pub use row_contract_doc::*;
pub use sig_doc::*;
pub use source_map::*;
pub use template_form::*;
pub use template_queries::*;
pub use yaml_tree::*;
