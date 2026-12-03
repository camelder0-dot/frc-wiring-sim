// The diagram canvas: drawing, selecting, moving, wiring, panning and zooming.

import { PARTS, rotPt } from './parts.js';
import {
  store, snap, snapshot, pushUndo, checkpoint, changed, select, selectMany, clearSelection,
  partById, groupById, wireAt, newId, createPart, nextCanId, deleteSelection, undo, redo,
} from './state.js';
import { partSVG, wireSVG, groupSVG, portPos, partBox, wirePath, wireStrokeSVG, CANVAS_CSS, esc } from './render.js';
import { DEFAULT_GAUGE } from './checker.js';

const NS = 'http://www.w3.org/2000/svg';
export const KIND_NAMES = { pwr: 'power', can: 'CAN', eth: 'Ethernet', usb: 'USB', mot: 'motor' };

let svg; let viewport; let layers; let hooks = {};
let interaction = null;
let draft = null;
let spaceDown = false;
let renderQueued = false;
let placeCount = 0;
const touches = new Map(); // pointerId -> { x, y } for each finger on the canvas, for pinch zoom
let slop = 3;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function initEditor(svgEl, h = {}) {
  svg = svgEl;
  hooks = h;
  svg.innerHTML = `<defs><style>${CANVAS_CSS}</style>
<pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="20" height="20" fill="#f5f7fa"/><circle cx="10" cy="10" r="1" fill="#d3dae4"/></pattern>
</defs>
<rect id="bg" width="100%" height="100%" fill="#f7f8fa"/>
<g id="viewport"><rect id="grid-bg" x="-20000" y="-20000" width="40000" height="40000" fill="url(#grid)"/>
<g id="l-groups"></g><g id="l-wires"></g><g id="l-parts"></g><g id="l-overlay"></g></g>`;
  viewport = svg.querySelector('#viewport');
  layers = {
    groups: svg.querySelector('#l-groups'),
    wires: svg.querySelector('#l-wires'),
    parts: svg.querySelector('#l-parts'),
    overlay: svg.querySelector('#l-overlay'),
  };

  svg.addEventListener('pointerdown', onPointerDown);
  svg.addEventListener('pointermove', onPointerMove);
  svg.addEventListener('pointerup', onPointerUp);
  svg.addEventListener('pointercancel', onPointerUp);
  svg.addEventListener('contextmenu', (e) => e.preventDefault());
  svg.addEventListener('wheel', onWheel, { passive: false });
  svg.addEventListener('dblclick', onDoubleClick);
  svg.addEventListener('pointerover', onHover);
  // Keep the wiring instructions up while a wire is being drawn (a finger
  // "leaves" the canvas every time it lifts).
  svg.addEventListener('pointerleave', () => { if (!draft && hooks.hint) hooks.hint(null); });
  svg.addEventListener('dragover', (e) => {
    if (e.dataTransfer.types.includes('text/x-frc-part')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
  });
  svg.addEventListener('drop', (e) => {
    const type = e.dataTransfer.getData('text/x-frc-part');
    if (!type) return;
    e.preventDefault();
    const pt = toWorld(e);
    placeItem(type, pt.x, pt.y);
  });
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('keyup', (e) => { if (e.code === 'Space') { spaceDown = false; svg.classList.remove('panning'); } });
  window.addEventListener('resize', requestRender);
}

// ---------------------------------------------------------------- rendering

function buildLayers({ clean = false } = {}) {
  const st = store.state;
  const attached = new Set();
  for (const w of st.wires) { attached.add(`${w.a.part}|${w.a.port}`); attached.add(`${w.b.part}|${w.b.port}`); }
  const chk = store.check;
  const none = new Set();
  const ctx = {
    attached,
    selected: clean ? none : store.sel.parts,
    selectedWires: clean ? none : store.sel.wires,
    showStatus: store.powerOn && !!chk,
    status: chk && chk.status,
    leds: chk && chk.leds,
    wireStatus: chk && chk.wireStatus,
  };
  const byId = new Map(st.parts.map((p) => [p.id, p]));
  return {
    groups: st.groups.map((g) => groupSVG(g, !clean && store.sel.groups.has(g.id))).join(''),
    wires: st.wires.map((w) => {
      const pa = byId.get(w.a.part);
      const pb = byId.get(w.b.part);
      return pa && pb ? wireSVG(w, portPos(pa, w.a.port), portPos(pb, w.b.port), ctx) : '';
    }).join(''),
    parts: st.parts.map((p) => partSVG(p, ctx)).join(''),
  };
}

export function render() {
  const v = store.view;
  viewport.setAttribute('transform', `translate(${v.x} ${v.y}) scale(${v.z})`);
  const l = buildLayers();
  layers.groups.innerHTML = l.groups;
  layers.wires.innerHTML = l.wires;
  layers.parts.innerHTML = l.parts;
  svg.classList.toggle('power-on', store.powerOn);
  renderOverlay();
}

export function requestRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; render(); });
}

