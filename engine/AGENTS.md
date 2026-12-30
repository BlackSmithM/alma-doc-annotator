This is a Blood package (`package.blood` + `.blood` files).
Run `blood guide` for syntax/laws, `blood guide std` for typed stdlib signatures, and `blood guide list` for all topics.
Run `blood check` and `blood test` after edits (both auto-sync disk).

# engine/
> L2 | Parent: ../AGENTS.md

- `package.blood` 定义依赖、原生符号和链接参数。
- `package.lock` 锁定 zip、xml 和 csv 版本。
- `main.blood` 分发 parse、page 和 thumbs 请求。
- `types.blood` 定义文档结构、缓存签名和编码工具。
- `pages.blood` 调用 LibreOffice 和 PDFKit，返回分页数据。
- `pdf_bridge.m` 提取文字坐标，缓存高清页与按需缩略图。
- `pptx_fallback.blood` 在转换失败时读取幻灯片文字。
- `docx.blood` 解析 Word 段落、表格与图片。
- `xlsx.blood` 解析工作表和共享字符串。
- `csv_parser.blood` 把分隔文本转换为工作表。
- `.gitattributes` 统一文本换行符。
- `.gitignore` 排除本地构建产物。

[PROTOCOL]: Update this header on change, then check AGENTS.md
