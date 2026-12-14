import { useState } from "react";
import { expandedRows, legendOf, type TreeRow, type ValueRow, visibleRows } from "../logic/keyTree";

function Disclosure({
  path,
  open,
  onToggle,
}: {
  readonly path: string;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="disclosure"
      aria-expanded={open}
      aria-label={`${open ? "Collapse" : "Expand"} ${path}`}
      onClick={onToggle}
    >
      {open ? "▾" : "▸"}
    </button>
  );
}

function useCollapsed(): [ReadonlySet<string>, (path: string) => void] {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (path: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  return [collapsed, toggle];
}

function Guides({ depth }: { readonly depth: number }) {
  return (
    <>
      {Array.from({ length: depth }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: one guide per level.
        <span key={i} className="guide" />
      ))}
    </>
  );
}

export interface KeyTreeProps {
  readonly rows: readonly TreeRow[];
  /** Only the changed paths (and the namespaces above them). */
  readonly changesOnly?: boolean;
  /** A note to show on a path: which layer edited it. */
  readonly notes?: ReadonlyMap<string, string>;
  /** Show each path's change (its symbol and colour); off for a contract shown as it is. */
  readonly showChanges?: boolean;
  readonly label: string;
}

/**
 * A row state as a key tree: one row per path, namespaces collapsible, each
 * path with its occurs, type and value id, and how it changed (a symbol and
 * a colour per kind).
 */
export function KeyTree({ rows, changesOnly = false, notes, showChanges = true, label }: KeyTreeProps) {
  const [collapsed, toggle] = useCollapsed();
  const shown = visibleRows(rows, { changesOnly, collapsed });
  if (!rows.length) return <p className="muted">The empty row.</p>;
  if (!shown.length) return <p className="muted">Nothing changed.</p>;
  return (
    <ul className="keytree" aria-label={label}>
      {shown.map((r) => {
        const legend = legendOf(r.change);
        const note = notes?.get(r.path);
        const kind = showChanges ? r.change : "unchanged";
        return (
          <li key={r.path} className={`change-${kind}${note ? " noted" : ""}`} data-change={kind} data-path={r.path}>
            <Guides depth={r.depth} />
            {r.namespace && r.hasChildren ? (
              <Disclosure path={r.path} open={!collapsed.has(r.path)} onToggle={() => toggle(r.path)} />
            ) : (
              <span className="disclosure-space" />
            )}
            {showChanges && (
              <span
                className="change-symbol"
                title={`${legend.label}: ${legend.meaning}`}
                role="img"
                aria-label={legend.label}
              >
                {legend.symbol}
              </span>
            )}
            <code className="key">{r.name}</code>
            <span className={`occurs ${r.occurs}`}>{r.occurs === "maybe" ? "maybe" : "always"}</span>
            {r.namespace ? (
              <span className="type ns">{r.open ? "open namespace" : "namespace"}</span>
            ) : (
              <code className="type">{r.type}</code>
            )}
            {r.id !== null && <code className="id-badge">{r.id}</code>}
            {showChanges && r.occursChange !== null && r.change !== r.occursChange && (
              <span className="detail">{r.occursChange}</span>
            )}
            {showChanges && r.beforeType !== null && (
              <span className="detail">
                was <code>{r.beforeType}</code>
              </span>
            )}
            {showChanges && r.from !== null && (
              <span className="detail">
                {r.change === "renamed" ? "from" : "copy of"} <code>{r.from}</code>
              </span>
            )}
            {showChanges && r.to !== null && (
              <span className="detail">
                to <code>{r.to}</code>
              </span>
            )}
            {showChanges && r.idBefore !== null && r.from === null && (
              <span className="detail">
                was <code>{r.idBefore}</code>
              </span>
            )}
            {note && <span className="note">{note}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** Plain YAML data as a key tree: maps and lists collapsible, scalars inline. */
export function ValueTree({ rows, label }: { readonly rows: readonly ValueRow[]; readonly label: string }) {
  const [collapsed, toggle] = useCollapsed();
  const shown = expandedRows(rows, collapsed);
  return (
    <ul className="keytree values" aria-label={label}>
      {shown.map((r) => (
        <li key={r.path || "(root)"}>
          <Guides depth={r.depth} />
          {r.hasChildren ? (
            <Disclosure path={r.path} open={!collapsed.has(r.path)} onToggle={() => toggle(r.path)} />
          ) : (
            <span className="disclosure-space" />
          )}
          {r.key !== "" && <code className="key">{r.key}</code>}
          {r.text !== null && <code className="scalar">{r.text}</code>}
          {r.text === null && r.container && <span className="muted">{r.container}</span>}
        </li>
      ))}
    </ul>
  );
}
