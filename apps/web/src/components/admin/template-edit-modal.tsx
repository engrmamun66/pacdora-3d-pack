"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, SquarePen, X } from "lucide-react";
import { confirmAction } from "@/lib/confirm";
import { ADMIN_FRAME } from "./admin-shell";
import { watchRequests, type FrameRequests } from "./frame-requests";
import { markLastEdited } from "./last-edited-row";

const LIST = "/doraadmin/templates";

/**
 * Icon button that opens the edit page of a template over the list, edge to edge. It is the edit page itself in a frame
 * (AdminShell leaves its sidebar and top bar out there), so both ways to edit are always the same. Closing it brings the
 * list back where it was, with the saved changes: a save that is still running is waited for, unsaved changes are asked about first.
 */
export function TemplateEditModalButton({ slug, name, className }: { slug: string; name: string; className: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-label={`Edit ${name} in full screen`} title="Edit in full screen, over this list" aria-haspopup="dialog" className={className} onClick={() => { markLastEdited(slug); setOpen(true); }}>
        <SquarePen className="size-4" />
      </button>
      {open ? <TemplateEditModal slug={slug} name={name} onClosed={() => setOpen(false)} /> : null}
    </>
  );
}

function TemplateEditModal({ slug, name, onClosed }: { slug: string; name: string; onClosed: () => void }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const closing = useRef(false);
  const requests = useRef<FrameRequests | null>(null);
  const [saving, setSaving] = useState(false);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const address = `${LIST}/${encodeURIComponent(slug)}/edit`;

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    // The list behind keeps still when the scrolling of the edit page reaches its end.
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = before;
    };
  }, []);

  /** The edit page holds a "beforeunload" back while it has unsaved changes. Taking a frame away does not send one, so it is asked here. */
  const hasUnsaved = () => {
    try {
      return frame.current?.contentWindow?.dispatchEvent(new Event("beforeunload", { cancelable: true })) === false;
    } catch {
      return false; // the frame shows an error page of the browser
    }
  };

  async function close() {
    if (closing.current) return;
    closing.current = true;
    if (await mayClose()) dialog.current?.close();
    closing.current = false;
  }

  async function mayClose(): Promise<boolean> {
    if (requests.current?.busy()) {
      // Closed now, the list would be loaded before the save is done and show the old data; a picture on its way could get lost.
      setSaving(true);
      const done = await requests.current.settle();
      setSaving(false);
      if (!done && requests.current.busy()) return confirmAction({ title: "Close while saving?", description: `"${name}" is still being saved. The last changes may be lost.`, confirmLabel: "Close anyway" });
      if (!done) return false; // the edit page says what went wrong
    }
    return !hasUnsaved() || confirmAction({ title: "Close without saving?", description: `The changes to "${name}" are not saved yet. They will be lost.`, confirmLabel: "Close without saving" });
  }

  function onLoad() {
    const win = frame.current?.contentWindow;
    try {
      // Signed out, the address goes to the login page, which no page may frame: reading the address then throws.
      if (!win || !win.location.pathname.endsWith("/edit")) return setState("failed");
    } catch {
      return setState("failed");
    }
    requests.current = watchRequests(win as Window & typeof globalThis);
    // "Back to list": the list is right behind.
    win.addEventListener(
      "click",
      (e) => {
        const a = (e.target as Element | null)?.closest?.("a");
        if (!a || a.target === "_blank" || e.metaKey || e.ctrlKey || e.shiftKey || a.getAttribute("href") !== LIST) return;
        e.preventDefault();
        e.stopPropagation();
        void close();
      },
      true,
    );
    setState("ready");
    win.focus(); // so Ctrl/Cmd + S and the scroll keys work at once
  }

  return (
    <dialog
      ref={dialog}
      aria-label={`Edit ${name}`}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        void close();
      }}
      onCancel={(e) => {
        e.preventDefault();
        void close();
      }}
      onClose={() => {
        onClosed();
        router.refresh(); // the row may have a new name, status or picture
      }}
      className="m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden border-0 bg-background p-0 text-foreground"
    >
      <div className="flex size-full flex-col">
        <div className="flex h-12 shrink-0 items-center gap-3 border-b bg-card pr-2 pl-4 sm:pl-6 lg:pl-8">
          <p className="min-w-0 flex-1 truncate text-sm font-semibold" title={name}>Edit {name}</p>
          {saving ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" aria-hidden /> Saving…</p> : null}
          <button type="button" onClick={() => void close()} aria-label="Close" title="Close" className="grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className="relative min-h-0 flex-1">
          {/* Unseen until it is ready: an empty frame flashes white in the dark theme. */}
          <iframe ref={frame} name={ADMIN_FRAME} src={address} title={`Edit ${name}`} onLoad={onLoad} className={`size-full border-0 ${state === "ready" ? "" : "invisible"}`} />
          {state === "loading" ? (
            <p role="status" className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-5 animate-spin" aria-hidden /> Opening the template…
            </p>
          ) : null}
          {state === "failed" ? (
            <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-4 text-center text-sm">
              <p>The edit page did not open here. You may have been signed out.</p>
              <a href={address} className="inline-flex h-9 items-center rounded-lg border bg-card px-3.5 font-medium hover:bg-muted">Open it as a page</a>
            </div>
          ) : null}
        </div>
      </div>
    </dialog>
  );
}
