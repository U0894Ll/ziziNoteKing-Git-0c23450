'use strict';
const viewport=$('#viewport');
const mountedPages=new Map();
// Cache original page assets for the open book only. OCR and external edits can change independently.
const maxAssetBytes = 12 * 1024 * 1024;
function createPageCache() { return { entries: new Map(), bytes: 0 }; }
let pageCache = null;

async function pageBlob(surface, url, cacheable) {
    const cache = cacheable && surface.cache;
    const hit = cache && cache.entries.get(url);
    if (hit) {
        cache.entries.delete(url);
        cache.entries.set(url, hit);
        return hit;
    }
    const signal = surface.controller.signal;
    const response = await fetch(url, { signal });
    if (!response.ok) throw Error((await response.json().catch(() => ({}))).error || '书页读取失败');
    const blob = await response.blob();
    if (cache && !signal.aborted && blob.size <= maxAssetBytes && !cache.entries.has(url)) {
        while (cache.entries.size >= 48 || cache.bytes + blob.size > maxAssetBytes) {
            const oldest = cache.entries.keys().next().value;
            cache.bytes -= cache.entries.get(oldest).size;
            cache.entries.delete(oldest);
        }
        cache.entries.set(url, blob);
        cache.bytes += blob.size;
    }
    return blob;
}
const flowGap=18;
let pageFlow=null;
let slots=[],layoutKey='',activeSurface=null,scrollFrame=0,heldPointer=null;
let sizeFrame=0,qualityTimer=0,scrollTarget=null;
let zoomFrame=0,requestedZoom=null,pinch=null;
let positionQueue=Promise.resolve(),lastPosition='';
function storePosition(){
    const book=state.book.id,fontSize=state.book.fontSize,page=state.page,key=[book,fontSize,page].join(':');
    if(lastPosition===key)return positionQueue;
    lastPosition=key;
    positionQueue=positionQueue.catch(()=>{}).then(()=>post('position',{book,fontSize,page})).catch(e=>{if(lastPosition===key)lastPosition='';say(e.message)});
    return positionQueue;
}
function unmount(surface){
    if(draft?.paint?.surface===surface)dropDraft();
    releasePaint(surface);
    surface.controller.abort();
    if(surface.imageUrl)URL.revokeObjectURL(surface.imageUrl);
    surface.node.replaceChildren();surface.node.removeAttribute('id');surface.node.classList.remove('drawing');
    mountedPages.delete(surface.page);
    if(pageFlow)surface.node.remove();
    if(activeSurface===surface)activeSurface=null;
}
function clearPages(keepAlt=false){
    footnoteBubble.hidePopover();
    inkPanel.hidePopover();
    resetHandInput(keepAlt);
    resetZoomGesture();
    cancelAnimationFrame(scrollFrame);cancelAnimationFrame(sizeFrame);clearTimeout(qualityTimer);
    scrollFrame=0;scrollTarget=null;heldPointer=null;
    for(const s of mountedPages.values())unmount(s);
    viewport.replaceChildren();slots=[];pageFlow=null;layoutKey='';activeSurface=null;
}
function paintMode(s){
    if(state.mode!=='highlight')s.node.classList.remove('penContact');
    const drawing=isShape(state.mode)||['ink','erase'].includes(state.mode)||(state.mode==='highlight'&&!isEpubBook()&&(state.free||!s.meta.lines.length));
    s.node.classList.toggle('drawing',drawing);
    // The book's own links answer in the reading and hand tools; highlighting and writing pass through them.
    s.node.classList.toggle('linksOff',!['read','hand'].includes(state.mode));
    renderMarks(s);
}
function markActive(s){
    if(activeSurface===s){state.meta=s.meta;return}
    if(activeSurface){
        for(const node of [activeSurface.node,activeSurface.img,activeSurface.text,activeSurface.ink,activeSurface.hit])node.removeAttribute('id');
        clearSelection();
    }
    activeSurface=s;
    s.node.id='paper';s.img.id='pageImg';s.text.id='textLayer';s.ink.id='inkLayer';s.hit.id='hitLayer';
    state.page=s.page;state.meta=s.meta;updateStatus();storePosition();autoRecognize(s);
}
function desiredPixels(s){
    const ratio=window.devicePixelRatio||1;
    // Low-power mode renders at the screen's own density instead of oversampling, with a lower ceiling.
    if(lowPower())return Math.min(2000,Math.max(640,Math.ceil(s.node.clientWidth*ratio/160)*160));
    const px=s.node.clientWidth*Math.max(1.6,ratio);
    return Math.min(3000,Math.max(650,Math.ceil(px/320)*320));
}
async function loadImage(s,meta,px){
    const sequence=++s.imageSequence;
    const base='/api/image?id='+s.book+'&p='+s.page+'&px='+px+s.fontQuery+(lowPower()?'&format=jpeg':'');
    const edited=Boolean(meta.sai&&state.showEdited);
    const fetchImage=async(useEdit)=>{
        const path = useEdit ? base+'&edited=1&v='+meta.sai : base+'&edited=0';
        const objectUrl=URL.createObjectURL(await pageBlob(s,path,!useEdit));
        try{const probe=new Image();probe.src=objectUrl;await probe.decode();return objectUrl}
        catch(e){URL.revokeObjectURL(objectUrl);throw e}
    };
    let next;
    try{next=await fetchImage(edited)}catch(e){if(!edited||s.controller.signal.aborted)throw e;next=await fetchImage(false);say('批注图暂时无法读取，已显示原页')}
    if(s.controller.signal.aborted||sequence!==s.imageSequence){URL.revokeObjectURL(next);return}
    const old=s.imageUrl;s.imageUrl=next;s.img.src=next;s.pixels=px;
    if(old)URL.revokeObjectURL(old);
}
function mountPage(node){
    const n=Number(node.dataset.page);
    const existing=mountedPages.get(n);
    if(existing)return existing;
    node.replaceChildren($('#pageTemplate').content.cloneNode(true));
    const [img,text,ink,paint,hit]=node.children;
    const fontQuery=isEpubBook()?'&fontSize='+state.book.fontSize:'';
    const s={node,img,text,ink,paint,hit,wet:null,painted:null,page:n,book:state.book.id,fontQuery,cache:pageCache,meta:null,pixels:0,imageSequence:0,controller:new AbortController()};
    mountedPages.set(n,s);bindInput(s);
    s.ready=(async()=>{
        const path='/api/page?id='+s.book+'&p='+n+s.fontQuery;
        let meta;
        if(isEpubBook()){
            const blob=await pageBlob(s,path,true);
            meta=JSON.parse(await blob.text());
        }else{
            meta=await request(path,{signal:s.controller.signal});
        }
        if(s.controller.signal.aborted)return;
        node.style.setProperty('--page-ratio',meta.width+' / '+meta.height);
        await loadImage(s,meta,desiredPixels(s));
        if(s.controller.signal.aborted)return;
        s.meta=meta;img.alt='第 '+(n+1)+' 页';ink.setAttribute('viewBox','0 0 '+meta.width+' '+meta.height);
        if(s===activeSurface)state.meta=meta;
        buildText(s);buildFootnoteButtons(s);buildPageLinks(s);markSearch(s);fitText(s);paintMode(s);autoRecognize(s);
    })().catch(e=>{
        if(s.controller.signal.aborted)return;
        say(e.message);const retry=button('重新载入第 '+(n+1)+' 页','pill',async()=>{const active=activeSurface===s;unmount(s);const fresh=mountPage(slotForPage(n));if(active)markActive(fresh);await fresh.ready});node.append(retry);
    });
    return s;
}
// Go to a place in the book: a page, and how far down it (0-1) to line up `margin` pixels below the top.
async function goToSpot(page,y,margin=16){
    const book=state.book;
    await jump(page);
    const surface=mountedPages.get(page);
    if(state.book!==book||!surface)return;
    const paper=surface.node.getBoundingClientRect();
    viewport.scrollTop+=paper.top+y*paper.height-viewport.getBoundingClientRect().top-margin;
    viewport.focus({preventScroll:true});
}
// The book's own links (contents, cross references, web addresses) over the page image.
function buildPageLinks(surface){
    for(const link of surface.meta.links||[]){
        const [x,y,u,v]=link.rect;
        const anchor=el('button','pageLink');
        anchor.type='button';
        const label=link.url?'打开网页 '+link.url:'跳到书中链接的位置';
        anchor.setAttribute('aria-label',label);anchor.title=label;
        Object.assign(anchor.style,{left:x*100+'%',top:y*100+'%',width:(u-x)*100+'%',height:(v-y)*100+'%'});
        anchor.onclick=action(()=>link.url?post('open-link',{url:link.url}):goToSpot(link.page,link.y));
        surface.node.append(anchor);
    }
}
function updateSize(preview=false){
    if(!pageFlow&&!slots.length)return;
    const css=getComputedStyle(viewport);
    const available=viewport.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight);
    let base=Math.min(750,Math.max(100,available));
    if(inSpread())base=Math.min(base,Math.max(40,(available-12)/2));
    if(!pageFlow && (inSpread() || (preferences.layout==='single'&&preferences.wheelTurns))){
        const box=slots[0];
        const bottom=document.documentElement.dataset.toolDock==='float'?78:parseFloat(css.paddingBottom);
        const availableHeight=Math.max(110,viewport.clientHeight-parseFloat(css.paddingTop)-bottom);
        base=Math.min(base,availableHeight*Math.min(...(inSpread()?slots:[box]).map(node=>Number(node.dataset.ratio))));
    }
    const width=Math.round(base*state.zoom);
    viewport.style.setProperty('--paper-width',width+'px');
    updateNibCursor(width);
    if(pageFlow&&pageFlow.width!==width){
        pageFlow.width=width;
        pageFlow.node.style.height=flowTop(pageFlow.sizes.length)-flowGap+'px';
        for(const s of mountedPages.values())s.node.style.top=flowTop(s.page)+'px';
    }
    $('#zoom').textContent=Math.round(state.zoom*100)+'%';
    for(const s of mountedPages.values()){
        if(!s.meta)continue;
        if(preview && s.textFit){
            const size=s.textFit;
            s.text.style.width=size.width+'px';
            s.text.style.height=size.height+'px';
            s.text.style.transform='scale('+s.node.clientWidth/size.width+','+s.node.clientHeight/size.height+')';
        }else finishTextZoom(s);
    }
}
function finishTextZoom(surface){
    surface.text.style.width=surface.text.style.height=surface.text.style.transform='';
    fitText(surface);
}
function scheduleQuality(){
    clearTimeout(qualityTimer);
    qualityTimer=setTimeout(()=>{
        for(const s of mountedPages.values()){
            if(!s.meta)continue;
            finishTextZoom(s);
            renderPaint(s);
            const px=desiredPixels(s);
            if(px>s.pixels && px!==s.requestedPixels){
                s.requestedPixels=px;
                loadImage(s,s.meta,px).catch(e=>{if(!s.controller.signal.aborted)say(e.message)})
                    .finally(()=>{if(s.requestedPixels===px)s.requestedPixels=0});
            }
        }
    },170);
}
function resizePaper(){
    if(pageFlow?.width){
        const oldWidth=pageFlow.width;
        const topOffset=()=>viewport.getBoundingClientRect().top-pageFlow.node.getBoundingClientRect().top;
        const top=topOffset(),page=flowIndexAt(top);
        const within=top-flowTop(page);
        updateSize();
        if(pageFlow.width!==oldWidth){
            // A negative offset is in the fixed gap immediately before the page.
            const offset=within<0?within:within*pageFlow.width/oldWidth;
            viewport.scrollTop+=flowTop(page)+offset-topOffset();
        }
    }else updateSize();
    scheduleWindow();scheduleQuality();
}
new ResizeObserver(()=>{cancelAnimationFrame(sizeFrame);sizeFrame=requestAnimationFrame(resizePaper)}).observe(viewport);
// The cumulative heights are in units of one paper width; gaps stay fixed while zooming.
function createFlow(sizes){
    const heights=new Float64Array(sizes.length+1);
    for(let i=0;i<sizes.length;i++)heights[i+1]=heights[i]+sizes[i][1]/sizes[i][0];
    return {node:el('div','pageFlow'),sizes,heights,width:0};
}
function flowTop(page){return pageFlow.heights[page]*pageFlow.width+page*flowGap}
function flowIndexAt(offset){
    let lo=0,hi=pageFlow.sizes.length-1;
    while(lo<hi){
        const mid=Math.floor((lo+hi)/2);
        if(flowTop(mid+1)-flowGap<offset)lo=mid+1;
        else hi=mid;
    }
    return lo;
}
function slotForPage(page){
    if(!pageFlow)return slots.find(node=>Number(node.dataset.page)===page);
    const existing=mountedPages.get(page);
    if(existing)return existing.node;
    const node=createSlot(page,pageFlow.sizes[page]);
    node.style.top=flowTop(page)+'px';
    const after=Array.from(pageFlow.node.children).find(other=>Number(other.dataset.page)>page);
    pageFlow.node.insertBefore(node,after||null);
    return node;
}
function visibleWindow(){
    scrollFrame=0;
    if(!$('#home').hidden)return;
    if(!pageFlow){for(const node of slots)mountPage(node);return}
    const r=viewport.getBoundingClientRect();
    const top=r.top-pageFlow.node.getBoundingClientRect().top;
    const selected=scrollTarget??flowIndexAt(top+Math.min(160,r.height*.28));
    // Pages just outside the screen load ahead of time; low-power mode keeps fewer of them.
    const [before,after]=lowPower()?[.3,1.1]:[.8,1.8];
    const lo=flowIndexAt(top-r.height*before),hi=flowIndexAt(top+r.height*after);
    const keep=new Set();
    for(let i=lo;i<=hi;i++)keep.add(i);
    if(heldPointer===null&&!draft&&!touches.size&&!selection&&!$('#dialog').open)
        markActive(mountPage(slotForPage(selected)));
    keep.add(state.page);
    for(const n of keep)mountPage(slotForPage(n));
    for(const s of mountedPages.values())if(!keep.has(s.page))unmount(s);
}
function scheduleWindow(){if(!scrollFrame)scrollFrame=requestAnimationFrame(visibleWindow)}
viewport.addEventListener('scroll',scheduleWindow,{passive:true});
viewport.addEventListener('pointerdown',e=>{
    if(activeTextPen && activeTextPen.id!==e.pointerId){e.preventDefault();e.stopPropagation();return}
    if(handActive()||draft)return;
    const node=e.target.closest('.paper');
    if(node){
        const surface=mountPage(node);markActive(surface);
        heldPointer=e.pointerId;
    }
},true);
for(const type of ['pointerup','pointercancel'])window.addEventListener(type,e=>{
    if(e.pointerId===heldPointer)heldPointer=null;
},true);
function createSlot(n,size){
    const node=el('div','paper');node.dataset.page=n;node.dataset.ratio=size[0]/size[1];
    node.style.setProperty('--page-ratio',size[0]+' / '+size[1]);
    return node;
}
async function jump(index,force=false,altRequest=null){
    if(!altRequest)cancelAltTurns();
    stopHandGlide();
    const book=state.book;
    if(!book)return;
    const token=++state.version;
    await pendingMarkWrites;
    if(token!==state.version||book!==state.book||(altRequest&&altRequest!==altTarget))return;
    const page=Math.max(0,Math.min(book.pages-1,Math.trunc(index)||0));
    const spread=inSpread();
    const first=spread?page-page%2:page;
    const flow=!spread&&preferences.layout==='continuous';
    const key=book.id+':'+(flow?'flow':spread?'spread'+first:page);
    const rebuild=key!==layoutKey;
    const previousPage=state.page;
    if(rebuild){
        clearPages(!!altRequest);state.meta=null;
        let sizes=book.pageSizes;
        if(!sizes){sizes=await request('/api/page-sizes?id='+book.id);if(token!==state.version)return;book.pageSizes=sizes}
        if(token!==state.version)return;
        if(flow){
            pageFlow=createFlow(sizes);
            viewport.replaceChildren(pageFlow.node);
        }else{
            slots=sizes.slice(first,first+(spread?2:1)).map((size,i)=>createSlot(first+i,size));
            viewport.replaceChildren(...slots);
        }
        viewport.classList.toggle('spread',spread);
        layoutKey=key;viewport.classList.toggle('continuous',flow);updateSize();
    }else if(force&&mountedPages.has(page)){
        unmount(mountedPages.get(page));
    }
    clearSelection();dropDraft();heldPointer=null;touches.clear();scrollTarget=page;
    const node=slotForPage(page);
    if(rebuild||!force||page!==previousPage){
        const top=viewport.getBoundingClientRect().top;
        viewport.scrollTop+=node.getBoundingClientRect().top-top-parseFloat(getComputedStyle(viewport).paddingTop);
        viewport.scrollLeft=0;
    }
    const s=mountPage(node);markActive(s);visibleWindow();
    // Release programmatic focus as soon as the layout settles, including during slow image loads.
    requestAnimationFrame(()=>{if(token===state.version)scrollTarget=null});
    await s.ready;if(token===state.version)await storePosition();
}
function resetZoomGesture(){
    cancelAnimationFrame(zoomFrame);
    zoomFrame=0;requestedZoom=null;pinch=null;
}
function changeZoom(value,clientX,clientY){
    if(preferences.lockZoom || (!pageFlow&&!slots.length))return;
    const next=Math.max(.5,Math.min(3,value));
    if(next===state.zoom)return;
    const v=viewport.getBoundingClientRect();
    const x=Math.max(v.left,Math.min(v.right,clientX??(v.left+v.width*.5)));
    const y=Math.max(v.top,Math.min(v.bottom,clientY??(v.top+v.height*.45)));
    const node=pageFlow?mountPage(slotForPage(flowIndexAt(y-pageFlow.node.getBoundingClientRect().top))).node:
        slots.find(s=>x<=s.getBoundingClientRect().right)||slots.at(-1);
    const before=node.getBoundingClientRect();
    const fx=(x-before.left)/before.width,fy=(y-before.top)/before.height;
    state.zoom=next;updateSize(true);
    const after=node.getBoundingClientRect();
    viewport.scrollLeft+=after.left+after.width*fx-x;
    viewport.scrollTop+=after.top+after.height*fy-y;
    scheduleWindow();scheduleQuality();
}
function queueZoom(value,x,y){
    if(preferences.lockZoom)return;
    requestedZoom={value:Math.max(.5,Math.min(3,value)),x,y};
    if(zoomFrame)return;
    zoomFrame=requestAnimationFrame(()=>{
        const target=requestedZoom;
        zoomFrame=0;requestedZoom=null;
        if(target)changeZoom(target.value,target.x,target.y);
    });
}
function fingerPair(touches){
    const a=touches[0],b=touches[1];
    return {distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY),
        x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2};
}
function touchZoom(event){
    // targetTouches omits fingers landing on another text span or another page.
    const inView=Array.from(event.touches).filter(t=>viewport.contains(t.target));
    if(inView.length<2){pinch=null;return}
    if(draft?.type==='pen'||performance.now()-lastPenContact<350)return;
    if(event.cancelable)event.preventDefault();
    const pair=fingerPair(inView);
    if(!pinch){
        pinch={distance:Math.max(1,pair.distance),zoom:requestedZoom?.value??state.zoom};
        if(draft?.type==='touch')dropDraft();
        touches.clear();clearSelection();
    }else queueZoom(pinch.zoom*pair.distance/pinch.distance,pair.x,pair.y);
}
for(const type of ['touchstart','touchmove','touchend','touchcancel'])
    viewport.addEventListener(type,touchZoom,{passive:false,capture:true});
