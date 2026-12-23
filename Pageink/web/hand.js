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
    viewport.classList.toggle('inkTool', mode === 'ink' || mode === 'erase');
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
    // A noisy last sample must not throw the page across the whole book.
    const speed = Math.hypot(vx, vy), cap = 6;
    if (speed > cap) { vx *= cap / speed; vy *= cap / speed }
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
        const decay = Math.pow(.955, dt / 16);
        vx *= decay;
        vy *= decay;
        glideFrame = Math.hypot(vx, vy) > .03 ? requestAnimationFrame(step) : 0;
    };
    glideFrame = requestAnimationFrame(step);
}

// Scroll speed at the moment the drag ended, in pixels per millisecond, or null when the pointer
// was held still before letting go. A straight-line fit over the last 80 ms smooths out the
// jitter of a pen nib leaving the tablet.
function releaseVelocity(trail, releasedAt) {
    const last = trail.at(-1);
    if (!last || releasedAt - last[0] > 50) return null;
    const recent = trail.filter(([time]) => last[0] - time <= 80);
    if (recent.length < 3 || last[0] - recent[0][0] < 12) return null;
    const mean = index => recent.reduce((sum, sample) => sum + sample[index], 0) / recent.length;
    const mt = mean(0), mx = mean(1), my = mean(2);
    let tt = 0, tx = 0, ty = 0;
    for (const [t, x, y] of recent) {
        tt += (t - mt) ** 2;
        tx += (t - mt) * (x - mx);
        ty += (t - mt) * (y - my);
    }
    // The page moves the opposite way to the pointer.
    return tt ? [-tx / tt, -ty / tt] : null;
}

function endHandDrag(flick = false, releasedAt = performance.now()) {
    if (!handDrag) return;
    const drag = handDrag;
    handDrag = null;
    viewport.classList.remove('draggingPage');
    if (viewport.hasPointerCapture(drag.id)) viewport.releasePointerCapture(drag.id);
    syncModeButtons();
    scheduleWindow();
    const velocity = flick ? releaseVelocity(drag.trail, releasedAt) : null;
    if (velocity && Math.hypot(...velocity) > .25) glide(...velocity);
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

// The hand drags with the left button. The middle button (wheel press) is left to the browser's own autoscroll;
// browsers on Linux have none, so there it drags the page, in every tool.
// Touch pans natively, leaving the two-finger book zoom recognizer in control.
viewport.addEventListener('pointerdown', event => {
    stopHandGlide();
    const middle = state.linux && event.button === 1 && event.pointerType === 'mouse';
    // EPUB note marks sit on the page; the hand still drags from them, and a plain tap opens the note.
    const note = middle ? null : event.target.closest('.epubRef,.pageLink');
    if (!(middle || (handActive() && event.button === 0)) || draft || handDrag ||
        event.pointerType === 'touch' || (!middle && !note && event.target.closest('button'))) return;
    event.preventDefault();
    if (middle) event.stopPropagation();
    viewport.focus({preventScroll:true});
    viewport.setPointerCapture(event.pointerId);
    handDrag = {id:event.pointerId, x:event.clientX, y:event.clientY, note,
        left:viewport.scrollLeft, top:viewport.scrollTop, trail:[[event.timeStamp, event.clientX, event.clientY]]};
    viewport.classList.add('draggingPage');
    syncModeButtons();
}, true);
// No middle-click paste on Linux.
viewport.addEventListener('mousedown', event => { if (state.linux && event.button === 1) event.preventDefault() });
viewport.addEventListener('pointermove', event => {
    if (event.pointerId !== handDrag?.id) return;
    // Moving more than a nib's wobble turns a tap on a note mark into a drag.
    if (handDrag.note && Math.hypot(event.clientX - handDrag.x, event.clientY - handDrag.y) > 6) handDrag.note = null;
    viewport.scrollTo({
        left: panLocked('x') ? viewport.scrollLeft : handDrag.left + handDrag.x - event.clientX,
        top: panLocked('y') ? viewport.scrollTop : handDrag.top + handDrag.y - event.clientY,
        behavior: 'instant'
    });
    // Every sample the tablet sent since the last frame, with its own time, for the flick speed.
    const samples = event.getCoalescedEvents?.();
    const trail = handDrag.trail;
    for (const sample of samples?.length ? samples : [event]) trail.push([sample.timeStamp, sample.clientX, sample.clientY]);
    while (trail.length > 2 && trail.at(-1)[0] - trail[0][0] > 150) trail.shift();
});
for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    viewport.addEventListener(type, event => {
        if (event.pointerId !== handDrag?.id) return;
        // The drag holds the pointer, so the browser sends no click to the mark itself. Open the note
        // once this release is over: a popover shown during pointerup is light-dismissed by that same pointerup.
        const note = type === 'pointerup' ? handDrag.note : null;
        endHandDrag(type === 'pointerup' && !note, event.timeStamp);
        if (note) setTimeout(() => { if (note.isConnected) note.click() });
    });
}
// A pen near the screen switches off the browser's own pen scrolling in the hand tool (#viewport.penNear
// in reading.css). Chromium treats a pen like a finger: after a few pixels it took the drag over, cancelled
// ours and scrolled the page itself, with a dead zone at the start and no glide, which felt stiff.
// It is decided when the nib touches down, so it is set while the pen hovers and fingers keep native panning.
function setPenNear(near) {
    if (viewport.classList.contains('penNear') !== near) viewport.classList.toggle('penNear', near);
}
for (const type of ['pointerover', 'pointermove', 'pointerdown']) {
    viewport.addEventListener(type, event => {
        if (event.pointerType === 'pen') setPenNear(true);
        else if (event.pointerType === 'touch' && type === 'pointerdown') setPenNear(false);
    }, {capture:true, passive:true});
}
viewport.addEventListener('pointerleave', event => {
    if (event.pointerType === 'pen' && event.pointerId !== handDrag?.id) setPenNear(false);
});
// A pen held still for a moment can raise a context menu; never in the middle of a drag.
viewport.addEventListener('contextmenu', event => {
    if (handDrag) { event.preventDefault(); event.stopPropagation() }
}, true);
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
    }
});
// Space belongs to the hand alone. The browser would also press whatever has the focus with it: closing a
// dialog gives the focus back to the button that opened it, so Space used to open the settings again, and an
// open tool panel had its focused button pressed. Enter still presses a focused button. Only boxes being typed
// in and the controls inside a dialog keep their Space. Caught on the way down, before any panel sees it.
const typingBox = 'textarea, select, [contenteditable]:not([contenteditable=false]), ' +
    'input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file], [type=button])';
window.addEventListener('keydown', event => {
    if (event.code !== 'Space' || event.isComposing || $('#dialog').open || event.target.closest?.(typingBox)) return;
    const reading = state.book && $('#home').hidden;
    // The bookshelf has no hand: there Space may still scroll the page, but it presses nothing.
    if (!reading && !event.target.closest?.('button, input, a, summary')) return;
    event.preventDefault();
    if (!reading || spaceHeld || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    spaceHeld = true;
    syncModeButtons();
}, true);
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
