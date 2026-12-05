'use strict';

const seeds={iris:'#78629c',sage:'#527d69',rose:'#a46274'};
const darkMedia=matchMedia('(prefers-color-scheme: dark)');
const reduceMedia=matchMedia('(prefers-reduced-motion: reduce)');

function applyAppearance(){
    const root=document.documentElement;
    const dark=preferences.brightness==='dark'||(preferences.brightness==='system'&&darkMedia.matches);
    root.dataset.brightness=dark?'dark':'light';
    root.dataset.motion=(preferences.motion==='off'||(preferences.motion==='system'&&reduceMedia.matches))?'off':'on';
    root.dataset.density=preferences.shelfSize;
    const seed=/^#[0-9a-f]{6}$/i.test(preferences.customSeed)?preferences.customSeed:seeds[state.theme]||seeds.iris;
    const [r,g,b]=[1,3,5].map(i=>parseInt(seed.slice(i,i+2),16)/255);
    const hi=Math.max(r,g,b),lo=Math.min(r,g,b),range=hi-lo;
    const hue=range===0?0:((hi===r?(g-b)/range:hi===g?(b-r)/range+2:(r-g)/range+4)*60+360)%360;
    const chroma=range===0?0:Math.min(65,Math.max(20,range*125)),neutral=Math.min(chroma,12);
    const hsl=(s,l)=>'hsl('+hue+' '+s+'% '+l+'%)';
    const roles=dark?{
        bg:[neutral,9],surface:[neutral,12],side:[neutral,15],canvas:[neutral,8],line:[neutral,29],
        ink:[neutral,93],sub:[neutral,75],accent:[chroma,80],on:[chroma,19],deep:[chroma,86],tint:[chroma*.66,25],cover:[chroma,40]
    }:{
        bg:[neutral,97],surface:[neutral,99],side:[neutral,94],canvas:[neutral,91],line:[neutral,83],
        ink:[neutral,13],sub:[neutral,35],accent:[chroma,36],on:[0,100],deep:[chroma,24],tint:[chroma*.75,90],cover:[chroma,76]
    };
    for(const [name,[sat,light]] of Object.entries(roles))root.style.setProperty('--'+name,hsl(sat,light));
    root.style.colorScheme=dark?'dark':'light';
    document.querySelector('meta[name=theme-color]').content=hsl(...roles.surface);
}
darkMedia.addEventListener('change',applyAppearance);reduceMedia.addEventListener('change',applyAppearance);

function appearanceControls({home,appearance},prefs,theme,setPreset){
    function segmented(section,label,key,items){
        const group=el('div','appearanceGroup');group.append(el('label','',label));
        const row=el('div','segmentRow');row.setAttribute('role','group');row.setAttribute('aria-label',label);
        function sync(){for(const child of row.children){const on=child.dataset.value===prefs[key];child.classList.toggle('chosen',on);child.setAttribute('aria-pressed',String(on))}}
        for(const [value,name] of items){const option=button(name,'segment',()=>{prefs[key]=value;sync()});option.dataset.value=value;row.append(option)}
        sync();group.append(row);section.append(group);
    }
    segmented(appearance,'显示模式','brightness',[['system','跟随系统'],['light','浅色'],['dark','深色']]);
    const group=el('div','appearanceGroup'),palette=el('div','themePalette');
    group.append(el('label','','主题色'),palette);home.append(group);
    let selected=theme;
    function sync(){for(const b of palette.querySelectorAll('button')){const on=!prefs.customSeed&&selected===b.dataset.preset;b.classList.toggle('chosen',on);b.setAttribute('aria-pressed',String(on))}}
    const picker=el('input');picker.type='color';picker.value=prefs.customSeed||seeds[selected]||seeds.iris;picker.setAttribute('aria-label','自定义主题色');
    for(const [key,title] of [['iris','鸢尾紫'],['sage','鼠尾草'],['rose','雾玫瑰']]){
        const b=button(title,'seedChip',()=>{prefs.customSeed='';selected=key;setPreset(key);picker.value=seeds[key];sync()});
        b.dataset.preset=key;b.style.setProperty('--swatch',seeds[key]);palette.append(b);
    }
    const custom=el('label','customSeed');custom.append(picker,document.createTextNode('自选颜色'));palette.append(custom);
    picker.oninput=()=>{prefs.customSeed=picker.value;sync()};sync();
    segmented(home,'书架封面大小','shelfSize',[['compact','小'],['standard','标准'],['large','大']]);
    segmented(home,'过渡动画开关','motion',[['system','跟随系统'],['on','开启'],['off','关闭']]);
}