function renderOverlay() {
  let s = '';
  if (draft) {
    const from = partById(draft.from.part);
    if (from) {
      const a = portPos(from, draft.from.port);
      let b = { x: draft.x, y: draft.y, dx: 0, dy: 0 };
      let pwrColor = draft.replacing ? draft.color : 'None'; // new wires stay uncolored until both ends land
      if (draft.hover && draft.hover.ok) {
        const hp = partById(draft.hover.part);
        if (hp) b = portPos(hp, draft.hover.port);
        if (!draft.replacing && draft.kind === 'pwr') {
          const pa = portDef(draft.from.part, draft.from.port);
          const pb = portDef(draft.hover.part, draft.hover.port);
          pwrColor = colorForPol(pa.pol || pb.pol || netPol([draft.from, draft.hover]));
        }
      }
      const cc = store.state.canColors || {};
      const color = draft.kind === 'pwr' ? pwrColor
        : draft.kind === 'can' ? (draft.replacing ? [draft.replacing.canH, draft.replacing.canL] : [cc.h, cc.l]) : null;
      const removing = draft.replacing && !(draft.hover && draft.hover.ok) && Math.hypot(draft.x - a.x, draft.y - a.y) > 0;
      s += `<g class="draft${removing ? ' removing' : ''}">${wireStrokeSVG(draft.kind, wirePath(a, b), color, draft.gauge || DEFAULT_GAUGE)}</g>`;
    }
  }
  if (interaction && interaction.type === 'marquee') {
    const r = rectFrom(interaction.start, interaction.cur);
    s += `<rect class="marquee" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}"/>`;
  }
  s += rotateHandlesSVG();
  layers.overlay.innerHTML = s;
  if (draft && draft.hover) {
    const el = layers.parts.querySelector(`.port[data-part="${draft.hover.part}"][data-port="${CSS.escape(draft.hover.port)}"]`);
    if (el) el.classList.add(draft.hover.ok ? 'hot' : 'bad');
  }
}

// ---------------------------------------------------------------- coordinates

function toWorld(e) {
  const r = svg.getBoundingClientRect();
  const v = store.view;
  return { x: (e.clientX - r.left - v.x) / v.z, y: (e.clientY - r.top - v.y) / v.z };
}

// A finger is much less precise than a mouse and covers what it touches, so on
// touch screens a port counts as hit from a little further away (in world units;
// a port's own hit circle is 11). The nearest port wins, so neighbors never clash.
const TOUCH_PORT_REACH = 18;

// The port under a pointer event, as { part, port }, or null.
function portAt(e, target = null) {
  const el = target || document.elementFromPoint(e.clientX, e.clientY);
  const portEl = el && el.closest && el.closest('.port');
  if (portEl) return { part: portEl.dataset.part, port: portEl.dataset.port };
  if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return null;
  if (el && el.closest && el.closest('.led, .rot-btn')) return null; // a tap on a light reads it instead
  const pt = toWorld(e);
  let best = null;
  let bestD = TOUCH_PORT_REACH;
  for (const p of store.state.parts) {
    for (const port of PARTS[p.type].ports) {
      const q = portPos(p, port.id);
      const d = Math.hypot(q.x - pt.x, q.y - pt.y);
      if (d < bestD) { bestD = d; best = { part: p.id, port: port.id }; }
    }
  }
  return best;
}

const rectFrom = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (pt, r) => pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h;

// The parts inside a labeled box: those whose drawn center is within it. Used
// everywhere a box acts on its contents (move, rotate, flip, the part count).
export function partsInBox(g) {
  return store.state.parts.filter((p) => { const b = partBox(p); return inside({ x: b.x + b.w / 2, y: b.y + b.h / 2 }, g); });
}

