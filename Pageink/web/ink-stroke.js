'use strict';

// Handwriting is paint on one transparent sheet per page, like a layer in SAI 2. The pen, the free
// highlighter and the eraser are laid onto the page's canvas in the order they were used, and the eraser
// takes paint off exactly where it passes. No stroke is an object on the page: there is nothing to select,
// hover, annotate or list as a note. Only the movements of the tools are stored (as marks), so the paint is
// drawn again, sharp, at every zoom. pdf_export.py draws the same shapes.
const paintKinds = new Set(['ink', 'marker', 'wipe']);
const isPaint = kind => paintKinds.has(kind);
const markerStrength = .46;
// A stroke is filled in runs of this many samples, so a long one costs no more per frame than a short one.
const paintRun = 40;

// The nib's size at a sample, as a share of the brush size. New strokes store it as the third number;
// older ones stored the raw pressure, or were drawn at one width.
function nibShare(mark, sample) {
    if (mark.kind === 'marker') return 1;
    if (mark.widths) return sample[2];
    return mark.pressure === false ? 1 : .3 + .7 * (sample[2] ?? .5);
}
// A run of round spots [x, y, radius] along the samples from..to-1. The samples are joined by curves through
// the points halfway between them, so fast strokes have no corners, and the width changes evenly on the way.
function paintSpots(mark, from, to, width, height) {
    const points = mark.points, unit = mark.size * width / 1200;
    const at = i => [points[i][0] * width, points[i][1] * height, unit * nibShare(mark, points[i])];
    const half = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    let knee = at(from), start = from ? half(at(from - 1), knee) : knee;
    const spots = [start];
    for (let i = from; i < to; i++) {
        const next = i + 1 < points.length ? at(i + 1) : knee;
        const end = i + 1 < points.length ? half(knee, next) : knee;
        const bend = Math.hypot(start[0] - 2 * knee[0] + end[0], start[1] - 2 * knee[1] + end[1]);
        const steps = Math.min(24, Math.max(1, Math.ceil(Math.sqrt(bend / .3))));
        for (let step = 1; step <= steps; step++) {
            const t = step / steps, a = (1 - t) * (1 - t), b = 2 * t * (1 - t), c = t * t;
            spots.push([0, 1, 2].map(k => a * start[k] + b * knee[k] + c * end[k]));
        }
        start = end;
        knee = next;
    }
    return spots;
}
// Two spots and the band between them, always drawn the same way round, so that filling many of them as
// one path gives their union without holes or seams.
function linkSpots(path, [x, y, r], [u, v, s]) {
    const far = Math.hypot(u - x, v - y);
    if (far <= Math.abs(r - s) + 1e-6) {
        const [cx, cy, radius] = r > s ? [x, y, r] : [u, v, s];
        path.moveTo(cx + radius, cy);
        path.arc(cx, cy, radius, 0, 2 * Math.PI);
        return;
    }
    const along = Math.atan2(v - y, u - x), lean = Math.acos((r - s) / far);
    path.moveTo(x + r * Math.cos(along + lean), y + r * Math.sin(along + lean));
    path.arc(x, y, r, along + lean, along - lean + 2 * Math.PI);
    path.arc(u, v, s, along - lean, along + lean);
    path.closePath();
}
function paintSamples(context, mark, from, to) {
    const {width, height} = context.canvas;
    if (!width || from >= to) return;
    const spots = paintSpots(mark, from, to, width, height), path = new Path2D();
    for (let i = 1; i < spots.length; i++) linkSpots(path, spots[i - 1], spots[i]);
    context.globalCompositeOperation = mark.kind === 'wipe' ? 'destination-out' : 'source-over';
    // One fill for a whole highlighter stroke, so it is not darker where it crosses itself.
    context.globalAlpha = mark.kind === 'marker' ? markerStrength : 1;
    context.fillStyle = mark.color || '#000';
    context.fill(path);
}
function paintStroke(context, mark) {
    const count = mark.points.length, run = mark.kind === 'marker' ? count : paintRun;
    for (let i = 0; i < count; i += run) paintSamples(context, mark, i, Math.min(count, i + run));
}

