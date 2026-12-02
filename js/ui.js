// Side panels: parts palette, properties inspector, problems list, toasts.

import {
  PARTS, CATEGORIES, GAUGES, HIGH_BREAKERS, LOW_FUSES, WIRE_COLORS, GROUP_COLORS, AMP_COLORS,
  acceptOf, displayNames,
} from './parts.js';
import {
  store, snapshot, pushUndo, checkpoint, changed, select, selectMany, deleteSelection,
  partById, wireById, groupById, wireAt,
} from './state.js';
import { partIconSVG } from './render.js';
import {
  addAtCenter, rotateSelection, flipSelection, duplicateSelection, boxSelection, centerOn, KIND_NAMES, requestRender,
} from './editor.js';
import { requiredGauge } from './checker.js';
import { openGuide } from './guide.js';

// ---------------------------------------------------------------- tiny DOM helper

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}

const btn = (label, onclick, cls = '') => h('button', { class: `btn ${cls}`, type: 'button', onclick }, label);

// ---------------------------------------------------------------- toast & hint

let toastTimer = null;
export function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

const DEFAULT_HINT = 'Drag from a port to another port to wire it · Drag empty space to pan · Scroll to zoom · Shift-drag to select several';

export function hint(info) {
  const el = document.getElementById('hint');
  if (!info) { el.textContent = DEFAULT_HINT; return; }
  if (typeof info === 'string') { el.textContent = info; return; }
  const part = partById(info.part);
  if (!part) return;
  const port = PARTS[part.type].portMap[info.port];
  const names = displayNames(store.state);
  const bits = [`${names.get(part.id)} · ${port.label}`, KIND_NAMES[port.kind]];
  const acc = acceptOf(part, port);
  if (acc) bits.push(`fits ${acc.min}–${acc.max} AWG`);
  const pd = PARTS[part.type].pd;
  if (pd && port.ch != null) {
    const a = (part.props.breakers || [])[port.ch];
    bits.push(a ? `${a}A ${pd.isLow(port.ch) ? pd.lowKind : 'breaker'}, needs ${requiredGauge(a)} AWG or thicker` : 'no breaker installed');
  }
  const w = wireAt(part.id, port.id);
  if (w) {
    const o = w.a.part === part.id && w.a.port === port.id ? w.b : w.a;
    const op = partById(o.part);
    bits.push(`wired to ${names.get(o.part)} · ${PARTS[op.type].portMap[o.port].label}`);
  } else bits.push('not connected');
  el.textContent = bits.join(' · ');
}

// ---------------------------------------------------------------- palette

