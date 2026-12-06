'use strict';

// Secondary menu behind the toolbar "更多" button. Append entries to menuItems to grow it:
// each entry toggles one persisted preference and carries its own toast text.
const toolsMoreButton = $('#toolsMore');
const toolsMenu = $('#toolsMenu');
const menuItems = [
    { key: 'lockX', label: '锁定左右', hint: '禁止左右滑动书页', icon: 'lockX', on: '已锁定左右滑动', off: '已解除左右锁定' },
    { key: 'lockY', label: '锁定上下', hint: '禁止上下滑动书页', icon: 'lockY', on: '已锁定上下滑动', off: '已解除上下锁定' },
    { key: 'lockZoom', label: '锁定大小', hint: '固定当前书页缩放比例', icon: 'lockZoom', on: '已锁定书页大小', off: '已解除大小锁定' }
];
let menuWrite = Promise.resolve();

// Toolbar popovers stay beside the dock in every position, like the pen palette.
function fitToolbarPopover(panel, anchor) {
    if (!panel.matches(':popover-open')) return;
    const tools = $('#tools').getBoundingClientRect(), box = anchor.getBoundingClientRect();
    const w = panel.offsetWidth, h = panel.offsetHeight, gap = 8;
    let x, y;
    if (tools.height > tools.width) {
        x = tools.left >= w + gap ? tools.left - w - gap : tools.right + gap;
        y = (box.top + box.bottom - h) / 2;
    } else {
        x = (box.left + box.right - w) / 2;
        y = tools.top >= h + gap ? tools.top - h - gap : tools.bottom + gap;
    }
    panel.style.left = Math.max(gap, Math.min(x, innerWidth - w - gap)) + 'px';
    panel.style.top = Math.max(gap, Math.min(y, innerHeight - h - gap)) + 'px';
}

function panLocked(axis) {
    return axis === 'x' ? !!preferences.lockX : !!preferences.lockY;
}

function applyToolsMenu() {
    viewport.toggleAttribute('data-lock-x', panLocked('x'));
    viewport.toggleAttribute('data-lock-y', panLocked('y'));
    for (const control of [$('#zoomOut'), $('#zoom'), $('#zoomIn')]) {
        control.disabled = !!preferences.lockZoom;
    }
    for (const tile of toolsMenu.querySelectorAll('[data-menu-key]')) {
        tile.setAttribute('aria-pressed', String(!!preferences[tile.dataset.menuKey]));
    }
    toolsMoreButton.classList.toggle('locked', menuItems.some(item => !!preferences[item.key]));
}

function saveToolsMenu() {
    menuWrite = menuWrite.then(() => post('settings', { preferences: { ...preferences } })).catch(e => say(e.message));
    return menuWrite;
}

function toggleMenuItem(item) {
    if (item.key === 'lockZoom') {
        resetZoomGesture();
        preferences.lockZoom = preferences.lockZoom ? null : state.zoom;
    } else {
        preferences[item.key] = !preferences[item.key];
    }
    applyToolsMenu();
    saveToolsMenu();
    say(preferences[item.key] ? item.on : item.off);
}

function buildToolsMenu() {
    const grid = el('div', 'toolsMenuGrid');
    for (const item of menuItems) {
        const tile = button('', 'lockTile', () => toggleMenuItem(item));
        tile.dataset.menuKey = item.key;
        tile.title = item.hint;
        tile.setAttribute('aria-label', item.label);
        const chip = el('span', 'lockIcon'), badge = el('span', 'lockBadge');
        chip.innerHTML = icon(item.icon);
        badge.innerHTML = icon('lock');
        tile.append(chip, el('span', 'lockLabel', item.label), badge);
        grid.append(tile);
    }
    toolsMenu.replaceChildren(el('h2', 'toolsMenuTitle', '更多选项'), grid,
        el('p', 'toolsMenuHint', '锁定后仍可用 Alt、方向键、翻页按钮和页码跳转翻页。'));
}

toolsMenu.addEventListener('toggle', () => {
    const open = toolsMenu.matches(':popover-open');
    toolsMoreButton.setAttribute('aria-expanded', String(open));
    if (!open) return;
    applyToolsMenu();
    fitToolbarPopover(toolsMenu, toolsMoreButton);
    toolsMenu.querySelector('button')?.focus({ preventScroll: true });
});
toolsMenu.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); toolsMenu.hidePopover(); toolsMoreButton.focus({ preventScroll: true }); }
});
window.addEventListener('resize', () => fitToolbarPopover(toolsMenu, toolsMoreButton));
new ResizeObserver(() => fitToolbarPopover(toolsMenu, toolsMoreButton)).observe(toolsMenu);
buildToolsMenu();
applyToolsMenu();
