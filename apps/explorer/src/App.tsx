import { useCallback, useEffect, useState } from "react";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { parseHash, type Route, routeHash, type View } from "./logic/route";
import { AppendView } from "./views/AppendView";
import { FlowsView } from "./views/FlowsView";
import { RowsView } from "./views/RowsView";
import { TemplatesView } from "./views/TemplatesView";

const REPO = "https://github.com/zspacelabs/bunsen-fdl-dev";

const NAV: readonly { view: View; title: string }[] = [
  { view: "rows", title: "Rows" },
  { view: "flows", title: "Flows" },
  { view: "templates", title: "Templates" },
  { view: "append", title: "Append" },
];

function useRoute(): [Route, (r: Route) => void] {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(window.location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const go = useCallback((r: Route) => {
    window.location.hash = routeHash(r);
  }, []);
  return [route, go];
}

/** The explorer: a header, the views' navigation, and the current view. */
export function App() {
  const [route, go] = useRoute();
  // A document another view hands to the Flows view.
  const [handoff, setHandoff] = useState<string | null>(null);
  const openFlow = (text: string) => {
    setHandoff(text);
    go({ view: "flows", example: null });
  };
  const select = (view: View) => (id: string) => go({ view, example: id });
  return (
    <>
      <header>
        <h1>fdl explorer</h1>
        <nav className="links">
          <a href="../../">The fdl book</a>
          <a href={REPO}>Repository</a>
        </nav>
      </header>
      <nav className="views">
        {NAV.map((n) => (
          <a
            key={n.view}
            href={routeHash({ view: n.view, example: null })}
            aria-current={route.view === n.view ? "page" : undefined}
          >
            {n.title}
          </a>
        ))}
      </nav>
      <main>
        <ErrorBoundary resetKey={routeHash(route)}>
          {route.view === "rows" && <RowsView example={route.example} onSelect={select("rows")} />}
          {route.view === "flows" && <FlowsView example={route.example} onSelect={select("flows")} handoff={handoff} />}
          {route.view === "templates" && (
            <TemplatesView example={route.example} onSelect={select("templates")} onOpenFlow={openFlow} />
          )}
          {route.view === "append" && (
            <AppendView example={route.example} onSelect={select("append")} onOpenFlow={openFlow} />
          )}
        </ErrorBoundary>
      </main>
    </>
  );
}
