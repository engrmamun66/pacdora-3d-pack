import { MAX_UPLOAD_BYTES } from "./image-sniff";

/** Pictures the customer uploads on the Online design page: which files are taken, what a pasted one is called, and sending one with its progress. */

export type UploadedPicture = { id: string; fileName: string };

/** The files that can be uploaded, and in words why the others cannot. The server checks the real content again. */
export function checkPictures(files: readonly File[]): { ok: File[]; problems: string[] } {
  const pictures = files.filter((f) => /^image\/(png|jpeg)$/.test(f.type));
  const ok = pictures.filter((f) => f.size <= MAX_UPLOAD_BYTES);
  const other = files.length - pictures.length;
  const problems = pictures.filter((f) => f.size > MAX_UPLOAD_BYTES).map((f) => `"${f.name}" is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`);
  if (other > 0) problems.unshift(`${other} file${other > 1 ? "s were" : " was"} skipped: only PNG or JPEG can be added.`);
  return { ok, problems };
}

/**
 * The files of a paste, ready to upload. A copied picture (a screenshot, a picture of a web page) always arrives as "image.png", so
 * it gets a name of its own: "Pasted picture 3.png", one more than the last in `taken`. A copied file keeps its name.
 */
export function namePasted(files: readonly File[], taken: readonly string[]): File[] {
  let last = taken.reduce((n, name) => Math.max(n, Number(/^Pasted picture (\d+)\./.exec(name)?.[1] ?? 0)), 0);
  return files.map((f) => {
    const ext = /^image\.(png|jpe?g)$/i.exec(f.name)?.[1];
    return ext ? new File([f], `Pasted picture ${++last}.${ext.toLowerCase()}`, { type: f.type }) : f;
  });
}

const NOT_GIVEN = 'That website does not let its pictures be dragged here. Right-click the picture there, choose "Copy image", then paste it here (Ctrl/Cmd+V).';

/** The address of the picture in a piece of a web page: what a picture dragged from another website carries when the browser gives no file. */
export function webPictureUrl(html: string): string | null {
  const src = new DOMParser().parseFromString(html, "text/html").querySelector("img")?.getAttribute("src") ?? "";
  return /^(https?:|data:image\/)/i.test(src) ? src : null;
}

/** That picture as a file. Only this browser asks for it, never our server; most websites refuse, and then the message says what to do instead. */
export async function webPicture(url: string): Promise<File> {
  const blob = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(15_000) })
    .then((r) => (r.ok ? r.blob() : null))
    .catch(() => null);
  const ext = { "image/png": "png", "image/jpeg": "jpg" }[blob?.type ?? ""];
  if (!blob || !ext) throw new Error(NOT_GIVEN);
  // "image.png" is a picture without a name of its own (see `namePasted`).
  const name = url.startsWith("data:") ? "" : (new URL(url).pathname.split("/").pop() ?? "").replace(/%20/g, " ");
  return new File([blob], /\.(png|jpe?g)$/i.test(name) ? name : `image.${ext}`, { type: blob.type });
}

/** Send one picture to the user's uploads. `onShare` hears how much is sent, 0 to 1 (fetch cannot tell that). Rejects with a message to show. */
export function uploadPicture(file: File, projectId: string, onShare: (share: number) => void): Promise<UploadedPicture> {
  return new Promise((resolve, reject) => {
    const body = new FormData();
    body.set("file", file);
    body.set("projectId", projectId);
    const r = new XMLHttpRequest();
    r.open("POST", "/api/assets");
    r.responseType = "json";
    r.upload.onprogress = (e) => e.lengthComputable && e.total > 0 && onShare(e.loaded / e.total);
    r.onload = () => {
      const json = r.response as { asset?: UploadedPicture; error?: string } | null;
      if (r.status >= 200 && r.status < 300 && json?.asset) resolve(json.asset);
      else reject(new Error(json?.error ?? `Upload failed (${r.status}).`));
    };
    r.onerror = () => reject(new Error("Upload failed. Check your internet connection and try again."));
    r.send(body);
  });
}
