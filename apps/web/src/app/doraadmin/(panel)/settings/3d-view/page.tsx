import { SceneBackdropForm } from "@/components/admin/scene-backdrop-form";
import { SettingsHeading } from "@/components/admin/settings-ui";
import { requireSuperAdmin } from "@/server/admin";
import { readSceneBackdrops } from "@/server/scene-backdrop";

export const metadata = { title: "Settings: 3D view" };

/** /doraadmin/settings/3d-view: the light and the dark background behind the box in every 3D view. */
export default async function SceneSettings() {
  await requireSuperAdmin();
  const { settings, updatedAt } = await readSceneBackdrops();
  return (
    <section aria-label="3D view">
      <SettingsHeading
        title="3D view"
        description={`The background behind the box, on the dieline pages, in the online design page, in the shared template pages and here in the admin. Visitors start with the light theme and change it with the sun / moon button above the ruler. A background picture a visitor picks covers it.${updatedAt ? ` Last saved ${updatedAt.toISOString().slice(0, 16).replace("T", " ")} UTC.` : ""}`}
      />
      <SceneBackdropForm initial={settings} />
    </section>
  );
}

/** Reads the signed-in session, so it cannot be part of a static shell. */
export const instant = false;
