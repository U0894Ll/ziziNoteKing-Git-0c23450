"""Reflow the book and its text highlights together in one database transaction."""
from bisect import bisect_right
from collections import defaultdict
from itertools import accumulate
import json

DEFAULT_SIZE = 14
SIZES = (10, 12, 14, 16, 18, 20, 24, 28, 32)
# Stored page counts are only valid for this typesetting box: change it whenever layout() changes.
# "+cjk" marks the font hooks of chinese_fonts.py, which keep widths but could still move a page.
SIGNATURE = "480x680@14+cjk"


def layout(doc, size):
    # A narrower typesetting area also enlarges text in books that set absolute CSS sizes.
    scale = DEFAULT_SIZE / size
    doc.layout(width=480 * scale, height=680 * scale, fontsize=DEFAULT_SIZE)


def chapter_ends(doc):
    return tuple(accumulate(doc.chapter_page_count(i) for i in range(doc.chapter_count)))


def location(ends, page):
    chapter = bisect_right(ends, page)
    return chapter, page - (ends[chapter - 1] if chapter else 0)


def chapter_text(doc, chapter, ends, read_page):
    """Index printed glyphs in reading order, ignoring whitespace introduced by wrapping."""
    chars, glyphs = [], []
    start = ends[chapter - 1] if chapter else 0
    for p in range(start, ends[chapter]):
        for line, row in enumerate(read_page(doc.load_page((chapter, p-start)))['lines']):
            for char, *box in row:
                for value in char:
                    if not value.isspace() and value != '\u00ad':
                        chars.append(value)
                        glyphs.append((p, line, box))
    return ''.join(chars), glyphs


def anchor_mark(mark, chapter, text, glyphs):
    boxes = mark['rects']
    runs = []
    for i, (page, line, (x, y, right, bottom)) in enumerate(glyphs):
        if page != mark['page']:
            continue
        cx, cy = (x + right)/2, (y + bottom)/2
        if any(a <= cx <= c and b <= cy <= d for a,b,c,d in boxes):
            if runs and runs[-1][1] == i:
                runs[-1][1] += 1
            else:
                runs.append([i, i+1])
    if not runs:
        raise ValueError('有一处旧高亮无法定位到文字，本次字号调整已取消。')
    return {'chapter': chapter, 'runs': [[a,text[a:b]] for a,b in runs]}


def reproject(mark, text, glyphs):
    pages = {}
    for offset, quote in mark['epubAnchor']['runs']:
        if not text.startswith(quote, offset):
            before = text.rfind(quote, 0, offset+len(quote))
            after = text.find(quote, offset)
            candidates = [n for n in (before,after) if n >= 0]
            if not candidates:
                raise ValueError('新排版中无法定位原高亮，本次字号调整已取消。')
            offset = min(candidates, key=lambda n: abs(n-offset))
        previous = None
        for page,line,box in glyphs[offset:offset+len(quote)]:
            rects = pages.setdefault(page, [])
            if previous != (page,line):
                rects.append(box.copy())
            else:
                r = rects[-1]
                r[:] = [min(r[0],box[0]), min(r[1],box[1]), max(r[2],box[2]), max(r[3],box[3])]
            previous = page,line
    parts = [{'page':p, 'rects':rs} for p,rs in sorted(pages.items())]
    mark.update(parts[0])
    mark['continuations'] = parts[1:]


def resize(con, key, doc, new_size, current, read_page, old_ends=None):
    """Re-typeset at new_size and move marks and the reading position along. Returns the new chapter ends."""
    if not doc.is_reflowable:
        raise ValueError('这本书使用固定版式，请使用页面缩放。')
    old_ends = old_ends or chapter_ends(doc)
    marks = [json.loads(row[0]) for row in con.execute('SELECT body FROM marks WHERE book=?', (key,))]
    bookmarks = {m['page'] for m in marks if m['kind']=='bookmark'} | {current}
    positions = {n: doc.make_bookmark(location(old_ends,n)) for n in bookmarks}
    by_chapter = defaultdict(list)
    for mark in marks:
        if mark['kind']=='highlight':
            chapter = location(old_ends,mark['page'])[0]
            by_chapter[chapter].append(mark)
    for chapter, group in by_chapter.items():
        unanchored = [m for m in group if not m.get('epubAnchor')]
        if unanchored:
            text, glyphs = chapter_text(doc,chapter,old_ends,read_page)
            for mark in unanchored:
                mark['epubAnchor'] = anchor_mark(mark,chapter,text,glyphs)

    layout(doc,new_size)
    ends = chapter_ends(doc)
    for n, bookmark in positions.items():
        chapter, page = doc.find_bookmark(bookmark)
        if not 0 <= chapter < len(ends) or not 0 <= page < doc.chapter_page_count(chapter):
            raise ValueError('无法恢复原阅读位置，本次字号调整已取消。')
        positions[n] = (ends[chapter-1] if chapter else 0) + page
    for chapter, group in by_chapter.items():
        text, glyphs = chapter_text(doc,chapter,ends,read_page)
        for mark in group:
            reproject(mark,text,glyphs)
    for mark in marks:
        if mark['kind']=='bookmark':
            mark['page'] = positions[mark['page']]
        elif mark['kind']!='highlight':
            continue
        con.execute('UPDATE marks SET page=?,body=? WHERE book=? AND id=?',
                    (mark['page'],json.dumps(mark,ensure_ascii=False),key,mark['id']))
    toc = [r[:3] for r in doc.get_toc() if 0 < r[2] <= ends[-1]]
    con.execute('UPDATE books SET pages=?,page=?,toc=? WHERE id=?',
                (ends[-1],positions[current],json.dumps(toc,ensure_ascii=False),key))
    con.execute('INSERT OR REPLACE INTO epub_fonts(book,size) VALUES(?,?)',(key,new_size))
    return ends
