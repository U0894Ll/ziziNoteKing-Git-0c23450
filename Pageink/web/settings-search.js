'use strict';

function addSettingsSearch(body, panes, choose) {
    const grid = body.querySelector('.settingsGrid');
    const box = el('label', 'settingsSearch');
    box.innerHTML = icon('search');
    const input = el('input');
    input.type = 'search';
    input.placeholder = '搜索设置';
    input.setAttribute('aria-label', '搜索设置');
    box.append(input);
    const results = el('div', 'settingsResults');
    results.setAttribute('aria-label', '设置搜索结果');
    results.hidden = true;
    grid.before(box, results);

    const aliases = {
        '书架背景': '壁纸 透明度 不透明度 图片',
        '书架文件夹': '路径 导入 目录 扫描 子文件夹',
        '阅读布局': '滚动 翻页 连续 单页',
        '批注工具条位置': '工具栏 停靠 悬浮',
        '显示模式': '亮色 暗色 深色 夜间',
        '主题色': '配色 莫奈 Material You',
        '阅读扫描 PDF 时自动识别当前页': 'OCR 离线 文字识别 扫描件',
        '启用手写笔': '触控笔 数位板',
        '过渡动画': '动效',
        '自定义网站地址': '网址 网站'
    };
    const entries = [];
    for (const [key, section] of Object.entries(panes)) {
        const category = section.querySelector('h3').textContent;
        for (const row of section.children) {
            if (!row.matches('label, button, .appearanceGroup')) continue;
            const field = row.htmlFor ? document.getElementById(row.htmlFor) : null;
            const layout = row.nextElementSibling?.matches('.layoutChoices') ? row.nextElementSibling : null;
            const control = field || layout || row;
            const title = row.getAttribute('aria-label') || row.querySelector(':scope > label')?.textContent ||
                Array.from(row.childNodes).filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('').trim() || row.textContent;
            const hint = [category, title, control.textContent, aliases[title] || ''].join(' ').toLowerCase();
            entries.push({key, category, title, control, hint});
        }
    }
    function reset() {
        input.value = '';
        results.hidden = true;
        grid.hidden = false;
        results.replaceChildren();
    }
    function show(entry) {
        reset();
        choose(entry.key);
        const row = entry.control;
        const focusable = row.matches('button, input, select') ? row : row.querySelector('input, select, button');
        (focusable || row).focus({preventScroll: true});
        row.scrollIntoView({block: 'nearest'});
        if (!reduceMedia.matches && preferences.motion !== 'off') {
            row.animate([{backgroundColor:'var(--tint)'}, {backgroundColor:'transparent'}], {duration:750});
        }
    }
    function filter() {
        const tokens = input.value.trim().toLowerCase().split(/\s+/);
        if (!tokens[0]) { reset(); return }
        results.replaceChildren();
        for (const entry of entries.filter(item => tokens.every(t => item.hint.includes(t)))) {
            const result = button('', 'settingsResult', () => show(entry));
            result.append(el('strong', '', entry.title), el('small', '', entry.category));
            results.append(result);
        }
        if (!results.childElementCount) results.append(el('p', 'muted', '没有找到匹配的设置'));
        grid.hidden = true;
        results.hidden = false;
    }
    input.oninput = filter;
    input.onkeydown = event => {
        if (event.isComposing) return;
        if (event.key === 'Enter' && input.value.trim()) {
            event.preventDefault(); results.querySelector('button')?.click();
        }
        if (event.key === 'ArrowDown') {
            const first = results.querySelector('button');
            if (first) { event.preventDefault(); first.focus() }
        }
        if (event.key === 'Escape' && input.value) {
            event.preventDefault(); event.stopPropagation(); reset();
        }
    };
    return reset;
}
