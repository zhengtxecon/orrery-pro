# Orrery Pro

Orrery Pro is an independent, open-source derivative of [c-miles/Orrery](https://github.com/c-miles/orrery). It renders an Obsidian vault as a 3D galaxy while using the global Graph View's color groups as its single source of truth.

## Graph View color synchronization

- Every global Graph View color-group query is evaluated with Obsidian's own Search query engine.
- Rules keep their Graph View order. If a note matches several rules, the first matching rule wins.
- Tag, property, path, content, negation, Boolean, and regex queries therefore behave like Graph View rather than a plugin-specific tag parser.
- Orrery uses each rule's exact Graph color. Notes that match no rule use the active theme's `--graph-node` color.
- Folder grouping, folder filtering, custom tag priority, and Orrery-specific color overrides are intentionally absent.
- The Graph View's main search/filter box is not copied, because it is commonly a temporary visibility filter rather than a durable color rule.

Edit colors, queries, and priority in the global Graph View. Orrery Pro checks for rule changes when its view regains focus. You can also run **Orrery Pro: Refresh colors from Graph View** or use **Refresh now** in plugin settings.

## Using it

Click the orbit icon in the left ribbon, or run **Orrery Pro: Open** from the command palette.

While it is open:

- Click the search icon in the view header, or run **Orrery Pro: Locate note by title**, then choose a fuzzy title match to fly the camera to that note. Duplicate titles show their folder path.
- Drag empty space to orbit the camera with damping and a short inertial tail.
- Scroll to zoom.
- Click a node to open that note in a new tab.
- Each connection blends its two endpoint colors from the global Graph View; hovering a node brightens the same gradient without flattening it.
- Planet size follows Core Graph's link-based square-root curve automatically; highly connected notes grow without a single extreme hub shrinking every other planet. **Overall node size** remains a global multiplier.
- Enable node dragging in settings to pull the surrounding 3D network through link springs and node repulsion. The canvas **引力** slider changes that response live from 0% (only the grabbed node moves) to 200% (strongest propagation); 100% preserves the default feel. The chosen value is saved when the slider is released.
- On release, the graph rebounds with damping and freezes again after it settles.
- Enable **Show performance stats** to display rolling interaction FPS and p50/p95 CPU timings for total physics, Charge, Links, Center, node synchronization, and edge rebuilding. It is off by default and does not claim GPU timing.
- Optional settings control rotation, bloom, node size, labels, the backdrop, and the initial camera framing.

You can embed the full-vault orrery in a note:

    ```orrery-pro
    height: 420
    ```

`height` is optional and defaults to 360 pixels. Embedded graphs use the same global Graph View colors; there are no separate `tag` or `folder` parameters. Existing `orrery-tags` code blocks remain supported as a compatibility alias.

## Compatibility

Obsidian's public plugin API does not expose the full Search query matcher used by Graph View, so Orrery Pro intentionally calls the same internal matcher as Core Graph. Version 1.0.0 is validated against Obsidian 1.12.7 and fails with an explicit message if that interface is unavailable; it never silently substitutes a partial query parser. This private-interface dependency is the current compatibility boundary, so GitHub releases are supported but community-directory submission is intentionally out of scope.

The core Search pane must have initialized a query object. In a fresh workspace, run any search once and then refresh Orrery Pro if prompted.

## Releases

Each release tag must exactly match `manifest.json`'s version and publishes production `main.js`, `manifest.json`, and `styles.css` as GitHub Release assets. Version 1.0.0 is release-ready but is not tagged or released until its GitHub Actions run is separately approved.

## Development

```bash
npm install
npm test
npm run build
```

The renderer under `src/orrery/` remains independent of Obsidian. The Obsidian adapter under `src/obsidian/` owns Graph View query integration.

## License

MIT. The original Orrery copyright notice is preserved in `LICENSE`.
