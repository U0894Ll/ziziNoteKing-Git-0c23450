'use strict';

const contextMenu = el('div', 'contextMenu');
contextMenu.setAttribute('role', 'menu');
contextMenu.setAttribute('aria-label', '快捷操作');
contextMenu.popover = 'manual';
let returnFocus = null;

function dismissContext(restoreFocus = false) {
    if (!contextMenu.matches(':popover-open')) return;
    contextMenu.hidePopover();
    if (restoreFocus && returnFocus?.isConnected) returnFocus.focus({preventScroll: true});
    returnFocus = null;
}

function showContext(event, items) {
    event.preventDefault();
    dismissContext();
    if (!items.length) return;
    returnFocus = document.activeElement;
    const dialog = $('#dialog');
    (dialog.open ? dialog : document.body).append(contextMenu);
    contextMenu.replaceChildren();
    for (const [name, run, enabled = true] of items) {
        const option = button(name, 'contextItem', () => {
            dismissContext(true);
            return run();
        });
        option.setAttribute('role', 'menuitem');
        option.disabled = !enabled;
        contextMenu.append(option);
    }
    $('#selectionBar').hidden = true;
    contextMenu.showPopover();
    const keyOpened = !event.clientX && !event.clientY;
    const bounds = event.target.getBoundingClientRect();
    const x = keyOpened ? bounds.left : event.clientX;
    const y = keyOpened ? bounds.bottom : event.clientY;
    contextMenu.style.left = Math.max(4, Math.min(x, innerWidth - contextMenu.offsetWidth - 4)) + 'px';
    contextMenu.style.top = Math.max(4, Math.min(y, innerHeight - contextMenu.offsetHeight - 4)) + 'px';
    contextMenu.querySelector(':enabled')?.focus({preventScroll: true});
}

function fieldActions(input) {
    const start = input.selectionStart, end = input.selectionEnd;
    const chosen = input.value.slice(start, end);
    const writable = !input.readOnly && !input.disabled;
    function replace(text) {
        input.focus();
        input.setRangeText(text, start, end, 'end');
        input.dispatchEvent(new Event('input', {bubbles: true}));
    }
    return [
        ['复制', () => navigator.clipboard.writeText(chosen), !!chosen],
        ['剪切', async () => { await navigator.clipboard.writeText(chosen); replace('') }, writable && !!chosen],
        ['粘贴', async () => {
            let text;
            try { text = await navigator.clipboard.readText() }
            catch { input.focus(); say('请按 Ctrl+V 粘贴'); return }
            replace(text);
        }, writable],
        ['全选', () => { input.focus(); input.select() }, !!input.value]
    ];
}

function shelfActions(target) {
    const card = target.closest('[data-shelf-book]');
    const book = shelf?.books.find(item => item.id === card?.dataset.shelfBook);
    if (book) return [
        ['打开书籍', () => openBook(book.id)],
        ['书籍简介', () => descriptionDialog(book, closeDialog)],
        ['更换封面', () => coverDialog(book)],
        ['管理分组', () => bookGroups(book)],
        ['从书架删除', () => removeBookDialog(book, closeDialog)]
    ];
    const chip = target.closest('[data-shelf-group]');
    const group = shelf?.groups.find(item => item.id === chip?.dataset.shelfGroup);
    if (group) return [['编辑分组', () => groupDialog(group)], ['新建分组', () => groupDialog()]];
    const items = [['打开书籍…', () => $('#file').click()], ['新建分组', () => groupDialog()]];
    if (shelf?.folder) items.push(['重新扫描书架', () => $('#rescan').click(), !shelf.scanning]);
    items.push(['主页设置', () => $('#settings').click()]);
    return items;
}

function readerActions(target, event) {
    const pageNode = target.closest('.paper');
    const surface = pageNode ? mountedPages.get(Number(pageNode.dataset.page)) : activeSurface;
    if (!surface?.meta) return [['返回书架', library]];
    const page = surface.page;
    const book = state.book;
    const data = selectionData();
    if (data && surface === activeSurface) return [
        ['复制所选文字', () => navigator.clipboard.writeText(data.text)],
        ['划重点', () => commitHighlight({...data, page})],
        ...(book.ext==='.pdf'?Object.entries(textMarkNames).map(([kind,name])=>[name,()=>commitHighlight({...data,page},false,kind)]):[]),
        ['高亮并写笔记', () => commitHighlight({...data, page}, true)]
    ];
    const bounds = surface.node.getBoundingClientRect();
    const mark = pageNode && atPoint([(event.clientX - bounds.left) / bounds.width,
        (event.clientY - bounds.top) / bounds.height], surface);
    if (mark) return [
        ['编辑批注', () => noteDialog(mark.id)],
        ['删除批注', () => saveMark(mark, {remove:true})]
    ];
    const bookmark = book.marks.find(m => m.page === page && m.kind === 'bookmark');
    const items = [
        [bookmark ? '移除本页书签' : '添加本页书签', () => toggleBookmark(page)],
        ['上一页', () => jump(page - 1), page > 0],
        ['下一页', () => jump(page + 1), page + 1 < book.pages],
        ['恢复书页缩放', () => changeZoom(1), !preferences.lockZoom && state.zoom !== 1]
    ];
    if (book.ext === '.pdf') items.push(['OCR 与搜索', async () => {
        if (state.page !== page) await jump(page);
        recognitionDialog();
    }]);
    items.push(['返回书架', library]);
    return items;
}

document.addEventListener('contextmenu', event => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('.contextMenu')) { event.preventDefault(); return }
    const input = target.closest('textarea, input');
    if (input && typeof input.selectionStart === 'number') {
        showContext(event, fieldActions(input));
    } else if ($('#dialog').open) {
        const selected = window.getSelection().toString();
        showContext(event, selected ? [['复制', () => navigator.clipboard.writeText(selected)]] : []);
    } else if ($('#home').hidden) {
        showContext(event, readerActions(target, event));
    } else if (shelf) {
        showContext(event, shelfActions(target));
    } else event.preventDefault();
});
document.addEventListener('pointerdown', event => {
    if (!contextMenu.contains(event.target)) dismissContext();
}, true);
document.addEventListener('keydown', event => {
    if (!contextMenu.matches(':popover-open')) return;
    if (event.key === 'Tab') { dismissContext(true); return }
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); dismissContext(true); return }
    const options = [...contextMenu.querySelectorAll('button:enabled')];
    const i = options.indexOf(document.activeElement);
    const next = {ArrowDown:i+1, ArrowUp:i-1, Home:0, End:options.length-1}[event.key];
    if (next !== undefined && options.length) {
        event.preventDefault();
        options[(next + options.length) % options.length].focus();
    }
}, true);
window.addEventListener('resize', () => dismissContext());
window.addEventListener('blur', () => dismissContext());
for (const type of ['wheel', 'touchmove']) {
    document.addEventListener(type, event => {
        if (!contextMenu.contains(event.target)) dismissContext();
    }, {capture:true, passive:true});
}
