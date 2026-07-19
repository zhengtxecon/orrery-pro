import { ItemView, Notice, type TFile, type WorkspaceLeaf } from "obsidian";
import type OrreryProPlugin from "../main";
import { renderOrrery } from "../orrery/render";
import type { OrreryHandle, OrreryNode } from "../orrery/types";
import { optionsFromSettings } from "../settings";
import { globalGraphColorGroupSignature } from "./graph-colors";
import {
  buildVaultGraph,
  type VaultGraphSnapshot,
} from "./graph-data";
import { openNoteInTab } from "./open-note";
import { NoteTitleSuggestModal } from "./note-search";

export const ORRERY_VIEW_TYPE = "orrery-pro-view";

export class OrreryView extends ItemView {
  plugin: OrreryProPlugin;
  private handle: OrreryHandle | null = null;
  private ro: ResizeObserver | null = null;
  private renderToken = 0;
  private isOpen = false;
  private lastDataSignature = "";
  private lastGraphGroupSignature = "";
  private lastNodeGroupSignature = "";
  private pendingFocus: { path: string; title: string } | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: OrreryProPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return ORRERY_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Orrery Pro";
  }

  getIcon(): string {
    return "orbit";
  }

  async onOpen(): Promise<void> {
    this.isOpen = true;
    this.addAction("search", "Locate note by title", () =>
      this.openNoteLocator()
    );
    await this.render();

    // The link index resolves asynchronously after launch. Rebuild only if the
    // resulting graph or color assignments changed, so ordinary resolve events
    // do not reset the camera.
    this.registerEvent(
      this.plugin.app.metadataCache.on("resolved", () => {
        void this.refreshIfDataChanged();
      })
    );

    // Graph settings expose no public change event. Comparing their lightweight
    // signature when this view regains focus gives deterministic synchronization
    // without polling.
    this.registerEvent(
      this.plugin.app.workspace.on("active-leaf-change", (leaf) => {
        if (leaf?.view === this) void this.refreshIfGraphRulesChanged();
      })
    );
  }

  async onClose(): Promise<void> {
    this.isOpen = false;
    this.pendingFocus = null;
    this.renderToken += 1;
    this.teardown();
  }

  openNoteLocator(): void {
    const files = this.plugin.app.vault.getMarkdownFiles();
    if (!files.length) {
      new Notice("No notes in this vault.");
      return;
    }
    new NoteTitleSuggestModal(this.app, files, (file) =>
      this.locateNote(file)
    ).open();
  }

  private locateNote(file: TFile): void {
    if (!this.handle) {
      this.pendingFocus = { path: file.path, title: file.basename };
      return;
    }
    this.finishLocate(file.path, file.basename);
  }

  private finishLocate(path: string, title: string): void {
    if (this.handle?.focusNode(path)) {
      new Notice(`Located “${title}”.`);
    } else {
      new Notice(`Could not locate “${title}” in Orrery Pro.`);
    }
  }

  async refreshFromGraph(): Promise<void> {
    if (!this.isOpen) return;
    await this.render();
  }

  private teardown(): void {
    this.ro?.disconnect();
    this.ro = null;
    this.handle?.destroy();
    this.handle = null;
  }

  private async refreshIfGraphRulesChanged(): Promise<void> {
    if (!this.isOpen) return;
    try {
      if (
        globalGraphColorGroupSignature(this.plugin.app) !==
        this.lastGraphGroupSignature
      ) {
        await this.render();
        return;
      }
      // The rules can stay unchanged while an edited note starts or stops
      // matching one of them. Re-evaluate on focus, but preserve the current
      // camera unless links or assignments actually changed.
      await this.refreshIfDataChanged();
    } catch {
      // render() surfaces the actionable compatibility error in the view.
      await this.render();
    }
  }

  private async refreshIfDataChanged(): Promise<void> {
    if (!this.isOpen) return;
    let snapshot: VaultGraphSnapshot;
    try {
      snapshot = await buildVaultGraph(this.plugin.app);
    } catch (error) {
      console.error("[Orrery Pro] Could not refresh Graph View colors", error);
      return;
    }

    if (!this.isOpen) return;

    if (
      snapshot.dataSignature === this.lastDataSignature &&
      snapshot.graphGroupSignature === this.lastGraphGroupSignature &&
      snapshot.nodeGroupSignature === this.lastNodeGroupSignature
    ) {
      return;
    }
    await this.render(snapshot);
  }

  private async render(prebuilt?: VaultGraphSnapshot): Promise<void> {
    if (!this.isOpen) return;
    const token = ++this.renderToken;
    this.teardown();

    const root = this.contentEl;
    root.empty();
    root.addClass("orrery-pro-root");
    const mount = root.createDiv({ cls: "orrery-pro-canvas" });
    mount.createDiv({
      cls: "orrery-pro-status",
      text: "Loading Graph View colors…",
    });

    let snapshot: VaultGraphSnapshot;
    try {
      snapshot = prebuilt ?? (await buildVaultGraph(this.plugin.app));
    } catch (error) {
      if (token !== this.renderToken) return;
      console.error("[Orrery Pro] Could not load Graph View colors", error);
      mount.empty();
      mount.createDiv({
        cls: "orrery-pro-error",
        text: `Could not sync Graph View colors. ${
          error instanceof Error ? error.message : String(error)
        }`,
      });
      return;
    }

    if (token !== this.renderToken) return;
    mount.empty();
    this.lastDataSignature = snapshot.dataSignature;
    this.lastGraphGroupSignature = snapshot.graphGroupSignature;
    this.lastNodeGroupSignature = snapshot.nodeGroupSignature;

    if (!snapshot.data.nodes.length) {
      mount.createDiv({ cls: "orrery-pro-error", text: "No notes in this vault." });
      return;
    }

    const options = {
      ...optionsFromSettings(
        this.plugin.settings,
        snapshot.colorForGroup
      ),
      onNodeClick: (node: OrreryNode) => openNoteInTab(this.plugin, node.id),
      onGravityStrengthCommit: (strength: number) =>
        this.plugin.setGravityStrength(strength),
    };

    this.handle = renderOrrery(mount, snapshot.data, options);
    if (this.pendingFocus) {
      const pending = this.pendingFocus;
      this.pendingFocus = null;
      this.finishLocate(pending.path, pending.title);
    }
    this.attachResize(mount);
  }

  private attachResize(mount: HTMLElement): void {
    const apply = () => this.handle?.resize(mount.clientWidth, mount.clientHeight);
    apply();
    this.ro = new ResizeObserver(apply);
    this.ro.observe(mount);
  }
}
