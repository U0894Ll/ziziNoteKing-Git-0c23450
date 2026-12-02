"""Render the tutorial's opening page as its bookshelf cover."""
from pathlib import Path

import pymupdf as pdf

app = Path(__file__).resolve().parents[1] / "Pageink"
with pdf.open(app / "sample.pdf") as guide:
    guide[0].get_pixmap().save(app / "web/study-cover.jpg", jpg_quality=92)
