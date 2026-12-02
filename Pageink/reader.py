"""Local-only reading room. Imported books and annotations live in the user's profile."""
import hashlib
import hmac
import io
import json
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
from contextlib import closing
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlsplit

from document_engine import fitz
from PIL import Image
from shelf import FolderShelf, choose_folder
from covers import cover_jpeg
from pdf_export import export_pdf
import collections_store
import reader_settings
from ocr import PageIndex, needs_ocr
from website_window import WebsiteWindow
from reading_clock import ReadingClock
from sai_psd import write_psd, fix_legacy_template

APP = Path(__file__).resolve().parent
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
# Public web assets only. Group by MIME type so newly added scripts need one entry.
STATIC = {
    "index.html": "text/html; charset=utf-8",
    "icon.png": "image/png",
    "study-cover.jpg": "image/jpeg",
    **dict.fromkeys(("app.css", "shelf.css", "custom.css", "material.css", "reading.css"), "text/css"),
    **dict.fromkeys((
        "icons.js", "pdf-tools.js", "app.js", "annotations.js", "pages.js", "hand.js", "material.js", "shelf-custom.js", "recognition.js",
        "reading.js", "window.js", "settings.js", "shelf-ui.js", "selection.js", "settings-search.js", "context-menu.js",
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
        """)
    with closing(db()) as con, con:
        collections_store.initialize(con)
        INDEX.initialize(con)
        ReadingClock.initialize(con)
    SHELF.initialize()
    with closing(db()) as con:
        seeded = con.execute("SELECT 1 FROM settings WHERE key='quick_start_seeded'").fetchone()
    if not seeded:
        guide = APP / "sample.pdf"
        with guide.open("rb") as source:
            import_book("滋滋笔记大王使用教程.pdf", source, guide.stat().st_size)
        with closing(db()) as con, con:
            con.execute("INSERT OR IGNORE INTO settings VALUES('quick_start_seeded','1')")


def book_list():
    with closing(db()) as con:
        return [dict(r) for r in con.execute("SELECT id,title,ext,pages,page FROM books ORDER BY seen DESC")]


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
                if doc.is_reflowable:
                    doc.layout(width=480, height=680, fontsize=14)
                pages = doc.page_count
                if not pages:
                    raise ValueError("没有可读页面。")
                toc = [row[:3] for row in doc.get_toc() if 0 < row[2] <= pages]
                title = (doc.metadata or {}).get("title") or Path(name).stem
            os.replace(tmpname, BOOKS / (key + ext))
            con.execute("INSERT INTO books VALUES(?,?,?,?,?,0,?)", (key,title,ext,pages,json.dumps(toc),time.time() if manual else 0))
            if manual:
                con.execute("INSERT OR IGNORE INTO manual_books VALUES(?)",(key,))
        return key
    finally:
        tmpname.unlink(missing_ok=True)

SHELF = FolderShelf(DATA,db,import_book)
GUIDE_ID = hashlib.sha256((APP / "sample.pdf").read_bytes()).hexdigest()

def book_info(key):
    with closing(db()) as con:
        r = con.execute("SELECT * FROM books WHERE id=?", (key,)).fetchone()
        if not r:
            raise ValueError("书籍不存在。")
        book = dict(r)
        book["toc"] = json.loads(book["toc"])
        book["marks"] = [json.loads(x[0]) for x in con.execute("SELECT body FROM marks WHERE book=? ORDER BY page,rowid", (key,))]
        return book


def open_book(key):
    with closing(db()) as con:
        row = con.execute("SELECT ext FROM books WHERE id=?", (key,)).fetchone()
    if not row:
        raise ValueError("书籍不存在。")
    doc = fitz.open(BOOKS / (key + row[0]))
    if doc.is_reflowable:
        doc.layout(width=480, height=680, fontsize=14)
    return doc


def page_data(page):
    # PDF text coordinates precede page rotation. Map individual glyphs into display space.
    w, h = page.rect.width, page.rect.height
    lines = []
    for block in page.get_text("rawdict", flags=fitz.TEXTFLAGS_RAWDICT & ~fitz.TEXT_PRESERVE_IMAGES)["blocks"]:
        for line in block.get("lines", []):
            chars = []
            for span in line["spans"]:
                for char in span["chars"]:
                    rect = fitz.Rect(char["bbox"]) * page.rotation_matrix
                    chars.append([char["c"], *[round(v, 6) for v in (rect.x0/w,rect.y0/h,rect.x1/w,rect.y1/h)]])
            if chars:
                lines.append(chars)
    return {"width":w,"height":h,"lines":lines}


INDEX = PageIndex(db,open_book,page_data,LOCK,DATA)
SITES = WebsiteWindow()
CLOCK = ReadingClock(db)


def psd_from_page(path, page, returned=None):
    # Two standard RGB layers: the page and a transparent editable ink layer.
    pix = page.get_pixmap(matrix=fitz.Matrix(2,2), colorspace=fitz.csRGB, alpha=False)
    w,h = pix.width,pix.height
    image = Image.frombytes("RGB",(w,h),pix.samples)
    if returned and returned.exists():
        with Image.open(returned) as edited:
            image = edited.convert("RGB")
    write_psd(path, image)


def edit_path(key, n):
    return EDITS / f"{key}-{n+1}.psd"

def latest_edit(key,n):
    psd = edit_path(key,n)
    png = psd.with_suffix(".png")
    return max((p for p in (psd,png) if p.exists()),key=lambda p:p.stat().st_mtime_ns,default=psd)


def import_page_image(key,n,stream,size):
    if not 0<size<=80*1024*1024:
        raise ValueError("请选择小于 80 MB 的页面图片。")
    with Image.open(io.BytesIO(stream.read(size))) as src:
        if src.format not in ("PNG","JPEG") or src.width*src.height>65_000_000:
            raise ValueError("请选择 PNG 或 JPEG 页面图片（最多 6500 万像素）。")
        with LOCK, open_book(key) as doc:
            if not 0<=n<len(doc):
                raise ValueError("页码无效。")
            pix=doc[n].get_pixmap(matrix=fitz.Matrix(2,2),colorspace=fitz.csRGB,alpha=False)
            if abs((src.width/src.height)/(pix.width/pix.height)-1)>.015:
                raise ValueError("图片比例与本页不同。请从 SAI 2 导出完整画布，保留页边。")
            base=Image.frombytes("RGB",(pix.width,pix.height),pix.samples)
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
        if route in ("/api/rescan","/api/shelf-config"):
            result.update(collections_store.extras(db))
        self.send_data(result)

    def get_route(self, route, q):
        if route == "/api/clock":
            return self.send_data(CLOCK.state())
        name = route.strip("/") or "index.html"
        if name in STATIC:
            return self.send_data((APP/"web"/name).read_bytes(),STATIC[name])
        if route == "/api/books":
            return self.send_data({"books": book_list(), "linux": sys.platform.startswith("linux"), **reader_settings.client_settings(db)})
        if route == "/api/shelf":
            SHELF.start()
            return self.send_data({**SHELF.snapshot(),**collections_store.extras(db)})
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
        if route == "/api/export-pdf":
            return self.download_pdf(key)
        with LOCK:
            if route == "/api/book":
                return self.send_data(book_info(key))
            if route == "/api/cover":
                if q.get("original")!="1":
                    with closing(db()) as con:
                        override=con.execute("SELECT image FROM custom_covers WHERE book=?",(key,)).fetchone()
                    if override:
                        return self.send_data(override[0],"image/jpeg")
                if key == GUIDE_ID:
                    return self.send_data((APP/"web"/"study-cover.jpg").read_bytes(),"image/jpeg")
                if len(key)!=64 or any(c not in "0123456789abcdef" for c in key):
                    raise ValueError("无效书籍")
                cache=DATA/"covers"/(key+".jpg")
                if not cache.exists():
                    cache.parent.mkdir(exist_ok=True)
                    with open_book(key) as doc:
                        raw=cover_jpeg(Path(doc.name),doc)
                    with tempfile.NamedTemporaryFile(dir=cache.parent,delete=False) as out:
                        out.write(raw)
                    os.replace(out.name,cache)
                return self.send_data(cache.read_bytes(),"image/jpeg")
            with open_book(key) as doc:
                if route == "/api/page-sizes":
                    return self.send_data([[r.width,r.height] for r in (p.rect for p in doc)])
                n = int(q.get("p",0))
                if not 0 <= n < len(doc):
                    raise ValueError("页码超出范围。")
                p = doc[n]
                path = latest_edit(key,n)
                if route == "/api/page":
                    info = page_data(p)
                    if doc.is_pdf:
                        row=INDEX.cached(key,n)
                        if row is not None and row[0] is not None:
                            info["lines"]=json.loads(row[0])
                            info["recognized"]=True
                        info["needsOcr"]=row is None and needs_ocr(p,info["lines"])
                    info["sai"] = sai_state(path)
                    return self.send_data(info)
                if route == "/api/sai-state":
                    return self.send_data(sai_state(path))
                if route == "/api/image":
                    if q.get("thumbnail") == "1":
                        scale = 192 / max(p.rect.width,p.rect.height)
                        pix = p.get_pixmap(matrix=fitz.Matrix(scale,scale),alpha=False)
                        return self.send_data(pix.tobytes("png"),"image/png")
                    if q.get("edited") == "1" and path.exists():
                        with Image.open(path) as layer:
                            buffer = io.BytesIO()
                            layer.convert("RGB").save(buffer,format="PNG")
                            return self.send_data(buffer.getvalue(),"image/png")
                    zoom = min(6, max(.6,float(q.get("px",1200))/p.rect.width), 3000/max(p.rect.width,p.rect.height))
                    pix = p.get_pixmap(matrix=fitz.Matrix(zoom,zoom),alpha=False)
                    return self.send_data(pix.tobytes("png"),"image/png")
        self.send_error(404)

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
            return SHELF.snapshot()
        if route == "/api/rescan":
            SHELF.start(force=True)
            return SHELF.snapshot()
        if route == "/api/settings":
            reader_settings.save_settings(db, b)
            return True
        key = b["book"]
        with closing(db()) as con, con:
            row = con.execute("SELECT pages FROM books WHERE id=?", (key,)).fetchone()
            n = int(b.get("page",0))
            if not row or not 0 <= n < row[0]:
                raise ValueError("书籍或页码无效。")
            if route == "/api/position":
                con.execute("UPDATE books SET page=?,seen=? WHERE id=?", (n,time.time(),key))
            elif route == "/api/mark":
                mark = b["mark"]
                mid = str(uuid.UUID(mark["id"]))
                if mark["kind"] not in ("highlight","ink","marker","bookmark","rectangle","ellipse","arrow","underline","strikeout"):
                    raise ValueError("批注类型无效。")
                mark["page"] = n
                con.execute("INSERT INTO marks VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body WHERE marks.book=excluded.book AND marks.page=excluded.page",
                            (mid,key,n,json.dumps(mark,ensure_ascii=False)))
            elif route == "/api/delete":
                con.execute("DELETE FROM marks WHERE id=? AND book=?", (b["id"],key))
            elif route == "/api/sai":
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
                    subprocess.Popen([exe,str(path)],cwd=str(Path(exe).parent))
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
    initialize()
    threading.Thread(target=CLOCK.run,daemon=True).start()
    httpd = ThreadingHTTPServer(("127.0.0.1",0), Handler)
    httpd.last_ping = time.monotonic()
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
    def wait_for_client():
        if "--test" not in sys.argv:
            host = APP / "sites" / "PageinkReader.exe"
            try:
                if os.name != "nt":
                    result = None
                else:
                    result = subprocess.run([str(host),url,str(DATA/"ReaderProfile")],cwd=host.parent)
                if result is not None and result.returncode == 3:
                    # Some display drivers lose the rendering process. Retry the same desktop UI in software.
                    env = dict(os.environ)
                    env["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = (
                        env.get("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS","") + " --disable-gpu").strip()
                    result = subprocess.run([str(host),url,str(DATA/"ReaderProfile")],cwd=host.parent,env=env)
            except OSError:
                result = None
            if result is not None and result.returncode == 0:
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
    httpd.serve_forever()


if __name__ == "__main__":
    main()

