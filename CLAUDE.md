# 滋滋笔记大王（ziziNoteKing）· 给 Claude 的项目说明

主打手写笔记的本地阅读器：PDF / EPUB / MOBI 阅读、高亮与手写批注、调用 SAI 2 在页面上写字、OCR 搜索。
项目最初由 GPT 6.2 制作，2026-12-09 起由 Claude 接手，以 vibe coding 方式继续开发。用户用中文交流，说明尽量少用术语。

开发电脑：2026-12-16 起在 Windows 上开发，项目在 `D:\Game\ziziNoteKing-Git-0c23450`。
之前在 Linux 上开发（`/home/liu/Documents/GitHub/ziziNoteKing-Git-0c23450`），下面两边的做法都写了，按当前电脑选。

## 打包与发布

- 什么时候提交、推送、发布，听用户的安排。没得到用户同意，不要提交或推送。
- 提交信息用中文，沿用历史风格，例如「更新至 1.2.5：B 键切换鼠标与 EPUB 注释索引」。改程序时照惯例升 `VERSION`。
- Windows exe：按下方「本机打 exe」生成，位置是 `D:\Game\ziziNoteKing-Git-0c23450\installers\ZiziNotes-Setup-<VERSION>-x64.exe`。在 Linux 上打不了 exe。
- deb：在项目根目录运行 `python tools/build_deb.py`（Linux 上是 `python3`），生成 `installers/pageink_<VERSION>-<PACKAGE_REVISION>_all.deb`。
- 发布：推送到 main 会触发 GitHub Actions（`.github/workflows/build.yml`），自动打 exe 和 deb，连同源码发布到对应版本号的 Release（标签就是版本号）。
  版本号没变时，会覆盖同一个 Release 里的文件。用户自己在 GitHub Desktop 里推送也会触发。
  - 命令行推送用 `git push origin main`。没有 gh 命令，靠 Git 自带的凭据管理器（已存用户的 GitHub 账号）。
  - 查 Actions 状态用 `https://api.github.com/repos/U0894Ll/ziziNoteKing-Git-0c23450/actions/runs?head_sha=<完整 SHA>`，短 SHA 查不到。一般 2 分钟内跑完。
  - 跑完后运行 `python tools/build_deb.py` 和 `python tools/collect_installers.py`，把 Release 里的 exe 和本机的 deb 收进 `installers\滋滋笔记大王-<VERSION>\`。
    Actions 失败或 exe 没出来时，要明确告诉用户。

## 本机打 exe（Windows）

在项目根目录依次运行：

1. `powershell -NoProfile -ExecutionPolicy Bypass -File tools\build-windows.ps1`：编译窗口程序和 OCR 小程序。改过 `.cs` 文件时需要。
2. `powershell -NoProfile -ExecutionPolicy Bypass -File tools\prepare-windows-runtime.ps1 -Python python`：下载要随附的 Python 3.12 和依赖，放到 `.build\runtime`。
   要联网，约 1 分钟。`.build\runtime` 已存在且 `requirements.txt` 没变时可以跳过。
3. `.build\runtime\python.exe -B -W ignore::DeprecationWarning packaging\build_windows.py --runtime .build\runtime`：生成 exe，约半分钟。
   打包要用到 msilib，Python 3.13 里已经没有了，但随附的 3.12 还带着，所以这里用它来跑，不用另装 Python 3.12。
   GitHub 上那个还没合并的 `tools/windows-oneclick-build` 分支（用 winget 自动装 3.12）因此用不上了。
4. 第 2 步会改写 `packaging/SOURCES.txt`。打完用 `git checkout -- packaging/SOURCES.txt` 还原，不要提交。

测试打好的 exe 时不要真的安装：
- 先取出里面的 MSI：`[Reflection.Assembly]::ReflectionOnlyLoadFrom(<exe>).GetManifestResourceStream("Pageink.msi")`。
- 再用 `msiexec /a <msi> /qn TARGETDIR=<临时目录>` 解开。
- 然后把 `PAGEINK_DATA` 指向另一个临时目录，用解出来的 `runtime\pythonw.exe Pageink\start.pyw --test` 运行。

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
- EPUB/MOBI 的中文粗体和「黑体」靠 `chinese_fonts.py`（导入 `document_engine` 时自动挂到 MuPDF 的字体查找上）。MuPDF 自带的中文字体没有粗体，而且它按「衬线 / 无衬线」而不是按粗细找备用字体，所以粗体的英文字体被标成无衬线，让其中的中文落到放粗体中文的那一格。
  英文字形和字宽一律用 MuPDF 原来的，分页和已存的高亮位置才不会动。改这里之后，要拿真实的书比较改前改后的分页和字词位置。只认明确叫「黑体」的字体名，汉仪旗黑这类有的书拿来排正文，不能算。
- 外观（1.2.14 起）是「纸、墨、陶」：底色是固定的暖纸色，主题只换强调色。`material.js` 的 `applyAppearance` 算出各级颜色并保证对比度，写到 `<html>` 上；
  `material.css` 管样子，`motion.css` 和 `motion.js` 管动画。`app.css` 开头那份颜色只是脚本运行前的默认值，改底色时两处都要改，`sites/ReaderWindow.cs` 里启动时的底色也要跟着改。
  大标题用 `--serif`，正文和按钮用雅黑。桌面窗口的边框颜色由页面用 `surface:#rrggbb` 消息告诉外壳。
