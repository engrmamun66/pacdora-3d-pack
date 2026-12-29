import { describe, expect, it } from "vitest";
import { MAX_PRODUCT_IMAGES, changeProductImages, productImageFiles, productImages, shownProductImages, type ProductImageColumns } from "./product-images";

const key = (id: string) => `templates/${id}.png`;
const set = (ids: string, main: string | null): ProductImageColumns => ({ productImageKey: main ? key(main) : null, productImageKeys: [...ids].map(key) });
const abc = set("abc", "b");

describe("product images", () => {
  it("keeps the order they were added for the admin and puts the main one first for clients", () => {
    expect(productImageFiles(abc)).toEqual([key("a"), key("b"), key("c")]);
    expect(shownProductImages(abc)).toEqual([key("b"), key("a"), key("c")]);
    expect(shownProductImages(set("", null))).toEqual([]);
  });

  it("counts a main picture that is not in the list", () => {
    expect(productImageFiles(set("bc", "a"))).toEqual([key("a"), key("b"), key("c")]);
    expect(shownProductImages(set("", "a"))).toEqual([key("a")]);
  });

  it("gives every picture its own address and marks the main one", () => {
    expect(productImages("small-box", set("ab", "b"))).toEqual([
      { id: "a", url: "/api/templates/small-box/product-image?v=a", main: false },
      { id: "b", url: "/api/templates/small-box/product-image?v=b", main: true },
    ]);
  });

  it("adds at the end, up to the limit; the first one is the main one", () => {
    expect(changeProductImages(set("", null), { kind: "add", key: key("a") })).toEqual({ columns: set("a", "a"), dropped: [] });
    expect(changeProductImages(abc, { kind: "add", key: key("d") })).toEqual({ columns: set("abcd", "b"), dropped: [] });
    expect(changeProductImages(set("abcdefgh".slice(0, MAX_PRODUCT_IMAGES), "a"), { kind: "add", key: key("x") })).toMatch(/At most 8/);
  });

  it("makes another one the main one without moving a picture", () => {
    expect(changeProductImages(abc, { kind: "main", id: "c" })).toEqual({ columns: set("abc", "c"), dropped: [] });
  });

  it("replaces a picture in its place, main or not", () => {
    expect(changeProductImages(abc, { kind: "replace", id: "a", key: key("d") })).toEqual({ columns: set("dbc", "b"), dropped: [key("a")] });
    expect(changeProductImages(abc, { kind: "replace", id: "b", key: key("d") })).toEqual({ columns: set("adc", "d"), dropped: [key("b")] });
  });

  it("makes the first one left the main one when the main one is deleted", () => {
    expect(changeProductImages(abc, { kind: "remove", id: "b" })).toEqual({ columns: set("ac", "a"), dropped: [key("b")] });
    expect(changeProductImages(abc, { kind: "remove", id: "a" })).toEqual({ columns: set("bc", "b"), dropped: [key("a")] });
    expect(changeProductImages(set("a", "a"), { kind: "remove", id: "a" })).toEqual({ columns: set("", null), dropped: [key("a")] });
  });

  it("says so when the picture is gone", () => {
    for (const change of [{ kind: "main", id: "z" }, { kind: "remove", id: "z" }, { kind: "replace", id: "z", key: key("d") }] as const) expect(changeProductImages(abc, change)).toMatch(/no longer there/);
  });
});
