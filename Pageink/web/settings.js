'use strict';

const preferences = {
    layout: 'continuous', penSnap: true, tabletMouse: false, pdfSpread: false, wheelTurns: true, arrowTurns: true, toolDock: 'right',
    penEnabled: true, rememberMode: false, startMode: 'read',
    keyboardNotes: true, highlightNotes: true,
    brightness: 'system', motion: 'system', shelfSize: 'standard', customSeed: '',
    autoOcr: true, autoSai: true, customSiteUrl: '', lockX: false, lockY: false,
    epubNoteAction: 'popup', splitEpubNotes: false, lowPower: 'auto', wheelZoom: false,
    look: 0, // the version of the look whose colour has been set up (start in shelf-ui.js)
    lockZoom: null // A locked zoom stores the scale to restore on the next launch.
};

// Slow tablets such as the Surface Go 1: few processor threads or little memory.
const weakDevice = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
function lowPower() {
    return preferences.lowPower === 'on' || (preferences.lowPower !== 'off' && weakDevice);
}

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

function settingsNavigation(body, epubReader) {
    const grid = el('div', 'settingsGrid');
    const nav = el('nav', 'prefNav');
    const content = el('div', 'prefPanes');
    nav.setAttribute('aria-label', '设置分类');
    followMark(nav, '.chosen');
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
        ['home', '主页设置', 'library'], ['reading', '阅读设置', 'book'],
        ['notes', '笔记列表', 'note'], ['handwriting', '手写', 'pen'],
        ['appearance', '外观与书架', 'palette'],
        ['sai', state.linux?'外部绘图':'SAI 2', 'external'], ['sites', '网站窗口', 'globe'],
        ['experiments', '实验功能', 'settings'], ['about', '关于', 'logo']
    ]) {
        if (epubReader && ['handwriting', 'sai'].includes(key)) continue;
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

function readingSettingsPane(section, draft, epubReader) {
    const paging = el('fieldset', 'pagingSettings');
    paging.append(el('legend', '', '翻页方式'));
    const choices = el('div', 'layoutChoices');
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', '阅读布局');
    const wheel = toggleRow(epubReader ? '单页模式下用滚轮翻页' : '单页或双页模式下用滚轮翻页',
        draft.wheelTurns, on => { draft.wheelTurns = on });
    const help = el('p', 'muted');
    function showLayout(value) {
        draft.layout = value;
        for (const item of choices.children) {
            const selected = item.dataset.layout === value;
            item.classList.toggle('chosen', selected);
            item.setAttribute('aria-pressed', String(selected));
        }
        wheel.querySelector('input').disabled = (epubReader || !draft.pdfSpread) && value !== 'single';
        help.textContent = value === 'single'
            ? '关闭滚轮翻页后，可以用滚轮在放大的书页内移动。Ctrl＋滚轮缩放书页。'
            : '滚轮可从一页自然滚到下一页。Ctrl＋滚轮缩放书页。';
    }
    for (const [value, name] of [['continuous', '上下连续滚动'], ['single', '单页翻阅']]) {
        const option = button(name, 'pill', () => showLayout(value));
        option.dataset.layout = value;
        choices.append(option);
    }
    paging.append(el('label', '', '阅读布局'), choices, wheel,
        toggleRow('用左右方向键翻页', draft.arrowTurns, on => { draft.arrowTurns = on }), help);
    showLayout(draft.layout);
    paging.append(el('p', 'muted', '按住空格并拖动可平移书页，松开后返回原工具。快速甩一下，书页会继续滑行。' +
        (state.linux ? '按住鼠标滚轮拖动也可以平移。' : '按一下鼠标滚轮再移动鼠标，书页会自动滚动，再按一下停止。') +
        '单按 Alt 翻到下一页。'));
    section.append(paging);
    if (!epubReader) section.append(toggleRow('PDF 双页并排阅读', draft.pdfSpread, on => { draft.pdfSpread = on; showLayout(draft.layout) }));
    section.append(toggleRow('数位笔划过文字时自动高亮', draft.penSnap, on => { draft.penSnap=on }));
    section.append(toggleRow('兼容以鼠标上报的数位板', draft.tabletMouse, on => { draft.tabletMouse=on }));
    settingsSelect(section, epubReader ? '阅读工具条位置' : '批注工具条位置', [
        ['right', '右侧停靠'], ['left', '左侧停靠'], ['bottom', '底部停靠'], ['float', '底部悬浮（原位置）']
    ], draft, 'toolDock');
    settingsSelect(section, '低配设备模式', [
        ['auto', weakDevice ? '自动（这台设备：开启）' : '自动（这台设备：关闭）'], ['on', '开启'], ['off', '关闭']
    ], draft, 'lowPower');
    section.append(el('p', 'muted', '适合 Surface Go 这类平板：书页图片用更快的方式生成，少预先载入几页，跟随系统的过渡动画也一并关闭。'));
    if (!epubReader) {
        section.append(toggleRow('阅读扫描 PDF 时自动识别当前页', draft.autoOcr, on => { draft.autoOcr = on }),
            el('p', 'muted', '识别结果保存在本机。阅读 PDF 时，点顶部「OCR 与搜索」可识别整本书并搜索已识别的文字。'));
    }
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
        toggleRow('荧光笔始终自由划线', drawing.free, on => { drawing.free = on }),
        el('p', 'muted', '手写就是画在书页上的涂鸦，不会出现在左侧的笔记列表里。橡皮擦擦到哪里，哪里的笔迹就消失；把数位笔翻过来用橡皮擦那一端，不用切换工具。' +
            '双击「手写」或橡皮擦按钮可以调粗细、压感和手抖修正，按 [ 和 ] 键也能改粗细。Ctrl+Z 撤销，Ctrl+Y 重做。'));
    syncToolsMenu();
}

