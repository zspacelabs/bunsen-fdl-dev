# From a Document to a Bound Flow

## The Stages {#pipeline}

The operations of [Reading and Writing](../documents/reading-and-writing.md), with their Rust types:

```text
path ──read──▶ text ──parse_template──▶ XTemplateDoc ──template_to_doc──▶ XDoc ──doc_to_ir──▶ XIr ──try_init──▶ X
                                                                                              │
                                                                                              └──validate──▶ report
```

| Stage | Takes | Gives |
|----|----|----|
| `read` | a path | text |
| `parse_template` | text | `XTemplateDoc` |
| `template_to_doc` | `&XTemplateDoc`, values for its interface, a scope | `XDoc` |
| `doc_to_template` | `XDoc` | `XTemplateDoc`; never fails |
| `doc_to_ir` | `XDoc` | `XIr` |
| `ir_to_doc` | `&XIr` | `XDoc`, canonical; never fails |
| `write_template` | `&XTemplateDoc` | text |
| `validate` | `&XIr`, on a validator | `Result<ValidationReport, …>`; no new value |
| `try_init` | `XIr`, on a binding setup (a validator and a binding environment) | `X`; the semantics' `init` |
| `X::ir` | `&X` | `&XIr`, the IR it was made from; the semantics' `ir_of` |

- **Validators are policy objects**, named `XValidator`: built and configured, then applied to any number of values. `RowProcessFlowContractValidator::new().mode(FlowValidationMode::Prefix).validate(&ir)`. The process flow validator's mode is complete or prefix. A validator holds its mode and, optionally, a binding environment (`.bindings(env)`), and nothing else: reports always carry every problem, and assembly rules belong to append, held by the IR builder.
- **The load API** (file to runtime object) is `read`, `parse_template`, `template_to_doc`, `doc_to_ir`, `try_init`; `try_init` validates internally and returns validation's errors. The standalone validators serve `init` internally and incremental and editing tools; the load API doesn't call them separately.

- **Binding interfaces**: a check library and a process library, each with a validation operation and a construction operation ([Binding](../semantics/binding.md)); process validation returns the process's contract, and the validator judges the fit; a validator may hold them.
- **A library is data; its entries are traits.** `ProcessLibrary` and `CheckLibrary` are concrete registries, written once: a map from name to entry, and libraries mounted under a `::` prefix. Lookup, namespaces and the unknown-name problem are the same for every library. What a user implements is an entry:

```rust
pub trait ProcessEntry: Send + Sync {
    fn contract(&self, config: &ConfigValue) -> Result<RowProcessContract, BindingProblems>;
    fn construct(&self, config: &ConfigValue, ctx: &InitContext) -> Result<Box<dyn RowProcess>, ConstructError>;
}

pub trait CheckEntry: Send + Sync {
    fn validate(&self, config: &ConfigValue, value_type: &ValueType) -> Result<(), BindingProblems>;
    fn construct(&self, config: &ConfigValue, ctx: &InitContext) -> Result<Box<dyn ValueCheck>, ConstructError>;
}

pub struct BindingEnvironment {
    pub processes: ProcessLibrary,
    pub checks: CheckLibrary,
}
```

- **Construction takes an injected context** (`InitContext`: the devices and resources a runtime object may use); an entry never conjures a device. A flow-backed entry carries its own binding environment ([A Process That Is a Flow](../semantics/binding.md#a-process-that-is-a-flow)).
- **Loading**. The pathway from a source to a runtime object is called loading. An operation that ends after binding, giving an initialized runtime object, is named a version of `init`, as in burn: the semantics' `init` itself, and the Rust method is `try_init(…) -> Result<X, …>`, matching burn's `ModuleInit::try_init`. An end-to-end call is a `try_init` too, not a `From`-family name such as `init_from`, which would suggest a conversion with no init parameters.
- **The loader** is a policy object, like the validators: built and configured once, then used for any number of loads. It is named per concept, `XLoader`, and holds the binding environment, the validator (complete mode by default) and the template scope. A source is a file, text, or an `XTemplateDoc`; values for a template's interface are given per load.

```rust
let loader = RowProcessFlowContractLoader::new(binding_environment)
    .validator(validator)                     // optional
    .scope(definitions);                      // optional: outside definitions for templates
let flow = loader.try_init(source)?;                 // parse_template, template_to_doc, doc_to_ir, try_init
let flow = loader.try_init_with(source, values)?;    // with values for the template's interface
```

## Builders {#builders}

A builder holds one form of a concept and keeps it valid under its policy while it is edited. The names follow one pattern:

```text
{Thing}Builder::build_{thing}()                     -> Result<{Thing}, …>
{Thing}TemplateBuilder::into_doc_builder()          -> Result<{Thing}DocBuilder, …>
{Thing}TemplateBuilder::into_ir_builder()           -> Result<{Thing}IrBuilder, …>
{Thing}IrBuilder::try_init(…)                       -> Result<{Thing}, …>
```

| Builder | Holds | Checks on each edit |
|----|----|----|
| `XTemplateBuilder` | `XTemplateDoc` | template validity ([Templates](../documents/templates.md)); its validation policy may add more |
| `XDocBuilder` | `XDoc` | its Doc field rules |
| `XIrBuilder` | `XIr` | its validator: prefix mode for a flow under construction |

- **Late binding: the template builder.** It edits a template, definitions and references included. Values for its interface are given to it as they become known. Its validation policy says how much it checks:
  - `Structure` (the default): template validity only, on every edit, whether or not the template has unbound definitions.
  - `Instantiated(validator)`: also `template_to_ir` after every edit, with the values it has been given and the definitions' own, and the given IR validator in prefix mode. A stage that depends on an unbound definition is reported as unchecked, depending on that definition, not refused.
- **Early binding: the IR builder.** It appends to an IR and validates at once. It holds no definitions or references. Its validator decides how far checking goes: contracts only, or binding too when the validator holds the binding environment, so an unknown process is refused at append rather than at `try_init`.
- **From late to early.** `into_doc_builder()` and `into_ir_builder()` apply `template_to_doc` (and `doc_to_ir`) to the template builder's content, with the values it holds. This is where an unbound definition, a value of the wrong kind or outside its bound, or an unresolved reference is refused; the IR builder's validator then judges the result.
- **The composed path** is `template_builder.into_ir_builder()?.try_init(…)`.
- **Inserting a fragment.** A transaction template appended to a flow template is read with the flow's definitions as its scope; its interface is frozen into its stage on insert ([Templates](../documents/templates.md#a-fragment-inserted-into-a-template)).

