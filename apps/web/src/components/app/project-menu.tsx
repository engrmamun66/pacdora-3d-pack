"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CopyPlus, Menu, Pencil, Save } from "lucide-react";
import { deleteProject } from "@/app/(app)/projects/actions";
import { useConfirmedSubmit } from "@/components/ui/confirm-host";
import { authClient } from "@/lib/auth-client";
import type { SaveAsOptions } from "@/server/projects";

export type SaveAs = (name: string, organize?: { categoryId: string | null; tagIds: string[] }) => Promise<{ ok: boolean; message: string | null }>;

const row = "flex w-full items-center justify-between gap-3 rounded-lg px-3 py-1.5 text-left text-sm";
const rowLive = `${row} hover:bg-muted focus-visible:bg-muted focus-visible:outline-none`;

/**
 * The hamburger button and its menu, the same on the dieline page and the online design page: the project's name, Save, Save as, the
 * ways to other pages, Delete project and Log out. Closes on outside click, Escape and when a choice is made.
 */
export function ProjectMenu({
  name,
  onName,
  onNameDone,
  onNameCancel,
  projectId,
  canSave,
  saveHint,
  saving,
  save,
  onSaveAs,
  beforeLeave,
  beforeDelete,
  compact = false,
}: {
  name: string;
  onName: (v: string) => void;
  /** The name is typed (Enter, another field, the menu closes); for a page where Save does not keep it. May be called twice for one name. */
  onNameDone?: () => void;
  /** Escape: the name goes back to what it was. */
  onNameCancel?: () => void;
  projectId: string | null;
  canSave: boolean;
  /** Why saving is switched off (not signed in); shown as a tooltip. */
  saveHint?: string | undefined;
  saving: boolean;
  /** What Save does: send the form with this id, or call this. */
  save: { form: string } | (() => void);
  onSaveAs: () => void;
  /** Runs before another page opens or the person is logged out; false = stay here. */
  beforeLeave?: () => Promise<boolean>;
  /** Runs once the person said yes to deleting the project (stop saving what is about to go). */
  beforeDelete?: () => void;
  /** For a low top bar: a smaller button. */
  compact?: boolean;
}) {
  const router = useRouter();
  const confirmed = useConfirmedSubmit();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      // The question before deleting is a box outside the menu: closing the menu there would take the form it answers with it.
      if (!box.current || box.current.contains(e.target as Node) || (e.target instanceof Element && e.target.closest("dialog"))) return;
      setOpen(false);
      onNameDone?.();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      onNameCancel?.();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open, onNameDone, onNameCancel]);

  /** A choice was made: the menu closes, and the typed name is kept. */
  const close = () => {
    setOpen(false);
    onNameDone?.();
  };
  const go = async (href: string) => {
    close();
    if (beforeLeave && !(await beforeLeave())) return;
    router.push(href);
  };
  const rule = <div role="separator" className="my-0.5 h-px bg-border" />;

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label="Menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
        className={`grid ${compact ? "size-8" : "size-10"} place-items-center rounded-full transition-colors hover:bg-muted ${open ? "bg-muted" : ""}`}
      >
        <Menu className="size-5" aria-hidden />
      </button>
      {open ? (
        <div role="menu" aria-label="Main menu" className={`absolute left-0 ${compact ? "top-10" : "top-12"} z-50 w-64 rounded-2xl border bg-popover p-1.5 text-popover-foreground shadow-xl ring-1 ring-foreground/5`}>
          <div className="flex items-center gap-2 rounded-lg px-3 py-1.5">
            <input
              ref={nameInput}
              aria-label="Project name"
              value={name}
              maxLength={120}
              onChange={(e) => onName(e.target.value)}
              onBlur={onNameDone}
              onKeyDown={(e) => {
                if (e.key === "Enter") onNameDone?.();
              }}
              className="min-w-0 flex-1 truncate bg-transparent text-sm font-medium outline-none focus-visible:underline"
            />
            <button type="button" aria-label="Rename" onClick={() => nameInput.current?.focus()} className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
              <Pencil className="size-3.5" aria-hidden />
            </button>
          </div>
          {rule}
          <button
            {...(typeof save === "function" ? { type: "button" as const } : { type: "submit" as const, form: save.form })}
            role="menuitem"
            disabled={saving || !canSave}
            title={saveHint}
            className={`${rowLive} disabled:cursor-not-allowed disabled:opacity-60`}
            onClick={() => {
              // The button must still be there when the browser sends the form.
              if (typeof save !== "function") return void requestAnimationFrame(close);
              close();
              save();
            }}
          >
            {saving ? "Saving…" : "Save"}
            <Save className="size-4 text-muted-foreground" aria-hidden />
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!canSave}
            title={saveHint}
            className={`${rowLive} disabled:cursor-not-allowed disabled:opacity-60`}
            onClick={() => {
              close();
              onSaveAs();
            }}
          >
            Save as…
            <CopyPlus className="size-4 text-muted-foreground" aria-hidden />
          </button>
          {rule}
          <button type="button" role="menuitem" className={rowLive} onClick={() => void go("/templates")}>Create new project</button>
          {rule}
          <button type="button" role="menuitem" className={rowLive} onClick={() => void go("/my-dashboard?tab=templates")}>My projects</button>
          <button type="button" role="menuitem" className={rowLive} onClick={() => void go("/my-dashboard?tab=settings")}>Settings</button>
          <button type="button" role="menuitem" className={rowLive} onClick={() => void go("/")}>Homepage</button>
          {projectId ? (
            <>
              {rule}
              <form
                action={(fd) => {
                  beforeDelete?.();
                  return deleteProject(fd);
                }}
                onSubmit={confirmed({ title: `Delete "${name}"?`, description: "The project and its design are removed. This cannot be undone." })}
              >
                <input type="hidden" name="projectId" value={projectId} />
                <button type="submit" role="menuitem" className={`${rowLive} text-destructive`}>Delete project</button>
              </form>
            </>
          ) : null}
          {rule}
          <button
            type="button"
            role="menuitem"
            className={`${rowLive} font-medium text-red-600 dark:text-red-400`}
            onClick={async () => {
              if (beforeLeave && !(await beforeLeave())) return;
              await authClient.signOut();
              router.push("/login");
              router.refresh();
            }}
          >
            Log out
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * "Save as": asks for a name and keeps the current values as a new project (the open one stays as it is).
 * Slides down from the top like the other popups; Enter saves, Esc or Cancel closes. The form is only
 * mounted while the dialog is open, so it starts with the suggested name each time.
 */
export function SaveAsDialog({ dlg, open, onOpenChange, name, options, note, onSaveAs }: { dlg: React.RefObject<HTMLDialogElement | null>; open: boolean; onOpenChange: (open: boolean) => void; name: string; options: SaveAsOptions | null; /** What the copy keeps, in one or two sentences. */ note?: string; onSaveAs: SaveAs }) {
  return (
    <dialog
      ref={dlg}
      aria-labelledby="save-as-title"
      className="drop-dialog w-[min(28rem,calc(100vw-24px))] rounded-b-2xl border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/30"
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
      onClose={() => onOpenChange(false)}
    >
      {open ? <SaveAsForm name={name} options={options} note={note} onSaveAs={onSaveAs} onDone={() => dlg.current?.close()} /> : null}
    </dialog>
  );
}

function SaveAsForm({ name, options, note = "Keeps what you see now as a new template. The template you are in stays as it was last saved.", onSaveAs, onDone }: { name: string; options: SaveAsOptions | null; note?: string | undefined; onSaveAs: SaveAs; onDone: () => void }) {
  const [text, setText] = useState(name);
  // The customer's own category and tags: a group with nothing to choose from is not shown at all.
  const categories = options?.categories ?? [];
  const tags = options?.tags ?? [];
  const [categoryId, setCategoryId] = useState<string>(options?.categoryId ?? "");
  const [tagIds, setTagIds] = useState<string[]>(options?.tagIds ?? []);
  const toggleTag = (id: string) => setTagIds((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ghost = "inline-flex h-10 items-center gap-2 rounded-lg border bg-background px-4 text-sm font-medium transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60";
  const primary = "inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary/85 disabled:cursor-not-allowed disabled:opacity-70";
  return (
    <form
      className="flex flex-col gap-4 p-5"
      onSubmit={async (e) => {
        e.preventDefault();
        const value = text.trim();
        if (!value) return setError("Give the new template a name.");
        setBusy(true);
        setError(null);
        const r = await onSaveAs(value, categories.length > 0 || tags.length > 0 ? { categoryId: categoryId || null, tagIds } : undefined).catch(() => ({ ok: false, message: "Could not save. Please try again." }));
        setBusy(false);
        if (r.ok) onDone();
        else setError(r.message ?? "Could not save.");
      }}
    >
      <div>
        <h2 id="save-as-title" className="text-base font-semibold">Save as</h2>
        <p className="text-sm text-muted-foreground">{note}</p>
      </div>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Name of the new template
        <input
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          value={text}
          maxLength={120}
          onChange={(e) => setText(e.target.value)}
          aria-invalid={error ? true : undefined}
          className="h-10 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        />
      </label>
      {categories.length > 0 ? (
        <label className="flex flex-col gap-1 text-sm font-medium">
          Category
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="h-10 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50">
            <option value="">No category</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      ) : null}
      {tags.length > 0 ? (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-sm font-medium">Tags</legend>
          <div className="flex flex-wrap gap-1.5">
            {tags.map((t) => {
              const on = tagIds.includes(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleTag(t.id)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none ${on ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
                >
                  {t.name}
                </button>
              );
            })}
          </div>
        </fieldset>
      ) : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <button type="button" className={`${ghost} !border-red-600 !bg-red-600 !text-white hover:!bg-red-700`} disabled={busy} onClick={onDone}>Cancel</button>
        <button type="submit" className={primary} disabled={busy}>{busy ? "Saving…" : "Save as new template"}</button>
      </div>
    </form>
  );
}

/** The name offered by "Save as" for a saved project: "<name> copy". */
export function copyName(name: string): string {
  const base = name.trim();
  return base ? `${base} copy`.slice(0, 120) : base;
}