export function contentBounds(partIds = null) {
  const boxes = [];
  for (const p of store.state.parts) {
    if (partIds && !partIds.includes(p.id)) continue;
    const b = partBox(p);
    boxes.push({ x: b.x, y: b.y, w: b.w, h: b.h + (p.name ? 40 : 26) });
  }
  if (!partIds) for (const g of store.state.groups) boxes.push({ x: g.x, y: g.y - 32, w: g.w, h: g.h + 32 });
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

// ---------------------------------------------------------------- view

export function zoomAt(cx, cy, factor) {
  const v = store.view;
  const z = clamp(v.z * factor, 0.1, 3);
  const wx = (cx - v.x) / v.z;
  const wy = (cy - v.y) / v.z;
  v.x = cx - wx * z;
  v.y = cy - wy * z;
  v.z = z;
  requestRender();
  if (hooks.onZoom) hooks.onZoom(z);
}

export function zoomBy(factor) {
  const r = svg.getBoundingClientRect();
  zoomAt(r.width / 2, r.height / 2, factor);
}

export function fitView() {
  const r = svg.getBoundingClientRect();
  const b = contentBounds();
  const v = store.view;
  if (!b) { v.x = r.width / 2; v.y = r.height / 2; v.z = 1; }
  else {
    const pad = 50;
    v.z = clamp(Math.min((r.width - pad * 2) / b.w, (r.height - pad * 2) / b.h), 0.1, 1.2);
    v.x = r.width / 2 - (b.x + b.w / 2) * v.z;
    v.y = r.height / 2 - (b.y + b.h / 2) * v.z;
  }
  requestRender();
  if (hooks.onZoom) hooks.onZoom(v.z);
}

export function centerOn(partIds) {
  const b = contentBounds(partIds);
  if (!b) return;
  const r = svg.getBoundingClientRect();
  const v = store.view;
  if (v.z < 0.45) v.z = 0.6;
  v.x = r.width / 2 - (b.x + b.w / 2) * v.z;
  v.y = r.height / 2 - (b.y + b.h / 2) * v.z;
  requestRender();
  if (hooks.onZoom) hooks.onZoom(v.z);
}

function viewCenter() {
  const r = svg.getBoundingClientRect();
  const v = store.view;
  const off = (placeCount++ % 6) * 30;
  return { x: (r.width / 2 - v.x) / v.z + off, y: (r.height / 2 - v.y) / v.z + off };
}

// ---------------------------------------------------------------- adding things

export function placeItem(type, x, y) {
  checkpoint();
  if (type === 'group') {
    const g = { id: newId('g'), x: snap(x - 180), y: snap(y - 120), w: 360, h: 240, name: 'New box', color: 'Blue' };
    store.state.groups.push(g);
    select('groups', g.id);
    changed();
    if (hooks.focusName) hooks.focusName();
    return;
  }
  if (type === 'swerve') { placeSwerveModule(x, y); return; }
  const p = createPart(type, x, y);
  select('parts', p.id);
  changed();
}

// A swerve module: Kraken X60 drive + Kraken X44 steer in one labeled box, with the
// CAN pair already run from the drive motor to the steer motor. They stay two real
// motors, so each still needs its own breaker channel and CAN ID.
const CORNERS = ['FL', 'FR', 'BL', 'BR'];
function placeSwerveModule(x, y) {
  const used = new Set(store.state.parts.map((p) => p.name));
  let corner = CORNERS.find((c) => !used.has(`${c} Drive`) && !used.has(`${c} Steer`));
  for (let i = 5; !corner; i++) if (!used.has(`M${i} Drive`)) corner = `M${i}`;
  // Slide right until the new module's box doesn't overlap another box.
  const hits = (bx, by) => store.state.groups.some((o) => bx < o.x + o.w && bx + 380 > o.x && by < o.y + o.h && by + 270 > o.y);
  for (let i = 0; i < 40 && hits(snap(x - 190), snap(y - 120)); i++) x += 400;
  const drive = createPart('krakenx60', x - 90, y);
  const steer = createPart('krakenx44', x + 90, y + 10);
  drive.name = `${corner} Drive`;
  steer.name = `${corner} Steer`;
  const cc = store.state.canColors || {};
  const w = { id: newId('w'), kind: 'can', a: { part: drive.id, port: 'canB' }, b: { part: steer.id, port: 'canA' }, canH: cc.h || 'Yellow', canL: cc.l || 'Green' };
  store.state.wires.push(w);
  const g = { id: newId('g'), x: snap(x - 190), y: snap(y - 120), w: 380, h: 270, name: `${corner} module`, color: 'Blue' };
  store.state.groups.push(g);
  selectMany({ parts: [drive.id, steer.id], wires: [w.id], groups: [g.id] });
  changed();
}

export function addAtCenter(type) {
  const c = viewCenter();
  placeItem(type, c.x, c.y);
}

export function boxSelection() {
  const ids = [...store.sel.parts];
  if (!ids.length) return;
  const b = contentBounds(ids);
  checkpoint();
  const pad = 30;
  const g = { id: newId('g'), x: snap(b.x - pad), y: snap(b.y - pad), w: snap(b.w + pad * 2), h: snap(b.h + pad * 2), name: 'New box', color: 'Blue' };
  store.state.groups.push(g);
  select('groups', g.id);
  changed();
  if (hooks.focusName) hooks.focusName();
}

// Rotate the selection by 90° steps. One part turns in place; several parts (and
// any selected boxes) turn together as one block around their shared center, so a
// swerve module keeps its shape.
export function rotateSelection(deg = 90) {
  const parts = [...store.sel.parts].map(partById).filter(Boolean);
  const groups = [...store.sel.groups].map(groupById).filter(Boolean);
  if (!parts.length && !groups.length) return;
  // A selected box brings the parts inside it along.
  for (const g of groups) {
    for (const p of partsInBox(g)) if (!parts.includes(p)) parts.push(p);
  }
  checkpoint();
  const turn = (p) => { p.rot = (((p.rot || 0) + deg) % 360 + 360) % 360; };
  if (parts.length === 1 && !groups.length) { turn(parts[0]); changed(); return; }
  const b = selectionBounds();
  const cx = snap(b.x + b.w / 2);
  const cy = snap(b.y + b.h / 2);
  const r = (x, y) => { const [dx, dy] = rotPt(x - cx, y - cy, deg); return [cx + dx, cy + dy]; };
  for (const p of parts) {
    turn(p);
    [p.x, p.y] = r(p.x, p.y).map(snap);
  }
  for (const g of groups) {
    const [nx, ny] = r(g.x + g.w / 2, g.y + g.h / 2);
    [g.w, g.h] = [g.h, g.w];
    g.x = snap(nx - g.w / 2);
    g.y = snap(ny - g.h / 2);
  }
  changed();
}

// Mirror the selection left-to-right, so + and − (and every other terminal)
// swap sides. Several parts mirror around their shared center line.
export function flipSelection() {
  const parts = [...store.sel.parts].map(partById).filter(Boolean);
  const groups = [...store.sel.groups].map(groupById).filter(Boolean);
  if (!parts.length && !groups.length) return;
  for (const g of groups) {
    for (const p of partsInBox(g)) if (!parts.includes(p)) parts.push(p);
  }
  checkpoint();
  const b = selectionBounds();
  const cx = parts.length === 1 && !groups.length ? parts[0].x : b.x + b.w / 2;
  for (const p of parts) {
    // Mirroring the screen picture of a rotated part = flip it and reverse its turn.
    p.flip = !p.flip;
    p.rot = (360 - (p.rot || 0)) % 360;
    p.x = snap(2 * cx - p.x);
  }
  for (const g of groups) g.x = snap(2 * cx - g.x - g.w);
  changed();
}

// Bounds of the selected parts and boxes, in world coordinates.
function selectionBounds() {
  const boxes = [...store.sel.parts].map(partById).filter(Boolean).map(partBox);
  for (const id of store.sel.groups) { const g = groupById(id); if (g) boxes.push({ x: g.x, y: g.y, w: g.w, h: g.h }); }
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((q) => q.x));
  const y = Math.min(...boxes.map((q) => q.y));
  return { x, y, w: Math.max(...boxes.map((q) => q.x + q.w)) - x, h: Math.max(...boxes.map((q) => q.y + q.h)) - y };
}