function aboutSettingsPane(section) {
    const heading = section.querySelector('h3');
    heading.tabIndex = -1;
    heading.dataset.search = ['滋滋笔记大王 ziziNoteKing about 版本 version 开源 许可证 license AGPL 源码 GitHub 项目主页', state.appVersion].join(' ');
    const identity = el('div', 'aboutIdentity');
    const logo = el('img');
    logo.loading = 'lazy';
    logo.decoding = 'async';
    logo.src = '/icon.png';
    logo.alt = '';
    logo.width = 64;
    logo.height = 64;
    const copy = el('div');
    copy.append(el('strong', '', '滋滋笔记大王'), el('span', '', 'ziziNoteKing'));
    identity.append(logo, copy);
    const summary = el('p', 'aboutSummary', '一款本地阅读与批注工具，支持 PDF、EPUB 和 MOBI。阅读时可以高亮文字、记录想法。PDF 还支持手写和导出带批注的文档。');
    const facts = el('dl', 'aboutDetails');
    const project = el('dd', 'aboutProject');
    const link = el('a', 'projectLink', 'GitHub 项目主页');
    link.href = state.projectUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.insertAdjacentHTML('afterbegin', icon('github'));
    link.insertAdjacentHTML('beforeend', icon('external'));
    project.append(link);
    if (desktopWindow) {
        // The embedded reader blocks new windows. Let the OS open the same repository.
        link.onclick = event => {
            event.preventDefault();
            post('open-project', {}).catch(error => say(error.message));
        };
        const copyAddress = button('复制项目地址', 'pill', async () => {
            await navigator.clipboard.writeText(link.href);
            copyAddress.textContent = '已复制';
        });
        project.append(copyAddress);
    }
    facts.append(el('dt', '', '当前版本'), el('dd', '', state.appVersion || '未提供版本号'),
        el('dt', '', '开源许可'), el('dd', '', 'GNU AGPL-3.0-only'),
        el('dt', '', '项目主页'), project);
    section.append(identity, summary, facts);
}

