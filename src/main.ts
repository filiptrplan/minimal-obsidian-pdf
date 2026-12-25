import { Plugin, WorkspaceLeaf } from "obsidian";
import { MinimalPdfView, VIEW_TYPE_MINIMAL_PDF } from "./pdf-view";
import { makeBinaryDataFactory, startPdfWorker, stopPdfWorker } from "./pdfjs";

const PDF_EXTENSIONS = ["pdf"];

export default class MinimalPdfPlugin extends Plugin {
  /** Core viewer's view type, restored on unload. */
  private previousPdfViewType: string | undefined;
  binaryDataFactory!: ReturnType<typeof makeBinaryDataFactory>;

  async onload(): Promise<void> {
    startPdfWorker();
    this.binaryDataFactory = makeBinaryDataFactory(this.app, this.manifest.dir!);
    this.registerView(VIEW_TYPE_MINIMAL_PDF, (leaf) => new MinimalPdfView(leaf, this));

    this.addCommand({
      id: "toggle-text-mode",
      name: "Toggle adding text boxes",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MinimalPdfView);
        if (!view) return false;
        if (!checking) view.toggleTextMode();
        return true;
      },
    });

    this.addCommand({
      id: "toggle-outline",
      name: "Toggle table of contents",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MinimalPdfView);
        if (!view) return false;
        if (!checking) view.toggleOutline();
        return true;
      },
    });

    // registerExtensions() throws if .pdf is taken, so use the registry directly.
    const registry = this.app.viewRegistry;
    this.previousPdfViewType = registry.typeByExtension["pdf"];
    registry.unregisterExtensions(PDF_EXTENSIONS);
    registry.registerExtensions(PDF_EXTENSIONS, VIEW_TYPE_MINIMAL_PDF);

    // Switch PDFs already open in the core viewer.
    this.app.workspace.onLayoutReady(() => this.swapLeaves(this.previousPdfViewType, VIEW_TYPE_MINIMAL_PDF));
  }

  onunload(): void {
    // Saves need the worker, so stop it only once they finish; onunload can't wait for them.
    const saves = this.app.workspace
      .getLeavesOfType(VIEW_TYPE_MINIMAL_PDF)
      .map((leaf) => (leaf.view instanceof MinimalPdfView ? leaf.view.saveNow() : Promise.resolve()));
    void Promise.allSettled(saves).then(stopPdfWorker);
    const registry = this.app.viewRegistry;
    registry.unregisterExtensions(PDF_EXTENSIONS);
    if (this.previousPdfViewType) {
      registry.registerExtensions(PDF_EXTENSIONS, this.previousPdfViewType);
      this.swapLeaves(VIEW_TYPE_MINIMAL_PDF, this.previousPdfViewType);
    }
  }

  /** app:// URL of a file or folder in <plugin dir>/pdfjs. */
  assetUrl(relative: string): string {
    const url = this.app.vault.adapter.getResourcePath(`${this.manifest.dir}/pdfjs/${relative}`);
    return url.split("?")[0] + (relative.endsWith("/") && !url.split("?")[0].endsWith("/") ? "/" : "");
  }

  private swapLeaves(from: string | undefined, to: string): void {
    if (!from) return;
    this.app.workspace.getLeavesOfType(from).forEach((leaf: WorkspaceLeaf) => {
      const state = leaf.getViewState();
      void leaf.setViewState({ ...state, type: to });
    });
  }
}
