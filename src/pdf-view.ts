import { FileView, TFile, WorkspaceLeaf } from "obsidian";

export const VIEW_TYPE_MINIMAL_PDF = "minimal-pdf";

/** View for .pdf files (placeholder for now). */
export class MinimalPdfView extends FileView {
  constructor(leaf: WorkspaceLeaf) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_MINIMAL_PDF;
  }

  getIcon(): string {
    return "file-text";
  }

  canAcceptExtension(extension: string): boolean {
    return extension === "pdf";
  }

  async onLoadFile(file: TFile): Promise<void> {
    const bytes = await this.app.vault.readBinary(file);
    this.contentEl.empty();
    this.contentEl.createDiv({
      cls: "minimal-pdf-placeholder",
      text: `Minimal PDF: ${file.path} (${bytes.byteLength.toLocaleString()} bytes)`,
    });
  }

  async onUnloadFile(_file: TFile): Promise<void> {
    this.contentEl.empty();
  }
}