// "Wheel zoom" (experimental setting): like SAI 2, each notch of the plain wheel zooms one step
// around the pointer instead of scrolling or turning pages. Shift+wheel still scrolls sideways.
const WHEEL_ZOOM_LEVELS=[.5,.6,.7,.85,1,1.2,1.4,1.7,2,2.4,3];
let zoomWheelAmount=0,lastZoomWheel=0;
function wheelZooms(e){
    return preferences.wheelZoom&&!preferences.lockZoom&&!e.shiftKey&&!e.altKey&&e.deltaY&&
        viewport.contains(e.target)&&$('#home').hidden&&!$('#dialog').open&&(pageFlow||slots.length);
}
function nextZoomLevel(current,dir){
    if(dir>0)return WHEEL_ZOOM_LEVELS.find(z=>z>current+.001)??WHEEL_ZOOM_LEVELS.at(-1);
    return WHEEL_ZOOM_LEVELS.findLast(z=>z<current-.001)??WHEEL_ZOOM_LEVELS[0];
}
function wheelZoomStep(e){
    // A mouse notch is about 100 pixels; touchpads and smooth wheels send smaller amounts, which add up.
    // A busy page receives several notches merged into one event, so count them.
    const now=performance.now(),d=e.deltaY*(e.deltaMode===1?33:e.deltaMode===2?viewport.clientHeight:1);
    if(now-lastZoomWheel>240||Math.sign(d)!==Math.sign(zoomWheelAmount))zoomWheelAmount=0;
    zoomWheelAmount+=d;lastZoomWheel=now;
    if(Math.abs(zoomWheelAmount)<50)return;
    const dir=-Math.sign(zoomWheelAmount),notches=Math.min(4,Math.max(1,Math.round(Math.abs(zoomWheelAmount)/100)));
    zoomWheelAmount=0;
    let zoom=requestedZoom?.value??state.zoom;
    for(let i=0;i<notches;i++)zoom=nextZoomLevel(zoom,dir);
    queueZoom(zoom,e.clientX,e.clientY);
}
let wheelAmount=0,lastWheel=0,lastTurn=0;
window.addEventListener('wheel',e=>{
    if(e.ctrlKey){
        e.preventDefault();
        if(!$('#home').hidden||$('#dialog').open||(!pageFlow&&!slots.length)||!e.deltaY)return;
        const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?viewport.clientHeight:1);
        queueZoom((requestedZoom?.value??state.zoom)*Math.exp(-Math.max(-240,Math.min(240,delta))*.0018),e.clientX,e.clientY);
        return;
    }
    if(wheelZooms(e)){e.preventDefault();wheelZoomStep(e);return}
    if(!viewport.contains(e.target)||(!inSpread()&&preferences.layout!=='single')||!preferences.wheelTurns||$('#dialog').open||!slots.length||e.shiftKey||!e.deltaY)return;
    e.preventDefault();
    const now=performance.now(),d=e.deltaY*(e.deltaMode===1?20:e.deltaMode===2?viewport.clientHeight:1);
    if(now-lastWheel>240||Math.sign(d)!==Math.sign(wheelAmount))wheelAmount=0;
    wheelAmount+=d;lastWheel=now;
    if(Math.abs(wheelAmount)>=44&&now-lastTurn>210){
        const dir=Math.sign(wheelAmount);wheelAmount=0;lastTurn=now;
        const n=turnTarget(dir);if(n>=0&&n<state.book.pages)action(()=>jump(n))();
    }
},{capture:true,passive:false});

