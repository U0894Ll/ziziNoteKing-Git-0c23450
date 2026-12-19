"""Bold and 黑体 Chinese in EPUB and MOBI books, and the system's 黑体 for PDFs that do not embed it.

MuPDF typesets EPUB and MOBI text in its own Latin fonts (Charis SIL, Nimbus Sans, Nimbus Mono)
and draws every Chinese character with its one built-in Chinese font, Droid Sans Fallback, which
has a single weight. It picks that fallback per script and per serif flag of the Latin font, never
per weight, so bold Chinese and text set in 黑体 looked exactly like regular Chinese.

install() answers MuPDF's system font lookups:
- The generic families (serif, sans-serif, monospace) get MuPDF's own default fonts back, so every
  Latin glyph and every width stays the same: page breaks, and the highlights saved against them,
  do not move. Bold faces are flagged sans-serif and the rest serif, so Chinese in bold text comes
  from the sans-serif fallback slot, which holds a bold Chinese font; other Chinese keeps Droid.
- Families named 黑体 (HEI) get the default serif faces flagged sans-serif, so they show in bold
  Chinese too. Text fonts of the 黑 family such as 汉仪旗黑 are left alone: some books set all
  their body text in them.
- A PDF that names a 黑体 font without embedding it gets the system's 黑体 instead of Droid.

MuPDF calls these hooks from inside fitz calls, so they run with reader.LOCK held. Where PyMuPDF
lacks the MuPDF bindings (older Linux packages), install() does nothing and books look as before.
"""
import os
import shutil
import subprocess
import sys
from pathlib import Path

# CSS and PDF names of 黑体, lower case without spaces.
HEI = {"黑体", "hei", "heiti", "simhei", "stheiti", "myingheis"}
# Fallback scripts that MuPDF looks up for Chinese text (UCDN_SCRIPT_HAN).
HAN = 35
GENERIC = {"serif": ("Charis SIL", "Times"), "sans-serif": ("Helvetica", "Helvetica"),
           "monospace": ("Courier", "Courier")}

mupdf = None
_fitz = None
_fonts = {}
_hooks = None


def install(fitz):
    """Hook MuPDF's font lookups once per process; fitz is the imported PyMuPDF module."""
    global mupdf, _fitz, _hooks
    if _hooks is not None:
        return
    bindings = getattr(fitz, "mupdf", None)
    if bindings is None or not hasattr(bindings, "FzInstallLoadSystemFontFuncsArgs2"):
        return
    mupdf, _fitz = bindings, fitz
    _hooks = _make_hooks(bindings.FzInstallLoadSystemFontFuncsArgs2)
    bindings.fz_install_load_system_font_funcs2(_hooks)


def _make_hooks(base):
    class Hooks(base):
        def __init__(self):
            super().__init__()
            self.use_virtual_f()
            self.use_virtual_f_cjk()
            self.use_virtual_f_fallback()

        # A Python error must never reach MuPDF: fall back to its own font instead.
        def f(self, ctx, name, bold, italic, needs_exact_metrics):
            try:
                return _family_font(name, bool(bold), bool(italic), needs_exact_metrics)
            except Exception:
                return None

        def f_cjk(self, ctx, name, ordering, serif):
            try:
                return _keep(_heiti()) if _key(name).split(",")[0] in HEI else None
            except Exception:
                return None

        def f_fallback(self, ctx, script, language, serif, bold, italic):
            try:
                return _keep(_bold_chinese()) if script == HAN and not serif else None
            except Exception:
                return None
    return Hooks()


def _key(name):
    return "".join((name or "").split()).strip("'\"").lower()


def _keep(font):
    # MuPDF takes over one reference to each font a hook returns; ours stay cached here.
    return mupdf.ll_fz_keep_font(font) if font is not None else None


def _family_font(name, bold, italic, needs_exact_metrics):
    # EPUB and MOBI text asks without exact metrics; PDF fonts are none of our business here.
    if needs_exact_metrics:
        return None
    key = _key(name)
    if key in GENERIC:
        family, heavy = key, bold
    elif key in HEI:
        family, heavy = "serif", True
    else:
        return None
    return _keep(_default_font(family, bold, italic, heavy))


def _default_font(family, bold, italic, heavy):
    """A copy of the font MuPDF itself uses for a generic family, flagged so that its Chinese
    falls back to the bold slot (heavy) or to Droid Sans Fallback."""
    key = ("default", family, bold, italic, heavy)
    if key not in _fonts:
        real, backup = GENERIC[family]
        data, size = mupdf.ll_fz_lookup_builtin_font(real, bold, italic)
        if not data:
            data, size = mupdf.ll_fz_lookup_builtin_font(backup, bold, italic)
        font = mupdf.ll_fz_new_font_from_memory(None, data, size, 0, 1)
        mupdf.ll_fz_font_flags(font).is_serif = 0 if heavy else 1
        _fonts[key] = font
    return _fonts[key]


def _bold_chinese():
    if "bold" not in _fonts:
        font = (_first_font(_windows_fonts("msyhbd.ttc", "msyhbd.ttf"))      # Microsoft YaHei Bold
                or _first_font(_fontconfig("sans-serif:lang=zh-cn:weight=bold")))
        if font is None:
            data = mupdf.fz_new_buffer_from_copied_data(_droid())
            font = mupdf.ll_fz_new_font_from_buffer(None, data.m_internal, 0, 0)
        if not mupdf.ll_fz_font_flags(font).is_bold:
            mupdf.ll_fz_font_flags(font).fake_bold = 1
        _fonts["bold"] = font
    return _fonts["bold"]


def _heiti():
    if "heiti" not in _fonts:
        _fonts["heiti"] = (_first_font(_windows_fonts("simhei.ttf"))
                           or _first_font(_fontconfig("SimHei:lang=zh-cn")))
    return _fonts["heiti"]


def _droid():
    return _fitz.Font("cjk").buffer


def _first_font(candidates):
    """Load the first font file that really has Chinese glyphs, or None."""
    for path, index in candidates:
        try:
            font = mupdf.ll_fz_new_font_from_file(None, str(path), index, 0)
        except Exception:
            continue
        if mupdf.ll_fz_encode_character(font, ord("中")) > 0:
            return font
        mupdf.ll_fz_drop_font(font)
    return None


def _windows_fonts(*names):
    if os.name != "nt":
        return []
    folders = [Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"]
    if os.environ.get("LOCALAPPDATA"):
        folders.append(Path(os.environ["LOCALAPPDATA"]) / "Microsoft" / "Windows" / "Fonts")
    return [(folder / name, 0) for name in names for folder in folders if (folder / name).is_file()]


def _fontconfig(pattern):
    if os.name == "nt" or sys.platform == "darwin" or not shutil.which("fc-match"):
        return []
    try:
        out = subprocess.run(["fc-match", "-f", "%{file}\n%{index}", pattern],
                             capture_output=True, text=True, timeout=5).stdout.split("\n")
        return [(Path(out[0]), int(out[1] or 0))] if out[0] else []
    except (OSError, ValueError, IndexError, subprocess.SubprocessError):
        return []
