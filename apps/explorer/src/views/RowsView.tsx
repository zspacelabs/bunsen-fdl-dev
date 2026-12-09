import { useEffect, useMemo, useState } from "react";
import { ExamplePicker } from "../components/ExamplePicker";
import { DocumentProblems, Problems } from "../components/Problems";
import { YamlEditor } from "../components/YamlEditor";
import { ROWS_PRESETS, type RowsPreset, type RowsTab, rowsPreset } from "../logic/rowPresets";
import { comparison, satisfaction, VERDICT_DEPTHS } from "../logic/rows";
import { sourceText } from "../logic/source";

const DEFAULT = ROWS_PRESETS[0] as RowsPreset;

interface Texts {
  readonly contract: string;
  readonly row: string;
  readonly a: string;
  readonly b: string;
}

/** The editors' texts after loading `p` over `prev`: a preset fills only the panels it has. */
function load(p: RowsPreset, prev: Texts | null): Texts {
  const base = prev ?? { contract: "", row: "", a: "", b: "" };
  return {
    contract: p.satisfy ? sourceText(p.satisfy.contract) : base.contract,
    row: p.satisfy ? sourceText(p.satisfy.row) : base.row,
    a: p.compare ? sourceText(p.compare.a) : base.a,
    b: p.compare ? sourceText(p.compare.b) : base.b,
  };
}

export interface RowsViewProps {
  /** The example the route names. */
  readonly example: string | null;
  readonly onSelect: (id: string) => void;
}

/** Rows: a row against a contract, and two contracts against each other. */
export function RowsView({ example, onSelect }: RowsViewProps) {
  const preset = rowsPreset(example);
  const [tab, setTab] = useState<RowsTab>((preset ?? DEFAULT).tab);
  const [texts, setTexts] = useState<Texts>(() => {
    const base = load(DEFAULT, null);
    return preset ? load(preset, base) : base;
  });

  useEffect(() => {
    if (!preset) return;
    setTexts((prev) => load(preset, prev));
    setTab(preset.tab);
  }, [preset]);

  const set = (k: keyof Texts) => (text: string) => setTexts((prev) => ({ ...prev, [k]: text }));

  return (
    <section>
      <div className="toolbar">
        <ExamplePicker options={ROWS_PRESETS} selected={preset?.id ?? null} onSelect={onSelect} />
        {example !== null && !preset && <span className="warn">No Rows example '{example}'.</span>}
        <div className="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "satisfy"} onClick={() => setTab("satisfy")}>
            Satisfaction
          </button>
          <button type="button" role="tab" aria-selected={tab === "compare"} onClick={() => setTab("compare")}>
            Fit, meet and join
          </button>
        </div>
      </div>
      {tab === "satisfy" ? (
        <SatisfyPanel contract={texts.contract} row={texts.row} setContract={set("contract")} setRow={set("row")} />
      ) : (
        <ComparePanel a={texts.a} b={texts.b} setA={set("a")} setB={set("b")} />
      )}
    </section>
  );
}

function SatisfyPanel(props: {
  contract: string;
  row: string;
  setContract: (t: string) => void;
  setRow: (t: string) => void;
}) {
  const s = useMemo(() => satisfaction(props.contract, props.row), [props.contract, props.row]);
  return (
    <>
      <div className="pair">
        <div>
          <h3>Row contract</h3>
          <YamlEditor label="Row contract" value={props.contract} onChange={props.setContract} />
          <DocumentProblems check={s.contract} />
        </div>
        <div>
          <h3>Row</h3>
          <YamlEditor label="Row" value={props.row} onChange={props.setRow} />
          <DocumentProblems check={s.row} />
        </div>
      </div>
      <h3>
        <code>r ⊨ R</code>, to each depth
      </h3>
      {s.verdicts === null ? (
        <p className="muted">Both documents must read before the row can be judged.</p>
      ) : (
        <>
          <div className="verdicts">
            {VERDICT_DEPTHS.map((d) => (
              <span key={d} className={`verdict ${s.verdicts?.[d]}`}>
                {d}: {s.verdicts?.[d]}
              </span>
            ))}
          </div>
          {s.findings.length === 0 ? (
            <p className="muted">No findings: the row satisfies the contract at every depth.</p>
          ) : (
            <table className="findings">
              <thead>
                <tr>
                  <th>Path</th>
                  <th>Depth</th>
                  <th>Outcome</th>
                  <th>Message</th>
                </tr>
              </thead>
              <tbody>
                {s.findings.map((f, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: findings may repeat.
                  <tr key={i}>
                    <td>
                      <code className="path">{f.path}</code>
                    </td>
                    <td>{f.depth}</td>
                    <td className={f.outcome}>{f.outcome}</td>
                    <td>{f.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </>
  );
}

function FitResult({ title, problems }: { title: string; problems: readonly { path: string; message: string }[] }) {
  return (
    <div className="fit">
      <h4>
        <code>{title}</code>{" "}
        <span className={`verdict ${problems.length ? "fail" : "pass"}`}>{problems.length ? "fails" : "holds"}</span>
      </h4>
      <Problems source="Why not" problems={problems} />
    </div>
  );
}

function ComparePanel(props: { a: string; b: string; setA: (t: string) => void; setB: (t: string) => void }) {
  const c = useMemo(() => comparison(props.a, props.b), [props.a, props.b]);
  return (
    <>
      <div className="pair">
        <div>
          <h3>A</h3>
          <YamlEditor label="Contract A" value={props.a} onChange={props.setA} />
          <DocumentProblems check={c.a} />
        </div>
        <div>
          <h3>B</h3>
          <YamlEditor label="Contract B" value={props.b} onChange={props.setB} />
          <DocumentProblems check={c.b} />
        </div>
      </div>
      {c.aFitsB === null || c.bFitsA === null || c.meet === null ? (
        <p className="muted">Both contracts must read before they can be compared.</p>
      ) : (
        <>
          <h3>Fit</h3>
          <div className="pair">
            <FitResult title="A ≤ B" problems={c.aFitsB} />
            <FitResult title="B ≤ A" problems={c.bFitsA} />
          </div>
          <div className="pair">
            <div>
              <h3>Meet</h3>
              <p className="muted">
                <code>A(c) ∧ B(c)</code> for each column both declare: the weakest column that fits both.
              </p>
              {c.meet.length === 0 ? (
                <p className="muted">A and B declare no column in common.</p>
              ) : (
                c.meet.map((m) => (
                  <div key={m.name}>
                    <h4>
                      <code>{m.name}</code>
                    </h4>
                    {m.yaml === null ? <p className="warn">No meet.</p> : <pre className="yaml">{m.yaml}</pre>}
                  </div>
                ))
              )}
            </div>
            <div>
              <h3>Join</h3>
              <p className="muted">
                <code>A ∨ B</code>: the strongest contract a row of either satisfies.
              </p>
              {c.join === null ? (
                <p className="warn">No join: {c.joinMisses.map((n) => `'${n}'`).join(", ")} have no join.</p>
              ) : (
                <pre className="yaml">{c.join}</pre>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
