'use strict';
const viewport=$('#viewport');
const mountedPages=new Map();
const geometry=new Map();
let slots=[],layoutKey='',activeSurface=null,scrollFrame=0,heldPointer=null;
let sizeFrame=0,qualityTimer=0,scrollTarget=null;
let zoomFrame=0,requestedZoom=null,pinch=null;
let positionQueue=Promise.resolve(),lastPosition='';
function storePosition(){
    const book=state.book.id,page=state.page,key=book+':'+page;
    if(lastPosition===key)return positionQueue;
    lastPosition=key;
    positionQueue=positionQueue.catch(()=>{}).then(()=>post('position',{book,page})).catch(e=>{if(lastPosition===key)lastPosition='';say(e.message)});
    return positionQueue;
}
function unmount(surface){
    surface.controller.abort();
    if(surface.imageUrl)URL.revokeObjectURL(surface.imageUrl);
    surface.node.replaceChildren();surface.node.removeAttribute('id');surface.node.classList.remove('drawing');
    mountedPages.delete(surface.page);
    if(activeSurface===surface)activeSurface=null;
}
function clearPages(keepAlt=false){
    resetHandInput(keepAlt);
    cancelAnimationFrame(zoomFrame);zoomFrame=0;requestedZoom=null;pinch=null;
    cancelAnimationFrame(scrollFrame);cancelAnimationFrame(sizeFrame);clearTimeout(qualityTimer);
    scrollFrame=0;scrollTarget=null;heldPointer=null;
    for(const s of mountedPages.values())unmount(s);
    viewport.replaceChildren();slots=[];layoutKey='';activeSurface=null;
}
function paintMode(s){
    const drawing=isShape(state.mode)||['ink','erase'].includes(state.mode)||(state.mode==='highlight'&&(state.free||!s.meta.lines.length));
    s.node.classList.toggle('drawing',drawing);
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
    const px=s.node.clientWidth*Math.max(1.6,window.devicePixelRatio||1);
    return Math.min(3000,Math.max(650,Math.ceil(px/320)*320));
}
async function loadImage(s,meta,px){
    const sequence=++s.imageSequence;
    const base='/api/image?id='+s.book+'&p='+s.page+'&px='+px;
    const edited=Boolean(meta.sai&&state.showEdited);
    const fetchImage=async(useEdit)=>{
        const response=await fetch(base+'&edited='+(useEdit?'1':'0')+'&v='+meta.sai,{signal:s.controller.signal});
        if(!response.ok)throw Error('书页图像读取失败');
        const objectUrl=URL.createObjectURL(await response.blob());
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
    const [img,text,ink,hit]=node.children;
    const s={node,img,text,ink,hit,page:n,book:state.book.id,meta:null,pixels:0,imageSequence:0,controller:new AbortController()};
    mountedPages.set(n,s);bindInput(s);
    s.ready=(async()=>{
        const meta=await request('/api/page?id='+s.book+'&p='+n,{signal:s.controller.signal});
        if(s.controller.signal.aborted)return;
        node.style.setProperty('--page-ratio',meta.width+' / '+meta.height);
        await loadImage(s,meta,desiredPixels(s));
        if(s.controller.signal.aborted)return;
        s.meta=meta;img.alt='第 '+(n+1)+' 页';ink.setAttribute('viewBox','0 0 '+meta.width+' '+meta.height);
        if(s===activeSurface)state.meta=meta;
        buildText(s);fitText(s);paintMode(s);autoRecognize(s);
    })().catch(e=>{
        if(s.controller.signal.aborted)return;
        say(e.message);const retry=button('重新载入第 '+(n+1)+' 页','pill',async()=>{const active=activeSurface===s;unmount(s);const fresh=mountPage(node);if(active)markActive(fresh);await fresh.ready});node.append(retry);
    });
    return s;
}
function updateSize(preview=false){
    if(!slots.length)return;
    const css=getComputedStyle(viewport);
    const available=viewport.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight);
    let base=Math.min(750,Math.max(100,available));
    if(inSpread())base=Math.min(base,Math.max(40,(available-12)/2));
    if(inSpread() || (preferences.layout==='single'&&preferences.wheelTurns)){
        const box=slots[0];
        const bottom=document.documentElement.dataset.toolDock==='float'?78:parseFloat(css.paddingBottom);
        const availableHeight=Math.max(110,viewport.clientHeight-parseFloat(css.paddingTop)-bottom);
        base=Math.min(base,availableHeight*Math.min(...(inSpread()?slots:[box]).map(node=>Number(node.dataset.ratio))));
    }
    viewport.style.setProperty('--paper-width',Math.round(base*state.zoom)+'px');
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
            const px=desiredPixels(s);
            if(px>s.pixels && px!==s.requestedPixels){
                s.requestedPixels=px;
                loadImage(s,s.meta,px).catch(e=>{if(!s.controller.signal.aborted)say(e.message)})
                    .finally(()=>{if(s.requestedPixels===px)s.requestedPixels=0});
            }
        }
    },170);
}
function resizePaper(){updateSize();scheduleWindow();scheduleQuality()}
new ResizeObserver(()=>{cancelAnimationFrame(sizeFrame);sizeFrame=requestAnimationFrame(resizePaper)}).observe(viewport);
// Binary search the reserved page rectangles. Large books only mount nearby text and ink layers.
function indexAt(y){
    let lo=0,hi=slots.length-1;
    while(lo<hi){const mid=(lo+hi)>>1;if(slots[mid].getBoundingClientRect().bottom<y)lo=mid+1;else hi=mid}
    return lo;
}
function visibleWindow(){
    scrollFrame=0;
    if(!slots.length||!$('#home').hidden)return;
    if(inSpread()){for(const node of slots)mountPage(node);return}
    const r=viewport.getBoundingClientRect();
    const selected=scrollTarget??Number(slots[indexAt(r.top+Math.min(160,r.height*.28))].dataset.page);
    const lo=indexAt(r.top-r.height*.8),hi=indexAt(r.bottom+r.height*.8);
    const keep=new Set();
    for(let i=lo;i<=hi;i++)keep.add(Number(slots[i].dataset.page));
    if(heldPointer!==null||draft||touches.size||selection||$('#dialog').open)keep.add(state.page);
    else{
        const node=preferences.layout==='single'?slots[0]:slots[selected];
        if(node)markActive(mountPage(node));
    }
    keep.add(state.page);
    for(const n of keep){const node=preferences.layout==='single'?slots[0]:slots[n];if(node)mountPage(node)}
    for(const s of mountedPages.values())if(!keep.has(s.page))unmount(s);
}
function scheduleWindow(){if(!scrollFrame)scrollFrame=requestAnimationFrame(visibleWindow)}
viewport.addEventListener('scroll',scheduleWindow,{passive:true});
viewport.addEventListener('pointerdown',e=>{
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
        let sizes=geometry.get(book.id);
        if(!sizes){const fetched=await request('/api/page-sizes?id='+book.id);if(token!==state.version)return;sizes=fetched;geometry.set(book.id,sizes)}
        if(token!==state.version)return;
        slots=flow?sizes.map((size,n)=>createSlot(n,size)):sizes.slice(first,first+(spread?2:1)).map((size,i)=>createSlot(first+i,size));
        viewport.classList.toggle('spread',spread);
        viewport.replaceChildren(...slots);layoutKey=key;viewport.classList.toggle('continuous',flow);updateSize();
    }else if(force&&mountedPages.has(page)){
        unmount(mountedPages.get(page));
    }
    clearSelection();draft=null;heldPointer=null;touches.clear();scrollTarget=page;
    const node=flow?slots[page]:slots[page-first];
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
function changeZoom(value,clientX,clientY){
    if(!slots.length)return;
    const next=Math.max(.5,Math.min(3,value));
    if(next===state.zoom)return;
    const v=viewport.getBoundingClientRect();
    const x=Math.max(v.left,Math.min(v.right,clientX??(v.left+v.width*.5)));
    const y=Math.max(v.top,Math.min(v.bottom,clientY??(v.top+v.height*.45)));
    const node=(inSpread()?slots.find(s=>x<=s.getBoundingClientRect().right)||slots.at(-1):slots[indexAt(y)]),before=node.getBoundingClientRect();
    const fx=(x-before.left)/before.width,fy=(y-before.top)/before.height;
    state.zoom=next;updateSize(true);
    const after=node.getBoundingClientRect();
    viewport.scrollLeft+=after.left+after.width*fx-x;
    viewport.scrollTop+=after.top+after.height*fy-y;
    scheduleWindow();scheduleQuality();
}
function queueZoom(value,x,y){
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
        if(draft?.type==='touch'){draft=null;renderMarks()}
        touches.clear();clearSelection();
    }else queueZoom(pinch.zoom*pair.distance/pinch.distance,pair.x,pair.y);
}
for(const type of ['touchstart','touchmove','touchend','touchcancel'])
    viewport.addEventListener(type,touchZoom,{passive:false,capture:true});
let wheelAmount=0,lastWheel=0,lastTurn=0;
window.addEventListener('wheel',e=>{
    if(e.ctrlKey){
        e.preventDefault();
        if(!$('#home').hidden||$('#dialog').open||!slots.length||!e.deltaY)return;
        const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?viewport.clientHeight:1);
        queueZoom((requestedZoom?.value??state.zoom)*Math.exp(-Math.max(-240,Math.min(240,delta))*.0018),e.clientX,e.clientY);
        return;
    }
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

