# 3D Codeblocks for Joplin

View and embed **GLB, glTF and STL** 3D models inline in your Joplin notes using **three.js**, inspired by the Obsidian plugin [3D Codeblocks](https://github.com/johannes-kaindl/3d-codeblocks).

Models live in your notes as Joplin resources and sync with them. Orbit, zoom, pan, toggle wireframe or ground grid, switch camera presets, and play glTF/GLB animations without leaving the note.

![3D Codeblocks for Joplin — GLB, glTF and STL models rendered inline](https://raw.githubusercontent.com/Wzichen/joplin-plugin-3d-codeblocks/main/docs/demo.png)

**Platform:** Desktop (Joplin 3.0+). Requires WebGL support in Joplin's renderer.

## Features

- **`3d` code block**: reference a Joplin model attachment (`GLB`, `glTF` or `STL`) with optional `title`, `height`, `view`, `grid`, `wireframe`, `color`, `autorotate` and `animation` options.
- **`gltf` code block**: write a self-contained glTF 2.0 JSON document directly in the note (base64 data-URI buffers and embedded images work out of the box).
- **Interactive toolbar**: reset to initial view, wireframe, ground grid, auto-rotate, play/pause animations (with clip selector for multi-track files), and expand to the full viewer pane (`Esc` to exit). Double-click the model to reset its view.
- **Animation & environment**: plays glTF/GLB animations (pausing automatically when scrolled off-screen), with studio lighting/environment reflections so metallic PBR materials are visible.
- **Resource-friendly rendering**: renders only on demand (no continuous loop when idle), and releases the WebGL context of older views once the maximum live-view count is exceeded. Dormant views can be reloaded with one click.
- **Rich Text Editor safe**: preserves the original code block via Joplin's `joplin-editable` / `joplin-source` markup.
- **Two palette commands**:
  - `3D Codeblocks: Insert model block` — pick from attached models in a dialog and insert a ready-to-use `3d` block.
  - `3D Codeblocks: Import model file…` — choose a local `.glb`, `.gltf` or `.stl` file, upload it as a Joplin resource, and insert a `3d` block. When importing `.gltf`, sibling `.bin` and texture files are embedded as data URIs into a single self-contained attachment.

## Installation (English)

Once listed in the Joplin plugin catalogue:

1. Open Joplin → **Tools → Options → Plugins** (or **Settings → Plugins**).
2. Search for **3D Codeblocks** and click **Install**, then restart Joplin if prompted.

Manual installation from a `.jpl` file:

1. Download `io.github.three-d-codeblocks.joplin.jpl` from a GitHub Release (or build it locally with `npm run build` in `publish/`).
2. In Joplin, go to **Tools → Options → Plugins** and click **Install from file…**, then select the `.jpl` file.

## Quick usage (English)

### 1. Attach the model to a note

Drag a `.glb`, `.gltf` or `.stl` file into your note. Joplin inserts a resource link such as `[model.glb](:/0123456789abcdef0123456789abcdef)`. Alternatively run **3D Codeblocks: Import model file…** from the command palette to import a local file automatically.

For `.gltf` files that reference external `.bin` buffers or image textures, **Import model file…** is recommended because it embeds those sibling files into the resource. Otherwise attach the `.bin`/texture files to Joplin too — the viewer looks them up by attachment title.

### 2. Write a `3d` code block

````markdown
```3d
file: :/0123456789abcdef0123456789abcdef
title: Ground floor
height: 420
view: iso
grid: true
```
````

Block keys:

| Key | Required | Default | Meaning |
|---|---|---|---|
| `file` (`src` also works) | Yes | — | Joplin resource link (`:/id`, `joplin://id`, Markdown link) or attachment title/filename. A single line without a key is treated as `file:`. |
| `height` | No | Setting (400) | Viewer height in pixels (80–4000). |
| `title` | No | Link label or `3D model` | Caption shown in the viewer. |
| `view` | No | Setting (`iso`) | `iso`, `front`, `back`, `left`, `right`, `top`, `bottom`; `azimuth,elevation,distance` (e.g. `45,30,1.2`); or `camera:<Name>` for a perspective camera in the model. |
| `color` | No | Theme-aware blue | Hex colour for STL materials (`#rgb` or `#rrggbb`). |
| `grid` | No | Setting (`false`) | Show ground grid (`true`/`false`). |
| `wireframe` | No | `false` | Start in wireframe mode. |
| `autorotate` | No | Setting (`false`) | Auto-rotate the model. |
| `animation` (`autoplay`) | No | Setting (`true`) | Auto-play model animations. |

Unknown keys produce a small notice below the model rather than failing the block.

### 3. Or paste an inline `gltf` block

Put glTF 2.0 JSON inside a `gltf` fence. A **zero-attachment, copy-and-paste pyramid example** is provided in the Chinese section below under **「3. `gltf` 代码块：直接内嵌 glTF JSON」**.

### Controls & limitations

- **Controls**: left-drag to orbit, scroll to zoom, right-drag to pan, double-click to reset. Use `Esc` to leave expanded view.
- **Limits**: desktop only; **Draco** mesh compression and **KTX2/Basis** compressed textures are not supported (clear errors are shown — export without Draco, or use Meshopt and PNG/JPEG/WebP textures); orthographic model cameras fall back to the fitted view with a notice.
- **Remote resources**: loading `http(s)` model URLs or external URLs inside a `.gltf` is **off by default**. Enable **Allow external resources (http/https)** in **Options → 3D Codeblocks** if you need it. Keeping models as Joplin attachments is recommended for offline use and sync.

Settings are available in **Tools → Options → 3D Codeblocks**: default height, default view, ground grid, auto-rotate, autoplay animations, default STL colour, maximum model size (MB), allow external resources, and maximum live 3D views.

---

## 中文说明（Chinese Documentation）

在 Joplin 笔记中直接用 **three.js** 查看和嵌入 **GLB、glTF、STL** 三维模型，灵感来自 Obsidian 生态的 [3D Codeblocks](https://github.com/johannes-kaindl/3d-codeblocks) 插件。

模型跟随笔记同步（作为 Joplin 资源附件），无需离开笔记即可旋转、缩放、平移、查看线框、开关网格和播放 glTF 动画。

**运行平台**：仅桌面端（Joplin 3.0+，需要笔记预览支持 WebGL）。

## 功能一览

- **两种代码块语法**：
  - ```` ```3d ````：引用 Joplin 附件资源（`.glb` / `.gltf` / `.stl`），支持高度、标题、初始视角、网格、自动旋转、线框和 STL 颜色等参数。
  - ```` ```gltf ````：直接在笔记里写 glTF 2.0 JSON，适合小型手写模型或内嵌 base64 资源。
- **格式支持**：
  - `.glb`（glTF 二进制，支持动画与相机）
  - `.gltf`（glTF JSON，自动加载同笔记库中的 `.bin` 缓冲与贴图附件）
  - `.stl`（自动识别 ASCII STL 与二进制 STL；主题感知的默认材质，也可自定义颜色）
  - 支持 Meshopt 压缩；不支持 Draco 压缩与 KTX2/Basis 纹理（会给出明确错误提示）
- **交互工具栏**：重置视角、线框切换、地面网格切换、自动旋转、动画播放/暂停与片段切换、全屏放大（`Esc` 退出）、双击模型复位。
- **按需渲染、省电省内存**：模型静止时停止渲染循环；离开屏幕后暂停动画与绘制；超过“最大同时活跃 3D 视图数”时自动释放旧视图的 WebGL 上下文，可点击重新加载。
- **错误与警告提示**：配置错误、附件不存在、`.bin`/贴图缺失、远程资源被禁用、未知键名都会以可读中文友好的界面提示（提示信息为英文）或底部通知条显示，不会让整篇笔记渲染失败。
- **富文本编辑器兼容**：生成的 HTML 带 `joplin-editable` 与 `joplin-source` 标记，切换富文本/Markdown 编辑器不会丢失原始代码块。
- **两个命令面板命令**：
  - `3D Codeblocks: Insert model block`：从下拉列表选择已导入的模型附件，生成 `3d` 代码块并插入光标处。
  - `3D Codeblocks: Import model file…`：选择本地 `.glb` / `.gltf` / `.stl` 文件，自动上传为 Joplin 附件并插入代码块。导入 `.gltf` 时会自动把同目录下的 `.bin` 和贴图内嵌为 data URI（越界路径会被拒绝），生成单个自包含附件。

## 安装

### 从 Joplin 官方插件商店安装（上架后）

1. 打开 Joplin → **工具 (Tools)** → **选项 (Options)** → **插件 (Plugins)**。
2. 搜索 **3D Codeblocks** 并点击安装，按提示重启 Joplin。

### 手动安装 `.jpl` 文件

1. 从 GitHub Release 下载或本地执行 `npm run build` 生成插件包 `publish/io.github.three-d-codeblocks.joplin.jpl`。
2. 打开 Joplin → **工具 (Tools)** → **选项 (Options)** → **插件 (Plugins)**（部分版本为 **设置 → 插件**）。
3. 点击 **从文件安装插件 (Install from file…)**，选择该 `.jpl` 文件。
4. 重启 Joplin（或重启插件），在 **选项 → 3D Codeblocks** 中调整默认高度、默认视角、网格、自动旋转、默认 STL 颜色等设置。

## 使用方法

### 1. 把模型附加到笔记

最简单的方式：直接把 `.glb` / `.gltf` / `.stl` 文件拖进 Joplin 笔记，Joplin 会插入一个资源链接，形如：

```markdown
[model.glb](:/0123456789abcdef0123456789abcdef)
```

或者使用命令面板中的 **3D Codeblocks: Import model file…** 一键完成“上传附件 + 插入代码块”。

> `.gltf` 若引用外部 `.bin` 或图片，推荐用 **Import model file…** 导入，插件会把这些文件自动内嵌进附件；或者把这些 `.bin`、`.png` 等文件也作为附件添加到同一篇笔记中，插件会按文件名查找匹配。

### 2. `3d` 代码块：引用模型文件

````markdown
```3d
file: :/fe2cbc8d8cb14786b50688d1c391f1e2
title: 机械臂模型
height: 420
view: iso
grid: true
```
````

也支持直接写 Joplin 插入的 Markdown 链接、附件标题，或只写一行路径（无键名时视为 `file:`）：

````markdown
```3d
[model.glb](:/fe2cbc8d8cb14786b50688d1c391f1e2)
```

```3d
file: model.glb
height: 300
```
````

#### `3d` 代码块支持的参数

| 键名 | 必填 | 默认值 | 说明 |
|---|---|---|---|
| `file` / `src` | 是 | — | 模型引用，支持 `:/资源ID`（推荐，最精确）、Joplin Markdown 链接 `:/...`、附件标题或文件名（重名时取最近更新的并给出提示） |
| `title` | 否 | 链接文字或“3D model” | 显示在查看器左上角的标题 |
| `height` | 否 | 插件设置（默认 400） | 查看器高度（像素），范围 `80`–`4000` |
| `view` | 否 | 插件设置（默认 `iso`） | `iso`、`front`、`back`、`left`、`right`、`top`、`bottom`；或 `方位角,仰角,距离倍数`（如 `45,30,1.2`，仰角 -89~89，距离 >0）；或 `camera:<相机名>` 使用 glTF/GLB 内自带的透视相机 |
| `color` | 否 | 主题自适应蓝 | STL 材质颜色（`#rgb`、`#rrggbb`） |
| `grid` | 否 | 插件设置 | `true` / `false`，是否显示地面参考网格 |
| `wireframe` | 否 | `false` | `true` / `false`，初始是否以线框模式显示 |
| `autorotate` | 否 | 插件设置 | `true` / `false`，是否自动旋转模型（也可用 `auto-rotate`） |
| `animation` | 否 | 插件设置（默认 `true`） | `true` / `false`，glTF/GLB 动画是否自动播放（也可用 `autoplay`） |

未知键名不会导致整块失败，而是显示在模型下方的通知条里；`file:` 重复出现时以最后一行为准；以 `#` 开头的行视为注释。

### 3. `gltf` 代码块：直接内嵌 glTF JSON

把 glTF 2.0 JSON 写在 ```` ```gltf ```` 代码块中即可。JSON 格式错误时会在块上方显示具体解析错误，不会丢失原文。

下面是一个**完全自包含（无需任何附件）**的金字塔示例，直接复制到任意笔记中即可看到彩色旋转体：

<details>
<summary>点击展开可直接粘贴的内嵌 glTF 代码块</summary>

```gltf
{"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"name":"Pyramid","mesh":0}],"meshes":[{"primitives":[{"attributes":{"POSITION":0,"NORMAL":1,"COLOR_0":2}}]}],"accessors":[{"bufferView":0,"componentType":5126,"count":12,"type":"VEC3","min":[-0.866025,-0.866025,-0.866025],"max":[0.866025,0.866025,0.866025]},{"bufferView":1,"componentType":5126,"count":12,"type":"VEC3"},{"bufferView":2,"componentType":5126,"count":12,"type":"VEC4"}],"bufferViews":[{"buffer":0,"byteOffset":0,"byteLength":144},{"buffer":0,"byteOffset":144,"byteLength":144},{"buffer":0,"byteOffset":288,"byteLength":192}],"buffers":[{"byteLength":480,"uri":"data:application/octet-stream;base64,17Ndv9ezXb/Xs10/17NdP9ezXT/Xs10/17Ndv9ezXT/Xs12/17NdP9ezXb/Xs12/17Ndv9ezXT/Xs12/17NdP9ezXT/Xs10/17NdP9ezXb/Xs12/17NdP9ezXT/Xs10/17Ndv9ezXb/Xs10/17NdP9ezXb/Xs12/17Ndv9ezXb/Xs10/17Ndv9ezXT/Xs12/Os0TvzrNEz86zRM/Os0TvzrNEz86zRM/Os0TvzrNEz86zRM/Os0TPzrNEz86zRO/Os0TPzrNEz86zRO/Os0TPzrNEz86zRO/Os0TPzrNE786zRM/Os0TPzrNE786zRM/Os0TPzrNE786zRM/Os0TvzrNE786zRO/Os0TvzrNE786zRO/Os0TvzrNE786zRO/mpmZPmZmJj8AAIA/AACAP5qZmT5mZiY/AACAPwAAgD+amZk+ZmYmPwAAgD8AAIA/AACAP1K4Hj+PwnU+AACAPwAAgD9SuB4/j8J1PgAAgD8AAIA/UrgeP4/CdT4AAIA/j8J1PoXrUT+amRk/AACAP4/CdT6F61E/mpkZPwAAgD+PwnU+hetRP5qZGT8AAIA/MzNzP+xRuD4fhes+AACAPzMzcz/sUbg+H4XrPgAAgD8zM3M/7FG4Ph+F6z4AAIA/"}]}
```

</details>

> 如果 `gltf` 代码块或外部 `.gltf` 文件引用了 http(s) 图片或 `.bin`，默认出于安全考虑不会联网下载，需要在设置中开启 **Allow external resources (http/https)**。

## 查看器操作

- **鼠标左键拖拽**：轨道旋转（Orbit）
- **滚轮**：缩放（Zoom）
- **鼠标右键拖拽**：平移（Pan）
- **双击模型**：恢复代码块设定的初始视角
- **顶部工具栏**：复位视角 / 线框 / 地面网格 / 自动旋转 / 播放或暂停动画（有多个动画片段时底部右下角可下拉选择）/ 放大到整个笔记窗格（`Esc` 或再次点击退出）
- **底部状态信息**：格式徽标（GLB / GLTF / STL）、文件大小、三角形数量

## 设置项（选项 → 3D Codeblocks）

| 设置 | 默认值 | 说明 |
|---|---|---|
| Default viewer height (px) | 400 | 代码块未写 `height:` 时的默认高度（80–2000） |
| Default camera view | Isometric | 代码块未写 `view:` 时的默认视角 |
| Show ground grid by default | 关闭 | 默认显示地面网格 |
| Auto-rotate models by default | 关闭 | 默认开启自动旋转 |
| Play glTF/GLB animations on load | 开启 | 模型加载后自动播放动画（离开可视区域会自动暂停） |
| Default STL color (hex, optional) | 空 | 自定义 STL 默认色（如 `#4f8cff`），留空则按亮/暗主题自动配色 |
| Maximum model size (MB) | 80 | 单个模型最大体积（1–512 MB），超出会在读取前拒绝 |
| Allow external resources (http/https) | 关闭 | 允许从网络下载远程模型 URL 及 `.gltf` 中的外部 http(s) `.bin`/贴图（高级选项） |
| Maximum live 3D views | 6 | 同时保持 WebGL 上下文的查看器数量上限（1–12），超出的旧视图进入休眠状态，可一键恢复 |

## 已知限制

- **Draco 压缩**：未内置 Draco 解码器。遇到 Draco 压缩模型会明确提示改用未压缩或 Meshopt 导出的版本。
- **KTX2/Basis 压缩纹理**：未内置 KTX2 解码器，建议纹理导出为 PNG/JPEG/WebP。
- **正交相机**：`view: camera:<名称>` 只支持模型内的透视相机；若指定正交相机会回退到等轴视角并提示。
- **编辑模式与 AI 提示建模**：参考插件中的节点编辑、shapes 代码块和 LLM 提示建模不在本插件范围内；本插件专注于稳定、轻量的 **GLB / glTF / STL 查看与嵌入**。
- **远程 URL 直接写进 `file:`**：支持，但默认关闭，需在设置中开启 **Allow external resources (http/https)**；出于长期可同步与离线可用性考虑，仍推荐作为 Joplin 附件引用（`:/资源ID`）。

## 开发与测试

环境要求：Node.js 20+（本工程在 Node 24 下验证），依赖通过 npm 安装。

```bash
npm install            # 安装依赖（three、esbuild、vitest、playwright-core 等）
npm run typecheck      # TypeScript 类型检查
npm test               # 单元测试（Vitest：配置解析、URI/资源匹配、大小与远程策略、导入内嵌、命令处理）
npm run fixtures       # 生成测试用 GLB / glTF+BIN+PNG / ASCII STL / 二进制 STL 到 test/fixtures/
npm run build          # 打包 dist/ 并生成 publish/io.github.three-d-codeblocks.joplin.jpl
npm run e2e            # 使用本机 Chrome/Edge（SwiftShader WebGL）做端到端渲染与交互测试
npm run check          # 依次执行 typecheck + test + build + e2e
```

`npm run e2e` 会在 `test-artifacts/` 输出截图（`demo-light.png`、`dark-theme.png`、`functional.png`），并断言模型三角形渲染、画布非纯色像素、轨道拖拽/滚轮缩放/复位、线框/网格/自动旋转/动画/放大切换、错误提示和活跃视图回收均符合预期。

### 目录结构

```text
src/
  index.ts                 # 插件入口：注册设置、Markdown-it 内容脚本、消息桥与命令
  markdownItPlugin.ts      # 拦截 3d / gltf fence，生成 HTML 并声明 CSS/JS 资产
  api.ts                   # Joplin 插件 API 的最小类型声明与全局代理引用
  threeDViewer.css         # 查看器样式（含响应式与放大全屏样式）
  shared/                  # 纯逻辑（无 DOM/three 依赖）：块配置、视角规范、URI/HTML 转义工具
  main/
    resourceLoader.ts      # 资源解析（资源 ID / 附件标题）、缓存、大小限制与 http(s) 策略
    importModel.ts         # .gltf 外部 .bin/贴图安全内嵌为自包含文件
    commands.ts            # “插入模型块”对话框与“导入模型文件”命令
  viewer/
    runtime.ts             # 扫描 DOM 挂载/销毁查看器，处理笔记重渲染
    ViewerController.ts    # three.js 场景、相机、OrbitControls、灯光环境、动画、按需渲染与视图回收
    modelLoaders.ts        # GLTFLoader / STLLoader 解析、外部资源映射、几何清理
    theme.ts               # 从 Joplin 预览窗格计算颜色推断亮暗主题与默认材质色
scripts/
  build.mjs                # esbuild 构建主进程、内容脚本、浏览器运行时并打包 .jpl (tar)
  generate-fixtures.mjs    # 生成各格式测试模型
  e2e.mjs                  # Playwright 端到端验证脚本
```

### 实现要点（Joplin 特殊机制说明）

- Joplin 的 Markdown-it 内容脚本在主进程 `require()` 加载，但生成的 HTML 运行在隔离的 `joplin-content://note-viewer/` iframe 中，该 iframe **没有 `window.require`**，且 `webviewApi` 是页面脚本声明的全局词法绑定（不是 `window.webviewApi` 属性）。
- 因此查看器运行时通过内容脚本的 `assets()` 以普通 `<script>` 打包注入，模型数据通过 `webviewApi.postMessage('threeDCodeblock', { type: 'tdc:loadModel' | 'tdc:loadResources', ... })` 由插件主进程读取并以 base64 回传，完全不依赖页面端 Node 集成。
- `.gltf` 的外部 `.bin` 与贴图在查看器内映射为 `Blob` URL（`LoadingManager.setURLModifier`），按原始 URI、去掉 `./` 的路径、解码后的路径及文件名多级匹配，并在解析完成后立即释放临时 URL。

## 致谢与许可

- 交互与代码块设计参考 Obsidian 插件 [3D Codeblocks](https://github.com/johannes-kaindl/3d-codeblocks)（本插件为面向 Joplin 的独立实现，未复制其源码）。
- 三维渲染基于 [three.js](https://threejs.org/)（MIT 许可证，见包内 `THIRD_PARTY_NOTICES.txt`）。
- 本插件以 MIT 许可证开源。
