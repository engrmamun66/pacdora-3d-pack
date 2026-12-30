/**
 * Starter categories (seeded; admins can rename, reorder, add and delete them).
 * "All" is not a category: it means "no filter" in the template browser.
 */
export type CategoryKind = "use" | "model";

export const CATEGORY_KINDS: { kind: CategoryKind; label: string }[] = [
  { kind: "use", label: "By uses" },
  { kind: "model", label: "By models" },
];

export const SEED_CATEGORIES: Record<CategoryKind, string[]> = {
  use: [
    "Gift Boxes", "DIY Boxes", "Shipping Boxes", "Mailer Boxes", "Food", "Toys", "Coffee", "Tobacco",
    "Personal Care", "Beverage", "Office", "Barbie Box", "Candies", "Medicine", "Alcohol", "Milk & Yogurt",
  ],
  model: [
    "FEFCO Boxes", "Folding Boxes", "Tray Boxes", "Display Boxes", "Tuck End Boxes", "Box Inserts", "Paper Bags",
    "Rigid Boxes", "Window Boxes", "Boxes with Lid", "Storage Boxes", "Tuck End Box Variations", "Envelopes",
    "Sleeves", "Folders", "Cards & Tags", "Polygonal Boxes", "Sphere Boxes", "Triangle Boxes", "Pouches", "Others",
  ],
};

/** A split template (a box of several separate pieces) always gets this category, and only this one. */
export const SPLIT_CATEGORY = { kind: "model", slug: "storage-boxes", name: "Storage Boxes" } as const satisfies { kind: CategoryKind; slug: string; name: string };
