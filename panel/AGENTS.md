# panel/
> L2 | Parent: ../AGENTS.md

宿主按 panel.html 的脚本顺序内联。脚本共享面板作用域。

- `panel.js` 定义面板状态、控件与批注交互。
- `tree.js` 刷新目录时按路径保留右键菜单，发送外部打开请求，向宿主提交展开路径和滚动位置。
- `viewer.js` 显示各格式正文，按可见范围请求缩略图。
- `messages.js` 接收宿主结果并提示外部打开错误，在绑定事件后请求初始状态。

[PROTOCOL]: Update this header on change, then check AGENTS.md
