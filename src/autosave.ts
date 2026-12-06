import { Notice, TFile, Vault } from "obsidian";
import type { PDFDocumentProxy } from "pdfjs-dist";

const SAVE_DELAY_MS = 1500;

/** Writes a document's annotation edits back to its file, shortly after the last edit. */
export class DocumentSaver {
  private dirty = false;
  private timer: number | null = null;
  private running: Promise<void> | null = null;
  private lastWrite: { mtime: number; size: number } | null = null;

  constructor(
    private vault: Vault,
    private file: TFile,
    private doc: PDFDocumentProxy,
  ) {
    // Backup signal; pdf.js only fires this on the first edit after a save.
    (doc.annotationStorage as { onSetModified: (() => void) | null }).onSetModified = () => this.markDirty();
  }

  get hasUnsavedEdits(): boolean {
    return this.dirty;
  }

  /** Schedules a save after the edits stop. */
  markDirty(): void {
    this.dirty = true;
    this.clearTimer();
    this.timer = window.setTimeout(() => void this.flush(), SAVE_DELAY_MS);
  }

  /** Saves now; resolves once the file holds every edit made so far (or a save failed). */
  async flush(): Promise<void> {
    this.clearTimer();
    while (this.running) await this.running;
    if (!this.dirty) return;
    this.running = this.save().finally(() => (this.running = null));
    await this.running;
  }

  /** Whether the file's current state is our own last write. */
  isOwnWrite(file: TFile): boolean {
    const w = this.lastWrite;
    return !!w && file.stat.size === w.size && Math.abs(file.stat.mtime - w.mtime) < 1000;
  }

  /** Forgets unsaved edits and stops saving. */
  dispose(): void {
    this.clearTimer();
    this.dirty = false;
    (this.doc.annotationStorage as { onSetModified: (() => void) | null }).onSetModified = null;
  }

  private async save(): Promise<void> {
    this.dirty = false;
    try {
      const bytes = await this.doc.saveDocument();
      const mtime = Date.now();
      this.lastWrite = { mtime, size: bytes.byteLength };
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      await this.vault.modifyBinary(this.file, buffer, { mtime });
    } catch (err) {
      this.dirty = true;
      console.error(`[minimal-pdf] failed to save ${this.file.path}`, err);
      new Notice(`Could not save annotations to ${this.file.name}: ${String(err)}`);
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
  }
}
