import { describe, expect, it } from "vitest";
import { pageWindow, readPage, readPageSize } from "./admin-paging";

describe("admin paging", () => {
  it("shows pages 1 to 10 first, then keeps the open page near the middle", () => {
    const upTo = (from: number) => Array.from({ length: 10 }, (_, i) => from + i);
    expect(pageWindow(1, 30)).toEqual({ numbers: upTo(1), first: null, last: 30 });
    expect(pageWindow(6, 30)).toEqual({ numbers: upTo(1), first: null, last: 30 });
    expect(pageWindow(7, 30)).toEqual({ numbers: upTo(2), first: 1, last: 30 });
    expect(pageWindow(30, 30)).toEqual({ numbers: upTo(21), first: 1, last: null });
  });

  it("shows every page when there are ten or fewer", () => {
    expect(pageWindow(2, 3)).toEqual({ numbers: [1, 2, 3], first: null, last: null });
    expect(pageWindow(10, 10)).toMatchObject({ first: null, last: null });
    expect(pageWindow(1, 1).numbers).toEqual([1]);
  });

  it("always has the open page among the numbers", () => {
    for (const pages of [1, 9, 10, 11, 25]) for (let p = 1; p <= pages; p++) expect(pageWindow(p, pages).numbers, `${p} of ${pages}`).toContain(p);
  });

  it("takes only the offered sizes and real page numbers", () => {
    expect(["20", "50", 100].map(readPageSize)).toEqual([20, 50, 100]);
    for (const bad of [undefined, null, "", "25", "1000", "-1"]) expect(readPageSize(bad)).toBe(20);
    expect(readPage("3")).toBe(3);
    for (const bad of [undefined, "", "0", "-4", "x", ["2"]]) expect(readPage(bad)).toBe(1);
  });
});