// Round ↺ / ↻ buttons floating above the selection. They keep the same size on
// screen at any zoom.
function rotateHandlesSVG() {
  if (draft || (interaction && interaction.type !== 'none')) return '';
  if (!store.sel.parts.size && !store.sel.groups.size) return '';
  const b = selectionBounds();
  if (!b) return '';
  // Stacked just outside the selection's top-right corner, clear of labels and box titles.
  const k = 1 / store.view.z;
  const x = b.x + b.w + 30 * k;
  const y = b.y + 6 * k;
  const btnSVG = (dy, deg, label, icon) => `<g class="rot-btn" data-deg="${deg}" transform="translate(${x} ${y + (dy + 15) * k}) scale(${k})">`
    + `<title>${label}</title><circle r="15"/><path class="arc" d="${icon.arc}"/><path class="head" d="${icon.head}"/></g>`;
  // Circular arrows on a 30px button: a 270° arc with the arrowhead at its end,
  // pointing the way it turns (like ↻ and ↺).
  const cw = { arc: 'M0 -7 A7 7 0 1 1 -7 0', head: 'M-7 -4.5 L-10.8 1 L-3.2 1 Z' };
  const ccw = { arc: 'M0 -7 A7 7 0 1 0 7 0', head: 'M7 -4.5 L10.8 1 L3.2 1 Z' };
  // Flip: two arrowheads pointing apart across a center line.
  const flip = { arc: 'M0 -8 V8 M-3 0 H-8 M3 0 H8', head: 'M-10.5 0 L-6.5 -3.5 L-6.5 3.5 Z M10.5 0 L6.5 -3.5 L6.5 3.5 Z' };
  return `<g class="rot-handles">${btnSVG(0, 90, 'Rotate right (R)', cw)}${btnSVG(36, -90, 'Rotate left (Shift+R)', ccw)}`
    + `${btnSVG(72, 0, 'Flip left-to-right (M): swaps which side + and − are on', flip).replace('data-deg="0"', 'data-flip="1"')}</g>`;
}

export function duplicateSelection() {
  const ids = [...store.sel.parts];
  if (!ids.length) return;
  checkpoint();
  const map = new Map();
  for (const id of ids) {
    const p = partById(id);
    const c = structuredClone(p);
    c.id = newId('p');
    c.x += 40; c.y += 40;
    const d = PARTS[c.type];
    if (d.can && c.props.canId != null && d.props && d.props.some((pr) => pr.key === 'canId')) c.props.canId = nextCanId(d.can.family);
    store.state.parts.push(c);
    map.set(id, c.id);
  }
  for (const w of [...store.state.wires]) {
    if (map.has(w.a.part) && map.has(w.b.part)) {
      store.state.wires.push({ ...structuredClone(w), id: newId('w'), a: { part: map.get(w.a.part), port: w.a.port }, b: { part: map.get(w.b.part), port: w.b.port } });
    }
  }
  selectMany({ parts: [...map.values()] });
  changed();
}

