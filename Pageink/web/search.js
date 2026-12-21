'use strict';
// Whole-book search (EPUB, MOBI and PDFs with a text layer) in the side panel's 搜索 tab.
// The reader keeps each book's text in memory (book_search.py), so every keystroke gets an answer.

const bookSearch = { book: null, result: null, current: null, seq: 0, timer: 0, poll: 0, warm: 0, dirty: false, running: null };
const searchPanel = el('div', 'searchPanel');
const searchInput = el('input', 'field searchInput');
searchInput.type = 'search';
searchInput.placeholder = '搜索全书文字';
searchInput.setAttribute('aria-label', '搜索全书文字');
searchInput.enterKeyHint = 'search';
const searchStatus = el('p', 'searchStatus');
searchStatus.setAttribute('aria-live', 'polite');
const searchHits = el('div', 'searchHits');
searchPanel.append(searchInput, searchStatus, searchHits);

// The same folding as book_search.folded: full-width letters and digits as ordinary ones, any case, no spaces.
function foldSearch(text) {
    let out = '';
    for (const char of text) {
        if (/\s/.test(char)) continue;
        const code = char.charCodeAt(0);
        const wide = (code >= 0xFF10 && code <= 0xFF19) || (code >= 0xFF21 && code <= 0xFF3A) || (code >= 0xFF41 && code <= 0xFF5A);
        out += (wide ? String.fromCharCode(code - 0xFEE0) : char).toLowerCase();
    }
    return out;
}
function searchQuery() { return foldSearch(searchInput.value) }
function searchShown() { return state.tab === 'search' && Boolean(bookSearch.result) && Boolean(searchQuery()) }

function renderSearchTab(holder) {
    if (bookSearch.book !== state.book?.id) resetSearch();
    if (holder.firstChild !== searchPanel || holder.childNodes.length !== 1) holder.replaceChildren(searchPanel);
}
function resetSearch() {
    bookSearch.book = state.book?.id ?? null;
    bookSearch.result = bookSearch.current = null;
    bookSearch.dirty = false;
    ++bookSearch.seq;
    clearTimeout(bookSearch.timer); clearTimeout(bookSearch.poll);
    searchInput.value = '';
    searchHits.replaceChildren();
    searchHint();
}
function searchHint() {
    const book = state.book;
    searchStatus.textContent = book && book.ext === '.pdf'
        ? '搜索这本 PDF 的文字层。扫描版要先用「OCR 与搜索」整本识别。'
        : '输入词语，立即列出全书出现的位置。按回车跳到下一处。';
}

// Page numbers as the pager shows them: separate EPUB notes count from 1 again.
function searchPageLabel(page) {
    const body = displayedBodyPages(state.book);
    return page < body ? String(page + 1) : '注 ' + (page - body + 1);
}

function runSearch() {
    bookSearch.running = searchNow().finally(() => { bookSearch.running = null });
    return bookSearch.running;
}
async function searchNow() {
    clearTimeout(bookSearch.timer); clearTimeout(bookSearch.poll);
    bookSearch.dirty = false;
    const token = ++bookSearch.seq, book = state.book, q = searchInput.value.trim();
    if (!book || !foldSearch(q)) {
        bookSearch.result = bookSearch.current = null;
        searchHits.replaceChildren(); searchHint(); markAllSearch();
        return;
    }
    let result;
    try {
        result = await request('/api/search?id=' + encodeURIComponent(book.id) + '&q=' + encodeURIComponent(q));
    } catch (error) {
        if (token === bookSearch.seq) searchStatus.textContent = error.message;
        return;
    }
    if (token !== bookSearch.seq || state.book !== book) return;
    bookSearch.result = result;
    if (!bookSearch.current || !result.hits.some(hit => sameHit(hit, bookSearch.current))) bookSearch.current = null;
    drawHits(result);
    markAllSearch();
    // The text of a book opened for the first time is still being read: ask again as more of it arrives.
    if (result.state === 'reading') bookSearch.poll = setTimeout(action(runSearch), 450);
}
function sameHit(a, b) { return a.page === b.page && a.nth === b.nth }