export function initPalette(root) {
  const search = h('input', { class: 'search', type: 'search', placeholder: 'Search parts…', 'aria-label': 'Search parts' });
  const list = h('div', { class: 'pal-list' });
  root.append(search, list);

  const item = (type, name, desc, icon) => {
    const el = h('div', { class: 'pal-item', draggable: 'true', title: desc, tabindex: '0', role: 'button', 'data-name': name.toLowerCase() },
      h('div', { class: 'pal-icon', html: icon }), h('div', { class: 'pal-name' }, name));
    el.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-frc-part', type); e.dataTransfer.effectAllowed = 'copy'; });
    el.addEventListener('click', () => addAtCenter(type));
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); addAtCenter(type); } });
    return el;
  };

  const swerveIcon = '<svg viewBox="0 0 120 70"><rect x="3" y="3" width="114" height="64" rx="8" fill="#2f6fd6" fill-opacity=".08" stroke="#2f6fd6" stroke-width="2" stroke-dasharray="5 3"/>'
    + '<circle cx="40" cy="35" r="24" fill="#141517" stroke="#000" stroke-width="2"/><text x="40" y="38" font-size="9" font-weight="800" fill="#f59f00" text-anchor="middle" font-family="system-ui,sans-serif">X60</text>'
    + '<circle cx="88" cy="37" r="18" fill="#141517" stroke="#000" stroke-width="2"/><text x="88" y="40" font-size="8" font-weight="800" fill="#f59f00" text-anchor="middle" font-family="system-ui,sans-serif">X44</text>'
    + '<path d="M58 50 C66 60 72 60 78 52" fill="none" stroke="#e8c81e" stroke-width="2.5"/></svg>';
  for (const cat of CATEGORIES) {
    const items = Object.values(PARTS).filter((d) => d.cat === cat.id);
    const extra = cat.id === 'motors'
      ? [item('swerve', 'Swerve module', 'A Kraken X60 drive motor and a Kraken X44 steer motor in one labeled box, with CAN already run between them. Named FL, FR, BL, BR in order. Each motor still needs its own 40A channel.', swerveIcon)]
      : [];
    list.append(h('div', { class: 'pal-cat' }, h('div', { class: 'pal-cat-name' }, cat.name),
      h('div', { class: 'pal-grid' }, [...extra, ...items.map((d) => item(d.type, d.name, d.desc, partIconSVG(d.type)))])));
  }
  const boxIcon = '<svg viewBox="0 0 60 44"><rect x="4" y="10" width="52" height="30" rx="5" fill="#2f6fd6" fill-opacity=".08" stroke="#2f6fd6" stroke-width="2" stroke-dasharray="5 3"/><rect x="4" y="3" width="30" height="10" rx="3" fill="#2f6fd6"/></svg>';
  list.append(h('div', { class: 'pal-cat' }, h('div', { class: 'pal-cat-name' }, 'Labels'),
    h('div', { class: 'pal-grid' }, item('group', 'Labeled box', 'A named box for grouping parts, like “Swerve motors”. Moving the box moves everything inside it.', boxIcon))));

  list.append(h('div', { class: 'pal-help' },
    h('div', { class: 'pal-cat-name' }, 'Wires'),
    h('p', {}, 'Drag from one port to another. The wire type comes from the port:'),
    h('ul', { class: 'legend' },
      h('li', {}, h('span', { class: 'sw', style: 'background:#d63a2f' }), h('span', { class: 'sw', style: 'background:#1b1b1b' }), 'Power (pick the gauge after)'),
      h('li', {}, h('span', { class: 'sw can' }), 'CAN twisted pair'),
      h('li', {}, h('span', { class: 'sw', style: 'background:#2f6fd6' }), 'Ethernet'),
      h('li', {}, h('span', { class: 'sw', style: 'background:#7b8794' }), 'USB'),
      h('li', {}, h('span', { class: 'sw', style: 'background:#495057' }), 'Motor phase wires')),
    h('p', {}, 'Use Connectors (Powerpole, SB50, WAGO, CAN connector) to add crimp joints along a wire.')));

  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    for (const el of list.querySelectorAll('.pal-item')) el.style.display = !q || el.dataset.name.includes(q) ? '' : 'none';
    for (const cat of list.querySelectorAll('.pal-cat')) {
      const any = [...cat.querySelectorAll('.pal-item')].some((el) => el.style.display !== 'none');
      cat.style.display = any ? '' : 'none';
    }
  });
}

// ---------------------------------------------------------------- inspector

let inspectorRoot;
export function initInspector(root) { inspectorRoot = root; }

export function focusName() {
  setTimeout(() => {
    const el = inspectorRoot.querySelector('input.name-input');
    if (el) { el.focus(); el.select(); }
  }, 30);
}

// Text input that updates live and makes one undo step per edit.
function textInput(value, placeholder, apply, cls = '') {
  let before = null;
  let original = value;
  const el = h('input', { type: 'text', class: `text ${cls}`, value, placeholder, maxlength: '60' });
  el.addEventListener('focus', () => { before = snapshot(); original = el.value; });
  el.addEventListener('input', () => { apply(el.value); changed({ source: 'inspector' }); });
  el.addEventListener('change', () => { if (before && el.value !== original) pushUndo(before); before = snapshot(); original = el.value; });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') el.blur(); });
  return el;
}

const field = (label, control, note) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control, note ? h('span', { class: 'field-note' }, note) : null);

function setProp(part, key, value) {
  checkpoint();
  part.props[key] = value;
  changed();
}

