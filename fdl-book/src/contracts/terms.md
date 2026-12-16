# Terms, Types and Judgements

## Terms

| Term | Meaning |
|----|----|
| **row** | static data: `Row = {Name → Value}` |
| **row process** | a transformation of an input row into an output row |
| **row process flow** | a row process assembled from a series of transactions, each acting on the flow's row state; a flow is itself a row process |
| **row contract** | the structural type of a row: the columns it declares, and whether it admits others ([RowContract](row-contract.md)) |
| **row process contract** | the contract of a row process: given a row of its `accepts` row contract, it yields a row of its `yields` row contract ([RowProcessContract](row-process-contract.md)) |
| **row process flow contract** | the contract of a row process flow: a row process contract, and the transactions that build it ([RowProcessFlowContract](row-process-flow-contract.md)) |
| **row state** | the row a flow carries: its input, then each stage's result, then its output |
| **op** | the process-shaped slot in a transaction: the contract (`accepts`, `yields`) that the wrapped process must fit, and optionally the process that fills it, by name |

Every formal symbol the rules use is explained, with how to read it aloud, in [Notation](notation.md). Worked examples that exercise every rule, each checked by a test, are in [Annotated Examples](../examples/index.md).

## Semantic Base Types

These base types participate in correctness: the judgements and the validity of a contract depend on their values.

```text
Name         an ASCII identifier, [A-Za-z_][A-Za-z0-9_]*: a column, namespace or definition name
             (see Why Names Are Identifiers, below)
Path         Names joined by '.': a column of a row, or of a namespace inside it (bundle.image)
             OpPath is a Path in an op's row; OuterPath and OutPath are Paths, in the row the context gives.
             In a transaction a path's links may be marked '?' (meta?.host): see Marks, in RowTransactionContract.
TypeName     an external type's name, registered with the value library
DKind        fdl's element kinds: float, int, bool
DType        fdl's dtypes, a closed list, each of one DKind (see Why fdl Owns Its Dtypes, below):
               float: f64, f32, flex32, f16, bf16
               int:   i64, i32, i16, i8, u64, u32, u16, u8
               bool:  bool
ProcessName  a bound name, resolved by a process library
CheckName    a bound name, resolved by a check library
             A bound name is snake_case segments joined by `::`:
             Segment ("::" Segment)*,  Segment = [a-z][a-z0-9_]*.
             e.g. gaussian_blur, vision::denoise::nl_means
```

Free-form data, such as a check's or a process's parameters, or a `value_node` column, is a tree of `ValueNode`s:

```text
ValueNode
  = Null
  | Bool(Bool)
  | Number(Float)
  | Text(Text)
  | List([ValueNode])
  | Map({Text → ValueNode})

ConfigValue := ValueNode::Map
```

- `ValueNode`: A node of free-form data. A tree of values held as a data structure, not text: whatever the document's syntax, the semantic value holds the nodes, and turning it into a typed value is a traversal, never a parse.
  - `Null`: No value.
  - `Bool`: True or false.
  - `Number`: A number: any IEEE-754 double, NaN, Infinity and -Infinity included.
  - `Text`: A string.
  - `List`: An ordered list of nodes.
  - `Map`: Nodes by key; keys are strings.
- `ConfigValue`: A check's or a process's parameters: always a `Map`, never a bare value or a list.

`ValueNode` is a restriction of the CBOR data model (RFC 8949): its cases are CBOR's null, booleans, floating-point numbers, text strings, arrays, and maps with text keys. CBOR's other items (integers as such, byte strings, tags, non-text keys) are not `ValueNode`s, and are refused where one is read. Every case also has a YAML form, NaN and the infinities included (`.nan`, `.inf`, `-.inf`), so documents write `ValueNode`s directly; JSON can carry one only when its numbers are finite.

### ValueNode Equality