function drawHits(result) {
    const listed = result.hits.length;
    let status;
    if (result.state === 'error') status = '无法读取全书文字：' + result.error;
    else if (result.noText && !result.count) status = '这本书几乎没有可搜索的文字。扫描版 PDF 要先用「OCR 与搜索」整本识别。';
    else if (!result.count) status = result.state === 'reading' ? '还没找到' : '全书没有找到。';
    else status = '共 ' + result.count + ' 处' + (listed < result.count ? '，列出前 ' + listed + ' 处' : '');
    if (result.state === 'reading') status += ' · 正在读取全书文字 ' + result.done + ' / ' + result.total + ' 页';
    searchStatus.textContent = status;
    const rows = document.createDocumentFragment();
    for (const hit of result.hits) {
        const row = button('', 'row searchHit', () => openHit(hit, row));
        const label = el('span', 'label');
        label.append((hit.before ? '…' : '') + hit.before, el('mark', '', hit.match), hit.after + (hit.after ? '…' : ''));
        row.append(label, el('span', 'num', searchPageLabel(hit.page)));
        row.hit = hit;
        if (bookSearch.current && sameHit(hit, bookSearch.current)) row.classList.add('active');
        rows.append(row);
    }
    searchHits.replaceChildren(rows);
}

async function openHit(hit, row) {
    bookSearch.current = hit;
    for (const other of searchHits.querySelectorAll('.searchHit.active')) other.classList.remove('active');
    row?.classList.add('active');
    row?.scrollIntoView({ block: 'nearest' });
    if (innerWidth <= 720) showSide(false);
    const book = state.book;
    await jump(hit.page);
    const surface = mountedPages.get(hit.page);
    if (state.book !== book || !surface) return;
    await surface.ready;
    if (state.book !== book || bookSearch.current !== hit || !surface.meta) return;
    markSearch(surface);
    const spot = surface.searchCurrent;
    if (!spot) return;
    // Bring the words into view, a third of the way down, unless they are on screen already.
    const paper = surface.node.getBoundingClientRect(), view = viewport.getBoundingClientRect();
    const top = paper.top + spot[1] * paper.height, bottom = paper.top + spot[3] * paper.height;
    if (top < view.top + 24 || bottom > view.bottom - view.height / 4) viewport.scrollTop += top - view.top - view.height / 3;
    const left = paper.left + spot[0] * paper.width, right = paper.left + spot[2] * paper.width;
    if (left < view.left + 24 || right > view.right - 24) viewport.scrollLeft += left - view.left - view.width / 3;
}
// Enter goes to the next place after the one shown (or after this page); Shift+Enter goes back.
function stepHit(direction) {
    const rows = [...searchHits.children].filter(row => row.hit);
    if (!rows.length) return;
    const current = bookSearch.current;
    let index = current ? rows.findIndex(row => sameHit(row.hit, current)) : -1;
    if (index < 0) {
        index = direction > 0 ? rows.findIndex(row => row.hit.page >= state.page) - 1
            : rows.findLastIndex(row => row.hit.page <= state.page) + 1;
        if (index < -1) index = direction > 0 ? -1 : rows.length;
    }
    const next = rows[(index + direction + rows.length) % rows.length];
    return openHit(next.hit, next);
}

