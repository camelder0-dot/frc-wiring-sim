// App startup and toolbar.

import { store, on, loadSaved, undo, redo, changed, emptyState, newDiagram, openDiagram, deleteDiagram, listDiagrams } from './state.js';
import { initEditor, render, requestRender, fitView, zoomBy, exportPNG } from './editor.js';
import { initPalette, initInspector, renderInspector, renderProblems, toast, hint, focusName } from './ui.js';
import { runCheck } from './checker.js';
import { buildExample } from './example.js';
import { openGuide } from './guide.js';
import { encodeState, decodeState } from './share.js';
import { isPhoneLayout } from './dom.js';

const $ = (id) => document.getElementById(id);

// The example opens as its own diagram, so nothing you made gets replaced.
const loadExample = () => {
  newDiagram(buildExample());
  fitView();
  toast('Opened the example as a new diagram. Your other diagrams are under My diagrams.');
};

initEditor($('canvas'), {
  toast,
  hint,
  focusName,
  onZoom: (z) => { $('zoom-level').textContent = `${Math.round(z * 100)}%`; },
});
initPalette($('palette'));
initInspector($('inspector'));
hint(null);
$('btn-guide').addEventListener('click', () => openGuide());

function refreshChrome(force = false) {
  $('btn-undo').disabled = !store.undoStack.length;
  $('btn-redo').disabled = !store.redoStack.length;
  const nameEl = $('robot-name');
  if (force || document.activeElement !== nameEl) nameEl.value = store.state.name || '';
  $('btn-power').classList.toggle('on', store.powerOn);
  $('btn-power').setAttribute('aria-pressed', String(store.powerOn));
  $('btn-power-label').textContent = store.powerOn ? 'Power off' : 'Power on';
}

on((type, detail) => {
  if (type === 'dropped') {
    const bits = [detail.parts && `${detail.parts} part${detail.parts === 1 ? '' : 's'}`, detail.wires && `${detail.wires} wire${detail.wires === 1 ? '' : 's'}`].filter(Boolean);
    toast(`Couldn’t load ${bits.join(' and ')} from this diagram (made with a different version of the app).`);
    return;
  }
  if (type === 'change') {
    store.check = runCheck(store.state);
    renderProblems($('problems'), $('problem-badge'));
    refreshTabs();
  }
  const s = store.sel;
  $('tab-sel-dot').hidden = !(s.parts.size || s.wires.size || s.groups.size);
  if (!(type === 'change' && detail.source === 'inspector')) renderInspector({ onExample: loadExample });
  refreshChrome(type === 'change' && !!detail.reset);
  requestRender();
});

// ---------------------------------------------------------------- phone layout
//
// Below 1320px wide the file buttons live in the ☰ menu. Below 900px the parts
// list, details and wiring check also open one at a time under the canvas from
// the tab bar; body[data-sheet] names the open one. (See the @media rules in app.css.)

const topbar = document.querySelector('.topbar');
function setMenu(open) {
  topbar.classList.toggle('menu-open', open);
  $('btn-menu').setAttribute('aria-expanded', String(open));
  if (!open) closeMenu();
}
$('btn-menu').addEventListener('click', () => setMenu(!topbar.classList.contains('menu-open')));
// Any command in the menu closes it, except opening My diagrams (a list inside
// the menu) and the two-step delete in that list.
$('tb-more').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b && b.id !== 'btn-diagrams' && !b.classList.contains('dm-del') && topbar.classList.contains('menu-open')) setMenu(false);
});
document.addEventListener('pointerdown', (e) => { if (topbar.classList.contains('menu-open') && !topbar.contains(e.target)) setMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && topbar.classList.contains('menu-open')) setMenu(false); });

// Opening a panel resizes the canvas; shift the view so whatever was in the
// middle of the canvas stays in the middle. With `still`, the drawing instead
// stays exactly where it was on screen (used for full screen, where the canvas
// grows on every side).
function keepCentered(change, still = false) {
  const before = $('canvas').getBoundingClientRect();
  change();
  const after = $('canvas').getBoundingClientRect();
  if (still) {
    store.view.x += before.left - after.left;
    store.view.y += before.top - after.top;
  } else {
    store.view.x += (after.width - before.width) / 2;
    store.view.y += (after.height - before.height) / 2;
  }
  requestRender();
}

