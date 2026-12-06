'use strict';

// The ink or note layer can cover the actual text. Keep a geometric fallback for those hits.
function penTextRows(surface) {
    const rows=new Map();
    for(const span of surface.text.children){
        const line=Number(span.dataset.line);
        const [text,left,top,right,bottom]=surface.meta.lines[line][Number(span.dataset.col)];
        if(!span.firstChild || !text.length)continue;
        let row=rows.get(line);
        if(!row){
            row={left,top,right,bottom,cells:[]};
            rows.set(line,row);
        }
        row.left=Math.min(row.left,left);row.right=Math.max(row.right,right);
        row.top=Math.min(row.top,top);row.bottom=Math.max(row.bottom,bottom);
        row.cells.push({node:span.firstChild,left,right,top,bottom});
    }
    return [...rows.values()];
}

function penTextCaret(event,surface,rows){
    const px=event.clientX, py=event.clientY;
    const native=document.caretRangeFromPoint?.(px,py);
    if(native?.startContainer.nodeType===Node.TEXT_NODE && surface.text.contains(native.startContainer)){
        const node=native.startContainer, box=node.parentElement.getBoundingClientRect();
        if(px>=box.left && px<=box.right && py>=box.top && py<=box.bottom)
            return {node,offset:native.startOffset,onText:true};
    }
    const box=surface.node.getBoundingClientRect();
    const x=(px-box.left)/box.width, y=(py-box.top)/box.height;
    let row=null, bestY=Infinity, bestX=Infinity;
    for(const candidate of rows){
        const dy=Math.max(candidate.top-y,y-candidate.bottom,0);
        const dx=Math.max(candidate.left-x,x-candidate.right,0);
        if(dy<bestY || (dy===bestY && dx<bestX)){
            row=candidate;bestY=dy;bestX=dx;
        }
    }
    if(!row)return null;
    let cell=row.cells[0], distance=Infinity;
    for(const candidate of row.cells){
        const dx=Math.max(candidate.left-x,x-candidate.right,0)*box.width;
        const dy=Math.max(candidate.top-y,y-candidate.bottom,0)*box.height;
        const d=dx*dx+dy*dy;
        if(d<distance){cell=candidate;distance=d;if(d===0)break}
    }
    const fraction=Math.max(0,Math.min(1,(x-cell.left)/(cell.right-cell.left)));
    const chars=Array.from(cell.node.data);
    const offset=chars.slice(0,Math.round(fraction*chars.length)).join('').length;
    return {node:cell.node,offset,onText:distance===0};
}

function penTextRange(stroke,surface){
    const {anchor,focus}=stroke;
    if(!anchor || !focus || !surface.text.contains(anchor.node) || !surface.text.contains(focus.node))return null;
    const range=document.createRange();
    range.setStart(anchor.node,anchor.offset);
    range.collapse(true);
    if(range.comparePoint(focus.node,focus.offset)<0)range.setStart(focus.node,focus.offset);
    else range.setEnd(focus.node,focus.offset);
    if(range.collapsed){
        if(stroke.moved || !anchor.onText)return null;
        range.selectNodeContents(anchor.node);
    }
    return rangeOnPage(range,surface);
}

let activeTextPen=null;

