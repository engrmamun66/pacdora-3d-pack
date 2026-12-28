/**
 * Template status names, in the order the admin dropdown shows them.
 *
 * Edit the `label` of any status here to rename it. Do NOT change `value`: it is what the
 * database stores (template.status).
 *
 * `public: true` shows templates with that status on the public site. The database keeps the
 * answer per template (template.published), so changing it here also needs a migration that
 * updates the stored rows.
 */
export const templateStatusConfig = [
  { value: "draft", label: "Draft", public: false },
  { value: "step-1", label: "Step 1", public: true },
  { value: "step-2", label: "Step 2", public: true },
  { value: "hide", label: "Hide", public: false },
  { value: "published", label: "Published", public: true },
  { value: "sealed", label: "Sealed", public: true },
] as const;