const tabs = [...document.querySelectorAll('.tabbar .tab')];
function setSheet(name) {
  keepCentered(() => {
    if (name) document.body.dataset.sheet = name; else delete document.body.dataset.sheet;
    for (const t of tabs) t.setAttribute('aria-pressed', String(t.dataset.sheet === name));
  });
}
// Tapping the open tab again closes its panel.
for (const t of tabs) t.addEventListener('click', () => setSheet(document.body.dataset.sheet === t.dataset.sheet ? null : t.dataset.sheet));

// Adding a part or jumping to a problem should show the canvas, so close the
// panel first. This runs in the capture phase, before ui.js handles the tap, so
// the canvas already has its full size when the view is centered.
function closeSheetFirst(selector) {
  return (e) => {
    if (!isPhoneLayout() || e.target.closest('details')) return;
    if (e.target.closest(selector)) setSheet(null);
  };
}
$('palette').addEventListener('click', closeSheetFirst('.pal-item'), true);
$('problems').addEventListener('click', closeSheetFirst('li.clickable'), true);
// Full screen hides the top bar and tabs (the canvas gets the whole page), and
// also asks the browser for real full screen where it allows it (Android does;
// iPhones don't, and just get the hidden bars).
function setFull(on) {
  if (on === document.body.classList.contains('full')) return;
  if (on) { setMenu(false); setSheet(null); }
  keepCentered(() => document.body.classList.toggle('full', on), true);
  $('btn-full').setAttribute('aria-pressed', String(on));
  $('btn-full').title = on ? 'Exit full screen' : 'Full screen';
  $('btn-full').setAttribute('aria-label', $('btn-full').title);
  const el = document.documentElement;
  try {
    if (on && el.requestFullscreen && !document.fullscreenElement) el.requestFullscreen().catch(() => {});
    if (!on && document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
  } catch { /* not allowed here; the hidden bars are enough */ }
}
$('btn-full').addEventListener('click', () => setFull(!document.body.classList.contains('full')));
// Leaving the browser's full screen (the Back button on Android) shows the bars again.
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) setFull(false); });

// Leaving the phone layout (rotating a tablet, resizing a window) closes any
// panel and full screen, and once the window is wide enough for the full top
// bar the menu closes. The widths match the @media rules in app.css.
matchMedia('(max-width: 900px)').addEventListener('change', (e) => { if (!e.matches) { setSheet(null); setFull(false); } });
matchMedia('(max-width: 1320px)').addEventListener('change', (e) => { if (!e.matches) setMenu(false); });

function refreshTabs() {
  const c = $('tab-check-count');
  const { error, warn } = store.check ? store.check.counts : { error: 0, warn: 0 };
  c.hidden = !(error || warn);
  c.textContent = String(error || warn);
  c.classList.toggle('warn', !error);
  c.title = error ? `${error} error${error === 1 ? '' : 's'}` : `${warn} warning${warn === 1 ? '' : 's'}`;
}

// ---------------------------------------------------------------- toolbar

$('robot-name').addEventListener('input', (e) => { store.state.name = e.target.value; changed({ source: 'inspector' }); });

$('btn-new').addEventListener('click', () => {
  const had = store.state.parts.length;
  newDiagram(emptyState());
  fitView();
  const el = $('robot-name');
  el.focus();
  if (had) toast('Started a new diagram. Your last one is saved under My diagrams.');
});

// ---------------------------------------------------------------- My diagrams menu

