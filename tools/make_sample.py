"""Build the selectable, bookmarked quick-start guide bundled with the reader."""
from pathlib import Path

import pymupdf as pdf

APP = Path(__file__).resolve().parents[1] / "Pageink"
TITLE = "滋滋笔记大王使用教程"
CHAPTERS = [
    ("从书架开始", "打开书，做一条笔记，再回到原页。", [
        ("打开第一本书", "点击「打开书籍」，选择 PDF、EPUB 或 MOBI 文件。\n书架显示封面；点击一本书，就能进入阅读页。"),
        ("让书架读取整个文件夹", "打开右上角「设置」，在主页设置里选书架文件夹。\n回到书架，用搜索框输入书名，或按文件格式筛选。"),
        ("给课程建一个组", "点格式栏右侧的加号建组，再从书籍菜单把书加入组。\n一本书可以属于多个组，也能继续在「全部」中找到。"),
    ]),
    ("找到想读的那一页", "用这份教程练习跳页和缩放。", [
        ("目录与书签", "在侧栏「目录」点一个章节试试。页上方的书签按钮\n可以记下当前位置；以后从侧栏「书签」点回这一页。"),
        ("翻页与缩放", "轻按一下 Alt 前进一页。按住空格并拖动可以平移；\n按住 Ctrl 滚动鼠标滚轮，只会改变书页大小。"),
        ("选择阅读布局", "在「设置」的翻页选项里切换连续滚动或单页阅读。\n读跨页插图时可开启 PDF 双页并排，侧栏缩略图可跳页。"),
    ]),
    ("高亮，然后写下想法", "请直接在这一页试写。", [
        ("选中一句话", "在阅读模式下，拖动选中下面这句练习文本，再用荧光笔标记。\n练习文本：下次复习时，先看我写下的问题。"),
        ("点高亮，写笔记", "用鼠标左键点刚才的高亮，输入「我想复习第三页」。\n保存后打开侧栏「笔记」，点这条记录，检查能否回到原处。"),
        ("用笔或数位板", "在工具栏切换到手写工具，选颜色和粗细，在下方画个勾。\n写完切回阅读模式，继续选择文字或拖动书页。"),
    ]),
    ("在扫描件里找文字", "扫描页上的字可能只是图片。", [
        ("先判断是否需要 OCR", "找一本扫描 PDF，试着选中正文。如果整行都选不中，\n打开「OCR 与搜索」，对当前页进行文字识别。"),
        ("用熟悉的词验证结果", "先挑清楚的标题，搜索其中连续的几个字。点搜索结果\n回到原页，再核对上下文；人名、公式尤其值得对照原图。"),
        ("逐页识别或整本识别", "只读一章时可以边读边识别；需要检索全书时再选整本。\n识别依赖本机语言组件，识别后的结果保存在本机。"),
    ]),
    ("复习与导出", "用两个不同的文件保留复习成果。", [
        ("导出文字笔记", "在阅读侧栏底部点「导出文字笔记」，保存 Markdown 文件。\n打开它，找到第三页写下的那条笔记。"),
        ("导出带批注的 PDF", "在 PDF 阅读页选择「导出批注 PDF」，另存一份文件。\n用另一个 PDF 阅读器打开，检查高亮、手写和页码。"),
        ("最后做一次小练习", "给这一页加书签，在第三页补一条笔记，再从书架重新打开\n本教程。如果能找回书签和笔记，你就完成了第一次复习。"),
    ]),
]
ink = (0.12, 0.17, 0.18)
teal = (0.10, 0.35, 0.34)
doc = pdf.open()
for number, (chapter, intro, sections) in enumerate(CHAPTERS, 1):
    page = doc.new_page(width=520, height=710)
    def line(x, y, value, size, color=ink):
        page.insert_text((x, y), value, fontname="china-s", fontsize=size, color=color)
    page.draw_rect((0, 0, 520, 212), fill=(0.88, 0.94, 0.91), color=None)
    line(36, 44, "滋滋笔记大王  /  使用教程", 15, teal)
    line(36, 115, chapter, 36)
    line(38, 166, intro, 16, teal)
    for idx, (label, body) in enumerate(sections):
        top = 267 + idx * 124
        line(36, top, label, 19, teal)
        for offset, row in enumerate(body.splitlines()):
            assert len(row) * 13 <= 448, row
            line(36, top + 33 + offset * 23, row, 13)
    page.draw_line((36, 651), (484, 651), color=teal, width=0.6)
    line(36, 680, TITLE, 11, teal)
    page.insert_text((447, 680), f"{number} / {len(CHAPTERS)}", fontsize=11, color=teal)
doc.set_toc([[1, chapter, n] for n, (chapter, _, _) in enumerate(CHAPTERS, 1)])
doc.set_metadata({"title": TITLE, "author": "滋滋笔记大王"})
doc.save(APP / "sample.pdf", garbage=4, deflate=True, no_new_id=True)
doc.close()
