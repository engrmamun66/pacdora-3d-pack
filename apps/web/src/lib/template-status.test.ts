import { describe, expect, it } from "vitest";
import { TEMPLATE_STATUS_VALUES, isPublicStatus, isTemplateStatus, templateStatus, templateStatusLabel } from "./template-status";

describe("public template statuses", () => {
  it("shows every status but Draft and Hide on the site", () => {
    expect(TEMPLATE_STATUS_VALUES.filter(isPublicStatus)).toEqual(["published", "sealed"]);
  });

  it("reads the retired steps as Published, but does not offer them", () => {
    for (const old of ["step-1", "step-2"]) {
      expect(templateStatus(old)).toBe("published");
      expect(templateStatusLabel(old)).toBe("Published");
      expect(isTemplateStatus(old)).toBe(false);
    }
  });

  it("keeps a template with an unknown stored status hidden", () => {
    expect(isPublicStatus(templateStatus("step-9"))).toBe(false);
  });
});