export function selectAll() {
  selectMany({ parts: store.state.parts.map((p) => p.id), wires: store.state.wires.map((w) => w.id), groups: store.state.groups.map((g) => g.id) });
}

// ---------------------------------------------------------------- wires

// A power wire only gets a color once we know which side it is on. Wires between
// two connectors (Powerpole, WAGO, SB50) have no + or − of their own, so they stay
// uncolored ('None') until something with a + or − is wired into the same run.
const colorForPol = (pol) => (pol === '-' ? 'Black' : pol === '+' ? 'Red' : 'None');

// Walk the power wires and connector insides from these ends and return '+' or
// '−' if every polarized terminal found agrees, otherwise null.
function netPol(ends) {
  const key = (e) => `${e.part}|${e.port}`;
  const seen = new Set();
  const queue = ends.map((e) => ({ ...e }));
  const pols = new Set();
  while (queue.length) {
    const e = queue.pop();
    if (seen.has(key(e))) continue;
    seen.add(key(e));
    const p = partById(e.part);
    if (!p) continue;
    const d = PARTS[p.type];
    const pt = d.portMap[e.port];
    if (!pt || pt.kind !== 'pwr') continue;
    if (pt.pol) { pols.add(pt.pol); continue; } // a device terminal ends the walk
    for (const [x, y] of d.links || []) {
      if (x === e.port) queue.push({ part: e.part, port: y });
      if (y === e.port) queue.push({ part: e.part, port: x });
    }
    for (const w of store.state.wires) {
      if (w.kind !== 'pwr') continue;
      if (key(w.a) === key(e)) queue.push(w.b);
      if (key(w.b) === key(e)) queue.push(w.a);
    }
  }
  return pols.size === 1 ? [...pols][0] : null;
}

// Give uncolored wires a color once their run reaches a + or − terminal.
function colorUnsetWires() {
  for (const w of store.state.wires) {
    if (w.kind === 'pwr' && w.color === 'None') w.color = colorForPol(netPol([w.a, w.b]));
  }
}

function makeWire(a, b, pa, pb) {
  const w = { id: newId('w'), kind: pa.kind, a: { ...a }, b: { ...b } };
  if (pa.kind === 'pwr') {
    // Start with a size both terminals take, preferring the device's own lead
    // (18 AWG for a controller, 12 for a Kraken) over the board's maximum.
    const fits = (g) => [pa, pb].every((p) => !p.accept || (g >= p.accept.min && g <= p.accept.max));
    const leads = [pa.lead, pb.lead].filter(Boolean);
    const ok = leads.filter(fits);
    w.gauge = ok.length ? Math.max(...ok) : leads.length ? Math.min(...leads) : 18;
    w.color = colorForPol(pa.pol || pb.pol || netPol([a, b]));
  } else if (pa.kind === 'can') {
    // New CAN wires use the colors picked most recently.
    const cc = store.state.canColors || {};
    w.canH = cc.h || 'Yellow';
    w.canL = cc.l || 'Green';
  }
  return w;
}

function portDef(partId, portId) {
  const p = partById(partId);
  return p && PARTS[p.type].portMap[portId];
}

function startWire(partId, portId, pt, e) {
  const port = portDef(partId, portId);
  const existing = wireAt(partId, portId);
  if (existing) {
    // Grab the end of an existing wire so it can be moved to another port.
    const snapBefore = snapshot();
    const other = existing.a.part === partId && existing.a.port === portId ? existing.b : existing.a;
    store.state.wires = store.state.wires.filter((w) => w !== existing);
    draft = { from: { ...other }, kind: existing.kind, x: pt.x, y: pt.y, click: false, replacing: existing, snapBefore, color: existing.color, gauge: existing.gauge, start: [e.clientX, e.clientY] };
    if (hooks.hint) hooks.hint('Drop on another port to move this wire, or let go on empty space to remove it.');
  } else {
    draft = { from: { part: partId, port: portId }, kind: port.kind, x: pt.x, y: pt.y, click: false, start: [e.clientX, e.clientY] };
    if (port.kind === 'pwr') draft.gauge = port.lead || DEFAULT_GAUGE;
  }
  interaction = { type: 'wire' };
  requestRender();
}

function restoreDraft() {
  if (draft && draft.replacing) store.state.wires.push(draft.replacing);
}

export function cancelDraft() {
  if (!draft) return;
  restoreDraft();
  draft = null;
  if (hooks.hint) hooks.hint(null);
  requestRender();
}

function canConnect(partId, portId) {
  if (!draft) return { ok: false };
  if (partId === draft.from.part && portId === draft.from.port) return { ok: false, why: '' };
  const to = portDef(partId, portId);
  if (!to) return { ok: false };
  if (to.kind !== draft.kind) return { ok: false, why: `Can’t connect ${KIND_NAMES[draft.kind]} to ${KIND_NAMES[to.kind]}.` };
  if (wireAt(partId, portId)) return { ok: false, why: 'That port already has a wire. Drag its end somewhere else, or delete it first.' };
  return { ok: true };
}

