'use strict';

let spaceHeld = false;
let altArmed = false;
let handDrag = null;
let altTarget = null;
let altFrame = 0;

function cancelAltTurns() {
    cancelAnimationFrame(altFrame);
    altFrame = 0;
    altTarget = null;
}

function nextWithAlt() {
    const book = state.book;
    const page = turnTarget(1, altTarget?.book === book ? altTarget.page : state.page);
    if (page >= book.pages) return;
    altTarget = {book, page};
    if (altFrame) return;
    altFrame = requestAnimationFrame(action(async () => {
        altFrame = 0;
        const target = altTarget;
        if (!target || target.book !== state.book || !$('#home').hidden) return;
        try { await jump(target.page, false, target) }
        finally { if (altTarget === target) altTarget = null }
    }));
}

function handActive() {
    return spaceHeld || state.mode === 'hand';
}

function syncModeButtons() {
    const shapeButton=$('#shapeTool');
    shapeButton.classList.toggle('active',!spaceHeld && isShape(state.mode));
    shapeButton.querySelector('span').textContent=shapeNames[state.mode] || '图形';
    const mode = spaceHeld ? 'hand' : state.mode;
    viewport.classList.toggle('handTool', mode === 'hand');
    viewport.classList.toggle('inkTool', mode === 'ink');
    for (const button of $$('#tools [data-mode]')) {
        const chosen = button.dataset.mode === mode;
        button.classList.toggle('active', chosen);
        button.setAttribute('aria-pressed', String(chosen));
    }
}

function endHandDrag() {
    if (!handDrag) return;
    const id = handDrag.id;
    handDrag = null;
    viewport.classList.remove('draggingPage');
    if (viewport.hasPointerCapture(id)) viewport.releasePointerCapture(id);
    scheduleWindow();
}

function releaseSpace() {
    if (!spaceHeld) return;
    spaceHeld = false;
    if (state.mode !== 'hand') endHandDrag();
    syncModeButtons();
}

function resetHandInput(keepAlt = false) {
    if (keepAlt !== true) { altArmed = false; cancelAltTurns() }
    releaseSpace();
    endHandDrag();
}

// Touch pans natively, leaving the two-finger book zoom recognizer in control.
viewport.addEventListener('pointerdown', event => {
    if (!handActive() || draft || handDrag || event.button !== 0 ||
        event.pointerType === 'touch' || event.target.closest('button')) return;
    event.preventDefault();
    viewport.focus({preventScroll:true});
    viewport.setPointerCapture(event.pointerId);
    handDrag = {id:event.pointerId, x:event.clientX, y:event.clientY,
        left:viewport.scrollLeft, top:viewport.scrollTop};
    viewport.classList.add('draggingPage');
}, true);
viewport.addEventListener('pointermove', event => {
    if (event.pointerId !== handDrag?.id) return;
    if (!panLocked('x')) viewport.scrollLeft = handDrag.left + handDrag.x - event.clientX;
    if (!panLocked('y')) viewport.scrollTop = handDrag.top + handDrag.y - event.clientY;
});
for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    viewport.addEventListener(type, event => {
        if (event.pointerId === handDrag?.id) endHandDrag();
    });
}

function readerShortcutAllowed(event) {
    return !event.defaultPrevented && !event.isComposing && state.book && $('#home').hidden &&
        !$('#dialog').open && !document.querySelector(':popover-open') &&
        !event.target.closest?.('input, textarea, select, [contenteditable]:not([contenteditable=false])');
}

window.addEventListener('keydown', event => {
    if (event.key !== 'Alt') altArmed = false;
    if (!readerShortcutAllowed(event) || event.ctrlKey || event.metaKey) return;
    if (event.key?.toLowerCase() === 'b' && !event.altKey) {
        event.preventDefault();
        if (!event.repeat && state.mode !== 'read') action(()=>chooseMode('read'))();
        return;
    }
    if (event.shiftKey) return;
    if (event.key === 'Alt' && !event.getModifierState('AltGraph')) {
        if (!event.repeat) altArmed = !spaceHeld && !draft && !handDrag;
        event.preventDefault();
    } else if (event.code === 'Space' && !event.altKey) {
        // Tab-focused buttons retain standard keyboard activation.
        if (!spaceHeld && event.target.closest?.('button:focus-visible')) return;
        event.preventDefault();
        if (!spaceHeld) {
            spaceHeld = true;
            syncModeButtons();
        }
    }
});
window.addEventListener('keyup', event => {
    if (event.code === 'Space' && spaceHeld) {
        event.preventDefault();
        releaseSpace();
    } else if (event.key === 'Alt') {
        const turn = altArmed;
        altArmed = false;
        if (turn && readerShortcutAllowed(event) && !event.ctrlKey && !event.metaKey &&
            !event.shiftKey) {
            event.preventDefault();
            nextWithAlt();
        }
    }
});
// A chord or Alt+click is not a standalone Alt tap.
for (const type of ['pointerdown','wheel']) {
    window.addEventListener(type, () => { altArmed = false }, {capture:true, passive:true});
}
window.addEventListener('blur', resetHandInput);
document.addEventListener('visibilitychange', () => { if (document.hidden) resetHandInput() });
