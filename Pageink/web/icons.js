const symbolPaths = {
github:'<path d="M8.5 21v-2.8c-2.7.7-3.4-1.1-4-2-.3-.5-.7-.8-1.2-1m12.2 5.8v-3.5c0-1-.3-1.7-.9-2.2 3.4-.4 5.5-2 5.5-5.8 0-1.2-.4-2.4-1.3-3.3.2-.9.2-2.1-.3-3.4-1.3 0-2.6.7-3.6 1.4a12 12 0 0 0-6.1 0C7.7 3.5 6.4 2.8 5 2.8c-.5 1.3-.5 2.5-.2 3.4a4.7 4.7 0 0 0-1.3 3.3c0 3.8 2.2 5.4 5.6 5.8-.5.5-.7 1.1-.7 2"/>',
shapes:'<rect x="3" y="3" width="11" height="11" rx="1"/><circle cx="15.5" cy="15.5" r="5.5"/>',
hand:'<path d="M8 13V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7c0 4-2.6 6.8-6.5 6.8-2.1 0-3.7-.9-5-2.5l-5-6a1.6 1.6 0 0 1 2.3-2.2L8 13z"/>',
maximize:'<rect x="4.5" y="4.5" width="15" height="15" rx="1"/>',
restore:'<path d="M8 5V3.5h12v12h-2"/><rect x="4" y="7.5" width="12.5" height="13" rx="1"/>',
clock:'<circle cx="12" cy="12" r="8.5"/><path d="M12 6.5V12l3.8 2.4"/>',
more:'<circle cx="5" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="19" cy="12" r="1" fill="currentColor"/>',
globe:'<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
photo:'<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8" cy="9" r="1.3"/><path d="m4 17 5-5 4 4 3-3 5 5"/>',
settings:'<path d="m9.5 3 .6-1h3.8l.6 2.1 1.6.9 2.1-.5 1.9 3.3-1.5 1.6v1.9l1.5 1.6-1.9 3.3-2.1-.5-1.6.9-.6 2.1h-3.8l-.6-2.1-1.6-.9-2.1.5-1.9-3.3 1.5-1.6V9.4L3.9 7.8l1.9-3.3 2.1.5 1.6-.9z" transform="translate(0 1)"/><circle cx="12" cy="11.5" r="3"/>',
folder:'<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
refresh:'<path d="M20 10a8 8 0 1 0-1 8M20 4v6h-6"/>',
logo:'<path d="M3 5c3.4-.6 6.2.1 9 2.5C14.8 5.1 17.6 4.4 21 5v14c-3.6-.5-6.1.2-9 2.2C9.1 19.2 6.6 18.5 3 19z"/><path d="M12 8v13M6 9c1.4 0 2.2.3 3.3 1"/>',
book:'<path d="M3 5.5q5-1.2 9 2 4-3.2 9-2v13q-5-1-9 2-4-3-9-2zM12 7.5v13"/>',
library:'<path d="M4 4h3v16H4z M10 4h3v16h-3z M16 5l3-1 3 15-3 1z"/>',
palette:'<path d="M12 3a9 9 0 1 0 0 18c2 0 2.4-1.5 1.9-2.7-.4-1.2.4-2.6 2.1-2.6h1.2A4 4 0 0 0 21 12a9 9 0 0 0-9-9z"/><path d="M7.5 11h.1M10 7.5h.1M15 7.8h.1M17.5 11h.1" stroke-width="2.8"/>',
plus:'<path d="M12 5v14M5 12h14"/>',minus:'<path d="M5 12h14"/>',panel:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
bookmark:'<path d="M7 4h10a1 1 0 0 1 1 1v16l-6-4-6 4V5a1 1 0 0 1 1-1z"/>',export:'<path d="M12 3v12m-4-4 4 4 4-4M4 15v5h16v-5"/>',
cursor:'<path d="m5 3 14 10-7 1.5L9 21z"/>',highlight:'<path d="m9 16-3-3 9-10 6 6-10 9-2-2zM6 13l-2 5 2 2 5-2M3 21h8"/>',
pen:'<path d="m4 20 5-1 12-12-5-5L4 15zM14 5l5 5M4 15l5 4"/>',eraser:'<path d="m3 14 10-11 8 7-9 10H9zM8 9l8 7M12 20h9"/>',
undo:'<path d="M4 11h10a6 6 0 0 1 0 12" transform="translate(0 -3)"/><path d="m8 4-4 4 4 4"/>',
redo:'<g transform="matrix(-1 0 0 1 24 0)"><path d="M4 11h10a6 6 0 0 1 0 12" transform="translate(0 -3)"/><path d="m8 4-4 4 4 4"/></g>',
external:'<path d="M7 17 18 6M8 6h10v10"/>',left:'<path d="m14 6-6 6 6 6"/>',right:'<path d="m9 6 6 6-6 6"/>',close:'<path d="m6 6 12 12M18 6 6 18"/>',note:'<path d="M4 4h16v11l-5 5H4zM15 20v-5h5M8 9h8M8 12h5"/>',list:'<path d="M4 6h2m3 0h11M4 12h2m3 0h11M4 18h2m3 0h11"/>',check:'<path d="m4 12 5 5L20 6"/>',lockX:'<path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/>',lockZoom:'<path d="M4 10V4h6m4 16h6v-6M4 4l6 6m4 4 6 6"/>',lockY:'<path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4"/>',lock:'<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'
};
function icon(name){return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+symbolPaths[name]+'</svg>'}
document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));

