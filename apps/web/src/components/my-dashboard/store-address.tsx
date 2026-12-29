"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Pencil, X } from "lucide-react";
import { notify } from "@/lib/notify";
import { MAX_STORE_SLUG, MIN_STORE_SLUG, isStoreSlug, typedStoreSlug } from "@/lib/store-slug";
import { checkMyStoreSlug, saveMyStoreSlug } from "@/app/(dash)/my-dashboard/portal-actions";
import type { StoreSlugCheck } from "@/server/store-address";

const btn = "inline-flex h-9 items-center gap-1.5 rounded-lg border bg-background px-3 text-sm font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

/**
 * The address of the Client's shop page, with a pencil to change the name in it. While they type, the server says whether the name is
 * free; for a taken one it offers free names close to it, one click each.
 */
export function StoreAddress({ origin, name }: { origin: string; name: string }) {
  const router = useRouter();
  const host = origin.replace(/^https?:\/\//, "");
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(name);
  /** The last answer, and the name it is about (an answer about another name is not shown). */
  const [answer, setAnswer] = useState<{ slug: string; check: StoreSlugCheck } | null>(null);
  const [saving, startSave] = useTransition();
  const field = useRef<HTMLInputElement>(null);
  const timer = useRef(0);
  const latest = useRef(name);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const slug = text.replace(/-+$/, "");
  const valid = isStoreSlug(slug);
  const same = slug === name;
  const check = answer?.slug === slug ? answer.check : null;
  const checking = valid && !same && !check;

  const change = (next: string) => {
    const wanted = next.replace(/-+$/, "");
    setText(next);
    latest.current = wanted;
    window.clearTimeout(timer.current);
    if (!isStoreSlug(wanted) || wanted === name || wanted === answer?.slug) return;
    timer.current = window.setTimeout(async () => {
      const r = await checkMyStoreSlug(wanted).catch((): StoreSlugCheck => ({ state: "invalid", message: "Could not check this name. Check your connection." }));
      if (latest.current === wanted) setAnswer({ slug: wanted, check: r });
    }, 350);
  };
  const pick = (idea: string) => {
    window.clearTimeout(timer.current);
    latest.current = idea;
    setText(idea);
    setAnswer({ slug: idea, check: { state: "free" } }); // the server has just said so; saving checks it again
    field.current?.focus();
  };
  const start = () => {
    setText(name);
    setAnswer(null);
    latest.current = name;
    setOpen(true);
    requestAnimationFrame(() => field.current?.select());
  };
  const close = () => {
    window.clearTimeout(timer.current);
    setOpen(false);
  };
  const save = () =>
    startSave(async () => {
      window.clearTimeout(timer.current);
      const r = await saveMyStoreSlug(slug).catch((): StoreSlugCheck => ({ state: "invalid", message: "Could not save. Check your connection and try again." }));
      if (r.state !== "current") return setAnswer({ slug, check: r });
      notify.success("Shop address saved.", { id: "store-address" });
      setOpen(false);
      router.refresh();
    });

  if (!open) {
    return (
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <span className="min-w-0 truncate text-sm text-muted-foreground" title={`${origin}/${name}/templates`}>
          {host}/<span className="font-medium text-foreground">{name}</span>/templates
        </span>
        <button type="button" onClick={start} aria-label="Change the name in your shop address" title="Change the name in your shop address" className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <Pencil className="size-3.5" aria-hidden />
        </button>
      </div>
    );
  }

  const problem = check && (check.state === "taken" || check.state === "invalid") ? check.message : null;
  const note = problem ?? (same ? "This is your address now." : !valid ? `Use ${MIN_STORE_SLUG} to ${MAX_STORE_SLUG} English letters, numbers and dashes.` : checking ? "Checking…" : "This name is free.");
  return (
    <form
      className="flex w-full min-w-0 flex-1 basis-80 flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && !same && !saving && !problem) save();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <label className={`flex h-9 w-full items-center sm:w-auto sm:min-w-56 sm:flex-1 rounded-lg border bg-background pr-2.5 pl-3 text-sm focus-within:ring-2 focus-within:ring-ring ${problem ? "border-destructive" : ""}`}>
          <span className="sr-only">Name in your shop address</span>
          <span aria-hidden className="shrink-0 text-muted-foreground">{host}/</span>
          <input ref={field} value={text} onChange={(e) => change(typedStoreSlug(e.target.value))} maxLength={MAX_STORE_SLUG} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} aria-invalid={problem !== null} aria-describedby="store-address-note" className="h-full min-w-0 flex-1 bg-transparent font-medium outline-none" />
          {checking || saving ? <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none" aria-hidden /> : problem ? <X className="size-4 shrink-0 text-destructive" aria-hidden /> : check?.state === "free" ? <Check className="size-4 shrink-0 text-emerald-600" aria-hidden /> : null}
        </label>
        <button type="submit" disabled={!valid || same || saving || problem !== null} className="cta inline-flex h-9 items-center rounded-lg px-4 text-sm font-medium disabled:opacity-50">{saving ? "Saving…" : "Save"}</button>
        <button type="button" onClick={close} disabled={saving} className={btn}>Cancel</button>
      </div>
      <p id="store-address-note" role="status" className={`text-xs ${problem ? "text-destructive" : check?.state === "free" ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}`}>{note}</p>
      {check?.state === "taken" && check.ideas.length > 0 ? (
        <div role="group" aria-label="Free names" className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Free names:</span>
          {check.ideas.map((idea) => (
            <button key={idea} type="button" onClick={() => pick(idea)} className="inline-flex h-7 items-center rounded-full border bg-background px-2.5 text-xs font-medium hover:border-foreground/40 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">{idea}</button>
          ))}
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">Links and QR codes with your old address keep working.</p>
    </form>
  );
}
