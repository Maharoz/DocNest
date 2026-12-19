<p align="center">
  <img src="assets/logo.svg" width="96" alt="DocNest logo">
</p>

<h1 align="center">DocNest</h1>

<p align="center"><b>Your documents, at home.</b><br>
A Windows desktop app for organizing office documents. Your files stay on your PC.</p>

![DocNest main window](docs/screenshot.png)

## What it does

DocNest gives your office documents (contracts, invoices, reports, HR papers, personal records) one clean interface for finding, sorting and keeping track of them. Nothing is uploaded anywhere.

- **Your files stay normal files.** DocNest keeps a library folder on your PC (by default `Documents\DocNest Library`). Each category is a real subfolder, so you can still browse everything in File Explorer.
- **Adding is safe.** Adding a document copies it into the library and leaves your original where it was.
- **Explorer changes show up.** Files you add, rename or delete in Explorer appear in the app automatically.
- **Deleting is reversible.** Deleted documents go to the Windows Recycle Bin.

## Features

### Find anything
- **Search inside documents.** Full-text search across PDF, Word, Excel, PowerPoint, OpenDocument and text files, with the matching words highlighted.
- **Filters and views.** Filter by file type or tag, sort by date, name, size or type, and switch between grid and list views.
- **Smart views:** All, Recent, Favorites, Unsorted, Expiring and Duplicates.
- **Previews.** Real first-page thumbnails for PDFs, and a preview panel for PDFs, images and text files.

### Stay organized
- **Auto-sort.** Files whose names contain keywords such as "invoice", "contract" or "payslip" go straight into the right category. You can edit the keywords.
- **Category suggestions.** Unsorted files get a suggested category based on their contents, and "Review & sort" files them in one click.
- **Multi-select.** Use Ctrl/Shift+click or Ctrl+A, then move, tag, favorite, set expiry dates or delete in bulk.
- **Tags and notes** on every document.

### Never miss a deadline
- **Expiry and due dates** for contracts, licences, insurance and bills. Cards show a countdown badge.
- **Windows notifications** 7 days before a document expires.
- **Duplicate detection.** Exact copies are skipped when you add files, and a Duplicates view frees up the extra space.

### Work faster
- **Drag out.** Drag documents straight into Outlook, Teams or Explorer to attach or copy them.
- **Global hotkey.** <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>D</kbd> opens DocNest from anywhere with search ready.
- **Tray icon**, with an optional "keep running in the tray" setting.
- **One-click ZIP backup** of the whole library, including tags and notes.
- **Light, dark or system theme.**

### Keyboard shortcuts

| Shortcut | Action |
|---|---|
| <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>D</kbd> | Open DocNest from anywhere |
| <kbd>Ctrl</kbd>+<kbd>O</kbd> | Add documents |
| <kbd>Ctrl</kbd>+<kbd>F</kbd> | Search |
| <kbd>Enter</kbd> | Open selected document |
| <kbd>F2</kbd> | Rename |
| <kbd>Del</kbd> | Move to Recycle Bin |
| <kbd>Ctrl</kbd>+<kbd>A</kbd> | Select all |
| Arrow keys | Move between documents |

## Getting started

### Requirements
- Windows 10 or 11
- [Node.js](https://nodejs.org/) 20 or later (only needed to run from source or build)

### Run from source

```bash
git clone https://github.com/Maharoz/DocNest.git
cd DocNest
npm install
npm start
```

### Build the Windows installer

```bash
npm run dist
```

The installer is written to `dist/DocNest Setup <version>.exe`. It isn't code-signed, so Windows SmartScreen may warn you the first time. Choose **More info → Run anyway**.

## Where your data lives

| What | Where |
|---|---|
| Your documents | The library folder you choose, in normal subfolders |
| Tags, notes, expiry dates, auto-sort rules | `.docnest/meta.json` inside the library |
| Search index and PDF thumbnails | `.docnest/index.json` and `.docnest/thumbs/` (rebuilt automatically if deleted) |
| App settings (theme, library location) | `%APPDATA%\DocNest\config.json` |

To back up everything, either copy the library folder or use **Settings → Back up now**.

## Project structure

```
main.js          Main process: file operations, content indexing, search, reminders, backup, tray, hotkey
extract.js       Text extraction (PDF, Office, OpenDocument, text) and file hashing
preload.js       Secure bridge between the window and the main process
src/             User interface (HTML, CSS, JavaScript)
assets/          Logo (SVG) and generated app icons
scripts/         Icon generation and PDF.js setup
```

Built with [Electron](https://www.electronjs.org/), [PDF.js](https://mozilla.github.io/pdf.js/) and [fflate](https://github.com/101arrowz/fflate). The window runs sandboxed with context isolation, and every file operation is checked to stay inside the library folder.

## Known limitations

- Older binary Office formats (`.doc`, `.xls`, `.ppt`) and scanned, image-only PDFs can't be searched by their contents. Their names, tags and notes are still searchable.
- ZIP backups are limited to 4 GB in total.
- Reminders only fire while DocNest is running. Turn on "keep running in the tray" to get them reliably.
