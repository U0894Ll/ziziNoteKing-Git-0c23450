"""Write two-layer RGB PSDs and upgrade untouched templates from earlier Pageink versions."""
import os
import struct
import tempfile
from pathlib import Path

from PIL import Image


def pack(fmt, *values):
    return struct.pack(">" + fmt, *values)


def record(name, width, height, channels):
    label = bytes([len(name)]) + name
    extra = bytes(8) + label + bytes(-len(label) % 4)
    return (pack("4iH", 0, 0, height, width, len(channels))
            + b"".join(pack("hI", ident, size + 2) for ident, size in channels)
            + b"8BIMnorm" + bytes([255, 0, 0, 0]) + pack("I", len(extra)) + extra)


def layout(width, height, legacy=False):
    pixels = width * height
    base = record(b"Book page", width, height, [(n, pixels) for n in range(3)])
    ink = record(b"Handwriting", 1, 1, [(n, 1) for n in (-1, 0, 1, 2)])
    records = ink + base if legacy else base + ink
    # Image resource 1024 selects the zero-based layer from the bottom.
    resource = b"" if legacy else b"8BIM" + pack("H", 1024) + bytes(2) + pack("IH", 2, 1)
    header = b"8BPS" + pack("H", 1) + bytes(6) + pack("HIIHH", 3, height, width, 8, 3)
    length = 2 + len(records) + 3 * (pixels + 2) + 12
    return (header + bytes(4) + pack("I", len(resource)) + resource
            + pack("IIh", 8 + length + length % 2, length + length % 2, 2) + records), length % 2


def write_psd(path, image):
    image = image.convert("RGB")
    header, padding = layout(*image.size)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        tmp = Path(out.name)
    try:
        with tmp.open("wb") as out:
            out.write(header)
            for channel in image.split():
                out.write(bytes(2))
                out.write(channel.tobytes())
            out.write(bytes(12 + padding + 4 + 2))
            for channel in image.split():
                out.write(channel.tobytes())
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def fix_legacy_template(path):
    """Match the precise old encoder layout; never flatten a PSD saved by an editor."""
    with path.open("rb") as src:
        first = src.read(26)
        if len(first) != 26 or first[:4] != b"8BPS":
            return False
        height, width = struct.unpack_from(">II", first, 14)
        if not (0 < width <= 30000 and 0 < height <= 30000):
            return False
        expected, padding = layout(width, height, legacy=True)
        src.seek(0)
        info = os.fstat(src.fileno())
        pixels = width * height
        size = len(expected) + 12 + 3 * (2 + pixels) + padding + 6 + 3 * pixels
        if info.st_size != size or src.read(len(expected)) != expected or src.read(12) != bytes(12):
            return False
        # Validate both copies of the book page, then swap just the known raw layers.
        base_offset = src.tell()
        merged_offset = size - 3 * pixels
        raw = []
        for channel in range(3):
            src.seek(base_offset + channel * (2 + pixels))
            if src.read(2) != bytes(2):
                return False
            data = src.read(pixels)
            src.seek(merged_offset + channel * pixels)
            if src.read(pixels) != data:
                return False
            raw.append(Image.frombytes("L", (width, height), data))
    write_psd(path, Image.merge("RGB", raw))
    os.utime(path, ns=(info.st_atime_ns, info.st_mtime_ns))
    return True
