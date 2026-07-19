import { Notice, Plugin } from "obsidian";
import {
  type OrrerySettings,
  DEFAULT_SETTINGS,
  OrrerySettingTab,
  settingsFromData,
} from "./settings";
import { ORRERY_VIEW_TYPE, OrreryView } from "./obsidian/view";
import { registerCodeblock } from "./obsidian/codeblock";

export default class OrreryProPlugin extends Plugin {
  settings: OrrerySettings = DEFAULT_SETTINGS;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.addSettingTab(new OrrerySettingTab(this.app, this));

    this.registerView(ORRERY_VIEW_TYPE, (leaf) => new OrreryView(leaf, this));

    this.addRibbonIcon("orbit", "Open Orrery Pro", () => void this.activateView());
    this.addCommand({
      id: "open",
      name: "Open",
      callback: () => void this.activateView(),
    });
    this.addCommand({
      id: "locate-note",
      name: "Locate note by title",
      callback: () => void this.openNoteLocator(),
    });
    this.addCommand({
      id: "refresh-graph-colors",
      name: "Refresh colors from Graph View",
      callback: () => void this.refreshColorsWithNotice(),
    });

    registerCodeblock(this);
  }

  onunload(): void {
    // Obsidian tears down registered views/leaves automatically.
  }

  async activateView(): Promise<OrreryView | null> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(ORRERY_VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getLeaf(true);
      await leaf.setViewState({ type: ORRERY_VIEW_TYPE, active: true });
    }
    await workspace.revealLeaf(leaf);
    return leaf.view instanceof OrreryView ? leaf.view : null;
  }

  private async openNoteLocator(): Promise<void> {
    const view = await this.activateView();
    if (view) view.openNoteLocator();
  }

  async refreshOpenViews(): Promise<number> {
    const views = this.app.workspace
      .getLeavesOfType(ORRERY_VIEW_TYPE)
      .map((leaf) => leaf.view)
      .filter((view): view is OrreryView => view instanceof OrreryView);
    await Promise.all(views.map((view) => view.refreshFromGraph()));
    return views.length;
  }

  private async refreshColorsWithNotice(): Promise<void> {
    const count = await this.refreshOpenViews();
    new Notice(
      count
        ? `Refreshed Graph View colors in ${count} Orrery view${count === 1 ? "" : "s"}.`
        : "Open an Orrery Pro view, then run this command again."
    );
  }

  async loadSettings(): Promise<void> {
    const loaded = await this.loadData();
    this.settings = settingsFromData(loaded);

    // Remove settings from the retired folder/tag implementation once, while
    // preserving every current visual setting.
    if (
      loaded !== null &&
      typeof loaded === "object" &&
      ["showFilters", "colorBy", "excludeFolders", "colorOverrides"].some(
        (key) => key in (loaded as Record<string, unknown>)
      )
    ) {
      await this.saveData(this.settings);
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  async setGravityStrength(value: number): Promise<void> {
    this.settings.gravityStrength = Math.min(2, Math.max(0, value));
    await this.saveSettings();
  }
}