function propControl(part, pr) {
  const v = part.props[pr.key];
  if (pr.type === 'int') {
    const el = h('input', { type: 'number', class: 'text num', min: pr.min, max: pr.max, value: v ?? '' });
    el.addEventListener('change', () => {
      const n = Math.max(pr.min ?? -Infinity, Math.min(pr.max ?? Infinity, parseInt(el.value, 10) || 0));
      setProp(part, pr.key, n);
    });
    return field(pr.label, el);
  }
  if (pr.type === 'bool') {
    const el = h('input', { type: 'checkbox', checked: v !== false && v != null });
    el.addEventListener('change', () => setProp(part, pr.key, el.checked));
    return h('label', { class: 'field check' }, el, h('span', {}, pr.label));
  }
  if (pr.type === 'select') {
    const el = h('select', { class: 'text' }, pr.options.map((o) => h('option', { value: o }, o)));
    el.value = v;
    el.addEventListener('change', () => setProp(part, pr.key, el.value));
    return field(pr.label, el);
  }
  if (pr.type === 'pdhBreakers') {
    const br = part.props.breakers;
    const pd = PARTS[part.type].pd;
    const grid = h('div', { class: 'breaker-grid' });
    for (let n = 0; n < pd.channels; n++) {
      const opts = pd.isLow(n) ? LOW_FUSES : HIGH_BREAKERS;
      const sel = h('select', { class: 'breaker', title: `Channel ${n}` }, opts.map((a) => h('option', { value: a }, a ? `${a}A` : '—')));
      sel.value = String(br[n] || 0);
      sel.style.borderLeftColor = AMP_COLORS[br[n]] || '#ced4da';
      sel.addEventListener('change', () => {
        checkpoint();
        part.props.breakers = [...part.props.breakers];
        part.props.breakers[n] = +sel.value;
        changed();
      });
      grid.append(h('div', { class: 'breaker-cell' }, h('span', {}, n === pd.switchable ? `${n} SW` : n), sel));
    }
    return h('div', { class: 'field' }, h('span', { class: 'field-label' }, pr.label),
      h('span', { class: 'field-note' }, pd.note), grid);
  }
  return null;
}

// Which guide section explains a problem.
function guideTopic(msg) {
  if (/AWG|breaker in|fuse|A circuit|high-current|low-current|usual choice/.test(msg)) return 'gauge';
  if (/CAN/.test(msg)) return 'can';
  if (/Ethernet|USB|radio|DS port|RIO/.test(msg)) return 'net';
  return 'power';
}

// Message, then "How to fix", then a tap-to-open "Why?" explanation.
function issueBody(i) {
  return h('div', { class: 'issue-body' },
    h('div', { class: 'issue-msg' }, i.msg),
    i.fix ? h('div', { class: 'issue-fix' }, h('b', {}, 'How to fix: '), i.fix) : null,
    i.why ? h('details', { class: 'issue-why', onclick: (e) => e.stopPropagation() },
      h('summary', {}, 'Why?'), h('p', {}, i.why, ' ',
        h('a', { href: '#', onclick: (e) => { e.preventDefault(); openGuide(guideTopic(i.msg)); } }, 'Read more in the guide'))) : null);
}

function issueList(issues) {
  if (!issues.length) return null;
  return h('ul', { class: 'issues compact' }, issues.map((i) => h('li', { class: `sev-${i.sev}` }, h('span', { class: 'sev-dot' }), issueBody(i))));
}

