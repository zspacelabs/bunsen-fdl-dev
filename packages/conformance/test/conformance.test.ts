// The conformance corpus (conformance/ at the repository root), run by
// TypeScript: every case's result against its expected file. With
// FDL_CONFORMANCE_BLESS=1 (`pnpm run conformance:bless`) it writes the
// expected files instead, and removes those no case has, so a change in an
// outcome shows up as a diff in review.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PROBLEM_CATEGORIES, PROBLEM_CODES, REFUSAL_CASES } from "@fdl/model";
import { parseYaml, YAML_PROBLEM_CODES } from "@fdl/yaml";
import { describe, expect, test } from "vitest";
import {
  type Case,
  CORPUS,
  CorpusError,
  caseFiles,
  type Doc,
  expectedFile,
  expectedText,
  OPERATIONS,
  type Operation,
  type Outcome,
  outcomeDoc,
  REPO,
  readCase,
  readInput,
  run,
  same,
} from "./corpus.js";

const BLESS = process.env.FDL_CONFORMANCE_BLESS === "1";

/** The operations this runner doesn't run, each with why. TypeScript runs every one. */
const SKIPPED: Partial<Record<Operation, string>> = {};

const FILES = caseFiles();
const CASES = FILES.flatMap((f) => f.cases);

function expectedDoc(c: Case): Doc {
  const file = join(CORPUS, expectedFile(c));
  if (!existsSync(file)) throw new Error(`no expected file ${expectedFile(c)}: run pnpm run conformance:bless`);
  return parseYaml(readFileSync(file, "utf8"));
}

