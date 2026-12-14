/** Hash routes: `#/rows`, `#/flows`, `#/templates`, `#/append`, each with `?example=<id>`. */

export const VIEWS = ["rows", "flows", "templates", "append"] as const;

export type View = (typeof VIEWS)[number];

export interface Route {
  readonly view: View;
  /** The example to preload, if the route names one. */
  readonly example: string | null;
}

/** The route a location hash stands for; anything unknown is the Rows view. */
export function parseHash(hash: string): Route {
  const body = hash.replace(/^#\/?/, "");
  const q = body.indexOf("?");
  const name = q < 0 ? body : body.slice(0, q);
  const params = new URLSearchParams(q < 0 ? "" : body.slice(q + 1));
  const view = (VIEWS as readonly string[]).includes(name) ? (name as View) : "rows";
  return { view, example: params.get("example") };
}

/** The hash for a route. */
export function routeHash(route: Route): string {
  return route.example === null ? `#/${route.view}` : `#/${route.view}?example=${encodeURIComponent(route.example)}`;
}
