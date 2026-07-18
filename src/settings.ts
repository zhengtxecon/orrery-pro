import { Notice, PluginSettingTab, Setting, type App } from "obsidian";
import type OrreryProPlugin from "./main";
import type { OrreryOptions } from "./orrery/types";

export interface OrrerySettings {
  rotateSpeed: number;
  /** Multiplier for the force response while a node is dragged (0-2). */
  gravityStrength: number;
  bloomStrength: number;
  nodeScale: number;
  initialZoom: number;
  background: string;
  showNebula: boolean;
  showStarfield: boolean;
  showHaze: boolean;
  /** Allow grabbing a node to reposition it (pin-and-move). Off by default. */
  enableDrag: boolean;
  /** Show note-title labels on each node. Off by default. */
  showLabels: boolean;
  /** Show rolling interaction CPU timings and FPS. Off by default. */
  showPerformanceStats: boolean;
}

export const DEFAULT_SETTINGS: OrrerySettings = {
  rotateSpeed: 0.45,
  gravityStrength: 1,
  bloomStrength: 1.1,
  nodeScale: 1,
  initialZoom: 1,
  background: "#000006",
  showNebula: true,
  showStarfield: true,
  showHaze: true,
  enableDrag: false,
  showLabels: false,
  showPerformanceStats: false,
};

// Pick only current settings so legacy folder/tag configuration is removed
// instead of being written back to data.json on the next save.
export function settingsFromData(value: unknown): OrrerySettings {
  const data =
    value !== null && typeof value === "object"
      ? (value as Partial<OrrerySettings>)
      : {};
  const numberOr = (candidate: unknown, fallback: number) =>
    typeof candidate === "number" && Number.isFinite(candidate)
      ? candidate
      : fallback;
  const booleanOr = (candidate: unknown, fallback: boolean) =>
    typeof candidate === "boolean" ? candidate : fallback;
  const clamp = (value: number, min: number, max: number) =>
    Math.min(max, Math.max(min, value));

  return {
    rotateSpeed: numberOr(data.rotateSpeed, DEFAULT_SETTINGS.rotateSpeed),
    gravityStrength: clamp(
      numberOr(data.gravityStrength, DEFAULT_SETTINGS.gravityStrength),
      0,
      2
    ),
    bloomStrength: numberOr(
      data.bloomStrength,
      DEFAULT_SETTINGS.bloomStrength
    ),
    nodeScale: numberOr(data.nodeScale, DEFAULT_SETTINGS.nodeScale),
    initialZoom: numberOr(data.initialZoom, DEFAULT_SETTINGS.initialZoom),
    background:
      typeof data.background === "string"
        ? data.background
        : DEFAULT_SETTINGS.background,
    showNebula: booleanOr(data.showNebula, DEFAULT_SETTINGS.showNebula),
    showStarfield: booleanOr(
      data.showStarfield,
      DEFAULT_SETTINGS.showStarfield
    ),
    showHaze: booleanOr(data.showHaze, DEFAULT_SETTINGS.showHaze),
    enableDrag: booleanOr(data.enableDrag, DEFAULT_SETTINGS.enableDrag),
    showLabels: booleanOr(data.showLabels, DEFAULT_SETTINGS.showLabels),
    showPerformanceStats: booleanOr(
      data.showPerformanceStats,
      DEFAULT_SETTINGS.showPerformanceStats
    ),
  };
}

// Translate stored visual settings into renderer options. Graph View supplies
// the color resolver; the view/codeblock supplies click behavior.
export function optionsFromSettings(
  settings: OrrerySettings,
  colorForGroup: (group: string) => string
): OrreryOptions {
  return {
    colorForGroup,
    rotateSpeed: settings.rotateSpeed,
    gravityStrength: settings.gravityStrength,
    bloomStrength: settings.bloomStrength,
    nodeScale: settings.nodeScale,
    initialZoom: settings.initialZoom,
    background: settings.background,
    showNebula: settings.showNebula,
    showStarfield: settings.showStarfield,
    showHaze: settings.showHaze,
    enableDrag: settings.enableDrag,
    showLabels: settings.showLabels,
    showPerformanceStats: settings.showPerformanceStats,
  };
}

