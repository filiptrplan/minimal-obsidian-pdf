import esbuild from "esbuild";
import { builtinModules, createRequire } from "node:module";
import { copyFile, cp, mkdir, readFile } from "node:fs/promises";
import path from "node:path";

const prod = process.argv[2] === "production";
// If set, each build is copied into this vault plugin folder.
const pluginDir = process.env.OBSIDIAN_PLUGIN_DIR;
const require = createRequire(import.meta.url);
const pdfjsRoot = path.dirname(require.resolve("pdfjs-dist/package.json"));
const PDFJS_ASSETS = ["cmaps", "standard_fonts", "wasm"];

function replaceOnce(source, search, replacement, file) {
  const count = source.split(search).length - 1;
  if (count !== 1) throw new Error(`${file}: expected "${search}" once, found ${count}`);
  return source.replace(search, replacement);
}

// Keep our pdf.js off Obsidian's globals (window.pdfjsLib / pdfjsViewer).
const isolatePdfjs = {
  name: "isolate-pdfjs",
  setup(build) {
    build.onLoad({ filter: /pdfjs-dist[\\/]build[\\/]pdf\.mjs$/ }, async (args) => {
      let src = await readFile(args.path, "utf8");
      src = replaceOnce(src, "globalThis.pdfjsLib = {", "const __pdfjsLibGlobal = {", args.path);
      return { contents: src, loader: "js" };
    });
    build.onLoad({ filter: /pdfjs-dist[\\/]web[\\/]pdf_viewer\.mjs$/ }, async (args) => {
      let src = await readFile(args.path, "utf8");
      src = replaceOnce(src, "} = globalThis.pdfjsLib;", "} = __pdfjsLib;", args.path);
      src = replaceOnce(src, "globalThis.pdfjsViewer = {", "const __pdfjsViewerGlobal = {", args.path);
      src = `import * as __pdfjsLib from "pdfjs-dist/build/pdf.mjs";\n${src}`;
      return { contents: src, loader: "js", resolveDir: path.dirname(args.path) };
    });
  },
};

// `import text from "x?raw"` inlines a file as a string.
const rawImports = {
  name: "raw-imports",
  setup(build) {
    build.onResolve({ filter: /\?raw$/ }, (args) => ({
      path: require.resolve(args.path.slice(0, -4), { paths: [args.resolveDir] }),
      namespace: "raw",
    }));
    build.onLoad({ filter: /.*/, namespace: "raw" }, async (args) => ({
      contents: await readFile(args.path, "utf8"),
      loader: "text",
    }));
  },
};

let assetsCopied = false;
const copyToVault = {
  name: "copy-to-vault",
  setup(build) {
    build.onEnd(async (result) => {
      if (!pluginDir || result.errors.length) return;
      await mkdir(pluginDir, { recursive: true });
      for (const f of ["main.js", "manifest.json", "styles.css"]) {
        await copyFile(f, path.join(pluginDir, f)).catch(() => {});
      }
      if (!assetsCopied) {
        for (const dir of PDFJS_ASSETS) {
          await cp(path.join(pdfjsRoot, dir), path.join(pluginDir, "pdfjs", dir), { recursive: true });
        }
        await cp(path.join(pdfjsRoot, "web", "images"), path.join(pluginDir, "pdfjs", "images"), {
          recursive: true,
          filter: (src) => !src.endsWith(".svg") || path.basename(src).startsWith("annotation-"),
        });
        assetsCopied = true;
      }
      console.log(`[minimal-pdf] copied build to ${pluginDir}`);
    });
  },
};

const common = { bundle: true, logLevel: "info", minify: prod };

const js = await esbuild.context({
  ...common,
  entryPoints: ["src/main.ts"],
  external: [
    "obsidian",
    "electron",
    "@codemirror/*",
    "@lezer/*",
    ...builtinModules,
    ...builtinModules.map((m) => `node:${m}`),
  ],
  format: "cjs",
  target: "es2022",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  outfile: "main.js",
  plugins: [isolatePdfjs, rawImports, copyToVault],
});

const css = await esbuild.context({
  ...common,
  entryPoints: ["src/styles.css"],
  loader: { ".svg": "dataurl", ".png": "dataurl", ".gif": "dataurl" },
  outfile: "styles.css",
  plugins: [copyToVault],
});

if (prod) {
  await Promise.all([js.rebuild(), css.rebuild()]);
  await Promise.all([js.dispose(), css.dispose()]);
} else {
  await Promise.all([js.watch(), css.watch()]);
}
