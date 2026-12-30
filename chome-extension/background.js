// Service worker: walks the saved URLs one by one in a single work tab,
// reads the SVG element from each page (or all its pieces, merged into one drawing) and downloads it named after the page title.
import { getFolder, saveToFolder } from "./store.js";
import { fileNameFromTitle, isOtherPagesTitle, withSvgNamespace, fixSvg, describeFix, toDataUrl, normalizeUrls, parseSrList } from "./lib.js";

const MAX_DATA_URL_BYTES = 1_400_000; // Chrome refuses data URLs over ~2 MB (after base64)
const LOAD_TIMEOUT_MS = 60_000;
const DOWNLOAD_TIMEOUT_MS = 20_000;
const TITLE_WAIT_MS = 6000; // a title equal to the previous page's may just be late
const TITLE_WAIT_AGAIN_MS = 1500; // ...but if that already happened, do not wait long every time
const SETTLE_MS = 500; // the SVG markup must stay unchanged this long before we read it
const PIECES_SETTLE_MS = 1500; // ...and longer when a page draws several pieces, they may come one by one
const LOG_LIMIT = 300;
const PAUSE_MS = 1000; // between two pages
const SVG_WAIT_MS = 45_000; // longest wait for the SVG element on one page

class FolderError extends Error {} // the chosen save folder cannot be used: stop the run

let running = false; // a loop is active in this worker instance
let ctl = null; // AbortController of the active loop
let stopNote = "";

// ---------- storage ----------
const getJob = async () => (await chrome.storage.local.get("job")).job || null;
const setJob = (job) => chrome.storage.local.set({ job });
const getUrls = async () => normalizeUrls((await chrome.storage.local.get("urls")).urls);

// Read the list fresh each time, under the lock the popup uses too: it may remove or toggle rows meanwhile.
const markDone = (url, advance) =>
  navigator.locks.request("urls", async () => {
    const list = await getUrls();
    const item = list.find((x) => x.url === url);
    if (item && !item.done) {
      item.done = true;
      await chrome.storage.local.set({ urls: list });
    }
    if (advance) await advanceFrom(list);
  });

// Move "From Sr" forward to the first row that is not downloaded yet, so the next Start continues where this one ended.
async function advanceFrom(list) {
  const { settings = {} } = await chrome.storage.local.get("settings");
  const from = Math.max(1, parseInt(settings.fromSr, 10) || 1);
  const next = list.findIndex((x, i) => i + 1 >= from && !x.done) + 1; // 0 = none left
  if (next > from) await chrome.storage.local.set({ settings: { ...settings, fromSr: next } });
}