function finishWire(partId, portId) {
  const check = canConnect(partId, portId);
  if (!check.ok) {
    if (check.why && hooks.toast) hooks.toast(check.why);
    cancelDraft();
    return;
  }
  const fromPort = portDef(draft.from.part, draft.from.port);
  const toPort = portDef(partId, portId);
  pushUndo(draft.replacing ? draft.snapBefore : snapshot());
  const w = draft.replacing
    ? { ...draft.replacing, a: { ...draft.from }, b: { part: partId, port: portId } }
    : makeWire(draft.from, { part: partId, port: portId }, fromPort, toPort);
  store.state.wires.push(w);
  colorUnsetWires();
  draft = null;
  if (hooks.hint) hooks.hint(null);
  select('wires', w.id);
  changed();
}

// ---------------------------------------------------------------- pointer handling

function onPointerDown(e) {
  if (e.pointerType === 'touch') {
    // The first finger of a new gesture: forget any finger whose lift we missed,
    // so a stale entry can't turn this tap into a pinch.
    if (e.isPrimary) {
      touches.clear();
      if (interaction && (interaction.type === 'pinch' || interaction.type === 'none')) interaction = null;
    }
    if (touches.size >= 2) return; // a third finger is ignored
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) { svg.setPointerCapture(e.pointerId); startPinch(); return; }
  }
  // How far (screen px) a press can wander and still count as a tap, not a drag.
  slop = e.pointerType === 'touch' ? 8 : 3;
  const pt = toWorld(e);
  const t = e.target;
  if (e.button === 1 || e.button === 2 || spaceDown) { startPan(e, false); return; }
  if (e.button !== 0) return;
  const rotBtn = t.closest && t.closest('.rot-btn');
  const port = rotBtn ? null : portAt(e, t);

  if (draft && draft.click) {
    if (port) finishWire(port.part, port.port);
    // On a touch screen, dragging lets you pan to find the other port; a plain tap cancels.
    else if (e.pointerType === 'touch') { startPan(e, false); interaction.cancelDraftOnTap = true; }
    else cancelDraft();
    return;
  }

  if (rotBtn) { e.stopPropagation(); if (rotBtn.dataset.flip) flipSelection(); else rotateSelection(+rotBtn.dataset.deg); return; }

  svg.setPointerCapture(e.pointerId);
  if (port) { startWire(port.part, port.port, pt, e); return; }
  const additive = e.shiftKey || e.ctrlKey || e.metaKey;

  const wireEl = t.closest('.wire');
  if (wireEl) {
    // Wires cover a lot of a phone screen, so dragging across one pans like empty
    // space does; a tap or click selects it. (Its ends are ports: grabbing one of
    // those moves the wire, handled above.)
    startPan(e, false);
    interaction.tapWire = { id: wireEl.dataset.wid, additive };
    return;
  }

  const rz = t.closest('.g-resize');
  if (rz) {
    const g = groupById(rz.closest('.group').dataset.gid);
    select('groups', g.id, false);
    interaction = { type: 'gresize', g, start: pt, w: g.w, h: g.h, snap: snapshot(), moved: false };
    return;
  }

  const gt = t.closest('.g-title, .g-edge');
  if (gt) {
    const g = groupById(gt.closest('.group').dataset.gid);
    if (!additive && !store.sel.groups.has(g.id)) select('groups', g.id, false);
    else if (additive) select('groups', g.id, true);
    const box = { x: g.x, y: g.y, w: g.w, h: g.h };
    const parts = partsInBox(box);
    const groups = store.state.groups.filter((o) => o !== g && o.x >= box.x && o.y >= box.y && o.x + o.w <= box.x + box.w && o.y + o.h <= box.y + box.h);
    interaction = {
      type: 'move', start: pt, snap: snapshot(), moved: false,
      parts: parts.map((p) => ({ p, x: p.x, y: p.y })),
      groups: [g, ...groups].map((o) => ({ g: o, x: o.x, y: o.y })),
    };
    return;
  }

  const partEl = t.closest('.part');
  if (partEl) {
    const id = partEl.dataset.id;
    if (additive) {
      select('parts', id, true);
      if (!store.sel.parts.has(id)) { interaction = { type: 'none' }; return; }
    } else if (!store.sel.parts.has(id)) select('parts', id, false);
    // Status lights explain themselves on hover; a tap on one shows the same text.
    const ledTitle = t.closest('.led') && t.closest('.led').querySelector('title');
    interaction = {
      type: 'move', start: pt, snap: snapshot(), moved: false, led: ledTitle ? ledTitle.textContent : null,
      parts: [...store.sel.parts].map((pid) => partById(pid)).filter(Boolean).map((p) => ({ p, x: p.x, y: p.y })),
      groups: [...store.sel.groups].map((gid) => groupById(gid)).filter(Boolean).map((g) => ({ g, x: g.x, y: g.y })),
    };
    return;
  }

  if (e.shiftKey) interaction = { type: 'marquee', start: pt, cur: pt };
  else startPan(e, true);
}

