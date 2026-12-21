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
# Text of a note marker: [1], (1), 【1】, ①, *, †...
LABEL = re.compile(r"[\[\]【】()（）\d*†‡①-⑳]+")
# ...or 注, 注1, [注释2]
NOTE_LABEL = re.compile(r"[\[【(（]?注[释解]?\s*[\d①-⑳]*[\]】)）]?")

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

@lru_cache(maxsize=16)
def parent_map(book, member):
    root = xml(book, member)
    return {child: parent for parent in root.iter() for child in parent}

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
        label = "".join(a.itertext()).strip() or a.get("title","注释")
        # The way back from a note: class="fn-back", "backlink"... or an arrow.
        if any("back" in flag for flag in flags) or re.match(r"^[←↩↑]", label):
            continue
        explicit = bool(flags & {"noteref","doc-noteref","footnote-ref","footnote-reference"})
        if not explicit and dest[1].lower().startswith(("back","fnref","noteref")):
            continue
        # Raised markers sit inside <sup>, or wrap one: <a href="#jz_1"><sup>(1)</sup></a>.
        raised = a in superscripts or any(tag(child) == "sup" for child in a.iter())
        if explicit or raised or NOTE_ID.match(dest[1]) or LABEL.fullmatch(label):
            refs[dest] = (label,explicit or raised or bool(NOTE_ID.match(dest[1])))
    return refs

def note_text(node):
    if tag(node) in {"script","style"}:
        return ""
    if tag(node) == "a":
        text = "".join(node.itertext()).strip()
        # The way back to the text: a backlink, an arrow, or the note's own number linking back.
        if (roles(node) & {"backlink","doc-backlink","footnote-backref"} or re.match(r"^[←↩↑]", text)
                or node.get("href") and LABEL.fullmatch(text)):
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
    parents = parent_map(book, member)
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
    # Unmarked links only count when the target looks like a note: class="footnote", "fnote"...
    if not explicit and not any("note" in role for role in roles(container) | roles(node)):
        return None
    if tag(container) == "dl" and len(container.findall("{*}dd")) == 1:
        container = container.find("{*}dd")
    raw = note_text(container)
    return "\n".join(" ".join(line.split()) for line in raw.splitlines() if line.strip())

@lru_cache(maxsize=48)
def marker_links(book, member):
    """Each id in a chapter that marks a link: where a note's own number leads back to."""
    root = xml(book, member)
    parents = parent_map(book, member)
    found = {}
    for node in root.iter():
        name = node.get("id") or node.get("name")
        if not name:
            continue
        link = node if tag(node) == "a" and node.get("href") else None
        if link is None and tag(node) in {"sup", "span", "small"}:
            # <sup id="r1"><a href="#n1">1</a></sup>
            link = next((a for a in node.iter() if tag(a) == "a" and a.get("href")), None)
        if link is None and node in parents and not "".join(node.itertext()).strip() and not (node.tail or "").strip():
            # An empty anchor just in front of the marker: <a id="r1"></a> <a href="#n1"><sup>1</sup></a>
            siblings = list(parents[node])
            after = siblings[siblings.index(node) + 1:]
            if after and tag(after[0]) in {"a", "sup", "span", "small"}:
                link = next((a for a in after[0].iter() if tag(a) == "a" and a.get("href")), None)
        outer = node
        while link is None and outer in parents and tag(outer) not in BLOCKS:
            # <a href="#n1"><span id="r1">1</span></a>
            outer = parents[outer]
            if tag(outer) == "a" and outer.get("href"):
                link = outer
        if link is not None:
            found[name] = target(member, link.get("href"))
    return found

def returns_to_marker(book, key):
    """True when a link leads to a note marker in the text, like the (3) in front of a note."""
    member, fragment = key
    if not fragment:
        return False
    dest = marker_links(book, member).get(fragment)
    refs = chapter_links(book, member)
    return dest in refs and definition(book, *dest, refs[dest][1]) is not None

def looks_like_note(book, key, label):
    """A link marked as a note ref is only a note if it reads like one or leads to one.
    Some books mark every line of their contents as a note ref."""
    return bool(LABEL.fullmatch(label) or NOTE_LABEL.fullmatch(label) or len(label) == 1
                or NOTE_ID.match(key[1]) or definition(book, *key, False) is not None)

def web_link(uri):
    """Only web pages and mail addresses leave the reader, in the system browser."""
    return urlsplit(uri or "").scheme.lower() in {"http", "https", "mailto"}

def page_refs(doc, page, chapter, ends):
    """The links on one EPUB/MOBI page, as (notes, links).

    notes: note markers (with the note's text) and the numbers in front of notes that lead back.
    links: everything else the book links to, a place in the book or a web address.
    Both hit boxes and destinations come from the current font-size layout.
    """
    notes, links = [], []
    link = page.first_link
    if not link:
        return notes, links
    member, refs = None, {}
    try:
        if ends:
            member = spine(doc.name)[chapter]
            refs = chapter_links(doc.name, member)
    except (KeyError,IndexError,ET.ParseError,BadZipFile,ValueError,AttributeError):
        member, refs = None, {}
    w,h = page.rect.width,page.rect.height
    while link:
        current,link = link,link.next
        uri = current.uri
        r = current.rect
        # MuPDF also reports an empty box for a marker's inner <sup>; it cannot be tapped.
        if not uri or r.is_empty:
            continue
        box = [r.x0/w,r.y0/h,r.x1/w,r.y1/h]
        if current.is_external:
            if web_link(uri):
                links.append(dict(url=uri,rect=box))
            continue
        label,body,back = "",None,False
        try:
            if member is not None:
                # MuPDF gives the path inside the book; fall back to reading it as relative to this chapter.
                key = target("",uri)
                if key not in refs and target(member,uri) in refs:
                    key = target(member,uri)
                label,explicit = refs.get(key, ("",False))
                body = definition(doc.name,*key,explicit) if key in refs else None
                # A note's own number links back to its marker: no bubble, it just jumps back.
                # Marker and number may link to each other ([1] <-> [1]): the side that leads into
                # a note-like block (class="footnote"...) is the marker, the other one goes back.
                back = ((body is None or explicit and definition(doc.name,*key,False) is None)
                        and returns_to_marker(doc.name,key))
                if back or body is not None and not looks_like_note(doc.name,key,label):
                    body = None
            if ends:
                (ch, offset), _, y = doc.resolve_link(uri,chapters=True)
                if not (0 <= ch < len(ends) and 0 <= offset < ends[ch] - (ends[ch-1] if ch else 0)):
                    continue
                spot = (ends[ch-1] if ch else 0)+offset
            else:
                spot, _, y = doc.resolve_link(uri)
                if not 0 <= spot < len(doc):
                    continue
        except (KeyError, IndexError, ET.ParseError, BadZipFile, ValueError, TypeError, RuntimeError):
            continue
        place = dict(page=spot,y=max(0,min(1,y/h)),rect=box)
        if body is not None or back:
            notes.append(dict(label=label,body=body,back=back,**place))
        else:
            links.append(place)
    return notes, links
