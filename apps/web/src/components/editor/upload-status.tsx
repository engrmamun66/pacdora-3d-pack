"use client";

import { Loader2 } from "lucide-react";

/** One picture on its way: sent to the server, then (when `place`) put on the box. */
export type UploadJob = {
  id: number;
  name: string;
  /** The file itself, as an object URL. */
  preview: string;
  /** How much is sent, 0 to 1. */
  share: number;
  step: "upload" | "place";
  place: boolean;
  /** Its number among the pictures chosen together, from 1, and how many those are. */
  nr: number;
  of: number;
};

const Track = ({ share, label, className = "" }: { share: number; label: string; className?: string }) => (
  <span role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} className={`block overflow-hidden rounded-full ${className}`}>
    <span className="block h-full rounded-full bg-primary transition-[width] duration-150 motion-reduce:transition-none" style={{ width: `${share * 100}%` }} />
  </span>
);

/** The place of a picture in the Uploads list while it is uploaded: the picture, pale, with a turning ring and how far it is. */
export function UploadTile({ job }: { job: UploadJob }) {
  return (
    <li title={`Uploading ${job.name}`} className="relative aspect-square overflow-hidden rounded border bg-muted">
      {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL */}
      <img src={job.preview} alt="" className="h-full w-full object-contain opacity-40" />
      <span className="absolute inset-0 grid place-items-center">
        <span className="grid size-7 place-items-center rounded-full bg-background/90 shadow-sm"><Loader2 className="size-4 animate-spin" aria-hidden /></span>
      </span>
      <Track share={job.share} label={`Uploading ${job.name}`} className="absolute inset-x-1 bottom-1 h-1 bg-background/90" />
    </li>
  );
}

/** Over the middle of the dieline while a picture is uploaded and put on the box. It takes no clicks: work can go on. */
export function UploadNote({ jobs }: { jobs: readonly UploadJob[] }) {
  const job = jobs.find((j) => j.place);
  const which = job && job.of > 1 ? ` ${job.nr} of ${job.of}` : "";
  return (
    <div role="status" className="pointer-events-none absolute inset-0 z-10 grid place-items-center">
      {job ? (
        <div className="flex w-56 items-center gap-3 rounded-xl border bg-background/95 p-3 shadow-lg animate-in fade-in zoom-in-95 motion-reduce:animate-none">
          <Loader2 className="size-6 shrink-0 animate-spin text-primary" aria-hidden />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="flex justify-between gap-2 text-xs font-medium">
              {job.step === "upload" ? `Uploading picture${which}…` : `Placing picture${which}…`}
              {job.step === "upload" ? <span aria-hidden className="text-muted-foreground tabular-nums">{Math.round(job.share * 100)}%</span> : null}
            </span>
            <Track share={job.step === "upload" ? job.share : 1} label={`Uploading ${job.name}`} className="h-1.5 bg-muted" />
          </div>
        </div>
      ) : null}
    </div>
  );
}
