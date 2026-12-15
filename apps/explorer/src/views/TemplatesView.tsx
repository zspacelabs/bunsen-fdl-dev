import { useEffect, useMemo, useState } from "react";
import { ExamplePicker } from "../components/ExamplePicker";
import { Problems } from "../components/Problems";
import { YamlEditor } from "../components/YamlEditor";
import { exampleText } from "../examples";
import { TEMPLATE_PRESETS, templatePreset } from "../logic/templatePresets";
import { type InterfaceView, type Override, templateView } from "../logic/templates";

const DEFAULT_ID = "b5-template";

export interface TemplatesViewProps {
  /** The example the route names. */
  readonly example: string | null;
  readonly onSelect: (id: string) => void;
  /** Opens a resolved document in the Flows view. */
  readonly onOpenFlow: (text: string) => void;
}

/** Templates: a flow template's interface, the document it resolves to, and its signature. */
export function TemplatesView({ example, onSelect, onOpenFlow }: TemplatesViewProps) {
  const preset = templatePreset(example);
  const [text, setText] = useState(() => exampleText(preset?.id ?? DEFAULT_ID));
  const [overrides, setOverrides] = useState<ReadonlyMap<string, Override>>(new Map());

  useEffect(() => {
    if (!preset) return;
    setText(exampleText(preset.id));
    setOverrides(new Map());
  }, [preset]);

  const view = useMemo(() => templateView(text, overrides), [text, overrides]);
  const setOverride = (name: string, o: Override) => setOverrides((prev) => new Map(prev).set(name, o));

  return (
    <section>
      <div className="toolbar">
        <ExamplePicker options={TEMPLATE_PRESETS} selected={preset?.id ?? null} onSelect={onSelect} />
        {example !== null && !preset && <span className="warn">No Templates example '{example}'.</span>}
      </div>
      <div className="pair">
        <div>
          <h3>Flow template</h3>
          <YamlEditor label="Flow template" value={text} onChange={setText} />
          {view.yamlError !== null && (
            <Problems source="YAML" problems={[{ path: "(text)", message: view.yamlError }]} />
          )}
          <Problems source="Schema" problems={view.schema} />
        </div>
        <div>
          <h3>Interface</h3>
          {view.yamlError !== null ? (
            <p className="muted">The template must be YAML before its interface can be read.</p>
          ) : view.invalid.length > 0 ? (
            <>
              <p className="muted">The template isn't valid, so it has no interface: fix these first.</p>
              <Problems source="Template validity" problems={view.invalid} />
            </>
          ) : view.entries.length === 0 ? (
            <p className="muted">No public root definitions: nothing to set.</p>
          ) : (
            view.entries.map((e) => (
              <Entry
                key={e.name}
                entry={e}
                override={overrides.get(e.name) ?? { on: false, text: e.defaultText }}
                onChange={(o) => setOverride(e.name, o)}
              />
            ))
          )}
        </div>
      </div>
      {view.resolved !== null && (
        <div className="pair">
          <div>
            <h3>
              Resolved document{" "}
              <span className={`verdict ${view.errors.length ? "fail" : "pass"}`}>
                {view.errors.length ? "refused" : "resolved"}
              </span>{" "}
              <button type="button" onClick={() => view.resolved !== null && onOpenFlow(view.resolved)}>
                Open in the Flows view
              </button>
            </h3>
            <Problems source="template_to_doc" problems={view.errors} />
            <pre className="yaml">{view.resolved}</pre>
          </div>
          <div>
            <h3>Signature</h3>
            {view.signature === null ? (
              <p className="muted">The template isn't valid, so it has no signature.</p>
            ) : (
              <pre className="yaml">{view.signature}</pre>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function Entry({
  entry: e,
  override,
  onChange,
}: {
  readonly entry: InterfaceView;
  readonly override: Override;
  readonly onChange: (o: Override) => void;
}) {
  return (
    <div className="card">
      <h4>
        <code>{e.name}</code> <span className="muted">{e.kind}</span>
        {e.value === undefined && <span className="verdict unknown">unbound</span>}
      </h4>
      {e.description !== null && <p>{e.description}</p>}
      {e.bound !== undefined && (
        <>
          <div className="muted">bound</div>
          <pre className="yaml">{e.boundText}</pre>
        </>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={override.on}
          onChange={(ev) => onChange({ ...override, on: ev.target.checked })}
        />{" "}
        Set a value
      </label>
      {override.on ? (
        <>
          <YamlEditor
            label={`Value of ${e.name}`}
            value={override.text}
            onChange={(text) => onChange({ on: true, text })}
          />
          {e.override && !e.override.ok && (
            <Problems source="YAML" problems={[{ path: e.name, message: e.override.error }]} />
          )}
        </>
      ) : e.value === undefined ? (
        <p className="muted">No value: set one to resolve the template.</p>
      ) : (
        <pre className="yaml">{e.defaultText}</pre>
      )}
    </div>
  );
}
