import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getAdminTemplateLinks } from "@/server/admin";
import { requireUser } from "@/server/session";
import { getProject, getSaveAsOptions } from "@/server/projects";
import { SessionGuardHost } from "@/components/auth/session-guard-host";
import { DielineWorkspace } from "@/components/dielines/workspace";
import { SceneAudience } from "@/components/viewer3d/scene-tools-provider";
import { sceneAudience } from "@/server/scene-tools";
import { getWatermark } from "@/server/site-settings";
import { IMPORTED_GENERATOR_ID, type WindowSpec } from "@packaging/dieline-engine";
import { loadImportedSource } from "@/server/imported-templates";
import { readViewSettings } from "@/lib/view-settings";
import { isMergedView, readViewTab } from "@/lib/view-tab";

async function ProjectView({ params, searchParams }: { params: PageProps<"/projects/[id]">["params"]; searchParams: PageProps<"/projects/[id]">["searchParams"] }) {
  const { id } = await params;
  const initialTab = readViewTab((await searchParams).view);
  const user = await requireUser();
  const project = await getProject(user.id, id);
  const watermark = await getWatermark(user);
  if (!project) notFound();
  if (!project.doc) {
    return <p className="p-6 text-destructive">This project file could not be read. It may come from a newer version of the app.</p>;
  }
  const imported = project.doc.template.generatorId === IMPORTED_GENERATOR_ID ? await loadImportedSource(project.doc.template.presetId) : null;
  if (project.doc.template.generatorId === IMPORTED_GENERATOR_ID && !imported) {
    return <p className="p-6 text-destructive">The template this project was made from is no longer available.</p>;
  }
  return (
    <SceneAudience is={await sceneAudience()}>
    <SessionGuardHost email={user.email} />
    <DielineWorkspace
      mode={{ kind: "edit", projectId: project.id }}
      generatorId={project.doc.template.generatorId}
      {...(imported ? { imported: { templateId: imported.templateId, flat: imported.flat, fold: imported.fold, pieces: imported.pieces, assembly: imported.assembly } } : {})}
      initialView={readViewSettings(project.template.viewSettings)}
      modelId={project.doc.template.presetId}
      title={project.name}
      description={`Last saved ${project.updatedAt.toISOString().replace("T", " ").slice(0, 16)} UTC`}
      initialName={project.name}
      initialParams={project.doc.template.params}
      initialMaterial={project.doc.template.material ?? null}
      initialWindows={(project.doc.windows ?? []) as WindowSpec[]}
      initialTab={initialTab}
      initialMerged={isMergedView((await searchParams).view)}
      watermark={watermark}
      viewer={{ name: user.name, email: user.email, image: user.image ?? null }}
      saveOptions={await getSaveAsOptions(user.id, project.id)}
      adminLinks={await getAdminTemplateLinks(project.doc.template.presetId)}
    />
    </SceneAudience>
  );
}

export default function ProjectPage({ params, searchParams }: PageProps<"/projects/[id]">) {
  return (
    <Suspense fallback={<div className="h-dvh animate-pulse bg-muted" />}>
      <ProjectView params={params} searchParams={searchParams} />
    </Suspense>
  );
}
