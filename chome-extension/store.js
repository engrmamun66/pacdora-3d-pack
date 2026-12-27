// The chosen save folder is a FileSystemDirectoryHandle. It can only be kept in IndexedDB,
// which the popup, the folder page and the service worker all share (same extension origin).
const DB_NAME = "svg-batch-downloader";
const STORE = "kv";

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run(mode, use) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = use(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const getFolder = async () => (await run("readonly", (s) => s.get("folder"))) || null;
export const setFolder = (handle) => run("readwrite", (s) => s.put(handle, "folder"));
export const clearFolder = () => run("readwrite", (s) => s.delete("folder"));

/** {handle, name, perm} where perm is "granted", "prompt" or "denied"; handle is null when no folder is chosen. */
export async function folderState() {
  const handle = await getFolder();
  if (!handle) return { handle: null, name: "", perm: "none" };
  let perm = "denied";
  try {
    perm = await handle.queryPermission({ mode: "readwrite" });
  } catch {
    /* handle no longer usable */
  }
  return { handle, name: handle.name, perm };
}

async function exists(dir, name) {
  try {
    await dir.getFileHandle(name);
    return true;
  } catch (e) {
    if (e.name === "NotFoundError") return false;
    if (e.name === "TypeMismatchError") return true; // a folder has this name
    throw e;
  }
}

/** Write bytes as a new file; a taken name becomes "Name (1).svg". Returns the name used. */
export async function saveToFolder(dir, name, bytes) {
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let final = name;
  for (let n = 1; await exists(dir, final); n++) {
    if (n > 9999) throw new Error("Too many files with the same name");
    final = `${stem} (${n})${ext}`;
  }
  const file = await dir.getFileHandle(final, { create: true });
  const out = await file.createWritable();
  try {
    await out.write(bytes);
    await out.close();
  } catch (e) {
    await out.abort().catch(() => {});
    throw e;
  }
  return final;
}
