'use strict';

const footnoteBubble = $('#epubNoteBubble');
let footnoteAnchor = null;

function positionFootnote() {
    if (!footnoteBubble.matches(':popover-open')) return;
    if (!footnoteAnchor?.isConnected) { footnoteBubble.hidePopover(); return }
    const a = footnoteAnchor.getBoundingClientRect(), v = viewport.getBoundingClientRect();
    if (a.bottom < v.top || a.top > v.bottom || a.right < v.left || a.left > v.right) {
        footnoteBubble.hidePopover();
        return;
    }
    const w = footnoteBubble.offsetWidth, h = footnoteBubble.offsetHeight;
    const center = (a.left + a.right) / 2;
    const left = Math.max(8, Math.min(center - w / 2, innerWidth - w - 8));
    const above = a.top >= h + 18 || a.top > innerHeight - a.bottom;
    const top = above ? a.top - h - 10 : a.bottom + 10;
    footnoteBubble.style.left = left + 'px';
    footnoteBubble.style.top = Math.max(8,Math.min(top,innerHeight-h-8)) + 'px';
    footnoteBubble.style.setProperty('--arrow-x', Math.max(16,Math.min(center-left,w-16))+'px');
    footnoteBubble.dataset.side = above ? 'above' : 'below';
}

async function jumpToFootnote(ref) {
    footnoteBubble.hidePopover();
    const book = state.book;
    await jump(ref.page);
    if (state.book !== book || activeSurface?.page !== ref.page) return;
    const paper = activeSurface.node.getBoundingClientRect();
    // A note starts at the top; going back to the text leaves a few lines above the marker for context.
    const margin = ref.back ? viewport.clientHeight / 3 : 16;
    viewport.scrollTop += paper.top + ref.y * paper.height - viewport.getBoundingClientRect().top - margin;
    viewport.focus({preventScroll:true});
}

function openFootnote(ref, anchor) {
    clearSelection();
    if (preferences.epubNoteAction === 'jump' || !ref.body) return jumpToFootnote(ref);
    footnoteAnchor = anchor;
    $('#epubNoteTitle').textContent = '注释 ' + ref.label;
    const content = $('#epubNoteBody');
    content.textContent = ref.body;
    content.scrollTop = 0;
    $('#epubNoteJump').onclick = action(()=>jumpToFootnote(ref));
    footnoteBubble.showPopover();
    positionFootnote();
}

function buildFootnoteButtons(surface) {
    for (const ref of surface.meta.noteRefs || []) {
        const [x,y,u,v] = ref.rect;
        const anchor = el('button','epubRef');
        anchor.type='button';
        // ref.back: the number in front of a note, which leads back to its marker in the text.
        anchor.setAttribute('aria-label',ref.back ? '回到正文' : '注释 ' + ref.label);
        anchor.title=ref.back ? '回到正文' : '查看注释 ' + ref.label;
        Object.assign(anchor.style,{left:x*100+'%', top:y*100+'%', width:(u-x)*100+'%', height:(v-y)*100+'%'});
        anchor.onclick = action(()=>openFootnote(ref,anchor));
        surface.node.append(anchor);
    }
}
$('#epubNoteClose').onclick = () => { footnoteBubble.hidePopover(); footnoteAnchor?.focus({preventScroll:true}) };
viewport.addEventListener('scroll',positionFootnote,{passive:true});
window.addEventListener('resize',positionFootnote);
