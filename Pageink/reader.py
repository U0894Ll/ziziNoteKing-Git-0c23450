"""Local-only reading room. Imported books and annotations live in the user's profile."""
import hashlib
import hmac
import io
import json
import math
import os
import secrets
import shutil
import sqlite3
import struct
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import webbrowser
from bisect import bisect_right
from collections import OrderedDict
from contextlib import closing, nullcontext
from functools import lru_cache
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlsplit

from document_engine import fitz, jpeg_bytes, png_bytes, render_rgb
from app_version import PROJECT_URL, VERSION
from PIL import Image
from shelf import FolderShelf, choose_folder
from covers import cover_jpeg
from pdf_export import export_pdf
import book_search
import collections_store
import epub_layout
import epub_notes
import file_open
import reader_settings
from ocr import PageIndex, needs_ocr
from website_window import WebsiteWindow, bring_to_front
from reading_clock import ReadingClock
from sai_psd import write_psd, fix_legacy_template

APP = Path(__file__).resolve().parent
GUIDE_ID = hashlib.sha256((APP / "sample.pdf").read_bytes()).hexdigest()
if os.name == "nt":
    default_data = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Pageink"
else:
    import linux_desktop
    default_data = linux_desktop.data_directory()
DATA = Path(os.environ.get("PAGEINK_DATA") or default_data)
BOOKS = DATA / "books"
EDITS = DATA / "sai"
TOKEN = secrets.token_urlsafe(32)
LOCK = threading.RLock()
COOKIE = "pageink_" + secrets.token_hex(5)
MAX_BOOK = 512 * 1024 * 1024
FORMATS = {".pdf", ".epub", ".mobi"}
EPUB_MARKS = {"highlight", "bookmark"}
# Public web assets only. Group by MIME type so newly added scripts need one entry.
STATIC = {
    "index.html": "text/html; charset=utf-8",
    "icon.png": "image/png",
    **dict.fromkeys(("app.css", "shelf.css", "custom.css", "material.css", "motion.css", "reading.css", "ink-palette.css", "tools-menu.css", "epub-notes.css"), "text/css"),
    **dict.fromkeys((
        "icons.js", "pdf-tools.js", "app.js", "annotations.js", "pages.js", "hand.js", "motion.js", "material.js", "shelf-custom.js", "recognition.js",
        "reading.js", "window.js", "settings.js", "shelf-ui.js", "selection.js", "pen-highlight.js", "settings-search.js", "context-menu.js", "ink-palette.js", "ink-stroke.js", "tools-menu.js", "epub-notes.js", "search.js",
    ), "text/javascript"),
}


def db():
    conn = sqlite3.connect(DATA / "library.sqlite", timeout=15)
    conn.row_factory = sqlite3.Row
    return conn


def initialize():
    BOOKS.mkdir(parents=True, exist_ok=True)
    EDITS.mkdir(exist_ok=True)
    with closing(db()) as con, con:
        con.executescript("""
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS books(id TEXT PRIMARY KEY,title TEXT,ext TEXT,pages INTEGER,toc TEXT,page INTEGER DEFAULT 0,seen REAL);
        CREATE TABLE IF NOT EXISTS marks(id TEXT PRIMARY KEY,book TEXT,page INTEGER,body TEXT);
        CREATE INDEX IF NOT EXISTS markbook ON marks(book,page);
        CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT);
        CREATE TABLE IF NOT EXISTS reading_progress(book TEXT PRIMARY KEY, percent INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS epub_fonts(book TEXT PRIMARY KEY,size INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS epub_pagination(book TEXT,size INTEGER,engine TEXT NOT NULL,ends TEXT NOT NULL,
                                                   PRIMARY KEY(book,size));
        """)
    with closing(db()) as con, con:
        collections_store.initialize(con)
        INDEX.initialize(con)
        SEARCH.initialize(con)
        ReadingClock.initialize(con)
    SHELF.initialize()
    seed_illustrated_guide()


def seed_illustrated_guide():
    marker = 'bundled_guide:' + GUIDE_ID
    with closing(db()) as con:
        if con.execute("SELECT 1 FROM settings WHERE key=?", (marker,)).fetchone():
            return
    guide = APP / "sample.pdf"
    with guide.open("rb") as source:
        key = import_book("滋滋笔记大王-1.2.4-图文使用教程.pdf", source, guide.stat().st_size, manual=False)
    # Retain any annotations on retired samples for users who reopen their original PDF.
    retired = (
        "8fdf8bae2aaa8924dc25d6b87d6b857f20f7edb02c9b468d7ab89fa278e765e2",
        "6c293a50ffdb89aa18d936bf37ac6b301c2ebd2bc908d0bd51b3487b8cc2109f",
        "1afd2f000812a539ae1c59e1a69d191bdbb7ce6a8147ee7cf3c8a6d2eae7a629",
    )
    with closing(db()) as con, con:
        if not con.execute("INSERT OR IGNORE INTO settings VALUES(?,?)", (marker,key)).rowcount:
            return
        con.execute("INSERT OR IGNORE INTO manual_books VALUES(?)", (key,))
        con.executemany("INSERT INTO shelf_details(book,hidden) SELECT id,1 FROM books WHERE id=? "
                        "ON CONFLICT(book) DO UPDATE SET hidden=1", ((old,) for old in retired))


