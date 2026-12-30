import { normalizeUrls, parseSrList, urlsToCsv } from "./lib.js";
import { folderState, clearFolder } from "./store.js";

const $ = (id) => document.getElementById(id);
const DEFAULTS = { linkSelector: "a[href].list-item", svgSelector: "#knife-traditional svg", piecesSelector: '[id^="knife-"] > svg' };

// ---------- runs inside the page being parsed ----------
function collectLinks(selector) {
  let nodes;
  try {
    nodes = document.querySelectorAll(selector);
  } catch (e) {
    return { error: "Invalid selector: " + e.message };
  }
  const urls = [];
  const seen = new Set();
  const add = (a) => {
    const raw = a.getAttribute("href");
    if (!raw) return;
    let href;
    try {
      href = new URL(raw, document.baseURI).href;
    } catch {
      return;
    }
    if (!/^https?:/i.test(href) || seen.has(href)) return;
    seen.add(href);
    urls.push(href);
  };
  for (const node of nodes) {
    if (node.matches("a[href], area[href]")) add(node);
    else if (node.closest("a[href]")) add(node.closest("a[href]"));
    else node.querySelectorAll("a[href]").forEach(add);
  }
  return { urls, matched: nodes.length };
}

// ---------- settings ----------
let saveTimer = null;

const srValue = (id) => {
  const n = parseInt($(id).value, 10);
  return n >= 1 ? n : null; // empty = no limit
};

function readSettings() {
  return {
    fromSr: srValue("fromSr"),
    toSr: srValue("toSr"),
    srList: $("srList").value.trim(),
    linkSelector: $("linkSelector").value.trim(),
    svgSelector: $("svgSelector").value.trim(),
    piecesSelector: $("piecesSelector").value.trim(),
  };
}

const saveSettings = () => chrome.storage.local.set({ settings: readSettings() });

function saveSettingsSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveSettings, 300);
}

/** Something is typed in "Only these Sr": the range is not used. */
const hasSrList = () => {
  const { numbers, bad } = parseSrList($("srList").value);
  return numbers.length + bad.length > 0;
};

function lockRange() {
  for (const id of ["fromSr", "toSr", "allRange"]) $(id).disabled = hasSrList();
}

function say(id, text, kind = "") {
  const el = $(id);
  el.textContent = text;
  el.className = "msg " + kind;
}

function badSelector(sel) {
  try {
    document.createDocumentFragment().querySelector(sel);
    return null;
  } catch (e) {
    return e.message;
  }
}

// ---------- the URL table ----------
let urlList = []; // [{url, done}] in the order they were added
let runningUrl = ""; // row being downloaded right now
let onlyPending = false; // the table shows only rows that are not downloaded

const getUrls = async () => normalizeUrls((await chrome.storage.local.get("urls")).urls);

// Read, change, write under a lock shared with the worker (it marks rows as downloaded in the background).
function mutateUrls(change) {
  return navigator.locks.request("urls", async () => {
    const list = await getUrls();
    const next = change(list) || list;
    await chrome.storage.local.set({ urls: next });
  });
}

function shortLink(u) {
  try {
    const x = new URL(u);
    const last = x.pathname.split("/").filter(Boolean).pop();
    return last ? decodeURIComponent(last) : x.host;
  } catch {
    return u;
  }
}

