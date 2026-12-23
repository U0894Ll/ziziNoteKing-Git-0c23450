'use strict';

let pendingMarkWrites = Promise.resolve();
const queuedEdits = [];

function applyMarkEdit(marks, edit) {
    const index = marks.findIndex(mark => mark.id === edit.mark.id);
    const previous = index < 0 ? null : marks[index];
    if (edit.remove) {
        if (index >= 0) marks.splice(index, 1);
    } else if (index >= 0) {
        marks[index] = edit.mark;
    } else {
        marks.push(edit.mark);
    }
    return previous;
}

// Edits sharing a group (one eraser swipe) are undone and redone together.
function rememberEdit(previous, edit) {
    if (!edit.recordUndo) return;
    state.history.push({ previous, next: edit.remove ? null : edit.mark, group: edit.group });
    if (!edit.redoing) state.future = [];
}

async function recoverMarks(edit) {
    const book = edit.book;
    if (book !== state.book) return;
    let confirmed;
    try {
        confirmed = (await request('/api/book?id=' + book.id)).marks;
    } catch {
        // If the server is unreachable, roll back the affected mark locally.
        applyMarkEdit(book.marks, { mark: edit.previous || edit.mark, remove: !edit.previous });
    }
    if (book !== state.book) return;
    if (confirmed) book.marks = confirmed;
    state.history = [];
    state.future = [];
    // Later strokes are already visible, but their requests are still queued behind this one.
    for (const later of queuedEdits.slice(1)) {
        if (later.book !== book) continue;
        if (confirmed || later.mark.id === edit.mark.id) {
            later.previous = applyMarkEdit(book.marks, later);
        }
        rememberEdit(later.previous, later);
    }
    updateStatus();
    for (const surface of mountedPages.values()) renderMarks(surface);
}

function saveMark(mark, { remove = false, recordUndo = true, group, redoing = false } = {}) {
    const book = state.book;
    const edit = { book, mark, remove, recordUndo, group, redoing };
    edit.previous = applyMarkEdit(book.marks, edit);
    if (remove && !edit.previous) return Promise.resolve();
    rememberEdit(edit.previous, edit);
    updateStatus();
    const surface = mountedPages.get(mark.page);
    if (isPaint(mark.kind)) renderPaint(surface);
    else renderMarks(surface);
    queuedEdits.push(edit);

    const write = pendingMarkWrites.then(async () => {
        try {
            await post(remove ? 'delete' : 'mark', { book: book.id, fontSize:book.fontSize, page: mark.page, id: mark.id, mark });
        } catch (error) {
            await recoverMarks(edit);
            throw error;
        } finally {
            queuedEdits.shift();
        }
    });
    // Callers see their own error. The next edit or a page change can still proceed.
    pendingMarkWrites = write.catch(() => {});
    return write;
}

function addMark(properties) {
    return saveMark({ id: crypto.randomUUID(), page: state.page, note: '', ...properties });
}

async function undo() {
    await pendingMarkWrites;
    const last = state.history.at(-1);
    if (!last) return;
    const steps = [];
    do steps.push(state.history.pop());
    while (last.group && state.history.at(-1)?.group === last.group);
    for (const edit of steps) await saveMark(edit.previous || edit.next, { remove: !edit.previous, recordUndo: false });
    (state.future ||= []).push(steps);
    updateStatus();
    say(steps.length > 1 ? '已撤销 ' + steps.length + ' 处' : '已撤销');
}

async function redo() {
    await pendingMarkWrites;
    const steps = state.future?.pop();
    if (!steps) return;
    for (const edit of [...steps].reverse()) {
        await saveMark(edit.next || edit.previous, { remove: !edit.next, group: edit.group, redoing: true });
    }
    updateStatus();
    say('已重做');
}

$('#undo').onclick = action(undo);
$('#redo').onclick = action(redo);
async function toggleBookmark(page = state.page) {
    const book = state.book;
    const bookmark = book.marks.find(mark => mark.page === page && mark.kind === 'bookmark');
    if (bookmark) return saveMark(bookmark, { remove: true });
    const chapter = book.toc.filter(entry => entry[2] <= page + 1).at(-1);
    return addMark({ kind: 'bookmark', page, text: chapter?.[1] || book.title });
}
$('#bookmark').onclick = action(() => toggleBookmark());

function noteDialog(id) {
    const mark = state.book.marks.find(item => item.id === id);
    if (!mark) return;
    clearSelection();
    const body = dialog('第 ' + (mark.page + 1) + ' 页 · 批注');
    const input = el('textarea', 'field');
    input.placeholder = '写下你的想法…';
    input.setAttribute('aria-label', '文字笔记');
    input.value = mark.note || '';
    let requestedPanel = false;
    input.addEventListener('pointerup', event => {
        const pen = event.pointerType === 'pen' || (event.pointerType === 'mouse' && preferences.tabletMouse);
        if (!event.isTrusted || event.button !== 0 || !pen || state.linux) return;
        input.focus({preventScroll:true});
        if (desktopWindow) {
            requestedPanel = true;
            desktopWindow.postMessage('note-handwriting');
        } else {
            navigator.virtualKeyboard?.show();
        }
    });
    $('#dialog').addEventListener('close', () => {
        if (requestedPanel) desktopWindow.postMessage('note-input-closed');
    }, {once:true});
    const save = async () => {
        await saveMark({ ...mark, note: input.value });
        closeDialog();
        say('笔记已保存');
    };
    const actions = el('div', 'actions');
    actions.append(button('删除批注', 'quiet', async () => {
        // Paint only leaves the page under the eraser; here it loses the text once typed onto it.
        await saveMark(isPaint(mark.kind) ? { ...mark, note: '' } : mark, { remove: !isPaint(mark.kind) });
        closeDialog();
    }), button('保存笔记', 'primary', save));
    input.onkeydown = event => {
        if (!event.isComposing && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            action(save)();
        }
    };
    body.append(el('blockquote', 'quote', label(mark)), input, actions);
    input.focus();
}
