# 滋滋笔记大王（ziziNoteKing）· 给 Claude 的项目说明

主打手写笔记的本地阅读器：PDF / EPUB / MOBI 阅读、高亮与手写批注、调用 SAI 2 在页面上写字、OCR 搜索。
项目最初由 GPT 6.2 制作，2026-12-09 起由 Claude 接手，以 vibe coding 方式继续开发。用户用中文交流，说明尽量少用术语。

开发电脑：2026-12-16 起在 Windows 上开发，项目在 `D:\Game\ziziNoteKing-Git-0c23450`，用户用 GitHub Desktop 推送。
之前在 Linux 上开发（`/home/liu/Documents/GitHub/ziziNoteKing-Git-0c23450`），下面两边的做法都写了，按当前电脑选。

## 每次完成用户的要求后

1. 直接在 main 上提交 git commit（中文提交信息，沿用历史风格，例如「更新至 1.2.5：B 键切换鼠标与 EPUB 注释索引」）。
2. 提醒用户把这次提交同步（推送）到 GitHub。推送由用户自己完成（Windows 上在 GitHub Desktop 里点「Push origin」）。
3. 在项目根目录运行 `python tools/build_deb.py`（Linux 上是 `python3`）打包，并告诉用户 deb 的完整路径：
   - Windows：`D:\Game\ziziNoteKing-Git-0c23450\installers\pageink_<VERSION>-<PACKAGE_REVISION>_all.deb`
   - Linux：`/home/liu/Documents/GitHub/ziziNoteKing-Git-0c23450/installers/pageink_<VERSION>-<PACKAGE_REVISION>_all.deb`
   用户不想再去 GitHub 手动下载安装包。
4. Windows 的 exe 安装包由 GitHub Actions（`.github/workflows/build.yml`）在用户推送到 main 后自动打包，连同 deb 和源码发布到对应版本号的 Release（标签就是版本号，如 `1.2.8`）。
   用户推送、Actions 跑完后，运行 `python tools/collect_installers.py`，把 exe 和 deb 放进
   `installers/滋滋笔记大王-<VERSION>/`（在项目文件夹里）。exe 还没出来时要明确告诉用户，不要悄悄跳过。
   Windows 本机也能打 exe，但 `packaging/build_windows.py` 用到的 msilib 在 Python 3.13 被移除，必须用 Python 3.12；
   这台电脑目前只有 3.13，所以暂时靠 Actions。GitHub 上的分支 `tools/windows-oneclick-build`（还没合并进 main）
   有一键打包脚本，会用 winget 自动装 Python 3.12，需要本机打包时可以先合并它。

`installers/`、`.build/`、`__pycache__/` 都在 `.gitignore` 里，不会进仓库。

## 代码结构

- `Pageink/reader.py`：程序入口和后端。启动只监听 127.0.0.1 的本地 HTTP 服务，用随机令牌 + Cookie 防止外部访问。所有 `/api/*` 路由都在 `Handler` 里。
- `Pageink/web/`：前端，原生 JS + CSS，无框架、无构建步骤。所有脚本以 `defer` 加载、共享全局作用域（`$`、`state`、`preferences`、`post()`、`say()` 等定义在 `app.js` / `settings.js`）。
- 文档引擎：PyMuPDF（`document_engine.py` 兼容 `pymupdf` / `fitz` 两种导入名）。数据存在 SQLite `library.sqlite`。
- SAI 2：`sai_psd.py` 把一页做成两层 PSD，`sai_view.py` 调整 SAI 窗口；Linux 下用 `xdg-open` 交给系统默认 PSD 应用。
- OCR：`ocr.py`；Windows 用 `ocr_engine.cs`（系统 OCR），Linux 用 Tesseract（`linux_desktop.py`）。
- Windows 专用：`Pageink/sites/*.cs`（WebView2 窗口外壳）、`launcher.cs`、`start.pyw`、`website_window.py`。
- 版本号：`Pageink/app_version.py` 的 `VERSION` 与 `PACKAGE_REVISION`。以往每加一个功能就升 `VERSION`。版本号没变时推送，Actions 会覆盖同一个 Release 里的文件。
- Windows 打包：`tools/build-windows.ps1` 编译 C# 窗口程序，`tools/prepare-windows-runtime.ps1` 准备随附的 Python（并改写 `packaging/SOURCES.txt` 的版本），`packaging/build_windows.py` 生成 exe。这三个 ps1/py 只在 Windows 上运行；ps1 文件保持纯 ASCII。