- 动画：只在 `<html data-motion=on>` 时运行（设置里关掉、系统要求减少动画、低配模式时是 `off`）。只动 `translate`、`scale`、`opacity` 这类不用重排的属性。
  书页 `.paper` 的 `transform` 留给缩放，动画不要用它。书页滑入时位置是偏的，要量书页位置用 `restingRect`，不要直接用 `getBoundingClientRect`；按下、缩放前由 `pagesHere()` 立刻到位。
  弹窗和小窗关闭时还会显示约 0.15 秒，判断是否打开要看 `open` / `:popover-open`，不能看是否可见。摆放小窗用 `offsetWidth`，它不受放大动画影响。
- 「低配设备模式」：前端用 `lowPower()` 判断（设置里可选自动 / 开启 / 关闭），新增耗性能的功能时考虑在这个模式下减量。
- 文件管理器「打开方式」：`launcher.cs` 把文件路径传给 `start.pyw`，`file_open.py` 负责导入、交给已打开的窗口（`instance.json` + `/api/remote-open`），页面用 `/api/wait-open` 长轮询接收。
- 新增前端文件：要同时加进 `reader.py` 的 `STATIC` 白名单和 `web/index.html`，否则会 404。
- 新增批注类型或工具模式：`reader.py` 的 `/api/mark` 和 `reader_settings.save_settings` 里各有一份白名单。
- 书里自带的链接：`/api/page` 的 `links`（PDF 由 `reader.py` 的 `pdf_links`，EPUB/MOBI 由 `epub_notes.page_refs`），前端 `pages.js` 的 `buildPageLinks` 盖上透明按钮，只在阅读和抓手模式下能点。
  PDF 链接的位置 MuPDF 已经按页面旋转转好，不像文字要再乘 `rotation_matrix`；跳转目标统一用 `resolve_link` 求，`get_links` 里命名目标的 y 是从页底量的。
  EPUB 里标成注释的链接，读起来不像注释编号、目标也不像注释时按普通链接处理（有的书把目录每一行都标成 noteref）。
- 全书搜索（侧栏「搜索」、Ctrl+F）：`book_search.py` 在后台线程里把每页文字读一遍，压缩后存进 `book_text` 表，并给最近两本书各留一份在内存里，所以每次搜索只要几毫秒。打开书 2.5 秒后会先读一遍（低配模式不读）。
  EPUB 按「分页引擎 + 字号」存，换字号后会重读。扫描版 PDF 用 OCR 识别过的页会并进来。
  后台用的文字和 `page_data` 的字形必须同一顺序（`SEARCH_FLAGS`），`book_search.folded` 和 `search.js` 的 `foldSearch` 也必须一致（去空白、不分大小写、全角字母数字当半角、一个字对一个字），前端才能在页面上标出第几处。
