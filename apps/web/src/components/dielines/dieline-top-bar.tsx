"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, CopyPlus, Download, ExternalLink, Link2, Pencil, Save, Share2 } from "lucide-react";
import { notify } from "@/lib/notify";
import { site } from "@/config/site";
import { CameFromCrumbs } from "@/components/app/came-from";
import type { CameFrom } from "@/lib/came-from";
import { ProjectMenu, SaveAsDialog, copyName, type SaveAs } from "@/components/app/project-menu";
import { UserMenuClient } from "@/components/app/user-menu-client";
import type { AdminTemplateLinks } from "@/server/admin";
import type { SaveAsOptions } from "@/server/projects";

/** Where the breadcrumb goes when the page was not opened from a list (a shared link, a bookmark). */
const TEMPLATES: CameFrom = { href: "/templates", label: "Templates", page: null };
const MY_TEMPLATES: CameFrom = { href: "/my-dashboard?tab=templates", label: "My templates", page: null };

/**
 * One grouped button: "Save", and a down arrow that opens a small menu with "Save as…".
 * Both need an account, so the whole group is switched off for a visitor who is not signed in.
 */
function SaveSplit({ saving, disabled, why, saveTitle, onSaveAs }: { saving: boolean; disabled: boolean; why: string | undefined; saveTitle: string; onSaveAs: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  const part = "inline-flex h-8 items-center gap-1.5 border bg-background text-[13px] font-medium transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60";
  return (
    <div ref={box} className="relative hidden sm:inline-flex">
      <button type="submit" form="project-form" disabled={saving || disabled} title={why ?? saveTitle} className={`${part} rounded-l-lg px-3`}>
        <Save className="size-3.5" aria-hidden /> {saving ? "Saving…" : "Save"}
      </button>
      <button
        type="button"
        disabled={disabled}
        aria-label="More save options"
        aria-haspopup="menu"
        aria-expanded={open}
        title={why ?? "More save options"}
        onClick={() => setOpen((o) => !o)}
        className={`${part} -ml-px w-8 justify-center rounded-r-lg px-0`}
      >
        <ChevronDown className="size-3.5" aria-hidden />
      </button>
      {open ? (
        <div role="menu" aria-label="Save options" className="absolute top-full right-0 z-30 mt-1.5 w-44 rounded-xl border bg-background p-1 shadow-lg">
          <button
            type="button"
            role="menuitem"
            autoFocus
            title="Save what you see as a new template with another name"
            onClick={() => {
              setOpen(false);
              onSaveAs();
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <CopyPlus className="size-4 text-muted-foreground" aria-hidden /> Save as…
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Top bar of the dieline page: home mark, the way back to the list it was opened from and the title, the menu, a saved/unsaved cloud, then
 * Design online, Share and the main Download button.
 */
export function DielineTopBar({
  title,
  name,
  onName,
  mode,
  projectId,
  saving,
  canSave,
  downloading,
  canDownload,
  downloadLabel,
  onDownload,
  onSaveAs,
  onDesignNewTab,
  saveOptions = null,
  viewer = null,
  adminLinks = null,
  centre,
}: {
  title: string;
  name: string;
  onName: (v: string) => void;
  mode: "create" | "edit";
  projectId: string | null;
  saving: boolean;
  canSave: boolean;
  downloading: boolean;
  canDownload: boolean;
  downloadLabel: string;
  onDownload: () => void;
  /** Keep the current values as a new project with this name (and the category / tags picked); resolves with how it went (the page opens the new project). */
  onSaveAs: SaveAs;
  /** On a template page: create the project and open the artwork editor in a new tab (the page itself moves on to the new project). */
  onDesignNewTab?: () => Promise<void>;
  /** The visitor's own categories and tags to choose from in "Save as". */
  saveOptions?: SaveAsOptions | null;
  /** Signed-in visitor: shown as a profile icon with an account menu. */
  viewer?: { name: string; email: string; image: string | null } | null;
  /** Super admins only, null for everyone else: a button to the page the template came from, to compare, and one to its edit page. Both open in a new tab. */
  adminLinks?: AdminTemplateLinks | null;
  /** Shown in the middle of the header on wide screens (e.g. the Dieline | 3D tabs). */
  centre?: React.ReactNode;
}) {
  const share = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
    } catch {
      notify.error("Could not copy the link", { description: window.location.href });
    }
  };
  const ghost = "inline-flex h-8 items-center gap-1.5 rounded-lg border bg-background px-3 text-[13px] font-medium transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60";
  const primary = "inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-[13px] font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary/85 disabled:cursor-not-allowed disabled:opacity-70";
  const saveAsDialog = useRef<HTMLDialogElement>(null);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const openSaveAs = () => {
    setSaveAsOpen(true);
    saveAsDialog.current?.showModal();
  };
  // Saving needs an account: a visitor who is not signed in sees the buttons switched off.
  const signedIn = Boolean(viewer);
  const mayHere = canSave && signedIn;
  const whyNot = signedIn ? undefined : "Log in to save";
  return (
    <header className="relative flex h-16 shrink-0 items-center gap-2 border-b bg-background px-4">
      <Link href="/" aria-label={`${site.name} home`} className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden><path d="M12 3 3 7.5v9L12 21l9-4.5v-9L12 3Z" /><path d="M3 7.5 12 12l9-4.5M12 12v9" /></svg>
      </Link>
      {/* On wide screens it grows up to the tabs in the middle: half the window minus what stands between them (two more buttons for a super admin). */}
      <CameFromCrumbs title={title} fallback={mode === "edit" ? MY_TEMPLATES : TEMPLATES} className={`mr-1 hidden min-w-0 max-w-[17rem] sm:block ${adminLinks ? "lg:max-w-[12.5rem] xl:max-w-[calc(50vw-22rem)] 2xl:max-w-[min(calc(50vw-25.5rem),36rem)]" : "xl:max-w-[min(calc(50vw-19rem),36rem)]"}`} />
      <ProjectMenu name={name} onName={onName} projectId={projectId} canSave={mayHere} saveHint={whyNot} saving={saving} save={{ form: "project-form" }} onSaveAs={openSaveAs} />
      {adminLinks?.source ? (
        <a href={adminLinks.source} target="_blank" rel="noopener noreferrer" aria-label="Open the source page in a new tab" title={`Source (only super admins see this): ${adminLinks.source}`} className={`${ghost} shrink-0 border-dashed max-sm:hidden max-2xl:w-8 max-2xl:justify-center max-2xl:px-0`}>
          <Link2 className="size-3.5" aria-hidden /> <span className="max-2xl:hidden">Source</span>
        </a>
      ) : null}
      {adminLinks ? (
        <Link href={adminLinks.edit} target="_blank" rel="noopener" prefetch={false} aria-label="Edit this template (opens in a new tab)" title="Edit template (only super admins see this)" className={`${ghost} shrink-0 border-dashed max-sm:hidden max-xl:w-8 max-xl:justify-center max-xl:px-0`}>
          <Pencil className="size-3.5" aria-hidden /> <span className="max-xl:hidden">Edit</span>
        </Link>
      ) : null}

      {centre ? <div className="pointer-events-none absolute inset-x-0 top-1/2 hidden -translate-y-1/2 justify-center lg:flex"><div className="pointer-events-auto">{centre}</div></div> : null}

      <div className="ml-auto flex items-center gap-2">
        <SaveSplit saving={saving} disabled={!mayHere} why={whyNot} saveTitle={mode === "edit" ? "Save the changes to this project" : "Save this as a project in My projects"} onSaveAs={openSaveAs} />
        {/* "Design Online" opens the artwork editor in this tab; the small arrow beside it opens it in a new tab. */}
        <div className="inline-flex">
          {mode === "edit" && projectId ? (
            <Link href={`/editor/${projectId}`} className={`${ghost} rounded-r-none`} title="Open the artwork editor">
              Design Online
            </Link>
          ) : (
            <button type="submit" form="project-form" name="next" value="editor" disabled={saving || !canSave || opening} className={`${ghost} rounded-r-none`} title="Create a project and open the artwork editor">
              {saving ? "Creating…" : "Design Online"}
            </button>
          )}
          {mode === "edit" && projectId ? (
            <Link href={`/editor/${projectId}`} target="_blank" rel="noopener" aria-label="Open the artwork editor in a new tab" title="Open the artwork editor in a new tab" className={`${ghost} -ml-px w-8 justify-center rounded-l-none !px-0`}>
              <ExternalLink className="size-4 shrink-0" aria-hidden />
            </Link>
          ) : (
            <button
              type="button"
              aria-label="Create a project and open the artwork editor in a new tab"
              title="Create a project and open the artwork editor in a new tab"
              disabled={saving || !canSave || opening || !onDesignNewTab}
              className={`${ghost} -ml-px w-8 justify-center rounded-l-none !px-0`}
              onClick={async () => {
                if (!onDesignNewTab) return;
                setOpening(true);
                try {
                  await onDesignNewTab();
                } finally {
                  setOpening(false);
                }
              }}
            >
              <ExternalLink className="size-4 shrink-0" aria-hidden />
            </button>
          )}
        </div>
        {mode === "create" ? (
          <button type="button" aria-label="Copy link" title="Copy link" onClick={() => void share()} className="grid size-8 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
            <Share2 className="size-4" aria-hidden />
          </button>
        ) : null}
        <button type="button" disabled={!canDownload || downloading} onClick={onDownload} className={primary}>
          <Download className="size-3.5" aria-hidden /> {downloading ? "Preparing…" : downloadLabel}
        </button>
        {viewer ? <UserMenuClient name={viewer.name} email={viewer.email} image={viewer.image} /> : null}
      </div>
      <SaveAsDialog dlg={saveAsDialog} open={saveAsOpen} onOpenChange={setSaveAsOpen} name={mode === "edit" ? copyName(name) : name.trim()} options={saveOptions} onSaveAs={onSaveAs} />
    </header>
  );
}