## 改代码时要注意

- PyMuPDF 不是线程安全的：所有 fitz 调用都要在 `reader.py` 的 `LOCK` 里做。把页面转成图片用 `document_engine.render_rgb`（锁内），编码用 `png_bytes` / `jpeg_bytes`（锁外，可并行）。
- `open_book` 会让最近两本 EPUB/MOBI 保持打开并排好版（`TYPESET`），用 `with` 取用即可，不要自己 `close()`。要重新排版的地方传 `keep=False` 拿独立副本，改完调用 `forget_typeset`。
- EPUB 分页结果按「书 + 字号」存在 `epub_pagination` 表里。改了 `epub_layout.layout()` 的排版参数，必须同时改 `epub_layout.SIGNATURE`，旧的分页才会作废。
- 「低配设备模式」：前端用 `lowPower()` 判断（设置里可选自动 / 开启 / 关闭），新增耗性能的功能时考虑在这个模式下减量。
- 文件管理器「打开方式」：`launcher.cs` 把文件路径传给 `start.pyw`，`file_open.py` 负责导入、交给已打开的窗口（`instance.json` + `/api/remote-open`），页面用 `/api/wait-open` 长轮询接收。
- 新增前端文件：要同时加进 `reader.py` 的 `STATIC` 白名单和 `web/index.html`，否则会 404。
- 新增批注类型或工具模式：`reader.py` 的 `/api/mark` 和 `reader_settings.save_settings` 里各有一份白名单。
- 撤销与重做：`saveMark` 传同一个 `group` 的修改（如橡皮擦一次划过的多笔）会作为一步撤销；`state.future` 是重做栈，任何新的批注修改都会清空它。
- 打包只收 `Pageink/*.py`、`Pageink/web/*` 和指定文件。新增子文件夹或其他类型的文件，要同步修改 `tools/build_deb.py` 和 `packaging/build_windows.py`。
- Linux 与 Windows 两条路径都要顾及，Windows 专有调用（`ctypes.windll`、`.exe`）要放在 `os.name == "nt"` 分支里。
- `ocr_engine.exe` 必须编译成控制台程序（`build-windows.ps1` 里给它传 `'exe'`）：它要设置 `Console.OutputEncoding`，
  编成无控制台的 winexe 会启动即崩溃（1.2.9 及以前的 Windows 版 OCR 都因此失效）。`ocr.py` 调用时带 `CREATE_NO_WINDOW`，不会弹黑窗。
- 测试 Windows OCR：把一页渲染成图片，再做成只有图片的 PDF 导入，调用 `/api/ocr-page`。自带教程有文字层，不会触发 OCR。

## 本地运行与测试

Windows（当前电脑）：

- `python` 是 Python 3.13（装在 `D:\Software\DDD`），已装 PyMuPDF 2.0 和 Pillow 13，可以直接从源码运行。没有 `python3` 命令。
- `Pageink/ocr_engine.exe`、`Pageink/sites/*.exe` 和 WebView2 的 dll 不进仓库（`.gitignore` 忽略 `*.exe`、`*.dll`）。
  从源码运行前先在项目根目录执行 `powershell -NoProfile -ExecutionPolicy Bypass -File tools\build-windows.ps1` 编译它们（不需要 Python，WebView2 SDK 已缓存在 `.build/webview2`）。改了任何 `.cs` 文件都要重新编译。
- 开发调试：PowerShell 里 `$env:PAGEINK_DATA="<临时目录>"; python Pageink/reader.py --test`，会打印带令牌的地址，用浏览器打开即可。用户真实的书架数据在 `%LOCALAPPDATA%\Pageink`，不要动。
- 语法检查（不会生成 `__pycache__`）：`python -B -c "import glob; [compile(open(f,encoding='utf-8').read(), f, 'exec') for f in glob.glob('Pageink/*.py')]"`。

Linux：

- 运行依赖：`sudo apt install python3-fitz python3-pil tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-eng xdg-utils zenity`（装 deb 时 apt 会自动带上）。
- 开发调试：`PAGEINK_DATA=<临时目录> python3 Pageink/reader.py --test`。用户真实的书架数据默认在 `~/.local/share/pageink`。
- 改完 Python 至少跑一次 `python3 -m py_compile Pageink/*.py`，之后删掉生成的 `__pycache__`。

两边通用：

- 文本文件统一用 LF 换行（见 `.gitattributes`），不要写回 CRLF。
