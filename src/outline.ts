import { setIcon } from "obsidian";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";

type OutlineItem = Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>[number];
/** Page reference (or index), fit type, then coordinates that depend on the type. */
type ExplicitDest = unknown[];
type PageRef = Parameters<PDFDocumentProxy["getPageIndex"]>[0];

/** A place in the document. `top` is in PDF units, which grow upwards. */
interface Position {
  page: number;
  top: number;
}

interface OutlineEntry {
  item: OutlineItem;
  parent: OutlineEntry | null;
  children: OutlineEntry[];
  position: Position | null;
  /** Row element, set once the entry has been rendered. */
  rowEl: HTMLElement | null;
}

/** How far below the top of the view a heading may be and still count as reached. */
const TOP_TOLERANCE = 10;

/** Vertical coordinate of a destination; Infinity (page top) if it has none. */
function getDestTop(dest: ExplicitDest): number {
  const type = (dest[1] as { name?: string } | undefined)?.name;
  const index = type === "XYZ" ? 3 : type === "FitH" || type === "FitBH" ? 2 : type === "FitR" ? 5 : -1;
  const top = dest[index];
  return typeof top === "number" ? top : Infinity;
}

/** Table of contents panel, built from the PDF's embedded outline. */
export class OutlinePanel {
  readonly el: HTMLElement;
  private doc: PDFDocumentProxy | null = null;
  private loaded = false;
  /** Every entry, in outline order. */
  private entries: OutlineEntry[] = [];
  private viewPosition: Position | null = null;
  private activeRow: HTMLElement | null = null;
  /** The entry last clicked, kept active until the user scrolls. */
  private clicked: OutlineEntry | null = null;

  constructor(
    parent: HTMLElement,
    private viewer: PDFViewer,
  ) {
    this.el = parent.createDiv({ cls: "minimal-pdf-outline" });
    this.el.hide();
  }

  get isOpen(): boolean {
    return this.el.isShown();
  }

  setOpen(open: boolean): void {
    this.el.toggle(open);
    if (open) void this.load();
  }

  setDocument(doc: PDFDocumentProxy | null): void {
    this.doc = doc;
    this.loaded = false;
    this.entries = [];
    this.viewPosition = null;
    this.activeRow = null;
    this.clicked = null;
    this.el.empty();
    if (this.isOpen) void this.load();
  }

  /** Highlights the section at the top of the view. */
  setViewPosition(position: Position): void {
    this.viewPosition = position;
    this.updateActive();
  }

  /** Call when the user scrolls by hand, so the highlight follows the view again. */
  releaseClicked(): void {
    this.clicked = null;
  }

  private async load(): Promise<void> {
    const doc = this.doc;
    if (!doc || this.loaded) return;
    this.loaded = true;
    try {
      const outline = await doc.getOutline();
      if (this.doc !== doc) return;
      if (!outline?.length) {
        this.showMessage("No table of contents");
        return;
      }
      const roots = this.addEntries(outline, null);
      this.renderEntries(roots, this.el);
      await this.resolvePositions(doc);
      if (this.doc === doc) this.updateActive();
    } catch (err) {
      if (this.doc !== doc) return;
      console.error("[minimal-pdf] failed to load the outline", err);
      if (!this.entries.length) this.showMessage("Could not load the table of contents");
    }
  }

  private showMessage(text: string): void {
    this.el.createDiv({ cls: "minimal-pdf-outline-message", text });
  }

  private addEntries(items: OutlineItem[], parent: OutlineEntry | null): OutlineEntry[] {
    return items.map((item) => {
      const entry: OutlineEntry = { item, parent, children: [], position: null, rowEl: null };
      this.entries.push(entry);
      entry.children = this.addEntries(item.items, entry);
      return entry;
    });
  }

