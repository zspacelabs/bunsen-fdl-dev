# Templates

Every written document is a **template**: a document that may define names and refer to them. The root definitions it marks `public` are its interface: whoever uses it may give them values, and one without a value must be given one. A template with no definitions and no references is just a document. Templates sit above the [Type Documents](type-documents.md):

```text
text ──parse_template──▶ template ──template_to_doc──▶ document ──doc_to_ir──▶ semantic value
     ◀──write_template──          ◀──doc_to_template──
```

Nothing past the document knows about names: the document and the semantic value are free of references, and every contract rule is judged there ([Validation](validation.md)). YAML anchors and aliases are a different thing: they are YAML syntax, expanded by `parse_template` and never written back ([Reading and Writing](reading-and-writing.md)).

Worked examples: [A Flow](../examples/flow.md) and [Namespaces](../examples/namespaces.md) are each written as a template, then expanded.

## Structure

```text
XTemplateDoc
  the Doc type XDoc, with every position of a nameable kind a Slot,
  and an optional `$definitions` on flows, transactions and row contracts

Slot(T)
  = Inline(T)
  | Ref {
      $ref: Text,
    }

DefinitionsDoc = {
  sig: {Text → DefinitionDoc(SigTemplateDoc)}?,
  type: {Text → DefinitionDoc(ValueTypeTemplateDoc)}?,
  column: {Text → DefinitionDoc(ColumnContractTemplateDoc)}?,
  row: {Text → DefinitionDoc(RowContractTemplateDoc)}?,
  config: {Text → DefinitionDoc(ConfigValue)}?,
}

DefinitionDoc(T) = {
  description: Text?,
  value: T?,
  bound: T?,
  public: Bool?,
}
```

- `XTemplateDoc`: The written form of concept X: `RowContractTemplateDoc`, `RowTransactionContractTemplateDoc`, `RowProcessFlowContractTemplateDoc`, and so on. It is `XDoc` with a `Slot` wherever a value of a nameable kind may stand, and a `$definitions` field on flows, transactions and row contracts.
- `Slot(T)`: A position that takes a T: the value written in place, or a reference to a definition.
  - `Inline`: The value, written in place. Untagged: a slot written as its value is its value.
  - `Ref`: `{$ref: name}`: the definition of that name in scope. A slot is a reference exactly when it is a map whose only key is `$ref`, whatever that key holds: `{$ref: 3}` is a reference whose name isn't text, one problem at its `$ref`. Read as the slot's value instead, it would be refused twice, at the slot and at `$ref` as an unknown key, and neither would name the cause.
- `DefinitionsDoc`: Names defined for a subtree, grouped by kind. Every group may be omitted: `type: {}` is never needed.
  - `sig`: Sigs, used where a column's `sig` stands.
  - `type`: Value types, used as a column's `type`: a sig with its checks, or a row. A column that refers to a type sets its own `occurs`.
  - `column`: Column contracts, used as a column's contract, presence included.
  - `row`: Row contracts, used wherever a row contract stands: `accepts`, `yields`, an op's rows, a column's `row`.
  - `config`: Configs, used as a check's or an op's `config`.