function renderUrls() {
  const pending = urlList.filter((x) => !x.done).length;
  const shown = onlyPending ? pending : urlList.length;
  $("countAll").textContent = urlList.length;
  $("countPending").textContent = pending;
  $("showAll").setAttribute("aria-pressed", String(!onlyPending));
  $("showPending").setAttribute("aria-pressed", String(onlyPending));
  $("filter").hidden = urlList.length === 0;
  $("empty").hidden = shown > 0;
  $("empty").textContent = urlList.length ? "Every URL in the list is downloaded." : "No URLs yet. Parse a page to fill the list.";
  $("urlTable").hidden = shown === 0;
  $("clear").hidden = urlList.length === 0;
  const rows = $("rows");
  rows.replaceChildren();
  for (let i = urlList.length - 1; i >= 0; i--) { // newest first
    const { url, done } = urlList[i];
    if (onlyPending && done) continue; // the others keep their Sr
    const tr = document.createElement("tr");
    tr.dataset.url = url;
    if (url === runningUrl) tr.className = "now";

    const sr = document.createElement("td");
    sr.className = "sr";
    sr.textContent = String(i + 1);

    const link = document.createElement("td");
    link.className = "link";
    const a = document.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.setAttribute("aria-label", url); // no title tooltip: a long URL tooltip overflows the popup
    const text = document.createElement("span");
    text.textContent = shortLink(url);
    const icon = document.createElement("span");
    icon.className = "ext";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "↗";
    a.append(text, icon);
    link.append(a);

    const dl = document.createElement("td");
    dl.className = "dl";
    const label = document.createElement("label");
    label.className = "switch";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = done;
    box.setAttribute("aria-label", "Downloaded: " + shortLink(url));
    const track = document.createElement("span");
    track.className = "track";
    label.append(box, track);
    dl.append(label);

    const rm = document.createElement("td");
    rm.className = "rm";
    const x = document.createElement("button");
    x.type = "button";
    x.className = "x";
    x.title = "Remove from list";
    x.setAttribute("aria-label", "Remove " + shortLink(url));
    x.textContent = "×";
    rm.append(x);

    tr.append(sr, link, dl, rm);
    rows.append(tr);
  }
}

function setUrlList(list) {
  urlList = normalizeUrls(list);
  renderUrls();
}

function setFilter(pendingOnly) {
  onlyPending = pendingOnly;
  chrome.storage.local.set({ onlyPending }); // the popup closes often: keep the choice
  renderUrls();
  $("urlTable").parentElement.scrollTop = 0;
}

// ---------- step 1 ----------
async function parse() {
  const sel = $("linkSelector").value.trim();
  if (!sel) return say("parseMsg", "Enter a link selector.", "bad");
  const err = badSelector(sel);
  if (err) return say("parseMsg", "Invalid selector: " + err, "bad");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return say("parseMsg", "No active tab.", "bad");
  let res;
  try {
    [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: collectLinks, args: [sel] });
  } catch (e) {
    return say("parseMsg", "Cannot read this page: " + e.message, "bad");
  }
  const out = res?.result;
  if (!out || out.error) return say("parseMsg", out?.error || "No answer from the page.", "bad");
  if (!out.urls.length) {
    return say("parseMsg", out.matched ? "Matched elements have no links." : "Nothing matches that selector.", "bad");
  }
  let added = 0;
  await mutateUrls((list) => {
    const known = new Set(list.map((x) => x.url));
    const fresh = out.urls.filter((u) => !known.has(u));
    added = fresh.length;
    return [...list, ...fresh.map((url) => ({ url, done: false }))];
  });
  const dup = out.urls.length - added;
  say("parseMsg", `Added ${added} new${dup ? `, ${dup} already in the list` : ""}.`, "good");
}

