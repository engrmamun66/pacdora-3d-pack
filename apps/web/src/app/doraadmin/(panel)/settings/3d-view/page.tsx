import { SceneBackdropForm } from "@/components/admin/scene-backdrop-form";
import { SceneSettingsTabs } from "@/components/admin/scene-settings-tabs";
import { SceneToolsForm } from "@/components/admin/scene-tools-form";
import { SettingsHeading } from "@/components/admin/settings-ui";
import { requireSuperAdmin } from "@/server/admin";
import { readSceneBackdrops } from "@/server/scene-backdrop";
import { readSceneTools } from "@/server/scene-tools";

export const metadata = { title: "Settings: 3D view" };

const savedAt = (at: Date | null) => (at ? ` Last saved ${at.toISOString().slice(0, 16).replace("T", " ")} UTC.` : "");

/** /doraadmin/settings/3d-view: the background of every 3D view, and its tools and shadow. */
export default async function SceneSettings() {
  await requireSuperAdmin();
  const [backdrops, tools] = await Promise.all([readSceneBackdrops(), readSceneTools()]);
  return (
    <section aria-label="3D view">
      <SettingsHeading title="3D view" description="How the 3D view looks and what it offers, on the dieline pages, in the online design page, in the shared template pages and here in the admin." />
      <SceneSettingsTabs
        theme={
          <>
            <p className="mb-3 max-w-4xl text-xs text-muted-foreground">The background behind the box. Visitors start with the dark theme and change it with the sun / moon button. A background picture a visitor picks covers it.{savedAt(backdrops.updatedAt)}</p>
            <SceneBackdropForm initial={backdrops.settings} />
          </>
        }
        tools={
          <>
            <SceneToolsForm initial={tools.settings} />
            {tools.updatedAt ? <p className="mt-2 text-xs text-muted-foreground">{savedAt(tools.updatedAt).trim()}</p> : null}
          </>
        }
      />
    </section>
  );
}

/** Reads the signed-in session, so it cannot be part of a static shell. */
export const instant = false;