function partPanel(part, names) {
  const d = PARTS[part.type];
  const issues = store.check ? store.check.issues.filter((i) => i.parts.includes(part.id)) : [];
  const wired = d.ports.filter((p) => wireAt(part.id, p.id));
  const free = d.ports.length - wired.length;
  const powered = store.check && store.check.powered.get(part.id);
  return h('div', { class: 'insp' },
    h('div', { class: 'insp-head' },
      h('div', { class: 'insp-icon', html: partIconSVG(part.type) }),
      h('div', {}, h('div', { class: 'insp-title' }, d.name), h('div', { class: 'insp-sub' }, names.get(part.id)))),
    field('Name', textInput(part.name, 'e.g. FL Drive, Intake roller', (v) => { part.name = v; }, 'name-input')),
    (d.props || []).map((pr) => propControl(part, pr)),
    h('div', { class: 'row-btns' }, btn('↺ Rotate left', () => rotateSelection(-90)), btn('↻ Rotate right', () => rotateSelection(90)), btn('⇋ Flip', flipSelection)),
    h('div', { class: 'row-btns' }, btn('Duplicate', duplicateSelection), btn('Delete', deleteSelection, 'danger')),
    issues.length ? issueList(issues)
      : store.check && (d.power || d.can) ? h('div', { class: 'ok-note' }, powered === false ? 'Not powered yet.' : 'Wired correctly.') : null,
    h('p', { class: 'desc' }, d.desc),
    d.docs ? h('a', { class: 'docs', href: d.docs, target: '_blank', rel: 'noopener' }, 'Manufacturer docs ↗') : null,
    h('h4', {}, 'Connections'),
    wired.length ? h('ul', { class: 'conns' }, wired.map((p) => {
      const w = wireAt(part.id, p.id);
      const o = w.a.part === part.id && w.a.port === p.id ? w.b : w.a;
      const op = partById(o.part);
      return h('li', {},
        h('span', { class: `kdot k-${p.kind}${p.pol === '-' ? ' neg' : ''}` }),
        h('span', { class: 'conn-port' }, p.label),
        h('a', { href: '#', class: 'conn-to', onclick: (e) => { e.preventDefault(); select('parts', op.id); centerOn([op.id]); } },
          `${names.get(op.id)} · ${PARTS[op.type].portMap[o.port].label}`));
    })) : h('p', { class: 'muted' }, 'Nothing wired yet.'),
    free ? h('p', { class: 'muted small' }, `${free} free port${free === 1 ? '' : 's'}.`) : null);
}

function wirePanel(w, names) {
  const pa = partById(w.a.part);
  const pb = partById(w.b.part);
  const end = (p, e) => h('a', { href: '#', onclick: (ev) => { ev.preventDefault(); select('parts', p.id); centerOn([p.id]); } }, `${names.get(p.id)} · ${PARTS[p.type].portMap[e.port].label}`);
  const issues = store.check ? store.check.issues.filter((i) => i.wires.includes(w.id)) : [];
  const kindTitle = { pwr: 'Power wire', can: 'CAN wire (twisted pair)', eth: 'Ethernet cable', usb: 'USB cable', mot: 'Motor cable' }[w.kind];
  const kids = [
    h('div', { class: 'insp-title' }, kindTitle),
    h('div', { class: 'wire-ends' }, h('div', {}, h('span', { class: 'muted' }, 'From '), end(pa, w.a)), h('div', {}, h('span', { class: 'muted' }, 'To '), end(pb, w.b))),
  ];
  if (w.kind === 'pwr') {
    const g = h('select', { class: 'text' }, GAUGES.map((x) => h('option', { value: x }, `${x} AWG`)));
    g.value = String(w.gauge || 18);
    g.addEventListener('change', () => { checkpoint(); w.gauge = +g.value; changed(); });
    kids.push(field('Wire size', g, 'Smaller number = thicker wire. 40A needs 12 AWG or thicker, 30A needs 14, 20A needs 18. Main power is 6 AWG.'));
    kids.push(h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Color'),
      h('div', { class: 'swatches' }, Object.entries(WIRE_COLORS).map(([name, c]) => h('button', {
        type: 'button', class: `swatch${w.color === name ? ' on' : ''}`, title: name, style: `background:${c}`,
        onclick: () => { checkpoint(); w.color = name; changed(); },
      })))));
    if (w.color === 'None') kids.push(h('p', { class: 'muted' }, 'No color yet: this wire only touches connectors, so it isn’t + or − on its own. It turns red (+) or black (−) once its run is wired to a device or the power distribution board.'));
    else kids.push(h('p', { class: 'muted' }, 'The color comes from the terminal, not the other way around: red means it is on the + side, black on the − side. Plug by the terminal’s + or − marking, never by wire color alone.'));
  } else if (w.kind === 'can') {
    const cur = { h: w.canH || 'Yellow', l: w.canL || 'Green' };
    const setCan = (key, name) => {
      checkpoint();
      if (key === 'h') w.canH = name; else w.canL = name;
      store.state.canColors = { h: w.canH || 'Yellow', l: w.canL || 'Green' };
      changed();
    };
    const row = (key, label) => h('div', { class: 'field' }, h('span', { class: 'field-label' }, label),
      h('div', { class: 'swatches' }, Object.entries(WIRE_COLORS).map(([name, c]) => h('button', {
        type: 'button', class: `swatch${cur[key] === name ? ' on' : ''}`, title: name, style: `background:${c}`,
        onclick: () => setCan(key, name),
      }))));
    const presets = [['Yellow', 'Green', 'Yellow / green (CTRE, REV)'], ['White', 'Green', 'White / green'], ['Orange', 'Blue', 'Orange / blue'], ['Blue', 'White', 'Blue / white']];
    kids.push(row('h', 'CAN-H color'), row('l', 'CAN-L color'),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Presets'),
        h('div', { class: 'row-btns wrap' }, presets.map(([a, b, t]) => btn(t, () => {
          checkpoint(); w.canH = a; w.canL = b; store.state.canColors = { h: a, l: b }; changed();
        })))),
      h('div', { class: 'row-btns' }, btn('Use these colors on all CAN wires', () => {
        checkpoint();
        for (const x of store.state.wires) if (x.kind === 'can') { x.canH = cur.h; x.canL = cur.l; }
        changed();
      })),
      h('p', { class: 'desc' }, 'Solid stripe is CAN-H, dashed stripe is CAN-L. New CAN wires use the colors you picked last. Keep the pair twisted, and chain devices one after another (no branches).'));
  }
  kids.push(issueList(issues));
  kids.push(h('div', { class: 'row-btns' }, btn('Delete wire', deleteSelection, 'danger')));
  return h('div', { class: 'insp' }, kids);
}

