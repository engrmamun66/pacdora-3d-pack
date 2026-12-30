import { describe, expect, it } from "vitest";
import { shortName, templateNameFromFile } from "./template-name";

describe("templateNameFromFile", () => {
  it("lowercases everything except the first letter", () => {
    expect(templateNameFromFile("gable-box-with-window-dieline.svg")).toBe("Gable box with window dieline");
    expect(templateNameFromFile("CUSTOM_Dimensions Box.SVG")).toBe("Custom dimensions box");
    expect(templateNameFromFile("Mailer BOX (2).svg")).toBe("Mailer box (2)");
  });
  it("copes with an empty name", () => {
    expect(templateNameFromFile(".svg")).toBe("");
  });
});

describe("shortName", () => {
  it("keeps whole words, at most 22 letters", () => {
    expect(shortName("Custom dimensions book box luxury box dieline ehcbcc")).toBe("Custom dimensions book…");
    expect(shortName("Custom dimensions envelopes dieline")).toBe("Custom dimensions…");
    expect(shortName("Gable box - with a round window")).toBe("Gable box - with a…");
    expect(shortName("Mailer box insert (2 pieces)")).toBe("Mailer box insert (2…");
    expect(shortName("Sweet box with handle - two pieces")).toBe("Sweet box with handle…");
  });
  it("leaves a name that fits alone, and never breaks a word", () => {
    expect(shortName("Sweet box dieline")).toBe("Sweet box dieline");
    expect(shortName("Gable box with a window")).toBe("Gable box with a…");
    expect(shortName("Gable box with  window ")).toBe("Gable box with window");
    expect(shortName("Pharmaceuticalcartonboxes for pills")).toBe("Pharmaceuticalcartonboxes…");
    expect(shortName("")).toBe("");
  });
});
