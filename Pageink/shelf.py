"""Index a chosen local shelf. File membership is separate from a reader's saved copy."""
import ctypes
import os
import threading
import time
from contextlib import closing
from pathlib import Path

FORMATS = {".pdf", ".epub", ".mobi"}


def choose_folder():
    if os.name != "nt":
        from linux_desktop import choose_folder as pick
        return pick()
    from ctypes import wintypes as wt

    class BrowseInfo(ctypes.Structure):
        _fields_ = [("owner", wt.HWND), ("root", ctypes.c_void_p), ("display", wt.LPWSTR),
                    ("title", wt.LPCWSTR), ("flags", wt.UINT), ("callback", ctypes.c_void_p),
                    ("param", wt.LPARAM), ("image", ctypes.c_int)]
    ole = ctypes.windll.ole32
    initialized = ole.OleInitialize(None) in (0, 1)
    shell = ctypes.windll.shell32
    shell.SHBrowseForFolderW.restype = ctypes.c_void_p
    name = ctypes.create_unicode_buffer(32768)
    foreground=ctypes.windll.user32.GetForegroundWindow
    foreground.restype=wt.HWND
    info = BrowseInfo(foreground(), None, ctypes.cast(name, wt.LPWSTR), "选择存放 PDF、EPUB 或 MOBI 的文件夹", 0x41, None, 0, 0)
    pidl = None
    try:
        pidl = shell.SHBrowseForFolderW(ctypes.byref(info))
        if pidl and shell.SHGetPathFromIDListW(ctypes.c_void_p(pidl), name):
            return name.value
        return ""
    finally:
        if pidl:
            ole.CoTaskMemFree(ctypes.c_void_p(pidl))
        if initialized:
            ole.OleUninitialize()