// Where the words are on a page: boxes, one per line they run over, for every match.
function pageMatches(meta, q) {
    let text = '';
    const owners = [], glyphs = [];
    for (const [lineIndex, line] of meta.lines.entries()) {
        for (const glyph of line) {
            const folded = foldSearch(glyph[0]);
            if (!folded) continue;
            for (let k = 0; k < folded.length; k++) owners.push(glyphs.length);
            text += folded;
            glyphs.push([lineIndex, glyph]);
        }
    }
    const matches = [];
    for (let at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + q.length)) {
        const boxes = [];
        let box = null, line = -1;
        for (let g = owners[at]; g <= owners[at + q.length - 1]; g++) {
            const [lineIndex, [, x, y, right, bottom]] = glyphs[g];
            if (right <= x || bottom <= y) continue;
            if (lineIndex !== line || !box) { box = [x, y, right, bottom]; boxes.push(box); line = lineIndex; continue }
            box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y);
            box[2] = Math.max(box[2], right); box[3] = Math.max(box[3], bottom);
        }
        if (boxes.length) matches.push(boxes);
    }
    return matches;
}
function markSearch(surface) {
    surface.searchLayer?.replaceChildren();
    surface.searchCurrent = null;
    if (!surface.meta || !searchShown()) return;
    const matches = pageMatches(surface.meta, searchQuery());
    if (!matches.length) return;
    if (!surface.searchLayer) {
        surface.searchLayer = el('div', 'searchMarks');
        surface.searchLayer.setAttribute('aria-hidden', 'true');
        surface.img.after(surface.searchLayer);
    }
    const current = bookSearch.current?.page === surface.page ? bookSearch.current.nth : -1;
    const marks = document.createDocumentFragment();
    for (const [index, boxes] of matches.entries()) {
        // The reader counts a page's matches in its own copy of the text; fall back to the first if this one has fewer.
        const chosen = index === current || (index === 0 && current >= matches.length);
        for (const [x, y, right, bottom] of boxes) {
            const mark = el('span', chosen ? 'current' : '');
            Object.assign(mark.style, { left: x * 100 + '%', top: y * 100 + '%', width: (right - x) * 100 + '%', height: (bottom - y) * 100 + '%' });
            marks.append(mark);
        }
        if (chosen) surface.searchCurrent = boxes.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
    }
    surface.searchLayer.replaceChildren(marks);
}
function markAllSearch() { for (const surface of mountedPages.values()) markSearch(surface) }

function scheduleSearch(delay = 90) {
    clearTimeout(bookSearch.timer); clearTimeout(bookSearch.poll);
    ++bookSearch.seq;
    bookSearch.dirty = true;
    bookSearch.timer = setTimeout(action(runSearch), delay);
}
searchInput.addEventListener('input', event => { if (!event.isComposing) scheduleSearch() });
searchInput.addEventListener('compositionend', () => scheduleSearch(0));
searchInput.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Enter') {
        event.preventDefault();
        const direction = event.shiftKey ? -1 : 1;
        action(async () => {
            // Typed and pressed Enter at once: step through the answer to what is in the box now.
            if (bookSearch.dirty) await runSearch();
            else if (bookSearch.running) await bookSearch.running;
            return stepHit(direction);
        })();
    } else if (event.key === 'Escape' && !searchInput.value) {
        viewport.focus({ preventScroll: true });
    }
});
$$('[data-tab]').forEach(tab => tab.addEventListener('click', () => {
    markAllSearch();
    if (state.tab === 'search') searchInput.focus();
}));

function openSearch() {
    if (!state.book || !$('#home').hidden) return;
    showSide(true);
    if (state.tab !== 'search') { state.tab = 'search'; updateStatus(); markAllSearch() }
    searchInput.focus();
    searchInput.select();
}
document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f'
        && !$('#dialog').open && $('#home').hidden && state.book) {
        event.preventDefault();
        openSearch();
    }
});

// A newly opened book: forget the last book's search, and start reading this one's text so the first search is instant.
function searchBookOpened(book) {
    clearTimeout(bookSearch.warm);
    if (bookSearch.book !== book.id) resetSearch();
    else if (searchInput.value.trim()) scheduleSearch(0); // same book again, e.g. a new EPUB text size moved the pages
    if (lowPower()) return;
    bookSearch.warm = setTimeout(() => {
        if (state.book?.id === book.id) post('search-index', { book: book.id }).catch(() => {});
    }, 2500);
}
