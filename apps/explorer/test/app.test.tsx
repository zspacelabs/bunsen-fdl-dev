// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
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
});

describe("the Flows view", () => {
  test("an example flow, folded", () => {
    window.location.hash = "#/flows?example=b5-flow";
    render(<App />);
    expect(screen.getByText("well formed")).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Stage 1: smooth/ })).toBeTruthy();
  });
});

describe("the Templates view", () => {
  test("a template's interface, resolved document and signature; the document opens in the Flows view", async () => {
    window.location.hash = "#/templates?example=b5-template";
    render(<App />);
    expect(screen.getByRole("heading", { name: /smoothing/ })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Signature" })).toBeTruthy();
    expect(screen.getByText("resolved")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Open in the Flows view" }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(window.location.hash).toBe("#/flows");
    expect(screen.getByRole("heading", { name: /Stage 1: smooth/ })).toBeTruthy();
    expect(screen.getByText("well formed")).toBeTruthy();
  });
});

describe("the Append view", () => {
  const layerCards = () => screen.getAllByRole("region", { name: /^Layer \d+$/ });

  test("a preset: definitions and input at the top, then its layers, with what each changed", () => {
    window.location.hash = "#/append?example=b5-template";
    render(<App />);
    expect(screen.getByRole("heading", { name: /Definitions/ })).toBeTruthy();
    expect(screen.getByText("smoothing")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Input contract" })).toBeTruthy();
    expect(layerCards().map((c) => c.dataset.status)).toEqual(["appended", "appended"]);
    // Stage 2 writes mask: added, and highlighted as such.
    const after2 = screen.getByRole("list", { name: "Row after stage 2" });
    const mask = after2.querySelector('[data-path="mask"]');
    expect(mask?.getAttribute("data-change")).toBe("added");
    expect(screen.getByText("holds")).toBeTruthy();
  });

  test("appending a transaction adds a layer card at the bottom", async () => {
    window.location.hash = "#/append?example=b5-flow";
    render(<App />);
    expect(layerCards()).toHaveLength(2);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Append transaction" }));
    });
    const cards = layerCards();
    expect(cards).toHaveLength(3);
    expect(cards[2]?.getAttribute("aria-label")).toBe("Layer 3");
    expect(cards[2]?.dataset.status).toBe("appended");
    expect(cards[2]?.textContent).toContain("new_layer");
  });

  test("a refused layer shows its records, and the layers below it aren't reached; input edits are shown", () => {
    window.location.hash = "#/append?example=b6-appends";
    render(<App />);
    const cards = layerCards();
    expect(cards.map((c) => c.dataset.status)).toEqual([
      "appended",
      "appended",
      "appended",
      "appended",
      "appended",
      "refused",
      "not_reached",
    ]);
    expect(cards[5]?.textContent).toContain("weak_stage");
    expect(cards[5]?.textContent).toContain("make stage 1's op output required, or accept optional here");
    expect(cards[6]?.textContent).toContain("Not reached");
    // The input card shows c added by layer 3's Extend.
    const input = screen.getByRole("list", { name: "Input contract" });
    const c = input.querySelector('[data-path="c"]');
    expect(c?.getAttribute("data-change")).toBe("added");
    expect(c?.textContent).toContain("layer 3: extend");
  });

  test("removing a layer recomputes the ones below; denying a rule refuses the layer that needs it", async () => {
    window.location.hash = "#/append?example=b6-appends";
    render(<App />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove layer 6" }));
    });
    expect(
      layerCards()
        .map((c) => c.dataset.status)
        .slice(5),
    ).toEqual(["appended"]);
    await act(async () => {
      fireEvent.change(screen.getByRole("combobox", { name: "Extend policy" }), { target: { value: "deny" } });
    });
    expect(
      layerCards()
        .map((c) => c.dataset.status)
        .slice(2),
    ).toEqual(["refused", "not_reached", "not_reached", "not_reached"]);
    expect(layerCards()[2]?.textContent).toContain("permit c in the extend policy");
  });
});
