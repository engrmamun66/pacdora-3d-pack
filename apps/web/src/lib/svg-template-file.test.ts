import { describe, expect, it } from "vitest";
import { fileStemInLetters, markImported, parseMapping, templateNameAndSlug } from "./svg-template-file";

const url = (slug: string) => `https://example.com/dielines-detail/${slug}`;

describe("templateNameAndSlug", () => {
  it("turns the number at the end into letters", () => {
    expect(templateNameAndSlug("custom-dimensions-cartons-0201-dieline-dbbbcb.svg", url("custom-dimensions-cartons-0201-dieline-200010"))).toEqual({
      name: "Custom dimensions cartons 0201 dieline dbbbcb",
      slug: "custom-dimensions-cartons-0201-dieline-dbbbcb",
      renamed: false,
    });
  });

  it("keeps numbers that are not at the end, and writes 0 as j", () => {
    expect(templateNameAndSlug("3-side-seal-pouch-dieline-cgbbcaj.svg", url("3-side-seal-pouch-dieline-150018")).name).toBe("3 side seal pouch dieline cgbbcaj");
  });

  it("trusts the address when the file carries the title of another page", () => {
    const r = templateNameAndSlug("double-tray-dieline-cbbbcb.svg", url("flip-top-boxes-mailer-dieline-150010"));
    expect(r).toEqual({ name: "Flip top boxes mailer dieline cgbbcb", slug: "flip-top-boxes-mailer-dieline-cgbbcb", renamed: true });
  });

  it("writes a number that the address repeats once", () => {
    expect(templateNameAndSlug("box-dieline-bjjjcd-dbbbef.svg", url("box-dieline-200034-200034"))).toMatchObject({ slug: "box-dieline-dbbbef", renamed: false });
  });

  it("knows a file that still has its number in digits, as the extension saves it", () => {
    expect(templateNameAndSlug("cartons-0201-dieline-422232.svg", url("cartons-0201-dieline-200010"))).toMatchObject({ slug: "cartons-0201-dieline-dbbbcb", renamed: false });
    expect(fileStemInLetters("cartons-0201-dieline-422232-1")).toBe("cartons-0201-dieline-dbbbcb-a");
    expect(fileStemInLetters("cartons-0201-dieline-dbbbcb")).toBe("cartons-0201-dieline-dbbbcb");
  });

  it("shortens long addresses but keeps the code", () => {
    const { slug } = templateNameAndSlug("x.svg", url(`${"very-long-words-".repeat(8)}dieline-150010`));
    expect(slug.length).toBeLessThanOrEqual(80);
    expect(slug).toMatch(/-words-cgbbcb$|-long-cgbbcb$|-very-cgbbcb$/);
  });
});

describe("mapping file", () => {
  const md = "| id | kind | slug | name | templates |\n| `abc` | use | `food` | Food | 1 |\n| `def` | model | `tray-boxes` | Tray Boxes | 1 |\n\n| 1 | no | a.svg | https://example.com/a | def,abc |\n| 2 | no | b.svg | https://example.com/b | abc |";

  it("reads the rows with their categories", () => {
    expect(parseMapping(md).get("a.svg")).toEqual({ sr: 1, imported: false, file: "a.svg", url: "https://example.com/a", categories: [{ kind: "model", slug: "tray-boxes", name: "Tray Boxes" }, { kind: "use", slug: "food", name: "Food" }] });
  });

  it("marks one row as imported", () => {
    const after = parseMapping(markImported(md, "a.svg"));
    expect([after.get("a.svg")!.imported, after.get("b.svg")!.imported]).toEqual([true, false]);
  });
});
