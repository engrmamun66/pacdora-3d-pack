import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_STORE_SLUG, RESERVED_STORE_SLUGS, baseStoreSlug, isStoreSlug, storeSlugIdeas, typedStoreSlug } from "./store-slug";

/** The first part of every address the app has: the folders of `app`, looking through the (groups). */
function firstParts(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (!e.isDirectory() || e.name.startsWith("[") ? [] : e.name.startsWith("(") ? firstParts(join(dir, e.name)) : [e.name]));
}

describe("store slug", () => {
  it("reserves every address the site uses itself", () => {
    const parts = [...firstParts(join(__dirname, "../app")), ...readdirSync(join(__dirname, "../../public"), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? [e.name] : []))];
    expect(parts).toContain("templates");
    expect(parts.filter((p) => !RESERVED_STORE_SLUGS.has(p))).toEqual([]);
  });

  it("accepts short names of letters, numbers and single dashes", () => {
    expect(["my-shop", "abc", "24-box", "a".repeat(MAX_STORE_SLUG)].every(isStoreSlug)).toBe(true);
    expect(["ab", "My-shop", "my--shop", "-shop", "shop-", "my shop", "a/b", "দোকান", "a".repeat(MAX_STORE_SLUG + 1)].some(isStoreSlug)).toBe(false);
  });

  it("turns what is typed into an address", () => {
    expect(typedStoreSlug("My Shop")).toBe("my-shop");
    expect(typedStoreSlug("My ")).toBe("my-");
    expect(typedStoreSlug("my-")).toBe("my-");
    expect(typedStoreSlug(" ")).toBe("");
    expect(typedStoreSlug("a".repeat(60))).toHaveLength(MAX_STORE_SLUG);
  });

  it("starts from the business name, else the person's name", () => {
    expect(baseStoreSlug("My Shop", "Someone")).toBe("my-shop");
    expect(baseStoreSlug("  ", "Some One")).toBe("some-one");
    expect(baseStoreSlug("দোকান", "Some One")).toBe("some-one");
    expect(baseStoreSlug("AB", null)).toBe("ab-shop");
    expect(baseStoreSlug(null, "দোকান")).toBe("shop");
    expect(isStoreSlug(baseStoreSlug(`${"a".repeat(MAX_STORE_SLUG - 1)} b`, null))).toBe(true);
  });

  it("offers different, valid names that start with the wanted one", () => {
    for (const base of ["my-shop", "shop", "a".repeat(MAX_STORE_SLUG)]) {
      const ideas = storeSlugIdeas(base);
      expect(ideas.length).toBeGreaterThanOrEqual(6);
      expect(new Set(ideas).size).toBe(ideas.length);
      expect(ideas.every((i) => isStoreSlug(i) && i.startsWith(base.slice(0, 36)))).toBe(true);
    }
  });
});
