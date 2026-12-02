// App startup and toolbar.

import { store, on, loadSaved, undo, redo, changed, emptyState, newDiagram, openDiagram, deleteDiagram, listDiagrams } from './state.js';
import { initEditor, render, requestRender, fitView, zoomBy, exportPNG } from './editor.js';
import { initPalette, initInspector, renderInspector, renderProblems, toast, hint, focusName } from './ui.js';
import { runCheck } from './checker.js';
import { buildExample } from './example.js';
import { openGuide } from './guide.js';
import { encodeState, decodeState } from './share.js';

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
  }
  if (!(type === 'change' && detail.source === 'inspector')) renderInspector({ onExample: loadExample });
  refreshChrome(type === 'change' && !!detail.reset);
  requestRender();
});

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
