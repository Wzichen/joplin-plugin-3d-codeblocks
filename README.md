# 3D Codeblocks for Joplin

View and embed **GLB, glTF, STL, OBJ, PLY and 3MF** models directly inside your Joplin notes with **three.js** — orbit, zoom, pan, switch views, toggle wireframe or a ground grid, play glTF/GLB animations, and export the original attachment again without leaving the note. Inspired by the Obsidian plugin [3D Codeblocks](https://github.com/johannes-kaindl/3d-codeblocks) (unrelated, independent implementation).

**[Joplin Plugin Store](https://joplinapp.org/plugins/plugin/io.github.three-d-codeblocks.joplin/)** · **[GitHub](https://github.com/Wzichen/joplin-plugin-3d-codeblocks)** · **[Download `.jpl`](https://github.com/Wzichen/joplin-plugin-3d-codeblocks/releases/latest)** · **[Forum thread](https://discourse.joplinapp.org/t/plugin-3d-codeblocks-view-and-embed-glb-gltf-and-stl-models-inline-in-your-notes/52091)**

Models are ordinary Joplin attachments (`:/resourceId`), so they sync and back up with your notes.

![GLB, glTF and STL models rendered inline in Joplin](https://raw.githubusercontent.com/Wzichen/joplin-plugin-3d-codeblocks/main/docs/demo.png)
*Left to right: metallic GLB with ground grid, textured glTF with external `.bin` + PNG, and STL with a custom colour.*

![OBJ with MTL texture, ASCII/binary PLY, PLY point cloud and 3MF](https://raw.githubusercontent.com/Wzichen/joplin-plugin-3d-codeblocks/main/docs/v11-formats.png)
*Additional formats: OBJ + MTL/texture, ASCII and binary PLY, PLY point clouds, and 3MF.*

<details>
<summary>More screenshots: dark theme, animation controls, warnings and error states</summary>

![Dark theme adaptive STL rendering](https://raw.githubusercontent.com/Wzichen/joplin-plugin-3d-codeblocks/main/docs/dark-theme.png)

![Multiple formats, inline glTF, notices and error overlays](https://raw.githubusercontent.com/Wzichen/joplin-plugin-3d-codeblocks/main/docs/functional.png)

</details>

**Platform:** Joplin Desktop 3.0+ (tested on 3.7), WebGL required. Marked desktop-only in the manifest.

---

## Features

- **Two code blocks**: `3d` references a Joplin model attachment; `gltf` embeds a glTF 2.0 JSON document directly in a note (base64 data URIs work, so a model can be completely self-contained).
- **Formats**: `.glb` (materials, animations, named perspective cameras), `.gltf` (resolves sibling `.bin` buffers and image textures among your Joplin attachments by title), `.stl` (ASCII and binary), `.obj` (with `.mtl` materials and textures from attachments), `.ply` (ASCII/binary meshes and point clouds), `.3mf` (including embedded textures). Untextured STL/OBJ/PLY use a theme-aware default colour or `color:`. Meshopt compression is supported.
- **Export the original file**: click the download button in any viewer and choose a folder to save the exact Joplin attachment bytes, or run `3D Codeblocks: Export model file…` to export by resource ID / attachment selection. Files are written directly by the plugin (no `blob:` browser download), so the result is byte-identical to the original.
- **Interactive viewer**: orbit, zoom, pan, double-click to reset, plus a toolbar for reset view, wireframe, ground grid, auto-rotate, animation play/pause (with clip selector), and expand to fill the note pane (`Esc` to exit).
- **Studio lighting**: PMREM environment reflections so metallic PBR glTF materials render properly instead of appearing black.
- **Light on resources**: renders only on demand (no continuous loop while idle), pauses animations when scrolled out of view, and releases older WebGL contexts when the live-view limit is reached; dormant views reload with one click.
- **Safe with the Rich Text Editor**: original Markdown is preserved using Joplin's `joplin-editable` / `joplin-source` markup.
- **Three command-palette commands**:
  - `3D Codeblocks: Insert model block` — choose an attached model from a dialog to insert a configured `3d` block at the cursor.
  - `3D Codeblocks: Import model file…` — upload a local `.glb` / `.gltf` / `.stl` / `.obj` / `.ply` / `.3mf` as a Joplin attachment and insert a `3d` block. For `.gltf`, sibling `.bin` and texture files are embedded as data URIs into one self-contained attachment (paths outside the model's folder are refused).
  - `3D Codeblocks: Export model file…` — save a model attachment (or a pasted 32-character resource ID) to a local folder as the original, unmodified file.

## Installation

1. In Joplin: **Tools → Options → Plugins** (or **Settings → Plugins**).
2. Search for **3D Codeblocks**, click **Install**, and restart Joplin if prompted.

Manual install: download `io.github.three-d-codeblocks.joplin.jpl` from the [latest GitHub Release](https://github.com/Wzichen/joplin-plugin-3d-codeblocks/releases/latest), then use **Install from file…** in the same screen.

## Quick start

**1. Attach the model.** Drag a `.glb`, `.gltf`, `.stl`, `.obj`, `.ply` or `.3mf` file into your note — Joplin inserts a Markdown resource link such as `[model.glb](:/0123456789abcdef0123456789abcdef)`.

Alternatively, open **Tools → Command palette…** in Joplin (the same kind of command palette as Obsidian's `Ctrl+P`) and run **3D Codeblocks: Import model file…**: the plugin uploads the local file and inserts a ready-to-use `3d` code block directly (not a plain resource link).

> For a `.gltf` with external `.bin` or textures, **Import model file…** is recommended because it embeds those files automatically. For `.gltf`/`.obj` that keep external references, attach the `.bin`, `.mtl` and image files as Joplin resources too — the viewer resolves them by attachment title.

**2. Add a `3d` code block** using the resource ID (replace the placeholder with your own ID):

````markdown
```3d
file: :/0123456789abcdef0123456789abcdef
title: Ground floor
height: 420
view: iso
grid: true
```
````

A Joplin Markdown link, an attachment filename, or a single bare line is also accepted:

````markdown
```3d
[model.glb](:/0123456789abcdef0123456789abcdef)
```

```3d
model.glb
height: 300
```
````

| Key | Required | Default | Meaning |
|---|---|---|---|
| `file` (`src`) | Yes | — | `:/id`, `joplin://id`, bare 32-char resource ID, Markdown link, or attachment title/filename (most recently updated wins on duplicates, with a notice). |
| `title` | No | Link label or `3D model` | Caption shown in the viewer header. |
| `height` | No | Setting (`400`) | Viewer height in px (`80`–`4000`). |
| `view` | No | Setting (`iso`) | `iso`, `front`, `back`, `left`, `right`, `top`, `bottom`; `azimuth,elevation,distance` (e.g. `45,30,1.2`, elevation `-89`..`89`, distance `> 0`); or `camera:<Name>` for a perspective camera in the model. |
| `color` | No | Theme-aware blue | Hex colour for **STL / untextured OBJ / untextured PLY** materials (`#rgb` or `#rrggbb`); glTF/GLB and textured files use their own materials. |
| `grid` | No | Setting (`false`) | Show a ground reference grid. |
| `wireframe` | No | `false` | Start in wireframe mode. |
| `autorotate` (`auto-rotate`) | No | Setting (`false`) | Rotate the model continuously. |
| `animation` (`autoplay`) | No | Setting (`true`) | Auto-play glTF/GLB animations. |

Comments starting with `#` and blank lines are ignored; unknown keys never break the block — they appear as a notice below the viewer. Invalid configurations show an error card while keeping the original source recoverable.

**3. Or paste a `gltf` block** with glTF 2.0 JSON — no attachment needed for a self-contained model. Example (a small coloured pyramid; click to expand):

<details>
<summary>Copy-paste self-contained glTF example</summary>

```gltf
{"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"name":"Pyramid","mesh":0}],"meshes":[{"primitives":[{"attributes":{"POSITION":0,"NORMAL":1,"COLOR_0":2}}]}],"accessors":[{"bufferView":0,"componentType":5126,"count":12,"type":"VEC3","min":[-0.866025,-0.866025,-0.866025],"max":[0.866025,0.866025,0.866025]},{"bufferView":1,"componentType":5126,"count":12,"type":"VEC3"},{"bufferView":2,"componentType":5126,"count":12,"type":"VEC4"}],"bufferViews":[{"buffer":0,"byteOffset":0,"byteLength":144},{"buffer":0,"byteOffset":144,"byteLength":144},{"buffer":0,"byteOffset":288,"byteLength":192}],"buffers":[{"byteLength":480,"uri":"data:application/octet-stream;base64,17Ndv9ezXb/Xs10/17NdP9ezXT/Xs10/17Ndv9ezXT/Xs10/17Ndv9ezXT/Xs12/17NdP9ezXb/Xs12/17Ndv9ezXT/Xs12/17NdP9ezXT/Xs10/17Ndv9ezXb/Xs12/17Ndv9ezXT/Xs10/17Ndv9ezXb/Xs10/17Ndv9ezXb/Xs12/17Ndv9ezXb/Xs10/17Ndv9ezXT/Xs12/Os0TvzrNEz86zRM/Os0TvzrNEz86zRM/Os0TvzrNEz86zRM/Os0TPzrNEz86zRO/Os0TPzrNEz86zRO/Os0TPzrNEz86zRO/Os0TPzrNE786zRM/Os0TPzrNE786zRM/Os0TPzrNE786zRM/Os0TvzrNE786zRO/Os0TvzrNE786zRO/Os0TvzrNE786zRO/mpmZPmZmJj8AAIA/AACAP5qZmT5mZiY/AACAPwAAgD+amZk+ZmYmPwAAgD8AAIA/AACAP1K4Hj+PwnU+AACAPwAAgD9SuB4/j8J1PgAAgD8AAIA/UrgeP4/CdT4AAIA/j8J1PoXrUT+amRk/AACAP4/CdT6F61E/mpkZPwAAgD+PwnU+hetRP5qZGT8AAIA/MzNzP+xRuD4fhes+AACAPzMzcz/sUbg+H4XrPgAAgD8zM3M/7FG4Ph+F6z4AAIA/"}]}
```

</details>

## Controls

| Action | Control |
|---|---|
| Orbit | Left mouse drag |
| Zoom | Mouse wheel |
| Pan | Right mouse drag |
| Reset to configured `view:` | Double-click the model, or the reset button |
| Download original attachment | Download button (top toolbar, file-backed blocks only) — opens a folder picker and writes the original bytes |
| Expand / exit | Expand button / `Esc` |
| Animation clip | Drop-down at the bottom right (multi-track models) |

The header shows the title and format badge (`GLB` / `GLTF` / `STL` / `OBJ` / `PLY` / `3MF`); the bottom right shows file size and triangle count (or point count for PLY point clouds).

## Settings (**Tools → Options → 3D Codeblocks**)

| Setting | Default | Description |
|---|---|---|
| Default viewer height (px) | `400` | Height when `height:` is omitted (`80`–`2000`). |
| Default camera view | `iso` | Initial view when `view:` is omitted. |
| Show ground grid by default | Off | Default value for `grid:`. |
| Auto-rotate models by default | Off | Default value for `autorotate:`. |
| Play glTF/GLB animations on load | On | Default value for `animation:`. |
| Default STL color (hex, optional) | Empty | Default colour for STL and untextured OBJ/PLY (e.g. `#4f8cff`); empty = theme-aware blue. |
| Maximum model size (MB) | `80` | Refuse resources larger than this before reading (`1`–`512`). |
| Allow external resources (http/https) | Off | Advanced: allow `http(s)` model URLs and external `.bin`/textures referenced by `.gltf`. |
| Maximum live 3D views | `6` | Advanced: cap on active WebGL viewers (`1`–`12`); older ones become dormant. |

## Limitations

- **Desktop only**; the note preview needs WebGL.
- **Draco** mesh compression and **KTX2/Basis** textures are not bundled — the viewer shows a clear message instead of a blank canvas. Re-export without Draco (Meshopt works) and use PNG/JPEG/WebP textures.
- `view: camera:<Name>` supports perspective cameras only; an orthographic or missing camera falls back to the fitted view with a notice.
- Remote `http(s)` resources are off by default. Keeping models as Joplin attachments is recommended for offline use and sync.
- This is a viewer/embedding plugin: node editing, procedural shape DSLs, shader blocks and AI model generation are not included.

## Feedback & roadmap

Bug reports, format requests and ideas are welcome on [GitHub Issues](https://github.com/Wzichen/joplin-plugin-3d-codeblocks/issues) or in the [Joplin Forum thread](https://discourse.joplinapp.org/t/plugin-3d-codeblocks-view-and-embed-glb-gltf-and-stl-models-inline-in-your-notes/52091). Planned improvements include saving a camera angle back into the code block, exporting a PNG snapshot, drag-and-drop insertion, and measurement tools.

---

## 中文说明

在 Joplin 笔记中直接用 **three.js** 查看和嵌入 **GLB、glTF、STL、OBJ、PLY、3MF** 三维模型，灵感来自 Obsidian 生态的 [3D Codeblocks](https://github.com/johannes-kaindl/3d-codeblocks) 插件（独立实现，与原插件无关联）。

模型作为普通 Joplin 附件（`:/资源ID`）保存，随笔记一起同步与备份；无需离开笔记即可旋转、缩放、平移、切换视角、开关线框/网格、播放 glTF/GLB 动画，以及把原文件重新导出到本地。

已在 **Joplin 官方插件商店** 上架：打开 **工具 → 选项 → 插件**，搜索 **3D Codeblocks** 点击安装即可；也可以从 [GitHub Release](https://github.com/Wzichen/joplin-plugin-3d-codeblocks/releases/latest) 下载 `.jpl` 后使用 **从文件安装插件**。

**平台**：仅 Joplin 桌面端 3.0+（已在 3.7 验证，需 WebGL 支持）。

### 功能特点

- **两种代码块**：`3d` 引用 Joplin 模型附件；`gltf` 直接在笔记中写 glTF 2.0 JSON（支持 base64 内嵌，可完全自包含）。
- **格式**：`.glb`（材质、动画与命名透视相机）、`.gltf`（按附件标题自动匹配同库中的 `.bin` 缓冲与贴图）、`.stl`（ASCII 与二进制）、`.obj`（支持同库 `.mtl` 材质与贴图）、`.ply`（ASCII/二进制网格与点云）、`.3mf`（含内嵌贴图）；STL、无贴图 OBJ/PLY 使用主题自适应或 `color:` 指定的颜色；支持 Meshopt 压缩。
- **导出原文件**：在查看器工具栏点下载按钮，选择目标文件夹后即可按资源 ID 保存 Joplin 附件的**原始字节**；也可以使用命令 `3D Codeblocks: Export model file…` 按附件或粘贴的 32 位资源 ID 导出。文件由插件主进程直接写盘（不经过浏览器 `blob:` 下载，避免 Joplin 隔离预览窗格把 blob 链接当作外部协议打开），不重新编码，与原附件逐字节一致。
- **交互查看器**：轨道旋转、缩放、平移、双击复位；工具栏提供复位视角、线框、地面网格、自动旋转、动画播放/暂停与片段选择、下载原文件、放大到整个窗格（`Esc` 退出）。
- **工作室光照**：基于 PMREM 的环境反射，让金属质感 PBR 材质正常显示而不会发黑。
- **按需渲染、省资源**：静止时不持续渲染，滚出视口自动暂停动画；超出活跃视图上限时释放旧 WebGL 上下文，休眠视图可一键恢复。
- **富文本编辑器安全**：通过 `joplin-editable` / `joplin-source` 保留原始 Markdown 代码块。
- **三个命令**（通过 **工具 → 命令面板** 运行，与 Obsidian 的命令面板用法相同）：`3D Codeblocks: Insert model block`（从附件列表选择并插入代码块）、`3D Codeblocks: Import model file…`（上传本地模型为附件并插入代码块；导入 `.gltf` 时自动把同目录 `.bin`/贴图内嵌为单个自包含附件，拒绝越界路径）、`3D Codeblocks: Export model file…`（按资源 ID 导出原文件到文件夹）。

### 快速上手

1. 把 `.glb` / `.gltf` / `.stl` / `.obj` / `.ply` / `.3mf` 文件拖入笔记，**Joplin** 会插入 Markdown 资源链接 `[model.glb](:/0123456789abcdef0123456789abcdef)`。

   或者打开 **工具 → 命令面板（Command palette…）** 运行 **3D Codeblocks: Import model file…**：由**插件**上传本地文件并直接插入 `3d` 代码块（而不是普通资源链接）。

   > `.gltf` 若引用外部 `.bin`/贴图，推荐用 **Import model file…** 自动内嵌；或在 Joplin 中把 `.bin`、`.mtl`、图片一并作为附件添加，查看器会按附件标题查找。
2. 把其中的资源 ID 填入 `3d` 代码块（下方为占位 ID，请换成你自己的）：

````markdown
```3d
file: :/0123456789abcdef0123456789abcdef
title: 机械臂模型
height: 420
view: iso
grid: true
```
````

也支持直接写 Joplin 的 Markdown 链接、附件文件名，或只写一行路径（无键名时视为 `file:`）：

````markdown
```3d
[model.glb](:/0123456789abcdef0123456789abcdef)
```

```3d
model.glb
height: 300
```
````

#### `3d` 代码块参数

| 键名 | 必填 | 默认值 | 说明 |
|---|---|---|---|
| `file` / `src` | 是 | — | `:/资源ID`（推荐）、`joplin://id`、裸 32 位 ID、Markdown 链接、附件标题或文件名（重名时取最近更新的并提示） |
| `title` | 否 | 链接文字或 `3D model` | 查看器左上角标题 |
| `height` | 否 | 设置项（400） | 查看器高度，`80`–`4000` 像素 |
| `view` | 否 | 设置项（`iso`） | `iso`、`front`、`back`、`left`、`right`、`top`、`bottom`；或 `方位角,仰角,距离倍数`（如 `45,30,1.2`，仰角 `-89`~`89`，距离 `>0`）；或 `camera:<相机名>`（模型内透视相机） |
| `color` | 否 | 主题自适应蓝 | **STL / 无贴图 OBJ / 无贴图 PLY** 的材质颜色（`#rgb`、`#rrggbb`）；glTF/GLB 与带贴图文件使用自身材质 |
| `grid` | 否 | 设置项 | 是否显示地面参考网格 |
| `wireframe` | 否 | `false` | 初始是否以线框显示 |
| `autorotate` / `auto-rotate` | 否 | 设置项 | 是否自动旋转 |
| `animation` / `autoplay` | 否 | 设置项（`true`） | glTF/GLB 动画是否自动播放 |

以 `#` 开头的行和空行会被忽略；未知键名不会使整个代码块失效，而是在模型下方显示提示；配置错误时显示错误卡片，原文不会丢失。

3. **内嵌 glTF**：把 glTF 2.0 JSON 写进 ```` ```gltf ```` 代码块即可，上方英文区折叠块中提供了一个**无需任何附件、可直接复制粘贴**的彩色四面体示例。

### 操作方式

- **左键拖拽**：轨道旋转；**滚轮**：缩放；**右键拖拽**：平移；**双击模型**：恢复代码块设定的初始视角。
- **顶部工具栏**：复位视角、线框、地面网格、自动旋转、播放/暂停动画（多片段时右下角下拉选择）、下载原文件、放大到整个窗格（`Esc` 或再次点击退出）。
- **状态显示**：标题旁显示格式徽标（GLB / GLTF / STL / OBJ / PLY / 3MF），右下角显示文件大小与三角形数量（PLY 点云显示点数）。

### 设置项（工具 → 选项 → 3D Codeblocks）

| 设置 | 默认值 | 说明 |
|---|---|---|
| Default viewer height (px) | 400 | 未写 `height:` 时的默认高度（`80`–`2000`） |
| Default camera view | `iso` | 未写 `view:` 时的默认视角 |
| Show ground grid by default | 关闭 | `grid:` 的默认值 |
| Auto-rotate models by default | 关闭 | `autorotate:` 的默认值 |
| Play glTF/GLB animations on load | 开启 | `animation:` 的默认值；滚动出视图会自动暂停 |
| Default STL color (hex, optional) | 空 | STL 及无贴图 OBJ/PLY 的默认颜色（如 `#4f8cff`），留空按亮/暗主题自动配色 |
| Maximum model size (MB) | 80 | 单个模型上限（`1`–`512` MB），超出会在读取前拒绝 |
| Allow external resources (http/https) | 关闭 | 高级：允许加载远程模型 URL 及 `.gltf` 中的外部 http(s) `.bin`/贴图 |
| Maximum live 3D views | 6 | 高级：同时活跃 WebGL 视图数上限（`1`–`12`），超出的旧视图进入休眠，可一键恢复 |

### 已知限制与后续计划

- 仅桌面端，需 WebGL；不支持 Draco 压缩与 KTX2/Basis 纹理（遇到时会给出明确提示，建议导出为未压缩/Meshopt + PNG/JPEG/WebP 纹理）。
- `view: camera:<名称>` 仅支持模型内的透视相机，正交相机或找不到的相机会回退到等轴视角并提示。
- 远程 `http(s)` 资源默认关闭；推荐把模型作为 Joplin 附件保存，便于离线与同步。
- 本插件专注于查看与嵌入，不含节点编辑、shapes 建模 DSL、shader 与 AI 生成模型功能。
- **计划中**：保存当前视角到代码块、导出 PNG 截图、拖拽文件插入代码块、测量工具。欢迎在 [GitHub Issues](https://github.com/Wzichen/joplin-plugin-3d-codeblocks/issues) 或[论坛帖](https://discourse.joplinapp.org/t/plugin-3d-codeblocks-view-and-embed-glb-gltf-and-stl-models-inline-in-your-notes/52091)反馈。

---

## Development

Requirements: Node.js 20+ (verified on Node 24).

```bash
npm install       # install dependencies
npm run typecheck # TypeScript check
npm test          # Vitest unit tests (53 tests)
npm run fixtures  # regenerate GLB / glTF+BIN+PNG / STL / OBJ+MTL / PLY / 3MF fixtures
npm run build     # bundle dist/ and package publish/io.github.three-d-codeblocks.joplin.jpl
npm run e2e       # Playwright + local Chrome/Edge (SwiftShader WebGL) browser tests
npm run check     # typecheck + test + build + e2e
```

`npm run e2e` writes screenshots to `test-artifacts/` and verifies rendering, non-blank canvas pixels, orbit/zoom/reset, wireframe/grid/auto-rotate/animation/expand/download (byte-identical original file), error notices, and live-view eviction.

**Architecture notes:** Joplin's Markdown-it content scripts are `require()`d in the main process, while the rendered HTML runs in an isolated `joplin-content://note-viewer/` iframe with no `window.require` and with `webviewApi` exposed as a lexical global. The viewer runtime is injected as a plain `<script>` via `assets()`, and model bytes travel over `webviewApi.postMessage('threeDCodeblock', { type: 'tdc:loadModel' | 'tdc:loadResources' | 'tdc:exportModel', ... })` as base64. External `.bin`/`.mtl`/texture URIs are mapped to `Blob` URLs by `LoadingManager.setURLModifier` and revoked after parsing.

## Credits & license

- Code-block style inspired by the Obsidian plugin [3D Codeblocks](https://github.com/johannes-kaindl/3d-codeblocks) (independent implementation; no source code copied).
- Powered by [three.js](https://threejs.org/) (MIT; see `THIRD_PARTY_NOTICES.txt`).
- This plugin is released under the [MIT License](https://github.com/Wzichen/joplin-plugin-3d-codeblocks/blob/main/LICENSE).