def book_list():
    with closing(db()) as con:
        return [dict(r) for r in con.execute("SELECT id,title,ext,pages,page FROM books "
            "LEFT JOIN shelf_details ON book=id WHERE COALESCE(hidden,0)=0 ORDER BY seen DESC")]


def import_book(name, source, size, manual=True):
    ext = Path(name).suffix.lower()
    if ext not in FORMATS or size <= 0 or (manual and size > MAX_BOOK):
        raise ValueError("请选择 512 MB 以内的 PDF、EPUB 或 MOBI。")
    digest = hashlib.sha256()
    with tempfile.NamedTemporaryFile(dir=BOOKS, suffix=ext, delete=False) as tmp:
        tmpname = Path(tmp.name)
    try:
        with tmpname.open("wb") as dest:
            remaining = size
            while remaining:
                block = source.read(min(remaining, 1024 * 1024))
                if not block:
                    raise ValueError("文件传输中断。")
                dest.write(block)
                digest.update(block)
                remaining -= len(block)
        key = digest.hexdigest()
        with LOCK, closing(db()) as con, con:
            if con.execute("SELECT 1 FROM books WHERE id=?", (key,)).fetchone():
                if manual:
                    con.execute("INSERT OR IGNORE INTO manual_books VALUES(?)",(key,))
                    con.execute("UPDATE shelf_details SET hidden=0 WHERE book=?", (key,))
                    con.execute("UPDATE books SET seen=? WHERE id=?", (time.time(), key))
                return key
            with fitz.open(tmpname) as doc:
                if doc.needs_pass:
                    raise ValueError("这本书受密码保护，请先提供可以直接打开的副本。")
                ends = None
                if doc.is_reflowable:
                    epub_layout.layout(doc, epub_layout.DEFAULT_SIZE)
                    if ext == ".epub":
                        ends = epub_layout.chapter_ends(doc)
                pages = ends[-1] if ends else doc.page_count
                if not pages:
                    raise ValueError("没有可读页面。")
                toc = [row[:3] for row in doc.get_toc() if 0 < row[2] <= pages]
                title = (doc.metadata or {}).get("title") or Path(name).stem
            os.replace(tmpname, BOOKS / (key + ext))
            con.execute("INSERT INTO books VALUES(?,?,?,?,?,0,?)", (key,title,ext,pages,json.dumps(toc),time.time() if manual else 0))
            if ends:
                store_ends(con, key, epub_layout.DEFAULT_SIZE, ends)
            if manual:
                con.execute("INSERT OR IGNORE INTO manual_books VALUES(?)",(key,))
        return key
    finally:
        tmpname.unlink(missing_ok=True)

SHELF = FolderShelf(DATA,db,import_book)

# Paginating a whole EPUB takes a second or more on slow tablets, so the chapter end pages for
# each font size are measured once and kept, tagged with the MuPDF version that measured them.
PAGINATION = "|".join(fitz.version[:2]) + "|" + epub_layout.SIGNATURE


def stored_ends(con, key, size):
    row = con.execute("SELECT ends FROM epub_pagination WHERE book=? AND size=? AND engine=?",
                      (key, size, PAGINATION)).fetchone()
    return tuple(json.loads(row[0])) if row else None


def store_ends(con, key, size, ends):
    con.execute("INSERT OR REPLACE INTO epub_pagination VALUES(?,?,?,?)", (key, size, PAGINATION, json.dumps(ends)))
    return tuple(ends)


@lru_cache(maxsize=256)
def body_pages(key, size, total):
    path = BOOKS / (key + ".epub")
    boundary = epub_notes.endnote_start(path)
    if boundary:
        chapter, count = boundary
        # The shelf asks for this without holding LOCK; PyMuPDF must never run on two threads.
        with LOCK, closing(db()) as con, con:
            ends = stored_ends(con, key, size)
            if ends is None:
                with fitz.open(path) as doc:
                    if not doc.is_reflowable:
                        return total
                    epub_layout.layout(doc, size)
                    ends = store_ends(con, key, size, epub_layout.chapter_ends(doc))
        if len(ends) == count:
            pages = ends[chapter-1] if chapter else 0
            if 0 < pages < total:
                return pages
    return total


def reading_percent(page, pages):
    return (page + 1) * 100 // pages


