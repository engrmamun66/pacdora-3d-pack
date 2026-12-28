# SVG Batch Downloader (Chrome extension)

1. Parse links from the page you are on, with a CSS selector you type.
2. Visit each saved URL one by one and save one SVG element from it as `<page title>.svg`, with no save dialog.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. **Load unpacked** and pick this folder (`chome-extension`).
3. In `chrome://settings/downloads`, turn **off** "Ask where to save each file before downloading". Chrome does not let an extension skip that dialog when it is on.

## Use

1. Open the page that lists the links, click the extension icon.
2. **Link selector** (in the settings, the gear at the top right of the popup, hidden until you click it; default `a[href].list-item`): any CSS selector (`a[href]`, `.grid a`, `.card`). If it matches a link, that link is used. If it matches something else, the links inside it are used. Only `http(s)` links are kept, duplicates are dropped.
3. **Parse and add to list** appends the links it finds. A URL already in the list is skipped, so you can parse many pages in a row. The list is kept in `chrome.storage.local`.
   The list is a compact table, newest first: **Sr**, **Link** (opens in a new tab), **Downloaded** (switch) and **Remove**. Start only takes rows whose switch is off. A row is switched on after its file is saved. Switch it off again to download it again, for example for testing. A failed URL stays off.
4. **From Sr** and **To Sr**: only rows with a Sr number in that range (the numbers printed in the table, both included) are downloaded. Leave a field empty for no limit. **SVG selector** (also in the settings, default `#knife-traditional svg`). The settings also hold the **Save to** folder choice.
5. **Start download**. A work tab opens and goes through the list. The popup can be closed; the badge shows the count, `OK` or `ERR` at the end. **Stop** or closing the work tab cancels.

## What gets saved

- The `outerHTML` of the first element the SVG selector matches, read once the page has loaded, the element exists and its markup has stopped changing for 0.5 s.
- If the root `<svg>` has no `xmlns`, it is added so the file opens on its own.
- Before saving, the same fixes as `.claude/skills/fix-svg/scripts/fix_svg.py` are applied (`fixSvg` in `lib.js` is a port, keep the two in step): every `<image>` removed, `<input>` `<br>` `<hr>` `<img>` closed, `var(--...)` colours replaced, `&nbsp;` turned into `&#160;`. The result is checked as XML; if it is still invalid, the file is saved as it was (same as the script, which leaves such a file unchanged).
- File name is the page title, with `\ / : * ? " < > |` turned into ` - `. Empty title falls back to the last part of the URL, written like a title (`custom-box-150010` becomes `Custom Box 150010`). A number at the very end of the name stays there but each digit is raised by 2 (0 becomes 2, 1 becomes 3 ... 8 becomes 10, 9 becomes 11): `Custom Box Dieline 100010` is saved as `Custom Box Dieline 322232.svg`. A number that is not last (`Box 12 - Site`) stays where it is. If a page reports the same title as the page before it, the extension waits for the title to change (6 s, then 1.5 s if that keeps happening). If it never changes, the file is named from the URL instead. Same title twice gives `Title (1).svg`.
- Files go to the Chrome download folder, or to the folder you pick with **Choose folder…** in the popup (it opens a small page with the folder picker; the popup itself would close when the dialog opens). With a picked folder the extension writes the files itself, they do not show in Chrome's download list, and a taken name becomes `Title (1).svg`. Chrome refuses Downloads, Documents and Desktop themselves, so pick a folder inside them. After a Chrome restart the folder may need **Allow access again** on that page; a run that cannot write to the folder stops with a message. **Use Downloads** in the popup goes back to the default. Files over about 1.4 MB are handed over through an offscreen document (blob URL) because Chrome refuses long data URLs.

## Try it without a real site

```bash
python3 -m http.server 8765 -d chome-extension/demo
```

Open `http://127.0.0.1:8765/list.html`, link selector `.items a`, then Start. Expect 4 saved and 1 failed (`missing.html` has no SVG).

## Notes

- `<all_urls>` host permission is needed to read the pages the work tab visits.
- Keep the work tab visible; Chrome slows pages in hidden tabs.
- Use it only on sites whose terms allow saving their content.

- The popup shows a progress bar and counts (saved, failed), not a per-file list. Between two pages the extension waits 1 s and it waits up to 45 s for the SVG to appear (`PAUSE_MS` and `SVG_WAIT_MS` in `background.js`).
- **Export** (next to Clear list) saves the whole list as `svg-urls-<date>.csv` with the columns `sr`, `url`, `downloaded` (`yes` or `no`), Sr numbered as in the table. It goes to Chrome's Downloads folder.
