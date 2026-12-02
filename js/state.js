// App state: the robot diagram, selection, view, undo history and autosave.

import { PARTS } from './parts.js';

const STORAGE_KEY = 'frc-wiring-sim:v1';
export const GRID = 10;

export function emptyState() {
  return { version: 1, name: '', parts: [], wires: [], groups: [], seq: 1 };
}

export const store = {
  state: emptyState(),
  view: { x: 0, y: 0, z: 1 },
  sel: { parts: new Set(), wires: new Set(), groups: new Set() },
  docId: null,
  ready: false, // nothing is saved until a diagram has been loaded or created
  powerOn: false,
  check: null,
  undoStack: [],
  redoStack: [],
  listeners: new Set(),
};

export const snap = (v) => Math.round(v / GRID) * GRID;

export function on(fn) { store.listeners.add(fn); }
function emit(type, detail = {}) { for (const fn of store.listeners) fn(type, detail); }

// ---------------------------------------------------------------- history

export function snapshot() { return JSON.stringify(store.state); }

export function pushUndo(snap) {
  store.undoStack.push(snap);
  if (store.undoStack.length > 200) store.undoStack.shift();
  store.redoStack.length = 0;
}

// Call before a change you want to be undoable.
export function checkpoint() { pushUndo(snapshot()); }

// Call after changing store.state.
export function changed(detail = {}) {
  save();
  emit('change', detail);
}

export function undo() {
  if (!store.undoStack.length) return false;
  store.redoStack.push(snapshot());
  store.state = JSON.parse(store.undoStack.pop());
  pruneSelection();
  changed();
  return true;
}

export function redo() {
  if (!store.redoStack.length) return false;
  store.undoStack.push(snapshot());
  store.state = JSON.parse(store.redoStack.pop());
  pruneSelection();
  changed();
  return true;
}

// ---------------------------------------------------------------- persistence

// Every diagram is saved in this browser under its own key, with a small index
// so "My diagrams" can list them. Nothing leaves the browser unless you share it.
const INDEX_KEY = 'frc-wiring-sim:index';
const CURRENT_KEY = 'frc-wiring-sim:current';
const docKey = (id) => `frc-wiring-sim:doc:${id}`;
const readJSON = (k) => { try { const s = localStorage.getItem(k); return s ? JSON.parse(s) : null; } catch { return null; } };
const writeJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };
const newDocId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function listDiagrams() {
  const idx = readJSON(INDEX_KEY);
  return (Array.isArray(idx) ? idx : []).sort((a, b) => b.updated - a.updated);
}

function writeIndexEntry(id, state) {
  const idx = listDiagrams().filter((d) => d.id !== id);
  idx.push({ id, name: state.name || '', parts: state.parts.length, updated: Date.now() });
  writeJSON(INDEX_KEY, idx);
}

export function save() {
  if (!store.ready) return;
  if (!store.docId) store.docId = newDocId();
  writeJSON(docKey(store.docId), store.state);
  writeIndexEntry(store.docId, store.state);
  writeJSON(CURRENT_KEY, store.docId);
}

// The diagram that was open last time, moving an old single-diagram save into the list.
export function loadSaved() {
  const legacy = readJSON(STORAGE_KEY);
  if (legacy && !listDiagrams().length && legacy.parts) {
    const id = newDocId();
    writeJSON(docKey(id), legacy);
    writeIndexEntry(id, legacy);
    writeJSON(CURRENT_KEY, id);
  }
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
  // The last open diagram, or the most recent one if that was deleted.
  for (const id of [readJSON(CURRENT_KEY), ...listDiagrams().map((d) => d.id)]) {
    const doc = id && readJSON(docKey(id));
    if (doc) return { id, state: doc };
  }
  return null;
}

// Start a new diagram (blank, the example, or a shared one). The one that was
// open stays saved in "My diagrams".
// An unnamed, empty diagram isn't worth keeping in the list once you leave it.
function dropIfBlank() {
  if (store.docId && !store.state.parts.length && !store.state.groups.length && !store.state.name) deleteDiagram(store.docId);
}

export function newDiagram(raw = emptyState()) {
  if (store.ready) dropIfBlank();
  store.ready = true;
  store.docId = newDocId();
  setState(raw);
}

export function openDiagram(id) {
  const doc = readJSON(docKey(id));
  if (!doc) return false;
  if (store.ready && id !== store.docId) dropIfBlank();
  store.ready = true;
  store.docId = id;
  setState(doc);
  return true;
}

export function deleteDiagram(id) {
  try { localStorage.removeItem(docKey(id)); } catch { /* ignore */ }
  writeJSON(INDEX_KEY, listDiagrams().filter((d) => d.id !== id));
}

