# EasyShot

A desktop browser extension for capturing, cropping and saving screenshots locally.

## Install from this repository

Chrome and Edge can load the `src` directory directly without any developer tools.
Open `chrome://extensions` or
`edge://extensions`, turn on **Developer mode**, select **Load unpacked** and choose
`easyshot/src`. Pin EasyShot to the toolbar.

For Firefox 142 or newer, follow the [contributor setup](#contributing) through
`pnpm run build`. Open
`about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and
select `dist/firefox/manifest.json`. This installation lasts until Firefox restarts.

## Take a screenshot

Click the toolbar icon or right-click a webpage and choose **EasyShot**.
The toolbar timer overrides the saved delay for one capture. Choose **Options**
to save a default delay, download format, output size and save location.

| Action | Suggested shortcut |
| --- | --- |
| Quick save entire page | Ctrl+Shift+Y |
| Capture entire page | Alt+Shift+1 |
| Capture visible part | Alt+Shift+3 |
| Capture selection | Alt+Shift+4 |

Quick save starts saving immediately and keeps the preview open. The other
actions open a preview for editing. Check **Options** for the shortcuts your
browser assigned. If another extension already uses a key, reassign it in the
browser's extension shortcuts settings.

**Advanced captures** contains the element, panel and screen tools.

| Mode | What it captures |
| --- | --- |
| Capture visible part | Everything visible inside the current tab. |
| Capture entire page | The document from top to bottom, including horizontal overflow. |
| Capture selection | Drag a rectangle over the visible page in either direction. |
| Pick element | Click a highlighted element to capture its visible bounds. |
| Scrolling panel | Click inside a scrollable container, such as a chat or code pane. Bring the whole panel into view first. |
| Screen or window | Pick a display, window or available tab in the browser's sharing dialog. Sharing stops after one still frame. |

Keep the source tab active and still while EasyShot scrolls. The preview tab shows
progress in its title. Press **Esc** on the page to cancel a selection or scrolling
capture. EasyShot restores the starting scroll position when it finishes.

Tall screenshots open at **Fit to width** so you can scroll through the text.
Use **Fit to view** for an overview or **Actual size** to inspect detail.
These preview controls leave the saved image unchanged. Choose **Crop**, drag a
rectangle, then **Apply crop**. **Undo** reverses the last crop. Copy the result
as PNG or download it as PNG, JPEG, WebP or PDF. Save before closing or reloading the preview.

### Choose where to save screenshots

Open **EasyShot → Options → Save location**. Choose a destination and click
**Save options**. It applies to quick saves, downloads from open previews,
and batch ZIP and PDF exports. Copying to the clipboard does not save a file.

- **Browser default** uses your existing download settings.
- **Folder on this device** is available when the browser supports a folder
  picker. Click **Choose folder**, select a folder and allow write access.
  EasyShot remembers the folder locally. If access expires, select the folder
  again in Options and retry from the preview.
- **Subfolder in Downloads** saves under your browser's download directory.
  Enter a relative path such as `EasyShot/Work`.
- **Ask where to save each time** opens a Save As dialog for each file,
  including quick saves. Cancelling leaves the preview available.

The last two choices request optional downloads permission. Switching back to
the browser default or a device folder releases that permission. **Reset defaults**
forgets the selected folder and resets all capture options. Existing files stay in place.

### Capture multiple pages

1. Choose **Capture all tabs and…** to capture the web tabs in the current
   window in tab order. Choose **Capture list of URLs…** to paste HTTP or HTTPS
   addresses, one per line. EasyShot visits each URL in a temporary tab using your
   current browser session, so only enter addresses you trust.
2. Select a ZIP of numbered PNG, JPEG or WebP files, or a combined PDF.
   Batch captures use full resolution. For PDF, the selected layout applies to
   each capture in tab order.
3. Choose **Start capture** and approve the site access prompt. EasyShot
   activates one tab at a time. Leave the window alone until it finishes.
4. Choose **Download** on the batch page. Check the list for skipped or failed
   pages. Switching tabs or pressing **Esc** during scrolling stops the batch.
   You can download the completed pages from the batch tab.

### Text quality and output size

**Full resolution** is the default. PNG and PDF preserve the captured pixels
without JPEG compression, including quick saves and batch downloads. Chrome and
Edge use the tab's captured pixel dimensions. Firefox requests at least two
rendered pixels per CSS pixel when the capture budget allows. Full-page
captures wait up to two seconds for loading fonts before measuring the page.

Choose **PDF layout** in Options for quick saves. You can also change the layout
in the preview or batch window after selecting PDF.

- **Auto** splits captures taller than twice their width onto A4 sheets when
  they exceed one sheet. Other captures stay on one continuous page.
- **Continuous** keeps each capture on a single page at its original proportions.
- **A4** and **US Letter** always use the chosen paper size with quarter-inch margins.

Smart breaks look just above each sheet boundary for a gap between lines of text.
Dense images and multi-column layouts can still break across pages. Every captured
row is included once. Text remains part of the image.

Choose **Output → Full HD** in the preview for a **1920 × 1080** copy or download.
EasyShot fits the entire image inside the frame and previews white margins where
needed. Choose **Full resolution** for the captured dimensions without margins.
Switching between options keeps the original pixels available for cropping.

In Options, **Full HD when it fits** only applies when the capture fits inside
1920 × 1080. Larger captures keep their full resolution even on quick saves.
Selecting Full HD manually in the preview can shrink small text on long pages.
The output size shows the reduction before you save.

## Privacy and limitations

- EasyShot processes screenshots locally and keeps captures in memory until you
  close or reload the preview or batch tab. Settings are stored locally.
- Single-page capture uses `activeTab` and `scripting`. The right-click menu uses
  `contextMenus`. Screen capture uses the browser's sharing prompt.
- Batch capture needs optional access to all sites (`<all_urls>`) because the
  other tabs lack an individual toolbar gesture. EasyShot releases access granted
  for the job when it finishes. You can also revoke access in **Options**.
  Only HTTP and HTTPS pages are included.
- Browser settings, extension stores and some embedded documents block scripts.
  Try **Capture visible part** or **Screen or window** on restricted pages.
- Scrolling uses the initial content size. Infinite feeds, animations, overlays,
  virtualized lists, cross-origin frames and late-loading content may affect results.
  Use the panel mode for pages that scroll inside a container.
- Each image is limited to 64 million pixels, 32,767 pixels per side and 80
  scroll sections. Zoom out if a document exceeds these limits.

## Contributing

Bug reports, documentation improvements, tests and code changes are welcome.
When [reporting a bug](https://github.com/patelnwd/easyshot/issues), include
your browser version, operating system, capture mode and steps to reproduce it.
Remove private information from any screenshots you share.

### Requirements

| Tool | When you need it |
| --- | --- |
| Node.js 22.13 or newer | Building and testing. We recommend Node.js 24, selected by `nvm use` with the included `.nvmrc`. |
| [pnpm](https://pnpm.io/installation) 12.3.4 | Installing dependencies and running project scripts. The version is pinned in `package.json`. |
| Playwright Chromium | Only for browser tests. Install it with the command below. |
| System `zip` command | Only for creating release archives. |

### Set up a local copy

Clone your fork or use the main repository. Run the following commands from a terminal.

```sh
git clone https://github.com/patelnwd/easyshot.git
cd easyshot
pnpm install --frozen-lockfile
pnpm run build
```

Edit files under `src/`. Both builds use esbuild to bundle JavaScript modules,
share common code across extension pages, shorten local names and minify JavaScript
and CSS. The browser builds omit source maps. Minification reduces download size
and still allows users to inspect the extension.

Load `dist/chrome` or `dist/firefox` to test the optimized extension. Rebuild
and reload after editing. The build replaces both generated directories.
For debugging in Chrome or Edge, load `src/` directly.

### Test and package

```sh
pnpm test
pnpm exec playwright-core install chromium
pnpm run test:browser
pnpm run package
```

The browser test uses a temporary Chromium profile and a local test page. It
checks capture pixels, scroll restoration, selection, editing, export, menus,
settings, URL validation, quick save and cancellation. A synthetic video stream exercises the display workflow without
capturing the desktop. Packaging writes unsigned Chrome and Firefox ZIPs to
`releases/` and a separate `easyshot-source-<version>.zip` for Firefox review.
Only the browser ZIPs are intended for installation.

### Reproduce the Firefox build

Extract the source ZIP into an empty folder. From that folder, use Node.js 24
and pnpm 12.3.4 on Linux to run the following commands.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run build
```

Compare the files in `dist/firefox/` with the extracted Firefox ZIP. Building
does not require Playwright browsers or the system `zip` command.

Before opening a pull request, run the tests relevant to your change and
describe what you verified. If you change dependencies, use pnpm and include
the updated `pnpm-lock.yaml`.

Licensed under the [MIT License](LICENSE).