def shelf_snapshot():
    snapshot = SHELF.snapshot()
    with closing(db()) as con:
        saved = dict(con.execute("SELECT book,percent FROM reading_progress"))
        fonts = dict(con.execute("SELECT book,size FROM epub_fonts"))
        for book in snapshot["books"]:
            key, page, pages = book["id"], book["page"], book["pages"]
            if book["ext"] == ".epub":
                # Page numbers and progress depend on the font size, so the shelf shows it too.
                book["fontSize"] = fonts.get(key, epub_layout.DEFAULT_SIZE)
            if key in saved or page == 0:
                book["progress"] = saved.get(key, 0)
                continue
            if book["ext"] == ".epub":
                pages = body_pages(key, epub_font(con, key), pages)
            # Older profiles may have only a note page recorded as the last location.
            book["progress"] = reading_percent(page, pages) if page < pages else None
    return snapshot


def book_info(key):
    with closing(db()) as con:
        r = con.execute("SELECT * FROM books WHERE id=?", (key,)).fetchone()
        if not r:
            raise ValueError("书籍不存在。")
        book = dict(r)
        book["toc"] = json.loads(book["toc"])
        marks = (json.loads(x[0]) for x in con.execute("SELECT body FROM marks WHERE book=? ORDER BY page,rowid", (key,)))
        if book["ext"] == ".epub":
            book["fontSize"] = epub_font(con,key)
            book["fontSizes"] = epub_layout.SIZES
            book["bodyPages"] = body_pages(key, book["fontSize"], book["pages"])
            # Keep older annotations in the library while exposing the supported reading tools.
            book["marks"] = [mark for mark in marks if mark["kind"] in EPUB_MARKS]
        else:
            book["marks"] = list(marks)
        return book


def book_format(key):
    with closing(db()) as con:
        row = con.execute("SELECT ext FROM books WHERE id=?", (key,)).fetchone()
    if not row:
        raise ValueError("书籍不存在。")
    return row[0]


def epub_font(con,key):
    row = con.execute("SELECT size FROM epub_fonts WHERE book=?", (key,)).fetchone()
    return row[0] if row else epub_layout.DEFAULT_SIZE


# The last few reflowable books (EPUB, MOBI) stay open and typeset between requests: reopening
# one lays out a whole chapter again for every page and picture shown. Only touched with LOCK held.
TYPESET = OrderedDict()


def open_book(key, expected_font=None, keep=True):
    """Open a book for use in a with-statement, with LOCK held.

    Reflowable books come from TYPESET and stay open afterwards; pass keep=False for a private
    copy that may be re-typeset.
    """
    with closing(db()) as con:
        row = con.execute("SELECT b.ext,f.size FROM books b LEFT JOIN epub_fonts f ON f.book=b.id WHERE b.id=?", (key,)).fetchone()
    if not row:
        raise ValueError("书籍不存在。")
    size = row["size"] or epub_layout.DEFAULT_SIZE
    if expected_font is not None and row["ext"] == ".epub" and int(expected_font) != size:
        raise ValueError("这本书的字号已在其他窗口调整，请重新打开。")
    if keep and (key, size) in TYPESET:
        TYPESET.move_to_end((key, size))
        return nullcontext(TYPESET[key, size])
    doc = fitz.open(BOOKS / (key + row["ext"]))
    if not doc.is_reflowable:
        return doc
    epub_layout.layout(doc,size)
    if not keep:
        return doc
    TYPESET[key, size] = doc
    while len(TYPESET) > 2:
        TYPESET.popitem(last=False)[1].close()
    return nullcontext(doc)


def forget_typeset(key):
    for entry in [entry for entry in TYPESET if entry[0] == key]:
        TYPESET.pop(entry).close()


@lru_cache(maxsize=8)
def page_layout(key):
    # Keep dimensions and chapter offsets between HTTP requests (called with LOCK held).
    with open_book(key) as doc:
        ends = ()
        if Path(doc.name).suffix.lower() == ".epub":
            with closing(db()) as con, con:
                size = epub_font(con, key)
                ends = stored_ends(con, key, size) or store_ends(con, key, size, epub_layout.chapter_ends(doc))
        if doc.is_reflowable:
            count = ends[-1] if ends else len(doc)
            if not count:
                return [], ends
            first = (bisect_right(ends, 0), 0) if ends else 0
            rect = doc.load_page(first).rect
            return [(rect.width, rect.height)] * count, ends
        return [(r.width, r.height) for r in (p.rect for p in doc)], ends


def book_cover(key, original=False):
    """JPEG cover: the user's custom cover unless the original is asked for. Call with LOCK held."""
    if not original:
        with closing(db()) as con:
            override = con.execute("SELECT image FROM custom_covers WHERE book=?", (key,)).fetchone()
        if override:
            return override[0]
    if len(key) != 64 or any(c not in "0123456789abcdef" for c in key):
        raise ValueError("无效书籍")
    cache = DATA / "covers" / (key + ".jpg")
    if not cache.exists():
        cache.parent.mkdir(exist_ok=True)
        with open_book(key) as doc:
            raw = cover_jpeg(Path(doc.name), doc)
        with tempfile.NamedTemporaryFile(dir=cache.parent, delete=False) as out:
            out.write(raw)
        os.replace(out.name, cache)
    return cache.read_bytes()