function exportUrls(pendingOnly) {
  if (!urlList.length) return say("parseMsg", "Nothing to export: the list is empty.", "bad");
  const pending = urlList.filter((x) => !x.done).length;
  if (pendingOnly && !pending) return say("parseMsg", "Nothing to export: every URL is downloaded.", "good");
  const day = new Date().toISOString().slice(0, 10);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + urlsToCsv(urlList, pendingOnly)], { type: "text/csv;charset=utf-8" })); // BOM so Excel reads UTF-8
  a.download = `svg-urls-${pendingOnly ? "not-downloaded-" : ""}${day}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  say("parseMsg", pendingOnly
    ? `Exported ${pending} URL${pending === 1 ? "" : "s"} not downloaded.`
    : `Exported ${urlList.length} URLs (${urlList.length - pending} downloaded, ${pending} not).`);
}

// ---------- step 2 ----------
/** Why the two SVG selectors cannot be used, or "". */
function selectorProblem(s) {
  if (!s.svgSelector) return "Enter the SVG selector.";
  const err = badSelector(s.svgSelector) || (s.piecesSelector && badSelector(s.piecesSelector));
  return err ? "Invalid selector: " + err : "";
}

async function start() {
  const s = readSettings();
  const problem = selectorProblem(s);
  if (problem) return say("startMsg", problem, "bad");
  if (!hasSrList() && s.fromSr && s.toSr && s.fromSr > s.toSr) return say("startMsg", "From Sr must not be bigger than To Sr.", "bad");
  await saveSettings();
  say("startMsg", "");
  const res = await chrome.runtime.sendMessage({ type: "start" });
  if (!res?.ok) say("startMsg", res?.error || "Could not start.", "bad");
}

// ---------- one page, without the list ----------
function openDirect(open) {
  $("directBox").hidden = !open;
  $("direct").setAttribute("aria-expanded", String(open));
}

async function startDirect() {
  let url;
  try {
    url = new URL($("directUrl").value.trim());
  } catch {
    /* reported below */
  }
  if (!url || !/^https?:$/.test(url.protocol)) return say("directMsg", "Enter the full URL of the page, starting with https://", "bad");
  const problem = selectorProblem(readSettings());
  if (problem) return say("directMsg", problem, "bad");
  await saveSettings();
  const res = await chrome.runtime.sendMessage({ type: "start", url: url.href });
  if (!res?.ok) say("directMsg", res?.error || "Could not start.", "bad");
}

// The popup closes when the work tab opens, so the result is read from the saved job when it is opened again.
function renderDirect(job) {
  if (job.status === "running") return say("directMsg", "Opening the page and looking for the SVG…");
  const [entry] = job.log;
  if (!entry) return say("directMsg", job.note || "Stopped.", "bad");
  if (entry.ok) say("directMsg", `Saved as ${entry.name}${entry.note ? ` (${entry.note})` : ""}`, "good");
  else say("directMsg", `Not downloaded: ${entry.error}`, "bad");
}

function renderJob(job) {
  const running = job?.status === "running";
  $("start").disabled = $("directStart").disabled = running;
  $("stop").disabled = !running;
  $("progress").hidden = !job || !!job.direct;
  const now = running ? job.current || "" : "";
  if (now !== runningUrl) {
    runningUrl = now;
    renderUrls();
  }
  if (!job) return;
  if (job.direct) return renderDirect(job);
  say("directMsg", "");
  const pct = job.total ? Math.round((job.index / job.total) * 100) : 0;
  $("barFill").style.width = pct + "%";
  const label = { running: "Running", done: "Finished", stopped: "Stopped" }[job.status] || job.status;
  $("progressText").textContent = `${label}: ${job.index} of ${job.total} done, ${job.ok} saved, ${job.failed} failed.` + (job.note ? " " + job.note : "");
  $("current").textContent = running && job.current ? "Now: " + job.current : "";
}

// ---------- save folder ----------
async function renderFolder() {
  const st = await folderState();
  const el = $("folderName");
  el.className = "foldername";
  if (!st.handle) {
    el.textContent = "Downloads folder (Chrome default)";
    el.title = "";
  } else if (st.perm === "granted") {
    el.textContent = st.name;
    el.title = st.name;
  } else {
    el.textContent = `${st.name}: access expired, choose it again`;
    el.className = "foldername bad";
  }
  $("resetFolder").hidden = !st.handle;
}

// ---------- init ----------
async function init() {
  const { urls, settings = {}, job = null, onlyPending: saved } = await chrome.storage.local.get(["urls", "settings", "job", "onlyPending"]);
  onlyPending = !!saved;
  if (settings.linkSelector === "a[href]") delete settings.linkSelector; // the old default: take the new one
  const s = { ...DEFAULTS, ...settings };
  $("linkSelector").value = s.linkSelector;
  $("svgSelector").value = s.svgSelector;
  $("piecesSelector").value = s.piecesSelector;
  $("fromSr").value = s.fromSr || "";
  $("toSr").value = s.toSr || "";
  $("srList").value = s.srList || "";
  lockRange();
  runningUrl = job?.status === "running" ? job.current || "" : "";
  setUrlList(urls);
  renderJob(job);
  if (job?.direct) {
    const { queue = [] } = await chrome.storage.local.get("queue");
    $("directUrl").value = queue[0] || "";
    openDirect(true);
  }
  renderFolder();

  for (const id of ["linkSelector", "svgSelector", "piecesSelector", "fromSr", "toSr", "srList"]) $(id).addEventListener("input", saveSettingsSoon);
  $("srList").addEventListener("input", () => {
    lockRange();
    say("startMsg", ""); // it was about the value before
  });
  $("gear").addEventListener("click", () => {
    const open = $("settings").hidden;
    $("settings").hidden = !open;
    $("gear").setAttribute("aria-expanded", String(open));
  });
  $("allRange").addEventListener("click", () => {
    const last = urlList.length; // the highest Sr, also when the table is filtered
    $("fromSr").value = last ? 1 : "";
    $("toSr").value = last || "";
    saveSettingsSoon();
  });
  $("parse").addEventListener("click", parse);
  $("showAll").addEventListener("click", () => setFilter(false));
  $("showPending").addEventListener("click", () => setFilter(true));
  $("export").addEventListener("click", () => exportUrls(false));
  $("exportPending").addEventListener("click", () => exportUrls(true));
  $("clear").addEventListener("click", async () => {
    const n = urlList.length; // the whole list, also when the table is filtered
    if (!n || !confirm(`Clear the whole list (${n} URL${n === 1 ? "" : "s"})?`)) return;
    await chrome.storage.local.set({ urls: [] });
    say("parseMsg", "List cleared.");
  });
  $("rows").addEventListener("change", (ev) => {
    if (ev.target.type !== "checkbox") return;
    const { url } = ev.target.closest("tr").dataset;
    const done = ev.target.checked;
    mutateUrls((list) => {
      const item = list.find((x) => x.url === url);
      if (item) item.done = done;
    });
  });
  $("rows").addEventListener("click", (ev) => {
    const btn = ev.target.closest("button.x");
    if (!btn) return;
    const { url } = btn.closest("tr").dataset;
    const sr = btn.closest("tr").querySelector(".sr").textContent;
    if (!confirm(`Remove row ${sr} from the list?\n\n${shortLink(url)}`)) return;
    mutateUrls((list) => list.filter((x) => x.url !== url));
  });
  $("chooseFolder").addEventListener("click", () => chrome.runtime.openOptionsPage()); // the picker needs a tab, a popup closes
  $("resetFolder").addEventListener("click", async () => {
    await clearFolder();
    renderFolder();
  });
  $("start").addEventListener("click", start);
  $("direct").addEventListener("click", () => {
    openDirect($("directBox").hidden);
    if (!$("directBox").hidden) $("directUrl").focus();
  });
  $("directBox").addEventListener("submit", (ev) => {
    ev.preventDefault();
    startDirect();
  });
  $("stop").addEventListener("click", () => chrome.runtime.sendMessage({ type: "stop" }));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.urls) setUrlList(changes.urls.newValue);
    if (changes.folderChangedAt) renderFolder();
    const fromSr = changes.settings?.newValue?.fromSr;
    if (changes.settings && document.activeElement !== $("fromSr")) $("fromSr").value = fromSr || ""; // worker moved it forward
    if (changes.job) renderJob(changes.job.newValue || null);
  });
}

init();
