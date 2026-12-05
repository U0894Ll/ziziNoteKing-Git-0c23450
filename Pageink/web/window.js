'use strict';

const desktopWindow = window.chrome?.webview;
function toggleReaderFullscreen(){
    if(desktopWindow)desktopWindow.postMessage('fullscreen');
}
if(desktopWindow){
    const header=$('.appbar'),controls=el('div','windowControls');
    controls.setAttribute('role','group');controls.setAttribute('aria-label','窗口');
    document.body.classList.add('desktopWindow');
    function caption(title,command,glyph){
        const control=button('','captionButton',async()=>{
            if(command==='close'){await pendingMarkWrites;await positionQueue}
            desktopWindow.postMessage(command);
        });
        control.title=title;control.setAttribute('aria-label',title);control.innerHTML=icon(glyph);
        controls.append(control);return control;
    }
    caption('最小化','minimize','minus');
    const maximize=caption('最大化','maximize','maximize');
    caption('关闭窗口','close','close').classList.add('closeWindow');
    header.append(controls);
    desktopWindow.addEventListener('message',e=>{
        if(e.data==='note-handwriting-fallback'){
            if(document.activeElement?.matches('#dialog textarea[aria-label="文字笔记"]')){
                navigator.virtualKeyboard?.show();
                say('若未弹出手写板，请在 Windows 触摸键盘中选择手写布局');
            }
            return;
        }
        const full=e.data==='fullscreen',large=e.data==='maximized';
        document.body.classList.toggle('nativeFullscreen',full);
        maximize.innerHTML=icon(large?'restore':'maximize');
        maximize.title=large?'还原窗口':'最大化';
        maximize.setAttribute('aria-label',maximize.title);
        const toggle=$('#fullWindow');
        if(toggle)toggle.textContent=full?'退出全屏':'进入全屏';
    });
    desktopWindow.postMessage('window-ready');
    let start=null;
    header.addEventListener('pointerdown',e=>{
        if(e.button!==0||e.target.closest('button,input')||e.pointerType!=='mouse')return;
        start={x:e.clientX,y:e.clientY};
    });
    header.addEventListener('pointermove',e=>{
        if(start && e.buttons===1 && Math.hypot(start.x-e.clientX,start.y-e.clientY)>4){
            start=null;desktopWindow.postMessage('drag');
        }
    });
    window.addEventListener('pointerup',()=>{start=null});
    header.addEventListener('dblclick',e=>{
        if(!e.target.closest('button,input'))desktopWindow.postMessage('maximize');
    });
    window.addEventListener('keydown',e=>{
        if(e.key==='F11'){e.preventDefault();if(!e.repeat)toggleReaderFullscreen()}
        if(e.key==='Escape'&&!$('#dialog').open&&!document.querySelector(':popover-open')&&document.body.classList.contains('nativeFullscreen')){
            e.preventDefault();desktopWindow.postMessage('leave-fullscreen');
        }
    },true);
}
