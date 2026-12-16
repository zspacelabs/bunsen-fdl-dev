/**
 * YAML for fdl documents: YAML 1.2's core schema, as the Rust crates read it.
 *
 * - Only `true` and `false` (and their `True`, `TRUE` spellings) are
 *   booleans: `y`, `yes` and `on` are text.
 * - Integers are decimal (`017` is 17), `0o17` octal and `0x1f` hex; `1_000`
 *   is text. `.inf`, `-.inf` and `.nan` are numbers.
 * - A date such as `2026-12-07` is text.
 * - The seven core tags are honored (`!!null`, `!!bool`, `!!int`, `!!float`,
 *   `!!str`, `!!seq`, `!!map`): `!!float 1` is the float 1, `!!str 1` the
 *   text "1". Any other tag (`!!binary`, `!!timestamp`, `!mine`) is refused
 *   at its path.
 * - An integer literal beyond ±(2⁵³ − 1) is refused at its path, wherever it
 *   stands, never rounded: within that bound every reader holds an integer
 *   exactly. A float literal is never refused for its size.
 * - A key written twice is refused. A key is text: a scalar key is its text
 *   as written (`0x1f: a` has the key `0x1f`).
 *
 * The result is plain data: null, booleans, numbers, strings, arrays, and
 * objects with string keys. Past this reader an integer and a float are
 * both numbers: whether a literal was an integer decides only the bound
 * above, and a reader of an integer field checks that its number is one.
 */
import { Document, isAlias, isMap, isScalar, isSeq, type Node, parseDocument, type Scalar, visit } from "yaml";

/** The largest integer a document may hold: 2⁵³ − 1, which every reader holds exactly. */
export const MAX_DOCUMENT_INTEGER = Number.MAX_SAFE_INTEGER;

/**
 * The codes of the problems this reader reports, each with its category, as
 * the book's Document Problems lists them: text that isn't YAML, a key
 * written twice, a key that isn't text, a tag fdl doesn't read, a core tag on
 * a text or node it doesn't read, an alias inside the node it names,
 * aliases that expand past the reader's limit, and an integer beyond
 * ±(2⁵³ − 1).
 */
export const YAML_PROBLEM_CODES = {
  yaml_syntax: "malformed",
  duplicate_key: "malformed",
  key_not_text: "malformed",
  unknown_tag: "malformed",
  tag_mismatch: "malformed",
  recursive_alias: "malformed",
  alias_limit: "constraint",
  integer_out_of_range: "unsupported",
} as const;

export type YamlProblemCode = keyof typeof YAML_PROBLEM_CODES;

/** One way a YAML text is not one fdl reads, at a dotted path (`(root)` for the document), with its code. */
export interface YamlProblem {
  readonly path: string;
  readonly code: YamlProblemCode;
  readonly message: string;
}

/**
 * A YAML text fdl can't read: its syntax, a key written twice, a tag other
 * than the core ones, or an integer beyond ±(2⁵³ − 1). Syntax stops at the
 * first problem; tags and integers are each reported, every one at its path.
 */
export class YamlError extends Error {
  override name = "YamlError";
  readonly problems: readonly YamlProblem[];

  constructor(problems: readonly YamlProblem[]) {
    super(problems.map((p) => `${p.path}: ${p.message}`).join("\n"));
    this.problems = problems;
  }
}

const CORE = "tag:yaml.org,2002:";

/** The seven core tags, each with the kind of node it stands on. */
const CORE_KINDS: Readonly<Record<string, "scalar" | "seq" | "map">> = {
  [`${CORE}null`]: "scalar",
  [`${CORE}bool`]: "scalar",
  [`${CORE}int`]: "scalar",
  [`${CORE}float`]: "scalar",
  [`${CORE}str`]: "scalar",
  [`${CORE}seq`]: "seq",
  [`${CORE}map`]: "map",
};

/** A scalar's value; an integer is a bigint until its bound is checked. */
type ScalarValue = null | boolean | bigint | number | string;

