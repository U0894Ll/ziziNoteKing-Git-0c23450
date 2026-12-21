"""Whole-book text search for EPUB/MOBI and for PDFs with a text layer.

Each page's text is read out once (a few seconds even for 10,000 pages), saved compressed in
library.sqlite, and kept in memory for the open book, so a search answers in milliseconds.
EPUB pages depend on the text size, so their text is stored per layout and read again after a change.
"""
import json
import re
import threading
import time
import zlib
from bisect import bisect_right
from collections import OrderedDict
from contextlib import closing

CHUNK = 40         # pages read per hold of the document lock, so page images keep coming meanwhile
MAX_HITS = 500     # hits listed with their context; the count covers every hit
CONTEXT = 24       # characters of context on each side of a hit
# Full-width letters and digits (common in Chinese books) match ordinary ones. One character for one,
# so a place in the folded text is a place in the text. search.js folds the same way.
FULL_WIDTH = {code: code - 0xFEE0 for start, end in ((0xFF10, 0xFF19), (0xFF21, 0xFF3A), (0xFF41, 0xFF5A))
              for code in range(start, end + 1)}
WIDE = re.compile("[\uff10-\uff19\uff21-\uff3a\uff41-\uff5a]")


class Stale(Exception):
    """The book's pages were cut differently (new text size) while its text was being read."""


def tidy(text):
    return " ".join(text.split())


def folded(text):
    """What searches run over: no spaces or line breaks (Chinese lines break anywhere), any case."""
    text = text.replace(" ", "").lower()
    # translate() is slow over Chinese text, and few pages need it.
    return text.translate(FULL_WIDTH) if WIDE.search(text) else text


def query_key(query):
    return folded("".join(query.split()))


def places(text):
    """Maps a position in folded(text) to the same character's position in text, which has spaces."""
    # The j-th space has (its position - j) other characters before it.
    keys = [m.start() - j for j, m in enumerate(re.finditer(" ", text))]
    return lambda k: k + bisect_right(keys, k)


class Entry:
    def __init__(self, layout, total):
        self.layout, self.total = layout, total
        self.texts, self.search = [], []      # tidied page text, and the same folded for searching
        self.ready = False
        self.error = ""
        self.cancel = threading.Event()
        self.ocr = -1                         # recognized pages merged in, for PDFs


def usable(entry, layout):
    """Read for the book's current layout, or still being read (not stopped for another book)."""
    return (entry is not None and entry.layout == layout and not entry.error
            and (entry.ready or not entry.cancel.is_set()))


class BookSearch:
    def __init__(self, db, layout, total, read_pages, release):
        """layout(book) names how the book is cut into pages now, quickly; total(book) counts them;
        read_pages(book, layout, start, count) -> [text]; release(book) closes what read_pages kept
        open. The last two are called from a worker thread."""
        self.db, self.layout, self.total = db, layout, total
        self.read_pages, self.release = read_pages, release
        self.lock = threading.Lock()
        self.entries = OrderedDict()

    def initialize(self, con):
        con.execute("CREATE TABLE IF NOT EXISTS book_text(book TEXT PRIMARY KEY, layout TEXT NOT NULL, data BLOB NOT NULL)")

    def entry(self, book):
        """The book's text as far as it is read, starting to read it if needed."""
        layout = self.layout(book)
        with self.lock:
            entry = self.entries.get(book)
            if usable(entry, layout):
                self.entries.move_to_end(book)
                return entry
            if entry:
                entry.cancel.set()
        total = self.total(book)
        with closing(self.db()) as con:
            row = con.execute("SELECT data FROM book_text WHERE book=? AND layout=?", (book, layout)).fetchone()
        entry = Entry(layout, total)
        if row:
            texts = json.loads(zlib.decompress(row[0]).decode("utf-8"))
            if len(texts) == total:
                entry.texts, entry.search = texts, [folded(t) for t in texts]
                entry.ready = True
        with self.lock:
            current = self.entries.get(book)
            if usable(current, layout):
                return current
            # One book is read at a time: the one asked for last.
            for other in self.entries.values():
                if not other.ready:
                    other.cancel.set()
            self.entries[book] = entry
            while len(self.entries) > 2:
                self.entries.popitem(last=False)[1].cancel.set()
        if not entry.ready:
            threading.Thread(target=self.build, args=(book, entry), daemon=True).start()
        return entry

    def build(self, book, entry):
        try:
            for start in range(0, entry.total, CHUNK):
                if entry.cancel.is_set():
                    return
                texts = [tidy(t) for t in self.read_pages(book, entry.layout, start, min(CHUNK, entry.total - start))]
                with self.lock:
                    entry.texts.extend(texts)
                    entry.search.extend(folded(t) for t in texts)
                time.sleep(0.002)  # let a waiting page request take the document lock
            data = zlib.compress(json.dumps(entry.texts, ensure_ascii=False).encode("utf-8"), 6)
            with closing(self.db()) as con, con:
                con.execute("INSERT OR REPLACE INTO book_text VALUES(?,?,?)", (book, entry.layout, data))
            with self.lock:
                entry.ready = True
        except Stale:
            entry.cancel.set()
        except Exception as exc:
            entry.error = str(exc) or "读取全书文字失败"
        finally:
            self.release(book)

    def merge_recognized(self, book, entry):
        """Scanned PDF pages have no text of their own; use what OCR found on them."""
        with closing(self.db()) as con:
            count = con.execute("SELECT count(*) FROM indexed_pages WHERE book=? AND geometry IS NOT NULL",
                                (book,)).fetchone()[0]
            if count == entry.ocr:
                return
            rows = con.execute("SELECT page,content FROM indexed_pages WHERE book=? AND geometry IS NOT NULL",
                               (book,)).fetchall()
        with self.lock:
            for n, content in rows:
                if n < len(entry.texts) and len(entry.search[n]) < 24:
                    entry.texts[n] = tidy(content)
                    entry.search[n] = folded(entry.texts[n])
            entry.ocr = count

    def search(self, book, query):
        entry = self.entry(book)
        if entry.layout == "pdf" and entry.ready:
            self.merge_recognized(book, entry)
        with self.lock:
            texts, pages = entry.texts, entry.search[:]
            ready, error = entry.ready, entry.error
        q = query_key(query)
        hits, count = [], 0
        if q and len(q) <= 200:
            for n, page in enumerate(pages):
                if q not in page:
                    continue
                found = page.count(q)
                count += found
                if len(hits) >= MAX_HITS:
                    continue
                text, at = texts[n], -len(q)
                place = places(text)
                for nth in range(min(found, MAX_HITS - len(hits))):
                    at = page.find(q, at + len(q))  # one after another, as count() counts them
                    start, end = place(at), place(at + len(q) - 1) + 1
                    hits.append({"page": n, "nth": nth, "before": text[max(0, start - CONTEXT):start],
                                 "match": text[start:end], "after": text[end:end + CONTEXT]})
        chars = sum(map(len, pages))
        return {"state": "error" if error else "ready" if ready else "reading", "error": error,
                "done": len(pages), "total": entry.total, "count": count, "hits": hits,
                "noText": ready and chars < max(200, entry.total * 8)}
