# Alma Doc Annotator

> **English** | [简体中文](./README_CN.md)

![Alma Doc Annotator Preview](./assets/preview.png)

A custom [Alma](https://alma.now) plugin for previewing **PowerPoint, Word, Excel, PDF, CSV, and Markdown** files directly in Alma's side panel, highlighting or box-selecting content to leave inline annotations, and sending single or batched revision notes straight to your active AI chat.

Built with a **native ARM64 [Blood](https://github.com/anomalyco/blood) engine (`898 KB`)** — zero Python dependency, zero-cold-start streaming DOCX/XLSX parsing, and first-page priority lazy rendering for large slide decks.

## Features

- **Multi-format Preview in Alma's Side Dock**
  - **PPT / PPTX & PDF**: High-resolution `2200px` slide rendering with collapsible thumbnails, zoom up to `250%` (`Cmd + scroll` / `Cmd + +/-`), keyboard paging (`←` / `→`), clickable text hotspots, and freehand box selection.
  - PowerPoint opens with the embedded PPTX cover or a macOS Quick Look preview when available. Annotation starts once the high-resolution page and its text coordinates are ready. Thumbnails load in batches as they come into view.
  - **Word (`.docx` / `.doc`)**: Clean flow view with headings, bold/italic runs, tables, and embedded images. Supports **text highlight annotation**, **box-select mode**, and one-click toggle to **visual page mode**.
  - **Excel (`.xlsx` / `.xlsm`) & CSV / TSV**: Multi-sheet tabs with sticky row/column headers. Click or drag-select cell ranges (auto-captured as `Sheet1!B2:D5`) to annotate.
  - **Markdown / Text / Code**: Line-numbered reader with range selection (`L12-L18`).
- **ChatGPT-Style Annotation Workflow**
  - Persistent dashed blue highlight boxes and numbered pins directly on the document.
  - **Send immediately** (`Cmd + Enter`) for a single quick revision, or **Add to queue** to mark multiple spots across pages/sheets.
  - Floating bottom capsule (`N annotations ∧ ∨ | Cancel | Send`) to jump between pins, inspect/remove items, and dispatch all structured revisions (with exact file path, location anchor, quoted text, and instructions) straight into the active Alma conversation.
- **Native Embedded Workspace File Tree**
  - Right-click a file to open it with the default app, choose another app, or reveal it in Finder. Right-click a folder to open or reveal it in Finder.
  - Reopens the last workspace with its expanded folders, scroll position and selected file. Refresh preserves the view. Opening a search result reveals its parent folders.
  - Keeps navigation history locally for up to 20 workspaces. The active chat's workspace is the first choice on first use or when the saved directory is gone. Switching chats preserves your place.
  - Auto-collapses when a document opens so the preview gets **100% full panel width** (press `Cmd + Option + F` or click Alma's `⤢` button to fill the entire Alma window).
- **AI Tool Integration**
  - Registers `open_document`, `get_annotations`, and `resolve_annotations` tools so the AI can refresh the preview panel right after editing your file.

## Performance (Blood Native Engine vs. Python)

The document parser (`engine/`) is written in [Blood](https://github.com/anomalyco/blood) (`v0.0.26`) using its pure first-party `zip`, `xml`, and `csv` packages, plus native macOS `PDFKit` + `CoreGraphics` FFI for PDF rasterization and text-block extraction:

| Workload | Legacy Python Parser | Blood Native ARM64 (`--release --opt=3 --lto=thin`) | Speedup |
| --- | --- | --- | --- |
| 15,000-row Excel (`.xlsx`) | `714.6 ms` (`openpyxl`) | **`11.3 ms`** (64 KB chunked streaming XML) | **~63×** |
| Multi-MB Word (`.docx`) | `459.8 ms` (`python-docx`) | **`11.1 – 30.3 ms`** (with tables & embedded images) | **15–40×** |
| PPT / PDF initial open | Renders all pages upfront | **First-page priority**: renders Page 1 immediately + background prefetches next page | Fast first paint |
| PPT / PDF page flip (cached/prefetched) | Python PyMuPDF | **`17 – 35 ms`** via native Apple PDFKit FFI | Zero Python runtime |

## Installation

### Option 1: Install in Alma (Recommended)

1. Open Alma Desktop → **Settings → Plugins → Install → GitHub URL**.
2. Paste:
   ```text
   https://github.com/BlackSmithM/alma-doc-annotator
   ```
3. Enable **Doc Annotator**. A prebuilt macOS Apple Silicon binary (`doc_engine`) is included for out-of-the-box use.

### Option 2: Manual Local Install

```bash
git clone https://github.com/BlackSmithM/alma-doc-annotator.git ~/.config/alma/plugins/doc-annotator
```

Then reload plugins in Alma (**Settings → Plugins → Refresh**).

### Requirements

- **macOS (Apple Silicon, macOS 15+)** for the bundled `doc_engine` binary (uses macOS `PDFKit` + `CoreGraphics` for PDF rendering).
- **LibreOffice** *(optional, required for visual PPT/PPTX/DOC/visual-DOCX rendering)*:
  ```bash
  brew install --cask libreoffice
  ```
  You can customize the `soffice` path under **Settings → Plugins → Doc Annotator**.
  The plugin reuses its own LibreOffice profile. New and modified files require conversion. Repeat opens reuse the local PDF, page sizes, high-resolution images and text coordinates.

## Usage

1. Click the **document icon** in Alma's composer toolbar (or **文档批注** on the status bar) to open the side panel.
2. Pick any document from the embedded workspace file tree (it auto-collapses once opened).
3. Select text, draw a box, or drag across Excel cells to add annotations:
   - Click **立即发送** (`Cmd + Enter`) to send that single note immediately to the active chat.
   - Click **加入批注** to keep annotating, then use the bottom dark capsule to review and click **发送** to submit all annotations together.
4. Tip: Press **`Cmd + Option + F`** (or click Alma's top-right `⤢` icon) to expand the preview panel across the entire Alma window.

## Building the Blood Engine from Source

Install [Blood](https://github.com/anomalyco/blood) (`v0.0.26`+), then run:

```bash
cd engine
blood check
blood test
blood build doc_engine.main --release --opt=3 --lto=thin -o ../doc_engine
```

## Project Structure

```text
.
├── manifest.json          # Alma plugin manifest (tools, commands, settings, permissions)
├── main.ts                # Alma host integration, workspace tree, tool handlers, chat dispatch
├── tree.ts                # File navigation, search and local history
├── preview.ts             # Cover previews, engine jobs and prefetch
├── panel.html             # Panel layout and styles
├── panel/                 # Navigation, viewer, annotations and messages
├── plugin.test.ts         # Navigation and engine regression tests
├── doc_engine             # Prebuilt macOS ARM64 native Blood binary (898 KB)
└── engine/                # Blood 0.0.26 source code
    ├── package.blood      # Blood manifest (zip, xml, csv deps + macOS PDFKit FFI)
    ├── main.blood         # CLI dispatcher (parse / page / thumbs subcommands)
    ├── types.blood        # @derive(std.Json) response schemas & helpers
    ├── xlsx.blood         # 64 KB chunked streaming XLSX parser
    ├── docx.blood         # Streaming DOCX parser (headings, styles, tables, images)
    ├── csv_parser.blood   # Native CSV/TSV parser
    ├── pptx_fallback.blood# Pure Blood PPTX text fallback
    ├── pages.blood        # LibreOffice conversion & lazy single-page PDF orchestration
    └── pdf_bridge.m       # macOS PDFKit / CoreGraphics / ImageIO FFI bridge
```

## License

[MIT](./LICENSE) © 2026 BlackSmithM
