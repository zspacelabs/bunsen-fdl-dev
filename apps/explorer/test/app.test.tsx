// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { App } from "../src/App";

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("the app", () => {
  test("the Rows view opens on the Introduction's contract and row", () => {
    window.location.hash = "#/rows?example=c1-row-contract";
    render(<App />);
    expect(screen.getByRole("heading", { name: "fdl explorer" })).toBeTruthy();
    expect(screen.getByText("variant: pass")).toBeTruthy();
    expect(screen.getByText("checks: pass")).toBeTruthy();
  });

  test("an example that opens the fit panel", () => {
    window.location.hash = "#/rows?example=b2-contracts";
    render(<App />);
    expect(screen.getByText("A ≤ B")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Satisfaction" }));
    expect(screen.getByRole("heading", { name: "Row contract" })).toBeTruthy();
  });

  test("the other views", () => {
    window.location.hash = "#/templates";
    render(<App />);
    expect(screen.getByText("Coming soon.")).toBeTruthy();
  });
});

describe("the Flows view", () => {
  test("an example flow, folded", () => {
    window.location.hash = "#/flows?example=b5-flow";
    render(<App />);
    expect(screen.getByText("well formed")).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Stage 1: smooth/ })).toBeTruthy();
  });
});
