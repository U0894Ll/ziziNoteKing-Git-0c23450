'use strict';

// Keep the live stroke incremental. Completed path chunks are never serialized again.
// Samples are joined with quadratic curves through their midpoints, so fast strokes and
// low-rate tablets draw round curves instead of visible corners.
function makeInkStroke(mark, meta) {
    const group = svg('g', {fill: 'none', stroke: mark.color, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'});
    const baseWidth = mark.size * meta.width / 600;
    const widthOf = band => baseWidth * (.3 + .7 * band / 32);
    // joint: where the drawn curve ends, halfway between the last two samples.
    let consumed = 0, previous, joint, startDot, path, commands, lastBand, segments, tail, ahead;

    function append() {
        while (consumed < mark.points.length) {
            const sample = mark.points[consumed++];
            const [x, y] = absolute(sample, meta);
            const pressure = mark.pressure ? sample[2] : 1;
            if (!previous) {
                startDot = svg('circle', {cx:x, cy:y, r:baseWidth * (.3 + .7 * pressure) / 2, fill:mark.color, stroke:'none'});
                group.append(startDot);
                joint = [x, y];
            } else {
                const band = Math.round((previous[2] + pressure) * 16);
                if (band !== lastBand || segments === 64) {
                    if (path) path.setAttribute('d', commands);
                    commands = 'M' + joint[0] + ' ' + joint[1];
                    path = svg('path', {'stroke-width':widthOf(band)});
                    group.append(path);
                    startDot?.remove(); startDot = null;
                    lastBand = band;
                    segments = 0;
                }
                joint = [(previous[0] + x) / 2, (previous[1] + y) / 2];
                commands += 'Q' + previous[0] + ' ' + previous[1] + ' ' + joint[0] + ' ' + joint[1];
                segments++;
            }
            previous = [x, y, pressure];
        }
        if (!path) return;
        path.setAttribute('d', commands);
        // The curve stops halfway to the newest sample; a short straight tail reaches it.
        if (!tail) { tail = svg('path', {}); group.append(tail); }
        tail.setAttribute('stroke-width', widthOf(lastBand));
        tail.setAttribute('d', 'M' + joint[0] + ' ' + joint[1] + 'L' + previous[0] + ' ' + previous[1]);
    }

    // Draw where the browser expects the nib to be next, to hide a frame of input delay.
    // Replaced on every frame and removed when the stroke ends.
    function predict(points) {
        if (!previous || !points.length) { finish(); return; }
        if (!ahead) { ahead = svg('path', {}); group.append(ahead); }
        ahead.setAttribute('stroke-width', widthOf(lastBand ?? Math.round(previous[2] * 32)));
        ahead.setAttribute('d', 'M' + previous[0] + ' ' + previous[1] +
            points.map(point => { const [x, y] = absolute(point, meta); return 'L' + x + ' ' + y }).join(''));
    }
    function finish() {
        ahead?.remove();
        ahead = null;
    }
    append();
    return {node:group, append, predict, finish};
}

function inkSample(event, bounds, usePressure, previous, lifting = false) {
    const sample = pos(event, bounds);
    if (!usePressure || event.pointerType !== 'pen') sample[2] = 1;
    else if (lifting && previous) sample[2] = previous[2];
    else {
        const raw = Math.max(0, Math.min(1, event.pressure));
        // Soften pressure jitter without delaying the position of the nib.
        sample[2] = previous ? previous[2] + .65 * (raw - previous[2]) : raw;
    }
    return sample;
}

// Use a native cursor so pen hover and fast mouse motion do not wait for a DOM paint.
let lastNibDiameter = 0;
function updateNibCursor(pageWidth) {
    const diameter = Math.max(3, Math.round(brush.ink.size * pageWidth / 600));
    if (!pageWidth || diameter === lastNibDiameter) return;
    lastNibDiameter = diameter;
    const center = Math.ceil(diameter / 2) + 2, size = 2 * center + 1;
    const circle = 'cx="' + center + '" cy="' + center + '" r="' + diameter / 2 + '"';
    const drawing = '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size +
        '" fill="none"><circle ' + circle + ' stroke="white" stroke-width="2.4"/><circle ' + circle +
        ' stroke="#252127" stroke-width="1"/></svg>';
    const cursor = 'url("data:image/svg+xml,' + encodeURIComponent(drawing) + '") ' + center + ' ' + center + ', default';
    viewport.style.setProperty('--nib-cursor', cursor);
}
