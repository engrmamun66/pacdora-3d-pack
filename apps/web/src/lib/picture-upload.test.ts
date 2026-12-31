import { describe, expect, it } from "vitest";
import { MAX_UPLOAD_BYTES } from "./image-sniff";
import { checkPictures, namePasted } from "./picture-upload";

const file = (name: string, type = "image/png", size = 4) => new File([new Uint8Array(size)], name, { type });

describe("checkPictures", () => {
  it("takes PNG and JPEG and says how many other files were skipped", () => {
    const r = checkPictures([file("a.png"), file("b.jpg", "image/jpeg"), file("c.webp", "image/webp"), file("d.pdf", "application/pdf")]);
    expect(r.ok.map((f) => f.name)).toEqual(["a.png", "b.jpg"]);
    expect(r.problems).toEqual(["2 files were skipped: only PNG or JPEG can be added."]);
  });

  it("names a picture that is too big, and takes one of exactly the limit", () => {
    const r = checkPictures([file("max.png", "image/png", MAX_UPLOAD_BYTES), file("big.png", "image/png", MAX_UPLOAD_BYTES + 1)]);
    expect(r.ok.map((f) => f.name)).toEqual(["max.png"]);
    expect(r.problems).toEqual(['"big.png" is larger than 10 MB.']);
  });
});

describe("namePasted", () => {
  it("numbers copied pictures after the last pasted one", async () => {
    const [a, b] = namePasted([file("image.png", "image/png", 7), file("image.jpeg", "image/jpeg")], ["logo.png", "Pasted picture 2.png", "Pasted picture 10.png"]);
    expect([a!.name, a!.type, a!.size]).toEqual(["Pasted picture 11.png", "image/png", 7]);
    expect([b!.name, b!.type]).toEqual(["Pasted picture 12.jpeg", "image/jpeg"]);
  });

  it("keeps the name of a copied file", () => {
    expect(namePasted([file("Mithai logo.png"), file("image.webp", "image/webp")], []).map((f) => f.name)).toEqual(["Mithai logo.png", "image.webp"]);
  });
});
