'use strict';

let spaceHeld = false;
let altArmed = false;
let handDrag = null;
let altTarget = null;
let altFrame = 0;
let glideFrame = 0;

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
    return spaceHeld || state.mode === 'hand' || !!handDrag;
}

function syncModeButtons() {
    // A drag keeps the hand until the button is released, even after Space is let go.
    const mode = spaceHeld || handDrag ? 'hand' : state.mode;
    const shapeButton=$('#shapeTool');
    shapeButton.classList.toggle('active', isShape(mode));
    shapeButton.querySelector('span').textContent=shapeNames[state.mode] || '图形';
    viewport.classList.toggle('handTool', mode === 'hand');
    viewport.classList.toggle('inkTool', mode === 'ink');
    for (const button of $$('#tools [data-mode]')) {
        const chosen = button.dataset.mode === mode;
        button.classList.toggle('active', chosen);
        button.setAttribute('aria-pressed', String(chosen));
    }
}

function stopHandGlide() {
    cancelAnimationFrame(glideFrame);
    glideFrame = 0;
}

// After a quick flick the page keeps sliding and slows down, like a touch screen.
function glide(vx, vy) {
    stopHandGlide();
    if (panLocked('x')) vx = 0;
    if (panLocked('y')) vy = 0;
    let last = null, carryX = 0, carryY = 0;
    const step = now => {
        // A frame's timestamp can predate the release, so the first step uses one frame.
        const dt = last === null ? 16 : Math.min(48, Math.max(0, now - last));
        last = now;
        const left = viewport.scrollLeft, top = viewport.scrollTop;
        const toLeft = left + vx * dt + carryX, toTop = top + vy * dt + carryY;
        viewport.scrollLeft = toLeft;
        viewport.scrollTop = toTop;
        // Keep sub-pixel steps for the next frame; a larger gap means the edge was reached.
        carryX = toLeft - viewport.scrollLeft;
        carryY = toTop - viewport.scrollTop;
        if (Math.abs(carryX) > 1) { vx = 0; carryX = 0 }
        if (Math.abs(carryY) > 1) { vy = 0; carryY = 0 }
        const decay = Math.pow(.94, dt / 16);
        vx *= decay;
        vy *= decay;
        glideFrame = Math.hypot(vx, vy) > .03 ? requestAnimationFrame(step) : 0;
    };
    glideFrame = requestAnimationFrame(step);
}

function endHandDrag(flick = false) {
    if (!handDrag) return;
    const drag = handDrag;
    handDrag = null;
    viewport.classList.remove('draggingPage');
    if (viewport.hasPointerCapture(drag.id)) viewport.releasePointerCapture(drag.id);
    syncModeButtons();
    scheduleWindow();
    // Speed over the last moments of the drag, in pixels per millisecond.
    const now = performance.now();
    const recent = drag.trail.filter(([time]) => now - time < 90);
    if (!flick || recent.length < 2) return;
    const [t0, x0, y0] = recent[0], [t1, x1, y1] = recent.at(-1);
    const dt = Math.max(16, t1 - t0);
    const vx = (x0 - x1) / dt, vy = (y0 - y1) / dt;
    if (Math.hypot(vx, vy) > .35) glide(vx, vy);
}

function releaseSpace() {
    if (!spaceHeld) return;
    spaceHeld = false;
    syncModeButtons();
}

function resetHandInput(keepAlt = false) {
    if (keepAlt !== true) { altArmed = false; cancelAltTurns() }
    releaseSpace();
    endHandDrag();
    stopHandGlide();
}

// The hand drags with the left button; the middle button (wheel press) drags in every tool.
// Touch pans natively, leaving the two-finger book zoom recognizer in control.
viewport.addEventListener('pointerdown', event => {
    stopHandGlide();
    const middle = event.button === 1 && event.pointerType === 'mouse';
    if (!(middle || (handActive() && event.button === 0)) || draft || handDrag ||
        event.pointerType === 'touch' || (!middle && event.target.closest('button'))) return;
    event.preventDefault();
    if (middle) event.stopPropagation();
    viewport.focus({preventScroll:true});
    viewport.setPointerCapture(event.pointerId);
    handDrag = {id:event.pointerId, x:event.clientX, y:event.clientY,
        left:viewport.scrollLeft, top:viewport.scrollTop, trail:[[performance.now(), event.clientX, event.clientY]]};
    viewport.classList.add('draggingPage');
    syncModeButtons();
}, true);
// Stop the browser's own middle-button autoscroll and, on Linux, middle-click paste.
viewport.addEventListener('mousedown', event => { if (event.button === 1) event.preventDefault() });
viewport.addEventListener('pointermove', event => {
    if (event.pointerId !== handDrag?.id) return;
    if (!panLocked('x')) viewport.scrollLeft = handDrag.left + handDrag.x - event.clientX;
    if (!panLocked('y')) viewport.scrollTop = handDrag.top + handDrag.y - event.clientY;
    const trail = handDrag.trail;
    trail.push([performance.now(), event.clientX, event.clientY]);
    if (trail.length > 12) trail.shift();
});
for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    viewport.addEventListener(type, event => {
        if (event.pointerId === handDrag?.id) endHandDrag(type === 'pointerup');
    });
}
// Any other input takes over from a gliding page.
viewport.addEventListener('wheel', stopHandGlide, {passive:true});
// Holding Space repeats its keydown, which must not stop a glide started from a Space drag.
window.addEventListener('keydown', event => {
    if (!event.repeat && event.code !== 'Space') stopHandGlide();
}, true);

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
