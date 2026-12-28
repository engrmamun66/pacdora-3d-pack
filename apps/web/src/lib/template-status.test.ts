import { describe, expect, it } from "vitest";
import { TEMPLATE_STATUS_VALUES, isPublicStatus, templateStatus } from "./template-status";

describe("public template statuses", () => {
  it("shows every status but Draft and Hide on the site", () => {
    expect(TEMPLATE_STATUS_VALUES.filter(isPublicStatus)).toEqual(["step-1", "step-2", "published", "sealed"]);
  });

  it("keeps a template with an unknown stored status hidden", () => {
    expect(isPublicStatus(templateStatus("step-9"))).toBe(false);
  });
});
