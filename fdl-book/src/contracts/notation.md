# Notation

The type definitions of [Contracts](index.md) and [Semantics](../semantics/index.md) are the semantic model. The `{TYPE}Doc` types of [Type Documents](../documents/type-documents.md) are the authored form, rendered as YAML, and `doc_to_ir` maps one to the other; they use this notation too. The rules use standard mathematical notation; every symbol is listed here, with how to read it aloud. Each block of type definitions is followed by a nested list explaining its types, their cases, and their fields. Names defined in the parts themselves (`reads(T)`, `fold`, `live`, …) are defined where they appear, and listed in the judgement and function tables of [Terms, Types and Judgements](terms.md).

## Types

- `T = { f: A, … }` *“T is a record of …”*: A record: named fields, each with a type. Field names are the serialized names. e.g. `CheckRef = { check: CheckName, config: ConfigValue }`
- `T = A { … } | B(X) | C` *“T is A, or B of X, or C”*: A variant: exactly one of the cases. A case carries a record, one value, or nothing. Case names are PascalCase; serialized, snake_case (`Tensor` → `tensor`). e.g. `Occurs = Always | Maybe`
- `{K → V}` *“map from K to V”*: A finite map: each key of type K has one value of type V. A type, not a function. e.g. `columns: {Name → ColumnContract}`
- `[T]` *“list of T”*: An ordered list. e.g. `stages: [RowTransactionContract]`
- `Set(T)` *“set of T”*: An unordered collection without repeats. e.g. `drop: Set(OuterPath)`
- `T := U` *“T is defined as U”*: A type alias: T names an existing type. e.g. `ConfigValue := ValueNode::Map`
- `T::C` *“T’s case C”*: The values of variant T in case C. e.g. `ValueNode::Map`
- `F(T)` *“F of T”*: A type with a type parameter: written once, for any T. e.g. `Slot(SigTemplateDoc)`
- `T?` *“optional T”*: A value of T, or nothing. e.g. `label: Label?`
- `ℕ, Bool, Text` *“naturals, booleans, text”*: The numbers 0, 1, 2, …; true or false; strings. e.g. `Stage(ℕ)`
- `ℤ` *“integers”*: …, −1, 0, 1, …. e.g. `min: ℤ?`
- `Float` *“float”*: An IEEE-754 double: NaN, Infinity and -Infinity included. e.g. `Number(Float)`

## Values and Maps

- `x.f` *“x’s f”*: Field f of record x. e.g. `R.undeclared`
- `m(k)` *“m at k”*: The value map m holds at key k. Defined only when k is a key of m. e.g. `R(c) = R.columns(c)`
- `xs[i]` *“the i-th of xs”*: Element i of a list, counting from 1. e.g. `Tᵢ = F.stages[i]`
- `dom(m)` *“domain of m”*: The set of m’s keys. e.g. `dom(select) = names(op.accepts)`
- `cod(m)` *“values of m”*: The set of values m holds (its image, not its value type). For a binding map like `select`, the names on its source side. e.g. `reads(T) = cod(select)`
- `paths(R)` *“paths of R”*: Every column R declares, by path, namespaces' columns included ([RowContract](row-contract.md)). e.g. `bundle.image ∈ paths(R)`
- `p ⊑ q` *“p contains q”*: Path p is q, or a prefix of it. e.g. `bundle ⊑ bundle.image`
- `overlap(p, q)` *“p and q overlap”*: One contains the other. e.g. `overlap(bundle, bundle.mask)`
- `names(R)` *“names of R”*: The column names R declares: `dom(R.columns)` ([RowContract](row-contract.md)). e.g. `o ∈ names(R)`
- `{k ↦ v, …}` *“k maps to v”*: A map literal. e.g. `{ c ↦ op.accepts(h) }`
- `{ k ↦ v | cond }` *“k maps to v, for every k where cond”*: A map built from a condition: one entry for each k that makes cond true. e.g. `{ o ↦ R(K(o)) | o ∈ dom(K) }`
- `a ∨ b` *“a join b”*: The strongest contract both a and b fit; on columns, types, sigs and rows. e.g. `F64{0..4} ∨ F64{6..9} = F64{0..9}`
- `m⁻¹` *“m inverse”*: The map m read backwards, for a one-to-one m. e.g. `update = select⁻¹`
- `a ∧ b` *“a meet b”*: The weakest contract that fits both a and b; on columns, types and sigs. e.g. `F64{0..10} ∧ F64{−5..4} = F64{0..4}`
- `r ↾ R` *“r restricted to R”*: Row r with only the names contract R declares. e.g. `r ↾ F.accepts ⊨ F.accepts to d`
- `m − S` *“m without S”*: Map m with the keys in set S removed. On a RowContract, it acts on its columns. e.g. `R − drop`
- `m ⊎ m′` *“m joined with m′”*: The union of two maps whose keys don’t overlap. Used only where the keys are known to be disjoint. e.g. `R₀ ⊎ { c ↦ q }`
- `x ↦ y` *“x goes to y”*: Outside a map literal: a function, taking x to y. e.g. `T[P] : r ↦ r′`
- `x : A` *“x has type A”*: States the type of a name. e.g. `Σᵢ : {Name → ValueId}`
- `a ← b` *“a gets b”*: In comments on binding maps: the target takes its value from the source. e.g. `outer name ← op name`

