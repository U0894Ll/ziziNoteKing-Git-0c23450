'use strict';
let lastMode='read',shelf=null,format='all',pollTimer,homeEpoch=0,lastShelfKey='';
function noteVisible(mark){
    if(mark.kind==='bookmark')return false;
    if(mark.note?.trim())return preferences.keyboardNotes;
    // Handwriting is paint, not a note. Only text typed onto a stroke by an earlier version is still listed.
    if(isPaint(mark.kind))return false;
    return isShape(mark.kind)||preferences.highlightNotes;
}
function syncTools(){
    $('#tools [data-mode=ink]').hidden=isEpubBook()||!preferences.penEnabled;
    if(!preferences.penEnabled&&state.mode==='ink')setMode('read');
}
async function chooseMode(mode){
    const tool=mode==='ink'&&!preferences.penEnabled?'read':mode;
    setMode(tool);lastMode=tool;
    await post('settings',{lastMode:tool});
}
function enterReader(book){
    const lifted=shelfCover(book.id);
    pageCache=createPageCache();
    document.body.dataset.view='reader';$('#library').removeAttribute('aria-current');
    ++homeEpoch;clearTimeout(pollTimer);$('#home').hidden=true;$('#layout').hidden=false;$('#library').hidden=false;
    const pdf=book.ext==='.pdf';
    const epub=isEpubBook(book);
    $('#epubFont').hidden=!epub;
    $('#sai').hidden=epub;
    $('#sai').previousElementSibling.hidden=epub;
    $('[data-mode=erase]').hidden=epub;
    const highlighter=$('[data-mode=highlight]');
    highlighter.title=epub?'选中文字后高亮':'文字高亮或自由荧光笔';
    highlighter.querySelector('span').textContent=epub?'文字高亮':'荧光笔';
    $('#penSettings').title=epub?'文字高亮颜色':'笔刷和颜色';
    $('[data-tab=thumbs]').hidden=!pdf;
    $('#shapeTool').hidden=!pdf;
    if(!pdf && state.tab==='thumbs')state.tab='toc';
    $('#pdfExport').hidden=!pdf;
    $('#ocrOpen').hidden=book.ext!=='.pdf';
    $('#readerCover').src=coverURL(book.id);
    const entry=preferences.rememberMode?lastMode:preferences.startMode;
    setMode((entry==='ink'&&!preferences.penEnabled)||(!pdf&&isShape(entry))?'read':entry);
    syncTools();
    landCover(lifted);
}
function coverURL(id){return '/api/cover?id='+encodeURIComponent(id)+'&v='+encodeURIComponent(shelf?.covers?.[id]||'original')}
// How far a book is read, in percent; null while the reader is in its notes.
function readPercent(book){
    if(book.ext==='.epub'&&!preferences.splitEpubNotes&&(book.page>0||book.progress>0))return Math.floor(100*(book.page+1)/book.pages);
    return book.progress;
}
function greeting(hour=new Date().getHours()){
    return hour<5?'夜深了':hour<11?'早上好':hour<13?'中午好':hour<18?'下午好':hour<23?'晚上好':'夜深了';
}
function drawShelf(){
    if(!shelf)return;
    const books=shelf.books;
    applyWallpaper(shelf.wallpaper);
    const groups=shelf.groups||[];
    if(format.startsWith('group:')&&!groups.some(g=>'group:'+g.id===format))format='all';
    $('#greeting').textContent=greeting();
    $('#shelfCount').textContent='书架上有 '+books.length+' 本书';
    $('#folderStatus').textContent=shelf.folder?(shelf.scanning?'正在扫描书架文件夹…':shelf.status||'等待扫描')+(shelf.errors.length?' · '+shelf.errors.length+' 个文件未更新':''):'';
    $('#rescan').hidden=!shelf.folder;$('#rescan').disabled=shelf.scanning;
    const search=$('#bookSearch').value.trim().toLocaleLowerCase();
    const signature=JSON.stringify([books,groups,shelf.covers,format,search,preferences.splitEpubNotes]);
    if(signature===lastShelfKey)return;lastShelfKey=signature;
    const featured=books[0];$('#featured').hidden=!featured;
    if(featured){
        $('#featureTitle').textContent=featured.title;showFeatureCover(featured);
        $('#featureLabel').textContent=featured.page?'继续阅读':'最近加入';
        $('#featureMeta').textContent=featured.ext.slice(1).toUpperCase()+'　·　'+(featured.page?'读到第 '+(featured.page+1)+' 页，共 '+featured.pages+' 页':'共 '+featured.pages+' 页')
            +(featured.fontSize?'　·　字号 '+featured.fontSize:'');
        const read=readPercent(featured)??100;
        $('.featureTrack').hidden=!featured.page;$('#featured').style.setProperty('--read',read+'%');
        const resume=$('#resume');resume.textContent=featured.page?'继续阅读':'开始阅读';resume.insertAdjacentHTML('beforeend',icon('right'));resume.onclick=action(()=>openBook(featured.id));
    }
    drawGroups(groups);
    const selected=groups.find(g=>'group:'+g.id===format);
    const members=selected?new Set(selected.books):null;
    const grid=$('#shelfGrid'),before=tileBoxes();grid.replaceChildren();
    for(const book of books){
        if((members?!members.has(book.id):format!=='all'&&book.ext!==format)||!book.title.toLocaleLowerCase().includes(search))continue;
        const card=button('','bookTile',()=>openBook(book.id));
        const jacket=el('div','bookJacket');const image=el('img');
        image.loading='lazy';image.alt=book.title+'封面';image.onerror=()=>jacket.replaceChildren(el('span','coverAlt',book.title));image.src=coverURL(book.id);
        const meta=el('small','bookMetaRow');
        const percent=readPercent(book);
        const progress=el('span','bookProgress',percent==null?'注释中':percent>=100?'读完':percent>0?percent+'%':book.page>0?'刚开始':'未读');
        let spoken='阅读进度 '+progress.textContent;
        if(book.fontSize){
            // EPUB page numbers change with the font size; show which size this progress belongs to.
            progress.append(el('span','bookFont','字号 '+book.fontSize));
            spoken+='，字号 '+book.fontSize;
        }
        progress.setAttribute('aria-label',spoken);
        meta.append(el('span','',book.ext.slice(1).toUpperCase()+'  ·  '+book.pages+' 页'),progress);
        jacket.append(image);card.append(jacket,el('strong','',book.title),meta);
        const tile=groupableBook(card,book);tile.style.setProperty('--read',(percent??100)+'%');grid.append(tile);
    }
    settleTiles(before);
    $('#shelfEmpty').hidden=!!grid.childElementCount;
}
async function refreshHome(epoch=homeEpoch){
    clearTimeout(pollTimer);
    if($('#home').hidden)return;
    try{
        const data=await request('/api/shelf');
        if(epoch!==homeEpoch||$('#home').hidden)return;
        shelf=data;drawShelf();
    }finally{
        if(epoch===homeEpoch&&!$('#home').hidden)pollTimer=setTimeout(action(()=>refreshHome(epoch)),shelf?.scanning?850:15000);
    }
}
async function library(){
    const left=readerCover();
    resetThumbnails();clearPages();pageCache=null;clearSelection();closeDialog();++state.version;dropDraft();state.meta=null;await Promise.all([pendingMarkWrites,positionQueue]);
    $('#layout').hidden=true;$('#home').hidden=false;$('#library').hidden=false;
    document.body.dataset.view='shelf';$('#library').setAttribute('aria-current','page');
    document.title='我的书架 · 滋滋笔记大王';const epoch=++homeEpoch;enterShelf();await refreshHome(epoch);returnCover(left);
}
$('#library').onclick=action(library);
$('#bookSearch').oninput=drawShelf;
$$('[data-format]').forEach(b=>b.onclick=()=>{format=b.dataset.format;$$('[data-format]').forEach(x=>x.classList.toggle('selected',x===b));drawShelf()});
$('#rescan').onclick=action(async()=>{shelf=await post('rescan',{});drawShelf();await refreshHome()});
function folderDialog(finish){
    const b=dialog('书架文件夹');b.append(el('p','muted','选择存放书籍的目录。打开书架时会自动更新 PDF、EPUB 和 MOBI；手动打开过的书也会保留。'));
    const row=el('div','folderPathRow');const path=el('input','field');path.setAttribute('aria-label','文件夹路径');path.placeholder='输入文件夹完整路径';path.value=shelf?.folder||'';
    const browse=button('浏览…','pill',async()=>{browse.disabled=true;try{const result=await post('choose-folder',{});if(result)path.value=result}finally{browse.disabled=false}});row.append(path,browse);b.append(row);
    let recursive=shelf?.recursive??true;b.append(toggleRow('包含子文件夹',recursive,on=>recursive=on));
    if(shelf?.errors.length)b.append(el('div','scanErrors',shelf.errors.join('\n')));
    const actions=el('div','actions dialogActions');
    actions.append(button('取消','quiet',finish),button('保存文件夹','primary',async()=>{
        shelf=await post('shelf-config',{folder:path.value,recursive});finish();drawShelf();await refreshHome();say(path.value.trim()?'已设置书架文件夹':'已取消文件夹关联');
    }));b.append(actions);
}
$('#sai').onclick=action(async()=>{
    if(!state.meta||isEpubBook())return;
    const b=dialog((state.linux?'外部绘图':'SAI 2')+' · 第 '+(state.page+1)+' 页');const actions=el('div','options');
    actions.append(button(state.linux?'用系统 PSD 编辑器打开':'在 SAI 2 中编辑','primary',async()=>{closeDialog();await launchSai()}));
    const file=el('input');file.type='file';file.accept='image/png,image/jpeg';file.hidden=true;
    const key=state.book.id,n=state.page;
    file.onchange=action(async()=>{
        const f=file.files[0];if(!f)return;
        await request('/api/return-image?id='+key+'&p='+n,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:f});
        closeDialog();if(state.book?.id===key&&state.page===n){state.showEdited=true;await jump(n,true)}say('图片已放回本页，可导出批注 PDF');
    });
    actions.append(button('将图片放回本页…','pill',()=>file.click()));b.append(actions,file);
    b.append(el('p','muted','在绘图程序中原位保存 PSD 后，切回即可查看。另存的整页 PNG、JPG 或同尺寸透明笔迹图，可用上方按钮放回本页。'));
    if(state.meta.sai){
        b.append(button(state.showEdited?'查看原始书页':'显示回传笔迹','quiet',async()=>{state.showEdited=!state.showEdited;closeDialog();await jump(n,true)}),
                 button('刷新回传结果','quiet',async()=>{state.showEdited=true;closeDialog();await jump(n,true)}));
    }
});
async function downloadPDF(){
    if(!state.book||state.book.ext!=='.pdf')return;
    const book=state.book;const control=$('#pdfExport');if(control.disabled)return;
    const original=control.innerHTML;control.disabled=true;control.textContent='正在生成…';
    try{
        await pendingMarkWrites;
        const response=await fetch('/api/export-pdf?id='+book.id);
        if(!response.ok){const data=await response.json();throw Error(data.error||'导出失败')}
        const u=URL.createObjectURL(await response.blob());const a=el('a');a.href=u;
        a.download=book.title.replace(/[<>:"/\\|?*]/g,'_')+'-带批注.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(u),60000);say('带批注的 PDF 已生成');
    }finally{control.innerHTML=original;control.disabled=false}
}
$('#pdfExport').onclick=action(downloadPDF);
window.addEventListener('focus',action(async()=>{if(!$('#home').hidden)await refreshHome()}));
async function start(){
    if(innerWidth<=720)showSide(false);
    const r=await request('/api/books');state.linux=!!r.linux;state.appVersion=r.version;state.projectUrl=r.projectUrl;
    if(state.linux){$('#sai span').textContent='绘图';$('#sai').title='使用系统绘图程序编辑本页'}
    state.sai=r.sai;loadPrefs(r.brushes);setTheme(r.theme);
    Object.assign(preferences,JSON.parse(r.preferences||'{}'));
    // The look of 1.2.14 comes with its own colour once. Whatever is chosen after that stays.
    if(preferences.look!==3){preferences.look=3;setTheme('clay');post('settings',{theme:'clay',preferences}).catch(e=>say(e.message))}
    if (preferences.lockZoom) state.zoom = preferences.lockZoom;
    applyAppearance();applyToolDock();applyToolsMenu();lastMode=r.lastMode||'read';
    await library();startClock();await request('/api/ping');setInterval(()=>request('/api/ping').catch(()=>{}),20000);
    watchOpenRequests();
}
// Books chosen with the file manager's "Open with" arrive here, at launch or while the reader is open.
async function watchOpenRequests(){
    for(;;){
        let items;
        try{items=await request('/api/wait-open')}
        catch{await new Promise(resolve=>setTimeout(resolve,3000));continue}
        for(const item of items)if(item.error)say(item.error);
        const books=items.filter(item=>item.id);
        if(!books.length)continue;
        closeDialog();state.tab='toc';
        await action(async()=>{
            await openBook(books[0].id);
            say(books.length>1?'已加入书架 '+books.length+' 本，正在显示第一本':'已打开 '+books[0].name);
        })();
    }
}
action(start)();

