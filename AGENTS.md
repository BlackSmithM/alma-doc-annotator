# Alma Doc Annotator

Alma 插件 2.1.0 + TypeScript + Blood 0.0.26 + macOS PDFKit

- `manifest.json` 声明入口、权限、命令与工具。
- `main.ts` 连接 Alma、文件树、macOS 打开方式与文档引擎。
- `tree.ts` 读取工作区目录，校验外部打开路径，保存并恢复浏览位置。
- `preview.ts` 调度预览、原生解析和翻页缓存。
- `plugin.test.ts` 用 Bun 验证路径边界、目录恢复与渲染请求复用。
- `panel.html` 定义面板布局和样式。宿主内联面板脚本。
- `panel/` 实现文件树、文档预览与批注交互。
- `engine/` 提供 Blood 命令行与 PDFKit 桥接。
- `doc_engine` 是引擎的 macOS ARM64 可执行文件。
- `assets/` 存放说明页使用的预览图。
- `README.md` 和 `README_CN.md` 说明安装与使用。

引擎接口变更后，按 README 编译并同步提交可执行文件。
