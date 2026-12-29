/**
 * The template export file: moves finished templates from one site to another (local to production).
 * Text, one JSON value per line: a header, one line per template, an end line. One line per template lets the server write it, and the
 * browser read and send it, one template at a time, so its size does not matter. No end line = the download was cut off.
 * What a template line holds, and its checks, are in template-transfer-item.ts (server only: it needs the dieline engine).
 */
export const TRANSFER_FORMAT = "dieline-templates";
export const TRANSFER_VERSION = 1;

/** One template with a 10 MB background, 8 product images (about 0.5 MB each; all a third bigger as text) and the biggest drawing still fits. */
export const MAX_ITEM_BYTES = 45 * 1024 * 1024;

export const headerLine = (exportedAt: Date) => JSON.stringify({ format: TRANSFER_FORMAT, v: TRANSFER_VERSION, exportedAt: exportedAt.toISOString() });
export const endLine = (count: number) => JSON.stringify({ end: true, count });

/** What the import box shows of a template before anything is sent. */
export interface TransferHead {
  id: string;
  name: string;
  status: string;
  updatedAt: string;
}

/** Message is safe to show to the user. */
export class TransferError extends Error {}

const NOT_OURS = "This is not a template export file.";

/** The lines of a file, without holding the whole file in memory. */
export async function* readLines(file: Blob): AsyncGenerator<string> {
  const reader = file.stream().getReader();
  const decoder = new TextDecoder();
  let parts: string[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      const pieces = (done ? decoder.decode() : decoder.decode(value, { stream: true })).split("\n");
      for (let i = 0; i < pieces.length; i++) {
        parts.push(pieces[i]!);
        if (i === pieces.length - 1) break;
        const line = parts.join("").trim();
        parts = [];
        if (line) yield line;
      }
      if (done) break;
    }
    const last = parts.join("").trim();
    if (last) yield last;
  } finally {
    reader.cancel().catch(() => undefined);
  }
}

function parse(line: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(line);
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // answered below
  }
  throw new TransferError(NOT_OURS);
}

/** Every template line of an export file, with the part the import box shows. Throws when the file is not ours, damaged or cut off. */
export async function* readTransfer(file: Blob): AsyncGenerator<{ head: TransferHead; line: string }> {
  let started = false;
  let ended = false;
  const seen = new Set<string>();
  for await (const line of readLines(file)) {
    if (!started) {
      const h = parse(line);
      if (h.format !== TRANSFER_FORMAT) throw new TransferError(NOT_OURS);
      if (h.v !== TRANSFER_VERSION) throw new TransferError("This file was made by another version of the app. Export it again after both sites are updated.");
      started = true;
      continue;
    }
    if (ended) throw new TransferError("The export file is damaged. Export it again.");
    let v: Record<string, unknown>;
    try {
      v = parse(line);
    } catch {
      throw new TransferError("The export file is damaged or incomplete. Export it again.");
    }
    if (v.end === true) {
      if (v.count !== seen.size) throw new TransferError("The export file is damaged. Export it again.");
      ended = true;
      continue;
    }
    const { id, name, status, updatedAt } = v;
    if (typeof id !== "string" || typeof name !== "string" || typeof status !== "string" || typeof updatedAt !== "string" || Number.isNaN(Date.parse(updatedAt)) || seen.has(id)) {
      throw new TransferError("The export file is damaged. Export it again.");
    }
    seen.add(id);
    yield { head: { id, name, status, updatedAt }, line };
  }
  if (!started) throw new TransferError(NOT_OURS);
  if (!ended) throw new TransferError("The export file is incomplete: the download was cut off. Export it again.");
}

/**
 * How a template in the file relates to this site. An import keeps the file's "last updated" time, so equal times mean the same
 * content, and a later time here means someone changed it on this site after that.
 */
export type TransferState = "new" | "newer" | "same" | "changed-here";

export function transferState(fileUpdatedAt: string, hereUpdatedAt: string | null | undefined): TransferState {
  if (!hereUpdatedAt) return "new";
  const file = Date.parse(fileUpdatedAt);
  const here = Date.parse(hereUpdatedAt);
  return file === here ? "same" : file > here ? "newer" : "changed-here";
}
