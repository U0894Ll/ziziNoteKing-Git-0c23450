"""Add saved SAI edits, handwriting and notes to a PDF while retaining the original page content and text."""
import io
import math

from document_engine import fitz, render_rgb
from PIL import Image, ImageChops


def place_psd(page, path):
    original = render_rgb(page)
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


PAINT = ("ink", "marker", "wipe")
MARKER_STRENGTH = .46


def paint_spots(mark, w, h):
    """The nib's path as [x, y, width] in page points: the same curve as paintSpots in web/ink-stroke.js."""
    def share(sample):
        if mark["kind"] == "marker":
            return 1
        if mark.get("widths"):
            return sample[2]
        return 1 if mark.get("pressure") is False else .3 + .7 * (sample[2] if len(sample) > 2 else .5)
    size = mark["size"] * w / 600
    points = [(p[0] * w, p[1] * h, size * share(p)) for p in mark["points"]]
    if not points:
        return []
    half = lambda a, b: tuple((u + v) / 2 for u, v in zip(a, b))
    spots = [points[0]]
    for index, knee in enumerate(points):
        start = spots[-1]
        end = half(knee, points[index + 1]) if index + 1 < len(points) else knee
        bend = math.hypot(start[0] - 2 * knee[0] + end[0], start[1] - 2 * knee[1] + end[1])
        steps = min(24, max(1, math.ceil(math.sqrt(bend / .1))))
        for step in range(1, steps + 1):
            t = step / steps
            spots.append(tuple((1 - t) ** 2 * a + 2 * t * (1 - t) * b + t * t * c for a, b, c in zip(start, knee, end)))
    return spots


def paint_commands(mark, place, w, h):
    """PDF drawing commands for one stroke, as lines whose width follows the nib."""
    spots = paint_spots(mark, w, h)
    commands, width = [], None
    for a, b in zip(spots, spots[1:]):
        wanted = (a[2] + b[2]) / 2
        if width is None or abs(wanted - width) > .03 * width:
            if width is not None:
                commands.append("S")
            width = max(wanted, .01)
            commands.append("%.3f w %.2f %.2f m" % (width, *place(a)))
        commands.append("%.2f %.2f l" % place(b))
    return commands + ["S"] if commands else []


def place_paint(page, strokes):
    """Lay a page's handwriting on it as one flat drawing, like the paint layer in the reader.

    Strokes between two uses of the eraser form a sheet; everything erased later is masked out of it.
    """
    if all(mark["kind"] == "wipe" for mark in strokes):
        return
    w, h = page.rect.width, page.rect.height
    turn, angle = page.derotation_matrix, page.rotation
    page.set_rotation(0)
    try:
        box = page.rect

        def place(spot):
            point = fitz.Point(spot[0], spot[1]) * turn
            return point.x, box.height - point.y

        sheets, wipes = [], []
        for mark in reversed(strokes):
            commands = paint_commands(mark, place, w, h)
            if mark["kind"] == "wipe":
                wipes = commands + wipes
                continue
            color = " ".join("%.4f" % (c / 255) for c in bytes.fromhex(mark["color"].lstrip("#")))
            commands = ["/Marker gs" if mark["kind"] == "marker" else "/Pen gs", color + " RG", *commands]
            if sheets and len(sheets[0][1]) == len(wipes):
                sheets[0][0][:0] = commands
            else:
                sheets.insert(0, (commands, wipes))
        with fitz.open() as drawing:
            sheet = drawing.new_page(width=box.width, height=box.height)
            area = "%.2f %.2f" % (box.width, box.height)
            states = f"/Pen<</CA 1>>/Marker<</CA {MARKER_STRENGTH}>>"
            content = []
            for number, (commands, wipes) in enumerate(sheets):
                mask = ""
                if wipes:
                    form = drawing.get_new_xref()
                    drawing.update_object(form, f"<</Type/XObject/Subtype/Form/BBox[0 0 {area}]/Resources<<>>"
                                                "/Group<</S/Transparency/CS/DeviceGray>>>>")
                    drawing.update_stream(form, "\n".join([f"1 g 0 0 {area} re f 0 G 1 J 1 j", *wipes]).encode("ascii"))
                    states += f"/Mask{number}<</SMask<</Type/Mask/S/Luminosity/G {form} 0 R>>>>"
                    mask = f"/Mask{number} gs"
                content.append("\n".join(["q", mask, "1 J 1 j", *commands, "Q"]))
            stream = drawing.get_new_xref()
            drawing.update_object(stream, "<<>>")
            drawing.update_stream(stream, "\n".join(content).encode("ascii"))
            sheet.set_contents(stream)
            drawing.xref_set_key(sheet.xref, "Resources", f"<</ExtGState<<{states}>>>>")
            page.show_pdf_page(box, drawing, 0)
    finally:
        page.set_rotation(angle)


def add_mark(page, mark):
    kind = mark["kind"]
    if kind == "bookmark" or (kind in PAINT and not mark.get("note")):
        return
    w,h = page.rect.width,page.rect.height
    m = page.derotation_matrix
    def point(x,y):
        return fitz.Point(x*w,y*h)*m
    if kind in PAINT:
        # Text typed onto a stroke in an earlier version.
        page.add_text_annot(point(*mark["points"][0][:2]),mark["note"]).set_info(title="滋滋笔记大王")
        return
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
    else:
        start,end = (point(*v[:2]) for v in mark["points"])
        if kind == "arrow":
            annot = page.add_line_annot(start,end)
            annot.set_line_ends(fitz.PDF_ANNOT_LE_NONE,fitz.PDF_ANNOT_LE_OPEN_ARROW)
        else:
            rect = fitz.Rect(start,end).normalize()
            annot = page.add_rect_annot(rect) if kind=="rectangle" else page.add_circle_annot(rect)
        annot.set_border(width=mark["size"]*w/600)
    annot.set_colors(stroke=color)
    annot.set_info(title="滋滋笔记大王",content=mark.get("note") or mark.get("text",""))
    annot.update()


def export_pdf(doc, marks, edited, destination):
    for index,path in sorted(edited.items()):
        if 0<=index<len(doc):
            place_psd(doc[index],path)
    paint = {}
    for mark in marks:
        if mark["kind"] in PAINT:
            paint.setdefault(mark["page"],[]).append(mark)
    for index,strokes in paint.items():
        place_paint(doc[index],strokes)
    for mark in marks:
        add_mark(doc[mark["page"]],mark)
    doc.save(destination,deflate=True,garbage=1)

