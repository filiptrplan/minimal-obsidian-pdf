# Minimal PDF

An Obsidian plugin that replaces the built-in PDF viewer with a minimal one built on
[pdf.js](https://github.com/mozilla/pdf.js), for adding, editing and deleting text
(FreeText) annotations directly in the PDF file. Desktop only.

## Development

```sh
npm install
OBSIDIAN_PLUGIN_DIR=~/Obsidian/.obsidian-desktop/plugins/minimal-pdf npm run dev
```

`npm run dev` rebuilds on every change and copies `main.js`, `manifest.json` and
`styles.css` into `OBSIDIAN_PLUGIN_DIR`. Reload the plugin in Obsidian (toggle it in
Settings → Community plugins, or run "Reload app without saving") to pick up changes.

`npm run build` type-checks and makes a minified production build.
