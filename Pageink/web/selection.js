'use strict';

function rangeOnPage(range, surface) {
    const layer = surface.text;
    if (!surface.meta || !range.intersectsNode(layer)) return null;
    // Chromium sometimes places a drag endpoint on the glyph span, before/after its text node.
    const startGlyph=range.startContainer, endGlyph=range.endContainer;
    if(startGlyph.parentElement===layer || endGlyph.parentElement===layer){
        const startOffset=range.startOffset, endOffset=range.endOffset;
        range=range.cloneRange();
        if(startGlyph.parentElement===layer)range.setStart(startGlyph.firstChild,startOffset?startGlyph.textContent.length:0);
        if(endGlyph.parentElement===layer)range.setEnd(endGlyph.firstChild,endOffset?endGlyph.textContent.length:0);
    }
    const directSpan = node => node.parentElement?.closest('.textLayer > span');
    const first = directSpan(range.startContainer);
    const last = directSpan(range.endContainer);
    let span = layer.contains(first) ? first : layer.firstElementChild;
    const stop = layer.contains(last) ? last.nextElementSibling : null;
    const rects = [], parts = [];
    let previousLine = -1;
    for (; span && span !== stop; span = span.nextElementSibling) {
        if (!range.intersectsNode(span)) continue;
        const line = Number(span.dataset.line);
        const [text, x, y, right, bottom] = surface.meta.lines[line][Number(span.dataset.col)];
        const start = range.startContainer === span.firstChild ? range.startOffset : 0;
        const end = range.endContainer === span.firstChild ? range.endOffset : text.length;
        if (end <= start) continue;
        if (previousLine !== line || span.hasAttribute('data-after-ref')) {
            if (previousLine !== -1 && previousLine !== line) parts.push('\n');
            rects.push([x, y, right, bottom]);
            previousLine = line;
        } else {
            const r = rects.at(-1);
            r[0] = Math.min(r[0], x); r[1] = Math.min(r[1], y);
            r[2] = Math.max(r[2], right); r[3] = Math.max(r[3], bottom);
        }
        parts.push(text.slice(start, end));
    }
    return rects.length ? { rects, text: parts.join('') } : null;
}

function selectionData() {
    const selected = window.getSelection();
    if (!activeSurface?.meta || !selected.rangeCount || selected.isCollapsed) return null;
    const range = selected.getRangeAt(0);
    const layer = activeSurface.text;
    return layer.contains(range.startContainer) && layer.contains(range.endContainer)
        ? rangeOnPage(range, activeSurface) : null;
}

// Fill all rectangles in one path so intersecting glyph or line boxes share one coat.
function highlightShape(rects, width, height, color) {
    const path = rects.map(([x, y, right, bottom]) =>
        'M' + x * width + ' ' + y * height + 'H' + right * width + 'V' + bottom * height + 'H' + x * width + 'Z').join(' ');
    return svg('path', { d: path, fill: color });
}

let selectionFrame = 0;
function refreshSelectionPreview() {
    selectionFrame = 0;
    const selected = window.getSelection();
    const range = selected.rangeCount && !selected.isCollapsed ? selected.getRangeAt(0) : null;
    for (const surface of mountedPages.values()) {
        const data = range && rangeOnPage(range, surface);
        if (!data) {
            surface.preview?.remove();
            surface.preview = null;
            continue;
        }
        if (!surface.preview) {
            surface.preview = svg('svg', { class: 'selectionPreview', 'aria-hidden': 'true',
                viewBox: '0 0 1 1', preserveAspectRatio: 'none' });
            surface.node.append(surface.preview);
        }
        surface.preview.replaceChildren(highlightShape(data.rects, 1, 1, 'currentColor'));
    }
}

function clearSelection() {
    selection = null;
    $('#selectionBar').hidden = true;
    window.getSelection()?.removeAllRanges();
    for (const surface of mountedPages.values()) {
        surface.preview?.remove(); surface.preview = null;
    }
}
async function commitHighlight(data = selection, writeNote = false, kind = 'highlight') {
    if (!data?.rects) return;
    const epub = isEpubBook();
    if (epub && kind !== 'highlight') return;
    clearSelection();
    const mark = { id: crypto.randomUUID(), page: state.page, note: '', kind, color: kind==='highlight'?brush.highlight.color:brush.ink.color, ...data };
    await saveMark(mark);
    if (writeNote) { noteDialog(mark.id); return }
    say('已添加'+(textMarkNames[kind]||'高亮')+' · 单击可写笔记');
}
for(const b of $$('[data-text-mark]')){
    b.onpointerdown=e=>e.preventDefault();
    b.onclick=action(()=>commitHighlight(selection,false,b.dataset.textMark));
}
$('#makeHighlight').onpointerdown = event => event.preventDefault();
$('#makeHighlight').onclick = action(() => commitHighlight());
function onTextPointerUp(event) {
    if (event.button !== 0) return;
    const x = event.clientX, y = event.clientY;
    setTimeout(action(async () => {
        selection = selectionData();
        const bar = $('#selectionBar');
        if (!selection) { bar.hidden = true; return }
        if (state.mode === 'highlight') return commitHighlight();
        for(const b of bar.querySelectorAll('[data-text-mark]'))b.hidden=state.book.ext!=='.pdf';
        bar.hidden=false;
        bar.style.left = Math.min(innerWidth - bar.offsetWidth - 6, Math.max(6, x - 35)) + 'px';
        bar.style.top = Math.max(4, y - 48) + 'px';
        bar.hidden = false;
    }), 0);
}
document.addEventListener('selectionchange', () => {
    if (!selectionFrame) selectionFrame = requestAnimationFrame(refreshSelectionPreview);
    if (window.getSelection().isCollapsed) {
        selection = null; $('#selectionBar').hidden = true;
    }
});
