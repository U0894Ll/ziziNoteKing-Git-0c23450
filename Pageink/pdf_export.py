"""Add saved SAI edits to a PDF while retaining the original page content and text."""
import io

from document_engine import fitz
from PIL import Image, ImageChops


def place_psd(page, path):
    pix = page.get_pixmap(matrix=fitz.Matrix(2,2),colorspace=fitz.csRGB,alpha=False)
    original = Image.frombytes("RGB",(pix.width,pix.height),pix.samples)
    with Image.open(path) as src:
        composite = src.convert("RGB")
    if composite.size != original.size:
        raise ValueError(f"第 {page.number+1} 页的 PSD 尺寸已改变。请在 SAI 2 恢复原画布尺寸后再导出。")
    diff = ImageChops.difference(original,composite)
    box = diff.getbbox()
    if not box:
        return
    # Preserve the rendered colors at edited pixels; leave original PDF text and graphics elsewhere.
    channels = diff.crop(box).split()
    mask = ImageChops.lighter(ImageChops.lighter(channels[0],channels[1]),channels[2]).point([0]+[255]*255)
    overlay = composite.crop(box).convert("RGBA")
    overlay.putalpha(mask)
    w,h = original.size
    rect = fitz.Rect(box[0]/w*page.rect.width,box[1]/h*page.rect.height,
                     box[2]/w*page.rect.width,box[3]/h*page.rect.height)*page.derotation_matrix
    angle = page.rotation
    if angle:
        overlay = overlay.rotate(angle,expand=True)
    stream = io.BytesIO()
    overlay.save(stream,"PNG")
    page.set_rotation(0)
    try:
        page.insert_image(rect,stream=stream.getvalue(),keep_proportion=False)
    finally:
        page.set_rotation(angle)


def pressure_appearance(page, annot, samples, width, color):
    """Keep the editable InkList and give its appearance the same widths as the reader."""
    doc = page.parent
    # MuPDF has already converted the InkList to PDF coordinates, including crop and rotation.
    coords = doc.xref_get_key(annot.xref, "InkList")[1].strip("[]").split()
    points = list(zip(coords[::2], coords[1::2]))
    pressures = [sample[2] for sample in samples]
    if len(pressures) == 1:
        pressures.append(pressures[0])  # The PDF ink annotation uses a tiny segment for a dot.
    commands = ["1 J 1 j", " ".join(f"{v:.6f}" for v in color) + " RG"]
    previous_band = None
    for index in range(1, len(points)):
        band = int((pressures[index - 1] + pressures[index]) * 16 + .5)
        if band != previous_band:
            if previous_band is not None:
                commands.append("S")
            commands.extend([f"{width * (.3 + .7 * band / 32):.6f} w", " ".join(points[index - 1]) + " m"])
            previous_band = band
        commands.append(" ".join(points[index]) + " l")
    commands.append("S")
    appearance = doc.xref_get_key(annot.xref, "AP/N")[1]
    doc.update_stream(int(appearance.split()[0]), "\n".join(commands).encode("ascii"))


def add_mark(page, mark):
    kind = mark["kind"]
    if kind == "bookmark":
        return
    w,h = page.rect.width,page.rect.height
    m = page.derotation_matrix
    def point(x,y):
        return fitz.Point(x*w,y*h)*m
    rgb = bytes.fromhex(mark["color"].lstrip("#"))
    color = tuple(c/255 for c in rgb)
    if kind in ("highlight","underline","strikeout"):
        quads = [fitz.Quad(point(a,b),point(c,b),point(a,d),point(c,d)) for a,b,c,d in mark["rects"]]
        if not quads:
            return
        factory = {"highlight": page.add_highlight_annot, "underline": page.add_underline_annot,
                   "strikeout": page.add_strikeout_annot}
        annot = factory[kind](quads)
        if kind == "highlight":
            annot.set_opacity(.47)
    elif kind in ("rectangle","ellipse","arrow"):
        start,end = (point(*v[:2]) for v in mark["points"])
        if kind == "arrow":
            annot = page.add_line_annot(start,end)
            annot.set_line_ends(fitz.PDF_ANNOT_LE_NONE,fitz.PDF_ANNOT_LE_OPEN_ARROW)
        else:
            rect = fitz.Rect(start,end).normalize()
            annot = page.add_rect_annot(rect) if kind=="rectangle" else page.add_circle_annot(rect)
        annot.set_border(width=mark["size"]*w/600)
    else:
        points = [point(*v[:2]) for v in mark["points"]]
        if not points:
            return
        if len(points)==1:
            points.append(points[0]+fitz.Point(.05,0))
        annot = page.add_ink_annot([[(p.x,p.y) for p in points]])
        legacy_ink = kind == "ink" and "pressure" not in mark
        annot.set_border(width=mark["size"]*w/600*(.8 if legacy_ink else 1))
        annot.set_opacity(.46 if kind=="marker" else 1)
    annot.set_colors(stroke=color)
    annot.set_info(title="滋滋笔记大王",content=mark.get("note") or mark.get("text",""))
    annot.update()
    if kind == "ink" and mark.get("pressure") is True:
        pressure_appearance(page, annot, mark["points"], mark["size"] * w / 600, color)


def export_pdf(doc, marks, edited, destination):
    for index,path in sorted(edited.items()):
        if 0<=index<len(doc):
            place_psd(doc[index],path)
    for mark in marks:
        add_mark(doc[mark["page"]],mark)
    doc.save(destination,deflate=True,garbage=1)

