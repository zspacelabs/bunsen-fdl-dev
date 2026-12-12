# Libraries

Discussed in [#13](https://github.com/zspacelabs/bunsen-fdl-dev/issues/13).

- **Reference libraries**: definitions shared across documents. A template takes outside definitions only as an environment given by its user: a lexical chain of definition maps, falling through to their parents ([Templates](../documents/templates.md)). A library mechanic would need more than that chain: scopes chained across documents with visibility (what a library exports), imports that name them, and a built-in namespace for process binding. A document is a fragment of the larger system that would hold them, and that system is not specified here.
