import { FileView, Notice, TFile, WorkspaceLeaf } from "obsidian";
import { getDocument, type PDFDocumentLoadingTask, type PDFDocumentProxy } from "pdfjs-dist";
import { AnnotationEditorType } from "pdfjs-dist";
import { EventBus, LinkTarget, PDFLinkService, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { DocumentSaver } from "./autosave";
import type MinimalPdfPlugin from "./main";
import { OutlinePanel } from "./outline";
import { TextStyleControls } from "./text-style";

export const VIEW_TYPE_MINIMAL_PDF = "minimal-pdf";

/** Scroll position: page, offset within it (PDF units) and zoom. */
interface Location {
  page: number;
  top: number | null;
  left: number | null;
  scale: string;
}

/** The parts of pdf.js's AnnotationEditorUIManager we use. */
interface EditorUIManager {
  addCommands(params: unknown): void;
  undo(): void;
  redo(): void;
  commitOrRemove(): void;
}

const ANNOTATION_ID_PREFIX = "pdfjs_internal_id_";

/** Hides hover popups of FreeText boxes on a page, since they only repeat the box's text. */
function hideFreeTextPopups(pageEl: HTMLElement): void {
  const freeTextIds = new Set<string>();
  for (const box of pageEl.querySelectorAll<HTMLElement>(".annotationLayer .freeTextAnnotation")) {
    if (box.dataset.annotationId) freeTextIds.add(box.dataset.annotationId);
    box.classList.remove("popupTriggerArea");
  }
  for (const popup of pageEl.querySelectorAll<HTMLElement>(".annotationLayer .popupAnnotation")) {
    const ownerIds = (popup.getAttribute("aria-controls") ?? "")
      .split(",")
      .filter(Boolean)
      .map((id) => id.replace(ANNOTATION_ID_PREFIX, ""));
    if (ownerIds.length > 0 && ownerIds.every((id) => freeTextIds.has(id))) {
      popup.classList.add("minimal-pdf-hidden-popup");
    }
  }
}

export class MinimalPdfView extends FileView {
  private scrollEl!: HTMLDivElement;
  private eventBus!: EventBus;
  private linkService!: PDFLinkService;
  private viewer!: PDFViewer;
  private loadingTask: PDFDocumentLoadingTask | null = null;
  private pdfDocument: PDFDocumentProxy | null = null;
  private pendingLocation: Location | null = null;
  private location: Location | null = null;
  private outline!: OutlinePanel;
  private outlineButton!: HTMLElement;
  private addTextButton!: HTMLElement;
  private textStyle!: TextStyleControls;
  private editorMode: number = AnnotationEditorType.NONE;
  private uiManager: EditorUIManager | null = null;
  private saver: DocumentSaver | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: MinimalPdfPlugin) {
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

  async onOpen(): Promise<void> {
    this.contentEl.addClass("minimal-pdf-view");
    // Focusable, so clicks on the page focus it and its key handlers receive "t" and Escape.
    this.scrollEl = this.contentEl.createDiv({ cls: "minimal-pdf-container", attr: { tabindex: "-1" } });
    // Inline, since PDFViewer requires it and styles.css may load after us.
    this.scrollEl.setCssStyles({ position: "absolute", inset: "0", overflow: "auto" });
    const viewerEl = this.scrollEl.createDiv({ cls: "pdfViewer" });

    this.eventBus = new EventBus();
    this.linkService = new PDFLinkService({ eventBus: this.eventBus, externalLinkTarget: LinkTarget.BLANK });
    this.viewer = new PDFViewer({
      container: this.scrollEl,
      viewer: viewerEl,
      eventBus: this.eventBus,
      linkService: this.linkService,
      annotationEditorMode: AnnotationEditorType.NONE,
      imageResourcesPath: this.plugin.assetUrl("images/"),
    });
    this.linkService.setViewer(this.viewer);
    this.outline = new OutlinePanel(this.contentEl, this.viewer);

    this.eventBus.on("pagesinit", () => {
      const loc = this.pendingLocation;
      this.pendingLocation = null;
      this.viewer.currentScaleValue = loc?.scale ?? "page-width";
      if (loc) {
        this.viewer.scrollPageIntoView({
          pageNumber: loc.page,
          destArray: [null, { name: "XYZ" }, loc.left, loc.top, null],
        });
      }
    });
    // Double-clicking an existing text box asks to edit it.
    this.eventBus.on("switchannotationeditormode", (evt: { mode: number; editId?: string; mustEnterInEditMode?: boolean }) => {
      this.viewer.annotationEditorMode = evt;
    });
    this.eventBus.on("annotationeditormodechanged", ({ mode }: { mode: number }) => {
      this.editorMode = mode;
      this.addTextButton.toggleClass("is-active", mode === AnnotationEditorType.FREETEXT);
      this.textStyle.setVisible(mode === AnnotationEditorType.FREETEXT);
    });
    // Every edit, undo and redo goes through these, so they mark the document as changed.
    this.eventBus.on("annotationeditoruimanager", ({ uiManager }: { uiManager: EditorUIManager }) => {
      this.uiManager = uiManager;
      for (const method of ["addCommands", "undo", "redo"] as const) {
        const original = uiManager[method].bind(uiManager) as (params?: unknown) => void;
        uiManager[method] = (params?: unknown) => {
          original(params);
          this.saver?.markDirty();
        };
      }
    });
    // pdf.js labels each page "Page N" for screen readers, which Obsidian shows as a hover tooltip.
    this.eventBus.on("pagerendered", ({ source }: { source: { div: HTMLElement } }) => {
      source.div.removeAttribute("aria-label");
    });
    this.eventBus.on("annotationlayerrendered", ({ source }: { source: { div: HTMLElement } }) => {
      hideFreeTextPopups(source.div);
    });
    this.eventBus.on("updateviewarea",({ location }: { location: { pageNumber: number; top: number; left: number } }) => {
      this.location = {
        page: location.pageNumber,
        top: location.top,
        left: location.left,
        scale: this.viewer.currentScaleValue,
      };
      this.outline.setViewPosition({ page: location.pageNumber, top: location.top });
    });

    this.addTextButton = this.addAction("type", "Add text", () => this.toggleTextMode());
    this.textStyle = new TextStyleControls((icon, title, callback) => this.addAction(icon, title, callback), this.eventBus);
    this.outlineButton = this.addAction("list", "Table of contents", () => this.toggleOutline());

    this.registerDomEvent(this.scrollEl, "keydown", (evt: KeyboardEvent) => {
      if ((evt.target as HTMLElement).isContentEditable) return;
      // A bare "t" toggles text mode. Not an Obsidian hotkey, which would swallow "t" everywhere.
      if (evt.key === "t" && !evt.ctrlKey && !evt.metaKey && !evt.altKey) {
        evt.preventDefault();
        this.toggleTextMode();
      }
      if (evt.key === "o" && !evt.ctrlKey && !evt.metaKey && !evt.altKey) {
        evt.preventDefault();
        this.toggleOutline();
      }
      // Escape steps back: stop typing, then deselect (both done by pdf.js), then leave text mode.
      if (evt.key === "Escape" && this.isTextMode() && !this.scrollEl.querySelector(".selectedEditor")) {
        this.setTextMode(false);
      }
    });

    // Keep the keys above working after a click in the outline.
    this.registerDomEvent(this.outline.el, "click", () => this.scrollEl.focus({ preventScroll: true }));
    for (const type of ["wheel", "pointerdown", "keydown"] as const) {
      this.registerDomEvent(this.scrollEl, type, () => this.outline.releaseClicked(), { passive: true });
    }

    // Ctrl/Cmd + wheel zooms around the cursor.
    this.registerDomEvent(
      this.scrollEl,
      "wheel",
      (evt: WheelEvent) => {
        if (!evt.ctrlKey && !evt.metaKey) return;
        evt.preventDefault();
        this.viewer.updateScale({ steps: -Math.sign(evt.deltaY), origin: [evt.clientX, evt.clientY] });
      },
      { passive: false },
    );

    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file === this.file && !this.saver?.isOwnWrite(this.file)) void this.reload();
      }),
    );
    this.registerEvent(this.app.workspace.on("quit", (tasks) => tasks.add(() => this.saveNow())));
  }

  async onClose(): Promise<void> {
    await this.saveNow();
    await this.closeDocument();
    this.viewer?.cleanup();
  }

  onResize(): void {
    this.refitZoom();
  }

  /** Re-applies fit modes like "page-width" for the new size. */
  private refitZoom(): void {
    const value = this.viewer?.currentScaleValue;
    if (this.pdfDocument && value && isNaN(Number(value))) this.viewer.currentScaleValue = value;
  }

  async onLoadFile(file: TFile): Promise<void> {
    await this.openDocument(file);
  }

  async onUnloadFile(_file: TFile): Promise<void> {
    await this.saveNow();
    await this.closeDocument();
  }

  getState(): Record<string, unknown> {
    const state = super.getState();
    if (this.pdfDocument && this.location) state.location = this.location;
    state.outlineOpen = this.outline?.isOpen ?? false;
    return state;
  }

  async setState(state: Record<string, unknown>, result: Parameters<FileView["setState"]>[1]): Promise<void> {
    if (state.location) this.pendingLocation = state.location as Location;
    if (typeof state.outlineOpen === "boolean") this.setOutlineOpen(state.outlineOpen);
    await super.setState(state, result);
  }

  isTextMode(): boolean {
    return !!this.pdfDocument && this.editorMode === AnnotationEditorType.FREETEXT;
  }

  /** In text mode, clicking a page adds a text box and existing boxes can be moved, edited and deleted. */
  setTextMode(on: boolean): void {
    if (!this.pdfDocument) return;
    this.viewer.annotationEditorMode = { mode: on ? AnnotationEditorType.FREETEXT : AnnotationEditorType.NONE };
  }

  toggleTextMode(): void {
    this.setTextMode(!this.isTextMode());
  }

  toggleOutline(): void {
    this.setOutlineOpen(!this.outline.isOpen);
    this.app.workspace.requestSaveLayout();
  }

  private setOutlineOpen(open: boolean): void {
    if (open === this.outline.isOpen) return;
    this.outline.setOpen(open);
    this.outlineButton.toggleClass("is-active", open);
    // Inline, to override the container's inline inset.
    this.scrollEl.setCssStyles({ left: open ? "var(--minimal-pdf-outline-width)" : "0" });
    this.refitZoom();
  }

  /** Commits the text box being typed in and writes all edits to the file. */
  async saveNow(): Promise<void> {
    if (!this.saver) return;
    this.uiManager?.commitOrRemove();
    await this.saver.flush();
  }

  /** Reloads after an outside change to the file, which wins over unsaved edits. */
  private async reload(): Promise<void> {
    if (!this.file || !this.pdfDocument) return;
    if (this.saver?.hasUnsavedEdits) {
      new Notice(`${this.file.name} changed on disk; unsaved annotation edits were dropped.`);
    }
    this.pendingLocation = this.location;
    await this.openDocument(this.file);
  }

  private async openDocument(file: TFile): Promise<void> {
    await this.closeDocument();
    this.scrollEl.querySelector(".minimal-pdf-error")?.remove();
    const data = new Uint8Array(await this.app.vault.readBinary(file));
    const task = getDocument({
      data,
      BinaryDataFactory: this.plugin.binaryDataFactory,
      useWorkerFetch: false,
      cMapUrl: "cmaps/",
      standardFontDataUrl: "standard_fonts/",
      wasmUrl: "wasm/",
    });
    this.loadingTask = task;
    try {
      const doc = await task.promise;
      if (this.loadingTask !== task) return void task.destroy();
      this.viewer.setDocument(doc);
      this.linkService.setDocument(doc);
      this.pdfDocument = doc;
      this.outline.setDocument(doc);
      this.saver = new DocumentSaver(this.app.vault, file, doc);
    } catch (err) {
      if (this.loadingTask !== task) return;
      console.error(`[minimal-pdf] failed to open ${file.path}`, err);
      this.scrollEl.createDiv({ cls: "minimal-pdf-error", text: `Could not open ${file.name}: ${String(err)}` });
    }
  }

  private async closeDocument(): Promise<void> {
    const task = this.loadingTask;
    this.loadingTask = null;
    this.pdfDocument = null;
    this.outline.setDocument(null);
    this.saver?.dispose();
    this.saver = null;
    this.uiManager = null;
    this.location = null;
    this.editorMode = AnnotationEditorType.NONE;
    this.addTextButton.removeClass("is-active");
    this.textStyle.setVisible(false);
    if (!task) return;
    this.viewer.setDocument(null as unknown as PDFDocumentProxy);
    this.linkService.setDocument(null);
    await task.destroy();
  }
}