// ---------- small utils ----------
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("Stopped"));
    const t = setTimeout(done, ms);
    function done() {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }
    function onAbort() {
      clearTimeout(t);
      reject(new Error("Stopped"));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function raceAbort(promise, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("Stopped"));
    const onAbort = () => reject(new Error("Stopped"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

async function setBadge(text, color) {
  await chrome.action.setBadgeText({ text });
  if (color) await chrome.action.setBadgeBackgroundColor({ color });
}

// ---------- the function that runs inside each page ----------
// Must be self-contained: it is serialized and injected.
async function grabSvg(selector, piecesSelector, maxWaitMs, settleMs, piecesSettleMs, prevTitle, titleWaitMs) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // One <svg> per container, only those on screen. An <svg> inside another <svg> belongs to that drawing.
  const findPieces = () => {
    if (!piecesSelector) return [];
    const taken = new Set();
    return [...document.querySelectorAll(piecesSelector)].filter((s) => {
      const box = s.parentElement;
      if (!(s instanceof SVGSVGElement) || box.closest("svg") || taken.has(box) || !s.getBoundingClientRect().width) return false;
      taken.add(box);
      return true;
    });
  };
  const find = () => {
    const one = document.querySelector(selector);
    return one ? { els: [one], settle: settleMs } : { els: findPieces(), settle: piecesSettleMs };
  };

  // ----- several pieces -> one SVG, every piece a named group, all in the same units (millimetres on these pages) -----
  const GAP = 20;
  const num = (v) => String(Math.round(v * 1000) / 1000);
  const attr = (v) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

  // Box around the drawn lines, in the svg's own units. Pictures (a watermark) do not count: they run past the sheet.
  const extent = (svg) => {
    const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    const inv = svg.getScreenCTM().inverse();
    for (const el of svg.querySelectorAll("path, line, polyline, polygon, rect, circle, ellipse")) {
      if (el.closest("clipPath, defs, marker, mask, pattern") || !el.getClientRects().length) continue;
      const b = el.getBBox();
      const m = inv.multiply(el.getScreenCTM());
      for (const [x, y] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) {
        const p = new DOMPoint(x, y).matrixTransform(m);
        box.x0 = Math.min(box.x0, p.x);
        box.y0 = Math.min(box.y0, p.y);
        box.x1 = Math.max(box.x1, p.x);
        box.y1 = Math.max(box.y1, p.y);
      }
    }
    if (!Number.isFinite(box.x0 + box.y0 + box.x1 + box.y1)) throw new Error("a piece has no lines");
    return box;
  };

  // The title printed next to a piece, else its container's id in words ("knife-CoverGreyboard" -> "Cover Greyboard").
  const nameOf = (svg, all, i) => {
    let card = svg;
    while (card.parentElement && all.every((o) => o === svg || !card.parentElement.contains(o))) card = card.parentElement;
    const texts = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode.data.replace(/\s+/g, " ").trim();
      if (text && !texts.currentNode.parentElement.closest("svg, script, style") && !svg.parentElement.contains(texts.currentNode)) return text.slice(0, 80);
    }
    const words = svg.parentElement.id.replace(/^knife-/, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").trim();
    return words || `Piece ${i + 1}`;
  };

  // Laid out in rows like on the page: a new row starts where the next piece is not further to the right.
  const merge = (els) => {
    let x = 0, y = 0, rowHeight = 0, width = 0, lastLeft = -Infinity;
    const names = [];
    const groups = els.map((svg, i) => {
      const box = extent(svg);
      const left = svg.getBoundingClientRect().left;
      if (left <= lastLeft) {
        y += rowHeight + GAP;
        x = rowHeight = 0;
      }
      lastLeft = left;
      const group = `<g id="${attr(svg.parentElement.id || `piece-${i + 1}`)}" data-name="${attr((names[i] = nameOf(svg, els, i)))}" transform="translate(${num(x - box.x0)} ${num(y - box.y0)})">${svg.innerHTML}</g>`;
      x += box.x1 - box.x0;
      width = Math.max(width, x);
      x += GAP;
      rowHeight = Math.max(rowHeight, box.y1 - box.y0);
      return group;
    });
    const [w, h] = [num(width), num(y + rowHeight)];
    return { names, html: `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">${groups.join("")}</svg>` };
  };

  let found;
  try {
    found = find();
  } catch (e) {
    return { ok: false, error: "Invalid selector: " + e.message, title: document.title };
  }
  const t0 = Date.now();
  while (!found.els.length && Date.now() - t0 < maxWaitMs) {
    await sleep(200);
    found = find();
  }
  if (!found.els.length) {
    const tried = [selector, piecesSelector].filter(Boolean).map((s) => `"${s}"`).join(" or ");
    return { ok: false, error: `Nothing matches ${tried} after ${Math.round(maxWaitMs / 1000)} s`, title: document.title };
  }
  // The app may still be drawing: wait until the markup stops changing.
  const markup = (f) => f.els.map((el) => el.outerHTML).join("");
  let last = markup(found);
  let stableSince = Date.now();
  while (Date.now() - stableSince < found.settle && Date.now() - t0 < maxWaitMs + 5000) {
    await sleep(100);
    const again = find();
    if (again.els.length) found = again;
    const now = markup(found);
    if (now !== last) {
      last = now;
      stableSince = Date.now();
    }
  }
  let pieces = [];
  if (found.els.length > 1) {
    try {
      const merged = merge(found.els);
      last = merged.html;
      pieces = merged.names;
    } catch (e) {
      return { ok: false, error: `Could not put the ${found.els.length} pieces together: ${e.message}`, title: document.title };
    }
  }
  // Some sites keep the old title for a while (or for good). Give a title equal to the previous page's time to change.
  let title = document.title;
  let stale = false;
  if (prevTitle && title.trim() === prevTitle.trim()) {
    const t1 = Date.now();
    while (Date.now() - t1 < titleWaitMs && document.title.trim() === prevTitle.trim()) await sleep(200);
    title = document.title;
    stale = title.trim() === prevTitle.trim();
  }
  return { ok: true, html: last, pieces, title, stale };
}

// ---------- steps ----------
async function ensureTab(job) {
  if (job.tabId != null) {
    try {
      return (await chrome.tabs.get(job.tabId)).id;
    } catch {
      /* closed: fall through */
    }
  }
  const tab = await chrome.tabs.create({ url: "about:blank", active: true });
  job.tabId = tab.id;
  return tab.id;
}

function navigate(tabId, url, signal) {
  return new Promise((resolve, reject) => {
    let sawLoading = false;
    const timer = setTimeout(finish, LOAD_TIMEOUT_MS); // go on anyway; the element wait decides
    const onUpdated = (id, change) => {
      if (id !== tabId) return;
      if (change.status === "loading") sawLoading = true;
      if (change.status === "complete" && sawLoading) finish();
    };
    const onAbort = () => finish(new Error("Stopped"));
    function finish(err) {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      signal.removeEventListener("abort", onAbort);
      err ? reject(err) : resolve();
    }
    chrome.tabs.onUpdated.addListener(onUpdated);
    signal.addEventListener("abort", onAbort, { once: true });
    chrome.tabs.update(tabId, { url }).catch(finish);
  });
}

async function waitComplete(tabId, signal) {
  const end = Date.now() + 15_000;
  while (Date.now() < end) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === "complete") return;
    await sleep(200, signal);
  }
}