function startPan(e, clearOnClick) {
  svg.setPointerCapture(e.pointerId);
  interaction = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: store.view.x, vy: store.view.y, moved: false, clearOnClick };
  svg.classList.add('panning');
}

// Two fingers on the canvas: zoom around the point between them and pan with it.
// Whatever the first finger had started is undone, so a pinch never leaves a
// half-moved part or a stray wire behind.
function startPinch() {
  const it = interaction;
  if (draft && !draft.click) cancelDraft();
  if (it && it.type === 'move' && it.moved) {
    for (const o of it.parts) { o.p.x = o.x; o.p.y = o.y; }
    for (const o of it.groups) { o.g.x = o.x; o.g.y = o.y; }
  }
  if (it && it.type === 'gresize' && it.moved) { it.g.w = it.w; it.g.h = it.h; }
  const [a, b] = [...touches.values()];
  const r = svg.getBoundingClientRect();
  interaction = {
    type: 'pinch', view: { ...store.view },
    d: Math.hypot(a.x - b.x, a.y - b.y) || 1,
    mx: (a.x + b.x) / 2 - r.left, my: (a.y + b.y) / 2 - r.top,
  };
  svg.classList.remove('panning');
  requestRender();
}

function movePinch() {
  const [a, b] = [...touches.values()];
  if (!b) return;
  const it = interaction;
  const v0 = it.view;
  const r = svg.getBoundingClientRect();
  const z = clamp(v0.z * Math.hypot(a.x - b.x, a.y - b.y) / it.d, 0.1, 3);
  const wx = (it.mx - v0.x) / v0.z;
  const wy = (it.my - v0.y) / v0.z;
  store.view.x = (a.x + b.x) / 2 - r.left - wx * z;
  store.view.y = (a.y + b.y) / 2 - r.top - wy * z;
  store.view.z = z;
  requestRender();
  if (hooks.onZoom) hooks.onZoom(z);
}

function onPointerMove(e) {
  if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (interaction && interaction.type === 'pinch') { movePinch(); return; }
  const pt = toWorld(e);
  // While panning or after a pinch the wire being drawn stays where it was.
  if (draft && !(interaction && (interaction.type === 'pan' || interaction.type === 'none'))) {
    draft.x = pt.x; draft.y = pt.y;
    const port = portAt(e);
    draft.hover = port ? { ...port, ok: canConnect(port.part, port.port).ok } : null;
    requestRender();
  }
  if (!interaction) return;
  const it = interaction;
  if (it.type === 'pan') {
    const dx = e.clientX - it.sx;
    const dy = e.clientY - it.sy;
    if (Math.hypot(dx, dy) > slop) it.moved = true;
    store.view.x = it.vx + dx;
    store.view.y = it.vy + dy;
    requestRender();
  } else if (it.type === 'move') {
    const dx = pt.x - it.start.x;
    const dy = pt.y - it.start.y;
    if (!it.moved && Math.hypot(dx, dy) * store.view.z < slop) return;
    it.moved = true;
    for (const o of it.parts) { o.p.x = snap(o.x + dx); o.p.y = snap(o.y + dy); }
    for (const o of it.groups) { o.g.x = snap(o.x + dx); o.g.y = snap(o.y + dy); }
    requestRender();
  } else if (it.type === 'gresize') {
    it.moved = true;
    it.g.w = Math.max(80, snap(it.w + pt.x - it.start.x));
    it.g.h = Math.max(60, snap(it.h + pt.y - it.start.y));
    requestRender();
  } else if (it.type === 'marquee') {
    it.cur = pt;
    requestRender();
  }
}