function settings(afterSai = false) {
    const body = dialog('设置');
    $('#dialog').addEventListener('close', () => applyAppearance(), { once: true });
    const epubReader = $('#home').hidden && isEpubBook();
    const { panes, choose } = settingsNavigation(body, epubReader);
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
    readingSettingsPane(panes.reading, draft, epubReader);
    if (!$('#home').hidden || epubReader) {
        settingsSelect(panes.reading,'EPUB 注释索引',[['popup','弹出注释条'],['jump','跳转到注释原文']],draft,'epubNoteAction');
    }
    const fontBook=epubReader ? state.book : null;
    const typeSize={fontSize:fontBook?.fontSize};
    if(fontBook){
        const sizes=fontBook.fontSizes.map(n=>[String(n), n===14?'14（默认）':String(n)]);
        settingsSelect(panes.reading,'EPUB 正文字号',sizes,typeSize,'fontSize');
    }
    panes.notes.append(el('p', 'muted', '写过文字的高亮归入「键盘笔记」。这些开关只影响左侧笔记列表。'));
    addToggle(panes.notes, '键盘笔记', 'keyboardNotes');
    addToggle(panes.notes, '文字高亮', 'highlightNotes');
    if (!epubReader) {
        handwritingSettingsPane(panes.handwriting, draft, drawing);
    }
    appearanceControls(panes, draft, theme, value => { theme = value });
    if(desktopWindow){
        const full=button(document.body.classList.contains('nativeFullscreen')?'退出全屏':'进入全屏','pill',toggleReaderFullscreen);
        full.id='fullWindow';panes.appearance.append(full);
    }
    const sai = el('input', 'field');
    if (!epubReader) {
        sai.id = 'saiPath';
        sai.placeholder = 'sai2.exe 的完整路径';
        sai.value = state.sai;
        const saiLabel = el('label', '', 'SAI 2 程序路径');
        saiLabel.htmlFor = sai.id;
        if (!state.linux) panes.sai.append(saiLabel, sai);
        else panes.sai.append(el('p', 'muted', '使用系统关联的 PSD 编辑器打开书页，可在 Handwriting 图层书写。'));
        addToggle(panes.sai, state.linux?'切回阅读器时自动刷新笔迹':'切回阅读器时自动刷新 SAI 2 笔迹', 'autoSai');
    }
    const site = el('input', 'field');
    site.type = 'url';
    site.id = 'customSiteAddress';
    site.value = draft.customSiteUrl;
    const siteLabel = el('label', '', '自定义网站地址');
    siteLabel.htmlFor = site.id;
    panes.sites.append(siteLabel, site, el('p', 'muted', '顶栏「网站」会打开独立窗口，可在 GitHub 与 自定义网站 之间切换。'));

    addToggle(panes.experiments, 'EPUB 正文与书末注释分开计页', 'splitEpubNotes');
    panes.experiments.append(el('p', 'muted', '开启后，带独立书末注释的 EPUB 会分别显示正文和注释页码，书架进度按正文计算。'));
    addToggle(panes.experiments, '鼠标滚轮放大', 'wheelZoom');
    panes.experiments.append(el('p', 'muted', '开启后，在书页上滚动鼠标滚轮会像 SAI 2 一样，以指针所在位置为中心放大或缩小，不再滚动或翻页。' +
        '移动书页可以用抓手、按住空格拖动，或' + (state.linux ? '按住滚轮拖动' : '按一下滚轮自动滚动') + '；按住 Shift 滚动滚轮可左右移动。锁定缩放时滚轮照常滚动。'));
    aboutSettingsPane(panes.about);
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
        const resize=fontBook && Number(typeSize.fontSize)!==fontBook.fontSize;
        try {
            await flushBrushSave();
            await post('settings', payload);
            if(resize){
                await pendingMarkWrites;await positionQueue;
                await post('epub-font',{book:fontBook.id,page:state.page,fontSize:fontBook.fontSize,size:Number(typeSize.fontSize)});
            }
        } finally { saveButton.disabled = false }
        Object.assign(preferences, draft);
        if (!$('#home').hidden) drawShelf();
        Object.assign(state, drawing);
        if (payload.sai) state.sai = path;
        setTheme(theme);
        applyAppearance();
        applyToolDock();
        syncTools();
        applyToolsMenu();
        setMode(state.mode);
        updateStatus();
        closeDialog();
        say('设置已保存');
        autoRecognize(activeSurface);
        if (resize && state.book===fontBook) await openBook(fontBook.id);
        else if (layoutChanged && state.book && $('#home').hidden) await jump(state.page, true);
        if (afterSai && state.sai) await launchSai();
    }
    const actions = el('div', 'actions dialogActions');
    const saveButton = button(afterSai ? '保存并打开 SAI 2' : '保存设置', 'primary', save);
    actions.append(button('取消', 'quiet', closeDialog), saveButton);
    body.append(actions);
    choose(afterSai && panes.sai ? 'sai' : $('#home').hidden ? 'reading' : 'home');
}

$('#settings').onclick = action(async () => {
    if (!shelf) await reloadShelfExtras();
    settings();
});
$('#epubFont').onclick=action(()=>{
    settings();
    $('#fontSize').focus();
});
