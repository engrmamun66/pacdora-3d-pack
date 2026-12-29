"use client";

import { useFormStatus } from "react-dom";
import { Trash2 } from "lucide-react";
import { deleteProject } from "@/app/(app)/projects/actions";
import { useConfirmedSubmit } from "@/components/ui/confirm-host";

/** Delete a saved template for good, after a question; My templates opens afterwards. For the header of the design page. */
export function DeleteProjectButton({ projectId, name, beforeDelete }: { projectId: string; name: string; /** Runs once the customer has said yes (stop saving what is about to go). */ beforeDelete?: () => void }) {
  const confirmed = useConfirmedSubmit();
  return (
    <form
      className="flex"
      action={(fd) => {
        beforeDelete?.();
        return deleteProject(fd);
      }}
      onSubmit={confirmed({ title: `Delete "${name}"?`, description: "It is removed from My templates for good, with its design, 3D pictures and share link. This cannot be undone." })}
    >
      <input type="hidden" name="projectId" value={projectId} />
      <DeleteIcon />
    </form>
  );
}

function DeleteIcon() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} title="Delete this template from My templates" aria-label="Delete this template from My templates" className="grid size-8 place-items-center rounded-md border border-destructive/40 text-destructive hover:bg-destructive/10 disabled:cursor-wait disabled:opacity-50">
      <Trash2 className="size-4" aria-hidden />
    </button>
  );
}
