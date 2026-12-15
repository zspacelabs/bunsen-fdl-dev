# The Base Crate

`bunsen-fdl-base` holds the types every other fdl crate shares, and depends on no bunsen crate and on none of them. Every item is at the crate root (`bunsen_fdl_base::RowName`); the modules are private, so each item has one path:

| Items | Hold | The book's |
|----|----|----|
| `RowName`, `RowPath`, `IntoRowPath`; `RowNameError`, `RowNameProblem` | names and paths; text that breaks their spelling | `Name`, `Path` ([Terms](../contracts/terms.md#semantic-base-types)), unmarked |
| `ValueNode` | free-form data, whose `PartialEq` is ValueNode Equality | `ValueNode`, [ValueNode Equality](../contracts/terms.md#valuenode-equality) |
| `TensorDKind`, `TensorDType` | element kinds and dtypes by their fdl names | `DKind`, `DType` |
| `ValueDescription`, `RowDescription`, `TensorDescription` | a value's kind and metadata, without the value | [Descriptions](../contracts/row-contract.md#descriptions) |
| `RowValueRefusal` | a path, what was expected there, and what was found | |

- **Weighed:** public modules (`bunsen_fdl_base::row_name::RowName`); private modules with every item at the crate root. **Chosen:** the root, as `bunsen-dyn-values` does, and as the rows and templates crates do too: a caller writes one short path, and what a type is and how it relates to its neighbours lives on the type's own docs, which render, rather than in a private module's, which don't. **What it costs:** item names must be distinct across the crate, which explicit type names (`TensorDType`, not `DType`) give anyway.

## The Layering

```mermaid
flowchart BT
  base["bunsen-fdl-base"] --> rows["bunsen-fdl-rows"] --> contracts["bunsen-fdl-contracts"]
  base --> templates["bunsen-fdl-templates"] --> contracts
```

Each arrow points from a crate to one that depends on it. The rows crate, the templates crate and the contracts crate depend on the base crate; rows and templates never depend on each other. A library of op bodies needs rows and not documents; a document tool needs templates and not rows. Both need names, paths and `ValueNode`, so those sit below both.

- **Weighed:** the rows crate owning names and paths, with templates depending on it; the templates crate owning `ValueNode`, with rows depending on it; a copy in each. **Chosen:** a small crate below both, with no bunsen dependency, so a reader of documents builds without a tensor library. **What it costs:** one more crate, and the dtype names held here, apart from the value library they name: a crate that holds tensors maps its dtypes onto `TensorDType`.

## Names and Paths

- **The book's spelling.** A `RowName` is an ASCII identifier, `[A-Za-z_][A-Za-z0-9_]*` ([Why Names Are Identifiers](../contracts/terms.md#why-names-are-identifiers)); any other text is refused. A `RowPath` is names joined by `.`, never empty, and unmarked: a row has no use for a [mark](../contracts/row-transaction-contract.md#marks), which states presence in a transaction's text.
- **Typed errors.** Bad text is a `RowNameError`, naming the input and the rule it broke (`RowNameProblem`), a plain `std::error::Error`; a crate built on bunsen's errors wraps it as the cause of its own.
- **Order.** Paths order name by name, so the paths under one prefix are contiguous; `contains` is the book's `⊑` and `overlaps` its overlap.

## Descriptions and Refusals

- **What was found, without the value.** A `ValueDescription` is the book's: a tensor's or tensor data's dkind, dtype and shape, a scalar's kind, an ext's type name, a namespace as a `RowDescription`, a list as its elements' descriptions. Its `Display` is the description's document form, in flow style.
- **fdl's dtypes.** `TensorDType` is fdl's closed list of fourteen dtypes ([Why fdl Owns Its Dtypes](../contracts/terms.md#why-fdl-owns-its-dtypes)), and `TensorDKind` their three kinds, so a description needs no tensor library: `float` holds `f64`, `f32`, `flex32`, `f16` and `bf16`; `int` holds the signed and unsigned integers; `bool` is `bool` however a device stores it. A crate that holds tensors maps its value library's dtypes onto the list, and refuses one the list doesn't name (a quantized dtype).
- **One refusal shape.** An op body reads its values through unpackers that state what they expect in their own terms (a rank, an element kind; [Rows at Run Time](rows.md#reading-values-in-an-op-body)); contract satisfaction states it as a contract. Both refuse a node by what it is in one shape, `RowValueRefusal`: the path, the expectation as text, and the description found (or nothing). A refused limit or check reads the value, which a description doesn't hold, and says more.