export class OrrerySettingTab extends PluginSettingTab {
  plugin: OrreryProPlugin;

  constructor(app: App, plugin: OrreryProPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Node colors")
      .setDesc(
        "Synced from global Graph View color groups. Their top-to-bottom order sets priority; the first matching search query wins."
      )
      .addButton((button) =>
        button.setButtonText("Refresh now").onClick(async () => {
          const count = await this.plugin.refreshOpenViews();
          new Notice(
            count
              ? `Refreshed Graph View colors in ${count} Orrery view${count === 1 ? "" : "s"}.`
              : "Open an Orrery Pro view, then refresh again."
          );
        })
      );

    new Setting(containerEl)
      .setName("Allow node dragging")
      .setDesc(
        "Grab a node to pull the surrounding 3D graph through link springs and node repulsion. Release it to let the layout rebound and settle; empty-space dragging still orbits the camera. Off by default."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableDrag)
          .onChange(async (value) => {
            this.plugin.settings.enableDrag = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Show node labels")
      .setDesc(
        "Show each note's title on its node. Off by default because large vaults become busier and heavier."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showLabels)
          .onChange(async (value) => {
            this.plugin.settings.showLabels = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Show performance stats")
      .setDesc(
        "Show rolling interaction FPS and p50/p95 CPU time for total physics, charge, links, center force, node synchronization, and edge rebuilding. Off by default."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showPerformanceStats)
          .onChange(async (value) => {
            this.plugin.settings.showPerformanceStats = value;
            await this.plugin.saveSettings();
            await this.plugin.refreshOpenViews();
          })
      );

    new Setting(containerEl)
      .setName("Rotation speed")
      .setDesc("Auto-rotate speed. 0 stops rotation.")
      .addSlider((slider) =>
        slider
          .setLimits(0, 2, 0.05)
          .setValue(this.plugin.settings.rotateSpeed)
          .onChange(async (value) => {
            this.plugin.settings.rotateSpeed = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Bloom strength")
      .setDesc("Glow intensity on the bright node cores.")
      .addSlider((slider) =>
        slider
          .setLimits(0, 3, 0.1)
          .setValue(this.plugin.settings.bloomStrength)
          .onChange(async (value) => {
            this.plugin.settings.bloomStrength = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Overall node size")
      .setDesc(
        "Global multiplier after Graph View-style automatic sizing by link count."
      )
      .addSlider((slider) =>
        slider
          .setLimits(0.3, 3, 0.1)
          .setValue(this.plugin.settings.nodeScale)
          .onChange(async (value) => {
            this.plugin.settings.nodeScale = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Initial zoom")
      .setDesc(
        "Camera framing on open. Below 1 pulls back; above 1 starts closer. You can still scroll to zoom."
      )
      .addSlider((slider) =>
        slider
          .setLimits(0.3, 2.5, 0.1)
          .setValue(this.plugin.settings.initialZoom)
          .onChange(async (value) => {
            this.plugin.settings.initialZoom = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Background color")
      .setDesc("CSS color behind the graph.")
      .addText((text) =>
        text.setValue(this.plugin.settings.background).onChange(async (value) => {
          const color = value.trim();
          if (!color) {
            this.plugin.settings.background = DEFAULT_SETTINGS.background;
          } else if (CSS.supports("color", color)) {
            this.plugin.settings.background = color;
          } else {
            return;
          }
          await this.plugin.saveSettings();
        })
      );

    const toggles: [
      "showNebula" | "showStarfield" | "showHaze",
      string,
    ][] = [
      ["showNebula", "Nebula backdrop"],
      ["showStarfield", "Starfield"],
      ["showHaze", "Core haze"],
    ];
    for (const [key, name] of toggles) {
      new Setting(containerEl).setName(name).addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings[key])
          .onChange(async (value) => {
            this.plugin.settings[key] = value;
            await this.plugin.saveSettings();
          })
      );
    }

    containerEl.createEl("p", {
      text: "Change colors, search rules, and their priority in the global Graph View. Orrery Pro checks for rule changes whenever its view regains focus.",
      cls: "orrery-pro-settings-note",
    });
  }
}
