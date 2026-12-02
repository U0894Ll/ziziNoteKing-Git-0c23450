'use strict';

function autoRecognize(s){
    if(!s||s!==activeSurface||!s.meta?.needsOcr||!preferences.autoOcr||s.ocrTrial||!$('#home').hidden)return;
    s.ocrTrial=true;
    recognizeSurface(s).catch(e=>{if(!s.controller.signal.aborted){s.ocrError=e.message;$('#ocrOpen').title=e.message}});
}
function recognizeSurface(s){
    if(s.ocrRequest)return s.ocrRequest;
    const control=$('#ocrOpen');
    if(s===activeSurface)control.title='正在本机识别第 '+(s.page+1)+' 页';
    s.ocrRequest=(async()=>{
        const result=await post('ocr-page',{book:s.book,page:s.page});
        if(s.controller.signal.aborted||mountedPages.get(s.page)!==s)return;
        if(result.lines!==null)s.meta.lines=result.lines;
        s.meta.needsOcr=false;s.meta.recognized=result.lines!==null;s.ocrError='';
        buildText(s);fitText(s);paintMode(s);
        if(s===activeSurface){state.meta=s.meta;control.title='本页可选字、划重点；打开全文搜索'}
    })().finally(()=>{s.ocrRequest=null});
    return s.ocrRequest;
}
function recognitionDialog(){
    const book=state.book;if(!book||book.ext!=='.pdf'||!$('#home').hidden)return;
    const surface=activeSurface,page=state.page;
    const body=dialog('OCR 与全文搜索');
    const box=el('div','ocrPanel');body.append(box);
    const live=()=>box.isConnected&&$('#dialog').open&&state.book?.id===book.id;
    const text=el('textarea','field ocrText');text.readOnly=true;text.setAttribute('aria-label','本页文字');
    const pageLabel=el('strong','','第 '+(page+1)+' 页');
    const recognize=button('识别本页','pill',async()=>{await current(true)});
    const pageRow=el('div','ocrRow');pageRow.append(pageLabel,recognize);box.append(pageRow,text);
    async function current(run){
        if(!surface)return;
        await surface.ready;if(!live()||!surface.meta)return;
        if((run&&surface.meta.needsOcr)||surface.ocrRequest){
            recognize.disabled=true;text.placeholder='正在本机识别…';
            try{await (surface.ocrRequest||recognizeSurface(surface))}
            catch(e){text.placeholder=e.message;recognize.disabled=false;return}
        }
        if(!live())return;
        text.value=surface.meta.lines.map(line=>line.map(c=>c[0]).join('')).join('\n');
        recognize.disabled=!surface.meta.needsOcr;
        text.placeholder=surface.ocrError||(surface.meta.needsOcr?'可手动识别本页':'本页未识别出文字');
    }
    const status=el('span','muted'),jobButton=button('整本识别','pill',async()=>{
        jobButton.disabled=true;
        try{await post('ocr-job',{book:book.id,op:running?'stop':'start'});await poll()}
        finally{if(live()&&running)jobButton.disabled=false}
    });
    const jobRow=el('div','ocrRow');jobRow.append(status,jobButton);box.append(jobRow);
    const input=el('input','field');input.type='search';input.placeholder='搜索已建立索引的文字';input.setAttribute('aria-label','搜索书内文字');
    const results=el('div','ocrHits');box.append(input,results);
    let running=false,done=-1,seq=0,timer,searchTimer;
    async function search(){
        const token=++seq,q=input.value.trim();results.replaceChildren();if(!q)return;
        const hits=await request('/api/book-search?id='+book.id+'&q='+encodeURIComponent(q));
        if(!live()||token!==seq)return;
        if(!hits.length){results.append(el('p','muted','已索引页中没有找到。'));return}
        for(const hit of hits)results.append(listRow(hit.snippet,hit.page+1,async()=>{closeDialog();await jump(hit.page)}));
    }
    input.oninput=()=>{++seq;clearTimeout(searchTimer);searchTimer=setTimeout(action(search),160)};
    async function poll(){
        clearTimeout(timer);
        if(!live())return;
        const info=await request('/api/ocr-status?id='+book.id);if(!live())return;
        running=info.running;status.textContent='已索引 '+info.done+' / '+info.total+' 页'+(info.error?' · '+info.error:'');
        jobButton.textContent=running?'暂停识别':info.done===info.total?'索引已完成':info.done?'继续整本识别':'整本识别';
        jobButton.disabled=!running&&info.done===info.total;
        if(done!==info.done){done=info.done;if(input.value.trim())await search()}
        if(live())timer=setTimeout(action(poll),running?850:2400);
    }
    current(false).catch(e=>say(e.message));action(poll)();input.focus();
}
$('#ocrOpen').onclick=recognitionDialog;
document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'&&!$('#dialog').open&&$('#home').hidden&&state.book?.ext==='.pdf'){
        e.preventDefault();recognitionDialog();
    }
});
