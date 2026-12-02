'use strict';

const groupColors=['#8274ae','#679483','#bd846c','#6892b5','#b27393','#9f914c'];

async function reloadShelfExtras(){
    const epoch=++homeEpoch;
    if(!$('#home').hidden){await refreshHome(epoch);return}
    shelf=await request('/api/shelf');
}
function drawGroups(groups){
    const bar=$('#customGroups');bar.replaceChildren();
    for(const item of $$('[data-format]')){
        const active=item.dataset.format===format;
        item.classList.toggle('selected',active);item.setAttribute('aria-pressed',String(active));
    }
    for(const g of groups){
        const active=format==='group:'+g.id;
        const chip=button(g.name,'groupChip'+(active?' selected':''),()=>{format='group:'+g.id;drawShelf()});
        chip.style.setProperty('--group-color',g.color);chip.title=g.name+' · 右键编辑分组';
        chip.setAttribute('aria-pressed',String(active));
        chip.dataset.shelfGroup=g.id;
        bar.append(chip);
        if(active){
            const edit=button('⋯','groupEdit',()=>groupDialog(g));
            edit.title='编辑分组';edit.setAttribute('aria-label','编辑分组 '+g.name);bar.append(edit);
        }
    }
    const add=button('+','newGroup',()=>groupDialog());add.title='添加新组';add.setAttribute('aria-label','添加新组');bar.append(add);
}
function groupDialog(group,after){
    const body=dialog(group?'编辑分组':'添加新组');
    const name=el('input','field');name.maxLength=40;name.value=group?.name||'';name.placeholder='例如：高数复习';
    name.id='groupName';const label=el('label','','分组名称');label.htmlFor=name.id;
    body.append(label,name);
    const picker=el('input');picker.type='color';picker.value=group?.color||groupColors[(shelf.groups||[]).length%groupColors.length];
    picker.setAttribute('aria-label','自定义分组颜色');
    const palette=el('div','groupPalette');
    for(const color of groupColors){
        const colorButton=button('','colorDot',()=>{picker.value=color;sync()});
        colorButton.style.backgroundColor=color;colorButton.dataset.color=color;colorButton.setAttribute('aria-label','组颜色 '+color);palette.append(colorButton);
    }
    function sync(){for(const b of palette.querySelectorAll('[data-color]'))b.classList.toggle('current',b.dataset.color===picker.value)}
    picker.oninput=sync;palette.append(picker);sync();body.append(el('label','','分组颜色'),palette);
    const actions=el('div','actions dialogActions');
    if(group)actions.append(button('删除分组','quiet',()=>{
        const b=dialog('删除“'+group.name+'”？');b.append(el('p','','书籍仍保留在「全部」和其他分组里。'));
        const row=el('div','actions dialogActions');row.append(button('取消','quiet',()=>groupDialog(group)),button('删除分组','primary',async()=>{
            await post('groups',{op:'delete',id:group.id});closeDialog();await reloadShelfExtras();
        }));b.append(row);
    }));
    const save=button('保存','primary',async()=>{
        if(!name.value.trim()){name.focus();return}
        const id=await post('groups',{op:group?'edit':'create',id:group?.id,name:name.value,color:picker.value});
        if(!after)format='group:'+id;
        closeDialog();await reloadShelfExtras();if(after)after(id);
    });
    actions.append(button('取消','quiet',()=>{closeDialog();if(after)after(null)}),save);body.append(actions);
    name.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)save.click()};name.focus();
}
function groupableBook(card,book){
    const wrap=el('div','tileWrap');wrap.dataset.shelfBook=book.id;
    const more=button('⋯','bookGroupButton',()=>bookGroups(book));more.title='书籍选项';more.setAttribute('aria-label','书籍选项：'+book.title);
    wrap.append(card,more);return wrap;
}
function bookGroups(book,selection){
    const body=dialog('书籍选项'),groups=shelf.groups||[];
    const original=new Set(groups.filter(g=>g.books.includes(book.id)).map(g=>g.id));
    const chosen=selection||new Set(original);
    const head=el('div','bookOptionHead'),thumb=el('img');thumb.src=coverURL(book.id);thumb.alt='';
    const details=el('div'),options=el('div','bookActions');
    const back=()=>bookGroups(book,chosen);
    options.append(button('更换封面','pill',()=>coverDialog(book,back)),button('书籍简介','pill',()=>descriptionDialog(book,back)));
    details.append(el('strong','',book.title),options);
    head.append(thumb,details);body.append(head,el('h3','optionHeading','分组'));const list=el('div','membershipList');body.append(list);
    for(const g of groups){list.append(toggleRow(g.name,chosen.has(g.id),on=>{if(on)chosen.add(g.id);else chosen.delete(g.id)}))}
    body.append(button('＋ 新建分组','pill',()=>groupDialog(null,id=>{if(id)chosen.add(id);bookGroups(book,chosen)})));
    const actions=el('div','actions dialogActions');
    actions.append(button('从书架删除','quiet removeBook',()=>removeBookDialog(book,back)),button('取消','quiet',closeDialog),button('保存分组','primary',async()=>{
        await post('groups',{op:'members',book:book.id,add:[...chosen].filter(id=>!original.has(id)),remove:[...original].filter(id=>!chosen.has(id))});
        closeDialog();await reloadShelfExtras();say('已保存分组');
    }));body.append(actions);
}
function descriptionDialog(book, back){
    const body=dialog('书籍简介'),input=el('textarea','field');
    input.setAttribute('aria-label','书籍简介');
    input.placeholder='写下这本书的简介或自己的备注…';
    input.value=book.description||'';input.rows=6;
    const actions=el('div','actions dialogActions');
    const save=button('保存简介','primary',async()=>{
        save.disabled=true;
        try{
            const description=input.value;
            await post('shelf-book',{book:book.id,op:'description',description});
            book.description=description;
            await reloadShelfExtras();
            if(input.isConnected && $('#dialog').open)back();
            say('简介已保存');
        }finally{save.disabled=false}
    });
    input.onkeydown=e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();save.click()}};
    actions.append(button('取消','quiet',back),save);
    body.append(el('strong','',book.title),input,actions);input.focus();
}
function removeBookDialog(book,back){
    const body=dialog('从书架删除？');
    body.append(el('p','','《'+book.title+'》将从书架移除。原文件和笔记会保留，重新打开原书即可恢复。'));
    const actions=el('div','actions dialogActions');
    const remove=button('确认移除','primary',async()=>{
        remove.disabled=true;
        try{await post('shelf-book',{book:book.id,op:'remove'});closeDialog();await reloadShelfExtras();say('已从书架移除')}
        finally{remove.disabled=false}
    });
    actions.append(button('取消','quiet',back),remove);body.append(actions);
}
function wallpaperUrl(w){return '/api/wallpaper?v='+encodeURIComponent(w.revision)}
function applyWallpaper(w){
    const layer=$('.shelfBackdrop');layer.style.backgroundImage=w?'url("'+wallpaperUrl(w)+'")':'none';
    layer.style.opacity=(w?.opacity??0)/100;$('#home').classList.toggle('hasWallpaper',!!w&&w.opacity>0);
}
function wallpaperDialog(returnTo=null){
    const existing=shelf?.wallpaper;
    let chosen=null,removed=false,previewUrl='';
    const body=dialog('书架背景'),preview=el('div','wallPreview'),art=el('div','previewArt');
    preview.append(art,el('strong','','我的书架'));body.append(preview);
    const file=el('input');file.type='file';file.accept='image/jpeg,image/png,image/webp,image/bmp';file.hidden=true;
    const actions=el('div','options');actions.append(button('选择本地图片…','pill',()=>file.click()));
    const remove=button('移除背景','quiet',()=>{chosen=null;removed=true;file.value='';update()});actions.append(remove);
    body.append(file,actions);
    const row=el('label','opacityControl');const caption=el('span'),slider=el('input');
    slider.type='range';slider.min=0;slider.max=100;slider.value=existing?.opacity??24;
    slider.setAttribute('aria-label','背景不透明度');row.append(caption,slider);body.append(row);
    function clean(){if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=''}
    function update(){
        const src=chosen?previewUrl:(!removed&&existing?wallpaperUrl(existing):'');
        art.style.backgroundImage=src?'url("'+src+'")':'none';art.style.opacity=Number(slider.value)/100;
        remove.disabled=!src;slider.disabled=!src;caption.textContent='背景不透明度　'+slider.value+'%';
    }
    file.onchange=()=>{const f=file.files[0];if(!f)return;if(f.size>32*1024*1024){say('请选择小于 32 MB 的图片');return}
        clean();chosen=f;previewUrl=URL.createObjectURL(f);removed=false;update()};
    slider.oninput=update;update();
    const dlg=$('#dialog');dlg.addEventListener('close',clean,{once:true});
    function finish(){clean();if(returnTo){dlg.removeEventListener('close',clean);returnTo()}else closeDialog()}
    const last=el('div','actions dialogActions');
    const save=button('保存背景','primary',async()=>{
        const op=chosen?'image':removed?'remove':'opacity';save.disabled=true;
        try{
            await request('/api/wallpaper?op='+op+'&opacity='+slider.value,{method:'POST',body:chosen||new Uint8Array(0)});
            await reloadShelfExtras();finish();say('书架背景已保存');
        }finally{save.disabled=false}
    });
    last.append(button('取消','quiet',finish),save);body.append(last);
}
new ResizeObserver(entries=>{
    const height=entries[0].contentRect.height;
    if(height>0)$('#home').style.setProperty('--home-height',height+'px');
}).observe($('#home'));