class FolderShelf:
    def __init__(self, data, db, importer):
        self.data = data
        self.db = db
        self.importer = importer
        self.guard = threading.Lock()
        self.running = False
        self.last = 0
        self.status = ""
        self.errors = []

    def initialize(self):
        with closing(self.db()) as con, con:
            con.executescript("""
                CREATE TABLE IF NOT EXISTS manual_books(book TEXT PRIMARY KEY);
                CREATE TABLE IF NOT EXISTS shelf_details(
                    book TEXT PRIMARY KEY, description TEXT NOT NULL DEFAULT '', hidden INTEGER NOT NULL DEFAULT 0);
                CREATE TABLE IF NOT EXISTS shelf_files(root TEXT,path TEXT,size INTEGER,mtime INTEGER,book TEXT,
                                                      PRIMARY KEY(root,path));
                CREATE INDEX IF NOT EXISTS shelf_by_book ON shelf_files(book,root);
            """)
            if not con.execute("SELECT 1 FROM settings WHERE key='shelf_migrated'").fetchone():
                con.execute("INSERT OR IGNORE INTO manual_books SELECT id FROM books")
                con.execute("INSERT INTO settings VALUES('shelf_migrated','1')")

    def config(self):
        with closing(self.db()) as con:
            vals = dict(con.execute("SELECT key,value FROM settings WHERE key IN ('folder','recursive')"))
        return vals.get("folder",""), vals.get("recursive","1")=="1"

    def configure(self, folder, recursive):
        value = folder.strip().strip('"')
        if value:
            p = Path(value).expanduser()
            if not p.is_absolute() or not p.is_dir():
                raise ValueError("找不到这个文件夹，请选择已有的本地文件夹。")
            value = str(p.resolve())
            if Path(value).is_relative_to(self.data.resolve()):
                raise ValueError("请选择自己的书籍文件夹，程序数据目录不能用作书架。")
        with closing(self.db()) as con, con:
            con.executemany("INSERT OR REPLACE INTO settings VALUES(?,?)",
                            [("folder",value),("recursive",str(int(bool(recursive))))])
        self.start(force=True)

    def snapshot(self):
        root, recursive = self.config()
        with closing(self.db()) as con:
            books = [dict(r) for r in con.execute("""
                SELECT b.id,b.title,b.ext,b.pages,b.page,b.seen,COALESCE(d.description,'') AS description,
                       EXISTS(SELECT 1 FROM shelf_files s WHERE s.root=? AND s.book=b.id) AS inFolder
                FROM books b LEFT JOIN shelf_details d ON d.book=b.id
                WHERE COALESCE(d.hidden,0)=0 AND (EXISTS(SELECT 1 FROM manual_books m WHERE m.book=b.id)
                  OR EXISTS(SELECT 1 FROM shelf_files s WHERE s.root=? AND s.book=b.id))
                ORDER BY b.seen DESC,b.title COLLATE NOCASE,b.id""",(root,root))]
        with self.guard:
            return dict(books=books,folder=root,recursive=recursive,scanning=self.running,
                        status=self.status,errors=self.errors)

    def edit_book(self, key, operation, description=None):
        with closing(self.db()) as con, con:
            if not con.execute("SELECT 1 FROM books WHERE id=?", (key,)).fetchone():
                raise ValueError("书籍不存在")
            if operation == "remove":
                con.execute("INSERT INTO shelf_details(book,hidden) VALUES(?,1) "
                            "ON CONFLICT(book) DO UPDATE SET hidden=1", (key,))
            elif operation == "description" and isinstance(description, str):
                con.execute("INSERT INTO shelf_details(book,description) VALUES(?,?) "
                            "ON CONFLICT(book) DO UPDATE SET description=excluded.description", (key, description))
            else:
                raise ValueError("未知书籍操作")

    def start(self, force=False):
        root, recursive = self.config()
        with self.guard:
            if self.running:
                return
            if not root:
                self.status = ""
                self.errors = []
                return
            if not force and time.monotonic()-self.last < 12:
                return
            self.running = True
            self.status = "正在扫描…"
            self.errors = []
        threading.Thread(target=self._run,args=(root,recursive),daemon=True).start()

    def _run(self, root, recursive):
        problems = []
        result = []
        try:
            if not Path(root).is_dir():
                raise OSError("文件夹暂时不可访问，已保留上次书目。")
            with closing(self.db()) as con:
                cache = {r["path"]:r for r in con.execute("SELECT * FROM shelf_files WHERE root=?", (root,))}
            def listing_error(err):
                raise err
            for current, dirs, names in os.walk(root,onerror=listing_error,followlinks=False):
                if self.config() != (root,recursive):
                    return
                dirs[:] = [n for n in dirs if recursive and not (Path(current)/n).is_junction()
                           and not (Path(current)/n).is_symlink() and (Path(current)/n).resolve()!=self.data.resolve()]
                for name in names:
                    path = Path(current)/name
                    if path.suffix.lower() not in FORMATS or path.is_symlink():
                        continue
                    entry = str(path)
                    old = cache.get(entry)
                    try:
                        info = path.stat()
                        sig = (info.st_size,info.st_mtime_ns)
                        if old and sig==(old["size"],old["mtime"]):
                            key = old["book"]
                        else:
                            with path.open("rb") as f:
                                key = self.importer(name,f,info.st_size,manual=False)
                        result.append((root,entry,*sig,key))
                    except Exception as ex:
                        problems.append(f"{name}：{ex}")
                        if old:
                            result.append((root,entry,old["size"],old["mtime"],old["book"]))
            if self.config() != (root,recursive):
                return
            with closing(self.db()) as con, con:
                con.execute("DELETE FROM shelf_files WHERE root=?",(root,))
                con.executemany("INSERT INTO shelf_files VALUES(?,?,?,?,?)",result)
            message = f"文件夹内 {len(result)} 个书籍文件"
        except OSError as ex:
            message = str(ex)
        finally:
            changed = self.config() != (root,recursive)
            with self.guard:
                self.running = False
                self.last = time.monotonic()
                self.status = locals().get("message","")
                self.errors = problems
            if changed:
                self.start(force=True)

