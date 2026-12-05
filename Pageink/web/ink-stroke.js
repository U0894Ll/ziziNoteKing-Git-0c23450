'use strict';

// Keep the live stroke incremental. Completed path chunks are never serialized again.
function makeInkStroke(mark, meta) {
    const group = svg('g', {fill: 'none', stroke: mark.color, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'});
    const baseWidth = mark.size * meta.width / 600;
    let consumed = 0, previous, startDot, path, commands, lastBand, segments;

    function append() {
        while (consumed < mark.points.length) {
            const sample = mark.points[consumed++];
            const [x, y] = absolute(sample, meta);
            const pressure = mark.pressure ? sample[2] : 1;
            if (!previous) {
                startDot = svg('circle', {cx:x, cy:y, r:baseWidth * (.3 + .7 * pressure) / 2, fill:mark.color, stroke:'none'});
                group.append(startDot);
            } else {
                const band = Math.round((previous[2] + pressure) * 16);
                if (band !== lastBand || segments === 64) {
                    if (path) path.setAttribute('d', commands);
                    commands = 'M' + previous[0] + ' ' + previous[1];
                    path = svg('path', {'stroke-width':baseWidth * (.3 + .7 * band / 32)});
                    group.append(path);
                    startDot?.remove(); startDot = null;
                    lastBand = band;
                    segments = 0;
                }
                commands += 'L' + x + ' ' + y;
                segments++;
            }
            previous = [x, y, pressure];
        }
        if (path) path.setAttribute('d', commands);
    }
    append();
    return {node:group, append};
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
