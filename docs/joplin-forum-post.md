# Joplin Forum 推广帖

- **版块 / Category:** Development → Plugins（https://discourse.joplinapp.org/c/development/plugins/19）
- **标题 / Title:** `[Plugin] 3D Codeblocks – view and embed GLB, glTF and STL models inline in your notes`
- **建议标签 / Suggested tags:** `plugins`, `3d`

> 以下为正文，复制时从 `Hi everyone,` 开始到末尾署名即可（正文使用英文，面向 Joplin 论坛的国际用户）。

---

Hi everyone,

I've just published **3D Codeblocks**, a new Joplin plugin for viewing 3D models directly inside your notes. It's inspired by the Obsidian plugin of the same name (https://github.com/johannes-kaindl/3d-codeblocks, not affiliated) and is built on three.js.

![3D Codeblocks demo — GLB, glTF and STL models rendered inline](https://raw.githubusercontent.com/Wzichen/joplin-plugin-3d-codeblocks/main/docs/demo.png)

## What it does

Attach a model to a note like any other file, then reference it from a `3d` code block:

```3d
file: :/0123456789abcdef0123456789abcdef
title: Ground floor
height: 420
view: iso
grid: true
```

The preview turns into an interactive 3D viewer. You can also put a glTF 2.0 JSON document inside a `gltf` code block for small, hand-written or self-contained models. The README contains a copy-paste example that needs no attachments at all, which is a quick way to try the viewer out.

## Features

- **Formats**: GLB (animations and perspective cameras), glTF (sibling `.bin` and texture files are matched among your Joplin attachments by title), STL (ASCII and binary, with a theme-aware default colour or your own hex colour). Meshopt compression is supported.
- **Controls**: orbit, zoom, pan, reset view, wireframe, ground grid, auto-rotate, animation play/pause with clip selection, and an expand button that fills the note pane (`Esc` to exit). Double-click resets the view.
- **`view:` presets**: `iso`, `front`, `back`, `left`, `right`, `top`, `bottom`, `azimuth,elevation,distance`, or `camera:<Name>` for a camera stored in the model file.
- **Light on resources**: rendering happens on demand (no continuous loop when nothing is moving), animations pause when scrolled out of view, and older viewers release their WebGL context once a configurable number of live views is reached. A dormant viewer can be restored with one click.
- **Commands**: **Insert model block** lets you pick an existing model attachment from a dialog; **Import model file…** uploads a local `.glb`/`.gltf`/`.stl` and inserts the block. When importing a `.gltf`, sibling `.bin` and texture files are embedded automatically so the result is one self-contained attachment.
- **Settings**: default height, default view, grid, auto-rotate, animation autoplay, STL colour, maximum file size, maximum live views, and an opt-in switch for remote `http(s)` resources.
- **Other details**: works with both the Markdown and Rich Text editors (the original block is preserved), and keeps models as ordinary Joplin attachments / resource links, so they sync with your notes.

## Installation

In Joplin: **Tools → Options → Plugins** → search for **3D Codeblocks** → **Install** → restart Joplin if prompted.

Manual install: download `io.github.three-d-codeblocks.joplin.jpl` from the GitHub release below and use **Install from file…** in the same Plugins screen.

- **Plugin page:** https://joplinapp.org/plugins/plugin/io.github.three-d-codeblocks.joplin/
- **GitHub (source, issues, releases):** https://github.com/Wzichen/joplin-plugin-3d-codeblocks
- **Latest `.jpl` download:** https://github.com/Wzichen/joplin-plugin-3d-codeblocks/releases/latest
- **npm:** https://www.npmjs.com/package/joplin-plugin-3d-codeblocks

## Requirements and limitations

- **Desktop only** (Joplin 3.0+), and the note preview needs WebGL. The manifest is marked desktop-only, so mobile users won't be offered the plugin.
- **No Draco compression** and **no KTX2/Basis textures** — the plugin shows a clear error message instead of failing silently. Meshopt compression and regular PNG/JPEG/WebP textures work.
- Orthographic cameras inside a glTF are not supported; the viewer falls back to the fitted view with a notice.
- Remote `http(s)` models or external URLs referenced by a `.gltf` are **disabled by default**. Keeping models as attachments is recommended for offline use; if you need remote resources, enable **Allow external resources** in the plugin settings.
- Scope: this is a viewer and embedding plugin, not an editor. Node editing, procedural shapes, shader blocks and AI model generation from the original Obsidian plugin are not included.

## Feedback

This is my first public Joplin plugin (v1.0.0), so bug reports and feature suggestions are very welcome — please open an issue on GitHub or reply here. If it helps your workflow, a star on GitHub is appreciated too. Thanks!

— Wzichen