function groupPanel(g) {
  const count = store.state.parts.filter((p) => p.x >= g.x && p.x <= g.x + g.w && p.y >= g.y && p.y <= g.y + g.h).length;
  return h('div', { class: 'insp' },
    h('div', { class: 'insp-title' }, 'Labeled box'),
    field('Name', textInput(g.name, 'e.g. Swerve motors', (v) => { g.name = v; }, 'name-input')),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Color'),
      h('div', { class: 'swatches' }, Object.entries(GROUP_COLORS).map(([name, c]) => h('button', {
        type: 'button', class: `swatch${g.color === name ? ' on' : ''}`, title: name, style: `background:${c}`,
        onclick: () => { checkpoint(); g.color = name; changed(); },
      })))),
    h('p', { class: 'muted' }, `${count} part${count === 1 ? '' : 's'} inside. Drag the title or the dashed edge to move the box with everything in it. Drag the corner to resize.`),
    h('div', { class: 'row-btns' }, btn('↺ Rotate left', () => rotateSelection(-90)), btn('↻ Rotate right', () => rotateSelection(90)), btn('⇋ Flip', flipSelection)),
    h('p', { class: 'muted small' }, 'Rotating a box turns everything inside it too.'),
    h('div', { class: 'row-btns' }, btn('Delete box', deleteSelection, 'danger')),
    h('p', { class: 'muted small' }, 'Deleting the box keeps the parts inside it.'));
}

function multiPanel() {
  const { parts, wires, groups } = store.sel;
  const bits = [];
  if (parts.size) bits.push(`${parts.size} part${parts.size === 1 ? '' : 's'}`);
  if (wires.size) bits.push(`${wires.size} wire${wires.size === 1 ? '' : 's'}`);
  if (groups.size) bits.push(`${groups.size} box${groups.size === 1 ? '' : 'es'}`);
  return h('div', { class: 'insp' },
    h('div', { class: 'insp-title' }, `${bits.join(', ')} selected`),
    h('div', { class: 'row-btns' },
      parts.size ? btn('Put in labeled box', boxSelection, 'primary') : null,
      parts.size || groups.size ? btn('↺', () => rotateSelection(-90)) : null,
      parts.size || groups.size ? btn('↻ Rotate', () => rotateSelection(90)) : null,
      parts.size || groups.size ? btn('⇋ Flip', flipSelection) : null,
      parts.size ? btn('Duplicate', duplicateSelection) : null,
      btn('Delete', deleteSelection, 'danger')));
}

