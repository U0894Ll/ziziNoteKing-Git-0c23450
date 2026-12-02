'use strict';

const shapeNames = {rectangle:'矩形', ellipse:'椭圆', arrow:'箭头'};
const textMarkNames = {underline:'下划线', strikeout:'删除线'};
const isShape = kind => Object.hasOwn(shapeNames, kind);
const isTextMark = kind => kind === 'highlight' || Object.hasOwn(textMarkNames, kind);
function inSpread() {
    return Boolean(preferences.pdfSpread && state.book?.ext === '.pdf');
}
function turnTarget(direction, page=state.page) {
    if (!inSpread()) return page + direction;
    return 2 * (Math.floor(page / 2) + direction);
}

function geometryShape(mark, meta) {
    const [x,y] = absolute(mark.points[0], meta);
    const [u,v] = absolute(mark.points.at(-1), meta);
    const width = mark.size * meta.width / 600;
    const attrs = {stroke:mark.color, 'stroke-width':width, fill:'none', 'stroke-linejoin':'round'};
    const left=Math.min(x,u), top=Math.min(y,v), w=Math.abs(u-x), h=Math.abs(v-y);
    if (mark.kind === 'rectangle') return svg('rect',{...attrs,x:left,y:top,width:w,height:h});
    if (mark.kind === 'ellipse') return svg('ellipse',{...attrs,cx:left+w/2,cy:top+h/2,rx:w/2,ry:h/2});
    const angle=Math.atan2(v-y,u-x), length=Math.min(Math.hypot(u-x,v-y)*0.5,Math.max(7,width*4));
    const wing = a => [u-length*Math.cos(a),v-length*Math.sin(a)].join(' ');
    return svg('path',{...attrs,d:'M'+x+' '+y+'L'+u+' '+v+'M'+wing(angle-.48)+'L'+u+' '+v+'L'+wing(angle+.48)});
}

function textLineShape(mark,meta) {
    const path=mark.rects.map(([x,y,u,v])=>{
        const at=mark.kind==='underline'?v:(y+v)/2;
        return 'M'+x*meta.width+' '+at*meta.height+'H'+u*meta.width;
    }).join(' ');
    return svg('path',{d:path,fill:'none',stroke:mark.color,'stroke-width':Math.max(.8,meta.width/500)});
}

function chooseShape() {
    const body=dialog('图形批注'), row=el('div','options');
    for (const [kind,name] of Object.entries(shapeNames)) {
        row.append(button(name,'pill'+(state.mode===kind?' chosen':''),()=>{
            closeDialog(); return chooseMode(kind);
        }));
    }
    body.append(row);
}

let thumbnailBook=null, thumbObserver=null, selectedThumb=null;
function resetThumbnails() {
    thumbObserver?.disconnect();
    thumbObserver=null; thumbnailBook=null; selectedThumb=null;
}
function renderThumbnails(holder) {
    if (thumbnailBook!==state.book) {
        resetThumbnails(); thumbnailBook=state.book;
        const bookId=state.book.id;
        const items=document.createDocumentFragment();
        thumbObserver=new IntersectionObserver(entries=>{
            for (const entry of entries) {
                if (!entry.isIntersecting || !entry.target.isConnected || thumbnailBook?.id!==bookId) continue;
                const img=entry.target.querySelector('img');
                img.src='/api/image?id='+encodeURIComponent(bookId)+'&p='+entry.target.dataset.thumb+'&thumbnail=1';
                thumbObserver.unobserve(entry.target);
            }
        },{root:holder,rootMargin:'140px'});
        for(let page=0;page<state.book.pages;page++) {
            const item=button('','thumb',()=>jump(page));
            item.dataset.thumb=page; item.setAttribute('aria-label','跳转到第 '+(page+1)+' 页');
            const img=el('img');img.alt='';img.decoding='async';
            item.append(img,el('span','',String(page+1)));items.append(item);
        }
        holder.replaceChildren(items);
        for(const item of holder.children) thumbObserver.observe(item);
    }
    const next=holder.children[state.page];
    if(next && next!==selectedThumb) {
        selectedThumb?.removeAttribute('aria-current');
        next.setAttribute('aria-current','page');selectedThumb=next;
        if(next.offsetTop<holder.scrollTop || next.offsetTop+next.offsetHeight>holder.scrollTop+holder.clientHeight)
            holder.scrollTop=next.offsetTop-(holder.clientHeight-next.offsetHeight)/2;
    }
}