function bindPenHighlight(surface){
    const node=surface.node;
    const signal=surface.controller.signal;
    const capture={capture:true,signal};
    let stroke=null, preview=null, frame=0, suppressClick=false;
    let indexedText=null, rows=[];
    function enabled(event){
        const stylus=event.pointerType==='pen' || (event.pointerType==='mouse' && preferences.tabletMouse);
        return stylus && !event.target.closest?.('.epubRef') && state.mode==='highlight' && preferences.penSnap && !handActive() && surface.meta?.lines.some(row=>row.length);
    }
    function update(event){
        if(!stroke.moved && Math.hypot(event.clientX-stroke.startX,event.clientY-stroke.startY)>5){
            stroke.moved=true;
            stroke.tapped=null;
        }
        stroke.point={clientX:event.clientX,clientY:event.clientY};
    }
    function previewRange(){
        frame=0;
        if(!stroke)return;
        if(stroke.moved && stroke.point){
            const view=viewport.getBoundingClientRect(),paper=node.getBoundingClientRect();
            const y=stroke.point.clientY;
            let shift=0;
            if(y>view.bottom-30 && paper.bottom>view.bottom+1)
                shift=Math.min(12,paper.bottom-view.bottom,Math.ceil((y-view.bottom+30)/3));
            else if(y<view.top+30 && paper.top<view.top-1)
                shift=-Math.min(12,view.top-paper.top,Math.ceil((view.top+30-y)/3));
            if(shift){
                const before=viewport.scrollTop;
                viewport.scrollTop+=shift;
                if(viewport.scrollTop!==before)frame=requestAnimationFrame(previewRange);
            }
        }
        if(stroke.point)stroke.focus=penTextCaret(stroke.point,surface,rows);
        const data=penTextRange(stroke,surface);
        if(data)preview.replaceChildren(highlightShape(data.rects,1,1,stroke.color));
        else preview.replaceChildren();
    }
    function clear(){
        if(activeTextPen===stroke)activeTextPen=null;
        stroke=null;
        cancelAnimationFrame(frame);frame=0;
        preview?.remove();preview=null;
    }
    node.addEventListener('pointerover',event=>{
        if(!stroke)node.classList.toggle('penContact',!!enabled(event));
    },capture);
    node.addEventListener('pointerout',event=>{
        if(!stroke&&!node.contains(event.relatedTarget))node.classList.remove('penContact');
    },capture);
    node.addEventListener('pointerdown',event=>{
        if(stroke)return;
        suppressClick=false;
        if(event.button!==0||!enabled(event)||draft)return;
        event.preventDefault();event.stopPropagation();
        touches.clear();lastPenContact=performance.now();clearSelection();
        node.classList.add('penContact');
        if(indexedText!==surface.text.firstElementChild){
            indexedText=surface.text.firstElementChild;
            rows=penTextRows(surface);
        }
        const anchor=penTextCaret(event,surface,rows);
        if(!anchor)return;
        stroke={id:event.pointerId,book:state.book,color:brush.highlight.color,anchor,focus:anchor,
            moved:false,startX:event.clientX,startY:event.clientY};
        if(isEpubBook())stroke.tapped=atPoint(pos(event,node.getBoundingClientRect()),surface);
        activeTextPen=stroke;
        preview=svg('svg',{'aria-hidden':'true',class:'selectionPreview penPreview',viewBox:'0 0 1 1',preserveAspectRatio:'none'});
        node.append(preview);node.setPointerCapture(event.pointerId);previewRange();
    },capture);
    node.addEventListener('pointermove',event=>{
        if(stroke?.id!==event.pointerId)return;
        event.preventDefault();event.stopPropagation();lastPenContact=performance.now();update(event);
        if(!frame)frame=requestAnimationFrame(previewRange);
    },capture);
    node.addEventListener('pointerup',event=>{
        if(stroke?.id!==event.pointerId)return;
        event.preventDefault();event.stopPropagation();update(event);
        stroke.focus=penTextCaret(event,surface,rows);
        const data=penTextRange(stroke,surface),book=stroke.book,color=stroke.color,tapped=stroke.tapped;
        clear();suppressClick=true;
        if(heldPointer===event.pointerId)heldPointer=null;
        if(tapped && book===state.book){noteDialog(tapped.id);return}
        if(data && book===state.book && state.mode==='highlight')
            action(()=>commitHighlight({...data,page:surface.page,color}))();
    },capture);
    for(const type of ['pointercancel','lostpointercapture'])node.addEventListener(type,event=>{
        if(stroke?.id===event.pointerId){clear();if(heldPointer===event.pointerId)heldPointer=null}
    },{signal});
    node.addEventListener('click',event=>{
        if(suppressClick){suppressClick=false;event.preventDefault();event.stopPropagation()}
    },capture);
    signal.addEventListener('abort',()=>{clear();node.classList.remove('penContact')},{once:true});
}
