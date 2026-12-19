"""PyMuPDF import shim plus the two image helpers shared by every module that renders pages.

PyMuPDF is not thread-safe: call render_rgb while holding the reader's document lock.
png_bytes only touches Pillow, so it can run outside the lock and in parallel.
Importing this module also hooks MuPDF's font lookups for bold Chinese (chinese_fonts.py).
"""
import io

from PIL import Image

import chinese_fonts

try:
    import pymupdf as fitz
except ModuleNotFoundError as error:
    if error.name != "pymupdf":
        raise
    import fitz

chinese_fonts.install(fitz)


def render_rgb(page, zoom=2):
    """Rasterize a page into a Pillow RGB image at the given zoom."""
    pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), colorspace=fitz.csRGB, alpha=False)
    return Image.frombytes("RGB", (pix.width, pix.height), pix.samples)


def jpeg_bytes(image):
    # About six times faster to encode than PNG; full colour resolution keeps text edges clean.
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=88, subsampling=0)
    return buffer.getvalue()


def png_bytes(image):
    # Level 3 encodes faster than Pillow's default 6 and stays close to MuPDF's own PNG size.
    buffer = io.BytesIO()
    image.save(buffer, format="PNG", compress_level=3)
    return buffer.getvalue()