describe("the corpus", () => {
  test("has case files, and cases of every operation", () => {
    expect(FILES.length).toBeGreaterThan(0);
    const counts = Object.fromEntries(OPERATIONS.map((op) => [op, CASES.filter((c) => c.operation === op).length]));
    for (const op of OPERATIONS) expect(counts[op], op).toBeGreaterThan(0);
    console.info(`conformance: ${CASES.length} cases`, counts);
  });

  test("no case is skipped", () => {
    const skipped = CASES.filter((c) => SKIPPED[c.operation]);
    for (const c of skipped) console.info(`skipped ${c.file}/${c.id}: ${SKIPPED[c.operation]}`);
    expect(skipped.length).toBe(0);
  });

  test("every expected file is a case's", () => {
    const wanted = new Set(CASES.map(expectedFile));
    const dir = join(CORPUS, "expected");
    const found = existsSync(dir)
      ? readdirSync(dir, { recursive: true, encoding: "utf8" })
          .filter((p) => p.endsWith(".yaml"))
          .map((p) => join("expected", p))
      : [];
    const orphans = found.filter((p) => !wanted.has(p)).sort();
    if (BLESS) {
      for (const p of orphans) rmSync(join(CORPUS, p));
      for (const d of readdirSync(dir))
        if (!readdirSync(join(dir, d)).length) rmSync(join(dir, d), { recursive: true });
      return;
    }
    expect(orphans, "expected files no case has: run pnpm run conformance:bless").toEqual([]);
  });

  test("the book's list of problem codes is the implementation's, each code with its category, and the corpus's codes are on it", () => {
    const page = readFileSync(join(REPO, "fdl-book/src/documents/problems.md"), "utf8");
    const rows = [...page.matchAll(/^\| `([a-z_]+)` \| ([a-z]+) \|/gm)].map((m) => [m[1], m[2]] as const);
    const book = new Map(rows);
    expect(book.size, "a code listed twice").toBe(rows.length);
    const categories = [...page.matchAll(/^\| `([a-z]+)` \| [A-Z]/gm)].map((m) => m[1]);
    expect(categories).toEqual(PROBLEM_CATEGORIES);
    const ts = new Map<string, string>([...Object.entries(YAML_PROBLEM_CODES), ...Object.entries(PROBLEM_CODES)]);
    // A code both lists hold (integer_out_of_range) has one category.
    for (const [code, category] of Object.entries(YAML_PROBLEM_CODES)) expect(ts.get(code), code).toBe(category);
    expect(Object.fromEntries([...book].sort())).toEqual(Object.fromEntries([...ts].sort()));
    const dir = join(CORPUS, "expected");
    const used = new Set<string>();
    for (const p of readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((p) => p.endsWith(".yaml"))) {
      const o = parseYaml(readFileSync(join(dir, p), "utf8")) as Doc;
      for (const problem of o.problems ?? []) if (problem.code !== undefined) used.add(problem.code);
    }
    for (const code of used) expect(book.has(code), `${code} is not on the book's list`).toBe(true);
  });

  test("the book's refusal cases are the implementation's, each with its category, and the corpus's cases are on it", () => {
    const page = readFileSync(join(REPO, "fdl-book/src/semantics/building-a-flow.md"), "utf8");
    const section = page.slice(page.indexOf("\n## Refusal Records"));
    // Its table of messages and fixes: `| `Case`(, when) | category | message | fix |`, a case on one row or more.
    const rows = [...section.matchAll(/^\| `([A-Z][A-Za-z]+)`[^|]* \| ([a-z]+) \|/gm)].map(
      (m) => [(m[1] as string).replace(/[A-Z]/g, (c, i) => (i ? "_" : "") + c.toLowerCase()), m[2] as string] as const,
    );
    const book = new Map<string, string>();
    for (const [kase, category] of rows) {
      expect(book.get(kase) ?? category, `${kase}: one category on every row`).toBe(category);
      book.set(kase, category);
    }
    expect(Object.fromEntries([...book].sort())).toEqual(Object.fromEntries(Object.entries(REFUSAL_CASES).sort()));
    const dir = join(CORPUS, "expected");
    for (const p of readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((p) => p.endsWith(".yaml"))) {
      const o = parseYaml(readFileSync(join(dir, p), "utf8")) as Doc;
      for (const problem of o.problems ?? [])
        if (problem.case !== undefined) expect(book.has(problem.case), `${p}: ${problem.case}`).toBe(true);
    }
  });

  test("a malformed case is refused", () => {
    const tpl = { inline: {} };
    expect(() => readCase("f", { id: "x", operation: "fits", template: tpl })).toThrow(CorpusError);
    expect(() => readCase("f", { id: "x", operation: "interface" })).toThrow(/needs 'template'/);
    expect(() => readCase("f", { id: "x", operation: "interface", template: tpl, values: {} })).toThrow(/unknown key/);
    expect(() => readCase("f", { id: "Not-snake", operation: "interface", template: tpl })).toThrow(/snake_case/);
    expect(readCase("f", { id: "x", operation: "interface", template: tpl }).operation).toBe("interface");
  });

  test("an input is one source, with edits made to a copy", () => {
    const none = () => {
      throw new Error("no results");
    };
    const inline = { a: { b: [1, 2] } };
    const x = readInput({ inline, edits: [{ set: "a.b[0]", to: 7 }, { remove: "a.b[1]" }] }, none);
    expect(x.doc()).toEqual({ a: { b: [7] } });
    expect(inline).toEqual({ a: { b: [1, 2] } });
    expect(readInput({ text: "a: 017" }, none).doc()).toEqual({ a: 17 });
    expect(() => readInput({ inline, text: "a: 1" }, none)).toThrow(/one of/);
    expect(() => readInput({ inline, edits: [{ remove: "a.c" }] }, none).doc()).toThrow(/no node/);
    expect(readInput({ result_of: "earlier", key: "a" }, () => inline).doc()).toEqual({ b: [1, 2] });
  });
});

for (const f of FILES) {
  describe(f.name, () => {
    const computed = new Map<string, Outcome>();
    const order = new Map(f.cases.map((c, i) => [c.id, i]));
    /** An earlier case's result: in bless mode as just computed, otherwise from its expected file. */
    const resultOf =
      (before: number) =>
      (id: string): unknown => {
        const i = order.get(id);
        if (i === undefined || i >= before) throw new CorpusError(`result_of ${id}: no earlier case of ${f.name}`);
        const earlier = f.cases[i] as Case;
        const o = BLESS ? outcomeDoc(computed.get(id) as Outcome) : expectedDoc(earlier);
        if (o.outcome !== "accepted") throw new CorpusError(`result_of ${id}: that case isn't accepted`);
        return o.result;
      };
    for (const [i, c] of f.cases.entries()) {
      const skip = SKIPPED[c.operation];
      test.skipIf(skip !== undefined)(`${c.id} (${c.operation})`, () => {
        const got = run(c, resultOf(i));
        computed.set(c.id, got);
        if (c.body.result_equals !== undefined) {
          const claim = readInput(c.body.result_equals, resultOf(i)).doc();
          expect(same(outcomeDoc(got).result, claim), `${c.id}: its result isn't result_equals`).toBe(true);
        }
        if (BLESS) {
          const file = join(CORPUS, expectedFile(c));
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, expectedText(c, got));
          return;
        }
        const want = expectedDoc(c);
        const have = outcomeDoc(got);
        if (!same(have, want)) expect(have).toEqual(want);
      });
    }
  });
}
