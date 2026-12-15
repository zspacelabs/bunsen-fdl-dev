import type { Problem } from "../logic/doc";

export interface ProblemsProps {
  /** What found them: `YAML`, `Schema`, `Reader`. */
  readonly source: string;
  readonly problems: readonly Problem[];
}

/** A list of problems, each with its path and its code, if it has one; nothing when there are none. */
export function Problems({ source, problems }: ProblemsProps) {
  if (!problems.length) return null;
  return (
    <div className="problems" role="alert">
      <div className="problems-title">
        {source}: {problems.length} {problems.length === 1 ? "problem" : "problems"}
      </div>
      <ul>
        {problems.map((p, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the same path and message may repeat.
          <li key={i}>
            <code className="path">{p.path}</code> {p.code !== undefined && <code className="muted">{p.code}</code>}{" "}
            {p.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A document check's problems: its YAML error, then the schema's, then the reader's. */
export function DocumentProblems({
  check,
}: {
  readonly check: {
    readonly yamlError: string | null;
    readonly schema: readonly Problem[];
    readonly read: readonly Problem[];
  };
}) {
  return (
    <>
      {check.yamlError !== null && <Problems source="YAML" problems={[{ path: "(text)", message: check.yamlError }]} />}
      <Problems source="Schema" problems={check.schema} />
      <Problems source="Reader" problems={check.read} />
    </>
  );
}
