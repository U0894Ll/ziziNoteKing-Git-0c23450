import io
import posixpath
import struct
import zipfile
from pathlib import Path
from urllib.parse import unquote
from xml.etree import ElementTree as ET

from document_engine import fitz
from PIL import Image, ImageOps

MAX_COVER = 24 * 1024 * 1024


def epub_cover(path):
    with zipfile.ZipFile(path) as z:
        def read(name, limit=MAX_COVER):
            if z.getinfo(name).file_size > limit:
                raise ValueError("封面过大")
            return z.read(name)
        container = ET.fromstring(read("META-INF/container.xml",512000))
        opf = container.find(".//{*}rootfile").attrib["full-path"]
        main = ET.fromstring(read(opf,4*1024*1024))
        old = {m.get("content") for m in main.findall(".//{*}metadata/{*}meta") if m.get("name")=="cover"}
        for item in main.findall(".//{*}manifest/{*}item"):
            if "cover-image" in item.get("properties","").split() or item.get("id") in old:
                return read(posixpath.normpath(posixpath.join(posixpath.dirname(opf),unquote(item.attrib["href"]))))
    return None


def mobi_cover(path):
    with path.open("rb") as f:
        file_size = path.stat().st_size
        f.seek(76)
        count, = struct.unpack(">H",f.read(2))
        offsets = [struct.unpack(">II",f.read(8))[0] for _ in range(count)] + [file_size]
        if count < 2 or not 0 < offsets[1]-offsets[0] < 4_000_000:
            return None
        f.seek(offsets[0])
        head = f.read(offsets[1]-offsets[0])
        def number(at):
            return struct.unpack_from(">I",head,at)[0]
        if head[16:20] != b"MOBI" or len(head)<112:
            return None
        pos = 16 + number(20)
        if head[pos:pos+4]!=b"EXTH":
            return None
        records = number(pos+8)
        pos += 12
        for _ in range(records):
            kind,length = struct.unpack_from(">II",head,pos)
            if length<8 or pos+length>len(head):
                return None
            if kind==201 and length>=12:
                i=number(108)+number(pos+8)
                if i < count and 0 < offsets[i+1]-offsets[i] <= MAX_COVER:
                    f.seek(offsets[i])
                    return f.read(offsets[i+1]-offsets[i])
            pos+=length
    return None


def cover_jpeg(path, doc):
    if path.suffix in {".epub",".mobi"}:
        try:
            blob = (epub_cover if path.suffix==".epub" else mobi_cover)(path)
            if blob:
                with Image.open(io.BytesIO(blob)) as src:
                    src.thumbnail((420,560))
                    image = ImageOps.exif_transpose(src).convert("RGB")
                    buf=io.BytesIO()
                    image.save(buf,"JPEG",quality=88)
                    return buf.getvalue()
        except (KeyError,ValueError,AttributeError,OSError,ET.ParseError,struct.error,zipfile.BadZipFile,Image.DecompressionBombError):
            pass
    page = doc[0]
    scale = min(420/page.rect.width,560/page.rect.height)
    pix = page.get_pixmap(matrix=fitz.Matrix(scale,scale),colorspace=fitz.csRGB,alpha=False)
    buf = io.BytesIO()
    Image.frombytes("RGB", (pix.width, pix.height), pix.samples).save(buf, "JPEG", quality=88)
    return buf.getvalue()