async function grab(tabId, job, signal) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const [res] = await raceAbort(
        chrome.scripting.executeScript({
          target: { tabId },
          func: grabSvg,
          args: [job.svgSelector, job.piecesSelector || "", SVG_WAIT_MS, SETTLE_MS, PIECES_SETTLE_MS, job.lastTitle || "", job.staleRun ? TITLE_WAIT_AGAIN_MS : TITLE_WAIT_MS],
        }),
        signal
      );
      if (res?.result) return res.result;
      lastErr = new Error("The page gave no answer");
    } catch (e) {
      if (signal.aborted) throw e;
      lastErr = e; // often a redirect replaced the page: wait for it and try again
    }
    await sleep(1000, signal);
    await waitComplete(tabId, signal).catch(() => {});
  }
  throw lastErr;
}

// Offscreen document: only used for files too big for a data URL.
async function ensureOffscreen() {
  const found = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (found.length) return;
  await chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: ["BLOBS"],
    justification: "Create a blob URL for SVG files too large for a data URL",
  });
}

async function makeBlobUrl(text) {
  await ensureOffscreen();
  const res = await chrome.runtime.sendMessage({ target: "offscreen", type: "blob", text });
  if (!res?.url) throw new Error("Could not prepare the large file");
  return res.url;
}

async function waitDownload(id, signal) {
  const end = Date.now() + DOWNLOAD_TIMEOUT_MS;
  while (Date.now() < end) {
    const [item] = await chrome.downloads.search({ id });
    if (item?.state === "complete") return item;
    if (item?.state === "interrupted") throw new Error("Download failed: " + (item.error || "interrupted"));
    await sleep(150, signal);
  }
  throw new Error('Download did not finish. Turn off "Ask where to save each file" in Chrome settings > Downloads.');
}

async function folderAccess(dir) {
  let perm = "denied";
  try {
    perm = await dir.queryPermission({ mode: "readwrite" });
  } catch {
    /* handle no longer usable */
  }
  if (perm !== "granted") {
    throw new FolderError(`Access to the folder "${dir.name}" expired. Open "Choose folder", allow it again, then start.`);
  }
}

async function saveIntoFolder(dir, text, name) {
  await folderAccess(dir);
  try {
    return await saveToFolder(dir, name, new TextEncoder().encode(text));
  } catch (e) {
    if (["NotFoundError", "NotAllowedError", "InvalidStateError", "SecurityError"].includes(e.name)) {
      throw new FolderError(`Cannot write to the folder "${dir.name}" (${e.name}). Choose it again.`);
    }
    throw e;
  }
}

async function saveSvg(text, name, signal) {
  const dir = await getFolder();
  if (dir) return saveIntoFolder(dir, text, name);
  const bytes = new TextEncoder().encode(text);
  let blobUrl = null;
  let url;
  if (bytes.length > MAX_DATA_URL_BYTES) {
    blobUrl = await makeBlobUrl(text);
    url = blobUrl;
  } else {
    url = toDataUrl(bytes);
  }
  try {
    const id = await chrome.downloads.download({
      url,
      filename: name,
      saveAs: false, // direct download, no file chooser
      conflictAction: "uniquify", // same title twice -> "Title (1).svg"
    });
    const item = await waitDownload(id, signal);
    return item.filename.split(/[\\/]/).pop();
  } finally {
    if (blobUrl) chrome.runtime.sendMessage({ target: "offscreen", type: "revoke", url: blobUrl }).catch(() => {});
  }
}

