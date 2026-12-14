import { describe, expect, test } from "vitest";
import { parseHash, routeHash } from "../src/logic/route";

describe("routes", () => {
  test("a view, and an example", () => {
    expect(parseHash("#/flows?example=b5-flow")).toEqual({ view: "flows", example: "b5-flow" });
    expect(parseHash("#/templates")).toEqual({ view: "templates", example: null });
    expect(parseHash("#/append?example=b6-appends")).toEqual({ view: "append", example: "b6-appends" });
  });

  test("anything unknown is the Rows view", () => {
    expect(parseHash("")).toEqual({ view: "rows", example: null });
    expect(parseHash("#/nowhere?example=x")).toEqual({ view: "rows", example: "x" });
  });

  test("a route's hash reads back as the route", () => {
    for (const r of [
      { view: "rows", example: "c1-row-contract" },
      { view: "flows", example: null },
    ] as const) {
      expect(parseHash(routeHash(r))).toEqual(r);
    }
  });
});
