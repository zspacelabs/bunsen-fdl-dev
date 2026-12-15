import { columnText, originText } from "@fdl/model";
import { useEffect, useMemo, useReducer, useState } from "react";
import { ExamplePicker } from "../components/ExamplePicker";
import { KeyTree, ValueTree } from "../components/KeyTree";
import { Problems } from "../components/Problems";
import { YamlEditor } from "../components/YamlEditor";
import {
  type AppendState,
  appendReducer,
  appendView,
  type ContractView,
  type DefinitionCard,
  flowDocument,
  type LayerView,
  type PolicyState,
  resolvedDocument,
} from "../logic/append";
import { APPEND_PRESETS, appendPreset, presetState } from "../logic/appendPresets";
import { toYaml } from "../logic/doc";
import { CHANGE_LEGEND, valueRows } from "../logic/keyTree";

const DEFAULT_ID = "b6-appends";

export interface AppendViewProps {
  /** The example the route names. */
  readonly example: string | null;
  readonly onSelect: (id: string) => void;
  /** Opens the assembled flow, every reference resolved, in the Flows view. */
  readonly onOpenFlow?: (text: string) => void;
}

/** A set with one member toggled. */
function toggled<T>(s: ReadonlySet<T>, x: T): ReadonlySet<T> {
  const next = new Set(s);
  if (next.has(x)) next.delete(x);
  else next.add(x);
  return next;
}

/**
 * Append: a flow built one transaction at a time. Its definitions and input
 * contract at the top, then its layers, each appended after those above it,
 * with what each changed.
 */
