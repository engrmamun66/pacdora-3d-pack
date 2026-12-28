"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import { lookupTemplates } from "@/app/doraadmin/template-actions";
import { Button } from "@/components/ui/button";
import { isPublicStatus, templateStatus } from "@/lib/template-status";
import { TransferError, readTransfer, transferState, type TransferHead, type TransferState } from "@/lib/template-transfer";

type Item = TransferHead & { state: TransferState; projects: number };
type Failure = { id: string; name: string; message: string };
type Step =
  | { kind: "pick"; error?: string }
  | { kind: "reading" }
  | { kind: "review"; file: File; items: Item[] }
  | { kind: "sending"; done: number; total: number; name: string }
  | { kind: "result"; created: number; updated: number; left: number; failures: Failure[]; stopped: string | null };

const GROUPS: { state: TransferState; title: string; note: string }[] = [
  { state: "new", title: "New", note: "Not on this site yet." },
  { state: "newer", title: "Changed in the file", note: "Already here. The file has a later version, which replaces the one here." },
  { state: "changed-here", title: "Changed here", note: "Already here, and changed on this site after the version in the file. Importing replaces those changes." },
];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Import" on the template list: reads an export file of another site, shows what is new or changed, then sends the chosen ones one by one. */
export function TemplateImportButton() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const stop = useRef<AbortController | null>(null);
  const [step, setStep] = useState<Step>({ kind: "pick" });
  const [chosen, setChosen] = useState<Record<TransferState, boolean>>({ new: true, newer: true, "changed-here": false, same: false });
  const busy = step.kind === "reading" || step.kind === "sending";

  const open = () => {
    setStep({ kind: "pick" });
    setChosen({ new: true, newer: true, "changed-here": false, same: false });
    dialog.current?.showModal();
  };

  const read = async (file: File) => {
    setStep({ kind: "reading" });
    try {
      const heads: TransferHead[] = [];
      for await (const t of readTransfer(file)) heads.push(t.head);
      if (heads.length === 0) throw new TransferError("There are no templates in this file.");
      const here = new Map((await lookupTemplates(heads.map((h) => h.id))).map((r) => [r.id, r]));
      setStep({ kind: "review", file, items: heads.map((h) => ({ ...h, state: transferState(h.updatedAt, here.get(h.id)?.updatedAt), projects: here.get(h.id)?.projects ?? 0 })) });
    } catch (e) {
      setStep({ kind: "pick", error: e instanceof TransferError ? e.message : "Could not read the file. Please try again." });
    }
  };

  const send = async (file: File, items: Item[]) => {
    const wanted = new Map(items.map((i) => [i.id, i]));
    const total = wanted.size;
    const abort = new AbortController();
    stop.current = abort;
    let created = 0;
    let updated = 0;
    let stopped: string | null = null;
    const failures: Failure[] = [];
    try {
      for await (const { head, line } of readTransfer(file)) {
        const item = wanted.get(head.id);
        if (!item) continue;
        if (abort.signal.aborted) {
          stopped = "Stopped.";
          break;
        }
        setStep({ kind: "sending", done: created + updated + failures.length, total, name: head.name });
        // Not aborted half-way: a template that was sent is finished, so the counts below are true.
        const res = await fetch(`/api/doraadmin/template-transfer${item.state === "new" ? "" : "?update=1"}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: line });
        if (res.ok) {
          if (res.status === 201) created++;
          else updated++;
          continue;
        }
        const message = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `The server answered ${res.status}.`;
        if (res.status === 403) {
          stopped = "You are signed out. Log in and import the file again.";
          break;
        }
        failures.push({ id: head.id, name: head.name, message });
      }
    } catch {
      stopped = "The connection was lost. Import the same file again to continue.";
    }
    stop.current = null;
    setStep({ kind: "result", created, updated, left: total - created - updated - failures.length, failures, stopped });
    router.refresh();
  };

  return (
    <>
      <button type="button" onClick={open} className="inline-flex h-9 items-center gap-1.5 rounded-lg border bg-card px-3.5 text-sm font-medium hover:bg-muted">
        <Upload className="size-4" aria-hidden /> Import
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="template-import-title"
        onCancel={(e) => busy && e.preventDefault()}
        onClick={(e) => e.target === e.currentTarget && !busy && dialog.current?.close()}
        className="m-auto max-h-[calc(100dvh-2rem)] w-[min(38rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/50"
      >
        <div className="flex flex-col gap-4 p-5">
          <div>
            <h2 id="template-import-title" className="text-lg font-semibold">Import templates</h2>
            <p className="text-sm text-muted-foreground">Choose a file made with Export on another site. Nothing changes until you confirm.</p>
          </div>

          {step.kind === "pick" ? (
            <>
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                Export file (.jsonl)
                <input
                  type="file"
                  accept=".jsonl"
                  className="rounded-lg border border-input bg-background p-2 text-sm font-normal file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-sm"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void read(file);
                  }}
                />
              </label>
              {step.error ? <p role="alert" className="text-sm text-destructive">{step.error}</p> : null}
              <Footer><Button type="button" variant="destructive" onClick={() => dialog.current?.close()}>Cancel</Button></Footer>
            </>
          ) : step.kind === "reading" ? (
            <p role="status" className="py-6 text-center text-sm text-muted-foreground">Reading the file…</p>
          ) : step.kind === "review" ? (
            <Review items={step.items} chosen={chosen} onChoose={(s, on) => setChosen((c) => ({ ...c, [s]: on }))} onCancel={() => dialog.current?.close()} onSend={(items) => void send(step.file, items)} />
          ) : step.kind === "sending" ? (
            <>
              <div className="flex flex-col gap-2">
                <progress className="h-2 w-full accent-black" max={step.total} value={step.done} aria-label="Import progress" />
                <p className="truncate text-sm tabular-nums" role="status">{step.done + 1} of {step.total}: {step.name}</p>
              </div>
              <Footer><Button type="button" variant="destructive" onClick={() => stop.current?.abort()}>Stop</Button></Footer>
            </>
          ) : (
            <>
              <div role="status" className="flex flex-col gap-1 text-sm">
                {step.stopped ? <p className="font-medium text-destructive">{step.stopped}</p> : null}
                <p>{plural(step.created, "template")} added, {step.updated} updated{step.failures.length ? `, ${step.failures.length} failed` : ""}{step.left > 0 ? `, ${step.left} not sent` : ""}.</p>
              </div>
              {step.failures.length > 0 ? (
                <ul aria-label="Failed templates" className="max-h-64 divide-y overflow-y-auto rounded-lg border text-sm">
                  {step.failures.map((f) => <li key={f.id} className="px-3 py-2"><p className="font-medium">{f.name}</p><p className="text-xs text-destructive">{f.message}</p></li>)}
                </ul>
              ) : null}
              <Footer><Button type="button" onClick={() => dialog.current?.close()}>Close</Button></Footer>
            </>
          )}
        </div>
      </dialog>
    </>
  );
}

const Footer = ({ children }: { children: React.ReactNode }) => <div className="flex justify-end gap-2">{children}</div>;

function Review({ items, chosen, onChoose, onCancel, onSend }: { items: Item[]; chosen: Record<TransferState, boolean>; onChoose: (s: TransferState, on: boolean) => void; onCancel: () => void; onSend: (items: Item[]) => void }) {
  const same = items.filter((i) => i.state === "same").length;
  const picked = items.filter((i) => i.state !== "same" && chosen[i.state]);
  const live = picked.filter((i) => isPublicStatus(templateStatus(i.status))).length;
  const used = picked.reduce((n, i) => n + i.projects, 0);
  return (
    <>
      <div className="flex flex-col gap-3">
        {GROUPS.map((g) => {
          const list = items.filter((i) => i.state === g.state);
          if (list.length === 0) return null;
          return (
            <section key={g.state} className="rounded-lg border">
              <label className="flex cursor-pointer items-start gap-3 p-3">
                <input type="checkbox" className="mt-0.5 size-4 cursor-pointer accent-foreground" checked={chosen[g.state]} onChange={(e) => onChoose(g.state, e.target.checked)} />
                <span>
                  <span className="text-sm font-medium">{g.title} ({list.length})</span>
                  <span className="block text-xs text-muted-foreground">{g.note}</span>
                </span>
              </label>
              <details className="border-t text-sm">
                <summary className="cursor-pointer px-3 py-2 text-xs text-muted-foreground hover:text-foreground">Show templates</summary>
                <ul className="max-h-48 overflow-y-auto border-t">
                  {list.map((i) => <li key={i.id} className="truncate px-3 py-1.5" title={i.id}>{i.name}</li>)}
                </ul>
              </details>
            </section>
          );
        })}
        {same > 0 ? <p className="text-sm text-muted-foreground">{plural(same, "template")} already here with no changes: skipped.</p> : null}
        {live > 0 ? <p className="text-sm">{live} {live === 1 ? "has" : "have"} a public status (not Draft or Hide), so Clients see {live === 1 ? "it" : "them"} at once.</p> : null}
        {used > 0 ? <p className="text-sm text-amber-700">{plural(used, "client project")} on this site use templates that will be replaced. They get the new drawing.</p> : null}
      </div>
      <Footer>
        <Button type="button" variant="destructive" onClick={onCancel}>Cancel</Button>
        <Button type="button" disabled={picked.length === 0} onClick={() => onSend(picked)}>Import {plural(picked.length, "template")}</Button>
      </Footer>
    </>
  );
}