function emptyPanel(onExample) {
  const n = store.state.parts.length;
  return h('div', { class: 'insp' },
    h('div', { class: 'insp-title' }, n ? 'Nothing selected' : 'Start your robot'),
    h('p', { class: 'desc' }, n
      ? 'Click a part, wire or box to see its details. Name parts (like “FL Drive”) and group them with labeled boxes.'
      : 'Drag parts in from the left, then wire them up port to port. Or start from the example swerve robot.'),
    n ? null : h('div', { class: 'row-btns' }, btn('Load example robot', onExample, 'primary')),
    h('h4', {}, 'Shortcuts'),
    h('ul', { class: 'keys' },
      h('li', {}, h('kbd', {}, 'R'), 'Rotate'),
      h('li', {}, h('kbd', {}, 'M'), 'Flip (swap + and − sides)'),
      h('li', {}, h('kbd', {}, 'Del'), 'Delete'),
      h('li', {}, h('kbd', {}, 'Ctrl'), '+', h('kbd', {}, 'D'), 'Duplicate'),
      h('li', {}, h('kbd', {}, 'G'), 'Box the selected parts'),
      h('li', {}, h('kbd', {}, 'Ctrl'), '+', h('kbd', {}, 'Z'), 'Undo'),
      h('li', {}, h('kbd', {}, 'F'), 'Fit everything in view'),
      h('li', {}, h('kbd', {}, 'Shift'), '+ drag', ' Select several'),
      h('li', {}, h('kbd', {}, 'Space'), '+ drag', ' Pan')),
    h('div', { class: 'about' },
      h('b', {}, 'Made by FRC Team 4982, Olympus Robotics'), h('br'),
      'We built this for our own team, then opened it up for everyone. It’s free and ',
      h('a', { href: 'https://github.com/camelder0-dot/frc-wiring-sim', target: '_blank', rel: 'noopener' }, 'open source'),
      '. Specs may be wrong, so check the game manual before inspection.'));
}

export function renderInspector({ onExample } = {}) {
  if (!inspectorRoot) return;
  const names = displayNames(store.state);
  const { parts, wires, groups } = store.sel;
  const total = parts.size + wires.size + groups.size;
  let panel;
  if (total === 0) panel = emptyPanel(onExample);
  else if (total > 1) panel = multiPanel();
  else if (parts.size) panel = partById([...parts][0]) ? partPanel(partById([...parts][0]), names) : emptyPanel(onExample);
  else if (wires.size) panel = wireById([...wires][0]) ? wirePanel(wireById([...wires][0]), names) : emptyPanel(onExample);
  else panel = groupById([...groups][0]) ? groupPanel(groupById([...groups][0])) : emptyPanel(onExample);
  inspectorRoot.replaceChildren(panel);
}

// ---------------------------------------------------------------- problems

export function renderProblems(root, badge) {
  const chk = store.check;
  if (!chk) return;
  const { error, warn } = chk.counts;
  badge.textContent = error ? `${error} error${error === 1 ? '' : 's'}${warn ? ` · ${warn} warning${warn === 1 ? '' : 's'}` : ''}` : warn ? `${warn} warning${warn === 1 ? '' : 's'}` : 'All good';
  badge.className = `badge ${error ? 'bad' : warn ? 'warn' : 'good'}`;
  if (!store.state.parts.length) { root.replaceChildren(h('p', { class: 'muted pad' }, 'Add some parts to start checking.')); return; }
  if (!chk.issues.length) { root.replaceChildren(h('p', { class: 'all-good' }, store.powerOn ? '✓ No problems found. Hover any status light to see what it means.' : '✓ No problems found. Turn the power on to see the status lights.')); return; }
  root.replaceChildren(h('ul', { class: 'issues' }, chk.issues.map((i) => h('li', {
    class: `sev-${i.sev}${i.parts.length || i.wires.length ? ' clickable' : ''}`,
    onclick: () => {
      if (!i.parts.length && !i.wires.length) return;
      selectMany({ parts: i.parts, wires: i.wires });
      const ids = new Set(i.parts);
      for (const wid of i.wires) { const w = wireById(wid); if (w) { ids.add(w.a.part); ids.add(w.b.part); } }
      centerOn([...ids]);
      requestRender();
    },
  }, h('span', { class: 'sev-dot' }), issueBody(i)))));
}