// Runs inside the page: DOMParser is not available in the service worker.
function xmlError(text) {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const bad = doc.querySelector("parsererror");
  return bad ? bad.textContent.trim().split("\n")[0].slice(0, 200) : "";
}

// Same steps as .claude/skills/fix-svg: if the result is still not valid XML, the markup is saved as it was.
async function repair(tabId, markup, signal) {
  const fixed = fixSvg(markup);
  const [res] = await raceAbort(
    chrome.scripting.executeScript({ target: { tabId }, func: xmlError, args: [fixed.text] }),
    signal
  );
  const error = res?.result;
  if (error) return { text: markup, note: "not fixed, still invalid XML: " + error, bad: true };
  return { text: fixed.text, note: describeFix(fixed.counts) };
}

async function processOne(job, url, signal) {
  const tabId = await ensureTab(job);
  await navigate(tabId, url, signal);
  const r = await grab(tabId, job, signal);
  if (r.title) job.lastTitle = r.title;
  if (!r.ok) throw new Error(r.error);
  job.staleRun = r.stale ? (job.staleRun || 0) + 1 : 0;
  // A title that never changed from the previous page, or that ends in another number than the URL, is not this page's title:
  // name the file from the URL instead.
  const other = isOtherPagesTitle(r.title, url);
  const name = fileNameFromTitle(r.stale || other ? "" : r.title, url, job.index);
  const fixed = await repair(tabId, withSvgNamespace(r.html), signal);
  const saved = await saveSvg(fixed.text, name, signal);
  const named = r.stale
    ? `title "${r.title}" is the same as the previous page, named from the URL`
    : other
      ? `title "${r.title}" belongs to another page, named from the URL`
      : `title: ${r.title}`;
  const pieces = r.pieces.length ? `${r.pieces.length} pieces in one file: ${r.pieces.join(", ")}` : "";
  return { saved, note: [named, pieces, fixed.note].filter(Boolean).join("; "), bad: !!fixed.bad || !!r.stale };
}

// ---------- the loop ----------
async function runJob() {
  if (running) return;
  running = true;
  ctl = new AbortController();
  const { signal } = ctl;
  let halted = "";
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000); // resets the 30 s idle timer
  try {
    const job = await getJob();
    const { queue, queueSr = [] } = await chrome.storage.local.get(["queue", "queueSr"]);
    if (!job || job.status !== "running" || !Array.isArray(queue)) return;
    await setBadge(String(job.index), "#0b6bcb");

    while (!signal.aborted && job.index < queue.length) {
      const url = queue[job.index];
      const row = job.direct ? { done: false } : (await getUrls()).find((x) => x.url === url);
      if (!row || row.done) { // removed or marked as downloaded while we were running
        job.index++;
        await setJob(job);
        continue;
      }
      job.current = url;
      await setJob(job);
      const entry = { i: queueSr[job.index] ?? job.index + 1, url }; // i = Sr number in the popup table
      try {
        const r = await processOne(job, url, signal);
        entry.name = r.saved;
        entry.note = r.note;
        entry.warn = r.bad;
        entry.ok = true;
        job.ok++;
        if (!job.direct) await markDone(url, !job.bySr); // rows picked by number leave the From / To range as it is
      } catch (e) {
        if (signal.aborted) break;
        if (e instanceof FolderError) {
          halted = e.message;
          break;
        }
        entry.ok = false;
        entry.error = e?.message || String(e);
        job.failed++;
      }
      job.log.push(entry);
      if (job.log.length > LOG_LIMIT) job.log.splice(0, job.log.length - LOG_LIMIT);
      job.index++;
      job.current = "";
      await setJob(job);
      await setBadge(String(job.index), "#0b6bcb");
      if (job.index < queue.length) await sleep(PAUSE_MS, signal).catch(() => {});
    }

    job.status = signal.aborted || halted ? "stopped" : "done";
    job.current = "";
    job.finishedAt = Date.now();
    if (halted) job.note = halted;
    else if (signal.aborted && stopNote) job.note = stopNote;
    const tabId = job.tabId;
    job.tabId = null;
    await setJob(job);
    if (job.status === "done") await setBadge(job.failed ? "ERR" : "OK", job.failed ? "#c2410c" : "#15803d");
    else await setBadge("", null);
    if (tabId != null) chrome.tabs.remove(tabId).catch(() => {});
  } catch (e) {
    const job = await getJob();
    if (job) {
      job.status = "stopped";
      job.note = "Error: " + (e?.message || e);
      await setJob(job);
    }
    await setBadge("ERR", "#c2410c");
  } finally {
    clearInterval(keepAlive);
    running = false;
    ctl = null;
    stopNote = "";
  }
}

