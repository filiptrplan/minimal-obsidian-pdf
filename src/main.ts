import { Plugin, WorkspaceLeaf } from "obsidian";
import { MinimalPdfView, VIEW_TYPE_MINIMAL_PDF } from "./pdf-view";

const PDF_EXTENSIONS = ["pdf"];

export default class MinimalPdfPlugin extends Plugin {
  /** Core viewer's view type, restored on unload. */
  private previousPdfViewType: string | undefined;

  async onload(): Promise<void> {
    this.registerView(VIEW_TYPE_MINIMAL_PDF, (leaf) => new MinimalPdfView(leaf));

    // registerExtensions() throws if .pdf is taken, so use the registry directly.
    const registry = this.app.viewRegistry;
    this.previousPdfViewType = registry.typeByExtension["pdf"];
    registry.unregisterExtensions(PDF_EXTENSIONS);
    registry.registerExtensions(PDF_EXTENSIONS, VIEW_TYPE_MINIMAL_PDF);

    // Switch PDFs already open in the core viewer.
    this.app.workspace.onLayoutReady(() => this.swapLeaves(this.previousPdfViewType, VIEW_TYPE_MINIMAL_PDF));
  }

  onunload(): void {
    const registry = this.app.viewRegistry;
    registry.unregisterExtensions(PDF_EXTENSIONS);
    if (this.previousPdfViewType) {
      registry.registerExtensions(PDF_EXTENSIONS, this.previousPdfViewType);
      this.swapLeaves(VIEW_TYPE_MINIMAL_PDF, this.previousPdfViewType);
    }
  }

  private swapLeaves(from: string | undefined, to: string): void {
    if (!from) return;
    this.app.workspace.getLeavesOfType(from).forEach((leaf: WorkspaceLeaf) => {
      const state = leaf.getViewState();
      void leaf.setViewState({ ...state, type: to });
    });
  }
}
