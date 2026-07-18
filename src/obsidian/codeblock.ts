import { MarkdownRenderChild } from "obsidian";
import type OrreryProPlugin from "../main";
import { renderOrrery } from "../orrery/render";
import type { OrreryHandle, OrreryNode } from "../orrery/types";
import { optionsFromSettings } from "../settings";
import {
  buildVaultGraph,
  type VaultGraphSnapshot,
} from "./graph-data";
import { openNoteInTab } from "./open-note";

/**
 * Embed the full-vault orrery in a note:
 *
 *     ```orrery-pro
 *     height: 420
 *     ```
 *
 * `height` is optional (default 360px, clamped to 80–4000). Color membership
 * always comes from the global Graph View; there are no separate tag or folder
 * parameters. `orrery-tags` remains a legacy alias so existing notes keep
 * rendering. MarkdownRenderChild tears down WebGL when the note closes.
 */
const CODEBLOCK_LANGUAGES = ["orrery-pro", "orrery-tags"] as const;

export function registerCodeblock(plugin: OrreryProPlugin): void {
  for (const language of CODEBLOCK_LANGUAGES) {
    plugin.registerMarkdownCodeBlockProcessor(
      language,
      async (source, el, ctx) => {
        const heightMatch = /^\s*height:\s*(\d+)\s*$/m.exec(source);
        const height = heightMatch
          ? Math.min(4000, Math.max(80, Number(heightMatch[1])))
          : 360;

        const mount = el.createDiv({ cls: "orrery-pro-embed" });
        mount.style.height = `${height}px`;
        mount.createDiv({
          cls: "orrery-pro-status",
          text: "Loading Graph View colors…",
        });

        let handle: OrreryHandle | null = null;
        let resizeObserver: ResizeObserver | null = null;
        let unloaded = false;
        const child = new MarkdownRenderChild(el);
        child.onunload = () => {
          unloaded = true;
          resizeObserver?.disconnect();
          handle?.destroy();
        };
        ctx.addChild(child);

        let snapshot: VaultGraphSnapshot;
        try {
          snapshot = await buildVaultGraph(plugin.app);
        } catch (error) {
          if (unloaded) return;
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

        if (unloaded) return;
        mount.empty();
        if (!snapshot.data.nodes.length) {
          mount.createDiv({
            cls: "orrery-pro-error",
            text: "No notes in this vault.",
          });
          return;
        }

        const options = {
          ...optionsFromSettings(plugin.settings, snapshot.colorForGroup),
          onNodeClick: (node: OrreryNode) => openNoteInTab(plugin, node.id),
          onGravityStrengthCommit: (strength: number) =>
            plugin.setGravityStrength(strength),
        };

        handle = renderOrrery(mount, snapshot.data, options);
        const sizeToBox = () =>
          handle?.resize(mount.clientWidth || 800, mount.clientHeight || height);
        sizeToBox();
        resizeObserver = new ResizeObserver(sizeToBox);
        resizeObserver.observe(mount);
      }
    );
  }
}
