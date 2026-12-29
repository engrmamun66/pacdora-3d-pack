import { describe, expect, it } from "vitest";
import { readCameFrom } from "./came-from";

const site = "https://shop.test";

describe("where a dieline page was opened from", () => {
  it("keeps the page number and the filters of a list", () => {
    expect(readCameFrom(`${site}/doraadmin/templates?cat=c1&status=published&page=3`, site)).toEqual({ href: "/doraadmin/templates?cat=c1&status=published&page=3", label: "Templates", page: 3 });
    expect(readCameFrom("/templates?q=tray&cat=use%3Agift-boxes")).toEqual({ href: "/templates?q=tray&cat=use%3Agift-boxes", label: "Templates", page: null });
    expect(readCameFrom("/doraadmin/templates?page=1")?.page).toBeNull();
    expect(readCameFrom("/doraadmin/templates?page=x")?.page).toBeNull();
  });
  it("names the other pages with a link to a dieline", () => {
    expect(readCameFrom("/doraadmin/templates/a-box/edit")?.label).toBe("Edit template");
    expect(readCameFrom("/my-dashboard?tab=templates&view=list")?.label).toBe("My templates");
    expect(readCameFrom("/my-dashboard")?.label).toBe("My dashboard");
    expect(readCameFrom("/my-dashboard/orders/o1")?.label).toBe("Order");
    expect(readCameFrom("/dielines/a-box")?.label).toBe("Dieline details");
  });
  it("refuses other sites and pages that are not a way back", () => {
    for (const bad of ["https://evil.test/templates", "//evil.test/templates", "\\\\evil.test/templates", "javascript:alert(1)", "/template/dieline/a-box", "/login", "/", "", null, undefined, `/templates?q=${"a".repeat(2000)}`]) {
      expect(readCameFrom(bad, site)).toBeNull();
    }
  });
});