def page_data(page):
    # PDF text coordinates precede page rotation. Map individual glyphs into display space.
    w, h = page.rect.width, page.rect.height
    rotation = page.rotation_matrix if page.rotation else None
    lines = []
    for block in page.get_text("rawdict", flags=fitz.TEXTFLAGS_RAWDICT & ~fitz.TEXT_PRESERVE_IMAGES)["blocks"]:
        for line in block.get("lines", []):
            chars = []
            for span in line["spans"]:
                for char in span["chars"]:
                    bounds = char["bbox"]
                    if rotation is not None:
                        bounds = fitz.Rect(bounds) * rotation
                    x0, y0, x1, y1 = bounds
                    chars.append([char["c"], round(x0/w, 6), round(y0/h, 6),
                                  round(x1/w, 6), round(y1/h, 6)])
            if chars:
                lines.append(chars)
    return {"width":w,"height":h,"lines":lines}


def pdf_links(page, sizes):
    """The PDF's own links on one page: a place in the document, or a web address."""
    w, h = page.rect.width, page.rect.height
    links = []
    link = page.first_link
    while link:
        current, link = link, link.next
        # Unlike the text, MuPDF gives link boxes already turned with the page.
        box = current.rect
        if box.is_empty or not current.uri:
            continue
        rect = [box.x0/w, box.y0/h, box.x1/w, box.y1/h]
        if current.is_external:
            if epub_notes.web_link(current.uri):
                links.append({"url": current.uri, "rect": rect})
            continue
        try:
            # MuPDF reads both "#page=12&zoom=..." and named destinations, measuring y from the top.
            target, _, y = page.parent.resolve_link(current.uri)
        except (ValueError, TypeError, RuntimeError):
            continue
        if 0 <= target < len(sizes):
            y = y / sizes[target][1] if sizes[target][1] and math.isfinite(y) else 0
            links.append({"page": target, "y": max(0, min(1, y)), "rect": rect})
    return links


SEARCH_DOCS = {}  # PDFs held open while their text is read for search (used under LOCK)
# The same text, in the same order, as page_data gives glyph by glyph, so search.js finds hits on the page.
SEARCH_FLAGS = fitz.TEXTFLAGS_RAWDICT & ~fitz.TEXT_PRESERVE_IMAGES


def search_layout(key):
    """How the book is cut into pages now: "pdf", or the EPUB pagination and text size. Needs no LOCK."""
    with closing(db()) as con:
        row = con.execute("SELECT ext FROM books WHERE id=?", (key,)).fetchone()
        if not row:
            raise ValueError("书籍不存在。")
        return "pdf" if row["ext"] == ".pdf" else PAGINATION + "|" + str(epub_font(con, key))


def search_total(key):
    with LOCK:
        return len(page_layout(key)[0])


def search_pages(key, layout, start, count):
    """The text of `count` pages from `start`, for book_search (runs in its worker thread)."""
    with LOCK:
        if search_layout(key) != layout:
            raise book_search.Stale()
        if layout == "pdf":
            # Opening a large PDF takes tens of milliseconds: keep it open until all its pages are read.
            doc = SEARCH_DOCS.get(key)
            if doc is None:
                doc = SEARCH_DOCS[key] = fitz.open(BOOKS / (key + ".pdf"))
            return [doc[n].get_text("text", flags=SEARCH_FLAGS) for n in range(start, start + count)]
        sizes, ends = page_layout(key)
        with open_book(key) as doc:
            texts = []
            for n in range(start, start + count):
                if ends:
                    chapter = bisect_right(ends, n)
                    page = doc.load_page((chapter, n - (ends[chapter-1] if chapter else 0)))
                else:
                    page = doc.load_page(n)
                texts.append(page.get_text("text", flags=SEARCH_FLAGS))
            return texts


def search_release(key):
    with LOCK:
        doc = SEARCH_DOCS.pop(key, None)
        if doc is not None:
            doc.close()


INDEX = PageIndex(db,open_book,page_data,LOCK,DATA)
SEARCH = book_search.BookSearch(db, search_layout, search_total, search_pages, search_release)
SITES = WebsiteWindow()
CLOCK = ReadingClock(db)
OPENS = file_open.OpenQueue()
INSTANCE = file_open.Instance(DATA)
WINDOW = {"process": None}  # the desktop reader window (Windows), to bring it forward


def open_requested(files):
    """Import books chosen in the file manager and hand them to the reader page."""
    results = []
    for name in files:
        path = Path(name)
        try:
            with path.open("rb") as source:
                results.append({"id": import_book(path.name, source, path.stat().st_size), "name": path.name})
        except Exception as error:  # report every failure on the page instead of losing it in a thread
            results.append({"error": f"{path.name}：{error or '无法打开文件'}"})
    OPENS.put(results)


