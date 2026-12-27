// The service worker cannot call URL.createObjectURL, so large SVG files get their blob URL here.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target !== "offscreen") return;
  if (msg.type === "blob") {
    const blob = new Blob([msg.text], { type: "image/svg+xml" });
    sendResponse({ url: URL.createObjectURL(blob) });
  } else if (msg.type === "revoke") {
    URL.revokeObjectURL(msg.url);
    sendResponse({ ok: true });
  }
});
