# Minimal PDF

An Obsidian plugin that replaces the built-in PDF viewer with a minimal one
(bundled pdf.js) that lets you add and edit text boxes directly in the PDF.

- Add, edit and delete text boxes, with color and size controls
- Toggle text mode with the **T** header button, the `t` key, or the
  "Toggle adding text boxes" command
- Table of contents from the PDF's outline: toggle it with the list header
  button, the `o` key, or the "Toggle table of contents" command
- Edits are saved into the PDF file automatically in the background

Desktop only.

## Build

```sh
npm install
OBSIDIAN_PLUGIN_DIR=<vault>/.obsidian/plugins/minimal-pdf npm run build
```

With `OBSIDIAN_PLUGIN_DIR` set, the build copies `main.js`, `manifest.json`,
`styles.css` and pdf.js's assets (`pdfjs/`) into the plugin folder. Use
`npm run dev` to rebuild on change.