export function AppendView({ example, onSelect, onOpenFlow }: AppendViewProps) {
  const preset = appendPreset(example);
  const [state, dispatch] = useReducer(appendReducer, undefined, () => presetState(preset?.id ?? DEFAULT_ID));
  // Layers whose YAML editor is open, and whose summary shows the whole tree.
  const [editing, setEditing] = useState<ReadonlySet<number>>(new Set());
  const [whole, setWhole] = useState<ReadonlySet<number>>(new Set());
  const [editDefs, setEditDefs] = useState(false);
  const [editInput, setEditInput] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!preset) return;
    dispatch({ type: "load", state: presetState(preset.id) });
    setEditing(new Set());
    setWhole(new Set());
  }, [preset]);

  const view = useMemo(() => appendView(state), [state]);
  const document = useMemo(() => flowDocument(state, view), [state, view]);

  const addLayer = () => {
    setEditing((s) => new Set(s).add(state.nextKey));
    dispatch({ type: "add" });
  };
  const copy = async () => {
    if (document === null) return;
    try {
      await navigator.clipboard.writeText(document);
      setCopied("Copied.");
    } catch {
      setCopied("The browser didn't allow copying: use Download YAML.");
    }
  };
  const download = () => {
    if (document === null) return;
    const url = URL.createObjectURL(new Blob([document], { type: "application/yaml" }));
    const a = window.document.createElement("a");
    a.href = url;
    a.download = `${state.label ?? "flow"}.yaml`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const notes = new Map(view.edits.map((e) => [e.column, `layer ${e.layer}: ${e.rule}`]));

  return (
    <section className="append">
      <div className="toolbar">
        <ExamplePicker options={APPEND_PRESETS} selected={preset?.id ?? null} onSelect={onSelect} />
        {example !== null && !preset && <span className="warn">No Append example '{example}'.</span>}
      </div>
      <p className="muted">
        A flow built one transaction at a time, as the book's Building a Flow appends them. Each layer is appended after
        those above it; new layers go at the bottom.
      </p>

      <div className="pair">
        <div>
          <h3>
            Definitions{" "}
            <button type="button" aria-pressed={editDefs} onClick={() => setEditDefs(!editDefs)}>
              {editDefs ? "Done" : "Edit"}
            </button>
          </h3>
          {editDefs && (
            <YamlEditor
              label="Definitions"
              value={state.definitions}
              onChange={(text) => dispatch({ type: "definitions", text })}
            />
          )}
          {view.definitions.yamlError !== null && (
            <Problems source="YAML" problems={[{ path: "(text)", message: view.definitions.yamlError }]} />
          )}
          <Problems source="Definitions" problems={view.definitions.problems} />
          <Definitions cards={view.definitions.cards} />
        </div>
        <div>
          <h3>
            Input contract <code>accepts</code>{" "}
            <button type="button" aria-pressed={editInput} onClick={() => setEditInput(!editInput)}>
              {editInput ? "Done" : "Edit"}
            </button>
          </h3>
          {editInput && (
            <YamlEditor
              label="Input contract"
              value={state.input}
              onChange={(text) => dispatch({ type: "input", text })}
            />
          )}
          <ContractProblems view={view.input} />
          <Problems
            source="Prefix well-formedness"
            problems={view.invalid.map((m) => ({ path: "(flow)", message: m }))}
          />
          <div className="card">
            {view.edits.length > 0 && (
              <p className="muted">
                As assembled: the input as written, with each edit a layer's append made to it, highlighted.
              </p>
            )}
            <KeyTree rows={view.input.rows} notes={notes} label="Input contract" />
          </div>
          <Output state={state} view={view.yields} onChange={(text) => dispatch({ type: "yields", text })} />
        </div>
      </div>

      <div className="card controls">
        <h3>Assembly rules</h3>
        <Policy
          name="Extend"
          what="adds a column a layer reads, new to the flow, to the input"
          policy={state.extend}
          onChange={(policy) => dispatch({ type: "policy", rule: "extend", policy })}
        />
        <Policy
          name="Strengthen"
          what="narrows an input column a layer needs narrower: required, tighter limits, more checks"
          policy={state.strengthen}
          onChange={(policy) => dispatch({ type: "policy", rule: "strengthen", policy })}
        />
      </div>

      <Legend />

      <h3>Transaction layers</h3>
      {view.layers.length === 0 && <p className="muted">No layers yet: the flow is its input.</p>}
      {view.layers.map((l, i) => (
        <Layer
          key={l.key}
          layer={l}
          text={state.layers[i]?.text ?? ""}
          first={i === 0}
          lastLayer={i === view.layers.length - 1}
          editing={editing.has(l.key)}
          whole={whole.has(l.key)}
          onEditing={() => setEditing((s) => toggled(s, l.key))}
          onWhole={() => setWhole((s) => toggled(s, l.key))}
          onChange={(text) => dispatch({ type: "edit", key: l.key, text })}
          onMove={(by) => dispatch({ type: "move", key: l.key, by })}
          onRemove={() => dispatch({ type: "remove", key: l.key })}
        />
      ))}
      <div className="toolbar">
        <button type="button" onClick={addLayer}>
          Append transaction
        </button>
      </div>

      {view.exit && (
        <div className="card">
          <h4>
            Exit: <code>exit(Rₙ) ≤ yields</code>{" "}
            <span className={`verdict ${view.exit.problems.length ? "fail" : "pass"}`}>
              {view.exit.problems.length ? "fails" : "holds"}
            </span>
          </h4>
          {view.exit.missing.length > 0 && (
            <>
              <p>
                Left to do, <code>missing(F)</code>:
              </p>
              <ul className="shortfalls">
                {view.exit.missing.map((m) => (
                  <li key={m.column}>
                    <code>{m.column}</code> {m.case}: {m.have && <code>{columnText(m.have)}</code>}
                    {m.have && " → "}
                    wants <code>{columnText(m.want)}</code>
                  </li>
                ))}
              </ul>
            </>
          )}
          <Problems source="Misses" problems={view.exit.problems} />
          {view.exit.released.length > 0 && (
            <p>
              Released at the exit: <code>{view.exit.released.join(", ")}</code>
            </p>
          )}
        </div>
      )}

      <h3>The assembled flow</h3>
      <p className="muted">
        The input with its edits, and every layer appended, as a flow document in template form, with the definitions.
      </p>
      <div className="toolbar">
        <button type="button" disabled={document === null} onClick={copy}>
          Copy as flow document
        </button>
        <button type="button" disabled={document === null} onClick={download}>
          Download YAML
        </button>
        {onOpenFlow && (
          <button
            type="button"
            disabled={view.flow === null}
            onClick={() => {
              const text = resolvedDocument(view);
              if (text !== null) onOpenFlow(text);
            }}
          >
            Open in the Flows view
          </button>
        )}
        {copied !== null && <span className="muted">{copied}</span>}
      </div>
      {document !== null && (
        <details>
          <summary>Show the document</summary>
          <pre className="yaml">{document}</pre>
        </details>
      )}
      <Problems source="Document" problems={view.other} />
    </section>
  );
}

function ContractProblems({ view }: { readonly view: ContractView }) {
  return (
    <>
      {view.yamlError !== null && <Problems source="YAML" problems={[{ path: "(text)", message: view.yamlError }]} />}
      <Problems source="Contract" problems={view.problems} />
    </>
  );
}