/** The core tags of a scalar: what each makes of a text, or undefined for a text it doesn't read. */
const SCALAR_TAGS: Readonly<Record<string, (text: string) => ScalarValue | undefined>> = {
  [`${CORE}null`]: (s) => (/^(?:~|null|Null|NULL|)$/.test(s) ? null : undefined),
  [`${CORE}bool`]: (s) =>
    /^(?:true|True|TRUE)$/.test(s) ? true : /^(?:false|False|FALSE)$/.test(s) ? false : undefined,
  [`${CORE}int`]: coreInteger,
  [`${CORE}float`]: coreFloat,
  [`${CORE}str`]: (s) => s,
};

/** An integer in a core-schema spelling: decimal, `0o` octal or `0x` hex. */
function coreInteger(s: string): bigint | undefined {
  if (/^[-+]?[0-9]+$/.test(s)) return BigInt(s.replace(/^\+/, ""));
  if (/^0o[0-7]+$/.test(s) || /^0x[0-9a-fA-F]+$/.test(s)) return BigInt(s);
  return undefined;
}

/** A float in a core-schema spelling; an integer's digits (`1`) read as a float too, under `!!float`. */
function coreFloat(s: string): number | undefined {
  if (/^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?$/.test(s)) return Number(s);
  if (/^[-+]?\.(?:inf|Inf|INF)$/.test(s))
    return s.startsWith("-") ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
  if (/^\.(?:nan|NaN|NAN)$/.test(s)) return Number.NaN;
  return undefined;
}

function join(path: string, key: string): string {
  return path ? `${path}.${key}` : key;
}

/** A tag as written: `!!float` for a core one, others as they are. */
function written(tag: string): string {
  return tag.startsWith(CORE) ? `!!${tag.slice(CORE.length)}` : tag;
}

/** Builds plain data from the yaml package's node tree, applying the rules above. */
class Reader {
  readonly problems: YamlProblem[] = [];
  /** The collections being read: an alias to one of them would make the data contain itself. */
  private readonly active = new Set<Node>();

  constructor(private readonly doc: Document.Parsed) {}

  private refuse(path: string, code: YamlProblemCode, message: string): void {
    this.problems.push({ path: path || "(root)", code, message });
  }