def psd_from_page(path, page, returned=None):
    # Two standard RGB layers: the page (or a page image returned earlier) and a transparent ink layer.
    if returned and returned.exists():
        with Image.open(returned) as edited:
            image = edited.convert("RGB")
    else:
        image = render_rgb(page)
    write_psd(path, image)


def edit_path(key, n):
    return EDITS / f"{key}-{n+1}.psd"

def latest_edit(key,n):
    psd = edit_path(key,n)
    png = psd.with_suffix(".png")
    return max((p for p in (psd,png) if p.exists()),key=lambda p:p.stat().st_mtime_ns,default=psd)


def import_page_image(key,n,stream,size):
    if book_format(key) == ".epub":
        raise ValueError("EPUB 不支持外部绘图。")
    if not 0<size<=80*1024*1024:
        raise ValueError("请选择小于 80 MB 的页面图片。")
    with Image.open(io.BytesIO(stream.read(size))) as src:
        if src.format not in ("PNG","JPEG") or src.width*src.height>65_000_000:
            raise ValueError("请选择 PNG 或 JPEG 页面图片（最多 6500 万像素）。")
        with LOCK, open_book(key) as doc:
            if not 0<=n<len(doc):
                raise ValueError("页码无效。")
            base=render_rgb(doc[n])
        if abs((src.width/src.height)/(base.width/base.height)-1)>.015:
            raise ValueError("图片比例与本页不同。请从 SAI 2 导出完整画布，保留页边。")
        image=src.convert("RGBA").resize(base.size,Image.Resampling.LANCZOS)
        base.paste(image,mask=image.getchannel("A"))
    p=edit_path(key,n).with_suffix(".png")
    with tempfile.NamedTemporaryFile(dir=EDITS,delete=False) as f:
        name=f.name
    try:
        base.save(name,format="PNG")
        os.replace(name,p)
    finally:
        Path(name).unlink(missing_ok=True)


def sai_state(path):
    return str(path.stat().st_mtime_ns) if path.exists() else ""


