import { PaperPatternsForm } from "@/components/admin/paper-patterns-form";
import { SettingsHeading } from "@/components/admin/settings-ui";
import { requireSuperAdmin } from "@/server/admin";
import { readPaperChoice } from "@/server/paper-patterns";

export const metadata = { title: "Settings: Paper patterns" };

/** /doraadmin/settings/paper-patterns: which paper surface each board family shows in the 3D views (docs/paper-patterns.md). */
export default async function PaperPatternSettings() {
  await requireSuperAdmin();
  const { choice, updatedAt } = await readPaperChoice();
  return (
    <section aria-label="Paper patterns">
      <SettingsHeading
        title="Paper patterns"
        description={`How each paper looks in 3D, on the dieline pages, in the online design page, in the shared template pages and here in the admin. Pick one pattern for every paper, try it on the box, then save.${updatedAt ? ` Last saved ${updatedAt.toISOString().slice(0, 16).replace("T", " ")} UTC.` : ""}`}
      />
      <PaperPatternsForm initial={choice} />
    </section>
  );
}

/** Reads the signed-in session, so it cannot be part of a static shell. */
export const instant = false;
