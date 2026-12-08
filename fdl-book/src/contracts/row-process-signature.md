# RowProcessSignature

## Overview

A row process signature is a flow seen from outside: what it accepts and what it yields, with its name and description, and none of its stages. It is what a flow shows to whoever fills an op with it, or lists it in a library.

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/sig-signature-template.yaml}}
```

This is the signature of the flow in [Signatures](../documents/templates.md#signatures), in its template form: the flow's `label`, `description`, `accepts` and `yields`, and those of its definitions that its interface or its rows still need.

## Types

```text
RowProcessSignature = {
  label: Label?,
  description: Markdown?,
  accepts: RowContract,
  yields: RowContract,
}
```

- `RowProcessSignature`: A row process, described from outside.
  - `label`: Its short name.
  - `description`: Prose for the reader.
  - `accepts`: The rows it accepts.
  - `yields`: The rows it yields.

### `signature(F)` (the Signature of a Flow)

```text
signature(F)    = { label: F.label,  description: F.description,  accepts: F.accepts,  yields: F.yields }
contract(S)     = { accepts: S.accepts,  yields: S.yields }          a RowProcessContract
```

- A signature presents the contract `contract(S)`: a flow fills an op exactly when `contract(signature(F)) ≤ op` ([RowProcessContract](row-process-contract.md)).
- No rule reads `label` or `description`; they are for readers, listings and tools.
- Its template form, which keeps the definitions the signature needs, is `template_signature` ([Templates](../documents/templates.md#signatures)).

Document form: [RowProcessSignatureDoc](../documents/type-documents.md#rowprocesssignaturedoc).
