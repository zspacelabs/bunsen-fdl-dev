/**
 * The fdl model: the IR of contracts, reading documents into it and writing
 * it back, and the judgements of the fdl book: satisfaction to a validation
 * depth, fit, meet and join, transactions and their application, flows,
 * assembly (appending a transaction to a flow under construction), and what
 * changed from one row state to the next.
 *
 * Every function takes plain data or IR values: no I/O, no Node APIs.
 */
export * from "./assembly.js";
export * from "./checks.js";
export * from "./diff.js";
export * from "./flow.js";
export * from "./lattice.js";
export * from "./lens.js";
export * from "./paths.js";
export * from "./problems.js";
export * from "./read.js";
export * from "./runs.js";
export * from "./satisfy.js";
export * from "./text.js";
export * from "./transaction.js";
export type * from "./types.js";
export * from "./validate.js";
export * from "./values.js";
export * from "./write.js";