function paintWidth(surface) {
    const limit = lowPower() ? 1600 : 3000;
    return Math.max(1, Math.min(limit, Math.round(surface.node.clientWidth * (window.devicePixelRatio || 1))));
}
function pagePaint(page) { return marksOnPage(page).filter(mark => isPaint(mark.kind)) }
// Bring the page's canvas up to date with its paint. Strokes already on it stay; anything else (undo, a new
// zoom) paints the sheet afresh. Pages without paint hold no canvas memory, unless one is about to be painted.
function renderPaint(surface, writing = false) {
    if (!surface?.meta || draft?.paint?.surface === surface) return;
    const strokes = pagePaint(surface.page), canvas = surface.paint;
    if (!strokes.length && !writing) {
        releasePaint(surface);
        return;
    }
    const width = paintWidth(surface), height = Math.max(1, Math.round(width * surface.meta.height / surface.meta.width));
    const kept = surface.painted;
    let from = kept?.length ?? 0;
    if (!kept || canvas.width !== width || canvas.height !== height ||
        kept.length > strokes.length || kept.some((id, i) => strokes[i].id !== id)) {
        canvas.width = width;
        canvas.height = height;
        from = 0;
    }
    const context = canvas.getContext('2d');
    for (const mark of strokes.slice(from)) paintStroke(context, mark);
    surface.painted = strokes.map(mark => mark.id);
}
function releasePaint(surface) {
    surface.paint.width = surface.paint.height = 0;
    surface.wet?.remove();
    surface.wet = null;
    surface.painted = null;
}

// Page-fraction bounds of a stroke with its width, kept while the mark object lives.
const paintBounds = new WeakMap();
function paintBox(mark, meta) {
    let box = paintBounds.get(mark);
    if (!box) {
        const padX = mark.size / 1200, padY = padX * meta.width / meta.height;
        box = [Infinity, Infinity, -Infinity, -Infinity];
        for (const [x, y] of mark.points) box = [Math.min(box[0], x - padX), Math.min(box[1], y - padY),
            Math.max(box[2], x + padX), Math.max(box[3], y + padY)];
        paintBounds.set(mark, box);
    }
    return box;
}
function wipesPaint(wipe, meta, strokes) {
    const [x, y, u, v] = paintBox(wipe, meta), path = wipe.points.map(point => absolute(point, meta));
    return strokes.some(mark => {
        if (mark.kind === 'wipe') return false;
        const box = paintBox(mark, meta);
        if (box[0] > u || box[2] < x || box[1] > v || box[3] < y) return false;
        const line = mark.points.map(point => absolute(point, meta)), reach = (wipe.size + mark.size) * meta.width / 1200;
        return line.some((b, i) => path.some((d, k) => segmentGap(line[Math.max(0, i - 1)], b, path[Math.max(0, k - 1)], d) <= reach));
    });
}

// Hand steadying (手抖修正, 0-15 as in SAI 2): the line follows the pen with this delay in milliseconds,
// which irons out a trembling hand. The line catches up whenever the pen slows down.
function steadyDelay(level) { return level ? 2 * level + .35 * level * level : 0 }
function follow(nib, x, y, share, time, delay) {
    const passed = Math.max(0, time - nib.time);
    const near = delay ? 1 - Math.exp(-passed / delay) : 1;
    nib.x += near * (x - nib.x);
    nib.y += near * (y - nib.y);
    // Pressure jitters more than the position does, so it is always softened a little.
    nib.share += (1 - Math.exp(-passed / 7)) * (share - nib.share);
    nib.time = Math.max(nib.time, time);
}