// Make a loaded file safe to use: drop unknown parts and broken wires.
// Parts and wires are matched by part `type` and port `id`, so renaming either
// in parts.js drops them from old diagrams. setState() warns when that happens.
export function normalize(raw) {
  const s = { ...emptyState(), ...(raw || {}) };
  s.parts = (Array.isArray(s.parts) ? s.parts : []).filter((p) => p && PARTS[p.type]).map((p) => ({
    id: String(p.id), type: p.type, x: +p.x || 0, y: +p.y || 0, rot: +p.rot || 0,
    ...(p.flip ? { flip: true } : {}),
    name: typeof p.name === 'string' ? p.name : '',
    props: { ...structuredClone(PARTS[p.type].defaults || {}), ...(p.props || {}) },
  }));
  const ids = new Map(s.parts.map((p) => [p.id, p]));
  const portOk = (end) => end && ids.has(end.part) && PARTS[ids.get(end.part).type].portMap[end.port];
  const used = new Set();
  s.wires = (Array.isArray(s.wires) ? s.wires : []).filter((w) => {
    if (!w || !portOk(w.a) || !portOk(w.b)) return false;
    const ka = `${w.a.part}|${w.a.port}`;
    const kb = `${w.b.part}|${w.b.port}`;
    if (used.has(ka) || used.has(kb) || ka === kb) return false;
    used.add(ka); used.add(kb);
    return true;
  });
  s.groups = (Array.isArray(s.groups) ? s.groups : []).filter((g) => g && isFinite(g.w) && isFinite(g.h));
  let max = 0;
  for (const o of [...s.parts, ...s.wires, ...s.groups]) {
    const n = parseInt(String(o.id).replace(/\D/g, ''), 10);
    if (n > max) max = n;
  }
  s.seq = Math.max(+s.seq || 1, max + 1);
  return s;
}

export function setState(raw, { keepHistory = false } = {}) {
  if (keepHistory) checkpoint();
  else { store.undoStack.length = 0; store.redoStack.length = 0; }
  store.state = normalize(raw);
  clearSelection(false);
  changed({ reset: true });
  // Tell the person if anything in the file couldn't be loaded.
  const count = (x) => (raw && Array.isArray(raw[x]) ? raw[x].length : 0);
  const lostParts = count('parts') - store.state.parts.length;
  const lostWires = count('wires') - store.state.wires.length;
  if (lostParts > 0 || lostWires > 0) emit('dropped', { parts: lostParts, wires: lostWires });
}

// ---------------------------------------------------------------- ids & parts

export function newId(prefix) { return prefix + store.state.seq++; }

export function nextCanId(family, exclude = new Set()) {
  const used = new Set();
  for (const p of store.state.parts) {
    const d = PARTS[p.type];
    if (d.can && d.can.family === family && !exclude.has(p.id)) used.add(+p.props.canId);
  }
  let id = 1;
  while (used.has(id)) id++;
  return id;
}

export function createPart(type, x, y) {
  const d = PARTS[type];
  const part = {
    id: newId('p'), type, x: snap(x), y: snap(y), rot: 0, name: '',
    props: structuredClone(d.defaults || {}),
  };
  if (d.can && (d.props || []).some((pr) => pr.key === 'canId') && part.props.canId == null) {
    part.props.canId = nextCanId(d.can.family);
  }
  store.state.parts.push(part);
  return part;
}

export function partById(id) { return store.state.parts.find((p) => p.id === id); }
export function wireById(id) { return store.state.wires.find((w) => w.id === id); }
export function groupById(id) { return store.state.groups.find((g) => g.id === id); }

export function wireAt(partId, portId) {
  return store.state.wires.find((w) => (w.a.part === partId && w.a.port === portId) || (w.b.part === partId && w.b.port === portId));
}

export function deleteSelection() {
  const { parts, wires, groups } = store.sel;
  if (!parts.size && !wires.size && !groups.size) return false;
  checkpoint();
  const st = store.state;
  st.parts = st.parts.filter((p) => !parts.has(p.id));
  st.wires = st.wires.filter((w) => !wires.has(w.id) && !parts.has(w.a.part) && !parts.has(w.b.part));
  st.groups = st.groups.filter((g) => !groups.has(g.id));
  clearSelection(false);
  changed();
  return true;
}

// ---------------------------------------------------------------- selection

export function clearSelection(notify = true) {
  store.sel.parts.clear(); store.sel.wires.clear(); store.sel.groups.clear();
  if (notify) emit('select');
}

export function select(kind, id, additive = false) {
  if (!additive) { store.sel.parts.clear(); store.sel.wires.clear(); store.sel.groups.clear(); }
  const set = store.sel[kind];
  if (additive && set.has(id)) set.delete(id); else set.add(id);
  emit('select');
}

export function selectMany({ parts = [], wires = [], groups = [] }, additive = false) {
  if (!additive) { store.sel.parts.clear(); store.sel.wires.clear(); store.sel.groups.clear(); }
  parts.forEach((id) => store.sel.parts.add(id));
  wires.forEach((id) => store.sel.wires.add(id));
  groups.forEach((id) => store.sel.groups.add(id));
  emit('select');
}

function pruneSelection() {
  const st = store.state;
  for (const id of [...store.sel.parts]) if (!st.parts.some((p) => p.id === id)) store.sel.parts.delete(id);
  for (const id of [...store.sel.wires]) if (!st.wires.some((w) => w.id === id)) store.sel.wires.delete(id);
  for (const id of [...store.sel.groups]) if (!st.groups.some((g) => g.id === id)) store.sel.groups.delete(id);
}

