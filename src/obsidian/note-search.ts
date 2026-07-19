import {
  FuzzySuggestModal,
  renderResults,
  type App,
  type FuzzyMatch,
  type TFile,
} from "obsidian";

export class NoteTitleSuggestModal extends FuzzySuggestModal<TFile> {
  private readonly files: TFile[];
  private readonly choose: (file: TFile) => void;

  constructor(app: App, files: TFile[], choose: (file: TFile) => void) {
    super(app);
    this.files = [...files].sort(
      (a, b) =>
        a.basename.localeCompare(b.basename, undefined, { sensitivity: "base" }) ||
        a.path.localeCompare(b.path)
    );
    this.choose = choose;
    this.setPlaceholder("Search note title...");
    this.emptyStateText = "No matching notes.";
  }

  getItems(): TFile[] {
    return this.files;
  }

  getItemText(file: TFile): string {
    return file.basename;
  }

  renderSuggestion(match: FuzzyMatch<TFile>, el: HTMLElement): void {
    const title = el.createDiv({ cls: "suggestion-title" });
    renderResults(title, match.item.basename, match.match);
    if (match.item.parent && !match.item.parent.isRoot()) {
      el.createDiv({ cls: "suggestion-note", text: match.item.parent.path });
    }
  }

  onChooseItem(file: TFile): void {
    this.choose(file);
  }
}
