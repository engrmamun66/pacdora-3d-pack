import { ChromeEditor } from "@/components/admin/pages/other-editors";
import { SettingsHeading } from "@/components/admin/settings-ui";
import { requireSuperAdmin } from "@/server/admin";
import { readSiteContent } from "@/server/site-content";

export const metadata = { title: "Settings: Header and footer" };

/** /doraadmin/settings/header-footer: what every public page shares. */
export default async function HeaderFooterAdmin() {
  await requireSuperAdmin();
  const { content } = await readSiteContent();
  return (
    <section>
      <SettingsHeading title="Header and footer" description="The announcement, the menu and the footer of every public page. Changes show on the site as soon as you save." />
      <ChromeEditor initial={content.chrome} />
    </section>
  );
}

/** Reads the signed-in session, so it cannot be part of a static shell. */
export const instant = false;
