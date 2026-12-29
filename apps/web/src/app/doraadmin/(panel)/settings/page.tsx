import { HomeEditor } from "@/components/admin/pages/home-editor";
import { SettingsHeading } from "@/components/admin/settings-ui";
import { requireSuperAdmin } from "@/server/admin";
import { readSiteContent } from "@/server/site-content";
import { listHeroTemplateChoices, readHeroSettings } from "@/server/site-settings";

export const metadata = { title: "Settings: Home page" };

/** /doraadmin/settings: the first tab, the home page: its words, sections and their order, and the moving box of the hero. */
export default async function HomePageSettings() {
  await requireSuperAdmin();
  const [{ content }, hero, templates] = await Promise.all([readSiteContent(), readHeroSettings(), listHeroTemplateChoices()]);
  return (
    <section>
      <SettingsHeading title="Home page" description="Its words and sections, and the box that moves in the hero. Changes show on the site as soon as you save." />
      <HomeEditor initial={content.home} initialBox={hero.settings} templates={templates} />
    </section>
  );
}

/** Reads the signed-in session, so it cannot be part of a static shell. */
export const instant = false;
