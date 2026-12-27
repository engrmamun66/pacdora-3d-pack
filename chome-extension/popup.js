const $ = (id) => document.getElementById(id);
const DEFAULTS = { linkSelector: "a[href]", svgSelector: "#knife-traditional svg", delaySec: 1, waitSec: 20 };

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

// ---------- state ----------
let saveTimer = null;

function readSettings() {
  return {
    linkSelector: $("linkSelector").value.trim(),
    svgSelector: $("svgSelector").value.trim(),
    delaySec: Number($("delaySec").value) || 0,
    waitSec: Math.max(1, Number($("waitSec").value) || DEFAULTS.waitSec),
  };
}

function readUrls() {
  const out = [];
  const seen = new Set();
  for (const line of $("urls").value.split(/\r?\n/)) {
    const u = line.trim();
    if (u && !seen.has(u)) {
      seen.add(u);
      out.push(u);
    }
  }
  return out;
}

function showCount() {
  const n = readUrls().length;
  $("count").textContent = n ? `(${n})` : "";
}

function save() {
  return chrome.storage.local.set({ urls: readUrls(), settings: readSettings() });
}

function saveSoon() {
  showCount();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 300);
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

// ---------- step 1 ----------
async function parse(replace) {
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
  const old = replace ? [] : readUrls();
  const known = new Set(old);
  const fresh = out.urls.filter((u) => !known.has(u));
  $("urls").value = [...old, ...fresh].join("\n");
  await save();
  showCount();
  say("parseMsg", replace ? `Saved ${fresh.length} URLs.` : `Added ${fresh.length} new URLs (${out.urls.length - fresh.length} already in the list).`, "good");
}

// ---------- step 2 ----------
async function start() {
  const s = readSettings();
  if (!s.svgSelector) return say("startMsg", "Enter the SVG selector.", "bad");
  const err = badSelector(s.svgSelector);
  if (err) return say("startMsg", "Invalid selector: " + err, "bad");
  if (!readUrls().length) return say("startMsg", "The URL list is empty. Parse a page first.", "bad");
  await save();
  say("startMsg", "");
  const res = await chrome.runtime.sendMessage({ type: "start" });
  if (!res?.ok) say("startMsg", res?.error || "Could not start.", "bad");
}

function renderJob(job) {
  const running = job?.status === "running";
  $("start").disabled = running;
  $("stop").disabled = !running;
  $("progress").hidden = !job;
  if (!job) return;
  const pct = job.total ? Math.round((job.index / job.total) * 100) : 0;
  $("barFill").style.width = pct + "%";
  const label = { running: "Running", done: "Finished", stopped: "Stopped" }[job.status] || job.status;
  $("progressText").textContent = `${label}: ${job.index} of ${job.total} done, ${job.ok} saved, ${job.failed} failed.` + (job.note ? " " + job.note : "");
  $("current").textContent = running && job.current ? "Now: " + job.current : "";
  const log = $("log");
  log.replaceChildren();
  for (const e of [...job.log].reverse().slice(0, 60)) {
    const li = document.createElement("li");
    if (!e.ok) li.className = "fail";
    const what = document.createElement("span");
    what.className = "what";
    what.textContent = e.ok ? e.name : e.error; // page-derived text: textContent only
    const where = document.createElement("span");
    where.className = "where";
    where.textContent = `${e.i}. ${e.url}`;
    li.append(what, where);
    if (e.ok && e.note) {
      const note = document.createElement("span");
      note.className = "where" + (e.warn ? " warn" : "");
      note.textContent = e.note;
      li.append(note);
    }
    log.append(li);
  }
}

// ---------- init ----------
async function init() {
  const { urls = [], settings = {}, job = null } = await chrome.storage.local.get(["urls", "settings", "job"]);
  const s = { ...DEFAULTS, ...settings };
  $("linkSelector").value = s.linkSelector;
  $("svgSelector").value = s.svgSelector;
  $("delaySec").value = s.delaySec;
  $("waitSec").value = s.waitSec;
  $("urls").value = urls.join("\n");
  showCount();
  renderJob(job);

  for (const id of ["linkSelector", "svgSelector", "delaySec", "waitSec", "urls"]) $(id).addEventListener("input", saveSoon);
  $("parseReplace").addEventListener("click", () => parse(true));
  $("parseAdd").addEventListener("click", () => parse(false));
  $("clear").addEventListener("click", async () => {
    $("urls").value = "";
    await save();
    showCount();
    say("parseMsg", "List cleared.");
  });
  $("start").addEventListener("click", start);
  $("stop").addEventListener("click", () => chrome.runtime.sendMessage({ type: "stop" }));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.job) renderJob(changes.job.newValue || null);
  });
}

init();
