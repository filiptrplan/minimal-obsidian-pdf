import { App } from "obsidian";
import { GlobalWorkerOptions } from "pdfjs-dist";
import workerSource from "pdfjs-dist/build/pdf.worker.min.mjs?raw";

let worker: Worker | null = null;
let workerUrl: string | null = null;

/** Starts one shared pdf.js worker from the inlined worker source. */
export function startPdfWorker(): void {
  workerUrl = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));
  worker = new Worker(workerUrl, { type: "module" });
  GlobalWorkerOptions.workerPort = worker;
}

export function stopPdfWorker(): void {
  worker?.terminate();
  if (workerUrl) URL.revokeObjectURL(workerUrl);
  worker = null;
  workerUrl = null;
  GlobalWorkerOptions.workerPort = null;
}

const ASSET_DIRS: Record<string, string> = {
  cMapUrl: "cmaps",
  standardFontDataUrl: "standard_fonts",
  wasmUrl: "wasm",
};

/** Loads cmaps, fonts and wasm from <plugin dir>/pdfjs through the vault adapter. */
export function makeBinaryDataFactory(app: App, pluginDir: string) {
  return class VaultBinaryDataFactory {
    async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
      const dir = ASSET_DIRS[kind];
      if (!dir) throw new Error(`Unknown pdf.js asset kind: ${kind}`);
      return new Uint8Array(await app.vault.adapter.readBinary(`${pluginDir}/pdfjs/${dir}/${filename}`));
    }
  };
}