function onPointerUp(e) {
  const wasTouch = touches.delete(e.pointerId);
  if (e.pointerType === 'touch' && !wasTouch) return; // a finger we ignored
  if (interaction && interaction.type === 'pinch') {
    // Lifting one finger ends the pinch; the other one does nothing until it lifts too.
    interaction = touches.size ? { type: 'none' } : null;
    requestRender();
    return;
  }
  const it = interaction;
  interaction = null;
  svg.classList.remove('panning');
  if (draft && it && it.type === 'wire') {
    // Touch screens need a bigger wiggle allowance before a tap counts as a drag.
    const moved = Math.hypot(e.clientX - draft.start[0], e.clientY - draft.start[1]) > (wasTouch ? 10 : 4);
    const port = portAt(e);
    const samePort = port && port.part === draft.from.part && port.port === draft.from.port;
    if (port && !samePort && (moved || !draft.replacing)) finishWire(port.part, port.port);
    else if (!moved) {
      if (draft.replacing) {
        const w = draft.replacing;
        restoreDraft();
        draft = null;
        select('wires', w.id);
      } else {
        draft.click = true; // click-to-connect: the next click on a port finishes the wire
        if (hooks.hint) hooks.hint(wasTouch ? 'Now tap the port to connect to. Drag to pan there; tap empty space to cancel.' : 'Now click the port to connect to. Esc cancels.');
      }
    } else if (draft.replacing && !port) {
      // Pulled a wire end off its terminal and let go in empty space: remove the wire.
      pushUndo(draft.snapBefore);
      draft = null;
      clearSelection(false);
      changed();
      if (hooks.toast) hooks.toast('Wire removed. Undo brings it back.');
    } else {
      cancelDraft();
    }
    if (!draft && hooks.hint) hooks.hint(null);
    requestRender();
    return;
  }
  if (!it) return;
  // A tap isn't a pan: undo the few pixels a finger wobbled.
  if (it.type === 'pan' && !it.moved) { store.view.x = it.vx; store.view.y = it.vy; }
  if (it.type === 'pan' && !it.moved && it.clearOnClick) clearSelection();
  if (it.type === 'pan' && !it.moved && it.cancelDraftOnTap) cancelDraft();
  if (it.type === 'pan' && !it.moved && it.tapWire) select('wires', it.tapWire.id, it.tapWire.additive);
  if (it.type === 'move' && !it.moved && it.led && e.pointerType !== 'mouse' && hooks.toast) hooks.toast(it.led);
  if ((it.type === 'move' || it.type === 'gresize') && it.moved) { pushUndo(it.snap); changed(); }
  if (it.type === 'marquee') {
    const r = rectFrom(it.start, it.cur);
    const parts = store.state.parts.filter((p) => overlaps(partBox(p), r)).map((p) => p.id);
    const ps = new Set(parts);
    const wires = store.state.wires.filter((w) => ps.has(w.a.part) && ps.has(w.b.part)).map((w) => w.id);
    const groups = store.state.groups.filter((g) => g.x >= r.x && g.y >= r.y && g.x + g.w <= r.x + r.w && g.y + g.h <= r.y + r.h).map((g) => g.id);
    selectMany({ parts, wires, groups }, true);
  }
  // Redraw on every release: the rotate buttons are hidden while dragging and
  // must come back even when a click didn't move anything.
  requestRender();
}

function onWheel(e) {
  e.preventDefault();
  const r = svg.getBoundingClientRect();
  const delta = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
  zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-delta * 0.0015));
}

function onDoubleClick(e) {
  const g = e.target.closest && e.target.closest('.g-title');
  const p = e.target.closest && e.target.closest('.part');
  if ((g || p) && hooks.focusName) hooks.focusName();
}

function onHover(e) {
  if (!hooks.hint) return;
  const portEl = e.target.closest && e.target.closest('.port');
  if (portEl) hooks.hint({ part: portEl.dataset.part, port: portEl.dataset.port });
  else if (!draft) hooks.hint(null);
}

// ---------------------------------------------------------------- keyboard

function onKeyDown(e) {
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (e.code === 'Space') { spaceDown = true; svg.classList.add('panning'); e.preventDefault(); return; }
  // Undo/redo mid-drag would swap the state out from under the drag (a grabbed
  // wire is already removed from the state), so ignore them until it ends.
  const busy = draft || interaction;
  if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); if (!busy) undo(); return; }
  if ((mod && k === 'y') || (mod && k === 'z' && e.shiftKey)) { e.preventDefault(); if (!busy) redo(); return; }
  if (mod && k === 'd') { e.preventDefault(); duplicateSelection(); return; }
  if (mod && k === 'a') { e.preventDefault(); selectAll(); return; }
  if (mod) return;
  if (k === 'delete' || k === 'backspace') { e.preventDefault(); deleteSelection(); }
  else if (k === 'escape') { if (draft) cancelDraft(); else clearSelection(); }
  else if (k === 'r') rotateSelection(e.shiftKey ? -90 : 90);
  else if (k === 'm') flipSelection();
  else if (k === 'f') fitView();
  else if (k === 'g') boxSelection();
  else if (k === '=' || k === '+') zoomBy(1.2);
  else if (k === '-') zoomBy(1 / 1.2);
}

// ---------------------------------------------------------------- export

export async function exportPNG(title) {
  const b = contentBounds();
  if (!b) return false;
  const pad = 40;
  const top = title ? 50 : 0;
  const x = b.x - pad;
  const y = b.y - pad - top;
  const w = b.w + pad * 2;
  const h = b.h + pad * 2 + top;
  const l = buildLayers({ clean: true });
  const heading = title ? `<text x="${b.x}" y="${b.y - pad - 10}" style="font:700 28px system-ui,sans-serif;fill:#1f2328">${esc(title)}</text>` : '';
  const src = `<svg xmlns="${NS}" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}"><style>${CANVAS_CSS}</style>`
    + `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#ffffff"/>${heading}${l.groups}${l.wires}${l.parts}</svg>`;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(src)}`;
  await img.decode();
  const scale = Math.min(2, 12000 / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}
