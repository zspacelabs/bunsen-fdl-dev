# RowProcessContract

## Overview

A row process contract says what a process takes and gives: a row of `accepts` in, a row of `yields` out.

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/c2-row-process-contract.yaml}}
```

- ① What the process **accepts**: an image, and optionally a `sigma`. A process may accept more than it is given (an optional column it can do without), never less.
- ② What it **yields**: an image. It may yield more than is asked of it, never less.

A process fills an op when it accepts at least what the op gives it and yields at least what the op passes on: `P ≤ op`. Every transaction's op, and every flow, presents a contract of this shape.

## Types

```text
RowProcessContract = {
  accepts: RowContract,
  yields: RowContract,
}
```

- `RowProcessContract`: A process: given a row of `accepts`, it yields a row of `yields`.
  - `accepts`: The rows it accepts. A source's is the empty closed row.
  - `yields`: The rows it yields. A sink's is the empty closed row.

### `P ≤ op` (Process Fit: a Process of P Can Fill the Op)

```text
P ≤ op   ⇔   op.accepts ≤ P.accepts   and   P.yields ≤ op.yields
```

Document form: [RowProcessContractDoc](../documents/type-documents.md#rowprocesscontractdoc).