- `DefinitionDoc(T)`: A definition: always this record, since the slot already says it is a definition. Its name is its key, a `Name` ([an ASCII identifier](../contracts/terms.md#why-names-are-identifiers)); its kind, its group. A definition written as a bare value, none of its keys a record key (`x: {tensor: …}`, `x: f64`), is one problem at the definition, with its fix: a definition is a record; to give it a value, write `x: {value: …}`. It is the likely mistake, so it is named once rather than as an unknown key per field. A record with an unknown key beside its own is refused at each unknown key.
  - `description`: What the definition is, for whoever reads or sets it.
  - `value`: Its value: a value of the group's kind, which may itself use references. For a `public` definition, a default the template's user may override. Absent, on a public definition: it is **unbound**, and must be given a value when the template is used.
  - `bound`: What any value of it must fit: the value, and anything it is set to, must satisfy `value ≤ bound` ([RowContract](../contracts/row-contract.md#fit)). Not for `config`, which has no fit. Absent: any value of the kind.
  - `public`: At the root, whether the definition is part of the template's interface, so its user may set it. Omitted: `false`: definitions are private unless exported. A private definition needs a `value`; a public one may leave it out, and is then unbound. Not allowed on a nested definition, which is always private.

```yaml
$definitions:
  sig:
    image_f32: {value: {tensor_data: {dkind: float, dtype: f32, rank: 3}}}
    feature:   {public: true, description: "The sig of the features this flow writes."}
    gain:      {public: true, description: "A gain factor.", bound: {f64: {min: 0, max: 10}}, value: {f64: {min: 0, max: 4}}}
  type:
    finite_image: {value: {sig: {$ref: image_f32}, checks: [{check: finite}]}}
  config:
    blur:      {public: true, description: "Gaussian blur settings.", value: {sigma: 1.5}}
accepts:
  columns:
    image: {type: {$ref: finite_image}}
    prior: {occurs: maybe, type: {$ref: finite_image}}
    mask:  {type: {sig: {$ref: image_f32}, checks: [{check: in_range, config: {lo: 0, hi: 1}}]}}
stages:
  - $definitions:
      column: {out: {value: {type: {sig: {$ref: feature}}}}}
    write: {features: out}
    op:
      process: gaussian_blur
      config: {$ref: blur}
      accepts: {columns: {image: {type: {sig: {$ref: image_f32}}}}}
      yields:  {columns: {out: {$ref: out}}}
```

### Key Order

`$definitions` comes after `label` and `description`, and before every other key of its node. `write_template` emits it there; readers accept any order.

### `$` Keys

- **`$` keys are template syntax.** `$ref` and `$definitions` are the template's own keys. fdl's other keys are `snake_case`, so a `$`-prefixed key never collides with them, and a reader can tell template syntax from the document it stands for at a glance.
- **Inside a config.** A `config` slot is a reference when its map is exactly `{$ref: name}`. A config whose data needs a key `$ref` at its top level writes it `$$ref`; `template_to_doc` turns `$$ref` back into `$ref`. Below a config's top level, `$ref` is data.

### Names and Scope

- **One flat namespace.** The groups give each definition its kind; they are not separate namespaces. A name is defined at most once in a block, whatever its group. A name defined in several groups of one block is one problem, at the block, listing every definition of it in the canonical group order (`sig`, `type`, `column`, `row`, `config`): none is taken as the definition, since none is more the definition than the others, and the order groups are written in means nothing ([Key Order](#key-order)). A reference to the name gives no further problem; each definition is still checked as its own kind.
- **Scope is the subtree.** A `$definitions` block on a flow, a transaction or a row contract is in scope for that node and everything inside it. An inner definition shadows an outer one of the same name, whatever either's kind.
- **Lookup.** A reference resolves to the nearest definition of its name. If that definition's kind isn't the kind its slot takes, the reference is refused; lookup never passes over it to an outer definition of the right kind.
- **Order.** Definitions may refer to each other in any order, within a block and outward, as long as no definition depends on itself.
- **The interface is exported.** The definitions marked `public` in the `$definitions` block at a document's root are what its user may set, each addressed by its name alone; every other definition is private. Nested blocks are private: their definitions shadow and are shadowed, and are never set from outside.
- **Definitions from outside.** A template may be used with definitions it doesn't hold itself: an environment given by its user. It is how a fragment of a larger document is evaluated, such as a transaction stage appended to a flow through a builder, which may refer to the flow's definitions. It is not how a process is called: a call has its own, unspecified mechanism ([Future Work](../beyond/future/libraries.md)).
- **Scope is a lexical chain of environments.** Each environment is a map of definitions by name, falling through to its parent: a template's nested blocks are the inner links, its root block the next, and the environment its user gives the outer ones. Lookup walks the chain from the reference outward. An environment entry's own references resolve in its environment, never in the template's, so a template's definition can't capture a name inside one. Definition names are one namespace; process and check names are others, and are never looked up here.
- **A document is a fragment.** It never names a file, a library or where its environment comes from. Imports, joins of documents and process binding belong to the larger system that uses fdl documents ([Future Work](../beyond/future/libraries.md)).

## Template Validity

A template is **valid** when its structure is sound. Template validity is about names only; it judges no contract rule.

- every reference resolves, in scope, to a definition of the kind its slot takes, in every definition, used or not;
- every definition name is a `Name`, an ASCII identifier;
- no name is defined twice in one block;
- no definition depends on itself;
- every `value` and `bound` is of its group's kind (a `config`'s value is a `ConfigValue`), and `config` definitions have no `bound`;
- a private definition (every definition not marked `public`, and every nested one) has a `value`, and no nested definition is marked `public`;
- a definition's `value` fits its `bound`: `value ≤ bound`. This one is a contract judgement, fit, made on the two definitions alone, with their references resolved.

Each problem is reported at the node it is about, as written, with its code ([Document Problems](problems.md)). A problem inside a definition's value is at its path through `value` (`$definitions.type.t.value.sig.$ref`), once, however many references reach it. A name defined twice is one `duplicate_definition` at the block, its `related` paths every definition of it in the canonical group order; a definition on a cycle is a `depends_on_itself` at the definition, its `related` paths the cycle's others.

`interface(t)` lists the template's public root definitions: each one's name, kind, description, bound and value, if any, in the canonical group order (`sig`, `type`, `column`, `row`, `config`), and within a group as written. The written order of groups is not part of the template: readers accept any order, and `write_template` emits the canonical one. `unbound(t)` is those of them with no value. A template with unbound definitions is valid; it can't yet become a document.

**`interface`, `unbound` and `template_signature` are defined for valid templates.** On an invalid template each gives the template's validity problems instead, as `template_to_doc` does. A public name defined in two groups, for one, makes the template invalid, and neither definition is more its interface than the other. Their user, an editor showing the interface, shows the problems in its place. Given an environment, a template is judged with it, so a fragment whose free references the environment resolves has its interface.

### Checking Around a Failed Value

A reference to a value that failed adds no problem of its own: the value is reported once, where it is, and the reference's slot is **poisoned**. A value fails when it is refused (a caller's value of the wrong kind, a definition whose own value isn't of its kind), when it is missing (an unbound definition), when its name is defined twice, or when the reference to it doesn't resolve. The rest of the definition that holds the poisoned slot is still checked, and a definition holding one has failed in turn, for any reference to it.

```yaml
# b12-template, with values: {image: {tensor: {dkind: float, rank: 3}}}
$definitions:
  row:
    bundle:
      value:
        columns:
          image: {type: {sig: {$ref: image}}}   # poisoned: image was refused, no problem here
          mask:  {tpye: {sig: {$ref: mask}}}    # still checked: unknown_key at …mask.tpye, missing_field at …mask
```

Two problems: `missing_field` at `$values.image.tensor.dtype`, and bundle's own typo; nothing where bundle uses `image`.

- **Weighed:** stop checking a definition at its first reference to a failed value; check around the slot.
- **Chosen:** check around the slot. One run reports every independent problem, so a writer fixes them in one pass, and the order a template is checked in changes no answer.
- **What it costs:** a reader must tell a poisoned slot from a value written wrong in place: it records the slots it poisons, and leaves out the problems at or below them when it reads the value that holds them.

## `template_to_doc` and `doc_to_template`

`template_to_doc(t, values, scope)` makes the document a template stands for. It sets each public root definition from `values`, or keeps its own `value`, replaces every reference with the value it names, and drops the `$definitions`. References resolve after values are set, so setting `image` changes every sig, column and row that refers to it. A reference no definition of t resolves is looked up in `scope`, the user's environment; an entry of it is checked against its kind when a reference reaches it, and only then, since the environment is its user's, not the template's. It refuses: an invalid template, which includes one whose body outside any definition isn't of its document's form (an unknown key at the root, say: the result would be no document), though not one that breaks only a field rule there, which is `doc_to_ir`'s ([Form and Field Rules](reading-and-writing.md#form-and-field-rules)); an unbound definition given no value; a value for a definition that isn't in the interface (unknown, private or nested); a value of the wrong kind; a value that holds a reference or a `$definitions` block; and a value that doesn't fit its definition's `bound`. The result holds no references and no definitions. A value can still make a template whose instantiation fails contract validation: whether a setting type-checks is known only after `doc_to_ir` ([Validation](validation.md)).

**A caller's value is a plain document of its kind.** Each of `values` holds no references and no definitions, and is read as its definition's kind before anything is substituted: a value refused there is not substituted, so it is reported once, where the caller wrote it, not wherever the template uses it. Every problem with a caller's value is reported under `$values.<name>`, as an environment entry's is at `$env[d].<name>`: a value of the wrong kind, `values: {smoothing: 2}` for a config, at `$values.smoothing`; a reference inside it, `values: {scoring: {$ref: norm}}`, at `$values.scoring.$ref`; a name not in the interface, or private, at `$values.<name>`; a value outside its definition's bound at `$values.<name>`, naming the bound as related. A `$definitions` block in a caller's value is refused at its key, `$values.<name>.$definitions`, whatever the value's kind, and the rest of the value is still read. The `$` keeps the root apart from every key of the template, as `$env` is: fdl's own keys never start with one ([`$` Keys](#-keys)). The names in a caller's text are the caller's, not the template's: resolved in the template's scope they would reach its private definitions, and make them part of its interface. How references in a caller's value could be evaluated is [Deferred](../beyond/deferred.md#references-in-caller-values). A config given as a value keeps the documents' escape, since the same reader reads it: `$$ref` at its top level is a literal `$ref` key ([`$` Keys](#-keys)).

`doc_to_template(d)` is the document as a template: one with no definitions and no references. It never refuses.

```text
template_to_doc(doc_to_template(d), {}, {})   = d     for every document d
parse_template(write_template(t))             = t     for every template t
template_to_ir                                = doc_to_ir ∘ template_to_doc
ir_to_template                                = doc_to_template ∘ ir_to_doc
```

`template_to_doc` is one-way: the sharing that references expressed is not recovered, and `ir_to_template(template_to_ir(t))` is the canonical form of t's document, written in full.

## Signatures

A flow template's **signature** is what it shows from outside ([RowProcessSignature](../contracts/row-process-signature.md)): its `label`, `description`, `accepts` and `yields`, its interface, and the private definitions those still need.

```text
template_signature(t)   = t without stages, and with only the root definitions in reach(t)

reach(t)   = the least set of root definition names holding
             • every public definition
             • every name referred to in t.accepts or t.yields
             • every name referred to in the value or bound of a definition in reach(t)
```

- The stripping is transitive: a private definition stays if a kept definition's `value` or `bound` refers to it, however far down the chain, and goes otherwise, along with every definition only it reached.
- Nothing of the interface is lost: `interface(template_signature(t)) = interface(t)`, so a signature can be set exactly as its flow can.
- It commutes with resolving: for any values v and scope s, `template_to_doc(template_signature(t), v, s)` is the signature of `template_to_doc(t, v, s)`.

The flow:

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/sig-flow-template.yaml}}
```

- ① `image` and `score` are referred to by `accepts` and `yields`: they stay.
- ② `weights` and `norm` are referred to only from the stages: they go.
- ③ `scoring` is public, so it stays, though only a stage uses it: it is part of the interface.
- ④ `scoring_default` is private and unused by the rows, but `scoring`'s value refers to it: it stays, transitively.
- ⑤ The stages go.

Its signature:

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/sig-signature-template.yaml}}
```

## A Fragment Inserted into a Template

A template of any concept is a document in its own right, with its own interface. A transaction written to be appended to a flow is such a document, used with the flow's definitions as its scope:

- **Free references** in the fragment resolve against the scope it is inserted into, which is known when the fragment is read or validated.
- **Insertion freezes the fragment's interface.** Its root becomes the inserted node's nested block, which is private: every definition there keeps the value it was given at insertion, or its own, and one with neither refuses the insertion. Nothing of the fragment's interface joins the outer document's, where two fragments' names would collide.
- **A reference to the outer document's definition** stays a reference: it belongs to the outer document, which may still be set from outside. A fragment that wants something to stay settable refers to an outer definition.

```yaml
# outer flow template, under construction
$definitions:
  sig: {img: {public: true, description: "The sig of the input image."}}

# fragment, read against the outer scope
$definitions:
  config: {k: {public: true, description: "The blur kernel's settings.", value: {sigma: 1.5}}}
op: {process: gaussian_blur, config: {$ref: k}, accepts: {columns: {image: {type: {sig: {$ref: img}}}}}}

# inserted with k = {sigma: 2.0}: the new stage
- $definitions:
    config: {k: {value: {sigma: 2.0}}}
  op: {process: gaussian_blur, config: {$ref: k}, accepts: {columns: {image: {type: {sig: {$ref: img}}}}}}
```
