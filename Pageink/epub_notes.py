"""Connect rendered EPUB reference rectangles to their original XHTML notes."""
from functools import lru_cache
import posixpath
import re
from urllib.parse import unquote, urlsplit
from xml.etree import ElementTree as ET
from zipfile import ZipFile, BadZipFile

EPUB_TYPE = "{http://www.idpf.org/2007/ops}type"
NOTE_ID = re.compile(r"^(?:footnote|endnote|note|fn|en)[\W_]*\d", re.I)
BLOCKS = {"p", "li", "aside", "dd", "dl", "div", "section", "blockquote"}

def tag(node):
    return node.tag.rsplit("}", 1)[-1].lower()

def roles(node):
    return set(" ".join(node.get(k, "") for k in (EPUB_TYPE, "role", "class")).lower().split())

def target(base, uri):
    parts = urlsplit(uri)
    if parts.scheme or parts.netloc:
        return None
    path = unquote(parts.path)
    member = posixpath.normpath(posixpath.join(posixpath.dirname(base), path)) if path else base
    return member.lstrip("/"), unquote(parts.fragment)

@lru_cache(maxsize=16)
def xml(book, member):
    with ZipFile(book) as archive:
        return ET.fromstring(archive.read(member))

@lru_cache(maxsize=12)
def spine(book):
    opf = xml(book, "META-INF/container.xml").find(".//{*}rootfile").attrib["full-path"]
    root = xml(book, opf)
    manifest = {item.get("id"): target(opf,item.get("href","")) for item in root.findall(".//{*}manifest/{*}item")}
    return tuple(manifest[item.attrib["idref"]][0] for item in root.findall(".//{*}spine/{*}itemref"))

def note_document(root):
    """Only count an entire spine item if all its content belongs to notes."""
    body = root.find(".//{*}body")
    if body is None:
        return False
    found = False
    def only_notes(node):
        nonlocal found
        name = tag(node)
        if name in BLOCKS | {"body", "ol", "ul"} and (
                roles(node) & {"endnotes", "footnotes", "doc-endnotes", "doc-endnote", "doc-footnote", "footnote", "endnote"}
                or NOTE_ID.match(node.get("id", ""))):
            found = True
            return True
        if name in {"h1", "h2", "h3"}:
            return bool(roles(node) & {"notes-header"} or
                        "".join(node.itertext()).strip().lower() in {"notes", "endnotes", "footnotes", "注释", "批注", "尾注"})
        if name not in {"body", "section", "div", "ol", "ul", "article"} or (node.text or "").strip():
            return False
        return all(only_notes(child) and not (child.tail or "").strip() for child in node)
    return only_notes(body) and found


@lru_cache(maxsize=64)
def endnote_start(book):
    """Return the first trailing notes chapter and the spine length, or None."""
    try:
        items = spine(book)
        first = len(items)
        with ZipFile(book) as archive:
            while first and note_document(ET.fromstring(archive.read(items[first-1]))):
                first -= 1
        if 0 < first < len(items):
            return first, len(items)
    except (OSError, BadZipFile, ET.ParseError, KeyError, IndexError, ValueError, AttributeError, TypeError, RecursionError):
        pass
    return None


@lru_cache(maxsize=48)
def chapter_links(book, member):
    root = xml(book, member)
    superscripts = {a for sup in root.iter() if tag(sup) == "sup" for a in sup.iter()}
    refs = {}
    for a in root.iter():
        if tag(a) != "a" or not a.get("href"):
            continue
        dest = target(member, a.get("href"))
        if not dest or not (dest[0] or dest[1]):
            continue
        flags = roles(a)
        if flags & {"backlink","doc-backlink","footnote-backref"}:
            continue
        label = "".join(a.itertext()).strip() or a.get("title","注释")
        explicit = bool(flags & {"noteref","doc-noteref","footnote-ref","footnote-reference"})
        if not explicit and dest[1].lower().startswith(("back","fnref","noteref")):
            continue
        if explicit or a in superscripts or NOTE_ID.match(dest[1]) or re.fullmatch(r"[\[\]【】()（）\d*†‡①-⑳]+",label):
            refs[dest] = (label,explicit or a in superscripts or bool(NOTE_ID.match(dest[1])))
    return refs

def note_text(node):
    if tag(node) in {"script","style"}:
        return ""
    if tag(node) == "a" and (roles(node) & {"backlink","doc-backlink","footnote-backref"}
                              or re.match(r"^[←↩↑]", "".join(node.itertext()).strip())):
        return ""
    chunks = [node.text or ""]
    for child in node:
        chunks.extend([note_text(child),child.tail or ""])
    if tag(node) in BLOCKS or tag(node)=="br":
        chunks.append("\n")
    return "".join(chunks)

@lru_cache(maxsize=384)
def definition(book, member, fragment, explicit):
    root = xml(book, member)
    parents = {child: parent for parent in root.iter() for child in parent}
    node = next((e for e in root.iter() if e.get("id")==fragment or e.get("name")==fragment),None) if fragment else root.find(".//{*}body")
    if node is None:
        return None
    container = node
    while tag(container) not in BLOCKS and container in parents:
        parent = parents[container]
        if tag(container) == "dt" or tag(parent) in {"body", "section"}:
            siblings = list(parent)
            following = siblings[siblings.index(container) + 1:]
            if following and tag(following[0]) in BLOCKS and (tag(container) == "dt" or not note_text(container).strip()):
                container = following[0]
            break
        container = parent
    if not explicit and not (roles(container) | roles(node)) & {"footnote","endnote","doc-footnote","doc-endnote"}:
        return None
    if tag(container) == "dl" and len(container.findall("{*}dd")) == 1:
        container = container.find("{*}dd")
    raw = note_text(container)
    return "\n".join(" ".join(line.split()) for line in raw.splitlines() if line.strip())

def page_refs(doc, page, chapter, ends):
    """Both hit boxes and destinations come from the current font-size layout."""
    link = page.first_link
    if not link:
        return []
    notes = []
    try:
        member = spine(doc.name)[chapter]
        refs = chapter_links(doc.name, member)
    except (KeyError,IndexError,ET.ParseError,BadZipFile,ValueError,AttributeError):
        return notes
    while link and refs:
        current,link = link,link.next
        uri = current.uri
        if not uri or current.is_external:
            continue
        key = target("",uri)
        if key not in refs:
            key = target(member,uri)
        if key not in refs:
            continue
        label,explicit = refs[key]
        try:
            body = definition(doc.name,*key,explicit)
            if body is None:
                continue
            (ch, offset), _, y = doc.resolve_link(uri,chapters=True)
            if not (0 <= ch < len(ends) and 0 <= offset < ends[ch] - (ends[ch-1] if ch else 0)):
                continue
        except (KeyError, IndexError, ET.ParseError, BadZipFile, ValueError, TypeError, RuntimeError):
            continue
        r = current.rect
        w,h = page.rect.width,page.rect.height
        notes.append(dict(label=label,body=body,page=(ends[ch-1] if ch else 0)+offset,
                          y=max(0,min(1,y/h)),rect=[r.x0/w,r.y0/h,r.x1/w,r.y1/h]))
    return notes
