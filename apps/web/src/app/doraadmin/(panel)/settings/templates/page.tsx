import { TemplatesPageEditor } from "@/components/admin/pages/other-editors";
import { SettingsHeading } from "@/components/admin/settings-ui";
import { requireSuperAdmin } from "@/server/admin";
import { readSiteContent } from "@/server/site-content";

export const metadata = { title: "Settings: Templates page" };

/** /doraadmin/settings/templates: the heading and the cards of the public template list. */
export default async function TemplatesPageContentAdmin() {
  await requireSuperAdmin();
  const { content } = await readSiteContent();
  return (
    <section>
      <SettingsHeading title="Templates page" description="The heading of the template list and the look of its cards. Changes show on the site as soon as you save." />
      <TemplatesPageEditor initial={content.templatesPage} />
    </section>
  );
}

/** Reads the signed-in session, so it cannot be part of a static shell. */
export const instant = false;
