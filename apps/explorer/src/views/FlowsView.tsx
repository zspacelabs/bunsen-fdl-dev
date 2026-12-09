import { useEffect, useMemo, useState } from "react";
import { ExamplePicker } from "../components/ExamplePicker";
import { DocumentProblems, Problems } from "../components/Problems";
import { YamlEditor } from "../components/YamlEditor";
import { exampleText } from "../examples";
import { FLOW_PRESETS, flowPreset } from "../logic/flowPresets";
import { type ColumnLine, checkFlowDocument, flowView, type IdLine, type StageView } from "../logic/flows";

const DEFAULT_ID = "b5-flow";

export interface FlowsViewProps {
  /** The example the route names. */
  readonly example: string | null;
  readonly onSelect: (id: string) => void;
  /** A document handed over by another view, shown when the route names no example. */
  readonly handoff?: string | null;
}

/** Flows: a flow document, folded from `accepts`, stage by stage. */
export function FlowsView({ example, onSelect, handoff = null }: FlowsViewProps) {
  const preset = flowPreset(example);
  const [text, setText] = useState(() =>
    !preset && handoff !== null ? handoff : exampleText(preset?.id ?? DEFAULT_ID),
  );

  useEffect(() => {
    if (preset) setText(exampleText(preset.id));
    else if (handoff !== null) setText(handoff);
  }, [preset, handoff]);

  const view = useMemo(() => flowView(checkFlowDocument(text)), [text]);
  const F = view.document.value;

  return (
    <section>
      <div className="toolbar">
        <ExamplePicker options={FLOW_PRESETS} selected={preset?.id ?? null} onSelect={onSelect} />
        {example !== null && !preset && <span className="warn">No Flows example '{example}'.</span>}
      </div>
      <div className="pair">
        <div>
          <h3>Flow document</h3>
          <YamlEditor label="Flow document" value={text} onChange={setText} />
          <DocumentProblems check={view.document} />
        </div>
        <div>
          <h3>
            The fold{" "}
            {F && (
              <span className={`verdict ${view.wellFormed ? "pass" : "fail"}`}>
                {view.wellFormed ? "well formed" : "not well formed"}
              </span>
            )}
          </h3>
          {!F ? (
            <p className="muted">The document must read before it can be folded.</p>
          ) : (
            <>
              {(F.label !== null || F.description !== null) && (
                <p>
                  {F.label !== null && <strong>{F.label}</strong>} {F.description}
                </p>
              )}
              <div className="card">
                <h4>
                  Entry: <code>R₀ = accepts</code>
                </h4>
                <Columns lines={view.entry} ids={view.entryIds} />
              </div>
              {view.stages.map((s) => (
                <Stage key={s.index} stage={s} />
              ))}
              {view.exit && (
                <div className="card">
                  <h4>
                    Exit: <code>exit(Rₙ) ≤ yields</code>{" "}
                    <span className={`verdict ${view.exit.problems.length ? "fail" : "pass"}`}>
                      {view.exit.problems.length ? "fails" : "holds"}
                    </span>
                  </h4>
                  <Problems source="Misses" problems={view.exit.problems} />
                  {view.exit.released.length > 0 && (
                    <p>
                      Released at the exit: <Names names={view.exit.released} />
                    </p>
                  )}
                  <Columns lines={view.exit.yields} ids={view.exit.out} />
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function Names({ names }: { readonly names: readonly string[] }) {
  return (
    <>
      {names.map((n, i) => (
        <span key={n}>
          {i > 0 && ", "}
          <code>{n}</code>
        </span>
      ))}
    </>
  );
}

/** A row contract's paths, each with its value id when there is one. */
function Columns({ lines, ids }: { readonly lines: readonly ColumnLine[]; readonly ids?: readonly IdLine[] }) {
  if (!lines.length) return <p className="muted">The empty row.</p>;
  const idOf = new Map((ids ?? []).map((l) => [l.path, l.id]));
  return (
    <table className="columns">
      <thead>
        <tr>
          <th>Column</th>
          <th>Occurs</th>
          <th>Type</th>
          {ids && <th>Value id</th>}
        </tr>
      </thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.path}>
            <td style={{ paddingLeft: `${0.6 + l.depth * 1.2}rem` }}>
              <code>{l.path}</code>
            </td>
            <td className={l.occurs === "maybe" ? "muted" : undefined}>{l.occurs}</td>
            <td>
              <code>{l.type}</code>
            </td>
            {ids && (
              <td>
                <code>{idOf.get(l.path) ?? ""}</code>
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Action({ name, items }: { readonly name: string; readonly items: readonly string[] }) {
  if (!items.length) return null;
  return (
    <li>
      <span className="muted">{name}</span> <Names names={items} />
    </li>
  );
}

function Stage({ stage: s }: { readonly stage: StageView }) {
  const a = s.actions;
  const status = { applied: "pass", refused: "fail", not_reached: "unknown" }[s.status];
  return (
    <div className="card">
      <h4>
        Stage {s.index}
        {s.label !== null && (
          <>
            : <code>{s.label}</code>
          </>
        )}{" "}
        <span className={`verdict ${status}`}>{s.status.replace("_", " ")}</span>
      </h4>
      <ul className="actions">
        <Action name="reads" items={a.reads} />
        <Action name="writes" items={a.writes} />
        <Action name="updates" items={a.updates} />
        <Action name="drops" items={a.drops} />
        <Action name={a.carry ? "projects, and carries the rest" : "projects"} items={a.projects} />
        {a.identity && <li className="muted">no op: the identity on what it selects</li>}
        {a.process !== null && (
          <li>
            <span className="muted">process</span> <code>{a.process}</code>
          </li>
        )}
      </ul>
      {s.status === "refused" && (
        <table className="records">
          <thead>
            <tr>
              <th>Case</th>
              <th>Column</th>
              <th>Message</th>
              <th>Fix</th>
            </tr>
          </thead>
          <tbody>
            {s.records.map((r, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: records may repeat.
              <tr key={i}>
                <td className="fail">{r.case}</td>
                <td>
                  <code>{r.column}</code>
                </td>
                <td>{r.message}</td>
                <td>{r.fix}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {s.status === "applied" && (
        <>
          {s.readIds.length > 0 && (
            <p>
              <span className="muted">reads values</span> <Names names={s.readIds} />
            </p>
          )}
          <Columns lines={s.after} ids={s.ids} />
        </>
      )}
    </div>
  );
}
