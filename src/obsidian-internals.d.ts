// Undocumented Obsidian internals.
import "obsidian";

declare module "obsidian" {
  interface ViewRegistry {
    typeByExtension: Record<string, string>;
    registerExtensions(extensions: string[], viewType: string): void;
    unregisterExtensions(extensions: string[]): void;
  }

  interface App {
    viewRegistry: ViewRegistry;
  }
}
