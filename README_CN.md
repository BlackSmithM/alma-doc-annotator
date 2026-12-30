# Alma Doc Annotator（文档预览与批注插件）

> [English](./README.md) | **简体中文**

![Alma Doc Annotator 预览图](./assets/preview.png)

专为 [Alma](https://alma.now) 打造的侧边栏文档预览与批注插件，支持直接在右侧面板预览 **PPT / Word / Excel / PDF / CSV / Markdown**，像 ChatGPT 预览批注一样划词、框选或选中单元格添加修改意见，并支持**单条立即发送**或**多条批量统一发送**给当前对话的 AI 执行修改。

底层文档解析引擎完全采用 **[Blood](https://github.com/anomalyco/blood) (`v0.0.26`) 原生 ARM64 编译（仅 898 KB）**，**零 Python 依赖**，实现超大 Excel / Word 零冷启动解析，以及 PPT / PDF 首屏优先 + 按需单页渲染。

## 核心功能

- **多格式原生侧边栏预览**
  - **PPT / PPTX & PDF**：`2200px` 超清渲染、可收起缩略图、支持最高 `250%` 无级缩放（`Cmd + 滚轮` / `Cmd + +/-`）、键盘 `← / →` 翻页、点击文本框或任意区域拖拽框选批注。
  - 打开演示稿时，先尝试读取 PPTX 自带的封面，再尝试 macOS 快速查看。临时封面仅供预览。高清页和文字坐标就绪后即可批注。缩略图按可见区域加载。
  - **Word (`.docx` / `.doc`)**：还原标题层级、加粗/斜体、表格与内嵌图片；默认支持**划词批注**，可一键切换**框选模式**或**视觉分页模式**。
  - **Excel (`.xlsx` / `.xlsm`) & CSV / TSV**：支持多 Sheet 切换、冻结行列标；点击或拖拽框选单元格区域，自动记录精确坐标（如 `Sheet1!B2:D5`）。
  - **Markdown / 文本 / 代码**：带行号阅读视图，划选自动记录起止行号。
- **单条即发 + 批量汇总的批注流**
  - 已添加的批注以蓝色虚线框 + 序号徽标直接留在文档表面。
  - 批注框支持 **「立即发送」**（`Cmd + Enter`）单条即发，也支持 **「加入批注」** 连续标注多处。
  - 底部暗色悬浮胶囊条（`这 N 条批注 ∧ ∨ | 取消 | 发送`）支持逐条跳转定位、展开清单删改，以及一键打包所有位置锚点、原文与修改意见发送到当前活跃对话。
- **内嵌原生风格工作区文件树**
  - 右键文件可用默认应用打开、选择其他应用，或在 Finder 中显示。右键文件夹可在 Finder 中打开或定位。
  - 打开面板时回到上次浏览的工作区，恢复展开的文件夹、滚动位置和选中的文件。刷新目录时保留这些位置。搜索打开文件后，文件树会展开到它所在的目录。
  - 最近 20 个工作区的浏览位置保存在本机。首次使用或原目录已移除时，优先打开当前对话的工作区。切换对话不会打断已有的浏览位置。
  - 点击打开文档后**文件树自动收起**，画布 100% 占满右侧面板（按 `Cmd + Option + F` 或点 Alma 面板右上角 `⤢` 可占满整个 Alma 窗口）。
- **AI 工具联动闭环**
  - 注册了 `open_document`、`get_annotations`、`resolve_annotations` 三个工具，AI 按批注改完文档后可直接自动刷新右侧预览。

## 性能实测（Blood 原生引擎 vs. Python）

解析引擎（`engine/`）基于 Blood 官方纯血包 `zip`、`xml`、`csv` 实现流式解析，并通过 macOS 原生 `PDFKit` + `CoreGraphics` FFI 完成 PDF 栅格化与文本块提取：

| 实测场景 | 旧版 Python (`parser.py`) | Blood 原生 ARM64 (`--release --opt=3 --lto=thin`) | 提速 |
| --- | --- | --- | --- |
| 15,000 行超大 Excel (`.xlsx`) | `714.6 ms` (`openpyxl`) | **`11.3 ms`**（64 KB 分块流式扫描，读满即停） | **~63×** |
| 真实大型 Word (`.docx`) | `459.8 ms` (`python-docx`) | **`11.1 – 30.3 ms`**（含表格与内嵌图片） | **15–40×** |
| PPT / PDF 首次打开 | 一次性渲完全部大图 | **首屏优先**：仅渲第 1 页超清图 + 后台预热下一页 | 首屏大幅提速 |
| PPT / PDF 翻页（缓存/预热命中） | Python PyMuPDF | **`17 – 35 ms`**（Apple PDFKit 原生 FFI） | 零 Python 依赖 |

## 安装方式

### 方式一：在 Alma 内一键安装（推荐）

1. 打开 Alma Desktop → **Settings → Plugins → Install → GitHub URL**。
2. 粘贴仓库地址：
   ```text
   https://github.com/BlackSmithM/alma-doc-annotator
   ```
3. 启用 **文档预览与批注 (Doc Annotator)**。仓库已内置编译好的 macOS Apple Silicon 原生二进制 `doc_engine`，开箱即用。

### 方式二：手动本地安装

```bash
git clone https://github.com/BlackSmithM/alma-doc-annotator.git ~/.config/alma/plugins/doc-annotator
```

然后在 Alma 的 **Settings → Plugins** 中刷新启用即可。

### 环境说明

- **macOS（Apple Silicon，macOS 15+）**：内置的 `doc_engine` 二进制使用 macOS 原生 `PDFKit` + `CoreGraphics` 渲染 PDF。
- **LibreOffice**（可选，用于 PPT/PPTX/DOC 与 Word 视觉分页模式转 PDF）：
  ```bash
  brew install --cask libreoffice
  ```
  可在 Alma **Settings → Plugins → 文档预览与批注** 中自定义 `sofficePath`。
  插件复用独立的 LibreOffice 配置。文件第一次打开或修改后需重新转换。再次打开时复用本地 PDF、页面尺寸、高清图与文字坐标。

## 使用方法

1. 点击对话输入框下方工具栏的**文档图标**（或状态栏「**文档批注**」）打开右侧面板。
2. 在内嵌工作区文件树中点选要查看的文档（打开后文件树自动收起全宽显示）。
3. 划选文字、框选区域或拖选 Excel 单元格：
   - 点「**立即发送**」（或 `Cmd + Enter`）立刻把该条批注发给当前对话修改；
   - 点「**加入批注**」继续标其他处，最后在底部暗色胶囊条点「**发送**」一次性统一发出。
4. 小技巧：按 **`Cmd + Option + F`**（或点面板右上角 `⤢`）可以让预览面板占满整个 Alma 窗口。

## 从源码编译 Blood 引擎

安装 [Blood](https://github.com/anomalyco/blood) (`v0.0.26`+) 后执行：

```bash
cd engine
blood check
blood test
blood build doc_engine.main --release --opt=3 --lto=thin -o ../doc_engine
```

## 目录结构

```text
.
├── manifest.json          # Alma 插件清单（工具、命令、配置项与权限）
├── main.ts                # Alma 宿主集成、工作区文件树、AI 工具与发送批注逻辑
├── tree.ts                # 文件树读取、搜索与浏览位置
├── preview.ts             # 快速预览、引擎请求与预加载
├── panel.html             # 侧边栏布局与样式
├── panel/                 # 文件树、预览、批注和消息脚本
├── plugin.test.ts         # 目录恢复与引擎请求回归测试
├── doc_engine             # 预编译 macOS ARM64 原生 Blood 二进制（898 KB）
└── engine/                # Blood 0.0.26 源码工程
    ├── package.blood      # 包清单（zip / xml / csv 依赖 + macOS PDFKit FFI）
    ├── main.blood         # CLI 入口（parse / page / thumbs 子命令）
    ├── types.blood        # @derive(std.Json) 输出结构与通用工具
    ├── xlsx.blood         # 64 KB 流式分块 Excel 解析器
    ├── docx.blood         # 流式 Word 解析器（标题、样式、表格、内嵌图片）
    ├── csv_parser.blood   # 原生 CSV/TSV 解析器
    ├── pptx_fallback.blood# 纯 Blood PPTX 文本降级解析器
    ├── pages.blood        # LibreOffice 转换与按需单页渲染调度
    └── pdf_bridge.m       # macOS PDFKit / CoreGraphics / ImageIO 原生桥接
```

## 开源协议

[MIT](./LICENSE) © 2026 BlackSmithM