## Sets

- `{a, b}` *“the set of a and b”*: A set literal.
- `x ∈ S` *“x in S”*: x is a member of S. e.g. `c ∈ dom(r)`
- `x ∉ S` *“x not in S”*: x is not a member of S. e.g. `o ∉ names(R)`
- `S ∪ S′` *“S union S′”*: Everything in either set. e.g. `writes(T) ∪ updates(T)`
- `S ∩ S′` *“S intersect S′”*: Everything in both sets. e.g. `dom(update) ∩ drop = ∅`
- `S ⊆ S′` *“S is a subset of S′”*: Everything in S is in S′. e.g. `cod(write) ⊆ names(op.yields)`
- `∅` *“empty”*: The empty set. e.g. `M ∩ dom(r) = ∅`

## Logic

- `A ⇔ B` *“A if and only if B”*: Defines the left side: A holds exactly when B does. e.g. `open(R) ⇔ R.undeclared = Allow`
- `A ⇒ B` *“if A then B”*: Whenever A holds, B must hold. e.g. `o ∈ drop ⇒ o ∈ names(R)`
- `and, or, for every`: Written in words, with their usual meaning.
- `• …` *“and each of these”*: A bulleted list of conditions under a definition: all of them must hold.
- `where`: Defines names used earlier in the same formula. e.g. `fold(R₀) = R₀ … Rₙ where Rᵢ = Tᵢ(Rᵢ₋₁)`
- `a = b` *“a equals b”*: Equal as data: the same structure, field by field. e.g. `R₀′ = R₀`

## Relations

- `a ≤ b` *“a fits b”*: a can stand wherever b is wanted. Defined separately for occurrence (`Always ≤ Maybe`), value types, columns, row contracts and processes; see the judgements below. e.g. `R₁ ≤ R₂`
- `a ≰ b` *“a does not fit b”*: Not a ≤ b. e.g. `Rₙ(c).type ≰ q.type`
- `v ⊨ τ` *“v satisfies τ”*: A value or row meets a contract. Followed by `to d`: validated to depth d, a ValidationDepth ([RowContract](row-contract.md)). e.g. `r ⊨ R to Sig`
- `r ⊨ R releasing M` *“r satisfies R, releasing M”*: Satisfaction where the names in set M have been released: r must not hold them, and R’s claims on them are waived. e.g. `rᵢ ⊨ Rᵢ releasing Mᵢ, to d`
- `T wf` *“T is well formed”*: T’s parts agree with each other ([RowTransactionContract](row-transaction-contract.md), [RowProcessFlowContract](row-process-flow-contract.md)). e.g. `F wf`

## Numbering and Naming

- `x₀ x₁ … xₙ` *“x sub i”*: Subscripts number things in order: `Rᵢ` is the row contract after stage i, `R₀` the flow’s input, `Rₙ` after the last stage. `i−1` and `n+1` are the one before and after. e.g. `Rᵢ = Tᵢ(Rᵢ₋₁)`
- `x′` *“x prime”*: A changed or new version of x. e.g. `R₀′, F′`
- `i ∈ a..b` *“i from a to b”*: Each whole number from a to b, both included. e.g. `for every i ∈ 1..n`
- `a … b` *“a through b”*: Everything in order from a to b. In types and records, “and the rest”. e.g. `T₁ … Tₙ`
- `τ, Σ` *“tau”, “sigma”*: Greek letters are names like any other: τ for a value type, Σ for the value-id map.

## Letters

Single letters stand for the same kind of thing throughout:

| Letter | Stands for | Letter | Stands for |
|----|----|----|----|
| `R` | a RowContract | `r` | a row |
| `C` | a ColumnContract | `c` | a column name |
| `τ` | a value type | `v` | a value |
| `P` | a RowProcessContract | `T` | a RowTransactionContract |
| `F` | a RowProcessFlowContract | `K` | a Project's map |
| `o` | an outer name (in the flow's row) | `h` | an op name (in the op's row) |
| `d` | a validation depth | `M`, `S` | sets of names |
| `m` | a map | `q` | the column contract a stage needs |