const someOf = (list) => list.slice(0, 10).join(", ") + (list.length > 10 ? ` and ${list.length - 10} more` : "");

// Rows to download, by the Sr numbers shown in the popup (position in the list, starting at 1): the ones typed in "Only these Sr",
// in that order, or else the From / To range, oldest first.
async function pendingRows(settings) {
  const rows = (await getUrls()).map((x, i) => ({ url: x.url, done: x.done, sr: i + 1 }));
  const { numbers, bad } = parseSrList(settings.srList);
  if (bad.length) return { error: `Not a Sr number: ${someOf(bad)}. Type numbers with commas between them, like 94, 102, 350.` };
  if (numbers.length) {
    const missing = numbers.filter((n) => n > rows.length);
    if (missing.length) return { error: `Not in the list: Sr ${someOf(missing)}. The last Sr is ${rows.length}.` };
    const chosen = numbers.map((n) => rows[n - 1]);
    const done = chosen.filter((x) => x.done).map((x) => x.sr);
    const picked = chosen.filter((x) => !x.done);
    if (!picked.length) return { error: `Nothing to download: Sr ${someOf(done)} already downloaded. Switch "Downloaded" off in the table to download again.` };
    return { picked, bySr: true, note: done.length ? `Skipped, already downloaded: Sr ${someOf(done)}.` : "" };
  }
  const from = Math.max(1, parseInt(settings.fromSr, 10) || 1);
  const to = parseInt(settings.toSr, 10) || Infinity;
  const picked = rows.filter((x) => x.sr >= from && x.sr <= to && !x.done);
  if (picked.length) return { picked };
  const range = settings.fromSr || settings.toSr ? ` in Sr ${from} to ${Number.isFinite(to) ? to : "last"}` : "";
  return { error: `Nothing to download${range}: no rows, or every row there is marked as downloaded.` };
}

/** Download the list, or with `directUrl` just that page. The list is not read or changed then. */
async function startJob(directUrl = "") {
  if (running) return { ok: false, error: "A download is already running." };
  const { settings = {} } = await chrome.storage.local.get("settings");
  const { picked, error, bySr = false, note = "" } = directUrl ? { picked: [{ url: directUrl, sr: 0 }] } : await pendingRows(settings);
  if (error) return { ok: false, error };
  const urls = picked.map((x) => x.url);
  const dir = await getFolder();
  if (dir) {
    try {
      await folderAccess(dir);
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }
  const svgSelector = String(settings.svgSelector || "").trim();
  if (!svgSelector) return { ok: false, error: "Enter the SVG selector." };
  const job = {
    status: "running",
    direct: !!directUrl,
    bySr,
    total: urls.length,
    index: 0,
    ok: 0,
    failed: 0,
    current: "",
    log: [],
    note,
    tabId: null,
    svgSelector,
    piecesSelector: String(settings.piecesSelector || "").trim(),
    lastTitle: "",
    staleRun: 0,
    startedAt: Date.now(),
  };
  await chrome.storage.local.set({ queue: urls, queueSr: picked.map((x) => x.sr), job });
  runJob();
  return { ok: true };
}

async function stopJob(note = "") {
  stopNote = note;
  if (ctl) {
    ctl.abort();
    return;
  }
  const job = await getJob(); // no loop in this worker (it was restarted): just mark it
  if (job?.status === "running") {
    job.status = "stopped";
    job.note = note;
    job.tabId = null;
    await setJob(job);
    await setBadge("", null);
  }
}

// ---------- wiring ----------
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target) return; // not for us
  if (msg.type === "start") {
    startJob(msg.url).then(sendResponse);
    return true;
  }
  if (msg.type === "stop") {
    stopJob().then(() => sendResponse({ ok: true }));
    return true;
  }
});

// The user closed the work tab: that means "cancel".
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const job = await getJob();
  if (job?.status === "running" && job.tabId === tabId) stopJob("Stopped: the work tab was closed.");
});

// If the worker was killed mid-job, continue where it stopped.
getJob().then((job) => {
  if (job?.status === "running" && !running) runJob();
});