function Output({
  state,
  view,
  onChange,
}: {
  readonly state: AppendState;
  readonly view: ContractView | null;
  readonly onChange: (text: string | null) => void;
}) {
  return (
    <details className="output">
      <summary>
        Output contract <code>yields</code>{" "}
        <span className="muted">
          {state.yields === null ? "(none: a flow in progress)" : "(checked after the last layer)"}
        </span>
      </summary>
      <label className="check">
        <input
          type="checkbox"
          checked={state.yields !== null}
          onChange={(e) => onChange(e.target.checked ? "columns: {}\n" : null)}
        />{" "}
        The flow states an output
      </label>
      {state.yields !== null && view && (
        <>
          <YamlEditor label="Output contract" value={state.yields} onChange={onChange} />
          <ContractProblems view={view} />
          <KeyTree rows={view.rows} showChanges={false} label="Output contract" />
        </>
      )}
    </details>
  );
}

const KIND_TITLES: Readonly<Record<string, string>> = {
  sig: "Sigs",
  type: "Types",
  column: "Columns",
  row: "Rows",
  config: "Configs",
};

function Definitions({ cards }: { readonly cards: readonly DefinitionCard[] }) {
  if (!cards.length) return <p className="muted">No definitions.</p>;
  const kinds = [...new Set(cards.map((c) => c.kind))];
  return (
    <>
      {kinds.map((k) => (
        <div key={k} className="def-group">
          <h4>{KIND_TITLES[k] ?? k}</h4>
          {cards
            .filter((c) => c.kind === k)
            .map((c) => (
              <Definition key={c.name} card={c} />
            ))}
        </div>
      ))}
    </>
  );
}

function Definition({ card: c }: { readonly card: DefinitionCard }) {
  const [yaml, setYaml] = useState(false);
  return (
    <details className="card definition">
      <summary>
        <code>{c.name}</code> <span className="muted">{c.kind}</span>{" "}
        <span className={`badge ${c.public ? "public" : "private"}`}>{c.public ? "public" : "private"}</span>
        {c.value === undefined && <span className="verdict unknown">unbound</span>}
        {c.problems.length > 0 && <span className="verdict fail">{c.problems.length} problems</span>}
        {c.description !== null && <span className="def-description"> {c.description}</span>}
      </summary>
      <label className="check">
        <input type="checkbox" checked={yaml} onChange={(e) => setYaml(e.target.checked)} /> YAML
      </label>
      {c.bound !== undefined && (
        <>
          <div className="muted">bound</div>
          {yaml ? (
            <pre className="yaml">{toYaml(c.bound)}</pre>
          ) : (
            <ValueTree rows={valueRows(c.bound)} label={`${c.name} bound`} />
          )}
        </>
      )}
      <div className="muted">value</div>
      {c.value === undefined ? (
        <p className="muted">No value: a caller must give one.</p>
      ) : yaml ? (
        <pre className="yaml">{toYaml(c.value)}</pre>
      ) : (
        <ValueTree rows={valueRows(c.value)} label={`${c.name} value`} />
      )}
      <Problems source="Definition" problems={c.problems} />
    </details>
  );
}

function Policy({
  name,
  what,
  policy,
  onChange,
}: {
  readonly name: string;
  readonly what: string;
  readonly policy: PolicyState;
  readonly onChange: (p: PolicyState) => void;
}) {
  return (
    <div className="policy">
      <label>
        <strong>{name}</strong>{" "}
        <select
          aria-label={`${name} policy`}
          value={policy.mode}
          onChange={(e) => onChange({ ...policy, mode: e.target.value as PolicyState["mode"] })}
        >
          <option value="deny">Deny</option>
          <option value="allow">Allow</option>
          <option value="named">Named</option>
        </select>
      </label>
      {policy.mode === "named" && (
        <input
          type="text"
          aria-label={`${name} names`}
          placeholder="column paths: a, cfg.bias"
          value={policy.names}
          onChange={(e) => onChange({ ...policy, names: e.target.value })}
        />
      )}
      <span className="muted">{what}</span>
    </div>
  );
}

function Legend() {
  return (
    <ul className="legend" aria-label="Legend">
      {CHANGE_LEGEND.map((l) => (
        <li key={l.kind} className={`change-${l.kind}`} title={l.meaning}>
          <span className="change-symbol">{l.symbol}</span> {l.label}
        </li>
      ))}
    </ul>
  );
}

const STATUS: Readonly<Record<LayerView["status"], [string, string]>> = {
  appended: ["appended", "pass"],
  refused: ["refused", "fail"],
  unread: ["doesn't read", "fail"],
  not_reached: ["not reached", "unknown"],
};