  read(node: unknown, path: string): unknown {
    if (isAlias(node)) {
      const target = node.resolve(this.doc);
      if (!target) {
        // The yaml package refuses an alias to no anchor first.
        this.refuse(path, "yaml_syntax", `the alias *${node.source} names no anchor`);
        return null;
      }
      if (this.active.has(target)) {
        this.refuse(path, "recursive_alias", `the alias *${node.source} stands inside the node it names`);
        return null;
      }
      return this.read(target, path);
    }
    if (isScalar(node)) return this.scalar(node, path);
    if (isSeq(node)) {
      this.collectionTag(node, "seq", path);
      this.active.add(node);
      const out = node.items.map((x, i) => this.read(x, `${path}[${i}]`));
      this.active.delete(node);
      return out;
    }
    if (isMap(node)) {
      this.collectionTag(node, "map", path);
      this.active.add(node);
      const out: Record<string, unknown> = {};
      for (const pair of node.items) {
        const key = this.key(pair.key, path);
        if (key === null) continue;
        const at = join(path, key);
        if (Object.hasOwn(out, key)) {
          this.refuse(at, "duplicate_key", `the key '${key}' is written twice`);
          continue;
        }
        // Defined, not assigned: a key `__proto__` is data like any other.
        Object.defineProperty(out, key, {
          value: this.read(pair.value, at),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      this.active.delete(node);
      return out;
    }
    // An empty document, or an empty value (`a:`), has no node.
    return null;
  }

  /** A tag on a collection: none, or the core tag of its kind. */
  private collectionTag(node: Node, own: "seq" | "map", path: string): void {
    if (node.tag !== undefined && node.tag !== `${CORE}${own}`) {
      // A core tag of the other kind of node, or of a scalar, doesn't read it; any other tag fdl doesn't read at all.
      this.refuse(
        path,
        Object.hasOwn(CORE_KINDS, node.tag) ? "tag_mismatch" : "unknown_tag",
        `the tag ${written(node.tag)} is not one fdl reads here: a ${own} takes no tag, or !!${own}`,
      );
    }
  }

  /** A key: a scalar's text as written; a tag on it is checked as on a value. */
  private key(node: unknown, path: string): string | null {
    const k = isAlias(node) ? node.resolve(this.doc) : node;
    if (!isScalar(k)) {
      this.refuse(path, "key_not_text", "a key is text; this one is a list or a map");
      return null;
    }
    const text = k.source ?? String(k.value);
    if (k.tag !== undefined) this.scalar(k, join(path, text));
    return text;
  }

  private scalar(node: Scalar, path: string): unknown {
    let v: ScalarValue;
    if (node.tag === undefined) {
      v = node.value as ScalarValue;
    } else {
      const resolve = SCALAR_TAGS[node.tag];
      if (!resolve) {
        this.refuse(
          path,
          Object.hasOwn(CORE_KINDS, node.tag) ? "tag_mismatch" : "unknown_tag",
          `the tag ${written(node.tag)} is not one fdl reads: only YAML 1.2's core tags (!!null, !!bool, !!int, !!float, !!str, and !!seq and !!map on collections)`,
        );
        return null;
      }
      const text = node.source ?? String(node.value);
      const r = resolve(text);
      if (r === undefined) {
        this.refuse(path, "tag_mismatch", `'${text}' is not a ${written(node.tag)}`);
        return null;
      }
      v = r;
    }
    if (typeof v !== "bigint") return v;
    const max = BigInt(MAX_DOCUMENT_INTEGER);
    if (v > max || v < -max) {
      this.refuse(
        path,
        "integer_out_of_range",
        `the integer ${node.source ?? v} is outside ±(2⁵³ − 1), the integers a document may hold for now: it is refused, never rounded`,
      );
      return null;
    }
    // Past the reader an integer is a number; `-0` is the integer 0.
    return Number(v);
  }
}

/** Parses one YAML document into plain data. Throws a {@link YamlError}. */
export function parseYaml(text: string): unknown {
  const doc = parseDocument(text, {
    schema: "core",
    version: "1.2",
    uniqueKeys: true,
    merge: false,
    intAsBigInt: true,
    // The YAML 1.1 tags (`!!binary`, `!!timestamp`, …) stay unresolved, to be refused.
    resolveKnownTags: false,
  });
  const syntax = doc.errors[0];
  if (syntax) {
    // The parser finds a key written twice (keys compared as it resolves them) before this reader does.
    const code = syntax.code === "DUPLICATE_KEY" ? "duplicate_key" : "yaml_syntax";
    throw new YamlError([{ path: "(root)", code, message: syntax.message }]);
  }
  try {
    // The yaml package's own guard against aliases that expand without bound; it also finds an alias to no anchor.
    doc.toJS({ maxAliasCount: 100, mapAsMap: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const code = /excessive alias count/i.test(message) ? "alias_limit" : "yaml_syntax";
    throw new YamlError([{ path: "(root)", code, message }]);
  }
  const reader = new Reader(doc);
  const out = reader.read(doc.contents, "");
  if (reader.problems.length) throw new YamlError(reader.problems);
  return out;
}

/**
 * Writes plain data as YAML that {@link parseYaml} reads back to the same
 * data: non-finite numbers as `.inf`, `-.inf` and `.nan`, and a number with
 * no fraction beyond ±(2⁵³ − 1) (a float: no document integer is that big)
 * in exponent form, `1.8446744073709552e+19`, since written as digits it
 * would be an integer literal the reader refuses.
 */
export function stringifyYaml(value: unknown): string {
  const doc = new Document(value, { schema: "core", version: "1.2" });
  visit(doc, {
    Scalar(_, node) {
      const v = node.value;
      if (typeof v === "number" && Number.isInteger(v) && Math.abs(v) > MAX_DOCUMENT_INTEGER) node.format = "EXP";
    },
  });
  return doc.toString({ lineWidth: 0 });
}