const menu = $('diagrams-menu');
const ago = (t) => {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
};
function renderDiagramsMenu() {
  menu.replaceChildren();
  const add = (tag, props, ...kids) => { const el = document.createElement(tag); Object.assign(el, props); el.append(...kids); return el; };
  for (const d of listDiagrams()) {
    const cur = d.id === store.docId;
    const row = add('div', { className: `dm-row${cur ? ' current' : ''}` });
    const open = add('button', { type: 'button', className: 'dm-open', title: 'Open this diagram' },
      add('span', { className: 'dm-name' }, d.name || 'Untitled robot'),
      add('span', { className: 'dm-meta' }, `${d.parts} part${d.parts === 1 ? '' : 's'} · ${cur ? 'open now' : ago(d.updated)}`));
    open.addEventListener('click', () => { if (!cur) { openDiagram(d.id); fitView(); } closeMenu(); });
    const del = add('button', { type: 'button', className: 'dm-del', title: 'Delete this diagram' }, '✕');
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      // Two clicks to delete, so a slip doesn't lose work.
      if (!del.classList.contains('armed')) { del.classList.add('armed'); del.textContent = 'Delete?'; return; }
      deleteDiagram(d.id);
      if (cur) { const next = listDiagrams()[0]; if (next) openDiagram(next.id); else newDiagram(emptyState()); fitView(); }
      renderDiagramsMenu();
    });
    row.append(open, del);
    menu.append(row);
  }
  const blank = add('button', { type: 'button', className: 'dm-new' }, '+ New diagram');
  blank.addEventListener('click', () => { closeMenu(); $('btn-new').click(); });
  menu.append(add('p', { className: 'dm-note' }, 'Diagrams are saved in this browser only. Use Save file or Share link to move one to another computer.'), blank);
}
function closeMenu() { menu.hidden = true; $('btn-diagrams').setAttribute('aria-expanded', 'false'); }
$('btn-diagrams').addEventListener('click', (e) => {
  e.stopPropagation();
  if (!menu.hidden) { closeMenu(); return; }
  renderDiagramsMenu();
  menu.hidden = false;
  $('btn-diagrams').setAttribute('aria-expanded', 'true');
});
document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target) && e.target !== $('btn-diagrams')) closeMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) closeMenu(); });
$('btn-example').addEventListener('click', loadExample);

$('btn-open').addEventListener('click', () => $('file-open').click());
$('file-open').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    newDiagram(JSON.parse(await file.text()));
    fitView();
    toast(`Opened ${file.name}`);
  } catch {
    toast('That file isn’t a robot wiring file.');
  }
});

const fileBase = () => (store.state.name || 'robot-wiring').trim().replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'robot-wiring';

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

$('btn-save').addEventListener('click', () => {
  download(new Blob([JSON.stringify(store.state, null, 2)], { type: 'application/json' }), `${fileBase()}.json`);
});

$('btn-share').addEventListener('click', async () => {
  try {
    const url = `${location.origin}${location.pathname}#d=${await encodeState(store.state)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast('Share link copied. Anyone with the link can open a copy of this robot.');
    } catch {
      prompt('Copy this link:', url);
    }
  } catch {
    toast('Couldn’t make a share link in this browser.');
  }
});

$('btn-export').addEventListener('click', async () => {
  if (!store.state.parts.length) { toast('Add some parts first.'); return; }
  try {
    const blob = await exportPNG(store.state.name);
    download(blob, `${fileBase()}.png`);
  } catch {
    toast('Couldn’t export the image in this browser.');
  }
});

$('btn-undo').addEventListener('click', undo);
$('btn-redo').addEventListener('click', redo);
$('btn-power').addEventListener('click', () => {
  store.powerOn = !store.powerOn;
  if (store.powerOn && store.check && store.check.counts.error) toast(`Powered on with ${store.check.counts.error} problem${store.check.counts.error === 1 ? '' : 's'}. Red outlines show where.`);
  renderProblems($('problems'), $('problem-badge'));
  refreshChrome();
  requestRender();
});
$('zoom-in').addEventListener('click', () => zoomBy(1.25));
$('zoom-out').addEventListener('click', () => zoomBy(1 / 1.25));
$('zoom-fit').addEventListener('click', fitView);

// ---------------------------------------------------------------- startup

async function start() {
  let loaded = false;
  if (location.hash.startsWith('#d=')) {
    try {
      const shared = await decodeState(location.hash.slice(3));
      // A shared robot opens as a new diagram; nothing already saved is replaced.
      newDiagram(shared);
      loaded = true;
      toast('Opened a shared robot as a new diagram.');
    } catch {
      toast('That share link is broken or incomplete.');
    }
    history.replaceState(null, '', location.pathname + location.search);
  }
  if (!loaded) {
    const saved = loadSaved();
    if (saved) openDiagram(saved.id); else newDiagram(buildExample());
  }
  render();
  fitView();
}

start();