function Layer({
  layer: l,
  text,
  first,
  lastLayer,
  editing,
  whole,
  onEditing,
  onWhole,
  onChange,
  onMove,
  onRemove,
}: {
  readonly layer: LayerView;
  readonly text: string;
  readonly first: boolean;
  readonly lastLayer: boolean;
  readonly editing: boolean;
  readonly whole: boolean;
  readonly onEditing: () => void;
  readonly onWhole: () => void;
  readonly onChange: (text: string) => void;
  readonly onMove: (by: -1 | 1) => void;
  readonly onRemove: () => void;
}) {
  const [status, tone] = STATUS[l.status];
  const a = l.actions;
  const actions: [string, readonly string[]][] = a
    ? (
        [
          ["reads", a.reads],
          ["drops", a.drops],
          ["writes", a.writes],
          ["updates", a.updates],
          [a.carry ? "projects, carrying the rest" : "projects", a.projects],
        ] as [string, readonly string[]][]
      ).filter(([, xs]) => xs.length > 0)
    : [];
  const name = `layer ${l.index}`;
  return (
    <section className={`card layer ${l.status}`} data-status={l.status} aria-label={`Layer ${l.index}`}>
      <div className="layer-head">
        <h4>
          Layer {l.index}
          {l.label !== null && (
            <>
              : <code>{l.label}</code>
            </>
          )}{" "}
          <span className={`verdict ${tone}`}>{status}</span>
        </h4>
        <div className="layer-buttons">
          <button type="button" aria-pressed={editing} onClick={onEditing}>
            {editing ? "Hide YAML" : "YAML"}
          </button>
          <button type="button" aria-label={`Move ${name} up`} disabled={first} onClick={() => onMove(-1)}>
            ↑
          </button>
          <button type="button" aria-label={`Move ${name} down`} disabled={lastLayer} onClick={() => onMove(1)}>
            ↓
          </button>
          <button type="button" aria-label={`Remove ${name}`} onClick={onRemove}>
            ✕
          </button>
        </div>
      </div>
      {actions.length > 0 && (
        <ul className="actions">
          {actions.map(([what, xs]) => (
            <li key={what}>
              <span className="muted">{what}</span> <code>{xs.join(", ")}</code>
            </li>
          ))}
        </ul>
      )}
      {editing && <YamlEditor label={`Layer ${l.index}`} value={text} onChange={onChange} />}
      <Problems source="Layer" problems={l.problems} />
      {l.status === "not_reached" && <p className="muted">Not reached: a layer above isn't appended.</p>}
      {l.records.length > 0 && (
        <table className="records">
          <thead>
            <tr>
              <th>Case</th>
              <th>Column</th>
              <th>Message</th>
              <th>Fix</th>
              <th>Origin</th>
              <th>Rule</th>
            </tr>
          </thead>
          <tbody>
            {l.records.map((r, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: records may repeat.
              <tr key={i}>
                <td className="fail">{r.case}</td>
                <td>
                  <code>{r.column}</code>
                </td>
                <td>{r.message}</td>
                <td>{r.fix}</td>
                <td>{r.origin === null ? "" : originText(r.origin)}</td>
                <td>
                  {r.rule && (
                    <>
                      {r.rule.edit.rule}: <code>{columnText(r.rule.edit.column)}</code>;{" "}
                      {r.rule.permitted ? "permitted" : "not permitted"}
                      {r.rule.blocked.map((b) => (
                        <div key={b.stage}>blocked: {b.why}</div>
                      ))}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {l.edits.length > 0 && (
        <table className="edits">
          <thead>
            <tr>
              <th>Input edit</th>
              <th>Column</th>
              <th>Before → after</th>
            </tr>
          </thead>
          <tbody>
            {l.edits.map((e) => (
              <tr key={e.column}>
                <td>{e.rule}</td>
                <td>
                  <code>{e.column}</code>
                </td>
                <td>
                  <code>{e.before ? columnText(e.before) : "(none)"}</code> → <code>{columnText(e.after)}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {l.status === "appended" && (
        <div className="summary">
          <div className="summary-head">
            <span className="muted">
              Row after stage {l.index} {whole ? "(the whole tree)" : "(what changed)"}
            </span>{" "}
            <button type="button" aria-pressed={whole} onClick={onWhole}>
              {whole ? "Changes only" : "Whole tree"}
            </button>
          </div>
          <KeyTree rows={l.summary} changesOnly={!whole} label={`Row after stage ${l.index}`} />
        </div>
      )}
    </section>
  );
}
