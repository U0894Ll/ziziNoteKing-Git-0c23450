'use strict';

// The movements that need measuring: covers flying between shelf and reader, books settling on the shelf,
// pages arriving, and the marker that slides to the chosen item. What CSS can do alone is in motion.css.
const easeOut = 'cubic-bezier(.22,1,.36,1)';
const moving = () => document.documentElement.dataset.motion === 'on';

// Where an element is once it has finished sliding in. Measure pages with this, not getBoundingClientRect(),
// wherever one may still be arriving.
function restingRect(node) {
    const box = node.getBoundingClientRect(), [x, y = '0'] = getComputedStyle(node).translate.split(' ');
    return x === 'none' ? box : new DOMRect(box.left - parseFloat(x), box.top - parseFloat(y), box.width, box.height);
}

// A marker behind the chosen button of a group. It slides there instead of jumping.
function followMark(holder, chosen) {
    const mark = el('span', 'slideMark');
    mark.setAttribute('aria-hidden', 'true');
    holder.classList.add('markHolder');
    holder.prepend(mark);
    let last = '';
    function place() {
        if (!holder.offsetWidth) return; // not on screen; the resize observer calls again
        const item = [...holder.querySelectorAll(chosen)].find(node => node.offsetWidth);
        mark.hidden = !item;
        if (!item) { last = ''; mark.classList.remove('placed'); return; }
        const box = [item.offsetLeft, item.offsetTop, item.offsetWidth, item.offsetHeight];
        if (last === box.join()) return;
        const first = !last;
        last = box.join();
        if (first) mark.classList.remove('placed');
        ['--x', '--y', '--w', '--h'].forEach((name, i) => mark.style.setProperty(name, box[i] + 'px'));
        // It appears in place the first time, and slides from then on.
        if (first) { mark.getBoundingClientRect(); mark.classList.add('placed'); }
    }
    new MutationObserver(place).observe(holder, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden'] });
    new ResizeObserver(place).observe(holder);
    return place;
}

// ---- covers between the shelf and the reader ----

// Where a picture shows inside an <img> with object-fit:contain; `down` is 1 when it stands at the bottom of its box.
function pictureBox(img, down, picture = img) {
    const box = img.getBoundingClientRect(), wide = picture.naturalWidth, high = picture.naturalHeight;
    if (!box.width || !wide || !high) return null;
    const scale = Math.min(box.width / wide, box.height / high);
    const width = wide * scale, height = high * scale;
    return { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) * down, width, height };
}
// The same once whatever is sliding it (the side panel coming in, a book rising) has finished.
function restingBox(img, down, picture = img) {
    const box = pictureBox(img, down, picture);
    for (let node = img; box && node; node = node.parentElement) {
        const [x, y = '0'] = getComputedStyle(node).translate.split(' ');
        if (x !== 'none') { box.left -= parseFloat(x); box.top -= parseFloat(y); }
    }
    return box;
}
const onScreen = (box, area) => box && box.top + box.height > area.top + 8 && box.top < area.bottom - 8;

// The cover of a book on the shelf, as it stands there now: the one just clicked, or any other in view.
function shelfCover(id, box = pictureBox) {
    if (!moving() || $('#home').hidden) return null;
    const area = $('#home').getBoundingClientRect();
    const places = $$('#home [data-shelf-book]').filter(node => node.dataset.shelfBook === id && !node.hidden);
    const clicked = document.activeElement?.closest('[data-shelf-book]');
    for (const place of places.sort((a, b) => (b === clicked) - (a === clicked))) {
        const img = place.querySelector('img');
        const spot = img && box(img, 1);
        if (onScreen(spot, area)) return { img, box: spot };
    }
    return null;
}
// Carry a picture from one box to another. Sideways and down run at different speeds, so it moves in an arc.
let flight = null;
function flyCover(src, from, target, to) {
    flight?.();
    const carrier = el('div', 'flyingCover'), img = el('img');
    img.src = src;
    img.alt = '';
    Object.assign(carrier.style, { left: to.left + 'px', top: to.top + 'px', width: to.width + 'px', height: to.height + 'px' });
    carrier.append(img);
    document.body.append(carrier);
    target.style.visibility = 'hidden';
    const done = flight = () => {
        if (flight === done) flight = null;
        target.style.visibility = '';
        carrier.remove();
    };
    const timing = { duration: 520, fill: 'both' };
    carrier.animate([{ translate: from.left - to.left + 'px 0' }, { translate: '0 0' }], { ...timing, easing: 'cubic-bezier(.3,.7,.2,1)' });
    img.animate([{ transform: 'translateY(' + (from.top - to.top) + 'px) scale(' + from.width / to.width + ',' + from.height / to.height + ')' },
        { transform: 'none' }], { ...timing, easing: 'cubic-bezier(.35,.1,.15,1)' }).finished.then(done, done);
}
// Shelf to reader: `lifted` was taken from shelfCover() before the shelf went away.
function landCover(lifted) {
    if (!lifted || !moving()) return;
    // The reader shows the same picture, so its size is known before it has loaded there.
    const target = $('#readerCover'), box = restingBox(target, 0, lifted.img);
    if (box) flyCover(lifted.img.src, lifted.box, target, box);
}
// Reader to shelf: call readerCover() while the reader still shows, returnCover() once the shelf is drawn.
function readerCover() {
    if (!moving() || $('#layout').hidden || !state.book) return null;
    const img = $('#readerCover'), box = pictureBox(img, 0);
    return box && { src: img.src, box, id: state.book.id };
}
function returnCover(left) {
    const place = left && shelfCover(left.id, restingBox);
    if (place) flyCover(left.src, left.box, place.img, place.box);
}

