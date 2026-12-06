import esbuild from "esbuild";
import { builtinModules } from "node:module";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";

const prod = process.argv[2] === "production";
// If set, each build is copied into this vault plugin folder.
const pluginDir = process.env.OBSIDIAN_PLUGIN_DIR;

const copyToVault = {
  name: "copy-to-vault",
  setup(build) {
    build.onEnd(async (result) => {
      if (!pluginDir || result.errors.length) return;
      await mkdir(pluginDir, { recursive: true });
      for (const f of ["main.js", "manifest.json", "styles.css"]) {
        await copyFile(f, path.join(pluginDir, f));
      }
      console.log(`[minimal-pdf] copied build to ${pluginDir}`);
    });
  },
};

const ctx = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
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
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  minify: prod,
  outfile: "main.js",
  plugins: [copyToVault],
});

if (prod) {
  await ctx.rebuild();
  await ctx.dispose();
} else {
  await ctx.watch();
}