class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def send_data(self, data, mime="application/json", code=200):
        if mime == "application/json":
            data = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type",mime)
        self.send_header("Content-Length",str(len(data)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Referrer-Policy","no-referrer")
        self.send_header("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'")
        self.end_headers()
        self.wfile.write(data)

    def handle_task(self):
        url = urlsplit(self.path)
        q = {k:v[0] for k,v in parse_qs(url.query).items()}
        route = url.path
        host = f"127.0.0.1:{self.server.server_port}"
        if self.headers.get("Host") != host:
            return self.send_data({"error":"无效地址"}, code=403)
        if route == "/api/remote-open" and self.command == "POST":
            return self.remote_open()
        if route == "/start" and hmac.compare_digest(q.get("token",""), TOKEN):
            self.send_response(303)
            self.send_header("Set-Cookie", f"{COOKIE}={TOKEN}; HttpOnly; SameSite=Strict; Path=/")
            self.send_header("Referrer-Policy","no-referrer")
            self.send_header("Location","/")
            self.end_headers()
            return
        c = SimpleCookie(self.headers.get("Cookie",""))
        if COOKIE not in c or not hmac.compare_digest(c[COOKIE].value, TOKEN):
            return self.send_data({"error":"请从滋滋笔记大王的启动程序打开。"},code=403)
        if self.command == "POST" and self.headers.get("Origin") != "http://"+host:
            return self.send_data({"error":"无效来源"},code=403)
        if route == "/api/ping":
            self.server.last_ping = time.monotonic()
            return self.send_data(True)
        if self.command == "GET":
            return self.get_route(route,q)
        size = int(self.headers.get("Content-Length","0"))
        if route == "/api/custom-cover":
            return self.send_data(collections_store.set_cover(db,q["id"],q["op"],self.rfile,size))
        if route == "/api/wallpaper":
            result=collections_store.set_wallpaper(db,self.rfile,size,int(q["opacity"]),q["op"])
            return self.send_data(result)
        if route == "/api/return-image":
            import_page_image(q["id"],int(q["p"]),self.rfile,size)
            return self.send_data(True)
        if route == "/api/import":
            key = import_book(unquote(self.headers.get("X-Filename","")),self.rfile,size)
            return self.send_data({"id":key})
        if not 0 < size <= 12_000_000:
            raise ValueError("数据大小不受支持。")
        body = json.loads(self.rfile.read(size))
        if route == "/api/clock":
            return self.send_data(CLOCK.change(body))
        if route == "/api/site-window":
            prefs=json.loads(reader_settings.read_setting(db, "preferences") or "{}")
            SITES.show(DATA,prefs.get("customSiteUrl",""),body.get("brightness"),body.get("accent",""))
            return self.send_data(True)
        if route == "/api/search-index":
            # Start reading the book's text for search ahead of the first search.
            entry = SEARCH.entry(str(body["book"]))
            return self.send_data({"ready": entry.ready})
        if route == "/api/open-link":
            # A web link inside a book: open it in the system browser.
            url = str(body.get("url", ""))
            if not epub_notes.web_link(url) or len(url) > 4096:
                raise ValueError("只能打开网页或邮件链接。")
            if not webbrowser.open_new_tab(url):
                raise ValueError("无法打开默认浏览器。")
            return self.send_data(True)
        if route == "/api/open-project":
            if not webbrowser.open_new_tab(PROJECT_URL):
                raise ValueError("无法打开默认浏览器，请复制项目地址后访问。")
            return self.send_data(True)
        if route == "/api/ocr-page":
            return self.send_data({"lines":INDEX.read(body["book"],int(body["page"]))})
        if route == "/api/ocr-job":
            if body["op"]=="start": INDEX.start(body["book"])
            elif body["op"]=="stop": INDEX.stop(body["book"])
            else: raise ValueError("未知识别操作")
            return self.send_data(INDEX.status(body["book"]))
        if route == "/api/groups":
            return self.send_data(collections_store.update_group(db,body))
        if route == "/api/choose-folder":
            return self.send_data(choose_folder())
        with LOCK:
            result = self.post_route(route,body)
        if route == "/api/sai" and isinstance(result, tuple):
            from sai_view import fit_document
            result = {"fitted":fit_document(*result)}
        if route in ("/api/rescan","/api/shelf-config"):
            result.update(collections_store.extras(db))
        self.send_data(result)

    def remote_open(self):
        """A second launch (file manager "Open with") hands its books to this running reader."""
        if not INSTANCE.authorized(self.headers.get("X-Pageink-Instance")):
            return self.send_data({"error":"无效请求"}, code=403)
        if not OPENS.has_window():
            return self.send_data({"error":"阅读器窗口已关闭"}, code=409)
        size = int(self.headers.get("Content-Length","0"))
        if not 0 < size <= 1_000_000:
            raise ValueError("数据大小不受支持。")
        files = file_open.requested_files(json.loads(self.rfile.read(size)).get("files", []))
        if files:
            threading.Thread(target=open_requested, args=(files,), daemon=True).start()
        process = WINDOW["process"]
        if os.name == "nt" and process is not None:
            bring_to_front(process.pid)
        return self.send_data(True)

    def get_route(self, route, q):
        if route == "/api/clock":
            return self.send_data(CLOCK.state())
        if route == "/api/wait-open":
            return self.send_data(OPENS.take(25, lambda: file_open.connected(self.connection)))
        name = route.strip("/") or "index.html"
        if name in STATIC:
            return self.send_data((APP/"web"/name).read_bytes(),STATIC[name])
        if route == "/api/books":
            return self.send_data({"books": book_list(), "version": VERSION, "projectUrl": PROJECT_URL,
                                   "linux": sys.platform.startswith("linux"), **reader_settings.client_settings(db)})
        if route == "/api/shelf":
            SHELF.start()
            return self.send_data({**shelf_snapshot(),**collections_store.extras(db)})
        if route == "/api/wallpaper":
            with closing(db()) as con:
                row=con.execute("SELECT image FROM shelf_wallpaper WHERE id=1").fetchone()
            if not row: return self.send_data({"error":"未设置壁纸"},code=404)
            return self.send_data(row[0],"image/jpeg")
        key = q["id"]
        if route == "/api/ocr-status":
            return self.send_data(INDEX.status(key))
        if route == "/api/book-search":
            return self.send_data(INDEX.search(key,q.get("q","")))
        if route == "/api/search":
            return self.send_data(SEARCH.search(key,q.get("q","")))
        if route == "/api/export-pdf":
            return self.download_pdf(key)
        # Only the PyMuPDF work happens under LOCK. PNG encoding and the socket write run
        # afterwards, so several pages and thumbnails can be encoded and sent in parallel.
        with LOCK:
            reply = self.book_reply(route, q, key)
        if reply is None:
            return self.send_error(404)
        data, mime = reply
        if isinstance(data, Path):
            with Image.open(data) as layer:
                data = png_bytes(layer.convert("RGB"))
        elif isinstance(data, Image.Image):
            data = jpeg_bytes(data) if mime == "image/jpeg" else png_bytes(data)
        self.send_data(data, mime)

    def book_reply(self, route, q, key):
        """Answer a per-book GET while LOCK is held. Returns (data, mime) or None for an unknown route.

        data may be a Pillow image or the Path of an SAI edit; get_route encodes those to PNG.
        """
        if route == "/api/book":
            return book_info(key), "application/json"
        if route == "/api/page-sizes":
            return page_layout(key)[0], "application/json"
        if route == "/api/sai-state":
            with closing(db()) as con:
                row = con.execute("SELECT ext,pages FROM books WHERE id=?", (key,)).fetchone()
            n = int(q.get("p",0))
            if not row or not 0 <= n < row["pages"]:
                raise ValueError("书籍或页码无效。")
            return ("" if row["ext"] == ".epub" else sai_state(latest_edit(key,n))), "application/json"
        if route == "/api/cover":
            return book_cover(key, q.get("original") == "1"), "image/jpeg"
        if route not in ("/api/page", "/api/image"):
            return None
        with open_book(key,q.get("fontSize")) as doc:
            n = int(q.get("p",0))
            epub = Path(doc.name).suffix.lower() == ".epub"
            sizes, ends = page_layout(key)
            if not 0 <= n < len(sizes):
                raise ValueError("页码超出范围。")
            if ends:
                # Absolute page lookup can paginate every chapter of a freshly opened EPUB.
                chapter = bisect_right(ends, n)
                p = doc.load_page((chapter, n - (ends[chapter-1] if chapter else 0)))
            else:
                p = doc.load_page(n)
            path = None if epub else latest_edit(key,n)
            if route == "/api/page":
                info = page_data(p)
                if doc.is_pdf:
                    info["links"] = pdf_links(p, sizes)
                else:
                    info["noteRefs"], info["links"] = epub_notes.page_refs(doc,p,chapter if ends else None,ends)
                if doc.is_pdf:
                    row=INDEX.cached(key,n)
                    if row is not None and row[0] is not None:
                        info["lines"]=json.loads(row[0])
                        info["recognized"]=True
                    info["needsOcr"]=row is None and needs_ocr(p,info["lines"])
                info["sai"] = sai_state(path) if path else ""
                return info, "application/json"
            if q.get("thumbnail") == "1":
                return render_rgb(p, 192 / max(p.rect.width,p.rect.height)), "image/png"
            if q.get("edited") == "1" and path and path.exists():
                return path, "image/png"
            zoom = min(6, max(.6,float(q.get("px",1200))/p.rect.width), 3000/max(p.rect.width,p.rect.height))
            # Low-power mode asks for JPEG pages, which encode much faster than PNG.
            return render_rgb(p, zoom), ("image/jpeg" if q.get("format") == "jpeg" else "image/png")

    def download_pdf(self,key):
        with tempfile.TemporaryDirectory(dir=DATA) as tmp:
            target=Path(tmp)/"export.pdf"
            with LOCK, open_book(key) as doc:
                book=book_info(key)
                if book["ext"]!=".pdf":
                    raise ValueError("请选择一本 PDF 后导出。")
                edited={}
                for path in EDITS.glob(key+"-*"):
                    page=path.stem[len(key)+1:]
                    if page.isdecimal() and path.suffix in (".png",".psd"):
                        edited[int(page)-1]=latest_edit(key,int(page)-1)
                export_pdf(doc,book["marks"],edited,target)
            self.send_response(200)
            self.send_header("Content-Type","application/pdf")
            self.send_header("Content-Disposition","attachment; filename*=UTF-8''"+quote(book["title"]+"-带批注.pdf",safe=""))
            self.send_header("Content-Length",str(target.stat().st_size))
            self.send_header("Cache-Control","no-store")
            self.end_headers()
            with target.open("rb") as source:
                shutil.copyfileobj(source,self.wfile)

    def post_route(self,route,b):
        if route == "/api/shelf-book":
            SHELF.edit_book(b["book"], b["op"], b.get("description"))
            return True
        if route == "/api/shelf-config":
            SHELF.configure(b["folder"],b.get("recursive",True))
            return shelf_snapshot()
        if route == "/api/rescan":
            SHELF.start(force=True)
            return shelf_snapshot()
        if route == "/api/settings":
            reader_settings.save_settings(db, b)
            return True
        key = b["book"]
        with closing(db()) as con, con:
            row = con.execute("SELECT pages,ext FROM books WHERE id=?", (key,)).fetchone()
            n = int(b.get("page",0))
            if not row or not 0 <= n < row[0]:
                raise ValueError("书籍或页码无效。")
            if row["ext"] == ".epub" and "fontSize" in b and b["fontSize"] != epub_font(con,key):
                raise ValueError("这本书的字号已在其他窗口调整，请重新打开。")
            if route == "/api/epub-font":
                new_size = b.get("size")
                if row["ext"] != ".epub" or new_size not in epub_layout.SIZES:
                    raise ValueError("请选择有效的 EPUB 字号。")
                old_size = epub_font(con,key)
                if new_size != old_size:
                    with open_book(key, keep=False) as doc:
                        ends = epub_layout.resize(con,key,doc,new_size,n,page_data,stored_ends(con,key,old_size))
                    store_ends(con,key,new_size,ends)
                    forget_typeset(key)
                    page_layout.cache_clear()
                return True
            if route == "/api/position":
                pages = body_pages(key, epub_font(con,key), row["pages"]) if row["ext"] == ".epub" else row["pages"]
                if n < pages:
                    con.execute("INSERT OR REPLACE INTO reading_progress(book,percent) VALUES(?,?)",
                                (key,reading_percent(n,pages)))
                con.execute("UPDATE books SET page=?,seen=? WHERE id=?", (n,time.time(),key))
            elif route == "/api/mark":
                mark = b["mark"]
                mid = str(uuid.UUID(mark["id"]))
                if mark["kind"] not in ("highlight","ink","marker","wipe","bookmark","rectangle","ellipse","arrow","underline","strikeout"):
                    raise ValueError("批注类型无效。")
                if row["ext"] == ".epub" and mark["kind"] not in EPUB_MARKS:
                    raise ValueError("EPUB 支持文字高亮、键盘笔记和书签。")
                mark["page"] = n
                con.execute("INSERT INTO marks VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body WHERE marks.book=excluded.book AND marks.page=excluded.page",
                            (mid,key,n,json.dumps(mark,ensure_ascii=False)))
            elif route == "/api/delete":
                con.execute("DELETE FROM marks WHERE id=? AND book=?", (b["id"],key))
            elif route == "/api/sai":
                if row["ext"] == ".epub":
                    raise ValueError("EPUB 不支持外部绘图。")
                exe = reader_settings.read_setting(db, "sai")
                if os.name == "nt" and (not exe or not Path(exe).is_file()):
                    raise ValueError("请先设置 SAI 2 程序路径。")
                path = edit_path(key,n)
                if not path.exists():
                    with open_book(key) as doc:
                        psd_from_page(path,doc[n],path.with_suffix(".png"))
                else:
                    fix_legacy_template(path)
                if os.name == "nt":
                    process = subprocess.Popen([exe,str(path)],cwd=str(Path(exe).parent))
                    return (exe,path,process) if row["ext"] == ".pdf" else True
                else:
                    subprocess.Popen(["xdg-open",str(path)])
                return True
            else:
                raise ValueError("未知操作。")
        return True

    def do_GET(self):
        try:
            self.handle_task()
        except (ConnectionAbortedError,ConnectionResetError,BrokenPipeError):
            pass
        except Exception as exc:
            try:
                self.send_data({"error":str(exc) or "无法打开文件"},code=400)
            except OSError:
                pass

    do_POST = do_GET


def main():
    files = file_open.requested_files(sys.argv[1:])
    # "Open with" while the reader is already open: let that window show the books.
    if files and "--test" not in sys.argv and INSTANCE.hand_off(files):
        return
    initialize()
    threading.Thread(target=CLOCK.run,daemon=True).start()
    httpd = ThreadingHTTPServer(("127.0.0.1",0), Handler)
    httpd.last_ping = time.monotonic()
    INSTANCE.publish(httpd.server_port)
    if files:
        threading.Thread(target=open_requested, args=(files,), daemon=True).start()
    url = f"http://127.0.0.1:{httpd.server_port}/start?token={TOKEN}"
    def open_browser():
        if os.name != "nt":
            return linux_desktop.open_reader(url)
        candidates = [Path(os.environ.get(k,"."))/sub for k in ("ProgramFiles(x86)","ProgramFiles","LOCALAPPDATA") for sub in ("Microsoft/Edge/Application/msedge.exe","Google/Chrome/Application/chrome.exe")]
        browser = next((p for p in candidates if p.is_file()),None)
        if browser:
            subprocess.Popen([str(browser),"--app="+url])
        else:
            webbrowser.open(url)
    def run_window(host, env=None):
        process = subprocess.Popen([str(host),url,str(DATA/"ReaderProfile")],cwd=host.parent,env=env)
        WINDOW["process"] = process
        try:
            return process.wait()
        finally:
            WINDOW["process"] = None
    def wait_for_client():
        if "--test" not in sys.argv:
            host = APP / "sites" / "PageinkReader.exe"
            try:
                result = None if os.name != "nt" else run_window(host)
                if result == 3:
                    # Some display drivers lose the rendering process. Retry the same desktop UI in software.
                    env = dict(os.environ)
                    env["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = (
                        env.get("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS","") + " --disable-gpu").strip()
                    result = run_window(host, env)
            except OSError:
                result = None
            if result == 0:
                httpd.shutdown()
                return
            open_browser()
            httpd.last_ping=time.monotonic()
        while time.monotonic()-httpd.last_ping < 360:
            time.sleep(15)
        httpd.shutdown()
    if "--test" in sys.argv:
        print(url,flush=True)
    threading.Thread(target=wait_for_client, daemon=True).start()
    try:
        httpd.serve_forever()
    finally:
        INSTANCE.withdraw()


if __name__ == "__main__":
    main()