// Ignore paper-white margins and rank a small number of color bins by coverage and chroma.
function coverAccent(image){
    const canvas=document.createElement('canvas');canvas.width=canvas.height=40;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0,40,40);
    const bytes=ctx.getImageData(0,0,40,40).data,bins=new Map();let grey=0,count=0;
    for(let i=0;i<bytes.length;i+=4){
        const r=bytes[i],g=bytes[i+1],b=bytes[i+2],hi=Math.max(r,g,b),lo=Math.min(r,g,b);
        grey+=(r+g+b)/3;count++;
        if(hi-lo<15||hi<32||lo>233)continue;
        const key=(r>>5)*64+(g>>5)*8+(b>>5),bin=bins.get(key)||[0,0,0,0,0];
        bin[0]+=1+(hi-lo)/90;bin[1]+=r;bin[2]+=g;bin[3]+=b;bin[4]++;bins.set(key,bin);
    }
    const best=[...bins.values()].sort((a,b)=>b[0]-a[0])[0];
    if(!best||best[4]<5){const tone=Math.round(grey/count);return 'rgb('+[tone,tone,tone].join(',')+')'}
    return 'rgb('+best.slice(1,4).map(n=>Math.round(n/best[4])).join(',')+')';
}
function showFeatureCover(book){
    const img=$('#featureImage'),hero=$('#featured'),src=coverURL(book.id);
    hero.dataset.shelfBook=book.id;
    $('#featureCover').onclick=()=>coverDialog(book);
    if(img.getAttribute('src')===src)return;
    hero.style.removeProperty('--jacket-color');
    img.onload=()=>{if(img.getAttribute('src')===src&&img.naturalWidth)hero.style.setProperty('--jacket-color',coverAccent(img))};
    img.src=src;
}
function coverDialog(book,back){
    const body=dialog('更换封面'),preview=el('div','coverPreview'),img=el('img');
    img.src=coverURL(book.id);img.alt=book.title+'封面预览';preview.append(img);body.append(preview,el('p','coverTitle',book.title));
    let file=null,mode=null,temp='';
    const input=el('input');input.type='file';input.accept='image/png,image/jpeg,image/webp,image/bmp';input.hidden=true;
    const options=el('div','options');const pick=button('选择图片…','pill',()=>input.click());
    const reset=button('恢复原封面','quiet',()=>{release();file=null;mode='reset';img.src='/api/cover?id='+book.id+'&original=1';save.disabled=false;input.value=''});
    const dlg=$('#dialog');function release(){if(temp){URL.revokeObjectURL(temp);temp=''}}
    dlg.addEventListener('close',release,{once:true});
    function finish(){release();dlg.removeEventListener('close',release);if(back)back();else closeDialog()}
    input.onchange=()=>{const f=input.files[0];if(!f)return;if(f.size>32*1024*1024){say('请选择 32 MB 以内的图片');return}
        release();file=f;mode='image';temp=URL.createObjectURL(file);img.src=temp;save.disabled=false};
    const actions=el('div','dialogActions actions');const save=button('保存封面','primary',async()=>{
        if(!mode)return;save.disabled=true;
        try{
            await request('/api/custom-cover?id='+book.id+'&op='+mode,{method:'POST',body:file||new Uint8Array(0)});
            await reloadShelfExtras();finish();say(mode==='reset'?'已恢复原封面':'已更换封面');
        }finally{save.disabled=false}
    });
    save.disabled=true;options.append(pick,reset);actions.append(button('取消','quiet',finish),save);body.append(options,input,actions);
}

$('#sitesOpen').onclick=action(async()=>{
    if(state.linux){
        const body=dialog('网站'), row=el('div','options');
        for(const [name,href] of [['GitHub','https://github.com/'],['自定义网站',preferences.customSiteUrl]]){
            if(!href) continue;
            const link=el('a','pill',name);link.href=href;link.target='_blank';link.rel='noopener noreferrer';row.append(link);
        }
        body.append(row);return;
    }
    const control=$('#sitesOpen');control.disabled=true;
    try{await post('site-window',{brightness:document.documentElement.dataset.brightness,accent:preferences.customSeed||seeds[state.theme]||seeds.iris})}
    finally{control.disabled=false}
});
