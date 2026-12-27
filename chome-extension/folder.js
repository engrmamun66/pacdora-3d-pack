import { folderState, setFolder, clearFolder } from "./store.js";

const $ = (id) => document.getElementById(id);

function say(text, kind = "") {
  $("status").textContent = text;
  $("status").className = "status " + kind;
}

async function render() {
  const st = await folderState();
  $("current").textContent = st.handle ? st.name : "the Downloads folder (Chrome default)";
  $("allow").hidden = !(st.handle && st.perm !== "granted");
  $("reset").disabled = !st.handle;
  if (st.handle && st.perm !== "granted") say("Chrome needs your permission again for this folder.", "bad");
}

async function touch() {
  await chrome.storage.local.set({ folderChangedAt: Date.now() }); // lets an open popup refresh
}

$("choose").addEventListener("click", async () => {
  try {
    const handle = await showDirectoryPicker({ id: "svg-batch", mode: "readwrite" });
    await setFolder(handle);
    await touch();
    say(`Saved. Files will go to "${handle.name}".`, "good");
  } catch (e) {
    if (e.name !== "AbortError") say(`Could not use that folder: ${e.message}`, "bad");
  }
  render();
});

$("allow").addEventListener("click", async () => {
  const { handle } = await folderState();
  if (!handle) return render();
  try {
    const perm = await handle.requestPermission({ mode: "readwrite" });
    say(perm === "granted" ? "Access allowed." : "Access was not allowed.", perm === "granted" ? "good" : "bad");
    await touch();
  } catch (e) {
    say(e.message, "bad");
  }
  render();
});

$("reset").addEventListener("click", async () => {
  await clearFolder();
  await touch();
  say("Files will go to the Downloads folder.", "good");
  render();
});

render();
