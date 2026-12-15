# Deferred

Variants worked out and not taken for now, but not ruled out: each could be taken up later. Each entry says what the variant was, why it isn't taken now, what the spec does instead, and where it was discussed. Their YAML is written in each variant's form, and the spec refuses all of it.

## A Write into an Open Namespace That Releases a Hidden Value

**What it was.** A transaction could update and drop the names an open namespace declares, as in a closed one, and write a name it doesn't declare: whatever value the namespace held under that name, of any type, was released, and the path was bound to the op's output, declared from then on. `ParentOpen` was removed.

```yaml
# meta: open, declaring run_id; a caller may send more in it
- select: {x: image}
  write: {meta.blurred_at: t}    # a hidden meta.blurred_at, if the caller sent one, is released
  drop: [meta.run_id]
  op: …
```

It was sound because an undeclared value has no contract and no value id: no rule promised anything about it, and no stage could read it. Its cost, as it stated it: a caller's hidden value under that name is overwritten, not refused at entry.

**Why not now.** It was weighed, with [creating a namespace by writing into it](#creating-a-namespace-by-writing-into-it), in an accounting of where a transaction may edit inside a namespace, after the select/write design was worked through. The rules in force were kept: a path edit only below namespaces that are closed and Always. The accounting found that with this variant, what a write does depends on what a caller's row holds; under the rules kept, an edit's refusal reads only the namespaces on its own path. Edits anywhere, open namespaces included, remain a possible later extension: one that changes the meaning of no text the spec accepts today.

**What the spec does instead.** A write, update or drop inside an open namespace is refused, `ParentOpen`; its fix is to close the namespace ([Building a Flow](../semantics/building-a-flow.md#cases)). A name a flow reads there undeclared, rule Extend declares on the flow's input, and the caller is checked for it at entry ([Rule Extend](../semantics/building-a-flow.md#rule-extend-a-read-of-a-column-new-to-the-flow-joins-its-input)). Allowing edits there by stating what a namespace doesn't hold is [Future Work](future/rows-and-transactions.md).

**Links.** [#39](https://github.com/zspacelabs/bunsen-fdl-dev/pull/39), closed unmerged, its branch kept for a later extension; [#12](https://github.com/zspacelabs/bunsen-fdl-dev/issues/12), the issue.

## Creating a Namespace by Writing into It

**What it was.** With `n` a namespace that may be absent, an edit below it would create it or skip it, as its marks said:

- **Unmarked**, `update: {n.x: v}` or `write: {n.z: v}` promised `n` in `T(R)`: where `n` was absent, the edit created it, holding only what the transaction put in it. That was allowed only if every other column `n` declares is Maybe; otherwise it was refused, `ParentWeak`: "`n` requires `y`: write `n` whole".
- **Marked**, `update: {n?.x: v}` promised nothing about `n`: where `n` was present, `n.x` was rebound; where it was absent, the row was unchanged and the op's output discarded.

```yaml
# a: f64;  n: maybe {x: f64, y: maybe f64}
- select: {v: a}
  update: {n.x: v}     # where n is absent, creates it holding x: allowed, since y is Maybe
- select: {v: a}
  update: {n?.x: v}    # rebinds n.x where n is present; elsewhere, nothing
```

It was stated with the namespaces an edit creates, `created(T, R)`, the names it puts in each, `holds(n)`, and whether a target is reached on a row, `reaches(o, r)`; a Project with carry followed the same rule. It was the case [#23](https://github.com/zspacelabs/bunsen-fdl-dev/pull/23) refuses, made applicable. Its cost, as it stated it: `ParentWeak` would depend on a namespace's contract, not only its occurs, so adding a required column to a namespace could refuse an edit it accepted; and a marked edit is quietly a no-op where the namespace is absent.

**Why not now.** It was weighed, with [a write into an open namespace that releases a hidden value](#a-write-into-an-open-namespace-that-releases-a-hidden-value), in the same accounting, and the rules in force were kept. The accounting found that the lens laws, as the spec states them, fail with it: GetPut for an edit that creates a namespace, PutGet for a marked one; under the rules kept they hold. As with edits in open namespaces, edits anywhere remain a possible later extension.

**What the spec does instead.** A namespace is created only by writing it whole ([`write`](../contracts/row-transaction-contract.md#types)). A write or update below a namespace that may be absent is refused, `ParentWeak`; its fix is to make the namespace Always, or to write, update or project it whole ([Building a Flow](../semantics/building-a-flow.md#cases)).

**Links.** [#23](https://github.com/zspacelabs/bunsen-fdl-dev/pull/23), the refusal it would have narrowed; [#12](https://github.com/zspacelabs/bunsen-fdl-dev/issues/12), the issue.

## References in Caller Values

**What it was.** A caller's value for a template's public definition could use references, as the template's own values do, and `template_to_doc` would resolve them. Where they resolve is the open choice; two resolutions were laid out, neither taken:

```yaml
# sig-flow-template: scoring is public; norm and scoring_default are private configs
values:
  scoring: {$ref: norm}
```

- **In the template's root scope.** A caller's reference resolves as a reference written in the template's root would: `{$ref: norm}` names the template's `norm`. It needs nothing beyond the template, and the TypeScript reader once did it. Its cost: a caller can reach the template's private definitions, so the interface leaks. Every private name becomes something a caller may depend on, and renaming or removing one can break a caller.
- **In the caller's scope only.** A caller's reference resolves in the caller's own environment, never in the template's: names in the caller's text belong to the caller, as an environment entry's references resolve in its environment ([Names and Scope](../documents/templates.md#names-and-scope)). It is hygienic: the template's names, private or public, are invisible to it. Its cost: `template_to_doc` needs the caller's environment beside the values, and a rule for where a value's references are checked against their kinds, and how that meets a fragment's insertion into an outer template.

**Why not now.** Neither resolution is needed by the spec's examples, and a value without references is a plain document that every reader reads alike. Refusing them now changes the meaning of no text later: either resolution can be added and gives meaning only to values the spec refuses today.

**What the spec does instead.** A caller's value is reference-free: a plain document of its definition's kind, read before it is substituted. A `{$ref}` in it is refused at the value, `$values.scoring.$ref`; a config keeps the escape `$$ref` for a literal `$ref` key ([`template_to_doc`](../documents/templates.md#template_to_doc-and-doc_to_template)). A caller that wants to share a value between several settings writes it out in each.

**Links.** [Templates](../documents/templates.md#template_to_doc-and-doc_to_template), where caller values are read.