- 手写是涂鸦，不是笔记（用户要的是 SAI 2 的手感，不要 OneNote 那种一笔一个元素）：手写笔 `ink`、自由荧光笔 `marker`、橡皮擦 `wipe` 都由 `web/ink-stroke.js` 按先后画在每页的一张画布上，用 `isPaint` 判断。
  它们不能点选、没有右键菜单和批注窗口，也不进笔记列表和 Markdown；只有旧版本里打过字的笔迹还列出来，免得丢字。不要再给单独一笔加这类功能。
  数据库里存的是笔的走法（`marks` 表，按 `rowid` 即先后顺序重画），所以放大后依然清晰。顺序不能乱，否则橡皮擦会擦错：成批删除时从最新的删起，撤销才能按原顺序放回。
  `points` 第三个数：有 `widths` 的是笔尖粗细比例，没有的是旧笔迹的压感（`nibShare`）。
  橡皮擦只擦手写；划过的地方没有手写时，才把碰到的高亮和图形整个去掉。
  导出 PDF 时由 `pdf_export.py` 的 `place_paint` 画成一层平面图画（擦掉的部分用蒙版遮住），曲线算法要和 `ink-stroke.js` 的 `paintSpots` 保持一致。
- 缩放（滚轮、Ctrl+滚轮、双指、按钮都走 `pages.js`）：缩放当中 `zoomTo` 只用 `transform` 放大已经画好的页，停 160 毫秒后 `settleZoom` 才真正重排、重画。
  缩放当中不要读写版面尺寸，也不要让每一步都重排，否则又会卡。要用到真实版面的操作（按下、翻页、滚动、改窗口大小）先调用 `settleZoom()`。
  `zoomTo` 算出的位置必须和重排后的一致（含滚动条占的宽度），不然停下时画面会跳。改了 `#viewport` 的内边距、页间距 `flowGap` / `spreadGap` 之后要重新核对。
  页宽直接写在元素上，不要改回 CSS 变量：变量会传给页上几千个透明文字，每一步都要全部重算。透明文字只在 `buildText` 里按 1000 像素宽排一次，之后整层缩放（`fitText`）。
- 当前章节用 `app.js` 的 `chapterAt` 求，它按起始页找最近的一章。有的书目录不按页码排，不能取「目录里最后一个页码不超过当前页的条目」。
- 撤销与重做：`saveMark` 传同一个 `group` 的修改（如「清空本页手写」）会作为一步撤销；`state.future` 是重做栈，任何新的批注修改都会清空它。
- 打包只收 `Pageink/*.py`、`Pageink/web/*` 和指定文件。新增子文件夹或其他类型的文件，要同步修改 `tools/build_deb.py` 和 `packaging/build_windows.py`。
- Linux 与 Windows 两条路径都要顾及，Windows 专有调用（`ctypes.windll`、`.exe`）要放在 `os.name == "nt"` 分支里。
- `ocr_engine.cs` 直接往标准输出和标准错误写 UTF-8，不要再用 `Console.OutputEncoding`：没有控制台窗口时它会崩溃，1.2.9 及以前的 Windows 版 OCR 都因此失效。
  它编译成控制台程序（`build-windows.ps1` 里给它传 `'exe'`），`ocr.py` 调用时带 `CREATE_NO_WINDOW`，所以不会弹黑窗。
  出错时 `ocr.py` 的 `helper_error` 只取第一行给用户看，并兼容 .NET 用系统编码（GBK）写的崩溃信息。
- 测试 Windows OCR：把一页渲染成图片，再做成只有图片的 PDF 导入，调用 `/api/ocr-page`。自带教程有文字层，不会触发 OCR。
- 数位笔在 Chromium/WebView2 里按手指处理：只要 `touch-action` 允许平移，笔一拖动，浏览器就会接管成自己的滚动，并给我们发 `pointercancel`。
  要自己处理笔的拖动，得在笔悬停时就把 `touch-action` 设成 `none`（落笔那一刻才设就来不及了）。
  抓手用的是 `hand.js` 的 `penNear`，笔划荧光用的是 `pen-highlight.js` 的 `penContact`。用户的数位板按笔上报（没开「兼容以鼠标上报的数位板」）。
- 空格只归抓手：`hand.js` 在捕获阶段拦下空格，不让它按下有焦点的按钮（关掉窗口后焦点会回到「设置」这类按钮上）。只有正在打字的输入框和打开的对话框里保留空格原来的作用。
  鼠标中键在 Windows 上留给浏览器自带的自动滚动，不要对中键的 `pointerdown` / `mousedown` 调用 `preventDefault`；Linux 的浏览器没有这个功能，才用中键拖动书页。
- 用内置浏览器测试时，窗口不在屏幕上，`requestAnimationFrame` 几乎不跑。测惯性滑行这类动画，要临时把它换成 16 ms 的定时器。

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
