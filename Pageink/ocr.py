"""Local text recognition and a resumable page index for PDF books."""
import json
import os
import subprocess
import tempfile
import threading
from contextlib import closing
from pathlib import Path

from document_engine import fitz


def needs_ocr(page, lines):
    if not lines:
        return True
    if sum(map(len,lines)) > 24:
        return False
    area=page.rect.get_area()
    return any(fitz.Rect(img["bbox"]).get_area() > area*.55 for img in page.get_image_info())


def helper_error(raw):
    """First line of what ocr_engine.exe reported. Its own messages are UTF-8, but a crash report from
    .NET comes in the system code page (GBK on Chinese Windows), so try both instead of showing mojibake."""
    for encoding in ("utf-8", "mbcs"):
        try:
            text = raw.decode(encoding).strip()
            break
        except (UnicodeDecodeError, LookupError):
            continue
    else:
        text = raw.decode("utf-8", errors="replace").strip()
    return text.splitlines()[0].strip() if text else "请检查 Windows OCR 语言组件"


def text_lines(words):
    lines=[]
    for line in words:
        chars=[]
        for word,left,top,right,bottom in line:
            if not word or right<=left or bottom<=top:
                continue
            if chars and chars[-1][0][-1:].isascii() and chars[-1][0][-1:].isalnum() and word[0].isascii() and word[0].isalnum() and left>chars[-1][3]:
                chars.append([" ",chars[-1][3],top,left,bottom])
            width=(right-left)/len(word)
            for i,char in enumerate(word):
                chars.append([char,round(left+i*width,6),round(top,6),round(left+(i+1)*width,6),round(bottom,6)])
        if chars:
            lines.append(chars)
    return lines


class PageIndex:
    def __init__(self,db,open_book,page_data,doclock,data):
        self.db,self.open_book,self.page_data,self.doclock,self.data=db,open_book,page_data,doclock,data
        self.engine_lock=threading.Lock()
        self.job_lock=threading.Lock()
        self.jobs={}

    def initialize(self,con):
        con.execute("""CREATE TABLE IF NOT EXISTS indexed_pages(
            book TEXT,page INTEGER,content TEXT NOT NULL,geometry TEXT,PRIMARY KEY(book,page))""")

    def cached(self,book,n):
        with closing(self.db()) as con:
            return con.execute("SELECT geometry FROM indexed_pages WHERE book=? AND page=?",(book,n)).fetchone()

    def read(self,book,n):
        with self.engine_lock:
            row=self.cached(book,n)
            if row is not None:
                return json.loads(row[0]) if row[0] is not None else None
            with self.doclock, self.open_book(book) as doc:
                if not doc.is_pdf or not 0<=n<len(doc):
                    raise ValueError("请选择有效的 PDF 书页")
                page=doc[n]
                native=self.page_data(page)["lines"]
                scan=needs_ocr(page,native)
                if scan:
                    scale=min(3,2400/max(page.rect.width,page.rect.height))
                    pix=page.get_pixmap(matrix=fitz.Matrix(scale,scale),colorspace=fitz.csGRAY,alpha=False,annots=False)
                    png=pix.tobytes("png")
            lines=native
            if scan:
                with tempfile.TemporaryDirectory(dir=self.data) as directory:
                    image=Path(directory)/"page.png"
                    image.write_bytes(png)
                    if os.name != "nt":
                        from linux_desktop import recognize
                        lines = text_lines(recognize(image, pix.width, pix.height)) or native
                    else:
                        try:
                            proc=subprocess.run([str(Path(__file__).with_name("ocr_engine.exe")),str(image.resolve())],
                                capture_output=True,timeout=90,creationflags=subprocess.CREATE_NO_WINDOW)
                        except subprocess.TimeoutExpired:
                            raise ValueError("本页识别超时，请重试")
                        if proc.returncode:
                            raise ValueError("OCR 未完成："+helper_error(proc.stderr))
                        lines=text_lines(json.loads(proc.stdout.decode("utf-8-sig"))) or native
            content="\n".join("".join(c[0] for c in line) for line in lines)
            geometry=json.dumps(lines,ensure_ascii=False,separators=(",",":")) if scan else None
            with closing(self.db()) as con, con:
                con.execute("INSERT OR REPLACE INTO indexed_pages VALUES(?,?,?,?)",(book,n,content,geometry))
            return lines if scan else None

    def status(self,book):
        with closing(self.db()) as con:
            row=con.execute("SELECT pages,ext FROM books WHERE id=?",(book,)).fetchone()
            if not row or row[1]!=".pdf":
                raise ValueError("请选择 PDF")
            done=con.execute("SELECT count(*) FROM indexed_pages WHERE book=?",(book,)).fetchone()[0]
        with self.job_lock:
            job=self.jobs.get(book,{})
            return dict(done=done,total=row[0],running=job.get("running",False),error=job.get("error",""))

    def start(self,book):
        total=self.status(book)["total"]
        with self.job_lock:
            if self.jobs.get(book,{}).get("running"):
                return
            stop=threading.Event()
            job=self.jobs[book]=dict(running=True,stop=stop,error="")
        def work():
            try:
                with closing(self.db()) as con:
                    existing={r[0] for r in con.execute("SELECT page FROM indexed_pages WHERE book=?",(book,))}
                for n in range(total):
                    if stop.is_set(): break
                    if n not in existing: self.read(book,n)
            except Exception as e:
                with self.job_lock: job["error"]=str(e)
            finally:
                with self.job_lock: job["running"]=False
        threading.Thread(target=work,daemon=True).start()

    def stop(self,book):
        with self.job_lock:
            if book in self.jobs:self.jobs[book]["stop"].set()

    def search(self,book,query):
        terms=query.strip().casefold()
        if not terms or len(terms)>200:return []
        hits=[]
        with closing(self.db()) as con:
            for n,content in con.execute("SELECT page,content FROM indexed_pages WHERE book=? ORDER BY page",(book,)):
                compact=content.replace("\n","")
                at=compact.casefold().find(terms)
                if at>=0:hits.append(dict(page=n,snippet=compact[max(0,at-18):at+len(terms)+32]))
        return hits
