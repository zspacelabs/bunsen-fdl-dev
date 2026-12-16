# Rows at Run Time

A run's values live in rows. The Rust row is the `bunsen-fdl-rows` crate (every item at its root, `bunsen_fdl_rows::Row`, as in [the base crate](base.md)), which knows no contract: every row-level action of a transaction reads only paths, so each takes plain path data, which the contracts side builds from a transaction or a contract. It depends on bunsen, `bunsen-dyn-values` and [the base crate](base.md), whose names, paths, `ValueNode`, descriptions and refusal shape it uses; a library of op bodies can depend on it without the contracts or the templates.

## The Row

```text
Row          = {RowName → RowNode}                     owned; names in order
RowNode      = Value(RowValue) | Namespace(Row)
RowValue     = Tensor(Arc<DynTensor>) | TensorData(RowTensorData)
             | Bool | I64 | U64 | F64 | String(Arc<str>)
             | ValueNode(Arc<ValueNode>) | Ext(DynValue) | Unit
             | List(RowList)                           RowList = Arc<[RowNode]>
RowTensorData = Arc<TensorData>, of rank 1 or more
```

- **A namespace is a node, not a value**, as in [RowContract](../contracts/row-contract.md): it has no identity, and it is read (`&Row`), removed and put whole. An empty namespace is present, and stays present when its last node leaves.
- **A list is one value.** Its elements are nodes, so an element is a value, a record or a list, and it moves and is released whole.
- **Every value is an immutable, shared handle.** A copy is a refcount bump; a move is a remove. A tensor removed with the row's only handle has one owner, and burn updates it in place; removed from a shared handle, burn copies it on write and the other name keeps the old value.
- **Values have no equality.** The lens laws' `=` is identity: `Row::is_ident` and `RowValue::is_ident`, public so a run can see one value under two names, compare names, structure, and each value's handle (an inline scalar's kind and bits).
- **Paths are unmarked.** A mark states presence in the text and never changes an edit ([Marks](../contracts/row-transaction-contract.md#marks)), so a row has no use for one.
- **No rank 0, for now.** This is burn's restriction ([RowContract](../contracts/row-contract.md#types)): burn has no rank-0 tensor, so a row holds none, and no rank-0 tensor data either, to keep the two alike. The only way to build a `RowTensorData` refuses rank 0, so no row, put or list ever holds such data, and an upload never meets it; an unpacker of rank 0 fails to build. Rank 0 for both is [Future Work](../beyond/future/types-and-presence.md), when burn has it.

## The Row-Level Actions

| Action | Row operation | Takes |
|----|----|----|
| `r(p)` | `get`, `try_read`, `try_read_maybe`, `read_tensor`, `read_tensor_data` | a path |
| `get_T` | `try_pick` | pairs `h ← o`, each shared or moved |
| `put_T` | `try_put_binds`: `try_place` under `RowPlacePolicy::PUT` | the removes (`drop ∪ dom(update)`), pairs `o ← h`, the op row |
| `Project(K)` | `try_project`: `try_place` under `RowPlacePolicy::PROJECT` | pairs `out ← outer`, and `carry` |
| `exit`, `r ↾ R` | `keep` | a keep shape: names, each kept whole or only to a shape of its own |
| release | `try_release_paths` | paths |

- **Each batch edit is one simultaneous function, on `&mut self`.** It validates every path first, then acts. A refused edit leaves the row as it was, and its error names the path and the rule (`RowAccessError`); a consumed op row is gone either way.
- **A pick reads the row as it was.** Moves leave the row after every read, so one source under two targets is one value under two names.
- **What leaves is returned.** A put returns what its removes held and what is left of the op row; a Project, a keep and a release return what they released. Dropping those rows is the release, so a run decides when, and can show them to a monitor.
- **An op body is `Row → Row`** (`RowProcess::try_run`): it owns its input and returns its output, knowing only its own names. A device, and every other setting, is held from construction; only uploading host data takes one.

### One Placing Edit, with a Policy

`put_T` and `Project` both remove some paths and bind targets from sources; they differ in where the sources are and in two places a policy decides. So there is one placing edit, `try_place`, and the two are thin wrappers passing fixed policies:

| | Sources | Absent namespace above a target | Node already at a target |
|----|----|----|----|
| `put_T` (`RowPlacePolicy::PUT`) | the op row, consumed | refused (`ParentAbsent`) | refused (`Occupied`), unless a remove removes it |
| `Project` (`RowPlacePolicy::PROJECT`) | moved out of the row itself | created, empty: the present, closed namespace a contract states | released |

Without `carry`, `Project` also removes every other name of the row. Whatever the policy, a target below a value that stays is refused, and two targets or two removes that overlap are refused.

- **A put whose op output lacks a source is silent.** The target is left absent; an update releases the old value and binds nothing. A required output that is missing is satisfaction's to report, against the op's `yields`, not the row's.
- **Weighed:** a put with a flag that creates absent namespaces; Project as its own operation (the spike's); one edit with a policy. **Chosen:** one edit with a policy object, so the rules the two share (simultaneity, overlap, below a value, what is released) are written once and the differences are named data. **What it costs:** a policy is checked at run time, where two functions would each hard-code theirs.

### The Keep Shape

`exit` keeps what a flow's `yields` declares. The contracts crate translates `yields` into a keep shape node by node: a name kept `whole` (a value, or an open namespace, which keeps its undeclared names) or `only` to a shape of its own (a closed namespace). A shape built from a list of paths is a shortcut for one with no open namespace: each path is kept whole, the namespaces above it only to what is kept below.

## Reading Values in an Op Body

An op body reads its inputs through unpackers that state what it expects in its own types, not the flow's contract:

- **A value of one kind:** `try_read::<T>` (the row keeps the value) and `try_remove::<T>` (the value leaves), for every Rust type a row value converts to: `u64`, `Arc<str>`, `RowTensorData`, a `Tensor<R, K>` of a stated rank and kind, ….
- **A tensor, fluently:** `read_tensor::<R, K>(path)` or `remove_tensor::<R, K>(path)`, then what else the body needs: `.dtypes(&[…])`, a set of dtypes any of which will do (`.dtype(…)` is the set of one), and `.shape(contract, bindings)` with a pattern of bunsen's shape contracts (`["c", "h" = "rows" * "size", "w"]`), whose solved sizes `try_unpack_sizes` returns beside the tensor. The rank and kind are the body's type generics; burn's tensor type has no backend parameter, so there is no backend to state.
- **Tensor data, fluently:** `read_tensor_data(path)` or `remove_tensor_data(path)`, then `.dtypes(…)` or `.dtype(…)` and `.shape(…)`, with the same checks, terminals and refusals, returning a `RowTensorData`.
- **Required or optional, chosen at the call site.** Every typed or fluent read has two terminals. The required one (`try_read`, `try_remove`, `try_unpack`, `try_unpack_sizes`) returns `BunsenResult<T>`: nothing at the path is a `Lookup` refusal, found: none. The optional one, its `_maybe` twin (`try_read_maybe`, `try_remove_maybe`, `try_unpack_maybe`, `try_unpack_sizes_maybe`), returns `BunsenResult<Option<T>>`: nothing there is `Ok(None)`, and only what is there and wrong is an error (`Illegal`). A body reading a column that may be absent picks the optional terminal; it never switches on an error's kind to tell absence from a wrong value.

```text
let (image, [rows]) = input
    .remove_tensor::<3, Float>("x")
    .shape(&WINDOWED, &[("size", 4)])
    .try_unpack_sizes(&["rows"])?;
```

- **One refusal shape.** An unpacker refuses in the base crate's `RowValueRefusal`, the shape contract satisfaction refuses in: the path, what was expected (written like a sig: `{tensor: {dkind: float, rank: 3, shape: [c, h=(rows*size), w]}} where {size: 4}`, with a set of dtypes listed, `dtype: [f16, bf16]`), and a description of what was found, or nothing. A shape contract's own report, naming the axis that failed, is the error's details. A remove that is refused leaves the row as it was.
- **Descriptions.** Every row value, node and row has a description in the base crate's terms. burn's dtypes map to their fdl names, a bool one to `bool` however it is stored. A quantized dtype is not on [fdl's list](../contracts/terms.md#why-fdl-owns-its-dtypes): describing such a value is an `Unsupported` error, which a reader reports in place of a refusal.
- **Weighed:** a typed read per kind with a free-text expectation (the spike's); unpackers that restate the flow's contract; unpackers in the body's own type generics. **Chosen:** the last, since a body is written against its types and may be shared by flows with different contracts; refusals stay comparable with satisfaction's through the shared shape. **What it costs:** an expectation is written twice when a body's types and its op's contract say the same thing; a dtype or shape the contract already guarantees need not be restated, and a body that works at any dtype states none.
- **Weighed,** for a read that finds nothing: one terminal whose absence is an error a caller switches on; one terminal returning an `Option` always; two terminals. **Chosen:** two, so a column's presence is decided where it is read and a required read can't forget to check for `None`. **What it costs:** twice the terminals, each a thin wrapper over one check.

## Errors and Upstream bunsen

The crate builds on bunsen 0.46. Every refusal is a `BunsenError` with a typed cause: `RowAccessError` for the row's structure, `RowValueRefusal` for a value's kind, dtype or shape, the base crate's `RowNameError` for text that is no path. bunsen's errors are being rebuilt upstream; every `BunsenError` the crate builds comes from one private module, so the port at the next bunsen release is local.

Uploading host data keeps its dtype by a workaround: bunsen 0.46's `DynTensor::from_data` builds in the device's default dtype. It is fixed on bunsen's main branch; the workaround and the test that measures the bug go at the next bunsen release.

## Why This Form

Weighed: an owned tree with values as shared handles; every value a `DynValue`; a flat table of leaves by path; a persistent tree with each namespace behind an `Arc`. Chosen: the owned tree. It states the data model directly (a namespace is a node, a list is one value, presence is membership), its kinds are a closed enum a contract matches on, no public signature carries a lifetime, and a move is visible in the code. Every value a `DynValue` gains a codec and byte size for each value, and costs a dyn type per kind and a handle for every typed write; `Ext(DynValue)` keeps that door open. A flat table has no namespace to lend as a row. A persistent tree makes a snapshot O(1), but a held snapshot keeps every value in it alive, which hides a missed release and stops in-place tensor work.

**What it costs.** Cloning a row, or a namespace whole, copies its maps, O(nodes), though never a payload. A persistent tree can follow behind the same API, since the map is private and every bind goes through one function.
