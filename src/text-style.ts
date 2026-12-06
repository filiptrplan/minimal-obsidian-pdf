import { Menu } from "obsidian";
import { AnnotationEditorParamsType } from "pdfjs-dist";
import type { EventBus } from "pdfjs-dist/web/pdf_viewer.mjs";

/** Zotero's annotation colors, plus black. */
const COLORS: [name: string, hex: string][] = [
  ["Black", "#000000"],
  ["Yellow", "#ffd400"],
  ["Red", "#ff6666"],
  ["Green", "#5fb236"],
  ["Blue", "#2ea8e5"],
  ["Purple", "#a28ae5"],
  ["Magenta", "#e56eee"],
  ["Orange", "#f19837"],
  ["Gray", "#aaaaaa"],
];
const SIZES = [8, 10, 12, 14, 18, 24];

interface TextStyle {
  color: string;
  size: number;
}

type AddAction = (icon: string, title: string, callback: (evt: MouseEvent) => void) => HTMLElement;

/**
 * Header buttons for text color and size. They restyle the selected boxes,
 * or set the style of new boxes when none is selected.
 */
export class TextStyleControls {
  private newBoxStyle: TextStyle = { color: "#000000", size: 14 };
  private shownStyle: TextStyle = { ...this.newBoxStyle };
  private hasSelection = false;
  private colorButton: HTMLElement;
  private sizeButton: HTMLElement;

  constructor(addAction: AddAction, private eventBus: EventBus) {
    this.sizeButton = addAction("a-large-small", "Text size", () => this.openSizeMenu());
    this.sizeButton.addClass("minimal-pdf-size-button");
    this.colorButton = addAction("palette", "Text color", () => this.openColorMenu());
    this.colorButton.addClass("minimal-pdf-color-button");

    eventBus.on("editingstateschanged", ({ details }: { details: { hasSelectedEditor?: boolean } }) => {
      if (details.hasSelectedEditor === undefined) return;
      this.hasSelection = details.hasSelectedEditor;
      if (!this.hasSelection) this.show({ ...this.newBoxStyle });
    });
    // Reports the selected box's style.
    eventBus.on("annotationeditorparamschanged", ({ details }: { details: [number, unknown][] }) => {
      const style = { ...this.shownStyle };
      for (const [type, value] of details) {
        if (type === AnnotationEditorParamsType.FREETEXT_COLOR && typeof value === "string") style.color = value;
        if (type === AnnotationEditorParamsType.FREETEXT_SIZE && typeof value === "number") style.size = value;
      }
      this.show(style);
    });

    this.setVisible(false);
    this.show(this.shownStyle);
  }

  /** Shows the buttons in text mode, and makes new boxes use the chosen style. */
  setVisible(visible: boolean): void {
    this.colorButton.toggle(visible);
    this.sizeButton.toggle(visible);
    if (visible && !this.hasSelection) {
      this.dispatch(AnnotationEditorParamsType.FREETEXT_COLOR, this.newBoxStyle.color);
      this.dispatch(AnnotationEditorParamsType.FREETEXT_SIZE, this.newBoxStyle.size);
    }
  }

  private openColorMenu(): void {
    const menu = new Menu();
    for (const [name, hex] of COLORS) {
      menu.addItem((item) => {
        const title = createFragment((frag) => {
          frag.createSpan({ cls: "minimal-pdf-swatch" }).style.setProperty("--minimal-pdf-swatch", hex);
          frag.appendText(name);
        });
        item
          .setTitle(title)
          .setChecked(this.shownStyle.color.toLowerCase() === hex)
          .onClick(() => this.apply({ ...this.shownStyle, color: hex }, AnnotationEditorParamsType.FREETEXT_COLOR, hex));
      });
    }
    this.showMenuBelow(menu, this.colorButton);
  }

  private openSizeMenu(): void {
    const menu = new Menu();
    for (const size of SIZES) {
      menu.addItem((item) =>
        item
          .setTitle(`${size} pt`)
          .setChecked(this.shownStyle.size === size)
          .onClick(() => this.apply({ ...this.shownStyle, size }, AnnotationEditorParamsType.FREETEXT_SIZE, size)),
      );
    }
    this.showMenuBelow(menu, this.sizeButton);
  }

  private showMenuBelow(menu: Menu, button: HTMLElement): void {
    const rect = button.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.bottom });
  }

  private apply(style: TextStyle, type: number, value: string | number): void {
    if (!this.hasSelection) this.newBoxStyle = { ...style };
    this.show(style);
    this.dispatch(type, value);
  }

  private dispatch(type: number, value: string | number): void {
    this.eventBus.dispatch("switchannotationeditorparams", { source: this, type, value });
  }

  private show(style: TextStyle): void {
    this.shownStyle = style;
    this.colorButton.style.setProperty("--minimal-pdf-swatch", style.color);
    this.sizeButton.setText(String(style.size));
  }
}
