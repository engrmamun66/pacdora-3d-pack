import { afterEach, describe, expect, it, vi } from "vitest";
import { keepOpenTab, readOpenTab } from "./open-tab";

const storage = () => {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
};

describe("the open tab of the fold editor", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is kept for each template", () => {
    vi.stubGlobal("sessionStorage", storage());
    keepOpenTab("a", 2);
    expect([readOpenTab("a"), readOpenTab("b"), readOpenTab(undefined)]).toEqual([2, 0, 0]);
  });

  it("is the first one when what is kept is no tab, or storage is blocked", () => {
    vi.stubGlobal("sessionStorage", { getItem: () => "x", setItem: () => {} });
    expect(readOpenTab("a")).toBe(0);
    vi.stubGlobal("sessionStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });
    keepOpenTab("a", 1);
    expect(readOpenTab("a")).toBe(0);
  });
});
