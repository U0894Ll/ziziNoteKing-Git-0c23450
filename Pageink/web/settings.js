'use strict';

const preferences = {
    layout: 'continuous', pdfSpread: false, wheelTurns: true, arrowTurns: true, toolDock: 'right',
    penEnabled: true, rememberMode: false, startMode: 'read',
    keyboardNotes: true, highlightNotes: true, markerNotes: true, inkNotes: true,
    brightness: 'system', motion: 'system', shelfSize: 'standard', customSeed: '',
    autoOcr: true, autoSai: true, customSiteUrl: ''
};

function toggleRow(text, checked, change) {
    const row = el('label', 'switchRow', text);
    const input = el('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.onchange = () => change(input.checked);
    row.append(input);
    return row;
}

function settingsSelect(section, title, options, draft, key) {
    const input = el('select', 'prefSelect');
    input.id = key;
    for (const [value, name] of options) input.add(new Option(name, value));
    input.value = draft[key];
    input.onchange = () => { draft[key] = input.value };
    const label = el('label', 'switchRow', title);
    label.htmlFor = key;
    label.append(input);
    section.append(label);
    return input;
}

function settingsNavigation(body) {
    const grid = el('div', 'settingsGrid');
    const nav = el('nav', 'prefNav');
    const content = el('div', 'prefPanes');
    nav.setAttribute('aria-label', '设置分类');
    grid.append(nav, content);
    body.append(grid);

    const panes = {};
    const tabs = {};
    function choose(key) {
        for (const name of Object.keys(panes)) {
            const selected = name === key;
            panes[name].hidden = !selected;
            tabs[name].classList.toggle('chosen', selected);
            tabs[name].setAttribute('aria-pressed', String(selected));
        }
    }
    for (const [key, title, glyph] of [
        ['home', '主页设置', 'library'], ['reading', '翻页方式', 'book'],
        ['handwriting', '手写', 'pen'], ['notes', '笔记列表', 'note'],
        ['appearance', '外观与书架', 'palette'], ['ocr', '文字识别', 'search'],
        ['sai', state.linux?'外部绘图':'SAI 2', 'external'], ['sites', '网站窗口', 'globe']
    ]) {
        const tab = button(title, 'prefItem', () => choose(key));
        tab.insertAdjacentHTML('afterbegin', icon(glyph));
        nav.append(tab);
        tabs[key] = tab;
        const section = el('section', 'prefSection');
        section.append(el('h3', '', title));
        content.append(section);
        panes[key] = section;
    }
    return { panes, choose };
}

function homeSettingsEntry(body, name, glyph, describe, open) {
    const summary = el('small');
    function refresh() {
        summary.textContent = describe();
        summary.title = summary.textContent;
    }
    const entry = button('', 'homeSetting', () => {
        const parentContent = [...body.childNodes];
        let subpage;
        open(() => {
            if (!$('#dialog').open || !subpage?.isConnected) return;
            // Reattach the existing form so unsaved settings and keyboard focus survive the trip.
            dialog('设置').append(...parentContent);
            refresh();
            entry.focus();
        });
        subpage = body.firstElementChild;
    });
    const copy = el('span', 'homeSettingCopy');
    copy.append(el('strong', '', name), summary);
    entry.setAttribute('aria-label', name);
    entry.innerHTML = icon(glyph);
    entry.append(copy);
    entry.insertAdjacentHTML('beforeend', icon('right'));
    refresh();
    return entry;
}

function readingSettingsPane(section, draft) {
    const choices = el('div', 'layoutChoices');
    const wheel = toggleRow('单页或双页模式下用滚轮翻页', draft.wheelTurns, on => { draft.wheelTurns = on });
    const help = el('p', 'muted');
    function showLayout(value) {
        draft.layout = value;
        for (const item of choices.children) {
            const selected = item.dataset.layout === value;
            item.classList.toggle('chosen', selected);
            item.setAttribute('aria-pressed', String(selected));
        }
        wheel.querySelector('input').disabled = !draft.pdfSpread && value !== 'single';
        help.textContent = value === 'single'
            ? '关闭滚轮翻页后，可以用滚轮在放大的书页内移动。Ctrl＋滚轮缩放书页。'
            : '滚轮可从一页自然滚到下一页。Ctrl＋滚轮缩放书页。';
    }
    for (const [value, name] of [['continuous', '上下连续滚动'], ['single', '单页翻阅']]) {
        const option = button(name, 'pill', () => showLayout(value));
        option.dataset.layout = value;
        choices.append(option);
    }
    section.append(el('label', '', '阅读布局'), choices, wheel,
        toggleRow('用左右方向键翻页', draft.arrowTurns, on => { draft.arrowTurns = on }), help);
    showLayout(draft.layout);
    section.append(toggleRow('PDF 双页并排阅读', draft.pdfSpread, on => { draft.pdfSpread = on; showLayout(draft.layout) }));
    section.append(el('p', 'muted', '按住空格并拖动可平移书页，松开后返回原工具。单按 Alt 翻到下一页。'));
    settingsSelect(section, '批注工具条位置', [
        ['right', '右侧停靠'], ['left', '左侧停靠'], ['bottom', '底部停靠'], ['float', '底部悬浮（原位置）']
    ], draft, 'toolDock');
}

function handwritingSettingsPane(section, draft, drawing) {
    function syncToolsMenu() {
        select.disabled = draft.rememberMode;
        select.querySelector('[value=ink]').disabled = !draft.penEnabled;
        if (!draft.penEnabled && draft.startMode === 'ink') {
            draft.startMode = 'read';
            select.value = 'read';
        }
    }
    for (const [name, key] of [['启用手写笔', 'penEnabled'], ['记住上次使用的工具', 'rememberMode']]) {
        section.append(toggleRow(name, draft[key], on => {
            draft[key] = on;
            syncToolsMenu();
        }));
    }
    const select = settingsSelect(section, '打开书时的默认工具', [
        ['read', '阅读'], ['hand', '抓手'], ['highlight', '荧光笔'], ['ink', '手写']
    ], draft, 'startMode');
    section.append(toggleRow('允许手指书写', drawing.fingerInk, on => { drawing.fingerInk = on }),
        toggleRow('荧光笔始终自由划线', drawing.free, on => { drawing.free = on }));
    syncToolsMenu();
}

function settings(afterSai = false) {
    const body = dialog('设置');
    const { panes, choose } = settingsNavigation(body);
    const draft = { ...preferences };
    const drawing = { free: state.free, fingerInk: !!state.fingerInk };
    let theme = state.theme;
    function addToggle(section, name, key) {
        section.append(toggleRow(name, draft[key], on => { draft[key] = on }));
    }

    panes.home.append(
        homeSettingsEntry(body, '书架背景', 'photo', () => shelf?.wallpaper
            ? '不透明度 ' + shelf.wallpaper.opacity + '%' : '选择背景图片并调整不透明度', wallpaperDialog),
        homeSettingsEntry(body, '书架文件夹', 'folder', () => shelf?.folder || '选择要自动扫描的本地文件夹', folderDialog)
    );
    readingSettingsPane(panes.reading, draft);
    handwritingSettingsPane(panes.handwriting, draft, drawing);
    panes.notes.append(el('p', 'muted', '选择要在左侧「笔记」里看到的类型。写过文字的批注归入「键盘笔记」。这些开关只影响列表。'));
    for (const [name, key] of [['键盘笔记', 'keyboardNotes'], ['文字高亮', 'highlightNotes'],
        ['自由荧光笔', 'markerNotes'], ['手写痕迹', 'inkNotes']]) addToggle(panes.notes, name, key);
    appearanceControls(panes.appearance, draft, theme, value => { theme = value });
    if(desktopWindow){
        const full=button(document.body.classList.contains('nativeFullscreen')?'退出全屏':'进入全屏','pill',toggleReaderFullscreen);
        full.id='fullWindow';panes.appearance.append(full);
    }
    addToggle(panes.ocr, '阅读扫描 PDF 时自动识别当前页', 'autoOcr');
    panes.ocr.append(el('p', 'muted', '识别结果保存在本机。阅读 PDF 时，点顶部「OCR 与搜索」可识别整本书并搜索已识别的文字。'));
    const sai = el('input', 'field');
    sai.id = 'saiPath';
    sai.placeholder = 'sai2.exe 的完整路径';
    sai.value = state.sai;
    const saiLabel = el('label', '', 'SAI 2 程序路径');
    saiLabel.htmlFor = sai.id;
    if (!state.linux) panes.sai.append(saiLabel, sai);
    else panes.sai.append(el('p', 'muted', '使用系统关联的 PSD 编辑器打开书页，可在 Handwriting 图层书写。'));
    addToggle(panes.sai, state.linux?'切回阅读器时自动刷新笔迹':'切回阅读器时自动刷新 SAI 2 笔迹', 'autoSai');
    const site = el('input', 'field');
    site.type = 'url';
    site.id = 'customSiteAddress';
    site.value = draft.customSiteUrl;
    const siteLabel = el('label', '', '自定义网站地址');
    siteLabel.htmlFor = site.id;
    panes.sites.append(siteLabel, site, el('p', 'muted', '顶栏「网站」会打开独立窗口，可在 GitHub 与 自定义网站 之间切换。'));

    const resetSearch = addSettingsSearch(body, panes, choose);

    async function save() {
        let address;
        try { address = new URL(site.value.trim()) } catch {}
        if (site.value.trim() && (address?.protocol !== 'https:' || address.username || address.password)) {
            resetSearch();
            choose('sites');
            site.focus();
            say('请输入完整的 HTTPS 网站地址');
            return;
        }
        draft.customSiteUrl = address?.href || '';
        const payload = { preferences: draft, theme, brushes: { ...brush, ...drawing } };
        const path = sai.value.trim();
        if (path && path !== state.sai) payload.sai = path;
        const layoutChanged = preferences.layout !== draft.layout || preferences.pdfSpread !== draft.pdfSpread;
        saveButton.disabled = true;
        try { await post('settings', payload) } finally { saveButton.disabled = false }
        Object.assign(preferences, draft);
        Object.assign(state, drawing);
        if (payload.sai) state.sai = path;
        setTheme(theme);
        applyAppearance();
        applyToolDock();
        syncTools();
        setMode(state.mode);
        updateStatus();
        closeDialog();
        say('设置已保存');
        autoRecognize(activeSurface);
        if (layoutChanged && state.book && $('#home').hidden) await jump(state.page, true);
        if (afterSai && state.sai) await launchSai();
    }
    const actions = el('div', 'actions dialogActions');
    const saveButton = button(afterSai ? '保存并打开 SAI 2' : '保存设置', 'primary', save);
    actions.append(button('取消', 'quiet', closeDialog), saveButton);
    body.append(actions);
    choose(afterSai ? 'sai' : $('#home').hidden ? 'reading' : 'home');
}

$('#settings').onclick = action(async () => {
    if (!shelf) await reloadShelfExtras();
    settings();
});