// A stroke being made: the pen or the free highlighter puts paint on the page, 'wipe' takes it off.
function beginPaint(surface, event, kind) {
    renderPaint(surface, true);
    const tool = kind === 'ink' ? brush.ink : kind === 'marker' ? brush.highlight : brush.eraser;
    const {width: pageWidth, height: pageHeight} = surface.node.getBoundingClientRect();
    const before = surface.painted, book = state.book;
    const mark = { id: crypto.randomUUID(), page: surface.page, kind, size: tool.size, widths: true, points: [] };
    if (kind !== 'wipe') mark.color = tool.color;
    const pressed = event.pointerType === 'pen' && kind !== 'marker' && tool.pressure;
    const floor = kind === 'ink' ? tool.floor / 100 : .2;
    const delay = kind === 'ink' ? steadyDelay(tool.steady) : 0;
    const sheet = surface.paint.getContext('2d');
    // Paint that is still changing (the end of the line) is kept apart until it is final.
    if (kind !== 'wipe' && !surface.wet) {
        surface.wet = el('canvas', 'paintLayer');
        surface.paint.after(surface.wet);
    }
    if (kind !== 'wipe' && (surface.wet.width !== surface.paint.width || surface.wet.height !== surface.paint.height)) {
        surface.wet.width = surface.paint.width;
        surface.wet.height = surface.paint.height;
    }
    const wet = kind === 'wipe' ? null : surface.wet.getContext('2d');
    let frame = 0, dried = 0, damp = null, ahead = [], aim, nib;

    const place = sample => {
        const bounds = surface.node.getBoundingClientRect();
        // A stroke may run off the page; the sheet cuts it off at the edge.
        const inside = v => Math.max(-.1, Math.min(1.1, v));
        return [inside((sample.clientX - bounds.left) / bounds.width), inside((sample.clientY - bounds.top) / bounds.height)];
    };
    const share = pressure => pressed ? floor + (1 - floor) * Math.max(0, Math.min(1, pressure)) : 1;
    const rounded = (x, y, s) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5, Math.round(s * 1e3) / 1e3];
    function put(x, y, s) {
        const last = mark.points.at(-1), point = rounded(x, y, s);
        // Pressing harder on one spot makes the spot grow.
        if (last && Math.hypot((x - last[0]) * pageWidth, (y - last[1]) * pageHeight) < .35) last[2] = Math.max(last[2], point[2]);
        else mark.points.push(point);
    }
    function clearWet() {
        if (damp) wet.clearRect(...damp);
        damp = null;
    }
    function draw() {
        const count = mark.points.length;
        // The newest two samples can still change; everything before them is final.
        if (kind === 'wipe') {
            const done = Math.max(dried, count - 2);
            surface.painted = null;
            paintSamples(sheet, mark, dried, done);
            dried = done;
            paintSamples(sheet, mark, dried, count);
            return;
        }
        while (kind === 'ink' && count - 2 >= dried + paintRun) {
            surface.painted = null;
            paintSamples(sheet, mark, dried, dried + paintRun);
            dried += paintRun;
        }
        clearWet();
        const shown = {...mark, points: mark.points.concat(ahead)};
        paintSamples(wet, shown, dried, shown.points.length);
        const {width, height} = wet.canvas, pad = mark.size * width / 1200 + 3;
        const part = shown.points.slice(Math.max(0, dried - 1));
        const xs = part.map(p => p[0] * width), ys = part.map(p => p[1] * height);
        const left = Math.floor(Math.min(...xs) - pad), top = Math.floor(Math.min(...ys) - pad);
        damp = [left, top, Math.ceil(Math.max(...xs) + pad) - left, Math.ceil(Math.max(...ys) + pad) - top];
    }
    function lagging() { return Math.hypot((aim[0] - nib.x) * pageWidth, (aim[1] - nib.y) * pageHeight) > .4 }
    function schedule() { frame ||= requestAnimationFrame(tick) }
    function tick(now) {
        frame = 0;
        if (delay && now - nib.time > 10) {
            // The pen is resting: let the line reach it.
            follow(nib, ...aim, now, delay);
            put(nib.x, nib.y, nib.share);
            ahead = [];
        }
        draw();
        if (delay && lagging()) schedule();
    }
    function move(event) {
        const batch = event.getCoalescedEvents?.();
        for (const sample of batch?.length ? batch : [event]) {
            aim = [...place(sample), share(sample.pressure)];
            follow(nib, ...aim, sample.timeStamp, delay);
            put(nib.x, nib.y, nib.share);
        }
        // Draw on to where the browser expects the pen to be next, to hide a frame of delay.
        const guess = {...nib};
        ahead = kind !== 'ink' ? [] : (event.getPredictedEvents?.() || []).map(sample => {
            follow(guess, ...place(sample), aim[2], sample.timeStamp, delay);
            return rounded(guess.x, guess.y, guess.share);
        });
        schedule();
    }
    // The pen left the page: dry the rest of the line and store the stroke.
    async function finish(event) {
        cancelAnimationFrame(frame);
        // A pen lifted in full motion thins out over the last stretch; one that stopped first ends round.
        if (event) aim = [...place(event), pressed ? floor : 1];
        put(aim[0], aim[1], pressed && lagging() ? floor : nib.share);
        ahead = [];
        if (wet) clearWet();
        if (kind === 'wipe') draw();
        else paintSamples(sheet, mark, dried, mark.points.length);
        if (state.book !== book) return;
        if (kind === 'wipe' && !wipesPaint(mark, surface.meta, pagePaint(surface.page))) {
            // No paint here, so the eraser takes off the highlights and shapes it touched, each as a whole.
            surface.painted = before;
            renderPaint(surface);
            const group = crypto.randomUUID();
            await Promise.all(marksUnder(mark, surface).map(under => saveMark(under, { remove: true, group })));
            return;
        }
        surface.painted = [...before, mark.id];
        await saveMark(mark);
    }
    function cancel() {
        cancelAnimationFrame(frame);
        if (wet) clearWet();
        surface.painted = null;
        if (mountedPages.get(surface.page) === surface) renderPaint(surface);
    }

    aim = [...place(event), share(event.pressure)];
    nib = { x: aim[0], y: aim[1], share: aim[2], time: event.timeStamp };
    put(...aim);
    draft = { pointer: event.pointerId, type: event.pointerType, paint: { surface, move, finish, cancel } };
    draw();
}
// Give up whatever is being drawn, for example when the page is turned or two fingers start a zoom.
function dropDraft() {
    const lost = draft;
    draft = null;
    lost?.paint?.cancel();
    lost?.node?.remove();
}
// Take all paint off a page in one undoable step. The newest goes first, so that undoing puts the strokes
// back in the order they were made.
async function clearPaint(page) {
    const group = crypto.randomUUID();
    await Promise.all(pagePaint(page).reverse().map(mark => saveMark(mark, { remove: true, group })));
}

// Use a native cursor so pen hover and fast mouse motion do not wait for a DOM paint.
let lastNibDiameter = 0, nibCursor = 'crosshair';
function updateNibCursor() {
    const tool = state.mode === 'erase' ? brush.eraser : brush.ink;
    const diameter = Math.max(3, Math.round(tool.size * paperWidth / 600));
    if (!paperWidth || diameter === lastNibDiameter) return;
    lastNibDiameter = diameter;
    const center = Math.ceil(diameter / 2) + 2, size = 2 * center + 1;
    const circle = 'cx="' + center + '" cy="' + center + '" r="' + diameter / 2 + '"';
    const drawing = '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size +
        '" fill="none"><circle ' + circle + ' stroke="white" stroke-width="2.4"/><circle ' + circle +
        ' stroke="#252127" stroke-width="1"/></svg>';
    // Browsers refuse cursors above 128 pixels; the crosshair takes over there.
    nibCursor = 'url("data:image/svg+xml,' + encodeURIComponent(drawing) + '") ' + center + ' ' + center + ', crosshair';
    for (const surface of mountedPages.values()) surface.ink.style.setProperty('--nib-cursor', nibCursor);
}
