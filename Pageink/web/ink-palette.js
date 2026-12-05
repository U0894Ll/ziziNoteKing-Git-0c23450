'use strict';

const penButton = $('#tools [data-mode=ink]');
const inkPanel = $('#inkPalette');
const penWidth = $('#inkWidth'), penNumber = $('#inkWidthNumber');
const penPressure = $('#inkPressure'), penColor = $('#inkColor');
const presetRow = $('#inkPresets'), presetForm = $('#inkPresetForm');
const stockPens = [
    {name:'细线笔', color:'#373042', size:1.5, pressure:false},
    {name:'书写笔', color:'#373042', size:3, pressure:true},
    {name:'红色批改笔', color:'#af435f', size:3.5, pressure:true}
];
let lastPenTap = -Infinity;

function fitInkPalette() {
    fitToolbarPopover(inkPanel, penButton);
}

function refreshPenControls() {
    const pen = brush.ink;
    penWidth.value = pen.size;
    penNumber.value = pen.size;
    penPressure.checked = pen.pressure;
    penColor.value = pen.color;
    for (const b of inkPanel.querySelectorAll('[data-ink-color]'))
        b.setAttribute('aria-pressed', String(b.dataset.inkColor === pen.color));
    for (const [i,b] of Array.from(presetRow.children).entries()) {
        const preset = i < stockPens.length ? stockPens[i] : pen.presets[i-stockPens.length];
        b.setAttribute('aria-pressed', String(['size','color','pressure'].every(k=>preset[k] === pen[k])));
    }
}
function applyPen(values) {
    Object.assign(brush.ink, values);
    refreshPenControls();
    saveBrush();
}

function drawPenPresets() {
    presetRow.replaceChildren();
    for (const preset of [...stockPens, ...brush.ink.presets]) {
        const b = button(preset.name, 'inkPreset', () => applyPen({
            size:preset.size, color:preset.color, pressure:preset.pressure
        }));
        b.style.setProperty('--preset-color', preset.color);
        b.title = preset.name + ' · ' + preset.size + ' · ' + (preset.pressure ? '压感开启' : '等宽');
        if (brush.ink.presets.includes(preset)) {
            const remove = () => {
                brush.ink.presets = brush.ink.presets.filter(item => item !== preset);
                drawPenPresets(); refreshPenControls(); saveBrush(); fitInkPalette();
                $('#addInkPreset').focus();
            };
            b.title += ' · 右键管理';
            b.oncontextmenu = event => {
                event.stopPropagation();
                showContext(event, [['删除预设', remove]]);
            };
        }
        presetRow.append(b);
    }
}

for (const [name,color] of [['墨黑','#373042'],['紫色','#554695'],['红色','#af435f'],['蓝色','#326a81'],['绿色','#41765e']]) {
    const swatch = button('', 'inkColorChip', () => applyPen({color}));
    swatch.setAttribute('aria-label',name);
    swatch.title = name;
    swatch.dataset.inkColor = color;
    swatch.style.setProperty('--preset-color',color);
    $('#inkSwatches').append(swatch);
}
penColor.oninput = () => applyPen({color:penColor.value});
penPressure.onchange = () => applyPen({pressure:penPressure.checked});
penWidth.oninput = () => applyPen({size:Number(penWidth.value)});
penNumber.oninput = () => {
    if (!penNumber.value || !penNumber.validity.valid) return;
    const size = Number(penNumber.value);
    brush.ink.size = size;
    penWidth.value = size;
    saveBrush();
};
penNumber.onchange = penNumber.onblur = refreshPenControls;
penNumber.onkeydown = e => { if (e.key === 'Enter') penNumber.blur() };

$('#addInkPreset').onclick = () => {
    presetForm.hidden = false;
    $('#inkPresetName').value = '';
    $('#inkPresetName').setCustomValidity('');
    fitInkPalette();
    $('#inkPresetName').focus();
};
presetForm.onsubmit = event => {
    event.preventDefault();
    const field = $('#inkPresetName'), name = field.value.trim();
    if (!name) {field.focus();return}
    if ([...stockPens,...brush.ink.presets].some(p => p.name === name)) {
        field.setCustomValidity('请换一个预设名称'); field.reportValidity(); return;
    }
    const {size,color,pressure} = brush.ink;
    brush.ink.presets.push({name,size,color,pressure});
    presetForm.hidden = true;
    drawPenPresets();refreshPenControls();saveBrush();fitInkPalette();
    presetRow.lastElementChild.focus();
};
$('#inkPresetName').oninput = e => e.target.setCustomValidity('');

function showInkPalette() {
    if (state.mode !== 'ink' || isEpubBook() || !preferences.penEnabled) return;
    presetForm.hidden = true;
    drawPenPresets();
    refreshPenControls();
    inkPanel.showPopover();
    penButton.setAttribute('aria-expanded','true');
    fitInkPalette();
    penWidth.focus({preventScroll:true});
}
function openPenOnRepeat(event) {
    if (state.mode !== 'ink') {lastPenTap = -Infinity;return false}
    const now = performance.now();
    const open = event.detail === 0 || event.detail === 2 || now - lastPenTap <= 480;
    lastPenTap = open ? -Infinity : now;
    if (open) showInkPalette();
    return true;
}
inkPanel.addEventListener('toggle', () => penButton.setAttribute('aria-expanded',String(inkPanel.matches(':popover-open'))));
inkPanel.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') {e.preventDefault(); inkPanel.hidePopover();penButton.focus({preventScroll:true})}
});
window.addEventListener('resize',fitInkPalette);
new ResizeObserver(fitInkPalette).observe(inkPanel);