When two `ValueNode`s are one value. This is what "configs are equal" means in CheckRef equality ([RowContract](row-contract.md)), and what the round-trip laws compare with ([Reading and Writing](../documents/reading-and-writing.md#ir_to_doc-and-write_template)). It is a rule about contracts' parts; row values still have no equality ([Values Have No Equality](row-contract.md#values-have-no-equality)).

```text
v₁ = v₂ on ValueNodes   ⇔   the same case, and
  • Null:       always
  • Bool, Text: the same value
  • Number:     x₁ = x₂ as doubles,  or both are NaN        (one NaN;  0 = -0)
  • List:       the same length, equal element by element
  • Map:        the same keys, equal value by value          (order plays no part)
```

- It is an equivalence, NaN included, so a set of checks is well defined, and meet and join of checks keep their laws when a config holds NaN.
- `.inf` and `".inf"` are different values (a `Number` and a `Text`); so are `.inf` and `null`, which JSON would write alike.
- Why one NaN, and `0 = -0`: a config is compared to merge or keep checks, not to compute with, and no check in sight treats a NaN payload or the sign of zero as a parameter. Equality by bits is the alternative, which a deterministic CBOR encoding would give; it is not taken while no form needs it.

### Why Names Are Identifiers

A `Name` is a letter or `_`, then letters, digits and `_`. Paths, presence marks and templates reserve the other characters a name might want: `.` joins names into a path, `?` marks a link that may be absent (`meta?.host`), and `$` begins a template's own keys (`$ref`, `$env`, `$definitions`).

- **Weighed:** any non-empty text without `.` and `?`, which every Unicode name and every quoted YAML key satisfies; identifiers.
- **Chosen:** ASCII identifiers. A name is never quoted in YAML, never collides with `$ref`, `$env` or `$definitions` (a column named `$ref` would read as a reference), and maps onto a field or variable name in every implementation language, so generated code and bindings need no escaping.
- **What it costs:** a column can't be named in another script, or with spaces or `-` (`learning-rate` is `learning_rate`). Every reader refuses such a name where the document writes it.
- **What is planned:** nothing. Relaxing the rule later would break no document, since every document valid today stays valid; narrowing it later would.

### Why fdl Owns Its Dtypes

A tensor sig's `dkind` and `dtype` come from the list above, and only from it: every reader refuses any other dtype when it reads the document, and `dkind` is its dtype's kind. A value library's own dtypes are mapped onto the list by each implementation.

- **Weighed:** each value library's dtypes, by whatever names it gives them; a closed list fdl owns.
- **Chosen:** the closed list, the dtypes of the value library fdl's Rust crates run on, by snake_case names. A document then means the same to every reader, whatever library it runs on, and a reader can refuse a misspelled dtype (`f23`) when it reads the document, not at run time.
- **What it costs:** a dtype a value library adds is unusable until the list names it. Quantized dtypes have no name yet: a quantized tensor is refused where a row is described ([Future Work](../beyond/future/types-and-presence.md)).

## Judgements

| Form | Name | Reads |
|----|----|----|
| `r ⊨ R releasing M, to d` | satisfaction | row r satisfies contract R with the names M released, validated to depth d |
| `v ⊨ τ to d` | value satisfaction | value v has value type τ, validated to depth d |
| `s₁ ≤ s₂` | sig fit | every value of sig s₁ is a value of s₂: kinds, dkind, dtype and rank exact; tensor axis sizes and scalar limits by inclusion |
| `d ⊨ R to d′` | description satisfaction | row description d satisfies R to depth d′, `Variant` or `Sig`, reading metadata only |
| `τ₁ ≤ τ₂` | value-type fit | every value of τ₁ is a value of τ₂ |
| `C₁ ≤ C₂` | column fit | a column of C₁ can stand where C₂ is wanted |
| `R₁ ≤ R₂` | row fit | every row of R₁ is a row of R₂ |
| `P ≤ op` | process fit | a process of P can fill the op |
| `T wf` | transaction well-formedness | T's parts agree with its op |
| `T applies at R` | applicability | T can act on every row of R |
| `F wf` | flow well-formedness | F's stages fold from its input, and the result, kept to F's output names, fits its output |
| `F prefix-wf` | prefix well-formedness | F's stages fold from its input; its output may not be reached yet |

| Function | Name | Yields |
|----|----|----|
| `desc(r)` | description | row r's metadata, without its values |
| `exact(d)` | exact contract | the closed contract, every column Always, every sig exact and every axis size fixed, that rows of description d satisfy |
| `C₁ ∨ C₂` | column join | the strongest column both C₁ and C₂ fit, if there is one |
| `C₁ ∧ C₂` | column meet | the weakest column that fits both C₁ and C₂, if there is one |
| `get_T(r)`, `put_T(r, y)` | transaction get and put | the op row T reads from r; r with T's drops, writes and updates from op row y |
| `signature(F)` | flow signature | flow F's label, description, accepts and yields: F seen from outside |
| `T(R)` | result contract | the contract of the rows T produces from rows of R |
| `T[P]` | filled transaction | the row process T makes around a process P |
| `exit(R)` | implicit final select | R kept to the names F.yields declares |
| `fold(R₀)` | stage fold | the stage contracts R₀ … Rₙ of a flow from input R₀ |
| `missing(F)` | shortfall | the output columns F's stages don't yet give |
| `finalize(F)` | the finished flow | F, validated in complete mode, or why its stages don't reach its output |
| `ok(R₀′)` | edit acceptance | whether every earlier stage still applies after an edit to R₀ |
| `permits(policy, c)` | policy permission | whether an InputEditPolicy lets a coercion rule edit input column c |
| `template_to_doc(t, values, scope)` | template to doc | the document template t stands for, with its interface set and references resolved, or its errors |
| `doc_to_template(d)` | doc to template | document d as a template with no definitions; never refuses |
| `ir_of(X)` | IR of a runtime form | the semantic value runtime form X was made from; `ir_of(init(x, env)) = x` |
| `r ↾ R` | restriction | row r with only the names R declares |
| `op_at(T, R)` | op at R | T's op, or, when T has none, the identity on the columns T selects from R |
| `template_signature(t)` | template signature | template t without its stages, and without the private definitions nothing still reaches |
| `interface(t)` | template interface | template t's public root definitions: name, kind, description, bound, value |
| `unbound(t)` | unbound definitions | the definitions of `interface(t)` with no value |
| `doc_to_ir(d)` | doc to IR of d | the semantic value document d converts to, or its errors |
| `ir_to_doc(x)` | IR to doc of x | the document of semantic value x, in canonical form; `doc_to_ir(ir_to_doc(x)) = x` |
| `Σᵢ` | value ids | the value each name holds after stage i |

## Documentation Base Types

These base types carry documentation only. They explicitly do not participate in the judgements: no judgement reads them, and changing one never changes whether a contract is well formed, fits or applies.

```text
Label        one non-empty line of text. Not an identifier: need not be unique.
Markdown     text in Markdown (CommonMark), any number of lines
```
