"""PyMuPDF changed its import name; distributions ship both generations."""
try:
    import pymupdf as fitz
except ModuleNotFoundError as error:
    if error.name != "pymupdf":
        raise
    import fitz
