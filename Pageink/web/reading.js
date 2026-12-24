'use strict';

function applyToolDock(){
    const root=document.documentElement;
    const position=['left','right','bottom','float'].includes(preferences.toolDock)?preferences.toolDock:'right';
    if(root.dataset.toolDock===position)return;
    const node=!$('#layout').hidden&&activeSurface?.node;
    const before=node?.getBoundingClientRect?.();
    const relative=before?(viewport.getBoundingClientRect().top-before.top)/before.height:0;
    root.dataset.toolDock=position;
    if(before&&before.height){
        resizePaper();
        const after=node.getBoundingClientRect();
        viewport.scrollTop+=after.top+relative*after.height-viewport.getBoundingClientRect().top;
    }
}
$('#readerOpen').onclick=()=>{$('#readerMenu').hidePopover();$('#file').click()};
$('#readerSites').onclick=()=>{$('#readerMenu').hidePopover();$('#sitesOpen').click()};

const clockNames={alarm:'闹钟',countdown:'倒计时'};
let timers={},clockTab='alarm',clockVersion=0,clockBusy=false,lastCheck=0;
let drawnClock='',noticeKey='';
const clockNotice=$('#clockNotice');
function nextAlarm(value){
    if(!/^\d\d:\d\d$/.test(value))return null;
    const [h,m]=value.split(':').map(Number);
    if(h>23||m>59)return null;
    const now=new Date(),date=new Date(now);
    date.setHours(h,m,0,0);
    if(date<=now){date.setDate(date.getDate()+1);date.setHours(h,m,0,0)}
    return date;
}
const digits=n=>String(n).padStart(2,'0');
function wallTime(time){
    const d=new Date(time);return digits(d.getHours())+':'+digits(d.getMinutes());
}
function dayTime(time){
    const d=new Date(time),now=new Date(),tomorrow=new Date();tomorrow.setDate(now.getDate()+1);
    const day=d.toDateString()===now.toDateString()?'今天':d.toDateString()===tomorrow.toDateString()?'明天':d.toLocaleDateString();
    return day+' '+wallTime(time);
}
function remaining(time){
    const secs=Math.ceil(Math.max(0,time)/1000);
    return [Math.floor(secs/3600),Math.floor(secs/60)%60,secs%60].map(digits).join(':');
}
function readingClockDialog(){
    const body=dialog('阅读时钟'),tabs=el('div','clockTabs segmentRow'),pane=el('div','clockPanel');pane.id='clockPanel';
    for(const [kind,name] of Object.entries(clockNames)){
        const tab=button(name,'segment',()=>{clockTab=kind;paintClock()});tab.dataset.clockTab=kind;tabs.append(tab);
    }
    followMark(tabs,'.chosen');
    body.append(tabs,pane);drawnClock='';paintClock();refreshClock();
}
async function clockCommand(body){
    if(clockBusy)return;
    ++clockVersion;clockBusy=true;
    try{timers=await post('clock',body);paintClock()}
    catch(e){say(e.message)}
    finally{clockBusy=false;refreshClock()}
}
async function refreshClock(){
    if(clockBusy)return;
    const version=++clockVersion;lastCheck=Date.now();
    try{
        const data=await request('/api/clock');
        if(version===clockVersion){timers=data;paintClock()}
    }catch(e){if($('#clockPanel')&&$('#dialog').open)say(e.message)}
}
function clockStatus(t){
    if(t.phase==='ringing')return t.kind==='alarm'?'闹钟时间到了':'倒计时结束';
    if(t.kind==='alarm')return dayTime(t.due);
    return remaining(t.phase==='paused'?t.remaining:t.due-Date.now());
}
function drawClockForm(panel,kind){
    const actions=el('div','actions dialogActions');
    if(kind==='alarm'){
        const input=el('input','field');input.type='time';input.id='alarmTime';
        input.value=wallTime(Date.now()+30*60000);
        const label=el('label','','响铃时间');label.htmlFor=input.id;
        const hint=el('p','muted');
        const update=()=>{const target=nextAlarm(input.value);hint.textContent=target?dayTime(+target)+' 提醒一次':''};
        input.oninput=update;update();
        actions.append(button('设置闹钟','primary',()=>{
            const date=nextAlarm(input.value);if(!date){input.focus();return}
            return clockCommand({kind,op:'start',due:+date});
        }));panel.append(label,input,hint,actions);
    }else{
        const fields=el('div','durationFields');
        const parts=[['小时',24,0],['分钟',59,25],['秒',59,0]].map(([name,max,initial])=>{
            const label=el('label','',name),input=el('input','field');
            input.type='number';input.min=0;input.max=max;input.step=1;input.value=initial;
            label.append(input);fields.append(label);return input;
        });
        actions.append(button('开始倒计时','primary',()=>{
            const invalid=parts.find(p=>!p.validity.valid);
            if(invalid){invalid.reportValidity();return}
            const [h,m,s]=parts.map(p=>Number(p.value)),total=h*3600+m*60+s;
            if(total<1||total>86400){say('请输入 1 秒至 24 小时的时长');return}
            return clockCommand({kind,op:'start',seconds:total});
        }));panel.append(fields,actions);
    }
}
function drawActiveClock(panel,t){
    const label=t.phase==='ringing'?'提醒':t.kind==='alarm'?'下次响铃':t.phase==='paused'?'已暂停':'剩余时间';
    const display=el('div','clockTime',clockStatus(t));display.id='clockTime';
    const actions=el('div','actions dialogActions'),change=op=>clockCommand({kind:t.kind,id:t.id,op});
    if(t.phase==='ringing'){
        actions.append(button('知道了','primary',()=>change('ack')));
    }else{
        actions.append(button(t.kind==='alarm'?'取消闹钟':'取消倒计时','quiet',()=>change('cancel')));
        if(t.kind==='countdown'){
            const paused=t.phase==='paused';actions.append(button(paused?'继续':'暂停','primary',()=>change(paused?'resume':'pause')));
        }
    }
    panel.append(el('p','muted',label),display,actions);
}
function paintNotice(){
    const due=Object.values(timers).filter(t=>t.phase==='ringing');
    const key=due.map(t=>t.id).join(',');
    if(key!==noticeKey){
        noticeKey=key;clockNotice.replaceChildren();
        for(const t of due){
            const row=el('div','ringRow');row.insertAdjacentHTML('afterbegin',icon('clock'));
            row.append(el('strong','',t.kind==='alarm'?'闹钟响了 · '+wallTime(t.due):'倒计时结束'),
                button('知道了','pill',()=>clockCommand({kind:t.kind,id:t.id,op:'ack'})));clockNotice.append(row);
        }
    }
    const d=$('#dialog'),inClock=d.open&&!!$('#clockPanel')&&due.every(t=>t.kind===clockTab);
    clockNotice.hidden=!due.length||inClock;
    if(!clockNotice.hidden){
        if(d.open&&clockNotice.parentElement!==d)d.insertBefore(clockNotice,$('#dialogBody'));
        if(!d.open&&clockNotice.parentElement!==document.body)document.body.append(clockNotice);
    }
}
function paintClock(){
    const all=Object.values(timers);
    const tip=all.length?all.map(t=>clockNames[t.kind]+' '+clockStatus(t)).join(' · '):'阅读时钟';
    for(const b of [$('#clockOpen'),$('#homeClock')]){
        b.title=tip;b.classList.toggle('clockSet',!!all.length);
    }
    $('#homeClock').hidden=!all.length;
    const panel=$('#clockPanel');
    if(panel&&$('#dialog').open){
        const t=timers[clockTab],key=clockTab+':'+JSON.stringify(t||null);
        if(key!==drawnClock){
            drawnClock=key;panel.replaceChildren();
            for(const tab of $$('[data-clock-tab]')){
                const active=tab.dataset.clockTab===clockTab;tab.classList.toggle('chosen',active);tab.setAttribute('aria-pressed',String(active));
            }
            if(t)drawActiveClock(panel,t);else drawClockForm(panel,clockTab);
        }else if(t&&$('#clockTime'))$('#clockTime').textContent=clockStatus(t);
    }
    paintNotice();
}
function startClock(){
    refreshClock();
    setInterval(()=>{
        const now=Date.now();
        if(Object.keys(timers).length)paintClock();
        const expected=Object.values(timers).some(t=>t.phase==='running'&&t.due<=now);
        if(now-lastCheck>(expected?800:20000))refreshClock();
    },500);
    window.addEventListener('focus',refreshClock);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshClock()});
    new MutationObserver(paintNotice).observe($('#dialog'),{attributes:true,attributeFilter:['open']});
}
$('#clockOpen').onclick=readingClockDialog;$('#homeClock').onclick=readingClockDialog;
