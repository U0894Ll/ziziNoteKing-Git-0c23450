'use strict';
const $=s=>document.querySelector(s);
const $$=s=>[...document.querySelectorAll(s)];
const svgNS='http://www.w3.org/2000/svg';
const state={book:null,page:0,meta:null,books:[],tab:'toc',mode:'read',zoom:1,history:[],future:[],version:0,theme:'clay',sai:'',showEdited:true,free:false};
// Pen: floor is the thinnest line in percent of the size, steady the hand steadying (0-15), as in SAI 2.
const brush={ink:{color:'#373042',size:2.2,pressure:true,floor:20,steady:3,presets:[]},highlight:{color:'#eed55f',size:14},eraser:{size:14,pressure:true}};
let draft=null,selection=null,noticeTimer=null,activeChapter=-1;
const touches=new Map();
function isEpubBook(book=state.book){return book?.ext==='.epub'}
function el(tag,cls,txt){const n=document.createElement(tag);if(cls)n.className=cls;if(txt!=null)n.textContent=txt;return n}
function svg(tag,attrs){const n=document.createElementNS(svgNS,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);return n}
function say(msg){const t=$('#toast');t.textContent=msg;t.hidden=false;toastIn(t);clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>toastOut(t),3700)}
async function request(url,options){const r=await fetch(url,options);const data=await r.json();if(!r.ok)throw Error(data.error||'操作失败');return data}
function post(route,body){return request('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})}
function action(fn){return (...args)=>Promise.resolve().then(()=>fn(...args)).catch(e=>say(e.message))}
function button(label,cls,callback){const b=el('button',cls,label);b.onclick=action(callback);return b}
function dialog(title){const d=$('#dialog');$('#dialogTitle').textContent=title;const body=$('#dialogBody');body.replaceChildren();if(!d.open)d.showModal();return body}
function closeDialog(){if($('#dialog').open)$('#dialog').close()}
$('#close').onclick=closeDialog;
$('#dialog').onclick=e=>{if(e.target===$('#dialog')){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeDialog()}};
function setTheme(theme){state.theme=theme||'clay'}
function url(route,extra=''){return '/api/'+route+'?id='+state.book.id+'&p='+state.page+extra}
function marksOnPage(page){
    const result=[];
    for(const mark of state.book.marks){
        if(mark.page===page)result.push(mark);
        else if(mark.continuations){
            const part=mark.continuations.find(item=>item.page===page);
            if(part)result.push({...mark,...part});
        }
    }
    return result;
}
function thisPage(){return marksOnPage(state.page)}
function label(m){return (m.kind==='bookmark'&&m.text?tidyTitle(m.text):m.text)||shapeNames[m.kind]||textMarkNames[m.kind]||({marker:'自由荧光笔',ink:'手写笔迹',bookmark:'书签',highlight:'文字高亮'})[m.kind]}
function showSide(on){
    const nodes=[...mountedPages.values()].map(s=>s.node),left=nodes[0]?.getBoundingClientRect().left;
    $('#sidebar').hidden=!on;$('#showSide').hidden=on;resizePaper();
    if(nodes.length)pagesFrom(nodes,left-nodes[0].getBoundingClientRect().left);
}
$('#showSide').onclick=()=>showSide(true);$('#hideSide').onclick=()=>showSide(false);
// Glyph widths per pixel of font size, measured once on a canvas in the text layer's font
// (.textLayer in app.css). Reading them from the page instead forces a layout of every glyph.
const glyphMeasure = document.createElement('canvas').getContext('2d');
glyphMeasure.font = '100px Arial, sans-serif';
const glyphWidths = new Map();
function glyphWidth(text) {
    let width = glyphWidths.get(text);
    if (width === undefined) {
        width = glyphMeasure.measureText(text).width / 100;
        glyphWidths.set(text, width);
    }
    return width;
}

// Laying out thousands of glyphs is slow, so they are placed once, on a sheet this many pixels wide.
// Every zoom only scales the sheet to the page.
const textSheet = 1000;
function fitText(surface) {
    if (surface?.meta) surface.text.style.transform = 'scale(' + surface.node.clientWidth / textSheet + ')';
}

function buildText(surface) {
    const fragment = document.createDocumentFragment();
    const sheetHeight = textSheet * surface.meta.height / surface.meta.width;
    for (const [lineIndex, line] of surface.meta.lines.entries()) {
        let followsRef = false;
        for (const [column, glyph] of line.entries()) {
            const [char, x, y, right, bottom] = glyph;
            if (right <= x || bottom <= y) continue;
            // The raster page already shows the number; its transparent link handles input.
            const cx = (x + right) / 2, cy = (y + bottom) / 2;
            if (surface.meta.noteRefs?.some(({rect:[l,t,r,b]}) => cx>=l && cx<=r && cy>=t && cy<=b)) {
                followsRef = true;
                continue;
            }
            const span = el('span', '', char);
            if (followsRef) { span.dataset.afterRef = ''; followsRef = false; }
            Object.assign(span.dataset, { line: lineIndex, col: column });
            const size = (bottom - y) * sheetHeight, natural = glyphWidth(char) * size;
            Object.assign(span.style, { left: x * 100 + '%', top: y * 100 + '%', fontSize: size + 'px' });
            if (natural) span.style.transform = 'scaleX(' + (right - x) * textSheet / natural + ')';
            fragment.append(span);
        }
    }
    Object.assign(surface.text.style, { width: textSheet + 'px', height: sheetHeight + 'px' });
    surface.text.replaceChildren(fragment);
}
function getBrush(){return brush[(state.mode==='ink'||isShape(state.mode))?'ink':'highlight']}
function setMode(mode){
    if(isEpubBook()&&!['read','hand','highlight'].includes(mode))mode='read';
    if(mode!==state.mode)inkPanel.hidePopover();
    clearSelection();dropDraft();state.mode=mode;
    if(!handActive())endHandDrag();
    syncModeButtons();
    updateNibCursor();
    $('.swatch').style.background=getBrush().color;
    for(const surface of mountedPages.values())if(surface.meta)paintMode(surface);

}
$$('[data-mode]').forEach(b=>b.onclick=action(event=>{
    if(['ink','erase'].includes(b.dataset.mode) && openPenOnRepeat(event,b.dataset.mode))return;
    if(event.detail) viewport.focus({preventScroll:true});
    return chooseMode(b.dataset.mode);
}));
function displayedBodyPages(book){
    return (preferences.splitEpubNotes && book.bodyPages) || book.pages;
}
// PDFs merged from Word files name their chapters by the path of each file, often between invisible direction marks;
// only the file's own name says something.
function tidyTitle(title){
    title=title.replace(/[\u200e\u200f\u202a-\u202e]/g,'').trim();
    const name=/^(?:[A-Za-z]:\\|\\\\).*\\([^\\]+)$/.exec(title)?.[1];
    return name?.replace(/\s*\.[A-Za-z]{2,5}\s*$/,'')||title;
}
// The contents entry a page belongs to: the one that starts nearest before it. Some books list chapters out
// of page order, so the place in the list says nothing. When several entries start on that page, the one
// clicked last counts, or else the last of the first ones standing together.
let clickedChapter=null;
function chapterAt(page,toc=state.book.toc){
    let found=-1;
    toc.forEach(([,,start],i)=>{
        if(start>page+1)return;
        if(found<0||start>toc[found][2]||(start===toc[found][2]&&i===found+1))found=i;
    });
    const clicked=toc.indexOf(clickedChapter);
    return clicked>=0&&toc[clicked][2]===toc[found]?.[2]?clicked:found;
}
function updateStatus(){
    const book=state.book;if(!book)return;
    activeChapter=chapterAt(state.page);
    $('#chapterName').textContent=activeChapter>=0?tidyTitle(book.toc[activeChapter][1]):book.title;
    const body = displayedBodyPages(book);
    const inNotes = state.page >= body;
    const section = body === book.pages ? '' : inNotes ? ' 注释' : ' 正文';
    const absolute = state.page + 1;
    $('#pageNo').value = inNotes ? absolute - body : absolute;
    $('#pageNo').style.setProperty('--digits', String(book.pages).length);
    $('#pageNo').setAttribute('aria-label', inNotes ? '跳转到书末注释页码' : '跳转到页码');
    $('#total').textContent = '/ ' + (inNotes ? book.pages - body : body) + section;
    const location = '全书第 ' + absolute + ' / ' + book.pages + ' 页';
    $('#total').title = location;
    $('#progress').max = book.pages;
    $('#progress').value = absolute;
    fillProgress();
    $('#progress').setAttribute('aria-valuetext', location);
    $('#progress').title = location;
    $('#prev').disabled=turnTarget(-1)<0;$('#next').disabled=turnTarget(1)>=book.pages;
    $('#bookmark').classList.toggle('on',thisPage().some(m=>m.kind==='bookmark'));$('#undo').disabled=!state.history.length;$('#redo').disabled=!state.future?.length;
    $$('.tabs button').forEach(b=>b.classList.toggle('active',state.tab===b.dataset.tab));renderList();
}
function listRow(text, num, onClick, selected = false, iconName = null) {
    const b = button('', 'row' + (selected ? ' active' : ''), onClick);
    if (iconName) b.insertAdjacentHTML('afterbegin', icon(iconName));
    b.append(el('span', 'label', text), el('span', 'num', num));
    return b;
}
let displayedToc = null, highlightedChapter = null;
function renderContents(holder, toc) {
    let rebuilt = false;
    if (displayedToc !== toc) {
        const rows = document.createDocumentFragment();
        for (const entry of toc) {
            const [level, title, page] = entry;
            const row = listRow(tidyTitle(title), page, async () => {
                clickedChapter = entry;
                await jump(page - 1);
                updateStatus();
            });
            row.title = title;
            row.style.paddingLeft = (10 + Math.min(3, level - 1) * 12) + 'px';
            rows.append(row);
        }
        if (!toc.length) rows.append(el('p', 'empty', '这本书没有内置目录。可以用书签标记常读的页面。'));
        holder.replaceChildren(rows);
        displayedToc = toc;
        highlightedChapter = null;
        rebuilt = true;
    }
    const selected = holder.children[activeChapter] ?? null;
    if (selected !== highlightedChapter) {
        highlightedChapter?.classList.remove('active');
        selected?.classList.add('active');
        highlightedChapter = selected;
    }
    // A list just put up starts at the chapter being read.
    if (rebuilt) centreChapter();
}
// Bring the chapter being read to the middle of the list.
function centreChapter() {
    const holder = $('#sideList'), row = highlightedChapter;
    if (!row) { holder.scrollTop = 0; return; }
    const list = holder.getBoundingClientRect(), place = row.getBoundingClientRect();
    holder.scrollTop += place.top - list.top - (list.height - place.height) / 2;
}
function renderList() {
    if (!state.book) return;
    const holder = $('#sideList');
    holder.classList.toggle('thumbnails',state.tab==='thumbs');
    if(state.tab==='thumbs'){displayedToc=null;highlightedChapter=null;return renderThumbnails(holder)}
    if(thumbnailBook)resetThumbnails();
    if (state.tab === 'toc') return renderContents(holder, state.book.toc);
    displayedToc = null;
    highlightedChapter = null;
    if (state.tab === 'search') return renderSearchTab(holder);
    holder.replaceChildren();
    const bookmarks = state.tab === 'bookmark';
    const marks = state.book.marks.filter(mark => bookmarks ? mark.kind === 'bookmark' : noteVisible(mark))
        .sort((a, b) => a.page - b.page);
    for (const mark of marks) {
        const row = listRow(mark.note || label(mark), mark.page + 1, async () => {
            await jump(mark.page);
            if (!bookmarks) noteDialog(mark.id);
        }, mark.page === state.page, bookmarks ? 'bookmark' : 'note');
        holder.append(row);
    }
    if (!marks.length) holder.append(el('p', 'empty', bookmarks
        ? '点击书页右上角的书签，收藏当前页。' : '当前筛选下没有笔记。可在设置中调整显示类型。'));
}
$$('[data-tab]').forEach(b=>b.onclick=()=>{state.tab=b.dataset.tab;updateStatus()});
// Double-click 目录: bring the chapter being read back to the middle of the list.
$('[data-tab=toc]').ondblclick=centreChapter;
async function openBook(id) {
    // Let pending annotation and position writes for the previous book land first.
    await pendingMarkWrites;
    await positionQueue;
    const token = ++state.version;
    const book = await request('/api/book?id=' + id);
    if (token !== state.version) return;
    clearPages();
    state.book = book;
    state.history = [];
    state.future = [];
    state.meta = null;
    state.showEdited = true;
    enterReader(book);
    $('#bookTitle').textContent = book.title;
    $('#bookMeta').textContent = book.ext.slice(1).toUpperCase() + '　·　' + book.pages + ' 页';
    document.title = book.title + ' · 滋滋笔记大王';
    searchBookOpened(book);
    await jump(book.page, true);
}
function absolute(p,meta=state.meta){return [p[0]*meta.width,p[1]*meta.height]}
function renderMarks(surface=mountedPages.get(state.page)){
    if(!surface?.meta)return;const layer=surface.ink,hit=surface.hit;layer.replaceChildren();hit.replaceChildren();
    const highlights=svg('g',{opacity:.47});
    layer.append(highlights);
    for(const m of marksOnPage(surface.page)){
        if(m.kind==='bookmark'||isPaint(m.kind))continue;
        if(isTextMark(m.kind)){
            if(m.kind!=='highlight') layer.append(textLineShape(m,surface.meta));
            else highlights.append(highlightShape(m.rects,surface.meta.width,surface.meta.height,m.color));
            for(const [x,y,x2,y2] of m.rects){
                const target=button('','hit',()=>noteDialog(m.id));target.title=m.note||'点击添加笔记';target.setAttribute('aria-label',target.title);
                Object.assign(target.style,{left:x*100+'%',top:y*100+'%',width:(x2-x)*100+'%',height:(y2-y)*100+'%'});hit.append(target);
            }
        }else{
            const shape=geometryShape(m,surface.meta);shape.dataset.markId=m.id;
            if(!surface.node.classList.contains('drawing')){shape.style.pointerEvents='stroke';shape.style.cursor='pointer';shape.onclick=()=>noteDialog(m.id)}
            layer.append(shape);
        }
    }
    if(draft?.mark&&surface.page===state.page)layer.append(draft.node);
    renderPaint(surface);
}
function pos(e,r=activeSurface.node.getBoundingClientRect()){return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height)),e.pointerType==='pen'?e.pressure||.15:.75]}
function markHit(m,p,surface){
    const meta=surface.meta;
    const [x,y]=absolute(p,meta);
    if(isTextMark(m.kind))return m.rects.some(r=>p[0]>=r[0]&&p[0]<=r[2]&&p[1]>=r[1]&&p[1]<=r[3]);
    if(isShape(m.kind)){
        const shape=surface.ink.querySelector('[data-mark-id="'+CSS.escape(m.id)+'"]');
        return shape?.isPointInStroke(new DOMPoint(x,y));
    }
    return false;
}
function atPoint(p,surface=activeSurface){
    return marksOnPage(surface.page).reverse().find(m=>markHit(m,p,surface));
}
function pointToSegment(p,a,b){
    const dx=b[0]-a[0],dy=b[1]-a[1];
    const t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy||1)));
    return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);
}
function segmentGap(a,b,c,d){
    const side=(p,q,r)=>Math.sign((q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]));
    if(side(a,b,c)!==side(a,b,d)&&side(c,d,a)!==side(c,d,b))return 0;
    return Math.min(pointToSegment(a,c,d),pointToSegment(b,c,d),pointToSegment(c,a,b),pointToSegment(d,a,b));
}
// The highlights, underlines and shapes a stroke passes over.
function marksUnder(stroke,surface){
    const marks=marksOnPage(surface.page).filter(m=>isTextMark(m.kind)||isShape(m.kind)),found=new Set();
    let last=stroke.points[0];
    for(const point of stroke.points){
        const from=absolute(last,surface.meta),to=absolute(point,surface.meta);
        const steps=Math.max(1,Math.ceil(Math.hypot(to[0]-from[0],to[1]-from[1])/4));
        for(let i=1;i<=steps;i++){
            const at=[0,1].map(k=>last[k]+(point[k]-last[k])*i/steps);
            for(const m of marks)if(!found.has(m)&&markHit(m,at,surface))found.add(m);
        }
        last=point;
    }
    return [...found];
}
// The eraser end of a pen erases in every tool.
function penEraser(e){return e.pointerType==='pen'&&(e.button===5||(e.buttons&32)!==0)}
function bindInput(surface){
bindPenHighlight(surface);
const ink=surface.ink;
surface.text.addEventListener('pointerup',onTextPointerUp);
surface.node.addEventListener('pointerdown',e=>{
    if(!penEraser(e)||isEpubBook()||!surface.meta||draft)return;
    e.preventDefault();e.stopPropagation();
    touches.clear();lastPenContact=performance.now();
    surface.node.setPointerCapture(e.pointerId);
    beginPaint(surface,e,'wipe');
},true);
surface.node.addEventListener('pointermove',e=>{
    if(!draft?.paint||e.pointerId!==draft.pointer)return;
    if(e.pointerType==='pen')lastPenContact=performance.now();
    draft.paint.move(e);
},true);
for(const type of ['pointerup','pointercancel','lostpointercapture']){
    surface.node.addEventListener(type,action(async e=>{
        if(!draft?.paint||e.pointerId!==draft.pointer)return;
        // A cancelled touch was a palm or the start of a pinch; a cancelled pen keeps what it wrote.
        if(type!=='pointerup'&&e.pointerType==='touch'){dropDraft();return}
        const {paint}=draft;draft=null;
        await paint.finish(type==='pointerup'?e:null);
    }),true);
}

ink.onpointerdown=e=>{
    if(isEpubBook())return;
    if(surface!==activeSurface||!surface.node.classList.contains('drawing')||!surface.meta||e.button!==0)return;
    if(e.pointerType==='touch' && (pinch||draft?.type==='pen'||performance.now()-lastPenContact<350))return;
    if(e.pointerType==='pen'){touches.clear();lastPenContact=performance.now()}
    ink.setPointerCapture(e.pointerId);
    if(e.pointerType==='touch'&&(!state.fingerInk||draft?.type==='pen')){touches.set(e.pointerId,[e.clientX,e.clientY]);return}
    // A pen landing beside a resting finger or palm takes over.
    if(e.pointerType==='pen'&&draft?.type==='touch')dropDraft();
    if(draft)return;
    if(!isShape(state.mode)){beginPaint(surface,e,{ink:'ink',erase:'wipe'}[state.mode]||'marker');return}
    const b=getBrush(),p=pos(e);
    draft={pointer:e.pointerId,type:e.pointerType,start:[e.clientX,e.clientY],prior:atPoint(p),mark:{kind:state.mode,color:b.color,size:b.size,points:[p]}};
    draft.node=geometryShape(draft.mark,surface.meta);
    ink.append(draft.node);
};
ink.onpointermove=e=>{
    // A hovering pen counts too: a palm usually lands just before the nib touches.
    if(e.pointerType==='pen')lastPenContact=performance.now();
    if(touches.has(e.pointerId)){
        const prev=touches.get(e.pointerId),v=$('#viewport');
        if(touches.size===1){if(!panLocked('x'))v.scrollLeft+=prev[0]-e.clientX;if(!panLocked('y'))v.scrollTop+=prev[1]-e.clientY}
        touches.set(e.pointerId,[e.clientX,e.clientY]);return;
    }
    if(!draft?.mark||e.pointerId!==draft.pointer)return;
    draft.mark.points=[draft.mark.points[0],pos(e)];
    const stroke=draft;
    if(!stroke.frame)stroke.frame=requestAnimationFrame(()=>{
        stroke.frame=0;
        if(draft!==stroke||surface!==activeSurface)return;
        const node=geometryShape(stroke.mark,surface.meta);stroke.node.replaceWith(node);stroke.node=node;
    });
};
ink.onpointerup=action(async e=>{
    touches.delete(e.pointerId);if(!draft?.mark||draft.pointer!==e.pointerId)return;const d=draft;draft=null;
    if(Math.hypot(e.clientX-d.start[0],e.clientY-d.start[1])<5){
        renderMarks();
        if(d.prior)noteDialog(d.prior.id);
        return;
    }
    const end=pos(e),start=d.mark.points[0];
    if(d.mark.kind!=='arrow'&&(end[0]===start[0]||end[1]===start[1])){renderMarks();return}
    d.mark.points=[start,end];
    await addMark(d.mark);
});
ink.onlostpointercapture=ink.onpointercancel=e=>{touches.delete(e.pointerId);if(draft?.mark&&draft.pointer===e.pointerId)dropDraft()};
}
let lastPenContact=-Infinity;
$('#zoomIn').onclick = () => changeZoom(state.zoom + .15);
$('#zoomOut').onclick = () => changeZoom(state.zoom - .15);
$('#zoom').onclick = () => changeZoom(1);
$('#prev').onclick = action(() => jump(turnTarget(-1)));
$('#next').onclick = action(() => jump(turnTarget(1)));
$('#pageNo').onchange = action(e => {
    // In the EPUB notes section the box shows note page numbers, counted after the body.
    const body = displayedBodyPages(state.book);
    const offset = state.page >= body ? body : 0;
    const n = Number(e.target.value);
    if (!Number.isInteger(n) || n < 1) { updateStatus(); return; }
    return jump(offset + n - 1);
});
// The slider is inked in up to its thumb, also while it is dragged.
function fillProgress() {
    const { value, max } = $('#progress');
    $('#progress').style.setProperty('--fill', (max > 1 ? 100 * (value - 1) / (max - 1) : 0) + '%');
}
$('#progress').oninput = fillProgress;
$('#progress').onchange = action(e => jump(Number(e.target.value) - 1));
$('#pageNo').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); viewport.focus({ preventScroll: true }); }
});
document.onkeydown = e => {
    if (!$('#home').hidden || $('#dialog').open || ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (key === 'y' || (key === 'z' && e.shiftKey))) {
        e.preventDefault();
        action(redo)();
        return;
    }
    if ((e.ctrlKey || e.metaKey) && key === 'z') {
        e.preventDefault();
        action(undo)();
        return;
    }
    // [ and ] change the size of the pen or eraser, as in SAI 2.
    if (['BracketLeft', 'BracketRight'].includes(e.code) && !e.ctrlKey && !e.altKey && !e.metaKey) {
        stepNib(e.code === 'BracketRight' ? 1 : -1);
        return;
    }
    const turnKey = (preferences.arrowTurns && ['ArrowRight', 'ArrowLeft'].includes(e.key)) || ['PageUp', 'PageDown'].includes(e.key);
    if (!turnKey || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    const next = turnTarget(['PageDown', 'ArrowRight'].includes(e.key) ? 1 : -1);
    if (next >= 0 && next < state.book.pages) action(() => jump(next))();
};
function loadPrefs(saved){
    try{const p=JSON.parse(saved||'{}');for(const k of ['ink','highlight','eraser'])if(p[k])Object.assign(brush[k],p[k]);brush.ink.pressure=brush.ink.pressure!==false;
        if(!Array.isArray(brush.ink.presets))brush.ink.presets=[];
        state.free=!!p.free;state.fingerInk=!!p.fingerInk}catch{}
}
let prefTimer, brushWrite=Promise.resolve();
function flushBrushSave(){
    if(!prefTimer)return brushWrite;
    clearTimeout(prefTimer);prefTimer=0;
    const payload=JSON.stringify({brushes:{...brush,free:state.free,fingerInk:state.fingerInk}});
    const writing=brushWrite.then(()=>request('/api/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:payload,keepalive:payload.length<16000}));
    brushWrite=writing.catch(()=>{});
    return writing;
}
function saveBrush(){
    $('.swatch').style.background=getBrush().color;
    updateNibCursor();
    clearTimeout(prefTimer);
    prefTimer=setTimeout(action(flushBrushSave),100);
}
window.addEventListener('pagehide',()=>{flushBrushSave().catch(()=>{})});
function brushPanel(){
    if(['ink','erase'].includes(state.mode)){closeDialog();showInkPalette();return}
    const epub = isEpubBook();
    const b = dialog(epub ? '文字高亮颜色' : '笔刷设置');
    const k = (state.mode === 'ink' || isShape(state.mode)) ? 'ink' : 'highlight';
    const current = brush[k];
    const choose = change => () => { change(); saveBrush(); brushPanel(); };
    if (!epub) {
        const modes = el('div', 'options');
        const tools = preferences.penEnabled ? [['ink', '手写笔'], ['highlight', '荧光笔']] : [['highlight', '荧光笔']];
        for (const [mode, title] of tools) {
            modes.append(button(title, 'pill' + (k === mode ? ' chosen' : ''), () => { chooseMode(mode); brushPanel(); }));
        }
        b.append(modes);
    }
    const presets = el('div', 'options');
    const presetsForTool = k === 'ink'
        ? [['细线笔', '#373042', 1.5], ['书写笔', '#373042', 3], ['红色批改笔', '#af435f', 3.5]]
        : [['重点黄', '#eed55f', 14], ['定义绿', '#b6cf85', 12], ['疑问紫', '#b9a1e0', 12]];
    for (const [name, color, size] of presetsForTool) {
        presets.append(button(name, 'pill', choose(() => { current.color = color; if (!epub) current.size = size; })));
    }
    b.append(el('label', '', '常用预设'), presets);
    const colors = el('div', 'options');
    const palette = k === 'ink'
        ? ['#373042', '#554695', '#af435f', '#326a81', '#41765e']
        : ['#eed55f', '#b6cf85', '#b9a1e0', '#ef9ea5', '#83cbe0'];
    for (const col of palette) {
        const n = button('', 'color' + (current.color === col ? ' chosen' : ''), choose(() => { current.color = col; }));
        n.style.background = col;
        n.setAttribute('aria-label', col);
        colors.append(n);
    }
    b.append(el('label', '', '颜色'), colors);
    if (epub) return;
    const l = el('label', '', '粗细 · ' + current.size);
    const range = el('input', 'field');
    Object.assign(range, { type: 'range', min: k === 'ink' ? 1 : 4, max: k === 'ink' ? 12 : 32, step: .5, value: current.size });
    range.oninput = () => { current.size = +range.value; l.textContent = '粗细 · ' + current.size; saveBrush(); };
    b.append(l, range);
    const opt = (title, checked, cb) => {
        const wrap = el('label', 'options');
        const c = el('input');
        c.type = 'checkbox';
        c.checked = checked;
        c.onchange = () => cb(c.checked);
        wrap.append(c, document.createTextNode(title));
        b.append(wrap);
    };
    if (k === 'highlight') opt('自由划线（有文字时也使用画笔）', state.free, on => { state.free = on; setMode('highlight'); saveBrush(); });
    opt('用手指书写（关闭时手指拖动页面）', !!state.fingerInk, on => { state.fingerInk = on; saveBrush(); });
}
$('#shapeTool').onclick=chooseShape;
$('#penSettings').onclick=brushPanel;
async function launchSai(){
    if(isEpubBook())return;
    if(!state.linux&&!state.sai)return settings(true);
    const result=await post('sai',{book:state.book.id,page:state.page});
    say(result.fitted===false?'书页已发送到 SAI 2，可按 Ctrl+0 适应窗口':'已打开本页，可在 Handwriting 层书写');
}
async function refreshSai(){
    if(!$('#home').hidden||isEpubBook()||!preferences.autoSai||!state.meta||document.hidden||draft)return;
    const surface=activeSurface,version=state.version;
    const edited=await request(url('sai-state'));
    if(version===state.version&&activeSurface===surface&&surface.meta&&edited!==surface.meta.sai)await jump(surface.page,true);
}
window.addEventListener('focus',action(refreshSai));
$('#open').onclick=()=>$('#file').click();
$('#file').onchange=action(async e=>{
    const f=e.target.files[0];e.target.value='';if(!f)return;closeDialog();say('正在打开 '+f.name+'…');
    const res=await request('/api/import',{method:'POST',headers:{'X-Filename':encodeURIComponent(f.name),'Content-Type':'application/octet-stream'},body:f});
    state.tab='toc';await openBook(res.id);say('已加入书架');
});
// Export every text note of the open book as a Markdown file.
$('#export').onclick = () => {
    const b = state.book;
    const notes = b.marks.filter(m => m.kind !== 'bookmark' && (!isPaint(m.kind) || m.note?.trim())).sort((x, y) => x.page - y.page);
    const quote = m => (m.text || label(m)).split('\n').map(s => '> ' + s).join('\n');
    const text = ['# ' + b.title, ...notes.map(m => '## 第 ' + (m.page + 1) + ' 页\n\n' + quote(m) + '\n\n' + (m.note || ''))].join('\n\n');
    const u = URL.createObjectURL(new Blob(['\uFEFF' + text], { type: 'text/markdown;charset=utf-8' }));
    const a = el('a');
    a.href = u;
    a.download = b.title.replace(/[<>:"/\\|?*]/g, '_') + '-笔记.md';
    a.click();
    setTimeout(() => URL.revokeObjectURL(u), 1500);
};