  private renderEntries(entries: OutlineEntry[], parentEl: HTMLElement): void {
    for (const entry of entries) {
      const itemEl = parentEl.createDiv({ cls: "tree-item" });
      const rowEl = itemEl.createDiv({ cls: "tree-item-self is-clickable" });
      entry.rowEl = rowEl;
      if (entry.children.length) this.addCollapseIcon(entry, itemEl, rowEl);
      rowEl.createDiv({ cls: "tree-item-inner", text: entry.item.title.trim() || "Untitled" });
      rowEl.addEventListener("click", () => void this.goTo(entry));
    }
  }

  /** Children are rendered the first time they're expanded, since outlines can be huge. */
  private addCollapseIcon(entry: OutlineEntry, itemEl: HTMLElement, rowEl: HTMLElement): void {
    rowEl.addClass("mod-collapsible");
    const iconEl = rowEl.createDiv({ cls: "tree-item-icon collapse-icon is-collapsed" });
    setIcon(iconEl, "right-triangle");
    let childrenEl: HTMLElement | null = null;
    iconEl.addEventListener("click", (evt) => {
      evt.stopPropagation();
      if (!childrenEl) {
        childrenEl = itemEl.createDiv({ cls: "tree-item-children" });
        childrenEl.hide();
        this.renderEntries(entry.children, childrenEl);
      }
      const expand = !childrenEl.isShown();
      childrenEl.toggle(expand);
      iconEl.toggleClass("is-collapsed", !expand);
      this.updateActive();
    });
  }

  private async goTo(entry: OutlineEntry): Promise<void> {
    const doc = this.doc;
    if (!doc) return;
    const { dest, url } = entry.item;
    if (url) {
      window.open(url);
      return;
    }
    const explicitDest = typeof dest === "string" ? await doc.getDestination(dest) : dest;
    const page = explicitDest && (await this.getPageNumber(doc, explicitDest));
    if (!page || this.doc !== doc) return;
    this.clicked = entry;
    this.updateActive();
    this.viewer.scrollPageIntoView({ pageNumber: page, destArray: explicitDest, ignoreDestinationZoom: true });
  }

  private async getPageNumber(doc: PDFDocumentProxy, dest: ExplicitDest): Promise<number | null> {
    const ref = dest[0];
    if (typeof ref === "number") return ref + 1;
    if (!ref) return null;
    try {
      return doc.cachedPageNumber(ref as PageRef) ?? (await doc.getPageIndex(ref as PageRef)) + 1;
    } catch {
      return null; // Broken bookmark.
    }
  }

  private async resolvePositions(doc: PDFDocumentProxy): Promise<void> {
    // One bulk lookup, instead of a worker round trip per named destination.
    const hasNamedDests = this.entries.some(({ item }) => typeof item.dest === "string");
    const namedDests = hasNamedDests ? await doc.getDestinations() : null;
    await Promise.all(
      this.entries.map(async (entry) => {
        const { dest } = entry.item;
        const explicitDest = typeof dest === "string" ? namedDests?.get(dest) : dest;
        const page = explicitDest && (await this.getPageNumber(doc, explicitDest));
        if (page) entry.position = { page, top: getDestTop(explicitDest) };
      }),
    );
  }

  /** The last entry, in outline order, that starts at or above the top of the view. */
  private findCurrentEntry(): OutlineEntry | null {
    const view = this.viewPosition;
    if (!view) return null;
    return (
      this.entries.findLast(({ position }) => {
        if (!position) return false;
        if (position.page !== view.page) return position.page < view.page;
        return position.top === Infinity || position.top >= view.top - TOP_TOLERANCE;
      }) ?? null
    );
  }

  private updateActive(): void {
    if (!this.isOpen) return;
    let entry = this.clicked ?? this.findCurrentEntry();
    // Inside a collapsed section, highlight the closest visible parent.
    while (entry && !entry.rowEl?.isShown()) entry = entry.parent;
    const rowEl = entry?.rowEl ?? null;
    if (rowEl === this.activeRow) return;
    this.activeRow?.removeClass("is-active");
    this.activeRow = rowEl;
    rowEl?.addClass("is-active");
    rowEl?.scrollIntoView({ block: "nearest" });
  }
}