// ---- books on the shelf ----

const tileBoxes = () => new Map(moving() && !$('#home').hidden
    ? $$('#shelfGrid .tileWrap').slice(0, 300).map(tile => [tile.dataset.shelfBook, tile.getBoundingClientRect()]) : []);
// After the shelf is drawn again: books that were there slide to their new place, new ones rise into theirs.
function settleTiles(before) {
    if (!moving() || $('#home').hidden) return;
    const bottom = innerHeight + 80;
    let fresh = 0;
    for (const tile of $$('#shelfGrid .tileWrap').slice(0, 300)) {
        const now = tile.getBoundingClientRect(), old = before.get(tile.dataset.shelfBook);
        if (now.top > bottom && !(old && old.top < bottom)) continue;
        if (old) {
            const x = old.left - now.left, y = old.top - now.top;
            if (x || y) tile.animate([{ translate: x + 'px ' + y + 'px' }, { translate: '0 0' }], { duration: 420, easing: easeOut });
        } else riseIn(tile, before.size ? 0 : fresh++);
    }
}
function riseIn(node, order = 0) {
    node.animate([{ opacity: 0, translate: '0 22px' }, { opacity: 1, translate: '0 0' }],
        { duration: 480, delay: Math.min(order, 16) * 26, easing: easeOut, fill: 'backwards' });
}
// Coming home: greeting, the book being read, then the shelf, one after the other.
function enterShelf() {
    if (!moving()) return;
    [$('.shelfheading'), $('#featured'), $('.collectionBar')].forEach((node, i) => riseIn(node, i * 2));
    settleTiles(new Map());
}

// ---- pages ----

// Pages come from the side they lie on: the next one from below (or from the right when pages are turned one by one).
// A jump further away only fades, and a book just opened rises into view.
function pagesArrive(nodes, distance, opened) {
    if (!moving() || (!distance && !opened)) return;
    const near = Math.abs(distance) <= 2, step = 30 * Math.sign(distance);
    const from = opened ? '0 34px' : !near ? '0 0' : pageFlow ? '0 ' + step + 'px' : step + 'px 0';
    for (const node of nodes) {
        node.animate([{ opacity: opened ? 0 : .3, translate: from }, { opacity: 1, translate: '0 0' }],
            { id: 'arrive', duration: opened ? 460 : 240, easing: easeOut });
    }
}
// Slide the pages from where they were, for example when the side panel opens and moves them over.
function pagesFrom(nodes, x) {
    if (!moving() || Math.abs(x) < 1) return;
    for (const node of nodes) node.animate([{ translate: x + 'px 0' }, { translate: '0 0' }], { id: 'arrive', duration: 320, easing: easeOut });
}
// Pressing, writing and zooming need the pages at their real place at once.
function pagesHere() {
    for (const { node } of mountedPages.values()) {
        for (const move of node.getAnimations()) if (move.id === 'arrive') move.finish();
    }
}
window.addEventListener('pointerdown', () => pagesHere(), true);

// ---- the rest ----

function toastIn(node) {
    for (const move of node.getAnimations()) move.cancel();
    if (moving()) node.animate([{ opacity: 0, translate: '0 16px', scale: .96 }, { opacity: 1, translate: '0 0', scale: 1 }], { duration: 340, easing: easeOut });
}
function toastOut(node) {
    if (!moving()) { node.hidden = true; return; }
    node.animate([{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '0 8px' }], { duration: 160, easing: 'ease-in' })
        .finished.then(() => { node.hidden = true }, () => {});
}
// Change colours with a fade over the whole window.
function crossfade(change) {
    if (!moving() || !document.startViewTransition || document.hidden) { change(); return; }
    const fade = document.startViewTransition(change);
    for (const stage of [fade.ready, fade.finished, fade.updateCallbackDone]) stage.catch(() => {});
}

followMark($('.tabs'), 'button.active');
followMark($('#tools'), '.tool.active');
followMark($('.collectionBar'), '.selected');
